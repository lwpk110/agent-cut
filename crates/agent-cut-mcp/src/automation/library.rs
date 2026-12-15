//! 命名素材库。快照含完整的画面向量，独立于任务目录和可清理的逐帧缓存。
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use fs4::FileExt;
use ring::digest::{Context, SHA256};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    compose::{is_visual, Visual},
    ensure_dir,
    scenes::{self, Analysis},
    valid_id, vision, Automation, Job, Result,
};

const MAX_FILES: usize = 10_000;
const MAX_SCENES: usize = 50_000;
const VERSION: u32 = 1;
const INVALID: &str = "素材库格式或模型版本不兼容，请用 index_media 重建";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    library_id: String,
    media_dirs: Vec<String>,
    #[serde(default)]
    rebuild: bool,
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
struct Stamp {
    size: u64,
    modified_ns: u128,
    #[cfg(unix)]
    changed: (i64, i64),
}

impl Stamp {
    fn read(path: &Path) -> Result<Self> {
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        let meta = path.metadata().map_err(|_| "素材已移动或不可读取")?;
        Ok(Self {
            size: meta.len(),
            modified_ns: meta
                .modified()
                .ok()
                .and_then(|s| s.duration_since(UNIX_EPOCH).ok())
                .ok_or("无法取得素材修改时间")?
                .as_nanos(),
            #[cfg(unix)]
            changed: (meta.ctime(), meta.ctime_nsec()),
        })
    }
}

#[derive(Serialize, Deserialize)]
struct Source {
    stamp: Stamp,
    digest: String,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Snapshot {
    version: u32,
    revision: String,
    files: BTreeMap<String, Source>,
    assets: BTreeMap<String, Analysis>,
}

impl Snapshot {
    fn empty() -> Self {
        Self {
            version: VERSION,
            revision: vision::REVISION.into(),
            files: BTreeMap::new(),
            assets: BTreeMap::new(),
        }
    }

    fn load(path: &Path) -> Result<Self> {
        if path.is_symlink() || !path.is_file() {
            return Err("未找到素材库，请先执行 index_media".into());
        }
        let input = File::open(path).map_err(|_| "无法读取素材库")?;
        let data: Self =
            serde_json::from_reader(std::io::BufReader::new(input)).map_err(|_| INVALID)?;
        if data.version != VERSION
            || data.revision != vision::REVISION
            || data.files.len() > MAX_FILES
            || data.assets.len() > data.files.len()
            || data.assets.values().any(|asset| {
                asset.scenes.len() > scenes::MAX_SAMPLES
                    || asset.scenes.iter().any(|scene| match asset.duration {
                        Some(len) => {
                            !(scene.start_ms <= scene.sample_ms
                                && scene.sample_ms < scene.end_ms
                                && scene.end_ms <= len)
                        }
                        None => (scene.start_ms, scene.sample_ms, scene.end_ms) != (0, 0, 0),
                    })
            })
            || data.assets.values().map(|a| a.scenes.len()).sum::<usize>() > MAX_SCENES
            || data
                .files
                .values()
                .any(|f| !data.assets.contains_key(&f.digest))
        {
            return Err(INVALID.into());
        }
        Ok(data)
    }

    fn save(&self, path: &Path) -> Result<()> {
        let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())
            .map_err(|_| "无法创建索引快照")?;
        {
            let mut out = std::io::BufWriter::new(temp.as_file_mut());
            serde_json::to_writer(&mut out, self).map_err(|_| "无法写入索引快照")?;
            out.flush().map_err(|_| "无法保存索引快照")?;
        }
        temp.as_file().sync_all().map_err(|_| "无法同步索引快照")?;
        temp.persist(path).map_err(|_| "无法原子发布索引快照")?;
        Ok(())
    }

