use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    io::{BufRead, BufReader, Read},
    net::TcpListener,
    process::Command,
    thread,
};
use tempfile::tempdir;

fn service(responses: Vec<(u16, String)>) -> (Bailian, thread::JoinHandle<Vec<(String, Value)>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let cloud = Bailian::mock(format!("http://{}", listener.local_addr().unwrap()));
    let thread = thread::spawn(move || {
        let mut requests = Vec::new();
        for (code, response) in responses {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(&stream);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
            }
            let headers = headers.to_lowercase();
            assert!(headers.contains("authorization: bearer mock-private-key"));
            let size = headers
                .lines()
                .find_map(|s| s.strip_prefix("content-length: "))
                .unwrap()
                .parse::<usize>()
                .unwrap();
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            requests.push((headers, serde_json::from_slice(&body).unwrap()));
            write!(stream,"HTTP/1.1 {code} Reply\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",response.len()).unwrap();
        }
        requests
    });
    (cloud, thread)
}

fn sse(ms: usize) -> (u16, String) {
    let chunk = STANDARD.encode([0x11, 0x22].repeat(ms * 12));
    let data = json!({"output":{"type":"sentence-synthesis","audio":{"data":chunk},"finish_reason":"null"}});
    let stop = json!({"output":{"finish_reason":"stop","audio":{"url":"https://example.invalid/?secret=unused"}}});
    (
        200,
        format!("event:result\ndata:{data}\n\ndata: {data}\r\n\r\ndata:{stop}\n\n"),
    )
}

fn ok(output: Value) -> (u16, String) {
    (200, json!({"output":output}).to_string())
}

async fn submit(api: &Arc<Automation>, tool: &str, args: Value) -> Result<Value> {
    api.clone()
        .call(tool.into(), args.as_object().unwrap().clone())
        .await
}

