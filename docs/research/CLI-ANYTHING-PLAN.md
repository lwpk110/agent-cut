# CLI-Anything 计划：把 agent-cut 做成 Agent 原生 CLI

目标：把 Concat 计划 P1-6 里的一行“CLI（probe/render/api）”升级成一份完整规格与任务清单。CLI 名字：`agent-cut-cli`，Rust（clap）实现，直接调 core，不引入 Python 运行时。

方法论来源：CLI-Anything 的 7 阶段 SOP（HARNESS.md）照搬到我们自己身上——先写规格与测试计划，再写代码，最后写文档与发布。契约检查表：H = (S, C, I, R, V, D)，每项任务末尾都对一遍。

## 0. 分工：CLI 与 MCP 的关系（先定，再动手）

| 入口 | 面向谁 | 形态 | 命令来源 |
|---|---|---|---|
| **MCP 服务器**（已有 6 工具） | Muse 内的 Agent | stdio JSON-RPC | 调 core `dispatch()` |
| **`agent-cut-cli`**（新建） | 人、脚本、CI、其他 Agent | shell 子命令 / REPL | 调同一个 `dispatch()` |
| **Tauri 命令**（已有） | 桌面 GUI | IPC | 逐步改调 `dispatch()` |

- **命令语义只定义一次**：以 Concat P1-1 的 typed `Command` 为准；MCP 工具、CLI 子命令、Tauri 命令都只是传输层，语义（校验、拒绝理由、原子性）全部来自 core。
- MCP 现有 6 工具：`validate_timeline` / `plan_render` / `render` / `search_media` / `add_media_root` / `add_media_file`；Concat P0-5 再加 `edit_apply`（批处理）与 `timeline_read`（紧凑摘要）后是 8 个。CLI 的 `api` 模式复用这 8 个工具的语义（行协议 JSONL，不另起一套）。
- 发现入口统一：CLI 的 SKILL.md 由 clap 元数据自动生成（任务 C6），MCP 的工具描述与它同源，不手写两份。

## 1. 命令分组设计（规格，任务 C0 里定稿）

全局选项：`--json`（全部命令支持）、`--project <timeline.json>`、`--session <id>`、`--dry-run`（只校验不写盘）、`--confirm`（仅 render 用，继承现有确认门）。

| 组 | 命令（初版） | 说明 |
|---|---|---|
| `project` | `new` / `open` / `save` / `info` / `validate` | new 建空项目；info 打项目摘要；validate 即现有核心校验 |
| `timeline` | `show` / `add-clip` / `remove-clip` / `move-clip` / `duplicate-clip` / `split-clip` / `trim` / `nudge` / `set-duration` / `batch-set` / `batch-scale` | 与前端操作一一对应；`--at` 绝对定位优先于追加；重叠拒绝；严格拒绝规则不变 |
| `media` | `probe` / `import` / `list` / `search` / `check` / `add-root` / `add-file` | probe 是 ffprobe 摘要（时长/尺寸/编码）；import = 索引单个文件 |
| `subtitle` | `list` / `add` / `shift` / `scale` | shift 是 PUSH-52 的批量平移；scale 是 PUSH-54 的同步缩放 |
| `bgm` | `list` / `select` / `probe` | 8 首内置曲目 + 用户上传；只做元数据与选择，不解码音频（解码是前端 WebAudio 的事） |
| `transition` | `list` / `set-duration` / `set-type` | type 是 P0-4 的 cross-fade / fade-black / fade-white / wipe |
| `session` | `status` / `undo` / `redo` / `save` / `list` | 状态与撤销；undo/redo 语义与前端快照一致（PUSH-55） |
| `export` | `plan` / `render` / `presets` | plan 即现有渲染规划；render 走确认门，`--confirm` 显式传 |
| `preview`（P2） | `capture` / `latest` / `status` | 见任务 C8 |

输出约定：`--json` 时 stdout 只有一行 JSON：成功 `{"ok": true, "data": {...}}`，失败 `{"ok": false, "error": {"code": "<码>", "message": "<大白话>"}}` 并以非零码退出；人类模式输出表格/短句。错误必须大声明确，不静默、不猜测。

## 2. 任务清单

### C0. CLI 规格文档 + TEST.md 计划（1 天，P0 级，先做）

- **目标**：把 §1 的分组、输出约定、状态模型、会话文件格式、REPL 体验、错误码表写成一份 `docs/CLI.md`；同时写 `crates/agent-cut-cli/TEST.md` 的第一部分（测试清单与计划），再动手写代码。
- **做法**：按 CLI-Anything Phase 1–2 与 Phase 4 的顺序：先分析（core 现有 API 清单：timeline/media/render/render_exec 四模块）、再设计（命令组、JSON schema、退出码、会话文件 `~/.agent-cut/sessions/<id>.json` 的字段）、再写测试计划（单测 / E2E 原生 / E2E 真实后端 / 子进程测试四层，每层列出用例数）。
- **验证**：文档被评审一遍（对照 H=(S,C,I,R,V,D) 六项逐项打勾）；TEST.md 列出每层≥10 个用例。
- **依赖**：无。

