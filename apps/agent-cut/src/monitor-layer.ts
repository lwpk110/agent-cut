import { createDissolve } from "./dissolve";
import { linuxDesktop, needsProxy, segmentUrl } from "./linux-preview";
import { mix, type Layer } from "./composition";

type Resolve = (src: string) => Promise<string>;

export function createLayer(layer: Layer, at: number, playing: boolean, resolve: Resolve, preload = false) {
  const { role, src } = layer;
  const audio = role === "audio" || role === "music";
  const proxy = audio ? linuxDesktop : needsProxy(src);
  const movie = /\.(mp4|webm|mov|mkv|m4v)$/i.test(src) && (!proxy || playing);
  const node = audio ? new Audio() : movie ? document.createElement("video") : new Image();
  const plane = document.createElement("div");
  plane.className = "monitor-plane";
  plane.dataset.layer = layer.key;
  plane.hidden = audio;
  node.hidden = true;
  node.dataset.source = src;
  node.className = "monitor-" + (role === "video" ? "pip" : role === "title" ? "card" : role);
  if (node instanceof HTMLVideoElement) node.playsInline = true;
  if (node instanceof HTMLImageElement) node.alt = "";
  if (node instanceof HTMLMediaElement) {
    node.preload = "auto";
    node.loop = role === "music" && !proxy;
  }
  plane.append(node);
  // 缩短视频首次等待，续段在播放时并行解码。避免尾部额外生成极短的 WebM。
  const length = audio ? 12000 : preload && at > layer.start ? 3000 : 2000;
  const end = proxy && layer.end - at > length + (audio ? 0 : 250) ? at + length : layer.end;
  let dissolve: ReturnType<typeof createDissolve> | undefined;
  const sourceAt = (ms: number) => layer.input + Math.max(0, ms - layer.start) / 1000;
  let disposed = false;
  let owned = "";
  let failed = false;
  let timer = 0;
  let settle = () => {};
  let startIssued = false;
  let target = at;
  function seek(ms: number, tolerance: number) {
    if (!(node instanceof HTMLMediaElement) || !node.readyState) return;
    const time = proxy ? Math.max(0, ms - at) / 1000 : sourceAt(ms);
    const local = node.loop && node.duration > 0 ? time % node.duration : time;
    if (Math.abs(node.currentTime - local) > tolerance && (!node.seeking || !tolerance)) {
      node.currentTime = Number.isFinite(node.duration) ? Math.min(node.duration, local) : local;
    }
  }
  function fail() {
    failed = true;
    node.hidden = true;
    dissolve?.redraw();
    settle();
  }
  async function load() {
    if (!src) return;
    const url = proxy
      ? await segmentUrl({
          path: src, start: sourceAt(at), duration: playing ? (end - at) / 1000 : 0,
          audio, repeat: role === "music", pip: role === "video",
        }, () => !disposed, preload)
      : await resolve(src);
    if (disposed) {
      if (proxy && url) URL.revokeObjectURL(url);
      return;
    }
    if (!url) return fail();
    if (proxy) owned = url;
    await new Promise<void>(done => {
      settle = () => { window.clearTimeout(timer); done(); };
      timer = window.setTimeout(fail, 6000);
      function reveal() {
        if (disposed) return;
        node.hidden = audio;
        failed = false;
        dissolve?.redraw();
        settle();
      }
      node.onerror = fail;
      if (node instanceof HTMLMediaElement) {
        node.onloadedmetadata = () => seek(target, 0.001);
        node.onloadeddata = () => { if (!node.seeking) reveal(); };
        node.onseeked = reveal;
      } else node.onload = reveal;
      node.src = url;
    });
  }
  const ready = load().catch(fail);

  let hadEffect = true;
  let lastSync = -Infinity;
  function paint(current: Layer, ms: number, playing: boolean, total: number, fill: string) {
    target = ms;
    let gain = 1;
    if (current.effect || hadEffect) {
      hadEffect = !!current.effect;
      const style = mix(current, ms);
      gain = style.gain;
      if (node instanceof HTMLImageElement || node instanceof HTMLVideoElement) {
        if (style.dissolve !== undefined) {
          dissolve ??= createDissolve(plane, node, !src);
          dissolve.paint(style.dissolve, fill);
        } else if (dissolve) {
          dissolve.dispose();
          dissolve = undefined;
        }
        if (node.style.opacity !== style.opacity) node.style.opacity = style.opacity;
        if (node.style.clipPath !== style.clip) node.style.clipPath = style.clip;
        if (node.style.filter !== style.filter) node.style.filter = style.filter;
      }
    }
    if (!src && role === "title") plane.style.backgroundColor = dissolve ? "" : fill;
    if (!(node instanceof HTMLMediaElement)) return;
    const fade = Math.min(1000, total / 2);
    const bgm = role === "music" && fade ? Math.min(1, ms / fade, (total - ms) / fade) : 1;
    const volume = Math.max(0, Math.min(1, current.gain * gain * bgm));
    const level = Number.isFinite(volume) ? volume : 0;
    if (node.volume !== level) node.volume = level;
    if (node.muted !== (level === 0)) node.muted = level === 0;
    // 正常播放由媒体自身推进，只定期校正漂移，暂停和手动定位仍逐帧对齐。
    if (!playing || !startIssued || ms - lastSync >= 200 || ms < lastSync) {
      seek(ms, playing || !node.paused ? 0.12 : 0);
      lastSync = ms;
    }
    if (playing && node.readyState >= 2 && node.paused && !startIssued && !node.ended) {
      startIssued = true;
      void node.play().catch(() => { if (startIssued) failed = true; });
    }
  }
  function pause() {
    startIssued = false;
    if (node instanceof HTMLMediaElement) node.pause();
  }
  function dispose() {
    disposed = true;
    window.clearTimeout(timer);
    settle();
    pause();
    node.onerror = null;
    if (node instanceof HTMLMediaElement) {
      node.onloadeddata = node.onloadedmetadata = node.onseeked = null;
      node.removeAttribute("src");
      node.load();
    } else {
      node.onload = null;
      node.removeAttribute("src");
    }
    dissolve?.dispose();
    plane.remove();
    if (owned) URL.revokeObjectURL(owned);
  }
  function reusable(next: Layer, ms: number, play: boolean) {
    if (src !== next.src || failed || disposed) return false;
    if (!proxy) return true;
    if (playing && !play) {
      return ms === target && at <= ms && ms < end && node instanceof HTMLVideoElement && node.readyState >= 2 && !node.ended;
    }
    return play === playing && (play ? at <= ms && ms < end : at === ms);
  }
  return { plane, node, ready, end, proxy, paint, pause, dispose, reusable, failed: () => failed };
}
