# PUSH-102 — 休眠转场在转场区可编辑可删

- 时间：2026-12-01 13:26 轮
- 提交：80a227d2（功能提交）+ 68a0f55b（清单同步提交）。
- 发版：v0.1.0-dev 已重打到 68a0f55b（tag 已验证；旧 Release id 464294281 与 tag 已删）；Release run 46585643433 completed SUCCESS（5 个 job 全 success，含 Build Android APK）；CI run 46585594854（68a0f55b）、46585571116（80a227d2）均 completed SUCCESS；新 Release id 464341158，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 14:01 核查）。仓库共 180 个提交（分页 recount：100 + 80，含本补充提交）。
- 目标：修掉 PUSH-101 记下的已知限制第一条——休眠转场在信息区
  可见（标“休眠”），但转场编辑区按边界出行的，没有边界的休眠
  对在转场区里没有行，不能在那里改类型 / 时长或删除；要删它只
  能删掉它连接的片段，或先把两片移回同轨相邻再删。本轮让休眠对
  在转场区里有自己的行，可改类型 / 时长、可删除。

## 设计决定

- 寻址方式：新增三个按片段 id 对寻址的命令，与现有按边界
  `index` 的四个转场命令（`set_transition_duration` /
  `set_transition_type` / `add_transition` / `remove_transition`）
  平行，不改现有命令的语义。新建转场仍走边界命令（新建要求两
  片同轨相邻，本来就有边界）；只有“改 / 删已有的休眠对”走
  by-ids 命令。`AddTransition` 不需要 by-ids 变体——没有边界的
  对不能新建（新建时两片须同轨相邻，即有边界）。
- 三个新 op（`Command` 枚举，`#[serde(tag = "op")]`，与 MCP
  `edit_apply` 的 JSON 字段一一对应）：
  - `set_transition_duration_by_ids{left, right, duration}`，op
    名 `set_transition_duration_by_ids`；
  - `set_transition_type_by_ids{left, right, type}`，op 名
    `set_transition_type_by_ids`；
  - `remove_transition_by_ids{left, right}`，op 名
    `remove_transition_by_ids`。
  语义：按 `left` / `right` 在 `transitions` 里找条目（与
  `transition_between` 同一对解析，只取可变引用），找不到拒绝；
  改时长 / 类型后走同样的最终 `validate`（时长须短于两片等，后
  端已有规则，休眠对的坏时长同样拒绝）；删除只删这一条。
  命令总数 33 → 36，`docs/ARCHITECTURE.md` 两处计数同步。
- MCP：`edit_apply` 是通用分发（`operations` 逐个
  `Command::from_json`、包成一个 `Batch` 交 core `apply()`），
  新变体自动覆盖，无需接线——已核实（新测试走
  `edit_apply_json` 直接通过）；只补工具描述里的操作列表（一句
  话说明：按片段 id 对寻址、用于没有边界的休眠转场）。
- 前端行：`renderTransitions()` 在边界行之后追加休眠行——对每条
  `transitionBoundary(tl, tr)` 为 `undefined` 的转场渲染一行，
  文案标“休眠转场（片段 a → b）”（a / b 用 `clipIndexById` 现
  算，1 起），带类型下拉框 + 时长输入（0.001 步进）+「删除」
  按钮。三处控件的 data 属性都用 left / right id 寻址
  （`data-dormant-left` / `data-dormant-right`），不用边界号、
  不用数组序号——数组序号随删 / 移变，id 对稳定。
- 本地降级：`timeline.ts` 新增 `setTransitionDurationByIds` /
  `setTransitionTypeByIds` / `removeTransitionByIds` 三个同规则
  镜像（找不到 id 对、时长 ≤ 0 或不短于两片、类型非法时返回中文
  原因、不改时间线）。`main.ts` 里改类型 / 删除的回落分支先在
  快照副本上探一次（与边界命令的 add / remove 同模式）；改时长
  走行内输入 + 差量提交，不经过镜像函数——与边界行同一模式
  （行内输入实时改本地值、失焦时 `diffTimelineCommands` 发命令；
  差量里休眠对的时长 / 类型改动同样发 by-ids 命令）。时长
  `setTransitionDurationByIds` 因此只在 `timeline.ts` 里定义、
  由前端断言覆盖，`main.ts` 不 import 它（`noUnusedLocals`）。
