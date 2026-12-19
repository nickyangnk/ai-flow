import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReleasePlan, ReleasePreview, WorkbenchState, WorkItem } from '../../shared/types'
import { checkTarget, cleanTask, createTag, pushTag, validateTag } from '../services/release-git'
import { executeDeployAdapter, requireAdapter } from '../services/deploy-service'
import { readKbFile, writeKbFile } from '../services/kb-service'
import type { LocalStateStore } from '../services/db-store'
import { digest, draftPlan, planFile, planInputs, stagedRevision } from './release-docs'
import type { WorkerPool } from './resource-coordinator'

function getItems(state: WorkbenchState, ids: string[], published = false) {
  if (state.isDemoData || !ids.length || new Set(ids).size !== ids.length) throw new Error('请选择正式工作区的有效工作项')
  return ids.map(id => {
    const item = state.workItems.find(w => w.id === id)
    const run = state.workflowRuns[id]
    if (!item || item.spaceId !== state.spaceId || item.env !== (published ? 'prod' : 'ready_prod') ||
        run?.status !== 'completed' || !item.subtasks.length || run.stagingVerified !== stagedRevision(item)) {
      throw new Error(id + ' 缺少本空间匹配的 Staging 验证记录')
    }
    return item
  })
}

function checkDefects(items: WorkItem[]) {
  for (const item of items) {
    const open = item.defects.find(d => !['已验证', '已关闭', 'closed', 'resolved'].includes(d.status) &&
      (d.severity === 'P0' || d.severity === 'P1' || (d.blocking ?? !d.severity)))
    if (open) throw new Error(item.id + ' 存在未关闭阻塞缺陷 ' + open.id)
  }
}

export class ReleaseService {
  private active = false
  private preview?: ReleasePreview & { id: string; version: string }

  constructor(private store: LocalStateStore, private changed: (s: WorkbenchState) => void,
    private pool: WorkerPool, private busyItems: Set<string>, private env: (s: WorkbenchState) => Record<string, string>) {}

  get busy() { return this.active }

  private async exclusive<T>(ids: string[], fn: () => Promise<T>) {
    if (this.active || ids.some(id => this.busyItems.has(id))) throw new Error('已有发布或任务操作在执行')
    this.active = true
    ids.forEach(id => this.busyItems.add(id))
    try { return await fn() }
    finally {
      ids.forEach(id => this.busyItems.delete(id))
      this.active = false
    }
  }

  private save(next: WorkbenchState) {
    this.changed(this.store.saveRuntime(next))
  }

  private patch(id: string, patch: Partial<ReleasePlan>, workItems?: WorkItem[]) {
    const s = this.store.load()
    this.save({ ...s, workItems: workItems || s.workItems,
      releasePlans: s.releasePlans.map(p => p.id === id ? { ...p, ...patch } : p) })
  }

  private get(id: string) {
    const state = this.store.load()
    const plan = state.releasePlans.find(p => p.id === id)
    const space = state.spaces[state.spaceId]
    if (!space || !plan?.document || !plan.order || plan.spaceId !== space.id || state.isDemoData) {
      throw new Error('请使用本空间生成的正式上线计划')
    }
    return { state, plan, space }
  }

