//! 工程可以在校验未通过时保存为草稿，只有渲染必须通过完整校验。
use agent_cut_core::media::MediaKind;
use agent_cut_core::render_exec::{probe_file, ProbeResult};
use agent_cut_core::timeline::{Timeline, PROJECT_FORMAT_VERSION};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, FilePath};

#[derive(Default)]
struct ProjectSelection {
    current: Option<PathBuf>,
    pending: Option<PathBuf>,
}

impl ProjectSelection {
    fn accept(&mut self, path: &Path) -> Result<(), String> {
        if self.pending.as_deref() != Some(path) {
            return Err("打开操作已失效，请重新选择工程。".into());
        }
        self.current = self.pending.take();
        Ok(())
    }
}

#[derive(Default)]
pub struct ProjectPath(Mutex<ProjectSelection>);

#[tauri::command]
pub fn accept_project(state: tauri::State<'_, ProjectPath>, path: String) -> Result<(), String> {
    state
        .0
        .lock()
        .map_err(|_| "工程路径不可用")?
        .accept(Path::new(&path))
}

#[derive(Default)]
pub struct ClosePrompt(AtomicBool);

fn confirm_close(window: tauri::Window) {
    let current = window.clone();
    window
        .dialog()
        .message("工程可能有未保存的修改，确定放弃修改并关闭吗？")
        .title("关闭工程")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom(
            "放弃并关闭".into(),
            "继续编辑".into(),
        ))
        .show(move |discard| {
            current
                .state::<ClosePrompt>()
                .0
                .store(false, Ordering::SeqCst);
            if discard {
                if let Err(e) = crate::recovery::discard_on_close(current.app_handle()) {
                    current
                        .dialog()
                        .message(format!("未能移除本地恢复副本，{e}"))
                        .show(|_| {});
                }
                let _ = current.destroy();
            }
        });
}

// 关闭时从编辑器同步取一次快照，避免最后一次输入的 IPC 通知晚于关闭请求。
// 只有前端明确返回 true 才直接关闭，检查不可用时仍询问用户。
pub fn guard_close(window: &tauri::Window, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    api.prevent_close();
    let state = window.state::<ClosePrompt>();
    if state.0.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(view) = window.get_webview_window(window.label()) {
        let current = window.clone();
        let result =
            view.eval_with_callback("window.agentCutCanClose?.() === true", move |value| {
                if value == "true" {
                    current
                        .state::<ClosePrompt>()
                        .0
                        .store(false, Ordering::SeqCst);
                    let _ = current.destroy();
                } else {
                    confirm_close(current.clone());
                }
            });
        if result.is_ok() {
            return;
        }
    }
    confirm_close(window.clone());
}

#[derive(Serialize)]
pub struct OpenedProject {
    path: String,
    json: String,
}

fn required_path(file: FilePath) -> Result<PathBuf, String> {
    file.into_path()
        .map_err(|e| format!("请选择本地文件或目录，{e}"))
}

fn check_extension(path: &Path, ext: &str) -> Result<(), String> {
    if path
        .extension()
        .is_some_and(|actual| actual.eq_ignore_ascii_case(ext))
    {
        Ok(())
    } else {
        Err(format!("请选择 .{ext} 文件，当前为 {}", path.display()))
    }
}

fn save_destination(file: FilePath, extension: &str) -> Result<PathBuf, String> {
    let mut path = required_path(file)?;
    if path.extension().is_none() {
        path.set_extension(extension);
        if path.exists() {
            return Err(format!(
                "{} 已存在，请在对话框中明确选择该文件。",
                path.display()
            ));
        }
    }
    check_extension(&path, extension)?;
    Ok(path)
}

pub(super) fn parse_draft(json: &str) -> Result<Timeline, String> {
    let t: Timeline = serde_json::from_str(json).map_err(|e| format!("工程格式错误，{e}"))?;
    if t.project_version != PROJECT_FORMAT_VERSION {
        return Err(format!("不支持的工程版本 {}", t.project_version));
    }
    Ok(t)
}

