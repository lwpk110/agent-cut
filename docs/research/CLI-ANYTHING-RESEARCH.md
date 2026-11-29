# CLI-Anything 研究结论

研究对象：[HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything) —— 香港大学 HKUDS 实验室（Data Intelligence Lab），口号 "Making ALL Software Agent-Native"。
研究方式：只读 clone 到 `~/workspace/cli-anything-research/`（2026-11-29，commit `34f5195`），读 README、HARNESS.md、Shotcut/Kdenlive/VideoCaptioner 三个视频类 harness、skills/ 下的 SKILL.md、`registry.json`、arXiv:2606.03854 摘要与评述；未构建、未运行、未复制任何代码。
研究目的：为 agent-cut（MIT，Rust 核心 + TypeScript 前端 + Tauri 2，56 个提交）找可吸收的理念精华。

## 1. CLI-Anything 是什么

- 一句话：**把现成软件变成 Agent 能直接用的命令行 harness**，再用 CLI-Hub（注册表 + 包管理器）分发。它不是给 Agent 写一个新软件，而是给已有软件加一层“Agent 原生接口”。
- 规模：67,673 stars，893 个提交，79 个 harness（`registry.json`），最新发布 v0.4.0（2026-06-25）；技术报告 arXiv:2606.03854《CLI-Anything: Towards Agent-Native Computer Use》（Yuhao Yang, Tianyu Fan, Chao Huang，2026-06-02）。
- 它是两个东西，容易混淆：
  1. **生成器**：一套给编程 Agent 用的 skill/plugin（核心是 `cli-anything-plugin/HARNESS.md` 这份 SOP），Agent 读目标软件源码，按 7 个阶段写出一个 Python/Click CLI harness，含测试与文档。
  2. **CLI-Hub**：已建好 harness 的注册表与安装器（`pip install cli-anything-hub`，`cli-hub install <name>`），网站 clianything.cc；79 个官方 CLI + 第三方公开 CLI（`public_registry.json`）。

## 2. 核心论点：GUI Agent 是范式错误

技术报告的论点（摘要原意）：当前 computer-use Agent 的主流做法是 GUI Agent——截屏、找按钮、算坐标、模拟点击。这“根本上与 Agent 的能力错位”：像素级交互脆弱、依赖时序、坐标随界面改动而失效；它逼 Agent 模仿人类的感知局限，而不是发挥 Agent 在结构化数据处理与程序化控制上的长处。

CLI-Anything 的回答：**不要把 Agent 训练得更会看屏幕，要把软件改造成 Agent 天生会用的样子**——结构化命令、显式状态表示、确定性反馈。harness 保留软件的全部功能，只换一层接口。

这对 agent-cut 的意义是直接的：我们从一开始就没走“截屏点按钮”的路（Tauri 应用 + MCP + timeline.json），CLI-Anything 给这条路提供了一个可对照的完整方法论。

## 3. 核心机制：Agent 原生契约 H = (S, C, I, R, V, D)

技术报告把每个 harness 形式化为一个六元组契约：

| 分量 | 含义 | Shotcut harness 的做法 |
|---|---|---|
| **S — State（显式状态）** | 项目文件 + 会话持久化 + 撤销历史 | MLT XML 是项目文件；`~/.shotcut-cli/sessions/*.json` 存会话元数据；快照式撤销（上限 50） |
| **C — Commands（类型化命令）** | 按领域分组的命令 | 8 个组：project / timeline / filter / media / export / transition / composite / session，另有 preview 组 |
| **I — Inspection（检查）** | 返回 JSON 状态或 schema 的只读接口 | `project info`、`timeline show`、`session status`、`media probe`、`preview live status` |
| **R — Rendering（真实渲染）** | 渲染/导出交给真实后端 | 生成合法 MLT XML → `melt` / ffmpeg 渲染；绝不用 Python 重写渲染 |
| **V — Verification（验证）** | 单测 + 真实后端 E2E，验证产物 | 四层测试（见 §6），验证 magic bytes、像素、音频 RMS |
| **D — Discovery（发现）** | 元数据与安装路径 | `--help` 自发现 + 自动生成的 SKILL.md + 注册表条目 |

