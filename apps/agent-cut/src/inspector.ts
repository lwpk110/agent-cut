import type { Timeline, TitlePosition } from "./timeline";

export type ClipInspectorCommand =
  | { op: "set_clip_duration"; index: number; duration: number }
  | { op: "set_clip_caption"; index: number; caption: string | null }
  | { op: "set_clip_in_point"; index: number; in_point: number }
  | { op: "set_clip_volume"; index: number; volume: number | null }
  | { op: "set_clip_muted"; index: number; muted: boolean }
  | {
      op: "set_clip_title_style";
      index: number;
      position: TitlePosition | null;
      font_size: number | null;
      outline: number | null;
      color: string | null;
      outline_color: string | null;
      margin_v: number | null;
      clear: boolean;
    };

export interface InspectorOptions {
  root: HTMLElement;
  getTimeline: () => Timeline | null;
  /** 由主界面提交到原生历史，并在浏览器模式下走本地历史。 */
  commit: (command: ClipInspectorCommand) => Promise<boolean>;
  onSelect: (index: number) => void;
}

export interface InspectorHandle {
  refresh: (clipIndex?: number) => void;
}


function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });
}

function fileName(src: string): string {
  return src.split(/[\\/]/).pop() || src || "未命名片段";
}

function numericValue(root: HTMLElement, role: string): number | null {
  const input = root.querySelector<HTMLInputElement>(`[data-inspector="${role}"]`);
  if (!input || input.value.trim() === "") return null;
  const value = Number(input.value);
  return Number.isFinite(value) ? value : null;
}

function optionalHex(root: HTMLElement, role: string): string | null | undefined {
  const input = root.querySelector<HTMLInputElement>(`[data-inspector="${role}"]`);
  const value = input?.value.trim() ?? "";
  if (!value) return null;
  return /^#[\da-f]{6}$/i.test(value) ? value.toUpperCase() : undefined;
}

