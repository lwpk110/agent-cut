# PUSH-92 — 标题轨纯文字卡背景底色（P1-3 收尾第十三件）

- 时间：2026-12-01 02:26 轮
- 提交：a5be3023 + fa0e4c20（内容提交，同内容推了两次——第一次
  调用输出被截断，误以为没推上又推了一次；两提交树相同，不改写
  历史）+ 清单同步提交 4af70957 + 发版结论补充（本提交）
- 发版：v0.1.0-dev 重打到 4af70957（tag 已验证）；Release run
  46489504300 completed SUCCESS（2026-12-01 03:14 CST 核查，5 jobs
  全过，含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46489407342（4af70957）、
  46489030170（fa0e4c20）、46488962375（a5be3023）均 completed
  SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十三件——补上 PUSH-91 遗留的
  “标题轨纯文字卡背景底色（与主轨 `gap_color` 同机制）”。
  时间线新增 `title_card_color` 字段（`#RRGGBB`，缺省无卡片）：
  设了颜色时纯文字标题带一张同色全幅底色卡，字幕仍烧在卡上。

## 设计决定

- 时间线级字段 `title_card_color: Option<String>`（与
  `gap_color` 同机制、不同语义）：缺省（`None`，含全部旧文件）
  时纯文字标题无卡、字幕直接烧在画面上（PUSH-80 行为不变）；
  设了颜色时纯文字标题得一张纯色全幅卡（ffmpeg `color` 源，
  与空白段同写法 `color=c=0xRRGGBB:size=WxH:duration=…:rate=fps`）。
- 纯文字卡仍是单张卡、不参与卡片链 xfade：卡片链的连接条件仍
  要求两边 `src` 都非空（`render.rs` 链增长条件不动），纯文字
  标题仍打断链、仍是链长为 1 的独立窗口；底色卡只在自己的窗口
  内叠加（`enable='between(t,start,end)'`），前后卡片不受影响。
- `#RRGGBB` 校验抽成通用 `is_valid_hex_color`，`is_valid_gap_color`
  保留为同名别名（既有调用处不动）；前端同理
  `isValidHexColor` / `isValidGapColor`。新命令
  `set_title_card_color` 与 `set_gap_color` 同形：`color` 传
  `null` 清除（纯文字标题回到无卡片），设相同值不产生提交。
- 前端与空白段底色同交互：信息区第二组颜色选择器 + hex 文本
  框 +「清除底色」按钮；合法值即时写 `timeline.titleCardColor`
  （统一小写）并同步选择器、触发重校验，非法值不写入、只标红，
  失焦 / 回车时恢复为当前值；「清除底色」清掉字段、两框回到
  `#000000`。`renderMeta` 同步三处控件（撤销 / 重载后状态一致）。
- 前端特性清单“二十五件”→“二十六件”（`main.ts` 文件头 + e2e
  文件头注释同步）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Timeline` 新增 `title_card_color: Option<String>`（serde
    default，旧文件缺失时 `None`）。
  - 新增 `is_valid_hex_color`（`#RRGGBB` 通用校验），
    `is_valid_gap_color` 改为同名别名。
  - `validate` 校验 `title_card_color`，新错误
    `InvalidTitleCardColor`。
  - 测试 2 项：`title_card_color_hex_is_validated`（4 好 8 坏）、
    `title_card_color_round_trips_through_json`（往返 + 旧文件
    `None` + 非法值拒绝）。
- `crates/agent-cut-core/src/render.rs`：
  - 标题链：纯文字标题 + `title_card_color` 已设时，发出
    `color` 源 + 全幅 overlay（`tc{gi}` / `tl{gi}` 标签，与卡片
    同命名规则）；未设时行为不变（`continue`，无卡）。
  - 模块文档两处说明底色卡（仍打断链、仍是单张卡）。
  - 测试 1 项：`text_only_title_gets_color_card`（规划级：色卡
    滤镜 + 0..1 秒窗口 + ASS 仍在 + 无颜色时无 `color=c=`）。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 测试 1 项：`renders_text_only_title_on_color_card`（真实渲
    染：蓝图 2 秒 + 纯文字标题 2 秒，`#ff0000` 时输出 2.0 秒，
    t=1 秒帧 signalstats 判红；同布局无颜色时判蓝）。
  - 新增 helper `frame_yuv_averages`：ffprobe + lavfi
    `signalstats` 读 `lavfi.signalstats.*` 帧标签。