  async create(ids: string[], tag: string, single: boolean) {
    return this.exclusive(ids, async () => {
      validateTag(tag)
      const state = this.store.load()
      const space = state.spaces[state.spaceId]
      const items = getItems(state, ids)
      if (single && ids.length !== 1) throw new Error('单任务直发只能选择一个工作项')
      if (state.releasePlans.some(p => p.spaceId === space.id &&
          (p.tag === tag || p.itemIds.some(id => ids.includes(id))))) throw new Error('工作项或 Tag 已有关联计划')
      const inputs = planInputs(space, items)
      const id = 'REL-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + randomUUID().slice(0, 8)
      const result = await this.pool.run(state.aiEngine.maxConcurrentWorkers, () => draftPlan({
        contextDir: join(this.store.getRunsDir(), id), state, space, workItem: items[0], runId: id, stepIndex: 0,
        node: { id: 'release_plan', name: '生成上线计划表', type: 'release_pool', executor: 'analysis',
          adapter: '-', approvalMode: 'human', hasLoop: false, desc: '' },
        extraDirs: [], extraEnv: this.env(state), onLog: () => {}
      }, tag, inputs))
      const current = this.store.load()
      if (current.spaceId !== space.id || current.spaces[space.id]?.kbPath !== space.kbPath ||
          digest(planInputs(space, getItems(current, ids))) !== digest(inputs)) throw new Error('生成期间任务或空间发生变化')
      const plan: ReleasePlan = { ...result, spaceId: space.id, inputs: digest(inputs), id, tag, itemIds: ids,
        name: single ? '单任务直发 · ' + ids[0] : '批次上线 · ' + ids.length + ' 项',
        createdAt: new Date().toLocaleString(), adapter: space.defaultDeploy, status: 'pending_approval',
        mode: single ? 'single' : 'batch', steps: ['计划归档', '安全校验', '创建 Tag', '执行发布', '清理工作树']
          .map((name, i) => ({ name, done: i === 0 })) }
      writeKbFile(space.kbPath, planFile(id), result.document)
      this.save({ ...current, releasePlans: [plan, ...current.releasePlans],
        selectedPoolIds: current.selectedPoolIds.filter(k => !ids.includes(k)) })
      return id
    })
  }

  edit(id: string, previous: string, document: string) {
    const { plan, space } = this.get(id)
    if (this.active || plan.status !== 'pending_approval' || !document.trim()) throw new Error('仅可编辑待确认的非空计划')
    if (previous !== plan.document || previous !== readKbFile(space.kbPath, planFile(id))) throw new Error('计划已变化，请先核对磁盘版本')
    writeKbFile(space.kbPath, planFile(id), document)
    this.patch(id, { document })
    this.preview = undefined
  }

  discard(id: string) {
    const { plan, state } = this.get(id)
    if (this.active || plan.status !== 'pending_approval') throw new Error('仅可取消尚未执行的计划')
    this.save({ ...state, releasePlans: state.releasePlans.filter(p => p.id !== id) })
    this.preview = undefined
  }

  private async inspect(id: string, push: boolean) {
    const { state, plan, space } = this.get(id)
    if (!['pending_approval', 'failed'].includes(plan.status)) throw new Error('计划正在执行或已完成')
    if (plan.push !== undefined && plan.push !== push) throw new Error('重试必须保持原推送设置')
    validateTag(plan.tag)
    const items = getItems(state, plan.itemIds)
    checkDefects(items)
    const inputs = planInputs(space, items)
    if (digest(inputs) !== plan.inputs || readKbFile(space.kbPath, planFile(id)) !== plan.document) {
      throw new Error('任务资料或上线计划已变化，请核对后重新生成')
    }
    const names = new Set(items.flatMap(i => i.subtasks.map(s => s.repo)))
    if (!plan.order?.length || plan.order.length !== names.size || !plan.order.every(n => names.delete(n))) {
      throw new Error('计划仓库范围已变化')
    }
    const { plugin, endpoint } = requireAdapter(state, plan.adapter)
    const repos = []
    for (const name of plan.order) repos.push(await checkTarget(space, items, plan, name, push))
    const latest = this.get(id)
    if (digest(latest.plan) !== digest(plan) || latest.space.kbPath !== space.kbPath ||
        digest(latest.space.repos) !== digest(space.repos) ||
        digest(requireAdapter(latest.state, plan.adapter).plugin) !== digest(plugin) ||
        readKbFile(space.kbPath, planFile(id)) !== plan.document) {
      throw new Error('校验期间发布配置或计划已变更，请重新核对')
    }
    const targets = repos.map(r => r.target)
    const version = digest({ plan, plugin, repos, push, kb: space.kbPath })
    return { plan, space, repos, targets, version, plugin, endpoint }
  }

  async prepare(id: string, push: boolean): Promise<ReleasePreview> {
    return this.exclusive(this.get(id).plan.itemIds, async () => {
      this.preview = undefined
      const { targets, version } = await this.inspect(id, push)
      const preview = { targets, push, token: randomUUID() }
      this.preview = { ...preview, version, id }
      return preview
    })
  }

