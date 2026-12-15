import "./project-media.css";
import { needsProxy, resetPreviewCache } from "./linux-preview";
import { formatSecsShort, type Timeline } from "./timeline";

interface MediaOptions {
  getTimeline: () => Timeline | null;
  getGeneration: () => number;
  select: (index: number) => void;
  relink: () => void;
  add: (path: string, kind: "image" | "video" | "audio", probe: unknown) => Promise<string>;
  resolve: (path: string) => Promise<string>;
}

const durations = new Map<string, number>();
export const browserDuration = (path: string) => durations.get(path);
const localFiles = new Map<string, string>();
const stillImage = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const audioFile = /\.(mp3|wav|aac|flac|ogg|m4a)$/i;
const movie = /\.(mp4|m4v|mov|webm|mkv)$/i;
const basename = (path: string) => path.split(/[\\/]/).pop() ?? path;

// 工程可来自外部，浏览器只加载随应用分发的画面和本次用户主动选择的文件。
export function browserAsset(path: string): string {
  return /^\/sample\/0[1-4]\.webp$/.test(path) ? path : localFiles.get(path) ?? "";
}

async function inspectFile(url: string, image: boolean, audio: boolean): Promise<number | null> {
  if (image) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return null;
  }
  const video = document.createElement("video");
  video.preload = "metadata";
  try {
    return await new Promise<number>((resolve, reject) => {
      const fail = () => reject(new Error("浏览器无法读取素材时长"));
      const timer = window.setTimeout(fail, 12000);
      video.onerror = () => {
        clearTimeout(timer);
        fail();
      };
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        if ((!audio && !video.videoWidth) || !Number.isFinite(video.duration) || video.duration < 0.001) fail();
        else resolve(video.duration);
      };
      video.src = url;
    });
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

