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
        Self::spawn_command(&mut Command::new(env!("CARGO_BIN_EXE_agent-cut-mcp")))
    }

    fn spawn_command(command: &mut Command) -> Self {
        let mut child = command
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

        // 旧成片即使仍能被探测，也不能当成失败重试后的新结果。
        let previous = std::fs::read(&out).unwrap();
        let ass = out.with_extension("ass");
        std::fs::write(&ass, "保留的旧字幕").unwrap();
        let mut retry: Value = serde_json::from_str(&timeline).unwrap();
        retry["subtitles"] = json!([{"start": 0, "end": 0.4, "text": "新字幕"}]);
        retry["clips"][0]["src"] = json!(render_dir.join("缺失.png"));
        let failed = call_tool(
            &mut client,
            101,
            "render",
            json!({"timeline_json": retry.to_string(), "output": out, "confirm": true}),
        );
        assert_ne!(structured(&failed)["success"], json!(true));
        assert_eq!(std::fs::read(&out).unwrap(), previous);
        assert_eq!(std::fs::read_to_string(&ass).unwrap(), "保留的旧字幕");

        retry["clips"][0]["src"] = json!(src);
        let retried = call_tool(
            &mut client,
            102,
            "render",
            json!({"timeline_json": retry.to_string(), "output": out, "confirm": true}),
        );
        assert_eq!(structured(&retried)["success"], json!(true), "{retried}");
        assert!(std::fs::read_to_string(&ass).unwrap().contains("新字幕"));
        assert_ne!(std::fs::read(&out).unwrap(), previous);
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

fn platform(root: &std::path::Path) -> StdioClient {
    let mut client = StdioClient::spawn_command(
        Command::new(env!("CARGO_BIN_EXE_agent-cut-mcp"))
            .arg("--automation")
            .env_remove("DASHSCOPE_API_KEY")
            .env("AGENT_CUT_WORKDIR", root),
    );
    client.call(1,"initialize",json!({
        "protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"platform","version":"1.0"}
    }));
    client.notify("notifications/initialized", json!({}));
    client
}

#[test]
fn platform_mode_is_separate_and_cloud_is_opt_in() {
    let root = tempfile::tempdir().unwrap();
    let mut client = platform(root.path());
    let list = client.call(2, "tools/list", json!({}));
    let names: Vec<_> = tool_result(&list)["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "create_voice",
            "synthesize_speech",
            "compose_video",
            "match_media",
            "index_media",
            "produce_video",
            "job_status"
        ]
    );
    let unavailable = call_tool(&mut client, 3, "render", json!({"confirm":true}));
    assert!(unavailable.get("error").is_some());
    let offline = call_tool(
        &mut client,
        4,
        "synthesize_speech",
        json!({"job_id":"offline","script":"测试"}),
    );
    assert_eq!(tool_result(&offline)["isError"], true);
    assert!(structured(&offline)["errors"][0]
        .as_str()
        .unwrap()
        .contains("--bailian"));
    client.shutdown();
    let start = Command::new(env!("CARGO_BIN_EXE_agent-cut-mcp"))
        .args(["--automation", "--bailian"])
        .env("AGENT_CUT_WORKDIR", root.path())
        .env("DASHSCOPE_WORKSPACE_ID", "test")
        .env_remove("DASHSCOPE_API_KEY")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(!start.status.success());
    assert!(String::from_utf8_lossy(&start.stderr).contains("DASHSCOPE_API_KEY"));
}

