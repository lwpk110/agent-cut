# ARCHITECTURE

> 更新于 2026-12-14。细节以代码为准；
> 时间线模型的完整参考见 [TIMELINE.md](TIMELINE.md)，MCP 参考见
> [MCP.md](MCP.md)。

## 一句话

Rust 核心 + 无框架 TypeScript 前端 + Tauri 2 打包五端。
`timeline.json` 是唯一事实来源，原素材不动，只本地导出不发布。

## 分层

```
用户一句话 / 手动改 timeline.json / 前端点按
        |
        v
TypeScript 前端（apps/agent-cut/src，无框架原生 HTML/CSS/TS + Vite）
  - main.ts：界面与 Tauri 命令调用；timeline.ts：时间线解析、校验、
    窗口计算、mutation 纯函数；style.css：深色界面
  - 大模型配置：config/llm.toml，用户自配
        |  Tauri IPC（默认拒绝，只开白名单命令，见下）
        v
Rust 核心（crates/agent-cut-core）
  - timeline.rs：Timeline / Track / Clip / Transition / Bgm / Subtitle、
    track_windows、total_duration、validate
  - tick.rs：Tick（1 tick = 0.1 微秒，TICKS_PER_SECOND = 10_000_000）
  - command.rs：Command 枚举（36 种操作）+ History 快照式撤销/重做
  - render.rs：生成 ffmpeg 命令行的纯函数（规划，不执行）
  - render_exec.rs：执行本地 ffmpeg/ffprobe，返回结构化 RenderResult
  - media.rs：本地媒体索引 MediaLibrary
        |
        v  ffmpeg / ffprobe（系统二进制）
        |
本地 mp4 输出
        ^
        |  stdio，平台可单独启用百炼语音服务
MCP 服务器（crates/agent-cut-mcp，rmcp 3.x）
  交互模式八个本地工具，平台模式七个任务工具
```

## 平台自动成片

实现位于 `crates/agent-cut-mcp/src/automation/`。`library.rs` 管理目录授权、文件指纹、写锁和版本化场景快照。`scenes.rs` 用 FFmpeg 分割硬切并筛选代表帧。`vision.rs` 启动隔离的 Python 子进程，按需编码图片或文案。`director.rs` 先用逐句余弦分数排查缺口，再结合全文、相邻句和镜头重复代价选择路径。选镜成功后，`compose.rs` 复用本地旁白或调用百炼，根据实际音频长度生成时间线，交给核心校验和渲染。

`.scene-libraries/` 存放可重建的场景快照。`jobs/<job_id>/` 保存任务状态、选镜报告、音频、字幕、工程及成片。过短镜头使用同目录的延展副本，重新打开工程时需保留这些副本和工程引用的源素材。交互模式的 `MediaLibrary` 仍负责按文件名检索。设计依据见 [ADR-001](decisions/ADR-001-local-scene-library.md)，平台示例见 [MCP 自动剪辑](MCP-AUTOMATION.md)。

## 为什么不重写编解码器

FFmpeg 经过几十年打磨，纯 Rust 重写在很多场景还追不上原生速度，
而且 codec 覆盖、容错、硬件加速都要重做。Rust 在这里的价值是：
timeline 校验、渲染规划、媒体索引、跨平台打包，而不是重写解码器。
所以 `render.rs` 只生成 ffmpeg argv，不执行、不内嵌编解码器；
执行在 `render_exec.rs`，只调本地 ffmpeg/ffprobe。

## timeline.json 是唯一事实来源

完整定义见 [TIMELINE.md](TIMELINE.md)，这里只记架构要点：

- 文件格式：顶层 `"agent-cut-project": 1`（版本 1），旧文件缺失字段按
  默认值读入；未知字段收进 `extra`、保存时原样写回。
- 时间：文件内十进制秒，内部整数 `Tick`；旧的 `0.800000011920929`
  式浮点尾巴已由 Tick 消灭。
- 轨道：`tracks[]`，kind 为 video / audio / title；主轨 = 第一个
  video 轨道（默认 `v1`）；新建轨道 id 按 v / a / t + 最小未用序号。
