import { tencentDocLinks } from '../../shared/intake'
import { obj, request, secret, str, type Config, type Data } from './integration-http'

function resultText(value: unknown): string {
  if (typeof value === 'string') {
    if (value.startsWith('{')) {
      try { return resultText(JSON.parse(value)) } catch { /* plain text */ }
    }
    return value
  }
  if (Array.isArray(value)) return value.map(resultText).filter(Boolean).join('\n')
  const data = obj(value)
  const inner = data.content ?? data.text ?? data.markdown ?? data.data
  return inner == null ? '' : resultText(inner)
}

// The link supplies a file ID. Only the fixed Tencent endpoint receives the credential.
export async function tencent(config: Config, link?: string) {
  const endpoint = 'https://docs.qq.com/openapi/mcp'
  if (![endpoint, 'https://docs.qq.com'].includes(config.endpoint.trim().replace(/\/$/, ''))) {
    throw new Error('请使用腾讯文档官方 MCP 地址')
  }
  const headers: Record<string, string> = { Authorization: secret(config), Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json' }
  let seq = 0
  async function call(method: string, params: Data, notify = false) {
    const id = notify ? undefined : ++seq
    const res = await request(endpoint, headers, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })
    const session = res.headers.get('mcp-session-id')
    if (session) headers['Mcp-Session-Id'] = session
    if (notify) return {}
    const body = await res.text()
    const messages = res.headers.get('content-type')?.includes('text/event-stream')
      ? body.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).filter(l => l.startsWith('{')) : [body]
    const msg = messages.map(l => JSON.parse(l)).find(m => m.id === id)
    if (!msg?.result || msg.error || msg.result.isError) throw new Error('腾讯文档授权或读取失败，请核对权限和链接')
    return obj(msg.result)
  }
  const init = await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'OrcaFlow', version: '0.1.0' } })
  headers['MCP-Protocol-Version'] = str(init.protocolVersion) || '2025-03-26'
  await call('notifications/initialized', {}, true)
  if (!link) {
    const { tools } = await call('tools/list', {})
    if (!Array.isArray(tools) || !tools.some(t => t.name === 'get_content')) throw new Error('未找到 get_content 权限')
    return '腾讯文档读取工具可用'
  }
  const url = new URL(link)
  const fileId = /^\/(?:doc|sheet|slide|aition|smartcanvas|smartsheet|aio|mind|pdf)\/([\w-]+)\/?$/.exec(url.pathname)?.[1]
  if (url.hostname !== 'docs.qq.com' || !fileId) throw new Error('暂不支持该腾讯文档链接，请使用文档原链接')
  const data = await call('tools/call', { name: 'get_content', arguments: { file_id: fileId } })
  const text = resultText(data.content).trim()
  if (!text || text.length > 200000) throw new Error('腾讯文档为空或超过 20 万字符，请人工核对')
  return text
}

export async function expandDocs(config: Config | undefined, input: string) {
  const links = tencentDocLinks(input)
  if (!links.length) return input
  if (!config) throw new Error('发现腾讯文档链接，请配置并启用腾讯文档读取插件后重新巡检')
  if (links.length > 10) throw new Error('单条工作项关联超过 10 个文档，请人工核对')
  const parts = [input, '## 腾讯文档正文']
  for (const link of links) parts.push(link, await tencent(config, link))
  return parts.join('\n\n')
}
