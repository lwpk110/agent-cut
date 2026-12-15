//! Command model (P1-1): edits are commands, not field writes.
//!
//! Every timeline mutation goes through a typed [`Command`]:
//! the command is validated first, applied to a clone, and only
//! swapped in when the whole timeline still passes
//! [`Timeline::validate`]. A rejected command changes nothing,
//! and a command that changes nothing produces no commit.
//!
//! [`Command::Batch`] applies a list of commands atomically:
//! any failure rejects the whole batch. [`History`] is the
//! snapshot undo/redo stack (the P0-2 frontend semantics, sunk
//! into core so the frontend and MCP share one history).
//!
//! The op names and mutation semantics match the MCP
//! `edit_apply` operations and the frontend handlers in
//! `apps/agent-cut/src/main.ts`, so those callers can switch
//! to commands without changing behaviour: transitions are
//! keyed by clip id pairs (PUSH-101 — see the per-op notes
//! below), so they follow the pair on their own: a pair that
//! stops being same-track adjacent goes dormant instead of
//! being dropped, and revives when it is adjacent again; only
//! deleting a clip discards its transitions. Split cuts at the
//! exact midpoint with the same src and caption; scale
//! multiplies clip durations and subtitle bounds by the same
//! factor, rounding to the nearest tick. Bounds and value
//! errors are reported, never clamped.
//!
//! The set is complete for the frontend: every edit the UI
//! offers has a command, including clip captions, subtitles
//! (add / remove / set fields), title, aspect, fps and BGM
//! volume, transitions (add / remove / set duration / set
//! type), and tracks (add / rename / delete), so the frontend
//! can route all mutations through [`History`] and never run a
//! second undo stack alongside it.
//!
//! Original implementation: only the pattern is borrowed from
//! Concat's concat-doc command model, no Concat code is used.

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::tick::{tick_seconds, tick_seconds_default_zero, tick_seconds_opt, Tick};
use crate::timeline::{
    is_valid_gap_color, is_valid_hex_color, Aspect, Bgm, Clip, Subtitle, Timeline, TitlePosition,
    TitleStyle, Track, TrackKind, Transition, TransitionKind,
};

/// One timeline edit, as data.
///
/// Serialized with a `"op"` tag so the same JSON the MCP
/// `edit_apply` tool already accepts parses here directly:
/// `{"op": "add_clip", "src": "a.webp", "duration": 3}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Command {
    /// Append a clip at the end of the timeline (defaults to main
    /// track; optional `track`, `start`, `in_point`, `volume`,
    /// `muted`, `title_style`). Empty `src` is allowed on a `title`
    /// track when `caption` is non-empty.
    AddClip {
        #[serde(default)]
        src: String,
        #[serde(with = "tick_seconds")]
        duration: Tick,
        #[serde(default)]
        caption: Option<String>,
        #[serde(default)]
        track: Option<String>,
        #[serde(default, with = "tick_seconds_opt")]
        start: Option<Tick>,
        #[serde(default, with = "tick_seconds_default_zero")]
        in_point: Tick,
        #[serde(default)]
        volume: Option<f64>,
        #[serde(default)]
        muted: bool,
        #[serde(default)]
        title_style: Option<TitleStyle>,
    },
    /// Remove the clip at `index`. The transitions touching
    /// the removed clip are discarded with it (PUSH-101
    /// tombstone rule — deletion is the only edit that drops
    /// transitions); the rest are untouched, keyed by clip
    /// id pair.
    RemoveClip { index: usize },
    /// Move the clip at `index` to final position `to`.
    /// Transitions need no remap (PUSH-101): keyed by clip
    /// id pair, they follow the pair on their own — a pair
    /// that is still same-track adjacent in the new order
    /// stays live at its new boundary, otherwise it goes
    /// dormant and revives if the pair becomes adjacent
    /// again.
    MoveClip { index: usize, to: usize },
    /// Move the clip at `index` onto the track with id `track`
    /// (P1-3 step 2). The target track must exist; the
    /// transitions touching the clip go dormant while the pair
    /// is cross-track (PUSH-101: they are kept, not dropped,
    /// and revive if the clip moves back — the caller no
    /// longer has to remove the transition first, and the
    /// command no longer has to drop it to satisfy
    /// `validate`). Moving onto the clip's current track is a
    /// no-op (the transitions stay). An explicit `start`
    /// travels with the clip and is re-checked against the
    /// target track: if it would overlap there, the move is
    /// rejected the same way.
    MoveClipToTrack { index: usize, track: String },
    /// Place the clip at `index` onto the track `track` at
    /// time `start` (P1-3 wrap-up: auto-track-switch, step 2
    /// after PUSH-82's free-placement model). The clip lands
    /// on the first same-kind track where it fits without
    /// overlapping: the preferred track first, then the other
    /// tracks of that kind in timeline order; when none fits,
    /// a new track of that kind is created (same id rule as
    /// `add_track`) and the clip lands there. The main track
    /// is a normal candidate since PUSH-86: it takes an
    /// explicit `start` like any other track (PUSH-84 renders
    /// its gaps as blank segments), so a clip lands there with
    /// `start` set. A clip joined to a neighbour by a
    /// transition is rejected (remove the transition first).
    PlaceClip {
        index: usize,
        track: String,
        #[serde(with = "tick_seconds")]
        start: Tick,
    },
    /// Append a new empty track of `kind` (P1-3 step 5). Id
    /// is the next free `<prefix><n>` (`v`/`a`/`t` + number,
    /// e.g. `v2`, `a1`); name defaults to the upper-case form
    /// (`V2`, `A1`) unless `name` is given (a blank given
    /// name is rejected, not silently replaced).
    AddTrack {
        kind: TrackKind,
        #[serde(default)]
        name: Option<String>,
    },
    /// Rename the track with id `track` (blank names are
    /// rejected; renaming to the current name is a no-op, so
    /// no commit is produced).
    RenameTrack { track: String, name: String },
    /// Remove the track with id `track`. The main track and
    /// any track holding clips are rejected (move the clips
    /// off first); an empty non-main track deletes cleanly.
    DeleteTrack { track: String },
    /// Mute or unmute a track by id.
    SetTrackMuted { track: String, muted: bool },
    /// Copy the clip at `index` right after itself.
    /// Transitions need no remap (PUSH-101): the copy carries
    /// no transition of its own, and the original's pair goes
    /// dormant while the copy sits between the two clips —
    /// deleting the copy revives it.
    DuplicateClip { index: usize },
    /// Split the clip at `index` into two exact halves.
    /// Transitions follow the clips (PUSH-101): the left
    /// boundary stays with the first half, the right boundary
    /// is re-pointed at the second half (its `left` becomes
    /// the second half's new id), no new transition is
    /// created between the two halves.
    SplitClip { index: usize },
    /// 相对片段开头切分，避免把显式开始时间和转场重叠重复计入。
    SplitClipAt {
        index: usize,
        #[serde(with = "tick_seconds")]
        offset: Tick,
    },
    /// 正值裁去开头，负值恢复前段。入点、起始位置和时长必须一起撤销。
    TrimClipStart {
        index: usize,
        #[serde(with = "tick_seconds")]
        offset: Tick,
    },
    /// Set one clip's duration.
    SetClipDuration {
        index: usize,
        #[serde(with = "tick_seconds")]
        duration: Tick,
    },
    /// Set one clip's caption (`null` clears it).
    SetClipCaption {
        index: usize,
        #[serde(default)]
        caption: Option<String>,
    },
    /// Set one clip's audio volume (`null` resets to default `1.0`).
    /// Must be finite and >= 0.0 (`0.0` mutes the clip).
    SetClipVolume {
        index: usize,
        #[serde(default)]
        volume: Option<f64>,
    },
    /// Mute or unmute one clip's audio.
    SetClipMuted { index: usize, muted: bool },
    /// Set one clip's source in-point offset in seconds (>= 0).
    SetClipInPoint {
        index: usize,
        #[serde(with = "tick_seconds")]
        in_point: Tick,
    },
    /// Set, partially update, or clear (`clear: true`) one clip's
    /// title-track text styling (`position`, `font_size`, `outline` /
    /// `outline_width`, `color`, `outline_color`, `margin_v`).
    SetClipTitleStyle {
        index: usize,
        #[serde(default)]
        position: Option<TitlePosition>,
        #[serde(default)]
        font_size: Option<u32>,
        #[serde(default, alias = "outline_width")]
        outline: Option<f64>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        outline_color: Option<String>,
        #[serde(default)]
        margin_v: Option<u32>,
        #[serde(default)]
        clear: bool,
    },
    /// Set every clip to the same duration.
    SetAllClipDurations {
        #[serde(with = "tick_seconds")]
        duration: Tick,
    },
    /// Set one transition's duration. `index` is the
    /// boundary: the transition joining clips `index` and
    /// `index + 1` (PUSH-101: resolved by the clips' stable
    /// ids, so a dormant pair at that boundary is still
    /// found — a cross-track but adjacent pair has a boundary
    /// and can be edited; a non-adjacent pair has none).
    /// There is no transition at a boundary without an entry,
    /// and setting one is rejected, not created.
    SetTransitionDuration {
        index: usize,
        #[serde(with = "tick_seconds")]
        duration: Tick,
    },
    /// Set one transition's kind (`cross-fade`, `fade-black`,
    /// `fade-white`, `wipe-left`, `wipe-right`, `dissolve`;
    /// the legacy `fade` still parses as cross-fade).
    /// `index` is the boundary, same as
    /// [`Command::SetTransitionDuration`]. Setting a
    /// transition that is not there is rejected — use
    /// [`Command::AddTransition`] to create one (PUSH-98).
    SetTransitionType {
        index: usize,
        #[serde(rename = "type")]
        kind: TransitionKind,
    },
    /// Add a transition at boundary `index` (PUSH-98): it
    /// joins clips `index` and `index + 1`, stored as their
    /// clip id pair (PUSH-101). The pair must be same-track
    /// adjacent and the boundary must not already have a
    /// transition; the duration must be shorter than both
    /// clips (checked by the final `validate`). `type`
    /// defaults to cross-fade when omitted (same default as
    /// a parsed transition without a `type`).
    AddTransition {
        index: usize,
        #[serde(with = "tick_seconds")]
        duration: Tick,
        #[serde(default = "default_transition_kind", rename = "type")]
        kind: TransitionKind,
    },
    /// Remove the transition at boundary `index` (PUSH-98).
    /// The boundary must already have a transition, otherwise
    /// the command is rejected (nothing is removed).
    RemoveTransition { index: usize },
    /// Set one transition's duration, addressed by the clip
    /// id pair instead of a boundary (PUSH-102): the pair
    /// that has no boundary — a dormant pair, temporarily
    /// non-adjacent or cross-track — cannot be reached by
    /// [`Command::SetTransitionDuration`], so this variant
    /// finds it by `left` / `right`. Unknown ids are rejected;
    /// the duration rule (shorter than both clips) is left to
    /// the final `validate`, like the boundary variant.
    SetTransitionDurationByIds {
        left: String,
        right: String,
        #[serde(with = "tick_seconds")]
        duration: Tick,
    },
    /// Set one transition's kind, addressed by the clip id
    /// pair (PUSH-102): same addressing as
    /// [`Command::SetTransitionDurationByIds`], for the
    /// dormant pair that has no boundary. Unknown ids are
    /// rejected.
    SetTransitionTypeByIds {
        left: String,
        right: String,
        #[serde(rename = "type")]
        kind: TransitionKind,
    },
    /// Remove the transition joining the clip id pair
    /// (`left`, `right`) (PUSH-102): same addressing as
    /// [`Command::SetTransitionDurationByIds`], for the
    /// dormant pair that has no boundary. The pair must
    /// already have a transition, otherwise the command is
    /// rejected (nothing is removed).
    RemoveTransitionByIds { left: String, right: String },
    /// Append a subtitle.
    AddSubtitle {
        #[serde(with = "tick_seconds")]
        start: Tick,
        #[serde(with = "tick_seconds")]
        end: Tick,
        #[serde(default)]
        text: String,
    },
    /// Remove the subtitle at `index`.
    RemoveSubtitle { index: usize },
    /// Set one subtitle's fields; only the fields present
    /// in the JSON change (`start` / `end` / `text`).
    SetSubtitle {
        index: usize,
        #[serde(default, with = "tick_seconds_opt")]
        start: Option<Tick>,
        #[serde(default, with = "tick_seconds_opt")]
        end: Option<Tick>,
        #[serde(default)]
        text: Option<String>,
    },
    /// Set the project title.
    SetTitle { title: String },
    /// Set the output aspect (`"9:16"` portrait or `"16:9"`
    /// landscape).
    SetAspect { aspect: Aspect },
    /// Set the frame rate (must be > 0).
    SetFps { fps: u32 },
    /// Set the blank-gap background color (PUSH-90): a
    /// `#RRGGBB` hex string; `null` clears it back to black.
    /// An invalid color is rejected.
    SetGapColor {
        #[serde(default)]
        color: Option<String>,
    },
    /// Set the text-only title-card background color
    /// (PUSH-92): a `#RRGGBB` hex string; `null` clears it,
    /// so text-only titles go back to having no card at all.
    /// An invalid color is rejected.
    SetTitleCardColor {
        #[serde(default)]
        color: Option<String>,
    },
    /// Set the subtitle-track background color (PUSH-93):
    /// a `#RRGGBB` hex string; `null` clears it, so
    /// subtitles go back to being burned with no background
    /// box. An invalid color is rejected.
    SetSubtitleBgColor {
        #[serde(default)]
        color: Option<String>,
    },
    /// Set the subtitle-box opacity (PUSH-94): 0–100
    /// percent, `100` = fully opaque, `0` = fully
    /// transparent (the box is invisible); `null` clears
    /// it back to fully opaque. Only visible when a
    /// subtitle background color is set; an out-of-range
    /// value is rejected.
    SetSubtitleBgOpacity {
        #[serde(default)]
        opacity: Option<u8>,
    },
    /// Set the background music volume (0..=1); fails when
    /// there is no BGM.
    SetBgmVolume { volume: f64 },
    /// Multiply every clip duration and subtitle bound by
    /// `factor`, rounding to the nearest tick (no more 0.1 s
    /// rounding: tick arithmetic is exact).
    ScaleClips { factor: f64 },
    /// Shift every subtitle by `seconds` (positive = later).
    ShiftSubtitles {
        #[serde(with = "tick_seconds")]
        seconds: Tick,
    },
    /// Set (or replace) the background music.
    SetBgm {
        src: String,
        #[serde(default = "default_bgm_volume")]
        volume: f64,
    },
    /// Remove the background music, if any.
    ClearBgm,
    /// Apply sub-commands in order, atomically: any failure
    /// rejects the whole batch.
    Batch { commands: Vec<Command> },
}

fn default_bgm_volume() -> f64 {
    0.3
}

/// Default transition kind for `AddTransition` when the JSON
/// omits `type`: cross-fade, the same default a parsed
/// transition without a `type` gets (PUSH-98).
fn default_transition_kind() -> TransitionKind {
    TransitionKind::CrossFade
}

