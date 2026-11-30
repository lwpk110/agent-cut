# PUSH-83 — `place_clip` 自动换轨命令（P1-3 收尾第六件·同轨重叠自动换轨第二步）

- 时间：2026-11-30 17:26 轮
- 提交：功能提交 66108623 + 清单同步提交 308c7308（补发版结论提交，待填）
- 发版：v0.1.0-dev 已重打到 308c7308（tag 已验证）；Release run 46393255615 completed SUCCESS（5 jobs 全过，含 Android APK；发版 15 个产物，含 APK + latest.json）；CI run 46393144786（308c7308）与 46393090816（66108623）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第六件——同轨重叠自动换轨的第二步：PUSH-82 只定了
  “片段在轨上从哪开始”的模型（`Clip.start` + `track_windows` +
  四条校验），本轮把“按落点找空轨、没有则建新轨”做成一条命令，
  供后续前端落点拖拽（PUSH-85）直接发。命令层只做落点 + 换轨，
  不碰渲染与前端。

## 设计决定

- 命令形状：`{"op": "place_clip", "index": 0, "track": "v2",
  "start": 1.5}`（`start` 走已有的 `tick_seconds` 适配器，
  timeline.json 里十进制秒）。`track` 是首选轨道（必须存在），
  `start` 是落点（必须 ≥ 0）。
- 试放顺序：首选轨道先试，同种（`TrackKind` 与首选轨道相同）
  的其他轨道按时间线顺序再试，都放不下则新建一轨。新建轨复用
  PUSH-77 的 `next_track_id` 规则（v/a/t + 最小未用序号，默认名
  V2/A1/T1），一定放得下（空轨）。
- 试放办法：每条候选轨都在模拟副本上试——把片段的 `track` /
  `start` 改好，用 `track_windows` 算窗口，再看落点窗口是否与
  该轨其他窗口重叠；试不中不留任何痕迹。贴合算放得下（落点等于
  上一片段结束不算重叠，与 `validate` 的重叠规则一致）。
- 主轨只接受顺序位置：候选轨是主轨时，模拟里把 `start` 置空，
  只有算出的顺序位置恰好等于请求的落点才算放得下，落下后
  `start` 保持 `None`；否则跳过主轨、去叠加轨找空位（PUSH-82
  定下的规则：主轨空隙需要空白段渲染，本轮仍不做）。
- 带转场的片段拒绝：与 `MoveClipToTrack` 同约定——片段与前后
  邻片有转场连接时，先由调用方移除转场再落点；否则转场连入的
  显式 `start` 必须等于顺序位置（PUSH-82 校验规则 4），自由落
  点无从谈起。负落点、未知轨道、越界序号同样拒绝；所有拒绝都
  经 `apply` 的最终 `validate` 兜底，原时间线不变。
- 落点与原位置相同是无操作：`apply` 比较序列化前后，无变化
  不产生提交、不进撤销栈（与 `MoveClipToTrack` 同行为）。
- 提交描述分三种，方便在历史里一眼看懂：落在首选轨（“第 N 个
  片段落点到轨道 X（Ts）”）、自动换轨（“在轨道 X 的 Ts 处放不
  下，自动换到轨道 Y”）、新建轨道（“在 Ts 处没有空轨道，落到
  新建轨道 Y”）。

## 改了什么

- `crates/agent-cut-core/src/command.rs`：
  - `Command` 新增 `PlaceClip { index, track, start }`（`op` 名
    `place_clip`，`name()` 同步）；`apply_one` 新增分支（见设计决定）。
  - 测试 5 项（见验证）。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `edit_apply` 操作说明补 `place_clip` 一项（含自动换轨、主轨
    只接受顺序位置、带转场先移除的约定）；测试 1 项（见验证）。
- `CHANGELOG.md`：新增条目。
- Tauri 与前端零改动：`apply_timeline_command` 与 `edit_apply`
  共用 `Command::from_json` 解析，`place_clip` 直接可用，无需
  额外接线；前端落点拖拽是 PUSH-85 的事。

## 不在本轮做的

- 前端落点拖拽未做：把片段拖到某轨某时间点发 `place_clip`，
  是 PUSH-85；前端 `Clip` 类型与 `validateLocally` 同步接
  `start` 也在那一步。
- 主轨空隙渲染未做：主轨显式 `start` 仍拒绝（PUSH-82 校验规
  则），要支持需在底图链前补空白段（nullsrc/tpad），是后续步骤。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 把主轨最后一个片段也移走时，总时长归零，时间线里已有的字幕
  会因超出总时长被最终 `validate` 拒绝——这是 `MoveClipToTrack`
  早就有的行为（最终校验兜底），不是 `place_clip` 新引入的；
  本轮单测里把这类场景的字幕清掉，只测落点本身。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **141/141**（136 旧 + 5 新增：
  首选轨落点、重叠自动换到空轨、贴合、没有空轨道时新建 v3、
  主轨只接受顺序位置、转场连接与非法参数拒绝；其中自动换轨与
  新建轨两项在试放时发现了字幕超总时长问题，见已知限制）。
- `cargo test --workspace` 全过——core **141/141**、MCP **25 单元
  + 1 stdio**（新增 1 项：两轨场景下 `place_clip` 批量调用，v2
  被占后第二片自动落到新建 v3；带转场的落点整批拒绝）、
  Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **26/26**；
  `npm run test:e2e` **29/29**。
- 环境：Tauri 开发库未丢失（`~/.tauri-libs/` 链接在，
  `source scripts/restore-tauri-libs.sh` 后 `cargo test --workspace`
  首跑即过）；`cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-84 或 PUSH-85：主轨空隙渲染（底图空白段），或前端落点拖拽
  （拖到某轨某时间点写 `start` 发 `place_clip`）+ 前端 `Clip`
  类型与 `validateLocally` 接 `start`。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
