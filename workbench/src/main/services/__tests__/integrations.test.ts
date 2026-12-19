import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PRESET_MATRICES } from '../../../shared/seed'
import { LocalStateStore } from '../db-store'
import { Scanner } from '../scanner'
import { executeDeployAdapter } from '../deploy-service'
import { readKbFile, writeKbFile } from '../kb-service'
import { syncKnowledge } from '../kb-sync'
import { baseUrl } from '../integration-http'
import { tencent } from '../tencent-docs'

const dirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-m7-'))
  dirs.push(dir)
  const store = new LocalStateStore(dir)
  const state = store.load()
  const space = state.spaces[state.spaceId]
  const plugin = (id: string, extra: string, endpoint = 'https://test.local') => {
    const p = state.plugins.find(p => p.id === id)!
    Object.assign(p, { connected: true, spaceId: space.id, config: { extra, endpoint, token: 'test-key' } })
    return p
  }
  const startRun = vi.fn(async () => ({ ok: true }))
  const scanner = new Scanner(store, { startRun }, () => {})
  return { store, space, state, plugin, startRun, scanner, dir }
}

describe('M7 team sources', () => {
  it('polls on the configured interval and stops polling at shutdown', async () => {
    vi.useFakeTimers()
    const f = setup()
    f.plugin('gitlab-selfhosted', 'projectId=7')
    f.state.scanner.enabled = true
    f.state.scanner.pollIntervalSec = 30
    const fetch = vi.fn(async () => Response.json([]))
    vi.stubGlobal('fetch', fetch)
    f.scanner.start()
    await vi.advanceTimersByTimeAsync(29999)
    expect(fetch).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    f.scanner.stop()
    await vi.advanceTimersByTimeAsync(60000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses a configured knowledge bridge only after a successful connection check and explicit sync', async () => {
    const f = setup()
    const p = f.plugin('kb-yunxiao', 'spaceId=kb-team', 'https://bridge.local/sync')
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }))
    vi.stubGlobal('fetch', fetch)
    writeKbFile(f.space.kbPath, 'items/doc/00-intake.md', '新需求')
    await f.scanner.test(p.id, p.config)
    expect(fetch.mock.calls[0][1].body).toBeUndefined()
    await f.scanner.sync(p.id)
    expect(JSON.parse(String(fetch.mock.calls[1][1].body)).files).toContainEqual({ path: 'items/doc/00-intake.md', content: '新需求' })
  })

  it('reads linked Tencent docs from Projex fields, persists L1 intake once and supports explicit writes', async () => {
    const f = setup()
    const p = f.plugin('yunxiao-projex', 'orgId=org;projectId=p;viewIdentifier=trusted')
    f.plugin('kb-tencent-doc', '', 'https://docs.qq.com/openapi/mcp')
    const root = 'https://test.local/oapi/v1/projex/organizations/org/workitems'
    const writes: unknown[] = []
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body || '{}'))
      if (url.startsWith('https://docs.qq.com/')) {
        expect(init.headers).toMatchObject({ Authorization: 'test-key' })
        if (!body.id) return new Response(null, { status: 202 })
        if (body.method === 'initialize') return Response.json({ id: body.id, result: { protocolVersion: '2025-03-26' } })
        expect(body.params).toEqual({ name: 'get_content', arguments: { file_id: 'Doc12' } })
        return new Response('data: ' + JSON.stringify({ id: body.id, result: { content: [{ type: 'text', text: '腾讯正文' }] } }) +
          '\n\n', { headers: { 'content-type': 'text/event-stream' } })
      }
      expect(init.headers).toMatchObject({ 'x-yunxiao-token': 'test-key' })
      if (url === root + ':search') {
        expect(body).toMatchObject({ spaceId: 'p', viewIdentifier: 'trusted', page: 1 })
        return Response.json([{ id: '123', categoryId: 'Req', subject: '导出' }])
      }
      if (init.method) { writes.push([url, init.method, body]); return Response.json(true) }
      return Response.json({ id: '123', subject: '导出', description: '<p>新增导出</p>',
        customFieldValues: [{ value: 'https://docs.qq.com/doc/Doc12' }] })
    })
    vi.stubGlobal('fetch', fetch)
    await f.scanner.test(p.id, p.config)
    const [a, b] = await Promise.all([f.scanner.scan(), f.scanner.scan()])
    expect(a).toBe(b)
    expect(a).toContain('新增 1')
    const item = f.store.load().workItems[0]
    const doc = readKbFile(f.space.kbPath, 'items/' + item.id + '/00-intake.md')
    expect(doc).toContain('腾讯正文')
    expect(doc).toContain('新增导出')
    expect(f.startRun).not.toHaveBeenCalled()
    await f.scanner.scan()
    expect(new LocalStateStore(f.dir).load().workItems).toHaveLength(1)
    expect(writes).toHaveLength(0)
    await f.scanner.action(item.id, { type: 'comment', value: '验收' })
    await f.scanner.action(item.id, { type: 'status', value: 'done' })
    expect(writes).toEqual([[root + '/123/comments', 'POST', { content: '验收' }], [root + '/123', 'PUT', { status: 'done' }]])
  })

  it('holds inaccessible documents for retry, rejects redirected credentials and changed projects', async () => {
    const f = setup()
    const p = f.plugin('gitlab-selfhosted', 'projectId=team/project')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ iid: 7, title: '文档', description: 'https://docs.qq.com/doc/Doc12' }])))
    await f.scanner.scan()
    const item = f.store.load().workItems[0]
    expect(item.remote?.pendingDocs).toBe(true)
    p.config.extra = 'projectId=other'
    await expect(f.scanner.action(item.id, { type: 'comment', value: 'comment' })).rejects.toThrow('核对来源')
    expect(() => baseUrl('http://private.example')).toThrow('HTTPS')
    await expect(tencent(p.config, 'https://docs.qq.com/doc/Doc12')).rejects.toThrow('官方')
  })

  it('limits automatic L2 claims and sends GitLab MR calls only to the linked project', async () => {
    const f = setup()
    f.plugin('gitlab-selfhosted', 'projectId=team/web;repo=web')
    f.state.scanner.enabled = true
    f.state.activePreset = 'L2'
    f.state.policyMatrix = PRESET_MATRICES.L2
    f.state.aiEngine.maxConcurrentWorkers = 1
    f.state.aiEngine.defaultMode = f.state.aiEngine.analysisMode = 'api'
    Object.assign(f.state.llmProviders[0], { enabled: true, apiKey: 'mock' })
    f.space.repos.push({ name: 'web', localPath: f.dir, defaultBranch: 'main', highRisk: false })
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toContain('/api/v4/projects/team%2Fweb/')
      expect(init.redirect).toBe('error')
      expect(init.headers).toMatchObject({ 'PRIVATE-TOKEN': 'test-key' })
      if (url.includes('/issues?')) return Response.json([{ iid: 1, title: '第一项' }, { iid: 2, title: '第二项' }])
      if (init.method === 'POST') {
        expect(JSON.parse(String(init.body))).toMatchObject({ source_branch: 'feat/a', target_branch: 'main' })
        return Response.json({ iid: 3, state: 'opened' })
      }
      return Response.json([])
    })
    vi.stubGlobal('fetch', fetch)
    f.startRun.mockImplementation(async () => {
      f.store.load().workflowRuns.mock = { status: 'running' } as typeof f.state.workflowRuns[string]
      return { ok: true }
    })
    await f.scanner.scan()
    expect(f.startRun).toHaveBeenCalledTimes(1)
    const item = f.store.load().workItems[0]
    item.subtasks = [{ repo: 'web', repoPath: f.dir, branch: 'feat/a', worktree: '', status: '', tests: '', agent: '', commitId: '123' }]
    expect(await f.scanner.action(item.id, { type: 'listMR', repo: 'web' })).toContain('未找到')
    expect(await f.scanner.action(item.id, { type: 'createMR', repo: 'web' })).toContain('!3')
  })

  it('persists plugin credentials through the injected OS storage without storing their plaintext', () => {
    const { dir, plugin, state } = setup()
    plugin('gitlab-selfhosted', 'projectId=1')
    const storage = { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() }
    new LocalStateStore(dir, storage).save(state)
    expect(readFileSync(join(dir, 'data/settings.json'), 'utf8')).not.toContain('test-key')
    expect(new LocalStateStore(dir, storage).load().plugins.find(p => p.id === 'gitlab-selfhosted')!.config.token).toBe('test-key')
  })
})