## 4. Harness 设计要点（HARNESS.md，7 阶段 SOP）

### 4.1 七阶段流水线

1. **分析**：找后端引擎（如 Shotcut 的 MLT）、把 GUI 动作映射到 API、摸清数据模型（项目文件格式）、找已有的 CLI 工具、梳理命令/撤销系统。
2. **设计**：定交互模型（REPL / 子命令 / 两者都要，推荐两者）、按领域分命令组、设计状态模型（什么要持久化、存哪、怎么序列化）、定输出格式（人类可读 + `--json`）。
3. **实现**：先做数据层（直接读写原生项目文件），再加 probe/info 命令（先查后改），再加变更命令（一个逻辑操作一个命令），再接后端（`utils/<软件>_backend.py` 包真实软件 CLI），再做渲染/导出，最后做会话管理与 REPL。
4. **计划测试**：写代码之前先写 `TEST.md`（第一部分）：测试清单、单测计划、E2E 计划、真实工作流场景。
5. **写测试**：按计划写四层测试（见 §6）。
6. **写文档**：`TEST.md` 追加实测结果（第二部分）；6.5 阶段生成 SKILL.md。
7. **发布**：PEP 420 命名空间包（`cli_anything/` 无 `__init__.py`），PyPI 安装。

### 4.2 双模式交互（最值得抄的一条）

- 不带子命令运行 → 进入**有状态 REPL**（`invoke_without_command=True`，prompt_toolkit 历史 + 样式）；带子命令 → 一次性执行，适合脚本与管道。
- 全局选项：`--json`（机器可读）、`--project <文件>`（打开项目）、`--session <id>`（恢复会话）、`--dry-run`。
- 统一 REPL 外观：共享 `repl_skin.py`（banner、prompt、help、success/error/warning/info/status/table/progress），所有 harness 长得一样，Agent 不用每个重新学。
- REPL 里 `undo` / `redo` 是头等命令；prompt 显示项目名与 modified 标记。

### 4.3 状态模型与会话（Shotcut session.py，283 行）

- **单进程单会话**：一个进程里永远只有一个 Session；REPL 里 `new`/`open` 是替换当前项目。没有多会话并发，缓存的节点引用不会过期。
- **快照式撤销**：变更前把整棵 MLT XML 序列化（`ET.tostring`）压栈；undo 时反序列化并重建引用；上限 50，超了丢最旧的；redo 栈在新变更时清空；无改动的操作不进栈。
- **会话持久化**：会话元数据（session_id、project_path、modified、undo/redo 深度、时间戳）以 JSON 存 `~/.shotcut-cli/sessions/<id>.json`；保存用 **fcntl 独占文件锁**（`_locked_save_json`：`open("r+")` → 加锁 → truncate → 写 → 解锁），防并发写坏。
- **先查后改**：`probe`/`info`/`status`/`list` 类只读命令是 Agent 的第一步；变更命令失败时大声报错、不静默。

### 4.4 真实后端原则与“渲染鸿沟”

- **#1 规则：用真实软件，别重写它。** CLI 生成合法的中间文件（ODF、MLT XML、SVG、bpy 脚本），交给真实软件渲染。反模式：用 Pillow 写个图像合成器代替 GIMP。
- **#2 坑：渲染鸿沟。** 项目文件里的滤镜/特效只在渲染时生效；如果渲染用的是简单工具（如 ffmpeg concat demuxer），它直接读原始媒体、忽略全部项目级特效，输出看起来像什么都没发生。解决顺序：原生渲染器（MLT 用 `melt`）→ 滤镜翻译层（MLT filter → ffmpeg `-filter_complex`）→ 生成渲染脚本让人手动跑。
- **每个注册的滤镜必须有对应的渲染映射**，否则明确标注“仅项目内（不渲染）”。
- **时间码精度**：非整数帧率（29.97fps）会累积舍入误差；用 `round()` 不用 `int()`，显示用整数运算，容忍 ±1 帧。

