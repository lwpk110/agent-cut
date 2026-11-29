# PUSH-23 — 前端体验升级：拖拽、波形、预览播放

功能名：时间轴拖拽改时长、波形显示、渲染前预览播放

commit message 建议：`feat(frontend): 时间轴拖拽改时长、波形显示与预览播放`

涉及文件：

- apps/agent-cut/src/main.ts — 新增三组功能：时间轴轨道（条块按 48px = 1 秒等比显示，拖右边缘改时长，0.1 秒步进，拖动中总时长/表格输入框/轨道宽度即时同步，松手重绘并自动重校验）；波形（Web Audio API 本地解码画 160 柱波形，优先解码当前 BGM，无 BGM 时可自选音频文件，解码失败降级占位条）；预览播放（按时间线顺序逐个播片段，视频直接播、图片按时长停留，显示当前片段序号/字幕/时长，转场只做顺序粗看）。
- apps/agent-cut/src/style.css — 新增轨道（.track / .clip-block / .clip-handle / .transition-mark）、波形画布（.wave-canvas）、预览舞台（.preview-stage）样式。
- apps/agent-cut/src-tauri/tauri.conf.json — CSP 加 `media-src 'self' asset: https://asset.localhost`，否则 `<video>` 播不了本地 asset 协议文件。（该文件也在 PUSH-24 里列出，内容以最终版为准。）
- STATUS.md — 追加 PUSH-23 一节（功能、验证、局限）。
- CHANGELOG.md — 新增条目与「已知未完成」更新。

不列入清单（不推）：PUSH-23 清单本身；`dist/`、`node_modules/`、`target/`。

验证：`npm run build`（tsc + vite）通过；`vite preview` 冒烟 index 与 JS 均返回 200，产物 JS 含拖拽/波形/预览关键字。

局限：无头环境下未真实点按拖拽与播放按钮，交互逻辑靠代码审查 + 构建验证；拖拽与播放需在真机 Tauri 应用里点按确认。timeline JSON 字段没动，渲染确认门没动，不联网、不上传。
