# Concat 研究结论

研究对象：[jub0t/Concat](https://github.com/jub0t/Concat) —— 自称开源 CapCut 替代品的视频编辑器。
研究方式：只读 clone 到 `~/workspace/concat-research/`（2026-11-29，版本 0.2.13），读 README、src/README.md、docs/MCP.md、各 crate 的 `lib.rs` 文档、models/manifest.toml、LICENSING.md；未构建、未运行、未复制任何代码。
研究目的：为 agent-cut（MIT，Rust 核心 + TypeScript 前端 + Tauri 2）找可借鉴、可扩展的东西。

## 1. Concat 是什么

- 一句话：免费开源跨平台视频编辑器，macOS / Windows / Linux / Android，beta，版本 0.2.13。
- 语言与 UI：Rust（edition 2024，Rust 1.93+），界面用 Slint + Skia 渲染（不是 Tauri，不用 WebView）。
- 许可证：AGPL-3.0-or-later；另有商业许可证（需与作者书面约定，见 LICENSING.md）。
- 规模：`src/` 下 22 个 crate（不是传说的 16 个），另有 `android-native/`（Kotlin + Jetpack Compose）。
- 定位：本地优先——自动字幕、语音隔离、TTS、背景移除、关键帧、100+ 特效、4K 60 导出，全部本机跑，模型按需下载、离线可用；内置 MCP 服务器（`concat --mcp`）与 JSON-RPC API，Agent 可直接剪片。

## 2. 架构（最值得借鉴的部分）

依赖单向分层，箭头只朝一个方向：

```
concat（Slint 窗口） -> concat-speech -> concat-host -> {export, doc, media} -> core
                                                        -> render -> core
                                                           export -> effects -> doc
concat-cli -> concat-server -> concat-api -> concat-host
```

各 crate 职责（括号内是可直接对照 agent-cut 的点）：

| Crate | 职责 | 对照 |
|---|---|---|
| `concat-core` | 时间、arena、帧、timeline 模型；**std only，零依赖** | agent-cut-core 应有的样子：纯模型，不碰 IO |
| `concat-media` | **唯一知道 FFmpeg 存在的 crate**，链接 libav*（不 spawn 二进制） | 我们是 spawn 系统 ffmpeg；链接方式更稳、更快，但构建更重 |
| `concat-doc` | 文档模型：不可变 Document + Draft + Schema 校验 + 结构共享 Table + History 撤销；**所有编辑都是命令** | 我们现在没有的、最值得抄的架构 |
| `concat-render` | plan（纯函数：某时刻屏幕上有什么）与 compositor（画出来）分离；GPU wgpu 合成器 + CPU 合成器（后者是前者的对照 oracle） | 我们的预览只是顺序播放近似；这是正经预览/渲染的路 |
| `concat-effects` | 特效是**文件夹包**：`effect.toml` + WGSL shader 或 FFmpeg 链模板 + `fixtures.toml` 钉死输出；文档里只存 `{id, params, enabled}` | 特效不用改 Rust 就能长出来 |
| `concat-export` | 展平 → 转场解析成重叠/淡入淡出 → 逐帧 GPU/CPU 合成 + 单次 FFmpeg 音频混音；导出是 job，可断点续传 | 我们的 render.rs 只产 ffmpeg argv，是一条更轻的路 |
| `concat-api` | **唯一调度器**：JSON 请求进、响应与事件出；CLI / socket / MCP / 插件都只是传输层 | 我们 MCP 与 Tauri 各调 core，应收敛到同一调度器 |
| `concat-server` | API 落到 socket：JSON-RPC 行协议 + token 鉴权 | 参考形态 |
| `concat-cli` | `probe / render / api / serve` 四个子命令 | 我们没有 CLI，这是 P1 候选 |
| `concat-host` | 窗口需要的非编辑部分：会话、项目文件夹、预览、播放、模板、job 槽位 | 对应我们的 Tauri 命令层 |
| `concat-speech` | whisper.cpp 本地转写 + Chatterbox TTS（sherpa-onnx）+ 语音隔离；模型按需下载 | P2 的 AI 功能清单 |
| `concat-vision` | ONNX Runtime 背景移除（RVM/ISNet/SAM 笔刷）+  stabilization（角点追踪，无模型）+ 画质增强 | P2 候选，注意 RVM 权重是 GPL-3.0 |
| `concat-text` / `concat-stretch` | 标题排版 / 变速 | 关键帧与变速的参考 |
| `concat-mcp` | MCP 服务器：**薄适配器**，工具即 API 请求，参数 schema 由 schemars 从类型自动生成，永不漂移 | 我们 MCP 工具是手写的，应学这一招 |
| `concat-mobile` | Android 引擎：UniFFI 导出窄接口给 Kotlin/Compose，GPU 渲染到 Android Surface（Vulkan → GLES → CPU 逐级降级） | 我们移动端只有 Tauri 插件接线，APK 还没进发版 |
| `concat-sched` / `concat-worker` / `concat-corpus` / `concat-log` / `concat-import` | 调度、后台任务、语料测试、日志、导入 | 测试方法值得学（见 §5） |

### 2.1 时间模型：不用 f64（直接对上我们刚踩的坑）

- `concat-core::time::Rational`：所有时间都是有理数秒；`concat-doc` 再进一步用 **Tick**：每秒 705,600,000 tick，能被所有帧率与采样率整除；“位置”与“长度”是不同类型；所有乘除只走一个 `rescale`，一种舍入规则。
- 注释原话：“Time is exact… Frame-accurate editing and floating point do not mix.”
- 对照：我们在 2026-11-29 第二次直播演示里刚踩中——批量缩放后 1.5 秒片段显示成 `0.800000011920929` 秒。f64 时间就是这个 bug 的根；修显示只是治标，根治是整数/有理数时间。

### 2.2 命令模型：编辑 = 事务（最值得抄的一条）

- 一个 `Command` 枚举，约 90 个变体（AddMedia / AddClip / TrimClip / SplitClips / DuplicateClips / SetClipSpeed / SetClipKey / PlaceCaptions / DetachAudio / FreezeFrame / MergeClips / … / Batch）。
- 流程：`run()` 开 Draft → apply → commit；commit 过 Schema 校验才生效，否则原文档纹丝不动，并用大白话说明拒绝原因（`CommandError::{Gone, Refused, Broken}`）。
- 一条命令 = 一次提交 = 一步撤销；**什么都没改的命令不产生提交**（不占撤销步、不耗 id）；`Batch` 是原子批处理，任一子命令被拒则整体不做。
- 放置规则写死在模型里：同一轨道不重叠；放不下就自动上移到空闲轨道；主轨道 ripple 时其他轨道联动（linkage）。
- 撤销不是“反向操作”，而是**文档快照**：`Table` 是结构共享的有序 map，快照只花“改了什么”的代价；History 管合并小重复、预算与第二写入者。
- 对照：agent-cut 现在前端直接改 JS 对象、无撤销；MCP 与 Tauri 各自调 core。我们应先在前端做快照式撤销（P0），再把命令模型做到 core 里（P1）。

### 2.3 渲染管线：plan 与画画分离

- `concat-render::plan_frame`：纯函数，输入 timeline + 时间戳，输出 `FramePlan`（屏幕上有什么、从哪来、多强）；不碰像素、不做 IO，可精确测试；CPU 与 GPU 共用同一份 plan。
- `WgpuCompositor` 画每一帧；`CpuCompositor` 是对照 oracle（GPU 校验套件拿它比对）与预览的最后一道兜底（无 GPU 时也能画）。
- 导出：转场先解析成重叠 + 透明度 ramp + fade 滤镜，之后画面与声音两路就再也不知道转场的存在；声音是一条 FFmpeg filtergraph 单次混音；视频与音频并行跑；输出先写临时兄弟文件再 rename，避免失败时留半截文件；支持断点续传（按帧分片）。
- 编码：H.264 / HEVC / AV1 / ProRes-4444 / VP9-alpha，最高 4K 60、10-bit、HDR（HLG/PQ）；用本机硬件编码器。
- 对照：我们的 render.rs 只生成 ffmpeg 命令行 + xfade 转场，是“轻量正确”的路；GPU 合成器是 P2 的事，但 plan/compositor 分离的思想现在就能用（先把“算出某时刻画面”写成纯函数并单测它）。

### 2.4 项目文件格式（JSON 文档，值得抄的纪律）

- 一个 JSON 文本写全：`{"concat-project":1, "mint":{...}, "view":{...}, "media":{...}, "sequences":{...}, "lanes":{...}, "items":{...}}`。
- 每条记录一行：1 万条目的项目 1.78 MB；一次编辑的 diff 只有改动的记录行；默认字段省略；数字用最少位数且保证读回完全相同（serde `float_roundtrip`）；速率/速度写成 `{"num":30000,"den":1001}`；id 是带类型字母的短字符串。
- 向前兼容：不认识的字段进 `Residual`（原样写回）；`derived`（派生值）与 `needs`（功能名）机制让旧版打不开新版特性的记录、但不丢数据；损坏的文件“能开多少开多少”，被搁置的部分原样保留并在 `Note` 里说明，**绝不静默修复**。
- 对照：我们的 timeline.json 没有版本号、没有未知字段容忍、没有迁移故事。P0 就能加：`"agent-cut-project": 1` + 未知字段保留回写。

### 2.5 MCP 与 JSON-RPC：一个调度器，多传输层

- `concat --mcp`：stdio MCP，两种后端——**窗口模式**（经窗口的服务器，有 Automation token 与项目锁 `concat.lock`，Agent 不能覆盖用户正编辑的项目）与 **headless 模式**（自己跑引擎）；`--mcp auto/window/headless` 可显式选。
- 工具约 40 个：项目、读 timeline（compact 摘要省 context）、媒体、编辑、遮罩/稳定、标题字幕、关键帧特效、模板、导出 job（带进度）、`preview_frame` 看帧、`edit_apply`（任意命令或一批命令算一步撤销）、`edit_undo/redo`。
- 工具 schema 由 schemars 从 API 类型自动生成，命令加字段则工具自动跟上；MCP crate 本身只拥有协议、工具选择与紧凑摘要。
- JSON-RPC：同一 API 走 socket 行协议，`version` 先报 capabilities；导出是 job，事件广播给所有连接者。
- 对照：我们 MCP 6 个工具（rmcp stdio），手写 schema；Tauri 命令与 MCP 各调 core。应学：① MCP 加 `edit_apply` 批处理 + `timeline_read` 紧凑摘要；② 长远把 core 包一层单一调度器。

### 2.6 移动端做法

- `concat-mobile` 是“spike”（试验性）：UniFFI 把窄接口（打开项目、导入视频、取帧、播放/暂停、seek、挂 Surface）导出给 Kotlin + Jetpack Compose；渲染线程自有 GPU 设备，Surface 上画预览，Vulkan → OpenGL ES → CPU 逐级降级并上报 `fallbacks` 计数。
- 构建：FFmpeg 交叉编译静态库（开 MediaCodec）、whisper.cpp 用 cmake 编、sherpa-onnx 用官方预编译库放 `jniLibs`；CI 每次 PR 与发版都跑移动构建。
- 只有 Android，没有 iOS。
- 对照：我们移动端目前是 Tauri 插件接线（MediaStore/PhotoKit 选文件、content:// 拷到本地），APK 尚未进发版流程。UniFFI 窄接口是更彻底的路，但那是 P2；P0/P1 先把 Tauri Android APK 打进发版。

### 2.7 AI 功能的实现方式（只看机制，不抄代码）

| 功能 | Concat 的做法 | 许可证注意 |
|---|---|---|
| 自动字幕 | whisper.cpp 进程内转写（ggml 模型按需下载，tiny/base/small，MIT） | whisper.cpp MIT，可直接用上游 |
| TTS / 声音克隆 | Chatterbox Turbo（Resemble AI，ONNX 量化，MIT）经 sherpa-onnx；Android 用系统语音 | 模型 MIT，可走上游 |
| 语音隔离 | Spleeter 双 stem（MIT）+ DFN3 语音模型，经 sherpa-onnx；产物是 `voice.wav` / `rest.wav`，按媒体路径哈希缓存进项目文件夹 | Spleeter MIT，可走上游 |
| 背景移除 | ONNX Runtime：RVM 人像抠图（**GPL-3.0**）/ ISNet 通用物体（Apache-2.0）/ SlimSAM 笔刷（Apache-2.0）；小号人像模型直接编进二进制；mask 按 10 帧/秒算并缓存 | **RVM 权重不能进 MIT/闭源构建**；ISNet/SAM 可以 |
| 画质增强/超分 | Real-ESRGAN x4（BSD-3-Clause）ONNX | 可走上游 |
| 稳定 | 角点追踪算相机运动，纯算术，无模型；运动数据缓存 | 思路可借鉴 |
| 模型分发 | `models/manifest.toml`：自有 release 做镜像（`models-v1` tag）+ 上游 fallback；每个模型记 sha256，下载完验签，无 digest 拒绝 | 分发机制可借鉴 |

### 2.8 特效包机制

- 特效 = 文件夹：`effect.toml`（id、参数、一个后端）+ `fixtures.toml`（钉死输出）。内置 ≥28 个包，编译进二进制；用户包运行时从目录加载。
- 两个后端：`[ffmpeg]` 滤镜链模板（`{expression}` 插槽，带表达式语言；且有安全白名单——`movie`/`drawtext`/`frei0r`/`sendcmd` 等一律拒绝）与 `[wgsl]` shader（格式 2 起只用 shader 采样线性工作空间）。
- 每个包的默认/最小/最大输出都被 fixture 钉死，测试会逐个检查；文档里 clip 只存 `{id, params, enabled}`，不认识的 id 渲染时跳过。
- 转场也是 clip：放在自己的轨道上，可移动、可裁剪；跨剪辑时两侧用 stand-in clip 延进转场区间（无 handle 就定住最后一帧）。
- 对照：我们的转场是夹在片段之间的 duration + xfade；特效目前是零。P1 可先做“特效包即数据”的迷你版（FFmpeg 链模板 + fixture）。

### 2.9 测试方法

- `concat-doc`：proptest 属性测试（命令、模型规则）+ 回归文件；`concat-effects`：每个包的 fixture 全量检查；`corpus/cases/` 语料金测试；`file_bench` 量化读写性能并写进文档。
- CI：`cargo fmt --check` + `clippy --all-targets -- -D warnings`。
- 对照：我们有 Rust 单元测试 + 前端 e2e 17/17 + 纯函数 node 断言。应补：核心命令的属性测试（P1，随命令模型一起）、每个特效的 fixture（P1，随特效包一起）。

## 3. 与 agent-cut 的差距对照表

agent-cut 现状（2026-11-29，PUSH-53 之后；52→53 个提交，MIT，Tauri 2 + TS 前端 + Rust core）：

| 维度 | agent-cut 现在 | Concat | 差距等级 |
|---|---|---|---|
| 时间线 | 单轨：片段 + 转场（duration）+ BGM + 字幕；f64 秒 | 多轨多 timeline；Tick 有理数时间；转场是独立 clip | 大 |
| 编辑操作 | 移除/换位/复制/分割/批量设时长/批量缩放/微调步进/转场时长/字幕平移 | ~90 条命令：trim/ripple/merge/freeze/变速曲线/分离音频/遮罩/关键帧… | 大 |
| 撤销 | 无 | 命令即事务，文档快照式撤销 | 大（P0 先快照版） |
| 校验 | 严格拒绝（越界报错不静默截断） | Schema 校验 + 大白话拒绝原因；操作自动保持字幕等关联数据一致 | 中（理念一致，关联一致性待补） |
| 渲染 | render.rs 产 ffmpeg argv，系统 ffmpeg 执行；xfade 转场 | plan/compositor 分离；GPU 合成 + CPU oracle；逐帧渲染 + 单次音频混音；断点续传 | 大（远期） |
| 预览 | 顺序播放近似，转场不精确 | 帧精确预览，GPU/CPU 双路 | 大（远期） |
| 特效/转场类型 | 无特效；转场只有时长 | 100+ 特效/滤镜/转场包 + 关键帧 + 遮罩 + 变速曲线 | 大 |
| 字幕 | 手填 + 批量平移；批量缩放**不缩放字幕**（直播演示已踩中，校验失败） | 字幕是标题 lane 上的 cue，带 look；操作保持关联 | 小（P0 修） |
| 音频 | BGM 选曲 + 音量 | 语音隔离、人声/音乐分轨、降噪、响度、变声、速度曲线 | 大（P2） |
| AI | 无（LLM 用户自配，走 OpenAI 兼容接口） | 本地 whisper 字幕、Chatterbox TTS、背景移除、增强、稳定 | 大（P2） |
| MCP | 6 工具，rmcp stdio，手写 schema | ~40 工具，schema 自动生成；edit_apply 批处理；窗口/headless 双模式；项目锁 | 中 |
| CLI | 无 | probe/render/api/serve | 中（P1） |
| 项目格式 | timeline.json，无版本、无迁移 | 版本化 JSON + Residual 前向兼容 + 记录行 diff | 中（P0 加版本） |
| 移动端 | Tauri 插件接线（选文件、content:// 拷贝）；APK 未进发版 | Android 原生壳 + UniFFI 窄接口 + Surface GPU 预览；CI 每次都编 | 中 |
| 测试 | Rust 单元 + e2e 17/17 + 纯函数断言 | proptest 属性测试 + 语料金测试 + 特效 fixture 全检 + 性能 bench | 中 |
| 更新器 | 已接通（.sig + latest.json，PUSH-51/53 刚修好） | N/A（应用内更新未提及） | 我们领先 |
| 桌面打包 | Tauri 三平台 + 更新器 | Slint 四平台（Win/macOS/Linux/Android），无 iOS | 相当 |

## 4. 许可证红线（必读）

**事实：**

- Concat 全仓 AGPL-3.0-or-later（`src/Cargo.toml` 与每个源文件头的 SPDX 均注明）；agent-cut 是 MIT。
- Concat 另有商业许可证：需与作者书面约定（jub0trd@gmail.com），“只有作者签署的书面协议才授予商业许可证”；另有 CLA（贡献按 MIT No Attribution 进）。
- Concat 自身的依赖里也有 GPL 成分：Slint 按 GPL-3.0 选项、RVM 抠图权重 GPL-3.0（按需下载）；LICENSING.md 明确说这两样“不能按原样进闭源构建”，商业许可证里会单独说明。

**红线（保守口径，合规结论）：**

1. **直接复制 Concat 的代码进 agent-cut = 不行。** 把 AGPL 代码放进 MIT 项目再分发，等同于把 agent-cut 变成 AGPL 作品（须整体以 AGPL 提供源码）；不改许可证就复制属于侵权。包括：`concat-doc` / `concat-render` / `concat-export` 等 crate 的源码、Slint 界面代码、测试与 fixture 里的实现细节。
2. **借鉴思路、接口形状、格式设计 = 可以。** 著作权不保护思想与操作方法：命令即事务、Tick 时间、plan/compositor 分离、特效包文件夹格式、JSON-RPC 方法名与参数形状、MCP 工具划分——照着这些**自己从头写**，是我们能做的。写的时候不要逐行翻译 Concat 的实现。
3. **独立进程调用 ≠ 万能隔离。** 让 agent-cut 以子进程方式调用一个未改动的 Concat 二进制，agent-cut 自身可以保持 MIT；但 Concat 本体仍是 AGPL：分发它要附源码提供方式；把它做成联网服务（例如我们的 GitHub Pages 演示站后端）会触发 AGPL 第 13 条（网络使用也要提供源码）。这个做法目前**不需要**，也暂不推荐。
4. **第三方组件走上游，别经 Concat。** whisper.cpp（MIT）、sherpa-onnx（Apache-2.0）、Spleeter（MIT）、ISNet（Apache-2.0）、Real-ESRGAN（BSD-3-Clause）、ONNX Runtime——直接用这些项目的官方发布，许可证干净。**不要用 RVM 权重**（GPL-3.0），除非将来 agent-cut 改 AGPL 或拿到商业许可。
5. **不要擅自改 agent-cut 的许可证。** 是否把 agent-cut 改 AGPL、或为 Concat 买商业许可证，只能由用户决定。本研究与开发计划默认：agent-cut 保持 MIT；所有新代码均为原创实现。
6. **模型权重与字体各有许可证**，引入任何模型前先在 `models/manifest.toml` 式清单里记 licence + sha256 + 上游地址（学 Concat 的做法）。

## 5. 结论（5 条）

1. **最值得抄的是架构，不是功能清单**：命令即事务 + 不可变文档 + 快照式撤销（concat-doc）、Tick 有理数时间、plan/compositor 分离、单一 API 调度器——这四条能系统性抬高 agent-cut 的下限，且全部可以原创实现、不碰 AGPL 代码。
2. **时间必须从 f64 换掉**：Concat 全仓不用 f64 记时间是有原因的；我们刚在直播里被 `0.800000011920929` 打脸。P0 先修显示与边界舍入，P1 把整数 Tick 做到 core 里。
3. **特效与 AI 功能不要从零手搓**：Concat 的答案是“包即数据”（effect.toml + 链模板 + fixture）与“模型按需下载 + sha256 清单”；我们 P1 先做迷你特效包，P2 再接 whisper / Spleeter / ISNet（只走 MIT/Apache 上游，禁用 RVM）。
4. **MCP 与 CLI 应收敛到同一调度器**：Concat 的 MCP 工具是 API 类型自动生成的 schema，CLI/socket/MCP 只是传输层；我们现在 MCP 6 工具手写 schema、Tauri 各调 core——先补 `edit_apply` 批处理与紧凑摘要，P1 再抽调度器。
5. **许可证是硬边界**：借鉴思路可以，复制代码不行；agent-cut 保持 MIT，所有新代码原创；任何情况下不擅自改许可证，商业许可问题由用户定。
