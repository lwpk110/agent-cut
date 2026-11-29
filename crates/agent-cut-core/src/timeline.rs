use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::tick::{tick_seconds, Tick};

/// Project file format version, written as `"agent-cut-project": 1`
/// at the top of timeline.json. Old files without the field are
/// treated as version 1; any other version is rejected outright
/// (see `Timeline::from_json`).
pub const PROJECT_FORMAT_VERSION: u32 = 1;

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
/// Unknown fields are NOT dropped: unknown top-level fields land in
/// `extra` and unknown clip fields in `Clip::extra`, and both are
/// written back on serialize, so a newer app's fields survive a
/// save by this build (forward compatibility, Concat's Residual
/// idea, original implementation).
///
/// 字幕策略：字幕起止必须在总时长内，越界直接报错，由调用方修数据，不静默钳制。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Timeline {
    #[serde(rename = "agent-cut-project", default = "default_project_version")]
    pub project_version: u32,
    pub title: String,
    #[serde(default = "default_aspect")]
    pub aspect: Aspect,
    #[serde(default = "default_fps")]
    pub fps: u32,
    pub clips: Vec<Clip>,
    #[serde(default)]
    pub transitions: Vec<Transition>,
    #[serde(default)]
    pub bgm: Option<Bgm>,
    #[serde(default)]
    pub subtitles: Vec<Subtitle>,
    /// Unknown top-level fields, kept verbatim and written back on save.
    #[serde(flatten, default)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

fn default_project_version() -> u32 {
    PROJECT_FORMAT_VERSION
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Clip {
    pub src: String,
    /// Duration as integer [`Tick`]s. On the wire (timeline.json)
    /// this is still decimal seconds, so old files load unchanged.
    /// Must be > 0.
    #[serde(with = "tick_seconds")]
    pub duration: Tick,
    #[serde(default)]
    pub caption: Option<String>,
    /// Unknown clip fields, kept verbatim and written back on save.
    #[serde(flatten, default)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Transition {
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

fn default_transition_kind() -> TransitionKind {
    TransitionKind::CrossFade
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
    #[error("clip {0} has empty src")]
    EmptyClipSrc(usize),
    #[error("transition {0} duration {1} must be > 0 and shorter than neighbouring clips")]
    BadTransition(usize, Tick),
    #[error("bgm volume {0} must be between 0 and 1")]
    BadBgmVolume(f64),
    #[error("subtitle {0} must have start < end (got {1}..{2})")]
    BadSubtitle(usize, Tick, Tick),
    #[error("fps must be > 0, got {0}")]
    BadFps(u32),
    #[error("unsupported agent-cut project version {0} (this build supports version 1)")]
    UnsupportedProjectVersion(u32),
    #[error("failed to parse timeline JSON: {0}")]
    Parse(#[from] serde_json::Error),
}

impl Timeline {
    pub fn from_json(text: &str) -> Result<Self, TimelineError> {
        let t: Timeline = serde_json::from_str(text)?;
        if t.project_version != PROJECT_FORMAT_VERSION {
            return Err(TimelineError::UnsupportedProjectVersion(t.project_version));
        }
        t.validate()?;
        Ok(t)
    }

    pub fn validate(&self) -> Result<(), TimelineError> {
        if self.fps == 0 {
            return Err(TimelineError::BadFps(self.fps));
        }
        if self.clips.is_empty() {
            return Err(TimelineError::EmptyClips);
        }
        for (i, c) in self.clips.iter().enumerate() {
            if c.src.trim().is_empty() {
                return Err(TimelineError::EmptyClipSrc(i));
            }
            if !c.duration.is_positive() {
                return Err(TimelineError::BadClipDuration(i, c.duration));
            }
        }
        for (i, t) in self.transitions.iter().enumerate() {
            if !t.duration.is_positive() {
                return Err(TimelineError::BadTransition(i, t.duration));
            }
            // A transition joins clip i and clip i+1; it must be
            // shorter than both, matching the prototype rule.
            if i + 1 < self.clips.len() {
                let limit = self.clips[i].duration.min(self.clips[i + 1].duration);
                if t.duration >= limit {
                    return Err(TimelineError::BadTransition(i, t.duration));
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
            if s.start >= s.end || s.start < Tick::ZERO || s.end > self.total_duration() {
                return Err(TimelineError::BadSubtitle(i, s.start, s.end));
            }
        }
        Ok(())
    }

    /// Real output length, as exact integer ticks.
    ///
    /// xfade overlaps clips, so total = sum(clips) - sum(transitions),
    /// exactly like the Python prototype.
    pub fn total_duration(&self) -> Tick {
        let sum: Tick = self.clips.iter().map(|c| c.duration).sum();
        let overlap: Tick = self
            .transitions
            .iter()
            .take(self.clips.len().saturating_sub(1))
            .map(|t| t.duration.min(Tick::SECOND))
            .sum();
        sum.saturating_sub(overlap).max(Tick::ZERO)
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
        // 3 + 3 - 0.5 = 5.5, matching the Python total formula.
        assert_eq!(t.total_duration(), Tick::from_seconds(5.5));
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
            title: "x".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            clips: vec![],
            transitions: vec![],
            bgm: None,
            subtitles: vec![],
            extra: Default::default(),
        };
        assert!(t.validate().is_err());
    }

    fn base_timeline() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            title: "x".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            clips: vec![
                Clip {
                    src: "a.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    caption: None,
                    extra: Default::default(),
                },
                Clip {
                    src: "b.webp".into(),
                    duration: Tick::from_seconds(3.0),
                    caption: None,
                    extra: Default::default(),
                },
            ],
            transitions: vec![Transition {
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
            Err(TimelineError::BadTransition(0, _))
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
                    "clips": [{{"src": "a.webp", "duration": 3}}],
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
            "clips": [{"src": "a.webp", "duration": 3}],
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
            "clips": [{"src": "a.webp", "duration": 3}],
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
}
