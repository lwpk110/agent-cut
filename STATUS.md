# agent-cut 本机验证状态

验证时间：2026-11-28 12:16–12:35 CST（生产级升级轮）
验证机器：Ubuntu 24.04.5，磁盘剩 149G
验证目录：~/workspace/agent-cut-work/（干净目录，未碰 ~/workspace/agent-cut/ 克隆目录，未跑 git 命令，未推代码）

## Rust 工具链

- 安装方式：rustup 官方脚本，装到 ~/.cargo，未装系统目录
- cargo 1.100.1 (3acc79c0c 2026-11-05)
- rustc 1.100.1 (20ddd0171 2026-11-25)
- rustup 1.29.3

## 生产级升级已完成（本轮）

- 代码质量：`cargo fmt` 两处已修；clippy 3 处 `neg_cmp_op_on_partial_ord` 改成正向比较；工作区删除未用的 `authors`、`description`。
- 测试：16 个 core 测试 + 4 个 MCP 测试 = 20 个，全部通过（之前 6 个）。
- 文档：新增 SECURITY.md、CONTRIBUTING.md、CHANGELOG.md（0.1.0 未发布）、docs/RELEASE.md。
- CI：重写 ci.yml（fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit` 允许警告不阻塞）；新增 release.yml（tag 触发，打包说明占位，不跑签名）；新增 dependabot.yml（cargo 与 npm 每周）。
- 版本：工作区 version 0.1.0、edition 2021、license MIT；core 与 mcp 包加 `rust-version = "1.85"`；Cargo.lock 已收入仓库（4595 行，含 agent-cut-mcp）。
- MCP 骨架：`crates/agent-cut-mcp`，三个工具 `validate_timeline` / `plan_render` / `search_media` 的 JSON Schema；`validate_timeline_json` 已真实接到 core 做校验；二进制只打印工具清单 JSON，未接 MCP 协议。
- 工程规范：`.editorconfig`、`.gitattributes`（LF）、`.gitignore`（target / llm.toml / 用户素材不进仓）、`.cargo/config.toml`（用途说明）。

## 本轮本地验证（全部通过）

- `cargo fmt --all -- --check`：通过
- `cargo test -p agent-cut-core -p agent-cut-mcp`：20 passed，0 failed
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings`：通过，无警告
- `cargo run -q -p agent-cut-mcp`：打印三个工具名，验证通过
- YAML 校验（ci.yml、release.yml、dependabot.yml）：通过
- 密钥扫描（`ghp_` / `sk-` / `AKIA`，不含占位注释）：无命中

## Tauri Linux 依赖（已装好，2026-11-28）

之前缺失的 5 个 dev 包已装好：libwebkit2gtk-4.1-dev（含 libjavascriptcoregtk-4.1-dev）、libappindicator3-dev、libsoup-3.0-dev、librsvg2-dev、libgtk-3-dev。`cargo test --workspace` 与 `cargo clippy --workspace -- -D warnings` 本地均已通过，不再以 core + mcp 为准。上面“本地未通过”一段已过时，留作历史，勿再引用。

## 下一步最优先（2026-11-28 12:50 之后，已完成项见下）

1. 按 PUSH-08 → PUSH-14 的顺序，用 GitHub API 把本轮文件推到 `lwpk110/agent-cut`，一个清单一个 commit；注意 PUSH 清单本身不进仓库，`target/`（510M）不进仓库。
2. ~~装 Tauri Linux 开发依赖，再跑 `cargo test --workspace` 与 Tauri 构建验证~~ —— 已完成，见“Tauri Linux 依赖（已装好）”。
3. ~~接通 MCP 协议~~ —— 已完成（PUSH-15，rmcp stdio 三工具真实可调）；渲染执行也已接通（PUSH-16 core、PUSH-18 MCP、PUSH-19 Tauri 界面）。

## 渲染执行层（PUSH-16，2026-11-28 12:35–12:50 CST）

