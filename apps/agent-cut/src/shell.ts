const paths = {
  "new": "M12 4v16M4 12h16",
  "open": "M2 19V5h8l2 3h9v3M2 19l3-8h17l-3 8Z",
  "save": "M4 3h13l4 4v14H3V3Zm3 0v7h9V3M7 21v-7h10v7",
  "undo": "M9 4 3 10l6 6M4 10h9a7 7 0 0 1 7 7v2",
  "redo": "m15 4 6 6-6 6m5-6h-9a7 7 0 0 0-7 7v2",
  "export": "M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6",
  "import": "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  "media": "M3 4h18v16H3zM4 18l6-6 4 4 3-3 4 4M15 8a1 1 0 1 0 2 0 1 1 0 0 0-2 0",
  "music": "M9 17V5l11-2v12M9 9l11-2M9 17a3.5 2.8 0 1 1-7 0 3.5 2.8 0 0 1 7 0m11-2a3.5 2.8 0 1 1-7 0 3.5 2.8 0 0 1 7 0",
  "play": "M6 3v18l14-9Z",
  "stop": "M6 6h4v12H6zM14 6h4v12h-4z",
  "prev": "M5 5v14M19 5 8 12l11 7Z",
  "next": "M19 5v14M5 5l11 7-11 7Z",
  "framePrev": "M15 5 8 12l7 7",
  "frameNext": "m9 5 7 7-7 7",
  "split": "M9 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M9 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M8 9l13 11M8 15 21 4",
  "copy": "M8 8h13v13H8zM4 15H3V3h12v1",
  "delete": "M3 6h18m-12 0V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7",
  "props": "M3 7h4m5 0h9M3 17h9m5 0h4M7 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0",
  "video": "M3 5h18v14H3zM9 9l5 3-5 3z",
  "tracks": "M3 5h10v5H3zM7 14h14v5H7zM17 5h4v5h-4z",
  "full": "M4 9V4h5m6 0h5v5m0 6v5h-5M4 15v5h5"
} as const;

function icon(name: keyof typeof paths) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function action(id: string, name: keyof typeof paths, label: string, text = "") {
  return `<button id="${id}-btn" type="button" title="${label}" aria-label="${label}">${icon(name)}${text ? `<span>${text}</span>` : ""}</button>`;
}

