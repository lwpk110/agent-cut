# PUSH-71 — 前端时长显示收尾（P1-2 第四步）

- 时间：2026-11-30 05:26 轮
- 提交：功能提交 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-70 的 Release run 46307756817 与 CI run 46307687957 本轮待核查。
- 目标：Concat 计划 P1-2 前端收尾——`main.ts` 里最后一批 `toFixed(1)` 显示全部改用 `formatSecsNum` / `formatSecsShort`，输入框步进 0.1 放宽到 0.001，0.75 秒能直接输进去。P1-2 四步至此完成（Tick 类型 → Tick 进字段 → 前端整数毫秒 → 前端显示收尾）。

## 改了什么

- `apps/agent-cut/src/main.ts`：
  - 导入 `formatSecsNum` / `formatSecsShort`；全文件不再有 `toFixed`。
  - 显示：转场摘要（`1. cross-fade 1s`）、转场/片段/字幕输入框值、轨道片段时长与转场标记、拖拽中文案、波形标签（probe 时长也用 `formatSecsNum`）、预览文案（`formatSecs`）、两处「加到时间线」提示——全部去尾零、最多 3 位小数；1 秒显示 "1" 不再是 "1.0"，0.75 秒不再显示成 0.8。
  - 输入框步进：片段/转场/字幕起止、批量设置、字幕平移输入框的 `step="0.1"` → `step="0.001"`；倍数输入框步进仍是 0.1（倍数不是秒）。输入处理本身不做舍入（`Number(input.value)` 直接进模型），改前已确认无抹平。
  - 头部注释同步：第 11 项步进 0.1 → 0.001；第 14 项"缩放后四舍五入到 0.1 秒"澄清为"片段四舍五入到 0.1 秒、字幕毫秒取整"；第 17 项字幕平移"四舍五入到 0.1 秒"改为"毫秒取整"（PUSH-70 改了实现、注释漏了，本轮补上）；第 14 项末尾"统一用 toFixed(1) 格式化"改为"统一用 formatSecsNum / formatSecsShort 格式化（最多 3 位小数、去尾零）"。
- `apps/agent-cut/e2e/interaction.mjs`：
  - 第 1 项拖拽：输入框期望 "4.0" → "4"；第 9 项批量设置：每行期望 "4.0" → "4"；第 14 项字幕平移：等待值 "0.0"/"1.0" → "0"/"1"；第 11 项转场编辑：摘要期望 "1. cross-fade 1.0s" → "1. cross-fade 1s"、轨道标记 "1.0s" → "1s"。
  - 第 15 项（批量缩放同步缩放字幕）：格式检查从"最多 1 位小数"改为"最多 3 位小数"（正则 `\d+\.\d{2,}` → `\d+\.\d{4,}`）；字幕结束期望值按模型值修正：5.3 → 5.25（10.5 × 0.5 的真实值，旧显示抹成了 5.3）；注释同步。
- `apps/agent-cut/e2e/timeline-format.mjs`：第 17 项断言补两条——`formatSecsNum(5.25) === "5.25"`、`formatSecsShort(1) === "1s"`（正是 e2e 现在期望的值）；import 补 `formatSecsNum`（初版漏了，首跑报 ReferenceError，补后通过）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 拖拽（`Math.round(raw * 10) / 10`）、微调（`Math.round((d + delta) * 10) / 10`）、批量缩放片段（`Math.round(d * factor * 10) / 10`）仍按 0.1 秒取整——是有意的吸附行为；拖一个 0.75 秒的片段会吸附到 0.1 网格，精度在拖拽/微调/缩放时仍会丢。是否把这三处也改成毫秒取整是待定项，见下一步。
- 后端未动：Rust 侧无改动。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core **75/75**、MCP **22 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- `npm run build` 通过；`npm run test:timeline` **20/20**（新断言初版 import 漏了 `formatSecsNum`，首跑 ReferenceError，补 import 后通过）。
- `npm run test:e2e` **20/20**：第 15 项字幕结束现为 5.25、超 3 位小数显示为空；第 1 项输入框现为 4；转场摘要现为 "1. cross-fade 1s"。
- 环境：Tauri 开发库未丢（`~/.tauri-libs/` 22 个链接完好）；cargo 在 `~/.cargo/bin/`。

## 下一步

- 待定（需用户或下轮决定）：拖拽 / 微调 / 批量缩放片段的 0.1 秒吸附是否改成毫秒取整——改了则 0.75 秒片段拖拽/微调不再丢精度，但拖拽手感会变（不再吸附到 0.1 网格）；不改则显示与模型在 0.1 网格上一致、拖拽仍丢精度。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
