//! 从候选画面中逐句检索。模型只能计算相似度，不能指定任意文件或执行剪辑命令。
use std::{
    env, fs,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::Deserialize;
use serde_json::{json, Value};

use super::{
    compose::{ffmpeg, Visual},
    ensure_dir, Result,
};

pub(super) const MODEL: &str = "siglip2-base-patch16-224";
pub(super) const REVISION: &str = "dedd1e35000301332db9d8d769b3c0f9d5af72ad";
pub(super) const INSTALL: &str = "请先在服务主机执行 python3 scripts/install-vision.py 并重启 MCP";
const WORKER: &str = include_str!("vision.py");

#[derive(Deserialize, Default, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub(super) enum Mode {
    #[default]
    Auto,
    Semantic,
    Ordered,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Frame {
    pub source: usize,
    pub at_ms: usize,
    pub window: Option<(usize, usize)>,
    pub hard_cut: bool,
}

impl Frame {
    pub(super) fn new(source: usize, at_ms: usize) -> Self {
        Self {
            source,
            at_ms,
            window: None,
            hard_cut: false,
        }
    }

    pub(super) fn offset(self, span: usize, duration: usize, len: usize) -> usize {
        // 给末帧预留余量。能容纳完整镜头和溶解时，尽量不切入邻近场景。
        let needed = duration + 40;
        let (start, end) = self
            .window
            .filter(|&(a, b)| b.saturating_sub(a) >= needed)
            .unwrap_or((0, len));
        self.at_ms
            .saturating_sub(span / 2)
            .max(start)
            .min(end.saturating_sub(needed))
    }
}

pub(super) struct Matches {
    pub selected: Vec<Frame>,
    pub rows: Vec<Value>,
    pub sampled_frames: usize,
    pub cached_frames: usize,
}

#[derive(Deserialize)]
struct Inference {
    scores: Vec<Vec<f64>>,
    frame_scores: Vec<Vec<f64>>,
    scene_sizes: Vec<usize>,
    hits: usize,
}

pub(super) fn installation() -> Option<PathBuf> {
    if let Some(root) = env::var_os("AGENT_CUT_VISION_DIR") {
        return Some(PathBuf::from(root));
    }
    let home = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    let root = PathBuf::from(home).join(".local/share/agent-cut/vision-siglip2");
    root.join("ready").is_file().then_some(root)
}

pub(super) fn interpreter(root: &Path) -> Result<PathBuf> {
    let python = root.join(if cfg!(windows) {
        "venv/Scripts/python.exe"
    } else {
        "venv/bin/python"
    });
    if !root.is_absolute()
        || !python.is_file()
        || fs::read_to_string(root.join("ready")).ok().as_deref() != Some(REVISION)
    {
        return Err(INSTALL.into());
    }
    Ok(python)
}

fn timestamps(duration: Option<usize>) -> Vec<usize> {
    let Some(ms) = duration else { return vec![0] };
    // 等距取区间中点，跳过常见的开头和结尾黑场，限制长视频的推理成本。
    let count = ms.div_ceil(2000).clamp(1, 8);
    (0..count)
        .map(|i| ((ms as u128 * (2 * i + 1) as u128) / (2 * count) as u128) as usize)
        .collect()
}

pub(super) fn sample(
    visual: &Visual,
    at_ms: usize,
    end_ms: Option<usize>,
) -> Result<Option<Vec<u8>>> {
    let mut cmd = ffmpeg();
    if at_ms != 0 {
        cmd.args(["-ss", &format!("{:.3}", at_ms as f64 / 1000.0)]);
    }
    let mut filter = String::from("scale=224:224:flags=bilinear");
    if let Some(end_ms) = end_ms {
        filter = format!("trim=end={:.3},{filter}", (end_ms - at_ms) as f64 / 1000.);
    }
    let out = cmd
        .arg("-i")
        .arg(&visual.path)
        .args([
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-vf",
            &filter,
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .map_err(|_| "无法启动 ffmpeg 抽帧")?;
    Ok((out.status.success() && out.stdout.len() == 224 * 224 * 3).then_some(out.stdout))
}

fn run_worker<T: serde::de::DeserializeOwned>(
    model: &Path,
    python: PathBuf,
    mut input: fs::File,
) -> Result<T> {
    input.rewind().map_err(|_| "无法读取视觉模型输入")?;
    let mut output = tempfile::tempfile().map_err(|_| "无法创建视觉模型结果文件")?;
    let mut child = Command::new(python)
        .current_dir(model)
        .env_remove("DASHSCOPE_API_KEY")
        .env("OPENBLAS_NUM_THREADS", "1")
        .args(["-I", "-c", WORKER])
        .stdin(input)
        .stdout(output.try_clone().map_err(|_| "无法读取视觉模型结果")?)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| INSTALL)?;
    let deadline = Instant::now() + Duration::from_secs(180);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => {
                return Err(format!(
                    "视觉模型推理失败，请检查缓存写入权限和模型安装。{INSTALL}"
                ))
            }
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(30)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("视觉模型运行超时或进程异常".into());
            }
        }
    }
    output.rewind().map_err(|_| "无法读取视觉模型结果")?;
    serde_json::from_reader(output.take(2 * 1024 * 1024)).map_err(|_| "视觉模型响应异常".into())
}

