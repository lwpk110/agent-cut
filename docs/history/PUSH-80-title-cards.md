# PUSH-80 — 标题轨标题卡（P1-3 收尾第三件·渲染层）

- 时间：2026-11-30 14:26 轮
- 提交：功能提交 7ae81664 + 清单同步提交（待填）
- 发版：v0.1.0-dev 重打到清单同步提交（待填）；Release / CI run（待填，本轮结束时在跑则下轮核查结论）。
- 目标：Concat 计划 P1-3（多轨道时间线）收尾第三件——标题轨片段
  进入渲染。PUSH-79 留下的“标题轨语义（caption 做 drawtext 还是
  src 做全幅卡）待设计时定”在本轮定下来：两者都要。

## 设计决定

- 标题轨片段的 `src`（图片/视频）做全幅卡片：全幅 scale/crop 后
  `overlay=x=0:y=0` 不透明盖在画面上，不是画中画。
- `caption` 做居中文字：走字幕同一条 ASS 路径烧录（新增 `Title`
  样式，Noto Sans CJK SC 96pt 居中、加粗），不用 drawtext——不用在
  规划层解析字体路径，字幕字体在 CI 已验证可用；卡在下、字在上
  （ASS 滤镜在卡片 overlay 之后）。
- 纯文字标题：`src` 可空，但须有非空 `caption`；空 src 且无 caption
  仍拒绝（主轨亦然）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`（`validate`）：
  - 标题轨片段空 `src` + 非空 `caption` 放行（纯文字标题卡）；
    空 src 且无 caption（或空白 caption）仍报 `EmptyClipSrc`；
    非标题轨空 src 仍拒绝。新增单测 1 项。
- `crates/agent-cut-core/src/render.rs`：
  - 新增 `title_windows(timeline)`（`pub(crate)`）：每条可见标题轨
    上各片段的 `(全局序号, 起, 止)`，同轨片段从 t=0 顺序排窗口；
    超总时长截断、起于总时长之后跳过、隐藏轨不贡献窗口。卡片
    overlay 与 caption 对白共用同一份窗口，时间永不脱节。
  - 新增 `needs_ass(timeline)`（`pub(crate)`）：有字幕，或可见标题轨
    上有在总时长内的非空 caption 时需写 ASS sidecar；`plan_ffmpeg`
    的滤镜条件与执行层的写文件条件共用它。
  - 输入循环：有 `src` 的标题卡进视频输入（图片 `-loop 1 -t`、
    视频直接 `-i`，与视频轨同规则）；纯文字标题不占输入；隐藏
    标题轨的卡片连输入都不进（与 muted 音频轨同规则——隐藏轨上
    缺失的卡片文件不得拖垮整次渲染）。
  - 卡片 overlay（在叠加视频轨之后、字幕滤镜之前）：每张卡全幅
    scale/crop（`format=yuva420p`）、`trim` 到实际显示长度、
    `overlay=x=0:y=0:enable='between(t,start,end)'`；按 `tracks[]`
    顺序叠，后轨盖先轨、盖在视频叠加层之上。
  - 字幕滤镜条件由“有字幕”改为 `needs_ass(timeline)`。
  - `build_ass`：新增 `Title` 样式（96pt、居中 Alignment 5、加粗），
    每个标题 caption 一条 `Title` 对白（窗口起止、换行转 `\N`）。
  - 模块文档同步：标题轨已渲染（全幅卡 + 居中文字、隐藏跳过、
    超总时长截断）；标题轨内转场不做 xfade 链（见已知限制）。
  - 规划单测 5 项（见验证）。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 写 `.ass` 的条件由“有字幕”改为 `needs_ass(timeline)`，
    与规划层同一判定。
  - 真实渲染新增 1 项（见验证）。
- `apps/agent-cut/src/timeline.ts`（`validateLocally`）：与后端同规则——
  标题轨上空 src + 非空 caption 放行，其他情况空 src 仍拒绝。
  前端除校验规则外零改动。
- `apps/agent-cut/e2e/timeline-format.mjs`：node 断言 25 → 26（新增
  1 项：标题轨纯文字放行、无 caption 拒绝、主轨空 src 拒绝）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 标题轨内转场 xfade 链未做：两标题卡仍按顺序窗口硬切，转场
  不渲染（与 PUSH-78 的稠密数组注记同理，彻底放开需稀疏结构）。
- 同轨重叠放置自动换轨未做：需片段 start 字段或放置算法，设计时定。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 隐藏视频叠加轨的片段目前仍会进输入（PUSH-76 行为）：隐藏轨上
  缺失的叠加文件会在 ffmpeg 处失败；标题轨本轮已按 muted 音频轨
  规则修掉（隐藏卡片不进输入），叠加轨对齐是后续步骤。
- 标题卡片 src 是视频时只取其画面（`[inp:v]`），视频自身的音频
  不进混音（与主轨/叠加轨一致：视频片段自身音频一律不进渲染）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **116/116**（109 旧 + 7 新增：
  timeline 校验 1 项——标题轨空 src 有 caption 通过、无 caption /
  空白 caption / 主轨空 src 拒绝；规划 5 项——纯文字标题走 ASS 且
  无输入无 overlay、卡片全幅 overlay 且无 caption 时无 ASS 滤镜、
  卡片 + caption 复合、隐藏标题轨跳过（卡片不进输入、无 overlay、
  无 ASS）、超总时长卡片截断到 trim=0:2 且起于 5 秒的 caption 跳过；
  真实渲染 1 项——主轨红 2 秒 + 标题轨“第一章”纯文字 1 秒 +
  蓝卡“第二章”1 秒，输出 1080×1920 时长 ≈2.0 且 `.ass` 已写出）。
  中途 1 项失败后修掉：隐藏标题轨的卡片最初仍进输入，测试断言
  抓到后按 muted 音频轨规则改为不进输入（见上）。
- `cargo test --workspace` 全过——core **116/116**、MCP **24 单元 + 1 stdio**、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **26/26**；
  `npm run test:e2e` **29/29**。
- 环境：本轮 Tauri 开发库未丢（`~/.tauri-libs/` 链接完整，无需跑
  `scripts/restore-tauri-libs.sh`）；`cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-81：P1-3 收尾下一件——同轨重叠自动换轨（需 start 字段或放置
  算法，设计时定），或标题轨内转场 xfade 链（与叠加轨同规则成链），
  二选一；或先做文档收尾（docs/TIMELINE.md、MCP 参考、STATUS.md
  分节、ARCHITECTURE.md 刷新）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
