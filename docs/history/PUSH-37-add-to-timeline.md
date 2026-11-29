# PUSH-37 — 一键加到时间线（媒体搜索结果与手机选择结果里的视频 / 图片可点按钮追加为时间线最后一个片段）

功能名：一键加到时间线：搜索结果与手机选择结果里的视频 / 图片点按钮即追加为当前时间线的最后一个片段，时长取 probe、无 probe 按类型默认（视频 5 秒、图片 3 秒）

commit message 建议：`feat(frontend): 一键加到时间线：搜索与手机选择结果里的视频/图片可追加为片段`

涉及文件：

- apps/agent-cut/src/timeline.ts — 新增纯函数 `defaultClipDuration(kind, probe)`：probe 带 ffprobe 时长（`duration_secs` > 0）就用它（保留 1 位小数），否则按类型默认视频 5 秒、图片 3 秒；音频与 unknown 返回 null，由调用方提示而不猜时长。
- apps/agent-cut/src/main.ts — 文件头注释补第 7 条；新增 `mediaNote` 状态；新增 `kindOfPath(path)`（按扩展名判断类型，与后端 `MediaKind::from_path` 同一份扩展名表）；新增 `addClipToTimeline(src, kind, probe)`：未加载时间线时返回提示不静默失败，音频/unknown 返回提示，成功后 push 片段并刷新片段表、总时长、轨道与重校验，返回“已把 xxx 加到时间线（第 N 个片段，X.X 秒）”；`renderMedia` 每行视频/图片加 `data-add-clip` 按钮，音频行显示“音频请用作 BGM”，列表上方显示 `mediaNote`；`renderPickResult` 本地路径条目按类型加 `data-add-pick` 按钮，音频提示用作 BGM、未识别类型（`.bin`）提示暂不能一键加到时间线；`runMediaSearch` 开始时清 `mediaNote`；`wireEvents` 增加 `media-result` 与 `pick-result` 的点击委托。
- CHANGELOG.md — 「新增」补一键加到时间线条目。
- STATUS.md — 追加 PUSH-37 一节，更新下一步最优先（去掉“一键加到时间线”，补 Dependabot #6 puppeteer-core 与“从时间线移除片段”按钮为可选下一步）。

不列入清单（不推）：PUSH-37 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`/tmp/cliptest/`（纯函数单编验证的临时产物）；`~/Android/android-ndk-r27c/`（本机环境，不进仓库）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`defaultClipDuration` 用 `tsc` 单编 `timeline.ts` 到 /tmp 后 node 断言 10/10 通过（视频默认 5、图片默认 3、probe 12.34→12.3、probe 0/负数/字符串/undefined 均回落默认、音频与 unknown 返回 null）；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 7/7 通过（本轮未新增 e2e 断言：浏览器预览下媒体搜索与手机选择本身不可用，按钮点按需在真机 Tauri 应用内验证）。

未做（留待下一步）：真机验证——桌面端打开打包好的应用实际点按“加到时间线”（搜索结果与手机选择结果两处），看片段是否追加、时长是否按 probe/默认值填对；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除；Dependabot Issue #4（vite 6.4.1→8.3.8）、#5（typescript 5.9.3→7.0.2）、#6（puppeteer-core 24.43.1→25.18.1）尚未处理。
