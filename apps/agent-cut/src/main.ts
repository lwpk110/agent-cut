// 工程和编辑命令的统一入口。渲染只在桌面端确认导出后执行。

import "./style.css";
import { createRecovery, type Restored } from "./recovery";
import { needsProxy, posterUrl } from "./linux-preview";
import { createMonitor } from "./monitor";
import { createTimelineView } from "./timeline-view";
import { clipWindow, earliestStartMs, splitLocal, splitOffset, stepTime, trimStartLocal } from "./edit-points";
import { renderShell } from "./shell";
import { bindProjectMedia, browserAsset } from "./project-media";
import { mountInspector, type ClipInspectorCommand } from "./inspector";
import {
  DEFAULT_TRACK_ID,
  SAMPLE_TIMELINE,
  TRANSITION_TYPES,
  addTransition,
  clipIdAt,
  clipIndexById,
  defaultClipDuration,
  formatSecs,
  formatSecsNum,
  formatSecsShort,
  followTransitionsOnRemove,
  isValidGapColor,
  isValidHexColor,
  isValidTransitionType,
  mainTrackId,
  nextClipId,
  parseTimeline,
  removeTransition,
  removeTransitionByIds,
  scaleSubtitles,
  serializeTimeline,
  setTransitionTypeByIds,
  secsToMs,
  shiftSubtitles,
  simulatePlaceClip,
  suggestTrack,
  totalDuration,
  trackLabel,
  trackWindows,
  transitionAt,
  transitionBetween,
  transitionBoundary,
  validateBatchDuration,
  validateBatchScale,
  validateClipDuration,
  validateLocally,
  validateSubtitleRange,
  validateSubtitleShift,
  validateTransitionDuration,
} from "./timeline";
import type {
  ClipWindow,
  IndexReport,
  LocalCopy,
  MediaItem,
  PickedMedia,
  RenderResult,
  Timeline,
  TrackKind,
  ValidationResult,
} from "./timeline";

// ---------- Tauri 调用（可降级） ----------

let tauriAvailable: boolean | null = null;

