# agent-cut App（Tauri 2）

桌面 + 移动端同一套代码：Rust 后端 + React / TypeScript 前端。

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