- 片段：`Clip` 可带可选 `start`（显式落点，缺失 = 顺序放置）；
  标题轨片段 `src` 可空但须有非空 `caption`（纯文字标题卡）。
- `track_windows(track)` 是“片段在哪播放”的唯一定义：顺序游标 +
  显式 start + 转场重叠（转场时长 clamp 到 1 秒）。`validate`、渲染
  各轨循环、前端 `trackWindows` 用同一规则。
- 总时长 = 最后一个主轨窗口的结束；叠加轨不拉长总时长。
- 校验六条（按检查顺序）：fps、轨道、片段、转场、显式 start
  （非负、同轨不重叠、贴合通过、转场连入须等于顺序位置）、BGM、
  字幕在总时长内。字幕越界直接报错，由调用方修数据，不静默钳制。
- 主轨空隙渲染为黑色 `nullsrc` 空白段（同尺寸、同帧率、yuv420p），
  空隙计入总时长；空白段目前只有纯黑，无底色可选。
- 转场六种：`cross-fade`（默认，旧名单词 `fade` 解析为它）、
  `fade-black`、`fade-white`、`wipe-left`、`wipe-right`、`dissolve`
  （旧版遗留）；非法类型加载时直接报错，不静默兜底。
- 命令模型：`Command` 枚举 36 种操作（含 `place_clip` 与 `batch`），
  `apply()` 先校验、克隆上改、整条时间线校验通过才换入；`History`
  是快照式撤销/重做栈，一次真改动 = 一步。MCP `edit_apply` 与
  Tauri 历史命令都走同一份 `Command`，没有第二份 mutation 实现。
- 任何版本都能重建或回退：改 timeline 就能重渲染，不动原素材。

## Tauri 2 打包

- 一套代码出 Windows、macOS、Linux、Android、iOS。
- 前端是系统 WebView，不打包 Chromium，包小、启动快；前端代码是
  无框架原生 HTML/CSS/TypeScript（Vite 8 构建、TS 7 类型检查），
  不是 React。
- `src-tauri/capabilities/default.json` 默认拒绝一切，只放行窗口本身。
  前端调 14 个命令：`get_timeline`、`validate_timeline`、
  `init_timeline_history`、`apply_timeline_command`、`timeline_undo`、
  `timeline_redo`、`plan_render`、`render_timeline`、`add_media_root`、
  `add_media_file`、`search_media`、`resolve_bundled_music`、
  `pick_mobile_media`、`copy_mobile_media_to_local`。
  其中 `render_timeline` 会执行 ffmpeg，但默认不执行——前端只在用户
  看过分镜、参数预览与输出路径并点了「确认渲染」后才传 `confirm=true`。
- 要加文件选择、相册访问等能力时，另开 capability 文件显式声明。

## MCP 服务器

- `crates/agent-cut-mcp`，rmcp 3.x，stdio 传输，无 socket、无联网。
- 八个工具（顺序稳定）：`validate_timeline`、`plan_render`、`render`、
  `search_media`、`add_media_root`、`add_media_file`、`edit_apply`、
  `timeline_read`，全部真实接到 core。
- 渲染确认流程：调用方先调 `plan_render` 拿到分镜、ffmpeg 参数与输出
  路径并展示给用户，用户明确确认后才调 `render` 且 `confirm=true`；
  `confirm` 缺失或 `false` 时不执行任何操作（确认门先于解析与校验）。
- `edit_apply` 是原子批处理：副本先校验、任一失败整批不做、嵌套
  batch 展平；32 个操作与 core `Command` 一一对应。
- 媒体索引：`search_media` 只查 `MediaLibrary` 已索引的内容；`add_media_root`
  递归索引用户明确给出的文件夹，`add_media_file` 索引用户明确给出的
  单个文件（非媒体类型报错而非静默跳过，重复添加不重复），与 Tauri
  共用 core 的 `index_roots` / `add_file` 实现。
- 已知限制：`timeline_read` 的紧凑摘要里片段起止按 `clips` 顺序累进算，
  不反映显式 `start` 与所在轨道——多轨 / 自由落点时间线要读
  `timeline_json` 按 `track_windows` 推导。

