# PUSH-97 — 转场索引跟随片段走

- 时间：2026-12-01 07:26 轮
- 提交：a937bb71（功能提交，API 核查已在远程 HEAD）
- 发版：v0.1.0-dev 重打到 2e66463f（tag 已验证）；Release run 46542649449 completed SUCCESS（5 个 job 全 success，含 Build Android APK）；CI run 46542376053（2e66463f）completed SUCCESS；CI run 46542323224（a937bb71）completed SUCCESS。发版 15 个资产（含 arm64-debug APK + latest.json），发版链闭合（2026-12-01 08:28 核查）。
- 目标：删 / 移 / 复制 / 分割 / 换轨片段时，转场不再留在原边界
  序号上，改按片段对重算边界——转场跟随它连接的那对片段走，
  不再静默改连到另一对片段。修掉 PUSH-96 记在 STATUS.md 与
  CHANGELOG 里的“转场不跟随”已知限制。

## 设计决定

- 跟随语义（本轮已定，按此实现）：
  1. 删除：删掉涉及被删片段的两条边界（`index - 1` 与 `index`），
     其余边界按删除后位置平移（`> index` 的减 1）。
  2. 移动：转场跟随片段对走——若其左右两片段在新顺序里仍同轨
     相邻，转场移到新边界（新 `index` = 左片段新位置）；否则丢
     弃（跨轨或不再相邻）。相邻换位时该对的转场保留在原边界，
     但换位会打断该对与另一侧邻片的相邻关系、那条转场丢弃。
  3. 换轨：丢弃涉及该片段的两条边界（换轨后成跨轨转场，
     `validate` 本就会拒绝），其余不动；移到当前轨道是无操作，
     转场保留。
  4. 复制：副本（插在 `index + 1`）不带转场；原片段左边界
     （`index - 1`）保留，右边界（`index`）丢弃（原片段与下一
     片段不再相邻）；`> index` 的边界 +1。
  5. 分割：左边界（`index - 1`）归前一半（不动），右边界
     （`index`）归后一半（移到 `index + 1`），两半之间不产生新
     转场；`> index` 的边界 +1。
  6. `DeleteTrack`：拒绝非空轨道、不碰片段，转场不受影响，不动。
  7. `PlaceClip` 不动：带转场连接的片段仍先拒绝、请先移除转场
     再落点（自由落点要求 `start` 固定在顺序位置，跟随语义
     救不了它）。
- Clip 没有稳定 id（只有 src / duration / track / start /
  caption / extra），所以“跟随”只能在每次变更处按旧→新片段
  位置重算边界，不能靠 id 关联。移动的映射先算好旧片段→新
  位置表，再重算每条边界（闭包借用问题：映射表先算、再调
  `remap_transitions`——直接在闭包里读 `timeline.clips`
  会撞上 `&mut Timeline` 的借用，Rust 拒绝编译，见验证）。
- 实现位置：core 新增 `Timeline::remap_transitions`（按
  “旧边界→`Option<新边界>`”映射重算，各命令共用一个 helper，
  不在每个命令里各写一份散落逻辑；`Some(新)` 保留到新边界，
  `None` 丢弃，数组顺序保持不变）。`apply()` 本来就会整条
  `validate` 兜底，保持这个约定（映射若算出重复或越界边界，
  整条命令被拒绝、时间线原样不动）。
- 换轨不再拒绝：`move_clip_to_track` 以前带转场跨轨时被最终
  `validate` 拒绝、调用方须先清转场；现在命令自己丢弃相邻
  转场、直接成功。这是本轮语义变化里唯一“从拒绝变成功”的
  一处——`place_clip` 的同约定不变（仍拒绝），两者不要混淆。
- 前端：后端可用时以后端返回的状态为准（`applyTimelineCommand`
  接管 `HistoryState`），本地只改 Tauri 不可用的降级分支；
  `timeline.ts` 加与后端同规则的镜像函数（`remapTransitions`
  + 五个 `followTransitionsOn*`），`main.ts` 的删 / 移 / 换轨 /
  复制 / 分割降级分支在改 clips 之前先调一次（移动的映射按
  旧顺序算，必须在交换 clips 之前调用）。`diffTimelineCommands`
  不动——它只表达行内输入的差量（时长 / 轨道 / 字幕 / 转场
  字段），结构变化时返回 null、调用方改走重建历史。
- e2e 场景要跟着新语义走：浏览器预览走本地降级分支，所以
  `interaction.mjs` 里写死旧总时长的步骤必须重算（见“改了什么”
  与“验证”）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - 新增 `Timeline::remap_transitions(map)`（`map: Fn(usize) ->
    Option<usize>`；保留的条目建新 `Transition { index:
    新边界, ..tr }`，丢弃的去掉，顺序不变）。
