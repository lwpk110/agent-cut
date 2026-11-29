# agent-cut App（Tauri 2）

桌面 + 移动端同一套代码：Rust 后端 + 原生 HTML / CSS / TypeScript 前端（无框架）。

## 前端（时间轴界面，最小可用版）

原生 HTML / CSS / TypeScript，不引入框架，不联网、不加载外部资源。
入口 `src/main.ts`，样式 `src/style.css`，时间线类型与本地校验在 `src/timeline.ts`。

- 加载：选择本地 `timeline.json`，或点「加载《长生纪年》测试时间线」用内置示例。
- 编辑：标题 / 画幅 / 帧率、片段的时长与字幕 caption、字幕的起止时间与文本；改完总时长即时更新。
- 校验：调 Tauri 命令 `validate_timeline`，显示通过 / 失败、错误列表与分镜清单。
- 规划：调 Tauri 命令 `plan_render`，只读显示 ffmpeg 参数预览，不执行渲染。
- 浏览器里直接打开（无 Tauri）时：界面提示「浏览器预览」，校验改用本地同规则实现，
  ffmpeg 预览需在 Tauri 应用内查看；编辑与下载 timeline.json 不受影响。

```bash
cd apps/agent-cut
npm install
npm run build   # tsc + vite build，产物在 dist/
npm run dev     # http://localhost:1420
```

## 本地跑起来

先装 Rust 工具链，再装 Node：

```bash
# Rust（https://rustup.rs）
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# 然后重新打开终端
rustc --version
cargo --version

# 前端依赖
cd apps/agent-cut
npm install
```

桌面开发：

```bash
npm run tauri dev
```

桌面打包：

```bash
npm run tauri build
```

移动端（先在桌面跑通再做）：

```bash
# Android：需要 Android Studio / SDK
npm run tauri android init
npm run tauri android dev

# iOS：仅 macOS
npm run tauri ios init
npm run tauri ios dev
```

## 权限模型

`src-tauri/capabilities/default.json` 默认拒绝一切，只放行窗口本身。
前端只能调三个 Tauri 命令：`get_timeline`、`validate_timeline`、`plan_render`，
全部是纯校验和规划，不执行渲染、不联网、不上传。

要加文件选择、相册访问等能力时，另开一个 capability 文件显式声明，
不要改 default.json 把所有权限一次性打开。

## 前端只调 Tauri 命令

`src/main.ts` 是入口占位，真正的编辑器 UI 在此基础上做：
时间轴视图、分镜清单、音乐选择器，全部只调上面三个命令。
渲染执行是用户点“确认渲染”之后的独立步骤，不在前端自动触发。
