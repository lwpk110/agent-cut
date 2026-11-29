# PUSH-64 — Android APK 上传路径修正（`app-universal-debug.apk`）

- 时间：2026-11-29 23:26 轮
- 提交：c54eaeb2（功能）+ （清单同步进 docs/history/）
- 发版：重打 v0.1.0-dev 到新提交；Release run 待核查（重点仍是 `build-android` 与 APK，见下）。
- 目标：修掉 PUSH-63 之后 `build-android` 仍在第 11 步失败的问题，让 Release 出现 `.apk`（预期 15 个产物）。

## 本轮先核查的远程状态

- PUSH-63 的 Release run 46275178767（head c7b91611）已完成，结论 failure。job 结论：verify 门禁 success；Windows / macOS / Linux 三路打包全部 success；`build-android`（job 141386938557）failure——但失败点已从第 6 步移到第 11 步「Upload APK to release」，第 6 步「Install Android SDK」与第 10 步「Build debug APK (arm64)」均 success，说明 PUSH-63 的 `platforms;android-37.0` 修复生效。Release v0.1.0-dev 仍是 14 个产物，缺 APK。
- 日志 zip 仍拿不到：两条审批（2026-11-29 18:29 / 21:27 CST 发起，`*.blob.core.windows.net`）23:26 轮确认仍未批准，需用户在审批卡上点“始终允许”才放行。

## 根因（步骤结论 + 五处独立来源，未读日志原文）

- 第 10 步构建成功、第 11 步上传失败，说明 APK 已产出，但上传步骤的 `test -f outputs/apk/debug/app-debug.apk` 找不到文件——工作流硬编码的路径是错的。
- 不开 `--split-per-abi` 时 Gradle 把产物命名为 "universal"：正确路径是 `outputs/apk/universal/debug/app-universal-debug.apk`。五处独立来源，均为同一条命令 `tauri android build --apk --debug --target aarch64`：
  1. Datler《Android Toolchain Setup》文档：APK 是 `apps/desktop/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`。
  2. tauri-plugin-serialplugin 文档：`tauri android build --debug` 后 `adb install .../outputs/apk/universal/debug/app-universal-debug.apk`。
  3. Erik Horton 博客：`adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`。
  4. Praison 文档：明说 "the `universal` segment in the output path is Gradle's name for 'not split per ABI'"。
  5. EasyTier DeepWiki：`outputs/apk/universal/release/app-universal-release.apk`。

## 改了什么

- `.github/workflows/release.yml`：`build-android` 的「Upload APK to release」步骤不再硬编码文件名，改为 `find apps/agent-cut/src-tauri/gen/android/app/build/outputs/apk -name 'app-*-debug.apk' | head -n 1` 定位产物（找不到时仍报错并列出全部 `*.apk`），再 `cp` 成 `agent-cut_0.1.0_arm64-debug.apk` 后 `gh release upload --clobber`；这样将来改 `--split-per-abi` 产出 `app-aarch64-debug.apk` 也能用。注释补了 PUSH-64 说明与五处证据来源。
- `docs/RELEASE.md`：Android 一节补第三次失败记录。
- `CHANGELOG.md` 与 `STATUS.md`：补 PUSH-64 条目；STATUS 文档索引更新为 PUSH-01 至 PUSH-64（64 份）；PUSH-63 的“未做”改为本轮核查结果。

## 验证

- `release.yml` YAML 校验通过。
- 无代码改动，不跑 cargo / npm 门禁。
- 本机无法验证 Android 构建：沙箱禁 JVM 直接 TCP；以 CI 的 `build-android` 任务为准。

## 下一步

- 核查 PUSH-64 的新 Release run：`build-android` 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做；docs/README.md 的 history 范围仍停在 PUSH-62。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
