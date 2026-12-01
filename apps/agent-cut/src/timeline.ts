// Timeline JSON 格式（与后端 Rust 结构、Python 原型保持一致，字段名不改）：
// { "agent-cut-project": 1, title, aspect, fps,
//   tracks[{id, kind, name, visible, muted}],
//   clips[{src, duration, track, caption}],
//   transitions[{index, type, duration}], bgm{src, volume} | null,
//   subtitles[{start, end, text}] }
//
// 多轨道（P1-3）：时间线有一组轨道（video / audio / title），
// 每个片段写明所在轨道 id。旧文件没有 tracks 时默认一条主视频轨
// （"v1"，名 "V1"），片段没有 track 时默认落主轨；总时长只计主轨
// （第一条 video 轨，否则第一条轨道），叠加轨不拉长总时长；转场
// 只能连同一轨道上相邻的两个片段，跨轨转场校验拒绝。
//
// 转场（PUSH-96：稀疏结构）：每条转场带 `index`——左片段的全局
// 序号，连接片段 `index` 与 `index + 1`；数组位置不再有含义，
// 同轨相邻片段对无论在全局顺序的什么位置都能拥有转场。旧文件
// （稠密数组，条目无 `index`）加载时按数组位置补 `index`，语义
// 不变；保存时一律写出 `index`。
//
// 转场跟随（PUSH-97）：删 / 移 / 复制 / 分割片段时转场按片段对
// 重算边界，而不是留在原边界序号上——删除丢弃涉及被删片段的两
// 条边界、其余平移；移动时转场跟随片段对走，两片段在新顺序里
// 仍同轨相邻时移到新边界，否则丢弃；换轨丢弃涉及该片段的两条
// 边界；复制时副本不带转场，原右边界丢弃、左边界保留、其余 +1；
// 分割时左边界归前一半、右边界归后一半，两半之间不产生新转场。
// `place_clip` 不变：带转场连接的片段仍先拒绝、请先移除转场再落点。
//
// 添加 / 删除转场（PUSH-98）：`addTransition` / `removeTransition`
// 是后端 `AddTransition` / `RemoveTransition` 的前端镜像（只服务
// Tauri 不可用的本地降级）。添加时边界须连接同轨相邻两片段、该
// 边界尚无转场、时长须短于两片段；删除时该边界须已有转场，否则
// 都拒绝、不改时间线。类型缺省为 cross-fade。
//
// 格式版本：顶层 `"agent-cut-project"` 是项目文件格式版本，当前为 1。
// 旧文件缺失该字段时按版本 1 加载；版本号不是 1 时加载直接报错拒绝
// （请升级应用后再打开）。未知字段不丢：未知顶层字段与未知 clip 字段
// 解析时收进 `extra`，序列化时原样写回，新版应用的字段不会被旧版保存丢掉。
//
// 注意：后端 bgm 是单个对象或 null，不是数组。加载时若遇到数组形式
// （旧版写法），取第一项并在序列化时写回对象形式。

/** 当前项目文件格式版本（timeline.json 顶层 "agent-cut-project"）。 */
export const PROJECT_FORMAT_VERSION = 1;

/** 默认（主）视频轨道 id。旧单轨文件没有 tracks、片段没有
 *  track 时都落到这条轨道（与后端 Rust `DEFAULT_TRACK_ID` 一致）。 */
export const DEFAULT_TRACK_ID = "v1";

/** 轨道类型（与后端 Rust `TrackKind` 同步）：video 视频轨、
 *  audio 音频轨、title 标题轨。其他字符串解析时报错拒绝。 */
export type TrackKind = "video" | "audio" | "title";

export function isValidTrackKind(k: string): k is TrackKind {
  return k === "video" || k === "audio" || k === "title";
}

/** `#RRGGBB` 颜色合法当且仅当是 `#` + 6 位 hex（与后端
 *  `is_valid_hex_color` 同规则；PUSH-90 时只叫 gap color，
 *  PUSH-92 起标题卡底色共用同一条规则）。 */
export function isValidHexColor(s: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(s);
}

/** 空白段底色校验：与 `isValidHexColor` 同规则，旧名保留，
 *  供 gap color 各处继续用。 */
export function isValidGapColor(s: string): boolean {
  return isValidHexColor(s);
}

export interface Track {
  id: string;
  kind: TrackKind;
  name?: string;
  visible?: boolean;
  muted?: boolean;
}

/** 默认主轨：旧单轨文件迁移到的那条轨道。 */
export function defaultMainTrack(): Track {
  return { id: DEFAULT_TRACK_ID, kind: "video", name: "V1", visible: true, muted: false };
}

/** 主轨 id：第一条 video 轨，否则第一条轨道，再否则默认 id
 *  （与后端 Rust `main_track_id()` 同规则）。 */
export function mainTrackId(t: Timeline): string {
  return (
    t.tracks.find((tr) => tr.kind === "video")?.id ??
    t.tracks[0]?.id ??
    DEFAULT_TRACK_ID
  );
}

/** 轨道类型中文名（轨道区表头用）。 */
export function trackKindLabel(kind: TrackKind): string {
  return kind === "video" ? "视频" : kind === "audio" ? "音频" : "标题";
}

/** 轨道显示名：有 name 用 name，否则用 id；主轨后标“（主轨）”。 */
export function trackLabel(t: Timeline, tr: Track): string {
  const name = (tr.name ?? "").trim() || tr.id;
  return `${name} · ${trackKindLabel(tr.kind)}${tr.id === mainTrackId(t) ? "（主轨）" : ""}`;
}

/** 新增轨道时建议的 id 与默认名（与后端 Rust `next_track_id`
 *  同规则）：前缀 v / a / t + 最小未用正整数，名取大写前缀 +
 *  同号（V2、A1、T1）；删掉 v2 再新增会复用 v2 而不是跳到 v3。 */
export function suggestTrack(
  t: Timeline,
  kind: TrackKind,
): { id: string; name: string } {
  const prefix = kind === "video" ? "v" : kind === "audio" ? "a" : "t";
  let n = 1;
  while (t.tracks.some((tr) => tr.id === `${prefix}${n}`)) n += 1;
  return { id: `${prefix}${n}`, name: `${prefix.toUpperCase()}${n}` };
}

