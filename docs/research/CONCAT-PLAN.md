# Concat 借鉴开发计划

依据：`CONCAT-RESEARCH.md`（2026-11-29 研究，Concat 0.2.13，AGPL-3.0）。
原则：**只借鉴思路与接口形状，全部代码原创实现；agent-cut 保持 MIT；不复制 Concat 任何源码；不擅自改许可证。**
每档不超过 6 项；每项写清目标、做法、验证标准、依赖。

---

## P0 —— 能立刻做（1–2 天，每项一个 PUSH）

### P0-1 批量缩放同步缩放字幕 + 时长显示定格式

- **目标**：修掉 2026-11-29 第二次直播演示踩中的真 bug：批量缩放只缩片段、不缩字幕，导致校验失败；以及缩放后时长显示 `0.800000011920929` 的 float 噪音。
- **做法**：`scaleAllClipDurations()` 在改片段时按同一倍数缩放全部字幕的 start/end（四舍五入到 0.1 秒）；沿用严格拒绝规则——缩放后任一字幕越界则整批拒绝并提示。前端所有时长显示统一走 `toFixed(1)` 格式化（片段表、轨道、信息区、校验结果）。
- **验证**：e2e 新增断言：4/2/2/4/4 秒时间线 ×0.5 后字幕同步减半、校验通过；字幕越界时整批拒绝；界面上不再出现超过 1 位小数的时长。
- **依赖**：无。参考 Concat 的“操作保持关联数据一致”与“绝不静默截断”。

### P0-2 前端快照式撤销 / 重做

- **目标**：补上编辑器最缺的基础能力：Ctrl+Z / Ctrl+Shift+Z + 界面按钮。
- **做法**：沿用现有“前端改 JS 对象”的架构，不动 core：在每次 timeline mutation 前把 `timeline.json` 对象深拷贝压入撤销栈（上限 50 步），重做栈同理；所有现有操作（移除/换位/复制/分割/批量/微调/转场/字幕）复用同一入口进栈。学 Concat 的规则：什么都没改的操作不进栈。
- **验证**：e2e 新增断言：改 → 撤销 → 回到改前总时长与行数 → 重做 → 回到改后；空栈时撤销按钮置灰、无操作。
- **依赖**：无。这是 P1 命令模型的过渡方案，接口保持“一次 mutation = 一个可撤销步”不变。

### P0-3 项目文件版本化与未知字段容忍

- **目标**：给 timeline.json 一个格式版本与前向兼容纪律（学 Concat 的 `{"concat-project":1}` 与 Residual 机制）。
- **做法**：timeline.json 顶层加 `"agent-cut-project": 1`；加载时：缺失视为版本 1；未知顶层字段与未知 clip 字段原样保留、保存时写回；未来版本加字段时旧版不丢数据。校验仍严格拒绝非法值。
- **验证**：Rust 单测 + 前端 node 断言：含未知字段的文件加载后字段仍在、保存后还在；版本号缺失/为 1 正常加载；版本号为 2 时明确报错拒绝。
- **依赖**：无。

### P0-4 转场类型选择

- **目标**：转场从“只有时长”变成“类型 + 时长”（已是候选功能，Concat 的转场是独立 clip，类型是其 package）。
- **做法**：`transitions[].type` 扩展为 `cross-fade | fade-black | fade-white | wipe-left | wipe-right`（默认 cross-fade）；前端转场行加类型下拉框；`render.rs` 按类型映射到 ffmpeg xfade（`fade`/`fadeblack`/`wipeleft`/`wiperight`，未知类型按 cut 处理并在校验里提示）。
- **验证**：e2e 新增断言：改类型后总时长不变、校验通过；`plan_render` 输出的 ffmpeg 参数里出现对应 xfade 名；非法类型被校验拒绝。
- **依赖**：无。

### P0-5 MCP：`edit_apply` 批处理 + `timeline_read` 紧凑摘要

