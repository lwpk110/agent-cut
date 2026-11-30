# PUSH-77 — 新增轨道入口（P1-3 第五步·core 命令 + 前端 UI）

- 时间：2026-11-30 11:26 轮
- 提交：功能提交 67731b05 + 清单同步提交（待填）
- 发版：v0.1.0-dev 重打到新提交（待核查）
- 目标：Concat 计划 P1-3（多轨道时间线）第五步——轨道的增/改名/删有了
  UI 入口；命令层先行（PUSH-74 `move_clip_to_track` 的先例），前端
  与 MCP 都走同一套命令，不再另起一套本地编辑逻辑。

## 改了什么

- `crates/agent-cut-core/src/command.rs`（`Command` 新增三条）：
  - `add_track{kind, name?}`：新轨道 id 按类型前缀 + 最小未用序号自动编
    （video→`v`、audio→`a`、title→`t`，如 `v2`、`a1`）；默认名取大写前
    缀 + 同号（`V2`、`A1`、`T1`）；可给自定义名，空白自定义名拒绝、不静
    默兜底；删掉 v2 再新增会复用 v2（`next_track_id` 从 1 往上找最小未用号）。
  - `rename_track{track, name}`：轨道改名，空名拒绝；改成现名是无操作、
    不进撤销栈（`apply` 前后序列化比对）。
  - `delete_track{track}`：删轨道；主轨拒绝、有片段的轨道拒绝（提示先
    移走片段）、不存在的轨道拒绝；空的非主轨可删。
  - 三者都走 `History`，一步撤销/重做；`name()`、`edit_apply` 描述同步。
- `crates/agent-cut-mcp/src/lib.rs`：`edit_apply` 工具描述补三条新操作
  （含拒绝规则）；MCP 本身零接线——`Command::from_json` 共用解析。
- `apps/agent-cut/src/timeline.ts`：新增纯函数 `suggestTrack(t, kind)`，
  与后端 `next_track_id` 同规则算 id 与默认名（浏览器预览本地降级用）。
- `apps/agent-cut/src/main.ts`（前端）：
  - 轨道区上方新增类型选择（视频/音频/标题）+ 「＋ 新增轨道」按钮，
    发 `add_track` 命令（Tauri 内走后端 History，浏览器预览走本地降级）。
  - 轨道区每行表头：`✎` 改名、空轨道 `✕` 删除；主轨没有删除按钮；未知
    轨道行不带操作按钮。改名是行内输入框（回车 / 失焦提交、Esc 取消，
    发 `rename_track`；空名与改成现名不发命令、不进栈）。删除发
    `delete_track`，后端拒绝时原因显示在加载卡状态行；删除后片段表
    的轨道下拉框与信息区同步重建。
  - 顶栏注释补第 21 项功能说明；轨道区提示文案补改名/删除说明。
- `apps/agent-cut/src/style.css`：`.track-lane-head` 改 flex 布局；
  `.lane-btn`（✎/✕，删除 hover 变红）、`.lane-rename-input`、
  `.track-add-row` 样式。
- `CHANGELOG.md`：新增条目。

## 不在本轮做的

- 音频轨混音未做：音频轨片段不进渲染（解析、校验、保留都在）。
- 标题轨标题卡未做：标题轨语义（caption 做 drawtext 还是 src 做全幅卡）待设计时定。
- 叠加轨内的转场未做：两叠加片段之间的转场仍是硬切。
- 放置规则未动：同轨重叠、放不下自动上移空闲轨仍是后续步骤。
- 文档待办未动：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **97/97**（94 旧 + 3 新增：新增轨道
  id/默认名/复用/空白名拒绝/JSON 往返、改名成功与无操作/空名/未知轨道
  拒绝、删除规则与撤销恢复）。
- `cargo test --workspace` 全过——core **97/97**、MCP **24 单元 + 1 stdio**
  （新增 1 项：edit_apply 一批新增音频轨 + 改名 + 删空轨，删主轨整批拒
  绝）、Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **25/25**
  （新增 1 项：`suggestTrack` 按类型前缀取最小未用序号、删后复用）；
  `npm run test:e2e` **29/29**（新增第 20 项，4 条断言：点按钮多一行空
  视频轨 v3、总时长不变；撤销回到两行；再新增复用 v3、改名“叠加二”、
  删除后回到两行；删有片段的 v2 被拒绝且主轨无删除按钮）。
- e2e 小插曲：第一版改名用三击全选输入框，Firefox 下三击未选中、
  输入追加成 “V3叠加二”；改成 Ctrl+A 全选后再输入，表头干净显示
  “叠加二 · 视频”。
- 环境：本轮开局 `cargo test --workspace` 链接失败——重启后 Tauri 开发库
  又丢了（第 11 次），跑 `scripts/restore-tauri-libs.sh` 恢复后通过；
  `cargo` 仍需 `source ~/.cargo/env`。

## 下一步

- PUSH-78：P1-3 收尾——叠加轨内转场 xfade、同轨重叠放置自动换轨（需
  片段 start 字段或放置算法，设计时定）、音频轨混音、标题轨标题卡；
  先做哪一件按优先级定。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
