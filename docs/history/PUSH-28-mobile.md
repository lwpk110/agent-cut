# PUSH-28 — 移动端媒体选择接线（MediaStore / PhotoKit）

功能名：移动端系统选择器接线 + capability 文件 + 真机验证文档

commit message 建议：`feat(mobile): 系统选择器接线与 capability 文件`

涉及文件：

- apps/agent-cut/src-tauri/src/mobile_media.rs — 新模块：`pick_mobile_media` 实现（移动端调 dialog 插件 `blocking_pick_files`，扩展名白名单过滤；桌面端返回中文错误）；`MOBILE_MEDIA_EXTENSIONS`、`is_allowed_mobile_media`、`PickedMedia`（`is_path` 区分文件路径与 `content://` 链接）；2 个单元测试；桌面非测试构建下三处移动端专用项加 `#[allow(dead_code)]` 并注明原因。
- apps/agent-cut/src-tauri/src/lib.rs — 注册 `mobile_media` 模块与 `pick_mobile_media` 命令（Tauri 八命令），`run()` 里加 `.plugin(tauri_plugin_dialog::init())`。
- apps/agent-cut/src-tauri/Cargo.toml — 新增 `tauri-plugin-dialog = "2"`（2.8.4）、`tauri-plugin-fs = "2"`（FilePath 类型用）。
- Cargo.lock — 随上条同步更新（新增 rfd、tauri-plugin、tauri-plugin-dialog、tauri-plugin-fs 等）。
- apps/agent-cut/src-tauri/capabilities/mobile.json — 新 capability：`identifier: "mobile"`，`platforms: ["android", "iOS"]`，只放行 `dialog:allow-open`。
- apps/agent-cut/src/timeline.ts — 新增 `PickedMedia` 类型（`display`、`is_path`）。
- apps/agent-cut/src/main.ts — 媒体卡片加「从手机相册选择」按钮：调 `pick_mobile_media`，列出已选文件，`content://` 链接注明需先复制到本地文件；桌面端显示后端错误原文，浏览器预览下提示需在移动端应用内使用。
- docs/MOBILE.md — 移动端文档：接了什么（Android `ACTION_GET_CONTENT` / MediaStore、iOS `PHPickerViewController` / PhotoKit，均已核对插件源码）、`content://` 缺口、Android / iOS 真机验证步骤、移动端分支编译检查结果。
- CHANGELOG.md — 新增移动端接线条目，测试计数 51 → 55，「已知未完成」更新（接线已写好，真机未验证）。
- STATUS.md — 追加 PUSH-28 一节（权限名核对、平台大小写坑、dead_code 修法、Android 交叉检查通过）。

不列入清单（不推）：PUSH-28 清单本身；`target/`（含新增的 Android target 检查产物）、`node_modules/`、`dist/`、`out/`；`~/.cargo` 与 `~/.cache/e2e/`（本机工具链与测试浏览器）。

验证：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过：core 32、MCP 12 单元 + 1 stdio 集成、Tauri 10）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过；`cargo check -p agent-cut --target aarch64-linux-android` 通过（退出码 0，移动端分支对 Android 目标能编译）。真机/模拟器点按未验证，`gen/android/` 与 `gen/ios/` 均未生成，见 docs/MOBILE.md。
