// Timeline JSON 格式（与后端 Rust 结构、Python 原型保持一致，字段名不改）：
// { "agent-cut-project": 1, title, aspect, fps, clips[{src, duration, caption}],
//   transitions[{type, duration}], bgm{src, volume} | null,
//   subtitles[{start, end, text}] }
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

export interface Clip {
  src: string;
  duration: number;
  caption?: string | null;
  /** 未知 clip 字段，解析时收进、序列化时原样写回。 */
  extra?: Record<string, unknown>;
}

export interface Transition {
  type: string;
  duration: number;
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
  clips: Clip[];
  transitions: Transition[];
  bgm: Bgm | null;
  subtitles: Subtitle[];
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

/** 总时长（秒），与后端 Rust 的 total_duration() 公式一致：
 *  clips 之和减去转场重叠（每个转场最多计 1.0 秒，只计前 n-1 个）。 */
export function totalDuration(t: Timeline): number {
  const sum = t.clips.reduce((acc, c) => acc + (Number(c.duration) || 0), 0);
  const overlap = t.transitions
    .slice(0, Math.max(0, t.clips.length - 1))
    .reduce((acc, tr) => acc + Math.min(Number(tr.duration) || 0, 1.0), 0);
  return Math.max(0, sum - overlap);
}

export function formatSecs(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return "—";
  return `${secs.toFixed(1)} 秒`;
}

/** “加到时间线”时新片段的时长（秒）。
 *  probe 带 ffprobe 时长（duration_secs）就用它（须 > 0，
 *  保留 1 位小数）；否则按类型给默认值：视频 5 秒、图片 3 秒。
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
      return Math.round(d * 10) / 10;
    }
  }
  return kind === "video" ? 5 : 3;
}

/** 字幕批量平移：把全部字幕的 start / end 都加 delta 秒（前移传负值）。
 *  返回新数组，不改原数组；结果四舍五入到 0.1 秒（避免浮点尾巴）。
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
  const shifted = subtitles.map((s) => ({
    ...s,
    start: Math.round((s.start + delta) * 10) / 10,
    end: Math.round((s.end + delta) * 10) / 10,
  }));
  const bad = shifted.findIndex((s) => s.start < 0 || s.end > total);
  if (bad >= 0) {
    const s = shifted[bad];
    return {
      ok: false,
      error:
        s.start < 0
          ? `第 ${bad + 1} 条字幕前移后会早于 0 秒，整批未平移。`
          : `第 ${bad + 1} 条字幕后移后会超出总时长 ${total.toFixed(1)} 秒，整批未平移。`,
    };
  }
  return { ok: true, shifted };
}

/** 字幕批量缩放：把全部字幕的 start / end 都乘以 factor（与片段
 *  批量缩放同一倍数），结果四舍五入到 0.1 秒（避免浮点尾巴）。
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
  const scaled = subtitles.map((s) => ({
    ...s,
    start: Math.round(s.start * factor * 10) / 10,
    end: Math.round(s.end * factor * 10) / 10,
  }));
  const bad = scaled.findIndex(
    (s) => s.start < 0 || s.start >= s.end || s.end > total,
  );
  if (bad >= 0) {
    const s = scaled[bad];
    return {
      ok: false,
      error:
        s.start < 0 || s.start >= s.end
          ? `第 ${bad + 1} 条字幕缩放后时间范围无效（${s.start.toFixed(1)}..${s.end.toFixed(1)}），整批未缩放。`
          : `第 ${bad + 1} 条字幕缩放后会超出总时长 ${total.toFixed(1)} 秒，整批未缩放。`,
    };
  }
  return { ok: true, scaled };
}

/** 浏览器预览模式下的本地校验（与后端 Rust validate() 同规则）。
 *  在 Tauri 里优先调 validate_timeline 命令；只有调不到命令时才用它。 */
export function validateLocally(t: Timeline): ValidationResult {
  const errors: string[] = [];
  if (!t.fps || t.fps <= 0) errors.push(`fps 必须大于 0，当前 ${t.fps}`);
  if (t.clips.length === 0) errors.push("timeline 没有片段（clips 为空）");
  t.clips.forEach((c, i) => {
    if (!c.src || !c.src.trim()) errors.push(`片段 ${i + 1} 的 src 为空`);
    if (!Number.isFinite(c.duration) || c.duration <= 0) {
      errors.push(`片段 ${i + 1} 的时长必须大于 0，当前 ${Number.isFinite(c.duration) ? c.duration.toFixed(1) : c.duration}`);
    }
  });
  t.transitions.forEach((tr, i) => {
    if (!isValidTransitionType(tr.type)) {
      errors.push(
        `转场 ${i + 1} 的类型 "${tr.type}" 不支持（可选：cross-fade、fade-black、fade-white、wipe-left、wipe-right、dissolve）`,
      );
    }
    if (!Number.isFinite(tr.duration) || tr.duration <= 0) {
      errors.push(`转场 ${i + 1} 的时长必须大于 0，当前 ${Number.isFinite(tr.duration) ? tr.duration.toFixed(1) : tr.duration}`);
    } else if (i + 1 < t.clips.length) {
      const limit = Math.min(t.clips[i].duration, t.clips[i + 1].duration);
      if (tr.duration >= limit) {
        errors.push(`转场 ${i + 1} 的时长 ${tr.duration.toFixed(1)} 必须小于相邻片段时长（${limit.toFixed(1)}）`);
      }
    }
  });
  if (t.bgm) {
    if (!Number.isFinite(t.bgm.volume) || t.bgm.volume < 0 || t.bgm.volume > 1) {
      errors.push(`bgm 音量必须在 0 到 1 之间，当前 ${t.bgm.volume}`);
    }
    if (!t.bgm.src || !t.bgm.src.trim()) errors.push("bgm 的 src 为空");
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
      errors.push(`字幕 ${i + 1} 的时间范围无效（${s.start.toFixed(1)}..${s.end.toFixed(1)}，总时长 ${total.toFixed(1)} 秒）`);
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
              ? `${i + 1}: ${c.src} (${c.duration.toFixed(1)}s) — ${cap}`
              : `${i + 1}: ${c.src} (${c.duration.toFixed(1)}s)`;
          })
        : [],
  };
}

