export type WorkItemType = 'task' | 'prod_defect' | 'ticket'
export type EnvStatus = 'none' | 'dev' | 'test' | 'staging' | 'ready_prod' | 'prod'
export type AutonomyPreset = 'L1' | 'L2' | 'L3' | 'CUSTOM'
export type PolicyMode = 'human' | 'ai_gated' | 'ai_auto'
export type PolicyRowKey =
  | 'claim'
  | 'requirement'
  | 'solution'
  | 'code_review'
  | 'bug_loop'
  | 'prod_release'

export type GateKind =
  | 'requirement_confirm'
  | 'solution_confirm'
  | 'code_review'
  | 'escalated'
  | 'kb_conflict_fix'

export type StopType =
  | 'guardrail'
  | 'low_confidence'
  | 'circuit_breaker'
  | 'policy'
  | 'manual_brake'
  | 'kb_conflict'

export type PolicyMatrix = Record<PolicyRowKey, Record<WorkItemType, PolicyMode>>

export type RepoRemoteType = 'codeup' | 'gitlab' | 'github' | 'other'

export interface RepoConfig {
  name: string
  localPath: string
  remoteType?: RepoRemoteType
  remoteUrl?: string
  defaultBranch?: string
  testCommand?: string
  highRisk: boolean
}

export interface TeamSpace {
  id: string
  name: string
  kbPath: string
  syncSource: string
  defaultDeploy: string
  defaultWorkflowId?: string
  repos: RepoConfig[]
}

export type AiExecutionMode = 'cli' | 'api'

export interface LlmApiProvider {
  id: string
  name: string
  protocol: 'openai_compat' | 'anthropic'
  baseUrl: string
  apiKey: string
  model: string
  enabled: boolean
}

export interface AiEngineConfig {
  autoPush?: boolean
  defaultMode: AiExecutionMode
  defaultCliId: string
  defaultApiProviderId: string
  analysisMode: AiExecutionMode
  analysisCliId: string
  analysisApiProviderId: string
  reviewerMode: AiExecutionMode
  reviewerCliId: string
  reviewerApiProviderId: string
  maxConcurrentWorkers: number
  nodeTimeoutMin: number
}

export interface StorageSummary {
  dataDir: string
  runsDir: string
  files: Array<{ name: string; bytes: number; exists: boolean }>
  runDirCount: number
}

export interface DiffLine {
  n1: number | null
  n2: number | null
  type: 'ctx' | 'add' | 'del'
  text: string
}

export interface DiffFile {
  name: string
  adds: number
  dels: number
  hunk: string
  lines: DiffLine[]
}

export interface SubtaskPlan {
  repo: string
  summary: string
  targetFiles: string[]
  estimatedRisk: 'low' | 'medium' | 'high'
}

export interface SubTask extends Partial<SubtaskPlan> {
  priorCommit?: string
  unchanged?: boolean
  taskCommits?: string[]
  initialBase?: string
  everPushed?: boolean
  baseCommit?: string
  reviewedTree?: string
  commitId?: string
  pushed?: boolean
  engineKey?: string
  testResult?: { status: 'passed' | 'failed' | 'skipped'; command: string; exitCode?: number; log: string; tail: string }
  repo: string
  repoPath?: string
  branch: string
  worktree: string
  agent: string
  status: string
  tests: string
  files?: DiffFile[]
}

export type VerificationEnv = 'dev' | 'test' | 'staging'
export interface VerificationInput {
  itemId: string
  runId: string
  execId: string
  action: 'verified' | 'bug'
  description?: string
  attachments?: AttachmentImage[]
}

export interface DefectRecord {
  severity?: 'P0' | 'P1' | 'P2' | 'P3'
  blocking?: boolean
  source?: 'tests' | 'deployment' | 'report'
  diagnosis?: 'code_issue' | 'requirement_issue'
  reason?: string
  advice?: string
  evidence?: string
  attachments?: AttachmentImage[]
  attempt?: number
  counter?: string
  id: string
  env: 'dev' | 'test' | 'staging'
  title: string
  status: string
  time: string
}

export interface KbLogEntry {
  time: string
  action: string
  file: string
  note: string
}

export interface AttachmentImage {
  id: string
  name: string
  path: string
  dataUrl?: string
}

export interface FeedbackInput {
  category: '问题反馈' | '功能建议' | '体验改进'
  title: string
  description: string
}

export interface FeedbackReport extends FeedbackInput {
  id: string
  version: string
  createdAt: string
}

export interface FeedbackSettings {
  sharedDir: string
  receiver?: { spaceId: string; repoPath: string; autoStart: boolean }
}

export interface FeedbackSync {
  imported: number
  started: number
  warning?: string
}

