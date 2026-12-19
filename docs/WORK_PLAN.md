# OrcaFlow (`ai-flow`) 项目工作计划与跨对话交接文档

> **2026-12-19 更新**　M3 至 M6 已通过本地验证。M7 已实现工作项与流水线适配器、后台巡检和 Windows 打包，真实团队环境与正式签名分发待验收。见 [README](../README.md)、[产品与架构设计](product_and_architecture_design.md)第 4.7 节和 [M7 接入指南](M7_INTEGRATIONS.md)。
>
> - [仓库根目录](../)（下文命令均从此处运行）
> - **GitHub 仓库**：`https://github.com/nickyangnk/ai-flow.git`（分支：`main`）
> - [工作台源码](../workbench/src/)
> - **设计基线文档**：`docs/product_and_architecture_design.md`
> - **高保真交互原型**：`docs/orca_workbench_prototype.html`
> - **上游参考源码**：`orca/`（`stablyai/orca` commit `0b4f4286`，仅作架构/终端方案参考，不直接修改）

---

## 一、已锁定的产品与技术决策（新对话必须严格遵守）

1. **工程路线**：继续基于干净独立的 `workbench/`（Electron 34 + electron-vite + React 19 + TypeScript + Tailwind CSS 4）演进，吸收 `orca/` 的多 Agent 注册表与 PTY 交互终端架构，**不要直接魔改 `orca/`**（`orca/` 强锁 Node 24 与 50+ 静态守卫，工作台要求 Node.js 20 或以上）。
2. **本地存储（方案 A）**：采用 **轻量分表 JSON + 原子写（`.tmp` → `rename`）**，零 C++ 原生编译依赖。
   - `{userData}/data/settings.json`：AI 执行引擎策略、LLM API Provider、CLI Agent 配置、插件配置、6×3 权责矩阵与硬红线；
   - `{userData}/data/spaces.json`：团队空间、本地 Git 仓库绑定、工作流定义；
   - `{userData}/data/runtime.json`：进行中工作项、`workflowRuns` 状态机断点、待审批队列、预上线池、发布计划、`.kb/` 回滚快照；
   - `{userData}/feedback/of-{UUID}.json` 保存本机提交的产品意见和共享写入标记。`settings.json` 中的 `feedbackSettings` 保存共享目录与维护端配置。
   - `{userData}/runs/{runId}/` 记录 AI 执行上下文和结果，其中的 `feedback.json` 用于审批打回，与产品意见分开。
   - `{userData}/attachments/`：终端与审批框粘贴/拖入的截图 PNG（自动加入 `--add-dir`，不污染 Git 工作区）。
3. **AI 执行引擎（设置中自由切换）**：
   - 支持 **直连 LLM API**（OpenAI 兼容 / Anthropic）与 **本地 CLI Agent** 自由切换，并按「默认编码与修复」「需求/方案分析与知识库冲突」「编审分离独立审查」3 个场景独立配置；
   - 同时支持 **无头 CLI 执行** 与 **Orca 式内嵌真交互终端（`@lydell/node-pty` ConPTY + `@xterm/xterm`）**；
   - **合规原则**：个人交互可用官方 CLI（如 `codebuddy`、`dsh`、`claude`、`codex`、`agy`），后台并发/自动化一律走正规付费 API Key，绝不逆向抓取桌面端 Cookie/Token。
4. **团队真实研发生态（P0 优先对接）**：
   - **代码仓库**：阿里云效 Codeup + 自建 GitLab；
   - **需求与任务管理**：阿里云效 Projex（**重点：需求点中常关联「腾讯文档」链接作为需求文档，需要自动识别提取并拉取/解析到 `.kb/items/{id}/00-intake.md`**）；
   - **发布部署**：阿里云效 Flow + 自建 Jenkins（外加通用 Webhook + 本地 Shell）；
   - **知识库**：本地 `.kb/`（Markdown + Git 同步）为主，支持冲突检测三选一裁决、自动写盘与一键回滚，并可切换腾讯文档 / 阿里云效知识库插件。
