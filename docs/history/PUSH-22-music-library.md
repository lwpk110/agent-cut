# PUSH-22 — 音乐库第一批 4 首无版权曲目入库

功能名：`assets/music/` 首批无版权音乐 + 来源文档 + 变更日志同步

commit message 建议：`feat(music): 首批 4 首无版权音乐入库（CC BY/CC0，30 秒截取）`

涉及文件：

- assets/music/monkeys-spinning-monkeys.mp3 — Kevin MacLeod，CC BY 3.0，前 30 秒截取 + 尾部 2 秒淡出，MP3 128k
- assets/music/industrial-revolution.mp3 — Kevin MacLeod，CC BY 3.0，同上
- assets/music/handel-harmonious-blacksmith.mp3 — Handel，Musopen 录音，CC0，同上
- assets/music/carmen-prelude.mp3 — Bizet，Musopen 录音，CC0，同上
- assets/music/SOURCES.md — 每首的许可、来源页、下载直链、署名行、校验记录
- CHANGELOG.md — 新增音乐库条目；「已知未完成」改为“只有 4 首示例曲目，尚未接入时间轴 BGM 选择界面”
- STATUS.md — 追加 PUSH-22 一节；「下一步最优先」更新为 PUSH-22 之后，音乐收集项划掉

不列入清单（不推）：PUSH-22 清单本身；`assets/music/` 内其他文件（无）；`out/`、`target/`、`node_modules/`、`dist/`。

验证：4 个 mp3 md5 各不相同（大小同为 481115 字节系巧合，已核对）；ffprobe 校验时长 30.0 / 30.0 / 29.99 / 30.0 秒，与 SOURCES.md 一致；`.gitignore` 已放行这 4 首曲目与 SOURCES.md。无代码改动，无需 cargo 测试。
