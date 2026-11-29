# PUSH-57 — 转场类型选择（Concat 计划 P0-4）

- 时间：2026-11-29 14:26 轮
- 提交：待填（push 后补）
- 目标：转场从“只有时长”变成“类型 + 时长”（Concat 计划 P0-4）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：`TransitionKind` 从 2 种扩到 6 种——`cross-fade`（默认）、`fade-black`、`fade-white`、`wipe-left`、`wipe-right`、`dissolve`（旧版遗留，仍可加载）。旧名单词 `fade` 用 serde alias 解析为 cross-fade，序列化写回规范名 `cross-fade`；缺失 type 默认 cross-fade；非法类型加载时直接报错拒绝。
- `crates/agent-cut-core/src/render.rs`：`xfade_name()` 映射——cross-fade→`fade`、fade-black→`fadeblack`、fade-white→`fadewhite`、wipe-left→`wipeleft`、wipe-right→`wiperight`、dissolve→`dissolve`。`plan_ffmpeg` 先校验，非法类型到不了渲染层。
- `crates/agent-cut-core/src/render_exec.rs`：测试样例 `Fade` → `CrossFade`。
- `crates/agent-cut-mcp/src/lib.rs`：`validate_timeline` 工具描述里列出可选转场类型（旧 `fade` 等同 cross-fade）。
- `apps/agent-cut/src/timeline.ts`：新增 `TRANSITION_TYPES`（6 项，中文标签）、`isValidTransitionType()`、`normalizeTransitionType()`；`parseTimeline` 把旧 `fade` 归一化为 `cross-fade`；`validateLocally` 校验类型，非法类型报错并点名；`SAMPLE_TIMELINE` 的转场改为 `cross-fade`。
- `apps/agent-cut/src/main.ts`：转场行加类型下拉框（中文标签）；change 事件先拍快照再改值（进撤销栈，可 Ctrl+Z）；非法类型值多渲染一项原值选项并选中，值不丢、校验会报错。头注释补第 19 件事。
- `apps/agent-cut/e2e/timeline-format.mjs`：node 断言 10 → 12（新增：fade 归一化 + 五种新类型校验通过；非法类型校验报错并点名）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 19 → 20（新增第 17 项：改左擦除后总时长不变 10.5 秒、校验通过、摘要与轨道标记同步；再改淡入黑场同样不变；两次撤销依次回到左擦除、交叉淡化）。旧断言 `1. fade 1.0s` 改为 `1. cross-fade 1.0s`。

## 与计划的一处偏差（有意）

- 计划原文：“未知类型按 cut 处理并在校验里提示”。实际做法：未知类型在加载时就被拒绝（后端 serde 枚举解析失败、前端 `validateLocally` 报错），不进渲染层。理由：`plan_ffmpeg` 开头就调 `validate()`，未知类型永远到不了渲染，cut 兜底是死代码；且项目一贯规则是“非法值严格拒绝、不静默兜底”。验证标准里的三条（改类型总时长不变且校验通过、plan 输出对应 xfade 名、非法类型被拒绝）全部满足。

## 验证

- Rust core：`cargo test -p agent-cut-core` 43/43（新增 5 个：类型解析/序列化、fade 别名、缺失默认、非法拒绝、六种 xfade 映射 + 总时长不变）。
- MCP：`cargo test -p agent-cut-mcp` 14/14；`cargo clippy --workspace --all-targets` 无警告。
- 前端 node 断言：`npm run test:timeline` 12/12。
- 构建 + e2e：`npm run build` 通过；`npm run test:e2e` 20/20（含新“转场类型选择”断言）。

## 下一步

- P0-5：MCP `edit_apply` 批处理 + `timeline_read` 紧凑摘要。
- P0-6：Android APK 进发版流程。
- 待办（文档）：`apps/agent-cut/README.md` 仍说“React / TypeScript 前端”，与事实不符，待修。
