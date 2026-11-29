# PUSH-45 — 转场时长编辑（「转场 / 背景音乐」区每行可改时长）

功能名：转场时长编辑：转场列表里每个转场可直接改时长，改完总时长、轨道转场标记与校验即时更新

commit message 建议：`feat(frontend): 转场时长编辑`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做十件事”补为“做十一件事”并加第 11 条；「转场 / 背景音乐」区加 `<div id="transition-rows">` 与提示文案；`renderMeta()` 抽出 `renderExtraSummary()`（摘要文字单独更新）并新增 `renderTransitions()`（每个转场一行：类型只读、时长 number 输入 0.1 步进，无转场显示“无转场（片段之间直接硬切）”）；新增 `transition-rows` input 事件委托：改时长后调 `updateTotal()` + `renderTrack()` + `renderExtraSummary()` + `scheduleValidation()`，不重建输入行，避免打字中途丢焦点；转场时长校验沿用后端同规则（须小于相邻两片段时长），超限只报错、不静默截断。
- apps/agent-cut/e2e/interaction.mjs — 文件头“四件事”补为“八件事”并加第 8 条；新增第 11 项测试（放最后，复制测试之后）：改第 1 个转场 0.5 → 1 秒后总时长少 0.5 秒（动态读数断言），摘要与轨道标记同步为 1 秒；改成 3 秒（不小于相邻片段最短时长）时本地校验报“必须小于相邻片段时长”，改回 0.5 秒后总时长与校验都恢复。
- CHANGELOG.md — 「新增」补转场时长编辑条目；无头交互测试条目 10/10→11/11。
- STATUS.md — 追加 PUSH-45 一节；下一步最优先第 4 条更新为：v0.1.0-dev 已含 PUSH-44（tag 933ff8c3，run 46181729976 success，04:26 核查），转场编辑已完成，下一项为再打 dev 预发布 + 真机验证，再下一个功能二选一（批量改片段时长 / 分割片段）。

不列入清单（不推）：PUSH-45 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 11/11 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段、转场时长编辑）。首跑新测试曾因把改前总时长写死成 11.5 秒而超时失败，实为测试预期错了（移除测移除了 4 秒片段，复制后总时长是 10.5 秒），改成动态读数后重跑通过；代码本身无问题。

远程核查（本轮 04:26）：v0.1.0-dev 预发布已含 PUSH-44——tag 指向 933ff8c3，Release run 46181729976 completed success，7 个产物齐全；main 最新提交 933ff8c3；0 个 open issue。

未做（留待下一步）：dev 预发布产物还是 PUSH-44 的版本，需再打一次 v0.1.0-dev 把转场编辑带进去；真机验证——桌面端打开打包好的应用实际点按「转场时长」输入；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
