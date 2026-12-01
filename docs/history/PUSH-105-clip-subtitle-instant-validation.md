# PUSH-105 — 片段时长与字幕起止即时校验

- 时间：2026-12-01 16:26 轮
- 提交：453c0285（功能提交）+ f5a1dff6（清单同步提交）+ 9600b048（发版结论补充提交）+ 8f679fec（清单勘误提交，补补充提交 SHA）。
- 发版：v0.1.0-dev 已重打到 f5a1dff6（tag 已验证；旧 Release id 464425047 与 tag 已删）；Release run 46607987112 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run 46607948954（f5a1dff6）、46607884258（453c0285）均 completed SUCCESS；新 Release id 464485021，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 16:48 核查）。仓库共 194 个提交（分页 recount：100 + 94，含本勘误提交）。
- 目标：修掉 PUSH-104 清单记下的“片段时长 / 字幕起止等其他行内
  输入框的即时校验不在本轮范围”——即时校验从转场时长（PUSH-103
  / 104）扩展到片段表时长输入与字幕起止输入，与转场时长同一模式：
  输入时即时红框 + 行内中文原因，非法值失焦时不提交、恢复改前值。

## 设计决定

- 规则与后端 `validate` 同源，不自创规则：
  - 片段时长：只要求 > 0（后端 `TimelineError::BadClipDuration`、
    前端 `validateLocally` 都只有这一条）。60 秒不是校验规则，
    只是前端微调按钮 / 拖拽的上限——61 秒的片段从文件加载进来
    照常校验通过，所以即时校验也不设上限（61 秒断言为合法）。
  - 字幕起止：开始 ≥ 0、开始 < 结束、结束 ≤ 总时长（后端
    `TimelineError::BadSubtitle` 同规则）。
- 原因文案带具体秒数（PUSH-104 同款做法）：字幕开始 ≥ 结束时
  `字幕开始时间（5 秒）必须小于结束时间（3 秒）`，结束超总时长
  时 `字幕结束时间（12 秒）不能超出总时长（10.5 秒）`，秒数用既有
  `formatSecsNum` / `formatSecs` 格式化（去尾零）；片段时长原因
  就是 `片段时长必须大于 0`（输入框里已显示当前值，不再重复）。
- `validateClipDuration` / `validateSubtitleRange` 是唯二改规则的
  地方：两个纯函数都在 `timeline.ts`，与 `validateTransitionDuration`
  并列；失焦回滚的 `findInvalidChangedClipDuration` /
  `findInvalidChangedSubtitleRange` 与 PUSH-103 的
  `findInvalidChangedTransitionDuration` 同模式（逐条比对改前 / 改
  后，只拦改过且新值非法的那条；长度变了——增 / 删片段或字幕——
  时返回 null，不拦别的编辑）。后端 `validate` 规则不动。
- 字幕行两个输入框共用一个原因：一行只有一个 `.field-hint` 提示
  位，非法时起止两框同时红框 + `aria-invalid`，原因写在同一处。
  正在打的字以 DOM 值为准（非数字时回落到时间线里的值、不误报，
  比如清空起框重输时不闪一条假报错）。
- `setDurationHint` 的提示位查找通用化：最近的 `.sub-row`，没有
  时取最近的 `<tr>`（片段表行在 `<tr>` 里）——转场行 / 字幕行行
  为不变。

## 改了什么

- `apps/agent-cut/src/timeline.ts`（+42/−0）：新增纯函数
  `validateClipDuration`（> 0 才合法）与 `validateSubtitleRange`
  （开始 ≥ 0、开始 < 结束、结束 ≤ 总时长，非法原因带具体秒数）。
- `apps/agent-cut/src/main.ts`（+98/−12）：
  - `setDurationHint` 提示位查找改为 `.sub-row` 或 `<tr>`（PUSH-105
    通用化）。
  - 新增 `refreshClipDurationHints` / `refreshSubtitleRangeHints`
    （逐行按当前输入值刷新提示；字幕行两框同标红）与
    `findInvalidChangedClipDuration` /
    `findInvalidChangedSubtitleRange`（失焦回滚用）。
  - `renderClips`：时长格加 `<span class="field-hint"></span>`，
    重建后调 `refreshClipDurationHints()`；`renderSubtitles`：结束
    输入后加 `<span class="field-hint"></span>`，重建后调
    `refreshSubtitleRangeHints()`。
  - 片段表 `input` 事件：改时长后调 `refreshClipDurationHints()`；
    字幕行 `input` 事件：改起止后调 `refreshSubtitleRangeHints()`。
  - `commitPendingEdit`：转场时长回滚检查之后，加片段时长与字幕
    起止两道回滚检查（非法时 `showEditRejection` + `applySnapshot(before)`，
    不发命令；浏览器预览与 Tauri 接管都走这里）。
  - import 增加 `validateClipDuration` / `validateSubtitleRange`。
- `apps/agent-cut/e2e/timeline-format.mjs`（+52/−3）：第 51 项新增
  断言——片段时长 3 好（3、0.001、61 秒合法）3 坏（0、−1、NaN；
  61 秒合法，确认无上限）；字幕起止 2 好（0–3、9–10.5）5 坏
  （开始为负、开始 ≥ 结束 ×2、结束超总时长、非数字），并与
  `validateLocally` 对照（非法起止整条校验报错、合法起止通过）。
- `apps/agent-cut/e2e/interaction.mjs`（+173/−1）：第 33 项新增
  4 条断言——A 片段 1 输 0 即时红框 + 提示、改回 3 秒后提示清空；
  B 再输 0 后失焦不提交、恢复 3 秒并提示被拒绝、总时长仍 10.5 秒；
  C 字幕 1 开始输 5 秒（结束 3 秒）即时提示、两框都红框，改回 0 秒
  后提示清空；D 字幕 4 结束输 12 秒即时提示不能超出总时长（10.5 秒），
  失焦后恢复 10.5 秒并提示被拒绝、总时长仍 10.5 秒。
- `docs/TIMELINE.md`（+13/−0）：转场时长即时校验一段后补一段——
  片段时长与字幕起止即时校验的规则、提示位与失焦回滚。
- `CHANGELOG.md` / `STATUS.md`：（清单同步提交里更新，见下）

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P0 后续：不动。
- 批量改时长 / 批量平移字幕等批量输入框的即时校验：不在本轮范围
  （批量操作是点按钮才提交、提交时已有整批拒绝与原因提示，与行
  内输入的“打字中途”场景不同）。

## 已知限制（本轮发现，记下来不修）

- 无新增。PUSH-104 记下的“片段时长 / 字幕起止等其他行内输入框的
  即时校验不在本轮范围”一条本轮已修掉。
- 其余已知限制见 STATUS.md。

## 验证

- `cargo fmt --check` 通过；`cargo clippy --workspace --all-targets`
  干净；`cargo test --workspace`：core 185/185（零改动重跑）、MCP
  29 单元 + 1 stdio（零改动重跑）、Tauri 19/19（零改动重跑）；
  `npm run build` 通过；前端断言 51/51（第 51 项新增）；
  e2e 56/56（第 33 项新增 4 条断言，一次通过）。
- 覆盖的场景：纯函数（片段时长 61 秒合法、字幕三类非法原因各带
  具体秒数、与 `validateLocally` 一致）；真实浏览器里片段输 0
  即时提示、失焦回滚 3 秒，字幕开始输 5 秒即时提示（两框红框）、
  结束输 12 秒失焦回滚 10.5 秒；改回合法值后提示清空、总时长不变。
- 发版：待填。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
