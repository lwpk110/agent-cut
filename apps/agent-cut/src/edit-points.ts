import {
  followTransitionsOnSplit, nextClipId, secsToMs, trackWindows, transitionAt,
  type Clip, type ClipWindow, type Timeline,
} from "./timeline";

// 播放头、拖动量使用整数毫秒。对素材入点做增量运算时保留旧工程的亚毫秒精度。
const seconds = (n: number) => Math.round(n * 1e7) / 1e7;
const hasSourceTime = (c: Clip) => !!c.src.trim() && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(c.src);

export function clipWindow(t: Timeline, index: number) {
  const clip = t.clips[index];
  return clip && trackWindows(t, clip.track).find(w => w.index === index);
}

export function splitOffset(t: Timeline, index: number, window: ClipWindow | undefined, time: number) {
  if (!window || time <= window.startMs || time >= window.endMs) return null;
  const offset = time - window.startMs;
  // 切点不能破坏原有转场需要的素材长度。
  const track = t.clips[index].track;
  const before = t.clips[index - 1]?.track === track ? transitionAt(t, index - 1)?.duration ?? 0 : 0;
  const after = t.clips[index + 1]?.track === track ? transitionAt(t, index)?.duration ?? 0 : 0;
  return offset > secsToMs(before) && window.endMs - time > secsToMs(after) ? offset / 1000 : null;
}

export function splitLocal(t: Timeline, index: number, offset: number) {
  const clip = t.clips[index];
  const secondId = nextClipId(t);
  followTransitionsOnSplit(t, index, secondId);
  t.clips.splice(index + 1, 0, {
    ...clip,
    id: secondId,
    duration: seconds(clip.duration - offset),
    in_point: hasSourceTime(clip) ? seconds((clip.in_point ?? 0) + offset) : clip.in_point,
    start: undefined,
  });
  clip.duration = offset;
}

export function trimStartLocal(clip: Clip, startMs: number, offsetMs: number) {
  clip.start = (startMs + offsetMs) / 1000;
  clip.duration = seconds(clip.duration - offsetMs / 1000);
  if (hasSourceTime(clip)) clip.in_point = seconds((clip.in_point ?? 0) + offsetMs / 1000);
}

export function earliestStartMs(t: Timeline, index: number) {
  const clip = t.clips[index];
  const windows = trackWindows(t, clip.track);
  const i = windows.findIndex(w => w.index === index);
  const sourceLimit = hasSourceTime(clip) ? windows[i].startMs - secsToMs(clip.in_point ?? 0) : 0;
  return Math.max(0, sourceLimit, windows[i - 1]?.endMs ?? 0);
}

// 每次从帧号推导毫秒，避免 30 fps 下反复累加 33ms 带来的误差。
export function stepTime(ms: number, fps: number, direction: -1 | 1) {
  const frame = ms * fps / 1000;
  const nearest = Math.round(frame);
  const atFrame = Math.round(nearest * 1000 / fps) === ms;
  const next = atFrame ? nearest + direction : direction < 0 ? Math.floor(frame) : Math.ceil(frame);
  return Math.round(next * 1000 / fps);
}
