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
    /// Parse the kind names used by the MCP / Tauri APIs:
    /// `"video"`, `"image"`, `"audio"`. Anything else is
    /// `None`; `Unknown` is never a search filter.
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "video" => Some(MediaKind::Video),
            "image" => Some(MediaKind::Image),
            "audio" => Some(MediaKind::Audio),
            _ => None,
        }
    }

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

/// What one indexing run did. Returned so callers (MCP,
/// Tauri) can tell the user what was scanned and what was
/// skipped, instead of failing silently.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct IndexReport {
    /// Media files newly added to the index in this run.
    pub indexed: usize,
    /// Total items in the index after this run.
    pub total_items: usize,
    /// Roots that were skipped because they are missing or
    /// not a directory. Nothing outside `roots` is ever scanned.
    pub skipped_roots: Vec<PathBuf>,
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

    /// Add a root (deduped) and index it. Convenience wrapper
    /// for the common "user picked a folder" flow.
    pub fn add_root_and_index(&mut self, root: PathBuf) -> IndexReport {
        self.add_root(root);
        self.index_roots()
    }

    /// Walk every added root, recursively, and index the media
    /// files found there. Only files whose extension classifies
    /// as video / image / audio are indexed; anything else is
    /// ignored. Indexing is idempotent: re-scanning the same
    /// roots adds no duplicates. A root that is missing or not
    /// a directory is skipped and reported in
    /// [`IndexReport::skipped_roots`]; it is never an error.
    /// No path outside `roots` is read. Files are classified
    /// by extension only and never opened or probed here.
    pub fn index_roots(&mut self) -> IndexReport {
        let mut report = IndexReport::default();
        for root in self.roots.clone() {
            if !root.is_dir() {
                report.skipped_roots.push(root);
                continue;
            }
            let before = self.items.len();
            collect_media(&root, &mut self.items);
            report.indexed += self.items.len() - before;
        }
        self.items.sort_by(|a, b| a.path.cmp(&b.path));
        report.total_items = self.items.len();
        report
    }

    /// Index one file the user chose (a picked photo, a copied
    /// import, a single clip). The file must exist and classify
    /// as video / image / audio by extension; anything else is
    /// an error, not a silent skip — the caller chose this one
    /// file on purpose, so a wrong type must be reported, not
    /// hidden. Indexing is idempotent: adding a path that is
    /// already indexed returns the existing item with
    /// `added = false` and changes nothing. `size_bytes` is
    /// filled from the filesystem when readable.
    ///
    /// Returns `(item, added)`.
    pub fn add_file(&mut self, path: PathBuf) -> Result<(MediaItem, bool), String> {
        if !path.is_file() {
            return Err(format!("不是已存在的文件，无法索引: {}", path.display()));
        }
        let mut item = MediaItem::new(path);
        if item.kind == MediaKind::Unknown {
            return Err(format!(
                "无法识别为视频 / 图片 / 音频，无法索引: {}",
                item.path.display()
            ));
        }
        if let Some(existing) = self.items.iter().find(|i| i.path == item.path) {
            return Ok((existing.clone(), false));
        }
        if let Ok(meta) = std::fs::metadata(&item.path) {
            item.size_bytes = Some(meta.len());
        }
        self.items.push(item.clone());
        self.items.sort_by(|a, b| a.path.cmp(&b.path));
        Ok((item, true))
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

/// Recursively collect media files under `dir` into `items`.
///
/// Only files whose extension classifies as video / image /
/// audio are added, and only once per path. Unreadable
/// directories or entries are skipped silently: indexing a
/// user folder must not fail because one subfolder is
/// unreadable. Symlinks are not followed.
fn collect_media(dir: &std::path::Path, items: &mut Vec<MediaItem>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        if file_type.is_dir() {
            collect_media(&path, items);
        } else if file_type.is_file() {
            let item = MediaItem::new(path);
            if item.kind != MediaKind::Unknown && !items.iter().any(|i| i.path == item.path) {
                items.push(item);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_from_name_parses_api_names() {
        assert_eq!(MediaKind::from_name("video"), Some(MediaKind::Video));
        assert_eq!(MediaKind::from_name("image"), Some(MediaKind::Image));
        assert_eq!(MediaKind::from_name("audio"), Some(MediaKind::Audio));
        assert_eq!(MediaKind::from_name("pdf"), None);
        assert_eq!(MediaKind::from_name("Video"), None);
        assert_eq!(MediaKind::from_name("unknown"), None);
    }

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

    fn media_tree(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("agent-cut-media-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("sub")).unwrap();
        for rel in ["a.mp4", "sub/b.WEBP", "sub/c.mp3", "d.txt", "sub/e"] {
            std::fs::write(root.join(rel), b"").unwrap();
        }
        root
    }

    #[test]
    fn index_scans_nested_dirs_and_skips_non_media() {
        let root = media_tree("nested");
        let mut lib = MediaLibrary::new();
        lib.add_root(root.clone());
        let report = lib.index_roots();
        assert_eq!(report.indexed, 3, "only mp4/webp/mp3 are media");
        assert_eq!(report.total_items, 3);
        assert!(report.skipped_roots.is_empty());
        // Search now finds the real files, case-insensitively.
        assert_eq!(lib.search("").len(), 3);
        assert_eq!(lib.search("B").len(), 1);
        assert_eq!(lib.search("a.mp4").len(), 1);
        assert_eq!(lib.videos().len(), 1);
        assert_eq!(lib.images().len(), 1);
        assert_eq!(lib.audio().len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn index_skips_missing_root_and_reports_it() {
        let mut lib = MediaLibrary::new();
        lib.add_root(PathBuf::from("/does/not/exist/agent-cut-test"));
        let report = lib.index_roots();
        assert_eq!(report.indexed, 0);
        assert_eq!(report.total_items, 0);
        assert_eq!(report.skipped_roots.len(), 1);
        assert_eq!(lib.search("").len(), 0);
    }

    #[test]
    fn index_is_idempotent_and_only_scans_added_roots() {
        let root = media_tree("idem");
        let mut lib = MediaLibrary::new();
        lib.add_root(root.clone());
        let first = lib.index_roots();
        let second = lib.index_roots();
        assert_eq!(first.indexed, 3);
        assert_eq!(second.indexed, 0, "re-scan must add no duplicates");
        assert_eq!(second.total_items, 3);
        // A file outside the added roots is never indexed.
        let outside =
            std::env::temp_dir().join(format!("agent-cut-media-outside-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&outside);
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("hidden.mp4"), b"").unwrap();
        let third = lib.index_roots();
        assert_eq!(third.total_items, 3);
        assert_eq!(lib.search("hidden").len(), 0);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn add_root_and_index_indexes_new_root() {
        let root = media_tree("addroot");
        let mut lib = MediaLibrary::new();
        let report = lib.add_root_and_index(root.clone());
        assert_eq!(report.indexed, 3);
        assert_eq!(lib.roots.len(), 1);
        // Adding the same root again dedups and adds nothing.
        let again = lib.add_root_and_index(root.clone());
        assert_eq!(lib.roots.len(), 1);
        assert_eq!(again.indexed, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn add_file_indexes_one_file_with_size_and_dedups() {
        let root = media_tree("addfile");
        let file = root.join("a.mp4");
        std::fs::write(&file, b"12345").unwrap();
        let mut lib = MediaLibrary::new();
        let (item, added) = lib.add_file(file.clone()).unwrap();
        assert!(added);
        assert_eq!(item.kind, MediaKind::Video);
        assert_eq!(item.size_bytes, Some(5));
        assert_eq!(lib.items.len(), 1);
        // Adding the same file again returns the existing item.
        let (again, added2) = lib.add_file(file.clone()).unwrap();
        assert!(!added2);
        assert_eq!(again.path, file);
        assert_eq!(lib.items.len(), 1);
        // Searchable right away.
        assert_eq!(lib.search("a.mp4").len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn add_file_rejects_missing_dir_and_unknown_type() {
        let mut lib = MediaLibrary::new();
        assert!(lib
            .add_file(PathBuf::from("/does/not/exist/agent-cut-test.mp4"))
            .is_err());
        let root = media_tree("addfile-bad");
        assert!(
            lib.add_file(root.clone()).is_err(),
            "a directory is not a file"
        );
        let txt = root.join("d.txt");
        let err = lib.add_file(txt).unwrap_err();
        assert!(err.contains("无法识别"), "error was: {err}");
        assert_eq!(lib.items.len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }
}
