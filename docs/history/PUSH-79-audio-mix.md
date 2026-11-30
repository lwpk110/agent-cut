# PUSH-79 — 音频轨混音（P1-3 收尾第二件·渲染层）

- 时间：2026-11-30 13:26 轮
- 提交：功能提交 be323aa0 + 清单同步提交（待填）
- 发版：v0.1.0-dev 待重打到清单同步提交（tag 待验证）；Release / CI run 待填（本轮结束时很可能 in_progress，下轮核查结论）。
- 目标：Concat 计划 P1-3（多轨道时间线）收尾第二件——音频轨片段
  进入渲染混音，与 BGM 一起 amix；muted 轨跳过。PUSH-78 留下的
  “音频轨片段不进渲染”至此落地。

## 改了什么

- `crates/agent-cut-core/src/render.rs`（`plan_ffmpeg` 音频一段）：
  - 输入顺序：视频片段输入在前（现有下标不动），然后音频轨片段
    输入（只加 `-i <src>`，不加 `-loop`/`-t`），最后 BGM；`bgm_idx`
    = 音频输入之后的下一个下标。
  - 每条音频轨（kind == Audio 且 !muted）内，全局相邻且有转场的
    连续片段成链（与叠加轨同一成链规则），链 span = 各片段时长
    之和 − 各转场时长（转场时长 clamp 到 1 秒，与视频 xfade 一致）；
    链起于总时长之后跳过，超总时长时合流截断到总时长。
  - 每个音频片段滤镜先 `aformat=sample_rates=48000:channel_layouts=stereo`
    归一化（让 amix / acrossfade 不因采样率/声道不一致而失败），再
    `atrim` + `asetpts`；单片段链 dur=shown，多片段链 dur=各片段
    自身时长。
  - 链长 ≥2 时按视频 xfade 同一规则 acrossfade 连接
    （`acrossfade=d={d}`，没有 offset 参数——acrossfade 恒在第一
    路输入的末尾淡入第二路，合流长度天然是时长之和 − 重叠），合流
    后 `atrim=0:{shown}` 截到实际显示长度。
  - 整条链只用一个 `adelay={ms}|{ms}` 延迟到链起点（ms 为整数毫秒）。
  - 混音：0 个音源 → `-an`；1 个 → 直接 `-map [标签]`（不走 amix）；
    ≥2 个 → `{标签列表}amix=inputs={n}:normalize=0[aout]` 再
    `-map [aout]`。BGM 链改名 `[abgm]`（加 `aformat`，淡入淡出与
    音量不变；现有单测只断言含 `volume=0.3`，仍通过）。
  - muted 轨的片段连输入都不进——argv 里不含该音频 src。
  - 模块文档同步：音频轨已渲染（轨内顺序播放、同轨转场 acrossfade、
    muted 跳过、与 BGM 一起 amix）；标题轨仍是“后续步骤”，视频片段
    自身的音频仍不进渲染。
- `crates/agent-cut-core/src/tick.rs`：新增 `Tick::to_millis()`
  （10_000 tick/毫秒，向零截断）+ 1 项小单测。
- `crates/agent-cut-core/src/render_exec.rs`：真实渲染新增 1 项，
  加 `make_tone_wav` 辅助函数（ffmpeg lavfi 生成 440Hz 正弦 wav）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 标题轨标题卡未做：标题轨语义（caption 做 drawtext 还是 src 做全幅卡）待设计时定。
- 同轨重叠放置自动换轨未做：需片段 start 字段或放置算法，设计时定。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 音频片段 src 必须含有音频流：图片或无音频流的文件放音频轨会
  在 ffmpeg 处失败（规划层不校验音频流是否存在）。
- 音频转场只支持 CrossFade 语义的 acrossfade：转场种类不影响音频
  交叉淡化（视频 xfade 仍按种类映射）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **109/109**（101 旧 + 8 新增：规划 6 项——
  音频 + BGM 一起 amix=inputs=2、无 BGM 时单个音源直接 -map、muted 轨
  跳过且 argv 里无该音频 src、同轨两音频片段顺序播放第二段延迟 1000ms、
  同轨音频转场 acrossfade=d=0.5 且只有一次 adelay、超总时长音频截断到
  atrim=0:2 且起于 5 秒的片段跳过；真实渲染 1 项——主轨红 2 秒 + 音频轨
  440Hz 正弦 2 秒，输出 1080×1920 时长 ≈2.0 且 has_audio 为真；
  `Tick::to_millis()` 1 项）。
- `cargo test --workspace` 全过——core **109/109**、MCP **24 单元 + 1 stdio**、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **25/25**；
  `npm run test:e2e` **29/29**（前端零改动）。
- 环境：本轮开局 `cargo test --workspace` 链接失败——重启后 Tauri 开发库
  又丢了（第 13 次），跑 `scripts/restore-tauri-libs.sh` 恢复后通过；
  `cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-80：P1-3 收尾下一件——标题轨标题卡（caption 做 drawtext 还是
  src 做全幅卡，设计时定）或同轨重叠自动换轨（需 start 字段或放置算法，
  设计时定）；二选一。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
