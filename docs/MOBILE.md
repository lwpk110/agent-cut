# 移动端（Android / iOS）

## 现状：Android 工程已生成、CI 出 debug APK；真机未验证

- `src-tauri/gen/android/` 已生成（2026-11-29，PUSH-59，`cargo tauri android init --ci`，包名 `com.lwpk110.agent_cut`，Gradle 9.6.1 / AGP 9.3.1 / compileSdk 37 / minSdk 24），并已进仓库；release 工作流的 `build-android` 任务每次发版编一个 arm64 debug APK（`agent-cut_0.1.0_arm64-debug.apk`）上传到 `v0.1.0-dev` Release，见 `docs/RELEASE.md` 的 Android APK 一节。首次发版时该任务失败（`setup-android` 默认装已不存在的 `tools` 包），PUSH-61 已修为显式包列表，待下次发版验证。
- 移动端媒体选择的代码接线已完成，但**从未在真机或模拟器上跑过**。
- `src-tauri/gen/ios/` 仍不存在（需 macOS + Xcode 才能 `cargo tauri ios init`）。
- 本机已有 JDK 17、Android SDK（cmdline-tools + platform-tools + platforms;android-34 + build-tools;34.0.0）与 NDK r27c（`~/Android/`），`cargo check -p agent-cut --target aarch64-linux-android` 通过；但本机沙箱禁了 JVM 的直接 TCP，Gradle 发行版与 AGP 依赖在本地下载不到，`tauri android build` 本地会在 gradlew 下载处失败——Android 产物以 CI 的 Release run 为准，见下节“本机 Android 环境与已知限制”。本文件写清：接了什么、怎么验证、缺什么。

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

### 3. `content://` 链接已接通：复制到本地（PUSH-35）

Android 选择器可能返回 `content://` URI 而不是文件路径。
现在选完后自动处理，不再只标注“暂不支持”：

- 新命令 `copy_mobile_media_to_local(uri)`（`mobile_media.rs`）：
  读取走 fs 插件 `app.fs().open(...)`——这是 dialog 插件文档推荐
  的读法：Android 端 fs 插件经 Kotlin `FsPlugin.getFileDescriptor`
  把 `content://` 解析成文件描述符，iOS 端对 `file://` 做
  security-scoped 打开，桌面端直接打开路径与 `file://`。
  读到的是 `std::fs::File`，再用 `std::io::copy` 流式复制，
  大视频不整段进内存。
- 副本落在应用私有目录 `app_data_dir()/imports/`，文件名
  `import-<URI 哈希 16 位十六进制>.<扩展名>`：同一 URI 重选会
  覆盖同一文件，不堆积；扩展名取 URI 最后一段，须在白名单内，
  否则为 `.bin`——很多 `content://` 本来就没有文件名，字节是
  原样复制的，ffmpeg 仍可按内容探测格式。
- 前端选完后自动逐个复制：成功的就地换成本地路径（`is_path`
  变 true），失败的保留原样并在列表上方汇总提示“已复制 X 个，
  Y 个复制失败”。
- 复制成功的文件自动调 `add_media_file` 加入媒体索引（PUSH-36）：
  之后可在媒体搜索中找到并直接挂到时间线；无扩展名的 `.bin`
  复制件无法按扩展名识别类型时不入索引，但文件已在本地，仍可
  直接用于渲染，提示里会说明有几个未入索引。
- `content://` 在非 Android 构建上直接拒绝并给中文说明；
  fs 插件已在 `lib.rs` 里注册（`.plugin(tauri_plugin_fs::init())`），
  否则 `app.fs()` 会 panic。前端不调 fs 插件的 JS API，
  capability 文件不用改。
- 仍未验证：真机上从云端（Google 相册）选一个项目，看返回的是
  路径还是 `content://`、复制是否成功，见下节第 5 步。

## 怎么验证（需要真机或模拟器）

### Android