    // 每份相同内容只保留一个有效路径。若之前的首选被删除，其余副本仍可检索。
    pub fn available<'a>(
        &'a self,
        api: &Automation,
    ) -> (Vec<(&'a str, Visual, &'a Analysis)>, usize) {
        let mut sources = vec![];
        let mut seen = HashSet::new();
        let mut stale = 0;
        for (name, file) in &self.files {
            let Ok(path) = api.local_source(name) else {
                stale += 1;
                continue;
            };
            if Stamp::read(&path).as_ref() != Ok(&file.stamp) {
                stale += 1;
                continue;
            }
            if seen.insert(&file.digest) {
                let asset = &self.assets[&file.digest];
                sources.push((
                    name.as_str(),
                    Visual {
                        path,
                        duration: asset.duration,
                    },
                    asset,
                ));
            }
        }
        (sources, stale)
    }
}

pub(super) fn vector(encoded: &str) -> Result<Vec<f32>> {
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID)?;
    if bytes.len() != 768 * 4 {
        return Err(INVALID.into());
    }
    let data: Vec<_> = bytes
        .chunks_exact(4)
        .map(|p| f32::from_le_bytes(p.try_into().unwrap()))
        .collect();
    if !(0.998..=1.002).contains(&data.iter().map(|v| v * v).sum::<f32>()) {
        return Err(INVALID.into());
    }
    Ok(data)
}

// 快照只存一份紧凑的小端向量，读取时校验长度和范数，后续检索直接用内存中的浮点值。
pub(super) mod embedding {
    use super::*;
    pub fn serialize<S: serde::Serializer>(
        values: &[f32],
        serializer: S,
    ) -> std::result::Result<S::Ok, S::Error> {
        let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
        serializer.serialize_str(&STANDARD.encode(bytes))
    }

    pub fn deserialize<'de, D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> std::result::Result<Vec<f32>, D::Error> {
        let encoded = String::deserialize(deserializer)?;
        vector(&encoded).map_err(serde::de::Error::custom)
    }
}

fn digest(path: &Path) -> Result<String> {
    let mut input = File::open(path).map_err(|_| "无法打开素材")?;
    let mut ctx = Context::new(&SHA256);
    let mut buf = [0; 65536];
    loop {
        let n = input.read(&mut buf).map_err(|_| "读取素材失败")?;
        if n == 0 {
            break;
        }
        ctx.update(&buf[..n]);
    }
    Ok(STANDARD.encode(ctx.finish().as_ref()))
}

fn scan(base: &Path, dir: &Path, names: &mut BTreeSet<String>) -> Result<()> {
    let mut stack = vec![dir.to_owned()];
    while let Some(folder) = stack.pop() {
        for item in fs::read_dir(folder).map_err(|_| "无法读取素材目录")? {
            let item = item.map_err(|_| "读取素材条目失败")?;
            let kind = item.file_type().map_err(|_| "读取素材类型失败")?;
            let path = item.path();
            if kind.is_dir() {
                stack.push(path)
            } else if kind.is_file() && is_visual(&path) {
                let name = path
                    .strip_prefix(base)
                    .ok()
                    .and_then(Path::to_str)
                    .ok_or("素材须位于 media/ 且名称为 UTF-8")?;
                names.insert(name.replace(std::path::MAIN_SEPARATOR, "/"));
                if names.len() > MAX_FILES {
                    return Err("每个库最多索引 10000 个文件，请拆分目录".into());
                }
            }
        }
    }
    Ok(())
}

