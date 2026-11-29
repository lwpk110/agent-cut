# PUSH-47 — 中点分割片段（片段表每行「分割」按钮，中点切成两段）

功能名：中点分割片段：片段表每行新增「分割」按钮，点后把该片段在中点切成两段（各为原时长一半，同一素材、字幕不变），后一段插在它之后

commit message 建议：`feat(frontend): 中点分割片段`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做十二件事”补为“做十三件事”并加第 13 条；片段表「操作」列每行加「分割」按钮（`data-split-clip`，`.mini` 紧凑样式，与移除/复制/换位同一事件委托模式，`#clip-rows td:last-child { white-space: nowrap; }` 已有，五按钮一行不换行，无需改样式）；新增 `splitClipInTimeline()`：先停预览（预览按序号推进，插片段会错位），再把原片段时长改成一半并把浅拷贝克隆插在它之后，刷新片段表、总时长、轨道并触发重校验；序号非法不做任何事；总时长不变（片段时长之和不变，转场列表不新增）；切后两段若不大于相邻转场时长，本地校验按后端同规则报错，由用户自己改转场，这里不自动改转场；`wireEvents()` 里给按钮接 click（同一事件委托分支）。
- apps/agent-cut/e2e/interaction.mjs — 文件头“九件事”补为“十件事”并加第 10 条；新增第 13 项测试（放最后，批量测试之后）：点第 2 个片段的「分割」，片段数 4 → 5，第 2、3 行素材相同、时长各为原时长一半，总时长不变，信息区同步更新（动态读数断言）。
- CHANGELOG.md — 「新增」补中点分割片段条目；无头交互测试条目 12/12→13/13。
- STATUS.md — 追加 PUSH-47 一节；下一步更新为：dev 预发布需重打 + 真机验证 + 再下一个功能：批量缩放时长（按比例统一缩放全部片段）。

不列入清单（不推）：PUSH-47 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 13/13 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段、转场时长编辑、批量设置片段时长、中点分割片段）。新测试首跑即通过：点第 2 个 4 秒片段分割后行数 4 → 5，第 2、3 行同为 su-wanqing 素材、时长 2/2 秒，总时长 14.5 秒不变。

实现小插曲：第一版 `splitClipInTimeline` 把 splice 写成插两份克隆又改原片段时长，会切成三段；已修正为先改原片段时长为一半、再插一份浅拷贝克隆，e2e 断言行数 5 覆盖了这个错误。

远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，pushed_at 2026-11-28T21:32:33Z（PUSH-46），0 个 open issue。

未做（留待下一步）：dev 预发布需再打一次 v0.1.0-dev 把分割带进去；真机验证——桌面端打开打包好的应用实际点按分割按钮；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
