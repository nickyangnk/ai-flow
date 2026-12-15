import React, { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type {
  AgentDetectionResult,
  CliAgentProfile,
  PtySessionState
} from '@shared/types'

interface XtermPanelProps {
  sessionId: string
  cwd: string
  extraDirs?: string[]
  agentProfiles: CliAgentProfile[]
  detectedAgents: AgentDetectionResult[]
  defaultPrompt?: string
  heightClass?: string
}

const STATE_BADGE: Record<PtySessionState, { label: string; cls: string }> = {
  starting: { label: '启动中', cls: 'tint-primary' },
  working: { label: '执行中', cls: 'tint-warning' },
  idle: { label: '空闲待输入', cls: 'tint-success' },
  exited: { label: '未运行 / 已退出', cls: 'tint-muted' }
}

export function XtermPanel(props: XtermPanelProps): React.JSX.Element {
  const { sessionId, cwd, extraDirs, agentProfiles, detectedAgents } = props
  const containerRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  const runnableAgents = agentProfiles.filter((p) =>
    detectedAgents.some((d) => d.id === p.id && d.runnable)
  )
  const defaultTarget =
    runnableAgents.find((a) => a.id === 'workbuddy-codebuddy')?.id ||
    runnableAgents[0]?.id ||
    '__shell__'

  const [target, setTarget] = useState<string>(defaultTarget)
  const [initialPrompt, setInitialPrompt] = useState(props.defaultPrompt || '')
  const [quickSend, setQuickSend] = useState('')
  const [sessionState, setSessionState] = useState<PtySessionState>('exited')
  const [activeLabel, setActiveLabel] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [pasteNotice, setPasteNotice] = useState('')
  const [dragOver, setDragOver] = useState(false)

  const flashNotice = (msg: string): void => {
    setPasteNotice(msg)
    window.setTimeout(() => setPasteNotice((cur) => (cur === msg ? '' : cur)), 3500)
  }

  // Keep target synced when detection finishes and current selection is not runnable
  useEffect(() => {
    if (target === '__shell__') return
    if (!runnableAgents.some((a) => a.id === target) && runnableAgents.length > 0) {
      setTarget(
        runnableAgents.find((a) => a.id === 'workbuddy-codebuddy')?.id || runnableAgents[0].id
      )
    }
  }, [detectedAgents])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
      theme: {
        background: '#0d1117',
        foreground: '#e6edf3',
        cursor: '#58a6ff',
        selectionBackground: 'rgba(88, 166, 255, 0.35)'
      },
      scrollback: 3000
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    fit.fit()

    termRef.current = term
    fitRef.current = fit

    const hasPty = typeof window !== 'undefined' && Boolean(window.orcaFlow?.pty)

    // Intercept Ctrl+V (supports clipboard screenshots + text) and smart Ctrl+C (copy selection vs interrupt)
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true
      const mod = ev.ctrlKey || ev.metaKey
      if (mod && ev.key.toLowerCase() === 'v') {
        if (hasPty) {
          ev.preventDefault()
          void window.orcaFlow.pty.pasteClipboard(sessionId).then((res) => {
            if (res.ok && res.kind === 'image' && res.path) {
              const name = res.path.split(/[\\/]/).pop() || res.path
              flashNotice(`已将剪贴板图片保存并注入终端：${name}`)
            }
          })
          return false
        }
      }
      if (mod && ev.key.toLowerCase() === 'c' && term.hasSelection()) {
        const sel = term.getSelection()
        if (sel) {
          void navigator.clipboard?.writeText(sel)
          term.clearSelection()
          return false
        }
      }
      return true
    })

    // Restore existing live session scrollback when switching back to this tab
    if (hasPty) {
      window.orcaFlow.pty.snapshot(sessionId).then((snap) => {
        if (snap.info) {
          setSessionState(snap.info.state)
          setActiveLabel(snap.info.label)
          if (snap.buffer) {
            term.write(snap.buffer)
          }
          void window.orcaFlow.pty.resize(sessionId, term.cols, term.rows)
        } else {
          term.writeln('\x1b[90mOrcaFlow 内嵌交互式终端（ConPTY + xterm.js）已就绪。\x1b[0m')
          term.writeln('\x1b[90m在上方选择已探测的本机 Agent 或 PowerShell，点击「▶ 启动交互式终端」即可直接交互。\x1b[0m')
        }
      })
    }

    const onInput = term.onData((data) => {
      if (hasPty) {
        void window.orcaFlow.pty.write(sessionId, data)
      }
    })

    const unsubData = hasPty
      ? window.orcaFlow.pty.onData((evt) => {
          if (evt.sessionId === sessionId) {
            term.write(evt.data)
          }
        })
      : undefined

    const unsubStatus = hasPty
      ? window.orcaFlow.pty.onStatus((evt) => {
          if (evt.sessionId === sessionId) {
            setSessionState(evt.state)
          }
        })
      : undefined

    const unsubExit = hasPty
      ? window.orcaFlow.pty.onExit((evt) => {
          if (evt.sessionId === sessionId) {
            term.writeln(`\r\n\x1b[33m[会话已结束，退出码 ${evt.exitCode}]\x1b[0m`)
            setSessionState('exited')
          }
        })
      : undefined

    const ro = new ResizeObserver(() => {
      try {
        fit.fit()
        if (hasPty && term.cols > 0 && term.rows > 0) {
          void window.orcaFlow.pty.resize(sessionId, term.cols, term.rows)
        }
      } catch {
        // ignore layout transition resize
      }
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      onInput.dispose()
      unsubData?.()
      unsubStatus?.()
      unsubExit?.()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [sessionId])

  const handleStart = async (): Promise<void> => {
    if (typeof window === 'undefined' || !window.orcaFlow?.pty) {
      setErrorMsg('请在 Electron 桌面端内启动交互式终端')
      return
    }
    setErrorMsg('')
    termRef.current?.clear()
    fitRef.current?.fit()

    const isShell = target === '__shell__'
    const profile = isShell ? undefined : agentProfiles.find((p) => p.id === target)
    const res = await window.orcaFlow.pty.start({
      sessionId,
      cwd,
      cols: termRef.current?.cols || 110,
      rows: termRef.current?.rows || 26,
      mode: isShell ? 'shell' : 'agent_tui',
      profile,
      initialPrompt: isShell ? undefined : initialPrompt,
      extraDirs
    })

    if (!res.ok) {
      setErrorMsg(res.error || '启动交互式终端失败')
      return
    }
    setActiveLabel(res.info?.label || '')
    setSessionState(res.info?.state || 'starting')
    termRef.current?.focus()
  }

  const handleSendQuick = async (): Promise<void> => {
    if (!quickSend.trim() || !window.orcaFlow?.pty) return
    await window.orcaFlow.pty.write(sessionId, `${quickSend}\r`)
    setQuickSend('')
    termRef.current?.focus()
  }

  const handleCtrlC = async (): Promise<void> => {
    if (!window.orcaFlow?.pty) return
    await window.orcaFlow.pty.write(sessionId, '\x03')
    termRef.current?.focus()
  }

  const handleKill = async (): Promise<void> => {
    if (!window.orcaFlow?.pty) return
    await window.orcaFlow.pty.kill(sessionId)
    setSessionState('exited')
  }

  const handleInsertImage = async (): Promise<void> => {
    if (!window.orcaFlow?.pty) return
    // First try clipboard screenshot; if none, open native image picker
    const clip = await window.orcaFlow.pty.pasteClipboard(sessionId)
    if (clip.ok && clip.kind === 'image' && clip.path) {
      const name = clip.path.split(/[\\/]/).pop() || clip.path
      flashNotice(`已粘贴剪贴板图片：${name}`)
      termRef.current?.focus()
      return
    }
    const picked = await window.orcaFlow.dialog.pickImage()
    if (!picked) return
    const formatted = /\s/.test(picked) ? `"${picked}" ` : `${picked} `
    await window.orcaFlow.pty.write(sessionId, formatted)
    const name = picked.split(/[\\/]/).pop() || picked
    flashNotice(`已插入图片路径：${name}`)
    termRef.current?.focus()
  }

  const handleDropFiles = async (e: React.DragEvent<HTMLDivElement>): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    if (!window.orcaFlow?.pty) return
    const files = Array.from(e.dataTransfer.files || [])
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const buf = await file.arrayBuffer()
        const bytes = new Uint8Array(buf)
        let binary = ''
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
        const b64 = btoa(binary)
        const ext = file.name.split('.').pop() || 'png'
        const res = await window.orcaFlow.pty.saveImageBytes(sessionId, ext, b64)
        if (res.ok && res.path) {
          const name = res.path.split(/[\\/]/).pop() || res.path
          flashNotice(`已拖入图片并注入终端：${name}`)
        }
      }
    }
    termRef.current?.focus()
  }

  const badge = STATE_BADGE[sessionState]
  const isAlive = sessionState !== 'exited'

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden flex flex-col">
      {/* Control Toolbar */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className="bg-[var(--card)] border border-[var(--border)] rounded-md px-2.5 py-1 text-xs text-[var(--foreground)]"
          >
            {runnableAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id === 'deepseek-harness'
                  ? `${a.name}（需填初始指令 / dsh Shell）`
                  : `${a.name}（全屏交互式 TUI）`}
              </option>
            ))}
            <option value="__shell__">本机 PowerShell / Shell 终端</option>
          </select>

          <button
            onClick={() => void handleStart()}
            className="px-3 py-1 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer select-none"
          >
            {isAlive ? '↻ 重启会话' : '▶ 启动交互式终端'}
          </button>

          <span className={`px-2 py-0.5 rounded-full border text-[11px] ${badge.cls}`}>
            {badge.label}
          </span>
          {activeLabel && isAlive && (
            <span className="text-[11px] text-[var(--muted-foreground)] truncate max-w-52">
              {activeLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 select-none">
          {isAlive && (
            <>
              <button
                onClick={() => void handleInsertImage()}
                className="px-2 py-1 rounded border tint-primary cursor-pointer"
                title="粘贴剪贴板截图或选择本地图片（在终端内按 Ctrl+V 也支持直接粘贴截图）"
              >
                🖼 粘贴/插入图片
              </button>
              <button
                onClick={() => void handleCtrlC()}
                className="px-2 py-1 rounded border border-[var(--border)] hover:border-[var(--warning)] text-[var(--warning)] cursor-pointer"
                title="发送 Ctrl+C 中断当前操作"
              >
                Ctrl+C
              </button>
              <button
                onClick={() => void handleKill()}
                className="px-2 py-1 rounded border border-[var(--error)] text-[var(--error)] cursor-pointer"
              >
                关闭会话
              </button>
            </>
          )}
          <button
            onClick={() => termRef.current?.clear()}
            className="px-2 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
          >
            清屏
          </button>
        </div>
      </div>

      {/* Optional Initial Prompt Bar (before launch) or Quick Send Bar (while running) */}
      <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--background)] flex items-center gap-2 text-xs">
        {isAlive ? (
          <>
            <input
              value={quickSend}
              onChange={(e) => setQuickSend(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSendQuick()
              }}
              placeholder="可直接点击下方黑框输入，或在此输入指令按回车发送到终端（如 /login、/help）..."
              className="flex-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1 text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
            />
            <button
              onClick={() => void handleSendQuick()}
              className="px-3 py-1 rounded border tint-primary font-medium cursor-pointer shrink-0 select-none"
            >
              发送 ↵
            </button>
          </>
        ) : (
          <>
            <span className="text-[var(--muted-foreground)] shrink-0">初始指令（可选）：</span>
            <input
              value={initialPrompt}
              onChange={(e) => setInitialPrompt(e.target.value)}
              placeholder="留空直接打开交互式 TUI（推荐首次登录或自由对话），或填入自动注入的首条任务指令..."
              className="flex-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1 text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
            />
            <span className="mono text-[10px] text-[var(--muted-foreground)] truncate max-w-44" title={cwd}>
              cwd: {cwd}
            </span>
          </>
        )}
      </div>

      {errorMsg && (
        <div className="px-3.5 py-2 border-b border-[var(--error)] tint-error text-xs">{errorMsg}</div>
      )}
      {pasteNotice && (
        <div className="px-3.5 py-1.5 border-b border-[var(--primary)] tint-success text-xs">
          ✓ {pasteNotice}
        </div>
      )}

      {/* Real xterm.js Viewport (supports Ctrl+V screenshot paste & image drag-and-drop) */}
      <div
        ref={containerRef}
        onClick={() => termRef.current?.focus()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => void handleDropFiles(e)}
        className={`w-full bg-[#0d1117] p-2 transition ${
          dragOver ? 'ring-2 ring-inset ring-[var(--primary)]' : ''
        } ${props.heightClass || 'h-[360px]'}`}
      />
    </div>
  )
}