1. 本机环境已就绪（2026-11-29，PUSH-59）：JDK 17（`openjdk-17-jdk-headless`）、Android SDK 在 `~/Android/sdk`（cmdline-tools 13114758 + platform-tools + platforms;android-34 + build-tools;34.0.0）、NDK r27c 在 `~/Android/android-ndk-r27c`；`ANDROID_HOME` / `NDK_HOME` / `JAVA_HOME` 需在构建前导出。Rust target `aarch64-linux-android` 已装。
2. `gen/android/` 已生成并进仓库，无需再跑 `cargo tauri android init`；若删了重建：`cargo tauri android init --ci --skip-targets-install`（构建时再生的文件不进仓库，见 `docs/RELEASE.md`）。
3. 连一台 Android 真机（开 USB 调试）或启动模拟器。
4. `cargo tauri android dev`：打开应用 → 媒体卡片 → 「从手机相册选择」→
   在系统选择器里挑一个视频和一张图片 → 确认界面列出所选文件，
   路径可用；再取消一次，确认返回空列表不报错。
5. 另测一个点：选一个不在本机存储、只在云端（Google 相册）的项目，
   看返回的是路径还是 `content://`，记录结果。
6. 快捷验证（不用 dev）：从 `v0.1.0-dev` Release 下载 `agent-cut_0.1.0_arm64-debug.apk`，`adb install` 到 arm64 真机/模拟器，打开能加载示例时间线即可（debug 包未签名，见 `docs/RELEASE.md`）。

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
- PUSH-35 复查：`copy_mobile_media_to_local`（fs 插件 `app.fs().open`
  + 流式复制）同样跑过 `cargo check -p agent-cut --target
  aarch64-linux-android`，通过，退出码 0。
- PUSH-59 复查（`gen/android/` 已生成后）：同样命令再次通过，
  退出码 0。注意 NDK 的 clang 不在默认 PATH 里，须把
  `~/Android/android-ndk-r27c/toolchains/llvm/prebuilt/linux-x86_64/bin`
  加进 PATH，否则 `cc-rs` 报 `failed to find tool
  "aarch64-linux-android-clang"`。

## 本机 Android 环境与已知限制（2026-11-29，PUSH-59）

- 已装：JDK 17（`openjdk-17-jdk-headless`，apt）；Android SDK
  `~/Android/sdk`（cmdline-tools 13114758 解压到
  `cmdline-tools/latest`，再装 platform-tools、platforms;android-34、
  build-tools;34.0.0）；NDK r27c（`~/Android/android-ndk-r27c`，
  之前轮次已下载）。
- **JVM 发不出网**：本机沙箱禁了 JVM 进程的直接 TCP（Java
  socket 直连代理端口会收到沙箱的拦截提示文本而非 HTTP 响应）。
  已实测三处：`sdkmanager` 安装包时 `doTunneling` 报
  `NoSuchElementException`；独立 Java 程序 `HttpsURLConnection`
  到 `dl.google.com` 同样失败；`curl`（同代理、同地址）返回 200。
  给 JVM 配代理系统属性（`https.proxyHost/Port/User/Password` +
  `javax.net.ssl.trustStore` 导入出口 CA）也无济于事——拦的是
  TCP 本身，不是认证或证书。SDK 包最终是 `curl` 下载、
  `sdkmanager` 只用来列出已装包（读本地仓库信息不走网）。
- 因此本地 `cargo tauri android build --debug --apk --target
  aarch64` 会在 gradlew 下载 Gradle 9.6.1 发行版处失败
  （`org.gradle.wrapper.Download.download` → `HttpsURLConnection`
  → 同一拦截），Rust 侧在此之前已就绪：Tauri CLI 按 `NDK_HOME`
  配好了四路 ABI 的 linker（`CARGO_TARGET_*_LINKER` 指向 NDK
  clang），`cargo check --target aarch64-linux-android` 通过。
- 结论：**本地不产 APK，CI 产**。GitHub Actions 的 runner 不受
  本机沙箱限制，`build-android` 任务用 `setup-java` + `setup-android`
  + `sdkmanager "ndk;27.2.12479018"` 装全套工具链，验证以该任务的
  Release run 为准。不要在本机反复重试 Gradle 下载——失败点不在
  配置，在沙箱网络策略；改策略需用户在 Muse 设置里把
  Direct network protocols 的 `other_tcp` 从 Deny 改为 Ask，
  该决定留给用户，本轮不追。
