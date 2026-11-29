use crate::tick::Tick;
use crate::timeline::{Timeline, TimelineError};

/// Pure ffmpeg command-line planner.
///
/// Input: a validated `Timeline`. Output: the exact `ffmpeg`
/// argv that would render it, as a `Vec<String>`.
/// This function does NOT run ffmpeg, does NOT touch files,
/// and does NOT upload anything. The caller runs it only
/// after the user approves the shot list.
///
/// The filtergraph mirrors the Python prototype
/// (`scripts/render.py`): scale/crop each clip to the target
/// frame, join with xfade, fade the whole piece in/out,
/// burn subtitles via an ASS file, mix bgm under speech.
pub fn plan_ffmpeg(timeline: &Timeline, output: &str) -> Result<Vec<String>, TimelineError> {
    timeline.validate()?;
    let (w, h) = timeline.aspect.size();
    let fps = timeline.fps;
    let total = timeline.total_duration();

    let mut cmd: Vec<String> = vec!["ffmpeg".to_string(), "-y".to_string()];

    // Inputs: images loop, videos as-is, bgm last.
    for clip in &timeline.clips {
        let lower = clip.src.to_ascii_lowercase();
        let is_image = lower.ends_with(".png")
            || lower.ends_with(".jpg")
            || lower.ends_with(".jpeg")
            || lower.ends_with(".webp");
        if is_image {
            cmd.push("-loop".to_string());
            cmd.push("1".to_string());
            cmd.push("-t".to_string());
            cmd.push(format!("{}", clip.duration.to_seconds()));
            cmd.push("-i".to_string());
            cmd.push(clip.src.clone());
        } else {
            cmd.push("-i".to_string());
            cmd.push(clip.src.clone());
        }
    }
    if let Some(bgm) = &timeline.bgm {
        cmd.push("-i".to_string());
        cmd.push(bgm.src.clone());
    }

    // Filtergraph: scale/crop each clip, then xfade chain.
    let mut filters: Vec<String> = Vec::new();
    for (i, clip) in timeline.clips.iter().enumerate() {
        filters.push(format!(
            "[{i}:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,fps={fps},format=yuv420p,trim=0:{dur},setpts=PTS-STARTPTS[v{i}]",
            i = i,
            w = w,
            h = h,
            fps = fps,
            dur = clip.duration.to_seconds(),
        ));
    }
    let mut cur = "v0".to_string();
    let mut offset = timeline.clips[0].duration;
    for (i, t) in timeline.transitions.iter().enumerate() {
        if i + 1 >= timeline.clips.len() {
            break;
        }
        let d = t.duration.min(Tick::SECOND);
        let kind = t.kind.xfade_name();
        let nxt = format!("x{i}");
        filters.push(format!(
            "[{cur}][v{i1}]xfade=transition={kind}:duration={d}:offset={off:.3}[{nxt}]",
            cur = cur,
            i1 = i + 1,
            kind = kind,
            d = d.to_seconds(),
            off = (offset - d).to_seconds(),
            nxt = nxt,
        ));
        cur = nxt;
        offset += timeline.clips[i + 1].duration - d;
    }
    // Overall fade in/out, 0.5s each, clamped to total length.
    let total_secs = total.to_seconds();
    let fade = 0.5f64.min(total_secs / 4.0);
    filters.push(format!(
        "[{cur}]fade=t=in:st=0:d={fade},fade=t=out:st={out:.3}:d={fade}[vout]",
        cur = cur,
        fade = fade,
        out = total_secs - fade,
    ));

    let mut last_v = "vout".to_string();
    if !timeline.subtitles.is_empty() {
        // The ASS file itself is written by the caller next to the
        // output (same name, .ass extension), matching the prototype.
        // Here we only reference it in the filtergraph.
        let ass = output.replace(".mp4", ".ass");
        filters.push(format!("[vout]subtitles='{ass}'[vsub]"));
        last_v = "vsub".to_string();
    }

    let mut audio_maps: Vec<String> = Vec::new();
    if let Some(bgm) = &timeline.bgm {
        let bgm_idx = timeline.clips.len();
        filters.push(format!(
            "[{bgm_idx}:a]atrim=0:{total:.3},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=1,afade=t=out:st={out:.3}:d=1,volume={vol}[aout]",
            bgm_idx = bgm_idx,
            total = total.to_seconds(),
            out = total.to_seconds() - 1.0,
            vol = bgm.volume,
        ));
        audio_maps.push("-map".to_string());
        audio_maps.push("[aout]".to_string());
    } else {
        audio_maps.push("-an".to_string());
    }

    cmd.push("-filter_complex".to_string());
    cmd.push(filters.join(";"));
    cmd.push("-map".to_string());
    cmd.push(format!("[{last_v}]"));
    cmd.extend(audio_maps);
    cmd.extend([
        "-c:v".to_string(),
        "libx264".to_string(),
        "-pix_fmt".to_string(),
        "yuv420p".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        output.to_string(),
    ]);
    Ok(cmd)
}

