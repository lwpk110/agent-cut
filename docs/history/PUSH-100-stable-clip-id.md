# PUSH-100 — 给 Clip 加稳定 id 字段

- 时间：2026-12-01 10:26 轮
- 提交：1a828af2（功能提交）+ 839b7442（清单同步提交）。
- 发版：v0.1.0-dev 已重打到 839b7442（tag 已验证；旧 Release id 464168788 与 tag 已删）；Release run 46563656254 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 17 分钟跑完）；CI run 46563591682（839b7442）、46563541893（1a828af2）均 completed SUCCESS；新 Release id 464217567，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 11:05 核查）。仓库共 174 个提交（分页 recount：100 + 74，含本补充提交）。
- 目标：稳定 Clip id 方案的第一步（见 PUSH-99 清单“下一步”评估）——
  只给 `Clip` 加稳定 id 字段，不改任何行为，为第二步（转场改按片段
  对认）打地基。

## 设计决定

- 后端字段（`crates/agent-cut-core/src/timeline.rs`，`Clip`）：新增
  `id: String`，`#[serde(default)]`，写在 `caption` 之后、`extra`
  之前——序列化字段顺序保持为 src、duration、track、start、caption、
  id，与旧文件已有的字段顺序一致。缺失（旧文件）时解析得 `""`，
  再由 `from_json` 派生；已有 id 原样保留。`id` 是普通字段、不进
  `extra`：旧版本读新文件时会把 `id` 收进 `extra` 再写回，id 不丢、
  行为不变（见 `docs/TIMELINE.md` 兼容承诺）。
- 派生规则（`Timeline::assign_missing_clip_ids`，`from_json` 在校验
  前调用）：缺失或空串的 id 按位置派生 `clip-{n}`（n 为该片段在
  `clips` 中的序号）；派生时跳过已被占用的 id（文件里已有的显式
  `clip-{n}`、或刚给前面片段派生的），所以同一文件里不会撞出重复
  id。派生只发生在 `from_json` 这一条解析入口——本轮全部解析（Tauri
  命令、MCP 工具）都走它；直接用 serde 反序列化 `Timeline` 会拿到
  空串 id，见“已知限制”。
- 新 id 规则（`Timeline::next_clip_id`）：`clip-{n}`，n 为已用
  `clip-N` 后缀最大值 + 1（一个没有时为 0），再跳过已被占用的 id。
  新片段永不复用在用 id，已有 id 永不改写；删掉 `clip-1` 后新片段
  不回填 `clip-1`，而是接着最大后缀往下编。
- 复制 / 分割的 id 归属（“不改行为”原则下的决定，本轮 id 不参与
  任何行为，所以归属只影响第二步的语义正确性）：复制的副本取新 id——
  两片绝不能共用一个 id，否则第二步转场按 id 对认时无法区分原片与
  副本；分割出的后一半取新 id，前一半保留原 id——前一半是原片段的
  延续（保留显式 `start` 与左边界），后一半是新片段。`add_clip` 的
  新片段同样取新 id。
- 命令逻辑一律不动：`AddClip` / `DuplicateClip` / `SplitClip` 只在
  构造片段时多取一个 id；`remap_transitions` / `validate` / 其余命
  令（删 / 移 / 换轨 / 改时长 / 改字幕 / 批量）零改动；转场仍按边界
  序号认。`MoveClip` 的注释同步了一句（id 已有、映射仍按位置算）。
- 前端镜像（`apps/agent-cut/src/timeline.ts`）：`Clip.id` 为可选字
  段（手写时间线对象可以不写，`parseTimeline` 后一定有）；`parseTimeline`
  按与后端同规则派生缺失 id（两遍：先读原始 id、再填缺失并跳过已占用）；
  `serializeTimeline` 写回 id，位置在 caption 之后、与后端 serde 顺序
  一致（第 28 项断言的期望键顺序同步加 `"id"`）；`nextClipId(t)` 是后
  端 `next_clip_id` 的镜像，供本地降级三处构造点（加 / 复制 / 分割）
  取新 id；`SAMPLE_TIMELINE` 不写 id（可选字段，加载后派生、保存时
  无 id 则不写键，往返不丢）。`remapTransitions` 的注释同步了一句
  （id 已有、跟随仍按位置映射算）。
