import React, { useState } from 'react'
import { Activity, ArrowUpRight, CheckCircle2, CirclePause, GitBranch, Pause, Undo2 } from 'lucide-react'
import type { WorkbenchState, WorkflowRunStatus } from '@shared/types'
import { ScoreBars } from './ui-meta'
import { IntegrationAction } from './IntegrationControls'

interface Props {
  state: WorkbenchState
  onOpenPolicy: () => void
  onOpenInbox: () => void
  onOpenTrace: (id: string) => void
  onJumpToApproval: (id: string) => void
  onEmergencyBrake: (id: string) => void
  onRevertRun: (id: string) => void
  onToggleScanner: (enabled: boolean) => void
  onManualScan: () => void
  onInterval: (seconds: number) => void
}

const labels: Record<WorkflowRunStatus, string> = {
  idle: '未启动', running: '执行中', paused_human: '等待处理', paused_escalated: '熔断',
  waiting_signal: '待环境验证', completed: '已完成', failed: '执行失败', cancelled: '已撤回'
}
const group = (s: WorkflowRunStatus) => s === 'running' ? 'running'
  : s === 'completed' || s === 'cancelled' ? 'ended' : 'waiting'
const button = 'px-3 py-1.5 text-xs rounded-md border border-[var(--border)] hover:bg-[var(--secondary)] cursor-pointer inline-flex gap-1.5 items-center'
const muted = 'text-xs text-[var(--muted-foreground)]'