### 4.5 Preview 机制（与 agent-cut 的预览卡片可对照）

- preview 是可选能力，但一旦提供就必须遵守统一契约：`preview-bundle/v1` bundle（不可变快照）、`session.json`（可变当前头）、`trajectory.json`（只追加的命令→预览历史）。
- **生产者与消费者分离**：生产者是软件 CLI（`cli-anything-<软件> preview ...`：recipes / capture / latest / diff / live start|push|status|stop），消费者是 `cli-hub previews ...`（inspect / html / watch / open，只读，绝不渲染）。
- `preview live status --json` 必须便宜：返回会话是否存在、session_dir、当前 bundle、以及紧凑的 `trajectory_summary`，Agent 不用读整个 trajectory 就能知道最新状态。
- **真实性原则**：预览必须是真实项目状态的诚实视图；不伪造渲染、不截屏 GUI 窗口凑数。

### 4.6 测试纪律（四层 + TEST.md）

| 层 | 内容 | 要求 |
|---|---|---|
| 单测 `test_core.py` | 每个核心函数隔离测，合成数据 | 快、确定、无外部依赖 |
| E2E（原生） | 生成的项目文件结构正确 | 合法 MLT XML、ODF ZIP 结构等 |
| E2E（真实后端） | **必须调用真实软件**，产出真实文件 | 验证存在、大小 > 0、magic bytes（如 `%PDF-`）、像素/音频分析；**打印产物路径**供人工检查 |
| CLI 子进程测试 | 用 `_resolve_cli()` 跑已安装的命令 | 从任意目录都能跑；CI 用 `CLI_ANYTHING_FORCE_INSTALLED=1` 强制测已安装版 |

- **绝不优雅降级**：软件没装，测试必须失败而不是跳过；CLI 没了后端就是没用的。
- **TEST.md 先写计划、后补结果**：跑 `pytest -v` 的完整输出贴进去，含总数、通过率、耗时、覆盖缺口。
- 规模参考（README 汇总）：Shotcut 154 通过（110 单测 + 44 e2e），Kdenlive 155（111 + 44），Blender 208（150 + 58）；Shotcut 的 TEST.md 实测单测 110 通过。
- 真实工作流场景：多段剪辑、蒙太奇、画中画、调色、播客混音、重度撤销/重做、复杂项目存取往返、迭代修改。

### 4.7 SKILL.md 自动生成（Phase 6.5）

- 从 Click 装饰器提取命令元数据（`skill_generator.py` + Jinja2 模板 `templates/SKILL.md.template`），生成 SKILL.md。
- 结构：YAML frontmatter（`name: cli-anything-<软件>` + `description`，供 skill 发现）+ 正文（安装前提、命令语法、命令组、用法示例、Agent 专属指导）。
- 规范位置：`skills/cli-anything-<软件>/SKILL.md`（全仓统一）；包内再放一份兼容副本 `cli_anything/<软件>/skills/SKILL.md`，随 pip 安装。
- 内容必须自包含：Agent 指导要写明 `--json` 用法、返回值约定、错误处理、绝对路径、优先用绝对定位（如 `timeline add-clip --at`）重建已知剪辑、预览命令的用法。
- REPL banner 里显示 SKILL.md 的绝对路径，Agent 读它就能学会整个 CLI。

### 4.8 CLI-Hub 注册表结构

`registry.json`：`{meta: {repo, description, updated}, clis: [...]}`，79 个条目；每条含 `name`、`display_name`、`version`、`description`、`requires`、`homepage`、`source_url`、`install_cmd`、`entry_point`、`skill_md`、`category`、`contributors`。`public_registry.json` 同结构，收第三方公开 CLI（pip / npm / brew / 系统工具多来源安装）。

