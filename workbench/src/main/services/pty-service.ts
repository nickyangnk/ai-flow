import { existsSync } from 'node:fs'
import * as pty from '@lydell/node-pty'
import type {
  CliAgentProfile,
  PtyDataEvent,
  PtyExitEvent,
  PtySessionInfo,
  PtySessionState,
  PtyStatusEvent
} from '../../shared/types'
import { buildDiscoveryEnvironment, discoverAgentBinary } from './agent-discovery'

const MAX_BUFFER_CHARS = 65536

interface ManagedPtySession {
  info: PtySessionInfo
  term: pty.IPty
  buffer: string
  idleTimer: ReturnType<typeof setTimeout> | null
  promptTimer: ReturnType<typeof setTimeout> | null
  promptInjected: boolean
}

const sessions = new Map<string, ManagedPtySession>()

/**
 * Parses Orca-compatible OSC 7501 status sequences (e.g. `\x1b]7501;state=working:app=dsh-tui\x07`).
 */
export function parseOscAgentState(chunk: string): PtySessionState | null {
  const m = chunk.match(/\x1b\]7501;[^\x07\x1b]*state=(working|idle|waiting)/i)
  if (!m) return null
  const st = m[1].toLowerCase()
  return st === 'working' ? 'working' : 'idle'
}

/**
 * Builds interactive launch arguments following Orca's `promptInjectionMode` conventions.
 */
export function buildInteractiveLaunchArgs(
  profile: CliAgentProfile,
  initialPrompt?: string,
  extraDirs?: string[]
): { args: string[]; deferStdinPrompt?: string } {
  const args: string[] = [...(profile.interactiveArgs || [])]

  if (profile.extraDirsFlag && extraDirs && extraDirs.length > 0) {
    for (const dir of [...new Set(extraDirs.filter((d) => d && existsSync(d)))]) {
      args.push(profile.extraDirsFlag, dir)
    }
  }

  const trimmed = (initialPrompt || '').trim()
  if (!trimmed) return { args }

  const mode = profile.promptInjectionMode || 'stdin-after-start'
  if (mode === 'argv') {
    if (profile.argvPromptSeparator) {
      args.push(profile.argvPromptSeparator)
    }
    args.push(trimmed)
    return { args }
  }
  if (mode === 'flag-prompt-interactive') {
    args.push('-i', trimmed)
    return { args }
  }
  return { args, deferStdinPrompt: trimmed }
}

