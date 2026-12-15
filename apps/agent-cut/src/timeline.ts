// Timeline JSON 格式（与后端 Rust 结构、Python 原型保持一致，字段名不改）：
// { "agent-cut-project": 1, title, aspect, fps,
//   tracks[{id, kind, name, visible, muted}],
//   clips[{src, duration, track, caption, id}],
//   transitions[{left, right, type, duration}], bgm{src, volume} | null,
//   subtitles[{start, end, text}] }
//
// 多轨道（P1-3）：时间线有一组轨道（video / audio / title），
// 每个片段写明所在轨道 id。旧文件没有 tracks 时默认一条主视频轨
// （"v1"，名 "V1"），片段没有 track 时默认落主轨；总时长只计主轨
// （第一条 video 轨，否则第一条轨道），叠加轨不拉长总时长；转场
// 只在同一轨道上相邻的两个片段之间生效，跨轨的对只是休眠。
//
// 转场（PUSH-101：按片段 id 对认）：每条转场带 `left` / `right`——
// 左右两片段的稳定 id；只有两片在全局顺序里紧挨着且同轨时转场才
// 生效。旧文件（条目带 `index`、或稠密数组无 `index`）加载时按
// index（缺失时数组位置）找左右两片的 id 派生，`index` 越界时抛
// 错；保存时一律写出 left / right，不写 index。
//
// 转场跟随（PUSH-101）：转场按 id 对自动跟随片段对走——删 / 移 /
// 换轨 / 复制片段时什么都不用重算：暂时不相邻（或跨轨）的对休眠、
// 保留，恢复相邻即恢复；只有删除片段会丢弃涉及它的转场；分割时
// 右边界改认后一半（左边界归前一半），两半之间不产生新转场。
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

/** 缩放的初始值，播放头和拖动共用同一比例。 */
export const PX_PER_SEC = 48;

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
   *  自 PUSH-101 起转场按这 id 对认（`Transition.left` /
   *  `right`），重复 id 加载时重命名去重。 */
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
  /** 源素材入点秒数。旧工程缺省为 0，必须是非负有限数。 */
  in_point?: number;
  /** 原声音轨音量倍率。旧工程缺省为 1，字段省略时沿用该值。 */
  volume?: number;
  /** 静音源素材原声。旧工程缺省为 false。 */
  muted?: boolean;
  /** 标题轨花字样式；未知子字段随对象一并保留。 */
  title_style?: TitleStyle;
  /** 未知 clip 字段，解析时收进、序列化时原样写回。 */
  extra?: Record<string, unknown>;
}

export type TitlePosition = "top" | "center" | "bottom";

/** 与 Rust `TitleStyle` 对齐，同时保留未来版本添加的样式键。 */
export interface TitleStyle {
  position?: TitlePosition;
  font_size?: number;
  outline?: number;
  color?: string;
  outline_color?: string;
  margin_v?: number;
  [key: string]: unknown;
}

export interface Transition {
  /** 左片段的稳定 id、右片段的稳定 id：转场连接这两片
   *  （PUSH-101：按 id 对认，不再按边界序号认）。只有两片在全局
   *  顺序里紧挨着且同轨时转场才生效；暂时不相邻（或跨轨）时转场
   *  休眠——保留在数组里、渲染为硬切，恢复相邻即恢复；只有删掉
   *  其中一片时转场才丢弃。 */
  left: string;
  right: string;
  type: string;
  duration: number;
}

/** 片段 `i` 的稳定 id：有就用，没有（未经 parseTimeline 的手写
 *  对象）时按位置取 `clip-{i}`，与 parseTimeline 的派生规则一致。 */
export function clipIdAt(t: Timeline, i: number): string {
  return t.clips[i]?.id ?? `clip-${i}`;
}

/** id 为 `id` 的片段在 clips 里的全局序号，没有时 undefined。 */
export function clipIndexById(t: Timeline, id: string): number | undefined {
  const i = t.clips.findIndex((_, j) => clipIdAt(t, j) === id);
  return i < 0 ? undefined : i;
}

/** 按边界找转场：连接片段 `index` 与 `index + 1` 的那条，
 *  没有时返回 undefined（PUSH-101：按两片的 id 对解析，
 *  不再按 `tr.index`；休眠的对（暂时不相邻或跨轨）在该边界上
 *  同样能找到——只要两片仍是这条边界的两片）。 */
