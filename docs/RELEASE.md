# 发版流程

## 版本号

语义化版本：`主.次.补丁`，当前开发版是 `0.1.0`（见工作区 `Cargo.toml`）。

- 补丁：修 bug、修测试、修文档。
- 次版本：加功能，保持 timeline JSON 兼容。
- 主版本：改 timeline JSON 字段或用户控制权原则，必须先讨论并同步更新原型、文档和 CHANGELOG。

## 发版步骤

1. 更新 `CHANGELOG.md`：把 `[0.1.0] — 未发布` 改成带日期的已发布段，列清楚新增、修复、已知未完成。
2. 确认本地三道门通过：
   - `cargo fmt --all -- --check`
   - `cargo test --workspace`
   - `cargo clippy --workspace -- -D warnings`
3. 打 tag 并推送：
   - `git tag v0.1.0`
   - `git push origin v0.1.0`
   - 注意：本仓库的推送走 GitHub API 的按功能提交流程，tag 推送前先确认 main 上所有功能都已上库。
4. CI 跑 `.github/workflows/release.yml`（tag 触发）：先跑 `verify` 任务（fmt、clippy `-D warnings`、`cargo test --workspace`、前端构建），通过后再由 `tauri-action` 在 Linux / Windows / macOS 三台机器上分别打包，产物自动上传到该 tag 的 GitHub Release。三台打包任务共用同一个 tag，`tauri-action` 会复用已创建的 Release，不会重复建。Android 另有一路 `build-android` 任务（见下），在 Linux 打包完成后用 `gh release upload` 把 debug APK 追加到同一个 Release。
5. 在 GitHub Releases 里写发布说明，贴 CHANGELOG 对应段，注明已知未完成与签名状态（未签名时写清楚各平台会有什么警告）。

## dev 预发布（可覆盖，用于看效果）

- Tag 名固定为 `v0.1.0-dev`（浮动 tag，不对应正式版本）。工作流按 tag 名含 `-dev` 自动把这次发布标为 Pre-release，正式版 tag（如 `v0.1.0`）仍是正式发布。
- 发一次：把 tag 指到 main 最新提交并推送，工作流自动跑 verify + 三平台打包，产物上传到 `v0.1.0-dev` 的 Release。首次发布：2026-11-28，`v0.1.0-dev`，见 https://github.com/lwpk110/agent-cut/releases/tag/v0.1.0-dev。
- 覆盖重发：dev 发布就是为了反复覆盖。先删旧的 Release 再删 tag，然后重新打 tag 推上去，工作流会重新跑并建一个新的 Pre-release：
  - GitHub 网页：Releases 里删掉 `v0.1.0-dev` 的 Release，再在 Tags 里删掉同名 tag。
  - 或用 API（见 `github.py` 的 `api` 命令）：`GET /repos/lwpk110/agent-cut/releases/tags/v0.1.0-dev` 取 id 后 `DELETE /repos/lwpk110/agent-cut/releases/{id}`，再 `DELETE /repos/lwpk110/agent-cut/git/refs/tags/v0.1.0-dev`，最后重新创建 tag。
  - 注意：只删 tag 不删 Release 的话，旧 Release 还在，新 tag 推上去后工作流可能复用旧 Release 而不是新建，所以两步都要删。
- dev 预发布和正式版共用同一条工作流与同一个 verify 门禁，区别只有 Pre-release 标记；未配签名时产物同样未签名。

## Tauri 打包五端

- 桌面：Windows（`.msi` / `.exe`）、macOS（`.dmg` / `.app`）、Linux（AppImage / `.deb` / `.rpm`），用 `cargo tauri build`。
- 移动端：Android（`cargo tauri android build`）、iOS（`cargo tauri ios build`，仅 macOS 机器）。
- 打包前必须先装好对应平台的系统依赖和 SDK，Linux 依赖见 `STATUS.md`，移动端见 `docs/MOBILE.md`。

## Android APK（debug，2026-11-29，PUSH-59）

`v0.1.0-dev` Release 里除 7 个桌面安装包 + 6 个 `.sig` + `latest.json` 外，还有一个 `agent-cut_0.1.0_arm64-debug.apk`，由 release 工作流的 `build-android` 任务产出：

