import React, { useEffect, useState } from 'react'
import type {
  AgentDetectionResult,
  AiEngineConfig,
  AiExecutionMode,
  CliAgentProfile,
  LlmApiProvider,
  RepoConfig,
  StorageSummary,
  TeamSpace,
  WorkbenchState
} from '@shared/types'
import { XtermPanel } from './XtermPanel'

interface SettingsViewProps {
  state: WorkbenchState
  detectedAgents: AgentDetectionResult[]
  detectingAgents: boolean
  storageSummary: StorageSummary | null
  onRefreshStorage: () => void
  onOpenLocalDir: (dirPath: string) => void
  onUpdateAiEngine: (patch: Partial<AiEngineConfig>) => void
  onSaveLlmProvider: (provider: LlmApiProvider) => void
  onDeleteLlmProvider: (id: string) => void
  onTestLlmProvider: (
    provider: LlmApiProvider
  ) => Promise<{ ok: boolean; content: string; latencyMs: number; error?: string }>
  onDetectAgents: () => void
  onSmokeTestAgent: (
    profile: CliAgentProfile
  ) => Promise<{ ok: boolean; resolvedPath?: string; version?: string; error?: string }>
  onLiveTestAgent: (profile: CliAgentProfile) => Promise<{
    ok: boolean
    latencyMs: number
    exitCode: number | null
    output: string
    resolvedPath?: string
    error?: string
  }>
  onAddCustomAgent: (profile: CliAgentProfile) => void
  onUpdateCliAgent: (profile: CliAgentProfile) => void
  onPickExecutable: () => Promise<string | null>
  onDeleteCustomAgent: (id: string) => void
  onCreateSpace: (space: TeamSpace) => void
  onUpdateSpace: (spaceId: string, patch: Partial<TeamSpace>) => void
  onDeleteSpace: (spaceId: string) => void
  onPickKbDirForSpace: (spaceId: string) => void
  onAddLocalRepoToSpace: (spaceId: string) => void
  onUpdateRepoInSpace: (spaceId: string, repoName: string, patch: Partial<RepoConfig>) => void
  onRemoveRepoFromSpace: (spaceId: string, repoName: string) => void
  onResetCleanWorkspace: () => void
  onLoadDemoWorkspace: () => void
}

const REMOTE_BADGE: Record<string, { label: string; cls: string }> = {
  codeup: { label: '阿里云效 Codeup', cls: 'tint-primary' },
  gitlab: { label: '自建 GitLab', cls: 'tint-warning' },
  github: { label: 'GitHub', cls: 'tint-muted' },
  other: { label: 'Git 仓库', cls: 'tint-muted' }
}

