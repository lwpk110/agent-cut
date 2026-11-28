//! agent-cut-mcp: MCP server skeleton.
//!
//! This crate only defines the three tools agent-cut exposes to an
//! MCP client, with their JSON Schemas. It does NOT speak the MCP
//! protocol yet: there is no stdio / SSE transport, no session
//! handling, and no tool execution here.
//!
//! Next step: wire these definitions to a Rust MCP SDK (for
//! example `rmcp`, the official Rust MCP SDK) over stdio, and
//! implement each tool by calling into `agent-cut-core`:
//! - `validate_timeline` -> `Timeline::from_json` + `validate`
//! - `plan_render` -> `render::plan_ffmpeg` (planning only)
//! - `search_media` -> `MediaLibrary::search` (local only)
//!
//! User control still applies: tools only validate, plan, or
//! search locally. Nothing here executes ffmpeg, touches the
//! network, uploads, or publishes. Rendering only happens after
//! the user approves the shot list, in a separate explicit step.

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
            description: "Validate a timeline JSON string. Returns ok, errors, total duration and shot list. Pure validation, no rendering.",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "Timeline JSON. Fields: title, aspect (\"9:16\" or \"16:9\"), fps, clips[{src, duration, caption?}], transitions[{type, duration}], bgm?, subtitles[{start, end, text}]."
                    }
                }),
                &["timeline_json"],
            ),
        },
        Tool {
            name: "plan_render",
            description: "Plan a render: return the ffmpeg argv that would render the timeline. Planning only, does not run ffmpeg.",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "Timeline JSON, same format as validate_timeline."
                    },
                    "output": {
                        "type": "string",
                        "description": "Local output path, for example \"out.mp4\". No file is written by planning."
                    }
                }),
                &["timeline_json", "output"],
            ),
        },
        Tool {
            name: "search_media",
            description: "Search the local media index by filename substring. Local only, no network, no upload.",
            input_schema: object_schema(
                json!({
                    "query": {
                        "type": "string",
                        "description": "Case-insensitive substring over the file name. Empty query returns all indexed items."
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["video", "image", "audio"],
                        "description": "Optional filter by media kind."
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
/// This is the handler the future MCP `validate_timeline` tool
/// will call once the transport is wired up. It only validates;
/// it does not render, execute, or upload anything.
pub fn validate_timeline_json(text: &str) -> Result<Value, String> {
    use agent_cut_core::timeline::Timeline;
    let t = Timeline::from_json(text).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "total_duration_secs": t.total_duration(),
        "shot_list": t.shot_list(),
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
}
