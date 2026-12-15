import { parseTimeline, type Timeline } from "./timeline";

const key = "agent-cut.recovery.v1";
const desktop = "__TAURI_INTERNALS__" in window;
interface Snapshot {
  json: string;
  playhead: number;
  selected: string | null;
}
export interface Restored {
  timeline: Timeline;
  playhead: number;
  selected: string | null;
}

async function native<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

function decode(raw: string): Restored & { time: number } {
  const data = JSON.parse(raw);
  if (data?.version !== 1 || typeof data.json !== "string" || !Number.isFinite(data.time))
    throw new Error("无法识别恢复副本");
  const project = JSON.parse(data.json);
  if (!Array.isArray(project?.clips) || (project.bgm && typeof project.bgm.src !== "string") ||
      (project.subtitles && (!Array.isArray(project.subtitles) ||
        project.subtitles.some((s: { text?: string }) => typeof s?.text !== "string")))) {
    throw new Error("工程内容不完整");
  }
  return {
    timeline: parseTimeline(project), time: data.time,
    playhead: Number.isSafeInteger(data.playhead) ? Math.max(0, data.playhead) : 0,
    selected: typeof data.selected === "string" ? data.selected : null,
  };
}

// 选择完成前不初始化示例工程，防止启动期间的自动保存覆盖上次编辑。
function choose(raw: string): Promise<Restored | null> {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.id = "recovery-dialog";
    dialog.setAttribute("aria-labelledby", "recovery-title");
    dialog.innerHTML = `<h2 id="recovery-title">发现未保存的工程</h2>
      <strong></strong><p class="note"></p><p class="recovery-copy"></p>
      <div><button id="discard-recovery">丢弃副本</button>
      <button class="primary" id="restore-recovery" autofocus>恢复编辑</button></div>`;
    const detail = dialog.querySelector<HTMLElement>(".recovery-copy")!;
    const restore = dialog.querySelector<HTMLButtonElement>("#restore-recovery")!;
    const discard = dialog.querySelector<HTMLButtonElement>("#discard-recovery")!;
    function finish(value: Restored | null) {
      dialog.close();
      dialog.remove();
      resolve(value);
    }
    try {
      const draft = decode(raw);
      dialog.querySelector("strong")!.textContent = draft.timeline.title || "未命名工程";
      dialog.querySelector(".note")!.textContent = new Date(draft.time).toLocaleString("zh-CN") +
        " · " + draft.timeline.clips.length + " 个片段";
      detail.textContent = desktop ? "恢复后将作为副本打开，首次保存时请另选位置。"
        : "恢复后请重新导入同名本地素材，原来的剪辑点会保留。";
      restore.onclick = async () => {
        restore.disabled = discard.disabled = true;
        try {
          if (desktop) await native("restore_media");
          finish(draft);
        } catch (e) {
          detail.textContent = "恢复失败，请重试。" + String(e);
          restore.disabled = discard.disabled = false;
        }
      };
    } catch (e) {
      dialog.querySelector("h2")!.textContent = "恢复副本无法读取";
      detail.textContent = String(e);
      restore.textContent = "下载原始副本";
      restore.onclick = () => {
        const a = document.createElement("a");
        a.download = "agent-cut-recovery.json";
        a.href = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      };
    }
    discard.onclick = () => {
      if (window.confirm("确定永久丢弃这份未保存的恢复副本吗？")) finish(null);
    };
    dialog.oncancel = e => e.preventDefault();
    dialog.onkeydown = e => e.stopPropagation();
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function createRecovery(snapshot: () => Snapshot | null) {
  let active = false;
  let last: string | null = null;
  let pending = false;
  let timer = 0;
  let busy = false;
  const status = document.getElementById("recovery-status")!;
  function report(message: string, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
    status.hidden = !message;
    status.title = message;
  }
  // 桌面 IPC 串行化，写入期间发生的撤销、保存或工程替换只取最新状态。
  // 浏览器的 pagehide 则在同一个事件内完成写入。
  async function flush() {
    window.clearTimeout(timer);
    timer = 0;
    if (!active || busy || !pending) return;
    busy = true;
    try {
      do {
        pending = false;
        const state = snapshot();
        const draft = state ? JSON.stringify({ ...state, version: 1, time: Date.now() }) : null;
        if (!draft && last === null) { report(""); continue; }
        if (desktop) {
          await native("write_recovery", { draft });
        } else {
          if (localStorage.getItem(key) !== last) throw new Error("其他窗口已更新副本，请手动保存工程");
          if (draft) localStorage.setItem(key, draft);
          else localStorage.removeItem(key);
        }
        last = draft;
        if (!pending) report(draft ? "本地已备份" : "");
      } while (pending);
    } catch (e) {
      report("自动恢复不可用 · " + String(e), true);
    } finally {
      busy = false;
      if (pending) changed(true);
    }
  }
  function changed(immediate = false) {
    if (!active) return;
    pending = true;
    if (!immediate) report("正在备份…");
    if (immediate) void flush();
    else if (!timer) timer = window.setTimeout(flush, 350);
  }
  function leave() { if (active && snapshot()) changed(true); }
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => { if (document.hidden) leave(); });
  async function start() {
    try {
      last = desktop ? await native<string | null>("read_recovery") : localStorage.getItem(key);
      const result = last === null ? null : await choose(last);
      active = true;
      if (result) report("已恢复副本");
      else if (last !== null) changed(true);
      return result;
    } catch (e) {
      report("自动恢复不可用 · " + String(e), true);
      return null;
    }
  }
  return { start, changed };
}
