//! agent-cut-mcp: MCP server for agent-cut (rmcp, stdio transport).
//!
//! This crate defines the three tools agent-cut exposes to an
//! MCP client, with their JSON Schemas, and implements them by
//! calling into `agent-cut-core`:
//! - `validate_timeline` -> `Timeline::from_json` + `validate`
//! - `plan_render` -> `render::plan_ffmpeg` (planning only)
//! - `search_media` -> `MediaLibrary::search` (local only)
//!
//! The wire protocol lives in [`server::AgentCutServer`]:
//! an rmcp `ServerHandler` served over stdio by the binary in
//! `src/main.rs`. No socket, no network.
//!
//! User control still applies: tools only validate, plan, or
//! search locally. Nothing here executes ffmpeg, touches the
//! network, uploads, or publishes. Rendering only happens after
//! the user approves the shot list, in a separate explicit step.

pub mod server;

use agent_cut_core::media::{MediaKind, MediaLibrary};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// One MCP tool definition: name, description, JSON Schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tool {
    pub name: &'static str,
    pub description: &'static str,
    #[serde(rename = "inputSchema")]
    pub input_schema: Value,
}

fn object_schema(properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false,
    })
}

/// The three tools agent-cut exposes. Order is stable.
pub fn list_tools() -> Vec<Tool> {
    vec![
        Tool {
            name: "validate_timeline",
            description: "校验时间线 JSON 是否合法。返回是否通过、总时长与分镜列表；只做校验，不渲染、不联网。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON。字段：title、aspect（\"9:16\" 或 \"16:9\"）、fps、clips[{src, duration, caption?}]、transitions[{type, duration}]、bgm?、subtitles[{start, end, text}]。"
                    }
                }),
                &["timeline_json"],
            ),
        },
        Tool {
            name: "plan_render",
            description: "为时间线规划渲染：返回执行渲染所需的 ffmpeg 命令行参数。只做规划，不执行 ffmpeg、不写文件。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON，格式与 validate_timeline 相同。"
                    },
                    "output": {
                        "type": "string",
                        "description": "本地输出路径，例如 \"out.mp4\"。规划本身不写任何文件。"
                    }
                }),
                &["timeline_json", "output"],
            ),
        },
        Tool {
            name: "search_media",
            description: "在本地媒体索引中按文件名子串搜索，可按类型过滤。只查本地，不联网、不上传；空索引返回空列表。",
            input_schema: object_schema(
                json!({
                    "query": {
                        "type": "string",
                        "description": "文件名子串，不区分大小写。空字符串返回全部已索引条目。"
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["video", "image", "audio"],
                        "description": "可选，按媒体类型过滤。"
                    }
                }),
                &["query"],
            ),
        },
    ]
}

pub fn tool_names() -> Vec<&'static str> {
    list_tools().iter().map(|t| t.name).collect()
}

pub fn tool_schema(name: &str) -> Option<Value> {
    list_tools()
        .into_iter()
        .find(|t| t.name == name)
        .map(|t| t.input_schema)
}

/// Validate a timeline JSON string using `agent-cut-core`.
///
/// This is the handler the MCP `validate_timeline` tool calls.
/// It only validates; it does not render, execute, or upload
/// anything. On failure it returns the core error as `Err`.
pub fn validate_timeline_json(text: &str) -> Result<Value, String> {
    use agent_cut_core::timeline::Timeline;
    let t = Timeline::from_json(text).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "total_duration_secs": t.total_duration(),
        "shot_list": t.shot_list(),
    }))
}

/// Validate a timeline and always report the outcome as JSON:
///
/// - valid: `{"ok": true, "total_duration_secs": …, "shot_list": […]}`
/// - invalid: `{"ok": false, "errors": ["…"]}`
///
/// The MCP tool returns this as structured content, marking the
/// tool result as an error when `ok` is false.
pub fn validate_timeline_report(text: &str) -> Value {
    match validate_timeline_json(text) {
        Ok(report) => report,
        Err(error) => json!({ "ok": false, "errors": [error] }),
    }
}

/// Plan a render using `agent-cut-core`.
///
/// Returns `{"ok": true, "argv": […], "output": …}` where `argv`
/// is the exact ffmpeg command line that would render the
/// timeline. Planning only: ffmpeg is never executed and no
/// file is written.
pub fn plan_render_json(timeline_json: &str, output: &str) -> Result<Value, String> {
    use agent_cut_core::{render::plan_ffmpeg, timeline::Timeline};
    let timeline = Timeline::from_json(timeline_json).map_err(|e| e.to_string())?;
    let argv = plan_ffmpeg(&timeline, output).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "argv": argv,
        "output": output,
    }))
}

