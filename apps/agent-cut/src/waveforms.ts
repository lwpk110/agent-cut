import { browserDuration } from "./project-media";
import type { Timeline } from "./timeline";

const native = "__TAURI_INTERNALS__" in window;
const rate = 200;
const tile = 60 * rate;
const media = /\.(mp4|m4v|mov|webm|mkv|mp3|wav|aac|flac|ogg|m4a)$/i;
type Resolve = (path: string) => Promise<string>;

// 浏览器无法分段解码任意容器。限制输入，降采样后立即丢弃 PCM，只缓存每 5 ms 的峰值。
async function browserPeaks(url: string) {
  const response = await fetch(url);
  if (!response.ok || Number(response.headers.get("Content-Length")) > 64 * 1024 ** 2)
    throw new Error("长素材请使用桌面版波形");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 64 * 1024 ** 2) throw new Error("长素材请使用桌面版波形");
  const audio = await new OfflineAudioContext(2, 1, 16000).decodeAudioData(bytes);
  const peaks = new Uint8Array(Math.ceil(audio.duration * rate));
  const stride = audio.sampleRate / rate;
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < peaks.length; i++) {
      let max = 0;
      const end = Math.min(samples.length, Math.floor((i + 1) * stride));
      for (let j = Math.floor(i * stride); j < end; j++) max = Math.max(max, Math.abs(samples[j]));
      peaks[i] = Math.max(peaks[i], Math.min(255, Math.round(max * 255)));
    }
  }
  return peaks;
}

