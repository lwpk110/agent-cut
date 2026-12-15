//! stdout 专用于 MCP JSON-RPC。平台模式和云端访问都需要服务启动方明确启用。

use agent_cut_mcp::server::AgentCutServer;
use rmcp::{transport::stdio, ServiceExt};

#[tokio::main]
async fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let server = match args.as_slice() {
        [] => Ok(AgentCutServer::new()),
        [mode] if mode == "--automation" => AgentCutServer::for_platform(false),
        [mode, cloud] if mode == "--automation" && cloud == "--bailian" => {
            AgentCutServer::for_platform(true)
        }
        _ => Err("用法 agent-cut-mcp [--automation [--bailian]]".into()),
    }
    .unwrap_or_else(|error| {
        eprintln!("agent-cut-mcp: {error}");
        std::process::exit(2);
    });
    let service = match server.serve(stdio()).await {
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
