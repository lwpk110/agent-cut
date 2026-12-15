# agent-cut

Agent-native 视频编辑器：只做剪映的核心剪辑功能，不复制剪映的云端模型、模板库和版权音乐。

用户说一句话，Agent 生成剪辑结果。控制权始终在用户手里。

## 定位

- 核心剪辑：导入、裁剪、拼接、分割、变速、淡入淡出、交叉溶解、字幕、音乐混音、封面帧
- 不做：云端 AI 特效、模板商城、版权音乐库、自动发布
- 音乐来源只有两路：用户自己上传；收集的无版权 / 用户拥有版权的音乐。绝不复制剪映或其他 App 的音乐库
- 只本地导出，不上传、不发布，导出的文件去向由用户决定

## 平台通过 MCP 配音和剪辑

业务平台可通过 stdio 启动 `agent-cut-mcp --automation`，给 `produce_video` 提交文案、素材子目录和已有旁白。服务递归入库，在同一视频中分辨不同镜头，结合全文和前后句选镜，按旁白时长剪辑，加字幕、转场和可选配乐，交付 MP4 与可编辑工程。使用百炼配音时再加 `--bailian`，可复用系统音色、设计音色或已获授权的复刻音色。

在服务主机执行一次 `python3 scripts/install-vision.py` 并重启 MCP。固定素材池可先用 `index_media` 增量建库，之后按 `library_id` 调用 `match_media` 预览或 `produce_video` 成片。分数低于门槛时返回缺素材的句子，配音前停止。旧版 `compose_video` 仍支持直接传素材并按顺序剪辑。

参见 [平台接入指南](docs/MCP-AUTOMATION.md)、[Python stdio 示例](scripts/mcp-platform.py) 和 [ADR-001 本地场景索引与整篇文案编排](docs/decisions/ADR-001-local-scene-library.md)。

## 架构（文字版）

```
用户一句话 / 手动改 timeline.json
        |
        v
TypeScript 前端 + Agent 层（apps/agent-cut）
  - 调 Tauri 命令，不直接碰文件系统和渲染
  - 大模型配置：用户自配，OpenAI 兼容接口
        |
        v  Tauri IPC（默认拒绝，只开白名单命令）
        |
Rust 核心（crates/agent-cut-core）
  - timeline.rs：Timeline / Clip / Transition / Bgm / Subtitle，serde 序列化
  - render.rs：生成 ffmpeg 命令行的纯函数，不执行 ffmpeg
  - media.rs：本地媒体索引结构，扫描目录、ffprobe 信息
        |
        v  ffmpeg / ffprobe（系统已装的二进制，不重写编解码器）
        |
输出 mp4（本地）
```

打包：Tauri 2。一套 Rust + Web 前端代码，打包 Windows、macOS、Linux、Android、iOS 五端。
前端是原生 HTML/CSS/TypeScript（无框架）+ Vite，后端是 Rust。

## 用户控制权原则

1. `timeline.json` 是唯一事实来源。所有剪辑先写成 timeline，再渲染。
2. 原素材不动。任何版本都能重建或回退。
3. 交互式渲染须先展示分镜并获得确认。平台可在启动独立 MCP 进程时通过 `--automation` 预先授权工作区内的自动导出。
4. 只渲染，不发布。Agent 永远不自动上传、分享、发视频。
5. 随时能停、能改、能接管。用户可以直接改 `timeline.json` 再渲染。
6. 大模型和 key 由用户自己配，存在本地，不进代码、不进仓库。
7. 手机素材由用户自己搜、自己选。只读本地相册索引，绝不上传。

## 大模型：用户自己配

见 `config/llm.example.toml`。复制成 `config/llm.toml`（此文件不进仓库），填自己的 `base_url`、`model`，把 key 放在环境变量里。

支持：Codex、OpenAI 兼容接口、Ollama 等本地模型。换模型只改配置，不改代码。

## 手机素材

- 桌面：用户选本地文件夹，Rust 层做本地索引。
- 移动端（Tauri 2）：通过 Tauri mobile 插件走 Android MediaStore / iOS PhotoKit，用户在系统相册里选，App 只拿到用户选中的文件。
- 搜索只在本地做，索引只存本地，绝不上传。

## 音乐

- `assets/music/` 放用户上传的音乐和收集的无版权音乐。
- 渲染时 `bgm.volume` 默认 0.3，低于人声。
- 不要把剪映的版权音乐、付费模板放进来。

## 仓库结构

```
agent-cut/
  README.md
  Cargo.toml                  # workspace
  crates/agent-cut-core/      # Rust 核心：timeline / render / media
  apps/agent-cut/             # Tauri 2 应用：src-tauri + 原生 HTML/CSS/TS 前端（无框架）
  config/llm.example.toml     # 大模型配置示例（无真实 key）
  skills/                     # Agent skill：rea / grill / tdd / video-edit / media-search / llm-config
  docs/ARCHITECTURE.md
  docs/research/              # 第三方项目研究（Concat / CLI-Anything）
  docs/history/               # 每功能一份 PUSH 清单
  .github/workflows/ci.yml
```

## 本地跑起来

先装 Rust 工具链，再跑 Tauri。详细步骤见 `apps/agent-cut/README.md`。

原型参考：`~/workspace/custom-skills/video-edit/` 里的 Python `render.py` 和 `timeline-csjn-test.json`，timeline JSON 字段与本仓库 Rust 版保持兼容。

## 许可证

MIT
