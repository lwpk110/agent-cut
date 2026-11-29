# PUSH-72 — 拖拽 / 微调 / 批量缩放改毫秒取整（P1-2 收尾补项）

- 时间：2026-11-30 06:26 轮
- 提交：功能提交 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-71 的 Release run 46313047548 本轮已核查，结论 **success**（head 9e07f81f，tag 指向同提交，发版 15 个资产齐全，含 APK 与 latest.json），发版链闭合。
- 目标：PUSH-71 留下的待定项——拖拽 / 微调 / 批量缩放片段仍按 0.1 秒取整，是否改成毫秒取整。本轮定下来：改。理由：前端时间算术已是整数毫秒（PUSH-70）、显示已是毫秒精度去尾零（PUSH-71），三处 0.1 秒吸附是最后一处与模型精度不一致的地方；改后 0.75 秒片段拖拽/微调不再丢精度，拖拽手感上不再吸附到 0.1 秒网格（48px = 1 秒不变，最短 0.1 秒与上限 60 秒不变）。P1-2 至此全部完成（Tick 类型 → Tick 进字段 → 前端整数毫秒 → 前端显示收尾 → 毫秒吸附）。

## 改了什么

- `apps/agent-cut/src/main.ts`：
  - 拖拽（`onDragMove`）：`Math.round(raw * 10) / 10` → `Math.round(raw * 1000) / 1000`。
  - 批量缩放（`scaleAllClipDurations`）：`Math.round(clip.duration * factor * 10) / 10` → `Math.round(clip.duration * factor * 1000) / 1000`。
  - 微调（`nudgeClipDuration`）：`Math.round((d + delta) * 10) / 10` → `Math.round((d + delta) * 1000) / 1000`。
  - 注释同步：头部第 14 项"缩放后片段四舍五入到 0.1 秒、字幕毫秒取整"改为"缩放后片段与字幕都毫秒取整"；第 15 项"四舍五入到 0.1 秒"改为"毫秒取整"；`scaleAllClipDurations` / `nudgeClipDuration` 的函数注释同改；`shiftAllSubtitles` 函数注释里残留的"四舍五入到 0.1 秒"改为"毫秒取整"（实现早在 PUSH-70 已是毫秒，注释漏改，本轮补上）。
- `apps/agent-cut/e2e/interaction.mjs`：
  - 第 11 项批量缩放期望公式：`Math.round(d * 0.5 * 10) / 10` → `Math.round(d * 0.5 * 1000) / 1000`；第 13 项微调步进期望公式同改；相关注释"四舍五入到 0.1 秒"→"毫秒取整"（顶部清单、11/13 项内联注释）。
  - 新增第 18 项回归用例"拖拽毫秒精度"（放最后）：重载示例时间线，第 1 个片段手柄右移 5px（≈ +0.104 秒），期望时长 3.104 秒、总时长 10.604 秒；旧行为会是 3.1 秒 / 10.6 秒，正好钉死改动。
- `CHANGELOG.md`：新增条目，并把 PUSH-71 条目末尾"是否改毫秒取整待定"收尾为本轮已改。

## 不在本轮做的

- 后端未动：Rust 侧无改动（后端 Tick 精度 0.1 微秒，前端毫秒取整仍在后端精度内）。
- 拖拽手感变化是预期内的：不再吸附到 0.1 秒网格，自由拖拽按毫秒落位；微调步进下拉框（0.1 / 0.5 / 1 秒）不变，步进本身仍是 0.1 秒一档，只是结果不再抹到 0.1 网格。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core **75/75**、MCP **22 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- `npm run build` 通过；`npm run test:timeline` **20/20**。
- `npm run test:e2e` **21/21**：新第 18 项首跑即过——总时长 10.5 秒 → 10.604 秒，表格时长输入框 = 3.104；其余 20 项全部通过（含批量缩放、微调步进、撤销/重做里的拖拽用例）。
- 环境：Tauri 开发库未丢（`~/.tauri-libs/` 22 个链接完好）；cargo 在 `~/.cargo/bin/`（不在默认 PATH）。

## 下一步

- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69，PUSH-70/71/72 的小节待补）。
- 下一阶段：P1-2 已全部完成，按 Concat 计划 P1 排下一阶段——P1-3（待查 Concat 计划原文）或先补文档缺口。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
