//! agent-cut-core: pure timeline / render-planning / media-index logic.
//!
//! No network, no publishing, no execution of ffmpeg here.
//! `render` only builds the ffmpeg command line as data.
//! The caller decides whether to run it, after the user approves.

pub mod media;
pub mod render;
pub mod timeline;

pub use timeline::{Bgm, Clip, Subtitle, Timeline, Transition};
