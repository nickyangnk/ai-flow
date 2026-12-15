import React, { useState } from 'react'
import type { WorkbenchState } from '@shared/types'
import { AUTOPILOT_STEPS, ScoreBars, TYPE_META } from './ui-meta'

interface AutopilotViewProps {
  state: WorkbenchState
  simRunning: boolean
  onStartSim: () => void
  onOpenPolicy: () => void
  onOpenInbox: () => void
  onOpenTrace: (itemId: string) => void
  onJumpToApproval: (itemId: string) => void
  onEmergencyBrake: (runId: string) => void
  onRevertRun: (runId: string) => void
  onToggleScanner: (enabled: boolean) => void
  onManualScan: () => void
  onForceClaim: (feedIdx: number) => void
}

export function AutopilotView(props: AutopilotViewProps): React.JSX.Element {
  const { state, simRunning } = props
  const [tab, setTab] = useState<'runs' | 'scanner'>('runs')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const runningCount = state.autopilotRuns.filter((r) => r.status === 'running').length
  const doneCount = state.autopilotRuns.filter((r) => r.status === 'completed').length
  const guardrailCount = state.approvals.filter(
    (a) => a.stopType === 'guardrail' || a.stopType === 'circuit_breaker' || a.stopType === 'kb_conflict'
  ).length

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 py-3.5 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-sm font-semibold">AI 自治中控台</h1>
          <span
            className={`text-xs px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 ${
              state.scanner.enabled ? 'tint-success' : 'tint-muted'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${state.scanner.enabled ? 'pulse-dot' : ''}`}
              style={{ background: 'currentColor' }}
            />
            {state.scanner.enabled ? '巡检运行中' : '巡检已暂停'}
          </span>
          <span className="text-xs text-[var(--muted-foreground)]">
            驾驶中 <b className="text-[var(--foreground)]">{runningCount}</b> · 已交付{' '}
            <b className="text-[var(--success)]">{doneCount}</b> · 待人工介入{' '}
            <b className="text-[var(--error)]">{state.approvals.length}</b>
            {guardrailCount > 0 ? `（含 ${guardrailCount} 项红线/冲突/熔断）` : ''}
          </span>
        </div>
        <div className="flex items-center gap-2.5 select-none">
          <button
            onClick={props.onOpenPolicy}
            className="px-3 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] text-xs cursor-pointer"
          >
            权责矩阵
          </button>
          <button
            onClick={props.onStartSim}
            disabled={simRunning}
            className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-semibold cursor-pointer hover:opacity-90 disabled:opacity-60"
          >
            {simRunning ? '⏳ 实时分步推演中...' : '▶ 启动 AI 全流程实景推演'}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        <div className="lg:col-span-8 border-r border-[var(--border)] flex flex-col min-h-0">
          <div className="px-6 pt-2.5 border-b border-[var(--border)] bg-[var(--card)] flex items-center justify-between select-none">
            <div className="flex items-center gap-5 text-xs">
              <button
                onClick={() => setTab('runs')}
                className={`pb-2.5 border-b-2 cursor-pointer transition ${
                  tab === 'runs'
                    ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                    : 'border-transparent text-[var(--muted-foreground)]'
                }`}
              >
                实时自动驾驶泳道 ({state.autopilotRuns.length})
              </button>
              <button
                onClick={() => setTab('scanner')}
                className={`pb-2.5 border-b-2 cursor-pointer transition ${
                  tab === 'scanner'
                    ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                    : 'border-transparent text-[var(--muted-foreground)]'
                }`}
              >
                巡检雷达扫描记录 ({state.scanner.feed.length})
              </button>
            </div>
            <span className="text-xs text-[var(--muted-foreground)] pb-2">
              硬红线：{state.guardrails.highRiskPaths ? 'payment / DDL 强拦截' : '已关闭'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {tab === 'runs' ? (
              state.autopilotRuns.map((run) => {
                const t = TYPE_META[run.type]
                const isExp = Boolean(expanded[run.id])
                const hasPendingApp = state.approvals.some((a) => a.itemId === run.itemId)

                return (
                  <div
                    key={run.id}
                    className={`p-5 rounded-xl border bg-[var(--card)] space-y-4 text-xs ${
                      run.status === 'stopped_guardrail'
                        ? 'border-[var(--error)]'
                        : run.status === 'running'
                          ? 'border-[var(--primary)]'
                          : 'border-[var(--card-border)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded border ${t.cls}`}>{t.label}</span>
                          <span className="mono font-semibold">{run.itemId}</span>
                          {run.status === 'running' && (
                            <span className="px-2 py-0.5 rounded-full border tint-primary font-medium flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full pulse-dot" style={{ background: 'currentColor' }} />
                              自动推进中
                            </span>
                          )}
                          {run.status === 'completed' && (
                            <span className="px-2 py-0.5 rounded-full border tint-success font-medium">✓ 已全自动入池</span>
                          )}
                          {run.status === 'stopped_guardrail' && (
                            <span className="px-2 py-0.5 rounded-full border tint-error font-semibold">🛑 红线急刹</span>
                          )}
                          {run.status === 'paused_manual' && (
                            <span className="px-2 py-0.5 rounded-full border tint-warning font-medium">✋ 已接管暂停</span>
                          )}
                        </div>
                        <div className="font-semibold text-sm">{run.title}</div>
                        <div className="text-[var(--muted-foreground)]">
                          仓库 <span className="mono text-[var(--foreground)]">{run.repo}</span> · 编审分离：{run.coder} →{' '}
                          {run.reviewer}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 select-none">
                        <button
                          onClick={() => props.onOpenTrace(run.itemId)}
                          className="px-2.5 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                        >
                          流水线
                        </button>
                        {run.status === 'running' && (
                          <button
                            onClick={() => props.onEmergencyBrake(run.id)}
                            className="px-3 py-1.5 rounded-md border tint-error font-semibold cursor-pointer"
                          >
                            ⏸ 紧急刹车
                          </button>
                        )}
                        {run.status === 'completed' && !run.reverted && (
                          <button
                            onClick={() => props.onRevertRun(run.id)}
                            className="px-3 py-1.5 rounded-md border tint-warning cursor-pointer"
                          >
                            ↩ 撤回复核
                          </button>
                        )}
                        {(run.status === 'stopped_guardrail' || run.status === 'paused_manual') && hasPendingApp && (
                          <button
                            onClick={() => props.onJumpToApproval(run.itemId)}
                            className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                          >
                            去人工处理 →
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-6 gap-2 select-none">
                      {AUTOPILOT_STEPS.map((st, idx) => {
                        const isPast = idx < run.currentStep || (run.status === 'completed' && idx <= run.currentStep)
                        const isNow = idx === run.currentStep && run.status !== 'completed'
                        const isStop =
                          isNow && (run.status === 'stopped_guardrail' || run.status === 'paused_manual')
                        const cls = isStop
                          ? 'tint-error font-semibold'
                          : isPast
                            ? 'tint-success'
                            : isNow
                              ? 'tint-primary font-semibold'
                              : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                        return (
                          <div
                            key={st.short}
                            className={`px-1.5 py-2 rounded-lg border text-center whitespace-nowrap ${cls}`}
                            title={st.full}
                          >
                            {isStop ? '🛑 ' : isPast ? '✓ ' : isNow ? '● ' : ''}
                            {st.short}
                          </div>
                        )
                      })}
                    </div>

                    {run.stopReason && (
                      <div className="p-3 rounded-lg border tint-error font-medium">{run.stopReason}</div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--background)] border border-[var(--border)]">
                      <span className="mono text-[var(--muted-foreground)] truncate flex-1">{run.liveLog}</span>
                      <button
                        onClick={() => setExpanded((prev) => ({ ...prev, [run.id]: !prev[run.id] }))}
                        className="shrink-0 text-[var(--primary)] hover:underline cursor-pointer select-none"
                      >
                        {run.totalScore ? `异构审查 ${run.totalScore}分 · ` : ''}
                        {isExp ? '收起详情 ▴' : '四维证据 ▾'}
                      </button>
                    </div>
                    {isExp && (
                      <div className="pt-1">
                        <ScoreBars scores={run.scores} minConfidence={state.guardrails.minConfidence} />
                      </div>
                    )}
                  </div>
                )
              })
            ) : (
              <>
                <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-semibold">巡检扫描规则（上次扫描：{state.scanner.lastSyncTime}）</div>
                    <div className="mono text-[var(--muted-foreground)] mt-1">
                      {state.scanner.rules} · 每 {state.scanner.intervalSec}s
                    </div>
                  </div>
                  <div className="flex items-center gap-3 select-none">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={state.scanner.enabled}
                        onChange={(e) => props.onToggleScanner(e.target.checked)}
                        className="accent-[var(--primary)]"
                      />
                      <span>自动巡检</span>
                    </label>
                    <button
                      onClick={props.onManualScan}
                      className="px-3 py-1.5 rounded-md border tint-primary font-medium cursor-pointer"
                    >
                      立即扫描
                    </button>
                  </div>
                </div>
                {state.scanner.feed.map((f, idx) => (
                  <div
                    key={`${f.id}-${idx}`}
                    className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded border ${TYPE_META[f.type].cls}`}>
                          {TYPE_META[f.type].label}
                        </span>
                        <span className="mono text-[var(--muted-foreground)]">{f.id}</span>
                        <span className="text-[var(--muted-foreground)]">{f.time}</span>
                      </div>
                      <div className="font-semibold text-sm">{f.title}</div>
                      <div className="text-[var(--muted-foreground)]">{f.reason}</div>
                    </div>
                    <div className="shrink-0 select-none">
                      {f.status === 'claimed' ? (
                        <span className="px-2.5 py-1 rounded-md border tint-success">已认领</span>
                      ) : (
                        <button
                          onClick={() => props.onForceClaim(idx)}
                          className="px-3 py-1.5 rounded-md border tint-primary font-medium cursor-pointer"
                        >
                          手动强制认领
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 bg-[var(--background)] flex flex-col min-h-0">
          <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--sidebar)] flex items-center justify-between text-xs select-none">
            <span className="font-semibold">需要人工接管 ({state.approvals.length})</span>
            <button onClick={props.onOpenInbox} className="text-[var(--primary)] hover:underline cursor-pointer">
              进入收件箱 →
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            {state.approvals.length > 0 ? (
              state.approvals.map((a) => {
                const it = state.workItems.find((w) => w.id === a.itemId)
                return (
                  <div
                    key={a.id}
                    className="p-4 rounded-xl border border-[var(--card-border)] bg-[var(--card)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="mono font-semibold">{a.itemId}</span>
                      <span className="text-[var(--muted-foreground)]">{a.time}</span>
                    </div>
                    <div className="font-medium text-sm leading-snug">{it?.title || a.itemId}</div>
                    <div
                      className={`px-2.5 py-1 rounded-md border inline-block font-medium ${
                        a.stopType === 'guardrail'
                          ? 'tint-error'
                          : a.stopType === 'circuit_breaker' || a.stopType === 'kb_conflict'
                            ? 'tint-warning'
                            : 'tint-primary'
                      }`}
                    >
                      {a.stopTag}
                    </div>
                    <div className="text-[var(--muted-foreground)] leading-relaxed">{a.stopReason}</div>
                    <button
                      onClick={() => props.onJumpToApproval(a.itemId)}
                      className="w-full py-2 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer hover:opacity-90 select-none"
                    >
                      接管处理 ({a.gateLabel}) →
                    </button>
                  </div>
                )
              })
            ) : (
              <div className="p-10 text-center text-[var(--muted-foreground)]">
                🟢 暂无拦截项，AI 正在平稳运行。
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
