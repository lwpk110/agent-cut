# PUSH-34 — 前端「检查更新」按钮（updater 插件 JS API + 下载安装）

功能名：前端「检查更新」卡片：显示当前版本，调 updater 插件查 GitHub Release，有新版本才启用「下载并安装」，带下载进度

commit message 建议：`feat(updater): 前端检查更新卡片：查 latest.json、确认后下载安装`

涉及文件：

- apps/agent-cut/package.json — 新增依赖 `@tauri-apps/plugin-updater` ^2.14.1（与 Rust 端 tauri-plugin-updater 2.14.1 对齐）。
- apps/agent-cut/package-lock.json — 同步新增依赖及传递依赖。
- apps/agent-cut/src/main.ts — 新增常驻「应用更新」卡片：当前版本（Tauri 内调 `app` 插件 getVersion，浏览器预览下显示“浏览器预览”）；「检查更新」调 updater 插件 `check()` 查 tauri.conf.json 配的 latest.json，有新版本显示版本号与更新说明并启用「下载并安装」；安装为“先检查、再确认”两步流程，`downloadAndInstall` 带下载进度（已下载 / 总字节数），装完提示重启生效；`check()` 返回的 Update 对象用完即 `close()` 释放资源，安装时重新 `check()` 再下载。浏览器预览下检查与安装都不联网、不调插件，只显示提示。新增状态变量曾命名 `updateTotal` 与已有 `updateTotal()` 函数重名导致 tsc 报错，已改名 `updateTotalBytes`。
- apps/agent-cut/e2e/interaction.mjs — e2e 新增第 4 项：浏览器预览下点「检查更新」只显示“需在 Tauri 应用内运行”提示，不联网，「下载并安装」按钮保持禁用；文件头注释三件事改为四件事。
- docs/RELEASE.md — 「自动更新器」目前状态更新：前端按钮已完成（PUSH-34），剩余待做为 Secret（第 2 步）与 `includeUpdaterJson` 改 true（第 4 步），再打 tag 验证。
- CHANGELOG.md — 「新增」里自动更新器条目补前端按钮已完成；「已知未完成」更新：e2e 6/6→7/7，更新器剩余待做为 Secret + `includeUpdaterJson`。
- STATUS.md — 追加 PUSH-34 一节，更新下一步最优先。

不列入清单（不推）：PUSH-34 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 55 个全过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 10）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过；`npm run test:e2e` 7/7 通过（新增检查更新浏览器预览断言）。本轮无 Rust 代码改动；`cargo` 不在默认 PATH，需用 `~/.cargo/bin/cargo`；Tauri dev 链接库本轮没丢，无需重装。

未做（留待下一步）：`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户把 `~/.tauri/agent-cut-updater.key` 内容贴进仓库 Secrets；Secret 加好后把工作流三处 `includeUpdaterJson` 改 `true`，再打 tag 验证 `latest.json` 与 `.sig` 产出；真机 Tauri 内点按检查更新尚未验证（需等 Secret + `latest.json` 就绪后才能真测到“有更新”分支）。