- **目标**：让 Agent 的编辑原子化、读 timeline 省 context（学 Concat 的 `edit_apply` 与 `timeline_read`，自己实现）。
- **做法**：MCP 新增 2 个工具（共 8 个）：`edit_apply` 接受一批 timeline 操作（复用现有 mutation 语义），一批算一步（前端快照栈的一步），任一失败则整批不做；`timeline_read` 返回精简摘要（片段数、总时长、每片段 src/时长/起止、字幕数、BGM），不返回完整 JSON。工具描述与 schema 保持现有手写风格。
- **验证**：MCP 单测：批处理成功时一次生效、失败时原 timeline 不变；`timeline_read` 输出字段齐全且明显小于完整 timeline。
- **依赖**：P0-2（批处理复用快照步语义）。不碰 Concat 代码。

### P0-6 Android APK 进发版流程

- **目标**：手机上能装上 agent-cut（用户已在 Android 上看演示、问过 Android 版）。
- **做法**：复用现有 Tauri mobile 接线与 `docs/MOBILE.md`；release 工作流加 Android job（`tauri android build`，debug 先行，签名后补）；产物 `.apk` 进 v0.1.0-dev 资产；RELEASE.md 记安装方式与“未签名先装 debug 包”的说明。
- **验证**：Release run 成功且 Release 里出现 `.apk`；在 Android 设备/模拟器上安装打开、能加载示例时间线。
- **依赖**：需 NDK（本机已有 r27c）。与 Concat 的移动端思路无关，纯 Tauri 路线。

---

## P1 —— 下一阶段（每项 2–5 天）

### P1-1 命令模型进 core：typed Command + 事务提交 + 撤销

- **目标**：把 Concat 的 concat-doc 模式用原创实现搬进 agent-cut-core：编辑不再是“改字段”，而是“命令”。
- **做法**：core 新增 `command.rs`：`Command` 枚举（AddClip/TrimClip/SplitClips/DuplicateClips/RemoveClips/MoveClips/SetClipSpeed/UpdateClip/Batch/…，覆盖现有全部操作）；`apply(command) -> Result<Commit, CommandError>`：校验先行、拒绝给大白话原因、什么都没改不产生提交；`Batch` 原子；History 栈（快照式，沿用 P0-2 的语义下沉到 core）。前端与 MCP 改为发命令，不再直接改对象。
- **验证**：Rust  property 式单测：随机命令序列作用后 timeline 始终满足全部校验规则；拒绝的命令不改变 timeline；Batch 任一失败则整体不变；e2e 17/17 仍通过。
- **依赖**：P0-2（语义先行）。许可证注意：只学模式，不看 Concat 的命令实现逐行翻译。

### P1-2 整数 Tick 时间进 core

- **目标**：根治 f64 时间类 bug（P0-1 只治标）。
- **做法**：core 引入 `Tick`（每秒 10,000,000 tick，即 0.1 微秒精度，够用且不易溢出；或直接取 Concat 的 705,600,000/s——选前者，简单够用）；clip/subtitle/transition 的时长与起止在 core 内全部用 Tick；timeline.json 对外仍用十进制秒，读写时用 `float_roundtrip` 保证读回完全相同；前端显示层保持 0.1 秒格式。
- **验证**：Rust 单测：10.5 秒 ↔ Tick 往返无损；批量缩放 ×0.5 后 1.5 秒精确等于 0.8 秒显示值（不再有 0.800000011920929）；现有 64+ Rust 测试与 e2e 全过。
- **依赖**：P1-1（命令提交时统一做 Tick 换算）。timeline.json 格式保持兼容，版本号仍为 1。

### P1-3 多轨道时间线

- **目标**：从单轨变多轨（视频轨/音频轨/标题轨），支持叠加与画中画。
- **做法**：timeline 模型加 `tracks[]`（id、kind、name、visible、muted）；clip 归属 track；放置规则学 Concat：同轨不重叠、放不下自动上移空闲轨；前端轨道区按轨渲染、拖拽跨轨；render.rs 按轨分层产 ffmpeg 滤镜（overlay 叠加）。
- **验证**：e2e 新增断言：两轨叠加加载、校验通过、渲染规划含 overlay；同轨重叠放置自动换轨；旧版单轨 timeline.json 仍能加载（自动归入默认轨）。
- **依赖**：P1-1、P1-2。

### P1-4 关键帧（位置/缩放/透明度/音量）

