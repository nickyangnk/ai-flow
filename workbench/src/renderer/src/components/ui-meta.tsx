import type { EnvStatus, PolicyMode, ReviewScores, WorkItemType } from '@shared/types'

export const TYPE_META: Record<WorkItemType, { label: string; cls: string }> = {
  task: { label: '常规任务', cls: 'tint-primary' },
  prod_defect: { label: '生产缺陷', cls: 'tint-error' },
  ticket: { label: '客户工单', cls: 'tint-chart4' }
}

export const ENV_META: Record<EnvStatus, { label: string; cls: string }> = {
  none: { label: '未发环境', cls: 'tint-muted' },
  dev: { label: 'Dev', cls: 'tint-primary' },
  test: { label: 'Test', cls: 'tint-warning' },
  staging: { label: 'Staging', cls: 'tint-chart4' },
  ready_prod: { label: '预上线池', cls: 'tint-success' },
  prod: { label: '已上线', cls: 'tint-success' }
}

export const AUTOPILOT_STEPS = [
  { short: '认领', full: '巡检扫描认领' },
  { short: '分析', full: 'AI 读库与代码分析' },
  { short: '审方案', full: '需求/方案异构审查' },
  { short: '编码', full: '多仓库 Worktree 编码' },
  { short: 'Diff审', full: '异构代码 Diff 审查' },
  { short: '入池', full: '环境回归验证并入预上线池' }
]

export const PIPELINE_STAGES = [
  { id: 'analyze', name: 'AI读取分析' },
  { id: 'req_confirm', name: '需求确认' },
  { id: 'sol_confirm', name: '方案确认' },
  { id: 'coding', name: '多Agent编码' },
  { id: 'code_review', name: '代码审核' },
  { id: 'dev_verify', name: 'Dev验证' },
  { id: 'test_verify', name: 'Test验证' },
  { id: 'staging', name: 'Staging' },
  { id: 'ready_prod', name: '预上线池' },
  { id: 'prod', name: '发布生产' }
]

export function getPolicyCellMeta(val: PolicyMode, minConfidence: number): {
  label: string
  short: string
  cls: string
} {
  if (val === 'human') return { label: '👤 人工确认', short: '人工', cls: 'tint-error' }
  if (val === 'ai_gated') {
    return { label: `⚡ AI≥${minConfidence}分自动过`, short: `≥${minConfidence}分`, cls: 'tint-primary' }
  }
  return { label: '🤖 AI 异构全自动', short: 'AI全自动', cls: 'tint-success' }
}

export function ScoreBars({
  scores,
  minConfidence
}: {
  scores?: ReviewScores
  minConfidence: number
}): React.JSX.Element | null {
  if (!scores) return null
  const dims = [
    { l: '需求对齐', v: scores.req },
    { l: '架构规范', v: scores.arch },
    { l: '单测验证', v: scores.test },
    { l: '红线安全', v: scores.safety }
  ]
  return (
    <div className="grid grid-cols-4 gap-3">
      {dims.map((d) => {
        const c =
          d.v === 0
            ? 'var(--muted-foreground)'
            : d.v >= minConfidence
              ? 'var(--success)'
              : d.v >= 70
                ? 'var(--warning)'
                : 'var(--error)'
        return (
          <div
            key={d.l}
            className="p-2.5 rounded-lg bg-[var(--background)] border border-[var(--border)] space-y-1.5"
          >
            <div className="flex justify-between text-xs">
              <span className="text-[var(--muted-foreground)]">{d.l}</span>
              <span className="mono font-semibold" style={{ color: c }}>
                {d.v === 0 ? '待检' : d.v}
              </span>
            </div>
            <div
              className="h-1.5 rounded-full overflow-hidden"
              style={{ background: 'color-mix(in srgb, var(--muted-foreground) 18%, transparent)' }}
            >
              <div className="h-full rounded-full transition-all duration-500" style={{ width: `${d.v}%`, background: c }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
