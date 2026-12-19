import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_WORKFLOWS, PRESET_MATRICES } from '../../../shared/seed'
import type { SubTask } from '../../../shared/types'
import { LocalStateStore } from '../../services/db-store'
import { FeedbackService } from '../../services/feedback'
import { readKbFile, writeKbFile } from '../../services/kb-service'
import { applyEdits, parseReview } from '../code-pipeline'
import { WorkflowEngine } from '../workflow-engine'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const text = (p: string) => readFileSync(p, 'utf8')
const review = { decision: 'approve', summary: '导出兼容，测试通过', scores: { req: 99, arch: 96, test: 98, safety: 97 },
  riskFlags: [], inlineFindings: [] }
const taskId = 'TASK-41'
const file = 'format.js'

function fixture(names = ['web', 'api']) {
  const root = mkdtempSync(join(tmpdir(), 'orcaflow-pipeline-'))
  roots.push(root)
  const store = new LocalStateStore(join(root, 'profile'))
  const state = store.load()
  const space = state.spaces[state.spaceId]
  space.repos = names.map(name => {
    const localPath = join(root, name)
    mkdirSync(join(localPath, 'workbench'), { recursive: true })
    writeFileSync(join(localPath, 'workbench/package.json'), '{"name":"orcaflow-workbench"}')
    writeFileSync(join(localPath, file), 'module.exports = "CSV"')
    writeFileSync(join(localPath, 'check.js'), 'console.log("tested",require("./format")); if (!require("./format").includes("XLSX")) process.exit(1)')
    git(localPath, 'init', '-q')
    git(localPath, 'config', 'user.email', 'fixture@example.org')
    git(localPath, 'config', 'user.name', 'Fixture')
    git(localPath, 'config', 'commit.gpgSign', 'false')
    git(localPath, 'add', '.')
    git(localPath, 'commit', '-qm', 'base')
    return { localPath, name, highRisk: false, testCommand: 'node check.js' }
  })
  state.activePreset = 'L3'
  state.policyMatrix = PRESET_MATRICES.L3
  state.scanner.enabled = true
  state.guardrails.enforceHeterogeneousReview = true
  state.aiEngine.defaultMode = state.aiEngine.analysisMode = state.aiEngine.reviewerMode = 'api'
  const coder = { ...state.llmProviders[0], apiKey: 'test', baseUrl: 'http://127.0.0.1:1', model: 'writer', enabled: true }
  state.llmProviders = [coder, { ...coder, id: 'independent', model: 'critic' }]
  state.aiEngine.reviewerApiProviderId = 'independent'
  const wf = state.workflows['default-rd']
  wf.nodes = wf.nodes.slice(0, 6)
  const plan = names.map(repo => ({ repo, summary: '补充 XLSX', targetFiles: [file, 'notes.md'], estimatedRisk: 'low' }))
  state.workItems = [{ id: taskId, title: '支持 XLSX', type: 'task', source: '本地验收', stageIdx: 0, env: 'none', retryCount: 0,
    defects: [], kbLogs: [], intakeDoc: '保留 CSV', reqDoc: '', solDoc: '', subtasks: [] }]
  store.save(state)
  const prompts: Array<{ repo: string; feedbackNote: string; sources: Record<string,string> }> = []
  const reviews: string[] = []
  const diagnoses: unknown[] = []
  const releaseInputs: string[] = []
  const options = { low: false, reject: false, block: false, first: true, testFail: false,
    diagnosis: 'code_issue', conflict: undefined as unknown, invalid: '', order: names }
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    const prompt = body.messages[1].content
    const reply = (answer: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
    if (body.messages[0].content.includes('生成变更摘要')) {
      releaseInputs.push(prompt)
      return reply(options.invalid === 'summary' ? {} :
        { scope: '支持两种导出格式', reason: '原来只提供 CSV', impact: '导出入口', database: '无数据库变更' })
    }
    if (body.messages[0].content.includes('生成上线计划表')) {
      releaseInputs.push(prompt)
      return reply({ order: options.order, scope: '支持 XLSX', dependencies: '核对依赖', verification: '检查导出', rollback: '恢复旧版本' })
    }
    if (body.messages[0].content.includes('失败归因专家')) {
      diagnoses.push(prompt)
      return reply({ kind: options.diagnosis, reason: '环境日志显示格式不匹配', advice: '保留 CSV 并修复格式',
        kbConflict: options.conflict })
    }
    if (body.model === 'critic') {
      reviews.push(prompt)
      return reply({ ...review, scores: options.low ? { ...review.scores, safety: 1 } : review.scores,
        decision: options.reject ? 'reject' : 'approve',
        inlineFindings: options.reject ? [{ repo: names[0], file, line: 1, severity: 'major', comment: '检查兼容' }] : [] })
    }
    if (!prompt.startsWith('{')) return reply({ reqDoc: '保留 CSV', solDoc: '加入 XLSX', subtasksPlan: plan })
    const data = JSON.parse(prompt)
    prompts.push(data)
    if (options.block) return new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('cancel'))))
    const attempt = prompts.filter(p => p.repo === data.repo).length
    return reply({ edits: [{ file, before: data.sources[file], after: options.testFail && attempt === 1 ?
      'module.exports = "CSV"' : 'module.exports = "CSV,XLSX"' },
      { file: 'notes.md', before: data.sources['notes.md'] || '', after: options.first ? 'v' + attempt : 'v2' }] })
  })
  const engine = new WorkflowEngine(store, { onStateChanged() {}, onRunLog() {}, onGuiLeaseChanged() {} })
  const item = () => store.load().workItems[0]
  const run = () => store.load().workflowRuns[item().id]
  const wait = async (status: string) => {
    const start = Date.now()
    while (run()?.status !== status && Date.now() - start < 45000) {
      if (run()?.status === 'failed' && status !== 'failed') throw new Error(run().lastError)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    expect(run().status, run()?.lastError).toBe(status)
  }
  const decide = (action: 'approve' | 'reject') => engine.resumeGate({ workItemId: item().id, action, comment: '保留兼容性' })
  return { state, store, space, wf, engine, prompts, reviews, options, item, run, wait, decide, root, diagnoses, releaseInputs }
}

