# PUSH-65 — Tauri 历史命令层（P1-1 第三步的后端层）

- 时间：2026-11-30 00:26 轮
- 提交：3156f1c4（功能）+ 待填（清单同步进 docs/history/）
- 发版：重打 v0.1.0-dev 到新提交；Release run 待核查。
- 目标：P1-1 第三步的后端层——前端 mutation 改走 core `History` 之前，先把 Tauri 侧的命令接好（`init_timeline_history` / `apply_timeline_command` / `timeline_undo` / `timeline_redo`），前端迁移是下一步（PUSH-66 候选）。

## 本轮先核查的远程状态

- PUSH-64 的 Release run 46279349994（head 72df201a）已完成，结论 **success**；CI run 46279292870 同样 success。Release v0.1.0-dev 现为 **15 个产物**，`agent-cut_0.1.0_arm64-debug.apk`（178.9 MB）已在列——Android APK 首次成功进发版，Concat P0 六项全部落地且发版链闭合。
- 日志 zip 仍拿不到：两条审批（2026-11-29 18:29 / 21:27 CST 发起，`*.blob.core.windows.net`）仍未批准，需用户在审批卡上点“始终允许”才放行。本轮不再重复尝试下载。

## 改了什么

- `apps/agent-cut/src-tauri/src/lib.rs`：
  - 新增四个 Tauri 命令（命令总数 10 → 14），状态为 Tauri 托管的 `Mutex<Option<History>>`（与 `MediaLibrary` 并列 `.manage`）。
  - `init_timeline_history(json)`：解析时间线进 core `History`，旧历史清空；非法 JSON 拒绝且不建历史。
  - `apply_timeline_command(command_json)`：解析一个 core `Command` JSON、经 `History::apply` 执行；一次真改动 = 一步，拒绝的命令与无操作不进栈、时间线与栈都不变；`Batch` 整批原子。
  - `timeline_undo()` / `timeline_redo()`：空栈时明确报错（“没有可撤销/重做的操作”），不静默无操作；未初始化先调任一命令报错“尚未加载时间线，请先调用 init_timeline_history”。
  - 返回 `HistoryState`：当前时间线 + 中文提交描述（`description`，仅 apply 成功提交时有）+ `can_undo` / `can_redo` + 栈深，前端据此开关撤销按钮无需二次往返。
  - 实现沿用本文件既有模式：可测的纯 `*_impl` 函数（`init_timeline_history_impl` / `apply_timeline_command_impl` / `timeline_undo_impl` / `timeline_redo_impl`）+ 只加锁的薄命令层；文件头命令清单同步为十四条。
- `apps/agent-cut/src-tauri/Cargo.toml`：描述同步更新（validation / history-backed editing / render planning）。
- `CHANGELOG.md` 与 `STATUS.md`：补 PUSH-65 条目；STATUS 文档索引更新为 PUSH-01 至 PUSH-65（65 份）；PUSH-64 的“未做”改为本轮核查结果（Release success、15 个产物、APK 在列）。
- 前端未改动：`main.ts` 仍用自己的快照栈，迁移在下一步。

## 验证

- `cargo fmt --all -- --check` 通过（初版一处测试换行被 fmt 修正）。
- `cargo test --workspace` 全过——core 54/54、MCP 21 单元 + 1 stdio、Tauri 19/19（新增 4 项：未初始化先调三个命令报错、非法 JSON 拒绝且不建历史、重加载清空栈、提交/无操作/拒绝/撤销/重做往返、Batch 原子性）。
- `cargo clippy --workspace --all-targets` 干净。
- 前端未改动：`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。
- 环境：本轮 Tauri 开发库未丢失（`~/.tauri-libs/` 22 个链接仍在），无需恢复脚本；cargo 在 `~/.cargo/bin/`（不在默认 PATH）。

## 下一步

- PUSH-66 候选：前端 `main.ts` 的 mutation 改走这四个命令，先迁片段类操作（增/删/移/复制/分割/改时长/批量/缩放/微调/拖拽）；注意 e2e 在无 Tauri 的浏览器预览里跑，迁移时必须保留本地降级（`callTauri` 返回 null 时走本地逻辑），否则 20 项 e2e 会全灭。
- 另议：字幕增删改（行内改文本/起止、新增、删除）与标题/比例/帧率编辑不在 Command 枚举内——要么给 core 加 `set_subtitle_*` / `add_subtitle` / `remove_subtitle` / `set_title` / `set_aspect` / `set_fps` 命令，要么这几类编辑保留本地 JS、不进 core History；决定前不要混着迁，否则两套撤销栈会互相错位。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做；docs/README.md 的 history 范围仍停在 PUSH-62。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
