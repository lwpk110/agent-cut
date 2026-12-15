// 直接管理预览服务器，避免 npm 子进程残留或多个工作区共用 4173 端口。
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { preview } from "vite";

function findFirefox() {
  const cached = join(homedir(), ".cache", "e2e", "firefox", "firefox");
  if (existsSync(cached)) return cached;
  try {
    return execFileSync("which", ["firefox"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("请设置 AGENT_CUT_FIREFOX_BIN 或 AGENT_CUT_CHROME_BIN 指向本机浏览器");
  }
}

export async function openBrowser() {
  const chrome = process.env.AGENT_CUT_CHROME_BIN;
  const executablePath = chrome || process.env.AGENT_CUT_FIREFOX_BIN || findFirefox();
  console.log(`浏览器 ${executablePath}`);
  const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  const closeServer = () => new Promise((resolve) => server.httpServer.close(resolve));
  try {
    const browser = await puppeteer.launch({
      browser: chrome ? "chrome" : "firefox",
      executablePath,
      headless: true,
    });
    return {
      browser, url,
      async close() {
        try { await browser.close(); } finally { await closeServer(); }
      },
    };
  } catch (error) {
    await closeServer();
    throw error;
  }
}
