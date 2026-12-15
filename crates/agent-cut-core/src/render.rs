use std::collections::HashMap;

use crate::media::MediaKind;
use crate::tick::Tick;
use crate::timeline::{
    is_valid_hex_color, Clip, Timeline, TimelineError, TitlePosition, TrackKind,
};

/// Optional external facts passed into [`plan_ffmpeg_with_options`],
/// such as per-file audio stream availability detected via `ffprobe`.
///
/// Any `src` path absent from `has_audio_by_src` falls back to extension
/// heuristics (video/audio files are assumed to carry an audio stream;
/// image files and empty `src` are assumed to have none).
#[derive(Debug, Clone, Default)]
pub struct RenderPlanOptions {
    pub has_audio_by_src: HashMap<String, bool>,
}

/// True for still-image extensions fed to ffmpeg with `-loop 1 -t <dur>`
/// (no audio stream, no `in_point` offset).
pub(crate) fn is_still_image_src(src: &str) -> bool {
    let lower = src.to_ascii_lowercase();
    lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp")
}

/// True for any image extension (including `.gif`), which has no audio
/// stream and does not advance `in_point` on split.
pub(crate) fn is_image_src(src: &str) -> bool {
    is_still_image_src(src) || MediaKind::from_path(src) == MediaKind::Image
}

fn clip_has_usable_audio(clip: &Clip, track_muted: bool, options: &RenderPlanOptions) -> bool {
    if track_muted || clip.muted || clip.src.trim().is_empty() {
        return false;
    }
    if clip.effective_volume() <= 0.0 {
        return false;
    }
    if is_image_src(&clip.src) {
        return false;
    }
    options
        .has_audio_by_src
        .get(&clip.src)
        .copied()
        .unwrap_or(true)
}

fn volume_filter_suffix(clip: &Clip) -> String {
    let vol = clip.effective_volume();
    if (vol - 1.0).abs() > 1e-9 {
        format!(",volume={vol}")
    } else {
        String::new()
    }
}

fn video_trim_expr(clip: &Clip, dur: Tick) -> String {
    if is_still_image_src(&clip.src) {
        format!("trim=0:{}", dur.to_seconds())
    } else {
        format!(
            "trim=start={}:duration={}",
            clip.in_point.to_seconds(),
            dur.to_seconds()
        )
    }
}

fn audio_trim_expr(clip: &Clip, dur: Tick, force_start_duration: bool) -> String {
    if force_start_duration || clip.in_point.is_positive() {
        format!(
            "atrim=start={}:duration={}",
            clip.in_point.to_seconds(),
            dur.to_seconds()
        )
    } else {
        format!("atrim=0:{}", dur.to_seconds())
    }
}

fn silence_filter(dur: Tick, label: &str) -> String {
    format!(
        "anullsrc=r=48000:cl=stereo,atrim=0:{dur},asetpts=PTS-STARTPTS[{label}]",
        dur = dur.to_seconds(),
        label = label,
    )
}

/// Pure ffmpeg command-line planner.
///
/// Input: a validated `Timeline`. Output: the exact `ffmpeg`
/// argv that would render it, as a `Vec<String>`.
/// This function does NOT run ffmpeg, does NOT touch files,
/// and does NOT upload anything. The caller runs it only
/// after the user approves the shot list.
///
/// Layering (P1-3 step 4): the main track is the base picture.
/// Its clips are scaled/cropped to the target frame and joined
/// with xfade where a transition joins two globally adjacent
/// main-track clips, or with `concat` (hard cut) otherwise —
/// two main-track clips with an overlay clip between them in
/// global order can never share a transition, so the concat
/// fallback is what keeps the second clip in the output instead
/// of silently dropping it. A main-track clip with an explicit
/// `start` leaves a gap before it (PUSH-84): the gap renders
/// as a black `nullsrc` segment of the same size, frame rate
/// and pixel format — or a solid `color` segment in the
/// timeline's `gap_color` when one is set (PUSH-90) —
/// joined with concat, and the total runs
/// to the last main-track window's end. The whole base is faded in/out,
/// then each visible overlay video track paints on top in
/// `tracks[]` order (later tracks above earlier ones) as
/// picture-in-picture: half the frame width, bottom-right with
/// a 20 px margin, shown only during the clip's span on its own
/// track (clips on one track play in order from t=0). Two clips
/// on the same overlay track joined by a transition are
/// xfade-joined first (P1-3 wrap-up): the overlap shortens the
/// track exactly like the main track, and the joined stream is
/// overlaid once with a single enable window. An overlay clip
/// running past the total length is trimmed to it, one starting
/// at or after it is skipped, and a hidden overlay track is
/// skipped entirely. Subtitles are burned onto the composited
/// picture — with `subtitle_bg_color` set (PUSH-93), the ASS
/// `Default` style draws a box behind the subtitle text
/// (`BorderStyle=4`, `BackColour` = the color, opaque unless
/// `subtitle_bg_opacity` says otherwise, PUSH-94); without
/// it the style is the old box-less one. Audio tracks are mixed under it (P1-3
/// wrap-up): clips on one audio track play in order from
/// t=0 of that track, clips a transition joins are
/// acrossfade-joined first (same rules as the video xfade —
/// duration clamped to 1 s, the overlap shortens the
/// track), each chain is delayed to its start, muted tracks
/// are skipped entirely, and all audio chains are mixed
/// with the bgm via amix (a lone audio source is mapped
/// directly, no amix). The bgm is faded in/out and levelled
/// by its volume. An audio clip must carry an audio stream —
/// an image or stream-less file on an audio track fails in
/// ffmpeg, not here.
///
/// Title tracks (P1-3 wrap-up, PUSH-80): a clip on a title
/// track is a title card, shown during its window on its own
/// track (clips on one title track play in order from t=0,
/// like overlay and audio tracks). Its `src`, when non-empty,
/// is an image or video laid over the whole frame, opaque
/// (a full-frame card, not picture-in-picture); its `caption`,
/// when non-empty, is burned as centred text on top of the
/// card (or straight onto the picture when there is no card)
/// through the same ASS path as subtitles — one `Title` style,
/// 96 pt, middle-centre — so no font path has to be resolved
/// at plan time and the text renders wherever the subtitle
/// font resolves. A text-only title (empty `src`, non-empty
/// `caption`) needs no input at all. A hidden title track is
/// skipped entirely; a card running past the total length is
/// trimmed to it, one starting at or after it is skipped.
/// Two cards on the same title track joined by a transition
/// are xfade-joined first (P1-3 wrap-up, PUSH-81): the
/// overlap shortens the track exactly like the overlay video
/// tracks, and the joined stream is overlaid once with a
/// single enable window; a text-only title has no card, so it
/// breaks a card chain (its caption still shows, in its own
/// overlap-adjusted window) — unless `title_card_color` is
/// set (PUSH-92), in which case it gets a solid-color card
/// of its own, still a chain of one, still breaking the chain
/// around it. The dense `transitions` array
/// has the same expressibility note as for overlay tracks
/// (see PUSH-78).
///
/// Not rendered yet: video clips' own audio is not mixed —
/// only audio-track clips and the bgm reach the audio output.
/// If the main track holds no clip at all there is no base
/// picture, so planning fails with [`TimelineError::EmptyClips`].
/// `(global clip index, start, end)` for every clip on a
/// visible title track, in `tracks[]` order and clip order
/// within each track. Clips on one title track play in order
/// from t=0 of that track, so a clip's window starts where
/// the previous clip on the same track ended — minus the
/// transition overlap when a transition joins it to the
/// next clip on the same track (same rule as the overlay
/// and audio chains: duration clamped to 1 s, the overlap
/// shortens the track). A clip joined to the next one ends
/// where the next one starts, so two captions never overlap
/// in the ASS file: the outgoing caption leaves exactly
/// when the incoming card starts fading in. Windows are
/// clamped to the total duration and a clip starting at or
/// after it is dropped. Hidden title tracks contribute
/// nothing. Both the card overlay in [`plan_ffmpeg`] and the
/// caption dialogues in [`build_ass`] read the same windows,
/// so a caption and its card can never disagree about when
/// they show.
pub(crate) fn title_windows(timeline: &Timeline) -> Vec<(usize, Tick, Tick)> {
    let total = timeline.total_duration();
    let mut out = Vec::new();
    for track in &timeline.tracks {
        if track.kind != TrackKind::Title || !track.visible {
            continue;
        }
        let track_clips = timeline.clips_on_track(&track.id);
        let mut track_time = Tick::ZERO;
        for (idx, (gi, clip)) in track_clips.iter().enumerate() {
            // An explicit start places the card at that time;
            // otherwise it follows the previous card on the
            // track (same rule as `Timeline::track_windows`).
            let start = clip.start.unwrap_or(track_time);
            // A transition joins this clip to the next one on
            // the same track when the pair is globally
            // adjacent (sparse `transitions` lookup, same rule
            // as the overlay chains). `validate` guarantees
            // the transition is shorter than both clips, so
            // the overlap can never push the next start
            // before this one.
            let mut overlap = Tick::ZERO;
            if idx + 1 < track_clips.len() {
                let (next_gi, _) = track_clips[idx + 1];
                if next_gi == *gi + 1 {
                    if let Some(t) = timeline.transition_at(*gi) {
                        overlap = t.duration.min(Tick::SECOND);
                    }
                }
            }
            track_time = start + clip.duration - overlap;
            if start >= total {
                continue;
            }
            let mut end = (start + clip.duration).min(total);
            if overlap > Tick::ZERO {
                end = end.min(start + clip.duration - overlap);
            }
            out.push((*gi, start, end));
        }
    }
    out
}

/// Whether the planned ffmpeg argv needs the ASS sidecar:
/// the timeline has subtitles, or a visible title-track clip
/// with a non-empty caption inside the total duration.
/// [`plan_ffmpeg`] and the render executor both ask this one
/// helper, so the filter can never reference a missing file
/// (and a stray file is never written for a plan without it).
pub(crate) fn needs_ass(timeline: &Timeline) -> bool {
    if !timeline.subtitles.is_empty() {
        return true;
    }
    title_windows(timeline).iter().any(|(gi, _, _)| {
        timeline.clips[*gi]
            .caption
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    })
}

pub fn plan_ffmpeg(timeline: &Timeline, output: &str) -> Result<Vec<String>, TimelineError> {
    plan_ffmpeg_with_options(timeline, output, &RenderPlanOptions::default())
}