## 5. 视频类 harness 实例：Shotcut（重点）

- 规模：`shotcut_cli.py` 1630 行 + core 约 3600 行 + utils 约 1500 行；命令组 8 个：project / timeline / filter / media / export / transition / composite / session，另有 preview 组。
- **两步媒体模型**：先 `media import <文件>` 拿 `clip_id`（如 `clip0`），再 `timeline add-clip <clip_id> --track n --in/--out --at <时间码>` 放上轨道；`--at` 是绝对定位，落在空处自动补 blank，重叠直接拒绝——确定性重建优先于追加式插入。
- 时间线命令：add-track / remove-track / add-clip / remove-clip / move-clip / trim / split / clips / add-blank / set-name / mute / hide。
- 滤镜：注册表式（`list-available` / `info` / `add` / `remove` / `set` / `list`），作用域分 clip / track / 全局；关键帧音频：`volume-envelope`（`时间=电平` 点列）与 `duck`（时间窗 + 正常/压低电平 + attack/release）。
- 转场：类型注册表（dissolve / wipe 等）+ 参数；合成：blend-modes / set-blend / set-opacity / pip。
- 导出：`presets` / `preset-info` / `render`（调 `melt`）；`media probe`（ffprobe）与 `thumbnail`（指定时间点截图）。
- 数据层：`utils/mlt_xml.py`（604 行）直接读写 MLT XML；`utils/melt_backend.py`（224 行）包 melt；`utils/time.py`（106 行）时间码换算。

Kdenlive harness 结构几乎同款（bin / timeline / filter / export 等组，151–155 测试通过），区别主要是项目格式与 bin（素材箱）概念更重。VideoCaptioner 则是字幕自动生成方向的 harness（README 演示：自动生成字幕），命令组较少，证明同一 SOP 能缩到小工具上。

## 6. 与 agent-cut 的对照

| CLI-Anything 的理念 | agent-cut 现状（56 提交） | 差距与判断 |
|---|---|---|
| 契约 H=(S,C,I,R,V,D) | 只有雏形：S=timeline.json，C=MCP 6 工具，I=部分（validate/plan），R=core render_exec，V=e2e，D=手写 skills | 缺一份成文的 CLI 契约；CLI 任务就是把六元组补齐 |
| 双模式：REPL + 子命令 | 无 CLI；只有 Tauri GUI + MCP stdio | 全缺。Rust clap 实现，裸命令进 REPL |
| `--json` 全覆盖 + `--help` 自发现 | MCP 输出是结构化 JSON，但 shell 侧无入口 | CLI 的全局 `--json` 是硬要求 |
| 命令按领域分组 | MCP 工具是平铺的 6 个，无分组 | CLI 按 project/timeline/media/subtitle/bgm/transition/session/export 分组；MCP 工具也应按组组织描述 |
| 会话持久化 + 文件锁 + 快照撤销 | 前端已有快照撤销（PUSH-55）；无会话文件、无锁 | CLI 层需要会话文件（`~/.agent-cut/sessions/`）+ 写锁；撤销语义下沉到 core（Concat P1-1）后复用 |
| 先查后改（probe/info/status） | 有 validate/plan（计划先行），无 probe/status | 加 `probe`（ffprobe 摘要）与 `status`（项目+会话状态） |
| 真实后端、不优雅降级 | 已做到：render 调真实 ffmpeg，缺了就明确报错；渲染前需确认 | 原则一致，CLI 层继承；测试也要继承“缺后端就失败” |
| 渲染鸿沟 / 滤镜翻译层 | 转场只映射了时长（P0-4 做类型→xfade）；特效在 P1-5 做链模板 | CLI-Anything 的“原生渲染优先 → 翻译层 → 脚本”三档顺序可直接抄进 render 规划 |
| TEST.md 先计划后结果 + 四层测试 | 有 e2e（19/19）与 Rust 单测（64+），但无成文测试计划、无子进程测试 | 补 `TEST.md`（CLI 部分先写计划）、加“对已安装二进制跑子进程测试”一层 |
| SKILL.md 自动生成 | 6 个手写 custom skills（Matt Pocock 风格：video-edit 等），无生成机制 | 保留手写工作流 skill；CLI 的 SKILL.md 改为从 clap 元数据自动生成，作为发现入口 |
| Preview bundle / trajectory | 前端有预览播放（近似），无 bundle、无 trajectory | P2 再做：`preview capture`（低分辨率渲染 + 帧 + summary.json）与 `preview live status` 便宜探针 |
| CLI-Hub 注册表/分发 | 不适用 | agent-cut 是单一应用不是 hub；不抄分发模式 |