5. **多 Agent 并发与 Computer Use 约束**：
   - 代码编辑通过多仓库 `git worktree` 并发，互不冲突；
   - Web 验证优先走共享 Chromium + 独立 `BrowserContext`（并发上限 2，低内存）；
   - 真桌面 GUI 操控通过全局互斥锁 `DesktopGuiLeaseManager`（容量 = 1，已在 M2 实现）防抢键鼠，L3 暂不优先展开。
6. **开发与验证规范**：
   - 每次改动后必须通过 `pnpm --dir workbench run typecheck`、`pnpm --dir workbench run test`、`pnpm --dir workbench run build`；
   - Windows 可双击 `workbench/start-dev.bat` 或运行 `pnpm --dir workbench dev`。本机迁至 `C:\work\ai-contest\ai-flow\ai-flow` 后已验证项目自带的 Electron 能正常启动。

---

## 二、已完成里程碑总览（M1 ✅ · M2 ✅）

| 里程碑 | 状态 | 关键提交 | 已落地核心能力 |
| :--- | :--- | :--- | :--- |
| **Phase 0 / MVP 骨架** | ✅ 已完成 | `7fba7053` | 六大主视图 UI、真实 Git Worktree/Diff/Tag、`.kb/` 读写与回滚、双向 YAML 工作流、本地 Shell/Webhook 发布 |
| **M1：去 Demo 化、方案 A 底座、AI 引擎设置、多源 Agent 探测与 Orca 交互终端** | ✅ 已完成 | `9ec9fbdf` → `0c38974a` | 1. 方案 A 分表 JSON（`settings/spaces/runtime`）与干净默认工作区（支持按需导入/清空示例数据）<br>2. 「系统设置」页：AI 引擎 API/CLI 分场景切换、LLM API 真实连通性测试、团队空间与 Codeup/GitLab 仓库 CRUD（自动识别远端与分支）<br>3. 零硬编码 Agent 自动发现（[agent-discovery.ts](../workbench/src/main/services/agent-discovery.ts)）：本机已实测识别 `DeepSeek Harness (dsh 0.2.2-rc.1)`、`WorkBuddy/CodeBuddy (2.94.2)`、`Antigravity 桌面端 (2.35.2)` 及 `Claude Code` 残留诊断<br>4. Orca 式 10 款 Agent 声明式注册表 + 内嵌 `@xterm/xterm` & `@lydell/node-pty` 真 ConPTY 交互终端（支持 `Ctrl+V` 贴图、拖图、智能复制与 `dsh` 交互 Shell 兜底）<br>5. 「待我处理」审批栏 & 「+ 新建工作项」支持连续 `Ctrl+V` 粘贴多张图片、拖图、多选上传与缩略图预览 |
| **M2：真正的 Workflow DAG 状态机引擎** | ✅ 已完成 | `b1464ce4` | 1. 6×3 权责矩阵 + 硬红线评估器（[policy-evaluator.ts](../workbench/src/main/engine/policy-evaluator.ts)）<br>2. 并发 `WorkerPool` + 全局桌面 GUI 互斥锁 `DesktopGuiLeaseManager`（[resource-coordinator.ts](../workbench/src/main/engine/resource-coordinator.ts)）<br>3. 统一 AI 执行器与 `.orca-run` `context.json`/`result.json` 交接协议（[ai-executor.ts](../workbench/src/main/engine/ai-executor.ts)）<br>4. 事件驱动状态机（[workflow-engine.ts](../workbench/src/main/engine/workflow-engine.ts)）：按 `.workflow.yaml` 推进、挂起、带反馈与附图打回、熔断、应用重启自动恢复（`recoverRunsOnBoot`）<br>5. 详情页新增「状态机轨迹」Tab 与启动/暂停/重试控制；M2 交付时通过 22 项测试，最新结果见下方验证记录 |

---

### M2 补充 · OrcaFlow 意见反馈与版本更新

