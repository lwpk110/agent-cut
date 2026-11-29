# PUSH-25 — 音乐库 BGM 选择界面

功能名：BGM 选择界面（4 首无版权曲目点选设为时间线 bgm，CC BY 显示署名行）

commit message 建议：`feat(frontend): 音乐库 BGM 选择界面与打包资源解析`

涉及文件：

- apps/agent-cut/src-tauri/src/lib.rs — 新命令 `resolve_bundled_music(file)`：白名单只认 4 个已入库文件名，`..` 与任意路径拒绝；按资源目录、开发目录、cwd 三组候选解析绝对路径；新增 2 个单元测试（拒绝未知文件与遍历、资源目录解析成功与缺失报错）。Tauri 命令由六个变七个。
- apps/agent-cut/src-tauri/tauri.conf.json — `bundle.resources` 用 map 写法把 4 首曲目打包为资源 `music/<file>`（源路径相对 src-tauri 为 `../../../assets/music/`）。
- apps/agent-cut/src/main.ts — 「背景音乐（音乐库）」卡片：4 首曲目点选、音量输入、移除 BGM、署名行显示（CC BY 抄 SOURCES.md 原文，CC0 显示无需署名）；Tauri 内调新命令解析绝对路径，浏览器预览下降级为相对路径并注明仅演示；波形解码在预览模式下支持从 `/music/<file>` 取音乐库曲目解码；选完自动重校验。
- apps/agent-cut/src/style.css — `.bgm-track` 样式（已选态高亮）。
- apps/agent-cut/vite.config.ts — 开发/预览服务器在 `/music/<file>.mp3` 下提供仓库音乐库文件（只放行 .mp3、禁 `..`），供波形解码用，不进构建产物。
- apps/agent-cut/package.json — 新增 dev 依赖 `@types/node`（vite.config.ts 用 node: 模块需要类型）。
- apps/agent-cut/package-lock.json — 随上条同步更新。
- CHANGELOG.md — 新增 BGM 选择界面条目，「已知未完成」更新（交互已无头验证、音乐库仍只有 4 首）。
- STATUS.md — 追加 PUSH-25 一节；顺手修正 PUSH-24 的 AppImage 大小笔误（33,524,789 → 81,644,024，与 docs/RELEASE.md 一致）。

不列入清单（不推）：PUSH-25 清单本身；`dist/`、`node_modules/`、`target/`、`out/`；`assets/music/`（PUSH-22 已推）。

验证：`cargo fmt --all -- --check`、`cargo test -p agent-cut --lib`（8 个通过，含 2 个新增）、`cargo clippy -p agent-cut --all-targets -- -D warnings`、`npm run build` 均通过；BGM 选择与署名、波形解码由 PUSH-26 的无头交互测试真实点按验证。timeline JSON 字段没动，渲染确认门没动，不联网、不上传。
