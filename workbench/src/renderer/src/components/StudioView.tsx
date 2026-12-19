import React, { useState } from 'react'
import { POLICY_ROWS } from '@shared/seed'
import type {
  AutonomyPreset,
  GuardrailsConfig,
  PolicyRowKey,
  WorkbenchState,
  WorkflowNode,
  WorkItemType
} from '@shared/types'
import { getPolicyCellMeta } from './ui-meta'

interface StudioViewProps {
  state: WorkbenchState
  initialTab: 'workflow' | 'policy'
  selectedWorkflowKey: string
  onSelectWorkflow: (key: string) => void
  onOpenNewTemplate: () => void
  onUpdateNode: (idx: number, patch: Partial<WorkflowNode>) => void
  onInsertNode: (idx: number) => void
  onMoveNode: (idx: number, dir: -1 | 1) => void
  onDeleteNode: (idx: number) => void
  onSaveWorkflowToDisk: () => void
  onApplyYaml: (yamlText: string) => Promise<{ ok: boolean; error?: string }>
  onLoadYaml: () => Promise<string>
  onRequestPreset: (preset: Exclude<AutonomyPreset, 'CUSTOM'>) => void
  onCycleMatrixCell: (row: PolicyRowKey, col: WorkItemType) => void
  onUpdateGuardrails: (patch: Partial<GuardrailsConfig>, warnLabel?: string) => void
  onOpenPlugins: () => void
}

