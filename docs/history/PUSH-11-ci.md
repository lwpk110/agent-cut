# 推送清单 11 — CI 升级与发版工作流

功能名：CI 升级与发版工作流

commit message 建议：ci: 升级 CI 跑全工作区测试与审计，加发版占位

涉及文件：

- .github/workflows/ci.yml — 重写：装 Tauri Linux 依赖、cargo fmt --check、cargo clippy --workspace -- -D warnings、cargo test --workspace、cargo audit（continue-on-error，注明没锁文件或网络不通时只警告不阻塞）。
- .github/workflows/release.yml — 新增：tag v*.*.* 触发，校验构建、打印打包说明占位，不产出已签名安装包，签名见 docs/RELEASE.md。