// 打开后使用绝对路径，另存到其它目录时仍引用原始素材。只更新已知字段，
// 避免经过完整的 Timeline 序列化后丢失来自其他编辑工具的扩展信息。
fn resolve_project(json: &str, base: &Path, samples: &Path) -> Result<String, String> {
    let mut draft: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("工程格式错误，{e}"))?;
    if let Some(bgm) = draft.get_mut("bgm") {
        if let Some(items) = bgm.as_array() {
            *bgm = items.first().cloned().unwrap_or_default();
        }
    }
    let resolve = |item: &mut serde_json::Value| {
        let Some(serde_json::Value::String(src)) = item.get_mut("src") else {
            return;
        };
        if src.is_empty() {
            return;
        }
        if matches!(
            src.as_str(),
            "/sample/01.webp" | "/sample/02.webp" | "/sample/03.webp" | "/sample/04.webp"
        ) {
            *src = samples.join(&src[8..]).to_string_lossy().into_owned();
        } else if let Some(file) = src
            .strip_prefix("assets/music/")
            .filter(|file| super::BUNDLED_MUSIC_FILES.contains(file))
        {
            *src = samples
                .with_file_name("music")
                .join(file)
                .to_string_lossy()
                .into_owned();
        } else if Path::new(src).is_relative() && !src.contains(':') && !src.starts_with("//") {
            *src = base.join(&*src).to_string_lossy().into_owned();
        }
    };
    if let Some(clips) = draft.get_mut("clips").and_then(|v| v.as_array_mut()) {
        clips.iter_mut().for_each(resolve);
    }
    if let Some(bgm) = draft.get_mut("bgm") {
        resolve(bgm);
    }
    Ok(draft.to_string())
}

pub fn check_render_paths(t: &Timeline, output: &Path) -> Result<(), String> {
    check_extension(output, "mp4")?;
    for path in t
        .clips
        .iter()
        .map(|c| c.src.as_str())
        .chain(t.bgm.iter().map(|b| b.src.as_str()))
        .chain(output.to_str())
    {
        if path.starts_with("//")
            || path.starts_with(r"\\")
            || (Path::new(path).is_relative() && path.contains(':'))
        {
            return Err(format!("导出仅支持本地文件，请检查路径 {path}"));
        }
    }
    Ok(())
}

fn store(path: &Path, json: &str) -> Result<(), String> {
    check_extension(path, "json")?;
    parse_draft(json)?;
    atomic_write(path, json)
}

pub(super) fn atomic_write(path: &Path, json: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("找不到工程目录")?;
    let write = || -> std::io::Result<()> {
        let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
        tmp.write_all(json.as_bytes())?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    };
    write().map_err(|e| format!("保存 {} 失败，{e}", path.display()))
}

