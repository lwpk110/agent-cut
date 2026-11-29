# PUSH-48 — 批量缩放片段时长（批量条新增倍数输入 +「按比例缩放」按钮，全部片段时长乘以倍数）

功能名：批量缩放片段时长：片段表上方批量条新增倍数输入与「按比例缩放」按钮，点后把全部片段的 duration 都乘以该倍数（四舍五入到 0.1 秒）

commit message 建议：`feat(frontend): 批量缩放片段时长`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做十三件事”补为“做十四件事”并加第 14 条；批量条新增倍数输入 `#batch-scale-input`（number，min 0.1，step 0.1，默认 1）与「按比例缩放」按钮 `#batch-scale-btn`（`.mini` 紧凑样式，复用批量条 `.row` 布局）；新增 `scaleAllClipDurations()`：倍数 ≤ 0 或非数字时只在 `#batch-msg` 提示“请输入大于 0 的缩放倍数。”不做任何事；缩放后四舍五入到 0.1 秒；若有片段会被缩到 0 秒则整批拒绝并提示换更大的倍数；合法时先停预览（预览按序号推进，改时长会错位），再逐个改时长，刷新片段表、总时长、轨道并触发重校验；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己改转场，这里不自动改转场；`wireEvents()` 里给按钮接 click。
- apps/agent-cut/e2e/interaction.mjs — 文件头“十件事”补为“十一件事”并加第 11 条；新增第 14 项测试（放最后，分割测试之后）：填倍数 0.5 点「按比例缩放」，行数不变、每行时长都变成原来一半（四舍五入到 0.1 秒）、总时长按“各片段时长之和 − 转场重叠”同步变化，信息区同步更新；再填 0 点按钮，总时长不变并给出“大于 0”提示（动态读数断言）。
- CHANGELOG.md — 「新增」补批量缩放片段时长条目；无头交互测试条目 13/13→14/14。
- STATUS.md — 追加 PUSH-48 一节；下一步更新为：dev 预发布需重打 + 真机验证 + 再下一个功能待定。

不列入清单（不推）：PUSH-48 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 14/14 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段、转场时长编辑、批量设置片段时长、中点分割片段、批量缩放片段时长）。新测试首跑即通过：5 个片段 4/2/2/4/4 秒、总时长 14.5 秒，倍数 0.5 缩放后 2/1/1/2/2、总时长 6.5 秒（转场仍只计 3 个 0.5 秒重叠）。

远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，main 最新提交 526f0331（PUSH-47）；v0.1.0-dev 预发布 tag 指向 526f0331，Release run 46197076676 与 CI run 46197031966 均 completed success，Pre-release，7 个产物齐全；0 个 open issue。

未做（留待下一步）：dev 预发布需再打一次 v0.1.0-dev 把缩放带进去；真机验证——桌面端打开打包好的应用实际点按缩放按钮；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
