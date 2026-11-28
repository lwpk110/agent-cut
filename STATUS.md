# agent-cut 本机验证状态

验证时间：2026-11-28 12:16–12:35 CST（生产级升级轮）
验证机器：Ubuntu 24.04.5，磁盘剩 149G
验证目录：~/workspace/agent-cut-work/（干净目录，未碰 ~/workspace/agent-cut/ 克隆目录，未跑 git 命令，未推代码）

## Rust 工具链

- 安装方式：rustup 官方脚本，装到 ~/.cargo，未装系统目录
- cargo 1.100.1 (3acc79c0c 2026-11-05)
- rustc 1.100.1 (20ddd0171 2026-11-25)
- rustup 1.29.3

## 生产级升级已完成（本轮）

- 代码质量：`cargo fmt` 两处已修；clippy 3 处 `neg_cmp_op_on_partial_ord` 改成正向比较；工作区删除未用的 `authors`、`description`。
- 测试：16 个 core 测试 + 4 个 MCP 测试 = 20 个，全部通过（之前 6 个）。
- 文档：新增 SECURITY.md、CONTRIBUTING.md、CHANGELOG.md（0.1.0 未发布）、docs/RELEASE.md。
- CI：重写 ci.yml（fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit` 允许警告不阻塞）；新增 release.yml（tag 触发，打包说明占位，不跑签名）；新增 dependabot.yml（cargo 与 npm 每周）。
- 版本：工作区 version 0.1.0、edition 2021、license MIT；core 与 mcp 包加 `rust-version = "1.85"`；Cargo.lock 已收入仓库（4595 行，含 agent-cut-mcp）。
- MCP 骨架：`crates/agent-cut-mcp`，三个工具 `validate_timeline` / `plan_render` / `search_media` 的 JSON Schema；`validate_timeline_json` 已真实接到 core 做校验；二进制只打印工具清单 JSON，未接 MCP 协议。
- 工程规范：`.editorconfig`、`.gitattributes`（LF）、`.gitignore`（target / llm.toml / 用户素材不进仓）、`.cargo/config.toml`（用途说明）。

## 本轮本地验证（全部通过）

- `cargo fmt --all -- --check`：通过
- `cargo test -p agent-cut-core -p agent-cut-mcp`：20 passed，0 failed
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings`：通过，无警告
- `cargo run -q -p agent-cut-mcp`：打印三个工具名，验证通过
- YAML 校验（ci.yml、release.yml、dependabot.yml）：通过
- 密钥扫描（`ghp_` / `sk-` / `AKIA`，不含占位注释）：无命中

## 本地未通过、原因明确（不是代码问题）

- `cargo test --workspace` 本地失败：Tauri 构建要 `gdk-3.0`（`libgtk-3-dev`），本机未装。CI 的 ci.yml 已先 `apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`，所以 CI 里的全工作区测试是权威门禁，本地以 core + mcp 两个纯 Rust 包的测试为准。
- 同上，`cargo clippy --workspace` 本地也会因缺 Tauri 系统依赖而失败，原因相同。

## Tauri Linux 依赖（只检查，未安装）

已装：librsvg2-2、libssl-dev、libgtk-3-0t64（runtime）、build-essential、pkg-config、libglib2.0-dev。

缺失：libwebkit2gtk-4.1-dev（含 libjavascriptcoregtk-4.1-dev）、libappindicator3-dev / libayatana-appindicator3-dev、libsoup-3.0-dev、librsvg2-dev、libgtk-3-dev。

## 下一步最优先

1. 按 PUSH-08 → PUSH-14 的顺序，用 GitHub API 把本轮文件推到 `lwpk110/agent-cut`，一个清单一个 commit；注意 PUSH 清单本身不进仓库，`target/`（510M）不进仓库。
2. 装 Tauri Linux 开发依赖（上面列的 5 个 dev 包），再跑 `cargo test --workspace` 与 Tauri 构建验证。
3. 接通 MCP 协议：用 rmcp 等 Rust MCP SDK 把三个工具接到 stdio 传输上，再接渲染执行（用户确认后跑 ffmpeg 并用 ffprobe 校验）。