/// Same as [`plan_ffmpeg`], accepting probed per-file metadata (such as
/// whether each video input actually carries an audio stream).
pub fn plan_ffmpeg_with_options(
    timeline: &Timeline,
    output: &str,
    options: &RenderPlanOptions,
) -> Result<Vec<String>, TimelineError> {
    timeline.validate()?;
    let (w, h) = timeline.aspect.size();
    let fps = timeline.fps;
    let total = timeline.total_duration();
    let main_id = timeline.main_track_id();

    // The main track is the base picture.
    let main_clips: Vec<(usize, &Clip)> = timeline.clips_on_track(main_id);
    if main_clips.is_empty() {
        return Err(TimelineError::EmptyClips);
    }

    let mut cmd: Vec<String> = vec!["ffmpeg".to_string(), "-y".to_string()];

    // Inputs: clips on video tracks, plus title-track clips
    // with a src (their card is a picture input, like an
    // overlay clip). A text-only title needs no input, and
    // audio clips get theirs in the loop below. Remember each
    // clip's input index (global clip order is not the input
    // order once audio/title clips are skipped).
    let clip_kinds: Vec<TrackKind> = timeline
        .clips
        .iter()
        .map(|c| {
            timeline
                .tracks
                .iter()
                .find(|t| t.id == c.track)
                .map(|t| t.kind)
                .unwrap_or(TrackKind::Video)
        })
        .collect();
    let mut input_index: Vec<Option<usize>> = vec![None; timeline.clips.len()];
    let mut audio_input_index: Vec<Option<usize>> = vec![None; timeline.clips.len()];
    // A muted audio track contributes nothing at all — not
    // even an input — so its sources never reach ffmpeg.
    let clip_muted: Vec<bool> = timeline
        .clips
        .iter()
        .map(|c| {
            timeline
                .tracks
                .iter()
                .find(|t| t.id == c.track)
                .map(|t| t.muted)
                .unwrap_or(false)
        })
        .collect();
    // Same rule for a hidden title track: its cards are never
    // overlaid, so they must not become inputs either — a
    // missing card file on a hidden track must not fail the
    // render. (Hidden video overlay tracks still get inputs
    // today, PUSH-76 behaviour; aligning that is a later step.)
    let clip_visible: Vec<bool> = timeline
        .clips
        .iter()
        .map(|c| {
            timeline
                .tracks
                .iter()
                .find(|t| t.id == c.track)
                .map(|t| t.visible)
                .unwrap_or(true)
        })
        .collect();
    let mut next_input = 0usize;
    for (gi, clip) in timeline.clips.iter().enumerate() {
        if clip_kinds[gi] == TrackKind::Audio
            || (clip_kinds[gi] == TrackKind::Title
                && (clip.src.trim().is_empty() || !clip_visible[gi]))
        {
            continue;
        }
        let is_image = is_still_image_src(&clip.src);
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
        input_index[gi] = Some(next_input);
        next_input += 1;
    }
    // Audio-track clips follow the video inputs, in clip
    // order, each as a plain `-i <src>` (no -loop/-t: an
    // audio clip is exactly its own file). Muted or zero-volume
    // audio clips (or files probed without audio) need no input.
    for (gi, clip) in timeline.clips.iter().enumerate() {
        if clip_kinds[gi] != TrackKind::Audio
            || !clip_has_usable_audio(clip, clip_muted[gi], options)
        {
            continue;
        }
        cmd.push("-i".to_string());
        cmd.push(clip.src.clone());
        audio_input_index[gi] = Some(next_input);
        next_input += 1;
    }
    if let Some(bgm) = &timeline.bgm {
        cmd.push("-stream_loop".to_string());
        cmd.push("-1".to_string());
        cmd.push("-i".to_string());
        cmd.push(bgm.src.clone());
    }
    let bgm_idx = next_input;

    // Filtergraph: scale/crop each main-track clip to the
    // target frame, then join them with xfade / concat. The
    // base picture is a sequence of segments: each main-track
    // clip, plus a blank segment wherever a clip's explicit
    // `start` leaves a gap before it (PUSH-84) — a black
    // `nullsrc` of the same size, frame rate and pixel format,
    // joined with concat. A transition can only join a clip
    // at its sequential position, so a gap and an xfade never
    // meet: a segment pair xfade-joins only when both are
    // clips joined by a transition, everything else concats.
    let mut filters: Vec<String> = Vec::new();
    for &(gi, clip) in &main_clips {
        let inp = input_index[gi].expect("main-track clip is a video input");
        let vtrim = video_trim_expr(clip, clip.duration);
        filters.push(format!(
            "[{inp}:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,format=yuv420p,{vtrim},setpts=PTS-STARTPTS,fps={fps}[v{gi}]",
            inp = inp,
            w = w,
            h = h,
            vtrim = vtrim,
            fps = fps,
            gi = gi,
        ));
    }
    // Segments in play order: (label, duration, global clip
    // index — None for a blank gap segment). The cursor runs
    // over window ends, so a transition-joined clip (which
    // starts before the previous window ends) never opens a
    // gap, and a sequential clip starts exactly at the cursor.
    let mut segments: Vec<(String, Tick, Option<usize>)> = Vec::new();
    let mut cursor = Tick::ZERO;
    for (gi, start, end) in timeline.track_windows(main_id) {
        if start > cursor {
            let gap = start - cursor;
            let label = format!("blk{gi}");
            // PUSH-90: a set gap color renders the blank
            // segment with the ffmpeg `color` source
            // (`0xRRGGBB`); unset stays the black `nullsrc`
            // of PUSH-84. The color is validated as
            // `#RRGGBB` by `Timeline::validate` before any
            // plan is built, so the slice below is safe.
            let source = match &timeline.gap_color {
                Some(color) => format!(
                    "color=c=0x{hex}:size={w}x{h}:duration={gap:.3}:rate={fps}",
                    hex = &color[1..],
                    w = w,
                    h = h,
                    gap = gap.to_seconds(),
                    fps = fps,
                ),
                None => format!(
                    "nullsrc=size={w}x{h}:duration={gap:.3}:rate={fps}",
                    w = w,
                    h = h,
                    gap = gap.to_seconds(),
                    fps = fps,
                ),
            };
            filters.push(format!(
                "{source},format=yuv420p,setsar=1[{label}]",
                source = source,
                label = label,
            ));
            segments.push((label, gap, None));
        }
        segments.push((format!("v{gi}"), timeline.clips[gi].duration, Some(gi)));
        cursor = end;
    }
    let mut cur = segments[0].0.clone();
    let mut offset = segments[0].1;
    for (n, win) in segments.windows(2).enumerate() {
        let (_, _, prev_gi) = &win[0];
        let (next_label, next_dur, next_gi) = &win[1];
        // A transition joins two clips only when they are
        // globally adjacent main-track clips; a gap segment
        // can never be transition-joined.
        let joined = match (prev_gi, next_gi) {
            (Some(p), Some(q)) => *q == *p + 1 && timeline.transition_at(*p).is_some(),
            _ => false,
        };
        if joined {
            // A transition joins these two clips: xfade, with
            // the duration clamped to 1 s like the prototype.
            let p = prev_gi.unwrap();
            let t = timeline
                .transition_at(p)
                .expect("joined pair has a transition");
            let d = t.duration.min(Tick::SECOND);
            let kind = t.kind.xfade_name();
            let nxt = format!("x{p}");
            filters.push(format!(
                "[{cur}][{next_label}]xfade=transition={kind}:duration={d}:offset={off:.3}[{nxt}]",
                cur = cur,
                next_label = next_label,
                kind = kind,
                d = d.to_seconds(),
                off = (offset - d).to_seconds(),
                nxt = nxt,
            ));
            cur = nxt;
            offset += *next_dur - d;
        } else {
            // No transition joins them (a gap segment, an
            // overlay clip between them in global order, or
            // the transitions array is shorter): hard cut via
            // concat, so the second segment stays in the
            // output.
            let nxt = format!("c{n}");
            filters.push(format!(
                "[{cur}][{next_label}]concat=n=2:v=1:a=0[{nxt}]",
                cur = cur,
                next_label = next_label,
                nxt = nxt,
            ));
            cur = nxt;
            offset += *next_dur;
        }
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

    // Overlay video tracks, in tracks[] order: each clip is a
    // picture-in-picture (half the frame width, bottom-right
    // with a 20 px margin) shown only during its span on its
    // own track. Clips on one track that a transition joins
    // are xfade-joined first (same rules as the main track:
    // duration clamped to 1 s, the overlap shortens the
    // track), then the joined stream is overlaid once with a
    // single enable window. The overlay chain keeps alpha
    // (yuva420p) so a transparent PNG overlays instead of
    // covering.
    let pip_w = w / 2;
    for track in &timeline.tracks {
        if track.kind != TrackKind::Video || track.id == main_id || !track.visible {
            continue;
        }
        let track_clips = timeline.clips_on_track(&track.id);
        let mut track_time = Tick::ZERO;
        let mut i = 0usize;
        while i < track_clips.len() {
            // Grow a chain of consecutive clips joined by a
            // transition (globally adjacent, like the main
            // track). A chain of one is the old single-clip
            // path; a longer chain is xfade-joined and its
            // span is the durations minus the overlaps.
            let mut chain: Vec<(usize, &Clip)> = vec![track_clips[i]];
            let mut chain_span = track_clips[i].1.duration;
            while i + 1 < track_clips.len() {
                let (prev_gi, _) = track_clips[i];
                let (next_gi, next) = track_clips[i + 1];
                let joined = next_gi == prev_gi + 1 && timeline.transition_at(prev_gi).is_some();
                if !joined {
                    break;
                }
                let d = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition")
                    .duration
                    .min(Tick::SECOND);
                chain.push(track_clips[i + 1]);
                chain_span += next.duration - d;
                i += 1;
            }
            // An explicit start places the chain at that time;
            // otherwise it follows the previous chain on the
            // track (same rule as `Timeline::track_windows`).
            let start = chain[0].1.start.unwrap_or(track_time);
            track_time = start + chain_span;
            i += 1;
            if start >= total {
                continue;
            }
            let end = (start + chain_span).min(total);
            let shown = end - start;
            // Scale every clip in the chain to PiP size. A
            // lone clip is trimmed to what is shown (the old
            // behaviour); chained clips are trimmed to their
            // own duration and the joined stream is cut to
            // `shown` below, so a chain running past the
            // total length does not dangle.
            for &(gi, clip) in &chain {
                let inp = input_index[gi].expect("overlay clip is a video input");
                let dur = if chain.len() == 1 {
                    shown
                } else {
                    clip.duration
                };
                let vtrim = video_trim_expr(clip, dur);
                filters.push(format!(
                    "[{inp}:v]scale={pip_w}:-2,setsar=1,format=yuva420p,{vtrim},setpts=PTS-STARTPTS,fps={fps}[ov{gi}]",
                    inp = inp,
                    pip_w = pip_w,
                    vtrim = vtrim,
                    fps = fps,
                    gi = gi,
                ));
            }
            // xfade-join the chain, exactly like the main
            // track.
            let mut cur = format!("ov{}", chain[0].0);
            let mut offset = chain[0].1.duration;
            for win in chain.windows(2) {
                let (prev_gi, _) = win[0];
                let (next_gi, next) = win[1];
                let t = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition");
                let d = t.duration.min(Tick::SECOND);
                let kind = t.kind.xfade_name();
                let nxt = format!("ox{prev_gi}");
                filters.push(format!(
                    "[{cur}][ov{next_gi}]xfade=transition={kind}:duration={d}:offset={off:.3}[{nxt}]",
                    cur = cur,
                    next_gi = next_gi,
                    kind = kind,
                    d = d.to_seconds(),
                    off = (offset - d).to_seconds(),
                    nxt = nxt,
                ));
                cur = nxt;
                offset += next.duration - d;
            }
            if chain.len() > 1 {
                let trimmed = format!("ot{}", chain[0].0);
                filters.push(format!(
                    "[{cur}]trim=0:{shown},setpts=PTS-STARTPTS[{trimmed}]",
                    cur = cur,
                    shown = shown.to_seconds(),
                    trimmed = trimmed,
                ));
                cur = trimmed;
            }
            let nxt = format!("ol{}", chain[0].0);
            filters.push(format!(
                "[{last_v}][{cur}]overlay=x='W-w-20':y='H-h-20':enable='between(t,{s:.3},{e:.3})'[{nxt}]",
                last_v = last_v,
                cur = cur,
                s = start.to_seconds(),
                e = end.to_seconds(),
                nxt = nxt,
            ));
            last_v = nxt;
        }
    }

    // Title tracks, in tracks[] order: each card is scaled /
    // cropped to the full frame and overlaid opaque at 0,0,
    // shown only during its window on its own track (see
    // `title_windows`). Clips on one track that a transition
    // joins are xfade-joined first (same rules as the
    // overlay video tracks: duration clamped to 1 s, the
    // overlap shortens the track), then the joined stream is
    // overlaid once with a single enable window. A text-only
    // title has no card, so it breaks a card chain — its
    // caption still rides the ASS pass below — unless
    // `title_card_color` is set (PUSH-92): then it gets a
    // solid-color card of its own (same ffmpeg `color`
    // source as a gap segment), overlaid for its own window.
    // Cards stack in track order, later tracks above earlier
    // ones, and above the video overlays.
    let windows = title_windows(timeline);
    let mut wi = 0usize;
    while wi < windows.len() {
        // Grow a chain of consecutive card clips joined by a
        // transition (globally adjacent, like the overlay
        // tracks). A chain of one is the old single-card
        // path; a longer chain is xfade-joined and its span
        // is the durations minus the overlaps.
        let mut chain: Vec<(usize, Tick, Tick)> = vec![windows[wi]];
        while wi + 1 < windows.len() {
            let (prev_gi, _, _) = windows[wi];
            let (next_gi, _, _) = windows[wi + 1];
            let prev_clip = &timeline.clips[prev_gi];
            let next_clip = &timeline.clips[next_gi];
            let joined = next_gi == prev_gi + 1
                && prev_clip.track == next_clip.track
                && !prev_clip.src.trim().is_empty()
                && !next_clip.src.trim().is_empty()
                && timeline.transition_at(prev_gi).is_some();
            if !joined {
                break;
            }
            chain.push(windows[wi + 1]);
            wi += 1;
        }
        let (first_gi, start, _) = chain[0];
        // The chain ends where its last card's window ends:
        // that is the natural chain end (start + durations
        // minus overlaps, clamped to the total), except when
        // the last card is joined to a following text-only
        // title — then the chain leaves exactly when that
        // title starts, so the bare picture is behind its
        // caption.
        let (_, _, end) = chain[chain.len() - 1];
        let shown = end - start;
        wi += 1;
        // A text-only title has no card: it forms a chain of
        // one and contributes no filter here — its caption
        // rides the ASS pass below — unless a
        // `title_card_color` is set (PUSH-92): then it gets
        // a solid-color full-frame card behind its caption,
        // rendered with the same ffmpeg `color` source as a
        // gap segment. The color is validated as `#RRGGBB`
        // by `Timeline::validate` before any plan is built,
        // so the slice below is safe.
        if timeline.clips[first_gi].src.trim().is_empty() {
            if let Some(color) = &timeline.title_card_color {
                let card = format!("tc{first_gi}");
                filters.push(format!(
                    "color=c=0x{hex}:size={w}x{h}:duration={shown:.3}:rate={fps},format=yuv420p,setsar=1[{card}]",
                    hex = &color[1..],
                    w = w,
                    h = h,
                    shown = shown.to_seconds(),
                    fps = fps,
                    card = card,
                ));
                let nxt = format!("tl{first_gi}");
                filters.push(format!(
                    "[{last_v}][{card}]overlay=x=0:y=0:enable='between(t,{s:.3},{e:.3})'[{nxt}]",
                    last_v = last_v,
                    card = card,
                    s = start.to_seconds(),
                    e = end.to_seconds(),
                    nxt = nxt,
                ));
                last_v = nxt;
            }
            continue;
        }
        // Scale/crop every card in the chain to the full
        // frame. A lone card is trimmed to what is shown
        // (the old behaviour); chained cards are trimmed to
        // their own duration and the joined stream is cut to
        // `shown` below, so a chain running past the total
        // length does not dangle.
        for &(gi, _, _) in &chain {
            let inp = input_index[gi].expect("title card is a video input");
            let dur = if chain.len() == 1 {
                shown
            } else {
                timeline.clips[gi].duration
            };
            let scaled = format!("tc{gi}");
            let vtrim = video_trim_expr(&timeline.clips[gi], dur);
            filters.push(format!(
                "[{inp}:v]scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,format=yuva420p,{vtrim},setpts=PTS-STARTPTS,fps={fps}[{scaled}]",
                inp = inp,
                w = w,
                h = h,
                vtrim = vtrim,
                fps = fps,
                scaled = scaled,
            ));
        }
        // xfade-join the chain, exactly like the overlay
        // tracks.
        let mut cur = format!("tc{}", chain[0].0);
        let mut offset = timeline.clips[chain[0].0].duration;
        for win in chain.windows(2) {
            let (prev_gi, _, _) = win[0];
            let (next_gi, _, _) = win[1];
            let t = timeline
                .transition_at(prev_gi)
                .expect("joined pair has a transition");
            let d = t.duration.min(Tick::SECOND);
            let kind = t.kind.xfade_name();
            let nxt = format!("tx{prev_gi}");
            filters.push(format!(
                "[{cur}][tc{next_gi}]xfade=transition={kind}:duration={d}:offset={off:.3}[{nxt}]",
                cur = cur,
                next_gi = next_gi,
                kind = kind,
                d = d.to_seconds(),
                off = (offset - d).to_seconds(),
                nxt = nxt,
            ));
            cur = nxt;
            offset += timeline.clips[next_gi].duration - d;
        }
        if chain.len() > 1 {
            let trimmed = format!("tt{}", chain[0].0);
            filters.push(format!(
                "[{cur}]trim=0:{shown},setpts=PTS-STARTPTS[{trimmed}]",
                cur = cur,
                shown = shown.to_seconds(),
                trimmed = trimmed,
            ));
            cur = trimmed;
        }
        let nxt = format!("tl{}", chain[0].0);
        filters.push(format!(
            "[{last_v}][{cur}]overlay=x=0:y=0:enable='between(t,{s:.3},{e:.3})'[{nxt}]",
            last_v = last_v,
            cur = cur,
            s = start.to_seconds(),
            e = end.to_seconds(),
            nxt = nxt,
        ));
        last_v = nxt;
    }

    if needs_ass(timeline) {
        // The ASS file itself is written by the caller next to the
        // output (same name, .ass extension), matching the prototype.
        // Here we only reference it in the filtergraph.
        let ass = std::path::Path::new(output).with_extension("ass");
        filters.push(format!("[{last_v}]subtitles='{}'[vsub]", ass.display()));
        last_v = "vsub".to_string();
    }

    // Audio mix assembly:
    // 1. Main video track's own audio (when the main track is not
    //    muted and at least one clip has usable audio). Segments
    //    without audio (blank gaps, images, muted/zero-volume clips,
    //    or probed silent videos) emit exact-duration `anullsrc`
    //    silence and join with `acrossfade` (where video uses `xfade`)
    //    or `concat=n=2:v=0:a=1` (hard cuts / gaps) so A/V stays in
    //    lockstep.
    // 2. Non-muted overlay video tracks' own audio (chained like
    //    audio tracks, with `anullsrc` fallback for silent members).
    // 3. External `TrackKind::Audio` tracks.
    // 4. BGM (auto-looped with `-stream_loop -1`, trimmed to total).
    let mut audio_labels: Vec<String> = Vec::new();
    let main_track_muted = timeline
        .tracks
        .iter()
        .find(|t| t.id == main_id)
        .map(|t| t.muted)
        .unwrap_or(false);
    let main_has_audio = !main_track_muted
        && main_clips
            .iter()
            .any(|&(_, clip)| clip_has_usable_audio(clip, false, options));
    if main_has_audio {
        for (seg_idx, (_, seg_dur, seg_gi)) in segments.iter().enumerate() {
            let label = format!("ma{seg_idx}");
            match seg_gi {
                Some(gi) if clip_has_usable_audio(&timeline.clips[*gi], false, options) => {
                    let clip = &timeline.clips[*gi];
                    let inp = input_index[*gi].expect("main-track clip is a video input");
                    let atrim = audio_trim_expr(clip, *seg_dur, true);
                    let vol = volume_filter_suffix(clip);
                    filters.push(format!(
                        "[{inp}:a]aformat=sample_rates=48000:channel_layouts=stereo,{atrim},asetpts=PTS-STARTPTS{vol}[{label}]",
                    ));
                }
                _ => {
                    filters.push(silence_filter(*seg_dur, &label));
                }
            }
        }
        let mut cur_a = "ma0".to_string();
        for (n, win) in segments.windows(2).enumerate() {
            let (_, _, prev_gi) = &win[0];
            let (_, _, next_gi) = &win[1];
            let next_a = format!("ma{}", n + 1);
            let joined = match (prev_gi, next_gi) {
                (Some(p), Some(q)) => *q == *p + 1 && timeline.transition_at(*p).is_some(),
                _ => false,
            };
            if joined {
                let p = prev_gi.unwrap();
                let t = timeline
                    .transition_at(p)
                    .expect("joined pair has a transition");
                let d = t.duration.min(Tick::SECOND);
                let nxt = format!("max{p}");
                filters.push(format!(
                    "[{cur_a}][{next_a}]acrossfade=d={d}[{nxt}]",
                    d = d.to_seconds(),
                ));
                cur_a = nxt;
            } else {
                let nxt = format!("mac{n}");
                filters.push(format!("[{cur_a}][{next_a}]concat=n=2:v=0:a=1[{nxt}]"));
                cur_a = nxt;
            }
        }
        audio_labels.push(cur_a);
    }

    // Overlay video tracks' audio (non-muted video tracks other than main).
    for track in &timeline.tracks {
        if track.kind != TrackKind::Video || track.id == main_id || track.muted {
            continue;
        }
        let track_clips = timeline.clips_on_track(&track.id);
        let mut track_time = Tick::ZERO;
        let mut i = 0usize;
        while i < track_clips.len() {
            let mut chain: Vec<(usize, &Clip)> = vec![track_clips[i]];
            let mut chain_span = track_clips[i].1.duration;
            while i + 1 < track_clips.len() {
                let (prev_gi, _) = track_clips[i];
                let (next_gi, next) = track_clips[i + 1];
                let joined = next_gi == prev_gi + 1 && timeline.transition_at(prev_gi).is_some();
                if !joined {
                    break;
                }
                let d = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition")
                    .duration
                    .min(Tick::SECOND);
                chain.push(track_clips[i + 1]);
                chain_span += next.duration - d;
                i += 1;
            }
            let start = chain[0].1.start.unwrap_or(track_time);
            track_time = start + chain_span;
            i += 1;
            if start >= total {
                continue;
            }
            if !chain
                .iter()
                .any(|&(_, clip)| clip_has_usable_audio(clip, false, options))
            {
                continue;
            }
            let end = (start + chain_span).min(total);
            let shown = end - start;
            for &(gi, clip) in &chain {
                let dur = if chain.len() == 1 {
                    shown
                } else {
                    clip.duration
                };
                let label = format!("ova{gi}");
                if clip_has_usable_audio(clip, false, options) {
                    let inp = input_index[gi].expect("overlay clip is a video input");
                    let atrim = audio_trim_expr(clip, dur, true);
                    let vol = volume_filter_suffix(clip);
                    filters.push(format!(
                        "[{inp}:a]aformat=sample_rates=48000:channel_layouts=stereo,{atrim},asetpts=PTS-STARTPTS{vol}[{label}]",
                    ));
                } else {
                    filters.push(silence_filter(dur, &label));
                }
            }
            let mut cur = format!("ova{}", chain[0].0);
            for win in chain.windows(2) {
                let (prev_gi, _) = win[0];
                let (next_gi, _) = win[1];
                let t = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition");
                let d = t.duration.min(Tick::SECOND);
                let nxt = format!("ovax{prev_gi}");
                filters.push(format!(
                    "[{cur}][ova{next_gi}]acrossfade=d={d}[{nxt}]",
                    d = d.to_seconds(),
                ));
                cur = nxt;
            }
            if chain.len() > 1 {
                let trimmed = format!("ovat{}", chain[0].0);
                filters.push(format!(
                    "[{cur}]atrim=0:{shown},asetpts=PTS-STARTPTS[{trimmed}]",
                    shown = shown.to_seconds(),
                ));
                cur = trimmed;
            }
            let delayed = format!("ovad{}", chain[0].0);
            let ms = start.to_millis();
            filters.push(format!("[{cur}]adelay={ms}|{ms}[{delayed}]"));
            audio_labels.push(delayed);
        }
    }

    // Audio tracks, in tracks[] order: clips on one track
    // play in order from t=0 of that track, unless a clip
    // carries an explicit `start` — then it plays at that
    // time, and the following clips follow it. Clips a
    // transition joins are acrossfade-joined first (same
    // rules as the video xfade: duration clamped to 1 s,
    // the overlap shortens the track), then the joined
    // stream is delayed to its start with adelay. Muted
    // tracks are skipped entirely. Every chain is
    // normalised to 48 kHz stereo first, so amix /
    // acrossfade never fail on mismatched sample rates or
    // channel layouts.
    for track in &timeline.tracks {
        if track.kind != TrackKind::Audio || track.muted {
            continue;
        }
        let track_clips = timeline.clips_on_track(&track.id);
        let mut track_time = Tick::ZERO;
        let mut i = 0usize;
        while i < track_clips.len() {
            // Grow a chain of consecutive clips joined by a
            // transition (globally adjacent, like the overlay
            // tracks). A chain of one is the single-clip path;
            // a longer chain is acrossfade-joined and its span
            // is the durations minus the overlaps.
            let mut chain: Vec<(usize, &Clip)> = vec![track_clips[i]];
            let mut chain_span = track_clips[i].1.duration;
            while i + 1 < track_clips.len() {
                let (prev_gi, _) = track_clips[i];
                let (next_gi, next) = track_clips[i + 1];
                let joined = next_gi == prev_gi + 1 && timeline.transition_at(prev_gi).is_some();
                if !joined {
                    break;
                }
                let d = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition")
                    .duration
                    .min(Tick::SECOND);
                chain.push(track_clips[i + 1]);
                chain_span += next.duration - d;
                i += 1;
            }
            // An explicit start places the chain at that time;
            // otherwise it follows the previous chain on the
            // track (same rule as `Timeline::track_windows`).
            let start = chain[0].1.start.unwrap_or(track_time);
            track_time = start + chain_span;
            i += 1;
            if start >= total {
                continue;
            }
            if !chain
                .iter()
                .any(|&(_, clip)| clip_has_usable_audio(clip, false, options))
            {
                continue;
            }
            let end = (start + chain_span).min(total);
            let shown = end - start;
            // Normalise every clip in the chain. A lone clip
            // is trimmed to what is shown; chained clips are
            // trimmed to their own duration and the joined
            // stream is cut to `shown` below, so a chain
            // running past the total length does not dangle.
            for &(gi, clip) in &chain {
                let dur = if chain.len() == 1 {
                    shown
                } else {
                    clip.duration
                };
                if clip_has_usable_audio(clip, false, options) {
                    let inp = audio_input_index[gi].expect("audio clip is an audio input");
                    let atrim = audio_trim_expr(clip, dur, false);
                    let vol = volume_filter_suffix(clip);
                    filters.push(format!(
                        "[{inp}:a]aformat=sample_rates=48000:channel_layouts=stereo,{atrim},asetpts=PTS-STARTPTS{vol}[a{gi}]",
                    ));
                } else {
                    filters.push(silence_filter(dur, &format!("a{gi}")));
                }
            }
            // acrossfade-join the chain. Unlike xfade there
            // is no offset parameter: acrossfade always fades
            // the end of the first input into the start of the
            // second, so the joined length is the durations
            // minus the overlaps, exactly the chain span.
            let mut cur = format!("a{}", chain[0].0);
            for win in chain.windows(2) {
                let (prev_gi, _) = win[0];
                let (next_gi, _) = win[1];
                let t = timeline
                    .transition_at(prev_gi)
                    .expect("joined pair has a transition");
                let d = t.duration.min(Tick::SECOND);
                let nxt = format!("ax{prev_gi}");
                filters.push(format!(
                    "[{cur}][a{next_gi}]acrossfade=d={d}[{nxt}]",
                    cur = cur,
                    next_gi = next_gi,
                    d = d.to_seconds(),
                    nxt = nxt,
                ));
                cur = nxt;
            }
            if chain.len() > 1 {
                let trimmed = format!("at{}", chain[0].0);
                filters.push(format!(
                    "[{cur}]atrim=0:{shown},asetpts=PTS-STARTPTS[{trimmed}]",
                    cur = cur,
                    shown = shown.to_seconds(),
                    trimmed = trimmed,
                ));
                cur = trimmed;
            }
            let delayed = format!("ad{}", chain[0].0);
            let ms = start.to_millis();
            filters.push(format!(
                "[{cur}]adelay={ms}|{ms}[{delayed}]",
                cur = cur,
                ms = ms,
                delayed = delayed,
            ));
            audio_labels.push(delayed);
        }
    }

    let mut audio_maps: Vec<String> = Vec::new();
    if let Some(bgm) = &timeline.bgm {
        let total_secs = total.to_seconds();
        let bgm_fade = 1.0f64.min(total_secs / 2.0);
        filters.push(format!(
            "[{bgm_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{total:.3},asetpts=PTS-STARTPTS,afade=t=in:st=0:d={fade},afade=t=out:st={out:.3}:d={fade},volume={vol}[abgm]",
            bgm_idx = bgm_idx,
            total = total_secs,
            fade = bgm_fade,
            out = (total_secs - bgm_fade).max(0.0),
            vol = bgm.volume,
        ));
        audio_labels.push("abgm".to_string());
    }
    // No audio source at all: silent output. One source:
    // map it directly, no amix. Two or more: mix them.
    match audio_labels.len() {
        0 => audio_maps.push("-an".to_string()),
        1 => {
            audio_maps.push("-map".to_string());
            audio_maps.push(format!("[{}]", audio_labels[0]));
        }
        n => {
            let inputs: String = audio_labels.iter().map(|l| format!("[{l}]")).collect();
            filters.push(format!(
                "{inputs}amix=inputs={n}:normalize=0[aout]",
                inputs = inputs,
                n = n,
            ));
            audio_maps.push("-map".to_string());
            audio_maps.push("[aout]".to_string());
        }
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
    ]);
    if !audio_labels.is_empty() {
        cmd.extend(["-c:a".to_string(), "aac".to_string()]);
    }
    cmd.extend([
        "-movflags".to_string(),
        "+faststart".to_string(),
        output.to_string(),
    ]);
    Ok(cmd)
}