pub fn allow_media(app: &AppHandle, path: &Path) -> Result<(), String> {
    // 不存在的素材仍可载入工程进行修复，但不授予整个父目录的读取权限。
    if path.is_file() && MediaKind::from_path(&path.to_string_lossy()) != MediaKind::Unknown {
        let actual = path.canonicalize().map_err(|e| e.to_string())?;
        if MediaKind::from_path(&actual.to_string_lossy()) != MediaKind::Unknown {
            app.asset_protocol_scope()
                .allow_file(actual)
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn open_project(app: AppHandle) -> Result<Option<OpenedProject>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("剪辑工程", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = required_path(file)?;
        check_extension(&path, "json")?;
        let json = std::fs::read_to_string(&path)
            .map_err(|e| format!("读取 {} 失败，{e}", path.display()))?;
        let samples = app
            .path()
            .resource_dir()
            .map_err(|e| e.to_string())?
            .join("sample");
        let json = resolve_project(&json, path.parent().ok_or("找不到工程目录")?, &samples)?;
        let t = parse_draft(&json)?;
        for src in t
            .clips
            .iter()
            .map(|clip| &clip.src)
            .chain(t.bgm.iter().map(|bgm| &bgm.src))
        {
            allow_media(&app, Path::new(src))?;
        }
        app.state::<ProjectPath>()
            .0
            .lock()
            .map_err(|_| "工程路径不可用")?
            .pending = Some(path.clone());
        Ok(Some(OpenedProject {
            path: path.to_string_lossy().into_owned(),
            json,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn authorized_path(current: &Option<PathBuf>, requested: String) -> Result<PathBuf, String> {
    let path = PathBuf::from(requested);
    if current.as_ref() != Some(&path) {
        return Err("请使用另存为选择新的工程位置。".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn save_project(
    app: AppHandle,
    json: String,
    path: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<ProjectPath>();
        let chosen = match path {
            Some(requested) => authorized_path(
                &state.0.lock().map_err(|_| "工程路径不可用")?.current,
                requested,
            )?,
            None => {
                let Some(file) = app
                    .dialog()
                    .file()
                    .add_filter("剪辑工程", &["json"])
                    .set_file_name("剪辑工程.json")
                    .blocking_save_file()
                else {
                    return Ok(None);
                };
                save_destination(file, "json")?
            }
        };
        store(&chosen, &json)?;
        state.0.lock().map_err(|_| "工程路径不可用")?.current = Some(chosen.clone());
        Ok(Some(chosen.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn choose_output(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("MP4 视频", &["mp4"])
            .set_file_name("agent-cut-output.mp4")
            .blocking_save_file()
            .map(|file| save_destination(file, "mp4").map(|p| p.to_string_lossy().into_owned()))
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn choose_media_root(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    return tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .blocking_pick_folder()
            .map(|file| required_path(file).map(|p| p.to_string_lossy().into_owned()))
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?;
    #[cfg(mobile)]
    {
        let _ = app;
        Err("请使用手机相册选择素材。".into())
    }
}

#[tauri::command]
pub async fn probe_media(app: AppHandle, path: String) -> Result<ProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        if !file.is_file() || !app.asset_protocol_scope().is_allowed(file) {
            return Err(format!("请先导入本地媒体文件 {path}"));
        }
        probe_file(file, Path::new("ffprobe")).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// WebKitGTK 的 GStreamer 无法播放 asset: 协议。按时间分段制作低码率预览，避免
// 将数 GB 的原片载入 WebView。所有剪辑点仍以原片秒数记录，导出只读原片。
#[tauri::command]
pub async fn preview_segment(
    app: AppHandle,
    path: String,
    start: f64,
    duration: f64,
    thumbnail: Option<bool>,
    pip: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        if !file.is_file()
            || MediaKind::from_path(&path) != MediaKind::Video
            || !app.asset_protocol_scope().is_allowed(file)
        {
            return Err(format!("请先导入本地视频 {path}"));
        }
        preview_bytes(
            file,
            start,
            duration,
            thumbnail.unwrap_or(false),
            pip.unwrap_or(false),
        )
        .map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn preview_bytes(
    file: &Path,
    start: f64,
    duration: f64,
    thumbnail: bool,
    pip: bool,
) -> Result<Vec<u8>, String> {
    if !start.is_finite()
        || start < 0.
        || !duration.is_finite()
        || !(0.0..=12.0).contains(&duration)
    {
        return Err("预览区间无效".into());
    }
    let mut cmd = std::process::Command::new("ffmpeg");
    cmd.args([
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        // 多轨预读会同时运行多个进程，避免每个解码器占用全部 CPU。
        "-threads",
        "3",
        "-filter_threads",
        "2",
        "-ss",
        &start.to_string(),
        "-i",
    ])
    .arg(file)
    .args(["-map", "0:v:0", "-threads", "2"]);
    let scale = if pip {
        "scale=480:540:force_original_aspect_ratio=decrease:force_divisible_by=2"
    } else {
        "scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2"
    };
    if duration == 0. {
        cmd.args([
            "-frames:v",
            "1",
            "-vf",
            if thumbnail { "scale=240:-2" } else { scale },
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
        ]);
    } else {
        cmd.args([
            "-t",
            &duration.max(1. / 24.).to_string(),
            "-map",
            "0:a:0?",
            "-vf",
            &format!("fps=24:round=up,{scale}"),
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libvpx",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-b:v",
            if pip { "400k" } else { "1100k" },
            "-c:a",
            "libopus",
            "-b:a",
            "80k",
            "-f",
            "webm",
        ]);
    }
    let result = cmd
        .arg("pipe:1")
        .output()
        .map_err(|e| format!("无法启动 FFmpeg，{e}"))?;
    if result.status.success() && !result.stdout.is_empty() {
        return Ok(result.stdout);
    }
    Err(format!(
        "无法预览该片段，请检查入点或解码器。{}",
        String::from_utf8_lossy(&result.stderr)
            .chars()
            .take(250)
            .collect::<String>()
    ))
}

#[tauri::command]
pub fn sample_media(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("sample");
    (1..=4)
        .map(|i| {
            let path = dir.join(format!("{i:02}.webp"));
            if !path.is_file() {
                return Err(format!("示例画面不存在，{}", path.display()));
            }
            allow_media(&app, &path)?;
            Ok(path.to_string_lossy().into_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_is_bounded_and_decodable() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("预览.mp4");
        assert!(preview_bytes(&input, 0., 13., false, false).is_err());
        assert!(preview_bytes(&input, -1., 0., false, false).is_err());
        if std::process::Command::new("ffmpeg")
            .arg("-version")
            .output()
            .is_err()
        {
            return;
        }
        let made = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=size=160x90:duration=0.8",
                "-c:v",
                "mpeg4",
            ])
            .arg(&input)
            .status()
            .unwrap();
        assert!(made.success());
        let poster = preview_bytes(&input, 0., 0., true, false).unwrap();
        assert!(poster.starts_with(&[0xff, 0xd8]));
        let frame = preview_bytes(&input, 0., 0., false, false).unwrap();
        assert!(frame.starts_with(&[0xff, 0xd8]) && frame.len() > poster.len());
        let movie = preview_bytes(&input, 0.2, 0.4, false, false).unwrap();
        assert!(movie.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]));
        let overlay = preview_bytes(&input, 0.2, 0.4, false, true).unwrap();
        if std::process::Command::new("ffprobe")
            .arg("-version")
            .output()
            .is_err()
        {
            return;
        }
        let proxy = dir.path().join("画中画.webm");
        std::fs::write(&proxy, overlay).unwrap();
        let info = probe_file(&proxy, Path::new("ffprobe")).unwrap();
        assert_eq!((info.width, info.height), (Some(480), Some(270)));
    }

    const DRAFT: &str = r#"{"title":"未剪完","aspect":"9:16","fps":30,"clips":[],"episode":12}"#;

    #[test]
    fn draft_keeps_extensions_and_malformed_input_preserves_old_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("草稿.json");
        store(&path, DRAFT).unwrap();
        assert!(store(&path, "not json").is_err());
        assert!(store(&path, &DRAFT.replace("{", "{\"agent-cut-project\":99,")).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), DRAFT);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        let next = DRAFT.replace("未剪完", "改标题");
        store(&path, &next).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), next);
    }

    #[test]
    fn pending_open_keeps_previous_save_authorization_until_accepted() {
        let mut selection = ProjectSelection {
            current: Some("a.json".into()),
            pending: Some("b.json".into()),
        };
        assert!(selection.accept(Path::new("c.json")).is_err());
        assert!(authorized_path(&selection.current, "a.json".into()).is_ok());
        assert!(authorized_path(&selection.current, "b.json".into()).is_err());
        selection.accept(Path::new("b.json")).unwrap();
        assert!(authorized_path(&selection.current, "a.json".into()).is_err());
        assert!(authorized_path(&selection.current, "b.json".into()).is_ok());
    }

    #[test]
    fn saving_requires_selected_json() {
        let path = Some(PathBuf::from("a.json"));
        assert!(authorized_path(&None, "a.json".into()).is_err());
        assert!(authorized_path(&path, "b.json".into()).is_err());
        assert_eq!(
            authorized_path(&path, "a.json".into()).unwrap(),
            PathBuf::from("a.json")
        );
        assert!(store(Path::new("video.mp4"), DRAFT).is_err());
    }

    #[test]
    fn browser_projects_resolve_relative_media_and_legacy_music_without_losing_fields() {
        let base = tempfile::tempdir().unwrap();
        let samples = base.path().join("images");
        let raw = r#"{"title":"短片","clips":[{"src":"01.mp4","duration":1,"take":5},{"src":"/sample/02.webp","duration":2}],"bgm":[{"src":"music.mp3","take":3}]}"#;
        let json = resolve_project(raw, base.path(), &samples).unwrap();
        let t = parse_draft(&json).unwrap();
        assert_eq!(Path::new(&t.clips[0].src), base.path().join("01.mp4"));
        assert_eq!(Path::new(&t.clips[1].src), samples.join("02.webp"));
        assert_eq!(
            Path::new(&t.bgm.unwrap().src),
            base.path().join("music.mp3")
        );
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["clips"][0]["take"], 5);
        assert_eq!(value["bgm"]["take"], 3);
        let music = resolve_project(
            &raw.replace("music.mp3", "assets/music/carefree.mp3"),
            base.path(),
            &samples,
        )
        .unwrap();
        assert_eq!(
            Path::new(&parse_draft(&music).unwrap().bgm.unwrap().src),
            base.path().join("music/carefree.mp3")
        );
    }
}
