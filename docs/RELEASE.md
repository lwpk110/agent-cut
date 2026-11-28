# 发版流程

## 版本号

语义化版本：`主.次.补丁`，当前开发版是 `0.1.0`（见工作区 `Cargo.toml`）。

- 补丁：修 bug、修测试、修文档。
- 次版本：加功能，保持 timeline JSON 兼容。
- 主版本：改 timeline JSON 字段或用户控制权原则，必须先讨论并同步更新原型、文档和 CHANGELOG。

## 发版步骤

1. 更新 `CHANGELOG.md`：把 `[0.1.0] — 未发布` 改成带日期的已发布段，列清楚新增、修复、已知未完成。
2. 确认本地三道门通过：
   - `cargo fmt --all -- --check`
   - `cargo test --workspace`
   - `cargo clippy --workspace -- -D warnings`
3. 打 tag 并推送：
   - `git tag v0.1.0`
   - `git push origin v0.1.0`
   - 注意：本仓库的推送走 GitHub API 的按功能提交流程，tag 推送前先确认 main 上所有功能都已上库。
4. CI 跑 `.github/workflows/release.yml`（tag 触发）：先做打包说明占位，校验通过后再做真正的打包产物。
5. 在 GitHub Releases 里写发布说明，贴 CHANGELOG 对应段，注明已知未完成。

## Tauri 打包五端

- 桌面：Windows（`.msi` / `.exe`）、macOS（`.dmg` / `.app`）、Linux（AppImage / `.deb` / `.rpm`），用 `cargo tauri build`。
- 移动端：Android（`cargo tauri android build`）、iOS（`cargo tauri ios build`，仅 macOS 机器）。
- 打包前必须先装好对应平台的系统依赖和 SDK，Linux 依赖见 `STATUS.md`，移动端目前走 CI，不在本地装全套 SDK。

## 签名说明（目前是占位，未实际跑）

- macOS：需要 Apple Developer ID 证书，应用要签名并 notarize，否则 Gatekeeper 会拦。证书和密码只放 CI secrets，不进仓库。
- Windows：需要 Authenticode 签名，否则 SmartScreen 会警告。证书只放 CI secrets。
- Linux：AppImage / `.deb` / `.rpm` 没有统一签名机构，发版时附校验和（SHA256）。
- Android / iOS：需要应用商店的签名证书和 provisioning，同样只放 CI secrets。
- 在签名接通之前，release 工作流只做校验和打包说明，不产出已签名的安装包。不要为了赶发版把证书或密码写进仓库或日志。