- 选型：放在 core 内新增模块 `crates/agent-cut-core/src/render_exec.rs`，不新建 crate。理由：复用 core 已有的 timeline 校验、`plan_ffmpeg`、`build_ass`，只用 `std::process` + `serde_json`，零新依赖；Tauri / MCP 调用方已依赖 core，无需新包边界与版本管理；若日后接第二种渲染后端再拆 crate。
- 功能：`render(timeline, output, confirm)`；`confirm=false` 时返回 `NotConfirmed` 且零副作用（不跑 ffmpeg、不写输出、不写 ASS，连校验错误都不返回，确认门先于校验）；`confirm=true` 时先校验 timeline，再规划 argv、写 ASS sidecar（输出同名 `.ass`）、子进程跑本地 ffmpeg，跑完用 ffprobe 校验，返回结构化 `RenderResult`（成功与否、时长、分辨率、是否有音频轨、ffmpeg 返回码、错误信息）。ffmpeg 非零退出返回 `Ok(success=false)` 而非 `Err`，以便调用方拿到返回码与 stderr；`Err` 只用于执行前失败（未确认、非法 timeline、进程无法启动、ASS 写失败）。只调本地 ffmpeg/ffprobe，不联网、不发布。`render_with_tools` 允许测试注入 ffmpeg/ffprobe 路径；`parse_ffprobe_json` 独立可测。
- 测试：core 从 16 个增至 27 个，全部通过（新增 11 个：确认缺省不执行、未确认时非法 timeline 也先拒、非法 timeline 拒绝执行×2、ffprobe JSON 解析×3、ffmpeg 失败结构化返回、缺失 ffmpeg 二进制报 IO 错、Python 样片 ffprobe 实测解析、0.5 秒最小时间线真实渲染）。真实渲染测试只用 0.5 秒单色块，无长渲染。
- 门禁（core 范围）：`cargo fmt -p agent-cut-core -- --check` 通过；`cargo test -p agent-cut-core` 27 passed；`cargo clippy -p agent-cut-core --all-targets -- -D warnings` 通过。注意：`cargo fmt --all --check` 在本轮末尾对 mcp 包失败，原因是同期另一路工作新增/改了 `crates/agent-cut-mcp/src/server.rs` 等文件且未格式化，与本轮改动无关；不要用 `cargo fmt --all` 去改那些文件。
- 真实渲染验证：用《长生纪年》测试时间线 `timeline-csjn-test.json` 重渲染，4 张原素材路径均存在，直接使用，未用色块替代。字幕策略已定为严格拒绝 + 修数据：源 JSON 最后一条字幕已由 `end=12` 改为 `end=10.5`（与真实总时长 10.5 秒一致），前端内置示例同步改了，验证时的内存钳制适配已去掉，直接用 `render_exec::render` 重渲染。输出 `out/csjn-rust-12s.mp4`（+ 同名 `.ass`），`out/` 不进仓库；重渲染后 md5 仍与 Python 版一致。
- ffprobe 对比（Rust 版 vs Python 版 `~/workspace/video-edit-v1/out/csjn-test-12s.mp4`）：

  | 指标 | Python 版 | Rust 版 |
  |---|---|---|
  | 时长 | 10.500000 s | 10.500000 s |
  | 分辨率 | 1080×1920 | 1080×1920 |
  | 编码 | h264，30 fps | h264，30 fps |
  | 音频轨 | 无 | 无 |
  | 文件大小 | 2,605,663 字节 | 2,605,663 字节 |
  | 码率 | 1,985,267 | 1,985,267 |
  | md5 | c40c580321030f6f2083417cd541153f | c40c580321030f6f2083417cd541153f |

  两版字节完全相同（md5 一致），不只是指标一致。注：文件名虽叫 12s，实际时长一直是 10.5 秒（标题里也写了 10.5 秒），两版皆然。
- 遗留问题：字幕越界问题已解决（策略：严格拒绝 + 修数据，见 timeline.rs 文档与 ARCHITECTURE.md）。下一步：把 `render` 接到 MCP `plan_render` 之后（需用户确认的工具调用）与 Tauri 界面。

## MCP render 工具（PUSH-18，2026-11-28）

- MCP 新增第 4 个工具 `render`（`timeline_json` / `output` / `confirm` 均必填）。流程：调用方先调 `plan_render` 拿到分镜、ffmpeg 参数与输出路径并展示给用户，用户明确确认后才调 `render` 且 `confirm=true`；确认门先于解析与校验，`confirm=false` 或缺失时零副作用。执行层复用 core `render_exec::render`，返回结构化 `RenderResult`（成功与否、时长、分辨率、有无音频轨、返回码、错误）。
- 测试：MCP 单元由 7 个增至 10 个（未确认拒绝执行且无文件、非法 timeline 拒绝、0.5 秒最小时间线真实渲染成功）；stdio 集成测试新增 `render` 三次调用（未确认拒、非法拒、0.5 秒真实渲染成功，1080×1920、无音频轨）。
- 门禁：`cargo fmt -p agent-cut-mcp -- --check`、`cargo test -p agent-cut-mcp`（10 单元 + 1 集成）、`cargo clippy -p agent-cut-mcp --all-targets -- -D warnings` 均通过。

## Tauri 渲染接入界面（PUSH-19，2026-11-28）

