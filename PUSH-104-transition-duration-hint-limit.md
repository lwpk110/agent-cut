# PUSH-104 — 转场时长即时提示带上限秒数

- 时间：2026-12-01 15:26 轮
- 提交：32e0ebab（功能提交）+ 99d5b969（清单同步提交）+ f377be41（发版结论补充提交）+ b7a07c36（清单勘误提交，补补充提交 SHA）。
- 发版：v0.1.0-dev 已重打到 99d5b969（tag 已验证；旧 Release id 464383252 与 tag 已删）；Release run 46599447402 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 14 分钟跑完）；CI run 46599381186（99d5b969）、46599200252（32e0ebab）均 completed SUCCESS；新 Release id 464425047，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 15:49 核查）。仓库共 189 个提交（分页 recount：100 + 89，含本勘误提交）。
- 目标：修掉 PUSH-103 清单记下的已知限制——即时提示的上限文案
  不带具体秒数（只说“须大于 0 且小于相邻片段时长”，用户须自己
  看相邻片段时长）。本轮让原因里带上限的具体秒数。

## 设计决定

- 文案定为 `转场时长必须大于 0 且小于相邻片段时长（上限 X 秒）`：
  保留旧文案的“小于相邻片段”子串（既有 e2e 第 30 / 32 项按该子
  串断言，不用改匹配逻辑），上限秒数追加在括号里；X 用既有
  `formatSecsNum` 格式化（最多 3 位小数、去尾零：2 → "2"，
  0.75 → "0.75"，不是 "0.750"）。
- 上限 = 两片中较短一片的时长（`Math.min`），与校验条件同源：
  原先 `duration >= left.duration || duration >= right.duration`
  的双条件改写成 `duration >= shorter`，规则不变、只有一份。
- `validateTransitionDuration` 是唯一改规则的地方：`addTransition`
  / `setTransitionDurationByIds` 共用它，拒绝文案自动带上限；
  失焦回滚提示（`findInvalidChangedTransitionDuration` 返回的原
  因，经 `showEditRejection` 显示）同样自动带上限。后端
  `validate` 规则不动。

## 改了什么

- `apps/agent-cut/src/timeline.ts`（+8/−9）：`validateTransitionDuration`
  取 `shorter = Math.min(两片时长)`，非法原因改为
  `转场时长必须大于 0 且小于相邻片段时长（上限 ${formatSecsNum(shorter)} 秒）`；
  校验条件收敛为 `duration >= shorter`；注释更新（PUSH-104）。
- `apps/agent-cut/e2e/timeline-format.mjs`（+23/−0）：第 50 项新增
  断言——a→b 非法 2 秒的精确文案（上限 2 秒）；b 移到末尾后 a→c
  上限是较短一片 c 的 3 秒（`/上限 3 秒/`）；小数上限去尾零
  （另建 [1.5, 0.75] 秒两片，非法 1 秒精确文案“上限 0.75 秒”，
  合法 0.5 秒返回 null）。
- `apps/agent-cut/e2e/interaction.mjs`（+9/−2）：第 30 项断言新建
  行非法 3 秒的提示同时含“上限 3 秒”（示例片段都是 3 秒）；第
  32 项 `hintHasRule32` 等待条件同样加“上限 3 秒”，三处行内提示
  （已有转场行 / 新建行 / 休眠行）都在真实浏览器里覆盖到。
- `docs/TIMELINE.md`（+4/−0）：转场时长即时校验一段补一句——原因
  里带上限的具体秒数（PUSH-104，小数去尾零），用户不用自己去看
  相邻片段时长。
- `CHANGELOG.md` / `STATUS.md`：（清单同步提交里更新，见下）

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P0 后续：不动。
- 片段时长 / 字幕起止等其他行内输入框的即时校验：不在本轮范围。

## 已知限制（本轮发现，记下来不修）

- 无新增。PUSH-103 记下的“即时提示上限文案不带具体秒数”一条本
  轮已修掉，从 STATUS.md 已知限制里删掉。
- 其余已知限制见 STATUS.md。

## 验证

- `cargo fmt --check` 通过；`cargo clippy --workspace --all-targets`
  干净；`cargo test --workspace`：core 185/185（零改动重跑）、MCP
  29 单元 + 1 stdio（零改动重跑）、Tauri 19/19（零改动重跑）；
  `npm run build` 通过；前端断言 50/50（第 50 项新增 4 条断言）；
  e2e 52/52（第 30 项断言强化、第 32 项等待条件强化，一次通过）。
- 覆盖的场景：纯函数精确文案（上限 2 秒）、不同上限（a→c 上限
  3 秒）、小数上限去尾零（0.75 秒）；三处输入框在真实浏览器里
  非法 3 秒即时提示“（上限 3 秒）”、失焦回滚提示同样带上限、
  总时长不变；改回合法值后可正常添加。
- 发版：待填。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
