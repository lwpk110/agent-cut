# PUSH-15: MCP 协议接通（rmcp stdio）

- 功能：接通 MCP 协议（rmcp stdio），三工具真实可调用
- Commit message：`feat(mcp): 接通 MCP stdio 协议，三工具真实可调用`

## 改动内容

- `agent-cut-mcp` 接入 rmcp 3.12.0（crates.io 最新稳定版，写死版本，无 git 依赖），
  feature 为 `server` + `transport-io`（stdio 传输）；同时引入 tokio 1（`macros` +
  `rt-multi-thread`，供 `#[tokio::main]` 使用）。依赖记入工作区 `[workspace.dependencies]`，
  `Cargo.lock` 已更新（rmcp 3.12.0、tokio 1.54.1）。
- 新增 `crates/agent-cut-mcp/src/server.rs`：`AgentCutServer` 实现 rmcp `ServerHandler`，
  `get_info` 宣告 `agent-cut/0.1.0` + tools 能力，`list_tools` / `get_tool` /
  `call_tool` 均已实现；无 socket、无联网。
- 三个工具全部真实接到 `agent-cut-core`，工具描述改为中文：
  - `validate_timeline`：调 core 校验 `timeline_json`，返回 `ok` / `total_duration_secs` /
    `shot_list`；非法时返回 `isError: true` + `structuredContent: {ok: false, errors: [...]}`。
  - `plan_render`：调 core `plan_ffmpeg` 出 ffmpeg argv（`argv[0] == "ffmpeg"`），只规划，
    不执行 ffmpeg、不写文件。
  - `search_media`：调 core `MediaLibrary::search` 本地搜索，参数 `query` + 可选 `kind`
   （video/image/audio）；默认空索引返回空列表不报错；未知 kind 返回参数错误。
- `src/main.rs` 改为真正的 MCP server：`#[tokio::main]` + `serve(stdio())`，
  退出时等服务结束；stdout 只写 MCP 消息，诊断走 stderr。原先“只打印工具清单 JSON”
  的骨架行为已替换。
- `src/lib.rs` 增加三个 handler（`validate_timeline_report`、`plan_render_json`、
  `search_media_json`）及 3 个新单元测试；工具描述改为中文。

## 自测

- 新增集成测试 `crates/agent-cut-mcp/tests/stdio_protocol.rs`：真实启动二进制，
  用 JSON-RPC over stdio 发 `initialize` + `tools/list` + 6 次 `tools/call`，
  关闭 stdin 后确认进程正常退出。验证通过：
  - `initialize` 返回 `serverInfo.name == "agent-cut"`、`version == "0.1.0"`，tools 能力已宣告；
  - `tools/list` 返回三工具，顺序稳定，描述与 inputSchema 完整；
  - 合法 timeline 校验通过（`ok: true`，总时长 3.0 秒）；
  - 非法 timeline（空 clips）返回 `isError: true`，`errors` 非空；
  - `plan_render` 返回 `argv[0] == "ffmpeg"` 且包含输出 `out.mp4`；
  - `search_media` 对空索引（无 kind / kind=video）均返回空列表，不报错；
  - 未知工具返回协议错误 `-32601`。
- 检查全部通过：`cargo fmt -p agent-cut-mcp -- --check`、`cargo test -p agent-cut-mcp`
  （单元 7 个 + 集成 1 个，共 8 个通过）、
  `cargo clippy -p agent-cut-mcp --all-targets -- -D warnings`。

## 涉及文件

- `Cargo.toml`
- `Cargo.lock`
- `crates/agent-cut-mcp/Cargo.toml`
- `crates/agent-cut-mcp/src/lib.rs`
- `crates/agent-cut-mcp/src/main.rs`
- `crates/agent-cut-mcp/src/server.rs`（新增）
- `crates/agent-cut-mcp/tests/stdio_protocol.rs`（新增）