/** 落点试放的结果。 */
export interface PlaceClipSimulation {
  ok: boolean;
  error?: string;
  /** 落点与原位置相同，不产生改动。 */
  noop?: boolean;
  /** 落到的轨道 id。 */
  track?: string;
  /** 落点后的显式 start（秒）；PUSH-86 起主轨落点也带显式 start。 */
  start?: number | null;
  /** 没有空轨道时需新建的轨道（调用方 append 到 tracks）。 */
  newTrack?: Track;
}

/** 落点试放（与后端 `place_clip` 命令同规则，供浏览器预览降级
 *  用；Tauri 应用内直接发命令走后端 History）。候选轨：首选轨
 *  先试，同种其他轨按时间线顺序再试，都放不下则新建一轨；主轨
 *  也是普通候选轨（PUSH-86：落点带显式 start，空隙渲染为空白
 *  段）；带转场的片段须先移除转场；贴合算放得下。返回落到的轨
 *  道与 start，或拒绝原因；落点与原位置相同返回 noop。 */
export function simulatePlaceClip(
  t: Timeline,
  index: number,
  trackId: string,
  startSecs: number,
): PlaceClipSimulation {
  const clip = t.clips[index];
  if (!clip) return { ok: false, error: `第 ${index + 1} 个片段不存在。` };
  if (!Number.isFinite(startSecs) || startSecs < 0) {
    return { ok: false, error: "落点时间不能为负。" };
  }
  const pref = t.tracks.find((tr) => tr.id === trackId);
  if (!pref) return { ok: false, error: `轨道 ${trackId} 不存在。` };
  const curTrack = clip.track ?? DEFAULT_TRACK_ID;
  // 带转场的片段不能自由落点（与后端 place_clip 同约定，调用方
  // 先移除转场；转场只看同轨邻片）。
  const joinedPrev =
    index > 0 &&
    transitionAt(t, index - 1) !== undefined &&
    (t.clips[index - 1].track ?? DEFAULT_TRACK_ID) === curTrack;
  const joinedNext =
    transitionAt(t, index) !== undefined &&
    index + 1 < t.clips.length &&
    (t.clips[index + 1].track ?? DEFAULT_TRACK_ID) === curTrack;
  if (joinedPrev || joinedNext) {
    return { ok: false, error: `第 ${index + 1} 个片段有转场连接，请先移除转场再落点。` };
  }
  const startMs = secsToMs(startSecs);
  const endMs = startMs + secsToMs(Number(clip.duration) || 0);
  // 每条候选轨都在模拟副本上试：改 track / start 后用
  // trackWindows 算窗口，试不中不留任何痕迹。主轨与别轨同规则
  // （PUSH-86）：带显式 start 试放、重叠算放不下。
  const tryOn = (cand: string): boolean => {
    const sim = JSON.parse(JSON.stringify(t)) as Timeline;
    sim.clips[index].track = cand;
    sim.clips[index].start = startSecs;
    return trackWindows(sim, cand).every(
      (w) => w.index === index || !(startMs < w.endMs && w.startMs < endMs),
    );
  };
  const candidates = [
    trackId,
    ...t.tracks
      .filter((tr) => tr.kind === pref.kind && tr.id !== trackId)
      .map((tr) => tr.id),
  ];
  let landed: string | undefined;
  for (const cand of candidates) {
    if (tryOn(cand)) {
      landed = cand;
      break;
    }
  }
  let newTrack: Track | undefined;
  if (!landed) {
    // 没有空轨道：新建一轨（与 add_track 同 id 规则），空轨一定放得下。
    const suggested = suggestTrack(t, pref.kind);
    newTrack = {
      id: suggested.id,
      kind: pref.kind,
      name: suggested.name,
      visible: true,
      muted: false,
    };
    landed = newTrack.id;
  }
  const resolvedStart: number | null = startSecs;
  if (landed === curTrack && resolvedStart === (clip.start ?? null)) {
    return { ok: true, noop: true, track: landed, start: resolvedStart };
  }
  return {
    ok: true,
    track: landed,
    start: resolvedStart,
    ...(newTrack ? { newTrack } : {}),
  };
}

export interface Clip {
  /** 稳定 id（PUSH-100，稳定 Clip id 方案第一步）：每片段一个；
   *  旧文件缺失时 `parseTimeline` 按位置派生 `clip-{n}`，保存时
   *  恒写出；可选字段——手写时间线对象可以不写，解析后一定有。
   *  转场本轮仍按边界序号认（第二步再改按 id 对认），id 不参与
   *  任何行为。 */
  id?: string;
  src: string;
  duration: number;
  /** 所在轨道 id（缺失时默认主轨 "v1"；须是 tracks 里已有的 id）。 */
  track: string;
  /** 显式开始时间（秒；PUSH-82）：缺失 / null = 顺序放置，从同轨
   *  上一片段结束处起播；有值 = 自由落点在该时间。PUSH-84 起主轨
   *  也接受显式开始时间（空隙渲染为空白段，见 validateLocally）。 */
  start?: number | null;
  caption?: string | null;
  /** 未知 clip 字段，解析时收进、序列化时原样写回。 */
  extra?: Record<string, unknown>;
}

export interface Transition {
  /** 左片段的全局序号：连接片段 `index` 与 `index + 1`
   *  （PUSH-96：稀疏结构，数组位置不再有含义）。 */
  index: number;
  type: string;
  duration: number;
}

/** 按边界找转场：连接片段 `index` 与 `index + 1` 的那条，
 *  没有时返回 undefined（PUSH-96：数组位置不再是边界）。 */
export function transitionAt(t: Timeline, index: number): Transition | undefined {
  return t.transitions.find((tr) => tr.index === index);
}

/** 下一个未用的稳定片段 id（PUSH-100，后端 `Timeline::next_clip_id`
 *  的前端镜像）：`clip-{n}`，n 为已用 `clip-N` 后缀最大值 + 1
 *  （一个没有时为 0），跳过已被占用的 id。新片段（加 / 复制 /
 *  分割出的后一半）用它取 id，绝不复用在用 id。 */
export function nextClipId(t: Timeline): string {
  let n = 0;
  for (const c of t.clips) {
    const m = /^clip-(\d+)$/.exec(c.id ?? "");
    if (m) n = Math.max(n, Number(m[1]) + 1);
  }
  const taken = new Set(t.clips.map((c) => c.id));
  while (taken.has(`clip-${n}`)) n++;
  return `clip-${n}`;
}

