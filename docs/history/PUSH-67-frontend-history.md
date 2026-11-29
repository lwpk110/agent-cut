# PUSH-67 — 前端 mutation 改走 core History（P1-1 第三步）

- 时间：2026-11-30 01:26 轮
- 提交：d8611053（功能）+（清单同步进 docs/history/）
- 发版：（待重打 v0.1.0-dev 后核查）
- 目标：P1-1 第三步——前端 `main.ts` 全部 mutation 改走 PUSH-65 的四个 Tauri 历史命令（`init_timeline_history` / `apply_timeline_command` / `timeline_undo` / `timeline_redo`），core `History` 成为唯一的撤销栈；浏览器预览下没有 Tauri 命令，沿用本地快照栈，e2e 20 项不受影响。

## 改了什么

- `apps/agent-cut/src/main.ts`（仅前端，后端不动）：
  - 新增 `HistoryState` 类型与 core 接管状态（`coreHistoryReady` / `coreCanUndo` / `coreCanRedo`）：Tauri 应用内加载时间线时调 `init_timeline_history`，成功则此后全部 mutation 发命令；`applyHistoryState` 以 core 返回的时间线为准并全量重绘，撤销按钮按 core 的 `can_undo` / `can_redo` 置灰。
  - `applyTimelineCommand`：发一个命令，四种结果——applied（接管返回状态）、fallback（Tauri 不可用，调用方走本地降级）、rejected（后端拒绝，本地一个字都不改，原因交调用方显示）、stale（发送期间用户已加载新时间线，本次操作作废）。
  - 全部离散操作改走命令：增/删/移/复制/分割片段、改片段时长、批量设置、批量缩放、微调、字幕批量平移、字幕增删、BGM 选择/移除、转场类型选择。本地预校验保留（浏览器预览下的提示文案不变）；被拒时提示后端原文（批量条用自己的 `batch-msg` / `subtitle-shift-msg`，其余写加载卡状态行）。
  - 行内输入（时长 / 字幕 / 转场 / 标题 / 帧率 / BGM 音量）：聚焦仍拍快照，失焦时 `commitPendingEdit` 用 `diffTimelineCommands` 把差量发成单个命令或 `Batch`（PUSH-66 补的 8 种新命令正在这里用上）；被拒时本地改回改前快照并重绘输入框；差量无法表达成命令时（结构变了）以后端重建历史为准。
  - 轨道拖拽：拖动中仍实时改本地时长（显示用），松手发 `set_clip_duration`（绝对值，后端时间线是拖前值也能对上）；被拒时改回拖前时长。
  - 撤销/重做：按钮与 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 改走 `timeline_undo` / `timeline_redo`；空栈时后端明确拒绝，前端不做任何事；Tauri 中途不可用时回落本地（本地栈为空，直接返回）。
  - 并发安全：后端历史操作进串行队列（同一时间只跑一个 init / apply / undo / redo，按调用顺序执行）；`timelineGeneration` 代际计数（加载新时间线 / 清空时 +1），进行中的旧操作回来时代际已变就作废，不会把旧时间线写回来。
  - 顺带修一个既有小 bug：真人点转场类型下拉框时，旧代码会把同一份改前快照压栈两次（下拉框自己的 change 处理 + document 的 change 监听各推一次）；现在转场类型改动由 `setTransitionType` 自己负责撤销，并先清掉待提交快照，只进一栈。
  - 文件头第 18 条注释同步更新（core History 接管 + 本地快照降级 + 串行队列 + 代际作废）。
- `docs/README.md`：history 范围 PUSH-62 → PUSH-67，补 PUSH-63 至 PUSH-67 一行。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core 58/58、MCP 22 单元 + 1 stdio、Tauri 19/19；`cargo clippy --workspace --all-targets` 干净（后端未改动）。
- `npm run build` 通过（tsc 干净）。
- node 断言 `npm run test:timeline` 12/12。
- `npm run test:e2e` 20/20（浏览器预览模式：全部 mutation 走本地降级，拖拽/批量/撤销/转场类型等 20 项均通过；转场类型两次撤销依次回到左擦除、交叉淡化，确认单栈行为）。
- 真机 Tauri 点按仍需另行验证（e2e 只测浏览器预览）。

## 下一步

- P1-1 收尾：命令模型已进 core、MCP 与前端都已改走命令；下一步按 Concat 计划 P1 排：P1-2（渲染管线）或 P1-3（待定）——由下一轮按优先级定。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺（MCP 参考可写新命令的 8 个 op）；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
