# PUSH-58 — MCP `edit_apply` 批处理 + `timeline_read` 紧凑摘要（Concat 计划 P0-5）

- 时间：2026-11-29 18:26 轮
- 提交：70c15a92（功能）
- 目标：让 Agent 的编辑原子化、读 timeline 省 context（Concat 计划 P0-5，学 Concat 的 `edit_apply` 与 `timeline_read`，自己实现）。

## 改了什么

- `crates/agent-cut-mcp/src/lib.rs`：MCP 工具从 6 个扩到 8 个（顺序稳定，两个新工具追加在末尾）。
  - `edit_apply`：`timeline_json` + `operations` 数组，一批操作按顺序执行、一批算一步。12 种操作，复用前端 mutation 语义（`apps/agent-cut/src/main.ts`）：`add_clip{src, duration, caption?}`、`remove_clip{index}`、`move_clip{index, to}`（to 为最终位置）、`duplicate_clip{index}`（插在原片段之后）、`split_clip{index}`（中点切两段，同一素材、字幕不变、总时长不变）、`set_clip_duration{index, duration}`、`set_transition_duration{index, duration}`、`set_transition_type{index, type}`（六种规范名；`fade` 用 serde alias 解析为 cross-fade）、`scale_clips{factor}`（片段与字幕同倍数缩放、四舍五入到 0.1 秒，P0-1 的教训）、`shift_subtitles{seconds}`（PUSH-52 语义）、`set_bgm{src, volume?}`、`clear_bgm{}`。序号均为 0 起。
  - 原子性：先在克隆上依次执行，任一操作失败（未知操作、序号越界、非法值）或最后 `validate()` 不通过（片段时长 0、转场过长、字幕越界等），整批拒绝、返回错误，输入时间线原样不动；成功时返回新 `timeline_json`（未知字段保留、版本号不变）+ `applied` 计数 + 总时长 + 紧凑摘要。空 operations 数组不做任何事、返回原时间线。
  - 删 / 移 / 复制 / 分割不碰 `transitions` 数组（与前端一致：不合身的转场由最终校验报错、调用方自己改，不静默重写）。
  - `timeline_read`：返回紧凑摘要，不返回完整 JSON——标题、比例、帧率、片段数、总时长、每片段 src / 时长 / 起止 / caption、转场数与类型、字幕数、BGM；字幕文本与未知字段不进摘要。片段起止按 `total_duration` 同一重叠规则算（转场 i 重叠片段 i 与 i+1，钳制 1.0 秒）。
- `crates/agent-cut-mcp/src/server.rs`：两个新工具的分发（`edit_apply` 的 operations 缺失为协议错误；失败返回 structured error）；`get_info` 说明从“六个工具”改为“八个工具”并补两句新工具说明。
- `crates/agent-cut-mcp/tests/stdio_protocol.rs`：头注释与 `tools/list` 断言改为八个工具；新增三段 stdio 调用（id 顺延 18→21）：`timeline_read` 摘要字段与起止、`edit_apply` 一批两操作一次生效、`edit_apply` 坏批次为工具错误；未知工具 id 改为 21。
- `docs/ARCHITECTURE.md`：MCP “六个工具”→“八个工具”，列出两个新工具。

## 验证

- `cargo fmt --check` 通过（先报了 3 处格式差，`cargo fmt` 已修——与 PUSH-57 同样的教训，本轮先跑了 fmt 再推）。
- Rust：`cargo test --workspace` 全过——core 43/43、MCP 18 单元 + 1 stdio（新增 4 个单元测试：批量一次生效、分割/缩放/平移/BGM 组合、整批拒绝的五种失败、摘要字段齐全且明显小于完整 JSON；stdio 新增 3 段调用）、Tauri 15/15。
- `cargo clippy --workspace --all-targets` 无警告。
- 前端：本轮未改前端；`npm run build` 通过；node 断言 `npm run test:timeline` 12/12；`npm run test:e2e` 20/20。

## 着陆过程

- 本轮先核查远程：PUSH-57 的 Release run 46235508847 结论为 failure——macOS job 在「Build and publish release (unsigned)」一步失败；Linux / Windows / 格式门禁 job 均为 success。但 Release v0.1.0-dev（target 15cfe82f，2026-11-29T06:53:10Z 发布）实际有 14 个产物齐全（7 安装包 + 6 个 `.sig` + `latest.json`，含 macOS .dmg 与 .app.tar.gz），更新器链路未断。失败原因待查：本机三次拉取该 job 的日志均失败——github.py 拒绝日志接口返回的 302 跳转（去临时 blob 地址），改写脚本跟随跳转后 exec 会话直接消失（疑似出口代理拦截 blob 域名），未能拿到日志原文。可能的原因是多平台 job 同时往同一 Release 发布时 tauri-action 抢建/抢传（macOS 产物已在，失败在发布步）。下轮处理：先重打本轮新提交看 macOS 是否仍失败；若复现，再改工作流把各平台产物的上传收敛到单一发布 job。
- 15:26 / 16:26 / 17:26 三轮每小时任务未留下本地改动与日志（最后一次本地写入仍是 14:26 轮的 14:53），疑似定时任务未触发或空跑，已记入汇报；本轮 18:26 正常执行。
- 环境重启后 Tauri 开发库第 6 次丢失：4 条 `.so` 符号链接（libwebkit2gtk-4.1 / libgtk-3 / libgdk-3 / libgdk_pixbuf-2.0 → 各自 `.so.0`）又没了，已手工补回，随后 `cargo test --workspace` 全过。

## 下一步

- P0-6：Android APK 进发版流程（debug 先行）。
- 待查：macOS Release job 失败根因（见上）；若下轮重打仍失败，改工作流收敛发布步骤。
- 待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺；STATUS.md 分节仍未做。
