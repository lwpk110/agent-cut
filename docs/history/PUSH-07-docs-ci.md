# 推送清单 07 — 文档与 CI

功能名：项目文档与 CI

commit message 建议：docs: 项目说明、架构文档与 CI

涉及文件：

- README.md — 项目定位、架构图、用户控制权原则、LLM 自配、手机素材、音乐来源。
- docs/ARCHITECTURE.md — Rust 核心 + TypeScript 前端 + Tauri 2 打包五端，timeline.json 是唯一事实来源。
- .github/workflows/ci.yml — GitHub Actions，跑 cargo fmt --check、cargo test、cargo clippy。