- Tauri 新增 `render_timeline(json, output, confirm: Option<bool>)` 命令，`confirm` 缺省 `false`，只在用户点「确认渲染」后传 `true`；ffmpeg 失败仍返回 `Ok(RenderResult{success:false})` 以便前端显示返回码与错误。命令数由 3 个增至 4 个（后在 PUSH-20 增至 6 个）。
- 前端新增「渲染执行」卡片：确认按钮只在“校验通过 + 已生成参数预览 + Tauri 可用”时启用；执行中显示状态；执行完显示 ffprobe 校验结果（输出路径、时长、分辨率、有无音频轨、返回码）。浏览器预览模式下按钮禁用并说明。
- 测试：Tauri 命令测试 4 个（校验/规划往返、未确认拒绝、`None` 与 `Some(false)` 均拒且无文件、非法 timeline 拒绝、0.5 秒真实渲染成功）。
- 门禁：`cargo fmt --all -- --check`、`cargo test --workspace`（Tauri 4 + core 27 + MCP 10 + 1 集成）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## 媒体搜索接真实索引（PUSH-20，2026-11-28）

- core 新增 `MediaLibrary::index_roots` / `add_root_and_index` 与 `IndexReport`（`indexed` / `total_items` / `skipped_roots`）：递归扫描已添加的文件夹，只索引视频/图片/音频（按扩展名识别），重复扫描不重复，不存在的目录跳过并上报，绝不读 `roots` 之外的路径；`MediaKind::from_name` 集中解析 kind 名，MCP 与 Tauri 共用。
- MCP 新增第 5 个工具 `add_media_root`，server 的 library 改为 `Arc<Mutex<MediaLibrary>>`；stdio 集成测试覆盖缺失路径拒绝、真实文件夹索引成功且随后可搜到。
- Tauri 新增 `add_media_root` / `search_media` 命令（managed state + 锁，逻辑在可直接测试的 `*_impl` 函数里）；前端新增「本地素材」卡片（输入路径添加并索引、按文件名与类型搜索）。
- 测试：core 27 → 32（索引 4 个 + `from_name` 1 个）、MCP 10 → 12 单元、Tauri 4 → 6。
- 门禁：`cargo fmt --all -- --check`、`cargo test --workspace` 全过、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## Tauri dev 实测（PUSH-21，2026-11-28）

- `tauri dev` 实测：首次 `cargo` 不在 PATH 报错一次（`failed to run 'cargo metadata'`），属环境变量问题，补上 `~/.cargo/bin` 后正常。随后在 `xvfb-run -a` 下跑 `npm run tauri dev`，426 个 crate 编译通过（2 分 16 秒），应用二进制正常启动运行（`Running …/target/debug/agent-cut`），仅两条无害的 libEGL DRI3 警告（虚拟显示无 GPU，可预期）；240 秒超时后正常结束，未见崩溃或 webview 报错。
- 局限：本次实测只验证到“dev 模式能跑起来”，未在界面里实际点按校验/渲染按钮——无头环境下无法点按。命令层面的真实往返由 Tauri 命令单元测试覆盖（validate / plan / render 三命令，含 0.5 秒真实渲染）；前端当前构建另做 `npm run preview` 冒烟验证：index 与 JS 均返回 200。
- 文档：CHANGELOG.md 更新为当前状态（Tauri 六命令、MCP 五工具、渲染执行、时间轴前端、真实索引；测试总数 51；已知未完成改为前端无拖拽/波形/预览播放、移动端未验证、签名未跑、音乐库为空）；ARCHITECTURE.md 新增 MCP 一节、「手机素材」一节更新为已落地实现；本文件修正已过时的 Tauri 依赖段落。
- 门禁（终态）：`cargo fmt --all -- --check`、`cargo test --workspace`（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6，共 51）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## 音乐库第一批入库（PUSH-22，2026-11-28）

- 4 首无版权曲目已收集进 `assets/music/`（13:11–13:12 CST 下载截取，13:26 本轮推送）：Monkeys Spinning Monkeys、Industrial Revolution（Kevin MacLeod，CC BY 3.0，需署名）、Handel《和谐的铁匠》、Bizet《卡门》前奏曲（CC0）；均为前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz。
- 验证：4 个文件 md5 各不相同（大小同为 481115 字节系巧合，已核对 md5 与时长）；ffprobe 校验时长 30.0 / 30.0 / 29.99（Ogg 帧对齐所致）/ 30.0 秒，与 `SOURCES.md` 所述一致。
- `.gitignore` 早已放行这 4 首曲目与 `SOURCES.md`，用户自传音乐仍不进仓库；`SOURCES.md` 含许可链接、来源页、下载直链与 CC-BY 署名行。
- 文档同步：CHANGELOG.md 新增音乐库条目，「已知未完成」改为“只有 4 首示例曲目，尚未接入时间轴 BGM 选择界面”；本文件「下一步」去掉已完成的音乐收集项。
- 门禁：无代码改动，无需 cargo 测试；ffprobe 校验 4 首全部通过。

