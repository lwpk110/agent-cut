# PUSH-99 — 新建转场时可自选时长与类型

- 时间：2026-12-01 09:26 轮
- 提交：84df7ed2（功能提交）+ 26381ece（清单同步提交）。
- 发版：v0.1.0-dev 已重打到 26381ece（tag 已验证；旧 Release id 464142070 与 tag 已删）；Release run 46555043814 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 16 分钟跑完）；CI run 46554929935（26381ece）、46554872389（84df7ed2）均 completed SUCCESS；新 Release id 464168788，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 09:55 核查）。仓库共 171 个提交（分页 recount：100 + 71，含本补充提交）。
- 目标：修掉 PUSH-98 记下的已知限制——新建转场默认时长取
  min（0.5 秒，较短一片的一半），不可在新建时自选时长。空边界
  行在「＋ 添加转场」按钮旁加时长输入框 + 类型下拉框，点添加时
  按用户选的值建；非法时长由后端拒绝并提示原因。

## 设计决定

- 后端零改动：`AddTransition { index, duration, kind }`
  （`crates/agent-cut-core/src/command.rs`，PUSH-98 已建）本来就
  接受时长与类型（`type` 缺省 cross-fade），前端之前只是写死了
  `0.5` / `"cross-fade"`。`TransitionKind` 六种变体见
  `timeline.rs`：CrossFade / FadeBlack / FadeWhite / WipeLeft /
  WipeRight / Dissolve，对应前端 `TRANSITION_TYPES` 的
  cross-fade / fade-black / fade-white / wipe-left / wipe-right /
  dissolve——新建下拉框与已有转场行的类型下拉框用同一组选项，
  不另造名单。
- 界面（`apps/agent-cut/src/main.ts`，`renderTransitions` 空边界
  分支）：尚无转场的边界行现在是类型下拉框 + 时长输入框 +「＋
  添加转场」按钮。时长输入默认仍是 min（0.5 秒，较短一片的一
  半）、类型默认 cross-fade，与旧默认规则完全一致；用户没改就
  点添加，行为与 PUSH-98 一模一样。`data-add-transition-duration`
  / `data-add-transition-type` 传边界号，与已有行的
  `data-transition` / `data-transition-type` 不同名——`transition-rows`
  上已有的 input / change 事件委托（按 `dataset.transition` /
  `dataset.transitionType` 取行号）读不到新属性，直接返回，不会
  把新建输入误当成已有转场行改写。
- `addTransitionToTimeline(index)` 改为读行上输入框 / 下拉框的
  值再发 `add_transition`：输入框不存在时（防御性回落）仍按旧规
  则算默认时长；类型不在合法名单里时回落 cross-fade（下拉框只
  给合法选项，正常走不到）；时长不是数字时本地直接提示“转场
  时长必须是数字。”、不发命令；其余非法时长（如不短于较短片段）
  照常发给后端——Tauri 路径由后端 `validate` 拒绝、本地降级路径
  由 `timeline.ts` 的 `addTransition` 镜像在快照探针里拒绝，原因
  都经 `showEditRejection` 显示在加载卡状态行，不改时间线、不进
  撤销栈。快照探针模式不变（探通了再压栈、真改）。
- `timeline.ts` 的 `addTransition(t, index, duration, type)` 镜像
  不用改：它本来就接受时长与类型、按后端同规则拒绝。本轮只改
  `main.ts` 回落分支传用户选的值。
- 非法时长被拒绝后不重建转场行：拒绝分支直接 `return`，不调
  `renderTransitions`，用户填的值留在输入框里、改了就能再点，
  不用重填。Tauri 路径拒绝时同样不重建（`applyTimelineCommand`
  拒绝后调用方直接返回）。

## 改了什么

- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单第 29 条同步新建自选时长/类型。
  - `renderTransitions` 空边界分支：加类型下拉框（`TRANSITION_TYPES`
    同组选项，cross-fade 选中）+ 时长输入框（`type="number"`，
    `min="0.1"`，`step="0.001"`，默认值 `formatSecsNum(def)`）。
  - `addTransitionToTimeline`：读行上输入框 / 下拉框的值（见设计
    决定），其余逻辑（发命令、可撤销、拒绝提示、快照探针）不变。
  - `transition-rows` click 委托注释同步（PUSH-98 建、PUSH-99 改）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 45 → 46
  （新增 46：新建 1 秒淡入黑场、总时长 6 → 5 秒；0.25 秒左擦除、
  总时长 5.75 秒；非法时长 3 秒拒绝且时间线不动；文件头断言清单
  补第 46 条、尾数 45 → 46）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 42 → 45（新增第 30 项
  3 条断言，见“验证”；文件头“二十九件事”→“三十件事”，补第 30
  条说明）。
