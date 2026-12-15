import { contextBridge, ipcRenderer } from 'electron'
import type {
  AgentDetectionResult,
  AgentExitEvent,
  AgentOutputEvent,
  CliAgentProfile,
  DeployExecutionResult,
  DiffFile,
  GuardrailsConfig,
  WorkbenchState,
  WorkflowDefinition,
  WorkflowNode
} from '../shared/types'

const orcaFlowApi = {
  state: {
    load: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:load'),
    save: (next: WorkbenchState): Promise<WorkbenchState> => ipcRenderer.invoke('state:save', next),
    reset: (): Promise<WorkbenchState> => ipcRenderer.invoke('state:reset')
  },
  dialog: {
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickDirectory')
  },
  shell: {
    openPath: (targetPath: string): Promise<string> => ipcRenderer.invoke('shell:openPath', targetPath)
  },
  agents: {
    detect: (profiles: CliAgentProfile[]): Promise<AgentDetectionResult[]> =>
      ipcRenderer.invoke('agents:detect', profiles),
    active: (): Promise<string[]> => ipcRenderer.invoke('agents:active'),
    start: (params: {
      runId: string
      itemId: string
      profile: CliAgentProfile
      cwd: string
      prompt: string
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
  git: {
    verifyRepo: (repoPath: string): Promise<{ ok: boolean; branch?: string; error?: string }> =>
      ipcRenderer.invoke('git:verifyRepo', repoPath),
    createWorktree: (params: {
      repoPath: string
      branchName: string
      worktreePath: string
    }): Promise<{ ok: boolean; worktreePath: string; branchName: string; message: string }> =>
      ipcRenderer.invoke('git:createWorktree', params),
    removeWorktree: (repoPath: string, worktreePath: string): Promise<{ ok: boolean; message: string }> =>
      ipcRenderer.invoke('git:removeWorktree', repoPath, worktreePath),
    getWorktreeDiff: (
      worktreePath: string
    ): Promise<{ ok: boolean; files: DiffFile[]; statusSummary: string; error?: string }> =>
      ipcRenderer.invoke('git:getWorktreeDiff', worktreePath),
    createReleaseTag: (params: {
      repoPath: string
      tagName: string
      message: string
    }): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('git:createReleaseTag', params)
  },
  kb: {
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
  deploy: {
    execute: (params: {
      adapterId: string
      env: string
      endpoint: string
      token?: string
      cwd?: string
      payload: Record<string, unknown>
    }): Promise<DeployExecutionResult> => ipcRenderer.invoke('deploy:execute', params)
  }
}

export type OrcaFlowApi = typeof orcaFlowApi

contextBridge.exposeInMainWorld('orcaFlow', orcaFlowApi)
