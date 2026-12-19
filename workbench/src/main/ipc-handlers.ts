import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import { FeedbackService } from './services/feedback'
import { Scanner } from './services/scanner'
import type { PluginConfigItem, SourceAction } from '../shared/types'
import { checkWorkbenchUpdate, releasesPage } from './services/workbench-update'
import type {
  AttachmentImage,
  VerificationInput,
  FeedbackInput,
  FeedbackSettings,
  CliAgentProfile,
  GuardrailsConfig,
  LlmApiProvider,
  WorkbenchState,
  WorkflowDefinition
} from '../shared/types'
import type { WorkflowEngine } from './engine/workflow-engine'
import {
  detectCliAgents,
  getActiveRunIds,
  liveTestCliAgent,
  runWorktreeCommand,
  smokeTestCliAgent,
  startCliAgentRun,
  stopCliAgentRun
} from './services/agent-runner'
import type { LocalStateStore } from './services/db-store'
import { testLlmConnection } from './services/llm-client'
import {
  getPtySnapshot,
  killPtySession,
  listPtySessions,
  resizePtySession,
  startPtySession,
  writePtySession
} from './services/pty-service'
import {
  createGitWorktree,
  getWorktreeDiff,
  verifyGitRepo
} from './services/git-worktree'
import {
  applyKbConflictUpdate,
  listKbFiles,
  parseWorkflowYaml,
  readKbFile,
  serializeWorkflowYaml,
  writeKbFile
} from './services/kb-service'

