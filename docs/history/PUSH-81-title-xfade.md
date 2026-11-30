# PUSH-81 — 标题轨内转场 xfade（P1-3 收尾第四件·渲染层）

- 时间：2026-11-30 15:26 轮
- 提交：功能提交 c678d163 + 清单同步提交（待填）
  （注：功能提交推了两次——第一次输出截断误以为失败又推一次，
  第二次 e0da6ce7 是 0 文件改动的空提交，与 PUSH-75 的空提交同类，
  无害；发版以清单同步提交为准）
- 发版：v0.1.0-dev 重打（待填，tag 验证 + Release/CI 结论下轮核查）
- 目标：Concat 计划 P1-3（多轨道时间线）收尾第四件——标题轨内转场
  xfade 链。PUSH-80 留下的“标题轨内转场 xfade 链未做”在本轮做掉，
  与 PUSH-78 的叠加轨成链同规则。

## 设计决定

- 同一标题轨上全局相邻且有转场的连续卡片先成链：链内各卡全幅
  scale/crop 后按主轨同一规则 xfade 连接（时长 clamp 到 1 秒），
  合流后截到实际显示长度、整条链只用一个 overlay（一个 enable
  窗口）；链的 span = 时长之和 − 转场重叠，链后片段提前开始。
- `title_windows` 同步改成重叠感知：窗口起点按转场重叠提前；成对
  片段的 caption 在下一张卡片起点处截断—— outgoing caption 在
  incoming 卡片开始淡入时离开，两条标题字幕永不同时出现。
- 纯文字标题无卡片、断开卡片链（其 caption 仍按重叠后的窗口显示）；
  链尾卡片若接纯文字标题，链在它开始时离开（enable 窗口取末卡
  窗口 end），画面回到裸底图，不让旧卡压着新标题的字幕。
- 稠密 `transitions` 数组的表达限制与叠加轨相同：标题轨转场只有
  在标题片段排在全局顺序的轨边界之前时才能写进项目文件。

## 改了什么

- `crates/agent-cut-core/src/render.rs`：
  - `title_windows`：按轨顺序排窗口时，下一片段若全局相邻且有
    转场，窗口起点提前一个转场重叠（clamp 1 秒）；该片段窗口 end
    截到下一片段起点。无转场的时间线窗口与旧行为完全一致。
  - `plan_ffmpeg` 标题卡一段重写：按 `title_windows` 的顺序成链
    （同轨、全局相邻、有转场、两端都有 src）；链内各卡全幅
    scale/crop（单卡 trim 到 shown，多卡 trim 到各自时长）、
    xfade 连接（`tx{prev}`）、多卡合流 trim 到 shown（`tt{first}`）、
    整链一个 overlay（`tl{first}`，enable 为链窗口）；纯文字标题
    成单卡链、无滤镜（不进 `input_index` 的 expect，避免 panic）。
  - 模块文档同步：标题轨转场已 xfade 成链；纯文字标题断链；稠密
    数组注记。
  - 规划单测 4 项（见验证）。
- `crates/agent-cut-core/src/render_exec.rs`：真实渲染新增 1 项
  （见验证）。
- `CHANGELOG.md`：新增条目。
- 前端零改动（转场表达与标题卡渲染都在 core；`validateLocally`
  无规则变化）。

## 不在本轮做的

- 同轨重叠放置自动换轨未做：需片段 start 字段或放置算法，设计时定。
- 稀疏转场结构未做：标题/叠加轨转场的表达限制仍在，彻底放开需
  稀疏结构。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 隐藏视频叠加轨的片段目前仍会进输入（PUSH-76 行为）：隐藏轨上
  缺失的叠加文件会在 ffmpeg 处失败；标题轨已按 muted 音频轨
  规则修掉（隐藏卡片不进输入），叠加轨对齐是后续步骤。
- 标题卡片 src 是视频时只取其画面（`[inp:v]`），视频自身的音频
  不进混音（与主轨/叠加轨一致：视频片段自身音频一律不进渲染）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **121/121**（116 旧 + 5 新增：
  规划 4 项——标题链一条 xfade（offset 1.5）+ 单个 0..3.5 窗口且
  caption 在 1.5 处分界、链后片段起于 3.5、纯文字标题断链（无
  xfade，两卡窗口 0..1.5 / 3..5，插曲字幕 1.5..3.0）、链超总时长
  合流截断（`[tx0]trim=0:2`，窗口 0..2）；真实渲染 1 项——主轨红
  2 秒 + 标题轨蓝卡“第一章”1 秒 + 绿卡“第二章”1 秒 0.5 秒交叉
  淡化，输出 1080×1920 时长 ≈2.0 且 `.ass` 已写出）。
  中途 2 项失败后修掉：测试本身的转场跨轨（纯文字标题测试需插
  入第四个片段）与全幅 scale 计数（主轨也用同种 scale，应为 3
  处）；另修 1 处实现 bug——纯文字标题成单卡链时不能进
  `input_index` 的 expect（改成无 src 的链直接跳过），以及链尾
  接纯文字标题时链窗口取末卡窗口 end（不是 start + span）。
- `cargo test --workspace` 全过——core **121/121**、MCP **24 单元 + 1 stdio**、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **26/26**；
  `npm run test:e2e` **29/29**。
- 环境：本轮 Tauri 开发库第 14 次丢失（`~/.tauri-libs/` 链接不在
  链接路径上，`cargo test --workspace` 在 Tauri crate 链接阶段报
  `unable to find library -lgdk-3`），按惯例跑
  `scripts/restore-tauri-libs.sh` 后用
  `LIBRARY_PATH="$HOME/.tauri-libs" LD_LIBRARY_PATH="$HOME/.tauri-libs"`
  重跑通过；`cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-82：P1-3 收尾下一件——同轨重叠自动换轨（需 start 字段或放置
  算法，设计时定），或先做文档收尾（docs/TIMELINE.md、MCP 参考、
  STATUS.md 分节、ARCHITECTURE.md 刷新）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