- **目标**：片段属性随时间变化（Concat 的 KeyProperty 子集）。
- **做法**：clip 加 `keys: [{property, at(0..1), value, ease}]`（property 取 scale/offsetX/offsetY/rotation/opacity/volume）；前端在片段行展开关键帧编辑（加/删/改值，线性插值先行）；render.rs 把关键帧翻成 ffmpeg 表达式（`scale`/`overlay` 的 `enable` 与表达式求值，或 `sendcmd` 之外的安全表达式）；校验：key 的 at 在 0..1 内、值在合法范围。
- **验证**：Rust 单测：插值函数在关键点取值正确；e2e 断言：加关键帧后校验通过、渲染规划含对应表达式；非法 key 被拒绝。
- **依赖**：P1-1、P1-2。

### P1-5 特效包机制（迷你版：FFmpeg 链模板 + fixture）

- **目标**：特效不用改 Rust 就能长出来（学 Concat 的 effect.toml 机制，只做 FFmpeg 后端）。
- **做法**：新增 `assets/effects/<id>/effect.toml`（id、名字、参数表、ffmpeg 链模板 `{param}` 插槽）+ `fixtures.toml`（默认/最小/最大三档钉死输出链）；core 加 `effects.rs`：catalogue 加载、参数校验（白名单：只允许安全滤镜，拒绝 `movie`/`drawtext`/`frei0r`/`sendcmd` 等）、模板渲染；clip 存 `{id, params, enabled}`；前端加特效选择与参数滑杆；先做 3 个：亮度、对比度、饱和度。
- **验证**：Rust 单测：每个包的默认/最小/最大输出链与 fixture 一致；非法链模板被拒绝加载；e2e 断言：给片段加特效后渲染规划含对应滤镜链。
- **依赖**：P1-1。许可证注意：模板与 fixture 全部原创；不复制 Concat 的包定义。

### P1-6 CLI：`agent-cut-cli`（probe / render / api）

- **目标**：不用开窗口也能剪片；MCP、Tauri、CLI 共用一个调度器（学 Concat 的 concat-cli + 单一 Api 调度）。
- **做法**：新增 `crates/agent-cut-cli`：`probe`（ffprobe 摘要）、`render <timeline.json> <out.mp4>`（走 core 的 plan + confirm 门）、`api`（stdin 读 JSON 行、stdout 回 JSON，复用 MCP 的 8 个工具语义）；把 core 的操作收敛成一个 `dispatch` 入口，MCP 与 Tauri 改调它。
- **验证**：`cargo run -p agent-cut-cli -- probe` 与 `render` 在示例时间线上跑通；`api` 行协议往返正确；现有 MCP 测试仍过。
- **依赖**：P1-1（调度器以命令为中心）。

---

## P2 —— 远期（每项 1–3 周，视人力）

### P2-1 GPU 合成器 + plan/compositor 分离

- **目标**：帧精确预览与渲染（替代现在的顺序播放近似与纯 ffmpeg argv）。
- **做法**：core 加 `plan` 纯函数（timeline + 时间戳 → FramePlan，可单测）；`wgpu` 合成器画帧，CPU 合成器做对照 oracle 与无 GPU 兜底；预览从“顺序播片段”改为“按 plan 逐帧画”；导出复用同一 plan。
- **验证**：GPU 与 CPU 在同一帧上的像素差异在阈值内（SSIM 或逐像素容差）；预览与导出同一帧一致；无 GPU 机器自动降级 CPU 且可用。
- **依赖**：P1-2、P1-3。注意：这是全项目最大的一块，先做 plan 纯函数再碰 GPU。

### P2-2 自动字幕（本地 whisper）

- **目标**：音频 → 带时间戳的字幕，直接上字幕轨。
- **做法**：接 whisper.cpp 上游（MIT，进程内，ggml 模型按需下载）；模型清单学 Concat 的 `models/manifest.toml`（id、上游地址、sha256、licence）；Tauri 命令 `transcribe_clip` 跑后台 job，进度上报；结果写入 subtitles；模型文件放用户数据目录，不进仓库。
- **验证**：示例音频转写出字幕、时间戳落在片段内、校验通过；无网络时已下载模型仍可用；模型 sha256 校验失败时拒绝使用。
- **依赖**：P1-6（job 机制复用导出 job 的形态）。许可证：whisper.cpp MIT，走上游官方发布。

