# 变更日志

格式遵循 Keep a Changelog，版本号遵循语义化版本。

## [0.1.0] — 未发布

第一版骨架，目标是“能跑通核心剪辑流程、控制权在用户手里”。

### 新增

- Rust timeline 核心（`crates/agent-cut-core`）：Timeline / Clip / Transition / Bgm / Subtitle，与 Python 原型 timeline JSON 字段兼容；校验（空 clips、时长、转场、字幕越界、aspect）与总时长计算。
- FFmpeg 命令规划（`render.rs`）：只生成 ffmpeg 命令行，不执行；xfade 转场、淡入淡出、ASS 字幕、BGM 混音。
- 本地媒体索引（`media.rs`）：按扩展名分类、本地大小写不敏感搜索、缺失路径不 panic。
- Tauri 2 骨架（`apps/agent-cut`）：默认拒绝的 capability，只开 `get_timeline`、`validate_timeline`、`plan_render` 三个纯命令。
- 大模型用户自配（`config/llm.example.toml`）：OpenAI 兼容接口，支持 Codex / OpenAI / Ollama，key 只放环境变量。
- rea 逆向 skill（`skills/rea/SKILL.md`）：clean-room 格式分析，只解析用户自己的草稿。
- 手机素材本地搜索方案（`skills/media-search/SKILL.md`）：MediaStore / PhotoKit，只读用户选中的文件。
- Matt Pocock 式小 skill：grill、tdd、video-edit。
- 生产级文档：SECURITY.md、CONTRIBUTING.md、docs/RELEASE.md、docs/ARCHITECTURE.md。
- CI：fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit`；release 工作流占位；Dependabot 每周检查 cargo 与 npm。
- MCP 服务器骨架（`crates/agent-cut-mcp`）：`validate_timeline`、`plan_render`、`search_media` 三个工具的 JSON Schema 定义，未接 MCP SDK。

### 修复

- `cargo fmt` 两处格式、`clippy::neg_cmp_op_on_partial_ord` 三处警告，工作区删除未用的 `authors`、`description` 字段。
- 测试从 6 个补到 16 个，全部通过。

### 已知未完成

- 前端只是占位，没有时间轴界面。
- 渲染执行还没接：只有规划，没有“用户确认后执行 ffmpeg 并用 ffprobe 校验”。
- Tauri Linux 开发依赖未装，移动端未验证；签名未跑。