## 前端体验升级（PUSH-23，2026-11-28）

- 时间轴轨道：横向条块按时长等比显示（48px = 1 秒），转场以小标记插在片段之间；拖右边缘改时长（0.1 秒步进，最短 0.1、最长 60 秒），拖动中总时长、表格输入框、轨道宽度即时同步，松手后重绘并自动重校验。
- 波形：Web Audio API 本地解码音频画 160 柱波形；优先解码当前 BGM（Tauri 内经 convertFileSrc 读本地路径），无 BGM 或浏览器预览时可自选音频文件；解码失败降级显示占位条并注明，不阻塞界面；不上传。
- 预览播放：按时间线顺序逐个播片段，视频直接播、图片按时长停留；显示当前片段序号/字幕/时长；转场不做精确模拟，只做顺序粗看，界面与文档都已说明局限。CSP 加 `media-src 'self' asset: https://asset.localhost`，否则 `<video>` 播不了本地 asset 协议文件。
- 验证：`npm run build`（tsc + vite）通过；`vite preview` 冒烟 index 与 JS 均返回 200，产物 JS 含拖拽/波形/预览关键字。局限：无头环境下未真实点按拖拽与播放按钮，交互逻辑靠代码审查 + 构建验证；拖拽与播放需在真机 Tauri 应用里点按确认。

## 桌面端发布流程（PUSH-24，2026-11-28）

- 产物（`target/release/bundle/`，均已生成）：`agent-cut_0.1.0_amd64.deb`（2,995,818 字节，sha256 c5772a14…）、`agent-cut-0.1.0-1.x86_64.rpm`（3,000,731 字节，sha256 b0708549…）、`agent-cut_0.1.0_amd64.AppImage`（33,524,789 字节，sha256 79e4fa8c…）。产物本身不进仓库（`target/` 已忽略），SHA256 记在 docs/RELEASE.md。
- 冒烟：.deb 解包后 `ldd` 无缺失依赖，`xvfb-run` 下启动 25 秒不退出，仅两条可预期的 libEGL DRI3 警告；AppImage 解包后 AppRun 同样 25 秒稳定运行，AppDir 内含 agent-cut.png 与 .desktop。
- 修掉的三处构建问题：① Tauri Rust crate 2.12.7 与 npm `@tauri-apps/api` 2.9.0 主次版本不一致，`tauri build` 直接拒绝——npm 侧升到 api 2.12.5 / cli 2.12.6；② 缺 `libdbus-1-dev`（`libdbus-sys` 构建脚本 panic）与 5 个 dev 包的 `.so` 链接缺失——装好 libdbus-1-dev 与 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev；其中 libzstd-dev 依赖的 libzstd1 精确版本与系统 `+hatch2` 版冲突，沿用之前做法把 libzstd-dev 的 .deb 重打包放宽依赖后安装，系统 lib 未降级；③ AppImage 打包 panic “couldn't find a square icon”——原因是 `tauri.conf.json` 未声明 `bundle.icon`，打包器根本没发现 `src-tauri/icons/`（.deb 数据目录里一个图标都没有）；用 `tauri icon` 生成完整图标集（52 个文件）并在配置里显式列出 6 个主图标后通过。
- 另：首次 `tauri build` 因运行环境重启而中断、无产物，之后重跑；构建中途 dpkg 锁曾被系统自身的 os-intent 回放进程占用，等了约 90 秒后装包成功。
- 签名仍未跑（无证书）：具体步骤已写进 docs/RELEASE.md（macOS Developer ID + notarize、Windows Authenticode、更新器密钥对、Linux 附 SHA256）。
- 门禁（终态）：`cargo fmt --all -- --check`、`cargo test --workspace`（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6，共 51）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## 下一步最优先（2026-11-28，PUSH-24 之后）

1. 按 PUSH-23 → PUSH-24 的顺序，用 GitHub API 把本轮文件推到 `lwpk110/agent-cut`，一个清单一个 commit；PUSH 清单本身、`target/`、`node_modules/`、`dist/`、`out/`、打包产物（.deb / .rpm / .AppImage）不进仓库。
2. 真机点按验证：打开打包好的应用，实际拖一次片段、画一次 BGM 波形、播一次预览，确认三样在真机上可用；接音乐库 BGM 选择界面（4 首曲目已入库）。
3. 签名与自动更新：按 docs/RELEASE.md 准备证书与更新器密钥对，把 release 工作流从占位改成真打包 + 签名；移动端 MediaStore / PhotoKit 真机验证。
