//! agent-cut-mcp: MCP server for agent-cut (rmcp, stdio transport).
//!
//! This crate defines the eight local tools agent-cut exposes to an
//! MCP client, with their JSON Schemas, and implements them by
//! calling into `agent-cut-core`:
//! - `validate_timeline` -> `Timeline::from_json` + `validate`
//! - `plan_render` -> `render::plan_ffmpeg` (planning only)
//! - `render` -> `render_exec::render` (executes, confirm-gated)
//! - `search_media` -> `MediaLibrary::search` (local only)
//! - `add_media_root` -> `MediaLibrary::add_root_and_index`
//!   (indexes one user-chosen folder, local only)
//! - `add_media_file` -> `MediaLibrary::add_file`
//!   (indexes one user-chosen file, local only)
//! - `edit_apply` -> batch timeline edits on a clone
//!   (atomic: any failure leaves the timeline unchanged)
//! - `timeline_read` -> compact timeline summary, no full JSON
//!
//! The wire protocol lives in [`server::AgentCutServer`]:
//! an rmcp `ServerHandler` served over stdio by the binary in
//! `src/main.rs`.
//!
//! User control still applies: `validate_timeline`,
//! `plan_render` and `search_media` only validate, plan, or
//! search locally. `render` runs ffmpeg, but only when the
//! caller passes `confirm = true` after the user has seen the
//! plan (shot list, ffmpeg argv, output path) and said yes
//! explicitly.
//!
//! 独立的 --automation 模式只提供平台任务，启用 --bailian 后才会发起云端配音请求。

mod automation;

pub mod server;

use agent_cut_core::media::{MediaKind, MediaLibrary};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// One MCP tool definition: name, description, JSON Schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tool {
    pub name: &'static str,
    pub description: &'static str,
    #[serde(rename = "inputSchema")]
    pub input_schema: Value,
}

fn object_schema(properties: Value, required: &[&str]) -> Value {
    json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false,
    })
}

/// The eight tools agent-cut exposes. Order is stable:
/// validate, plan, render (confirm-gated), search, add root,
/// add file, edit batch, read summary.
pub fn list_tools() -> Vec<Tool> {
    vec![
        Tool {
            name: "validate_timeline",
            description: "校验时间线 JSON 是否合法。返回是否通过、总时长与分镜列表；只做校验，不渲染、不联网。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON。字段：title、aspect（\"9:16\" 或 \"16:9\"）、fps、tracks?[{id, kind(\"video\"|\"audio\"|\"title\"), name?, visible?, muted?}]、clips[{src, duration, track?, start?, in_point?, volume?, muted?, caption?, title_style?{position?(\"top\"|\"center\"|\"bottom\"), font_size?, outline?, color?, outline_color?, margin_v?}, id?}]、transitions[{left, right, type, duration}]（left / right 是两片段的稳定 id；旧文件用 index 时按 index 找左右两片读、缺 index 时按数组位置读；type 可选 cross-fade、fade-black、fade-white、wipe-left、wipe-right、dissolve；旧文件里的 fade 等同 cross-fade）、bgm?{src, volume?}、subtitles[{start, end, text}]、gap_color?、title_card_color?、subtitle_bg_color?、subtitle_bg_opacity?。"
                    }
                }),
                &["timeline_json"],
            ),
        },
        Tool {
            name: "plan_render",
            description: "为时间线规划渲染：返回执行渲染所需的 ffmpeg 命令行参数。只做规划，不执行 ffmpeg、不写文件。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON，格式与 validate_timeline 相同。"
                    },
                    "output": {
                        "type": "string",
                        "description": "本地输出路径，例如 \"out.mp4\"。规划本身不写任何文件。"
                    }
                }),
                &["timeline_json", "output"],
            ),
        },
        Tool {
            name: "render",
            description: "执行渲染：按 plan_render 规划的 ffmpeg 参数跑本地 ffmpeg，跑完用 ffprobe 校验并返回结果。必须先调 plan_render 把分镜、参数与输出路径展示给用户并得到明确确认，再调本工具且 confirm=true；confirm=false 或缺失时不执行任何操作。只跑本地 ffmpeg/ffprobe，不联网、不上传、不发布。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON，格式与 validate_timeline 相同。"
                    },
                    "output": {
                        "type": "string",
                        "description": "本地输出路径，例如 \"out.mp4\"。"
                    },
                    "confirm": {
                        "type": "boolean",
                        "description": "必须为 true 才执行。调用方须先展示 plan_render 的结果并得到用户明确确认。"
                    }
                }),
                &["timeline_json", "output", "confirm"],
            ),
        },
        Tool {
            name: "search_media",
            description: "在本地媒体索引中按文件名子串搜索，可按类型过滤。只查本地，不联网、不上传；空索引返回空列表。索引只含用户用 add_media_root 明确添加过的文件夹。",
            input_schema: object_schema(
                json!({
                    "query": {
                        "type": "string",
                        "description": "文件名子串，不区分大小写。空字符串返回全部已索引条目。"
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["video", "image", "audio"],
                        "description": "可选，按媒体类型过滤。"
                    }
                }),
                &["query"],
            ),
        },
        Tool {
            name: "add_media_root",
            description: "把一个本地文件夹加入媒体索引：递归扫描其中的视频 / 图片 / 音频文件（按扩展名识别），重复添加不重复索引。只扫用户明确给出的文件夹，不扫描其他目录，不联网、不上传。",
            input_schema: object_schema(
                json!({
                    "path": {
                        "type": "string",
                        "description": "本地文件夹路径，必须存在且为目录。"
                    }
                }),
                &["path"],
            ),
        },
        Tool {
            name: "add_media_file",
            description: "把单个本地文件加入媒体索引：按扩展名识别为视频 / 图片 / 音频，重复添加返回已索引条目不重复。非媒体文件会报错而不是静默跳过。只索引用户明确给出的文件，不联网、不上传。",
            input_schema: object_schema(
                json!({
                    "path": {
                        "type": "string",
                        "description": "本地文件路径，必须存在且为文件。"
                    }
                }),
                &["path"],
            ),
        },
        Tool {
            name: "edit_apply",
            description: "批量编辑时间线：一次传入多个操作，按顺序执行，一批算一步。操作名（op 字段）：\
片段：add_clip{src?, duration, caption?, track?, start?, in_point?, volume?, muted?, title_style?}（默认落主轨；title 轨配合非空 caption 可省略或置空 src）、remove_clip{index}、move_clip{index, to}、move_clip_to_track{index, track}（把片段移到指定轨道 id；换轨不丢弃转场，相邻转场休眠、移回同轨恢复）、place_clip{index, track, start}（落点到指定轨道时间点；首选轨道放不下时自动换同种空轨道，否则新建一轨；主轨也可落点，空隙渲染为空白段；带转场片段须先移除转场）、duplicate_clip{index}、split_clip_at{index, offset}（片段内偏移秒数）、trim_clip_start{index, offset}（左沿移动秒数，负数向前恢复，保持结束时间）、split_clip{index}（中点切两段；音视频后半段自动顺延 in_point）、set_clip_duration{index, duration}、set_clip_caption{index, caption}（null 清除）、set_clip_volume{index, volume}（非负有限数，0 静音，null 恢复 1.0）、set_clip_muted{index, muted}、set_clip_in_point{index, in_point}（非负入点秒数，裁切素材起始偏移）、set_clip_title_style{index, position?, font_size?, outline?, color?, outline_color?, margin_v?, clear?}（花字样式：position 为 top/center/bottom，font_size>0，outline/outline_width>=0，color/outline_color 为 #RRGGBB，clear=true 重置默认）、set_all_clip_durations{duration}（全部片段设为同一时长）、scale_clips{factor}（片段与字幕同倍数缩放）；\
轨道：add_track{kind, name?}（kind 为 video / audio / title，id 按 v/a/t + 最小未用序号自动编）、rename_track{track, name}（空名拒绝）、delete_track{track}（主轨与有片段的轨道不可删）、set_track_muted{track, muted}（轨道静音开关）；\
转场：add_transition{index, duration, type?}（在同轨相邻边界新建转场，时长须短于两片段，type 缺省 cross-fade）、remove_transition{index}、set_transition_duration{index, duration}、set_transition_type{index, type}（cross-fade、fade-black、fade-white、wipe-left、wipe-right、dissolve；fade 等同 cross-fade）、set_transition_duration_by_ids{left, right, duration}、set_transition_type_by_ids{left, right, type}、remove_transition_by_ids{left, right}（按片段 id 对编辑或删除休眠转场）；\
字幕：add_subtitle{start, end, text?}、remove_subtitle{index}、set_subtitle{index, start?, end?, text?}（局部更新字幕字段）、shift_subtitles{seconds}；\
全局与外观：set_title{title}、set_aspect{aspect}（\"9:16\" 或 \"16:9\"）、set_fps{fps}（>0）、set_gap_color{color}（#RRGGBB 或 null 恢复黑色）、set_title_card_color{color}（#RRGGBB 或 null 清除）、set_subtitle_bg_color{color}（#RRGGBB 或 null 清除）、set_subtitle_bg_opacity{opacity}（0-100 或 null 恢复完全不透明）；\
BGM：set_bgm{src, volume?}（渲染自动循环并截断至总时长）、set_bgm_volume{volume}（0-1，无 BGM 时拒绝）、clear_bgm{}；\
组合：batch{commands}（嵌套子操作数组，展平为同一原子批处理）。\
序号均为 0 起。任一操作失败或最终校验不通过时整批不做、原时间线不变；不静默截断或修正。返回新的时间线 JSON 与紧凑摘要。只改内存里的时间线，不写文件、不渲染、不联网。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON，格式与 validate_timeline 相同。"
                    },
                    "operations": {
                        "type": "array",
                        "description": "操作数组，每个元素是含 op 字段的对象，见工具描述。空数组不做任何事，返回原时间线。",
                        "items": {
                            "type": "object",
                            "properties": {
                                "op": { "type": "string" }
                            },
                            "required": ["op"],
                            "additionalProperties": true
                        }
                    }
                }),
                &["timeline_json", "operations"],
            ),
        },
        Tool {
            name: "timeline_read",
            description: "读时间线的紧凑摘要：标题、比例、帧率、片段数、总时长、每片段 src / 时长 / 起止 / caption、转场数与类型、字幕数、BGM。不返回完整 JSON，省 context。只读，不改时间线、不写文件。",
            input_schema: object_schema(
                json!({
                    "timeline_json": {
                        "type": "string",
                        "description": "时间线 JSON，格式与 validate_timeline 相同。"
                    }
                }),
                &["timeline_json"],
            ),
        },
    ]
}