/** 将短剧常用的入点、原声与花字控件集中在一处，避免逐行表格横向滚动。 */
export function mountInspector(options: InspectorOptions): InspectorHandle {
  const { root, getTimeline, commit, onSelect } = options;
  let selectedId: string | null = null;

  root.classList.add("inspector-card");
  root.innerHTML = `
    <label class="inspector-label" for="inspector-clip-select">当前片段</label>
    <select id="inspector-clip-select" data-inspector="clip" aria-label="选择要编辑的片段"></select>
    <p class="inspector-source" data-inspector="source">选择一个片段查看和编辑属性。</p>
    <div class="inspector-fields" data-inspector="fields" hidden>
      <div class="inspector-grid">
        <label for="inspector-caption">片段文字</label>
        <input id="inspector-caption" type="text" data-inspector="caption" placeholder="添加文字" />
        <label for="inspector-duration">时长（秒）</label>
        <input id="inspector-duration" type="number" data-inspector="duration" step="0.001" min="0.001" />
        <label for="inspector-in-point">入点（秒）</label>
        <input id="inspector-in-point" data-inspector="in-point" type="number" min="0" step="0.001" inputmode="decimal" aria-describedby="inspector-in-point-hint" />
        <span id="inspector-in-point-hint" class="inspector-hint">从源视频的指定时间开始取用。</span>

        <label for="inspector-volume">原声音量</label>
        <input id="inspector-volume" data-inspector="volume" type="number" placeholder="1.00" min="0" step="0.05" inputmode="decimal" aria-describedby="inspector-volume-hint" />
        <span id="inspector-volume-hint" class="inspector-hint">默认 1 倍，超过 1 倍的增益仅在导出时生效。</span>

        <span class="inspector-label">原声控制</span>
        <label class="inspector-check"><input data-inspector="muted" type="checkbox" /> 静音</label>
      </div>
      <details class="inspector-title-style" data-inspector="title-group">
        <summary>花字样式</summary>
        <div class="inspector-grid title-style-grid">
          <label for="inspector-title-position">垂直位置</label>
          <select id="inspector-title-position" data-inspector="title-position">
            <option value="center">居中</option><option value="top">顶部</option><option value="bottom">底部</option>
          </select>
          <label for="inspector-title-size">字号</label>
          <input id="inspector-title-size" data-inspector="title-size" type="number" min="1" step="1" placeholder="默认 96" />
          <label for="inspector-title-outline">描边宽度</label>
          <input id="inspector-title-outline" data-inspector="title-outline" type="number" min="0" step="0.5" placeholder="默认值" />
          <label for="inspector-title-color">文字颜色</label>
          <input id="inspector-title-color" data-inspector="title-color" type="text" maxlength="7" placeholder="#FFFFFF" spellcheck="false" />
          <label for="inspector-title-outline-color">描边颜色</label>
          <input id="inspector-title-outline-color" data-inspector="title-outline-color" type="text" maxlength="7" placeholder="默认值" spellcheck="false" />
          <label for="inspector-title-margin">安全边距</label>
          <input id="inspector-title-margin" data-inspector="title-margin" type="number" min="0" step="1" placeholder="自动" />
        </div>
        <div class="row inspector-title-actions">
          <button type="button" data-inspector="save-style">应用样式</button>
          <button type="button" data-inspector="clear-style">恢复默认</button>
        </div>
        <p class="inspector-hint">位置和样式只影响标题轨片段，颜色使用 #RRGGBB。</p>
      </details>
    </div>
    <p class="inspector-status" data-inspector="message" role="status" aria-live="polite"></p>`;

  const role = <T extends HTMLElement = HTMLElement>(name: string): T =>
    root.querySelector<T>(`[data-inspector="${name}"]`) as T;

  function currentIndex(): number {
    const timeline = getTimeline();
    if (!timeline || !selectedId) return -1;
    return timeline.clips.findIndex((clip) => clip.id === selectedId);
  }

  function setMessage(text: string, error = false): void {
    const message = role("message");
    message.textContent = text;
    message.classList.toggle("error", error);
  }

  function render(): void {
    const timeline = getTimeline();
    const select = role<HTMLSelectElement>("clip");
    const fields = role("fields");
    if (!timeline || timeline.clips.length === 0) {
      selectedId = null;
      select.innerHTML = `<option value="">暂无片段</option>`;
      select.disabled = true;
      fields.hidden = true;
      role("source").textContent = "添加片段后可在此处编辑入点、原声与花字。";
      setMessage("");
      return;
    }
    if (selectedId && !timeline.clips.some((clip) => clip.id === selectedId)) {
      selectedId = null;
    }
    if (!selectedId) selectedId = timeline.clips[0].id ?? null;
    select.innerHTML = timeline.clips.map((clip, index) => {
      const id = clip.id ?? `clip-${index}`;
      return `<option value="${escapeHtml(id)}">${index + 1}. ${escapeHtml(fileName(clip.src))}</option>`;
    }).join("");
    select.disabled = false;
    select.value = selectedId ?? "";
    fields.hidden = false;
    const index = currentIndex();
    const clip = timeline.clips[index];
    if (!clip) return;
    role("source").textContent = "";
    role<HTMLInputElement>("caption").value = clip.caption ?? "";
    role<HTMLInputElement>("duration").value = String(clip.duration);
    role("title-group").hidden = !timeline.tracks.some(t => t.id === clip.track && t.kind === "title");
    const inPointInput = role<HTMLInputElement>("in-point");
    inPointInput.value = String(clip.in_point ?? 0);
    inPointInput.setCustomValidity("");
    const volumeInput = role<HTMLInputElement>("volume");
    volumeInput.value = clip.volume == null ? "" : String(clip.volume);
    volumeInput.setCustomValidity("");
    role<HTMLInputElement>("muted").checked = clip.muted ?? false;
    const style = clip.title_style ?? {};
    role<HTMLSelectElement>("title-position").value = style.position ?? "center";
    role<HTMLInputElement>("title-size").value = style.font_size == null ? "" : String(style.font_size);
    role<HTMLInputElement>("title-outline").value = style.outline == null ? "" : String(style.outline);
    role<HTMLInputElement>("title-color").value = style.color ?? "";
    role<HTMLInputElement>("title-outline-color").value = style.outline_color ?? "";
    role<HTMLInputElement>("title-margin").value = style.margin_v == null ? "" : String(style.margin_v);
  }

  async function apply(command: ClipInspectorCommand): Promise<void> {
    const ok = await commit(command);
    if (ok) {
      setMessage("属性已提交，可用撤销恢复。", false);
      return;
    }
    refresh();
    setMessage("属性未保存，请检查具体错误后重试。", true);
  }

  function commitInPoint(): void {
    const index = currentIndex();
    const input = role<HTMLInputElement>("in-point");
    const value = numericValue(root, "in-point");
    if (index < 0) return;
    if (value === null || value < 0) {
      input.setCustomValidity("请输入大于或等于 0 的有限秒数。");
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    void apply({ op: "set_clip_in_point", index, in_point: value });
  }

  function commitVolume(): void {
    const index = currentIndex();
    const input = role<HTMLInputElement>("volume");
    if (index < 0) return;
    const value = numericValue(root, "volume");
    if (input.value.trim() !== "" && (value === null || value < 0)) {
      input.setCustomValidity("请输入大于或等于 0 的有限数，或留空恢复默认音量。");
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    void apply({ op: "set_clip_volume", index, volume: value });
  }

  function commitTitleStyle(clear = false): void {
    const index = currentIndex();
    if (index < 0) return;
    const fontSize = numericValue(root, "title-size");
    const outline = numericValue(root, "title-outline");
    const marginV = numericValue(root, "title-margin");
    const color = optionalHex(root, "title-color");
    const outlineColor = optionalHex(root, "title-outline-color");
    if ((fontSize !== null && (!Number.isInteger(fontSize) || fontSize <= 0)) ||
        (outline !== null && outline < 0) ||
        (marginV !== null && (!Number.isInteger(marginV) || marginV < 0)) ||
        color === undefined || outlineColor === undefined) {
      setMessage("花字参数无效。字号须为正整数，描边与边距不可为负，颜色须为 #RRGGBB。", true);
      return;
    }
    const position = role<HTMLSelectElement>("title-position").value as TitlePosition;
    void apply({
      op: "set_clip_title_style",
      index,
      position: position === "center" && clear ? null : position,
      font_size: fontSize,
      outline,
      color,
      outline_color: outlineColor,
      margin_v: marginV,
      clear,
    });
  }

  selectEvents();
  function selectEvents(): void {
    role<HTMLSelectElement>("clip").addEventListener("change", (event) => {
      selectedId = (event.currentTarget as HTMLSelectElement).value || null;
      setMessage("");
      onSelect(currentIndex());
    });
    role<HTMLInputElement>("duration").addEventListener("change", () => {
      const duration = numericValue(root, "duration");
      if (duration === null || duration < 0.001) {
        render();
        setMessage("时长至少为 0.001 秒。", true);
        return;
      }
      void apply({ op: "set_clip_duration", index: currentIndex(), duration });
    });
    role<HTMLInputElement>("caption").addEventListener("change", () => {
      const caption = role<HTMLInputElement>("caption").value || null;
      void apply({ op: "set_clip_caption", index: currentIndex(), caption });
    });
    role<HTMLInputElement>("in-point").addEventListener("change", commitInPoint);
    role<HTMLInputElement>("volume").addEventListener("change", commitVolume);
    role<HTMLInputElement>("muted").addEventListener("change", (event) => {
      const index = currentIndex();
      if (index >= 0) void apply({
        op: "set_clip_muted", index,
        muted: (event.currentTarget as HTMLInputElement).checked,
      });
    });
    role("save-style").addEventListener("click", () => commitTitleStyle());
    role("clear-style").addEventListener("click", () => {
      role<HTMLSelectElement>("title-position").value = "center";
      role<HTMLInputElement>("title-size").value = "";
      role<HTMLInputElement>("title-outline").value = "";
      role<HTMLInputElement>("title-color").value = "";
      role<HTMLInputElement>("title-outline-color").value = "";
      role<HTMLInputElement>("title-margin").value = "";
      commitTitleStyle(true);
    });
  }
  function refresh(clipIndex?: number): void {
    const timeline = getTimeline();
    if (clipIndex !== undefined && timeline?.clips[clipIndex]) {
      if (selectedId !== timeline.clips[clipIndex].id) setMessage("");
      selectedId = timeline.clips[clipIndex].id ?? null;
    }
    render();
  }

  render();
  return { refresh };
}
