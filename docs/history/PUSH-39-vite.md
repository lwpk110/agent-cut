# PUSH-39 — Dependabot vite 6.4.1 → 8.3.8（构建工具大版本升级）

功能名：vite 升到 8.3.8：`npm install --save-dev vite@8.3.8`，构建与无头 e2e 7/7 全过，关闭 Dependabot Issue #4

commit message 建议：`chore(deps-dev): bump vite 6.4.1 → 8.3.8`

涉及文件：

- apps/agent-cut/package.json — `vite` 由 `6.4.1` 改为 `^8.3.8`。
- apps/agent-cut/package-lock.json — `vite` 解析到 8.3.8（另有 7 个新增、6 个移除、1 个变更的传递依赖调整）。
- CHANGELOG.md — 「变更」一节新增 vite 升级条目。
- STATUS.md — 追加 PUSH-39 一节；下一步最优先第 4 条去掉 vite（只剩 typescript #5）。

不列入清单（不推）：PUSH-39 清单本身；`target/`、`node_modules/`、`dist/`、`out/`。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；Node 24.22.1 满足 vite 8 的 engines 要求（^20.19.0 || >=22.12.0）；`vite.config.ts` 用的 `defineConfig` / `configureServer` / `configurePreviewServer` / `Connect.NextHandleFunction` 在 v8 中未变，无代码改动；`npm run build`（tsc + vite build）通过（185ms，12 个模块）；`npm run test:e2e` 7/7 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走 vite 8.3.8 构建产物 + 系统 Firefox WebDriver BiDi）。

未做（留待下一步）：Dependabot Issue #5（typescript 5.9.3→7.0.2）尚未处理，大版本升级，需逐个验证构建与 e2e；真机验证——桌面端打开打包好的应用实际点按“加到时间线”等；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