/// Why a command was rejected. Messages are plain Chinese so
/// they can be shown to the user as-is.
#[derive(Debug, Error)]
pub enum CommandError {
    #[error("{0}")]
    Rejected(String),
    #[error("命令 JSON 解析失败: {0}")]
    Parse(#[from] serde_json::Error),
}

fn reject(message: impl Into<String>) -> CommandError {
    CommandError::Rejected(message.into())
}

/// What a successful command produced. `description` is a
/// one-line Chinese summary for the history / log.
#[derive(Debug, Clone)]
pub struct Commit {
    pub description: String,
}

impl Command {
    /// Parse one command from the JSON the MCP tool accepts.
    pub fn from_json(text: &str) -> Result<Self, CommandError> {
        Ok(serde_json::from_str(text)?)
    }

    /// Short Chinese name, used in commit descriptions.
    fn name(&self) -> &'static str {
        match self {
            Command::AddClip { .. } => "add_clip",
            Command::RemoveClip { .. } => "remove_clip",
            Command::MoveClip { .. } => "move_clip",
            Command::MoveClipToTrack { .. } => "move_clip_to_track",
            Command::PlaceClip { .. } => "place_clip",
            Command::AddTrack { .. } => "add_track",
            Command::RenameTrack { .. } => "rename_track",
            Command::DeleteTrack { .. } => "delete_track",
            Command::SetTrackMuted { .. } => "set_track_muted",
            Command::DuplicateClip { .. } => "duplicate_clip",
            Command::SplitClip { .. } => "split_clip",
            Command::SplitClipAt { .. } => "split_clip_at",
            Command::TrimClipStart { .. } => "trim_clip_start",
            Command::SetClipDuration { .. } => "set_clip_duration",
            Command::SetClipCaption { .. } => "set_clip_caption",
            Command::SetClipVolume { .. } => "set_clip_volume",
            Command::SetClipMuted { .. } => "set_clip_muted",
            Command::SetClipInPoint { .. } => "set_clip_in_point",
            Command::SetClipTitleStyle { .. } => "set_clip_title_style",
            Command::SetAllClipDurations { .. } => "set_all_clip_durations",
            Command::SetTransitionDuration { .. } => "set_transition_duration",
            Command::SetTransitionType { .. } => "set_transition_type",
            Command::AddTransition { .. } => "add_transition",
            Command::RemoveTransition { .. } => "remove_transition",
            Command::SetTransitionDurationByIds { .. } => "set_transition_duration_by_ids",
            Command::SetTransitionTypeByIds { .. } => "set_transition_type_by_ids",
            Command::RemoveTransitionByIds { .. } => "remove_transition_by_ids",
            Command::AddSubtitle { .. } => "add_subtitle",
            Command::RemoveSubtitle { .. } => "remove_subtitle",
            Command::SetSubtitle { .. } => "set_subtitle",
            Command::SetTitle { .. } => "set_title",
            Command::SetAspect { .. } => "set_aspect",
            Command::SetFps { .. } => "set_fps",
            Command::SetGapColor { .. } => "set_gap_color",
            Command::SetTitleCardColor { .. } => "set_title_card_color",
            Command::SetSubtitleBgColor { .. } => "set_subtitle_bg_color",
            Command::SetSubtitleBgOpacity { .. } => "set_subtitle_bg_opacity",
            Command::SetBgmVolume { .. } => "set_bgm_volume",
            Command::ScaleClips { .. } => "scale_clips",
            Command::ShiftSubtitles { .. } => "shift_subtitles",
            Command::SetBgm { .. } => "set_bgm",
            Command::ClearBgm => "clear_bgm",
            Command::Batch { .. } => "batch",
        }
    }
}

/// Chinese label for a track kind, for commit descriptions.
fn track_kind_label(kind: TrackKind) -> &'static str {
    match kind {
        TrackKind::Video => "视频",
        TrackKind::Audio => "音频",
        TrackKind::Title => "标题",
    }
}

/// Next free track id + default name for `kind`: prefix
/// `v`/`a`/`t` plus the smallest unused positive number (so
/// deleting v2 and adding again reuses v2, it does not jump
/// to v3). The frontend mirrors this rule in `suggestTrack`.
fn next_track_id(timeline: &Timeline, kind: TrackKind) -> (String, String) {
    let prefix = match kind {
        TrackKind::Video => "v",
        TrackKind::Audio => "a",
        TrackKind::Title => "t",
    };
    let mut n = 1;
    loop {
        let id = format!("{prefix}{n}");
        if !timeline.tracks.iter().any(|t| t.id == id) {
            return (id, format!("{}{n}", prefix.to_ascii_uppercase()));
        }
        n += 1;
    }
}

fn clip_at<'a>(timeline: &'a Timeline, index: usize, op: &str) -> Result<&'a Clip, CommandError> {
    timeline.clips.get(index).ok_or_else(|| {
        reject(format!(
            "{op}: index {index} 超出片段数 {}",
            timeline.clips.len()
        ))
    })
}

