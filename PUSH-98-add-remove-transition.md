# PUSH-98 — 添加 / 删除转场命令与界面入口

- 时间：2026-12-01 08:26 轮
- 提交：c00df594（功能提交）+ 490d48b6（清单同步提交）；另有一 0 文件空提交 77a59685（功能提交推了两次，无害，见“已知限制”）。
- 发版：v0.1.0-dev 重打到 490d48b6（tag 已验证；旧 Release id 464105900 与 tag 已删）；Release run 46549685025 completed SUCCESS（5 个 job 全 success，含 Build Android APK）；CI run 46549585090（490d48b6）、46549500270（77a59685）、46549454312（c00df594）均 completed SUCCESS；新 Release id 464142070，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 09:15 核查）。
- 目标：转场不再只能随项目文件进来——新增 `add_transition` /
  `remove_transition` 两个 core 命令与转场区的界面入口（空边界
  「＋ 添加转场」、已有转场行「删除」），两者都走 History、可撤销。
  顺带补 PUSH-97 留下的小缺口：`timeline.ts` 文件头注释同步转场
  跟随语义。

## 设计决定

- 命令（`crates/agent-cut-core/src/command.rs`，`Command` 操作
  31 → 33 种）：
  - `AddTransition { index, duration, kind }`：`index` 是边界，
    连接片段 `index` 与 `index + 1`。拒绝条件：没有后一片可连接
    （`index + 1 >= clips.len()`）、该边界已有转场、两片段跨轨。
    时长规则（> 0 且短于两片段）不另写前置检查，沿用现有校验——
    由 `apply()` 的最终 `validate` 兜底，与 `set_transition_duration`
    同模式（错误信息为 `BadTransition` 原文，前缀 op 名）。
    `type` 缺省为 cross-fade（与解析无 `type` 的转场同一默认值；
    用 `#[serde(default = "default_transition_kind")]`，`command.rs`
    本地另定义该默认函数——`timeline.rs` 里的同名函数是私有的，
    不跨模块复用）。新条目按边界排序插进数组，保存与 MCP 摘要都按
    边界顺序读。
  - `RemoveTransition { index }`：按边界查找，找不到时明确拒绝
    （“边界 N 处没有转场”），不静默无操作。
  - 两者都走 `apply()` → 最终 `validate` 兜底、带中文提交描述；
    `History::apply` 自动接管撤销/重做（无操作不进栈）。
- MCP 与 Tauri 都不用新增入口：`edit_apply` 经
  `Command::from_json` 自动覆盖两个新 op（`Batch` 原子性同样适用）；
  Tauri `apply_timeline_command` 是通用命令入口（`lib.rs` 的
  `apply_timeline_command_impl` 只做 `from_json` + `history.apply`），
  本轮确认过无需新增 Tauri 命令。
- 界面（`apps/agent-cut/src/main.ts`，`renderTransitions` 重写）：
  转场区每条边界一行（共 `clips.len() - 1` 行）——已有转场的边界是
  类型下拉框 + 时长输入 +「删除」按钮（按边界发 `remove_transition`）；
  尚无转场的边界是「＋ 添加转场」按钮（发 `add_transition`）。
  只有一个片段时没有边界，仍显示“无转场（片段之间直接硬切）”。
  新建默认 0.5 秒交叉淡化（与示例时间线一致）；但时长须短于两片段——
  较短一片不足 1 秒时改取它的一半，免得界面给出一个后端一定会拒绝
  的值。按钮接线沿用现有事件委托模式（`transition-rows` 上新增
  click 委托，`data-add-transition` / `data-remove-transition` 传
  边界号，与 `data-del-clip` 等同一模式）。
- 本地降级（浏览器预览，Tauri 不可用）：`timeline.ts` 新增
  `addTransition(t, index, duration, type)` /
  `removeTransition(t, index)` 镜像函数（与后端同规则；合法时改、
  返回 null，非法时不改、返回中文原因）。`main.ts` 的回落分支先在
  快照副本上探一次（`simulatePlaceClip` 同款探针模式），探通了再
  压栈、真改——失败的操作不进撤销栈。`diffTimelineCommands` 不动：
  增减转场是离散操作、不走行内输入（转场数变了它本来就返回 null、
  调用方改走重建历史）。
- `timeline.ts` 文件头注释：补 PUSH-97 的跟随语义一段（删 / 移 /
  复制 / 分割 / 换轨各一条 + `place_clip` 不变）与 PUSH-98 的
  添加 / 删除一段——PUSH-97 留下的小缺口本轮补上。
- 顺手修正（与本轮同一处字符串）：MCP `edit_apply` 工具描述里
  `move_clip_to_track` 的一句过期说法（“带转场的片段跨轨会被拒绝”，
  PUSH-97 起换轨丢弃相邻转场、不再拒绝）。

## 改了什么