/** 转场跟随（PUSH-97）：删 / 移 / 换轨 / 复制 / 分割片段时按
 *  后端 core 同规则重算转场边界（`Timeline::remap_transitions`
 *  的前端镜像）。后端可用时以后端返回的状态为准，这里只服务
 *  Tauri 不可用的本地降级（main.ts 的 fallback 分支）；数组
 *  顺序保持不变，被丢弃的条目直接去掉。Clip 自 PUSH-100 起有
 *  稳定 id，但跟随仍按旧→新位置映射算（第二步再改按 id 对认）。
 *  `followTransitionsOnMove` 的映射按调用时的旧顺序算，必须在
 *  改 clips 之前调用。 */
export function remapTransitions(
  t: Timeline,
  map: (boundary: number) => number | null,
): void {
  const kept: Transition[] = [];
  for (const tr of t.transitions) {
    const next = map(tr.index);
    if (next !== null) kept.push({ ...tr, index: next });
  }
  t.transitions = kept;
}

/** 删除片段：涉及被删片段的两条边界丢弃，其余按删除后位置平移。 */
export function followTransitionsOnRemove(t: Timeline, index: number): void {
  remapTransitions(t, (b) =>
    b === index || (index > 0 && b === index - 1) ? null : b > index ? b - 1 : b,
  );
}

/** 移动片段：转场跟随片段对走——左右两片段在新顺序里仍同轨
 *  相邻时转场移到新边界（两新位置中较小者），否则丢弃。 */
export function followTransitionsOnMove(t: Timeline, index: number, to: number): void {
  const len = t.clips.length;
  const order = t.clips.map((_, i) => i);
  const moved = order.splice(index, 1)[0];
  order.splice(to, 0, moved);
  const newPos = new Array<number>(len).fill(0);
  order.forEach((old, pos) => {
    newPos[old] = pos;
  });
  remapTransitions(t, (b) => {
    if (b + 1 >= len) return null;
    const l = newPos[b];
    const r = newPos[b + 1];
    // 轨道随片段走：比较旧片段对自身的轨道（合法时间线里
    // 有转场的对本就同轨，这里只是按语义守住这条）。
    const leftTrack = t.clips[b].track ?? DEFAULT_TRACK_ID;
    const rightTrack = t.clips[b + 1].track ?? DEFAULT_TRACK_ID;
    if (Math.abs(l - r) === 1 && leftTrack === rightTrack) return Math.min(l, r);
    return null;
  });
}

/** 换轨：丢弃涉及该片段的两条边界（换轨后成跨轨转场），其余不动。 */
export function followTransitionsOnMoveToTrack(t: Timeline, index: number): void {
  remapTransitions(t, (b) =>
    b === index || (index > 0 && b === index - 1) ? null : b,
  );
}

/** 复制片段：副本不带转场——原片段右边界丢弃（原片段与下一
 *  片段不再相邻），左边界保留，其余边界 +1。 */
export function followTransitionsOnDuplicate(t: Timeline, index: number): void {
  remapTransitions(t, (b) => (b === index ? null : b > index ? b + 1 : b));
}

/** 分割片段：左边界归前一半（不动），右边界归后一半（移到
 *  index + 1），两半之间不产生新转场，其余边界 +1。 */
export function followTransitionsOnSplit(t: Timeline, index: number): void {
  remapTransitions(t, (b) => (b >= index ? b + 1 : b));
}

/** 在边界 `index` 上加一条转场（PUSH-98，后端 `AddTransition`
 *  的前端镜像，只服务 Tauri 不可用的本地降级）：合法时写入并
 *  返回 null；非法时不改时间线、返回中文原因。合法条件：边界
 *  连接片段 `index` 与 `index + 1`（须有后一片）、两片段同轨、
 *  该边界尚无转场、类型合法、时长 > 0 且短于两片段。新条目按
 *  边界插进数组（与后端保存顺序一致）。 */
export function addTransition(
  t: Timeline,
  index: number,
  duration: number,
  type: string,
): string | null {
  const left = t.clips[index];
  const right = t.clips[index + 1];
  if (!left || !right) {
    return `边界 ${index} 没有后一片可连接（共 ${t.clips.length} 个片段）`;
  }
  if (transitionAt(t, index) !== undefined) {
    return `边界 ${index} 处已有转场`;
  }
  if ((left.track ?? DEFAULT_TRACK_ID) !== (right.track ?? DEFAULT_TRACK_ID)) {
    return `边界 ${index} 连接的两个片段不在同一轨道`;
  }
  if (!isValidTransitionType(type)) {
    return `转场类型 ${type} 非法`;
  }
  if (!(duration > 0) || duration >= left.duration || duration >= right.duration) {
    return `转场时长必须大于 0 且小于相邻片段时长`;
  }
  t.transitions.push({ index, type, duration });
  t.transitions.sort((a, b) => a.index - b.index);
  return null;
}

/** 删掉边界 `index` 上的转场（PUSH-98，后端 `RemoveTransition`
 *  的前端镜像，只服务 Tauri 不可用的本地降级）：有转场时删掉
 *  并返回 null；没有时不改时间线、返回中文原因。 */
export function removeTransition(t: Timeline, index: number): string | null {
  const pos = t.transitions.findIndex((tr) => tr.index === index);
  if (pos < 0) {
    return `边界 ${index} 处没有转场`;
  }
  t.transitions.splice(pos, 1);
  return null;
}

/** 转场类型（与后端 Rust `TransitionKind` 同步）：
 *  cross-fade 交叉淡化（默认）、fade-black 淡入黑场、fade-white
 *  淡入白场、wipe-left 左擦除、wipe-right 右擦除、dissolve 溶解
 *  （旧版遗留，仍可加载）。旧名单词 `fade` 等同 cross-fade，
 *  解析时归一化；其他字符串加载时保留原值、校验时报错拒绝。 */
export const TRANSITION_TYPES: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: "cross-fade", label: "交叉淡化" },
  { value: "fade-black", label: "淡入黑场" },
  { value: "fade-white", label: "淡入白场" },
  { value: "wipe-left", label: "左擦除" },
  { value: "wipe-right", label: "右擦除" },
  { value: "dissolve", label: "溶解" },
];

export function isValidTransitionType(t: string): boolean {
  return TRANSITION_TYPES.some((o) => o.value === t);
}