/// Apply one command to a timeline, in place on the given
/// (already cloned) timeline. Assumes argument checks done by
/// the caller; the final `validate` in [`apply`] is the
/// backstop for every rule.
fn apply_one(timeline: &mut Timeline, command: &Command) -> Result<String, CommandError> {
    match command {
        Command::AddClip {
            src,
            duration,
            caption,
            track,
            start,
            in_point,
            volume,
            muted,
            title_style,
        } => {
            let target_track = track
                .clone()
                .unwrap_or_else(|| timeline.main_track_id().to_string());
            let Some(track_info) = timeline.tracks.iter().find(|t| t.id == target_track) else {
                return Err(reject(format!("add_clip: 轨道 {target_track} 不存在")));
            };
            let text_only_title = track_info.kind == TrackKind::Title
                && caption
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
            if src.trim().is_empty() && !text_only_title {
                return Err(reject("add_clip: src 不能为空"));
            }
            if !duration.is_positive() {
                return Err(reject(format!(
                    "add_clip: duration 必须大于 0，得到 {duration}"
                )));
            }
            if *in_point < Tick::ZERO {
                return Err(reject(format!(
                    "add_clip: in_point 不能为负，得到 {in_point}"
                )));
            }
            if let Some(v) = volume {
                if !v.is_finite() || *v < 0.0 {
                    return Err(reject(format!(
                        "add_clip: volume 必须为非负有限数，得到 {v}"
                    )));
                }
            }
            let normalized_style = match title_style {
                Some(style) => {
                    style
                        .validate()
                        .map_err(|msg| reject(format!("add_clip: title_style 非法: {msg}")))?;
                    if style.is_empty() {
                        None
                    } else {
                        Some(style.clone())
                    }
                }
                None => None,
            };
            // New clips get a fresh stable id (PUSH-100):
            // one past the largest `clip-N` suffix in use, so
            // it never reuses an id still on the timeline.
            let id = timeline.next_clip_id();
            timeline.clips.push(Clip {
                id,
                src: src.clone(),
                duration: *duration,
                track: target_track,
                start: *start,
                in_point: *in_point,
                volume: *volume,
                muted: *muted,
                caption: caption.clone(),
                title_style: normalized_style,
                extra: Default::default(),
            });
            let label = if src.trim().is_empty() {
                caption.as_deref().unwrap_or("标题")
            } else {
                src.as_str()
            };
            Ok(format!("添加片段 {label}（{duration}）"))
        }
        Command::RemoveClip { index } => {
            let _ = clip_at(timeline, *index, "remove_clip")?;
            let removed = timeline.clips.remove(*index);
            // PUSH-101 tombstone rule: deleting a clip
            // discards the transitions touching it — the only
            // edit that drops transitions. The rest are keyed
            // by clip id pair, so they need no re-mapping.
            timeline.drop_transitions_for_clip(&removed.id);
            Ok(format!("删除第 {} 个片段 {}", index + 1, removed.src))
        }
        Command::MoveClip { index, to } => {
            let len = timeline.clips.len();
            if *index >= len {
                return Err(reject(format!("move_clip: index {index} 超出片段数 {len}")));
            }
            if *to >= len {
                return Err(reject(format!("move_clip: to {to} 超出片段数 {len}")));
            }
            // PUSH-101: transitions are keyed by clip id pair,
            // so nothing is remapped here — a pair that stays
            // same-track adjacent stays live at its new
            // boundary, a pair that stops being adjacent goes
            // dormant and revives when it is adjacent again.
            // (PUSH-97 computed an old→new position map here;
            // the map is gone with the boundary keying.)
            let clip = timeline.clips.remove(*index);
            timeline.clips.insert(*to, clip);
            Ok(format!("移动片段 {} → {}", index + 1, to + 1))
        }
        Command::MoveClipToTrack { index, track } => {
            if *index >= timeline.clips.len() {
                return Err(reject(format!(
                    "move_clip_to_track: index {index} 超出片段数 {}",
                    timeline.clips.len()
                )));
            }
            if !timeline.tracks.iter().any(|t| t.id == *track) {
                return Err(reject(format!("move_clip_to_track: 轨道 {track} 不存在")));
            }
            // PUSH-101: changing track drops nothing — the
            // pair goes dormant while it is cross-track (kept,
            // renders as a hard cut) and revives if the clip
            // moves back; moving onto the clip's current track
            // changes nothing, so the command is a no-op.
            timeline.clips[*index].track = track.clone();
            Ok(format!("第 {} 个片段移至轨道 {track}", index + 1))
        }
        Command::PlaceClip {
            index,
            track,
            start,
        } => {
            let clip = clip_at(timeline, *index, "place_clip")?.clone();
            if *start < Tick::ZERO {
                return Err(reject(format!("place_clip: start 不能为负，得到 {start}")));
            }
            let Some(pref) = timeline.tracks.iter().find(|t| t.id == *track) else {
                return Err(reject(format!("place_clip: 轨道 {track} 不存在")));
            };
            let kind = pref.kind;
            // A transition-joined clip cannot move freely: its
            // start must stay at the sequential position, so
            // the caller removes the transition first (same
            // convention as `MoveClipToTrack`).
            let joined_prev = *index > 0
                && timeline.transition_at(index - 1).is_some()
                && timeline.clips[index - 1].track == clip.track;
            let joined_next = timeline.transition_at(*index).is_some()
                && *index + 1 < timeline.clips.len()
                && timeline.clips[index + 1].track == clip.track;
            if joined_prev || joined_next {
                return Err(reject("place_clip: 片段有转场连接，请先移除转场再落点"));
            }
            // Candidate tracks: the preferred one first, then
            // the other tracks of the same kind in timeline
            // order. Each candidate is tried on a simulation
            // clone, so a miss leaves nothing behind.
            let mut candidates: Vec<String> = vec![track.clone()];
            for t in &timeline.tracks {
                if t.kind == kind && t.id != *track {
                    candidates.push(t.id.clone());
                }
            }
            let mut landed: Option<String> = None;
            for cand in &candidates {
                // Every track is tried the same way, the main
                // track included (PUSH-86): it takes an explicit
                // start like any other track, its gaps rendering
                // as blank segments (PUSH-84).
                let mut sim = timeline.clone();
                sim.clips[*index].track = cand.clone();
                sim.clips[*index].start = Some(*start);
                let end = *start + clip.duration;
                let fits = sim
                    .track_windows(cand)
                    .into_iter()
                    .all(|(gi, s, e)| gi == *index || !(*start < e && s < end));
                if fits {
                    landed = Some(cand.clone());
                    break;
                }
            }
            // No same-kind track has room: create one (same id
            // rule as `add_track`) and land there. A new track
            // is empty, so the placement always fits.
            let (target, created) = match landed {
                Some(id) => (id, false),
                None => {
                    let (id, name) = next_track_id(timeline, kind);
                    timeline.tracks.push(Track {
                        id: id.clone(),
                        kind,
                        name,
                        visible: true,
                        muted: false,
                    });
                    (id, true)
                }
            };
            timeline.clips[*index].track = target.clone();
            timeline.clips[*index].start = Some(*start);
            Ok(if created {
                format!(
                    "第 {} 个片段在 {start} 处没有空轨道，落到新建轨道 {target}（{start}）",
                    index + 1
                )
            } else if target == *track {
                format!("第 {} 个片段落点到轨道 {target}（{start}）", index + 1)
            } else {
                format!(
                    "第 {} 个片段在轨道 {track} 的 {start} 处放不下，自动换到轨道 {target}（{start}）",
                    index + 1
                )
            })
        }
        Command::AddTrack { kind, name } => {
            let (id, default_name) = next_track_id(timeline, *kind);
            let name = match name {
                Some(given) if !given.trim().is_empty() => given.trim().to_string(),
                Some(_) => return Err(reject("add_track: name 不能为空")),
                None => default_name,
            };
            timeline.tracks.push(Track {
                id: id.clone(),
                kind: *kind,
                name: name.clone(),
                visible: true,
                muted: false,
            });
            Ok(format!(
                "添加{}轨道 {name}（{id}）",
                track_kind_label(*kind)
            ))
        }
        Command::RenameTrack { track, name } => {
            let name = name.trim();
            if name.is_empty() {
                return Err(reject("rename_track: name 不能为空"));
            }
            let Some(t) = timeline.tracks.iter_mut().find(|t| t.id == *track) else {
                return Err(reject(format!("rename_track: 轨道 {track} 不存在")));
            };
            t.name = name.to_string();
            Ok(format!("轨道 {track} 改名为 {name}"))
        }
        Command::DeleteTrack { track } => {
            if !timeline.tracks.iter().any(|t| t.id == *track) {
                return Err(reject(format!("delete_track: 轨道 {track} 不存在")));
            }
            if track == timeline.main_track_id() {
                return Err(reject(format!("delete_track: 主轨 {track} 不能删除")));
            }
            let n = timeline.clips_on_track(track).len();
            if n > 0 {
                return Err(reject(format!(
                    "delete_track: 轨道 {track} 上还有 {n} 个片段，请先移走"
                )));
            }
            timeline.tracks.retain(|t| t.id != *track);
            Ok(format!("删除轨道 {track}"))
        }
        Command::SetTrackMuted { track, muted } => {
            let Some(t) = timeline.tracks.iter_mut().find(|t| t.id == *track) else {
                return Err(reject(format!("set_track_muted: 轨道 {track} 不存在")));
            };
            t.muted = *muted;
            Ok(if *muted {
                format!("轨道 {track} 已静音")
            } else {
                format!("轨道 {track} 取消静音")
            })
        }
        Command::DuplicateClip { index } => {
            let mut clip = clip_at(timeline, *index, "duplicate_clip")?.clone();
            // The copy lands sequentially right after the
            // original: it must not inherit an explicit start,
            // or it would overlap the original and `validate`
            // would reject the whole command.
            clip.start = None;
            // PUSH-100: the copy is a different clip, so it
            // gets a fresh id — two clips must never share one,
            // or step 2 (transitions keyed by clip id pairs)
            // could not tell them apart. Keeping the original's
            // id would change no behaviour today (nothing reads
            // ids yet), but it would bake in an ambiguity.
            clip.id = timeline.next_clip_id();
            timeline.clips.insert(index + 1, clip);
            // PUSH-101: the copy carries no transition of its
            // own, and nothing is remapped — the original's
            // pair goes dormant while the copy sits between
            // the two clips, and revives when the copy is
            // deleted. (PUSH-97 dropped the right boundary
            // here; the tombstone rule keeps it.)
            Ok(format!("复制第 {} 个片段", index + 1))
        }
        Command::TrimClipStart { index, offset } => {
            let clip = clip_at(timeline, *index, "trim_clip_start")?;
            if *offset == Tick::ZERO {
                return Ok("片段入点未改变".into());
            }
            let (_, start, _) = timeline
                .track_windows(&clip.track)
                .into_iter()
                .find(|(i, _, _)| i == index)
                .ok_or_else(|| reject("找不到片段的轨道位置"))?;
            if *offset >= clip.duration || *offset < Tick(-start.0) {
                return Err(reject("裁剪后片段必须在工程范围内且时长大于零"));
            }
            let clip = &mut timeline.clips[*index];
            if !crate::render::is_image_src(&clip.src) && !clip.src.trim().is_empty() {
                let next = clip
                    .in_point
                    .0
                    .checked_add(offset.0)
                    .filter(|n| *n >= 0)
                    .ok_or_else(|| reject("裁剪超出素材入点范围"))?;
                clip.in_point = Tick(next);
            }
            clip.start = Some(start + *offset);
            clip.duration -= *offset;
            Ok(format!("调整第 {} 个片段的入点", index + 1))
        }
        Command::SplitClip { index } | Command::SplitClipAt { index, .. } => {
            let clip = clip_at(timeline, *index, command.name())?;
            let offset = match command {
                Command::SplitClipAt { offset, .. } => *offset,
                _ => clip.duration.half(),
            };
            if offset <= Tick::ZERO || offset >= clip.duration {
                return Err(reject("切点必须位于片段内部"));
            }
            let mut second = clip.clone();
            // 用差值计算后一段，奇数 Tick 时两段总长也不变。
            second.duration -= offset;
            timeline.clips[*index].duration = offset;
            if !crate::render::is_image_src(&second.src) && !second.src.trim().is_empty() {
                second.in_point = Tick(
                    second
                        .in_point
                        .0
                        .checked_add(offset.0)
                        .ok_or_else(|| reject("切点超出素材入点范围"))?,
                );
            }
            // The second half starts where the first half ends:
            // it never inherits an explicit start, or it would
            // overlap the first half and `validate` would
            // reject the whole command. The first half keeps
            // the original's start.
            second.start = None;
            // PUSH-100: the second half is a new clip, so it
            // gets a fresh id; the first half keeps the
            // original's id (it is the continuation of that
            // clip — it keeps the start and the left boundary).
            let orig_id = timeline.clips[*index].id.clone();
            let second_id = timeline.next_clip_id();
            second.id = second_id.clone();
            timeline.clips.insert(index + 1, second);
            // PUSH-101: the transition that joined the
            // original clip to the next one now joins the
            // second half to the next one — re-point its
            // `left` at the second half's id. The left boundary
            // stays with the first half, no new transition is
            // created between the two halves.
            if let Some(next_id) = timeline.clips.get(index + 2).map(|c| c.id.clone()) {
                if let Some(tr) = timeline
                    .transitions
                    .iter_mut()
                    .find(|t| t.left == orig_id && t.right == next_id)
                {
                    tr.left = second_id;
                }
            }
            Ok(format!("拆分第 {} 个片段为两段", index + 1))
        }
        Command::SetClipDuration { index, duration } => {
            let _ = clip_at(timeline, *index, "set_clip_duration")?;
            timeline.clips[*index].duration = *duration;
            Ok(format!("第 {} 个片段时长设为 {duration}", index + 1))
        }
        Command::SetClipCaption { index, caption } => {
            let _ = clip_at(timeline, *index, "set_clip_caption")?;
            timeline.clips[*index].caption = caption.clone();
            Ok(match caption {
                Some(text) => format!("第 {} 个片段字幕设为 {text}", index + 1),
                None => format!("清除第 {} 个片段字幕", index + 1),
            })
        }
        Command::SetClipVolume { index, volume } => {
            let _ = clip_at(timeline, *index, "set_clip_volume")?;
            if let Some(v) = volume {
                if !v.is_finite() || *v < 0.0 {
                    return Err(reject(format!(
                        "set_clip_volume: 音量必须为非负有限数，得到 {v}"
                    )));
                }
            }
            timeline.clips[*index].volume = *volume;
            Ok(match volume {
                Some(v) => format!("第 {} 个片段音量设为 {v:.2}", index + 1),
                None => format!("第 {} 个片段音量恢复默认（1.00）", index + 1),
            })
        }
        Command::SetClipMuted { index, muted } => {
            let _ = clip_at(timeline, *index, "set_clip_muted")?;
            timeline.clips[*index].muted = *muted;
            Ok(if *muted {
                format!("第 {} 个片段已静音", index + 1)
            } else {
                format!("第 {} 个片段取消静音", index + 1)
            })
        }
        Command::SetClipInPoint { index, in_point } => {
            let _ = clip_at(timeline, *index, "set_clip_in_point")?;
            if *in_point < Tick::ZERO {
                return Err(reject(format!(
                    "set_clip_in_point: in_point 不能为负，得到 {in_point}"
                )));
            }
            timeline.clips[*index].in_point = *in_point;
            Ok(format!("第 {} 个片段入点设为 {in_point}", index + 1))
        }
        Command::SetClipTitleStyle {
            index,
            position,
            font_size,
            outline,
            color,
            outline_color,
            margin_v,
            clear,
        } => {
            let _ = clip_at(timeline, *index, "set_clip_title_style")?;
            let patch = TitleStyle {
                position: *position,
                font_size: *font_size,
                outline: *outline,
                color: color.clone(),
                outline_color: outline_color.clone(),
                margin_v: *margin_v,
            };
            patch
                .validate()
                .map_err(|msg| reject(format!("set_clip_title_style: {msg}")))?;
            if *clear {
                timeline.clips[*index].title_style = None;
            }
            let patch_empty = patch.is_empty();
            if !patch_empty {
                let style = timeline.clips[*index]
                    .title_style
                    .get_or_insert_with(TitleStyle::default);
                if let Some(p) = patch.position {
                    style.position = Some(p);
                }
                if let Some(fs) = patch.font_size {
                    style.font_size = Some(fs);
                }
                if let Some(o) = patch.outline {
                    style.outline = Some(o);
                }
                if let Some(c) = patch.color {
                    style.color = Some(c);
                }
                if let Some(oc) = patch.outline_color {
                    style.outline_color = Some(oc);
                }
                if let Some(mv) = patch.margin_v {
                    style.margin_v = Some(mv);
                }
            }
            Ok(if *clear && patch_empty {
                format!("清除第 {} 个片段花字样式", index + 1)
            } else {
                format!("更新第 {} 个片段花字样式", index + 1)
            })
        }
        Command::SetAllClipDurations { duration } => {
            if !duration.is_positive() {
                return Err(reject(format!(
                    "set_all_clip_durations: duration 必须大于 0，得到 {duration}"
                )));
            }
            for clip in timeline.clips.iter_mut() {
                clip.duration = *duration;
            }
            Ok(format!("全部片段时长设为 {duration}"))
        }
        Command::SetTransitionDuration { index, duration } => {
            // PUSH-101: the boundary is resolved by the clips'
            // ids, so a dormant pair at that boundary is still
            // found (a cross-track but adjacent pair has a
            // boundary and can be edited).
            let Some(entry) = timeline.transition_at_mut(*index) else {
                return Err(reject(format!(
                    "set_transition_duration: 边界 {index} 处没有转场"
                )));
            };
            entry.duration = *duration;
            Ok(format!("第 {} 个转场时长设为 {duration}", index + 1))
        }
        Command::SetTransitionType { index, kind } => {
            let Some(entry) = timeline.transition_at_mut(*index) else {
                return Err(reject(format!(
                    "set_transition_type: 边界 {index} 处没有转场"
                )));
            };
            entry.kind = *kind;
            Ok(format!("第 {} 个转场类型设为 {:?}", index + 1, kind))
        }
        Command::AddTransition {
            index,
            duration,
            kind,
        } => {
            // PUSH-98: the boundary must join two clips, the
            // pair must be same-track adjacent, and the
            // boundary must be free; the duration rule (shorter
            // than both clips) is left to the final `validate`,
            // like `set_transition_duration`.
            if *index + 1 >= timeline.clips.len() {
                return Err(reject(format!(
                    "add_transition: 边界 {index} 没有后一片可连接（共 {} 个片段）",
                    timeline.clips.len()
                )));
            }
            if timeline.transition_at(*index).is_some() {
                return Err(reject(format!("add_transition: 边界 {index} 处已有转场")));
            }
            if timeline.clips[*index].track != timeline.clips[index + 1].track {
                return Err(reject(format!(
                    "add_transition: 边界 {index} 连接的两个片段不在同一轨道"
                )));
            }
            timeline.transitions.push(Transition {
                left: timeline.clips[*index].id.clone(),
                right: timeline.clips[index + 1].id.clone(),
                index: None,
                kind: *kind,
                duration: *duration,
            });
            // Keep the array ordered by the left clip's current
            // position, so the saved file and the MCP summary
            // read in boundary order (PUSH-101: the order key
            // is the pair's left clip, not a stored number).
            let order: Vec<String> = timeline.clips.iter().map(|c| c.id.clone()).collect();
            timeline.transitions.sort_by_key(|t| {
                order
                    .iter()
                    .position(|id| id == &t.left)
                    .unwrap_or(usize::MAX)
            });
            Ok(format!(
                "第 {} 个边界添加转场（{:?}，{duration}）",
                index + 1,
                kind
            ))
        }
        Command::RemoveTransition { index } => {
            // PUSH-101: resolved by the clips' ids, like the
            // other boundary-addressed transition commands.
            let Some(pos) = timeline.transitions.iter().position(|t| {
                *index + 1 < timeline.clips.len()
                    && t.left == timeline.clips[*index].id
                    && t.right == timeline.clips[index + 1].id
            }) else {
                return Err(reject(format!(
                    "remove_transition: 边界 {index} 处没有转场"
                )));
            };
            timeline.transitions.remove(pos);
            Ok(format!("删除第 {} 个转场", index + 1))
        }
        Command::SetTransitionDurationByIds {
            left,
            right,
            duration,
        } => {
            // PUSH-102: addressed by the clip id pair, so a
            // dormant pair with no boundary is found here —
            // the lookup is the same pair resolution as
            // `transition_between`, only mutable. Unknown ids
            // are rejected; the duration rule is left to the
            // final `validate`, like the boundary variant.
            let Some(entry) = timeline
                .transitions
                .iter_mut()
                .find(|t| t.left == *left && t.right == *right)
            else {
                return Err(reject(format!(
                    "set_transition_duration_by_ids: 没有连接片段 {left} → {right} 的转场"
                )));
            };
            entry.duration = *duration;
            Ok(format!("片段 {left} → {right} 的转场时长设为 {duration}"))
        }
        Command::SetTransitionTypeByIds { left, right, kind } => {
            let Some(entry) = timeline
                .transitions
                .iter_mut()
                .find(|t| t.left == *left && t.right == *right)
            else {
                return Err(reject(format!(
                    "set_transition_type_by_ids: 没有连接片段 {left} → {right} 的转场"
                )));
            };
            entry.kind = *kind;
            Ok(format!("片段 {left} → {right} 的转场类型设为 {kind:?}"))
        }
        Command::RemoveTransitionByIds { left, right } => {
            let Some(pos) = timeline
                .transitions
                .iter()
                .position(|t| t.left == *left && t.right == *right)
            else {
                return Err(reject(format!(
                    "remove_transition_by_ids: 没有连接片段 {left} → {right} 的转场"
                )));
            };
            timeline.transitions.remove(pos);
            Ok(format!("删除片段 {left} → {right} 的转场"))
        }
        Command::AddSubtitle { start, end, text } => {
            if start >= end {
                return Err(reject(format!(
                    "add_subtitle: 需要 0 <= start < end，得到 {start}..{end}"
                )));
            }
            timeline.subtitles.push(Subtitle {
                start: *start,
                end: *end,
                text: text.clone(),
            });
            Ok(format!("添加字幕 {start}–{end}"))
        }
        Command::RemoveSubtitle { index } => {
            if *index >= timeline.subtitles.len() {
                return Err(reject(format!(
                    "remove_subtitle: index {index} 超出字幕数 {}",
                    timeline.subtitles.len()
                )));
            }
            let removed = timeline.subtitles.remove(*index);
            Ok(format!(
                "删除第 {} 条字幕 {start}–{end}",
                index + 1,
                start = removed.start,
                end = removed.end
            ))
        }
        Command::SetSubtitle {
            index,
            start,
            end,
            text,
        } => {
            if *index >= timeline.subtitles.len() {
                return Err(reject(format!(
                    "set_subtitle: index {index} 超出字幕数 {}",
                    timeline.subtitles.len()
                )));
            }
            let sub = &mut timeline.subtitles[*index];
            if let Some(start) = start {
                sub.start = *start;
            }
            if let Some(end) = end {
                sub.end = *end;
            }
            if let Some(text) = text {
                sub.text = text.clone();
            }
            Ok(format!("第 {} 条字幕已更新", index + 1))
        }
        Command::SetTitle { title } => {
            timeline.title = title.clone();
            Ok(format!("标题设为 {title}"))
        }
        Command::SetAspect { aspect } => {
            timeline.aspect = *aspect;
            Ok(format!("画面比例设为 {:?}", aspect))
        }
        Command::SetFps { fps } => {
            if *fps == 0 {
                return Err(reject("set_fps: fps 必须大于 0"));
            }
            timeline.fps = *fps;
            Ok(format!("帧率设为 {fps}fps"))
        }
        Command::SetGapColor { color } => {
            if let Some(c) = color {
                if !is_valid_gap_color(c) {
                    return Err(reject(format!(
                        "set_gap_color: 颜色必须是 #RRGGBB，得到 {c}"
                    )));
                }
            }
            timeline.gap_color = color.clone();
            Ok(match color {
                Some(c) => format!("空白段底色设为 {c}"),
                None => "空白段底色恢复为黑色".to_string(),
            })
        }
        Command::SetTitleCardColor { color } => {
            if let Some(c) = color {
                if !is_valid_hex_color(c) {
                    return Err(reject(format!(
                        "set_title_card_color: 颜色必须是 #RRGGBB，得到 {c}"
                    )));
                }
            }
            timeline.title_card_color = color.clone();
            Ok(match color {
                Some(c) => format!("标题卡底色设为 {c}"),
                None => "标题卡底色已清除".to_string(),
            })
        }
        Command::SetSubtitleBgColor { color } => {
            if let Some(c) = color {
                if !is_valid_hex_color(c) {
                    return Err(reject(format!(
                        "set_subtitle_bg_color: 颜色必须是 #RRGGBB，得到 {c}"
                    )));
                }
            }
            timeline.subtitle_bg_color = color.clone();
            Ok(match color {
                Some(c) => format!("字幕底色设为 {c}"),
                None => "字幕底色已清除".to_string(),
            })
        }
        Command::SetSubtitleBgOpacity { opacity } => {
            if let Some(v) = opacity {
                if *v > 100 {
                    return Err(reject(format!(
                        "set_subtitle_bg_opacity: 不透明度必须在 0 到 100 之间，得到 {v}"
                    )));
                }
            }
            timeline.subtitle_bg_opacity = *opacity;
            Ok(match opacity {
                Some(v) => format!("字幕底框不透明度设为 {v}%"),
                None => "字幕底框不透明度已清除（完全不透明）".to_string(),
            })
        }
        Command::SetBgmVolume { volume } => {
            if !volume.is_finite() || !(0.0..=1.0).contains(volume) {
                return Err(reject(format!(
                    "set_bgm_volume: 音量必须在 0 到 1 之间，得到 {volume}"
                )));
            }
            let Some(bgm) = timeline.bgm.as_mut() else {
                return Err(reject("set_bgm_volume: 暂无背景音乐"));
            };
            bgm.volume = *volume;
            Ok(format!("背景音乐音量设为 {volume:.2}"))
        }
        Command::ScaleClips { factor } => {
            if !factor.is_finite() || *factor <= 0.0 {
                return Err(reject(format!(
                    "scale_clips: factor 必须大于 0，得到 {factor}"
                )));
            }
            let scaled: Vec<Tick> = timeline
                .clips
                .iter()
                .map(|c| c.duration.scale(*factor))
                .collect();
            if scaled.iter().any(|d| !d.is_positive()) {
                return Err(reject(
                    "scale_clips: 缩放后有片段时长会变成 0 秒，请用更大的倍数",
                ));
            }
            for (clip, duration) in timeline.clips.iter_mut().zip(scaled) {
                clip.duration = duration;
            }
            for sub in timeline.subtitles.iter_mut() {
                sub.start = sub.start.scale(*factor);
                sub.end = sub.end.scale(*factor);
            }
            Ok(format!("全部片段按 ×{factor} 缩放"))
        }
        Command::ShiftSubtitles { seconds } => {
            if seconds.is_zero() {
                return Err(reject("shift_subtitles: seconds 不能为 0"));
            }
            if timeline.subtitles.is_empty() {
                return Err(reject("shift_subtitles: 暂无字幕可平移"));
            }
            for sub in timeline.subtitles.iter_mut() {
                sub.start = sub.start.saturating_add(*seconds);
                sub.end = sub.end.saturating_add(*seconds);
            }
            let sign = if seconds.is_positive() { "+" } else { "" };
            Ok(format!("全部字幕平移 {sign}{seconds}"))
        }
        Command::SetBgm { src, volume } => {
            if src.trim().is_empty() {
                return Err(reject("set_bgm: src 不能为空"));
            }
            timeline.bgm = Some(Bgm {
                src: src.clone(),
                volume: *volume,
            });
            Ok(format!("设置背景音乐 {src}"))
        }
        Command::ClearBgm => {
            timeline.bgm = None;
            Ok("清除背景音乐".to_string())
        }
        Command::Batch { commands } => {
            let mut parts = Vec::new();
            for (i, sub) in commands.iter().enumerate() {
                match sub {
                    // Nested batches flatten into the same atomic unit.
                    Command::Batch { .. } => {
                        let desc = apply_one(timeline, sub)
                            .map_err(|e| reject(format!("第 {} 个操作失败: {e}", i + 1)))?;
                        parts.push(desc);
                    }
                    _ => {
                        let desc = apply_one(timeline, sub)
                            .map_err(|e| reject(format!("第 {} 个操作失败: {e}", i + 1)))?;
                        parts.push(desc);
                    }
                }
            }
            Ok(parts.join("；"))
        }
    }
}

