# PUSH-73 — 多轨道时间线 core 模型（P1-3 第一步）

- 时间：2026-11-30 07:26 轮
- 提交：功能提交 1932b011 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-72 的 Release run 46318538817 本轮已核查，结论 **success**（head 339d1df6，tag 指向同提交，发版 15 个资产齐全，含 APK 与 latest.json），发版链闭合。
- 目标：Concat 计划 P1-3（多轨道时间线）第一步——只做 core 模型：`tracks[]` + 片段归属轨道 + 校验 + 主轨总时长；前端按轨渲染、拖拽跨轨、render overlay 是后续步骤。P1-2 已全部完成（PUSH-72 收尾），按计划 P1 排下一阶段就是 P1-3。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - 新增 `TrackKind`（`video` / `audio` / `title`，未知类型解析即报错）与 `Track`（`id` / `kind` 默认 video / `name` / `visible` 默认 true / `muted` 默认 false）；`Track::main()` 为默认主轨（id `"v1"`、名 `"V1"`）；`DEFAULT_TRACK_ID = "v1"`。
  - `Timeline` 新增 `tracks: Vec<Track>`（`#[serde(default = "default_tracks")]`，缺失时得一条默认视频轨）；`Clip` 新增 `track: String`（默认 `"v1"`）。
  - 校验新增 5 种错误：`EmptyTracks`（轨道为空）、`EmptyTrackId`（轨道 id 为空）、`DuplicateTrackId`（轨道 id 重复）、`UnknownClipTrack`（片段轨道不存在）、`CrossTrackTransition`（转场连接不同轨的片段）；校验顺序：fps → 轨道 → 片段（含轨道存在）→ 转场（跨轨先于时长检查）→ BGM → 字幕。
  - `total_duration()` 改为主轨语义：主轨片段时长和 − 连接两主轨片段的转场重叠（仍按 1 秒钳制）；叠加轨片段不拉长输出。单轨文件结果与旧公式完全一致。
  - 新增 `main_track_id()`（首条视频轨，否则首条轨；无轨时 fallback `"v1"`）与 `clips_on_track(id)`（按轨取 `(index, clip)`）。
  - 文档注释同步：Timeline 结构注释写明多轨迁移规则与"转场跨轨到不了渲染层"（`plan_ffmpeg` 开头调 `validate()`）。
- `crates/agent-cut-core/src/lib.rs`：导出 `Track`、`TrackKind`。
- `crates/agent-cut-core/src/command.rs`：`AddClip` 新片段落主轨（`timeline.main_track_id()`）；复制/分割沿用原片段轨道（clone，未动）。测试 `base_timeline` 补 `tracks` 与 `track` 字段。
- `crates/agent-cut-core/src/render.rs` / `render_exec.rs`：测试样例字面量补 `tracks` 与 `track` 字段（渲染规划本身未动）。

## 不在本轮做的

- 前端未动：`main.ts` 按整 JSON 往返，`tracks` 字段随加载/保存保留，无需改代码；按轨渲染、轨道区 UI、拖拽跨轨是下一步。
- 渲染规划未动：overlay 的 ffmpeg 叠加（`overlay` 滤镜）是下一步；本轮只保证跨轨转场被校验拦住，不会静默按顺序渲染。
- 放置规则未动：同轨不重叠、放不下自动上移空闲轨是前端/命令层面的后续步骤；core 本轮只校验"轨道存在"，不校验同轨重叠（当前模型片段无 start 字段，顺序即位置）。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core **82/82**（75 + 7 新增）、MCP **22 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- 新增 7 项 core 单测：旧文件默认迁移（无 tracks → 一条 v1 视频轨、片段全落 v1、总时长 5.5 不变）、双轨加载且总时长只计主轨（v1 3+3−0.5=5.5，v2 2 秒叠加不拉长，往返保留）、无 track 字段的片段落主轨（且主轨取首条视频轨而非首条轨）、未知轨道/重复 id/空轨道/非法类型拒绝、跨轨转场拒绝、三种轨道类型解析与序列化。
- `npm run build` 通过；`npm run test:timeline` **20/20**；`npm run test:e2e` **21/21**（前端未改，全过即回归通过）。
- 环境：Tauri 开发库链接仍在（`~/.tauri-libs/` 22 个链接完好）；本轮 `cargo test --workspace` 首次直接跑时链接失败（`-lgdk-3` 找不到），原因是没带 `LIBRARY_PATH`/`LD_LIBRARY_PATH`，按 `scripts/restore-tauri-libs.sh` 的用法导出后即通过——不是库丢了。

## 下一步

- P1-3 第二步：前端按轨渲染 + 轨道区 UI（视频轨/音频轨/标题轨分区显示，片段按 `track` 落轨），或先做命令层"移动片段到指定轨"（`MoveClipToTrack`）——二选一，下轮定。
- P1-3 第三步：render.rs 按轨分层产 ffmpeg 滤镜（overlay 叠加）+ e2e 两轨叠加断言；同轨重叠放置自动换轨（需片段 start 字段或放置算法，设计时定）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69，PUSH-70/71/72/73 的小节待补）。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
