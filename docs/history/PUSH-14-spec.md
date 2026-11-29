# 推送清单 14 — 工程规范文件

功能名：工程规范文件

commit message 建议：chore: 加 EditorConfig、gitattributes 与 Cargo 本地配置

涉及文件：

- .editorconfig — UTF-8、LF、末尾换行、去行尾空白；Rust 4 空格，JS/TS/JSON/YAML/TOML 2 空格；Markdown 不去行尾空白。
- .gitattributes — 全仓 LF，Rust/TOML/MD/JSON/YAML/SH 强制 LF，图片与音视频按 binary 处理。
- .gitignore — 忽略 /target/、node_modules/、dist/、config/llm.toml（真实 key）、out/、assets/music/，构建产物与用户素材不进仓库。
- .cargo/config.toml — 本地 Cargo 配置说明：不改并行度、无自定义源、无链接覆盖，写明用途，不放 secret 与绝对路径。
