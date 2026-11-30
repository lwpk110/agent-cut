# PUSH-94 — 字幕底框透明度（P1-3 收尾第十五件）

- 时间：2026-12-01 04:26 轮
- 提交：9d1f204b（功能提交，API 核查已在远程 HEAD）
- 发版：v0.1.0-dev 重打到 050059e3（tag 已验证）；Release run
  46511087605 completed SUCCESS（2026-12-01 05:10 CST 核查，5 jobs
  全过，含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46510808401（9d1f204b）、
  46511022090（050059e3）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十五件——补上 PUSH-93 遗留的
  “字幕底框透明度（`BackColour` alpha 字节）”。
  时间线新增 `subtitle_bg_opacity` 字段（0–100 的不透明度
  百分比，缺省 = 完全不透明），只在已设
  `subtitle_bg_color` 时生效：渲染时写进 ASS `Default`
  样式 `BackColour` 的 alpha 字节（`&HAABBGGRR`，AA=00
  不透明、FF 全透明）。前端在「字幕底色」行加 0–100 滑杆 +
  百分比数字；新命令 `set_subtitle_bg_opacity`（与
  `set_subtitle_bg_color` 同形，`null` 清除）。

## 设计决定

- 时间线级字段 `subtitle_bg_opacity: Option<u8>`（与
  `subtitle_bg_color` 同机制、不同语义）：缺省（`None`，
  含全部旧文件）时底框完全不透明，与 PUSH-93 行为一致；
  `validate` 校验 0–100，超范围拒绝（新错误
  `InvalidSubtitleBgOpacity`）。
- alpha 字节取整固定为 `round((100 - opacity) * 255 /
  100)`，整数运算半入（`(100 - v) * 255 + 50) / 100`）：
  opacity 100 → `00`，50 → 128 = `80`（不是 `7F`），
  0 → `FF`。规则写进 `ass_alpha_byte` 注释与测试。
- `ass_bgr_color` 被 `ass_bgr_color_alpha(hex, opacity)`
  取代（旧函数只剩测试在用，clippy 判死代码，故直接删
  掉；旧测试改用 `ass_bgr_color_alpha(hex, None)`）。
  坏值回退与既有风格一致：未校验的 hex 回退透明黑
  `&H80000000`；超范围的 opacity（只可能来自未校验的
  时间线）回退完全不透明（PUSH-93 行为）。
- `build_ass`：只有设了 `subtitle_bg_color` 时才用该透明
  度；未设颜色时样式行与旧版逐字相同（透明度字段仍可存、
  校验照常）。
- 新命令 `set_subtitle_bg_opacity` 与
  `set_subtitle_bg_color` 同形：`opacity` 传 `null` 清除
  （回到完全不透明），设相同值不产生提交（`apply` 的
  前后序列化比对自动处理）。
- 前端与字幕底色同交互：滑杆 `#subtitle-bg-opacity-input`
  （range 0–100）+ 百分比文本
  `#subtitle-bg-opacity-value`，拖动即时写
  `timeline.subtitleBgOpacity` 并同步数字、触发重校验；
  `renderMeta` 同步滑杆与数字（撤销 / 重载后一致）；未设
  底色时滑杆仍可调（值存着，渲染不用），不做禁用态；
  点「清除底色」只清颜色、滑杆值保留（选了“保留”，见
  e2e 第 28 项）。特性清单“二十八件”。
- `Command` 操作 30 → 31 种；`edit_apply` 对应操作数
  29 → 30（`batch` 除外）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Timeline` 新增 `subtitle_bg_opacity: Option<u8>`
    （serde default，旧文件缺失时 `None`）。
  - 新错误 `InvalidSubtitleBgOpacity(u8)`；`validate`
    校验该字段（>100 拒绝）。
  - 测试 2 项：`subtitle_bg_opacity_is_validated`
    （0/1/50/99/100 通过、101/200/255 拒绝、None 通过）、
    `subtitle_bg_opacity_round_trips_through_json`
    （往返 + 旧文件 `None` + 非法值拒绝）。
  - 全部 25 处 `Timeline` 字面量补
    `subtitle_bg_opacity: None`（4 个文件：timeline 4、
    render 7、render_exec 13、command 1）。
- `crates/agent-cut-core/src/render.rs`：
  - `build_ass`：设了颜色时 `Default` 样式行
    `BackColour` 用 `ass_bgr_color_alpha(hex,
    timeline.subtitle_bg_opacity)`；未设时样式行与旧版
    逐字相同。
  - 新增 `ass_bgr_color_alpha` 与 `ass_alpha_byte`
    （取整规则见上）；删除 `ass_bgr_color`（见设计决定）。
  - 模块文档与 `build_ass` 文档说明透明度与取整。
  - 测试 1 项：`subtitle_bg_opacity_tints_box_alpha`
    （100/50/0 三档 alpha + #1a2b3c 在 50% 时
    `&H803C2B1A`；无颜色时样式行不变；
    `ass_alpha_byte` 各档 + 101 回退不透明）。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 测试 1 项：`renders_subtitle_with_bg_opacity`
    （真实渲染：蓝图 2 秒 + 字幕 0–2 秒 12 字、
    `#ff0000`；0% 时条带判蓝、100% 时判红，阈值与
    PUSH-93 相同；实测数值见“验证”）。
