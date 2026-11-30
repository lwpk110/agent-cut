# PUSH-75 — 多轨道时间线前端（P1-3 第三步·按轨渲染 + 轨道区 UI）

- 时间：2026-11-30 09:26 轮
- 提交：功能提交 16278a7a + 9f861509（两次调用各推一次，内容相同，第二次是重复提交）+ 清单同步提交（待填）
- 发版：v0.1.0-dev 重打（待填）；Release / CI run（待填，下轮核查结论）。PUSH-74 的 Release run 46329897168 与 CI run 46329869614 本轮已核查，结论 **success**（head 66c4d40b），发版链闭合。
- 目标：Concat 计划 P1-3（多轨道时间线）第三步——前端按轨渲染 + 轨道区 UI：轨道区按 `tracks` 各成一行，片段按 `track` 落行，片段表下拉框与块身拖拽都能跨轨移动（调 PUSH-74 的 `move_clip_to_track` 命令）。

## 改了什么

- `apps/agent-cut/src/timeline.ts`：
  - 新增轨道模型：`TrackKind`（"video" | "audio" | "title"）、`Track`、`DEFAULT_TRACK_ID = "v1"`、`defaultMainTrack()`、`mainTrackId()`（首条 video 轨，否则首条轨，与后端同规则）、`trackLabel()`（"名称 · 类型"，主轨标"（主轨）"）、`isValidTrackKind()`（类型谓词）。
  - `Clip` 新增 `track: string`，`Timeline` 新增 `tracks: Track[]`。
  - `parseTimeline`：解析 `tracks`（缺失/空数组默认一条主视频轨；非法类型抛错拒绝，与后端 serde 一致）；片段缺失 `track` 默认落主轨；`tracks` 与 `track` 进入已知字段（不再进 `extra`）。
  - `serializeTimeline`：写回 `tracks` 与每片段 `track`。
  - `totalDuration`：只计主轨片段之和，减去连接两个主轨片段的转场重叠（每转场最多 1 秒），与后端 `total_duration()` 同公式；叠加轨不拉长总时长，跨轨转场不参与扣除。
  - `validateLocally`：新增轨道 id 为空/重复、轨道类型非法、片段轨道不存在、转场连接不同轨道四项校验；转场时长上限检查只在同轨相邻时做。
  - `SAMPLE_TIMELINE`：补 `tracks: [主轨]` 与每片段 `track: "v1"`。
- `apps/agent-cut/src/main.ts`：
  - `renderTrack()` 重写为按轨分行：每条轨道一行（表头 `trackLabel`），片段按 `track` 落行，转场标记只画在同一轨道上全局相邻的片段之间；未知轨道 id 的片段单独成行（不丢显示，校验会报错）；空轨道显示"空轨道，把片段拖到这里"。
  - `moveClipToTrack(index, trackId)`：Tauri 内发 `move_clip_to_track` 命令走后端 History（可撤销）；浏览器预览下走本地快照栈，同样先拦住会让转场跨轨的移动（邻片已在目标轨上时不拦，与后端 `validate` 一致）、未知轨道拒绝；移到当前轨道是无操作；被拒时提示原因并重绘（本地一个字没改）。
  - 片段表新增"轨道"列：每行一个下拉框（`trackOptions`，未知轨道值多渲染一项原值并选中），`change` 事件调 `moveClipToTrack`；信息区摘要新增轨道数。
  - 跨轨拖拽：按住片段块身（非右缘手柄）上下拖到另一行轨道，松手提交；拖动中目标行虚线高亮（当前行不高亮）；只点住不换行无操作。时长拖拽路径未动（手柄分支先行判断）。
  - `diffTimelineCommands` 增加 clip `track` 差量 → `move_clip_to_track`（行内编辑差量完整）；`addClipToTimeline` 本地降级新片段落主轨（`mainTrackId`，与后端 `AddClip` 一致）；轨道卡标题与说明更新；顶部功能清单新增第 20 条。
- `apps/agent-cut/src/style.css`：`.track` 改为纵向多行容器；新增 `.track-lane` / `.track-lane-head` / `.track-lane-clips` / `.lane-empty` / `.track-lane.drag-target`（虚线高亮）；`.clip-block` 加 `cursor: grab` 与 `touch-action: none`（块身拖拽不触发触摸滚动）。
- `apps/agent-cut/e2e/timeline-format.mjs`：纯函数断言 20 → 24（新增 21 双轨解析往返 + 主轨判定、22 旧文件迁移主轨、23 总时长只计主轨、24 跨轨转场/未知轨道/重复 id/非法类型拒绝）。
- `apps/agent-cut/e2e/interaction.mjs`：e2e 21 → 25（新增第 19 项：上传双轨 timeline.json——v1 主轨 3+3 秒、转场 0.5 秒，v2 叠加轨 10 秒；断言两行、总时长只计主轨 5.5 秒；下拉框把第 3 个片段换到 v1 后 15.5 秒、v2 行变空；撤销回到 5.5 秒；带转场的第 1 个片段拖到 v2 行被拒绝、分布与总时长不变）。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 渲染规划未动：overlay 的 ffmpeg 叠加仍是下一步（P1-3 第四步）；跨轨移动的片段能进叠加轨，校验兜底已在。
- 放置规则未动：同轨重叠、放不下自动上移空闲轨仍是后续步骤（需片段 start 字段或放置算法，设计时定）。
- 新增轨道的 UI 入口未做：时间线现在只能加载带多轨的文件，界面里没有"新增轨道"按钮（后续步骤或与渲染第四步一起定）。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69，PUSH-70/71/72/73/74/75 的小节待补）。

## 验证

- `npm run build`（tsc + vite）通过。
- `npm run test:timeline` **24/24**（20 旧 + 4 新增）。
- `npm run test:e2e` **25/25**（21 旧 + 4 新增记录：双轨两行 + 总时长 5.5 秒、下拉框换轨 15.5 秒 + 空轨提示、撤销回 5.5 秒、带转场拖拽跨轨被拒并提示原因）。
- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core **84/84**、MCP **23 单元 + 1 stdio**、Tauri **19/19**（Rust 本轮未改，回归通过；clippy 未重跑，Rust 文件零改动）。
- 环境：Tauri 开发库链接仍在；本轮 `cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- P1-3 第四步：render.rs 按轨分层产 ffmpeg 滤镜（overlay 叠加）+ e2e 两轨叠加断言；同轨重叠放置自动换轨（需片段 start 字段或放置算法，设计时定）。
- 界面新增轨道入口（"新增轨道"按钮 + 轨道改名/删除，待定是否与渲染第四步同轮）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（STATUS.md 目前只写到 PUSH-69）。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