### P2-3 背景移除与色度键

- **目标**：人像/物体抠图 + 绿幕。
- **做法**：ONNX Runtime 接 ISNet 通用物体模型（Apache-2.0）与 SlimSAM 笔刷（Apache-2.0）；mask 按 10 帧/秒算并缓存进项目文件夹；前端加“移除背景”开关与笔刷修正。**禁用 RVM 权重（GPL-3.0）**；chroma key 用 ffmpeg `chromakey` 先行。
- **验证**：示例视频抠图后导出含透明通道的片段可用；mask 缓存命中时二次打开不重复推理；chroma key 在预览与导出一致。
- **依赖**：P2-1（合成器需要能画带 alpha 的层；无 GPU 时走 CPU 路）。许可证红线：模型清单逐项记 licence，RVM 不进。

### P2-4 语音隔离 + 变速曲线

- **目标**：人声与音乐分轨、变速曲线。
- **做法**：Spleeter 双 stem（MIT）经 sherpa-onnx（Apache-2.0），产物 `voice.wav` / `rest.wav` 按媒体路径哈希缓存；clip 加 `voice {voice_gain, rest_gain}`；变速曲线：clip 加 speed points（0..1 位置 → 速度），render 时翻成 ffmpeg `atempo`/`setpts` 分段。
- **验证**：示例音频分离后两轨可独立调音量；变速曲线导出后时长与曲线一致；缓存命中不重复算。
- **依赖**：P1-1、P2-2 的 job 与缓存机制。许可证：Spleeter MIT、sherpa-onnx Apache-2.0，走上游。

### P2-5 移动端：APK 常态化 + iOS 构建

- **目标**：移动端从“能接线”到“能发版、能用”。
- **做法**：P0-6 的 Android job 从 debug 升级到签名 release（keystore 放 Secrets）；iOS 构建走 CI（macOS runner）；移动端窄接口收敛（参考 Concat 的 UniFFI 窄表面思路，但仍用 Tauri mobile，不引入 UniFFI）；窄屏编辑体验专项（轨道横滑、底部抽屉）。
- **验证**：每发版三平台 + Android APK + iOS（TestFlight 或 ipa）齐全；真机打开、导入、剪辑、导出全流程可用。
- **依赖**：P0-6。签名证书由用户提供（Apple Developer ID / Android keystore）。

### P2-6 多 timeline 项目 + 模板 + ripple 联动

- **目标**：一个项目多个时间线、模板复用、ripple 编辑。
- **做法**：项目模型从单个 timeline 扩展为 `timelines[]`（标签页切换，学 Concat 的多 timeline）；模板 = 带占位 media 的 timeline.json（fill slot 换素材）；主轨 ripple 时其他轨联动（linkage 开关）；模板库放 `assets/templates/`。
- **验证**：双 timeline 切换、模板实例化换素材后校验通过、ripple 开/关行为符合预期；旧版单 timeline 文件仍能加载。
- **依赖**：P1-1、P1-3。

---

## 不做的事（明确排除）

- 不复制 Concat 任何源码、测试、fixture、包定义；不把 Slint 界面搬过来（我们是 Tauri）。
- 不改 agent-cut 的 MIT 许可证；不引入 RVM（GPL-3.0）权重与 Slint（GPL 选项）。
- 不重写编解码器；不自己训模型；不做模板商城、云端 AI、付费音乐库（与项目初衷冲突）。
- 不把 Concat 二进制作为子进程捆进 agent-cut（AGPL 网络条款风险，且无必要）。

## 许可证检查点（每项落地前过一遍）

1. 新代码是否为原创实现（是/否）——否就停。
2. 新依赖/模型的许可证是否在 MIT/Apache-2.0/BSD/LGPL（系统 ffmpeg 例外）白名单内。
3. 模型权重是否逐项登记 licence + sha256 + 上游地址。
4. 是否改动了 agent-cut 的 LICENSE 文件——改动须用户先点头。