describe('M4 multi-repository workflow', () => {
  it('uses isolated Git worktrees, real tests, scoped rework, reviewed commits and guarded withdrawal', async () => {
    const f = fixture()
    f.options.reject = true
    f.wf.nodes[5].approvalMode = 'human'
    await f.engine.startRun(taskId)
    await f.wait('paused_human')
    expect(f.run().review?.inlineFindings[0].comment).toBe('检查兼容')
    expect(f.reviews[0]).toContain('diff --git a/notes.md')
    expect(f.reviews[0]).toContain('tested CSV,XLSX')
    const mapping = JSON.parse(readKbFile(f.space.kbPath, 'items/' + taskId + '/03-branches.json'))
    for (const [i, sub] of f.item().subtasks.entries()) {
      expect(mapping.subtasks[i].worktree).toBe(sub.worktree)
      expect(git(sub.worktree, 'branch', '--show-current')).toBe('feat/task-41-' + sub.repo)
      expect(text(sub.testResult!.log)).toContain('exit=0')
      expect(git(sub.repoPath!, 'status', '--porcelain')).toBe('')
      expect(git(sub.worktree, 'diff', '--cached')).toBe('')
    }
    const c = { id: 'c1', itemId: taskId, repo: 'web', file, line: 1, text: '仅前端备注' }
    f.store.load().inlineComments = [c, { ...c, id: 'c2', itemId: 'other', text: '不应发送' }]
    f.options.first = f.options.reject = false
    expect((await f.decide('reject')).ok).toBe(true)
    await f.wait('paused_human')
    expect(f.prompts).toHaveLength(4)
    expect(f.prompts.filter(p => p.repo === 'web')[1].feedbackNote).toContain('仅前端备注')
    expect(f.prompts.filter(p => p.repo === 'api')[1].feedbackNote).not.toContain('仅前端备注')
    expect(text(join(f.run().contextDir, 'feedback.json'))).not.toContain('不应发送')
    expect(f.store.load().inlineComments).toHaveLength(1)
    expect((await f.decide('approve')).ok).toBe(true)
    await f.wait('completed')
    for (const sub of f.item().subtasks) {
      expect(git(sub.worktree, 'rev-parse', 'HEAD')).toBe(sub.commitId)
      expect(text(join(sub.worktree, 'notes.md'))).toBe('v2')
    }
    const dirty = join(f.item().subtasks[1].worktree, 'notes.md')
    writeFileSync(dirty, 'someone else')
    expect((await f.engine.withdraw(taskId)).ok).toBe(false)
    expect(text(dirty)).toBe('someone else')
    writeFileSync(dirty, 'v2')
    f.store.load().releasePlans = [{ id: 'r1', itemIds: [taskId, 'other'], status: 'pending_approval', name: 'r',
      mode: 'batch', tag: 'v1', adapter: 'local', createdAt: '', rollbackPlan: '', steps: [] }]
    expect(await f.engine.withdraw(taskId)).toEqual({ ok: true })
    expect(f.store.load().releasePlans[0].itemIds).toEqual(['other'])
    for (const sub of f.item().subtasks) expect(git(sub.worktree, 'rev-parse', 'HEAD')).toBe(sub.baseCommit)
  }, 120000)

  it('routes feedback through intake, real Git and tests, requires manual approval, and rejects stale changes', async () => {
    const f = fixture(['ai-flow'])
    f.state.workItems = []
    const service = new FeedbackService(f.store, f.engine, () => {}, '0.1.0')
    await service.configure({ sharedDir: '', receiver: { spaceId: f.space.id, repoPath: f.space.repos[0].localPath, autoStart: true } })
    await service.submit({ category: '功能建议', title: '导出表格', description: '保留 CSV，增加 XLSX 导出' })
    await service.sync()
    await f.wait('paused_human')
    expect(f.run().review?.engine).toBe('api:critic')
    expect(f.store.load().approvals[0].stopTag).toContain('自身迭代')
    writeFileSync(join(f.item().subtasks[0].worktree, file), 'later')
    await expect(f.decide('approve')).rejects.toThrow('不一致')
  }, 60000)

  it('requires independent review and successful tests even under L3', async () => {
    const f = fixture(['web'])
    f.state.llmProviders[1].model = 'writer'
    f.space.repos[0].testCommand = 'node -e "process.exit(3)"'
    await f.engine.startRun(taskId)
    await f.wait('paused_human')
    expect(f.run().review?.summary).toContain('相同模型')
    expect(f.reviews).toHaveLength(0)
    expect(f.item().subtasks[0].testResult?.exitCode).toBe(3)
    expect((await f.decide('approve')).ok).toBe(false)
    f.store.load().llmProviders[1].model = 'critic'
    await f.engine.retryCurrentNode(taskId)
    await f.wait('paused_human')
    await expect(f.decide('approve')).rejects.toThrow('测试失败')
  }, 60000)

  it('stops low scores and can re-review to auto-commit after an L3 pass', async () => {
    const f = fixture(['web'])
    f.options.low = true
    await f.engine.startRun(taskId)
    await f.wait('paused_human')
    expect(f.store.load().approvals[0].stopType).toBe('low_confidence')
    f.options.low = false
    await f.engine.retryCurrentNode(taskId)
    await f.wait('completed')
    expect(f.item().subtasks[0].commitId).toBeTruthy()
  }, 60000)

  it('resumes a failed push without creating duplicate commits, using only a local bare remote', async () => {
    const f = fixture(['web'])
    f.state.aiEngine.autoPush = true
    const remote = join(f.root, 'origin.git')
    git(f.space.repos[0].localPath, 'remote', 'add', 'origin', remote)
    await f.engine.startRun(taskId)
    await f.wait('failed')
    const sub = f.item().subtasks[0]
    expect(sub.commitId).toBeTruthy()
    expect(sub.pushed).toBeFalsy()
    git(f.root, 'init', '-q', '--bare', remote)
    await f.engine.retryCurrentNode(taskId)
    await f.wait('completed')
    expect(f.item().subtasks[0].pushed).toBe(true)
    expect(git(remote, 'rev-parse', sub.branch)).toBe(sub.commitId)
    expect(git(sub.worktree, 'rev-list', '--count', 'HEAD')).toBe('2')
    expect((await f.engine.withdraw(taskId)).ok).toBe(false)
  }, 60000)

  it('requires a human on a high-risk path detected in the actual Diff', async () => {
    const f = fixture(['web'])
    f.state.guardrails.highRiskPattern = 'notes.md'
    f.wf.nodes = f.wf.nodes.filter(n => n.policyKey !== 'solution' && n.policyKey !== 'requirement' && n.id !== 'analyze')
    f.state.workItems[0].subtasks = [{ repo: 'web', branch: 'feat/task-41-web', worktree: '', agent: 'api', tests: '',
      status: '', targetFiles: [file, 'notes.md'] }]
    await f.engine.startRun(taskId)
    await f.wait('paused_human')
    expect(f.store.load().approvals[0].stopTag).toContain('高危路径')
    expect(f.run().review?.decision).toBe('approve')
    expect(f.item().subtasks[0].commitId).toBeUndefined()
  }, 60000)

  it('aborts running calls and prevents queued workers from writing after an emergency stop', async () => {
    const f = fixture()
    f.state.aiEngine.maxConcurrentWorkers = 1
    f.options.block = true
    await f.engine.startRun(taskId)
    await vi.waitFor(() => expect(f.prompts).toHaveLength(1), { timeout: 30000 })
    expect(f.engine.pauseRun(taskId).ok).toBe(true)
    await vi.waitFor(() => expect(f.engine.getWorkerStats().active).toBe(0))
    expect(f.run().status).toBe('paused_human')
    expect(f.prompts).toHaveLength(1)
    expect(existsSync(join(f.item().subtasks[0].worktree, 'notes.md'))).toBe(false)
  }, 45000)

  it('rejects invalid scores, nonexistent line references and edits outside the approved files', () => {
    expect(() => parseReview({ ...review, scores: { ...review.scores, safety: 200 } }, 'x', [])).toThrow()
    expect(() => parseReview({ ...review, inlineFindings: [{}] }, 'x', [])).toThrow()
    expect(() => applyEdits({} as SubTask, new Map(), [{ file: '../x', before: '', after: 'x' }])).toThrow()
  })
})

