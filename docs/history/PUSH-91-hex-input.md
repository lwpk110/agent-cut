# PUSH-91 — 空白段底色 hex 文本输入（P1-3 收尾第十二件）

- 时间：2026-12-01 01:26 轮
- 提交：b25e84d8（内容提交）+ 清单同步提交 756ca532 + 发版结论补充（本提交）
- 发版：v0.1.0-dev 重打到 756ca532（tag 已验证）；Release run
  46476085808 completed SUCCESS（2026-12-01 01:59 CST 核查，5 jobs 全过，
  含 Android APK；发版 15 个产物，含 arm64-debug APK + latest.json，
  Pre-release）；CI run 46475972103（756ca532）与 46475762129（b25e84d8）
  均 completed SUCCESS。发版链已闭合。
- 目标：P1-3 收尾第十二件——补上 PUSH-90 已知限制里的
  “颜色选择器只能选颜色、不能直接输 hex”。颜色选择器旁加 hex
  文本输入，精确输色不用改项目文件、不用走 `set_gap_color` 命令。

## 设计决定

- 新输入框 `#gap-color-hex-input`（`type="text"`，`maxlength="7"`，
  `spellcheck="false"`），与颜色选择器、`「恢复黑色」`按钮同处
  meta-grid 的“空白段底色”行；样式 `#gap-color-hex-input`
  宽 88px 等宽字体，非法时 `input.invalid` 红框（`var(--bad)`，
  与 `.clip-block.invalid` 同色）。
- 输入事件：值经 `trim` 后用 `isValidGapColor`（`#RRGGBB`，与后端
  同规则，已在 `timeline.ts`，本轮由 `main.ts`  import 复用）判定；
  合法即时写 `timeline.gapColor`（统一小写）并同步颜色选择器、触发
  重校验；非法不写入时间线、只给文本框加 `invalid` 类；空值视为
  编辑中途，不标红、不写入。
- 失焦 / 回车（`change` 事件）：合法值归一化为小写并写回两处输入框；
  非法值（含空值）恢复为当前 `gapColor`（缺省 `#000000`）并去掉标红。
  任何非法输入都进不了 `timeline.gapColor`，也就进不了校验与渲染。
- 颜色选择器改动时同步 hex 文本框；「恢复黑色」清掉字段并把两框
  都回到 `#000000`、去掉标红；`renderMeta` 同步 hex 文本框并去掉
  标红（撤销 / 重载后状态一致）。
- 前端特性清单“二十四件”→“二十五件”（`main.ts` 文件头 + e2e
  文件头注释同步）。

## 改了什么

- `apps/agent-cut/src/main.ts`：
  - import `isValidGapColor`；文件头特性清单加第 25 项。
  - 模板：颜色选择器旁加 `#gap-color-hex-input` 文本框。
  - `renderMeta`：同步 hex 文本框值并去掉 `invalid` 类。
  - 颜色选择器监听器：改后同步 hex 文本框、去掉标红。
  - 新增 hex 文本框 `input` / `change` 两个监听器（见上）。
  - 「恢复黑色」按钮：同步重置 hex 文本框、去掉标红。
- `apps/agent-cut/src/style.css`：
  - `#gap-color-hex-input` 宽 88px 等宽字体；`input.invalid`
    红框（`border-color: var(--bad)`）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 37 → 38（新增 1 项：
  `isValidGapColor` 3 好 6 坏）；文件头清单补第 38 项。
- `apps/agent-cut/e2e/interaction.mjs`：新增第 25 项断言（输合法
  `#ff8800` 后选择器同步、校验通过；输 `red` 标红、选择器不变；
  失焦恢复为 `#ff8800`、去掉标红；点「恢复黑色」后两框回到
  `#000000`）；文件头“二十四件事”→“二十五件事”。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节待本轮清单同步时更新。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 标题轨纯文字卡背景底色：仍是可选小项，不在本轮做。

## 已知限制（本轮发现，记下来不修）

- 大写 hex（如 `#FF8800`）在输入完成瞬间仍按原样显示，直到失焦 /
  回车才归一化为小写；`timeline.gapColor` 本身在输入合法的瞬间
  已是小写，显示与内部值短暂不一致不影响校验与保存。
- hex 文本框没有“清空恢复黑色”的语义：清空后失焦会恢复为当前值，
  想恢复黑色仍要点「恢复黑色」按钮（与颜色选择器本身无法表达
  “无色”一致）。

## 验证

- `cargo fmt --all -- --check` 通过（Rust 零改动）。
- Rust 门禁未重跑：本轮零 Rust 改动，core 150/150、MCP 25 单元 +
  1 stdio、Tauri 19/19、clippy 干净沿用 PUSH-90 的验证结果。
- `npm run build`（tsc + vite）通过；`npm run test:timeline` **38/38**。
- `npm run test:e2e` **37/37**（36 旧 + 1 新增，一次通过：
  输 #ff8800 后选择器同步、校验通过；输 red 标红、选择器仍
  #ff8800；失焦恢复 #ff8800；恢复黑色后两框回到 #000000）。
- 环境：本轮 `cargo` 不在默认 PATH（用 `~/.cargo/bin/cargo` 完整
  路径跑 fmt）；Tauri 开发库本轮未丢失，无需恢复脚本。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 可选小项：标题轨纯文字卡背景底色（与主轨 `gap_color` 同机制）。