function hasTauriInternals(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

let invokeFn: InvokeFn | null = null;

async function getInvoke(): Promise<InvokeFn> {
  if (invokeFn) return invokeFn;
  // 动态 import：浏览器里没有 Tauri 运行时也能加载本模块，
  // 调用时才失败，失败后走本地降级。
  const mod = await import("@tauri-apps/api/core");
  invokeFn = mod.invoke as InvokeFn;
  return invokeFn;
}

/** 调 Tauri 命令；失败时返回 null（调用方走本地降级）。 */
async function callTauri<T>(cmd: string, args: Record<string, unknown>): Promise<T | null> {
  if (!hasTauriInternals()) {
    tauriAvailable = false;
    return null;
  }
  try {
    const invoke = await getInvoke();
    const result = (await invoke(cmd, args)) as T;
    tauriAvailable = true;
    return result;
  } catch {
    tauriAvailable = false;
    return null;
  }
}

/** 调 Tauri 命令，带错误信息：调用方需要区分“命令报错”和
 *  “Tauri 不可用”时用它（例如解析打包音乐路径失败时要把后端
 *  的错误原文显示出来，而不是笼统地说命令不可用）。 */
async function callTauriChecked<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  if (!hasTauriInternals()) {
    tauriAvailable = false;
    return { ok: false, error: "Tauri 不可用" };
  }
  try {
    const invoke = await getInvoke();
    const value = (await invoke(cmd, args)) as T;
    tauriAvailable = true;
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------- 音乐库（已入库的 8 首无版权曲目） ----------

/** 与 assets/music/SOURCES.md 一致：曲名、作者、许可、时长、署名行。
 *  CC BY 曲目的 attribution 是 SOURCES.md 里的署名行原文，选曲后
 *  界面会原样显示；CC0 曲目无需署名，attribution 为 null。 */
interface BundledTrack {
  file: string;
  title: string;
  artist: string;
  license: string;
  durationLabel: string;
  attribution: string | null;
}

const BUNDLED_TRACKS: BundledTrack[] = [
  {
    file: "monkeys-spinning-monkeys.mp3",
    title: "Monkeys Spinning Monkeys",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY 3.0",
    durationLabel: "30 秒",
    attribution:
      "Music: Monkeys Spinning Monkeys by Kevin MacLeod (incompetech.com) — CC BY 3.0",
  },
  {
    file: "industrial-revolution.mp3",
    title: "Industrial Revolution",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY 3.0",
    durationLabel: "30 秒",
    attribution:
      "Music: Industrial Revolution by Kevin MacLeod (incompetech.com) — CC BY 3.0",
  },
  {
    file: "handel-harmonious-blacksmith.mp3",
    title: "The Harmonious Blacksmith",
    artist: "George Frideric Handel（Musopen 录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "carmen-prelude.mp3",
    title: "Carmen — Prelude to Act 1",
    artist: "Georges Bizet（Musopen 录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "sneaky-snitch.mp3",
    title: "Sneaky Snitch",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY",
    durationLabel: "30 秒",
    attribution:
      "Music: Sneaky Snitch by Kevin MacLeod (incompetech.com) — CC BY",
  },
  {
    file: "fur-elise.mp3",
    title: "Für Elise",
    artist: "Ludwig van Beethoven（Gaodifan 演奏录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "carefree.mp3",
    title: "Carefree",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY",
    durationLabel: "30 秒",
    attribution:
      "Music: Carefree by Kevin MacLeod (incompetech.com) — CC BY",
  },
  {
    file: "vivaldi-spring-allegro.mp3",
    title: "The Four Seasons — Spring, RV 269, I. Allegro",
    artist: "Antonio Vivaldi（The Modena Chamber Orchestra 演奏）",
    license: "公有领域",
    durationLabel: "30 秒",
    attribution: null,
  },
];

// ---------- 状态 ----------

let timeline: Timeline | null = null;
let validation: ValidationResult | null = null;
let validationJson: string | null = null;
let validationGeneration = 0;
let planGeneration = 0;
let planArgv: string[] | null = null;
let planError: string | null = null;
let renderResult: RenderResult | null = null;
let renderError: string | null = null;
let renderRunning = false;
let mediaRoots: string[] = [];
let mediaItems: MediaItem[] | null = null;
let mediaMsg: string | null = null;
let mediaNote: string | null = null;
let mediaIndexNote: string | null = null;
let outputName = "agent-cut-output.mp4";
let validateTimer: number | undefined;
let bgmMsg: string | null = null;
let pickedMedia: PickedMedia[] | null = null;
let pickMsg: string | null = null;
let pickCopyNote: string | null = null;

// ---------- 应用更新（updater 插件） ----------
let currentVersion: string | null = null;
let updateMsg: string | null = null;
let updateAvailable: { version: string; body: string | null } | null = null;
let updateChecking = false;
let updateInstalling = false;
let updateDownloaded = 0;
let updateTotalBytes: number | null = null;
let nudgeStep = 0.5; // 片段时长微调当前步进（秒），批量条下拉框可改

// ---------- 撤销 / 重做（Tauri 内走 core History，预览用快照栈，见文件头第 18 条） ----------
const UNDO_LIMIT = 50; // 本地快照栈上限 50 步
let undoStack: Timeline[] = [];
let redoStack: Timeline[] = [];
/** 后端 History 状态（PUSH-65 的四个 Tauri 命令返回）：
 *  当前时间线 + 中文提交描述 + 撤销/重做可用性 + 栈深。 */
interface HistoryState {
  timeline: Timeline;
  description: string | null;
  can_undo: boolean;
  can_redo: boolean;
  undo_depth: number;
  redo_depth: number;
}
/** core 历史是否接管当前时间线：Tauri 应用内且 init 成功时为 true，
 *  此时撤销/重做与全部 mutation 都走后端 History；浏览器预览下为 false，
 *  沿用本地快照栈。 */
let coreHistoryReady = false;
let coreCanUndo = false;
let coreCanRedo = false;
/** 时间线代际：加载新时间线 / 清空时 +1；进行中的历史操作回来时
 *  若代际已变，说明用户已换了时间线，旧结果直接作废。 */
let timelineGeneration = 0;
/** 后端历史操作串行队列：同一时间只跑一个 init / apply / undo /
 *  redo，后到的按调用顺序执行——先发的旧操作一定在后发的
 *  init 之前跑完，init 会丢弃它，不会把旧时间线写回来。 */
let historyQueue: Promise<void> = Promise.resolve();
function queueHistoryTask<T>(task: () => Promise<T>): Promise<T> {
  pendingCommands++;
  const run = historyQueue.then(task).finally(() => { pendingCommands--; });
  historyQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
/** 行内输入（时长 / 字幕 / 转场 / 标题等）聚焦时的时间线快照：
 *  失焦（change）时若时间线已变，就把这份快照压入撤销栈；
 *  没改就不进栈（与按钮操作“什么都没改不进栈”同一规则）。 */
let pendingEditSnapshot: Timeline | null = null;
let view: ReturnType<typeof createTimelineView>;
let monitor: ReturnType<typeof createMonitor>;
let playheadMs = 0;
let projectDurationMs = 0;
let mainWindows: ClipWindow[] = [];
let selectionWindow: ClipWindow | undefined;
let dragState: {
  index: number;
  startX: number;
  startMs: number;
  durationMs: number;
  offsetMs: number;
  earliest: number;
  left: boolean;
  pointerId: number;
} | null = null;

/** 跨轨 / 落点拖拽：按住片段块身拖到某轨某时间点，松手时调
 *  place_clip；4px 以内的点按用于定位播放头。
 *  落点 = 拖前窗口开始（startMs，毫秒）+ 横向位移换算的秒数。 */
let moveDragState: {
  index: number;
  pointerId: number;
  targetTrack: string | null;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startMs: number;
} | null = null;
let previewTimer = 0;
let previewPlaying = false;
let previewGeneration = 0;
let selectedClipId: string | null = null;
let inspector: ReturnType<typeof mountInspector> | null = null;
let refreshProjectMedia: (() => void) | null = null;
let recovery!: ReturnType<typeof createRecovery>;
let projectPath: string | null = null;
let acceptingPath: Promise<void> = Promise.resolve();
let pendingCommands = 0;
let savedProjectJson: string | null = null;
let saveInFlight: Promise<void> | null = null;
let plannedTimelineJson: string | null = null;
let plannedOutput: string | null = null;
let userActionGeneration = 0;

// ---------- 工具 ----------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`缺少元素 #${id}`);
  return node as T;
}

function currentTimelineJson(): string | null {
  return timeline ? serializeTimeline(timeline) : null;
}

function isProjectDirty(): boolean {
  return timeline !== null && currentTimelineJson() !== savedProjectJson;
}

function updateSaveStatus(message?: string): void {
  const status = document.getElementById("save-status");
  if (!status) return;
  const dirty = isProjectDirty();
  status.classList.toggle("dirty", dirty);
  status.title = message || projectPath || "";
  if (message) {
    status.textContent = message;
    return;
  }
  if (!timeline) {
    status.textContent = "未打开工程";
    return;
  }
  status.textContent = dirty
    ? `未保存${projectPath ? ` · ${fileNameOf(projectPath)}` : ""}`
    : `${projectPath ? `已保存 · ${fileNameOf(projectPath)}` : timeline.clips.length ? "示例工程" : "新建工程"}`;
}

function invalidateExportState(): void {
  planArgv = null;
  planError = null;
  validationJson = null;
  validationGeneration += 1;
  planGeneration += 1;
  plannedTimelineJson = null;
  plannedOutput = null;
  renderResult = null;
  renderError = null;
  renderPlan();
  renderRenderResult();
  updateRenderButton();
}

function markUserAction(): void {
  userActionGeneration += 1;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fileNameOf(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

/** shell 引用：含空格或特殊字符的参数加单引号。 */
function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

// ---------- 界面骨架 ----------

// ---------- 渲染 ----------

function renderMeta(): void {
  if (!timeline) return;
  el<HTMLInputElement>("title-input").value = timeline.title;
  el<HTMLSelectElement>("aspect-select").value = timeline.aspect;
  el<HTMLInputElement>("fps-input").value = String(timeline.fps);
  el<HTMLInputElement>("gap-color-input").value = timeline.gapColor ?? "#000000";
  const gapHex = el<HTMLInputElement>("gap-color-hex-input");
  gapHex.value = timeline.gapColor ?? "#000000";
  gapHex.classList.remove("invalid");
  el<HTMLInputElement>("title-card-color-input").value =
    timeline.titleCardColor ?? "#000000";
  const titleCardHex = el<HTMLInputElement>("title-card-color-hex-input");
  titleCardHex.value = timeline.titleCardColor ?? "#000000";
  titleCardHex.classList.remove("invalid");
  el<HTMLInputElement>("subtitle-bg-color-input").value =
    timeline.subtitleBgColor ?? "#000000";
  const subtitleBgHex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
  subtitleBgHex.value = timeline.subtitleBgColor ?? "#000000";
  subtitleBgHex.classList.remove("invalid");
  // 字幕底框不透明度（PUSH-94）：缺省 100（完全不透明），
  // 与 PUSH-93 行为一致；未设底色时滑杆仍显示该值。
  const subtitleBgOpacity = timeline.subtitleBgOpacity ?? 100;
  el<HTMLInputElement>("subtitle-bg-opacity-input").value = String(subtitleBgOpacity);
  el("subtitle-bg-opacity-value").textContent = `${subtitleBgOpacity}%`;
  el("meta-summary").textContent =
    `${timeline.clips.length} 个片段 · ${timeline.tracks.length} 条轨道 · ${timeline.transitions.length} 个转场 · ` +
    `${timeline.subtitles.length} 条字幕 · ` +
    (timeline.bgm ? `BGM：${fileNameOf(timeline.bgm.src)}（音量 ${timeline.bgm.volume}）` : "无 BGM");
  renderExtraSummary();
  renderTransitions();
  updateTotal();
  // PUSH-107：时间线变了，批量条当前输入值的合法性可能变了，
  // 一起重算提示与按钮禁用（加载 / 提交成功 / 撤销 / 重做都
  // 走这里；行内输入改时间线时由各事件委托里另调）。
  refreshBatchValidationHints();
  updateSaveStatus();
}

/** 转场文字摘要（“转场 / 背景音乐”区）：单独抽出来，改转场时长
 *  时只更新这一行，不重建转场输入行，避免打字中途丢焦点。 */
function renderExtraSummary(): void {
  if (!timeline) return;
  // 闭包里拿不到上面的非空收窄，先取一份局部引用。
  const tl = timeline;
  el("extra-summary").textContent =
    tl.transitions.length > 0
      ? `转场：${tl.transitions
          .map((t) => {
            // PUSH-101：转场按 id 对认，边界现算；休眠的对没有边
            // 界，标“休眠”。
            const b = transitionBoundary(tl, t);
            return `${b !== undefined ? `${b + 1}. ` : "休眠 "}${t.type} ${formatSecsShort(t.duration)}`;
          })
          .join("； ")}`
      : "无转场";
}

/** 渲染转场编辑行：每个边界一行（PUSH-98）——已有转场的边界是
 *  类型下拉框 + 时长输入 +「删除」按钮；尚无转场的边界是「＋ 添加
 *  转场」按钮（点后按默认 0.5 秒交叉淡化新建，可撤销）。没有边界
 *  的休眠转场（PUSH-102）在边界行之后另起一行：标“休眠转场
 *  （片段 a → b）”，同样带类型下拉框 + 时长输入 +「删除」按钮，
 *  改 / 删按片段 id 对发 by-ids 命令（data 属性传 left / right，
 *  不传边界号）。改类型是离散操作，change 事件里先拍快照再改值
 *  （进撤销栈）；改时长走下面的 input 事件委托，不在这里重建，
 *  避免打字中途丢焦点。
 *  类型不在下拉框里时（如旧文件里的非法值），多渲染一项原值选项
 *  并选中，值不丢、校验会报错提示。只有一个片段时没有边界，
 *  显示提示。三处时长输入框旁都有 `.field-hint` 提示位（PUSH-103
 *  即时校验：输入时红框 + 原因、不重建输入行；新建行非法时「＋
 *  添加转场」按钮禁用）。 */
function renderTransitions(): void {
  if (!timeline) return;
  const box = el("transition-rows");
  if (timeline.clips.length < 2) {
    box.innerHTML = `<p class="empty">无转场（片段之间直接硬切）。</p>`;
    return;
  }
  // 闭包里拿不到上面的非空收窄，先取一份局部引用。
  const tl = timeline;
  const boundaryRows = Array.from({ length: tl.clips.length - 1 }, (_, b) => {
    const tr = transitionAt(tl, b);
    if (!tr) {
      // 空边界：添加入口带时长输入 + 类型下拉框（PUSH-99）——
      // 默认仍是 min（0.5 秒，较短一片的一半）与交叉淡化，和
      // 旧默认规则一致；改了再点添加就按改的值建，非法时长由
      // 后端 / 本地镜像拒绝并提示。类型选项与已有转场行同一组。
      const left = tl.clips[b];
      const right = tl.clips[b + 1];
      const def = Math.min(0.5, Math.min(left.duration, right.duration) / 2);
      const typeOptions = TRANSITION_TYPES.map(
        (o) =>
          `<option value="${o.value}"${o.value === "cross-fade" ? " selected" : ""}>${o.label}</option>`,
      ).join("");
      return `<div class="sub-row">
        <span>边界 ${b + 1}（片段 ${b + 1} → ${b + 2}）：无转场</span>
        <select data-add-transition-type="${b}" aria-label="边界 ${b + 1} 新建转场类型">${typeOptions}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(def)}"
          data-add-transition-duration="${b}" aria-label="边界 ${b + 1} 新建转场时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-add-transition="${b}" aria-label="在边界 ${b + 1} 添加转场">＋ 添加转场</button>
      </div>`;
    }
    const i = tl.transitions.indexOf(tr);
    const options = TRANSITION_TYPES.map(
      (o) =>
        `<option value="${o.value}"${o.value === tr.type ? " selected" : ""}>${o.label}</option>`,
    ).join("");
    const unknown =
      !isValidTransitionType(tr.type) && tr.type
        ? `<option value="${esc(tr.type)}" selected>未知类型：${esc(tr.type)}</option>`
        : "";
    // 行号 i 只是 DOM 行的序号（data-transition-* 传它）；显示的
    // “转场 N（片段 a → b）”与后端命令都按当前边界 b 算（PUSH-101：
    // 边界由 id 对现算，不再是存下来的序号）；删除按边界发
    // remove_transition。
    return `<div class="sub-row">
        <span>转场 ${b + 1}（片段 ${b + 1} → ${b + 2}）</span>
        <select data-transition-type="${i}" aria-label="转场 ${b + 1} 类型">${unknown}${options}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(tr.duration)}"
          data-transition="${i}" aria-label="转场 ${b + 1} 时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-remove-transition="${b}" aria-label="删除转场 ${b + 1}">删除</button>
      </div>`;
  });
  // 休眠转场行（PUSH-102）：没有边界的对在这里出单独一行，
  // 片段号按当前全局序号现算（clipIndexById，1 起）；三处控件
  // 都用 left / right id 寻址（data-dormant-left / right），
  // 不用边界号、不用数组序号——数组序号随删 / 移变，id 对稳定。
  const dormantRows = tl.transitions
    .filter((tr) => transitionBoundary(tl, tr) === undefined)
    .map((tr) => {
      const li = clipIndexById(tl, tr.left);
      const ri = clipIndexById(tl, tr.right);
      const label = `休眠转场（片段 ${li !== undefined ? li + 1 : "?"} → ${ri !== undefined ? ri + 1 : "?"}）`;
      const options = TRANSITION_TYPES.map(
        (o) =>
          `<option value="${o.value}"${o.value === tr.type ? " selected" : ""}>${o.label}</option>`,
      ).join("");
      const unknown =
        !isValidTransitionType(tr.type) && tr.type
          ? `<option value="${esc(tr.type)}" selected>未知类型：${esc(tr.type)}</option>`
          : "";
      return `<div class="sub-row">
        <span>${label}</span>
        <select data-dormant-transition-type data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="${label}类型">${unknown}${options}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(tr.duration)}"
          data-dormant-transition data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="${label}时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-remove-dormant-transition data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="删除${label}">删除</button>
      </div>`;
    });
  box.innerHTML = boundaryRows.join("") + dormantRows.join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-103）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshTransitionDurationHints();
}

/** 给一个行内时长输入框写即时校验提示（PUSH-103，转场时长；
 *  PUSH-105 起片段时长与字幕起止共用）：非法时红框 +
 *  `aria-invalid` + 同行 `.field-hint` 里写原因，合法时清空。
 *  提示位在最近的 `.sub-row` 里（转场行 / 字幕行）或最近的
 *  `<tr>` 里（片段表行）。 */
function setDurationHint(input: HTMLInputElement, err: string | null): void {
  input.classList.toggle("invalid", err !== null);
  if (err !== null) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  const scope = input.closest(".sub-row") ?? input.closest("tr");
  const hint = scope?.querySelector(".field-hint");
  if (hint) hint.textContent = err ?? "";
}

/** 刷新三处转场时长输入框的即时校验提示（PUSH-103）：逐行按当前
 *  输入值算（> 0 且 < 相邻两片中较短一片；休眠行按它连接的两片
 *  算；新建行按边界两片算），非法时行内即时提示，新建行的
 *  「＋ 添加转场」按钮同步禁用；合法时提示清空、按钮恢复。只改
 *  提示位、红框与按钮置灰，不重建输入行、不动焦点。 */
function refreshTransitionDurationHints(): void {
  if (!timeline) return;
  const tl = timeline;
  const box = document.getElementById("transition-rows");
  if (!box) return;
  box.querySelectorAll<HTMLInputElement>("input[data-add-transition-duration]").forEach((input) => {
    const b = Number(input.dataset.addTransitionDuration);
    if (!Number.isInteger(b) || !tl.clips[b] || !tl.clips[b + 1]) return;
    const err = validateTransitionDuration(
      tl,
      clipIdAt(tl, b),
      clipIdAt(tl, b + 1),
      Number(input.value),
    );
    setDurationHint(input, err);
    const btn = input.closest(".sub-row")?.querySelector<HTMLButtonElement>("[data-add-transition]");
    if (btn) btn.disabled = err !== null;
  });
  box.querySelectorAll<HTMLInputElement>("input[data-transition]").forEach((input) => {
    const tr = tl.transitions[Number(input.dataset.transition)];
    if (!tr) return;
    setDurationHint(input, validateTransitionDuration(tl, tr.left, tr.right, Number(input.value)));
  });
  box.querySelectorAll<HTMLInputElement>("input[data-dormant-transition]").forEach((input) => {
    setDurationHint(
      input,
      validateTransitionDuration(
        tl,
        input.dataset.dormantLeft ?? "",
        input.dataset.dormantRight ?? "",
        Number(input.value),
      ),
    );
  });
}

/** 找出本次行内编辑里被改成非法的转场时长（PUSH-103）：逐条比对
 *  改前 / 改后转场，时长变了且新值不满足“> 0 且 < 相邻两片”时
 *  返回中文原因，否则 null。调用方（`commitPendingEdit`）据此在
 *  失焦时直接回滚、不发命令——与后端拒绝的回滚模式一致。 */
function findInvalidChangedTransitionDuration(before: Timeline, after: Timeline): string | null {
  if (before.transitions.length !== after.transitions.length) return null;
  for (let i = 0; i < after.transitions.length; i++) {
    const prev = before.transitions[i];
    const next = after.transitions[i];
    if (prev.duration === next.duration) continue;
    const err = validateTransitionDuration(after, next.left, next.right, next.duration);
    if (err) return err;
  }
  return null;
}

/** 找出本次行内编辑里被改成非法的片段时长（PUSH-105）：逐条比对
 *  改前 / 改后片段，时长变了且新值 ≤ 0 时返回中文原因，否则 null。
 *  调用方（`commitPendingEdit`）据此在失焦时直接回滚、不发命令
 *  ——与 PUSH-103 的转场时长失焦回滚同一模式。 */
function findInvalidChangedClipDuration(before: Timeline, after: Timeline): string | null {
  if (before.clips.length !== after.clips.length) return null;
  for (let i = 0; i < after.clips.length; i++) {
    if (before.clips[i].duration === after.clips[i].duration) continue;
    const err = validateClipDuration(after.clips[i].duration);
    if (err) return `片段 ${i + 1}：${err}`;
  }
  return null;
}

/** 找出本次行内编辑里被改成非法的字幕起止（PUSH-105）：逐条比对
 *  改前 / 改后字幕，起止变了且新值不满足“开始 ≥ 0、开始 < 结束、
 *  结束 ≤ 总时长”时返回中文原因，否则 null。调用方
 *  （`commitPendingEdit`）据此在失焦时直接回滚、不发命令。 */
function findInvalidChangedSubtitleRange(before: Timeline, after: Timeline): string | null {
  if (before.subtitles.length !== after.subtitles.length) return null;
  const total = totalDuration(after);
  for (let i = 0; i < after.subtitles.length; i++) {
    const prev = before.subtitles[i];
    const next = after.subtitles[i];
    if (prev.start === next.start && prev.end === next.end) continue;
    const err = validateSubtitleRange(next.start, next.end, total);
    if (err) return `字幕 ${i + 1}：${err}`;
  }
  return null;
}

/** 刷新片段时长输入框的即时校验提示（PUSH-105）：逐行按当前
 *  输入值算（时长须 > 0），非法时红框 + `aria-invalid` + 同行
 *  `.field-hint` 写原因，合法时清空。只改提示位与红框，不重建
 *  输入行、不动焦点。 */
function refreshClipDurationHints(): void {
  if (!timeline) return;
  const body = document.getElementById("clip-rows");
  if (!body) return;
  body.querySelectorAll<HTMLInputElement>('input[data-field="duration"]').forEach((input) => {
    setDurationHint(input, validateClipDuration(Number(input.value)));
  });
}

/** 刷新字幕起止输入框的即时校验提示（PUSH-105）：逐行按当前
 *  输入值算（开始 ≥ 0、开始 < 结束、结束 ≤ 总时长），非法时两
 *  个输入框都红框 + `aria-invalid` + 行内 `.field-hint` 写原因，
 *  合法时清空。输入框里的值以 DOM 为准（正在打的字还没写进时间
 *  线也能判），非数字时回落到时间线里的值、不误报。只改提示位
 *  与红框，不重建输入行、不动焦点。 */
function refreshSubtitleRangeHints(): void {
  if (!timeline) return;
  const tl = timeline;
  const box = document.getElementById("subtitle-rows");
  if (!box) return;
  const total = totalDuration(tl);
  box.querySelectorAll<HTMLElement>(".sub-row").forEach((row) => {
    const startInput = row.querySelector<HTMLInputElement>('input[data-field="start"]');
    const endInput = row.querySelector<HTMLInputElement>('input[data-field="end"]');
    if (!startInput || !endInput) return;
    const idx = Number(startInput.dataset.sub);
    const sub = tl.subtitles[idx];
    if (!sub) return;
    const start = Number.isFinite(Number(startInput.value))
      ? Number(startInput.value)
      : sub.start;
    const end = Number.isFinite(Number(endInput.value)) ? Number(endInput.value) : sub.end;
    const err = validateSubtitleRange(start, end, total);
    setDurationHint(startInput, err);
    endInput.classList.toggle("invalid", err !== null);
    if (err !== null) endInput.setAttribute("aria-invalid", "true");
    else endInput.removeAttribute("aria-invalid");
  });
}

/** 刷新批量条两个输入框的即时校验提示（PUSH-106）：批量改时长
 *  按当前输入值算（须 > 0），按比例缩放按当前输入值与时间线算
 *  （倍数 > 0、缩放后无 0 秒片段、字幕缩放后不越界）；非法时输
 *  入框红框 + `aria-invalid`、对应按钮禁用，原因写进两框共用的
 *  #batch-msg（时长框的原因优先）；合法时清空提示、按钮恢复。
 *  输入时刷新；PUSH-107 起时间线变化时也刷新（见
 *  `refreshBatchValidationHints`），点按钮时的整批拒绝与原因
 *  提示保留不动。 */
function refreshBatchHints(): void {
  if (!timeline) return;
  const durInput = el<HTMLInputElement>("batch-duration-input");
  const scaleInput = el<HTMLInputElement>("batch-scale-input");
  const durErr = validateBatchDuration(Number(durInput.value));
  const scaleErr = validateBatchScale(timeline, Number(scaleInput.value));
  durInput.classList.toggle("invalid", durErr !== null);
  if (durErr !== null) durInput.setAttribute("aria-invalid", "true");
  else durInput.removeAttribute("aria-invalid");
  scaleInput.classList.toggle("invalid", scaleErr !== null);
  if (scaleErr !== null) scaleInput.setAttribute("aria-invalid", "true");
  else scaleInput.removeAttribute("aria-invalid");
  el("batch-msg").textContent = durErr ?? scaleErr ?? "";
  el<HTMLButtonElement>("batch-all-btn").disabled = durErr !== null;
  el<HTMLButtonElement>("batch-scale-btn").disabled = scaleErr !== null;
}

/** 刷新字幕平移输入框的即时校验提示（PUSH-106）：按当前输入值
 *  与时间线算前后两个方向（秒数须 > 0、平移后全部字幕仍在
 *  [0, 总时长] 内）；秒数本身非法或两个方向都不行时输入框红框
 *  + `aria-invalid`，原因写进 #subtitle-shift-msg（秒数非法时
 *  写秒数的原因，只一个方向不行时写该方向的原因，两个方向都
 *  不行时写前移的原因）；只一个方向不行时只禁用该方向的按钮。
 *  输入时刷新；PUSH-107 起时间线变化时也刷新（见
 *  `refreshBatchValidationHints`），点按钮时的整批拒绝与原因
 *  提示保留不动。 */
function refreshSubtitleShiftHints(): void {
  if (!timeline) return;
  const input = el<HTMLInputElement>("subtitle-shift-input");
  const secs = Number(input.value);
  const backErr = validateSubtitleShift(timeline, secs, -1);
  const fwdErr = validateSubtitleShift(timeline, secs, 1);
  const inputErr = backErr !== null && fwdErr !== null ? backErr : null;
  input.classList.toggle("invalid", inputErr !== null);
  if (inputErr !== null) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  el("subtitle-shift-msg").textContent = backErr ?? fwdErr ?? "";
  el<HTMLButtonElement>("shift-subtitles-back-btn").disabled = backErr !== null;
  el<HTMLButtonElement>("shift-subtitles-forward-btn").disabled = fwdErr !== null;
}

/** 批量条两处即时校验一起刷新（PUSH-107）：输入框的值在时间线
 *  换了之后可能变合法 / 变非法（例如缩放成功后同一倍数会让字
 *  幕越界、平移成功后同一秒数可能越界），只在 `input` 事件时
 *  刷新会留 stale 的提示与按钮状态。调用点：`renderMeta` 末尾
 *  （加载 / 换时间线、批量提交成功、撤销 / 重做等一切走
 *  `renderMeta` 的时间线变化）与三处行内输入的事件委托（片段
 *  时长、转场时长、字幕起止直接改时间线、不走 `renderMeta`）。
 *  只读输入框当前值、改提示位与按钮禁用，不重建输入行、不动
 *  焦点；提交函数与后端规则零改动。 */
function refreshBatchValidationHints(): void {
  refreshBatchHints();
  refreshSubtitleShiftHints();
}

function updateTotal(): void {
  if (!timeline) return;
  el("total-duration").textContent = formatSecs(totalDuration(timeline));
}

// ---------- 撤销 / 重做（快照栈） ----------

/** 深拷贝当前时间线（快照用；timeline 只有纯数据，JSON 往返足够）。 */
function snapshotTimeline(): Timeline | null {
  return timeline ? (JSON.parse(JSON.stringify(timeline)) as Timeline) : null;
}

/** 把一份快照压入撤销栈并清空重做栈（新操作使重做失效）。 */
function pushUndoSnapshot(snap: Timeline): void {
  undoStack.push(JSON.parse(JSON.stringify(snap)) as Timeline);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

/** 在一次时间线 mutation 之前调用：把改前状态压栈。
 *  调用方须先完成全部合法性校验——被拒绝的操作不进栈。 */
function pushUndo(): void {
  const snap = snapshotTimeline();
  if (snap) pushUndoSnapshot(snap);
}

/** 刷新撤销 / 重做按钮的置灰状态：无时间线或栈空时禁用。
 *  core 接管时按后端返回的 can_undo / can_redo，否则按本地
 *  快照栈。直接读 DOM 而不用 el()：加载新时间线前也可能被调用。 */
function updateUndoButtons(): void {
  const undoBtn = document.getElementById("undo-btn") as HTMLButtonElement | null;
  const redoBtn = document.getElementById("redo-btn") as HTMLButtonElement | null;
  const canUndo = coreHistoryReady ? coreCanUndo : undoStack.length > 0;
  const canRedo = coreHistoryReady ? coreCanRedo : redoStack.length > 0;
  if (undoBtn) undoBtn.disabled = !timeline || !canUndo;
  if (redoBtn) redoBtn.disabled = !timeline || !canRedo;
}

/** 把后端 HistoryState 接成当前时间线并全量重绘（applySnapshot 的
 *  后端版：时间线以 core 返回的为准，撤销按钮按 core 的
 *  can_undo / can_redo 置灰）。 */
function applyHistoryState(state: HistoryState, restoreSelection = false): void {
  coreCanUndo = state.can_undo;
  coreCanRedo = state.can_redo;
  applySnapshot(parseTimeline(state.timeline), restoreSelection);
  updateUndoButtons();
}

/** 把当前时间线载入后端 History（加载新时间线时调用）：
 *  成功则 core 接管此后全部 mutation，失败（浏览器预览）
 *  则沿用本地快照栈。任务进串行队列，执行时重读当前时间线，
 *  所以加载后立刻又改了时间线也不会把旧版本载进去。 */
async function syncCoreHistory(): Promise<void> {
  const gen = timelineGeneration;
  await queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return;
    const current = timeline;
    if (!current) {
      coreHistoryReady = false;
      updateUndoButtons();
      return;
    }
    const json = serializeTimeline(current);
    const state = await callTauri<HistoryState>("init_timeline_history", { json });
    if (gen !== timelineGeneration) return;
    if (state && json === currentTimelineJson() && !undoStack.length) {
      coreHistoryReady = true;
      coreCanUndo = state.can_undo;
      coreCanRedo = state.can_redo;
    } else {
      coreHistoryReady = false;
    }
    updateUndoButtons();
  });
}

/** 一个 core 命令的发送结果：applied（后端已提交，前端已接管
 *  返回的状态）、fallback（Tauri 不可用，调用方走本地降级）、
 *  rejected（后端拒绝，本地一个字都没改）、stale（发送期间用户
 *  已加载新时间线，本次操作作废、什么都不做）。 */
type CommandOutcome =
  | { status: "applied" }
  | { status: "fallback" }
  | { status: "rejected"; error: string }
  | { status: "stale" };

/** 把一个 core 命令发给后端 History。成功时接管返回的状态；
 *  Tauri 不可用时回落本地（并把 core 接管标记清掉）；后端拒
 *  绝时不改本地，原因交给调用方显示。 */
async function applyTimelineCommand(command: unknown): Promise<CommandOutcome> {
  if (!coreHistoryReady || !timeline) return { status: "fallback" };
  const gen = timelineGeneration;
  return queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return { status: "stale" } as CommandOutcome;
    const res = await callTauriChecked<HistoryState>("apply_timeline_command", {
      command: JSON.stringify(command),
    });
    if (gen !== timelineGeneration) return { status: "stale" } as CommandOutcome;
    if (res.ok) {
      applyHistoryState(res.value);
      return { status: "applied" } as CommandOutcome;
    }
    if (res.error === "Tauri 不可用") {
      coreHistoryReady = false;
      updateUndoButtons();
      return { status: "fallback" } as CommandOutcome;
    }
    return { status: "rejected", error: res.error } as CommandOutcome;
  });
}

let editAlertTimer = 0;
function showEditRejection(error: string): void {
  const alert = el("edit-alert");
  alert.textContent = el("load-msg").textContent = `操作被拒绝：${error}`;
  alert.hidden = false;
  window.clearTimeout(editAlertTimer);
  editAlertTimer = window.setTimeout(() => { alert.hidden = true; }, 5000);
}

/** 把一份快照恢复为当前时间线并全量重绘（撤销 / 重做共用）。
 *  校验与渲染规划结果随时间线失效，先清空再走防抖重校验。 */
function applySnapshot(next: Timeline, restoreSelection = false): void {
  timeline = JSON.parse(JSON.stringify(next)) as Timeline;
  validation = null;
  planArgv = null;
  planError = null;
  renderResult = null;
  renderError = null;
  stopPreview();
  renderMeta();
  renderClips();
  renderSubtitles();
  renderTrack(restoreSelection);
  renderBgmPicker();
  renderValidation();
  renderPlan();
  renderRenderResult();
  updateRenderButton();
  scheduleValidation();
}

/** 调一个无参后端历史命令（timeline_undo / timeline_redo）：
 *  进串行队列，代际变化时结果作废；返回后端状态或失败原因。 */
async function runHistoryCommand(
  cmd: string,
): Promise<
  | { status: "ok"; state: HistoryState }
  | { status: "fallback" }
  | { status: "rejected"; error: string }
  | { status: "stale" }
> {
  const gen = timelineGeneration;
  return queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return { status: "stale" } as const;
    const res = await callTauriChecked<HistoryState>(cmd, {});
    if (gen !== timelineGeneration) return { status: "stale" } as const;
    if (res.ok) return { status: "ok", state: res.value } as const;
    if (res.error === "Tauri 不可用") {
      coreHistoryReady = false;
      updateUndoButtons();
      return { status: "fallback" } as const;
    }
    return { status: "rejected", error: res.error } as const;
  });
}

async function undoTimeline(): Promise<void> {
  if (!timeline) return;
  if (coreHistoryReady) {
    const outcome = await runHistoryCommand("timeline_undo");
    if (outcome.status === "ok") applyHistoryState(outcome.state, true);
    return;
  }
  if (undoStack.length === 0) return;
  const current = snapshotTimeline();
  const prev = undoStack.pop() as Timeline;
  if (current) {
    redoStack.push(current);
    if (redoStack.length > UNDO_LIMIT) redoStack.shift();
  }
  applySnapshot(prev, true);
  updateUndoButtons();
}

