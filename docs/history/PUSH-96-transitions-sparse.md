# PUSH-96 — 转场改稀疏结构（修轨边界限制）

- 时间：2026-12-01 06:26 轮
- 提交：335f4ff3（功能提交，API 核查已在远程 HEAD）
- 发版：v0.1.0-dev 重打到 5f4248ff（tag 已验证）；Release run
  46531942092 completed SUCCESS（2026-12-01 07:13 CST 核查，5 jobs
  全过，含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46531518382（335f4ff3）、46531822707（5f4248ff）均 completed SUCCESS。发版链已闭合。
- 目标：`transitions` 从稠密 `Vec<Transition>`（下标 i = 片段 i
  与 i+1 之间的转场）改成稀疏结构，让任意同轨相邻片段对都能
  拥有转场，不再受全局顺序和轨边界限制；旧版稠密数组项目文件
  仍能读入。修掉 PUSH-78 / PUSH-81 以来记在 STATUS.md 与
  CHANGELOG 里的已知限制。

## 设计决定

- 稀疏结构：每条转场带 `index`（左片段全局序号，连接片段
  `index` 与 `index + 1`），存在 `Transition` 结构体里（第一个
  字段，序列化时第一个写出）；数组位置不再有含义。`Transition`
  的 `kind` / `duration` 字段与访问方式不变，调用方只把
  “按位置取”改成“按边界查”（新增 `Timeline::transition_at(index)`）。
- 格式版本：沿用 version 1，做兼容扩展，不升版（改动面更小、
  更可验证）。`Timeline.transitions` 字段用自定义反序列化
  `deserialize_transitions`：条目带 `index` 就用它，缺失（全部
  PUSH-96 之前写的文件）就用数组位置——旧稠密文件按原语义读入；
  保存时一律写出 `index`。这与仓库既有惯例一致（`tracks` /
  `start` / `gap_color` 等字段都是 version 1 下的兼容扩展）。
- 校验收紧（任务明确要求）：重复边界 → 新错误
  `DuplicateTransition`；越界（没有后一片可连接）→ 新错误
  `TransitionOutOfRange`；跨轨仍是 `CrossTrackTransition`；
  时长仍须短于两端片段（`BadTransition`）。错误里的序号现在
  是边界序号（稠密文件与旧版相同）。收紧的代价：以前能加载的
  “1 个片段 + 1 条转场”文件（转场没有右片段，旧校验因 `i+1 <
  len` 守卫而漏检）现在明确拒绝——这类文件语义上本就无意义；
  受影响的既有测试（3 个 Rust 类型解析测试、前端 `base` 夹具
  与第 8 项断言）都补成 2 个片段，测试意图不变。
- `set_transition_duration` / `set_transition_type` 的 `index`
  现在是边界：按 `tr.index` 查找，找不到时拒绝（“边界 N 处没
  有转场”），不新建转场（新建转场没有对应命令，本轮不加）。
- 删 / 移 / 复制 / 分割片段时转场索引不跟随片段走：本轮不做
  （见“不在本轮做的”）。既定语义“删 / 移 / 复制 / 分割不碰
  转场，靠最终 `validate` 兜底”保持不变。
- 前端 DOM 行号与后端边界分离：转场编辑行的 `data-transition-*`
  仍传数组位置（只标识 DOM 行），显示的“转场 N（片段 a → b）”
  与发给后端的 `index` 一律用 `tr.index`（`setTransitionType`
  与行内输入提交 `diffTimelineCommands` 同理）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Transition` 新增 `index: usize`（`#[serde(default)]`，
    直接解析缺失时默认为 0）；`Timeline.transitions` 字段改
    `deserialize_transitions`（`RawTransition`：`index:
    Option<usize>`，缺失时取数组位置）。
  - 新错误 `DuplicateTransition(usize)`、`TransitionOutOfRange(usize, usize, usize)`。
  - `validate` 转场一段重写：先查重复边界，再逐条查时长 > 0、
    越界、跨轨、短于两端片段；显式 `start` 一段与
    `track_windows` 改走 `transition_at`。
  - 新增 `Timeline::transition_at(index)`（稀疏查找）。
  - 测试 3 项新增：`sparse_transition_at_end_of_global_order`
    （JSON：片段 [主轨 3、主轨 3、叠加 2、叠加 2]、转场
    `index: 2`；校验通过、`transition_at(2)` 命中、0/1 无转场、
    `track_windows("v2")` 第二片 1.5–3.5、总时长 6.0、保存写出
    `"index":2`、往返不变）、`dense_transitions_file_loads_with_position_as_index`
    （旧稠密文件两条目按位置读成边界 0/1、`fade` 归一化、总时长
    8.0、保存后两条都带 `index`）、`sparse_transition_validation_rejects_bad_boundaries`
    （重复边界 0、越界边界 2、边界 1 跨轨，三类各一例）。
  - 既有测试改动：`base_timeline` 与
    `overlay_transition_timeline` 的字面量补 `index: 0`；
    三个类型解析测试（六种类型、`fade` 别名、缺省类型）补成
    2 个片段（见设计决定）。
