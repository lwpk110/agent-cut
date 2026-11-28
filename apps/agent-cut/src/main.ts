// agent-cut frontend entry (placeholder UI).
// The frontend only calls Tauri commands. It never runs ffmpeg,
// never touches the network for editing, and never publishes.
// All edit decisions live in timeline.json; the user approves
// the shot list before any render is planned.
//
// Commands exposed by src-tauri/src/lib.rs:
// - get_timeline(json: string): parse + normalise a timeline
// - validate_timeline(json: string): { ok, errors, total_duration_secs, shot_list }
// - plan_render(json: string, output: string): ffmpeg argv (planning only)

import { invoke } from "@tauri-apps/api/core";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  total_duration_secs: number | null;
  shot_list: string[];
}

export async function getTimeline(json: string): Promise<unknown> {
  return invoke("get_timeline", { json });
}

export async function validateTimeline(json: string): Promise<ValidationResult> {
  return invoke("validate_timeline", { json });
}

export async function planRender(json: string, output: string): Promise<string[]> {
  return invoke("plan_render", { json, output });
}

// Minimal placeholder UI hook: show that the bridge works.
// The real editor UI (timeline view, shot list, music picker)
// is built on top of these three calls only.
document.addEventListener("DOMContentLoaded", () => {
  const root = document.getElementById("root");
  if (root) {
    root.textContent = "agent-cut — timeline is the single source of truth. Approve the shot list before rendering.";
  }
});
