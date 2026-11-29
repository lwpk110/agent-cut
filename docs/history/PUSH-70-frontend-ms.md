# PUSH-70 — 前端时间改整数毫秒（P1-2 第三步）

- 时间：2026-11-30 04:26 轮
- 提交：功能提交 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-69 的 Release run 46303241203 与 CI run 46303210380 本轮核查均已 **success**，dev release 资产 15 个齐全（7 安装包 + 6 .sig + latest.json + arm64-debug APK），发版链闭合。
- 目标：Concat 计划 P1-2 第三步——前端 `timeline.ts` 的时间算术从 f64 秒 + `toFixed(1)` 改成整数毫秒，与后端 Tick 整数时间对齐（量级不同：前端毫秒、后端 0.1 微秒；JSON 契约仍是十进制秒，接口不变）。

## 改了什么

- `apps/agent-cut/src/timeline.ts`：
  - 新增 `secsToMs` / `msToSecs`（只在边界换算）与 `formatSecsNum`（最多 3 位小数、去尾零）、`formatSecsShort`（shot_list 用，"0.75s"）。
  - `totalDuration` 在整数毫秒域内求和：0.1+0.2+0.3−0.1−0.1 = 精确 0.4；0.75+0.75−0.5 = 精确 1。
  - `shiftSubtitles` / `scaleSubtitles` 在毫秒域内加减乘、最近毫秒舍入：0.05+0.1 = 0.15（不再抹成 0.2），0.75×0.5 = 0.375（不再抹成 0.4）；越界判定也在毫秒域内做，报错文案用新格式。
  - `defaultClipDuration` 对 probe 时长按毫秒取整（0.7512 → 0.751，不再抹成 0.8）。
  - `formatSecs` 去尾零显示：0.75 → "0.75 秒"，3 → "3 秒"，null → "—"；`validateLocally` 的报错文案与 shot_list 同步改用新格式（0.75 不再说成 0.8）。
  - 算术层不再有 `toFixed`（只剩 `formatSecsNum` 里格式化用的 `toFixed(3)`）。
- `apps/agent-cut/e2e/timeline-format.mjs`：node 断言 12 → 20，新增 8 项（总时长毫秒求和精确、0.75 精度保留、平移 0.15、缩放 0.375、formatSecs 去尾零、probe 毫秒取整、报错文案 0.75、shot_list 0.75s）。
- `apps/agent-cut/e2e/interaction.mjs`：总时长期望值改用应用自己的 `formatSecs` 计算（不再手写 `toFixed(1)`），"8.0 秒" 改 "8 秒"（3 处等待 + 注释）；批量缩放字幕拒绝用例的注释按模型值修正（5.25 × 0.5 → 2.625 > 2.5 秒，仍拒绝；字幕输入框仍显示 toFixed(1) 的 5.3，断言不变）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- `main.ts` 的输入框 / 轨道标记 / 轨道拖拽文案仍用 `toFixed(1)` 显示（0.75 秒的片段在输入框里仍显示 0.8，模型值是 0.75 不丢）——这是 P1-2 前端收尾的最后一项，见下一步。
- 后端未动：Rust 侧无改动。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core **75/75**、MCP **22 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- `npm run build` 通过；`npm run test:timeline` **20/20**（新断言第 20 条初版夹具本身不合法——转场 0.1 不小于相邻片段 0.1，修正夹具后通过）。
- `npm run test:e2e` **20/20**：初跑在转场编辑一步超时——e2e 自身用 `toFixed(1)` 拼期望总时长（"8.0 秒"），与新 `formatSecs`（"8 秒"）对不上；把 e2e 的期望值改成调 `formatSecs` 后全过。这是测试跟随实现改格式，不是实现回归。
- 环境：Tauri 开发库未丢（`~/.tauri-libs/` 22 个链接完好）；cargo 在 `~/.cargo/bin/`。

## 下一步

- P1-2 前端收尾：`main.ts` 的时长输入框 / 轨道标记 / 预览文案改用 `formatSecsNum` / `formatSecsShort` 显示（输入框步进 0.1 也要相应放宽到 0.001，否则 0.75 秒输不进去）；e2e 第 15 项的"最多 1 位小数"检查随之改为"最多 3 位小数"。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
