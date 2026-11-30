# PUSH-78 — 叠加轨内转场 xfade（P1-3 收尾第一件·渲染层）

- 时间：2026-11-30 12:26 轮
- 提交：功能提交 cec276e0 + 清单同步提交（待填）
- 发版：v0.1.0-dev 重打到清单同步提交（tag 待验证）；Release run（待填）+ CI run（待填）在跑（本轮结束时 in_progress，下轮核查结论）。
- 目标：Concat 计划 P1-3（多轨道时间线）收尾第一件——同一叠加轨上
  被转场连接的两个片段不再硬切，改走 xfade；转场重叠缩短本轨，
  与主轨同一语义。PUSH-76 留下的“叠加轨内的转场仍是硬切”至此
  落地。

## 改了什么

- `crates/agent-cut-core/src/render.rs`（`plan_ffmpeg` 叠加轨一段重写）：
  - 每条叠加视频轨内，全局相邻且有转场的连续片段成链（chain），
    链长 1 就是旧的单片段路径（scale 后直接 overlay，trim=0:shown
    不变）；链长 ≥2 时各片段先 scale 到画中画尺寸（trim 各自全长），
    再按主轨同一规则 xfade 连接（时长 clamp 到 1 秒、`xfade_name()`、
    offset = 累计时长 − 转场时长），合流后再 `trim=0:shown` 截到实际
    显示长度，最后整条链只用一个 overlay（一个 enable 窗口）。
  - 链的 span = 各片段时长之和 − 各转场时长（clamp 后），track_time
    按 span 推进——转场后的片段提前开始，与主轨 `total_duration()`
    的重叠语义一致；无转场的时间线行为与旧版完全相同。
  - 链起于总时长之后照旧跳过；链超总时长时合流截断、窗口截到总时长。
  - 模块文档同步：叠加轨段说明补“同轨转场先 xfade 再一次 overlay”。
- `crates/agent-cut-core/src/render_exec.rs`：真实渲染新增 1 项。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 音频轨混音未做：音频轨片段不进渲染（解析、校验、保留都在）。
- 标题轨标题卡未做：标题轨语义（caption 做 drawtext 还是 src 做全幅卡）待设计时定。
- 同轨重叠放置自动换轨未做：需片段 start 字段或放置算法，设计时定。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 叠加轨转场的可达性受 `transitions` 稠密数组限制：转场 i 只有在
  片段 i 与 i+1 同轨时才合法，而数组下标必须连续——所以叠加轨转场
  只有在叠加片段排在全局顺序的轨边界之前时才能写进项目文件（例：
  片段顺序 [叠加1、叠加2、主轨1] 时 transitions[0] 合法；顺序
  [主轨1、主轨2、叠加1、叠加2] 时想写叠加转场下标 2，就必须同时有
  下标 1（主轨2→叠加1 跨轨，校验拒绝））。前端与命令层目前没有
  “新增转场”入口，转场只随项目文件进来；要彻底放开需把 transitions
  改成稀疏结构，是模型层改动，留待后续步骤定。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **101/101**（97 旧 + 4 新增：规划 3 项——
  叠加链一条 xfade + 单个 0..3.5 窗口 + 总时长仍 6 秒、链后片段起于
  3.5 而非 4.0、链超总时长时合流截断到 0..2；真实渲染 1 项——主轨红
  2 秒 + 叠加蓝 1 秒绿 1 秒 0.5 秒交叉淡化，输出 1080×1920 时长 ≈2.0）。
- `cargo test --workspace` 全过——core **101/101**、MCP **24 单元 + 1 stdio**、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **25/25**；
  `npm run test:e2e` **29/29**（前端零改动）。
- 环境：本轮开局 `cargo test --workspace` 链接失败——重启后 Tauri 开发库
  又丢了（第 12 次），跑 `scripts/restore-tauri-libs.sh` 恢复后通过；
  `cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-79：P1-3 收尾下一件——音频轨混音（音频轨片段进渲染混音，
  与 BGM 一起 amix；muted 轨跳过）或标题轨标题卡（二选一，设计时定）；
  同轨重叠自动换轨仍排在后面（需 start 字段或放置算法）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
