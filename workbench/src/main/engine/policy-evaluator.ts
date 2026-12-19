import type {
  GateKind,
  GuardrailsConfig,
  PolicyMatrix,
  PolicyMode,
  RepoConfig,
  StopType,
  WorkflowNode,
  WorkItem
} from '../../shared/types'

export interface GateEvaluationInput {
  node: WorkflowNode
  workItem: WorkItem
  policyMatrix: PolicyMatrix
  guardrails: GuardrailsConfig
  spaceRepos: RepoConfig[]
  hasKbConflict?: boolean
  touchedFiles?: string[]
  confidenceScore?: number
}

export interface GateEvaluationResult {
  effectiveMode: PolicyMode
  allowAutoPass: boolean
  gateKind: GateKind
  stopType?: StopType
  stopTag?: string
  stopReason: string
}

/**
 * Matches file paths against comma-separated glob-like patterns (e.g. `**\/payment\/**, **\/migrations\/**`).
 */
export function matchesHighRiskPattern(paths: string[], patternCsv: string): string | null {
  const patterns = patternCsv
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  if (patterns.length === 0 || paths.length === 0) return null

  const regexes = patterns.map((glob) => {
    const escaped = glob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*/g, token => token === '**/' ? '(?:.*/)?' : token === '**' ? '.*' : '[^/]*')
    return { glob, re: new RegExp(`^${escaped}$`, 'i') }
  })

  for (const rawPath of paths) {
    const norm = rawPath.replace(/\\/g, '/').replace(/^\.\//, '')
    for (const { glob, re } of regexes) {
      if (re.test(norm) || norm.toLowerCase().includes(glob.replace(/\*/g, '').replace(/\//g, '').toLowerCase())) {
        return `${norm} (命中规则 ${glob})`
      }
    }
  }
  return null
}

export function resolveGateKind(node: WorkflowNode): GateKind {
  if (node.policyKey === 'code_review' || node.adapter === 'orca_diff') return 'code_review'
  if (node.policyKey === 'requirement' || /req|需求/i.test(node.id + node.name)) {
    return 'requirement_confirm'
  }
  if (node.policyKey === 'solution' || /sol|fix|方案/i.test(node.id + node.name)) {
    return 'solution_confirm'
  }
  return 'code_review'
}

export function evaluateGatePolicy(input: GateEvaluationInput): GateEvaluationResult {
  const { node, workItem, policyMatrix, guardrails, spaceRepos, hasKbConflict, touchedFiles = [], confidenceScore } = input
  const gateKind = resolveGateKind(node)

  // Determine effective mode: node override takes precedence over 6x3 policy matrix
  let effectiveMode: PolicyMode = 'human'
  if (node.approvalMode && node.approvalMode !== 'inherit') {
    effectiveMode = node.approvalMode
  } else if (node.policyKey && policyMatrix[node.policyKey]) {
    effectiveMode = policyMatrix[node.policyKey][workItem.type] || 'human'
  }

  // Hard Guardrail 1: Knowledge Base conflict
  if (guardrails.kbConflictStop && hasKbConflict) {
    return {
      effectiveMode,
      allowAutoPass: false,
      gateKind,
      stopType: 'kb_conflict',
      stopTag: '⚠️ 知识库规则冲突',
      stopReason: 'AI 检测到当前需求与本地 .kb/ 业务基线文档存在规则冲突，触发硬刹车红线转人工三选一裁决。'
    }
  }

  // Hard Guardrail 2: Retry circuit breaker
  if (workItem.retryCount >= guardrails.maxAutoRetries) {
    return {
      effectiveMode,
      allowAutoPass: false,
      gateKind: 'escalated',
      stopType: 'circuit_breaker',
      stopTag: `🔁 重试熔断 (${workItem.retryCount}/${guardrails.maxAutoRetries})`,
      stopReason: `自动修复回环次数已达熔断上限（${workItem.retryCount}/${guardrails.maxAutoRetries}），已强制暂停转人工接管。`
    }
  }

  // Hard Guardrail 3: High-risk repo or high-risk file path
  if (guardrails.highRiskPaths) {
    const highRiskRepo = [...workItem.subtasks, ...(workItem.subtasksPlan || [])].find((st) =>
      spaceRepos.some((r) => r.name === st.repo && r.highRisk)
    )
    if (highRiskRepo) {
      return {
        effectiveMode,
        allowAutoPass: false,
        gateKind,
        stopType: 'guardrail',
        stopTag: `🛑 高危仓库 [${highRiskRepo.repo}]`,
        stopReason: `工作项涉及已标记为高危红线的仓库 ${highRiskRepo.repo}，强制人工审核放行。`
      }
    }
    const pathHit = matchesHighRiskPattern(touchedFiles, guardrails.highRiskPattern)
    if (pathHit) {
      return {
        effectiveMode,
        allowAutoPass: false,
        gateKind,
        stopType: 'guardrail',
        stopTag: '🛑 命中高危路径红线',
        stopReason: `改动文件命中高危路径护栏：${pathHit}，已强制刹车转人工把关。`
      }
    }
  }

  if (workItem.feedback && gateKind === 'code_review') {
    return {
      effectiveMode: 'human',
      allowAutoPass: false,
      gateKind: 'code_review',
      stopType: 'guardrail',
      stopTag: 'OrcaFlow 自身迭代',
      stopReason: '自身迭代保留人工终审，请核对反馈、独立审查、代码变更和测试结果。'
    }
  }

  // Policy Mode routing
  if (effectiveMode === 'human') {
    return {
      effectiveMode,
      allowAutoPass: false,
      gateKind,
      stopType: 'policy',
      stopTag: '👤 权责矩阵·人工把关',
      stopReason: `按当前团队人机权责矩阵（${node.name}），该阶段需人工确认后继续推进。`
    }
  }

  if ((effectiveMode === 'ai_gated' || gateKind === 'code_review') &&
      (confidenceScore === undefined || confidenceScore < guardrails.minConfidence)) {
    return {
      effectiveMode,
      allowAutoPass: false,
      gateKind,
      stopType: 'low_confidence',
      stopTag: '置信度不足',
      stopReason: confidenceScore === undefined ? '无有效评分，需要人工复核。' :
        `独立审查评分 ${confidenceScore}/100 低于自动放行门槛 ${guardrails.minConfidence}，转人工复核。`
    }
  }

  return {
    effectiveMode,
    allowAutoPass: true,
    gateKind,
    stopReason: confidenceScore === undefined ? '按权责矩阵自动通过' : `独立审查 ${confidenceScore} 分，自动放行。`
  }
}
