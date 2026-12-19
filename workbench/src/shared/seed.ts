import type {
  AiEngineConfig,
  AutonomyPreset,
  CliAgentProfile,
  LlmApiProvider,
  PluginConfigItem,
  PolicyMatrix,
  PolicyRowKey,
  WorkbenchState,
  WorkflowDefinition
} from './types'

export const POLICY_ROWS: Array<{ key: PolicyRowKey; label: string; desc: string }> = [
  { key: 'claim', label: '外部扫描自动认领', desc: 'Scanner 定时扫描拉取并启动流程' },
  { key: 'requirement', label: '需求确认卡点', desc: '校验颗粒度、边界与验收标准' },
  { key: 'solution', label: '方案确认卡点', desc: '校验多仓拆分、接口契约与风险' },
  { key: 'code_review', label: '代码 Diff 审核', desc: '编码与审查 Agent 强制异构隔离' },
  { key: 'bug_loop', label: '开发/测试 Bug 自愈', desc: '验证失败或提 Bug 自动回环修复' },
  { key: 'prod_release', label: '生产发布放行', desc: '生成上线计划表后打 Tag 发生产' }
]

export const PRESET_MATRICES: Record<Exclude<AutonomyPreset, 'CUSTOM'>, PolicyMatrix> = {
  L1: {
    claim: { task: 'human', prod_defect: 'human', ticket: 'human' },
    requirement: { task: 'human', prod_defect: 'human', ticket: 'human' },
    solution: { task: 'human', prod_defect: 'human', ticket: 'human' },
    code_review: { task: 'human', prod_defect: 'human', ticket: 'human' },
    bug_loop: { task: 'ai_gated', prod_defect: 'ai_gated', ticket: 'ai_gated' },
    prod_release: { task: 'human', prod_defect: 'human', ticket: 'human' }
  },
  L2: {
    claim: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    requirement: { task: 'human', prod_defect: 'ai_gated', ticket: 'ai_auto' },
    solution: { task: 'human', prod_defect: 'human', ticket: 'ai_auto' },
    code_review: { task: 'ai_gated', prod_defect: 'human', ticket: 'ai_auto' },
    bug_loop: { task: 'ai_auto', prod_defect: 'ai_gated', ticket: 'ai_auto' },
    prod_release: { task: 'human', prod_defect: 'ai_gated', ticket: 'ai_auto' }
  },
  L3: {
    claim: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    requirement: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    solution: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    code_review: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    bug_loop: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' },
    prod_release: { task: 'ai_auto', prod_defect: 'ai_auto', ticket: 'ai_auto' }
  }
}

