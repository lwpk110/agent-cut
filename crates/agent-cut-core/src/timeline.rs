use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::tick::{tick_seconds, tick_seconds_default_zero, tick_seconds_opt, Tick};

/// Project file format version, written as `"agent-cut-project": 1`
/// at the top of timeline.json. Old files without the field are
/// treated as version 1; any other version is rejected outright
/// (see `Timeline::from_json`).
pub const PROJECT_FORMAT_VERSION: u32 = 1;

/// Id of the default (main) video track. Old single-track files
/// have no `tracks` field and no per-clip `track`, so they migrate
/// to one video track with this id (see `default_tracks` and
/// `default_clip_track`).
pub const DEFAULT_TRACK_ID: &str = "v1";

/// Timeline JSON format.
///
/// Compatible with the Python prototype in
/// `~/workspace/custom-skills/video-edit/examples/timeline-csjn-test.json`:
/// `title`, `aspect` ("9:16" or "16:9"), `fps`, `clips`,
/// `transitions`, `bgm` (object or null), `subtitles`.
/// Field names are kept byte-for-byte the same so an old timeline
/// still parses here and a Rust timeline still renders with the
/// Python `render.py`.
///
/// Multi-track (P1-3 step 1, core model only): a timeline has
/// `tracks` (video / audio / title) and every clip names its
/// track. Files without `tracks` get one default video track
/// (`"v1"`, name `"V1"`), and clips without a `track` field land
/// on it, so every old single-track file loads unchanged. The
/// total duration is the main track's length (first video track,
/// else first track); overlay tracks do not stretch it. The
/// frontend and the render planner do not use tracks yet — a
/// transition joining clips on different tracks is rejected by
/// `validate`, so an overlay clip can never silently reach
/// render as a sequential clip.
///
/// Unknown fields are NOT dropped: unknown top-level fields land in
/// `extra` and unknown clip fields in `Clip::extra`, and both are
/// written back on serialize, so a newer app's fields survive a
/// save by this build (forward compatibility, Concat's Residual
/// idea, original implementation).
///
/// Explicit start (PUSH-82): a clip may carry `start` (decimal
/// seconds on the wire, absent = sequential). `None` means the
/// clip starts where the previous clip on the same track ends
/// (the old behaviour everywhere). `Some(t)` is free placement:
/// the clip starts at `t` on its track, leaving a gap when `t`
/// is later than the previous clip's end. Free placement works
/// on any track since PUSH-84: a main-track gap renders as a
/// blank segment (black by default, or the `gap_color` when
/// set, PUSH-90). `validate` rejects an explicit start that
/// overlaps the previous clip on the same track, and a
/// transition joining into a clip with an explicit start is
/// only valid when the start equals the sequential position,
/// so render's xfade chains stay correct by construction.
/// See [`Timeline::track_windows`].
///
/// 字幕策略：字幕起止必须在总时长内，越界直接报错，由调用方修数据，不静默钳制。
///
/// 反序列化即归一化（PUSH-111）：`Timeline` 的 `Deserialize`
/// 是手写的（经私有的派生影子 struct 解析字段），任何 serde
/// 解析入口都会跑与 `from_json` 相同的归一化——先拒绝歧义转场
/// （`left` / `right` 指重复 id，PUSH-110），再派生缺失的片段
/// id 并重命名重复 id（PUSH-100/101），最后把旧 `index` 转场
/// 解析为 id 对（PUSH-101）。直接 `serde_json::from_str::<Timeline>`
/// 再也不会拿到空串 id；校验仍只在 `from_json` 跑，不在
/// `Deserialize` 里跑。
#[derive(Debug, Clone, Serialize)]
pub struct Timeline {
    #[serde(rename = "agent-cut-project", default = "default_project_version")]
    pub project_version: u32,
    pub title: String,
    #[serde(default = "default_aspect")]
    pub aspect: Aspect,
    #[serde(default = "default_fps")]
    pub fps: u32,
    #[serde(default = "default_tracks")]
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    /// Sparse transitions (PUSH-96): one entry per boundary
    /// that has a transition, keyed by the ids of the two
    /// clips it joins (`Transition::left` / `right`, PUSH-101).
    /// A transition is live only while its pair is globally
    /// adjacent and on the same track; otherwise it is dormant
    /// (kept, renders as a hard cut, revives when the pair is
    /// adjacent again — see `Transition`). Old files — entries
    /// with an `index` (PUSH-96..100) or without one (dense,
    /// pre-PUSH-96) — load with the index (or array position)
    /// resolved to the clip id pair (see
    /// `deserialize_transitions` and
    /// `resolve_transition_indices`); new files always write
    /// `left` / `right` and no `index`.
    #[serde(default, deserialize_with = "deserialize_transitions")]
    pub transitions: Vec<Transition>,
    #[serde(default)]
    pub bgm: Option<Bgm>,
    #[serde(default)]
    pub subtitles: Vec<Subtitle>,
    /// Blank-gap background color (PUSH-90): a `#RRGGBB` hex
    /// color, e.g. `"#1a1a2e"`. `None` — the default, and what
    /// every old file has — renders gaps as black `nullsrc`
    /// segments, exactly as before (PUSH-84).
    #[serde(default)]
    pub gap_color: Option<String>,
    /// Text-only title-card background color (PUSH-92): a
    /// `#RRGGBB` hex color, e.g. `"#1a1a2e"`. `None` — the
    /// default, and what every old file has — leaves a
    /// text-only title with no card at all, its caption
    /// burned straight onto the picture (PUSH-80). When set,
    /// a text-only title gets a solid-color full-frame card
    /// behind its caption, rendered like a gap segment.
    #[serde(default)]
    pub title_card_color: Option<String>,
    /// Subtitle-track background color (PUSH-93): a
    /// `#RRGGBB` hex color, e.g. `"#1a1a2e"`. `None` — the
    /// default, and what every old file has — burns
    /// subtitles with no background box, exactly as before
    /// (ASS `Default` style, `BorderStyle=1`, semi-transparent
    /// `BackColour`). When set, the `Default` style gets an
    /// opaque box behind the subtitle text (`BorderStyle=4`,
    /// `BackColour` = the color, `Shadow=0`), with 12px of
    /// padding per side via `Outline=12` (PUSH-112: libass
    /// expands a `BorderStyle=4` box by exactly `Outline` on
    /// every side; `OutlineColour` is fully transparent so
    /// the glyph outline itself stays invisible),
    /// same `#RRGGBB` mechanism as `gap_color` /
    /// `title_card_color`. `BorderStyle=4` (per-line box) is
    /// used instead of `3`: this machine's libass 0.17.1
    /// draws no box at all for `3` (verified 2026-12-01
    /// across color slots, outline values and the SRT +
    /// `force_style` route), while `4` renders the box.
    /// The `Title` style is untouched: title-track captions
    /// keep their own look.
    #[serde(default)]
    pub subtitle_bg_color: Option<String>,
    /// Subtitle-box opacity (PUSH-94): 0–100 percent, the
    /// opacity of the `subtitle_bg_color` box (`100` =
    /// fully opaque, `0` = fully transparent, invisible).
    /// `None` — the default, and what every old file has —
    /// is fully opaque, exactly the PUSH-93 behavior. Only
    /// used when `subtitle_bg_color` is set; without a
    /// color the field is stored and validated but has no
    /// visual effect. Rendered into the ASS `Default`
    /// style `BackColour` alpha byte (`&HAABBGGRR`, AA =
    /// 00 opaque, FF fully transparent).
    #[serde(default)]
    pub subtitle_bg_opacity: Option<u8>,
    /// Unknown top-level fields, kept verbatim and written back on save.
    #[serde(flatten, default)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// Private shadow struct for `Timeline` deserialization
/// (PUSH-111): the same fields with the same serde
/// attributes as `Timeline`, derived `Deserialize` only.
/// `Timeline`'s manual `Deserialize` parses through this
/// struct and then normalizes (see
/// [`Timeline::normalize_clip_ids`]), so every serde entry
/// point — not just `from_json` — rejects ambiguous
/// transitions, assigns clip ids and resolves legacy
/// indices. Serialization stays on the derived `Serialize`
/// of `Timeline` itself, so the output format is unchanged.
#[derive(Deserialize)]
struct TimelineShadow {
    #[serde(rename = "agent-cut-project", default = "default_project_version")]
    project_version: u32,
    title: String,
    #[serde(default = "default_aspect")]
    aspect: Aspect,
    #[serde(default = "default_fps")]
    fps: u32,
    #[serde(default = "default_tracks")]
    tracks: Vec<Track>,
    clips: Vec<Clip>,
    #[serde(default, deserialize_with = "deserialize_transitions")]
    transitions: Vec<Transition>,
    #[serde(default)]
    bgm: Option<Bgm>,
    #[serde(default)]
    subtitles: Vec<Subtitle>,
    #[serde(default)]
    gap_color: Option<String>,
    #[serde(default)]
    title_card_color: Option<String>,
    #[serde(default)]
    subtitle_bg_color: Option<String>,
    #[serde(default)]
    subtitle_bg_opacity: Option<u8>,
    #[serde(flatten, default)]
    extra: serde_json::Map<String, serde_json::Value>,
}

impl<'de> Deserialize<'de> for Timeline {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let shadow = TimelineShadow::deserialize(deserializer)?;
        let mut t = Timeline {
            project_version: shadow.project_version,
            title: shadow.title,
            aspect: shadow.aspect,
            fps: shadow.fps,
            tracks: shadow.tracks,
            clips: shadow.clips,
            transitions: shadow.transitions,
            bgm: shadow.bgm,
            subtitles: shadow.subtitles,
            gap_color: shadow.gap_color,
            title_card_color: shadow.title_card_color,
            subtitle_bg_color: shadow.subtitle_bg_color,
            subtitle_bg_opacity: shadow.subtitle_bg_opacity,
            extra: shadow.extra,
        };
        // Normalization runs on every serde parse, so no
        // entry point can hand out a timeline with empty
        // clip ids or unresolved legacy indices. A
        // normalization failure is a parse error here: the
        // message is the `TimelineError` text, so callers
        // that only print the error see the same words as
        // before (only the typed variant is lost — see
        // `Timeline::from_json`).
        t.normalize_clip_ids().map_err(serde::de::Error::custom)?;
        Ok(t)
    }
}

/// A `#RRGGBB` hex color is valid when it is 7 chars: a `#`
/// followed by 6 hex digits. Anything else is rejected so a
/// bad value can never reach the ffmpeg `color` source.
pub fn is_valid_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// The gap-color validator (PUSH-90), kept as a named alias
/// of [`is_valid_hex_color`] so existing callers keep
/// working; the rule is the same `#RRGGBB` check.
pub fn is_valid_gap_color(s: &str) -> bool {
    is_valid_hex_color(s)
}

fn default_project_version() -> u32 {
    PROJECT_FORMAT_VERSION
}

fn default_tracks() -> Vec<Track> {
    vec![Track::main()]
}

fn default_aspect() -> Aspect {
    Aspect::Portrait
}

fn default_fps() -> u32 {
    30
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Aspect {
    #[serde(rename = "9:16")]
    Portrait,
    #[serde(rename = "16:9")]
    Landscape,
}

impl Aspect {
    /// Output frame size, matching the Python prototype.
    pub fn size(self) -> (u32, u32) {
        match self {
            Aspect::Portrait => (1080, 1920),
            Aspect::Landscape => (1920, 1080),
        }
    }
}

/// What a track holds. Video tracks stack visually (the main
/// track is the base, later video tracks overlay it); audio
/// tracks mix; title tracks hold text overlays. Kind is a
/// plain string in timeline.json (`"video"` / `"audio"` /
/// `"title"`); anything else is rejected at parse time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TrackKind {
    #[serde(rename = "video")]
    Video,
    #[serde(rename = "audio")]
    Audio,
    #[serde(rename = "title")]
    Title,
}

fn default_track_kind() -> TrackKind {
    TrackKind::Video
}

fn default_true() -> bool {
    true
}

/// One lane of the timeline. `id` is referenced by
/// `Clip::track`; it must be non-empty and unique within the
/// timeline.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    #[serde(default = "default_track_kind")]
    pub kind: TrackKind,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default)]
    pub muted: bool,
}

impl Track {
    /// The track every old single-track file migrates to.
    pub fn main() -> Self {
        Track {
            id: DEFAULT_TRACK_ID.into(),
            kind: TrackKind::Video,
            name: "V1".into(),
            visible: true,
            muted: false,
        }
    }
}