export interface ReleaseCheck {
  status: 'available' | 'current' | 'unavailable'
  version?: string
  notes?: string
  message?: string
}

export interface ExternalSource {
  plugin: 'gitlab-selfhosted' | 'yunxiao-projex'
  project: string
  origin: string
  id: string
  category: string
  queued?: boolean
  pendingDocs?: boolean
}

export type SourceAction =
  | { type: 'comment' | 'status'; value: string }
  | { type: 'listMR' | 'createMR'; repo: string }

export interface WorkItem {
  remote?: ExternalSource
  spaceId?: string
  subtasksPlan?: SubtaskPlan[]
  feedback?: { id: string; spaceId: string }
  id: string
  type: WorkItemType
  source: string
  title: string
  stageIdx: number
  env: EnvStatus
  retryCount: number
  changeSummary?: string
  attachments?: AttachmentImage[]
  subtasks: SubTask[]
  intakeDoc: string
  reqDoc: string
  solDoc: string
  defects: DefectRecord[]
  kbLogs: KbLogEntry[]
}

export interface ReviewScores {
  req: number
  arch: number
  test: number
  safety: number
}

export interface CodeReview {
  engine: string
  decision: 'approve' | 'reject' | 'manual'
  scores?: ReviewScores
  summary: string
  riskFlags: string[]
  inlineFindings: Array<{ repo: string; file: string; line: number; severity: string; comment: string }>
}

export interface KbConflict {
  baseline?: string
  targetFile: string
  summary: string
  oldLines: string[]
  newLines: string[]
  updatedDocContent: string
  resolution: 'update_kb' | 'keep_kb' | 'exception_only'
}

export interface ApprovalItem {
  id: string
  itemId: string
  gateKind: GateKind
  gateLabel: string
  stopType: StopType
  stopTag: string
  stopReason: string
  scores?: ReviewScores
  time: string
  kbConflict?: KbConflict
}

export interface InlineComment {
  itemId?: string
  file?: string
  side?: 'old' | 'new'
  id: string
  repo: string
  line: number
  text: string
}

export interface AutopilotRun {
  id: string
  itemId: string
  type: WorkItemType
  title: string
  repo: string
  status: 'running' | 'completed' | 'stopped_guardrail' | 'paused_manual'
  currentStep: number
  coder: string
  reviewer: string
  scores: ReviewScores
  totalScore: number
  liveLog: string
  stopReason: string | null
  reverted: boolean
}

export interface ScannerFeedItem {
  id: string
  type: WorkItemType
  title: string
  status: 'claimed' | 'skipped'
  reason: string
  time: string
}

export interface ReleaseStep {
  name: string
  done: boolean
}

export interface ReleaseTarget {
  repo: string
  branch: string
  commit: string
  tagObject?: string
}

export interface ReleasePreview {
  token: string
  targets: ReleaseTarget[]
  push: boolean
}

export interface ReleasePlan {
  spaceId?: string
  document?: string
  order?: string[]
  inputs?: string
  targets?: ReleaseTarget[]
  push?: boolean
  logs?: string[]
  cleaned?: string[]
  error?: string
  id: string
  name: string
  mode: 'batch' | 'single'
  tag: string
  status: 'pending_approval' | 'releasing' | 'released' | 'failed'
  itemIds: string[]
  adapter: string
  createdAt: string
  rollbackPlan: string
  steps: ReleaseStep[]
}

export interface WorkflowNode {
  env?: VerificationEnv
  id: string
  name: string
  type: 'scanner' | 'agent' | 'gate' | 'action' | 'release_pool'
  policyKey?: PolicyRowKey | ''
  executor: string
  adapter: string
  approvalMode: 'inherit' | 'human' | 'ai_gated' | 'ai_auto'
  hasLoop: boolean
  desc: string
}

export interface WorkflowDefinition {
  id: string
  name: string
  file: string
  nodes: WorkflowNode[]
}

export interface GuardrailsConfig {
  highRiskPaths: boolean
  highRiskPattern: string
  maxAutoRetries: number
  minConfidence: number
  enforceHeterogeneousReview: boolean
  kbConflictStop: boolean
}

export type PromptInjectionMode = 'argv' | 'flag-prompt-interactive' | 'stdin-after-start'

export interface CliAgentProfile {
  id: string
  name: string
  command: string
  argsTemplate: string[]
  interactiveArgs?: string[]
  promptInjectionMode?: PromptInjectionMode
  argvPromptSeparator?: string
  interactiveReadyDelayMs?: number
  roleHint: string
  stdinPrompt?: boolean
  extraDirsFlag?: string
  env?: Record<string, string>
  isCustom?: boolean
}

export type PtySessionState = 'starting' | 'working' | 'idle' | 'exited'

