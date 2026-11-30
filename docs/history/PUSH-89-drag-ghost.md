# PUSH-89 — 拖拽幽灵块（P1-3 收尾第十件·落点拖拽的视觉跟随）

- 时间：2026-11-30 23:26 轮
- 提交：9ccf2cd6（内容提交）+ 清单同步提交 9a0d5cea + 发版结论补充（本提交）
- 发版：v0.1.0-dev 重打到 9a0d5cea（tag 已验证）；Release run
  46453304145 completed SUCCESS（2026-12-01 00:03 CST 核查，5 jobs 全过，
  含 Android APK；发版 15 个产物，含 arm64-debug APK + latest.json，
  Pre-release）；CI run 46453148400（9a0d5cea）与 46452822768（9ccf2cd6）
  均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十件——补上 PUSH-85 已知限制里的最后一项：
  “拖动中只有目标行高亮，没有跟随的幽灵块”。落点拖拽进行中，
  目标轨道上跟随指针显示一个半透明虚线幽灵块，标出松手后片段
  会落在哪里，让拖拽落点在松手前就看得见。

## 设计决定

- 幽灵块位置与轨道取 `simulatePlaceClip` 算出的真实落点（含自动
  换轨），不是指针所在行：首选轨放不下时幽灵块会跳到能放下的
  同种轨道，与松手后 `place_clip` 的实际落点一致；落点 = 拖前窗
  口开始 + 横向位移（与 `endMoveDrag` 共用 `dropMsOf` 同一算式，
  不按指针绝对 x 算，转场标记 30px 宽的刻度近似与落点计算一致）。
- 三种状态：可落点是半透明 accent 虚线框；带转场等会被拒绝的落
  点是红虚线框（`ghost-invalid`），松手仍走原拒绝流程并提示；
  没有空轨、松手会新建一轨时是点状边框（`ghost-new-track`），文
  案带“· 新轨道”、title 注明“松手后新建轨道并落到这里”——新轨
  在 DOM 里还不存在，幽灵块显示在指针所在行，不假装它已在某轨。
- 不显示的四种情况：4px 以内的点按（与落点阈值同规则）、模拟落
  点是 noop（与原位置相同）、指针移出轨道行（无目标轨）、拖拽
  结束。幽灵块不进撤销栈、不改时间线。
- 实现方式：单个 `.drag-ghost` 元素，absolute 定位在目标行的
  `.track-lane-clips` 容器内（容器加 `position: relative`），left
  = 落点秒数 × 48px、宽 = 片段时长 × 48px（下限 24px，与
  `.clip-block` 同规则；全局 `border-box`，样式宽即渲染宽）；
  `pointer-events: none` 不拦截指针，`z-index: 2` 盖在片段块上；
  跨行时 `appendChild` 移到新行容器。`renderTrack` 重建 innerHTML
  时幽灵块作为子节点一并消失，`endMoveDrag` 另有显式 `hideDragGhost`
  兜底；每帧只改样式与文本，不重建 DOM、不打断 pointer capture。
- 文案：幽灵块内显示片段 caption（或文件名）+ 时长；title 注明
  落点（轨道 + 时间）或拒绝原因。

## 改了什么

- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单：计数“十八件”已过时（实际已 22 项），纠正为
    “二十三件”，补第 23 项（拖拽幽灵块）。
  - 新增 `dropMsOf(state)`（落点毫秒数，`endMoveDrag` 改为共用）、
    `hideDragGhost()`、`updateDragGhost()`；`onMoveDragMove` 末尾
    调 `updateDragGhost()`，`endMoveDrag` 开头调 `hideDragGhost()`。
- `apps/agent-cut/src/style.css`：`.track-lane-clips` 加
  `position: relative`；新增 `.drag-ghost` 及 `.ghost-invalid` /
  `.ghost-new-track` 三种样式。
- `apps/agent-cut/e2e/interaction.mjs`：注释“二十二件事”→“二十三
  件事”，补第 23 项说明；新增 4 条断言（见验证）。
- `CHANGELOG.md`：新增条目。
- Rust 零改动：`simulatePlaceClip` 已在 PUSH-85 备好，幽灵块只读
  它做预览，不新增命令、不改后端。

## 不在本轮做的

- 空白段背景色可选（纯黑以外）仍未做：主轨空隙仍是纯黑 nullsrc，
  是下一个可选小项。
- 文档待办：docs/TIMELINE.md 未提幽灵块（它是前端交互细节，不属
  时间线模型）；STATUS.md 当前状态待本轮清单同步时更新。

## 已知限制（本轮发现，记下来不修）

- 幽灵块位置按位移算，与落点计算共用近似：转场标记占 30px 宽，
  轨道行上的时间刻度本就有近似（PUSH-85 同款限制）；拖动中原
  片段块仍留在原位，幽灵块是额外预览，不是把原块搬走。
- 幽灵块只在浏览器预览与 Tauri 前端共用同一套前端代码里验证过
  位置；真机 Tauri 点按仍需另行验证（与 PUSH-85 同类路径一样）。

## 验证

- `cargo fmt --all -- --check` 通过（前端改动，Rust 零改动）。
- `cargo test --workspace` 全过——core **145/145**、MCP **25 单元
  + 1 stdio**、Tauri **19/19**；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **36/36**。
- `npm run test:e2e` **35/35**（31 旧 + 4 新增，一次通过）：
  - 同轨右拖 96px：拖动中 v2 行幽灵块左偏移 96px、宽 480px（10 秒），
    松手后幽灵块消失、块前空白 96px、总时长 5.5 秒，撤销后空白消失；
  - 跨轨拖到主轨 6 秒处：拖动中 v1 行幽灵块左偏移 288px，松手后
    幽灵块消失、总时长 16 秒、每行片段数 3,0，撤销后回到 5.5 秒；
  - 带转场的第 1 个片段拖跨轨：拖动中 v2 行红虚线幽灵块出现，松手
    被拒绝（“有转场连接，请先移除转场再落点”）、总时长仍 5.5 秒、
    每行片段数仍 2,1，幽灵块消失；
  - 只挪 2px：拖动中无幽灵块，松手后总时长 5.5 秒、块前空白 0。
- 环境：Tauri 开发库未丢失（本轮未重跑需 Tauri 链接库的构建）。

## 下一步

- 可选小项：空白段背景色可选（目前纯黑 only）。
- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