#[test]
fn stdio_background_composition_and_idempotency() {
    if !["ffmpeg", "ffprobe"].iter().all(|bin| {
        Command::new(bin)
            .arg("-version")
            .output()
            .is_ok_and(|o| o.status.success())
    }) {
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let mut client = platform(root.path());
    for (filter, name) in [
        ("sine=frequency=420:duration=1", "local.wav"),
        ("color=red:s=320x180:d=1", "red.mp4"),
    ] {
        assert!(Command::new("ffmpeg")
            .args(["-v", "error", "-f", "lavfi", "-i", filter])
            .arg(root.path().join("media").join(name))
            .output()
            .unwrap()
            .status
            .success());
    }
    let mut args = json!({"job_id":"stdio1","script":"天亮了。出发吧。","narration":"local.wav","media":["red.mp4"],"match_mode":"ordered","background":true});
    let ack = call_tool(&mut client, 3, "compose_video", args.clone());
    assert_eq!(structured(&ack)["status"], "running");
    let duplicate = call_tool(&mut client, 4, "compose_video", args.clone());
    assert!(matches!(
        structured(&duplicate)["status"].as_str(),
        Some("running" | "completed")
    ));
    let deadline = Instant::now() + Duration::from_secs(45);
    let result = loop {
        let response = call_tool(&mut client, 5, "job_status", json!({"job_id":"stdio1"}));
        if structured(&response)["status"] != "running" {
            break structured(&response).clone();
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(100));
    };
    assert_eq!(result["status"], "completed", "{result}");
    assert_eq!(result["shots"], 1);
    assert_eq!(result["duration_ms"], 1000);
    assert_eq!(result["timing"], "estimated");
    for key in ["video", "timeline", "audio", "subtitles"] {
        assert!(std::path::Path::new(result[key].as_str().unwrap()).is_file());
    }
    client.shutdown();
    let mut restarted = platform(root.path());
    args["background"] = json!(false);
    let cached = call_tool(&mut restarted, 6, "compose_video", args.clone());
    assert_eq!(structured(&cached), &result);
    args["script"] = json!("其他文案");
    let conflict = call_tool(&mut restarted, 7, "compose_video", args);
    assert_eq!(tool_result(&conflict)["isError"], true);
    std::fs::remove_file(root.path().join("jobs/stdio1/video.mp4")).unwrap();
    let missing = call_tool(&mut restarted, 8, "job_status", json!({"job_id":"stdio1"}));
    assert_eq!(structured(&missing)["status"], "missing");
    restarted.shutdown();
}

#[test]
#[ignore = "需要先执行 python3 scripts/install-vision.py 并安装 FFmpeg"]
fn semantic_match_and_compose_use_real_frames() {
    use std::{fs, path::Path};
    let root = tempfile::tempdir().unwrap();
    let mut client = platform(root.path());
    let media = root.path().join("media");
    let candidates = media.join("test");
    fs::create_dir(&candidates).unwrap();
    let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/agent-cut/public/sample");
    fs::copy(samples.join("02.webp"), candidates.join("a.webp")).unwrap();
    // 将落日放在片头、月夜放在片尾，验证按相反顺序剪辑后的实际像素。
    let video = candidates.join("b.mp4");
    let mut ffmpeg = Command::new("ffmpeg");
    ffmpeg.args(["-v", "error"]);
    for name in ["03.webp", "04.webp"] {
        ffmpeg
            .args(["-loop", "1", "-t", "4", "-i"])
            .arg(samples.join(name));
    }
    let result = ffmpeg
        .args([
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0,scale=640:360,format=yuv420p",
            "-c:v",
            "libx264",
        ])
        .arg(&video)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=500:duration=3"
        ])
        .arg(candidates.join("voice.wav"))
        .status()
        .unwrap()
        .success());

    let mut args = json!({"job_id":"preview","script":"夜空中，一轮明月高悬。红色落日在水面上闪烁。","media_dir":"test","background":true});
    let preview = run_job(&mut client, 2, "match_media", args.clone(), "completed");
    assert_eq!(preview["sampled_frames"], 5);
    assert!(preview.get("audio").is_none());
    assert!(preview.get("video").is_none());
    for row in preview["matches"].as_array().unwrap() {
        assert_eq!(row["media"], "test/b.mp4", "{preview}");
        assert_eq!(row["alternatives"][0]["media"], "test/a.webp");
    }
    assert!(preview["matches"][0]["sample_ms"].as_u64().unwrap() >= 4000);
    assert!(preview["matches"][1]["sample_ms"].as_u64().unwrap() < 4000);
    args["job_id"] = json!("composed");
    args["narration"] = json!("test/voice.wav");
    args["aspect"] = json!("16:9");
    let report = run_job(&mut client, 4, "compose_video", args, "completed");
    assert_eq!(report["match_mode"], "semantic");
    assert_eq!(report["cached_frames"], 5);
    assert_eq!(report["shots"], 2);
    assert!(report["matches"][0]["in_point_ms"].as_u64().unwrap() >= 4000);
    assert!(report["matches"][1]["in_point_ms"].as_u64().unwrap() < 4000);
    let path = Path::new(report["match_report"].as_str().unwrap());
    let saved: Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    assert_eq!(saved["matches"], report["matches"]);
    let night = frame_color(&report, "0.75");
    let sunset = frame_color(&report, "2.25");
    assert!(
        night[2] > night[0] && sunset[0] > sunset[2],
        "{night:?}, {sunset:?}"
    );
    fs::remove_file(path).unwrap();
    let missing = call_tool(&mut client, 6, "job_status", json!({"job_id":"composed"}));
    assert_eq!(structured(&missing)["status"], "missing");
    client.shutdown();
}

