# 变更日志

格式遵循 Keep a Changelog，版本号遵循语义化版本。

## [0.1.0] — 未发布

第一版骨架，目标是“能跑通核心剪辑流程、控制权在用户手里”。

### 新增

- Rust timeline 核心（`crates/agent-cut-core`）：Timeline / Clip / Transition / Bgm / Subtitle，与 Python 原型 timeline JSON 字段兼容；校验（空 clips、时长、转场、字幕越界、aspect）与总时长计算。
- FFmpeg 命令规划（`render.rs`）：只生成 ffmpeg 命令行，不执行；xfade 转场、淡入淡出、ASS 字幕、BGM 混音。
- 本地媒体索引（`media.rs`）：按扩展名分类、本地大小写不敏感搜索、缺失路径不 panic；`index_roots` 递归索引用户已选文件夹（重复不重复、缺失目录跳过并上报），MCP 与 Tauri 共用同一份索引。
- Tauri 2 骨架（`apps/agent-cut`）：默认拒绝的 capability，十个命令：`get_timeline`、`validate_timeline`、`plan_render`、`render_timeline`（确认后执行）、`add_media_root`、`add_media_file`（导入单个文件进索引）、`search_media`、`resolve_bundled_music`、`pick_mobile_media`（移动端）、`copy_mobile_media_to_local`（把手机链接复制到本地）。
- 渲染执行（`render_exec.rs`）：`render(timeline, output, confirm)`，`confirm=false` 时零副作用；`confirm=true` 时跑本地 ffmpeg 并用 ffprobe 校验，返回结构化 `RenderResult`。
- 时间轴前端（`apps/agent-cut/src`，无框架原生 HTML/CSS/TS）：加载/编辑 timeline.json、校验、分镜清单、ffmpeg 参数预览、确认渲染流程（校验通过 + 已生成预览才启用确认按钮）、本地素材索引与搜索。
- MCP 服务器（`crates/agent-cut-mcp`，rmcp stdio）：八个工具——`validate_timeline`、`plan_render`、`render`（`confirm` 必填，未确认不执行）、`search_media`、`add_media_root`、`add_media_file`、`edit_apply`（批量编辑，原子批处理）、`timeline_read`（紧凑摘要），全部真实接到 core；stdio 集成测试覆盖握手、`tools/list` 与各工具调用。
- 大模型用户自配（`config/llm.example.toml`）：OpenAI 兼容接口，支持 Codex / OpenAI / Ollama，key 只放环境变量。
- rea 逆向 skill（`skills/rea/SKILL.md`）：clean-room 格式分析，只解析用户自己的草稿。
- 手机素材本地搜索方案（`skills/media-search/SKILL.md`）：MediaStore / PhotoKit，只读用户选中的文件。
- Matt Pocock 式小 skill：grill、tdd、video-edit。
- 音乐库第一批 4 首无版权曲目（`assets/music/`）：Kevin MacLeod 的 Monkeys Spinning Monkeys、Industrial Revolution（CC BY 3.0，需署名），Handel《和谐的铁匠》、Bizet《卡门》前奏曲（CC0）；均为原曲前 30 秒截取 + 尾部 2 秒淡出，ffprobe 校验通过，来源与署名见 `assets/music/SOURCES.md`。
- 前端体验升级（`apps/agent-cut/src`）：时间轴轨道拖拽改时长（48px = 1 秒，松手自动重校验）、Web Audio API 本地解码画波形（解码失败降级占位条）、按顺序预览播放（视频直播、图片按时长停留，转场只做顺序粗看）。
- BGM 选择界面（`apps/agent-cut/src`）：音乐库 8 首曲目可点选设为时间线 bgm，Tauri 内调新命令 `resolve_bundled_music` 解析打包资源的绝对路径（后端白名单只认 8 个文件名，任意路径拒绝）；CC BY 曲目显示 SOURCES.md 署名行原文，CC0 / 公有领域显示无需署名；音量可改、选完自动重校验；浏览器预览下写相对路径仅作演示。`tauri.conf.json` 用 map 写法把 8 首曲目打包为资源 `music/<file>`。
- 音乐库第二批 2 首（`assets/music/`）：Kevin MacLeod 的 Sneaky Snitch（CC BY，需署名；来源页未标版本号，署名行只写 CC BY）、Beethoven《致爱丽丝》（Gaodifan 演奏，CC0）；同样前 30 秒截取 + 尾部 2 秒淡出，ffprobe 校验 30.0 秒、md5 与前 4 首均不同。
- 音乐库第三批 2 首（`assets/music/`）：Kevin MacLeod 的 Carefree（CC BY，需署名；来源页未标版本号，署名行只写 CC BY）、Vivaldi《四季·春》RV 269 第一乐章 Allegro（The Modena Chamber Orchestra 演奏，Musopen 录音，Public Domain Mark 1.0）；同样前 30 秒截取 + 尾部 2 秒淡出，ffprobe 校验 30.0 秒、md5 与前 6 首均不同；前端无署名曲目提示按许可显示（CC0 / 公有领域），不再统一写 CC0。
- 批量缩放片段时长（前端）：片段表上方批量条新增倍数输入与「按比例缩放」按钮，点后把全部片段的 duration 都乘以该倍数（先停预览，改时长会让预览序号错位），刷新片段表、总时长、轨道并触发重校验；缩放后四舍五入到 0.1 秒（避免浮点尾巴），倍数 ≤ 0 或非数字时只提示不做任何事，若有片段会被缩到 0 秒则整批拒绝并提示换更大的倍数；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己改转场。e2e 新增第 14 项断言（放最后）：示例时间线经分割后剩 5 个片段（4/2/2/4/4 秒）、总时长 14.5 秒，填倍数 0.5 点缩放后每行时长 2/1/1/2/2、总时长 6.5 秒（转场仍只计 3 个 0.5 秒重叠），填 0 后总时长不变并提示。
- 片段时长微调（前端）：片段表每行新增「−0.5s / +0.5s」按钮，点后把该片段的 duration 加减 0.5 秒（先停预览，改时长会让预览序号错位），刷新片段表、总时长、轨道并触发重校验；结果四舍五入到 0.1 秒（避免浮点尾巴）；时长 ≤ 0.5 秒时「−0.5s」置灰、≥ 60 秒时「+0.5s」置灰（与 ↑ / ↓ 边界置灰同一模式），不写非法时长进时间线；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己改转场。e2e 新增第 15 项断言（放最后）：示例时间线经缩放后剩 5 个片段（2/1/1/2/2 秒）、总时长 6.5 秒，第 2 行 +0.5s 后时长 1.5、总时长 7.0 秒，−0.5s 改回原值，第 3 行 −0.5s 后时长 0.5、总时长 6.0 秒且该行「−0.5s」置灰。
- 微调步进可配（前端）：片段表上方批量条新增步进下拉框（0.1 / 0.5 / 1 秒，默认 0.5 秒），改后全部微调按钮的步进、文案（−0.1s / +1s 等）与「−步进」置灰边界即时跟着变；步进只影响微调按钮，不影响批量设置、批量缩放与轨道拖拽。e2e 新增第 16 项断言（放最后）：示例时间线经微调后剩 5 个片段（2/1/0.5/2/2 秒）、总时长 6.0 秒，步进改 1 秒后按钮文案变「+1s」、第 3 行「−1s」置灰，第 2 行 +1s 后时长 2、总时长 7.0 秒，−1s 改回；步进改 0.1 秒后第 3 行「−0.1s」恢复可用，第 2 行 +0.1s 后时长 1.1、总时长 6.1 秒，−0.1s 改回；最后步进恢复 0.5 秒。
- 字幕批量平移（前端）：字幕区上方新增批量条（秒数输入，默认 1 秒，步进 0.1；「整体前移」「整体后移」按钮），点后把全部字幕的 start / end 一起平移（四舍五入到 0.1 秒），刷新字幕列表、信息区并触发重校验；平移后任一条字幕超出 [0, 总时长] 时整批拒绝并提示是哪一条往哪边越界，不静默截断；输入 ≤ 0 或非数字、无字幕时只提示。纯函数 `shiftSubtitles(subtitles, total, delta)` 在 `timeline.ts`，node 断言 11/11。e2e 新增第 17 项断言（放最后）：重载示例时间线（4 条字幕 0–3 / 3–6 / 6–9 / 9–10.5，总时长 10.5 秒），先把第 1 条开始时间改成 1 秒腾出前移空间，前移 1 秒后开始 0/2/5/8、结束 2/5/8/9.5，后移 1 秒改回，再后移 1 秒时第 4 条会超出总时长、整批拒绝并提示，秒数填 0 只提示不改。
- 批量缩放同步缩放字幕与时长显示定格式（2026-11-29，Concat 计划 P0-1）：修演示 2 的真 bug——批量缩放只缩片段不缩字幕，字幕会超出缩短后的总时长、校验失败。`scaleAllClipDurations()` 现在把全部字幕的 start / end 按同一倍数缩放（纯函数 `scaleSubtitles(subtitles, total, factor)` 在 `timeline.ts`，四舍五入到 0.1 秒），先按缩放后的新总时长（转场重叠不缩放）校验字幕是否越界，任一条件不满足整批拒绝、片段与字幕一个都不改；倍数 ≤ 0、片段被缩到 0 秒时同样整批拒绝。界面上所有时长显示（片段表、转场行、字幕行、轨道、信息区、校验结果）统一用 `toFixed(1)` 格式化，不再出现 `0.800000011920929` 之类多位小数的浮点尾巴。注意：示例时间线 3/3/3/3 秒、字幕 9–10.5 秒 ×0.5 后总时长只有 4.5 秒、字幕末尾 5.3 秒会越界，这时整批拒绝并提示、请先改字幕或转场——这是严格规则的已知代价。e2e 新增第 18 项断言（放最后）：批量设 4 秒后 ×0.5，片段 [2,2,2,2]、总时长 6.5 秒，字幕开始 [0,1.5,3,4.5]、结束 [1.5,3,4.5,5.3]，校验通过；界面时长显示无 2 位以上小数；再 ×0.5 时第 4 条字幕末尾 2.7 秒 > 新总时长 2.5 秒，整批拒绝、片段与字幕不变。
- 快照式撤销 / 重做（2026-11-29，Concat 计划 P0-2）：顶栏「撤销 / 重做」按钮 + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y；每次时间线 mutation 前把改前状态深拷贝压入撤销栈（上限 50 步），重做栈同理，新操作清空重做栈；覆盖全部现有操作——移除/换位/复制/分割/批量设置/批量缩放/微调/字幕平移/字幕增删/加到时间线/BGM 选择与移除/轨道拖拽；行内输入（时长/字幕/转场/标题/帧率/BGM 音量）聚焦时拍快照、失焦时若真改了才进栈；什么都没改的操作（非法输入、被拒绝的批量、没拖动的拖拽、重复点选同一 BGM）不进栈；空栈时按钮置灰、无操作；撤销/重做后全量重绘并触发重校验。加载新时间线或清空时两栈清空。e2e 新增第 19 项断言（放最后）：重载示例时间线，空栈时两按钮置灰、Ctrl+Z 无操作；移除片段后撤销回到 4 行、10.5 秒，重做回到 3 行、8.0 秒；Ctrl+Z / Ctrl+Shift+Z 同样生效；新复制操作清空重做栈；轨道拖拽 +1 秒后撤销回到改前总时长。
- 项目文件版本化与未知字段容忍（2026-11-29，Concat 计划 P0-3）：timeline.json 顶层新增 `"agent-cut-project": 1` 格式版本号；旧文件缺失该字段时按版本 1 加载，版本号为 2（或 0、字符串等非法值）时明确报错拒绝加载并提示升级应用；未知顶层字段与未知 clip 字段不再丢弃——解析时收进 `extra`，保存时原样写回，新版应用加的字段不会被旧版保存丢掉（学 Concat 的 Residual 机制，全部原创实现）；校验仍严格拒绝非法值。Rust 侧 `Timeline::from_json` 统一做版本检查（Tauri 命令与 MCP 工具共用同一入口），前端 `parseTimeline` / `serializeTimeline` 同规则，内置示例时间线自带版本 1，复制/分割片段用对象展开、未知 clip 字段自动跟随。Rust 单测 4 项新增（缺失版本默认 1、版本 1 加载、版本 2/0 拒绝、未知字段往返保留），前端 node 断言 10/10（`npm run test:timeline`，新文件 `apps/agent-cut/e2e/timeline-format.mjs`）。
- 转场类型选择（2026-11-29，Concat 计划 P0-4）：转场从“只有时长”变成“类型 + 时长”——`cross-fade`（默认）、`fade-black`、`fade-white`、`wipe-left`、`wipe-right`、`dissolve`（旧版遗留，仍可加载）；旧名单词 `fade` 解析为 cross-fade、保存时写回规范名 `cross-fade`；非法类型加载时直接报错拒绝（不静默兜底为硬切：`plan_ffmpeg` 开头就校验，非法类型到不了渲染层）。前端转场行加类型下拉框（中文标签），改类型先拍快照、可撤销，只改类型不改时长、总时长不变；非法类型值在下拉框里多渲染一项原值选项并选中，值不丢、校验报错点名。渲染规划按类型映射到 ffmpeg xfade（`fade` / `fadeblack` / `fadewhite` / `wipeleft` / `wiperight` / `dissolve`）。Rust 单测 5 项新增（六种类型解析/序列化、fade 别名、缺失默认、非法拒绝、六种 xfade 映射 + 总时长不变），前端 node 断言 12/12，e2e 新增第 20 项断言（改左擦除后总时长不变、校验通过、摘要与轨道标记同步；再改淡入黑场同样不变；两次撤销依次回到左擦除、交叉淡化）。
- MCP 批量编辑与紧凑摘要（2026-11-29，Concat 计划 P0-5）：MCP 工具从 6 个扩到 8 个。`edit_apply` 一次接受一批时间线操作（加/删/移/复制/中点分割片段、改片段或转场时长、改转场类型、批量缩放、平移字幕、设置或清除 BGM，共 12 种），按顺序执行、一批算一步；复用前端 mutation 语义（删/移/复制/分割不碰转场数组，缩放时片段与字幕同倍数、四舍五入到 0.1 秒）；任一操作失败或最终校验不通过时整批拒绝、原时间线不变，不静默截断或修正；成功返回新时间线 JSON（未知字段保留）与紧凑摘要。`timeline_read` 只返回紧凑摘要——标题、比例、帧率、片段数、总时长、每片段 src / 时长 / 起止 / caption、转场数与类型、字幕数、BGM，不返回完整 JSON，省 context。MCP 单测新增 4 项（批量一次生效、分割/缩放/平移/BGM 组合、整批拒绝的五种失败、摘要字段齐全且明显小于完整 JSON），stdio 集成测试新增 3 段调用（摘要、批量生效、坏批次）。
- 自动更新器接通（2026-11-29，PUSH-51）：`TAURI_SIGNING_PRIVATE_KEY` 已由本机经 sealed-box 加密上传为仓库 Secret（PUT 201，GET 核查确认）；工作流四处 `includeUpdaterJson`（Linux、Windows、macOS 签名构建、macOS 无签名兜底）已全部改成 `true`，发版时产出 `latest.json` 与 `.sig`；同时查实 `APPLE_CERTIFICATE` 已不在仓库 Secrets 里（该 Secret 是无效数据，macOS 任务走无签名兜底即可）。
- 更新器产物缺失根因与修复（2026-11-29，PUSH-53）：PUSH-51 的发版构建跑完后 Release 里只有 7 个安装包、没有 `latest.json` 与 `.sig`。拉取三路构建日志查实：密钥已配（日志印着“更新器签名密钥：已配置”）、`includeUpdaterJson: true` 已生效，但打包阶段没有任何签名动作，`target/release/bundle/` 下一个 `.sig` 都没有，tauri-action 随后报 `Signature not found for the updater JSON. Skipping upload...`。根因是 `tauri.conf.json` 的 `bundle` 里漏了 `"createUpdaterArtifacts": true`——没有这一项，打包器根本不生成更新器产物；`includeUpdaterJson` 只让 tauri-action 拼装上传 `latest.json`，本身不产生签名文件。修复：`bundle` 加 `"createUpdaterArtifacts": true`（PUSH-51 文档里“`tauri build` 才会产出 `.sig` 与 `latest.json`”的说法已在 docs/RELEASE.md 里更正为正确机制）；本地 `tauri build` 验证见 STATUS.md PUSH-53 一节。
- 无头交互测试（`apps/agent-cut/e2e/`）：puppeteer-core + 系统 Firefox（WebDriver BiDi）驱动 `vite preview` 构建产物，真实点按验证拖拽改时长、选 BGM 与署名、波形真实解码、预览播放推进、检查更新浏览器预览、从时间线移除片段、片段上下移动换位、复制片段、转场时长编辑、批量设置片段时长、中点分割片段、批量缩放片段时长、片段时长微调、微调步进可配、字幕批量平移、批量缩放同步缩放字幕、快照式撤销 / 重做、转场类型选择，20/20 通过；脚本为 `npm run test:e2e`。
- release 工作流改为真打包：tag 触发，先过 fmt / clippy / test / 前端构建门禁，再由 `tauri-action` 在 Linux（.deb / .rpm / AppImage）、Windows（.msi / NSIS .exe）、macOS（.dmg / .app）三平台打包并发布到 GitHub Release；签名走 GitHub Secrets，未配时产物不签名，日志只打印配置状态不打印值；macOS 任务先校验 `APPLE_CERTIFICATE`（缺失、非 base64、非 PKCS#12、密码不匹配、未配签名身份时自动改走无签名构建，不再让无效证书拖垮整个发版）。
- 自动更新器插件已接入（`tauri-plugin-updater` 2.14.1）：密钥对已生成（私钥 `~/.tauri/agent-cut-updater.key`，不进仓库；公钥写入 `tauri.conf.json` 的 `plugins.updater.pubkey`，endpoints 指 GitHub Release 的 `latest.json`），插件在 `lib.rs` 注册；前端「检查更新」卡片已做好（`@tauri-apps/plugin-updater` 2.14.1，显示当前版本，检查出新版本才启用「下载并安装」，带下载进度，安装完重启生效；浏览器预览下只提示不可用、不联网；e2e 覆盖浏览器预览点按，10/10 通过）。`TAURI_SIGNING_PRIVATE_KEY` Secret 还没加（需用户把私钥贴进仓库 Secrets），所以工作流 `includeUpdaterJson` 仍保持 `false`。
- 移动端媒体选择接线：新命令 `pick_mobile_media`，移动端打开系统选择器（Android `ACTION_GET_CONTENT`，MediaStore 支撑；iOS `PHPickerViewController`，PhotoKit 支撑），只返回用户选中的文件；`capabilities/mobile.json` 只放行 `dialog:allow-open`；前端媒体卡片加「从手机相册选择」按钮；桌面端返回中文错误。真机未验证，见 `docs/MOBILE.md`。
- 手机链接复制到本地：新命令 `copy_mobile_media_to_local`，把选中的 `content://` / `file://` 链接复制到应用私有目录 `app_data_dir()/imports/`，文件名为 `import-<URI 哈希>.<扩展名>`（同一 URI 重选覆盖同一文件；无扩展名或不在白名单时为 `.bin`，字节原样复制，ffmpeg 可按内容探测格式）；读取走 fs 插件 `app.fs().open`（Android 端经 Kotlin 插件把 `content://` 解析成文件描述符，iOS 端 security-scoped 打开 `file://`），流式复制不整段进内存；前端选完自动逐个复制，成功就地换成本地路径，失败保留原样并汇总提示。`cargo check --target aarch64-linux-android` 通过；真机未验证，见 `docs/MOBILE.md`。
- 导入单个文件进索引：`MediaLibrary::add_file`（core）+ 新命令 `add_media_file`（Tauri）+ 新工具 `add_media_file`（MCP）：把用户明确给出的单个文件加入本地媒体索引，按扩展名识别类型并填入文件大小；重复添加返回已索引条目不重复；非媒体类型报错而非静默跳过（缺失路径、目录、非媒体文件均拒绝）。前端手机相册选择后，复制成功的文件自动调 `add_media_file` 入索引，之后可在媒体搜索中找到；无扩展名的 `.bin` 复制件无法识别类型时不入索引，但文件已在本地仍可用于渲染，提示里会说明有几个未入索引。
- 一键加到时间线（前端）：媒体搜索结果与手机选择结果里的视频 / 图片各带「加到时间线」按钮，点后追加为当前时间线的最后一个片段，片段表、总时长与轨道即时刷新并重校验；时长优先取 probe 的 ffprobe 时长，没有则按类型默认（视频 5 秒、图片 3 秒），加完提示第几个片段与时长、可在片段表里改；未加载时间线时提示先加载、不静默失败；音频行不给按钮、提示请用作 BGM，未识别类型的手机复制件（`.bin`）同样不给按钮。纯函数 `defaultClipDuration(kind, probe)` 在 `timeline.ts`，node 断言 10/10。
- 桌面端首次打包成功（`npm run tauri build`）：产出 Linux `.deb` / `.rpm` / `.AppImage`（0.1.0），解包冒烟启动通过；Tauri npm 侧升到 api 2.12.5 / cli 2.12.6 与 Rust crate 2.12.7 对齐；`tauri icon` 生成完整图标集，`tauri.conf.json` 显式声明 `bundle.icon`。
- 生产级文档：SECURITY.md、CONTRIBUTING.md、docs/RELEASE.md、docs/ARCHITECTURE.md。
- CI：fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit`；Dependabot 每周检查 cargo 与 npm。
- 界面重设计为深色专业剪辑器布局（`apps/agent-cut/src`，只改前端结构与样式）：顶部栏（品牌 + 连接角标 + 下载/清空）/ 三栏工作区（左：加载时间线、本地素材、应用更新；中：预览 + 时间线信息；右：BGM、波形、校验、渲染规划、渲染执行）/ 底部时间轴轨道通栏；深色底（#0f1013）、面板 #1a1b20、主色 #5aa2ff，卡片标题带主色竖条，片段块蓝渐变；窄屏（≤1100px）面板上下堆叠不横向溢出；未加载时间线时中间栏显示空态提示。所有原有按钮、输入框、结果区的 id 与 data-* 选择器、文案、事件绑定全部保留，e2e 7/7 未改动即通过；另修预览区 `[hidden]` 被作者样式盖掉、没播之前露出 img alt 文案的问题。
- 从时间线移除片段（前端）：片段表每行新增「移除」按钮（`data-del-clip`，与字幕删除同一事件委托模式），点后先停预览（预览按序号推进，删片段会错位），再从 `clips` 移除并刷新片段表、总时长、轨道与重校验；删空后显示“暂无片段”。e2e 新增第 8 项断言：示例时间线 4 个片段点第 2 个移除后剩 3 个，总时长 11.5 → 9.0 秒（转场只计前 n−1 个，少计一个 0.5 秒重叠），信息区同步为“3 个片段”。
- 片段上下移动（前端）：片段表「操作」列每行新增 ↑ / ↓ 按钮（`data-move-clip` + `data-dir`，与移除同一事件委托），点后先停预览再与相邻片段换位，刷新片段表、总时长、轨道并触发重校验；首行 ↑ 与末行 ↓ 置灰不可点；换位不改变片段集合，总时长不变。e2e 新增第 9 项断言（放在移除之前）：点第 2 个片段上移后第 1、2 行素材互换，总时长 11.5 秒不变，信息区仍为“4 个片段”，首行 ↑ 与末行 ↓ 均置灰。
- 复制片段（前端）：片段表「操作」列每行新增「复制」按钮（`data-dup-clip`，与移除/换位同一事件委托），点后先停预览再把该片段原样克隆一份插在它之后（caption 为字符串或 null，浅拷贝即可），刷新片段表、总时长、轨道并触发重校验；「操作」列宽 132px→180px。e2e 新增第 10 项断言（放最后）：示例时间线经移除剩 3 个片段后，点第 2 个片段复制，片段数 3 → 4，第 2、3 行素材相同，总时长 8.0 → 10.5 秒（多计一个 0.5 秒转场重叠），信息区同步为“4 个片段”。
- 转场时长编辑（前端）：「转场 / 背景音乐」区新增转场列表（`data-transition`，复用字幕行的 `.sub-row` 样式），每个转场一行：类型只读、时长可直接改（0.1 秒步进），改完总时长、轨道转场标记、转场摘要与校验即时更新；改时长只更新摘要文字、不重建输入行，避免打字中途丢焦点。转场时长须小于相邻两片段的时长，否则校验不通过（与后端 Rust `validate()` 同规则，不静默截断）；无转场时显示“无转场（片段之间直接硬切）”。e2e 新增第 11 项断言（放最后）：示例时间线转场 0.5 → 1 秒后总时长少 0.5 秒（动态读数断言），摘要与轨道标记同步为 1 秒；改成 3 秒（不小于相邻片段最短时长）时本地校验报“必须小于相邻片段时长”，改回 0.5 秒后总时长与校验都恢复。
- 批量设置片段时长（前端）：片段表上方新增批量操作条（number 输入，0.1 秒步进，默认 3 秒 + 「全部设为此时长」按钮，复用现有 `.row` / 输入 / `.mini` 样式），点后先停预览（预览按序号推进，改时长会错位），再把全部片段的 duration 一次改成输入值，刷新片段表、总时长、轨道并触发重校验；输入 ≤ 0 或非数字时不做任何事，只在批量条上提示“请输入大于 0 的时长（秒）。”，不静默截断、不自动修正；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己去改转场。e2e 新增第 12 项断言（放最后）：示例时间线批量设 4 秒后行数不变、每行时长都变成 4 秒，总时长 10.5 → 14.5 秒（动态读数断言）；再填 0 与空值点按钮，总时长不变。

### 变更

- puppeteer-core 24.43.1 → 25.18.1（开发依赖，e2e 驱动库；对应 Dependabot PR #6）：`npm run build`（tsc + vite build）通过，`npm run test:e2e` 7/7 通过（拖拽、BGM、波形、预览、检查更新均走新版 + 系统 Firefox WebDriver BiDi）；e2e 只用 `puppeteer.launch({ browser: "firefox", protocol: "webDriverBiDi" })`，该 API 在 v25 中未变，无代码改动。
- vite 6.4.1 → 8.3.8（开发依赖，构建工具；对应 Dependabot Issue #4）：Node 24.22.1 满足 vite 8 的 engines 要求（^20.19.0 || >=22.12.0）；`vite.config.ts` 用的 `defineConfig` / `configureServer` / `configurePreviewServer` / `Connect.NextHandleFunction` 在 v8 中未变，无代码改动；`npm run build`（tsc + vite build）通过，`npm run test:e2e` 7/7 通过（拖拽、BGM、波形、预览、检查更新均走 vite 8.3.8 构建产物 + 系统 Firefox WebDriver BiDi）。
- typescript 5.9.3 → 7.0.2（开发依赖，类型检查器；对应 Dependabot PR #5）：TS 7 为原生重写版，`tsconfig.json` 的严格模式、`bundler` 模块解析、`noEmit` 等选项均未变，无代码改动；`tsc --version` 报 7.0.2，`npm run build`（tsc + vite build）通过，`npm run test:e2e` 7/7 通过（拖拽、BGM、波形、预览、检查更新均走 TS 7 构建产物 + 系统 Firefox WebDriver BiDi）；lockfile 新增 20 个 `@typescript/typescript-*` 平台包。

### 修复

- `cargo fmt` 两处格式、`clippy::neg_cmp_op_on_partial_ord` 三处警告，工作区删除未用的 `authors`、`description` 字段。
- 测试从 6 个补到 77 个，全部通过（core 43、MCP 18 单元 + 1 stdio 集成、Tauri 15）。
- 字幕越界策略定为严格拒绝 + 修数据：测试时间线最后一条字幕 `end` 由 12 改为 10.5，与真实总时长一致。

### 已知未完成

- 拖拽、波形、预览、检查更新已在无头 Firefox 里真实点按验证通过（7/7，见 `apps/agent-cut/e2e/README.md`），但仍是浏览器预览模式，真机 Tauri 应用内的点按仍待补做。
- 移动端（Android / iOS）：接线已写好，真机未验证（无 Android SDK / Xcode，`gen/android/` 与 `gen/ios/` 均未生成，见 docs/MOBILE.md）；签名未配（无证书，准备清单见 docs/RELEASE.md）；release 工作流已随 `v0.1.0-dev` 实测跑通过（run 46126581718，四 job 全过，7 产物）；自动更新器插件与前端检查更新按钮已接好，但 `TAURI_SIGNING_PRIVATE_KEY` Secret 未加、`includeUpdaterJson` 仍为 `false`，更新检查还不能用。
- 音乐库目前 8 首示例曲目。