export function renderShell(): void {
  document.getElementById("app")!.innerHTML = `
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <svg viewBox="0 0 32 32" width="29" height="29" aria-hidden="true">
            <path fill="currentColor" d="M2 24 14 4h8L10 24Zm12 0 8-13 8 13h-8l-1-3-2 3z"/>
          </svg>
          <h1>agent-cut</h1>
        </div>
        <nav aria-label="工程操作">
          ${action("new","new","新建空白工程","新建")}
          ${action("open","open","打开工程 JSON","打开")}
          ${action("save","save","保存工程 (Ctrl / ⌘ + S)","保存")}
          <button id="save-as-btn" type="button">另存为</button>
        </nav>
        <div class="save-indicators"><span id="save-status" role="status"></span><span id="recovery-status" role="status" hidden></span></div>
        <div class="topbar-actions">
          <span id="tauri-badge" class="badge off"></span>
          <button id="export-btn" type="button" class="primary">${icon("export")} 导出</button>
        </div>
      </header>
      <div id="edit-alert" role="alert" hidden></div>
      <div class="workbench">
        <aside id="panel-left" class="panel-left" aria-label="素材和音乐" data-active-panel="assets">
          <nav class="panel-switch" aria-label="素材面板">
            <button type="button" data-panel-target="assets" aria-pressed="true">素材</button>
            <button type="button" data-panel-target="audio" aria-pressed="false">音频</button>
            <button type="button" data-panel-target="tools" aria-pressed="false">工具</button>
          </nav>
          <section class="card" id="load-card" data-sidebar-panel="assets">
            <h2>${icon("media")}工程素材<button id="sample-btn" type="button" title="重新载入《山海之间》">载入示例</button></h2>
            <input id="file-input" type="file" accept=".json,application/json" hidden />
            <input id="import-input" type="file" multiple accept="image/*,video/*,audio/*" hidden />
            <button id="import-btn" type="button">${icon("import")} 导入素材</button>
            <div id="project-media"></div>
            <p id="load-msg" class="note" role="status"></p>
          </section>
          <div id="desktop-media" data-sidebar-panel="tools" hidden>
<section class="card" id="media-card">
            <h2>本地素材库</h2>
            <div class="row">
              <button id="choose-root-btn" type="button">选取文件夹</button>
              <input id="media-root-input" type="text" placeholder="例如 /home/you/视频" aria-label="媒体文件夹路径" />
              <button id="add-root-btn" type="button" class="primary">索引</button>
            </div>
            <p id="media-roots" class="note">尚未添加文件夹。</p>
            <div class="row">
              <input id="media-search-input" type="text" placeholder="按文件名搜索，留空为全部" aria-label="搜索文件名" />
              <select id="media-kind-select" aria-label="媒体类型">
                <option value="">全部类型</option>
                <option value="video">视频</option>
                <option value="image">图片</option>
                <option value="audio">音频</option>
              </select>
              <button id="media-search-btn" type="button">搜索</button>
            </div>
            <div id="media-result" style="margin-top:12px"></div>
            <div id="mobile-picker" class="row" style="margin-top:12px">
              <button id="pick-mobile-btn" type="button">从手机相册选择</button>
              <span class="hint">仅移动端 Tauri 应用内可用：打开系统选择器，只返回你选中的文件，不扫描相册。</span>
            </div>
            <div id="pick-result" style="margin-top:12px"></div>
          </section>
          </div>
          <section class="card" id="bgm-card" data-sidebar-panel="audio" hidden>
            <h2>${icon("music")}背景音乐</h2>
            <div id="bgm-tracks"></div>
            <div class="row" id="bgm-controls" hidden>
              <label for="bgm-volume-input">音量（0–1）</label>
              <input id="bgm-volume-input" type="number" min="0" max="1" step="0.05" value="0.8" />
              <button id="bgm-remove-btn" type="button">移除 BGM</button>
            </div>
            <p id="bgm-attribution" class="note"></p>
            <p id="bgm-msg" class="note"></p>
          </section>
          <section class="card" id="wave-card" data-sidebar-panel="audio" hidden>
            <h2>音频波形</h2>
            <div class="row">
              <input id="wave-file-input" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" />
              <button id="wave-bgm-btn" type="button">解码当前 BGM</button>
            </div>
            <canvas id="wave-canvas" class="wave-canvas" width="880" height="96"></canvas>
            <p id="wave-status" class="note">未加载音频</p>
          </section>
          <section class="card" data-sidebar-panel="tools">
            <h2>工程文件</h2>
            <div class="row">
              <button id="download-btn" type="button" disabled>下载 JSON</button>
              <button id="clear-btn" type="button" disabled>关闭工程</button>
            </div>
          </section>
          <section class="card" id="update-card" data-sidebar-panel="tools">
            <h2>应用更新</h2>
            <div class="row">
              <button id="check-update-btn" type="button" class="primary">检查更新</button>
              <button id="install-update-btn" type="button" disabled>下载并安装</button>
              <span id="current-version" class="hint">当前版本：检测中…</span>
            </div>
            <div id="update-result" style="margin-top:12px"></div>
          </section>
        </aside>
        <main class="stage">
          <div class="stage-empty" id="stage-empty">新建工程或打开 JSON 文件开始剪辑</div>
          <section class="card" id="preview-card" hidden>
            <h2>${icon("video")}预览<span id="project-heading"></span><span id="monitor-warning" role="status" hidden></span><span id="monitor-format"></span></h2>
            <div id="preview-stage" class="preview-stage">
              <img id="preview-img" alt="预览画面" hidden />
              <video id="preview-video" playsinline hidden></video>
              <span id="preview-placeholder">导入素材后即可预览</span>
            </div>
            <div class="transport">
              <span id="preview-time"></span>
              <div>
                ${action("preview-prev","prev","上一段")}
                ${action("preview-frame-prev","framePrev","上一帧 (←)")}
                ${action("preview-play","play","播放预览")}
                ${action("preview-stop","stop","暂停预览")}
                ${action("preview-frame-next","frameNext","下一帧 (→)")}
                ${action("preview-next","next","下一段")}
              </div>
              ${action("fullscreen","full","放大预览")}
            </div>
            <p id="preview-status" class="preview-status note" role="status"></p>
          </section>
          <section class="card" id="editor-card" hidden>
            <h2>片段明细<button type="button" id="back-to-monitor">返回预览</button></h2>
            <div class="row" id="batch-bar">
              <label for="batch-duration-input">批量改时长</label>
              <input id="batch-duration-input" type="number" min="0.1" step="0.001" value="3" aria-label="批量设置片段时长（秒）" /> 秒
              <button id="batch-all-btn" type="button" class="mini">全部设为此时长</button>
              <label for="batch-scale-input">按比例缩放</label>
              <input id="batch-scale-input" type="number" min="0.1" step="0.1" value="1" aria-label="批量缩放片段时长倍数" /> 倍
              <button id="batch-scale-btn" type="button" class="mini">按比例缩放</button>
              <label for="nudge-step-select">微调步进</label>
              <select id="nudge-step-select" aria-label="片段时长微调步进（秒）">
                <option value="0.1">0.1 秒</option>
                <option value="0.5" selected>0.5 秒</option>
                <option value="1">1 秒</option>
              </select>
              <span id="batch-msg" class="hint"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th style="width:44px">序号</th><th>素材</th><th style="width:100px">时长（秒）</th><th style="width:110px">轨道</th><th>字幕 caption</th><th style="width:280px">操作</th></tr>
                </thead>
                <tbody id="clip-rows"></tbody>
              </table>
            </div>

            <h3>字幕</h3>
            <div class="row" id="subtitle-shift-bar">
              <label for="subtitle-shift-input">批量平移字幕</label>
              <input id="subtitle-shift-input" type="number" min="0.1" step="0.001" value="1" aria-label="字幕批量平移秒数" /> 秒
              <button id="shift-subtitles-back-btn" type="button" class="mini">整体前移</button>
              <button id="shift-subtitles-forward-btn" type="button" class="mini">整体后移</button>
              <span id="subtitle-shift-msg" class="hint"></span>
            </div>
            <div id="subtitle-rows"></div>
            <button id="add-subtitle-btn" type="button">+ 添加字幕</button>

            <h3>转场</h3>
            <p id="extra-summary" class="note"></p>
            <div id="transition-rows"></div>
            <p class="note">转场时长须小于相邻两个片段的时长。</p>
          </section>

        </main>
        <aside id="panel-right" class="panel-right" aria-label="编辑和导出" data-active-panel="properties">
          <nav class="panel-switch" aria-label="编辑面板">
            <button type="button" data-panel-target="properties" aria-pressed="true">属性</button>
            <button type="button" data-panel-target="project" aria-pressed="false">工程</button>
            <button type="button" data-panel-target="export" aria-pressed="false">导出</button>
          </nav>
          <section class="card inspector-card" data-sidebar-panel="properties">
            <h2>${icon("props")}片段属性</h2>
            <div id="inspector-card"></div>
          </section>
          <section class="card" id="project-card" data-sidebar-panel="project">
            <h2>工程设置</h2>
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
                <label for="gap-color-input">空白段底色</label>
                <div class="row">
                  <input id="gap-color-input" type="color" value="#000000" aria-label="空白段底色" />
                  <input id="gap-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="空白段底色 hex 值" />
                  <button id="gap-color-clear-btn" type="button" class="mini">恢复黑色</button>
                </div>
              </div>
              <div>
                <label for="title-card-color-input">标题卡底色</label>
                <div class="row">
                  <input id="title-card-color-input" type="color" value="#000000" aria-label="标题卡底色" />
                  <input id="title-card-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="标题卡底色 hex 值" />
                  <button id="title-card-color-clear-btn" type="button" class="mini">清除底色</button>
                </div>
              </div>
              <div>
                <label for="subtitle-bg-color-input">字幕底色</label>
                <div class="row">
                  <input id="subtitle-bg-color-input" type="color" value="#000000" aria-label="字幕底色" />
                  <input id="subtitle-bg-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="字幕底色 hex 值" />
                  <button id="subtitle-bg-color-clear-btn" type="button" class="mini">清除底色</button>
                </div>
                <div class="row">
                  <label for="subtitle-bg-opacity-input">底框不透明度</label>
                  <input id="subtitle-bg-opacity-input" type="range" min="0" max="100" step="1" value="100" aria-label="字幕底框不透明度（百分比）" />
                  <span id="subtitle-bg-opacity-value">100%</span>
                </div>
              </div>

            </div>
            <p id="meta-summary" class="note"></p>
          </section>
          <section class="card" id="validate-card" data-sidebar-panel="export" hidden>
            <h2>时间线校验</h2>
            <div class="row">
              <button id="validate-btn" type="button" class="primary">校验时间线</button>
              <span id="validate-source" class="hint"></span>
            </div>
            <div id="validate-result" style="margin-top:12px"></div>
          </section>
          <section class="card" id="plan-card" data-sidebar-panel="export" hidden>
            <h2>导出 MP4</h2>
            <div class="row">
              <label for="output-input">输出位置</label>
              <input id="output-input" type="text" value="agent-cut-output.mp4" />
              <button id="choose-output-btn" type="button">选择位置</button>
              <button id="plan-btn" type="button" class="primary">查看导出参数</button>
            </div>
            <div id="plan-result" style="margin-top:12px"></div>
          </section>
          <section class="card" id="render-card" data-sidebar-panel="export" hidden>
            <h2>确认导出</h2>
            <div class="row">
              <button id="render-btn" type="button" class="primary" disabled>确认导出 MP4</button>
              <span id="render-hint" class="hint"></span>
            </div>
            <div id="render-result" style="margin-top:12px"></div>
          </section>
        </aside>
        <footer class="timeline-dock">
          <section class="card" id="track-card" hidden>
            <div class="track-add-row">
              <h2>${icon("tracks")}时间线</h2>
              <div class="row history">
                ${action("undo","undo","撤销 (Ctrl + Z)")}
                ${action("redo","redo","重做 (Ctrl + Shift + Z)")}
              </div>
              <div class="row quick-tools">
                ${action("quick-split","split","播放头分割 (S)","分割")}
                ${action("quick-copy","copy","复制所选片段","复制")}
                ${action("quick-delete","delete","删除所选片段","删除")}
              </div>
              <button type="button" id="details-btn" aria-expanded="false" aria-controls="editor-card">明细与字幕</button>
              <div id="timeline-tools"></div>
              <span id="total-duration"></span>
              <div class="row new-track">
                <select id="add-track-kind" aria-label="新增轨道类型">
                  <option value="video">视频轨</option>
                  <option value="audio">音频轨</option>
                  <option value="title">标题轨</option>
                </select>
                ${action("add-track","new","新增轨道","新增轨道")}
              </div>
            </div>
            <div class="track-scroll">
              <div id="track" class="track"></div>
            </div>
          </section>
        </footer>
      </div>
    </div>`;
  const byId = (id: string) => document.getElementById(id)!;
  byId("mobile-picker").hidden = !/android|iphone|ipad/i.test(navigator.userAgent);
  const setPanelView = (panelId: string, view: string) => {
    const panel = byId(panelId);
    panel.dataset.activePanel = view;
    panel.scrollTop = 0;
    panel.querySelectorAll<HTMLElement>("[data-sidebar-panel]").forEach(section => {
      section.classList.toggle("inactive-panel", section.dataset.sidebarPanel !== view);
    });
    panel.querySelectorAll<HTMLButtonElement>("[data-panel-target]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.panelTarget === view));
    });
  };
  for (const panelId of ["panel-left", "panel-right"]) {
    const panel = byId(panelId);
    setPanelView(panelId, panel.dataset.activePanel!);
    panel.addEventListener("click", (event) => {
      const target = (event.target as Element).closest<HTMLButtonElement>("[data-panel-target]");
      if (target?.dataset.panelTarget) setPanelView(panelId, target.dataset.panelTarget);
    });
  }
  byId("export-btn").onclick = () => {
    const target = byId("plan-card").hidden ? byId("new-btn") : byId("plan-card");
    if (target.id === "plan-card") setPanelView("panel-right", "export");
    target.scrollIntoView({ block: "start" });
    if (!target.hidden && target.id === "plan-card") byId("output-input").focus({ preventScroll: true });
  };
  byId("choose-root-btn").addEventListener("click", () => setPanelView("panel-left", "tools"));
  byId("back-to-monitor").onclick = () => byId("details-btn").click();
  byId("details-btn").onclick = () => {
    const expanded = byId("details-btn").getAttribute("aria-expanded") !== "true";
    byId("details-btn").setAttribute("aria-expanded", String(expanded));
    byId("editor-card").classList.toggle("details-open", expanded);
    if (expanded) byId("editor-card").scrollIntoView({ block: "start" });
    else byId("preview-card").scrollIntoView({ block: "start" });
  };
  byId("fullscreen-btn").onclick = () => {
    const panel = byId("preview-card");
    panel.classList.toggle("expanded");
    byId("fullscreen-btn").setAttribute("aria-pressed", String(panel.classList.contains("expanded")));
  };
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && byId("preview-card").classList.contains("expanded")) byId("fullscreen-btn").click();
  });
}
