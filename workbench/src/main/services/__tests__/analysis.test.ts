import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tencentDocLinks } from '../../../shared/intake'
import { PRESET_MATRICES } from '../../../shared/seed'
import type { RepoConfig } from '../../../shared/types'
import { WorkflowEngine } from '../../engine/workflow-engine'
import { parseConflict, parseSubtasksPlan } from '../analysis'
import { LocalStateStore } from '../db-store'
import { readKbFile, writeKbFile } from '../kb-service'
import { indexRepo } from '../repo-indexer'

const dirs: string[] = []
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'orcaflow-m3-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function gitRepo(name: string): RepoConfig {
  const localPath = join(temp(), 'repo')
  mkdirSync(localPath)
  execFileSync('git', ['init', '-q'], { cwd: localPath })
  writeFileSync(join(localPath, 'package.json'), JSON.stringify({ name, scripts: { test: 'vitest' }, token: 'never-send' }))
  mkdirSync(join(localPath, 'src'))
  writeFileSync(join(localPath, 'src/main.ts'), 'export {}')
  return { name, localPath, highRisk: false }
}

const target = '_meta/architecture.md'
const baseline = '# 导出规范\n仅限 CSV\n无需审批\n'
const revised = baseline.replace('仅限 CSV', '支持 CSV 和 XLSX')
const plan = [
  { repo: 'web', summary: '格式选择', targetFiles: ['src/main.ts'], estimatedRisk: 'low' },
  { repo: 'api', summary: '生成文件', targetFiles: ['src/export.ts'], estimatedRisk: 'medium' }
]
const answer = {
  reqDoc: '# 增加 XLSX 导出', solDoc: '# 前后端联调',
  subtasksPlan: plan,
  kbConflict: { targetFile: target, summary: '导出格式发生改变', oldLines: ['不可信的原文'], updatedDocContent: revised }
}
const link = 'https://docs.qq.com/doc/abcdef?tab=123'
const id = 'TASK-M3'
const folder = 'items/' + id + '/'
const approve = { workItemId: id, action: 'approve' as const, comment: '' }

function setup(response: unknown = answer) {
  const store = new LocalStateStore(temp())
  const state = store.load()
  const space = state.spaces[state.spaceId]
  space.repos = [gitRepo('web'), gitRepo('api')]
  const wf = state.workflows['default-rd']
  // Stop after the two approval gates. No coding or deployment in these tests.
  wf.nodes = wf.nodes.slice(0, 4)
  state.aiEngine.analysisMode = 'api'
  Object.assign(state.llmProviders[0], { apiKey: 'test-only', enabled: true, baseUrl: 'http://127.0.0.1:1' })
  state.workItems = [{
    id, title: '增加 XLSX 导出', type: 'task', source: '手动新建', stageIdx: 0, env: 'none',
    retryCount: 0, intakeDoc: '初始内容', reqDoc: '', solDoc: '', defects: [], kbLogs: [], subtasks: []
  }]
  store.save(state)
  writeKbFile(space.kbPath, target, baseline)
  writeKbFile(space.kbPath, folder + '00-intake.md', '导出需求：' + link)
  const prompts: string[] = []
  const replies = [response, { ...answer, kbConflict: null }]
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    prompts.push(String(init.body))
    return Response.json({ choices: [{ message: { content: JSON.stringify(replies.shift()) } }] })
  })
  const engine = new WorkflowEngine(store, { onStateChanged() {}, onRunLog() {}, onGuiLeaseChanged() {} })
  const run = () => store.load().workflowRuns[id]
  const gate = () => store.load().approvals[0]
  const read = (file: string) => readKbFile(space.kbPath, file)
  const waitFor = async (status: string) => {
    await vi.waitFor(() => expect(run()?.status).toBe(status), { timeout: 5000, interval: 25 })
  }
  return { state, store, space, engine, prompts, run, gate, read, waitFor }
}

