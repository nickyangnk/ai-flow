import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createCleanState, PRESET_MATRICES } from '@shared/seed'
import type {
  AgentDetectionResult,
  AgentOutputEvent,
  AiEngineConfig,
  AttachmentImage,
  AutonomyPreset,
  CliAgentProfile,
  DeployExecutionResult,
  DesktopGuiLeaseStatus,
  EngineRunLogEvent,
  GuardrailsConfig,
  LlmApiProvider,
  PolicyMode,
  PolicyRowKey,
  ReleasePlan,
  RepoConfig,
  StorageSummary,
  TeamSpace,
  WorkbenchState,
  WorkflowNode,
  WorkItem,
  WorkItemType
} from '@shared/types'
import { AttachmentStrip, extractDroppedImages, extractPastedImages } from './components/AttachmentStrip'
import { AutopilotView } from './components/AutopilotView'
import { BoardView, TraceView } from './components/BoardAndTraceView'
import { InboxView } from './components/InboxView'
import { PluginsView } from './components/PluginsView'
import { ReleaseView } from './components/ReleaseView'
import { SettingsView } from './components/SettingsView'
import { StudioView } from './components/StudioView'
import { WorkbenchTools } from './components/WorkbenchTools'
import { IntakeTools } from './components/IntakeTools'
import { kbHistoryKey } from '@shared/intake'

type MainView = 'autopilot' | 'inbox' | 'board' | 'release' | 'studio' | 'plugins' | 'settings' | 'trace'

interface ToastState {
  id: number
  message: string
  tone: 'info' | 'success' | 'warn'
  undoLabel?: string
  onUndo?: () => void
}

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8)
}

function sanitizeBranchDir(branch: string): string {
  return branch.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 60)
}

const hasApi = (): boolean => typeof window !== 'undefined' && Boolean(window.orcaFlow)