export interface PtySessionInfo {
  sessionId: string
  label: string
  cwd: string
  mode: 'shell' | 'agent_tui'
  agentId?: string
  state: PtySessionState
}

export interface PtyDataEvent {
  sessionId: string
  data: string
}

export interface PtyStatusEvent {
  sessionId: string
  state: PtySessionState
}

export interface PtyExitEvent {
  sessionId: string
  exitCode: number
}

export interface AgentDetectionResult {
  id: string
  name: string
  command: string
  installed: boolean
  runnable?: boolean
  statusLabel?: string
  discoverySource?: string
  resolvedPath?: string
  runtimeExecutable?: string
  version?: string
  hint?: string
}

export interface PluginConfigItem {
  spaceId?: string
  id: string
  category: '工作项与巡检源' | '发布适配器' | '知识库同步' | '编审分离引擎'
  name: string
  desc: string
  connected: boolean
  isKbProvider?: boolean
  detail: string
  config: {
    endpoint: string
    token: string
    extra: string
  }
}

export interface KbHistoryRecord {
  appliedContent?: string
  version: number
  prevContent: string
  updatedBy: string
  time: string
  syncedTo: string
}

export type WorkflowRunStatus =
  | 'idle'
  | 'running'
  | 'paused_human'
  | 'paused_escalated'
  | 'waiting_signal'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type NodeExecutionStatus =
  | 'pending'
  | 'running'
  | 'waiting_human'
  | 'waiting_signal'
  | 'succeeded'
  | 'rejected'
  | 'failed'
  | 'skipped'

export interface NodeExecutionRecord {
  execId: string
  nodeId: string
  nodeName: string
  nodeType: WorkflowNode['type']
  attempt: number
  status: NodeExecutionStatus
  startedAt: string
  finishedAt?: string
  engineUsed?: string
  decision?:
    | 'human_approved'
    | 'human_rejected'
    | 'ai_auto_approved'
    | 'guardrail_stopped'
    | 'circuit_broken'
  confidenceScore?: number
  summary: string
  outputFiles?: string[]
  error?: string
}

export interface WorkflowRunRecord {
  stagingVerified?: string
  verification?: { env: VerificationEnv; execId: string; log: string; tail: string }
  repair?: {
    defectId: string
    codingIndex: number
    phase: 'classify' | 'decision' | 'escalated' | 'manual' | 'repair'
    instruction?: string
  }
  review?: CodeReview
  pendingSubmission?: { nodeIndex: number; push: boolean }
  pendingConflict?: KbConflict
  runId: string
  workItemId: string
  workflowKey: string
  workflowName: string
  currentNodeIndex: number
  currentNodeId: string
  status: WorkflowRunStatus
  retryCounters: Record<string, number>
  startedAt: string
  updatedAt: string
  contextDir: string
  lastError?: string
  executions: NodeExecutionRecord[]
}

export interface DesktopGuiLeaseStatus {
  holderRunId: string | null
  holderItemId: string | null
  acquiredAt: string | null
  queueLength: number
}

export interface EngineRunLogEvent {
  runId: string
  workItemId: string
  nodeId: string
  level: 'info' | 'warn' | 'error'
  text: string
  timestamp: string
}

export interface WorkbenchState {
  feedbackSettings?: FeedbackSettings
  isDemoData?: boolean
  spaceId: string
  spaces: Record<string, TeamSpace>
  activePreset: AutonomyPreset
  policyMatrix: PolicyMatrix
  guardrails: GuardrailsConfig
  aiEngine: AiEngineConfig
  llmProviders: LlmApiProvider[]
  scanner: {
    lastResult?: string
    kbResult?: string
    pollIntervalSec?: number
    enabled: boolean
    intervalSec: number
    rules: string
    lastSyncTime: string
    feed: ScannerFeedItem[]
  }
  autopilotRuns: AutopilotRun[]
  workItems: WorkItem[]
  workflowRuns: Record<string, WorkflowRunRecord>
  approvals: ApprovalItem[]
  inlineComments: InlineComment[]
  releasePlans: ReleasePlan[]
  selectedPoolIds: string[]
  workflows: Record<string, WorkflowDefinition>
  plugins: PluginConfigItem[]
  activeKbProvider: string
  kbHistory: Record<string, KbHistoryRecord>
  agentProfiles: CliAgentProfile[]
}

export interface AgentOutputEvent {
  runId: string
  itemId: string
  stream: 'stdout' | 'stderr' | 'system'
  text: string
  timestamp: string
}

export interface AgentExitEvent {
  runId: string
  itemId: string
  exitCode: number | null
}

export interface DeployExecutionResult {
  ok: boolean
  adapter: string
  env: string
  logs: string[]
  error?: string
}
