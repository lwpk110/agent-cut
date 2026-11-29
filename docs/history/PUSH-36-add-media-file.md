# PUSH-36 — 导入单个文件进索引（`add_media_file`：core + Tauri 命令 + MCP 工具 + 前端复制后自动入索引）

功能名：`add_media_file`：把用户明确给出的单个文件加入本地媒体索引；手机相册选择后复制成功的文件自动入索引，可在媒体搜索中找到

commit message 建议：`feat(media): 导入单个文件进索引：add_media_file（core + Tauri + MCP），复制后自动入索引`

涉及文件：

- crates/agent-cut-core/src/media.rs — `MediaLibrary::add_file(path)`：文件须存在且为文件、按扩展名识别为视频/图片/音频才入索引并填 `size_bytes`；重复添加返回已索引条目（`added=false`）不重复；缺失路径、目录、非媒体类型均报错而非静默跳过；新增 2 个单元测试（单文件入索引+大小+去重可搜索 / 拒绝缺失、目录、非媒体）。
- apps/agent-cut/src-tauri/src/lib.rs — 命令数“九个”→“十个”，新增命令说明；`add_media_file_impl` + `#[tauri::command] add_media_file`，注册进 `generate_handler!`；新增 2 个单元测试（单文件入索引+去重可搜索 / 拒绝缺失与非媒体）。
- crates/agent-cut-mcp/src/lib.rs — 工具数“五个”→“六个”；`list_tools` 新增 `add_media_file`（path 必填）；`add_media_file_json` 返回 `ok/path/kind/size_bytes/already_indexed/total_items`；`lists_five_tools_in_stable_order` → `lists_six_tools_in_stable_order`；schemas 测试补 `add_media_file`；新增 2 个单元测试（单文件入索引+去重 / 拒绝缺失、非媒体、目录）。
- crates/agent-cut-mcp/src/server.rs — 头注释与工具说明“五个”→“六个”；`call_tool` 新增 `add_media_file` 分发臂。
- crates/agent-cut-mcp/tests/stdio_protocol.rs — 头注释“四个工具”→“六个工具”并补 `add_media_file` 覆盖说明；`tools/list` 断言六个工具顺序稳定；新增 stdio 调用段（缺失路径拒绝、真实单文件入索引可搜索、重加报 `already_indexed`，调用 id 顺延 14→18）。
- apps/agent-cut/src/main.ts — 文件头注释第 6 条补“自动加入媒体索引供搜索”；`runPickMobileMedia` 复制成功后调 `add_media_file`，计 `indexed` / `unindexed`，提示改为“已把 X 个手机链接复制到本地，可用于渲染。其中 Y 个已加入媒体索引，可在媒体搜索中找到。（Z 个因无法识别文件类型未加入索引，但文件已在本地，可直接用于渲染。）”，复制失败分支同样附索引信息。
- docs/ARCHITECTURE.md — MCP “五个工具”→“六个工具”，媒体索引一节补 `add_media_file` 说明。
- docs/MOBILE.md — 第 3 节补复制成功后自动入索引一点（`.bin` 复制件不入索引但仍可渲染）。
- CHANGELOG.md — 「新增」补导入单个文件进索引条目；Tauri 骨架“九个命令”→“十个命令”并补新命令；MCP “五个工具”→“六个工具”并补新工具；「修复」测试数 58→64（core 32→34、MCP 12→14 单元 + 1 stdio、Tauri 13→15）。
- STATUS.md — 追加 PUSH-36 一节，更新下一步最优先（去掉“导入单个文件进索引”一项，补“前端一键加到时间线”与 Dependabot #4/#5 两个大版本升级为可选下一步）。

不列入清单（不推）：PUSH-36 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/Android/android-ndk-r27c/` 与 `android-ndk-r27c-linux.zip`（本机环境，不进仓库）。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 64 个全过（core 34、MCP 14 单元 + 1 stdio 集成、Tauri 15，新增 6 个）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过；`npm run test:e2e` 7/7 通过（复制+自动入索引需真机，浏览器预览下 pick 本身不可用，未新增 e2e 断言）；`cargo check -p agent-cut --target aarch64-linux-android` 通过，退出码 0。Tauri dev 链接库这次没丢，不用重装。

未做（留待下一步）：真机验证——Android 真机上从云端（Google 相册）选一个项目，看返回的是路径还是 `content://`、复制与自动入索引是否成功；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除；Dependabot Issue #4（vite 6.4.1→8.3.8）、#5（typescript 5.9.3→7.0.2）尚未处理。