- [x] 侧栏「意见反馈」支持问题、功能建议、体验改进。本机记录位于 `{userData}/feedback/`，按随机编号单独保存。未选择共享目录时不会外发，离线时可以从「我的反馈」手动补发。
- [x] 团队成员在「意见反馈 → 收集设置」选择同一个可信共享目录。只在一台维护机的正式空间绑定 `ai-flow` Git 根目录（包含 `workbench/package.json`），再在「收集设置」中选为维护端仓库。保存设置会立即读取已有反馈，之后应用运行期间按巡检间隔读取。按反馈编号在维护机去重，建单写入 `runtime.json` 与对应空间的 `items/{id}/00-intake.md`。
- [x] 未配置维护端时只记录反馈。维护端默认只建单。自动启动需勾选维护端 L3 开关、选择全局 L3、启用巡检和自动认领、配置分析/编码/审查 API，并在默认流程部署前设置代码审核。已建未启动的任务在全景看板手动启动。M4 已接入独立审查，反馈任务保留人工终审。
- [x] 「版本更新」按需比较 `app.getVersion()` 和项目 GitHub Releases 的正式版本，展示更新说明并跳转发布页。尚无可访问版本时明确提示。

**验证记录（2026-12-18）**

| 范围 | 结果 |
| --- | --- |
| 类型、测试、构建 | `typecheck`、`test`、`build` 均通过。共 32 项测试，含 [10 项新增用例](../workbench/src/main/services/__tests__/feedback.test.ts)。 |
| 反馈与工作流 | 通过独立临时用户目录验证多人收集、离线补发、重启去重和知识库写入。精简工作流验证 L3 启动后在代码审核暂停，未调用付费模型或执行部署。 |
| 桌面端 | 已检查提交表单、收集设置和版本弹窗。当前版本为 `0.1.0`，当次查询未找到可访问的正式发布。 |

**后续开发入口**　[侧栏与弹窗](../workbench/src/renderer/src/components/WorkbenchTools.tsx) · [反馈收集与建单](../workbench/src/main/services/feedback.ts) · [主进程巡检](../workbench/src/main/ipc-handlers.ts) · [客户端版本检查](../workbench/src/main/services/workbench-update.ts)

## 三、阶段进度与工作计划（M3 → M7）

> **M3 至 M6 待补真实模型验收。M7 已进入团队平台联调与分发验证阶段。**

### M3：AI 真实代码仓扫描 + 需求/方案多仓拆分 + `.kb/` 知识库冲突真闭环

- **目标**：让新建真实任务后的「读代码仓 → 读 `.kb/` 基线 → 生成结构化需求/方案与多仓库子任务清单 → 真实冲突检测与同步」达到日常可用精度。
- **具体任务**：
  - [x] **M3.1 代码仓轻量索引器**（`src/main/services/repo-indexer.ts`）：扫描团队空间绑定的本地 Git 仓库目录树（忽略 `node_modules/.git/dist`）、关键配置文件（`package.json` / `pom.xml` / `go.mod` / `README.md`）与最近 10 条 `git log`，生成紧凑上下文注入 `analysis` 节点 Prompt，避免模型盲猜仓库结构。
  - [x] **M3.2 需求文档与腾讯文档链接预处理**：在新建任务或 `00-intake.md` 中自动识别 `docs.qq.com` 腾讯文档链接并标记在上下文中（支持用户一键粘贴/导入导出 Markdown 正文，M7 已接入授权拉取）。
  - [x] **M3.3 结构化多仓库拆分协议**：升级 `analysis` 节点输出 JSON 契约，支持输出 `subtasksPlan: Array<{ repo, summary, targetFiles, estimatedRisk }>`；方案确认通过后，自动按拆分清单更新 `workItem.subtasks` 并写入 `.kb/items/{id}/02-solution.md` 与 `03-branches.json`。
  - [x] **M3.4 在线编辑实时写盘 + 冲突闭环增强**：在「待我处理」直接编辑 `01-requirement.md` / `02-solution.md` 时同步写回本地 `.kb/` 磁盘文件；测试并验证「冲突检测 → 人工三选一裁决 → 更新 `.kb/` → 一键回滚」全链路。
  - [x] **M3.5 单元测试与本地桌面验收**：为 `repo-indexer.ts`、`subtasksPlan` 解析及 `.kb/` 实时同步补全 Vitest 测试。
  - [ ] **真实模型验收**　在测试空间选用可用的 API 或 CLI 分析引擎，使用下方导出需求及冲突基线核对生成内容、仓库归属、目标文件和变更范围。测试工作流止于方案确认。