/// Search a local media library by file-name substring.
///
/// `kind` is one of `"video"`, `"image"`, `"audio"`, or `None`
/// for no kind filter. An unknown `kind` is an error. An empty
/// library (or no match) returns an empty `items` list, not an
/// error. Local only, no network.
pub fn search_media_json(
    library: &MediaLibrary,
    query: &str,
    kind: Option<&str>,
) -> Result<Value, String> {
    let kind_filter = match kind {
        None => None,
        Some("video") => Some(MediaKind::Video),
        Some("image") => Some(MediaKind::Image),
        Some("audio") => Some(MediaKind::Audio),
        Some(other) => {
            return Err(format!("未知的 kind: {other}，可用 video / image / audio"));
        }
    };
    let items: Vec<Value> = library
        .search(query)
        .into_iter()
        .filter(|item| kind_filter.is_none_or(|kind| item.kind == kind))
        .map(|item| {
            json!({
                "path": item.path.to_string_lossy(),
                "kind": item.kind,
            })
        })
        .collect();
    Ok(json!({
        "ok": true,
        "query": query,
        "items": items,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_three_tools_in_stable_order() {
        assert_eq!(
            tool_names(),
            vec!["validate_timeline", "plan_render", "search_media"]
        );
    }

    #[test]
    fn schemas_require_the_right_fields() {
        let validate = tool_schema("validate_timeline").unwrap();
        assert_eq!(validate["required"], json!(["timeline_json"]));
        let plan = tool_schema("plan_render").unwrap();
        assert_eq!(plan["required"], json!(["timeline_json", "output"]));
        let search = tool_schema("search_media").unwrap();
        assert_eq!(search["required"], json!(["query"]));
        assert!(tool_schema("no_such_tool").is_none());
    }

    #[test]
    fn validate_timeline_json_returns_duration_and_shots() {
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let out = validate_timeline_json(json).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 3.0).abs() < 1e-9);
        assert!(validate_timeline_json("not json").is_err());
        assert!(validate_timeline_json(r#"{"title": "x", "clips": []}"#).is_err());
    }

    #[test]
    fn validate_tool_accepts_prototype_timeline() {
        // The schema is metadata; the real validation lives in core.
        // This test pins the two sides together: the example timeline
        // the MCP tool documents must still parse in core.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let t = agent_cut_core::timeline::Timeline::from_json(json).unwrap();
        assert_eq!(t.clips.len(), 1);
    }

    #[test]
    fn validate_timeline_report_marks_invalid_with_errors() {
        let ok = validate_timeline_report(
            r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [{"src": "a.webp", "duration": 3}], "transitions": [], "bgm": null, "subtitles": []}"#,
        );
        assert_eq!(ok["ok"], json!(true));
        let bad = validate_timeline_report(
            r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#,
        );
        assert_eq!(bad["ok"], json!(false));
        assert!(bad["errors"].as_array().is_some_and(|e| !e.is_empty()));
    }

    #[test]
    fn plan_render_json_returns_ffmpeg_argv() {
        let timeline = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let out = plan_render_json(timeline, "out.mp4").unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["argv"][0], json!("ffmpeg"));
        assert_eq!(out["output"], json!("out.mp4"));
        assert!(plan_render_json("not json", "out.mp4").is_err());
    }

    #[test]
    fn search_media_json_filters_by_kind_and_empty_index() {
        use agent_cut_core::media::{MediaItem, MediaLibrary};
        use std::path::PathBuf;

        let empty = MediaLibrary::new();
        let out = search_media_json(&empty, "a", None).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["items"], json!([]));

        let mut lib = MediaLibrary::new();
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/青溪雪夜.webp")));
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/other.mp4")));
        let all = search_media_json(&lib, "", None).unwrap();
        assert_eq!(all["items"].as_array().unwrap().len(), 2);
        let videos = search_media_json(&lib, "", Some("video")).unwrap();
        assert_eq!(videos["items"].as_array().unwrap().len(), 1);
        assert_eq!(videos["items"][0]["kind"], json!("video"));
        assert!(search_media_json(&lib, "", Some("pdf")).is_err());
    }
}