- `crates/agent-cut-core/src/render.rs`：
  - `title_windows`、主轨段序列、叠加轨链、标题卡链里全部
    `transitions.get(i)` / `transitions[i]` 改走
    `transition_at`（链内取转场时 `.expect("joined pair has a transition")`，
    成链条件已保证存在）；`overlay_transition_sample` 的稠密
    数组旧注释改写。
  - 测试 1 项新增：`sparse_overlay_transition_at_end_of_global_order`
    （片段 [主轨 3、主轨 3、叠加 2、叠加 2]、转场 `index: 2`；
    一条 xfade `offset=1.500`、一个 overlay 单个 0..3.5 窗口、
    映射 `[ol2]`、主轨 concat 硬切、总时长 6.0）。
  - 既有测试字面量补 `index`：5 处 `index: 0`（主轨 / 叠加 /
    音频 / 标题样本）、`text_only_title_breaks_card_chain` 里
    push 的一条补 `index: 1`（插入纯文字卡后它连片段 1 → 2）。
- `crates/agent-cut-core/src/render_exec.rs`：4 处测试字面量
  补 `index: 0`（都是边界 0 的转场）。
- `crates/agent-cut-core/src/command.rs`：
  - `place_clip` 的前后相连检查改走 `transition_at`；
    `set_transition_duration` / `set_transition_type` 按边界
    查找（找不到时中文拒绝“边界 N 处没有转场”）；两个命令的
    枚举文档注明 `index` 是边界。
  - 测试字面量 1 处补 `index: 0`。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `timeline_summary`：兜底重叠改走 `transition_at`；
    `transitions[]` 输出 `"index": tr.index`（不再是数组位置）；
    工具描述里 `transitions[{type, duration}]` 改为
    `transitions[{index, type, duration}]`（`index` 含义附注）。
  - 测试 1 项新增：`timeline_summary_reports_sparse_transition_index`
    （摘要报边界 2、叠加窗口 1.5–3.5、总时长 6.0）；既有摘要
    测试补断言 `transitions[0].index == 0`。
- `apps/agent-cut/src/timeline.ts`：
  - `Transition` 接口新增 `index: number`；新增导出
    `transitionAt(t, index)`；文件头格式注释同步。
  - `trackWindows`、`simulatePlaceClip`、显式 `start` 校验段
    改走 `transitionAt`；`validateLocally` 转场一段重写（按
    `tr.index` 校验：重复边界、越界、跨轨、时长，报错序号为
    边界号）。
  - `parseTimeline`：`index` 缺失时按数组位置补（旧稠密文件
    同规则）；`serializeTimeline` 原样写出（含 `index`）；
    `SAMPLE_TIMELINE` 三条转场补 `index: 0/1/2`。
- `apps/agent-cut/src/main.ts`：
  - 导入 `transitionAt`；转场摘要、转场行标签、轨道转场标记、
    `moveClipToTrack` 本地降级检查改走边界查找；`renderTransitions`
    的 DOM 行号仍用数组位置，显示与发命令用 `tr.index`；
    `diffTimelineCommands` 与 `setTransitionType` 发给后端的
    `index` 改为 `tr.index`；时长输入仍按行改本地值（提交时走
    `diffTimelineCommands`，边界已同步）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 42 → 43
  （新增 43：稀疏转场全局末尾生效 + 旧稠密读入迁移 + 重复 /
  越界 / 跨轨三类拒绝；`base` 夹具与第 8 项断言补成两片段，
  因单片段时间线带转场现属越界）。
