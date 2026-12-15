//! Tauri 2 shell for agent-cut.
//!
//! 工程读写和素材选择由 project 模块处理，渲染和编辑命令如下。
//! - `get_timeline`: parse a timeline JSON string and return it normalised.
//! - `validate_timeline`: check a timeline and return errors, if any.
//! - `init_timeline_history`: load a timeline into the editing
//!   history (core `History`), discarding previous undo/redo.
//! - `apply_timeline_command`: apply one core `Command` JSON
//!   through the history — one real change is one undo step;
//!   a rejected command or a no-op leaves the timeline and
//!   the stack untouched.
//! - `timeline_undo` / `timeline_redo`: step the history back
//!   / forward, returning the current timeline plus undo/redo
//!   availability. (P1-1 step 3: the frontend's mutations move
//!   to these commands, one group at a time; the JS snapshot
//!   stack stays until the last group moves.)
//! - `plan_render`: return the ffmpeg argv that *would* render it.
//! - `render_timeline`: run the render and verify the output with
//!   ffprobe, but only when `confirm` is `true`.
//! - `add_media_root`: index one user-chosen folder into the
//!   local media library (recursive, media files only).
//! - `add_media_file`: index one user-chosen file into the
//!   local media library (e.g. a mobile import just copied to
//!   `imports/`). Rejects non-media types instead of silently
//!   skipping them; re-adding returns the existing item.
//! - `search_media`: search the local media index by file name.
//! - `resolve_bundled_music`: resolve one of the four bundled
//!   royalty-free tracks (see `assets/music/SOURCES.md`) to an
//!   absolute filesystem path for ffmpeg. Only allowlisted file
//!   names resolve; arbitrary paths are rejected.
//! - `pick_mobile_media`: open the OS picker on Android / iOS and
//!   return only the files the user selected (MediaStore /
//!   PhotoKit backed). Desktop builds return an error; see
//!   `mobile_media.rs` and docs/MOBILE.md.
//! - `copy_mobile_media_to_local`: copy one picked URI (Android
//!   `content://`, iOS `file://`, or a plain path) into the app's
//!   private `imports` directory so ffmpeg can read it.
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
use agent_cut_core::{Command, History};
use serde::Serialize;
use std::sync::Mutex;
use tauri::Manager;

mod audio;
mod mobile_media;
mod project;
mod recovery;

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
            total_duration_secs: Some(t.total_duration().to_seconds()),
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

/// What the frontend needs after every history step: the
/// current timeline plus undo/redo availability, so the
/// buttons can enable/disable without a second round trip.
/// `description` is the one-line Chinese summary of the last
/// applied command, if this step applied one.
#[derive(Debug, Clone, Serialize)]
pub struct HistoryState {
    pub timeline: Timeline,
    pub description: Option<String>,
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_depth: usize,
    pub redo_depth: usize,
}

fn history_state(history: &History, description: Option<String>) -> HistoryState {
    HistoryState {
        timeline: history.current().clone(),
        description,
        can_undo: history.can_undo(),
        can_redo: history.can_redo(),
        undo_depth: history.undo_depth(),
        redo_depth: history.redo_depth(),
    }
}

fn require_history(history: &mut Option<History>) -> Result<&mut History, String> {
    history
        .as_mut()
        .ok_or_else(|| "尚未加载时间线，请先调用 init_timeline_history".to_string())
}

/// Load a timeline into the editing history, discarding any
/// previous history. Plain function so tests can call it
/// without a Tauri `State` handle; the command below only
/// adds the lock.
fn init_timeline_history_impl(
    history: &mut Option<History>,
    json: &str,
) -> Result<HistoryState, String> {
    let timeline = project::parse_draft(json)?;
    timeline.validate_draft().map_err(|e| e.to_string())?;
    let fresh = History::new(timeline);
    let state = history_state(&fresh, None);
    *history = Some(fresh);
    Ok(state)
}