- 打字不丢焦点：休眠行时长 input 走现有的 input 事件委托（只
  改本地值、更新摘要，不重建输入行）；`renderTransitions` 只在
  结构变化（增 / 删 / 移片段、删转场）时重建，与边界行同一模式。
- 差量命令路径：`diffTimelineCommands` 里休眠对（`boundary ===
  undefined`）的时长 / 类型改动改走 by-ids op，不再跳过——之前
  的注释“行内输入也改不到它，这里直接跳过”已改写。
- 跨轨但全局相邻的对仍有边界（PUSH-101 的定义不变），走原来的
  边界行与边界命令；只有真正不相邻的对才进休眠行。core 测试夹
  具因此用移位（把 clip-2 移到末尾）造休眠对，而不是换轨——换轨
  不断边界，夹具初版用换轨写错了，`boundary_indexes` 返回
  `[0, 1, 2]` 而不是 `[2]`，已改成移位。

## 改了什么

- `crates/agent-cut-core/src/command.rs`（+218/−0）：新增三个
  Command 变体（`SetTransitionDurationByIds` /
  `SetTransitionTypeByIds` / `RemoveTransitionByIds`）与
  `Command::name()` 里三个 op 名映射；`apply_one` 里三个分支，
  按 id 对找条目、找不到拒绝，时长规则留给最终 `validate`。
  新增测试 `transition_by_ids_edits_dormant_pair`：四片三转场，
  移位造两条休眠对（边界只剩 1），改休眠对时长 0.5 → 1 秒（总时
  长仍 11.5 秒，只有 live 的 0.5 秒重叠计入）、改另一条休眠对
  类型为淡入黑场、删一条休眠对后其余两条原样不动、未知 id 三命
  令都拒绝且时间线不变、非法时长（3 秒 / 0 秒）被 `validate` 拒
  绝且时间线不变、三个新 op 从 MCP JSON 解析。
- `crates/agent-cut-mcp/src/lib.rs`（+53/−1）：工具描述里
  `edit_apply` 操作列表补三个新 op（一句话：按片段 id 对寻址、
  用于没有边界的休眠转场）；`edit_apply` 通用分发零改动（已核
  实新变体自动覆盖）。新增测试
  `edit_apply_edits_dormant_transition_by_ids`：批量时间线里把
  clip-1 移到末尾造两条休眠对，by-ids 改时长 1 秒 / 改类型淡入
  黑场成功（总时长 9 秒、无重叠可扣）、摘要里两条休眠对
  `boundary` 均为 null、再按 id 删一条后另一条存活、未知 id
  三命令都整批拒绝。
- `apps/agent-cut/src/timeline.ts`（+63/−0）：新增
  `setTransitionDurationByIds` / `setTransitionTypeByIds` /
  `removeTransitionByIds` 三个本地降级镜像（只服务 Tauri 不可用
  的浏览器预览；后端可用时以后端返回的状态为准）。
- `apps/agent-cut/src/main.ts`（+170/−13）：`renderTransitions()`
  在边界行之后追加休眠行（文案“休眠转场（片段 a → b）”，类型
  下拉框 + 时长输入 +「删除」，data 属性用 left / right id 寻
  址）；`setTransitionType` 里没有边界的对改走
  `set_transition_type_by_ids`（本地降级走
  `setTransitionTypeByIds` 探针）；新增
  `removeTransitionByIdsFromTimeline`（发
  `remove_transition_by_ids`，本地降级走
  `removeTransitionByIds` 探针）；`diffTimelineCommands` 里休眠
  对的时长 / 类型改动改走 by-ids op；input / change / click 三
  处事件委托各加休眠行分支（时长 input 按 id 对改本地值、类型
  下拉框解析出数组位置后调 `setTransitionType`、删除按钮调
  `removeTransitionByIdsFromTimeline`）。