describe('M7 delivery', () => {
  const params = { env: 'test', endpoint: 'https://test.local', token: 'test-key',
    payload: { branches: [{ repo: 'web', branch: 'feat/test' }], workItemId: 'YX-123' } }

  it('runs the selected Flow pipeline, passes branch parameters and waits for a terminal result', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(88)).mockResolvedValueOnce(Response.json({ status: 'SUCCESS' }))
    vi.stubGlobal('fetch', fetch)
    const data = await executeDeployAdapter({ ...params, adapterId: 'yunxiao-flow', extra: 'orgId=org;test=123;repo.web=https://test.local/web.git' })
    expect(data.ok).toBe(true)
    expect(fetch.mock.calls[1][0]).toBe('https://test.local/oapi/v1/flow/organizations/org/pipelines/123/runs/88')
    expect(JSON.parse(JSON.parse(fetch.mock.calls[0][1].body).params)).toMatchObject({
      runningBranchs: { 'https://test.local/web.git': 'feat/test' }, envs: { ENV: 'test' } })
  })

  it('follows Jenkins Queue and Build with crumb and console output, rejects a failed build', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ crumbRequestField: 'Jenkins-Crumb', crumb: 'value' },
      { headers: { 'set-cookie': 'session=123; Path=/' } }))
      .mockResolvedValueOnce(new Response('', { status: 201, headers: { Location: '/ci/queue/item/2/' } }))
      .mockResolvedValueOnce(Response.json({ executable: { number: 3 } }))
      .mockResolvedValueOnce(Response.json({ building: false, result: 'FAILURE' }))
      .mockResolvedValueOnce(new Response('console: failed test-key'))
    vi.stubGlobal('fetch', fetch)
    const data = await executeDeployAdapter({ ...params, adapterId: 'jenkins-selfhosted',
      endpoint: 'https://test.local/ci/job/web/buildWithParameters', extra: 'user=dev;crumb=true' })
    expect(data.ok).toBe(false)
    expect(data.logs.join(' ')).toContain('console: failed')
    expect(data.logs.join(' ')).not.toContain('test-key')
    expect(fetch.mock.calls[1][1].headers).toMatchObject({ 'Jenkins-Crumb': 'value', Cookie: 'session=123' })
    expect(fetch.mock.calls[1][1].body.get('BRANCH')).toBe('feat/test')
    expect(fetch.mock.calls[4][0]).toContain('/ci/job/web/3/logText/progressiveText')
  })

  it('rejects a foreign queue redirect without forwarding credentials', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 201, headers: { Location: 'https://other.invalid/queue/item/1' } }))
    vi.stubGlobal('fetch', fetch)
    const data = await executeDeployAdapter({ ...params, adapterId: 'jenkins-selfhosted', endpoint: 'https://test.local/job/web', extra: 'user=dev' })
    expect(data.ok).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('commits KB documents and pushes only the configured branch to a temporary local bare origin', async () => {
    const f = setup()
    const p = f.plugin('kb-local-git', 'autoPush=true', 'origin/main')
    const root = f.space.kbPath
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
    const origin = join(f.dir, 'origin.git')
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'test@example.org')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('init', '-q', '--bare', origin)
    git('remote', 'add', 'origin', origin)
    writeKbFile(root, 'items/001/00-intake.md', '新增文档')
    writeFileSync(join(root, 'unsafe.txt'), 'local')
    await syncKnowledge(f.space, p)
    expect(git('--git-dir=' + origin, 'show', 'main:items/001/00-intake.md')).toBe('新增文档')
    expect(git('status', '--porcelain')).toContain('unsafe.txt')
    expect(await syncKnowledge(f.space, p)).toContain('最新')
  }, 30000)
})
