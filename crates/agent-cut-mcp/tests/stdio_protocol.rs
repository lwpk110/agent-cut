//! End-to-end test of the MCP server over stdio: spawn the real
//! binary, speak JSON-RPC 2.0, and check the eight tools.
//!
//! Covers: initialize handshake, tools/list, and tools/call for
//! validate_timeline (valid + invalid), plan_render (argv starts
//! with ffmpeg), render (unconfirmed refuses, confirmed 0.5 s
//! timeline really renders), search_media (empty index returns
//! an empty list, with and without a kind filter),
//! add_media_root (missing path refused, real folder indexed
//! and then searchable), add_media_file (missing path
//! refused, one real file indexed, searchable, and re-adding
//! reports already_indexed), edit_apply (batch applies at
//! once, bad batch is a tool error), and timeline_read
//! (compact summary with clip start/end).

use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(15);

const VALID_TIMELINE: &str = r#"{"title": "test", "aspect": "9:16", "fps": 30, "clips": [{"src": "a.webp", "duration": 3}], "transitions": [], "bgm": null, "subtitles": []}"#;
const INVALID_TIMELINE: &str = r#"{"title": "test", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#;

/// A spawned server plus a reader thread feeding parsed JSON lines.
struct StdioClient {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: mpsc::Receiver<Value>,
}