pub(super) fn encode(
    model: &Path,
    workdir: &Path,
    lines: &[String],
    images: &[Vec<u8>],
) -> Result<Vec<String>> {
    let python = interpreter(model)?;
    let cache = workdir.join(".vision-cache-v1");
    ensure_dir(&cache)?;
    let mut input = tempfile::tempfile().map_err(|_| "无法创建编码输入")?;
    let mode = if images.is_empty() { "text" } else { "image" };
    writeln!(
        input,
        "{}",
        json!({"lines":lines,"cache":cache,"encode":mode})
    )
    .map_err(|_| "无法准备编码参数")?;
    for rgb in images {
        input
            .write_all(&[0])
            .and_then(|_| input.write_all(rgb))
            .map_err(|_| "无法准备图像编码")?;
    }
    let result: Vec<String> = run_worker(model, python, input)?;
    if result.len() != images.len() + lines.len() {
        return Err("模型返回了不完整的特征向量".into());
    }
    Ok(result)
}

fn infer(
    model: &Path,
    workdir: &Path,
    lines: &[String],
    visuals: &[Visual],
) -> Result<(Vec<Frame>, Inference)> {
    let python = interpreter(model)?;
    let cache = workdir.join(".vision-cache-v1");
    ensure_dir(&cache)?;
    let mut frames = Vec::new();
    // 匿名文件避免在命令行暴露文案，也不必让全部原始帧同时驻留内存。
    let mut input = tempfile::tempfile().map_err(|_| "无法创建视觉模型输入文件")?;
    writeln!(input, "{}", json!({"lines":lines,"cache":cache})).map_err(|_| "无法准备文案")?;
    for (source, visual) in visuals.iter().enumerate() {
        let before = frames.len();
        let mut times = timestamps(visual.duration);
        // 短片最后一个时间戳可能已过末帧。中点全部不可读时尝试片头。
        if times[0] != 0 {
            times.push(0);
        }
        for at_ms in times {
            if at_ms == 0 && frames.len() != before {
                break;
            }
            if let Some(rgb) = sample(visual, at_ms, None)? {
                frames.push(Frame::new(source, at_ms));
                // 每次至多 32 份源素材。只传编号使推理能够区分相邻视频的边界。
                input
                    .write_all(&[source as u8])
                    .and_then(|_| input.write_all(&rgb))
                    .map_err(|_| "无法缓存画面")?;
            }
        }
        if before == frames.len() {
            return Err(format!("第 {} 个素材无法解码画面", source + 1));
        }
    }
    let matrix: Inference = run_worker(model, python, input)?;
    if matrix.hits > frames.len()
        || matrix.scores.len() != lines.len()
        || matrix.frame_scores.len() != lines.len()
        || matrix
            .scores
            .iter()
            .chain(&matrix.frame_scores)
            .any(|row| row.len() != frames.len() || row.iter().any(|v| !(-1.0..=1.0).contains(v)))
    {
        return Err("视觉模型未返回完整的逐句得分".into());
    }
    assign_windows(&mut frames, &matrix.scene_sizes, visuals)?;
    Ok((frames, matrix))
}

