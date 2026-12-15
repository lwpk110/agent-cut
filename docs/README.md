# 文档总索引

**仓库是第一真相源。** 本仓库里的文档就是最新版本；本地 working 目录（`~/workspace/agent-cut-work/`）的同名文件是 staging 区，内容以仓库为准，改文档请改仓库里的版本再同步回本地，不要只改本地。

## 根目录

- [README.md](../README.md) — 项目定位、架构文字版、用户控制权原则、本地跑起来。
- [CHANGELOG.md](../CHANGELOG.md) — 变更日志（Keep a Changelog 格式），每个功能提交同步更新。
- [STATUS.md](../STATUS.md) — 本机验证状态与每轮功能的门禁记录。
- [CONTRIBUTING.md](../CONTRIBUTING.md) — 贡献指南与开发流程。
- [SECURITY.md](../SECURITY.md) — 安全政策与漏洞报告方式。

## docs/（本文档所在目录）

- [ARCHITECTURE.md](ARCHITECTURE.md) — 架构说明。
- [ADR-001 本地场景索引与整篇文案编排](decisions/ADR-001-local-scene-library.md) — 平台自动剪辑架构决策记录。
- [MCP-AUTOMATION.md](MCP-AUTOMATION.md) — 平台接入、素材库、语义选镜和百炼配音。
- [TIMELINE.md](TIMELINE.md) — 时间线模型参考：文件格式、轨道与片段、窗口与总时长定义、校验规则、空隙渲染、落点算法、转场。
- [MCP.md](MCP.md) — MCP 参考：八个工具、批量编辑 `edit_apply` 的操作表、紧凑摘要的字段与已知限制。
- [MOBILE.md](MOBILE.md) — 移动端（Android / iOS）接线现状：接线已写好，真机未验证。
- [RELEASE.md](RELEASE.md) — 发版流程：版本号、dev 预发布覆盖重打步骤、更新器。
- [README.md](README.md) — 本文件，文档总索引。
- [research/](research/) — 第三方项目研究结论与借鉴计划（见下）。
- [history/](history/) — 每功能一份的 PUSH 清单（见下）。

## docs/research/ — 研究文档

只读研读第三方开源项目后写的研究结论与开发计划，不含复制代码。

- [CONCAT-RESEARCH.md](research/CONCAT-RESEARCH.md) — Concat（jub0t/Concat，开源 CapCut 替代品，Rust，AGPL-3.0）研究结论：架构、关键模块、与 agent-cut 的差距对照、许可证结论。
- [CONCAT-PLAN.md](research/CONCAT-PLAN.md) — Concat 借鉴开发计划：P0/P1/P2 三档，每档 6 项，只借鉴思路、代码全部原创。
- [CLI-ANYTHING-RESEARCH.md](research/CLI-ANYTHING-RESEARCH.md) — CLI-Anything（HKUDS，Apache-2.0）研究结论：Agent 原生契约 H=(S,C,I,R,V,D)、harness 设计、Shotcut 实例。
- [CLI-ANYTHING-PLAN.md](research/CLI-ANYTHING-PLAN.md) — Agent 原生 CLI 任务清单 C0–C9：把 Concat 计划 P1-6 的一行升级成完整规格。

## docs/history/ — 功能清单（PUSH-01 至 PUSH-87）

每个功能一个提交、一份清单，记录改了什么、怎么验证的。按编号查：

- PUSH-01 至 PUSH-07 — 脚手架：Rust 核心、Tauri 骨架、LLM 配置、rea skill、媒体搜索、skill 体系、文档与 CI。
- PUSH-08 至 PUSH-14 — 生产级加固：fmt/clippy、边界测试、安全与贡献文档、CI 与发版占位、版本与 Dependabot、MCP 骨架、编辑器配置。
- PUSH-15 至 PUSH-21 — MCP 协议与渲染执行、时间轴前端、媒体索引接线。
- PUSH-22 至 PUSH-28 — 音乐库、拖拽与波形、发版对齐、BGM 选择器、无头 e2e、发版签名、移动端选片。
- PUSH-29 至 PUSH-36 — dev 预发布、音乐批次、macOS 回退、更新器插件与检查、手机文件复制到本地、单文件入库。
- PUSH-37 至 PUSH-41 — 加到时间线、Dependabot 升级、UI 深色重设计。
- PUSH-42 至 PUSH-51 — 片段移除/换位/复制/分割、转场时长、批量设置与缩放、微调与步进、更新器接通。
- PUSH-52 至 PUSH-57 — 字幕批量平移、更新器产物根因修复、批量缩放同步字幕、快照式撤销/重做、项目文件版本化、转场类型选择。
- PUSH-58 至 PUSH-62 — MCP 批量编辑与紧凑摘要、Android APK 进发版、命令模型进 core、Android SDK 包列表修复、MCP 改走 core 命令。
- PUSH-63 至 PUSH-67 — Android platform 包名次版本号、APK 上传路径修正、Tauri 历史命令层、core 命令补齐、前端 mutation 改走 core History。
- PUSH-68 — 整数 Tick 时间类型落地（P1-2 第一步：`Tick` 类型、换算与精确十进制显示，字段迁移是下一步）。
- PUSH-69 至 PUSH-72 — 整数时间收尾：Tick 进时间线字段、前端改整数毫秒、时长显示收尾、拖拽 / 微调 / 批量缩放改毫秒取整。
- PUSH-73 至 PUSH-77 — 多轨道时间线：core 模型、跨轨移动命令、前端按轨渲染与轨道区 UI、多轨道渲染分层、新增轨道入口。
- PUSH-78 至 PUSH-81 — 多轨道渲染收尾：叠加轨内转场 xfade、音频轨混音、标题轨标题卡、标题轨内转场 xfade。
- PUSH-82 至 PUSH-86 — 自由落点与自动换轨：片段显式 `start`、主轨空隙渲染、前端落点拖拽、`place_clip` 自动换轨命令、主轨落点。
- PUSH-87 至 PUSH-88 — 文档收尾：时间线模型与 MCP 参考（TIMELINE.md、MCP.md）、STATUS.md 分节与 ARCHITECTURE.md 刷新。

## 应用与测试

- [apps/agent-cut/README.md](../apps/agent-cut/README.md) — Tauri 2 应用：本地跑起来、开发与打包。
- [apps/agent-cut/e2e/README.md](../apps/agent-cut/e2e/README.md) — 前端交互测试（puppeteer-core + 系统 Firefox，WebDriver BiDi）。

## Skill（Agent 工作流）

- [skills/grill/SKILL.md](../skills/grill/SKILL.md) — 先问清楚再写代码。
- [skills/tdd/SKILL.md](../skills/tdd/SKILL.md) — 红绿重构，先写失败测试。
- [skills/rea/SKILL.md](../skills/rea/SKILL.md) — 逆向工程（clean-room，只解析用户自己的草稿）。
- [skills/video-edit/SKILL.md](../skills/video-edit/SKILL.md) — 视频剪辑：timeline JSON 格式与 FFmpeg 渲染。
- [skills/media-search/SKILL.md](../skills/media-search/SKILL.md) — 手机素材本地搜索，只读用户选中的文件。
- [skills/llm-config/SKILL.md](../skills/llm-config/SKILL.md) — 用户自配大模型（OpenAI 兼容）。

## 其他

- [assets/music/SOURCES.md](../assets/music/SOURCES.md) — 音乐库来源与署名（只收许可明确的音乐）。