export function AutopilotView(props: Props): React.JSX.Element {
  const { state } = props
  const [tab, setTab] = useState('all')
  const runs = Object.values(state.workflowRuns).sort((a, b) =>
    Number(b.status === 'paused_escalated') - Number(a.status === 'paused_escalated') || b.updatedAt.localeCompare(a.updatedAt))
  const visible = runs.filter(r => tab === 'all' || group(r.status) === tab)
  const tabs = [['all', '全部'], ['running', '执行中'], ['waiting', '需处理'], ['ended', '已结束']]
  return <div className="flex-1 min-h-0 overflow-auto bg-[var(--background)]">
    <header className="flex flex-wrap gap-3 items-center justify-between border-b border-[var(--border)] px-6 py-4 bg-[var(--card)]">
      <div><h1 className="font-semibold text-base flex items-center gap-2"><Activity size={18} className="text-[var(--primary)]" />AI 自治中控台</h1>
        <p className={muted + ' mt-1'}>按最新活动排列 · 每个工作项显示最近一次工作流</p></div>
      <div className="flex items-center gap-2 flex-wrap">
        <label className={muted + ' flex items-center gap-2 mr-2 cursor-pointer'}>
          <input type="checkbox" checked={state.scanner.enabled} onChange={e => props.onToggleScanner(e.target.checked)} />后台巡检
        </label>
        <button className={button} onClick={props.onManualScan}>同步反馈</button>
        <button className={button} onClick={props.onOpenPolicy}>权责矩阵</button>
        <button className={button + ' tint-primary'} onClick={props.onOpenInbox}>待我处理 {state.approvals.length}<ArrowUpRight size={14} /></button>
      </div>
    </header>
    <main className="p-6 max-w-[1300px] mx-auto">
      <section className="mb-5 space-y-2 text-xs rounded-lg p-4 border border-[var(--border)] bg-[var(--card)]">
        <div className="flex flex-wrap items-center gap-3">
          <strong>工作项巡检</strong>
          <select aria-label="巡检周期" className="bg-[var(--background)] rounded-md p-1.5"
            value={state.scanner.pollIntervalSec || state.scanner.intervalSec} onChange={e => props.onInterval(Number(e.target.value))}>
            {[15, 30, 60, 120, 300, 600].map(n => <option value={n} key={n}>{n} 秒</option>)}
          </select>
          <IntegrationAction />
          <span className={muted}>{state.scanner.lastSyncTime}</span>
        </div>
        <p className={muted}>L1 导入后待认领。开启后台巡检后，L2 / L3 按认领策略启动新增工作项。请先在「集成与插件」限定可信项目。</p>
        {state.scanner.lastResult && <p className="break-all select-text">{state.scanner.lastResult}</p>}
        {state.scanner.kbResult && <p className="break-all select-text">{state.scanner.kbResult}</p>}
        <div className="flex gap-2 flex-wrap">
          {state.workItems.filter(w => w.spaceId === state.spaceId && w.remote && !state.workflowRuns[w.id]).slice(0, 10).map(w =>
            <button key={w.id} className={button} onClick={() => props.onOpenTrace(w.id)}>
              {w.remote?.pendingDocs ? '待补文档' : w.remote?.queued ? '排队中' : '待认领'} · {w.title.slice(0, 28)}
            </button>)}
        </div>
      </section>
      <nav className="flex gap-2 mb-5 flex-wrap">
        {tabs.map(([key, name]) => <button key={key} onClick={() => setTab(key)}
          className={button + (tab === key ? ' tint-primary' : '')}>{name}
          <span className="mono">{runs.filter(r => key === 'all' || group(r.status) === key).length}</span>
        </button>)}
      </nav>
      {!visible.length && <div className="rounded-xl bg-[var(--card)] border border-[var(--card-border)] px-6 py-16 text-center">
        <GitBranch size={26} className="mx-auto text-[var(--primary)] mb-3" />
        <div className="text-sm font-medium">{runs.length ? '此分类暂无工作流' : '暂无工作流记录'}</div>
        <p className={muted + ' mt-2'}>点击右上角「新建」发起分析，或从全景看板启动已有任务。</p>
      </div>}
      <div className="space-y-4">{visible.map(run => {
        const id = run.workItemId
        const item = state.workItems.find(w => w.id === id)
        const app = state.approvals.find(a => a.itemId === id)
        const nodes = state.workflows[run.workflowKey]?.nodes || []
        const last = run.executions.at(-1)
        const running = run.status === 'running'
        const done = run.status === 'completed'
        const tone = running ? 'tint-primary' : done ? 'tint-success' : 'tint-warning'
        const Icon = running ? Activity : done ? CheckCircle2 : CirclePause
        return <article key={run.runId} className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-5 space-y-3">
          <div className="flex items-center gap-3 justify-between flex-wrap">
            <div className="min-w-0">
              <div className={muted + ' flex flex-wrap gap-2 items-center'}>
                <span className={'rounded border px-2 py-1 flex items-center gap-1 ' + tone}><Icon size={13}/>{labels[run.status]}</span>
                <span className="mono">{id}</span>{run.workflowName} · {new Date(run.updatedAt).toLocaleString()}
              </div>
              <h2 className="font-semibold text-sm mt-2 break-all">{item?.title || id}</h2>
            </div>
            <div className="flex gap-2">
              <button className={button + (run.verification ? ' tint-primary' : '')} onClick={() => props.onOpenTrace(id)}>
                {run.verification ? '验证 ' + run.verification.env : '流水线'} <ArrowUpRight size={13} /></button>
              {app && <button className={button + ' tint-primary'} onClick={() => props.onJumpToApproval(id)}>去审批</button>}
              {running && <button className={button + ' tint-warning'} onClick={() => props.onEmergencyBrake(id)}><Pause size={13}/>紧急刹车</button>}
              {done && <button className={button} onClick={() => props.onRevertRun(id)}><Undo2 size={13}/>撤回</button>}
            </div>
          </div>
          <div className="flex gap-1">{nodes.map((n,i) => <div key={n.id} title={n.name}
            className={'flex-1 h-1.5 rounded-full ' + (i < run.currentNodeIndex || done ? 'bg-[var(--success)]' :
              i === run.currentNodeIndex ? 'bg-[var(--primary)]' : 'bg-[var(--border)]')} />)}</div>
          <div className="text-xs leading-5 break-all"><b>{run.repair?.phase === 'classify' ? '分析验证失败原因' : nodes[run.currentNodeIndex]?.name || run.currentNodeId}</b>
            <span className={muted}>　{run.lastError || app?.stopReason || last?.summary}</span></div>
          {item?.subtasks.map(s => <div className={muted + ' flex flex-wrap gap-3 items-center'} key={s.repo}>
            <span className="mono flex items-center gap-1"><GitBranch size={13}/>{s.repo}</span>{s.status}
            <span>测试 {s.tests}</span><span>{s.agent}</span>{s.commitId && <code>{s.commitId.slice(0, 8)}</code>}
          </div>)}
          {run.review && <details className="text-xs"><summary className="cursor-pointer text-[var(--primary)]">独立审查 · {run.review.engine || '未配置'}</summary>
            <p className="my-2">{run.review.summary}</p>
            {run.review.scores && <ScoreBars scores={run.review.scores} minConfidence={state.guardrails.minConfidence}/>}
          </details>}
        </article>
      })}</div>
    </main>
  </div>
}