- `apps/agent-cut/e2e/timeline-format.mjs`（+73/−1）：新增第 49
  项（构造含休眠转场的 timeline：三片两转场、把 b 移到末尾成
  [a, c, b] 两条都休眠；改 a→b 时长 0.5 → 1 秒总时长仍 9 秒、改
  b→c 类型为淡入黑场、未知 id 三命令拒绝且时间线不动、非法时长
  3 秒 / 0 秒拒绝且时间线不动、删 a→b 后只剩改过的 b→c、b 移回
  中间后 b→c 恢复生效、总时长 8.5 秒、改过的类型仍在）。
- `apps/agent-cut/e2e/interaction.mjs`（+69/−0）：新增第 31 项
  （3 条断言，接第 30 项的 10 秒状态：把第 2 个片段下移成
  [a, c, b, d]，三条转场都休眠、总时长 10 → 12 秒，转场区出现
  3 行“休眠转场”，首行“休眠转场（片段 1 → 3）”；改第 1 行类型
  为淡入白场，摘要同步为“休眠 fade-white”、总时长仍 12 秒；
  点第 1 行「删除」，转场数 3 → 2、总时长仍 12 秒，撤销回到
  3 个转场；一次通过）。
- `docs/TIMELINE.md`（+20/−2）/ `docs/MCP.md`（+3/−0）：转场
  一节“生效与休眠”改写（不相邻的对自 PUSH-102 起在转场区有休
  眠行、可改可删）；新增“按 id 对改 / 删转场”一段（三个新命令
  的参数、规则、前端行与本地降级镜像）；MCP 操作表加三行；
  `docs/ARCHITECTURE.md`（+2/−2）：`Command` 操作数 33 → 36
  （两处）。
- `CHANGELOG.md` / `STATUS.md`：（清单同步提交里更新，见下）

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P0 后续：不动。
- `AddTransition` 不需要 by-ids 变体：新建要求两片同轨相邻，
  本来就有边界。

## 已知限制（本轮发现，记下来不修）

- 休眠行时长输入框没有即时范围校验（与边界行、新建行同一模式，
  见 PUSH-99 清单）：填了非法值只在失焦提交时被后端 `validate`
  / 本地镜像拒绝，行内输入仍实时改本地值、校验报错提示后由
  `commitPendingEdit` 改回改前快照。
- 休眠行的片段号（“片段 a → b”）是按当前全局序号现算的：移片段
  后同一条休眠转场的行文案会变（如 a→b 从“片段 1 → 3”变成
  “片段 1 → 2”），这是按设计现算的显示，不是转场本身变了。
- `setTransitionDurationByIds` 只在 `timeline.ts` 里定义、由前
  端断言覆盖，`main.ts` 不调用它（时长改动走行内输入 + 差量提
  交，与边界行同一模式；`noUnusedLocals` 不允许无用 import）。
- 其余已知限制见 STATUS.md（PUSH-101 记下的“休眠转场在转场区
  不能改或删”一条本轮已修掉，从 STATUS.md 已知限制里删掉）。

## 验证

- `cargo fmt --check` 通过（初版两处 `format!` 换行被 fmt 修正）；
  `cargo clippy --workspace --all-targets` 干净；`cargo test
  --workspace`：core 185/185（新增 1 项）、MCP 29 单元 + 1
  stdio（新增 1 项）、Tauri 19/19（零改动重跑；开发库未丢失，
  `~/.tauri-libs/` 22 个链接仍在，无需恢复脚本）；`npm run build`
  通过；前端断言 49/49（新增第 49 项）；e2e 48/48（新增第 31
  项 3 条断言，一次通过）。
- 覆盖的场景：休眠对改时长 / 改类型 / 删除成功、未知 id 拒绝、
  非法时长被 validate 拒绝、删除后其余转场不动、休眠对摘要
  boundary 为 null、移回相邻后改过的值仍在且恢复生效、休眠行
  出现与删除、撤销恢复。
- 发版：v0.1.0-dev 已重打到 68a0f55b（tag 已验证；旧 Release id 464294281 与 tag 已删）；Release run 46585643433 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 12 分钟跑完）；CI run 46585594854（68a0f55b）、46585571116（80a227d2）均 completed SUCCESS；新 Release id 464341158，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 14:01 核查）。仓库共 180 个提交（分页 recount：100 + 80，含本补充提交）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
