import type { LlmApiProvider } from '../../shared/types'

export interface LlmChatMessage {
  images?: string[]
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LlmCompletionResult {
  ok: boolean
  content: string
  latencyMs: number
  error?: string
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
}

export async function callLlmCompletion(
  provider: LlmApiProvider,
  messages: LlmChatMessage[],
  options?: { maxTokens?: number; timeoutMs?: number; signal?: AbortSignal }
): Promise<LlmCompletionResult> {
  const started = Date.now()
  if (!provider.baseUrl.trim()) {
    return { ok: false, content: '', latencyMs: 0, error: '请填写 API Base URL' }
  }
  if (!provider.apiKey.trim()) {
    return { ok: false, content: '', latencyMs: 0, error: '请填写 API Key' }
  }
  if (!provider.model.trim()) {
    return { ok: false, content: '', latencyMs: 0, error: '请填写模型名称（Model）' }
  }

  const base = normalizeBaseUrl(provider.baseUrl)
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (options?.signal?.aborted) cancel()
  options?.signal?.addEventListener('abort', cancel)
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 25000)

  try {
    if (provider.protocol === 'anthropic') {
      const systemMsg = messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n')
      const chatMsgs = messages
        .filter((m) => m.role !== 'system')
        .map(m => ({ role: m.role, content: m.images?.length ? [
          { type: 'text', text: m.content },
          ...m.images.map(uri => {
            const [header, data] = uri.split(',')
            return { type: 'image', source: { type: 'base64', media_type: header.slice(5).split(';')[0], data } }
          })
        ] : m.content }))

      const url = base.endsWith('/v1/messages')
        ? base
        : base.endsWith('/v1')
          ? `${base}/messages`
          : `${base}/v1/messages`

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': provider.apiKey.trim(),
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: provider.model.trim(),
          max_tokens: options?.maxTokens ?? 1024,
          ...(systemMsg ? { system: systemMsg } : {}),
          messages: chatMsgs
        }),
        signal: controller.signal
      })

      const text = await res.text()
      if (!res.ok) {
        return {
          ok: false,
          content: '',
          latencyMs: Date.now() - started,
          error: `HTTP ${res.status}: ${text.slice(0, 260)}`
        }
      }
      const parsed = JSON.parse(text) as { content?: Array<{ text?: string }> }
      const reply = (parsed.content || [])
        .map((c) => c.text || '')
        .join('')
        .trim()
      return { ok: true, content: reply, latencyMs: Date.now() - started }
    } else {
      const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.apiKey.trim()}`
        },
        body: JSON.stringify({
          model: provider.model.trim(),
          max_tokens: options?.maxTokens ?? 1024,
          messages: messages.map(m => ({ role: m.role, content: m.images?.length ? [
            { type: 'text', text: m.content },
            ...m.images.map(url => ({ type: 'image_url', image_url: { url } }))
          ] : m.content }))
        }),
        signal: controller.signal
      })

      const text = await res.text()
      if (!res.ok) {
        return {
          ok: false,
          content: '',
          latencyMs: Date.now() - started,
          error: `HTTP ${res.status}: ${text.slice(0, 260)}`
        }
      }
      const parsed = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const reply = parsed.choices?.[0]?.message?.content?.trim() || ''
      return { ok: true, content: reply, latencyMs: Date.now() - started }
    }
  } catch (err) {
    return {
      ok: false,
      content: '',
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    options?.signal?.removeEventListener('abort', cancel)
    clearTimeout(timer)
  }
}

export async function testLlmConnection(provider: LlmApiProvider): Promise<LlmCompletionResult> {
  return callLlmCompletion(
    provider,
    [{ role: 'user', content: 'Reply with a single word: OK' }],
    { maxTokens: 16, timeoutMs: 15000 }
  )
}
