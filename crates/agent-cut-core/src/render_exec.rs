//! Render execution: run a planned ffmpeg command, then verify
//! the output with ffprobe.
//!
//! ## Placement: inside `agent-cut-core`, not a new crate
//!
//! A new crate would buy nothing here and cost a second package,
//! a second copy of the error types, and a new workspace boundary
//! for a ~250-line module that only needs what core already has:
//! [`Timeline::validate`](crate::timeline::Timeline::validate),
//! [`plan_ffmpeg`](crate::render::plan_ffmpeg) and
//! [`build_ass`](crate::render::build_ass). The execution layer is
//! pure `std::process` plus `serde_json` parsing, so it adds no
//! new dependency. Callers that already depend on core (the Tauri
//! app, the MCP server) get it for free, with no new version to
//! track. If execution ever grows a second backend (e.g. a
//! hardware encoder or a remote renderer), that is the point to
//! split it out; until then a module keeps the seam in one place.
//!
//! ## User control (the important part)
//!
//! Nothing in this module runs ffmpeg unless the caller passes
//! `confirm = true`. The default entry point is planning only:
//! [`plan_ffmpeg`](crate::render::plan_ffmpeg) builds the argv as
//! data and returns it without touching a file or a process.
//! 交互入口须先确认分镜和输出路径。平台任务由服务启动时的 `--automation`
//! 授权，仅能在独立任务目录中执行。
//!
//! With `confirm = false`,
//! [`render`] returns [`RenderError::NotConfirmed`] and performs
//! no side effect at all: no ffmpeg process, no output file, no
//! ASS file, not even a timeline validation error (the gate is
//! checked first, so a dry run can never accidentally execute).
//!
//! ## What runs, and what does not
//!
//! Only local `ffmpeg` / `ffprobe` binaries are invoked, via
//! [`std::process::Command`], with the exact argv from
//! [`plan_ffmpeg`](crate::render::plan_ffmpeg). No network, no
//! upload, no publishing. After ffmpeg exits, the output is
//! verified with `ffprobe -show_format -show_streams -of json`
//! and the result is returned as structured data
//! ([`RenderResult`]): success or not, duration, resolution,
//! whether an audio track exists, ffmpeg's exit code, and an
//! error message when something went wrong. A non-zero ffmpeg
//! exit is reported as `Ok(RenderResult { success: false, .. })`,
//! not as an `Err`, so the caller always gets the exit code and
//! the captured stderr; `Err` is reserved for failures before
//! execution (not confirmed, invalid timeline, cannot start the
//! process) and for I/O failures such as writing the ASS file.

use crate::render::{
    build_ass, is_image_src, needs_ass, plan_ffmpeg_with_options, RenderPlanOptions,
};
use crate::timeline::{Timeline, TimelineError, TrackKind};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use thiserror::Error;

/// Structured result of one render attempt.
///
/// `success` is true only when ffmpeg exited 0, the output file
/// exists, and ffprobe could read it. When `success` is false,
/// `error` explains why and `ffmpeg_exit_code` holds ffmpeg's
/// code when ffmpeg actually ran (`None` when it never started).
#[derive(Debug, Clone, Serialize)]
pub struct RenderResult {
    pub output: PathBuf,
    pub success: bool,
    pub duration_secs: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub has_audio: bool,
    pub ffmpeg_exit_code: Option<i32>,
    pub error: Option<String>,
}

/// Parsed ffprobe output for one media file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProbeResult {
    pub duration_secs: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub video_codec: Option<String>,
    pub has_audio: bool,
}

