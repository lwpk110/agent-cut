# PUSH-30 — 音乐库第二批（6 首）

功能名：音乐库扩到 6 首：Sneaky Snitch（CC BY）+ Für Elise（CC0）

commit message 建议：`feat(music): 音乐库第二批：Sneaky Snitch + Für Elise`

涉及文件：

- assets/music/sneaky-snitch.mp3 — 新文件：Kevin MacLeod《Sneaky Snitch》，原曲 2 分 17 秒，前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，30.0 秒，md5 daa3a41cf878698bcd782c3df8aca8dc。
- assets/music/fur-elise.mp3 — 新文件：Beethoven《Für Elise》，Gaodifan 演奏，原曲 2 分 57 秒，前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，30.0 秒，md5 631b7442859d51c4a2339219b36b7130。
- assets/music/SOURCES.md — 新增第 5、6 条目（来源页、下载直链、许可、署名行）；标题改为“第二批”，放行曲目数 4→6。注意：Sneaky Snitch 来源页只显示 CC BY 署名条件、未标版本号，SOURCES.md 与前端署名行均只写 CC BY，不写版本号。
- .gitignore — 放行 2 个新文件，注释 4→6 首。
- apps/agent-cut/src-tauri/src/lib.rs — `BUNDLED_MUSIC_FILES` 由 `[&str; 4]` 扩为 `[&str; 6]`，加 2 个文件名。
- apps/agent-cut/src-tauri/tauri.conf.json — `bundle.resources` 加 2 条 map。
- apps/agent-cut/src/main.ts — `BUNDLED_TRACKS` 加 2 条（Sneaky Snitch 许可写 "CC BY"，署名行原文；Für Elise 许可 "CC0"）；两处“4 首”改为“6 首”。
- CHANGELOG.md — 新增第二批条目，BGM 行“4 首/白名单 4 个”改为 6，已知未完成“只有 4 首”改为“目前 6 首”；另顺手修正 Tauri 命令数“六个”→“八个”（PUSH-20/25/28 之后一直没改）。
- STATUS.md — 追加 PUSH-30 一节，更新下一步最优先。

不列入清单（不推）：PUSH-30 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`/tmp` 下的两个原曲下载。

验证：两首原曲下载自 upload.wikimedia.org 转码直链，ffprobe 核对时长与来源页一致（136.63 秒 / 176.61 秒）；截取后 ffprobe 均为 30.0 秒、mp3、44.1kHz、128k，6 个文件 md5 各不相同；`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（6/6）均通过。另：本轮初次跑 `cargo test --workspace` 时 Tauri 包链接失败（缺 libgtk-3 等 .so），系环境重启后 5 个 dev 包丢失，已按 PUSH-24 旧法重装（libzstd-dev 仍需重打包放宽 libzstd1 版本依赖，系统 lib 未降级）。
