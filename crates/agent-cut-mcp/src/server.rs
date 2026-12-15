//! 同一个 stdio 入口按启动配置选择交互工具或平台任务，避免把本地编辑权限交给自动化客户端。

use std::sync::{Arc, Mutex};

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

use crate::{
    add_media_file_json, add_media_root_json, edit_apply_json, list_tools, plan_render_json,
    render_json, search_media_json, timeline_read_json, validate_timeline_report,
};

/// The agent-cut MCP server. Holds the local media library
/// `search_media` queries and `add_media_root` indexes, behind
/// a mutex because tool calls are async. The default library
/// is empty: no folder is indexed until the user adds one, so
/// `search_media` returns an empty list until a library is
/// wired in.
pub struct AgentCutServer {
    library: Arc<Mutex<MediaLibrary>>,
    automation: Option<Arc<crate::automation::Automation>>,
}

impl Default for AgentCutServer {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentCutServer {
    pub fn new() -> Self {
        Self {
            library: Arc::new(Mutex::new(MediaLibrary::new())),
            automation: None,
        }
    }

    /// Build a server backed by an already-indexed library
    /// (used by tests and by embedders that own the index).
    pub fn with_library(library: MediaLibrary) -> Self {
        Self {
            library: Arc::new(Mutex::new(library)),
            automation: None,
        }
    }

    pub fn for_platform(bailian: bool) -> Result<Self, String> {
        Ok(Self {
            automation: Some(Arc::new(crate::automation::Automation::from_env(bailian)?)),
            ..Self::new()
        })
    }

    fn rmcp_tools(&self) -> Vec<RmcpTool> {
        let tools = if self.automation.is_some() {
            crate::automation::tools()
        } else {
            list_tools()
        };
        tools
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
                .with_instructions(if self.automation.is_some() {
                    "平台任务模式。只接受工作区相对路径。创建授权音色后复用 voice_id，index_media 递归建库，match_media 本地预选，produce_video 自动编排成片，compose_video 兼容直接传素材。后台任务通过 job_status 查询。禁止在参数中传密钥。"
                } else {
                    "agent-cut 的八个本地工具：校验时间线、规划渲染（只出 ffmpeg 参数，不执行）、执行渲染（必须先用 plan_render 展示计划并得到用户确认，再调 render 且 confirm=true）、搜索本地媒体、添加媒体文件夹（只索引用户明确给出的文件夹）、添加单个媒体文件（只索引用户明确给出的文件）、批量编辑时间线（原子批处理，任一失败整批不做）、读时间线紧凑摘要（不返回完整 JSON）。全部离线，不联网、不上传。"
                });
        config.server_info = Implementation::new("agent-cut", env!("CARGO_PKG_VERSION"));
        config
    }

    fn get_tool(&self, name: &str) -> Option<RmcpTool> {
        self.rmcp_tools().into_iter().find(|tool| tool.name == name)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(self.rmcp_tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let args = request.arguments.unwrap_or_default();
        if let Some(automation) = &self.automation {
            if self.get_tool(&request.name).is_none() {
                return Err(McpError::method_not_found::<CallToolRequestMethod>());
            }
            let report = automation
                .clone()
                .call(request.name.to_string(), args)
                .await
                .unwrap_or_else(|error| serde_json::json!({"ok":false,"errors":[error]}));
            return Ok(if report["ok"] == true {
                CallToolResult::structured(report)
            } else {
                CallToolResult::structured_error(report)
            }
            .into());
        }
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
            "render" => {
                // Confirm gate: missing or false means no
                // execution. The caller must show the plan and
                // get the user's explicit approval first.
                let timeline_json = required_str(&args, "timeline_json")?;
                let output = required_str(&args, "output")?;
                let confirm = args
                    .get("confirm")
                    .and_then(|value| value.as_bool())
                    .unwrap_or(false);
                match render_json(timeline_json, output, confirm) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            "search_media" => {
                let query = required_str(&args, "query")?;
                let kind = optional_str(&args, "kind");
                let library = self.library.lock().expect("media library lock");
                match search_media_json(&library, query, kind) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => return Err(invalid_arg(error)),
                }
            }
            "add_media_root" => {
                let path = required_str(&args, "path")?;
                let mut library = self.library.lock().expect("media library lock");
                match add_media_root_json(&mut library, path) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            "add_media_file" => {
                let path = required_str(&args, "path")?;
                let mut library = self.library.lock().expect("media library lock");
                match add_media_file_json(&mut library, path) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            "edit_apply" => {
                let timeline_json = required_str(&args, "timeline_json")?;
                let operations = args
                    .get("operations")
                    .ok_or_else(|| invalid_arg("缺少参数: operations".to_string()))?;
                match edit_apply_json(timeline_json, operations) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            "timeline_read" => {
                let timeline_json = required_str(&args, "timeline_json")?;
                match timeline_read_json(timeline_json) {
                    Ok(report) => CallToolResult::structured(report),
                    Err(error) => CallToolResult::structured_error(
                        serde_json::json!({ "ok": false, "errors": [error] }),
                    ),
                }
            }
            _ => {
                return Err(McpError::method_not_found::<CallToolRequestMethod>());
            }
        };
        Ok(result.into())
    }
}
