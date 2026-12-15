// 浏览器通过可延迟的桥接替身重现保存和导出的竞态，磁盘写入与 FFmpeg 由 Rust 测试覆盖。
import assert from "node:assert/strict";
import { openBrowser } from "./browser.mjs";

function installBridge() {
  const path = "/work/样片.json";
  const project = {
    "agent-cut-project": 1, title: "样片", aspect: "9:16", fps: 24,
    episode: 8, gap_color: "#233445",
    tracks: [{ id: "v1", kind: "video" }, { id: "t1", kind: "title" }],
    clips: [
      { id: "A", src: "a.mp4", duration: 2, in_point: 0.5, volume: 0.6, take: 2, track: "v1" },
      { id: "B", src: "b.mp4", duration: 2, muted: true, track: "v1" },
      { id: "T", src: "", duration: 1, track: "t1", caption: "来信", title_style: { position: "top", font_size: 72 } },
    ],
    subtitles: [], transitions: [], bgm: null,
  };
  let timeline;
  const state = window.bridge = {
    recovery: null, disk: JSON.stringify(project), saves: 0, renders: 0, plans: 0, accepted: [],
    hold: {}, pending: {}, errors: {},
  };
  window.__TAURI_INTERNALS__ = {
    convertFileSrc: (src) => src,
    async invoke(cmd, args) {
      if (cmd === "save_project") state.saves++;
      if (cmd === "render_timeline") state.renders++;
      if (cmd === "plan_render") state.plans++;
      if (state.hold[cmd]) {
        delete state.hold[cmd];
        await new Promise((resolve) => { state.pending[cmd] = resolve; });
        delete state.pending[cmd];
      }
      if (state.errors[cmd]) {
        const reason = state.errors[cmd];
        delete state.errors[cmd];
        throw new Error(reason);
      }
      switch (cmd) {
        case "read_recovery": return state.recovery;
        case "write_recovery": state.recovery = args.draft; return;
        case "get_timeline": return JSON.parse(args.json);
        case "probe_media": return { duration_secs: 4, width: 540, height: 960, has_audio: true, video_codec: "h264" };
        case "open_project": return { path: state.nextPath || path, json: state.disk };
        case "accept_project": state.accepted.push(args.path); return;

        case "init_timeline_history":
          timeline = JSON.parse(args.json);
          return { timeline: structuredClone(timeline), can_undo: false, can_redo: false };
        case "apply_timeline_command": {
          const command = JSON.parse(args.command);
          if (command.op !== "set_title") throw new Error("意外的编辑命令 " + command.op);
          timeline.title = command.title;
          return { timeline: structuredClone(timeline), can_undo: true, can_redo: false };
        }
        case "save_project":
          state.disk = args.json;
          return path;
        case "validate_timeline":
          return { ok: true, errors: [], total_duration_secs: 4, shot_list: ["镜头一", "镜头二"] };
        case "choose_output": return "/work/out.mp4";
        case "plan_render": return ["ffmpeg", "-i", "a.mp4", args.output];
        case "render_timeline":
          if (args.confirm !== true) throw new Error("未确认渲染");
          return { success: true, output: args.output, width: 1080, height: 1920,
            has_audio: true, ffmpeg_exit_code: 0, duration_secs: 4 };
        case "plugin:app|version": return "0.1.0";
        default: throw new Error("未知命令 " + cmd);
      }
    },
  };
}

