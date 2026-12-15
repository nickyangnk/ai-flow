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
}): Promise<DeployExecutionResult> {
  const { adapterId, env, endpoint, token, cwd, payload } = params
  const logs: string[] = []

  if (adapterId === 'shell') {
    const cmd = endpoint.trim() || `echo "OrcaFlow deployed env=${env}"`
    const runCwd = cwd && existsSync(cwd) ? cwd : process.cwd()
    logs.push(`[shell] cwd=${runCwd}`)
    logs.push(`[shell] $ ${cmd}`)

    return new Promise((resolve) => {
      const child = spawn(cmd, {
        cwd: runCwd,
        shell: true,
        windowsHide: true,
        env: {
          ...process.env,
          ORCA_ENV: env,
          ORCA_TAG: String(payload.tag || ''),
          ORCA_RELEASE_ID: String(payload.releaseId || '')
        }
      })
      child.stdout?.on('data', (d: Buffer) => logs.push(d.toString('utf8').trim()))
      child.stderr?.on('data', (d: Buffer) => logs.push(`[stderr] ${d.toString('utf8').trim()}`))
      child.on('error', (err) => {
        resolve({ ok: false, adapter: adapterId, env, logs, error: err.message })
      })
      child.on('close', (code) => {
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
    logs.push(`[webhook] POST ${endpoint}`)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers['Authorization'] = token.startsWith('Bearer ') ? token : `Bearer ${token}`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ env, adapter: adapterId, ...payload }),
        signal: AbortSignal.timeout(15000)
      })
      const text = (await res.text()).slice(0, 300)
      logs.push(`[webhook] HTTP ${res.status} ${res.statusText}`)
      if (text) logs.push(`[webhook] body: ${text}`)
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

  logs.push(`[${adapterId}] Dry-run triggered for env=${env} (endpoint=${endpoint})`)
  return { ok: true, adapter: adapterId, env, logs }
}
