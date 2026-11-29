# 推送清单 13 — MCP 服务器骨架

功能名：MCP 服务器骨架

commit message 建议：feat(mcp): MCP 服务器骨架与三工具定义

涉及文件：

- Cargo.toml — 工作区 members 加 crates/agent-cut-mcp。
- crates/agent-cut-mcp/Cargo.toml — 新包 agent-cut-mcp，rust-version 1.85，依赖 serde / serde_json / agent-cut-core。
- crates/agent-cut-mcp/src/lib.rs — 工具定义：validate_timeline、plan_render、search_media，含 JSON Schema（required 字段、kind 枚举）；`validate_timeline_json` 已真实接到 agent-cut-core 做校验（只校验，不渲染、不执行）；注明未接 MCP 协议，下一步接 rmcp 等 SDK 走 stdio；4 个测试。
- crates/agent-cut-mcp/src/main.rs — 骨架二进制，只打印工具清单 JSON，不开 socket、不执行。
- Cargo.lock — 更新（新 crate 的依赖锁定，随本清单一起推）。