/** 旧名单词 `fade` 归一化为 `cross-fade`（与后端 serde alias 一致）。 */
export function normalizeTransitionType(t: string): string {
  return t === "fade" ? "cross-fade" : t;
}

export interface Bgm {
  src: string;
  volume: number;
}

export interface Subtitle {
  start: number;
  end: number;
  text: string;
}

export interface Timeline {
  /** 项目文件格式版本，见文件头注释。 */
  "agent-cut-project": number;
  title: string;
  aspect: "9:16" | "16:9";
  fps: number;
  /** 轨道（至少一条；旧文件缺失时默认一条主视频轨）。 */
  tracks: Track[];
  clips: Clip[];
  transitions: Transition[];
  bgm: Bgm | null;
  subtitles: Subtitle[];
  /** 空白段底色（PUSH-90）：`#RRGGBB`，缺省（旧文件）为黑色。
   *  与后端 Timeline.gap_color 同名字段 `gap_color` 对应。 */
  gapColor?: string;
  /** 标题轨纯文字卡底色（PUSH-92）：`#RRGGBB`，缺省（旧文件）
   *  为无卡片——纯文字标题的字幕直接烧在画面上；设了才给纯文字
   *  标题一张同色全幅底色卡。与后端 Timeline.title_card_color
   *  同名字段 `title_card_color` 对应。 */
  titleCardColor?: string;
  /** 字幕轨底色（PUSH-93）：`#RRGGBB`，缺省（旧文件）为字幕
   *  无底框——字幕直接烧在画面上；设了才给字幕文字加一张同色
   *  不透明底框（ASS `Default` 样式 `BorderStyle=4`）。与后端
   *  Timeline.subtitle_bg_color 同名字段 `subtitle_bg_color`
   *  对应。 */
  subtitleBgColor?: string;
  /** 字幕底框不透明度（PUSH-94）：0–100 的整数百分比，
   *  100 = 完全不透明、0 = 完全透明（底框不可见）；缺省
   *  （旧文件）为完全不透明，与 PUSH-93 行为一致。只在设了
   *  `subtitleBgColor` 时有视觉效果；未设底色时值照存、校验
   *  照常，渲染不用。与后端 Timeline.subtitle_bg_opacity
   *  同名字段 `subtitle_bg_opacity` 对应。 */
  subtitleBgOpacity?: number;
  /** 未知顶层字段，解析时收进、序列化时原样写回。 */
  extra?: Record<string, unknown>;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  total_duration_secs: number | null;
  shot_list: string[];
}

/** Tauri 命令 render_timeline 返回的 ffprobe 校验结果。 */
export interface RenderResult {
  output: string;
  success: boolean;
  duration_secs: number | null;
  width: number | null;
  height: number | null;
  has_audio: boolean;
  ffmpeg_exit_code: number | null;
  error: string | null;
}

/** Tauri 命令 search_media 返回的媒体条目（kind 由后端按扩展名定）。 */
export interface MediaItem {
  path: string;
  kind: "video" | "image" | "audio" | "unknown";
  size_bytes: number | null;
  probe: unknown;
}

/** Tauri 命令 pick_mobile_media 返回的已选文件。 */
export interface PickedMedia {
  display: string;
  is_path: boolean;
}

/** Tauri 命令 copy_mobile_media_to_local 返回的本地副本。 */
export interface LocalCopy {
  local_path: string;
  bytes: number;
}

/** Tauri 命令 add_media_root 返回的索引报告。 */
export interface IndexReport {
  indexed: number;
  total_items: number;
  skipped_roots: string[];
}

/** 前端时间一律按整数毫秒算（与后端 Tick 的 0.1 微秒精度同为整数
 *  时间，只是量级不同：毫秒内不丢精度，JSON 契约仍是十进制秒）。
 *  秒 ⇄ 毫秒只在边界换算：输入秒数先 Math.round 到毫秒，输出
 *  毫秒 / 1000 回秒；f64 求和与 toFixed(1) 四舍五入不再出现，
 *  后端切出的 0.75 秒这类值前端也不再被抹成 0.8 秒。 */
export function secsToMs(secs: number): number {
  return Math.round(secs * 1000);
}

export function msToSecs(ms: number): number {
  return ms / 1000;
}

/** 毫秒格式化为最多 3 位小数的秒数字符串，去尾零（3000 → "3"，750 → "0.75"）。 */
export function formatSecsNum(secs: number): string {
  let text = (secsToMs(secs) / 1000).toFixed(3);
  if (text.includes(".")) text = text.replace(/0+$/, "").replace(/\.$/, "");
  return text;
}

/** 总时长（秒），与后端 Rust 的 total_duration() 公式一致：
 *  主轨最后一个窗口的结束（最后一个主轨片段的 start +
 *  duration）；顺序主轨时等于片段之和减去连接两个主轨片段
 *  的转场重叠（每个转场最多计 1000 毫秒），主轨有空隙时
 *  空隙也计入总时长；叠加轨片段不拉长总时长。求和在
 *  整数毫秒域内做，返回值是毫秒 / 1000（0.1+0.2+0.3 这类
 *  组合不再漂成 0.6000000000000001）。 */
export function totalDuration(t: Timeline): number {
  const main = mainTrackId(t);
  const ends = trackWindows(t, main).map((w) => w.endMs);
  return msToSecs(ends.length === 0 ? 0 : Math.max(...ends));
}

export function formatSecs(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return "—";
  return `${formatSecsNum(secs)} 秒`;
}

/** 一条轨道上各片段的播放窗口（与后端 Rust `track_windows` 同规则，
 *  是“片段在轨上从哪开始”的唯一定义）：有显式 `start` 的片段从
 *  该时间起播，否则从上一片段结束处起播（全局相邻且有转场时减去
 *  转场重叠，最多 1 秒）；窗口 end 是内容结束（start + duration），
 *  转场重叠不扣。时间一律整数毫秒；窗口仍可能重叠（显式 start
 *  落在上一片段结束之前），那是无效时间线，由 validateLocally 拒绝，
 *  这里只算。 */
export interface ClipWindow {
  /** 片段在 clips 里的全局序号。 */
  index: number;
  startMs: number;
  endMs: number;
}

