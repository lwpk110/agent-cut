import { previewCache } from "./preview-cache";

// WebKitGTK 无法播放 asset:，各个视频和音轨分别持有自己的短片段。
export const linuxDesktop = "__TAURI_INTERNALS__" in window && /Linux/.test(navigator.userAgent) &&
  !/Android/.test(navigator.userAgent);

export function needsProxy(path: string): boolean {
  return linuxDesktop && /\.(mp4|webm|mov|mkv|m4v)$/i.test(path);
}

const posters = new Map<string, Promise<string>>();
let queue = Promise.resolve();

const cache = previewCache();

interface Preview {
  path: string;
  start: number;
  duration: number;
  audio?: boolean;
  repeat?: boolean;
  pip?: boolean;
  thumbnail?: boolean;
}

export async function segmentUrl(request: Preview, current: () => boolean, preload = false) {
  const { path, start, duration, audio = false, repeat = false, pip = false, thumbnail = false } = request;
  const key = JSON.stringify([path, start, duration, audio, repeat, pip, thumbnail]);
  // 只对需要新启动 FFmpeg 的单帧请求防抖。回看已有帧时直接使用缓存。
  if (!duration && !thumbnail && !cache.has(key)) {
    await new Promise(resolve => window.setTimeout(resolve, 65));
  }
  const data = await cache.get(key, () => encode(request), current, thumbnail ? 2 : preload ? 1 : 0);
  return data && current() ? URL.createObjectURL(data) : "";
}

async function encode({ path, start, duration, audio = false, repeat = false, pip = false, thumbnail = false }: Preview) {
  const { invoke } = await import("@tauri-apps/api/core");
  if (repeat) {
    const probe = await invoke<{ duration_secs: number }>("probe_media", { path });
    if (probe.duration_secs > 0) {
      start %= probe.duration_secs;
      repeat = start + duration > probe.duration_secs;
    }
  }
  const data = await invoke<ArrayBuffer>(audio ? "preview_audio" : "preview_segment", { path, start, duration, repeat, thumbnail, pip });
  const type = audio ? "audio/ogg" : duration ? "video/webm" : "image/jpeg";
  return new Blob([data], { type });
}

export function posterUrl(path: string, start = 0): Promise<string> {
  const key = JSON.stringify([path, start]);
  const existing = posters.get(key);
  if (existing) return existing;
  // 大工程逐个解码缩略图，切换工程后跳过已经失效的请求。
  const result: Promise<string> = queue.then(() => {
    if (posters.get(key) !== result) return "";
    return segmentUrl({ path, start, duration: 0, thumbnail: true }, () => posters.get(key) === result);
  });
  queue = result.then(() => {}, () => { if (posters.get(key) === result) posters.delete(key); });
  posters.set(key, result);
  return result;
}

export function resetPreviewCache() {
  cache.clear();
  for (const entry of posters.values()) {
    void entry.then(url => { if (url) URL.revokeObjectURL(url); }, () => {});
  }
  posters.clear();
}
