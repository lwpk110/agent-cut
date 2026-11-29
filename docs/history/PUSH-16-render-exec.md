# 推送清单 16 — 渲染执行层

功能名：渲染执行层（确认后跑 ffmpeg 并用 ffprobe 校验）

commit message 建议：feat(render): 接渲染执行，确认后跑 ffmpeg 并用 ffprobe 校验

涉及文件：

- crates/agent-cut-core/src/render_exec.rs — 新模块：放在 core 内而非新 crate，复用 timeline 校验、`plan_ffmpeg`、`build_ass`，零新依赖。`render(timeline, output, confirm)`：`confirm=false` 返回 `NotConfirmed` 且零副作用（确认门先于校验）；`confirm=true` 时校验 timeline、写 ASS sidecar、子进程跑本地 ffmpeg、ffprobe 校验，返回结构化 `RenderResult`（成功与否、时长、分辨率、是否有音频轨、ffmpeg 返回码、错误信息）；ffmpeg 非零退出返回 `Ok(success=false)` 以保留返回码与 stderr。只调本地 ffmpeg/ffprobe，不联网、不发布。另有 `render_with_tools`（测试注入工具路径）与 `parse_ffprobe_json`（独立可测）。11 个新测试：确认缺省不执行、未确认时非法 timeline 也先拒、非法 timeline 拒绝执行×2、ffprobe JSON 解析×3、ffmpeg 失败结构化返回、缺失 ffmpeg 二进制报 IO 错、Python 样片 ffprobe 实测解析、0.5 秒最小时间线真实渲染。
- crates/agent-cut-core/src/lib.rs — 注册 `pub mod render_exec`，更新模块文档：执行层只在 `confirm=true` 时跑，默认只规划不执行。
- STATUS.md — 追加“渲染执行层（PUSH-16）”一节：选型理由、测试与门禁结果、12 秒样片重渲染与 ffprobe 对比（Rust 版与 Python 版 md5 完全相同 c40c580321030f6f2083417cd541153f，时长 10.5 秒、1080×1920、h264、无音频轨）、字幕钳制说明与遗留问题。

不列入清单（不推）：PUSH-16 清单本身；`out/csjn-rust-12s.mp4` 与 `out/csjn-rust-12s.ass`（`out/` 已在 .gitignore 中）；验证用的临时 example 已删除。

验证：`cargo fmt -p agent-cut-core -- --check` 通过；`cargo test -p agent-cut-core` 27 passed（原 16 + 新 11）；`cargo clippy -p agent-cut-core --all-targets -- -D warnings` 通过。注：`cargo fmt --all --check` 对 mcp 包失败，系同期另一路工作新增的 `server.rs` 等文件未格式化，与本轮无关，不要顺手格式化那些文件。

## 追加：字幕越界策略定稿（严格拒绝 + 修数据，不静默钳制）

- `~/workspace/custom-skills/video-edit/examples/timeline-csjn-test.json` — 源 JSON：最后一条字幕 `end=12` 改为 `end=10.5`，与真实总时长 10.5 秒一致（该文件在 agent-cut-work 之外，是测试时间线的源头，按决策直接修源头）。
- `apps/agent-cut/src/timeline.ts` — 前端内置同款测试时间线同步改 `end: 12` → `end: 10.5`（该文件同时记在 PUSH-17 清单里）。
- `crates/agent-cut-core/src/timeline.rs` — Timeline 文档加策略句：字幕起止必须在总时长内，越界直接报错，由调用方修数据，不静默钳制；core 校验本身不变，`rejects_subtitle_out_of_bounds` 测试仍在。
- `docs/ARCHITECTURE.md` — timeline 一节加同一句策略说明。
- `STATUS.md` — 渲染验证一节更新：内存钳制适配已去掉，改完数据后直接用 `render_exec::render` 重渲染，md5 仍与 Python 版一致（c40c580321030f6f2083417cd541153f）。
- 验证用的临时 example 已删除；重渲染后全部门禁重跑通过：`cargo fmt --all --check`、`cargo test -p agent-cut-core -p agent-cut-mcp`（27 + 8）、`cargo clippy -- -D warnings`、`npm run build`。