- 测试字面量：`Clip` 加必填字段后，4 个 Rust 文件里 87 处 `Clip {`
  字面量（timeline 12、command 8、render 38、render_exec 29）用脚本
  机械补 `id: "clip-N".into()`（每文件独立编号；仅测试代码与一处
  `AddClip` 构造点——后者随后改成 `next_clip_id()`）。脚本曾误伤
  `pub struct Clip` 定义本身（插了一行字面量），已手工删掉并复核编
  译通过。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Clip` 新增 `id: String` 字段（见设计决定）。
  - `Timeline::from_json`：解析后、校验前调 `assign_missing_clip_ids()`。
  - 新增 `Timeline::assign_missing_clip_ids` 与 `Timeline::next_clip_id`
    （见设计决定）。
  - 测试 +3 项：旧文件派生 id 且两轮往返不变；已有 id 保留、缺失跳过
    已占用的 `clip-1`；`next_clip_id` 取最大后缀 + 1、无 `clip-N` 时
    从 `clip-0` 起。
  - 12 处测试字面量补 id（脚本）。
- `crates/agent-cut-core/src/command.rs`：
  - `AddClip`：先取 `next_clip_id()` 再 push。
  - `DuplicateClip`：副本取新 id（不沿用原 id，理由见设计决定）。
  - `SplitClip`：后一半取新 id，前一半保留原 id。
  - `MoveClip` 注释同步一句。
  - 测试 +1 项：加 / 复制 / 分割的新 id 规则（基线两片为 clip-1 /
    clip-2 时新片均为 clip-3，原片 id 不变）。
  - 8 处字面量补 id（7 处测试 + `AddClip` 构造点，脚本 + 手工）。
- `crates/agent-cut-core/src/render.rs` / `render_exec.rs`：38 + 29 处
  测试字面量补 id（脚本，零行为改动）。
- `apps/agent-cut/src/timeline.ts`：
  - `Clip` 接口加可选 `id` 字段与注释。
  - `parseTimeline`：`KNOWN_CLIP` 加 `"id"`，缺失 id 按位置派生并
    跳过已占用。
  - `serializeTimeline`：有 id 时写回（caption 之后）。
  - 新增导出 `nextClipId(t)`。
  - `remapTransitions` 注释同步一句。
- `apps/agent-cut/src/main.ts`：本地降级三处构造点取新 id——加片段
  `push` 时 `id: nextClipId(timeline)`；复制 / 分割的展开对象后加
  `id: nextClipId(timeline)` 覆盖（与后端同规则）。
- `apps/agent-cut/e2e/timeline-format.mjs`：断言 46 → 47（新增第 47
  项：旧文件派生 id、序列化写出 id、再解析 id 不变、第二轮往返字节
  相同、已有 id 保留且缺失跳过已占用、`nextClipId` 取最大后缀 + 1；
  文件头清单补第 47 条、尾数 46 → 47）；第 28 项断言期望键顺序加
  `"id"`（与后端 serde 顺序一致）。
- `docs/TIMELINE.md`：Clip 一节加 `id` 字段说明；转场跟随一段“Clip
  没有稳定 id”改为“自 PUSH-100 起有稳定 id，但跟随仍按位置映射算”；
  兼容承诺加一条（旧文件派生 id、旧版本读新文件时 id 进 `extra` 写回）。
- `CHANGELOG.md`：新增条目。
- `STATUS.md`：当前状态节同步到 PUSH-100（门禁、进度、已知限制加两
  条、下一步）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动。
- 真机验证：用户已明确跳过，不做。
- 稳定 Clip id 第二步（转场改按片段对认）：另开一轮，配迁移测试 +
  全量门禁重跑（见“下一步”）。
- `id` 唯一性校验：有意不加（见“已知限制”）。

## 已知限制（本轮发现，记下来不修）

- `id` 唯一性不校验：手写文件里两个片段可以写同一个 id，
  `validate` 不拒绝——本轮有意不加校验（“只加字段、不改任何行为”，
  加唯一性校验会拒绝以前能加载的文件）。第二步用 id 对认转场之前
  须先定唯一性规则（拒绝重复 id，或加载时重命名）。
- id 派生只发生在 `Timeline::from_json` 入口：直接用 serde 反序列
  化 `Timeline`（绕过 `from_json`）会拿到空串 id。本轮全部解析都
  走 `from_json`（Tauri 命令与 MCP 工具已核查），将来若有第二条解析
  入口须同样调 `assign_missing_clip_ids`。
- Tauri 开发库重启后又丢了（第 10 次）：本轮 `cargo test -p agent-cut`
  首次链接失败（缺 `-lgdk-3` / `-lgtk-3` / `-lwebkit2gtk-4.1` 等），
  跑 `scripts/restore-tauri-libs.sh` 重建后 19/19 一次通过。恢复脚本
  本身未改。

## 验证

- `cargo fmt --all -- --check` 通过。
- `cargo test -p agent-cut-core` **182/182**（178 + 4 新增，一次通过）。
- `cargo test -p agent-cut-mcp` **28 单元 + 1 stdio**（零改动重跑，一次通过）。
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings` 干净。
- Tauri **19/19**（恢复脚本重建开发库后一次通过，见“已知限制”）。
- `npm run build`（tsc + vite）通过。
- `npm run test:timeline` **47/47**（46 + 1 新增，一次通过；中途第 28
  项断言因序列化键顺序多出 `id` 失败一次，属预期内——把 id 移到
  caption 之后与后端顺序一致、断言期望值同步后通过）。
- `npm run test:e2e` **45/45**（零改动重跑，一次通过）。
- 环境：`cargo` 用 `~/.cargo/bin/cargo` 完整路径。
- 真实渲染验证：本轮未改渲染规划（`render.rs` / `render_exec.rs`
  只改测试字面量），按既往做法以 e2e / 断言覆盖，不另做渲染实测。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 的后续（等用户决定自动换轨后再排）。
- 稳定 Clip id 第二步（另开一轮）：`Transition` 由 `{ index }` 改为
  `{ left, right }` 两片 id（或保留 `index` 只作显示），
  `remap_transitions` 改为按 id 对重解边界，`command.rs` 各命令的手写
  位置映射随之删除，`render.rs` / `track_windows` / MCP 摘要等所有读
  `tr.index` 的地方改走“id 对→当前边界”解析，旧文件加载时由 `index`
  派生 id 对；同时定一条墓碑规则——片段被删时其转场丢弃，片段对只是暂
  时不相邻时转场保留（不停在旧边界上）；配迁移测试 + 全量门禁重跑。
  前置条件：先定 id 唯一性规则（见“已知限制”第一条）。第三步只是
  验证（批量“移开再移回”转场不丢），不单独排期。
