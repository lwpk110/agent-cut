# PUSH-59 — Android APK 进发版流程（Concat 计划 P0-6）

- 时间：2026-11-29 19:26 轮（实际执行 20:17 起）
- 提交：bf779fe2（功能）
- 目标：手机上能装上 agent-cut——发版流程产出 debug APK（Concat 计划 P0-6，debug 先行，签名后补）。

## 改了什么

- `apps/agent-cut/src-tauri/gen/android/`：`cargo tauri android init --ci --skip-targets-install` 生成并进仓库（Gradle 9.6.1 / AGP 9.3.1 / Kotlin 2.2.10 / compileSdk 37 / minSdk 24，包名 `com.lwpk110.agent_cut`，应用 id 与 `tauri.conf.json` 的 `com.lwpk110.agent-cut` 对应）。构建时再生的文件不进仓库：`tauri.settings.gradle`（含本机 cargo registry 绝对路径）、`app/tauri.build.gradle.kts`、`app/tauri.properties`、`app/proguard-tauri.pro`、`app/src/main/assets/tauri.conf.json`、`app/src/main/assets/music/*.mp3`（构建时 CLI 按 `bundle.resources` 从仓库 `assets/music/` 重新同步，本地验证 md5 与源文件一致）。
- `.github/workflows/release.yml`：新增 `build-android` 任务（`needs: [verify, build-linux]`，排在 Linux 打包之后，保证 `gh release upload` 时 Release 已存在）。步骤：checkout → Rust stable + `aarch64-linux-android` target → JDK 17（Temurin）→ Node 24 → `android-actions/setup-android@v3` 装 SDK → `sdkmanager "ndk;27.2.12479018"` 并写 `NDK_HOME` → `npm ci` → `chmod +x gradlew`（API 推送写死 100644，须先恢复执行位）→ `npx tauri android build --debug --apk --target aarch64` → `gh release upload <tag> agent-cut_0.1.0_arm64-debug.apk --clobber`。只编 arm64、未签名 debug 包；APK 不进 `latest.json`（更新器只覆盖桌面端）。
- `docs/MOBILE.md`：现状更新（gen/android 已生成、CI 出 debug APK、真机仍未验证）；Android 验证步骤更新（环境已就绪、init 已做、加第 6 步“从 Release 下 APK 直接装机验证”）；新增“本机 Android 环境与已知限制”一节。
- `docs/RELEASE.md`：发版步骤第 4 步补 Android 任务说明；新增“Android APK（debug）”一节（产物名、安装方式、签名冲突提示、进仓库与不进仓库的文件划分、gradlew 权限位、本机限制）。
- `CHANGELOG.md`：新增 Android APK 条目。`STATUS.md`：本节。

## 本机环境

- 新装：JDK 17（`openjdk-17-jdk-headless`，apt）、Android SDK `~/Android/sdk`（cmdline-tools 13114758 + platform-tools + platforms;android-34 + build-tools;34.0.0，`curl` 下载、`sdkmanager` 只用于列已装包）、NDK r27c 已有（`~/Android/android-ndk-r27c`）。
- `cargo check -p agent-cut --target aarch64-linux-android` 通过（须把 NDK clang 目录加进 PATH，否则 `cc-rs` 报找不到 `aarch64-linux-android-clang`）。

## 本机已知限制：JVM 发不出网（已定位到沙箱策略，不是配置问题）

- 现象：`sdkmanager` 装包时 `doTunneling` 报 `NoSuchElementException`；独立 Java 程序 `HttpsURLConnection` 到 `dl.google.com` 同样失败；`curl`（同代理、同地址）返回 200。
- 根因：沙箱禁了 JVM 进程的直接 TCP——Java socket 直连代理端口收到的是沙箱拦截提示文本（“Other TCP connections is turned off for this assistant……把 other_tcp 从 Deny 改为 Ask”），不是 HTTP 响应，`HttpURLConnection` 解析状态行失败。给 JVM 配代理系统属性（`https.proxyHost/Port/User/Password` + `javax.net.ssl.trustStore` 导入出口 CA）也无济于事，拦的是 TCP 本身。
- 后果：本地 `tauri android build` 在 gradlew 下载 Gradle 9.6.1 发行版处失败（Rust 侧已就绪：Tauri CLI 按 `NDK_HOME` 配好了四路 ABI 的 linker，`cargo check` 通过）。**本地不产 APK，CI 产**——GitHub Actions runner 不受本机沙箱限制。不要在本机反复重试 Gradle 下载；改策略需用户在 Muse 设置里把 `other_tcp` 从 Deny 改为 Ask，该决定留给用户，本轮不追。
- 另：`cargo check` 前发现 Tauri 开发库 4 条 `.so` 符号链接第 7 次丢失（重启后复发），已手工补回。

## 验证

- `cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过——core 43/43、MCP 18 单元 + 1 stdio、Tauri 15/15；`cargo clippy --workspace --all-targets` 无警告。
- 前端：本轮未改前端；`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。
- `release.yml` 与 `ci.yml` 经 `yaml.safe_load` 校验通过。
- 待 CI 验证（推后核查）：Release run 里 `build-android` 成功、Release 出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物：14 + APK）；同时看 macOS job 是否复现 PUSH-57 的失败（PUSH-58 留下的待查项）。

## 下一步

- P1-1：命令模型进 core（typed Command + 事务提交 + 撤销下沉）。
- 待查：macOS Release job 失败根因（若本轮重打仍失败，改工作流把各平台产物的上传收敛到单一发布 job）。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