async function redoTimeline(): Promise<void> {
  if (!timeline) return;
  if (coreHistoryReady) {
    const outcome = await runHistoryCommand("timeline_redo");
    if (outcome.status === "ok") applyHistoryState(outcome.state, true);
    return;
  }
  if (redoStack.length === 0) return;
  const current = snapshotTimeline();
  const next = redoStack.pop() as Timeline;
  if (current) undoStack.push(current);
  applySnapshot(next, true);
  updateUndoButtons();
}

/** 比较改前快照与当前时间线，生成能表达这组改动的 core 命令：
 *  行内输入一次只改一个字段，这里按字段逐个比对（标题 / 比例 /
 *  帧率 / 片段时长与字幕 / 转场时长与类型 / 字幕起止与文本 /
 *  BGM 音量）。结构变化（片段 / 字幕 / 转场增减、BGM 换曲）
 *  是离散操作、不走行内输入，出现时返回 null——调用方改走重建历史。 */
function diffTimelineCommands(before: Timeline, after: Timeline): unknown[] | null {
  if (
    before.clips.length !== after.clips.length ||
    before.transitions.length !== after.transitions.length ||
    before.subtitles.length !== after.subtitles.length ||
    (before.bgm?.src ?? null) !== (after.bgm?.src ?? null)
  ) {
    return null;
  }
  const commands: unknown[] = [];
  if (before.title !== after.title) {
    commands.push({ op: "set_title", title: after.title });
  }
  if (before.aspect !== after.aspect) {
    commands.push({ op: "set_aspect", aspect: after.aspect });
  }
  if (before.fps !== after.fps) {
    commands.push({ op: "set_fps", fps: after.fps });
  }
  if (before.gapColor !== after.gapColor) {
    commands.push({ op: "set_gap_color", color: after.gapColor ?? null });
  }
  if (before.titleCardColor !== after.titleCardColor) {
    commands.push({ op: "set_title_card_color", color: after.titleCardColor ?? null });
  }
  if (before.subtitleBgColor !== after.subtitleBgColor) {
    commands.push({ op: "set_subtitle_bg_color", color: after.subtitleBgColor ?? null });
  }
  if (before.subtitleBgOpacity !== after.subtitleBgOpacity) {
    commands.push({ op: "set_subtitle_bg_opacity", opacity: after.subtitleBgOpacity ?? null });
  }
  if (before.bgm && after.bgm && before.bgm.volume !== after.bgm.volume) {
    commands.push({ op: "set_bgm_volume", volume: after.bgm.volume });
  }
  before.clips.forEach((clip, i) => {
    const next = after.clips[i];
    if (clip.duration !== next.duration) {
      commands.push({ op: "set_clip_duration", index: i, duration: next.duration });
    }
    if ((clip.track ?? DEFAULT_TRACK_ID) !== (next.track ?? DEFAULT_TRACK_ID)) {
      commands.push({
        op: "move_clip_to_track",
        index: i,
        track: next.track ?? DEFAULT_TRACK_ID,
      });
    }
    if ((clip.caption ?? null) !== (next.caption ?? null)) {
      commands.push({
        op: "set_clip_caption",
        index: i,
        caption: next.caption ?? null,
      });
    }
  });
  before.transitions.forEach((tr, i) => {
    const next = after.transitions[i];
    // 发给后端的寻址：有边界的对按边界发
    // set_transition_duration / set_transition_type
    // （PUSH-101：由 id 对现算）；没有边界的休眠对按 id 对发
    // by-ids 命令（PUSH-102），行内输入也能改到它。
    const boundary = transitionBoundary(after, tr);
    if (boundary === undefined) {
      if (tr.duration !== next.duration) {
        commands.push({
          op: "set_transition_duration_by_ids",
          left: tr.left,
          right: tr.right,
          duration: next.duration,
        });
      }
      if (tr.type !== next.type) {
        commands.push({
          op: "set_transition_type_by_ids",
          left: tr.left,
          right: tr.right,
          type: next.type,
        });
      }
      return;
    }
    if (tr.duration !== next.duration) {
      commands.push({ op: "set_transition_duration", index: boundary, duration: next.duration });
    }
    if (tr.type !== next.type) {
      commands.push({ op: "set_transition_type", index: boundary, type: next.type });
    }
  });
  before.subtitles.forEach((sub, i) => {
    const next = after.subtitles[i];
    const patch: Record<string, unknown> = { op: "set_subtitle", index: i };
    let changed = false;
    if (sub.start !== next.start) {
      patch.start = next.start;
      changed = true;
    }
    if (sub.end !== next.end) {
      patch.end = next.end;
      changed = true;
    }
    if (sub.text !== next.text) {
      patch.text = next.text;
      changed = true;
    }
    if (changed) commands.push(patch);
  });
  return commands;
}

/** 行内输入的编辑收尾：聚焦时拍的快照若与当前时间线不同，
 *  说明这次编辑真改了东西。core 接管时把差量发成命令（单个
 *  命令或 Batch），成功后以后端返回的时间线为准；被拒时把本地
 *  改回改前快照并提示原因；Tauri 不可用时回落本地快照栈；差量
 *  无法表达成命令时（结构变了）以后端重建历史为准。 */
async function commitPendingEdit(): Promise<void> {
  if (!pendingEditSnapshot || !timeline) {
    pendingEditSnapshot = null;
    return;
  }
  const before = pendingEditSnapshot;
  pendingEditSnapshot = null;
  if (JSON.stringify(before) === JSON.stringify(timeline)) return;
  // PUSH-103：行内改的转场时长若非法（> 0 且 < 相邻两片），失焦时
  // 不提交、直接恢复改前值并提示——与后端拒绝的回滚模式一致
  // （不发命令；浏览器预览与 Tauri 接管都走这里）。
  const badDuration = findInvalidChangedTransitionDuration(before, timeline);
  if (badDuration) {
    showEditRejection(badDuration);
    applySnapshot(before);
    return;
  }
  // PUSH-105：行内改的片段时长 / 字幕起止若非法，失焦时不提交、
  // 直接恢复改前值并提示——与上面转场时长的失焦回滚同一模式
  // （不发命令；浏览器预览与 Tauri 接管都走这里）。
  const badClipDuration = findInvalidChangedClipDuration(before, timeline);
  if (badClipDuration) {
    showEditRejection(badClipDuration);
    applySnapshot(before);
    return;
  }
  const badSubtitleRange = findInvalidChangedSubtitleRange(before, timeline);
  if (badSubtitleRange) {
    showEditRejection(badSubtitleRange);
    applySnapshot(before);
    return;
  }
  const commands = diffTimelineCommands(before, timeline);
  if (!coreHistoryReady) {
    pushUndoSnapshot(before);
    return;
  }
  if (commands === null || commands.length === 0) {
    await syncCoreHistory();
    return;
  }
  const command = commands.length === 1 ? commands[0] : { op: "batch", commands };
  const outcome = await applyTimelineCommand(command);
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "fallback") {
    pushUndoSnapshot(before);
    return;
  }
  // 被拒：本地改回改前快照（行内输入已实时改了本地时间线），
  // 提示后端原因，并重绘输入框回到改前值。
  showEditRejection(outcome.error);
  applySnapshot(before);
}

