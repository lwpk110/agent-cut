# PUSH-33 — 自动更新器插件接线（密钥对 + 插件注册 + 配置）

功能名：接入 Tauri 自动更新器：生成签名密钥对，注册 `tauri-plugin-updater`，配好 `plugins.updater`（公钥 + endpoints）

commit message 建议：`feat(updater): 接入 Tauri 自动更新器插件与签名密钥对`

涉及文件：

- apps/agent-cut/src-tauri/Cargo.toml — 新增依赖 `tauri-plugin-updater = "2"`（实际解析 2.14.1）。
- Cargo.lock — 新增 `tauri-plugin-updater` 2.14.1 及其传递依赖。
- apps/agent-cut/src-tauri/src/lib.rs — `run()` 里注册 `.plugin(tauri_plugin_updater::Builder::new().build())`（dialog 插件之后）。
- apps/agent-cut/src-tauri/tauri.conf.json — 顶层新增 `plugins.updater`：`endpoints` 为 `https://github.com/lwpk110/agent-cut/releases/latest/download/latest.json`，`pubkey` 为新生成密钥对的公钥（minisign 格式，152 字符）。
- docs/RELEASE.md — 「自动更新器（密钥对）」一节：第 1、3 步标记已完成（2026-11-28，PUSH-33，未设密码、私钥路径 `~/.tauri/agent-cut-updater.key`），第 2 步（加 Secret）与第 4 步（`includeUpdaterJson` 改 true）仍待做；「目前状态」与签名说明 bullet 同步更新。另：文档旧写法 `bundle.plugins.updater` 有误，实际为顶层 `plugins.updater`，已更正。
- .github/workflows/release.yml — 仅改头部注释：更新器插件已接好，但 `TAURI_SIGNING_PRIVATE_KEY` Secret 未加，`includeUpdaterJson` 仍保持 `false`，等 Secret 加好再改。
- CHANGELOG.md — 「新增」加自动更新器条目；「已知未完成」更新：更新器待 Secret + 前端按钮 + `includeUpdaterJson`；顺手修正已过时的“release 工作流尚未实测跑通过”一句（`v0.1.0-dev` run 46126581718 已跑通过）。
- STATUS.md — 追加 PUSH-33 一节，更新下一步最优先。

不列入清单（不推）：PUSH-33 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥与 `.pub` 公钥文件（私钥绝对保密，只放本机 `~/.tauri/`，0600；公钥内容已写入 `tauri.conf.json`，无需单独推文件）。

密钥对生成：`npx tauri signer generate -w ~/.tauri/agent-cut-updater.key --ci`，未设密码（CI 用时无需 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。私钥 348 字节，公钥 152 字符。密钥对一旦生成不要换，换了旧版就认不出新版。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 55 个全过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 10）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过；`tauri.conf.json` 经 Python json 解析核对（endpoints 与 pubkey 长度无误）。

环境修复：本轮 `cargo test --workspace` 初次跑时 Tauri 包链接失败（缺 libgtk-3、libsoup-3.0、libjavascriptcoregtk-4.1、libgdk-3、libgdk_pixbuf-2.0、libatk-1.0、libwebkit2gtk-4.1、libdbus-1 的 .so），系环境重启后 dev 包丢失——与 PUSH-30/32 完全相同的第三次复发；`apt-get update` 时 dpkg 锁被系统进程 1072 占用，等约 90 秒后进程消失才继续（PUSH-24 记过同一情况），另 noble-security 镜像源一次拉取失败但不影响；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev、libdbus-1-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。

未做（留待下一步）：前端「检查更新」按钮与更新提示逻辑（需调 updater 插件 JS API）；`TAURI_SIGNING_PRIVATE_KEY` Secret 需用户把 `~/.tauri/agent-cut-updater.key` 内容贴进仓库 Secrets（本机无 PyNaCl，无法经 API 加密上传 Secret，且 Secret 上传本就应由用户操作）；Secret 加好后把工作流三处 `includeUpdaterJson` 改 `true`，再打 tag 验证 `latest.json` 与 `.sig` 产出。