- **验收标准**：在绑定了真实本地 Git 仓库的空间里新建一个真实需求，AI 读完真实目录结构与 `.kb/_meta/` 后产出贴合项目的需求文档、技术方案与多仓子任务拆分；若刻意构造与 `.kb/_meta/` 冲突的规则，系统准确给出 Diff 并在确认后真实改写磁盘文档且可回滚。

---

**M3 本地验证记录（2026-12-19）**

- `typecheck`、`test`、`build` 通过，共 45 项测试，含 [13 项 M3 用例](../workbench/src/main/services/__tests__/analysis.test.ts)。覆盖三种裁决、跨空间反馈隔离、拒绝覆盖外部修改和高危仓库审批。
- 在隔离的 Electron 用户目录中绑定本项目和临时 API 仓库，新建「看板支持 XLSX 导出」并保留 CSV。核实分析请求包含两个仓库摘要、腾讯文档引用及「仅允许 CSV」基线。使用本地模拟响应，验证需求和方案编辑写盘、两仓拆分、规则更新及回滚。未调用外部模型，尚未评价模型独立识别冲突的准确率。
- [分析契约](../workbench/src/main/services/analysis.ts)与[工作流执行](../workbench/src/main/engine/workflow-engine.ts)已接通。方案确认生成的 `03-branches.json` 记录计划分支，实际创建前 Worktree 路径为空。M4 已接入并发调度并回写实际路径。

### M4：多仓库 Worktree 并行编码 + 异构 AI 审查（编审分离）+ 人工 Diff 审核

- **目标**：把「多仓并行编码 → 真实单测 → 编审分离 AI 审查打分与行级批注 → 人工审 Diff / 打回 / 自动提交」彻底做真，并移除 Autopilot 假推演。
- **具体任务**：
  - [x] **M4.1 多仓库 Worktree 批量并发调度**：`coding` 节点遍历 `workItem.subtasks` 所有涉及仓库，并行创建/复用独立 `git worktree`（按规范分支名 `feat/{id}-{repo}`），回写 `03-branches.json`，并通过 `WorkerPool` 并发拉起编码引擎。
  - [x] **M4.2 真实测试命令执行与结果回传**：每个子任务编码完成后自动在其 Worktree 中运行仓库配置的 `testCommand`（如 `pnpm test` / `mvn test`），保存完整测试输出到 `runs/{runId}/test-{repo}.log` 并结构化回显通过/失败状态。
  - [x] **M4.3 真实编审分离（Heterogeneous AI Reviewer）**：在 `code_review` 节点真正调用「设置 → 独立审查引擎」（校验与编码引擎异构），喂入真实 `git diff HEAD` + 单测报告 + 需求/方案文档，要求返回结构化 JSON `{ decision, scores: { req, arch, test, safety }, summary, riskFlags, inlineFindings: [{ repo, file, line, severity, comment }] }`，彻底替代 M2 里的固定 92 分占位。
  - [x] **M4.4 人工 Diff 行级批注打包打回 + 自动 Commit/Push**：人工在「待我处理 - 代码审核」添加的行级批注，点击「打回修改」时自动汇总进 `feedback.json` 精准喂给对应仓库的编码 Agent 重改；点击「审核通过」后自动在各 Worktree 执行 `git add` & `git commit`（可配置是否自动 `git push`）。
  - [x] **M4.5 Autopilot 中控台去假推演**：移除前端 `setTimeout` 模拟推演，直接映射真实的 `state.workflowRuns` 实时进度、真实紧急刹车（调 `engine.pause`）与真实事后撤回（`git reset` / 移出未发布上线计划）。
  - [ ] **M4.6 OrcaFlow 自身迭代验收**　用一条真实反馈验证隔离编码、测试和独立审查。确认低置信度、高风险改动和知识库冲突都会暂停，再评估是否允许反馈任务自动通过代码审核。