describe('M3 repository and intake context', () => {
  it('indexes nested manifests and exactly the last ten commits, excluding output and dependencies', async () => {
    const repo = gitRepo('ui')
    for (const dir of ['dist', 'node_modules', '.private']) {
      mkdirSync(join(repo.localPath, dir))
      writeFileSync(join(repo.localPath, dir, 'README.md'), 'never-send')
    }
    for (const file of ['README.md', 'pom.xml', 'go.mod']) writeFileSync(join(repo.localPath, 'src', file), 'data-' + file)
    for (let i = 0; i < 11; i++) {
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-q',
        '--no-gpg-sign', '--allow-empty', '-m', 'revision-' + i], { cwd: repo.localPath })
    }
    const index = await indexRepo(repo)
    expect(index.tree).toContain('src/main.ts')
    expect(Object.keys(index.files).sort()).toEqual(['package.json', 'src/README.md', 'src/go.mod', 'src/pom.xml'])
    expect(index.commits).toHaveLength(10)
    expect(index.commits[0]).toContain('revision-10')
    expect(JSON.stringify(index)).not.toMatch(/never-send|node_modules|\.git|revision-0/)
    expect((await indexRepo({ ...repo, localPath: '' })).warning).toBeTruthy()
  }, 15000)

  it('finds unique Tencent Docs references in Markdown and Chinese text without accepting a lookalike host', () => {
    expect(tencentDocLinks('参考[文档](' + link + ')，' + link + '。https://docs.qq.com.evil.test/a')).toEqual([link])
    expect(tencentDocLinks('https://docs.qq.com/sheet/XYZ；https://docs.qq.com/doc/ABC')).toHaveLength(2)
  })

  it('rejects unknown repos, duplicates, malformed risk and unsafe targets', () => {
    const space = { ...new LocalStateStore(temp()).load().spaces['default-team'], repos: [gitRepo('web')] }
    const row = plan[0]
    expect(parseSubtasksPlan([row], space)).toEqual([row])
    for (const raw of [null, [], [row, row], plan, [{ ...row, targetFiles: ['../escape'] }],
      [{ ...row, estimatedRisk: 'critical' }], [{ ...row, targetFiles: ['C:\\a'] }]]) {
      expect(() => parseSubtasksPlan(raw, space)).toThrow()
    }
  })

  it('only proposes edits for a complete baseline and rejects workspace path escapes', () => {
    const root = temp()
    expect(() => parseConflict(answer.kbConflict, [])).toThrow()
    expect(() => parseConflict(answer.kbConflict, [{ file: target, content: baseline, truncated: true }])).toThrow()
    expect(() => writeKbFile(root, '../' + root.split(/[\\/]/).pop() + '-other/evil', 'bad')).toThrow()
    expect(parseConflict(answer.kbConflict, [{ file: target, content: revised }])).toBeUndefined()
  })
})

