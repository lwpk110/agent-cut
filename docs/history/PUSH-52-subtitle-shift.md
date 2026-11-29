# PUSH-52 — 字幕批量平移（整体前移 / 后移，超出总时长整批拒绝）

功能名：字幕批量平移：字幕区上方输入秒数，点「整体前移 / 后移」把全部字幕的 start / end 一起平移

commit message 建议：`feat(frontend): 字幕批量平移（整体前移 / 后移）`

涉及文件：

- apps/agent-cut/src/timeline.ts — 新增纯函数 `shiftSubtitles(subtitles, total, delta)`（前移传负值）：返回新数组不改原数组，结果四舍五入到 0.1 秒；整批拒绝、不静默截断：delta 不是有限非零数、没有字幕、平移后任一条字幕 start < 0 或 end > 总时长时返回 ok:false 并说明是哪一条、往哪边越界。
- apps/agent-cut/src/main.ts — 文件头注释“做十六件事”补为“做十七件事”并加第 17 条；引入 `shiftSubtitles`；字幕区上方新增批量条 `#subtitle-shift-bar`（秒数输入 `#subtitle-shift-input`，默认 1 秒，步进 0.1；「整体前移」`#shift-subtitles-back-btn`、「整体后移」`#shift-subtitles-forward-btn`、提示 `#subtitle-shift-msg`，复用批量条 `.row` 布局）；新增 `shiftAllSubtitles(dir)`：输入 ≤ 0 或非数字、无字幕、越界时整批拒绝只提示，成功后刷新字幕列表、信息区并触发重校验；字幕只影响字幕列表与校验，不影响预览的片段推进，所以不用先停预览（与字幕逐条编辑同一模式）；接线放在 `add-subtitle-btn` 监听之后。
- apps/agent-cut/e2e/interaction.mjs — 文件头“十三件事”补为“十四件事”并加第 14 条；新增第 17 项测试（放最后，微调步进测试之后）：重载示例时间线（4 条字幕 0–3 / 3–6 / 6–9 / 9–10.5，总时长 10.5 秒），先把第 1 条开始时间改成 1 秒腾出前移空间（示例字幕首条从 0 开始、末条到总时长，原样前移与后移都会被拒）；前移 1 秒后 4 条字幕开始 0/2/5/8、结束 2/5/8/9.5，后移 1 秒改回开始 1/3/6/9、结束 3/6/9/10.5；再后移 1 秒时第 4 条 end 到 11.5 > 10.5，整批拒绝、字幕不变并提示超出总时长；秒数填 0 点按只提示不改。
- CHANGELOG.md — 「新增」补字幕批量平移条目；无头交互测试条目 16/16→17/17。
- STATUS.md — 追加 PUSH-52 一节；下一步更新为：dev 预发布需重打（视 PUSH-51 的 Release run 是否已跑完）+ 真机验证已按用户决定跳过 + 再下一个功能待定。

不列入清单（不推）：PUSH-52 清单本身；`target/`、`node_modules/`、`dist/`、`out/`。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`shiftSubtitles` 纯函数 tsc 单编后 node 断言 11/11 通过（后移越界拒、前移越界拒、前移成功、后移改回、0.33 秒四舍五入、delta 0 拒、NaN 拒、无字幕拒、不改原数组、浮点尾巴四舍五入、整段字幕前移被拒）；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 17/17 通过（新测试首跑即通过）。

远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，main 最新提交 cf4ea7c2（PUSH-51）；dev 预发布 v0.1.0-dev 指向 cf4ea7c2，Pre-release，7 个产物；PUSH-51 的 Release run 46215888656 在本轮开始时仍 in_progress（发版构建进行中），PUSH-52 的 dev 预发布重打须等它跑完再做，避免删正在上传的 Release。

未做（留待下一步）：等 Release run 46215888656 跑完后，核查该 Release 是否产出 `latest.json` 与 `.sig`（PUSH-51 待验证项），再把 v0.1.0-dev 重打到 PUSH-52 的新提交；用户 2026-11-29 10:29 已决定跳过真机验证卡点，不再反复提；再下一个功能待定（转场类型选择，或字幕批量操作再补一条：按片段边界对齐字幕）。
