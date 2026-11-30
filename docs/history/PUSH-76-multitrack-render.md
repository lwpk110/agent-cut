# PUSH-76 — 多轨道渲染分层（P1-3 第四步·overlay 叠加 + concat 硬切）

- 时间：2026-11-30 10:26 轮
- 提交：功能提交 bfcfbdb8 + 清单同步提交（待填）
- 发版：v0.1.0-dev 重打到新提交（待核查）
- 目标：Concat 计划 P1-3（多轨道时间线）第四步——`render.rs` 按轨分层产 ffmpeg 滤镜：主轨做底图、叠加视频轨画中画 overlay；顺带修掉“转场数少于片段数时多余片段被静默丢掉”的潜 bug。

## 改了什么

- `crates/agent-cut-core/src/render.rs`（`plan_ffmpeg` 重写分层）：
  - 输入：只有视频轨片段进 `-i`（图片仍 `-loop 1 -t dur`）；逐片段记 `input_index`（全局序号不再等于输入序号，音频/标题轨片段跳过后 BGM 序号按视频输入数算）。音频轨与标题轨本轮不渲染——解析、校验、保留都在，只是不进输入与滤镜（混音与标题卡是后续步骤），代码注释写明。
  - 主轨底图：每片段全幅 scale/crop（与原来同链）；相邻两主轨片段全局相邻且有转场时 xfade（时长仍 clamp 1 秒），否则 `concat=n=2:v=1:a=0` 硬切——主轨片段之间夹着叠加轨片段时全局上不相邻、转场接不上，concat 让后一片留在输出里；以前转场数组短于片段数时多余片段直接从输出消失，现在不再丢。
  - 整体淡入淡出不变（0.5 秒，`[vout]`），字幕仍烧在合成后画面上，BGM 混音不变。
  - 叠加视频轨：按 `tracks[]` 顺序逐层 overlay（后轨盖先轨）；每片段一条画中画链 `scale={w/2}:-2,setsar=1,fps,format=yuva420p,trim,setpts`（半宽、保留透明通道），再 `overlay=x='W-w-20':y='H-h-20':enable='between(t,start,end)'`（右下角 20px 边距，本轨内片段从 t=0 顺序排）；隐藏轨跳过；超出总时长的片段截断到总时长、起于总时长之后（含）的片段跳过。
  - 主轨无片段时规划报 `EmptyClips`（没有底图可画）。
- `crates/agent-cut-core/src/render_exec.rs`：新增两项真实 ffmpeg 渲染测试（`make_color_png` helper 用 lavfi color 现做源图）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 音频轨混音未做：音频轨片段不进渲染（以前会让 ffmpeg 在 `[i:v]` 上报错，现在是静默跳过、校验与保存不受影响）。
- 标题轨标题卡未做：标题轨片段同样跳过；标题轨语义（caption 做 drawtext 还是 src 做全幅卡）待设计时定。
- 叠加轨内的转场未做：两叠加片段之间的转场仍是硬切（`validate` 允许它存在，规划暂不消费它，后续步骤再接 xfade）。
- 放置规则未动：同轨重叠、放不下自动上移空闲轨仍是后续步骤（需片段 start 字段或放置算法）。
- 新增轨道的 UI 入口未做：下一轮（PUSH-77）做“新增轨道”按钮 + 轨道改名/删除。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **94/94**（84 旧 + 8 规划单测新增 + 2 真实渲染测试新增）：
  - 规划单测 8 项：双轨规划含 overlay（PiP `scale=540:-2`、右下角、`enable='between(t,0.000,2.000)'`、总时长仍 5.5、淡出仍 5.0、最终 map `[ol2]`、无 concat）；叠加轨内两片段顺序窗口 0–1 / 1–3；单轨规划与旧版一致（无 overlay、无 concat、map `[vsub]`）；三主轨片段只给一个转场时 xfade 一次 + concat 一次、第三片段在输出里、总时长 8.5、淡出 8.0；隐藏叠加轨跳过（map 回 `[vout]`）；叠加片段超总时长截断（0–4）且起于总时长后的片段跳过（只剩一个 overlay）；v2/v3 两层按轨顺序叠加（`[ol2][ov3]overlay=`、map `[ol3]`）；主轨无片段报 EmptyClips。
  - 真实渲染 2 项：主轨红 2 秒 + 叠加轨蓝 1 秒，ffmpeg 退出 0、输出 1080×1920、时长 ≈2.0（主轨长度）；三主轨片段 0.5 秒 + 一个 0.2 秒转场，concat 路径真实跑通、时长 ≈1.3。
- `cargo test --workspace` 全过——core **94/94**、MCP **23 单元 + 1 stdio**、Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **24/24**；`npm run test:e2e` **25/25**（前端本轮零改动，回归通过）。
- 环境：本轮开局 `cargo test --workspace` 链接失败——重启后 Tauri 开发库又丢了（第 10 次），跑 `scripts/restore-tauri-libs.sh` 恢复后通过；`cargo` 仍需 `source ~/.cargo/env`。
- 浏览器预览调不到 Tauri 的 `plan_render`，所以“e2e 两轨叠加断言”落在 Rust 层（规划单测 + 真实渲染），未在 `interaction.mjs` 里加用例。

## 下一步

- PUSH-77：界面新增轨道入口（“新增轨道”按钮 + 轨道改名/删除；是否要 core 命令 `add_track` / `rename_track` / `remove_track`，做时定——PUSH-74 的 `move_clip_to_track` 是先例）。
- P1-3 收尾：叠加轨内转场 xfade、同轨重叠放置自动换轨（需片段 start 字段或放置算法，设计时定）、音频轨混音、标题轨标题卡。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69）。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