fn fixture(path: &Path, filter: &str) {
    let output = Command::new("ffmpeg")
        .args(["-v", "error", "-f", "lavfi", "-i", filter])
        .arg(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn has_media_tools() -> bool {
    ["ffmpeg", "ffprobe"].iter().all(|bin| {
        Command::new(bin)
            .arg("-version")
            .output()
            .is_ok_and(|o| o.status.success())
    })
}

#[tokio::test]
async fn design_then_query_and_replay_across_processes() {
    let root = tempdir().unwrap();
    let (cloud, server) = service(vec![
        ok(
            json!({"voice_id":"test-vd-01", "preview_audio":{"data":STANDARD.encode(b"RIFF1234WAVE")}}),
        ),
        ok(json!({"status":"DEPLOYING"})),
        ok(json!({"status":"OK"})),
    ]);
    let api = Arc::new(Automation::new(root.path(), Some(cloud)).unwrap());
    let args = json!({"job_id":"design-1","prefix":"river","prompt":"声音平和，清晰自然"});
    let pending = submit(&api, "create_voice", args.clone()).await.unwrap();
    assert_eq!(pending["status"], "deploying");
    assert!(Path::new(pending["preview"].as_str().unwrap()).is_file());
    let completed = submit(&api, "job_status", json!({"job_id":"design-1"}))
        .await
        .unwrap();
    assert_eq!(completed["status"], "completed");
    assert_eq!(completed["voice_id"], "test-vd-01");
    let requests = server.join().unwrap();
    assert!(requests[0].0.starts_with("post /customization "));
    assert_eq!(requests[0].1["model"], "voice-enrollment");
    assert_eq!(requests[0].1["input"]["action"], "create_voice");
    assert_eq!(requests[0].1["input"]["target_model"], MODEL);
    assert_eq!(requests[0].1["input"]["voice_prompt"], args["prompt"]);
    assert_eq!(requests[1].1["input"]["action"], "query_voice");
    let restarted = Arc::new(Automation::new(root.path(), None).unwrap());
    assert_eq!(
        submit(&restarted, "create_voice", args).await.unwrap(),
        completed
    );
    assert!(submit(
        &restarted,
        "create_voice",
        json!({"job_id":"design-1","prefix":"river","prompt":"新音色"})
    )
    .await
    .is_err());
}

#[tokio::test]
async fn clone_only_sends_normalized_authorized_audio() {
    if !has_media_tools() {
        return;
    }
    let root = tempdir().unwrap();
    let (cloud, server) = service(vec![
        ok(json!({"voice_id":"test-clone-1"})),
        ok(json!({"status":"OK"})),
    ]);
    let api = Arc::new(Automation::new(root.path(), Some(cloud)).unwrap());
    fixture(
        &root.path().join("voices/sample.wav"),
        "sine=frequency=440:duration=5",
    );
    let mut args = json!({"job_id":"clone","prefix":"test","sample":"sample.wav"});
    let rejected = submit(&api, "create_voice", args.clone()).await.unwrap();
    assert_eq!(rejected["ok"], false);
    assert!(rejected["errors"][0]
        .as_str()
        .unwrap()
        .contains("authorized"));
    args["job_id"] = json!("clone-ok");
    args["authorized"] = json!(true);
    let report = submit(&api, "create_voice", args).await.unwrap();
    assert_eq!(report["voice_id"], "test-clone-1");
    assert!(!report.to_string().contains("base64"));
    let requests = server.join().unwrap();
    let sample = requests[0].1["input"]["audio"]
        .as_str()
        .unwrap()
        .strip_prefix("data:audio/wav;base64,")
        .unwrap();
    assert_eq!(STANDARD.decode(sample).unwrap().len(), 44 + 24000 * 2 * 5);
}

#[tokio::test]
async fn mock_bailian_stream_to_real_dissolve_and_video() {
    if !has_media_tools() {
        return;
    }
    let root = tempdir().unwrap();
    let (cloud, server) = service(vec![sse(420), sse(650)]);
    let api = Arc::new(Automation::new(root.path(), Some(cloud)).unwrap());
    fixture(
        &root.path().join("media/clip.mp4"),
        "color=c=blue:s=160x120:d=0.2",
    );
    fixture(
        &root.path().join("media/end.mp4"),
        "color=c=red:s=160x120:d=1.0",
    );
    let args = json!({"job_id":"cloud-video","script":"海风轻轻吹。天色渐暗。","voice":"clone-01","rate":1.1,"media":["clip.mp4","end.mp4"],"aspect":"16:9"});
    let report = submit(&api, "compose_video", args.clone()).await.unwrap();
    assert_eq!(report["status"], "completed", "{report}");
    assert_eq!(report["duration_ms"], 1070);
    assert_eq!(report["match_mode"], "ordered");
    assert!(report["match_note"].is_string());
    assert_eq!(report["timing"], "sentence");
    let dir = root.path().join("jobs/cloud-video");
    let text = fs::read_to_string(dir.join("timeline.json")).unwrap();
    let timeline = agent_cut_core::timeline::Timeline::from_json(&text).unwrap();
    assert_eq!(timeline.total_duration().to_millis(), 1070);
    assert_eq!(timeline.transition_at(0).unwrap().duration.to_millis(), 140);
    assert_eq!(timeline.subtitles[1].start.to_millis(), 420);
    assert!(timeline.clips[0].muted);
    assert!(dir.join("loop-0.mp4").exists());
    assert!(fs::read_to_string(dir.join("subtitles.srt"))
        .unwrap()
        .contains("00:00:00,420 --> 00:00:01,070"));
    assert!(!text.contains("mock-private-key") && !text.contains("unused"));
    let probe =
        agent_cut_core::render_exec::probe_file(&dir.join("video.mp4"), Path::new("ffprobe"))
            .unwrap();
    assert_eq!(
        (probe.width, probe.height, probe.has_audio),
        (Some(1920), Some(1080), true)
    );
    let requests = server.join().unwrap();
    assert!(requests[0].0.starts_with("post /speechsynthesizer "));
    assert!(requests[0].0.contains("x-dashscope-sse: enable"));
    assert_eq!(
        requests[0].1["input"],
        json!({"voice":"clone-01","text":"海风轻轻吹。","sample_rate":24000,"format":"pcm","rate":1.1})
    );
    assert_eq!(requests[1].1["input"]["text"], "天色渐暗。");
    assert_eq!(submit(&api, "compose_video", args).await.unwrap(), report);
}

#[tokio::test]
async fn audio_only_and_cloud_errors_are_redacted() {
    let root = tempdir().unwrap();
    let (cloud, server) = service(vec![
        sse(300),
        (403, "{\"message\":\"private-server-text\"}".into()),
    ]);
    let api = Arc::new(Automation::new(root.path(), Some(cloud)).unwrap());
    let ok = submit(
        &api,
        "synthesize_speech",
        json!({"job_id":"voice","script":"测试"}),
    )
    .await
    .unwrap();
    assert_eq!(ok["duration_ms"], 300);
    assert_eq!(
        fs::read(ok["audio"].as_str().unwrap()).unwrap().len(),
        44 + 14400
    );
    let args = json!({"job_id":"bad","script":"敏感文本"});
    let bad = submit(&api, "synthesize_speech", args.clone())
        .await
        .unwrap();
    assert_eq!(bad["ok"], false);
    let text = bad.to_string();
    assert!(text.contains("403"));
    assert!(
        !text.contains("private-server-text")
            && !text.contains("mock-private-key")
            && !text.contains("敏感文本")
    );
    assert_eq!(submit(&api, "synthesize_speech", args).await.unwrap(), bad);
    assert_eq!(server.join().unwrap().len(), 2);
}

#[tokio::test]
async fn reject_unsafe_paths_and_unexpected_arguments() {
    let root = tempdir().unwrap();
    let api = Arc::new(Automation::new(root.path(), None).unwrap());
    assert!(api.input("media", "../voices/a.wav").is_err());
    assert!(api.input("media", "https://example.invalid/a.wav").is_err());
    #[cfg(unix)]
    {
        fs::write(root.path().join("voices/test.wav"), "x").unwrap();
        std::os::unix::fs::symlink(
            root.path().join("voices/test.wav"),
            root.path().join("media/test.wav"),
        )
        .unwrap();
        assert!(api.input("media", "test.wav").is_err());
    }
    assert!(submit(&api, "job_status", json!({"job_id":"../outside"}))
        .await
        .is_err());
    let failed = submit(
        &api,
        "synthesize_speech",
        json!({"job_id":"params","script":"禁止传凭据","api_key":"never-record-me"}),
    )
    .await
    .unwrap();
    assert_eq!(failed["ok"], false);
    assert!(!failed.to_string().contains("never-record-me"));
}

#[tokio::test]
async fn reuse_voice_job_without_new_cloud_requests() {
    if !has_media_tools() {
        return;
    }
    let root = tempdir().unwrap();
    let (cloud, server) = service(vec![sse(730), sse(320)]);
    let api = Arc::new(Automation::new(root.path(), Some(cloud)).unwrap());
    let script = "早上好。海边见。";
    let speech = submit(
        &api,
        "synthesize_speech",
        json!({"job_id":"first","script":script}),
    )
    .await
    .unwrap();
    assert_eq!(speech["ok"], true);
    server.join().unwrap();
    let offline = Arc::new(Automation::new(root.path(), None).unwrap());
    fixture(
        &root.path().join("media/test.mp4"),
        "color=c=blue:s=160x120:d=2",
    );
    let args =
        json!({"job_id":"reuse","script":script,"narration_job_id":"first","media":["test.mp4"]});
    let report = submit(&offline, "compose_video", args).await.unwrap();
    assert_eq!(report["status"], "completed", "{report}");
    assert_eq!(report["timing"], "sentence");
    let srt = fs::read_to_string(report["subtitles"].as_str().unwrap()).unwrap();
    assert!(srt.contains("00:00:00,730 --> 00:00:01,050"));
    let changed=submit(&offline,"compose_video",json!({"job_id":"changed","script":"已修改。","narration_job_id":"first","media":["test.mp4"]})).await.unwrap();
    assert_eq!(changed["ok"], false);
}

#[tokio::test]
async fn candidate_directories_are_scoped_and_exclusive() {
    let root = tempdir().unwrap();
    let api = Arc::new(Automation::new(root.path(), None).unwrap());
    let dir = root.path().join("media/items");
    fs::create_dir_all(dir.join("nested")).unwrap();
    fs::write(dir.join("voice.mp3"), b"").unwrap();
    fs::write(dir.join("nested/skip.jpg"), b"").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(dir.join("nested/skip.jpg"), dir.join("link.jpg")).unwrap();
    for (id, input, message) in [
        ("outside", json!({"media_dir":"../voices"}), "相对路径"),
        ("empty", json!({"media_dir":"items"}), "没有可用"),
        (
            "both",
            json!({"media_dir":"items","media":["x.png"]}),
            "二选一",
        ),
        ("none", json!({}), "二选一"),
        (
            "preview",
            json!({"media_dir":"items","voice":"v"}),
            "只接受",
        ),
    ] {
        let mut args = input;
        args["job_id"] = json!(id);
        args["script"] = json!("镜头。");
        let report = submit(&api, "match_media", args).await.unwrap();
        assert_eq!(report["ok"], false);
        assert!(
            report["errors"][0].as_str().unwrap().contains(message),
            "{report}"
        );
    }
    for i in 0..33 {
        fs::write(dir.join(format!("{i}.JPG")), b"").unwrap();
    }
    let report = submit(
        &api,
        "match_media",
        json!({"job_id":"full","script":"照片。","media_dir":"items"}),
    )
    .await
    .unwrap();
    assert!(report["errors"][0].as_str().unwrap().contains("超过 32"));
}

#[tokio::test]
async fn semantic_mode_requires_model_before_speech() {
    if !has_media_tools() {
        return;
    }
    let root = tempdir().unwrap();
    let api = Arc::new(Automation::new(root.path(), None).unwrap());
    fixture(&root.path().join("media/a.mp4"), "color=red:s=160x120:d=1");
    for (tool, id) in [("compose_video", "strict"), ("match_media", "preview")] {
        let mut args = json!({"job_id":id,"script":"窗外。","media":["a.mp4"]});
        if tool == "compose_video" {
            args["match_mode"] = json!("semantic");
        }
        let report = submit(&api, tool, args).await.unwrap();
        assert_eq!(report["status"], "failed");
        assert!(
            report["errors"][0]
                .as_str()
                .unwrap()
                .contains("install-vision.py"),
            "{report}"
        );
        assert!(!root
            .path()
            .join("jobs")
            .join(id)
            .join("narration.wav")
            .exists());
    }
}

#[test]
fn finished_job_unlocks_even_while_a_child_holds_a_duplicate() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("job.lock");
    let lock = File::create(&path).unwrap();
    FileExt::try_lock(&lock).unwrap();
    let duplicate = lock.try_clone().unwrap();
    let reader = File::options().read(true).write(true).open(&path).unwrap();
    let job = Job {
        dir: dir.path().to_owned(),
        lock: Some(lock),
        id: "test".into(),
        tool: "match_media".into(),
    };
    assert!(matches!(
        FileExt::try_lock(&reader),
        Err(TryLockError::WouldBlock)
    ));
    drop(job);
    FileExt::try_lock(&reader).unwrap();
    drop(duplicate);
}

#[tokio::test]
async fn library_requests_reject_conflicts_and_outside_paths() {
    let root = tempdir().unwrap();
    let api = Arc::new(Automation::new(root.path(), None).unwrap());
    for (i, (tool, mut args, expected)) in [
        (
            "index_media",
            json!({"library_id":"auto-forbidden","media_dirs":["demo"]}),
            "auto-",
        ),
        (
            "index_media",
            json!({"library_id":"../bad","media_dirs":["demo"]}),
            "library_id",
        ),
        (
            "index_media",
            json!({"library_id":"demo","media_dirs":[]}),
            "media_dirs",
        ),
        (
            "index_media",
            json!({"library_id":"demo","media_dirs":["../voices"]}),
            "相对路径",
        ),
        (
            "produce_video",
            json!({"script":"片头","library_id":"demo","media_dir":"demo"}),
            "library_id",
        ),
        (
            "produce_video",
            json!({"script":"片头","media":["a.png"]}),
            "library_id",
        ),
        (
            "match_media",
            json!({"script":"片头","media_dir":"demo","min_score":0.1}),
            "min_score",
        ),
        (
            "compose_video",
            json!({"script":"片头","library_id":"demo","min_score":1.1}),
            "min_score",
        ),
        (
            "compose_video",
            json!({"script":"片头","library_id":"demo","match_mode":"ordered"}),
            "顺序模式",
        ),
    ]
    .into_iter()
    .enumerate()
    {
        args["job_id"] = json!(format!("invalid-{i}"));
        let result = submit(&api, tool, args).await.unwrap();
        assert_eq!(result["status"], "failed", "{result}");
        assert!(
            result["errors"][0].as_str().unwrap().contains(expected),
            "{result}"
        );
    }
}

#[tokio::test]
async fn running_snapshot_without_active_lock_means_interrupted() {
    let root = tempdir().unwrap();
    let api = Arc::new(Automation::new(root.path(), None).unwrap());
    let dir = root.path().join("jobs/lost");
    fs::create_dir(&dir).unwrap();
    fs::write(
        dir.join("status.json"),
        br#"{"status":"running","progress":{"stage":"indexing"}}"#,
    )
    .unwrap();
    fs::write(dir.join("request.sha256"), [0; 32]).unwrap();
    let status = submit(&api, "job_status", json!({"job_id":"lost"}))
        .await
        .unwrap();
    assert_eq!(status["status"], "interrupted");
}
