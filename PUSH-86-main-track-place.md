# PUSH-86 — 主轨落点（P1-3 收尾第九件·同轨重叠自动换轨第五步）

- 时间：2026-11-30 20:26 轮
- 提交：功能提交 85c93f08 + 清单同步提交 ad85095a
- 发版：v0.1.0-dev 已重打到 ad85095a（tag 已验证）；Release run 46420105615 completed SUCCESS（5 jobs 全过，含 Android APK；发版 15 个产物，含 APK + latest.json）；CI run 46420038138（ad85095a）与 46420015560（85c93f08）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第九件——同轨重叠自动换轨的第五步：去掉
  `place_clip` 里主轨只接受顺序位置的特例。PUSH-84 已让主轨
  接受显式 `start`（校验放行、空隙渲染为空白段），本轮把落点
  命令也打通：主轨成为普通候选轨，拖到主轨行可直接落出空隙；
  前端试放 `simulatePlaceClip` 与 e2e 同步。

## 设计决定

- 去掉特例，不改候选顺序：仍是首选轨 → 同种其他轨按时间线
  顺序 → 都没有则新建一轨。主轨在时间线顺序里排第一，所以
  拖到被占的叠加轨时，自动换轨现在可能落到主轨上（主轨有空
  位时），不再跳过主轨去新建叠加轨。这是本轮最大的行为变化，
  记下来请用户定夺（见“已知限制”）：另一种做法是自动换轨跳
  过主轨、只在明确拖到主轨行时才落主轨。
- 落点一律带显式 `start`：落在主轨也不再回 `None`，顺序位置
  落点同样带显式 `start`（等于顺序位置的值）。`apply` 的前
  后 JSON 对比仍负责 noop 判断：同一落点再发一次无提交。
- 其余规则不动：重叠（按 `track_windows` 检查，贴合算放得
  下）、带转场拒绝、负落点 / 未知轨道 / 越界序号拒绝、原时间
  线不变。

## 改了什么

- `crates/agent-cut-core/src/command.rs`：
  - `PlaceClip` 文档注释：主轨只接受顺序位置 → 主轨是普通
    候选轨，落点带显式 `start`。
  - `place_clip` 实现：删 `main` 变量与主轨分支；所有候选轨
    同一套试放（设 `start = Some(start)` 后按 `track_windows`
    查重叠）；落点后 `start` 恒为 `Some(start)`。
  - 测试改写 3 项：`place_clip_auto_switches_when_preferred_track_is_busy`
    （clip 1 改落主轨 v1、start 2.0，不新建轨道）、
    `place_clip_creates_a_new_track_when_no_room`（新场景：加
    第 3 个片段到主轨、clip 0 移到 v2 占 1..4，clip 2 落 2.0
    时 v2 与主轨都被占才新建 v3）、
    `place_clip_main_track_only_sequential` →
    `place_clip_lands_on_main_track_with_gap`（落主轨 8.0 留空
    隙、总时长 11.0；同一落点再发无提交；落顺序位置 3.0 同样
    带显式 start；落 1.0 与 clip 0 重叠时换到空 v2）。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `edit_apply` 操作说明：`place_clip` 的“主轨只接受顺序
    位置”→“主轨也可落点，空隙渲染为空白段”。
  - 测试 `edit_apply_place_clip_auto_switches_and_creates_track` →
    `edit_apply_place_clip_auto_switches_to_main_track`（clip 1
    改落主轨 v1、start 2.0，不新建轨道；新建轨道覆盖仍由 core
    测试负责）。
- `apps/agent-cut/src/timeline.ts`：
  - `PlaceClipSimulation.start` 注释：主轨落点也带显式 start。
  - `simulatePlaceClip`：删主轨分支，`tryOn` 全轨同规则（设
    start 后按 `trackWindows` 查重叠）；`resolvedStart` 恒为
    `startSecs`；文档注释同步。
- `apps/agent-cut/src/main.ts`：特性清单第 21 项与 `placeClip`
  注释里的“主轨只接受顺序位置”→“主轨也可落点（落下带显式
  start、前面留出空隙）”。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 34 改写（主轨
  接受落点、带显式 start：d 落主轨 5.5 贴合、6.0 留 0.5 秒空隙
  都落主轨，2 秒重叠时新建 v3）；断言 32 注释同步（主轨被占
  的原因改为与 a、b 重叠）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 30 → 31（新增第 22
  项，见验证）；文件头“二十件事”→“二十二件事”（原已列 21 项，
  计数本身滞后，本轮顺手改对）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 自动换轨是否跳过主轨：未定，见“已知限制”，等用户一句话。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 自动换轨可能落到主轨：拖到被占的叠加轨时，若主轨有空位，
  片段会落到主轨变成底图，而不是新建一条叠加轨。是否希望自
  动换轨跳过主轨、只在明确拖到主轨行时才落主轨，待用户定。
- 空白段仍是纯黑画面（无底色可选），PUSH-84 已记。
- 拖动中只有目标行高亮，没有跟随的幽灵块（PUSH-85 已记）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test --workspace` 全过——core **145/145**、MCP **25 单元
  + 1 stdio**、Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **36/36**；
  `npm run test:e2e` **31/31**（新增第 22 项：v2 片段拖到主轨
  6 秒处、留 0.5 秒空隙，总时长 5.5 → 16 秒，v1 行空隙块宽
  24px、每行片段数 3,0，撤销后回到 5.5 秒、2,1）。
- 环境：Tauri 开发库本轮又丢了（第 15 次），`scripts/restore-tauri-libs.sh`
  恢复后重跑通过。

## 下一步

- 待用户定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