/// Apply a command to a timeline.
///
/// Validate-first: the command runs against a clone, the
/// result must pass [`Timeline::validate`], and only then is
/// it swapped in. Any failure leaves the timeline untouched.
/// Returns `Ok(None)` when the command changed nothing (no
/// commit is produced), `Ok(Some(commit))` on a real change.
pub fn apply(timeline: &mut Timeline, command: Command) -> Result<Option<Commit>, CommandError> {
    apply_checked(timeline, command, false)
}

fn apply_checked(
    timeline: &mut Timeline,
    command: Command,
    draft: bool,
) -> Result<Option<Commit>, CommandError> {
    let before = serde_json::to_string(timeline)
        .map_err(|e| reject(format!("序列化当前时间线失败: {e}")))?;
    let mut next = timeline.clone();
    let description = apply_one(&mut next, &command).map_err(|e| {
        // Batch errors already carry their step number; plain
        // op errors get the op name for context.
        if matches!(command, Command::Batch { .. }) {
            e
        } else {
            reject(format!("{}: {e}", command.name()))
        }
    })?;
    let validation = if draft {
        next.validate_draft()
    } else {
        next.validate()
    };
    validation.map_err(|e| reject(e.to_string()))?;
    let after =
        serde_json::to_string(&next).map_err(|e| reject(format!("序列化新时间线失败: {e}")))?;
    if before == after {
        return Ok(None);
    }
    *timeline = next;
    Ok(Some(Commit { description }))
}

/// Snapshot undo/redo history over a timeline.
///
/// 每次有效修改占一步，撤销、重做都只恢复已经过相应校验的快照。
#[derive(Debug, Clone)]
pub struct History {
    current: Timeline,
    past: Vec<Timeline>,
    future: Vec<Timeline>,
}

impl History {
    pub fn new(initial: Timeline) -> Self {
        History {
            current: initial,
            past: Vec::new(),
            future: Vec::new(),
        }
    }

    pub fn current(&self) -> &Timeline {
        &self.current
    }

    pub fn can_undo(&self) -> bool {
        !self.past.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.future.is_empty()
    }

    pub fn undo_depth(&self) -> usize {
        self.past.len()
    }

    pub fn redo_depth(&self) -> usize {
        self.future.len()
    }

    /// Apply a command as one undo step. Returns the commit
    /// when the timeline actually changed.
    pub fn apply(&mut self, command: Command) -> Result<Option<Commit>, CommandError> {
        self.apply_checked(command, false)
    }

    /// 仅供编辑器使用，允许在补充镜头或修剪字幕之前撤销和保存草稿。
    pub fn apply_draft(&mut self, command: Command) -> Result<Option<Commit>, CommandError> {
        self.apply_checked(command, true)
    }

    fn apply_checked(
        &mut self,
        command: Command,
        draft: bool,
    ) -> Result<Option<Commit>, CommandError> {
        let mut next = self.current.clone();
        let commit = apply_checked(&mut next, command, draft)?;
        if let Some(commit) = commit {
            self.past.push(std::mem::replace(&mut self.current, next));
            self.future.clear();
            Ok(Some(commit))
        } else {
            Ok(None)
        }
    }

    /// Undo one step. Returns false when there is nothing to undo.
    pub fn undo(&mut self) -> bool {
        if let Some(prev) = self.past.pop() {
            let cur = std::mem::replace(&mut self.current, prev);
            self.future.push(cur);
            true
        } else {
            false
        }
    }

    /// Redo one step. Returns false when there is nothing to redo.
    pub fn redo(&mut self) -> bool {
        if let Some(next) = self.future.pop() {
            let cur = std::mem::replace(&mut self.current, next);
            self.past.push(cur);
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::timeline::{
        Aspect, Subtitle, Track, TrackKind, Transition, DEFAULT_TRACK_ID, PROJECT_FORMAT_VERSION,
    };

    fn base_timeline() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "x".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: vec![Track::main()],
            clips: vec![
                Clip {
                    id: "clip-1".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: Some("青溪雪夜".into()),
                    ..Default::default()
                },
                Clip {
                    id: "clip-2".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-1".into(),
                right: "clip-2".into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            }],
            bgm: None,
            subtitles: vec![Subtitle {
                start: Tick::ZERO,
                end: Tick::from_seconds(3.0),
                text: "雪夜青溪".into(),
            }],
            extra: Default::default(),
        }
    }

