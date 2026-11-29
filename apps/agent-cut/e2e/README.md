# 前端交互测试（无头浏览器）

`interaction.mjs` 用 puppeteer-core + 系统 Firefox（WebDriver BiDi 协议）
驱动 `vite preview` 的构建产物，真实点按拖拽、选 BGM、解码波形、
预览播放。跑法：

```bash
npm run build
npm run test:e2e
```

`timeline-format.mjs` 是项目文件格式（版本与未知字段）的纯函数
node 断言，直接 import `src/timeline.ts`，不用浏览器，跑法：

```bash
npm run test:timeline
```

## 为什么不用 Playwright

本机出口代理拦了浏览器下载 CDN：`cdn.playwright.dev` 与
`playwright.azureedge.net` 都返回 403，`npx playwright install chromium`
与 `--with-deps` 均失败；`dl.google.com` 同样 403；apt 的
`chromium-browser` 只是 snap 壳。`/opt/meta-chromium/chrome` 是 Muse
自带浏览器，有沙箱启动策略，直接调用会报
`Hatch WebGL domain policy is required for browser startup`，不能用。

可行的路是 Mozilla 直链：`download.mozilla.org` 放行，Firefox 161
的 tarball 能下载解压；但 Playwright 用 `-juggler-pipe` 启动 Firefox，
原生 Firefox 不认该参数，启动即退出。puppeteer-core 24 +
`protocol: "webDriverBiDi"` + `browser: "firefox"` 能驱动原生 Firefox，
实测通过。

## Firefox 放在哪

脚本按顺序找：环境变量 `AGENT_CUT_FIREFOX_BIN` →
`~/.cache/e2e/firefox/firefox` → `which firefox`。本机已在
`~/.cache/e2e/firefox/` 放了一份 Firefox 161（不在仓库里）。

## 测什么、不测什么

- 测：浏览器预览模式下的拖拽改时长、BGM 选择与署名、波形真实解码、
  预览播放推进。渲染按钮在预览模式下保持禁用，不测执行。
- 不测：Tauri 命令（validate/plan/render 需在 Tauri 应用内）、
  真机点按、移动端。那些仍需真机验证。
