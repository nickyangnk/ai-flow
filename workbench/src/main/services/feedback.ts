import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type {
  FeedbackInput, FeedbackReport, FeedbackSettings, FeedbackSync, WorkbenchState, WorkItem
} from '../../shared/types'
import type { WorkflowEngine } from '../engine/workflow-engine'
import type { LocalStateStore } from './db-store'
import { writeKbFile } from './kb-service'

const filePattern = /^of-([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.json$/

function cleanInput(input: FeedbackInput): FeedbackInput {
  const { category, title, description } = input
  if (!['问题反馈', '功能建议', '体验改进'].includes(category) ||
      typeof title !== 'string' || !title.trim() || title.length > 100 || /[\r\n]/.test(title) ||
      typeof description !== 'string' || !description.trim() || description.length > 4000) {
    throw new Error('请填写有效的反馈类型、标题和详细说明。')
  }
  return { category, title: title.trim(), description: description.trim() }
}

async function writeReport(dir: string, report: FeedbackReport, delivered?: boolean): Promise<void> {
  const file = join(dir, 'of-' + report.id + '.json')
  const temp = file + '.' + randomUUID() + '.tmp'
  await writeFile(temp, JSON.stringify({ ...report, delivered }), { flag: 'wx' })
  await rename(temp, file)
}

async function readReports(dir: string, skip = new Set<string>()) {
  const reports: Array<FeedbackReport & { delivered: boolean }> = []
  let invalid = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const id = filePattern.exec(entry.name)?.[1]
    if (!entry.isFile() || !id || skip.has(id)) continue
    try {
      const file = join(dir, entry.name)
      if ((await stat(file)).size > 32768) throw new Error()
      const raw = JSON.parse(await readFile(file, 'utf8'))
      if (raw.id !== id || typeof raw.version !== 'string' || !/^[\w.+-]{1,64}$/.test(raw.version) ||
          typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt))) throw new Error()
      reports.push({ ...cleanInput(raw), id, createdAt: new Date(raw.createdAt).toISOString(),
        version: raw.version, delivered: raw.delivered === true })
    } catch {
      invalid++
    }
  }
  return { reports, invalid }
}

function target(state: WorkbenchState, config: FeedbackSettings) {
  const receiver = config.receiver
  if (!receiver || state.isDemoData) return
  const space = state.spaces[receiver.spaceId]
  const repo = space?.repos.find(r => r.localPath === receiver.repoPath && r.localPath)
  if (space && repo) return { space, repo }
}

async function verifyTarget(repoPath: string): Promise<void> {
  try {
    const pkg = JSON.parse(await readFile(join(repoPath, 'workbench', 'package.json'), 'utf8'))
    if (pkg.name !== 'orcaflow-workbench') throw new Error()
    await stat(join(repoPath, '.git'))
  } catch {
    throw new Error('请选择包含 workbench/package.json 的 ai-flow Git 仓库根目录。')
  }
}

function createItem(state: WorkbenchState, dest: NonNullable<ReturnType<typeof target>>, report: FeedbackReport): WorkItem {
  const { repo, space } = dest
  const id = 'FB-' + report.id.replaceAll('-', '').slice(0, 12).toUpperCase()
  const intakeDoc = [
    'OrcaFlow · ' + report.category, '版本：v' + report.version, '提交时间：' + report.createdAt,
    '反馈编号：' + report.id, '', '## 用户原文', report.description
  ].join('\n')
  return {
    id, feedback: { id: report.id, spaceId: space.id },
    type: report.category === '问题反馈' ? 'prod_defect' : 'task',
    source: 'OrcaFlow 用户反馈', title: report.title,
    stageIdx: 0, env: 'none', retryCount: 0, defects: [],
    intakeDoc, reqDoc: '', solDoc: '',
    subtasks: [{
      repo: repo.name, repoPath: repo.localPath, branch: 'feat/' + id.toLowerCase(),
      worktree: '', agent: state.aiEngine.defaultCliId, status: '待启动', tests: '待运行'
    }],
    kbLogs: [{ time: new Date().toTimeString().slice(0, 8), action: '反馈建单',
      file: 'items/' + id + '/00-intake.md', note: report.category + ' · v' + report.version }]
  }
}

export function autoStartBlock(state: WorkbenchState, config: FeedbackSettings): string | undefined {
  if (!config.receiver?.autoStart || state.activePreset !== 'L3' || !state.scanner.enabled) {
    return '自动启动需要同时开启反馈自动迭代、L3 与巡检。'
  }
  return automationBlock(state, config.receiver.spaceId)
}

export function automationBlock(state: WorkbenchState, spaceId: string): string | undefined {
  const ai = state.aiEngine
  if ([ai.analysisMode, ai.defaultMode, ai.reviewerMode].some(mode => mode !== 'api') ||
      [ai.analysisApiProviderId, ai.defaultApiProviderId, ai.reviewerApiProviderId].some(id =>
        !state.llmProviders.some(p => p.id === id && p.enabled && p.apiKey.trim() && p.model.trim() && p.baseUrl.trim()))) {
    return '后台自动迭代需要为分析、编码和审查配置可用的 LLM API。'
  }
  const key = state.spaces[spaceId]?.defaultWorkflowId || 'default-rd'
  const nodes = state.workflows[key]?.nodes || []
  const review = nodes.findIndex(n => n.type === 'gate' && n.policyKey === 'code_review')
  if (review < 0 || nodes.slice(0, review).some(n => n.type === 'action' || n.type === 'release_pool')) {
    return '默认工作流需在部署和发布前设置代码审核节点。'
  }
}