- **验收标准**：在真实本地 Git 仓库跑通一个小型真实需求：自动建 Worktree → 真实 Agent 改代码并跑单测 → 独立审查引擎产出真实 4 维评分与行级批注 → 在工作台审真实 Diff 并验证「打回二改」与「审核通过自动提交」。

---

**M4 本地验证记录（2026-12-19）**

- `typecheck`、`test`、`build` 通过。共 53 项测试，含 [8 项 M4 集成与协议测试](../workbench/src/main/engine/__tests__/pipeline.test.ts)。覆盖多仓 Git 隔离、测试失败、同源审查、低分与高风险拦截、批注分发、停止排队任务、提交后撤回和本地裸仓库推送失败重试。
- 桌面验收在独立用户目录进行。临时 Git 仓库使用 OrcaFlow 的 `intake.ts` 副本。创建「腾讯文档链接末尾会保留中文冒号」测试反馈后，巡检自动建单，L3 在代码审核暂停。在第 9 行添加批注并打回，核对 `feedback.json`、编码输入、复测日志和复审 Diff。通过后仅任务分支生成新提交，原分支保持不变。
- 模型响应由本地测试程序提供。M4.6 仍需在受控环境中对完整项目使用两套真实引擎验收，保留人工终审，关闭自动推送和部署。未经验证前不开放反馈自动放行。
- [编码与审查](../workbench/src/main/engine/code-pipeline.ts) · [Git 提交与撤回](../workbench/src/main/services/task-git.ts) · [中控台](../workbench/src/renderer/src/components/AutopilotView.tsx)

### M5：多环境发布（Dev / Test / Staging）与缺陷归因自愈回环

- **目标**：打通验证环境真实部署、失败/Bug 捕获、AI 归因分流（代码问题 vs 需求描述问题）与 3 次熔断闭环。
- **具体任务**：
  - [x] **M5.1 真实多环境推进与验证信号**：完善 `deploy_dev` / `deploy_test` / `deploy_staging` 动作节点的实时日志流展示与 `waiting_signal` 挂起状态，提供工作项详情页「✓ 当前环境验证通过」与「🐛 提报环境 Bug（支持贴多张报错截图）」真实操作入口。
  - [x] **M5.2 AI 真实失败归因节点（`classify_failure`）**：部署失败或提报 Bug 时，引擎自动调用分析引擎结合报错日志、截图、`01-requirement.md` 与 `.kb/_meta/` 判定 `code_issue` 或 `requirement_issue` 并落盘 `items/{id}/04-defects.md`。
  - [x] **M5.3 双路自动自愈 + 3 次熔断**：
    - `code_issue` → 自动回退 `coding` 节点唤醒 Agent 在原 Worktree 修复 → 重跑单测与代码审核；
    - `requirement_issue` → 自动生成 `.kb/` 文档冲突 Diff 提案转人工裁决 → 同步 `.kb/` 后自动唤醒 `coding` 节点按新口径重写；
    - 达 `maxAutoRetries` 上限自动进入 `paused_escalated` 熔断置顶，允许人工在「Orca 终端」直接接管修完后点击「继续流水线」。
- **验收标准**：在一个真实任务上故意制造一次单测/部署失败或提报一条 Bug，验证引擎真实完成日志采集 → AI 归因 → 自动回环修复 → 连续失败 3 次触发熔断暂停。

---

**M5 本地验证记录（2026-12-19）**

- `typecheck`、`test`、`build` 通过。共 59 项测试，含 [6 项 M5 集成测试](../workbench/src/main/engine/__tests__/pipeline.test.ts)。覆盖旧流程迁移、插件停用、重启后恢复等待、过期信号拦截、单测失败回修、多图归因、知识库裁决、连续三次部署失败熔断和人工接管。仅修复部署配置时复查已有提交，不创建空提交。
- 在隔离的 Electron 用户目录和临时 Git 仓库中，通过反馈建单与人工终审后进入 Dev。提报“链接末尾分号未去除”后，工作流回到原工作树修复，复测、复审并生成第二次提交。逐一确认 Dev、Test 和 Staging 后，任务进入预上线池，缺陷变为“已验证”。已核对 `04-defects.md` 和分支历史。
- 测试使用模拟模型响应，Git、测试命令、本地 Shell 和引擎状态流转均实际执行。真实模型的图文归因质量、团队 CI 和部署结果仍待联调。未推送分支或发布生产。M6 接手入池摘要与生产发布安全锁。
- [环境部署与归因](../workbench/src/main/engine/verification.ts) · [状态流转](../workbench/src/main/engine/workflow-engine.ts) · [验证入口](../workbench/src/renderer/src/components/EnvironmentVerification.tsx)