- 构建命令：`npx tauri android build --debug --apk --target aarch64`（只编 arm64，绝大多数现代 Android 手机都是 arm64；x86_64 / armv7 模拟器暂不支持）。
- 产物是**未签名 debug 包**（无 keystore，见下节 Android 签名准备清单）：安装需在手机上允许“安装未知应用”，或用 `adb install agent-cut_0.1.0_arm64-debug.apk`；debug 包可与将来签名后的正式包共存（包名同为 `com.lwpk110.agent_cut`，签名不同时覆盖安装会报签名冲突，需先卸载其一）。
- 任务排在 Linux 打包之后（`needs: [verify, build-linux]`）：`gh release upload` 要求 Release 已存在，Linux 任务先由 `tauri-action` 把 Release 建出来；重发时 `--clobber` 覆盖旧 APK。
- `gen/android/` 已进仓库（`cargo tauri android init --ci` 生成，Gradle 9.6.1 / AGP 9.3.1 / compileSdk 37 / minSdk 24）；构建时再生的文件不进仓库：`tauri.settings.gradle`（含本机 cargo registry 绝对路径）、`app/tauri.build.gradle.kts`、`app/tauri.properties`、`app/proguard-tauri.pro`、`app/src/main/assets/tauri.conf.json` 与 `assets/music/*.mp3`（构建时由 CLI 按 `tauri.conf.json` 的 `bundle.resources` 从仓库 `assets/music/` 重新同步，本地已验证 md5 一致）。
- `gradlew` 经 GitHub API 推送后权限位是 100644（推送脚本写死该模式），工作流里先 `chmod +x gradlew` 再构建；本地从仓库重新检出后同样要先恢复执行位。
- 本机已知限制（见 `docs/MOBILE.md`）：开发沙箱禁了 JVM 的直接 TCP，Gradle 发行版与 AGP 依赖在本地下载不到，`tauri android build` 本地会在 gradlew 下载处失败；Android 产物以 CI 的 Release run 为准，不以本地构建为准。
- 首次发版失败与修复（2026-11-29，PUSH-61）：PUSH-59 的 Release run 46262898100 里 `build-android` 在「Install Android SDK」一步失败——`setup-android@v3` 默认 `packages: tools platform-tools`，但 `tools` 包已从当前仓库移除，cmdline-tools 16.0 的 sdkmanager 报 `Failed to find package 'tools'`、exit code 1。修复：工作流传显式 `packages: platform-tools platforms;android-37 build-tools;34.0.0 build-tools;36.0.0`（platform 与 compileSdk 37 对应；build-tools 34.0.0 是本地在用的版本，36.0.0 是 AGP 9.3.1 的默认值）。
- 第二次失败与修复（2026-11-29，PUSH-63）：PUSH-61 之后 Release run 46264732785 里 `build-android`（job 141354234316）仍在同一步失败。疑似原因：从 API 37 起 platform 包名带次版本号，正确名字是 `platforms;android-37.0`，而非 `platforms;android-37`——三处独立来源佐证（Appcircle《Android SDK Packages》文档；一个已发版项目的 README 用 `sdkmanager 'platforms;android-37.0'`；某 GitLab CI 安装 `platforms;android-37.0` 并校验 `platforms/android-37.0/android.jar`）。修复：包列表改为 `platform-tools platforms;android-37.0 build-tools;34.0.0 build-tools;36.0.0 build-tools;37.0.0`（37.0.0 是 AGP 9.3.1 对 compileSdk 37 的默认 build-tools）。注意：该 job 的日志原文至今未读到——日志 zip 的跳转目标（`*.blob.core.windows.net`）需用户在审批卡上点“始终允许”才放行，已有两条待审批（2026-11-29 18:29 / 21:27 CST 发起），在此之前只能凭步骤结论 + 包名证据定位。
- 第三次失败与修复（2026-11-29，PUSH-64）：PUSH-63 之后 Release run 46275178767 里 `build-android`（job 141386938557）的第 6 步 SDK 安装与第 10 步 APK 构建均已 success，只有第 11 步「Upload APK to release」失败——工作流硬编码的 `outputs/apk/debug/app-debug.apk` 不存在。不开 `--split-per-abi` 时 Gradle 把产物命名为 "universal"：`outputs/apk/universal/debug/app-universal-debug.apk`（五处独立来源：Datler 文档、tauri-plugin-serialplugin 文档、Erik Horton 博客、Praison 文档、EasyTier DeepWiki，均为同一条 `tauri android build --apk --debug --target aarch64` 命令）。修复：上传步骤用 `find outputs/apk -name 'app-*-debug.apk'` 定位产物再上传。日志原文仍未读到（同上，两条审批仍待用户点“始终允许”）。

