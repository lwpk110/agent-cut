# PUSH-68 — 整数 Tick 时间进 core（P1-2 第一步：Tick 类型）

- 时间：2026-11-30 02:26 轮
- 提交：（功能）+ （清单同步进 docs/history/）
- 发版：已重打 v0.1.0-dev 到（tag 已验证 → ）；新 Release run + CI run 在本轮检查时 in_progress（刚触发）。
- 目标：Concat 计划 P1-2 第一步——先把整数时间类型立起来，不动任何现有行为。P1-1 已收尾（core History 成为唯一撤销栈，命令 22 种）；P1-2 要根治 f64 时间类 bug（P0-1 的 `toFixed(1)` 与四舍五入 0.1 秒都只是治标）。本轮只落地 `Tick` 类型与换算、加减、缩放、精确十进制显示与测试，`Clip` / `Transition` / `Subtitle` 字段改 `Tick`（读写时 `float_roundtrip`、timeline.json 对外仍用十进制秒）是下一步，不在本轮做。

## 本轮先核查的远程状态

- PUSH-67 的 Release run 46292561184（head d4d54884）已完成，结论 **success**；CI run 46292503389 同样 success。发版链闭合，P1-1 的前端 History 接管已随 dev 发版出去了。
- 日志 zip 仍拿不到：两条审批（2026-11-29 18:29 / 21:27 CST 发起，`*.blob.core.windows.net`）仍未批准，需用户在审批卡上点“始终允许”才放行。本轮不再重复尝试下载。

## 改了什么

- `crates/agent-cut-core/src/tick.rs`（新增）：`Tick(pub i64)`，每秒 10_000_000 tick（0.1 微秒精度，i64 可覆盖约 ±29,247 年；任何带 ≤7 位小数的十进制秒都精确可表）：
  - `from_seconds` / `try_from_seconds`（四舍五入到最近 tick；NaN / 无穷 / 超范围返回 `None`，`from_seconds` 在此等输入上 panic 并明说原因）；
  - `to_seconds`（回 `f64`，十进制秒往返无损）；
  - `scale(factor)`（批量缩放按 tick 四舍五入，不再攒浮点误差）；
  - `Add` / `Sub` / `AddAssign` / `SubAssign`、`saturating_add` / `saturating_sub`、`is_zero` / `is_positive`、`ZERO` / `SECOND` 常量；
  - `Display` 用纯整数算出精确十进制（`0.8s` / `10.5s` / `0s` / `-1.5s`），不经过 float 格式化，永远打不出 `0.800000011920929`；
  - serde 按整数 tick 序列化（供将来内部使用；timeline.json 对外仍用十进制秒，见下一步）。
  - 全部原创实现，只借鉴“整数时间”这个思路（Concat 计划 P1-2 明确要求不逐行翻译 Concat 实现）。
- `crates/agent-cut-core/src/lib.rs`：`pub mod tick;` + `pub use tick::{Tick, TICKS_PER_SECOND};`。

## 验证

- `cargo fmt -p agent-cut-core -- --check` 通过（初版测试里 `[Tick; 8].iter().sum()` 产出 `&Tick` 编译不过，改 `into_iter()` 后通过）。
- `cargo test -p agent-cut-core` 全过——core 58 → **68**（新增 10 项：10.5 秒往返精确、常用十进制精确、8 个 0.1 相加等于 0.8 而 f64 求和不是 0.8、1.6 缩放一半等于 0.8 且显示 `0.8s`、缩放向最近 tick 舍入、显示去尾零、非有限值拒绝、`from_seconds` 在 NaN 上 panic、加减与饱和、serde 整数往返）。其中一则断言把旧 bug 钉死：`format!("{}", 0.8f32 as f64)` 确为 `"0.800000011920929"`。
- `cargo test --workspace` 全过——core 68/68、MCP 22 单元 + 1 stdio、Tauri 19/19；`cargo clippy --workspace --all-targets` 干净。
- 前端未改动：`npm run build` 通过；node 断言 12/12；`npm run test:e2e` 20/20。
- 环境：本轮 Tauri 开发库未丢失（`~/.tauri-libs/` 22 个链接仍在），无需恢复脚本；cargo 在 `~/.cargo/bin/`（不在默认 PATH）。

## 下一步

- P1-2 第二步：把 `Clip.duration` / `Transition.duration` / `Subtitle.start` / `Subtitle.end` 改成 `Tick`，timeline.json 读写时做 `float_roundtrip`（对外仍是十进制秒，版本号仍为 1，旧文件照常加载）；`Command` 的时长参数与 `render.rs` 的规划输出同步走 Tick；批量缩放与字幕平移的四舍五入 0.1 秒逻辑可随之简化为 tick 舍入。注意：`total_duration`、转场重叠与字幕越界校验都要在 tick 域内重算，不能留 f64 比较。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