pub fn tool_names() -> Vec<&'static str> {
    list_tools().iter().map(|t| t.name).collect()
}

pub fn tool_schema(name: &str) -> Option<Value> {
    list_tools()
        .into_iter()
        .find(|t| t.name == name)
        .map(|t| t.input_schema)
}

/// Validate a timeline JSON string using `agent-cut-core`.
///
/// This is the handler the MCP `validate_timeline` tool calls.
/// It only validates; it does not render, execute, or upload
/// anything. On failure it returns the core error as `Err`.
pub fn validate_timeline_json(text: &str) -> Result<Value, String> {
    use agent_cut_core::timeline::Timeline;
    let t = Timeline::from_json(text).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "total_duration_secs": t.total_duration().to_seconds(),
        "shot_list": t.shot_list(),
    }))
}

/// Validate a timeline and always report the outcome as JSON:
///
/// - valid: `{"ok": true, "total_duration_secs": …, "shot_list": […]}`
/// - invalid: `{"ok": false, "errors": ["…"]}`
///
/// The MCP tool returns this as structured content, marking the
/// tool result as an error when `ok` is false.
pub fn validate_timeline_report(text: &str) -> Value {
    match validate_timeline_json(text) {
        Ok(report) => report,
        Err(error) => json!({ "ok": false, "errors": [error] }),
    }
}

/// Plan a render using `agent-cut-core`.
///
/// Returns `{"ok": true, "argv": […], "output": …}` where `argv`
/// is the exact ffmpeg command line that would render the
/// timeline. Planning only: ffmpeg is never executed and no
/// file is written.
pub fn plan_render_json(timeline_json: &str, output: &str) -> Result<Value, String> {
    use agent_cut_core::{render::plan_ffmpeg, timeline::Timeline};
    let timeline = Timeline::from_json(timeline_json).map_err(|e| e.to_string())?;
    let argv = plan_ffmpeg(&timeline, output).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "argv": argv,
        "output": output,
    }))
}

/// Execute a render with `agent-cut-core`.
///
/// The confirm gate is checked first, before the timeline is
/// even parsed: `confirm = false` returns `Err` and performs
/// no side effect at all (no ffmpeg, no output file, no ASS
/// file). With `confirm = true`, core validates the timeline,
/// runs the planned ffmpeg command as a local subprocess, and
/// verifies the output with ffprobe, returning the structured
/// [`RenderResult`](agent_cut_core::render_exec::RenderResult)
/// as JSON: `{"ok": true, "success": …, "output": …,
/// "duration_secs": …, "width": …, "height": …,
/// "has_audio": …, "ffmpeg_exit_code": …, "error": …}`.
/// A non-zero ffmpeg exit is still `Ok` with `success: false`
/// (the exit code and stderr travel in the result); `Err` is
/// reserved for pre-execution failures: not confirmed, invalid
/// timeline, or the ffmpeg/ffprobe process could not start.
pub fn render_json(timeline_json: &str, output: &str, confirm: bool) -> Result<Value, String> {
    use agent_cut_core::{render_exec::render, timeline::Timeline};
    use std::path::Path;
    if !confirm {
        return Err(
            "render not confirmed: call plan_render first, show the shot list, argv and output path to the user, and only call render with confirm=true after the user approves"
                .to_string(),
        );
    }
    let timeline = Timeline::from_json(timeline_json).map_err(|e| e.to_string())?;
    let result = render(&timeline, Path::new(output), true).map_err(|e| e.to_string())?;
    Ok(json!({
        "ok": true,
        "success": result.success,
        "output": result.output.to_string_lossy(),
        "duration_secs": result.duration_secs,
        "width": result.width,
        "height": result.height,
        "has_audio": result.has_audio,
        "ffmpeg_exit_code": result.ffmpeg_exit_code,
        "error": result.error,
    }))
}

/// Search a local media library by file-name substring.
///
/// `kind` is one of `"video"`, `"image"`, `"audio"`, or `None`
/// for no kind filter. An unknown `kind` is an error. An empty
/// library (or no match) returns an empty `items` list, not an
/// error. Local only, no network.
pub fn search_media_json(
    library: &MediaLibrary,
    query: &str,
    kind: Option<&str>,
) -> Result<Value, String> {
    let kind_filter = match kind {
        None => None,
        Some(name) => Some(
            MediaKind::from_name(name)
                .ok_or_else(|| format!("未知的 kind: {name}，可用 video / image / audio"))?,
        ),
    };
    let items: Vec<Value> = library
        .search(query)
        .into_iter()
        .filter(|item| kind_filter.is_none_or(|kind| item.kind == kind))
        .map(|item| {
            json!({
                "path": item.path.to_string_lossy(),
                "kind": item.kind,
            })
        })
        .collect();
    Ok(json!({
        "ok": true,
        "query": query,
        "items": items,
    }))
}

/// Add one user-chosen folder to the media index.
///
/// The folder must exist and be a directory, otherwise this
/// returns `Err`. Indexing is recursive but stays inside the
/// given folder; nothing else on disk is read. Returns
/// `{"ok": true, "root": …, "indexed": …, "total_items": …,
/// "skipped_roots": […]}`. Local only, no network.
pub fn add_media_root_json(library: &mut MediaLibrary, path: &str) -> Result<Value, String> {
    use std::path::Path;
    let root = Path::new(path);
    if !root.is_dir() {
        return Err(format!("不是已存在的文件夹，无法索引: {path}"));
    }
    let report = library.add_root_and_index(root.to_path_buf());
    Ok(json!({
        "ok": true,
        "root": path,
        "indexed": report.indexed,
        "total_items": report.total_items,
        "skipped_roots": report.skipped_roots,
    }))
}