export function registerIpcHandlers(
  store: LocalStateStore,
  engine: WorkflowEngine,
  getMainWindow: () => BrowserWindow | null
): void {
  const scanner = new Scanner(store, engine, state => getMainWindow()?.webContents.send('engine:stateChanged', state))
  scanner.start()
  app.once('before-quit', () => scanner.stop())
  ipcMain.handle('plugins:check', (_e, id: string, config: PluginConfigItem['config']) => scanner.test(id, config))
  ipcMain.handle('plugins:scan', () => scanner.scan())
  ipcMain.handle('plugins:sync', (_e, id: string) => scanner.sync(id))
  ipcMain.handle('plugins:action', (_e, id: string, action: SourceAction) => scanner.action(id, action))
  const feedback = new FeedbackService(store, engine, state => {
    getMainWindow()?.webContents.send('engine:stateChanged', state)
  }, app.getVersion())
  ipcMain.handle('feedback:submit', (_e, input: FeedbackInput) => feedback.submit(input))
  ipcMain.handle('feedback:history', () => feedback.history())
  ipcMain.handle('feedback:resend', (_e, id: string) => feedback.resend(id))
  ipcMain.handle('feedback:configure', (_e, config: FeedbackSettings) => feedback.configure(config))
  ipcMain.handle('feedback:sync', () => feedback.sync())
  // Poll in the main process so a minimized renderer cannot throttle intake.
  let timer: NodeJS.Timeout
  let stopping = false
  function scheduleFeedback(): void {
    if (stopping) return
    const interval = Math.max(15, store.load().scanner.intervalSec || 120)
    timer = setTimeout(async () => {
      try {
        if (!store.load().feedbackSettings?.receiver) return
        const result = await feedback.sync()
        if (result.imported) getMainWindow()?.webContents.send('feedback:synced', result)
      } catch (error) {
        console.error('[OrcaFlow] Feedback sync failed:', error)
      } finally {
        scheduleFeedback()
      }
    }, interval * 1000)
  }
  scheduleFeedback()
  app.once('before-quit', () => {
    stopping = true
    clearTimeout(timer)
  })

  ipcMain.handle('workbench:version', () => app.getVersion())
  let checking: ReturnType<typeof checkWorkbenchUpdate> | undefined
  ipcMain.handle('workbench:update', () => {
    checking ??= checkWorkbenchUpdate(app.getVersion()).finally(() => { checking = undefined })
    return checking
  })
  ipcMain.handle('workbench:releases', () => shell.openExternal(releasesPage))

  // Real Workflow DAG State-Machine Engine IPC
  ipcMain.handle('engine:start', async (_e, workItemId: string, workflowKey?: string) =>
    engine.startRun(workItemId, workflowKey)
  )
  ipcMain.handle(
    'engine:resumeGate',
    async (
      _e,
      params: {
        workItemId: string
        action: 'approve' | 'reject'
        comment: string
        attachments?: AttachmentImage[]
      }
    ) => engine.resumeGate(params).catch(error => ({ ok: false, error: String(error) }))
  )
  ipcMain.handle('engine:saveReviewDoc', (_e, approvalId: string, field: 'reqDoc' | 'solDoc', content: string) =>
    engine.saveReviewDoc(approvalId, field, content))
  ipcMain.handle('kb:rollback', (_e, spaceId: string, file: string) => engine.rollbackKb(spaceId, file))
  const markdownFilters = [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
  ipcMain.handle('markdown:paste', () => clipboard.readText())
  ipcMain.handle('markdown:import', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: markdownFilters })
    const path = result.filePaths[0]
    if (result.canceled || !path) return null
    if (!/\.(md|markdown)$/i.test(path) || statSync(path).size > 1024 * 1024) throw new Error('请选择不超过 1 MB 的 Markdown 文件。')
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  })
  ipcMain.handle('markdown:export', async (_e, content: string, release?: boolean) => {
    const result = await dialog.showSaveDialog({ defaultPath: release ? 'release-plan.md' : '00-intake.md', filters: markdownFilters })
    if (result.canceled || !result.filePath) return false
    if (!/\.(md|markdown)$/i.test(result.filePath)) throw new Error('请选择 Markdown 文件扩展名。')
    writeFileSync(result.filePath, content, 'utf8')
    return true
  })
  ipcMain.handle('engine:retry', async (_e, workItemId: string) => engine.retryCurrentNode(workItemId))
  ipcMain.handle('engine:pause', (_e, workItemId: string) => engine.pauseRun(workItemId))
  ipcMain.handle('engine:verify', (_e, input: VerificationInput) => {
    try { return engine.verify(input) } catch (error) { return { ok: false, error: String(error) } }
  })
  ipcMain.handle('engine:withdraw', (_e, workItemId: string) => engine.withdraw(workItemId))
  ipcMain.handle('engine:guiLeaseStatus', () => engine.getGuiLeaseStatus())
  ipcMain.handle('engine:releaseGuiLease', (_e, runId?: string) => engine.releaseGuiLease(runId))

  // State persistence (Plan A split-JSON store)
  ipcMain.handle('state:load', () => store.load())
  ipcMain.handle('state:save', (_e, next: WorkbenchState) => {
    const current = store.load()
    const protectedIds = new Set(current.releasePlans.flatMap(p => p.itemIds))
    for (const item of current.workItems) if (item.remote) protectedIds.add(item.id)
    const workItems = next.workItems.filter(w => !protectedIds.has(w.id))
    for (const [i, item] of current.workItems.entries()) {
      if (protectedIds.has(item.id)) workItems.splice(i, 0, item)
    }
    return store.save({ ...next, releasePlans: current.releasePlans, workItems })
  })
  const resetWorkspace = (demo: boolean) => {
    if (engine.releases.busy) throw new Error('发布操作进行中，不能重置工作区')
    return demo ? store.loadDemo(true) : store.resetClean(true)
  }
  ipcMain.handle('state:reset', () => resetWorkspace(false))
  ipcMain.handle('state:resetClean', () => resetWorkspace(false))
  ipcMain.handle('state:loadDemo', () => resetWorkspace(true))
  ipcMain.handle('state:storageInfo', () => store.getStorageSummary())

  // Native folder & executable file picker
  ipcMain.handle('dialog:pickDirectory', async () => {
    const win = getMainWindow()
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return res.canceled ? null : res.filePaths[0] || null
  })

  ipcMain.handle('dialog:pickExecutable', async () => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      filters: [
        { name: 'Executables & Scripts', extensions: ['exe', 'cmd', 'bat', 'ps1', 'sh'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0] || null
  })

  ipcMain.handle('dialog:pickImage', async () => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? null : res.filePaths[0] || null
  })

  // Multi-image attachments for Inbox approvals & New Work Item dialogs
  const buildImageDataUrl = (filePath: string): string => {
    try {
      const ext = extname(filePath).slice(1).toLowerCase() || 'png'
      const mime = ext === 'jpg' ? 'jpeg' : ext
      const b64 = readFileSync(filePath).toString('base64')
      return `data:image/${mime};base64,${b64}`
    } catch {
      return ''
    }
  }

  ipcMain.handle('attachments:saveClipboardImage', () => {
    const img = clipboard.readImage()
    if (img.isEmpty()) return { ok: false }
    const dir = store.getAttachmentsDir()
    mkdirSync(dir, { recursive: true })
    const stamp = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${Math.floor(100 + Math.random() * 899)}`
    const name = `paste-${stamp}.png`
    const filePath = join(dir, name)
    const pngBuf = img.toPNG()
    writeFileSync(filePath, pngBuf)
    return {
      ok: true,
      item: {
        id: `att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name,
        path: filePath,
        dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`
      }
    }
  })

  ipcMain.handle(
    'attachments:saveImageBytes',
    (_e, ext: string, base64Data: string, originalName?: string) => {
      try {
        const dir = store.getAttachmentsDir()
        mkdirSync(dir, { recursive: true })
        const safeExt = (ext || 'png').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'png'
        const stamp = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${Math.floor(100 + Math.random() * 899)}`
        const name = originalName?.trim() || `img-${stamp}.${safeExt}`
        const storedName = `att-${stamp}.${safeExt}`
        const filePath = join(dir, storedName)
        writeFileSync(filePath, Buffer.from(base64Data, 'base64'))
        const mime = safeExt === 'jpg' ? 'jpeg' : safeExt
        return {
          ok: true,
          item: {
            id: `att-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            name,
            path: filePath,
            dataUrl: `data:image/${mime};base64,${base64Data}`
          }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  ipcMain.handle('attachments:pickImages', async () => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return []
    return res.filePaths.map((fp) => ({
      id: `att-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      name: basename(fp),
      path: fp,
      dataUrl: buildImageDataUrl(fp)
    }))
  })

  ipcMain.handle('shell:openPath', async (_e, targetPath: string) => {
    return shell.openPath(targetPath)
  })

  // Helper: auto-forward DEEPSEEK_API_KEY from saved DeepSeek LLM Provider if present
  const resolveAutoEnv = (): Record<string, string> => {
    const st = store.load()
    const dsProvider = st.llmProviders.find(
      (p) =>
        p.apiKey.trim() &&
        (p.baseUrl.toLowerCase().includes('deepseek') || p.model.toLowerCase().includes('deepseek'))
    )
    return dsProvider ? { DEEPSEEK_API_KEY: dsProvider.apiKey.trim() } : {}
  }

  // Local CLI Agent detection & execution
  ipcMain.handle('agents:detect', async (_e, profiles: CliAgentProfile[]) => {
    return detectCliAgents(profiles)
  })
  ipcMain.handle('agents:smokeTest', async (_e, profile: CliAgentProfile) => {
    return smokeTestCliAgent(profile, resolveAutoEnv())
  })
  ipcMain.handle('agents:liveTest', async (_e, profile: CliAgentProfile, cwd: string) => {
    return liveTestCliAgent(profile, cwd, resolveAutoEnv())
  })

  // LLM API Provider real connectivity test
  ipcMain.handle('llm:testConnection', async (_e, provider: LlmApiProvider) => {
    return testLlmConnection(provider)
  })

  ipcMain.handle('agents:active', () => getActiveRunIds())

  ipcMain.handle(
    'agents:start',
    (
      _e,
      params: {
        runId: string
        itemId: string
        profile: CliAgentProfile
        cwd: string
        prompt: string
        extraDirs?: string[]
      }
    ) => {
      return startCliAgentRun({
        ...params,
        extraDirs: [...(params.extraDirs || []), store.getAttachmentsDir()],
        extraEnv: resolveAutoEnv(),
        onOutput: (evt) => {
          getMainWindow()?.webContents.send('agents:output', evt)
        },
        onExit: (evt) => {
          getMainWindow()?.webContents.send('agents:exit', evt)
        }
      })
    }
  )

  ipcMain.handle('agents:stop', (_e, runId: string) => stopCliAgentRun(runId))

  ipcMain.handle('agents:execShell', async (_e, cwd: string, command: string) => {
    return runWorktreeCommand(cwd, command)
  })

  // Orca-style Interactive PTY Terminal Sessions (ConPTY / xterm.js)
  ipcMain.handle(
    'pty:start',
    async (
      _e,
      params: {
        sessionId: string
        cwd: string
        cols?: number
        rows?: number
        mode: 'shell' | 'agent_tui'
        profile?: CliAgentProfile
        initialPrompt?: string
        extraDirs?: string[]
      }
    ) => {
      return startPtySession({
        ...params,
        extraDirs: [...(params.extraDirs || []), store.getAttachmentsDir()],
        extraEnv: resolveAutoEnv(),
        onData: (evt) => getMainWindow()?.webContents.send('pty:data', evt),
        onStatus: (evt) => getMainWindow()?.webContents.send('pty:status', evt),
        onExit: (evt) => getMainWindow()?.webContents.send('pty:exit', evt)
      })
    }
  )
  ipcMain.handle(
    'pty:pasteClipboard',
    (_e, sessionId: string): { ok: boolean; kind: 'image' | 'text' | 'empty'; path?: string } => {
      const img = clipboard.readImage()
      if (!img.isEmpty()) {
        const dir = store.getAttachmentsDir()
        mkdirSync(dir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const filePath = join(dir, `paste-${stamp}.png`)
        writeFileSync(filePath, img.toPNG())
        const formatted = /\s/.test(filePath) ? `"${filePath}" ` : `${filePath} `
        writePtySession(sessionId, formatted)
        return { ok: true, kind: 'image', path: filePath }
      }
      const text = clipboard.readText()
      if (text) {
        writePtySession(sessionId, text)
        return { ok: true, kind: 'text' }
      }
      return { ok: false, kind: 'empty' }
    }
  )
  ipcMain.handle(
    'pty:saveImageBytes',
    (
      _e,
      sessionId: string,
      ext: string,
      base64Data: string
    ): { ok: boolean; path?: string; error?: string } => {
      try {
        const dir = store.getAttachmentsDir()
        mkdirSync(dir, { recursive: true })
        const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '') || 'png'
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
        const filePath = join(dir, `drop-${stamp}.${safeExt}`)
        writeFileSync(filePath, Buffer.from(base64Data, 'base64'))
        const formatted = /\s/.test(filePath) ? `"${filePath}" ` : `${filePath} `
        writePtySession(sessionId, formatted)
        return { ok: true, path: filePath }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
  ipcMain.handle('pty:write', (_e, sessionId: string, data: string) => writePtySession(sessionId, data))
  ipcMain.handle('pty:resize', (_e, sessionId: string, cols: number, rows: number) =>
    resizePtySession(sessionId, cols, rows)
  )
  ipcMain.handle('pty:kill', (_e, sessionId: string) => killPtySession(sessionId))
  ipcMain.handle('pty:list', () => listPtySessions())
  ipcMain.handle('pty:snapshot', (_e, sessionId: string) => getPtySnapshot(sessionId))

  // Git Worktree & Diff
  ipcMain.handle('git:verifyRepo', async (_e, repoPath: string) => verifyGitRepo(repoPath))
  ipcMain.handle(
    'git:createWorktree',
    async (_e, params: { repoPath: string; branchName: string; worktreePath: string }) =>
      createGitWorktree(params)
  )
  ipcMain.handle('git:getWorktreeDiff', async (_e, worktreePath: string) =>
    getWorktreeDiff(worktreePath)
  )
  // Local .kb/ Knowledge Base & Real YAML Workflows
  ipcMain.handle('kb:list', (_e, kbRootPath: string, spaceId: string) =>
    listKbFiles(kbRootPath, spaceId)
  )
  ipcMain.handle('kb:read', (_e, kbRootPath: string, relPath: string) =>
    readKbFile(kbRootPath, relPath)
  )
  ipcMain.handle('kb:write', (_e, kbRootPath: string, relPath: string, content: string) =>
    writeKbFile(kbRootPath, relPath, content)
  )
  ipcMain.handle(
    'kb:applyConflictUpdate',
    (_e, kbRootPath: string, relPath: string, newContent: string) =>
      applyKbConflictUpdate(kbRootPath, relPath, newContent)
  )

  ipcMain.handle(
    'workflow:serializeYaml',
    (_e, wf: WorkflowDefinition, guardrails: GuardrailsConfig) =>
      serializeWorkflowYaml(wf, guardrails)
  )
  ipcMain.handle('workflow:parseYaml', (_e, yamlText: string) => parseWorkflowYaml(yamlText))

  // Release actions resolve repositories, credentials and commands in the main process.
  const releases = engine.releases
  ipcMain.handle('release:create', (_e, ids: string[], tag: string, single: boolean) => releases.create(ids, tag, single))
  ipcMain.handle('release:edit', (_e, id: string, previous: string, document: string) => releases.edit(id, previous, document))
  ipcMain.handle('release:discard', (_e, id: string) => releases.discard(id))
  ipcMain.handle('release:prepare', (_e, id: string, push: boolean) => releases.prepare(id, push === true))
  ipcMain.handle('release:execute', (_e, id: string, token: string, tag: string) => releases.execute(id, token, tag))
  ipcMain.handle('release:cleanup', (_e, id: string) => releases.cleanup(id))
}