## Linux 首次打包实录（2026-11-28，v0.1.0）

命令：`cd apps/agent-cut && npm run tauri build`（先跑 `npm run build`，再编 Rust release，最后打包）。

产物（`target/release/bundle/`，产物本身不进仓库）：

| 产物 | 大小 | SHA256 |
| --- | --- | --- |
| `agent-cut_0.1.0_amd64.deb` | 2,995,818 字节 | `c5772a1473d65d22fbfe79819354805a2dc6641015c27ed61d9dcf287ed1de55` |
| `agent-cut-0.1.0-1.x86_64.rpm` | 3,000,731 字节 | `b0708549073c0b60acfe0ac1da0aa5d36b94cf20878119e70b3d3db3dd3f4174` |
| `agent-cut_0.1.0_amd64.AppImage` | 81,644,024 字节 | `79e4fa8ce08056e9136e763dbc32a7579c0c0cb4637c7b1b4553fd20a356359e` |

冒烟：.deb 解包后 `ldd` 无缺失依赖，`xvfb-run` 下启动 25 秒不退出，仅两条可预期的 libEGL DRI3 警告（无头无 GPU）；AppImage 解包后 AppRun 同样 25 秒稳定运行，AppDir 内含 agent-cut.png 与 .desktop。`.deb` 依赖：`libwebkit2gtk-4.1-0, libgtk-3-0`。

构建中修掉的三处问题（再遇到按此处理，不要反复试同一种失败）：

1. Tauri 版本不一致：Rust crate 2.12.7 与 npm `@tauri-apps/api` 2.9.0 主次版本不同，`tauri build` 直接拒绝。修法：npm 侧升到 api 2.12.5 / cli 2.12.6，与 crate 同属 2.12。
2. 缺系统 dev 包：先是 `libdbus-sys` 构建脚本 panic（缺 `libdbus-1-dev`），随后链接找不到 `-lgtk-3` 等（5 个 dev 包的 `.so` 都缺）。修法：装 `libdbus-1-dev` 与 `libgtk-3-dev`、`libwebkit2gtk-4.1-dev`、`libsoup-3.0-dev`、`librsvg2-dev`、`libayatana-appindicator3-dev`。其中 `libzstd-dev` 依赖的 `libzstd1 (= 1.5.5+dfsg2-2build1.1)` 与系统 `+hatch2` 版冲突：把 `libzstd-dev` 的 .deb 下载后重打包，把依赖放宽为 `>=` 再安装，系统 lib 不降级。另注意：构建中途 dpkg 锁可能被系统自身的 os-intent 回放进程占用，等它结束再装。
3. AppImage 打包 panic `couldn't find a square icon`：原因是 `tauri.conf.json` 未声明 `bundle.icon`，打包器根本没发现 `src-tauri/icons/`（.deb 数据目录里一个图标都没有）。修法：跑 `npx tauri icon src-tauri/icons/icon.png` 生成完整图标集（52 个文件），并在 `tauri.conf.json` 的 `bundle.icon` 里显式列出 6 个主图标。

## 签名需要用户准备什么（检查清单）

签名用的东西全部放 GitHub 仓库的 Secrets 里（Settings → Secrets and variables → Actions），变量名与 `.github/workflows/release.yml` 一致；没配的项构建照常跑，但产物不签名，工作流日志里会打印“未配置”提示（只打印名字，不打印值）。macOS 任务在签名之前会先校验 `APPLE_CERTIFICATE`：证书缺失、不是有效 base64、不是 PKCS#12、密码不匹配、或未配 `APPLE_SIGNING_IDENTITY` 时，自动改走无签名构建，不会让整个发版失败（2026-11-28 首次 dev 预发布就因此失败过：证书 Secret 里是无效数据，`tauri build` 在 codesign 导入处报错；修后工作流遇到这种情况会打印 warning 并继续出未签名产物）。证书修好后下次打 tag 会自动恢复签名构建，无需改工作流。