export function transitionAt(t: Timeline, index: number): Transition | undefined {
  const left = t.clips[index];
  const right = t.clips[index + 1];
  if (!left || !right) return undefined;
  return transitionBetween(t, clipIdAt(t, index), clipIdAt(t, index + 1));
}

/** 按片段 id 对找转场（不论该对当前相邻与否）。 */
export function transitionBetween(
  t: Timeline,
  left: string,
  right: string,
): Transition | undefined {
  return t.transitions.find((tr) => tr.left === left && tr.right === right);
}

/** 转场当前所在的边界：左片段的全局序号（右片段紧跟其后时），
 *  休眠（两片暂时不相邻）时返回 undefined。跨轨但全局相邻的对
 *  仍有边界——界面上能看到、可编辑与删除。 */
export function transitionBoundary(t: Timeline, tr: Transition): number | undefined {
  const li = clipIndexById(t, tr.left);
  const ri = clipIndexById(t, tr.right);
  if (li === undefined || ri === undefined) return undefined;
  return ri === li + 1 ? li : undefined;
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

/** 转场跟随（PUSH-101）：转场按片段 id 对认，不再按边界序号
 *  映射——删 / 移 / 换轨 / 复制片段时转场自动跟随片段对走，休眠
 *  与恢复都不需要重算；这里只剩删除与分割两件事要做（都只服务
 *  Tauri 不可用的本地降级，main.ts 的 fallback 分支；后端可用时
 *  以后端返回的状态为准）。 */

/** 删除片段：涉及被删片段的转场随它丢弃（墓碑规则——删除是唯一
 *  丢弃转场的编辑），其余原样不动。调用方在删 clips 之前调用。 */
export function followTransitionsOnRemove(t: Timeline, index: number): void {
  const id = clipIdAt(t, index);
  t.transitions = t.transitions.filter((tr) => tr.left !== id && tr.right !== id);
}

/** 分割片段：左边界归前一半（不动），右边界改认后一半——原对
 *  `(原片, 下一片)` 的 `left` 改为后一半的新 id `secondId`；两半
 *  之间不产生新转场。调用方先算好 `secondId`（与后端 SplitClip
 *  同规则：`nextClipId(t)`），再调本函数、再插后一半。 */
export function followTransitionsOnSplit(t: Timeline, index: number, secondId: string): void {
  const tr = transitionAt(t, index);
  if (tr) tr.left = secondId;
}

/** 转场时长即时校验（PUSH-103，后端 `validate` 时长规则的前端
 *  镜像）：duration 必须 > 0 且短于它连接的两片中较短一片；非法
 *  时返回中文原因，合法返回 null。原因里带上限的具体秒数
 *  （PUSH-104：`…（上限 2 秒）`，小数去尾零），用户不用自己去
 *  看相邻片段时长。只服务前端即时提示与失焦回滚；真正提交仍走
 *  后端 validate / 本地镜像（`addTransition` /
 *  `setTransitionDurationByIds` 也共用它，规则只有一份）。 */
export function validateTransitionDuration(
  t: Timeline,
  left: string,
  right: string,
  duration: number,
): string | null {
  const li = clipIndexById(t, left);
  const ri = clipIndexById(t, right);
  if (li === undefined || ri === undefined) {
    return `没有连接片段 ${left} → ${right} 的转场`;
  }
  const shorter = Math.min(t.clips[li].duration, t.clips[ri].duration);
  if (!Number.isFinite(duration) || !(duration > 0) || duration >= shorter) {
    return `转场时长必须大于 0 且小于相邻片段时长（上限 ${formatSecsNum(shorter)} 秒）`;
  }
  return null;
}

/** 片段时长即时校验（PUSH-105，后端 `validate` 时长规则的前端
 *  镜像）：duration 必须 > 0；非法时返回中文原因，合法返回 null。
 *  后端对片段时长没有上限（60 秒只是前端微调 / 拖拽的上限），
 *  所以即时规则也只有 > 0 这一条，与 `validateLocally` 一致。
 *  只服务前端即时提示与失焦回滚；真正提交仍走后端 validate /
 *  本地镜像。 */
export function validateClipDuration(duration: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) {
    return "片段时长必须大于 0";
  }
  return null;
}

/** 字幕起止即时校验（PUSH-105，后端 `validate` 字幕规则的前端
 *  镜像）：start 须 ≥ 0、start < end、end ≤ 总时长；非法时返回
 *  具体中文原因（带起止与总时长的秒数），合法返回 null。只服务
 *  前端即时提示与失焦回滚；真正提交仍走后端 validate / 本地镜像。 */
