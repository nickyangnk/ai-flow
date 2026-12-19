import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type {
  CliAgentProfile,
  LlmApiProvider,
  TeamSpace,
  WorkbenchState,
  WorkflowNode,
  WorkItem
} from '../../shared/types'
import { startCliAgentRun, stopCliAgentRun } from '../services/agent-runner'
import { listKbFiles, readKbFile } from '../services/kb-service'
import { callLlmCompletion } from '../services/llm-client'
import type { RepoIndex } from '../services/repo-indexer'

export type AiTaskRole = 'analysis' | 'coding' | 'reviewer'

export interface AiExecutionRequest {
  images?: string[]
  signal?: AbortSignal
  repoIndex?: RepoIndex[]
  tencentDocLinks?: string[]
  kbMeta?: ReturnType<typeof readMetaKbContext>
  runId: string
  stepIndex: number
  node: WorkflowNode
  role: AiTaskRole
  state: WorkbenchState
  space: TeamSpace
  workItem: WorkItem
  cwd: string
  extraDirs: string[]
  extraEnv: Record<string, string>
  stepDir: string
  systemPrompt: string
  userPrompt: string
  feedbackNote?: string
  onLog: (level: 'info' | 'warn' | 'error', text: string) => void
}

export interface AiExecutionResponse {
  ok: boolean
  engineUsed: string
  rawOutput: string
  parsedJson?: Record<string, unknown>
  contextPath: string
  resultPath: string
  latencyMs: number
  error?: string
}

/**
 * Extracts a JSON object from raw model output (supports ```json fences or bare JSON).
 */
export function extractJsonObject(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined

  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = [fence?.[1]?.trim(), trimmed].filter((s): s is string => Boolean(s))

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // Try extracting outermost {...}
      const first = cand.indexOf('{')
      const last = cand.lastIndexOf('}')
      if (first >= 0 && last > first) {
        try {
          const inner = JSON.parse(cand.slice(first, last + 1))
          if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
            return inner as Record<string, unknown>
          }
        } catch {
          // continue
        }
      }
    }
  }
  return undefined
}

export function readMetaKbContext(space: TeamSpace): Array<{ file: string; content: string; truncated: boolean }> {
  const files = listKbFiles(space.kbPath, space.id).filter(f => /^_meta\/.+\.md$/i.test(f))
  return files.slice(0, 8).map(file => {
    const text = readKbFile(space.kbPath, file)
    return { file, content: text.slice(0, 4000), truncated: text.length > 4000 }
  })
}

export function resolveEngineSelection(
  state: WorkbenchState,
  role: AiTaskRole
): { mode: 'cli' | 'api'; cliProfile?: CliAgentProfile; llmProvider?: LlmApiProvider } {
  const eng = state.aiEngine
  const mode =
    role === 'analysis'
      ? eng.analysisMode
      : role === 'reviewer'
        ? eng.reviewerMode
        : eng.defaultMode

  if (mode === 'api') {
    const apiId =
      role === 'analysis'
        ? eng.analysisApiProviderId
        : role === 'reviewer'
          ? eng.reviewerApiProviderId
          : eng.defaultApiProviderId
    const provider = state.llmProviders.find((p) => p.id === apiId && p.enabled)
    return { mode: 'api', llmProvider: provider }
  }

  const cliId =
    role === 'analysis'
      ? eng.analysisCliId
      : role === 'reviewer'
        ? eng.reviewerCliId
        : eng.defaultCliId
  const profile = state.agentProfiles.find((p) => p.id === cliId)
  return { mode: 'cli', cliProfile: profile }
}

/**
 * Executes an AI workflow node using either Direct LLM API or Local CLI Agent
 * according to Settings, enforcing the structured `.orca-run` context.json / result.json protocol.
 */
