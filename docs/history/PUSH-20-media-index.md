# PUSH-20 — search_media 接真实本地索引

功能名：媒体搜索接真实索引，只扫用户已选目录

commit message 建议：`feat(media): 媒体搜索接真实本地索引，只扫用户已选目录`

选型：索引逻辑放在 core 的 `MediaLibrary` 里（`index_roots` + `add_root_and_index`），MCP 与 Tauri 共用同一份实现，不各写一套。`MediaKind::from_name` 集中解析 `"video" / "image" / "audio"`，MCP 与 Tauri 的 kind 过滤共用它。MCP 侧新增 `add_media_root` 工具（第 5 个工具），server 用 `Arc<Mutex<MediaLibrary>>` 共享索引；Tauri 侧用 managed state（`Mutex<MediaLibrary>`）持有索引，命令层只做加锁转发，真实逻辑在可直接测试的 `*_impl` 函数里。

涉及文件：

- crates/agent-cut-core/src/media.rs — 新增 `IndexReport`（`indexed` / `total_items` / `skipped_roots`）；`MediaLibrary::index_roots` 递归扫描已添加的文件夹，只索引视频/图片/音频（按扩展名识别），重复扫描不重复，不存在的目录跳过并上报，绝不读 `roots` 之外的路径；`add_root_and_index` 便捷封装；`MediaKind::from_name` 解析 API 用的 kind 名。新增 5 个测试：嵌套目录扫描与非媒体跳过、缺失目录跳过并上报、重复索引幂等且不扫未添加目录、`add_root_and_index` 去重、`from_name` 解析。
- crates/agent-cut-mcp/src/lib.rs — 工具清单由 4 个增至 5 个，新增 `add_media_root`（`path` 必填）；新增 `add_media_root_json`（文件夹不存在或不是目录时拒绝）；`search_media_json` 的 kind 解析改用 `MediaKind::from_name`。单元测试由 10 个增至 12 个：真实文件夹索引后可搜、重复添加不重复、缺失路径与文件路径均拒绝。
- crates/agent-cut-mcp/src/server.rs — `library` 改为 `Arc<Mutex<MediaLibrary>>`；`search_media` 加锁读；新增 `"add_media_root"` 分支；`get_info` 说明更新为五个工具。
- crates/agent-cut-mcp/src/main.rs — 文档注释更新（`add_media_root` 只索引用户给出的文件夹）。
- crates/agent-cut-mcp/tests/stdio_protocol.rs — `tools/list` 期望 5 个工具；新增调用：`add_media_root` 缺失路径拒绝、真实文件夹索引成功（新增 2 个）且随后 `search_media` 能搜到。
- apps/agent-cut/src-tauri/src/lib.rs — 新增 `add_media_root` / `search_media` 命令（managed state + 锁，逻辑在 `add_media_root_impl` / `search_media_impl` 里）；模块文档更新为六个命令；新增 2 个命令测试：真实文件夹索引后可搜（空索引先返回空、大小写不敏感、kind 过滤、重复添加不重复）、缺失路径拒绝、未知 kind 拒绝。
- apps/agent-cut/src/timeline.ts — 新增 `MediaItem` / `IndexReport` 类型。
- apps/agent-cut/src/main.ts — 新增「本地素材」卡片：输入文件夹路径添加并索引（显示本次新增数与索引总数、跳过的目录）、按文件名与类型搜索并列出结果；浏览器预览模式提示需在 Tauri 内运行。
- docs/ARCHITECTURE.md — 「手机素材」一节更新为已落地实现（`index_roots` 语义、MCP 与 Tauri 共用同一份索引）。

不列入清单（不推）：PUSH-20 清单本身；`dist/`、`node_modules/`、测试临时目录。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过。
