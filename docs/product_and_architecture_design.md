# AI 时代产品研发工作台（基于 Orca 改造）产品与架构设计方案

> [!IMPORTANT]
> 本文同时描述目标架构与分阶段实现。当前独立桌面端位于 [workbench](../workbench/)。第 2.3 节说明反馈建单与 L3 自动启动的边界，第 4.3 节说明 M3 分析和知识库审批。各阶段验收进度见[工作计划](WORK_PLAN.md)。

---

## 一、设计目标与已对齐核心决策（Decision Log）

**核心愿景**：将团队的 AI 研发流程沉淀为一套本地可运行的桌面研发工作台，使人工日常只需聚焦 **3 个关键卡点（需求确认、方案确认、人工审核）**（以及可选的生产发布放行），其余分析、编码、知识同步、Bug 自愈与上线建表全部由多 Agent 与自动化流水线闭环完成。

| 决策维度 | 已确认方案 | 核心价值 |
| :--- | :--- | :--- |
| **1. 部署形态** | 独立 Electron 桌面端，参考 `stablyai/orca` 的架构 | 直接操作本地 Git Worktree、知识库和 CLI Agent |
| **2. 工作项来源** | 本地新建、OrcaFlow 用户反馈，后续通过插件同步外部系统 | 维护端可将本机与共享目录中的反馈转为工作项 |
| **3. 知识库载体** | 本地标准化 Markdown/结构化目录为主 + 插件化同步外部文档（语雀/飞书/云效知识库等） | Agent 直接读写本地文件最稳定且可 Git 追踪，同时保持团队文档同步 |
| **4. 多 Agent 分发** | 一任务多子任务（跨仓库并行独立 Worktree）+ 按阶段切换专业 CLI Agent/角色 Prompt | 支持前后端/多微服务并行开发，不同环节使用最合适的模型与角色 |
| **5. 流程自定义** | 底层标准 YAML 流程文件 + 工作台内可视化节点编辑器（双向同步） | 不同团队可自由裁剪阶段与发布方式，YAML 可通过 Git 在团队间共享版本 |
| **6. 发布对接** | 插件化发布适配器（内置：阿里云效 Flow / GitLab CI / GitHub Actions / 通用 Webhook / 本地 Shell） | 屏蔽各团队发布工具差异，流程引擎与具体 CI/CD 解耦 |
| **7. 卡点与自愈** | 严格把关 + 有上限自愈：Bug 回环默认再过人工审核；连续自动修复失败超阈值（默认 3 次）熔断转人工；生产发布默认支持二次确认 | 兼顾自动化效率与工程质量底线，杜绝 Agent 死循环消耗 Token |
| **8. AI 执行引擎** | 复用 Orca CLI Agent 执行器（Claude Code / Codex / OpenCode / Gemini CLI）为主 + 轻量文档/分类节点支持直连 LLM API | 编码能力最大化复用订阅，文档整理与分类环节更快更省 |
| **9. 生产上线粒度** | 同时支持「批次上线计划（预上线池聚合多任务）」与「单任务独立直发」 | 兼顾常规版本窗口批量发版与紧急生产缺陷热修复 |
| **10. 渐进式自治模式** | 内置三档运行模式：**L1 人工把关** / **L2 置信度门控（低风险 AI 自动过、高风险转人工）** / **L3 AI 全流程自治（自动巡检扫描任务/Bug/工单 + 异构 AI 审查 + 自动发布）** | 现阶段靠人工稳妥兜底，未来模型成熟后无需推倒重做，按团队/任务类型平滑切换至全自动研发 |

---

## 二、产品信息架构与端到端业务流

### 2.1 端到端业务流（人机分工视图）

```mermaid
flowchart LR
    Input["输入: 任务 / 生产缺陷 / 工单<br/>(本地新建 或 同步阿里云效)"] --> A1["Agent: 读取代码仓 + 本地知识库"]
    A1 --> H1["[人工卡点 1] 需求确认"]
    H1 -->|打回补充| A1
    H1 -->|通过| H2["[人工卡点 2] 方案确认"]
    H2 -->|打回重写| A1
    H2 -->|通过| KB1["同步知识库: 对齐颗粒度"]
    KB1 --> Dispatch["Agent 机器人: 拆分子任务并分发"]
    Dispatch --> WT["各仓库建立 Git Worktree 与分支<br/>(同步分支映射到知识库)"]
    WT --> Code["多 Agent 并行写代码"]
    Code --> H3["[人工卡点 3] 人工审核 (Diff + 单测)"]
    H3 -->|提修改意见| Code
    H3 -->|审核通过| DevDeploy["发布开发环境 & 开发验证"]

    DevDeploy -->|验证失败: 代码/需求问题| RetryCheck{"自动修复次数 <= 3?"}
    RetryCheck -->|是: 需求问题同步知识库| Code
    RetryCheck -->|否: 熔断| Escalate["升级人工接管"]

    DevDeploy -->|验证通过| TestDeploy["发布测试环境 & 测试验证"]
    TestDeploy -->|提测试 Bug| BugAgent["Agent 分析 Bug 读取代码仓"]
    BugAgent --> RetryCheck
    TestDeploy -->|测试完成| StageDeploy["发布 Staging & 验证"]
    StageDeploy -->|提 Staging Bug| BugAgent
    StageDeploy -->|验证通过| Pool["进入预上线池<br/>(同步改动范围/原因到知识库)"]

    Pool --> Plan["上线计划 (批次聚合 或 单任务直发)"]
    Plan --> Fill["Agent 读知识库填写上线计划表"]
    Fill --> H4["[可选卡点] 生产发布确认"]
    H4 --> Prod["打生产分支 Tag -> 发布生产"]
```

### 2.2 工作台五大核心视图（高保真原型信息架构基准）