export const DEFAULT_AGENT_PROFILES: CliAgentProfile[] = [
  {
    id: 'deepseek-harness',
    name: 'DeepSeek Harness (dsh)',
    command: 'auto',
    argsTemplate: ['--profile', 'headless', '--approval-policy', 'never', '-'],
    interactiveArgs: ['--profile', 'headless', '--approval-policy', 'ask'],
    promptInjectionMode: 'argv',
    stdinPrompt: true,
    extraDirsFlag: '--add-dir',
    roleHint: 'DeepSeek Harness 官方 CLI（自动探测注册表/PATH，支持 Worktree --add-dir）'
  },
  {
    id: 'workbuddy-codebuddy',
    name: 'WorkBuddy / CodeBuddy CLI',
    command: 'auto',
    argsTemplate: ['-p', '--permission-mode', 'acceptEdits'],
    interactiveArgs: [],
    promptInjectionMode: 'argv',
    stdinPrompt: true,
    extraDirsFlag: '--add-dir',
    roleHint: '腾讯 WorkBuddy / CodeBuddy 终端 Agent（支持交互式 TUI 登录与非交互编码）'
  },
  {
    id: 'antigravity-agy',
    name: 'Antigravity (agy)',
    command: 'auto',
    argsTemplate: ['-p', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'flag-prompt-interactive',
    roleHint: 'Google Antigravity CLI（参考 Orca 交互式接入，自动识别 agy CLI 与桌面端）'
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    command: 'claude',
    argsTemplate: ['-p', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'argv',
    argvPromptSeparator: '--',
    roleHint: '架构分析 / 异构代码审查 / 复杂缺陷定位'
  },
  {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    command: 'codex',
    argsTemplate: ['exec', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'argv',
    argvPromptSeparator: '--',
    roleHint: '隔离 Worktree 并行编码 / 单测生成'
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    command: 'gemini',
    argsTemplate: ['-p', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'flag-prompt-interactive',
    roleHint: '大上下文代码库阅读 / 知识库对齐'
  },
  {
    id: 'opencode',
    name: 'OpenCode CLI',
    command: 'opencode',
    argsTemplate: ['run', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'stdin-after-start',
    interactiveReadyDelayMs: 2200,
    roleHint: '多模型开源本地编码 Agent'
  },
  {
    id: 'qwen-code',
    name: 'Qwen Code CLI',
    command: 'qwen',
    argsTemplate: ['-p', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'stdin-after-start',
    interactiveReadyDelayMs: 1800,
    roleHint: '通义千问开源本地终端编码 Agent'
  },
  {
    id: 'cursor-agent',
    name: 'Cursor Agent CLI',
    command: 'cursor-agent',
    argsTemplate: ['-p', '{prompt}'],
    interactiveArgs: [],
    promptInjectionMode: 'argv',
    roleHint: 'Cursor 命令行编码 Agent（需安装 cursor-agent）'
  },
  {
    id: 'aider',
    name: 'Aider CLI',
    command: 'aider',
    argsTemplate: ['--message', '{prompt}', '--yes'],
    interactiveArgs: [],
    promptInjectionMode: 'stdin-after-start',
    interactiveReadyDelayMs: 1800,
    roleHint: '开源 Git 结对编程终端 Agent'
  }
]

export const DEFAULT_LLM_PROVIDERS: LlmApiProvider[] = [
  {
    id: 'openai-compat',
    name: 'OpenAI 兼容接口（DeepSeek / 通义千问 / 中转站）',
    protocol: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    enabled: false
  },
  {
    id: 'anthropic-api',
    name: 'Anthropic Claude API',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: '',
    model: 'claude-sonnet-4-20250514',
    enabled: false
  }
]

export const DEFAULT_AI_ENGINE_CONFIG: AiEngineConfig = {
  defaultMode: 'cli',
  defaultCliId: 'deepseek-harness',
  defaultApiProviderId: 'openai-compat',
  analysisMode: 'cli',
  analysisCliId: 'deepseek-harness',
  analysisApiProviderId: 'openai-compat',
  reviewerMode: 'api',
  reviewerCliId: 'codex',
  reviewerApiProviderId: 'openai-compat',
  maxConcurrentWorkers: 4,
  nodeTimeoutMin: 20
}

export const DEFAULT_PLUGINS: PluginConfigItem[] = [
  {
    id: 'yunxiao-projex',
    category: '工作项与巡检源',
    name: '阿里云效 Projex（含腾讯文档需求链接）',
    desc: '拉取云效需求、任务、线上缺陷与测试 Bug，自动识别需求关联的腾讯文档链接并落盘至 .kb/',
    connected: false,
    detail: '支持组织 ID + 个人访问令牌（待配置）',
    config: { endpoint: 'https://openapi-rdc.aliyuncs.com', token: '', extra: 'orgId=;projectId=;viewIdentifier=;category=Req,Task,Bug' }
  },
  {
    id: 'gitlab-selfhosted',
    category: '工作项与巡检源',
    name: '自建 GitLab（仓库 / Issues / MR）',
    desc: '对接团队私有化部署 GitLab，拉取 Issue 与 MR 状态并配合本地 Worktree',
    connected: false,
    detail: '私有化 GitLab API（待配置）',
    config: { endpoint: 'https://gitlab.your-company.internal/api/v4', token: '', extra: 'projectId=' }
  },
  {
    id: 'yunxiao-flow',
    category: '发布适配器',
    name: '阿里云效 Flow',
    desc: '触发阿里云效 Dev / Test / Staging / Prod 流水线并轮询发布状态',
    connected: false,
    detail: '支持多环境流水线 ID 映射',
    config: { endpoint: 'https://openapi-rdc.aliyuncs.com', token: '', extra: 'orgId=;dev=;test=;staging=;prod=' }
  },
  {
    id: 'jenkins-selfhosted',
    category: '发布适配器',
    name: '自建 Jenkins',
    desc: '触发私有部署 Jenkins Job（支持 API Token、带参数构建分支/Tag 与构建日志轮询）',
    connected: false,
    detail: '支持 buildWithParameters + 状态轮询',
    config: { endpoint: 'https://jenkins.your-company.internal/job/your-service/buildWithParameters', token: '', extra: 'user:apiToken' }
  },
  {
    id: 'webhook',
    category: '发布适配器',
    name: '通用 Webhook（真实 HTTP 执行）',
    desc: '向任意 CI/CD 或飞书/钉钉/企微流水线发送 POST Webhook 触发部署',
    connected: true,
    detail: '已支持真实 HTTP POST 触发',
    config: { endpoint: 'https://httpbin.org/post', token: '', extra: 'Timeout 30s' }
  },
  {
    id: 'shell',
    category: '发布适配器',
    name: '本地 Shell 脚本（真实本机执行）',
    desc: '直接在仓库目录运行本机部署命令（如 pnpm deploy / mvn / kubectl）',
    connected: true,
    detail: '已支持真实本机命令执行',
    config: { endpoint: 'echo "[OrcaFlow Deploy] env=$ORCA_ENV tag=$ORCA_TAG"', token: '', extra: 'Shell: PowerShell/sh' }
  },
  {
    id: 'kb-local-git',
    category: '知识库同步',
    name: '本地 .kb/（Git 仓库同步）',
    desc: '直接读写本地 .kb/ 目录并通过 Codeup / GitLab Git 推送共享，零外部依赖',
    connected: true,
    isKbProvider: true,
    detail: '当前默认：本地 Markdown + Git 版本留痕',
    config: { endpoint: 'origin/main', token: '', extra: 'autoPush=false' }
  },
  {
    id: 'kb-tencent-doc',
    category: '知识库同步',
    name: '腾讯文档链接解析与同步',
    desc: '解析阿里云效需求中关联的腾讯文档链接正文，支持文档变更回写提醒与同步',
    connected: false,
    isKbProvider: true,
    detail: '适配云效需求点关联腾讯文档场景',
    config: { endpoint: 'https://docs.qq.com/openapi/mcp', token: '', extra: '' }
  },
  {
    id: 'kb-yunxiao',
    category: '知识库同步',
    name: '阿里云效知识库',
    desc: '通过团队提供的 HTTPS 转接接口同步本地 Markdown 到云效知识库',
    connected: false,
    isKbProvider: true,
    detail: '目标空间：待配置',
    config: { endpoint: '', token: '', extra: 'spaceId=;autoPush=false' }
  }
]

export const DEFAULT_WORKFLOWS: Record<string, WorkflowDefinition> = {
  'default-rd': {
    id: 'team-standard-rd',
    name: '标准产品研发流程',
    file: 'workflows/default-rd.workflow.yaml',
    nodes: [
      { id: 'scanner_claim', name: '同步或新建任务/缺陷/工单', type: 'scanner', executor: '阿里云效 Projex / 本地新建', adapter: 'yunxiao-projex', approvalMode: 'inherit', hasLoop: false, desc: '自动识别云效关联腾讯文档链接并写入 00-intake.md' },
      { id: 'analyze', name: 'AI 读取代码仓与 .kb/ 知识库', type: 'agent', executor: '按设置（API / CLI）', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '生成 01-requirement.md、02-solution.md 与知识库冲突提案' },
      { id: 'confirm_req', name: '需求确认（智能决策门）', type: 'gate', policyKey: 'requirement', executor: '按权责矩阵路由', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '冲突检测 + 按矩阵决定人工/AI放行' },
      { id: 'confirm_sol', name: '方案确认（智能决策门）', type: 'gate', policyKey: 'solution', executor: '按权责矩阵路由', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '命中高危红线（payment/DDL）强制刹车转人工' },
      { id: 'coding', name: '多仓库 Worktree 并行编码', type: 'agent', executor: '按设置（编码引擎）', adapter: 'git_worktree', approvalMode: 'inherit', hasLoop: false, desc: '按方案拆分多仓库创建真实 Git Worktree 并行编码与跑单测' },
      { id: 'code_review', name: '代码 Diff 审核（编审分离）', type: 'gate', policyKey: 'code_review', executor: '独立审查引擎 / 人工', adapter: 'orca_diff', approvalMode: 'inherit', hasLoop: false, desc: '编码与审查强制异构隔离，支持行级批注打回' },
      ...(['dev', 'test', 'staging'] as const).map(env => ({
        id: 'deploy_' + env, env, name: '发布并验证 ' + env, type: 'action' as const, executor: '发布适配器',
        adapter: '-', approvalMode: 'inherit' as const, hasLoop: true, desc: '等待验证信号，失败时归因并回环修复'
      })),
      { id: 'release_prod', name: '预上线池 → 填上线计划表 → 发生产', type: 'release_pool', executor: 'AI 填表 + 发布适配器', adapter: 'jenkins-selfhosted', approvalMode: 'inherit', hasLoop: false, desc: '支持批次聚合或单任务直发，安全锁确认后打 Tag 发生产' }
    ]
  },
  hotfix: {
    id: 'team-hotfix',
    name: '紧急生产缺陷热修复',
    file: 'workflows/hotfix.workflow.yaml',
    nodes: [
      { id: 'locate_bug', name: 'AI 读取告警与代码快速定位', type: 'agent', executor: '按设置（API / CLI）', adapter: 'yunxiao-projex', approvalMode: 'inherit', hasLoop: false, desc: '定位生产缺陷根因并给出最小修复方案' },
      { id: 'confirm_fix', name: '热修复方案快速确认', type: 'gate', policyKey: 'solution', executor: '按权责矩阵路由', adapter: '-', approvalMode: 'human', hasLoop: false, desc: '确认影响面与回滚方案' },
      { id: 'hotfix_code', name: 'Hotfix Worktree 修复与回归单测', type: 'agent', executor: '按设置（编码引擎）', adapter: 'git_worktree', approvalMode: 'inherit', hasLoop: false, desc: '基于生产分支切 hotfix 修复' },
      { id: 'code_review', name: '代码 Diff 审核', type: 'gate', policyKey: 'code_review', executor: '独立审查引擎 / 人工', adapter: 'orca_diff', approvalMode: 'inherit', hasLoop: false, desc: '快速审核最小变更' },
      { id: 'staging_prod', env: 'staging', name: '发布并验证 Staging', type: 'action', executor: '发布适配器', adapter: '-', approvalMode: 'inherit', hasLoop: true, desc: '跳过 Dev/Test，验证热修复' },
      { id: 'release_prod', name: '生成摘要并进入预上线池', type: 'release_pool', executor: '分析引擎', adapter: '-', approvalMode: 'inherit', hasLoop: false, desc: '单任务上线计划与生产安全锁' }
    ]
  }
}

export const DEFAULT_KB_DOCS: Record<string, Record<string, string>> = {
  'default-team': {
    '_meta/architecture.md': `# 团队服务架构与代码仓说明\n\n> 在「设置 → 团队空间与仓库」绑定你的阿里云效 Codeup / 自建 GitLab 本地目录后，可在此补充仓库职责与核心规范，AI 读取需求与写代码时会自动参考本文件。\n`,
    '_meta/deploy-rules.md': `# 分支与发布规范\n\n1. 开发分支命名建议：\`feat/{ITEM-ID}-{repo}\` 或 \`hotfix/{ITEM-ID}\`\n2. 高危目录（支付 / 鉴权 / DB 迁移）默认强制人工方案确认\n3. 发布工具支持阿里云效 Flow、自建 Jenkins、Webhook 或本地 Shell\n`
  },
  'core-trade': {
    '_meta/coupon-rules.md': `# 满减券部分退款业务规则 (v1 · 现行基线)\n\n## 部分子订单退款规则\n- 用户发起部分子订单退款时：整单不退满减券，仅退还实付现金。\n- 多张券叠加场景：按平台券优先原则不拆分。\n- 运费券：不参与任何分摊计算。\n`,
    '_meta/architecture.md': `# 核心交易研发组服务拓扑\n\n- \`order-service\`: 订单主域、退款分摊、报表导出\n- \`coupon-service\`: 满减券、平台券核销与过期扫描\n- \`payment-gateway\` [高危红线]: 渠道支付回调与清结算账务\n- \`admin-web\`: 运营后台 React 管理端\n`,
    '_meta/deploy-rules.md': `# 团队分支与发布规范\n\n1. 开发分支命名：\`feat/{ITEM-ID}-{repo}\` 或 \`hotfix/{ITEM-ID}\`\n2. \`payment-gateway\` 与所有 DB DDL 必须经过人工方案确认\n3. 常规发布窗口：每周二/四 19:00，紧急缺陷可单任务直发\n`
  },
  'growth-fe': {
    '_meta/architecture.md': `# 增长前端架构\n\n- \`growth-web\`: 营销活动落地页 (Next.js)\n- \`miniapp-h5\`: 微信生态 H5 与小程序\n- \`bff-edge\`: 边缘聚合层\n`,
    '_meta/deploy-rules.md': `# 前端三环境发布规范\n\n1. PR 自动生成 Preview 预览地址\n2. 合并 main 分支后由流水线自动构建发布\n`
  }
}

/** 干净的正式工作区默认初始状态（无演示假任务/假审批） */
export function createCleanState(defaultKbBaseDir = '.kb'): WorkbenchState {
  const defaultKb = `${defaultKbBaseDir}/default-team`
  return {
    isDemoData: false,
    spaceId: 'default-team',
    spaces: {
      'default-team': {
        id: 'default-team',
        name: '我的研发团队',
        kbPath: defaultKb,
        syncSource: '阿里云效 Projex',
        defaultDeploy: 'yunxiao-flow',
        defaultWorkflowId: 'default-rd',
        repos: []
      }
    },
    activePreset: 'L1',
    policyMatrix: JSON.parse(JSON.stringify(PRESET_MATRICES.L1)),
    guardrails: {
      highRiskPaths: true,
      highRiskPattern: '**/payment/**, **/migrations/**, **/auth/**',
      maxAutoRetries: 3,
      minConfidence: 90,
      enforceHeterogeneousReview: true,
      kbConflictStop: true
    },
    aiEngine: JSON.parse(JSON.stringify(DEFAULT_AI_ENGINE_CONFIG)),
    llmProviders: JSON.parse(JSON.stringify(DEFAULT_LLM_PROVIDERS)),
    scanner: {
      enabled: false,
      intervalSec: 120,
      rules: '阿里云效 Projex · 待配置拉取规则',
      lastSyncTime: '尚未同步',
      feed: []
    },
    autopilotRuns: [],
    workItems: [],
    workflowRuns: {},
    approvals: [],
    inlineComments: [],
    releasePlans: [],
    selectedPoolIds: [],
    workflows: JSON.parse(JSON.stringify(DEFAULT_WORKFLOWS)),
    plugins: JSON.parse(JSON.stringify(DEFAULT_PLUGINS)),
    activeKbProvider: '本地 .kb/（Git 仓库同步）',
    kbHistory: {},
    agentProfiles: [...DEFAULT_AGENT_PROFILES]
  }
}

export function createInitialState(defaultKbBaseDir = '.kb'): WorkbenchState {
  const coreKb = `${defaultKbBaseDir}/core-trade`
  const feKb = `${defaultKbBaseDir}/growth-fe`
  return {
    isDemoData: true,
    spaceId: 'core-trade',
    spaces: {
      'core-trade': {
        id: 'core-trade',
        name: '核心交易研发组（示例）',
        kbPath: coreKb,
        syncSource: '阿里云效 Projex',
        defaultDeploy: 'yunxiao-flow',
        defaultWorkflowId: 'default-rd',
        repos: [
          { name: 'order-service', localPath: '', remoteType: 'codeup', defaultBranch: 'main', testCommand: 'pnpm test', highRisk: false },
          { name: 'coupon-service', localPath: '', remoteType: 'codeup', defaultBranch: 'main', testCommand: 'pnpm test', highRisk: false },
          { name: 'admin-web', localPath: '', remoteType: 'gitlab', defaultBranch: 'main', testCommand: 'pnpm test', highRisk: false },
          { name: 'payment-gateway', localPath: '', remoteType: 'codeup', defaultBranch: 'main', testCommand: 'mvn test', highRisk: true }
        ]
      },
      'growth-fe': {
        id: 'growth-fe',
        name: '增长前端团队（示例）',
        kbPath: feKb,
        syncSource: '自建 GitLab',
        defaultDeploy: 'jenkins-selfhosted',
        defaultWorkflowId: 'default-rd',
        repos: [
          { name: 'growth-web', localPath: '', remoteType: 'gitlab', defaultBranch: 'main', testCommand: 'pnpm test', highRisk: false },
          { name: 'miniapp-h5', localPath: '', remoteType: 'gitlab', defaultBranch: 'main', testCommand: 'pnpm test', highRisk: false }
        ]
      }
    },
    activePreset: 'L2',
    policyMatrix: JSON.parse(JSON.stringify(PRESET_MATRICES.L2)),
    guardrails: {
      highRiskPaths: true,
      highRiskPattern: '**/payment/**, **/migrations/**, **/auth/**',
      maxAutoRetries: 3,
      minConfidence: 90,
      enforceHeterogeneousReview: true,
      kbConflictStop: true
    },
    aiEngine: JSON.parse(JSON.stringify(DEFAULT_AI_ENGINE_CONFIG)),
    llmProviders: JSON.parse(JSON.stringify(DEFAULT_LLM_PROVIDERS)),
    scanner: {
      enabled: true,
      intervalSec: 120,
      rules: '阿里云效 · label:ai-ready OR type:ticket,prod_defect',
      lastSyncTime: '2 分钟前',
      feed: [
        {
          id: 'YX-7790',
          type: 'ticket',
          title: '导出报表时区默认使用东八区 UTC+8',
          status: 'claimed',
          reason: '命中 [ticket + ai-ready] → 自动认领',
          time: '2 分钟前'
        },
        {
          id: 'YX-4450',
          type: 'task',
          title: '双十二大促首页全新视觉改版',
          status: 'skipped',
          reason: '已跳过：缺少结构化验收标准，已通知产品补全',
          time: '9 分钟前'
        },
        {
          id: 'YX-4447',
          type: 'task',
          title: '清结算账务核心表结构拆分',
          status: 'skipped',
          reason: '已跳过：标记了排除标签 [manual-only]',
          time: '14 分钟前'
        }
      ]
    },
    autopilotRuns: [
      {
        id: 'RUN-201',
        itemId: 'TASK-201',
        type: 'task',
        title: '商家端批量导入 SKU 价格增加异步进度条',
        repo: 'order-service + admin-web',
        status: 'running',
        currentStep: 3,
        coder: 'Codex + Claude Code',
        reviewer: '待编码后异构审查',
        scores: { req: 94, arch: 92, test: 0, safety: 100 },
        totalScore: 93,
        liveLog: '[16:22:15] 正在 .worktrees/TASK-201-order 编写异步队列单测 (14/18)...',
        stopReason: null,
        reverted: false
      },
      {
        id: 'RUN-7790',
        itemId: 'TICKET-790',
        type: 'ticket',
        title: '导出报表时区默认使用东八区 UTC+8',
        repo: 'order-service',
        status: 'completed',
        currentStep: 5,
        coder: 'Codex',
        reviewer: 'Claude Code 异构审查',
        scores: { req: 98, arch: 96, test: 100, safety: 100 },
        totalScore: 98,
        liveLog: '[16:18:42] Staging 回归通过 → 已写入 05-change-summary.md 并入预上线池 ✓',
        stopReason: null,
        reverted: false
      }
    ],
    workItems: [
      {
        id: 'TASK-204',
        type: 'task',
        source: '云效 #YX-4421',
        title: '优惠券叠加核销支持部分商品分摊退款',
        stageIdx: 1,
        env: 'none',
        retryCount: 0,
        subtasks: [
          {
            repo: 'coupon-service',
            branch: '待确认后创建',
            worktree: '.worktrees/TASK-204-coupon',
            agent: 'Codex',
            status: '待分发',
            tests: '待运行'
          },
          {
            repo: 'order-service',
            branch: '待确认后创建',
            worktree: '.worktrees/TASK-204-order',
            agent: 'Claude Code',
            status: '待分发',
            tests: '待运行'
          }
        ],
        intakeDoc:
          '多张满减券叠加核销后发起部分子订单退款，需按实付比例分摊券额。\n产品沟通：尾差 1 分归属最后一个未退子单；运费券不参与分摊。',
        reqDoc:
          '# 需求颗粒度（AI 读仓 + .kb/ 生成）\n- 按子订单实付金额比例分摊满减券，精确到分，尾差归末单。\n- 排除运费券与不可退品类券。\n- 覆盖 2 券叠加 + 3 子单分批全退单测，总误差为 0。',
        solDoc: '',
        defects: [],
        kbLogs: [
          {
            time: '14:13',
            action: '写入需求草稿',
            file: 'items/TASK-204/01-requirement.md',
            note: '检测到与 _meta/coupon-rules.md 规则冲突，等待人工裁决'
          }
        ]
      },
      {
        id: 'BUG-891',
        type: 'prod_defect',
        source: '云效 #YX-9012',
        title: '支付回调并发幂等键缺失导致偶发重复记账',
        stageIdx: 2,
        env: 'none',
        retryCount: 0,
        subtasks: [
          {
            repo: 'payment-gateway',
            branch: 'hotfix/BUG-891',
            worktree: '.worktrees/BUG-891-pay',
            agent: 'Claude Code',
            status: '红线拦截',
            tests: '待运行'
          }
        ],
        intakeDoc: '渠道双通道回调 5ms 内并发到达导致重复记账 3 笔。',
        reqDoc: '# 根因已确认\nPaymentCallbackHandler 缺少数据库唯一索引与分布式互斥锁。',
        solDoc:
          '# 修复方案（命中支付与 DDL 红线）\n1. 为 pay_ledger 添加唯一索引（在线 DDL，先清理历史 3 条重复脏数据）。\n2. 入口加 Redisson 锁（TTL 15s）并幂等捕获 DuplicateKeyException。',
        defects: [],
        kbLogs: [
          {
            time: '11:08',
            action: '红线刹车',
            file: 'items/BUG-891/02-solution.md',
            note: '命中 payment-gateway 红线，挂起等待人工确认'
          }
        ]
      },
      {
        id: 'TASK-198',
        type: 'task',
        source: '云效 #YX-4380',
        title: '会员等级成长值实时看板与明细导出',
        stageIdx: 4,
        env: 'none',
        retryCount: 1,
        subtasks: [
          {
            repo: 'order-service',
            branch: 'feat/TASK-198-order',
            worktree: '.worktrees/TASK-198-order',
            agent: 'Codex',
            status: '待人工审核',
            tests: '42/42 通过',
            files: [
              {
                name: 'src/service/MemberGrowthService.ts',
                adds: 14,
                dels: 2,
                hunk: '@@ -28,6 +28,18 @@ export class MemberGrowthService {',
                lines: [
                  { n1: 28, n2: 28, type: 'ctx', text: '  async getRealtimeBoard(userId: string) {' },
                  { n1: 29, n2: null, type: 'del', text: '    return this.repo.findLegacyScore(userId);' },
                  { n1: null, n2: 29, type: 'add', text: '    const cacheKey = `member:growth:${userId}`;' },
                  { n1: null, n2: 30, type: 'add', text: '    const cached = await this.redis.getJson(cacheKey);' },
                  { n1: null, n2: 31, type: 'add', text: '    if (cached) return cached;' },
                  { n1: null, n2: 32, type: 'add', text: '    const summary = await this.repo.aggregateRealtimeGrowth(userId);' },
                  { n1: null, n2: 33, type: 'add', text: '    await this.redis.setJson(cacheKey, summary, { ttlSec: 60 });' },
                  { n1: null, n2: 34, type: 'add', text: '    return summary;' },
                  { n1: 30, n2: 35, type: 'ctx', text: '  }' },
                  { n1: null, n2: 37, type: 'add', text: '  async exportDetailsCsv(query: GrowthExportQuery) {' },
                  { n1: null, n2: 38, type: 'add', text: '    const MAX_ROWS = 50000;' },
                  { n1: null, n2: 39, type: 'add', text: '    return this.streamExporter.toCsv(query, { limit: MAX_ROWS });' },
                  { n1: null, n2: 40, type: 'add', text: '  }' }
                ]
              }
            ]
          },
          {
            repo: 'admin-web',
            branch: 'feat/TASK-198-web',
            worktree: '.worktrees/TASK-198-web',
            agent: 'Claude Code',
            status: 'AI 预审 96 分',
            tests: '18/18 通过',
            files: [
              {
                name: 'src/pages/member/GrowthBoard.tsx',
                adds: 8,
                dels: 1,
                hunk: '@@ -12,4 +12,11 @@ export function GrowthBoard() {',
                lines: [
                  { n1: 12, n2: 12, type: 'ctx', text: '  const { data } = useGrowthSummary();' },
                  { n1: 13, n2: null, type: 'del', text: '  return <div>Legacy View</div>;' },
                  { n1: null, n2: 13, type: 'add', text: '  return (' },
                  { n1: null, n2: 14, type: 'add', text: '    <BoardLayout title="会员成长值实时看板">' },
                  { n1: null, n2: 15, type: 'add', text: '      <RealtimeMetricCards metrics={data.metrics} />' },
                  { n1: null, n2: 16, type: 'add', text: '      <ExportCsvButton query={data.filter} />' },
                  { n1: null, n2: 17, type: 'add', text: '    </BoardLayout>' },
                  { n1: null, n2: 18, type: 'add', text: '  );' }
                ]
              }
            ]
          }
        ],
        intakeDoc: '运营后台新增会员成长值实时看板与 CSV 导出。',
        reqDoc: '# 已确认需求\n延迟 <= 60s，支持导出最近 90 天明细。',
        solDoc: '# 已确认方案\nRedis 60s 缓存 + 流式导出。',
        defects: [
          {
            id: 'DEV-01',
            env: 'dev',
            title: 'CSV 表头缺 UTF-8 BOM 导致乱码',
            status: '已自愈修复 (1/3)',
            time: '13:40'
          }
        ],
        kbLogs: [
          {
            time: '12:22',
            action: '同步开发分支',
            file: 'items/TASK-198/03-branches.json',
            note: '创建 order-service 与 admin-web 双 Worktree'
          },
          {
            time: '13:45',
            action: '置信度门控',
            file: 'items/TASK-198/03-branches.json',
            note: '异构审查 84 分 (<90) 转人工代码审核'
          }
        ]
      },
      {
        id: 'TASK-201',
        type: 'task',
        source: '本地新建',
        title: '商家端批量导入 SKU 价格增加异步进度条',
        stageIdx: 3,
        env: 'none',
        retryCount: 0,
        subtasks: [
          {
            repo: 'order-service',
            branch: 'feat/TASK-201-order',
            worktree: '.worktrees/TASK-201-order',
            agent: 'Codex',
            status: '编码中',
            tests: '14/18 运行中',
            files: [
              {
                name: 'src/jobs/SkuImportWorker.ts',
                adds: 4,
                dels: 1,
                hunk: '@@ -10,2 +10,5 @@ export class SkuImportWorker {',
                lines: [
                  { n1: 10, n2: 10, type: 'ctx', text: '  async processBatch(jobId: string, rows: SkuRow[]) {' },
                  { n1: 11, n2: null, type: 'del', text: '    await this.repo.bulkUpsertSync(rows);' },
                  { n1: null, n2: 11, type: 'add', text: '    for (let i = 0; i < rows.length; i += 200) {' },
                  { n1: null, n2: 12, type: 'add', text: '      await this.repo.bulkUpsert(rows.slice(i, i + 200));' },
                  { n1: null, n2: 13, type: 'add', text: '      await this.redis.set(`import:progress:${jobId}`, Math.round(((i + 200) / rows.length) * 100));' },
                  { n1: null, n2: 14, type: 'add', text: '    }' }
                ]
              }
            ]
          },
          {
            repo: 'admin-web',
            branch: 'feat/TASK-201-ui',
            worktree: '.worktrees/TASK-201-web',
            agent: 'Claude Code',
            status: '编码中',
            tests: '10/10 通过',
            files: []
          }
        ],
        intakeDoc: '商家批量导入 2000+ SKU 超时，改为异步队列 + 进度条轮询。',
        reqDoc: '# 已确认需求\n支持 5000 行 Excel 异步导入。',
        solDoc: '# 已确认方案\n分片 200 行入库 + Redis 进度键。',
        defects: [],
        kbLogs: [{ time: '14:55', action: '并行分发', file: 'items/TASK-201/03-branches.json', note: '已建立 2 个 Worktree 并行编码' }]
      },
      {
        id: 'TASK-192',
        type: 'task',
        source: '云效 #YX-4310',
        title: '物流轨迹异常重试退避策略升级',
        stageIdx: 6,
        env: 'test',
        retryCount: 3,
        subtasks: [
          {
            repo: 'order-service',
            branch: 'feat/TASK-192-retry',
            worktree: '.worktrees/TASK-192-order',
            agent: 'Codex',
            status: '熔断挂起',
            tests: '失败 (2/19 并发冲突)'
          }
        ],
        intakeDoc: '第三方快递接口限流时，固定 1 分钟重试打爆配额，改为指数退避（1m/5m/15m/60m）。',
        reqDoc: '# 已确认需求\n指数退避重投。',
        solDoc: '# 已确认方案\n延迟队列 + 死信幂等消费。',
        defects: [
          { id: 'YX-BUG-881', env: 'test', title: '死信队列消费幂等冲突（Attempt 1/3: 调整 ACK 时机仍失败）', status: '失败', time: '14:10' },
          { id: 'YX-BUG-881', env: 'test', title: '死信队列消费幂等冲突（Attempt 2/3: 增加幂等键前缀并发冲突）', status: '失败', time: '14:25' },
          { id: 'YX-BUG-881', env: 'test', title: '死信队列消费幂等冲突（Attempt 3/3: 悲观锁超时触发熔断）', status: '熔断刹车', time: '14:40' }
        ],
        kbLogs: [{ time: '14:42', action: '触发熔断保护', file: 'items/TASK-192/04-defects.md', note: '连续 3 次自动修复失败，挂起等待人工接管' }]
      },
      {
        id: 'TICKET-790',
        type: 'ticket',
        source: '云效巡检认领',
        title: '导出报表时区默认使用东八区 UTC+8',
        stageIdx: 8,
        env: 'ready_prod',
        retryCount: 0,
        changeSummary: '【AI 全自动交付】统一导出格式化器时区为 Asia/Shanghai，异构审查 98 分自动通过，无 DB 变更，支持秒级回滚。',
        subtasks: [
          {
            repo: 'order-service',
            branch: 'auto/TICKET-790',
            worktree: '.worktrees/TICKET-790',
            agent: 'Codex → Claude',
            status: '已入预上线池',
            tests: '28/28 通过',
            files: [
              {
                name: 'src/utils/ReportDateFormatter.ts',
                adds: 2,
                dels: 1,
                hunk: '@@ -6,3 +6,4 @@ export function formatExportDate(ts: number) {',
                lines: [
                  { n1: 6, n2: null, type: 'del', text: '  return dayjs(ts).utc().format("YYYY-MM-DD HH:mm:ss");' },
                  { n1: null, n2: 6, type: 'add', text: '  // Default to Asia/Shanghai (UTC+8)' },
                  { n1: null, n2: 7, type: 'add', text: '  return dayjs(ts).tz("Asia/Shanghai").format("YYYY-MM-DD HH:mm:ss");' }
                ]
              }
            ]
          }
        ],
        intakeDoc: '财务导出日期比北京时间少 8 小时。',
        reqDoc: '# AI 98分通过\n统一输出东八区时间。',
        solDoc: '# AI 97分通过\n修改 ReportDateFormatter 默认时区。',
        defects: [],
        kbLogs: [{ time: '16:18', action: 'AI 全自动入池', file: 'items/TICKET-790/05-change-summary.md', note: '异构审查 98 分通过，Staging 回归全过' }]
      },
      {
        id: 'TASK-185',
        type: 'task',
        source: '云效 #YX-4255',
        title: '订单详情页新增发票电子凭证一键重发',
        stageIdx: 8,
        env: 'ready_prod',
        retryCount: 0,
        changeSummary: '新增电子发票重发接口与前端按钮，仅影响发票域，无 DB Schema 变更，支持直接回滚镜像。',
        subtasks: [{ repo: 'order-service', branch: 'feat/TASK-185', worktree: '.worktrees/TASK-185', agent: 'Codex', status: '已入池', tests: '34/34 通过' }],
        intakeDoc: '电子发票重发。',
        reqDoc: '# 已确认',
        solDoc: '# 已确认',
        defects: [],
        kbLogs: [{ time: '昨天 18:10', action: '同步预上线表', file: 'items/TASK-185/05-change-summary.md', note: 'Staging 通过，已入预上线池' }]
      },
      {
        id: 'BUG-876',
        type: 'prod_defect',
        source: '云效 #YX-8904',
        title: '修复优惠券过期定时任务跨零点漏扫描问题',
        stageIdx: 8,
        env: 'ready_prod',
        retryCount: 0,
        changeSummary: '修正 SQL 边界 `<` 为 `<=`，补充跨零点 UTC+8 回归单测，仅影响 coupon-service。',
        subtasks: [{ repo: 'coupon-service', branch: 'hotfix/BUG-876', worktree: '.worktrees/BUG-876', agent: 'Claude Code', status: '已入池', tests: '19/19 通过' }],
        intakeDoc: '23:59:59 到期券漏扫描。',
        reqDoc: '# 已确认',
        solDoc: '# 已确认',
        defects: [],
        kbLogs: [{ time: '今天 09:30', action: '同步预上线表', file: 'items/BUG-876/05-change-summary.md', note: 'Staging 通过，已入预上线池' }]
      },
      {
        id: 'TASK-179',
        type: 'task',
        source: '云效 #YX-4190',
        title: '结算中心接入新版电子签章服务',
        stageIdx: 9,
        env: 'prod',
        retryCount: 0,
        subtasks: [{ repo: 'payment-gateway', branch: 'tag: v2.13.4', worktree: '已自动回收', agent: 'Claude Code', status: '已上线', tests: '52/52 通过' }],
        intakeDoc: '签章 SDK v3 升级。',
        reqDoc: '# 已上线',
        solDoc: '# 已上线',
        defects: [],
        kbLogs: [{ time: '12-10 21:00', action: '生产发布完成', file: 'releases/REL-2026.12.10/release-plan.md', note: '云效 Flow 生产发布成功' }]
      }
    ],
    workflowRuns: {},
    approvals: [
      {
        id: 'APP-3',
        itemId: 'TASK-198',
        gateKind: 'code_review',
        gateLabel: '代码审核',
        stopType: 'low_confidence',
        stopTag: '⚡ 置信度不足 (84 < 90)',
        stopReason: 'Claude Code 异构审查评分 84/100（未达 90 分自动放行线）：发现导出上限硬编码且涉及大查询，建议人工复核后放行。',
        scores: { req: 96, arch: 78, test: 92, safety: 84 },
        time: '5 分钟前'
      },
      {
        id: 'APP-2',
        itemId: 'BUG-891',
        gateKind: 'solution_confirm',
        gateLabel: '方案确认',
        stopType: 'guardrail',
        stopTag: '🛑 命中高危红线 [payment + DDL]',
        stopReason: '修改 payment-gateway 核心资金库并含在线 DDL，触发硬刹车红线强制人工确认方案。',
        scores: { req: 95, arch: 91, test: 90, safety: 40 },
        time: '18 分钟前'
      },
      {
        id: 'APP-4',
        itemId: 'TASK-192',
        gateKind: 'escalated',
        gateLabel: '熔断接管',
        stopType: 'circuit_breaker',
        stopTag: '🔁 自愈熔断 (3/3 上限)',
        stopReason: '测试 Bug #YX-881 连续 3 次自动修复均未通过并发集成测试，已暂停回环等待人工介入。',
        scores: { req: 90, arch: 65, test: 30, safety: 88 },
        time: '24 分钟前'
      },
      {
        id: 'APP-1',
        itemId: 'TASK-204',
        gateKind: 'requirement_confirm',
        gateLabel: '需求确认',
        stopType: 'kb_conflict',
        stopTag: '⚠️ 知识库冲突 [_meta/coupon-rules.md]',
        stopReason: 'AI 读取本地知识库比对发现：本需求要求「部分退款按实付比例分摊满减券」，与现行规则文档 _meta/coupon-rules.md 直接冲突，需你裁决是否自动更新本地与云端知识库。',
        scores: { req: 93, arch: 90, test: 0, safety: 72 },
        time: '35 分钟前',
        kbConflict: {
          targetFile: '_meta/coupon-rules.md',
          summary: '新需求与现行《满减券部分退款业务规则》存在规则冲突',
          oldLines: [
            '- 用户发起部分子订单退款时：整单不退满减券，仅退还实付现金。',
            '- 多张券叠加场景：按平台券优先原则不拆分。'
          ],
          newLines: [
            '- 用户发起部分子订单退款时：按子订单实付金额占比分摊满减券额度（精确到分）。',
            '- 尾差（1分钱）归属最后一个未退款子单；多券叠加按比例同步分摊。'
          ],
          updatedDocContent:
            '# 满减券部分退款业务规则 (v2 · 已由 TASK-204 自动同步)\n\n## 部分子订单退款规则\n- 用户发起部分子订单退款时：按子订单实付金额占比分摊满减券额度（精确到分）。\n- 尾差（1分钱）归属最后一个未退款子单；多券叠加按比例同步分摊。\n- 运费券与不可退品类券：不参与分摊计算。\n',
          resolution: 'update_kb'
        }
      }
    ],
    inlineComments: [
      { id: 'CMT-1', repo: 'order-service', line: 38, text: '建议将 50000 上限抽成配置项，方便运营大促期间临时调大' }
    ],
    releasePlans: [
      {
        id: 'REL-2026.12.12',
        name: '12月第二周常规发布批次',
        mode: 'batch',
        tag: 'v2.14.0',
        status: 'pending_approval',
        itemIds: ['TASK-185', 'BUG-876', 'TICKET-790'],
        adapter: 'shell',
        createdAt: '今天 14:30',
        rollbackPlan: '所有涉及服务无破坏性 DB Schema 变更，异常时可一键回滚至稳定镜像 Tag (v2.13.4)。',
        steps: [
          { name: 'Agent 读库汇总改动', done: true },
          { name: '生成《上线计划表》', done: true },
          { name: '生产安全锁确认', done: false },
          { name: '打 Tag (v2.14.0)', done: false },
          { name: '发布生产环境', done: false }
        ]
      }
    ],
    selectedPoolIds: ['TASK-185', 'BUG-876', 'TICKET-790'],
    workflows: JSON.parse(JSON.stringify(DEFAULT_WORKFLOWS)),
    plugins: JSON.parse(JSON.stringify(DEFAULT_PLUGINS)),
    activeKbProvider: '本地 .kb/（Git 仓库同步）',
    kbHistory: {},
    agentProfiles: [...DEFAULT_AGENT_PROFILES]
  }
}