export function trackWindows(t: Timeline, trackId: string): ClipWindow[] {
  const onTrack = t.clips
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => (c.track ?? DEFAULT_TRACK_ID) === trackId);
  const out: ClipWindow[] = [];
  let cursorMs = 0;
  onTrack.forEach(({ c, i }, idx) => {
    const startMs =
      c.start === undefined || c.start === null ? cursorMs : secsToMs(c.start);
    const endMs = startMs + secsToMs(Number(c.duration) || 0);
    out.push({ index: i, startMs, endMs });
    // 游标推到本片段结束处，减去连向同轨下一片段的转场重叠
    // （全局相邻的片段对才有，最多 1 秒；按边界查转场）。
    let overlapMs = 0;
    if (idx + 1 < onTrack.length) {
      const next = onTrack[idx + 1];
      if (next.i === i + 1) {
        const tr = transitionAt(t, i);
        if (tr) overlapMs = Math.min(secsToMs(Number(tr.duration) || 0), 1000);
      }
    }
    cursorMs = endMs - overlapMs;
  });
  return out;
}

/** 短格式（shot_list 用）："0.75s"、"3s"。 */
export function formatSecsShort(secs: number): string {
  if (!Number.isFinite(secs)) return String(secs);
  return `${formatSecsNum(secs)}s`;
}

/** “加到时间线”时新片段的时长（秒）。
 *  probe 带 ffprobe 时长（duration_secs）就用它（须 > 0，
 *  毫秒取整）；否则按类型给默认值：视频 5 秒、图片 3 秒。
 *  音频不作视频片段（请用作 BGM），unknown 无法判断类型，
 *  两者都返回 null，由调用方提示而不是猜一个时长。 */
export function defaultClipDuration(
  kind: "video" | "image" | "audio" | "unknown",
  probe: unknown,
): number | null {
  if (kind === "audio" || kind === "unknown") return null;
  if (probe !== null && typeof probe === "object") {
    const d = (probe as Record<string, unknown>).duration_secs;
    if (typeof d === "number" && Number.isFinite(d) && d > 0) {
      return msToSecs(secsToMs(d));
    }
  }
  return kind === "video" ? 5 : 3;
}

/** 字幕批量平移：把全部字幕的 start / end 都加 delta 秒（前移传负值）。
 *  返回新数组，不改原数组；加减在整数毫秒域内做（0.05 + 0.1 = 0.15，
 *  不再四舍五入到 0.1 秒——后端切出的 0.75 秒字幕平移后仍是 0.75 的倍数）。
 *  整批拒绝、不静默截断：delta 不是有限非零数、没有字幕、平移后
 *  任一条字幕 start < 0 或 end > 总时长时返回 ok:false 并说明原因，
 *  调用方只提示（与批量设置 / 缩放片段时长同一模式）。 */
export function shiftSubtitles(
  subtitles: Subtitle[],
  total: number,
  delta: number,
): { ok: boolean; error?: string; shifted?: Subtitle[] } {
  if (!Number.isFinite(delta) || delta === 0) {
    return { ok: false, error: "请输入大于 0 的平移秒数。" };
  }
  if (subtitles.length === 0) {
    return { ok: false, error: "暂无字幕可平移。" };
  }
  const deltaMs = secsToMs(delta);
  const totalMs = secsToMs(total);
  const shiftedMs = subtitles.map((s) => ({
    startMs: secsToMs(s.start) + deltaMs,
    endMs: secsToMs(s.end) + deltaMs,
  }));
  const bad = shiftedMs.findIndex((s) => s.startMs < 0 || s.endMs > totalMs);
  if (bad >= 0) {
    const s = shiftedMs[bad];
    return {
      ok: false,
      error:
        s.startMs < 0
          ? `第 ${bad + 1} 条字幕前移后会早于 0 秒，整批未平移。`
          : `第 ${bad + 1} 条字幕后移后会超出总时长 ${formatSecs(total)}，整批未平移。`,
    };
  }
  return {
    ok: true,
    shifted: shiftedMs.map((s, i) => ({
      ...subtitles[i],
      start: msToSecs(s.startMs),
      end: msToSecs(s.endMs),
    })),
  };
}

/** 字幕批量缩放：把全部字幕的 start / end 都乘以 factor（与片段
 *  批量缩放同一倍数），乘法在整数毫秒域内做、最近毫秒舍入
 *  （0.75 × 0.5 = 0.375，不再抹成 0.4）。
 *  返回新数组，不改原数组。整批拒绝、不静默截断：factor 不是有
 *  限正数、缩放后任一条字幕 start < 0、start >= end 或 end > 总
 *  时长时返回 ok:false 并说明原因，调用方只提示（与 shiftSubtitles
 *  同一模式；无字幕时返回空数组、ok:true，缩放片段照常进行）。
 *  注意总时长不按倍数变（转场重叠不缩放），所以字幕按倍数缩放
 *  后仍可能越界——越界就整批拒绝，由用户先改字幕或转场。 */
export function scaleSubtitles(
  subtitles: Subtitle[],
  total: number,
  factor: number,
): { ok: boolean; error?: string; scaled?: Subtitle[] } {
  if (!Number.isFinite(factor) || factor <= 0) {
    return { ok: false, error: "请输入大于 0 的缩放倍数。" };
  }
  if (subtitles.length === 0) {
    return { ok: true, scaled: [] };
  }
  const totalMs = secsToMs(total);
  const scaledMs = subtitles.map((s) => ({
    startMs: Math.round(secsToMs(s.start) * factor),
    endMs: Math.round(secsToMs(s.end) * factor),
  }));
  const bad = scaledMs.findIndex(
    (s) => s.startMs < 0 || s.startMs >= s.endMs || s.endMs > totalMs,
  );
  if (bad >= 0) {
    const s = scaledMs[bad];
    return {
      ok: false,
      error:
        s.startMs < 0 || s.startMs >= s.endMs
          ? `第 ${bad + 1} 条字幕缩放后时间范围无效（${formatSecsNum(msToSecs(s.startMs))}..${formatSecsNum(msToSecs(s.endMs))}），整批未缩放。`
          : `第 ${bad + 1} 条字幕缩放后会超出总时长 ${formatSecs(total)}，整批未缩放。`,
    };
  }
  return {
    ok: true,
    scaled: scaledMs.map((s, i) => ({
      ...subtitles[i],
      start: msToSecs(s.startMs),
      end: msToSecs(s.endMs),
    })),
  };
}

/** 浏览器预览模式下的本地校验（与后端 Rust validate() 同规则）。
 *  在 Tauri 里优先调 validate_timeline 命令；只有调不到命令时才用它。 */