/// Build the ASS subtitle text for a timeline, same layout
/// as the Python prototype (Noto Sans CJK SC, 64pt, bottom).
/// Title-track captions ride the same file as a second style
/// (`Title`, 96pt, middle-centre), one dialogue per caption
/// window (see [`title_windows`]), so a caption is burned on
/// top of its card — or straight onto the picture when the
/// title has no card. With `subtitle_bg_color` set (PUSH-93),
/// the `Default` style draws an opaque box behind the
/// subtitle text (`BorderStyle=4`, `BackColour` = the color
/// converted to `&H00BBGGRR`, `Shadow=0`); the
/// `Title` style never gets a box. `BorderStyle=4` (per-line
/// box) is used instead of `3` because this machine's libass
/// 0.17.1 draws no box at all for `3` (verified 2026-12-01).
/// The box has 12px of padding per side (PUSH-112): libass
/// expands a `BorderStyle=4` box by exactly `Outline` on
/// every side, so the style sets `Outline=12` — about 19% of
/// the 64pt font size, enough breathing room without a fat
/// box (verified 2026-12-01: "字幕测试" at 64pt went from a
/// 177x64 box at `Outline=0` to 201x88 at `Outline=12`, and a
/// two-line subtitle's two boxes merge into one continuous
/// block). `OutlineColour` is fully transparent (`&HFF000000`)
/// so the 12px outline stroke around the glyphs themselves
/// is invisible — the white text renders pixel-identically to
/// `Outline=0` (same white-pixel count in the same test).
/// With `subtitle_bg_opacity` set as well (PUSH-94), the
/// box alpha byte follows the opacity: 100 is opaque (`00`,
/// the PUSH-93 output), 50 is half (`80`), 0 is invisible
/// (`FF`). Without a color the opacity has no visual effect
/// and the style line is exactly the old one.
pub fn build_ass(timeline: &Timeline) -> String {
    let (w, h) = timeline.aspect.size();
    let total = timeline.total_duration();
    // Subtitle background (PUSH-93, opacity PUSH-94):
    // without a color the style line is exactly the old
    // one; with one, the box form, its BackColour alpha
    // byte from `subtitle_bg_opacity` (`None` = opaque).
    // An invalid color can only arrive from an unvalidated
    // timeline, so it falls back to no box.
    let default_style = match &timeline.subtitle_bg_color {
        Some(hex) if is_valid_hex_color(hex) => format!(
            "Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&HFF000000,{},0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1",
            ass_bgr_color_alpha(hex, timeline.subtitle_bg_opacity)
        ),
        _ => "Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,80,80,140,1"
            .to_string(),
    };
    let mut custom_title_styles: Vec<String> = Vec::new();
    let mut title_dialogues: Vec<String> = Vec::new();
    // Title-track captions: one dialogue per window. Clips without
    // a custom `title_style` (or with the default look) use the
    // built-in `Title` style; clips with custom position / size /
    // outline / colors get their own `Title_{gi}` style line.
    for (gi, start, end) in title_windows(timeline) {
        let clip = &timeline.clips[gi];
        let caption = clip.caption.as_deref().unwrap_or("").trim();
        if caption.is_empty() {
            continue;
        }
        let style_name = match &clip.title_style {
            Some(style) if !style.is_default_look() => {
                let name = format!("Title_{gi}");
                let pos = style.position.unwrap_or(TitlePosition::Center);
                let fs = style.font_size.unwrap_or(96);
                let primary = style
                    .color
                    .as_deref()
                    .filter(|hex| is_valid_hex_color(hex))
                    .map(|hex| ass_bgr_color_alpha(hex, None))
                    .unwrap_or_else(|| "&H00FFFFFF".to_string());
                let outline_col = style
                    .outline_color
                    .as_deref()
                    .filter(|hex| is_valid_hex_color(hex))
                    .map(|hex| ass_bgr_color_alpha(hex, None))
                    .unwrap_or_else(|| "&H80000000".to_string());
                let outline = format_ass_outline(style.outline.unwrap_or(2.0));
                let align = pos.ass_alignment();
                let margin_v = style.margin_v.unwrap_or_else(|| pos.default_margin_v(h));
                custom_title_styles.push(format!(
                    "Style: {name},Noto Sans CJK SC,{fs},{primary},&H000000FF,{outline_col},&H80000000,1,0,0,0,100,100,0,0,1,{outline},0,{align},80,80,{margin_v},1",
                ));
                name
            }
            _ => "Title".to_string(),
        };
        let text = caption.replace('\n', "\\N");
        title_dialogues.push(format!(
            "Dialogue: 0,{},{},{},,0,0,0,,{}",
            fmt_ass_time(start),
            fmt_ass_time(end),
            style_name,
            text
        ));
    }
    let mut lines: Vec<String> = vec![
        "[Script Info]".to_string(),
        "ScriptType: v4.00+".to_string(),
        format!("PlayResX: {w}"),
        format!("PlayResY: {h}"),
        String::new(),
        "[V4+ Styles]".to_string(),
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding".to_string(),
        default_style,
        "Style: Title,Noto Sans CJK SC,96,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,2,0,5,80,80,0,1".to_string(),
    ];
    lines.extend(custom_title_styles);
    lines.extend([
        String::new(),
        "[Events]".to_string(),
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
            .to_string(),
    ]);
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
    lines.extend(title_dialogues);
    lines.join("\n")
}