### macOS（签名 + 公证）

准备：

1. 加入 Apple Developer Program（99 美元/年），在 Xcode 或开发者网站创建一个 Developer ID Application 证书，导出 `.p12` 文件并设密码。
2. 准备一个 App-Specific Password（Apple ID → 安全 → App-Specific Passwords），以及 10 位 Team ID。
3. 在仓库 Secrets 里加：
   - `APPLE_CERTIFICATE`：`.p12` 文件的 base64（`base64 -i Certificates.p12`）。
   - `APPLE_CERTIFICATE_PASSWORD`：导出 `.p12` 时设的密码。
   - `APPLE_SIGNING_IDENTITY`：例如 `Developer ID Application: 你的名字 (TEAMID)`。
   - `APPLE_ID`：Apple ID 邮箱。
   - `APPLE_PASSWORD`：上面准备的 App-Specific Password（不是 Apple ID 密码）。
   - `APPLE_TEAM_ID`：10 位 Team ID。
4. 打 tag 后，`tauri-action` 会把证书导入钥匙串、签名、自动公证。没配这些 Secrets 时 macOS 产物不签名、不公证，下载后 Gatekeeper 会拦。证书 Secret 里的内容必须是 `.p12` 的 base64：如果放错了内容（例如只放了 `.cer`、或 base64 损坏），工作流会打印 warning 并改出未签名产物，不会整个失败；发现 warning 后按第 3 步重新生成并替换 `APPLE_CERTIFICATE`（与密码、`APPLE_SIGNING_IDENTITY` 一起核对），下次打 tag 即恢复签名。

### Windows（Authenticode）

准备：

1. 向 CA 购买 OV / EV 代码签名证书（EV 需硬件密钥）。
2. 把证书指纹配进 `src-tauri/tauri.conf.json` 的 `bundle.windows`（`certificateThumbprint`、`digestAlgorithm`、`timestampUrl`），或把 pfx 与密码放 CI Secrets 交给构建步骤签名。**目前 `tauri.conf.json` 里还没配指纹**，所以即使现在打 tag，Windows 产物也是未签名的，SmartScreen 会警告。配好指纹后再打 tag 才会签名。
3. 更新器密钥见下节，与系统签名无关。

### Linux

不需要代码签名证书。发版时随包附 SHA256 校验和（见上表格式），用户下载后可自行核对。

### 自动更新器（密钥对）

更新器签名与上面三个系统的代码签名是两回事：它只证明更新包是官方发的、没被篡改。

准备（只做一次，密钥对一旦生成不要换，换了旧版就认不出新版）：

1. ~~本地跑 `npx tauri signer generate -w ~/.tauri/agent-cut.key`，按提示设密码（可不设）。生成两个文件：私钥 `agent-cut.key`（绝对保密）、公钥 `agent-cut.key.pub`（公开）。~~已完成（2026-11-28，PUSH-33）：`npx tauri signer generate -w ~/.tauri/agent-cut-updater.key --ci`，未设密码。私钥在 `~/.tauri/agent-cut-updater.key`（0600，不进仓库）；公钥已写入 `tauri.conf.json` 的 `plugins.updater.pubkey`。
2. ~~在仓库 Secrets 里加：
   - `TAURI_SIGNING_PRIVATE_KEY`：私钥文件全文。
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：生成时设的密码（没设就不加）。~~已完成（2026-11-29，PUSH-51）：本机用 sealed-box（PyNaCl）把 `~/.tauri/agent-cut-updater.key` 全文加密后经 GitHub API 上传为 `TAURI_SIGNING_PRIVATE_KEY` Secret（PUT 201，GET 核查有该 Secret）；未设密码，所以不加 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
3. ~~把公钥内容写进 `tauri.conf.json` 的 `bundle.plugins.updater.pubkey`，并配好 `endpoints`（GitHub Release 的 `latest.json` 地址，必须是 HTTPS）。~~已完成（2026-11-28，PUSH-33）：`tauri.conf.json` 顶层 `plugins.updater` 已配 `pubkey` 与 `endpoints`（`https://github.com/lwpk110/agent-cut/releases/latest/download/latest.json`）；插件已在 `lib.rs` 注册（`tauri-plugin-updater = "2"`）。
4. ~~把工作流里三处 `includeUpdaterJson: false` 改成 `true`，`tauri build` 才会产出 `.sig` 签名文件与 `latest.json`。~~已完成（2026-11-29，PUSH-51）：工作流里实际是四处（Linux、Windows、macOS 签名构建、macOS 无签名兜底各一处），已全部改成 `true`。注意这一步只让 tauri-action 在发版时拼装并上传 `latest.json`，它本身不产生签名文件——第 4 步的旧说法“`tauri build` 才会产出 `.sig` 与 `latest.json`”是错的，见第 5 步。
5. 在 `tauri.conf.json` 的 `bundle` 里加 `"createUpdaterArtifacts": true`。已完成（2026-11-29，PUSH-53）：没有这一项，打包器根本不生成更新器产物——PUSH-51 的发版构建日志里打包阶段没有任何签名动作，`target/release/bundle/` 下一个 `.sig` 都没有，tauri-action 随后报 `Signature not found for the updater JSON. Skipping upload...`，Release 里只有 7 个安装包、没有 `latest.json` 与 `.sig`。根因是漏了这一项，不是密钥或工作流的问题（密钥已配、四处 `includeUpdaterJson` 已是 `true`，三路构建日志都印着“更新器签名密钥：已配置”）。机制要记清：`createUpdaterArtifacts: true` → 打包器产出 `.sig`；`includeUpdaterJson: true` → tauri-action 用这些 `.sig` 拼出 `latest.json` 并上传；缺前者时后者静默跳过（只打一行 warning，不让构建失败）。

