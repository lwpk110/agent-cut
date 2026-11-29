# PUSH-26 — 无头交互验证（拖拽 / BGM 波形 / 预览播放）

功能名：puppeteer-core + 系统 Firefox 无头驱动 vite preview，真实点按验证三组交互

commit message 建议：`test(e2e): 无头交互验证拖拽、波形与预览播放`

涉及文件：

- apps/agent-cut/e2e/interaction.mjs — 交互测试脚本（`npm run test:e2e`）：启动 vite preview，puppeteer-core + Firefox（WebDriver BiDi）依次验证加载示例时间线、拖第一个片段手柄 +48px（总时长 10.5 → 11.5 秒、表格时长框同步为 4）、点 CC BY 曲目（署名行出现、信息区 BGM 更新）、点「解码当前 BGM」（波形状态 30.0 秒 · 44100 Hz、画布非白像素 >100）、点预览播放（推进到第 2/4 片段后播完）。6 项断言，退出码 0 为全部通过。
- apps/agent-cut/e2e/README.md — 环境说明：为什么不用 Playwright（出口代理 403、`/opt/meta-chromium` 有沙箱启动策略、原生 Firefox 不认 `-juggler-pipe`）、Firefox 放在哪、测什么与不测什么、vite preview 只绑 `[::1]` 须用 localhost。
- apps/agent-cut/package.json — 新增 dev 依赖 `puppeteer-core@24` 与脚本 `test:e2e`。
- apps/agent-cut/package-lock.json — 随上条同步更新。
- CHANGELOG.md — 新增无头交互测试条目，「已知未完成」更新（无头验证已通过，真机点按仍待补做）。
- STATUS.md — 追加 PUSH-26 一节（环境摸索、6/6 结果、两个已修的坑）。

不列入清单（不推）：PUSH-26 清单本身；`dist/`、`node_modules/`、`target/`、`out/`；`~/.cache/e2e/firefox/`（本机测试用 Firefox，不在仓库里）。

验证：`npm run build` 通过；`npm run test:e2e` 6/6 通过（Firefox 161，2026-11-28 实测）。仍是浏览器预览模式：Tauri 命令与真机点按未测，见 e2e/README.md。
