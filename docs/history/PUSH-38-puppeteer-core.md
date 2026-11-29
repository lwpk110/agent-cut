# PUSH-38 — Dependabot puppeteer-core 24.43.1 → 25.18.1（e2e 驱动库大版本升级）

功能名：puppeteer-core 升到 25.18.1：`npm install --save-dev puppeteer-core@25.18.1`，构建与无头 e2e 7/7 全过，关闭 Dependabot PR #6

commit message 建议：`chore(deps-dev): bump puppeteer-core 24.43.1 → 25.18.1`

涉及文件：

- apps/agent-cut/package.json — `puppeteer-core` 由 `^24.43.1` 改为 `^25.18.1`。
- apps/agent-cut/package-lock.json — `puppeteer-core` 解析到 25.18.1（`resolved` 为 registry.npmjs.org 的 `puppeteer-core-25.18.1.tgz`；另有 4 个新增、58 个移除、15 个变更的传递依赖调整）。
- CHANGELOG.md — 新增「变更」一节，记 puppeteer-core 升级与验证结果。
- STATUS.md — 追加 PUSH-38 一节；下一步最优先第 4 条去掉 puppeteer-core（只剩 vite #4 与 typescript #5）。

不列入清单（不推）：PUSH-38 清单本身；`target/`、`node_modules/`、`dist/`、`out/`。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 7/7 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走 puppeteer-core 25.18.1 + 系统 Firefox WebDriver BiDi）。e2e 只用 `puppeteer.launch({ browser: "firefox", protocol: "webDriverBiDi" })`，该 API 在 v25 中未变，无代码改动。

未做（留待下一步）：Dependabot Issue #4（vite 6.4.1→8.3.8）、#5（typescript 5.9.3→7.0.2）尚未处理，均为大版本升级，需逐个验证构建与 e2e；真机验证——桌面端打开打包好的应用实际点按“加到时间线”等；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
