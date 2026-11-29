# 推送清单 10 — 生产级文档

功能名：生产级文档（安全、贡献、变更、发版）

commit message 建议：docs: 安全政策、贡献指南、变更日志与发版流程

涉及文件：

- SECURITY.md — 漏洞报告流程（私有报告、7 天确认、30 天修复计划）、不存 key、不上传素材、Tauri 默认拒绝、依赖审计。
- CONTRIBUTING.md — 开发流程、每功能必推、commit 规范、测试三道门、不改 timeline 字段、不加真实 key。
- CHANGELOG.md — 0.1.0 未发布版，列已完成功能、修复、已知未完成。
- docs/RELEASE.md — 发版流程：更新 CHANGELOG、本地三道门、打 tag、CI release、Tauri 打包五端、签名说明（占位，未实际跑）。
