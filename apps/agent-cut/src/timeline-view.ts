import "./timeline-view.css";
import { createWaveforms } from "./waveforms";
import {
  formatSecsShort, laneTimeToX, mainTrackId, PX_PER_SEC, secsToMs,
  totalDuration, trackLabel, trackWindows, transitionAt, type Timeline,
} from "./timeline";

interface Options {
  resolve(path: string): Promise<string>;
  onSeek(ms: number): void;
  onStep(direction: -1 | 1): void;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const basename = (path: string) => path.split(/[\\/]/).pop() || path;

function timeLabel(ms: number) {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor(ms / 1000) % 60;
  const fraction = ms % 1000 ? "." + String(ms % 1000).padStart(3, "0").replace(/0+$/, "") : "";
  return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0") + fraction;
}

export function createTimelineView({ onSeek, onStep, resolve }: Options) {
  const track = document.getElementById("track")!;
  const scroll = track.parentElement!;
  const waves = createWaveforms(track, resolve);
  const tools = document.getElementById("timeline-tools")!;
  tools.innerHTML = `
    <button id="waves-btn" title="显示音频波形" aria-label="显示音频波形" aria-pressed="true">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M2 11v2m4-6v10m4-14v18m4-13v8m4-11v14m4-9v4"/>
      </svg>
    </button>
    <button id="snap-btn" title="吸附到切点和播放头（拖动手柄时按 Alt 可临时关闭）" aria-pressed="true">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 1 1-16 0ZM4 9h5m6 0h5"/>
      </svg><span>吸附</span>
    </button>
    <button id="zoom-out" title="缩小时间线" aria-label="缩小时间线">−</button>
    <input id="zoom" type="range" min="0" max="10" step="1" value="4" aria-label="时间线缩放">
    <button id="zoom-in" title="放大时间线" aria-label="放大时间线">+</button>
    <button id="zoom-fit" title="在窗口内显示完整时间线">适应</button>`;
  const zoom = tools.querySelector<HTMLInputElement>("#zoom")!;
  const waveButton = tools.querySelector<HTMLButtonElement>("#waves-btn")!;
  waveButton.onclick = () => waveButton.setAttribute("aria-pressed", String(waves.toggle()));
  const magnet = tools.querySelector<HTMLButtonElement>("#snap-btn")!;
  const toScale = (n: number) => PX_PER_SEC * 2 ** (n - 4);
  let scale = PX_PER_SEC;
  let time = 0;
  let duration = 0;
  let extent = 0;
  let head: HTMLElement | null = null;
  let ruler: HTMLElement | null = null;
  let boundaries: { time: number; index: number }[] = [];
  let pointer: number | null = null;
  const gutter = () => track.querySelector<HTMLElement>(".ruler-origin")?.offsetWidth ?? 0;
  const x = (ms: number) => laneTimeToX(ms / 1000, scale);
  const span = (start: number, end: number) =>
    `data-from="${start}" data-to="${end}" style="left:${x(start)}px;width:${x(end - start)}px"`;

  // 只绘制视口内的刻度。长时间线在高倍缩放时也不会生成数十万个节点。
  let viewportWidth = 0, viewportLeft = 0;
  function drawTicks() {
    if (!ruler) return;
    waves.update(undefined, scale);
    viewportLeft = scroll.scrollLeft;
    viewportWidth = scroll.clientWidth - gutter();
    if (head) head.hidden = x(time) < viewportLeft;
    const step = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000,
      300000, 600000, 1800000, 3600000].find(v => x(v) >= 68) ?? Math.ceil(80 / scale) * 1000;
    const first = Math.floor(scroll.scrollLeft / x(step));
    const count = Math.ceil(scroll.clientWidth / x(step)) + 2;
    ruler.style.setProperty("--tick", x(step) / 5 + "px");
    ruler.innerHTML = Array.from({ length: count }, (_, i) => {
      const ms = (first + i) * step;
      return `<span style="left:${x(ms)}px">${timeLabel(ms)}</span>`;
    }).join("");
  }

  function setTime(ms: number, follow = false) {
    time = ms;
    if (!head || !ruler) return;
    head.style.transform = `translateX(${x(ms)}px)`;
    ruler.setAttribute("aria-valuenow", String(ms / 1000));
    ruler.setAttribute("aria-valuetext", timeLabel(ms));
    if (follow) {
      const local = x(ms) - viewportLeft;
      if (local < 0 || local > viewportWidth - 12) {
        scroll.scrollLeft = x(ms) - viewportWidth / 3;
        viewportLeft = scroll.scrollLeft;
      }
    }
    const hidden = x(time) < viewportLeft;
    if (head.hidden !== hidden) head.hidden = hidden;
  }