export function App(): React.JSX.Element {
  const [state, setState] = useState<WorkbenchState>(() => createCleanState())
  const [loaded, setLoaded] = useState(false)
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('orcaflow-theme') : null
    return saved === 'light' ? 'light' : 'dark'
  })

  // Navigation state
  const [view, setView] = useState<MainView>('autopilot')
  const [prevView, setPrevView] = useState<Exclude<MainView, 'trace'>>('board')
  const [traceItemId, setTraceItemId] = useState<string>('')
  const [traceInitTab, setTraceInitTab] = useState<string>('overview')
  const [selectedApprovalId, setSelectedApprovalId] = useState<string | null>(null)
  const [selectedReleaseId, setSelectedReleaseId] = useState<string>('')
  const [selectedWorkflowKey, setSelectedWorkflowKey] = useState<string>('default-rd')
  const [studioTab, setStudioTab] = useState<'workflow' | 'policy'>('workflow')
  const [pluginInitCat, setPluginInitCat] = useState<string>('all')

  // Live runtime state (real CLI agents, deploy logs, simulation)
  const [detectedAgents, setDetectedAgents] = useState<AgentDetectionResult[]>([])
  const [detectingAgents, setDetectingAgents] = useState(false)
  const [agentLogs, setAgentLogs] = useState<AgentOutputEvent[]>([])
  const [engineLogs, setEngineLogs] = useState<EngineRunLogEvent[]>([])
  const [guiLease, setGuiLease] = useState<DesktopGuiLeaseStatus>({
    holderRunId: null,
    holderItemId: null,
    acquiredAt: null,
    queueLength: 0
  })
  const [activeRunIds, setActiveRunIds] = useState<string[]>([])
  const [lastDeployResult, setLastDeployResult] = useState<DeployExecutionResult | null>(null)
  const [simRunning, setSimRunning] = useState(false)
  const simTimersRef = useRef<number[]>([])

  // Modals / Drawers
  const [showNewItemModal, setShowNewItemModal] = useState(false)
  const [showL3Modal, setShowL3Modal] = useState(false)
  const [prodLockPlanId, setProdLockPlanId] = useState<string | null>(null)
  const [prodLockInput, setProdLockInput] = useState('')
  const [showNewTemplateModal, setShowNewTemplateModal] = useState(false)
  const [configPluginId, setConfigPluginId] = useState<string | null>(null)

  // Real .kb/ drawer state
  const [kbDrawerOpen, setKbDrawerOpen] = useState(false)
  const [kbSpaceId, setKbSpaceId] = useState('')
  const [kbFiles, setKbFiles] = useState<string[]>([])
  const [kbSelectedFile, setKbSelectedFile] = useState<string>('')
  const [kbFileContent, setKbFileContent] = useState<string>('')
  const [kbEditing, setKbEditing] = useState(false)

  // New Item form state
  const [newItemType, setNewItemType] = useState<WorkItemType>('task')
  const [newItemTitle, setNewItemTitle] = useState('')
  const [newItemDesc, setNewItemDesc] = useState('')
  const [newItemRepos, setNewItemRepos] = useState<string[]>([])
  const [newItemImages, setNewItemImages] = useState<AttachmentImage[]>([])

  // New Workflow Template form state
  const [newTplName, setNewTplName] = useState('')
  const [newTplFile, setNewTplFile] = useState('workflows/team-custom.workflow.yaml')
  const [newTplBase, setNewTplBase] = useState('default-rd')

  // Plugin config modal draft
  const [pluginDraft, setPluginDraft] = useState({ endpoint: '', token: '', extra: '' })

  // Toast
  const [toast, setToast] = useState<ToastState | null>(null)
  const toastTimerRef = useRef<number | null>(null)

  const showToast = useCallback(
    (message: string, tone: ToastState['tone'] = 'info', undo?: { label: string; action: () => void }) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
      setToast({
        id: Date.now(),
        message,
        tone,
        undoLabel: undo?.label,
        onUndo: undo?.action
      })
      toastTimerRef.current = window.setTimeout(() => setToast(null), undo ? 6000 : 3500)
    },
    []
  )

  // Sync theme class on documentElement
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('theme-dark', 'theme-light')
    root.classList.add(theme === 'light' ? 'theme-light' : 'theme-dark')
    try {
      localStorage.setItem('orcaflow-theme', theme)
    } catch {
      // ignore
    }
  }, [theme])

  // Mutate and persist state
  const updateState = useCallback((updater: (prev: WorkbenchState) => WorkbenchState) => {
    setState((prev) => {
      const next = updater(prev)
      if (hasApi()) {
        window.orcaFlow.state.save(next).catch((err) => {
          console.error('Failed to persist state:', err)
        })
      }
      return next
    })
  }, [])

  // Initial load & CLI Agent detection & IPC event listeners
  useEffect(() => {
    let unsubOut: (() => void) | undefined
    let unsubExit: (() => void) | undefined
    let unsubEngineState: (() => void) | undefined
    let unsubEngineLog: (() => void) | undefined
    let unsubGuiLease: (() => void) | undefined

    const bootstrap = async (): Promise<void> => {
      if (hasApi()) {
        try {
          const persisted = await window.orcaFlow.state.load()
          setState(persisted)
          setSelectedApprovalId(persisted.approvals[0]?.id || null)
          setSelectedReleaseId(persisted.releasePlans[0]?.id || '')
          setDetectingAgents(true)
          const detected = await window.orcaFlow.agents.detect(persisted.agentProfiles)
          setDetectedAgents(detected)
          setDetectingAgents(false)
          const active = await window.orcaFlow.agents.active()
          setActiveRunIds(active)
          const lease = await window.orcaFlow.engine.guiLeaseStatus()
          setGuiLease(lease)
        } catch (err) {
          console.error('Bootstrap error:', err)
          setDetectingAgents(false)
        }

        unsubOut = window.orcaFlow.agents.onOutput((evt) => {
          setAgentLogs((prev) => [...prev.slice(-499), evt])
        })
        unsubExit = window.orcaFlow.agents.onExit((evt) => {
          setActiveRunIds((prev) => prev.filter((id) => id !== evt.runId))
          showToast(
            `本机 CLI Agent (${evt.itemId}) 已结束，退出码 ${evt.exitCode ?? 'null'}`,
            evt.exitCode === 0 ? 'success' : 'warn'
          )
        })
        unsubEngineState = window.orcaFlow.engine.onStateChanged((next) => {
          setState(next)
        })
        unsubEngineLog = window.orcaFlow.engine.onRunLog((evt) => {
          setEngineLogs((prev) => [...prev.slice(-399), evt])
        })
        unsubGuiLease = window.orcaFlow.engine.onGuiLeaseChanged((st) => {
          setGuiLease(st)
        })
      }
      setLoaded(true)
    }

    bootstrap()
    return () => {
      unsubOut?.()
      unsubExit?.()
      unsubEngineState?.()
      unsubEngineLog?.()
      unsubGuiLease?.()
      simTimersRef.current.forEach((t) => window.clearTimeout(t))
    }
  }, [showToast])

  // Escape key closes modals / drawers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setShowNewItemModal(false)
        setShowL3Modal(false)
        setProdLockPlanId(null)
        setShowNewTemplateModal(false)
        setConfigPluginId(null)
        setKbDrawerOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const curSpace = state.spaces[state.spaceId] || Object.values(state.spaces)[0]
  const kbSpace = state.spaces[kbSpaceId] || curSpace
  const historyFor = (path: string) => state.kbHistory[kbHistoryKey(kbSpace.id, path)] || state.kbHistory[path]
  const snapshot = historyFor(kbSelectedFile)

  // Refresh .kb/ files from disk
  const refreshKbFiles = useCallback(
    async (space: TeamSpace, selectRel?: string) => {
      if (!hasApi() || !space) return
      try {
        const files = await window.orcaFlow.kb.list(space.kbPath, space.id)
        setKbFiles(files)
        const target = selectRel && files.includes(selectRel) ? selectRel : files[0] || ''
        setKbSelectedFile(target)
        if (target) {
          const content = await window.orcaFlow.kb.read(space.kbPath, target)
          setKbFileContent(content)
        } else {
          setKbFileContent('')
        }
        setKbEditing(false)
      } catch (err) {
        showToast(`读取 .kb/ 目录失败: ${err instanceof Error ? err.message : String(err)}`, 'warn')
      }
    },
    [showToast]
  )

  const openKbDrawer = useCallback(
    (relPath?: string, spaceId?: string) => {
      const space = spaceId ? state.spaces[spaceId] : curSpace
      if (!space) return showToast('找不到工作项所属团队空间', 'warn')
      setKbSpaceId(space.id)
      setKbFiles([])
      setKbSelectedFile('')
      setKbFileContent('')
      setKbDrawerOpen(true)
      void refreshKbFiles(space, relPath)
    },
    [curSpace, state.spaces, refreshKbFiles, showToast]
  )

  const selectKbFile = async (relPath: string): Promise<void> => {
    setKbSelectedFile(relPath)
    setKbEditing(false)
    if (hasApi() && kbSpace) {
      const content = await window.orcaFlow.kb.read(kbSpace.kbPath, relPath)
      setKbFileContent(content)
    }
  }

  const saveKbFileManual = async (): Promise<void> => {
    if (!hasApi() || !kbSpace || !kbSelectedFile) return
    try {
      await window.orcaFlow.kb.write(kbSpace.kbPath, kbSelectedFile, kbFileContent)
    } catch (error) {
      showToast(String(error), 'warn')
      return
    }
    setKbEditing(false)
    showToast(`已写入真实磁盘文件：${kbSelectedFile}`, 'success')
  }

  const rollbackKbFile = async (relPath: string): Promise<void> => {
    if (!hasApi() || !kbSpace) return
    try {
      const previous = await window.orcaFlow.kb.rollback(kbSpace.id, relPath)
      setKbFileContent(previous)
      setKbEditing(false)
      showToast('已回滚 ' + relPath, 'success')
    } catch (error) {
      showToast(String(error), 'warn')
    }
  }

  // Navigation helpers
  const openTrace = (itemId: string, tab = 'overview'): void => {
    if (view !== 'trace') setPrevView(view)
    setTraceItemId(itemId)
    setTraceInitTab(tab)
    setView('trace')
  }

  const jumpToApproval = (itemId: string): void => {
    const app = state.approvals.find((a) => a.itemId === itemId)
    if (app) {
      setSelectedApprovalId(app.id)
      setView('inbox')
    } else {
      openTrace(itemId)
    }
  }

  const openPluginsWithCategory = (cat: string): void => {
    setPluginInitCat(cat)
    setView('plugins')
  }

  // Preset & Policy Matrix handlers
  const applyPreset = (preset: Exclude<AutonomyPreset, 'CUSTOM'>): void => {
    const mat = PRESET_MATRICES[preset]
    updateState((prev) => ({
      ...prev,
      activePreset: preset,
      policyMatrix: structuredClone(mat),
      scanner: { ...prev.scanner, enabled: preset === 'L3' ? true : prev.scanner.enabled }
    }))
    showToast(`已切换至 ${preset} 模式，6×3 人机权责矩阵已联动更新`, 'success')
  }

  const requestPreset = (preset: Exclude<AutonomyPreset, 'CUSTOM'>): void => {
    if (preset === 'L3' && state.activePreset !== 'L3') {
      setShowL3Modal(true)
      return
    }
    applyPreset(preset)
  }

  const cycleMatrixCell = (row: PolicyRowKey, col: WorkItemType): void => {
    const order: PolicyMode[] = ['human', 'ai_gated', 'ai_auto']
    updateState((prev) => {
      const cur = prev.policyMatrix[row][col]
      const nextMode = order[(order.indexOf(cur) + 1) % order.length]
      return {
        ...prev,
        activePreset: 'CUSTOM',
        policyMatrix: {
          ...prev.policyMatrix,
          [row]: { ...prev.policyMatrix[row], [col]: nextMode }
        }
      }
    })
  }

  const updateGuardrails = (patch: Partial<GuardrailsConfig>, warnLabel?: string): void => {
    updateState((prev) => ({
      ...prev,
      guardrails: { ...prev.guardrails, ...patch }
    }))
    if (warnLabel) {
      showToast(`已更新安全刹车规则：${warnLabel}`, 'warn')
    }
  }

  // Local CLI Agents & Repo Binding
  const handleDetectAgents = async (profilesOverride?: CliAgentProfile[]): Promise<void> => {
    if (!hasApi()) return
    setDetectingAgents(true)
    try {
      const res = await window.orcaFlow.agents.detect(profilesOverride || state.agentProfiles)
      setDetectedAgents(res)
      const okCount = res.filter((r) => r.installed).length
      showToast(`本机 PATH 探测完成：发现 ${okCount}/${res.length} 个可用 CLI Agent`, 'success')
    } finally {
      setDetectingAgents(false)
    }
  }

  const handleAddCustomAgent = (profile: CliAgentProfile): void => {
    const nextProfiles = [...state.agentProfiles, profile]
    updateState((prev) => ({ ...prev, agentProfiles: nextProfiles }))
    void handleDetectAgents(nextProfiles)
  }

  const handleBindRepoPath = async (repoName: string): Promise<string | null> => {
    if (!hasApi()) {
      showToast('请在 Electron 桌面端内选择本地 Git 仓库目录', 'warn')
      return null
    }
    const picked = await window.orcaFlow.dialog.pickDirectory()
    if (!picked) return null
    const verify = await window.orcaFlow.git.verifyRepo(picked)
    if (!verify.ok) {
      showToast(`目录校验失败（不是 Git 仓库）：${verify.error || picked}`, 'warn')
      return null
    }
    updateState((prev) => {
      const sp = prev.spaces[prev.spaceId]
      const nextRepos = sp.repos.map((r) => (r.name === repoName ? { ...r, localPath: picked } : r))
      const nextItems = prev.workItems.map((it) => ({
        ...it,
        subtasks: it.subtasks.map((s) => (s.repo === repoName ? { ...s, repoPath: picked } : s))
      }))
      return {
        ...prev,
        spaces: { ...prev.spaces, [prev.spaceId]: { ...sp, repos: nextRepos } },
        workItems: nextItems
      }
    })
    showToast(`已绑定 ${repoName} → ${picked}（当前分支 ${verify.branch}）`, 'success')
    return picked
  }

  // Real Git Worktree & Diff
  const handleCreateWorktree = async (itemId: string, subIdx: number): Promise<void> => {
    if (!hasApi()) {
      showToast('真实 Git Worktree 仅在 Electron 桌面端可用', 'warn')
      return
    }
    const item = state.workItems.find((w) => w.id === itemId)
    const sub = item?.subtasks[subIdx]
    if (!item || !sub) return

    let repoPath = sub.repoPath || curSpace.repos.find((r) => r.name === sub.repo)?.localPath || ''
    if (!repoPath) {
      showToast(`仓库 ${sub.repo} 尚未绑定本机路径，请先选择该 Git 仓库目录`, 'info')
      const bound = await handleBindRepoPath(sub.repo)
      if (!bound) return
      repoPath = bound
    }

    const wtDir = `${repoPath}-worktrees/${sanitizeBranchDir(sub.branch)}`
    const res = await window.orcaFlow.git.createWorktree({
      repoPath,
      branchName: sub.branch,
      worktreePath: wtDir
    })
    if (!res.ok) {
      showToast(`创建 Worktree 失败：${res.message}`, 'warn')
      return
    }

    const diffRes = await window.orcaFlow.git.getWorktreeDiff(res.worktreePath)
    updateState((prev) => ({
      ...prev,
      workItems: prev.workItems.map((w) => {
        if (w.id !== itemId) return w
        const nextSubs = w.subtasks.map((s, idx) =>
          idx === subIdx
            ? {
                ...s,
                repoPath,
                worktree: res.worktreePath,
                status: 'Worktree 就绪',
                files: diffRes.ok && diffRes.files.length > 0 ? diffRes.files : s.files
              }
            : s
        )
        return { ...w, subtasks: nextSubs }
      })
    }))
    showToast(res.message, 'success')
  }

  const handleRefreshWorktreeDiff = async (itemId: string, subIdx: number): Promise<void> => {
    if (!hasApi()) return
    const item = state.workItems.find((w) => w.id === itemId)
    const sub = item?.subtasks[subIdx]
    if (!item || !sub) return

    const targetPath = sub.worktree || sub.repoPath || curSpace.repos.find((r) => r.name === sub.repo)?.localPath || ''
    const res = await window.orcaFlow.git.getWorktreeDiff(targetPath)
    if (!res.ok) {
      showToast(`拉取 Diff 失败：${res.error || '请先创建真实 Worktree 或绑定本地 Git 仓库'}`, 'warn')
      return
    }
    updateState((prev) => ({
      ...prev,
      workItems: prev.workItems.map((w) => {
        if (w.id !== itemId) return w
        return {
          ...w,
          subtasks: w.subtasks.map((s, idx) => (idx === subIdx ? { ...s, files: res.files } : s))
        }
      })
    }))
    showToast(
      res.files.length > 0
        ? `已拉取真实 Git Diff：${res.files.length} 个文件有改动`
        : '当前工作区干净（git diff HEAD 无未提交改动）',
      'success'
    )
  }

  const handleRunCliAgent = async (
    itemId: string,
    subIdx: number,
    profileId: string,
    prompt: string
  ): Promise<void> => {
    if (!hasApi()) return
    const profile = state.agentProfiles.find((p) => p.id === profileId)
    const item = state.workItems.find((w) => w.id === itemId)
    const sub = item?.subtasks[subIdx]
    if (!profile || !item) return

    const repoBound = sub?.repoPath || curSpace.repos.find((r) => r.name === sub?.repo)?.localPath
    const cwd = (sub?.worktree && !sub.worktree.startsWith('.worktrees/') ? sub.worktree : repoBound) || curSpace.kbPath
    const runId = `cli-${itemId}-${Date.now()}`
    const extraDirs = [curSpace.kbPath, repoBound ? `${repoBound}/.git` : ''].filter(Boolean)

    const res = await window.orcaFlow.agents.start({ runId, itemId, profile, cwd, prompt, extraDirs })
    if (!res.ok) {
      showToast(`启动 ${profile.name} 失败：${res.error || '未知错误'}`, 'warn')
      return
    }
    setActiveRunIds((prev) => [...prev, runId])
    showToast(`已启动本机 ${profile.name}，输出流实时回传中...`, 'success')
  }

  const handleStopCliAgent = async (runId: string): Promise<void> => {
    if (!hasApi()) return
    const stopped = await window.orcaFlow.agents.stop(runId)
    setActiveRunIds((prev) => prev.filter((id) => id !== runId))
    if (stopped) {
      showToast('已强制终止本机 CLI Agent 进程树', 'warn')
    }
  }

  const handleExecShell = async (itemId: string, subIdx: number, cmd: string): Promise<void> => {
    if (!hasApi()) return
    const item = state.workItems.find((w) => w.id === itemId)
    const sub = item?.subtasks[subIdx]
    const repoBound = sub?.repoPath || curSpace.repos.find((r) => r.name === sub?.repo)?.localPath
    const cwd = (sub?.worktree && !sub.worktree.startsWith('.worktrees/') ? sub.worktree : repoBound) || curSpace.kbPath

    setAgentLogs((prev) => [
      ...prev.slice(-499),
      { runId: `sh-${itemId}`, itemId, stream: 'system', text: `$ ${cmd}  (cwd: ${cwd})\n`, timestamp: nowTime() }
    ])
    const res = await window.orcaFlow.agents.execShell(cwd, cmd)
    const outEvents: AgentOutputEvent[] = []
    if (res.stdout) {
      outEvents.push({ runId: `sh-${itemId}`, itemId, stream: 'stdout', text: res.stdout, timestamp: nowTime() })
    }
    if (res.stderr) {
      outEvents.push({ runId: `sh-${itemId}`, itemId, stream: 'stderr', text: res.stderr, timestamp: nowTime() })
    }
    if (!res.stdout && !res.stderr) {
      outEvents.push({
        runId: `sh-${itemId}`,
        itemId,
        stream: 'system',
        text: `(命令执行完毕，退出码 ${res.exitCode})\n`,
        timestamp: nowTime()
      })
    }
    setAgentLogs((prev) => [...prev.slice(-495), ...outEvents])
  }

  // Inbox Approvals & KB Conflict Auto-Sync
  const handleApprove = async (
    appId: string,
    action: 'approve' | 'reject',
    comment: string,
    attachments: AttachmentImage[] = []
  ): Promise<void> => {
    const app = state.approvals.find((a) => a.id === appId)
    if (!app) return
    const item = state.workItems.find((w) => w.id === app.itemId)
    if (!item) return

    // If this work item is managed by the real Workflow DAG Engine, delegate to engine.resumeGate!
    if (hasApi() && state.workflowRuns?.[item.id]) {
      const res = await window.orcaFlow.engine.resumeGate({
        workItemId: item.id,
        action,
        comment,
        attachments
      })
      if (!res.ok) {
        showToast(`引擎恢复失败：${res.error || '未知错误'}`, 'warn')
        return
      }
      showToast(
        action === 'approve' && app.kbConflict?.resolution === 'keep_kb'
          ? '已保留原知识库，正在按基线重新分析'
          : action === 'approve'
          ? `${item.id} 审批通过，Workflow 引擎已继续推进下一节点`
          : `${item.id} 已打回，Workflow 引擎正携带意见回退上游 Agent 重做`,
        action === 'approve' ? 'success' : 'warn'
      )
      return
    }

    const attSuffix =
      attachments.length > 0
        ? `（附 ${attachments.length} 张图片：${attachments.map((a) => a.name).join(', ')}）`
        : ''
    const fullComment = `${comment || ''}${attSuffix}`.trim()

    let kbSyncNote = ''
    let kbPrevContent = ''
    const kbConflict = app.kbConflict

    // Real disk write on KB conflict resolution === 'update_kb'
    if (action === 'approve' && kbConflict && kbConflict.resolution === 'update_kb') {
      if (hasApi() && curSpace) {
        try {
          const res = await window.orcaFlow.kb.applyConflictUpdate(
            curSpace.kbPath,
            kbConflict.targetFile,
            kbConflict.updatedDocContent
          )
          kbPrevContent = res.prevContent
        } catch (err) {
          showToast(`自动写回 .kb/ 文件失败：${err instanceof Error ? err.message : String(err)}`, 'warn')
          return
        }
      }
      kbSyncNote = `已自动更新磁盘 ${kbConflict.targetFile} 并同步至 ${state.activeKbProvider}`
    }

    updateState((prev) => {
      const nextApprovals = prev.approvals.filter((a) => a.id !== appId)
      const nextKbHistory = { ...prev.kbHistory }
      if (action === 'approve' && kbConflict && kbConflict.resolution === 'update_kb') {
        const oldVer = nextKbHistory[kbConflict.targetFile]?.version || 1
        nextKbHistory[kbConflict.targetFile] = {
          version: oldVer + 1,
          prevContent: kbPrevContent || kbConflict.oldLines.join('\n'),
          updatedBy: item.id,
          time: nowTime(),
          syncedTo: prev.activeKbProvider
        }
      }

      const nextItems = prev.workItems.map((w) => {
        if (w.id !== item.id) return w
        const nextLogs = [...w.kbLogs]
        const mergedAttachments = [...(w.attachments || []), ...attachments]
        if (action === 'approve') {
          if (kbConflict) {
            const labelMap = {
              update_kb: '自动更新知识库',
              keep_kb: '按原知识库修正',
              exception_only: '本次特例放行'
            }
            nextLogs.unshift({
              time: nowTime(),
              action: labelMap[kbConflict.resolution],
              file: kbConflict.targetFile,
              note: fullComment || kbSyncNote || '人工裁决通过'
            })
          } else {
            nextLogs.unshift({
              time: nowTime(),
              action: `${app.gateLabel}通过`,
              file: `items/${w.id}/audit.md`,
              note: fullComment || '人工审核通过，推进至下一阶段'
            })
          }
          const nextStage = Math.min(8, Math.max(w.stageIdx + 1, app.gateKind === 'code_review' ? 5 : w.stageIdx + 1))
          const nextEnv =
            app.gateKind === 'code_review'
              ? 'dev'
              : app.gateKind === 'escalated'
                ? 'test'
                : nextStage >= 8
                  ? 'ready_prod'
                  : w.env
          return { ...w, stageIdx: nextStage, env: nextEnv, attachments: mergedAttachments, kbLogs: nextLogs }
        } else {
          nextLogs.unshift({
            time: nowTime(),
            action: `${app.gateLabel}退回重写`,
            file: `items/${w.id}/audit.md`,
            note: fullComment || '人工打回给 AI 重新生成'
          })
          return {
            ...w,
            stageIdx: Math.max(0, w.stageIdx - 1),
            retryCount: w.retryCount + 1,
            attachments: mergedAttachments,
            kbLogs: nextLogs
          }
        }
      })

      // Update matching autopilot run so there are no zombie cards
      const nextRuns = prev.autopilotRuns.map((r) => {
        if (r.itemId !== item.id) return r
        if (action === 'approve') {
          return {
            ...r,
            status: 'completed' as const,
            currentStep: 6,
            stopReason: null,
            liveLog: `[人工放行] ${app.gateLabel} 已通过${kbSyncNote ? `；${kbSyncNote}` : ''}，工作流继续推进。`
          }
        }
        return {
          ...r,
          status: 'running' as const,
          currentStep: Math.max(1, r.currentStep - 1),
          stopReason: null,
          liveLog: `[人工打回] 意见：${comment || '请重新审视方案与代码'} → 已重新派发给 ${r.coder}`
        }
      })

      return {
        ...prev,
        approvals: nextApprovals,
        workItems: nextItems,
        autopilotRuns: nextRuns,
        kbHistory: nextKbHistory
      }
    })

    if (action === 'approve') {
      showToast(kbSyncNote || `${item.id}（${app.gateLabel}）已通过并推进工作流`, 'success')
    } else {
      showToast(`${item.id} 已退回 AI 重写`, 'warn')
    }
  }

  // Autopilot Simulation, Emergency Brake, Revert, Scanner
  const handleStartSim = (): void => {
    if (simRunning) return
    setSimRunning(true)
    const simId = `BUG-${Math.floor(400 + Math.random() * 500)}`
    const runId = `AUTO-${Date.now().toString().slice(-4)}`

    const newItem: WorkItem = {
      id: simId,
      type: 'prod_defect',
      source: '告警雷达',
      title: '优惠券核销并发重入导致偶发重复扣减',
      stageIdx: 0,
      env: 'none',
      retryCount: 0,
      changeSummary: '对 coupon-service 核销入口增加 Redis 分布式锁 + 幂等流水号校验',
      subtasks: [
        {
          repo: curSpace.repos[0]?.name || 'order-service',
          repoPath: curSpace.repos[0]?.localPath || '',
          branch: `fix/${simId.toLowerCase()}`,
          worktree: `.worktrees/${simId.toLowerCase()}`,
          agent: 'Claude Code',
          status: 'AI 自动认领',
          tests: '待运行'
        }
      ],
      intakeDoc: `来源：线上 Sentry 告警自动巡检命中。\n问题：高并发场景下优惠券核销存在 12ms 竞态窗口。`,
      reqDoc: `### 需求目标\n1. 对核销接口增加分布式互斥锁与幂等流水表唯一索引。\n2. 补充并发 20 线程单测验证。`,
      solDoc: `### 技术方案\n在 CouponRedeemService 引入 Redis NX 锁（TTL 5s）并复用既有幂等表。`,
      defects: [],
      kbLogs: [{ time: nowTime(), action: '巡检认领', file: `items/${simId}/intake.md`, note: 'AI 巡检自动建单' }]
    }

    updateState((prev) => ({
      ...prev,
      workItems: [newItem, ...prev.workItems],
      autopilotRuns: [
        {
          id: runId,
          itemId: simId,
          type: 'prod_defect',
          title: newItem.title,
          repo: newItem.subtasks[0].repo,
          status: 'running',
          currentStep: 0,
          coder: 'Claude Code',
          reviewer: 'Codex Reviewer',
          scores: { req: 92, arch: 90, test: 88, safety: 94 },
          totalScore: 91,
          liveLog: `[${nowTime()}] 巡检雷达命中 ${simId}，正在拉取上下文与 .kb/ 领域规范...`,
          stopReason: null,
          reverted: false
        },
        ...prev.autopilotRuns
      ]
    }))

    const steps = [
      { delay: 1100, step: 1, stageIdx: 2, log: '需求/方案自动生成完毕，.kb/ 一致性检查通过（无冲突）' },
      { delay: 2300, step: 2, stageIdx: 3, log: '已拉起隔离 Git Worktree，Claude Code 正在编写分布式锁与单测...' },
      { delay: 3600, step: 3, stageIdx: 4, log: '编审分离审查：Codex Reviewer 打分 96/100（高于阈值，自动放行）' },
      { delay: 4900, step: 4, stageIdx: 6, log: 'Dev / Test / Staging 自动化回归全部 PASS（24/24 用例通过）' },
      {
        delay: 6100,
        step: 5,
        stageIdx: 8,
        done: true,
        log: '已落盘变更摘要至 .kb/ 并推入预上线池，等待统一批次或生产安全锁放行。'
      }
    ]

    simTimersRef.current = steps.map((st) =>
      window.setTimeout(() => {
        updateState((prev) => ({
          ...prev,
          workItems: prev.workItems.map((w) =>
            w.id === simId ? { ...w, stageIdx: st.stageIdx, env: st.done ? 'ready_prod' : w.env } : w
          ),
          autopilotRuns: prev.autopilotRuns.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  currentStep: st.done ? 6 : st.step,
                  status: st.done ? 'completed' : 'running',
                  totalScore: st.done ? 96 : r.totalScore,
                  liveLog: `[${nowTime()}] ${st.log}`
                }
              : r
          )
        }))
        if (st.done) {
          setSimRunning(false)
          showToast(`AI 全流程实景推演完成：${simId} 已自动送入预上线池`, 'success')
        }
      }, st.delay)
    )
  }

  const handleEmergencyBrake = (runId: string): void => {
    const run = state.autopilotRuns.find((r) => r.id === runId)
    if (!run) return
    updateState((prev) => ({
      ...prev,
      autopilotRuns: prev.autopilotRuns.map((r) =>
        r.id === runId
          ? {
              ...r,
              status: 'paused_manual',
              stopReason: '人工触发紧急刹车，已暂停自动驾驶并转入待处理队列',
              liveLog: `[${nowTime()}] ⛔ 人工按下紧急刹车，执行已暂停`
            }
          : r
      ),
      approvals: prev.approvals.some((a) => a.itemId === run.itemId)
        ? prev.approvals
        : [
            {
              id: `APP-BRK-${Date.now().toString().slice(-4)}`,
              itemId: run.itemId,
              gateKind: 'code_review',
              gateLabel: '紧急接管审核',
              stopType: 'manual_brake',
              stopTag: '人工刹车',
              stopReason: '操作员在自治中控台主动按下紧急刹车，已挂起后续自动推进等待人工复核。',
              scores: run.scores,
              time: '刚刚'
            },
            ...prev.approvals
          ]
    }))
    showToast(`已对 ${run.itemId} 执行紧急刹车并转入「待我处理」`, 'warn')
  }

  const handleRevertRun = (runId: string): void => {
    const run = state.autopilotRuns.find((r) => r.id === runId)
    if (!run) return
    updateState((prev) => ({
      ...prev,
      autopilotRuns: prev.autopilotRuns.map((r) =>
        r.id === runId ? { ...r, reverted: true, liveLog: `[${nowTime()}] ↩ 已事后撤回并移出未发布上线计划` } : r
      ),
      workItems: prev.workItems.map((w) => (w.id === run.itemId ? { ...w, stageIdx: 4, env: 'staging' } : w)),
      selectedPoolIds: prev.selectedPoolIds.filter((id) => id !== run.itemId),
      releasePlans: prev.releasePlans.map((p) =>
        p.status !== 'released' ? { ...p, itemIds: p.itemIds.filter((id) => id !== run.itemId) } : p
      )
    }))
    showToast(`已事后撤回 ${run.itemId} 并将其从未发布上线计划中移出`, 'warn')
  }

  const handleManualScan = (): void => {
    const newFeedId = `TICKET-${Math.floor(900 + Math.random() * 90)}`
    updateState((prev) => ({
      ...prev,
      scanner: {
        ...prev.scanner,
        lastSyncTime: nowTime(),
        feed: [
          {
            id: newFeedId,
            type: 'ticket',
            title: '导出中心 CSV 中文表头在 Excel 下偶发乱码（缺 UTF-8 BOM）',
            status: 'skipped',
            reason: '默认跳过（可手动强制认领进入自动驾驶）',
            time: nowTime()
          },
          ...prev.scanner.feed
        ]
      }
    }))
    showToast(`巡检扫描完成：发现 1 条新工单 ${newFeedId}`, 'info')
  }

  const handleForceClaim = (feedIdx: number): void => {
    const feed = state.scanner.feed[feedIdx]
    if (!feed) return
    updateState((prev) => {
      const nextFeed = prev.scanner.feed.map((f, i) =>
        i === feedIdx ? { ...f, status: 'claimed' as const, reason: '人工强制认领 → 已派发至 AI 泳道' } : f
      )
      const exists = prev.workItems.some((w) => w.id === feed.id)
      const addedItem: WorkItem = {
        id: feed.id,
        type: feed.type,
        source: '强制认领',
        title: feed.title,
        stageIdx: 1,
        env: 'none',
        retryCount: 0,
        subtasks: [
          {
            repo: curSpace.repos[0]?.name || 'order-service',
            repoPath: curSpace.repos[0]?.localPath || '',
            branch: `ai/${feed.id.toLowerCase()}`,
            worktree: `.worktrees/${feed.id.toLowerCase()}`,
            agent: 'Claude Code',
            status: '方案生成中',
            tests: '待运行'
          }
        ],
        intakeDoc: `来源：巡检雷达人工强制认领。\n标题：${feed.title}`,
        reqDoc: `### 需求说明\n${feed.title}`,
        solDoc: `### 待生成技术方案\nAI 正在分析代码库与 .kb/ 上下文...`,
        defects: [],
        kbLogs: [{ time: nowTime(), action: '强制认领', file: `items/${feed.id}/intake.md`, note: '人工加入 AI 泳道' }]
      }
      return {
        ...prev,
        scanner: { ...prev.scanner, feed: nextFeed },
        workItems: exists ? prev.workItems : [addedItem, ...prev.workItems],
        autopilotRuns: [
          {
            id: `AUTO-FC-${Date.now().toString().slice(-3)}`,
            itemId: feed.id,
            type: feed.type,
            title: feed.title,
            repo: curSpace.repos[0]?.name || 'order-service',
            status: 'running',
            currentStep: 1,
            coder: 'Claude Code',
            reviewer: 'Codex Reviewer',
            scores: { req: 90, arch: 89, test: 88, safety: 92 },
            totalScore: 90,
            liveLog: `[${nowTime()}] 人工强制认领，已启动需求/方案拆解`,
            stopReason: null,
            reverted: false
          },
          ...prev.autopilotRuns
        ]
      }
    })
    showToast(`已强制认领 ${feed.id} 并加入实时自动驾驶泳道`, 'success')
  }

  // Defect loop simulation (Code bug vs Requirement mismatch -> KB conflict)
  const handleSimulateCodeBug = (itemId: string): void => {
    updateState((prev) => {
      const target = prev.workItems.find((w) => w.id === itemId)
      if (!target) return prev
      const nextRetry = target.retryCount + 1
      const hitBreaker = nextRetry >= prev.guardrails.maxAutoRetries
      const defId = `DEF-${Math.floor(100 + Math.random() * 899)}`
      const nextItems = prev.workItems.map((w) =>
        w.id === itemId
          ? {
              ...w,
              retryCount: nextRetry,
              defects: [
                {
                  id: defId,
                  env: 'test' as const,
                  title: `代码缺陷：边界空指针异常（第 ${nextRetry} 次自动回环）`,
                  status: hitBreaker ? '触发熔断·转人工' : 'AI 自动修复中',
                  time: nowTime()
                },
                ...w.defects
              ]
            }
          : w
      )
      const nextApprovals =
        hitBreaker && !prev.approvals.some((a) => a.itemId === itemId)
          ? [
              {
                id: `APP-CB-${Date.now().toString().slice(-4)}`,
                itemId,
                gateKind: 'escalated' as const,
                gateLabel: '重试熔断接管',
                stopType: 'circuit_breaker' as const,
                stopTag: '重试熔断',
                stopReason: `同阶段自动修复已达上限（${nextRetry}/${prev.guardrails.maxAutoRetries}），系统已强制熔断并请求人工介入。`,
                scores: { req: 86, arch: 82, test: 64, safety: 85 },
                time: '刚刚'
              },
              ...prev.approvals
            ]
          : prev.approvals
      return { ...prev, workItems: nextItems, approvals: nextApprovals }
    })
    showToast(`已记录测试环境代码缺陷并触发回环计数`, 'warn')
  }

  const handleSimulateReqMismatch = (itemId: string): void => {
    const item = state.workItems.find((w) => w.id === itemId)
    if (!item) return
    const appId = `APP-KB-${Date.now().toString().slice(-4)}`
    updateState((prev) => ({
      ...prev,
      workItems: prev.workItems.map((w) =>
        w.id === itemId
          ? {
              ...w,
              defects: [
                {
                  id: `DEF-REQ-${Date.now().toString().slice(-3)}`,
                  env: 'test',
                  title: '需求描述与 .kb/ 领域文档口径不一致（需人工裁决）',
                  status: '待知识库冲突裁决',
                  time: nowTime()
                },
                ...w.defects
              ]
            }
          : w
      ),
      approvals: [
        {
          id: appId,
          itemId,
          gateKind: 'kb_conflict_fix',
          gateLabel: '需求冲突与知识库同步',
          stopType: 'kb_conflict',
          stopTag: '知识库冲突',
          stopReason: `验证环节判定为「需求描述与现存 .kb/ 规范不一致」，已暂停修复并生成文档 Diff 等待人工裁决。`,
          scores: { req: 74, arch: 90, test: 85, safety: 91 },
          time: '刚刚',
          kbConflict: {
            targetFile: '_meta/domain-rules.md',
            summary: `${item.id} 业务规则与 _meta/domain-rules.md 既有口径冲突`,
            oldLines: ['- 原规则：所有变更均沿用既有超时与重试阈值。'],
            newLines: [`+ 新规则（来自 ${item.id}）：允许按业务场景动态配置阈值并记录审计流水。`],
            updatedDocContent: `# 领域业务规范（已由 ${item.id} 自动更新）\n\n- 新规则（来自 ${item.id}）：允许按业务场景动态配置阈值并记录审计流水。\n- 更新时间：${nowTime()}\n`,
            resolution: 'update_kb'
          }
        },
        ...prev.approvals.filter((a) => a.itemId !== itemId)
      ]
    }))
    setSelectedApprovalId(appId)
    setView('inbox')
    showToast(`已将 ${item.id} 路由至「知识库冲突裁决」`, 'warn')
  }

  // Release Hub handlers
  const handleCreateRelease = (singleItemId?: string): void => {
    const ids = singleItemId ? [singleItemId] : state.selectedPoolIds
    if (ids.length === 0) return
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const seq = String(state.releasePlans.length + 1).padStart(2, '0')
    const id = `REL-${datePart}-${seq}`
    const tag = `v2.15.${state.releasePlans.length + 1}`
    const plan: ReleasePlan = {
      id,
      name: singleItemId ? `紧急单任务直发（${singleItemId}）` : `合并批次上线计划（${ids.length} 项）`,
      mode: singleItemId ? 'single' : 'batch',
      tag,
      status: 'pending_approval',
      itemIds: ids,
      adapter: curSpace.defaultDeploy,
      createdAt: nowTime(),
      rollbackPlan: `回滚 Git Tag 至上一稳定版本并触发 ${curSpace.defaultDeploy} 回滚任务`,
      steps: [
        { name: '生成《上线计划表》并归档至 .kb/releases/', done: true },
        { name: '生产安全锁双确认 + 创建 Git Tag', done: false },
        { name: `触发发布适配器 (${curSpace.defaultDeploy})`, done: false }
      ]
    }
    updateState((prev) => ({
      ...prev,
      releasePlans: [plan, ...prev.releasePlans],
      selectedPoolIds: singleItemId ? prev.selectedPoolIds.filter((x) => x !== singleItemId) : []
    }))
    setSelectedReleaseId(id)
    showToast(`已生成上线计划 ${id}（Tag: ${tag}）`, 'success')
  }

  const handleSyncPlanDoc = async (planId: string): Promise<void> => {
    const plan = state.releasePlans.find((p) => p.id === planId)
    if (!plan) return
    const items = state.workItems.filter((w) => plan.itemIds.includes(w.id))
    const md = [
      `# 上线计划表：${plan.name}`,
      `- 计划编号：${plan.id}`,
      `- 目标 Tag：${plan.tag}`,
      `- 发布适配器：${plan.adapter}`,
      `- 回滚预案：${plan.rollbackPlan}`,
      '',
      '## 包含变更清单',
      ...items.map((i) => `- **${i.id}** ${i.title}\n  - 涉及仓库：${i.subtasks.map((s) => s.repo).join(', ')}\n  - 变更摘要：${i.changeSummary || i.title}`)
    ].join('\n')

    if (hasApi() && curSpace) {
      await window.orcaFlow.kb.write(curSpace.kbPath, `releases/${plan.id}.md`, md)
      showToast(`已写入真实文件：${curSpace.kbPath}/releases/${plan.id}.md`, 'success')
    } else {
      showToast(`已归档 ${plan.id}.md`, 'success')
    }
  }

  const confirmExecuteProductionRelease = async (): Promise<void> => {
    const plan = state.releasePlans.find((p) => p.id === prodLockPlanId)
    if (!plan) return
    if (prodLockInput.trim() !== plan.tag) {
      showToast(`请输入精确的 Tag 名称「${plan.tag}」以解锁生产发布`, 'warn')
      return
    }
    setProdLockPlanId(null)
    setProdLockInput('')

    const items = state.workItems.filter((w) => plan.itemIds.includes(w.id))
    const tagLogs: string[] = []

    if (hasApi()) {
      // 1. Create real Git Tags on any bound local repos involved in this release
      const repoNames = [...new Set(items.flatMap((i) => i.subtasks.map((s) => s.repo)))]
      for (const rn of repoNames) {
        const repoCfg = curSpace.repos.find((r) => r.name === rn)
        if (repoCfg?.localPath) {
          const tagRes = await window.orcaFlow.git.createReleaseTag({
            repoPath: repoCfg.localPath,
            tagName: plan.tag,
            message: `OrcaFlow Release ${plan.id}: ${plan.name}`
          })
          tagLogs.push(`[Git Tag:${rn}] ${tagRes.message}`)
        }
      }

      // 2. Execute real Deploy Adapter (Webhook / Local Shell / Dry-run)
      const plugin =
        state.plugins.find((p) => p.name === plan.adapter || p.id === plan.adapter) ||
        state.plugins.find((p) => p.category === '发布适配器' && p.connected)
      const deployRes = await window.orcaFlow.deploy.execute({
        adapterId: plugin?.id || 'webhook',
        env: 'prod',
        endpoint: plugin?.config.endpoint || '',
        token: plugin?.config.token || '',
        cwd: curSpace.repos.find((r) => r.localPath)?.localPath || curSpace.kbPath,
        payload: {
          planId: plan.id,
          tag: plan.tag,
          space: curSpace.name,
          itemIds: plan.itemIds
        }
      })
      setLastDeployResult({
        ...deployRes,
        logs: [...tagLogs, ...deployRes.logs]
      })

      // 3. Archive release plan markdown to .kb/
      await handleSyncPlanDoc(plan.id)

      if (!deployRes.ok) {
        showToast(`发布执行异常：${deployRes.error || '请查看下方发布日志'}`, 'warn')
        return
      }
    }

    updateState((prev) => ({
      ...prev,
      releasePlans: prev.releasePlans.map((p) =>
        p.id === plan.id
          ? { ...p, status: 'released', steps: p.steps.map((s) => ({ ...s, done: true })) }
          : p
      ),
      workItems: prev.workItems.map((w) =>
        plan.itemIds.includes(w.id) ? { ...w, env: 'prod', stageIdx: 9 } : w
      ),
      selectedPoolIds: prev.selectedPoolIds.filter((id) => !plan.itemIds.includes(id))
    }))
    showToast(`生产发布完成：${plan.id}（${plan.tag}）已上线并归档至 .kb/`, 'success')
  }

  // Workflow Studio handlers
  const mutateCurrentWorkflow = (fn: (nodes: WorkflowNode[]) => WorkflowNode[]): void => {
    updateState((prev) => {
      const wf = prev.workflows[selectedWorkflowKey]
      if (!wf) return prev
      return {
        ...prev,
        workflows: {
          ...prev.workflows,
          [selectedWorkflowKey]: { ...wf, nodes: fn(wf.nodes) }
        }
      }
    })
  }

  const handleDeleteNode = (idx: number): void => {
    const wf = state.workflows[selectedWorkflowKey]
    if (!wf || wf.nodes.length <= 2) return
    const removed = wf.nodes[idx]
    mutateCurrentWorkflow((nodes) => nodes.filter((_, i) => i !== idx))
    showToast(`已删除节点「${removed.name}」`, 'warn', {
      label: '撤销',
      action: () => {
        mutateCurrentWorkflow((nodes) => {
          const copy = [...nodes]
          copy.splice(idx, 0, removed)
          return copy
        })
        setToast(null)
      }
    })
  }

  const handleLoadYaml = async (): Promise<string> => {
    const wf = state.workflows[selectedWorkflowKey] || Object.values(state.workflows)[0]
    if (hasApi()) {
      return window.orcaFlow.workflow.serializeYaml(wf, state.guardrails)
    }
    return JSON.stringify(wf, null, 2)
  }

  const handleApplyYaml = async (yamlText: string): Promise<{ ok: boolean; error?: string }> => {
    if (!hasApi()) return { ok: false, error: '需在 Electron 桌面端运行 YAML 解析' }
    const res = await window.orcaFlow.workflow.parseYaml(yamlText)
    if (!res.ok || !res.nodes) {
      return { ok: false, error: res.error || 'YAML 解析失败' }
    }
    const wf = state.workflows[selectedWorkflowKey]
    updateState((prev) => ({
      ...prev,
      guardrails: res.guardrails ? { ...prev.guardrails, ...res.guardrails } : prev.guardrails,
      workflows: {
        ...prev.workflows,
        [selectedWorkflowKey]: {
          ...prev.workflows[selectedWorkflowKey],
          name: res.name || prev.workflows[selectedWorkflowKey].name,
          nodes: res.nodes!
        }
      }
    }))
    if (wf && curSpace) {
      await window.orcaFlow.kb.write(curSpace.kbPath, wf.file, yamlText)
    }
    showToast(`YAML 已校验同步至画布并写入 ${wf?.file || '.kb/workflows/'}`, 'success')
    return { ok: true }
  }

  const handleSaveWorkflowToDisk = async (): Promise<void> => {
    const wf = state.workflows[selectedWorkflowKey]
    if (!wf || !hasApi() || !curSpace) {
      showToast('工作流已保存在本地状态中', 'success')
      return
    }
    const yamlText = await window.orcaFlow.workflow.serializeYaml(wf, state.guardrails)
    await window.orcaFlow.kb.write(curSpace.kbPath, wf.file, yamlText)
    showToast(`已将工作流保存到真实文件：${curSpace.kbPath}/${wf.file}`, 'success')
  }

  const handleCreateNewTemplate = (): void => {
    if (!newTplName.trim()) return
    const key = `tpl-${Date.now().toString().slice(-4)}`
    const base = state.workflows[newTplBase] || Object.values(state.workflows)[0]
    updateState((prev) => ({
      ...prev,
      workflows: {
        ...prev.workflows,
        [key]: {
          id: key,
          name: newTplName.trim(),
          file: newTplFile.trim() || `workflows/${key}.yaml`,
          nodes: structuredClone(base.nodes)
        }
      }
    }))
    setSelectedWorkflowKey(key)
    setNewTplName('')
    setShowNewTemplateModal(false)
    showToast(`已创建团队工作流模板「${newTplName.trim()}」`, 'success')
  }

  // Create New Work Item (multi-repo + multi-image)
  const openNewItemModal = (): void => {
    setNewItemTitle('')
    setNewItemDesc('')
    setNewItemType('task')
    setNewItemRepos(curSpace.repos[0] ? [curSpace.repos[0].name] : [])
    setNewItemImages([])
    setShowNewItemModal(true)
  }

  const handleCreateWorkItem = (): void => {
    if (!newItemTitle.trim()) {
      showToast('请填写工作项标题', 'warn')
      return
    }
    const repos = newItemRepos.length > 0 ? newItemRepos : [curSpace.repos[0]?.name || 'default-repo']
    const prefix = newItemType === 'prod_defect' ? 'BUG' : newItemType === 'ticket' ? 'TICKET' : 'TASK'
    const id = prefix + '-' + crypto.randomUUID().slice(0, 8).toUpperCase()
    const imgNotes =
      newItemImages.length > 0
        ? `\n\n### 附件图片 (${newItemImages.length} 张)\n${newItemImages.map((img, i) => `${i + 1}. ${img.name} (${img.path})`).join('\n')}`
        : ''
    const newItem: WorkItem = {
      id,
      type: newItemType,
      source: '手动新建',
      spaceId: curSpace.id,
      title: newItemTitle.trim(),
      stageIdx: 1,
      env: 'none',
      retryCount: 0,
      changeSummary: newItemDesc.trim() || newItemTitle.trim(),
      attachments: newItemImages,
      subtasks: repos.map((r) => ({
        repo: r,
        repoPath: curSpace.repos.find((cfg) => cfg.name === r)?.localPath || '',
        branch: `feat/${id.toLowerCase()}`,
        worktree: `.worktrees/${id.toLowerCase()}-${r}`,
        agent: state.aiEngine.defaultCliId,
        status: '待需求确认',
        tests: '待运行'
      })),
      intakeDoc: `来源：手动新建。\n${newItemDesc.trim() || newItemTitle.trim()}${imgNotes}`,
      reqDoc: `### 需求目标\n${newItemTitle.trim()}\n\n### 补充背景\n${newItemDesc.trim() || '暂无补充说明'}${imgNotes}\n\n### 涉及仓库\n${repos.map((r) => `- ${r}`).join('\n')}`,
      solDoc: `### 技术方案（待需求确认后由 AI 生成）\n涉及仓库：${repos.join(', ')}`,
      defects: [],
      kbLogs: [{ time: nowTime(), action: '新建工作项', file: `items/${id}/00-intake.md`, note: '交由 Workflow DAG 引擎驱动执行' }]
    }

    const nextState: WorkbenchState = {
      ...state,
      workItems: [newItem, ...state.workItems]
    }
    setState(nextState)
    setShowNewItemModal(false)
    setTraceItemId(id)
    setTraceInitTab('overview')
    setView('trace')

    if (hasApi()) {
      void window.orcaFlow.state.save(nextState).then(async () => {
        const res = await window.orcaFlow.engine.start(id, curSpace.defaultWorkflowId)
        if (!res.ok) {
          showToast(`工作流启动失败：${res.error || '未知错误'}`, 'warn')
        } else {
          showToast(`已创建 ${id} 并启动真实 Workflow 引擎（${res.run?.workflowName}）`, 'success')
        }
      })
    } else {
      showToast(`已创建 ${id}`, 'success')
    }
  }

  // Open Plugin Config Modal
  const openPluginConfig = (id: string): void => {
    const p = state.plugins.find((x) => x.id === id)
    if (!p) return
    setPluginDraft({ ...p.config })
    setConfigPluginId(id)
  }

  const savePluginConfig = (): void => {
    if (!configPluginId) return
    updateState((prev) => ({
      ...prev,
      plugins: prev.plugins.map((p) =>
        p.id === configPluginId
          ? {
              ...p,
              connected: true,
              config: { ...pluginDraft },
              detail: pluginDraft.endpoint || p.detail
            }
          : p
      )
    }))
    setConfigPluginId(null)
    showToast('插件配置已持久化保存', 'success')
  }

  // Settings & Space Management (M1)
  const refreshStorageSummary = useCallback(async () => {
    if (!hasApi()) return
    const info = await window.orcaFlow.state.storageInfo()
    setStorageSummary(info)
  }, [])

  const handleUpdateAiEngine = (patch: Partial<AiEngineConfig>): void => {
    updateState((prev) => ({
      ...prev,
      aiEngine: { ...prev.aiEngine, ...patch }
    }))
    showToast('AI 执行引擎设置已保存', 'success')
  }

  const handleSaveLlmProvider = (provider: LlmApiProvider): void => {
    updateState((prev) => {
      const exists = prev.llmProviders.some((p) => p.id === provider.id)
      return {
        ...prev,
        llmProviders: exists
          ? prev.llmProviders.map((p) => (p.id === provider.id ? provider : p))
          : [...prev.llmProviders, provider]
      }
    })
    showToast(`已保存 LLM API 配置：${provider.name}`, 'success')
  }

  const handleDeleteLlmProvider = (id: string): void => {
    updateState((prev) => ({
      ...prev,
      llmProviders: prev.llmProviders.filter((p) => p.id !== id)
    }))
    showToast('已删除 LLM API 配置', 'warn')
  }

  const handleDeleteCustomAgent = (id: string): void => {
    const next = state.agentProfiles.filter((a) => a.id !== id)
    updateState((prev) => ({ ...prev, agentProfiles: next }))
    void handleDetectAgents(next)
    showToast('已移除自定义 CLI Agent', 'warn')
  }

  const handleCreateSpace = (space: TeamSpace): void => {
    updateState((prev) => ({
      ...prev,
      spaceId: space.id,
      spaces: { ...prev.spaces, [space.id]: space }
    }))
    showToast(`已创建并切换至团队空间：${space.name}`, 'success')
  }

  const handleUpdateSpace = (spaceId: string, patch: Partial<TeamSpace>): void => {
    updateState((prev) => {
      const target = prev.spaces[spaceId]
      if (!target) return prev
      return {
        ...prev,
        spaces: { ...prev.spaces, [spaceId]: { ...target, ...patch } }
      }
    })
  }

  const handleDeleteSpace = (spaceId: string): void => {
    updateState((prev) => {
      const keys = Object.keys(prev.spaces).filter((k) => k !== spaceId)
      if (keys.length === 0) return prev
      const nextSpaces = { ...prev.spaces }
      delete nextSpaces[spaceId]
      return {
        ...prev,
        spaceId: prev.spaceId === spaceId ? keys[0] : prev.spaceId,
        spaces: nextSpaces
      }
    })
    showToast('已删除团队空间', 'warn')
  }

  const handlePickKbDirForSpace = async (spaceId: string): Promise<void> => {
    if (!hasApi()) return
    const picked = await window.orcaFlow.dialog.pickDirectory()
    if (!picked) return
    handleUpdateSpace(spaceId, { kbPath: picked })
    showToast(`已切换 .kb/ 目录至 ${picked}`, 'success')
  }

  const handleAddLocalRepoToSpace = async (spaceId: string): Promise<void> => {
    if (!hasApi()) return
    const picked = await window.orcaFlow.dialog.pickDirectory()
    if (!picked) return
    const verify = await window.orcaFlow.git.verifyRepo(picked)
    if (!verify.ok) {
      showToast(`所选目录不是有效的 Git 仓库：${verify.error || picked}`, 'warn')
      return
    }
    const repoName = picked.split(/[\\/]/).filter(Boolean).pop() || 'repo'
    updateState((prev) => {
      const sp = prev.spaces[spaceId]
      if (!sp) return prev
      const exists = sp.repos.some((r) => r.name === repoName)
      const newRepo: RepoConfig = {
        name: repoName,
        localPath: picked,
        remoteType: verify.remoteType || 'other',
        remoteUrl: verify.remoteUrl || '',
        defaultBranch: verify.branch || 'main',
        testCommand: '',
        highRisk: false
      }
      return {
        ...prev,
        spaces: {
          ...prev.spaces,
          [spaceId]: {
            ...sp,
            repos: exists ? sp.repos.map((r) => (r.name === repoName ? newRepo : r)) : [...sp.repos, newRepo]
          }
        }
      }
    })
    showToast(`已绑定仓库 ${repoName}（分支 ${verify.branch}）`, 'success')
  }

  const handleUpdateRepoInSpace = (spaceId: string, repoName: string, patch: Partial<RepoConfig>): void => {
    updateState((prev) => {
      const sp = prev.spaces[spaceId]
      if (!sp) return prev
      return {
        ...prev,
        spaces: {
          ...prev.spaces,
          [spaceId]: {
            ...sp,
            repos: sp.repos.map((r) => (r.name === repoName ? { ...r, ...patch } : r))
          }
        }
      }
    })
  }

  const handleRemoveRepoFromSpace = (spaceId: string, repoName: string): void => {
    updateState((prev) => {
      const sp = prev.spaces[spaceId]
      if (!sp) return prev
      return {
        ...prev,
        spaces: {
          ...prev.spaces,
          [spaceId]: {
            ...sp,
            repos: sp.repos.filter((r) => r.name !== repoName)
          }
        }
      }
    })
    showToast(`已从空间移除仓库 ${repoName}`, 'warn')
  }

  const handleResetCleanWorkspace = async (): Promise<void> => {
    if (!hasApi()) return
    const next = await window.orcaFlow.state.resetClean()
    setState(next)
    setSelectedApprovalId(null)
    setSelectedReleaseId('')
    void refreshStorageSummary()
    showToast('已切换为干净正式工作区（已保留你的 AI 引擎与 API 配置）', 'success')
  }

  const handleLoadDemoWorkspace = async (): Promise<void> => {
    if (!hasApi()) return
    const next = await window.orcaFlow.state.loadDemo()
    setState(next)
    setSelectedApprovalId(next.approvals[0]?.id || null)
    setSelectedReleaseId(next.releasePlans[0]?.id || '')
    void refreshStorageSummary()
    showToast('已导入示例演示数据（可随时在设置中清空）', 'info')
  }

  const navItems: Array<{ k: Exclude<MainView, 'trace'>; label: string; badge?: number; badgeCls?: string }> = [
    {
      k: 'autopilot',
      label: 'AI 自治中控台',
      badge: state.autopilotRuns.filter((r) => r.status === 'running').length || undefined,
      badgeCls: 'tint-primary'
    },
    {
      k: 'inbox',
      label: '待我处理',
      badge: state.approvals.length || undefined,
      badgeCls: 'tint-error'
    },
    { k: 'board', label: '全景看板' },
    {
      k: 'release',
      label: '预上线与发布',
      badge: state.workItems.filter((w) => w.env === 'ready_prod').length || undefined,
      badgeCls: 'tint-warning'
    },
    { k: 'studio', label: '流程与策略' },
    { k: 'plugins', label: '集成与插件' },
    { k: 'settings', label: '系统设置' }
  ]

  const prodLockPlan = state.releasePlans.find((p) => p.id === prodLockPlanId)
  const editingPlugin = state.plugins.find((p) => p.id === configPluginId)

  if (!loaded) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--background)] text-[var(--muted-foreground)] text-sm">
        正在加载 OrcaFlow 本地工作台与 .kb/ 知识库...
      </div>
    )
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      {/* Top Bar */}
      <header className="h-12 shrink-0 border-b border-[var(--border)] bg-[var(--card)] px-4 flex items-center justify-between gap-3 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 font-semibold text-sm tracking-tight shrink-0">
            <span className="w-6 h-6 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] flex items-center justify-center text-xs font-bold">
              OF
            </span>
            <span>OrcaFlow</span>
          </div>

          <select
            value={state.spaceId}
            onChange={(e) => {
              const sid = e.target.value
              updateState((prev) => ({ ...prev, spaceId: sid }))
              showToast(`已切换团队空间：${state.spaces[sid]?.name}`, 'info')
            }}
            className="bg-[var(--background)] border border-[var(--border)] rounded-md px-2.5 py-1 text-xs text-[var(--foreground)] cursor-pointer focus:outline-none focus:border-[var(--primary)]"
          >
            {Object.values(state.spaces).map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name}
              </option>
            ))}
          </select>

          <div className="hidden md:flex items-center gap-1 bg-[var(--background)] p-0.5 rounded-lg border border-[var(--border)] text-xs">
            {(['L1', 'L2', 'L3'] as const).map((lv) => (
              <button
                key={lv}
                onClick={() => requestPreset(lv)}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                  state.activePreset === lv
                    ? lv === 'L3'
                      ? 'bg-[var(--error)] text-white font-semibold'
                      : 'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                }`}
              >
                {lv === 'L1' ? 'L1 人工把关' : lv === 'L2' ? 'L2 智能门控' : 'L3 AI 全自动'}
              </button>
            ))}
            {state.activePreset === 'CUSTOM' && (
              <span className="px-2 py-1 text-[var(--warning)] font-medium">自定义</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {guiLease.holderItemId && (
            <button
              onClick={() => {
                if (hasApi()) void window.orcaFlow.engine.releaseGuiLease()
                showToast('已强制收回桌面 GUI 操控锁', 'warn')
              }}
              className="px-2.5 py-1.5 rounded-md border tint-error font-semibold cursor-pointer"
              title="当前有 Agent 持有桌面 GUI 互斥锁，点击立即强制收回"
            >
              🖱 桌面锁: {guiLease.holderItemId}（点此收回）
            </button>
          )}
          <button
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            className="px-2.5 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
            title="切换深色 / 浅色主题"
          >
            {theme === 'dark' ? '☀ 浅色' : '🌙 深色'}
          </button>
          <button
            onClick={handleManualScan}
            className="px-2.5 py-1.5 rounded-md border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
          >
            ↻ 同步{curSpace.syncSource}
          </button>
          <button
            onClick={openNewItemModal}
            className="px-3 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer hover:opacity-90"
          >
            + 新建
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar */}
        <aside className="w-52 shrink-0 overflow-y-auto border-r border-[var(--border)] bg-[var(--sidebar)] flex flex-col justify-between p-3 select-none">
          <nav className="space-y-1 text-xs">
            {navItems.map((item) => {
              const active = view === item.k || (view === 'trace' && prevView === item.k)
              return (
                <button
                  key={item.k}
                  onClick={() => {
                    if (item.k === 'plugins') setPluginInitCat('all')
                    setView(item.k)
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg cursor-pointer transition ${
                    active
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold'
                      : 'text-[var(--foreground)] hover:bg-[var(--card)]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        active ? 'bg-white/20 text-white' : `border ${item.badgeCls}`
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Bottom .kb/ Card with 1-click Plugin Switch */}
          <div className="space-y-2">
            <div className="p-3 rounded-xl bg-[var(--card)] border border-[var(--card-border)] space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">知识库 .kb/</span>
                <button
                  onClick={() => openPluginsWithCategory('知识库同步')}
                  title="切换或配置知识库同步插件"
                  className="px-1.5 py-0.5 rounded border border-[var(--border)] hover:border-[var(--primary)] text-[11px] cursor-pointer"
                >
                  ⚙ 插件
                </button>
              </div>
              <div className="text-[11px] text-[var(--muted-foreground)] truncate" title={state.activeKbProvider}>
                同步：{state.activeKbProvider}
              </div>
              <button
                onClick={() => openKbDrawer()}
                className="w-full py-1.5 rounded-md border tint-primary font-medium cursor-pointer"
              >
                浏览本地 .kb/ 文件 →
              </button>
            </div>
            <button
              onClick={() => setView('settings')}
              className="w-full text-[11px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] px-1 flex justify-between cursor-pointer"
              title="点击配置 AI 执行引擎（API / 本地 CLI）"
            >
              <span>AI 引擎</span>
              <span className="mono text-[var(--primary)]">
                {state.aiEngine.defaultMode === 'api' ? 'LLM API' : 'CLI Agent'} ·{' '}
                {detectedAgents.filter((a) => a.runnable ?? a.installed).length}/{state.agentProfiles.length}
              </span>
            </button>
            <WorkbenchTools state={state} openTrace={openTrace} showToast={showToast} />
          </div>
        </aside>

        {/* Active View Content */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {!state.isDemoData && curSpace.repos.length === 0 && view !== 'settings' && (
            <div className="px-6 py-2.5 border-b border-[var(--border)] tint-primary flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              <span>
                当前为干净正式工作区（尚未绑定本地 Git 仓库）。请先前往「系统设置」配置 AI 执行引擎（API / 本地 CLI）并绑定阿里云效 Codeup 或自建 GitLab 目录。
              </span>
              <div className="flex items-center gap-2 shrink-0 select-none">
                <button
                  onClick={() => setView('settings')}
                  className="px-3 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
                >
                  前往设置 →
                </button>
                <button
                  onClick={() => void handleLoadDemoWorkspace()}
                  className="px-2.5 py-1 rounded border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] cursor-pointer"
                >
                  导入示例数据
                </button>
              </div>
            </div>
          )}
          {view === 'autopilot' && (
            <AutopilotView
              state={state}
              simRunning={simRunning}
              onStartSim={handleStartSim}
              onOpenPolicy={() => {
                setStudioTab('policy')
                setView('studio')
              }}
              onOpenInbox={() => setView('inbox')}
              onOpenTrace={(id) => openTrace(id)}
              onJumpToApproval={jumpToApproval}
              onEmergencyBrake={handleEmergencyBrake}
              onRevertRun={handleRevertRun}
              onToggleScanner={(enabled) =>
                updateState((prev) => ({ ...prev, scanner: { ...prev.scanner, enabled } }))
              }
              onManualScan={handleManualScan}
              onForceClaim={handleForceClaim}
            />
          )}

          {view === 'inbox' && (
            <InboxView
              state={state}
              selectedApprovalId={selectedApprovalId}
              onSelectApproval={setSelectedApprovalId}
              onApprove={(id, act, comment, atts) => void handleApprove(id, act, comment, atts)}
              onUpdateDoc={(itemId, field, value) =>
                setState((prev) => ({
                  ...prev,
                  workItems: prev.workItems.map((w) => (w.id === itemId ? { ...w, [field]: value } : w))
                }))
              }
              onSetKbResolution={(appId, mode) =>
                updateState((prev) => ({
                  ...prev,
                  approvals: prev.approvals.map((a) =>
                    a.id === appId && a.kbConflict
                      ? { ...a, kbConflict: { ...a.kbConflict, resolution: mode } }
                      : a
                  )
                }))
              }
              onAddInlineComment={(repo, line, text) =>
                updateState((prev) => ({
                  ...prev,
                  inlineComments: [...prev.inlineComments, { id: `CMT-${Date.now()}`, repo, line, text }]
                }))
              }
              onDeleteInlineComment={(id) =>
                updateState((prev) => ({
                  ...prev,
                  inlineComments: prev.inlineComments.filter((c) => c.id !== id)
                }))
              }
              onRefreshWorktreeDiff={(itemId, subIdx) => void handleRefreshWorktreeDiff(itemId, subIdx)}
              onOpenTrace={openTrace}
              onOpenKbFile={openKbDrawer}
              onGoAutopilot={() => setView('autopilot')}
            />
          )}

          {view === 'board' && (
            <BoardView
              state={state}
              onOpenTrace={(id) => openTrace(id)}
              onJumpToApproval={jumpToApproval}
            />
          )}

          {view === 'trace' && (
            <TraceView
              state={state}
              itemId={traceItemId}
              initialTab={traceInitTab}
              backLabel={prevView === 'inbox' ? '待我处理' : prevView === 'autopilot' ? 'AI 自治中控台' : '全景看板'}
              detectedAgents={detectedAgents}
              agentLogs={agentLogs}
              engineLogs={engineLogs}
              activeRunIds={activeRunIds}
              onBack={() => setView(prevView)}
              onJumpToApproval={jumpToApproval}
              onStartWorkflow={(id) => {
                if (!hasApi()) return
                void window.orcaFlow.engine.start(id).then((r) => {
                  if (!r.ok) showToast(`启动失败：${r.error}`, 'warn')
                  else showToast(`已启动工作流：${r.run?.workflowName}`, 'success')
                })
              }}
              onRetryWorkflow={(id) => {
                if (!hasApi()) return
                void window.orcaFlow.engine.retry(id).then((r) => {
                  if (!r.ok) showToast(`重试失败：${r.error}`, 'warn')
                  else showToast('已重新调度当前工作流节点', 'info')
                })
              }}
              onPauseWorkflow={(id) => {
                if (!hasApi()) return
                void window.orcaFlow.engine.pause(id)
                showToast('已暂停工作流执行', 'warn')
              }}
              onCreateWorktree={(id, idx) => void handleCreateWorktree(id, idx)}
              onRunCliAgent={(id, idx, profileId, prompt) => void handleRunCliAgent(id, idx, profileId, prompt)}
              onStopCliAgent={(rid) => void handleStopCliAgent(rid)}
              onExecShell={(id, idx, cmd) => void handleExecShell(id, idx, cmd)}
              onSimulateCodeBug={handleSimulateCodeBug}
              onSimulateReqMismatch={handleSimulateReqMismatch}
            />
          )}

          {view === 'release' && (
            <ReleaseView
              state={state}
              selectedReleaseId={selectedReleaseId}
              lastDeployResult={lastDeployResult}
              onSelectRelease={setSelectedReleaseId}
              onTogglePoolSelect={(id) =>
                updateState((prev) => ({
                  ...prev,
                  selectedPoolIds: prev.selectedPoolIds.includes(id)
                    ? prev.selectedPoolIds.filter((x) => x !== id)
                    : [...prev.selectedPoolIds, id]
                }))
              }
              onTogglePoolSelectAll={(checked) =>
                updateState((prev) => ({
                  ...prev,
                  selectedPoolIds: checked
                    ? prev.workItems.filter((w) => w.env === 'ready_prod').map((w) => w.id)
                    : []
                }))
              }
              onCreateRelease={handleCreateRelease}
              onRequestExecuteRelease={(planId) => {
                setProdLockPlanId(planId)
                setProdLockInput('')
              }}
              onOpenDeployPlugins={() => openPluginsWithCategory('发布适配器')}
              onSyncPlanDoc={(planId) => void handleSyncPlanDoc(planId)}
            />
          )}

          {view === 'studio' && (
            <StudioView
              key={studioTab}
              state={state}
              initialTab={studioTab}
              selectedWorkflowKey={selectedWorkflowKey}
              onSelectWorkflow={setSelectedWorkflowKey}
              onOpenNewTemplate={() => setShowNewTemplateModal(true)}
              onUpdateNode={(idx, patch) =>
                mutateCurrentWorkflow((nodes) =>
                  nodes.map((n, i) => (i === idx ? { ...n, ...patch } : n))
                )
              }
              onInsertNode={(idx) => {
                const newNode: WorkflowNode = {
                  id: `stage_${Date.now().toString().slice(-3)}`,
                  name: '新自定义节点',
                  type: 'agent',
                  policyKey: '',
                  executor: 'cli_agent (claude-code)',
                  adapter: '-',
                  approvalMode: 'inherit',
                  hasLoop: false,
                  desc: '双击或右侧编辑此节点说明'
                }
                mutateCurrentWorkflow((nodes) => {
                  const copy = [...nodes]
                  copy.splice(idx + 1, 0, newNode)
                  return copy
                })
                showToast('已插入新流程节点', 'success')
              }}
              onMoveNode={(idx, dir) =>
                mutateCurrentWorkflow((nodes) => {
                  const next = idx + dir
                  if (next < 0 || next >= nodes.length) return nodes
                  const copy = [...nodes]
                  const [moved] = copy.splice(idx, 1)
                  copy.splice(next, 0, moved)
                  return copy
                })
              }
              onDeleteNode={handleDeleteNode}
              onSaveWorkflowToDisk={() => void handleSaveWorkflowToDisk()}
              onApplyYaml={handleApplyYaml}
              onLoadYaml={handleLoadYaml}
              onRequestPreset={requestPreset}
              onCycleMatrixCell={cycleMatrixCell}
              onUpdateGuardrails={updateGuardrails}
              onOpenPlugins={() => openPluginsWithCategory('all')}
            />
          )}

          {view === 'plugins' && (
            <PluginsView
              key={pluginInitCat}
              state={state}
              initialCategory={pluginInitCat}
              detectedAgents={detectedAgents}
              detectingAgents={detectingAgents}
              onDetectAgents={() => void handleDetectAgents()}
              onAddCustomAgent={handleAddCustomAgent}
              onBindRepoPath={(repoName) => void handleBindRepoPath(repoName)}
              onTogglePlugin={(id) =>
                updateState((prev) => ({
                  ...prev,
                  plugins: prev.plugins.map((p) => (p.id === id ? { ...p, connected: !p.connected } : p))
                }))
              }
              onActivateKbProvider={(id) => {
                const target = state.plugins.find((p) => p.id === id)
                if (!target) return
                updateState((prev) => ({
                  ...prev,
                  activeKbProvider: target.name,
                  plugins: prev.plugins.map((p) => (p.id === id ? { ...p, connected: true } : p))
                }))
                showToast(`已切换当前知识库同步插件为：${target.name}`, 'success')
              }}
              onOpenPluginConfig={openPluginConfig}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              state={state}
              detectedAgents={detectedAgents}
              detectingAgents={detectingAgents}
              storageSummary={storageSummary}
              onRefreshStorage={() => void refreshStorageSummary()}
              onOpenLocalDir={(dirPath) => {
                if (hasApi()) void window.orcaFlow.shell.openPath(dirPath)
              }}
              onUpdateAiEngine={handleUpdateAiEngine}
              onSaveLlmProvider={handleSaveLlmProvider}
              onDeleteLlmProvider={handleDeleteLlmProvider}
              onTestLlmProvider={async (provider) => {
                if (!hasApi()) {
                  return { ok: false, content: '', latencyMs: 0, error: '需在 Electron 桌面端内测试 API 连通性' }
                }
                return window.orcaFlow.llm.testConnection(provider)
              }}
              onDetectAgents={() => void handleDetectAgents()}
              onSmokeTestAgent={async (profile) => {
                if (!hasApi()) {
                  return { ok: false, error: '需在 Electron 桌面端内运行探测' }
                }
                return window.orcaFlow.agents.smokeTest(profile)
              }}
              onLiveTestAgent={async (profile) => {
                if (!hasApi()) {
                  return {
                    ok: false,
                    latencyMs: 0,
                    exitCode: -1,
                    output: '',
                    error: '需在 Electron 桌面端内运行真实对话试跑'
                  }
                }
                const cwd = curSpace.repos.find((r) => r.localPath)?.localPath || curSpace.kbPath
                return window.orcaFlow.agents.liveTest(profile, cwd)
              }}
              onAddCustomAgent={handleAddCustomAgent}
              onUpdateCliAgent={(profile) => {
                const next = state.agentProfiles.map((p) => (p.id === profile.id ? profile : p))
                updateState((prev) => ({ ...prev, agentProfiles: next }))
                void handleDetectAgents(next)
                showToast(`已更新 CLI Agent 配置：${profile.name}`, 'success')
              }}
              onPickExecutable={async () => {
                if (!hasApi()) return null
                return window.orcaFlow.dialog.pickExecutable()
              }}
              onDeleteCustomAgent={handleDeleteCustomAgent}
              onCreateSpace={handleCreateSpace}
              onUpdateSpace={handleUpdateSpace}
              onDeleteSpace={handleDeleteSpace}
              onPickKbDirForSpace={(sid) => void handlePickKbDirForSpace(sid)}
              onAddLocalRepoToSpace={(sid) => void handleAddLocalRepoToSpace(sid)}
              onUpdateRepoInSpace={handleUpdateRepoInSpace}
              onRemoveRepoFromSpace={handleRemoveRepoFromSpace}
              onResetCleanWorkspace={() => void handleResetCleanWorkspace()}
              onLoadDemoWorkspace={() => void handleLoadDemoWorkspace()}
            />
          )}
        </main>
      </div>

      {/* Real .kb/ Disk Browser Drawer */}
      {kbDrawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 flex justify-end"
          onClick={() => setKbDrawerOpen(false)}
        >
          <div
            className="w-full max-w-3xl h-full bg-[var(--card)] border-l border-[var(--border)] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-sm">本地知识库浏览器（真实磁盘 .kb/）</div>
                <div className="mono text-[var(--muted-foreground)] truncate mt-0.5">{kbSpace.kbPath}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0 select-none">
                <button
                  onClick={() => {
                    if (hasApi()) void window.orcaFlow.shell.openPath(kbSpace.kbPath)
                  }}
                  className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                >
                  打开本地目录
                </button>
                <button
                  onClick={() => {
                    setKbDrawerOpen(false)
                    openPluginsWithCategory('知识库同步')
                  }}
                  className="px-2.5 py-1 rounded border tint-primary cursor-pointer"
                >
                  切换知识库插件
                </button>
                <button
                  onClick={() => setKbDrawerOpen(false)}
                  className="px-2 py-1 rounded border border-[var(--border)] cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-12">
              <div className="col-span-4 border-r border-[var(--border)] bg-[var(--background)] overflow-y-auto p-3 space-y-1 text-xs">
                {kbFiles.map((f) => {
                  const hasHist = Boolean(historyFor(f))
                  return (
                    <button
                      key={f}
                      onClick={() => void selectKbFile(f)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg mono cursor-pointer flex items-center justify-between gap-1 ${
                        kbSelectedFile === f
                          ? 'tint-primary border font-semibold'
                          : 'hover:bg-[var(--card)] text-[var(--foreground)]'
                      }`}
                    >
                      <span className="truncate">{f}</span>
                      {hasHist && <span className="text-[10px] text-[var(--success)] shrink-0">已同步</span>}
                    </button>
                  )
                })}
              </div>

              <div className="col-span-8 flex flex-col min-h-0 p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="mono font-semibold">{kbSelectedFile || '未选择文件'}</span>
                  <div className="flex items-center gap-2 select-none">
                    {kbSelectedFile && snapshot && !kbEditing && (
                      <button
                        onClick={() => void rollbackKbFile(kbSelectedFile)}
                        className="px-2.5 py-1 rounded border tint-warning font-medium cursor-pointer"
                      >
                        ↩ 一键回滚至 v{snapshot.version - 1}
                      </button>
                    )}
                    {kbEditing ? (
                      <button
                        onClick={() => void saveKbFileManual()}
                        className="px-3 py-1 rounded bg-[var(--primary)] text-[var(--primary-foreground)] font-medium cursor-pointer"
                      >
                        保存至磁盘
                      </button>
                    ) : (
                      <button
                        onClick={() => setKbEditing(true)}
                        className="px-2.5 py-1 rounded border border-[var(--border)] hover:border-[var(--primary)] cursor-pointer"
                      >
                        编辑文档
                      </button>
                    )}
                  </div>
                </div>
                {kbSelectedFile.endsWith('/00-intake.md') && (
                  <IntakeTools key={kbSelectedFile} text={kbFileContent} onAppend={text => {
                    setKbEditing(true)
                    setKbFileContent(prev => [prev, text].filter(Boolean).join('\n\n'))
                  }} />
                )}
                {kbSelectedFile && snapshot && (
                  <div className="p-2.5 rounded-lg border tint-success">
                    最近由 <b>{snapshot.updatedBy}</b> 于 {snapshot.time} 更新本地文件。
                  </div>
                )}
                <textarea
                  value={kbFileContent}
                  readOnly={!kbEditing}
                  onChange={(e) => setKbFileContent(e.target.value)}
                  className="flex-1 w-full bg-[var(--background)] border border-[var(--border)] rounded-lg p-3 mono text-xs leading-relaxed text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)] resize-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Work Item Modal (Multi-Repo) */}
      {showNewItemModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setShowNewItemModal(false)}
        >
          <div
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl bg-[var(--card)] border border-[var(--border)] p-5 space-y-4 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center">
              <span className="font-semibold text-sm">新建研发工作项（支持多仓库联调）</span>
              <button onClick={() => setShowNewItemModal(false)} className="cursor-pointer">
                ✕
              </button>
            </div>
            <div className="space-y-3">
              <div className="flex gap-2 select-none">
                {(['task', 'prod_defect', 'ticket'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setNewItemType(t)}
                    className={`px-3 py-1.5 rounded-md border cursor-pointer ${
                      newItemType === t ? 'tint-primary font-semibold' : 'border-[var(--border)]'
                    }`}
                  >
                    {t === 'task' ? '研发任务' : t === 'prod_defect' ? '线上缺陷' : '客服工单'}
                  </button>
                ))}
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">标题</label>
                <input
                  value={newItemTitle}
                  onChange={(e) => setNewItemTitle(e.target.value)}
                  placeholder="例如：支持企业客户多币种结算对账单导出"
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                />
              </div>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void extractDroppedImages(e).then((added) => {
                    if (added.length > 0) setNewItemImages((prev) => [...prev, ...added])
                  })
                }}
              >
                <div className="flex items-center justify-between">
                  <label className="text-[var(--muted-foreground)]">背景与验收要求（支持 Ctrl+V 粘贴多张截图或拖入图片）</label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!hasApi()) return
                      const picked = await window.orcaFlow.attachments.pickImages()
                      if (picked.length > 0) setNewItemImages((prev) => [...prev, ...picked])
                    }}
                    className="text-[11px] text-[var(--primary)] hover:underline cursor-pointer select-none"
                  >
                    + 选择多张图片
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={newItemDesc}
                  onChange={(e) => setNewItemDesc(e.target.value)}
                  onPaste={(e) => {
                    void extractPastedImages(e).then((added) => {
                      if (added.length > 0) setNewItemImages((prev) => [...prev, ...added])
                    })
                  }}
                  placeholder="补充业务规则、腾讯文档链接、边界条件，可直接 Ctrl+V 连续粘贴多张需求/Bug 截图..."
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 text-[var(--foreground)] focus:outline-none focus:border-[var(--primary)]"
                />
                <IntakeTools text={newItemDesc} title={newItemTitle} onAppend={text =>
                  setNewItemDesc(prev => [prev, text].filter(Boolean).join('\n\n'))
                } />
                {newItemImages.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="text-[11px] text-[var(--muted-foreground)]">
                      已附 <b className="text-[var(--primary)]">{newItemImages.length}</b> 张图片：
                    </div>
                    <AttachmentStrip
                      images={newItemImages}
                      onOpen={(fp) => {
                        if (hasApi()) void window.orcaFlow.shell.openPath(fp)
                      }}
                      onRemove={(id) => setNewItemImages((prev) => prev.filter((x) => x.id !== id))}
                    />
                  </div>
                )}
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">初选仓库（可多选，方案确认时确定最终清单）</label>
                <p className="text-xs text-[var(--muted-foreground)]">分析时会将本空间所有绑定仓库的目录、关键配置摘要、近期提交和知识库基线交给所选模型。</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {curSpace.repos.map((r) => {
                    const checked = newItemRepos.includes(r.name)
                    return (
                      <label
                        key={r.name}
                        className={`px-2.5 py-1.5 rounded-md border cursor-pointer flex items-center gap-1.5 ${
                          checked ? 'tint-primary font-medium' : 'border-[var(--border)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setNewItemRepos((prev) =>
                              e.target.checked ? [...prev, r.name] : prev.filter((x) => x !== r.name)
                            )
                          }
                          className="accent-[var(--primary)]"
                        />
                        <span className="mono">{r.name}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border)] select-none">
              <button
                onClick={() => setShowNewItemModal(false)}
                className="px-3.5 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleCreateWorkItem}
                className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
              >
                创建并启动 AI 分析 →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* L3 Confirmation Modal */}
      {showL3Modal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setShowL3Modal(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[var(--card)] border border-[var(--error)] p-5 space-y-4 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-sm text-[var(--error)]">⚠ 确认切换至 L3 AI 全自动巡检自治模式？</div>
            <p className="text-[var(--muted-foreground)] leading-relaxed">
              开启后，低风险缺陷、工单与标准研发任务将自动完成认领、方案拆解、Worktree 编码、编审分离代码审查与测试环境验证。
              <br />
              以下硬红线仍默认保持强制拦截：<b>生产发布安全锁</b>、<b>核心支付/DDL 高危路径</b>、<b>.kb/ 知识库规则冲突</b>与<b>重试熔断</b>。
            </p>
            <div className="flex justify-end gap-2 pt-2 select-none">
              <button
                onClick={() => setShowL3Modal(false)}
                className="px-3.5 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                保持当前模式
              </button>
              <button
                onClick={() => {
                  setShowL3Modal(false)
                  applyPreset('L3')
                }}
                className="px-4 py-1.5 rounded-md bg-[var(--error)] text-white font-semibold cursor-pointer"
              >
                确认开启 L3 自治
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Production Safety-Lock Modal */}
      {prodLockPlan && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setProdLockPlanId(null)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[var(--card)] border border-[var(--error)] p-5 space-y-4 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-sm text-[var(--error)]">🔒 生产发布安全锁二次确认</div>
            <div className="p-3 rounded-lg bg-[var(--background)] border border-[var(--border)] space-y-1">
              <div>
                计划名称：<b>{prodLockPlan.name}</b>
              </div>
              <div>
                发布适配器：<b>{prodLockPlan.adapter}</b>
              </div>
              <div>
                包含工作项：<span className="mono">{prodLockPlan.itemIds.join(', ')}</span>
              </div>
              <div>
                目标 Git Tag：<span className="mono font-bold text-[var(--primary)]">{prodLockPlan.tag}</span>
              </div>
            </div>
            <div>
              <label className="text-[var(--muted-foreground)]">
                请输入目标 Tag <b className="mono text-[var(--foreground)]">{prodLockPlan.tag}</b> 以解锁生产发布：
              </label>
              <input
                value={prodLockInput}
                onChange={(e) => setProdLockInput(e.target.value)}
                placeholder={prodLockPlan.tag}
                className="w-full mt-1.5 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-2 mono text-[var(--foreground)] focus:outline-none focus:border-[var(--error)]"
              />
            </div>
            <div className="flex justify-end gap-2 select-none">
              <button
                onClick={() => setProdLockPlanId(null)}
                className="px-3.5 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                取消
              </button>
              <button
                disabled={prodLockInput.trim() !== prodLockPlan.tag}
                onClick={() => void confirmExecuteProductionRelease()}
                className="px-4 py-1.5 rounded-md bg-[var(--error)] text-white font-semibold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                解锁并执行生产发布
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Workflow Template Modal */}
      {showNewTemplateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setShowNewTemplateModal(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[var(--card)] border border-[var(--border)] p-5 space-y-4 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-sm">新建团队自定义工作流模板</div>
            <div className="space-y-3">
              <div>
                <label className="text-[var(--muted-foreground)]">模板名称</label>
                <input
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  placeholder="例如：移动端发版极速流"
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 text-[var(--foreground)]"
                />
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">落盘 YAML 相对路径（位于 .kb/）</label>
                <input
                  value={newTplFile}
                  onChange={(e) => setNewTplFile(e.target.value)}
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 mono text-[var(--foreground)]"
                />
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">基于模板克隆</label>
                <select
                  value={newTplBase}
                  onChange={(e) => setNewTplBase(e.target.value)}
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 text-[var(--foreground)]"
                >
                  {Object.entries(state.workflows).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 select-none">
              <button
                onClick={() => setShowNewTemplateModal(false)}
                className="px-3 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={handleCreateNewTemplate}
                className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
              >
                创建模板
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Plugin Config Modal */}
      {editingPlugin && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          onClick={() => setConfigPluginId(null)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[var(--card)] border border-[var(--border)] p-5 space-y-4 text-xs shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-semibold text-sm">配置插件：{editingPlugin.name}</div>
            <div className="space-y-3">
              <div>
                <label className="text-[var(--muted-foreground)]">
                  {editingPlugin.id === 'shell' ? '发布 Shell 命令模板' : '接口 Endpoint / Webhook URL'}
                </label>
                <input
                  value={pluginDraft.endpoint}
                  onChange={(e) => setPluginDraft((d) => ({ ...d, endpoint: e.target.value }))}
                  placeholder={editingPlugin.id === 'shell' ? 'echo "Deploying {tag}"' : 'https://...'}
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 mono text-[var(--foreground)]"
                />
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">Access Token / Bearer 凭证（可选）</label>
                <input
                  type="password"
                  value={pluginDraft.token}
                  onChange={(e) => setPluginDraft((d) => ({ ...d, token: e.target.value }))}
                  placeholder="保留本地加密存储"
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 mono text-[var(--foreground)]"
                />
              </div>
              <div>
                <label className="text-[var(--muted-foreground)]">附加参数 / 空间 ID</label>
                <input
                  value={pluginDraft.extra}
                  onChange={(e) => setPluginDraft((d) => ({ ...d, extra: e.target.value }))}
                  className="w-full mt-1 bg-[var(--background)] border border-[var(--border)] rounded-md px-3 py-1.5 text-[var(--foreground)]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 select-none">
              <button
                onClick={() => setConfigPluginId(null)}
                className="px-3 py-1.5 rounded-md border border-[var(--border)] cursor-pointer"
              >
                取消
              </button>
              <button
                onClick={savePluginConfig}
                className="px-4 py-1.5 rounded-md bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer"
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md px-4 py-2.5 rounded-xl border bg-[var(--card)] shadow-xl flex items-center gap-3 text-xs">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              toast.tone === 'success'
                ? 'bg-[var(--success)]'
                : toast.tone === 'warn'
                  ? 'bg-[var(--warning)]'
                  : 'bg-[var(--primary)]'
            }`}
          />
          <span className="leading-snug">{toast.message}</span>
          {toast.undoLabel && toast.onUndo && (
            <button
              onClick={toast.onUndo}
              className="px-2 py-0.5 rounded border tint-primary font-semibold cursor-pointer shrink-0"
            >
              {toast.undoLabel}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default App
