# PUSH-111 — Timeline 直接 serde 反序列化也归一化 clip id

- 时间：2026-12-01 22:26 轮
- 提交：fbf3906e（功能提交）+ c5389807（清单同步提交）+ 2136dc04（发版结论补充提交）。
- 发版：v0.1.0-dev 已重打到 c5389807（tag 已验证；旧 Release id 464840731 与 tag 已删）；Release run 46670491636 completed SUCCESS（attempt 2，5 个 job 全 success，含 Build Android APK，attempt 2 约 16 分钟跑完）；CI run 46669864569（fbf3906e）、46670381411（c5389807）均 completed SUCCESS；新 Release id 464935928，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 23:05 核查）。仓库共 215 个提交（分页 recount：100 + 100 + 15）。

## 背景

- STATUS.md 已知限制里记着的一条（PUSH-100 留下，PUSH-101 清单
  重申）：
  “id 派生只发生在 `Timeline::from_json` 入口，直接用 serde 反
  序列化 `Timeline` 会拿到空串 id，将来若有第二条解析入口须同样
  调 `assign_missing_clip_ids`”。本轮把它修掉：归一化下沉到
  `Timeline` 的 `Deserialize` 实现里，任何 serde 解析入口都
  自动归一化，不再有第二条入口需要记得调什么。
- 归一化三步与 `from_json` 原来做的完全相同，顺序也不变：先拒
  绝歧义转场（`left` / `right` 指重复 id，PUSH-110），再派生缺失
  id 并重命名重复 id（PUSH-100/101），最后把旧 `index` 转场解析
  为 id 对（PUSH-101）。

## 目标

- 直接 `serde_json::from_str::<Timeline>` 解析出的时间线同样是
  归一化过的：缺 id 的片段有 `clip-{n}`、重复 id 已重命名、旧
  `index` 转场已是 id 对、歧义转场直接解析即拒。
- `from_json` 简化为：serde 解析（归一化已自动发生）→ 版本检查
  → `validate`。
- 校验仍只在 `from_json` 跑，不进 `Deserialize`；序列化输出格式
  不变；`Transition` / `Clip` 各自的反序列化语义不变；前端
  `parseTimeline` 镜像规则不动。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - `Timeline` 去掉派生的 `Deserialize`，改手写实现：经私有的派生
    影子 struct `TimelineShadow` 解析全部字段（含 `transitions`
    的 `deserialize_with` 与 `extra` 的 `flatten`，与原来完全
    相同的字段属性），再调新的 `normalize_clip_ids()`——先
    `reject_ambiguous_transition_clip_ids()`，再
    `assign_missing_clip_ids()`，再 `resolve_transition_indices()`。
    `Serialize` 仍是派生，输出格式不变。
  - `from_json` 简化为三行：`serde_json::from_str::<Timeline>`
    → 版本检查 → `validate()`；原来的三步归一化调用全部删掉
    （已在解析时自动发生）。
  - `normalize_clip_ids` 是私有的 `fn(&mut self)`，只做归一化三步，
    不跑 `validate`。
  - 四处文档注释同步：`Timeline` 结构体、`Transition::index`、
    `resolve_transition_indices`、`reject_ambiguous_transition_clip_ids`、
    `assign_missing_clip_ids`、`deserialize_transitions`，都说明归一
    化发生在反序列化时、不再说“`from_json` 调……”。
  - 既有测试两处按新错误形态改断言（见下“错误形态变化”）。
  - 新增 6 个 core 测试，全部直接调
    `serde_json::from_str::<Timeline>`（不用 `from_json`）：
    `direct_serde_parse_derives_missing_clip_ids`（缺 id 派生
    `clip-0` / `clip-1`）、`direct_serde_parse_does_not_validate`
    （fps 0 与空 clips 直接解析通过、`from_json` 才拒绝——钉死
    `Deserialize` 不跑校验）、
    `direct_serde_parse_renames_duplicate_ids_max_suffix_plus_one`
    （重复 id 重命名取最大后缀 + 1：文件里已有 `clip-2` 时第二
    个 `clip-0` 是 `clip-3` 不是 `clip-1`）、
    `direct_serde_parse_rejects_ambiguous_transition`（歧义转场直
    接解析即拒，错误文案点名 `clip-0`）、
    `direct_serde_parse_resolves_legacy_index_transitions`
    （index 1 的旧转场解析后 `left` / `right` 是 `clip-1` /
    `clip-2` 且 `index` 已清除）、
    `direct_serde_parse_duplicate_ids_without_transition_loads_renamed`
    （只有重复 id、无转场指它时正常加载重命名为 `clip-3`）。
    core 测试总数 187 → 193。
- `docs/TIMELINE.md`：片段 `id` 一节补一段——派生与重命名发生在
  反序列化时，任何 serde 解析入口都会先拒绝歧义转场、再派生缺失
  id 并重命名重复 id、最后把旧 `index` 解析为 id 对，直接用
  serde 反序列化也不会拿到空串 id；转场“校验”一节补一句同义。

## 错误形态变化（本轮如实记录，不是 bug）