- `crates/agent-cut-core/src/command.rs`：
  - 模块头注释：删 / 移 / 复制 / 分割的语义从“不碰转场、靠
    最终 `validate` 兜底”改成“转场跟随片段对走”。
  - `RemoveClip`：删片段后重算（两条相邻边界丢弃、其余平移）。
  - `MoveClip`：移动前算好每旧片段的新位置表，移动后按
    “新顺序仍同轨相邻 → 新边界（两新位置中较小者），否则
    丢弃”重算（映射表先算好再调 helper，避开闭包借用冲突）。
  - `MoveClipToTrack`：换轨时丢弃两条相邻边界；移到当前轨道
    时不碰转场、仍是无操作；枚举文档与实现注释同步。
  - `DuplicateClip`：复制后重算（右边界丢弃、其余 +1）。
  - `SplitClip`：分割后重算（左边界不动、右边界与更后的边界
    +1；`b >= index` 两支同为 `+1`，clippy 要求合并成一支）。
  - `DeleteTrack` 不动（拒绝非空轨道、不碰片段）。
  - 测试 5 项新增：`remove_clip_drops_touching_transitions_and_shifts_rest`
    （删中间 / 首 / 末，边界与总时长）、`move_clip_transition_follows_its_pair`
    （移首到末只剩 B→C、移末到首边界 1/2、相邻换位保留该对
    转场、原地不动无提交）、`duplicate_clip_drops_right_transition_and_shifts_rest`
    （复制中间 / 首）、`split_clip_moves_right_transition_to_second_half`
    （分割中间 / 首）、`move_clip_to_track_drops_only_touching_transitions`
    （移中间丢两条、移端点只丢一条）；辅助 `four_clip_timeline` /
    `boundary_indexes`。
  - 既有测试改动：`move_clip_to_track_moves_and_commits` 改按新
    语义断言（直接移动成功并丢弃转场、同轨移动无提交且转场
    保留、撤销后转场回来）；`delete_track_rules` 去掉
    `transitions.clear()`（移动自己丢弃转场）；`place_clip` 各
    测试的 `transitions.clear()` 保留（`place_clip` 仍拒绝带
    转场的片段，清掉是前置条件、不是旧语义残留）。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `edit_apply` 走 core `Command::Batch`，跟随语义自动生效，
    无新增代码。测试 1 项改动：`edit_apply_applies_a_batch_at_once`
    改按新语义（复制 + 移动后仅剩一条转场在边界 1、总时长
    12.5 秒，原 12 秒）；`edit_apply_moves_clip_to_track` 注释
    同步（换轨丢弃相邻转场、不再拒绝）。
- `apps/agent-cut/src/timeline.ts`：
  - 新增 `remapTransitions(t, map)` 与五个跟随函数
    `followTransitionsOnRemove / OnMove / OnMoveToTrack /
    OnDuplicate / OnSplit`（与后端同规则；`OnMove` 的同轨
    判断比较旧片段对自身的轨道，轨道随片段走）。
  - 文件头格式注释本轮未动（只讲结构与校验，不讲命令语义；
    缺口记在“不在本轮做的”）。
- `apps/agent-cut/src/main.ts`：
  - 导入五个跟随函数；`moveClipToTrack` 本地降级不再拦跨轨
    移动，改按新语义丢弃相邻转场（文档注释同步）；
    `removeClipFromTimeline` / `moveClipInTimeline` /
    `duplicateClipInTimeline` / `splitClipInTimeline` 的本地
    降级分支在改 clips 之前各调一次跟随函数（移动在交换之前）；
    `splitClipInTimeline` 注释同步（左边界归前一半、右边界归
    后一半）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 43 → 44
  （新增 44：删除 / 移动 / 换轨 / 复制 / 分割五种跟随，含
  删后校验通过；`base` 夹具不动）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 场景按新语义重算
  （浏览器预览走本地降级分支，旧期望写死的是旧语义）：
  - 第 6 步上移换位：相邻换位丢弃 B→C 转场，转场 [0,1,2] →
    [0,2]，总时长 11.5 → 12（原“不变”）。
  - 第 5 步移除：改删第 3 个片段（C），转场 [0,2] → [0]，
    总时长 12 → 9.5（公式仍是 −时长 +0.5）；改删第 3 个是
    为了让边界 0 的转场活到第 8 步（第 8 步等“转场 1 的时长
    3”报错，编号是边界号 +1，边界 0 才能叫“转场 1”）。
  - 第 7 步复制：复制第 2 个片段（A，4 秒），转场 [0] 不变、
    重叠数不变，总时长 9.5 → 13.5（原公式 +时长 −0.5 改成
    +时长）。
  - 第 8 步转场时长编辑：不用改（边界 0 接片段 1→2，改 1 秒
    总时长 −0.5、改 3 秒报“转场 1 的时长 3 秒必须小于相邻片
    段时长”、改回恢复）。
  - 第 16 步撤销 / 重做：删第 2 个片段后总时长 10.5 → 8.5
    （原 8 秒；删 B 丢弃边界 0/1、边界 2 平移到 1，只剩 1 个
    重叠）；复制第 1 个片段后总时长 14 秒（原 13.5 秒；复制
    丢弃边界 0、边界 1/2 平移到 2/3，只剩 2 个重叠）；拖拽
    +1 秒后 15 秒、撤销回 14 秒（原 14.5 / 13.5 秒）。
  - 其余步骤不用改：批量 / 缩放 / 微调 / 步进用动态期望；
    14/15/17/18 步重载示例时间线；19–23 步多轨时间线的转场
    在边界 0、跨轨下拉移动的是无转场的第 3 个片段，拖拽跨轨
    拒绝走的是 `place_clip`（仍拒绝，不动）。