  function resize() {
    track.style.width = Math.ceil(gutter() + x(extent) + 60) + "px";
    drawTicks();
  }
  function zoomTo(value: number) {
    if (!ruler || !value || !Number.isFinite(value)) return;
    const anchor = x(time) - scroll.scrollLeft;
    scale = Math.max(0.000001, Math.min(toScale(10), value));
    zoom.value = String(Math.round(4 + Math.log2(scale / PX_PER_SEC)));
    zoom.title = `${Number(scale.toFixed(2))} 像素 / 秒`;
    zoom.setAttribute("aria-valuetext", zoom.title);
    track.querySelectorAll<HTMLElement>("[data-from]").forEach(node => {
      const from = Number(node.dataset.from);
      node.style.left = x(from) + "px";
      node.style.width = x(Number(node.dataset.to) - from) + "px";
    });
    resize();
    scroll.scrollLeft = x(time) - anchor;
    viewportLeft = scroll.scrollLeft;
    setTime(time, true);
    drawTicks();
  }
  const adjust = (direction: number) => zoomTo(Math.max(toScale(0), scale * 2 ** direction));
  document.getElementById("zoom-in")!.onclick = () => adjust(1);
  document.getElementById("zoom-out")!.onclick = () => adjust(-1);
  document.getElementById("zoom-fit")!.onclick = () => {
    zoomTo(extent ? (scroll.clientWidth - gutter() - 24) * 1000 / extent : PX_PER_SEC);
    scroll.scrollLeft = 0;
  };
  zoom.oninput = () => zoomTo(toScale(Number(zoom.value)));
  magnet.onclick = () => magnet.setAttribute("aria-pressed", String(magnet.getAttribute("aria-pressed") !== "true"));
  scroll.addEventListener("scroll", drawTicks, { passive: true });
  new ResizeObserver(resize).observe(scroll);
  scroll.addEventListener("wheel", e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    adjust(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  function snap(ms: number, exclude?: number) {
    if (magnet.getAttribute("aria-pressed") !== "true") return ms;
    let closest = ms;
    let limit = 6 * 1000 / scale;
    const consider = (value: number) => {
      const distance = Math.abs(value - ms);
      if (distance < limit) { closest = value; limit = distance; }
    };
    if (exclude !== undefined) consider(time);
    for (const b of boundaries) if (b.index !== exclude) consider(b.time);
    return closest;
  }
  function scrub(e: PointerEvent) {
    if (!ruler || pointer !== e.pointerId) return;
    const ms = pointerTime(e.clientX);
    const target = Math.min(duration, e.altKey ? ms : snap(ms));
    if (e.type === "pointerdown" || time !== target) onSeek(target);
  }
  function pointerTime(clientX: number) {
    return ruler ? Math.max(0, Math.round((clientX - ruler.getBoundingClientRect().left) * 1000 / scale)) : 0;
  }
  track.addEventListener("pointerdown", e => {
    if (e.button !== 0 || pointer !== null || !(e.target as Element).closest("#time-ruler,.track-lane-clips,.cue-strip") ||
        (e.target as Element).closest(".clip-block,button,input")) return;
    pointer = e.pointerId;
    track.setPointerCapture(pointer);
    e.preventDefault();
    ruler?.focus({ preventScroll: true });
    scrub(e);
  });
  track.addEventListener("pointermove", scrub);
  track.addEventListener("lostpointercapture", e => { if (e.pointerId === pointer) pointer = null; });
  track.addEventListener("keydown", e => {
    if (e.target !== ruler || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    onStep(e.key === "ArrowLeft" ? -1 : 1);
  });

  function render(t: Timeline | null) {
    boundaries = [];
    head = ruler = null;
    pointer = null;
    track.replaceChildren();
    waves.update(t, scale);
    if (!t) return;
    duration = extent = secsToMs(totalDuration(t));
    const ids = new Set([...t.tracks.map(tr => tr.id), ...t.clips.map(c => c.track)]);
    const lanes: string[] = [];
    for (const id of ids) {
      const tr = t.tracks.find(tr => tr.id === id);
      const label = tr ? trackLabel(t, tr).replace(" · 视频（主轨）", " · 主轨") : "未知轨道 " + id;
      const windows = trackWindows(t, id);
      let prev = 0;
      const blocks: string[] = [];
      windows.forEach(({ index, startMs, endMs }, i) => {
        extent = Math.max(extent, endMs);
        boundaries.push({ time: startMs, index }, { time: endMs, index });
        const clip = t.clips[index];
        const name = clip.caption?.trim() || basename(clip.src);
        if (startMs > prev) blocks.push(`<div class="clip-gap" ${span(prev, startMs)}></div>`);
        const overlap = Math.max(0, prev - startMs) / Math.max(1, endMs - startMs);
        const indent = overlap ? ` style="padding-left:calc(${overlap * 100}% + 8px)"` : "";
        blocks.push(`<div role="button" tabindex="0" class="clip-block${endMs <= startMs ? " invalid" : ""}"
          data-track-clip="${index}" title="${escape(basename(clip.src) || name)}" ${span(startMs, endMs)}>
          <span${indent}>${escape(name)}</span><span${indent} class="clip-dur" data-track-dur="${index}">${formatSecsShort(clip.duration)}</span>
          <div class="clip-handle" data-handle="${index}" data-edge="right" title="调整片段结束时间"></div>
          <div class="clip-handle" data-handle="${index}" data-edge="left" title="调整片段入点，保持结束时间"></div>
        </div>`);
        const transition = i > 0 && windows[i-1].index === index - 1 && transitionAt(t, index - 1);
        if (transition) blocks.push(`<div class="transition-mark" ${span(startMs, prev)}
          title="转场 ${escape(transition.type)}">${escape(transition.type)}<br>${formatSecsShort(transition.duration)}</div>`);
        prev = endMs;
      });
      const mute = tr && tr.kind !== "title" ? `<button class="lane-btn lane-mute" data-mute-track="${escape(id)}"
        title="${tr.muted ? "取消静音" : "静音该轨道"}" aria-label="${escape(label)} 静音" aria-pressed="${!!tr.muted}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3Z${tr.muted ? "M16 9l6 6m0-6-6 6" : "M16 8q4 4 0 8m3-11q7 7 0 14"}"/>
        </svg></button>` : "";
      const actions = tr ? mute + `<button class="lane-btn" data-rename-track="${escape(id)}" title="改名">✎</button>` +
        (id === mainTrackId(t) ? "" : `<button class="lane-btn lane-del" data-delete-track="${escape(id)}" title="删除轨道">✕</button>`) : "";
      lanes.push(`<div class="track-lane" data-lane="${escape(id)}" data-kind="${tr?.kind ?? "video"}">
        <div class="track-lane-head"><span class="lane-name" title="${escape(label)}">${escape(label)}</span><div class="lane-actions">${actions}</div></div>
        <div class="track-lane-clips">${blocks.join("") || '<div class="lane-empty">空轨道，拖入片段或从素材库添加</div>'}</div></div>`);
    }
    track.innerHTML = `<div class="ruler-row"><span class="ruler-origin">分 : 秒</span>
      <div id="time-ruler" tabindex="0" role="slider" aria-label="工程播放头" aria-valuemin="0" aria-valuemax="${duration/1000}"></div></div>
      ${lanes.join("")}<div id="cue-lanes"></div><div id="playhead"></div>`;
    ruler = document.getElementById("time-ruler");
    head = document.getElementById("playhead");
    renderCues(t);
    resize();
    setTime(Math.min(time, duration));
  }

  function renderCues(t: Timeline) {
    const cues = document.getElementById("cue-lanes");
    if (!cues) return;
    waves.update(t, scale);
    const lane = (name: string, kind: string, content: string) =>
      `<div class="cue-row ${kind}"><div class="track-lane-head">${name}</div><div class="cue-strip">${content}</div></div>`;
    cues.innerHTML = (t.subtitles.length ? lane("T　字幕", "subs", t.subtitles.map(s =>
      `<span ${span(secsToMs(s.start), secsToMs(s.end))} title="${escape(s.text)}">${escape(s.text)}</span>`).join("")) : "") +
      (t.bgm ? lane("♫　配乐", "music", `<span ${span(0, duration)}>${escape(basename(t.bgm.src))}</span>`) : "");
  }
  return { render, renderCues, resetWaves() { waves.clear(); waves.update(); }, getScale: () => scale, setTime, snap, pointerTime };
}
