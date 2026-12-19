import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  createCleanState,
  createInitialState,
  DEFAULT_AGENT_PROFILES,
  DEFAULT_AI_ENGINE_CONFIG,
  DEFAULT_LLM_PROVIDERS,
  DEFAULT_PLUGINS,
  DEFAULT_WORKFLOWS
} from '../../shared/seed'
import type { StorageSummary, WorkbenchState } from '../../shared/types'
import { ensureKbRoot } from './kb-service'

interface SettingsPartition {
  feedbackSettings: WorkbenchState['feedbackSettings']
  activePreset: WorkbenchState['activePreset']
  policyMatrix: WorkbenchState['policyMatrix']
  guardrails: WorkbenchState['guardrails']
  aiEngine: WorkbenchState['aiEngine']
  llmProviders: WorkbenchState['llmProviders']
  plugins: WorkbenchState['plugins']
  activeKbProvider: WorkbenchState['activeKbProvider']
  agentProfiles: WorkbenchState['agentProfiles']
}

interface SpacesPartition {
  spaceId: WorkbenchState['spaceId']
  spaces: WorkbenchState['spaces']
  workflows: WorkbenchState['workflows']
}

interface RuntimePartition {
  isDemoData?: boolean
  scanner: WorkbenchState['scanner']
  autopilotRuns: WorkbenchState['autopilotRuns']
  workItems: WorkbenchState['workItems']
  workflowRuns: WorkbenchState['workflowRuns']
  approvals: WorkbenchState['approvals']
  inlineComments: WorkbenchState['inlineComments']
  releasePlans: WorkbenchState['releasePlans']
  selectedPoolIds: WorkbenchState['selectedPoolIds']
  kbHistory: WorkbenchState['kbHistory']
}

