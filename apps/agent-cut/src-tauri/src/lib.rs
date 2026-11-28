//! Tauri 2 shell for agent-cut.
//!
//! Only three commands, all pure validation / planning:
//! - `get_timeline`: parse a timeline JSON string and return it normalised.
//! - `validate_timeline`: check a timeline and return errors, if any.
//! - `plan_render`: return the ffmpeg argv that *would* render it.
//!
//! Nothing here executes ffmpeg, touches the network, uploads,
//! or publishes. Rendering only happens after the user approves
//! the shot list, in a separate explicit step.

use agent_cut_core::render::plan_ffmpeg;
use agent_cut_core::timeline::{Timeline, TimelineError};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ValidationResult {
    pub ok: bool,
    pub errors: Vec<String>,
    pub total_duration_secs: Option<f64>,
    pub shot_list: Vec<String>,
}

fn validation_of(t: &Timeline) -> ValidationResult {
    match t.validate() {
        Ok(()) => ValidationResult {
            ok: true,
            errors: vec![],
            total_duration_secs: Some(t.total_duration()),
            shot_list: t.shot_list(),
        },
        Err(e) => ValidationResult {
            ok: false,
            errors: vec![e.to_string()],
            total_duration_secs: None,
            shot_list: vec![],
        },
    }
}

#[tauri::command]
fn get_timeline(json: String) -> Result<Timeline, String> {
    Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())
}

#[tauri::command]
fn validate_timeline(json: String) -> ValidationResult {
    match Timeline::from_json(&json) {
        Ok(t) => validation_of(&t),
        Err(e) => ValidationResult {
            ok: false,
            errors: vec![e.to_string()],
            total_duration_secs: None,
            shot_list: vec![],
        },
    }
}

#[tauri::command]
fn plan_render(json: String, output: String) -> Result<Vec<String>, String> {
    let timeline = Timeline::from_json(&json).map_err(|e: TimelineError| e.to_string())?;
    plan_ffmpeg(&timeline, &output).map_err(|e: TimelineError| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_timeline,
            validate_timeline,
            plan_render
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
