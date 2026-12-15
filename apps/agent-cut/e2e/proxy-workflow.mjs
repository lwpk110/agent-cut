// 桥接层只替换本地文件读取，WebM 的加载、播放、切段和 URL 释放均经过真实浏览器。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { openBrowser } from "./browser.mjs";

function setup(jpeg, webm) {
  Object.defineProperty(navigator, "userAgent", { value: "Linux" });
  const project = {
    title: "代理测试", aspect: "16:9", fps: 30,
    tracks: ["v1", "v2", "v3"].map(id => ({ id, kind: "video" })),
    clips: ["v1", "v2", "v3"].map((track, i) => ({
      id: "clip-" + i, src: "/test/shot.mp4", duration: 7, in_point: 0.5, track, muted: true,
    })),
    transitions: [], subtitles: [],
  };
  window.requests = [];
  window.__TAURI_INTERNALS__ = {
    convertFileSrc: path => path,
    async invoke(cmd, args) {
      switch (cmd) {
        case "read_recovery": return null;
        case "open_project": return { json: JSON.stringify(project), path: "/test/demo.json" };
        case "accept_project": return;
        case "get_timeline": return JSON.parse(args.json);
        case "init_timeline_history": return { timeline: JSON.parse(args.json), can_undo: false, can_redo: false };
        case "probe_media": return { duration_secs: 10, has_audio: false, width: 160, height: 90 };
        case "validate_timeline": return { ok: true, errors: [], total_duration_secs: 7, shot_list: [] };
        case "preview_segment": {
          if (!args.thumbnail) window.requests.push(args);
          if (window.blocked && !args.duration && !args.thumbnail) await window.blocked;
          return Uint8Array.from(atob(args.duration ? webm : jpeg), c => c.charCodeAt(0)).buffer;
        }
        default: throw Error("未模拟命令 " + cmd);
      }
    },
  };
}

const { browser, url, close } = await openBrowser();
try {
  const sample = (...args) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i",
    "color=white:s=160x90:d=3:r=24", ...args, "-"]).toString("base64");
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.evaluateOnNewDocument(setup, sample("-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe"),
    sample("-c:v", "libvpx", "-deadline", "realtime", "-f", "webm"));
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(url);
  const still = () => page.waitForFunction(() => {
    const nodes = [...document.querySelectorAll(".monitor-plane img")];
    return nodes.length === 3 && nodes.every(n => !n.hidden && n.naturalWidth);
  });
  const requests = () => page.evaluate(() => window.requests);
  const seek = async seconds => {
    const r = await (await page.$("#time-ruler")).boundingBox();
    await page.mouse.click(r.x + 48 * seconds, r.y + 6);
  };
  await page.click("#open-btn");
  await still();
  assert.equal((await requests()).length, 2);
  await page.evaluate(() => { window.blocked = new Promise(done => { window.unblock = done; }); });
  await seek(1);
  await page.waitForFunction(() => window.requests.length === 4);
  assert.equal(await page.$$eval('.monitor-plane[aria-hidden="true"] img:not([hidden])', nodes => nodes.length), 3);
  await seek(0);
  await still();
  await page.evaluate(() => window.unblock());
  assert.equal((await requests()).length, 4);
  assert.equal(await page.$('.monitor-plane[aria-hidden="true"]'), null);
  console.log("通过  定位合并重复画中画请求，等待时保留画面，回看命中缓存，迟到的帧被丢弃");

  const play = () => page.click("#preview-play-btn");
  await play();
  await page.waitForFunction(() => window.requests.filter(r => r.duration).length === 4);
  const videos = (await requests()).filter(r => r.duration);
  for (const pip of [false, true]) {
    assert.deepEqual(videos.filter(r => r.pip === pip).map(r => [r.start, r.duration]), [[0.5, 2], [2.5, 3]]);
  }
  await page.waitForFunction(() => Number(document.querySelector("#time-ruler").ariaValueNow) > 2.2);
  await page.waitForFunction(() => window.requests.filter(r => r.duration).length === 6);
  assert.equal(await page.$$eval(".monitor-plane video", nodes => nodes.filter(v => !v.paused && v.currentTime < 1).length), 3);
  const count = (await requests()).length;
  await page.click("#preview-stop-btn");
  await seek(0);
  await still();
  await play();
  await page.waitForFunction(() => Number(document.querySelector("#time-ruler").ariaValueNow) > 0.2);
  assert.equal((await requests()).length, count);
  assert.deepEqual(errors, []);
  console.log("通过  视频首段、独立预读、跨段及重播，三轨回放不重复调用 FFmpeg");
} finally {
  await close();
}