    #[test]
    fn add_clip_appends_and_commits() {
        let mut t = base_timeline();
        let commit = apply(
            &mut t,
            Command::AddClip {
                src: "c.webp".into(),
                duration: Tick::from_seconds(2.0),
                caption: None,
                track: None,
                start: None,
                in_point: Tick::ZERO,
                volume: None,
                muted: false,
                title_style: None,
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[2].src, "c.webp");
        assert!(commit.description.contains("c.webp"));
    }

    #[test]
    fn new_clips_get_fresh_ids_and_keep_originals_unchanged() {
        // PUSH-100: the base timeline's clips are clip-1 /
        // clip-2, so every new clip here must be clip-3, and
        // the originals keep their ids.
        let mut t = base_timeline();
        apply(
            &mut t,
            Command::AddClip {
                src: "c.webp".into(),
                duration: Tick::from_seconds(2.0),
                caption: None,
                track: None,
                start: None,
                in_point: Tick::ZERO,
                volume: None,
                muted: false,
                title_style: None,
            },
        )
        .unwrap();
        assert_eq!(t.clips[2].id, "clip-3");
        assert_eq!(t.clips[0].id, "clip-1");

        let mut t = base_timeline();
        apply(&mut t, Command::DuplicateClip { index: 0 }).unwrap();
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[0].id, "clip-1");
        assert_eq!(t.clips[1].id, "clip-3");
        assert_eq!(t.clips[1].src, "a.webp");
        assert_eq!(t.clips[2].id, "clip-2");

        let mut t = base_timeline();
        apply(&mut t, Command::SplitClip { index: 0 }).unwrap();
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[0].id, "clip-1");
        assert_eq!(t.clips[1].id, "clip-3");
        assert_eq!(t.clips[1].src, "a.webp");
        assert_eq!(t.clips[2].id, "clip-2");
    }

    #[test]
    fn command_parses_from_mcp_json() {
        let cmd =
            Command::from_json(r#"{"op": "add_clip", "src": "c.webp", "duration": 2}"#).unwrap();
        assert!(matches!(cmd, Command::AddClip { .. }));
        // Legacy "fade" still parses as cross-fade.
        let cmd =
            Command::from_json(r#"{"op": "set_transition_type", "index": 0, "type": "fade"}"#)
                .unwrap();
        assert!(matches!(
            cmd,
            Command::SetTransitionType {
                kind: TransitionKind::CrossFade,
                ..
            }
        ));
        // Unknown op is a parse error, not a silent no-op.
        assert!(Command::from_json(r#"{"op": "explode"}"#).is_err());
        // PUSH-98: add_transition defaults the type to
        // cross-fade when omitted; remove_transition parses.
        let cmd =
            Command::from_json(r#"{"op": "add_transition", "index": 1, "duration": 0.5}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::AddTransition {
                index: 1,
                kind: TransitionKind::CrossFade,
                ..
            }
        ));
        let cmd = Command::from_json(
            r#"{"op": "add_transition", "index": 0, "duration": 0.5, "type": "fade-black"}"#,
        )
        .unwrap();
        assert!(matches!(
            cmd,
            Command::AddTransition {
                kind: TransitionKind::FadeBlack,
                ..
            }
        ));
        let cmd = Command::from_json(r#"{"op": "remove_transition", "index": 0}"#).unwrap();
        assert!(matches!(cmd, Command::RemoveTransition { index: 0 }));
    }

    #[test]
    fn rejected_command_changes_nothing() {
        let mut t = base_timeline();
        let before = serde_json::to_string(&t).unwrap();
        // Out-of-range index.
        assert!(apply(&mut t, Command::RemoveClip { index: 9 }).is_err());
        // Zero duration: fails the final validate.
        assert!(apply(
            &mut t,
            Command::SetClipDuration {
                index: 0,
                duration: Tick::ZERO
            }
        )
        .is_err());
        // Duration that would break the transition rule.
        assert!(apply(
            &mut t,
            Command::SetClipDuration {
                index: 0,
                duration: Tick::from_seconds(0.5)
            }
        )
        .is_err());
        // Empty src.
        assert!(apply(
            &mut t,
            Command::AddClip {
                src: "  ".into(),
                duration: Tick::from_seconds(1.0),
                caption: None,
                track: None,
                start: None,
                in_point: Tick::ZERO,
                volume: None,
                muted: false,
                title_style: None,
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
    }

    #[test]
    fn no_op_command_produces_no_commit() {
        let mut t = base_timeline();
        // Same transition kind, same duration, same position.
        assert!(apply(
            &mut t,
            Command::SetTransitionType {
                index: 0,
                kind: TransitionKind::CrossFade
            }
        )
        .unwrap()
        .is_none());
        assert!(apply(&mut t, Command::MoveClip { index: 0, to: 0 })
            .unwrap()
            .is_none());
        assert!(apply(&mut t, Command::ClearBgm).unwrap().is_none());
        assert!(apply(&mut t, Command::Batch { commands: vec![] })
            .unwrap()
            .is_none());
    }

    #[test]
    fn batch_is_atomic() {
        let mut t = base_timeline();
        let before = serde_json::to_string(&t).unwrap();
        let result = apply(
            &mut t,
            Command::Batch {
                commands: vec![
                    Command::AddClip {
                        src: "c.webp".into(),
                        duration: Tick::from_seconds(2.0),
                        caption: None,
                        track: None,
                        start: None,
                        in_point: Tick::ZERO,
                        volume: None,
                        muted: false,
                        title_style: None,
                    },
                    Command::RemoveClip { index: 99 },
                ],
            },
        );
        assert!(result.is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);

        // A good batch commits once, with all parts applied.
        let commit = apply(
            &mut t,
            Command::Batch {
                commands: vec![
                    Command::DuplicateClip { index: 0 },
                    Command::SetClipDuration {
                        index: 2,
                        duration: Tick::from_seconds(4.0),
                    },
                ],
            },
        )
        .unwrap()
        .expect("batch commits");
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[2].duration, Tick::from_seconds(4.0));
        assert!(commit.description.contains("复制"));
    }

    #[test]
    fn scale_scales_subtitles_and_rounds() {
        let mut t = base_timeline();
        // 3s clips, subtitle 0..3, total 5.5.
        apply(&mut t, Command::ScaleClips { factor: 0.5 }).unwrap();
        assert_eq!(t.clips[0].duration, Tick::from_seconds(1.5));
        assert_eq!(t.subtitles[0].end, Tick::from_seconds(1.5));
        // The old float-noise case: 1.5s displayed as 0.8s is gone.
        assert_eq!(t.total_duration(), Tick::from_seconds(2.5));
    }

    #[test]
    fn scale_by_a_third_and_shift_by_tenths_are_exact() {
        // 3s × 1/3 = 1s exactly in ticks.
        let mut t = base_timeline();
        apply(&mut t, Command::ScaleClips { factor: 1.0 / 3.0 }).unwrap();
        assert_eq!(t.clips[0].duration, Tick::from_seconds(1.0));
        assert_eq!(t.subtitles[0].end, Tick::from_seconds(1.0));
        // Shift by 0.1 eight times: exactly 0.8 in ticks, while
        // f64 would have drifted to 0.7999999999999999.
        let mut t = base_timeline();
        for _ in 0..8 {
            apply(
                &mut t,
                Command::ShiftSubtitles {
                    seconds: Tick::from_seconds(0.1),
                },
            )
            .unwrap();
        }
        assert_eq!(t.subtitles[0].start, Tick::from_seconds(0.8));
        assert_eq!(t.subtitles[0].end, Tick::from_seconds(3.8));
    }

    #[test]
    fn command_json_keeps_decimal_seconds() {
        // The MCP/JSON contract is unchanged: decimal seconds on
        // the wire, exact ticks inside.
        let cmd = Command::AddClip {
            src: "a.webp".into(),
            duration: Tick::from_seconds(0.8),
            caption: None,
            track: None,
            start: None,
            in_point: Tick::ZERO,
            volume: None,
            muted: false,
            title_style: None,
        };
        let json = serde_json::to_string(&cmd).unwrap();
        assert!(json.contains("\"duration\":0.8"), "{json}");
        let back = Command::from_json(&json).unwrap();
        assert!(matches!(
            back,
            Command::AddClip { duration, .. } if duration == Tick::from_seconds(0.8)
        ));
    }

    /// base_timeline plus a second video track ("v2", empty).
    fn two_track_timeline() -> Timeline {
        let mut t = base_timeline();
        t.tracks.push(Track {
            id: "v2".into(),
            kind: TrackKind::Video,
            name: "V2".into(),
            visible: true,
            muted: false,
        });
        t
    }

    #[test]
    fn move_clip_to_track_moves_and_commits() {
        // PUSH-101: moving a transition-joined clip across
        // tracks no longer fails — the joined transition goes
        // dormant instead of being dropped (it revives if the
        // clip moves back), and the move commits.
        let mut t = two_track_timeline();
        let commit = apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 0,
                track: "v2".into(),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips[0].track, "v2");
        assert_eq!(t.clips[1].track, "v1");
        assert_eq!(
            t.transitions.len(),
            1,
            "joined transition is dormant, not dropped"
        );
        assert!(commit.description.contains("v2"));
        assert_eq!(
            transition_pairs(&t),
            vec![("clip-1", "clip-2")],
            "still the same pair"
        );
        // Dormant means no overlap: total is the main track
        // only — 3 s, not 3+3.
        assert_eq!(t.total_duration(), Tick::from_seconds(3.0));
        // Moving onto the same track is a no-op: no commit,
        // and the transitions stay untouched.
        let mut same = two_track_timeline();
        assert!(apply(
            &mut same,
            Command::MoveClipToTrack {
                index: 0,
                track: "v1".into()
            }
        )
        .unwrap()
        .is_none());
        assert_eq!(same.transitions.len(), 1);
        assert_eq!(transition_pairs(&same), vec![("clip-1", "clip-2")]);
        // Undo restores the clip to v1 — and the transition
        // revives with it.
        let moved = two_track_timeline();
        let mut h = History::new(moved);
        h.apply(Command::MoveClipToTrack {
            index: 1,
            track: "v2".into(),
        })
        .unwrap();
        assert_eq!(h.current().clips[1].track, "v2");
        assert_eq!(h.current().transitions.len(), 1);
        assert!(h.undo());
        assert_eq!(h.current().clips[1].track, "v1");
        assert_eq!(h.current().transitions.len(), 1);
        assert_eq!(boundary_indexes(h.current()), vec![0]);
    }

    #[test]
    fn move_clip_to_track_rejects_bad_target() {
        let mut t = two_track_timeline();
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 0,
                track: "v9".into()
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 9,
                track: "v2".into()
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        let cmd = Command::from_json(r#"{"op": "move_clip_to_track", "index": 1, "track": "v2"}"#)
            .unwrap();
        assert!(matches!(cmd, Command::MoveClipToTrack { .. }));
    }

    #[test]
    fn place_clip_lands_on_preferred_track() {
        let mut t = two_track_timeline();
        t.transitions.clear();
        let commit = apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v2".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips[0].track, "v2");
        assert_eq!(t.clips[0].start, Some(Tick::from_seconds(1.0)));
        assert!(commit.description.contains("v2"));
        // Undo restores the clip to the main track.
        let mut moved = two_track_timeline();
        moved.transitions.clear();
        let mut h = History::new(moved);
        h.apply(Command::PlaceClip {
            index: 0,
            track: "v2".into(),
            start: Tick::from_seconds(1.0),
        })
        .unwrap();
        assert_eq!(h.current().clips[0].track, "v2");
        assert!(h.undo());
        assert_eq!(h.current().clips[0].track, "v1");
        assert_eq!(h.current().clips[0].start, None);
        // JSON round-trips through the MCP op shape, with
        // decimal seconds on the wire.
        let cmd =
            Command::from_json(r#"{"op": "place_clip", "index": 0, "track": "v2", "start": 1.5}"#)
                .unwrap();
        assert!(matches!(
            cmd,
            Command::PlaceClip { start, .. } if start == Tick::from_seconds(1.5)
        ));
        let json = serde_json::to_string(&cmd).unwrap();
        assert!(json.contains("\"start\":1.5"), "{json}");
    }

    #[test]
    fn place_clip_auto_switches_when_preferred_track_is_busy() {
        // v2 gets clip 0 at 1..4; clip 1 wants v2 at 2..5, so
        // it must switch: the main track v1 is tried next
        // (same kind, first in timeline order) and has room —
        // clip 0 left it, so only clip 1 itself sits there —
        // so it lands on the main track with an explicit
        // start (PUSH-86: the main track is a normal
        // candidate now). Subtitles are cleared: moving both
        // clips off the main track drops the total duration
        // to 0, which the 0..3s subtitle would exceed (that
        // rule is orthogonal to placing).
        let mut t = two_track_timeline();
        t.transitions.clear();
        t.subtitles.clear();
        t.tracks.push(Track {
            id: "v3".into(),
            kind: TrackKind::Video,
            name: "V3".into(),
            visible: true,
            muted: false,
        });
        apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v2".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .unwrap();
        let commit = apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v2".into(),
                start: Tick::from_seconds(2.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips[1].track, "v1");
        assert_eq!(t.clips[1].start, Some(Tick::from_seconds(2.0)));
        assert_eq!(t.tracks.len(), 3, "no new track is created");
        assert!(commit.description.contains("v1"));
        // Touching is fine: a clip starting exactly where the
        // previous one ends fits on the same track.
        let mut t = two_track_timeline();
        t.transitions.clear();
        t.subtitles.clear();
        apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v2".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .unwrap();
        apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v2".into(),
                start: Tick::from_seconds(4.0),
            },
        )
        .unwrap();
        assert_eq!(t.clips[1].track, "v2");
    }

    #[test]
    fn place_clip_creates_a_new_track_when_no_room() {
        // Only v1 (main) and v2. Clip 2 is added on the main
        // track (sequential 6..9, after clips 0 and 1); clip 0
        // then moves to v2 at 1..4. Placing clip 2 at 2.0 fits
        // nowhere: v2 is busy 1..4, and the main track is busy
        // 0..3 with clip 1 — so a new v3 is created.
        // Subtitles are cleared (moving clips off the main
        // track can drop the total duration below the 0..3s
        // subtitle, which is orthogonal to placing).
        let mut t = two_track_timeline();
        t.transitions.clear();
        t.subtitles.clear();
        apply(
            &mut t,
            Command::AddClip {
                src: "c.webp".into(),
                duration: Tick::from_seconds(3.0),
                caption: None,
                track: None,
                start: None,
                in_point: Tick::ZERO,
                volume: None,
                muted: false,
                title_style: None,
            },
        )
        .unwrap();
        apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v2".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .unwrap();
        let commit = apply(
            &mut t,
            Command::PlaceClip {
                index: 2,
                track: "v2".into(),
                start: Tick::from_seconds(2.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.tracks.len(), 3);
        assert_eq!(t.tracks[2].id, "v3");
        assert_eq!(t.tracks[2].kind, TrackKind::Video);
        assert_eq!(t.tracks[2].name, "V3");
        assert_eq!(t.clips[2].track, "v3");
        assert_eq!(t.clips[2].start, Some(Tick::from_seconds(2.0)));
        assert!(commit.description.contains("新建轨道"));
    }

    #[test]
    fn place_clip_lands_on_main_track_with_gap() {
        // PUSH-86: the main track takes an explicit start like
        // any other track. Clip 1 first moves to v2; placing it
        // back on the main track at 8.0 leaves a gap after
        // clip 0 (0..3) and lands with start 8.0 — the total
        // duration stretches to 11.0.
        let mut t = two_track_timeline();
        t.transitions.clear();
        t.subtitles.clear();
        apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 1,
                track: "v2".into(),
            },
        )
        .unwrap();
        let commit = apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v1".into(),
                start: Tick::from_seconds(8.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips[1].track, "v1");
        assert_eq!(t.clips[1].start, Some(Tick::from_seconds(8.0)));
        assert_eq!(t.total_duration(), Tick::from_seconds(11.0));
        assert!(commit.description.contains("v1"));
        // The same placement again is a no-op: no commit.
        assert!(apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v1".into(),
                start: Tick::from_seconds(8.0),
            },
        )
        .unwrap()
        .is_none());
        // Landing exactly on the sequential spot keeps the
        // explicit start now (no more start: None special
        // case): 3.0 is right after clip 0's 0..3.
        let commit = apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v1".into(),
                start: Tick::from_seconds(3.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips[1].track, "v1");
        assert_eq!(t.clips[1].start, Some(Tick::from_seconds(3.0)));
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        assert!(commit.description.contains("v1"));
        // 1.0 overlaps clip 0 (0..3) on the main track, so the
        // clip falls through to the free v2 instead.
        let mut t = two_track_timeline();
        t.transitions.clear();
        apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v1".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .unwrap();
        assert_eq!(t.clips[1].track, "v2");
        assert_eq!(t.clips[1].start, Some(Tick::from_seconds(1.0)));
    }

    #[test]
    fn place_clip_rejects_transition_joined_and_bad_args() {
        // base_timeline joins clips 0 and 1 with a transition.
        let mut t = base_timeline();
        assert!(apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v1".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::PlaceClip {
                index: 1,
                track: "v1".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .is_err());
        let mut t = two_track_timeline();
        t.transitions.clear();
        assert!(apply(
            &mut t,
            Command::PlaceClip {
                index: 9,
                track: "v2".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::PlaceClip {
                index: 0,
                track: "v9".into(),
                start: Tick::from_seconds(1.0),
            },
        )
        .is_err());
        let cmd =
            Command::from_json(r#"{"op": "place_clip", "index": 0, "track": "v2", "start": -1.0}"#)
                .unwrap();
        assert!(apply(&mut t, cmd).is_err());
        // Timeline untouched by every rejection above.
        let after = serde_json::to_string(&t).unwrap();
        let mut fresh = two_track_timeline();
        fresh.transitions.clear();
        assert_eq!(after, serde_json::to_string(&fresh).unwrap());
    }

    #[test]
    fn add_track_assigns_next_free_id_and_default_name() {
        let mut t = base_timeline();
        let commit = apply(
            &mut t,
            Command::AddTrack {
                kind: TrackKind::Video,
                name: None,
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.tracks.len(), 2);
        assert_eq!(t.tracks[1].id, "v2");
        assert_eq!(t.tracks[1].name, "V2");
        assert_eq!(t.tracks[1].kind, TrackKind::Video);
        assert!(commit.description.contains("V2"));
        // Audio and title tracks get their own prefixes.
        apply(
            &mut t,
            Command::AddTrack {
                kind: TrackKind::Audio,
                name: None,
            },
        )
        .unwrap();
        assert_eq!(t.tracks[2].id, "a1");
        assert_eq!(t.tracks[2].name, "A1");
        apply(
            &mut t,
            Command::AddTrack {
                kind: TrackKind::Title,
                name: Some("片头".into()),
            },
        )
        .unwrap();
        assert_eq!(t.tracks[3].id, "t1");
        assert_eq!(t.tracks[3].name, "片头");
        // A deleted id is reused: remove v2, add again -> v2.
        apply(&mut t, Command::DeleteTrack { track: "v2".into() }).unwrap();
        apply(
            &mut t,
            Command::AddTrack {
                kind: TrackKind::Video,
                name: None,
            },
        )
        .unwrap();
        assert_eq!(t.tracks.last().unwrap().id, "v2");
        // A blank custom name is rejected, timeline untouched.
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::AddTrack {
                kind: TrackKind::Video,
                name: Some("  ".into())
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        // JSON round-trips through the MCP op shape.
        let cmd = Command::from_json(r#"{"op": "add_track", "kind": "audio"}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::AddTrack {
                kind: TrackKind::Audio,
                name: None
            }
        ));
    }

    #[test]
    fn rename_track_ok_noop_and_rejects() {
        let mut t = two_track_timeline();
        let commit = apply(
            &mut t,
            Command::RenameTrack {
                track: "v2".into(),
                name: "叠加二".into(),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.tracks[1].name, "叠加二");
        assert!(commit.description.contains("叠加二"));
        // Renaming to the same name: no commit.
        assert!(apply(
            &mut t,
            Command::RenameTrack {
                track: "v2".into(),
                name: "叠加二".into()
            }
        )
        .unwrap()
        .is_none());
        // Blank name and unknown track rejected, untouched.
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::RenameTrack {
                track: "v2".into(),
                name: " ".into()
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::RenameTrack {
                track: "v9".into(),
                name: "X".into()
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
    }

    #[test]
    fn delete_track_rules() {
        let mut t = two_track_timeline();
        // v2 is empty: deletes cleanly.
        apply(&mut t, Command::DeleteTrack { track: "v2".into() }).unwrap();
        assert_eq!(t.tracks.len(), 1);
        // The main track cannot go, even when it is the only one.
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(&mut t, Command::DeleteTrack { track: "v1".into() }).is_err());
        assert!(apply(&mut t, Command::DeleteTrack { track: "v9".into() }).is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        // A track holding clips cannot go: move a clip off first.
        // PUSH-97: the move drops the joined transition itself,
        // no transitions.clear() needed first.
        let mut t2 = two_track_timeline();
        apply(
            &mut t2,
            Command::MoveClipToTrack {
                index: 0,
                track: "v2".into(),
            },
        )
        .unwrap();
        assert!(apply(&mut t2, Command::DeleteTrack { track: "v2".into() }).is_err());
        assert_eq!(t2.tracks.len(), 2);
        // Undo restores a deleted track.
        let mut h = History::new(two_track_timeline());
        h.apply(Command::DeleteTrack { track: "v2".into() })
            .unwrap();
        assert_eq!(h.current().tracks.len(), 1);
        assert!(h.undo());
        assert_eq!(h.current().tracks.len(), 2);
        assert_eq!(h.current().tracks[1].id, "v2");
    }

    #[test]
    fn split_halves_clip_and_keeps_caption() {
        let mut t = base_timeline();
        apply(&mut t, Command::SplitClip { index: 0 }).unwrap();
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[0].duration, Tick::from_seconds(1.5));
        assert_eq!(t.clips[1].duration, Tick::from_seconds(1.5));
        assert_eq!(t.clips[1].caption.as_deref(), Some("青溪雪夜"));
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
    }

    #[test]
    fn duplicate_clip_clears_explicit_start() {
        // Duplicating a clip placed at 5 s must not copy the
        // start: the copy lands sequentially right after the
        // original (5..7 then 7..9), or `validate` would reject
        // the overlap.
        let mut t = base_timeline();
        t.tracks.push(Track {
            id: "v2".into(),
            kind: TrackKind::Video,
            name: "画中画".into(),
            visible: true,
            muted: false,
        });
        t.clips.push(Clip {
            id: "clip-3".into(),
            src: "pip.webp".into(),
            duration: Tick::from_seconds(2.0),
            track: "v2".into(),
            start: Some(Tick::from_seconds(5.0)),
            caption: None,
            ..Default::default()
        });
        apply(&mut t, Command::DuplicateClip { index: 2 }).unwrap();
        assert_eq!(t.clips.len(), 4);
        assert_eq!(t.clips[3].start, None);
        assert_eq!(
            t.track_windows("v2"),
            vec![
                (2, Tick::from_seconds(5.0), Tick::from_seconds(7.0)),
                (3, Tick::from_seconds(7.0), Tick::from_seconds(9.0)),
            ]
        );
    }

    #[test]
    fn split_clip_second_half_has_no_start() {
        // Splitting a clip placed at 5 s: the first half keeps
        // the start, the second half starts where the first
        // ends (5..6 then 6..7), or `validate` would reject
        // the overlap.
        let mut t = base_timeline();
        t.tracks.push(Track {
            id: "v2".into(),
            kind: TrackKind::Video,
            name: "画中画".into(),
            visible: true,
            muted: false,
        });
        t.clips.push(Clip {
            id: "clip-4".into(),
            src: "pip.webp".into(),
            duration: Tick::from_seconds(2.0),
            track: "v2".into(),
            start: Some(Tick::from_seconds(5.0)),
            caption: None,
            ..Default::default()
        });
        apply(&mut t, Command::SplitClip { index: 2 }).unwrap();
        assert_eq!(t.clips.len(), 4);
        assert_eq!(t.clips[2].duration, Tick::from_seconds(1.0));
        assert_eq!(t.clips[2].start, Some(Tick::from_seconds(5.0)));
        assert_eq!(t.clips[3].duration, Tick::from_seconds(1.0));
        assert_eq!(t.clips[3].start, None);
        assert_eq!(
            t.track_windows("v2"),
            vec![
                (2, Tick::from_seconds(5.0), Tick::from_seconds(6.0)),
                (3, Tick::from_seconds(6.0), Tick::from_seconds(7.0)),
            ]
        );
    }

    /// Four 3s clips on the main track, transitions at
    /// boundaries 0/1/2 (0.5s cross-fades).
    fn four_clip_timeline() -> Timeline {
        let mut t = base_timeline();
        for (i, src) in ["c.webp", "d.webp"].iter().enumerate() {
            t.clips.push(Clip {
                id: format!("clip-{}", i + 3),
                src: src.to_string(),
                duration: Tick::from_seconds(3.0),
                track: DEFAULT_TRACK_ID.into(),
                start: None,
                caption: None,
                ..Default::default()
            });
        }
        // Transitions join clip-2 → clip-3 and clip-3 → clip-4.
        for (left, right) in [("clip-2", "clip-3"), ("clip-3", "clip-4")] {
            t.transitions.push(Transition {
                left: left.into(),
                right: right.into(),
                index: None,
                kind: TransitionKind::CrossFade,
                duration: Tick::from_seconds(0.5),
            });
        }
        t
    }

    /// The boundaries the timeline's transitions sit on, in
    /// array order. A dormant transition has no boundary and
    /// is skipped — use [`transition_pairs`] to see those.
    fn boundary_indexes(t: &Timeline) -> Vec<usize> {
        t.transitions
            .iter()
            .filter_map(|tr| t.transition_boundary(tr))
            .collect()
    }

    /// The clip id pairs the timeline's transitions join, in
    /// array order — live and dormant alike.
    fn transition_pairs(t: &Timeline) -> Vec<(&str, &str)> {
        t.transitions
            .iter()
            .map(|tr| (tr.left.as_str(), tr.right.as_str()))
            .collect()
    }

    #[test]
    fn remove_clip_drops_touching_transitions_and_shifts_rest() {
        // PUSH-101 tombstone rule: removing B drops A→B and
        // B→C (the only edit that drops transitions); C→D
        // survives, now at boundary 1.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::RemoveClip { index: 1 }).unwrap();
        assert_eq!(t.clips.len(), 3);
        assert_eq!(transition_pairs(&t), vec![("clip-3", "clip-4")]);
        assert_eq!(boundary_indexes(&t), vec![1]);
        assert_eq!(t.total_duration(), Tick::from_seconds(8.5));
        // Removing the first clip drops only boundary 0.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::RemoveClip { index: 0 }).unwrap();
        assert_eq!(
            transition_pairs(&t),
            vec![("clip-2", "clip-3"), ("clip-3", "clip-4")]
        );
        assert_eq!(boundary_indexes(&t), vec![0, 1]);
        // Removing the last clip drops only boundary 2.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::RemoveClip { index: 3 }).unwrap();
        assert_eq!(
            transition_pairs(&t),
            vec![("clip-1", "clip-2"), ("clip-2", "clip-3")]
        );
        assert_eq!(boundary_indexes(&t), vec![0, 1]);
        assert_eq!(t.total_duration(), Tick::from_seconds(8.0));
    }

    #[test]
    fn move_clip_transition_follows_its_pair() {
        // PUSH-101: [A,B,C,D] with transitions A→B, B→C,
        // C→D — moving clips never drops a transition, it only
        // changes which pairs are live. Move A to position 2
        // → [B,C,A,D]: B→C stays live (new boundary 0), A→B
        // and C→D go dormant (kept, reviving if the pair is
        // adjacent again).
        let mut t = four_clip_timeline();
        apply(&mut t, Command::MoveClip { index: 0, to: 2 }).unwrap();
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![0]);
        // Move A back to the front: all three pairs live again.
        apply(&mut t, Command::MoveClip { index: 2, to: 0 }).unwrap();
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![0, 1, 2]);
        // Move D to the front → [D,A,B,C]: A→B lives at 1,
        // B→C lives at 2, C→D goes dormant (D is at the front
        // now, C at the end).
        let mut t = four_clip_timeline();
        apply(&mut t, Command::MoveClip { index: 3, to: 0 }).unwrap();
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![1, 2]);
        // Swapping adjacent clips: [B,A,C,D] — the pair A→B
        // is reversed, so it goes dormant; B→C is no longer
        // adjacent either; only C→D stays live at 2.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::MoveClip { index: 0, to: 1 }).unwrap();
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![2]);
        // Swap back: everything revives.
        apply(&mut t, Command::MoveClip { index: 0, to: 1 }).unwrap();
        assert_eq!(boundary_indexes(&t), vec![0, 1, 2]);
        // Moving a clip to where it already is changes
        // nothing: no commit, transitions untouched.
        let mut t = four_clip_timeline();
        assert!(apply(&mut t, Command::MoveClip { index: 0, to: 0 })
            .unwrap()
            .is_none());
        assert_eq!(boundary_indexes(&t), vec![0, 1, 2]);
    }

    #[test]
    fn batch_move_away_and_back_keeps_transitions() {
        // PUSH-108: stable Clip id step 3 verification — moving
        // clips away and back in one atomic batch never drops a
        // transition. [A,B,C,D] with A→B, B→C, C→D (total 10.5 s):
        // scrambling to [B,A,D,C] in a single Batch hibernates
        // all three pairs (no overlap left, total 12 s); a second
        // Batch moving them back restores the original order, all
        // three boundaries and the 10.5 s total — and the
        // serialized timeline is byte-identical (same pairs,
        // kinds and durations, nothing re-pointed or reordered).
        let mut t = four_clip_timeline();
        let before = serde_json::to_string(&t).unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(10.5));
        apply(
            &mut t,
            Command::Batch {
                commands: vec![
                    Command::MoveClip { index: 0, to: 2 },
                    Command::MoveClip { index: 1, to: 3 },
                ],
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(
            t.clips.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            vec!["clip-2", "clip-1", "clip-4", "clip-3"]
        );
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), Vec::<usize>::new());
        assert_eq!(t.total_duration(), Tick::from_seconds(12.0));
        apply(
            &mut t,
            Command::Batch {
                commands: vec![
                    Command::MoveClip { index: 1, to: 0 },
                    Command::MoveClip { index: 2, to: 3 },
                ],
            },
        )
        .unwrap()
        .expect("moving back commits");
        assert_eq!(boundary_indexes(&t), vec![0, 1, 2]);
        assert_eq!(t.total_duration(), Tick::from_seconds(10.5));
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
    }

    #[test]
    fn duplicate_clip_drops_right_transition_and_shifts_rest() {
        // PUSH-101: duplicating B inserts the copy at 2 — all
        // three pairs are kept. A→B stays live at boundary 0
        // (A and B are still adjacent); B→C goes dormant (the
        // copy sits between B and C); C→D stays live at
        // boundary 3.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::DuplicateClip { index: 1 }).unwrap();
        assert_eq!(t.clips.len(), 5);
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![0, 3]);
        // Deleting the copy revives B→C at boundary 1.
        apply(&mut t, Command::RemoveClip { index: 2 }).unwrap();
        assert_eq!(boundary_indexes(&t), vec![0, 1, 2]);
        // Duplicating the first clip: A→B goes dormant (the
        // copy sits between A and B), B→C and C→D stay live.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::DuplicateClip { index: 0 }).unwrap();
        assert_eq!(transition_pairs(&t).len(), 3);
        assert_eq!(boundary_indexes(&t), vec![2, 3]);
    }

    #[test]
    fn split_clip_moves_right_transition_to_second_half() {
        // PUSH-101: splitting B — A→B (boundary 0) stays with
        // the first half, B→C is re-pointed at the second half
        // (boundary 2), and no transition appears between the
        // two halves.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::SplitClip { index: 1 }).unwrap();
        assert_eq!(t.clips.len(), 5);
        assert_eq!(boundary_indexes(&t), vec![0, 2, 3]);
        assert_eq!(t.clips[1].duration, Tick::from_seconds(1.5));
        assert_eq!(t.clips[2].duration, Tick::from_seconds(1.5));
        // The re-pointed pair joins the second half (the new
        // clip-5) to C (clip-3).
        assert_eq!(
            transition_pairs(&t),
            vec![
                ("clip-1", "clip-2"),
                ("clip-5", "clip-3"),
                ("clip-3", "clip-4"),
            ]
        );
        // Splitting the first clip re-points boundary 0 → 1.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::SplitClip { index: 0 }).unwrap();
        assert_eq!(boundary_indexes(&t), vec![1, 2, 3]);
        assert_eq!(
            transition_pairs(&t)[0],
            ("clip-5", "clip-2"),
            "first half keeps clip-1, second half clip-5 joins B"
        );
    }

    #[test]
    fn move_clip_to_track_drops_only_touching_transitions() {
        // PUSH-101: [A,B,C] with transitions A→B, B→C — moving
        // the middle clip off the track keeps both pairs (they
        // go dormant while cross-track, and revive if the clip
        // moves back). Both pairs stay globally adjacent, so
        // both still have a boundary — but neither overlaps:
        // the main track total is 3 + 3 = 6 s, not 5 s.
        let mut t = two_track_timeline();
        t.clips.push(Clip {
            id: "clip-6".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(3.0),
            track: DEFAULT_TRACK_ID.into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        t.transitions.push(Transition {
            left: "clip-2".into(),
            right: "clip-6".into(),
            index: None,
            kind: TransitionKind::CrossFade,
            duration: Tick::from_seconds(0.5),
        });
        apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 1,
                track: "v2".into(),
            },
        )
        .unwrap();
        assert_eq!(transition_pairs(&t).len(), 2);
        assert_eq!(boundary_indexes(&t), vec![0, 1]);
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        // Moving B back revives both: 9 - 0.5 - 0.5 = 8 s.
        apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 1,
                track: "v1".into(),
            },
        )
        .unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(8.0));
        // Moving an end clip away: A→B goes dormant, B→C
        // stays live — total 6 - 0.5 = 5.5 s.
        let mut t = two_track_timeline();
        t.clips.push(Clip {
            id: "clip-7".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(3.0),
            track: DEFAULT_TRACK_ID.into(),
            start: None,
            caption: None,
            ..Default::default()
        });
        t.transitions.push(Transition {
            left: "clip-2".into(),
            right: "clip-7".into(),
            index: None,
            kind: TransitionKind::CrossFade,
            duration: Tick::from_seconds(0.5),
        });
        apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 0,
                track: "v2".into(),
            },
        )
        .unwrap();
        assert_eq!(transition_pairs(&t).len(), 2);
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
    }

    #[test]
    fn add_transition_adds_and_commits() {
        // PUSH-98: base has a transition at 0; clear it, then
        // add one back — default kind is cross-fade, total
        // drops by the 0.5 s overlap (6 - 0.5 = 5.5 s).
        let mut t = base_timeline();
        t.transitions.clear();
        let commit = apply(
            &mut t,
            Command::AddTransition {
                index: 0,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::CrossFade,
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.transitions.len(), 1);
        assert_eq!(transition_pairs(&t), vec![("clip-1", "clip-2")]);
        assert_eq!(t.transitions[0].kind, TransitionKind::CrossFade);
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
        assert!(commit.description.contains("添加转场"));
        // An explicit type is kept, and the array stays
        // ordered by boundary when the new entry lands after
        // an existing one.
        let mut t = four_clip_timeline();
        t.transitions.retain(|tr| tr.left == "clip-1");
        apply(
            &mut t,
            Command::AddTransition {
                index: 2,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::FadeBlack,
            },
        )
        .unwrap();
        assert_eq!(boundary_indexes(&t), vec![0, 2]);
        assert_eq!(t.transitions[1].kind, TransitionKind::FadeBlack);
        assert_eq!(t.total_duration(), Tick::from_seconds(11.0));
    }

    #[test]
    fn add_transition_rejects_bad_boundaries() {
        // Already has a transition at boundary 0.
        let mut t = base_timeline();
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 0,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        // No clip after boundary 1 (only 2 clips), and any
        // far-out index is rejected the same way.
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 1,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 9,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        // Cross-track pair: move clip 1 to v2 — the joined
        // transition goes dormant (PUSH-101 keeps it), so
        // boundary 0 already has a transition and refuses a
        // new one; and a genuinely cross-track boundary with
        // no transition still refuses, because the pair is
        // not same-track adjacent.
        let mut t = two_track_timeline();
        apply(
            &mut t,
            Command::MoveClipToTrack {
                index: 1,
                track: "v2".into(),
            },
        )
        .unwrap();
        assert_eq!(t.transitions.len(), 1, "dormant, not dropped");
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 0,
                duration: Tick::from_seconds(0.5),
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        // Duration not shorter than the clips: the final
        // validate rejects it (same rule as
        // set_transition_duration).
        let mut t = base_timeline();
        t.transitions.clear();
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 0,
                duration: Tick::from_seconds(3.0),
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::AddTransition {
                index: 0,
                duration: Tick::ZERO,
                kind: TransitionKind::CrossFade,
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
    }

    #[test]
    fn remove_transition_removes_and_commits() {
        // PUSH-98: base has one transition at 0; removing it
        // restores the full 6 s total, removing again is
        // rejected (no transition at that boundary any more).
        let mut t = base_timeline();
        let commit = apply(&mut t, Command::RemoveTransition { index: 0 })
            .unwrap()
            .expect("a real change commits");
        assert!(t.transitions.is_empty());
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        assert!(commit.description.contains("删除"));
        assert!(apply(&mut t, Command::RemoveTransition { index: 0 }).is_err());
        assert!(apply(&mut t, Command::RemoveTransition { index: 9 }).is_err());
    }

    #[test]
    fn transition_by_ids_edits_dormant_pair() {
        // PUSH-102: four clips, three transitions; move clip-2
        // (index 1) to the end — order [1, 3, 4, 2], so the
        // pairs clip-1→clip-2 and clip-2→clip-3 are no longer
        // adjacent and have no boundary, while clip-3→clip-4
        // stays live at boundary 1. (Moving a clip to another
        // track would NOT do: a cross-track but adjacent pair
        // still has a boundary, PUSH-101.) The by-ids commands
        // reach the dormant pairs that have no boundary.
        let mut t = four_clip_timeline();
        apply(&mut t, Command::MoveClip { index: 1, to: 3 }).unwrap();
        assert_eq!(boundary_indexes(&t), vec![1]);
        // Set the dormant pair's duration: 0.5 → 1 s. Total
        // stays 11.5 s (only the live 0.5 s overlap counts).
        let commit = apply(
            &mut t,
            Command::SetTransitionDurationByIds {
                left: "clip-1".into(),
                right: "clip-2".into(),
                duration: Tick::from_seconds(1.0),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.transitions[0].duration, Tick::from_seconds(1.0));
        assert_eq!(t.total_duration(), Tick::from_seconds(11.5));
        assert!(commit.description.contains("clip-1"));
        // Set the other dormant pair's type.
        apply(
            &mut t,
            Command::SetTransitionTypeByIds {
                left: "clip-2".into(),
                right: "clip-3".into(),
                kind: TransitionKind::FadeBlack,
            },
        )
        .unwrap();
        assert_eq!(t.transitions[1].kind, TransitionKind::FadeBlack);
        assert_eq!(t.total_duration(), Tick::from_seconds(11.5));
        // Removing the dormant pair leaves the other two
        // untouched, in place.
        let commit = apply(
            &mut t,
            Command::RemoveTransitionByIds {
                left: "clip-1".into(),
                right: "clip-2".into(),
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(
            transition_pairs(&t),
            vec![("clip-2", "clip-3"), ("clip-3", "clip-4")]
        );
        assert_eq!(t.transitions[0].kind, TransitionKind::FadeBlack);
        assert!(commit.description.contains("clip-1"));
        // Unknown ids are rejected on all three commands, and
        // the timeline is left unchanged.
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::SetTransitionDurationByIds {
                left: "clip-9".into(),
                right: "clip-3".into(),
                duration: Tick::from_seconds(1.0),
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::SetTransitionTypeByIds {
                left: "clip-2".into(),
                right: "nope".into(),
                kind: TransitionKind::FadeBlack,
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::RemoveTransitionByIds {
                left: "clip-2".into(),
                right: "clip-9".into(),
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        // An illegal duration on a dormant pair is still
        // rejected by the final validate (not shorter than
        // the 3 s clips), and the timeline is unchanged.
        assert!(apply(
            &mut t,
            Command::SetTransitionDurationByIds {
                left: "clip-2".into(),
                right: "clip-3".into(),
                duration: Tick::from_seconds(3.0),
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::SetTransitionDurationByIds {
                left: "clip-2".into(),
                right: "clip-3".into(),
                duration: Tick::ZERO,
            }
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        // The three ops parse from MCP JSON with the new op
        // names, addressed by clip ids.
        let cmd = Command::from_json(
            r#"{"op": "set_transition_duration_by_ids", "left": "clip-2", "right": "clip-3", "duration": 1}"#,
        )
        .unwrap();
        assert!(matches!(cmd, Command::SetTransitionDurationByIds { .. }));
        let cmd = Command::from_json(
            r#"{"op": "set_transition_type_by_ids", "left": "clip-2", "right": "clip-3", "type": "fade-black"}"#,
        )
        .unwrap();
        assert!(matches!(
            cmd,
            Command::SetTransitionTypeByIds {
                kind: TransitionKind::FadeBlack,
                ..
            }
        ));
        let cmd = Command::from_json(
            r#"{"op": "remove_transition_by_ids", "left": "clip-2", "right": "clip-3"}"#,
        )
        .unwrap();
        assert!(matches!(cmd, Command::RemoveTransitionByIds { .. }));
    }

    #[test]
    fn add_remove_transition_undo_redo_round_trip() {
        // PUSH-98: add then remove go through History like any
        // other command — undo brings the transition back,
        // redo removes it again.
        let mut h = History::new(base_timeline());
        h.apply(Command::RemoveTransition { index: 0 })
            .unwrap()
            .expect("remove commits");
        assert!(h.current().transitions.is_empty());
        assert!(h.undo());
        assert_eq!(h.current().transitions.len(), 1);
        assert!(h.redo());
        assert!(h.current().transitions.is_empty());
        h.apply(Command::AddTransition {
            index: 0,
            duration: Tick::from_seconds(0.5),
            kind: TransitionKind::CrossFade,
        })
        .unwrap()
        .expect("add commits");
        assert_eq!(h.current().transitions.len(), 1);
        assert!(h.undo());
        assert!(h.current().transitions.is_empty());
        assert!(h.redo());
        assert_eq!(h.current().transitions.len(), 1);
    }

    #[test]
    fn history_undo_redo_round_trip() {
        let mut h = History::new(base_timeline());
        assert!(!h.can_undo());
        h.apply(Command::AddClip {
            src: "c.webp".into(),
            duration: Tick::from_seconds(2.0),
            caption: None,
            track: None,
            start: None,
            in_point: Tick::ZERO,
            volume: None,
            muted: false,
            title_style: None,
        })
        .unwrap();
        h.apply(Command::SetClipDuration {
            index: 0,
            duration: Tick::from_seconds(4.0),
        })
        .unwrap();
        assert_eq!(h.current().clips.len(), 3);
        assert!(h.can_undo());
        assert!(!h.can_redo());

        assert!(h.undo());
        assert_eq!(h.current().clips.len(), 3);
        assert_eq!(h.current().clips[0].duration, Tick::from_seconds(3.0));
        assert!(h.undo());
        assert_eq!(h.current().clips.len(), 2);
        assert!(!h.undo());
        assert!(h.redo());
        assert!(h.redo());
        assert_eq!(h.current().clips.len(), 3);
        assert!(!h.redo());
    }

    #[test]
    fn history_no_op_does_not_enter_stack() {
        let mut h = History::new(base_timeline());
        assert!(h
            .apply(Command::SetTransitionType {
                index: 0,
                kind: TransitionKind::CrossFade
            })
            .unwrap()
            .is_none());
        assert!(!h.can_undo());
        assert_eq!(h.undo_depth(), 0);
    }

    #[test]
    fn history_failed_command_does_not_enter_stack() {
        let mut h = History::new(base_timeline());
        assert!(h.apply(Command::RemoveClip { index: 9 }).is_err());
        assert!(!h.can_undo());
        assert_eq!(h.current().clips.len(), 2);
    }

    #[test]
    fn new_edit_commands_cover_every_frontend_field() {
        let mut t = base_timeline();
        // 片段字幕：改、清、再改回同一值时不进栈（无操作）。
        apply(
            &mut t,
            Command::SetClipCaption {
                index: 0,
                caption: Some("雪落青溪".into()),
            },
        )
        .unwrap();
        assert_eq!(t.clips[0].caption.as_deref(), Some("雪落青溪"));
        apply(
            &mut t,
            Command::SetClipCaption {
                index: 0,
                caption: None,
            },
        )
        .unwrap();
        assert_eq!(t.clips[0].caption, None);
        assert!(apply(
            &mut t,
            Command::SetClipCaption {
                index: 0,
                caption: None,
            }
        )
        .unwrap()
        .is_none());
        // 字幕：增、局部改、删。
        apply(
            &mut t,
            Command::AddSubtitle {
                start: Tick::from_seconds(3.0),
                end: Tick::from_seconds(5.5),
                text: "第二句".into(),
            },
        )
        .unwrap();
        assert_eq!(t.subtitles.len(), 2);
        apply(
            &mut t,
            Command::SetSubtitle {
                index: 1,
                start: None,
                end: None,
                text: Some("改过的第二句".into()),
            },
        )
        .unwrap();
        assert_eq!(t.subtitles[1].text, "改过的第二句");
        assert_eq!(t.subtitles[1].start, Tick::from_seconds(3.0));
        apply(
            &mut t,
            Command::SetSubtitle {
                index: 1,
                start: Some(Tick::from_seconds(3.5)),
                end: Some(Tick::from_seconds(5.0)),
                text: None,
            },
        )
        .unwrap();
        assert_eq!(t.subtitles[1].start, Tick::from_seconds(3.5));
        assert_eq!(t.subtitles[1].end, Tick::from_seconds(5.0));
        apply(&mut t, Command::RemoveSubtitle { index: 1 }).unwrap();
        assert_eq!(t.subtitles.len(), 1);
        // 标题 / 比例 / 帧率。
        apply(
            &mut t,
            Command::SetTitle {
                title: "长生纪年".into(),
            },
        )
        .unwrap();
        assert_eq!(t.title, "长生纪年");
        apply(
            &mut t,
            Command::SetAspect {
                aspect: Aspect::Landscape,
            },
        )
        .unwrap();
        assert_eq!(t.aspect, Aspect::Landscape);
        apply(&mut t, Command::SetFps { fps: 24 }).unwrap();
        assert_eq!(t.fps, 24);
        // BGM 音量：先设 BGM 再调音量。
        apply(
            &mut t,
            Command::SetBgm {
                src: "assets/music/x.mp3".into(),
                volume: 0.8,
            },
        )
        .unwrap();
        apply(&mut t, Command::SetBgmVolume { volume: 0.5 }).unwrap();
        assert!((t.bgm.as_ref().unwrap().volume - 0.5).abs() < 1e-9);
        t.validate().unwrap();
    }

    #[test]
    fn new_commands_reject_bad_values_and_change_nothing() {
        let mut t = base_timeline();
        // 先做唯一一次成功操作（设 BGM），再拍快照：之后
        // 所有被拒绝的命令都必须让时间线保持字节一致。
        apply(
            &mut t,
            Command::SetBgm {
                src: "assets/music/x.mp3".into(),
                volume: 0.8,
            },
        )
        .unwrap();
        let before = serde_json::to_string(&t).unwrap();
        // 越界序号。
        assert!(apply(
            &mut t,
            Command::SetClipCaption {
                index: 9,
                caption: None
            }
        )
        .is_err());
        assert!(apply(&mut t, Command::RemoveSubtitle { index: 3 }).is_err());
        assert!(apply(
            &mut t,
            Command::SetSubtitle {
                index: 3,
                start: None,
                end: None,
                text: Some("x".into()),
            }
        )
        .is_err());
        // 字幕起止非法：start >= end、改后 start >= end（终态校验兜底）。
        assert!(apply(
            &mut t,
            Command::AddSubtitle {
                start: Tick::from_seconds(2.0),
                end: Tick::from_seconds(2.0),
                text: "x".into()
            }
        )
        .is_err());
        assert!(apply(
            &mut t,
            Command::SetSubtitle {
                index: 0,
                start: Some(Tick::from_seconds(4.0)),
                end: None,
                text: None,
            }
        )
        .is_err());
        // 帧率为 0、音量越界。
        assert!(apply(&mut t, Command::SetFps { fps: 0 }).is_err());
        assert!(apply(&mut t, Command::SetBgmVolume { volume: 1.5 }).is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        // 无 BGM 时调音量同样拒绝（另起一个没有 BGM 的时间线）。
        let mut no_bgm = base_timeline();
        assert!(apply(&mut no_bgm, Command::SetBgmVolume { volume: 0.5 }).is_err());
        assert!(no_bgm.bgm.is_none());
    }

    #[test]
    fn new_commands_parse_from_mcp_json() {
        let cmd =
            Command::from_json(r#"{"op": "set_clip_caption", "index": 0, "caption": "雪夜"}"#)
                .unwrap();
        assert!(matches!(cmd, Command::SetClipCaption { .. }));
        let cmd = Command::from_json(r#"{"op": "set_clip_caption", "index": 0, "caption": null}"#)
            .unwrap();
        assert!(matches!(cmd, Command::SetClipCaption { caption: None, .. }));
        let cmd =
            Command::from_json(r#"{"op": "add_subtitle", "start": 0, "end": 1.5, "text": "你好"}"#)
                .unwrap();
        assert!(matches!(cmd, Command::AddSubtitle { .. }));
        let cmd = Command::from_json(r#"{"op": "remove_subtitle", "index": 0}"#).unwrap();
        assert!(matches!(cmd, Command::RemoveSubtitle { .. }));
        // 只给一个字段也能解析，其余保持原值。
        let cmd =
            Command::from_json(r#"{"op": "set_subtitle", "index": 0, "text": "改"}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::SetSubtitle {
                start: None,
                end: None,
                text: Some(_),
                ..
            }
        ));
        let cmd = Command::from_json(r#"{"op": "set_title", "title": "长生纪年"}"#).unwrap();
        assert!(matches!(cmd, Command::SetTitle { .. }));
        let cmd = Command::from_json(r#"{"op": "set_aspect", "aspect": "16:9"}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::SetAspect {
                aspect: Aspect::Landscape,
                ..
            }
        ));
        let cmd = Command::from_json(r#"{"op": "set_fps", "fps": 24}"#).unwrap();
        assert!(matches!(cmd, Command::SetFps { fps: 24 }));
        let cmd = Command::from_json(r##"{"op": "set_gap_color", "color": "#1a2b3c"}"##).unwrap();
        assert!(matches!(cmd, Command::SetGapColor { color: Some(_), .. }));
        let cmd = Command::from_json(r#"{"op": "set_gap_color", "color": null}"#).unwrap();
        assert!(matches!(cmd, Command::SetGapColor { color: None }));
        let cmd =
            Command::from_json(r##"{"op": "set_title_card_color", "color": "#1a2b3c"}"##).unwrap();
        assert!(matches!(
            cmd,
            Command::SetTitleCardColor { color: Some(_), .. }
        ));
        let cmd = Command::from_json(r#"{"op": "set_title_card_color", "color": null}"#).unwrap();
        assert!(matches!(cmd, Command::SetTitleCardColor { color: None }));
        let cmd =
            Command::from_json(r##"{"op": "set_subtitle_bg_color", "color": "#1a2b3c"}"##).unwrap();
        assert!(matches!(
            cmd,
            Command::SetSubtitleBgColor { color: Some(_), .. }
        ));
        let cmd = Command::from_json(r#"{"op": "set_subtitle_bg_color", "color": null}"#).unwrap();
        assert!(matches!(cmd, Command::SetSubtitleBgColor { color: None }));
        let cmd =
            Command::from_json(r#"{"op": "set_subtitle_bg_opacity", "opacity": 50}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::SetSubtitleBgOpacity {
                opacity: Some(50),
                ..
            }
        ));
        let cmd =
            Command::from_json(r#"{"op": "set_subtitle_bg_opacity", "opacity": null}"#).unwrap();
        assert!(matches!(
            cmd,
            Command::SetSubtitleBgOpacity { opacity: None }
        ));
        let cmd = Command::from_json(r#"{"op": "set_bgm_volume", "volume": 0.5}"#).unwrap();
        assert!(matches!(cmd, Command::SetBgmVolume { .. }));
    }

    #[test]
    fn set_gap_color_applies_and_clears() {
        // PUSH-90: set a hex color, clear it with null, and
        // reject a non-hex color — the timeline is untouched
        // on rejection, and setting the same color twice is
        // a no-op (no commit).
        let mut t = base_timeline();
        assert_eq!(t.gap_color, None);
        let c = apply(
            &mut t,
            Command::SetGapColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_some());
        assert_eq!(t.gap_color.as_deref(), Some("#1a2b3c"));
        let c = apply(
            &mut t,
            Command::SetGapColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_none(), "same color is a no-op");
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::SetGapColor {
                color: Some("red".into()),
            },
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        let c = apply(&mut t, Command::SetGapColor { color: None }).unwrap();
        assert!(c.is_some());
        assert_eq!(t.gap_color, None);
    }

    #[test]
    fn set_title_card_color_applies_and_clears() {
        // PUSH-92: set a hex color, clear it with null, and
        // reject a non-hex color — the timeline is untouched
        // on rejection, and setting the same color twice is
        // a no-op (no commit). Same shape as set_gap_color.
        let mut t = base_timeline();
        assert_eq!(t.title_card_color, None);
        let c = apply(
            &mut t,
            Command::SetTitleCardColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_some());
        assert_eq!(t.title_card_color.as_deref(), Some("#1a2b3c"));
        let c = apply(
            &mut t,
            Command::SetTitleCardColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_none(), "same color is a no-op");
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::SetTitleCardColor {
                color: Some("red".into()),
            },
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        let c = apply(&mut t, Command::SetTitleCardColor { color: None }).unwrap();
        assert!(c.is_some());
        assert_eq!(t.title_card_color, None);
    }

    #[test]
    fn set_subtitle_bg_color_applies_and_clears() {
        // PUSH-93: set a hex color, clear it with null, and
        // reject a non-hex color — the timeline is untouched
        // on rejection, and setting the same color twice is
        // a no-op (no commit). Same shape as set_gap_color.
        let mut t = base_timeline();
        assert_eq!(t.subtitle_bg_color, None);
        let c = apply(
            &mut t,
            Command::SetSubtitleBgColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_some());
        assert_eq!(t.subtitle_bg_color.as_deref(), Some("#1a2b3c"));
        let c = apply(
            &mut t,
            Command::SetSubtitleBgColor {
                color: Some("#1a2b3c".into()),
            },
        )
        .unwrap();
        assert!(c.is_none(), "same color is a no-op");
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(
            &mut t,
            Command::SetSubtitleBgColor {
                color: Some("red".into()),
            },
        )
        .is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        let c = apply(&mut t, Command::SetSubtitleBgColor { color: None }).unwrap();
        assert!(c.is_some());
        assert_eq!(t.subtitle_bg_color, None);
    }

    #[test]
    fn set_subtitle_bg_opacity_applies_and_clears() {
        // PUSH-94: set an opacity, clear it with null, and
        // reject an out-of-range value — the timeline is
        // untouched on rejection, and setting the same value
        // twice is a no-op (no commit). Same shape as
        // set_subtitle_bg_color.
        let mut t = base_timeline();
        assert_eq!(t.subtitle_bg_opacity, None);
        let c = apply(&mut t, Command::SetSubtitleBgOpacity { opacity: Some(50) }).unwrap();
        assert!(c.is_some());
        assert_eq!(t.subtitle_bg_opacity, Some(50));
        let c = apply(&mut t, Command::SetSubtitleBgOpacity { opacity: Some(50) }).unwrap();
        assert!(c.is_none(), "same opacity is a no-op");
        let before = serde_json::to_string(&t).unwrap();
        assert!(apply(&mut t, Command::SetSubtitleBgOpacity { opacity: Some(101) },).is_err());
        assert_eq!(serde_json::to_string(&t).unwrap(), before);
        let c = apply(&mut t, Command::SetSubtitleBgOpacity { opacity: None }).unwrap();
        assert!(c.is_some());
        assert_eq!(t.subtitle_bg_opacity, None);
    }

    #[test]
    fn history_round_trip_with_new_commands() {
        let mut h = History::new(base_timeline());
        h.apply(Command::SetSubtitle {
            index: 0,
            start: None,
            end: None,
            text: Some("改过的字幕".into()),
        })
        .unwrap();
        h.apply(Command::SetTitle {
            title: "新标题".into(),
        })
        .unwrap();
        assert_eq!(h.current().subtitles[0].text, "改过的字幕");
        assert_eq!(h.current().title, "新标题");
        assert!(h.undo());
        assert_eq!(h.current().title, "x");
        assert_eq!(h.current().subtitles[0].text, "改过的字幕");
        assert!(h.undo());
        assert_eq!(h.current().subtitles[0].text, "雪夜青溪");
        assert!(h.redo());
        assert!(h.redo());
        assert_eq!(h.current().title, "新标题");
    }

    /// Deterministic pseudo-random command sequence: after
    /// every step the timeline must still validate, and a
    /// rejected command must leave it byte-identical. This is
    /// the light form of the property test in the P1-1 plan
    /// (no extra dependency: a fixed-seed LCG).
    #[test]
    fn random_command_sequence_keeps_timeline_valid() {
        let mut state: u64 = 0x9E3779B97F4A7C15;
        let mut next_rand = move || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
            (state >> 33) as usize
        };
        let mut t = base_timeline();
        for _step in 0..500 {
            let before = serde_json::to_string(&t).unwrap();
            let n_clips = t.clips.len();
            let cmd = match next_rand() % 8 {
                0 => Command::AddClip {
                    src: format!("r{}.webp", next_rand() % 5),
                    duration: Tick::from_seconds(0.5 + (next_rand() % 10) as f64 * 0.5),
                    caption: None,
                    track: None,
                    start: None,
                    in_point: Tick::ZERO,
                    volume: None,
                    muted: false,
                    title_style: None,
                },
                1 => Command::RemoveClip {
                    index: next_rand() % (n_clips + 1),
                },
                2 => Command::DuplicateClip {
                    index: next_rand() % (n_clips + 1),
                },
                3 => Command::SplitClip {
                    index: next_rand() % (n_clips + 1),
                },
                4 => Command::SetClipDuration {
                    index: next_rand() % (n_clips + 1),
                    duration: Tick::from_seconds(0.5 + (next_rand() % 8) as f64),
                },
                5 => Command::MoveClip {
                    index: next_rand() % (n_clips + 1),
                    to: next_rand() % (n_clips + 1),
                },
                6 => Command::ScaleClips {
                    factor: [0.5, 2.0, 0.25][next_rand() % 3],
                },
                _ => Command::SetTransitionDuration {
                    index: 0,
                    duration: Tick::from_seconds(0.5),
                },
            };
            match apply(&mut t, cmd) {
                Ok(_) => {
                    // Applied (or no-op): still valid.
                    t.validate().expect("timeline valid after apply");
                }
                Err(_) => {
                    // Rejected: byte-identical to before.
                    assert_eq!(serde_json::to_string(&t).unwrap(), before);
                }
            }
        }
    }

    #[test]
    fn clip_volume_muted_track_muted_in_point_and_title_style_commands() {
        let mut h = History::new(base_timeline());

        // Set & reset volume, mute/unmute clip, mute/unmute track, set in_point.
        h.apply(Command::from_json(r#"{"op":"set_clip_volume","index":0,"volume":0.25}"#).unwrap())
            .unwrap();
        assert_eq!(h.current().clips[0].volume, Some(0.25));
        h.apply(Command::from_json(r#"{"op":"set_clip_volume","index":0,"volume":null}"#).unwrap())
            .unwrap();
        assert_eq!(h.current().clips[0].volume, None);

        h.apply(Command::from_json(r#"{"op":"set_clip_muted","index":1,"muted":true}"#).unwrap())
            .unwrap();
        assert!(h.current().clips[1].muted);

        h.apply(
            Command::from_json(r#"{"op":"set_track_muted","track":"v1","muted":true}"#).unwrap(),
        )
        .unwrap();
        assert!(h.current().tracks[0].muted);
        h.apply(
            Command::from_json(r#"{"op":"set_track_muted","track":"v1","muted":false}"#).unwrap(),
        )
        .unwrap();
        assert!(!h.current().tracks[0].muted);

        h.apply(
            Command::from_json(r#"{"op":"set_clip_in_point","index":0,"in_point":1.5}"#).unwrap(),
        )
        .unwrap();
        assert_eq!(h.current().clips[0].in_point, Tick::from_seconds(1.5));

        // Add a title track and a text-only styled title clip via add_clip,
        // then partially update and clear its style via set_clip_title_style.
        h.apply(Command::from_json(r#"{"op":"add_track","kind":"title","name":"花字"}"#).unwrap())
            .unwrap();
        h.apply(
            Command::from_json(
                r##"{
                    "op": "add_clip",
                    "src": "",
                    "duration": 2.5,
                    "track": "t1",
                    "start": 0,
                    "caption": "萧惊鸿 · 第一集",
                    "title_style": {"position": "top", "font_size": 72}
                }"##,
            )
            .unwrap(),
        )
        .unwrap();
        let idx = h.current().clips.len() - 1;
        assert_eq!(h.current().clips[idx].track, "t1");
        assert_eq!(h.current().clips[idx].src, "");
        assert_eq!(
            h.current().clips[idx]
                .title_style
                .as_ref()
                .unwrap()
                .position,
            Some(TitlePosition::Top)
        );
        // Partial merge keeps position=top and font_size=72 while adding outline & colors.
        h.apply(
            Command::from_json(&format!(
                r##"{{"op":"set_clip_title_style","index":{idx},"outline_width":4,"color":"#FFFFFF","outline_color":"#000000"}}"##
            ))
            .unwrap(),
        )
        .unwrap();
        let style = h.current().clips[idx].title_style.as_ref().unwrap();
        assert_eq!(style.position, Some(TitlePosition::Top));
        assert_eq!(style.font_size, Some(72));
        assert_eq!(style.outline, Some(4.0));
        assert_eq!(style.color.as_deref(), Some("#FFFFFF"));
        assert_eq!(style.outline_color.as_deref(), Some("#000000"));
        // Clear resets to None, and undo restores it.
        h.apply(
            Command::from_json(&format!(
                r#"{{"op":"set_clip_title_style","index":{idx},"clear":true}}"#
            ))
            .unwrap(),
        )
        .unwrap();
        assert_eq!(h.current().clips[idx].title_style, None);
        assert!(h.undo());
        assert!(h.current().clips[idx].title_style.is_some());

        // Bad inputs are rejected atomically.
        assert!(h
            .apply(Command::SetClipVolume {
                index: 0,
                volume: Some(-0.5),
            })
            .is_err());
        assert!(h
            .apply(Command::SetClipVolume {
                index: 0,
                volume: Some(f64::NAN),
            })
            .is_err());
        assert!(h
            .apply(Command::SetClipInPoint {
                index: 0,
                in_point: Tick::from_seconds(-1.0),
            })
            .is_err());
        assert!(h
            .apply(Command::SetTrackMuted {
                track: "missing".into(),
                muted: true,
            })
            .is_err());
        assert!(h
            .apply(
                Command::from_json(
                    r#"{"op":"add_clip","src":"","duration":2,"track":"v1","caption":"不允许"}"#
                )
                .unwrap()
            )
            .is_err());
        assert!(h
            .apply(
                Command::from_json(&format!(
                    r#"{{"op":"set_clip_title_style","index":{idx},"font_size":0}}"#
                ))
                .unwrap()
            )
            .is_err());
    }

    #[test]
    fn split_clip_advances_in_point_for_video_and_keeps_zero_for_image() {
        let mut t = base_timeline();
        t.clips[0].src = "scene.mp4".into();
        t.clips[0].duration = Tick::from_seconds(6.0);
        t.clips[0].in_point = Tick::from_seconds(2.0);
        t.transitions.clear();
        apply(&mut t, Command::SplitClip { index: 0 }).unwrap();
        assert_eq!(t.clips[0].duration, Tick::from_seconds(3.0));
        assert_eq!(t.clips[0].in_point, Tick::from_seconds(2.0));
        assert_eq!(t.clips[1].duration, Tick::from_seconds(3.0));
        assert_eq!(t.clips[1].in_point, Tick::from_seconds(5.0));

        // Image clip at index 2 (b.webp, 3 s) stays at in_point 0 on both halves.
        apply(&mut t, Command::SplitClip { index: 2 }).unwrap();
        assert_eq!(t.clips[2].in_point, Tick::ZERO);
        assert_eq!(t.clips[3].in_point, Tick::ZERO);
    }

    #[test]
    fn precise_edits_preserve_source_ranges_and_undo() {
        let mut t = base_timeline();
        t.clips.truncate(1);
        t.transitions.clear();
        t.subtitles.clear();
        t.clips[0].src = "take.mp4".into();
        let sec = Tick::from_seconds;
        t.clips[0].duration = sec(10.);
        t.clips[0].in_point = sec(20.);
        let mut h = History::new(t);
        for cmd in [
            r#"{"op":"split_clip_at","index":0,"offset":3}"#,
            r#"{"op":"split_clip_at","index":1,"offset":2}"#,
            r#"{"op":"remove_clip","index":1}"#,
        ] {
            h.apply(serde_json::from_str(cmd).unwrap()).unwrap();
        }
        let c = &h.current().clips;
        assert_eq!((c[0].in_point, c[0].duration), (sec(20.), sec(3.)));
        assert_eq!((c[1].in_point, c[1].duration), (sec(25.), sec(5.)));
        assert_eq!(h.current().total_duration(), sec(8.));
        assert!(h.undo());
        assert_eq!(h.current().clips[1].in_point, sec(23.));
        assert_eq!(h.current().total_duration(), sec(10.));
        assert!(h.redo());
        h.apply(
            serde_json::from_str(r#"{"op":"trim_clip_start","index":1,"offset":1.25}"#).unwrap(),
        )
        .unwrap();
        let clip = &h.current().clips[1];
        assert_eq!(
            (clip.start, clip.duration, clip.in_point),
            (Some(sec(4.25)), sec(3.75), sec(26.25))
        );
        assert_eq!(h.current().total_duration(), sec(8.));
        assert!(h
            .apply(Command::TrimClipStart {
                index: 1,
                offset: sec(-2.)
            })
            .is_err());
        assert!(h.undo());
        assert_eq!(h.current().clips[1].start, None);
        assert_eq!(h.current().clips[1].in_point, sec(25.));
    }

    #[test]
    fn split_at_checks_boundaries_and_keeps_transition() {
        let mut t = base_timeline();
        t.clips[0].start = Some(Tick::from_seconds(1.));
        let mut h = History::new(t);
        for seconds in [-0.1, 0., 2.5, 3., 3.1] {
            assert!(h
                .apply(Command::SplitClipAt {
                    index: 0,
                    offset: Tick::from_seconds(seconds)
                })
                .is_err());
        }
        assert!(h
            .apply(Command::TrimClipStart {
                index: 1,
                offset: Tick::from_seconds(0.1)
            })
            .is_err());
        assert!(!h.can_undo());
        h.apply(Command::SplitClipAt {
            index: 0,
            offset: Tick::from_seconds(1.001),
        })
        .unwrap();
        let c = &h.current().clips;
        assert_eq!(c[0].start, Some(Tick::from_seconds(1.)));
        assert_eq!(c[1].duration, Tick::from_seconds(1.999));
        assert_eq!(c[1].in_point, Tick::ZERO);
        assert_eq!(c[1].start, None);
        assert_eq!(h.current().transitions[0].left, c[1].id);
    }
}
