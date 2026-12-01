# PUSH-112 — 字幕底框加 12px 内边距

- 时间：2026-12-01 23:26 轮
- 提交：650fd9e2（功能提交）+ eed225ff（清单同步提交）+ 83c9f7ac（发版结论补充提交）。
- 发版：v0.1.0-dev 已重打到 eed225ff（tag 已验证；旧 Release id 464935928 与 tag 已删）；Release run 46683748147 completed SUCCESS（attempt 1，5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run 46683230292（650fd9e2）、46683662798（eed225ff）均 completed SUCCESS；新 Release id 465020138，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-02 00:07 核查）。仓库共 219 个提交（分页 recount：100 + 100 + 19，含清单同步提交；补充提交后 220，勘误提交后 221）。

## 背景

- STATUS.md 已知限制里记着的一条（PUSH-93 留下）：
  “字幕底框是 ASS `BorderStyle=4` 逐行底框，紧贴文字、无额外内边距，
  多行字幕每行各一个框”。本轮把它修掉：底框每边加 12px 内边距。

## 实测先行（动手前验证机制，不是凭印象写代码）

- 问题：ASS 样式的 `Outline` 值是否会给 `BorderStyle=4` 的底框加边距？
  本机 ffmpeg 8.1.2 + libass 0.17.1，用 `ass` 滤镜渲染 1080×1920
  测试帧、PIL 量红色底框像素包围盒，同一文本“字幕测试”（64pt，
  Noto Sans CJK SC）三种 `Outline` 对照：
  - `Outline=0`：底框 x 452..628、y 1716..1779，即 177×64，紧贴文字。
  - `Outline=8`：底框 193×80（x 444..636、y 1708..1787）。
  - `Outline=16`：底框 209×96（x 436..644、y 1700..1795）。
  - 结论：底框每边恰好扩大 `Outline` 像素（宽/高各 +2×Outline），
    机制成立。`Outline` 描边本身是半透明黑（`OutlineColour`
    `&H80000000`），会盖掉底框边缘少量红像素，但包围盒不变。
- 关键对照：`Outline=12` + `OutlineColour` 全透明 `&HFF000000`：
  底框 201×88（x 440..640、y 1704..1791），即每边 +12px；白色文字
  像素数 1760，与 `Outline=0` 时逐像素一致——描边不可见、字形渲染
  不变。`Outline=12` + 原半透明黑描边时白像素 1800（描边混色所致），
  故采用全透明 `OutlineColour`。
- 多行对照：两行“第一行字幕\N第二行字幕”，`Outline=0` 时红行
  1652..1779（一行 64px、两行背靠背、无缝隙）；`Outline=12` 时
  1640..1791（总高 152 = 88+88−24），两行底框上下各扩 12px 后连成
  一块连续底框，无缝隙、无错位——多行效果是期望中的整块底框。
- 12 行 12 字长文本（PUSH-93 测试同款“青溪县城雪夜长街望不尽”）
  复核：`Outline=0` 框 y 1716..1779（高 64），`Outline=12` 框 y
  1704..1791（高 88），上下各 +12px，与短文本一致。
- 取值理由：12px ≈ 64pt 字号的 19%（约 3/16 em），在常用字幕底框
  内边距范围（0.15–0.25 em）内——有呼吸感又不显臃肿；单行框高
  64→88px（+37%），4 字短文本框宽 177→201px（+14%）。

## 改了什么

- `crates/agent-cut-core/src/render.rs`（`build_ass`）：
  - 有底色时 `Default` 样式行：`OutlineColour` 由 `&H80000000`
    改为全透明 `&HFF000000`，`Outline` 由 0 改为 12；其余字段
    （`BorderStyle=4`、`Shadow=0`、BackColour alpha 机制）不动。
  - `build_ass` 文档注释同步：写明 12px 内边距的机制、取值理由、
    实测数值（177×64 → 201×88）、多行连成整块、描边透明故字形
    渲染不变。
  - 无底色样式行（`BorderStyle=1`、`Outline=2`）不动。
- `crates/agent-cut-core/src/timeline.rs`：`subtitle_bg_color`
  字段文档注释同步（`Outline=0` → `Outline=12` + 全透明
  `OutlineColour` + 12px 内边距）。
- `apps/agent-cut/src/timeline.ts`：`subtitleBgColor` 字段注释
  同步（底框每边 12px 内边距，PUSH-112）。
- `docs/TIMELINE.md`：字幕一节同步（`Outline=12`、12px 内边距、
  实测数值、多行连成整块、`OutlineColour` 全透明）。