## 渲染执行层（PUSH-16，2026-11-28 12:35–12:50 CST）

- 选型：放在 core 内新增模块 `crates/agent-cut-core/src/render_exec.rs`，不新建 crate。理由：复用 core 已有的 timeline 校验、`plan_ffmpeg`、`build_ass`，只用 `std::process` + `serde_json`，零新依赖；Tauri / MCP 调用方已依赖 core，无需新包边界与版本管理；若日后接第二种渲染后端再拆 crate。
- 功能：`render(timeline, output, confirm)`；`confirm=false` 时返回 `NotConfirmed` 且零副作用（不跑 ffmpeg、不写输出、不写 ASS，连校验错误都不返回，确认门先于校验）；`confirm=true` 时先校验 timeline，再规划 argv、写 ASS sidecar（输出同名 `.ass`）、子进程跑本地 ffmpeg，跑完用 ffprobe 校验，返回结构化 `RenderResult`（成功与否、时长、分辨率、是否有音频轨、ffmpeg 返回码、错误信息）。ffmpeg 非零退出返回 `Ok(success=false)` 而非 `Err`，以便调用方拿到返回码与 stderr；`Err` 只用于执行前失败（未确认、非法 timeline、进程无法启动、ASS 写失败）。只调本地 ffmpeg/ffprobe，不联网、不发布。`render_with_tools` 允许测试注入 ffmpeg/ffprobe 路径；`parse_ffprobe_json` 独立可测。
- 测试：core 从 16 个增至 27 个，全部通过（新增 11 个：确认缺省不执行、未确认时非法 timeline 也先拒、非法 timeline 拒绝执行×2、ffprobe JSON 解析×3、ffmpeg 失败结构化返回、缺失 ffmpeg 二进制报 IO 错、Python 样片 ffprobe 实测解析、0.5 秒最小时间线真实渲染）。真实渲染测试只用 0.5 秒单色块，无长渲染。
- 门禁（core 范围）：`cargo fmt -p agent-cut-core -- --check` 通过；`cargo test -p agent-cut-core` 27 passed；`cargo clippy -p agent-cut-core --all-targets -- -D warnings` 通过。注意：`cargo fmt --all --check` 在本轮末尾对 mcp 包失败，原因是同期另一路工作新增/改了 `crates/agent-cut-mcp/src/server.rs` 等文件且未格式化，与本轮改动无关；不要用 `cargo fmt --all` 去改那些文件。
- 真实渲染验证：用《长生纪年》测试时间线 `timeline-csjn-test.json` 重渲染，4 张原素材路径均存在，直接使用，未用色块替代。字幕策略已定为严格拒绝 + 修数据：源 JSON 最后一条字幕已由 `end=12` 改为 `end=10.5`（与真实总时长 10.5 秒一致），前端内置示例同步改了，验证时的内存钳制适配已去掉，直接用 `render_exec::render` 重渲染。输出 `out/csjn-rust-12s.mp4`（+ 同名 `.ass`），`out/` 不进仓库；重渲染后 md5 仍与 Python 版一致。
- ffprobe 对比（Rust 版 vs Python 版 `~/workspace/video-edit-v1/out/csjn-test-12s.mp4`）：

  | 指标 | Python 版 | Rust 版 |
  |---|---|---|
  | 时长 | 10.500000 s | 10.500000 s |
  | 分辨率 | 1080×1920 | 1080×1920 |
  | 编码 | h264，30 fps | h264，30 fps |
  | 音频轨 | 无 | 无 |
  | 文件大小 | 2,605,663 字节 | 2,605,663 字节 |
  | 码率 | 1,985,267 | 1,985,267 |
  | md5 | c40c580321030f6f2083417cd541153f | c40c580321030f6f2083417cd541153f |

  两版字节完全相同（md5 一致），不只是指标一致。注：文件名虽叫 12s，实际时长一直是 10.5 秒（标题里也写了 10.5 秒），两版皆然。
- 遗留问题：字幕越界问题已解决（策略：严格拒绝 + 修数据，见 timeline.rs 文档与 ARCHITECTURE.md）。下一步：把 `render` 接到 MCP `plan_render` 之后（需用户确认的工具调用）与 Tauri 界面。
