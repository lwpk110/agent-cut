// 解码实际媒体并读取画布像素，避免把占位图、固定缩略图或静音段误当成正确波形。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrowser } from "./browser.mjs";

const dir = mkdtempSync(join(tmpdir(), "agent-cut-mix-"));
const { browser, url, close } = await openBrowser();
try {
  const movie = join(dir, "scene.webm");
  const sound = join(dir, "voice.wav");
  const audio = ["-f", "lavfi", "-i", "sine=frequency=630:duration=5,adelay=1000"];
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...audio, sound]);
  execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i",
    "color=red:s=160x90:r=30:d=2[a];color=green:s=160x90:r=30:d=2[b];color=blue:s=160x90:r=30:d=2[c];[a][b][c]concat=n=3:v=1:a=0",
    ...audio, "-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libopus", movie]);
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("dialog", d => d.accept());
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(url);
  const open = async data => {
    await page.evaluate(project => {
      const dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(project)], "测试.json", { type: "application/json" }));
      const input = document.querySelector("#file-input");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, data);
    await page.waitForFunction(t => document.querySelector("#project-heading").textContent === t, {}, data.title);
  };
  const add = async (...files) => {
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click("#import-btn")]);
    await chooser.accept(files);
    await page.waitForFunction(() => !document.querySelector("#import-btn").disabled);
  };
  const seek = async x => {
    const r = await (await page.$("#time-ruler")).boundingBox();
    await page.mouse.click(r.x + x, r.y + 6);
  };
  const level = (i, x) => page.$eval(`[data-track-clip="${i}"] canvas`, (canvas, px) => {
    const rgba = canvas.getContext("2d").getImageData(px, 0, 1, canvas.height).data;
    return rgba.filter((v, n) => n % 4 === 3 && v > 0).length;
  }, x);
  await add(sound);
  await page.waitForSelector('[data-kind="audio"] .clip-wave');
  assert.equal(await level(4, 15), 1);
  assert.ok(await level(4, 100) > 4);
  await page.click('[data-mute-track="a1"]');
  await page.waitForSelector('[data-kind="audio"] .clip-wave[data-muted="true"]');
  assert.equal(await level(4, 100), 1);
  await page.click("#undo-btn");
  await page.waitForSelector('[data-kind="audio"] .clip-wave[data-muted="false"]');
  await page.click("#undo-btn");
  assert.equal(await page.$('[data-lane="a1"]'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem("agent-cut.recovery.v1")), null);
  console.log("通过  导入纯音频自动建轨，波形保留静音区、支持整轨静音和单步撤销");

  const project = {
    title: "同步合成", aspect: "16:9", fps: 30, episode: 20,
    tracks: [{ id: "v1", kind: "video" }, { id: "v2", kind: "video" },
      { id: "v3", kind: "video", visible: false }, { id: "a1", kind: "audio" }, { id: "t1", kind: "title" }],
    clips: [
      { src: "scene.webm", track: "v1", duration: 3, take: 12 },
      { src: "scene.webm", track: "v1", duration: 3, in_point: 3, volume: 0.8 },
      { src: "scene.webm", track: "v2", start: 1, in_point: 0.25, duration: 3, muted: true },
      { src: "scene.webm", track: "v3", duration: 4 },
      { src: "voice.wav", track: "a1", duration: 3, volume: 0.7 },
      { src: "voice.wav", track: "a1", duration: 3, in_point: 2, volume: 0.4 },
      { src: "", track: "t1", start: 2, duration: 1.5, caption: "同期" },
    ],
    transitions: [{ left: "clip-0", right: "clip-1", type: "cross-fade", duration: 1 },
      { left: "clip-4", right: "clip-5", type: "cross-fade", duration: 1 }],
    bgm: { src: "assets/music/carefree.mp3", volume: 0.15 },
    subtitles: [{ start: 2, end: 3, text: "重叠" }],
  };
  await open(project);
  await add(movie, sound);
  await page.waitForFunction(() => document.querySelectorAll("#track .clip-wave").length === 7);
  assert.equal(await level(0, 16), 1);
  assert.ok(await level(1, 16) > 3);
  await page.click("#waves-btn");
  await page.waitForSelector(".clip-wave", { hidden: true });
  await page.click("#waves-btn");
  await page.click("#zoom-in");
  await page.waitForFunction(() => document.querySelector("[data-track-clip] canvas")?.width === 288);
  assert.equal(await level(0, 65), 1);
  assert.ok(await level(0, 120) > 3);
  await page.click("#zoom-out");
  console.log("通过  真实视频原声、配乐、音轨波形，入点和缩放映射正确");

  await seek(120);
  await page.waitForFunction(() => {
    const nodes = [...document.querySelectorAll("#monitor-frame video[data-source]")];
    return nodes.length === 3 && nodes.every(el => !el.hidden && el.readyState >= 2 && !el.seeking);
  });
  const state = () => page.evaluate(() => {
    const read = sel => {
      const v = document.querySelector(sel);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(v, 0, 0);
      return { t: v.currentTime, gain: v.volume, muted: v.muted, opacity: v.style.opacity,
        pixel: Array.from(ctx.getImageData(30, 30, 1, 1).data).slice(0, 3) };
    };
    return [read("#monitor-transition video"), read("#preview-video"), read(".monitor-pip")];
  });
  const [prev, next, pip] = await state();
  assert.ok(Math.abs(prev.t - 2.5) < 0.02 && Math.abs(next.t - 3.5) < 0.02 && Math.abs(pip.t - 1.75) < 0.02);
  assert.ok(pip.pixel[0] > 200 && prev.pixel[1] > 100);
  assert.equal(next.opacity, "0.5");
  assert.deepEqual([prev.gain, next.gain, pip.muted], [0.5, 0.4, true]);
  assert.equal(await page.$eval("#monitor-titles", e => e.textContent), "同期");
  assert.equal(await page.$eval("#monitor-subtitles", e => e.textContent), "重叠");
  await page.click("#preview-play-btn");
  await page.waitForFunction(() => {
    const audios = [...document.querySelectorAll("audio.monitor-audio")];
    const [a, b] = audios;
    return audios.length === 2 && audios.every(n => !n.paused) &&
      Math.abs(a.volume / 0.7 + b.volume / 0.4 - 1) < 0.01 &&
      !document.querySelector(".monitor-music").paused;
  });
  await page.waitForFunction(() => Number(document.querySelector("#time-ruler").ariaValueNow) > 3.12);
  await page.click("#preview-stop-btn");
  await page.waitForFunction(() => {
    const pip = document.querySelector(".monitor-pip");
    return pip?.paused && pip.readyState >= 2 && !pip.seeking && document.querySelector("#preview-video").paused;
  });
  assert.equal(await page.$("#monitor-transition video"), null);
  assert.equal(await page.$("audio.monitor-audio"), null);
  assert.ok(await page.$eval(".monitor-pip", v => {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.drawImage(v, 0, 0);
    return v.currentTime > 2 && ctx.getImageData(15, 15, 1, 1).data[1] > 100;
  }));
  await seek(202);
  assert.equal(await page.$(".monitor-pip"), null);
  console.log("通过  视频转场、动态画中画、字幕花字、交叉混音、静音、隐藏轨、暂停与离场");

  await page.click('[data-mute-track="a1"]');
  await seek(120);
  await page.waitForFunction(() => document.querySelector("#recovery-status").textContent.includes("已备份"));
  await page.reload();
  await page.waitForSelector("#restore-recovery");
  await page.click("#restore-recovery");
  await page.waitForSelector('[data-mute-track="a1"][aria-pressed=true]');
  assert.equal(await page.$eval("#time-ruler", n => n.ariaValueNow), "2.5");
  assert.ok(await page.$eval("#save-status", n => n.textContent.includes("未保存")));
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem("agent-cut.recovery.v1")));
  assert.equal(JSON.parse(draft.json).episode, 20);
  assert.equal(JSON.parse(draft.json).clips[0].take, 12);
  assert.ok(!draft.json.includes("blob:"));
  await add(movie, sound);
  await page.waitForSelector(".clip-wave");
  assert.equal(await page.$eval("#time-ruler", n => n.ariaValueNow), "2.5");
  assert.equal(await page.$$eval("[data-track-clip]", list => list.length), 7);
  await page.click("#new-btn");
  assert.equal(await page.evaluate(() => localStorage.getItem("agent-cut.recovery.v1")), null);
  await page.reload();
  await page.waitForSelector("#time-ruler");
  assert.equal(await page.$("#recovery-dialog"), null);
  await page.evaluate(() => localStorage.setItem("agent-cut.recovery.v1", "{"));
  await page.reload();
  await page.waitForSelector("#discard-recovery");
  assert.equal(await page.evaluate(() => localStorage.getItem("agent-cut.recovery.v1")), "{");
  await page.click("#discard-recovery");
  await page.waitForSelector("#time-ruler");
  assert.equal(await page.evaluate(() => localStorage.getItem("agent-cut.recovery.v1")), null);
  assert.deepEqual(errors, []);
  console.log("通过  刷新恢复工程与播放头，保留扩展信息，重新关联素材、放弃副本与损坏保护");
} finally {
  await close();
  rmSync(dir, { recursive: true, force: true });
}