pub(super) fn automatic_id(dir: &str) -> String {
    let normalized = dir
        .split('/')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    let hash = ring::digest::digest(&SHA256, normalized.as_bytes());
    let suffix: String = hash.as_ref()[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    format!("auto-{suffix}")
}

impl Automation {
    fn library_path(&self, id: &str) -> Result<PathBuf> {
        if !valid_id(id) {
            return Err("library_id 仅允许 1 到 64 位英文字母、数字、下划线和连字符".into());
        }
        let base = self.root.join(".scene-libraries");
        ensure_dir(&base)?;
        let path = base.join(format!("{id}.json"));
        if path.is_symlink() {
            return Err("素材库不能使用符号链接".into());
        }
        Ok(path)
    }

    fn local_source(&self, name: &str) -> Result<PathBuf> {
        let path = self.resolve_input("media", name)?;
        if path != self.root.join("media").join(name) {
            return Err("素材库不接受链接路径".into());
        }
        Ok(path)
    }

    pub(super) fn open_library(&self, id: &str) -> Result<Snapshot> {
        Snapshot::load(&self.library_path(id)?)
    }

    pub(super) fn index_media(&self, job: &Job, args: Value) -> Result<Value> {
        let req: Request =
            serde_json::from_value(args).map_err(|_| "请检查 library_id、media_dirs 和 rebuild")?;
        if req.library_id.starts_with("auto-") {
            return Err("auto- 前缀保留给目录自动建库".into());
        }
        let (_, stats) = self.refresh(job, &req.library_id, &req.media_dirs, req.rebuild)?;
        let mut report = job.report("completed");
        report["library_id"] = json!(req.library_id);
        report["index"] = stats;
        Ok(report)
    }

    pub(super) fn refresh(
        &self,
        job: &Job,
        id: &str,
        dirs: &[String],
        rebuild: bool,
    ) -> Result<(Snapshot, Value)> {
        if !(1..=64).contains(&dirs.len()) || dirs.iter().any(|s| s.trim().is_empty()) {
            return Err("media_dirs 需提供 1 到 64 个 media/ 子目录".into());
        }
        let path = self.library_path(id)?;
        let lock_path = path.with_extension("lock");
        if lock_path.is_symlink() {
            return Err("素材库锁路径无效".into());
        }
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(lock_path)
            .map_err(|_| "无法打开素材库锁")?;
        FileExt::try_lock(&lock).map_err(|_| "该素材库正在更新或文件系统不支持文件锁")?;
        let mut names = BTreeSet::new();
        for dir in dirs {
            let folder = self.local_source(dir)?;
            scan(&self.root.join("media"), &folder, &mut names)?;
        }
        let model = self.vision.as_deref().ok_or(vision::INSTALL)?;
        vision::interpreter(model)?;
        let mut old = if !rebuild && path.exists() {
            match Snapshot::load(&path) {
                // 自动库没有显式重建入口，格式更新后从原目录重新生成。
                Err(error) if id.starts_with("auto-") && error == INVALID => Snapshot::empty(),
                result => result?,
            }
        } else {
            Snapshot::empty()
        };
        let mut next = Snapshot::empty();
        let removed = old.files.keys().filter(|k| !names.contains(*k)).count();
        let mut reused = 0;
        let mut images = Vec::new();
        let mut vectors = vec![];
        let mut analyzed = vec![];
        let mut count = 0;
        let mut frame_count = 0;
        let total = names.len();
        let mut last_update = std::time::Instant::now();
        for (i, name) in names.into_iter().enumerate() {
            if i == 0 || last_update.elapsed() >= std::time::Duration::from_secs(2) {
                job.progress(json!({"stage":"indexing","processed":i,"total":total}))?;
                last_update = std::time::Instant::now();
            }
            let src = self.local_source(&name)?;
            let stamp = Stamp::read(&src)?;
            let key = match old.files.get(&name) {
                Some(file) if file.stamp == stamp => file.digest.clone(),
                _ => digest(&src)?,
            };
            if !next.assets.contains_key(&key) {
                let analysis = if let Some(cached) = old.assets.remove(&key) {
                    reused += 1;
                    cached
                } else {
                    let visual = self.visual(&name).map_err(|e| format!("{name}，{e}"))?;
                    let analysis = scenes::analyze(&visual, |rgb| {
                        frame_count += 1;
                        if frame_count > MAX_SCENES {
                            return Err("素材库超过 50000 个场景采样，请拆分目录".into());
                        }
                        images.push(rgb);
                        if images.len() == 128 {
                            vectors.extend(vision::encode(model, &self.root, &[], &images)?);
                            images.clear();
                        }
                        Ok(())
                    })
                    .map_err(|e| format!("{name}，{e}"))?;
                    analyzed.push(key.clone());
                    analysis
                };
                count += analysis.scenes.len();
                if count > MAX_SCENES {
                    return Err("素材库超过 50000 个场景采样，请拆分目录".into());
                }
                next.assets.insert(key.clone(), analysis);
            }
            if stamp != Stamp::read(&src)? {
                return Err("素材在分析期间发生变化，请完成写入后重试".into());
            }
            next.files.insert(name, Source { stamp, digest: key });
        }
        drop(old);
        if !images.is_empty() {
            vectors.extend(vision::encode(model, &self.root, &[], &images)?);
        }
        let mut encoded = vectors.into_iter();
        for key in &analyzed {
            for scene in &mut next.assets.get_mut(key).unwrap().scenes {
                let vector_data = encoded.next().ok_or(INVALID)?;
                scene.vector = vector(&vector_data)?;
            }
        }
        let stats = write_report(job, id, &next, analyzed.len(), reused, removed)?;
        next.save(&path)?;
        Ok((next, stats))
    }
}

fn write_report(
    job: &Job,
    id: &str,
    snapshot: &Snapshot,
    analyzed: usize,
    reused: usize,
    removed: usize,
) -> Result<Value> {
    let mut dark = 0;
    let mut blurred = 0;
    let mut repeated = 0;
    let mut cuts = 0;
    let mut seen = HashSet::new();
    let mut keys = HashSet::new();
    let mut items = Vec::new();
    for (name, file) in &snapshot.files {
        if !seen.insert(&file.digest) {
            items.push(json!({"media":name,"reason":"duplicate_file"}));
            continue;
        }
        let asset = &snapshot.assets[&file.digest];
        dark += asset.dark;
        blurred += asset.blurred;
        cuts += asset.cuts;
        repeated += asset.repeated;
        let scenes: Vec<_> = asset
            .scenes
            .iter()
            .map(|s| {
                let duplicate = !keys.insert(s.fingerprint);
                repeated += usize::from(duplicate);
                json!({
                    "start_ms":s.start_ms, "end_ms":s.end_ms, "sample_ms":s.sample_ms,
                    "duplicate":duplicate
                })
            })
            .collect();
        items.push(json!({
            "media":name, "duration_ms":asset.duration, "cuts":asset.cuts,
            "dark":asset.dark, "blurred":asset.blurred, "repeated":asset.repeated,
            "scenes":scenes
        }));
    }
    let report = job.dir.join("index.json");
    let mut stats = json!({
        "library_id":id, "files":snapshot.files.len(), "unique_files":seen.len(),
        "analyzed":analyzed, "reused":reused, "removed":removed, "cuts":cuts, "candidates":keys.len(),
        "filtered":{
            "dark":dark, "blurred":blurred, "repeated":repeated,
            "duplicate_files":snapshot.files.len()-seen.len()
        }
    });
    let details = json!({"summary":stats,"items":items});
    fs::write(
        &report,
        serde_json::to_vec_pretty(&details).map_err(|_| "素材明细格式异常")?,
    )
    .map_err(|_| "无法写入素材明细")?;
    stats["report"] = json!(report);
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::super::{
        director::{plan_from_queries, Style},
        scenes::Scene,
    };
    use super::*;
    use tempfile::tempdir;

    fn vector_at(angle: f32) -> Vec<f32> {
        let mut v = vec![0.; 768];
        (v[0], v[1]) = angle.sin_cos();
        v
    }

    fn synthetic_asset(number: usize, v: Vec<f32>) -> Analysis {
        Analysis {
            scenes: vec![Scene {
                start_ms: 0,
                end_ms: 0,
                sample_ms: 0,
                fingerprint: number as u64,
                vector: v,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn directory_aliases_share_an_automatic_library() {
        assert_eq!(automatic_id("a/b"), automatic_id("a//b/"));
        assert_ne!(automatic_id("a/b"), automatic_id("a/c"));
    }

    #[test]
    fn rejects_damaged_embeddings_and_invalid_scene_windows() {
        for invalid in [vec![0.; 768], vec![f32::NAN; 768], vec![1.], vec![1.; 768]] {
            let bytes: Vec<_> = invalid.iter().flat_map(|x| x.to_le_bytes()).collect();
            assert!(vector(&STANDARD.encode(bytes)).is_err());
        }
        let root = tempdir().unwrap();
        let path = root.path().join("bad.json");
        let mut library = Snapshot::empty();
        let mut asset = synthetic_asset(0, vector_at(0.));
        asset.duration = Some(50);
        asset.scenes[0].end_ms = 80;
        library.assets.insert("a".into(), asset);
        library.files.insert(
            "a.png".into(),
            Source {
                digest: "a".into(),
                stamp: Stamp::read(root.path()).unwrap(),
            },
        );
        library.save(&path).unwrap();
        assert_eq!(Snapshot::load(&path).err().unwrap(), INVALID);
        let scene = &mut library.assets.get_mut("a").unwrap().scenes[0];
        scene.end_ms = 50;
        scene.vector.clear();
        library.save(&path).unwrap();
        assert_eq!(Snapshot::load(&path).err().unwrap(), INVALID);
    }

    #[test]
    fn empty_library_reports_every_gap_without_assigning_media() {
        let root = tempdir().unwrap();
        let api = Automation::new(root.path(), None).unwrap();
        let plan = plan_from_queries(
            &api,
            &Snapshot::empty(),
            &["船".into(), "海".into()],
            Style::Balanced,
            -1.,
            &[vector_at(0.), vector_at(1.)],
        )
        .unwrap();
        assert_eq!(plan.gaps, [0, 1]);
        assert!(!plan.summary["ready"].as_bool().unwrap());
        assert_eq!(plan.matches.rows[0]["reason"], "no_usable_scene");
        assert!(plan.matches.selected.is_empty());
    }

    #[test]
    fn index_lock_prevents_overlapping_writers() {
        let root = tempdir().unwrap();
        let api = Automation::new(root.path(), None).unwrap();
        let path = api.library_path("collection").unwrap();
        let lock = File::create(path.with_extension("lock")).unwrap();
        FileExt::try_lock(&lock).unwrap();
        let job = Job {
            id: "writer".into(),
            dir: root.path().to_owned(),
            tool: "index_media".into(),
            lock: None,
        };
        let result = api.refresh(&job, "collection", &["images".into()], false);
        assert!(result.err().unwrap().contains("正在更新"));
        assert!(!path.exists());
    }

    #[test]
    #[ignore = "写入 1 万条合成向量和占位文件，验证快照、文件检查和完整检索"]
    fn search_ten_thousand_distinct_vectors() {
        let root = tempdir().unwrap();
        let api = Automation::new(root.path(), None).unwrap();
        let mut library = Snapshot::empty();
        let path = api.library_path("test").unwrap();
        for i in 0..MAX_FILES {
            let name = format!("{i:05}.webp");
            let file = root.path().join("media").join(&name);
            fs::write(&file, i.to_le_bytes()).unwrap();
            let key = digest(&file).unwrap();
            library.files.insert(
                name,
                Source {
                    stamp: Stamp::read(&file).unwrap(),
                    digest: key.clone(),
                },
            );
            // 以独立单位向量形成一条弧，两端保留间距，避免浮点精度造成并列。
            let angle = if i == MAX_FILES - 1 {
                2.
            } else {
                i as f32 / MAX_FILES as f32
            };
            library
                .assets
                .insert(key, synthetic_asset(i, vector_at(angle)));
        }
        library.save(&path).unwrap();
        drop(library);
        let start = std::time::Instant::now();
        let restored = Snapshot::load(&path).unwrap();
        let loaded = start.elapsed();
        let plan = plan_from_queries(
            &api,
            &restored,
            &["目标".into()],
            Style::Balanced,
            0.95,
            &[vector_at(2.)],
        )
        .unwrap();
        eprintln!(
            "加载并校验 10000 条合成向量 {:?}，含文件复核及选镜共 {:?}",
            loaded,
            start.elapsed()
        );
        assert_eq!(plan.summary["candidates"], MAX_FILES);
        assert_eq!(plan.matches.rows[0]["media"], "09999.webp");
        assert!(plan.gaps.is_empty());
    }
}
