//! Mobile media picking (Android / iOS).
//!
//! The app never scans the whole photo library. On mobile the user
//! picks files through the OS picker, and only the selected files
//! come back:
//! - Android: `tauri-plugin-dialog` opens `Intent.ACTION_GET_CONTENT`
//!   with `CATEGORY_OPENABLE` — the system picker backed by
//!   MediaStore (see the plugin's `DialogPlugin.kt`).
//! - iOS: the same plugin opens `PHPickerViewController` (PhotoKit)
//!   for images/videos (see the plugin's `DialogPlugin.swift`).
//!
//! Desktop builds have no picker: the command returns an error and
//! the UI tells the user to index a folder with `add_media_root`.
//!
//! Honest limits (see docs/MOBILE.md): the mobile-only branch is
//! compiled only with `cfg(mobile)` and has never been run on a
//! real device. Android can return `content://` URIs instead of
//! filesystem paths; those are copied to the app's private
//! `imports` directory by `copy_mobile_media_to_local` (below)
//! so ffmpeg can read them.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use tauri::Manager;
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

/// Media extensions the picker offers, grouped by kind. The dialog
/// plugin filters by these; anything else cannot be picked.
///
/// Used by the `#[cfg(mobile)]` branch and by tests; on a desktop
/// non-test build nothing references it, so dead_code is silenced
/// instead of deleting API the mobile build needs.
#[allow(dead_code)]
pub const MOBILE_MEDIA_EXTENSIONS: &[&str] = &[
    // video
    "mp4", "mov", "mkv", "webm", "m4v", // image
    "jpg", "jpeg", "png", "webp", "gif", "heic", // audio
    "mp3", "wav", "ogg", "m4a", "flac",
];

/// Whether a file name has an allowed media extension
/// (case-insensitive). Pure function, unit-tested on all platforms.
/// (See the note on `MOBILE_MEDIA_EXTENSIONS` for the allow(dead_code).)
#[allow(dead_code)]
pub fn is_allowed_mobile_media(path: &str) -> bool {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    MOBILE_MEDIA_EXTENSIONS.contains(&ext.as_str())
}

/// One picked file: either a filesystem path the render backend can
/// use directly (`is_path: true`), or a `content://` / `file://`
/// URI (`is_path: false`) that still needs to be copied to a local
/// file before ffmpeg can read it.
#[derive(Debug, Clone, serde::Serialize)]
pub struct PickedMedia {
    pub display: String,
    pub is_path: bool,
}

/// Build a `PickedMedia` from a filesystem path.
/// (See the note on `MOBILE_MEDIA_EXTENSIONS` for the allow(dead_code):
/// only the mobile branch calls this outside tests.)
#[allow(dead_code)]
fn picked_from_path(path: PathBuf) -> PickedMedia {
    PickedMedia {
        display: path.to_string_lossy().into_owned(),
        is_path: true,
    }
}

/// Open the OS picker and return the files the user selected.
/// Empty vec = the user cancelled. Only used on mobile builds.
#[cfg(mobile)]
fn pick_from_os(app: &tauri::AppHandle) -> Result<Vec<PickedMedia>, String> {
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_fs::FilePath;
    // Tauri commands run off the main thread, so the blocking
    // picker is safe here (see the dialog plugin docs).
    let picked = app
        .dialog()
        .file()
        .add_filter("媒体", MOBILE_MEDIA_EXTENSIONS)
        .blocking_pick_files();
    let Some(files) = picked else {
        return Ok(vec![]);
    };
    Ok(files
        .into_iter()
        .map(|f| match f {
            FilePath::Path(p) => picked_from_path(p),
            FilePath::Url(u) => PickedMedia {
                display: u.to_string(),
                is_path: false,
            },
        })
        .collect())
}

/// Mobile entry point for the Tauri command. On desktop this is a
/// plain error: there is no system photo picker to open, and the
/// desktop flow is `add_media_root`.
pub fn pick_mobile_media(app: &tauri::AppHandle) -> Result<Vec<PickedMedia>, String> {
    #[cfg(mobile)]
    {
        pick_from_os(app)
    }
    #[cfg(not(mobile))]
    {
        let _ = app;
        Err(
            "移动端媒体选择仅在 Android / iOS 构建中可用；桌面端请用「添加并索引」选择文件夹。"
                .to_string(),
        )
    }
}

/// A mobile-picked file copied into the app's private `imports`
/// directory, ready for ffmpeg to read.
#[derive(Debug, Clone, serde::Serialize)]
pub struct LocalCopy {
    pub local_path: String,
    pub bytes: u64,
}

/// File name for a copied import: `import-<hash16>.<ext>`.
///
/// The hash is a stable hash of the source URI, so re-picking the
/// same URI overwrites the same local file instead of piling up
/// duplicates. The extension comes from the last URI segment when
/// it is an allowlisted media extension, otherwise `bin` — many
/// `content://` URIs carry no file name at all, and the bytes are
/// copied unchanged, so ffmpeg can still probe the format.
pub fn imported_file_name(source: &str) -> String {
    let last = source.rsplit('/').next().unwrap_or("");
    let last = last.split(['?', '#']).next().unwrap_or("");
    let ext = last
        .rsplit('.')
        .next()
        .filter(|e| *e != last)
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| MOBILE_MEDIA_EXTENSIONS.contains(&e.as_str()))
        .unwrap_or_else(|| "bin".to_string());
    let mut hasher = DefaultHasher::new();
    source.hash(&mut hasher);
    format!("import-{:016x}.{}", hasher.finish(), ext)
}