#[derive(Debug, Error)]
pub enum RenderError {
    /// The caller did not pass `confirm = true`. Nothing ran.
    #[error("render not confirmed: pass confirm=true only after the user approves the shot list and output path")]
    NotConfirmed,
    /// Timeline failed core validation; nothing was executed.
    #[error("invalid timeline: {0}")]
    InvalidTimeline(#[from] TimelineError),
    /// The ffmpeg/ffprobe process could not be started, or the
    /// ASS sidecar file could not be written.
    #[error("render I/O error: {0}")]
    Io(#[from] std::io::Error),
    /// ffprobe ran but its output could not be understood.
    #[error("ffprobe output could not be parsed: {0}")]
    ProbeParse(String),
    /// ffprobe exited non-zero or produced no usable output.
    #[error("ffprobe failed for {path}: {detail}")]
    ProbeFailed { path: PathBuf, detail: String },
}

/// Render `timeline` to `output`.
///
/// See the module docs: `confirm` must be `true` or this returns
/// [`RenderError::NotConfirmed`] with no side effect. With
/// confirmation, the timeline is validated with core validation,
/// the ffmpeg argv is planned, the ASS sidecar is written next
/// to the output when the plan needs it (subtitles or title
/// captions, see [`needs_ass`](crate::render::needs_ass)), ffmpeg is run
/// as a local subprocess, and the output is verified with
/// ffprobe. Uses `ffmpeg` / `ffprobe` from `PATH`.
pub fn render(
    timeline: &Timeline,
    output: &Path,
    confirm: bool,
) -> Result<RenderResult, RenderError> {
    render_with_tools(
        timeline,
        output,
        confirm,
        Path::new("ffmpeg"),
        Path::new("ffprobe"),
    )
}

/// Same as [`render`], but with explicit ffmpeg/ffprobe paths.
///
/// Tests use this to point at a failing binary (e.g. `/bin/false`)
/// or a missing one without touching the real tools.
pub fn render_with_tools(
    timeline: &Timeline,
    output: &Path,
    confirm: bool,
    ffmpeg: &Path,
    ffprobe: &Path,
) -> Result<RenderResult, RenderError> {
    // Gate first: no side effect of any kind without confirmation.
    if !confirm {
        return Err(RenderError::NotConfirmed);
    }
    timeline.validate()?;

    let output_parent = output
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(output_parent)?;
    ensure_output_is_not_source(timeline, output)?;

    // 独立临时目录让计划器在固定 render.mp4 / render.ass 间配对，避免路径替换误伤父目录。
    let (staging_dir, _staging_reservation) = reserve_staging_dir(output_parent)?;
    let staged_output = staging_dir.join("render.mp4");
    let planned_ass = staging_dir.join("render.ass");
    let plan_options = probe_audio_availability(timeline, ffprobe);
    let argv = plan_ffmpeg_with_options(timeline, &staged_output.to_string_lossy(), &plan_options)?;

    if needs_ass(timeline) {
        std::fs::write(&planned_ass, build_ass(timeline))?;
    }

    let program = argv.first().map(String::as_str).unwrap_or("ffmpeg");
    debug_assert_eq!(program, "ffmpeg");
    let out = Command::new(ffmpeg)
        .env_remove("DASHSCOPE_API_KEY")
        .args(["-hide_banner", "-loglevel", "error"])
        .args(&argv[1..])
        .output()?;
    let exit_code = out.status.code();
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Ok(failed_result(
            output,
            exit_code,
            format!(
                "FFmpeg 失败（{}）\n{}",
                exit_code.map_or_else(|| "进程中断".to_string(), |n| format!("退出码 {n}")),
                diagnostic_tail(&stderr, 2000)
            ),
        ));
    }
    if !staged_output.is_file() {
        return Ok(failed_result(
            output,
            exit_code,
            "ffmpeg 已退出，但没有生成临时成片".to_string(),
        ));
    }

    let probe = match probe_file(&staged_output, ffprobe) {
        Ok(probe) if probe.width.is_some() && probe.height.is_some() => probe,
        Ok(_) => {
            return Ok(failed_result(
                output,
                exit_code,
                "临时成片缺少可识别的视频流，未替换已有成片".to_string(),
            ));
        }
        Err(error) => {
            return Ok(failed_result(
                output,
                exit_code,
                format!("临时成片未通过 ffprobe 验证，未替换已有成片: {error}"),
            ));
        }
    };

    // ASS 和成片分属两个文件，先保存旧字幕，成片原子替换失败时恢复字幕。
    let mut published_ass: Option<(PathBuf, Option<PathBuf>)> = None;
    if needs_ass(timeline) {
        let final_ass = output.with_extension("ass");
        match publish_ass_file(&planned_ass, &final_ass) {
            Ok(backup) => published_ass = Some((final_ass, backup)),
            Err(error) => {
                return Err(RenderError::Io(std::io::Error::new(
                    error.kind(),
                    format!("无法发布字幕文件 {}: {error}", final_ass.display()),
                )));
            }
        }
    }

    if let Err(error) = std::fs::rename(&staged_output, output) {
        if let Some((ass_path, backup)) = published_ass.take() {
            rollback_published(&ass_path, backup.as_deref());
        }
        return Err(RenderError::Io(std::io::Error::new(
            error.kind(),
            format!("无法发布成片 {}，原成片保持不变: {error}", output.display()),
        )));
    }

    if let Some((_, Some(backup))) = published_ass {
        let _ = std::fs::remove_file(backup);
    }

    Ok(RenderResult {
        output: output.to_path_buf(),
        success: true,
        duration_secs: probe.duration_secs,
        width: probe.width,
        height: probe.height,
        has_audio: probe.has_audio,
        ffmpeg_exit_code: exit_code,
        error: None,
    })
}

fn failed_result(output: &Path, ffmpeg_exit_code: Option<i32>, error: String) -> RenderResult {
    RenderResult {
        output: output.to_path_buf(),
        success: false,
        duration_secs: None,
        width: None,
        height: None,
        has_audio: false,
        ffmpeg_exit_code,
        error: Some(error),
    }
}

/// 在目标目录内独占创建临时目录，确保最终 rename 与目标位于同一文件系统。
fn reserve_staging_dir(parent: &Path) -> std::io::Result<(PathBuf, StagingReservation)> {
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_TEMP_ID: AtomicU64 = AtomicU64::new(0);
    for _ in 0..100 {
        let id = NEXT_TEMP_ID.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".agent-cut-render-{}-{id}", std::process::id()));
        match std::fs::create_dir(&candidate) {
            Ok(()) => return Ok((candidate.clone(), StagingReservation(candidate))),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "无法分配唯一的临时渲染目录",
    ))
}

struct StagingReservation(PathBuf);

impl Drop for StagingReservation {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// 只替换字幕 sidecar。旧字幕先移动到临时备份，便于后续成片发布失败时恢复。
fn publish_ass_file(staged: &Path, destination: &Path) -> std::io::Result<Option<PathBuf>> {
    let destination_exists = match std::fs::symlink_metadata(destination) {
        Ok(metadata) if metadata.is_file() || metadata.file_type().is_symlink() => true,
        Ok(_) => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "字幕目标不是普通文件",
            ));
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    let backup = if destination_exists {
        let backup = unique_backup_path(destination)?;
        std::fs::rename(destination, &backup)?;
        Some(backup)
    } else {
        None
    };
    if let Err(error) = std::fs::rename(staged, destination) {
        if let Some(backup_path) = &backup {
            if let Err(restore_error) = std::fs::rename(backup_path, destination) {
                return Err(std::io::Error::new(
                    error.kind(),
                    format!(
                        "字幕发布失败 ({error})，恢复旧字幕也失败 ({restore_error})，旧字幕保留于 {}",
                        backup_path.display()
                    ),
                ));
            }
        }
        return Err(error);
    }
    Ok(backup)
}

fn unique_backup_path(destination: &Path) -> std::io::Result<PathBuf> {
    use std::fs::OpenOptions;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_BACKUP_ID: AtomicU64 = AtomicU64::new(0);
    let parent = destination
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let stem = destination
        .file_name()
        .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "路径缺少文件名"))?
        .to_string_lossy();
    for _ in 0..100 {
        let id = NEXT_BACKUP_ID.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(
            ".{stem}.agent-cut-backup-{}-{id}",
            std::process::id()
        ));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => {
                drop(file);
                std::fs::remove_file(&candidate)?;
                return Ok(candidate);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        "无法分配唯一的字幕备份路径",
    ))
}

fn rollback_published(destination: &Path, backup: Option<&Path>) {
    let _ = std::fs::remove_file(destination);
    if let Some(backup) = backup {
        let _ = std::fs::rename(backup, destination);
    }
}

/// 拒绝将成片写回任何源素材，避免用户选错路径导致素材不可恢复地丢失。
fn ensure_output_is_not_source(timeline: &Timeline, output: &Path) -> Result<(), RenderError> {
    let sidecar = output.with_extension("ass");
    let targets = [output, sidecar.as_path()];
    let mut sources: Vec<&str> = timeline
        .clips
        .iter()
        .map(|clip| clip.src.as_str())
        .collect();
    if let Some(bgm) = &timeline.bgm {
        sources.push(bgm.src.as_str());
    }
    for source in sources
        .into_iter()
        .filter(|source| !source.trim().is_empty())
    {
        let source_path = Path::new(source);
        let Ok(normalized_source) = normalized_path(source_path) else {
            continue;
        };
        if targets
            .iter()
            .filter_map(|target| normalized_path(target).ok())
            .any(|target| target == normalized_source)
        {
            return Err(RenderError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!(
                    "输出或字幕路径与源素材相同，已拒绝覆盖: {}",
                    source_path.display()
                ),
            )));
        }
    }
    Ok(())
}

