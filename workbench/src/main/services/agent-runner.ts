import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import type {
  AgentDetectionResult,
  AgentExitEvent,
  AgentOutputEvent,
  CliAgentProfile
} from '../../shared/types'
import {
  buildDiscoveryEnvironment,
  discoverAgentBinary,
  resolveCliCommandPath
} from './agent-discovery'

export { resolveCliCommandPath }

const execFileAsync = promisify(execFile)

interface ActiveRun {
  runId: string
  itemId: string
  child: ChildProcess
}

const activeRuns = new Map<string, ActiveRun>()

function nowLabel(): string {
  const d = new Date()
  return d.toTimeString().slice(0, 8)
}

function quoteIfNeeded(cmd: string): string {
  return /\s/.test(cmd) && !cmd.startsWith('"') ? `"${cmd}"` : cmd
}

async function queryBinaryVersion(resolvedPath: string, runtimeExecutable?: string): Promise<string> {
  const isWin = process.platform === 'win32'
  try {
    let stdout = ''
    let stderr = ''
    if (runtimeExecutable) {
      const res = await execFileAsync(runtimeExecutable, [resolvedPath, '--version'], {
        timeout: 12000,
        windowsHide: true
      })
      stdout = res.stdout
      stderr = res.stderr
    } else if (isWin && resolvedPath.toLowerCase().endsWith('.cmd')) {
      const res = await execFileAsync(
        'cmd.exe',
        ['/d', '/s', '/c', `${quoteIfNeeded(resolvedPath)} --version`],
        { timeout: 12000, windowsHide: true }
      )
      stdout = res.stdout
      stderr = res.stderr
    } else {
      const res = await execFileAsync(resolvedPath, ['--version'], {
        timeout: 8000,
        shell: isWin,
        windowsHide: true
      })
      stdout = res.stdout
      stderr = res.stderr
    }
    const lines = (stdout || stderr || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.toLowerCase().startsWith('session expired'))
    const versionLine = lines.find((l) => /\d+\.\d+/.test(l)) || lines[0]
    return versionLine ? versionLine.slice(0, 60) : 'installed'
  } catch {
    return 'installed'
  }
}

export async function detectCliAgents(profiles: CliAgentProfile[]): Promise<AgentDetectionResult[]> {
  const env = await buildDiscoveryEnvironment()

  const results = await Promise.all(
    profiles.map(async (p): Promise<AgentDetectionResult> => {
      const found = discoverAgentBinary(p, env)
      if (!found.installed) {
        return {
          id: p.id,
          name: p.name,
          command: p.command,
          installed: false,
          runnable: false,
          statusLabel: '未检测到',
          hint: found.hint
        }
      }

      if (!found.runnable || !found.resolvedPath) {
        return {
          id: p.id,
          name: p.name,
          command: p.command,
          installed: true,
          runnable: false,
          resolvedPath: found.resolvedPath,
          discoverySource: found.discoverySource,
          version: found.desktopVersion || 'Desktop',
          statusLabel: `仅检测到桌面端 · ${found.desktopVersion || 'GUI'}`,
          hint: found.hint
        }
      }

      const version = await queryBinaryVersion(found.resolvedPath, found.runtimeExecutable)
      return {
        id: p.id,
        name: p.name,
        command: p.command,
        installed: true,
        runnable: true,
        resolvedPath: found.resolvedPath,
        runtimeExecutable: found.runtimeExecutable,
        discoverySource: found.discoverySource,
        version,
        statusLabel: `CLI 已就绪 · ${version}`,
        hint: found.hint
      }
    })
  )

  return results
}

export function buildCliArgs(
  profile: CliAgentProfile,
  prompt: string,
  extraDirs?: string[]
): string[] {
  const baseArgs: string[] = []
  if (profile.extraDirsFlag && extraDirs && extraDirs.length > 0) {
    const uniqueDirs = [...new Set(extraDirs.filter((d) => d && existsSync(d)))]
    for (const dir of uniqueDirs) {
      baseArgs.push(profile.extraDirsFlag, dir)
    }
  }

  const mapped = profile.argsTemplate.map((arg) =>
    profile.stdinPrompt ? arg : arg.replace(/\{prompt\}/g, () => prompt)
  )

  if (baseArgs.length > 0) {
    const dashIdx = mapped.lastIndexOf('-')
    if (dashIdx >= 0) {
      return [...mapped.slice(0, dashIdx), ...baseArgs, ...mapped.slice(dashIdx)]
    }
    return [...mapped, ...baseArgs]
  }
  return mapped
}

