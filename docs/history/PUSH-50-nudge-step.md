# PUSH-50 — 微调步进可配（批量条下拉框 0.1 / 0.5 / 1 秒，微调按钮步进、文案与置灰边界跟着变）

功能名：微调步进可配：片段表上方批量条新增步进下拉框，改后全部微调按钮按新步进加减时长

commit message 建议：`feat(frontend): 微调步进可配（0.1 / 0.5 / 1 秒）`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做十五件事”补为“做十六件事”并加第 16 条，第 15 条改述为“按当前微调步进加减”；新增模块级 `nudgeStep = 0.5`（批量条下拉框可改）；批量条新增步进下拉框 `#nudge-step-select`（0.1 / 0.5 / 1 秒，默认 0.5 秒，复用批量条 `.row` 布局）；`renderClips()` 里微调按钮的 `data-step`、文案（−0.1s / +1s 等）与「−」置灰条件（`c.duration <= nudgeStep`）全部改读 `nudgeStep`；`wireEvents()` 新增下拉框 change 监听：白名单校验（0.1 / 0.5 / 1）后更新 `nudgeStep` 并重建片段表，非法值不做任何事；点击委托注释里的「−0.5s / +0.5s」同步改成「−步进 / +步进」。`nudgeClipDuration()` 未改：加减后仍四舍五入到 0.1 秒，三个步进都是 0.1 的倍数，不会出浮点尾巴；步进只影响微调按钮，不影响批量设置、批量缩放与轨道拖拽。
- apps/agent-cut/e2e/interaction.mjs — 文件头“十二件事”补为“十三件事”并加第 13 条；新增第 16 项测试（放最后，微调测试之后）：示例时间线经拖拽/换位/移除/复制/转场/批量/分割/缩放/微调后剩 5 个片段（2/1/0.5/2/2 秒）、总时长 6.0 秒，步进改 1 秒后第 2 行按钮文案变「+1s」、第 3 行「−1s」置灰（0.5 ≤ 1），+1s 后时长 1 → 2、总时长 6.0 → 7.0 秒，−1s 改回；步进改 0.1 秒后第 3 行「−0.1s」恢复可用（0.5 > 0.1），+0.1s 后时长 1 → 1.1、总时长 6.0 → 6.1 秒，−0.1s 改回；最后步进恢复 0.5 秒。
- CHANGELOG.md — 「新增」补微调步进可配条目；无头交互测试条目 15/15→16/16。
- STATUS.md — 追加 PUSH-50 一节；下一步更新为：dev 预发布需重打 + 真机验证 + 再下一个功能待定。

不列入清单（不推）：PUSH-50 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 16/16 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段、转场时长编辑、批量设置片段时长、中点分割片段、批量缩放片段时长、片段时长微调、微调步进可配）。新测试首跑即通过。

远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，main 最新提交 83b6e066（PUSH-49），pushed_at 2026-11-29T00:34:53Z；0 个 open issue。注意：`github.py api GET /repos/lwpk110/agent-cut/commits` 本轮返回 403，改用 `list-commits` 核查通过；`api` 子命令对该路径的 403 原因未查明，不影响 push-files。

未做（留待下一步）：dev 预发布需再打一次 v0.1.0-dev 把步进选择带进去；真机验证——桌面端打开打包好的应用实际点按步进下拉框与微调按钮；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
