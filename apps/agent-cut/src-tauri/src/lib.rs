//! Tauri 2 shell for agent-cut.
//!
//! Six commands:
//! - `get_timeline`: parse a timeline JSON string and return it normalised.
//! - `validate_timeline`: check a timeline and return errors, if any.
//! - `plan_render`: return the ffmpeg argv that *would* render it.
//! - `render_timeline`: run the render and verify the output with
//!   ffprobe, but only when `confirm` is `true`.
//! - `add_media_root`: index one user-chosen folder into the
//!   local media library (recursive, media files only).
//! - `search_media`: search the local media index by file name.
//!
//! Nothing here touches the network, uploads, or publishes.
//! Rendering only happens after the user approves the shot list:
//! the frontend shows the plan first and calls `render_timeline`
//! with `confirm = true` only after the user clicks the explicit
//! confirm button. `confirm` missing or `false` returns an error
//! and runs nothing. Media indexing only scans folders the user
//! added explicitly; the default library is empty.

use agent_cut_core::media::{IndexReport, MediaItem, MediaKind, MediaLibrary};
use agent_cut_core::render::plan_ffmpeg;
use agent_cut_core::render_exec::{render, RenderResult};
use agent_cut_core::timeline::{Timeline, TimelineError};
use serde::Serialize;
use std::sync::Mutex;

#[derive(Debug, Serialize)]
pub struct ValidationResult {
    pub ok: bool,
    pub errors: Vec<String>,
    pub total_duration_secs: Option<f64>,
    pub shot_list: Vec<String>,
}

fn validation_of(t: &Timeline) -> ValidationResult {
    match t.validate() {
        Ok(()) => ValidationResult {
            ok: true,
            errors: vec![],
            total_duration_secs: Some(t.total_duration()),
            shot_list: t.shot_list(),
        },
        Err(e) => ValidationResult {
            ok: false,
            errors: vec![e.to_string()],
            total_duration_secs: None,
            shot_list: vec![],
        },
    }
}

#[tauri::command]
fn get_timeline(json: String) -> Result<Timeline, String> {
    Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())
}

#[tauri::command]
fn validate_timeline(json: String) -> ValidationResult {
    match Timeline::from_json(&json) {
        Ok(t) => validation_of(&t),
        Err(e) => ValidationResult {
            ok: false,
            errors: vec![e.to_string()],
            total_duration_secs: None,
            shot_list: vec![],
        },
    }
}

#[tauri::command]
fn plan_render(json: String, output: String) -> Result<Vec<String>, String> {
    let timeline = Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())?;
    plan_ffmpeg(&timeline, &output).map_err(|e: TimelineError| e.to_string())
}

/// Execute a render, confirm-gated.
///
/// `confirm` defaults to `false` when omitted: the command
/// returns an error and runs nothing. The frontend only passes
/// `true` after the user has seen the shot list, the ffmpeg
/// argv preview and the output path, and clicked the explicit
/// confirm button. On success the structured ffprobe result is
/// returned; an ffmpeg failure is still `Ok` with
/// `success: false` so the caller sees the exit code and error.
#[tauri::command]
fn render_timeline(
    json: String,
    output: String,
    confirm: Option<bool>,
) -> Result<RenderResult, String> {
    let timeline = Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())?;
    let output_path = std::path::Path::new(&output);
    render(&timeline, output_path, confirm.unwrap_or(false)).map_err(|e| e.to_string())
}

/// Index one user-chosen folder. Plain function so tests can
/// call it without a Tauri `State` handle; the command below
/// only adds the lock.
fn add_media_root_impl(library: &mut MediaLibrary, path: &str) -> Result<IndexReport, String> {
    let root = std::path::Path::new(path);
    if !root.is_dir() {
        return Err(format!("不是已存在的文件夹，无法索引: {path}"));
    }
    Ok(library.add_root_and_index(root.to_path_buf()))
}

/// Search the local index. Plain function; the command below
/// only adds the lock. `kind` is `"video"` / `"image"` /
/// `"audio"`, or `None` for no filter.
fn search_media_impl(
    library: &MediaLibrary,
    query: &str,
    kind: Option<&str>,
) -> Result<Vec<MediaItem>, String> {
    let kind_filter = match kind {
        None => None,
        Some(name) => Some(
            MediaKind::from_name(name)
                .ok_or_else(|| format!("未知的 kind: {name}，可用 video / image / audio"))?,
        ),
    };
    Ok(library
        .search(query)
        .into_iter()
        .filter(|item| kind_filter.is_none_or(|kind| item.kind == kind))
        .cloned()
        .collect())
}

#[tauri::command]
fn add_media_root(
    path: String,
    library: tauri::State<'_, Mutex<MediaLibrary>>,
) -> Result<IndexReport, String> {
    let mut library = library.lock().map_err(|e| format!("媒体库锁失败: {e}"))?;
    add_media_root_impl(&mut library, &path)
}

