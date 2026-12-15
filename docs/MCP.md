# MCP 参考

无参数启动 `agent-cut-mcp` 时提供下列八个离线工具，渲染前需要确认。用 `--automation` 启动时只提供 [平台配音、语义选镜与自动剪辑工具](MCP-AUTOMATION.md)，另加 `--bailian` 才会启用云端语音服务。

平台模式开放七个工具。`index_media` 负责增量建库，`match_media` 预览选镜，`produce_video` 按整篇文案自动编排并导出，`compose_video` 兼容直接传素材和命名库。`create_voice` 与 `synthesize_speech` 分别创建音色和合成旁白，`job_status` 查询任务。入库、选镜和已有旁白的成片可完全离线运行。

给 `produce_video` 传 `media_dir` 会递归刷新该目录，传 `library_id` 则直接查询已有快照。素材不足时在配音前返回 `director.gaps`。详见[调用示例](MCP-AUTOMATION.md)和 [ADR-001](decisions/ADR-001-local-scene-library.md)。

实现位于 `crates/agent-cut-mcp/`。两个模式共用 `src/server.rs` 的 stdio 分发器，工具表分别位于 `src/lib.rs` 和 `src/automation/schema.rs`。时间线模型见 [TIMELINE.md](TIMELINE.md)。

## 八个工具

| 工具 | 做什么 | 关键参数 | 安全要点 |
| --- | --- | --- | --- |
| `validate_timeline` | 校验时间线 JSON 是否合法 | `timeline`（JSON 文本） | 只校验，不渲染、不写文件。返回是否通过、总时长与分镜列表。 |
| `plan_render` | 规划渲染，返回 ffmpeg 命令行参数 | `timeline`、`output`（本地输出路径，如 `out.mp4`） | 只规划，不执行 ffmpeg、不写文件。 |
| `render` | 执行渲染 | `timeline`、`output`、`confirm`（必须为 `true`） | **必须先调 `plan_render`、把分镜、参数与输出路径展示给用户并得到明确确认，再调本工具且 `confirm=true`；`confirm=false` 或缺失时不执行任何操作。** 跑本地 ffmpeg，跑完用 ffprobe 校验并返回结果。 |
| `search_media` | 在本地媒体索引中按文件名子串搜索，可按类型过滤 | `query`（空字符串返回全部已索引条目）、`kind?` | 只查本地；空索引返回空列表。索引只含用户用 `add_media_root` 明确添加过的文件夹。 |
| `add_media_root` | 把一个本地文件夹加入媒体索引 | `path`（必须存在且为目录） | 递归扫描其中的视频 / 图片 / 音频文件（按扩展名识别），重复添加不重复索引。只扫用户明确给出的文件夹。 |
| `add_media_file` | 把单个本地文件加入媒体索引 | `path`（必须存在且为文件） | 按扩展名识别为视频 / 图片 / 音频；重复添加返回已索引条目不重复。非媒体文件报错，不静默跳过。 |
| `edit_apply` | 批量编辑时间线（见下） | `timeline`、`operations`（操作数组） | 只改内存里的时间线，不写文件、不渲染。 |
| `timeline_read` | 读时间线的紧凑摘要 | `timeline` | 只读。先解析并校验，非法时间线直接报错，不返回局部摘要。 |

stdio 集成测试（`src/lib.rs` 末尾 + `src/server.rs`）覆盖握手、
`tools/list` 与各工具调用。

## `edit_apply`：批量编辑，原子批处理

一次传入多个操作，按顺序执行，一批算一步。解析 `timeline` 与
`operations`（整个数组包成一个 `Command::Batch`），在副本上
先校验、通过后才换入；任一操作失败或最终校验不通过时**整批不做、
原时间线不变**，不静默截断或修正。嵌套的
`{"op": "batch", "commands": [...]}` 展平进同一原子单元。
空操作数组不做任何事，返回原时间线。

成功返回 `{"ok": true, "applied": …, "timeline_json": …,
"total_duration_secs": …, "summary": …}`，其中 `timeline_json`
是新时间线（未知字段保留、格式版本不变），`summary` 是
`timeline_summary` 的结果。

### 操作表（`op` 字段，序号均为 0 起）