export async function executeAiNode(req: AiExecutionRequest): Promise<AiExecutionResponse> {
  req.signal?.throwIfAborted()
  const started = Date.now()
  mkdirSync(req.stepDir, { recursive: true })
  const contextPath = join(req.stepDir, 'context.json')
  const resultPath = join(req.stepDir, 'result.json')

  const kbMeta = req.kbMeta ?? readMetaKbContext(req.space)
  const handoffContext = {
    protocolVersion: 'orca-run/v1',
    runId: req.runId,
    stepIndex: req.stepIndex,
    node: { id: req.node.id, name: req.node.name, type: req.node.type, role: req.role },
    workItem: {
      id: req.workItem.id,
      type: req.workItem.type,
      title: req.workItem.title,
      source: req.workItem.source,
      attachments: (req.workItem.attachments || []).map((a) => ({ name: a.name, path: a.path }))
    },
    space: {
      id: req.space.id,
      name: req.space.name,
      kbPath: req.space.kbPath,
      repos: req.space.repos.map((r) => ({
        name: r.name,
        localPath: r.localPath,
        defaultBranch: r.defaultBranch,
        testCommand: r.testCommand,
        highRisk: r.highRisk
      }))
    },
    feedbackNote: req.feedbackNote || null,
    kbMetaFiles: kbMeta.map((k) => k.file),
    repoIndex: req.repoIndex,
    tencentDocLinks: req.tencentDocLinks,
    createdAt: new Date().toISOString()
  }
  writeFileSync(contextPath, JSON.stringify(handoffContext, null, 2), 'utf8')

  const sel = resolveEngineSelection(req.state, req.role)
  const timeoutMs = Math.max(60_000, (req.state.aiEngine.nodeTimeoutMin || 20) * 60_000)

  const saveResult = (resp: Omit<AiExecutionResponse, 'contextPath' | 'resultPath'>): AiExecutionResponse => {
    const full: AiExecutionResponse = { ...resp, contextPath, resultPath }
    writeFileSync(
      resultPath,
      JSON.stringify(
        {
          ok: full.ok,
          engineUsed: full.engineUsed,
          latencyMs: full.latencyMs,
          error: full.error || null,
          parsedJson: full.parsedJson || null,
          rawOutputPreview: full.rawOutput.slice(0, 8000),
          finishedAt: new Date().toISOString()
        },
        null,
        2
      ),
      'utf8'
    )
    return full
  }

  // Mode A: Direct LLM API
  if (sel.mode === 'api') {
    const provider = sel.llmProvider
    if (!provider) {
      return saveResult({
        ok: false,
        engineUsed: 'api:unconfigured',
        rawOutput: '',
        latencyMs: Date.now() - started,
        error: '未配置任何 LLM API Provider，请前往「系统设置 → AI 执行引擎」配置'
      })
    }
    const engineLabel = `api:${provider.model}`
    req.onLog('info', `正在调用直连 LLM API (${provider.name} · ${provider.model})...`)
    const res = await callLlmCompletion(
      provider,
      [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.userPrompt, images: req.images }
      ],
      { maxTokens: req.role === 'coding' ? 8192 : 4096, timeoutMs: Math.min(timeoutMs, 120_000), signal: req.signal }
    )

    if (!res.ok) {
      req.onLog('error', `LLM API 调用失败：${res.error}`)
      return saveResult({
        ok: false,
        engineUsed: engineLabel,
        rawOutput: '',
        latencyMs: res.latencyMs,
        error: res.error
      })
    }
    req.onLog('info', `LLM API 返回成功 (${res.latencyMs}ms，${res.content.length} 字符)`)
    return saveResult({
      ok: true,
      engineUsed: engineLabel,
      rawOutput: res.content,
      parsedJson: extractJsonObject(res.content),
      latencyMs: res.latencyMs
    })
  }

  // Mode B: Local CLI Agent
  const profile = sel.cliProfile
  if (!profile) {
    return saveResult({
      ok: false,
      engineUsed: 'cli:unconfigured',
      rawOutput: '',
      latencyMs: Date.now() - started,
      error: '未找到可用的本地 CLI Agent 配置，请在「系统设置 → AI 执行引擎」检查'
    })
  }

  const engineLabel = `cli:${profile.id}`
  const cliRunId = `eng-${req.runId}-${req.stepIndex}-${randomUUID()}`
  let combinedPrompt = `${req.systemPrompt}\n\n---\n\n${req.userPrompt}`
  // CLI profiles without stdin cannot reliably pass multi-line repository data through cmd.exe.
  const useFile = !profile.stdinPrompt && (process.platform === 'win32' || combinedPrompt.length > 24000)
  if (useFile) {
    const promptPath = join(req.stepDir, 'prompt.md')
    writeFileSync(promptPath, combinedPrompt, 'utf8')
    combinedPrompt = '请读取任务文件 ' + promptPath + ' 并按其中约定返回结果。'
  }
  const safeCwd = req.cwd && existsSync(req.cwd) ? req.cwd : req.space.kbPath
  req.onLog('info', `正在调度本地 CLI Agent (${profile.name})，工作目录：${safeCwd}`)

  return new Promise<AiExecutionResponse>((resolve) => {
    let stdout = ''
    let stderr = ''
    let settled = false

    const finish = (ok: boolean, error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const output = stdout.trim() || stderr.trim()
      resolve(
        saveResult({
          ok,
          engineUsed: engineLabel,
          rawOutput: output,
          parsedJson: ok ? extractJsonObject(output) : undefined,
          latencyMs: Date.now() - started,
          error
        })
      )
    }

    const timer = setTimeout(() => {
      stopCliAgentRun(cliRunId)
      req.onLog('error', `节点执行超时（${req.state.aiEngine.nodeTimeoutMin} 分钟），已强制终止进程树`)
      finish(false, `CLI Agent 执行超时（${req.state.aiEngine.nodeTimeoutMin} 分钟）`)
    }, timeoutMs)

    void startCliAgentRun({
      runId: cliRunId,
      itemId: req.workItem.id,
      profile,
      cwd: safeCwd,
      prompt: combinedPrompt,
      extraDirs: useFile ? [...req.extraDirs, req.stepDir] : req.extraDirs,
      extraEnv: req.extraEnv,
      onOutput: (evt) => {
        if (evt.stream === 'stdout') stdout += evt.text
        else if (evt.stream === 'stderr') stderr += evt.text
        const snippet = evt.text.trim()
        if (snippet) {
          req.onLog(evt.stream === 'stderr' ? 'warn' : 'info', snippet.slice(0, 300))
        }
      },
      onExit: (evt) => {
        if (evt.exitCode === 0) {
          finish(true)
        } else {
          const errText = (stderr || stdout || `CLI 退出码 ${evt.exitCode}`).trim().slice(0, 400)
          finish(false, errText)
        }
      }
    }).then((startRes) => {
      if (req.signal?.aborted) stopCliAgentRun(cliRunId)
      if (!startRes.ok) {
        finish(false, startRes.error || `启动 ${profile.name} 失败`)
      }
    })
  })
}
