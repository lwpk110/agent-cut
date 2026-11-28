//! agent-cut-mcp binary (skeleton).
//!
//! For now this binary only prints the tool list as JSON, so a
//! client or a test can inspect what the server will expose.
//! It does not open a socket, does not speak MCP yet, and does
//! not execute anything. Wire it to an MCP SDK over stdio next.

fn main() {
    let tools = agent_cut_mcp::list_tools();
    println!(
        "{}",
        serde_json::to_string_pretty(&tools).expect("tool list is serializable")
    );
}
