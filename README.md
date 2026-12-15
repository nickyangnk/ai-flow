# ai-flow (OrcaFlow)

AI 时代产品研发工作台（OrcaFlow），参考开源项目 [`stablyai/orca`](https://github.com/stablyai/orca) 的本地 Worktree + 多 CLI Agent 调度架构，构建支持渐进式人机协同（L1 / L2 / L3）、自定义团队工作流、`.kb/` 知识库冲突自动同步与统一预上线发布的本地 Electron 桌面工作台。

## 目录结构

- `workbench/` — **OrcaFlow 本地 Electron 桌面工作台（Phase 1 MVP，可直接运行）**
  - Electron 34 + electron-vite + React 19 + TypeScript + Tailwind CSS 4
  - 真实本机能力：PATH 探测与调度本机 CLI Agents（Claude Code / Codex / Gemini / OpenCode / 自定义 CLI）、真实 Git Worktree 隔离创建与 Diff 拉取、真实本地 `.kb/` 知识库读写与冲突一键回滚、真实双向 YAML 工作流解析/落盘、真实 Git Tag 创建与 Webhook / 本地 Shell 发布适配器
- `docs/product_and_architecture_design.md` — 产品与架构设计方案（含渐进式自治 L1/L2/L3、知识库冲突检测与同步闭环、Workflow YAML DSL、插件接口与三期实施路线）
- `docs/orca_workbench_prototype.html` — 高保真可交互原型（v2.3，支持独立浏览器打开及深浅色主题切换）
- `orca/` — 上游 `stablyai/orca` 基准源码参考（commit `0b4f4286`）

## 本地启动工作台

要求：Node.js `>= 20`（已在 Node `v22.12.0` + Windows 验证）、`pnpm`、本机 `git`。

```bash
cd workbench
pnpm install
pnpm dev
```

常用校验命令：

```bash
cd workbench
pnpm run typecheck
pnpm run test
pnpm run build
```
