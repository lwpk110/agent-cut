# PUSH-60 — 命令模型进 core（Concat 计划 P1-1，第一步）

- 时间：2026-11-29 20:26 轮
- 提交：a6a82210（功能）+ （待填，清单同步进 docs/history/）
- 发版：本轮不重打——PUSH-59 的 Release run 46262898100 已跑完（见下），重打与 PUSH-61 的修复一起走。
- 目标：编辑不再是“改字段”，而是“命令”——P1-1 的 core 部分；前端与 MCP 改为发命令是下一步。

## 改了什么

- `crates/agent-cut-core/src/command.rs`（新增，约 700 行含测试）：typed `Command` 枚举，serde `"op"` 标签，名字与 MCP `edit_apply` 的操作一一对应——`add_clip` / `remove_clip` / `move_clip` / `duplicate_clip` / `split_clip` / `set_clip_duration` / `set_all_clip_durations` / `set_transition_duration` / `set_transition_type` / `scale_clips` / `shift_subtitles` / `set_bgm` / `clear_bgm` / `batch`（嵌套 batch 展平进同一原子单元）。
- `apply(timeline, command) -> Result<Option<Commit>, CommandError>`：先校验、克隆上改、整条时间线 `validate()` 通过才换入；拒绝的命令什么都不改（返回前序列化比对保证）；什么都没改的命令返回 `Ok(None)`、不产生提交。`Batch` 任一子命令失败整批拒绝。错误信息是中文大白话，可直接展示给用户。
- `History`：快照式撤销/重做栈（P0-2 前端语义下沉到 core）——一次真改动 = 一步；无操作（同值改类型、同位移动、无 BGM 时清除）与被拒绝的命令不进栈；`undo()` / `redo()` 返回 bool，`can_undo` / `can_redo` / `undo_depth` / `redo_depth` 供前端置灰按钮。
- `Command::from_json`：直接解析 MCP 工具已接受的 JSON（含旧 `fade` 别名 → cross-fade）；未知 op 是解析错误，不静默空转。
- 语义与现有实现完全一致（删/移/复制/分割不碰转场数组，分割中点等分、caption 跟随，缩放片段与字幕同倍数、四舍五入 0.1 秒，越界由最终校验拒绝、不静默钳制）。只学 Concat concat-doc 的模式，不看其命令实现逐行翻译。
- `crates/agent-cut-core/src/lib.rs`：`pub mod command` + 导出 `apply` / `Command` / `CommandError` / `Commit` / `History`。

## 本轮先核查的远程状态

- PUSH-59 的 Release run 46262898100 已完成，结论 failure：verify 门禁与 Linux / Windows / macOS 三路打包全部 success，**只有 `build-android` 失败**。Release v0.1.0-dev 现有 14 个产物（桌面端齐全，缺 APK）。
- 失败根因（拉取 job 141348413306 日志原文）：`android-actions/setup-android@v3` 默认 `packages: tools platform-tools`，但 `tools` 包已从当前仓库移除——cmdline-tools 16.0 的 sdkmanager 报 `Warning: Failed to find package 'tools'`，exit code 1。修复见 PUSH-61。
- macOS job 本轮 success，未复现 PUSH-57 的失败（PUSH-58 留下的待查项结案：那次失败后重跑通过，且本轮三平台全过，应为偶发 flaky）。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` 54/54（43 旧 + 11 新）：各操作正向、拒绝后原样不变、无操作不产生提交、Batch 原子性、缩放同步字幕、分割保留 caption、History 撤销/重做往返 + 空栈/失败不进栈、500 步定种子伪随机命令序列（LCG）——每步后仍校验通过、被拒的命令时间线字节不变。
- `cargo test -p agent-cut-mcp` 18 单元 + 1 stdio 通过；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets` 干净。
- 前端未改动：`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。
- `cargo test --workspace` 全过——core 54/54、MCP 18 单元 + 1 stdio、Tauri 15/15；`cargo clippy --workspace --all-targets` 干净。Tauri 链接一开始失败（见“环境”），apt 装回运行时库 + 补 4 条新开发链接后重跑全过。
- 前端未改动：`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。

## 环境

- Tauri 开发库第 8 次丢失（重启后复发），且比前 7 次严重：前 7 次只是 4 条 `.so` 符号链接丢了、运行时库 `.so.0` 都在；这次 `libwebkit2gtk-4.1.so` 成了断链（目标 `.so.0` 不存在），`libsoup-3.0.so.0` 与 `libjavascriptcoregtk-4.1.so.0` 全系统只剩旧 AppImage 打包目录里的副本；`dpkg -l` 里也没有 webkit2gtk / libsoup-3.0 / libgtk-3-dev / libdbus-1-dev——这些包从未以 dpkg 形式装过，之前靠手工符号链接顶着。
- 处理：`sudo apt-get update && apt-get install -y libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 libsoup-3.0-0` 成功装回（update 下载 71.7 MB 用了 10 分 37 秒，镜像只有 113 kB/s）；随后补 4 条新开发链接（`libdbus-1.so`、`libatk-1.0.so`、`libsoup-3.0.so`、`libjavascriptcoregtk-4.1.so`，另加已有的 4 条），`cargo test --workspace` 重跑全过（Tauri 15/15）。
- 教训：符号链接修补是第 8 次复发，根治办法是把 Tauri 需要的 -dev 包真正装进系统（`libgtk-3-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev libdbus-1-dev` 等），而不是每次补链接。之前 apt 装不回是因为 `libzstd-dev` 精确版本冲突与 `libappindicator3` 冲突；本轮 apt update 若能走完，下轮试只装运行时包 + 手工链接的组合是否稳定，或评估把这组库钉进一个本地恢复脚本。

## 下一步

- P1-1 第二步：MCP `edit_apply` 改为发 core 命令（`apply_one_operation` 退役，JSON op → `Command::from_json` → `apply`），前端 `main.ts` 的 mutation 逐步改走 `History`（先 MCP，后前端）。
- 待查：本机 apt 恢复后重跑 `cargo test --workspace`（Tauri 15 项）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
