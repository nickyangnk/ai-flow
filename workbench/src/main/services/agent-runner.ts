import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type {
  AgentDetectionResult,
  AgentExitEvent,
  AgentOutputEvent,
  CliAgentProfile
} from '../../shared/types'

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

/**
 * Resolves user-supplied executable path cleanly:
 * - If user points to `...\DeepSeek Harness.exe` or its install directory,
 *   automatically resolves the official bundled `resources\runtime\cli\bin\dsh.cmd`.
 */
export function resolveCliCommandPath(rawCommand: string): string {
  const trimmed = rawCommand.trim().replace(/^"(.*)"$/, '$1')
  if (!trimmed) return trimmed

  const lower = trimmed.toLowerCase()
  if (lower.endsWith('deepseek harness.exe')) {
    const candidate = join(dirname(trimmed), 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
    if (existsSync(candidate)) return candidate
  }

  const dirCandidate = join(trimmed, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd')
  if (existsSync(dirCandidate)) return dirCandidate

  return trimmed
}

function quoteIfNeeded(cmd: string): string {
  return /\s/.test(cmd) && !cmd.startsWith('"') ? `"${cmd}"` : cmd
}

export async function detectCliAgents(profiles: CliAgentProfile[]): Promise<AgentDetectionResult[]> {
  const isWin = process.platform === 'win32'
  const locator = isWin ? 'where.exe' : 'which'

  const results = await Promise.all(
    profiles.map(async (p): Promise<AgentDetectionResult> => {
      const normalizedCmd = resolveCliCommandPath(p.command)
      let resolvedPath: string | undefined

      if (isAbsolute(normalizedCmd) || normalizedCmd.includes('\\') || normalizedCmd.includes('/')) {
        if (existsSync(normalizedCmd)) {
          resolvedPath = normalizedCmd
        }
      } else {
        try {
          const { stdout } = await execFileAsync(locator, [normalizedCmd], { timeout: 4000 })
          resolvedPath = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .find(Boolean)
        } catch {
          resolvedPath = undefined
        }
      }

      if (!resolvedPath) {
        return { id: p.id, name: p.name, command: p.command, installed: false }
      }

      let version = 'installed'
      try {
        const verRes = isWin && resolvedPath.toLowerCase().endsWith('.cmd')
          ? await execFileAsync('cmd.exe', ['/d', '/s', '/c', `${quoteIfNeeded(resolvedPath)} --version`], {
              timeout: 12000,
              windowsHide: true
            })
          : await execFileAsync(resolvedPath, ['--version'], {
              timeout: 6000,
              shell: isWin,
              windowsHide: true
            })
        const firstLine = (verRes.stdout || verRes.stderr || '').split(/\r?\n/).find(Boolean)
        if (firstLine) version = firstLine.trim().slice(0, 60)
      } catch {
        // Some CLIs don't support --version cleanly
      }
      return { id: p.id, name: p.name, command: p.command, installed: true, resolvedPath, version }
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
    profile.stdinPrompt ? arg : arg.replace(/\{prompt\}/g, prompt)
  )

  // Insert extraDirs flags right before trailing '-' or '{prompt}' placeholder if present
  if (baseArgs.length > 0) {
    const dashIdx = mapped.lastIndexOf('-')
    if (dashIdx >= 0) {
      return [...mapped.slice(0, dashIdx), ...baseArgs, ...mapped.slice(dashIdx)]
    }
    return [...mapped, ...baseArgs]
  }
  return mapped
}

export function startCliAgentRun(params: {
  runId: string
  itemId: string
  profile: CliAgentProfile
  cwd: string
  prompt: string
  extraDirs?: string[]
  extraEnv?: Record<string, string>
  onOutput: (evt: AgentOutputEvent) => void
  onExit: (evt: AgentExitEvent) => void
}): { ok: boolean; error?: string } {
  const { runId, itemId, profile, cwd, prompt, extraDirs, extraEnv, onOutput, onExit } = params
  if (activeRuns.has(runId)) {
    return { ok: false, error: `Run ${runId} is already active` }
  }

  const cmdPath = resolveCliCommandPath(profile.command)
  const args = buildCliArgs(profile, prompt, extraDirs)
  const isWin = process.platform === 'win32'
  const mergedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(extraEnv || {}),
    ...(profile.env || {})
  }

  onOutput({
    runId,
    itemId,
    stream: 'system',
    text: `[${nowLabel()}] Launching ${profile.name} (${cmdPath}) in ${cwd}\n`,
    timestamp: nowLabel()
  })

  try {
    const isWinCmd = isWin && cmdPath.toLowerCase().endsWith('.cmd')
    const child = isWinCmd
      ? spawn('cmd.exe', ['/d', '/c', cmdPath, ...args], {
          cwd,
          windowsHide: true,
          env: mergedEnv
        })
      : spawn(isWin ? quoteIfNeeded(cmdPath) : cmdPath, args, {
          cwd,
          shell: isWin,
          windowsHide: true,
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
        text: `[${nowLabel()}] Failed to spawn ${cmdPath}: ${err.message}\n`,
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
      error: `未找到可执行文件 "${profile.command}"，请确认路径正确或已加入系统 PATH`
    }
  }

  // If DeepSeek Harness (dsh), check whether DEEPSEEK_API_KEY is provided via env/profile or give friendly status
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
        ? `${res.version || 'OK'} · 已配置 DEEPSEEK_API_KEY`
        : `${res.version || 'OK'} · CLI 就绪（若 DeepSeek Harness 客户端未存 Key，可在下方填写 DEEPSEEK_API_KEY）`
    }
  }

  return {
    ok: true,
    resolvedPath: res.resolvedPath,
    version: res.version || 'installed'
  }
}

export async function runWorktreeCommand(
  cwd: string,
  command: string
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env }
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString('utf8')
    })
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8')
    })
    child.on('error', (err) => {
      resolve({ ok: false, stdout, stderr: err.message, exitCode: -1 })
    })
    child.on('close', (code) => {
      resolve({ ok: code === 0, stdout, stderr, exitCode: code ?? -1 })
    })
  })
}