function renderClips(): void {
  if (!timeline) return;
  const body = el("clip-rows");
  const clips = timeline.clips;
  if (clips.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="empty">暂无片段</td></tr>`;
    return;
  }
  body.innerHTML = clips
    .map(
      (c, i) => `<tr>
        <td>${i + 1}</td>
        <td><span class="src" title="${esc(c.src)}">${esc(fileNameOf(c.src))}</span></td>
        <td><input type="number" min="0.1" step="0.001" value="${formatSecsNum(c.duration)}"
             data-clip="${i}" data-field="duration" aria-label="片段 ${i + 1} 时长" /> <span class="field-hint"></span></td>
        <td><select data-clip-track="${i}" aria-label="片段 ${i + 1} 轨道">${trackOptions(c.track ?? DEFAULT_TRACK_ID)}</select></td>
        <td><input type="text" value="${esc(c.caption ?? "")}"
             data-clip="${i}" data-field="caption" placeholder="无字幕"
             aria-label="片段 ${i + 1} 字幕" /></td>
        <td><button type="button" class="mini" data-move-clip="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="片段 ${i + 1} 上移">↑</button> <button type="button" class="mini" data-move-clip="${i}" data-dir="1" ${i === clips.length - 1 ? "disabled" : ""} aria-label="片段 ${i + 1} 下移">↓</button> <button type="button" class="mini" data-nudge-clip="${i}" data-step="${-nudgeStep}" ${c.duration <= nudgeStep ? "disabled" : ""} aria-label="片段 ${i + 1} 时长减 ${nudgeStep} 秒">−${nudgeStep}s</button> <button type="button" class="mini" data-nudge-clip="${i}" data-step="${nudgeStep}" ${c.duration >= 60 ? "disabled" : ""} aria-label="片段 ${i + 1} 时长加 ${nudgeStep} 秒">+${nudgeStep}s</button> <button type="button" class="mini" data-dup-clip="${i}" aria-label="复制片段 ${i + 1}">复制</button> <button type="button" class="mini" data-split-clip="${i}" aria-label="中点分割片段 ${i + 1}">中点分割</button> <button type="button" class="del" data-del-clip="${i}" aria-label="移除片段 ${i + 1}">移除</button></td>
      </tr>`,
    )
    .join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-105）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshClipDurationHints();
}

/** 片段行“轨道”下拉框的选项：每条轨道一项；片段落在未知轨道
 *  id 上时多渲染一项原值并选中，值不丢、校验会报错提示
 *  （与转场类型下拉框的未知值处理同一模式）。 */
function trackOptions(currentTrackId: string): string {
  if (!timeline) return "";
  const t = timeline;
  const known = t.tracks.some((tr) => tr.id === currentTrackId);
  const unknown = !known
    ? `<option value="${esc(currentTrackId)}" selected>未知轨道：${esc(currentTrackId)}</option>`
    : "";
  return (
    unknown +
    t.tracks
      .map(
        (tr) =>
          `<option value="${esc(tr.id)}"${tr.id === currentTrackId ? " selected" : ""}>${esc(trackLabel(t, tr))}</option>`,
      )
      .join("")
  );
}

function renderSubtitles(): void {
  if (!timeline) return;
  const box = el("subtitle-rows");
  if (timeline.subtitles.length === 0) {
    box.innerHTML = `<p class="empty">暂无字幕，可点击下方按钮添加。</p>`;
    return;
  }
  box.innerHTML = timeline.subtitles
    .map(
      (s, i) => `<div class="sub-row">
        <span>${i + 1}.</span>
        <input type="number" min="0" step="0.001" value="${formatSecsNum(s.start)}"
          data-sub="${i}" data-field="start" aria-label="字幕 ${i + 1} 开始时间" /> —
        <input type="number" min="0" step="0.001" value="${formatSecsNum(s.end)}"
          data-sub="${i}" data-field="end" aria-label="字幕 ${i + 1} 结束时间" />
        <span class="field-hint"></span>
        <input type="text" value="${esc(s.text)}"
          data-sub="${i}" data-field="text" placeholder="字幕文本"
          aria-label="字幕 ${i + 1} 文本" />
        <button type="button" class="del" data-del-sub="${i}">删除</button>
      </div>`,
    )
    .join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-105）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshSubtitleRangeHints();
}

// ---------- 背景音乐选择（音乐库） ----------

/** 当前 BGM 是否为音乐库曲目，是则返回文件名，否则返回 null。 */
function currentBgmFile(): string | null {
  const src = timeline?.bgm?.src ?? "";
  const base = fileNameOf(src);
  return BUNDLED_TRACKS.some((t) => t.file === base) ? base : null;
}

function renderBgmPicker(): void {
  const box = el("bgm-tracks");
  const current = currentBgmFile();
  box.innerHTML = BUNDLED_TRACKS.map((t) => {
    const selected = current === t.file;
    return `<div class="bgm-track${selected ? " selected" : ""}">
      <button type="button" data-bgm-track="${t.file}" aria-pressed="${selected}">
        ${selected ? "✓ 已选 · " : ""}${esc(t.title)}
      </button>
      <span class="hint">${esc(t.artist)} · ${esc(t.license)} · ${t.durationLabel}</span>
    </div>`;
  }).join("");
  const controls = el("bgm-controls");
  const attribution = el("bgm-attribution");
  if (timeline?.bgm) {
    controls.hidden = false;
    el<HTMLInputElement>("bgm-volume-input").value = String(timeline.bgm.volume);
    const track = BUNDLED_TRACKS.find((t) => t.file === current);
    attribution.textContent = track?.attribution
      ? `署名（用在视频里时保留这行）：${track.attribution}`
      : track
        ? `${track.license}曲目，无需署名。`
        : `当前 BGM 不是音乐库曲目：${fileNameOf(timeline.bgm.src)}`;
  } else {
    controls.hidden = true;
    attribution.textContent = "";
  }
  el("bgm-msg").textContent = bgmMsg ?? "";
}

/** 选一首音乐库曲目作 BGM。
 *
 * Tauri 应用内：调 resolve_bundled_music 命令解析打包资源的绝对
 * 路径（后端只接受白名单里的 8 个文件名），失败时显示后端错误
 * 原文，不静默回退。浏览器预览下没有 Tauri 命令，src 写相对路径
 * `assets/music/<file>` 仅作选择演示，渲染仍需在 Tauri 应用内做。
 * 选完更新信息区并自动重校验。 */
async function selectBgmTrack(file: string): Promise<void> {
  if (!timeline) return;
  bgmMsg = null;
  const volume = timeline.bgm?.volume ?? 0.8;
  const generation = timelineGeneration;
  if (hasTauriInternals()) {
    const resolved = await callTauriChecked<string>("resolve_bundled_music", { file });
    updateTauriBadge();
    if (!timeline || generation !== timelineGeneration) return;
    if (!resolved.ok) {
      bgmMsg = `设置 BGM 失败：${resolved.error}`;
      renderBgmPicker();
      return;
    }
    // 同一曲目重复点选不产生新撤销步。
    if (!timeline.bgm || timeline.bgm.src !== resolved.value) {
      const outcome = await applyTimelineCommand({
        op: "set_bgm",
        src: resolved.value,
        volume,
      });
      if (outcome.status === "applied" || outcome.status === "stale") {
        renderMeta();
        renderBgmPicker();
        scheduleValidation();
        return;
      }
      if (outcome.status === "rejected") {
        bgmMsg = `设置 BGM 失败：${outcome.error}`;
        renderBgmPicker();
        return;
      }
      pushUndo();
    }
    timeline.bgm = { src: resolved.value, volume };
  } else {
    if (!timeline.bgm || timeline.bgm.src !== `assets/music/${file}`) pushUndo();
    timeline.bgm = { src: `assets/music/${file}`, volume };
    bgmMsg =
      "下载工程会保留曲目，桌面版打开后可导出配乐。";
  }
  renderMeta();
  renderBgmPicker();
  scheduleValidation();
}

// ---------- 时间轴轨道（拖拽改时长） ----------

function renderTrack(restoreSelection = false): void {
  stopPreview();
  dragState = moveDragState = null;
  mainWindows = timeline ? trackWindows(timeline, mainTrackId(timeline)) : [];
  projectDurationMs = timeline ? Math.max(0, secsToMs(totalDuration(timeline))) : 0;
  monitor.reset(timeline);
  view.render(timeline);
  // 还原删除操作时，播放头所在的镜头也可能随之改变。
  const restored = restoreSelection ? indexAtPlayhead(playheadMs) : undefined;
  syncSelection(restored ?? selectedIndex());
  updateClock(playheadMs, false, false);
  void showProjectTime();
}

/** 把第 index（0 起）个片段移到轨道 trackId：
 *  Tauri 应用内发 move_clip_to_track 命令走后端 History（可撤销；
 *  PUSH-101 起换轨不丢弃转场，涉及该片段的对休眠、移回同轨恢复）；
 *  浏览器预览下走本地快照栈，同样什么都不用做。
 *  移到当前轨道是无操作。 */
async function moveClipToTrack(index: number, trackId: string): Promise<void> {
  if (!timeline) return;
  const clip = timeline.clips[index];
  if (!clip) return;
  if ((clip.track ?? DEFAULT_TRACK_ID) === trackId) return;
  const outcome = await applyTimelineCommand({
    op: "move_clip_to_track",
    index,
    track: trackId,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderClips();
    renderTrack();
    return;
  }
  const t = timeline;
  if (!t.tracks.some((tr) => tr.id === trackId)) {
    showEditRejection(`轨道 ${trackId} 不存在。`);
    renderClips();
    renderTrack();
    return;
  }
  // 本地降级按后端同规则（PUSH-101）：换轨什么都不用做——转场
  // 按 id 对自动跟随，涉及该片段的对休眠、移回即恢复；不再拦住移动。
  pushUndo();
  clip.track = trackId;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 把第 index（0 起）个片段落点到轨道 trackId 的 startSecs 秒处：
 *  Tauri 应用内发 place_clip 命令走后端 History（可撤销；首选轨
 *  放不下时后端自动换同种空轨、都没有则新建一轨；带转场时后端
 *  拒绝；主轨也可落点，落下带显式 start）；浏览器预览下走本地
 *  同规则试放（simulatePlaceClip）。落点与原位置相同时无操作。 */
async function placeClip(
  index: number,
  trackId: string,
  startSecs: number,
): Promise<void> {
  if (!timeline) return;
  const clip = timeline.clips[index];
  if (!clip) return;
  const outcome = await applyTimelineCommand({
    op: "place_clip",
    index,
    track: trackId,
    start: startSecs,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderClips();
    renderTrack();
    return;
  }
  const sim = simulatePlaceClip(timeline, index, trackId, startSecs);
  if (!sim.ok) {
    showEditRejection(sim.error ?? "无法落点。");
    renderClips();
    renderTrack();
    return;
  }
  if (sim.noop) return;
  pushUndo();
  if (sim.newTrack) timeline.tracks.push(sim.newTrack);
  clip.track = sim.track as string;
  if (sim.start === null || sim.start === undefined) {
    delete clip.start;
  } else {
    clip.start = sim.start;
  }
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 新增一条指定类型的空轨道：Tauri 应用内发 add_track 命令
 *  走后端 History（id / 默认名由后端按最小未用序号编，可撤销）；
 *  浏览器预览下走本地降级，按 suggestTrack 的同规则算 id 与名。 */
async function addTrack(): Promise<void> {
  if (!timeline) return;
  const kind = (el<HTMLSelectElement>("add-track-kind").value || "video") as TrackKind;
  const outcome = await applyTimelineCommand({ op: "add_track", kind });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  const { id, name } = suggestTrack(timeline, kind);
  timeline.tracks.push({ id, kind, name, visible: true, muted: false });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 轨道改名：Tauri 应用内发 rename_track 命令走后端 History；
 *  浏览器预览下走本地降级。空名与改成现名时不发命令、不进栈。 */
async function renameTrack(trackId: string, name: string): Promise<void> {
  if (!timeline) return;
  const track = timeline.tracks.find((tr) => tr.id === trackId);
  if (!track) return;
  const trimmed = name.trim();
  if (!trimmed) {
    showEditRejection("轨道名不能为空。");
    renderTrack();
    return;
  }
  if (trimmed === ((track.name ?? "").trim() || track.id)) {
    renderTrack();
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "rename_track",
    track: trackId,
    name: trimmed,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTrack();
    return;
  }
  pushUndo();
  track.name = trimmed;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 把轨道名换成行内输入框：回车 / 失焦提交改名，Esc 取消。
 *  提交后重绘由 renameTrack 负责；取消时直接重绘还原。 */
function startRenameTrack(trackId: string, head: HTMLElement): void {
  const track = timeline?.tracks.find((tr) => tr.id === trackId);
  if (!track) return;
  const current = (track.name ?? "").trim() || track.id;
  head.innerHTML = `<input type="text" class="lane-rename-input" value="${esc(current)}" aria-label="轨道改名" maxlength="24">`;
  const input = head.querySelector("input") as HTMLInputElement;
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean): void => {
    if (done) return;
    done = true;
    if (commit) void renameTrack(trackId, input.value);
    else renderTrack();
  };
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
}

/** 删除一条轨道：Tauri 应用内发 delete_track 命令走后端 History；
 *  浏览器预览下走本地降级，守住后端同一条规则（主轨、有片段的
 *  轨道都删不掉）。删除成功后片段表的轨道下拉框也要重建。 */
async function deleteTrack(trackId: string): Promise<void> {
  if (!timeline) return;
  const outcome = await applyTimelineCommand({ op: "delete_track", track: trackId });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTrack();
    return;
  }
  if (trackId === mainTrackId(timeline)) {
    showEditRejection(`主轨 ${trackId} 不能删除。`);
    renderTrack();
    return;
  }
  if (timeline.clips.some((c) => (c.track ?? DEFAULT_TRACK_ID) === trackId)) {
    showEditRejection(`轨道 ${trackId} 上还有片段，请先移走。`);
    renderTrack();
    return;
  }
  pushUndo();
  timeline.tracks = timeline.tracks.filter((tr) => tr.id !== trackId);
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 指针纵坐标落在第几行轨道上（跨轨拖拽用；用各行矩形判断，
 *  不用 elementFromPoint——拖拽时指针捕获在片段块上）。 */
function laneIdAtPoint(clientY: number): string | null {
  const lanes = document.querySelectorAll("[data-lane]");
  for (const lane of lanes) {
    const rect = (lane as HTMLElement).getBoundingClientRect();
    if (clientY >= rect.top && clientY <= rect.bottom) {
      return (lane as HTMLElement).dataset.lane ?? null;
    }
  }
  return null;
}

function onMoveDragMove(e: PointerEvent): void {
  const state = moveDragState;
  if (!state || !timeline || e.pointerId !== state.pointerId) return;
  state.lastX = e.clientX;
  state.lastY = e.clientY;
  const current = timeline.clips[state.index]?.track ?? DEFAULT_TRACK_ID;
  const target = laneIdAtPoint(e.clientY);
  state.targetTrack = target;
  // 只高亮“换了轨”的目标行，当前行不高亮。
  document.querySelectorAll("[data-lane]").forEach((lane) => {
    (lane as HTMLElement).classList.toggle(
      "drag-target",
      (lane as HTMLElement).dataset.lane === target && target !== current,
    );
  });
  updateDragGhost();
}

/** 落点拖拽的落点毫秒数（与 endMoveDrag 同规则：拖前窗口开始 +
 *  横向位移换算，不小于 0），幽灵块与松手落点共用这一算式。 */
function dropMsOf(state: NonNullable<typeof moveDragState>): number {
  const time = Math.max(0, state.startMs + Math.round((state.lastX - state.startX) / view.getScale() * 1000));
  return view.snap(time, state.index);
}

/** 移除拖拽幽灵块（松手、取消、点按无操作时调；renderTrack 重建
 *  innerHTML 时幽灵块作为子节点也一并消失，这里是显式兜底）。 */
function hideDragGhost(): void {
  document.querySelector(".drag-ghost")?.remove();
}

/** 按当前拖拽状态刷新幽灵块：只在会产生改动的落点上显示，位置
 *  与轨道取 simulatePlaceClip 的真实落点（含自动换轨）；落点被拒
 *  绝时在指针所在行显示红虚线块；无空轨、松手会新建一轨时在指针
 *  所在行显示点状边框块（文案带“· 新轨道”）；4px 以内的点按、
 *  无操作落点、指针移出轨道行时隐藏。 */
function updateDragGhost(): void {
  const state = moveDragState;
  if (!state || !timeline) {
    hideDragGhost();
    return;
  }
  const clip = timeline.clips[state.index];
  const target = state.targetTrack;
  if (!clip || !target) {
    hideDragGhost();
    return;
  }
  const currentTrack = clip.track ?? DEFAULT_TRACK_ID;
  const dx = state.lastX - state.startX;
  const dy = state.lastY - state.startY;
  // 4px 以内的点按不产生落点（与 endMoveDrag 同阈值），不显示幽灵块。
  if (Math.abs(dx) < 4 && Math.abs(dy) < 4 && target === currentTrack) {
    hideDragGhost();
    return;
  }
  const dropMs = dropMsOf(state);
  const sim = simulatePlaceClip(timeline, state.index, target, dropMs / 1000);
  if (sim.noop) {
    hideDragGhost();
    return;
  }
  // 落点被拒绝（带转场等）：在指针所在行、落点处显示红虚线块。
  // 没有空轨、松手会新建一轨：新轨在 DOM 里还不存在，同样在指针
  // 所在行显示，点状边框 + 文案后缀标明会新建轨道。
  const ghostLane = sim.ok && !sim.newTrack && sim.track ? sim.track : target;
  const ghostStartSecs = sim.ok && !sim.newTrack && sim.start != null ? sim.start : dropMs / 1000;
  const laneClips = document.querySelector(
    `[data-lane="${ghostLane}"] .track-lane-clips`,
  ) as HTMLElement | null;
  if (!laneClips) {
    hideDragGhost();
    return;
  }
  let ghost = document.querySelector(".drag-ghost") as HTMLElement | null;
  if (!ghost) {
    ghost = document.createElement("div");
    ghost.className = "drag-ghost";
  }
  const cap = (clip.caption ?? "").trim() || fileNameOf(clip.src);
  ghost.textContent = `${cap} · ${formatSecsShort(clip.duration)}${sim.ok && sim.newTrack ? " · 新轨道" : ""}`;
  ghost.title = sim.ok
    ? sim.newTrack
      ? "松手后新建轨道并落到这里"
      : `松手后落到 ${ghostLane} 的 ${formatSecsShort(ghostStartSecs)} 处`
    : (sim.error ?? "该落点会被拒绝");
  ghost.classList.toggle("ghost-invalid", !sim.ok);
  ghost.classList.toggle("ghost-new-track", Boolean(sim.ok && sim.newTrack));
  ghost.style.left = ghostStartSecs * view.getScale() + "px";
  ghost.style.width = clip.duration * view.getScale() + "px";

  if (ghost.parentElement !== laneClips) laneClips.appendChild(ghost);
}

async function endMoveDrag(event?: PointerEvent): Promise<void> {
  const state = moveDragState;
  if (!state) return;
  moveDragState = null;
  hideDragGhost();
  document.querySelectorAll("[data-lane]").forEach((lane) => {
    (lane as HTMLElement).classList.remove("drag-target");
  });
  if (!event) return;
  const clip = timeline?.clips[state.index];
  if (!clip) return;
  const currentTrack = clip.track ?? DEFAULT_TRACK_ID;
  const dx = event.clientX - state.startX;
  const dy = event.clientY - state.startY;
  if (
    Math.abs(dx) < 4 &&
    Math.abs(dy) < 4 &&
    (!state.targetTrack || state.targetTrack === currentTrack)
  ) {
    seek(view.pointerTime(state.startX), state.index);
    el("time-ruler").focus({ preventScroll: true });
    return;
  }
  if (!state.targetTrack) return;
  const dropMs = dropMsOf(state);
  await placeClip(state.index, state.targetTrack, dropMs / 1000);
}

function onDragMove(e: PointerEvent): void {
  const state = dragState;
  if (!state || !timeline || state.pointerId !== e.pointerId) return;
  const original = timeline.clips[state.index];
  const scale = view.getScale();
  const delta = Math.round((e.clientX - state.startX) / scale * 1000);
  const edgeMs = state.startMs + (state.left ? 0 : state.durationMs);
  const target = delta === 0 || e.altKey ? edgeMs + delta : view.snap(edgeMs + delta, state.index);
  // 拖动只更新手柄和时长反馈，松手后原子提交。取消、失焦和失败不会污染工程。
  const start = state.left ? Math.min(state.startMs + state.durationMs - 1, Math.max(state.earliest, target)) : state.startMs;
  const duration = state.left ? state.durationMs - start + state.startMs : Math.max(1, target - start);
  state.offsetMs = state.left ? start - state.startMs : duration - state.durationMs;
  const block = document.querySelector<HTMLElement>(`[data-track-clip="${state.index}"]`);
  if (!block || !original) return;
  block.style.width = duration * scale / 1000 + "px";
  block.style.left = start * scale / 1000 + "px";
  block.querySelector("[data-track-dur]")!.textContent = formatSecsShort(duration / 1000);
  block.classList.add("trimming");
}

async function endDrag(cancel = false) {
  const state = dragState;
  if (!state || !timeline) return;
  dragState = null;
  if (cancel || !state.offsetMs) {
    if (cancel || document.querySelector(".trimming")) renderTrack();
    return;
  }
  const next = snapshotTimeline()!;
  const clip = next.clips[state.index];
  if (state.left) trimStartLocal(clip, state.startMs, state.offsetMs);
  else clip.duration = (state.durationMs + state.offsetMs) / 1000;
  const command = state.left
    ? { op: "trim_clip_start", index: state.index, offset: state.offsetMs / 1000 }
    : { op: "set_clip_duration", index: state.index, duration: clip.duration };
  const outcome = await applyTimelineCommand(command);
  if (outcome.status === "applied" || outcome.status === "stale") return;
  const error = outcome.status === "rejected" ? outcome.error : validateLocally(next, true).errors[0];
  if (error) {
    renderTrack();
    showEditRejection(error);
    return;
  }
  pushUndo();
  applySnapshot(next);
}


// ---------- 波形（Web Audio API 本地解码） ----------

function drawWaveform(peaks: number[], label: string, isPlaceholder: boolean): void {
  const canvas = el<HTMLCanvasElement>("wave-canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const barW = w / peaks.length;
  ctx.fillStyle = isPlaceholder ? "#565863" : "#5aa2ff";
  peaks.forEach((p, i) => {
    const barH = Math.max(2, p * (h - 8));
    ctx.fillRect(i * barW + 1, (h - barH) / 2, Math.max(1, barW - 2), barH);
  });
  el("wave-status").textContent =
    label + (isPlaceholder ? "（占位波形，未成功解码音频）" : "");
}

function drawPlaceholderWaveform(label: string): void {
  // 确定性占位条：解码失败或未加载时显示，不阻塞界面。
  const peaks = Array.from(
    { length: 160 },
    (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 0.35)) + 0.15 * Math.abs(Math.sin(i * 0.11)),
  );
  drawWaveform(peaks, label, true);
}

async function decodeAndDraw(buf: ArrayBuffer, label: string): Promise<void> {
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const audio = await audioCtx.decodeAudioData(buf);
    const channel = audio.getChannelData(0);
    const buckets = 160;
    const peaks: number[] = [];
    const step = Math.max(1, Math.floor(channel.length / buckets));
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const start = i * step;
      for (let j = 0; j < step; j += 8) {
        const v = Math.abs(channel[start + j] ?? 0);
        if (v > max) max = v;
      }
      peaks.push(Math.min(1, max));
    }
    drawWaveform(peaks, `${label} · ${formatSecsNum(audio.duration)} 秒 · ${audio.sampleRate} Hz`, false);
  } catch {
    drawPlaceholderWaveform(`${label}：无法解码该音频`);
  } finally {
    if (audioCtx) void audioCtx.close();
  }
}

async function runWaveformFromBgm(): Promise<void> {
  const bgm = timeline?.bgm;
  if (!bgm) {
    el("wave-status").textContent = "当前时间线没有 BGM，请自选一个音频文件。";
    return;
  }
  const src = bgm.src;
  if (!hasTauriInternals()) {
    // 浏览器预览模式：音乐库曲目由 Vite 开发 / 预览服务器在
    // /music/<file> 下提供（见 vite.config.ts），可直接取来解码；
    // 其他本地路径浏览器读不到，只能自选音频文件。
    const file = fileNameOf(src);
    if (BUNDLED_TRACKS.some((t) => t.file === file)) {
      try {
        const res = await fetch(`/music/${file}`);
        if (!res.ok) throw new Error(`读取失败：${res.status}`);
        await decodeAndDraw(await res.arrayBuffer(), `BGM：${file}`);
      } catch {
        drawPlaceholderWaveform(`BGM：${file} 无法读取或解码`);
      }
      return;
    }
    el("wave-status").textContent = "浏览器预览模式读不到本地 BGM 路径，请自选音频文件。";
    return;
  }
  try {
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    const url = convertFileSrc(src);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`读取失败：${res.status}`);
    await decodeAndDraw(await res.arrayBuffer(), `BGM：${fileNameOf(src)}`);
  } catch {
    drawPlaceholderWaveform(`BGM：${fileNameOf(src)} 无法读取或解码`);
  }
  updateTauriBadge();
}

// ---------- 工程时间与预览 ----------

async function resolveAssetSrc(src: string): Promise<string> {
  if (!hasTauriInternals() || /^\/sample\/0[1-4]\.webp$/.test(src)) return browserAsset(src);
  if (!src || /^(?:[a-z]+:\/\/|\/\/)/i.test(src)) return "";
  if (needsProxy(src)) return posterUrl(src);
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  return convertFileSrc(src);
}

function selectedIndex(): number {
  if (!timeline?.clips.length) return -1;
  return selectedClipId ? clipIndexById(timeline, selectedClipId) ?? 0 : 0;
}

function updateMonitor(): void {
  el("project-heading").textContent = timeline?.title || "未命名工程";
  el("monitor-format").textContent = timeline ? `${timeline.aspect} · ${timeline.fps} fps` : "";
}

function syncSelection(index: number): void {
  const clip = timeline?.clips[index];
  selectionWindow = timeline && clip ? clipWindow(timeline, index) : undefined;
  selectedClipId = timeline && clip ? clipIdAt(timeline, index) : null;
  document.querySelectorAll<HTMLElement>("[data-track-clip]").forEach(node => {
    node.setAttribute("aria-pressed", String(Number(node.dataset.trackClip) === index));
  });
  for (const id of ["quick-split", "quick-copy", "quick-delete"]) {
    el<HTMLButtonElement>(id + "-btn").disabled = !clip;
  }
  el<HTMLButtonElement>("preview-prev-btn").disabled = index <= 0;
  el<HTMLButtonElement>("preview-next-btn").disabled = !timeline || index < 0 || index >= timeline.clips.length - 1;
  el<HTMLButtonElement>("preview-play-btn").disabled = previewPlaying || !clip;
  el<HTMLButtonElement>("preview-stop-btn").disabled = !previewPlaying;
  inspector?.refresh(index);
  refreshProjectMedia?.();
  updateMonitor();
}

function stopPreview(): void {
  previewPlaying = false;
  ++previewGeneration;
  monitor.pause();
  window.cancelAnimationFrame(previewTimer);
  el<HTMLButtonElement>("preview-play-btn").disabled = !timeline?.clips.length;
  el<HTMLButtonElement>("preview-stop-btn").disabled = true;
}

function updateClock(ms: number, follow = false, draw = true) {
  playheadMs = Math.max(0, Math.min(projectDurationMs, Math.round(ms)));
  view.setTime(playheadMs, follow);
  if (draw) monitor.draw(playheadMs, projectDurationMs, previewPlaying);
  el<HTMLButtonElement>("preview-frame-prev-btn").disabled = playheadMs <= 0;
  el<HTMLButtonElement>("preview-frame-next-btn").disabled = playheadMs >= projectDurationMs;
  const cut = el<HTMLButtonElement>("quick-split-btn");
  cut.disabled = !timeline || splitOffset(timeline, selectionWindow?.index ?? -1, selectionWindow, playheadMs) === null;
  cut.title = cut.disabled ? "请将播放头移到选中片段内，并避开转场" : "在播放头处分割 (S)";
}

function selectClip(index: number): void {
  const w = timeline && clipWindow(timeline, index);
  if (!timeline || !w) return;
  // 点选素材时跳过上一镜头仍完全遮住新画面的转场首帧。
  const previous = transitionAt(timeline, index - 1) && clipWindow(timeline, index - 1);
  const start = previous && timeline.clips[index - 1].track === timeline.clips[index].track
    ? Math.max(previous.endMs, w.startMs) : w.startMs;
  seek(start, index, true);
}

function mainWindowAt(ms: number) {
  // 转场处优先后一个镜头，预览按转场实际占用的工程时间切换。
  const position = Math.min(ms, projectDurationMs - 1);
  return mainWindows.find((w, i) => w.startMs <= position && position < w.endMs &&
    (mainWindows[i + 1]?.startMs ?? Infinity) > position);
}

function indexAtPlayhead(at: number) {
  if (!timeline) return;
  const track = timeline.clips[selectedIndex()]?.track;
  const selectedTrack = track && track !== mainTrackId(timeline)
    ? trackWindows(timeline, track).find(w => w.startMs <= at && w.endMs > at) : null;
  return selectedTrack?.index ?? mainWindowAt(at)?.index;
}

function seek(ms: number, index?: number, follow = false) {
  stopPreview();
  const at = Math.min(projectDurationMs, Math.max(0, Math.round(ms)));
  index ??= indexAtPlayhead(at);
  if (index !== undefined && index !== selectedIndex()) syncSelection(index);
  updateClock(at, follow, false);
  if (isProjectDirty()) recovery.changed();
  void showProjectTime();
}

function stepFrame(direction: -1 | 1) {
  if (timeline?.clips.length) seek(stepTime(playheadMs, timeline.fps || 30, direction), undefined, true);
}

function playPreview(): void {
  if (!timeline?.clips.length || previewPlaying) return;
  if (!projectDurationMs) {
    el("preview-status").textContent = "请先在主轨添加画面，预览时长由主轨决定。";
    return;
  }
  if (playheadMs >= projectDurationMs) playheadMs = 0;
  previewPlaying = true;
  el<HTMLButtonElement>("preview-play-btn").disabled = true;
  el<HTMLButtonElement>("preview-stop-btn").disabled = false;
  void showProjectTime();
}

async function showProjectTime(): Promise<void> {
  const generation = ++previewGeneration;
  const t = timeline;
  const at = playheadMs;
  const w = mainWindowAt(at);
  const clip = t && w && t.clips[w.index];
  const status = el("preview-status");
  const source = clip?.src ?? "";
  const proxy = needsProxy(source);
  const label = clip && w ? `第 ${w.index + 1}/${t.clips.length} 片段 · ${clip.caption?.trim() || fileNameOf(source)}`
    : t?.clips.length ? "主轨留白" : "";
  if (previewPlaying && w && selectedIndex() !== w.index) syncSelection(w.index);
  status.textContent = previewPlaying && proxy ? "正在生成本地预览…" : label;
  monitor.gap(clip ? "#000000" : t?.gapColor ?? "#000000");
  const fallback = source
    ? (hasTauriInternals() ? "无法读取画面，请检查本地素材和入点。" : "请重新导入同名素材以关联画面。")
    : t?.clips.length ? "" : "导入素材后即可预览";
  const until = await monitor.prepare(at, projectDurationMs, previewPlaying, fallback);
  if (generation !== previewGeneration || !previewPlaying) return;
  status.textContent = "正在预览 · " + label;
  const began = performance.now();
  const fps = Math.min(60, Math.max(1, t?.fps || 30));
  let lastFrame = -1;
  const advance = () => {
    if (generation !== previewGeneration || !previewPlaying) return;
    const time = Math.floor(at + performance.now() - began);
    if (time < until) {
      // 媒体由解码器连续播放，高刷屏按工程帧率更新合成、时间码和播放头。
      const frame = Math.floor(time * fps / 1000);
      if (frame !== lastFrame) {
        updateClock(time, true);
        lastFrame = frame;
      }
      previewTimer = window.requestAnimationFrame(advance);
    } else if (until < projectDurationMs) {
      playheadMs = until;
      void showProjectTime();
    } else {
      stopPreview();
      updateClock(projectDurationMs, true);
      status.textContent = "预览播放完毕";
    }
  };
  advance();
}


async function commitInspector(command: ClipInspectorCommand): Promise<boolean> {
  if (!timeline?.clips[command.index]) return false;
  const result = await applyTimelineCommand(command.op === "set_clip_title_style" ? { ...command, clear: true } : command);
  if (result.status === "applied") return true;
  if (result.status !== "fallback") {
    if (result.status === "rejected") showEditRejection(result.error);
    return false;
  }
  const next = snapshotTimeline()!;
  const clip = next.clips[command.index];
  switch (command.op) {
    case "set_clip_duration": clip.duration = command.duration; break;
    case "set_clip_caption": clip.caption = command.caption; break;
    case "set_clip_in_point": clip.in_point = command.in_point; break;
    case "set_clip_volume": clip.volume = command.volume ?? undefined; break;
    case "set_clip_muted": clip.muted = command.muted; break;
    case "set_clip_title_style": {
      const style = { ...clip.title_style };
      for (const key of ["position", "font_size", "outline", "color", "outline_color", "margin_v"] as const) {
        if (command.clear || command[key] === null) delete style[key];
        else Object.assign(style, { [key]: command[key] });
      }
      clip.title_style = Object.keys(style).length ? style : undefined;
      break;
    }
  }
  if (serializeTimeline(next) !== currentTimelineJson()) {
    pushUndo();
    applySnapshot(next);
  }
  return true;
}

function renderValidation(): void {
  const box = el("validate-result");
  const source = el("validate-source");
  if (!validation) {
    box.innerHTML = "";
    source.textContent = "";
    return;
  }
  source.textContent =
    tauriAvailable === false
      ? "浏览器预览模式：Tauri 命令不可用，以下为本地同规则校验结果"
      : "由 Tauri 命令 validate_timeline 校验";
  if (validation.ok) {
    box.innerHTML = `
      <div class="status-ok">✓ 校验通过 · 总时长 ${formatSecs(validation.total_duration_secs)}</div>
      <ul class="shots">${validation.shot_list.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`;
  } else {
    box.innerHTML = `
      <div class="status-bad">✗ 校验未通过</div>
      <ul class="errors">${validation.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;
  }
}

function renderPlan(): void {
  const box = el("plan-result");
  if (planError) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(planError)}</div>`;
    return;
  }
  if (!planArgv) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <p class="note">ffmpeg 参数预览（只读，不执行）：</p>
    <pre class="plan">${esc(planArgv.map(shellQuote).join(" "))}</pre>`;
  updateRenderButton();
}

/** 确认按钮只在“校验通过 + 已生成参数预览 + Tauri 可用”时启用。 */
function updateRenderButton(): void {
  const btn = el<HTMLButtonElement>("render-btn");
  const hint = el("render-hint");
  if (!timeline) {
    btn.disabled = true;
    hint.textContent = "";
    return;
  }
  if (tauriAvailable === false) {
    btn.disabled = true;
    hint.textContent = "浏览器预览模式：渲染需在 Tauri 应用内运行。";
    return;
  }
  if (renderRunning) {
    btn.disabled = true;
    hint.textContent = "渲染进行中…";
    return;
  }
  if (!validation?.ok || validationJson !== currentTimelineJson()) {
    btn.disabled = true;
    hint.textContent = "请先让当前工程校验通过。";
    return;
  }
  if (!planArgv || plannedTimelineJson !== currentTimelineJson() || plannedOutput !== outputName) {
    btn.disabled = true;
    hint.textContent = "请先为当前工程和输出路径生成 ffmpeg 参数预览。";
    return;
  }
  btn.disabled = false;
  hint.textContent = `将输出到 ${outputName}，点按钮即执行。`;
}

function renderRenderResult(): void {
  const box = el("render-result");
  if (renderError) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(renderError)}</div>`;
    return;
  }
  if (renderRunning) {
    box.innerHTML = `<div class="note">渲染进行中，请稍候…</div>`;
    return;
  }
  if (!renderResult) {
    box.innerHTML = "";
    return;
  }
  const r = renderResult;
  if (r.success) {
    box.innerHTML = `
      <div class="status-ok">✓ 渲染成功 · ffprobe 校验通过</div>
      <ul class="shots">
        <li>输出：${esc(r.output)}</li>
        <li>时长：${formatSecs(r.duration_secs)}</li>
        <li>分辨率：${r.width ?? "—"}×${r.height ?? "—"}</li>
        <li>音频轨：${r.has_audio ? "有" : "无"}</li>
        <li>ffmpeg 返回码：${r.ffmpeg_exit_code ?? "—"}</li>
      </ul>`;
  } else {
    box.innerHTML = `
      <div class="status-bad">✗ 渲染失败</div>
      <ul class="errors"><li>${esc(r.error ?? "未知错误")}</li></ul>`;
  }
}

/** 按扩展名判断本地路径的媒体类型，与后端
 *  `MediaKind::from_path` 用同一份扩展名表；对不上时
 *  返回 unknown，调用方不给“加到时间线”按钮。 */
function kindOfPath(path: string): "video" | "image" | "audio" | "unknown" {
  const lower = path.toLowerCase();
  if (/\.(mp4|mov|mkv|webm)$/.test(lower)) return "video";
  if (/\.(png|jpg|jpeg|webp|gif)$/.test(lower)) return "image";
  if (/\.(mp3|wav|aac|flac|ogg|m4a)$/.test(lower)) return "audio";
  return "unknown";
}

// 第一份音频和自动创建的音轨合成一个撤销步骤，后续音频顺序追加到同一轨。
async function addClipToTimeline(
  src: string,
  kind: "video" | "image" | "audio" | "unknown",
  probe: unknown,
): Promise<string> {
  if (!timeline) return "请先加载或新建一个时间线，再把素材加进来。";
  const audio = kind === "audio";
  const seconds = (probe as { duration_secs?: number } | null)?.duration_secs;
  if (audio && !(seconds && Number.isFinite(seconds) && seconds >= 0.001)) return "无法读取音频时长。";
  const duration = audio ? Math.round(seconds! * 1000) / 1000 : defaultClipDuration(kind, probe);
  if (duration === null) return "无法识别该文件类型，暂不能加到时间线。";
  const audioTrack = timeline.tracks.find(track => track.kind === "audio");
  const fresh = audio && !audioTrack ? suggestTrack(timeline, "audio") : null;
  const track = audio ? (audioTrack ?? fresh)!.id : mainTrackId(timeline);
  const command = { op: "add_clip", src, duration, track, caption: null };
  const outcome = await applyTimelineCommand(fresh
    ? { op: "batch", commands: [{ op: "add_track", kind: "audio" }, command] } : command);
  if (outcome.status === "applied" || outcome.status === "stale") {
    if (outcome.status === "stale") return "已加载新时间线，本次添加已取消。";
    return `已把 ${fileNameOf(src)} 加到时间线（第 ${timeline.clips.length} 个片段，${formatSecs(duration)}），可在片段表里改时长。`;
  }
  if (outcome.status === "rejected") {
    return `添加片段被拒绝：${outcome.error}`;
  }
  pushUndo();
  if (fresh) timeline.tracks.push({ ...fresh, kind: "audio", visible: true, muted: false });
  timeline.clips.push({ id: nextClipId(timeline), src, duration, track, caption: null });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
  return `已把 ${fileNameOf(src)} 加到时间线（第 ${timeline.clips.length} 个片段，${formatSecs(duration)}），可在片段表里改时长。`;
}

/** 从时间线移除第 index（0 起）个片段：先停预览（预览按
 *  序号推进，删片段会错位），再刷新片段表、总时长、轨道并
 *  触发重校验。序号非法时不做任何事。 */
async function removeClipFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const track = timeline.clips[index].track;
  const deleted = index === selectedIndex() ? clipWindow(timeline, index) : undefined;
  const outcome = await applyTimelineCommand({ op: "remove_clip", index });
  if (outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  if (outcome.status === "fallback") {
    pushUndo();
    followTransitionsOnRemove(timeline, index);
    timeline.clips.splice(index, 1);
    renderClips();
    renderMeta();
    renderTrack();
    scheduleValidation();
  }
  if (deleted) {
    // 留在剪口检查衔接，优先选同轨后继。若删的是末段，则选前一段。
    const remaining = trackWindows(timeline, track);
    const adjacent = remaining.find(w => w.index >= index) ?? remaining[remaining.length - 1];
    seek(deleted.startMs, adjacent?.index, true);
  }
}

/** 把第 index（0 起）个片段上移（dir=-1）或下移（dir=+1）：先停
 *  预览（预览按序号推进，换位会错位），再与相邻片段交换位置，
 *  刷新片段表、总时长、轨道并触发重校验。已到边界或序号非法时
 *  不做任何事（边界按钮在渲染时已置灰）。 */
async function moveClipInTimeline(index: number, dir: -1 | 1): Promise<void> {
  if (!timeline) return;
  const target = index + dir;
  if (!Number.isInteger(index) || !timeline.clips[index] || !timeline.clips[target]) return;
  const outcome = await applyTimelineCommand({
    op: "move_clip",
    index,
    to: target,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：转场按 id 对自动跟随，换
  // 位什么都不用重算——仍同轨相邻的对保持生效，不再相邻的休眠、
  // 换回来即恢复。
  [timeline.clips[index], timeline.clips[target]] = [timeline.clips[target], timeline.clips[index]];
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 复制第 index（0 起）个片段：先停预览（预览按序号推进，
 *  插片段会错位），再把该片段原样克隆一份插在它之后，刷新
 *  片段表、总时长、轨道并触发重校验。序号非法时不做任何事。
 *  caption 为字符串或 null，浅拷贝即可。 */
async function duplicateClipInTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const outcome = await applyTimelineCommand({ op: "duplicate_clip", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：副本不带转场，原片段的对
  // 在副本插进来后暂时休眠（删掉副本即恢复），什么都不用重算。
  // PUSH-100：副本是另一片段，取新 id（与后端 DuplicateClip
  // 同规则），不沿用原片段的 id。
  timeline.clips.splice(index + 1, 0, {
    ...timeline.clips[index],
    id: nextClipId(timeline),
    start: undefined,
  });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 工具栏以播放头为准，明细表保留旧工程的中点分割命令。 */
async function splitClipInTimeline(index: number, precise = false) {
  if (!timeline?.clips[index]) return;
  const offset = precise ? splitOffset(timeline, index, selectionWindow, playheadMs) : timeline.clips[index].duration / 2;
  if (offset === null) return;
  stopPreview();
  const command = precise ? { op: "split_clip_at", index, offset } : { op: "split_clip", index };
  const outcome = await applyTimelineCommand(command);
  if (outcome.status === "stale") return;
  if (outcome.status === "rejected") return showEditRejection(outcome.error);
  if (outcome.status === "fallback") {
    const next = snapshotTimeline()!;
    splitLocal(next, index, offset);
    if (precise) {
      const error = validateLocally(next, true).errors[0];
      if (error) return showEditRejection(error);
    }
    pushUndo();
    applySnapshot(next);
  }
  if (precise) {
    syncSelection(index + 1);
    updateClock(playheadMs);
  }
}


/** 批量设置片段时长：把全部片段的 duration 都改成批量输入框
 *  里的值。先停预览（预览按序号推进，改时长会错位），再刷新
 *  片段表、总时长、轨道并触发重校验。输入 ≤ 0 或非数字时不做
 *  任何事，只在批量条上给一句提示，不静默截断、不自动修正；
 *  新时长若不大于转场时长，本地校验会按后端同规则报错，由
 *  用户自己去改转场时长，这里不自动改转场。 */
async function setAllClipDurations(): Promise<void> {
  if (!timeline) return;
  const msg = el("batch-msg");
  const v = Number(el<HTMLInputElement>("batch-duration-input").value);
  if (!Number.isFinite(v) || v <= 0) {
    msg.textContent = "请输入大于 0 的时长（秒）。";
    return;
  }
  msg.textContent = "";
  const outcome = await applyTimelineCommand({
    op: "set_all_clip_durations",
    duration: v,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  stopPreview();
  for (const clip of timeline.clips) clip.duration = v;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 批量缩放片段时长：把全部片段的 duration 都乘以批量缩放
 *  输入框里的倍数，毫秒取整（避免浮点尾巴），同时把
 *  全部字幕的 start / end 按同一倍数缩放（纯函数 scaleSubtitles，
 *  见 timeline.ts；演示 2 的教训：只缩片段不缩字幕，字幕会超出
 *  缩短后的总时长、校验失败）。先停预览（预览按序号推进，改
 *  时长会错位），再刷新片段表、字幕表、总时长、轨道并触发重校
 *  验。倍数 ≤ 0 或非数字时不做任何事，只在批量条上给一句提示，
 *  不静默截断、不自动修正；若有片段按该倍数缩放后会变成 0 秒，
 *  或缩放后任一条字幕超出新总时长，整批拒绝并提示（片段与字
 *  幕一个都不改；注意转场重叠不缩放，所以总时长不按倍数变，
 *  字幕按倍数缩放后仍可能越界——例如示例时间线 3/3/3/3 秒、
 *  字幕 9–10.5 秒 ×0.5 后总时长只有 4.5 秒、字幕末尾 5.3 秒
 *  会越界，这时请先改字幕或转场）；新时长若不大于转场时长，
 *  本地校验会按后端同规则报错，由用户自己去改转场时长，这
 *  里不自动改转场。 */
async function scaleAllClipDurations(): Promise<void> {
  if (!timeline) return;
  const msg = el("batch-msg");
  const factor = Number(el<HTMLInputElement>("batch-scale-input").value);
  if (!Number.isFinite(factor) || factor <= 0) {
    msg.textContent = "请输入大于 0 的缩放倍数。";
    return;
  }
  const scaled = timeline.clips.map(
    (clip) => Math.round(clip.duration * factor * 1000) / 1000,
  );
  if (scaled.some((d) => d <= 0)) {
    msg.textContent = "缩放后有片段时长会变成 0 秒，请用更大的倍数。";
    return;
  }
  // 先算新总时长（转场重叠不缩放），再校验字幕缩放是否越界：
  // 任一条件不满足都整批拒绝，片段与字幕一个都不改。
  const nextTotal = totalDuration({
    ...timeline,
    clips: timeline.clips.map((clip, i) => ({ ...clip, duration: scaled[i] })),
  });
  const subRes = scaleSubtitles(timeline.subtitles, nextTotal, factor);
  if (!subRes.ok || !subRes.scaled) {
    msg.textContent = subRes.error ?? "缩放失败。";
    return;
  }
  msg.textContent = "";
  const outcome = await applyTimelineCommand({ op: "scale_clips", factor });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  stopPreview();
  timeline.clips.forEach((clip, i) => {
    clip.duration = scaled[i];
  });
  timeline.subtitles = subRes.scaled;
  renderClips();
  renderSubtitles();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 字幕批量平移：把全部字幕的 start / end 一起加减输入框里的秒数
 *  （前移传 -1、后移传 +1，毫秒取整）。字幕只影响字幕
 *  列表与校验，不影响预览的片段推进，所以不用先停预览。输入
 *  ≤ 0 或非数字、无字幕、平移后任一条字幕超出 [0, 总时长] 时
 *  整批拒绝，只在字幕批量条上给一句提示，不静默截断、不自动
 *  修正（纯函数 shiftSubtitles 已先算好并校验，见 timeline.ts）。 */
async function shiftAllSubtitles(dir: 1 | -1): Promise<void> {
  if (!timeline) return;
  const msg = el("subtitle-shift-msg");
  const secs = Number(el<HTMLInputElement>("subtitle-shift-input").value);
  if (!Number.isFinite(secs) || secs <= 0) {
    msg.textContent = "请输入大于 0 的平移秒数。";
    return;
  }
  const res = shiftSubtitles(timeline.subtitles, totalDuration(timeline), dir * secs);
  if (!res.ok || !res.shifted) {
    msg.textContent = res.error ?? "平移失败。";
    return;
  }
  msg.textContent = `已把 ${timeline.subtitles.length} 条字幕整体${dir < 0 ? "前移" : "后移"} ${secs} 秒。`;
  const outcome = await applyTimelineCommand({
    op: "shift_subtitles",
    seconds: dir * secs,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  timeline.subtitles = res.shifted;
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 片段时长微调：把第 index（0 起）个片段的 duration 加减
 *  delta 秒（调用方只传 ±0.5）。先停预览（预览按序号推进，
 *  改时长会错位），再刷新片段表、总时长、轨道并触发重校验。
 *  结果毫秒取整（避免浮点尾巴）；结果 ≤ 0 时不做
 *  任何事（渲染时「−0.5s」在时长 ≤ 0.5 秒时已置灰，正常点按
 *  到不了这里），结果 > 60 秒时截到 60 秒（与轨道拖拽上限
 *  一致；渲染时「+0.5s」在时长 ≥ 60 秒时已置灰）。序号非法
 *  时不做任何事。新时长若不大于转场时长，本地校验会按后端
 *  同规则报错，由用户自己改转场。 */
async function nudgeClipDuration(index: number, delta: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const next = Math.round((timeline.clips[index].duration + delta) * 1000) / 1000;
  if (next <= 0) return;
  const outcome = await applyTimelineCommand({
    op: "set_clip_duration",
    index,
    duration: Math.min(60, next),
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  timeline.clips[index].duration = Math.min(60, next);
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 转场类型选择：下拉框改类型是离散操作，发 set_transition_type
 *  命令（可撤销）；只改类型不改时长，总时长不变，刷新轨道标记、
 *  摘要并触发重校验。本次改动由本函数自己负责撤销：先把行内输入
 *  的待提交快照清掉，避免 document 的 change 监听又按差量发一遍。
 *  `index` 是转场行的数组位置（data-transition-type 传它），发给
 *  后端的 index 是该对在当前时间线里的边界
 *  （PUSH-101：`transitionBoundary` 现算）；没有边界的休眠对
 *  （PUSH-102）改走 set_transition_type_by_ids，按 left / right
 *  id 寻址，本地降级走 `setTransitionTypeByIds` 探针。 */
async function setTransitionType(index: number, type: string): Promise<void> {
  if (!timeline) return;
  const tr = timeline.transitions[index];
  if (!Number.isInteger(index) || !tr) return;
  if (!isValidTransitionType(type)) return;
  if (tr.type === type) return;
  pendingEditSnapshot = null;
  const boundary = transitionBoundary(timeline, tr);
  if (boundary === undefined) {
    const outcome = await applyTimelineCommand({
      op: "set_transition_type_by_ids",
      left: tr.left,
      right: tr.right,
      type,
    });
    if (outcome.status === "applied" || outcome.status === "stale") return;
    if (outcome.status === "rejected") {
      showEditRejection(outcome.error);
      renderTransitions();
      return;
    }
    const probe = snapshotTimeline();
    if (!probe) return;
    const err = setTransitionTypeByIds(probe, tr.left, tr.right, type);
    if (err) {
      showEditRejection(err);
      return;
    }
    pushUndo();
    setTransitionTypeByIds(timeline, tr.left, tr.right, type);
    renderTrack();
    renderExtraSummary();
    scheduleValidation();
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "set_transition_type",
    index: boundary,
    type,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTransitions();
    return;
  }
  pushUndo();
  tr.type = type;
  renderTrack();
  renderExtraSummary();
  scheduleValidation();
}

/** 在边界 `index` 上添加转场（PUSH-98 建、PUSH-99 改）：发
 *  add_transition 命令（可撤销）。时长与类型读该边界行上的
 *  新建输入框 / 下拉框（PUSH-99：用户没改时就是默认值——时长
 *  min（0.5 秒，较短一片的一半）、类型交叉淡化）；非法时长
 *  （如不短于较短片段）后端 validate / 本地镜像会拒绝，原因
 *  经 `showEditRejection` 显示、不改时间线。Tauri 不可用时走
 *  本地降级：先在快照副本上探一次（`addTransition` 只在合法
 *  时改），探通了再压栈、真改，避免失败的操作也进撤销栈。 */
async function addTransitionToTimeline(index: number): Promise<void> {
  if (!timeline) return;
  const left = timeline.clips[index];
  const right = timeline.clips[index + 1];
  if (!Number.isInteger(index) || !left || !right) return;
  const durationInput = document.querySelector(
    `input[data-add-transition-duration="${index}"]`,
  ) as HTMLInputElement | null;
  const typeSelect = document.querySelector(
    `select[data-add-transition-type="${index}"]`,
  ) as HTMLSelectElement | null;
  const duration = durationInput
    ? Number(durationInput.value)
    : Math.min(0.5, Math.min(left.duration, right.duration) / 2);
  const type =
    typeSelect && isValidTransitionType(typeSelect.value)
      ? typeSelect.value
      : "cross-fade";
  if (!Number.isFinite(duration)) {
    showEditRejection("转场时长必须是数字。");
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "add_transition",
    index,
    duration,
    type,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = addTransition(probe, index, duration, type);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  addTransition(timeline, index, duration, type);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除边界 `index` 上的转场（PUSH-98）：发 remove_transition
 *  命令（可撤销）。Tauri 不可用时走本地降级，与添加同一模式：
 *  先在快照副本上探一次，探通了再压栈、真改。 */
async function removeTransitionFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !transitionAt(timeline, index)) return;
  const outcome = await applyTimelineCommand({ op: "remove_transition", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = removeTransition(probe, index);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  removeTransition(timeline, index);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除片段 id 对（`left` → `right`）的转场（PUSH-102）：发
 *  remove_transition_by_ids 命令（可撤销）。没有边界的休眠对
 *  只能走这条路；有边界的对仍走 `removeTransitionFromTimeline`。
 *  Tauri 不可用时走本地降级：先在快照副本上用
 *  `removeTransitionByIds` 探一次，探通了再压栈、真改。 */
async function removeTransitionByIdsFromTimeline(left: string, right: string): Promise<void> {
  if (!timeline) return;
  if (!transitionBetween(timeline, left, right)) return;
  const outcome = await applyTimelineCommand({
    op: "remove_transition_by_ids",
    left,
    right,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = removeTransitionByIds(probe, left, right);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  removeTransitionByIds(timeline, left, right);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除一条字幕：发 remove_subtitle 命令；回落本地时沿用旧的
 *  快照压栈模式。 */
async function removeSubtitleFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.subtitles[index]) return;
  const outcome = await applyTimelineCommand({ op: "remove_subtitle", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.subtitles.splice(index, 1);
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 新增一条字幕：从 0 秒起、长 1 秒（不超过总时长），空文本，
 *  发 add_subtitle 命令；回落本地时沿用旧的快照压栈模式。 */
async function addSubtitleToTimeline(): Promise<void> {
  if (!timeline) return;
  const total = totalDuration(timeline);
  const outcome = await applyTimelineCommand({
    op: "add_subtitle",
    start: 0,
    end: Math.min(1, total),
    text: "",
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.subtitles.push({ start: 0, end: Math.min(1, total), text: "" });
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 移除 BGM：发 clear_bgm 命令；回落本地时沿用旧的快照压栈模式。 */
async function removeBgm(): Promise<void> {
  if (!timeline || !timeline.bgm) return;
  const outcome = await applyTimelineCommand({ op: "clear_bgm" });
  if (outcome.status === "applied" || outcome.status === "stale") {
    bgmMsg = null;
    renderMeta();
    renderBgmPicker();
    scheduleValidation();
    return;
  }
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.bgm = null;
  bgmMsg = null;
  renderMeta();
  renderBgmPicker();
  scheduleValidation();
}

function renderMedia(): void {
  el("media-roots").textContent =
    mediaRoots.length === 0
      ? "尚未添加文件夹。"
      : `已索引文件夹（${mediaRoots.length} 个）：${mediaRoots.join("； ")}` +
        (mediaIndexNote ? ` · ${mediaIndexNote}` : "");
  const box = el("media-result");
  if (mediaMsg) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(mediaMsg)}</div>`;
    return;
  }
  if (mediaItems === null) {
    box.innerHTML = "";
    return;
  }
  if (mediaItems.length === 0) {
    box.innerHTML = `<p class="empty">没有匹配的素材（索引为空或无匹配项）。</p>`;
    return;
  }
  const note = mediaNote ? `<p class="note">${esc(mediaNote)}</p>` : "";
  box.innerHTML =
    note +
    `<ul class="shots">${mediaItems
      .map(
        (m, i) =>
          `<li>[${esc(m.kind)}] ${esc(fileNameOf(m.path))} <span class="hint">${esc(m.path)}</span>` +
          (m.kind === "video" || m.kind === "image" || m.kind === "audio"
            ? ` <button type="button" data-add-clip="${i}">加到时间线</button>`
            : ` <span class="hint">未识别素材类型</span>`) +
          `</li>`,
      )
      .join("")}</ul>`;
}