export function validateSubtitleRange(
  start: number,
  end: number,
  total: number,
): string | null {
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return "字幕起止时间必须是数字";
  }
  if (start < 0) {
    return "字幕开始时间不能为负";
  }
  if (start >= end) {
    return `字幕开始时间（${formatSecsNum(start)} 秒）必须小于结束时间（${formatSecsNum(end)} 秒）`;
  }
  if (end > total) {
    return `字幕结束时间（${formatSecsNum(end)} 秒）不能超出总时长（${formatSecs(total)}）`;
  }
  return null;
}

/** 批量改时长即时校验（PUSH-106，`setAllClipDurations` 提交规则
 *  的前端镜像）：输入值须是有限正数；非法时返回中文原因，合法
 *  返回 null。只服务前端即时提示与按钮禁用；真正提交仍走
 *  `setAllClipDurations` 的整批拒绝。 */
export function validateBatchDuration(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) {
    return "批量时长必须大于 0";
  }
  return null;
}

/** 批量缩放即时校验（PUSH-106，`scaleAllClipDurations` 提交规则
 *  的前端镜像）：倍数须是有限正数；缩放后（毫秒取整，与提交时
 *  同算法）任一片段不得变成 0 秒；字幕按同一倍数缩放后不得超出
 *  新总时长（新总时长按转场重叠不缩放算，字幕越界的原因复用
 *  `scaleSubtitles`，带具体秒数）。非法时返回中文原因，合法返
 *  回 null。只服务前端即时提示与按钮禁用；真正提交仍走
 *  `scaleAllClipDurations` 的整批拒绝。 */
export function validateBatchScale(t: Timeline, factor: number): string | null {
  if (!Number.isFinite(factor) || factor <= 0) {
    return "缩放倍数必须大于 0";
  }
  const scaled = t.clips.map((clip) => Math.round(clip.duration * factor * 1000) / 1000);
  const bad = scaled.findIndex((d) => d <= 0);
  if (bad >= 0) {
    return `第 ${bad + 1} 个片段缩放后会变成 0 秒（当前 ${formatSecsNum(t.clips[bad].duration)} 秒 × ${factor} 倍）`;
  }
  // 先算新总时长（转场重叠不缩放），再校验字幕缩放是否越界。
  const nextTotal = totalDuration({
    ...t,
    clips: t.clips.map((clip, i) => ({ ...clip, duration: scaled[i] })),
  });
  const subRes = scaleSubtitles(t.subtitles, nextTotal, factor);
  return subRes.ok ? null : (subRes.error ?? "缩放失败。");
}

/** 字幕批量平移即时校验（PUSH-106，`shiftAllSubtitles` 提交规则
 *  的前端镜像）：secs 须是有限正数，且按 dir 方向平移后全部字幕
 *  仍在 [0, 总时长] 内；非法时返回中文原因（前移早于 0 秒 / 后
 *  移超出总时长，复用 `shiftSubtitles` 的原因、带具体秒数），合
 *  法返回 null。只服务前端即时提示与按钮禁用；真正提交仍走
 *  `shiftAllSubtitles` 的整批拒绝。 */
export function validateSubtitleShift(t: Timeline, secs: number, dir: 1 | -1): string | null {
  if (!Number.isFinite(secs) || secs <= 0) {
    return "请输入大于 0 的平移秒数。";
  }
  const res = shiftSubtitles(t.subtitles, totalDuration(t), dir * secs);
  return res.ok ? null : (res.error ?? "平移失败。");
}

/** 在边界 `index` 上加一条转场（PUSH-98，后端 `AddTransition`
 *  的前端镜像，只服务 Tauri 不可用的本地降级）：合法时写入并
 *  返回 null；非法时不改时间线、返回中文原因。合法条件：边界
 *  连接片段 `index` 与 `index + 1`（须有后一片）、两片段同轨、
 *  该边界尚无转场、类型合法、时长 > 0 且短于两片段。新条目按
 *  左片段位置插进数组（与后端保存顺序一致，PUSH-101 存的是
 *  两片的 id 对）。 */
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
  const durationErr = validateTransitionDuration(
    t,
    clipIdAt(t, index),
    clipIdAt(t, index + 1),
    duration,
  );
  if (durationErr) {
    return durationErr;
  }
  t.transitions.push({ left: clipIdAt(t, index), right: clipIdAt(t, index + 1), type, duration });
  // 按左片段当前位置排序（与后端 AddTransition 同规则），休眠
  // 条目也按左片段位置排。
  const order = t.clips.map((_, i) => clipIdAt(t, i));
  t.transitions.sort((a, b) => {
    const pa = order.indexOf(a.left);
    const pb = order.indexOf(b.left);
    return (pa < 0 ? Number.MAX_SAFE_INTEGER : pa) - (pb < 0 ? Number.MAX_SAFE_INTEGER : pb);
  });
  return null;
}

