# 推送清单 01 — Rust timeline 核心

功能名：Rust timeline 核心

commit message 建议：feat(core): timeline 结构与 FFmpeg 命令生成

涉及文件：

- Cargo.toml — 工作区配置，members 为 agent-cut-core 和 Tauri 应用。
- crates/agent-cut-core/Cargo.toml — core 包配置，依赖 serde / serde_json / thiserror。
- crates/agent-cut-core/src/lib.rs — 导出 timeline / render / media 三个模块，注明纯逻辑、不联网、不执行。
- crates/agent-cut-core/src/timeline.rs — Timeline、Clip、Transition、Bgm、Subtitle 结构，与 Python 原型字段完全兼容，含校验和总时长计算。
- crates/agent-cut-core/src/render.rs — 生成 ffmpeg 命令行的纯函数，不执行 ffmpeg，含 ASS 字幕生成。
- crates/agent-cut-core/src/media.rs — 本地媒体索引结构，扫描目录、ffprobe 信息结构，不实际调用外部二进制做重活。
