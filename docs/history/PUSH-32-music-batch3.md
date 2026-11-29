# PUSH-32 — 音乐库第三批（8 首）

功能名：音乐库扩到 8 首：Carefree（CC BY）+ Vivaldi《四季·春》Allegro（公有领域）

commit message 建议：`feat(music): 音乐库第三批：Carefree + Vivaldi 春 Allegro`

涉及文件：

- assets/music/carefree.mp3 — 新文件：Kevin MacLeod《Carefree》，原曲 3 分 25 秒，前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，30.0 秒，md5 3a579d4527abfbc4b78b53fb60c9e78a。
- assets/music/vivaldi-spring-allegro.mp3 — 新文件：Vivaldi《四季》Op. 8 之春，RV 269 第一乐章 Allegro，The Modena Chamber Orchestra 演奏，Musopen 录音，Public Domain Mark 1.0。原曲 3 分 34 秒，前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，30.0 秒，md5 5271243595fe1c7f2f0949ec7ca3b9fe。
- assets/music/SOURCES.md — 新增第 7、8 条目（来源页、下载直链、许可、署名行）；标题改为“第三批”，放行曲目数 6→8，校验节“六首”→“八首”。注意：Carefree 来源页只显示 CC BY 署名条件、未标版本号，SOURCES.md 与前端署名行均只写 CC BY，不写版本号（与 Sneaky Snitch 同例）；Vivaldi 录音是 Public Domain Mark 1.0，不是 CC0，SOURCES.md 写“公有领域”，前端许可标签也写“公有领域”，不冒充 CC0。
- .gitignore — 放行 2 个新文件，注释 6→8 首。
- apps/agent-cut/src-tauri/src/lib.rs — `BUNDLED_MUSIC_FILES` 由 `[&str; 6]` 扩为 `[&str; 8]`，加 2 个文件名。
- apps/agent-cut/src-tauri/tauri.conf.json — `bundle.resources` 加 2 条 map。
- apps/agent-cut/src/main.ts — `BUNDLED_TRACKS` 加 2 条（Carefree 许可 "CC BY" + 署名行原文；Vivaldi 许可 "公有领域"、署名 null）；两处“6 首”改为“8 首”；修掉两处过期文案：无署名曲目提示由写死的“CC0 曲目，无需署名。”改为按许可显示（`${track.license}曲目，无需署名。`），否则 Vivaldi 会被错标为 CC0；`selectBgmTrack` 注释里白名单“4 个文件名”改为 8 个（PUSH-25 之后一直没改）。
- CHANGELOG.md — 新增第三批条目，BGM 行“6 首/白名单 6 个”改为 8，已知未完成“目前 6 首”改为“目前 8 首”。
- STATUS.md — 追加 PUSH-32 一节，更新下一步最优先。

不列入清单（不推）：PUSH-32 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`/tmp` 下的两个原曲下载（已删）与 libzstd 重打包临时目录（已删）。

验证：两首原曲下载自 upload.wikimedia.org 转码直链，ffprobe 核对时长与来源页一致（205.14 秒 / 214.03 秒）；截取后 ffprobe 均为 30.0 秒、mp3、44.1kHz、128k，8 个文件 md5 各不相同；`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过：core 32、MCP 12 单元 + 1 stdio 集成、Tauri 10）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（6/6）均通过。新曲目未单独在 e2e 里点按（既有断言仍走 Monkeys Spinning Monkeys），解码路径与已验证曲目相同（同编解码参数）。

环境修复：本轮 `cargo test --workspace` 初次跑时 Tauri 包链接失败（缺 libgtk-3、libsoup-3.0、libjavascriptcoregtk-4.1、libgdk-3、libgdk_pixbuf-2.0 的 .so），系环境重启后 dev 包丢失——与 PUSH-30 完全相同的复发问题；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev（已在）、librsvg2-dev、libayatana-appindicator3-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级）。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。