fn format_ass_outline(v: f64) -> String {
    if !v.is_finite() || v < 0.0 {
        return "2".to_string();
    }
    if (v - v.round()).abs() < 1e-6 {
        format!("{}", v.round() as i64)
    } else {
        format!("{v:.2}")
            .trim_end_matches('0')
            .trim_end_matches('.')
            .to_string()
    }
}

/// Convert a validated `#RRGGBB` hex color to an ASS
/// `&HAABBGGRR` color, with an explicit box opacity
/// (PUSH-94): `None` is fully opaque (alpha `00`),
/// `#ff0000` (red) becomes `&H000000FF`, `#1a2b3c`
/// becomes `&H003C2B1A`. `Some(100)` is fully opaque,
/// `Some(0)` is fully transparent (alpha `FF`, the box is
/// invisible), `Some(50)` lands halfway (alpha `80`). An
/// out-of-range opacity (only reachable from an unvalidated
/// timeline) falls back to opaque, the PUSH-93 behavior; a
/// bad hex still falls back to `&H80000000`, so a bad value
/// can never corrupt the ASS file.
fn ass_bgr_color_alpha(hex: &str, opacity: Option<u8>) -> String {
    if !is_valid_hex_color(hex) {
        return "&H80000000".to_string();
    }
    format!(
        "&H{}{}{}{}",
        ass_alpha_byte(opacity),
        hex[5..7].to_ascii_uppercase(),
        hex[3..5].to_ascii_uppercase(),
        hex[1..3].to_ascii_uppercase()
    )
}