fn normalized_path(path: &Path) -> std::io::Result<PathBuf> {
    if path.exists() {
        return std::fs::canonicalize(path);
    }
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let canonical_parent = std::fs::canonicalize(parent)?;
    let name = path.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "输出路径缺少文件名")
    })?;
    Ok(canonical_parent.join(name))
}

/// Probe distinct local video/audio clip inputs before planning so
/// video clips without an audio stream safely fall back to `anullsrc`
/// instead of referencing a missing `[{inp}:a]` stream.
///
/// Missing files or probe failures are ignored here so ffmpeg (or a
/// test stub binary) still reports the error cleanly.
fn probe_audio_availability(timeline: &Timeline, ffprobe: &Path) -> RenderPlanOptions {
    let mut options = RenderPlanOptions::default();
    for clip in &timeline.clips {
        if clip.src.trim().is_empty()
            || clip.muted
            || clip.effective_volume() <= 0.0
            || is_image_src(&clip.src)
        {
            continue;
        }
        let track = timeline.tracks.iter().find(|t| t.id == clip.track);
        if track.is_some_and(|t| t.muted || t.kind == TrackKind::Title) {
            continue;
        }
        if options.has_audio_by_src.contains_key(&clip.src) {
            continue;
        }
        let path = Path::new(&clip.src);
        if !path.is_file() {
            continue;
        }
        if let Ok(probe) = probe_file(path, ffprobe) {
            options
                .has_audio_by_src
                .insert(clip.src.clone(), probe.has_audio);
        }
    }
    options
}

/// Run ffprobe on `path` and parse the result.
///
/// Uses `ffprobe -v error -show_format -show_streams -of json`.
pub fn probe_file(path: &Path, ffprobe: &Path) -> Result<ProbeResult, RenderError> {
    let out = Command::new(ffprobe)
        .env_remove("DASHSCOPE_API_KEY")
        .args([
            "-v",
            "error",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
        ])
        .arg(path)
        .output()?;
    if !out.status.success() {
        return Err(RenderError::ProbeFailed {
            path: path.to_path_buf(),
            detail: diagnostic_tail(&String::from_utf8_lossy(&out.stderr), 500),
        });
    }
    let text = String::from_utf8_lossy(&out.stdout);
    parse_ffprobe_json(&text).map_err(RenderError::ProbeParse)
}

/// Parse the JSON produced by `ffprobe -of json`.
///
/// Kept separate from [`probe_file`] so tests can check the
/// parsing against a fixture without running ffprobe.
pub fn parse_ffprobe_json(text: &str) -> Result<ProbeResult, String> {
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("invalid ffprobe JSON: {e}"))?;
    let mut result = ProbeResult {
        duration_secs: None,
        width: None,
        height: None,
        video_codec: None,
        has_audio: false,
    };
    if let Some(format) = value.get("format") {
        if let Some(duration) = format.get("duration") {
            result.duration_secs = parse_number(duration);
        }
    }
    if let Some(streams) = value.get("streams").and_then(|s| s.as_array()) {
        for stream in streams {
            let codec_type = stream.get("codec_type").and_then(|v| v.as_str());
            match codec_type {
                Some("video") if result.width.is_none() => {
                    result.width = stream
                        .get("width")
                        .and_then(|v| v.as_u64())
                        .map(|v| v as u32);
                    result.height = stream
                        .get("height")
                        .and_then(|v| v.as_u64())
                        .map(|v| v as u32);
                    result.video_codec = stream
                        .get("codec_name")
                        .and_then(|v| v.as_str())
                        .map(str::to_string);
                }
                Some("audio") => {
                    result.has_audio = true;
                }
                _ => {}
            }
        }
    }
    Ok(result)
}

/// ffprobe JSON numbers may be JSON numbers or strings
/// (duration is a string in ffprobe's JSON output).
fn parse_number(value: &serde_json::Value) -> Option<f64> {
    match value {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.parse::<f64>().ok(),
        _ => None,
    }
}

