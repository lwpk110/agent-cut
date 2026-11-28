use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// What kind of media a file is, decided by extension only.
/// No file is opened or probed here; probing is the caller's job
/// (ffprobe) and only runs on files the user selected.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Video,
    Image,
    Audio,
    Unknown,
}

impl MediaKind {
    pub fn from_path(path: &str) -> Self {
        let lower = path.to_ascii_lowercase();
        if lower.ends_with(".mp4")
            || lower.ends_with(".mov")
            || lower.ends_with(".mkv")
            || lower.ends_with(".webm")
        {
            MediaKind::Video
        } else if lower.ends_with(".png")
            || lower.ends_with(".jpg")
            || lower.ends_with(".jpeg")
            || lower.ends_with(".webp")
            || lower.ends_with(".gif")
        {
            MediaKind::Image
        } else if lower.ends_with(".mp3")
            || lower.ends_with(".wav")
            || lower.ends_with(".aac")
            || lower.ends_with(".flac")
            || lower.ends_with(".ogg")
            || lower.ends_with(".m4a")
        {
            MediaKind::Audio
        } else {
            MediaKind::Unknown
        }
    }
}

/// One indexed media file. The index lives locally only.
/// It stores paths and probe metadata, never file bytes and
/// never uploads anything.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaItem {
    pub path: PathBuf,
    pub kind: MediaKind,
    /// File size in bytes, when known.
    pub size_bytes: Option<u64>,
    /// Probe result from ffprobe, filled in by the caller.
    pub probe: Option<ProbeInfo>,
}

impl MediaItem {
    pub fn new(path: PathBuf) -> Self {
        let kind = MediaKind::from_path(&path.to_string_lossy());
        Self {
            path,
            kind,
            size_bytes: None,
            probe: None,
        }
    }
}

/// Minimal ffprobe-shaped metadata. The Rust core does not
/// run ffprobe itself in V1; the Tauri layer fills this in
/// from `ffprobe -show_format -show_streams` output.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbeInfo {
    pub duration_secs: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub codec_name: Option<String>,
    pub has_audio: bool,
}

/// A local media library: a list of folders the user chose,
/// plus the index built from them. Nothing leaves the device.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MediaLibrary {
    /// Folders the user explicitly added. No folder is scanned
    /// without the user adding it first.
    pub roots: Vec<PathBuf>,
    pub items: Vec<MediaItem>,
}

impl MediaLibrary {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add_root(&mut self, root: PathBuf) {
        if !self.roots.contains(&root) {
            self.roots.push(root);
        }
    }

    /// Filter the local index by a case-insensitive substring
    /// over the file name. Pure in-memory search, no network.
    pub fn search(&self, query: &str) -> Vec<&MediaItem> {
        let q = query.to_lowercase();
        self.items
            .iter()
            .filter(|item| {
                item.path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_lowercase().contains(&q))
                    .unwrap_or(false)
            })
            .collect()
    }

    pub fn videos(&self) -> Vec<&MediaItem> {
        self.items
            .iter()
            .filter(|i| i.kind == MediaKind::Video)
            .collect()
    }

    pub fn images(&self) -> Vec<&MediaItem> {
        self.items
            .iter()
            .filter(|i| i.kind == MediaKind::Image)
            .collect()
    }

    pub fn audio(&self) -> Vec<&MediaItem> {
        self.items
            .iter()
            .filter(|i| i.kind == MediaKind::Audio)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_by_extension() {
        assert_eq!(MediaKind::from_path("a.mp4"), MediaKind::Video);
        assert_eq!(MediaKind::from_path("b.webp"), MediaKind::Image);
        assert_eq!(MediaKind::from_path("c.mp3"), MediaKind::Audio);
        assert_eq!(MediaKind::from_path("d.txt"), MediaKind::Unknown);
    }

    #[test]
    fn search_is_local_and_case_insensitive() {
        let mut lib = MediaLibrary::new();
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/青溪雪夜.webp")));
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/other.mp4")));
        assert_eq!(lib.search("青溪").len(), 1);
        assert_eq!(lib.search("OTHER").len(), 1);
    }

    #[test]
    fn kind_by_extension_is_case_insensitive() {
        assert_eq!(MediaKind::from_path("A.MP4"), MediaKind::Video);
        assert_eq!(MediaKind::from_path("B.WEBP"), MediaKind::Image);
        assert_eq!(MediaKind::from_path("C.MP3"), MediaKind::Audio);
        assert_eq!(MediaKind::from_path("D.JPG"), MediaKind::Image);
    }

    #[test]
    fn search_empty_query_returns_all() {
        let mut lib = MediaLibrary::new();
        lib.items.push(MediaItem::new(PathBuf::from("/x/a.mp4")));
        lib.items.push(MediaItem::new(PathBuf::from("/x/b.webp")));
        assert_eq!(lib.search("").len(), 2);
        let empty = MediaLibrary::new();
        assert_eq!(empty.search("a").len(), 0);
    }

    #[test]
    fn missing_path_does_not_panic_and_stays_unprobed() {
        // MediaItem::new never touches the filesystem: it only
        // classifies by extension, so a missing path is safe.
        let item = MediaItem::new(PathBuf::from("/does/not/exist/clip.MP4"));
        assert_eq!(item.kind, MediaKind::Video);
        assert_eq!(item.size_bytes, None);
        assert!(item.probe.is_none());
    }

    #[test]
    fn add_root_dedups() {
        let mut lib = MediaLibrary::new();
        lib.add_root(PathBuf::from("/x"));
        lib.add_root(PathBuf::from("/x"));
        assert_eq!(lib.roots.len(), 1);
    }
}