## 7. 不吸收的部分

- **生成器本身**：CLI-Anything 的生成器是给“已有 GUI 软件”包壳用的（Python/Click，读源码、写 harness）。agent-cut 是原生应用，不需要生成器；我们的 CLI 应该是 Rust（clap）直接调 core，**不引入 Python 运行时**。
- **Python/Click 实现与 PEP 420 命名空间包、PyPI 发布流程**：与我们无关；我们的分发是 Tauri 安装包 + GitHub Releases，CLI 以二进制形式随安装包发布（另加 `cargo install` 路径）。
- **CLI-Hub 注册表与分发模式**：79 个工具的 hub 形态不适合单一应用；但注册表条目的字段（name / version / description / entry_point / skill_md）可作为我们自己的 skill 清单字段参考。
- **MLT XML / melt 后端细节**：那是 Shotcut/Kdenlive 的原生格式；我们的原生格式是 timeline.json，后端是 core 的 render_exec（ffmpeg）。只抄“真实后端”原则，不抄格式。
- **repl_skin.py 的 Python 代码**：不移植代码；只抄统一 REPL 体验的*设计*（banner、历史、help、彩色状态行、prompt 显示项目与 modified 标记），用 Rust 实现。

## 8. 许可证结论

- **CLI-Anything 是 Apache-2.0，与 agent-cut 的 MIT 无冲突。** 理念可自由吸收；代码复用也可行，条件是保留 Apache 许可证声明与版权通告（LICENSE/NOTICE、源码头）。我们的计划是 Rust 原创实现，实际复用的代码量预计为零，许可证风险几乎为零。
- **与 Concat 的 AGPL-3.0 对比**：Concat 是强 copyleft——直接复制其代码进 MIT 项目会使组合体受 AGPL 约束（或必须隔离、或改许可证，而改许可证要用户决定），所以 Concat 研究的结论是“只学思路、不碰代码”。CLI-Anything 是宽松许可，**思路和代码都可以借**，唯一义务是保留声明。两者一松一紧：Concat 只能借鉴架构思想，CLI-Anything 连实现细节（如 `_locked_save_json` 的加锁写法、SKILL.md 模板结构）都可以参考甚至移植（移植时保留 Apache 声明）。
- 实际执行：agent-cut 保持 MIT；新写的 Rust CLI 代码全部原创；如未来某天确实移植了 CLI-Anything 的某段 Python 逻辑（目前无此计划），在文件头注明来源与 Apache-2.0 声明。

## 9. 局限与提醒

- CLI-Anything 官方承认：生成质量依赖前沿模型（点名 Claude Opus 4.6、Sonnet 4.6、GPT-5.4）；弱模型生成的 harness 命令少且多不可用。——我们不走生成器路线，这条不影响我们。
- 社区评述指出：个别已入库的 harness 违反了“真实后端”第一原则（2026-09 有三份 PR 指出此问题）。——抄原则时要以 HARNESS.md 的文字为准，不以个别 harness 的实现为准。
- 它的 REPL/JSON/测试纪律是为 Python/Click 写的；搬到 Rust 时要按 clap 与 cargo test 的习惯重写，不是翻译。
