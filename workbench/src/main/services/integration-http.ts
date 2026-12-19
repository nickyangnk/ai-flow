import type { PluginConfigItem } from '../../shared/types'

export type Config = PluginConfigItem['config']
export type Data = Record<string, unknown>
export const str = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
export const obj = (value: unknown): Data =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}
export const enc = (s: string) => {
  if (!s.trim() || s === '.' || s === '..') throw new Error('缺少有效的资源编号')
  return encodeURIComponent(s)
}

export function options(config: Config) {
  const pairs = config.extra.split(/[;\n]/).map(s => s.trim()).filter(s => s.includes('='))
  const keys = new Map(pairs.map(s => [s.slice(0, s.indexOf('=')).trim(), s.slice(s.indexOf('=') + 1).trim()]))
  return (key: string, fallback?: string) => {
    const value = keys.get(key) || fallback
    if (value === undefined) throw new Error('请配置 ' + key)
    return value
  }
}

export function baseUrl(endpoint: string) {
  if (!endpoint.trim()) throw new Error('请填写服务地址')
  const url = new URL(endpoint)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
      url.username || url.password || url.search || url.hash || url.hostname.endsWith('.your-company.internal')) {
    throw new Error('请使用不带账号或查询参数的 HTTPS 服务地址，本地调试允许 HTTP 回环地址')
  }
  return url.href.replace(/\/+$/, '')
}

export function secret(config: Config) {
  if (!config.token.trim()) throw new Error('请配置访问令牌')
  return config.token.trim()
}

export function yun(config: Config, service: 'flow' | 'projex') {
  const opt = options(config)
  const org = opt('region', '') === 'true' ? '' : '/organizations/' + enc(opt('orgId'))
  return { root: baseUrl(config.endpoint) + '/oapi/v1/' + service + org,
    headers: { 'x-yunxiao-token': secret(config) } }
}

export async function request(url: string, headers: Record<string, string>, init: RequestInit = {}) {
  const timeout = AbortSignal.timeout(20000)
  const res = await fetch(url, { ...init, redirect: 'error', headers,
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
  if (!res.ok) throw new Error('请求失败 HTTP ' + res.status + ' · ' + new URL(url).hostname)
  return res
}

export async function json(url: string, headers: Record<string, string>, body?: unknown, method = 'POST', signal?: AbortSignal): Promise<unknown> {
  const res = await request(url, { ...headers, Accept: 'application/json', 'Content-Type': 'application/json' },
    { signal, ...(body === undefined ? {} : { method, body: JSON.stringify(body) }) })
  return res.status === 204 ? null : res.json()
}
