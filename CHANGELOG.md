# 变更日志

格式遵循 Keep a Changelog，版本号遵循语义化版本。

## [0.1.0] — 未发布

第一版骨架，目标是“能跑通核心剪辑流程、控制权在用户手里”。

### 新增

- Rust timeline 核心（`crates/agent-cut-core`）：Timeline / Clip / Transition / Bgm / Subtitle，与 Python 原型 timeline JSON 字段兼容；校验（空 clips、时长、转场、字幕越界、aspect）与总时长计算。
- FFmpeg 命令规划（`render.rs`）：只生成 ffmpeg 命令行，不执行；xfade 转场、淡入淡出、ASS 字幕、BGM 混音。
- 本地媒体索引（`media.rs`）：按扩展名分类、本地大小写不敏感搜索、缺失路径不 panic；`index_roots` 递归索引用户已选文件夹（重复不重复、缺失目录跳过并上报），MCP 与 Tauri 共用同一份索引。
- Tauri 2 骨架（`apps/agent-cut`）：默认拒绝的 capability，六个命令：`get_timeline`、`validate_timeline`、`plan_render`、`render_timeline`（确认后执行）、`add_media_root`、`search_media`。
- 渲染执行（`render_exec.rs`）：`render(timeline, output, confirm)`，`confirm=false` 时零副作用；`confirm=true` 时跑本地 ffmpeg 并用 ffprobe 校验，返回结构化 `RenderResult`。
- 时间轴前端（`apps/agent-cut/src`，无框架原生 HTML/CSS/TS）：加载/编辑 timeline.json、校验、分镜清单、ffmpeg 参数预览、确认渲染流程（校验通过 + 已生成预览才启用确认按钮）、本地素材索引与搜索。
- MCP 服务器（`crates/agent-cut-mcp`，rmcp stdio）：五个工具——`validate_timeline`、`plan_render`、`render`（`confirm` 必填，未确认不执行）、`search_media`、`add_media_root`，全部真实接到 core；stdio 集成测试覆盖握手、`tools/list` 与各工具调用。
- 大模型用户自配（`config/llm.example.toml`）：OpenAI 兼容接口，支持 Codex / OpenAI / Ollama，key 只放环境变量。
- rea 逆向 skill（`skills/rea/SKILL.md`）：clean-room 格式分析，只解析用户自己的草稿。
- 手机素材本地搜索方案（`skills/media-search/SKILL.md`）：MediaStore / PhotoKit，只读用户选中的文件。
- Matt Pocock 式小 skill：grill、tdd、video-edit。
- 音乐库第一批 4 首无版权曲目（`assets/music/`）：Kevin MacLeod 的 Monkeys Spinning Monkeys、Industrial Revolution（CC BY 3.0，需署名），Handel《和谐的铁匠》、Bizet《卡门》前奏曲（CC0）；均为原曲前 30 秒截取 + 尾部 2 秒淡出，ffprobe 校验通过，来源与署名见 `assets/music/SOURCES.md`。
- 生产级文档：SECURITY.md、CONTRIBUTING.md、docs/RELEASE.md、docs/ARCHITECTURE.md。
- CI：fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit`；release 工作流占位；Dependabot 每周检查 cargo 与 npm。

### 修复

- `cargo fmt` 两处格式、`clippy::neg_cmp_op_on_partial_ord` 三处警告，工作区删除未用的 `authors`、`description` 字段。
- 测试从 6 个补到 51 个，全部通过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6）。
- 字幕越界策略定为严格拒绝 + 修数据：测试时间线最后一条字幕 `end` 由 12 改为 10.5，与真实总时长一致。

### 已知未完成

- 前端是最小可用版：无拖拽、无波形、无预览播放。
- 移动端（Android / iOS）未验证；签名未跑；release 工作流仍是占位。
- 音乐库只有 4 首示例曲目，尚未接入时间轴 BGM 选择界面。
