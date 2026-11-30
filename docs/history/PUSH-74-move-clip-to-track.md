# PUSH-74 — 跨轨移动片段命令（P1-3 第二步·命令层）

- 时间：2026-11-30 08:26 轮
- 提交：功能提交 f6c16615 + 清单同步提交（见下）
- 发版：待重打 v0.1.0-dev 到清单提交（tag 待验证）；PUSH-73 的 Release run 46324209280 本轮已核查，结论 **success**（head 8abf277c，tag 指向同提交，发版 15 个资产齐全，含 APK 与 latest.json），发版链闭合。
- 目标：Concat 计划 P1-3（多轨道时间线）第二步——先做命令层 `MoveClipToTrack`，为前端按轨渲染与拖拽跨轨提供后端操作。前端按轨渲染与轨道区 UI、render overlay 是后续步骤。

## 改了什么

- `crates/agent-cut-core/src/command.rs`：
  - `Command` 新增 `MoveClipToTrack { index, track }`（`{"op": "move_clip_to_track", "index": 1, "track": "v2"}`）：把指定片段移到指定轨道 id；目标轨道必须存在，不存在拒绝且原时间线不变；移到当前所在轨道是无操作（不产生提交、不进撤销栈）；带转场的片段跨轨移动会被终态 `validate()` 拒绝（转场不能跨轨，需先去掉转场）；走 `History` 一步撤销/重做。
  - `AddClip` 注释更新：新片段落主轨、之后用 `MoveClipToTrack` 移动（PUSH-73 留的"后续步骤"已落地）。
  - 新增 2 项 core 单测：跨轨移动提交且主轨总时长只计留轨片段（3+3 秒移走一个后剩 3 秒）、同轨无操作、撤销回轨；未知轨道 / 越界序号拒绝且时间线字节不变、JSON 解析。
- `crates/agent-cut-mcp/src/lib.rs`：
  - `edit_apply` 工具描述新增 `move_clip_to_track{index, track}` 及约束说明（目标轨道须存在、带转场跨轨会被拒绝）；解析本就走 `Command::from_json`，无需另改分发。
  - 新增 1 项 MCP 单测：双轨无转场时间线经 `edit_apply` 跨轨移动（b → v2，总时长 9 → 6 秒）+ 未知轨道整批拒绝。
- `CHANGELOG.md`：新增条目。
- Tauri `apply_timeline_command` 同样走 `Command::from_json` 解析，新命令直接可用，无需改动（Tauri 19/19 全过即回归通过）。

## 不在本轮做的

- 前端未动：`main.ts` 暂无跨轨移动入口，片段仍默认落主轨；按轨渲染、轨道区 UI、拖拽跨轨是下一步（P1-3 第三步）。
- 渲染规划未动：overlay 的 ffmpeg 叠加仍是下一步；本轮只保证跨轨移动的片段能进叠加轨且校验兜底。
- 放置规则未动：同轨重叠、放不下自动上移空闲轨仍是后续步骤（需片段 start 字段或放置算法，设计时定）。

## 验证

- `cargo fmt --all -- --check` 通过（中途修了一处 clippy 报的顶层多余 `TrackKind` import——只在测试里用）。
- `cargo test --workspace` 全过——core **84/84**（82 + 2 新增）、MCP **23 单元 + 1 stdio**（22 + 1 新增）、Tauri **19/19**；`cargo clippy --workspace --all-targets` 干净（0 警告）。
- `npm run build` 通过；`npm run test:timeline` **20/20**；`npm run test:e2e` **21/21**（前端未改，全过即回归通过；中途执行服务重启过一次，e2e 重跑后 21/21 确认）。
- 环境：Tauri 开发库链接仍在（`~/.tauri-libs/` 22 个链接完好）；本轮 `cargo` 不在默认 PATH，需 `source ~/.cargo/env`；测试带 `LIBRARY_PATH`/`LD_LIBRARY_PATH` 指向 `~/.tauri-libs`。

## 下一步

- P1-3 第三步：前端按轨渲染 + 轨道区 UI（视频轨/音频轨/标题轨分区显示，片段按 `track` 落轨，拖拽跨轨调 `move_clip_to_track`）。
- P1-3 第四步：render.rs 按轨分层产 ffmpeg 滤镜（overlay 叠加）+ e2e 两轨叠加断言；同轨重叠放置自动换轨（需片段 start 字段或放置算法，设计时定）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69，PUSH-70/71/72/73/74 的小节待补）。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