fn run_job(
    client: &mut StdioClient,
    id: u64,
    tool: &str,
    mut args: Value,
    expected: &str,
) -> Value {
    let job = args["job_id"].clone();
    args["background"] = json!(true);
    let ack = call_tool(client, id, tool, args);
    assert_eq!(structured(&ack)["status"], "running", "{ack}");
    let deadline = Instant::now() + Duration::from_secs(210);
    loop {
        let reply = call_tool(client, id + 1, "job_status", json!({"job_id":job}));
        let report = structured(&reply);
        if report["status"] != "running" {
            assert_eq!(report["status"], expected, "{report}");
            assert_eq!(tool_result(&reply)["isError"], expected == "failed");
            break report.clone();
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn frame_color(report: &Value, time: &str) -> Vec<u8> {
    let out = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-ss",
            time,
            "-i",
            report["video"].as_str().unwrap(),
            "-frames:v",
            "1",
            "-vf",
            "scale=1:1:flags=area",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert_eq!(out.stdout.len(), 3);
    out.stdout
}

#[test]
#[ignore = "需要先执行 python3 scripts/install-vision.py 并安装 FFmpeg"]
fn scene_library_restarts_refreshes_and_renders_only_selected_windows() {
    use std::{fs, path::Path};
    let root = tempfile::tempdir().unwrap();
    let mut client = platform(root.path());
    let media = root.path().join("media");
    let clips = media.join("clips/sub");
    let other = media.join("other");
    fs::create_dir_all(&clips).unwrap();
    fs::create_dir(&other).unwrap();
    let samples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/agent-cut/public/sample");
    // 16.8 秒内只出现 0.8 秒的月夜，均匀采 8 帧时落在两个采样点之间。
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-v", "error"]);
    for (name, len) in [("03.webp", "8"), ("04.webp", "0.8"), ("03.webp", "8")] {
        cmd.args(["-loop", "1", "-t", len, "-i"])
            .arg(samples.join(name));
    }
    let encoded = cmd
        .args([
            "-filter_complex",
            "[0:v][1:v][2:v]concat=n=3:v=1:a=0,scale=640:360,format=yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
        ])
        .arg(clips.join("scene.mp4"))
        .output()
        .unwrap();
    assert!(
        encoded.status.success(),
        "{}",
        String::from_utf8_lossy(&encoded.stderr)
    );
    for (filter, file) in [
        ("sine=frequency=500:duration=4", media.join("test.wav")),
        ("color=black:s=128x128:d=0.1", other.join("black.mp4")),
        ("color=gray:s=128x128:d=0.1", other.join("gray.mp4")),
    ] {
        assert!(Command::new("ffmpeg")
            .args(["-v", "error", "-f", "lavfi", "-i", filter])
            .arg(file)
            .status()
            .unwrap()
            .success());
    }
    for i in 0..34 {
        fs::copy(other.join("black.mp4"), other.join(format!("copy{i}.mp4"))).unwrap();
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&media, other.join("cycle")).unwrap();
    let refresh = |id: &str| json!({"job_id":id,"library_id":"show","media_dirs":["clips","clips/sub","other"]});
    let first = run_job(&mut client, 2, "index_media", refresh("i1"), "completed");
    assert_eq!(first["index"]["files"], 37);
    assert_eq!(first["index"]["cuts"], 2);
    assert_eq!(first["index"]["filtered"]["duplicate_files"], 34);
    assert_eq!(first["index"]["filtered"]["dark"], 1);
    assert_eq!(first["index"]["filtered"]["blurred"], 1);
    assert_eq!(first["index"]["analyzed"], 3);
    client.shutdown();

    let mut client = platform(root.path());
    let second = run_job(&mut client, 4, "index_media", refresh("i2"), "completed");
    assert_eq!(second["index"]["analyzed"], 0);
    assert_eq!(second["index"]["reused"], 3);
    let script = "夜空中，一轮明月高悬。红色落日在水面上闪烁。";
    let args =
        |id: &str| json!({"job_id":id,"script":script,"library_id":"show","style":"documentary"});
    let preview = run_job(&mut client, 6, "match_media", args("preview"), "completed");
    assert_eq!(preview["director"]["ready"], true);
    assert_eq!(preview["matches"][0]["scene_start_ms"], 8000);
    assert_eq!(preview["matches"][0]["scene_end_ms"], 8800);
    let mut make = args("render");
    make["narration"] = json!("test.wav");
    make["aspect"] = json!("16:9");
    let movie = run_job(&mut client, 8, "produce_video", make, "completed");
    assert_eq!(movie["matches"][0]["extended"], true);
    assert_eq!(movie["matches"][0]["duration_ms"], 2500);
    assert_eq!(movie["matches"][0]["transition_ms"], 500);
    assert_eq!(movie["matches"][1]["timeline_start_ms"], 2000);
    assert_eq!(movie["matches"][0]["source_in_point_ms"], 8000);
    for t in ["0.4", "1.8"] {
        let frame = frame_color(&movie, t);
        assert!(frame[2] > frame[0], "{frame:?}");
    }
    let sunset = frame_color(&movie, "3.2");
    assert!(sunset[0] > sunset[2], "{sunset:?}");

    let mut gap = args("gap");
    gap["min_score"] = json!(1.0);
    let failed = run_job(&mut client, 10, "compose_video", gap, "failed");
    assert_eq!(failed["director"]["gaps"], json!([0, 1]));
    assert_eq!(failed["matches"][0]["reason"], "below_min_score");
    assert!(failed["matches"][0]["media"].is_null());
    assert!(Path::new(failed["match_report"].as_str().unwrap()).is_file());
    assert!(!root.path().join("jobs/gap/narration.wav").exists());

    let saved = root.path().join(".scene-libraries/show.json");
    let before = fs::read(&saved).unwrap();
    fs::write(other.join("bad.mp4"), b"broken").unwrap();
    run_job(&mut client, 12, "index_media", refresh("broken"), "failed");
    assert_eq!(fs::read(&saved).unwrap(), before);
    fs::remove_file(other.join("bad.mp4")).unwrap();
    fs::remove_file(other.join("gray.mp4")).unwrap();
    fs::copy(samples.join("01.webp"), other.join("added.webp")).unwrap();
    fs::copy(other.join("black.mp4"), clips.join("scene.mp4")).unwrap();
    let stale = run_job(&mut client, 14, "match_media", args("stale"), "completed");
    assert_eq!(stale["director"]["stale_files"], 2);
    assert_eq!(stale["director"]["ready"], false);
    assert_eq!(stale["matches"][1]["reason"], "no_usable_scene");
    let changed = run_job(&mut client, 16, "index_media", refresh("i3"), "completed");
    assert_eq!(changed["index"]["removed"], 1);
    assert_eq!(changed["index"]["analyzed"], 1);
    assert_eq!(changed["index"]["reused"], 1);
    assert_eq!(changed["index"]["candidates"], 1);
    fs::remove_file(changed["index"]["report"].as_str().unwrap()).unwrap();
    let missing = call_tool(&mut client, 18, "job_status", json!({"job_id":"i3"}));
    assert_eq!(structured(&missing)["status"], "missing");

    // 自动目录库在原索引损坏时可以原地重建，按库名重剪还能复用旁白句界。
    let auto_args =
        |id: &str| json!({"job_id":id,"script":script,"media_dir":"other","min_score":1.0});
    let automatic = run_job(
        &mut client,
        20,
        "produce_video",
        auto_args("automatic"),
        "failed",
    );
    assert_eq!(automatic["index"]["files"], 36);
    let id = automatic["library_id"].as_str().unwrap();
    let cache = root
        .path()
        .join(".scene-libraries")
        .join(format!("{id}.json"));
    fs::write(&cache, b"{").unwrap();
    let rebuilt = run_job(
        &mut client,
        22,
        "produce_video",
        auto_args("rebuilt"),
        "failed",
    );
    assert_eq!(rebuilt["library_id"], id);
    assert_eq!(rebuilt["index"]["analyzed"], 2);
    assert_eq!(rebuilt["director"]["ready"], false);
    let retry = json!({"job_id":"recut","script":script,"library_id":id,"min_score":-1.0,"narration_job_id":"render","style":"fast"});
    let recut = run_job(&mut client, 24, "compose_video", retry, "completed");
    assert_eq!(recut["narration_job_id"], "render");
    assert_eq!(recut["shots"], 1);
    assert_eq!(recut["matches"][0]["media"], "other/added.webp");
    assert_eq!(recut["matches"][1]["clip_id"], "shot0");
    client.shutdown();
}