/// Add one user-chosen file to the media index.
///
/// The file must exist and classify as video / image / audio
/// by extension, otherwise this returns `Err` (a wrong type
/// is reported, not silently skipped — the caller chose this
/// one file on purpose). Re-adding an indexed file returns
/// the existing item with `already_indexed: true`. Returns
/// `{"ok": true, "path": …, "kind": …, "size_bytes": …,
/// "already_indexed": …, "total_items": …}`. Local only, no
/// network.
pub fn add_media_file_json(library: &mut MediaLibrary, path: &str) -> Result<Value, String> {
    use std::path::Path;
    let (item, added) = library.add_file(Path::new(path).to_path_buf())?;
    Ok(json!({
        "ok": true,
        "path": item.path.to_string_lossy(),
        "kind": item.kind,
        "size_bytes": item.size_bytes,
        "already_indexed": !added,
        "total_items": library.items.len(),
    }))
}

/// Compact summary of a timeline: everything an agent needs
/// to decide the next edit, without the full JSON.
///
/// Fields: title, aspect, fps, clip_count,
/// total_duration_secs, clips[{index, track, src, duration,
/// start, end, caption}], transition_count,
/// transitions[{left, right, boundary, type, duration}]
/// (`boundary` is the pair's current boundary, null while the
/// pair is dormant — PUSH-101), subtitle_count,
/// bgm{src, volume} | null.
/// Clip start/end are the real per-track windows from
/// [`Timeline::track_windows`] (PUSH-95): an explicit `start`,
/// a gap before it, and the track a clip sits on are all
/// reflected. The old PUSH-58 rule (progressive accumulation
/// over `clips` order) gave the same numbers for a sequential
/// single-track timeline, but was wrong for multi-track /
/// free-placement timelines; it now survives only as the
/// fallback for a clip naming a track that is not in
/// `timeline.tracks` (an invalid timeline — callers validate
/// first, so this never fires on a summary that was returned).
/// Subtitle texts and unknown fields are left out on purpose:
/// the summary stays small.
pub fn timeline_summary(timeline: &agent_cut_core::timeline::Timeline) -> Value {
    use agent_cut_core::tick::Tick;
    // One real window per clip, keyed by global clip index.
    let mut windows: Vec<Option<(Tick, Tick)>> = vec![None; timeline.clips.len()];
    for track in &timeline.tracks {
        for (gi, start, end) in timeline.track_windows(&track.id) {
            windows[gi] = Some((start, end));
        }
    }
    // Fallback for a clip on an unknown track: sequential
    // position over `clips` order, same overlap rule as
    // `track_windows` (a transition at boundary i overlaps
    // clip i and clip i+1, clamped to 1.0 s). Only reachable
    // on an unvalidated timeline; validated timelines cover
    // every clip above.
    let mut cursor = Tick::ZERO;
    let clips: Vec<Value> = timeline
        .clips
        .iter()
        .enumerate()
        .map(|(i, clip)| {
            let (clip_start, clip_end) = match windows[i] {
                Some((s, e)) => (s, e),
                None => {
                    let s = cursor;
                    let e = s + clip.duration;
                    let overlap = timeline
                        .transition_at(i)
                        .map(|tr| tr.duration.min(Tick::SECOND))
                        .unwrap_or(Tick::ZERO);
                    cursor = e - overlap;
                    (s, e)
                }
            };
            let mut entry = serde_json::Map::new();
            entry.insert("index".into(), json!(i));
            entry.insert("track".into(), json!(clip.track));
            entry.insert("src".into(), json!(clip.src));
            entry.insert("duration".into(), json!(clip.duration.to_seconds()));
            entry.insert("start".into(), json!(clip_start.to_seconds()));
            entry.insert("end".into(), json!(clip_end.to_seconds()));
            entry.insert("caption".into(), json!(clip.caption));
            if clip.in_point.is_positive() {
                entry.insert("in_point".into(), json!(clip.in_point.to_seconds()));
            }
            if let Some(vol) = clip.volume {
                entry.insert("volume".into(), json!(vol));
            }
            if clip.muted {
                entry.insert("muted".into(), json!(true));
            }
            if let Some(style) = &clip.title_style {
                if !style.is_empty() {
                    entry.insert("title_style".into(), json!(style));
                }
            }
            Value::Object(entry)
        })
        .collect();
    let transitions: Vec<Value> = timeline
        .transitions
        .iter()
        .map(|tr| {
            json!({
                // PUSH-101: a transition is its clip id pair;
                // `boundary` is the pair's current boundary
                // (null while the pair is dormant).
                "left": tr.left,
                "right": tr.right,
                "boundary": timeline.transition_boundary(tr),
                "type": tr.kind,
                "duration": tr.duration.to_seconds(),
            })
        })
        .collect();
    json!({
        "ok": true,
        "title": timeline.title,
        "aspect": timeline.aspect,
        "fps": timeline.fps,
        "clip_count": timeline.clips.len(),
        "total_duration_secs": timeline.total_duration().to_seconds(),
        "clips": clips,
        "transition_count": timeline.transitions.len(),
        "transitions": transitions,
        "subtitle_count": timeline.subtitles.len(),
        "bgm": timeline.bgm.as_ref().map(|b| json!({"src": b.src, "volume": b.volume})),
    })
}

/// Read a timeline as a compact summary (see
/// [`timeline_summary`]). Parses and validates first, so an
/// invalid timeline is an error, not a partial summary.
pub fn timeline_read_json(text: &str) -> Result<Value, String> {
    use agent_cut_core::timeline::Timeline;
    let timeline = Timeline::from_json(text).map_err(|e| e.to_string())?;
    Ok(timeline_summary(&timeline))
}

