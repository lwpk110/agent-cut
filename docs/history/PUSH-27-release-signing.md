# PUSH-27 — release 工作流真打包与签名准备

功能名：release 工作流从占位改成三平台真打包，签名走 GitHub Secrets 占位

commit message 建议：`ci(release): 三平台真打包与签名 Secrets 占位`

涉及文件：

- .github/workflows/release.yml — 重写：tag `v*.*.*` 触发；`verify` 任务先过 fmt、clippy `-D warnings`、`cargo test --workspace`、前端构建；通过后 `tauri-action@v0` 在 Linux（.deb / .rpm / AppImage）、Windows（.msi / NSIS .exe）、macOS（.dmg / .app）分别打包并发布到 GitHub Release；每平台一节「Signing status」只打印配置状态不打印值；`includeUpdaterJson: false`（更新器插件未接）；签名变量名已核对官方文档与 tauri-action 的 action.yml。
- docs/RELEASE.md — 发版步骤第 4 步改为新工作流说明；新增「签名需要用户准备什么（检查清单）」（macOS / Windows / Linux / 更新器各一节：准备什么、Secrets 放哪里、没配会怎样、更新器接通 4 步）；旧「占位」措辞改为现状说明；Windows 指纹未配、更新器未接均已写明。
- CHANGELOG.md — 新增 release 真打包条目，「已知未完成」更新（工作流未实测、签名未配、更新器未接）。
- STATUS.md — 追加 PUSH-27 一节（变量名核对来源、未生成假密钥、待验证项）。

不列入清单（不推）：PUSH-27 清单本身；`target/`、`node_modules/`、`dist/`、`out/`。

验证：YAML 校验通过（release.yml、ci.yml）；变量名核对过 tauri-action 官方 action.yml 与两篇实测指南；无代码改动，无需 cargo 测试。工作流本身尚未实测跑通过——需要打 tag 才会触发，记为待验证；没有证书，不生成假密钥。
