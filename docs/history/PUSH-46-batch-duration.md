# PUSH-46 — 批量设置片段时长（片段表上方批量条，一键全部设为此时长）

功能名：批量设置片段时长：片段表上方加批量操作条，填一个时长点「全部设为此时长」，全部片段 duration 一次改完

commit message 建议：`feat(frontend): 批量设置片段时长`

涉及文件：

- apps/agent-cut/src/main.ts — 文件头注释“做十一件事”补为“做十二件事”并加第 12 条；「片段」区表格上方加批量条（`<div class="row" id="batch-bar">`：number 输入 `#batch-duration-input`，0.1 步进，默认 3 秒 + `.mini` 按钮 `#batch-all-btn`「全部设为此时长」+ 提示 `#batch-msg`，复用现有 `.row` / number 输入 / `.mini` 样式，未引入新设计语言）；新增 `setAllClipDurations()`：输入 ≤ 0 或非数字时不做任何事，只在批量条上提示“请输入大于 0 的时长（秒）。”，不静默截断、不自动修正；合法时先停预览（预览按序号推进，改时长会错位），再把全部片段 duration 设为输入值，刷新片段表、总时长、轨道并触发重校验；新时长若不大于转场时长，本地校验会按后端同规则报错，由用户自己去改转场，这里不自动改转场；`wireEvents()` 里给按钮接 click。
- apps/agent-cut/e2e/interaction.mjs — 文件头“八件事”补为“九件事”并加第 9 条；新增第 12 项测试（放最后，转场测试之后）：批量设 4 秒后行数不变、每行时长都变成 4、总时长按“各片段时长之和减去转场重叠”同步变化（动态读数断言）；再填 0 与空值点按钮，总时长不变且有“大于 0”提示。
- CHANGELOG.md — 「新增」补批量设置片段时长条目；无头交互测试条目 11/11→12/12。
- STATUS.md — 追加 PUSH-46 一节；下一步更新为：dev 预发布需重打 + 真机验证 + 再下一个功能二选一：分割片段（中点切分）或批量缩放时长。

不列入清单（不推）：PUSH-46 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 12/12 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、片段上移换位、从时间线移除片段、复制片段、转场时长编辑、批量设置片段时长）。新测试首跑即通过：批量设 4 秒后 4 行时长 4/4/4/4，总时长 10.5 → 14.5 秒（4×4 − 1.5 转场重叠）；填 0 与空值后总时长保持 14.5 秒。

远程核查（本轮）：v0.1.0-dev 预发布已含 PUSH-46——tag 指向 998f72ae，Release run 46192118419 与 CI run 46192065965 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz）；main 最新提交 998f72ae；0 个 open issue。

dev 预发布已再打（本轮核查）：删旧 Release（id 461849348）与 tag 后重打 v0.1.0-dev 到 998f72ae，Release run 46192118419（verify、Linux、Windows、macOS 四 job 全过）与 CI run 46192065965 均 completed success。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。

未做（留待下一步）：真机验证——桌面端打开打包好的应用实际点按批量条；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