export function SettingsView(props: SettingsViewProps): React.JSX.Element {
  const { state, detectedAgents, detectingAgents, storageSummary } = props
  const [tab, setTab] = useState<'engine' | 'spaces' | 'storage'>('engine')

  // LLM Provider editor & test status
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null)
  const [providerDraft, setProviderDraft] = useState<LlmApiProvider | null>(null)
  const [llmTestResult, setLlmTestResult] = useState<
    Record<string, { testing?: boolean; ok?: boolean; msg?: string }>
  >({})
  const [cliTestResult, setCliTestResult] = useState<
    Record<string, { testing?: boolean; ok?: boolean; msg?: string }>
  >({})

  // Custom CLI form & inline CLI editor
  const [showAddCli, setShowAddCli] = useState(false)
  const [cliName, setCliName] = useState('')
  const [cliCmd, setCliCmd] = useState('')
  const [cliArgs, setCliArgs] = useState('-p {prompt}')
  const [editingCliId, setEditingCliId] = useState<string | null>(null)
  const [cliDraft, setCliDraft] = useState<{
    command: string
    argsText: string
    stdinPrompt: boolean
    extraDirsFlag: string
    apiKeyEnv: string
  } | null>(null)

  // New Team Space form
  const [showAddSpace, setShowAddSpace] = useState(false)
  const [newSpaceName, setNewSpaceName] = useState('')
  const [newSpaceSync, setNewSpaceSync] = useState('阿里云效 Projex')
  const [newSpaceDeploy, setNewSpaceDeploy] = useState('yunxiao-flow')

  useEffect(() => {
    if (tab === 'storage') {
      props.onRefreshStorage()
    }
  }, [tab])

  const curSpace = state.spaces[state.spaceId] || Object.values(state.spaces)[0]
  const eng = state.aiEngine

  const startEditProvider = (p: LlmApiProvider): void => {
    setEditingProviderId(p.id)
    setProviderDraft({ ...p })
  }

  const startNewProvider = (): void => {
    const fresh: LlmApiProvider = {
      id: `llm-${Date.now().toString().slice(-4)}`,
      name: '自定义 OpenAI 兼容模型',
      protocol: 'openai_compat',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      enabled: true
    }
    setEditingProviderId(fresh.id)
    setProviderDraft(fresh)
  }

  const handleSaveProvider = (): void => {
    if (!providerDraft || !providerDraft.name.trim()) return
    props.onSaveLlmProvider({ ...providerDraft, enabled: Boolean(providerDraft.apiKey.trim()) })
    setEditingProviderId(null)
    setProviderDraft(null)
  }

  const runLlmTest = async (p: LlmApiProvider): Promise<void> => {
    setLlmTestResult((prev) => ({ ...prev, [p.id]: { testing: true, msg: '正在请求真实 API...' } }))
    const res = await props.onTestLlmProvider(p)
    setLlmTestResult((prev) => ({
      ...prev,
      [p.id]: {
        testing: false,
        ok: res.ok,
        msg: res.ok
          ? `连通成功 (${res.latencyMs}ms)：${res.content || 'OK'}`
          : `连接失败 (${res.latencyMs}ms)：${res.error}`
      }
    }))
  }

  const runCliTest = async (p: CliAgentProfile): Promise<void> => {
    setCliTestResult((prev) => ({ ...prev, [p.id]: { testing: true, msg: '正在探测版本与路径...' } }))
    const res = await props.onSmokeTestAgent(p)
    setCliTestResult((prev) => ({
      ...prev,
      [p.id]: {
        testing: false,
        ok: res.ok,
        msg: res.ok ? `版本探测通过：${res.version} (${res.resolvedPath})` : res.error || '未检测到'
      }
    }))
  }

  const runCliLiveTest = async (p: CliAgentProfile): Promise<void> => {
    setCliTestResult((prev) => ({
      ...prev,
      [p.id]: { testing: true, msg: '正在发送真实测试指令 (ORCAFLOW_PING_OK)，请等待模型响应...' }
    }))
    const res = await props.onLiveTestAgent(p)
    setCliTestResult((prev) => ({
      ...prev,
      [p.id]: {
        testing: false,
        ok: res.ok,
        msg: res.ok
          ? `真实对话成功 (${res.latencyMs}ms)：${res.output || 'exit 0'}`
          : `真实对话未通过 (${res.latencyMs}ms, exit=${res.exitCode})：${res.error || res.output}`
      }
    }))
  }

  const handleCreateSpace = (): void => {
    if (!newSpaceName.trim()) return
    const id = `space-${Date.now().toString().slice(-5)}`
    props.onCreateSpace({
      id,
      name: newSpaceName.trim(),
      kbPath: `${curSpace.kbPath.replace(/[\\/][^\\/]+$/, '')}/${id}`,
      syncSource: newSpaceSync,
      defaultDeploy: newSpaceDeploy,
      defaultWorkflowId: 'default-rd',
      repos: []
    })
    setNewSpaceName('')
    setShowAddSpace(false)
  }

  const renderModeRow = (cfg: {
    title: string
    desc: string
    mode: AiExecutionMode
    cliId: string
    apiId: string
    onModeChange: (m: AiExecutionMode) => void
    onCliChange: (id: string) => void
    onApiChange: (id: string) => void
  }): React.JSX.Element => (
    <div className="p-4 rounded-xl bg-[var(--background)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-xs">{cfg.title}</div>
        <div className="text-[11px] text-[var(--muted-foreground)] mt-0.5">{cfg.desc}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div className="flex items-center bg-[var(--card)] p-0.5 rounded-lg border border-[var(--border)] text-xs select-none">
          <button
            onClick={() => cfg.onModeChange('cli')}
            className={`px-2.5 py-1 rounded-md cursor-pointer ${
              cfg.mode === 'cli'
                ? 'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold'
                : 'text-[var(--muted-foreground)]'
            }`}
          >
            本地 CLI Agent
          </button>
          <button
            onClick={() => cfg.onModeChange('api')}
            className={`px-2.5 py-1 rounded-md cursor-pointer ${
              cfg.mode === 'api'
                ? 'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold'
                : 'text-[var(--muted-foreground)]'
            }`}
          >
            直连 LLM API
          </button>
        </div>

        {cfg.mode === 'cli' ? (
          <select
            value={cfg.cliId}
            onChange={(e) => cfg.onCliChange(e.target.value)}
            className="bg-[var(--card)] border border-[var(--border)] rounded-md px-2.5 py-1.5 text-xs text-[var(--foreground)] min-w-44"
          >
            {state.agentProfiles.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.command})
              </option>
            ))}
          </select>
        ) : (
          <select
            value={cfg.apiId}
            onChange={(e) => cfg.onApiChange(e.target.value)}
            className="bg-[var(--card)] border border-[var(--border)] rounded-md px-2.5 py-1.5 text-xs text-[var(--foreground)] min-w-44"
          >
            {state.llmProviders.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  )

  const sameCodingAndReviewer =
    eng.defaultMode === eng.reviewerMode &&
    ((eng.defaultMode === 'cli' && eng.defaultCliId === eng.reviewerCliId) ||
      (eng.defaultMode === 'api' && eng.defaultApiProviderId === eng.reviewerApiProviderId))

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-6 pt-3.5 border-b border-[var(--border)] bg-[var(--card)] flex flex-wrap items-center justify-between gap-3 select-none">
        <div>
          <h1 className="text-sm font-semibold">系统设置</h1>
          <div className="text-xs text-[var(--muted-foreground)] mt-0.5 mb-2.5">
            配置 AI 执行引擎（直连 LLM API / 本地 CLI Agent）、管理你的真实团队空间与代码仓库、查看本地分表存储。
          </div>
          <div className="flex items-center gap-6 text-xs">
            {(
              [
                { k: 'engine', l: 'AI 执行引擎（API / CLI）' },
                { k: 'spaces', l: '团队空间与 Git 仓库' },
                { k: 'storage', l: '本地存储与工作区数据' }
              ] as const
            ).map((t) => (
              <button
                key={t.k}
                onClick={() => setTab(t.k)}
                className={`pb-2.5 border-b-2 cursor-pointer transition ${
                  tab === t.k
                    ? 'border-[var(--primary)] text-[var(--primary)] font-semibold'
                    : 'border-transparent text-[var(--muted-foreground)]'
                }`}
              >
                {t.l}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
        {/* TAB 1: AI Execution Engine (API vs CLI) */}
        {tab === 'engine' && (
          <div className="max-w-5xl space-y-6">
            {/* Engine Mode Routing */}
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm">执行模式路由（每个环节可自由选 API 或本地 CLI）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    编码环节推荐用本机 CLI Agent（直接读写代码仓与跑单测）；文档分析/冲突比对/填上线表支持切直连 LLM API 更省更快。
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[var(--muted-foreground)]">
                    最大并发 Worker
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={eng.maxConcurrentWorkers}
                      onChange={(e) =>
                        props.onUpdateAiEngine({
                          maxConcurrentWorkers: Math.max(1, Math.min(10, Number(e.target.value) || 1))
                        })
                      }
                      className="w-14 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 text-[var(--foreground)] mono"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--muted-foreground)]">
                    超时(分钟)
                    <input
                      type="number"
                      min={5}
                      max={120}
                      value={eng.nodeTimeoutMin}
                      onChange={(e) =>
                        props.onUpdateAiEngine({
                          nodeTimeoutMin: Math.max(5, Math.min(120, Number(e.target.value) || 20))
                        })
                      }
                      className="w-16 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 text-[var(--foreground)] mono"
                    />
                  </label>
                </div>
              </div>

              {renderModeRow({
                title: '1. 默认编码与修复引擎（写代码 / 跑单测 / Bug 修复）',
                desc: '执行多仓库 Worktree 编码任务与缺陷自愈修复时调用的引擎',
                mode: eng.defaultMode,
                cliId: eng.defaultCliId,
                apiId: eng.defaultApiProviderId,
                onModeChange: (m) => props.onUpdateAiEngine({ defaultMode: m }),
                onCliChange: (id) => props.onUpdateAiEngine({ defaultCliId: id }),
                onApiChange: (id) => props.onUpdateAiEngine({ defaultApiProviderId: id })
              })}

              {renderModeRow({
                title: '2. 需求分析 / 知识库冲突检测 / 填上线计划表引擎',
                desc: '读取腾讯文档/云效需求与 .kb/ 基线文档、生成 01/02/05 文档及归因分类时调用的引擎',
                mode: eng.analysisMode,
                cliId: eng.analysisCliId,
                apiId: eng.analysisApiProviderId,
                onModeChange: (m) => props.onUpdateAiEngine({ analysisMode: m }),
                onCliChange: (id) => props.onUpdateAiEngine({ analysisCliId: id }),
                onApiChange: (id) => props.onUpdateAiEngine({ analysisApiProviderId: id })
              })}

              {renderModeRow({
                title: '3. 独立审查引擎（编审分离 AI Reviewer）',
                desc: '读取 git diff 与测试结果独立打分审查；建议与编码引擎保持异构不同模型',
                mode: eng.reviewerMode,
                cliId: eng.reviewerCliId,
                apiId: eng.reviewerApiProviderId,
                onModeChange: (m) => props.onUpdateAiEngine({ reviewerMode: m }),
                onCliChange: (id) => props.onUpdateAiEngine({ reviewerCliId: id }),
                onApiChange: (id) => props.onUpdateAiEngine({ reviewerApiProviderId: id })
              })}

              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(eng.autoPush)}
                  onChange={e => props.onUpdateAiEngine({ autoPush: e.target.checked })} />
                代码审核通过后自动推送任务分支到 origin（默认仅本地提交）
              </label>
              <p className="text-xs text-[var(--muted-foreground)]">API 编码会发送方案目标文件正文，独立审查会发送完整 Diff 和测试日志摘要。请核对模型和仓库的共享范围。</p>
              {sameCodingAndReviewer && state.guardrails.enforceHeterogeneousReview && (
                <div className="p-3 rounded-lg border tint-warning">
                  提示：当前「编码引擎」与「审查引擎」指向同一个模型/CLI。你开启了编审分离红线，建议为审查引擎选择另一款 CLI 或 LLM API。
                </div>
              )}
            </div>

            {/* LLM API Providers */}
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-sm">直连 LLM API 配置（OpenAI 兼容 / Anthropic）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    支持 DeepSeek、通义千问 DashScope、OpenAI、Anthropic 及企业自建模型网关
                  </div>
                </div>
                <button
                  onClick={startNewProvider}
                  className="px-3 py-1.5 rounded-md border tint-primary font-medium cursor-pointer select-none"
                >
                  + 新增 LLM API
                </button>
              </div>

              {providerDraft && (
                <div className="p-4 rounded-xl bg-[var(--background)] border border-[var(--primary)] space-y-3">
                  <div className="font-semibold">
                    {state.llmProviders.some((x) => x.id === providerDraft.id) ? '编辑 API Provider' : '新增 API Provider'}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[var(--muted-foreground)]">名称</label>
                      <input
                        value={providerDraft.name}
                        onChange={(e) => setProviderDraft({ ...providerDraft, name: e.target.value })}
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                      />
                    </div>
                    <div>
                      <label className="text-[var(--muted-foreground)]">协议类型</label>
                      <select
                        value={providerDraft.protocol}
                        onChange={(e) =>
                          setProviderDraft({
                            ...providerDraft,
                            protocol: e.target.value as LlmApiProvider['protocol']
                          })
                        }
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                      >
                        <option value="openai_compat">OpenAI 兼容 (/chat/completions)</option>
                        <option value="anthropic">Anthropic (/v1/messages)</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[var(--muted-foreground)]">Base URL</label>
                      <input
                        value={providerDraft.baseUrl}
                        onChange={(e) => setProviderDraft({ ...providerDraft, baseUrl: e.target.value })}
                        placeholder="https://api.deepseek.com/v1"
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 mono text-[var(--foreground)]"
                      />
                    </div>
                    <div>
                      <label className="text-[var(--muted-foreground)]">模型名称（Model）</label>
                      <input
                        value={providerDraft.model}
                        onChange={(e) => setProviderDraft({ ...providerDraft, model: e.target.value })}
                        placeholder="deepseek-chat / qwen-max / claude-sonnet-4-20250514"
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 mono text-[var(--foreground)]"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="text-[var(--muted-foreground)]">API Key（仅保存在本机 data/settings.json）</label>
                      <input
                        type="password"
                        value={providerDraft.apiKey}
                        onChange={(e) => setProviderDraft({ ...providerDraft, apiKey: e.target.value })}
                        placeholder="sk-..."
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 mono text-[var(--foreground)]"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 select-none">
                    <button
                      onClick={() => {
                        setEditingProviderId(null)
                        setProviderDraft(null)
                      }}
                      className="px-3 py-1 rounded border border-[var(--border)] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      onClick={handleSaveProvider}
                      className="px-3.5 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                    >
                      保存配置
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {state.llmProviders.map((p) => {
                  const tr = llmTestResult[p.id]
                  const hasKey = Boolean(p.apiKey.trim())
                  return (
                    <div
                      key={p.id}
                      className={`p-3.5 rounded-xl bg-[var(--background)] border space-y-2 ${
                        editingProviderId === p.id ? 'border-[var(--primary)]' : 'border-[var(--border)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{p.name}</span>
                            <span className="mono px-1.5 py-0.5 rounded border tint-muted text-[11px]">{p.model}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[11px] ${
                                hasKey ? 'tint-success' : 'tint-muted'
                              }`}
                            >
                              {hasKey ? '已配 Key' : '未配 Key'}
                            </span>
                          </div>
                          <div className="mono text-[11px] text-[var(--muted-foreground)] mt-0.5">
                            {p.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'} · {p.baseUrl}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 select-none">
                          <button
                            disabled={tr?.testing}
                            onClick={() => void runLlmTest(p)}
                            className="px-2.5 py-1 rounded border tint-primary cursor-pointer disabled:opacity-50"
                          >
                            {tr?.testing ? '测试中...' : '测试连通性'}
                          </button>
                          <button
                            onClick={() => startEditProvider(p)}
                            className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                          >
                            配置
                          </button>
                          {state.llmProviders.length > 1 && (
                            <button
                              onClick={() => props.onDeleteLlmProvider(p.id)}
                              className="px-2 py-1 rounded border border-[var(--border)] hover:border-[var(--error)] text-[var(--error)] cursor-pointer"
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </div>
                      {tr?.msg && (
                        <div className={`px-2.5 py-1.5 rounded border text-[11px] ${tr.ok ? 'tint-success' : 'tint-error'}`}>
                          {tr.msg}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Local CLI Agents */}
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-sm">本地 CLI Agent 管理（真实 PATH 探测与冒烟测试）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    直接复用电脑已登录的 Claude Code / Codex / Gemini / OpenCode 或自定义 CLI 命令
                  </div>
                </div>
                <div className="flex items-center gap-2 select-none">
                  <button
                    onClick={() => setShowAddCli((v) => !v)}
                    className="px-2.5 py-1 rounded-md border tint-primary cursor-pointer"
                  >
                    + 添加自定义 CLI
                  </button>
                  <button
                    disabled={detectingAgents}
                    onClick={props.onDetectAgents}
                    className="px-2.5 py-1 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                  >
                    {detectingAgents ? '探测中...' : '重新扫描本机 PATH'}
                  </button>
                </div>
              </div>

              {showAddCli && (
                <div className="p-3.5 rounded-lg bg-[var(--background)] border border-[var(--primary)] space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <input
                      value={cliName}
                      onChange={(e) => setCliName(e.target.value)}
                      placeholder="显示名称（如 Aider / Qwen Code）"
                      className="bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                    />
                    <input
                      value={cliCmd}
                      onChange={(e) => setCliCmd(e.target.value)}
                      placeholder="可执行命令（如 aider / qwen）"
                      className="bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 mono text-[var(--foreground)]"
                    />
                    <input
                      value={cliArgs}
                      onChange={(e) => setCliArgs(e.target.value)}
                      placeholder="参数模板，如 -p {prompt}"
                      className="bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 mono text-[var(--foreground)]"
                    />
                  </div>
                  <div className="flex justify-end gap-2 select-none">
                    <button
                      onClick={() => setShowAddCli(false)}
                      className="px-2.5 py-1 rounded border border-[var(--border)] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      onClick={() => {
                        if (!cliName.trim() || !cliCmd.trim()) return
                        props.onAddCustomAgent({
                          id: `cli-${Date.now().toString().slice(-4)}`,
                          name: cliName.trim(),
                          command: cliCmd.trim(),
                          argsTemplate: cliArgs.trim().split(/\s+/).filter(Boolean),
                          roleHint: '自定义本地 CLI Agent',
                          isCustom: true
                        })
                        setCliName('')
                        setCliCmd('')
                        setShowAddCli(false)
                      }}
                      className="px-3 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                    >
                      添加并探测
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {state.agentProfiles.map((p) => {
                  const det = detectedAgents.find((d) => d.id === p.id)
                  const ct = cliTestResult[p.id]
                  const isEditingThis = editingCliId === p.id && cliDraft !== null
                  return (
                    <div
                      key={p.id}
                      className={`p-3 rounded-lg bg-[var(--background)] border space-y-2 ${
                        isEditingThis ? 'border-[var(--primary)]' : 'border-[var(--border)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{p.name}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[11px] ${
                                det?.runnable
                                  ? 'tint-success'
                                  : det?.installed
                                    ? 'tint-warning'
                                    : 'tint-muted'
                              }`}
                            >
                              {det?.statusLabel || (det?.installed ? `已安装 · ${det.version || 'OK'}` : '未检测到')}
                            </span>
                            {det?.discoverySource && (
                              <span className="px-1.5 py-0.5 rounded border tint-muted text-[10px]">
                                来源: {det.discoverySource}
                              </span>
                            )}
                            {p.stdinPrompt && (
                              <span className="px-1.5 py-0.5 rounded border tint-primary text-[10px]">
                                stdin 传参
                              </span>
                            )}
                            {p.extraDirsFlag && (
                              <span className="px-1.5 py-0.5 rounded border tint-muted text-[10px] mono">
                                {p.extraDirsFlag}
                              </span>
                            )}
                          </div>
                          <div className="mono text-[11px] text-[var(--muted-foreground)] truncate mt-0.5">
                            {det?.resolvedPath || p.command} {p.argsTemplate.join(' ')}
                          </div>
                          {det?.hint && (
                            <div className="text-[11px] text-[var(--warning)] mt-1">{det.hint}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 select-none">
                          <button
                            disabled={ct?.testing}
                            onClick={() => void runCliTest(p)}
                            className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer disabled:opacity-50"
                          >
                            版本探测
                          </button>
                          {det?.runnable && (
                            <button
                              disabled={ct?.testing}
                              onClick={() => void runCliLiveTest(p)}
                              className="px-2.5 py-1 rounded border tint-primary font-medium cursor-pointer disabled:opacity-50"
                            >
                              {ct?.testing ? '试跑中...' : '▶ 真实对话试跑'}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              if (isEditingThis) {
                                setEditingCliId(null)
                                setCliDraft(null)
                              } else {
                                setEditingCliId(p.id)
                                setCliDraft({
                                  command: p.command,
                                  argsText: p.argsTemplate.join(' '),
                                  stdinPrompt: Boolean(p.stdinPrompt),
                                  extraDirsFlag: p.extraDirsFlag || '',
                                  apiKeyEnv: p.env?.DEEPSEEK_API_KEY || ''
                                })
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                          >
                            {isEditingThis ? '收起' : '配置'}
                          </button>
                          {p.isCustom && (
                            <button
                              onClick={() => props.onDeleteCustomAgent(p.id)}
                              className="px-2 py-1 rounded border border-[var(--border)] text-[var(--error)] cursor-pointer"
                            >
                              移除
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditingThis && cliDraft && (
                        <div className="p-3 rounded-lg bg-[var(--card)] border border-[var(--border)] space-y-2.5 text-[11px]">
                          <div className="flex items-center gap-2">
                            <span className="text-[var(--muted-foreground)] shrink-0">程序路径/命令：</span>
                            <input
                              value={cliDraft.command}
                              onChange={(e) => setCliDraft({ ...cliDraft, command: e.target.value })}
                              className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 mono text-[var(--foreground)]"
                            />
                            <button
                              onClick={async () => {
                                const picked = await props.onPickExecutable()
                                if (picked) setCliDraft({ ...cliDraft, command: picked })
                              }}
                              className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer shrink-0"
                            >
                              选择 .exe/.cmd
                            </button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--muted-foreground)] shrink-0">参数模板：</span>
                              <input
                                value={cliDraft.argsText}
                                onChange={(e) => setCliDraft({ ...cliDraft, argsText: e.target.value })}
                                className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 mono text-[var(--foreground)]"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--muted-foreground)] shrink-0">附加目录参数：</span>
                              <input
                                value={cliDraft.extraDirsFlag}
                                onChange={(e) => setCliDraft({ ...cliDraft, extraDirsFlag: e.target.value })}
                                placeholder="如 --add-dir"
                                className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 mono text-[var(--foreground)]"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={cliDraft.stdinPrompt}
                                onChange={(e) => setCliDraft({ ...cliDraft, stdinPrompt: e.target.checked })}
                                className="accent-[var(--primary)]"
                              />
                              <span>通过 stdin 传入长 Prompt（推荐，避免 Windows 命令行引号截断）</span>
                            </label>
                          </div>
                          {p.id === 'deepseek-harness' && (
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--muted-foreground)] shrink-0">DEEPSEEK_API_KEY（可选，若客户端已配可留空）：</span>
                              <input
                                type="password"
                                value={cliDraft.apiKeyEnv}
                                onChange={(e) => setCliDraft({ ...cliDraft, apiKeyEnv: e.target.value })}
                                placeholder="sk-...（也自动复用上方 DeepSeek API Key）"
                                className="flex-1 bg-[var(--background)] border border-[var(--border)] rounded px-2 py-1 mono text-[var(--foreground)]"
                              />
                            </div>
                          )}
                          <div className="flex justify-end gap-2 pt-1 select-none">
                            <button
                              onClick={() => {
                                setEditingCliId(null)
                                setCliDraft(null)
                              }}
                              className="px-2.5 py-1 rounded border border-[var(--border)] cursor-pointer"
                            >
                              取消
                            </button>
                            <button
                              onClick={() => {
                                const nextEnv = { ...(p.env || {}) }
                                if (cliDraft.apiKeyEnv.trim()) {
                                  nextEnv.DEEPSEEK_API_KEY = cliDraft.apiKeyEnv.trim()
                                } else {
                                  delete nextEnv.DEEPSEEK_API_KEY
                                }
                                props.onUpdateCliAgent({
                                  ...p,
                                  command: cliDraft.command.trim() || p.command,
                                  argsTemplate: cliDraft.argsText.trim().split(/\s+/).filter(Boolean),
                                  stdinPrompt: cliDraft.stdinPrompt,
                                  extraDirsFlag: cliDraft.extraDirsFlag.trim() || undefined,
                                  env: Object.keys(nextEnv).length > 0 ? nextEnv : undefined
                                })
                                setEditingCliId(null)
                                setCliDraft(null)
                              }}
                              className="px-3 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                            >
                              保存并重新探测
                            </button>
                          </div>
                        </div>
                      )}

                      {ct?.msg && (
                        <div className={`px-2 py-1 rounded border text-[11px] ${ct.ok ? 'tint-success' : 'tint-error'}`}>
                          {ct.msg}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Orca-Style Embedded Interactive Agent Terminal Sandbox */}
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3">
              <div>
                <div className="font-semibold text-sm">Orca 式内嵌交互终端（ConPTY + xterm.js）</div>
                <div className="text-[var(--muted-foreground)] mt-0.5">
                  直接在此启动任意已探测的交互式 Agent TUI（如 WorkBuddy / CodeBuddy、Claude、Codex、DeepSeek Harness）或 PowerShell——支持直接打字、登录认证、切换模型与随时人工接管。
                </div>
              </div>
              <XtermPanel
                sessionId="settings-sandbox"
                cwd={curSpace.repos.find((r) => r.localPath)?.localPath || curSpace.kbPath}
                extraDirs={[curSpace.kbPath]}
                agentProfiles={state.agentProfiles}
                detectedAgents={detectedAgents}
                heightClass="h-[380px]"
              />
            </div>
          </div>
        )}

        {/* TAB 2: Team Spaces & Real Local Git Repos */}
        {tab === 'spaces' && (
          <div className="max-w-5xl space-y-6">
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm">团队空间管理（当前：{curSpace.name}）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    不同团队可绑定各自的代码仓库群（阿里云效 Codeup / 自建 GitLab）、独立 `.kb/` 知识库目录与发布流水线。
                  </div>
                </div>
                <button
                  onClick={() => setShowAddSpace((v) => !v)}
                  className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer select-none"
                >
                  + 新建团队空间
                </button>
              </div>

              {showAddSpace && (
                <div className="p-4 rounded-xl bg-[var(--background)] border border-[var(--primary)] space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[var(--muted-foreground)]">空间名称</label>
                      <input
                        value={newSpaceName}
                        onChange={(e) => setNewSpaceName(e.target.value)}
                        placeholder="例如：支付结算研发组"
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                      />
                    </div>
                    <div>
                      <label className="text-[var(--muted-foreground)]">工作项管理源</label>
                      <select
                        value={newSpaceSync}
                        onChange={(e) => setNewSpaceSync(e.target.value)}
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                      >
                        <option value="阿里云效 Projex">阿里云效 Projex（含腾讯文档链接）</option>
                        <option value="自建 GitLab">自建 GitLab Issues</option>
                        <option value="本地独立">本地独立管理</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[var(--muted-foreground)]">默认发布适配器</label>
                      <select
                        value={newSpaceDeploy}
                        onChange={(e) => setNewSpaceDeploy(e.target.value)}
                        className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                      >
                        <option value="yunxiao-flow">阿里云效 Flow</option>
                        <option value="jenkins-selfhosted">自建 Jenkins</option>
                        <option value="webhook">通用 Webhook</option>
                        <option value="shell">本地 Shell 脚本</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 select-none">
                    <button
                      onClick={() => setShowAddSpace(false)}
                      className="px-3 py-1 rounded border border-[var(--border)] cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      onClick={handleCreateSpace}
                      className="px-3.5 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                    >
                      创建并切换
                    </button>
                  </div>
                </div>
              )}

              {/* Current Space Settings */}
              <div className="p-4 rounded-xl bg-[var(--background)] border border-[var(--border)] space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[var(--muted-foreground)]">空间名称</label>
                    <input
                      value={curSpace.name}
                      onChange={(e) => props.onUpdateSpace(curSpace.id, { name: e.target.value })}
                      className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                    />
                  </div>
                  <div>
                    <label className="text-[var(--muted-foreground)]">需求/任务源</label>
                    <select
                      value={curSpace.syncSource}
                      onChange={(e) => props.onUpdateSpace(curSpace.id, { syncSource: e.target.value })}
                      className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                    >
                      <option value="阿里云效 Projex">阿里云效 Projex（含腾讯文档链接）</option>
                      <option value="自建 GitLab">自建 GitLab Issues</option>
                      <option value="本地独立">本地独立管理</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[var(--muted-foreground)]">默认发布工具</label>
                    <select
                      value={curSpace.defaultDeploy}
                      onChange={(e) => props.onUpdateSpace(curSpace.id, { defaultDeploy: e.target.value })}
                      className="w-full mt-1 bg-[var(--card)] border border-[var(--border)] rounded px-2.5 py-1.5 text-[var(--foreground)]"
                    >
                      <option value="yunxiao-flow">阿里云效 Flow</option>
                      <option value="jenkins-selfhosted">自建 Jenkins</option>
                      <option value="webhook">通用 Webhook</option>
                      <option value="shell">本地 Shell 脚本</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                  <div className="min-w-0">
                    <span className="text-[var(--muted-foreground)]">本地知识库 `.kb/` 根目录：</span>
                    <span className="mono font-medium ml-1">{curSpace.kbPath}</span>
                  </div>
                  <div className="flex items-center gap-2 select-none">
                    <button
                      onClick={() => props.onPickKbDirForSpace(curSpace.id)}
                      className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                    >
                      更换目录
                    </button>
                    <button
                      onClick={() => props.onOpenLocalDir(curSpace.kbPath)}
                      className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                    >
                      打开目录
                    </button>
                    {Object.keys(state.spaces).length > 1 && (
                      <button
                        onClick={() => props.onDeleteSpace(curSpace.id)}
                        className="px-2.5 py-1 rounded border border-[var(--error)] text-[var(--error)] cursor-pointer"
                      >
                        删除此空间
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Real Bound Git Repos */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold">已绑定的本地 Git 仓库（{curSpace.repos.length} 个）</div>
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      选择本机已 clone 的阿里云效 Codeup / 自建 GitLab 仓库目录，自动识别远端类型与默认分支
                    </div>
                  </div>
                  <button
                    onClick={() => props.onAddLocalRepoToSpace(curSpace.id)}
                    className="px-3 py-1.5 rounded-md border tint-primary font-semibold cursor-pointer select-none"
                  >
                    + 绑定本机 Git 仓库目录
                  </button>
                </div>

                {curSpace.repos.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-[var(--border)] text-center text-[var(--muted-foreground)] space-y-2">
                    <div>当前空间尚未绑定任何本地 Git 仓库</div>
                    <div className="text-[11px]">
                      点击右上角「+ 绑定本机 Git 仓库目录」选择你的阿里云效 Codeup 或自建 GitLab 项目文件夹，即可开始创建真实 Worktree 与 AI 编码。
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {curSpace.repos.map((r) => {
                      const badge = REMOTE_BADGE[r.remoteType || 'other']
                      return (
                        <div
                          key={r.name}
                          className="p-3.5 rounded-xl bg-[var(--background)] border border-[var(--border)] space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="mono font-semibold text-sm">{r.name}</span>
                              <span className={`px-1.5 py-0.5 rounded border text-[11px] ${badge.cls}`}>
                                {badge.label}
                              </span>
                              {r.defaultBranch && (
                                <span className="mono text-[11px] text-[var(--muted-foreground)]">
                                  分支: {r.defaultBranch}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 select-none">
                              <label className="flex items-center gap-1 text-[11px] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={r.highRisk}
                                  onChange={(e) =>
                                    props.onUpdateRepoInSpace(curSpace.id, r.name, { highRisk: e.target.checked })
                                  }
                                  className="accent-[var(--error)]"
                                />
                                <span className={r.highRisk ? 'text-[var(--error)] font-medium' : 'text-[var(--muted-foreground)]'}>
                                  高危红线仓库
                                </span>
                              </label>
                              <button
                                onClick={() => props.onRemoveRepoFromSpace(curSpace.id, r.name)}
                                className="px-2 py-0.5 rounded border border-[var(--border)] text-[var(--error)] cursor-pointer"
                              >
                                移除
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
                            <div>
                              <span className="text-[var(--muted-foreground)]">本地路径：</span>
                              <span className="mono">{r.localPath || '未绑定本地路径'}</span>
                              {r.remoteUrl && (
                                <div className="mono text-[var(--muted-foreground)] truncate mt-0.5">
                                  origin: {r.remoteUrl}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[var(--muted-foreground)] shrink-0">单测校验命令：</span>
                              <input
                                value={r.testCommand || ''}
                                onChange={(e) =>
                                  props.onUpdateRepoInSpace(curSpace.id, r.name, { testCommand: e.target.value })
                                }
                                placeholder="例如 pnpm test / mvn test / pytest"
                                className="flex-1 bg-[var(--card)] border border-[var(--border)] rounded px-2 py-1 mono text-[var(--foreground)]"
                              />
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Local Split-JSON Storage (Plan A) */}
        {tab === 'storage' && (
          <div className="max-w-4xl space-y-5">
            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm">轻量分表 JSON 存储（方案 A · 零原生编译依赖）</div>
                  <div className="text-[var(--muted-foreground)] mt-0.5">
                    只保存配置、流程流转断点与执行现场日志；业务代码留在 Git、知识文档留在 `.kb/`，不重复囤积业务数据。
                  </div>
                </div>
                {storageSummary && (
                  <button
                    onClick={() => props.onOpenLocalDir(storageSummary.dataDir)}
                    className="px-3 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer select-none"
                  >
                    在资源管理器中打开目录
                  </button>
                )}
              </div>

              {storageSummary && (
                <div className="space-y-2.5">
                  <div className="mono text-[11px] text-[var(--muted-foreground)]">
                    数据目录：{storageSummary.dataDir}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {storageSummary.files.map((f) => (
                      <div key={f.name} className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)]">
                        <div className="mono font-semibold">{f.name}</div>
                        <div className="text-[11px] text-[var(--muted-foreground)] mt-1">
                          {f.name === 'settings.json'
                            ? 'AI 引擎、LLM API、CLI 与插件配置'
                            : f.name === 'spaces.json'
                              ? '团队空间、本地仓库映射与工作流'
                              : '进行中工作项断点、审批与预上线池'}
                        </div>
                        <div className="mono text-[11px] text-[var(--primary)] mt-1.5">
                          {f.exists ? `${(f.bytes / 1024).toFixed(1)} KB` : '尚未生成'}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="text-[11px] text-[var(--muted-foreground)]">
                    独立运行日志目录（<span className="mono">{storageSummary.runsDir}</span>）：当前 {storageSummary.runDirCount} 次执行归档
                  </div>
                </div>
              )}
            </div>

            <div className="p-5 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-3">
              <div className="font-semibold text-sm">工作区模式切换</div>
              <div className="text-[var(--muted-foreground)]">
                当前状态：
                {state.isDemoData ? (
                  <b className="text-[var(--warning)] ml-1">示例演示数据（包含预设假任务与假审批）</b>
                ) : (
                  <b className="text-[var(--success)] ml-1">干净正式工作区</b>
                )}
              </div>
              <div className="flex flex-wrap gap-3 pt-1 select-none">
                <button
                  onClick={props.onResetCleanWorkspace}
                  className="px-3.5 py-2 rounded-md border tint-primary font-semibold cursor-pointer"
                >
                  清空并切换为干净正式工作区（保留 AI 引擎与 API 配置）
                </button>
                <button
                  onClick={props.onLoadDemoWorkspace}
                  className="px-3.5 py-2 rounded-md border border-[var(--border)] hover:border-[var(--warning)] cursor-pointer"
                >
                  导入示例数据（用于演示/培训）
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