export async function startPtySession(params: {
  sessionId: string
  cwd: string
  cols?: number
  rows?: number
  mode: 'shell' | 'agent_tui'
  profile?: CliAgentProfile
  initialPrompt?: string
  extraDirs?: string[]
  extraEnv?: Record<string, string>
  onData: (evt: PtyDataEvent) => void
  onStatus: (evt: PtyStatusEvent) => void
  onExit: (evt: PtyExitEvent) => void
}): Promise<{ ok: boolean; info?: PtySessionInfo; error?: string }> {
  const {
    sessionId,
    cwd,
    cols = 110,
    rows = 28,
    mode,
    profile,
    initialPrompt,
    extraDirs,
    extraEnv,
    onData,
    onStatus,
    onExit
  } = params

  // Replace existing session with same ID cleanly
  if (sessions.has(sessionId)) {
    killPtySession(sessionId)
  }

  const safeCwd = cwd && existsSync(cwd) ? cwd : process.cwd()
  const isWin = process.platform === 'win32'
  let file = isWin ? 'powershell.exe' : process.env.SHELL || '/bin/bash'
  let args: string[] = isWin ? ['-NoLogo'] : []
  let label = isWin ? 'PowerShell 终端' : 'Shell 终端'
  let deferStdinPrompt: string | undefined

  const mergedEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') mergedEnv[k] = v
  }
  Object.assign(mergedEnv, extraEnv || {}, profile?.env || {})

  if (mode === 'agent_tui' && profile) {
    const envCtx = await buildDiscoveryEnvironment()
    const found = discoverAgentBinary(profile, envCtx)
    if (!found.installed || !found.runnable || !found.resolvedPath) {
      return {
        ok: false,
        error: found.hint || `未找到可运行的 ${profile.name} CLI，无法在终端中启动`
      }
    }

    const built = buildInteractiveLaunchArgs(profile, initialPrompt, extraDirs)
    deferStdinPrompt = built.deferStdinPrompt
    label = `${profile.name} (交互式 TUI)`

    // DeepSeek Harness desktop bundle only ships `headless` profile (requires a task argument).
    // When user launches with an empty prompt, open an interactive PowerShell with `dsh` pre-wired
    // instead of exiting immediately with `dsh: a task is required`.
    const isDshHeadlessWithoutTask =
      profile.id === 'deepseek-harness' &&
      !(initialPrompt || '').trim() &&
      found.resolvedPath.toLowerCase().endsWith('dsh.cmd')

    if (isDshHeadlessWithoutTask && isWin) {
      const escapedPath = found.resolvedPath.replace(/'/g, "''")
      const initCmd = [
        `function global:dsh { & '${escapedPath}' @args }`,
        `Write-Host 'DeepSeek Harness (dsh) 终端已就绪（桌面版仅含 headless 模式，需传任务文本）' -ForegroundColor Cyan`,
        `Write-Host '示例: dsh --profile headless "分析当前目录结构"' -ForegroundColor DarkGray`
      ].join('; ')
      file = 'powershell.exe'
      args = ['-NoLogo', '-NoExit', '-Command', initCmd]
      label = `${profile.name} (dsh 交互 Shell)`
    } else if (found.runtimeExecutable) {
      file = found.runtimeExecutable
      args = [found.resolvedPath, ...built.args]
    } else if (isWin && found.resolvedPath.toLowerCase().endsWith('.cmd')) {
      file = 'cmd.exe'
      args = ['/d', '/c', found.resolvedPath, ...built.args]
    } else {
      file = found.resolvedPath
      args = built.args
    }
  }

  try {
    const term = pty.spawn(file, args, {
      name: 'xterm-256color',
      cols: Math.max(40, cols),
      rows: Math.max(12, rows),
      cwd: safeCwd,
      env: mergedEnv
    })

    const info: PtySessionInfo = {
      sessionId,
      label,
      cwd: safeCwd,
      mode,
      agentId: profile?.id,
      state: 'starting'
    }

    const managed: ManagedPtySession = {
      info,
      term,
      buffer: '',
      idleTimer: null,
      promptTimer: null,
      promptInjected: false
    }
    sessions.set(sessionId, managed)
    onStatus({ sessionId, state: 'starting' })

    const setState = (next: PtySessionState): void => {
      if (managed.info.state === next) return
      managed.info.state = next
      onStatus({ sessionId, state: next })
    }

    term.onData((data) => {
      managed.buffer += data
      if (managed.buffer.length > MAX_BUFFER_CHARS) {
        managed.buffer = managed.buffer.slice(-MAX_BUFFER_CHARS)
      }
      onData({ sessionId, data })

      // Check Orca-compatible OSC 7501 status or fall back to activity heartbeat
      const oscState = parseOscAgentState(data)
      if (oscState) {
        setState(oscState)
      } else {
        setState('working')
        if (managed.idleTimer) clearTimeout(managed.idleTimer)
        managed.idleTimer = setTimeout(() => {
          if (sessions.has(sessionId) && managed.info.state === 'working') {
            setState('idle')
          }
        }, 1800)
      }

      // Deferred stdin prompt injection once TUI renders its first frame & settles
      if (deferStdinPrompt && !managed.promptInjected) {
        if (managed.promptTimer) clearTimeout(managed.promptTimer)
        const delay = profile?.interactiveReadyDelayMs ?? 1800
        managed.promptTimer = setTimeout(() => {
          if (!managed.promptInjected && sessions.has(sessionId)) {
            managed.promptInjected = true
            term.write(`${deferStdinPrompt}\r`)
          }
        }, delay)
      }
    })

    term.onExit(({ exitCode }) => {
      if (managed.idleTimer) clearTimeout(managed.idleTimer)
      if (managed.promptTimer) clearTimeout(managed.promptTimer)
      managed.info.state = 'exited'
      onStatus({ sessionId, state: 'exited' })
      onExit({ sessionId, exitCode })
      sessions.delete(sessionId)
    })

    return { ok: true, info }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export function writePtySession(sessionId: string, data: string): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  s.term.write(data)
  return true
}

export function resizePtySession(sessionId: string, cols: number, rows: number): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  try {
    s.term.resize(Math.max(20, Math.floor(cols)), Math.max(6, Math.floor(rows)))
    return true
  } catch {
    return false
  }
}

export function killPtySession(sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s) return false
  if (s.idleTimer) clearTimeout(s.idleTimer)
  if (s.promptTimer) clearTimeout(s.promptTimer)
  try {
    s.term.kill()
  } catch {
    // ignore already exited
  }
  sessions.delete(sessionId)
  return true
}

export function killAllPtySessions(): void {
  for (const id of [...sessions.keys()]) {
    killPtySession(id)
  }
}

export function listPtySessions(): PtySessionInfo[] {
  return [...sessions.values()].map((s) => ({ ...s.info }))
}

export function getPtySnapshot(sessionId: string): { info: PtySessionInfo | null; buffer: string } {
  const s = sessions.get(sessionId)
  if (!s) return { info: null, buffer: '' }
  return { info: { ...s.info }, buffer: s.buffer }
}
