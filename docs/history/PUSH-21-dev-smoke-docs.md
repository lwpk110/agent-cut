# PUSH-21 — Tauri dev 实测 + 文档收尾

功能名：`tauri dev` 实测与文档更新到当前状态

commit message 建议：`docs: tauri dev 实测记录与变更日志更新`

涉及文件：

- STATUS.md — 修正已过时的 Tauri 依赖段落（5 个 dev 包已装，`cargo test --workspace` 本地已通过）；追加 PUSH-18 / PUSH-19 / PUSH-20 / PUSH-21 四节；「下一步最优先」更新为 PUSH-18 → PUSH-21 推送、桌面发布流程、前端体验升级。
- CHANGELOG.md — 更新为当前状态：Tauri 六命令、MCP 五工具、渲染执行层、时间轴前端、真实媒体索引；删除已过时的“MCP 未接 SDK”条目；测试总数更新为 51 个；已知未完成改为前端无拖拽/波形/预览播放、移动端未验证、签名未跑、音乐库为空。
- docs/ARCHITECTURE.md — 新增「MCP 服务器」一节（五个工具、stdio、确认流程、与 Tauri 共用索引）；「手机素材」一节已在 PUSH-20 更新。

不列入清单（不推）：PUSH-21 清单本身；`/tmp` 下的 preview 日志。

`tauri dev` 实测结果（记入 STATUS.md）：首次因 `cargo` 不在 PATH 报错一次（`failed to run 'cargo metadata'`），补上 `~/.cargo/bin` 后正常；在 `xvfb-run -a` 下跑 `npm run tauri dev`，426 个 crate 编译通过（2 分 16 秒），应用二进制正常启动运行，仅两条无害的 libEGL DRI3 警告（虚拟显示无 GPU，可预期），240 秒超时后正常结束，未见崩溃或 webview 报错。局限：无头环境下未实际点按界面按钮，命令层真实往返由 Tauri 命令单元测试覆盖；前端当前构建另做 `npm run preview` 冒烟验证，index 与 JS 均返回 200。

验证：`cargo fmt --all -- --check` 通过；`cargo test --workspace` 全过（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6，共 51）；`cargo clippy --workspace --all-targets -- -D warnings` 通过；`npm run build` 通过。
