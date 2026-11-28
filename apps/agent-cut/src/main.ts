// agent-cut 时间轴前端（最小可用版）。
//
// 只做三件事：
//  1. 加载 / 编辑 timeline.json（片段的字幕 caption 与时长可改，改完总时长即时更新）；
//  2. 调 Tauri 命令 validate_timeline 校验，显示通过 / 失败及错误；
//  3. 调 Tauri 命令 plan_render，预览 ffmpeg 参数（只读文本，不执行）。
//
// 不执行渲染、不联网、不加载外部资源。浏览器里打开（无 Tauri）时，
// Tauri 命令不可用：界面会提示，并用本地同规则校验代替，编辑功能照常可用。

import "./style.css";
import {
  SAMPLE_TIMELINE,
  formatSecs,
  parseTimeline,
  serializeTimeline,
  totalDuration,
  validateLocally,
} from "./timeline";
import type { Timeline, ValidationResult } from "./timeline";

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

// ---------- 状态 ----------

let timeline: Timeline | null = null;
let validation: ValidationResult | null = null;
let planArgv: string[] | null = null;
let planError: string | null = null;
let outputName = "agent-cut-output.mp4";
let validateTimer: number | undefined;

// ---------- 工具 ----------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`缺少元素 #${id}`);
  return node as T;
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

function renderShell(): void {
  el("app").innerHTML = `
    <div class="app">
      <header>
        <h1>agent-cut · 时间轴</h1>
        <span id="tauri-badge" class="badge off">检测 Tauri 连接中…</span>
        <p>时间线是唯一事实来源：先确认分镜，再规划渲染。</p>
      </header>

      <section class="card">
        <h2>加载时间线</h2>
        <div class="row">
          <input id="file-input" type="file" accept=".json,application/json" />
          <button id="sample-btn" type="button">加载《长生纪年》测试时间线</button>
          <button id="download-btn" type="button" disabled>下载当前 timeline.json</button>
          <button id="clear-btn" type="button" disabled>清空</button>
        </div>
        <p id="load-msg" class="note"></p>
      </section>

      <section class="card" id="editor-card" hidden>
        <h2>时间线信息</h2>
        <div class="meta-grid">
          <div>
            <label for="title-input">标题</label>
            <input id="title-input" type="text" />
          </div>
          <div>
            <label for="aspect-select">画幅</label>
            <select id="aspect-select">
              <option value="9:16">9:16（竖屏）</option>
              <option value="16:9">16:9（横屏）</option>
            </select>
          </div>
          <div>
            <label for="fps-input">帧率 fps</label>
            <input id="fps-input" type="number" min="1" step="1" />
          </div>
          <div>
            <label>总时长（片段之和 − 转场重叠）</label>
            <div class="total"><span id="total-duration">—</span></div>
          </div>
        </div>
        <p id="meta-summary" class="note"></p>

        <h3>片段（点击时长 / 字幕可直接编辑）</h3>
        <table>
          <thead>
            <tr><th style="width:44px">序号</th><th>素材</th><th style="width:100px">时长（秒）</th><th>字幕 caption</th></tr>
          </thead>
          <tbody id="clip-rows"></tbody>
        </table>

        <h3>字幕</h3>
        <div id="subtitle-rows"></div>
        <button id="add-subtitle-btn" type="button">+ 添加字幕</button>

        <h3>转场 / 背景音乐</h3>
        <p id="extra-summary" class="note"></p>
      </section>

      <section class="card" id="validate-card" hidden>
        <h2>校验</h2>
        <div class="row">
          <button id="validate-btn" type="button" class="primary">校验时间线</button>
          <span id="validate-source" class="hint"></span>
        </div>
        <div id="validate-result" style="margin-top:12px"></div>
      </section>

      <section class="card" id="plan-card" hidden>
        <h2>渲染规划（只预览，不执行）</h2>
        <div class="row">
          <label for="output-input">输出文件名</label>
          <input id="output-input" type="text" value="agent-cut-output.mp4" />
          <button id="plan-btn" type="button" class="primary">生成 ffmpeg 参数预览</button>
        </div>
        <p class="note">只显示 plan_render 返回的 ffmpeg 参数，不执行渲染。真实渲染需在后端确认流程里单独确认。</p>
        <div id="plan-result" style="margin-top:12px"></div>
      </section>
    </div>`;
}

