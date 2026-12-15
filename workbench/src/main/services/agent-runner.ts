import { execFile, spawn, type ChildProcess } from 'node:child_process'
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

export async function detectCliAgents(profiles: CliAgentProfile[]): Promise<AgentDetectionResult[]> {
  const isWin = process.platform === 'win32'
  const locator = isWin ? 'where.exe' : 'which'

  const results = await Promise.all(
    profiles.map(async (p): Promise<AgentDetectionResult> => {
      try {
        const { stdout } = await execFileAsync(locator, [p.command], { timeout: 4000 })
        const resolvedPath = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find(Boolean)
        if (!resolvedPath) {
          return { id: p.id, name: p.name, command: p.command, installed: false }
        }
        let version = 'installed'
        try {
          const verRes = await execFileAsync(p.command, ['--version'], {
            timeout: 4000,
            shell: isWin
          })
          const firstLine = (verRes.stdout || verRes.stderr || '').split(/\r?\n/).find(Boolean)
          if (firstLine) version = firstLine.trim().slice(0, 60)
        } catch {
          // Some CLIs don't support --version cleanly
        }
        return { id: p.id, name: p.name, command: p.command, installed: true, resolvedPath, version }
      } catch {
        return { id: p.id, name: p.name, command: p.command, installed: false }
      }
    })
  )

  return results
}

export function startCliAgentRun(params: {
  runId: string
  itemId: string
  profile: CliAgentProfile
  cwd: string
  prompt: string
  onOutput: (evt: AgentOutputEvent) => void
  onExit: (evt: AgentExitEvent) => void
}): { ok: boolean; error?: string } {
  const { runId, itemId, profile, cwd, prompt, onOutput, onExit } = params
  if (activeRuns.has(runId)) {
    return { ok: false, error: `Run ${runId} is already active` }
  }

  const args = profile.argsTemplate.map((arg) => arg.replace(/\{prompt\}/g, prompt))
  const isWin = process.platform === 'win32'

  onOutput({
    runId,
    itemId,
    stream: 'system',
    text: `[${nowLabel()}] Launching ${profile.name} (${profile.command}) in ${cwd}\n`,
    timestamp: nowLabel()
  })

  try {
    const child = spawn(profile.command, args, {
      cwd,
      shell: isWin,
      windowsHide: true,
      env: { ...process.env }
    })

    activeRuns.set(runId, { runId, itemId, child })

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
        text: `[${nowLabel()}] Failed to spawn ${profile.command}: ${err.message}\n`,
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

export async function smokeTestCliAgent(profile: CliAgentProfile): Promise<{
  ok: boolean
  resolvedPath?: string
  version?: string
  error?: string
}> {
  const [res] = await detectCliAgents([profile])
  if (!res || !res.installed) {
    return {
      ok: false,
      error: `在系统 PATH 中未找到命令 "${profile.command}"，请确认已全局安装并重启工作台`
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
