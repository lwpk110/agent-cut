# PUSH-103 — 转场时长输入框即时范围校验

- 时间：2026-12-01 14:26 轮
- 提交：dcb4dd7c（功能提交）+ 7f3f1943（清单同步提交）+ 5eb2fc4b（发版结论补充提交）。
- 发版：v0.1.0-dev 已重打到 7f3f1943（tag 已验证；旧 Release id 464341158 与 tag 已删）；Release run 46592570491 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run 46592535878（7f3f1943）、46592286247（dcb4dd7c）均 completed SUCCESS；新 Release id 464383252，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 14:58 核查）。仓库共 184 个提交（分页 recount：100 + 84，含本勘误提交）。
- 目标：修掉 PUSH-99 清单记下、PUSH-102 清单重申的已知限制——
  三处转场时长输入框（新建行、已有转场边界行、休眠行）都没有即
  时范围校验：填了非法值只在点添加 / 失焦提交时被后端 `validate`
  / 本地镜像拒绝，行内输入仍实时改本地值。本轮让三处输入框输入
  时立即判断、行内即时提示，新建行非法时「＋ 添加转场」按钮禁
  用，已有转场行 / 休眠行非法值失焦时不提交、恢复改前值并提示。

## 设计决定

- 校验逻辑抽成 `timeline.ts` 的纯函数
  `validateTransitionDuration(t, left, right, duration)`：时长
  必须 > 0 且短于它连接的两片中较短一片，非法返回中文原因
  （`转场时长必须大于 0 且小于相邻片段时长`，与既有镜像文案一
  致）、合法返回 null；未知 id 对返回“没有连接片段”。与后端
  `validate` 的时长规则同源；休眠行按它连接的两片算，新建行按
  边界两片算。`addTransition` 与 `setTransitionDurationByIds`
  改走它（两处原先各自写的同一条判断并进来，规则只有一份；拒
  绝文案与行为不变——非法时长仍拒绝、时间线不动）。
- 行内提示不重建输入行：三处时长输入框旁各加一个空
  `.field-hint` 提示位（`renderTransitions` 出行时就带上）；
  `refreshTransitionDurationHints()` 在 input 事件里与
  `renderTransitions` 末尾调用，逐行按当前输入值算，只改提示位
  文字、输入框 `invalid` 红框与 `aria-invalid`、新建行按钮的置
  灰——不碰输入行本身，不丢打字焦点（PUSH-102 的教训）。重建后
  也刷一次：已填非法值的行一出现就有提示，不用等下一次输入。
- 新建行时长输入以前没有 input 分支（只在点添加时读值）：新增
  分支只刷提示、不写时间线（还没有对应的转场可写）；非法时同
  行「＋ 添加转场」按钮同步禁用，点按无事发生；改回合法值后按
  钮恢复。旧行为“点添加被后端拒绝”已被按钮禁用取代——e2e 第
  30 项首条断言按新行为改写（见下）。
- 失焦回滚走 `commitPendingEdit` 的既有回滚模式：
  `findInvalidChangedTransitionDuration(before, after)` 在差量发
  命令之前检查——本次行内编辑里改过的转场时长若非法，直接
  `showEditRejection` + `applySnapshot(before)`，不发命令；与后
  端拒绝的回滚（同一函数里原有的分支）同一模式。检查放在差量
  计算之前、JSON 相等判断之后，所以浏览器预览（本地快照栈）与
  Tauri 接管都走这里；没改过转场时长时返回 null，不影响其他行
  内编辑（标题 / 片段时长 / 字幕等照常提交）。
- 后端 `validate` 规则不动：真正提交仍走后端 `validate` / 本地
  镜像；即时校验只是前端提前提示，不是第二套规则。

## 改了什么

- `apps/agent-cut/src/timeline.ts`（+38/−9）：新增
  `validateTransitionDuration` 纯函数；`addTransition` 与
  `setTransitionDurationByIds` 的时长判断改走它（文案与行为不
  变）。
- `apps/agent-cut/src/main.ts`（+95/−1）：三处转场行各加
  `<span class="field-hint"></span>` 提示位；新增
  `setDurationHint` / `refreshTransitionDurationHints` /
  `findInvalidChangedTransitionDuration` 三个函数；
  `renderTransitions` 末尾刷一次即时提示；转场时长 input 事件
  委托新增新建行分支（只刷提示、不写时间线），已有转场行 / 休
  眠行分支输入后同样刷提示；`commitPendingEdit` 在发命令前先
  查非法转场时长，非法时直接回滚、不发命令。
- `apps/agent-cut/src/style.css`（+2/−0）：`.field-hint` 用
  `--bad` 红色 12px，空时 `display: none`（不占行高）。
