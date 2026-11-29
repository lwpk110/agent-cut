# PUSH-69 — 整数 Tick 时间进时间线字段（P1-2 第二步）

- 时间：2026-11-30 03:26 轮
- 提交：功能提交 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-68 的 Release run 46296385577 与 CI run 46296360640 / 46296245683 本轮核查均已 **success**，发版链闭合。
- 目标：Concat 计划 P1-2 第二步——把 `Clip.duration` / `Transition.duration` / `Subtitle.start` / `Subtitle.end` 从 `f64` 秒改成整数 `Tick`，timeline.json 对外仍是十进制秒（`float_roundtrip`），旧文件照常加载；`Command` 的时长参数与 `render.rs` 的规划输出同步走 Tick；`total_duration`、转场重叠与字幕越界校验全在 tick 域内重算，不留 f64 比较。

## 改了什么

- `crates/agent-cut-core/src/tick.rs`（新增能力）：
  - `tick_seconds` serde 适配器：字段读写为十进制秒 `f64`，内部是精确 `Tick`；非有限或超范围数值在解析时直接报错，不静默进值。
  - `tick_seconds_opt`：同上，用于 `Option<Tick>`（`SetSubtitle` 的局部 `start` / `end`）。
  - `Tick::half()`：精确对半（奇数 tick 向零截断，丢 0.1 微秒，分割用）。
  - `impl Sum<Tick>` 从测试模块移到正式代码（`total_duration` 求和用）。
  - 新增测试 3 项：`half` 截断、适配器往返与 `1e400` 拒绝、`Option` 适配器缺字段/显式 null。
- `crates/agent-cut-core/src/timeline.rs`：
  - 四个字段改 `Tick`（`#[serde(with = "tick_seconds")]`）；`TimelineError::BadClipDuration / BadTransition / BadSubtitle` 改带 `Tick`（报错信息用 `Tick` 的 `Display`，如 `0.8s`）。
  - `validate()` 全 tick 域：时长 `is_positive()`，转场须小于相邻两片段（`min` 在 `Tick` 上比），字幕 `start < end` 且 `0 <= start`、`end <= total_duration()`。
  - `total_duration()` 返回 `Tick`：片段和减转场重叠（每段 clamp 到 1 秒即 `Tick::SECOND`），`saturating_sub` + 下限 `ZERO`。
  - `shot_list()` 用 `Tick` 的 `Display`（`3s` 而非 `3.0s`）。
  - 新增测试 2 项：十进制秒往返精确（0.8/0.3/0.1、总时长 1.1 精确，写回含 `"duration":0.8` 且无 `0.800000011920929`）、`1e400` 时长解析即报错。
- `crates/agent-cut-core/src/command.rs`：
  - `Command` 的 `duration` / `start` / `end` / `seconds`（`ShiftSubtitles`）全部改 `Tick`，serde 仍是十进制秒——MCP 与 Tauri 的 JSON 契约一字不变。
  - `round1()` 删除：`ScaleClips` 改 `Tick::scale`（最近 tick 舍入，不再四舍五入到 0.1 秒）；`ShiftSubtitles` 改 tick 加法（`saturating_add`）；`SplitClip` 改 `Tick::half()`；各命令的报错信息用 `Tick` 显示（`3s`）。
  - 新增测试 2 项：`×1/3` 缩放精确到 1 秒、8 次 +0.1 平移精确到 0.8（f64 会漂到 0.7999999999999999）；`Command` JSON 仍写 `"duration":0.8` 且能解析回 `Tick`。
- `crates/agent-cut-core/src/render.rs`：
  - `plan_ffmpeg` 的时长算术全走 `Tick`（xfade 偏移、转场 clamp `Tick::SECOND`）；只在 ffmpeg 传参边界转回十进制秒（`-t`、`trim`、`xfade duration/offset`、淡入淡出、bgm `atrim`）。
  - `fmt_ass_time(Tick)` 改纯整数算（1 百分秒 = 100_000 tick），ASS 时间戳不再经过 float。
- `crates/agent-cut-core/src/render_exec.rs`：测试夹具改 `Tick`（`duration: 0.0` 的非法用例改 `Tick::ZERO`）。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `timeline_summary` 的起止算术走 `Tick`，输出仍是十进制秒；`validate_timeline_json` 与 `edit_apply_json` 的 `total_duration_secs` 改 `.to_seconds()`。
  - 测试修正 1 处旧断言：分割后 ×0.5 的片段时长是精确的 0.75s（旧的 0.1 秒四舍五入会写成 0.8s）——这正是 P1-2 要根治的旧行为，测试改期望值而非改实现。
- `apps/agent-cut/src-tauri/src/lib.rs`：`total_duration_secs` 改 `.to_seconds()`；`Tick` 导入移到测试模块（消除 lib 目标的未用导入警告）。

## 不在本轮做的

- 前端 `apps/agent-cut/src/timeline.ts` 未动：JSON 契约不变，前端继续用十进制秒数字，前端侧的 `toFixed(1)` 显示与 f64 求和仍在（只影响展示层校验文案，不影响后端权威值）。前端时间也改 Tick 是 P1-2 后续可选步骤，不在本轮。
- `Bgm.volume` 仍是 `f64`（0..1 的比例，不是时间）。
- `render_exec.rs` 的 `RenderResult.duration_secs` 仍是 `f64`（来自 ffprobe 实测值，不是时间线时间）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test --workspace` 全过——core **75/75**（68 → 75，新增 7 项）、MCP **22 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- 前端未改动：`npm run build` 通过；node 断言 12/12；`npm run test:e2e` 20/20。
- 环境：本轮 Tauri 开发库第 10 次丢失（链接器报找不到 `-lgtk-3` / `-lwebkit2gtk-4.1`），`scripts/restore-tauri-libs.sh` 恢复，`~/.tauri-libs/` 回到 22 个链接；cargo 在 `~/.cargo/bin/`（不在默认 PATH）。

## 下一步

- P1-2 收尾：前端时间线算术是否也改整数（毫秒整数或 tick 换算）——展示层仍有 f64 求和，`totalDuration()` 与校验文案的 `toFixed(1)` 仍是治标；是否做由下一步决定。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