fn default_clip_track() -> String {
    DEFAULT_TRACK_ID.into()
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// Vertical placement of a title-track caption in ASS:
/// `"top"` (`Alignment=8`), `"center"` (`Alignment=5`, default),
/// or `"bottom"` (`Alignment=2`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TitlePosition {
    Top,
    #[default]
    Center,
    Bottom,
}

impl TitlePosition {
    /// ASS v4+ `Alignment` numpad code (`8` top-centre, `5` middle-centre,
    /// `2` bottom-centre).
    pub fn ass_alignment(self) -> u8 {
        match self {
            TitlePosition::Top => 8,
            TitlePosition::Center => 5,
            TitlePosition::Bottom => 2,
        }
    }

    /// Default vertical margin (PlayResY pixels) so top/bottom title text
    /// sits cleanly inside safe viewing bounds (e.g. for 1080×1920 portrait:
    /// top 230px, center 0px, bottom 288px).
    pub fn default_margin_v(self, height: u32) -> u32 {
        match self {
            TitlePosition::Top => (height as f64 * 0.12).round() as u32,
            TitlePosition::Center => 0,
            TitlePosition::Bottom => (height as f64 * 0.15).round() as u32,
        }
    }
}

/// Optional styling for a title-track caption (`Clip::title_style`).
/// All fields are optional and backward compatible; omitted fields fall
/// back to the built-in `Title` style (96 pt, white text, semi-transparent
/// black 2 px outline, middle-centre).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TitleStyle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<TitlePosition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<u32>,
    #[serde(
        default,
        alias = "outline_width",
        skip_serializing_if = "Option::is_none"
    )]
    pub outline: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_v: Option<u32>,
}

impl TitleStyle {
    /// True when every field is `None`.
    pub fn is_empty(&self) -> bool {
        self.position.is_none()
            && self.font_size.is_none()
            && self.outline.is_none()
            && self.color.is_none()
            && self.outline_color.is_none()
            && self.margin_v.is_none()
    }

    /// True when rendering with the stock `Title` ASS style produces the
    /// exact same look (all fields absent or default centre with no overrides).
    pub fn is_default_look(&self) -> bool {
        matches!(self.position, None | Some(TitlePosition::Center))
            && self.font_size.is_none()
            && self.outline.is_none()
            && self.color.is_none()
            && self.outline_color.is_none()
            && self.margin_v.is_none()
    }

    pub fn validate(&self) -> Result<(), String> {
        if let Some(0) = self.font_size {
            return Err("font_size must be > 0".into());
        }
        if let Some(outline) = self.outline {
            if !outline.is_finite() || outline < 0.0 {
                return Err(format!("outline must be finite and >= 0, got {outline}"));
            }
        }
        if let Some(color) = &self.color {
            if !is_valid_hex_color(color) {
                return Err(format!("color \"{color}\" must be a #RRGGBB hex color"));
            }
        }
        if let Some(outline_color) = &self.outline_color {
            if !is_valid_hex_color(outline_color) {
                return Err(format!(
                    "outline_color \"{outline_color}\" must be a #RRGGBB hex color"
                ));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Clip {
    pub src: String,
    /// Duration as integer [`Tick`]s. On the wire (timeline.json)
    /// this is still decimal seconds, so old files load unchanged.
    /// Must be > 0.
    #[serde(with = "tick_seconds")]
    pub duration: Tick,
    /// Id of the track this clip sits on. Missing in old files:
    /// defaults to the main track (`"v1"`). Must name a track
    /// in `Timeline::tracks` (checked by `validate`).
    #[serde(default = "default_clip_track")]
    pub track: String,
    /// Explicit start time on its track, as integer [`Tick`]s
    /// (decimal seconds on the wire). `None` — the default, and
    /// what old files get — means sequential: the clip starts
    /// where the previous clip on the same track ends. `Some(t)`
    /// is free placement at `t` (see the `Timeline` docs).
    /// Omitted from timeline.json when `None`, so old readers
    /// see the same bytes as before.
    #[serde(
        default,
        with = "tick_seconds_opt",
        skip_serializing_if = "Option::is_none"
    )]
    pub start: Option<Tick>,
    /// Source in-point offset as integer [`Tick`]s (decimal
    /// seconds on the wire). Defaults to `0` (start of source)
    /// and is omitted from timeline.json when `0`. Must be >= 0.
    /// Ignored for still-image inputs.
    #[serde(
        default,
        with = "tick_seconds_default_zero",
        skip_serializing_if = "tick_seconds_default_zero::is_zero"
    )]
    pub in_point: Tick,
    /// Per-clip audio volume multiplier. `None` defaults to `1.0`.
    /// Must be finite and >= 0.0 (`0.0` mutes the clip's audio).
    /// Omitted from timeline.json when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume: Option<f64>,
    /// Mute this clip's audio when `true`. Defaults to `false`
    /// and is omitted from timeline.json when `false`.
    #[serde(default, skip_serializing_if = "is_false")]
    pub muted: bool,
    #[serde(default)]
    pub caption: Option<String>,
    /// Optional title-track text styling (position, font size,
    /// outline, colors, vertical margin). Omitted when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title_style: Option<TitleStyle>,
    /// Stable clip id (PUSH-100, step 1 of the stable-clip-id
    /// plan): every clip has one. Old files without `id` get
    /// `clip-{n}` derived from the clip's position on load (see
    /// `Timeline::assign_missing_clip_ids`), and it is always
    /// written back on serialize. Since PUSH-101 transitions
    /// key by clip id pairs (`Transition::left` / `right`),
    /// so this field is what a transition holds on to — see
    /// the tombstone rule in `Transition`. `id` is a plain
    /// field, not part of `extra`: a file that already carries
    /// an `id` keeps it verbatim.
    #[serde(default)]
    pub id: String,
    /// Unknown clip fields, kept verbatim and written back on save.
    #[serde(flatten, default)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl Default for Clip {
    fn default() -> Self {
        Self {
            src: String::new(),
            duration: Tick::ZERO,
            track: default_clip_track(),
            start: None,
            in_point: Tick::ZERO,
            volume: None,
            muted: false,
            caption: None,
            title_style: None,
            id: String::new(),
            extra: Default::default(),
        }
    }
}

impl Clip {
    /// Effective linear volume multiplier (`0.0` when `muted` is true,
    /// otherwise `volume.unwrap_or(1.0)`).
    pub fn effective_volume(&self) -> f64 {
        if self.muted {
            0.0
        } else {
            self.volume.unwrap_or(1.0)
        }
    }
}

/// A transition joins two clips (PUSH-101: keyed by the
/// clips' stable ids, not by a boundary number). It is live
/// only while its pair is globally adjacent and on the same
/// track — then render xfade-joins them and `track_windows`
/// subtracts the overlap. While the pair is temporarily
/// non-adjacent (a clip moved away, a copy inserted between
/// them, one of them on another track) the transition is
/// dormant: it is kept verbatim, renders as a hard cut, and
/// revives on its own when the pair is adjacent again. Only
/// deleting one of the two clips discards it (see
/// `Timeline::drop_transitions_for_clip`). A dormant
/// transition still has its duration validated (shorter than
/// both clips), so a bad duration can never hide until the
/// pair revives.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Transition {
    /// Id of the left clip: this transition joins the clip
    /// with this id to the clip with `right`. Serialized
    /// first, as `"left"`. Defaults to `""` when parsed
    /// without it (an old `index` entry — see `index` below).
    #[serde(default)]
    pub left: String,
    /// Id of the right clip. Serialized second, as `"right"`.
    #[serde(default)]
    pub right: String,
    /// Legacy migration-only field (PUSH-101): the boundary
    /// number an old file stored (`index`, PUSH-96..100) or
    /// the array position of a dense entry (pre-PUSH-96).
    /// Parsed, never serialized, never read by any behaviour
    /// — deserialization resolves it to `left` / `right`
    /// right after the clip ids are assigned and then
    /// clears it (PUSH-111: inside `Timeline`'s manual
    /// `Deserialize`, so no parse path can leave it behind).
    /// A lone `Transition` parsed without `left` /
    /// `right` carries its `index` here until the timeline
    /// resolves it.
    #[serde(default, skip_serializing)]
    pub index: Option<usize>,
    /// Transition kind, serialized as the `type` string in
    /// timeline.json. Canonical names use hyphens
    /// (`cross-fade`, `fade-black`, `fade-white`, `wipe-left`,
    /// `wipe-right`, `dissolve`); the old single word `fade`
    /// still parses as `cross-fade` for files written by earlier
    /// builds and by the Python prototype. Any other string is
    /// rejected at parse time (no silent fallback to a hard cut:
    /// `plan_ffmpeg` validates first, so an unknown kind can
    /// never reach render).
    #[serde(rename = "type", default = "default_transition_kind")]
    pub kind: TransitionKind,
    /// Duration as integer [`Tick`]s (decimal seconds on the wire).
    /// Must be shorter than the clips it joins.
    /// Clamped to 1.0 in render planning, matching the Python prototype.
    #[serde(with = "tick_seconds")]
    pub duration: Tick,
}

/// One transition entry as it appears in timeline.json:
/// new files carry `left` / `right` (clip ids); old files
/// carry `index` (PUSH-96..100) or neither (dense files,
/// pre-PUSH-96 — then the array position is the boundary).
/// Exactly one of the two forms may appear: `left` without
/// `right` (or vice versa) is a parse error.
#[derive(Deserialize)]
struct RawTransition {
    #[serde(default)]
    index: Option<usize>,
    #[serde(default)]
    left: Option<String>,
    #[serde(default)]
    right: Option<String>,
    #[serde(rename = "type", default = "default_transition_kind")]
    kind: TransitionKind,
    #[serde(with = "tick_seconds")]
    duration: Tick,
}

/// Timeline-level transitions deserializer (PUSH-96, reworked
/// PUSH-101): an entry with `left` / `right` keeps its id
/// pair and any `index` is ignored; an entry without them
/// keeps its `index` (or the array position for old dense
/// files) in `Transition::index`, to be resolved to ids
/// during `Timeline` deserialization (PUSH-111) once the
/// clip ids are assigned.
/// New files always write `left` / `right` (see
/// `Transition`).
fn deserialize_transitions<'de, D>(deserializer: D) -> Result<Vec<Transition>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = Vec::<RawTransition>::deserialize(deserializer)?;
    raw.into_iter()
        .enumerate()
        .map(|(pos, r)| match (r.left, r.right) {
            (Some(left), Some(right)) => Ok(Transition {
                left,
                right,
                index: None,
                kind: r.kind,
                duration: r.duration,
            }),
            (None, None) => Ok(Transition {
                left: String::new(),
                right: String::new(),
                index: Some(r.index.unwrap_or(pos)),
                kind: r.kind,
                duration: r.duration,
            }),
            _ => Err(serde::de::Error::custom(
                "transition must have both left and right, or an index",
            )),
        })
        .collect()
}

fn default_transition_kind() -> TransitionKind {
    TransitionKind::CrossFade
}

