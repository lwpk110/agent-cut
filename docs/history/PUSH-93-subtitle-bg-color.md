# PUSH-93 — 字幕轨底色（P1-3 收尾第十四件）

- 时间：2026-12-01 03:26 轮
- 提交：a85981d9（功能提交，API 核查已在远程 HEAD）
- 发版：v0.1.0-dev 重打到 63daf545（tag 已验证）；Release run
  46502625815 completed SUCCESS（2026-12-01 04:23 CST 核查，5 jobs
  全过，含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46502228912（a85981d9）、
  46502560008（63daf545）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十四件——补上 PUSH-92 遗留的
  “字幕轨底色（与主轨 `gap_color` 同机制）”。
  时间线新增 `subtitle_bg_color` 字段（`#RRGGBB`，缺省无底框）：
  设了颜色时字幕文字带一张同色不透明底框，字幕仍烧在画面上。

## 设计决定

- 时间线级字段 `subtitle_bg_color: Option<String>`（与
  `gap_color` / `title_card_color` 同机制、不同语义）：缺省
  （`None`，含全部旧文件）时字幕无底框、直接烧在画面上
  （PUSH-80 以来行为不变）；设了颜色时 ASS `Default` 样式的
  `BackColour` 变成该颜色（`#RRGGBB` → `&H00BBGGRR`，大写
  归一化）、`BorderStyle=4`（逐行底框）、`Outline=0`、
  `Shadow=0`，`Title` 样式不动。
- 用 `BorderStyle=4` 而不用 `3`：本机 libass 0.17.1 对 `3`
  完全不画底框——颜色槽（BackColour / SecondaryColour /
  OutlineColour）、Outline 0/2、SRT + `force_style`、纯 ASCII
  文本、`ScaledBorderAndShadow: yes` 均试过，框始终不出；字幕
  文字本身正常渲染（阳性对照：PrimaryColour 改红即出红字，
  1352 个红采样像素）。改用 `BorderStyle=4` 后框正常出现
  （实测框 x 298–780、y 1716–1778，贴字，填充率 0.81）。
  结论与实测数据已写进 `timeline.rs` 字段注释、
  `render.rs` 模块注释与 `build_ass` 注释、
  `docs/TIMELINE.md` 字幕要点。
- `#RRGGBB` → `&H00BBGGRR` 转换抽成 `ass_bgr_color`
  （`render.rs`，未校验值回退透明黑 `&H80000000`，坏值进不
  了 ASS）；`is_valid_hex_color` 共用（PUSH-92 已抽出）。
- 新命令 `set_subtitle_bg_color` 与 `set_gap_color` 同形：
  `color` 传 `null` 清除（字幕回到无底框），设相同值不产生提交。
- 前端与标题卡底色同交互：信息区第三组颜色选择器 + hex 文本
  框 +「清除底色」按钮；合法值即时写
  `timeline.subtitleBgColor`（统一小写）并同步选择器、触发
  重校验，非法值不写入、只标红，失焦 / 回车时恢复为当前值；
  「清除底色」清掉字段、两框回到 `#000000`。`renderMeta`
  同步三处控件（撤销 / 重载后状态一致）。
- 前端特性清单“二十六件”→“二十七件”（`main.ts` 文件头 +
  e2e 文件头注释同步）；`Command` 操作 29 → 30 种。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Timeline` 新增 `subtitle_bg_color: Option<String>`（serde
    default，旧文件缺失时 `None`）。
  - 新错误 `InvalidSubtitleBgColor`；`validate` 校验该字段。
  - 测试 2 项：`subtitle_bg_color_hex_is_validated`（4 好 8 坏）、
    `subtitle_bg_color_round_trips_through_json`（往返 + 旧文件
    `None` + 非法值拒绝）。
  - 全部 23 处 `Timeline` 字面量补 `subtitle_bg_color: None`
    （另 1 处 `Some` 字面量同补）。
- `crates/agent-cut-core/src/render.rs`：
  - `build_ass`：设了颜色时 `Default` 样式行用
    `BackColour=&H00BBGGRR` + `BorderStyle=4` + `Outline=0` +
    `Shadow=0`；未设时样式行与旧版逐字相同。
  - 新增 `ass_bgr_color`（`#RRGGBB` → `&H00BBGGRR`，大写归一化；
    未校验值回退 `&H80000000`）。
  - 模块文档与 `build_ass` 文档说明底框与 `BorderStyle=4`
    的原因。
  - 测试 1 项：`subtitle_bg_color_boxes_subtitle_text`（规划级：
    红 `#ff0000` → `&H000000FF` + `,4,0,0,`；`#1a2b3c` →
    `&H003C2B1A`；`Title` 样式不动；对话行保留；无颜色时旧
    样式行；`ass_bgr_color` 好坏值）。