将 Orca 原生以「仓库/终端」为中心的主视角，重构为以 **「团队空间 → 审批与工作项 → 流水线与发布」** 为中心的主视角：

1. **顶部全局栏**
   - 团队/项目空间切换器（切换不同团队的仓库组、知识库目录、默认流程模板与发布配置）
   - 全局同步状态指示器（阿里云效/外部文档同步状态、一键拉取）
   - 活跃 Worker 监控徽章（当前并行运行中的 Agent 数量 / Token 消耗 / 异常熔断提醒）
2. **视图 1：待我审批（Approval Inbox）—— 人的日常主入口**
   - 左侧列表按卡点分类筛选：`全部待审` / `需求确认` / `方案确认` / `代码人工审核` / `生产发布确认` / `熔断待接管`。
   - 右侧上下文审核区（一屏看完直接决策，无需跳页）：
     - *需求/方案确认*：左侧显示原始任务与知识库引用，右侧显示 AI 生成的结构化需求/方案 Markdown（支持行内批注与直接编辑），底部提供「通过进入下一阶段」「带意见打回」。
     - *代码审核*：直接嵌入改造后的 **Orca Diff Viewer** + 多仓库子任务切换 + 自动化测试结果 + AI 预审风险点，支持行级评论打包打回给对应仓库的 Agent。
3. **视图 2：工作项全景看板（Work Items Board）**
   - 支持 **看板视图（按阶段泳道）** / **表格视图（便于批量筛选缺陷与工单）** 切换。
   - 多维筛选：类型（`任务` / `生产缺陷` / `工单`）、来源（`本地` / `阿里云效`）、当前环境（`Dev` / `Test` / `Staging` / `待发布` / `已上线`）、Agent 状态（`运行中` / `待人工` / `Bug自愈中` / `已熔断`）。
   - 卡片信息密度：编号、类型色标、标题、所属流程模板、当前节点胶囊、关联仓库子任务进度（如 `前端 ✓ | 后端 写代码中`）、快捷进入审批按钮。
4. **视图 3：工作项详情与流水线追踪（Pipeline Trace）**
   - 顶部：**横向动态流水线图**（直接可视化团队 YAML 流程，绿=完成、蓝脉动=Agent 执行中、红=待人工卡点、橙=Bug 回环次数标记）。
   - 主体 5 个 Tab：
     - `概览与文档`：原始描述、确认后的需求与方案文档（关联本地知识库版本）。
     - `子任务与代码`：拆分的各仓库子任务、Worktree 分支状态、代码 Diff 审查。
     - `Agent 终端与日志`：内嵌 **Orca xterm 终端**与结构化执行轨迹（平时折叠免打扰，排障时可随时介入接管终端）。
     - `缺陷与回环记录`：开发验证失败项、同步进来的测试/Staging Bug、根因分类（代码问题 vs 需求问题）及每次自愈记录。
     - `知识库与发布轨迹`：该任务触发的每一次知识库写入 Diff、各环境部署记录与流水线链接。
5. **视图 4：预上线池与上线计划（Release Hub）**
   - 上半区 **预上线池**：自动汇集所有处于 `进入待发布生产阶段` 的任务/生产缺陷/工单，展示涉及仓库、风险等级、改动范围摘要。
   - 操作：支持勾选多个工作项点击「创建批次上线计划」，或对紧急缺陷点「单任务直发」。
   - 下半区 **上线计划详情**：Agent 自动读取知识库生成的结构化《上线计划表》（含改动范围、原因、涉及仓库与分支、依赖顺序、回滚方案），支持导出/同步外部文档，确认后自动按序执行 `打生产分支 Tag → 触发生产发布适配器`。
6. **视图 5：流程与策略工作坊（Workflow & Policy Studio）**
   - **可视化流程编排器**：支持多团队流程模板切换与新建、节点增删改与上下移动、配置执行引擎/发布适配器/自愈回环，并与可编辑 YAML 源码双向同步。
   - **人机权责矩阵 & 硬刹车红线**：按「常规任务 / 生产缺陷 / 客户工单」细粒度配置各卡点由人工、AI 门控或 AI 全自动接管，并独立开关高危目录、编审异构、知识库冲突等硬刹车红线。
7. **视图 6：集成与插件中心（Plugins & Connectors）—— 独立一级入口 + 上下文直达**
   - 提升为侧边栏独立一级菜单，集中管理工作项源（阿里云效 Projex）、发布适配器（云效 Flow / GitLab CI / GitHub Actions / Webhook / Shell）、知识库同步插件（云效知识库 / 语雀 / 飞书 MCP / 纯本地）及 AI 执行引擎，均支持一键切换与配置测试。
   - 同时提供**上下文就地直达**：在 `.kb/` 知识库抽屉中可直接切换/配置知识库插件，在预上线发布页可直接配置发布适配器，告别深层级查找。

---

### 2.3 OrcaFlow 自身迭代与客户端更新

侧栏常驻「意见反馈」与「版本更新」。客户端默认仅在本机保存反馈。需要多人收集时，成员和一台维护机在收集设置中选择同一受控共享目录。共享文件只包含随机编号、类型、标题、正文、版本和时间，目录读者可见原文。使用独立于代码仓和知识库的目录，并限制读写权限。此方案适用于可信内部团队。

#### 反馈从提交到建单

```mermaid
flowchart LR
    A["用户提交意见"] --> B["本机反馈文件"]
    B -->|已配置共享目录| C["团队共享文件夹"]
    B -->|本机是维护端| D["维护端读取并校验"]
    C --> D
    D --> E{"反馈编号已建单？"}
    E -->|是| F["跳过"]
    E -->|否| G{"满足 L3 启动条件？"}
    G -->|否| H["写入知识库并建单，等待手动启动"]
    G -->|是| I{"有空闲并发名额？"}
    I -->|否| J["留待下次同步"]
    I -->|是| K["写入知识库并建单，启动默认工作流"]
    H -->|手动启动| L["工作流引擎"]
    K --> L
    L --> M["代码审核转人工"]
```

