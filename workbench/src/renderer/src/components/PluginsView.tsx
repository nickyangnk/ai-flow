import React, { useState } from 'react'
import { IntegrationAction } from './IntegrationControls'
import type { AgentDetectionResult, CliAgentProfile, WorkbenchState } from '@shared/types'

interface PluginsViewProps {
  state: WorkbenchState
  initialCategory: string
  detectedAgents: AgentDetectionResult[]
  detectingAgents: boolean
  onDetectAgents: () => void
  onAddCustomAgent: (profile: CliAgentProfile) => void
  onBindRepoPath: (repoName: string) => void
  onTogglePlugin: (id: string) => void
  onActivateKbProvider: (id: string) => void
  onOpenPluginConfig: (id: string) => void
}

export function PluginsView(props: PluginsViewProps): React.JSX.Element {
  const { state, detectedAgents, detectingAgents } = props
  const [cat, setCat] = useState(props.initialCategory || 'all')
  const [showAddAgent, setShowAddAgent] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customCmd, setCustomCmd] = useState('')
  const [customArgs, setCustomArgs] = useState('-p {prompt}')

  const space = state.spaces[state.spaceId]
  const cats = ['all', '本机 CLI Agents & 仓库', '知识库同步', '发布适配器', '工作项与巡检源']
  const list = state.plugins.filter((p) => cat === 'all' || p.category === cat)

  const handleAddAgent = (): void => {
    if (!customName.trim() || !customCmd.trim()) return
    props.onAddCustomAgent({
      id: 'custom-' + Date.now(),
      name: customName.trim(),
      command: customCmd.trim(),
      argsTemplate: customArgs.trim().split(/\s+/).filter(Boolean),
      roleHint: '自定义本地 CLI Agent',
      isCustom: true
    })
    setCustomName('')
    setCustomCmd('')
    setShowAddAgent(false)
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 py-3.5 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm font-semibold">集成、本机 Agent 与插件中心</h1>
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5">
            实时探测电脑已安装的 CLI Agent、绑定真实本地 Git 仓库路径、一键切换知识库同步插件（当前：
            <b className="text-[var(--primary)]">{state.activeKbProvider}</b>）。
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 select-none">
          {cats.map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={`text-xs px-2.5 py-1 rounded-md border cursor-pointer ${
                cat === c ? 'tint-primary font-medium' : 'border-[var(--border)] text-[var(--muted-foreground)]'
              }`}
            >
              {c === 'all' ? '全部' : c}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
        {/* Local CLI Agents Real Detector + Local Git Repo Path Binding */}
        {(cat === 'all' || cat === '本机 CLI Agents & 仓库') && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-sm">本机 CLI Agents（真实 PATH 探测）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    与 Orca 相同机制：直接调度你电脑已登录的 Claude Code / Codex / Gemini / OpenCode 或自定义 CLI
                  </div>
                </div>
                <div className="flex gap-1.5 select-none">
                  <button
                    onClick={() => setShowAddAgent((v) => !v)}
                    className="px-2.5 py-1 rounded-md border tint-primary cursor-pointer"
                  >
                    + 添加自定义
                  </button>
                  <button
                    onClick={props.onDetectAgents}
                    disabled={detectingAgents}
                    className="px-2.5 py-1 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                  >
                    {detectingAgents ? '探测中...' : '重新探测'}
                  </button>
                </div>
              </div>

              {showAddAgent && (
                <div className="p-3 rounded-lg bg-[var(--background)] border border-[var(--primary)] space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="名称（如 Qwen Code）"
                      className="bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5"
                    />
                    <input
                      type="text"
                      value={customCmd}
                      onChange={(e) => setCustomCmd(e.target.value)}
                      placeholder="命令（如 qwen）"
                      className="mono bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customArgs}
                      onChange={(e) => setCustomArgs(e.target.value)}
                      placeholder="参数模板（含 {prompt}）"
                      className="flex-1 mono bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5"
                    />
                    <button
                      onClick={handleAddAgent}
                      className="px-3 py-1.5 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                    >
                      添加
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {state.agentProfiles.map((p) => {
                  const det = detectedAgents.find((d) => d.id === p.id)
                  return (
                    <div
                      key={p.id}
                      className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold">{p.name}</span>
                          <span className="mono text-[var(--muted-foreground)]">{p.command}</span>
                        </div>
                        <div className="text-[var(--muted-foreground)] truncate mt-0.5">
                          {det?.resolvedPath || p.roleHint}
                        </div>
                        {det?.hint && (
                          <div className="text-[11px] text-[var(--warning)] mt-0.5">{det.hint}</div>
                        )}
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded border ${
                          det?.runnable
                            ? 'tint-success'
                            : det?.installed
                              ? 'tint-warning'
                              : 'tint-muted'
                        }`}
                      >
                        {det?.statusLabel || (det?.installed ? `✓ ${det.version || '已安装'}` : '未检测到')}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3.5">
              <div>
                <div className="font-semibold text-sm">本地 Git 仓库路径绑定（{space.name}）</div>
                <div className="text-[var(--muted-foreground)] mt-0.5">
                  绑定本机真实 Git 仓库目录后，即可一键创建隔离 Git Worktree、拉取真实 Diff 并打生产 Tag
                </div>
              </div>
              <div className="space-y-2">
                {space.repos.map((r) => (
                  <div
                    key={r.name}
                    className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="mono font-semibold">{r.name}</span>
                        {r.highRisk && <span className="px-1.5 py-0.5 rounded border tint-error">红线域</span>}
                      </div>
                      <div className="mono text-[var(--muted-foreground)] truncate mt-0.5">
                        {r.localPath || '尚未绑定本机目录（点击右侧选择本地 Git 仓库）'}
                      </div>
                    </div>
                    <button
                      onClick={() => props.onBindRepoPath(r.name)}
                      className="shrink-0 px-2.5 py-1.5 rounded-md border tint-primary font-medium cursor-pointer select-none"
                    >
                      {r.localPath ? '更换目录' : '选择目录'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Connectors & Adapters Grid */}
        {list.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {list.map((p) => (
              <div
                key={p.id}
                className={`p-5 rounded-xl bg-[var(--card)] border flex items-start justify-between gap-4 ${
                  p.connected ? 'border-[var(--card-border)]' : 'border-[var(--border)] opacity-85'
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded border tint-muted">{p.category}</span>
                    {p.spaceId && <span className="text-[var(--muted-foreground)]">空间 · {state.spaces[p.spaceId]?.name || '已移除'}</span>}
                    {p.isKbProvider && p.connected && state.activeKbProvider === p.name && (
                      <span className="px-1.5 py-0.5 rounded border tint-primary font-medium">当前知识库主同步</span>
                    )}
                  </div>
                  <div className="font-semibold text-sm">{p.name}</div>
                  <div className="text-[var(--muted-foreground)] leading-relaxed">{p.desc}</div>
                  <div className="mono text-[var(--muted-foreground)] truncate">{p.config.endpoint}</div>
                </div>
                <div className="flex flex-col gap-1.5 shrink-0 select-none">
                  {p.isKbProvider ? (
                    p.connected && state.activeKbProvider === p.name ? (
                      <span className="px-3 py-1.5 rounded-md border tint-success text-center font-medium">✓ 使用中</span>
                    ) : (
                      <button
                        onClick={() => props.onActivateKbProvider(p.id)}
                        className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                      >
                        切换使用
                      </button>
                    )
                  ) : (
                    <button
                      onClick={() => props.onTogglePlugin(p.id)}
                      className={`px-3 py-1.5 rounded-md border cursor-pointer ${
                        p.connected ? 'tint-success' : 'border-[var(--border)] text-[var(--muted-foreground)]'
                      }`}
                    >
                      {p.connected ? '已启用' : '启用'}
                    </button>
                  )}
                  {p.isKbProvider && p.connected && p.spaceId === state.spaceId && <IntegrationAction plugin={p} />}
                  {p.isKbProvider && p.connected && <button className="cursor-pointer text-[var(--muted-foreground)]"
                    onClick={() => props.onTogglePlugin(p.id)}>停用</button>}
                  <button
                    onClick={() => props.onOpenPluginConfig(p.id)}
                    className="px-3 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                  >
                    配置参数
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
