import { setTimeout as wait } from 'node:timers/promises'
import { baseUrl, enc, json, obj, options, request, secret, str, yun, type Config, type Data } from './integration-http'

type Run = {
  env: string
  payload: Data
  signal: AbortSignal
  log: (line: string) => void
}

function variables({ env, payload }: Run) {
  const branches = Array.isArray(payload.branches) ? payload.branches.map(obj) : []
  return { ENV: env, BRANCH: str(branches[0]?.branch), TAG: str(payload.tag),
    ORCA_BRANCHES: JSON.stringify(branches), ORCA_RELEASE_ID: str(payload.releaseId), ORCA_WORK_ITEM: str(payload.workItemId) }
}

function flowPipeline(config: Config, env: string) {
  const opt = options(config)
  const id = opt(env, opt('pipelineId', ''))
  if (!/^\d+$/.test(id)) throw new Error('请配置 ' + env + ' 对应的流水线 ID')
  const { root, headers } = yun(config, 'flow')
  return { url: root + '/pipelines/' + id, id, headers }
}

function jenkins(config: Config) {
  const job = baseUrl(config.endpoint).replace(/\/buildWithParameters$/, '')
  const first = job.indexOf('/job/', new URL(job).origin.length)
  if (first < 0) throw new Error('请填写 Jenkins Job 地址，包含 /job/项目名')
  const root = job.slice(0, first)
  const user = options(config)('user', '')
  const credentials = user ? user + ':' + secret(config) : secret(config)
  if (!/^[^:]+:.+$/.test(credentials)) throw new Error('请填写 user=用户名 和 API Token')
  return { root, job, headers: { Authorization: 'Basic ' + Buffer.from(credentials).toString('base64') } }
}

export function validateCI(id: string, config: Config, env: string) {
  if (id === 'yunxiao-flow') flowPipeline(config, env)
  if (id === 'jenkins-selfhosted') jenkins(config)
}

export async function testCI(id: string, config: Config) {
  if (id === 'yunxiao-flow') {
    const envs = ['dev', 'test', 'staging', 'prod'].filter(e => options(config)(e, ''))
    for (const env of envs.length ? envs : ['dev']) {
      const { url, headers } = flowPipeline(config, env)
      const result = obj(await json(url, headers))
      if (!result.id && !result.name && !result.pipelineId) throw new Error('未获取到流水线详情')
    }
  } else {
    const { job, headers } = jenkins(config)
    if (!obj(await json(job + '/api/json?tree=name', headers)).name) throw new Error('未获取到 Job 信息')
  }
}

async function runFlow(config: Config, run: Run) {
  const { signal, env, log } = run
  const { url, id, headers } = flowPipeline(config, env)
  const opt = options(config)
  const envs = variables(run)
  const sources: Record<string, string> = {}
  for (const entry of JSON.parse(envs.ORCA_BRANCHES)) {
    const remote = opt('repo.' + entry.repo, '')
    if (remote) sources[remote] = envs.TAG || entry.branch
  }
  const params = JSON.stringify({ envs, [envs.TAG ? 'runningTags' : 'runningBranchs']: sources })
  const rid = str(await json(url + '/runs', headers, { params }, 'POST', signal))
  if (!/^\d+$/.test(rid)) throw new Error('云效未返回流水线运行编号')
  const detail = url + '/runs/' + enc(rid)
  const link = opt('logUrl', detail).replaceAll('{pipelineId}', id).replaceAll('{runId}', rid)
  log('Flow #' + rid + ' · ' + link)
  let last = ''
  for (;;) {
    const data = obj(await json(detail, headers, undefined, 'GET', signal))
    const status = str(data.status).toUpperCase()
    if (last !== status) log('Flow · ' + status)
    if (status === 'SUCCESS') return
    if (!['RUNNING', 'WAITING', 'QUEUED', 'INIT', 'PENDING', 'WAITING_TO_RUN'].includes(status)) {
      throw new Error('Flow 未成功 · ' + (status || '缺少运行状态'))
    }
    last = status
    await wait(3000, undefined, { signal })
  }
}

async function runJenkins(config: Config, run: Run) {
  const { root, job, headers } = jenkins(config)
  const { signal, log } = run
  const auth: Record<string, string> = { ...headers }
  if (options(config)('crumb', 'false') === 'true') {
    const res = await request(root + '/crumbIssuer/api/json', headers, { signal })
    const data = obj(await res.json())
    const key = str(data.crumbRequestField)
    if (!/^[\w.-]+$/.test(key) || !data.crumb) throw new Error('Jenkins 未返回可用 Crumb')
    auth[key] = str(data.crumb)
    const cookie = res.headers.getSetCookie().map(s => s.split(';')[0]).join('; ')
    if (cookie) auth.Cookie = cookie
  }
  const result = await request(job + '/buildWithParameters', auth, { signal, method: 'POST', body: new URLSearchParams(variables(run)) })
  const location = result.headers.get('location')
  const queue = location && new URL(location, root + '/').href.replace(/\/$/, '')
  if (!queue || !queue.startsWith(root + '/queue/item/') || !/\/queue\/item\/\d+$/.test(queue)) {
    throw new Error('Jenkins 未返回本站 Queue 地址，需人工核对')
  }
  log('Jenkins 排队 · ' + queue)
  let build = ''
  while (!build) {
    const data = obj(await json(queue + '/api/json', headers, undefined, 'GET', signal))
    if (data.cancelled) throw new Error('Jenkins 排队已取消')
    const number = str(obj(data.executable).number)
    if (/^\d+$/.test(number)) build = job + '/' + number
    else await wait(2000, undefined, { signal })
  }
  log('Jenkins 日志 · ' + build + '/console')
  let start = '0'
  let stream = true
  for (;;) {
    const data = obj(await json(build + '/api/json?tree=building,result', headers, undefined, 'GET', signal))
    if (stream) {
      try {
        const res = await request(build + '/logText/progressiveText?start=' + start, headers, { signal })
        const chunk = await res.text()
        if (chunk) log(chunk.slice(-12000).trimEnd())
        const size = res.headers.get('x-text-size')
        if (size && /^\d+$/.test(size)) start = size
        else stream = false
      } catch {
        signal.throwIfAborted()
        stream = false
        log('控制台输出不可用，请查看上方日志地址')
      }
    }
    if (data.result) {
      log('Jenkins · ' + str(data.result))
      if (data.result === 'SUCCESS') return
      throw new Error('Jenkins 构建未成功 · ' + str(data.result))
    }
    if (data.building !== true) throw new Error('Jenkins 未返回构建状态')
    await wait(3000, undefined, { signal })
  }
}

export async function runCI(id: string, config: Config, run: Run) {
  if (id === 'yunxiao-flow') return runFlow(config, run)
  return runJenkins(config, run)
}