### M6：预上线池 + AI 自动生成《上线计划表》+ 生产安全锁真发布与 Worktree 清理

- **目标**：打通 Staging 之后到生产发布与环境回收的完整收口。
- **具体任务**：
  - [x] **M6.1 AI 真实汇总改动摘要**：通过 Staging 后调用分析引擎读取各子任务真实 `git diff --stat`、`git log`、`01/02/04` 文档，自动生成 `.kb/items/{id}/05-change-summary.md`（改动范围、原因、影响面、是否有 DB 变更）并入预上线池。
  - [x] **M6.2 AI 自动生成《上线计划表》**：勾选预上线池多任务创建批次计划（或单任务直发）时，由 AI 汇总各任务 `05-change-summary.md` + `03-branches.json`，生成 `.kb/releases/{planId}/release-plan.md`（仓库发布顺序、前置依赖、验证步骤、回滚预案），支持在线编辑与导出。
  - [x] **M6.3 生产发布安全锁前置真实校验**：执行生产发布前强制执行 4 项真校验：① 子任务 Worktree 无未提交脏文件；② 无未关闭阻塞缺陷；③ 目标 Git Tag 幂等无冲突；④ 人工二次输入精确 Tag 解锁。
  - [x] **M6.4 真打 Tag + 发布 + Worktree 自动清理**：按序为涉及仓库打 `git tag -a`（可选仅推送本次 Tag 到 `origin`）→ 触发生产发布适配器并实时回显日志 → 发布成功后提供一键/自动清理关联 `git worktree`。
- **验收标准**：选 1~2 个真实任务生成上线计划，AI 自动产出准确《上线计划表》，通过 4 项安全锁校验后真实在本地仓库打 Tag、执行发布命令并清理 Worktree。

---

**M6 本地验证记录（2026-12-19）**