// ---------- 渲染 ----------

function renderMeta(): void {
  if (!timeline) return;
  el<HTMLInputElement>("title-input").value = timeline.title;
  el<HTMLSelectElement>("aspect-select").value = timeline.aspect;
  el<HTMLInputElement>("fps-input").value = String(timeline.fps);
  el("meta-summary").textContent =
    `${timeline.clips.length} 个片段 · ${timeline.transitions.length} 个转场 · ` +
    `${timeline.subtitles.length} 条字幕 · ` +
    (timeline.bgm ? `BGM：${fileNameOf(timeline.bgm.src)}（音量 ${timeline.bgm.volume}）` : "无 BGM");
  el("extra-summary").textContent =
    timeline.transitions.length > 0
      ? `转场：${timeline.transitions.map((t, i) => `${i + 1}. ${t.type} ${t.duration}s`).join("； ")}`
      : "无转场";
  updateTotal();
}

function updateTotal(): void {
  if (!timeline) return;
  el("total-duration").textContent = formatSecs(totalDuration(timeline));
}

function renderClips(): void {
  if (!timeline) return;
  const body = el("clip-rows");
  if (timeline.clips.length === 0) {
    body.innerHTML = `<tr><td colspan="4" class="empty">暂无片段</td></tr>`;
    return;
  }
  body.innerHTML = timeline.clips
    .map(
      (c, i) => `<tr>
        <td>${i + 1}</td>
        <td><span class="src" title="${esc(c.src)}">${esc(fileNameOf(c.src))}</span></td>
        <td><input type="number" min="0.1" step="0.1" value="${c.duration}"
             data-clip="${i}" data-field="duration" aria-label="片段 ${i + 1} 时长" /></td>
        <td><input type="text" value="${esc(c.caption ?? "")}"
             data-clip="${i}" data-field="caption" placeholder="无字幕"
             aria-label="片段 ${i + 1} 字幕" /></td>
      </tr>`,
    )
    .join("");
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
        <input type="number" min="0" step="0.1" value="${s.start}"
          data-sub="${i}" data-field="start" aria-label="字幕 ${i + 1} 开始时间" /> —
        <input type="number" min="0" step="0.1" value="${s.end}"
          data-sub="${i}" data-field="end" aria-label="字幕 ${i + 1} 结束时间" />
        <input type="text" value="${esc(s.text)}"
          data-sub="${i}" data-field="text" placeholder="字幕文本"
          aria-label="字幕 ${i + 1} 文本" />
        <button type="button" class="del" data-del-sub="${i}">删除</button>
      </div>`,
    )
    .join("");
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
    <pre class="plan">ffmpeg ${planArgv.map(shellQuote).join(" ")}</pre>`;
}

function updateTauriBadge(): void {
  const badge = el("tauri-badge");
  if (tauriAvailable === true) {
    badge.textContent = "Tauri 已连接";
    badge.classList.remove("off");
  } else if (tauriAvailable === false) {
    badge.textContent = "浏览器预览：Tauri 不可用（编辑与本地校验可用）";
    badge.classList.add("off");
  } else {
    badge.textContent = "检测 Tauri 连接中…";
    badge.classList.add("off");
  }
}

function setTimeline(t: Timeline, msg: string): void {
  timeline = t;
  validation = null;
  planArgv = null;
  planError = null;
  el("editor-card").hidden = false;
  el("validate-card").hidden = false;
  el("plan-card").hidden = false;
  el<HTMLButtonElement>("download-btn").disabled = false;
  el<HTMLButtonElement>("clear-btn").disabled = false;
  el("load-msg").textContent = msg;
  renderMeta();
  renderClips();
  renderSubtitles();
  renderValidation();
  renderPlan();
  void runValidation();
}