export function createWaveforms(track: HTMLElement, resolve: Resolve) {
  const scroll = track.parentElement!;
  const cache = new Map<string, Promise<Uint8Array>>();
  const wanted = new Set<string>();
  const lengths = new Map<string, Promise<number>>();
  let queue = Promise.resolve();
  let revision = 0;
  let frame = 0;
  let timeline: Timeline | null = null;
  let scale = 1;
  let enabled = true;
  function clear() {
    revision++;
    cache.clear();
    lengths.clear();
  }
  function peaks(path: string, block: number) {
    const key = JSON.stringify([path, block]);
    wanted.add(key);
    let entry = cache.get(key);
    if (!entry) {
      // 同一源文件切分出的多个片段共用一次解码。滚出视口的排队任务可直接略过。
      entry = queue.then(async () => {
        if (cache.get(key) !== entry || !wanted.has(key)) {
          if (cache.get(key) === entry) cache.delete(key);
          throw new Error("已滚出视口");
        }
        if (!native) {
          if ((browserDuration(path) ?? 0) > 600) throw new Error("长素材请使用桌面版波形");
          const url = await resolve(path);
          if (!url) throw new Error("待关联");
          return browserPeaks(url);
        }
        const { invoke } = await import("@tauri-apps/api/core");
        return new Uint8Array(await invoke<ArrayBuffer>("waveform_peaks", { path, start: block * 60 }));
      });
      queue = entry.then(() => {}, () => {});
    }
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > 96) cache.delete(cache.keys().next().value!);
    return entry;
  }
  function musicLength(path: string) {
    let length = lengths.get(path);
    if (!length) {
      length = import("@tauri-apps/api/core").then(async ({ invoke }) => {
        const probe = await invoke<{ duration_secs: number }>("probe_media", { path });
        return Math.round(probe.duration_secs * rate);
      });
      lengths.set(path, length);
    }
    return length;
  }

  async function draw(node: HTMLElement, t: Timeline, id: number) {
    const bgm = !node.hasAttribute("data-track-clip");
    const clip = bgm ? null : t.clips[Number(node.dataset.trackClip)];
    const path = bgm ? t.bgm?.src : clip?.src;
    const lane = node.closest<HTMLElement>("[data-lane]");
    const left = Number(node.dataset.from) * scale / 1000;
    const start = Math.max(0, Math.floor(scroll.scrollLeft - left));
    const width = Math.floor(Math.min(node.clientWidth - start, scroll.clientWidth + 2 - Math.max(0, left - scroll.scrollLeft)));
    const old = node.querySelector<HTMLCanvasElement>(".clip-wave");
    if (!enabled || !path || !media.test(path) || lane?.dataset.kind === "title" || width < 2) {
      old?.remove();
      return;
    }
    if (old && (old.width !== width || old.style.left !== start + "px")) old.hidden = true;
    const valid = () => revision === id && node.isConnected;
    const muted = clip?.muted || t.tracks.find(tr => tr.id === lane?.dataset.lane)?.muted;
    const volume = muted ? 0 : (bgm ? t.bgm?.volume : clip?.volume) ?? 1;
    const offset = Math.round((clip?.in_point ?? 0) * rate);
    if (!Number.isSafeInteger(offset)) return;
    const step = rate / scale;
    const source = (x: number) => Math.max(0, offset + Math.floor((start + x) * step));
    const chunks = new Map<number, Uint8Array>();
    let loop = 0;
    try {
      if (!native) {
        const data = await peaks(path, 0);
        if (bgm) loop = data.length;
        chunks.set(0, data);
      } else {
        if (bgm) loop = Math.max(0, await musicLength(path)) || 0;
        if (!valid()) return;
        const from = source(0), to = source(width);
        // 长配乐按源时长折返。限制极端缩放下单次解码量，放大后可抓取更远的区间。
        const blocks = new Set<number>();
        for (let n = from; n <= to && blocks.size < 60;) {
          const point = loop ? n % loop : n;
          blocks.add(Math.floor(point / tile));
          n += Math.min(tile - point % tile, loop ? loop - point : Infinity);
          if (loop && n > from + loop) break;
        }
        await Promise.all([...blocks].map(async b => {
          try { chunks.set(b, await peaks(path, b)); } catch { /* 无声片段不画波形。 */ }
        }));
        if (!chunks.size) throw new Error("无音频");
      }
    } catch (error) {
      if (valid()) {
        old?.remove();
        if (error instanceof Error && error.message.includes("长素材")) node.title = path + " · " + error.message;
      }
      return;
    }
    if (!valid()) return;
    const canvas = old ?? document.createElement("canvas");
    canvas.hidden = false;
    canvas.className = "clip-wave";
    canvas.setAttribute("aria-hidden", "true");
    canvas.dataset.muted = String(!volume);
    canvas.style.left = start + "px";
    canvas.width = width;
    canvas.height = bgm ? 20 : lane?.dataset.kind === "audio" ? 30 : 19;
    const ctx = canvas.getContext("2d")!;
    const mid = Math.floor(canvas.height / 2);
    ctx.fillStyle = volume ? "#72e5bf" : "#a1abb6";
    for (let x = 0; x < width; x++) {
      const begin = source(x);
      const end = Math.max(begin + 1, source(x + 1));
      let peak = -1;
      for (let n = begin; n < end; n += Math.ceil((end - begin) / 1024)) {
        const pos = loop ? n % loop : n;
        const value = native ? chunks.get(Math.floor(pos / tile))?.[pos % tile] : chunks.get(0)?.[pos];
        if (value !== undefined) peak = Math.max(peak, value);
      }
      if (peak < 0) continue;
      const h = Math.round(Math.sqrt(Math.min(1, peak * volume / 255)) * (mid - 1));
      ctx.fillRect(x, mid - h, 1, 2 * h + 1);
    }
    if (!old) node.prepend(canvas);
  }
  function update(t = timeline, px = scale) {
    timeline = t;
    scale = px;
    revision++;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      // 画布可能在滚动、缩放或布局变化后被替换，仍可见的素材继续沿用原解码任务。
      wanted.clear();
      if (!timeline) return;
      for (const node of track.querySelectorAll<HTMLElement>("[data-track-clip], .music .cue-strip > span")) {
        void draw(node, timeline, revision);
      }
    });
  }
  function toggle() {
    enabled = !enabled;
    update();
    return enabled;
  }
  return { update, clear, toggle };
}
