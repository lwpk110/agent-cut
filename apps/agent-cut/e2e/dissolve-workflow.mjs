// 用黑白两镜检查输出像素，普通透明度交叉淡化只会产生灰色，不能通过此测试。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrowser } from "./browser.mjs";

const { browser, url, close } = await openBrowser();
const dir = mkdtempSync(join(tmpdir(), "agent-cut-dissolve-"));
const ffmpeg = (args, input) => execFileSync("ffmpeg", ["-v", "error", "-nostdin", ...args], {
  input, maxBuffer: 16 * 1024 * 1024,
});
try {
  const movie = join(dir, "contrast.webm");
  const white = join(dir, "light.png");
  ffmpeg(["-f", "lavfi", "-i", "color=black:s=160x90:r=30:d=2[a];color=white:s=160x90:r=30:d=2[b];[a][b]concat=n=2:v=1:a=0",
    "-f", "lavfi", "-i", "sine=d=4", "-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libopus", movie]);
  ffmpeg(["-f", "lavfi", "-i", "color=white:s=160x90", "-frames:v", "1", white]);
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(6000);
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(url);
  const pair = (track, src) => [
    { src: "contrast.webm", duration: 2, track },
    { src, duration: 2, track, in_point: src === "contrast.webm" ? 2 : 0 },
  ];
  const transition = i => ({ left: "clip-" + i, right: "clip-" + (i + 1), type: "dissolve", duration: 1 });
  async function open(project, ...files) {
    await page.evaluate(data => {
      const dt = new DataTransfer();
      dt.items.add(new File([JSON.stringify(data)], "溶解.json", { type: "application/json" }));
      const input = document.querySelector("#file-input");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, { fps: 30, aspect: "16:9", subtitles: [], ...project });
    await page.waitForFunction(t => document.querySelector("#project-heading").textContent === t, {}, project.title);
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click("#import-btn")]);
    await chooser.accept(files);
    await page.waitForFunction(() => !document.querySelector("#import-btn").disabled && document.querySelector("#preview-video").readyState >= 2);
  }
  async function seek(seconds) {
    const r = await (await page.$("#time-ruler")).boundingBox();
    await page.mouse.click(r.x + 48 * seconds, r.y + 6);
    await page.waitForFunction(t => Number(document.querySelector("#time-ruler").ariaValueNow) === t &&
      [...document.querySelectorAll(".monitor-plane video")].every(n => !n.hidden && !n.seeking && n.readyState >= 2),
      {}, seconds);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  async function pixels(selector = ".monitor-dissolve") {
    const data = await page.$eval(selector, canvas => {
      const { width, height } = canvas;
      const rgba = canvas.getContext("2d").getImageData(0, 0, width, height).data;
      let alpha = "";
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] && (rgba[i + 3] !== 255 || rgba[i] < 240)) throw Error("溶解出现半透明或非白色像素");
        alpha += rgba[i + 3] ? "1" : "0";
      }
      return { width, height, alpha };
    });
    return { ...data, share: (data.alpha.split("1").length - 1) / data.alpha.length };
  }
  await open({
    title: "溶解对照", clips: pair("v1", "contrast.webm"), transitions: [transition(0)],
    subtitles: [{ start: 1.2, end: 1.8, text: "叠加字幕" }],
  }, movie);
  await seek(1);
  const { width, height, share } = await pixels();
  assert.equal(share, 0);
  // 对齐监视器分辨率，按坐标和时间点对比 FFmpeg xfade 的黑白输出。
  const w = width + width % 2, h = height + height % 2;
  const input = color => ["-f", "lavfi", "-i", `color=${color}:s=${w}x${h}:r=4:d=2,format=gray`];
  const reference = ffmpeg([...input("black"), ...input("white"), "-filter_complex",
    "xfade=transition=dissolve:duration=1:offset=1", "-pix_fmt", "gray", "-f", "rawvideo", "-"]);
  const samples = [];
  for (const step of [1, 2, 3]) {
    await seek(1 + step / 4);
    const frame = await pixels();
    assert.ok(Math.abs(frame.share - step / 4) < 0.02);
    let mismatch = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const expected = reference[(4 + step) * w * h + y * w + x] > 128;
        if (expected !== (frame.alpha[y * width + x] === "1")) mismatch++;
        if (step > 1 && samples.at(-1)[y * width + x] === "1") assert.equal(frame.alpha[y * width + x], "1");
      }
    }
    const agreement = 1 - mismatch / (width * height);
    assert.ok(agreement > 0.98, "与 FFmpeg 溶解像素差异过大 " + agreement);
    console.log(`溶解 ${step * 25}%  新镜头占比 ${(frame.share * 100).toFixed(2)}%  同尺寸 FFmpeg 一致率 ${(agreement * 100).toFixed(2)}%`);
    samples.push(frame.alpha);
  }
  await seek(1.5);
  assert.ok((await pixels()).alpha === samples[1], "倒拖应恢复同一组像素");
  assert.equal(await page.$eval("#monitor-subtitles", n => n.textContent), "叠加字幕");
  assert.deepEqual(await page.$$eval(".monitor-plane video", nodes => nodes.map(n => n.volume)), [0.5, 0.5]);
  const rect = await (await page.$("#monitor-frame")).boundingBox();
  const screenshot = await page.screenshot({ clip: { x: Math.ceil(rect.x) + 2, y: Math.ceil(rect.y) + 2,
    width: Math.floor(rect.width) - 4, height: Math.floor(rect.height / 2) } });
  const gray = ffmpeg(["-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "gray", "-"], screenshot);
  for (const count of [gray.filter(p => p < 16).length, gray.filter(p => p > 239).length]) {
    assert.ok(Math.abs(count / gray.length - 0.5) < 0.025, "中点画面应同时出现黑白像素");
  }
  await page.click("#preview-play-btn");
  await page.waitForFunction(() => Number(document.querySelector("#time-ruler").ariaValueNow) > 1.65);
  assert.ok((await pixels()).share > 0.6);
  await page.waitForFunction(() => !document.querySelector(".monitor-dissolve"));
  await page.click("#preview-stop-btn");
  assert.equal(await page.$eval("#preview-video", n => n.style.opacity), "1");
  assert.equal(await page.$("#monitor-transition video"), null);
  console.log("通过  溶解起止帧、像素单调性、倒拖、屏幕截图黑白占比、字幕和音量");

  await open({
    title: "双轨溶解", aspect: "9:16",
    tracks: [{ id: "v1", kind: "video" }, { id: "v2", kind: "video" }],
    clips: [...pair("v1", "light.png"), ...pair("v2", "contrast.webm")],
    transitions: [transition(0), transition(2)],
  }, movie, white);
  await seek(1.5);
  const base = ".monitor-base + .monitor-dissolve", pip = ".monitor-pip + .monitor-dissolve";
  assert.ok(Math.abs((await pixels(base)).share - 0.5) < 0.02);
  assert.ok(Math.abs((await pixels(pip)).share - 0.5) < 0.02);
  const before = (await pixels(base)).width;
  await page.setViewport({ width: 1440, height: 1000 });
  await page.waitForFunction((sel, old) => document.querySelector(sel)?.width !== old, {}, base, before);
  const large = await pixels(base);
  assert.ok(large.height > large.width && Math.abs(large.share - 0.5) < 0.02);
  assert.ok(Math.abs((await pixels(pip)).width * 2 - large.width) <= 1);
  await seek(0.5);
  assert.equal(await page.$(".monitor-dissolve"), null);
  assert.deepEqual(errors, []);
  console.log("通过  竖屏主轨图片和画中画视频独立溶解、缩放和离场清理");
} finally {
  await close();
  rmSync(dir, { recursive: true, force: true });
}
