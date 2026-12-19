import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PRESET_MATRICES } from '../../../shared/seed'
import type { FeedbackInput } from '../../../shared/types'
import { WorkflowEngine } from '../../engine/workflow-engine'
import { LocalStateStore } from '../db-store'
import { autoStartBlock, FeedbackService } from '../feedback'
import { checkWorkbenchUpdate } from '../workbench-update'

const dirs: string[] = []
function temp() {
  const path = mkdtempSync(join(tmpdir(), 'of-feedback-'))
  dirs.push(path)
  return path
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true })
})

const input: FeedbackInput = { category: '问题反馈', title: ' 切换主题后看板闪烁 ', description: '看板进入浅色模式后闪烁。' }

function client(root = temp()) {
  const store = new LocalStateStore(root)
  const engine = new WorkflowEngine(store, {
    onStateChanged() {}, onRunLog() {}, onGuiLeaseChanged() {}
  })
  const service = new FeedbackService(store, engine, () => {}, '0.1.0')
  return { service, store, root }
}

async function receiver(sharedDir: string, autoStart = false) {
  const c = client()
  const state = c.store.load()
  const repoPath = temp()
  mkdirSync(join(repoPath, '.git'))
  mkdirSync(join(repoPath, 'workbench'))
  writeFileSync(join(repoPath, 'workbench/package.json'), '{"name":"orcaflow-workbench"}')
  state.spaces[state.spaceId].repos.push({ name: 'ai-flow', localPath: repoPath, highRisk: false })
  c.store.save(state)
  await c.service.configure({ sharedDir, receiver: { spaceId: state.spaceId, repoPath, autoStart } })
  return c
}

describe('OrcaFlow feedback intake', () => {
  it('keeps local reports private and rejects invalid feedback', async () => {
    const { service, root, store } = client()
    await expect(service.submit({ ...input, title: '  ' })).rejects.toThrow()
    await expect(service.submit({ ...input, description: 'x'.repeat(4001) })).rejects.toThrow()
    await service.submit(input)
    const sharedDir = temp()
    await service.configure({ sharedDir })
    const reports = await client(root).service.history()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ title: input.title.trim(), delivered: false })
    expect(existsSync(join(sharedDir, 'of-' + reports[0].id + '.json'))).toBe(false)
    expect(store.load().workItems).toEqual([])
  })

  it('retries an offline submission, deduplicates across restarts, and writes real intake docs', async () => {
    const { service } = client()
    const sharedDir = join(temp(), 'inbox')
    await service.configure({ sharedDir })
    const result = await service.submit(input)
    expect(result.warning).toContain('本机')
    mkdirSync(sharedDir)
    await service.resend(result.id)
    const another = client()
    await another.service.configure({ sharedDir })
    await another.service.submit({ ...input, category: '功能建议' })
    const { store, service: inbox, root } = await receiver(sharedDir, true)
    const [first] = await Promise.all([inbox.sync(), inbox.sync()])
    expect(first).toMatchObject({ imported: 2, started: 0 })
    const state = store.load()
    expect(state.workItems.map(w => w.type).sort()).toEqual(['prod_defect', 'task'])
    const task = state.workItems[0]
    expect(task.source).toContain('用户反馈')
    const path = join(state.spaces[state.spaceId].kbPath, 'items', task.id, '00-intake.md')
    expect(readFileSync(path, 'utf8')).toContain(input.description)
    expect((await client(root).service.sync()).imported).toBe(0)
    expect(state.workflowRuns).toEqual({})
  })

  it('skips malformed records and refuses unrelated repositories', async () => {
    const sharedDir = temp()
    const { service } = await receiver(sharedDir)
    writeFileSync(join(sharedDir, 'of-12345678-1234-4234-8234-123456789abc.json'), '{"id":"../bad"}')
    expect((await service.sync()).warning).toContain('无效')
    await expect(service.configure({ sharedDir, receiver: {
      spaceId: 'default-team', repoPath: temp(), autoStart: true
    } })).rejects.toThrow('绑定')
  })

  it('uses real L3 dispatch only after opt-in, pins the KB and stops at manual code review', async () => {
    const { service, store } = await receiver(temp(), true)
    const state = store.load()
    state.activePreset = 'L3'
    state.policyMatrix = PRESET_MATRICES.L3
    state.scanner.enabled = true
    const config = state.feedbackSettings!
    expect(autoStartBlock(state, config)).toContain('API')
    state.aiEngine.analysisMode = state.aiEngine.defaultMode = 'api'
    Object.assign(state.llmProviders[0], { enabled: true, apiKey: 'test-only' })
    const wf = state.workflows['default-rd']
    wf.nodes = wf.nodes.filter(n => n.type === 'scanner' || n.policyKey === 'code_review')
    expect(autoStartBlock(state, { ...config, receiver: { ...config.receiver!, autoStart: false } })).toBeTruthy()
    const bound = state.spaces[state.spaceId]
    state.spaces.other = { ...bound, id: 'other', kbPath: temp(), repos: [] }
    state.spaceId = 'other'
    store.save(state)
    await service.submit(input)
    expect(await service.sync()).toEqual({ imported: 1, started: 1 })
    const task = store.load().workItems[0]
    expect(store.load().workflowRuns[task.id].status).toBe('paused_human')
    expect(store.load().approvals[0].stopTag).toContain('自身迭代')
    expect(existsSync(join(state.spaces.other.kbPath, 'items', task.id))).toBe(false)
    expect(existsSync(join(bound.kbPath, 'items', task.id, '00-intake.md'))).toBe(true)
    expect(await service.sync()).toEqual({ imported: 0, started: 0 })
  })
})

describe('Workbench release checks', () => {
  it.each([
    ['v0.10.0', 'available'], ['0.9.0', 'current'], ['v0.8.10', 'current'],
    ['v1.0.0-beta', 'unavailable'], ['latest', 'unavailable']
  ])('compares %s by numeric components', async (tag_name, status) => {
    const result = await checkWorkbenchUpdate('0.9.0', async () => Response.json({ tag_name,
      assets: [{ name: 'OrcaFlow-Setup-0.10.0-x64.exe', state: 'uploaded', size: 1024 }] }))
    expect(result.status).toBe(status)
  })

  it('does not offer a different version of the installer', async () => {
    const result = await checkWorkbenchUpdate('0.9.0', async () => Response.json({ tag_name: 'v1.0.0',
      assets: [{ name: 'OrcaFlow-Setup-0.9.0-x64.exe', state: 'uploaded', size: 1024 }] }))
    expect(result.status).toBe('unavailable')
  })

  it('distinguishes absent releases and network errors from up-to-date', async () => {
    expect((await checkWorkbenchUpdate('0.1.0', async () => new Response(null, { status: 404 }))).status).toBe('unavailable')
    expect((await checkWorkbenchUpdate('0.1.0', async () => { throw new Error() })).status).toBe('unavailable')
  })
})