- 测试：
  - 既有 `subtitle_bg_color_boxes_subtitle_text` 与
    `subtitle_bg_opacity_tints_box_alpha` 的 5 处样式行断言按新
    样式行更新（`4,12,0,2` + `&HFF000000`），无底色旧样式行断言
    不动。
  - 新增 `subtitle_bg_box_has_padding`：从生成的样式行按字段
    位置断言 `BorderStyle=4`、`Outline=12`、`Shadow=0`、
    `OutlineColour=&HFF000000`，共 23 个字段。
  - 新增真实渲染测试 `renders_subtitle_box_with_padding`
    （`render_exec.rs`）：2 秒蓝图 + 12 字字幕 + `#ff0000` 底框
    （PUSH-93 同款），上内边距带 y 1704..1716 判红、下方紧贴带
    y 1692..1704 判蓝，阈值沿用 PUSH-93（红 V > 125 / U < 220；
    蓝 V < 118 / U > 228）。实测数值：内边距带 YUV 59.9 / 169.4 /
    171.5（红）、上方带 41 / 240 / 110（蓝），阈值两边余量充足。
    core 测试总数 193 → 195。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动相关逻辑。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P1：不动。
- 标题卡底色不参与 xfade（设计如此）：不动。
- 字幕底框透明度仍是整框统一 alpha（PUSH-94 的已知限制）：不动。

## 已知限制（本轮发现，记下来不修）

- 无新增已知限制。
- 原“字幕底框紧贴文字、无额外内边距”已知限制本轮修掉，从
  STATUS.md 已知限制里删掉，改为“底框每边 12px 内边距（PUSH-112），
  多行字幕的框连成一块连续底框”。
- 其余已知限制见 STATUS.md。

## 验证

- `cargo fmt --all --check` 通过。
- `cargo clippy --workspace --all-targets -- -D warnings` 干净。
- `cargo test --workspace` 全过：core 195/195（新增 2 项：样式行
  字段断言 + 真实渲染内边距带判红/判蓝，均一次通过）、MCP 30 单元
  + 1 stdio、Tauri 19/19（零改动重跑）。
- `npm run build`（tsc + vite build）通过。
- 前端断言 56/56（零新增重跑，仅注释改动）。
- e2e 67/67（零新增重跑）。

## 环境修复

- 本轮初次检查发现 dev 包又丢了（环境重启后第九次丢失，与
  PUSH-30/32/33/35/108/109/110/111 完全相同的复发问题；另注意本轮
  `cargo` 不在默认 PATH 里，须 `export PATH="$HOME/.cargo/bin:$PATH"`）。
- 恢复一步到位：缓存里 151 个 .deb 用 `dpkg -i` 一次装回（含已留好
  的重打包 `libzstd-dev-relaxed.deb`，本轮无需再下载、重打包），
  `dpkg --configure -a` 直接通过；`pkg-config` 逐项验证通过
  （webkit2gtk-4.1 / gtk+-3.0 / libsoup-3.0 / javascriptcoregtk-4.1 /
  librsvg-2.0 / gdk-3.0 / gdk-pixbuf-2.0 / atk /
  ayatana-appindicator3-0.1）；`libappindicator3-1` 的 .deb 处理时
  报错（与前几轮相同，Tauri 2 用 ayatana，不影响）。
- 遗留：旧 `libappindicator3-dev` 不在缓存里，`appindicator3-0.1`
  的 .pc 仍缺；Tauri 2 用的是 ayatana（已就绪），工作区测试
  19/19 正常通过，不影响。注意：环境重启会丢这些 dev 包，每次
  大版本验证前先确认链接环境；运行时闭包可从缓存 `dpkg -i`
  装回。

## 发版

- 旧 Release id 464935928 与 tag v0.1.0-dev 已删（删 Release 与删 tag
  各调一次 API；DELETE 返回 204 空体、helper 的 JSON 解析会报错，
  属已知 quirks，以随后 GET 返回 404 为准）；tag 重打到清单同步提交
  eed225ff 并验证指向正确。
- Release run 46683748147：attempt 1 直接 completed SUCCESS
  （2026-12-02 00:07 核查，约 15 分钟跑完）：5 个 job 全 success——fmt /
  clippy / test / frontend build、Build Linux、Build Windows、Build
  macOS、Build Android APK (debug, arm64)。
- CI run 46683230292（650fd9e2）、46683662798（eed225ff）均 completed
  SUCCESS。
- 新 Release id 465020138，target eed225ff，15 个资产（含
  agent-cut_0.1.0_arm64-debug.apk + latest.json）。发版链闭合。
- 仓库总提交数：219（分页 recount：100 + 100 + 19，含清单同步提交）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  APK 只走 CI。
- Concat 计划 P0 已全部落地；下一阶段 P1（等用户决定自动换轨后再排）。
- 稳定 Clip id 方案三步全部闭合（PUSH-100/101/108）；PUSH-101 留下
  的歧义转场已知限制已修掉（PUSH-110）；id 派生入口限制已修掉
  （PUSH-111）；字幕底框无内边距的已知限制本轮修掉（PUSH-112）。
