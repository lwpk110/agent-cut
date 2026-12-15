# 前端交互回归

在 `apps/agent-cut` 下执行。测试沿用项目的 `puppeteer-core`，需要本机已有可用的浏览器。`test:workflow` 需要可执行的 FFmpeg、libvpx 和 libopus 编码器，用于在临时目录生成 WebM 样片。浏览器脚本均通过 Vite 在本机临时端口预览生产构建，不占用开发服务器。

```bash
npm ci
npm run build
npm run test:timeline
export AGENT_CUT_CHROME_BIN=/usr/bin/google-chrome
npm run test:e2e
npm run test:workflow
```

使用支持 WebDriver BiDi 的 Firefox 时，取消设置 `AGENT_CUT_CHROME_BIN`，将 `AGENT_CUT_FIREFOX_BIN` 设为浏览器可执行文件路径。未指定路径时会尝试 `~/.cache/e2e/firefox/firefox` 和 PATH 中的 `firefox`。

## 各用例覆盖范围

- `timeline-format.mjs` 直接加载 `src/timeline.ts`，检查工程格式、字段往返、时间换算与校验。
- `preview-cache.mjs` 验证后台任务并发限制、播放优先、请求合并、失败重试、容量淘汰与换工程隔离。
- `interaction.mjs` 在纯浏览器模式下点按、拖动、编辑、撤销，检查 BGM 波形解码和工程预览。
- `project-workflow.mjs` 用可延迟的桌面桥接替身返回 Rust 格式的工程，复现保存中再次编辑、重复提交、自动备份迟到、旧规划迟到、写入和渲染失败后的重试。测试不触碰用户工程或调用真实 FFmpeg。
- `media-workflow.mjs` 用本地样例文件验证离线预览、文件导入、删除后复用、同名素材重新关联、窄屏布局和外部工程 URL 处理。
- `precision-workflow.mjs` 在浏览器解码分段纯色视频，读取像素和源时间，核对切分、删除、撤销、逐帧、缩放、吸附和左裁剪。另检查画幅、留白、标题、字幕、叠轨、图片转场和跨剪口的配乐播放。
- `composition-workflow.mjs` 用临时生成的 WebM、WAV 和内置配乐读取波形像素，检查静音段、素材入点、缩放和撤销。播放期间核对两段视频转场、第三路动态画中画、两路音频交叉淡化、字幕和标题。刷新后检查草稿、播放头、重新关联素材、原始扩展信息和损坏副本保护。测试无需网络。
- `dissolve-workflow.mjs` 生成黑白样片，在 25%、50%、75% 位置与同尺寸 FFmpeg xfade 逐像素对照，检查屏幕截图、倒拖、增益、双轨独立溶解和缩放。
- `proxy-workflow.mjs` 用桥接替身统计三轨的 Linux 代理请求，实际加载 JPEG 和 WebM，核对首段时长、提前预读、等待时保留画面、过期请求、跨段与重播。

在仓库根目录执行 `cargo test -p agent-cut-core exported_dissolve_keeps_both_shots_at_midpoint` 可检查实际 MP4 的溶解中点。测试分别统计亮、暗像素占比，避免把交叉淡化产生的均匀灰色误判为溶解。

在仓库根目录执行 `cargo test -p agent-cut-core exported_cut_skips_removed_source_frames` 可单独复核成片。测试需要 FFmpeg、libx264 和 ffprobe，验证 8 秒 MP4 剪口两侧相邻帧的颜色。没有 FFmpeg 或 ffprobe 时，Rust 侧的媒体测试会跳过实际渲染。

原生文件对话框和 WebView 播放还需要在 Tauri 中验证。在仓库根目录运行 `cargo test -p agent-cut-core -p agent-cut-mcp -p agent-cut` 可检查 Rust 侧的文件保护和渲染结果。运行前确认 PATH 中有 ffmpeg、ffprobe，以及平台所需的 Tauri 开发依赖。
