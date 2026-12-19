import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PRESET_MATRICES } from '../../../shared/seed'
import type { GuardrailsConfig, WorkflowNode, WorkItem } from '../../../shared/types'
import { LocalStateStore } from '../../services/db-store'
import { extractJsonObject } from '../ai-executor'
import { evaluateGatePolicy, matchesHighRiskPattern } from '../policy-evaluator'
import { DesktopGuiLeaseManager, WorkerPool } from '../resource-coordinator'
import { WorkflowEngine } from '../workflow-engine'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const sampleGuardrails: GuardrailsConfig = {
  highRiskPaths: true,
  highRiskPattern: '**/payment/**, **/migrations/**, **/auth/**',
  maxAutoRetries: 3,
  minConfidence: 90,
  enforceHeterogeneousReview: true,
  kbConflictStop: true
}

const sampleItem: WorkItem = {
  id: 'TASK-501',
  type: 'task',
  source: '手动新建',
  title: '新增导出对账单接口',
  stageIdx: 0,
  env: 'none',
  retryCount: 0,
  subtasks: [
    {
      repo: 'order-service',
      branch: 'feat/task-501',
      worktree: '.worktrees/task-501',
      agent: 'deepseek-harness',
      status: 'pending',
      tests: 'pending'
    }
  ],
  intakeDoc: '需要支持 CSV 导出并包含 UTF-8 BOM。',
  reqDoc: '',
  solDoc: '',
  defects: [],
  kbLogs: []
}

const reqGateNode: WorkflowNode = {
  id: 'confirm_req',
  name: '需求确认',
  type: 'gate',
  policyKey: 'requirement',
  executor: 'matrix',
  adapter: '-',
  approvalMode: 'inherit',
  hasLoop: false,
  desc: ''
}

describe('M2 policy-evaluator (6x3 matrix + hard-stop guardrails)', () => {
  it('matches high-risk glob paths accurately', () => {
    expect(matchesHighRiskPattern(['src/payment/refund.ts'], sampleGuardrails.highRiskPattern)).toContain('payment')
    expect(matchesHighRiskPattern(['db/migrations/001.sql'], sampleGuardrails.highRiskPattern)).toContain('migrations')
    expect(matchesHighRiskPattern(['src/order/export.ts'], sampleGuardrails.highRiskPattern)).toBeNull()
  })

  it('forces human stop on KB conflict even in L3 ai_auto mode', () => {
    const res = evaluateGatePolicy({
      node: reqGateNode,
      workItem: sampleItem,
      policyMatrix: PRESET_MATRICES.L3,
      guardrails: sampleGuardrails,
      spaceRepos: [],
      hasKbConflict: true,
      confidenceScore: 99
    })
    expect(res.allowAutoPass).toBe(false)
    expect(res.stopType).toBe('kb_conflict')
  })

  it('forces human stop on high-risk repo or high-risk file path even in L3', () => {
    const res = evaluateGatePolicy({
      node: reqGateNode,
      workItem: sampleItem,
      policyMatrix: PRESET_MATRICES.L3,
      guardrails: sampleGuardrails,
      spaceRepos: [{ name: 'order-service', localPath: '', highRisk: true }],
      confidenceScore: 98
    })
    expect(res.allowAutoPass).toBe(false)
    expect(res.stopType).toBe('guardrail')
  })

  it('routes L2 ai_gated based on minConfidence threshold', () => {
    const defectItem: WorkItem = { ...sampleItem, type: 'prod_defect' }
    const low = evaluateGatePolicy({
      node: reqGateNode,
      workItem: defectItem,
      policyMatrix: PRESET_MATRICES.L2,
      guardrails: sampleGuardrails,
      spaceRepos: [],
      confidenceScore: 84
    })
    expect(low.allowAutoPass).toBe(false)
    expect(low.stopType).toBe('low_confidence')

    const high = evaluateGatePolicy({
      node: reqGateNode,
      workItem: defectItem,
      policyMatrix: PRESET_MATRICES.L2,
      guardrails: sampleGuardrails,
      spaceRepos: [],
      confidenceScore: 95
    })
    expect(high.allowAutoPass).toBe(true)
  })

  it('trips circuit breaker when retryCount hits maxAutoRetries', () => {
    const res = evaluateGatePolicy({
      node: reqGateNode,
      workItem: { ...sampleItem, retryCount: 3 },
      policyMatrix: PRESET_MATRICES.L3,
      guardrails: sampleGuardrails,
      spaceRepos: [],
      confidenceScore: 99
    })
    expect(res.allowAutoPass).toBe(false)
    expect(res.stopType).toBe('circuit_breaker')
    expect(res.gateKind).toBe('escalated')
  })
})

