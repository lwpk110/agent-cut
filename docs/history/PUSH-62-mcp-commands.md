# PUSH-62 — MCP `edit_apply` 改走 core 命令（P1-1 第二步）

- 时间：2026-11-29 21:26 轮
- 提交：2b737601（功能）+ （清单同步进 docs/history/）
- 发版：重打 v0.1.0-dev 到新提交；Release run 待核查（重点仍是 `build-android` 与 APK，见下）。
- 目标：MCP 的批量编辑不再自己实现 mutation，统一走 core 的 typed `Command`；`apply_one_operation` 退役。

## 本轮先核查的远程状态

- PUSH-60 + PUSH-61 的 Release run 46264732785（head 4b244131）已完成，结论 **failure**：verify 门禁与 Linux / Windows / macOS 三路打包全部 success，**`build-android` 再次失败**，仍是第 6 步「Install Android SDK」。
- PUSH-61 的修复本身没问题（工作流里显式 `packages` 已在 4b244131 中），但失败换了位置/原因——日志 zip 两次下载都超时未拿到（api.github.com 调用本身 `TimeoutError`，本机网络抖动），根因尚未看到日志原文，待查。Release v0.1.0-dev 仍是 14 个产物，缺 APK。
- macOS job 本轮 success，未复现 PUSH-57 的失败。

## 改了什么

- `crates/agent-cut-mcp/src/lib.rs`：
  - 删 `apply_one_operation` 与四个 helper（`op_usize` / `op_f64` / `op_str` / `round1`），共 211 行。MCP 里不再有第二份 mutation 实现。
  - `edit_apply_json` 改为：把 `operations` 数组逐个 `Command::from_json`（解析失败报“第 N 个操作解析失败”，仍带步号）→ 包成一个 `Command::Batch` → core `apply()`；`apply` 内部先校验、克隆上改、整条时间线 `validate()` 通过才换入，失败整批拒绝、原时间线不动。返回结构不变（`ok` / `applied` / `timeline_json` / `total_duration_secs` / `summary`）；空数组仍是 no-op，返回原时间线。
  - `edit_apply` 工具描述补上 `set_all_clip_durations{duration}`——这个操作以前只有 core 有、MCP 没有，现在 MCP 也能用（批量把全部片段设为同一时长）。嵌套 `{"op": "batch", "commands": [...]}` 同样可用，展平进同一原子单元。
  - 行为差异核查：core 的 14 种命令语义与旧 MCP 实现逐项一致（含 `shift_subtitles` 无字幕时拒绝、`scale_clips` 缩到 0 秒时拒绝、`set_bgm` 默认音量 0.3、旧 `fade` 别名解析）。错误文案有两处变化：缺字段/未知 op 以前是“第 N 个操作失败：操作缺少……/未知的操作”，现在是“第 N 个操作解析失败：命令 JSON 解析失败：……”——仍带步号，意思不变。
- `scripts/restore-tauri-libs.sh`（新增）：Tauri 开发库第 9 次丢失后的根治尝试。重启后 apt 装的运行时库也被清掉（dpkg 里无 webkit2gtk / libsoup-3.0 / javascriptcore 记录），但 `target/release/bundle/appimage/agent-cut.AppDir/usr/lib` 里有打包时收进来的完整运行时库（200 个 .so）。脚本把 11 个开发链接（webkit2gtk / javascriptcoregtk / soup-3.0 / gtk-3 / gdk-3 / dbus-1 / atk / atk-bridge / pango / cairo / gdk-pixbuf）指向 AppDir 或系统里的 `.so.0` 副本，集中到 `~/.tauri-libs/`；用法：`LIBRARY_PATH="$HOME/.tauri-libs" LD_LIBRARY_PATH="$HOME/.tauri-libs" cargo test --workspace`。以后重启丢库直接跑它，不再 apt 重装（apt 镜像 113 kB/s，重装一次 10 分钟以上）。
- `CHANGELOG.md` 与 `STATUS.md`：补 PUSH-62 条目与本轮环境记录。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test --workspace` 全过——core 54/54、MCP 21 单元（新增 3 项：`set_all_clip_durations` 正向 + 非法拒绝、嵌套 batch 成功与失败原子性、解析错误带步号）+ 1 stdio、Tauri 15/15（靠 `restore-tauri-libs.sh` 恢复链接，未 apt 重装）。
- `cargo clippy --workspace --all-targets` 干净。
- 前端未改动：`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。

## 下一步

- 拿到 `build-android` 失败 job（141354234316）第 6 步的日志原文，定位 PUSH-61 之后的新失败原因，再修一次（PUSH-63 候选）。
- P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`（先 MCP 已完成，后前端）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