export function StudioView(props: StudioViewProps): React.JSX.Element {
  const { state, selectedWorkflowKey } = props
  const [tab, setTab] = useState<'workflow' | 'policy'>(props.initialTab)
  const [editorMode, setEditorMode] = useState<'visual' | 'yaml'>('visual')
  const [selectedNodeIdx, setSelectedNodeIdx] = useState(2)
  const [yamlDraft, setYamlDraft] = useState('')
  const [yamlDirty, setYamlDirty] = useState(false)
  const [yamlError, setYamlError] = useState('')

  const wf = state.workflows[selectedWorkflowKey] || Object.values(state.workflows)[0]
  const safeIdx = Math.min(selectedNodeIdx, Math.max(0, wf.nodes.length - 1))
  const selNode = wf.nodes[safeIdx]

  const enterYaml = async (): Promise<void> => {
    const text = await props.onLoadYaml()
    setYamlDraft(text)
    setYamlDirty(false)
    setYamlError('')
    setEditorMode('yaml')
  }

  const handleApplyYaml = async (): Promise<void> => {
    const res = await props.onApplyYaml(yamlDraft)
    if (!res.ok) {
      setYamlError(res.error || 'YAML 解析失败')
      return
    }
    setYamlDirty(false)
    setYamlError('')
    setSelectedNodeIdx(0)
    setEditorMode('visual')
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 pt-3 border-b border-[var(--border)] bg-[var(--card)] flex items-center justify-between text-xs select-none">
        <div className="flex items-center gap-6">
          <button
            onClick={() => setTab('workflow')}
            className={`pb-3 border-b-2 cursor-pointer transition ${
              tab === 'workflow'
                ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                : 'border-transparent text-[var(--muted-foreground)]'
            }`}
          >
            工作流程编排（可编辑）
          </button>
          <button
            onClick={() => setTab('policy')}
            className={`pb-3 border-b-2 cursor-pointer transition ${
              tab === 'policy'
                ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                : 'border-transparent text-[var(--muted-foreground)]'
            }`}
          >
            人机权责矩阵 & 刹车红线
          </button>
        </div>
        <button onClick={props.onOpenPlugins} className="pb-2.5 text-[var(--primary)] hover:underline cursor-pointer">
          管理发布 / 云效 / 知识库插件 →
        </button>
      </div>

      {tab === 'workflow' ? (
        editorMode === 'visual' ? (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* Left Editable Canvas */}
            <div className="lg:col-span-7 border-r border-[var(--border)] bg-[var(--background)] flex flex-col min-h-0">
              <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-2 text-xs select-none">
                <div className="flex items-center gap-2">
                  <select
                    value={selectedWorkflowKey}
                    onChange={(e) => {
                      props.onSelectWorkflow(e.target.value)
                      setSelectedNodeIdx(0)
                    }}
                    className="bg-[var(--card)] border border-[var(--border)] rounded-md px-2.5 py-1.5 text-[var(--foreground)] font-medium cursor-pointer"
                  >
                    {Object.entries(state.workflows).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={props.onOpenNewTemplate}
                    className="px-2.5 py-1.5 rounded-md border tint-primary cursor-pointer"
                  >
                    + 新建模板
                  </button>
                  <button
                    onClick={props.onSaveWorkflowToDisk}
                    className="px-2.5 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                  >
                    写入 .kb/ YAML
                  </button>
                </div>
                <div className="flex items-center gap-1 bg-[var(--card)] p-0.5 rounded-lg border border-[var(--border)]">
                  <button className="px-2.5 py-1 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer">
                    可视化画布
                  </button>
                  <button onClick={enterYaml} className="px-2.5 py-1 rounded-md text-[var(--muted-foreground)] cursor-pointer">
                    YAML 源码
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5">
                {wf.nodes.map((n, idx) => {
                  const isSel = idx === safeIdx
                  const isGate = n.type === 'gate'
                  const typeMeta = isGate
                    ? { l: '决策卡点', c: 'tint-primary' }
                    : n.type === 'action'
                      ? { l: '发布/动作', c: 'tint-warning' }
                      : n.type === 'release_pool'
                        ? { l: '预上线/发布', c: 'tint-success' }
                        : n.type === 'scanner'
                          ? { l: '巡检入口', c: 'tint-chart4' }
                          : { l: 'Agent 执行', c: 'tint-muted' }

                  return (
                    <div key={`${n.id}-${idx}`}>
                      <div
                        onClick={() => setSelectedNodeIdx(idx)}
                        className={`p-4 rounded-xl border bg-[var(--card)] cursor-pointer transition space-y-2 ${
                          isSel ? 'card-selected' : 'border-[var(--card-border)] row-hover'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded-full border tint-muted flex items-center justify-center text-xs shrink-0 select-none">
                              {idx + 1}
                            </span>
                            <span className="font-semibold text-sm truncate">{n.name}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 select-none">
                            <span className={`px-2 py-0.5 rounded border text-xs ${typeMeta.c}`}>{typeMeta.l}</span>
                            <button
                              disabled={idx === 0}
                              onClick={(e) => {
                                e.stopPropagation()
                                props.onMoveNode(idx, -1)
                                setSelectedNodeIdx(Math.max(0, idx - 1))
                              }}
                              className="px-1.5 py-0.5 rounded border border-[var(--border)] text-xs cursor-pointer disabled:opacity-30"
                            >
                              ↑
                            </button>
                            <button
                              disabled={idx === wf.nodes.length - 1}
                              onClick={(e) => {
                                e.stopPropagation()
                                props.onMoveNode(idx, 1)
                                setSelectedNodeIdx(Math.min(wf.nodes.length - 1, idx + 1))
                              }}
                              className="px-1.5 py-0.5 rounded border border-[var(--border)] text-xs cursor-pointer disabled:opacity-30"
                            >
                              ↓
                            </button>
                          </div>
                        </div>
                        <div className="text-xs text-[var(--muted-foreground)]">{n.desc || '点击右侧编辑该阶段说明'}</div>
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                          <span className="mono px-2 py-0.5 rounded bg-[var(--background)] border border-[var(--border)]">
                            执行: {n.executor}
                          </span>
                          {n.adapter && n.adapter !== '-' && (
                            <span className="mono px-2 py-0.5 rounded border tint-primary">适配器: {n.adapter}</span>
                          )}
                          {isGate && (
                            <span
                              className={`px-2 py-0.5 rounded border ${
                                n.approvalMode === 'human'
                                  ? 'tint-error'
                                  : n.approvalMode === 'ai_auto'
                                    ? 'tint-success'
                                    : n.approvalMode === 'ai_gated'
                                      ? 'tint-primary'
                                      : 'tint-muted'
                              }`}
                            >
                              {n.approvalMode === 'human'
                                ? '👤 强制人工确认'
                                : n.approvalMode === 'ai_auto'
                                  ? '🤖 纯 AI 异构自动放行'
                                  : n.approvalMode === 'ai_gated'
                                    ? `⚡ ≥${state.guardrails.minConfidence}分自动过`
                                    : `跟随权责矩阵 (${state.activePreset})`}
                            </span>
                          )}
                          {n.hasLoop && (
                            <span className="px-2 py-0.5 rounded border tint-warning">
                              ↩ 失败自愈回环 (≤{state.guardrails.maxAutoRetries}次)
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-center gap-2 py-1.5 select-none">
                        <span className="text-[var(--muted-foreground)] text-xs">↓</span>
                        <button
                          onClick={() => {
                            props.onInsertNode(idx)
                            setSelectedNodeIdx(idx + 1)
                          }}
                          className="text-xs px-2 py-0.5 rounded border border-dashed border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--primary)] hover:border-[var(--primary)] cursor-pointer"
                        >
                          + 插入节点
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Right Inspector */}
            {selNode && (
              <div className="lg:col-span-5 bg-[var(--card)] flex flex-col min-h-0">
                <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--sidebar)] flex items-center justify-between text-xs select-none">
                  <span className="font-semibold">编辑节点 #{safeIdx + 1}</span>
                  <button
                    onClick={() => props.onDeleteNode(safeIdx)}
                    className="text-[var(--error)] hover:underline cursor-pointer"
                  >
                    删除此节点
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                  <div>
                    <label className="block text-[var(--muted-foreground)] mb-1.5">阶段名称</label>
                    <input
                      type="text"
                      value={selNode.name}
                      onChange={(e) => props.onUpdateNode(safeIdx, { name: e.target.value })}
                      className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[var(--muted-foreground)] mb-1.5">节点 ID</label>
                      <input
                        type="text"
                        value={selNode.id}
                        onChange={(e) => props.onUpdateNode(safeIdx, { id: e.target.value })}
                        className="w-full mono bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[var(--muted-foreground)] mb-1.5">节点类型</label>
                      <select
                        value={selNode.type}
                        onChange={(e) => props.onUpdateNode(safeIdx, { type: e.target.value as WorkflowNode['type'] })}
                        className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                      >
                        <option value="scanner">scanner (巡检入口)</option>
                        <option value="agent">agent (AI 执行)</option>
                        <option value="gate">gate (决策卡点)</option>
                        <option value="action">action (CI/CD 发布)</option>
                        <option value="release_pool">release_pool (预上线/发版)</option>
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[var(--muted-foreground)] mb-1.5">执行引擎</label>
                      <select
                        value={selNode.executor}
                        onChange={(e) => props.onUpdateNode(safeIdx, { executor: e.target.value })}
                        className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                      >
                        <option value="cli_agent (claude-code)">CLI: Claude Code</option>
                        <option value="cli_agent (codex)">CLI: Codex</option>
                        <option value="cli_agent (gemini-cli)">CLI: Gemini CLI</option>
                        <option value="llm_api">轻量 LLM API</option>
                        <option value="按权责矩阵路由">按权责矩阵动态路由</option>
                        <option value="独立审查 Agent / 人工">异构审查 Agent / 人工</option>
                        <option value="CI/CD 适配器">CI/CD 发布流水线</option>
                        <option value="Scanner Daemon">后台巡检扫描器</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[var(--muted-foreground)] mb-1.5">发布 / 集成适配器</label>
                      <select
                        value={selNode.adapter}
                        onChange={(e) => props.onUpdateNode(safeIdx, { adapter: e.target.value })}
                        className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                      >
                        <option value="-">{selNode.type === 'action' ? '使用团队默认发布适配器' : '无（内置）'}</option>
                        <option value="git_worktree">Orca Git Worktree</option>
                        <option value="orca_diff">Orca Diff Viewer</option>
                        <option value="webhook">通用 Webhook (真实执行)</option>
                        <option value="shell">本地 Shell (真实执行)</option>
                        <option value="yunxiao_projex">阿里云效 Projex</option>
                        <option value="yunxiao-flow">阿里云效 Flow</option>
                        <option value="jenkins-selfhosted">自建 Jenkins</option>
                        <option value="github_actions">GitHub Actions</option>
                      </select>
                    </div>
                  </div>
                  {selNode.type === 'action' && (
                    <label className="flex items-center gap-3">验证环境
                      <select value={selNode.env || ''} onChange={e => props.onUpdateNode(safeIdx, { env: (e.target.value || undefined) as WorkflowNode['env'] })}
                        className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2">
                        <option value="">按节点名称识别</option>
                        <option value="dev">Dev</option><option value="test">Test</option><option value="staging">Staging</option>
                      </select>
                    </label>
                  )}
                  {selNode.type === 'gate' && (
                    <div>
                      <label className="block text-[var(--muted-foreground)] mb-1.5">本卡点审批模式覆盖</label>
                      <select
                        value={selNode.approvalMode}
                        onChange={(e) =>
                          props.onUpdateNode(safeIdx, {
                            approvalMode: e.target.value as WorkflowNode['approvalMode']
                          })
                        }
                        className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg px-3 py-2 text-[var(--foreground)]"
                      >
                        <option value="inherit">跟随「人机权责矩阵」</option>
                        <option value="human">强制人工确认</option>
                        <option value="ai_gated">AI 置信度门控（≥{state.guardrails.minConfidence}分自动过）</option>
                        <option value="ai_auto">纯 AI 异构审查自动放行</option>
                      </select>
                    </div>
                  )}
                  <label className="flex items-center justify-between p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] cursor-pointer">
                    <div>
                      <div className="font-medium">开启失败 / Bug 自愈回环</div>
                      <div className="text-[var(--muted-foreground)]">
                        失败或提 Bug 自动回退编码（上限 {state.guardrails.maxAutoRetries} 次熔断）
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={selNode.hasLoop}
                      onChange={(e) => props.onUpdateNode(safeIdx, { hasLoop: e.target.checked })}
                      className="accent-[var(--primary)]"
                    />
                  </label>
                  <div>
                    <label className="block text-[var(--muted-foreground)] mb-1.5">阶段说明 / Prompt 指引</label>
                    <textarea
                      rows={3}
                      value={selNode.desc}
                      onChange={(e) => props.onUpdateNode(safeIdx, { desc: e.target.value })}
                      className="w-full bg-[var(--background)] border border-[var(--border)] rounded-lg p-3 text-[var(--foreground)]"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 p-6 gap-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="mono font-semibold text-sm">{wf.file}</span>
                <span className={`px-2 py-0.5 rounded border ${yamlDirty ? 'tint-warning' : 'tint-success'}`}>
                  {yamlDirty ? '有未应用改动' : '与画布已同步'}
                </span>
              </div>
              <div className="flex items-center gap-2 select-none">
                <button
                  onClick={() => setEditorMode('visual')}
                  className="px-3 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
                >
                  返回可视化画布
                </button>
                <button
                  onClick={handleApplyYaml}
                  className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
                >
                  ✓ 解析并同步到画布与磁盘
                </button>
              </div>
            </div>
            {yamlError && <div className="p-3 rounded-lg border tint-error">{yamlError}</div>}
            <textarea
              value={yamlDraft}
              onChange={(e) => {
                setYamlDraft(e.target.value)
                setYamlDirty(true)
              }}
              className="flex-1 w-full bg-[var(--card)] border border-[var(--border)] rounded-xl p-5 mono text-xs leading-relaxed text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
            />
          </div>
        )
      ) : (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--sidebar)] flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-sm">人机权责矩阵（点击单元格自由切换）</span>
                <div className="text-[var(--muted-foreground)] mt-0.5">
                  当前生效阈值：AI 置信度 ≥ <b>{state.guardrails.minConfidence}</b> 分自动放行。
                </div>
              </div>
              <div className="flex gap-1.5 select-none">
                {(['L1', 'L2', 'L3'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => props.onRequestPreset(p)}
                    className={`px-2.5 py-1 rounded border cursor-pointer ${
                      state.activePreset === p
                        ? 'tint-primary font-semibold'
                        : 'border-[var(--border)] text-[var(--muted-foreground)]'
                    }`}
                  >
                    {p === 'L1' ? 'L1 人工' : p === 'L2' ? 'L2 混合' : 'L3 全自动'}
                  </button>
                ))}
              </div>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--muted-foreground)] bg-[var(--background)] select-none">
                  <th className="py-3 px-5">流程环节</th>
                  <th className="py-3 px-4 text-center">常规任务</th>
                  <th className="py-3 px-4 text-center">生产缺陷</th>
                  <th className="py-3 px-4 text-center">客户工单</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {POLICY_ROWS.map((r) => (
                  <tr key={r.key} className="row-hover">
                    <td className="py-3 px-5">
                      <div className="font-semibold">{r.label}</div>
                      <div className="text-[var(--muted-foreground)]">{r.desc}</div>
                    </td>
                    {(['task', 'prod_defect', 'ticket'] as const).map((c) => {
                      const m = getPolicyCellMeta(state.policyMatrix[r.key][c], state.guardrails.minConfidence)
                      return (
                        <td key={c} className="py-3 px-4 text-center">
                          <button
                            onClick={() => props.onCycleMatrixCell(r.key, c)}
                            className={`w-40 py-1.5 rounded-lg border font-medium cursor-pointer select-none ${m.cls}`}
                          >
                            {m.label}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-5 rounded-xl border border-[var(--border)] bg-[var(--card)] space-y-4">
            <div className="font-semibold text-sm">🛑 硬刹车红线（最高优先级，命中即急刹转人工）</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-medium">高危代码目录强拦截</span>
                  <input
                    type="checkbox"
                    checked={state.guardrails.highRiskPaths}
                    onChange={(e) => props.onUpdateGuardrails({ highRiskPaths: e.target.checked }, '高危代码目录拦截')}
                    className="accent-[var(--primary)]"
                  />
                </label>
                <input
                  type="text"
                  value={state.guardrails.highRiskPattern}
                  onChange={(e) => props.onUpdateGuardrails({ highRiskPattern: e.target.value })}
                  className="w-full mono bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1 text-xs text-[var(--foreground)]"
                />
              </div>
              <label className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] cursor-pointer">
                <div>
                  <div className="font-medium">强制编审异构隔离</div>
                  <div className="text-[var(--muted-foreground)] mt-1">编码与审查必须使用不同 Agent，严禁自审</div>
                </div>
                <input
                  type="checkbox"
                  checked={state.guardrails.enforceHeterogeneousReview}
                  onChange={(e) =>
                    props.onUpdateGuardrails({ enforceHeterogeneousReview: e.target.checked }, '强制编审异构隔离')
                  }
                  className="mt-1 accent-[var(--primary)]"
                />
              </label>
              <label className="flex items-start justify-between gap-3 p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] cursor-pointer md:col-span-2">
                <div>
                  <div className="font-medium">⚠️ 需求与知识库基线文档冲突时强制转人工裁决</div>
                  <div className="text-[var(--muted-foreground)] mt-1">
                    即使处于 L2 / L3 全自动模式，AI 发现新需求与本地 .kb/ 既有规则冲突时也必须刹车等待人工裁决
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={state.guardrails.kbConflictStop}
                  onChange={(e) => props.onUpdateGuardrails({ kbConflictStop: e.target.checked }, '知识库冲突强拦截')}
                  className="mt-1 accent-[var(--primary)]"
                />
              </label>
              <div className="p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between">
                <span>AI 自动放行置信度门槛 (70-99)</span>
                <input
                  type="number"
                  min={70}
                  max={99}
                  value={state.guardrails.minConfidence}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10)
                    props.onUpdateGuardrails({
                      minConfidence: Number.isFinite(n) ? Math.min(99, Math.max(70, n)) : 90
                    })
                  }}
                  className="w-16 bg-[var(--card)] border border-[var(--border)] rounded px-2 py-1 text-center font-semibold"
                />
              </div>
              <div className="p-3.5 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between">
                <span>自愈回环熔断次数上限 (1-10)</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={state.guardrails.maxAutoRetries}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10)
                    props.onUpdateGuardrails({
                      maxAutoRetries: Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : 3
                    })
                  }}
                  className="w-16 bg-[var(--card)] border border-[var(--border)] rounded px-2 py-1 text-center font-semibold"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