const { browser, url, close } = await openBrowser();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  let discard = true;
  page.on("dialog", (dialog) => discard ? dialog.accept() : dialog.dismiss());
  await page.evaluateOnNewDocument(installBridge);
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(url);
  const click = async (selector) => {
    if (selector === "#plan-btn") await page.click('[data-panel-target="export"]');
    const element = await page.waitForSelector(selector + ":not(:disabled)", { visible: true });
    await element.scrollIntoView();
    await element.click();
  };
  const fill = async (selector, value) => {
    if (selector === "#title-input") await page.click('[data-panel-target="project"]');
    await page.focus(selector);
    await page.keyboard.down("Control");
    await page.keyboard.press("a");
    await page.keyboard.up("Control");
    await page.keyboard.type(value);
    await page.keyboard.press("Tab");
  };
  const hold = (cmd) => page.evaluate((name) => { window.bridge.hold[name] = true; }, cmd);
  const pending = (cmd) => page.waitForFunction((name) => !!window.bridge.pending[name], {}, cmd);
  const release = (cmd) => page.evaluate((name) => window.bridge.pending[name](), cmd);
  const text = (selector, word) => page.waitForFunction(
    (sel, part) => document.querySelector(sel)?.textContent.includes(part), {}, selector, word,
  );
  const disk = () => page.evaluate(() => JSON.parse(window.bridge.disk));

  await click("#open-btn");
  await page.waitForSelector('[data-track-clip="2"]');
  await hold("write_recovery");
  await fill("#title-input", "Episode 1");
  await pending("write_recovery");
  await hold("save_project");
  await page.keyboard.down("Control");
  await page.keyboard.press("s");
  await page.keyboard.press("s");
  await page.keyboard.up("Control");
  await pending("save_project");
  await fill("#title-input", "Episode 2");
  await release("save_project");
  await page.waitForFunction(() => JSON.parse(window.bridge.disk).title === "Episode 1");
  assert.equal(await page.evaluate(() => window.bridge.saves), 1);
  await release("write_recovery");
  await page.waitForFunction(() => window.bridge.recovery &&
    JSON.parse(JSON.parse(window.bridge.recovery).json).title === "Episode 2");
  assert.equal(await page.$eval("#title-input", (el) => el.value), "Episode 2");
  const saved = await disk();
  assert.equal(saved.episode, 8);
  assert.equal(saved.gap_color, "#233445");
  assert.equal(saved.clips[0].in_point, 0.5);
  assert.equal(saved.clips[0].volume, 0.6);
  assert.equal(saved.clips[0].take, 2);
  assert.equal(saved.clips[1].muted, true);
  assert.deepEqual(saved.clips[2].title_style, { position: "top", font_size: 72 });
  await text("#save-status", "未保存");
  discard = false;
  await click("#new-btn");
  assert.equal(await page.$eval("#title-input", (el) => el.value), "Episode 2");
  discard = true;
  console.log("通过  历史回写保留扩展字段，保存中继续编辑与重复快捷键");

  await page.evaluate(() => { window.bridge.errors.save_project = "测试目录只读"; });
  await click("#save-btn");
  await text("body", "测试目录只读");
  assert.equal((await disk()).title, "Episode 1");
  assert.equal(await page.evaluate(() => JSON.parse(JSON.parse(window.bridge.recovery).json).title), "Episode 2");
  await click("#save-btn");
  await page.waitForFunction(() => JSON.parse(window.bridge.disk).title === "Episode 2");
  await page.waitForFunction(() => window.bridge.recovery === null);
  console.log("通过  自动备份延迟时保留后续编辑，保存失败不删副本，成功后清理");
  await click("#open-btn");
  await text("#save-status", "已保存");
  assert.equal(await page.$eval("#title-input", (el) => el.value), "Episode 2");
  console.log("通过  写入失败保留旧版，重试后重开工程");
  await page.waitForFunction(() => window.agentCutCanClose());
  await page.evaluate(() => { window.bridge.nextPath = "/work/另一个.json"; });
  await hold("open_project");
  await click("#open-btn");
  await pending("open_project");
  await fill("#title-input", "Keep editing");
  assert.equal(await page.evaluate(() => window.agentCutCanClose()), false);
  discard = false;
  await release("open_project");
  await page.waitForFunction(() => !window.bridge.pending.open_project);
  assert.deepEqual(await page.evaluate(() => window.bridge.accepted), ["/work/样片.json", "/work/样片.json"]);
  assert.equal(await page.$eval("#title-input", e => e.value), "Keep editing");
  discard = true;
  await click("#save-btn");
  await page.waitForFunction(() => window.agentCutCanClose());
  assert.equal((await disk()).title, "Keep editing");
  console.log("通过  取消打开保留原工程保存权限，关窗时核对未保存状态");

  await hold("plan_render");
  await click("#plan-btn");
  await pending("plan_render");
  await fill("#output-input", "/work/new.mp4");
  await release("plan_render");
  await page.waitForFunction(() => !window.bridge.pending.plan_render);
  assert.ok(await page.$eval("#render-btn", (el) => el.disabled));
  await click("#plan-btn");
  await hold("render_timeline");
  await click("#render-btn");
  await pending("render_timeline");
  await fill("#title-input", "Episode 3");
  await page.$eval("#render-btn", (el) => el.click());
  assert.equal(await page.evaluate(() => window.bridge.renders), 1);
  await release("render_timeline");
  await page.waitForFunction(() => !window.bridge.pending.render_timeline);
  await click("#plan-btn");
  await page.evaluate(() => { window.bridge.errors.render_timeline = "找不到素材 b.mp4"; });
  await click("#render-btn");
  await text("#render-result", "找不到素材 b.mp4");
  await click("#render-btn");
  await text("#render-result", "1080");
  assert.equal(await page.evaluate(() => window.bridge.renders), 3);
  assert.deepEqual(errors, []);
  console.log("通过  旧规划作废、渲染期间防重复、失败说明及重试");

  // 在没有后端的独立页面执行实际编辑代码，确保浏览器的撤销栈和分割逻辑可用。
  const local = await browser.newPage();
  local.setDefaultTimeout(5000);
  local.on("pageerror", (error) => errors.push(String(error)));
  local.on("dialog", (dialog) => dialog.accept());
  await local.setViewport({ width: 1000, height: 700 });
  await local.goto(url);
  await local.evaluate((json) => {
    const files = new DataTransfer();
    files.items.add(new File([json], "样片.json", { type: "application/json" }));
    const input = document.querySelector("#file-input");
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, JSON.stringify(saved));
  await local.waitForSelector('[data-track-clip="2"]');
  const pick = async (index) => {
    await local.focus(`[data-track-clip="${index}"]`);
    await local.keyboard.press("Enter");
    await local.waitForFunction((i) =>
      document.querySelector("#inspector-clip-select")?.selectedIndex === i, {}, index);
  };
  const value = (selector) => local.$eval(selector, (el) => el.value);
  const typeNumber = async (selector, n) => {
    await local.focus(selector);
    await local.keyboard.down("Control");
    await local.keyboard.press("a");
    await local.keyboard.up("Control");
    await local.keyboard.type(String(n));
    await local.keyboard.press("Tab");
  };
  await pick(1);
  assert.equal(await local.$eval('[data-inspector="muted"]', (el) => el.checked), true);
  await pick(0);
  await typeNumber("#inspector-in-point", 1.25);
  await typeNumber("#inspector-volume", 0.35);
  await local.click("#details-btn");
  await local.click('[data-split-clip="0"]');
  await local.waitForSelector('[data-track-clip="3"]');
  await pick(1);
  assert.equal(Number(await value("#inspector-in-point")), 2.25);
  assert.equal(Number(await value("#inspector-volume")), 0.35);
  await local.click("#undo-btn");
  await local.waitForSelector('[data-track-clip="3"]', { hidden: true });
  await pick(2);
  const summary = '[data-inspector="title-group"]';
  if (!(await local.$eval(summary, (el) => el.open))) await local.click(summary + " summary");
  await typeNumber("#inspector-title-size", 100);
  await local.click('[data-inspector="save-style"]');
  await pick(0);
  await pick(2);
  assert.equal(await value("#inspector-title-size"), "100");
  const geometry = await local.evaluate(() => {
    const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
    return {
      fits: document.documentElement.scrollWidth <= innerWidth,
      dock: rect("#track").bottom <= innerHeight,
      columns: rect(".stage").right <= rect(".panel-right").left,
    };
  });
  assert.deepEqual(geometry, { fits: true, dock: true, columns: true });
  assert.deepEqual(errors, []);
  console.log("通过  紧凑窗口、键盘选片、精剪分割延续入点与原声音量、撤销及花字");
} finally {
  await close();
}
