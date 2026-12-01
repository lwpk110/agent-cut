# PUSH-101 — 转场改按片段 id 对认

- 时间：2026-12-01 11:26 轮（代码与门禁 11:26 轮做完，超时未推；12:26 轮复核、补三处过期措辞、重跑全部门禁后推送）
- 提交：4e12c3f1（功能提交）+ 9670d840（清单同步提交）。
- 发版：v0.1.0-dev 已重打到 9670d840（tag 已验证；旧 Release id 464217567 与 tag 已删）；Release run 46577376159 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 16 分钟跑完）；CI run 46577311805（9670d840）、46576814728（4e12c3f1）均 completed SUCCESS；新 Release id 464294281，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 12:56 核查）。仓库共 177 个提交（分页 recount：100 + 76，含本补充提交）。
- 目标：稳定 Clip id 方案的第二步（见 PUSH-99 清单“下一步”评估与
  PUSH-100 清单）——`Transition` 由 `{ index }` 改为 `{ left, right }`
  两片 id；`remap_transitions` 的位置映射删除，转场按 id 对重解边界；
  墓碑规则：片段被删时其转场丢弃，片段对只是暂时不相邻时转场保留、
  恢复相邻再出现。

## 设计决定

- id 唯一性规则（PUSH-100 留下的前置条件）：加载时重命名去重——
  `assign_missing_clip_ids` 顺带把重复 id 的后出现者重命名为新的
  `clip-{n}`（取已用 `clip-N` 后缀最大值 + 1、跳过已占用），第一个
  出现者保留原 id；永不拒绝以前能加载的文件，`validate` 里不加
  唯一性校验。理由：拒绝会破坏“旧文件都能加载”的兼容承诺，而重命
  名只影响手写重复 id 的文件，且迁移（index→id 对）发生在去重之后，
  转场一定指向去重后的 id。
- `Transition` 新结构：`{ left, right, kind, duration }`，`left` /
  `right` 是两片的稳定 id；`index` 保留为 `Option<usize>`、只作旧
  文件迁移时的临时解析字段（`#[serde(default, skip_serializing)]`，
  序列化不再写出、不参与任何行为，迁移完即清为 `None`）。旧文件
  （`index` 或无 `index` 的稠密数组）加载时由 `index`（缺失时数组位
  置）派生 id 对，用加载时已派生好 id 的 clips 按 index 找左右两片；
  `index` 越界时加载即报错（`TransitionOutOfRange`，与旧行为一致）。
  既有 `left` / `right` 的文件忽略 `index`；只给其一时解析报错。
- 生效规则（什么叫“转场在起作用”）：左片段在全局顺序里紧挨着右片
  段且同轨时转场生效（xfade / 窗口重叠）；其余情况一律休眠——不参与
  渲染、不参与窗口重叠、不触发显式 start 的顺序位置检查，恢复相邻
  （且同轨）时自动恢复。`transition_at(index)` 仍是“连接片段 index
  与 index+1 的那条”，按 id 对解析；`transition_boundary(tr)` 给出
  转场当前边界（左片段全局序号），休眠时为 `None`（跨轨但全局相邻
  的对仍有边界，可在界面上看到、编辑与删除）。
- 校验（与旧规则的取舍）：
  - 重复 id 对、未知 id、时长 ≤ 0 或不短于两片——始终拒绝（与片段
    对本身有关，不依赖相邻）。
  - 跨轨连接不再拒绝：跨轨的对只是休眠，渲染侧本来就只在同轨链
    里查转场（`track_windows` / `title_windows` / `plan_ffmpeg`
    各链路都要求同轨全局相邻才取转场），跨轨转场永远到不了 xfade；
    移回同轨即恢复。旧的 `CrossTrackTransition` 拒绝随之删除——
    否则 `move_clip_to_track` 无法保留转场。`MoveClipToTrack` 因此
    不再丢弃转场（旧行为是为避开校验而删）；同理 `MoveClip` /
    `DuplicateClip` 不再做任何转场映射——复制出的副本插在原片与
    下一片之间，原对暂时休眠，删掉副本即恢复。
  - 删除是唯一丢弃转场的编辑：`RemoveClip` 按被删片段的 id 删掉
     touching 的转场（`drop_transitions_for_clip`）。
  - 分割：左边界归前一半（不动）；右边界改认后一半——原对
    `(X, next)` 的 `left` 改写为后一半的新 id；两半之间不产生新转场。
- `remap_transitions` 删除（位置映射不再存在）；`command.rs` 各命令
  的手写位置映射随之删除。`AddTransition` / `SetTransitionDuration`
  / `SetTransitionType` / `RemoveTransition` 仍按边界 `index` 寻址
  （边界是命令的地址，内部按 id 对解析）；`AddTransition` 新条目
  按左片段位置排序，休眠条目排在最后（按左片段位置，缺失 id 排最后）。
