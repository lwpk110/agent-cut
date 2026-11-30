# PUSH-90 — 空白段底色可选（P1-3 收尾第十一件）

- 时间：2026-12-01 00:26 轮
- 提交：adaaeed5（内容提交）+ 清单同步提交 221b01e6 + 发版结论补充（本提交）
- 发版：v0.1.0-dev 重打到 221b01e6（tag 已验证）；Release run
  46466434911 completed SUCCESS（2026-12-01 00:41 CST 核查，5 jobs 全过，
  含 Android APK；发版 15 个产物，含 arm64-debug APK + latest.json，
  Pre-release）；CI run 46466295764（221b01e6）与 46466113444（adaaeed5）
  均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十一件——补上 PUSH-84 / PUSH-89 已知限制里的
  “空白段是纯黑画面，没有底色可选”。主轨空隙可设底色，缺省仍是黑。

## 设计决定

- 新字段 `gap_color: Option<String>`（时间线级，JSON 名
  `gap_color`）：`#RRGGBB` 十六进制，如 `"#1a1a2e"`；`None`
  （缺省，全部旧文件）渲染与之前完全相同。字段放
  `Timeline` 上（不是每片段），因为空白段属于主轨链路、不属于
  某个片段；前端 `Timeline.gapColor` 与之对应。
- 校验前后端同规则：`#` + 6 位 hex，否则拒绝。非法值进不了渲染，
  也进不了 ffmpeg 的 `color` 源（`color=c=0xRRGGBB`，hex 由校验
  保证，`render.rs` 切片 `&color[1..]` 安全）。
- 渲染：有色时空白段用 `color=c=0xRRGGBB:size=WxH:duration=…:rate=fps,format=yuv420p,setsar=1`，
  无色时保持 PUSH-84 的 `nullsrc` 原样；段序列、concat / xfade
  连接逻辑不动（颜色段恒为 concat，与转场永不相遇）。
- 新命令 `set_gap_color`（`{"op": "set_gap_color", "color": "#1a2b3c"}`，
  `color: null` 恢复黑色）：非法颜色拒绝、时间线原样不动；设相同
  值时 `apply` 的前后 JSON 对比判定为无操作、不产生提交（与
  `set_title` 等同模式）。`Command` 操作 27 → 28 种。
- 前端：时间线信息区加颜色选择器 +「恢复黑色」按钮，与标题 /
  画幅 / 帧率同模式——本地直接改 `timeline.gapColor` 并触发重校验
  （不走命令、与标题同规则）；浏览器 color 输入恒产合法 hex；
  「恢复黑色」清掉字段。`parseTimeline` / `serializeTimeline`
  显式往返 `gap_color`（缺失时不写键，旧文件行为不变）。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Timeline` 新增 `gap_color: Option<String>`（`#[serde(default)]`）；
    新增 `is_valid_gap_color`（`#RRGGBB`）与 `TimelineError::InvalidGapColor`；
    `validate` 开头校验；22 处 `Timeline` 字面量补 `gap_color: None`；
    修正已过时的 struct 文档（主轨自由落点自 PUSH-84/86 已支持）。
  - 测试 2 项：hex 校验（4 好 8 坏 + `None` 通过）、JSON 往返
    （设色写回、无色不写键、旧文件加载为 `None`、非法色加载拒绝）。
- `crates/agent-cut-core/src/render.rs`：
  - 空隙段按 `gap_color` 选 `color` 源或 `nullsrc`；模块头注释同步。
  - 规划测试 1 项：有色时 `color=c=0x1a2b3c` 且无 `nullsrc`、
    无色时仍是 `nullsrc`。
- `crates/agent-cut-core/src/render_exec.rs`：
  - 真实渲染测试 1 项：红 2 秒 + 蓝 1 秒落点 3 秒、`gap_color`
    `#ff0000` 时输出 4.0 秒，`blackdetect` 全片无黑场（与 PUSH-84
    同布局黑空隙检出 2..3 秒黑场对照）。
- `crates/agent-cut-core/src/command.rs`：
  - 新操作 `SetGapColor { color: Option<String> }`（name
    `set_gap_color`，apply 臂在 `SetFps` 之后）。
  - 测试 2 项：JSON 解析（设色 / `null` 清空）与应用
    （设色、设同值无提交、非法拒绝且原样不动、清空恢复）。
- `apps/agent-cut/src/timeline.ts`：
  - `Timeline` 加 `gapColor?: string`；新增 `isValidGapColor`；
    `validateLocally` 加底色校验；`parseTimeline` 的 `KNOWN_TOP`
    加 `gap_color` 并解析进 `gapColor`；`serializeTimeline` 有值
    时写回 `gap_color`。
- `apps/agent-cut/src/main.ts`：
  - 文件头特性清单“二十三件”→“二十四件”，补第 24 项；
    信息区 meta-grid 加颜色选择器 +「恢复黑色」按钮；
    `renderMeta` 同步选择器值；两个监听器（改色即时写
    `gapColor` + 重校验；恢复清字段）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 36 → 37（第 37 项：
  解析保留、序列化写回、缺失不写键、非 hex 校验拒绝）。
- `apps/agent-cut/e2e/interaction.mjs`：注释“二十三件事”→“二十四
  件事”，补第 24 项；新增 1 条断言（选色 #1a2b3c 后校验通过、
  恢复黑色后回到 #000000）。
- `docs/TIMELINE.md`：空隙一节改写（`color` 源写法 + 缺省黑 +
  非法拒绝）、校验第一条补 `gap_color`；删除“纯黑无底色”已知限制。
- `docs/MCP.md`：操作表加 `set_gap_color` 一行。
- `docs/ARCHITECTURE.md`：三处操作计数 27 → 28。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节待本轮清单同步时更新。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 叠加轨 / 音频轨 / 标题轨的空隙不产生空白段（仍只影响启用窗口），
  底色只作用于主轨空白段；不在本轮扩展。

## 已知限制（本轮发现，记下来不修）

- 颜色选择器只能选颜色、不能直接输 hex：想输 `#1a1a2e` 这类精确值
  需走项目文件 JSON 或 `set_gap_color` 命令。
- `color` 源的黑（`#000000`）与 `nullsrc` 的黑在画面上等价，但
  滤镜链不同：显式设 `#000000` 会走 `color` 源而非 `nullsrc`，
  行为一致，仅实现路径不同。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test --workspace` 全过——core **145 → 150/150**（timeline
  2 + render 规划 1 + 真实渲染 1 + command 1）、MCP **25 单元
  + 1 stdio**、Tauri **19/19**；
  `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **37/37**。
- `npm run test:e2e` **36/36**（35 旧 + 1 新增，一次通过：
  选色 #1a2b3c 后校验通过、恢复黑色后回到 #000000）。
- 环境：Tauri 开发库第 16 次丢失（重启后），用
  `scripts/restore-tauri-libs.sh` 恢复后重跑通过，不阻塞。
  首次 `cargo test --workspace` 在链接 Tauri 库时失败
  （`-lgdk-3` 等找不到），恢复后全过。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 可选小项：颜色选择器旁加 hex 文本输入（精确输色不用改文件）；
  空白段底色也可用于标题轨纯文字卡背景（目前标题卡是另一路）。