### C1. CLI 骨架 + 只读命令（2 天，P0 级）

- **目标**：`crates/agent-cut-cli` 能跑起来；先只做不改文件的命令。
- **做法**：clap 搭骨架（`agent-cut-cli --help` 列出全部组；全局 `--json/--project/--session/--dry-run`）；实现 `project info/validate`、`timeline show`、`media probe/list/search`、`session status`；`--json` 与人类两种输出；`probe` 调 ffprobe，缺 ffprobe 时明确报错并给安装提示（不降级、不跳过）。
- **验证**：`cargo run -p agent-cut-cli -- --json project info --project <示例 timeline>` 输出合法 JSON；`probe` 对示例媒体输出时长/尺寸/编码；`--help` 每组都有说明；缺 ffprobe 时退出码非零且提示安装。
- **依赖**：C0。

### C2. 变更命令接 dispatch（2–3 天，P1 级）

- **目标**：timeline/media/subtitle/bgm/transition 各组变更命令全部走 core 的命令提交，CLI 层不直接改 timeline 对象。
- **做法**：等 Concat P1-1 的 typed `Command` + `dispatch()` 落地后，CLI 每个变更子命令只是“解析参数 → 构造 Command → dispatch → 按 `--json` 打印结果”；拒绝时原样透传 core 的大白话原因；`--dry-run` 时只跑校验不提交。
- **验证**：每条变更命令在示例时间线上跑通；非法输入（如越界字幕、重叠放置）被拒绝且 timeline 文件不变；`--dry-run` 不写盘；`--json` 输出结构与 C0 的 schema 一致。
- **依赖**：C0、Concat P1-1（typed Command）。许可证注意：只学 CLI-Anything 的“命令分组 + dispatch”模式，不抄 Shotcut 的 Python 实现。

### C3. `export render`（1 天，P1 级）

- **目标**：不用开窗口也能出片。
- **做法**：`export plan <timeline.json>` 输出渲染规划（复用 core render 规划）；`export render <timeline.json> <out.mp4>` 走 core render_exec 的 plan + 确认门，`--confirm` 不传则只打印规划并退出（不渲染）；渲染走真实 ffmpeg，缺 ffmpeg/ffprobe 时明确报错。
- **验证**：示例时间线 `plan` 输出与 MCP `plan_render` 一致；无 `--confirm` 时不产生输出文件；有 `--confirm` 时产出 mp4 且 ffprobe 校验时长正确。
- **依赖**：C2。

### C4. `api` 行协议模式（1–2 天，P1 级）

- **目标**：给其他 Agent/脚本一个机器入口，与 MCP 同语义。
- **做法**：`agent-cut-cli api`：stdin 读 JSON 行（`{"tool": "<名>", "args": {...}}`，工具名与 MCP 的 8 个一一对应），stdout 回 JSON 行；每行独立处理、互不干扰；错误行也回 JSON 不炸进程。
- **验证**：用 `validate_timeline` 与 `edit_apply` 各跑一轮往返；非法 JSON 行回错误 JSON 且进程继续；与 MCP stdio 测试共用同一批用例。
- **依赖**：C2、Concat P0-5（`edit_apply` + `timeline_read`）。

### C5. REPL（2 天，P1 级）

- **目标**：裸命令 `agent-cut-cli` 进入交互式 REPL；子命令模式照常工作。
- **做法**：学 CLI-Anything 的双模式（`invoke_without_command` 的 Rust 等价：无子命令时进 REPL）；REPL 用 rustyline（历史 + 补全雏形）+ 统一外观：启动 banner（含 SKILL.md 路径）、prompt 显示 `项目名 *`（`*` 表示已修改）、`help` 列命令组、`status` 显示会话状态、`undo`/`redo` 直通 core History；`--json` 在 REPL 里默认关闭、单条命令可用 `json <命令>` 切换。
- **验证**：无参启动进 REPL，`help` 列出全部组；一段交互（open → add-clip → undo → save）全程可用；Ctrl-C / `exit` 干净退出，未保存修改时提示。
- **依赖**：C2。许可证注意：REPL 外观设计抄 CLI-Anything 的 repl_skin *理念*，代码用 Rust 原创，不移植 Python。

### C6. SKILL.md 自动生成（1 天，P1 级）

