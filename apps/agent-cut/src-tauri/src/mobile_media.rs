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
//! filesystem paths; those are reported as `is_path: false` and
//! still need a copy-to-local step before ffmpeg can read them.

use std::path::PathBuf;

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
}