function verificationFixture(names = ['web']) {
  const f = fixture(names)
  const nodes = DEFAULT_WORKFLOWS['default-rd'].nodes
  f.wf.nodes = structuredClone(nodes)
  f.space.defaultDeploy = 'shell'
  const plugin = f.state.plugins.find(p => p.id === 'shell')!
  plugin.config.endpoint = 'node -e "console.log(process.env.ORCA_ENV, process.env.ORCA_WORK_ITEM)"'
  const verify = (action: 'verified' | 'bug', engine = f.engine) => engine.verify({
    action, itemId: f.item().id, runId: f.run().runId, execId: f.run().verification!.execId,
    description: '导出文件的表头缺失'
  })
  const waitEnv = async (env: string) => {
    await f.wait('waiting_signal')
    expect(f.run().verification?.env).toBe(env)
    expect(f.item().env).toBe(env)
    expect(text(f.run().verification!.log)).toContain(env + ' ' + f.item().id)
  }
  return { ...f, plugin, verify, waitEnv }
}

describe('M5 verification and defect handling', () => {
  it('splits the legacy default rollout once and preserves a custom adapter', () => {
    const f = verificationFixture()
    const index = f.wf.nodes.findIndex(n => n.id === 'deploy_dev')
    f.wf.nodes.splice(index, 3, { ...f.wf.nodes[index], id: 'deploy_dev_test', env: undefined, adapter: 'shell' })
    f.store.save(f.state)
    const profile = join(f.root, 'profile')
    for (let i = 0; i < 2; i++) {
      const store = new LocalStateStore(profile)
      const state = store.load()
      const nodes = state.workflows['default-rd'].nodes.filter(n => n.type === 'action')
      expect(nodes.map(n => n.env)).toEqual(['dev', 'test', 'staging'])
      expect(nodes.every(n => n.adapter === 'shell' && n.hasLoop)).toBe(true)
      store.save(state)
    }
  })

  it('blocks an inactive adapter and rechecks the original diff after a deployment-only manual fix', async () => {
    const f = verificationFixture()
    f.plugin.connected = false
    f.state.guardrails.maxAutoRetries = 1
    await f.engine.startRun(taskId)
    await f.wait('failed')
    expect(f.run().lastError).toContain('集成与插件')
    expect(f.item().defects).toHaveLength(0)
    const original = f.item().subtasks[0].commitId
    const plugin = f.store.load().plugins.find(p => p.id === 'shell')!
    const command = plugin.config.endpoint
    plugin.connected = true
    plugin.config.endpoint = 'node -e "process.exit(1)"'
    expect((await f.engine.retryCurrentNode(taskId)).ok).toBe(true)
    await f.wait('paused_escalated')
    f.store.load().plugins.find(p => p.id === 'shell')!.config.endpoint = command
    expect((await f.engine.retryCurrentNode(taskId)).ok).toBe(true)
    await f.waitEnv('dev')
    expect(f.item().subtasks[0].commitId).toBe(original)
    expect(f.prompts).toHaveLength(1)
    expect(f.reviews).toHaveLength(2)
    expect(f.reviews[1]).toContain('CSV,XLSX')
  }, 90000)

  it('requires a distinct verification for every environment and persists the wait across restart', async () => {
    const f = verificationFixture()
    await f.engine.startRun(taskId)
    await f.waitEnv('dev')
    const stale = { action: 'verified' as const, itemId: taskId, runId: f.run().runId, execId: f.run().verification!.execId }
    expect((await f.engine.retryCurrentNode(taskId)).ok).toBe(false)
    const reopened = new LocalStateStore(join(f.root, 'profile'))
    const events: string[] = []
    const engine = new WorkflowEngine(reopened, { onStateChanged() {}, onGuiLeaseChanged() {}, onRunLog(e) { events.push(e.text) } })
    engine.recoverRunsOnBoot()
    const run = () => reopened.load().workflowRuns[taskId]
    expect(run().status).toBe('waiting_signal')
    expect(engine.verify(stale).ok).toBe(true)
    expect(engine.verify(stale).ok).toBe(false)
    for (const env of ['test', 'staging']) {
      await vi.waitFor(() => expect(run().status, run().lastError).toBe('waiting_signal'), { timeout: 15000 })
      expect(events.some(t => t.includes(env + ' ' + taskId))).toBe(true)
      expect(engine.verify(stale).ok).toBe(false)
      expect(run().verification?.env).toBe(env)
      expect(engine.verify({ ...stale, execId: run().verification!.execId }).ok).toBe(true)
    }
    await vi.waitFor(() => expect(run().status, run().lastError).toBe('completed'), { timeout: 15000 })
    expect(reopened.load().workItems[0].env).toBe('ready_prod')
  }, 90000)

  it('classifies failed unit tests before review and repairs in the same checkout', async () => {
    const f = verificationFixture()
    f.options.testFail = true
    await f.engine.startRun(taskId)
    await f.waitEnv('dev')
    expect(f.diagnoses).toHaveLength(1)
    expect(f.diagnoses[0]).toContain('exit=1')
    expect(f.prompts[1].feedbackNote).toContain('保留 CSV 并修复格式')
    expect(f.reviews).toHaveLength(1)
    expect(f.item().defects[0]).toMatchObject({ diagnosis: 'code_issue', status: '已验证' })
    expect(readKbFile(f.space.kbPath, 'items/' + taskId + '/04-defects.md')).toContain('code_issue')
  }, 90000)

  it('routes reported requirement issues with images to a KB decision, then re-tests and reviews a new commit', async () => {
    const f = verificationFixture()
    const target = '_meta/export.md'
    writeKbFile(f.space.kbPath, target, '仅 CSV')
    f.options.diagnosis = 'requirement_issue'
    f.options.conflict = { targetFile: target, summary: '规则遗漏', updatedDocContent: 'CSV 和 XLSX 都支持表头' }
    await f.engine.startRun(taskId)
    await f.waitEnv('dev')
    const original = f.item().subtasks[0]
    const images = ['1', '2'].map(id => ({ id, name: id + '.png', path: '', dataUrl: 'data:image/png;base64,aGVsbG8=' }))
    expect(f.engine.verify({ action: 'bug', itemId: taskId, runId: f.run().runId, execId: f.run().verification!.execId,
      description: '缺少表头', attachments: images }).ok).toBe(true)
    await f.wait('paused_human')
    expect(f.store.load().approvals[0]).toMatchObject({ gateKind: 'kb_conflict_fix', kbConflict: { oldLines: ['仅 CSV'] } })
    expect(f.diagnoses[0]).toHaveLength(3)
    expect(JSON.stringify(f.diagnoses)).toContain('image_url')
    expect(readKbFile(f.space.kbPath, target)).toBe('仅 CSV')
    expect((await f.decide('approve')).ok).toBe(true)
    await f.waitEnv('dev')
    expect(f.prompts[1].feedbackNote).toContain('CSV 和 XLSX 都支持表头')
    expect(readKbFile(f.space.kbPath, target)).toBe('CSV 和 XLSX 都支持表头')
    expect(f.reviews).toHaveLength(2)
    expect(f.item().subtasks[0].worktree).toBe(original.worktree)
    expect(f.item().subtasks[0].baseCommit).toBe(original.commitId)
    expect(f.verify('verified').ok).toBe(true)
    await f.waitEnv('test')
    expect(f.item().defects[0].status).toBe('已验证')
    expect(f.run().retryCounters.deploy_dev).toBe(0)
  }, 100000)

  it('stops three consecutive deployment failures, then tests a manual fix without invoking the coder', async () => {
    const f = verificationFixture()
    f.plugin.config.endpoint = 'node -e "console.error(789);process.exit(3)"'
    await f.engine.startRun(taskId)
    await f.wait('paused_escalated')
    expect(f.run().retryCounters.deploy_dev).toBe(3)
    expect(f.diagnoses).toHaveLength(2)
    expect(f.diagnoses[0]).toContain('789')
    expect(f.item().defects).toHaveLength(3)
    expect(f.prompts).toHaveLength(3)
    expect(f.store.load().approvals[0].gateKind).toBe('escalated')
    writeFileSync(join(f.item().subtasks[0].worktree, 'notes.md'), 'manual fix')
    f.store.load().plugins.find(p => p.id === 'shell')!.config.endpoint = 'node -e "console.log(process.env.ORCA_ENV, process.env.ORCA_WORK_ITEM)"'
    expect((await f.engine.retryCurrentNode(taskId)).ok).toBe(true)
    await f.waitEnv('dev')
    expect(f.prompts).toHaveLength(3)
    expect(f.reviews).toHaveLength(4)
    expect(f.run().retryCounters.deploy_dev).toBe(0)
    expect(text(join(f.item().subtasks[0].worktree, 'notes.md'))).toBe('manual fix')
  }, 120000)
})

