// 使用分段纯色的真实视频，同时检查工程时间、源素材时间和实际解码的像素。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrowser } from "./browser.mjs";

const { browser, url, close } = await openBrowser();
const dir = mkdtempSync(join(tmpdir(), "agent-cut-precision-"));
try {
  const file = join(dir, "take.webm");
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i",
    "color=red:size=160x90:rate=30:duration=23[r];color=green:size=160x90:rate=30:duration=2[g];color=blue:size=160x90:rate=30:duration=5[b];[r][g][b]concat=n=3:v=1:a=0",
    "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", file]);
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(6000);
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(url);
  const project = {
    title: "精剪验收", fps: 30, aspect: "16:9",
    clips: [{ src: "take.webm", duration: 10, in_point: 20 }], transitions: [], subtitles: [],
  };
  async function open(t) {
    await page.evaluate(data => {
      const dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(data)], "精剪.json", { type: "application/json" }));
      const input = document.querySelector("#file-input");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, t);
    await page.waitForFunction(title => document.querySelector("#project-heading").textContent === title, {}, t.title);
  }
  await open(project);
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.click("#import-btn")]);
  await chooser.accept([file]);
  const cut = () => page.keyboard.press("s");
  const at = () => page.$eval("#time-ruler", el => Number(el.getAttribute("aria-valuenow")));
  const seek = async (x) => {
    const rect = await (await page.$("#time-ruler")).boundingBox();
    await page.mouse.click(rect.x + x, rect.y + 8);
  };
  const durations = () => page.$$eval("[data-clip][data-field=duration]", all => all.map(n => Number(n.value)));
  const position = (selector) => page.$eval(selector, node =>
    Math.round(node.getBoundingClientRect().left - document.querySelector("#time-ruler").getBoundingClientRect().left));
  const sourceAt = async (time, primary) => {
    await page.waitForFunction((seconds, channel) => {
      const video = document.querySelector("#preview-video");
      if (video.hidden || video.readyState < 2 || video.seeking || Math.abs(video.currentTime - seconds) > 0.03) return false;
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(video, 0, 0);
      const pixel = ctx.getImageData(30, 30, 1, 1).data;
      return pixel[channel] > 100 && pixel[(channel + 1) % 3] < 30 && pixel[(channel + 2) % 3] < 30;
    }, {}, time, primary);
  };
  await sourceAt(20, 0);
  await page.waitForSelector('[data-track-clip="0"].has-thumbnail');
  await seek(144);
  assert.equal(await at(), 3);
  await sourceAt(23, 1);
  await cut();
  assert.deepEqual(await durations(), [3, 7]);
  assert.equal(await page.$eval("#quick-split-btn", e => e.disabled), true);
  await cut();
  assert.deepEqual(await durations(), [3, 7]);
  const lane = await (await page.$('[data-track-clip="1"]')).boundingBox();
  await page.mouse.click(lane.x + 96, lane.y + 20);
  assert.equal(await at(), 5);
  await page.click("#quick-split-btn");
  assert.deepEqual(await durations(), [3, 2, 5]);
  await page.click('[data-track-clip="1"]');
  assert.equal(await at(), 4);
  await page.keyboard.press("Delete");
  assert.deepEqual(await durations(), [3, 5]);
  assert.equal(await at(), 3);
  assert.equal(await page.$eval("#inspector-in-point", e => Number(e.value)), 25);
  await sourceAt(25, 2);
  await page.click("#undo-btn");
  assert.deepEqual(await durations(), [3, 2, 5]);
  assert.equal(await page.$eval("#inspector-in-point", e => Number(e.value)), 23);
  await sourceAt(23, 1);
  await page.click("#redo-btn");
  assert.equal(await page.$eval("#inspector-in-point", e => Number(e.value)), 25);
  await sourceAt(25, 2);
  console.log("通过  连续分割、边界保护、删除、撤销与重做，源视频 20/23/25 秒颜色正确");

  await seek(120);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("#preview-video").currentTime > 25.05);
  await page.keyboard.press("Space");
  assert.equal(await page.$eval("#preview-video", node => node.paused), true);
  assert.ok(await at() >= 3 && await at() < 5);
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  assert.equal(await at(), 8);
  await sourceAt(29.967, 2);
  await page.keyboard.press("Home");
  for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowRight");
  assert.equal(await at(), 1);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await at(), 0.967);
  await page.click("#preview-frame-next-btn");
  assert.equal(await at(), 1);
  await page.click("#preview-frame-prev-btn");
  assert.equal(await at(), 0.967);
  await page.click("#zoom-in");
  assert.equal(await position("#playhead"), 93);
  assert.equal(await position('[data-track-clip="1"]'), 288);
  await seek(285);
  assert.equal(await at(), 3);
  await page.click("#snap-btn");
  await seek(285);
  assert.equal(await at(), 2.969);
  await page.click("#snap-btn");
  console.log("通过  回放跳过剪掉的源区间，逐帧、缩放和吸附位置正确");

  async function trim(delta, cancel = false) {
    const rect = await (await page.$('[data-handle="0"][data-edge="left"]')).boundingBox();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 5 });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  }
  await trim(96, true);
  assert.deepEqual(await durations(), [3, 5]);
  await trim(96);
  assert.deepEqual(await durations(), [2, 5]);
  assert.equal(await position('[data-track-clip="0"]'), 96);
  assert.equal(await position('[data-track-clip="1"]'), 288);
  await seek(48);
  assert.equal(await page.$eval("#preview-video", node => node.hidden), true);
  await page.click('[data-panel-target="project"]');
  await page.$eval("#gap-color-input", node => {
    node.value = "#223344";
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(await page.$eval("#monitor-frame", e => getComputedStyle(e).backgroundColor), "rgb(34, 51, 68)");
  await page.select("#aspect-select", "9:16");
  assert.ok(await page.$eval("#monitor-frame", e => Math.abs(e.clientWidth / e.clientHeight - 9 / 16) < 0.01));
  assert.equal(await page.$eval("#preview-video", e => getComputedStyle(e).objectFit), "cover");
  await page.select("#aspect-select", "16:9");
  await page.click('[data-panel-target="properties"]');
  await seek(144);
  await sourceAt(21.5, 0);
  // 画幅改动也是独立的可撤销操作。
  await page.click("#undo-btn");
  assert.equal(await page.$eval("#aspect-select", e => e.value), "9:16");
  await page.click("#undo-btn");
  assert.equal(await page.$eval("#aspect-select", e => e.value), "16:9");
  await page.click("#undo-btn");
  assert.equal(await page.$eval("#gap-color-input", e => e.value), "#000000");
  assert.deepEqual(await durations(), [2, 5]);
  await page.click("#undo-btn");
  assert.deepEqual(await durations(), [3, 5]);
  assert.equal(await position('[data-track-clip="0"]'), 0);
  await page.focus("#inspector-caption");
  await page.keyboard.type("ss");
  assert.deepEqual(await durations(), [3, 5]);
  console.log("通过  取消左裁剪、保持出点、主轨留白、单步撤销与输入框快捷键隔离");

  await page.click("#quick-delete-btn");
  await page.click("#quick-delete-btn");
  assert.deepEqual(await durations(), []);
  await page.click(".source-card.unused");
  await page.waitForSelector('[data-track-clip="0"].has-thumbnail');
  assert.deepEqual(await durations(), [30]);
  await sourceAt(0, 0);
  console.log("通过  删空时间线后重新使用视频，从原片开头恢复完整时长");

  await open({ ...project, title: "画中画与字幕",
    tracks: [{id:"v1",kind:"video"},{id:"v2",kind:"video"},{id:"t1",kind:"title"}],
    clips: [
      {src:"/sample/01.webp",duration:8,track:"v1"},
      {src:"/sample/02.webp",duration:2,track:"v2",start:2},
      {src:"",caption:"标题",duration:1,track:"t1",start:3},
    ], subtitles:[{start:3,end:4,text:"对白"}] });
  await page.$eval("#zoom", el => { el.value = "4"; el.dispatchEvent(new Event("input")); });
  assert.equal(await page.$(".source-card.unused"), null);
  await seek(156);
  await page.waitForSelector(".monitor-pip:not([hidden])");
  assert.equal(await page.$eval("#monitor-subtitles", e => e.textContent), "对白");
  assert.equal(await page.$eval("#monitor-titles", e => e.textContent), "标题");
  await seek(192);
  assert.equal(await page.$(".monitor-pip"), null);
  assert.equal(await page.$eval("#monitor-subtitles", e => e.textContent), "");
  assert.equal(await page.$eval("#monitor-titles", e => e.textContent), "");
  console.log("通过  叠加轨、花字及字幕按工程时间进入和退出");

  await page.evaluate(() => {
    const Original = window.Audio;
    window.audioNodes = [];
    window.Audio = function () {
      const audio = new Original();
      window.audioNodes.push(audio);
      return audio;
    };
  });
  await open({ ...project, title: "图片转场与配乐",
    clips: [{ src: "/sample/01.webp", duration: 3 }, { src: "/sample/02.webp", duration: 3 }],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: { src: "assets/music/carefree.mp3", volume: 0.4 } });
  await seek(132);
  await page.waitForFunction(() => {
    const previous = document.querySelector("#monitor-transition img");
    const next = document.querySelector("#preview-img");
    return previous.naturalWidth > 0 && previous.src.endsWith("01.webp") &&
      next.naturalWidth > 0 && next.src.endsWith("02.webp") && getComputedStyle(next).opacity === "0.5";
  });
  assert.equal(await page.$eval("#quick-split-btn", button => button.disabled), true);
  await seek(96);
  assert.equal(await page.$eval("#monitor-transition", node => node.hidden), true);
  await page.click("#preview-play-btn");
  await page.waitForFunction(() => window.audioNodes.length === 1 && !window.audioNodes[0].paused);
  await page.waitForFunction(() => Number(document.querySelector("#time-ruler").ariaValueNow) > 3.05);
  assert.equal(await page.evaluate(() => window.audioNodes.length), 1);
  assert.ok(await page.evaluate(() => {
    const audio = window.audioNodes[0];
    return audio.loop && !audio.paused && Math.abs(audio.volume - 0.4) < 0.01 && audio.currentTime > 2.75;
  }));
  await page.click("#preview-stop-btn");
  assert.ok(await page.evaluate(() => window.audioNodes[0].paused));
  assert.equal(await page.$eval("#preview-img", image => getComputedStyle(image).opacity), "1");
  console.log("通过  图片交叉淡化进度、转场边界保护、跨镜头配乐连续播放与暂停");
  assert.deepEqual(errors, []);
} finally {
  rmSync(dir, { recursive: true, force: true });
  await close();
}