| 环节 | 当前实现 |
| --- | --- |
| 提交 | 本机生成 UUID，以临时文件写入后重命名为 `of-{UUID}.json`。已配置共享目录时再写一份共享文件。失败时保留本机原件，补发沿用原编号。 |
| 同步 | 配置维护端后，保存设置、维护端提交反馈和「立即同步」都会触发读取。主进程还按 `scanner.intervalSec` 定时读取，默认 120 秒，最短 15 秒。关闭自动启动仍可收集建单。 |
| 校验与去重 | 校验文件名、大小、编号、类型、时间及文本字段。维护端根据当前工作项中的 `feedback.id` 去重。同一条意见重新提交会产生新编号，重复同步同一编号会跳过。多台维护机各自保存状态，无法跨机去重。 |
| 任务归属 | 问题反馈映射为 `prod_defect`，功能建议和体验改进映射为 `task`。工作项保留 `feedback.spaceId` 和仓库路径，使用绑定空间的知识库及默认工作流。切换当前空间不会改变任务归属。 |
| 追踪 | `FB-` 工作项关联 `items/{id}/00-intake.md`。维护机可查看看板与流程轨迹。提交端的「我的反馈」显示本机记录与共享写入状态，尚未回传远端处理进度。 |

#### 自动启动与人工审核

维护端只在新建工作项时判断自动启动。须同时开启维护端自动迭代、全局 L3 和巡检，对应任务类型的认领策略为 `ai_auto`。分析、编码和审查均须选择已启用且配置了地址、模型和密钥的 API。默认工作流中必须有代码审核节点，且在任何部署或进入预上线池之前执行。

条件不足时保留待启动工作项，之后切换到 L3 不会自动重跑。满足条件但并发已满时，反馈文件保留到下次同步再处理。反馈提供需求内容，执行目标与策略来自维护端。隔离工作树创建失败会停止本次编码。M4 接入独立代码审查后，反馈工作项仍需人工终审。

#### 客户端版本检查