- `apps/agent-cut/e2e/timeline-format.mjs`（+57/−1）：新增第 50
  项（纯函数覆盖：三片 [4, 2, 3] 秒、转场 a→b / b→c；合法 0.5 /
  1.9 返回 null，0 / 负数 / 等于较短一片 2 秒 / 长于 2 秒 / NaN
  返回中文原因，未知 id 返回“没有连接片段”；b 移到末尾成休眠
  对后仍按它连接的两片算；`addTransition` /
  `setTransitionDurationByIds` 的拒绝文案与即时校验一致）。
- `apps/agent-cut/e2e/interaction.mjs`（+208/−11）：新增第 32
  项 4 条断言（浏览器预览下真实点按：A. 已有转场行输 3 秒即时
  红框 + 提示、改回 0.5 秒后提示清空；B. 再输 3 秒后失焦，不提
  交、恢复 0.5 秒并提示被拒绝、总时长仍 10.5 秒；C. 删第 2 条转
  场后新建行输 3 秒提示出现、添加按钮禁用且点按无效，改回 0.5
  秒后按钮恢复、点添加回到 10.5 秒；D. 把第 2 个片段下移成
  [a, c, b, d]，首行休眠时长输 99 秒即时提示，失焦后恢复 0.5
  秒并提示被拒绝、总时长仍 12 秒；一次通过）。第 30 项首条断言
  按新行为改写（非法时长不再是“点添加被拒绝”，而是即时提示 +
  按钮禁用且点按无效；其余两条断言不动）。第 32 项失焦用
  blur + 显式派发 change 事件模拟——实测这台 Firefox 上程序
  改值后 blur() 不触发 change（change 计数为 0），与既有 hex
  测试（第 25–27 项）同一模式；真人打字改值后失焦时浏览器自会
  触发 change，不受影响。
- `docs/TIMELINE.md`（+11/−0）：转场一节新增“转场时长即时校验”
  一段（规则、提示位、按钮禁用、失焦回滚、纯函数与后端规则的关
  系）；添加 / 删除转场一段末尾加一句指向。
- `CHANGELOG.md` / `STATUS.md`：（清单同步提交里更新，见下）

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P0 后续：不动。
- 片段时长 / 字幕起止等其他行内输入框的即时校验：不在本轮范
  围，只做了转场时长三处。

## 已知限制（本轮发现，记下来不修）

- 即时提示的上限文案不带具体秒数：提示只说“须大于 0 且小于相邻
  片段时长”，没说较短一片是几秒（`validateTransitionDuration`
  只返回原因、不返回上限值）；用户须自己看相邻片段时长。
- 新建行按钮禁用后，旧的“点添加被后端拒绝”路径走不到了：新建
  行非法时长现在拦在按钮上，`addTransitionToTimeline` 里的后
  端拒绝分支只对程序改值等绕开按钮的情况才生效。
- 其余已知限制见 STATUS.md（PUSH-99 记下的“新建时长输入框没有
  即时范围校验”一条本轮已修掉，从 STATUS.md 已知限制里删掉）。

## 验证

- `cargo fmt --check` 通过；`cargo clippy --workspace --all-targets`
  干净；`cargo test --workspace`：core 185/185（零改动重跑）、MCP
  29 单元 + 1 stdio（零改动重跑）、Tauri 19/19（零改动重跑；开发
  库未丢失，`~/.tauri-libs/` 22 个链接仍在，无需恢复脚本）；
  `npm run build` 通过；前端断言 50/50（新增第 50 项）；
  e2e 52/52（新增第 32 项 4 条断言，一次通过；第 30 项首条断言按
  新行为改写后通过）。
- 覆盖的场景：纯函数合法 / 非法边界（0、负数、等于 / 长于较短一
  片、NaN、未知 id）与休眠对按连接两片算；三处输入框非法值即时
  提示、合法值无提示；新建按钮禁用 / 启用与禁用时点按无效；失
  焦回滚（已有转场行与休眠行）不提交、恢复改前值并提示；回滚后
  总时长不变；改回合法值后可正常添加。
- 本轮还发现并实测记录：这台 Firefox 上程序改值后 `blur()` 不触
  发 `change` 事件（第 32 项失焦因此用 blur + 显式派发 change 模
  拟，与既有 hex 测试同一模式）；真人打字改值后失焦不受影响。
- 发版：v0.1.0-dev 已重打到 7f3f1943（tag 已验证；旧 Release id 464341158 与 tag 已删）；Release run 46592570491 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run 46592535878（7f3f1943）、46592286247（dcb4dd7c）均 completed SUCCESS；新 Release id 464383252，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 14:58 核查）。仓库共 184 个提交（分页 recount：100 + 84，含本勘误提交）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
