import { spawn } from 'node:child_process'
import { runCI, validateCI } from './ci'
import { existsSync } from 'node:fs'
import type { DeployExecutionResult, WorkbenchState } from '../../shared/types'

export function requireAdapter(state: WorkbenchState, id: string, spaceId = state.spaceId, env = 'prod') {
  const plugin = state.plugins.find(p => p.category === '发布适配器' && (p.id === id || p.name === id))
  const endpoint = plugin?.config.endpoint?.trim()
  if (!plugin?.connected || (plugin.spaceId && plugin.spaceId !== spaceId) || !endpoint || endpoint === 'https://httpbin.org/post' ||
      endpoint.startsWith('echo "[OrcaFlow Deploy]') ||
      endpoint.includes('your-company.internal') || (plugin.id !== 'shell' && !/^https?:\/\//.test(endpoint))) {
    throw new Error('请在集成与插件中启用并配置 ' + id + ' 的实际发布命令或 Webhook 地址')
  }
  validateCI(plugin.id, plugin.config, env)
  return { plugin, endpoint }
}

export async function executeDeployAdapter(params: {
  adapterId: string
  env: string
  endpoint: string
  extra?: string
  token?: string
  cwd?: string
  payload: Record<string, unknown>
  signal?: AbortSignal
  onLog?: (text: string) => void
  branchesFile?: string
}): Promise<DeployExecutionResult> {
  const { adapterId, env, endpoint, token, cwd, payload } = params
  const logs: string[] = []
  const log = (text: string) => {
    if (!text) return
    logs.push(text)
    params.onLog?.(text)
  }
  params.signal?.throwIfAborted()

  if (adapterId === 'yunxiao-flow' || adapterId === 'jenkins-selfhosted') {
    const config = { endpoint, token: token || '', extra: params.extra || '' }
    const emit = (line: string) => log(token ? line.replaceAll(token, '[已隐藏]') : line)
    try {
      await runCI(adapterId, config, { env, payload, signal: params.signal || AbortSignal.timeout(1200000), log: emit })
      return { ok: true, adapter: adapterId, env, logs }
    } catch (error) {
      const reason = params.signal?.aborted ? '已停止等待，请核对远端流水线' : String(error)
      return { ok: false, adapter: adapterId, env, logs, error: token ? reason.replaceAll(token, '[已隐藏]') : reason }
    }
  }

  if (adapterId === 'shell') {
    const cmd = endpoint.trim()
    if (!cmd || (cwd && !existsSync(cwd))) return { ok: false, adapter: adapterId, env, logs, error: '发布命令或工作目录无效' }
    const runCwd = cwd || process.cwd()
    log(`[shell] cwd=${runCwd} env=${env}`)

    return new Promise((resolve) => {
      const child = spawn(cmd, {
        cwd: runCwd,
        shell: true,
        windowsHide: true,
        env: {
          ...process.env,
          ORCA_ENV: env,
          ORCA_BRANCHES_FILE: params.branchesFile || '',
          ORCA_WORK_ITEM: String(payload.workItemId || ''),
          ORCA_TAG: String(payload.tag || ''),
          ORCA_RELEASE_ID: String(payload.releaseId || '')
        }
      })
      const cancel = () => {
        if (child.pid && process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
        } else child.kill('SIGTERM')
      }
      params.signal?.addEventListener('abort', cancel)
      child.stdout?.setEncoding('utf8').on('data', (d: string) => log(d.trimEnd()))
      child.stderr?.setEncoding('utf8').on('data', (d: string) => log('[stderr] ' + d.trimEnd()))
      child.on('error', (err) => {
        resolve({ ok: false, adapter: adapterId, env, logs, error: err.message })
      })
      child.on('close', (code) => {
        params.signal?.removeEventListener('abort', cancel)
        log('[shell] exit=' + String(code))
        resolve({
          ok: code === 0 && !params.signal?.aborted,
          adapter: adapterId,
          env,
          logs,
          error: params.signal?.aborted ? '发布已超时或取消，请核对执行结果' : code === 0 ? undefined : `Shell exit code ${code}`
        })
      })
    })
  }

  if (adapterId === 'webhook' || endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
    log(`[webhook] POST · ${adapterId} · ${env}`)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers['Authorization'] = token.startsWith('Bearer ') ? token : `Bearer ${token}`
      const res = await fetch(endpoint, {
        method: 'POST',
        redirect: env === 'prod' ? 'error' : 'follow',
        headers,
        body: JSON.stringify({ env, adapter: adapterId, ...payload }),
        signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
      })
      log(`[webhook] HTTP ${res.status} ${res.statusText}`)
      const text = (await res.text()).slice(0, 8000)
      if (text) log(`[webhook] body: ${text}`)
      if (res.ok && env === 'prod') {
        let confirmed = false
        try { confirmed = res.status !== 202 && JSON.parse(text)?.ok === true } catch { /* No completion receipt */ }
        if (!confirmed) return { ok: false, adapter: adapterId, env, logs, error: '未收到生产完成回执，请核对远端结果后再操作' }
      }
      return {
        ok: res.ok,
        adapter: adapterId,
        env,
        logs,
        error: res.ok ? undefined : `HTTP ${res.status}`
      }
    } catch (err) {
      return {
        ok: false,
        adapter: adapterId,
        env,
        logs,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  return { ok: false, adapter: adapterId, env, logs, error: '未配置有效的发布适配器或 HTTP 地址' }
}
