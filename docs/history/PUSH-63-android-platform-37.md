# PUSH-63 — Android platform 包名带次版本号（`android-37.0`）

- 时间：2026-11-29 22:26 轮
- 提交：b89716c2（功能）+ （清单同步进 docs/history/）
- 发版：重打 v0.1.0-dev 到新提交；Release run 待核查（重点仍是 `build-android` 与 APK，见下）。
- 目标：修掉 PUSH-61 之后 `build-android` 仍在第 6 步失败的问题。

## 本轮先核查的远程状态

- PUSH-62 的 Release run 46274105760（head 60f9960c）仍在跑：verify 门禁 success，三路桌面打包 in_progress，`build-android` 尚未出现（`needs: [verify, build-linux]`，等 Linux 打包建出 Release 后才排队）。
- 旧失败 job 141354234316（run 46264732785）的步骤结论已拿到：只有第 6 步「Install Android SDK」failure，其余步骤 skipped。日志 zip 仍拿不到——本轮调用被 sentinel 策略挡下（`policy_denied`，跳转目标 `*.blob.core.windows.net`）；另有两条待审批（2026-11-29 18:29 / 21:27 CST 发起），需用户在审批卡上点“始终允许”才放行。

## 根因（包名证据，未读日志原文）

- 从 API 37 起 platform 包名带次版本号：正确是 `platforms;android-37.0`，不是 `platforms;android-37`。三处独立来源：
  1. Appcircle《Android SDK Packages》文档：“from API 37 the platform package has a minor version, for example `platforms;android-37.0`”。
  2. 一个已发版项目的 README：`sdkmanager 'platforms;android-37.0' 'build-tools;36.0.0' 'build-tools;37.0.0' 'platform-tools'`。
  3. 某 GitLab CI：安装 `platforms;android-37.0` + `build-tools;37.0.0`，并校验 `platforms/android-37.0/android.jar`。
- 与 PUSH-61 的 `tools` 包失败是同一类错误（包名在当前仓库里不存在，sdkmanager 报 `Failed to find package`、exit 1），可信度高。Android 17（API 37）已于 2026 年 6 月发布，`android-37.0` 应在 stable 频道。

## 改了什么

- `.github/workflows/release.yml`：`build-android` 的 `setup-android@v3` 包列表由 `platform-tools platforms;android-37 build-tools;34.0.0 build-tools;36.0.0` 改为 `platform-tools platforms;android-37.0 build-tools;34.0.0 build-tools;36.0.0 build-tools;37.0.0`（37.0.0 是 AGP 9.3.1 对 compileSdk 37 的默认 build-tools；34.0.0 / 36.0.0 是已知可用的旧名，保留）。注释补了 PUSH-63 说明与三处证据来源。
- `docs/RELEASE.md`：Android 一节补第二次失败记录与日志待审批说明。
- `CHANGELOG.md` 与 `STATUS.md`：补 PUSH-63 条目；STATUS 文档索引更新为 PUSH-01 至 PUSH-63（63 份）。

## 验证

- `release.yml` / `ci.yml` YAML 校验通过。
- 无代码改动，不跑 cargo / npm 门禁。
- 本机无法验证 Android 构建：沙箱禁 JVM 直接 TCP；且本轮发现本地 JDK 17 也已被重启清掉（`java` 不在 PATH，`sdkmanager --list` 无法本地跑）。以 CI 的 `build-android` 任务为准。

## 下一步

- 核查 PUSH-63 的新 Release run：`build-android` 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做。
- 待用户决定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