function spawnResolvedCli(params: {
  resolvedPath: string
  runtimeExecutable?: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}): ChildProcess {
  const { resolvedPath, runtimeExecutable, args, cwd, env } = params
  const isWin = process.platform === 'win32'

  if (runtimeExecutable) {
    return spawn(runtimeExecutable, [resolvedPath, ...args], {
      cwd,
      windowsHide: true,
      env
    })
  }
  if (isWin && resolvedPath.toLowerCase().endsWith('.cmd')) {
    return spawn('cmd.exe', ['/d', '/c', resolvedPath, ...args], {
      cwd,
      windowsHide: true,
      env
    })
  }
  return spawn(isWin ? quoteIfNeeded(resolvedPath) : resolvedPath, args, {
    cwd,
    shell: isWin,
    windowsHide: true,
    env
  })
}

export async function startCliAgentRun(params: {
  runId: string
  itemId: string
  profile: CliAgentProfile
  cwd: string
  prompt: string
  extraDirs?: string[]
  extraEnv?: Record<string, string>
  onOutput: (evt: AgentOutputEvent) => void
  onExit: (evt: AgentExitEvent) => void
}): Promise<{ ok: boolean; error?: string }> {
  const { runId, itemId, profile, cwd, prompt, extraDirs, extraEnv, onOutput, onExit } = params
  if (activeRuns.has(runId)) {
    return { ok: false, error: `Run ${runId} is already active` }
  }

  const envCtx = await buildDiscoveryEnvironment()
  const found = discoverAgentBinary(profile, envCtx)
  if (!found.installed || !found.runnable || !found.resolvedPath) {
    return {
      ok: false,
      error: found.hint || `未找到可执行的 ${profile.name} CLI（${profile.command}）`
    }
  }

  const args = buildCliArgs(profile, prompt, extraDirs)
  const mergedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(extraEnv || {}),
    ...(profile.env || {})
  }

  onOutput({
    runId,
    itemId,
    stream: 'system',
    text: `[${nowLabel()}] Launching ${profile.name} (${found.resolvedPath}) in ${cwd}\n`,
    timestamp: nowLabel()
  })

  try {
    const child = spawnResolvedCli({
      resolvedPath: found.resolvedPath,
      runtimeExecutable: found.runtimeExecutable,
      args,
      cwd,
      env: mergedEnv
    })

    activeRuns.set(runId, { runId, itemId, child })

    if (profile.stdinPrompt && child.stdin) {
      child.stdin.write(prompt, 'utf8')
      child.stdin.end()
    }

    child.stdout?.on('data', (buf: Buffer) => {
      onOutput({ runId, itemId, stream: 'stdout', text: buf.toString('utf8'), timestamp: nowLabel() })
    })

    child.stderr?.on('data', (buf: Buffer) => {
      onOutput({ runId, itemId, stream: 'stderr', text: buf.toString('utf8'), timestamp: nowLabel() })
    })

    child.on('error', (err) => {
      activeRuns.delete(runId)
      onOutput({
        runId,
        itemId,
        stream: 'stderr',
        text: `[${nowLabel()}] Failed to spawn ${found.resolvedPath}: ${err.message}\n`,
        timestamp: nowLabel()
      })
      onExit({ runId, itemId, exitCode: -1 })
    })

    child.on('close', (code) => {
      activeRuns.delete(runId)
      onOutput({
        runId,
        itemId,
        stream: 'system',
        text: `[${nowLabel()}] Process exited with code ${code ?? 'null'}\n`,
        timestamp: nowLabel()
      })
      onExit({ runId, itemId, exitCode: code })
    })

    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function stopCliAgentRun(runId: string): boolean {
  const active = activeRuns.get(runId)
  if (!active) return false
  const pid = active.child.pid
  if (pid && process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
  } else {
    active.child.kill('SIGTERM')
  }
  activeRuns.delete(runId)
  return true
}

export function getActiveRunIds(): string[] {
  return [...activeRuns.keys()]
}

export async function smokeTestCliAgent(
  profile: CliAgentProfile,
  extraEnv?: Record<string, string>
): Promise<{
  ok: boolean
  resolvedPath?: string
  version?: string
  error?: string
}> {
  const [res] = await detectCliAgents([profile])
  if (!res || !res.installed) {
    return {
      ok: false,
      error: res?.hint || `未找到可执行文件 "${profile.command}"，请确认已安装或点击「配置」指定路径`
    }
  }
  if (!res.runnable) {
    return {
      ok: false,
      resolvedPath: res.resolvedPath,
      error: res.hint || `${res.name} 当前仅检测到桌面端，尚无无头 CLI 可调度`
    }
  }

  if (profile.id === 'deepseek-harness' || res.resolvedPath?.toLowerCase().endsWith('dsh.cmd')) {
    const hasKey = Boolean(
      profile.env?.DEEPSEEK_API_KEY?.trim() ||
        extraEnv?.DEEPSEEK_API_KEY?.trim() ||
        process.env.DEEPSEEK_API_KEY?.trim()
    )
    return {
      ok: true,
      resolvedPath: res.resolvedPath,
      version: hasKey
        ? `${res.version || 'OK'} · 来源：${res.discoverySource || '自动发现'} · 已透传 DEEPSEEK_API_KEY`
        : `${res.version || 'OK'} · 来源：${res.discoverySource || '自动发现'}（请确认已在 DeepSeek Harness 或此处配置 Key 后点击「真实对话试跑」）`
    }
  }

  return {
    ok: true,
    resolvedPath: res.resolvedPath,
    version: `${res.version || 'installed'} · 来源：${res.discoverySource || '自动发现'}`
  }
}

/**
 * Sends a tiny real prompt to verify authentication, model connectivity, and stdout output end-to-end.
 */
export async function liveTestCliAgent(
  profile: CliAgentProfile,
  cwd: string,
  extraEnv?: Record<string, string>
): Promise<{
  ok: boolean
  latencyMs: number
  exitCode: number | null
  output: string
  resolvedPath?: string
  error?: string
}> {
  const started = Date.now()
  const envCtx = await buildDiscoveryEnvironment()
  const found = discoverAgentBinary(profile, envCtx)
  if (!found.installed || !found.runnable || !found.resolvedPath) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      exitCode: -1,
      output: '',
      error: found.hint || `未找到可运行的 ${profile.name} CLI`
    }
  }

  const pingPrompt = 'Reply with exactly one token: ORCAFLOW_PING_OK'
  const args = buildCliArgs(profile, pingPrompt)
  const mergedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(extraEnv || {}),
    ...(profile.env || {})
  }
  const safeCwd = cwd && existsSync(cwd) ? cwd : process.cwd()

  return new Promise((resolve) => {
    const child = spawnResolvedCli({
      resolvedPath: found.resolvedPath!,
      runtimeExecutable: found.runtimeExecutable,
      args,
      cwd: safeCwd,
      env: mergedEnv
    })

    let stdout = ''
    let stderr = ''
    let settled = false

    const finish = (code: number | null, errMsg?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n').slice(0, 800)
      resolve({
        ok: code === 0 && !errMsg,
        latencyMs: Date.now() - started,
        exitCode: code,
        output: combined,
        resolvedPath: found.resolvedPath,
        error: errMsg || (code !== 0 ? combined || `进程退出码 ${code}` : undefined)
      })
    }

    const timer = setTimeout(() => {
      const pid = child.pid
      if (pid && process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
      } else {
        child.kill('SIGTERM')
      }
      finish(-1, '试跑超时（45秒），可能是该 CLI 等待交互式登录或网络响应较慢')
    }, 45000)

    if (profile.stdinPrompt && child.stdin) {
      child.stdin.write(pingPrompt, 'utf8')
      child.stdin.end()
    }

    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString('utf8')
    })
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8')
    })
    child.on('error', (err) => finish(-1, err.message))
    child.on('close', (code) => finish(code))
  })
}

export async function runWorktreeCommand(
  cwd: string,
  command: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  signal?.throwIfAborted()
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env }
    })
    const cancel = () => {
      if (child.pid && process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      } else child.kill('SIGTERM')
    }
    signal?.addEventListener('abort', cancel)
    let stdout = ''
    let stderr = ''
    child.stdout?.setEncoding('utf8').on('data', (d: string) => { stdout += d })
    child.stderr?.setEncoding('utf8').on('data', (d: string) => { stderr += d })
    child.on('error', (err) => {
      resolve({ ok: false, stdout, stderr: err.message, exitCode: -1 })
    })
    child.on('close', (code) => {
      signal?.removeEventListener('abort', cancel)
      resolve({ ok: code === 0, stdout, stderr, exitCode: code ?? -1 })
    })
  })
}
