// 以真实的本地文件检查缩略图、工程重开和离线行为，禁止把临时 URL 写进 JSON。
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { openBrowser } from "./browser.mjs";

const { browser, url, close } = await openBrowser();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  const external = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("request", (req) => {
    if (/^https?:/.test(req.url()) && !req.url().startsWith(url)) external.push(req.url());
  });
  page.on("dialog", (dialog) => dialog.accept());
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(url);
  await page.waitForFunction(() => document.querySelectorAll("#project-media img").length === 4 &&
    Array.from(document.querySelectorAll("#project-media img")).every(img => img.naturalWidth > 0));
  await page.click(".source-card:nth-child(2)");
  await page.waitForFunction(() => document.querySelector("#preview-img").naturalWidth > 0 &&
    document.querySelector("#preview-img").src.endsWith("/sample/02.webp"));
  assert.equal(await page.$eval("#inspector-clip-select", e => e.selectedIndex), 1);
  console.log("通过  离线示例、缩略图和选片同步");

  await page.click("#new-btn");
  await page.waitForFunction(() => document.querySelectorAll("[data-track-clip]").length === 0);
  assert.equal(await page.$eval("#aspect-select", e => e.value), "9:16");
  const importFiles = async (...files) => {
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click("#import-btn")]);
    await chooser.accept(files);
    await page.waitForFunction(() => document.querySelector("#import-btn").disabled === false);
  };
  const image = resolve("public/sample/01.webp");
  await importFiles(image, resolve("public/sample/02.webp"));
  await page.waitForFunction(() => document.querySelectorAll("[data-track-clip]").length === 2 &&
    document.querySelector("#preview-img").src.startsWith("blob:"));
  assert.equal(await page.$eval("#total-duration", e => e.textContent), "6 秒");
  assert.equal(await page.$eval("#quick-split-btn", e => e.disabled), true);
  const ruler = await (await page.$("#time-ruler")).boundingBox();
  await page.mouse.click(ruler.x + 216, ruler.y + 12);
  await page.click("#quick-split-btn");
  await page.waitForSelector('[data-track-clip="2"]');
  assert.equal(await page.$$eval(".source-card", els => els.length), 2);
  await page.click("#undo-btn");
  await page.waitForSelector('[data-track-clip="2"]', { hidden: true });
  console.log("通过  批量导入、自有素材预览、快速分割及撤销");

  // 捕获实际传给下载器的 Blob，无需读取浏览器下载目录。
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type.includes("json")) window.downloaded = blob.text();
      return create(blob);
    };
    HTMLAnchorElement.prototype.click = () => {};
  });
  await page.click('[data-panel-target="tools"]');
  await page.click("#download-btn");
  await page.waitForFunction(() => !!window.downloaded);
  const saved = await page.evaluate(async () => JSON.parse(await window.downloaded));
  assert.deepEqual(saved.clips.map(c => c.src), ["01.webp", "02.webp"]);
  const open = (timeline) => page.evaluate(project => {
    const dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify(project)], "旅行.json", { type: "application/json" }));
    const input = document.querySelector("#file-input");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, timeline);
  await page.click("#new-btn");
  await open(saved);
  await page.waitForFunction(() => document.querySelectorAll(".source-card").length === 2 &&
    !document.querySelector("#project-media img"));
  await importFiles(image);
  await page.waitForFunction(() => document.querySelector("#project-media img")?.naturalWidth > 0);
  assert.equal(await page.$$eval("[data-track-clip]", els => els.length), 2);
  assert.equal(await page.$eval("#total-duration", e => e.textContent), "6 秒");
  console.log("通过  JSON 只存文件名，重开后按文件名重新关联，不重复添加");

  await page.click("#quick-delete-btn");
  await page.waitForSelector(".source-card.unused");
  assert.equal(await page.$$eval(".source-card", cards => cards.length), 2);
  await page.click(".source-card.unused");
  await page.waitForSelector('[data-track-clip="1"].has-thumbnail');
  assert.equal(await page.$eval("#inspector-clip-select", e => e.selectedIndex), 1);
  assert.equal(await page.$eval("#total-duration", e => e.textContent), "6 秒");
  await page.click("#undo-btn");
  await page.waitForSelector(".source-card.unused");
  assert.equal(await page.$$eval("[data-track-clip]", nodes => nodes.length), 1);
  console.log("通过  删除后保留素材，重新追加到主轨及单步撤销");

  saved.clips[0].src = "https://media.invalid/untrusted.jpg";
  saved.clips[1].src = "//media.invalid/other.mp4";
  await open(saved);
  await page.waitForFunction(() => document.querySelector(".source-card")?.title.includes("media.invalid"));
  for (const width of [1000, 768, 390]) {
    await page.setViewport({ width, height: 740 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, `${width} 宽窗口横向溢出 ${overflow}px`);
  }
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log("通过  外部工程不触发远程请求，桌面和窄屏宽度可用");
} finally {
  await close();
}
