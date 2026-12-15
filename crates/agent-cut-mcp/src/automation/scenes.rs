//! 只在入库时解码素材，保留每个硬切区间，便于渲染时精确限制取材范围。
use super::{
    compose::{ffmpeg, Visual},
    vision, Result,
};
use serde::{Deserialize, Serialize};

pub(super) const MAX_SAMPLES: usize = 4096;
const SAMPLE_SPAN: usize = 6000;

#[derive(Serialize, Deserialize)]
pub(super) struct Scene {
    pub start_ms: usize,
    pub end_ms: usize,
    pub sample_ms: usize,
    pub fingerprint: u64,
    #[serde(with = "super::library::embedding")]
    pub vector: Vec<f32>,
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Analysis {
    pub duration: Option<usize>,
    pub cuts: usize,
    pub dark: usize,
    pub blurred: usize,
    pub repeated: usize,
    pub scenes: Vec<Scene>,
}

fn boundaries(visual: &Visual, duration: usize) -> Result<Vec<usize>> {
    let filter = concat!(
        "setpts=PTS-STARTPTS,scale=160:90:flags=area,format=yuv420p,",
        "scdet=threshold=6:sc_pass=1,metadata=mode=print:key=lavfi.scd.time:file=-"
    );
    let result = ffmpeg()
        .arg("-i")
        .arg(&visual.path)
        .args([
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-vf",
            filter,
            "-frames:v",
            &(MAX_SAMPLES + 1).to_string(),
            "-f",
            "null",
            "-",
        ])
        .output()
        .map_err(|_| "无法启动 FFmpeg 场景检测")?;
    if !result.status.success() {
        return Err("场景检测失败，请检查视频和 FFmpeg 的 scdet 滤镜".into());
    }
    let mut times = vec![0];
    for line in String::from_utf8_lossy(&result.stdout).lines() {
        if let Some(t) = line.strip_prefix("lavfi.scd.time=") {
            let time =
                (t.trim().parse::<f64>().map_err(|_| "场景时间格式异常")? * 1000.).round() as usize;
            if time > *times.last().unwrap() && time < duration {
                times.push(time);
            }
        }
    }
    times.push(duration);
    Ok(times)
}

#[derive(Debug, PartialEq)]
enum Quality {
    Dark,
    Blurred,
    Good(u64),
}

fn quality(rgb: &[u8]) -> Quality {
    // 统一在 224 像素上测量，避免不同原始分辨率导致清晰度阈值不一致。
    let mut gray = Vec::with_capacity(224 * 224);
    let mut color = [0u64; 3];
    let mut grid = [0i64; 64];
    for (i, p) in rgb.chunks_exact(3).enumerate() {
        for c in 0..3 {
            color[c] += p[c] as u64;
        }
        let y = (77 * p[0] as i32 + 150 * p[1] as i32 + 29 * p[2] as i32) >> 8;
        gray.push(y);
        grid[(i / 224 / 28) * 8 + i % 224 / 28] += y as i64;
    }
    let sum = grid.iter().sum::<i64>();
    if sum < 9 * 224 * 224 {
        return Quality::Dark;
    }
    let mut energy = 0i64;
    for y in 1..223 {
        for x in 1..223 {
            let i = y * 224 + x;
            let lap = gray[i - 1] + gray[i + 1] + gray[i - 224] + gray[i + 224] - 4 * gray[i];
            energy += i64::from(lap).pow(2);
        }
    }
    if energy < 16 * 222 * 222 {
        return Quality::Blurred;
    }
    // 明暗结构与粗粒度颜色共同去重，避免相同构图的昼夜镜头相互覆盖。
    let mut key = 0u64;
    for cell in grid {
        key = (key << 1) | u64::from(cell * 64 > sum);
    }
    for channel in color {
        key = key.rotate_left(5) ^ (channel / (224 * 224 * 16));
    }
    Quality::Good(key)
}

pub(super) fn analyze(
    visual: &Visual,
    mut accept: impl FnMut(Vec<u8>) -> Result<()>,
) -> Result<Analysis> {
    let mut analysis = Analysis {
        duration: visual.duration,
        ..Default::default()
    };
    let times = match visual.duration {
        Some(ms) => boundaries(visual, ms)?,
        None => vec![0, 0],
    };
    analysis.cuts = times.len() - 2;
    let samples = |b: &[usize]| (b[1] - b[0]).div_ceil(SAMPLE_SPAN).max(1);
    if times.windows(2).map(samples).sum::<usize>() > MAX_SAMPLES {
        return Err("单个视频超过 4096 个采样区间，请拆分后入库".into());
    }
    for b in times.windows(2) {
        let (start, end) = (b[0], b[1]);
        let span = end - start;
        let count = samples(b);
        for i in 0..count {
            let at = start + span * (2 * i + 1) / (2 * count);
            // 低帧率或单帧场景的中点可能已经晚于最后一帧，不能借用下一场景的画面。
            let limit = visual.duration.map(|_| end);
            let (at, rgb) = match vision::sample(visual, at, limit)? {
                Some(rgb) => (at, rgb),
                None if at != start => (
                    start,
                    vision::sample(visual, start, limit)?.ok_or("场景首帧无法解码")?,
                ),
                None => return Err("场景代表帧无法解码".into()),
            };
            let fingerprint = match quality(&rgb) {
                Quality::Dark => {
                    analysis.dark += 1;
                    continue;
                }
                Quality::Blurred => {
                    analysis.blurred += 1;
                    continue;
                }
                Quality::Good(key) => key,
            };
            if analysis
                .scenes
                .last()
                .is_some_and(|s| s.start_ms == start && s.fingerprint == fingerprint)
            {
                analysis.repeated += 1;
                continue;
            }
            accept(rgb)?;
            analysis.scenes.push(Scene {
                start_ms: start,
                end_ms: end,
                sample_ms: at,
                fingerprint,
                vector: Vec::new(),
            });
        }
    }
    Ok(analysis)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_black_and_soft_frames_but_preserves_edges() {
        assert_eq!(quality(&vec![0; 224 * 224 * 3]), Quality::Dark);
        let mut pixels = vec![0; 224 * 224 * 3];
        for (i, p) in pixels.chunks_exact_mut(3).enumerate() {
            p.fill((i % 224) as u8);
        }
        assert_eq!(quality(&pixels), Quality::Blurred);
        for (i, p) in pixels.chunks_exact_mut(3).enumerate() {
            p.fill(if i % 224 < 112 { 10 } else { 200 });
        }
        assert!(matches!(quality(&pixels), Quality::Good(_)));
    }
}