fn assign_windows(frames: &mut [Frame], sizes: &[usize], visuals: &[Visual]) -> Result<()> {
    // 抽帧只能估算场景边界，用相邻采样点中间的位置作为剪辑参考。
    let invalid = "视觉模型返回的场景范围无效";
    let mut first = 0;
    for &size in sizes {
        if size == 0 || size > frames.len() - first {
            return Err(invalid.into());
        }
        let end = first + size;
        let source = frames[first].source;
        if frames[end - 1].source != source {
            return Err(invalid.into());
        }
        if size > 1 {
            let length = visuals[source].duration.ok_or(invalid)?;
            let start_ms = if first > 0 && frames[first - 1].source == source {
                frames[first - 1].at_ms.midpoint(frames[first].at_ms)
            } else {
                0
            };
            let end_ms = if end < frames.len() && frames[end].source == source {
                frames[end - 1].at_ms.midpoint(frames[end].at_ms)
            } else {
                length
            };
            for frame in &mut frames[first..end] {
                frame.window = Some((start_ms, end_ms));
            }
        }
        first = end;
    }
    if first != frames.len() {
        return Err(invalid.into());
    }
    Ok(())
}

fn rank(frames: &[Frame], scores: &[f64], frame_scores: &[f64], count: usize) -> Vec<usize> {
    // 每份素材独立竞争，长视频不会仅因抽帧数多而占满候选列表。
    let mut best = vec![None; count];
    for (idx, frame) in frames.iter().enumerate() {
        let peak = &mut best[frame.source];
        if peak.is_none_or(|other| {
            scores[idx] > scores[other]
                || (scores[idx] == scores[other] && frame_scores[idx] > frame_scores[other])
        }) {
            *peak = Some(idx);
        }
    }
    let mut order: Vec<usize> = best.into_iter().flatten().collect();
    order.sort_by(|&a, &b| scores[b].total_cmp(&scores[a]));
    order
}

fn choose(frames: &[Frame], scores: &[Vec<f64>], ranked: &[Vec<usize>]) -> Vec<usize> {
    plan(scores, ranked, |path, idx| {
        let same = |&prev: &usize| {
            frames[prev].source == frames[idx].source
                && frames[prev].at_ms.abs_diff(frames[idx].at_ms) < 1500
        };
        if path.last().is_some_and(same) {
            0.012
        } else if path.iter().any(same) {
            0.007
        } else {
            0.0
        }
    })
}

pub(super) fn plan(
    scores: &[impl AsRef<[f64]>],
    ranked: &[Vec<usize>],
    cost: impl Fn(&[usize], usize) -> f64,
) -> Vec<usize> {
    // 保留多组候选方案，让后面更有把握的句子优先占用同一镜头。
    // 惩罚有上限，明确相关的画面可重复使用，避免为去重硬插无关素材。
    let mut paths = vec![(0.0, Vec::<usize>::new())];
    for (row, order) in scores.iter().zip(ranked) {
        let row = row.as_ref();
        let mut next = Vec::new();
        for (sum, path) in &paths {
            for &idx in order {
                let penalty = cost(path, idx);
                let mut extended = path.clone();
                extended.push(idx);
                next.push((sum + row[idx] - penalty, extended));
            }
        }
        next.sort_by(|a, b| b.0.total_cmp(&a.0));
        next.truncate(32);
        paths = next;
    }
    paths.remove(0).1
}