impl StdioClient {
    fn spawn() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_agent-cut-mcp"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("failed to spawn agent-cut-mcp");
        let stdin = child.stdin.take().expect("child stdin");
        let stdout = child.stdout.take().expect("child stdout");
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let line = match line {
                    Ok(line) => line,
                    Err(_) => break,
                };
                if line.trim().is_empty() {
                    continue;
                }
                let value: Value = match serde_json::from_str(&line) {
                    Ok(value) => value,
                    Err(_) => break,
                };
                if tx.send(value).is_err() {
                    break;
                }
            }
        });
        Self {
            child,
            stdin: Some(stdin),
            rx,
        }
    }

    fn send(&mut self, value: Value) {
        let stdin = self.stdin.as_mut().expect("stdin already closed");
        writeln!(stdin, "{value}").expect("failed to write to server stdin");
        stdin.flush().expect("failed to flush server stdin");
    }

    /// Read the next message, skipping server notifications until
    /// the response with the given id arrives.
    fn call(&mut self, id: u64, method: &str, params: Value) -> Value {
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        loop {
            let msg = self
                .rx
                .recv_timeout(TIMEOUT)
                .unwrap_or_else(|_| panic!("no response to {method} (id {id})"));
            if msg.get("id") == Some(&json!(id)) {
                return msg;
            }
        }
    }

    fn notify(&mut self, method: &str, params: Value) {
        self.send(json!({"jsonrpc": "2.0", "method": method, "params": params}));
    }

    /// Close stdin (EOF) and wait for the server to exit.
    fn shutdown(mut self) {
        drop(self.stdin.take());
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match self.child.try_wait().expect("failed to poll child") {
                Some(status) => {
                    assert!(status.success(), "server exited with {status}");
                    return;
                }
                None => {
                    if Instant::now() > deadline {
                        let _ = self.child.kill();
                        panic!("server did not exit after stdin closed");
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }
}

fn tool_result(response: &Value) -> &Value {
    response
        .get("result")
        .unwrap_or_else(|| panic!("no result in response: {response}"))
}

fn structured(response: &Value) -> &Value {
    tool_result(response)
        .get("structuredContent")
        .unwrap_or_else(|| panic!("no structuredContent in response: {response}"))
}

fn call_tool(client: &mut StdioClient, id: u64, name: &str, arguments: Value) -> Value {
    client.call(
        id,
        "tools/call",
        json!({"name": name, "arguments": arguments}),
    )
}

#[test]
fn stdio_initialize_list_and_call_all_three_tools() {
    let mut client = StdioClient::spawn();

    // initialize handshake
    let init = client.call(
        1,
        "initialize",
        json!({
            "protocolVersion": "2025-03-26",
            "capabilities": {},
            "clientInfo": {"name": "agent-cut-stdio-test", "version": "0.1.0"},
        }),
    );
    let init_result = tool_result(&init);
    assert_eq!(init_result["serverInfo"]["name"], json!("agent-cut"));
    assert_eq!(init_result["serverInfo"]["version"], json!("0.1.0"));
    assert!(init_result["capabilities"]["tools"].is_object());
    client.notify("notifications/initialized", json!({}));

    // tools/list: the eight tools, in stable order
    let list = client.call(2, "tools/list", json!({}));
    let tools = tool_result(&list)["tools"]
        .as_array()
        .expect("tools/list result has no tools array");
    let names: Vec<&str> = tools
        .iter()
        .map(|t| t["name"].as_str().expect("tool has no name"))
        .collect();
    assert_eq!(
        names,
        vec![
            "validate_timeline",
            "plan_render",
            "render",
            "search_media",
            "add_media_root",
            "add_media_file",
            "edit_apply",
            "timeline_read"
        ]
    );
    for tool in tools {
        assert!(
            tool["description"].as_str().is_some_and(|d| !d.is_empty()),
            "tool {} has no description",
            tool["name"]
        );
        assert_eq!(tool["inputSchema"]["type"], json!("object"));
    }

    // validate_timeline: valid timeline passes
    let ok = call_tool(
        &mut client,
        3,
        "validate_timeline",
        json!({"timeline_json": VALID_TIMELINE}),
    );
    assert_eq!(tool_result(&ok)["isError"], json!(false));
    assert_eq!(structured(&ok)["ok"], json!(true));
    assert!((structured(&ok)["total_duration_secs"].as_f64().unwrap() - 3.0).abs() < 1e-9);

    // validate_timeline: invalid timeline is a tool error with an errors list
    let bad = call_tool(
        &mut client,
        4,
        "validate_timeline",
        json!({"timeline_json": INVALID_TIMELINE}),
    );
    assert_eq!(tool_result(&bad)["isError"], json!(true));
    assert_eq!(structured(&bad)["ok"], json!(false));
    assert!(
        structured(&bad)["errors"]
            .as_array()
            .is_some_and(|e| !e.is_empty()),
        "invalid timeline must report errors: {bad}"
    );

    // plan_render: argv starts with ffmpeg and names the output
    let plan = call_tool(
        &mut client,
        5,
        "plan_render",
        json!({"timeline_json": VALID_TIMELINE, "output": "out.mp4"}),
    );
    assert_eq!(tool_result(&plan)["isError"], json!(false));
    let argv = structured(&plan)["argv"]
        .as_array()
        .expect("plan_render must return argv");
    assert_eq!(argv.first().unwrap(), &json!("ffmpeg"));
    assert!(argv.iter().any(|a| a == &json!("out.mp4")));
    assert_eq!(structured(&plan)["output"], json!("out.mp4"));

    // render: unconfirmed refuses and executes nothing
    let no_confirm = call_tool(
        &mut client,
        6,
        "render",
        json!({"timeline_json": VALID_TIMELINE, "output": "out.mp4", "confirm": false}),
    );
    assert_eq!(tool_result(&no_confirm)["isError"], json!(true));
    assert_eq!(structured(&no_confirm)["ok"], json!(false));

    // render: invalid timeline is refused even with confirm=true
    let bad_render = call_tool(
        &mut client,
        7,
        "render",
        json!({"timeline_json": INVALID_TIMELINE, "output": "out.mp4", "confirm": true}),
    );
    assert_eq!(tool_result(&bad_render)["isError"], json!(true));
    assert_eq!(structured(&bad_render)["ok"], json!(false));

    // render: confirmed 0.5 s timeline really renders end to end.
    // Skipped where ffmpeg/ffprobe are unavailable.
    let render_dir =
        std::env::temp_dir().join(format!("agent-cut-mcp-stdio-render-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&render_dir);
    std::fs::create_dir_all(&render_dir).expect("create render temp dir");
    let src = render_dir.join("red.png");
    let made = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=red:s=320x240:d=1",
            "-frames:v",
            "1",
        ])
        .arg(&src)
        .output();
    if matches!(made, Ok(o) if o.status.success()) && src.exists() {
        let out = render_dir.join("mini.mp4");
        let timeline = json!({
            "title": "minimal",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": src.to_string_lossy(), "duration": 0.5}],
            "transitions": [],
            "bgm": null,
            "subtitles": [],
        })
        .to_string();
        let rendered = call_tool(
            &mut client,
            8,
            "render",
            json!({"timeline_json": timeline, "output": out.to_string_lossy(), "confirm": true}),
        );
        assert_eq!(tool_result(&rendered)["isError"], json!(false));
        assert_eq!(structured(&rendered)["ok"], json!(true));
        assert_eq!(structured(&rendered)["success"], json!(true));
        assert_eq!(structured(&rendered)["width"], json!(1080));
        assert_eq!(structured(&rendered)["height"], json!(1920));
        assert_eq!(structured(&rendered)["has_audio"], json!(false));
        assert!(out.exists());
    }
    let _ = std::fs::remove_dir_all(&render_dir);

    // search_media: empty index returns an empty list, no error
    let search = call_tool(&mut client, 9, "search_media", json!({"query": "青溪"}));
    assert_eq!(tool_result(&search)["isError"], json!(false));
    assert_eq!(structured(&search)["items"], json!([]));

    // search_media with a kind filter on the empty index
    let search_kind = call_tool(
        &mut client,
        10,
        "search_media",
        json!({"query": "", "kind": "video"}),
    );
    assert_eq!(tool_result(&search_kind)["isError"], json!(false));
    assert_eq!(structured(&search_kind)["items"], json!([]));

    // add_media_root: missing path is refused, nothing indexed
    let missing_root = call_tool(
        &mut client,
        11,
        "add_media_root",
        json!({"path": "/does/not/exist/agent-cut-test"}),
    );
    assert_eq!(tool_result(&missing_root)["isError"], json!(true));
    assert_eq!(structured(&missing_root)["ok"], json!(false));

    // add_media_root: a real folder is indexed and searchable
    let media_dir =
        std::env::temp_dir().join(format!("agent-cut-mcp-stdio-media-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&media_dir);
    std::fs::create_dir_all(&media_dir).expect("create media temp dir");
    for name in ["clip.mp4", "still.webp", "notes.txt"] {
        std::fs::write(media_dir.join(name), b"").expect("write media fixture");
    }
    let added = call_tool(
        &mut client,
        12,
        "add_media_root",
        json!({"path": media_dir.to_string_lossy()}),
    );
    assert_eq!(tool_result(&added)["isError"], json!(false));
    assert_eq!(structured(&added)["ok"], json!(true));
    assert_eq!(structured(&added)["indexed"], json!(2));
    assert_eq!(structured(&added)["total_items"], json!(2));
    let found = call_tool(&mut client, 13, "search_media", json!({"query": ""}));
    assert_eq!(tool_result(&found)["isError"], json!(false));
    assert_eq!(
        structured(&found)["items"].as_array().unwrap().len(),
        2,
        "indexed files must be searchable: {found}"
    );
    let _ = std::fs::remove_dir_all(&media_dir);

    // add_media_file: missing path is refused, nothing indexed
    let missing_file = call_tool(
        &mut client,
        14,
        "add_media_file",
        json!({"path": "/does/not/exist/agent-cut-test.mp4"}),
    );
    assert_eq!(tool_result(&missing_file)["isError"], json!(true));
    assert_eq!(structured(&missing_file)["ok"], json!(false));

    // add_media_file: one real file is indexed and searchable,
    // and re-adding it reports already_indexed
    let single_dir =
        std::env::temp_dir().join(format!("agent-cut-mcp-stdio-file-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&single_dir);
    std::fs::create_dir_all(&single_dir).expect("create single-file temp dir");
    let single = single_dir.join("solo.mp4");
    std::fs::write(&single, b"12345").expect("write single fixture");
    let one = call_tool(
        &mut client,
        15,
        "add_media_file",
        json!({"path": single.to_string_lossy()}),
    );
    assert_eq!(tool_result(&one)["isError"], json!(false));
    assert_eq!(structured(&one)["ok"], json!(true));
    assert_eq!(structured(&one)["kind"], json!("video"));
    assert_eq!(structured(&one)["size_bytes"], json!(5));
    assert_eq!(structured(&one)["already_indexed"], json!(false));
    assert_eq!(structured(&one)["total_items"], json!(3));
    let found_one = call_tool(&mut client, 16, "search_media", json!({"query": "solo"}));
    assert_eq!(tool_result(&found_one)["isError"], json!(false));
    assert_eq!(
        structured(&found_one)["items"].as_array().unwrap().len(),
        1,
        "single indexed file must be searchable: {found_one}"
    );
    let again = call_tool(
        &mut client,
        17,
        "add_media_file",
        json!({"path": single.to_string_lossy()}),
    );
    assert_eq!(tool_result(&again)["isError"], json!(false));
    assert_eq!(structured(&again)["already_indexed"], json!(true));
    assert_eq!(structured(&again)["total_items"], json!(3));
    let _ = std::fs::remove_dir_all(&single_dir);

    // timeline_read: compact summary, clip start/end included
    let summary = call_tool(
        &mut client,
        18,
        "timeline_read",
        json!({"timeline_json": VALID_TIMELINE}),
    );
    assert_eq!(tool_result(&summary)["isError"], json!(false));
    assert_eq!(structured(&summary)["ok"], json!(true));
    assert_eq!(structured(&summary)["clip_count"], json!(1));
    assert_eq!(structured(&summary)["total_duration_secs"], json!(3.0));
    assert_eq!(structured(&summary)["clips"][0]["start"], json!(0.0));
    assert_eq!(structured(&summary)["clips"][0]["end"], json!(3.0));
    assert_eq!(structured(&summary)["subtitle_count"], json!(0));
    assert_eq!(structured(&summary)["bgm"], json!(null));

    // edit_apply: one batch, applied at once
    let edited = call_tool(
        &mut client,
        19,
        "edit_apply",
        json!({
            "timeline_json": VALID_TIMELINE,
            "operations": [
                {"op": "set_clip_duration", "index": 0, "duration": 4},
                {"op": "add_clip", "src": "b.webp", "duration": 2}
            ]
        }),
    );
    assert_eq!(tool_result(&edited)["isError"], json!(false));
    assert_eq!(structured(&edited)["ok"], json!(true));
    assert_eq!(structured(&edited)["applied"], json!(2));
    assert_eq!(structured(&edited)["total_duration_secs"], json!(6.0));
    assert_eq!(structured(&edited)["summary"]["clip_count"], json!(2));

    // edit_apply: bad batch is a tool error, nothing applied
    let bad_batch = call_tool(
        &mut client,
        20,
        "edit_apply",
        json!({
            "timeline_json": VALID_TIMELINE,
            "operations": [{"op": "remove_clip", "index": 5}]
        }),
    );
    assert_eq!(tool_result(&bad_batch)["isError"], json!(true));
    assert_eq!(structured(&bad_batch)["ok"], json!(false));

    // unknown tool: protocol error, not a tool result
    let unknown = call_tool(&mut client, 21, "no_such_tool", json!({}));
    assert_eq!(unknown["error"]["code"], json!(-32601));

    client.shutdown();
}