- `docs/TIMELINE.md`：校验规则第 3 条与转场一节补跟随语义
  （五种操作各一条 + `delete_track` / `place_clip` 不变 +
  实现位置 + 最终 `validate` 兜底）。
- `docs/MCP.md`：操作表 `remove_clip` / `move_clip` /
  `move_clip_to_track` / `duplicate_clip` / `split_clip`
  五行同步跟随语义。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-97（门禁、进度、已知限制
  去掉已修的“转场不跟随”一条、新增一条跟随映射的说明，下一步
  把“转场跟随”换成“添加/删除转场命令与界面入口”）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 新增“添加转场 / 删除转场”命令与界面入口：`set_transition_*`
  找不到边界时只拒绝、不新建；界面也没有新增转场入口（PUSH-78
  已记“转场只随项目文件进来”）。如需界面入口，另起一轮
  （已记进 STATUS.md 下一步第 3 条）。
- `timeline.ts` 文件头注释的转场一段本轮未同步（只改了
  `TIMELINE.md` / `MCP.md` / 代码注释）；文件头那段只讲结构
  与校验，不讲命令语义，缺口小，留待下次动文件头时一起补。

## 已知限制（本轮发现，记下来不修）

- 跟随按旧→新位置映射算、Clip 没有稳定 id：批量操作里中间
  步骤丢弃的转场，不会因为后一步又恢复相邻而回来（每步按当时
  顺序重算；例如先移走、再移回同一位置，转场已经丢了，不会
  复活）。要“移回即恢复”需要给转场记它连接的是哪两个片段
  身份，Clip 目前没有 id，改动面超出本轮。
- 换轨丢弃转场是“丢弃”，不是“暂存”：移走再移回同一轨道，
  转场同样回不来（同上）。
- 前端本地降级与后端各有一份跟随实现（`timeline.ts` 镜像
  `Timeline::remap_transitions`）：改一边要同步另一边——与
  `trackWindows` / `totalDuration` / `validateLocally` 同规则、
  同风险，已在 `docs/TIMELINE.md` 兼容承诺里记下“改一边要
  同步另一边”的惯例；本轮两边用同一组断言值验过（core 测试
  与 e2e 第 44 项断言的数字一致）。
- `transition_at` 仍是线性查找（PUSH-96 已记）；跟随重算本身
  是 O（转场数），时间线规模下可忽略。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **174/174**（169 + 5 新增：
  command 5 项；一次通过——中间修了 1 处测试算术：分割测试里
  边界 2 也要 +1，正确结果是 [0,2,3] 不是 [0,2]；另修了 1 处
  借用冲突：移动的映射表先算好再调 `remap_transitions`，闭包
  里直接读 `timeline.clips` 编译不过 E0502）。
- `cargo test -p agent-cut-mcp` **27 单元 + 1 stdio**（27 + 1
  新增 0，1 项既有测试改按新语义：批量复制 + 移动后仅剩一条
  转场在边界 1、总时长 12.5 秒；一次通过——中间修了该测试，
  旧期望里第 4 步改边界 0 的转场在新语义下已不存在）。
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净
  （中间修了 1 处：分割的 `b == index` 与 `b > index` 两支同为
  `Some(b + 1)`，clippy `if_same_then_else` 要求合并）。
- Tauri **19/19**（本轮重跑，开发库没丢，未跑恢复脚本）。
- `npm run build`（tsc + vite）通过；`npm run test:timeline`
  **44/44**（43 + 1 新增，一次通过）；`npm run test:e2e`
  **40/40**（零新增，前端改动后重跑，一次通过——中间修了
  interaction.mjs 的第 6/5/7/16 步期望：先是移动与复制两步
  FAIL（总时长 11.5 → 12、8.5 → 12），随后第 8 步因复制后
  转场被丢光而找不到转场行崩溃；按方案 B 改删第 3 个片段
  保住边界 0 的转场后全过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 新增“添加转场 / 删除转场”命令与界面入口（转场目前只随项目
  文件进来），单独一轮做。
- `timeline.ts` 文件头注释的转场一段补跟随语义（小缺口，下次动
  文件头时一起补）。
