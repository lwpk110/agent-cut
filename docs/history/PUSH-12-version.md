# 推送清单 12 — 版本与依赖管理

功能名：版本与依赖管理

commit message 建议：chore: 定版本 0.1.0 与 rust-version，加 Dependabot

涉及文件：

- Cargo.toml — 已定 version 0.1.0、edition 2021、license MIT，复核无改动（本清单不重复推）。
- crates/agent-cut-core/Cargo.toml — 加 rust-version = "1.85"。
- Cargo.lock — 收入仓库（cargo 生成，109K，version 4），锁定依赖版本。
- .github/dependabot.yml — 新增：cargo 与 npm 每周检查，各限 5 个 PR，不自动合并。