/** 删掉边界 `index` 上的转场（PUSH-98，后端 `RemoveTransition`
 *  的前端镜像，只服务 Tauri 不可用的本地降级）：有转场时删掉
 *  并返回 null；没有时不改时间线、返回中文原因。 */
export function removeTransition(t: Timeline, index: number): string | null {
  const left = t.clips[index];
  const right = t.clips[index + 1];
  const pos =
    left && right
      ? t.transitions.findIndex(
          (tr) => tr.left === clipIdAt(t, index) && tr.right === clipIdAt(t, index + 1),
        )
      : -1;
  if (pos < 0) {
    return `边界 ${index} 处没有转场`;
  }
  t.transitions.splice(pos, 1);
  return null;
}

/** 按片段 id 对改一条转场的时长（PUSH-102，后端
 *  `SetTransitionDurationByIds` 的前端镜像，只服务 Tauri 不可
 *  用的本地降级）：该对没有转场、时长 ≤ 0 或不短于两片时不改
 *  时间线、返回中文原因。休眠的对没有边界，只能走这条路。 */
export function setTransitionDurationByIds(
  t: Timeline,
  left: string,
  right: string,
  duration: number,
): string | null {
  const tr = transitionBetween(t, left, right);
  if (!tr) {
    return `没有连接片段 ${left} → ${right} 的转场`;
  }
  const durationErr = validateTransitionDuration(t, left, right, duration);
  if (durationErr) {
    return durationErr;
  }
  tr.duration = duration;
  return null;
}

/** 按片段 id 对改一条转场的类型（PUSH-102，后端
 *  `SetTransitionTypeByIds` 的前端镜像，只服务 Tauri 不可用的
 *  本地降级）：该对没有转场或类型非法时不改时间线、返回中文原因。 */
export function setTransitionTypeByIds(
  t: Timeline,
  left: string,
  right: string,
  type: string,
): string | null {
  const tr = transitionBetween(t, left, right);
  if (!tr) {
    return `没有连接片段 ${left} → ${right} 的转场`;
  }
  if (!isValidTransitionType(type)) {
    return `转场类型 ${type} 非法`;
  }
  tr.type = type;
  return null;
}

/** 按片段 id 对删一条转场（PUSH-102，后端
 *  `RemoveTransitionByIds` 的前端镜像，只服务 Tauri 不可用的
 *  本地降级）：有转场时删掉并返回 null；没有时不改时间线、返回
 *  中文原因。休眠的对没有边界，只能走这条路。 */
export function removeTransitionByIds(
  t: Timeline,
  left: string,
  right: string,
): string | null {
  const pos = t.transitions.findIndex((tr) => tr.left === left && tr.right === right);
  if (pos < 0) {
    return `没有连接片段 ${left} → ${right} 的转场`;
  }
  t.transitions.splice(pos, 1);
  return null;
}