- `crates/agent-cut-core/src/command.rs`：
  - 新变体 `AddTransition` / `RemoveTransition`（枚举文档注明边界语义
    与拒绝条件；`SetTransitionType` 文档补一句“新建用 `AddTransition`”；
    模块头“命令集完整”一段补转场四件套）。
  - `name()` 补两行映射；`apply_one` 补两支（见设计决定）。
  - 测试 4 项新增：`add_transition_adds_and_commits`（清掉边界 0 后
    加回，总时长 6 → 5.5 秒；四片段时间线在边界 2 加淡入黑场，边界
    [0,2]、总时长 11 秒）、`add_transition_rejects_bad_boundaries`
    （已有转场再添加、越界边界 1/9、跨轨边界、时长 3 秒 / 0 秒五种
    拒绝、原时间线原样不动）、`remove_transition_removes_and_commits`
    （删边界 0 后总时长回到 6 秒、再删拒绝、越界拒绝）、
    `add_remove_transition_undo_redo_round_trip`（删→撤销回来→重做
    再删→加→撤销没→重做回来，全程经 `History`）。
  - `command_parses_from_mcp_json` 补两项：缺省 `type` 时解析为
    cross-fade、显式 `fade-black` 解析、`remove_transition` 解析。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `edit_apply` 工具描述补 `add_transition{index, duration, type?}` /
    `remove_transition{index}` 两项；`move_clip_to_track` 的过期说法
    同步 PUSH-97 语义（见设计决定）。
  - 测试 1 项新增：`edit_apply_adds_and_removes_transitions`（批量
    先删边界 1 再以 fade-black 加回，总时长仍 8 秒；已有处再加与
    无处删除都整批拒绝）。
- `apps/agent-cut/src/timeline.ts`：
  - 文件头注释补跟随语义（PUSH-97 缺口）与添加/删除语义（PUSH-98）。
  - 新增 `addTransition` / `removeTransition`（见设计决定）。
- `apps/agent-cut/src/main.ts`：
  - 导入两个新镜像函数；文件头特性清单补第 29 条。
  - `renderTransitions` 重写：按边界逐行渲染（见设计决定；闭包里
    拿不到 `timeline` 的非空收窄，先取局部引用 `tl` 再进
    `Array.from` 回调，否则 tsc 报错）。
  - 新增 `addTransitionToTimeline` / `removeTransitionFromTimeline`
    （发命令、可撤销、后端拒绝时提示；回落本地时快照探针模式）。
  - `transition-rows` 上新增 click 事件委托（添加 / 删除按钮）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 44 → 45
  （新增 45：新建 0.5 秒交叉淡化、总时长 6 → 5.5 秒；已有再加 /
  越界 / 时长不短于片段 / 非法类型 / 跨轨五种拒绝且不改时间线；
  删除后总时长回到 6 秒、再删拒绝）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 40 → 42（新增第 29 项
  2 条断言，见“验证”；文件头“二十八件事”→“二十九件事”）。
- `docs/TIMELINE.md`：转场一节补添加/删除一段（命令、拒绝条件、
  走 History、Tauri 通用入口、前端每边界一行与默认时长规则、
  本地降级探针模式）。
- `docs/MCP.md`：操作表补 `add_transition` / `remove_transition`
  两行。
- `docs/ARCHITECTURE.md`：操作计数三处同步（`Command` 31 → 33 种、
  MCP 对应操作 30 → 32 个）。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-98（门禁、进度、已知限制加
  一条新建时长不可自选、下一步把“添加/删除转场”换成已知限制清单
  下一项的评估）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- 新建转场时自选时长/类型：界面只给默认 0.5 秒交叉淡化（较短一片
  不足 1 秒时取它的一半）；要自定义时长须建好后再改该行的时长输入，
  要换类型用已有的类型下拉框。入口保持一个按钮、不开对话框。

## 已知限制（本轮发现，记下来不修）

- 添加转场默认时长取 min（0.5 秒，较短一片的一半），不可在新建时
  自选时长——要自定义时长须建好后再改该行的时长输入（见“不在本轮
  做的”）。
- `transition_at` 仍是线性查找（PUSH-96 已记）；添加/删除各调一次，
  时间线规模下可忽略。
- 前端本地降级与后端各有一份添加/删除实现（`timeline.ts` 镜像
  `AddTransition` / `RemoveTransition`）：改一边要同步另一边——与
  `trackWindows` / `totalDuration` / `validateLocally` / 跟随函数
  同规则、同风险，已在 `docs/TIMELINE.md` 兼容承诺里记下“改一边要
  同步另一边”的惯例；本轮两边用同一组断言值验过（core 测试与
  前端第 45 项断言的数字一致：新建 0.5 秒、总时长 6 → 5.5 秒）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **178/178**（174 + 4 新增：
  command 4 项；一次通过）。
- `cargo test -p agent-cut-mcp` **28 单元 + 1 stdio**（27 + 1
  新增，一次通过）。
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净
  （中间修了 1 处：测试里第一个 `before` 快照被后加的第二个同名
  快照遮住、成了未使用变量）。
- Tauri **19/19**（本轮重跑；开发库重启后又丢了，`lgdk_pixbuf-2.0`
  链接失败，跑 `scripts/restore-tauri-libs.sh` 恢复后通过，未绕过）。
- `npm run build`（tsc + vite）通过（中间修了 1 处：
  `renderTransitions` 的 `Array.from` 闭包里 `timeline` 可能为
  null，tsc 报错——先取局部引用再进回调）。
- `npm run test:timeline` **45/45**（44 + 1 新增，一次通过）。
- `npm run test:e2e` **42/42**（40 + 2 新增，一次通过——中间修了
  1 处：新断言的 `metaAfterRemove` 与第 5 步同名导致整个脚本语法
  报错，改名 `metaAfterTrRemove` / `metaAfterTrAdd` 后全过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 继续修已知限制清单里的小项（下一轮评估：批量操作里中间步骤丢弃
  的转场不复活——需给 Clip 稳定 id，改动面大，先定方案再做）。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
