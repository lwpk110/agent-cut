# PUSH-18 — MCP `render` 工具（确认后执行）

功能名：MCP 接入渲染执行，`plan_render` → 展示 → 用户确认 → `render`

commit message 建议：`feat(mcp): 新增 render 工具，确认后执行并返回 ffprobe 校验`

选型：不新增工具名之外的流程——复用 `plan_render` 做规划，新增 `render` 工具做执行。调用方先调 `plan_render` 拿到 shot list + ffmpeg 参数 + 输出路径，展示给用户，用户明确确认后才调 `render`（`confirm=true`）执行。`confirm` 是 `render` 的必填布尔参数，缺失或 `false` 时不执行任何操作。执行层复用 core 的 `render_exec::render`，不另起实现。

涉及文件：

- crates/agent-cut-mcp/src/lib.rs — 工具清单由 3 个增至 4 个（`validate_timeline`、`plan_render`、`render`、`search_media`，顺序稳定）；新增 `render_json(timeline_json, output, confirm)`：确认门先于解析与校验，`confirm=false` 返回 Err 且零副作用；`confirm=true` 时调 core `render` 执行并把 `RenderResult` 序列化为 JSON（`ok` / `success` / `output` / `duration_secs` / `width` / `height` / `has_audio` / `ffmpeg_exit_code` / `error`）。单元测试由 7 个增至 10 个：新增未确认拒绝执行（无输出文件、无 ASS）、非法 timeline 拒绝执行、0.5 秒最小时间线真实渲染成功。
- crates/agent-cut-mcp/src/server.rs — `call_tool` 新增 `"render"` 分支：`confirm` 缺失或非 true 时按 false 处理，交由 `render_json` 拒；更新 `get_info` 说明与模块文档（四工具 + 调用顺序）。
- crates/agent-cut-mcp/src/main.rs — 文档注释更新：`render` 工具会跑 ffmpeg，但仅在 `confirm=true` 时。
- crates/agent-cut-mcp/Cargo.toml — 描述更新，列出四个工具。
- crates/agent-cut-mcp/tests/stdio_protocol.rs — `tools/list` 期望 4 个工具；新增调用：`render` 未确认返回 `isError: true`、非法 timeline + `confirm=true` 返回 `isError: true`、0.5 秒真实时间线经 stdio 真实渲染成功（`success: true`、1080×1920、无音频轨、输出文件存在）。

不列入清单（不推）：PUSH-18 清单本身；测试用的临时目录（`/tmp` 下，测试结束已删除）。

验证：`cargo fmt -p agent-cut-mcp -- --check` 通过；`cargo test -p agent-cut-mcp` 10 单元 + 1 stdio 集成通过；`cargo clippy -p agent-cut-mcp --all-targets -- -D warnings` 通过；core 未动，`cargo test -p agent-cut-core` 仍 27 通过。