/// Apply one core command through the history (P1-1 step 3):
/// one real change is one undo step; a rejected command or a
/// no-op leaves the timeline and the stack untouched. Plain
/// function; the command below only adds the lock.
fn apply_timeline_command_impl(
    history: &mut Option<History>,
    command_json: &str,
) -> Result<HistoryState, String> {
    let history = require_history(history)?;
    let command = Command::from_json(command_json).map_err(|e| e.to_string())?;
    let commit = history.apply_draft(command).map_err(|e| e.to_string())?;
    Ok(history_state(history, commit.map(|c| c.description)))
}

fn timeline_undo_impl(history: &mut Option<History>) -> Result<HistoryState, String> {
    let history = require_history(history)?;
    if !history.undo() {
        return Err("没有可撤销的操作".to_string());
    }
    Ok(history_state(history, None))
}

fn timeline_redo_impl(history: &mut Option<History>) -> Result<HistoryState, String> {
    let history = require_history(history)?;
    if !history.redo() {
        return Err("没有可重做的操作".to_string());
    }
    Ok(history_state(history, None))
}

#[tauri::command]
fn init_timeline_history(
    json: String,
    history: tauri::State<'_, Mutex<Option<History>>>,
) -> Result<HistoryState, String> {
    let mut history = history.lock().map_err(|e| format!("历史记录锁失败: {e}"))?;
    init_timeline_history_impl(&mut history, &json)
}

#[tauri::command]
fn apply_timeline_command(
    command: String,
    history: tauri::State<'_, Mutex<Option<History>>>,
) -> Result<HistoryState, String> {
    let mut history = history.lock().map_err(|e| format!("历史记录锁失败: {e}"))?;
    apply_timeline_command_impl(&mut history, &command)
}

#[tauri::command]
fn timeline_undo(
    history: tauri::State<'_, Mutex<Option<History>>>,
) -> Result<HistoryState, String> {
    let mut history = history.lock().map_err(|e| format!("历史记录锁失败: {e}"))?;
    timeline_undo_impl(&mut history)
}

#[tauri::command]
fn timeline_redo(
    history: tauri::State<'_, Mutex<Option<History>>>,
) -> Result<HistoryState, String> {
    let mut history = history.lock().map_err(|e| format!("历史记录锁失败: {e}"))?;
    timeline_redo_impl(&mut history)
}

#[tauri::command]
fn plan_render(json: String, output: String) -> Result<Vec<String>, String> {
    let timeline = Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())?;
    project::check_render_paths(&timeline, std::path::Path::new(&output))?;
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
async fn render_timeline(
    json: String,
    output: String,
    confirm: Option<bool>,
) -> Result<RenderResult, String> {
    tauri::async_runtime::spawn_blocking(move || render_timeline_impl(json, output, confirm))
        .await
        .map_err(|e| e.to_string())?
}

fn render_timeline_impl(
    json: String,
    output: String,
    confirm: Option<bool>,
) -> Result<RenderResult, String> {
    let timeline = Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())?;
    let output_path = std::path::Path::new(&output);
    project::check_render_paths(&timeline, output_path)?;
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

/// Index one user-chosen file. Plain function so tests can
/// call it without a Tauri `State` handle; the command below
/// only adds the lock. Returns the indexed item; re-adding an
/// already indexed file returns the existing item unchanged.
fn add_media_file_impl(library: &mut MediaLibrary, path: &str) -> Result<MediaItem, String> {
    let (item, _added) = library.add_file(std::path::PathBuf::from(path))?;
    Ok(item)
}