- `crates/agent-cut-core/src/render_exec.rs`：
  - `frame_yuv_averages` 抽出 `frame_yuv_averages_filtered`
    （可插裁剪等 lavfi 滤镜）。
  - 测试 1 项：`renders_subtitle_with_bg_color`（真实渲染：
    蓝图 2 秒 + 字幕 0–2 秒 12 字，`#ff0000` 时输出 2.0 秒，
    t=1 秒帧字幕行条带 y 1700–1820 裁剪后 signalstats 判红
    VAVG ~136 / UAVG ~206；同布局无颜色时判蓝 VAVG ~111 /
    UAVG ~235；阈值取两实测值中间）。
- `crates/agent-cut-core/src/command.rs`：
  - 新命令 `SetSubtitleBgColor { color: Option<String> }`（name /
    apply / 拒绝文案与 `set_gap_color` 同形）。
  - 测试 1 项：`set_subtitle_bg_color_applies_and_clears`
    （设值、清掉、非法拒绝且原样不变、同值不提交）+ 解析断言
    并入既有 `from_json` 测试。
- `apps/agent-cut/src/timeline.ts`：
  - 新增 `subtitleBgColor?: string`；`KNOWN_TOP` /
    解析 / 序列化 / `validateLocally` 同步。
- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单加第 27 项；模板：标题卡底色行后加
    「字幕底色」行（选择器 `#subtitle-bg-color-input`、
    hex 文本框 `#subtitle-bg-color-hex-input`、`「清除底色」`
    `#subtitle-bg-color-clear-btn`）。
  - `renderMeta` 同步三处控件；新增选择器 / hex 文本框
    `input` / `change` / 清除按钮共 4 个监听器（与标题卡底色
    同规则）。
- `apps/agent-cut/src/style.css`：hex 文本框样式规则扩展到
  `#subtitle-bg-color-hex-input`（同宽 88px 等宽字体）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 40 → 41（新增
  41：`subtitle_bg_color` 解析保留、序列化写回、缺失不写键、
  非法校验拒绝）。
- `apps/agent-cut/e2e/interaction.mjs`：新增第 27 项断言（选色
  #1a2b3c 后校验通过；输合法 #ff8800 后选择器同步、校验通过；
  输 `red` 标红、选择器不变；失焦恢复为 #ff8800；点「清除底
  色」后两框回到 #000000）；文件头“二十六件事”→“二十七件”。
- `docs/TIMELINE.md`：校验第一条加 `subtitle_bg_color`；字幕
  要点加底框说明（`BorderStyle=4` + 不用 `3` 的原因）。
- `docs/MCP.md`：操作表加 `set_subtitle_bg_color` 一行。
- `docs/ARCHITECTURE.md`：`Command` 操作计数 29 → 30（两处）；
  `edit_apply` 对应操作数 28 → 29（一处，`batch` 除外）。
- `CHANGELOG.md`：新增条目（含 libass `BorderStyle=3` 失效的
  实测记录与 `frame_yuv_averages_filtered` 说明）。
- `STATUS.md`：当前状态节待本轮清单同步时更新。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 字幕底框的透明度 / 圆角：不在本轮做（ASS 底框无圆角；
  透明度可用 `BackColour` alpha 字节，将来如需可加）。

## 已知限制（本轮发现，记下来不修）

- `BorderStyle=4` 是逐行底框：多行字幕（`\N` 换行）每行各一
  个框、行间无连接，单行字幕与 `BorderStyle=3` 视觉相同；
  本机渲染只验证了单行。
- 底框紧贴文字、无额外内边距（实测框 x 298–780、y 1716–1778，
  与字幕墨迹同宽）；想要留白需另做。
- 旧版渲染器（不支持 `BorderStyle=4` 的）会把底框当作普通
  描边样式处理、字幕仍可读但无底框；本项目渲染链是
  ffmpeg + libass 0.17.1，实测支持。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **160/160**（155 + 5 新增：
  timeline 2、render 1、render_exec 1、command 1；中间修了两处：
  `ass_bgr_color` 输出统一大写、真实渲染测试改用
  `BorderStyle=4` + 紧条带裁剪阈值）。
- `cargo test -p agent-cut-mcp` **25 单元 + 1 stdio**；Tauri
  **19/19**（本轮重跑：首次链接失败——系统 Tauri 开发库又
  丢了，`scripts/restore-tauri-libs.sh` 恢复后重跑通过）；
  `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline`
  **41/41**；`npm run test:e2e` **39/39**（38 旧 + 1 新增，
  一次通过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径；Tauri 开发库
  本轮又丢了（第 16 次），`scripts/restore-tauri-libs.sh`
  恢复后重跑通过，`LIBRARY_PATH` / `LD_LIBRARY_PATH` 指
  `~/.tauri-libs`。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 可选小项：字幕底框透明度（`BackColour` alpha 字节）；
  标题轨纯文字卡底色已做完，P1-3 收尾小项暂告一段落——下一轮
  可考虑 Concat 计划 P0 的后续或等用户决定自动换轨。
