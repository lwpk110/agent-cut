# PUSH-19 — Tauri 渲染接入界面（确认后执行）

功能名：Tauri 界面接渲染执行，用户确认后才跑 ffmpeg

commit message 建议：`feat(tauri): 界面接渲染执行，确认后跑 ffmpeg 并显示 ffprobe 校验`

流程：校验通过 → 生成 ffmpeg 参数预览 → 用户点「确认渲染」→ 后端执行 → 显示 ffprobe 校验结果。确认门在三处：前端确认按钮只在“校验通过 + 已生成参数预览 + Tauri 可用”时启用；后端 `render_timeline` 的 `confirm` 缺省为 `false`；core 的 `render` 在 `confirm=false` 时零副作用。浏览器预览模式下确认按钮禁用并说明原因。

涉及文件：

- apps/agent-cut/src-tauri/src/lib.rs — 新增 `render_timeline(json, output, confirm: Option<bool>)` 命令：解析 timeline 后调 core `render_exec::render`，`confirm` 缺省 `false`；ffmpeg 非零退出仍返回 `Ok(RenderResult{success:false})`，以便前端拿到返回码与错误。注册进 `generate_handler`，模块文档更新为四个命令。新增 4 个命令测试：校验/规划往返、未确认拒绝（`None` 与 `Some(false)` 均拒且无文件）、非法 timeline 拒绝、0.5 秒最小时间线真实渲染成功。
- apps/agent-cut/src/timeline.ts — 新增 `RenderResult` 类型（`output` / `success` / `duration_secs` / `width` / `height` / `has_audio` / `ffmpeg_exit_code` / `error`）。
- apps/agent-cut/src/main.ts — 新增「渲染执行」卡片：确认按钮启用条件（校验通过 + 已生成参数预览 + Tauri 可用）、渲染中状态、成功时显示输出路径/时长/分辨率/有无音频轨/返回码、失败时显示错误；浏览器预览模式提示需在 Tauri 内运行。`setTimeline`/`clear` 同步显示与重置渲染卡片状态。
- docs/ARCHITECTURE.md — Tauri 一节：命令由三个增至四个，说明 `render_timeline` 的确认门。

不列入清单（不推）：PUSH-19 清单本身；`dist/`、`node_modules/`、测试临时目录。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过（Tauri 4 个新测试 + core 27 + MCP 10 单元 + 1 stdio 集成）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过。