/// The ASS alpha byte for a box opacity (PUSH-94):
/// `None` (or an out-of-range value) is fully opaque
/// (`00`); `Some(100)` → `00`, `Some(50)` → `80`,
/// `Some(0)` → `FF`. ASS alpha is inverted: 00 opaque, FF
/// transparent. The byte is `round((100 - opacity) * 255 /
/// 100)` in integer math with half-up rounding, so 50 maps
/// to 128 (`80`), never to 127.
fn ass_alpha_byte(opacity: Option<u8>) -> String {
    let alpha = match opacity {
        Some(v) if v <= 100 => ((100u32 - v as u32) * 255 + 50) / 100,
        _ => 0,
    };
    format!("{alpha:02X}")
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
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-0".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: Some("青溪雪夜".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-1".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-0".into(),
                right: "clip-1".into(),
                index: None,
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

    fn two_track_sample() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-2".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-3".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-4".into(),
                    src: "pip.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-2".into(),
                right: "clip-3".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn two_track_plan_contains_overlay() {
        // v1: 3 + 3 - 0.5 = 5.5 total; the v2 clip plays 0..2
        // as picture-in-picture on top of it.
        let t = two_track_sample();
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        // Half-width PiP, bottom-right, visible 0..2 s only.
        assert!(
            joined.contains("scale=540:-2"),
            "PiP scale missing: {joined}"
        );
        assert!(
            joined.contains("overlay=x='W-w-20':y='H-h-20':enable='between(t,0.000,2.000)'"),
            "overlay filter missing: {joined}"
        );
        // The main chain is untouched: xfade still joins v1,
        // fade-out still starts at 5.0, and the final map is
        // the composited overlay output.
        assert!(joined.contains("xfade=transition=fade"));
        assert!(joined.contains("fade=t=out:st=5.000"));
        assert!(joined.contains("-map [ol2]"));
        assert!(!joined.contains("concat="), "no hard cut here: {joined}");
    }

    #[test]
    fn overlay_clips_are_sequential_within_their_track() {
        // Two clips on v2 (1 s + 2 s) play back to back from
        // t=0 of their own track, each with its own window.
        let mut t = two_track_sample();
        t.clips.push(Clip {
            id: "clip-5".into(),
            src: "pip2.webp".into(),
            duration: Tick::from_seconds(2.0),
            track: "v2".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        t.clips[2].duration = Tick::from_seconds(1.0);
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("enable='between(t,0.000,1.000)'"));
        assert!(joined.contains("enable='between(t,1.000,3.000)'"));
        assert_eq!(joined.matches("overlay=").count(), 2);
    }

    #[test]
    fn overlay_clip_with_explicit_start_plays_at_that_time() {
        // The v2 clip starts at 1 s (after a gap), not at 0:
        // its PiP window is 1..3, and a following sequential
        // clip follows it at 3.
        let mut t = two_track_sample();
        t.clips[2].start = Some(Tick::from_seconds(1.0));
        t.clips[2].duration = Tick::from_seconds(2.0);
        t.clips.push(Clip {
            id: "clip-6".into(),
            src: "pip2.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: "v2".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("enable='between(t,1.000,3.000)'"),
            "placed window: {joined}"
        );
        assert!(
            joined.contains("enable='between(t,3.000,4.000)'"),
            "follower window: {joined}"
        );
        assert_eq!(joined.matches("overlay=").count(), 2);
    }

    #[test]
    fn single_track_plan_has_no_overlay_or_concat() {
        // The old single-track shape plans exactly as before:
        // no overlay, no concat, subtitles still on [vsub].
        let cmd = plan_ffmpeg(&sample(), "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(!joined.contains("overlay="), "no overlay: {joined}");
        assert!(!joined.contains("concat="), "no concat: {joined}");
        assert!(joined.contains("-map [vsub]"));
    }

    #[test]
    fn main_clips_without_transition_use_concat() {
        // Three main clips but only one transition: clips 0-1
        // xfade, clips 1-2 hard-cut via concat, and the third
        // clip stays in the output (it used to be dropped).
        let mut t = sample();
        t.clips.push(Clip {
            id: "clip-7".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(3.0),
            track: DEFAULT_TRACK_ID.into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        // 3 + 3 + 3 - 0.5 = 8.5.
        assert_eq!(t.total_duration(), Tick::from_seconds(8.5));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 1);
        assert!(joined.contains("concat=n=2:v=1:a=0"));
        assert!(joined.contains("[v2]"), "third clip scaled: {joined}");
        assert!(joined.contains("fade=t=out:st=8.000"));
    }

    fn main_gap_sample() -> Timeline {
        // Main track only: A 2 s, B 2 s, no transitions, no
        // bgm, no subtitles.
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-8".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-9".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn main_track_leading_gap_renders_black_segment() {
        // PUSH-84: the first main clip starts at 1 s, so the
        // base opens with a 1 s black nullsrc segment, then
        // the two 2 s clips: total 5 s, two concats, no xfade.
        let mut t = main_gap_sample();
        t.clips[0].start = Some(Tick::from_seconds(1.0));
        assert_eq!(t.total_duration(), Tick::from_seconds(5.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("nullsrc=size=1080x1920:duration=1.000:rate=30"),
            "blank segment: {joined}"
        );
        assert!(
            joined.contains("[blk0][v0]concat="),
            "gap joins first clip: {joined}"
        );
        assert_eq!(joined.matches("concat=").count(), 2, "{joined}");
        assert!(!joined.contains("xfade="), "no xfade: {joined}");
        assert!(joined.contains("fade=t=out:st=4.500"));
    }

    #[test]
    fn main_track_gap_with_color_renders_color_segment() {
        // PUSH-90: with gap_color set, the blank segment is
        // a solid `color` source in that hex, not a black
        // nullsrc; without it the plan is unchanged.
        let mut t = main_gap_sample();
        t.clips[0].start = Some(Tick::from_seconds(1.0));
        t.gap_color = Some("#1a2b3c".into());
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("color=c=0x1a2b3c:size=1080x1920:duration=1.000:rate=30"),
            "color segment: {joined}"
        );
        assert!(!joined.contains("nullsrc="), "no black segment: {joined}");
        assert!(joined.contains("[blk0][v0]concat="));
        t.gap_color = None;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("nullsrc=size=1080x1920:duration=1.000:rate=30"),
            "default stays black: {joined}"
        );
    }

    #[test]
    fn main_track_mid_gap_renders_black_segment() {
        // PUSH-84: A 2 s at 0, B 2 s at 4 — a 2 s black
        // segment sits between them; total 6 s.
        let mut t = main_gap_sample();
        t.clips[1].start = Some(Tick::from_seconds(4.0));
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("nullsrc=size=1080x1920:duration=2.000:rate=30"),
            "blank segment: {joined}"
        );
        assert!(
            joined.contains("[v0][blk1]concat="),
            "first clip joins the gap: {joined}"
        );
        assert_eq!(joined.matches("concat=").count(), 2, "{joined}");
        assert!(joined.contains("fade=t=out:st=5.500"));
    }

    #[test]
    fn main_track_gap_with_transition_keeps_xfade() {
        // PUSH-84: A 2 s + B 2 s joined by a 0.5 s transition
        // (B at its sequential position 1.5, ends 3.5), then
        // C 1 s at 6 — a 0.5 s gap after the xfade chain.
        // Total 7 s: one xfade, one blank segment, two concats.
        let mut t = sample();
        t.bgm = None;
        t.subtitles.clear();
        t.clips.push(Clip {
            id: "clip-10".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: DEFAULT_TRACK_ID.into(),
            start: Some(Tick::from_seconds(6.0)),
            caption: None,
            ..Default::default()
        });
        assert_eq!(t.total_duration(), Tick::from_seconds(7.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 1, "{joined}");
        assert!(
            joined.contains("nullsrc=size=1080x1920:duration=0.500:rate=30"),
            "blank segment: {joined}"
        );
        assert_eq!(joined.matches("concat=").count(), 2, "{joined}");
        assert!(joined.contains("fade=t=out:st=6.500"));
    }

    #[test]
    fn hidden_overlay_track_is_skipped() {
        let mut t = two_track_sample();
        t.tracks[1].visible = false;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(!joined.contains("overlay="), "hidden track: {joined}");
        assert!(joined.contains("-map [vout]"));
    }

    #[test]
    fn overlay_beyond_total_is_clamped_and_skipped() {
        // Main track is 2 s; the v2 clips are 5 s then 1 s.
        // The first is trimmed to 0..2, the second starts at
        // 5 s, past the end, so it is skipped entirely.
        let mut t = two_track_sample();
        t.clips.truncate(2);
        t.clips[0].duration = Tick::from_seconds(2.0);
        t.clips[1].duration = Tick::from_seconds(2.0);
        t.transitions.clear();
        t.clips.push(Clip {
            id: "clip-11".into(),
            src: "pip.webp".into(),
            duration: Tick::from_seconds(5.0),
            track: "v2".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        t.clips.push(Clip {
            id: "clip-12".into(),
            src: "pip2.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: "v2".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        // Total is 2 + 2 = 4 (no transition), so the first
        // overlay clip is trimmed to 0..4 and the second (5..6)
        // is skipped.
        assert_eq!(t.total_duration(), Tick::from_seconds(4.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("overlay=").count(), 1);
        assert!(joined.contains("enable='between(t,0.000,4.000)'"));
        assert!(joined.contains("trim=0:4"), "trim clamped: {joined}");
        assert!(!joined.contains("between(t,5.000"), "late clip: {joined}");
    }

    #[test]
    fn overlay_tracks_stack_in_track_order() {
        // v2 paints first, v3 paints on top of it: the second
        // overlay filter reads the first one's output label.
        let mut t = two_track_sample();
        t.tracks.push(Track {
            id: "v3".into(),
            kind: TrackKind::Video,
            name: "V3".into(),
            visible: true,
            muted: false,
        });
        t.clips.push(Clip {
            id: "clip-13".into(),
            src: "top.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: "v3".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("overlay=").count(), 2);
        assert!(
            joined.contains("[ol2][ov3]overlay="),
            "v3 on top of v2: {joined}"
        );
        assert!(joined.contains("-map [ol3]"));
    }

    #[test]
    fn plan_without_main_track_clips_is_rejected() {
        // Clips only on the overlay track: there is no base
        // picture to render onto.
        let mut t = two_track_sample();
        t.clips.retain(|c| c.track == "v2");
        t.transitions.clear();
        assert!(matches!(
            plan_ffmpeg(&t, "out.mp4"),
            Err(TimelineError::EmptyClips)
        ));
    }

    fn overlay_transition_sample() -> Timeline {
        // The overlay clips come first in global order, so
        // the transition at boundary 0 joins them (both on
        // v2) and the main clip has no transition: total is
        // the main track only, 6 s. (PUSH-96: transitions
        // are sparse now, so an overlay pair at the end of
        // the global order can carry a transition too — see
        // `sparse_overlay_transition_at_end_of_global_order`
        // below; this sample keeps the old layout.)
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-14".into(),
                    src: "pip.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-15".into(),
                    src: "pip2.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-16".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(6.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-14".into(),
                right: "clip-15".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn overlay_transition_xfades_within_track() {
        // Two 2 s overlay clips joined by a 0.5 s cross-fade:
        // one xfade (offset 2 - 0.5 = 1.5), one overlay filter
        // with a single 0..3.5 enable window, both clips
        // scaled to PiP size. The main track has a single
        // clip, so the only xfade in the plan is the overlay
        // one; total stays the main track's 6 s.
        let t = overlay_transition_sample();
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 1, "{joined}");
        assert!(
            joined.contains("xfade=transition=fade:duration=0.5:offset=1.500"),
            "overlay xfade: {joined}"
        );
        assert_eq!(joined.matches("overlay=").count(), 1, "{joined}");
        assert!(
            joined.contains("overlay=x='W-w-20':y='H-h-20':enable='between(t,0.000,3.500)'"),
            "single enable window: {joined}"
        );
        assert_eq!(joined.matches("scale=540:-2").count(), 2, "{joined}");
        assert!(joined.contains("-map [ol0]"), "map: {joined}");
        assert!(!joined.contains("concat="), "no hard cut: {joined}");
        assert!(joined.contains("fade=t=out:st=5.500"), "fade-out: {joined}");
    }

    #[test]
    fn sparse_overlay_transition_at_end_of_global_order() {
        // PUSH-96: the overlay pair sits at the END of the
        // global order — [main 3 s, main 3 s, overlay 2 s,
        // overlay 2 s] — and its transition lives at boundary
        // 2, with no entries for boundaries 0 and 1. The
        // dense array could not express this at all. The
        // planner still xfade-joins the overlay chain: one
        // xfade (offset 2 - 0.5 = 1.5), one overlay filter
        // with a single 0..3.5 enable window; the main track
        // hard-cuts (concat) between its two clips, and the
        // total stays the main track's 6 s.
        let t = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "v2".into(),
                    kind: TrackKind::Video,
                    name: "画中画".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-17".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-18".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-19".into(),
                    src: "pip.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-20".into(),
                    src: "pip2.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-19".into(),
                right: "clip-20".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 1, "{joined}");
        assert!(
            joined.contains("xfade=transition=fade:duration=0.5:offset=1.500"),
            "overlay xfade: {joined}"
        );
        assert_eq!(joined.matches("overlay=").count(), 1, "{joined}");
        assert!(
            joined.contains("overlay=x='W-w-20':y='H-h-20':enable='between(t,0.000,3.500)'"),
            "single enable window: {joined}"
        );
        assert!(joined.contains("-map [ol2]"), "map: {joined}");
        assert!(joined.contains("concat="), "main track hard cut: {joined}");
    }

    #[test]
    fn overlay_chain_shortens_later_clips_on_same_track() {
        // A third overlay clip (1 s, no transition) follows
        // the xfade-joined pair: it starts at 2 + 2 - 0.5 =
        // 3.5, not at 4.0 — the transition overlap shortens
        // the track, exactly like the main track.
        let mut t = overlay_transition_sample();
        t.clips.insert(
            2,
            Clip {
                id: "clip-21".into(),
                src: "pip3.webp".into(),
                duration: Tick::from_seconds(1.0),
                track: "v2".into(),
                start: None,
                caption: None,
                ..Default::default()
            },
        );
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("overlay=").count(), 2, "{joined}");
        assert!(
            joined.contains("enable='between(t,0.000,3.500)'"),
            "chain window: {joined}"
        );
        assert!(
            joined.contains("enable='between(t,3.500,4.500)'"),
            "later clip starts after overlap: {joined}"
        );
    }

    #[test]
    fn overlay_chain_past_total_is_trimmed() {
        // Main track is 2 s; the overlay chain spans 3.5 s.
        // The joined stream is trimmed to the shown 0..2 s
        // and the enable window ends at the total.
        let mut t = overlay_transition_sample();
        t.clips[2].duration = Tick::from_seconds(2.0);
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("[ox0]trim=0:2"), "trimmed chain: {joined}");
        assert!(
            joined.contains("enable='between(t,0.000,2.000)'"),
            "window clamped: {joined}"
        );
    }

    fn audio_sample() -> Timeline {
        // Main track 2 s; one audio track with a 2 s clip;
        // bgm present. Total is the main track only, 2 s.
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "a1".into(),
                    kind: TrackKind::Audio,
                    name: "音频".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-22".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-23".into(),
                    src: "tone.wav".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "a1".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: Some(Bgm {
                src: "music.mp3".into(),
                volume: 0.3,
            }),
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn audio_track_mixes_with_bgm() {
        // One audio chain plus bgm: amix with 2 inputs, the
        // chain delayed to 0, mixed output mapped, no -an.
        let t = audio_sample();
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("amix=inputs=2"), "amix: {joined}");
        assert!(joined.contains("adelay=0|0"), "delay: {joined}");
        assert!(joined.contains("-map [aout]"), "map: {joined}");
        assert!(!joined.contains("-an"), "no -an: {joined}");
        assert!(joined.contains("-i tone.wav"), "audio input: {joined}");
        assert!(joined.contains("volume=0.3"), "bgm kept: {joined}");
    }

    #[test]
    fn audio_track_without_bgm_maps_directly() {
        // A lone audio source is mapped directly, no amix.
        let mut t = audio_sample();
        t.bgm = None;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(!joined.contains("amix="), "no amix: {joined}");
        assert!(joined.contains("-map [ad1]"), "direct map: {joined}");
        assert!(!joined.contains("-an"), "no -an: {joined}");
    }

    #[test]
    fn muted_audio_track_is_skipped() {
        // Muted track, no bgm: silent output, and the muted
        // source never even becomes an input.
        let mut t = audio_sample();
        t.bgm = None;
        t.tracks[1].muted = true;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("-an"), "silent: {joined}");
        assert!(!joined.contains("tone.wav"), "muted src absent: {joined}");
        assert!(!joined.contains("adelay="), "no delay: {joined}");
    }

    #[test]
    fn audio_clips_play_in_order_on_track() {
        // Two 1 s audio clips, no transition: back to back
        // from t=0 of their track, the second delayed 1000 ms.
        let mut t = audio_sample();
        t.bgm = None;
        t.clips[1].duration = Tick::from_seconds(1.0);
        t.clips.push(Clip {
            id: "clip-24".into(),
            src: "tone2.wav".into(),
            duration: Tick::from_seconds(1.0),
            track: "a1".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("adelay=0|0"), "first at 0: {joined}");
        assert!(
            joined.contains("adelay=1000|1000"),
            "second at 1 s: {joined}"
        );
        assert!(joined.contains("amix=inputs=2"), "two chains mix: {joined}");
    }

    #[test]
    fn audio_clip_with_explicit_start_is_delayed_to_it() {
        // The audio clip starts at 1 s: adelay 1000, and a
        // following sequential clip follows it at 2 s.
        let mut t = audio_sample();
        t.bgm = None;
        t.clips[0].duration = Tick::from_seconds(5.0);
        t.clips[1].duration = Tick::from_seconds(1.0);
        t.clips[1].start = Some(Tick::from_seconds(1.0));
        t.clips.push(Clip {
            id: "clip-25".into(),
            src: "tone2.wav".into(),
            duration: Tick::from_seconds(1.0),
            track: "a1".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("adelay=1000|1000"),
            "placed delay: {joined}"
        );
        assert!(
            joined.contains("adelay=2000|2000"),
            "follower delay: {joined}"
        );
        assert!(joined.contains("amix=inputs=2"), "two chains mix: {joined}");
    }

    #[test]
    fn audio_transition_acrossfades_within_track() {
        // The audio clips come first in global order, so
        // transitions[0] joins them (both on a1) and the main
        // clip has no transition: total is the main track's
        // 2 s. Two 1 s clips joined by a 0.5 s cross-fade span
        // 1.5 s, with a single adelay for the whole chain.
        let mut t = audio_sample();
        t.bgm = None;
        t.clips = vec![
            Clip {
                id: "clip-26".into(),
                src: "tone.wav".into(),
                duration: Tick::from_seconds(1.0),
                track: "a1".into(),
                start: None,
                caption: None,
                ..Default::default()
            },
            Clip {
                id: "clip-27".into(),
                src: "tone2.wav".into(),
                duration: Tick::from_seconds(1.0),
                track: "a1".into(),
                start: None,
                caption: None,
                ..Default::default()
            },
            Clip {
                id: "clip-28".into(),
                src: "a.webp".into(),
                duration: Tick::from_seconds(2.0),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            },
        ];
        t.transitions = vec![Transition {
            left: "clip-26".into(),
            right: "clip-27".into(),
            index: None,
            kind: TransitionKind::CrossFade,
            duration: Tick::from_seconds(0.5),
        }];
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("acrossfade=d=0.5"), "acrossfade: {joined}");
        assert_eq!(
            joined.matches("adelay=").count(),
            1,
            "one delay for one chain: {joined}"
        );
        assert!(
            joined.contains("atrim=0:1.5"),
            "chain trimmed to span: {joined}"
        );
        assert!(joined.contains("-map [ad0]"), "direct map: {joined}");
        assert!(!joined.contains("amix="), "no amix: {joined}");
    }

    #[test]
    fn audio_beyond_total_is_trimmed_and_skipped() {
        // Main track is 2 s; the audio clips are 5 s then 1 s.
        // The first is trimmed to 0..2, the second starts at
        // 5 s, past the end, so it is skipped entirely.
        let mut t = audio_sample();
        t.bgm = None;
        t.clips[1].duration = Tick::from_seconds(5.0);
        t.clips.push(Clip {
            id: "clip-29".into(),
            src: "tone2.wav".into(),
            duration: Tick::from_seconds(1.0),
            track: "a1".into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("atrim=0:2"), "trimmed: {joined}");
        assert_eq!(
            joined.matches("adelay=").count(),
            1,
            "one chain kept: {joined}"
        );
        assert!(
            !joined.contains("adelay=5000|5000"),
            "late clip skipped: {joined}"
        );
        assert!(
            !joined.contains("[a2]"),
            "no label for skipped clip: {joined}"
        );
    }

    fn title_sample() -> Timeline {
        // Main track 2 s; one title track with a 1 s
        // text-only title and a 1 s card, back to back from
        // t=0 of their track. Total stays the main track's
        // 2 s.
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "t1".into(),
                    kind: TrackKind::Title,
                    name: "标题".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-30".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-31".into(),
                    src: "".into(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第一章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-32".into(),
                    src: "card.webp".into(),
                    duration: Tick::from_seconds(1.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第二章".into()),
                    ..Default::default()
                },
            ],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn title_captions_burn_via_ass_without_inputs() {
        // A text-only title needs no ffmpeg input: no card
        // filter, no extra `-i`, but the subtitles filter is
        // in the plan and the ASS file carries both captions
        // as Title dialogues in their windows.
        let mut t = title_sample();
        t.clips[2].src = "".into();
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        assert!(needs_ass(&t), "captions need the ASS sidecar");
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("subtitles='out.ass'"), "ass: {joined}");
        assert!(joined.contains("-map [vsub]"), "map: {joined}");
        assert!(!joined.contains("overlay="), "no card: {joined}");
        assert_eq!(joined.matches("-i ").count(), 1, "main only: {joined}");
        let ass = build_ass(&t);
        assert!(
            ass.contains("Style: Title,Noto Sans CJK SC,96,"),
            "Title style: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:00.00,0:00:01.00,Title,,0,0,0,,第一章"),
            "first caption: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:01.00,0:00:02.00,Title,,0,0,0,,第二章"),
            "second caption: {ass}"
        );
    }

    #[test]
    fn title_windows_honor_explicit_start() {
        // The card sits at 5 s on its track, not at 0: its
        // window is 5..6, while the text-only title before it
        // still occupies 0..1 (captions follow the same
        // windows, so the two can never disagree).
        let mut t = title_sample();
        // Main track is 2 s; stretch it so the card at 5 s is
        // still inside the total.
        t.clips[0].duration = Tick::from_seconds(6.0);
        t.clips[2].start = Some(Tick::from_seconds(5.0));
        assert_eq!(
            title_windows(&t),
            vec![
                (1, Tick::ZERO, Tick::from_seconds(1.0)),
                (2, Tick::from_seconds(5.0), Tick::from_seconds(6.0)),
            ]
        );
        // And the plan shows the card only at 5..6.
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("enable='between(t,5.000,6.000)'"),
            "card window: {joined}"
        );
    }

    #[test]
    fn title_card_overlays_full_frame() {
        // A card is a picture input, scaled/cropped to the
        // full frame and overlaid opaque at 0,0 for its
        // window; with no caption anywhere there is no ASS
        // filter and the final map is the card output.
        let mut t = title_sample();
        t.clips[1].caption = None;
        t.clips[1].src = "card2.webp".into();
        t.clips[2].caption = None;
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        assert!(!needs_ass(&t), "no text, no ASS sidecar");
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("-i card2.webp"), "card input: {joined}");
        assert!(joined.contains("-i card.webp"), "card input: {joined}");
        assert!(joined.contains("[tc1]"), "first card scaled: {joined}");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,1.000)'"),
            "first card window: {joined}"
        );
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,1.000,2.000)'"),
            "second card window: {joined}"
        );
        assert!(!joined.contains("subtitles="), "no ASS: {joined}");
        assert!(joined.contains("-map [tl2]"), "map: {joined}");
    }

    #[test]
    fn title_card_and_caption_compose() {
        // A card with a caption: the card overlays first,
        // then the ASS pass burns the caption on top of it.
        let t = title_sample();
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,1.000,2.000)'"),
            "card window: {joined}"
        );
        assert!(joined.contains("subtitles='out.ass'"), "ass: {joined}");
        assert!(joined.contains("-map [vsub]"), "map: {joined}");
        let ass = build_ass(&t);
        assert!(
            ass.contains("Dialogue: 0,0:00:01.00,0:00:02.00,Title,,0,0,0,,第二章"),
            "caption on card: {ass}"
        );
    }

    #[test]
    fn text_only_title_gets_color_card() {
        // PUSH-92: with title_card_color set, the text-only
        // title (0..1 s in the sample) gets a solid-color
        // full-frame card behind its caption; the caption
        // still rides the ASS pass, and the picture card
        // after it is untouched. Without the color the plan
        // has no color source at all.
        let mut t = title_sample();
        t.title_card_color = Some("#1a2b3c".into());
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(
            joined.contains("color=c=0x1a2b3c:size=1080x1920:duration=1.000:rate=30"),
            "color card: {joined}"
        );
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,1.000)'"),
            "color card window: {joined}"
        );
        assert!(joined.contains("subtitles='out.ass'"), "ass: {joined}");
        // With captions the final map is the ASS output, not
        // the last card overlay.
        assert!(joined.contains("-map [vsub]"), "map: {joined}");
        let ass = build_ass(&t);
        assert!(
            ass.contains("Dialogue: 0,0:00:00.00,0:00:01.00,Title,,0,0,0,,第一章"),
            "caption on color card: {ass}"
        );
        t.title_card_color = None;
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(!joined.contains("color=c="), "no color card: {joined}");
        assert!(joined.contains("subtitles='out.ass'"), "ass: {joined}");
    }

    #[test]
    fn subtitle_bg_color_boxes_subtitle_text() {
        // PUSH-93: with subtitle_bg_color set, the ASS
        // Default style draws an opaque box behind the
        // subtitle text (BorderStyle=4, BackColour = the
        // color as &H00BBGGRR, Shadow=0); the
        // Title style is untouched, and without the color the
        // Default line is exactly the old one. PUSH-112: the
        // box has 12px of padding per side via Outline=12
        // (libass expands a BorderStyle=4 box by exactly
        // Outline on every side), with a fully transparent
        // OutlineColour so the glyph outline stays invisible.
        let mut t = sample();
        t.subtitle_bg_color = Some("#ff0000".into());
        let ass = build_ass(&t);
        assert!(
            ass.contains("Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&HFF000000,&H000000FF,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "boxed Default style: {ass}"
        );
        assert!(
            ass.contains("Style: Title,Noto Sans CJK SC,96,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,2,0,5,80,80,0,1"),
            "Title style untouched: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,雪夜青溪"),
            "subtitle dialogue kept: {ass}"
        );
        // A non-red color converts #RRGGBB -> &H00BBGGRR.
        t.subtitle_bg_color = Some("#1a2b3c".into());
        let ass = build_ass(&t);
        assert!(
            ass.contains("&H003C2B1A,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "BGR conversion: {ass}"
        );
        t.subtitle_bg_color = None;
        let ass = build_ass(&t);
        assert!(
            ass.contains("Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,80,80,140,1"),
            "no color, old style line: {ass}"
        );
        assert_eq!(ass_bgr_color_alpha("#ff0000", None), "&H000000FF");
        assert_eq!(ass_bgr_color_alpha("red", None), "&H80000000");
    }

    #[test]
    fn subtitle_bg_box_has_padding() {
        // PUSH-112: the box gets 12px of padding per side
        // via Outline=12 — libass expands a BorderStyle=4
        // box by exactly Outline on every side (verified
        // 2026-12-01 against libass 0.17.1 with the ffmpeg
        // ass filter: "字幕测试" at 64pt, box 177x64 at
        // Outline=0 -> 201x88 at Outline=12). OutlineColour
        // is fully transparent (&HFF000000) so the 12px
        // stroke around the glyphs is invisible and the
        // text renders exactly as with Outline=0. Field
        // order: Name, Fontname, Fontsize, PrimaryColour,
        // SecondaryColour, OutlineColour, BackColour, Bold,
        // Italic, Underline, StrikeOut, ScaleX, ScaleY,
        // Spacing, Angle, BorderStyle, Outline, Shadow, ...
        let mut t = sample();
        t.subtitle_bg_color = Some("#ff0000".into());
        let ass = build_ass(&t);
        let line = ass
            .lines()
            .find(|l| l.starts_with("Style: Default,"))
            .expect("Default style line");
        let f: Vec<&str> = line.split(',').collect();
        assert_eq!(f.len(), 23, "style fields: {line}");
        assert_eq!(f[5], "&HFF000000", "OutlineColour transparent: {line}");
        assert_eq!(f[15], "4", "BorderStyle=4: {line}");
        assert_eq!(f[16], "12", "Outline=12 is the padding: {line}");
        assert_eq!(f[17], "0", "Shadow=0: {line}");
    }

    #[test]
    fn subtitle_bg_opacity_tints_box_alpha() {
        // PUSH-94: the opacity goes into the BackColour
        // alpha byte (`&HAABBGGRR`): 100 = opaque `00` (the
        // PUSH-93 output), 50 = half `80`, 0 = invisible
        // `FF`. The alpha only applies when a color is set;
        // without a color the style line is the old one
        // whatever the opacity says.
        let mut t = sample();
        t.subtitle_bg_color = Some("#ff0000".into());
        t.subtitle_bg_opacity = Some(100);
        let ass = build_ass(&t);
        assert!(
            ass.contains("Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&HFF000000,&H000000FF,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "100% opaque: {ass}"
        );
        t.subtitle_bg_opacity = Some(50);
        let ass = build_ass(&t);
        assert!(
            ass.contains("&H800000FF,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "50% alpha 80: {ass}"
        );
        t.subtitle_bg_opacity = Some(0);
        let ass = build_ass(&t);
        assert!(
            ass.contains("&HFF0000FF,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "0% alpha FF: {ass}"
        );
        // A second color converts the same way: #1a2b3c
        // at 50% is &H803C2B1A.
        t.subtitle_bg_color = Some("#1a2b3c".into());
        t.subtitle_bg_opacity = Some(50);
        let ass = build_ass(&t);
        assert!(
            ass.contains("&H803C2B1A,0,0,0,0,100,100,0,0,4,12,0,2,80,80,140,1"),
            "BGR + alpha: {ass}"
        );
        // No color: opacity is stored but the style line
        // stays the old one.
        t.subtitle_bg_color = None;
        let ass = build_ass(&t);
        assert!(
            ass.contains("Style: Default,Noto Sans CJK SC,64,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,80,80,140,1"),
            "no color, old style line: {ass}"
        );
        // The alpha byte itself: fixed rounding (50 -> 80,
        // never 7F); out-of-range falls back to opaque.
        assert_eq!(ass_alpha_byte(None), "00");
        assert_eq!(ass_alpha_byte(Some(100)), "00");
        assert_eq!(ass_alpha_byte(Some(50)), "80");
        assert_eq!(ass_alpha_byte(Some(0)), "FF");
        assert_eq!(ass_alpha_byte(Some(99)), "03");
        assert_eq!(ass_alpha_byte(Some(101)), "00");
        assert_eq!(ass_bgr_color_alpha("#ff0000", Some(50)), "&H800000FF");
        assert_eq!(ass_bgr_color_alpha("red", Some(50)), "&H80000000");
    }

    #[test]
    fn hidden_title_track_is_skipped() {
        // A hidden title track contributes no card, no input
        // and no caption — as if it had no clips at all.
        let mut t = title_sample();
        t.tracks[1].visible = false;
        assert!(!needs_ass(&t), "hidden captions need no ASS");
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(!joined.contains("card.webp"), "card input: {joined}");
        assert!(!joined.contains("overlay="), "no card: {joined}");
        assert!(!joined.contains("subtitles="), "no ASS: {joined}");
        assert!(joined.contains("-map [vout]"), "map: {joined}");
        let ass = build_ass(&t);
        assert!(!ass.contains("Title,,0,0,0,,"), "no dialogue: {ass}");
    }

    #[test]
    fn title_beyond_total_is_trimmed_and_skipped() {
        // Main track is 2 s; the title clips are a 5 s card
        // then a 1 s caption. The card is trimmed to 0..2,
        // the caption starts at 5 s, past the end, so it is
        // skipped entirely — and with no caption left in
        // range, no ASS filter is planned at all.
        let mut t = title_sample();
        t.clips[1].duration = Tick::from_seconds(5.0);
        t.clips[1].src = "card.webp".into();
        t.clips[1].caption = None;
        t.clips[2].duration = Tick::from_seconds(1.0);
        t.clips[2].src = "".into();
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        assert!(!needs_ass(&t), "late caption needs no ASS");
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("overlay=").count(), 1, "{joined}");
        assert!(joined.contains("trim=0:2"), "trimmed: {joined}");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,2.000)'"),
            "window clamped: {joined}"
        );
        assert!(!joined.contains("subtitles="), "no ASS: {joined}");
        let ass = build_ass(&t);
        assert!(!ass.contains("Title,,0,0,0,,"), "no dialogue: {ass}");
    }

    fn title_transition_sample() -> Timeline {
        // The title clips come first in global order, so
        // transitions[0] joins them (both on t1) and the
        // main clip has no transition: total is the main
        // track only, 6 s. Same dense-array expressibility
        // note as the overlay transitions (see
        // `overlay_transition_sample`).
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "test".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![
                Track::main(),
                Track {
                    id: "t1".into(),
                    kind: TrackKind::Title,
                    name: "标题".into(),
                    visible: true,
                    muted: false,
                },
            ],
            clips: vec![
                Clip {
                    id: "clip-33".into(),
                    src: "card1.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第一章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-34".into(),
                    src: "card2.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "t1".into(),
                    start: None,
                    caption: Some("第二章".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-35".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(6.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-33".into(),
                right: "clip-34".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn title_transition_xfades_within_track() {
        // Two 2 s title cards joined by a 0.5 s cross-fade:
        // one xfade (offset 2 - 0.5 = 1.5), one overlay filter
        // with a single 0..3.5 enable window, both cards
        // scaled to the full frame. The main track has a
        // single clip, so the only xfade in the plan is the
        // title one; total stays the main track's 6 s. The
        // captions split at the overlap: the first ends where
        // the second starts, so two titles never show at
        // once.
        let t = title_transition_sample();
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 1, "{joined}");
        assert!(
            joined.contains("xfade=transition=fade:duration=0.5:offset=1.500"),
            "title xfade: {joined}"
        );
        assert_eq!(joined.matches("overlay=").count(), 1, "{joined}");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,3.500)'"),
            "single enable window: {joined}"
        );
        assert_eq!(
            joined
                .matches("force_original_aspect_ratio=increase")
                .count(),
            3,
            "main + 2 cards: {joined}"
        );
        assert!(joined.contains("-map [vsub]"), "map: {joined}");
        let ass = build_ass(&t);
        assert!(
            ass.contains("Dialogue: 0,0:00:00.00,0:00:01.50,Title,,0,0,0,,第一章"),
            "first caption ends at overlap: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:01.50,0:00:03.50,Title,,0,0,0,,第二章"),
            "second caption: {ass}"
        );
    }

    #[test]
    fn title_chain_shortens_later_clips_on_same_track() {
        // A third title card (1 s, no transition) follows
        // the xfade-joined pair: it starts at 2 + 2 - 0.5 =
        // 3.5, not at 4.0 — the transition overlap shortens
        // the track, exactly like the overlay tracks.
        let mut t = title_transition_sample();
        t.clips.insert(
            2,
            Clip {
                id: "clip-36".into(),
                src: "card3.webp".into(),
                duration: Tick::from_seconds(1.0),
                track: "t1".into(),
                start: None,
                caption: None,
                ..Default::default()
            },
        );
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("overlay=").count(), 2, "{joined}");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,3.500)'"),
            "chain window: {joined}"
        );
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,3.500,4.500)'"),
            "later card starts after overlap: {joined}"
        );
    }

    #[test]
    fn text_only_title_breaks_card_chain() {
        // A text-only title between two cards breaks the
        // xfade chain (there is no card to fade from or to):
        // no xfade at all, two separate card overlays, but
        // the windows still shorten by the overlaps — the
        // first card ends where the text title starts, and
        // the second card starts after it.
        let mut t = title_transition_sample();
        t.clips.insert(
            1,
            Clip {
                id: "clip-37".into(),
                src: "".into(),
                duration: Tick::from_seconds(2.0),
                track: "t1".into(),
                start: None,
                caption: Some("插曲".into()),
                ..Default::default()
            },
        );
        t.transitions.push(Transition {
            left: "clip-37".into(),
            right: "clip-34".into(),
            index: None,
            kind: TransitionKind::CrossFade,
            duration: Tick::from_seconds(0.5),
        });
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert_eq!(joined.matches("xfade=").count(), 0, "{joined}");
        assert_eq!(joined.matches("overlay=").count(), 2, "{joined}");
        // PUSH-101: the sample's card1 → card2 transition is
        // dormant now (the text title sits between the pair),
        // so card1 runs its full 2 s; the pushed transition
        // joins the text title to card2, so card2 starts at
        // 2 + 2 - 0.5 = 3.5 s.
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,2.000)'"),
            "first card window: {joined}"
        );
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,3.500,5.500)'"),
            "second card window: {joined}"
        );
        let ass = build_ass(&t);
        assert!(
            ass.contains("Dialogue: 0,0:00:02.00,0:00:03.50,Title,,0,0,0,,插曲"),
            "text title caption: {ass}"
        );
    }

    #[test]
    fn title_chain_past_total_is_trimmed() {
        // Main track is 2 s; the title chain spans 3.5 s.
        // The joined stream is trimmed to the shown 0..2 s
        // and the enable window ends at the total.
        let mut t = title_transition_sample();
        t.clips[2].duration = Tick::from_seconds(2.0);
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("[tx0]trim=0:2"), "trimmed chain: {joined}");
        assert!(
            joined.contains("overlay=x=0:y=0:enable='between(t,0.000,2.000)'"),
            "window clamped: {joined}"
        );
    }

    #[test]
    fn main_track_video_audio_extracts_mixes_and_syncs_acrossfade() {
        // Two mp4 clips joined by a 0.5 s cross-fade + BGM:
        // video uses xfade, audio uses acrossfade=d=0.5, clip 0 has
        // volume=0.25, clip 1 has in_point=3.0, BGM auto-loops with
        // -stream_loop -1, and both mix via amix=inputs=2:normalize=0
        // with -c:a aac.
        let json = r#"{
            "title": "video-audio",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "shot1.mp4", "duration": 3.0, "volume": 0.25},
                {"src": "shot2.mp4", "duration": 4.0, "in_point": 3.0}
            ],
            "transitions": [{"index": 0, "type": "cross-fade", "duration": 0.5}],
            "bgm": {"src": "bgm.mp3", "volume": 0.15}
        }"#;
        let t = Timeline::from_json(json).unwrap();
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");

        // Video trim uses start/duration and fps after setpts.
        assert!(
            joined.contains("trim=start=0:duration=3,setpts=PTS-STARTPTS,fps=30[v0]"),
            "v0 trim: {joined}"
        );
        assert!(
            joined.contains("trim=start=3:duration=4,setpts=PTS-STARTPTS,fps=30[v1]"),
            "v1 in_point trim: {joined}"
        );
        // Audio extraction + uniform 48kHz stereo + volume + in_point + acrossfade.
        assert!(
            joined.contains(
                "[0:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=start=0:duration=3,asetpts=PTS-STARTPTS,volume=0.25[ma0]"
            ),
            "ma0 audio: {joined}"
        );
        assert!(
            joined.contains(
                "[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=start=3:duration=4,asetpts=PTS-STARTPTS[ma1]"
            ),
            "ma1 audio: {joined}"
        );
        assert!(
            joined.contains("[ma0][ma1]acrossfade=d=0.5[max0]"),
            "audio acrossfade sync: {joined}"
        );
        // BGM auto-loop before -i bgm.mp3, trimmed to total 6.5 s.
        let bgm_pos = cmd.iter().position(|a| a == "bgm.mp3").unwrap();
        assert_eq!(cmd[bgm_pos - 3], "-stream_loop");
        assert_eq!(cmd[bgm_pos - 2], "-1");
        assert_eq!(cmd[bgm_pos - 1], "-i");
        assert!(joined.contains("atrim=0:6.500"), "bgm trimmed: {joined}");
        assert!(
            joined.contains("[max0][abgm]amix=inputs=2:normalize=0[aout]"),
            "amix: {joined}"
        );
        assert!(joined.contains("-c:a aac"), "aac codec: {joined}");
        assert!(!joined.contains("-an"), "must not have -an: {joined}");
    }

    #[test]
    fn missing_audio_clips_safely_fallback_to_anullsrc() {
        // Mixed main track:
        // - clip 0: audible video (has audio)
        // - clip 1: silent MP4 (probed has_audio = false)
        // - clip 2: muted video (muted = true)
        // - clip 3: zero-volume video (volume = 0.0)
        // - clip 4: still image (png) with in_point ignored
        // - gap before clip 4 (explicit start)
        let json = r#"{
            "title": "mixed-audio",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "audible.mp4", "duration": 2.0},
                {"src": "silent.mp4", "duration": 2.0},
                {"src": "muted.mp4", "duration": 2.0, "muted": true},
                {"src": "zero.mp4", "duration": 2.0, "volume": 0.0},
                {"src": "still.png", "duration": 2.0, "start": 9.0, "in_point": 5.0}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        let mut opts = RenderPlanOptions::default();
        opts.has_audio_by_src.insert("audible.mp4".into(), true);
        opts.has_audio_by_src.insert("silent.mp4".into(), false);
        let cmd = plan_ffmpeg_with_options(&t, "out.mp4", &opts).unwrap();
        let joined = cmd.join(" ");

        assert!(joined.contains("[0:a]"), "audible uses [0:a]: {joined}");
        assert!(
            !joined.contains("[1:a]"),
            "silent mp4 must not use [1:a]: {joined}"
        );
        assert!(
            !joined.contains("[2:a]"),
            "muted clip must not use [2:a]: {joined}"
        );
        assert!(
            !joined.contains("[3:a]"),
            "zero vol clip must not use [3:a]: {joined}"
        );
        assert!(
            !joined.contains("[4:a]"),
            "image clip must not use [4:a]: {joined}"
        );
        // Still image ignores in_point=5.0.
        assert!(
            joined.contains("[4:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,format=yuv420p,trim=0:2,setpts=PTS-STARTPTS,fps=30[v4]"),
            "image ignores in_point: {joined}"
        );
        // 5 silent segments: silent.mp4, muted.mp4, zero.mp4, 1s gap, still.png.
        assert_eq!(
            joined.matches("anullsrc=r=48000:cl=stereo").count(),
            5,
            "expected 5 anullsrc fallbacks: {joined}"
        );
        assert!(
            joined.contains("concat=n=2:v=0:a=1"),
            "audio segments concat: {joined}"
        );
        assert!(joined.contains("-c:a aac"), "aac codec: {joined}");
    }

    #[test]
    fn all_silent_or_muted_video_track_without_bgm_stays_silent() {
        let json = r#"{
            "title": "all-silent",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [{"id": "v1", "kind": "video", "muted": true}],
            "clips": [{"src": "a.mp4", "duration": 2.0}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("-an"), "muted main track -> -an: {joined}");
        assert!(!joined.contains("[0:a]"), "{joined}");

        // Unmuted track where every clip is probed has_audio=false -> -an.
        let mut t2 = t.clone();
        t2.tracks[0].muted = false;
        let mut opts = RenderPlanOptions::default();
        opts.has_audio_by_src.insert("a.mp4".into(), false);
        let cmd2 = plan_ffmpeg_with_options(&t2, "out.mp4", &opts).unwrap();
        assert!(cmd2.join(" ").contains("-an"));
    }

    #[test]
    fn overlay_video_track_audio_mixes_when_unmuted_and_skips_when_muted() {
        let json = r#"{
            "title": "overlay-audio",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "v2", "kind": "video"}
            ],
            "clips": [
                {"src": "main.mp4", "duration": 5.0, "track": "v1"},
                {"src": "pip.mp4", "duration": 2.0, "track": "v2", "start": 1.5, "volume": 0.6}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        let cmd = plan_ffmpeg(&t, "out.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("[1:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=start=0:duration=2,asetpts=PTS-STARTPTS,volume=0.6[ova1]"), "{joined}");
        assert!(joined.contains("[ova1]adelay=1500|1500[ovad1]"), "{joined}");
        assert!(
            joined.contains("[ma0][ovad1]amix=inputs=2:normalize=0[aout]"),
            "{joined}"
        );

        // Muting v2 omits overlay audio and maps main audio directly.
        let mut t_muted = t.clone();
        t_muted.tracks[1].muted = true;
        let cmd2 = plan_ffmpeg(&t_muted, "out.mp4").unwrap();
        let joined2 = cmd2.join(" ");
        assert!(!joined2.contains("[1:a]"), "{joined2}");
        assert!(!joined2.contains("amix="), "{joined2}");
        assert!(joined2.contains("-map [ma0]"), "{joined2}");
    }

    #[test]
    fn title_style_position_size_outline_and_colors_render_in_ass() {
        let json = r##"{
            "title": "styled-titles",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "t1", "kind": "title", "name": "花字"}
            ],
            "clips": [
                {"src": "bg.webp", "duration": 10.0, "track": "v1"},
                {
                    "src": "",
                    "duration": 2.5,
                    "track": "t1",
                    "start": 0,
                    "caption": "顶部花字",
                    "title_style": {
                        "position": "top",
                        "font_size": 76,
                        "outline": 4,
                        "color": "#FFF6D6",
                        "outline_color": "#1A120B"
                    }
                },
                {
                    "src": "",
                    "duration": 2.5,
                    "track": "t1",
                    "start": 3.0,
                    "caption": "默认居中"
                },
                {
                    "src": "",
                    "duration": 3.0,
                    "track": "t1",
                    "start": 7.0,
                    "caption": "底部花字",
                    "title_style": {
                        "position": "bottom",
                        "font_size": 84,
                        "outline": 3.5
                    }
                }
            ]
        }"##;
        let t = Timeline::from_json(json).unwrap();
        let ass = build_ass(&t);
        // Stock Title style remains untouched for unstyled clip 2.
        assert!(
            ass.contains("Style: Title,Noto Sans CJK SC,96,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,2,0,5,80,80,0,1"),
            "stock Title style: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:03.00,0:00:05.50,Title,,0,0,0,,默认居中"),
            "default title dialogue: {ass}"
        );
        // Clip 1: top (Alignment=8, MarginV=230), 76pt, outline=4, color #FFF6D6 -> &H00D6F6FF, outline #1A120B -> &H000B121A.
        assert!(
            ass.contains("Style: Title_1,Noto Sans CJK SC,76,&H00D6F6FF,&H000000FF,&H000B121A,&H80000000,1,0,0,0,100,100,0,0,1,4,0,8,80,80,230,1"),
            "top title style: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:00.00,0:00:02.50,Title_1,,0,0,0,,顶部花字"),
            "top title dialogue: {ass}"
        );
        // Clip 3: bottom (Alignment=2, MarginV=288), 84pt, outline=3.5.
        assert!(
            ass.contains("Style: Title_3,Noto Sans CJK SC,84,&H00FFFFFF,&H000000FF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,3.5,0,2,80,80,288,1"),
            "bottom title style: {ass}"
        );
        assert!(
            ass.contains("Dialogue: 0,0:00:07.00,0:00:10.00,Title_3,,0,0,0,,底部花字"),
            "bottom title dialogue: {ass}"
        );
    }

    #[test]
    fn ep1_24s_five_shot_scenario_plan_is_complete_and_valid() {
        // Simulated 《萧惊鸿》Ep1 24s 9:16 5-shot timeline:
        // - Shot 1: 2.5s, low ambient audio (0.25) + top title
        // - Shots 2..4: 5.5s, 6.0s, 5.5s with full dialogue audio + subtitles
        // - Shot 5: 4.5s starting at in_point=3.5s, low ambient audio (0.3) + ending title
        // Total = 2.5 + 5.5 + 6.0 + 5.5 + 4.5 = 24.0s, looped BGM volume 0.15.
        let json = r##"{
            "title": "萧惊鸿-第1集-24s无旁白精剪",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "主视频"},
                {"id": "t1", "kind": "title", "name": "花字"}
            ],
            "clips": [
                {"src": "ep1_s1.mp4", "duration": 2.5, "volume": 0.25},
                {"src": "ep1_s2.mp4", "duration": 5.5},
                {"src": "ep1_s3.mp4", "duration": 6.0},
                {"src": "ep1_s4.mp4", "duration": 5.5},
                {"src": "ep1_s5.mp4", "duration": 4.5, "in_point": 3.5, "volume": 0.3},
                {
                    "src": "",
                    "duration": 2.5,
                    "track": "t1",
                    "start": 0,
                    "caption": "萧惊鸿 · 第一集",
                    "title_style": {"position": "top", "font_size": 76, "outline": 4, "color": "#FFF6D6", "outline_color": "#1A120B"}
                },
                {
                    "src": "",
                    "duration": 4.0,
                    "track": "t1",
                    "start": 20.0,
                    "caption": "未完待续",
                    "title_style": {"position": "center", "font_size": 88, "outline": 4}
                }
            ],
            "bgm": {"src": "guzheng_loop.mp3", "volume": 0.15},
            "subtitles": [
                {"start": 2.8, "end": 7.8, "text": "你以为，这一剑我真不敢落？"},
                {"start": 8.2, "end": 13.8, "text": "萧氏满门血债，今日先讨第一笔。"},
                {"start": 14.2, "end": 19.3, "text": "记住我的名字——萧惊鸿。"}
            ]
        }"##;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(24.0));
        let cmd = plan_ffmpeg(&t, "ep1_24s.mp4").unwrap();
        let joined = cmd.join(" ");
        assert!(joined.contains("-stream_loop -1 -i guzheng_loop.mp3"));
        assert!(joined.contains("trim=start=3.5:duration=4.5,setpts=PTS-STARTPTS,fps=30[v4]"));
        assert!(
            joined.contains("atrim=start=3.5:duration=4.5,asetpts=PTS-STARTPTS,volume=0.3[ma4]")
        );
        assert!(joined.contains("volume=0.25[ma0]"));
        assert!(joined.contains("atrim=0:24.000"));
        assert!(joined.contains("amix=inputs=2:normalize=0[aout]"));
        assert!(joined.contains("-c:a aac"));
        assert!(joined.contains("subtitles='ep1_24s.ass'"));
        let ass = build_ass(&t);
        assert!(ass.contains("Style: Title_5,"));
        assert!(ass.contains(",8,80,80,230,1"));
        assert!(ass.contains("Style: Title_6,"));
        assert!(ass.contains("记住我的名字——萧惊鸿。"));
    }
}