fn diagnostic_tail(text: &str, max_chars: usize) -> String {
    // FFmpeg 通常先输出很长的编译参数，末尾才给出出错的素材路径和原因。
    let text = text.trim();
    match text.char_indices().rev().nth(max_chars) {
        Some((index, ch)) => format!("…{}", &text[index + ch.len_utf8()..]),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tick::Tick;
    use crate::timeline::{
        Aspect, Clip, Subtitle, Track, TrackKind, Transition, TransitionKind, DEFAULT_TRACK_ID,
        PROJECT_FORMAT_VERSION,
    };

    fn sample_timeline() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-0".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: Some("青溪雪夜".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-1".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-0".into(),
                right: "clip-1".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(3.0),
                text: "雪夜青溪".into(),
            }],
            extra: Default::default(),
        }
    }

    fn test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "agent-cut-render-exec-{name}-{}",
            std::process::id()
        ));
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
    fn confirm_false_runs_nothing() {
        let dir = test_dir("no-confirm");
        let out = dir.join("out.mp4");
        let err = render(&sample_timeline(), &out, false).unwrap_err();
        assert!(matches!(err, RenderError::NotConfirmed));
        // No side effect at all: no output, no ASS sidecar.
        assert!(!out.exists());
        assert!(!dir.join("out.ass").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn confirm_false_with_invalid_timeline_still_refuses_first() {
        // The confirm gate is checked before validation, so a dry
        // run can never execute even for a bad timeline.
        let mut bad = sample_timeline();
        bad.clips.clear();
        let err = render(&bad, Path::new("out.mp4"), false).unwrap_err();
        assert!(matches!(err, RenderError::NotConfirmed));
    }

    #[test]
    fn invalid_timeline_refused_with_confirm() {
        let dir = test_dir("invalid");
        let out = dir.join("out.mp4");
        let mut bad = sample_timeline();
        bad.clips[0].duration = Tick::ZERO;
        let err = render(&bad, &out, true).unwrap_err();
        assert!(matches!(err, RenderError::InvalidTimeline(_)));
        assert!(!out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_clips_refused_with_confirm() {
        let mut bad = sample_timeline();
        bad.clips.clear();
        let err = render(&bad, Path::new("out.mp4"), true).unwrap_err();
        assert!(matches!(
            err,
            RenderError::InvalidTimeline(TimelineError::EmptyClips)
        ));
    }

    #[test]
    fn probe_json_parses_video_without_audio() {
        let json = r#"{
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1080, "height": 1920}
            ],
            "format": {"duration": "10.500000", "size": "2605663"}
        }"#;
        let probe = parse_ffprobe_json(json).unwrap();
        assert_eq!(
            probe,
            ProbeResult {
                duration_secs: Some(10.5),
                width: Some(1080),
                height: Some(1920),
                video_codec: Some("h264".into()),
                has_audio: false,
            }
        );
    }

    #[test]
    fn probe_json_parses_audio_and_numeric_duration() {
        let json = r#"{
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080},
                {"codec_type": "audio", "codec_name": "aac"}
            ],
            "format": {"duration": 5.25}
        }"#;
        let probe = parse_ffprobe_json(json).unwrap();
        assert_eq!(probe.duration_secs, Some(5.25));
        assert_eq!(probe.width, Some(1920));
        assert!(probe.has_audio);
    }

    #[test]
    fn probe_json_rejects_garbage() {
        assert!(parse_ffprobe_json("not json").is_err());
        // Empty streams/format still parses: no video, no audio.
        let probe = parse_ffprobe_json(r#"{"streams": [], "format": {}}"#).unwrap();
        assert_eq!(probe.width, None);
        assert!(!probe.has_audio);
    }

    #[test]
    fn short_diagnostic_keeps_the_path_and_error() {
        let tail = "无法打开输入文件 /素材/雪夜.mp4";
        let log = format!("{}\n{tail}\n", "构建参数".repeat(1000));
        assert_eq!(
            diagnostic_tail(&log, tail.chars().count()),
            format!("…{tail}")
        );
        assert_eq!(diagnostic_tail(tail, 500), tail);
    }

    #[test]
    fn ffmpeg_failure_is_structured_not_panic() {
        // /bin/false exits 1 immediately: exercises the non-zero
        // exit path without a real render. Skip where it is absent.
        if !Path::new("/bin/false").exists() {
            return;
        }
        let dir = test_dir("ffmpeg-fails");
        let out = dir.join("out.mp4");
        let result = render_with_tools(
            &sample_timeline(),
            &out,
            true,
            Path::new("/bin/false"),
            Path::new("ffprobe"),
        )
        .unwrap();
        assert!(!result.success);
        assert_eq!(result.ffmpeg_exit_code, Some(1));
        assert!(result.error.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_ffmpeg_keeps_existing_output_and_ass_and_cleans_staging_dir() {
        if !Path::new("/bin/false").exists() {
            return;
        }
        let dir = test_dir("failure-preserves-output");
        let out = dir.join("out.mp4");
        let ass = dir.join("out.ass");
        std::fs::write(&out, b"previous video").unwrap();
        std::fs::write(&ass, b"previous subtitles").unwrap();

        let result = render_with_tools(
            &sample_timeline(),
            &out,
            true,
            Path::new("/bin/false"),
            Path::new("ffprobe"),
        )
        .unwrap();

        assert!(!result.success);
        assert_eq!(std::fs::read(&out).unwrap(), b"previous video");
        assert_eq!(std::fs::read(&ass).unwrap(), b"previous subtitles");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            2,
            "临时目录应已清理"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ffprobe_failure_keeps_existing_output_and_ass_and_cleans_staging_dir() {
        if !Path::new("/bin/false").exists() || !Path::new("/bin/sh").exists() {
            return;
        }
        let dir = test_dir("probe-failure-preserves-output");
        let out = dir.join("out.mp4");
        let ass = dir.join("out.ass");
        let ffmpeg = dir.join("ffmpeg-stub.sh");
        std::fs::write(&out, b"previous video").unwrap();
        std::fs::write(&ass, b"previous subtitles").unwrap();
        std::fs::write(
            &ffmpeg,
            r#"#!/bin/sh
for last do :; done
printf 'new video' > "$last"
"#,
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&ffmpeg, std::fs::Permissions::from_mode(0o755)).unwrap();

        let result = render_with_tools(
            &sample_timeline(),
            &out,
            true,
            &ffmpeg,
            Path::new("/bin/false"),
        )
        .unwrap();

        assert!(!result.success);
        assert!(result
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("ffprobe"));
        assert_eq!(std::fs::read(&out).unwrap(), b"previous video");
        assert_eq!(std::fs::read(&ass).unwrap(), b"previous subtitles");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            3,
            "仅保留原文件和测试脚本"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn creates_missing_output_parent_before_staging_and_rejects_source_overwrite() {
        if !Path::new("/bin/false").exists() {
            return;
        }
        let dir = test_dir("new-output-parent");
        let out = dir.join("nested").join("out.mp4");
        let result = render_with_tools(
            &sample_timeline(),
            &out,
            true,
            Path::new("/bin/false"),
            Path::new("ffprobe"),
        )
        .unwrap();
        assert!(!result.success);
        assert!(out.parent().unwrap().is_dir());

        let source = dir.join("source.mp4");
        std::fs::write(&source, b"source material").unwrap();
        let mut timeline = sample_timeline();
        timeline.clips[0].src = source.to_string_lossy().into_owned();
        let error = render_with_tools(
            &timeline,
            &source,
            true,
            Path::new("/bin/false"),
            Path::new("ffprobe"),
        )
        .unwrap_err();
        assert!(matches!(error, RenderError::Io(_)));
        assert_eq!(std::fs::read(&source).unwrap(), b"source material");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_ffmpeg_binary_is_io_error() {
        let dir = test_dir("ffmpeg-missing");
        let out = dir.join("out.mp4");
        let err = render_with_tools(
            &sample_timeline(),
            &out,
            true,
            Path::new("/nonexistent/ffmpeg-agent-cut-test"),
            Path::new("ffprobe"),
        )
        .unwrap_err();
        assert!(matches!(err, RenderError::Io(_)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn probe_parses_python_sample_clip() {
        // Fixture from the earlier Python render; skip if the
        // sample is not present on this machine.
        let sample = Path::new("/home/hatch/workspace/video-edit-v1/out/csjn-test-12s.mp4");
        if !sample.exists() || !tool_available("ffprobe") {
            return;
        }
        let probe = probe_file(sample, Path::new("ffprobe")).unwrap();
        assert_eq!(probe.width, Some(1080));
        assert_eq!(probe.height, Some(1920));
        assert_eq!(probe.video_codec.as_deref(), Some("h264"));
        assert!(!probe.has_audio);
        let duration = probe.duration_secs.expect("duration");
        assert!((duration - 10.5).abs() < 0.05);
    }

    #[test]
    fn renders_minimal_timeline_under_one_second() {
        // Real end-to-end render, kept tiny: one 0.5 s colour
        // clip, no subtitles, no bgm. Skipped where ffmpeg is
        // unavailable (e.g. CI without ffmpeg installed).
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("minimal-render");
        // Build a 1-frame source image with ffmpeg itself.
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
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "minimal".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![Clip {
                id: "clip-2".into(),
                src: src.to_string_lossy().into_owned(),
                duration: Tick::from_seconds(0.5),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            }],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("mini.mp4");
        let result = render(&timeline, &out, true).unwrap();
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

    fn make_color_png(dir: &Path, name: &str, color: &str) -> PathBuf {
        let src = dir.join(name);
        let made = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c={color}:s=320x240:d=1"),
                "-frames:v",
                "1",
            ])
            .arg(&src)
            .output();
        assert!(
            matches!(made, Ok(ref o) if o.status.success()) && src.exists(),
            "failed to make {name}"
        );
        src
    }

    #[test]
    fn renders_two_track_timeline_with_overlay() {
        // Real end-to-end proof that the layered plan runs in
        // ffmpeg: main track red 2 s, overlay track blue 1 s as
        // picture-in-picture. The output length is the main
        // track only (2 s); the overlay filter must not fail
        // the render. Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("two-track-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "two-track".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-3".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-4".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("two.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_overlay_clip_at_explicit_start() {
        // Real end-to-end proof that an explicit start reaches
        // ffmpeg: main track red 2 s, overlay track blue 1 s
        // placed at 1 s. The output length is still the main
        // track's 2 s; the overlay filter must not fail the
        // render. Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("explicit-start-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "explicit-start".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-5".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-6".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "v2".into(),
                    start: Some(Tick::from_seconds(1.0)),
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("placed.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_main_track_gap_as_black() {
        // Real end-to-end proof that a main-track gap renders:
        // red 2 s at 0, blue 1 s at 3 — a 1 s black nullsrc
        // segment between them. The output is 4 s long and
        // the middle second is black (mean luma near 0).
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("main-gap-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "main-gap".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-7".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-8".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: Some(Tick::from_seconds(3.0)),
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("gap.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 4.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        // The middle second must be black: blackdetect over
        // the whole file should report one black run, 2..3 s.
        let detect = Command::new("ffmpeg")
            .args(["-y", "-i"])
            .arg(&out)
            .args([
                "-vf",
                "blackdetect=d=0.9:pic_th=0.98:pix_th=0.10",
                "-an",
                "-f",
                "null",
                "-",
            ])
            .output();
        if let Ok(o) = detect {
            let text = String::from_utf8_lossy(&o.stderr).into_owned();
            let run = text.lines().find(|l| l.contains("black_start:"));
            let run = run.unwrap_or("");
            assert!(
                run.contains("black_start:2") && run.contains("black_end:3"),
                "gap should detect as one black run 2..3, got: {text}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_main_track_gap_in_gap_color() {
        // PUSH-90: same layout as the black-gap test, but
        // with gap_color "#ff0000" the middle second is red,
        // not black: duration still 4 s, and blackdetect
        // reports no black run at all.
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("main-gap-color-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: Some("#ff0000".into()),
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "main-gap-color".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-9".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-10".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: Some(Tick::from_seconds(3.0)),
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("gap-color.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 4.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        // The middle second is red, so blackdetect must find
        // no black run anywhere (the 0.5 s fades in/out are
        // shorter than blackdetect's 0.9 s minimum).
        let detect = Command::new("ffmpeg")
            .args(["-y", "-i"])
            .arg(&out)
            .args([
                "-vf",
                "blackdetect=d=0.9:pic_th=0.98:pix_th=0.10",
                "-an",
                "-f",
                "null",
                "-",
            ])
            .output();
        if let Ok(o) = detect {
            let text = String::from_utf8_lossy(&o.stderr).into_owned();
            assert!(
                !text.contains("black_start:"),
                "red gap should detect no black run, got: {text}"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// YUV averages of one frame, via ffprobe + the lavfi
    /// `signalstats` filter: returns `(YAVG, UAVG, VAVG)`.
    /// Pure red is about (81, 90, 240), pure blue about
    /// (29, 255, 107). (ffmpeg's own `signalstats` run
    /// prints no stats lines in ffmpeg 8, so the values are
    /// read as frame tags through ffprobe instead.)
    fn frame_yuv_averages(path: &Path, frame: u32) -> (f64, f64, f64) {
        frame_yuv_averages_filtered(path, frame, None)
    }

    /// Same as [`frame_yuv_averages`], but with an extra lavfi
    /// filter (e.g. a `crop=…`) inserted before the frame
    /// selection, so a region of the frame can be measured
    /// (PUSH-93: the subtitle box only covers a strip at the
    /// bottom of the frame).
    fn frame_yuv_averages_filtered(
        path: &Path,
        frame: u32,
        extra_filter: Option<&str>,
    ) -> (f64, f64, f64) {
        let chain = match extra_filter {
            Some(f) => format!(
                "movie={},{f},select=eq(n\\,{frame}),signalstats",
                path.to_string_lossy()
            ),
            None => format!(
                "movie={},select=eq(n\\,{frame}),signalstats",
                path.to_string_lossy()
            ),
        };
        let out = Command::new("ffprobe")
            .args(["-v", "error", "-f", "lavfi", "-i"])
            .arg(chain)
            .args([
                "-show_entries",
                "frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.UAVG,lavfi.signalstats.VAVG",
                "-of",
                "default=noprint_wrappers=1",
            ])
            .output()
            .expect("run ffprobe signalstats");
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let get = |key: &str| -> f64 {
            let line = text
                .lines()
                .find(|l| l.starts_with(key))
                .unwrap_or_else(|| panic!("{key} in ffprobe output: {text}"));
            line.split('=')
                .nth(1)
                .expect("value")
                .trim()
                .parse()
                .unwrap_or_else(|_| panic!("{key} value in {line}"))
        };
        (
            get("TAG:lavfi.signalstats.YAVG"),
            get("TAG:lavfi.signalstats.UAVG"),
            get("TAG:lavfi.signalstats.VAVG"),
        )
    }

    #[test]
    fn renders_text_only_title_on_color_card() {
        // PUSH-92: a text-only title over a 2 s blue picture,
        // with title_card_color "#ff0000", renders a red card
        // behind the caption: the mid frame (t=1 s, past the
        // 0.5 s fade-in) is red, not blue. The same timeline
        // without the color shows the blue picture. The white
        // caption text is a few percent of the pixels, so the
        // averages stay close to pure red (81, 90, 240).
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("title-card-color-render");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let base = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: Some("#ff0000".into()),
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "title-card-color".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "t1".into(),
                    kind: TrackKind::Title,
                    name: "标题".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-11".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-12".into(),
                    src: "".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("标题".into()),
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("title-card-color.mp4");
        let result = render(&base, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let (y, u, v) = frame_yuv_averages(&out, 30);
        assert!(
            v > 200.0 && u < 120.0,
            "red card frame should be red (YUV {y:.0} {u:.0} {v:.0})"
        );
        // Control: no color, the same frame is the blue
        // picture underneath (Y ~29, U ~255, V ~107).
        let mut plain = base.clone();
        plain.title_card_color = None;
        let out_plain = dir.join("title-card-plain.mp4");
        let result = render(&plain, &out_plain, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        let (y, u, v) = frame_yuv_averages(&out_plain, 30);
        assert!(
            u > 200.0 && v < 150.0,
            "plain frame should be blue (YUV {y:.0} {u:.0} {v:.0})"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_subtitle_with_bg_color() {
        // PUSH-93: a 2 s blue picture with one subtitle
        // (0..2 s, 12 chars) and subtitle_bg_color "#ff0000"
        // burns a red box behind the subtitle text: the
        // strip around the subtitle line of the mid frame
        // (t=1 s, past the 0.5 s fade-in) averages red, not
        // blue. The same timeline without the color keeps
        // the strip blue (white glyphs alone barely move the
        // averages). The box sits at the bottom (MarginV
        // 140): measured y 1716..1778 for this text and
        // font, so the strip is cropped to y 1700..1820.
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("subtitle-bg-color-render");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let base = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: Some("#ff0000".into()),
            subtitle_bg_opacity: None,
            title: "subtitle-bg-color".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![Clip {
                id: "clip-13".into(),
                src: blue.to_string_lossy().into_owned(),
                duration: Tick::from_seconds(2.0),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            }],
            transitions: vec![],
            bgm: None,
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(2.0),
                text: "青溪县城雪夜长街望不尽".into(),
            }],
            extra: Default::default(),
        };
        let out = dir.join("subtitle-bg-color.mp4");
        let result = render(&base, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        // Bottom strip y 1700..1820, around the subtitle
        // box (measured y 1716..1778): the strip averages
        // red (V ~136, U ~206) instead of blue (V ~111,
        // U ~235). Thresholds sit between the two measured
        // values with room on both sides.
        let strip = Some("crop=iw:120:0:ih-220");
        let (y, u, v) = frame_yuv_averages_filtered(&out, 30, strip);
        assert!(
            v > 125.0 && u < 220.0,
            "subtitle box strip should be red (YUV {y:.0} {u:.0} {v:.0})"
        );
        // Control: no color, the same strip is the blue
        // picture (V ~111, U ~235).
        let mut plain = base.clone();
        plain.subtitle_bg_color = None;
        let out_plain = dir.join("subtitle-bg-plain.mp4");
        let result = render(&plain, &out_plain, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        let (y, u, v) = frame_yuv_averages_filtered(&out_plain, 30, strip);
        assert!(
            v < 118.0 && u > 228.0,
            "plain strip should be blue (YUV {y:.0} {u:.0} {v:.0})"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_subtitle_with_bg_opacity() {
        // PUSH-94: same 2 s blue picture + subtitle as the
        // PUSH-93 box test, with subtitle_bg_color
        // "#ff0000". At opacity 0 the box is fully
        // transparent (`BackColour` alpha FF): the strip
        // stays blue, judged exactly like no color. At
        // opacity 100 the strip is red, judged exactly like
        // the PUSH-93 box. Thresholds are the PUSH-93 ones
        // (red V > 125 / U < 220; blue V < 118 / U > 228).
        // Measured 2026-12-01: 0% strip YUV 50.4 / 234.4 /
        // 110.9 (blue, same as no color), 100% strip 58.1 /
        // 205.6 / 135.8 (red, same as the PUSH-93 box).
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("subtitle-bg-opacity-render");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let base = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: Some("#ff0000".into()),
            subtitle_bg_opacity: Some(0),
            title: "subtitle-bg-opacity".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![Clip {
                id: "clip-14".into(),
                src: blue.to_string_lossy().into_owned(),
                duration: Tick::from_seconds(2.0),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            }],
            transitions: vec![],
            bgm: None,
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(2.0),
                text: "青溪县城雪夜长街望不尽".into(),
            }],
            extra: Default::default(),
        };
        let strip = Some("crop=iw:120:0:ih-220");
        let out = dir.join("subtitle-bg-opacity-0.mp4");
        let result = render(&base, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        let (y, u, v) = frame_yuv_averages_filtered(&out, 30, strip);
        assert!(
            v < 118.0 && u > 228.0,
            "0% opacity box should be invisible, strip blue (YUV {y:.0} {u:.0} {v:.0})"
        );
        // Opaque box: same layout, red strip.
        let mut opaque = base.clone();
        opaque.subtitle_bg_opacity = Some(100);
        let out_opaque = dir.join("subtitle-bg-opacity-100.mp4");
        let result = render(&opaque, &out_opaque, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        let (y, u, v) = frame_yuv_averages_filtered(&out_opaque, 30, strip);
        assert!(
            v > 125.0 && u < 220.0,
            "100% opacity box should be red (YUV {y:.0} {u:.0} {v:.0})"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_subtitle_box_with_padding() {
        // PUSH-112: same 2 s blue picture + 12-char subtitle
        // + "#ff0000" box as the PUSH-93 box test, now with
        // Outline=12 padding. The box is 12px taller on each
        // side (measured 2026-12-01 with the ffmpeg ass
        // filter on the exact style line: y 1716..1779 at
        // Outline=0 -> 1704..1791 at Outline=12), so the
        // 12px band just above the old box top (y 1704..1716)
        // is red, while the 12px band just above the padded
        // box (y 1692..1704) stays blue. Thresholds are the
        // PUSH-93 ones (red V > 125 / U < 220; blue
        // V < 118 / U > 228). Measured 2026-12-01: padding
        // band YUV 59.9 / 169.4 / 171.5 (red), above band
        // 41 / 240 / 110 (blue). Skipped where ffmpeg is
        // unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("subtitle-bg-padding-render");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let base = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: Some("#ff0000".into()),
            subtitle_bg_opacity: None,
            title: "subtitle-bg-padding".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![Clip {
                id: "clip-15".into(),
                src: blue.to_string_lossy().into_owned(),
                duration: Tick::from_seconds(2.0),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            }],
            transitions: vec![],
            bgm: None,
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(2.0),
                text: "青溪县城雪夜长街望不尽".into(),
            }],
            extra: Default::default(),
        };
        let out = dir.join("subtitle-bg-padding.mp4");
        let result = render(&base, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        // Top padding band: red.
        let pad = Some("crop=iw:12:0:1704");
        let (y, u, v) = frame_yuv_averages_filtered(&out, 30, pad);
        assert!(
            v > 125.0 && u < 220.0,
            "top padding band should be red (YUV {y:.0} {u:.0} {v:.0})"
        );
        // Just above the padded box: blue picture.
        let above = Some("crop=iw:12:0:1692");
        let (y, u, v) = frame_yuv_averages_filtered(&out, 30, above);
        assert!(
            v < 118.0 && u > 228.0,
            "above the padded box should be blue (YUV {y:.0} {u:.0} {v:.0})"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_overlay_transition_xfade() {
        // Real end-to-end proof that an overlay-track
        // transition renders: main track red 2 s, overlay
        // track blue 1 s + green 1 s joined by a 0.5 s
        // cross-fade (2 + 2 - 0.5 = 1.5 s of PiP inside the
        // 2 s main span). Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("overlay-transition-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let green = make_color_png(&dir, "green.png", "green");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "overlay-transition".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-15".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-16".into(),
                    src: green.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-17".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-15".into(),
                right: "clip-16".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("overlay-xfade.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn make_tone_wav(dir: &Path, name: &str, freq: u32, dur: f64) -> PathBuf {
        let src = dir.join(name);
        let made = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("sine=frequency={freq}:duration={dur}"),
                "-c:a",
                "pcm_s16le",
            ])
            .arg(&src)
            .output();
        assert!(
            matches!(made, Ok(ref o) if o.status.success()) && src.exists(),
            "failed to make {name}"
        );
        src
    }

    #[test]
    fn renders_audio_track_mix() {
        // Real end-to-end proof that an audio-track clip is
        // mixed into the output: main track red 2 s, audio
        // track a 2 s 440 Hz sine tone. The output keeps the
        // main track's 2 s length and carries an audio stream.
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("audio-track-render");
        let red = make_color_png(&dir, "red.png", "red");
        let tone = make_tone_wav(&dir, "tone.wav", 440, 2.0);
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "audio-track".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "a1".into(),
                    kind: TrackKind::Audio,
                    name: "音频".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-18".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-19".into(),
                    src: tone.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: "a1".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("audio.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        assert!(result.has_audio, "output must carry audio");
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_title_track() {
        // Real end-to-end proof that title cards render: main
        // track red 2 s, title track a 1 s text-only caption
        // ("第一章") then a 1 s blue card with a caption
        // ("第二章"). The caption path writes the ASS sidecar
        // and the card path overlays full-frame; both must
        // survive a real ffmpeg run. Skipped where ffmpeg is
        // unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("title-track-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "title-track".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "t1".into(),
                    kind: TrackKind::Title,
                    name: "标题".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-20".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-21".into(),
                    src: "".into(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第一章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-22".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第二章".into()),
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("title.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        // The ASS sidecar was written (the plan references it).
        assert!(dir.join("title.ass").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_title_transition_xfade() {
        // Real end-to-end proof that a title-track transition
        // renders: main track red 2 s, title track blue 1 s
        // + green 1 s joined by a 0.5 s cross-fade (1 + 1 -
        // 0.5 = 1.5 s of chained cards inside the 2 s main
        // span). The xfade-joined full-frame cards and the
        // split captions must both survive a real ffmpeg run.
        // Skipped where ffmpeg is unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("title-transition-render");
        let red = make_color_png(&dir, "red.png", "red");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let green = make_color_png(&dir, "green.png", "green");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "title-transition".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "t1".into(),
                    kind: TrackKind::Title,
                    name: "标题".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-23".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第一章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-24".into(),
                    src: green.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第二章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-25".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-23".into(),
                right: "clip-24".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("title-xfade.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 2.0).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        assert!(dir.join("title-xfade.ass").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_main_clips_without_transition_via_concat() {
        // Three 0.5 s main clips, one 0.2 s transition between
        // the first two only: the third clip joins by concat,
        // total 0.5 * 3 - 0.2 = 1.3 s. Skipped where ffmpeg is
        // unavailable.
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("concat-render");
        let red = make_color_png(&dir, "red.png", "red");
        let green = make_color_png(&dir, "green.png", "green");
        let blue = make_color_png(&dir, "blue.png", "blue");
        let timeline = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "concat".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-26".into(),
                    src: red.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(0.5),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-27".into(),
                    src: green.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(0.5),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-28".into(),
                    src: blue.to_string_lossy().into_owned(),
                    duration: Tick::from_seconds(0.5),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-26".into(),
                right: "clip-27".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.2),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        let out = dir.join("concat.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        let duration = result.duration_secs.expect("duration");
        assert!((duration - 1.3).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn make_video_mp4(dir: &Path, name: &str, color: &str, dur: f64, freq: Option<u32>) -> PathBuf {
        let src = dir.join(name);
        let mut cmd = Command::new("ffmpeg");
        cmd.args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            &format!("color=c={color}:s=320x240:d={dur}:r=30"),
        ]);
        if let Some(f) = freq {
            cmd.args([
                "-f",
                "lavfi",
                "-i",
                &format!("sine=frequency={f}:duration={dur}:sample_rate=44100"),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-shortest",
            ]);
        } else {
            cmd.args(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-an"]);
        }
        let made = cmd.arg(&src).output();
        assert!(
            matches!(made, Ok(ref o) if o.status.success()) && src.exists(),
            "failed to make {name}: {:?}",
            made.map(|o| String::from_utf8_lossy(&o.stderr).into_owned())
        );
        src
    }

    #[test]
    fn exported_dissolve_keeps_both_shots_at_midpoint() {
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("dissolve-export");
        let black = make_color_png(&dir, "black.png", "black");
        let white = make_color_png(&dir, "white.png", "white");
        let json = serde_json::json!({
            "title": "像素溶解", "aspect": "16:9", "fps": 24,
            "clips": [{"src": black, "duration": 2}, {"src": white, "duration": 2}],
            "transitions": [{"index": 0, "type": "dissolve", "duration": 1}]
        });
        let timeline = Timeline::from_json(&json.to_string()).unwrap();
        let out = dir.join("dissolve.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "{:?}", result.error);
        // 中点的亮度均值无法区分溶解和交叉淡化，需要分别统计黑、白两端的像素。
        let frame = Command::new("ffmpeg")
            .args(["-v", "error", "-ss", "1.5", "-i"])
            .arg(&out)
            .args(["-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        assert!(frame.status.success() && !frame.stdout.is_empty());
        let dark = frame.stdout.iter().filter(|v| **v < 64).count();
        let light = frame.stdout.iter().filter(|v| **v > 191).count();
        for count in [dark, light] {
            let share = count as f64 / frame.stdout.len() as f64;
            assert!((0.45..0.55).contains(&share), "黑白像素占比异常 {share}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn exported_cut_skips_removed_source_frames() {
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("precise-export");
        let source = dir.join("take.mp4");
        // 白色前导段能暴露入点丢失，绿色中段能暴露第二次分割后错误沿用原入点。
        let input = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                concat!(
                    "color=white:s=160x90:r=30:d=20[w];color=red:s=160x90:r=30:d=3[r];",
                    "color=green:s=160x90:r=30:d=2[g];color=blue:s=160x90:r=30:d=5[b];",
                    "[w][r][g][b]concat=n=4:v=1:a=0"
                ),
                "-c:v",
                "libx264",
            ])
            .arg(&source)
            .output()
            .unwrap();
        assert!(
            input.status.success(),
            "{}",
            String::from_utf8_lossy(&input.stderr)
        );
        let json = serde_json::json!({
            "title": "精剪导出", "fps": 30, "aspect": "16:9",
            "clips": [{"src": source, "in_point": 20, "duration": 10}]
        });
        let mut history = crate::History::new(Timeline::from_json(&json.to_string()).unwrap());
        for command in [
            crate::Command::SplitClipAt {
                index: 0,
                offset: Tick::from_seconds(3.),
            },
            crate::Command::SplitClipAt {
                index: 1,
                offset: Tick::from_seconds(2.),
            },
            crate::Command::RemoveClip { index: 1 },
        ] {
            history.apply(command).unwrap();
        }
        let out = dir.join("cut.mp4");
        let result = render(history.current(), &out, true).unwrap();
        assert!(result.success, "{:?}", result.error);
        assert!((result.duration_secs.unwrap() - 8.).abs() < 1. / 30.);
        let (_, u, v) = frame_yuv_averages(&out, 89);
        assert!(v > 200. && u < 120., "剪口前一帧应为红色，U={u} V={v}");
        let (_, u, v) = frame_yuv_averages(&out, 90);
        assert!(u > 200. && v < 150., "剪口后一帧应为蓝色，U={u} V={v}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn renders_video_audio_mix_silent_mp4_in_point_looped_bgm_and_styled_titles() {
        // Real end-to-end smoke test covering all P0 + P1 features:
        // - Shot 1: 2.0s MP4 WITH audio (440 Hz, 44.1kHz mono -> resampled to 48kHz stereo), volume 0.3
        // - Shot 2: 2.0s SILENT MP4 (no audio stream -> probed by ffprobe & safely bridged via anullsrc),
        //   joined to Shot 1 via 0.5s cross-fade (xfade + acrossfade)
        // - Shot 3: 2.0s MP4 WITH audio (880 Hz), trimmed from in_point=1.5s of a 4.0s source
        // - Short 1.0s BGM looped via -stream_loop -1 and trimmed to total 5.5s
        // - Top-aligned and bottom-aligned styled Title captions + subtitle
        if !tool_available("ffmpeg") || !tool_available("ffprobe") {
            return;
        }
        let dir = test_dir("p0-p1-full-render");
        let shot1 = make_video_mp4(&dir, "shot1.mp4", "red", 2.5, Some(440));
        let shot2 = make_video_mp4(&dir, "shot2_silent.mp4", "green", 2.5, None);
        let shot3 = make_video_mp4(&dir, "shot3.mp4", "blue", 4.0, Some(880));
        let short_bgm = make_tone_wav(&dir, "short_bgm.wav", 220, 1.0);

        let timeline_json = serde_json::json!({
            "title": "p0-p1-smoke",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "主轨"},
                {"id": "t1", "kind": "title", "name": "花字"}
            ],
            "clips": [
                {"src": shot1.to_string_lossy(), "duration": 2.0, "volume": 0.3},
                {"src": shot2.to_string_lossy(), "duration": 2.0},
                {"src": shot3.to_string_lossy(), "duration": 2.0, "in_point": 1.5, "volume": 0.8},
                {
                    "src": "",
                    "duration": 2.0,
                    "track": "t1",
                    "start": 0.0,
                    "caption": "萧惊鸿 · 第一集",
                    "title_style": {
                        "position": "top",
                        "font_size": 76,
                        "outline": 4,
                        "color": "#FFF6D6",
                        "outline_color": "#1A120B"
                    }
                },
                {
                    "src": "",
                    "duration": 2.0,
                    "track": "t1",
                    "start": 3.5,
                    "caption": "未完待续",
                    "title_style": {
                        "position": "bottom",
                        "font_size": 80,
                        "outline": 3
                    }
                }
            ],
            "transitions": [{"index": 0, "type": "cross-fade", "duration": 0.5}],
            "bgm": {"src": short_bgm.to_string_lossy(), "volume": 0.15},
            "subtitles": [
                {"start": 1.5, "end": 4.0, "text": "这一剑，我等了十年。"}
            ]
        })
        .to_string();
        let timeline = Timeline::from_json(&timeline_json).unwrap();
        // Total = 2.0 + 2.0 - 0.5 + 2.0 = 5.5 s.
        assert_eq!(timeline.total_duration(), Tick::from_seconds(5.5));

        let out = dir.join("ep1_smoke.mp4");
        let result = render(&timeline, &out, true).unwrap();
        assert!(result.success, "render failed: {:?}", result.error);
        assert_eq!(result.ffmpeg_exit_code, Some(0));
        assert_eq!(result.width, Some(1080));
        assert_eq!(result.height, Some(1920));
        assert!(result.has_audio, "output must carry mixed audio");
        let duration = result.duration_secs.expect("duration");
        assert!(
            (duration - 5.5).abs() < 0.2,
            "expected ~5.5s, got {duration}"
        );
        assert!(out.exists());
        assert!(dir.join("ep1_smoke.ass").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
