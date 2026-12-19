import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join, relative, resolve } from 'node:path'
import YAML from 'yaml'
import { DEFAULT_KB_DOCS } from '../../shared/seed'
import type { GuardrailsConfig, WorkflowDefinition, WorkflowNode } from '../../shared/types'

export function ensureKbRoot(kbRootPath: string, spaceId: string): void {
  const dirs = ['_meta', '_history', 'workflows', 'items', 'releases']
  for (const d of dirs) {
    mkdirSync(kbFilePath(kbRootPath, d), { recursive: true })
  }
  const seedDocs = DEFAULT_KB_DOCS[spaceId] || DEFAULT_KB_DOCS['default-team']
  for (const [relPath, content] of Object.entries(seedDocs)) {
    const abs = kbFilePath(kbRootPath, relPath)
    if (!existsSync(abs)) writeKbFile(kbRootPath, relPath, content)
  }
}

function walkFiles(dir: string, root: string, acc: string[]): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    if (entry === '_history' || entry === '.git') continue
    const full = join(dir, entry)
    const st = lstatSync(full)
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) {
      walkFiles(full, root, acc)
    } else {
      acc.push(relative(root, full).replace(/\\/g, '/'))
    }
  }
}

export function listKbFiles(kbRootPath: string, spaceId: string): string[] {
  ensureKbRoot(kbRootPath, spaceId)
  const files: string[] = []
  walkFiles(kbRootPath, kbRootPath, files)
  return files.sort()
}

function kbFilePath(root: string, relPath: string): string {
  let abs = resolve(root)
  for (const part of relPath.split(/[\\/]/)) {
    if (!part || part === '.' || part === '..' || /[:\0]/.test(part)) throw new Error('无效的知识库相对路径')
    abs = join(abs, part)
    if (lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('知识库不允许跨越符号链接')
  }
  return abs
}

export function readKbFile(kbRootPath: string, relPath: string): string {
  const abs = kbFilePath(kbRootPath, relPath)
  if (!existsSync(abs)) return ''
  return readFileSync(abs, 'utf8')
}

export function writeKbFile(kbRootPath: string, relPath: string, content: string): string {
  const abs = kbFilePath(kbRootPath, relPath)
  mkdirSync(dirname(abs), { recursive: true })
  const tmp = abs + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, content, { flag: 'wx' })
  renameSync(tmp, abs)
  return abs
}

export function applyKbConflictUpdate(
  kbRootPath: string,
  relPath: string,
  newContent: string,
  baseline?: string
): { prevContent: string; writtenPath: string } {
  const prevContent = readKbFile(kbRootPath, relPath)
  if (baseline !== undefined && prevContent !== baseline) throw new Error('知识库原文已变更，请打回重新分析，避免覆盖他人修改。')
  const backupRel = `_history/${relPath.replace(/[\\/]/g, '__')}.v1.bak`
  if (prevContent) {
    writeKbFile(kbRootPath, backupRel, prevContent)
  }
  const writtenPath = writeKbFile(kbRootPath, relPath, newContent)
  return { prevContent, writtenPath }
}

export function serializeWorkflowYaml(wf: WorkflowDefinition, guardrails: GuardrailsConfig): string {
  const doc = {
    apiVersion: 'orca-flow/v1',
    kind: 'Workflow',
    metadata: {
      id: wf.id,
      name: wf.name
    },
    guardrails: {
      minConfidenceToAutoApprove: guardrails.minConfidence,
      maxAutoRetries: guardrails.maxAutoRetries,
      highRiskPathsEnabled: guardrails.highRiskPaths,
      kbConflictStop: guardrails.kbConflictStop
    },
    nodes: wf.nodes.map((n, idx) => ({
      id: n.id,
      name: n.name,
      type: n.type,
      ...(n.type === 'action' && n.env ? { env: n.env } : {}),
      ...(n.policyKey ? { policyKey: n.policyKey } : {}),
      executor: n.executor,
      ...(n.adapter && n.adapter !== '-' ? { adapter: n.adapter } : {}),
      ...(n.type === 'gate' ? { approvalMode: n.approvalMode || 'inherit' } : {}),
      ...(n.hasLoop ? { onFailLoop: { goto: 'coding', maxRetries: guardrails.maxAutoRetries } } : {}),
      ...(n.desc ? { desc: n.desc } : {}),
      ...(wf.nodes[idx + 1] ? { next: wf.nodes[idx + 1].id } : {})
    }))
  }
  return YAML.stringify(doc)
}

export function parseWorkflowYaml(yamlText: string): {
  ok: boolean
  name?: string
  guardrails?: Partial<GuardrailsConfig>
  nodes?: WorkflowNode[]
  error?: string
} {
  try {
    const parsed = YAML.parse(yamlText) as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'YAML 顶层必须是对象' }
    }
    const rawNodes = parsed.nodes
    if (!Array.isArray(rawNodes) || rawNodes.length < 2) {
      return { ok: false, error: 'nodes 列表至少需要包含 2 个有效阶段节点' }
    }
    const nodes: WorkflowNode[] = rawNodes.map((raw, i) => {
      const n = (raw || {}) as Record<string, unknown>
      return {
        id: String(n.id || `stage_${i + 1}`),
        env: ['dev', 'test', 'staging'].includes(String(n.env)) ? n.env as WorkflowNode['env'] : undefined,
        name: String(n.name || '未命名节点'),
        type: (['scanner', 'agent', 'gate', 'action', 'release_pool'].includes(String(n.type))
          ? String(n.type)
          : 'agent') as WorkflowNode['type'],
        policyKey: typeof n.policyKey === 'string' ? (n.policyKey as WorkflowNode['policyKey']) : '',
        executor: String(n.executor || 'cli_agent (claude-code)'),
        adapter: String(n.adapter || '-'),
        approvalMode: (['inherit', 'human', 'ai_gated', 'ai_auto'].includes(String(n.approvalMode))
          ? String(n.approvalMode)
          : 'inherit') as WorkflowNode['approvalMode'],
        hasLoop: Boolean(n.onFailLoop),
        desc: String(n.desc || '')
      }
    })

    const meta = (parsed.metadata || {}) as Record<string, unknown>
    const gr = (parsed.guardrails || {}) as Record<string, unknown>
    const guardrailsPatch: Partial<GuardrailsConfig> = {}
    if (typeof gr.minConfidenceToAutoApprove === 'number') {
      guardrailsPatch.minConfidence = Math.min(99, Math.max(70, Math.round(gr.minConfidenceToAutoApprove)))
    }
    if (typeof gr.maxAutoRetries === 'number') {
      guardrailsPatch.maxAutoRetries = Math.min(10, Math.max(1, Math.round(gr.maxAutoRetries)))
    }
    if (typeof gr.highRiskPathsEnabled === 'boolean') {
      guardrailsPatch.highRiskPaths = gr.highRiskPathsEnabled
    }
    if (typeof gr.kbConflictStop === 'boolean') {
      guardrailsPatch.kbConflictStop = gr.kbConflictStop
    }

    return {
      ok: true,
      name: typeof meta.name === 'string' ? meta.name : undefined,
      guardrails: guardrailsPatch,
      nodes
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `YAML 语法错误: ${err.message}` : 'YAML 解析失败'
    }
  }
}
