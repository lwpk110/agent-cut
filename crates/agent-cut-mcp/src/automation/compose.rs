//! 每段以音频采样数为准，所有时间点从累计采样数转换，避免逐段舍入误差。
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use agent_cut_core::{
    media::MediaKind,
    render_exec::{probe_file, render},
    timeline::Timeline,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::{
    bailian::{valid_voice, DEFAULT_VOICE, MODEL, SAMPLE_RATE},
    director::{self, Style},
    library,
    vision::{self, Frame, Mode},
    Automation, Job, Result,
};

const MAX_SECONDS: usize = 600;
const BYTES_PER_SECOND: usize = SAMPLE_RATE * 2;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    script: String,
    voice: Option<String>,
    rate: Option<f64>,
    instruction: Option<String>,
    media: Option<Vec<String>>,
    media_dir: Option<String>,
    match_mode: Option<Mode>,
    library_id: Option<String>,
    style: Option<Style>,
    min_score: Option<f64>,
    aspect: Option<String>,
    bgm: Option<String>,
    transition_ms: Option<usize>,
    narration: Option<String>,
    narration_job_id: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Timing {
    lines: Vec<String>,
    ends: Vec<usize>,
    estimated: bool,
}

pub(super) struct Visual {
    pub path: PathBuf,
    pub duration: Option<usize>,
}

pub(super) fn ffmpeg() -> Command {
    let mut cmd = Command::new("ffmpeg");
    cmd.env_remove("DASHSCOPE_API_KEY").args([
        "-nostdin",
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
    ]);
    cmd
}

fn decode(path: &Path, max_secs: usize) -> Result<Vec<u8>> {
    let out = ffmpeg()
        .arg("-i")
        .arg(path)
        .args([
            "-t",
            &(max_secs + 1).to_string(),
            "-map",
            "0:a:0",
            "-ac",
            "1",
            "-ar",
            &SAMPLE_RATE.to_string(),
            "-f",
            "s16le",
            "pipe:1",
        ])
        .output()
        .map_err(|_| "无法启动 ffmpeg")?;
    if !out.status.success()
        || out.stdout.is_empty()
        || out.stdout.len() > max_secs * BYTES_PER_SECOND
    {
        return Err(format!("音频无法解码或时长超过 {max_secs} 秒"));
    }
    Ok(out.stdout)
}

fn wave(pcm: &[u8]) -> Vec<u8> {
    let mut wav = Vec::with_capacity(pcm.len() + 44);
    wav.extend(b"RIFF");
    wav.extend((pcm.len() as u32 + 36).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    wav.extend((SAMPLE_RATE as u32).to_le_bytes());
    wav.extend((BYTES_PER_SECOND as u32).to_le_bytes());
    wav.extend(b"\x02\0\x10\0data");
    wav.extend((pcm.len() as u32).to_le_bytes());
    wav.extend(pcm);
    wav
}

pub(super) fn sample(path: &Path) -> Result<Vec<u8>> {
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "wav" | "mp3" | "m4a")
        || path.metadata().map_err(|_| "样音不可读")?.len() > 10_000_000
    {
        return Err("样音仅支持不超过 10 MB 的 WAV、MP3 或 M4A".into());
    }
    // 重编码仅保留单声道音频，不把原文件的元数据或封面一并交给云端。
    let pcm = decode(path, 60)?;
    if pcm.len() < 5 * BYTES_PER_SECOND {
        return Err("样音须至少 5 秒".into());
    }
    Ok(wave(&pcm))
}

fn sentences(text: &str) -> Result<Vec<String>> {
    if !(1..=1200).contains(&text.chars().count()) {
        return Err("script 须为 1 到 1200 字".into());
    }
    let mut parts = Vec::new();
    let mut buf = String::new();
    let mut end = false;
    for ch in text.chars() {
        if (end && !"。！？!?….”’」』）\"".contains(ch)) || buf.chars().count() >= 60 || ch == '\n'
        {
            if !buf.trim().is_empty() {
                parts.push(buf.trim().to_owned());
            }
            buf.clear();
            end = false;
        }
        if ch != '\n' && ch != '\r' {
            buf.push(ch);
            end |= "。！？!?；;".contains(ch)
                || (ch == '.' && !buf[..buf.len() - 1].ends_with(|c: char| c.is_ascii_digit()));
        }
    }
    if !buf.trim().is_empty() {
        parts.push(buf.trim().to_owned());
    }
    if parts.is_empty() || parts.len() > 32 {
        return Err("请提供 1 到 32 段有效文案，每段最多 60 字，超长段落会自动拆分".into());
    }
    Ok(parts)
}

fn weighted_ends(lines: &[String], total_ms: usize) -> Vec<usize> {
    let weight = lines.iter().map(|s| s.chars().count()).sum::<usize>();
    let mut cursor = 0;
    lines
        .iter()
        .map(|s| {
            cursor += s.chars().count();
            cursor * total_ms / weight
        })
        .collect()
}

fn srt_time(ms: usize) -> String {
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

fn subtitles(lines: &[String], ends: &[usize], width: usize) -> (Vec<Value>, String) {
    let mut cues = Vec::new();
    let mut srt = String::new();
    let mut start = 0;
    for (line, &end) in lines.iter().zip(ends) {
        let chars: Vec<char> = line.chars().collect();
        // 长句拆为多个短字幕，平均分配行宽，避免末尾只剩一个字。
        let parts = chars.len().div_ceil(width);
        let base = start;
        for i in 0..parts {
            let text: String = chars[i * chars.len() / parts..(i + 1) * chars.len() / parts]
                .iter()
                .collect();
            let next = base + (end - base) * (i + 1) / parts;
            let text = text.trim();
            if next > start && !text.is_empty() {
                srt.push_str(&format!(
                    "{}\n{} --> {}\n{}\n\n",
                    cues.len() + 1,
                    srt_time(start),
                    srt_time(next),
                    text
                ));
                // 花括号在 ASS 中是样式覆盖指令，文案只作为可见文本。
                let display = text
                    .replace('{', "｛")
                    .replace('}', "｝")
                    .replace('\\', "＼");
                cues.push(json!({"start":seconds(start),"end":seconds(next),"text":display}));
            }
            start = next;
        }
    }
    (cues, srt)
}

fn seconds(ms: usize) -> f64 {
    ms as f64 / 1000.0
}

pub(super) fn is_visual(path: &Path) -> bool {
    let name = path.to_string_lossy();
    matches!(
        MediaKind::from_path(&name),
        MediaKind::Video | MediaKind::Image
    ) && !name.to_ascii_lowercase().ends_with(".gif")
}

impl Automation {
    fn candidates(&self, req: &Request) -> Result<Vec<String>> {
        match (&req.media, &req.media_dir) {
            (Some(names), None) if (1..=32).contains(&names.len()) => Ok(names.clone()),
            (None, Some(src)) if !src.trim().is_empty() => {
                let dir = self.resolve_input("media", src)?;
                let mut names = Vec::new();
                for entry in fs::read_dir(dir).map_err(|_| "无法读取指定的 media_dir 目录")?
                {
                    let entry = entry.map_err(|_| "无法读取素材目录条目")?;
                    if !entry.file_type().is_ok_and(|t| t.is_file()) || !is_visual(&entry.path()) {
                        continue;
                    }
                    let name = entry
                        .file_name()
                        .into_string()
                        .map_err(|_| "素材名称必须是 UTF-8")?;
                    names.push(format!("{}/{name}", src.trim_end_matches('/')));
                    if names.len() > 32 {
                        return Err("media_dir 中有超过 32 个画面素材，请缩小候选范围".into());
                    }
                }
                if names.is_empty() {
                    return Err("media_dir 下没有可用的图片或视频".into());
                }
                names.sort();
                Ok(names)
            }
            _ => Err("请提供 1 到 32 个 media 候选素材，或一个 media_dir 子目录，二选一".into()),
        }
    }

    pub(super) fn visual(&self, src: &str) -> Result<Visual> {
        let path = self.input("media", src)?;
        let kind = MediaKind::from_path(&path.to_string_lossy());
        if !is_visual(&path) {
            return Err("画面仅支持 PNG、JPG、WebP、MP4、MOV、MKV 或 WebM".into());
        }
        let probe = probe_file(&path, Path::new("ffprobe"))
            .map_err(|_| "画面素材不可读，请检查文件和 ffprobe")?;
        if probe.width.is_none() || probe.height.is_none() {
            return Err("画面素材中缺少视频流".into());
        }
        let duration = if kind == MediaKind::Video {
            Some(
                (probe
                    .duration_secs
                    .filter(|s| s.is_finite() && *s > 0.0)
                    .ok_or("视频时长不可用")?
                    * 1000.0) as usize,
            )
        } else {
            None
        };
        Ok(Visual { path, duration })
    }

    fn audio(&self, src: &str) -> Result<PathBuf> {
        let path = self.input("media", src)?;
        if MediaKind::from_path(&path.to_string_lossy()) != MediaKind::Audio
            || !probe_file(&path, Path::new("ffprobe")).is_ok_and(|p| p.has_audio)
        {
            return Err("指定的旁白或配乐不是有效音频".into());
        }
        Ok(path)
    }

    fn narration(&self, req: &Request, lines: &[String]) -> Result<(Vec<u8>, Vec<usize>, bool)> {
        if req.narration.is_some() || req.narration_job_id.is_some() {
            if req.voice.is_some() || req.instruction.is_some() || req.rate.is_some() {
                return Err("已有旁白不能同时指定云端配音参数".into());
            }
            if let Some(id) = &req.narration_job_id {
                if req.narration.is_some() || !super::valid_id(id) {
                    return Err("narration_job_id 无效或与 narration 重复".into());
                }
                let dir = self.root.join("jobs").join(id);
                let timing_file = dir.join("timing.json");
                let audio = dir.join("narration.wav");
                if dir.is_symlink() || timing_file.is_symlink() || audio.is_symlink() {
                    return Err("不能引用链接的任务产物".into());
                }
                let bytes = fs::read(timing_file).map_err(|_| "原任务没有可复用的配音时间记录")?;
                let timing: Timing =
                    serde_json::from_slice(&bytes).map_err(|_| "原任务配音时间记录异常")?;
                let pcm = decode(&audio, MAX_SECONDS)?;
                if timing.lines != lines
                    || timing.ends.len() != lines.len()
                    || timing.ends.last() != Some(&millis(pcm.len()))
                    || timing.ends.windows(2).any(|w| w[1] <= w[0])
                {
                    return Err("原任务文案或音频与配音时间记录不一致".into());
                }
                return Ok((pcm, timing.ends, timing.estimated));
            }
            let src = req.narration.as_deref().ok_or("缺少旁白文件")?;
            let pcm = decode(&self.audio(src)?, MAX_SECONDS)?;
            let ends = weighted_ends(lines, millis(pcm.len()));
            return Ok((pcm, ends, true));
        }
        let voice = req.voice.as_deref().unwrap_or(DEFAULT_VOICE);
        let rate = req.rate.unwrap_or(1.0);
        if !valid_voice(voice)
            || !(0.5..=2.0).contains(&rate)
            || req
                .instruction
                .as_ref()
                .is_some_and(|s| !(1..=200).contains(&s.chars().count()))
        {
            return Err("请检查 voice、rate 和 instruction".into());
        }
        let session = self.cloud()?.connect()?;
        let mut pcm = Vec::new();
        let mut ends = Vec::new();
        for (index, line) in lines.iter().enumerate() {
            let data = session
                .speech(line, voice, rate, req.instruction.as_deref())
                .map_err(|e| format!("第 {} 段配音失败，{e}", index + 1))?;
            pcm.extend(data);
            if pcm.len() > MAX_SECONDS * BYTES_PER_SECOND {
                return Err("配音超过 10 分钟上限".into());
            }
            ends.push(millis(pcm.len()));
        }
        Ok((pcm, ends, false))
    }

    pub(super) fn compose(&self, job: &Job, args: Value) -> Result<Value> {
        let req: Request =
            serde_json::from_value(args).map_err(|_| "请检查配音或剪辑参数及类型")?;
        let produce = job.tool == "produce_video";
        let video = produce || job.tool == "compose_video";
        let indexed = produce || req.library_id.is_some();
        let style = req.style.unwrap_or_default();
        let minimum = req.min_score.unwrap_or(0.06);
        if !(-1.0..=1.0).contains(&minimum) {
            return Err("min_score 须在 -1 到 1 之间".into());
        }
        if !indexed && (req.min_score.is_some() || req.style.is_some()) {
            return Err("style 和 min_score 需要 library_id 或 produce_video".into());
        }
        if indexed
            && (req.media.is_some()
                || req.library_id.is_some() == req.media_dir.is_some()
                || req.match_mode == Some(Mode::Ordered)
                || (produce && req.match_mode.is_some()))
        {
            return Err(
                "素材库编排请传 library_id，produce_video 也可以改传 media_dir，不能指定顺序模式"
                    .into(),
            );
        }
        let preview = job.tool == "match_media";
        if preview
            && (req.voice.is_some()
                || req.rate.is_some()
                || req.instruction.is_some()
                || req.aspect.is_some()
                || req.bgm.is_some()
                || req.transition_ms.is_some()
                || req.narration.is_some()
                || req.narration_job_id.is_some()
                || req.match_mode.is_some())
        {
            return Err("match_media 只接受文案和候选素材".into());
        }
        let lines = sentences(&req.script)?;
        let aspect = req.aspect.as_deref().unwrap_or("9:16");
        let transition = req.transition_ms.unwrap_or_else(|| style.transition());
        if !matches!(aspect, "9:16" | "16:9") || transition > 1000 {
            return Err("仅支持 9:16、16:9，转场时长须在 0 至 1000 毫秒之间".into());
        }
        if !video
            && !preview
            && (req.library_id.is_some()
                || req.media.is_some()
                || req.media_dir.is_some()
                || req.match_mode.is_some()
                || req.aspect.is_some()
                || req.bgm.is_some()
                || req.transition_ms.is_some()
                || req.narration.is_some()
                || req.narration_job_id.is_some())
        {
            return Err("synthesize_speech 不接受剪辑参数".into());
        }
        // 包括选镜缺口在内的本地校验应在发起计费请求前完成。
        let bgm = req.bgm.as_deref().map(|src| self.audio(src)).transpose()?;
        let mut report = job.report("completed");
        let (visuals, mut matches) = if indexed {
            let (id, snapshot) = if let Some(id) = &req.library_id {
                (id.clone(), self.open_library(id)?)
            } else {
                let dir = req.media_dir.as_ref().ok_or("缺少素材目录")?;
                let id = library::automatic_id(dir);
                let (snapshot, stats) = self.refresh(job, &id, std::slice::from_ref(dir), false)?;
                report["index"] = stats;
                (id, snapshot)
            };
            job.progress(json!({"stage":"planning"}))?;
            let plan = director::direct(self, &snapshot, &lines, style, minimum)?;
            report["library_id"] = json!(id);
            report["director"] = plan.summary;
            if !plan.gaps.is_empty() && video {
                report["ok"] = json!(false);
                report["status"] = json!("failed");
                report["errors"] = json!(["可用镜头不足，请检查 director.gaps，更新素材库或调整 min_score 后使用新任务重试。未发起配音。"]);
                save_matches(job, &mut report, plan.matches)?;
                return Ok(report);
            }
            (plan.visuals, Some(plan.matches))
        } else if video || preview {
            let media = self.candidates(&req)?;
            let visuals = media
                .iter()
                .map(|s| self.visual(s))
                .collect::<Result<Vec<_>>>()?;
            let mode = req.match_mode.unwrap_or_default();
            if preview || mode == Mode::Semantic || (mode == Mode::Auto && self.vision.is_some()) {
                let matches = vision::match_lines(
                    self.vision.as_deref(),
                    &self.root,
                    &lines,
                    &media,
                    &visuals,
                )?;
                (visuals, Some(matches))
            } else {
                report["match_mode"] = json!("ordered");
                if mode == Mode::Auto {
                    report["match_note"] = json!("未安装本地视觉模型，按给定素材顺序编排");
                }
                (visuals, None)
            }
        } else {
            (vec![], None)
        };
        if preview {
            save_matches(job, &mut report, matches.ok_or("缺少选镜结果")?)?;
            return Ok(report);
        }
        job.progress(json!({"stage":"narration"}))?;
        let (pcm, ends, estimated) = self.narration(&req, &lines)?;
        let total = millis(pcm.len());
        if total < 100 || ends.windows(2).any(|pair| pair[0] == pair[1]) || ends[0] == 0 {
            return Err("旁白过短，无法按句编排".into());
        }
        let (captions, srt) = subtitles(&lines, &ends, if aspect == "9:16" { 13 } else { 24 });
        let audio = job.dir.join("narration.wav");
        let subtitle_file = job.dir.join("subtitles.srt");
        fs::write(&audio, wave(&pcm)).map_err(|_| "无法写入旁白")?;
        fs::write(&subtitle_file, srt).map_err(|_| "无法写入字幕")?;
        let timing = Timing {
            lines: lines.clone(),
            ends: ends.clone(),
            estimated,
        };
        fs::write(
            job.dir.join("timing.json"),
            serde_json::to_vec(&timing).map_err(|_| "配音时间记录异常")?,
        )
        .map_err(|_| "无法写入配音时间记录")?;
        report["audio"] = json!(audio);
        report["subtitles"] = json!(subtitle_file);
        report["duration_ms"] = json!(total);
        report["segments"] = json!(lines.len());
        report["timing"] = json!(if estimated { "estimated" } else { "sentence" });
        if let Some(id) = &req.narration_job_id {
            report["narration_job_id"] = json!(id);
        } else if req.narration.is_none() {
            report["model"] = json!(MODEL);
            report["voice_id"] = json!(req.voice.as_deref().unwrap_or(DEFAULT_VOICE));
        }
        if !video {
            return Ok(report);
        }
        job.progress(json!({"stage":"rendering"}))?;
        let (mut clips, transitions) =
            shots(&job.dir, &visuals, ends, transition, matches.as_mut())?;
        if let Some(matches) = matches {
            save_matches(job, &mut report, matches)?;
        }
        report["shots"] = json!(clips.len());
        // 主轨连续排列，旁白单独放最后。全局相邻的画面才能激活按 ID 绑定的转场。
        clips.push(
            json!({"id":"voice","track":"a1","src":audio,"start":0,"duration":seconds(total)}),
        );
        let project = json!({
            "title":job.id,"aspect":aspect,"fps":30,
            "tracks":[{"id":"v1","kind":"video","name":"画面"},{"id":"a1","kind":"audio","name":"旁白"}],
            "clips":clips,"transitions":transitions,"subtitles":captions,
            "bgm":bgm.map(|p| json!({"src":p,"volume":0.12}))
        });
        let timeline = Timeline::from_json(&project.to_string())
            .map_err(|e| format!("时间线校验失败，{e}"))?;
        let project_file = job.dir.join("timeline.json");
        fs::write(
            &project_file,
            serde_json::to_vec_pretty(&timeline).map_err(|_| "无法序列化工程")?,
        )
        .map_err(|_| "无法写入工程")?;
        let output = job.dir.join("video.mp4");
        let result = render(&timeline, &output, true)
            .map_err(|_| "无法启动本地渲染，请检查 ffmpeg 和 ffprobe")?;
        if !result.success
            || !result.has_audio
            || !streams_match(&output, total)
            || !result
                .duration_secs
                .is_some_and(|s| (s - seconds(total)).abs() <= 0.15)
        {
            return Err("成片渲染或音视频时长校验失败，已保留配音、字幕和工程".into());
        }
        report["video"] = json!(output);
        report["timeline"] = json!(project_file);
        report["width"] = json!(result.width);
        report["height"] = json!(result.height);
        Ok(report)
    }
}

// 容器时长取最长的流，只查总时长可能漏掉音频完整但画面提前结束的情况。
fn streams_match(path: &Path, total: usize) -> bool {
    let Ok(out) = Command::new("ffprobe")
        .env_remove("DASHSCOPE_API_KEY")
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,duration",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
    else {
        return false;
    };
    let Ok(data) = serde_json::from_slice::<Value>(&out.stdout) else {
        return false;
    };
    let Some(streams) = data["streams"].as_array() else {
        return false;
    };
    out.status.success()
        && ["audio", "video"].iter().all(|kind| {
            streams.iter().any(|s| {
                s["codec_type"] == *kind
                    && s["duration"]
                        .as_str()
                        .and_then(|d| d.parse::<f64>().ok())
                        .is_some_and(|d| (d - seconds(total)).abs() <= 0.15)
            })
        })
}

fn millis(bytes: usize) -> usize {
    bytes.div_ceil(BYTES_PER_SECOND / 1000)
}

fn save_matches(job: &Job, report: &mut Value, matches: vision::Matches) -> Result<()> {
    let path = job.dir.join("matches.json");
    let mut details = json!({"model":vision::MODEL, "sampled_frames":matches.sampled_frames,
        "cached_frames":matches.cached_frames});
    if report.get("director").is_some() {
        details["director"] = report["director"].clone();
        details["library_id"] = report["library_id"].clone();
    }
    details["matches"] = Value::Array(matches.rows);
    fs::write(
        &path,
        serde_json::to_vec_pretty(&details).map_err(|_| "选镜报告格式错误")?,
    )
    .map_err(|_| "无法保存选镜报告")?;
    report["match_mode"] = json!("semantic");
    report["vision_model"] = json!(vision::MODEL);
    report["sampled_frames"] = json!(matches.sampled_frames);
    report["cached_frames"] = json!(matches.cached_frames);
    report["matches"] = details["matches"].take();
    report["match_report"] = json!(path);
    Ok(())
}

fn shots(
    dir: &Path,
    visuals: &[Visual],
    mut ends: Vec<usize>,
    transition: usize,
    mut matches: Option<&mut vision::Matches>,
) -> Result<(Vec<Value>, Vec<Value>)> {
    let mut shots = Vec::new();
    let mut groups = Vec::new();
    if let Some(plan) = matches.as_ref() {
        let mut boundaries = Vec::new();
        let mut first = 0;
        // 同一采样点连续命中时，旁白和字幕仍按句保留，画面连续播放。
        for (i, &frame) in plan.selected.iter().enumerate() {
            if plan.selected.get(i + 1) == Some(&frame) {
                continue;
            }
            groups.push(first..i + 1);
            first = i + 1;
            boundaries.push(ends[i]);
            shots.push(frame);
        }
        ends = boundaries;
    } else {
        // 单个镜头保持连续播放，避免每逢句号就跳回片头。
        if visuals.len() == 1 {
            ends = vec![*ends.last().ok_or("缺少旁白")?];
        }
        // 素材比句子多时，优先平分最长的镜头，保留原有句末切点。
        while ends.len() < visuals.len() {
            let (idx, span) = ends
                .iter()
                .enumerate()
                .map(|(i, &e)| (i, e - if i == 0 { 0 } else { ends[i - 1] }))
                .max_by_key(|&(_, span)| span)
                .ok_or("缺少旁白")?;
            if span < 200 {
                return Err("旁白太短，请减少画面素材".into());
            }
            ends.insert(idx, ends[idx] - span / 2);
        }
        shots.extend((0..ends.len()).map(|i| Frame::new(i % visuals.len(), 0)));
    }
    let mut clips = vec![];
    let mut transitions = vec![];
    let mut start = 0;
    for (i, &end) in ends.iter().enumerate() {
        let visual = &visuals[shots[i].source];
        let span = end - start;
        let overlap = ends
            .get(i + 1)
            .map_or(0, |&next| transition.min(span / 3).min((next - end) / 3));
        let duration = span + overlap;
        let id = format!("shot{i}");
        let mut src = visual.path.clone();
        let mut offset = visual
            .duration
            .map_or(0, |len| shots[i].offset(span, duration, len));
        let short_scene = shots[i]
            .window
            .filter(|&(start, end)| shots[i].hard_cut && end - start < duration + 40);
        if let Some((from, to)) = short_scene {
            // 旁白长于该场景时补最后一帧，不能把相邻的不相关场景带入溶解。
            src = dir.join(format!("scene-{i}.mp4"));
            let take = seconds(to - from);
            // 先固定输出帧率，再以该帧率补尾帧。反过来可能沿用原片的结束时间戳而丢掉补帧。
            let filter = format!(
                "trim=end={take},setpts=PTS-STARTPTS,fps=30:eof_action=pass,tpad=stop_mode=clone:stop_duration={},pad=ceil(iw/2)*2:ceil(ih/2)*2",
                seconds(duration + 100)
            );
            let out = ffmpeg()
                .args(["-ss", &seconds(from).to_string(), "-i"])
                .arg(&visual.path)
                .args([
                    "-t",
                    &seconds(duration + 60).to_string(),
                    "-an",
                    "-vf",
                    &filter,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                ])
                .arg(&src)
                .output()
                .map_err(|_| "无法延展短场景")?;
            if !out.status.success() {
                return Err("短场景延展失败".into());
            }
            offset = 0;
        } else if visual.duration.is_some_and(|d| d < duration) {
            // 只为过短的镜头生成无声循环副本，保留原片和可在桌面重开的工程。
            src = dir.join(format!("loop-{i}.mp4"));
            let out = ffmpeg()
                .args(["-stream_loop", "-1", "-i"])
                .arg(&visual.path)
                .args([
                    "-t",
                    &seconds(duration + 50).to_string(),
                    "-an",
                    "-vf",
                    "fps=30",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-pix_fmt",
                    "yuv420p",
                ])
                .arg(&src)
                .output()
                .map_err(|_| "无法生成短视频循环副本")?;
            if !out.status.success() {
                return Err("短视频循环失败".into());
            }
        }
        if let Some(plan) = matches.as_mut() {
            for row in &mut plan.rows[groups[i].clone()] {
                row["clip_id"] = json!(id);
                row["in_point_ms"] = json!(offset);
                row["timeline_start_ms"] = json!(start);
                row["duration_ms"] = json!(duration);
                row["transition_ms"] = json!(overlap);
                if let Some((from, _)) = short_scene {
                    row["source_in_point_ms"] = json!(from);
                    row["extended"] = json!(true);
                }
            }
        }
        clips.push(
            json!({"id":id, "track":"v1","src":src,"duration":seconds(duration),"muted":true,
                   "in_point":seconds(offset)}),
        );
        if overlap > 0 {
            transitions.push(json!({"left":id,"right":format!("shot{}",i+1),"type":"dissolve","duration":seconds(overlap)}));
        }
        start = end;
    }
    Ok((clips, transitions))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_hits_play_continuously_and_report_the_actual_edit() {
        let visuals = [Visual {
            path: "movie.mp4".into(),
            duration: Some(8000),
        }];
        let night = Frame::new(0, 7000);
        let sunset = Frame::new(0, 1000);
        let mut plan = vision::Matches {
            selected: vec![night, night, sunset],
            rows: vec![json!({}); 3],
            sampled_frames: 4,
            cached_frames: 0,
        };
        let (clips, transitions) = shots(
            Path::new("."),
            &visuals,
            vec![1000, 2000, 3000],
            300,
            Some(&mut plan),
        )
        .unwrap();
        assert_eq!(clips.len(), 2);
        assert_eq!(transitions.len(), 1);
        assert_eq!(clips[0]["duration"], 2.3);
        assert_eq!(clips[0]["in_point"], 5.66);
        assert_eq!(plan.rows[0], plan.rows[1]);
        assert_eq!(
            plan.rows[0],
            json!({"clip_id":"shot0","in_point_ms":5660,"timeline_start_ms":0,"duration_ms":2300,"transition_ms":300})
        );
        assert_eq!(
            plan.rows[2],
            json!({"clip_id":"shot1","in_point_ms":500,"timeline_start_ms":2000,"duration_ms":1000,"transition_ms":0})
        );
    }
}
