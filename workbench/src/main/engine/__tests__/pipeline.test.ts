import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESET_MATRICES } from '../../../shared/seed'
import type { SubTask } from '../../../shared/types'
import { LocalStateStore } from '../../services/db-store'
import { FeedbackService } from '../../services/feedback'
import { readKbFile } from '../../services/kb-service'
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
  const options = { low: false, reject: false, block: false, first: true }
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    const prompt = body.messages[1].content
    const reply = (answer: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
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
    return reply({ edits: [{ file, before: data.sources[file], after: 'module.exports = "CSV,XLSX"' },
      { file: 'notes.md', before: data.sources['notes.md'] || '', after: options.first ? 'v1' : 'v2' }] })
  })
  const engine = new WorkflowEngine(store, { onStateChanged() {}, onRunLog() {}, onGuiLeaseChanged() {} })
  const item = () => store.load().workItems[0]
  const run = () => store.load().workflowRuns[item().id]
  const wait = async (status: string) => {
    const start = Date.now()
    while (run()?.status !== status && Date.now() - start < 45000) {
      if (run()?.status === 'failed') throw new Error(run().lastError)
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    expect(run().status, run()?.lastError).toBe(status)
  }
  const decide = (action: 'approve' | 'reject') => engine.resumeGate({ workItemId: item().id, action, comment: '保留兼容性' })
  return { state, store, space, wf, engine, prompts, reviews, options, item, run, wait, decide, root }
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
