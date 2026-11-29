# PUSH-66 — core 命令补齐：前端每个编辑都有命令（P1-1 第三步的第一步）

- 时间：2026-11-30 01:26 轮
- 提交：692ddda5（功能）+（清单同步进 docs/history/）
- 发版：（待重打 v0.1.0-dev 后核查）
- 目标：P1-1 第三步的前置——PUSH-65 留下的决定点（字幕增删改、标题/比例/帧率、片段字幕、BGM 音量不在 `Command` 枚举内，直接迁前端会让两套撤销栈错位）定下来：给 core 补命令，不保留本地 JS 编辑。补完后前端每个编辑都有对应的命令，迁移时不再有混合栈。

## 本轮先核查的远程状态

- PUSH-65 的 Release run 46285169367（head ce981f1f）已完成，结论 **success**；CI run 46285154641 同样 success。发版链闭合，PUSH-65 的 Tauri 历史命令层已随 dev 发版出去了。
- 日志 zip 仍拿不到：两条审批（2026-11-29 18:29 / 21:27 CST 发起，`*.blob.core.windows.net`）仍未批准，需用户在审批卡上点“始终允许”才放行。本轮不再重复尝试下载。

## 改了什么

- `crates/agent-cut-core/src/command.rs`：`Command` 从 14 种扩到 22 种，新增 8 种：
  - `set_clip_caption { index, caption }`（`null` 清除字幕）；
  - `add_subtitle { start, end, text }`、`remove_subtitle { index }`、`set_subtitle { index, start?, end?, text? }`（只给出的字段才改）；
  - `set_title { title }`、`set_aspect { aspect }`（`"9:16"` / `"16:9"`，与前端值一致）、`set_fps { fps }`（必须 > 0）、`set_bgm_volume { volume }`（0..=1，无 BGM 时拒绝）。
  - 每个新命令都有中文提交描述与明确拒绝原因（越界序号、起止非法、帧率为 0、音量越界、无 BGM 调音量）；非法值靠终态 `Timeline::validate` 兜底，被拒后时间线字节不变。`name()`、`apply_one()`、模块文档同步更新（命令集现已覆盖前端全部编辑，前端可把所有 mutation 都发给 `History`，不再跑第二套撤销栈）。
- `crates/agent-cut-mcp/src/lib.rs`：`edit_apply` 自动覆盖新命令（它直接走 `Command::from_json`），新增 1 项测试验证一批里混用字幕/标题/比例/帧率/BGM 音量命令一次生效、再删字幕也生效。

## 验证

- `cargo fmt --all -- --check` 通过（初版一处测试换行被 fmt 修正；另修一处 `assert_eq!(bgm, None)`——`Bgm` 未实现 `PartialEq`，改 `is_none()`）。
- `cargo test --workspace` 全过——core 58/58（新增 4 项：新命令全覆盖正向 + 无操作不提交、拒绝后字节不变 + 无 BGM 调音量、8 种命令的 MCP JSON 解析、History 里新命令撤销/重做往返）、MCP 22 单元 + 1 stdio（新增 1 项）、Tauri 19/19。
- `cargo clippy --workspace --all-targets` 干净。
- 前端未改动：`npm run build` 通过；node 断言 12/12；`npm run test:e2e` 20/20。
- 环境：本轮 Tauri 开发库未丢失（`~/.tauri-libs/` 22 个链接仍在），无需恢复脚本；cargo 在 `~/.cargo/bin/`（不在默认 PATH）。

## 下一步

- PUSH-67 候选：前端 `main.ts` 的 mutation 改走四个 Tauri 历史命令（PUSH-66 已把命令补齐，混合栈问题已解决）；注意 e2e 在无 Tauri 的浏览器预览里跑，迁移时必须保留本地降级，否则 20 项 e2e 会全灭。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做；docs/README.md 的 history 范围本轮随 PUSH-67 一并更新到 PUSH-67。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