- 归一化失败现在以 `TimelineError::Parse` 报出，文案与原来完全
  一致（只是类型变体变了）：`AmbiguousTransitionClipId` 与
  `TransitionOutOfRange` 两个变体只在 `from_json` 内存在过——
  归一化下沉到 `Deserialize` 后，serde 只能以自定义错误带回文
  案，`from_json` 的 `#[from] serde_json::Error` 把它包成
  `Parse`，后面还带 serde 的行列位置后缀（如 `at line 9 column
  12`）。生产调用方（MCP、Tauri）都只打印错误文案，用户看到的
  字不变；前端 e2e 第 37 项只断言“加载失败”与 `clip-0`，同样不
  受影响。
- 两处既有测试按新形态改断言：`sparse_transition_validation_rejects_bad_boundaries`
  的越界 index 用例与 `ambiguous_transition_on_duplicate_clip_id_is_rejected`
  的歧义用例，现在断言 `TimelineError::Parse` 且文案包含原来的
  关键句（越界：“transition 2 joins clip 2 with clip 3, but the
  timeline has only 2 clips”；歧义：含 `clip-0` 与 `appears more
  than once`）。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动相关逻辑。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P1：不动。
- 前端 `parseTimeline` 镜像规则不动（本轮零前端改动）。

## 已知限制（本轮发现，记下来不修）

- 无新增已知限制。
- 原“id 派生只发生在 `Timeline::from_json` 入口”已知限制本轮修掉，
  从 STATUS.md 已知限制里删掉。
- 其余已知限制见 STATUS.md。

## 验证

- `cargo fmt --all --check` 通过。
- `cargo clippy --workspace --all-targets -- -D warnings` 干净。
- `cargo test --workspace` 全过：core 193/193（新增 6 项直接 serde
  解析测试，一次通过）、MCP 30 单元 + 1 stdio、Tauri 19/19
  （零改动重跑）。
- `npm run build`（tsc + vite build）通过。
- 前端断言 56/56（零新增重跑）。
- e2e 67/67（零新增重跑；第 37 项歧义转场用例一次通过）。

## 环境修复

- 本轮初次检查发现 dev 包又丢了（环境重启后第八次丢失，与
  PUSH-30/32/33/35/108/109/110 完全相同的复发问题；另注意本轮
  `cargo` 不在默认 PATH 里，须 `export PATH="$HOME/.cargo/bin:$PATH"`）。
- 恢复一步到位（比 PUSH-110 省事）：缓存里 151 个 .deb 用 `dpkg -i`
  一次装回（含上轮已留好的重打包 `libzstd-dev-relaxed.deb`，本轮
  无需再从 azure 下载、重打包），`dpkg --configure -a` 直接通过；
  `pkg-config` 逐项验证通过（webkit2gtk-4.1 / gtk+-3.0 /
  libsoup-3.0 / javascriptcoregtk-4.1 / librsvg-2.0 / gdk-3.0 /
  gdk-pixbuf-2.0 / atk / ayatana-appindicator3-0.1），10 个 -dev
  包均已装好（含 libzstd-dev 1.5.5+dfsg2-2build1、libtiff-dev、
  libgdk-pixbuf-2.0-dev、libgtk-3-dev、librsvg2-dev、
  libwebkit2gtk-4.1-dev、libayatana-appindicator3-dev、
  libayatana-ido3-dev、libayatana-indicator3-dev、libsoup-3.0-dev）。
- 遗留：旧 `libappindicator3-dev` 不在缓存里，`appindicator3-0.1`
  的 .pc 仍缺；Tauri 2 用的是 ayatana（已就绪），工作区测试
  19/19 正常通过，不影响。注意：环境重启会丢这些 dev 包，每次
  大版本验证前先确认链接环境；运行时闭包可从缓存 `dpkg -i`
  装回。

## 发版

- 旧 Release id 464840731 与 tag v0.1.0-dev 已删（删 Release 与删 tag
  各调一次 API；DELETE 返回 204 空体、helper 的 JSON 解析会报错，
  属已知 quirks，以随后 GET 返回 404 为准）；tag 重打到清单同步提交
  c5389807 并验证指向正确。
- Release run 46670491636：attempt 1 在 verify job 的「Install Tauri
  Linux dependencies」一步失败（CI runner 上 `apt-get install` 失败，
  fmt / clippy / test 一步都没跑到；本地全部门禁与 CI run 46669864569
  均已通过，属 CI 环境瞬时失败，不是代码问题；日志原文读不到——
  日志 blob 域名审批仍待用户点“始终允许”）；用 rerun-failed-jobs
  重跑（POST 201，attempt 2），约 16 分钟后 completed SUCCESS
  （2026-12-01 23:05 核查）：5 个 job 全 success——fmt / clippy /
  test / frontend build、Build Linux、Build Windows、Build macOS、
  Build Android APK (debug, arm64)。
- CI run 46669864569（fbf3906e）、46670381411（c5389807）均 completed
  SUCCESS。
- 新 Release id 464935928，target c5389807，15 个资产（含
  agent-cut_0.1.0_arm64-debug.apk + latest.json）。发版链闭合。
- 仓库总提交数：215（分页 recount：100 + 100 + 15；PUSH-110 补充提交时
  211，其后勘误提交 8ce22992 为 212，本轮 +3）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  APK 只走 CI。
- Concat 计划 P0 已全部落地；下一阶段 P1（等用户决定自动换轨后再排）。
- 稳定 Clip id 方案三步全部闭合（PUSH-100/101/108）；PUSH-101 留下
  的歧义转场已知限制已修掉（PUSH-110）；id 派生入口限制本轮修掉
  （PUSH-111）——任何 serde 解析入口都归一化 id。
