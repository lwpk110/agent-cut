# ARCHITECTURE

## 一句话

Rust 核心 + TypeScript 前端 + Tauri 2 打包五端。
`timeline.json` 是唯一事实来源，原素材不动，只本地导出不发布。

## 分层

```
用户一句话 / 手动改 timeline.json
        |
        v
TypeScript 前端 + Agent 层（apps/agent-cut）
  - React + Vite，只调 Tauri 命令
  - 大模型配置：config/llm.toml，用户自配
        |
        v  Tauri IPC（默认拒绝，只开白名单命令）
        |
Rust 核心（crates/agent-cut-core）
  - timeline.rs：Timeline / Clip / Transition / Bgm / Subtitle
  - render.rs：生成 ffmpeg 命令行的纯函数，不执行
  - media.rs：本地媒体索引结构
        |
        v  ffmpeg / ffprobe（系统二进制）
        |
本地 mp4 输出
```

## 为什么不重写编解码器

FFmpeg 经过几十年打磨，纯 Rust 重写在很多场景还追不上原生速度，
而且 codec 覆盖、容错、硬件加速都要重做。Rust 在这里的价值是：
timeline 校验、渲染规划、媒体索引、跨平台打包，而不是重写解码器。
所以 `render.rs` 只生成 ffmpeg argv，不执行、不内嵌编解码器。

## timeline.json 是唯一事实来源

- 字段与 Python 原型完全兼容：`title / aspect / fps / clips{src,duration,caption} / transitions{type,duration} / bgm{src,volume} / subtitles{start,end,text}`。
- 校验规则：片段非空、时长 > 0、转场比相邻片段短、bgm 音量 0-1、字幕 start < end、fps > 0。
- 字幕策略：字幕起止必须在总时长内，越界直接报错，由调用方修数据，不静默钳制。
- 总时长 = 片段时长和 - 转场重叠和（xfade 重叠），与 Python `render.py` 一致。
- 任何版本都能重建或回退：改 timeline 就能重渲染，不动原素材。

## Tauri 2 打包

- 一套代码出 Windows、macOS、Linux、Android、iOS。
- 前端是系统 WebView，不打包 Chromium，包小、启动快。
- `src-tauri/capabilities/default.json` 默认拒绝一切，只放行窗口本身。
  前端只能调四个命令：`get_timeline`、`validate_timeline`、`plan_render`、
  `render_timeline`。前三个是纯校验和规划；`render_timeline` 会执行
  ffmpeg，但默认不执行——前端只在用户看过分镜、参数预览与输出路径并
  点了「确认渲染」后才传 `confirm=true`。
- 要加文件选择、相册访问等能力时，另开 capability 文件显式声明。

## MCP 服务器

- `crates/agent-cut-mcp`，rmcp 3.x，stdio 传输，无 socket、无联网。
- 八个工具（顺序稳定）：`validate_timeline`、`plan_render`、`render`、
  `search_media`、`add_media_root`、`add_media_file`、`edit_apply`、
  `timeline_read`，全部真实接到 core。
- 渲染确认流程：调用方先调 `plan_render` 拿到分镜、ffmpeg 参数与输出
  路径并展示给用户，用户明确确认后才调 `render` 且 `confirm=true`；
  `confirm` 缺失或 `false` 时不执行任何操作（确认门先于解析与校验）。
- 媒体索引：`search_media` 只查 `MediaLibrary` 已索引的内容；`add_media_root`
  递归索引用户明确给出的文件夹，`add_media_file` 索引用户明确给出的
  单个文件（非媒体类型报错而非静默跳过，重复添加不重复），与 Tauri
  共用 core 的 `index_roots` / `add_file` 实现。

## 大模型

- 用户自配，见 `config/llm.example.toml` 和 `skills/llm-config/SKILL.md`。
- 支持 Codex / OpenAI 兼容 / Ollama，key 只放环境变量，不进代码。

## 手机素材

- 桌面：用户选文件夹，Rust 本地索引。已落地：`MediaLibrary::index_roots`
  递归扫描已添加的文件夹（视频 / 图片 / 音频按扩展名识别），重复索引不
  重复；不存在的目录跳过并上报，不报错；默认索引为空，搜索返回空列表。
  MCP 的 `add_media_root` / `search_media` 与 Tauri 的同名命令都接在同
  一份 `MediaLibrary` 上（MCP 侧用 Mutex 共享，Tauri 侧用 managed state）。
- 移动端：Tauri mobile 插件走 MediaStore / PhotoKit，用户在系统相册里选。
- 搜索只在本地做，索引只存本地，绝不上传。见 `skills/media-search/SKILL.md`。

## 音乐

- 只有两路：用户上传；收集的无版权 / 用户拥有版权的音乐。
- 不复制剪映或其他 App 的版权音乐、模板、特效。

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

## 不做清单

- 不做云端 AI 特效、模板商城、版权音乐库。
- 不做自动发布、自动上传、自动同步。
- 不做账号体系。本地就是全部。
