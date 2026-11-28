//! rmcp `ServerHandler` implementation for agent-cut.
//!
//! Served over stdio by the binary (`src/main.rs`). No socket,
//! no network. The three tools delegate to the handlers in
//! `crate` (`validate_timeline_report`, `plan_render_json`,
//! `search_media_json`), which call into `agent-cut-core`.

use std::sync::Arc;

use agent_cut_core::media::MediaLibrary;
use rmcp::{
    model::{
        CallToolRequestMethod, CallToolRequestParams, CallToolResponse, CallToolResult,
        Implementation, JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities,
        ServerConfig, Tool as RmcpTool,
    },
    service::RequestContext,
    ErrorData as McpError, RoleServer, ServerHandler,
};

use crate::{list_tools, plan_render_json, search_media_json, validate_timeline_report};

/// The agent-cut MCP server. Holds the local media library
/// `search_media` queries. The default library is empty: no
/// folder is indexed until the user adds one, so `search_media`
/// returns an empty list until a library is wired in.
pub struct AgentCutServer {
    library: MediaLibrary,
}

impl Default for AgentCutServer {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentCutServer {
    pub fn new() -> Self {
        Self {
            library: MediaLibrary::new(),
        }
    }

    /// Build a server backed by an already-indexed library
    /// (used by tests and by embedders that own the index).
    pub fn with_library(library: MediaLibrary) -> Self {
        Self { library }
    }

    /// The three tools, converted to rmcp's model type.
    fn rmcp_tools() -> Vec<RmcpTool> {
        list_tools()
            .into_iter()
            .map(|tool| {
                let schema = tool.input_schema.as_object().cloned().unwrap_or_default();
                RmcpTool::new(tool.name, tool.description, Arc::new(schema))
            })
            .collect()
    }
}

/// Missing or wrongly-typed tool argument: a protocol error,
/// the client sent a request that cannot be routed.
fn invalid_arg(message: String) -> McpError {
    McpError::invalid_params(message, None)
}

fn required_str<'a>(args: &'a JsonObject, key: &str) -> Result<&'a str, McpError> {
    args.get(key)
        .and_then(|value| value.as_str())
        .ok_or_else(|| invalid_arg(format!("缺少字符串参数: {key}")))
}

fn optional_str<'a>(args: &'a JsonObject, key: &str) -> Option<&'a str> {
    args.get(key).and_then(|value| value.as_str())
}

impl ServerHandler for AgentCutServer {
    fn get_info(&self) -> ServerConfig {
        let mut config =
            ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
                .with_instructions(
                    "agent-cut 的三个本地工具：校验时间线、规划渲染（只出 ffmpeg 参数，不执行）、搜索本地媒体。全部离线，不联网、不上传。",
                );
        config.server_info = Implementation::new("agent-cut", env!("CARGO_PKG_VERSION"));
        config
    }

    fn get_tool(&self, name: &str) -> Option<RmcpTool> {
        Self::rmcp_tools()
            .into_iter()
            .find(|tool| tool.name == name)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(Self::rmcp_tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let args = request.arguments.unwrap_or_default();
        let result = match request.name.as_ref() {
            "validate_timeline" => {
                let timeline_json = required_str(&args, "timeline_json")?;
                let report = validate_timeline_report(timeline_json);
                if report["ok"].as_bool() == Some(true) {
                    CallToolResult::structured(report)
                } else {
                    CallToolResult::structured_error(report)
                }
            }
            "plan_render" => {
                let timeline_json = required_str(&args, "timeline_json")?;
                let output = required_str(&args, "output")?;
                match plan_render_json(timeline_json, output) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            "search_media" => {
                let query = required_str(&args, "query")?;
                let kind = optional_str(&args, "kind");
                match search_media_json(&self.library, query, kind) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => return Err(invalid_arg(error)),
                }
            }
            _ => {
                return Err(McpError::method_not_found::<CallToolRequestMethod>());
            }
        };
        Ok(result.into())
    }
}
