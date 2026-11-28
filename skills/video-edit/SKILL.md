# Video Edit

## Plan before rendering

- Write the edit as a `timeline.json` first and show the user the shot list before rendering anything.
- Keep every source file untouched and treat the timeline as the only edit decision, so any version can be rebuilt or rolled back.
- Ask the user to approve the shot list, the music choice and the export size before the first render, and stop or change course whenever they say so.
- Never publish, upload or share a render. Export locally only, and let the user decide what happens to it next.

## Timeline format

- Use one JSON object with `title`, `aspect` (`9:16` or `16:9`), `fps`, a `clips` list and an optional `bgm` object.
- Give each clip a `src` path, a `duration` in seconds and an optional `caption`.
- Give each transition a `type` (`fade` or `dissolve`) and a `duration` in seconds, and keep it shorter than the clips it joins.
- Put music in `bgm` with a `src` path and a `volume` from 0 to 1, or leave `bgm` null when there is no music yet.
- Subtitles are `subtitles` with `start`, `end` and `text`.
- This matches the Python prototype `timeline-csjn-test.json` and the Rust `crates/agent-cut-core/src/timeline.rs` byte-for-byte on field names.
- Prefer music the user uploaded, and use only royalty-free or user-owned tracks. Never copy music from CapCut or any other app library.

## Render with FFmpeg

- In this repo, rendering is planned by Rust, not by running ffmpeg here: `crates/agent-cut-core/src/render.rs` builds the ffmpeg argv as data (`plan_ffmpeg`), and the Tauri command `plan_render` returns it.
- Scale and crop each clip to the target frame, 1080x1920 for 9:16 and 1920x1080 for 16:9, at 30 fps in yuv420p.
- Join clips with `xfade`, fade the whole piece in and out, and burn captions in with the Noto Sans CJK font.
- Mix background music under any voice track with `afade` and `volume`, and keep the music quieter than speech.
- Save the cover frame separately with `ffmpeg -ss <time> -i <output.mp4> -frames:v 1 cover.jpg` when the user wants one.

## Check the result

- Run `ffprobe` on every output and confirm the duration, resolution and frame rate match the timeline before showing it to the user.
- Watch or spot-check the first and last seconds and one transition, and report the exact output path, duration and size.
- Keep the timeline, the render log and the output in the same project folder, so the user can re-render or hand the edit to another tool.

## What this skill does not do

- Do not reverse engineer, decompile or copy CapCut, its cloud models, its template library or its licensed music.
- Do not import a CapCut draft as a dependency. If the user later wants a CapCut draft export, treat it as a separate, optional export step, not as the core edit.
- Do not add effects, templates or AI features that are not in the approved V1 list: import, trim, split, splice, speed, fade and dissolve transitions, basic filters, titles, subtitles, music mix and cover frame.

## Available connectors

- None. This skill uses local files and FFmpeg only. In this repo the Rust core plans the ffmpeg command; the Tauri shell only validates and plans.
