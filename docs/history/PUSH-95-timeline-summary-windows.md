# PUSH-95 — 紧凑摘要改用真实轨道窗口

- 时间：2026-12-01 05:26 轮
- 提交：7bdf7484（功能提交，API 核查已在远程 HEAD）
- 发版：v0.1.0-dev 重打到 6ec3e095（tag 已验证）；Release run
  46517731438 completed SUCCESS（2026-12-01 05:43 CST 核查，5 jobs
  全过，含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46517641818（7bdf7484）、46517684104（6ec3e095）均 completed SUCCESS。发版链已闭合。
- 目标：修掉 PUSH-87 以来记在 `docs/MCP.md` 与 STATUS.md
  里的已知限制——`timeline_summary`（`timeline_read` /
  `edit_apply` 返回的紧凑摘要）里每片的起止是按 `clips`
  顺序累进算的，不反映显式 `start`，也不反映片段所在的
  轨道。改走 `Timeline::track_windows` 的真实窗口，并给每
  片加 `track` 字段。

## 设计决定

- 摘要按轨道汇总窗口：对 `timeline.tracks` 里的每条轨调
  一次 `track_windows(track.id)`，按全局片段下标填一张
  `windows[i] = (start, end)` 表；单轨顺序时间线与旧算法
  数值完全相同（既有摘要测试原样通过）。
- 兜底：片段所指轨道不在 `timeline.tracks` 里时（非法时间
  线），该片回退到旧的累进算法（前一片 end − 转场重叠，
  重叠 clamp 到 1 秒）。调用方（`timeline_read_json` /
  `edit_apply_json`）都先校验，合法时间线永远走不到兜底；
  兜底只为让这个公开函数在未校验输入上也不 panic、不丢片。
- 摘要结构只加一个字段：每片新增 `"track": clip.track`
 （轨道 id，如 `"v1"`）；其余字段名、顺序、语义不变，
  Agent 侧旧解析代码不受影响。

## 改了什么

- `crates/agent-cut-mcp/src/lib.rs`：
  - `timeline_summary`：改走 `track_windows`（见设计决定）；
    文档注释同步（字段表加 `track`、说明真实窗口与兜底）。
  - 测试 1 项：`timeline_summary_uses_real_track_windows`
    （多轨 + 显式落点：主轨 a 0–3 秒、b 落点 5 秒留 2 秒空隙、
    叠加轨 c 1–3 秒、总时长 8 秒；非法轨道仍报错）。
- `docs/MCP.md`：`timeline_summary` 一节 `clips[]` 加 `track`、
  注明起止是 `track_windows` 的真实窗口；删掉已知限制段落。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-95（门禁、进度、已知限制
  去掉已修的摘要一条）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- `transitions` 稠密数组的轨边界限制：仍在已知限制里，不动。

## 已知限制（本轮发现，记下来不修）

- 摘要兜底只在非法时间线上触发，合法时间线永远用真实窗口；
  兜底本身的数值（累进算）对非法时间线没有意义，只保证不丢片。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **165/165**（零改动，重跑确认）。
- `cargo test -p agent-cut-mcp` **26 单元 + 1 stdio**（25 + 1 新增，
  一次通过）；`cargo clippy -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- Tauri 19/19、前端断言 42/42、e2e 40/40：零改动，沿用 PUSH-94。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- P1-3 收尾小项暂告一段落；下一轮可考虑 Concat 计划 P0 的后续
  或等用户决定自动换轨。