**目前状态**：五步全部完成（2026-11-29，PUSH-53）：插件与公钥已接好（第 1、3 步），`TAURI_SIGNING_PRIVATE_KEY` Secret 已由本机加密上传（第 2 步），工作流四处 `includeUpdaterJson` 已全部改成 `true`（第 4 步），`tauri.conf.json` 已加 `createUpdaterArtifacts: true`（第 5 步）；前端「检查更新」按钮已做好（2026-11-28，PUSH-34：`@tauri-apps/plugin-updater` 2.14.1，检查出新版本才启用「下载并安装」，带下载进度，浏览器预览下只提示不可用）。待验证：本地 `tauri build` 已确认产出 3 个 `.sig` 且离线验签通过（见 PUSH-53）；随后打 tag 发版后检查 Release 里是否同时有 `latest.json` 与 `.sig`，再在真机 Tauri 应用内点按验证更新全流程。

## 签名说明（现状：工作流已是真打包，签名尚未配置）

发版前按平台准备证书，证书与密码只放 CI secrets，不进仓库、不写进日志。

- Linux：AppImage / `.deb` / `.rpm` 没有统一签名机构，发版时附 SHA256 校验和（见上表）。
- macOS：需要 Apple Developer 账号的 Developer ID Application 证书（在钥匙串里），`tauri.conf.json` 的 `bundle.macos.signingIdentity` 填证书名；随后用 `xcrun notarytool` 做 notarize，CI secrets 放 `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID`。否则 Gatekeeper 会拦。
- Windows：需要 Authenticode 证书（OV / EV，向 CA 购买），证书导入构建机证书库后，在 `tauri.conf.json` 的 `bundle.windows` 里配 `certificateThumbprint`（证书指纹）、`digestAlgorithm` 与 `timestampUrl`；或把 pfx 与密码放 CI secrets 交给构建步骤签名。否则 SmartScreen 会警告。
- 自动更新器：密钥对已生成（2026-11-28，PUSH-33；私钥在 `~/.tauri/agent-cut-updater.key`，不在仓库），私钥放 CI secret `TAURI_SIGNING_PRIVATE_KEY`（另加 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，本次未设密码所以不加），公钥已写进 `tauri.conf.json` 的 `plugins.updater.pubkey`，发版时附 `.sig` 签名文件。密钥对一旦生成不要换，换了旧版就认不出新版。
- Android / iOS：需要应用商店的签名证书和 provisioning，同样只放 CI secrets。
- 在签名接通之前，release 工作流会正常打包并发布，但产物是未签名的（日志里会写明）。不要为了赶发版把证书或密码写进仓库或日志；也不要生成假密钥凑数。