let writeSeq = 0

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  writeSeq++
  const tmp = `${filePath}.${process.pid}.${writeSeq}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, filePath)
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

export class LocalStateStore {
  private readonly dataDir: string
  private readonly runsDir: string
  private readonly attachmentsDir: string
  private readonly settingsPath: string
  private readonly spacesPath: string
  private readonly runtimePath: string
  private readonly defaultKbBaseDir: string
  private cache: WorkbenchState | null = null

  constructor(private readonly userDataDir: string, private readonly storage?: {
    isEncryptionAvailable(): boolean
    encryptString(value: string): Buffer
    decryptString(value: Buffer): string
  }) {
    this.dataDir = join(userDataDir, 'data')
    this.runsDir = join(userDataDir, 'runs')
    this.attachmentsDir = join(userDataDir, 'attachments')
    this.settingsPath = join(this.dataDir, 'settings.json')
    this.spacesPath = join(this.dataDir, 'spaces.json')
    this.runtimePath = join(this.dataDir, 'runtime.json')
    this.defaultKbBaseDir = join(userDataDir, 'kb')
    mkdirSync(this.dataDir, { recursive: true })
    mkdirSync(this.runsDir, { recursive: true })
    mkdirSync(this.attachmentsDir, { recursive: true })
  }

  getRunsDir(): string {
    return this.runsDir
  }

  getFeedbackDir(): string {
    return join(this.userDataDir, 'feedback')
  }

  getAttachmentsDir(): string {
    return this.attachmentsDir
  }

  getDefaultKbBaseDir(): string {
    return this.defaultKbBaseDir
  }

  load(): WorkbenchState {
    if (this.cache) return this.cache

    const s = readJsonSafe<Partial<SettingsPartition>>(this.settingsPath)
    const sp = readJsonSafe<Partial<SpacesPartition>>(this.spacesPath)
    const rt = readJsonSafe<Partial<RuntimePartition>>(this.runtimePath)

    if (s && sp && rt && sp.spaces && Object.keys(sp.spaces).length > 0) {
      const base = createCleanState(this.defaultKbBaseDir)
      const existingProfiles = Array.isArray(s.agentProfiles) ? s.agentProfiles : []
      const byId = new Map(existingProfiles.map((p) => [p.id, p]))
      // Ensure all built-in auto-discoverable agents are present and migrate old hardcoded dsh path
      const builtinIds = new Set(DEFAULT_AGENT_PROFILES.map((p) => p.id))
      const mergedProfiles = [
        ...DEFAULT_AGENT_PROFILES.map((def) => {
          const saved = byId.get(def.id)
          if (!saved) return { ...def }
          const nextCmd =
            def.id === 'deepseek-harness' &&
            saved.command.toLowerCase().endsWith('\\dsh.cmd') &&
            !saved.isCustom
              ? 'auto'
              : saved.command
          return {
            ...def,
            ...saved,
            command: nextCmd,
            interactiveArgs: saved.interactiveArgs ?? def.interactiveArgs,
            promptInjectionMode: saved.promptInjectionMode ?? def.promptInjectionMode,
            argvPromptSeparator: saved.argvPromptSeparator ?? def.argvPromptSeparator,
            interactiveReadyDelayMs: saved.interactiveReadyDelayMs ?? def.interactiveReadyDelayMs
          }
        }),
        ...existingProfiles.filter((p) => !builtinIds.has(p.id))
      ]

      const merged: WorkbenchState = {
        ...base,
        ...rt,
        ...sp,
        ...s,
        workflowRuns: rt.workflowRuns || {},
        agentProfiles: mergedProfiles,
        aiEngine: { ...DEFAULT_AI_ENGINE_CONFIG, ...(s.aiEngine || {}) },
        llmProviders:
          Array.isArray(s.llmProviders) && s.llmProviders.length > 0
            ? s.llmProviders
            : JSON.parse(JSON.stringify(DEFAULT_LLM_PROVIDERS)),
        plugins:
          Array.isArray(s.plugins) && s.plugins.length > 0
            ? s.plugins
            : JSON.parse(JSON.stringify(DEFAULT_PLUGINS)),
        workflows:
          sp.workflows && Object.keys(sp.workflows).length > 0
            ? sp.workflows
            : JSON.parse(JSON.stringify(DEFAULT_WORKFLOWS)),
        spaces: sp.spaces,
        spaceId: sp.spaceId && sp.spaces[sp.spaceId] ? sp.spaceId : Object.keys(sp.spaces)[0]
      }
      for (const p of merged.plugins) {
        const key = p.config.token || ''
        const defaults = DEFAULT_PLUGINS.find(v => v.id === p.id)
        if (defaults && !key && !p.connected && !p.spaceId &&
            ['orgId=your-org; tencentDocCookie=', '解析模式：API / 导出同步'].includes(p.config.extra)) {
          p.config = { ...defaults.config }
        }
        if (key.startsWith('encrypted:v1:')) {
          if (!this.storage?.isEncryptionAvailable()) throw new Error('无法解锁插件凭据，请使用原系统账户登录')
          p.config.token = this.storage.decryptString(Buffer.from(key.slice('encrypted:v1:'.length), 'base64'))
        }
      }
      const standard = merged.workflows['default-rd']
      const legacy = standard?.nodes.findIndex(n => n.type === 'action' && n.id === 'deploy_dev_test')
      if (standard && legacy >= 0 && !standard.nodes.some(n => /^deploy_(dev|test|staging)$/.test(n.id))) {
        const old = standard.nodes[legacy]
        const steps = DEFAULT_WORKFLOWS['default-rd'].nodes.filter(n => n.env).map(n => ({
          ...n, adapter: old.adapter === 'yunxiao-flow' ? '-' : old.adapter, hasLoop: old.hasLoop
        }))
        standard.nodes.splice(legacy, 1, ...steps)
        for (const run of Object.values(merged.workflowRuns)) {
          if (run.workflowKey !== 'default-rd' || run.currentNodeIndex < legacy) continue
          if (run.currentNodeIndex === legacy) run.currentNodeId = steps[0].id
          else run.currentNodeIndex += steps.length - 1
        }
      }
      const hotfix = merged.workflows.hotfix
      if (hotfix?.id === 'team-hotfix' && hotfix.nodes.at(-1)?.id === 'staging_prod' &&
          !hotfix.nodes.some(n => n.type === 'release_pool')) {
        hotfix.nodes.push({ ...DEFAULT_WORKFLOWS.hotfix.nodes.at(-1)! })
      }
      this.cache = merged
      this.ensureSpacesKb(merged)
      return merged
    }

    // First launch: boot into a clean production workspace (no fake demo tasks)
    const fresh = createCleanState(this.defaultKbBaseDir)
    this.ensureSpacesKb(fresh)
    return this.save(fresh)
  }

  save(next: WorkbenchState): WorkbenchState {
    const settingsPart: SettingsPartition = {
      feedbackSettings: next.feedbackSettings,
      activePreset: next.activePreset,
      policyMatrix: next.policyMatrix,
      guardrails: next.guardrails,
      aiEngine: next.aiEngine,
      llmProviders: next.llmProviders,
      plugins: next.plugins.map(p => {
        if (!this.storage || !p.config.token) return p
        if (!this.storage.isEncryptionAvailable()) throw new Error('系统凭据加密不可用，无法保存插件令牌')
        const token = 'encrypted:v1:' + this.storage.encryptString(p.config.token).toString('base64')
        return { ...p, config: { ...p.config, token } }
      }),
      activeKbProvider: next.activeKbProvider,
      agentProfiles: next.agentProfiles
    }
    const spacesPart: SpacesPartition = {
      spaceId: next.spaceId,
      spaces: next.spaces,
      workflows: next.workflows
    }
    writeJsonAtomic(this.settingsPath, settingsPart)
    writeJsonAtomic(this.spacesPath, spacesPart)
    this.ensureSpacesKb(next)
    return this.saveRuntime(next)
  }

  saveRuntime(next: WorkbenchState): WorkbenchState {
    const runtimePart: RuntimePartition = {
      isDemoData: next.isDemoData,
      scanner: next.scanner,
      autopilotRuns: next.autopilotRuns,
      workItems: next.workItems,
      workflowRuns: next.workflowRuns || {},
      approvals: next.approvals,
      inlineComments: next.inlineComments,
      releasePlans: next.releasePlans,
      selectedPoolIds: next.selectedPoolIds,
      kbHistory: next.kbHistory
    }

    writeJsonAtomic(this.runtimePath, runtimePart)
    this.cache = next
    return next
  }

  resetClean(preserveEngineSettings = true): WorkbenchState {
    const prev = this.cache || this.load()
    const clean = createCleanState(this.defaultKbBaseDir)
    if (preserveEngineSettings) {
      clean.aiEngine = prev.aiEngine
      clean.llmProviders = prev.llmProviders
      clean.agentProfiles = prev.agentProfiles
      clean.plugins = prev.plugins
    }
    this.ensureSpacesKb(clean)
    return this.save(clean)
  }

  loadDemo(preserveEngineSettings = true): WorkbenchState {
    const prev = this.cache || this.load()
    const demo = createInitialState(this.defaultKbBaseDir)
    if (preserveEngineSettings) {
      demo.aiEngine = prev.aiEngine
      demo.llmProviders = prev.llmProviders
      demo.agentProfiles = prev.agentProfiles
    }
    this.ensureSpacesKb(demo)
    return this.save(demo)
  }

  reset(): WorkbenchState {
    return this.resetClean(true)
  }

  getStorageSummary(): StorageSummary {
    const fileNames = ['settings.json', 'spaces.json', 'runtime.json']
    const files = fileNames.map((name) => {
      const full = join(this.dataDir, name)
      if (!existsSync(full)) return { name, bytes: 0, exists: false }
      return { name, bytes: statSync(full).size, exists: true }
    })
    let runDirCount = 0
    if (existsSync(this.runsDir)) {
      runDirCount = readdirSync(this.runsDir).length
    }
    return {
      dataDir: this.dataDir,
      runsDir: this.runsDir,
      files,
      runDirCount
    }
  }

  private ensureSpacesKb(state: WorkbenchState): void {
    for (const sp of Object.values(state.spaces)) {
      try {
        ensureKbRoot(sp.kbPath, sp.id)
      } catch {
        // Ignore non-writable custom path during startup
      }
    }
  }
}