- `typecheck`、`test`、`build` 通过。共 63 项测试，含 [3 项 M6 集成测试](../workbench/src/main/engine/__tests__/pipeline.test.ts)和[生产 Webhook 回执校验](../workbench/src/main/services/__tests__/services.test.ts)。覆盖两任务批次、跨仓排序、未合入拦截、阻塞缺陷、准确输入 Tag、确认后文件变更、Tag 冲突、失败重试、仅推送本次 Tag 到本机裸仓库，以及清理时保留脏文件和忽略文件。
- 桌面验收使用独立 Electron 用户目录、临时 Git 仓库、模拟模型响应与本地 Shell。通过反馈终审和 Dev、Test、Staging 逐次确认后生成摘要，快进合入临时仓库的 main，创建单任务计划。精确输入 `v0.1.0-m6-local` 后验证了附注 Tag、发布日志、归档文档和一键清理。清理后仅剩主工作树，任务分支与 Tag 均保留。
- 默认不推送 Tag。启用后只推送计划指定的 Tag，避免将其他未发布的标签送到远端。各仓库的审核提交必须已合入本地默认分支。未对真实项目打 Tag、推送或发布。真实模型输出质量、团队流水线与生产回执仍待联调。
- [上线材料](../workbench/src/main/engine/release-docs.ts) · [发布服务](../workbench/src/main/engine/release-service.ts) · [Git 安全检查](../workbench/src/main/services/release-git.ts) · [使用说明](../README.md#上线计划与生产发布)

### M7：团队真实生态插件（阿里云效 + 自建 GitLab + Jenkins + 腾讯文档）与 Windows 打包

- **目标**：接入团队实际研发平台，落地后台巡检与独立安装包分发。
- **具体任务**：
  - [x] **M7.1 阿里云效 Projex 适配器（P0）**：对接云效 OpenAPI 拉取需求/任务/线上缺陷与测试 Bug、回写状态与评论；**自动提取需求正文/字段里的腾讯文档链接（`docs.qq.com`）**，拉取/解析正文落盘 `00-intake.md`（带「测试连接」按钮）。
  - [x] **M7.2 自建 GitLab 适配器（P1）**：支持私有部署地址 + Personal Access Token 拉取 Issues、创建/查询 MR 与回写评论（带「测试连接」）。
  - [x] **M7.3 阿里云效 Flow & 自建 Jenkins 发布适配器（P0）**：
    - 阿里云效 Flow：触发多环境流水线并轮询执行状态与日志链接；
    - 自建 Jenkins：支持 Basic Auth / API Token + Crumb，调用 `buildWithParameters`（传入分支/Tag/环境）并轮询 Queue → Build 结果与 Console 日志（带「测试连接」）。
  - [ ] **M7.4 知识库同步适配器**：实现本地 `.kb/` 自动 `git commit & push`（同步到 Codeup / 自建 GitLab 共享知识库）、阿里云效知识库与腾讯文档联动。
    - 已实现独立 Git 仓库提交与推送、腾讯文档读取和云效知识库 HTTPS 转接协议。云效原生接口及团队远端待验证。
  - [x] **M7.5 后台巡检扫描器（`Autonomous Scanner Daemon`）**：主进程定时按 `pollIntervalSec` 轮询已连接工作项源 + 去重入库 + 并发上限控制（L1 入待认领列表，L2 自动触发流程）。
  - [ ] **M7.6 Windows 安装包打包（`electron-builder`）**：配置 NSIS `.exe` 安装包与绿色免安装版，确保双击即可运行，补齐端到端回归测试。
    - 已产出两种 EXE，验证了安装向导和独立目录中的免安装版。当前机器上从仓库 dist 目录直接启动仍会异常退出，需继续排查并在干净 Windows 环境中复核。
  - [ ] **M7.7 客户端更新**　发布与应用版本匹配的正式安装包，验证签名、安装失败恢复和版本回滚。
    - 已实现新版安装包匹配、产物版本与签名检查。正式证书、签名构建、发布授权与升级回退演练待补。
  - [x] **M7.8 多用户反馈服务**　评估带身份认证的集中收集与跨设备状态回传，沿用反馈编号去重，避免多台维护机重复建单。
- **验收标准**：成功打包产出 Windows 可运行 `.exe`；真实打通「阿里云效 Projex（含腾讯文档需求链接）→ Codeup/GitLab Worktree 编码 → 阿里云效 Flow / 自建 Jenkins 发布」完整闭环。

**2026-12-19 本地验证记录**

- typecheck、test（6 个测试文件共 74 项）、build、dist:win 和 verify:win 通过。verify:release 按预期拦截未签名产物，未上传或发布。
- 平台接口使用模拟响应，覆盖工作项去重、文档读取、状态与评论回写、MR、流水线轮询等。知识库 Git 同步使用隔离的本地远端。未访问真实团队项目或部署生产。
- 安装向导打开到用户范围选择后取消，未安装。独立目录中的免安装版成功打开正式工作区，检查了插件配置与测试连接入口。未接入工作项源时手动巡检正确提示先配置。多用户反馈完成评估，集中服务尚未部署。
- 下一步在专用测试空间从 L1 验证 Projex → 腾讯文档 → Worktree → GitLab MR → Flow 或 Jenkins。真实环境和正式分发验收通过前保留 M7 未完成状态。

---

## 四、新对话无缝续接指南（可直接复制发送）

当你开启一个**新对话**想继续开发时，只需把下面这段话直接发给新对话里的 Agent：

```text
请先阅读 docs/WORK_PLAN.md、docs/product_and_architecture_design.md 和 docs/M7_INTEGRATIONS.md。继续 M7，优先排查 Windows 启动路径差异，补做 M7.4、M7.6、M7.7 和真实团队环境验收。真实模型可用后补做 M3 至 M6 验收。保留反馈终审、逐环境验证、撤回保护和生产安全锁。每完成一个里程碑都跑通 typecheck、test、build 并提交 git。
```
