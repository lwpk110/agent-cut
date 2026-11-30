# PUSH-88 — STATUS.md 分节 + ARCHITECTURE.md 刷新（文档收尾第二部分）

- 时间：2026-11-30 22:26 轮
- 提交：dbac8c9d（内容提交）+ 清单同步提交 52296235 + 发版结论补充（本提交）
- 发版：v0.1.0-dev 重打到 52296235（tag 已验证）；Release run
  46440409786 completed SUCCESS（23:05 CST 核查，5 jobs 全过，
  含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46440234738（52296235）与
  46440110254（dbac8c9d）均 completed SUCCESS。发版链已闭合。
  135 个提交（分页重数 100+35）。
- 目标：文档收尾第二部分——STATUS.md 分节 + ARCHITECTURE.md 刷新，
  文档收尾至此全部完成（PUSH-87 的 TIMELINE.md / MCP.md + 本轮）。

## 写了什么

- `STATUS.md`：
  - 顶部新增“当前状态（截至 PUSH-88，2026-11-30 22:26 CST）”一节：
    133 个提交、P1-3 收尾 9 项全部落地、门禁数字、下一步 3 条、
    卡点 2 条、已知限制。
  - 旧的按轮验证记录全部归入新增的“历史验证记录（2026-11-28 起，
    按时间顺序）”一节，原文一字未改。
  - 文末“文档索引”更新：docs/history/ 到 PUSH-87（共 87 份），
    docs/ 列表补 TIMELINE / MCP。
- `docs/ARCHITECTURE.md`（全文重写，112 行 → 约 150 行）：
  - 前端改成无框架原生 HTML/CSS/TypeScript + Vite（不是 React）；
    分层图补 MCP 服务器与 `tick.rs` / `command.rs` / `render_exec.rs`。
  - 时间线模型一节按 `docs/TIMELINE.md` 重写：Tick、格式版本 1、
    `track_windows` 唯一窗口定义、总时长 = 最后一个主轨窗口结束、
    校验六条、主轨空隙黑段、六种转场、`Command` 27 种操作 + History。
  - Tauri 命令由“四个”更新为实际的 14 个（与 `lib.rs` 的
    `generate_handler!` 一一对应）；删掉已过时的“总时长 = 片段时长和
    − 转场重叠和”与“校验规则”旧表述。
  - 新增“发版与更新器”一节（dev 预发布、Android APK、更新器接通）
    与“测试”一节（Rust 门禁 + 前端 node 断言 36/36 + e2e 31/31）。
  - 其余章节（大模型 / 手机素材 / 音乐 / 逆向 / Skill / 不做清单）
    保留，手机素材与音乐两节补了已落地的现状（移动端选片接线、
    8 首示例曲目与 `resolve_bundled_music` 白名单）。
- `CHANGELOG.md`：新增 PUSH-88 条目；“已知未完成”里已过时的更新器
  段落修正——`TAURI_SIGNING_PRIVATE_KEY` Secret 已配、
  `includeUpdaterJson` 全为 `true`、发版产出 `latest.json` 与 `.sig`
  （PUSH-51 时已接通，旧文案仍写“未加 / 仍为 false”）。
- `docs/README.md`：历史段落范围 PUSH-01 至 PUSH-86 → PUSH-87，
  新增 PUSH-87 至 PUSH-88 文档收尾一行。

## 不在本轮做的

- 不改代码，不改测试数。
- 自动换轨是否跳过主轨：仍待用户定（PUSH-86 已记）。
- 拖拽幽灵占位块与空白段底色可选：留待后续功能轮。

## 验证

- 纯文档改动，代码零改动：本轮不读 `~/workspace/agent-cut` 克隆目录、
  不在其中运行 git；上述文件均在 `~/workspace/agent-cut-work/` staging 区。
- 文档引用的标识符逐项对代码核对过，全部存在且语义与文档一致：
  14 个 Tauri 命令名与 `apps/agent-cut/src-tauri/src/lib.rs` 的
  `generate_handler!` 列表一致；`Tick` / `TICKS_PER_SECOND` /
  `track_windows` / `total_duration` / `main_track_id` /
  `next_track_id` / `TransitionKind` 与
  `crates/agent-cut-core/src/timeline.rs` 一致；`command.rs` /
  `render_exec.rs` / `media.rs` 模块名与 `crates/agent-cut-core/src/`
  目录一致；前端 `main.ts` / `timeline.ts` / `style.css` 与
  `apps/agent-cut/src/` 一致，`package.json` 无 React 依赖；
  包名 `com.lwpk110.agent_cut` / compileSdk 37 / minSdk 24 与发版记录一致。
- 测试数不变（代码未动）：core 145/145、MCP 25 单元 + 1 stdio、
  Tauri 19/19、前端断言 36/36、e2e 31/31，以 PUSH-86 的验证为准，
  本轮未重跑全套门禁（无代码改动可跑）。

## 下一步

- 待用户定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）。
- PUSH-89 候选：拖拽幽灵占位块（拖动中跟随显示落点块）；或空白段底色可选。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