async function stage(f: ReturnType<typeof verificationFixture>) {
  expect((await f.engine.startRun(f.item().id)).ok).toBe(true)
  for (const env of ['dev', 'test', 'staging']) {
    await f.waitEnv(env)
    expect(f.verify('verified').ok).toBe(true)
  }
}

function mergeTask(f: ReturnType<typeof verificationFixture>) {
  for (const s of f.item().subtasks) {
    const repo = f.store.load().spaces[f.space.id].repos.find(r => r.name === s.repo)!
    repo.defaultBranch = git(repo.localPath, 'branch', '--show-current')
    git(repo.localPath, 'merge', '--ff-only', s.branch)
  }
}

describe('M6 release management', () => {
  it('uses reviewed Git history, retries incomplete summaries and guards each approval before tagging', async () => {
    const f = verificationFixture()
    f.options.invalid = 'summary'
    writeKbFile(f.space.kbPath, 'items/' + taskId + '/04-defects.md', '修复导出表头')
    await stage(f)
    await f.wait('failed')
    expect(f.run().lastError).toContain('scope')
    expect(f.item().env).not.toBe('ready_prod')
    expect(f.item().stageIdx).toBe(7)
    f.options.invalid = ''
    expect((await f.engine.retryCurrentNode(taskId)).ok).toBe(true)
    await f.wait('completed')
    const summary = JSON.parse(f.releaseInputs[0])
    expect(summary.repos[0].stat).toContain(file)
    expect(summary.repos[0].log).toContain(taskId)
    expect(summary).toMatchObject({ requirement: '保留 CSV', solution: f.item().solDoc, defects: '修复导出表头' })
    expect(summary.solution).toContain('仓库拆分计划')
    const sub = f.item().subtasks[0]
    const repo = sub.repoPath!
    const service = f.engine.releases
    f.store.load().spaces[f.space.id].repos[0].defaultBranch = git(repo, 'branch', '--show-current')
    const tag = 'v1.0.0'
    await expect(service.create([taskId], '-f', true)).rejects.toThrow('Tag')
    f.options.order = ['missing']
    await expect(service.create([taskId], tag, true)).rejects.toThrow('仓库顺序')
    f.options.order = ['web']
    const id = await service.create([taskId], tag, true)
    const path = 'releases/' + id + '/release-plan.md'
    const doc = readKbFile(f.space.kbPath, path)
    expect(doc).toContain('恢复旧版本')
    expect(f.releaseInputs.at(-1)).toContain(sub.commitId)
    service.edit(id, doc, doc + '\n人工补充')
    expect(readKbFile(f.space.kbPath, path)).toContain('人工补充')
    expect(() => service.edit(id, doc, '覆盖')).toThrow('计划已变化')
    await expect(service.prepare(id, false)).rejects.toThrow('合入')
    mergeTask(f)
    f.item().defects.push({ id: 'P1', env: 'test', title: '阻塞', status: '未修复', time: '', severity: 'P1' })
    await expect(service.prepare(id, false)).rejects.toThrow('阻塞缺陷')
    f.item().defects[0].status = '已验证'
    const preview = await service.prepare(id, false)
    await expect(service.execute(id, preview.token, tag + ' ')).rejects.toThrow('精确')
    const newer = await service.prepare(id, false)
    const dirty = join(sub.worktree, 'notes.md')
    writeFileSync(dirty, 'unreviewed')
    await expect(service.execute(id, newer.token, tag)).rejects.toThrow('未提交')
    expect(git(repo, 'tag')).toBe('')
    writeFileSync(dirty, 'v1')
    git(repo, 'tag', tag)
    await expect(service.prepare(id, false)).rejects.toThrow('Tag 冲突')
    await expect(service.cleanup(id)).rejects.toThrow('成功')
    service.discard(id)
    expect(f.store.load().releasePlans).toHaveLength(0)
  }, 120000)

  it('retries an interrupted multi-repo deployment with the same annotated tags, without unsafe cleanup', async () => {
    const f = verificationFixture(['web', 'api'])
    await stage(f)
    await f.wait('completed')
    mergeTask(f)
    f.options.order = ['api', 'web']
    const tag = 'v2.0.0'
    const service = f.engine.releases
    const id = await service.create([taskId], tag, true)
    const shell = () => f.store.load().plugins.find(p => p.id === 'shell')!
    shell().config.endpoint = 'node -e "console.log(456);process.exit(2)"'
    const preview = await service.prepare(id, false)
    expect(preview.targets.map(t => t.repo)).toEqual(['api', 'web'])
    const executing = service.execute(id, preview.token, tag)
    await expect(service.execute(id, preview.token, tag)).rejects.toThrow('执行')
    await expect(executing).rejects.toThrow('Shell')
    const plan = () => f.store.load().releasePlans[0]
    expect(plan().status).toBe('failed')
    expect(plan().logs?.join(' ')).toContain('456')
    expect(f.item().env).toBe('ready_prod')
    expect((await f.engine.withdraw(taskId)).ok).toBe(false)
    const refs = f.item().subtasks.map(s => git(s.repoPath!, 'rev-parse', 'refs/tags/' + tag))
    shell().config.endpoint = 'node -e "console.log(process.env.ORCA_ENV,process.env.ORCA_TAG,process.env.ORCA_RELEASE_ID)"'
    await service.execute(id, (await service.prepare(id, false)).token, tag)
    expect(plan().logs?.join(' ')).toContain('prod ' + tag + ' ' + id)
    expect(plan().status).toBe('released')
    expect(f.item().env).toBe('prod')
    for (const [i, s] of f.item().subtasks.entries()) {
      expect(git(s.repoPath!, 'cat-file', '-t', tag)).toBe('tag')
      expect(git(s.repoPath!, 'rev-parse', tag)).toBe(refs[i])
      expect(git(s.repoPath!, 'rev-parse', tag + '^{}')).toBe(s.commitId)
    }
    const [web, api] = f.item().subtasks
    writeFileSync(join(web.worktree, 'notes.md'), 'private')
    await expect(service.cleanup(id)).rejects.toThrow('未提交')
    expect(existsSync(api.worktree)).toBe(false)
    expect(text(join(web.worktree, 'notes.md'))).toBe('private')
    writeFileSync(join(web.worktree, 'notes.md'), 'v1')
    const ignored = join(web.worktree, 'scratch.local')
    writeFileSync(join(web.repoPath!, '.git/info/exclude'), 'scratch.local\n')
    writeFileSync(ignored, 'local settings')
    await expect(service.cleanup(id)).rejects.toThrow('被忽略')
    expect(text(ignored)).toBe('local settings')
    rmSync(ignored)
    await service.cleanup(id)
    expect(existsSync(web.worktree)).toBe(false)
    expect(plan().cleaned).toHaveLength(2)
    expect(git(web.repoPath!, 'branch', '--list', web.branch)).toContain(web.branch)
  }, 180000)

  it('aggregates two staged tasks into one plan and pushes only the confirmed tag to a local bare origin', async () => {
    const f = verificationFixture()
    const second = { ...f.item(), id: 'TASK-42', title: '第二次导出优化' }
    await stage(f)
    await f.wait('completed')
    mergeTask(f)
    f.store.load().workItems.unshift(second)
    await stage(f)
    await f.wait('completed')
    mergeTask(f)
    const repo = f.item().subtasks[0].repoPath!
    const origin = join(f.root, 'origin.git')
    git(f.root, 'init', '-q', '--bare', origin)
    git(repo, 'remote', 'add', 'origin', origin)
    git(repo, 'tag', 'unrelated')
    const service = f.engine.releases
    const id = await service.create([taskId, second.id], 'v3.0.0', false)
    expect(f.store.load().releasePlans[0].document).toContain(second.id)
    expect(f.store.load().releasePlans[0].document).toContain(taskId)
    const preview = await service.prepare(id, true)
    expect(preview.targets).toHaveLength(1)
    await service.execute(id, preview.token, 'v3.0.0')
    expect(git(origin, 'tag')).toBe('v3.0.0')
    expect(f.store.load().workItems.map(item => item.env)).toEqual(['prod', 'prod'])
    await service.cleanup(id)
    expect(f.store.load().releasePlans[0].cleaned).toHaveLength(2)
  }, 180000)
})
