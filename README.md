# ai-flow (OrcaFlow)

AI 时代产品研发工作台（OrcaFlow），参考开源项目 [`stablyai/orca`](https://github.com/stablyai/orca) 的本地 Worktree + 多 CLI Agent 调度架构，构建支持渐进式人机协同（L1 / L2 / L3）、自定义团队工作流、`.kb/` 知识库冲突自动同步与统一预上线发布的本地 Electron 桌面工作台。

## 目录结构

- `workbench/` — **OrcaFlow 本地 Electron 桌面工作台（当前已完成 M1 & M2，可直接运行）**
  - Electron 34 + electron-vite + React 19 + TypeScript + Tailwind CSS 4
  - 已落地能力：方案 A 轻量分表 JSON 存储、AI 执行引擎设置（LLM API / 本机 CLI 自由切换）、零硬编码多源 Agent 自动发现、Orca 式内嵌 `xterm.js` + ConPTY 真交互终端（支持 `Ctrl+V` 贴图）、审批多图粘贴、事件驱动 Workflow DAG 状态机引擎（含 6×3 权责矩阵、硬红线、桌面 GUI 互斥锁与重启恢复）
- `docs/WORK_PLAN.md` — **项目工作计划与跨对话交接文档（含 M1-M2 已完成清单、M3-M7 施工计划与新对话续接提示词）**
- `docs/PRESENTATION_GUIDE.md` — **项目分享演讲指南与一页提词卡（含开场故事、5 步真机演示剧本与 Q&A 备弹）**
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
