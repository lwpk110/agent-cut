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
