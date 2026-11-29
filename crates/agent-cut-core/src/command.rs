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
//! to commands without changing behaviour: remove / move /
//! duplicate / split leave `transitions` untouched (a
//! transition that no longer fits is caught by the final
//! `validate`, and the caller fixes it — nothing is silently
//! rewritten); split cuts at the exact midpoint with the same
//! src and caption; scale multiplies clip durations and
//! subtitle bounds by the same factor, rounded to 0.1 s.
//! Bounds and value errors are reported, never clamped.
//!
//! Original implementation: only the pattern is borrowed from
//! Concat's concat-doc command model, no Concat code is used.

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::timeline::{Bgm, Clip, Timeline, TransitionKind};

/// Round to 0.1 s, the display and batch-edit precision used
/// by the frontend (avoids float tails like 0.8000000119).
fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// One timeline edit, as data.
///
/// Serialized with a `"op"` tag so the same JSON the MCP
/// `edit_apply` tool already accepts parses here directly:
/// `{"op": "add_clip", "src": "a.webp", "duration": 3}`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Command {
    /// Append a clip at the end of the timeline.
    AddClip {
        src: String,
        duration: f64,
        #[serde(default)]
        caption: Option<String>,
    },
    /// Remove the clip at `index`.
    RemoveClip { index: usize },
    /// Move the clip at `index` to final position `to`.
    MoveClip { index: usize, to: usize },
    /// Copy the clip at `index` right after itself.
    DuplicateClip { index: usize },
    /// Split the clip at `index` into two exact halves.
    SplitClip { index: usize },
    /// Set one clip's duration.
    SetClipDuration { index: usize, duration: f64 },
    /// Set every clip to the same duration.
    SetAllClipDurations { duration: f64 },
    /// Set one transition's duration.
    SetTransitionDuration { index: usize, duration: f64 },
    /// Set one transition's kind (`cross-fade`, `fade-black`,
    /// `fade-white`, `wipe-left`, `wipe-right`, `dissolve`;
    /// the legacy `fade` still parses as cross-fade).
    SetTransitionType {
        index: usize,
        #[serde(rename = "type")]
        kind: TransitionKind,
    },
    /// Multiply every clip duration and subtitle bound by
    /// `factor`, rounded to 0.1 s.
    ScaleClips { factor: f64 },
    /// Shift every subtitle by `seconds` (positive = later).
    ShiftSubtitles { seconds: f64 },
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
            Command::DuplicateClip { .. } => "duplicate_clip",
            Command::SplitClip { .. } => "split_clip",
            Command::SetClipDuration { .. } => "set_clip_duration",
            Command::SetAllClipDurations { .. } => "set_all_clip_durations",
            Command::SetTransitionDuration { .. } => "set_transition_duration",
            Command::SetTransitionType { .. } => "set_transition_type",
            Command::ScaleClips { .. } => "scale_clips",
            Command::ShiftSubtitles { .. } => "shift_subtitles",
            Command::SetBgm { .. } => "set_bgm",
            Command::ClearBgm => "clear_bgm",
            Command::Batch { .. } => "batch",
        }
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
        } => {
            if src.trim().is_empty() {
                return Err(reject("add_clip: src 不能为空"));
            }
            if !duration.is_finite() || *duration <= 0.0 {
                return Err(reject(format!(
                    "add_clip: duration 必须大于 0，得到 {duration}"
                )));
            }
            timeline.clips.push(Clip {
                src: src.clone(),
                duration: *duration,
                caption: caption.clone(),
                extra: Default::default(),
            });
            Ok(format!("添加片段 {src}（{duration:.1}s）"))
        }
        Command::RemoveClip { index } => {
            let _ = clip_at(timeline, *index, "remove_clip")?;
            let removed = timeline.clips.remove(*index);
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
            let clip = timeline.clips.remove(*index);
            timeline.clips.insert(*to, clip);
            Ok(format!("移动片段 {} → {}", index + 1, to + 1))
        }
        Command::DuplicateClip { index } => {
            let clip = clip_at(timeline, *index, "duplicate_clip")?.clone();
            timeline.clips.insert(index + 1, clip);
            Ok(format!("复制第 {} 个片段", index + 1))
        }
        Command::SplitClip { index } => {
            let _ = clip_at(timeline, *index, "split_clip")?;
            let half = timeline.clips[*index].duration / 2.0;
            timeline.clips[*index].duration = half;
            let mut second = timeline.clips[*index].clone();
            second.duration = half;
            timeline.clips.insert(index + 1, second);
            Ok(format!("拆分第 {} 个片段为两段", index + 1))
        }
        Command::SetClipDuration { index, duration } => {
            let _ = clip_at(timeline, *index, "set_clip_duration")?;
            timeline.clips[*index].duration = *duration;
            Ok(format!("第 {} 个片段时长设为 {duration:.1}s", index + 1))
        }
        Command::SetAllClipDurations { duration } => {
            if !duration.is_finite() || *duration <= 0.0 {
                return Err(reject(format!(
                    "set_all_clip_durations: duration 必须大于 0，得到 {duration}"
                )));
            }
            for clip in timeline.clips.iter_mut() {
                clip.duration = *duration;
            }
            Ok(format!("全部片段时长设为 {duration:.1}s"))
        }
        Command::SetTransitionDuration { index, duration } => {
            if *index >= timeline.transitions.len() {
                return Err(reject(format!(
                    "set_transition_duration: index {index} 超出转场数 {}",
                    timeline.transitions.len()
                )));
            }
            timeline.transitions[*index].duration = *duration;
            Ok(format!("第 {} 个转场时长设为 {duration:.1}s", index + 1))
        }
        Command::SetTransitionType { index, kind } => {
            if *index >= timeline.transitions.len() {
                return Err(reject(format!(
                    "set_transition_type: index {index} 超出转场数 {}",
                    timeline.transitions.len()
                )));
            }
            timeline.transitions[*index].kind = *kind;
            Ok(format!("第 {} 个转场类型设为 {:?}", index + 1, kind))
        }
        Command::ScaleClips { factor } => {
            if !factor.is_finite() || *factor <= 0.0 {
                return Err(reject(format!(
                    "scale_clips: factor 必须大于 0，得到 {factor}"
                )));
            }
            let scaled: Vec<f64> = timeline
                .clips
                .iter()
                .map(|c| round1(c.duration * factor))
                .collect();
            if scaled.iter().any(|d| *d <= 0.0) {
                return Err(reject(
                    "scale_clips: 缩放后有片段时长会变成 0 秒，请用更大的倍数",
                ));
            }
            for (clip, duration) in timeline.clips.iter_mut().zip(scaled) {
                clip.duration = duration;
            }
            for sub in timeline.subtitles.iter_mut() {
                sub.start = round1(sub.start * factor);
                sub.end = round1(sub.end * factor);
            }
            Ok(format!("全部片段按 ×{factor} 缩放"))
        }
        Command::ShiftSubtitles { seconds } => {
            if !seconds.is_finite() || *seconds == 0.0 {
                return Err(reject("shift_subtitles: seconds 必须是非零有限数"));
            }
            if timeline.subtitles.is_empty() {
                return Err(reject("shift_subtitles: 暂无字幕可平移"));
            }
            for sub in timeline.subtitles.iter_mut() {
                sub.start = round1(sub.start + seconds);
                sub.end = round1(sub.end + seconds);
            }
            Ok(format!("全部字幕平移 {seconds:+.1}s"))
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
    next.validate().map_err(|e| reject(e.to_string()))?;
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
/// One real change = one undo step (P0-2 semantics). No-op
/// commands never enter the stack, and undo/redo never
/// produce invalid timelines because every step went through
/// [`apply`].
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
        let mut next = self.current.clone();
        let commit = apply(&mut next, command)?;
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
    use crate::timeline::{Aspect, Subtitle, Transition, PROJECT_FORMAT_VERSION};

    fn base_timeline() -> Timeline {
        Timeline {
            project_version: PROJECT_FORMAT_VERSION,
            title: "x".into(),
            aspect: Aspect::Portrait,
            fps: 30,
            clips: vec![
                Clip {
                    src: "a.webp".into(),
                    duration: 3.0,
                    caption: Some("青溪雪夜".into()),
                    extra: Default::default(),
                },
                Clip {
                    src: "b.webp".into(),
                    duration: 3.0,
                    caption: None,
                    extra: Default::default(),
                },
            ],
            transitions: vec![Transition {
                kind: TransitionKind::CrossFade,
                duration: 0.5,
            }],
            bgm: None,
            subtitles: vec![Subtitle {
                start: 0.0,
                end: 3.0,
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
                duration: 2.0,
                caption: None,
            },
        )
        .unwrap()
        .expect("a real change commits");
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[2].src, "c.webp");
        assert!(commit.description.contains("c.webp"));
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
                duration: 0.0
            }
        )
        .is_err());
        // Duration that would break the transition rule.
        assert!(apply(
            &mut t,
            Command::SetClipDuration {
                index: 0,
                duration: 0.5
            }
        )
        .is_err());
        // Empty src.
        assert!(apply(
            &mut t,
            Command::AddClip {
                src: "  ".into(),
                duration: 1.0,
                caption: None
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
                        duration: 2.0,
                        caption: None,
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
                        duration: 4.0,
                    },
                ],
            },
        )
        .unwrap()
        .expect("batch commits");
        assert_eq!(t.clips.len(), 3);
        assert!((t.clips[2].duration - 4.0).abs() < 1e-9);
        assert!(commit.description.contains("复制"));
    }

    #[test]
    fn scale_scales_subtitles_and_rounds() {
        let mut t = base_timeline();
        // 3s clips, subtitle 0..3, total 5.5.
        apply(&mut t, Command::ScaleClips { factor: 0.5 }).unwrap();
        assert!((t.clips[0].duration - 1.5).abs() < 1e-9);
        assert!((t.subtitles[0].end - 1.5).abs() < 1e-9);
        // The old float-noise case: 1.5s displayed as 0.8s is gone.
        assert!((t.total_duration() - 2.5).abs() < 1e-9);
    }

    #[test]
    fn split_halves_clip_and_keeps_caption() {
        let mut t = base_timeline();
        apply(&mut t, Command::SplitClip { index: 0 }).unwrap();
        assert_eq!(t.clips.len(), 3);
        assert!((t.clips[0].duration - 1.5).abs() < 1e-9);
        assert!((t.clips[1].duration - 1.5).abs() < 1e-9);
        assert_eq!(t.clips[1].caption.as_deref(), Some("青溪雪夜"));
        assert!((t.total_duration() - 5.5).abs() < 1e-9);
    }

    #[test]
    fn history_undo_redo_round_trip() {
        let mut h = History::new(base_timeline());
        assert!(!h.can_undo());
        h.apply(Command::AddClip {
            src: "c.webp".into(),
            duration: 2.0,
            caption: None,
        })
        .unwrap();
        h.apply(Command::SetClipDuration {
            index: 0,
            duration: 4.0,
        })
        .unwrap();
        assert_eq!(h.current().clips.len(), 3);
        assert!(h.can_undo());
        assert!(!h.can_redo());

        assert!(h.undo());
        assert_eq!(h.current().clips.len(), 3);
        assert!((h.current().clips[0].duration - 3.0).abs() < 1e-9);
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
                    duration: 0.5 + (next_rand() % 10) as f64 * 0.5,
                    caption: None,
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
                    duration: 0.5 + (next_rand() % 8) as f64,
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
                    duration: 0.5,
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
}