async function runAddRoot(): Promise<void> {
  const path = el<HTMLInputElement>("media-root-input").value.trim();
  if (!path) {
    mediaMsg = "请先输入一个本地文件夹路径。";
    mediaItems = null;
    renderMedia();
    return;
  }
  const result = await callTauriChecked<IndexReport>("add_media_root", { path });
  const report = result.ok ? result.value : null;
  updateTauriBadge();
  if (report === null) {
    mediaMsg = result.ok ? "未能读取素材目录" : result.error;
    mediaItems = null;
  } else {
    mediaMsg = null;
    if (!mediaRoots.includes(path)) mediaRoots.push(path);
    mediaItems = null;
    mediaIndexNote =
      `本次新增 ${report.indexed} 个，索引共 ${report.total_items} 个` +
      (report.skipped_roots.length > 0
        ? ` · 跳过不存在的目录：${report.skipped_roots.join("； ")}`
        : "");
  }
  renderMedia();
}

async function runMediaSearch(): Promise<void> {
  const query = el<HTMLInputElement>("media-search-input").value;
  const kind = el<HTMLSelectElement>("media-kind-select").value || null;
  const items = await callTauri<MediaItem[]>("search_media", { query, kind });
  updateTauriBadge();
  mediaNote = null;
  if (items === null) {
    mediaMsg = "当前为浏览器预览模式，媒体搜索需在 Tauri 应用内运行。";
    mediaItems = null;
  } else {
    mediaMsg = null;
    mediaItems = items;
  }
  renderMedia();
}