/// Batch-edit a timeline atomically.
///
/// Parses `timeline_json`, parses `operations` into core
/// [`Command`]s (one [`Command::Batch`] for the whole array),
/// and applies them with [`agent_cut_core::command::apply`]:
/// validate-first on a clone, swapped in only when the whole
/// timeline still passes the core rules. Any parse error,
/// operation error or validation failure rejects the whole
/// batch: the returned `Err` carries the reason, and the
/// input timeline is untouched (the caller keeps the original
/// JSON — this function never mutates its input). A nested
/// `{"op": "batch", "commands": [...]}` element flattens
/// into the same atomic unit (core semantics). On success
/// it returns `{"ok": true, "applied": …, "timeline_json":
/// …, "total_duration_secs": …, "summary": …}` where
/// `timeline_json` is the new timeline (unknown fields kept,
/// same format version) and `summary` is the
/// [`timeline_summary`] of the result. An empty operations
/// array applies nothing and returns the original timeline.
pub fn edit_apply_json(timeline_json: &str, operations: &Value) -> Result<Value, String> {
    use agent_cut_core::command::{apply, Command};
    use agent_cut_core::timeline::Timeline;
    let ops = operations
        .as_array()
        .ok_or_else(|| "operations 必须是操作数组".to_string())?;
    let mut commands = Vec::with_capacity(ops.len());
    for (i, op) in ops.iter().enumerate() {
        let text = serde_json::to_string(op).map_err(|e| e.to_string())?;
        let command =
            Command::from_json(&text).map_err(|e| format!("第 {} 个操作解析失败: {e}", i + 1))?;
        commands.push(command);
    }
    let mut timeline = Timeline::from_json(timeline_json).map_err(|e| e.to_string())?;
    // Core `apply` validates on a clone and swaps in only on
    // success, so a batch that leaves the timeline invalid is
    // rejected as a unit; a parse failure above is also
    // whole-batch, since no command has run yet at that point.
    apply(&mut timeline, Command::Batch { commands }).map_err(|e| e.to_string())?;
    let out = serde_json::to_string(&timeline).map_err(|e| e.to_string())?;
    let summary = timeline_summary(&timeline);
    Ok(json!({
        "ok": true,
        "applied": ops.len(),
        "timeline_json": out,
        "total_duration_secs": timeline.total_duration().to_seconds(),
        "summary": summary,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use agent_cut_core::tick::Tick;

    #[test]
    fn lists_eight_tools_in_stable_order() {
        assert_eq!(
            tool_names(),
            vec![
                "validate_timeline",
                "plan_render",
                "render",
                "search_media",
                "add_media_root",
                "add_media_file",
                "edit_apply",
                "timeline_read"
            ]
        );
    }

    #[test]
    fn schemas_require_the_right_fields() {
        let validate = tool_schema("validate_timeline").unwrap();
        assert_eq!(validate["required"], json!(["timeline_json"]));
        let plan = tool_schema("plan_render").unwrap();
        assert_eq!(plan["required"], json!(["timeline_json", "output"]));
        let render = tool_schema("render").unwrap();
        assert_eq!(
            render["required"],
            json!(["timeline_json", "output", "confirm"])
        );
        let search = tool_schema("search_media").unwrap();
        assert_eq!(search["required"], json!(["query"]));
        let add_root = tool_schema("add_media_root").unwrap();
        assert_eq!(add_root["required"], json!(["path"]));
        let add_file = tool_schema("add_media_file").unwrap();
        assert_eq!(add_file["required"], json!(["path"]));
        let edit = tool_schema("edit_apply").unwrap();
        assert_eq!(edit["required"], json!(["timeline_json", "operations"]));
        let read = tool_schema("timeline_read").unwrap();
        assert_eq!(read["required"], json!(["timeline_json"]));
        assert!(tool_schema("no_such_tool").is_none());
    }

    #[test]
    fn validate_timeline_json_returns_duration_and_shots() {
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let out = validate_timeline_json(json).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 3.0).abs() < 1e-9);
        assert!(validate_timeline_json("not json").is_err());
        assert!(validate_timeline_json(r#"{"title": "x", "clips": []}"#).is_err());
    }

    #[test]
    fn validate_tool_accepts_prototype_timeline() {
        // The schema is metadata; the real validation lives in core.
        // This test pins the two sides together: the example timeline
        // the MCP tool documents must still parse in core.
        let json = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let t = agent_cut_core::timeline::Timeline::from_json(json).unwrap();
        assert_eq!(t.clips.len(), 1);
    }

    #[test]
    fn validate_timeline_report_marks_invalid_with_errors() {
        let ok = validate_timeline_report(
            r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [{"src": "a.webp", "duration": 3}], "transitions": [], "bgm": null, "subtitles": []}"#,
        );
        assert_eq!(ok["ok"], json!(true));
        let bad = validate_timeline_report(
            r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#,
        );
        assert_eq!(bad["ok"], json!(false));
        assert!(bad["errors"].as_array().is_some_and(|e| !e.is_empty()));
    }

    #[test]
    fn plan_render_json_returns_ffmpeg_argv() {
        let timeline = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let out = plan_render_json(timeline, "out.mp4").unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["argv"][0], json!("ffmpeg"));
        assert_eq!(out["output"], json!("out.mp4"));
        assert!(plan_render_json("not json", "out.mp4").is_err());
    }

    #[test]
    fn render_json_refuses_without_confirm() {
        use std::path::PathBuf;
        let timeline = r#"{
            "title": "test",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "a.webp", "duration": 3}],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let dir = std::env::temp_dir().join(format!(
            "agent-cut-mcp-render-noconfirm-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let out: PathBuf = dir.join("out.mp4");
        // Unconfirmed: error, and no side effect at all.
        let err = render_json(timeline, &out.to_string_lossy(), false).unwrap_err();
        assert!(err.contains("not confirmed"), "error was: {err}");
        assert!(!out.exists());
        assert!(!dir.join("out.ass").exists());
        // Unconfirmed with an invalid timeline still refuses
        // at the gate, before any validation error surfaces.
        let bad = r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#;
        assert!(render_json(bad, &out.to_string_lossy(), false).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn render_json_rejects_invalid_timeline_with_confirm() {
        let bad = r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#;
        let err = render_json(bad, "out.mp4", true).unwrap_err();
        assert!(!err.is_empty(), "invalid timeline must report an error");
        assert!(render_json("not json", "out.mp4", true).is_err());
    }

    #[test]
    fn render_json_renders_minimal_timeline_with_confirm() {
        // Real end-to-end render through the MCP handler: one
        // 0.5 s colour clip. Skipped where ffmpeg is missing.
        use std::process::Command;
        let has_tool = |name: &str| {
            Command::new(name)
                .arg("-version")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        };
        if !has_tool("ffmpeg") || !has_tool("ffprobe") {
            return;
        }
        let dir =
            std::env::temp_dir().join(format!("agent-cut-mcp-render-ok-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("red.png");
        let made = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x240:d=1",
                "-frames:v",
                "1",
            ])
            .arg(&src)
            .output();
        if !matches!(made, Ok(o) if o.status.success()) || !src.exists() {
            let _ = std::fs::remove_dir_all(&dir);
            return;
        }
        let timeline = format!(
            r#"{{"title": "minimal", "aspect": "9:16", "fps": 30, "clips": [{{"src": "{}", "duration": 0.5}}], "transitions": [], "bgm": null, "subtitles": []}}"#,
            src.to_string_lossy()
        );
        let out = dir.join("mini.mp4");
        let result = render_json(&timeline, &out.to_string_lossy(), true).unwrap();
        assert_eq!(result["ok"], json!(true));
        assert_eq!(result["success"], json!(true));
        assert_eq!(result["ffmpeg_exit_code"], json!(0));
        assert_eq!(result["width"], json!(1080));
        assert_eq!(result["height"], json!(1920));
        assert_eq!(result["has_audio"], json!(false));
        let duration = result["duration_secs"].as_f64().expect("duration");
        assert!((duration - 0.5).abs() < 0.15, "duration {duration}");
        assert!(out.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_media_root_json_indexes_real_folder() {
        use agent_cut_core::media::MediaLibrary;

        let dir =
            std::env::temp_dir().join(format!("agent-cut-mcp-add-root-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        for rel in ["a.mp4", "sub/b.webp", "notes.txt"] {
            std::fs::write(dir.join(rel), b"").unwrap();
        }
        let mut lib = MediaLibrary::new();
        let out = add_media_root_json(&mut lib, &dir.to_string_lossy()).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["indexed"], json!(2), "only mp4/webp are media");
        assert_eq!(out["total_items"], json!(2));
        // The new files are searchable right away.
        let found = search_media_json(&lib, "", None).unwrap();
        assert_eq!(found["items"].as_array().unwrap().len(), 2);
        // Adding the same folder again dedups: nothing new.
        let again = add_media_root_json(&mut lib, &dir.to_string_lossy()).unwrap();
        assert_eq!(again["indexed"], json!(0));
        assert_eq!(again["total_items"], json!(2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_media_root_json_rejects_missing_path() {
        use agent_cut_core::media::MediaLibrary;
        let mut lib = MediaLibrary::new();
        let err = add_media_root_json(&mut lib, "/does/not/exist/agent-cut-test").unwrap_err();
        assert!(err.contains("无法索引"), "error was: {err}");
        assert_eq!(lib.roots.len(), 0);
        // A file (not a folder) is rejected too.
        let file = std::env::temp_dir().join(format!(
            "agent-cut-mcp-add-root-file-{}",
            std::process::id()
        ));
        std::fs::write(&file, b"").unwrap();
        assert!(add_media_root_json(&mut lib, &file.to_string_lossy()).is_err());
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn add_media_file_json_indexes_one_file_and_dedups() {
        use agent_cut_core::media::MediaLibrary;

        let dir =
            std::env::temp_dir().join(format!("agent-cut-mcp-add-file-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        std::fs::write(&file, b"12345").unwrap();
        let mut lib = MediaLibrary::new();
        let out = add_media_file_json(&mut lib, &file.to_string_lossy()).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["kind"], json!("video"));
        assert_eq!(out["size_bytes"], json!(5));
        assert_eq!(out["already_indexed"], json!(false));
        assert_eq!(out["total_items"], json!(1));
        // Searchable right away, and re-adding dedups.
        let found = search_media_json(&lib, "clip", None).unwrap();
        assert_eq!(found["items"].as_array().unwrap().len(), 1);
        let again = add_media_file_json(&mut lib, &file.to_string_lossy()).unwrap();
        assert_eq!(again["already_indexed"], json!(true));
        assert_eq!(again["total_items"], json!(1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn add_media_file_json_rejects_missing_and_non_media() {
        use agent_cut_core::media::MediaLibrary;
        let mut lib = MediaLibrary::new();
        let err = add_media_file_json(&mut lib, "/does/not/exist/agent-cut-test.mp4").unwrap_err();
        assert!(err.contains("无法索引"), "error was: {err}");
        let dir =
            std::env::temp_dir().join(format!("agent-cut-mcp-add-file-bad-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let txt = dir.join("notes.txt");
        std::fs::write(&txt, b"").unwrap();
        assert!(add_media_file_json(&mut lib, &txt.to_string_lossy()).is_err());
        assert!(add_media_file_json(&mut lib, &dir.to_string_lossy()).is_err());
        assert_eq!(lib.items.len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn search_media_json_filters_by_kind_and_empty_index() {
        use agent_cut_core::media::{MediaItem, MediaLibrary};
        use std::path::PathBuf;

        let empty = MediaLibrary::new();
        let out = search_media_json(&empty, "a", None).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["items"], json!([]));

        let mut lib = MediaLibrary::new();
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/青溪雪夜.webp")));
        lib.items
            .push(MediaItem::new(PathBuf::from("/x/other.mp4")));
        let all = search_media_json(&lib, "", None).unwrap();
        assert_eq!(all["items"].as_array().unwrap().len(), 2);
        let videos = search_media_json(&lib, "", Some("video")).unwrap();
        assert_eq!(videos["items"].as_array().unwrap().len(), 1);
        assert_eq!(videos["items"][0]["kind"], json!("video"));
        assert!(search_media_json(&lib, "", Some("pdf")).is_err());
    }

    /// Shared fixture: 3 clips of 3 s, 2 cross-fades of 0.5 s,
    /// one subtitle 0..3 s, no BGM. Total = 9 - 1 = 8 s.
    fn batch_timeline_json() -> &'static str {
        r#"{
            "agent-cut-project": 1,
            "title": "batch",
            "aspect": "9:16",
            "fps": 30,
            "clips": [
                {"src": "a.webp", "duration": 3, "caption": "甲"},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [
                {"type": "cross-fade", "duration": 0.5},
                {"type": "cross-fade", "duration": 0.5}
            ],
            "bgm": null,
            "subtitles": [{"start": 0, "end": 3, "text": "雪夜"}]
        }"#
    }

    #[test]
    fn edit_apply_applies_a_batch_at_once() {
        // One call: set clip 1 to 4 s, duplicate clip 0, move
        // the copy to the end, set the surviving transition to
        // fade-black. 3 clips -> 4 clips [a3, b4, c3, a3].
        // PUSH-101: the transitions follow the clips by id
        // pair through the batch — duplicating a makes a→b
        // dormant (the copy sits between them) and leaves b→c
        // live; moving the copy to the end makes a→b live
        // again. Both 0.5 s transitions survive, so total =
        // 3+4+3+3 - 0.5 - 0.5 = 12.0 s.
        let ops = json!([
            {"op": "set_clip_duration", "index": 1, "duration": 4},
            {"op": "duplicate_clip", "index": 0},
            {"op": "move_clip", "index": 1, "to": 3},
            {"op": "set_transition_type", "index": 1, "type": "fade-black"}
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["applied"], json!(4));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 12.0).abs() < 1e-9);
        // The new timeline parses in core and keeps its shape:
        // [a3, b4, c3, a3] — the duplicated a moved to the end.
        let new_json = out["timeline_json"].as_str().unwrap();
        let t = agent_cut_core::timeline::Timeline::from_json(new_json).unwrap();
        assert_eq!(t.clips.len(), 4);
        assert_eq!(t.clips[0].src, "a.webp");
        assert_eq!(t.clips[1].src, "b.webp");
        assert_eq!(t.clips[1].duration, Tick::from_seconds(4.0));
        assert_eq!(t.clips[3].src, "a.webp");
        assert_eq!(t.transitions.len(), 2);
        assert_eq!(t.transitions[0].left, "clip-0");
        assert_eq!(t.transitions[0].right, "clip-1");
        assert_eq!(
            t.transitions[0].kind,
            agent_cut_core::timeline::TransitionKind::CrossFade
        );
        assert_eq!(t.transitions[1].left, "clip-1");
        assert_eq!(t.transitions[1].right, "clip-2");
        assert_eq!(
            t.transitions[1].kind,
            agent_cut_core::timeline::TransitionKind::FadeBlack
        );
        // The summary travels with the result.
        assert_eq!(out["summary"]["clip_count"], json!(4));
        assert_eq!(out["summary"]["subtitle_count"], json!(1));
    }

    #[test]
    fn edit_apply_adds_and_removes_transitions() {
        // PUSH-98: the batch timeline has transitions at 0/1
        // (total 8 s). Remove the one at 1, then add it back
        // as fade-black: total stays 8 s, the type changes.
        let ops = json!([
            {"op": "remove_transition", "index": 1},
            {"op": "add_transition", "index": 1, "duration": 0.5, "type": "fade-black"}
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["applied"], json!(2));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 8.0).abs() < 1e-9);
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.transitions.len(), 2);
        assert_eq!(t.transitions[1].left, "clip-1");
        assert_eq!(t.transitions[1].right, "clip-2");
        assert_eq!(
            t.transitions[1].kind,
            agent_cut_core::timeline::TransitionKind::FadeBlack
        );
        // Adding where one already sits rejects the whole batch.
        let bad = json!([{"op": "add_transition", "index": 0, "duration": 0.5}]);
        assert!(edit_apply_json(batch_timeline_json(), &bad).is_err());
        // Removing where none sits rejects the whole batch.
        let bad = json!([{"op": "remove_transition", "index": 2}]);
        assert!(edit_apply_json(batch_timeline_json(), &bad).is_err());
    }

    #[test]
    fn edit_apply_edits_dormant_transition_by_ids() {
        // PUSH-102: the batch timeline has transitions clip-0→
        // clip-1 and clip-1→clip-2. Move clip 1 (b) to the end
        // — order [a, c, b], both pairs dormant (no boundary).
        // The by-ids ops reach them; the boundary ops cannot
        // (there is no boundary 0 or 1 any more).
        let ops = json!([
            {"op": "move_clip", "index": 1, "to": 2},
            {"op": "set_transition_duration_by_ids", "left": "clip-0", "right": "clip-1", "duration": 1},
            {"op": "set_transition_type_by_ids", "left": "clip-1", "right": "clip-2", "type": "fade-black"},
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["applied"], json!(3));
        // Both transitions dormant, so no overlap is deducted:
        // total is the plain 9 s.
        assert!((out["total_duration_secs"].as_f64().unwrap() - 9.0).abs() < 1e-9);
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.transitions.len(), 2);
        assert_eq!(t.transitions[0].duration, Tick::from_seconds(1.0));
        assert_eq!(
            t.transitions[1].kind,
            agent_cut_core::timeline::TransitionKind::FadeBlack
        );
        // The summary marks both dormant (boundary null).
        assert_eq!(out["summary"]["transitions"][0]["boundary"], json!(null));
        assert_eq!(out["summary"]["transitions"][1]["boundary"], json!(null));
        // Remove one dormant pair by ids: the other survives.
        let out = edit_apply_json(
            out["timeline_json"].as_str().unwrap(),
            &json!([{"op": "remove_transition_by_ids", "left": "clip-0", "right": "clip-1"}]),
        )
        .unwrap();
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.transitions.len(), 1);
        assert_eq!(t.transitions[0].left, "clip-1");
        assert_eq!(t.transitions[0].right, "clip-2");
        // Unknown ids reject the whole batch on all three ops.
        for bad in [
            json!([{"op": "set_transition_duration_by_ids", "left": "clip-9", "right": "clip-1", "duration": 1}]),
            json!([{"op": "set_transition_type_by_ids", "left": "clip-1", "right": "nope", "type": "fade-black"}]),
            json!([{"op": "remove_transition_by_ids", "left": "clip-1", "right": "clip-9"}]),
        ] {
            assert!(edit_apply_json(batch_timeline_json(), &bad).is_err());
        }
    }

    #[test]
    fn edit_apply_batch_move_away_and_back_keeps_transitions() {
        // PUSH-108: stable Clip id step 3 verification through
        // `edit_apply` — the batch timeline [a,b,c] has two
        // 0.5 s cross-fades (total 8 s). One batch moves a to
        // the end ([b,c,a]): a→b goes dormant, b→c stays live
        // at boundary 0, total 8.5 s. A second batch moves a
        // back to the front: both transitions live again, total
        // back to 8 s, pairs/kinds/durations unchanged.
        let ops = json!([{"op": "move_clip", "index": 0, "to": 2}]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["applied"], json!(1));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 8.5).abs() < 1e-9);
        assert_eq!(out["summary"]["transitions"][0]["boundary"], json!(null));
        assert_eq!(out["summary"]["transitions"][1]["boundary"], json!(0));
        let moved = out["timeline_json"].as_str().unwrap();
        let ops = json!([{"op": "move_clip", "index": 2, "to": 0}]);
        let out = edit_apply_json(moved, &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 8.0).abs() < 1e-9);
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.clips.len(), 3);
        assert_eq!(t.clips[0].src, "a.webp");
        assert_eq!(t.clips[1].src, "b.webp");
        assert_eq!(t.clips[2].src, "c.webp");
        assert_eq!(t.transitions.len(), 2);
        assert_eq!(t.transitions[0].left, "clip-0");
        assert_eq!(t.transitions[0].right, "clip-1");
        assert_eq!(
            t.transitions[0].kind,
            agent_cut_core::timeline::TransitionKind::CrossFade
        );
        assert_eq!(t.transitions[0].duration, Tick::from_seconds(0.5));
        assert_eq!(t.transitions[1].left, "clip-1");
        assert_eq!(t.transitions[1].right, "clip-2");
        assert_eq!(
            t.transitions[1].kind,
            agent_cut_core::timeline::TransitionKind::CrossFade
        );
        assert_eq!(t.transitions[1].duration, Tick::from_seconds(0.5));
        assert_eq!(out["summary"]["transitions"][0]["boundary"], json!(0));
        assert_eq!(out["summary"]["transitions"][1]["boundary"], json!(1));
    }

    #[test]
    fn edit_apply_moves_clip_to_track() {
        // Two tracks, no transitions here. Clip 1 (b) goes to
        // v2; total duration then counts only v1: 3 + 3 = 6 s.
        // (PUSH-101: had there been a transition joining b,
        // the move would keep it dormant instead of dropping
        // it or being rejected.)
        let timeline = r#"{
            "agent-cut-project": 1,
            "title": "tracks",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "V2"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3},
                {"src": "c.webp", "duration": 3}
            ],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let ops = json!([{"op": "move_clip_to_track", "index": 1, "track": "v2"}]);
        let out = edit_apply_json(timeline, &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.clips[1].track, "v2");
        assert_eq!(t.clips[0].track, "v1");
        assert!((out["total_duration_secs"].as_f64().unwrap() - 6.0).abs() < 1e-9);
        // Unknown track rejects the whole batch, timeline untouched.
        let bad = json!([{"op": "move_clip_to_track", "index": 0, "track": "v9"}]);
        assert!(edit_apply_json(timeline, &bad).is_err());
    }

    #[test]
    fn edit_apply_place_clip_auto_switches_to_main_track() {
        // Two video tracks, no transitions. Clip 0 goes to v2
        // at 1..4; clip 1 wants v2 at 2..5, so it auto-switches
        // past the busy v2 to the main track, which has room
        // now that clip 0 left it — and lands there with an
        // explicit start (PUSH-86: the main track is a normal
        // candidate). No new track is created.
        let timeline = r#"{
            "agent-cut-project": 1,
            "title": "place",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "V2"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3}
            ],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let ops = json!([
            {"op": "place_clip", "index": 0, "track": "v2", "start": 1.0},
            {"op": "place_clip", "index": 1, "track": "v2", "start": 2.0}
        ]);
        let out = edit_apply_json(timeline, &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.clips[0].track, "v2");
        assert_eq!(t.clips[1].track, "v1");
        assert_eq!(
            t.clips[1].start,
            Some(agent_cut_core::tick::Tick::from_seconds(2.0))
        );
        assert_eq!(t.tracks.len(), 2);
        // A transition-joined clip cannot be placed freely.
        let with_transition = timeline.replace(
            "\"transitions\": []",
            "\"transitions\": [{\"type\": \"cross-fade\", \"duration\": 0.5}]",
        );
        let bad = json!([{"op": "place_clip", "index": 0, "track": "v2", "start": 1.0}]);
        assert!(edit_apply_json(&with_transition, &bad).is_err());
    }

    #[test]
    fn edit_apply_adds_renames_and_deletes_a_track() {
        // One batch: add an audio track, rename it, then delete
        // the empty v2. Deleting v1 (main, holds clips) in the
        // same batch must reject everything.
        let timeline = r#"{
            "agent-cut-project": 1,
            "title": "tracks",
            "aspect": "9:16",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "V2"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3},
                {"src": "b.webp", "duration": 3}
            ],
            "transitions": [],
            "bgm": null,
            "subtitles": []
        }"#;
        let ops = json!([
            {"op": "add_track", "kind": "audio"},
            {"op": "rename_track", "track": "a1", "name": "配乐"},
            {"op": "delete_track", "track": "v2"}
        ]);
        let out = edit_apply_json(timeline, &ops).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["applied"], json!(3));
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.tracks.len(), 2);
        assert_eq!(t.tracks[0].id, "v1");
        assert_eq!(t.tracks[1].id, "a1");
        assert_eq!(t.tracks[1].name, "配乐");
        let bad = json!([{"op": "delete_track", "track": "v1"}]);
        assert!(edit_apply_json(timeline, &bad).is_err());
    }

    #[test]
    fn edit_apply_covers_split_scale_shift_and_bgm() {
        let ops = json!([
            {"op": "split_clip", "index": 0},
            {"op": "scale_clips", "factor": 0.5},
            {"op": "shift_subtitles", "seconds": 0.5},
            {"op": "set_bgm", "src": "music.mp3", "volume": 0.2}
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        let new_json = out["timeline_json"].as_str().unwrap();
        let t = agent_cut_core::timeline::Timeline::from_json(new_json).unwrap();
        // Split 3 s -> 1.5 + 1.5 s, then x0.5 -> four clips of
        // 0.75 / 0.75 / 1.5 / 1.5 s, exact in ticks (the old
        // 0.1 s rounding would have made the first two 0.8 s).
        assert_eq!(t.clips.len(), 4);
        assert_eq!(t.clips[0].duration, Tick::from_seconds(0.75));
        assert_eq!(t.clips[2].duration, Tick::from_seconds(1.5));
        // Subtitle scaled 0..3 -> 0..1.5, then shifted +0.5.
        assert_eq!(t.subtitles[0].start, Tick::from_seconds(0.5));
        assert_eq!(t.subtitles[0].end, Tick::from_seconds(2.0));
        assert_eq!(t.bgm.as_ref().unwrap().src, "music.mp3");
        // Clearing BGM again works in the same batch style.
        let cleared = edit_apply_json(new_json, &json!([{"op": "clear_bgm"}])).unwrap();
        let t2 = agent_cut_core::timeline::Timeline::from_json(
            cleared["timeline_json"].as_str().unwrap(),
        )
        .unwrap();
        assert!(t2.bgm.is_none());
    }

    #[test]
    fn edit_apply_covers_caption_subtitle_title_aspect_fps_bgm_volume() {
        // The P1-1 step-3 command extension: every frontend
        // edit has an op, so MCP and the frontend share one
        // history through core commands.
        let ops = json!([
            {"op": "set_clip_caption", "index": 0, "caption": "雪落青溪"},
            {"op": "add_subtitle", "start": 3, "end": 6, "text": "第二句"},
            {"op": "set_subtitle", "index": 1, "text": "改过的第二句"},
            {"op": "set_title", "title": "长生纪年"},
            {"op": "set_aspect", "aspect": "16:9"},
            {"op": "set_fps", "fps": 24},
            {"op": "set_bgm", "src": "music.mp3", "volume": 0.8},
            {"op": "set_bgm_volume", "volume": 0.5}
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        let new_json = out["timeline_json"].as_str().unwrap();
        let t = agent_cut_core::timeline::Timeline::from_json(new_json).unwrap();
        assert_eq!(t.clips[0].caption.as_deref(), Some("雪落青溪"));
        assert_eq!(t.subtitles.len(), 2);
        assert_eq!(t.subtitles[1].text, "改过的第二句");
        assert_eq!(t.title, "长生纪年");
        assert_eq!(t.aspect, agent_cut_core::timeline::Aspect::Landscape);
        assert_eq!(t.fps, 24);
        assert!((t.bgm.as_ref().unwrap().volume - 0.5).abs() < 1e-9);
        // Removing the subtitle again works in the same batch style.
        let removed =
            edit_apply_json(new_json, &json!([{"op": "remove_subtitle", "index": 1}])).unwrap();
        let t2 = agent_cut_core::timeline::Timeline::from_json(
            removed["timeline_json"].as_str().unwrap(),
        )
        .unwrap();
        assert_eq!(t2.subtitles.len(), 1);
    }

    #[test]
    fn edit_apply_rejects_the_whole_batch_on_any_failure() {
        // A valid op followed by an out-of-range index: the
        // batch fails and the caller keeps the original JSON
        // (this function never mutates its input).
        let original = batch_timeline_json();
        let bad_index = json!([
            {"op": "set_clip_duration", "index": 0, "duration": 4},
            {"op": "remove_clip", "index": 9}
        ]);
        let err = edit_apply_json(original, &bad_index).unwrap_err();
        assert!(err.contains("第 2 个操作失败"), "error was: {err}");
        // Unknown op name: rejected, not skipped.
        let unknown = json!([{"op": "explode_clip", "index": 0}]);
        assert!(edit_apply_json(original, &unknown).is_err());
        // A batch that applies cleanly but leaves the timeline
        // invalid (clip 0 set to 0 s) is rejected as a unit.
        let invalid = json!([{"op": "set_clip_duration", "index": 0, "duration": 0}]);
        assert!(edit_apply_json(original, &invalid).is_err());
        // A transition longer than its clips fails validation.
        let long_transition = json!([{"op": "set_transition_duration", "index": 0, "duration": 3}]);
        assert!(edit_apply_json(original, &long_transition).is_err());
        // Shifting a subtitle past the end fails validation.
        let bad_shift = json!([{"op": "shift_subtitles", "seconds": 6}]);
        assert!(edit_apply_json(original, &bad_shift).is_err());
        // Non-array operations are rejected outright.
        assert!(edit_apply_json(original, &json!({"op": "remove_clip"})).is_err());
        // Empty operations: no-op, original timeline returned.
        let noop = edit_apply_json(original, &json!([])).unwrap();
        assert_eq!(noop["applied"], json!(0));
        assert_eq!(noop["total_duration_secs"], json!(8.0));
    }

    #[test]
    fn edit_apply_applies_set_all_clip_durations() {
        // New with core commands: every clip to 4 s, subtitle
        // untouched (3 s in, total 12 - 1 = 11 s).
        let ops = json!([{"op": "set_all_clip_durations", "duration": 4}]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        assert!((out["total_duration_secs"].as_f64().unwrap() - 11.0).abs() < 1e-9);
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert!(t
            .clips
            .iter()
            .all(|c| c.duration == Tick::from_seconds(4.0)));
        // Invalid duration is rejected, not clamped.
        let bad = json!([{"op": "set_all_clip_durations", "duration": 0}]);
        assert!(edit_apply_json(batch_timeline_json(), &bad).is_err());
    }

    #[test]
    fn edit_apply_supports_nested_batch_atomically() {
        // A nested {"op": "batch"} flattens into the same
        // atomic unit: success applies both inner ops.
        let ops = json!([
            {"op": "batch", "commands": [
                {"op": "set_clip_duration", "index": 0, "duration": 4},
                {"op": "duplicate_clip", "index": 2}
            ]}
        ]);
        let out = edit_apply_json(batch_timeline_json(), &ops).unwrap();
        let t =
            agent_cut_core::timeline::Timeline::from_json(out["timeline_json"].as_str().unwrap())
                .unwrap();
        assert_eq!(t.clips.len(), 4);
        assert_eq!(t.clips[0].duration, Tick::from_seconds(4.0));
        // A failing inner op rejects the whole batch.
        let bad = json!([
            {"op": "set_clip_duration", "index": 0, "duration": 4},
            {"op": "batch", "commands": [
                {"op": "remove_clip", "index": 9}
            ]}
        ]);
        assert!(edit_apply_json(batch_timeline_json(), &bad).is_err());
    }

    #[test]
    fn edit_apply_parse_error_names_the_step() {
        // Missing a required field is a parse failure, and it
        // still names which operation in the batch failed.
        let missing = json!([
            {"op": "set_clip_duration", "index": 0, "duration": 4},
            {"op": "remove_clip"}
        ]);
        let err = edit_apply_json(batch_timeline_json(), &missing).unwrap_err();
        assert!(err.contains("第 2 个操作解析失败"), "error was: {err}");
        // The first op did not run: the batch is whole-or-nothing.
        let unknown = json!([{"op": "explode_clip", "index": 0}]);
        let err = edit_apply_json(batch_timeline_json(), &unknown).unwrap_err();
        assert!(err.contains("第 1 个操作解析失败"), "error was: {err}");
    }

    #[test]
    fn timeline_read_returns_a_compact_complete_summary() {
        // A timeline with an unknown field and a long subtitle
        // text: the summary must carry every listed field and
        // still be clearly smaller than the full JSON.
        let json = r#"{
            "agent-cut-project": 1,
            "title": "summary",
            "aspect": "16:9",
            "fps": 30,
            "future-flag": true,
            "clips": [
                {"src": "a.webp", "duration": 3, "caption": "甲"},
                {"src": "b.webp", "duration": 3}
            ],
            "transitions": [{"type": "wipe-left", "duration": 0.5}],
            "bgm": {"src": "music.mp3", "volume": 0.2},
            "subtitles": [{"start": 0, "end": 3, "text": "这是一句很长的字幕文本，用来让完整 JSON 明显变大"}]
        }"#;
        let out = timeline_read_json(json).unwrap();
        assert_eq!(out["ok"], json!(true));
        assert_eq!(out["title"], json!("summary"));
        assert_eq!(out["aspect"], json!("16:9"));
        assert_eq!(out["fps"], json!(30));
        assert_eq!(out["clip_count"], json!(2));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 5.5).abs() < 1e-9);
        // Clip 0 runs 0..3 s; clip 1 starts after the 0.5 s overlap.
        assert_eq!(out["clips"][0]["start"], json!(0.0));
        assert_eq!(out["clips"][0]["end"], json!(3.0));
        assert_eq!(out["clips"][1]["start"], json!(2.5));
        assert_eq!(out["clips"][1]["end"], json!(5.5));
        assert_eq!(out["clips"][0]["src"], json!("a.webp"));
        assert_eq!(out["clips"][0]["caption"], json!("甲"));
        assert_eq!(out["transition_count"], json!(1));
        assert_eq!(out["transitions"][0]["left"], json!("clip-0"));
        assert_eq!(out["transitions"][0]["right"], json!("clip-1"));
        assert_eq!(out["transitions"][0]["boundary"], json!(0));
        assert_eq!(out["transitions"][0]["type"], json!("wipe-left"));
        assert_eq!(out["subtitle_count"], json!(1));
        assert_eq!(out["bgm"]["src"], json!("music.mp3"));
        // No full JSON: no subtitle text, no unknown fields.
        let rendered = serde_json::to_string(&out).unwrap();
        assert!(!rendered.contains("很长的字幕文本"));
        assert!(!rendered.contains("future-flag"));
        assert!(
            rendered.len() < json.len(),
            "summary {} bytes vs full {} bytes",
            rendered.len(),
            json.len()
        );
        assert!(timeline_read_json("not json").is_err());
        assert!(timeline_read_json(
            r#"{"title": "t", "aspect": "9:16", "fps": 30, "clips": [], "transitions": [], "bgm": null, "subtitles": []}"#
        )
        .is_err());
    }

    #[test]
    fn timeline_summary_uses_real_track_windows() {
        // PUSH-95: explicit `start` (a gap on the main track)
        // and an overlay-track clip must show their real
        // windows, not the old progressive accumulation.
        // Main track: a 0..3 s, then b placed at 5 s (2 s gap).
        // Overlay track v2: c 1..3 s. Total = main-track end 8 s.
        let json = r#"{
            "agent-cut-project": 1,
            "title": "windows",
            "aspect": "16:9",
            "fps": 30,
            "tracks": [
                {"id": "v1", "kind": "video", "name": "V1"},
                {"id": "v2", "kind": "video", "name": "V2"}
            ],
            "clips": [
                {"src": "a.webp", "duration": 3, "track": "v1"},
                {"src": "b.webp", "duration": 3, "track": "v1", "start": 5},
                {"src": "c.webp", "duration": 2, "track": "v2", "start": 1}
            ],
            "transitions": [],
            "subtitles": []
        }"#;
        let out = timeline_read_json(json).unwrap();
        assert!((out["total_duration_secs"].as_f64().unwrap() - 8.0).abs() < 1e-9);
        assert_eq!(out["clips"][0]["track"], json!("v1"));
        assert_eq!(out["clips"][0]["start"], json!(0.0));
        assert_eq!(out["clips"][0]["end"], json!(3.0));
        assert_eq!(out["clips"][1]["track"], json!("v1"));
        assert_eq!(out["clips"][1]["start"], json!(5.0));
        assert_eq!(out["clips"][1]["end"], json!(8.0));
        assert_eq!(out["clips"][2]["track"], json!("v2"));
        assert_eq!(out["clips"][2]["start"], json!(1.0));
        assert_eq!(out["clips"][2]["end"], json!(3.0));
        // An invalid timeline is still an error, not a partial
        // summary (the fallback path is never reached here).
        assert!(timeline_read_json(
            r#"{"title": "t", "aspect": "9:16", "fps": 30,
               "clips": [{"src": "a.webp", "duration": 3, "track": "nope"}],
               "transitions": [], "subtitles": []}"#
        )
        .is_err());
    }

    #[test]
    fn timeline_summary_reports_sparse_transition_index() {
        // PUSH-96: a sparse transition at the end of the
        // global order — clips [main 3 s, main 3 s, overlay
        // 2 s, overlay 2 s], transition at boundary 2 — must
        // show its real boundary index in the summary, and
        // the overlay pair's real windows (second starts at
        // 2 - 0.5 = 1.5). PUSH-101: the boundary comes from
        // the migrated id pair, not from a stored index.
        let json = r#"{
            "agent-cut-project": 1,
            "title": "sparse",
            "aspect": "9:16",
            "fps": 30,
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
            "transitions": [{"index": 2, "type": "cross-fade", "duration": 0.5}],
            "subtitles": []
        }"#;
        let out = timeline_read_json(json).unwrap();
        assert_eq!(out["transition_count"], json!(1));
        assert_eq!(out["transitions"][0]["left"], json!("clip-2"));
        assert_eq!(out["transitions"][0]["right"], json!("clip-3"));
        assert_eq!(out["transitions"][0]["boundary"], json!(2));
        assert_eq!(out["transitions"][0]["type"], json!("cross-fade"));
        assert!((out["total_duration_secs"].as_f64().unwrap() - 6.0).abs() < 1e-9);
        assert_eq!(out["clips"][2]["start"], json!(0.0));
        assert_eq!(out["clips"][2]["end"], json!(2.0));
        assert_eq!(out["clips"][3]["start"], json!(1.5));
        assert_eq!(out["clips"][3]["end"], json!(3.5));
    }

    #[test]
    fn edit_apply_description_documents_every_command_op() {
        let edit_tool = list_tools()
            .into_iter()
            .find(|t| t.name == "edit_apply")
            .expect("edit_apply tool");
        let desc = edit_tool.description;
        let all_ops = [
            "add_clip",
            "remove_clip",
            "move_clip",
            "move_clip_to_track",
            "place_clip",
            "add_track",
            "rename_track",
            "delete_track",
            "set_track_muted",
            "duplicate_clip",
            "split_clip",
            "set_clip_duration",
            "set_clip_caption",
            "set_clip_volume",
            "set_clip_muted",
            "set_clip_in_point",
            "set_clip_title_style",
            "set_all_clip_durations",
            "set_transition_duration",
            "set_transition_type",
            "add_transition",
            "remove_transition",
            "set_transition_duration_by_ids",
            "set_transition_type_by_ids",
            "remove_transition_by_ids",
            "add_subtitle",
            "remove_subtitle",
            "set_subtitle",
            "set_title",
            "set_aspect",
            "set_fps",
            "set_gap_color",
            "set_title_card_color",
            "set_subtitle_bg_color",
            "set_subtitle_bg_opacity",
            "set_bgm_volume",
            "scale_clips",
            "shift_subtitles",
            "set_bgm",
            "clear_bgm",
            "batch",
        ];
        for op in all_ops {
            assert!(
                desc.contains(op),
                "edit_apply description is missing op `{op}`"
            );
        }
    }

    #[test]
    fn edit_apply_and_plan_render_ep1_24s_workflow() {
        // Start from a minimal 1-clip timeline and build the 5-shot 24s
        // 《萧惊鸿》Ep1 timeline purely through `edit_apply`.
        let seed = r#"{
            "title": "草稿",
            "aspect": "9:16",
            "fps": 30,
            "clips": [{"src": "ep1_s1.mp4", "duration": 2.5}]
        }"#;
        let ops = json!([
            {"op": "set_title", "title": "萧惊鸿-第1集-24s"},
            {"op": "set_clip_volume", "index": 0, "volume": 0.25},
            {"op": "add_clip", "src": "ep1_s2.mp4", "duration": 5.5},
            {"op": "add_clip", "src": "ep1_s3.mp4", "duration": 6.0},
            {"op": "add_clip", "src": "ep1_s4.mp4", "duration": 5.5},
            {"op": "add_clip", "src": "ep1_s5.mp4", "duration": 4.5, "in_point": 3.5, "volume": 0.3},
            {"op": "add_track", "kind": "title", "name": "花字"},
            {
                "op": "add_clip",
                "src": "",
                "duration": 2.5,
                "track": "t1",
                "start": 0,
                "caption": "萧惊鸿 · 第一集",
                "title_style": {"position": "top", "font_size": 76, "outline": 4}
            },
            {
                "op": "add_clip",
                "src": "",
                "duration": 4.0,
                "track": "t1",
                "start": 20.0,
                "caption": "未完待续"
            },
            {
                "op": "set_clip_title_style",
                "index": 6,
                "position": "center",
                "font_size": 88,
                "outline": 4,
                "color": "#FFFFFF",
                "outline_color": "#000000"
            },
            {"op": "add_subtitle", "start": 2.8, "end": 7.8, "text": "你以为，这一剑我真不敢落？"},
            {"op": "add_subtitle", "start": 8.2, "end": 13.8, "text": "萧氏满门血债，今日先讨第一笔。"},
            {"op": "add_subtitle", "start": 14.2, "end": 19.3, "text": "记住我的名字——萧惊鸿。"},
            {"op": "set_bgm", "src": "bgm_loop.mp3", "volume": 0.15}
        ]);
        let edited = edit_apply_json(seed, &ops).unwrap();
        assert_eq!(edited["ok"], json!(true));
        assert!((edited["total_duration_secs"].as_f64().unwrap() - 24.0).abs() < 1e-9);
        assert_eq!(edited["summary"]["clips"][0]["volume"], json!(0.25));
        assert_eq!(edited["summary"]["clips"][4]["in_point"], json!(3.5));

        let new_json = edited["timeline_json"].as_str().unwrap();
        let validated = validate_timeline_json(new_json).unwrap();
        assert_eq!(validated["ok"], json!(true));

        let plan = plan_render_json(new_json, "ep1_24s.mp4").unwrap();
        let argv: Vec<&str> = plan["argv"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let joined = argv.join(" ");
        assert!(
            joined.contains("-stream_loop -1 -i bgm_loop.mp3"),
            "{joined}"
        );
        assert!(joined.contains("trim=start=3.5:duration=4.5"), "{joined}");
        assert!(joined.contains("atrim=start=3.5:duration=4.5"), "{joined}");
        assert!(joined.contains("volume=0.25"), "{joined}");
        assert!(
            joined.contains("amix=inputs=2:normalize=0[aout]"),
            "{joined}"
        );
        assert!(joined.contains("-c:a aac"), "{joined}");
    }
}