export function validateLocally(t: Timeline): ValidationResult {
  const errors: string[] = [];
  if (!t.fps || t.fps <= 0) errors.push(`fps 必须大于 0，当前 ${t.fps}`);
  if (t.clips.length === 0) errors.push("timeline 没有片段（clips 为空）");
  const trackIds = new Set<string>();
  t.tracks.forEach((tr, i) => {
    if (!tr.id) {
      errors.push(`轨道 ${i + 1} 的 id 为空`);
    } else if (trackIds.has(tr.id)) {
      errors.push(`轨道 id "${tr.id}" 重复`);
    } else {
      trackIds.add(tr.id);
    }
    if (!isValidTrackKind(tr.kind)) {
      errors.push(`轨道 ${i + 1}（${tr.id || "?" }）的类型 "${tr.kind}" 不支持（可选：video、audio、title）`);
    }
  });
  t.clips.forEach((c, i) => {
    // 纯文字标题卡：标题轨上的片段 src 可空，但须有 caption（与后端
    // Rust validate() 同规则，PUSH-80）；其他片段 src 仍不能为空。
    const trackId = c.track ?? DEFAULT_TRACK_ID;
    const trackKind = t.tracks.find((tr) => tr.id === trackId)?.kind;
    const textOnlyTitle =
      trackKind === "title" && c.caption != null && c.caption.trim() !== "";
    if ((!c.src || !c.src.trim()) && !textOnlyTitle) {
      errors.push(`片段 ${i + 1} 的 src 为空`);
    }
    if (!Number.isFinite(c.duration) || c.duration <= 0) {
      errors.push(`片段 ${i + 1} 的时长必须大于 0，当前 ${Number.isFinite(c.duration) ? formatSecs(c.duration) : c.duration}`);
    }
    if (!trackIds.has(trackId)) {
      errors.push(`片段 ${i + 1} 的轨道 "${trackId}" 不存在`);
    }
  });
  // 转场（PUSH-96：稀疏结构，每条按 `index` 边界校验；重复边界、
  // 越界、跨轨都拒绝，时长须短于它连接的两个片段）。
  const seenBoundaries = new Set<number>();
  t.transitions.forEach((tr) => {
    const n = tr.index + 1;
    if (!isValidTransitionType(tr.type)) {
      errors.push(
        `转场 ${n} 的类型 "${tr.type}" 不支持（可选：cross-fade、fade-black、fade-white、wipe-left、wipe-right、dissolve）`,
      );
    }
    if (seenBoundaries.has(tr.index)) {
      errors.push(`转场 ${n} 的边界重复（已有另一条转场连接片段 ${n} 与 ${n + 1}）`);
    }
    seenBoundaries.add(tr.index);
    if (!Number.isInteger(tr.index) || tr.index < 0 || tr.index + 1 >= t.clips.length) {
      errors.push(`转场 ${n} 越界：没有片段 ${n + 1} 可连接`);
      return;
    }
    if (!Number.isFinite(tr.duration) || tr.duration <= 0) {
      errors.push(`转场 ${n} 的时长必须大于 0，当前 ${Number.isFinite(tr.duration) ? formatSecs(tr.duration) : tr.duration}`);
    } else {
      const a = t.clips[tr.index].track ?? DEFAULT_TRACK_ID;
      const b = t.clips[tr.index + 1].track ?? DEFAULT_TRACK_ID;
      if (a !== b) {
        errors.push(`转场 ${n} 连接了不同轨道的片段（${a} → ${b}），请先去掉转场再跨轨移动`);
      } else {
        const limit = Math.min(t.clips[tr.index].duration, t.clips[tr.index + 1].duration);
        if (tr.duration >= limit) {
          errors.push(`转场 ${n} 的时长 ${formatSecs(tr.duration)} 必须小于相邻片段时长（${formatSecs(limit)}）`);
        }
      }
    }
  });
  if (t.bgm) {
    if (!Number.isFinite(t.bgm.volume) || t.bgm.volume < 0 || t.bgm.volume > 1) {
      errors.push(`bgm 音量必须在 0 到 1 之间，当前 ${t.bgm.volume}`);
    }
    if (!t.bgm.src || !t.bgm.src.trim()) errors.push("bgm 的 src 为空");
  }
  // 空白段底色（PUSH-90，后端 validate 同规则）：有值时须是
  // `#RRGGBB`，否则渲染时 ffmpeg `color` 源会报错；缺省为黑。
  if (t.gapColor !== undefined && t.gapColor !== null && !isValidGapColor(t.gapColor)) {
    errors.push(`空白段底色 "${t.gapColor}" 必须是 #RRGGBB 格式（如 #1a1a2e）`);
  }
  // 标题卡底色（PUSH-92，后端 validate 同规则）：有值时须是
  // `#RRGGBB`，否则渲染时 ffmpeg `color` 源会报错；缺省为无卡片。
  if (
    t.titleCardColor !== undefined &&
    t.titleCardColor !== null &&
    !isValidHexColor(t.titleCardColor)
  ) {
    errors.push(`标题卡底色 "${t.titleCardColor}" 必须是 #RRGGBB 格式（如 #1a1a2e）`);
  }
  // 字幕底色（PUSH-93，后端 validate 同规则）：有值时须是
  // `#RRGGBB`，否则 ASS 底框颜色非法；缺省为无底框。
  if (
    t.subtitleBgColor !== undefined &&
    t.subtitleBgColor !== null &&
    !isValidHexColor(t.subtitleBgColor)
  ) {
    errors.push(`字幕底色 "${t.subtitleBgColor}" 必须是 #RRGGBB 格式（如 #1a1a2e）`);
  }
  // 字幕底框不透明度（PUSH-94，后端 validate 同规则）：有值
  // 时须是 0–100 的整数；缺省为完全不透明（与 PUSH-93 行为
  // 一致）。未设底色时值照存、只校验，渲染不用。
  if (
    t.subtitleBgOpacity !== undefined &&
    t.subtitleBgOpacity !== null &&
    (!Number.isInteger(t.subtitleBgOpacity) ||
      t.subtitleBgOpacity < 0 ||
      t.subtitleBgOpacity > 100)
  ) {
    errors.push(`字幕底框不透明度 "${t.subtitleBgOpacity}" 必须是 0 到 100 的整数`);
  }
  // 显式开始时间（PUSH-82，后端 validate 同规则；PUSH-84 起
  // 主轨也可自由落点，空隙渲染为空白段）：同轨不能重叠；
  // 转场连入的片段开始时间必须等于顺序位置（上一片段结束
  // − 转场重叠）。
  for (const tr of t.tracks) {
    const windows = trackWindows(t, tr.id);
    for (let idx = 0; idx < windows.length; idx++) {
      const { index: gi, startMs } = windows[idx];
      const clip = t.clips[gi];
      if (clip.start === undefined || clip.start === null) continue;
      if (startMs < 0) {
        errors.push(`片段 ${gi + 1} 的开始时间不能为负（${formatSecsNum(msToSecs(startMs))}）`);
        continue;
      }
      if (idx === 0) continue;
      const prev = windows[idx - 1];
      const tr = prev.index + 1 === gi ? transitionAt(t, prev.index) : undefined;
      if (tr) {
        const overlapMs = Math.min(secsToMs(Number(tr.duration) || 0), 1000);
        const seqPosMs = prev.endMs - overlapMs;
        if (startMs !== seqPosMs) {
          errors.push(
            `转场 ${prev.index + 1} 连接片段 ${gi + 1}，开始时间须等于顺序位置 ${formatSecs(msToSecs(seqPosMs))}，当前 ${formatSecs(msToSecs(startMs))}`,
          );
        }
      } else if (startMs < prev.endMs) {
        errors.push(
          `片段 ${gi + 1} 与同轨上一个片段重叠（开始 ${formatSecs(msToSecs(startMs))}，上一片段 ${formatSecs(msToSecs(prev.endMs))} 结束）`,
        );
      }
    }
  }
  const total = totalDuration(t);
  t.subtitles.forEach((s, i) => {
    if (
      !Number.isFinite(s.start) ||
      !Number.isFinite(s.end) ||
      s.start < 0 ||
      s.start >= s.end ||
      s.end > total
    ) {
      errors.push(`字幕 ${i + 1} 的时间范围无效（${formatSecsNum(s.start)}..${formatSecsNum(s.end)}，总时长 ${formatSecs(total)}）`);
    }
  });
  return {
    ok: errors.length === 0,
    errors,
    total_duration_secs: errors.length === 0 ? total : null,
    shot_list:
      errors.length === 0
        ? t.clips.map((c, i) => {
            const cap = (c.caption ?? "").trim();
            return cap
              ? `${i + 1}: ${c.src} (${formatSecsShort(c.duration)}) — ${cap}`
              : `${i + 1}: ${c.src} (${formatSecsShort(c.duration)})`;
          })
        : [],
  };
}

