# PUSH-85 — 前端落点拖拽（P1-3 收尾第七件·同轨重叠自动换轨第三步）

- 时间：2026-11-30 18:26 轮
- 提交：功能提交 4a878a2d + 清单同步提交 38e5cbed
- 发版：v0.1.0-dev 已重打到 38e5cbed（tag 已验证）；Release run 46401845849 completed SUCCESS（5 jobs 全过，含 Android APK；发版 15 个产物，含 APK + latest.json）；CI run 46401792773（38e5cbed）与 46401682515（4a878a2d）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第七件——同轨重叠自动换轨的第三步：PUSH-83 把
  “按落点找空轨、没有则建新轨”做成了 `place_clip` 命令，本轮把
  它接到前端手势上：把片段拖到某轨某时间点就发 `place_clip`；
  同时把前端 `Clip` 类型与 `validateLocally` 与后端 `start` 四条
  规则同步，让带显式 `start` 的时间线在前端也能正确解析、校验
  与显示。

## 设计决定

- 落点 = 拖前窗口开始 + 横向位移：松手时落点秒数 = 片段拖前
  的窗口开始（`trackWindows` 算，毫秒）+ 横向位移 / 48px 每秒
  （毫秒取整，不小于 0）；纵向只定目标轨道（`laneIdAtPoint`）。
  不按指针绝对 x 算——转场标记占 30px 宽，渲染上的时间刻度本
  就有近似，按位移算不受标记宽度影响。
- 4px 以内的点按不产生落点（防手抖误拖）；只上下换行、横向没
  动时落点就是原窗口开始，`place_clip` 自己判断是否无操作。
- Tauri 应用内发 `place_clip` 命令走后端 History（可撤销）；
  浏览器预览下走本地同规则试放 `simulatePlaceClip`（首选轨 →
  同种其他轨 → 新建一轨；主轨只接受顺序位置；带转场拒绝），与
  `moveClipToTrack` 的双路径模式一致。
- 显式 `start` 的片段在轨道行里按窗口位置显示：窗口开始晚于
  上一窗口结束时，前面留出相应宽度的空白（`.clip-gap`，宽 =
  空隙秒数 × 48px）；顺序放置的片段窗口首尾相接，无空白。转场
  标记仍画在两片段之间，空白画在标记之后。
- 原“上下拖跨轨”改走同一落点手势：纵向换轨时落点为原窗口开始
  换算的时间（横向没动就是原开始时间），放不下时自动换轨或建
  新轨；轨道下拉框仍是顺序换轨的入口（`move_clip_to_track` 不变）。
  带转场的片段拖拽跨轨仍被拒绝，拒绝文案现为 place_clip 的
  “有转场连接，请先移除转场再落点”。

## 改了什么

- `apps/agent-cut/src/timeline.ts`：
  - `Clip` 新增可选 `start?: number | null`（缺失 / null = 顺序放置）。
  - 新增 `trackWindows(t, trackId)`（与后端 Rust `track_windows`
    同规则：显式 start、顺序游标、转场重叠最多 1 秒，整数毫秒）。
  - `parseTimeline` 解析 `start`（进已知字段，不再落 `extra`），
    `serializeTimeline` 写回 `start`（无值时不写键，字段顺序与
    后端 serde 一致：src、duration、track、start、caption）。
  - `validateLocally` 补四条显式 start 规则（与后端 `validate`
    同规则）：负值拒绝、主轨拒绝、同轨重叠拒绝、转场连入须等于
    顺序位置。
  - 新增 `simulatePlaceClip(t, index, trackId, startSecs)`（与后端
    `place_clip` 同规则的试放，供浏览器预览降级用）与
    `PlaceClipSimulation` 类型。
- `apps/agent-cut/src/main.ts`：
  - 新增 `placeClip(index, trackId, startSecs)`（双路径：Tauri 发
    命令，预览走 `simulatePlaceClip`；拒绝时提示并重绘；noop 时
    无操作）。
  - `moveDragState` 记拖前窗口开始与起落点坐标；`endMoveDrag`
    按 4px 阈值与位移算落点后调 `placeClip`。
  - `renderTrack` 按 `trackWindows` 在显式 `start` 的片段前插
    `.clip-gap` 空白。
  - 文件头特性清单补第 21 项（落点拖拽），原第 21 项（新增轨道
    入口）顺延为第 22 项。
- `apps/agent-cut/src/style.css`：新增 `.clip-gap`（flex 不伸缩）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 26 → 35（新增 9 项）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 29 → 30（新增第 21 项）。
- `CHANGELOG.md`：新增条目。
- Rust 与 Tauri 零改动：`place_clip` 已在 PUSH-83 接入命令层，
  前端直接发 JSON 即可，无需额外接线。

## 不在本轮做的

- 主轨空隙渲染未做：主轨显式 `start` 仍拒绝（PUSH-82 校验规则），
  要支持需在底图链前补空白段（nullsrc/tpad），是 PUSH-84。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 落点按位移算，不按指针绝对 x 算：转场标记占 30px 宽，轨道行
  上的时间刻度本就有近似（转场连入的顺序片段实际开始比渲染位置
  早一个重叠）；拖动中只有目标行高亮，没有跟随的幽灵块。
- 垂直拖到另一轨时，落点是原窗口开始时间：目标轨该时段被占时
  会自动换到同种其他轨或新建一轨，不再是旧 `move_clip_to_track`
  的“追加到轨尾”；想顺序换轨用片段表“轨道”下拉框。

## 验证

- `cargo fmt --all -- --check` 通过（Rust 零改动）。
- `cargo test --workspace` 全过——core **141/141**、MCP **25 单元
  + 1 stdio**、Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **35/35**
  （26 旧 + 9 新增：窗口位置、start 往返、两组校验、五组试放）；
  `npm run test:e2e` **30/30**（新增第 21 项：v2 片段右拖 96px 落到
  2 秒处，块前空白 96px、总时长仍 5.5 秒、撤销后空白消失；带转场
  拖拽跨轨仍被拒绝，文案现为 place_clip 的转场提示）。
- 环境：Tauri 开发库未丢失（`~/.tauri-libs/` 链接在），`cargo` 仍需
  `source ~/.cargo/env`。

## 下一步

- PUSH-84：主轨空隙渲染（底图空白段 nullsrc/tpad），让主轨也接受
  显式 `start`。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