export function bindProjectMedia(options: MediaOptions): () => void {
  const { getTimeline, getGeneration, select, add, resolve } = options;
  const native = "__TAURI_INTERNALS__" in window;
  const grid = document.getElementById("project-media")!;
  const input = document.getElementById("import-input") as HTMLInputElement;
  const button = document.getElementById("import-btn") as HTMLButtonElement;
  const note = document.createElement("p");
  note.className = "note import-note";
  note.setAttribute("role", "status");
  grid.before(note);
  const desktopPanel = document.getElementById("desktop-media");
  if (desktopPanel) desktopPanel.hidden = !native;

  let generation = getGeneration();
  // 素材属于这次打开的工程，切分、撤销或删除最后一个片段都不应释放源文件。
  const cards = new Map<string, HTMLButtonElement>();
  const images = new Map<string, string>();
  const thumbnails = new Set<string>();

  function applyThumbnail(node: HTMLElement, url: string) {
    node.style.setProperty("--clip-thumbnail", `url(${JSON.stringify(url)})`);
    node.classList.add("has-thumbnail");
  }

  function syncSelection() {
    const current = document.querySelector<HTMLElement>('[data-track-clip][aria-pressed="true"]');
    const source = getTimeline()?.clips[Number(current?.dataset.trackClip)]?.src;
    for (const [path, card] of cards) card.setAttribute("aria-pressed", String(path === source));
  }

  function rememberThumbnail(path: string, url: string) {
    images.set(path, url);
    document.querySelectorAll<HTMLElement>("[data-track-clip]").forEach(node => {
      if (getTimeline()?.clips[Number(node.dataset.trackClip)]?.src === path) applyThumbnail(node, url);
    });
  }

  async function reuse(path: string, card: HTMLButtonElement) {
    if (card.disabled || !getTimeline()) return;
    if (!native && !browserAsset(path)) {
      note.textContent = `请先重新导入 ${basename(path)} 以关联原文件。`;
      return;
    }
    const before = getTimeline()!.clips.length;
    const duration = durations.get(path);
    card.disabled = true;
    try {
      const message = await add(path, audioFile.test(path) ? "audio" : movie.test(path) ? "video" : "image",
        duration ? { duration_secs: duration } : null);
      if (cards.get(path) !== card) return;
      note.textContent = message;
      const clip = getTimeline()?.clips[before];
      if (clip?.src === path) {
        if (!stillImage.test(path)) durations.set(path, clip.duration);
        card.querySelector(".source-time")!.textContent = formatSecsShort(clip.duration);
        select(before);
      }
    } finally {
      card.disabled = false;
    }
  }

  function createCard(path: string) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "source-card";
    card.title = path;
    card.innerHTML = '<span class="source-frame"><span class="source-kind"></span><span class="source-time"></span><span class="source-add">＋ 添加</span></span><span class="source-name"></span>';
    const frame = card.querySelector(".source-frame")!;
    const kind = card.querySelector(".source-kind")!;
    const isImage = stillImage.test(path);
    kind.textContent = isImage ? "图片" : movie.test(path) ? "视频" : "音频";
    if (audioFile.test(path) && !native && !browserAsset(path)) kind.textContent = "待关联";
    card.onclick = () => {
      const index = getTimeline()?.clips.findIndex(c => c.src === path);
      if (index === -1) void reuse(path, card);
      else if (index !== undefined) select(index);
      syncSelection();
    };
    if (isImage || movie.test(path)) {
      void resolve(path).then(url => {
        if (cards.get(path) !== card) return;
        if (!url) {
          kind.textContent = "待关联";
          return;
        }
        const media = document.createElement(isImage || needsProxy(path) ? "img" : "video");
        if (media instanceof HTMLVideoElement) {
          media.preload = "auto";
          media.muted = true;
          media.playsInline = true;
          media.onloadeddata = () => {
            if (cards.get(path) !== card || !media.videoWidth) return;
            if (Number.isFinite(media.duration) && media.duration > 0) {
              durations.set(path, media.duration);
              card.querySelector(".source-time")!.textContent = formatSecsShort(media.duration);
            }
            // 只保留首帧小图，避免素材库为每段视频长期占用一个解码器。
            const canvas = document.createElement("canvas");
            const scale = 320 / Math.max(media.videoWidth, media.videoHeight);
            canvas.width = Math.max(1, Math.round(media.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(media.videoHeight * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) return;
            try {
              ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
              canvas.toBlob(blob => {
                if (!blob || cards.get(path) !== card) return;
                const poster = URL.createObjectURL(blob);
                thumbnails.add(poster);
                const image = new Image();
                image.alt = "";
                image.src = poster;
                media.replaceWith(image);
                media.removeAttribute("src");
                media.load();
                rememberThumbnail(path, poster);
              }, "image/jpeg", 0.85);
            } catch {
              // 部分 WebView 不允许读取本地视频像素，保留原生视频预览。
            }
          };
        } else {
          media.alt = "";
          media.loading = "lazy";
          media.onload = () => {
            if (cards.get(path) !== card) return;
            rememberThumbnail(path, url);
          };
        }
        media.onerror = () => {
          media.remove();
          kind.textContent = "无法预览";
        };
        media.src = url;
        frame.prepend(media);
      }).catch(() => { kind.textContent = "无法预览"; });
    }
    return card;
  }

  function refresh() {
    if (generation !== getGeneration()) {
      generation = getGeneration();
      for (const url of localFiles.values()) URL.revokeObjectURL(url);
      localFiles.clear();
      for (const url of thumbnails) URL.revokeObjectURL(url);
      thumbnails.clear();
      durations.clear();
      resetPreviewCache();
      cards.clear();
      images.clear();
      note.textContent = "";
      button.disabled = false;
    }
    const clips = getTimeline()?.clips ?? [];
    const used = new Set<string>();
    for (const clip of clips) {
      if (!clip.src || used.has(clip.src)) continue;
      used.add(clip.src);
      let card = cards.get(clip.src);
      if (!card) {
        card = createCard(clip.src);
        card.querySelector(".source-time")!.textContent = formatSecsShort(durations.get(clip.src) ?? clip.duration);
        cards.set(clip.src, card);
      }
      card.querySelector(".source-name")!.textContent = clip.caption?.trim() || basename(clip.src);
    }
    for (const [path, card] of cards) {
      const unused = !used.has(path);
      if (unused && !movie.test(path) && !stillImage.test(path) && !audioFile.test(path)) {
        cards.delete(path);
        continue;
      }
      card.classList.toggle("unused", unused);
      card.title = unused ? `重新添加到${audioFile.test(path) ? "音轨" : "主轨"} · ${path}` : path;
    }
    // 不重建未变化的媒体节点，拖动手柄时保留图片解码结果和键盘焦点。
    if (grid.children.length !== cards.size || [...cards.values()].some((node, i) => grid.children[i] !== node)) {
      grid.replaceChildren(...cards.values());
    }
    grid.classList.toggle("is-empty", cards.size === 0);
    syncSelection();
    document.querySelectorAll<HTMLElement>("[data-track-clip]").forEach(node => {
      const url = images.get(clips[Number(node.dataset.trackClip)]?.src);
      if (url) applyThumbnail(node, url);
    });
  }

  async function importFiles(files: File[]) {
    if (!getTimeline() || !files.length || button.disabled) return;
    const start = getGeneration();
    button.disabled = true;
    let added = 0;
    let linked = 0;
    const errors: string[] = [];
    try {
      for (const file of files) {
        if (getGeneration() !== start) return;
        const image = stillImage.test(file.name);
        const audio = audioFile.test(file.name);
        if (!image && !audio && !movie.test(file.name)) {
          errors.push(`${file.name} 格式不支持`);
          continue;
        }
        note.textContent = `正在读取 ${file.name}…`;
        const url = URL.createObjectURL(file);
        let retained = false;
        try {
          const duration = await inspectFile(url, image, audio);
          if (getGeneration() !== start) return;
          // JSON 中仅写文件名。跨会话再选同名文件只恢复预览，不覆盖已有剪辑点。
          const bgm = getTimeline()?.bgm?.src;
          const paths = [...new Set([...cards.keys(), ...(bgm ? [bgm] : [])])].filter(path => basename(path) === file.name && !browserAsset(path));
          if (paths.length > 1 || localFiles.has(file.name)) {
            errors.push(`${file.name} 有同名素材，请先改名`);
            continue;
          }
          const source = paths[0];
          if (source) {
            localFiles.set(source, url);
            retained = true;
            if (duration) durations.set(source, duration);
            if (cards.has(source)) {
              const card = createCard(source);
              card.querySelector(".source-time")!.textContent = formatSecsShort(duration ?? 3);
              card.querySelector(".source-name")!.textContent = basename(source);
              cards.set(source, card);
            }
            options.relink();
            linked++;
          } else {
            localFiles.set(file.name, url);
            if (duration) durations.set(file.name, duration);
            const before = getTimeline()!.clips.length;
            const message = await add(file.name, image ? "image" : audio ? "audio" : "video", duration ? { duration_secs: duration } : null);
            if (getGeneration() !== start) return;
            if (getTimeline()!.clips.length <= before) {
              errors.push(message);
              continue;
            }
            retained = true;
            select(before);
            added++;
          }
        } catch {
          errors.push(`${file.name} 无法解码`);
        } finally {
          if (!retained) {
            if (localFiles.get(file.name) === url) {
              localFiles.delete(file.name);
              durations.delete(file.name);
            }
            URL.revokeObjectURL(url);
          }
        }
      }
    } finally {
      if (getGeneration() === start) {
        button.disabled = false;
        refresh();
        note.textContent = [
          added ? `已添加 ${added} 个片段` : "",
          linked ? `已关联 ${linked} 个素材` : "",
          added || linked ? "重新打开 JSON 时需再次选择源文件" : "",
          ...errors,
        ].filter(Boolean).join(" · ");
      }
    }
  }

  button.addEventListener("click", () => {
    if (!getTimeline()) {
      note.textContent = "请先新建或打开工程。";
      return;
    }
    if (native) document.getElementById("choose-root-btn")!.click();
    else input.click();
  });
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!native) void importFiles(files);
  });
  return refresh;
}