/** 宽容解析：bgm 数组取第一项；缺失的可选字段补默认值；不改字段名。
 *  版本：缺失 "agent-cut-project" 时按版本 1 加载；版本号不是 1 时
 *  抛错拒绝（请升级应用后再打开）。未知顶层字段与未知 clip 字段收进
 *  `extra`，序列化时原样写回。 */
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
    "clips",
    "transitions",
    "bgm",
    "subtitles",
  ]);
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!KNOWN_TOP.has(k)) extra[k] = v;
  }
  const KNOWN_CLIP = new Set(["src", "duration", "caption"]);

  return {
    "agent-cut-project": PROJECT_FORMAT_VERSION,
    title: typeof obj.title === "string" ? obj.title : "未命名时间线",
    aspect: obj.aspect === "16:9" ? "16:9" : "9:16",
    fps: typeof obj.fps === "number" ? obj.fps : 30,
    clips: clips.map((c) => {
      const clip = c as Record<string, unknown>;
      const clipExtra: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(clip)) {
        if (!KNOWN_CLIP.has(k)) clipExtra[k] = v;
      }
      return {
        src: typeof clip.src === "string" ? clip.src : "",
        duration: typeof clip.duration === "number" ? clip.duration : 0,
        caption:
          typeof clip.caption === "string" ? clip.caption : undefined,
        ...(Object.keys(clipExtra).length > 0 ? { extra: clipExtra } : {}),
      };
    }),
    transitions: transitions.map((tr) => {
      const t = tr as Record<string, unknown>;
      const rawType = typeof t.type === "string" ? t.type : "cross-fade";
      return {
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
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };
}

/** 序列化回 JSON：字段名与后端一致，bgm 写回对象或 null；
 *  顶层先写 "agent-cut-project" 版本号，未知字段（extra）原样写回。 */
export function serializeTimeline(t: Timeline): string {
  const out: Record<string, unknown> = {
    "agent-cut-project": t["agent-cut-project"],
    title: t.title,
    aspect: t.aspect,
    fps: t.fps,
    clips: t.clips.map((c) => ({
      src: c.src,
      duration: c.duration,
      ...(c.caption !== undefined && c.caption !== null ? { caption: c.caption } : {}),
      ...(c.extra ?? {}),
    })),
    transitions: t.transitions,
    bgm: t.bgm,
    subtitles: t.subtitles,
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
  clips: [
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-qingxi-town-vol1-0-72368ec6-b2cd-4805-9754-394568e627ac.webp",
      duration: 3,
      caption: "青溪雪夜",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-shen-qingya-vol1-0-694693cc-8b91-4d4b-b3ed-ed52572c70f0.webp",
      duration: 3,
      caption: "沈青崖，25 岁木匠",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-su-wanqing-vol1-0-b607a15d-c809-4d4b-b3ed-ed52572c70f0.webp",
      duration: 3,
      caption: "苏晚晴，掌心写字",
    },
    {
      src: "/home/hatch/workspace/imagine_media/media-generation-oil-lamp-scene-vol1-0-be57980b-1d33-4992-bea2-f443146d2662.webp",
      duration: 3,
      caption: "油灯下补衣",
    },
  ],
  transitions: [
    { type: "cross-fade", duration: 0.5 },
    { type: "cross-fade", duration: 0.5 },
    { type: "cross-fade", duration: 0.5 },
  ],
  bgm: null,
  subtitles: [
    { start: 0, end: 3, text: "雪夜青溪，一饭收留" },
    { start: 3, end: 6, text: "沈青崖给自己打了一口无钉棺" },
    { start: 6, end: 9, text: "哑妻苏晚晴，掌心写字" },
    { start: 9, end: 10.5, text: "陪故人走完一世" },
  ],
};
