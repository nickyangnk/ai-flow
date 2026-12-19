import { createHash } from 'node:crypto'
import type { PluginConfigItem, SourceAction, WorkbenchState, WorkItem } from '../../shared/types'
import type { LocalStateStore } from './db-store'
import type { WorkflowEngine } from '../engine/workflow-engine'
import { automationBlock } from './feedback'
import { listSource, readSource, externalAction } from './work-sources'
import { expandDocs } from './tencent-docs'
import { readKbFile, writeKbFile } from './kb-service'
import { syncKnowledge } from './kb-sync'
import { testCI } from './ci'
import { options } from './integration-http'

const current = (state: WorkbenchState, plugin: PluginConfigItem) =>
  !state.isDemoData && plugin.connected && plugin.spaceId === state.spaceId &&
  state.plugins.some(p => p.id === plugin.id && p.spaceId === state.spaceId && p.connected &&
    JSON.stringify(p.config) === JSON.stringify(plugin.config))

export function docConfig(state: WorkbenchState, spaceId: string) {
  return state.plugins.find(p => p.id === 'kb-tencent-doc' && p.connected && p.spaceId === spaceId)?.config
}

export class Scanner {
  private scanning?: Promise<string>
  private syncing = false
  private timer?: NodeJS.Timeout
  private stopped = false

  constructor(private store: LocalStateStore, private engine: Pick<WorkflowEngine, 'startRun'>,
    private changed: (state: WorkbenchState) => void) {}

  start() {
    const schedule = () => {
      if (this.stopped) return
      const s = this.store.load().scanner
      this.timer = setTimeout(async () => {
        try {
          const state = this.store.load()
          if (!state.isDemoData && state.scanner.enabled) {
            await this.scan()
            const latest = this.store.load()
            const p = latest.plugins.find(x => x.isKbProvider && x.name === latest.activeKbProvider)
            if (!this.stopped && latest.scanner.enabled && latest.spaceId === state.spaceId && p &&
                current(latest, p) && p.id !== 'kb-tencent-doc' && options(p.config)('autoPush', '') === 'true') {
              await this.sync(p.id)
            }
          }
        } catch (e) { console.warn('巡检未完成', String(e)) }
        finally { schedule() }
      }, Math.max(15, Math.min(86400, s.pollIntervalSec || s.intervalSec || 120)) * 1000)
    }
    schedule()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }

  private persist(state: WorkbenchState) {
    this.changed(this.store.saveRuntime(state))
  }

  scan() {
    this.scanning ??= this.collect().finally(() => { this.scanning = undefined })
    return this.scanning
  }