export class FeedbackService {
  private readonly localDir: string
  private syncing?: Promise<FeedbackSync>

  constructor(
    private store: LocalStateStore,
    private engine: Pick<WorkflowEngine, 'startRun'>,
    private publish: (state: WorkbenchState) => void,
    private version: string
  ) {
    this.localDir = store.getFeedbackDir()
  }

  private save(next: WorkbenchState): void {
    this.publish(this.store.save(next))
  }

  async configure(config: FeedbackSettings): Promise<void> {
    if (config.sharedDir && !isAbsolute(config.sharedDir)) throw new Error('请选择共享目录。')
    if (config.receiver) {
      if (!target(this.store.load(), config)) throw new Error('请在正式工作区绑定 OrcaFlow 仓库。')
      await verifyTarget(config.receiver.repoPath)
    }
    this.save({ ...this.store.load(), feedbackSettings: config })
  }

  async history() {
    await mkdir(this.localDir, { recursive: true })
    const { reports } = await readReports(this.localDir)
    return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async submit(input: FeedbackInput) {
    const report = { ...cleanInput(input), id: randomUUID(), createdAt: new Date().toISOString(), version: this.version }
    const dir = this.store.load().feedbackSettings?.sharedDir
    await mkdir(this.localDir, { recursive: true })
    await writeReport(this.localDir, report, false)
    if (dir) {
      try {
        await this.deliver(report, dir)
      } catch {
        return { id: report.id, warning: '已保存在本机，共享写入失败。请在「我的反馈」中重试。' }
      }
    }
    return { id: report.id }
  }

  async resend(id: string) {
    const dir = this.store.load().feedbackSettings?.sharedDir
    const report = (await this.history()).find(r => r.id === id)
    if (!dir || !report || report.delivered) throw new Error('没有可补发的记录或尚未选择共享目录。')
    await this.deliver(report, dir)
  }

  private async deliver(report: FeedbackReport, dir: string) {
    await writeReport(dir, report)
    await writeReport(this.localDir, report, true)
  }

  sync(): Promise<FeedbackSync> {
    if (!this.syncing) this.syncing = this.importReports().finally(() => { this.syncing = undefined })
    return this.syncing
  }

  private async importReports(): Promise<FeedbackSync> {
    const initial = this.store.load()
    const config = initial.feedbackSettings
    const result: FeedbackSync = { imported: 0, started: 0 }
    if (!config?.receiver) return result
    const dest = target(initial, config)
    if (!dest) throw new Error('维护端绑定已失效，请重新选择空间与仓库。')
    await verifyTarget(dest.repo.localPath)
    await mkdir(this.localDir, { recursive: true })
    const skip = new Set(initial.workItems.flatMap(w => w.feedback ? [w.feedback.id] : []))
    const batch = await readReports(this.localDir, skip)
    if (config.sharedDir) {
      for (const report of batch.reports) skip.add(report.id)
      try {
        const shared = await readReports(config.sharedDir, skip)
        batch.reports.push(...shared.reports)
        batch.invalid += shared.invalid
      } catch {
        result.warning = '共享目录不可用，仅同步了本机反馈。'
      }
    }
    if (batch.invalid) result.warning = '已跳过 ' + batch.invalid + ' 条无效反馈。'
    const block = autoStartBlock(initial, config)
    if (config.receiver.autoStart && block) result.warning = block
    for (const report of batch.reports.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const state = this.store.load()
      const current = target(state, config)
      const latest = state.feedbackSettings
      if (!current || latest?.sharedDir !== config.sharedDir ||
          latest.receiver?.spaceId !== config.receiver.spaceId ||
          latest.receiver.repoPath !== config.receiver.repoPath ||
          latest.receiver.autoStart !== config.receiver.autoStart) break
      const item = createItem(state, current, report)
      if (state.workItems.some(w => w.id === item.id || w.feedback?.id === report.id)) continue
      const auto = !block && !autoStartBlock(state, config) && state.policyMatrix.claim[item.type] === 'ai_auto'
      const active = Object.values(state.workflowRuns).filter(r => r.status === 'running').length
      if (auto && active >= state.aiEngine.maxConcurrentWorkers) {
        result.warning = '并发已满，剩余反馈将在下次巡检时继续处理。'
        break
      }
      writeKbFile(current.space.kbPath, item.kbLogs[0].file, '# ' + item.title + '\n\n' + item.intakeDoc)
      this.save({ ...state, workItems: [item, ...state.workItems] })
      result.imported++
      if (auto) {
        const run = await this.engine.startRun(item.id, current.space.defaultWorkflowId)
        if (run.ok) result.started++
        else result.warning = run.error || '启动失败，请从工作项重试。'
      }
    }
    return result
  }
}