- 前端镜像（`apps/agent-cut/src/timeline.ts`）：`Transition` 改为
  `{ left, right, type, duration }`；`parseTimeline` 先给片段派生 /
  去重 id，再由 `index`（缺失时数组位置）派生 id 对，`index` 越界时
  抛错（与后端 `from_json` 拒绝一致）；`serializeTimeline` 只写
  `left` / `right`，不再写 `index`；`transitionAt` / `transitionBoundary`
  / `transitionBetween` 按 id 对解析；`followTransitionsOnRemove` 只
  删 touching 的转场；`followTransitionsOnSplit(t, index, secondId)`
  改认后一半；`followTransitionsOnMove` / `followTransitionsOnMoveToTrack` /
  `followTransitionsOnDuplicate` 删除（无事可做，转场按 id 对自动跟随）；
  `main.ts` 的本地降级与差量命令改走 `transitionBoundary` 寻址。
- MCP 摘要：`transitions[]` 每条改写 `{ left, right, boundary, type, duration }`，
  `boundary` 为当前边界（休眠时 `null`）；`docs/MCP.md` 同步。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`（+408/−161）：`Transition` 由 `{ index }` 改为 `{ left, right, kind, duration }`，`index` 保留为 `Option<usize>`、仅作旧文件迁移解析字段（`#[serde(default, skip_serializing)]`，序列化不再写出）；新增 `transition_at_mut` / `transition_between` / `clip_index_by_id` / `transition_boundary`（休眠时 `None`）/ `drop_transitions_for_clip`；`resolve_transition_indices` 在加载时由 `index`（缺失时数组位置）派生 id 对，越界即报 `TransitionOutOfRange`；`assign_missing_clip_ids` 顺带重命名重复 id（后出现者取新 `clip-{n}`，`fresh_clip_id`）；`CrossTrackTransition` 拒绝删除，跨轨的对只休眠；校验仍拒重复 id 对、未知 id、时长 ≤ 0 或不短于两片（含休眠的对）。新增测试：旧稠密文件迁移、稀疏边界拒绝（含越界）、非相邻对休眠有效、重复 id 重命名、跨轨休眠不报错。
- `crates/agent-cut-core/src/command.rs`（+272/−179）：`remap_transitions` 与各命令手写位置映射删除；`RemoveClip` 按被删 id 调 `drop_transitions_for_clip`（唯一丢弃转场的编辑）；`MoveClip` / `MoveClipToTrack` / `DuplicateClip` 不再做任何转场映射（换轨不丢、复制出的副本插在原片与下一片之间、原对暂时休眠）；`SplitClip` 右边界改认后一半的新 id；`AddTransition` 新条目按左片段位置排序、休眠条目排最后；`place_clip` 仍拒绝带转场的片段（注释里“与 `MoveClipToTrack` 同惯例”的过期说法已删，换轨不再要求先删转场）。新增测试：删片段丢弃 touching 转场、分割右边界改认后一半。
- `crates/agent-cut-core/src/render.rs` / `render_exec.rs`（+29/−10、+12/−4）：测试固件改用 `left` / `right`（`index: None`）；`render.rs` 一处样例期望随休眠语义更新：card1→card2 的对被中间的文字标题隔开而休眠，card1 跑满 2 秒，被推到文字标题→card2 的转场让 card2 从 3.5 秒起。
- `crates/agent-cut-mcp/src/lib.rs`（+40/−18）：工具描述里 `transitions[{left, right, type, duration}]`、`move_clip_to_track` 改为“换轨不丢弃转场，相邻转场休眠、移回同轨恢复”（12:26 轮补正 11:26 轮漏改的过期说法）；摘要 `transitions[]` 每条 `{left, right, boundary, type, duration}`，`boundary` 休眠时 `null`；批量测试期望更新：复制后两条转场都活着（一条休眠一条生效、移回副本即恢复），总时长 12.5 → 12.0 秒。
- `apps/agent-cut/src/timeline.ts`（+181/−125）：`Transition` 改为 `{ left, right, type, duration }`；`parseTimeline` 先派生 / 去重 id 再由 `index`（缺失时数组位置）派生 id 对，越界抛错；`serializeTimeline` 只写 `left` / `right`；新增 `clipIdAt` / `clipIndexById`，`transitionAt` / `transitionBoundary` / `transitionBetween` 按 id 对解析；`followTransitionsOnRemove` 只删 touching 的转场；`followTransitionsOnSplit` 改认后一半；`followTransitionsOnMove` / `followTransitionsOnMoveToTrack` / `followTransitionsOnDuplicate` 删除。
- `apps/agent-cut/src/main.ts`（+52/−36）：本地降级 `moveClipToTrack` 什么都不用做（转场按 id 对自动跟随、休眠移回恢复）；本地降级与差量命令改走 `transitionBoundary` 寻址；信息区转场列出休眠的对（标“休眠”）；`moveClipToTrack` 上方 PUSH-97 注释改为 PUSH-101 语义（12:26 轮补正）。
- `apps/agent-cut/e2e/timeline-format.mjs`（+204/−59）：第 24 项跨轨转场休眠不拒绝；第 44 项转场跟随（删除丢弃、移动 / 换轨 / 复制休眠恢复、分割改认后一半）；第 48 项转场按 id 对认（旧文件迁移、重复 id 重命名、休眠与恢复、分割改认）。
- `apps/agent-cut/e2e/interaction.mjs`（+41/−35）：第 5 步改删第 3 个片段（涉及它的转场丢弃、其余休眠不变）；第 6 步改下移第 3 个片段（换位后只有边界 0 的转场仍生效、其余休眠，总时长 +1.0 秒）。
- `docs/TIMELINE.md` / `docs/MCP.md`（+48/−32、+6/−6）：转场一节改写为 `left` / `right`、休眠规则、迁移与兼容承诺；MCP 操作表 `remove_clip` / `move_clip` / `move_clip_to_track` / `duplicate_clip` / `split_clip` 五行改写为 PUSH-101 语义，摘要 `transitions[]` 格式同步。
- `CHANGELOG.md` / `STATUS.md`：（清单同步提交里更新，见下）

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- 稳定 Clip id 第三步只是验证（批量“移开再移回”转场不丢），本轮
  的迁移测试已覆盖等价场景，不单独排期。

