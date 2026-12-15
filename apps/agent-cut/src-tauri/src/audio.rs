//! WebView 只拿到当前可见区间的峰值或一段试听音频，避免传输整份原片。
use agent_cut_core::media::MediaKind;
use std::path::Path;
use std::process::Command;
use tauri::{AppHandle, Manager};

fn check_source(app: &AppHandle, path: &Path) -> Result<(), String> {
    if !path.is_file()
        || !app.asset_protocol_scope().is_allowed(path)
        || !matches!(
            MediaKind::from_path(&path.to_string_lossy()),
            MediaKind::Video | MediaKind::Audio
        )
    {
        return Err("请先导入音视频素材".into());
    }
    Ok(())
}

fn decode(
    path: &Path,
    start: f64,
    duration: f64,
    peaks: bool,
    repeat: bool,
) -> Result<Vec<u8>, String> {
    if !start.is_finite()
        || start < 0.
        || !duration.is_finite()
        || duration <= 0.
        || duration > if peaks { 60. } else { 12. }
    {
        return Err("音频预览区间无效".into());
    }
    let mut ffmpeg = Command::new("ffmpeg");
    ffmpeg.args(["-v", "error", "-nostdin", "-protocol_whitelist", "file"]);
    let seek = start.to_string();
    if repeat {
        // 在输入端定位会把循环起点一起改掉，首轮以后必须从原曲开头播放。
        ffmpeg
            .args(["-stream_loop", "-1", "-i"])
            .arg(path)
            .args(["-ss", &seek]);
    } else {
        ffmpeg.args(["-ss", &seek, "-i"]).arg(path);
    }
    ffmpeg.args([
        "-t",
        &duration.to_string(),
        "-vn",
        "-map",
        "0:a:0",
        "-ac",
        "2",
    ]);
    if peaks {
        ffmpeg.args(["-ar", "16000", "-f", "s16le"]);
    } else {
        ffmpeg.args(["-c:a", "libopus", "-b:a", "112k", "-f", "ogg"]);
    }
    let out = ffmpeg.arg("pipe:1").output().map_err(|e| e.to_string())?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err("该区间没有可解码的音频".into());
    }
    if !peaks {
        return Ok(out.stdout);
    }
    // 每 5 ms 取左右声道绝对峰值，反相的双声道不能互相抵消。
    Ok(out
        .stdout
        .chunks(80 * 4)
        .map(|block| {
            let peak = block
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&s| i16::from_le_bytes(s).unsigned_abs())
                .max()
                .unwrap_or(0);
            (peak.min(32767) >> 7) as u8
        })
        .collect())
}

#[tauri::command]
pub async fn waveform_peaks(
    app: AppHandle,
    path: String,
    start: f64,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        check_source(&app, file)?;
        decode(file, start, 60., true, false).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_audio(
    app: AppHandle,
    path: String,
    start: f64,
    duration: f64,
    repeat: bool,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        check_source(&app, file)?;
        decode(file, start, duration, false, repeat).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peaks_are_bounded_and_preserve_silence_and_source_offset() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("原声.wav");
        assert!(decode(&path, 0., 61., true, false).is_err());
        assert!(decode(&path, -1., 1., true, false).is_err());
        assert!(decode(&path, 0., 13., false, true).is_err());
        if Command::new("ffmpeg").arg("-version").output().is_err() {
            return;
        }
        let made = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=d=1,adelay=1000,pan=stereo|c0=c0|c1=-1*c0",
            ])
            .arg(&path)
            .status()
            .unwrap();
        assert!(made.success());
        let full = decode(&path, 0., 60., true, false).unwrap();
        assert_eq!(full.len(), 400);
        assert!(full[..195].iter().all(|v| *v == 0));
        assert!(full[205..].iter().all(|v| *v >= 30));
        let tail = decode(&path, 1.2, 0.5, true, false).unwrap();
        assert_eq!(tail.len(), 100);
        assert!(tail[0] >= 30);
        let audio = decode(&path, 1.5, 2., false, true).unwrap();
        assert!(audio.starts_with(b"OggS"));
        let encoded = dir.path().join("循环.ogg");
        std::fs::write(&encoded, audio).unwrap();
        let looped = decode(&encoded, 0., 60., true, false).unwrap();
        // 从原片第 1.5 秒开始，0.5 秒后应折返到 1 秒静音，再接回信号。
        assert!((399..=401).contains(&looped.len()));
        assert!(looped[10..90].iter().all(|p| *p > 15));
        assert!(looped[110..290].iter().all(|p| *p < 2));
        assert!(looped[310..390].iter().all(|p| *p > 15));
    }
}