点击「版本更新」时，主进程以 `app.getVersion()` 为当前版本，查询 [ai-flow 的最新正式发布](https://github.com/nickyangnk/ai-flow/releases/latest)。按主、次、修订号逐段比较，支持 `v0.10.0` 和 `0.10.0`。草稿、预发布、标签无法解析和网络失败均显示无法确认版本。仅在新版包含已上传、非空、版本匹配的 Windows x64 安装包时提示用户前往项目发布页手动下载。业务上线计划、客户端安装包发布和本地安装是独立操作。

## 三、技术架构与基于 Orca 的改造清单

### 3.1 总体分层架构

```mermaid
flowchart TB
    subgraph Renderer["Electron Renderer (React + TypeScript + Vite)"]
        R1["工作台五大视图 (Inbox / Board / Trace / Release / Studio)"]
        R2["复用 Orca UI: Diff Viewer + xterm.js 终端组件"]
        R3["新增 UI: React Flow 流程编排器 + Markdown 审阅编辑器"]
    end

    subgraph Main["Electron Main Process (Node.js 核心编排面)"]
        M1["Workflow Engine (状态机/DAG 调度 + 挂起恢复 + 熔断)"]
        M2["Domain Services (WorkItem / SubTask / Release / Approval)"]
        M3["Knowledge Sync Service (本地 .kb 目录管理 + 外部同步)"]
        M4["Plugin Host (WorkItem / Deploy / Knowledge 适配器管理)"]
        M5["LocalStateStore · settings / spaces / runtime JSON"]
        M6["FeedbackService · 收集与任务派发"]
        M7["客户端版本检查"]
    end

    subgraph Exec["Orca 执行内核 (复用增强)"]
        E1["Git Worktree Manager (多仓库并发隔离与清理)"]
        E2["CLI Agent Runner (node-pty + 非交互结构化结果收集)"]
        E3["Lightweight LLM Client (文档/分类/填表直连 API)"]
    end

    subgraph External["外部生态 (全插件化)"]
        X1["阿里云效 (Projex / Codeup / Flow)"]
        X2["CI/CD (GitLab CI / GitHub Actions / Webhook / Shell)"]
        X3["外部知识库 (语雀 / 飞书文档 / MCP Servers)"]
    end

    Renderer <-->|Electron IPC / Event Stream| Main
    Main --> Exec
    M1 --> M5
    M6 --> M5
    M6 --> M1
    M6 <--> F["本机反馈文件 / 可选共享目录"]
    M7 --> GH["GitHub Releases"]
    M4 <--> External
    M3 <--> X3
```

### 3.2 基于 `stablyai/orca` 的精确复用与改造清单

| 模块层级 | 操作类型 | 具体改造内容 |
| :--- | :--- | :--- |
| **Git Worktree 管理器** | **直接复用 + 增强** | 复用 Orca 的 Worktree 创建/切换/删除能力；增强支持**单任务关联多仓库 Worktree 组**、自动按团队规范命名分支（如 `feat/{itemId}-{repo}`）、上线后自动回收 Worktree |
| **CLI Agent 会话层 (`node-pty`)** | **直接复用 + 封装** | 复用对 Claude Code / Codex / OpenCode / Gemini CLI 的进程管理；新增**结构化任务协议**（通过约定目录 `.orca-run/{runId}/output.json` 与标准退出码判断阶段完成，避免纯靠解析终端文本） |
| **Diff Viewer & 终端 UI** | **直接复用** | 将 Orca 的右侧 Diff 查看器与中间 xterm 终端组件抽离为独立 React 组件，分别嵌入「待办审批-代码审核」和「详情页-Agent 终端 Tab」 |
| **主导航与侧边栏** | **重构替换** | 将原「仓库列表优先」的一级导航重构为「团队空间 + 五大工作台视图」；原仓库/Worktree 面板降级为工作区设置与子任务底层视图 |
| **本地存储层** | **已实现** | `LocalStateStore` 将设置、空间和运行状态分别写入 JSON 文件，每个文件先写临时文件再重命名。重启后将中断的运行实例挂起，供人工继续。 |
| **Workflow Engine** | **全新新增** | 实现事件驱动的状态机/DAG 引擎，支持 YAML 解析校验、节点异步调度、HumanGate 持久化挂起、条件回环计数与熔断 |
| **Plugin Adapter 层** | **全新新增** | 定义 `WorkItemSyncAdapter`、`DeployAdapter`、`KnowledgeSyncAdapter` 三套标准 TypeScript 接口，首期内置阿里云效、Git/Webhook/Shell 与 MCP 同步实现 |

---

## 四、核心数据模型与本地知识库规范

### 4.1 核心实体关系（逻辑模型）

下图表示业务关系。实际存储采用分表 JSON、逐条反馈文件和本地知识库。反馈与工作项通过 UUID 关联，建单后才可能生成流程实例。

```mermaid
erDiagram
    TEAM_SPACE ||--o{ WORKFLOW_DEF : owns
    TEAM_SPACE ||--o{ WORK_ITEM : contains
    TEAM_SPACE ||--o{ RELEASE_PLAN : manages
    WORKFLOW_DEF ||--o{ WORKFLOW_RUN : instantiates
    FEEDBACK_REPORT |o--o| WORK_ITEM : creates
    WORK_ITEM ||--o| WORKFLOW_RUN : tracked_by
    WORK_ITEM ||--o{ SUB_TASK : splits_into
    WORK_ITEM ||--o{ DEFECT_RECORD : has
    WORKFLOW_RUN ||--o{ NODE_EXECUTION : records
    NODE_EXECUTION ||--o{ APPROVAL_ACTION : reviewed_by
    RELEASE_PLAN ||--o{ RELEASE_PLAN_ITEM : includes
    WORK_ITEM ||--o{ RELEASE_PLAN_ITEM : scheduled_in

    TEAM_SPACE {
        string id PK
        string name
        string kb_root_path
        json repo_configs
        json plugin_configs
    }
    FEEDBACK_REPORT {
        string id PK
        string category
        string title
        string description
        string version
        string createdAt
    }
    WORK_ITEM {
        string id PK
        string space_id FK
        string type "task|prod_defect|ticket"
        string title
        string source "手动新建、OrcaFlow 用户反馈或外部来源"
        string feedback_id FK "对应 feedback.id"
        string external_id
        string current_stage
        string env_status "none|dev|test|staging|ready_prod|prod"
        string agent_status "idle|running|waiting_human|retrying|escalated"
    }
    SUB_TASK {
        string id PK
        string work_item_id FK
        string repo_id
        string branch_name
        string worktree_path
        string assigned_agent
        string status "pending|coding|review|merged"
    }
    WORKFLOW_RUN {
        string id PK
        string work_item_id FK
        string workflow_def_id FK
        string current_node_id
        string status "running|paused_human|paused_escalated|completed|failed"
        json retry_counters
        json context_vars
    }
    DEFECT_RECORD {
        string id PK
        string work_item_id FK
        string env "dev|test|staging"
        string category "code_issue|requirement_issue|unknown"
        string external_bug_id
        string status "open|analyzing|fixing|verified"
    }
    RELEASE_PLAN {
        string id PK
        string space_id FK
        string mode "batch|single"
        string version_tag
        string plan_doc_path
        string status "draft|pending_approval|releasing|released|rolled_back"
    }
```

### 4.2 本地标准化知识库目录规范（`.kb/`）

每个团队空间绑定一个本地知识库根目录（本身可为一个独立 Git 仓库，确保所有 AI 写入和人类修改都有清晰的历史 Diff），通过固定结构让 Agent 读得准、写得稳：

```text
{team-kb-root}/
├── _meta/
│   ├── architecture.md          # 团队仓库全景、服务依赖关系与编码规范
│   ├── deploy-rules.md          # 团队分支规范与发布注意事项
│   └── sync-manifest.json       # 本地文件与外部文档(语雀/飞书/云效)的 ID 与同步哈希映射
├── workflows/
│   ├── default-rd.workflow.yaml # 标准研发流程模板（可 Git 团队共享）
│   └── hotfix.workflow.yaml     # 紧急生产缺陷流程模板
├── items/
│   └── {ITEM-ID}/               # 每个任务/缺陷/工单独立目录
│       ├── 00-intake.md         # 原始需求/工单描述 + 研发产品沟通纪要
│       ├── 01-requirement.md    # 确认后的需求颗粒度文档（人工卡点 1 产物）
│       ├── 02-solution.md       # 确认后的技术方案与多仓库拆分计划（人工卡点 2 产物）
│       ├── 03-branches.json     # 自动回写：各仓库开发分支与 Worktree 映射
│       ├── 04-defects.md        # 自动沉淀：需求描述变更点、测试/Staging Bug 根因记录
│       └── 05-change-summary.md # 待发布阶段回写：改动范围、改动原因与影响面（供预上线表读取）
└── releases/
    ├── pre-release-pool.json    # 当前预上线池索引
    └── {RELEASE-ID}/
        └── release-plan.md      # Agent 自动读取各 item 的 05-change-summary 生成的上线计划表
```

> [!TIP]
> **为什么采用「结构化文件 + Frontmatter」而不是纯向量库？**
> 你的流程里每一步都有明确的上游输入和下游输出（例如：填上线计划表只需要精准读取本次勾选任务的 `05-change-summary.md` 和 `03-branches.json`）。确定性文件路径比纯 RAG 检索准确率高一个量级；需要跨历史需求搜索时，再按需在本地叠加轻量全文/FTS5 索引即可。

### 4.3 知识库文档冲突检测与自动同步闭环

**M3 当前实现**

- 分析节点读取工作项所属空间的 `00-intake.md`、腾讯文档引用、各绑定仓库的目录与配置摘要及最近 10 条提交。反馈工作项只允许索引和拆分至指定的 OrcaFlow 仓库。启用腾讯文档插件后可在登记时按链接加载正文，详见 4.7。
- 模型返回 `reqDoc`、`solDoc`、`subtasksPlan` 与可空的 `kbConflict`。每条拆分包含唯一的仓库名 `repo`、改动摘要 `summary`、仓库相对路径数组 `targetFiles` 和风险等级 `estimatedRisk`（low / medium / high）。未知仓库、越界路径、重复仓库或非法等级会使分析失败。
- 需求和方案分别写入 `01-requirement.md` 和 `02-solution.md`，审批编辑实时保存。方案确认后才按结构化清单更新子任务并写入 `03-branches.json`。直接编辑方案正文不会改写清单。多仓自动编码由 M4 实现。
- 每次分析最多读取 8 份 `_meta/` Markdown，每份最多 4000 个字符。一次冲突提案可修订一份完整基线。主进程用实际原文与建议全文计算变更范围，确认前复核基线。回滚按团队空间和文件保存上一版，文件被再次编辑后拒绝覆盖。

**完整流程目标**（本地裁决与验证失败后的自动修复已接入，远端知识库同步待联调）

1. **自动冲突检测**：AI 读取新任务或分析验证失败时，自动比对本地 `.kb/_meta/` 业务基线文档与历史需求文档；一旦发现规则冲突，自动生成结构化 **知识库变更 Diff 提案**（原文档内容 vs 新需求规则）。
2. **人工三选一裁决**（默认列入硬刹车红线，即使 L2/L3 模式下也强制转人工确认）：
   - **以新需求为准，自动更新知识库**：确认后自动改写本地 `.kb/` 对应文档、通过当前已启用的知识库插件（如云效知识库 / 语雀 / 飞书 MCP）同步远端，并生成版本号与回滚快照；
   - **以原知识库为准，修正当前需求**：知识库保持不动，自动打回让 Agent 或需求方按既有业务基线修订；
   - **仅本次特例生效**：全局知识库文档不变，仅在当前任务的 `01-requirement.md` 注明特例原因。
3. **需求描述问题自动回写编码**：若在开发/测试验证阶段触发「需求描述问题」，用户确认更新知识库后，引擎在同步文档的同时**自动唤醒 Agent 按最新知识库文档回到写代码流程**。
4. **版本留痕与一键回滚**：每次由任务触发的知识库自动更新均在 `.kb/` 抽屉与任务轨迹中保留前后版本对比，支持随时一键回滚至上一版。

---

### 4.4 多仓执行与审核边界（M4）

- 每个仓库占用一个 WorkerPool 名额。编码前校验 Git 根目录、公共 Git 目录、分支与基线。编码结束后在同一工作树执行仓库设置中的测试命令，将退出码、输出末尾和日志路径写入子任务。完整日志保存在本机。批量执行等待各仓库返回，任一执行异常都会阻止继续部署。
- CLI 在工作树内修改文件。直连 API 返回 `edits: [{ file, before, after }]`，由主进程限定在方案目标文件内，要求精确匹配唯一原文。新增文件的原文为空。该模式适合小型 UTF-8 文本，复杂变更可选择 CLI。
- 通过临时 Git 索引采集包含新增文件的变更。独立审查引擎返回决策、需求/架构/测试/安全四维分数、风险和行级意见。API 比较配置的模型名，CLI 比较命令名或自动探测配置标识。这无法证明不同服务背后一定使用不同的基础模型。
- 审查失败、格式错误或缺少真实编码记录时暂停。默认启用编审分离，使用同一引擎会拦截审查。即使关闭分离，仍需人工复核同源结果。自动通过要求测试通过、审查明确通过、四维平均分达到阈值且没有风险或行级意见，并受权责矩阵、反馈终审和硬红线约束。
- 人工批注以工作项、仓库、文件、新旧侧和行号区分。打回时写入 `feedback.json`，各仓库仅接收自己的批注和审查意见。提交前核对 HEAD 与审查对应的 Git 树，按仓记录提交及推送状态。撤回使用 `git reset --keep`，拒绝覆盖后续变更。

### 4.5 环境验证、缺陷归因和人工接管（M5）

- 默认流程将环境拆成三个 `action` 节点。旧版默认流程的 `deploy_dev_test` 加载时拆分，保留自定义适配器并调整后续节点索引。当前 YAML 使用节点顶层 `env` 和 `onFailLoop`。下节完整 DSL 描述目标形态，实际运行时由引擎插入 `classify_failure`。
- 主进程核对已提交仓库的分支、HEAD 和测试时的 Git 树，再启动 Shell 或发起 HTTP POST。命令输出和 HTTP 响应摘要写入运行日志。执行成功后保存 `waiting_signal`，重启后继续等候。验证信号须匹配工作项、运行实例、节点和本次执行编号，重复点击不会推进下一环境。
- 单测或部署失败、人工提报 Bug 时，分析引擎接收错误摘要、截图、需求和知识库基线。API 模式发送图片内容，CLI 模式提供本地截图路径。截图保存在用户数据目录的 `runs/{runId}/screenshots/`，缺陷状态变更追加到任务的 `04-defects.md`。无效归因会停在失败节点，重试时重新归因。
- `code_issue` 在原任务分支修复。遇到 `requirement_issue` 时，必须先展示基于现有文档的可审核提案，按人工裁决处理后再编码。修复后重跑测试和独立审核，已有的反馈任务人工终审仍生效。默认流程从 Dev 重新开始，原失败环境验证通过后关闭对应缺陷。
- 单测和各环境分别计数。达到 `maxAutoRetries` 时立即进入 `paused_escalated`，停止自动调用模型。人工接管后继续会跳过自动编码，复测当前工作树。仅修复部署配置时，独立审查读取任务初始基线到当前提交的 Diff，避免创建空提交。

### 4.6 上线计划与生产执行边界（M6）

1. **入池依据。** Staging 人工确认时记录各子任务的仓库、工作树、基线、审核提交与 Git 树摘要。进入 `release_pool` 时再次比对，验证通过才读取任务范围的 `git diff --stat`、`git log` 和 01、02、04 文档。分析引擎返回范围、原因、影响面与数据库变更。字段缺失会阻止入池，重试停留在摘要节点。
2. **建表与归档。** 同一空间的工作项组成批次或单任务计划。主进程读取 05 摘要和 03 分支清单，校验审核提交，并要求分析引擎返回无重复、无遗漏的仓库顺序和发布说明。计划编号、Tag、提交和仓库顺序来自结构化数据。正文保存前比较磁盘基线，修改 Markdown 不会改变可执行参数。
3. **双重校验。** 预检返回一次性确认凭据和各仓库目标提交。提交人工输入后，主进程重新检查计划、适配器、任务、工作树、合入关系、默认分支及 Tag。未关闭的 P0、P1 和显式阻塞缺陷会拦截发布，未分级缺陷默认阻塞。可选推送会额外检查远端同名 Tag，仅推送本次标签。
4. **失败恢复。** 计划按 `pending_approval → releasing → released / failed` 流转。附注 Tag 固定在确认的提交上，每仓记录 Tag 对象编号。同一计划重试只复用未变化的已记录对象。任一仓库失败都阻止进入发布适配器。进程重启时将执行中的计划标为失败，人工核实实际结果后才能重新发起。生产脚本按有序清单执行一次，Webhook 需要明确的完成回执。
5. **工作树回收。** 发布成功后由用户确认清理。逐仓校验 Tag、任务工作树归属、分支、Git 树和目录状态，调用不带强制选项的 `git worktree remove`，保留分支和发布标签。部分失败时只重试未清理项。

### 4.7 团队平台与客户端分发（M7）

- 主进程按当前空间读取已启用的 Projex 和 GitLab 配置。定时巡检与手动触发共享同一轮请求，按外部编号去重，保留本地已编辑的工作项。L1 等待人工认领。后台巡检开启时，L2 和 L3 按认领矩阵与并发上限调度。腾讯文档读取失败的任务暂停自动认领并等待重试。
- 状态、评论回写与 GitLab MR 创建由用户确认。Windows 通过 Electron safeStorage 保存插件令牌。外部文档与工单都作为任务输入，执行权限仍由空间、策略与审批节点决定。
- 验证环境和生产发布共用 Flow 与 Jenkins 适配器。触发后按运行编号或队列地址查询状态。超时、失败和状态未知均不能放行。生产保留 4.6 的提交校验与人工确认。
- 知识库可同步到独立 Git 远端或团队提供的云效转接服务。腾讯文档支持读取基线。自动推送须显式开启。客户端安装包使用独立签名校验，和业务上线计划分开。
- 详见[参数、使用范围和反馈服务评估](M7_INTEGRATIONS.md)。集中式反馈服务仍处于方案评估阶段。

## 五、可自定义工作流 DSL 规范（Workflow YAML）

工作台的可视化画布与底层 YAML **严格 1:1 双向转换**。以下为完整映射你 XMind 流程的默认模板示例：

```yaml
apiVersion: orca-flow/v1
kind: Workflow
metadata:
  id: team-standard-rd
  name: 标准产品研发流程
  appliesTo: [task, prod_defect, ticket]

defaults:
  autonomyLevel: L1_human           # 可平滑切换: L1_human | L2_confidence_gated | L3_full_autopilot
  maxAutoRetries: 3                 # 全局 Bug/验证回环默认熔断上限
  onRetryExhausted: escalate_human  # 超过上限暂停并推送人工接管
  reviewOnLoopBack: true            # 回环修复后默认再次过审核（L3 下由异构 AI 审查）

scanner:                            # L2/L3 开启：自动巡检扫描外部任务、生产缺陷与工单
  enabled: false                    # L3 模式下自动启用
  pollIntervalSec: 120
  autoClaimRules:
    - source: yunxiao_projex
      types: [task, prod_defect, ticket]
      labels: [ai-ready, auto-fix]
      maxConcurrentRuns: 4

guardrails:                         # AI 全流程模式安全红线（可按团队开关）
  highRiskPaths: ["**/payment/**", "**/migrations/**", "**/auth/**"]
  onHighRiskHit: escalate_human     # 命中高危目录时强制升级人工，或配置为 strict_ai_dual_review
  minConfidenceToAutoApprove: 90    # L2/L3 AI 独立审查置信度门槛（0-100）

nodes:
  - id: read_and_analyze
    name: AI 读取任务与分析
    type: agent
    executor: cli_agent             # 使用 CLI Agent 读代码仓 + 本地 .kb/
    agentProfile: claude-code
    inputs: [work_item, kb_context, repo_index]
    outputs: [items/{id}/01-requirement.md, items/{id}/02-solution.md]
    next: confirm_requirement

  - id: confirm_requirement
    name: 需求确认
    type: human_gate
    gateKind: requirement_confirm
    approvalMode: inherit_autonomy  # 可按节点覆盖: human | ai_with_fallback | ai_auto
    aiReviewerProfile: claude-code  # 异构审查 Agent（负责校验完整性、边界与知识库一致性）
    reviewFiles: [items/{id}/01-requirement.md]
    onApprove: confirm_solution
    onReject: read_and_analyze

  - id: confirm_solution
    name: 方案确认
    type: human_gate
    gateKind: solution_confirm
    reviewFiles: [items/{id}/02-solution.md]
    onApprove: sync_kb_and_dispatch
    onReject: read_and_analyze

  - id: sync_kb_and_dispatch
    name: 更新知识库并分发多 Agent 编码
    type: parallel_subtasks         # 按方案拆分的多仓库子任务并行执行
    syncKb: [requirement, solution, dev_branches]
    subtaskRunner:
      isolation: git_worktree
      executor: cli_agent
      agentProfile: codex           # 编码阶段可单独指定不同 CLI Agent
    next: code_review

  - id: code_review
    name: 人工代码审核
    type: human_gate
    gateKind: code_review           # 渲染 Orca Diff Viewer
    onApprove: deploy_dev
    onReject: sync_kb_and_dispatch  # 携带行级评论打回对应子任务 Agent 修改

  - id: deploy_dev
    name: 发布开发环境并验证
    type: action
    adapter: yunxiao_flow           # 不同团队可替换为 gitlab_ci / webhook / shell
    config: { env: dev, pipelineId: "${space.pipelines.dev}" }
    onFail:
      next: classify_dev_failure
    next: deploy_test

  - id: classify_dev_failure
    name: 失败归因与自动修复
    type: decision
    executor: llm_api               # 轻量归因分类直连 LLM API
    branches:
      - when: requirement_issue
        syncKb: [defect_requirement_update]
        next: sync_kb_and_dispatch
      - when: code_issue
        next: sync_kb_and_dispatch
    retryGuard: { counter: dev_fix_loop, max: 3 }

  - id: deploy_test
    name: 发布测试环境
    type: action
    adapter: yunxiao_flow
    config: { env: test, pipelineId: "${space.pipelines.test}" }
    waitForSignal: test_verified    # 等待外部测试通过或测试提 Bug 信号
    onSignal:
      bug_reported: analyze_env_bug
      verified: deploy_staging

  - id: analyze_env_bug
    name: Agent 分析环境 Bug
    type: agent
    executor: cli_agent
    agentProfile: claude-code
    next: sync_kb_and_dispatch
    retryGuard: { counter: env_bug_loop, max: 3 }

  - id: deploy_staging
    name: 发布 Staging 环境
    type: action
    adapter: yunxiao_flow
    config: { env: staging, pipelineId: "${space.pipelines.staging}" }
    waitForSignal: staging_verified
    onSignal:
      bug_reported: analyze_env_bug
      verified: enter_pre_release

  - id: enter_pre_release
    name: 进入待发布生产阶段
    type: release_pool              # 自动汇总改动范围到知识库，并加入预上线池
    executor: llm_api
    syncKb: [change_summary, pre_release_pool]
    next: generate_release_plan

  - id: generate_release_plan
    name: 填写上线计划表
    type: agent
    executor: llm_api
    outputs: [releases/{releaseId}/release-plan.md]
    next: confirm_prod_release

  - id: confirm_prod_release
    name: 生产发布二次确认
    type: human_gate
    gateKind: prod_release_confirm
    optional: true                  # 团队模板可配置为关闭实现全自动
    onApprove: tag_and_deploy_prod

  - id: tag_and_deploy_prod
    name: 打生产分支 Tag 并发布生产
    type: action
    adapter: yunxiao_flow
    config: { env: prod, createTag: true, pipelineId: "${space.pipelines.prod}" }
```

### 5.1 渐进式自治架构：面向未来的「AI 跑全流程」模式（L1 → L2 → L3）

为了兼顾「当下 AI 尚需人工把关」与「未来 AI 自动扫描任务/Bug/工单、自动审查、全流程无人值守交付」的演进诉求，工作台在底层将所有 `human_gate` 设计为**可插拔决策门（Decision Gate）**，支持三档运行模式无缝切换（可按团队空间、流程模板或工作项类型独立生效）：

| 自治等级 | 运行模式 | 任务入口触发 | 3 大卡点（需求/方案/代码审核）处理方式 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **L1（当前默认）** | **人工把关模式** | 人工新建 / 同步后手动启动 | 100% 挂起等待人工审批通过 | 当前阶段、核心交易/资金域、新团队试运行 |
| **L2（过渡推荐）** | **置信度智能门控** | 自动扫描新任务/Bug/工单并预分析 | 先由 **独立 AI Reviewer** 打分（0~100）并检测风险标签；低风险且评分 ≥ 90 自动放行，命中高危目录（支付/DDL/鉴权）或评分 < 90 转人工审批 | 常规业务工单、UI 迭代、P2/P3 缺陷修复 |
| **L3（未来终局）** | **AI 全流程自治** | **Autonomous Scanner Daemon** 全天候自动巡检拉单并派发 | 全部卡点由 **异构 AI 审查专家团** 自动评审（编审分离：如 Codex 编码 → Claude Code 审查 + 自动化测试验证）；通过后自动推进 Dev → Test → Staging → 填上线表 → 发布 | AI 模型成熟后全自动研发交付、非核心/自动化测试完备的微服务 |

**AI 全流程模式下的 4 个核心工程组件**：
1. **自动巡检扫描器（Autonomous Scanner Daemon）**：在 Electron 后台常驻运行，按团队规则（如云效标签 `ai-ready`、P2 缺陷、客户工单）定时拉取或接收 Webhook，自动建单、入库 `.kb/items/{id}/00-intake.md` 并启动对应 `workflow.yaml`。
2. **编审分离（Heterogeneous AI Reviewer）**：严禁同一个 Agent 既写代码又给自己点“通过”。引擎强制为审查节点分配**不同角色/不同模型**的独立审查 Agent，结合单测覆盖率、静态扫描（Lint/SAST）、改动行数输出结构化审查报告 `{ decision, confidenceScore, riskLevel, findings[] }`；不通过则自动带行级意见打回编码 Agent（同样受 `maxAutoRetries` 熔断约束）。
3. **高危红线护栏（Guardrails）**：即便在 L3 全自动模式下，团队仍可按需配置红线路径（如 `**/migrations/**`、`**/payment/**`）或单次改动文件数上限；命中红线时可配置「强制转人工」或「升级双模型交叉审查」。
4. **无人驾驶监控台与事后审计（Autopilot Audit Trail）**：在 L2/L3 模式下，「待我审批」视角自动扩展出 **「AI 自动放行审计流」**，完整记录每一笔由 AI 自主审批通过的评分、审查意见与变更 Diff，并支持人类随时「一键接管」或「一键回滚」。

---

## 六、插件化集成接口设计

为保证跨团队扩展性，所有外部系统均通过三类标准接口接入，核心引擎零硬编码外部平台逻辑：

### 1. 工作项同步接口（`WorkItemSyncAdapter`）
首期重点提供 **阿里云效（Projex）** 实现，后续可扩展 Jira / 禅道 / GitLab Issues / 飞书项目：
```ts
export interface WorkItemSyncAdapter {
  id: string; // e.g. 'yunxiao-projex'
  pullItems(cursor?: string): Promise<ExternalWorkItem[]>;
  pullEnvBugs(workItemExternalId: string, env: 'test' | 'staging'): Promise<ExternalBug[]>;
  pushStatus(externalId: string, stage: string, comment?: string): Promise<void>;
  pushComment(externalId: string, markdown: string): Promise<void>;
}
```

### 2. 发布适配器接口（`DeployAdapter`）
内置 5 种标准实现：**阿里云效 Flow**、**GitLab CI**、**GitHub Actions**、**通用 Webhook**、**本地 Shell**：
```ts
export interface DeployAdapter {
  id: string; // 'yunxiao-flow' | 'gitlab-ci' | 'github-actions' | 'webhook' | 'shell'
  deploy(params: {
    env: string;
    repos: Array<{ repoId: string; branch: string; commitSha: string }>;
    config: Record<string, unknown>;
  }): Promise<{ deploymentId: string; externalUrl?: string }>;
  pollStatus(deploymentId: string): Promise<{
    state: 'running' | 'succeeded' | 'failed';
    logsUrl?: string;
    errorSummary?: string;
  }>;
  createReleaseTag(params: { repoId: string; targetBranch: string; tagName: string; notes: string }): Promise<void>;
}
```

### 3. 知识库同步接口（`KnowledgeSyncAdapter`）
负责将本地 `.kb/` 目录中的标准化 Markdown 与团队云端文档（阿里云效知识库 / 语雀 / 飞书文档 / MCP Server）做增量同步：
```ts
export interface KnowledgeSyncAdapter {
  id: string; // 'yunxiao-kb' | 'yuque' | 'feishu-doc' | 'mcp-generic'
  pullDoc(remoteDocId: string, localTargetPath: string): Promise<{ hash: string }>;
  pushDoc(localFilePath: string, remoteTargetId?: string): Promise<{ remoteDocId: string; url: string; hash: string }>;
}
```

---

## 七、工程可靠性与安全护栏

1. **回环熔断与成本控制**：
   - 每个回环（开发验证失败 / 测试 Bug 修复）独立维护 `retryCounter`，达到上限（默认 3 次）自动进入 `paused_escalated` 状态并高亮置顶，防止 Agent 陷入死循环。
   - 单节点支持配置 `timeoutMinutes`（如 20 分钟无产出自动挂起告警）。
2. **多 Worktree 并发与磁盘治理**：
   - 本地同时运行的 CLI Agent 进程设并发上限（如默认最多 4 个并发 Worker，其余排队），避免本机 CPU/内存被打满。
   - 任务上线完成后，提供自动/一键清理关联 Worktree 目录与临时分支机制。
3. **Agent 结构化交接防漂移**：
   - 每个 `agent` 节点执行时，引擎注入标准上下文文件 `.orca-run/context.json`（含任务信息、知识库路径、前序审批意见），并要求 Agent 将结果写入指定路径与 `result.json`，引擎校验产物存在后才推进状态机。
4. **生产发布安全锁**：
   - `tag_and_deploy_prod` 执行前强制校验所有子任务分支已合入目标发布分支、无未关闭的 P0/P1 测试 Bug，且 Tag 命名具备幂等检查。

---

## 八、分阶段落地路线图

- **已完成 · 原型、M1 与 M2**　独立桌面工作台、分表 JSON、交互终端、工作流状态机、反馈建单与版本检查。
- **M3 已通过本地验收**　读取真实代码仓与知识库，生成需求、方案和多仓库拆分结果，验证知识库冲突处理。验收采用模拟模型响应，生成质量待真实模型验证。
- **M4 已接入**　多仓库隔离编码、真实测试、独立审查、人工批注、提交与撤回。已验证本地执行和反馈人工接管，真实异构模型效果待验收。
- **M5**　多环境验证、缺陷归因和修复已在本地联调。真实模型和外部流水线待验收。
- **M6**　上线计划、生产安全锁、按序打 Tag、发布与工作树清理已完成本地联调。真实模型与团队生产适配器待验收。
- **M7**　已实现团队平台适配器、后台巡检与 Windows 打包。仍需真实团队环境联调、云效知识库原生接口确认和签名升级回退验收。