pub(super) fn match_lines(
    model: Option<&Path>,
    workdir: &Path,
    lines: &[String],
    names: &[String],
    visuals: &[Visual],
) -> Result<Matches> {
    let (frames, matrix) = infer(model.ok_or(INSTALL)?, workdir, lines, visuals)?;
    let ranked: Vec<_> = matrix
        .scores
        .iter()
        .zip(&matrix.frame_scores)
        .map(|(row, raw)| rank(&frames, row, raw, names.len()))
        .collect();
    let choices = choose(&frames, &matrix.scores, &ranked);
    let mut matches = Vec::new();
    for (i, &idx) in choices.iter().enumerate() {
        let frame = frames[idx];
        let row = &matrix.scores[i];
        let alternatives: Vec<_> = ranked[i].iter().copied().filter(|&p| p!=idx).take(2)
            .map(|p| json!({"media":names[frames[p].source],"sample_ms":frames[p].at_ms,"score":row[p]}))
            .collect();
        matches.push(
            json!({"segment":i,"text":lines[i],"media":names[frame.source],"sample_ms":frame.at_ms,
            "score":row[idx],"alternatives":alternatives,
            "reason":if ranked[i][0]==idx {"best_match"} else {"diversity"}}),
        );
    }
    Ok(Matches {
        selected: choices.into_iter().map(|p| frames[p]).collect(),
        rows: matches,
        sampled_frames: frames.len(),
        cached_frames: matrix.hits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_centers_are_bounded_even_for_long_videos() {
        assert_eq!(timestamps(None), [0]);
        assert_eq!(timestamps(Some(1)), [0]);
        assert_eq!(timestamps(Some(8000)), [1000, 3000, 5000, 7000]);
        let long = timestamps(Some(600_000));
        assert_eq!(long.len(), 8);
        assert_eq!(long[0], 37_500);
        assert_eq!(long[7], 562_500);
    }

    #[test]
    fn dissolve_stays_within_the_estimated_scene_when_it_fits() {
        let visuals = [Visual {
            path: "b.mp4".into(),
            duration: Some(8000),
        }];
        let mut frames = [1000, 3000, 5000, 7000].map(|ms| Frame::new(0, ms));
        assign_windows(&mut frames, &[2, 2], &visuals).unwrap();
        assert_eq!(frames[1].offset(2300, 2600, 8000), 1360);
        assert_eq!(frames[2].offset(2300, 2600, 8000), 4000);
        assert_eq!(frames[1].offset(5000, 5300, 8000), 500);
        assert!(assign_windows(&mut frames, &[2, 3], &visuals).is_err());
    }

    #[test]
    fn one_peak_per_file_and_different_times_in_the_same_video() {
        let frames = [Frame::new(0, 1000), Frame::new(0, 7000), Frame::new(1, 0)];
        let scores = [vec![0.10, 0.12, 0.115], vec![0.13, 0.09, 0.125]];
        let ranked: Vec<_> = scores
            .iter()
            .map(|row| rank(&frames, row, row, 2))
            .collect();
        assert_eq!(ranked, [vec![1, 2], vec![0, 2]]);
        assert_eq!(
            rank(&frames, &[0.11, 0.11, 0.09], &[0.10, 0.12, 0.09], 2),
            [1, 2]
        );
        assert_eq!(choose(&frames, &scores, &ranked), [1, 0]);
    }

    #[test]
    fn near_ties_reserve_stronger_matches_but_reuse_clear_winners() {
        let frames = [Frame::new(0, 0), Frame::new(1, 0)];
        let scores = [vec![0.11, 0.108], vec![0.13, 0.04], vec![0.115, 0.045]];
        let ranked: Vec<_> = scores
            .iter()
            .map(|row| rank(&frames, row, row, 2))
            .collect();
        assert_eq!(choose(&frames, &scores, &ranked), [1, 0, 0]);
    }
}