describe('M3 workflow and local KB', () => {
  it('uses disk input, persists live edits, applies the plan only after solution approval and rolls back after restart', async () => {
    const { store, space, engine, prompts, run, gate, read, waitFor } = setup()
    await engine.startRun(id)
    await waitFor('paused_human')
    expect(prompts[0]).toContain('src/main.ts')
    expect(prompts[0]).toContain('仅限 CSV')
    expect(prompts[0]).toContain(link)
    const ctx = JSON.parse(readFileSync(join(run().contextDir, 'step-1-analyze', 'context.json'), 'utf8'))
    expect(ctx.repoIndex).toHaveLength(2)
    expect(ctx.tencentDocLinks).toEqual([link])
    expect(gate().kbConflict?.oldLines).toEqual(['仅限 CSV'])
    expect(gate().kbConflict?.newLines).toEqual(['支持 CSV 和 XLSX'])
    expect(read(target)).toBe(baseline)
    const state = store.load()
    state.spaces.other = { ...space, id: 'other', kbPath: temp() }
    store.save({ ...state, spaceId: 'other' })
    engine.saveReviewDoc(gate().id, 'reqDoc', '修改后的需求')
    expect(read(folder + '01-requirement.md')).toBe('修改后的需求')
    expect((await engine.resumeGate(approve)).ok).toBe(true)
    await waitFor('paused_human')
    expect(read(target)).toBe(revised)
    expect(gate().gateKind).toBe('solution_confirm')
    expect(gate().kbConflict).toBeUndefined()
    expect(store.load().workItems[0].subtasks).toHaveLength(0)
    expect(existsSync(join(space.kbPath, folder, '03-branches.json'))).toBe(false)
    engine.saveReviewDoc(gate().id, 'solDoc', '新方案')
    expect(read(folder + '02-solution.md')).toBe('新方案')
    expect((await engine.resumeGate(approve)).ok).toBe(true)
    expect(run().status).toBe('completed')
    const branches = JSON.parse(read(folder + '03-branches.json'))
    expect(branches.subtasks).toMatchObject(plan)
    expect(branches.subtasks).toEqual(store.load().workItems[0].subtasks)
    expect(read(folder + '02-solution.md')).toBe('新方案')
    const reopened = new LocalStateStore(join(store.getRunsDir(), '..'))
    expect(reopened.load().workItems[0].reqDoc).toBe('修改后的需求')
    const resumed = new WorkflowEngine(reopened, { onStateChanged() {}, onRunLog() {}, onGuiLeaseChanged() {} })
    expect(() => resumed.rollbackKb('other', target)).toThrow()
    resumed.rollbackKb(space.id, target)
    expect(read(target)).toBe(baseline)
    expect(reopened.load().kbHistory).toEqual({})
  })

  it('limits a feedback run to the OrcaFlow repo and KB even when a different space is selected', async () => {
    const { state, space, engine, prompts, read, waitFor } = setup({ ...answer, subtasksPlan: [plan[0]], kbConflict: null })
    const repo = space.repos[0]
    state.workItems[0].feedback = { id: 'of-m3', spaceId: space.id }
    state.workItems[0].subtasks = [{
      repo: repo.name, repoPath: repo.localPath, branch: 'feat/task-m3', worktree: '',
      agent: 'test', status: '待启动', tests: '待运行'
    }]
    state.spaces.other = { ...space, id: 'other', kbPath: temp(), repos: [] }
    state.spaceId = 'other'
    state.policyMatrix = PRESET_MATRICES.L3
    await engine.startRun(id)
    await waitFor('completed')
    expect(prompts[0]).toContain('仅限 CSV')
    expect(prompts[0]).toContain('- web (git')
    expect(prompts[0]).not.toContain('- api (git')
    expect(JSON.parse(read(folder + '03-branches.json')).subtasks).toMatchObject([
      { repoPath: repo.localPath, branch: 'feat/task-m3-web', worktree: '' }
    ])
  })

  it('gates high-risk repositories introduced by analysis before applying the plan', async () => {
    const { state, space, engine, gate, waitFor } = setup({ ...answer, kbConflict: null })
    space.repos[1].highRisk = true
    state.policyMatrix = PRESET_MATRICES.L3
    await engine.startRun(id)
    await waitFor('paused_human')
    expect(gate().stopTag).toContain('高危仓库 [api]')
    expect(gate().gateKind).toBe('requirement_confirm')
  })

  it('reports unavailable Git checkouts instead of coding in the original directories', async () => {
    const { state, engine, prompts, read, run, waitFor } = setup({ ...answer, kbConflict: null })
    const nodes = state.workflows['default-rd'].nodes
    nodes.push({ ...nodes[1], id: 'coding', adapter: 'git_worktree' })
    state.policyMatrix = PRESET_MATRICES.L3
    await engine.startRun(id)
    await waitFor('failed')
    expect(prompts).toHaveLength(1)
    expect(run().lastError).toContain('web')
    expect(run().lastError).toContain('api')
    expect(JSON.parse(read(folder + '03-branches.json')).subtasks).toMatchObject([
      { branch: 'feat/task-m3-web' }, { branch: 'feat/task-m3-api' }
    ])
  })

  it('preserves later KB changes on rollback and external solution edits on approval', async () => {
    const { space, engine, read, waitFor } = setup()
    await engine.startRun(id)
    await waitFor('paused_human')
    await engine.resumeGate(approve)
    await waitFor('paused_human')
    writeKbFile(space.kbPath, target, '新规则')
    expect(() => engine.rollbackKb(space.id, target)).toThrow('后续修改')
    expect(read(target)).toBe('新规则')
    writeKbFile(space.kbPath, folder + '02-solution.md', '新方案')
    await expect(engine.resumeGate(approve)).rejects.toThrow('磁盘方案已变更')
    expect(read(folder + '03-branches.json')).toBe('')
  })

  it('keeps the KB and sends the reason to analysis without reusing stale conflicts', async () => {
    const { engine, prompts, read, gate, waitFor } = setup()
    await engine.startRun(id)
    await waitFor('paused_human')
    gate().kbConflict!.resolution = 'keep_kb'
    await engine.resumeGate(approve)
    await waitFor('paused_human')
    expect(prompts[1]).toContain('按原基线修订需求')
    expect(gate().gateKind).toBe('requirement_confirm')
    expect(gate().kbConflict).toBeUndefined()
    expect(read(target)).toBe(baseline)
  })

  it('forces a human conflict decision in L3, then applies the exception and auto-approved plan', async () => {
    const { state, engine, read, gate, waitFor } = setup()
    state.activePreset = 'L3'
    state.policyMatrix = PRESET_MATRICES.L3
    await engine.startRun(id)
    await waitFor('paused_human')
    gate().kbConflict!.resolution = 'exception_only'
    await engine.resumeGate({ ...approve, comment: '本次试点' })
    await waitFor('completed')
    expect(read(target)).toBe(baseline)
    expect(read(folder + '01-requirement.md')).toContain('本次试点')
    expect(JSON.parse(read(folder + '03-branches.json')).subtasks).toHaveLength(2)
  })

  it('does not overwrite concurrent baseline or approval edits', async () => {
    const { space, engine, read, gate, waitFor } = setup()
    await engine.startRun(id)
    await waitFor('paused_human')
    writeKbFile(space.kbPath, target, '其他用户修改')
    writeKbFile(space.kbPath, folder + '01-requirement.md', '外部修改')
    expect(() => engine.saveReviewDoc(gate().id, 'reqDoc', 'edit')).toThrow('磁盘文档')
    await expect(engine.resumeGate(approve)).rejects.toThrow('磁盘需求已变更')
    writeKbFile(space.kbPath, folder + '01-requirement.md', answer.reqDoc)
    await expect(engine.resumeGate(approve)).rejects.toThrow('知识库原文已变更')
    expect(read(target)).toBe('其他用户修改')
    expect(gate().gateKind).toBe('requirement_confirm')
  })

  it('fails invalid analysis without writing a partial solution', async () => {
    const { engine, read, run, waitFor } = setup({ ...answer, subtasksPlan: [{ ...plan[0], repo: 'other' }] })
    await engine.startRun(id)
    await waitFor('failed')
    expect(run().lastError).toContain('未知或重复')
    expect(read(folder + '02-solution.md')).toBe('')
  })
})
