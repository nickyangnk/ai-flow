import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { DeployExecutionResult } from '../../shared/types'

export async function executeDeployAdapter(params: {
  adapterId: string
  env: string
  endpoint: string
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
          ok: code === 0,
          adapter: adapterId,
          env,
          logs,
          error: code === 0 ? undefined : `Shell exit code ${code}`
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
        headers,
        body: JSON.stringify({ env, adapter: adapterId, ...payload }),
        signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
      })
      log(`[webhook] HTTP ${res.status} ${res.statusText}`)
      const text = (await res.text()).slice(0, 8000)
      if (text) log(`[webhook] body: ${text}`)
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
