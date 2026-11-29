# PUSH-61 — Android SDK 安装包列表修复（PUSH-59 发版失败根因）

- 时间：2026-11-29 20:26 轮
- 提交：29e70d44（功能）+ （待填，清单同步进 docs/history/）
- 发版：随 PUSH-60 一起重打 v0.1.0-dev，核查 `build-android` 是否成功、Release 是否出现 `.apk`。
- 目标：修掉 PUSH-59 发版里唯一失败的 job，让 debug APK 真正产出来。

## 根因

- PUSH-59 的 Release run 46262898100：verify 与三路桌面打包 success，`build-android` 在「Install Android SDK」一步失败。拉取 job 141348413306 日志原文：
  - `setup-android@v3` 的输入是默认的 `packages: tools platform-tools`；
  - 它先下载了 cmdline-tools 12266719（16.0）、接受了 7 个许可证，然后 `sdkmanager` 报 `Warning: Failed to find package 'tools'`，exit code 1，action 随之报错退出。
  - `tools` 是旧版 SDK tools 包，已从当前仓库移除；新版 cmdline-tools（16.0）下 `sdkmanager --install tools` 必然失败。这不是网络问题，也不是本机沙箱问题，是工作流默认参数过期。

## 改了什么

- `.github/workflows/release.yml`（`build-android` 任务）：给 `setup-android@v3` 传显式 `packages`，去掉已不存在的 `tools`：
  - `platform-tools`
  - `platforms;android-37`（与 `gen/android` 的 compileSdk 37 / targetSdk 37 对应；之前本地装的是 android-34，与 compileSdk 不匹配，Gradle 构建时要另行下载）
  - `build-tools;34.0.0`（本地环境在用的版本）与 `build-tools;36.0.0`（AGP 9.3.1 的默认 build-tools 版本，双保险）
- `cmdline-tools-version` 保持默认 12266719（16.0），不钉旧版；NDK 步骤不变（仍由 `sdkmanager "ndk;27.2.12479018"` 安装）。
- `docs/RELEASE.md` 与 `docs/MOBILE.md` 的 Android 一节补上此故障记录与修复。

## 验证

- `release.yml` 与 `ci.yml` 经 `yaml.safe_load` 校验通过。
- 本机无法验证 Android 构建（沙箱禁 JVM 直接 TCP，见 PUSH-59）：以 CI 的 `build-android` 任务为准——重打 v0.1.0-dev 后看该 job 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- macOS job 本轮 success，未复现 PUSH-57 的失败——PUSH-58 留下的待查项结案，应为偶发 flaky。

## 下一步

- 重打 v0.1.0-dev 到 PUSH-60 + PUSH-61，核查新 Release run：verify、三平台、`build-android` 全绿，15 个产物齐全。
- P1-1 第二步：MCP `edit_apply` 改为发 core 命令。