/** 宽容解析：bgm 数组取第一项；缺失的可选字段补默认值；不改字段名。
 *  版本：缺失 "agent-cut-project" 时按版本 1 加载；版本号不是 1 时
 *  抛错拒绝（请升级应用后再打开）。轨道：缺失 tracks 时默认一条
 *  主视频轨，片段缺失 track 时默认落主轨；轨道类型非法时抛错拒绝。
 *  未知顶层字段与未知 clip 字段收进 `extra`，序列化时原样写回。 */
export function parseTimeline(raw: unknown): Timeline {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("timeline.json 顶层必须是一个对象");
  }
  const obj = raw as Record<string, unknown>;
  const rawVersion = obj["agent-cut-project"];
  if (
    rawVersion !== undefined &&
    (typeof rawVersion !== "number" || rawVersion !== PROJECT_FORMAT_VERSION)
  ) {
    throw new Error(
      `不支持的 agent-cut 项目版本 ${String(rawVersion)}（本版本只支持版本 ${PROJECT_FORMAT_VERSION}），请升级应用后再打开。`,
    );
  }
  const clips = Array.isArray(obj.clips) ? obj.clips : [];
  const transitions = Array.isArray(obj.transitions) ? obj.transitions : [];
  const subtitles = Array.isArray(obj.subtitles) ? obj.subtitles : [];

  // 轨道：缺失或空数组时默认一条主视频轨；未知类型直接报错
  // 拒绝（与后端 serde 解析一致，不静默收进未知轨道）。
  const rawTracks = Array.isArray(obj.tracks) ? obj.tracks : [];
  let tracks: Track[];
  if (rawTracks.length === 0) {
    tracks = [defaultMainTrack()];
  } else {
    tracks = rawTracks.map((tr) => {
      const t = tr as Record<string, unknown>;
      const kind = typeof t.kind === "string" ? t.kind : "video";
      if (!isValidTrackKind(kind)) {
        throw new Error(
          `轨道 "${typeof t.id === "string" ? t.id : "?"}" 的类型 "${kind}" 不支持（可选：video、audio、title）`,
        );
      }
      return {
        id: typeof t.id === "string" && t.id ? t.id : DEFAULT_TRACK_ID,
        kind,
        name: typeof t.name === "string" ? t.name : "",
        visible: typeof t.visible === "boolean" ? t.visible : true,
        muted: typeof t.muted === "boolean" ? t.muted : false,
      };
    });
  }

  let bgm: Bgm | null = null;
  if (Array.isArray(obj.bgm)) {
    bgm = (obj.bgm[0] as Bgm | undefined) ?? null;
  } else if (obj.bgm && typeof obj.bgm === "object") {
    bgm = obj.bgm as Bgm;
  }

  const KNOWN_TOP = new Set([
    "agent-cut-project",
    "title",
    "aspect",
    "fps",
    "tracks",
    "clips",
    "transitions",
    "bgm",
    "subtitles",
    "gap_color",
    "title_card_color",
    "subtitle_bg_color",
    "subtitle_bg_opacity",
  ]);
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!KNOWN_TOP.has(k)) extra[k] = v;
  }
  const KNOWN_CLIP = new Set(["id", "src", "duration", "track", "start", "caption"]);

  // 片段 id（PUSH-100）：有就原样保留，缺失（旧文件）或空串时按
  // 位置派生 `clip-{n}`，跳过已被占用的 id（与后端
  // `assign_missing_clip_ids` 同规则），所以解析后每片段都有 id。
  const parsedClips: Clip[] = clips.map((c) => {
    const clip = c as Record<string, unknown>;
    const clipExtra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(clip)) {
      if (!KNOWN_CLIP.has(k)) clipExtra[k] = v;
    }
    return {
      id: typeof clip.id === "string" && clip.id ? clip.id : undefined,
      src: typeof clip.src === "string" ? clip.src : "",
      duration: typeof clip.duration === "number" ? clip.duration : 0,
      track:
        typeof clip.track === "string" && clip.track
          ? clip.track
          : DEFAULT_TRACK_ID,
      start: typeof clip.start === "number" ? clip.start : undefined,
      caption:
        typeof clip.caption === "string" ? clip.caption : undefined,
      ...(Object.keys(clipExtra).length > 0 ? { extra: clipExtra } : {}),
    };
  });
  {
    const taken = new Set(parsedClips.map((c) => c.id));
    parsedClips.forEach((c, i) => {
      if (c.id) return;
      let n = i;
      while (taken.has(`clip-${n}`)) n++;
      c.id = `clip-${n}`;
      taken.add(c.id);
    });
  }

  return {
    "agent-cut-project": PROJECT_FORMAT_VERSION,
    title: typeof obj.title === "string" ? obj.title : "未命名时间线",
    aspect: obj.aspect === "16:9" ? "16:9" : "9:16",
    fps: typeof obj.fps === "number" ? obj.fps : 30,
    tracks,
    clips: parsedClips,
    transitions: transitions.map((tr, pos) => {
      const t = tr as Record<string, unknown>;
      const rawType = typeof t.type === "string" ? t.type : "cross-fade";
      // 稀疏结构（PUSH-96）：`index` 缺失时按数组位置补——
      // 旧稠密文件就这么读入，语义不变；保存时一律写出 index。
      return {
        index: typeof t.index === "number" ? t.index : pos,
        type: normalizeTransitionType(rawType),
        duration: typeof t.duration === "number" ? t.duration : 0.5,
      };
    }),
    bgm,
    subtitles: subtitles.map((s) => {
      const sub = s as Record<string, unknown>;
      return {
        start: typeof sub.start === "number" ? sub.start : 0,
        end: typeof sub.end === "number" ? sub.end : 0,
        text: typeof sub.text === "string" ? sub.text : "",
      };
    }),
    gapColor: typeof obj.gap_color === "string" ? obj.gap_color : undefined,
    titleCardColor:
      typeof obj.title_card_color === "string" ? obj.title_card_color : undefined,
    subtitleBgColor:
      typeof obj.subtitle_bg_color === "string" ? obj.subtitle_bg_color : undefined,
    subtitleBgOpacity:
      typeof obj.subtitle_bg_opacity === "number" ? obj.subtitle_bg_opacity : undefined,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

/** 序列化回 JSON：字段名与后端一致，bgm 写回对象或 null；
 *  顶层先写 "agent-cut-project" 版本号，轨道与每片段的 track
 *  都写回，未知字段（extra）原样写回。 */
export function serializeTimeline(t: Timeline): string {
  const out: Record<string, unknown> = {
    "agent-cut-project": t["agent-cut-project"],
    title: t.title,
    aspect: t.aspect,
    fps: t.fps,
    tracks: t.tracks,
    clips: t.clips.map((c) => ({
      src: c.src,
      duration: c.duration,
      track: c.track ?? DEFAULT_TRACK_ID,
      ...(c.start !== undefined && c.start !== null ? { start: c.start } : {}),
      ...(c.caption !== undefined && c.caption !== null ? { caption: c.caption } : {}),
      // id 写在最后：与后端 serde 字段顺序一致
      //（src、duration、track、start、caption、id，PUSH-100）。
      ...(c.id ? { id: c.id } : {}),
      ...(c.extra ?? {}),
    })),
    transitions: t.transitions,
    bgm: t.bgm,
    subtitles: t.subtitles,
    ...(t.gapColor !== undefined && t.gapColor !== null
      ? { gap_color: t.gapColor }
      : {}),
    ...(t.titleCardColor !== undefined && t.titleCardColor !== null
      ? { title_card_color: t.titleCardColor }
      : {}),
    ...(t.subtitleBgColor !== undefined && t.subtitleBgColor !== null
      ? { subtitle_bg_color: t.subtitleBgColor }
      : {}),
    ...(t.subtitleBgOpacity !== undefined && t.subtitleBgOpacity !== null
      ? { subtitle_bg_opacity: t.subtitleBgOpacity }
      : {}),
    ...(t.extra ?? {}),
  };
  return JSON.stringify(out, null, 2);
}

/** 内置示例：与 ~/workspace/custom-skills/video-edit/examples/timeline-csjn-test.json
 *  同内容（《长生纪年》第一卷推书视频测试版），src 为示例图片的本地路径，
 *  仅用于界面演示，不联网、不改原文件。 */
export const SAMPLE_TIMELINE: Timeline = {
  "agent-cut-project": PROJECT_FORMAT_VERSION,
  title: "《长生纪年》第一卷推书视频（测试版，10.5 秒）",
  aspect: "9:16",
  fps: 30,
  tracks: [defaultMainTrack()],
  clips: [
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-qingxi-town-vol1-0-72368ec6-b2cd-4805-9754-394568e627ac.webp",
      duration: 3,
      track: "v1",
      caption: "青溪雪夜",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-shen-qingya-vol1-0-694693cc-8b91-4d4b-b3ed-ed52572c70f0.webp",
      duration: 3,
      track: "v1",
      caption: "沈青崖，25 岁木匠",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-su-wanqing-vol1-0-b607a15d-c809-4d4b-b3ed-ed52572c70f0.webp",
      duration: 3,
      track: "v1",
      caption: "苏晚晴，掌心写字",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-oil-lamp-scene-vol1-0-be57980b-1d33-4992-bea2-f443146d2662.webp",
      duration: 3,
      track: "v1",
      caption: "油灯下补衣",
    },
  ],
  transitions: [
    { index: 0, type: "cross-fade", duration: 0.5 },
    { index: 1, type: "cross-fade", duration: 0.5 },
    { index: 2, type: "cross-fade", duration: 0.5 },
  ],
  bgm: null,
  subtitles: [
    { start: 0, end: 3, text: "雪夜青溪，一饭收留" },
    { start: 3, end: 6, text: "沈青崖给自己打了一口无钉棺" },
    { start: 6, end: 9, text: "哑妻苏晚晴，掌心写字" },
    { start: 9, end: 10.5, text: "陪故人走完一世" },
  ],
};
