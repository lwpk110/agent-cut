# PUSH-53 — 更新器产物缺失根因修复：tauri.conf.json 加 createUpdaterArtifacts: true

功能名：更新器产物缺失根因修复：打包器加 `createUpdaterArtifacts: true` 才会生成 `.sig`

commit message 建议：`fix(updater): tauri.conf.json 加 createUpdaterArtifacts 生成签名产物`

涉及文件：

- apps/agent-cut/src-tauri/tauri.conf.json — `bundle` 加 `"createUpdaterArtifacts": true`（一行）。
- docs/RELEASE.md — 更新器准备第 4 步更正（`includeUpdaterJson` 只让 tauri-action 拼装上传 `latest.json`，本身不产生签名文件；旧说法“`tauri build` 才会产出 `.sig` 与 `latest.json`”是错的）；新增第 5 步（`createUpdaterArtifacts: true`，附根因与三路日志证据）；「目前状态」五步全部完成，待验证改为本地构建 + 下次发版核查。
- CHANGELOG.md — 「新增」补根因与修复条目。
- STATUS.md — 追加 PUSH-53 一节。

不列入清单（不推）：PUSH-53 清单本身；`target/`（本地构建产物）、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）；`/tmp/fetch-logs*.py` 与 `/tmp/logs-*.txt`（本次拉取 CI 日志用的临时脚本与日志，不进仓库）。

根因（PUSH-51 发版构建跑完才暴露）：Release v0.1.0-dev（id 462019879，target cf4ea7c2）只有 7 个安装包，没有 `latest.json` 与 `.sig`。拉取三路构建日志（job 141200696242 / 141200696233 / 141200696262）查实：密钥已配（三路日志都印着“更新器签名密钥：已配置”）、`includeUpdaterJson: true` 已生效，但打包阶段没有任何签名动作，`target/release/bundle/` 下一个 `.sig` 都没有；tauri-action 随后报 `Signature not found for the updater JSON. Skipping upload...`。读 tauri-action 源码确认链路：`build.ts` 的 `getArtifacts` 按构造路径列出 `.sig` 文件再用 `existsSync` 过滤——文件不存在就被滤掉；`upload-version-json.ts` 里 `signatureFiles` 为空时直接 warning 跳过，不让构建失败。读 Tauri v2 官方更新器文档确认：`bundle.createUpdaterArtifacts` 设 `true` 才告诉打包器生成更新器产物；我们的 `tauri.conf.json` 的 `bundle` 里没有这一项（只有 active / category / icon / longDescription / resources / shortDescription / targets）。所以缺的是这一项，不是密钥、不是工作流。

验证：`tauri.conf.json` 经 JSON 解析核对（`bundle.createUpdaterArtifacts = true`，`plugins.updater` 的 endpoints 与 pubkey 未动）；本地 `tauri build`（增量构建，6 分 07 秒，`TAURI_SIGNING_PRIVATE_KEY` 取本机 `~/.tauri/agent-cut-updater.key` 路径）跑完明确印出 `Finished 3 updater signatures`，`target/release/bundle/` 下新增 `.deb.sig`（432 字节）、`.rpm.sig`（436 字节）、`.AppImage.sig`（440 字节）；随后用 minisign-verify 同款算法（BLAKE2b-512 预哈希 + Ed25519，另验全局签名；“ED”为预哈希模式标识，不是写错）离线验签：3 个 `.sig` 全部通过，key_id `e54ef65b178910c1` 与 `tauri.conf.json` 里的公钥一致。v2 模式下 Linux 更新器产物是 AppImage + AppImage.sig（没有 `.tar.gz`，那是 v1 兼容模式的东西）。随后把 v0.1.0-dev 重打到 PUSH-53 的新提交，发版构建跑完再核查 Release 里是否同时有 `latest.json` 与 `.sig`。

环境修复：本轮本地构建前 Tauri dev 包又丢了（环境重启后第五次复发）；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev、libdbus-1-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级，`apt-get download libzstd-dev` 后改 `Depends: libzstd1 (>= 1.5.5)` 再 `dpkg -i`），临时解包目录已删。

未做（留待下一步）：本地构建已确认产出 `.sig` 且离线验签通过；发版构建跑完后核查 Release 里是否同时有 `latest.json` 与 `.sig`（PUSH-53 的 dev 预发布重打在本轮做）；在真机 Tauri 应用内点按验证检查更新全流程（用户已决定跳过真机验证卡点，此处仅指有真机时可做的验证，不再列为卡点）；再下一个功能待定（转场类型选择，或字幕按片段边界对齐）。