#[tauri::command]
async fn add_media_root(path: String, app: tauri::AppHandle) -> Result<IndexReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<MediaLibrary>>();
        let mut library = state.lock().map_err(|e| format!("媒体库锁失败: {e}"))?;
        let report = add_media_root_impl(&mut library, &path)?;
        for item in library.search("") {
            if item.path.starts_with(&path) {
                project::allow_media(&app, &item.path)?;
            }
        }
        Ok(report)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn add_media_file(
    app: tauri::AppHandle,
    path: String,
    library: tauri::State<'_, Mutex<MediaLibrary>>,
) -> Result<MediaItem, String> {
    let mut library = library.lock().map_err(|e| format!("媒体库锁失败: {e}"))?;
    let item = add_media_file_impl(&mut library, &path)?;
    project::allow_media(&app, &item.path)?;
    Ok(item)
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

/// File names of the royalty-free tracks bundled with the app
/// (see `assets/music/SOURCES.md`). Only these may be resolved:
/// the frontend must never turn an arbitrary user string into a
/// filesystem path, and `..` never matches the allowlist.
pub const BUNDLED_MUSIC_FILES: [&str; 8] = [
    "monkeys-spinning-monkeys.mp3",
    "industrial-revolution.mp3",
    "handel-harmonious-blacksmith.mp3",
    "carmen-prelude.mp3",
    "sneaky-snitch.mp3",
    "fur-elise.mp3",
    "carefree.mp3",
    "vivaldi-spring-allegro.mp3",
];

/// Resolve one bundled track to an absolute filesystem path.
/// Pure function (no Tauri handle) so tests can pass fake dirs.
///
/// Candidate locations, in order:
/// 1. `<resource_dir>/music/<file>` — installed app, files bundled
///    via `bundle.resources` map notation (`music/<file>`).
/// 2. `<resource_dir>/<file>` — flattened resource layout.
/// 3. `<exe_dir>/../../assets/music/<file>` — dev checkout
///    (`target/debug/agent-cut` → repo root `assets/music/`).
/// 4. `<cwd>/assets/music/<file>`, `<cwd>/../../assets/music/<file>`
///    and `<cwd>/../../../assets/music/<file>` — launched from the
///    repo root, from `apps/agent-cut`, or from `src-tauri`.
fn resolve_bundled_music_path(
    file: &str,
    resource_dir: &std::path::Path,
    exe_dir: &std::path::Path,
    cwd: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    if !BUNDLED_MUSIC_FILES.contains(&file) {
        return Err(format!("不是已入库的音乐曲目: {file}"));
    }
    let candidates = [
        resource_dir.join("music").join(file),
        resource_dir.join(file),
        exe_dir.join("../../assets/music").join(file),
        cwd.join("assets/music").join(file),
        cwd.join("../../assets/music").join(file),
        cwd.join("../../../assets/music").join(file),
    ];
    for cand in candidates {
        if cand.is_file() {
            return std::fs::canonicalize(cand).map_err(|e| format!("解析音乐路径失败: {e}"));
        }
    }
    Err(format!("已入库的曲目在应用资源中未找到: {file}"))
}

/// Resolve a bundled music track to an absolute path for ffmpeg.
/// The frontend passes only the file name from the picker; the
/// backend allowlists it and finds the real file. Returns an error
/// (and no path) for unknown names or when the bundled file is
/// missing from the install, so the UI can say so honestly.
#[tauri::command]
fn resolve_bundled_music(file: String, app: tauri::AppHandle) -> Result<String, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let exe_dir = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .map(std::path::Path::to_path_buf)
        .unwrap_or_default();
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let path = resolve_bundled_music_path(&file, &resource_dir, &exe_dir, &cwd)?;
    project::allow_media(&app, &path)?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(project::ProjectPath::default())
        .manage(recovery::Recovery::default())
        .manage(project::ClosePrompt::default())
        .on_window_event(project::guard_close)
        .manage(Mutex::new(MediaLibrary::new()))
        .manage(Mutex::new(Option::<History>::None))
        .invoke_handler(tauri::generate_handler![
            recovery::read_recovery,
            recovery::write_recovery,
            recovery::restore_media,
            audio::waveform_peaks,
            audio::preview_audio,
            project::accept_project,
            project::open_project,
            project::save_project,
            project::choose_output,
            project::choose_media_root,
            project::probe_media,
            project::preview_segment,
            project::sample_media,
            get_timeline,
            validate_timeline,
            init_timeline_history,
            apply_timeline_command,
            timeline_undo,
            timeline_redo,
            plan_render,
            render_timeline,
            add_media_root,
            add_media_file,
            search_media,
            resolve_bundled_music,
            pick_mobile_media,
            copy_mobile_media_to_local
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Open the OS media picker on mobile and return only the files
/// the user selected. Desktop builds return an error (see
/// `mobile_media.rs`): the desktop flow is `add_media_root`.
#[tauri::command]
fn pick_mobile_media(app: tauri::AppHandle) -> Result<Vec<mobile_media::PickedMedia>, String> {
    mobile_media::pick_mobile_media(&app)
}

/// Copy one mobile-picked URI into the app's private `imports`
/// directory so ffmpeg can read it (see `mobile_media.rs`).
#[tauri::command]
fn copy_mobile_media_to_local(
    app: tauri::AppHandle,
    uri: String,
) -> Result<mobile_media::LocalCopy, String> {
    mobile_media::copy_mobile_media_to_local(&app, &uri)
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_cut_core::tick::Tick;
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
        assert!(plan_render(VALID_JSON.to_string(), "out.json".to_string()).is_err());
        assert!(plan_render(
            VALID_JSON.replace("a.webp", "https://media.invalid/a.webp"),
            "out.mp4".into()
        )
        .is_err());
        assert!(plan_render(
            VALID_JSON.to_string(),
            "https://media.invalid/out.mp4".into()
        )
        .is_err());
    }

    const HISTORY_JSON: &str = r#"{"title": "test", "aspect": "9:16", "fps": 30, "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}], "transitions": [{"type": "cross-fade", "duration": 0.5}], "bgm": null, "subtitles": [{"start": 0, "end": 3, "text": "雪夜青溪"}]}"#;

    #[test]
    fn history_commands_need_init_first() {
        let mut history: Option<History> = None;
        for result in [
            apply_timeline_command_impl(
                &mut history,
                r#"{"op": "add_clip", "src": "c.webp", "duration": 2}"#,
            ),
            timeline_undo_impl(&mut history),
            timeline_redo_impl(&mut history),
        ] {
            let err = result.unwrap_err();
            assert!(err.contains("尚未加载时间线"), "error was: {err}");
        }
    }

    #[test]
    fn history_init_rejects_invalid_json_and_resets() {
        let mut history: Option<History> = None;
        let bad_fps = INVALID_JSON.replace("\"fps\": 30", "\"fps\": 0");
        assert!(init_timeline_history_impl(&mut history, &bad_fps).is_err());
        assert!(history.is_none());

        let state = init_timeline_history_impl(&mut history, HISTORY_JSON).unwrap();
        assert_eq!(state.timeline.clips.len(), 2);
        assert!(!state.can_undo);
        assert_eq!(state.undo_depth, 0);
        // One commit, then re-init discards the stack.
        apply_timeline_command_impl(
            &mut history,
            r#"{"op": "add_clip", "src": "c.webp", "duration": 2}"#,
        )
        .unwrap();
        let state = init_timeline_history_impl(&mut history, HISTORY_JSON).unwrap();
        assert_eq!(state.timeline.clips.len(), 2);
        assert!(!state.can_undo);
        assert_eq!(state.undo_depth, 0);
        assert_eq!(state.redo_depth, 0);
    }

    #[test]
    fn draft_can_remove_last_clip_without_losing_subtitles_or_export_checks() {
        let mut history = None;
        let draft = init_timeline_history_impl(&mut history, INVALID_JSON).unwrap();
        assert!(draft.timeline.clips.is_empty());
        assert!(draft.timeline.validate().is_err());
        init_timeline_history_impl(&mut history, HISTORY_JSON).unwrap();
        let remove = r#"{"op":"remove_clip","index":0}"#;
        apply_timeline_command_impl(&mut history, remove).unwrap();
        let empty = apply_timeline_command_impl(&mut history, remove).unwrap();
        assert!(empty.timeline.clips.is_empty());
        assert_eq!(empty.timeline.subtitles.len(), 1);
        assert!(!validation_of(&empty.timeline).ok);
        assert_eq!(
            timeline_undo_impl(&mut history)
                .unwrap()
                .timeline
                .clips
                .len(),
            1
        );
        timeline_redo_impl(&mut history).unwrap();
        let short = apply_timeline_command_impl(
            &mut history,
            r#"{"op":"add_clip","src":"c.webp","duration":2}"#,
        )
        .unwrap();
        assert!(short.timeline.validate().is_err());
        let fixed = apply_timeline_command_impl(
            &mut history,
            r#"{"op":"set_clip_duration","index":0,"duration":3}"#,
        )
        .unwrap();
        assert!(fixed.timeline.validate().is_ok());
    }

    #[test]
    fn history_apply_undo_redo_round_trip() {
        let mut history: Option<History> = None;
        let state = init_timeline_history_impl(&mut history, HISTORY_JSON).unwrap();
        assert_eq!(state.redo_depth, 0);

        // Real change: one undo step, Chinese description.
        let state = apply_timeline_command_impl(
            &mut history,
            r#"{"op": "add_clip", "src": "c.webp", "duration": 2}"#,
        )
        .unwrap();
        assert_eq!(state.timeline.clips.len(), 3);
        assert!(state.description.as_deref().unwrap().contains("c.webp"));
        assert!(state.can_undo);
        assert_eq!(state.undo_depth, 1);

        // No-op: same transition type — no commit, no new step.
        let state = apply_timeline_command_impl(
            &mut history,
            r#"{"op": "set_transition_type", "index": 0, "type": "cross-fade"}"#,
        )
        .unwrap();
        assert!(state.description.is_none());
        assert_eq!(state.undo_depth, 1);

        // Rejected: out-of-range index — error, timeline and stack untouched.
        let err = apply_timeline_command_impl(&mut history, r#"{"op": "remove_clip", "index": 9}"#)
            .unwrap_err();
        assert!(err.contains("remove_clip"), "error was: {err}");
        let state = apply_timeline_command_impl(
            &mut history,
            r#"{"op": "set_clip_duration", "index": 0, "duration": 4}"#,
        )
        .unwrap();
        assert_eq!(state.undo_depth, 2);

        // Undo twice, redo twice; empty undo/redo are errors,
        // not silent no-ops.
        let state = timeline_undo_impl(&mut history).unwrap();
        assert_eq!(state.timeline.clips[0].duration, Tick::from_seconds(3.0));
        assert!(state.can_redo);
        let state = timeline_undo_impl(&mut history).unwrap();
        assert_eq!(state.timeline.clips.len(), 2);
        assert!(!state.can_undo);
        assert!(timeline_undo_impl(&mut history)
            .unwrap_err()
            .contains("没有可撤销"));
        let state = timeline_redo_impl(&mut history).unwrap();
        assert_eq!(state.timeline.clips.len(), 3);
        let state = timeline_redo_impl(&mut history).unwrap();
        assert_eq!(state.timeline.clips[0].duration, Tick::from_seconds(4.0));
        assert!(!state.can_redo);
        assert!(timeline_redo_impl(&mut history)
            .unwrap_err()
            .contains("没有可重做"));
    }

    #[test]
    fn history_batch_apply_is_atomic() {
        let mut history: Option<History> = None;
        init_timeline_history_impl(&mut history, HISTORY_JSON).unwrap();
        let err = apply_timeline_command_impl(
            &mut history,
            r#"{"op": "batch", "commands": [{"op": "add_clip", "src": "c.webp", "duration": 2}, {"op": "remove_clip", "index": 99}]}"#,
        )
        .unwrap_err();
        assert!(!err.is_empty());
        // Nothing applied, no undo step: the next real change is
        // still depth 1 on a 2-clip timeline.
        let state = apply_timeline_command_impl(
            &mut history,
            r#"{"op": "set_clip_duration", "index": 0, "duration": 4}"#,
        )
        .unwrap();
        assert_eq!(state.timeline.clips.len(), 2);
        assert_eq!(state.undo_depth, 1);
    }

    #[test]
    fn render_command_refuses_without_confirm() {
        let dir = test_dir("no-confirm");
        let out = dir.join("out.mp4");
        // confirm omitted (None) and explicit false both refuse,
        // with no side effect at all.
        for confirm in [None, Some(false)] {
            let err = render_timeline_impl(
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
        let err = render_timeline_impl(INVALID_JSON.to_string(), "out.mp4".to_string(), Some(true))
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
        let result =
            render_timeline_impl(json, out.to_string_lossy().into_owned(), Some(true)).unwrap();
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

    #[test]
    fn media_file_indexes_one_file_and_dedups() {
        let root = media_tree("one-file");
        let file = root.join("a.mp4");
        std::fs::write(&file, b"12345").unwrap();
        let mut lib = MediaLibrary::new();
        let item = add_media_file_impl(&mut lib, &file.to_string_lossy()).unwrap();
        assert_eq!(item.kind, MediaKind::Video);
        assert_eq!(item.size_bytes, Some(5));
        assert_eq!(lib.items.len(), 1);
        // Re-adding returns the same item, no duplicate.
        let again = add_media_file_impl(&mut lib, &file.to_string_lossy()).unwrap();
        assert_eq!(again.path, item.path);
        assert_eq!(lib.items.len(), 1);
        // And it is searchable right away.
        assert_eq!(search_media_impl(&lib, "a.mp4", None).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn media_file_rejects_missing_and_non_media() {
        let mut lib = MediaLibrary::new();
        assert!(add_media_file_impl(&mut lib, "/does/not/exist/agent-cut-test.mp4").is_err());
        let root = media_tree("one-file-bad");
        let txt = root.join("d.txt");
        assert!(add_media_file_impl(&mut lib, &txt.to_string_lossy()).is_err());
        assert_eq!(lib.items.len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bundled_music_rejects_unknown_file_and_traversal() {
        let empty = test_dir("music-empty");
        for bad in [
            "evil.mp3",
            "../secret.mp3",
            "music/monkeys-spinning-monkeys.mp3",
            "",
        ] {
            let err = resolve_bundled_music_path(bad, &empty, &empty, &empty).unwrap_err();
            assert!(!err.is_empty(), "file {bad} should be rejected");
        }
        let _ = std::fs::remove_dir_all(&empty);
    }

    #[test]
    fn bundled_music_resolves_from_resource_dir_and_errors_when_missing() {
        // Hermetic dirs: nothing under them exists, so the "missing"
        // case really is missing even though the repo checkout has
        // the files under assets/music/.
        let res = test_dir("music-res");
        let other = test_dir("music-other");
        let err = resolve_bundled_music_path("monkeys-spinning-monkeys.mp3", &res, &other, &other)
            .unwrap_err();
        assert!(err.contains("未找到"), "error was: {err}");

        std::fs::create_dir_all(res.join("music")).unwrap();
        let track = res.join("music").join("monkeys-spinning-monkeys.mp3");
        std::fs::write(&track, b"fake mp3").unwrap();
        let found =
            resolve_bundled_music_path("monkeys-spinning-monkeys.mp3", &res, &other, &other)
                .unwrap();
        assert_eq!(found, std::fs::canonicalize(&track).unwrap());
        let _ = std::fs::remove_dir_all(&res);
        let _ = std::fs::remove_dir_all(&other);
    }
}