function renderPickResult(): void {
  const box = el("pick-result");
  if (pickMsg) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(pickMsg)}</div>`;
    return;
  }
  if (pickedMedia === null) {
    box.innerHTML = "";
    return;
  }
  if (pickedMedia.length === 0) {
    box.innerHTML = `<p class="empty">未选择任何文件。</p>`;
    return;
  }
  const note = pickCopyNote ? `<p class="note">${esc(pickCopyNote)}</p>` : "";
  box.innerHTML =
    note +
    `<ul class="shots">${pickedMedia
      .map((m, i) => {
        if (!m.is_path) {
          return `<li>${esc(m.display)}（链接，复制到本地失败，暂无法用于渲染）</li>`;
        }
        const kind = kindOfPath(m.display);
        const action =
          kind !== "unknown"
            ? ` <button type="button" data-add-pick="${i}">加到时间线</button>`
            : ` <span class="hint">未识别类型，暂不能一键加到时间线</span>`;
        return `<li>${esc(m.display)}${action}</li>`;
      })
      .join("")}</ul>`;
}

/** 手机相册选择：只在移动端 Tauri 应用内打开系统选择器。
 *  桌面端后端直接返回中文错误原文，浏览器预览下提示不可用，
 *  两种情况都不静默失败。选完后把不是路径的条目（Android 的
 *  content:// 链接等）逐个调 copy_mobile_media_to_local 复制
 *  到应用私有目录，成功后就地换成本地路径，并调 add_media_file
 *  把复制好的文件加入媒体索引（可在媒体搜索中找到；无扩展名
 *  的 .bin 复制件无法识别类型时不入索引，但仍可用于渲染），
 *  失败的保留原样并在上方汇总提示。 */
async function runPickMobileMedia(): Promise<void> {
  const res = await callTauriChecked<PickedMedia[]>("pick_mobile_media", {});
  updateTauriBadge();
  if (!res.ok) {
    pickMsg =
      res.error === "Tauri 不可用"
        ? "当前为浏览器预览模式，手机相册选择需在 Tauri 移动端应用内运行。"
        : res.error;
    pickedMedia = null;
    pickCopyNote = null;
  } else {
    pickMsg = null;
    pickedMedia = res.value;
    pickCopyNote = null;
    let copied = 0;
    let failed = 0;
    let indexed = 0;
    let unindexed = 0;
    for (const m of pickedMedia) {
      if (m.is_path) continue;
      const copy = await callTauriChecked<LocalCopy>("copy_mobile_media_to_local", {
        uri: m.display,
      });
      if (copy.ok) {
        m.display = copy.value.local_path;
        m.is_path = true;
        copied += 1;
        const added = await callTauriChecked<MediaItem>("add_media_file", {
          path: copy.value.local_path,
        });
        if (added.ok) indexed += 1;
        else unindexed += 1;
      } else {
        failed += 1;
      }
    }
    if (copied > 0 || failed > 0) {
      const indexNote =
        indexed > 0
          ? `其中 ${indexed} 个已加入媒体索引，可在媒体搜索中找到。`
          : "";
      const unindexedNote =
        unindexed > 0
          ? `（${unindexed} 个因无法识别文件类型未加入索引，但文件已在本地，可直接用于渲染。）`
          : "";
      pickCopyNote =
        failed === 0
          ? `已把 ${copied} 个手机链接复制到本地，可用于渲染。${indexNote}${unindexedNote}`
          : `已复制 ${copied} 个，${failed} 个复制失败（仍显示为链接，无法用于渲染）。${indexNote}${unindexedNote}`;
    }
  }
  renderPickResult();
}

function renderUpdate(): void {
  el("current-version").textContent =
    currentVersion === null
      ? "当前版本：检测中…"
      : currentVersion === ""
        ? "当前版本：浏览器预览（Tauri 不可用）"
        : `当前版本：v${currentVersion}`;
  const checkBtn = el<HTMLButtonElement>("check-update-btn");
  const installBtn = el<HTMLButtonElement>("install-update-btn");
  checkBtn.disabled = updateChecking || updateInstalling;
  installBtn.disabled = updateAvailable === null || updateChecking || updateInstalling;
  const box = el("update-result");
  const parts: string[] = [];
  if (updateMsg) parts.push(`<div class="note">${esc(updateMsg)}</div>`);
  if (updateAvailable) {
    parts.push(
      `<div class="status-ok">✓ 发现新版本 v${esc(updateAvailable.version)}（当前 v${esc(currentVersion ?? "?")}）</div>` +
        (updateAvailable.body
          ? `<p class="note">更新说明：</p><pre class="plan">${esc(updateAvailable.body)}</pre>`
          : `<p class="note">该版本没有附带更新说明。</p>`) +
        (updateInstalling
          ? `<p class="note">正在下载安装…` +
            (updateTotalBytes !== null
              ? `已下载 ${updateDownloaded} / ${updateTotalBytes} 字节`
              : updateDownloaded > 0
                ? `已下载 ${updateDownloaded} 字节`
                : "") +
            `</p>`
          : ""),
    );
  }
  box.innerHTML = parts.join("");
}

/** 读当前版本号：Tauri 应用内调 app 插件的 getVersion，
 *  浏览器预览下返回空串，界面显示“浏览器预览”。 */
async function detectCurrentVersion(): Promise<void> {
  if (!hasTauriInternals()) {
    currentVersion = "";
    renderUpdate();
    return;
  }
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    currentVersion = await getVersion();
  } catch {
    currentVersion = "";
  }
  renderUpdate();
}

/** 检查更新：只在 Tauri 应用内调 updater 插件的 check()，
 *  查 tauri.conf.json 里配的 latest.json。浏览器预览下不联网，
 *  只显示提示。check() 返回的 Update 对象持有 Rust 端资源，
 *  不安装时要 close()，这里用完即关，只保留版本号与说明。 */
async function runCheckUpdate(): Promise<void> {
  if (updateChecking || updateInstalling) return;
  if (!hasTauriInternals()) {
    updateMsg = "当前为浏览器预览模式，检查更新需在 Tauri 应用内运行。";
    updateAvailable = null;
    renderUpdate();
    return;
  }
  updateChecking = true;
  updateMsg = "正在检查更新…";
  updateAvailable = null;
  renderUpdate();
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      updateMsg = `当前已是最新版本（v${currentVersion ?? "?"}）。`;
      updateAvailable = null;
    } else {
      updateAvailable = { version: update.version, body: update.body ?? null };
      updateMsg = null;
      // 只保留版本号与说明，资源立即释放；真正安装时重新 check。
      await update.close().catch(() => {});
    }
  } catch (err) {
    updateMsg = `检查更新失败：${err instanceof Error ? err.message : String(err)}`;
    updateAvailable = null;
  } finally {
    updateChecking = false;
    updateTauriBadge();
    renderUpdate();
  }
}

/** 下载并安装：只有检查出新版本后按钮才可用，点一次即执行，
 *  与渲染执行一样是“先检查、再确认”的两步流程。装完需重启应用。
 *  为避免 check() 返回的资源在两次调用之间失效，这里重新 check
 *  一次再下载安装。 */
async function runInstallUpdate(): Promise<void> {
  if (updateAvailable === null || updateChecking || updateInstalling) return;
  if (!hasTauriInternals()) {
    updateMsg = "当前为浏览器预览模式，下载安装需在 Tauri 应用内运行。";
    renderUpdate();
    return;
  }
  const targetVersion = updateAvailable.version;
  updateInstalling = true;
  updateDownloaded = 0;
  updateTotalBytes = null;
  updateMsg = `正在下载 v${targetVersion}…`;
  renderUpdate();
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      updateMsg = "没有可安装的更新（可能已是最新版本），请重新检查更新。";
      updateAvailable = null;
    } else {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          updateTotalBytes = event.data.contentLength ?? null;
        } else if (event.event === "Progress") {
          updateDownloaded += event.data.chunkLength;
        }
        renderUpdate();
      });
      updateMsg = `v${update.version} 已下载并安装，重启应用后生效。`;
      updateAvailable = null;
      await update.close().catch(() => {});
    }
  } catch (err) {
    updateMsg = `下载安装失败：${err instanceof Error ? err.message : String(err)}`;
  } finally {
    updateInstalling = false;
    updateTauriBadge();
    renderUpdate();
  }
}

function updateTauriBadge(): void {
  const badge = el("tauri-badge");
  badge.textContent = hasTauriInternals() ? "桌面版" : "浏览器预览";
  badge.classList.toggle("off", !hasTauriInternals());
}

function setTimeline(t: Timeline, msg: string, path: string | null = null, restored?: Restored): void {
  markUserAction();
  el("edit-alert").hidden = true;
  timeline = t;
  selectedClipId = restored?.selected ?? null;
  playheadMs = restored?.playhead ?? 0;
  projectPath = path;
  savedProjectJson = restored ? null : serializeTimeline(t);
  if (!restored) recovery.changed(true);
  updateSaveStatus();
  validation = null;
  invalidateExportState();
  el("project-card").hidden = false;
  el("inspector-card").parentElement!.hidden = false;
  for (const id of ["save-btn", "save-as-btn", "export-btn"]) el<HTMLButtonElement>(id).disabled = false;
  for (const node of document.querySelectorAll(".panel-left, .panel-right, .stage, .track-scroll")) node.scrollTop = node.scrollLeft = 0;
  el("stage-empty").hidden = true;
  el("preview-card").classList.remove("expanded");
  el("fullscreen-btn").setAttribute("aria-pressed", "false");
  outputName = "agent-cut-output.mp4";
  el<HTMLInputElement>("output-input").value = outputName;
  el("editor-card").hidden = false;
  document.querySelector<HTMLButtonElement>('[data-panel-target="assets"]')!.click();
  document.querySelector<HTMLButtonElement>('[data-panel-target="properties"]')!.click();
  el("track-card").hidden = false;
  el("bgm-card").hidden = false;
  el("wave-card").hidden = false;
  el("preview-card").hidden = false;
  el("validate-card").hidden = false;
  el("plan-card").hidden = !hasTauriInternals();
  el("render-card").hidden = !hasTauriInternals();
  el<HTMLButtonElement>("download-btn").disabled = false;
  el<HTMLButtonElement>("clear-btn").disabled = false;
  el("load-msg").textContent = msg;
  // 新时间线与旧时间线无关：撤销 / 重做栈清空，后端历史重建
  // （代际 +1 让进行中的旧操作结果作废）。
  timelineGeneration += 1;
  view.resetWaves();
  coreHistoryReady = false;
  coreCanUndo = false;
  coreCanRedo = false;
  undoStack.length = 0;
  redoStack.length = 0;
  pendingEditSnapshot = null;
  dragState = moveDragState = null;
  void syncCoreHistory();
  renderMeta();
  renderClips();
  renderTrack();
  renderBgmPicker();
  drawPlaceholderWaveform("未加载音频");
  renderSubtitles();
  renderValidation();
  renderPlan();
  renderRenderResult();
  updateRenderButton();
  updateUndoButtons();
  void runValidation();
}

// ---------- 校验 / 规划 ----------

async function runValidation(): Promise<void> {
  if (!timeline) return;
  const json = serializeTimeline(timeline);
  const generation = timelineGeneration;
  const request = ++validationGeneration;
  if (!hasTauriInternals()) {
    tauriAvailable = false;
    validation = validateLocally(timeline);
  } else {
    const result = await callTauriChecked<ValidationResult>("validate_timeline", { json });
    if (generation !== timelineGeneration || request !== validationGeneration || json !== currentTimelineJson()) return;
    tauriAvailable = true;
    validation = result.ok
      ? result.value
      : { ok: false, errors: [result.error], total_duration_secs: null, shot_list: [] };
  }
  if (generation !== timelineGeneration || request !== validationGeneration || json !== currentTimelineJson()) return;
  validationJson = json;
  updateTauriBadge();
  renderValidation();
  updateRenderButton();
}

/** 确认渲染：只有校验和参数预览均对应当前工程快照时才执行。 */
async function runRender(): Promise<void> {
  if (!timeline || renderRunning) return;
  const json = serializeTimeline(timeline);
  const output = outputName;
  if (validationJson !== json || !validation?.ok || plannedTimelineJson !== json || plannedOutput !== output) return;
  renderRunning = true;
  renderResult = null;
  renderError = null;
  renderRenderResult();
  updateRenderButton();
  const generation = timelineGeneration;
  const result = await callTauriChecked<RenderResult>("render_timeline", {
    json,
    output,
    confirm: true,
  });
  renderRunning = false;
  updateTauriBadge();
  if (generation !== timelineGeneration || json !== currentTimelineJson() || output !== outputName) {
    renderRenderResult();
    updateRenderButton();
    return;
  }
  if (result.ok) renderResult = result.value;
  else renderError = result.error === "Tauri 不可用"
    ? "当前为浏览器预览模式，渲染需在 Tauri 应用内运行。编辑与本地校验不受影响。"
    : result.error;
  renderRenderResult();
  updateRenderButton();
}

function scheduleValidation(): void {
  window.clearTimeout(validateTimer);
  validation = null;
  invalidateExportState();
  updateSaveStatus();
  recovery.changed(!isProjectDirty());
  updateMonitor();
  if (timeline) view.renderCues(timeline);
  monitor.invalidateCaptions();
  if (!mainWindowAt(playheadMs)) monitor.gap(timeline?.gapColor ?? "#000000");
  if (!previewPlaying) monitor.draw(playheadMs, projectDurationMs, false);
  else if (monitor.musicChanged()) void showProjectTime();
  renderValidation();
  const generation = timelineGeneration;
  validateTimer = window.setTimeout(() => {
    if (generation === timelineGeneration) void runValidation();
  }, 400);
}

async function runPlanPreview(): Promise<void> {
  if (!timeline) return;
  planArgv = null;
  planError = null;
  plannedTimelineJson = null;
  plannedOutput = null;
  renderPlan();
  const json = serializeTimeline(timeline);
  const output = outputName;
  if (validationJson !== json) void runValidation();
  const generation = timelineGeneration;
  const request = ++planGeneration;
  updateRenderButton();
  const result = await callTauriChecked<string[]>("plan_render", { json, output });
  updateTauriBadge();
  if (generation !== timelineGeneration || request !== planGeneration || json !== currentTimelineJson() || output !== outputName) return;
  if (result.ok) {
    planArgv = result.value;
    plannedTimelineJson = json;
    plannedOutput = output;
  } else {
    planError = result.error === "Tauri 不可用"
      ? "当前为浏览器预览模式，plan_render 需要在 Tauri 应用内运行。编辑与本地校验不受影响。"
      : result.error;
  }
  renderPlan();
  updateRenderButton();
}

// ---------- 事件 ----------

function confirmReplace(): boolean {
  return !isProjectDirty() || window.confirm("工程有未保存的修改，确定放弃这些修改吗？");
}

async function loadSample(): Promise<void> {
  const request = ++userActionGeneration;
  const snapshot = currentTimelineJson();
  const copy = parseTimeline(structuredClone(SAMPLE_TIMELINE));
  if (hasTauriInternals()) {
    const paths = await callTauriChecked<string[]>("sample_media", {});
    if (request !== userActionGeneration || snapshot !== currentTimelineJson()) return;
    if (paths.ok) copy.clips.forEach((clip, i) => { clip.src = paths.value[i] ?? clip.src; });
  }
  if (confirmReplace()) setTimeline(copy, "");
}

async function openProject(): Promise<void> {
  if (!hasTauriInternals()) {
    el<HTMLInputElement>("file-input").click();
    return;
  }
  if (saveInFlight) await saveInFlight;
  if (!confirmReplace()) return;
  const request = ++userActionGeneration;
  const before = currentTimelineJson();
  const result = await callTauriChecked<{ json: string; path: string } | null>("open_project", {});
  if (request !== userActionGeneration) return;
  if (!result.ok) {
    updateSaveStatus(result.error);
    return;
  }
  if (!result.value || (before !== currentTimelineJson() && !confirmReplace())) return;
  try {
    const { json, path } = result.value;
    setTimeline(parseTimeline(JSON.parse(json)), "", path);
    const generation = timelineGeneration;
    acceptingPath = callTauriChecked<void>("accept_project", { path }).then(accepted => {
      if (!accepted.ok && timelineGeneration === generation) {
        projectPath = null;
        updateSaveStatus("工程已打开，下次保存时请重新选择位置。");
      }
    });
  } catch (error) {
    updateSaveStatus(`无法打开工程，${String(error)}`);
  }
}

function downloadProject(json: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = (timeline?.title.trim() || "timeline") + ".json";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  updateSaveStatus("已请求下载，请检查文件");
}

async function writeProject(saveAs: boolean): Promise<void> {
  const generation = timelineGeneration;
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
  await commitPendingEdit();
  await historyQueue;
  await acceptingPath;
  if (!timeline || generation !== timelineGeneration) return;
  const json = serializeTimeline(timeline);
  if (!hasTauriInternals()) return downloadProject(json);
  updateSaveStatus("正在保存…");
  const result = await callTauriChecked<string | null>("save_project", { json, path: saveAs ? null : projectPath });
  if (generation !== timelineGeneration) return;
  if (!result.ok) {
    updateSaveStatus(`保存失败，${result.error}`);
    return;
  }
  if (result.value) {
    projectPath = result.value;
    savedProjectJson = json;
    recovery.changed(true);
  }
  updateSaveStatus();
}

function saveProject(saveAs = false): void {
  if (!timeline || saveInFlight) return;
  saveInFlight = writeProject(saveAs).finally(() => { saveInFlight = null; });
}

function wireProject(): void {
  recovery = createRecovery(() => {
    const json = currentTimelineJson();
    return json && json !== savedProjectJson ? { json, playhead: playheadMs, selected: selectedClipId } : null;
  });
  const resolveSound = async (src: string) => {
    if (hasTauriInternals()) return resolveAssetSrc(src);
    const file = BUNDLED_TRACKS.find(t => src === "assets/music/" + t.file);
    return file ? "/music/" + file.file : browserAsset(src);
  };
  monitor = createMonitor(resolveAssetSrc, resolveSound);
  view = createTimelineView({ resolve: resolveSound, onSeek: ms => seek(ms), onStep: stepFrame });
  refreshProjectMedia = bindProjectMedia({
    getTimeline: () => timeline,
    getGeneration: () => timelineGeneration,
    select: selectClip, resolve: resolveAssetSrc,
    relink() {
      view.resetWaves();
      renderTrack();
    },
    async add(path, kind, probe) {
      if (hasTauriInternals() && kind !== "image" && !probe) {
        const generation = timelineGeneration;
        const result = await callTauriChecked<unknown>("probe_media", { path });
        if (generation !== timelineGeneration) return "";
        if (!result.ok) return result.error;
        probe = result.value;
      }
      return addClipToTimeline(path, kind, probe);
    },
  });
  inspector = mountInspector({
    root: el("inspector-card"), getTimeline: () => timeline,
    commit: commitInspector, onSelect: selectClip,
  });
  el("sample-btn").onclick = () => void loadSample();
  el("new-btn").onclick = () => {
    if (!confirmReplace()) return;
    setTimeline(parseTimeline({ title: "未命名工程", aspect: "9:16", fps: 30, clips: [] }), "");
  };
  el("open-btn").onclick = () => void openProject();
  el("save-btn").onclick = () => saveProject();
  el("save-as-btn").onclick = () => saveProject(true);
  el("download-btn").onclick = () => { if (timeline) downloadProject(serializeTimeline(timeline)); };
  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveProject(event.shiftKey);
    }
  });
  // 关闭请求可能比 change 更早到达，先提交当前输入。待处理操作期间保留确认提示。
  if (hasTauriInternals()) {
    Object.assign(window, {
      agentCutCanClose() {
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        return !isProjectDirty() && !saveInFlight && !pendingCommands && !renderRunning;
      },
    });
  }
  window.addEventListener("beforeunload", event => {
    if (!hasTauriInternals() && isProjectDirty()) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  el("track").addEventListener("keydown", event => {
    const block = (event.target as HTMLElement).closest<HTMLElement>("[data-track-clip]");
    if (block && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      selectClip(Number(block.dataset.trackClip));
    }
  });
  el("preview-prev-btn").onclick = () => selectClip(selectedIndex() - 1);
  el("preview-next-btn").onclick = () => selectClip(selectedIndex() + 1);
  el("preview-frame-prev-btn").onclick = () => stepFrame(-1);
  el("preview-frame-next-btn").onclick = () => stepFrame(1);
  el("quick-split-btn").onclick = () => void splitClipInTimeline(selectedIndex(), true);
  el("quick-copy-btn").onclick = () => void duplicateClipInTimeline(selectedIndex());
  el("quick-delete-btn").onclick = () => void removeClipFromTimeline(selectedIndex());
  el("choose-root-btn").onclick = async () => {
    const result = await callTauriChecked<string | null>("choose_media_root", {});
    if (!result.ok) return showEditRejection(result.error);
    if (!result.value) return;
    el<HTMLInputElement>("media-root-input").value = result.value;
    await runAddRoot();
    if (!mediaMsg) await runMediaSearch();
    el("media-result").scrollIntoView({ block: "nearest" });
  };
  el("choose-output-btn").hidden = !hasTauriInternals();
  if (!hasTauriInternals()) {
    el("export-btn").innerHTML = el("export-btn").innerHTML.replace("导出", "导出 JSON");
    el("export-btn").onclick = () => saveProject();
    el("save-as-btn").hidden = true;
    el("save-btn").title = "下载工程 JSON (Ctrl / ⌘ + S)";
  }
  el("choose-output-btn").onclick = async () => {
    const result = await callTauriChecked<string | null>("choose_output", {});
    if (!result.ok) return showEditRejection(result.error);
    if (!result.value) return;
    const input = el<HTMLInputElement>("output-input");
    input.value = result.value;
    input.dispatchEvent(new Event("input"));
  };
}

function wireEvents(): void {
  wireProject();
  el<HTMLInputElement>("file-input").addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    (e.target as HTMLInputElement).value = "";
    const request = ++userActionGeneration;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseTimeline(JSON.parse(String(reader.result)));
        if (request === userActionGeneration && confirmReplace()) setTimeline(parsed, `已加载 ${file.name}`, file.name);
      } catch (err) {
        el("load-msg").textContent = `加载失败：${err instanceof Error ? err.message : String(err)}`;
      }
    };
    reader.onerror = () => {
      el("load-msg").textContent = "读取文件失败，请重试。";
    };
    reader.readAsText(file);
  });

  el("clear-btn").addEventListener("click", () => {
    if (!confirmReplace()) return;
    markUserAction();
    timeline = null;
    recovery.changed(true);
    validation = null;
    planArgv = null;
    planError = null;
    renderResult = null;
    renderError = null;
    stopPreview();
    timelineGeneration += 1;
    view.resetWaves();
    playheadMs = 0;
    renderTrack();
    updateSaveStatus();
    el("project-card").hidden = true;
    el("inspector-card").parentElement!.hidden = true;
    for (const id of ["save-btn", "save-as-btn", "export-btn"]) el<HTMLButtonElement>(id).disabled = true;
    coreHistoryReady = false;
    coreCanUndo = false;
    coreCanRedo = false;
    undoStack.length = 0;
    redoStack.length = 0;
    pendingEditSnapshot = null;
    dragState = moveDragState = null;
    updateUndoButtons();
    el("editor-card").hidden = true;
    el("track-card").hidden = true;
    el("bgm-card").hidden = true;
    el("wave-card").hidden = true;
    el("preview-card").hidden = true;
    el("validate-card").hidden = true;
    el("plan-card").hidden = true;
    el("render-card").hidden = true;
    el("stage-empty").hidden = false;
    el<HTMLButtonElement>("download-btn").disabled = true;
    el<HTMLButtonElement>("clear-btn").disabled = true;
    el("load-msg").textContent = "";
  });

  el<HTMLInputElement>("title-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.title = (e.target as HTMLInputElement).value;
    scheduleValidation();
  });

  el<HTMLSelectElement>("aspect-select").addEventListener("change", (e) => {
    if (!timeline) return;
    timeline.aspect = (e.target as HTMLSelectElement).value as Timeline["aspect"];
    renderTrack();
    scheduleValidation();
  });

  el<HTMLInputElement>("fps-input").addEventListener("input", (e) => {
    if (!timeline) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) timeline.fps = Math.trunc(v);
    scheduleValidation();
  });

  // 空白段底色（PUSH-90）：颜色选择器恒产合法 #RRGGBB，改后
  // 即时写 timeline.gapColor 并重校验；「恢复黑色」清掉字段。
  // hex 文本框与选择器双向同步。
  el<HTMLInputElement>("gap-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.gapColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("gap-color-hex-input");
    hex.value = timeline.gapColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  // 空白段底色 hex 文本输入（PUSH-91）：合法 #RRGGBB 即时写
  // timeline.gapColor（统一小写）并同步颜色选择器；非法值不写
  // 入时间线、只标红文本框；空值视为编辑中途、不标红；失焦 /
  // 回车（change）时合法值归一化为小写、非法值（含空值）恢复
  // 为当前值并去掉标红。
  const gapHexInput = el<HTMLInputElement>("gap-color-hex-input");
  gapHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = gapHexInput.value.trim();
    if (v === "") {
      gapHexInput.classList.remove("invalid");
      return;
    }
    if (isValidGapColor(v)) {
      timeline.gapColor = v.toLowerCase();
      el<HTMLInputElement>("gap-color-input").value = timeline.gapColor;
      gapHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      gapHexInput.classList.add("invalid");
    }
  });
  gapHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = gapHexInput.value.trim();
    if (isValidGapColor(v)) {
      timeline.gapColor = v.toLowerCase();
      gapHexInput.value = timeline.gapColor;
      el<HTMLInputElement>("gap-color-input").value = timeline.gapColor;
      gapHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      gapHexInput.value = timeline.gapColor ?? "#000000";
      gapHexInput.classList.remove("invalid");
    }
  });

  el("gap-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    pendingEditSnapshot ??= snapshotTimeline();
    timeline.gapColor = undefined;
    el<HTMLInputElement>("gap-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("gap-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
    void commitPendingEdit();
  });

  // 标题卡底色（PUSH-92，与空白段底色同机制）：颜色选择器恒产合法
  // #RRGGBB，改后即时写 timeline.titleCardColor 并重校验；hex 文本框
  // 与选择器双向同步，非法值不写入、只标红，失焦 / 回车时恢复为当
  // 前值；「清除底色」清掉字段（纯文字标题回到无卡片）。
  el<HTMLInputElement>("title-card-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.titleCardColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("title-card-color-hex-input");
    hex.value = timeline.titleCardColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  const titleCardHexInput = el<HTMLInputElement>("title-card-color-hex-input");
  titleCardHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = titleCardHexInput.value.trim();
    if (v === "") {
      titleCardHexInput.classList.remove("invalid");
      return;
    }
    if (isValidHexColor(v)) {
      timeline.titleCardColor = v.toLowerCase();
      el<HTMLInputElement>("title-card-color-input").value = timeline.titleCardColor;
      titleCardHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      titleCardHexInput.classList.add("invalid");
    }
  });
  titleCardHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = titleCardHexInput.value.trim();
    if (isValidHexColor(v)) {
      timeline.titleCardColor = v.toLowerCase();
      titleCardHexInput.value = timeline.titleCardColor;
      el<HTMLInputElement>("title-card-color-input").value = timeline.titleCardColor;
      titleCardHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      titleCardHexInput.value = timeline.titleCardColor ?? "#000000";
      titleCardHexInput.classList.remove("invalid");
    }
  });

  el("title-card-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    pendingEditSnapshot ??= snapshotTimeline();
    timeline.titleCardColor = undefined;
    el<HTMLInputElement>("title-card-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("title-card-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
    void commitPendingEdit();
  });

  // 字幕底色（PUSH-93，与标题卡底色同机制）：颜色选择器恒产合法
  // #RRGGBB，改后即时写 timeline.subtitleBgColor 并重校验；hex 文本框
  // 与选择器双向同步，非法值不写入、只标红，失焦 / 回车时恢复为当
  // 前值；「清除底色」清掉字段（字幕回到无底框）。
  el<HTMLInputElement>("subtitle-bg-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.subtitleBgColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
    hex.value = timeline.subtitleBgColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  const subtitleBgHexInput = el<HTMLInputElement>("subtitle-bg-color-hex-input");
  subtitleBgHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = subtitleBgHexInput.value.trim();
    if (v === "") {
      subtitleBgHexInput.classList.remove("invalid");
      return;
    }
    if (isValidHexColor(v)) {
      timeline.subtitleBgColor = v.toLowerCase();
      el<HTMLInputElement>("subtitle-bg-color-input").value = timeline.subtitleBgColor;
      subtitleBgHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      subtitleBgHexInput.classList.add("invalid");
    }
  });
  subtitleBgHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = subtitleBgHexInput.value.trim();
    if (isValidHexColor(v)) {
      timeline.subtitleBgColor = v.toLowerCase();
      subtitleBgHexInput.value = timeline.subtitleBgColor;
      el<HTMLInputElement>("subtitle-bg-color-input").value = timeline.subtitleBgColor;
      subtitleBgHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      subtitleBgHexInput.value = timeline.subtitleBgColor ?? "#000000";
      subtitleBgHexInput.classList.remove("invalid");
    }
  });

  el("subtitle-bg-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    pendingEditSnapshot ??= snapshotTimeline();
    timeline.subtitleBgColor = undefined;
    el<HTMLInputElement>("subtitle-bg-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
    void commitPendingEdit();
  });

  // 字幕底框不透明度（PUSH-94）：滑杆 0–100，拖动即时写
  // timeline.subtitleBgOpacity 并同步百分比数字、重校验；
  // 未设底色时仍可调（值存着、渲染不用），不做禁用态。
  el<HTMLInputElement>("subtitle-bg-opacity-input").addEventListener("input", (e) => {
    if (!timeline) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v)) return;
    timeline.subtitleBgOpacity = Math.round(v);
    el("subtitle-bg-opacity-value").textContent = `${timeline.subtitleBgOpacity}%`;
    scheduleValidation();
  });

  // 片段编辑（事件委托）：改时长 / 字幕后即时更新总时长，校验防抖触发。
  el("clip-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    const idx = Number(input.dataset.clip);
    const field = input.dataset.field;
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    if (field === "duration") {
      const v = Number(input.value);
      if (Number.isFinite(v)) timeline.clips[idx].duration = v;
      updateTotal();
      renderTrack();
      // PUSH-105：改时长时即时校验提示（> 0），非法就红框 + 行内原因。
      refreshClipDurationHints();
      // PUSH-107：片段时长改了，总时长可能变，批量条（缩放 /
      // 平移都按总时长判）也一起重算。
      refreshBatchValidationHints();
    } else if (field === "caption") {
      timeline.clips[idx].caption = input.value;
    }
    scheduleValidation();
  });

  // 转场时长编辑（事件委托）：改时长后即时更新总时长、轨道转场标记
  // 与校验；只更新摘要文字，不重建输入行，避免打字中途丢焦点。
  // 休眠行（PUSH-102）的输入用 left / right id 寻址
  // （data-dormant-transition + data-dormant-left / right）。
  // 新建行（PUSH-103）的时长输入没有对应的转场，不写时间线，只
  // 刷即时校验提示、非法时禁用「＋ 添加转场」按钮。
  el("transition-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    if (input.dataset.addTransitionDuration !== undefined) {
      refreshTransitionDurationHints();
      return;
    }
    if (input.dataset.dormantTransition !== undefined) {
      const tr = transitionBetween(
        timeline,
        input.dataset.dormantLeft ?? "",
        input.dataset.dormantRight ?? "",
      );
      if (!tr) return;
      const v = Number(input.value);
      if (Number.isFinite(v)) tr.duration = v;
      updateTotal();
      renderTrack();
      renderExtraSummary();
      scheduleValidation();
      refreshTransitionDurationHints();
      // PUSH-107：转场时长改了，总时长可能变，批量条也一起重算。
      refreshBatchValidationHints();
      return;
    }
    const idx = Number(input.dataset.transition);
    if (!Number.isInteger(idx) || !timeline.transitions[idx]) return;
    const v = Number(input.value);
    if (Number.isFinite(v)) timeline.transitions[idx].duration = v;
    updateTotal();
    renderTrack();
    renderExtraSummary();
    scheduleValidation();
    refreshTransitionDurationHints();
    // PUSH-107：转场时长改了，总时长可能变，批量条也一起重算。
    refreshBatchValidationHints();
  });

  // 片段轨道选择（事件委托）：下拉框改轨道是离散操作，发
  // move_clip_to_track 命令（可 Ctrl+Z）；带转场且邻片不在
  // 目标轨时后端/本地都会拒绝并提示，不改时间线。
  el("clip-rows").addEventListener("change", (e) => {
    if (!timeline) return;
    const select = e.target as HTMLSelectElement;
    const idx = Number(select.dataset.clipTrack);
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    if (!select.value) return;
    void moveClipToTrack(idx, select.value);
  });

  // 转场类型选择（事件委托）：下拉框改类型是离散操作，发
  // set_transition_type 命令（可 Ctrl+Z）；只改类型不改时长，
  // 总时长不变，刷新轨道标记、摘要并触发重校验。休眠行
  // （PUSH-102）的下拉框用 left / right id 寻址，解析出数组位置
  // 后同样调 `setTransitionType`（它内部按有无边界分流）。
  el("transition-rows").addEventListener("change", (e) => {
    if (!timeline) return;
    const select = e.target as HTMLSelectElement;
    if (select.dataset.dormantTransitionType !== undefined) {
      const tr = transitionBetween(
        timeline,
        select.dataset.dormantLeft ?? "",
        select.dataset.dormantRight ?? "",
      );
      if (!tr) return;
      const idx = timeline.transitions.indexOf(tr);
      if (idx < 0 || !isValidTransitionType(select.value)) return;
      if (tr.type === select.value) return;
      void setTransitionType(idx, select.value);
      return;
    }
    const idx = Number(select.dataset.transitionType);
    if (!Number.isInteger(idx) || !timeline.transitions[idx]) return;
    if (!isValidTransitionType(select.value)) return;
    if (timeline.transitions[idx].type === select.value) return;
    void setTransitionType(idx, select.value);
  });

  // 转场添加 / 删除（事件委托，PUSH-98 建、PUSH-99 改）：空边界
  // 的「＋ 添加转场」按该行时长输入 / 类型下拉框的值发
  // add_transition，已有转场行的「删除」按边界发
  // remove_transition；休眠行（PUSH-102）的「删除」按 left / right
  // id 发 remove_transition_by_ids；三个都是离散操作、可撤销。
  el("transition-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const addBtn = (e.target as HTMLElement).closest("[data-add-transition]") as HTMLElement | null;
    if (addBtn) {
      void addTransitionToTimeline(Number(addBtn.dataset.addTransition));
      return;
    }
    const dormantDelBtn = (e.target as HTMLElement).closest(
      "[data-remove-dormant-transition]",
    ) as HTMLElement | null;
    if (dormantDelBtn) {
      void removeTransitionByIdsFromTimeline(
        dormantDelBtn.dataset.dormantLeft ?? "",
        dormantDelBtn.dataset.dormantRight ?? "",
      );
      return;
    }
    const delBtn = (e.target as HTMLElement).closest(
      "[data-remove-transition]",
    ) as HTMLElement | null;
    if (!delBtn) return;
    void removeTransitionFromTimeline(Number(delBtn.dataset.removeTransition));
  });

  // 片段移动 / 微调时长 / 复制 / 分割 / 移除（事件委托）：点行内 ↑ / ↓ 与相邻片段换位，
  // 点「−步进 / +步进」把该片段时长按当前步进加减，点「复制」把该片段克隆一份插在它之后，
  // 点「分割」把该片段在中点切成两段，点「移除」删该片段，刷新片段表、总时长、轨道并触发重校验；
  // 与字幕删除同一模式。
  el("clip-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const moveBtn = (e.target as HTMLElement).closest("[data-move-clip]") as HTMLElement | null;
    if (moveBtn) {
      void moveClipInTimeline(
        Number(moveBtn.dataset.moveClip),
        Number(moveBtn.dataset.dir) === -1 ? -1 : 1,
      );
      return;
    }
    const nudgeBtn = (e.target as HTMLElement).closest("[data-nudge-clip]") as HTMLElement | null;
    if (nudgeBtn) {
      void nudgeClipDuration(Number(nudgeBtn.dataset.nudgeClip), Number(nudgeBtn.dataset.step));
      return;
    }
    const dupBtn = (e.target as HTMLElement).closest("[data-dup-clip]") as HTMLElement | null;
    if (dupBtn) {
      void duplicateClipInTimeline(Number(dupBtn.dataset.dupClip));
      return;
    }
    const splitBtn = (e.target as HTMLElement).closest("[data-split-clip]") as HTMLElement | null;
    if (splitBtn) {
      void splitClipInTimeline(Number(splitBtn.dataset.splitClip));
      return;
    }
    const btn = (e.target as HTMLElement).closest("[data-del-clip]") as HTMLElement | null;
    if (!btn) return;
    void removeClipFromTimeline(Number(btn.dataset.delClip));
  });

  // 批量设置片段时长：点「全部设为此时长」把全部片段改成输入值。
  el("batch-all-btn").addEventListener("click", () => void setAllClipDurations());

  // 新增轨道：点「＋ 新增轨道」按所选类型加一条空轨道。
  el("add-track-btn").addEventListener("click", () => void addTrack());

  // 轨道表头按钮：✎ 改名（行内输入框）、✕ 删除空轨道；主轨没有
  // 删除按钮。点按在输入框里时不触发（输入框自己处理回车 / 失焦）。
  el("track").addEventListener("click", (e) => {
    if (!timeline) return;
    const target = e.target as HTMLElement;
    if (target.closest("input")) return;
    const mute = target.closest<HTMLElement>("[data-mute-track]");
    if (mute) {
      const tr = timeline.tracks.find(track => track.id === mute.dataset.muteTrack);
      if (!tr) return;
      const muted = !tr.muted;
      const resume = previewPlaying;
      void applyTimelineCommand({ op: "set_track_muted", track: tr.id, muted }).then(result => {
        if (result.status === "rejected") showEditRejection(result.error);
        if (result.status === "fallback") {
          pushUndo();
          tr.muted = muted;
          renderTrack();
          scheduleValidation();
        }
        if (resume && (result.status === "fallback" || result.status === "applied")) playPreview();
      });
      return;
    }
    const renameBtn = target.closest("[data-rename-track]") as HTMLElement | null;
    if (renameBtn) {
      const head = renameBtn.closest(".track-lane-head") as HTMLElement | null;
      if (head) startRenameTrack(renameBtn.dataset.renameTrack ?? "", head);
      return;
    }
    const delBtn = target.closest("[data-delete-track]") as HTMLElement | null;
    if (!delBtn) return;
    void deleteTrack(delBtn.dataset.deleteTrack ?? "");
  });

  // 批量缩放片段时长：点「按比例缩放」把全部片段时长乘以输入倍数。
  el("batch-scale-btn").addEventListener("click", () => void scaleAllClipDurations());

  // 批量输入框即时校验（PUSH-106）：输批量时长 / 倍数时即时刷新
  // 提示与按钮禁用（> 0、缩放后无 0 秒片段、字幕缩放后不越界）。
  el("batch-duration-input").addEventListener("input", () => refreshBatchHints());
  el("batch-scale-input").addEventListener("input", () => refreshBatchHints());

  // 微调步进可配：改下拉框后更新当前步进并重建片段表（按钮文案与
  // 「−步进」置灰边界跟着变）；非法值不做任何事。
  el<HTMLSelectElement>("nudge-step-select").addEventListener("change", (e) => {
    const v = Number((e.target as HTMLSelectElement).value);
    if (![0.1, 0.5, 1].includes(v)) return;
    nudgeStep = v;
    renderClips();
  });

  el("subtitle-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    const idx = Number(input.dataset.sub);
    const field = input.dataset.field;
    if (!Number.isInteger(idx) || !timeline.subtitles[idx]) return;
    if (field === "start" || field === "end") {
      const v = Number(input.value);
      if (Number.isFinite(v)) timeline.subtitles[idx][field] = v;
      // PUSH-105：改起止时即时校验提示（开始 ≥ 0、开始 < 结束、
      // 结束 ≤ 总时长），非法就红框 + 行内原因。
      refreshSubtitleRangeHints();
      // PUSH-107：字幕起止改了，平移的合法性可能变，一起重算
      // （第 1 条开始改成 1 秒后，前移 1 秒就从非法变合法）。
      refreshBatchValidationHints();
    } else if (field === "text") {
      timeline.subtitles[idx].text = input.value;
    }
    scheduleValidation();
  });

  el("subtitle-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const btn = (e.target as HTMLElement).closest("[data-del-sub]") as HTMLElement | null;
    if (!btn) return;
    void removeSubtitleFromTimeline(Number(btn.dataset.delSub));
  });

  el("add-subtitle-btn").addEventListener("click", () => {
    void addSubtitleToTimeline();
  });

  // 字幕批量平移：点「整体前移 / 后移」把全部字幕一起平移输入框里的秒数。
  el("shift-subtitles-back-btn").addEventListener("click", () => void shiftAllSubtitles(-1));
  el("shift-subtitles-forward-btn").addEventListener("click", () => void shiftAllSubtitles(1));

  // 字幕平移输入框即时校验（PUSH-106）：输秒数时即时刷新提示与
  // 前移 / 后移按钮禁用（秒数 > 0、平移后字幕仍在 [0, 总时长] 内）。
  el("subtitle-shift-input").addEventListener("input", () => refreshSubtitleShiftHints());

  // 轨道拖拽：按住片段右边缘拖动改时长；按住片段块身拖到某轨某
  // 时间点落点（place_clip，横向位移换算落点时间、纵向定目标轨）。
  el("track").addEventListener("pointerdown", (e) => {
    if (!timeline || e.button !== 0 || dragState || moveDragState) return;
    const handle = (e.target as HTMLElement).closest("[data-handle]") as HTMLElement | null;
    if (handle) {
      const idx = Number(handle.dataset.handle);
      const clip = timeline.clips[idx];
      if (!clip) return;
      const window = clipWindow(timeline, idx);
      if (!window) return;
      const left = handle.dataset.edge === "left";
      if (left && transitionAt(timeline, idx - 1) && timeline.clips[idx - 1]?.track === clip.track) {
        showEditRejection("请先移除左侧转场，再调整入点。");
        return;
      }
      if (previewPlaying) seek(playheadMs);
      dragState = { index: idx, startX: e.clientX, startMs: window.startMs,
        durationMs: window.endMs - window.startMs, offsetMs: 0, left,
        earliest: left ? earliestStartMs(timeline, idx) : 0, pointerId: e.pointerId };

      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const block = (e.target as HTMLElement).closest("[data-track-clip]") as HTMLElement | null;
    if (!block) return;
    const idx = Number(block.dataset.trackClip);
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    // 落点拖拽：记下拖前窗口开始（毫秒），松手时落点 = 它 + 横向位移；
    // 松手时再区分点按定位和拖动，避免落点操作额外触发定位。
    const clipTrack = timeline.clips[idx].track ?? DEFAULT_TRACK_ID;
    const startMs =
      trackWindows(timeline, clipTrack).find((w) => w.index === idx)?.startMs ?? 0;
    moveDragState = {
      index: idx,
      pointerId: e.pointerId,
      targetTrack: null,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startMs,
    };
    block.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  document.addEventListener("pointermove", e => {
    onDragMove(e);
    onMoveDragMove(e);
  });
  document.addEventListener("pointerup", e => {
    if (dragState?.pointerId === e.pointerId) void endDrag();
    if (moveDragState?.pointerId === e.pointerId) void endMoveDrag(e);
  });
  function cancelDrag() {
    if (dragState) void endDrag(true);
    if (moveDragState) void endMoveDrag();
  }
  document.addEventListener("pointercancel", cancelDrag);
  window.addEventListener("blur", cancelDrag);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") cancelDrag();
    if (!timeline || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
        e.shiftKey || dragState || moveDragState || (e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true]")) return;
    switch (e.key.toLowerCase()) {
      case "arrowleft": stepFrame(-1); break;
      case "arrowright": stepFrame(1); break;
      case "home": seek(0, undefined, true); break;
      case "end": seek(projectDurationMs, undefined, true); break;
      case " ":
        if ((e.target as HTMLElement)?.closest("button")) return;
        if (!e.repeat) previewPlaying ? seek(playheadMs) : playPreview();
        break;
      case "s": if (!e.repeat) el("quick-split-btn").click(); break;
      case "delete": if (!e.repeat) el("quick-delete-btn").click(); break;
      default: return;
    }
    e.preventDefault();
  });

  // BGM 选择：点曲目设为时间线 bgm，改音量、移除都自动重校验。
  el("bgm-tracks").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-bgm-track]") as HTMLElement | null;
    if (!btn) return;
    void selectBgmTrack(btn.dataset.bgmTrack as string);
  });

  el<HTMLInputElement>("bgm-volume-input").addEventListener("input", (e) => {
    if (!timeline?.bgm) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) timeline.bgm.volume = Math.min(1, Math.max(0, v));
    renderMeta();
    scheduleValidation();
  });

  el("bgm-remove-btn").addEventListener("click", () => {
    void removeBgm();
  });

  el<HTMLInputElement>("wave-file-input").addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void (async () => {
      const buf = await file.arrayBuffer();
      await decodeAndDraw(buf, file.name);
    })();
  });
  el("wave-bgm-btn").addEventListener("click", () => void runWaveformFromBgm());

  el("preview-play-btn").addEventListener("click", () => void playPreview());
  el("preview-stop-btn").addEventListener("click", () => seek(playheadMs));

  el("validate-btn").addEventListener("click", () => void runValidation());

  el<HTMLInputElement>("output-input").addEventListener("input", (e) => {
    outputName = (e.target as HTMLInputElement).value.trim();
    planGeneration++;
    planArgv = null;
    planError = null;
    plannedOutput = null;
    renderResult = null;
    renderError = null;
    renderPlan();
    renderRenderResult();
    updateRenderButton();
  });

  el("plan-btn").addEventListener("click", () => void runPlanPreview());

  el("render-btn").addEventListener("click", () => void runRender());

  el("add-root-btn").addEventListener("click", () => void runAddRoot());
  el("media-search-btn").addEventListener("click", () => void runMediaSearch());
  el("pick-mobile-btn").addEventListener("click", () => void runPickMobileMedia());

  // 一键加到时间线：媒体搜索结果与手机选择结果里的按钮（事件委托，
  // 列表由 innerHTML 重绘）。点后把对应文件追加为最后一个片段。
  el("media-result").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-add-clip]") as HTMLElement | null;
    if (!btn || !mediaItems) return;
    const m = mediaItems[Number(btn.dataset.addClip)];
    if (!m) return;
    void (async () => {
      const generation = timelineGeneration;
      let probe = m.probe;
      if ((m.kind === "video" || m.kind === "audio") && !probe) {
        const result = await callTauriChecked<unknown>("probe_media", { path: m.path });
        if (generation !== timelineGeneration) return;
        if (!result.ok) {
          mediaNote = result.error;
          renderMedia();
          return;
        }
        probe = result.value;
      }
      const before = timeline?.clips.length ?? 0;
      mediaNote = await addClipToTimeline(m.path, m.kind, probe);
      if (generation === timelineGeneration && timeline && timeline.clips.length > before) selectClip(before);
      renderMedia();
    })();
  });
  el("pick-result").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-add-pick]") as HTMLElement | null;
    if (!btn || !pickedMedia) return;
    const m = pickedMedia[Number(btn.dataset.addPick)];
    if (!m || !m.is_path) return;
    void (async () => {
      const kind = kindOfPath(m.display);
      const generation = timelineGeneration;
      const probe = kind === "audio" ? await callTauri<unknown>("probe_media", { path: m.display }) : null;
      if (generation !== timelineGeneration) return;
      pickCopyNote = await addClipToTimeline(m.display, kind, probe);
      renderPickResult();
    })();
  });

  el("check-update-btn").addEventListener("click", () => void runCheckUpdate());
  el("install-update-btn").addEventListener("click", () => void runInstallUpdate());

  // 撤销 / 重做：顶栏按钮 + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y。
  el("undo-btn").addEventListener("click", () => void undoTimeline());
  el("redo-btn").addEventListener("click", () => void redoTimeline());
  document.addEventListener("keydown", (e) => {
    // 输入框里按 Ctrl+Z 走浏览器原生文本撤销，不抢。
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT")
    )
      return;
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      void undoTimeline();
    } else if ((key === "z" && e.shiftKey) || key === "y") {
      e.preventDefault();
      void redoTimeline();
    }
  });

  // 行内输入（时长 / 字幕 / 转场 / 标题 / 帧率 / BGM 音量）的
  // 撤销支持：聚焦时拍快照，失焦（change）时把差量发成命令
  // （core 接管时）或压入本地快照栈（浏览器预览）。
  document.addEventListener("focusin", (e) => {
    void commitPendingEdit();
    const target = e.target as HTMLElement | null;
    if (!timeline || !target) return;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (!target.closest("#editor-card, #bgm-card, #project-card")) return;
    pendingEditSnapshot = snapshotTimeline();
  });
  // 下拉框和颜色选择器可以在不重新聚焦的情况下连续提交多次修改。
  for (const name of ["input", "change"]) {
    el("project-card").addEventListener(name, () => {
      pendingEditSnapshot ??= snapshotTimeline();
    }, true);
  }
  document.addEventListener("change", () => void commitPendingEdit());
  el<HTMLInputElement>("media-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runMediaSearch();
  });
}

// ---------- 启动 ----------

renderShell();
wireEvents();
renderMedia();
renderUpdate();
updateTauriBadge();
void detectCurrentVersion();
el("app").inert = true;
void recovery.start().then(draft => {
  el("app").inert = false;
  if (draft) {
    setTimeline(draft.timeline, "已恢复未保存的工程副本。", null, draft);
    view.setTime(playheadMs, true);
  } else void loadSample();
});
