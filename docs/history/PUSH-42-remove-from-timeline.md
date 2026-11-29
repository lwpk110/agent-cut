# PUSH-42 — 从时间线移除片段（片段表每行一个「移除」按钮）

功能名：从时间线移除片段：片段表每行一个「移除」按钮，点后从 clips 移除并重算总时长、重校验

commit message 建议：`feat(frontend): 从时间线移除片段`

涉及文件：

- apps/agent-cut/src/main.ts — 片段表头新增「操作」列；`renderClips()` 每行加 `<button class="del" data-del-clip>`（复用字幕删除的 `.del` 样式），空态 `colspan` 4→5；新增 `removeClipFromTimeline(index)`：先停预览（预览按序号推进，删片段会错位），再 `splice`，刷新片段表、总时长（经 `renderMeta`）、轨道并触发重校验，序号非法时不做任何事；`clip-rows` 上加 click 事件委托（与字幕删除同一模式）；文件头注释“做六件事”早已过时（实际已列 7 条），补为“做八件事”并加第 8 条说明移除逻辑。
- apps/agent-cut/e2e/interaction.mjs — 新增第 5 项测试（放最后，预览测试假定 4 个片段）：点第 2 个片段的「移除」，断言片段行 4 → 3、总时长 11.5 → 9.0 秒、信息区同步为“3 个片段”；注释说明期望 9.0 而非 8.5 的原因（总时长只计前 n−1 个转场重叠，删片段后第 3 个 0.5 秒转场不再计入）。
- CHANGELOG.md — 「新增」补从时间线移除片段条目；无头交互测试条目 6/6→8/8，更新器条目 7/7→8/8。
- STATUS.md — 追加 PUSH-42 一节；下一步最优先第 4 条更新为移除按钮已完成，下一项为重新打 dev 预发布 + 真机验证。

不列入清单（不推）：PUSH-42 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 8/8 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、从时间线移除片段）。新测试首跑曾失败：按“总时长减 3.0 秒”预期 8.5 秒，实际 9.0 秒——是测试预期错了（总时长只计前 n−1 个转场重叠，删片段后少计一个 0.5 秒转场），代码行为正确；修正预期并加注释后重跑 8/8 通过。

未做（留待下一步）：真机验证——桌面端打开打包好的应用实际点按「移除」（dev 预发布产物还是 PUSH-41 之前的旧界面，需重新打包发版后）；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。注意：另一路并行工作在 2026-11-29 把 v0.1.0-dev 重新发版（tag 重指 fbe04999，run 46169117093 进行中），新界面已在发版路上，本轮改动尚未进任何 Release。
