# PUSH-35 — 手机链接复制到本地（content:// / file:// → 应用私有目录）

功能名：新命令 `copy_mobile_media_to_local`：把手机相册选中的非路径条目（Android 的 `content://` 链接、iOS 的 `file://` 链接）复制到应用私有目录 `app_data_dir()/imports/`，前端选完自动逐个复制、成功就地换成本地路径

commit message 建议：`feat(mobile): 手机链接复制到本地：content:// 经 fs 插件读 fd 后流式复制`

涉及文件：

- apps/agent-cut/src-tauri/src/mobile_media.rs — 新增 `LocalCopy`（local_path + bytes）；`imported_file_name(source)` 纯函数：`import-<URI 哈希 16 位十六进制>.<扩展名>`，同一 URI 重选覆盖同一文件；扩展名取 URI 最后一段且须在白名单内，否则 `.bin`（很多 content:// 本来就没有文件名，字节原样复制，ffmpeg 可按内容探测格式）；`copy_stream_to_local(dir, file_name, src)` 流式复制（大视频不整段进内存）；`copy_mobile_media_to_local(app, uri)`：读取走 fs 插件 `app.fs().open(...)`（dialog 插件文档推荐的读法：Android 端 fs 插件经 Kotlin `FsPlugin.getFileDescriptor` 把 content:// 解析成文件描述符，iOS 端对 file:// 做 security-scoped 打开，桌面端直接打开路径与 file://），`content://` 在非 Android 构建上直接拒绝并给中文说明；新增 3 个单元测试（扩展名保留/回退 bin/query 剥离/确定性、流式复制写字节数与覆盖）。
- apps/agent-cut/src-tauri/src/lib.rs — 命令数“八个”→“九个”，新增命令说明；`run()` 里注册 `.plugin(tauri_plugin_fs::init())`（否则 `app.fs()` 会 panic；前端不调 fs 插件 JS API，capability 不用改）；`generate_handler!` 加 `copy_mobile_media_to_local`。
- apps/agent-cut/src/timeline.ts — 新增 `LocalCopy` 接口（local_path + bytes）。
- apps/agent-cut/src/main.ts — 选完后自动逐个复制 `is_path: false` 的条目：成功就地换成本地路径（is_path 变 true），失败保留原样并在列表上方汇总提示“已复制 X 个，Y 个复制失败”；未复制成功的条目后缀由“暂不支持自动复制”改为“复制到本地失败，暂无法用于渲染”；文件头注释“做四件事/五条”修正为“做六件事”，新增第 6 条（手机相册选择 + 自动复制）。
- docs/MOBILE.md — 第 3 节由“已知缺口”改写为“已接通”：复制机制、命名规则、fs 插件注册说明、仍未验证的云端选取一点；编译检查一节补 PUSH-35 复查记录（Android 交叉检查通过）。
- CHANGELOG.md — 「新增」补复制功能条目；Tauri 骨架条目“八个命令”→“九个命令”并补新命令；「修复」测试数 55→58（Tauri 10→13）。
- STATUS.md — 追加 PUSH-35 一节，更新下一步最优先（去掉 content:// 一项）。

不列入清单（不推）：PUSH-35 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/Android/android-ndk-r27c/` 与 `android-ndk-r27c-linux.zip`（本机环境，不进仓库）。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 58 个全过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 13，新增 3 个）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过；`npm run test:e2e` 7/7 通过（复制路径需真机，浏览器预览下 pick 本身不可用，未新增 e2e 断言）；`cargo check -p agent-cut --target aarch64-linux-android` 通过，退出码 0。

环境修复（本轮第四次复发）：环境重启后 Tauri dev 链接库又丢了（缺 libgtk-3 等 .so），重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、librsvg2-dev、libayatana-appindicator3-dev；libzstd-dev 仍需重打包放宽 libzstd1 依赖（系统 `+hatch2` 版未降级），临时解包目录已删。另：本机此前没有 Android NDK（PUSH-28 的交叉检查当时有，现在没了），本次从 dl.google.com 下了 android-ndk-r27c（664 MB，约 1.85 MB/s，unzip -t 校验通过），解压到 `~/Android/android-ndk-r27c/`（放 home 目录，环境重启不丢）；交叉检查需设 `CC_aarch64_linux_android` 与 `AR_aarch64_linux_android` 指向 NDK 的 `aarch64-linux-android31-clang` 与 `llvm-ar`。注意：dl.google.com 这次返回 200 可下，与 PUSH-26 时记的 403 不同，代理放行情况可能变了。

未做（留待下一步）：真机验证——Android 真机上从云端（Google 相册）选一个项目，看返回的是路径还是 content://、复制是否成功；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