// ---------- 校验 / 规划 ----------

async function runValidation(): Promise<void> {
  if (!timeline) return;
  const json = serializeTimeline(timeline);
  const remote = await callTauri<ValidationResult>("validate_timeline", { json });
  validation = remote ?? validateLocally(timeline);
  updateTauriBadge();
  renderValidation();
}

function scheduleValidation(): void {
  window.clearTimeout(validateTimer);
  validateTimer = window.setTimeout(() => void runValidation(), 400);
}

async function runPlanPreview(): Promise<void> {
  if (!timeline) return;
  planArgv = null;
  planError = null;
  renderPlan();
  const json = serializeTimeline(timeline);
  const remote = await callTauri<string[]>("plan_render", { json, output: outputName });
  updateTauriBadge();
  if (remote === null) {
    planError =
      "当前为浏览器预览模式，plan_render 需要在 Tauri 应用内运行。编辑与本地校验不受影响。";
  } else {
    planArgv = remote;
  }
  renderPlan();
}

// ---------- 事件 ----------

function wireEvents(): void {
  el<HTMLInputElement>("file-input").addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseTimeline(JSON.parse(String(reader.result)));
        setTimeline(parsed, `已加载 ${file.name}`);
      } catch (err) {
        el("load-msg").textContent = `加载失败：${err instanceof Error ? err.message : String(err)}`;
      }
    };
    reader.onerror = () => {
      el("load-msg").textContent = "读取文件失败，请重试。";
    };
    reader.readAsText(file);
  });

  el("sample-btn").addEventListener("click", () => {
    const copy: Timeline = JSON.parse(JSON.stringify(SAMPLE_TIMELINE)) as Timeline;
    setTimeline(copy, "已加载内置《长生纪年》测试时间线（示例数据）");
  });

  el("download-btn").addEventListener("click", () => {
    if (!timeline) return;
    const blob = new Blob([serializeTimeline(timeline)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "timeline.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  el("clear-btn").addEventListener("click", () => {
    timeline = null;
    validation = null;
    planArgv = null;
    planError = null;
    el("editor-card").hidden = true;
    el("validate-card").hidden = true;
    el("plan-card").hidden = true;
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
    scheduleValidation();
  });

  el<HTMLInputElement>("fps-input").addEventListener("input", (e) => {
    if (!timeline) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) timeline.fps = Math.trunc(v);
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
    } else if (field === "caption") {
      timeline.clips[idx].caption = input.value;
    }
    scheduleValidation();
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
    } else if (field === "text") {
      timeline.subtitles[idx].text = input.value;
    }
    scheduleValidation();
  });

  el("subtitle-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const btn = (e.target as HTMLElement).closest("[data-del-sub]") as HTMLElement | null;
    if (!btn) return;
    timeline.subtitles.splice(Number(btn.dataset.delSub), 1);
    renderSubtitles();
    renderMeta();
    scheduleValidation();
  });

  el("add-subtitle-btn").addEventListener("click", () => {
    if (!timeline) return;
    const total = totalDuration(timeline);
    timeline.subtitles.push({ start: 0, end: Math.min(1, total), text: "" });
    renderSubtitles();
    renderMeta();
    scheduleValidation();
  });

  el("validate-btn").addEventListener("click", () => void runValidation());

  el<HTMLInputElement>("output-input").addEventListener("input", (e) => {
    outputName = (e.target as HTMLInputElement).value.trim() || "agent-cut-output.mp4";
  });

  el("plan-btn").addEventListener("click", () => void runPlanPreview());
}

// ---------- 启动 ----------

renderShell();
wireEvents();
updateTauriBadge();
// 先探测一次 Tauri 是否可用，让角标尽早给出正确状态。
void (async () => {
  await callTauri("get_timeline", { json: serializeTimeline(SAMPLE_TIMELINE) });
  updateTauriBadge();
})();