- `docs/TIMELINE.md`：转场一节重写（稀疏结构、`index` 语义、
  兼容规则、校验三条）；校验规则第 3 条同步；兼容承诺加
  前向兼容提醒（旧版本读新文件会忽略 `index`、按数组位置
  理解转场，边界不在对角线上的转场会被放错位置）。
- `docs/MCP.md`：操作表 `set_transition_duration` /
  `set_transition_type` 两行注明 `index` 是边界。
- `skills/rea/SKILL.md`：字段映射里 `transitions{type,duration}`
  改为 `transitions{index,type,duration}`。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-96（门禁、进度、已知限制
  去掉已修的稠密数组一条、新增两条前向兼容与转场不跟随的限制，
  下一步加“转场索引跟随片段走”一项）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 删 / 移 / 复制 / 分割片段时转场索引跟随片段走：不做。把边
  界序号改成跟随片段身份走需要给每条转场定跟随语义——删除
  片段时删掉涉及其两条边界的转场、其余边界平移；移动片段时
  区间内边界重排；复制时原边界归属原片段还是副本、分割时原
  边界归属哪一半都有歧义——且既有测试（`command.rs` 里删 /
  移前先 `transitions.clear()`）与 CHANGELOG 记的既定语义都
  是“不碰转场、靠最终 `validate` 兜底”。改跟随语义会动这条
  约定与一批测试，不是一小步可验证的事，留待后续单独一轮
  （已记进 STATUS.md 下一步第 3 条与已知限制）。
- 新增“添加转场 / 删除转场”命令：`set_transition_*` 找不到
  边界时只拒绝、不新建；界面也没有新增转场入口（PUSH-78 已
  记“转场只随项目文件进来”）。如需界面入口，另起一轮。

## 已知限制（本轮发现，记下来不修）

- 前向兼容缺口：PUSH-96 之前的版本读新文件时会忽略转场
  `index`、按数组位置理解转场——边界不在数组对角线上的转场
  会被放错位置（可能跨轨、可能被 `validate` 拒绝，也可能静
  默连错一对片段）。不要用旧版本打开 PUSH-96 保存过的文件。
  升 version 2 能改拒绝为明确报错，但改动面更大（版本号、
  迁移分支、版本测试、前后端解析都要动），本轮按任务要求选
  了改动面更小的 version 1 兼容扩展。
- 删 / 移 / 复制 / 分割片段时转场不跟随片段走，只按边界序号
  留着：跨轨时由最终 `validate` 拒绝，同轨时可能静默改连到
  另一对片段（例如主轨 [A, B, C] 带 A→B 转场，删掉 A 后转场
  仍在边界 0、改连 B→C）。移动片段前先去掉相邻转场仍是最
  安全的做法（`place_clip` / `move_clip_to_track` 本就这么
  要求）。
- `transition_at` 是线性查找：转场条目数就是边界数，时间线规
  模下可忽略；如将来转场上千条再考虑索引表。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **169/169**（165 + 4 新增：
  timeline 3、render 规划 1；一次通过）。
- `cargo test -p agent-cut-mcp` **27 单元 + 1 stdio**（26 + 1
  新增，一次通过）；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- Tauri **19/19**（本轮重跑，开发库没丢，未跑恢复脚本）。
- `npm run build`（tsc + vite）通过；`npm run test:timeline`
  **43/43**（42 + 1 新增，一次通过——中间修了第 8 项断言：
  它自己覆盖 `clips` 为单片段，带转场时现属越界，补成两片段）；
  `npm run test:e2e` **40/40**（零新增，前端改动后重跑，一次通过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 转场索引跟随片段走（删 / 移 / 复制 / 分割时按片段身份重算边
  界，见“不在本轮做的”），单独一轮做。
- 新增“添加转场 / 删除转场”命令与界面入口（转场目前只随项目
  文件进来），单独一轮做。
