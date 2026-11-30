# PUSH-82 — 片段自由落点 `start`（P1-3 收尾第五件·同轨重叠自动换轨第一步）

- 时间：2026-11-30 16:26 轮
- 提交：功能提交（待填）+ 清单同步提交（待填）
- 发版：v0.1.0-dev 重打（待填，tag 验证 + Release/CI 结论下轮核查）
- 目标：P1-3 收尾第五件——同轨重叠自动换轨的第一步：模型层先把
  “片段在轨上从哪开始”这件事说清楚。之前片段只有 `duration`、
  没有 `start`，同轨片段只能按全局顺序从 t=0 往后排，所谓“重叠”
  根本无从谈起。本轮定下设计、落模型 + 校验 + 渲染落点，自动换轨
  的 `place_clip` 命令与前端落点拖拽是后续步骤。

## 设计决定

- `Clip` 新增可选 `start: Option<Tick>`（timeline.json 里十进制秒，
  用已有的 `tick_seconds_opt` 适配器；缺失 = `None`，`None` 时不
  序列化，旧文件字节兼容）。`None` = 顺序放置：片段从本轨上一片段
  结束处开始（减去连入的转场重叠），即旧行为；`Some(t)` = 自由落点：
  片段在本轨 `t` 处播放，`t` 晚于上一片段结束时留出空隙。
- `Timeline::track_windows(track)` 是“片段在哪播放”的唯一定义：
  每轨按全局顺序排窗口，显式 `start` 就用它、否则用游标（上一片段
  内容结束 − 连入的转场重叠，clamp 1 秒）；窗口 end 是内容 end
  （`start + duration`，不减转场重叠，显示窗口由调用方自己减）。
- 四条校验规则（`validate`，转场循环之后跑，此时转场时长已知合法）：
  1. `start` 不能为负（`BadClipStart`）；
  2. 主轨不接受显式 `start`（`ExplicitStartOnMainTrack`）：主轨是底图，
     空隙需要空白段渲染（nullsrc/tpad），本轮不做，留待后续步骤；
  3. 同轨显式 `start` 不得与上一片段重叠（`ClipOverlapsOnTrack`），
     转场连接的重叠除外（那是 xfade 的有意重叠）；
  4. 转场连入的片段带显式 `start` 时，该 `start` 必须等于顺序位置
     （上一片段 end − 转场重叠，`TransitionWithExplicitStart`），
     否则渲染的 xfade 链会按顺序位置错位——早到、晚到都拒绝。
- `total_duration()` 不动：主轨保持顺序，仍是主轨片段和 − 转场重叠；
  叠加轨的空隙不拉长输出（单测覆盖：落点 100 秒，总时长仍是主轨 3 秒）。
- 渲染三处跟进（主轨不动）：标题窗口、叠加视频链、音频链的链首都取
  `clip.start.unwrap_or(track_time)`，游标改为 `start + span`；链内
  后续片段仍按顺序 + 转场重叠排（校验已保证带转场的显式 `start` 等于
  顺序位置，所以链内算术不变）。标题卡链直接读 `title_windows`，自动跟进。
