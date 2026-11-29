# PUSH-43 — 片段上下移动（片段表每行 ↑ / ↓ 换位）

功能名：片段上下移动：片段表每行 ↑ / ↓ 按钮，点后与相邻片段换位

commit message 建议：`feat(frontend): 片段上下移动换位`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做八件事”补为“做九件事”并加第 9 条；「操作」列宽 64px→132px；`renderClips()` 每行加 ↑ / ↓ 按钮（`data-move-clip` + `data-dir`，首行 ↑ 与末行 ↓ 置灰，`.mini` 紧凑样式），`timeline.clips` 先取局部变量 `clips` 再进 `.map` 闭包（否则 tsc 报 timeline 可能为 null）；新增 `moveClipInTimeline(index, dir)`：先停预览再与相邻片段交换，刷新片段表、总时长、轨道并触发重校验，边界与非法序号不做任何事；`clip-rows` click 事件委托先处理 `[data-move-clip]` 再处理 `[data-del-clip]`。
- apps/agent-cut/src/style.css — 新增 `button.mini`（4px 8px、12px）与 `#clip-rows td:last-child { white-space: nowrap; }`，操作单元格三个按钮不换行。
- apps/agent-cut/e2e/interaction.mjs — 新增第 9 项测试（放移除测试之前，预览测试假定 4 个片段）：点第 2 个片段「上移」，断言第 1、2 行素材互换、总时长 11.5 秒不变、信息区仍为“4 个片段”、首行 ↑ 与末行 ↓ 均置灰；文件头“四件事”列表补第 6 条。
- CHANGELOG.md — 「新增」补片段上下移动条目；无头交互测试条目 8/8→9/9，更新器条目 8/8→9/9。
- STATUS.md — 追加 PUSH-43 一节；下一步最优先第 4 条更新为：v0.1.0-dev 已重打到 be79e50d（run 46171265355 成功），换位已完成，下一项为再打 dev 预发布 + 真机验证。

不列入清单（不推）：PUSH-43 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过（首跑 tsc 报错 TS18047：`.map` 闭包里 `timeline` 可能为 null，改为局部变量 `clips` 后通过）；`npm run test:e2e` 9/9 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段）。移除测试本轮移除了经拖拽改成 4 秒的片段，总时长 11.5 → 8.0 秒，动态读数断言通过。

未做（留待下一步）：dev 预发布产物还是 PUSH-42 的版本，需再打一次 v0.1.0-dev 把换位带进去；真机验证——桌面端打开打包好的应用实际点按「上移/下移」；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
