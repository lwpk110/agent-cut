# PUSH-55 — 前端快照式撤销 / 重做（Concat 计划 P0-2）

功能名：快照式撤销 / 重做（Ctrl+Z / Ctrl+Shift+Z + 界面按钮）

commit message 建议：`feat(frontend): 快照式撤销 / 重做（Ctrl+Z / 界面按钮）`

涉及文件：

- apps/agent-cut/src/main.ts — 顶栏新增「↩ 撤销 / ↪ 重做」按钮（`#undo-btn` / `#redo-btn`，空栈或无时间线时置灰）+ 全局快捷键 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y（输入框聚焦时不抢、走浏览器原生文本撤销）；新增快照栈：`undoStack` / `redoStack`（上限 50 步）、`snapshotTimeline()` / `pushUndo()` / `pushUndoSnapshot()` / `applySnapshot()` / `undoTimeline()` / `redoTimeline()` / `updateUndoButtons()` / `commitPendingEdit()`；入栈点覆盖全部现有操作——移除/换位/复制/分割/批量设置/批量缩放/微调/字幕平移/字幕增删/加到时间线/BGM 选择与移除（重复点选同一 BGM 不进栈）/轨道拖拽（pointerdown 拍快照、松手时时长真变了才进栈）；行内输入（时长/字幕/转场/标题/帧率/BGM 音量）聚焦时拍快照、失焦（change）时若真改了才进栈；被拒绝的操作不进栈；撤销/重做后全量重绘并触发防抖重校验；加载新时间线或清空时两栈清空；文件头注释“做十七件事”补为“做十八件事”并加第 18 条。
- apps/agent-cut/e2e/interaction.mjs — 新增第 19 项断言「快照式撤销 / 重做」（放最后）；文件头“十五件事”补为“十六件事”并加第 16 条。
- CHANGELOG.md — 「新增」补快照式撤销 / 重做条目；无头交互测试条目 18/18→19/19。
- STATUS.md — 追加 PUSH-55 一节。

不列入清单（不推）：PUSH-55 清单本身；`dist/`（本次构建产物）、`target/`、`node_modules/`、`out/`。

修掉的问题：编辑器一直没有撤销能力，误操作只能手动改回去。按 CONCAT-PLAN.md P0-2，沿用现有“前端改 JS 对象”架构、不动 core，全部原创实现；什么都没改的操作不进栈（Concat 规则）。P1 命令模型进 core 时再把快照语义下沉，接口保持“一次 mutation = 一个可撤销步”不变。

验证：`npm run build`（tsc + vite build）通过；`npm run test:e2e` 19/19 通过——新断言首跑即通过：重载示例时间线，初载入两按钮置灰、空栈 Ctrl+Z 无操作；移除第 2 个片段后撤销回到 4 行、10.5 秒，重做回到 3 行、8.0 秒；Ctrl+Z / Ctrl+Shift+Z 同样生效；撤销后新复制操作清空重做栈；轨道拖拽 +1 秒后撤销回到改前总时长。本轮无 Rust 改动，Rust 门禁未重跑。

未做（留待下一步）：推 PUSH-55、把 v0.1.0-dev 重打到新提交并核查 Release；下一个功能按 Concat 计划 P0 顺序：P0-3 项目文件版本化与未知字段容忍。