| op | 参数 | 说明 |
| --- | --- | --- |
| `add_clip` | `src`, `duration`, `caption?` | 加片段到末尾。 |
| `remove_clip` | `index` | 删片段；转场按 id 对跟随（PUSH-101）：涉及被删片段的转场丢弃、其余原样不动。 |
| `move_clip` | `index`, `to` | 片段换位；转场按 id 对跟随（PUSH-101）：一个都不丢，暂时不相邻的休眠、恢复相邻即恢复。 |
| `move_clip_to_track` | `index`, `track` | 移到指定轨道 id；目标轨道必须存在；换轨不丢转场，跨轨的对休眠、移回即恢复（PUSH-101）；移到当前轨道无操作。 |
| `place_clip` | `index`, `track`, `start` | 放到某轨道某时间点；首选轨道放不下时自动换到同种空轨道，都没有则新建一轨；主轨也可落点，空隙渲染为空白段；带转场的片段先移除转场。详见 [TIMELINE.md](TIMELINE.md)。 |
| `add_track` | `kind`, `name?` | 新增空轨道，`kind` 为 `video` / `audio` / `title`；id 按 `v` / `a` / `t` + 最小未用序号自动编，`name` 不给时默认 `V2` / `A1` 这类。 |
| `rename_track` | `track`, `name` | 轨道改名，空名拒绝。 |
| `delete_track` | `track` | 删轨道；主轨与有片段的轨道删不掉。 |
| `duplicate_clip` | `index` | 复制片段（新片段不继承显式 `start`）；副本不带转场，原片段的转场原样保留、暂时不相邻的休眠、删掉副本即恢复（PUSH-101）。 |
| `split_clip_at` | `index`, `offset` | 按片段内偏移秒数切分，音视频的后一段沿用原入点加偏移。切点必须严格位于片段内并留足转场时长。 |
| `trim_clip_start` | `index`, `offset` | 按秒调整左边缘，保持工程出点不变。正数裁去，负数恢复，不能与前片重叠或越过素材开头。 |
| `split_clip` | `index` | 中点切两段（新片段不继承显式 `start`）；左边界归前一半、右边界改认后一半（新 id），两半之间不产生新转场（PUSH-101）。 |
| `set_clip_duration` | `index`, `duration` | 改单个片段时长。 |
| `set_all_clip_durations` | `duration` | 全部片段设为同一时长。 |
| `set_clip_caption` | `index`, `caption` | 改片段文案（`null` 清空）。 |
| `set_transition_duration` | `index`, `duration` | 改转场时长；`index` 是转场所在的边界（左片段全局序号），该边界没有转场时拒绝。 |
| `set_transition_type` | `index`, `type` | 转场类型：`cross-fade`、`fade-black`、`fade-white`、`wipe-left`、`wipe-right`、`dissolve`；`fade` 等同 `cross-fade`；`index` 是边界，同上。 |
| `add_transition` | `index`, `duration`, `type?` | 在边界上新建转场；两片段须同轨相邻、该边界尚无转场，时长须短于两片段；`type` 缺省为 `cross-fade`；`index` 是边界，同上。 |
| `remove_transition` | `index` | 删掉边界上的转场；该边界没有转场时拒绝。 |
| `set_transition_duration_by_ids` | `left`, `right`, `duration` | 按片段 id 对改转场时长（PUSH-102）：专供没有边界的休眠转场；该 id 对没有转场时拒绝，时长须短于两片段。 |
| `set_transition_type_by_ids` | `left`, `right`, `type` | 按片段 id 对改转场类型（PUSH-102）：专供没有边界的休眠转场；类型同 `set_transition_type`，该 id 对没有转场时拒绝。 |
| `remove_transition_by_ids` | `left`, `right` | 按片段 id 对删转场（PUSH-102）：专供没有边界的休眠转场；该 id 对没有转场时拒绝。 |
| `scale_clips` | `factor` | 片段与字幕同倍数缩放。 |
| `shift_subtitles` | `seconds` | 全部字幕整体平移。 |
| `add_subtitle` | `start`, `end`, `text` | 加字幕。 |
| `remove_subtitle` | `index` | 删字幕。 |
| `set_subtitle` | `index`, `start?`, `end?`, `text?` | 改字幕。 |
| `set_title` | `title` | 改标题。 |
| `set_aspect` | `aspect` | 改画幅（`"9:16"` / `"16:9"`）。 |
| `set_fps` | `fps` | 改帧率。 |
| `set_gap_color` | `color` | 改空白段底色（`#RRGGBB`，`null` 恢复黑色）；非法颜色拒绝。 |
| `set_title_card_color` | `color` | 改标题卡底色（`#RRGGBB`，`null` 清除、纯文字标题回到无卡片）；非法颜色拒绝。 |
| `set_subtitle_bg_color` | `color` | 改字幕底色（`#RRGGBB`，`null` 清除、字幕回到无底框）；非法颜色拒绝。 |
| `set_subtitle_bg_opacity` | `opacity` | 改字幕底框不透明度（0–100 的整数，100 = 完全不透明、0 = 完全透明；`null` 清除、回到完全不透明）；只在设了字幕底色时有视觉效果；超范围拒绝。 |
| `set_bgm` | `src`, `volume?` | 设 BGM。 |
| `set_bgm_volume` | `volume` | 只改 BGM 音量。 |
| `clear_bgm` | — | 清 BGM。 |
| `batch` | `commands` | 嵌套批量，展平进同一原子单元。 |

操作名与参数和 `crates/agent-cut-core/src/command.rs` 的
`Command` 枚举一一对应（`#[serde(tag = "op")]`）；加新操作先加
core 命令，再同步这里的表与工具描述。

## `timeline_summary`：紧凑摘要

`timeline_read` 与 `edit_apply` 成功时返回的 `summary`，字段：

- `ok`、`title`、`aspect`、`fps`、`clip_count`、
  `total_duration_secs`（`total_duration()` 的秒数）、
  `transition_count`、`subtitle_count`、`bgm`（`{src, volume}` 或 null）。
- `clips[]`：每片 `{index, track, src, duration, start, end, caption}`。
  `start` / `end` 是该片段在它所在轨道上的真实窗口（`track_windows`
  的结果，PUSH-95）：显式 `start`、主轨空隙、叠加轨位置都如实
  反映；单轨顺序时间线与旧算法数值相同。
- `transitions[]`：每转场 `{left, right, boundary, type, duration}`（PUSH-101：按片段 id 对认；`boundary` 是当前边界序号，休眠的对为 null）。

摘要故意不含字幕文本与未知字段，省 context。
