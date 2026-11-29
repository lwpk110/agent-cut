# PUSH-41 — 界面重设计：深色专业剪辑器布局（替代卡片堆叠）

功能名：深色编辑器布局重设计：顶部栏 + 左中右三栏工作区 + 底部时间轴轨道，全部功能与选择器保持不变

commit message 建议：`feat(ui): 深色编辑器布局重设计`

涉及文件：

- apps/agent-cut/src/style.css — 全量重写为深色主题：底色 #0f1013、面板 #1a1b20、边框 #2a2b32、文字 #e9eaee、主色 #5aa2ff（按钮用 #2f6fe0 保证白字对比）；顶部栏 52px（品牌色块 + 标题 + 角标 + 导出/清空）；工作区 grid 三栏（左 288px / 中自适应 / 右 320px）+ 底部轨道通栏，各栏桌面端独立滚动；卡片标题带 3px 主色竖条；片段块蓝渐变 + 主色边框；波形/预览深色底；细滚动条；≤1100px 单列堆叠（轨道排在编辑区之后、右栏之前），≤720px 品牌区换行、角标文字可折行、副标题隐藏。
- apps/agent-cut/src/main.ts — 只改界面结构与两处配色，其余逻辑零改动：`renderShell()` 重排为 topbar / workbench（panel-left：加载 + 素材 + 更新；stage：空态提示 + 预览 + 时间线信息；panel-right：BGM + 波形 + 校验 + 规划 + 渲染；timeline-dock：轨道）+ 片段表包一层 `.table-wrap`（窄屏横向滚动不撑页面）；文件头注释“最小可用版”→“深色编辑器布局”；`setTimeline`/`清空` 里开关新增的 `#stage-empty` 空态提示；波形填色改深色适配（真波形 #5aa2ff、占位 #565863）；`下载 timeline.json` / `清空` 按钮移到顶部栏（id 不变，事件绑定不动）。所有原有 id、data-* 属性、文案含义、事件绑定全部保留。
- CHANGELOG.md — 「新增」补界面重设计条目。
- STATUS.md — 追加 PUSH-41 一节；下一步最优先第 4 条更新为界面重设计已完成，下一项仍为时间线移除按钮。

不列入清单（不推）：PUSH-41 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`apps/agent-cut/e2e/shot-ui-tmp.mjs` 与 `shot-ui-debug.mjs`（临时截图/诊断脚本，用完已删）；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）；`/tmp/ui-redesign-shots/` 截图（临时验证产物）。

验证：本轮无 Rust 改动，Rust 门禁（fmt / clippy / cargo test / Android 交叉检查）未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 7/7 通过（拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走新版深色布局 + 系统 Firefox WebDriver BiDi，e2e 未改动、选择器零丢失）；浏览器预览截图检查通过——桌面 1280×900 空态与加载后、窄屏 390×844 加载后三处 `scrollWidth == innerWidth` 均无横向溢出（窄屏曾有 85px 溢出：`.brand` 的 `flex: 0 0 auto` 拒绝收缩导致角标撑出，已改为窄屏占满一行内部换行后复测通过；轨道内片段块超出属于横向滚动器内正常内容）；截图目视无重叠：顶部栏、左中右三栏、底部轨道、空态提示、右栏校验/规划/渲染均正常；另修了一个旧问题——作者样式的 `display: block` 会盖掉 `[hidden]`，没播之前预览区一直露出 img 的 alt 文案“预览画面”，已加 `.preview-stage [hidden] { display: none !important; }`，修完重跑构建与 e2e 仍 7/7。

未做（留待下一步）：真机验证——桌面端打开打包好的应用（dev 预发布产物还是旧界面，需重新打包发版后）实际点按拖拽、波形、预览、BGM 与「加到时间线」，确认深色布局在 Tauri 窗口内的真实观感与窗口尺寸变化时的表现；移动端真机上验证窄屏堆叠布局；给已加到时间线的片段加“从时间线移除”按钮；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。
