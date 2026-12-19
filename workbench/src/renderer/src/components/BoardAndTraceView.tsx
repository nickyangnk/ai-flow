import React, { useState } from 'react'
import type {
  AgentDetectionResult,
  AgentOutputEvent,
  EngineRunLogEvent,
  WorkbenchState,
  WorkItemType
} from '@shared/types'
import { ENV_META, PIPELINE_STAGES, TYPE_META } from './ui-meta'
import { EnvironmentVerification } from './EnvironmentVerification'
import { RemoteWork } from './IntegrationControls'
import { XtermPanel } from './XtermPanel'

interface BoardViewProps {
  state: WorkbenchState
  onOpenTrace: (itemId: string) => void
  onJumpToApproval: (itemId: string) => void
}

export function BoardView({ state, onOpenTrace, onJumpToApproval }: BoardViewProps): React.JSX.Element {
  const [mode, setMode] = useState<'kanban' | 'table'>('kanban')
  const [typeFilter, setTypeFilter] = useState<'all' | WorkItemType>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'waiting_human' | 'running' | 'escalated'>('all')
  const [search, setSearch] = useState('')

  const q = search.trim().toLowerCase()
  const items = state.workItems.filter((it) => {
    if (typeFilter !== 'all' && it.type !== typeFilter) return false
    const app = state.approvals.find((a) => a.itemId === it.id)
    const isEsc = app?.gateKind === 'escalated' || it.retryCount >= state.guardrails.maxAutoRetries
    if (statusFilter === 'waiting_human' && !app) return false
    if (statusFilter === 'escalated' && !isEsc) return false
    if (statusFilter === 'running' && (app || it.stageIdx >= 8 || (it.feedback && state.workflowRuns[it.id]?.status !== 'running'))) return false
    if (q && !(it.id + ' ' + it.title + ' ' + it.subtasks.map((s) => s.repo).join(' ')).toLowerCase().includes(q)) {
      return false
    }
    return true
  })

  const cols = [
    { title: '需求与方案', range: [0, 2], color: 'var(--error)' },
    { title: '编码与审核', range: [3, 4], color: 'var(--primary)' },
    { title: 'Dev / Test / Staging', range: [5, 7], color: 'var(--warning)' },
    { title: '预上线池', range: [8, 8], color: 'var(--chart-4)' },
    { title: '已发布生产', range: [9, 9], color: 'var(--success)' }
  ]

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 select-none">
          <span className="font-semibold text-sm mr-1">全景看板</span>
          {(['all', 'task', 'prod_defect', 'ticket'] as const).map((k) => (
            <button
              key={k}
              onClick={() => setTypeFilter(k)}
              className={`text-xs px-2 py-1 rounded-md border cursor-pointer ${
                typeFilter === k ? 'tint-primary font-medium' : 'border-[var(--border)] text-[var(--muted-foreground)]'
              }`}
            >
              {k === 'all' ? '全部' : TYPE_META[k].label}
            </button>
          ))}
          <span className="text-[var(--border)]">|</span>
          {(
            [
              { k: 'all', l: '所有状态' },
              { k: 'waiting_human', l: '待人工' },
              { k: 'running', l: 'AI 运行中' },
              { k: 'escalated', l: '已熔断' }
            ] as const
          ).map((s) => (
            <button
              key={s.k}
              onClick={() => setStatusFilter(s.k)}
              className={`text-xs px-2 py-1 rounded-md border cursor-pointer ${
                statusFilter === s.k
                  ? 'tint-warning font-medium'
                  : 'border-[var(--border)] text-[var(--muted-foreground)]'
              }`}
            >
              {s.l}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索编号、标题、仓库..."
            className="bg-[var(--background)] border border-[var(--border)] rounded-md px-2.5 py-1 text-xs w-44 text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
          />
          <div className="flex items-center gap-0.5 bg-[var(--background)] p-0.5 rounded-lg border border-[var(--border)] text-xs select-none">
            <button
              onClick={() => setMode('kanban')}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                mode === 'kanban' ? 'bg-[var(--card)] font-medium' : 'text-[var(--muted-foreground)]'
              }`}
            >
              泳道
            </button>
            <button
              onClick={() => setMode('table')}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                mode === 'table' ? 'bg-[var(--card)] font-medium' : 'text-[var(--muted-foreground)]'
              }`}
            >
              列表
            </button>
          </div>
        </div>
      </div>

      {mode === 'kanban' ? (
        <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 flex gap-3">
          {cols.map((col) => {
            const list = items.filter((i) => i.stageIdx >= col.range[0] && i.stageIdx <= col.range[1])
            return (
              <div
                key={col.title}
                className="min-w-[216px] flex-1 flex flex-col rounded-xl bg-[var(--background)] border border-[var(--border)] overflow-hidden"
              >
                <div className="px-3 py-2.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex justify-between text-xs font-semibold select-none">
                  <span className="flex items-center gap-2 truncate">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: col.color }} />
                    {col.title}
                  </span>
                  <span className="text-[var(--muted-foreground)]">{list.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                  {list.length > 0 ? (
                    list.map((it) => {
                      const app = state.approvals.find((a) => a.itemId === it.id)
                      const isEsc = app?.gateKind === 'escalated' || it.retryCount >= state.guardrails.maxAutoRetries
                      return (
                        <div
                          key={it.id}
                          onClick={() => onOpenTrace(it.id)}
                          className="p-3 rounded-xl bg-[var(--card)] border border-[var(--card-border)] hover:border-[var(--primary)] cursor-pointer space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className={`px-1.5 py-0.5 rounded border ${TYPE_META[it.type].cls}`}>
                              {TYPE_META[it.type].label}
                            </span>
                            <span className="mono text-[var(--muted-foreground)]">{it.id}</span>
                          </div>
                          <div className="font-medium leading-snug line-clamp-2">{it.title}</div>
                          <div className="text-[var(--muted-foreground)] mono truncate">
                            {it.subtasks.map((s) => s.repo).join(', ')}
                          </div>
                          <div className="pt-1.5 border-t border-[var(--border)] flex items-center justify-between gap-1">
                            {isEsc ? (
                              <span className="px-1.5 py-0.5 rounded border tint-error font-medium">
                                🛑 熔断 {it.retryCount}/{state.guardrails.maxAutoRetries}
                              </span>
                            ) : app ? (
                              <span className="px-1.5 py-0.5 rounded border tint-error">待{app.gateLabel}</span>
                            ) : state.workflowRuns[it.id]?.verification ? (
                              <span className="px-1.5 py-0.5 rounded border tint-warning">{it.env.toUpperCase()} · 待验证</span>
                            ) : it.feedback && !state.workflowRuns[it.id] ? (
                              <span className="px-1.5 py-0.5 rounded border tint-muted">反馈 · 待启动</span>
                            ) : it.stageIdx >= 8 ? (
                              <span className="px-1.5 py-0.5 rounded border tint-success">
                                {it.stageIdx === 9 ? '已上线' : '待发布'}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded border tint-primary flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full pulse-dot" style={{ background: 'currentColor' }} />
                                AI 推进
                              </span>
                            )}
                            {app ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onJumpToApproval(it.id)
                                }}
                                className="text-[var(--primary)] font-medium hover:underline cursor-pointer select-none"
                              >
                                去处理 →
                              </button>
                            ) : (
                              <span className="text-[var(--muted-foreground)]">{PIPELINE_STAGES[it.stageIdx]?.name}</span>
                            )}
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="p-6 text-center text-xs text-[var(--muted-foreground)]">暂无匹配项</div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-auto p-5">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[var(--sidebar)] border-b border-[var(--border)] text-[var(--muted-foreground)] select-none">
                  <th className="p-3">编号 / 类型</th>
                  <th className="p-3">标题</th>
                  <th className="p-3">仓库</th>
                  <th className="p-3">当前阶段</th>
                  <th className="p-3">状态</th>
                  <th className="p-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {items.map((it) => {
                  const app = state.approvals.find((a) => a.itemId === it.id)
                  return (
                    <tr key={it.id} onClick={() => onOpenTrace(it.id)} className="row-hover cursor-pointer">
                      <td className="p-3 whitespace-nowrap">
                        <span className={`px-1.5 py-0.5 rounded border ${TYPE_META[it.type].cls} mr-1.5`}>
                          {TYPE_META[it.type].label}
                        </span>
                        <span className="mono font-medium">{it.id}</span>
                      </td>
                      <td className="p-3 font-medium">{it.title}</td>
                      <td className="p-3 mono text-[var(--muted-foreground)]">
                        {it.subtasks.map((s) => s.repo).join(', ')}
                      </td>
                      <td className="p-3">{it.feedback && !state.workflowRuns[it.id] ? '反馈 · 待启动' : PIPELINE_STAGES[it.stageIdx]?.name}</td>
                      <td className="p-3">
                        {app ? (
                          <span className="px-2 py-0.5 rounded border tint-error">{app.stopTag}</span>
                        ) : (
                          <span className={`px-2 py-0.5 rounded border ${ENV_META[it.env].cls}`}>
                            {ENV_META[it.env].label}
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        {app ? (
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              onJumpToApproval(it.id)
                            }}
                            className="text-[var(--primary)] font-medium hover:underline cursor-pointer"
                          >
                            去处理 →
                          </button>
                        ) : (
                          <span className="text-[var(--muted-foreground)]">追踪 →</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

interface TraceViewProps {
  state: WorkbenchState
  itemId: string
  initialTab: string
  backLabel: string
  detectedAgents: AgentDetectionResult[]
  agentLogs: AgentOutputEvent[]
  engineLogs: EngineRunLogEvent[]
  activeRunIds: string[]
  onBack: () => void
  onJumpToApproval: (itemId: string) => void
  onStartWorkflow: (itemId: string) => void
  onRetryWorkflow: (itemId: string) => void
  onPauseWorkflow: (itemId: string) => void
  onCreateWorktree: (itemId: string, subIdx: number) => void
  onRunCliAgent: (itemId: string, subIdx: number, profileId: string, prompt: string) => void
  onStopCliAgent: (runId: string) => void
  onExecShell: (itemId: string, subIdx: number, cmd: string) => void
}

export function TraceView(props: TraceViewProps): React.JSX.Element {
  const { state, itemId } = props
  const it = state.workItems.find((w) => w.id === itemId) || state.workItems[0]
  const [tab, setTab] = useState(props.initialTab || 'overview')
  const [terminalIdx, setTerminalIdx] = useState(0)
  const [shellCmd, setShellCmd] = useState('')
  const [selectedAgentId, setSelectedAgentId] = useState(state.agentProfiles[0]?.id || 'claude-code')
  const [agentPrompt, setAgentPrompt] = useState(
    it ? `请阅读需求与方案并完成 ${it.id}（${it.title}）的代码实现与单元测试` : ''
  )

  if (!it) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-xs text-[var(--muted-foreground)] space-y-3">
        <div>当前工作区暂无工作项</div>
        <button
          onClick={props.onBack}
          className="px-3 py-1.5 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
        >
          ← 返回{props.backLabel}
        </button>
      </div>
    )
  }

  const app = state.approvals.find((a) => a.itemId === it.id)
  const wfRun = state.workflowRuns?.[it.id]
  const wfDef = wfRun ? state.workflows[wfRun.workflowKey] : Object.values(state.workflows)[0]
  const isEsc =
    app?.gateKind === 'escalated' ||
    wfRun?.status === 'paused_escalated' ||
    it.retryCount >= state.guardrails.maxAutoRetries
  const itemLogs = props.agentLogs.filter((l) => l.itemId === it.id)
  const itemEngineLogs = props.engineLogs.filter((l) => l.workItemId === it.id)
  const runIdForItem = props.activeRunIds.find((rid) => rid.startsWith(`cli-${it.id}`))
  const terminalRepo = it.subtasks[terminalIdx] || it.subtasks[0]
  const taskSpace = state.spaces[it.feedback?.spaceId || it.spaceId || state.spaceId]
  const capped = it.retryCount >= state.guardrails.maxAutoRetries

  const tabs = [
    { k: 'overview', l: '需求与方案' },
    { k: 'engine', l: `状态机轨迹 (${wfRun?.executions.length || 0})` },
    { k: 'subtasks', l: `Worktree 与 Agent (${it.subtasks.length})` },
    { k: 'terminal', l: 'Orca 终端 (真实执行)' },
    { k: 'defects', l: `缺陷自愈 (${it.defects.length})` },
    { k: 'kb', l: `知识库与发布 (${it.kbLogs.length})` }
  ]

  const runStatusLabel: Record<string, { label: string; cls: string }> = {
    running: { label: '⚡ 引擎运行中', cls: 'tint-primary' },
    waiting_signal: { label: '待环境验证', cls: 'tint-warning' },
    paused_human: { label: '👤 等待人工确认', cls: 'tint-warning' },
    paused_escalated: { label: '🛑 已熔断接管', cls: 'tint-error' },
    failed: { label: '✕ 节点执行失败', cls: 'tint-error' },
    completed: { label: '✓ 流程已完成', cls: 'tint-success' }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 py-3.5 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={props.onBack}
            className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer select-none"
          >
            ← 返回{props.backLabel}
          </button>
          <span className="mono font-semibold text-sm">{it.id}</span>
          {it.feedback && <span className="rounded border tint-primary px-2 py-0.5">{it.source}</span>}
          <span className="font-medium">{it.title}</span>
          {it.retryCount > 0 && (
            <span className={`px-2 py-0.5 rounded border ${isEsc ? 'tint-error' : 'tint-warning'}`}>
              ↩ 回环 {it.retryCount}/{state.guardrails.maxAutoRetries}
            </span>
          )}
          {wfRun && runStatusLabel[wfRun.status] && (
            <span className={`px-2 py-0.5 rounded border ${runStatusLabel[wfRun.status].cls}`}>
              {runStatusLabel[wfRun.status].label}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 select-none">
          {!wfRun ? (
            <button
              onClick={() => props.onStartWorkflow(it.id)}
              className="px-3 py-1.5 rounded-md border tint-primary font-medium cursor-pointer"
            >
              ▶ 启动真实工作流引擎
            </button>
          ) : wfRun.status === 'running' ? (
            <button
              onClick={() => props.onPauseWorkflow(it.id)}
              className="px-3 py-1.5 rounded-md border tint-error font-medium cursor-pointer"
            >
              ⏸ 紧急暂停
            </button>
          ) : wfRun.status === 'failed' || (wfRun.status === 'paused_human' && (!app || app.gateKind === 'code_review')) ? (
            <button
              onClick={() => props.onRetryWorkflow(it.id)}
              className="px-3 py-1.5 rounded-md border tint-warning font-medium cursor-pointer"
            >
              ↻ 重试 / 继续当前节点
            </button>
          ) : null}
          {app && (
            <button
              onClick={() => props.onJumpToApproval(it.id)}
              className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
            >
              前往人工处理 ({app.gateLabel}) →
            </button>
          )}
        </div>
      </div>

      {it.remote && <RemoteWork item={it} key={it.id} />}
      {wfRun?.verification && <EnvironmentVerification key={wfRun.verification.execId} run={wfRun} />}
      {wfRun?.lastError && (
        <div className="px-6 py-2.5 border-b border-[var(--error)] tint-error text-xs flex flex-wrap items-center justify-between gap-2">
          <span>引擎提示：{wfRun.lastError}</span>
          {wfRun.repair?.phase === 'escalated' && tab !== 'terminal' ?
            <button onClick={() => setTab('terminal')} className="rounded border px-3 py-1 cursor-pointer">打开 Orca 终端接管</button> :
          <button
            onClick={() => props.onRetryWorkflow(it.id)}
            className="px-2.5 py-1 rounded bg-[var(--card)] border border-[var(--border)] text-[var(--foreground)] cursor-pointer select-none"
          >
            {wfRun.repair?.phase === 'escalated' ? '已手动修复，继续流水线' : '↻ 重试此节点'}
          </button>}
        </div>
      )}

      <div className="px-6 py-3 border-b border-[var(--border)] bg-[var(--background)] overflow-x-auto flex items-center select-none">
        {(wfRun && wfDef ? wfDef.nodes : PIPELINE_STAGES).map((st, idx, arr) => {
          const activeIdx = wfRun ? wfRun.currentNodeIndex : it.stageIdx
          let cls = 'border-[var(--border)] text-[var(--muted-foreground)]'
          let prefix = ''
          if (idx < activeIdx || wfRun?.status === 'completed') {
            cls = 'tint-success'
            prefix = '✓ '
          } else if (idx === activeIdx) {
            if (isEsc || wfRun?.status === 'failed') {
              cls = 'tint-error font-semibold'
              prefix = '🛑 '
            } else if (app || wfRun?.status === 'paused_human' || wfRun?.status === 'waiting_signal') {
              cls = 'tint-warning font-semibold'
              prefix = '👤 '
            } else {
              cls = 'tint-primary font-semibold'
              prefix = '⚡ '
            }
          }
          return (
            <div key={st.id} className="flex items-center shrink-0">
              <span className={`px-2.5 py-1 rounded-lg border text-xs ${cls}`}>
                {prefix}
                {st.name}
              </span>
              {idx < arr.length - 1 && <span className="mx-1.5 text-[var(--muted-foreground)]">→</span>}
            </div>
          )
        })}
      </div>

      <div className="px-6 pt-2 border-b border-[var(--border)] bg-[var(--card)] flex gap-5 overflow-x-auto select-none">
        {tabs.map((t) => (
          <button
            key={t.k}
            onClick={() => setTab(t.k)}
            className={`pb-2.5 text-xs border-b-2 whitespace-nowrap cursor-pointer ${
              tab === t.k
                ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                : 'border-transparent text-[var(--muted-foreground)]'
            }`}
          >
            {t.l}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {tab === 'overview' && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)]">
              <div className="font-semibold text-[var(--muted-foreground)] mb-1.5">00-intake.md · 原始需求与背景</div>
              <pre className="whitespace-pre-wrap font-sans leading-relaxed">{it.intakeDoc}</pre>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)]">
                <div className="font-semibold mb-2">01-requirement.md</div>
                <pre className="text-[var(--muted-foreground)] whitespace-pre-wrap font-sans leading-relaxed">
                  {it.reqDoc}
                </pre>
              </div>
              <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)]">
                <div className="font-semibold mb-2">02-solution.md</div>
                <pre className="text-[var(--muted-foreground)] whitespace-pre-wrap font-sans leading-relaxed">
                  {it.solDoc || '（待需求确认后由 AI 自动生成）'}
                </pre>
              </div>
            </div>
          </div>
        )}

        {tab === 'engine' && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-sm">
                  Workflow DAG 引擎实例：{wfRun ? `${wfRun.runId}（${wfRun.workflowName}）` : '尚未启动'}
                </div>
                {wfRun && (
                  <div className="mono text-[11px] text-[var(--muted-foreground)] mt-0.5">
                    交接产物目录：{wfRun.contextDir}（含每步 context.json / result.json）
                  </div>
                )}
              </div>
              {!wfRun && (
                <button
                  onClick={() => props.onStartWorkflow(it.id)}
                  className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
                >
                  ▶ 启动真实工作流
                </button>
              )}
            </div>

            {wfRun && wfRun.executions.length > 0 ? (
              <div className="space-y-2">
                {wfRun.executions.map((ex) => (
                  <div
                    key={ex.execId}
                    className="p-3.5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{ex.nodeName}</span>
                        <span className="mono text-[11px] text-[var(--muted-foreground)]">
                          #{ex.nodeId} · 第 {ex.attempt} 次
                        </span>
                        {ex.engineUsed && (
                          <span className="mono px-1.5 py-0.5 rounded border tint-muted text-[10px]">
                            {ex.engineUsed}
                          </span>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] ${
                          ex.status === 'succeeded'
                            ? 'tint-success'
                            : ex.status === 'failed' || ex.status === 'rejected'
                              ? 'tint-error'
                              : ex.status === 'waiting_human' || ex.status === 'waiting_signal'
                                ? 'tint-warning'
                                : 'tint-primary'
                        }`}
                      >
                        {ex.status}
                      </span>
                    </div>
                    <div className="text-[var(--muted-foreground)] leading-relaxed">{ex.summary}</div>
                    {ex.outputFiles && ex.outputFiles.length > 0 && (
                      <div className="mono text-[11px] text-[var(--primary)]">
                        产物：{ex.outputFiles.join(', ')}
                      </div>
                    )}
                    {ex.error && <div className="text-[11px] text-[var(--error)]">{ex.error}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-xl border border-dashed border-[var(--border)] text-center text-[var(--muted-foreground)]">
                点击「▶ 启动真实工作流」后，引擎将严格按照 .workflow.yaml 顺序调度节点并记录每步执行轨迹。
              </div>
            )}

            {itemEngineLogs.length > 0 && (
              <div className="p-4 rounded-xl bg-[var(--background)] border border-[var(--border)] mono space-y-1 max-h-56 overflow-y-auto">
                <div className="font-semibold text-[var(--muted-foreground)] mb-1">实时引擎日志</div>
                {itemEngineLogs.map((l, i) => (
                  <div
                    key={i}
                    className={
                      l.level === 'error'
                        ? 'text-[var(--error)]'
                        : l.level === 'warn'
                          ? 'text-[var(--warning)]'
                          : 'text-[var(--foreground)]'
                    }
                  >
                    [{l.timestamp}] [{l.nodeId}] {l.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'subtasks' && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3">
              <div className="font-semibold text-sm">拉起本机 CLI Agent 执行编码 / 分析（真实子进程）</div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={selectedAgentId}
                  onChange={(e) => setSelectedAgentId(e.target.value)}
                  className="bg-[var(--background)] border border-[var(--border)] rounded-md px-2.5 py-1.5 text-[var(--foreground)]"
                >
                  {state.agentProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.command})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  className="flex-1 min-w-[260px] bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 text-[var(--foreground)]"
                />
                {runIdForItem ? (
                  <button
                    onClick={() => props.onStopCliAgent(runIdForItem)}
                    className="px-3.5 py-1.5 rounded-md border tint-error font-semibold cursor-pointer"
                  >
                    ⏸ 停止运行中 Agent
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      props.onRunCliAgent(it.id, 0, selectedAgentId, agentPrompt)
                      setTab('terminal')
                    }}
                    className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                  >
                    ▶ 拉起本机 CLI Agent
                  </button>
                )}
              </div>
            </div>

            {it.subtasks.map((s, idx) => (
              <div
                key={`${s.repo}-${idx}`}
                className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex flex-wrap justify-between items-center gap-3"
              >
                <div className="space-y-1">
                  <div className="mono font-semibold text-sm">{s.repo}</div>
                  <div className="mono text-[var(--muted-foreground)]">
                          分支: {s.branch} · Worktree: {s.worktree || '待创建'} · Agent: {s.agent}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 select-none">
                  <button
                    onClick={() => props.onCreateWorktree(it.id, idx)}
                    className="px-2.5 py-1 rounded-md border tint-primary font-medium cursor-pointer"
                  >
                    创建真实 Git Worktree
                  </button>
                  <span
                    className={`px-2 py-1 rounded border ${
                      (s.tests || '').includes('通过') ? 'tint-success' : 'tint-warning'
                    }`}
                  >
                    单测: {s.tests}
                  </span>
                  <span className="px-2.5 py-1 rounded border tint-muted">{s.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'terminal' && (
          <div className="space-y-4">
            {it.subtasks.length > 1 && <div className="flex gap-2 flex-wrap">{it.subtasks.map((sub, idx) =>
              <button key={sub.repo} onClick={() => setTerminalIdx(idx)}
                className={'text-xs px-3 py-1.5 border rounded cursor-pointer ' + (idx === terminalIdx ? 'tint-primary' : '')}>{sub.repo}</button>)}</div>}
            <XtermPanel key={terminalRepo?.repo}
              sessionId={`trace-${it.id}-${terminalIdx}`}
              cwd={
                (terminalRepo?.worktree && !terminalRepo.worktree.startsWith('.worktrees/')
                  ? terminalRepo.worktree
                  : terminalRepo?.repoPath) ||
                taskSpace?.kbPath ||
                '.'
              }
              extraDirs={[
                taskSpace?.kbPath || '',
                terminalRepo?.repoPath ? `${terminalRepo.repoPath}/.git` : ''
              ].filter(Boolean)}
              agentProfiles={state.agentProfiles}
              detectedAgents={props.detectedAgents}
              defaultPrompt={agentPrompt}
              heightClass="h-[420px]"
            />

            <div className="rounded-xl border border-[var(--border)] bg-[var(--background)] overflow-hidden flex flex-col mono text-xs">
              <div className="px-4 py-2 border-b border-[var(--border)] bg-[var(--sidebar)] flex justify-between items-center select-none">
                <span>非交互式后台 Agent 日志 · {it.id}</span>
                <div className="flex items-center gap-2">
                  {runIdForItem && (
                    <button
                      onClick={() => props.onStopCliAgent(runIdForItem)}
                      className="px-2 py-0.5 rounded border tint-error cursor-pointer"
                    >
                      停止进程
                    </button>
                  )}
                  <span className={isEsc ? 'text-[var(--error)]' : 'text-[var(--success)]'}>
                    ● {runIdForItem ? 'CLI Agent 运行中' : isEsc ? '已熔断暂停' : '空闲'}
                  </span>
                </div>
              </div>
              <div className="p-4 space-y-1.5 leading-relaxed max-h-52 overflow-y-auto whitespace-pre-wrap">
              {itemLogs.length > 0 ? (
                itemLogs.map((l, idx) => (
                  <div
                    key={idx}
                    className={
                      l.stream === 'stderr'
                        ? 'text-[var(--error)]'
                        : l.stream === 'system'
                          ? 'text-[var(--primary)]'
                          : 'text-[var(--foreground)]'
                    }
                  >
                    {l.text}
                  </div>
                ))
              ) : isEsc ? (
                <>
                  <div className="text-[var(--warning)]">
                    [retry 3/3] Attempting fix for YX-BUG-881 (dead-letter idempotency conflict)...
                  </div>
                  <div className="text-[var(--error)]">[test] FAIL tests/LogisticsRetryQueue.spec.ts</div>
                  <div className="text-[var(--error)]">
                    [circuit-breaker] Max retries reached → Paused for human takeover.
                  </div>
                </>
              ) : (
                <div className="text-[var(--muted-foreground)]">
                  $ 可在下方直接输入真实本机命令（如 git status / dir / node -v），或前往「Worktree 与 Agent」Tab 拉起本机 Claude Code / Codex / Gemini CLI。
                </div>
              )}
            </div>
            <div className="px-4 py-2.5 border-t border-[var(--border)] bg-[var(--card)] flex items-center gap-2">
              <span className="text-[var(--primary)] font-bold">$</span>
              <input
                type="text"
                value={shellCmd}
                onChange={(e) => setShellCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && shellCmd.trim()) {
                    props.onExecShell(it.id, terminalIdx, shellCmd.trim())
                    setShellCmd('')
                  }
                }}
                placeholder="输入本机命令并在 Worktree 中真实执行（回车运行）..."
                className="flex-1 bg-transparent border-0 outline-none text-[var(--foreground)]"
              />
            </div>
          </div>
          </div>
        )}

        {tab === 'defects' && (
          <div className="space-y-3 text-xs">
            <div className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex flex-wrap justify-between items-center gap-2">
              <span>
                自愈回环计数：<b className={capped ? 'text-[var(--error)]' : ''}>{it.retryCount}/{state.guardrails.maxAutoRetries}</b>
                {capped ? '（已触发熔断上限）' : ''}
              </span>
              <span className="text-[var(--muted-foreground)]">验证过程中可在页顶提报 Bug，完整记录见 04-defects.md</span>
            </div>
            {it.defects.length > 0 ? (
              it.defects.map((d, idx) => (
                <div
                  key={`${d.id}-${idx}`}
                  className="p-4 rounded-xl bg-[var(--card)] border border-[var(--card-border)] flex justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 break-all">
                    <b className="mono mr-2">{d.id} · {d.source === 'tests' ? '单测' : d.env.toUpperCase()} · {d.time}</b>
                    <p>{d.title}</p>
                    {d.reason && <p>{d.diagnosis === 'code_issue' ? '代码问题' : '需求问题'} · {d.reason}</p>}
                    {d.advice && <p className="text-[var(--muted-foreground)]">{d.advice}</p>}
                    {d.evidence && <details><summary className="cursor-pointer">日志摘要</summary>
                      <pre className="whitespace-pre-wrap select-text">{d.evidence}</pre></details>}
                    {d.attachments?.map((img, i) => <button key={img.id} onClick={() => void window.orcaFlow.shell.openPath(img.path)}
                      className="text-[var(--primary)] mr-3 cursor-pointer">查看截图 {i + 1}</button>)}
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded border ${
                      d.status === '已验证' ? 'tint-success' : d.status.includes('熔断') || d.status === '失败' ? 'tint-error' : 'tint-warning'
                    }`}
                  >
                    {d.status}
                  </span>
                </div>
              ))
            ) : (
              <div className="p-6 text-center text-[var(--muted-foreground)] rounded-xl border border-[var(--border)] bg-[var(--card)]">
                暂无验证失败或环境 Bug 记录
              </div>
            )}
          </div>
        )}

        {tab === 'kb' && (
          <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3 text-xs">
            <div className="font-semibold">本地知识库 (.kb/) 读写与发布轨迹</div>
            {it.kbLogs.length > 0 ? (
              it.kbLogs.map((k, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] flex flex-wrap justify-between gap-2"
                >
                  <div>
                    <span className="px-2 py-0.5 rounded border tint-primary mr-2">{k.action}</span>
                    <span className="mono font-medium">{k.file}</span>
                    <div className="text-[var(--muted-foreground)] mt-1">{k.note}</div>
                  </div>
                  <span className="text-[var(--muted-foreground)]">{k.time}</span>
                </div>
              ))
            ) : (
              <div className="text-[var(--muted-foreground)]">暂无知识库变更记录</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