/** 转场类型（与后端 Rust `TransitionKind` 同步）：
 *  cross-fade 交叉淡化（默认）、fade-black 淡入黑场、fade-white
 *  淡入白场、wipe-left 左擦除、wipe-right 右擦除、dissolve 逐像素溶解。
 *  旧名单词 `fade` 等同 cross-fade，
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
   *  不透明底框（ASS `Default` 样式 `BorderStyle=4`，每边 12px
   *  内边距，PUSH-112）。与后端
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

/** 所有轨道共享工程时间。转场和极短片段都不能挤开后续的切点。 */
export function laneTimeToX(seconds: number, pxPerSec = PX_PER_SEC) {
  return Math.max(0, seconds) * pxPerSec;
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
export function validateLocally(t: Timeline, draft = false): ValidationResult {
  const errors: string[] = [];
  if (!t.fps || t.fps <= 0) errors.push(`fps 必须大于 0，当前 ${t.fps}`);
  if (!draft && t.clips.length === 0) errors.push("timeline 没有片段（clips 为空）");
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
    const inPoint = c.in_point ?? 0;
    if (!Number.isFinite(inPoint) || inPoint < 0) {
      errors.push(`片段 ${i + 1} 的入点必须是大于或等于 0 的有限秒数，当前 ${inPoint}`);
    }
    if (c.volume !== undefined && (!Number.isFinite(c.volume) || c.volume < 0)) {
      errors.push(`片段 ${i + 1} 的原声音量必须是大于或等于 0 的有限数，当前 ${c.volume}`);
    }
    if (c.title_style) {
      const style = c.title_style as Record<string, unknown>;
      if (style.position !== undefined && !["top", "center", "bottom"].includes(String(style.position))) {
        errors.push(`片段 ${i + 1} 的花字位置必须是 top、center 或 bottom`);
      }
      if (style.font_size !== undefined && (!Number.isInteger(style.font_size) || Number(style.font_size) <= 0)) {
        errors.push(`片段 ${i + 1} 的花字字号必须是大于 0 的整数`);
      }
      if (style.outline !== undefined && (typeof style.outline !== "number" || !Number.isFinite(style.outline) || style.outline < 0)) {
        errors.push(`片段 ${i + 1} 的花字描边宽度必须是大于或等于 0 的有限数`);
      }
      for (const field of ["color", "outline_color"] as const) {
        const value = style[field];
        if (value !== undefined && (typeof value !== "string" || !isValidHexColor(value))) {
          errors.push(`片段 ${i + 1} 的花字颜色必须是 #RRGGBB 格式`);
        }
      }
      if (style.margin_v !== undefined && (!Number.isInteger(style.margin_v) || Number(style.margin_v) < 0)) {
        errors.push(`片段 ${i + 1} 的花字垂直边距必须是大于或等于 0 的整数`);
      }
    }
    if (!trackIds.has(trackId)) {
      errors.push(`片段 ${i + 1} 的轨道 "${trackId}" 不存在`);
    }
  });
  // 转场（PUSH-101：按片段 id 对认；重复 id 对、未知片段、时长
  // 不短于两片都拒绝；暂时不相邻或跨轨的对只是休眠，不拒绝——
  // 时长校验与片段对本身有关，相邻与否都做）。
  const seenPairs = new Set<string>();
  t.transitions.forEach((tr) => {
    const li = clipIndexById(t, tr.left);
    const ri = clipIndexById(t, tr.right);
    const label =
      li !== undefined && ri !== undefined
        ? `转场（片段 ${li + 1} → 片段 ${ri + 1}）`
        : `转场（${tr.left} → ${tr.right}）`;
    if (!isValidTransitionType(tr.type)) {
      errors.push(
        `${label}的类型 "${tr.type}" 不支持（可选：cross-fade、fade-black、fade-white、wipe-left、wipe-right、dissolve）`,
      );
    }
    const pairKey = `${tr.left}→${tr.right}`;
    if (seenPairs.has(pairKey)) {
      errors.push(`${label}重复（已有另一条转场连接同一对片段）`);
    }
    seenPairs.add(pairKey);
    if (li === undefined) {
      errors.push(`转场连接的片段 "${tr.left}" 不存在`);
      return;
    }
    if (ri === undefined) {
      errors.push(`转场连接的片段 "${tr.right}" 不存在`);
      return;
    }
    if (!Number.isFinite(tr.duration) || tr.duration <= 0) {
      errors.push(`${label}的时长必须大于 0，当前 ${Number.isFinite(tr.duration) ? formatSecs(tr.duration) : tr.duration}`);
    } else {
      const limit = Math.min(t.clips[li].duration, t.clips[ri].duration);
      if (tr.duration >= limit) {
        errors.push(`${label}的时长 ${formatSecs(tr.duration)} 必须小于相邻片段时长（${formatSecs(limit)}）`);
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
      (!draft && s.end > total)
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
  const KNOWN_CLIP = new Set([
    "id", "src", "duration", "track", "start", "caption",
    "in_point", "volume", "muted", "title_style",
  ]);

  // 片段 id（PUSH-100 派生、PUSH-101 去重，与后端
  // `assign_missing_clip_ids` 同规则）：有就原样保留，缺失
  // （旧文件）或空串时按位置派生 `clip-{n}`，跳过已被占用的 id
  // （含文件中靠后的显式 id）；重复 id 的后出现者重命名为新的
  // `clip-{n}`（取最大后缀 + 1），第一个出现者保留原 id。加载
  // 永不因重复 id 拒绝旧文件——例外（PUSH-110）：转场用
  // left / right 指了一个重复 id 时无法确定连的是哪一片，
  // 加载直接拒绝，请先改掉文件里的重复 id 再打开；只给 index
  // 的旧转场不受影响，按 index 派生最终 id。所以解析后每片段
  // 都有唯一的 id。
  const parsedClips: Clip[] = clips.map((c, clipIndex) => {
    const clip = c as Record<string, unknown>;
    const clipExtra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(clip)) {
      if (!KNOWN_CLIP.has(k)) clipExtra[k] = v;
    }
    if (clip.in_point !== undefined && typeof clip.in_point !== "number") {
      throw new Error(`片段 ${clipIndex + 1} 的 in_point 必须是数字`);
    }
    if (clip.volume !== undefined && clip.volume !== null && typeof clip.volume !== "number") {
      throw new Error(`片段 ${clipIndex + 1} 的 volume 必须是数字`);
    }
    if (clip.muted !== undefined && typeof clip.muted !== "boolean") {
      throw new Error(`片段 ${clipIndex + 1} 的 muted 必须是布尔值`);
    }
    let titleStyle: TitleStyle | undefined;
    if (clip.title_style !== undefined && clip.title_style !== null) {
      if (typeof clip.title_style !== "object" || Array.isArray(clip.title_style)) {
        throw new Error(`片段 ${clipIndex + 1} 的 title_style 必须是对象`);
      }
      titleStyle = { ...(clip.title_style as Record<string, unknown>) } as TitleStyle;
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
      in_point: typeof clip.in_point === "number" ? clip.in_point : 0,
      volume: typeof clip.volume === "number" ? clip.volume : undefined,
      muted: typeof clip.muted === "boolean" ? clip.muted : false,
      ...(titleStyle ? { title_style: titleStyle } : {}),
      ...(Object.keys(clipExtra).length > 0 ? { extra: clipExtra } : {}),
    };
  });
  // PUSH-110：去重之前先算出原始文件里的重复 id 集合——
  // 转场用 left / right 指其中任一 id 时加载拒绝（见下转场
  // 映射处），而不是重命名后静默改认第一个同 id 片段。
  const duplicateIds = new Set<string>();
  {
    const counts = new Map<string, number>();
    for (const c of parsedClips) {
      if (!c.id) continue;
      counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
    }
    for (const [id, n] of counts) {
      if (n > 1) duplicateIds.add(id);
    }
  }
  {
    const taken = new Set(parsedClips.map((c) => c.id).filter((id) => id));
    const seen = new Set<string>();
    const freshId = (): string => {
      let n = 0;
      for (const id of taken) {
        const m = /^clip-(\d+)$/.exec(id ?? "");
        if (m) n = Math.max(n, Number(m[1]) + 1);
      }
      while (taken.has(`clip-${n}`)) n++;
      return `clip-${n}`;
    };
    parsedClips.forEach((c, i) => {
      if (!c.id) {
        let n = i;
        while (taken.has(`clip-${n}`)) n++;
        c.id = `clip-${n}`;
        taken.add(c.id);
        seen.add(c.id);
        return;
      }
      if (seen.has(c.id)) {
        // 重复 id：重命名这次出现（第一个出现者保留原 id）。
        c.id = freshId();
        taken.add(c.id);
        seen.add(c.id);
        return;
      }
      seen.add(c.id);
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
      const duration = typeof t.duration === "number" ? t.duration : 0.5;
      // PUSH-101：新文件写 `left` / `right`（两片的稳定 id），原
      // 样保留；旧文件写 `index`（PUSH-96..100）或什么都不写（稠
      // 密文件），按 index（缺失时数组位置）找左右两片的 id 派生
      // ——片段 id 已在上面派生 / 去重好，转场一定指向最终的 id。
      // `index` 越界、只给一边 id、left / right 指重复 id
      // （PUSH-110）时抛错（与后端 `from_json` 拒绝一致）；
      // 保存时一律写 left / right，不写 index。
      const left = typeof t.left === "string" ? t.left : undefined;
      const right = typeof t.right === "string" ? t.right : undefined;
      if (left !== undefined || right !== undefined) {
        if (left === undefined || right === undefined) {
          throw new Error("转场必须同时给出 left 与 right，或给出 index。");
        }
        // PUSH-110：转场指了一个重复 id——无法确定连的是哪一
        // 片，加载拒绝（与后端 `from_json` 拒绝一致）；只给
        // index 的旧转场走下面分支，按最终 id 派生，不受影响。
        const ambiguous = duplicateIds.has(left) ? left : duplicateIds.has(right) ? right : undefined;
        if (ambiguous !== undefined) {
          throw new Error(
            `转场指向的片段 id "${ambiguous}" 在文件里出现了多次，请先把重复的片段 id 改掉再打开。`,
          );
        }
        return { left, right, type: normalizeTransitionType(rawType), duration };
      }
      const idx = typeof t.index === "number" ? t.index : pos;
      if (!Number.isInteger(idx) || idx < 0 || idx + 1 >= parsedClips.length) {
        throw new Error(`转场 ${idx + 1} 越界：没有片段 ${idx + 2} 可连接。`);
      }
      return {
        left: parsedClips[idx].id as string,
        right: parsedClips[idx + 1].id as string,
        type: normalizeTransitionType(rawType),
        duration,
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
    // 未知顶层字段先写，确保不会遮住新版本编辑器维护的已知字段。
    ...(t.extra ?? {}),
    "agent-cut-project": t["agent-cut-project"],
    title: t.title,
    aspect: t.aspect,
    fps: t.fps,
    tracks: t.tracks,
    clips: t.clips.map((c) => ({
      // 老版本的 extra 可能含有本版本新认识的字段，先过滤再铺开，
      // 否则字段被设为 false 或清空时会从 extra 中意外复活。
      ...Object.fromEntries(
        Object.entries(c.extra ?? {}).filter(([key]) =>
          !["id", "src", "duration", "track", "start", "caption", "in_point", "volume", "muted", "title_style"].includes(key),
        ),
      ),
      src: c.src,
      duration: c.duration,
      track: c.track ?? DEFAULT_TRACK_ID,
      ...(c.start !== undefined && c.start !== null ? { start: c.start } : {}),
      ...(c.in_point !== undefined && c.in_point !== 0 ? { in_point: c.in_point } : {}),
      ...(c.volume !== undefined && c.volume !== null ? { volume: c.volume } : {}),
      ...(c.muted ? { muted: true } : {}),
      ...(c.caption !== undefined && c.caption !== null ? { caption: c.caption } : {}),
      ...(c.title_style !== undefined && c.title_style !== null
        ? { title_style: c.title_style }
        : {}),
      // id 保持在已知字段末尾，与后端 serde 字段顺序相近。
      ...(c.id ? { id: c.id } : {}),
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
  };
  return JSON.stringify(out, null, 2);
}

/** 示例画面随前端离线分发，桌面端用资源目录中的绝对路径渲染。 */
export const SAMPLE_TIMELINE: Timeline = {
  "agent-cut-project": PROJECT_FORMAT_VERSION,
  title: "山海之间",
  aspect: "16:9",
  fps: 30,
  tracks: [defaultMainTrack()],
  clips: [
    {
      id: "clip-0",
      src: "/sample/01.webp",
      duration: 3,
      track: "v1",
      caption: "晨光初照",
    },
    {
      id: "clip-1",
      src: "/sample/02.webp",
      duration: 3,
      track: "v1",
      caption: "海岬灯塔",
    },
    {
      id: "clip-2",
      src: "/sample/03.webp",
      duration: 3,
      track: "v1",
      caption: "落日归帆",
    },
    {
      id: "clip-3",
      src: "/sample/04.webp",
      duration: 3,
      track: "v1",
      caption: "月下泊岸",
    },
  ],
  transitions: [
    { left: "clip-0", right: "clip-1", type: "cross-fade", duration: 0.5 },
    { left: "clip-1", right: "clip-2", type: "cross-fade", duration: 0.5 },
    { left: "clip-2", right: "clip-3", type: "cross-fade", duration: 0.5 },
  ],
  bgm: null,
  subtitles: [
    { start: 0, end: 3, text: "清晨，风从山那边来" },
    { start: 3, end: 6, text: "沿着海岸，一路向南" },
    { start: 6, end: 9, text: "太阳快要落进海里" },
    { start: 9, end: 10.5, text: "今晚，就在这里停泊" },
  ],
};
