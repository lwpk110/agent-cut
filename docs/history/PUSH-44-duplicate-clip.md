# PUSH-44 — 复制片段（片段表每行「复制」按钮）

功能名：复制片段：片段表每行「复制」按钮，点后把该片段原样克隆一份插在它之后

commit message 建议：`feat(frontend): 复制片段到时间线`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做九件事”补为“做十件事”并加第 10 条；「操作」列宽 132px→180px；`renderClips()` 每行加「复制」按钮（`data-dup-clip`，`.mini` 紧凑样式）；新增 `duplicateClipInTimeline(index)`：先停预览再浅拷贝克隆插到原片段之后，刷新片段表、总时长、轨道并触发重校验，序号非法不做任何事；`clip-rows` click 事件委托在换位与移除之间处理 `[data-dup-clip]`。
- apps/agent-cut/e2e/interaction.mjs — 新增第 10 项测试（放最后，移除测试之后）：示例时间线经移除剩 3 个片段后，点第 2 个片段复制，断言片段行 3 → 4、第 2、3 行素材相同、总时长 8.0 → 10.5 秒（多计一个 0.5 秒转场重叠，动态读数）、信息区同步为“4 个片段”；文件头列表补第 7 条。
- CHANGELOG.md — 「新增」补复制片段条目；无头交互测试条目 9/9→10/10，更新器条目 9/9→10/10。
- STATUS.md — 追加 PUSH-44 一节；下一步最优先第 4 条更新为：v0.1.0-dev 已重打到 5c81e81c（Release run 46176477923 与 CI run 46176426636 均成功，2026-11-29 03:26 核查），复制已完成，下一项为再打 dev 预发布 + 真机验证。

不列入清单（不推）：PUSH-44 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 10/10 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段）。

远程核查（本轮 03:26）：v0.1.0-dev 预发布已含 PUSH-43——tag 指向 5c81e81c，Release run 46176477923 与 CI run 46176426636 均 completed success，7 个产物齐全；0 个 open issue。

未做（留待下一步）：dev 预发布产物还是 PUSH-43 的版本，需再打一次 v0.1.0-dev 把复制带进去；真机验证——桌面端打开打包好的应用实际点按「复制」；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