/// Copy `src` into `dir/file_name` (creating `dir` first) and
/// return the local path plus the byte count. Pure stream copy —
/// a picked video must not be loaded into memory whole.
pub fn copy_stream_to_local(
    dir: &Path,
    file_name: &str,
    src: &mut impl Read,
) -> Result<(PathBuf, u64), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("无法创建导入目录 {}：{e}", dir.display()))?;
    let dest = dir.join(file_name);
    let mut out =
        std::fs::File::create(&dest).map_err(|e| format!("无法写入 {}：{e}", dest.display()))?;
    let bytes =
        std::io::copy(src, &mut out).map_err(|e| format!("复制到 {} 失败：{e}", dest.display()))?;
    Ok((dest, bytes))
}

/// Copy one picked URI (a `content://` / `file://` URI or a plain
/// path, as returned by `pick_mobile_media`) into the app's private
/// `imports` directory and return the local path.
///
/// Reading goes through the fs plugin (`app.fs().open`), which is
/// the documented way to read picked files: on Android it resolves
/// `content://` URIs to a file descriptor via the Kotlin plugin,
/// on iOS it opens `file://` URLs with security-scoped access, on
/// desktop it opens plain paths and `file://` URLs. `content://`
/// on a non-Android build is rejected up front with a clear error
/// instead of surfacing the plugin's generic message.
pub fn copy_mobile_media_to_local(app: &tauri::AppHandle, uri: &str) -> Result<LocalCopy, String> {
    if uri.starts_with("content://") && cfg!(not(target_os = "android")) {
        return Err(
            "content:// 链接只能在 Android 应用内复制到本地；请在 Android 设备上使用手机相册选择。"
                .to_string(),
        );
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法确定应用数据目录：{e}"))?
        .join("imports");
    let file_name = imported_file_name(uri);
    // FilePath::from_str never fails (its error type is Infallible).
    let fp = FilePath::from_str(uri).unwrap_or_else(|e| match e {});
    let mut opts = OpenOptions::new();
    opts.read(true);
    let mut src = app
        .fs()
        .open(fp, opts)
        .map_err(|e| format!("无法打开 {uri}：{e}"))?;
    let (dest, bytes) = copy_stream_to_local(&dir, &file_name, &mut src)?;
    Ok(LocalCopy {
        local_path: dest.to_string_lossy().into_owned(),
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_allowlist_is_case_insensitive() {
        assert!(is_allowed_mobile_media("a.MP4"));
        assert!(is_allowed_mobile_media("dir/b.WebP"));
        assert!(is_allowed_mobile_media("c.heic"));
        assert!(is_allowed_mobile_media("d.FLAC"));
        assert!(!is_allowed_mobile_media("e.txt"));
        assert!(!is_allowed_mobile_media("f.mp4.bak"));
        assert!(!is_allowed_mobile_media("no-extension"));
        assert!(!is_allowed_mobile_media(""));
    }

    #[test]
    fn picked_from_path_keeps_display() {
        let p = picked_from_path(PathBuf::from("/sdcard/DCIM/a.mp4"));
        assert!(p.is_path);
        assert_eq!(p.display, "/sdcard/DCIM/a.mp4");
    }

    #[test]
    fn imported_file_name_keeps_allowed_extension() {
        let name = imported_file_name("content://com.example.provider/media/12/video.MP4");
        assert!(name.starts_with("import-"));
        assert!(name.ends_with(".mp4"), "{name}");
        // Same source maps to the same local file (re-pick overwrites).
        assert_eq!(
            name,
            imported_file_name("content://com.example.provider/media/12/video.MP4")
        );
        assert_ne!(
            name,
            imported_file_name("content://com.example.provider/media/13/video.MP4")
        );
    }

    #[test]
    fn imported_file_name_falls_back_to_bin() {
        // content:// URIs often carry no file name at all.
        let name = imported_file_name(
            "content://com.android.providers.media.documents/document/video%3A42",
        );
        assert!(name.ends_with(".bin"), "{name}");
        // A disallowed extension is not trusted either.
        let txt = imported_file_name("file:///sdcard/notes.txt");
        assert!(txt.ends_with(".bin"), "{txt}");
        // Query strings do not leak into the extension.
        let q = imported_file_name("file:///sdcard/clip.mov?token=abc");
        assert!(q.ends_with(".mov"), "{q}");
    }

    #[test]
    fn copy_stream_to_local_writes_bytes_and_counts() {
        let dir = std::env::temp_dir().join("agent-cut-test-imports");
        let _ = std::fs::remove_dir_all(&dir);
        let data = b"fake video bytes";
        let mut src = std::io::Cursor::new(data.to_vec());
        let (dest, bytes) = copy_stream_to_local(&dir, "import-abc.mp4", &mut src).unwrap();
        assert_eq!(bytes, data.len() as u64);
        assert_eq!(std::fs::read(&dest).unwrap(), data);
        // Same name overwrites instead of duplicating.
        let mut src2 = std::io::Cursor::new(b"short".to_vec());
        let (dest2, bytes2) = copy_stream_to_local(&dir, "import-abc.mp4", &mut src2).unwrap();
        assert_eq!(dest, dest2);
        assert_eq!(bytes2, 5);
        assert_eq!(std::fs::read(&dest).unwrap(), b"short");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
