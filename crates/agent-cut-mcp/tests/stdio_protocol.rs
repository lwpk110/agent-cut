//! End-to-end test of the MCP server over stdio: spawn the real
//! binary, speak JSON-RPC 2.0, and check the three tools.
//!
//! Covers: initialize handshake, tools/list, and tools/call for
//! validate_timeline (valid + invalid), plan_render (argv starts
//! with ffmpeg), and search_media (empty index returns an empty
//! list, with and without a kind filter).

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

    // tools/list: the three tools, in stable order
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
        vec!["validate_timeline", "plan_render", "search_media"]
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

    // search_media: empty index returns an empty list, no error
    let search = call_tool(&mut client, 6, "search_media", json!({"query": "青溪"}));
    assert_eq!(tool_result(&search)["isError"], json!(false));
    assert_eq!(structured(&search)["items"], json!([]));

    // search_media with a kind filter on the empty index
    let search_kind = call_tool(
        &mut client,
        7,
        "search_media",
        json!({"query": "", "kind": "video"}),
    );
    assert_eq!(tool_result(&search_kind)["isError"], json!(false));
    assert_eq!(structured(&search_kind)["items"], json!([]));

    // unknown tool: protocol error, not a tool result
    let unknown = call_tool(&mut client, 8, "no_such_tool", json!({}));
    assert_eq!(unknown["error"]["code"], json!(-32601));

    client.shutdown();
}