  private async collect() {
    const initial = this.store.load()
    const space = initial.spaces[initial.spaceId]
    if (initial.isDemoData) throw new Error('请切换至正式工作区')
    const sources = initial.plugins.filter(p => p.category === '工作项与巡检源' && current(initial, p))
    if (!sources.length) return '请先在本空间保存并启用工作项源'
    let imported = 0
    let started = 0
    const warnings = new Set<string>()
    const visible = new Set<string>()
    const valid = (plugin: PluginConfigItem) => {
      const s = this.store.load()
      return !this.stopped && current(s, plugin) && s.spaces[s.spaceId]?.kbPath === space.kbPath
    }
    for (const plugin of sources) {
      try {
        let count = 0
        for await (const { remote, row } of listSource(plugin)) {
          if (!valid(plugin)) break
          const key = JSON.stringify([space.id, remote.plugin, remote.origin, remote.project, remote.id])
          const id = (remote.plugin === 'yunxiao-projex' ? 'YX-' : 'GL-') +
            createHash('sha256').update(key).digest('hex').slice(0, 16).toUpperCase()
          visible.add(id)
          const existing = this.store.load().workItems.find(w => w.id === id)
          if (existing && !existing.remote?.pendingDocs) continue
          if (count++ >= 100) { warnings.add('本轮达到每个来源 100 项上限，下轮继续'); break }
          try {
            const entry = await readSource(plugin, remote, row)
            const docs = docConfig(initial, space.id)
            let intake = entry.intake
            try { intake = await expandDocs(docs, intake) }
            catch (error) { remote.pendingDocs = true; warnings.add(id + ' · ' + String(error)) }
            if (!valid(plugin)) break
            const state = this.store.load()
            if (JSON.stringify(docConfig(state, space.id)) !== JSON.stringify(docs)) break
            if (state.workflowRuns[id]) continue
            const file = 'items/' + id + '/00-intake.md'
            const prev = readKbFile(space.kbPath, file)
            if (prev && prev !== existing?.intakeDoc && prev !== intake) {
              warnings.add(id + ' 本地原文已修改，未覆盖')
              continue
            }
            if (intake !== prev) writeKbFile(space.kbPath, file, intake)
            remote.queued = existing ? existing.remote?.queued : state.scanner.enabled && state.activePreset !== 'L1' &&
              state.policyMatrix.claim[entry.type] === 'ai_auto'
            const item: WorkItem = { id, spaceId: space.id, remote, type: entry.type, source: plugin.name,
              title: entry.title, stageIdx: 0, env: 'none', retryCount: 0, intakeDoc: intake, reqDoc: '', solDoc: '',
              subtasks: [], defects: [], kbLogs: [{ file, action: '巡检建单', time: new Date().toLocaleString(), note: remote.id }] }
            this.persist({ ...state, workItems: [item, ...state.workItems.filter(w => w.id !== id)] })
            if (!existing) imported++
          } catch (error) { warnings.add(plugin.name + ' · ' + String(error)) }
        }
      } catch (error) { warnings.add(plugin.name + ' · ' + String(error)) }
    }
    for (const item of [...this.store.load().workItems].reverse()) {
      const state = this.store.load()
      if (!state.scanner.enabled || state.activePreset === 'L1' || state.spaceId !== space.id) break
      if (!visible.has(item.id) || !item.remote?.queued || item.remote.pendingDocs || item.spaceId !== space.id ||
          state.workflowRuns[item.id] || state.policyMatrix.claim[item.type] !== 'ai_auto') continue
      const source = sources.find(p => p.id === item.remote?.plugin)
      if (!source || !valid(source)) continue
      const block = automationBlock(state, space.id)
      const bound = state.spaces[space.id]
      if (block || !bound.repos.length) { warnings.add(block || '请先绑定 Git 仓库'); break }
      const active = Object.values(state.workflowRuns).filter(r => r.status === 'running').length
      if (active >= (state.aiEngine.maxConcurrentWorkers || 1)) break
      const result = await this.engine.startRun(item.id, bound.defaultWorkflowId)
      if (result.ok) started++
      else warnings.add(result.error || '启动失败')
    }
    const state = this.store.load()
    const lastResult = ['新增 ' + imported + ' 项，启动 ' + started + ' 项', ...[...warnings].slice(0, 4)].join(' · ')
    if (state.spaceId === space.id && !state.isDemoData) this.persist({ ...state, scanner: { ...state.scanner,
      lastSyncTime: new Date().toLocaleString(), lastResult } })
    return lastResult
  }

  async test(id: string, config: PluginConfigItem['config']) {
    const state = this.store.load()
    const saved = state.plugins.find(p => p.id === id)
    if (!saved) throw new Error('插件不存在')
    const p = { ...saved, config }
    if (p.isKbProvider) return syncKnowledge(state.spaces[state.spaceId], p, true)
    if (p.category === '工作项与巡检源') await listSource(p, true).next()
    else if (['yunxiao-flow', 'jenkins-selfhosted'].includes(id)) await testCI(id, config)
    else throw new Error('该插件不提供只读连接测试')
    return '连接成功，已验证读取权限'
  }

  async sync(id: string) {
    const state = this.store.load()
    const p = state.plugins.find(x => x.id === id && x.isKbProvider)
    if (!p || !current(state, p)) throw new Error('请在本空间配置知识库插件')
    if (this.syncing) throw new Error('知识库同步进行中')
    this.syncing = true
    let kbResult = ''
    try {
      kbResult = await syncKnowledge(state.spaces[state.spaceId], p)
      return kbResult
    } catch (error) {
      kbResult = String(error).replace(/(https?:\/\/)[^/\s@]+@/g, '$1***@')
      throw new Error(kbResult)
    } finally {
      this.syncing = false
      const latest = this.store.load()
      if (current(latest, p)) this.persist({ ...latest, scanner: { ...latest.scanner, kbResult } })
    }
  }

  action(id: string, action: SourceAction) {
    const state = this.store.load()
    const item = state.workItems.find(w => w.id === id)
    const p = state.plugins.find(x => x.id === item?.remote?.plugin)
    if (!p || !item || !current(state, p)) throw new Error('工作项源不可用')
    return externalAction(p, state.spaces[state.spaceId], item, action)
  }
}
