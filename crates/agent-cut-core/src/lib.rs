//! agent-cut-core: pure timeline / render-planning / media-index logic.
//!
//! `render` only builds the ffmpeg command line as data.
//! `render_exec` runs that plan as a local subprocess, but only
//! when the caller passes `confirm = true` after the user
//! approves; by default nothing executes. No network, no
//! publishing, ever.

pub mod command;
pub mod media;
pub mod render;
pub mod render_exec;
pub mod tick;
pub mod timeline;

pub use command::{apply, Command, CommandError, Commit, History};
pub use tick::{Tick, TICKS_PER_SECOND};
pub use timeline::{
    Bgm, Clip, Subtitle, Timeline, TitlePosition, TitleStyle, Track, TrackKind, Transition,
};