describe('M2 resource-coordinator (WorkerPool & DesktopGuiLeaseManager)', () => {
  it('enforces single-holder Desktop GUI mutex lease with FIFO handoff', async () => {
    const mgr = new DesktopGuiLeaseManager()
    await mgr.acquire('run-1', 'TASK-1')
    expect(mgr.getStatus().holderRunId).toBe('run-1')
    expect(mgr.getStatus().queueLength).toBe(0)

    let secondAcquired = false
    const p2 = mgr.acquire('run-2', 'TASK-2').then(() => {
      secondAcquired = true
    })
    expect(mgr.getStatus().queueLength).toBe(1)
    expect(secondAcquired).toBe(false)

    mgr.release('run-1')
    await p2
    expect(secondAcquired).toBe(true)
    expect(mgr.getStatus().holderRunId).toBe('run-2')

    mgr.release('run-2')
    expect(mgr.getStatus().holderRunId).toBeNull()
  })

  it('caps WorkerPool concurrency to maxConcurrent', async () => {
    const pool = new WorkerPool()
    let cur = 0
    let peak = 0
    const job = (): Promise<void> =>
      pool.run(2, async () => {
        cur++
        peak = Math.max(peak, cur)
        await new Promise((r) => setTimeout(r, 15))
        cur--
      })
    await Promise.all([job(), job(), job(), job(), job()])
    expect(peak).toBeLessThanOrEqual(2)
  })
})

describe('M2 ai-executor JSON extractor & WorkflowEngine state-machine lifecycle', () => {
  it('extracts JSON from fenced markdown blocks cleanly', () => {
    const parsed = extractJsonObject('分析结果如下：\n```json\n{"reqDoc":"# 需求","kbConflict":null}\n```')
    expect(parsed?.reqDoc).toBe('# 需求')
    expect(parsed?.kbConflict).toBeNull()
  })

  it('persists custom scanner and gate progress, blocks an unverified release_pool and recovers on boot', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orcaflow-engine-test-'))
    tempDirs.push(dir)

    const store = new LocalStateStore(dir)
    const st = store.load()
    // Configure a deterministic 3-node workflow (scanner -> human gate -> release_pool)
    st.workflows['mini-flow'] = {
      id: 'mini-flow',
      name: '极简测试流',
      file: 'workflows/mini.workflow.yaml',
      nodes: [
        { id: 'intake', name: '入池归档', type: 'scanner', executor: 'local', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '' },
        { id: 'req_gate', name: '需求确认', type: 'gate', policyKey: 'requirement', executor: 'matrix', adapter: '-', approvalMode: 'human', hasLoop: false, desc: '' },
        { id: 'pool', name: '进入预上线池', type: 'release_pool', executor: 'local', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '' }
      ]
    }
    st.workItems = [sampleItem]
    store.save(st)

    const logs: string[] = []
    const engine = new WorkflowEngine(store, {
      onStateChanged: () => {},
      onRunLog: (evt) => logs.push(evt.text),
      onGuiLeaseChanged: () => {}
    })

    const startRes = await engine.startRun(sampleItem.id, 'mini-flow')
    expect(startRes.ok).toBe(true)

    // Allow microtasks to execute intake -> pause at human gate
    await new Promise((r) => setTimeout(r, 50))
    const afterStart = store.load()
    const run1 = afterStart.workflowRuns[sampleItem.id]
    expect(run1.status).toBe('paused_human')
    expect(run1.currentNodeId).toBe('req_gate')
    expect(afterStart.approvals.some((a) => a.itemId === sampleItem.id)).toBe(true)

    // Verify 00-intake.md was really written to .kb/
    const kbPath = afterStart.spaces[afterStart.spaceId].kbPath
    expect(existsSync(join(kbPath, 'items', sampleItem.id, '00-intake.md'))).toBe(true)

    // Approval cannot substitute for a verified staging deployment.
    const resumeRes = await engine.resumeGate({
      workItemId: sampleItem.id,
      action: 'approve',
      comment: '需求清晰，确认通过'
    })
    expect(resumeRes.ok).toBe(true)
    await new Promise((r) => setTimeout(r, 50))

    const afterDone = store.load()
    expect(afterDone.workflowRuns[sampleItem.id].status).toBe('failed')
    expect(afterDone.workflowRuns[sampleItem.id].lastError).toContain('Staging')
    expect(afterDone.workItems[0].env).not.toBe('ready_prod')
    expect(existsSync(join(kbPath, 'items', sampleItem.id, '05-change-summary.md'))).toBe(false)
    expect(logs.length).toBeGreaterThan(0)

    // Verify boot recovery resets stale 'running' runs safely to 'paused_human'
    afterDone.workflowRuns[sampleItem.id].status = 'running'
    store.save(afterDone)
    engine.recoverRunsOnBoot()
    expect(store.load().workflowRuns[sampleItem.id].status).toBe('paused_human')
  })
})