- `crates/agent-cut-core/src/command.rs`：
  - 新命令 `SetTitleCardColor { color: Option<String> }`（name /
    apply / 拒绝文案与 `set_gap_color` 同形）。
  - 测试 2 项：解析（设值 / `null`）+ `set_title_card_color_applies_and_clears`
    （设值、清掉、非法拒绝且原样不变、同值不提交）。
- `apps/agent-cut/src/timeline.ts`：
  - 新增 `isValidHexColor`，`isValidGapColor` 改为别名；
    `Timeline` 新增 `titleCardColor?: string`；`KNOWN_TOP` /
    解析 / 序列化 / `validateLocally` 同步。
- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单加第 26 项；模板：空白段底色行后加
    「标题卡底色（纯文字卡）」行（选择器 `#title-card-color-input`、
    hex 文本框 `#title-card-color-hex-input`、`「清除底色」`
    `#title-card-color-clear-btn`）。
  - `renderMeta` 同步三处控件；新增选择器 / hex 文本框
    `input` / `change` / 清除按钮共 4 个监听器（与空白段底色
    同规则）。
- `apps/agent-cut/src/style.css`：hex 文本框样式规则扩展到
  `#title-card-color-hex-input`（同宽 88px 等宽字体）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 38 → 40（新增
  39：`title_card_color` 解析保留、序列化写回、缺失不写键、
  非法校验拒绝；40：`isValidHexColor` 3 好 6 坏）；文件头清单
  补第 39、40 项。
- `apps/agent-cut/e2e/interaction.mjs`：新增第 26 项断言（选色
  #1a2b3c 后校验通过；输合法 #ff8800 后选择器同步、校验通过；
  输 `red` 标红、选择器不变；失焦恢复为 #ff8800；点「清除底
  色」后两框回到 #000000）；文件头“二十五件事”→“二十六件”。
- `docs/TIMELINE.md`：校验第一条加 `title_card_color`；标题轨
  要点加底色卡说明（同色全幅卡、不参与 xfade、缺省无卡）。
- `docs/MCP.md`：操作表加 `set_title_card_color` 一行。
- `docs/ARCHITECTURE.md`：`Command` 操作计数 28 → 29（两处）。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节待本轮清单同步时更新。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 字幕轨底色：仍是可选小项，不在本轮做。

## 已知限制（本轮发现，记下来不修）

- 底色卡不参与卡片链 xfade：两张纯文字标题卡之间有转场时，
  仍是硬切（各卡在自己窗口内淡入淡出只走全局淡入淡出），与
  PUSH-81 的图片卡链 xfade 不对称；设计如此，已写进
  `docs/TIMELINE.md`。
- ffmpeg 8 的 `signalstats` 不再向日志打印数值：本轮改用
  ffprobe 读 `lavfi.signalstats.*` 帧标签；`select=eq(n,30)`
  里的逗号须转义为 `eq(n\,30)`，否则滤镜图会把 `30)` 当成滤
  镜名报错（本轮真实渲染测试里踩到并修好，已写进 CHANGELOG）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **155/155**（150 + 5 新增：
  timeline 2、render 1、render_exec 1、command 1；真实渲染
  测试里修了两处：`signalstats` 改走 ffprobe 帧标签、
  `select` 逗号转义）。
- `cargo test -p agent-cut-mcp` **25 单元 + 1 stdio**；Tauri
  **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline`
  **40/40**；`npm run test:e2e` **38/38**（37 旧 + 1 新增，
  一次通过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径；Tauri 开发库
  本轮未丢失，无需恢复脚本。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 可选小项：字幕轨底色（与主轨 `gap_color` 同机制）。