/// A fresh `clip-{n}` id no id in `taken` uses (PUSH-101):
/// `n` is one past the largest numeric `clip-N` suffix in
/// `taken` (`0` when there is none), skipping any id already
/// taken. Shared by `Timeline::next_clip_id` and the
/// duplicate-id rename in `assign_missing_clip_ids`, so both
/// hand out ids by the same rule.
fn fresh_clip_id(taken: &std::collections::HashSet<String>) -> String {
    let mut n = taken
        .iter()
        .filter_map(|id| id.strip_prefix("clip-"))
        .filter_map(|s| s.parse::<usize>().ok())
        .max()
        .map(|m| m + 1)
        .unwrap_or(0);
    while taken.contains(&format!("clip-{n}")) {
        n += 1;
    }
    format!("clip-{n}")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TransitionKind {
    /// Cross-fade: ffmpeg xfade `fade`. The default.
    #[serde(rename = "cross-fade", alias = "fade")]
    CrossFade,
    /// Fade through black: ffmpeg xfade `fadeblack`.
    #[serde(rename = "fade-black")]
    FadeBlack,
    /// Fade through white: ffmpeg xfade `fadewhite`.
    #[serde(rename = "fade-white")]
    FadeWhite,
    /// Wipe left: ffmpeg xfade `wipeleft`.
    #[serde(rename = "wipe-left")]
    WipeLeft,
    /// Wipe right: ffmpeg xfade `wiperight`.
    #[serde(rename = "wipe-right")]
    WipeRight,
    /// Dissolve: ffmpeg xfade `dissolve`. Kept for files written
    /// by earlier builds; the type picker offers the five kinds
    /// above plus this one.
    #[serde(rename = "dissolve")]
    Dissolve,
}

impl TransitionKind {
    /// ffmpeg xfade transition name.
    pub fn xfade_name(self) -> &'static str {
        match self {
            TransitionKind::CrossFade => "fade",
            TransitionKind::FadeBlack => "fadeblack",
            TransitionKind::FadeWhite => "fadewhite",
            TransitionKind::WipeLeft => "wipeleft",
            TransitionKind::WipeRight => "wiperight",
            TransitionKind::Dissolve => "dissolve",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bgm {
    pub src: String,
    /// 0.0 to 1.0. Default 0.3 in render planning, quieter than speech.
    #[serde(default = "default_bgm_volume")]
    pub volume: f64,
}

fn default_bgm_volume() -> f64 {
    0.3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Subtitle {
    #[serde(with = "tick_seconds")]
    pub start: Tick,
    #[serde(with = "tick_seconds")]
    pub end: Tick,
    pub text: String,
}

#[derive(Debug, Error)]
pub enum TimelineError {
    #[error("timeline has no clips")]
    EmptyClips,
    #[error("clip {0} has non-positive duration {1}")]
    BadClipDuration(usize, Tick),
    #[error("clip {0} has negative in_point {1}")]
    BadClipInPoint(usize, Tick),
    #[error("clip {0} volume {1} must be finite and >= 0")]
    BadClipVolume(usize, f64),
    #[error("clip {0} has invalid title_style: {1}")]
    InvalidTitleStyle(usize, String),
    #[error("clip {0} has empty src")]
    EmptyClipSrc(usize),
    #[error("transition {0} → {1} duration {2} must be > 0 and shorter than neighbouring clips")]
    BadTransition(String, String, Tick),
    #[error("bgm volume {0} must be between 0 and 1")]
    BadBgmVolume(f64),
    #[error("subtitle {0} must have start < end (got {1}..{2})")]
    BadSubtitle(usize, Tick, Tick),
    #[error("fps must be > 0, got {0}")]
    BadFps(u32),
    #[error("timeline has no tracks")]
    EmptyTracks,
    #[error("track {0} has an empty id")]
    EmptyTrackId(usize),
    #[error("duplicate track id \"{0}\"")]
    DuplicateTrackId(String),
    #[error("clip {0} names unknown track \"{1}\"")]
    UnknownClipTrack(usize, String),
    #[error("clip {0} has negative start {1}")]
    BadClipStart(usize, Tick),
    #[error("clip {0} overlaps the previous clip on track \"{1}\"")]
    ClipOverlapsOnTrack(usize, String),
    #[error(
        "transition {0} joins clip {1} with explicit start {2}, but its sequential position is {3}"
    )]
    TransitionWithExplicitStart(usize, usize, Tick, Tick),
    #[error("duplicate transition for clip pair {0} → {1}")]
    DuplicateTransition(String, String),
    #[error("transition joins unknown clip \"{0}\"")]
    TransitionUnknownClip(String),
    #[error(
        "transition joins clip \"{0}\", but that clip id appears more than once in this file — rename the duplicate clip ids first, then open the file again"
    )]
    AmbiguousTransitionClipId(String),
    #[error("transition {0} joins clip {0} with clip {1}, but the timeline has only {2} clips")]
    TransitionOutOfRange(usize, usize, usize),
    #[error("gap color \"{0}\" must be a #RRGGBB hex color")]
    InvalidGapColor(String),
    #[error("title card color \"{0}\" must be a #RRGGBB hex color")]
    InvalidTitleCardColor(String),
    #[error("subtitle background color \"{0}\" must be a #RRGGBB hex color")]
    InvalidSubtitleBgColor(String),
    #[error("subtitle background opacity {0} must be between 0 and 100")]
    InvalidSubtitleBgOpacity(u8),
    #[error("unsupported agent-cut project version {0} (this build supports version 1)")]
    UnsupportedProjectVersion(u32),
    #[error("failed to parse timeline JSON: {0}")]
    Parse(#[from] serde_json::Error),
}

impl Timeline {
    pub fn from_json(text: &str) -> Result<Self, TimelineError> {
        // PUSH-111: the serde parse already normalized the
        // clip ids (see `Timeline`'s manual `Deserialize`):
        // ambiguous transitions rejected, missing ids
        // derived, duplicate ids renamed, legacy `index`
        // transitions resolved to id pairs. What is left
        // here is the version check and `validate` — and
        // only `validate` still runs here, never inside
        // `Deserialize`.
        //
        // Error shape note (PUSH-111): a normalization
        // failure now surfaces as `TimelineError::Parse`
        // carrying the same message text — the typed
        // `AmbiguousTransitionClipId` / `TransitionOutOfRange`
        // variants only existed inside `from_json` before,
        // and every production caller prints the error, so
        // the words the user sees are unchanged.
        let t: Timeline = serde_json::from_str(text)?;
        if t.project_version != PROJECT_FORMAT_VERSION {
            return Err(TimelineError::UnsupportedProjectVersion(t.project_version));
        }
        t.validate()?;
        Ok(t)
    }

    /// Normalize clip ids after any serde parse (PUSH-111):
    /// the same three steps `from_json` used to run itself,
    /// in the same order — reject a transition naming a
    /// duplicated clip id first (PUSH-110, before any
    /// renaming can mis-point it), then derive missing ids
    /// and rename duplicates (PUSH-100/101), then resolve
    /// legacy `index` transitions to id pairs (PUSH-101).
    /// Called by `Timeline`'s manual `Deserialize`, so
    /// every serde entry point normalizes; `validate` is
    /// deliberately not part of it and still runs only in
    /// `from_json`.
    fn normalize_clip_ids(&mut self) -> Result<(), TimelineError> {
        self.reject_ambiguous_transition_clip_ids()?;
        self.assign_missing_clip_ids();
        self.resolve_transition_indices()
    }

    pub fn validate(&self) -> Result<(), TimelineError> {
        self.validate_contents(false)
    }

    /// 草稿允许暂时没有镜头，或在缩短主轨后保留待调整的片尾字幕。
    /// 渲染和对外命令仍使用严格的 validate。
    pub fn validate_draft(&self) -> Result<(), TimelineError> {
        self.validate_contents(true)
    }

    fn validate_contents(&self, draft: bool) -> Result<(), TimelineError> {
        if self.fps == 0 {
            return Err(TimelineError::BadFps(self.fps));
        }
        if self.tracks.is_empty() {
            return Err(TimelineError::EmptyTracks);
        }
        if let Some(color) = &self.gap_color {
            if !is_valid_gap_color(color) {
                return Err(TimelineError::InvalidGapColor(color.clone()));
            }
        }
        if let Some(color) = &self.title_card_color {
            if !is_valid_hex_color(color) {
                return Err(TimelineError::InvalidTitleCardColor(color.clone()));
            }
        }
        if let Some(color) = &self.subtitle_bg_color {
            if !is_valid_hex_color(color) {
                return Err(TimelineError::InvalidSubtitleBgColor(color.clone()));
            }
        }
        if let Some(opacity) = self.subtitle_bg_opacity {
            if opacity > 100 {
                return Err(TimelineError::InvalidSubtitleBgOpacity(opacity));
            }
        }
        for (i, t) in self.tracks.iter().enumerate() {
            if t.id.trim().is_empty() {
                return Err(TimelineError::EmptyTrackId(i));
            }
            if self.tracks[..i].iter().any(|u| u.id == t.id) {
                return Err(TimelineError::DuplicateTrackId(t.id.clone()));
            }
        }
        if !draft && self.clips.is_empty() {
            return Err(TimelineError::EmptyClips);
        }
        for (i, c) in self.clips.iter().enumerate() {
            // A title-track clip may carry text only: an empty
            // `src` is allowed when it has a non-empty caption
            // (the caption is burned as a title card, PUSH-80).
            // Every other clip needs a real source file.
            let kind = self.tracks.iter().find(|t| t.id == c.track).map(|t| t.kind);
            let text_only_title = kind == Some(TrackKind::Title)
                && c.caption
                    .as_deref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
            if c.src.trim().is_empty() && !text_only_title {
                return Err(TimelineError::EmptyClipSrc(i));
            }
            if !c.duration.is_positive() {
                return Err(TimelineError::BadClipDuration(i, c.duration));
            }
            if c.in_point < Tick::ZERO {
                return Err(TimelineError::BadClipInPoint(i, c.in_point));
            }
            if let Some(vol) = c.volume {
                if !vol.is_finite() || vol < 0.0 {
                    return Err(TimelineError::BadClipVolume(i, vol));
                }
            }
            if let Some(style) = &c.title_style {
                style
                    .validate()
                    .map_err(|msg| TimelineError::InvalidTitleStyle(i, msg))?;
            }
            if !self.tracks.iter().any(|t| t.id == c.track) {
                return Err(TimelineError::UnknownClipTrack(i, c.track.clone()));
            }
        }
        // Transitions (PUSH-101): keyed by the clip id pair
        // they join. Two entries on one pair, a pair naming
        // a clip that is not on the timeline, and a duration
        // not shorter than both clips are all rejected — those
        // are properties of the pair itself, so they hold
        // whether the pair is live or dormant. A pair that is
        // only temporarily non-adjacent (or cross-track) is
        // dormant, not an error: it renders as a hard cut and
        // revives when the pair is same-track adjacent again,
        // so it must survive validation untouched.
        for (i, t) in self.transitions.iter().enumerate() {
            if self.transitions[..i]
                .iter()
                .any(|u| u.left == t.left && u.right == t.right)
            {
                return Err(TimelineError::DuplicateTransition(
                    t.left.clone(),
                    t.right.clone(),
                ));
            }
        }
        for t in &self.transitions {
            let Some(li) = self.clip_index_by_id(&t.left) else {
                return Err(TimelineError::TransitionUnknownClip(t.left.clone()));
            };
            let Some(ri) = self.clip_index_by_id(&t.right) else {
                return Err(TimelineError::TransitionUnknownClip(t.right.clone()));
            };
            if !t.duration.is_positive() {
                return Err(TimelineError::BadTransition(
                    t.left.clone(),
                    t.right.clone(),
                    t.duration,
                ));
            }
            let limit = self.clips[li].duration.min(self.clips[ri].duration);
            if t.duration >= limit {
                return Err(TimelineError::BadTransition(
                    t.left.clone(),
                    t.right.clone(),
                    t.duration,
                ));
            }
        }
        // Explicit starts (PUSH-82, main track since PUSH-84):
        // free placement is for any track now — the main track
        // too, its gaps render as blank segments (see
        // `render::plan_ffmpeg`). On any track, a clip with an
        // explicit start must not overlap the previous clip on
        // that track; a transition joining into it is only
        // valid when the start equals the sequential position,
        // so render's xfade chains stay correct by construction.
        // This runs after the transitions loop above, so
        // transition durations are already known good when the
        // sequential position is computed from them.
        for track in &self.tracks {
            let windows = self.track_windows(&track.id);
            for (idx, (gi, start, _end)) in windows.iter().enumerate() {
                let clip = &self.clips[*gi];
                if clip.start.is_none() {
                    continue;
                }
                if *start < Tick::ZERO {
                    return Err(TimelineError::BadClipStart(*gi, *start));
                }
                if idx == 0 {
                    continue;
                }
                let (prev_gi, _, prev_end) = windows[idx - 1];
                let joined = prev_gi + 1 == *gi;
                let trans = joined.then(|| self.transition_at(prev_gi)).flatten();
                if let Some(t) = trans {
                    let d = t.duration.min(Tick::SECOND);
                    let seq_pos = prev_end - d;
                    if *start != seq_pos {
                        return Err(TimelineError::TransitionWithExplicitStart(
                            prev_gi, *gi, *start, seq_pos,
                        ));
                    }
                } else if *start < prev_end {
                    return Err(TimelineError::ClipOverlapsOnTrack(*gi, track.id.clone()));
                }
            }
        }
        if let Some(bgm) = &self.bgm {
            if !(0.0..=1.0).contains(&bgm.volume) {
                return Err(TimelineError::BadBgmVolume(bgm.volume));
            }
            if bgm.src.trim().is_empty() {
                return Err(TimelineError::BadBgmVolume(bgm.volume));
            }
        }
        for (i, s) in self.subtitles.iter().enumerate() {
            if s.start >= s.end || s.start < Tick::ZERO || (!draft && s.end > self.total_duration())
            {
                return Err(TimelineError::BadSubtitle(i, s.start, s.end));
            }
        }
        Ok(())
    }

    /// Id of the main track: the first video track, else the
    /// first track. Falls back to the default id when the
    /// timeline has no tracks at all (only possible for a
    /// hand-built struct that skipped `validate`).
    pub fn main_track_id(&self) -> &str {
        self.tracks
            .iter()
            .find(|t| t.kind == TrackKind::Video)
            .or_else(|| self.tracks.first())
            .map(|t| t.id.as_str())
            .unwrap_or(DEFAULT_TRACK_ID)
    }

    /// The transition joining clips `index` and `index + 1`,
    /// if one exists (PUSH-101: resolved by the clips' stable
    /// ids — the pair stored on the transition — not by array
    /// position). A dormant pair (temporarily non-adjacent or
    /// cross-track) still answers here: it is the transition
    /// joining those two clips, it just does not render until
    /// the pair is same-track adjacent again. Render and
    /// `track_windows` only ever ask about same-track
    /// consecutive clips, so a dormant entry can never leak
    /// into an xfade chain.
    pub fn transition_at(&self, index: usize) -> Option<&Transition> {
        let left = self.clips.get(index)?;
        let right = self.clips.get(index + 1)?;
        self.transition_between(&left.id, &right.id)
    }

    /// The transition joining clips `index` and `index + 1`,
    /// mutably (same pair resolution as [`transition_at`]).
    pub fn transition_at_mut(&mut self, index: usize) -> Option<&mut Transition> {
        let left = self.clips.get(index)?.id.clone();
        let right = self.clips.get(index + 1)?.id.clone();
        self.transitions
            .iter_mut()
            .find(|t| t.left == left && t.right == right)
    }

    /// The transition joining the clip pair (`left`, `right`),
    /// if one is stored — regardless of whether the pair is
    /// live or dormant right now.
    pub fn transition_between(&self, left: &str, right: &str) -> Option<&Transition> {
        self.transitions
            .iter()
            .find(|t| t.left == left && t.right == right)
    }

    /// Global index of the clip with this id, if it is on the
    /// timeline.
    pub fn clip_index_by_id(&self, id: &str) -> Option<usize> {
        self.clips.iter().position(|c| c.id == id)
    }

    /// Current boundary of a transition: the global index of
    /// its left clip when the pair is adjacent (the right clip
    /// immediately follows the left one), `None` while the
    /// pair is dormant. A cross-track but globally adjacent
    /// pair still has a boundary — it can be seen, edited and
    /// removed in the UI; only a non-adjacent pair has none.
    pub fn transition_boundary(&self, tr: &Transition) -> Option<usize> {
        let li = self.clip_index_by_id(&tr.left)?;
        let ri = self.clip_index_by_id(&tr.right)?;
        (ri == li + 1).then_some(li)
    }

    /// Resolve legacy `index` transitions to clip id pairs
    /// (PUSH-101): after `assign_missing_clip_ids` ran, every
    /// transition that still carries an `index` (an old file's
    /// boundary, or a dense entry's array position) takes its
    /// `left` / `right` from the clips at that boundary, and
    /// the `index` is cleared — it never survives a load.
    /// Entries that already carry `left` / `right` only have
    /// a stray `index` cleared. An out-of-range index is a
    /// load error, as before. Runs inside `Timeline`'s manual
    /// `Deserialize` (PUSH-111) via `normalize_clip_ids`,
    /// so every serde parse resolves it.
    fn resolve_transition_indices(&mut self) -> Result<(), TimelineError> {
        for tr in self.transitions.iter_mut() {
            if !tr.left.is_empty() || !tr.right.is_empty() {
                tr.index = None;
                continue;
            }
            let Some(i) = tr.index else {
                continue;
            };
            if i + 1 >= self.clips.len() {
                return Err(TimelineError::TransitionOutOfRange(
                    i,
                    i + 1,
                    self.clips.len(),
                ));
            }
            tr.left = self.clips[i].id.clone();
            tr.right = self.clips[i + 1].id.clone();
            tr.index = None;
        }
        Ok(())
    }

    /// Reject a file whose transition names a clip id that
    /// appears more than once (PUSH-110): with two clips
    /// sharing one id, `left` / `right` cannot say which one
    /// the transition joins, and the PUSH-101 rename would
    /// silently point it at the first occurrence. Only
    /// transitions that actually carry `left` / `right` are
    /// checked — an `index`-only entry resolves to the final
    /// ids later, so it is never ambiguous. Runs inside
    /// `Timeline`'s manual `Deserialize` (PUSH-111) via
    /// `normalize_clip_ids`, before `assign_missing_clip_ids`
    /// renames anything.
    fn reject_ambiguous_transition_clip_ids(&self) -> Result<(), TimelineError> {
        let mut counts: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
        for c in &self.clips {
            if !c.id.trim().is_empty() {
                *counts.entry(c.id.as_str()).or_insert(0) += 1;
            }
        }
        for t in &self.transitions {
            for side in [&t.left, &t.right] {
                if !side.is_empty() && counts.get(side.as_str()).copied().unwrap_or(0) > 1 {
                    return Err(TimelineError::AmbiguousTransitionClipId(side.clone()));
                }
            }
        }
        Ok(())
    }

    /// Give every clip without an id one (PUSH-100): `clip-{n}`
    /// where `n` is the clip's position in `clips`, skipping
    /// any id already in use (an explicit `clip-{n}` in the
    /// file, or one just derived for an earlier clip). An empty
    /// id counts as missing. Clips that already have an id keep
    /// it, verbatim. Runs inside `Timeline`'s manual
    /// `Deserialize` (PUSH-111) via `normalize_clip_ids`, so
    /// every serde parse assigns ids before validation runs;
    /// a timeline built by hand (struct literal, commands)
    /// assigns ids at construction instead — see
    /// [`Timeline::next_clip_id`].
    ///
    /// Uniqueness (PUSH-101): a hand-written file may repeat
    /// an id — `validate` deliberately does not reject that
    /// (it would refuse files that used to load), so loading
    /// renames the later occurrences to fresh `clip-{n}` ids
    /// instead. The first occurrence keeps its id; the rename
    /// happens before transitions resolve their `index`, so a
    /// migrated transition always points at the final ids.
    ///
    /// Ambiguity (PUSH-110): the rename above is only safe
    /// when no transition names the repeated id. A transition
    /// whose `left` / `right` hits a duplicated id is
    /// rejected earlier, during deserialization, by
    /// `reject_ambiguous_transition_clip_ids` — by the time
    /// this runs, every transition that names an id names a
    /// unique one, so renaming here can no longer mis-point
    /// a transition.
    pub fn assign_missing_clip_ids(&mut self) {
        // Ids already in the file, for derivation to skip —
        // including ids that appear later in the array (PUSH-100:
        // a missing id next to an explicit `clip-1` skips it
        // instead of colliding with it).
        let mut taken: std::collections::HashSet<String> = self
            .clips
            .iter()
            .filter(|c| !c.id.trim().is_empty())
            .map(|c| c.id.clone())
            .collect();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for (i, clip) in self.clips.iter_mut().enumerate() {
            if clip.id.trim().is_empty() {
                let mut n = i;
                loop {
                    let candidate = format!("clip-{n}");
                    if !taken.contains(&candidate) {
                        taken.insert(candidate.clone());
                        seen.insert(candidate.clone());
                        clip.id = candidate;
                        break;
                    }
                    n += 1;
                }
            } else if !seen.insert(clip.id.clone()) {
                // Duplicate id: rename this later occurrence
                // to a fresh id (same rule as `next_clip_id`),
                // never rewrite the first occurrence.
                let fresh = fresh_clip_id(&taken);
                taken.insert(fresh.clone());
                clip.id = fresh;
            }
        }
    }

    /// The id for a brand-new clip on this timeline (PUSH-100):
    /// `clip-{n}` with `n` one past the largest numeric
    /// `clip-N` suffix already in use (`0` when there is none),
    /// skipping any id already taken. A new clip never reuses
    /// an id that is still on the timeline, and existing ids
    /// are never rewritten.
    pub fn next_clip_id(&self) -> String {
        let taken: std::collections::HashSet<String> =
            self.clips.iter().map(|c| c.id.clone()).collect();
        fresh_clip_id(&taken)
    }

    /// Drop every transition touching the clip with this id
    /// (PUSH-101 tombstone rule): deleting a clip discards its
    /// transitions. No other edit drops transitions — keyed by
    /// clip id pair, they follow the pair on their own, going
    /// dormant while the pair is temporarily non-adjacent and
    /// reviving when it is adjacent again.
    pub fn drop_transitions_for_clip(&mut self, id: &str) {
        self.transitions.retain(|t| t.left != id && t.right != id);
    }

    /// `(index, clip)` pairs sitting on the given track, in
    /// timeline order.
    pub fn clips_on_track(&self, track_id: &str) -> Vec<(usize, &Clip)> {
        self.clips
            .iter()
            .enumerate()
            .filter(|(_, c)| c.track == track_id)
            .collect()
    }

    /// `(global index, start, end)` windows of the clips on one
    /// track, in timeline order. A clip with an explicit `start`
    /// plays at that time; a clip without one starts where the
    /// previous clip on the track ends (minus the transition
    /// overlap joining them, when the pair is globally adjacent
    /// and a transition exists). The end is the content end
    /// (`start + duration`); the transition overlap is NOT
    /// subtracted here — callers that need display windows
    /// subtract it, like `title_windows` does in `render.rs`.
    ///
    /// This is the single definition of "where a clip plays".
    /// `validate` reads it to reject overlaps; render's
    /// per-track loops follow the same rule. A window may still
    /// overlap the previous one when the timeline is invalid
    /// (explicit start before the previous clip's end) —
    /// `validate` is what rejects that, this helper only
    /// computes.
    pub fn track_windows(&self, track_id: &str) -> Vec<(usize, Tick, Tick)> {
        let track_clips = self.clips_on_track(track_id);
        let mut out = Vec::with_capacity(track_clips.len());
        let mut cursor = Tick::ZERO;
        for (idx, (gi, clip)) in track_clips.iter().enumerate() {
            let start = clip.start.unwrap_or(cursor);
            let end = start + clip.duration;
            out.push((*gi, start, end));
            // Advance the cursor past this clip, minus the
            // transition overlap joining it to the next clip on
            // this track (globally adjacent pair only, same
            // rule as render's chains).
            let mut overlap = Tick::ZERO;
            if idx + 1 < track_clips.len() {
                let (next_gi, _) = track_clips[idx + 1];
                if next_gi == *gi + 1 {
                    if let Some(t) = self.transition_at(*gi) {
                        overlap = t.duration.min(Tick::SECOND);
                    }
                }
            }
            cursor = end - overlap;
        }
        out
    }

    /// Real output length, as exact integer ticks.
    ///
    /// The output runs to the end of the last main-track
    /// window: `sum(main-track clips) - sum(transitions
    /// joining two main-track clips)` when the main track is
    /// sequential, plus any gaps a main-track clip's explicit
    /// `start` leaves before it (PUSH-84: the main track may
    /// hold gaps now, rendered as blank segments). Clips on
    /// overlay tracks do not stretch the output: they play
    /// inside the main track's span. A window end is the
    /// content end (`start + duration`), so the last window's
    /// end already accounts for the transition overlap
    /// joining into it — a transition-joined clip starts at
    /// the sequential position, which is the previous window
    /// end minus the overlap.
    pub fn total_duration(&self) -> Tick {
        let main = self.main_track_id();
        self.track_windows(main)
            .iter()
            .map(|(_, _, end)| *end)
            .max()
            .unwrap_or(Tick::ZERO)
    }

    /// Human-readable shot list, shown to the user before rendering.
    pub fn shot_list(&self) -> Vec<String> {
        self.clips
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let cap = c.caption.as_deref().unwrap_or("").trim();
                if cap.is_empty() {
                    format!("{}: {} ({})", i + 1, c.src, c.duration)
                } else {
                    format!("{}: {} ({}) — {}", i + 1, c.src, c.duration, cap)
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_prototype_timeline() {
        // Fields mirror timeline-csjn-test.json: 4 clips, 3 fades,
        // bgm null, 4 subtitles, aspect 9:16, fps 30.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "caption": "青溪雪夜"},
                {"src": "b.webp", "duration": 3}
            ],
            "transitions": [{"type": "fade", "duration": 0.5}],
            "bgm": null,
            "subtitles": [{"start": 0, "end": 3, "text": "雪夜青溪"}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips.len(), 2);
        assert_eq!(t.aspect.size(), (1080, 1920));
        // No "agent-cut-project" field in an old file: treated as version 1.
        assert_eq!(t.project_version, PROJECT_FORMAT_VERSION);
        // No "tracks" field either: one default video track, and
        // every clip lands on it.
        assert_eq!(t.tracks.len(), 1);
        assert_eq!(t.tracks[0].id, DEFAULT_TRACK_ID);
        assert_eq!(t.tracks[0].kind, TrackKind::Video);
        assert_eq!(t.main_track_id(), DEFAULT_TRACK_ID);
        assert!(t.clips.iter().all(|c| c.track == DEFAULT_TRACK_ID));
        // 3 + 3 - 0.5 = 5.5, matching the Python total formula.
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
    }

    #[test]
    fn clip_ids_derived_for_old_files_and_survive_round_trip() {
        // PUSH-100: an old file with no ids loads with one
        // derived per clip (`clip-{n}` by position), the ids
        // are written out on save, and a reload keeps them.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-1");
        assert_eq!(t.clips[2].id, "clip-2");
        let out = serde_json::to_string(&t).unwrap();
        assert!(out.contains("\"id\":\"clip-0\""));
        assert!(out.contains("\"id\":\"clip-2\""));
        let t2 = Timeline::from_json(&out).unwrap();
        assert_eq!(t2.clips[0].id, "clip-0");
        assert_eq!(t2.clips[1].id, "clip-1");
        assert_eq!(t2.clips[2].id, "clip-2");
        // A second round trip keeps the same ids.
        let out2 = serde_json::to_string(&t2).unwrap();
        assert_eq!(out, out2);
    }

    #[test]
    fn explicit_clip_ids_kept_and_missing_ones_skip_taken_ids() {
        // PUSH-100: an explicit id is kept verbatim; a missing
        // id next to an explicit `clip-1` skips it instead of
        // colliding with it.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "id": "intro"},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3, "id": "clip-1"},
                {"src": "d.webp", "duration": 3}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].id, "intro");
        assert_eq!(t.clips[1].id, "clip-2");
        assert_eq!(t.clips[2].id, "clip-1");
        assert_eq!(t.clips[3].id, "clip-3");
        // All four ids are distinct.
        let mut ids: Vec<&str> = t.clips.iter().map(|c| c.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 4);
    }

    #[test]
    fn next_clip_id_skips_past_the_largest_clip_n_suffix() {
        // PUSH-100: a gap in the clip-N sequence (clip-1 was
        // removed earlier) does not make the next id reuse it —
        // it goes one past the largest suffix in use.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "id": "clip-0"},
                {"src": "b.webp", "duration": 3, "id": "clip-2"}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.next_clip_id(), "clip-3");
        // No clip-N ids at all: the first new id is clip-0.
        let json2 = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "id": "intro"},
                {"src": "b.webp", "duration": 3, "id": "outro"}
            ]
        }"#;
        let t2 = Timeline::from_json(json2).unwrap();
        assert_eq!(t2.next_clip_id(), "clip-0");
    }

    #[test]
    fn version_one_loads() {
        let json = r#"{
            "agent-cut-project": 1,
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.project_version, 1);
    }

    #[test]
    fn version_two_is_rejected() {
        let json = r#"{
            "agent-cut-project": 2,
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(matches!(
            Timeline::from_json(json),
            Err(TimelineError::UnsupportedProjectVersion(2))
        ));
    }

    #[test]
    fn version_zero_is_rejected() {
        let json = r#"{
            "agent-cut-project": 0,
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(matches!(
            Timeline::from_json(json),
            Err(TimelineError::UnsupportedProjectVersion(0))
        ));
    }

    #[test]
    fn unknown_fields_survive_round_trip() {
        // A newer app's fields must survive a load + save by this build.
        let json = r#"{
            "agent-cut-project": 1,
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "future-flag": true,
            "notes": {"author": "future-app"},
            "clips": [
                {"src": "a.webp", "duration": 3, "effect": "glow", "effect-strength": 0.8}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.extra.get("future-flag"), Some(&serde_json::json!(true)));
        assert_eq!(
            t.extra.get("notes"),
            Some(&serde_json::json!({"author": "future-app"}))
        );
        assert_eq!(
            t.clips[0].extra.get("effect"),
            Some(&serde_json::json!("glow"))
        );
        // Serialize and check the unknown fields are written back.
        let out = serde_json::to_string(&t).unwrap();
        assert!(out.contains("\"agent-cut-project\":1"));
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["future-flag"], serde_json::json!(true));
        assert_eq!(v["notes"]["author"], serde_json::json!("future-app"));
        assert_eq!(v["clips"][0]["effect"], serde_json::json!("glow"));
        assert_eq!(v["clips"][0]["effect-strength"], serde_json::json!(0.8));
        // And a re-parse keeps them too.
        let t2 = Timeline::from_json(&out).unwrap();
        assert_eq!(t2.extra.get("future-flag"), Some(&serde_json::json!(true)));
        assert_eq!(
            t2.clips[0].extra.get("effect"),
            Some(&serde_json::json!("glow"))
        );
    }

    #[test]
    fn rejects_empty_clips() {
        let t = Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "x".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            tracks: default_tracks(),
            clips: vec![],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        assert!(t.validate().is_err());
    }

    #[test]
    fn title_clip_may_be_text_only_but_needs_a_caption() {
        // A title-track clip with an empty src and a caption
        // is a text-only title card (PUSH-80): it loads.
        let text_only = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "t1", "kind": "title", "name": "标题"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 2, "track": "v1"},
                {"src": "", "duration": 1, "track": "t1", "caption": "第一章"}
            ]
        }"#;
        let t = Timeline::from_json(text_only).unwrap();
        assert_eq!(t.clips[1].track, "t1");
        assert_eq!(t.total_duration(), Tick::from_seconds(2.0));
        // Empty src with no caption (or a blank one) is still
        // rejected, on a title track or anywhere else.
        for bad in [
            r#"{"src": "", "duration": 1, "track": "t1"}"#,
            r#"{"src": "", "duration": 1, "track": "t1", "caption": "  "}"#,
            r#"{"src": "", "duration": 1, "track": "v1", "caption": "第一章"}"#,
        ] {
            let json = format!(
                r#"{{
                    "title": "x", "aspect": "9:16", "fps": 30,
                    "tracks": [
                        {{"id": "v1", "kind": "video"}},
                        {{"id": "t1", "kind": "title"}}
                    ],
                    "clips": [
                        {{"src": "a.webp", "duration": 2, "track": "v1"}},
                        {bad}
                    ]
                }}"#
            );
            assert!(
                matches!(
                    Timeline::from_json(&json),
                    Err(TimelineError::EmptyClipSrc(1))
                ),
                "must reject: {json}"
            );
        }
    }

    #[test]
    fn two_track_file_loads_and_total_is_main_track_only() {
        // v1: 3 + 3 with a 0.5 cross-fade = 5.5; the v2 overlay
        // clip (2 s) must not stretch the output.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "画中画"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3, "track": "v1"},
                {"src": "b.webp", "duration": 3, "track": "v1"},
                {"src": "pip.webp", "duration": 2, "track": "v2"}
            ],
            "transitions": [{"type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.tracks.len(), 2);
        assert_eq!(t.tracks[1].kind, TrackKind::Video);
        assert_eq!(t.main_track_id(), "v1");
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
        assert_eq!(t.clips_on_track("v2").len(), 1);
        assert_eq!(t.clips_on_track("v2")[0].0, 2);
        assert_eq!(t.clips_on_track("v1").len(), 2);
        // Round-trip keeps the tracks and the clip assignments.
        let out = serde_json::to_string(&t).unwrap();
        let t2 = Timeline::from_json(&out).unwrap();
        assert_eq!(t2.tracks.len(), 2);
        assert_eq!(t2.clips[2].track, "v2");
        assert_eq!(t2.total_duration(), Tick::from_seconds(5.5));
    }

    #[test]
    fn clip_without_track_field_lands_on_main_track() {
        // Explicit tracks, but a clip that omits "track": it
        // still defaults to v1, not to the first listed track.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "a1", "kind": "audio", "name": "A1"},
                {"id": "v1", "kind": "video", "name": "V1"}
            ],
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].track, "v1");
        // Main track is the first *video* track, not the first track.
        assert_eq!(t.main_track_id(), "v1");
    }

    #[test]
    fn rejects_unknown_clip_track() {
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [{"id": "v1", "kind": "video"}],
            "clips": [{"src": "a.webp", "duration": 3, "track": "v9"}]
        }"#;
        assert!(matches!(
            Timeline::from_json(json),
            Err(TimelineError::UnknownClipTrack(0, _))
        ));
    }

    #[test]
    fn rejects_duplicate_track_ids() {
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "v1", "kind": "audio"}
            ],
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(matches!(
            Timeline::from_json(json),
            Err(TimelineError::DuplicateTrackId(_))
        ));
    }

    #[test]
    fn rejects_empty_tracks_and_bad_kinds() {
        let empty = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [],
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(matches!(
            Timeline::from_json(empty),
            Err(TimelineError::EmptyTracks)
        ));
        // Unknown track kind is a parse error, not a silent fallback.
        let bad_kind = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [{"id": "v1", "kind": "3d"}],
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(Timeline::from_json(bad_kind).is_err());
        // Empty track id is rejected too.
        let empty_id = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [{"id": "", "kind": "video"}],
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(matches!(
            Timeline::from_json(empty_id),
            Err(TimelineError::EmptyTrackId(0))
        ));
    }

    #[test]
    fn cross_track_transition_is_dormant_not_an_error() {
        // PUSH-101: the transition joins clip 0 (v1) and clip
        // 1 (v2) — the pair is cross-track, so the transition
        // is dormant: it loads, validates, and renders as a
        // hard cut (no overlap deducted from the total), and
        // it revives if the pair becomes same-track adjacent
        // again. It used to be rejected (PUSH-96..100); the
        // rejection had to go, or `move_clip_to_track` could
        // not keep transitions.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "v2", "kind": "video"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3, "track": "v1"},
                {"src": "b.webp", "duration": 3, "track": "v2"}
            ],
            "transitions": [{"type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions.len(), 1);
        assert_eq!(t.transitions[0].left, "clip-0");
        assert_eq!(t.transitions[0].right, "clip-1");
        // The pair is globally adjacent, so it still has a
        // boundary — but no track's windows join the two
        // clips, so nothing is deducted.
        assert_eq!(t.transition_boundary(&t.transitions[0]), Some(0));
        assert_eq!(t.total_duration(), Tick::from_seconds(3.0));
    }

    #[test]
    fn track_kinds_parse_and_serialize() {
        for (name, kind) in [
            ("video", TrackKind::Video),
            ("audio", TrackKind::Audio),
            ("title", TrackKind::Title),
        ] {
            let json = format!(
                r#"{{"title": "x", "aspect": "9:16", "fps": 30,
                    "tracks": [{{"id": "t1", "kind": "{name}"}}],
                    "clips": [{{"src": "a.webp", "duration": 3, "track": "t1"}}]}}"#
            );
            let t = Timeline::from_json(&json).unwrap();
            assert_eq!(t.tracks[0].kind, kind, "parsing {name}");
            let out = serde_json::to_string(&t.tracks[0]).unwrap();
            assert!(
                out.contains(&format!("\"kind\":\"{name}\"")),
                "serializing {name}: {out}"
            );
        }
    }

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
            tracks: default_tracks(),
            clips: vec![
                Clip {
                    id: "clip-1".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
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
            subtitles: vec![],
            extra: Default::default(),
        }
    }

    #[test]
    fn rejects_zero_duration_clip() {
        let mut t = base_timeline();
        t.clips[0].duration = Tick::ZERO;
        assert!(matches!(
            t.validate(),
            Err(TimelineError::BadClipDuration(0, _))
        ));
    }

    #[test]
    fn rejects_subtitle_out_of_bounds() {
        // Total is 3 + 3 - 0.5 = 5.5, so end 6.0 is out of bounds.
        let mut t = base_timeline();
        t.subtitles = vec![Subtitle {
            start: Tick::ZERO,
            end: Tick::from_seconds(6.0),
            text: "越界".into(),
        }];
        assert!(t.validate().is_err());
        // Negative start is also out of bounds.
        let mut t2 = base_timeline();
        t2.subtitles = vec![Subtitle {
            start: Tick::from_seconds(-1.0),
            end: Tick::from_seconds(1.0),
            text: "负数".into(),
        }];
        assert!(t2.validate().is_err());
        // Start after end is rejected too.
        let mut t3 = base_timeline();
        t3.subtitles = vec![Subtitle {
            start: Tick::from_seconds(3.0),
            end: Tick::from_seconds(2.0),
            text: "倒序".into(),
        }];
        assert!(t3.validate().is_err());
    }

    #[test]
    fn rejects_transition_longer_than_clip() {
        let mut t = base_timeline();
        t.transitions[0].duration = Tick::from_seconds(3.0);
        assert!(matches!(
            t.validate(),
            Err(TimelineError::BadTransition(_, _, _))
        ));
    }

    #[test]
    fn transition_kinds_parse_and_serialize() {
        // Every canonical name parses to its kind and serializes
        // back to the same name.
        for (name, kind) in [
            ("cross-fade", TransitionKind::CrossFade),
            ("fade-black", TransitionKind::FadeBlack),
            ("fade-white", TransitionKind::FadeWhite),
            ("wipe-left", TransitionKind::WipeLeft),
            ("wipe-right", TransitionKind::WipeRight),
            ("dissolve", TransitionKind::Dissolve),
        ] {
            let json = format!(
                r#"{{"title": "x", "aspect": "9:16", "fps": 30,
                    "clips": [{{"src": "a.webp", "duration": 3}}, {{"src": "b.webp", "duration": 3}}],
                    "transitions": [{{"type": "{name}", "duration": 0.5}}]}}"#
            );
            let t = Timeline::from_json(&json).unwrap();
            assert_eq!(t.transitions[0].kind, kind, "parsing {name}");
            let out = serde_json::to_string(&t.transitions[0]).unwrap();
            assert!(
                out.contains(&format!("\"type\":\"{name}\"")),
                "serializing {name}: {out}"
            );
        }
    }

    #[test]
    fn legacy_fade_parses_as_cross_fade() {
        // Files written by earlier builds and the Python prototype
        // use the single word "fade"; it means cross-fade.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [{"type": "fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions[0].kind, TransitionKind::CrossFade);
        // ...but new files are written with the canonical name.
        let out = serde_json::to_string(&t).unwrap();
        assert!(out.contains("\"type\":\"cross-fade\""));
        assert!(!out.contains("\"type\":\"fade\""));
    }

    #[test]
    fn missing_transition_type_defaults_to_cross_fade() {
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [{"duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions[0].kind, TransitionKind::CrossFade);
    }

    #[test]
    fn illegal_transition_type_is_rejected() {
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [{"type": "spin", "duration": 0.5}]
        }"#;
        assert!(Timeline::from_json(json).is_err());
    }

    #[test]
    fn rejects_illegal_aspect() {
        let json = r#"{
            "title": "x",
            "aspect": "4:3",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        assert!(Timeline::from_json(json).is_err());
    }

    #[test]
    fn decimal_seconds_roundtrip_exactly() {
        // The P0-1 float-noise case, now killed at the core: 0.8
        // (and 0.1 sums) survive a load + save byte-for-byte as
        // decimals, and totals add up in ticks, not floats.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 0.8},
                {"src": "b.webp", "duration": 0.3},
                {"src": "c.webp", "duration": 0.1}
            ],
            "transitions": [{"type": "fade", "duration": 0.1}],
            "subtitles": [{"start": 0, "end": 0.8, "text": "八"}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].duration, Tick::from_seconds(0.8));
        // 0.8 + 0.3 + 0.1 - 0.1 = 1.1 exactly in ticks.
        assert_eq!(t.total_duration(), Tick::from_seconds(1.1));
        let out = serde_json::to_string(&t).unwrap();
        assert!(
            out.contains("\"duration\":0.8"),
            "0.8 must not gain float noise: {out}"
        );
        assert!(!out.contains("0.800000011920929"));
        let t2 = Timeline::from_json(&out).unwrap();
        assert_eq!(t2.total_duration(), Tick::from_seconds(1.1));
    }

    #[test]
    fn non_finite_duration_is_a_parse_error() {
        // 1e400 overflows f64 to infinity: the adapter rejects it
        // at parse time instead of letting an infinite duration in.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 1e400}]
        }"#;
        assert!(Timeline::from_json(json).is_err());
    }

    // -- Explicit start (PUSH-82) -------------------------------------

    fn two_track_timeline() -> Timeline {
        // Main track 3 s; one overlay video track with a 2 s clip.
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "x".into(),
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
                    id: "clip-3".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-4".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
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

    fn overlay_transition_timeline() -> Timeline {
        // Overlay track first in global order, so transition 0
        // joins its two clips: A 2 s, B 2 s, then the main clip.
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            gap_color: None,
            title_card_color: None,
            subtitle_bg_color: None,
            subtitle_bg_opacity: None,
            title: "x".into(),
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
                    id: "clip-5".into(),
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-6".into(),
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(2.0),
                    track: "v2".into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
                Clip {
                    id: "clip-7".into(),
                    src: "c.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    track: DEFAULT_TRACK_ID.into(),
                    start: None,
                    caption: None,
                    ..Default::default()
                },
            ],
            transitions: vec![Transition {
                left: "clip-5".into(),
                right: "clip-6".into(),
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
    fn explicit_start_roundtrips_and_is_omitted_when_none() {
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "画中画"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 2, "track": "v2", "start": 5}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].start, None);
        assert_eq!(t.clips[1].start, Some(Tick::from_seconds(5.0)));
        let out = serde_json::to_string(&t).unwrap();
        assert!(out.contains("\"start\":5"), "start on the wire: {out}");
        // No "start" key at all for the sequential clip.
        assert_eq!(out.matches("\"start\"").count(), 1);
        let t2 = Timeline::from_json(&out).unwrap();
        assert_eq!(t2.clips[1].start, Some(Tick::from_seconds(5.0)));
    }

    #[test]
    fn old_files_have_no_start() {
        // The prototype timeline has no `start` anywhere: every
        // clip loads as sequential, and saving it adds no field.
        let json = r#"{
            "title": "test", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "caption": "青溪雪夜"},
                {"src": "b.webp", "duration": 3}
            ],
            "transitions": [{"type": "fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert!(t.clips.iter().all(|c| c.start.is_none()));
        let out = serde_json::to_string(&t).unwrap();
        assert!(!out.contains("\"start\""), "no start added: {out}");
    }

    #[test]
    fn negative_start_is_rejected() {
        let mut t = two_track_timeline();
        t.clips[1].start = Some(Tick::from_seconds(-1.0));
        assert!(matches!(
            t.validate(),
            Err(TimelineError::BadClipStart(1, _))
        ));
    }

    #[test]
    fn explicit_start_on_main_track_is_allowed() {
        // PUSH-84: the main track takes explicit starts now —
        // its gaps render as blank segments, and the total
        // runs to the last main-track window's end.
        let mut t = two_track_timeline();
        // Leading gap: the only main clip starts at 1 s.
        t.clips[0].start = Some(Tick::from_seconds(1.0));
        t.validate().unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(4.0));
        // A second main clip after a gap stretches the total.
        t.clips.push(Clip {
            id: "clip-8".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(2.0),
            track: DEFAULT_TRACK_ID.into(),
            start: Some(Tick::from_seconds(6.0)),
            caption: None,
            ..Default::default()
        });
        t.validate().unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(8.0));
        assert_eq!(
            t.track_windows(DEFAULT_TRACK_ID),
            vec![
                (0, Tick::from_seconds(1.0), Tick::from_seconds(4.0)),
                (2, Tick::from_seconds(6.0), Tick::from_seconds(8.0)),
            ]
        );
        // Overlap on the main track is still rejected.
        t.clips[2].start = Some(Tick::from_seconds(3.0));
        assert!(matches!(
            t.validate(),
            Err(TimelineError::ClipOverlapsOnTrack(2, _))
        ));
    }

    #[test]
    fn gap_color_hex_is_validated() {
        // PUSH-90: `#RRGGBB` passes, anything else is
        // rejected before it can reach the ffmpeg `color`
        // source; `None` (old files) stays black.
        let mut t = two_track_timeline();
        assert!(t.validate().is_ok());
        for good in ["#000000", "#ffffff", "#1A2b3C", "#ff0000"] {
            t.gap_color = Some(good.into());
            t.validate().unwrap();
        }
        for bad in [
            "red", "#fff", "#12345", "#1234567", "#gggggg", " #123456", "#12345g", "",
        ] {
            t.gap_color = Some(bad.into());
            assert!(
                matches!(t.validate(), Err(TimelineError::InvalidGapColor(_))),
                "{bad} should be rejected"
            );
        }
        t.gap_color = None;
        t.validate().unwrap();
    }

    #[test]
    fn gap_color_round_trips_through_json() {
        // PUSH-90: the field survives a save/load cycle, and
        // a file without it still loads as `None` (black).
        let mut t = two_track_timeline();
        t.gap_color = Some("#1a1a2e".into());
        let text = serde_json::to_string(&t).unwrap();
        assert!(text.contains("\"gap_color\":\"#1a1a2e\""));
        let back = Timeline::from_json(&text).unwrap();
        assert_eq!(back.gap_color.as_deref(), Some("#1a1a2e"));
        let legacy = text.replace(",\"gap_color\":\"#1a1a2e\"", "");
        let old = Timeline::from_json(&legacy).unwrap();
        assert_eq!(old.gap_color, None);
        let bad = legacy.replace("\"title\"", "\"gap_color\":\"red\",\"title\"");
        assert!(matches!(
            Timeline::from_json(&bad),
            Err(TimelineError::InvalidGapColor(_))
        ));
    }

    #[test]
    fn title_card_color_hex_is_validated() {
        // PUSH-92: same `#RRGGBB` rule as the gap color
        // (shared `is_valid_hex_color`); `None` (old files)
        // leaves text-only titles card-less.
        let mut t = two_track_timeline();
        assert!(t.validate().is_ok());
        for good in ["#000000", "#ffffff", "#1A2b3C", "#ff0000"] {
            t.title_card_color = Some(good.into());
            t.validate().unwrap();
        }
        for bad in [
            "red", "#fff", "#12345", "#1234567", "#gggggg", " #123456", "#12345g", "",
        ] {
            t.title_card_color = Some(bad.into());
            assert!(
                matches!(t.validate(), Err(TimelineError::InvalidTitleCardColor(_))),
                "{bad} should be rejected"
            );
        }
        t.title_card_color = None;
        t.validate().unwrap();
    }

    #[test]
    fn title_card_color_round_trips_through_json() {
        // PUSH-92: the field survives a save/load cycle, and
        // a file without it still loads as `None` (no card).
        let mut t = two_track_timeline();
        t.title_card_color = Some("#1a1a2e".into());
        let text = serde_json::to_string(&t).unwrap();
        assert!(text.contains("\"title_card_color\":\"#1a1a2e\""));
        let back = Timeline::from_json(&text).unwrap();
        assert_eq!(back.title_card_color.as_deref(), Some("#1a1a2e"));
        let legacy = text.replace(",\"title_card_color\":\"#1a1a2e\"", "");
        let old = Timeline::from_json(&legacy).unwrap();
        assert_eq!(old.title_card_color, None);
        let bad = legacy.replace("\"title\"", "\"title_card_color\":\"red\",\"title\"");
        assert!(matches!(
            Timeline::from_json(&bad),
            Err(TimelineError::InvalidTitleCardColor(_))
        ));
    }

    #[test]
    fn subtitle_bg_color_hex_is_validated() {
        // PUSH-93: same `#RRGGBB` rule as the other colors
        // (shared `is_valid_hex_color`); `None` (old files)
        // burns subtitles with no background box.
        let mut t = two_track_timeline();
        assert!(t.validate().is_ok());
        for good in ["#000000", "#ffffff", "#1A2b3C", "#ff0000"] {
            t.subtitle_bg_color = Some(good.into());
            t.validate().unwrap();
        }
        for bad in [
            "red", "#fff", "#12345", "#1234567", "#gggggg", " #123456", "#12345g", "",
        ] {
            t.subtitle_bg_color = Some(bad.into());
            assert!(
                matches!(t.validate(), Err(TimelineError::InvalidSubtitleBgColor(_))),
                "{bad} should be rejected"
            );
        }
        t.subtitle_bg_color = None;
        t.validate().unwrap();
    }

    #[test]
    fn subtitle_bg_color_round_trips_through_json() {
        // PUSH-93: the field survives a save/load cycle, and
        // a file without it still loads as `None` (no box).
        let mut t = two_track_timeline();
        t.subtitle_bg_color = Some("#1a1a2e".into());
        let text = serde_json::to_string(&t).unwrap();
        assert!(text.contains("\"subtitle_bg_color\":\"#1a1a2e\""));
        let back = Timeline::from_json(&text).unwrap();
        assert_eq!(back.subtitle_bg_color.as_deref(), Some("#1a1a2e"));
        let legacy = text.replace(",\"subtitle_bg_color\":\"#1a1a2e\"", "");
        let old = Timeline::from_json(&legacy).unwrap();
        assert_eq!(old.subtitle_bg_color, None);
        let bad = legacy.replace("\"title\"", "\"subtitle_bg_color\":\"red\",\"title\"");
        assert!(matches!(
            Timeline::from_json(&bad),
            Err(TimelineError::InvalidSubtitleBgColor(_))
        ));
    }

    #[test]
    fn subtitle_bg_opacity_is_validated() {
        // PUSH-94: 0–100 inclusive passes (`None` = fully
        // opaque, the PUSH-93 behavior); 101 and above are
        // rejected. The opacity is stored and validated
        // even without a color — it just has no visual
        // effect until a color is set.
        let mut t = two_track_timeline();
        assert!(t.validate().is_ok());
        for good in [0u8, 1, 50, 99, 100] {
            t.subtitle_bg_opacity = Some(good);
            t.validate().unwrap();
        }
        for bad in [101u8, 200, 255] {
            t.subtitle_bg_opacity = Some(bad);
            assert!(
                matches!(
                    t.validate(),
                    Err(TimelineError::InvalidSubtitleBgOpacity(_))
                ),
                "{bad} should be rejected"
            );
        }
        t.subtitle_bg_opacity = None;
        t.validate().unwrap();
    }

    #[test]
    fn subtitle_bg_opacity_round_trips_through_json() {
        // PUSH-94: the field survives a save/load cycle,
        // and a file without it still loads as `None`
        // (fully opaque box when a color is set).
        let mut t = two_track_timeline();
        t.subtitle_bg_opacity = Some(50);
        let text = serde_json::to_string(&t).unwrap();
        assert!(text.contains("\"subtitle_bg_opacity\":50"));
        let back = Timeline::from_json(&text).unwrap();
        assert_eq!(back.subtitle_bg_opacity, Some(50));
        let legacy = text.replace(",\"subtitle_bg_opacity\":50", "");
        let old = Timeline::from_json(&legacy).unwrap();
        assert_eq!(old.subtitle_bg_opacity, None);
        let bad = legacy.replace("\"title\"", "\"subtitle_bg_opacity\":101,\"title\"");
        assert!(matches!(
            Timeline::from_json(&bad),
            Err(TimelineError::InvalidSubtitleBgOpacity(_))
        ));
    }

    #[test]
    fn explicit_start_gap_and_touching_are_allowed() {
        let mut t = two_track_timeline();
        // Gap: second overlay clip starts at 5, first ends at 2.
        t.clips.push(Clip {
            id: "clip-9".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: "v2".into(),
            start: Some(Tick::from_seconds(5.0)),
            caption: None,
            ..Default::default()
        });
        t.validate().unwrap();
        assert_eq!(
            t.track_windows("v2"),
            vec![
                (1, Tick::ZERO, Tick::from_seconds(2.0)),
                (2, Tick::from_seconds(5.0), Tick::from_seconds(6.0)),
            ]
        );
        // Touching: start exactly at the previous clip's end.
        t.clips[2].start = Some(Tick::from_seconds(2.0));
        t.validate().unwrap();
        assert_eq!(
            t.track_windows("v2")[1],
            (2, Tick::from_seconds(2.0), Tick::from_seconds(3.0))
        );
    }

    #[test]
    fn explicit_start_overlap_is_rejected() {
        let mut t = two_track_timeline();
        // Second overlay clip starts at 1, inside the first
        // clip's 0..2 window.
        t.clips.push(Clip {
            id: "clip-10".into(),
            src: "c.webp".into(),
            duration: Tick::from_seconds(1.0),
            track: "v2".into(),
            start: Some(Tick::from_seconds(1.0)),
            caption: None,
            ..Default::default()
        });
        assert!(matches!(
            t.validate(),
            Err(TimelineError::ClipOverlapsOnTrack(2, _))
        ));
    }

    #[test]
    fn transition_into_explicit_start_must_match_sequential_position() {
        // Overlay clips A 2 s + B 2 s joined by a 0.5 s
        // transition: B's sequential position is 2 - 0.5 = 1.5.
        let mut t = overlay_transition_timeline();
        t.clips[1].start = Some(Tick::from_seconds(1.5));
        t.validate().unwrap();
        // A gap breaks the join even without any overlap.
        t.clips[1].start = Some(Tick::from_seconds(2.0));
        assert!(matches!(
            t.validate(),
            Err(TimelineError::TransitionWithExplicitStart(0, 1, _, _))
        ));
        // Starting early is the same error, not an overlap.
        t.clips[1].start = Some(Tick::from_seconds(1.0));
        assert!(matches!(
            t.validate(),
            Err(TimelineError::TransitionWithExplicitStart(0, 1, _, _))
        ));
    }

    #[test]
    fn track_windows_mix_sequential_and_explicit() {
        // v2: A 2 s sequential (0..2), B 1 s at 5 (5..6),
        // C 1 s sequential (follows B: 6..7), D 1 s at 7
        // (7..8), E 1 s sequential (follows D: 8..9).
        let mut t = two_track_timeline();
        for (src, dur, start) in [
            ("c.webp", 1.0, Some(5.0)),
            ("d.webp", 1.0, None),
            ("e.webp", 1.0, Some(7.0)),
            ("f.webp", 1.0, None),
        ] {
            t.clips.push(Clip {
                id: "clip-11".into(),
                src: src.into(),
                duration: Tick::from_seconds(dur),
                track: "v2".into(),
                start: start.map(Tick::from_seconds),
                caption: None,
                ..Default::default()
            });
        }
        t.validate().unwrap();
        assert_eq!(
            t.track_windows("v2"),
            vec![
                (1, Tick::ZERO, Tick::from_seconds(2.0)),
                (2, Tick::from_seconds(5.0), Tick::from_seconds(6.0)),
                (3, Tick::from_seconds(6.0), Tick::from_seconds(7.0)),
                (4, Tick::from_seconds(7.0), Tick::from_seconds(8.0)),
                (5, Tick::from_seconds(8.0), Tick::from_seconds(9.0)),
            ]
        );
    }

    #[test]
    fn overlay_gap_does_not_change_total_duration() {
        // An overlay clip parked at 100 s leaves the output
        // length alone: total is the main track only.
        let mut t = two_track_timeline();
        t.clips[1].start = Some(Tick::from_seconds(100.0));
        t.validate().unwrap();
        assert_eq!(t.total_duration(), Tick::from_seconds(3.0));
    }

    // -- Sparse transitions (PUSH-96) -------------------------------

    #[test]
    fn sparse_transition_at_end_of_global_order() {
        // The case the dense array could not express: clips
        // [main 3 s, main 3 s, overlay 2 s, overlay 2 s]
        // with the transition on the overlay pair at boundary
        // 2 — the last boundary in global order, with no
        // filler entries for boundaries 0 and 1.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video"},
                {"id": "v2", "kind": "video"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3, "track": "v1"},
                {"src": "b.webp", "duration": 3, "track": "v1"},
                {"src": "c.webp", "duration": 2, "track": "v2"},
                {"src": "d.webp", "duration": 2, "track": "v2"}
            ],
            "transitions": [{"index": 2, "type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions.len(), 1);
        // PUSH-101: the legacy index migrated to the clip id
        // pair (clips are clip-0..clip-3 by position).
        assert_eq!(t.transitions[0].left, "clip-2");
        assert_eq!(t.transitions[0].right, "clip-3");
        assert_eq!(t.transitions[0].index, None);
        assert!(t.transition_at(0).is_none());
        assert!(t.transition_at(1).is_none());
        assert_eq!(
            t.transition_at(2).map(|tr| tr.duration),
            Some(Tick::from_seconds(0.5))
        );
        // The overlay pair overlaps by the transition: the
        // second overlay clip starts at 2 - 0.5 = 1.5.
        assert_eq!(
            t.track_windows("v2"),
            vec![
                (2, Tick::ZERO, Tick::from_seconds(2.0)),
                (3, Tick::from_seconds(1.5), Tick::from_seconds(3.5)),
            ]
        );
        // Total is the main track only: 3 + 3, no main
        // transition to deduct.
        assert_eq!(t.total_duration(), Tick::from_seconds(6.0));
        // Saving writes the id pair back, and no `index`.
        let out = serde_json::to_string(&t).unwrap();
        assert!(
            out.contains("\"left\":\"clip-2\""),
            "id pair written: {out}"
        );
        assert!(
            out.contains("\"right\":\"clip-3\""),
            "id pair written: {out}"
        );
        assert!(!out.contains("\"index\""), "no index written: {out}");
        let back = Timeline::from_json(&out).unwrap();
        assert_eq!(back.transitions[0].left, "clip-2");
        assert_eq!(back.transitions[0].right, "clip-3");
        assert_eq!(back.track_windows("v2")[1].1, Tick::from_seconds(1.5));
    }

    #[test]
    fn dense_transitions_file_loads_with_position_as_index() {
        // An old file: the transition entries carry no
        // `index`, so the array position is the boundary —
        // exactly the old dense meaning. PUSH-101: the
        // positions migrate to clip id pairs on load.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [
                {"type": "fade", "duration": 0.5},
                {"type": "wipe-left", "duration": 0.5}
            ]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions.len(), 2);
        assert_eq!(t.transitions[0].left, "clip-0");
        assert_eq!(t.transitions[0].right, "clip-1");
        assert_eq!(t.transitions[0].kind, TransitionKind::CrossFade);
        assert_eq!(t.transitions[1].left, "clip-1");
        assert_eq!(t.transitions[1].right, "clip-2");
        assert_eq!(t.transitions[1].kind, TransitionKind::WipeLeft);
        assert_eq!(t.total_duration(), Tick::from_seconds(8.0));
        // Saving migrates the file to the id-pair form: both
        // entries gain left/right, and no `index` survives.
        let out = serde_json::to_string(&t).unwrap();
        assert!(out.contains("\"left\":\"clip-0\""), "migrated: {out}");
        assert!(out.contains("\"right\":\"clip-2\""), "migrated: {out}");
        assert!(!out.contains("\"index\""), "migrated: {out}");
        let back = Timeline::from_json(&out).unwrap();
        assert_eq!(back.transitions[0].left, "clip-0");
        assert_eq!(back.transitions[1].right, "clip-2");
    }

    #[test]
    fn sparse_transition_validation_rejects_bad_boundaries() {
        // Duplicate pair: two entries joining the same clips.
        let dup = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [
                {"index": 0, "type": "cross-fade", "duration": 0.5},
                {"index": 0, "type": "fade-black", "duration": 0.5}
            ]
        }"#;
        assert!(matches!(
            Timeline::from_json(dup),
            Err(TimelineError::DuplicateTransition(_, _))
        ));
        // Out of range: boundary 2 on a 2-clip timeline has
        // no clip after it — the legacy index cannot resolve.
        let oob = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [{"index": 2, "type": "cross-fade", "duration": 0.5}]
        }"#;
        // PUSH-111: the out-of-range index is caught during
        // deserialization now, so `from_json` reports it as
        // a parse error — same message text, no typed variant.
        let err = Timeline::from_json(oob).unwrap_err();
        assert!(
            matches!(err, TimelineError::Parse(_)),
            "out-of-range index must be a parse error: {err}"
        );
        assert!(
            err.to_string().contains(
                "transition 2 joins clip 2 with clip 3, but the timeline has only 2 clips"
            ),
            "message names the boundary: {err}"
        );
        // A transition naming a clip that is not on the
        // timeline is rejected, not silently dropped.
        let unknown = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [{"left": "clip-0", "right": "clip-9", "type": "cross-fade", "duration": 0.5}]
        }"#;
        assert!(matches!(
            Timeline::from_json(unknown),
            Err(TimelineError::TransitionUnknownClip(_))
        ));
        // A transition with only one side of the pair is a
        // parse error, not a migration.
        let half = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}, {"src": "b.webp", "duration": 3}],
            "transitions": [{"left": "clip-0", "type": "cross-fade", "duration": 0.5}]
        }"#;
        assert!(Timeline::from_json(half).is_err());
    }

    #[test]
    fn non_adjacent_transition_pair_is_dormant_and_valid() {
        // PUSH-101 tombstone rule at the timeline level: a
        // transition whose pair is not adjacent (here clip-0
        // → clip-2, with clip-1 between them) is kept and
        // validates — it renders as a hard cut and revives if
        // the pair becomes adjacent again.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [{"left": "clip-0", "right": "clip-2", "type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.transitions.len(), 1);
        assert!(t.transition_at(0).is_none());
        assert!(t.transition_at(1).is_none());
        assert_eq!(t.transition_boundary(&t.transitions[0]), None);
        // No overlap deducted: 3 + 3 + 3.
        assert_eq!(t.total_duration(), Tick::from_seconds(9.0));
    }

    #[test]
    fn duplicate_clip_ids_are_renamed_on_load() {
        // PUSH-101 uniqueness rule: the first occurrence keeps
        // its id, later ones are renamed to fresh clip-{n}
        // ids — loading never rejects a file that used to load.
        // The renamed clip keeps its place; a legacy-index
        // transition migrates to the final (renamed) ids.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [{"index": 1, "type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(json).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-1");
        assert_eq!(t.clips[2].id, "clip-2");
        // The transition joined clips 1 → 2 by index, so it
        // now joins the renamed clip-1 → clip-2.
        assert_eq!(t.transitions[0].left, "clip-1");
        assert_eq!(t.transitions[0].right, "clip-2");
        assert_eq!(t.transition_boundary(&t.transitions[0]), Some(1));
    }

    #[test]
    fn ambiguous_transition_on_duplicate_clip_id_is_rejected() {
        // PUSH-110: two clips share "clip-0" and a transition
        // names it by left/right — the pair is ambiguous, so
        // the file is rejected instead of silently pointing
        // the transition at the first occurrence (PUSH-101's
        // known limitation). The error names the id to fix.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ],
            "transitions": [{"left": "clip-0", "right": "clip-2", "type": "cross-fade", "duration": 0.5}]
        }"#;
        // PUSH-111: the ambiguity is caught during
        // deserialization now, so `from_json` reports it as
        // a parse error — same message text, naming the id.
        let err = Timeline::from_json(json).unwrap_err();
        assert!(
            matches!(err, TimelineError::Parse(_)),
            "ambiguous transition must be a parse error: {err}"
        );
        assert!(
            err.to_string().contains("clip-0")
                && err.to_string().contains("appears more than once"),
            "message must name the duplicated id: {err}"
        );
        // Same duplicate id, but the transition only carries
        // an index: it resolves to the final (renamed) ids,
        // so the file still loads — the index path is never
        // ambiguous.
        let by_index = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ],
            "transitions": [{"index": 0, "type": "cross-fade", "duration": 0.5}]
        }"#;
        let t = Timeline::from_json(by_index).unwrap();
        // The second "clip-0" is renamed to a fresh id: the
        // largest numeric suffix in the file is 2 ("clip-2"),
        // so the fresh id is "clip-3", not "clip-1".
        assert_eq!(t.clips[1].id, "clip-3");
        assert_eq!(t.transitions[0].left, "clip-0");
        assert_eq!(t.transitions[0].right, "clip-3");
        // And a duplicate id with no transition naming it
        // still loads by the PUSH-101 rename rule.
        let no_transition = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ],
            "transitions": []
        }"#;
        let t = Timeline::from_json(no_transition).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-3");
    }

    // -- Direct serde deserialization normalizes ids (PUSH-111) --------

    #[test]
    fn direct_serde_parse_derives_missing_clip_ids() {
        // PUSH-111: a plain `serde_json::from_str::<Timeline>`
        // — no `from_json` involved — derives `clip-{n}` for
        // clips without an id, exactly like `from_json` did.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3}
            ]
        }"#;
        let t: Timeline = serde_json::from_str(json).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-1");
    }

    #[test]
    fn direct_serde_parse_does_not_validate() {
        // PUSH-111: `Deserialize` normalizes ids but never
        // validates — an fps of 0 (or empty clips) parses
        // fine here and is only rejected by `from_json`.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 0,
            "clips": [{"src": "a.webp", "duration": 3}]
        }"#;
        let t: Timeline = serde_json::from_str(json).unwrap();
        assert_eq!(t.fps, 0);
        assert!(matches!(
            Timeline::from_json(json),
            Err(TimelineError::BadFps(0))
        ));
        let empty = r#"{
            "title": "x", "aspect": "9:16", "fps": 30, "clips": []
        }"#;
        let t: Timeline = serde_json::from_str(empty).unwrap();
        assert!(t.clips.is_empty());
        assert!(matches!(
            Timeline::from_json(empty),
            Err(TimelineError::EmptyClips)
        ));
    }

    #[test]
    fn direct_serde_parse_renames_duplicate_ids_max_suffix_plus_one() {
        // PUSH-111: duplicate ids are renamed on any serde
        // parse, first occurrence keeps its id, and the fresh
        // id is one past the largest `clip-N` suffix in the
        // file — with `clip-2` already present the second
        // `clip-0` becomes `clip-3`, not `clip-1` (the
        // PUSH-110 lesson, same rule as `from_json`).
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ]
        }"#;
        let t: Timeline = serde_json::from_str(json).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-3");
        assert_eq!(t.clips[2].id, "clip-2");
    }

    #[test]
    fn direct_serde_parse_rejects_ambiguous_transition() {
        // PUSH-111: a transition naming a duplicated clip id
        // is rejected by the plain serde parse itself — the
        // error names the id, before any renaming could
        // mis-point it.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ],
            "transitions": [{"left": "clip-0", "right": "clip-2", "type": "cross-fade", "duration": 0.5}]
        }"#;
        let err = serde_json::from_str::<Timeline>(json).unwrap_err();
        let msg = err.to_string();
        assert!(
            msg.contains("clip-0") && msg.contains("appears more than once"),
            "message must name the duplicated id: {msg}"
        );
    }

    #[test]
    fn direct_serde_parse_resolves_legacy_index_transitions() {
        // PUSH-111: an index-only transition resolves to the
        // id pair on a plain serde parse, and the `index` is
        // cleared — no `from_json` needed.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [{"index": 1, "type": "cross-fade", "duration": 0.5}]
        }"#;
        let t: Timeline = serde_json::from_str(json).unwrap();
        assert_eq!(t.transitions[0].left, "clip-1");
        assert_eq!(t.transitions[0].right, "clip-2");
        assert_eq!(t.transitions[0].index, None);
    }

    #[test]
    fn direct_serde_parse_duplicate_ids_without_transition_loads_renamed() {
        // PUSH-111: duplicate ids with no transition naming
        // them still load on a plain serde parse, renamed by
        // the PUSH-101 rule — only a transition pointing at
        // the duplicated id is rejected.
        let json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [
                {"id": "clip-0", "src": "a.webp", "duration": 3},
                {"id": "clip-0", "src": "b.webp", "duration": 3},
                {"id": "clip-2", "src": "c.webp", "duration": 3}
            ]
        }"#;
        let t: Timeline = serde_json::from_str(json).unwrap();
        assert_eq!(t.clips[0].id, "clip-0");
        assert_eq!(t.clips[1].id, "clip-3");
        assert_eq!(t.clips[2].id, "clip-2");
    }

    #[test]
    fn clip_audio_in_point_and_title_style_roundtrip_and_backward_compat() {
        // Old JSON without the new fields loads with defaults and
        // serializes without emitting default noise.
        let legacy = r#"{
            "title": "legacy",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.mp4", "duration": 3}]
        }"#;
        let t = Timeline::from_json(legacy).unwrap();
        assert_eq!(t.clips[0].in_point, Tick::ZERO);
        assert_eq!(t.clips[0].volume, None);
        assert!(!t.clips[0].muted);
        assert_eq!(t.clips[0].effective_volume(), 1.0);
        assert_eq!(t.clips[0].title_style, None);
        let clip_json = serde_json::to_string(&t.clips[0]).unwrap();
        assert!(!clip_json.contains("in_point"), "{clip_json}");
        assert!(!clip_json.contains("volume"), "{clip_json}");
        assert!(!clip_json.contains("muted"), "{clip_json}");
        assert!(!clip_json.contains("title_style"), "{clip_json}");

        // Full new fields round-trip cleanly, including outline_width alias.
        let rich = r##"{
            "title": "ep1",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "t1", "kind": "title", "name": "花字"}
            ],
            "clips": [
                {
                    "src": "shot1.mp4",
                    "duration": 2.5,
                    "in_point": 1.25,
                    "volume": 0.25,
                    "muted": false
                },
                {
                    "src": "shot2.mp4",
                    "duration": 3.0,
                    "muted": true
                },
                {
                    "src": "",
                    "duration": 2.5,
                    "track": "t1",
                    "start": 0,
                    "caption": "萧惊鸿 · 第一集",
                    "title_style": {
                        "position": "top",
                        "font_size": 76,
                        "outline_width": 4,
                        "color": "#FFF6D6",
                        "outline_color": "#1A120B",
                        "margin_v": 220
                    }
                }
            ]
        }"##;
        let t2 = Timeline::from_json(rich).unwrap();
        assert_eq!(t2.clips[0].in_point, Tick::from_seconds(1.25));
        assert_eq!(t2.clips[0].volume, Some(0.25));
        assert!((t2.clips[0].effective_volume() - 0.25).abs() < 1e-9);
        assert!(t2.clips[1].muted);
        assert_eq!(t2.clips[1].effective_volume(), 0.0);
        let style = t2.clips[2].title_style.as_ref().unwrap();
        assert_eq!(style.position, Some(TitlePosition::Top));
        assert_eq!(style.font_size, Some(76));
        assert_eq!(style.outline, Some(4.0));
        assert_eq!(style.color.as_deref(), Some("#FFF6D6"));
        assert_eq!(style.outline_color.as_deref(), Some("#1A120B"));
        assert_eq!(style.margin_v, Some(220));
        let out = serde_json::to_string(&t2).unwrap();
        let reloaded = Timeline::from_json(&out).unwrap();
        assert_eq!(reloaded.clips[0].in_point, Tick::from_seconds(1.25));
        assert_eq!(reloaded.clips[2].title_style, t2.clips[2].title_style);
    }

    #[test]
    fn validates_clip_volume_in_point_and_title_style() {
        let base_json = r#"{
            "title": "x", "aspect": "9:16", "fps": 30,
            "clips": [{"src": "a.mp4", "duration": 3}]
        }"#;
        let base = Timeline::from_json(base_json).unwrap();

        // Negative, NaN, Inf volumes rejected; 0.0 and >1.0 (gain boost) accepted.
        for bad_vol in [-0.1, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut t = base.clone();
            t.clips[0].volume = Some(bad_vol);
            assert!(matches!(
                t.validate(),
                Err(TimelineError::BadClipVolume(0, _))
            ));
        }
        for ok_vol in [0.0, 0.25, 1.0, 1.5] {
            let mut t = base.clone();
            t.clips[0].volume = Some(ok_vol);
            assert!(t.validate().is_ok(), "volume {ok_vol} should be valid");
        }

        // Negative in_point rejected.
        let mut t = base.clone();
        t.clips[0].in_point = Tick::from_seconds(-0.5);
        assert!(matches!(
            t.validate(),
            Err(TimelineError::BadClipInPoint(0, _))
        ));

        // Invalid title styles rejected.
        let bad_styles = [
            TitleStyle {
                font_size: Some(0),
                ..Default::default()
            },
            TitleStyle {
                outline: Some(-1.0),
                ..Default::default()
            },
            TitleStyle {
                outline: Some(f64::NAN),
                ..Default::default()
            },
            TitleStyle {
                color: Some("red".into()),
                ..Default::default()
            },
            TitleStyle {
                outline_color: Some("#12345".into()),
                ..Default::default()
            },
        ];
        for style in bad_styles {
            let mut t = base.clone();
            t.clips[0].title_style = Some(style);
            assert!(matches!(
                t.validate(),
                Err(TimelineError::InvalidTitleStyle(0, _))
            ));
        }

        // TitlePosition alignment and safe margins.
        assert_eq!(TitlePosition::Top.ass_alignment(), 8);
        assert_eq!(TitlePosition::Center.ass_alignment(), 5);
        assert_eq!(TitlePosition::Bottom.ass_alignment(), 2);
        assert_eq!(TitlePosition::Top.default_margin_v(1920), 230);
        assert_eq!(TitlePosition::Center.default_margin_v(1920), 0);
        assert_eq!(TitlePosition::Bottom.default_margin_v(1920), 288);
    }
}
