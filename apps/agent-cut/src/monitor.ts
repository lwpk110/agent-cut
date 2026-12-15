import "./monitor.css";
import { secsToMs, type Timeline } from "./timeline";
import { stepTime } from "./edit-points";
import { compositor, type Layer } from "./composition";
import { createLayer } from "./monitor-layer";

type Resolve = (path: string) => Promise<string>;
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clock = (ms: number) => [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
  .map(v => String(v).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");

export function createMonitor(resolve: Resolve, music: (src: string) => Promise<string>) {
  const stage = get("preview-stage");
  const frame = document.createElement("div");
  frame.id = "monitor-frame";
  const img = get<HTMLImageElement>("preview-img");
  const video = get<HTMLVideoElement>("preview-video");
  const placeholder = get("preview-placeholder");
  const titles = document.createElement("div");
  const subs = document.createElement("div");
  titles.id = "monitor-titles";
  subs.id = "monitor-subtitles";
  stage.append(frame);
  frame.append(img, video, placeholder, titles, subs);
  const idle = document.createElement("div");
  idle.id = "monitor-transition";
  idle.hidden = img.hidden = video.hidden = true;
  frame.prepend(idle);
  let ratio = 16 / 9;
  function fit() {
    const width = Math.min(stage.clientWidth, stage.clientHeight * ratio);
    frame.style.width = width + "px";
    frame.style.height = width / ratio + "px";
    frame.style.setProperty("--pip-margin", width * 20 / (ratio > 1 ? 1920 : 1080) + "px");
  }
  new ResizeObserver(fit).observe(stage);

  let project: Timeline | null = null;
  let plan: ReturnType<typeof compositor> | null = null;
  let scene: Layer[] = [];
  let lastText = "";
  let captionFrom = 0, captionUntil = 0;
  let epoch = 0;
  type Live = ReturnType<typeof createLayer>;
  const layers = new Map<string, Live>();
  // 同一片段反复定位时保留上一幅已解出的画面，避免解码期间露出黑底。
  const held = new Map<string, Live>();
  function release(key: string) {
    held.get(key)?.dispose();
    held.delete(key);
  }

  const upcoming = new Map<string, Live>();
  const make = (item: Layer, at: number, playing: boolean, preload = false) =>
    createLayer(item, at, playing, item.role === "music" || item.role === "audio" ? music : resolve, preload);
  function clearUpcoming() {
    for (const live of upcoming.values()) live.dispose();
    upcoming.clear();
  }
  // 各轨的代理到期时间不同，独立预读一段。字幕、其他轨出场等中间边界不会打断预读。
  function preload(nextStart: number, total: number) {
    if (!plan) return;
    const wanted = new Map<string, { item: Layer; at: number }>();
    for (const item of scene) {
      const live = layers.get(item.key);
      if (live && live.end < item.end) wanted.set(item.key, { item, at: live.end });
    }
    if (nextStart < total) {
      for (const item of plan.scene(nextStart, total, true).layers) {
        if (item.src && item.start === nextStart) wanted.set(item.key, { item, at: nextStart });
      }
    }
    for (const [key, live] of upcoming) {
      const next = wanted.get(key);
      if (!next || !live.reusable(next.item, next.at, true)) {
        live.dispose();
        upcoming.delete(key);
      }
    }
    for (const { item, at } of [...wanted.values()].sort((a, b) => a.at - b.at)) {
      if (!upcoming.has(item.key)) upcoming.set(item.key, make(item, at, true, true));
    }
  }
  function pause() {
    epoch++;
    clearUpcoming();
    for (const layer of layers.values()) layer.pause();
  }
  function reset(t: Timeline | null) {
    pause();
    for (const layer of layers.values()) layer.dispose();
    layers.clear();
    for (const key of held.keys()) release(key);
    img.id = "preview-img";
    video.id = "preview-video";
    idle.id = "monitor-transition";
    project = t;
    plan = t ? compositor(t) : null;
    scene = [];
    lastText = "";
    subs.replaceChildren();
    titles.replaceChildren();
    if (!t) return;
    ratio = t.aspect === "9:16" ? 9 / 16 : 16 / 9;
    fit();
  }
  function invalidateCaptions() { captionUntil = 0; }
  function captions(at: number) {
    const t = project;
    if (!t || (captionFrom <= at && at < captionUntil)) return;
    const labels = scene.filter(l => l.role === "title" && t.clips[l.index].caption).map(l => l.index);
    captionFrom = at;
    captionUntil = Infinity;
    const active = t.subtitles.filter(s => {
      const start = secsToMs(s.start), end = secsToMs(s.end);
      if (start > at) captionUntil = Math.min(captionUntil, start);
      if (end > at) captionUntil = Math.min(captionUntil, end);
      return start <= at && at < end;
    });
    const textKey = JSON.stringify([active, labels.map(i => t.clips[i]), t.titleCardColor, t.subtitleBgColor, t.subtitleBgOpacity, t.aspect]);
    if (lastText === textKey) return;
    lastText = textKey;
    const height = ratio > 1 ? 1080 : 1920;
    subs.style.paddingBottom = 140 / height * 100 / ratio + "%";
    // ASS 字号按字体行高计量，中文字体的可见字形约占行高的七成。
    subs.style.fontSize = 4600 / height + "cqh";
    subs.replaceChildren(...active.map(s => {
      const node = document.createElement("span");
      node.textContent = s.text;
      if (t.subtitleBgColor) node.style.backgroundColor = t.subtitleBgColor +
        Math.round((t.subtitleBgOpacity ?? 100) * 2.55).toString(16).padStart(2, "0");
      return node;
    }));
    titles.replaceChildren(...labels.map(i => {
      const node = document.createElement("span");
      const clip = t.clips[i];
      const style = clip.title_style ?? {};
      node.textContent = clip.caption ?? "";
      node.style.fontSize = (style.font_size ?? 96) * 100 / height + "cqh";
      node.style.color = style.color ?? "white";
      if (style.outline) {
        node.style.webkitTextStroke = `${style.outline * 100 / height}cqh ${style.outline_color ?? "black"}`;
        node.style.paintOrder = "stroke fill";
      }
      if (style.position === "top" || style.position === "bottom") {
        node.style[style.position] = (style.margin_v ?? 100) * 100 / height + "%";
      } else {
        node.style.top = "50%";
        node.style.transform = "translateY(-50%)";
      }
      return node;
    }));
  }

  // 播放头可停在工程结束边界，取帧必须回到最后一帧的起点，避免解出空帧。
  function frameAt(ms: number, total: number) {
    return ms >= total && total ? Math.max(0, stepTime(total, project?.fps || 30, -1)) : ms;
  }
  function draw(ms: number, total: number, playing: boolean) {
    get("preview-time").textContent = project?.clips.length ? clock(ms) + " / " + clock(total) : "";
    if (!project) return;
    const at = frameAt(ms, total);
    for (const item of scene) {
      const live = layers.get(item.key);
      if (!live) continue;
      if (item.role === "music") item.gain = project.bgm?.volume ?? 0;
      live.paint(item, at, playing, total, project.titleCardColor ?? "");
    }
    captions(at);
  }

  // 仅在跨越片段边界、定位或代理到期时重建活动集合。所有轨就绪后才启动同一个工程时钟。
  async function prepare(ms: number, total: number, playing: boolean, fallback: string) {
    const token = ++epoch;
    get("monitor-warning").hidden = true;
    const at = frameAt(ms, total);
    const next = plan?.scene(at, total, playing);
    let until = Math.min(total, next?.until ?? total);
    scene = next?.layers ?? [];
    invalidateCaptions();
    for (const [key, live] of layers) {
      const layer = scene.find(l => l.key === key);
      if (layer && live.reusable(layer, at, playing)) continue;
      if (!layer) release(key);
      if (layer && live.proxy && !live.node.hidden && !live.plane.hidden) {
        release(key);
        live.pause();
        live.plane.id = live.node.id = "";
        live.plane.setAttribute("aria-hidden", "true");
        held.set(key, live);
      } else live.dispose();
      layers.delete(key);
    }
    img.id = "preview-img";
    video.id = "preview-video";
    idle.id = "monitor-transition";
    const base = scene.filter(l => l.role === "base");
    const front = base[base.length - 1];
    const waiting: Promise<void>[] = [];
    for (const item of scene) {
      let live = layers.get(item.key);
      if (!live) {
        const warm = upcoming.get(item.key);
        if (warm?.reusable(item, at, playing)) {
          live = warm;
          upcoming.delete(item.key);
        } else live = make(item, at, playing);
        layers.set(item.key, live);
        frame.insertBefore(live.plane, titles);
      }
      live.plane.style.zIndex = String(item.order + 1);
      live.plane.id = live.node.id = "";
      if (item === front) {
        const spare = live.node instanceof HTMLVideoElement ? video : img;
        live.node.id = spare.id;
        spare.id = "";
      } else if (item.role === "base") {
        idle.id = "";
        live.plane.id = "monitor-transition";
      }
      until = Math.min(until, live.end);
      if (held.has(item.key)) {
        void live.ready.then(() => { if (epoch === token) release(item.key); });
      }
      waiting.push(live.ready);
    }
    titles.style.zIndex = String(scene.length + 1);
    subs.style.zIndex = String(scene.length + 2);
    placeholder.hidden = !!project?.clips.length || !fallback;
    placeholder.textContent = fallback;
    draw(ms, total, false);
    const timer = window.setTimeout(() => {
      if (token === epoch) for (const live of layers.values()) live.pause();
    }, 70);
    await Promise.all(waiting);
    window.clearTimeout(timer);
    if (epoch !== token) return until;
    if (front && layers.get(front.key)?.failed()) placeholder.hidden = false;
    const missing = scene.filter(item => layers.get(item.key)?.failed()).map(item =>
      item.role === "music" ? "配乐" : "片段 " + (item.index + 1));
    const warning = get("monitor-warning");
    warning.hidden = !missing.length;
    warning.textContent = missing.length ? missing.join("、") + " 无法预览" : "";
    warning.title = warning.textContent + "，请检查源文件是否已关联、入点和编码格式。";
    draw(ms, total, playing);
    if (playing) preload(next?.nextStart ?? total, total);
    return until;
  }
  function gap(color: string) { frame.style.backgroundColor = color; }
  function musicChanged() {
    return scene.find(item => item.role === "music")?.src !== project?.bgm?.src;
  }
  return { reset, pause, prepare, draw, gap, musicChanged, invalidateCaptions };
}
