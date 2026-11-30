# PUSH-84 — 主轨空隙渲染（P1-3 收尾第八件·同轨重叠自动换轨第四步）

- 时间：2026-11-30 19:26 轮
- 提交：功能提交 cf1324c8 + 清单同步提交 a9cbb4df
- 发版：v0.1.0-dev 已重打到 a9cbb4df（tag 已验证）；Release run 46410837123 completed SUCCESS（5 jobs 全过，含 Android APK；发版 15 个产物，含 APK + latest.json）；CI run 46410743458（a9cbb4df）与 46410690179（cf1324c8）均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第八件——主轨也能自由落点：主轨片段带显式
  `start` 时，空隙渲染为黑色空白段，总时长计到最后一个主轨
  窗口结束；`validate` 不再拒绝主轨显式 `start`；前端
  `totalDuration` / `validateLocally` 同步。

## 设计决定

- 空白段用 `nullsrc`（不是 `tpad`）：主轨底图改成“段序列”
  ——每段是一个主轨片段（`v{gi}`）或一段空白（`blk{gi}`，
  `nullsrc=size=WxH:duration=空隙:rate=fps,format=yuv420p,setsar=1`，
  与裁剪后的片段同尺寸、同帧率、同像素格式）；段与段之间
  转场相连时 xfade，否则 concat。`tpad` 只能垫一段流的头，
  段序列才能同时处理前导空隙与中间空隙。
- 转场与空隙永不相遇：`validate` 仍要求转场连入的片段
  `start` 等于顺序位置（上一窗口结束 − 转场重叠），所以
  有空隙的片段对一定没有转场，xfade 的 offset 计算不受
  空白段影响；游标按窗口结束推进，转场连入的片段开始早于
  上一窗口结束，不会误开空隙。
- 总时长改为“最后一个主轨窗口的结束”：顺序主轨时与旧公式
  （片段和 − 转场重叠）完全相等，有空隙时空隙计入总时长；
  叠加轨仍不拉长总时长。字幕越界校验沿用总时长，空隙内可
  以放字幕。
- `place_clip` / `simulatePlaceClip` 的主轨规则本轮不动：
  主轨落点仍只接受顺序位置（见“不在本轮做的”）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `total_duration()` 改为最后一个主轨窗口的结束
    （`track_windows(main)` 取最大 `end`），顺序主轨时
    与旧公式相等。
  - `validate` 删掉主轨显式 `start` 拒绝（连同
    `TimelineError::ExplicitStartOnMainTrack` 变体）；
    负值、主轨重叠、转场连入须等于顺序位置三条规则保留，
    对主轨同样生效。
  - 测试 `explicit_start_on_main_track_is_rejected` 改为
    `explicit_start_on_main_track_is_allowed`：前导空隙
    1 秒总时长 4 秒，再落一片到 6 秒总时长 8 秒，主轨重
    叠仍拒绝。
- `crates/agent-cut-core/src/render.rs`：
  - 主轨链路重写为段序列：按 `track_windows(main)` 逐段，
    窗口开始晚于游标时先插 `nullsrc` 空白段，再接片段；
    相邻两段都是转场连接的片段时 xfade，其余 concat
    （空白段恒为 concat；concat 标签改用段序号 `c{n}`，
    避免与片段标签冲突）。
  - 模块头注释补主轨空隙说明。
  - 规划测试 3 项：前导空隙（1 秒黑段 + 两 concat，
    总时长 5 秒）、中间空隙（2 秒黑段，总时长 6 秒）、
    空隙 + 转场组合（1 个 xfade + 0.5 秒黑段 + 两 concat，
    总时长 7 秒）。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 真实渲染测试 1 项：主轨红 2 秒 + 蓝 1 秒落点 3 秒，
    输出 1080×1920 时长 ≈4.0 秒，`blackdetect` 检出
    2..3 秒整段黑场。
- `apps/agent-cut/src/timeline.ts`：
  - `totalDuration()` 改为最后一个主轨窗口的结束（与后端
    同规则，整数毫秒域取最大 `endMs`）。
  - `validateLocally` 删掉主轨显式 `start` 拒绝；重叠与
    转场规则对主轨同样生效。
  - `Clip.start` 注释更新：主轨也接受显式开始时间。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 35 → 36
  （校验 29 改为主轨通过 + 主轨重叠拒绝，新增 36：中间
  空隙拉长总时长、叠加轨仍不计）。
- `CHANGELOG.md`：新增条目。
- 前端轨道行无需改动：`.clip-gap` 空白显示已是按窗口通用
  的（PUSH-85），主轨空隙同样画空白。

## 不在本轮做的

- `place_clip` 主轨落点仍只接受顺序位置：主轨片段拖拽横向
  移动仍会按旧规则试放（放不下时自动换到同种叠加轨或新建
  一轨），还不能直接在主轨上拖出空隙；主轨显式 `start`
  目前只可通过项目文件 JSON 写入。要让拖拽直接在主轨上
  落空隙，需改 `place_clip` 主轨分支与前端
  `simulatePlaceClip` 的主轨特判，是下一轮（PUSH-86）。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 已知限制（本轮发现，记下来不修）

- 空白段是纯黑画面，没有底色可选；想要其他底色需另加
  参数，是后续步骤。
- 主轨最后一个片段移走后总时长归零、字幕越界的问题仍在
  （PUSH-83 已记，`move_clip_to_track` 的既有行为）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test --workspace` 全过——core **141 → 145/145**
  （timeline 1 项改写 + 规划 3 项新增 + 真实渲染 1 项新增）、
  MCP **25 单元 + 1 stdio**、Tauri **19/19**；
  `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **36/36**
  （35 旧 + 1 新增；校验 29 改写）；`npm run test:e2e` **30/30**。
- 环境：Tauri 开发库第 15 次丢失（重启后），用
  `scripts/restore-tauri-libs.sh` 恢复后重跑通过，不阻塞。

## 下一步

- PUSH-86：`place_clip` 主轨落点——主轨分支按其他轨同规则
  试放（显式 `start` + 重叠检查），前端 `simulatePlaceClip`
  同步，拖拽直接在主轨上落空隙；e2e 补主轨横向拖拽断言。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