## 大模型

- 用户自配，见 `config/llm.example.toml` 和 `skills/llm-config/SKILL.md`。
- 支持 Codex / OpenAI 兼容 / Ollama，key 只放环境变量，不进代码。

## 手机素材

- 桌面：用户选文件夹，Rust 本地索引。已落地：`MediaLibrary::index_roots`
  递归扫描已添加的文件夹（视频 / 图片 / 音频按扩展名识别），重复索引不
  重复；不存在的目录跳过并上报，不报错；默认索引为空，搜索返回空列表。
  MCP 的 `add_media_root` / `search_media` 与 Tauri 的同名命令都接在同
  一份 `MediaLibrary` 上（MCP 侧用 Mutex 共享，Tauri 侧用 managed state）。
- 移动端：Tauri mobile 插件走 MediaStore / PhotoKit，用户在系统相册里选；
  `pick_mobile_media` / `copy_mobile_media_to_local` 已接线，真机未验证。
- 搜索只在本地做，索引只存本地，绝不上传。见 `skills/media-search/SKILL.md`。

## 音乐

- 只有两路：用户上传；收集的无版权 / 用户拥有版权的音乐。
- 不复制剪映或其他 App 的版权音乐、模板、特效。
- 音乐库 8 首示例曲目在 `assets/music/`，来源与署名见 `SOURCES.md`；
  前端 BGM 选择器经 `resolve_bundled_music` 解析打包资源路径，
  后端白名单只认 8 个文件名。

## 发版与更新器

- 发版流程见 [RELEASE.md](RELEASE.md)：tag 触发，先过 fmt / clippy /
  test / 前端构建门禁，再由 tauri-action 在 Linux、Windows、macOS
  三平台打包并发布到 GitHub Release；`v0.1.0-dev` 是覆盖重打的
  dev 预发布。
- Android APK 进发版流程：`src-tauri/gen/android/`（Gradle 9.6.1 /
  AGP 9.3.1 / compileSdk 37 / minSdk 24，包名 `com.lwpk110.agent_cut`），
  release 工作流的 `build-android` 任务编 arm64 debug APK 追加到
  `v0.1.0-dev`；本机沙箱禁 JVM 直接 TCP，APK 以 CI 的 Release run 为准。
- 自动更新器：`tauri-plugin-updater` 已接入，`TAURI_SIGNING_PRIVATE_KEY`
  已配为仓库 Secret，`tauri.conf.json` 的 `bundle` 开了
  `createUpdaterArtifacts`、工作流四处 `includeUpdaterJson` 均为
  `true`，发版产出 `latest.json` 与 `.sig`；前端「检查更新」卡片已做好。

## 逆向（rea）

- 只做 clean-room 格式理解，见 `skills/rea/SKILL.md`。
- 只分析用户自己的草稿文件，产出字段映射表和文档，不搬运代码和资源。

## Skill 拆分（Matt Pocock 式）

小而可组合，不搞大框架：

- `grill`：先问清楚再写代码
- `tdd`：红绿重构，先写失败测试
- `video-edit`：timeline 规则和渲染规划
- `media-search`：手机素材本地搜索
- `llm-config`：用户自配大模型
- `rea`：逆向格式理解

每个 skill 一个文件夹、一个 SKILL.md、单一职责。

## 测试

- Rust：`cargo test --workspace`（core 145、MCP 25 单元 + 1 stdio、
  Tauri 19）；`cargo fmt --check` 与 `cargo clippy -- -D warnings`
  是门禁的一部分。
- 前端：`npm run test:timeline`（node 断言 36/36）与
  `npm run test:e2e`（puppeteer-core + 系统 Firefox WebDriver BiDi，
  驱动 `vite preview` 构建产物真实点按，31/31）。
- 真实渲染测试只用 0.5–2 秒单色块或正弦音频，不做长渲染。

## 不做清单

- 不做云端 AI 特效、模板商城、版权音乐库。
- 不做自动发布、自动上传、自动同步。
- 不做账号体系。本地就是全部。
