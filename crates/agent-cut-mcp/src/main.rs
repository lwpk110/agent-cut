//! agent-cut-mcp binary: the real MCP server over stdio.
//!
//! Spoken protocol is MCP (JSON-RPC 2.0) via rmcp. Nothing is
//! printed to stdout except MCP messages; diagnostics go to
//! stderr. No socket, no network. The `render` tool does run
//! ffmpeg, but only when the caller passes `confirm=true`
//! after the user approved the plan; `add_media_root` only
//! indexes folders the user names. The other tools only
//! validate, plan, or search locally.

use agent_cut_mcp::server::AgentCutServer;
use rmcp::{transport::stdio, ServiceExt};

#[tokio::main]
async fn main() {
    let service = match AgentCutServer::new().serve(stdio()).await {
        Ok(service) => service,
        Err(error) => {
            eprintln!("agent-cut-mcp: 无法启动 MCP 服务: {error}");
            std::process::exit(1);
        }
    };
    if let Err(error) = service.waiting().await {
        eprintln!("agent-cut-mcp: MCP 服务异常结束: {error}");
        std::process::exit(1);
    }
}