- `crates/agent-cut-core/src/command.rs`：
  - 新命令 `SetSubtitleBgOpacity { opacity: Option<u8> }`
    （name / apply / 拒绝文案与 `set_subtitle_bg_color`
    同形）。
  - 测试 1 项：`set_subtitle_bg_opacity_applies_and_clears`
    （设值、清掉、非法拒绝且原样不变、同值不提交）+
    解析断言并入既有 `from_json` 测试。
- `apps/agent-cut/src/timeline.ts`：
  - 新增 `subtitleBgOpacity?: number`；`KNOWN_TOP` /
    解析 / 序列化 / `validateLocally` 同步。
  - 顺带修 PUSH-93 遗留：`KNOWN_TOP` 漏了
    `subtitle_bg_color`——旧值会进 `extra`，清除底色后
    保存仍会经 `extra` 复活旧色；现已补上（见“已知限制”
    的上一条，修完即从限制里去掉）。
- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单加第 28 项；模板：「字幕底色」行下加
    滑杆 `#subtitle-bg-opacity-input` + 百分比文本
    `#subtitle-bg-opacity-value`。
  - `renderMeta` 同步滑杆与数字（缺省 100）；新增滑杆
    `input` 监听器 1 个（即时写值、同步数字、重校验）。
- `apps/agent-cut/src/style.css`：滑杆宽 140px、百分比
  文本最小宽 40px（等宽数字）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 41 → 42
  （新增 42：`subtitle_bg_opacity` 解析保留、序列化写回、
  缺失不写键、非法校验拒绝；另：非数字 parse 直接丢弃、
  `validateLocally` 本身也拒非数字）。
- `apps/agent-cut/e2e/interaction.mjs`：新增第 28 项断言
  （滑杆 50 后显示 50%、校验通过；滑杆 0 后显示 0%、
  校验通过；清除底色后滑杆值保留 0；拖回 100）；
  文件头“二十七件事”→“二十八件事”。
- `docs/TIMELINE.md`：校验第一条加 `subtitle_bg_opacity`；
  字幕要点加透明度说明（alpha 字节 + 取整公式）。
- `docs/MCP.md`：操作表加 `set_subtitle_bg_opacity` 一行。
- `docs/ARCHITECTURE.md`：`Command` 操作计数 30 → 31
  （两处）；`edit_apply` 对应操作数 29 → 30（一处，
  `batch` 除外）。
- `CHANGELOG.md`：新增条目（含实测数值与 KNOWN_TOP
  顺带修）。
- `STATUS.md`：当前状态节待本轮清单同步时更新。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 字幕底框圆角：ASS 底框无圆角，不在本轮做。

## 已知限制（本轮发现，记下来不修）

- `BorderStyle=4` 是逐行底框：多行字幕（`\N` 换行）每行各一
  个框、行间无连接，单行字幕与 `BorderStyle=3` 视觉相同；
  本机渲染只验证了单行（PUSH-93 已记）。
- 底框紧贴文字、无额外内边距（PUSH-93 已记）。
- 透明度是整框统一 alpha：同一底框内不能一半透明一半
  不透明；想要渐变底框需另做。
- 前端滑杆步进为 1：不能直接输 12.5 这类小数不透明度；
  后端校验同样拒绝非整数（`validateLocally` 与
  `validate` 一致），如需小数须前后端同改。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **165/165**（160 + 5 新增：
  timeline 2、render 1、render_exec 1、command 1；中间修了
  两处：测试换色后忘把透明度设回 50%、`ass_bgr_color`
  被取代后 clippy 死代码——直接删函数、旧测试改用新函数）。
- `cargo test -p agent-cut-mcp` **25 单元 + 1 stdio**；Tauri
  **19/19**（本轮一次通过，开发库没丢）；
  `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline`
  **42/42**；`npm run test:e2e` **40/40**（39 旧 + 1 新增，
  一次通过）。
- 真实渲染验证：蓝图 2 秒 + 字幕 0–2 秒（12 字）、
  `subtitle_bg_color` #ff0000 时，透明度 0% 的 t=1 秒帧字幕行
  条带（y 1700–1820 裁剪）signalstats 判蓝（YAVG 50.4、
  UAVG 234.4、VAVG 110.9，与 PUSH-93 无底色时的 VAVG ~111 /
  UAVG ~235 一致、框不可见），透明度 100% 时判红（YAVG
  58.1、UAVG 205.6、VAVG 135.8，与 PUSH-93 红框的 VAVG ~136 /
  UAVG ~206 一致），阈值与 PUSH-93 相同。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径；Tauri
  开发库本轮没丢（`~/.tauri-libs` 仍在），未跑恢复脚本。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 可选小项：字幕底框透明度已做完，P1-3 收尾小项暂告一段落——下一轮
  可考虑 Concat 计划 P0 的后续或等用户决定自动换轨。