/// Build the ASS subtitle text for a timeline, same layout
/// as the Python prototype (Noto Sans CJK SC, 64pt, bottom).
pub fn build_ass(timeline: &Timeline) -> String {
    let (w, h) = timeline.aspect.size();
    let total = timeline.total_duration();
    let mut lines: Vec<String> = vec![
        "[Script Info]".to_string(),
        "ScriptType: v4.00+".to_string(),
        format!("PlayResX: {w}"),
        format!("PlayResY: {h}"),
        String::new(),
        "[V4+ Styles]".to_string(),
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding".to_string(),
        "Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,80,80,140,1".to_string(),
        String::new(),
        "[Events]".to_string(),
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text".to_string(),
    ];
    for s in &timeline.subtitles {
        if s.start >= total {
            continue;
        }
        let end = s.end.min(total);
        let text = s.text.replace('\n', "\\N");
        lines.push(format!(
            "Dialogue: 0,{},{},Default,,0,0,0,,{}",
            fmt_ass_time(s.start),
            fmt_ass_time(end),
            text
        ));
    }
    lines.join("\n")
}

fn fmt_ass_time(t: Tick) -> String {
    // Exact integer math: one centisecond is 100_000 ticks, so
    // the ASS timestamp can never carry float noise.
    let cs = t.0.div_euclid(100_000);
    let h = cs / 360_000;
    let m = (cs / 6_000) % 60;
    let s = (cs / 100) % 60;
    let c = cs % 100;
    format!("{h}:{m:02}:{s:02}.{c:02}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timeline::{
        Aspect, Bgm, Clip, Subtitle, Track, Transition, TransitionKind, DEFAULT_TRACK_ID,
        PROJECT_FORMAT_VERSION,
    };

    fn sample() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    caption: Some("青溪雪夜".into()),
                    extra: Default::default(),
                },
                Clip {
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    caption: None,
                    extra: Default::default(),
                },
            ],
            transitions: vec![Transition {
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: Some(Bgm {
                src: "music.mp3".into(),
                volume: 0.3,
            }),
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(3.0),
                text: "雪夜青溪".into(),
            }],
            extra: Default::default(),
        }
    }

    #[test]
    fn plan_contains_xfade_and_bgm() {
        let cmd = plan_ffmpeg(&sample(), "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("xfade=transition=fade"));
        assert!(joined.contains("scale=1080:1920"));
        assert!(joined.contains("volume=0.3"));
        assert!(joined.ends_with("out.mp4"));
    }

    #[test]
    fn plan_without_bgm_has_no_audio() {
        let mut t = sample();
        t.bgm = None;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        assert!(cmd.join(" ").contains("-an"));
    }

    #[test]
    fn each_transition_kind_maps_to_its_xfade_name() {
        // Changing only the kind must not change the total, and the
        // planned ffmpeg argv must carry the matching xfade name.
        for (kind, name) in [
            (TransitionKind::CrossFade, "fade"),
            (TransitionKind::FadeBlack, "fadeblack"),
            (TransitionKind::FadeWhite, "fadewhite"),
            (TransitionKind::WipeLeft, "wipeleft"),
            (TransitionKind::WipeRight, "wiperight"),
            (TransitionKind::Dissolve, "dissolve"),
        ] {
            let mut t = sample();
            t.transitions[0].kind = kind;
            assert_eq!(t.total_duration(), Tick::from_seconds(5.5), "{name} total");
            let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
            assert!(
                cmd.join(" ").contains(&format!("xfade=transition={name}")),
                "{name} missing from plan: {}",
                cmd.join(" ")
            );
        }
    }

    #[test]
    fn transition_overlap_calculation_is_correct() {
        // 3 + 3 - 0.5 = 5.5 total; xfade offset is 3 - 0.5 = 2.5;
        // fade-out starts at 5.5 - 0.5 = 5.0.
        let t = sample();
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("offset=2.500"));
        assert!(joined.contains("fade=t=out:st=5.000"));
    }

    #[test]
    fn subtitle_time_is_correct() {
        let ass = build_ass(&sample());
        assert!(ass.contains("PlayResX: 1080"));
        assert!(ass.contains("PlayResY: 1920"));
        assert!(ass.contains("Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,雪夜青溪"));
    }
}