  async execute(id: string, token: string, typedTag: string) {
    return this.exclusive(this.get(id).plan.itemIds, async () => {
      const preview = this.preview
      this.preview = undefined
      if (!preview || preview.id !== id || preview.token !== token || typedTag !== this.get(id).plan.tag) {
        throw new Error('请重新校验并精确输入目标 Tag')
      }
      const { push } = preview
      const { plan, space, repos, targets, version, plugin, endpoint } = await this.inspect(id, push)
      if (version !== preview.version) throw new Error('发布版本、计划或适配器已变化，请重新校验')
      const steps = (count: number) => plan.steps.map((s, i) => ({ ...s, done: i < count }))
      const current = this.store.load()
      checkDefects(getItems(current, plan.itemIds))
      this.patch(id, { status: 'releasing', push, steps: steps(2), targets: targets.map(t => ({ ...t })), error: undefined })
      const logs = [...(plan.logs || [])]
      const log = (line: string) => {
        const message = plugin.config.token ? line.replaceAll(plugin.config.token, '[已隐藏]') : line
        logs.push(message.slice(-4000))
        if (logs.length > 300) logs.shift()
        this.patch(id, { logs: [...logs] })
      }
      try {
        log('全部仓库通过校验，开始执行 ' + plan.tag)
        for (const { target, cwd } of repos) {
          const tagObject = await createTag(cwd, plan, target)
          target.tagObject = tagObject
          this.patch(id, { targets: targets.map(t => ({ ...t })) })
          log(target.repo + ' · ' + plan.tag + ' → ' + target.commit)
        }
        if (push) {
          for (const { target, cwd } of repos) {
            await pushTag(cwd, plan.tag, target.tagObject!)
            log(target.repo + ' · 已推送 ' + plan.tag)
          }
        }
        this.patch(id, { steps: steps(3) })
        const latest = this.store.load()
        const items = getItems(latest, plan.itemIds)
        checkDefects(items)
        for (const { target } of repos) await checkTarget(space, items, { ...plan, targets }, target.repo, push)
        const dir = join(this.store.getRunsDir(), id)
        mkdirSync(dir, { recursive: true })
        const branchesFile = join(dir, 'release-targets.json')
        writeFileSync(branchesFile, JSON.stringify(targets, null, 2))
        log('触发生产发布 · ' + plugin.name)
        const result = await executeDeployAdapter({ adapterId: plugin.id, env: 'prod', endpoint, token: plugin.config.token,
          cwd: repos[0].cwd, branchesFile, onLog: log, extra: plugin.config.extra,
          signal: AbortSignal.timeout(Math.max(1, latest.aiEngine.nodeTimeoutMin || 20) * 60000),
          payload: { releaseId: id, planId: id, tag: plan.tag, itemIds: plan.itemIds, space: space.name, branches: targets } })
        if (!result.ok) throw new Error(result.error || '生产发布失败')
        log('生产发布完成 · ' + plan.tag)
        this.patch(id, { status: 'released', steps: steps(4) }, this.store.load().workItems.map(item =>
          plan.itemIds.includes(item.id) ? { ...item, env: 'prod', stageIdx: 9 } : item))
      } catch (error) {
        const message = String(error).replace(/(https?:\/\/)[^/\s@]+@/g, '$1***@')
        log(message)
        this.patch(id, { status: 'failed', error: logs[logs.length - 1] })
        throw new Error(logs[logs.length - 1])
      }
    })
  }

  async cleanup(id: string) {
    const { plan, space, state } = this.get(id)
    if (plan.status !== 'released') throw new Error('仅在生产发布成功后允许清理')
    return this.exclusive(plan.itemIds, async () => {
      const items = getItems(state, plan.itemIds, true)
      const cleaned = new Set(plan.cleaned)
      const failures: string[] = []
      for (const item of items) {
        for (const sub of item.subtasks) {
          if (cleaned.has(sub.worktree)) continue
          try {
            await cleanTask(space, item, sub, plan)
            cleaned.add(sub.worktree)
            this.patch(id, { cleaned: [...cleaned] })
          } catch (error) { failures.push(String(error)) }
        }
      }
      this.patch(id, { steps: plan.steps.map((s, i) => i === 4 ? { ...s, done: !failures.length } : s),
        error: failures.join('\n') || undefined })
      if (failures.length) throw new Error(failures.join('\n'))
    })
  }
}