## 已知限制（本轮发现，记下来不修）

- 休眠转场在信息区可见（标“休眠”），但转场编辑区是按边界出行的：没有边界的休眠对在转场区里没有行，不能在那里改类型 / 时长或删除；要删它只能删掉它连接的片段，或先把两片移回同轨相邻再删。
- 手写文件同时满足“片段 id 重复”与“转场已用 `left` / `right` 指那个重复 id”时：去重先改写后出现者的 id，迁移 / 解析随后按 id 找片段，转场会认到第一个同 id 片段——即静默改认，不报错。旧文件用 `index` 迁移的不受影响（迁移发生在去重之后、按位置找片段）。
- `id` 派生与去重只发生在 `Timeline::from_json` 入口（PUSH-100 留下的点仍在）：直接用 serde 反序列化 `Timeline` 会拿到空串 id，将来若有第二条解析入口须同样调 `assign_missing_clip_ids`。
- `place_clip` 仍拒绝带转场的片段（设计如此，未改）：落点要先手动移除转场；`move_clip_to_track` 已不再要求。
- 本轮补正的三处过期措辞（MCP 描述、`main.ts` 注释、`command.rs` 的 `PlaceClip` 注释）只改文字、不改行为；`docs/history/` 里 PUSH-97/98 清单的旧说法是历史记录，不追改。

## 验证

- 本轮重跑（12:26 轮，复核 11:26 轮结果）：`cargo fmt --check` 通过；`cargo clippy --workspace --all-targets` 干净；`cargo test --workspace`：core 184/184、MCP 28 单元 + 1 stdio、Tauri 19/19（Tauri 开发库重启后又丢了，先跑 `scripts/restore-tauri-libs.sh` 重建、`LIBRARY_PATH`/`LD_LIBRARY_PATH` 指向 `~/.tauri-libs` 后一次通过）；`npm run build` 通过；前端断言 48/48（新增第 48 项：旧文件迁移、重复 id 重命名、休眠与恢复、分割改认）；e2e 45/45（第 5、6 步按新语义改写后一次通过）。门禁数字与 11:26 轮报告一致（core 184、MCP 28+1、Tauri 19、断言 48、e2e 45）。
- 覆盖的场景：旧 index 文件迁移为 id 对（稠密按位置、稀疏按 index）、index 越界拒绝（`TransitionOutOfRange`）、重复 id 去重（后出现者重命名）、休眠转场恢复相邻后恢复、删除片段丢弃 touching 转场、分割改认后一半、跨轨转场休眠且移回同轨恢复。
- 发版：v0.1.0-dev 已重打到 9670d840（tag 已验证；旧 Release id 464217567 与 tag 已删）；Release run 46577376159 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 16 分钟跑完）；CI run 46577311805（9670d840）、46576814728（4e12c3f1）均 completed SUCCESS；新 Release id 464294281，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 12:56 核查）。仓库共 177 个提交（分页 recount：100 + 76，含本补充提交）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
