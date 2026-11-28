# 移动端（Android / iOS）

## 现状：接线已写好，真机未验证

移动端媒体选择的代码接线已完成，但**从未在真机或模拟器上跑过**。
本机是 Linux，没有 Android SDK / Xcode，`cargo tauri android init` /
`cargo tauri ios init` 都没跑过，`src-tauri/gen/android/` 与
`src-tauri/gen/ios/` 均不存在。本文件写清：接了什么、怎么验证、
缺什么。

## 接了什么

### 1. 系统选择器，不是全库扫描

应用**不扫描**整个相册。用户点「从手机相册选择」后：

- Android：`tauri-plugin-dialog` 打开 `Intent.ACTION_GET_CONTENT`
 （`CATEGORY_OPENABLE`），系统选择器由 MediaStore 支撑；
  插件源码里还留着 `TODO: ACTION_OPEN_DOCUMENT ??`，即未来可换成
  `ACTION_OPEN_DOCUMENT` 拿持久授权，目前用的是 `GET_CONTENT`。
- iOS：同一插件打开 `PHPickerViewController`（PhotoKit），
  只返回用户在选择器里点中的照片/视频。

两种情况都只返回用户选中的文件；取消返回空列表，不报错。

### 2. 命令与权限

- Rust 命令 `pick_mobile_media`（`apps/agent-cut/src-tauri/src/lib.rs`，
  实现在 `src-tauri/src/mobile_media.rs`）：移动端构建调 dialog
  插件的 `blocking_pick_files()`（带 `媒体` 扩展名过滤：视频 mp4 /
  mov / mkv / webm / m4v，图片 jpg / png / webp / gif / heic，音频
  mp3 / wav / ogg / m4a / flac）；桌面构建直接返回中文错误，
  界面提示用「添加并索引」选文件夹。
- capability 文件 `src-tauri/capabilities/mobile.json`：
  `identifier: "mobile"`，`platforms: ["android", "iOS"]`（注意
  iOS 的大小写，写成 `"ios"` 会在构建脚本解析时报错），只放行
  `dialog:allow-open` 一个权限（已核对插件源码里的权限定义）。
  桌面 capability `default.json` 未动（仍是默认拒绝）。
- 前端媒体卡片有「从手机相册选择」按钮：调命令、列出已选文件；
  桌面端显示后端错误原文，浏览器预览下提示需在移动端应用内使用。

### 3. 已知缺口：`content://` 链接

Android 选择器可能返回 `content://` URI 而不是文件路径。
命令会原样返回，界面标注“链接，需先复制到本地文件才能用于渲染，
暂不支持自动复制”，`is_path: false`。要真正用上这类文件，需要再做
一步“把 URI 内容复制到应用私有目录”的功能，目前没做。

## 怎么验证（需要真机或模拟器）

### Android

1. 装 Android Studio（含 SDK、NDK）与 JDK 17；设 `ANDROID_HOME` /
   `NDK_HOME`；装 Rust 的 `aarch64-linux-android` 等 target：
   `rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android`。
2. 在 `apps/agent-cut` 下跑 `cargo tauri android init`（生成
   `src-tauri/gen/android/`，按提示填包名等；生成物是否进仓库，
   按 Tauri 官方建议决定）。
3. 连一台 Android 真机（开 USB 调试）或启动模拟器。
4. `cargo tauri android dev`：打开应用 → 媒体卡片 → 「从手机相册选择」→
   在系统选择器里挑一个视频和一张图片 → 确认界面列出所选文件，
   路径可用；再取消一次，确认返回空列表不报错。
5. 另测一个点：选一个不在本机存储、只在云端（Google 相册）的项目，
   看返回的是路径还是 `content://`，记录结果。

### iOS（仅 macOS 机器）

1. 装 Xcode（含命令行工具）与 CocoaPods；装 Rust 的
   `aarch64-apple-ios` / `aarch64-apple-ios-sim` target。
2. 在 `apps/agent-cut` 下跑 `cargo tauri ios init`。
3. 真机（需 Apple Developer 账号与 provisioning）或模拟器上跑
   `cargo tauri ios dev`，按 Android 第 4 步同样验证一遍。
4. 注意：PHPicker 不需要 `NSPhotoLibraryUsageDescription` 授权，
   但若后续改用全库访问则需要，届时再补 Info.plist。

## 移动端分支的编译检查

`mobile_media.rs` 里 `#[cfg(mobile)]` 的分支在 Linux 构建中不参与
编译。本机已做过一次真正的交叉检查（2026-11-28）：

- `rustup target add aarch64-linux-android`（rust-std 能下载），
  再跑 `cargo check -p agent-cut --target aarch64-linux-android`，
  **通过，退出码 0**。移动端分支（含 dialog 插件的
  `blocking_pick_files` 调用）对 Android 目标能编译。
- 注意：`RUSTFLAGS="--cfg mobile" cargo check` 这条捷径行不通——
  在 Linux 目标上强行开 `cfg(mobile)` 会让 `tauri-runtime-wry`
  同时编两套平台实现，报 `conflicting implementations`；这是
  捷径本身的问题，不是本项目代码的问题。
- iOS 目标（`aarch64-apple-ios`）没试：本机 Linux 上即使装了 target，
  编译也可能缺 Apple SDK，只记为未验证。
- 但这只是编译检查，不等于移动端能跑；真正的验证仍需上面的真机步骤。
