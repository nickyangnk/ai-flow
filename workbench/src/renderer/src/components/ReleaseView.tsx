import React from 'react'
import type { DeployExecutionResult, WorkbenchState } from '@shared/types'
import { TYPE_META } from './ui-meta'

interface ReleaseViewProps {
  state: WorkbenchState
  selectedReleaseId: string
  lastDeployResult: DeployExecutionResult | null
  onSelectRelease: (id: string) => void
  onTogglePoolSelect: (id: string) => void
  onTogglePoolSelectAll: (checked: boolean) => void
  onCreateRelease: (singleItemId?: string) => void
  onRequestExecuteRelease: (planId: string) => void
  onOpenDeployPlugins: () => void
  onSyncPlanDoc: (planId: string) => void
}

export function ReleaseView(props: ReleaseViewProps): React.JSX.Element {
  const { state, selectedReleaseId, lastDeployResult } = props
  const pool = state.workItems.filter((i) => i.env === 'ready_prod')
  const allChecked = pool.length > 0 && pool.every((i) => state.selectedPoolIds.includes(i.id))
  const cur = state.releasePlans.find((p) => p.id === selectedReleaseId) || state.releasePlans[0]

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
      {/* Pre-Release Pool */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex flex-wrap justify-between items-center gap-2">
          <span className="font-semibold text-sm">预上线池（待发布生产：{pool.length} 项）</span>
          <button
            onClick={() => props.onCreateRelease()}
            disabled={state.selectedPoolIds.length === 0}
            className="px-3.5 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed select-none"
          >
            合并生成批次上线计划 ({state.selectedPoolIds.length})
          </button>
        </div>

        {pool.length > 0 ? (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--muted-foreground)] select-none">
                <th className="p-3 w-10">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={(e) => props.onTogglePoolSelectAll(e.target.checked)}
                    className="accent-[var(--primary)] cursor-pointer"
                  />
                </th>
                <th className="p-3">工作项</th>
                <th className="p-3">涉及仓库</th>
                <th className="p-3">改动范围与原因 (已写 .kb/)</th>
                <th className="p-3">关联计划</th>
                <th className="p-3 text-right">快捷发布</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {pool.map((it) => {
                const linked = state.releasePlans.find((p) => p.status !== 'released' && p.itemIds.includes(it.id))
                return (
                  <tr key={it.id} className="row-hover">
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={state.selectedPoolIds.includes(it.id)}
                        onChange={() => props.onTogglePoolSelect(it.id)}
                        className="accent-[var(--primary)] cursor-pointer"
                      />
                    </td>
                    <td className="p-3">
                      <span className={`px-1.5 py-0.5 rounded border ${TYPE_META[it.type].cls} mr-1.5`}>
                        {TYPE_META[it.type].label}
                      </span>
                      <span className="mono font-semibold mr-1.5">{it.id}</span>
                      {it.title}
                    </td>
                    <td className="p-3 mono text-[var(--muted-foreground)]">
                      {it.subtasks.map((s) => s.repo).join(', ')}
                    </td>
                    <td className="p-3 text-[var(--muted-foreground)] max-w-md">{it.changeSummary || it.title}</td>
                    <td className="p-3">
                      {linked ? (
                        <span className="mono px-1.5 py-0.5 rounded border tint-primary">{linked.id}</span>
                      ) : (
                        <span className="text-[var(--muted-foreground)]">未挂靠</span>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <button
                        onClick={() => props.onCreateRelease(it.id)}
                        className="px-2.5 py-1 rounded border tint-warning cursor-pointer select-none"
                      >
                        单任务直发
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <div className="p-8 text-center text-[var(--muted-foreground)]">
            当前预上线池为空。工作项通过 Staging 验证后会自动汇集至此，支持合并批次发布或单任务直发。
          </div>
        )}
      </div>

      {/* Multi-Plan Switcher + 《上线计划表》 */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 select-none">
          <span className="font-semibold text-sm mr-2">上线计划与历史：</span>
          {state.releasePlans.map((p) => (
            <button
              key={p.id}
              onClick={() => props.onSelectRelease(p.id)}
              className={`px-3 py-1.5 rounded-lg border cursor-pointer transition flex items-center gap-2 ${
                p.id === cur?.id
                  ? 'tint-primary font-semibold'
                  : 'border-[var(--border)] bg-[var(--card)] text-[var(--muted-foreground)]'
              }`}
            >
              <span className="mono">{p.id}</span>
              <span>({p.tag})</span>
              <span className={`px-1.5 py-0.5 rounded text-xs ${p.status === 'released' ? 'tint-success' : 'tint-warning'}`}>
                {p.status === 'released' ? '已上线' : '待确认'}
              </span>
            </button>
          ))}
        </div>

        {cur && (
          <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card)] p-5 space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-3 pb-3.5 border-b border-[var(--border)]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">{cur.name}</span>
                  <span className="mono px-2 py-0.5 rounded border tint-primary">{cur.tag}</span>
                  <span className="px-2 py-0.5 rounded border tint-muted">
                    {cur.mode === 'batch' ? '批次合流' : '单任务直发'}
                  </span>
                </div>
                <div className="text-[var(--muted-foreground)] mt-1 flex flex-wrap items-center gap-2">
                  <span>
                    发布适配器：<b className="text-[var(--foreground)]">{cur.adapter}</b>
                  </span>
                  <button
                    onClick={props.onOpenDeployPlugins}
                    className="text-[var(--primary)] hover:underline cursor-pointer select-none"
                  >
                    更换/配置发布插件 ⚙
                  </button>
                  <span>
                    · 创建于 {cur.createdAt} · <span className="mono">releases/{cur.id}/release-plan.md</span>
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 select-none">
                <button
                  onClick={() => props.onSyncPlanDoc(cur.id)}
                  className="px-3 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                >
                  写入本地 .kb/
                </button>
                {cur.status !== 'released' ? (
                  <button
                    onClick={() => props.onRequestExecuteRelease(cur.id)}
                    className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
                  >
                    ✓ 安全锁校验并执行发布
                  </button>
                ) : (
                  <span className="px-3 py-1.5 rounded-md border tint-success font-medium">✓ 已完成生产发布</span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-5 gap-2.5 select-none">
              {cur.steps.map((s, i) => (
                <div
                  key={s.name}
                  className={`p-2.5 rounded-lg border ${
                    s.done ? 'tint-success' : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]'
                  }`}
                >
                  {s.done ? '✓ ' : `${i + 1}. `}
                  {s.name}
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              <div className="font-semibold">Agent 读取知识库生成的《上线计划表》明细（共 {cur.itemIds.length} 项）</div>
              {cur.itemIds.length > 0 ? (
                <div className="rounded-lg border border-[var(--border)] overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[var(--sidebar)] border-b border-[var(--border)] text-[var(--muted-foreground)] select-none">
                        <th className="p-2.5">顺序 / 工作项</th>
                        <th className="p-2.5">目标仓库与分支</th>
                        <th className="p-2.5">改动范围与原因</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {cur.itemIds.map((id, idx) => {
                        const it = state.workItems.find((w) => w.id === id)
                        return (
                          <tr key={id}>
                            <td className="p-2.5 whitespace-nowrap">
                              <span className="mono font-semibold">
                                {idx + 1}. {id}
                              </span>
                              <div className="text-[var(--muted-foreground)]">{it?.title || ''}</div>
                            </td>
                            <td className="p-2.5 mono">
                              {(it?.subtasks || []).map((s) => (
                                <div key={s.repo}>
                                  {s.repo} ({s.branch})
                                </div>
                              ))}
                            </td>
                            <td className="p-2.5 text-[var(--muted-foreground)]">
                              {it?.changeSummary || it?.title || ''}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-4 rounded-lg border tint-warning">该计划内的工作项已被全部撤回。</div>
              )}
              <div className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] text-[var(--muted-foreground)]">
                <b className="text-[var(--foreground)]">回滚预案：</b>
                {cur.rollbackPlan}
              </div>
            </div>

            {lastDeployResult && (
              <div className="p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] space-y-1.5 mono">
                <div className={lastDeployResult.ok ? 'text-[var(--success)] font-semibold' : 'text-[var(--error)] font-semibold'}>
                  最近真实发布执行输出（适配器：{lastDeployResult.adapter} · 环境：{lastDeployResult.env}）
                </div>
                {lastDeployResult.logs.map((l, idx) => (
                  <div key={idx} className="text-[var(--muted-foreground)]">
                    {l}
                  </div>
                ))}
                {lastDeployResult.error && <div className="text-[var(--error)]">Error: {lastDeployResult.error}</div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