- `docs/TIMELINE.md`：转场一节的添加/删除一段同步 PUSH-99（空边界
  行带时长输入 + 类型下拉框、默认值规则不变、非法时长拒绝并提示）。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-99（门禁、进度、已知限制删
  “新建不可自选时长”一条、下一步）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- 稳定 Clip id：只评估、不动手（见“下一步”）。
- 新建时长输入框没有即时范围提示：填了非法值时行内不标红，只在
  点添加时拒绝（见“已知限制”）。

## 已知限制（本轮发现，记下来不修）

- 新建时长输入框没有即时范围校验：填 3 秒（不短于片段）时行内
  不标红、不提示，只有点了添加才被拒绝；与已有转场行“改时长即时
  写、校验防抖报”的模式不同。被拒绝后输入值保留、须手动改回，
  不自动恢复默认值。
- `transition_at` 仍是线性查找（PUSH-96 已记）；添加/删除各调一次，
  时间线规模下可忽略。
- 前端本地降级与后端各有一份添加/删除实现（`timeline.ts` 镜像
  `AddTransition` / `RemoveTransition`）：改一边要同步另一边——与
  `trackWindows` / `totalDuration` / `validateLocally` / 跟随函数
  同规则、同风险，已在 `docs/TIMELINE.md` 兼容承诺里记下“改一边要
  同步另一边”的惯例；本轮两边用同一组断言值验过（前端第 46 项断言
  的数字与后端 `AddTransition` 规则一致：新建 1 秒、总时长 6 → 5 秒）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **178/178**（零改动重跑，一次通过）。
- `cargo test -p agent-cut-mcp` **28 单元 + 1 stdio**（零改动重跑，一次通过）。
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- Tauri **19/19**（本轮重跑；开发库没丢，一次通过，未跑恢复脚本）。
- `npm run build`（tsc + vite）通过。
- `npm run test:timeline` **46/46**（45 + 1 新增，一次通过）。
- `npm run test:e2e` **45/45**（42 + 3 新增，一次通过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。
- 真实渲染验证：本轮前端为主、未改渲染规划（`render.rs` / `render_exec.rs`
  零改动），按既往做法以 e2e / 断言覆盖，不另做渲染实测。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
- 稳定 Clip id 方案评估（本轮已评估，只写方案、不动手）：
  现状是转场按边界序号认片段对：`Transition.index` 是左片段全局序号，
  `Timeline::remap_transitions`（`timeline.rs`）按“旧边界→新边界 / 丢弃”
  重算，`command.rs` 里删 / 移 / 复制 / 分割 / 换轨各有一份手写位置映射
  （移动先算 `new_pos` 再映射）；`Command::Batch` 是把子命令逐个
  `apply_one` 跑在同一份克隆上、最后统一 `validate`（`command.rs`），
  MCP `edit_apply` 把整批操作包成一个 `Batch` 原子提交（`lib.rs` 的
  `edit_apply_json`）；`remap` 返回 `None` 的转场直接丢弃、没有墓碑，
  所以批里中间一步拆散的片段对、后一步即使恢复相邻也找不回转场。
  方案分三步。第一步给 Clip 稳定 id：`timeline.rs` 的 `Clip` 加 `id`
  字段（旧文件加载时按顺序派生，如 `clip-{n}` 或 uuid，序列化恒写出；
  `Clip` 已有 `#[serde(flatten)] extra`，旧版读新文件会把 id 收到 extra
  里再写回，兼容尚可），只加字段、不改任何行为，配解析往返测试——先做
  这步，独立可推、风险最小。第二步转场改按片段对认：`Transition` 由
  `{ index }` 改为 `{ left, right }` 两片 id（或保留 `index` 只作显示），
  `remap_transitions` 改为按 id 对重解边界，`command.rs` 各命令的手写
  位置映射随之删除，`render.rs` / `track_windows` / MCP 摘要等所有读
  `tr.index` 的地方改走“id 对→当前边界”解析，旧文件加载时由 `index`
  派生 id 对；同时定一条墓碑规则——片段被删时其转场丢弃，片段对只是暂
  时不相邻时转场保留（不停在旧边界上）。第三步落在批量上：有了第二步，
  `Batch` 中间步骤不再丢转场，最终 `validate` 只看终态相邻对，批量“移开
  再移回”用一条测试验证即可，`Batch` 本身不用改。风险：第二步改动面最
  大（转场序列化格式变、旧文件要迁移、每处 `tr.index` 消费点都要改，
  漏一处就会把转场画错位置）；墓碑积累（长期不相邻的对留下的转场何时清，
  须在第二步定死规则，否则旧转场越积越多）；`validate` 须改成只校验终态
  相邻对、忽略被停放的转场，否则第二步一上就会误拒。先做第一步，第二步
  另开一轮做（配迁移测试 + 全量门禁重跑），第三步只是验证、不单独排期。