#[tauri::command]
fn search_media(
    query: String,
    kind: Option<String>,
    library: tauri::State<'_, Mutex<MediaLibrary>>,
) -> Result<Vec<MediaItem>, String> {
    let library = library.lock().map_err(|e| format!("媒体库锁失败: {e}"))?;
    search_media_impl(&library, &query, kind.as_deref())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(MediaLibrary::new()))
        .invoke_handler(tauri::generate_handler![
            get_timeline,
            validate_timeline,
            plan_render,
            render_timeline,
            add_media_root,
            search_media
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;

    const VALID_JSON: &str = r#"{"title": "test", "aspect": "9:16", "fps": 30, "clips": [{"src": "a.webp", "duration": 3}], "transitions": [], "bgm": null, "subtitles": []}"#;
    const INVALID_JSON: &str = r#"{"title": "test", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#;

    fn test_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("agent-cut-tauri-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create test temp dir");
        dir
    }

    fn tool_available(name: &str) -> bool {
        Command::new(name)
            .arg("-version")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[test]
    fn validate_and_plan_commands_round_trip() {
        let validation = validate_timeline(VALID_JSON.to_string());
        assert!(validation.ok);
        assert_eq!(validation.total_duration_secs, Some(3.0));
        assert_eq!(validation.shot_list.len(), 1);

        let bad = validate_timeline(INVALID_JSON.to_string());
        assert!(!bad.ok);
        assert!(!bad.errors.is_empty());

        let argv = plan_render(VALID_JSON.to_string(), "out.mp4".to_string()).unwrap();
        assert_eq!(argv.first().map(String::as_str), Some("ffmpeg"));
        assert!(argv.iter().any(|a| a == "out.mp4"));
        assert!(plan_render(INVALID_JSON.to_string(), "out.mp4".to_string()).is_err());
    }

    #[test]
    fn render_command_refuses_without_confirm() {
        let dir = test_dir("no-confirm");
        let out = dir.join("out.mp4");
        // confirm omitted (None) and explicit false both refuse,
        // with no side effect at all.
        for confirm in [None, Some(false)] {
            let err = render_timeline(
                VALID_JSON.to_string(),
                out.to_string_lossy().into_owned(),
                confirm,
            )
            .unwrap_err();
            assert!(err.contains("not confirmed"), "error was: {err}");
        }
        assert!(!out.exists());
        assert!(!dir.join("out.ass").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn render_command_rejects_invalid_timeline_with_confirm() {
        let err = render_timeline(INVALID_JSON.to_string(), "out.mp4".to_string(), Some(true))
            .unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn render_command_renders_minimal_timeline_with_confirm() {
        // Real end-to-end render through the Tauri command: one
        // 0.5 s colour clip. Skipped where ffmpeg is missing.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("minimal-render");
        let src = dir.join("red.png");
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
        if !matches!(made, Ok(o) if o.status.success()) || !src.exists() {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        let json = format!(
            r#"{{"title": "minimal", "aspect": "9:16", "fps": 30, "clips": [{{"src": "{}", "duration": 0.5}}], "transitions": [], "bgm": null, "subtitles": []}}"#,
            src.to_string_lossy()
        );
        let out = dir.join("mini.mp4");
        let result = render_timeline(json, out.to_string_lossy().into_owned(), Some(true)).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        assert!(!result.has_audio);
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 0.5).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn media_tree(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "agent-cut-tauri-media-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("sub")).unwrap();
        for rel in ["a.mp4", "sub/b.WEBP", "sub/c.mp3", "d.txt"] {
            std::fs::write(root.join(rel), b"").unwrap();
        }
        root
    }

    #[test]
    fn media_root_indexes_real_folder_and_search_finds_it() {
        let root = media_tree("index");
        let mut lib = MediaLibrary::new();
        // Empty index searches return nothing, not an error.
        assert_eq!(
            search_media_impl(&lib, "", None).unwrap().len(),
            0,
            "default library is empty"
        );
        let report = add_media_root_impl(&mut lib, &root.to_string_lossy()).unwrap();
        assert_eq!(report.indexed, 3);
        assert_eq!(report.total_items, 3);
        assert!(report.skipped_roots.is_empty());
        // Empty query returns all; search is case-insensitive.
        assert_eq!(search_media_impl(&lib, "", None).unwrap().len(), 3);
        assert_eq!(search_media_impl(&lib, "B", None).unwrap().len(), 1);
        assert_eq!(search_media_impl(&lib, "", Some("video")).unwrap().len(), 1);
        assert_eq!(search_media_impl(&lib, "", Some("image")).unwrap().len(), 1);
        assert_eq!(search_media_impl(&lib, "", Some("audio")).unwrap().len(), 1);
        // Re-adding the same folder adds nothing.
        let again = add_media_root_impl(&mut lib, &root.to_string_lossy()).unwrap();
        assert_eq!(again.indexed, 0);
        assert_eq!(again.total_items, 3);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn media_root_rejects_missing_path_and_unknown_kind() {
        let mut lib = MediaLibrary::new();
        assert!(add_media_root_impl(&mut lib, "/does/not/exist/agent-cut-test").is_err());
        assert_eq!(lib.roots.len(), 0);
        assert!(search_media_impl(&lib, "", Some("pdf")).is_err());
        assert!(search_media_impl(&lib, "", Some("Video")).is_err());
    }
}
