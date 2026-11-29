# 推送清单 02 — Tauri 2 骨架

功能名：Tauri 2 多端骨架

commit message 建议：feat(tauri): Tauri 2 骨架与三命令白名单

涉及文件：

- apps/agent-cut/src-tauri/Cargo.toml — Tauri 应用包配置，依赖 tauri 2 和 agent-cut-core。
- apps/agent-cut/src-tauri/build.rs — Tauri 构建入口，调用 tauri_build::build。
- apps/agent-cut/src-tauri/tauri.conf.json — 应用标识 com.lwpk110.agent-cut，产品名 agent-cut，窗口标题和打包配置。
- apps/agent-cut/src-tauri/capabilities/default.json — 默认拒绝一切权限，只放行窗口本身。
- apps/agent-cut/src-tauri/src/lib.rs — 三个 Tauri 命令 get_timeline、validate_timeline、plan_render，只做纯校验和规划。
- apps/agent-cut/src-tauri/src/main.rs — 桌面入口，调用 agent_cut_lib::run。
- apps/agent-cut/package.json — React + TypeScript + Vite 占位，前端只调 Tauri 命令。
- apps/agent-cut/src/main.ts — 前端入口占位，封装三个 Tauri 命令调用。
- apps/agent-cut/README.md — 本地跑法说明，含桌面 dev/build 和移动端 android/ios init。
