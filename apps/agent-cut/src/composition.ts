import { mainTrackId, trackWindows, transitionAt, type ClipWindow, type Timeline, type Track } from "./timeline";

export type Role = "base" | "video" | "audio" | "title" | "music";

export interface Layer {
  key: string;
  index: number;
  role: Role;
  src: string;
  order: number;
  start: number;
  end: number;
  input: number;
  gain: number;
  effect?: { start: number; end: number; type: string; incoming: boolean };
}

interface Lane {
  track: Track;
  role: Role;
  windows: ClipWindow[];
  sorted: boolean;
}

function upperBound<T>(items: T[], at: number, time: (item: T) => number) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (time(items[mid]) <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// 草稿可有乱序和非法重叠，只有起止时间均有序的轨道才做二分查找。
function visible({ windows, sorted }: Lane, at: number) {
  if (!sorted) return windows.filter(w => w.startMs <= at && at < w.endMs);
  const first = upperBound(windows, at, w => w.endMs);
  let last = first;
  while (last < windows.length && windows[last].startMs <= at) last++;
  return windows.slice(first, last);
}

export function compositor(t: Timeline) {
  const main = mainTrackId(t);
  const lanes: Lane[] = [];
  const cuts = new Set<number>();
  const starts = new Set<number>();
  for (const track of t.tracks) {
    const role = track.id === main ? "base" : track.kind;
    if ((role === "audio" && track.muted) || (role !== "audio" && track.visible === false)) continue;
    const windows = trackWindows(t, track.id);
    const sorted = windows.every((w, i) => !i ||
      (w.startMs >= windows[i - 1].startMs && w.endMs >= windows[i - 1].endMs));
    lanes.push({ track, role, windows, sorted });
    for (const w of windows) {
      if (t.clips[w.index].src) starts.add(w.startMs);
      cuts.add(w.startMs);
      cuts.add(w.endMs);
    }
  }
  // 绘制顺序固定，与异步解码完成顺序、从哪个方向进入剪口无关。
  const rank = { base: 0, video: 1, title: 2, audio: 3, music: 4 };
  lanes.sort((a, b) => rank[a.role] - rank[b.role]);
  const boundaries = [...cuts].sort((a, b) => a - b);

  const entries = [...starts].sort((a, b) => a - b);

  function scene(at: number, total: number, playing: boolean) {
    const layers: Layer[] = [];
    for (const lane of lanes) {
      const { role, track } = lane;
      if (role === "audio" && !playing) continue;
      const active = visible(lane, at);
      for (const w of active) {
        const clip = t.clips[w.index];
        const layer: Layer = {
          key: "clip-" + w.index, index: w.index, role, src: clip.src,
          order: layers.length, start: w.startMs, end: Math.min(total, w.endMs),
          input: clip.in_point ?? 0, gain: track.muted || clip.muted || role === "title" ? 0 : clip.volume ?? 1,
        };
        const left = active[0], right = active[1];
        const tr = right && right.index === left.index + 1 && transitionAt(t, left.index);
        if (tr) layer.effect = { start: right.startMs, end: left.endMs, type: tr.type, incoming: w === right };
        layers.push(layer);
      }
    }
    if (playing && t.bgm) {
      layers.push({ key: "bgm", role: "music", index: -1, src: t.bgm.src, order: layers.length,
        start: 0, end: total, input: 0, gain: t.bgm.volume });
    }
    return {
      layers, until: boundaries[upperBound(boundaries, at, n => n)] ?? total,
      nextStart: entries[upperBound(entries, at, n => n)] ?? total,
    };
  }
  return { scene };
}

export function mix(layer: Layer, ms: number) {
  const effect = layer.effect;
  let opacity = 1, gain = 1, clip = "", filter = "";
  let dissolve: number | undefined;
  if (effect) {
    const progress = Math.max(0, Math.min(1, (ms - effect.start) / (effect.end - effect.start)));
    gain = effect.incoming ? progress : 1 - progress;
    if (effect.type === "fade-black" || effect.type === "fade-white") {
      const fade = Math.abs(progress * 2 - 1);
      // 对本层做亮度变换，画中画淡入黑白时不能遮挡它后面的主画面。
      filter = effect.type === "fade-white" ? `invert(1) brightness(${fade}) invert(1)` : `brightness(${fade})`;
      opacity = Number(effect.incoming === (progress >= 0.5));
    } else if (effect.incoming && effect.type === "dissolve") {
      dissolve = progress;
      opacity = 0;
    } else if (effect.incoming) {
      const inset = (1 - progress) * 100 + "%";
      if (effect.type === "wipe-left") clip = `inset(0 0 0 ${inset})`;
      else if (effect.type === "wipe-right") clip = `inset(0 ${inset} 0 0)`;
      else opacity = progress;
    }
  }
  return { opacity: String(opacity), gain, clip, filter, dissolve };
}