- **目标**：CLI 的发现文档不用手写，改命令就自动更新。
- **做法**：build.rs 或 `agent-cut-cli skill` 子命令：从 clap 的命令元数据（命令、参数、说明、示例）生成 `skills/agent-cut-cli/SKILL.md`（YAML frontmatter `name: agent-cut-cli` + 正文：安装、命令组表、示例、Agent 指导：`--json`、退出码、绝对路径、优先 `--at` 绝对定位）；同时在二进制里内嵌一份，`agent-cut-cli skill --print` 可打印；CI 里加一步“生成后 diff 为空”，防止手改不同步。
- **验证**：新增一个子命令后重新生成，SKILL.md 自动出现该命令；CI 的 diff 检查能抓到不同步；Muse 侧读生成的 SKILL.md 能正确调用 CLI。
- **依赖**：C2（命令稳定后）。保留现有的 6 个手写工作流 skill 不动；生成的 SKILL.md 是发现入口，手写 skill 是工作流指南，两者分工。

### C7. 四层测试落地（贯穿 C1–C6，P1 级）

- **目标**：CLI 的测试达到 CLI-Anything 的纪律：先有计划、再有代码；真实后端必跑；测已安装的二进制。
- **做法**（对应 C0 的 TEST.md 计划）：
  1. 单测：clap 参数解析、JSON 输出结构、错误码表、会话文件读写与锁；
  2. E2E（原生）：CLI 生成/修改的 timeline.json 合法，加载后字段齐全，版本号与未知字段规则（P0-3）成立；
  3. E2E（真实后端）：`export render` 在示例时间线上产出真实 mp4，ffprobe 校验时长/编码，打印产物路径；缺 ffmpeg 时测试失败（不跳过）；
  4. 子进程测试：对 `cargo install` 后的二进制跑完整流程（new → import → add-clip → render → 校验产物），从任意目录都能跑。
- **验证**：TEST.md 第二部分贴出完整通过记录；四层全部有覆盖；CI 跑全套。
- **依赖**：C0（计划先行）。许可证注意：测试写法学 HARNESS.md 的四层结构，不抄其 Python 测试代码。

### C8. `preview` 命令组（P2，1–2 天）

- **目标**：Agent 不用开 GUI 也能“看见”剪辑结果。
- **做法**：学 CLI-Anything 的 preview 契约但用我们自己的格式：`preview capture`（低分辨率渲染 + 若干采样帧 + `summary.json`，存 `~/.agent-cut/previews/<hash>/`）；`preview latest`（返回最新 bundle，不重新渲染）；`preview status`（便宜的状态探针，含紧凑摘要，不读全量历史）；生产者（CLI）与消费者（人看图）分离，不截屏 GUI。
- **验证**：capture 产出的 bundle 含视频 + 帧 + summary；latest 不重复渲染；status 一次调用即知最新状态。
- **依赖**：C3。P2 级，不堵 P1。

### C9. 发布：CLI 随安装包走（P1 末，半天）

- **目标**：用户装一次就有 CLI。
- **做法**：release 工作流加一步：把 `agent-cut-cli` 二进制打进 v0.1.0-dev 产物（与 Tauri 安装包并列，另加 `cargo install --path crates/agent-cut-cli` 说明）；`--version` 与应用版本号一致；`docs/CLI.md` 随版本更新。
- **验证**：从 Release 下载的 CLI 能跑 `--help` 与 `project info`；版本号与应用一致。
- **依赖**：C1–C7。注意：不走 PyPI、不做 CLI-Hub 式注册表——单一应用不需要 hub。

## 3. 执行顺序与依赖图

```
C0 规格+测试计划 ──→ C1 骨架+只读命令 ──→ C2 变更命令（需 Concat P1-1）
                                              ├─→ C3 export render
                                              ├─→ C4 api 行协议（需 Concat P0-5）
                                              └─→ C5 REPL
C6 SKILL.md 生成（C2 命令稳定后）     C7 四层测试（贯穿全程，C0 先写计划）
C8 preview（P2）                      C9 发布（最后）
```

- 与 Concat 计划的衔接：P0-5（MCP `edit_apply` + `timeline_read`）是 C4 的前提；P1-1（typed Command + dispatch）是 C2 的前提；P1-2（整数 Tick）让 CLI 的时间参数不再有浮点噪音；P0-3（项目文件版本化）让 CLI 读写 timeline.json 有版本纪律。
- 每一项一个 PUSH，按 agent-cut 的规矩提交推送；C0 的文档先行，不写代码也算一 PUSH。

## 4. 不做的事

- 不做 CLI-Anything 式的**生成器**（不给别的软件包壳，不读别的软件源码生成 CLI）。
- 不引入 Python 运行时、不做 PyPI 发布、不建 CLI-Hub 式注册表。
- 不把 GUI 的预览播放逻辑搬进 CLI（预览只做渲染产物，不做实时播放）。
- 不改 render 的确认门：`export render` 无 `--confirm` 时绝不写出文件。
- 不复制 Shotcut/Kdenlive 的 Python 代码；Rust 全部原创，只借鉴结构与纪律。
