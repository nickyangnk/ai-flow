import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentDetectionResult,
  AgentExitEvent,
  AgentOutputEvent,
  AttachmentImage,
  PluginConfigItem,
  SourceAction,
  VerificationInput,
  CliAgentProfile,
  ReleasePreview,
  DesktopGuiLeaseStatus,
  DiffFile,
  EngineRunLogEvent,
  FeedbackInput,
  FeedbackReport,
  FeedbackSettings,
  FeedbackSync,
  ReleaseCheck,
  GuardrailsConfig,
  LlmApiProvider,
  PtyDataEvent,
  PtyExitEvent,
  PtySessionInfo,
  PtyStatusEvent,
  RepoRemoteType,
  StorageSummary,
  WorkbenchState,
  WorkflowDefinition,
  WorkflowNode,
  WorkflowRunRecord
} from '../shared/types'

const orcaFlowApi = {
  integrations: {
    check: (id: string, config: PluginConfigItem['config']): Promise<string> => ipcRenderer.invoke('plugins:check', id, config),
    scan: (): Promise<string> => ipcRenderer.invoke('plugins:scan'),
    sync: (id: string): Promise<string> => ipcRenderer.invoke('plugins:sync', id),
    action: (id: string, action: SourceAction): Promise<string> => ipcRenderer.invoke('plugins:action', id, action)
  },
  markdown: {
    paste: (): Promise<string> => ipcRenderer.invoke('markdown:paste'),
    importFile: (): Promise<string | null> => ipcRenderer.invoke('markdown:import'),
    exportFile: (content: string, release = false): Promise<boolean> => ipcRenderer.invoke('markdown:export', content, release)
  },
  feedback: {
    submit: (input: FeedbackInput): Promise<{ id: string; warning?: string }> => ipcRenderer.invoke('feedback:submit', input),
    history: (): Promise<Array<FeedbackReport & { delivered: boolean }>> => ipcRenderer.invoke('feedback:history'),
    resend: (id: string): Promise<void> => ipcRenderer.invoke('feedback:resend', id),
    configure: (config: FeedbackSettings): Promise<void> => ipcRenderer.invoke('feedback:configure', config),
    sync: (): Promise<FeedbackSync> => ipcRenderer.invoke('feedback:sync'),
    onSynced: (cb: (result: FeedbackSync) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, result: FeedbackSync) => cb(result)
      ipcRenderer.on('feedback:synced', listener)
      return () => { ipcRenderer.removeListener('feedback:synced', listener) }
    }
  },
  workbench: {
    version: (): Promise<string> => ipcRenderer.invoke('workbench:version'),
    checkUpdate: (): Promise<ReleaseCheck> => ipcRenderer.invoke('workbench:update'),
    openReleases: (): Promise<void> => ipcRenderer.invoke('workbench:releases')
  },
  engine: {
    saveReviewDoc: (approvalId: string, field: 'reqDoc' | 'solDoc', content: string): Promise<void> =>
      ipcRenderer.invoke('engine:saveReviewDoc', approvalId, field, content),
    start: (
      workItemId: string,
      workflowKey?: string
    ): Promise<{ ok: boolean; run?: WorkflowRunRecord; error?: string }> =>
      ipcRenderer.invoke('engine:start', workItemId, workflowKey),
    resumeGate: (params: {
      workItemId: string
      action: 'approve' | 'reject'
      comment: string
      attachments?: AttachmentImage[]
    }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('engine:resumeGate', params),
    retry: (workItemId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('engine:retry', workItemId),
    pause: (workItemId: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('engine:pause', workItemId),
    verify: (input: VerificationInput): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('engine:verify', input),
    withdraw: (workItemId: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('engine:withdraw', workItemId),
    guiLeaseStatus: (): Promise<DesktopGuiLeaseStatus> => ipcRenderer.invoke('engine:guiLeaseStatus'),
    releaseGuiLease: (runId?: string): Promise<DesktopGuiLeaseStatus> =>
      ipcRenderer.invoke('engine:releaseGuiLease', runId),
    onStateChanged: (cb: (state: WorkbenchState) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, st: WorkbenchState): void => cb(st)
      ipcRenderer.on('engine:stateChanged', listener)
      return () => ipcRenderer.removeListener('engine:stateChanged', listener)
    },
    onRunLog: (cb: (evt: EngineRunLogEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: EngineRunLogEvent): void => cb(evt)
      ipcRenderer.on('engine:runLog', listener)
      return () => ipcRenderer.removeListener('engine:runLog', listener)
    },
    onGuiLeaseChanged: (cb: (status: DesktopGuiLeaseStatus) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, st: DesktopGuiLeaseStatus): void => cb(st)
      ipcRenderer.on('engine:guiLeaseChanged', listener)
      return () => ipcRenderer.removeListener('engine:guiLeaseChanged', listener)
    }
  },
  state: {
    load: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:load'),
    save: (next: WorkbenchState): Promise<WorkbenchState> => ipcRenderer.invoke('state:save', next),
    reset: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:reset'),
    resetClean: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:resetClean'),
    loadDemo: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:loadDemo'),
    storageInfo: (): Promise<StorageSummary> => ipcRenderer.invoke('state:storageInfo')
  },
  dialog: {
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickDirectory'),
    pickExecutable: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickExecutable'),
    pickImage: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickImage')
  },
  attachments: {
    saveClipboardImage: (): Promise<{ ok: boolean; item?: AttachmentImage }> =>
      ipcRenderer.invoke('attachments:saveClipboardImage'),
    saveImageBytes: (
      ext: string,
      base64Data: string,
      originalName?: string
    ): Promise<{ ok: boolean; item?: AttachmentImage; error?: string }> =>
      ipcRenderer.invoke('attachments:saveImageBytes', ext, base64Data, originalName),
    pickImages: (): Promise<AttachmentImage[]> => ipcRenderer.invoke('attachments:pickImages')
  },
  shell: {
    openPath: (targetPath: string): Promise<string> => ipcRenderer.invoke('shell:openPath', targetPath)
  },
  llm: {
    testConnection: (
      provider: LlmApiProvider
    ): Promise<{ ok: boolean; content: string; latencyMs: number; error?: string }> =>
      ipcRenderer.invoke('llm:testConnection', provider)
  },
  agents: {
    detect: (profiles: CliAgentProfile[]): Promise<AgentDetectionResult[]> =>
      ipcRenderer.invoke('agents:detect', profiles),
    smokeTest: (
      profile: CliAgentProfile
    ): Promise<{ ok: boolean; resolvedPath?: string; version?: string; error?: string }> =>
      ipcRenderer.invoke('agents:smokeTest', profile),
    liveTest: (
      profile: CliAgentProfile,
      cwd: string
    ): Promise<{
      ok: boolean
      latencyMs: number
      exitCode: number | null
      output: string
      resolvedPath?: string
      error?: string
    }> => ipcRenderer.invoke('agents:liveTest', profile, cwd),
    active: (): Promise<string[]> => ipcRenderer.invoke('agents:active'),
    start: (params: {
      runId: string
      itemId: string
      profile: CliAgentProfile
      cwd: string
      prompt: string
      extraDirs?: string[]
    }): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('agents:start', params),
    stop: (runId: string): Promise<boolean> => ipcRenderer.invoke('agents:stop', runId),
    execShell: (
      cwd: string,
      command: string
    ): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number }> =>
      ipcRenderer.invoke('agents:execShell', cwd, command),
    onOutput: (cb: (evt: AgentOutputEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: AgentOutputEvent): void => cb(evt)
      ipcRenderer.on('agents:output', listener)
      return () => ipcRenderer.removeListener('agents:output', listener)
    },
    onExit: (cb: (evt: AgentExitEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: AgentExitEvent): void => cb(evt)
      ipcRenderer.on('agents:exit', listener)
      return () => ipcRenderer.removeListener('agents:exit', listener)
    }
  },
  pty: {
    start: (params: {
      sessionId: string
      cwd: string
      cols?: number
      rows?: number
      mode: 'shell' | 'agent_tui'
      profile?: CliAgentProfile
      initialPrompt?: string
      extraDirs?: string[]
    }): Promise<{ ok: boolean; info?: PtySessionInfo; error?: string }> =>
      ipcRenderer.invoke('pty:start', params),
    write: (sessionId: string, data: string): Promise<boolean> =>
      ipcRenderer.invoke('pty:write', sessionId, data),
    pasteClipboard: (
      sessionId: string
    ): Promise<{ ok: boolean; kind: 'image' | 'text' | 'empty'; path?: string }> =>
      ipcRenderer.invoke('pty:pasteClipboard', sessionId),
    saveImageBytes: (
      sessionId: string,
      ext: string,
      base64Data: string
    ): Promise<{ ok: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke('pty:saveImageBytes', sessionId, ext, base64Data),
    resize: (sessionId: string, cols: number, rows: number): Promise<boolean> =>
      ipcRenderer.invoke('pty:resize', sessionId, cols, rows),
    kill: (sessionId: string): Promise<boolean> => ipcRenderer.invoke('pty:kill', sessionId),
    list: (): Promise<PtySessionInfo[]> => ipcRenderer.invoke('pty:list'),
    snapshot: (sessionId: string): Promise<{ info: PtySessionInfo | null; buffer: string }> =>
      ipcRenderer.invoke('pty:snapshot', sessionId),
    onData: (cb: (evt: PtyDataEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: PtyDataEvent): void => cb(evt)
      ipcRenderer.on('pty:data', listener)
      return () => ipcRenderer.removeListener('pty:data', listener)
    },
    onStatus: (cb: (evt: PtyStatusEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: PtyStatusEvent): void => cb(evt)
      ipcRenderer.on('pty:status', listener)
      return () => ipcRenderer.removeListener('pty:status', listener)
    },
    onExit: (cb: (evt: PtyExitEvent) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, evt: PtyExitEvent): void => cb(evt)
      ipcRenderer.on('pty:exit', listener)
      return () => ipcRenderer.removeListener('pty:exit', listener)
    }
  },
  git: {
    verifyRepo: (
      repoPath: string
    ): Promise<{
      ok: boolean
      branch?: string
      remoteUrl?: string
      remoteType?: RepoRemoteType
      error?: string
    }> => ipcRenderer.invoke('git:verifyRepo', repoPath),
    createWorktree: (params: {
      repoPath: string
      branchName: string
      worktreePath: string
    }): Promise<{ ok: boolean; worktreePath: string; branchName: string; message: string }> =>
      ipcRenderer.invoke('git:createWorktree', params),
    getWorktreeDiff: (
      worktreePath: string
    ): Promise<{ ok: boolean; files: DiffFile[]; statusSummary: string; error?: string }> =>
      ipcRenderer.invoke('git:getWorktreeDiff', worktreePath),
  },
  kb: {
    rollback: (spaceId: string, file: string): Promise<string> => ipcRenderer.invoke('kb:rollback', spaceId, file),
    list: (kbRootPath: string, spaceId: string): Promise<string[]> =>
      ipcRenderer.invoke('kb:list', kbRootPath, spaceId),
    read: (kbRootPath: string, relPath: string): Promise<string> =>
      ipcRenderer.invoke('kb:read', kbRootPath, relPath),
    write: (kbRootPath: string, relPath: string, content: string): Promise<string> =>
      ipcRenderer.invoke('kb:write', kbRootPath, relPath, content),
    applyConflictUpdate: (
      kbRootPath: string,
      relPath: string,
      newContent: string
    ): Promise<{ prevContent: string; writtenPath: string }> =>
      ipcRenderer.invoke('kb:applyConflictUpdate', kbRootPath, relPath, newContent)
  },
  workflow: {
    serializeYaml: (wf: WorkflowDefinition, guardrails: GuardrailsConfig): Promise<string> =>
      ipcRenderer.invoke('workflow:serializeYaml', wf, guardrails),
    parseYaml: (
      yamlText: string
    ): Promise<{
      ok: boolean
      name?: string
      guardrails?: Partial<GuardrailsConfig>
      nodes?: WorkflowNode[]
      error?: string
    }> => ipcRenderer.invoke('workflow:parseYaml', yamlText)
  },
  release: {
    create: (ids: string[], tag: string, single: boolean): Promise<string> => ipcRenderer.invoke('release:create', ids, tag, single),
    edit: (id: string, prev: string, doc: string): Promise<void> => ipcRenderer.invoke('release:edit', id, prev, doc),
    discard: (id: string): Promise<void> => ipcRenderer.invoke('release:discard', id),
    prepare: (id: string, push: boolean): Promise<ReleasePreview> => ipcRenderer.invoke('release:prepare', id, push),
    execute: (id: string, token: string, tag: string): Promise<void> => ipcRenderer.invoke('release:execute', id, token, tag),
    cleanup: (id: string): Promise<void> => ipcRenderer.invoke('release:cleanup', id)
  }
}

export type OrcaFlowApi = typeof orcaFlowApi

contextBridge.exposeInMainWorld('orcaFlow', orcaFlowApi)