- 复制 / 分割不再继承显式 `start`：复制件与切后第二段都顺序跟在原片
  段之后（`start = None`），否则 `validate` 会因重叠拒绝整条命令；
  切后第一段保留原 `start`。`AddClip` 新片段 `start` 为空；
  `MoveClipToTrack` 保留 `start`，目标轨重叠时同样被拒（文档已注明）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Clip` 新增 `start: Option<Tick>`（serde default + `tick_seconds_opt`
    + `skip_serializing_if = "Option::is_none"`）；模块文档补自由落点段落。
  - 新增错误 `BadClipStart` / `ExplicitStartOnMainTrack` /
    `ClipOverlapsOnTrack` / `TransitionWithExplicitStart`。
  - 新增 `Timeline::track_windows(track_id) -> Vec<(usize, Tick, Tick)>`。
  - `validate()` 新增显式 `start` 检查段（转场循环之后）。
  - 测试 9 项（见验证）；`base_timeline` 等 2 处字面量补 `start: None`。
- `crates/agent-cut-core/src/render.rs`：
  - `title_windows`：`start = clip.start.unwrap_or(track_time)`，
    游标 `track_time = start + duration - overlap`。
  - 叠加视频链与音频链：链首 `start = chain[0].start.unwrap_or(track_time)`，
    游标 `track_time = start + chain_span`；音频轨注释补显式 `start` 说明。
  - 测试 3 项（见验证）；29 处测试字面量补 `start: None`。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 真实渲染 1 项（见验证）；19 处测试字面量补 `start: None`。
- `crates/agent-cut-core/src/command.rs`：
  - `AddClip` 字面量补 `start: None`；`DuplicateClip` 复制件清 `start`；
    `SplitClip` 第二段清 `start`（第一段保留）；`MoveClipToTrack`
    文档补 `start` 随片段走、目标轨重叠时被拒。
  - 测试 2 项（见验证）；另 2 处测试字面量补 `start: None`。
- `CHANGELOG.md`：新增条目。
- 前端零改动（不发 `start` 的文件行为与旧版完全一致；`validateLocally`
  与 `timeline.ts` 的 `Clip` 类型尚未接 `start`，是 PUSH-85 的事）。

## 不在本轮做的

- `place_clip` 自动换轨命令未做：按落点找同种空轨、没有则建新轨
  （复用 PUSH-77 的 `v/a/t + 最小未用序号` 规则），是 PUSH-83。
  注意：该命令在主轨上只能放顺序位置（主轨拒显式 `start`），
  落点与主轨已有片段重叠时应直接跳过主轨、去叠加轨找空位。
- 主轨空隙渲染未做：主轨显式 `start` 本轮直接拒绝；要支持需在底图
  链前补空白段（nullsrc/tpad），是后续步骤。
- 前端落点拖拽未做：把片段拖到某轨某时间点（`start` 入场）是 PUSH-85；
  前端 `Clip` 类型与 `validateLocally` 同步接 `start` 也在那一步。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 隐藏视频叠加轨的片段目前仍会进输入（PUSH-76 行为）：隐藏轨上
  缺失的叠加文件会在 ffmpeg 处失败；标题轨已按 muted 音频轨
  规则修掉（隐藏卡片不进输入），叠加轨对齐是后续步骤。
- `track_windows` 只计算不拒绝：重叠窗口在无效时间线里也会算出来，
  拒绝是 `validate` 的事；渲染入口都先调 `validate()`，所以渲染层
  永远看不到重叠窗口。

## 验证

- `cargo fmt --all -- --check` 通过（先报两处长行，`cargo fmt` 修后干净）。
- `cargo test -p agent-cut-core` **136/136**（121 旧 + 15 新增：
  timeline 9 项——往返与缺失时省略、旧文件无 start、负值拒绝、
  主轨拒绝、空隙与贴合通过、重叠拒绝、转场连入须等于顺序位置、
  顺序与显式混合窗口、叠加空隙不改总时长；规划 3 项——标题窗口
  5..6、叠加 enable 窗口 1..3 与跟进片段 3..4、音频 adelay 1000 与
  跟进 2000；命令 2 项——复制与分割不继承 start；真实渲染 1 项——
  主轨红 2 秒 + 叠加蓝卡 1 秒落点 1 秒，输出 1080×1920 时长 ≈2.0）。
- `cargo test --workspace` 全过——core **136/136**、MCP **24 单元 + 1 stdio**、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **26/26**；
  `npm run test:e2e` **29/29**。
- 环境：本轮 Tauri 开发库未丢失（`~/.tauri-libs/` 链接在，
  `LIBRARY_PATH` / `LD_LIBRARY_PATH` 指向它后 `cargo test --workspace`
  首跑即过，未跑 `restore-tauri-libs.sh`）；`cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-83：`place_clip` 自动换轨命令（core 命令层）：给定片段 + 目标轨
  + 落点，用 `track_windows` 找第一条同种无重叠轨、都没有则新建一轨
  （PUSH-77 的 id 规则）；主轨只接受顺序位置，重叠时跳过主轨。
  MCP `edit_apply` 与 Tauri `apply_timeline_command` 直接可用
  （共用 `Command::from_json` 解析，无需额外接线）。
- PUSH-84 或 PUSH-85：主轨空隙渲染（底图空白段），或前端落点拖拽
  （拖到某轨某时间点写 `start`）+ 前端 `Clip` 类型与 `validateLocally` 接 `start`。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
