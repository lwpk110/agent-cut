# PUSH-56 — 项目文件版本化与未知字段容忍（Concat 计划 P0-3）

功能名：项目文件版本化与未知字段容忍

commit message 建议：`feat(project): 项目文件版本化与未知字段容忍（Concat 计划 P0-3）`

涉及文件：

- crates/agent-cut-core/src/timeline.rs — 新增 `PROJECT_FORMAT_VERSION = 1` 常量；`Timeline` 顶层加 `"agent-cut-project"`（缺失默认 1）+ `#[serde(flatten)] extra`（未知顶层字段原样保留、保存写回）；`Clip` 加 `#[serde(flatten)] extra`（未知 clip 字段同理）；新增 `TimelineError::UnsupportedProjectVersion(u32)`；`from_json` 在校验前检查版本，非 1 明确报错拒绝；测试字面量补 `project_version` / `extra`；新增 4 项单测：缺失版本默认 1、版本 1 加载、版本 2/0 拒绝、未知字段往返保留（含序列化写回与再解析）。
- crates/agent-cut-core/src/render.rs — 测试 `sample()` 字面量补 `project_version` / `extra`（无行为改动）。
- crates/agent-cut-core/src/render_exec.rs — 测试 `sample_timeline()` 与最小渲染测试字面量补 `project_version` / `extra`（无行为改动）。
- apps/agent-cut/src/timeline.ts — 新增 `PROJECT_FORMAT_VERSION = 1`；`Timeline` 接口加 `"agent-cut-project": number` 与 `extra?`，`Clip` 接口加 `extra?`；`parseTimeline`：缺失版本按 1 加载、非 1（数字 2/0、字符串等）抛错拒绝并提示升级应用、未知顶层/clip 字段收进 `extra`；`serializeTimeline`：首字段写版本号、未知字段原样写回；`SAMPLE_TIMELINE` 自带版本 1；文件头格式注释同步更新。
- apps/agent-cut/e2e/timeline-format.mjs — 新增：前端 node 断言 10 项，直接 import `src/timeline.ts`（Node 24 类型剥离）：缺失版本默认 1、版本 1 加载、版本 2/0/字符串拒绝、未知顶层字段往返、未知 clip 字段往返、往返后校验仍通过、示例自带版本 1 且序列化首字段即版本号、无未知字段时不含 extra 键。
- apps/agent-cut/package.json — scripts 新增 `"test:timeline": "node e2e/timeline-format.mjs"`。
- apps/agent-cut/e2e/README.md — 补 `timeline-format.mjs` 跑法一节。
- CHANGELOG.md — 「新增」补项目文件版本化与未知字段容忍条目。
- STATUS.md — 追加 PUSH-56 一节。

不列入清单（不推）：PUSH-56 清单本身；`dist/`（本次构建产物）、`target/`、`node_modules/`、`out/`。

修掉的问题：timeline.json 一直没有格式版本，旧版保存会静默丢掉新版加的未知字段。按 CONCAT-PLAN.md P0-3，学 Concat 的 `{"concat-project": 1}` 与 Residual 机制、全部原创实现；校验仍严格拒绝非法值。

验证：`cargo fmt --check` 通过；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets` 干净；`cargo test -p agent-cut-core` 38/38（新增 4 项）；`cargo test -p agent-cut-mcp` 14 单元 + 1 stdio 通过；`npm run test:timeline` 10/10 通过；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 19/19 通过。

未做（留待下一步）：推 PUSH-56、把 v0.1.0-dev 重打到新提交并核查 Release；下一个功能按 Concat 计划 P0 顺序：P0-4 转场类型选择（cross-fade / fade-black / fade-white / wipe）。
