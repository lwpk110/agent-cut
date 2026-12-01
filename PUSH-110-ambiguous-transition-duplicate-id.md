# PUSH-110 — 歧义转场加载拒绝：转场指重复片段 id 时不再静默改认

- 时间：2026-12-01 21:26 轮
- 提交：d6d4ae70（功能提交）+ 884f472b（清单同步提交）+ 25892c79（发版结论补充提交）。
- 发版：v0.1.0-dev 已重打到 884f472b（tag 已验证；旧 Release id 464768425 与 tag 已删）；Release run 46658563771 completed SUCCESS（5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run 46658494863（884f472b）、46658320905（d6d4ae70）均 completed SUCCESS；新 Release id 464840731，15 个资产（含 arm64-debug APK + latest.json）。发版链闭合（2026-12-01 21:54 核查）。仓库共 211 个提交（分页 recount：100 + 100 + 11，含本补充提交）。

## 背景

- PUSH-101 留下的已知限制（STATUS.md 里仍记着，PUSH-101 清单原文）：
  “手写文件同时‘片段 id 重复’与‘转场已用 left/right 指那个重复
  id’时，去重后转场静默改认第一个同 id 片段”。本轮把它修掉：加载
  时遇到这种歧义文件直接拒绝，给出明确原因，而不是静默改认。
- 歧义的根源：两个片段同写一个 id 时，`left` / `right` 指这个 id
  无法确定连的是哪一片；PUSH-101 的重命名（后出现者取新 id）会
  让转场悄悄落在第一个同 id 片段上，文件作者完全不知情。

## 目标

- 手写项目文件里某个片段 id 出现两次以上、且某条转场用
  `left` / `right` 指了这个重复 id 时，加载拒绝并明确报错（点名
  该 id、请先改掉文件里的重复 id 再打开），不再静默改认第一个
  同 id 片段。
- 只改这一种歧义；其余加载行为一律不变：只有重复 id、没有转场
  指它时仍按 PUSH-101 重命名加载；只给 `index` 的旧转场仍按
  index 派生最终 id。

## 改了什么

- `crates/agent-cut-core/src/timeline.rs`：
  - 新增 `TimelineError::AmbiguousTransitionClipId(String)`，英文消息：
    `transition joins clip "<id>", but that clip id appears more
    than once in this file — rename the duplicate clip ids first,
    then open the file again`。
  - `from_json` 里在 `assign_missing_clip_ids()` 之前调新的
    `reject_ambiguous_transition_clip_ids()`：统计原始 clips 里非空
    id 的出现次数，任一转场只要 `left` 或 `right`（任一边非空即算）
    命中出现次数 > 1 的 id 就返回该错误；只带 `index` 的转场
    （`left` / `right` 均空）不参与检测。
  - `assign_missing_clip_ids` 的文档注释补一段：歧义转场已在
    `from_json` 前置拒绝，这里仍只做重命名；`validate` 仍有意不
    拒绝单纯的重复 id（PUSH-101 的决定不变）。
  - 新增 core 测试 `ambiguous_transition_on_duplicate_clip_id_is_rejected`：
    两个 clip 同写 `"clip-0"`、第三个 clip 是 `"clip-2"`、一条转场
    `{left: "clip-0", right: "clip-2"}` → `from_json` 报
    `AmbiguousTransitionClipId("clip-0")`；对照：同一重复 id 文件、
    转场只给 `index: 0` 时仍能加载（后出现者重命名，转场指向
    `clip-0 → clip-3`）；对照：只有重复 id、无转场时同样正常加载。
    core 测试总数 186 → 187。
  - 注意：重命名取最大后缀 + 1——文件里已有 `clip-2` 时，后出现
    的 `clip-0` 重命名为 `clip-3` 而不是 `clip-1`（前后端同规则；
    第一版测试把期望写成 `clip-1`，跑失败后按规则修正，见下“验证”）。
- `apps/agent-cut/src/timeline.ts`（`parseTimeline`，同规则镜像）：
  - 去重重命名之前先从原始解析出的 clips 算出重复 id 集合
    `duplicateIds`；映射 transitions 时，带 `left` / `right` 的条目
    若任一边命中重复 id，就抛中文错误：`转场指向的片段 id "<id>"
    在文件里出现了多次，请先把重复的片段 id 改掉再打开。`
    index 派生的条目不受影响。同步更新该处“加载永不因重复 id 拒
    绝旧文件”的注释，说明例外：转场指了重复 id 时拒绝。
  - 文件上传失败时 `main.ts` 已有的 `加载失败：<消息>` 写入
    `#load-msg` 的路径零改动——新错误直接走这条路。
- `apps/agent-cut/e2e/timeline-format.mjs`（前端断言 55 → 56）：
  第 56 项“歧义转场加载拒绝”。构造含重复 id + 歧义转场的对象调
  `parseTimeline` 应抛错（断言错误消息提到 `clip-0`）；对照：同
  文件把转场改成 index 形式应正常加载、重复 id 被重命名为
  `clip-3`、转场指向 `clip-0 → clip-3`；再对照：只有重复 id、无
  转场指它时正常加载（`clip-0` / `clip-3` / `clip-2`）。
- `apps/agent-cut/e2e/interaction.mjs`（e2e 66 → 67）：
  新增第 37 项“歧义转场加载拒绝”。上传歧义文件（两片 `clip-0` +
  `clip-2`、转场 `{left: "clip-0", right: "clip-2"}`），断言
  `#load-msg` 出现“加载失败”且提到 `clip-0`、总时长仍是上传前的
  5.5 秒（时间线未被替换）；再上传同文件但转场改成 index 形式，
  断言正常加载（`已加载 …`）、总时长 8.5 秒（3+3+3 − 0.5 转场
  重叠）、主轨行 3 个片段。一次通过。
- `docs/TIMELINE.md`：片段 `id` 一节、校验规则第 3 条、转场一节
  的“校验”与“兼容承诺”各补一条——转场 `left` / `right` 指重复
  片段 id 时加载拒绝（PUSH-110），并说明只有重复 id、无转场指
  它时仍按 PUSH-101 重命名加载。

## 不在本轮做的

- 自动换轨是否跳过主轨：仍待用户决定，不动相关逻辑。
- 真机验证：用户已明确跳过，不做。
- Concat 计划 P1：不动。
- 没有改 `validate` 对单纯重复 id 的放行决定（PUSH-101 的决定）。

## 已知限制（本轮发现，记下来不修）

- 无新增已知限制。
- 原“手写文件同时‘片段 id 重复’与‘转场已用 left/right 指那个重复
  id’时，去重后转场静默改认第一个同 id 片段”已知限制本轮修掉，
  从 STATUS.md 与 CHANGELOG 的已知限制里删掉。
- 其余已知限制见 STATUS.md。

## 验证

- `cargo fmt --all --check` 通过（中途修过一次：新函数里
  `HashMap::new()` 的换行不符合 fmt，合并成一行后通过）。
- `cargo clippy --workspace --all-targets -- -D warnings` 干净。
- `cargo test --workspace` 全过：core 187/187（新增
  `ambiguous_transition_on_duplicate_clip_id_is_rejected`，一次通过
  前先修过期望值——见下）、MCP 30 单元 + 1 stdio、Tauri 19/19。
- `npm run build`（tsc + vite build）通过。
- 前端断言 56/56（第 56 项新增；第一次跑时断言失败：`clip-1` 的期
  望写错了，实际重命名是 `clip-3`——最大后缀 + 1 规则，文件里已有
  `clip-2`；修正期望后一次通过。core 测试同错同修）。
- e2e 67/67（新增第 37 项，一次通过）。
- 关键实测值：歧义文件上传后 `#load-msg` 为“加载失败：转场指向
  的片段 id "clip-0" 在文件里出现了多次，请先把重复的片段 id 改掉
  再打开。”，总时长仍 5.5 秒；index 形式上传后总时长 8.5 秒。

## 环境修复

- 本轮初次跑 `cargo test --workspace` 的 Tauri 部分前检查发现
  dev 包又丢了（环境重启后第七次丢失，与 PUSH-30/32/33/35/
  108/109 完全相同的复发问题；另注意本轮 `cargo` 不在默认 PATH 里，
  须 `export PATH="$HOME/.cargo/bin:$PATH"`）。
- 恢复分三步（与 PUSH-109 相同）：① 缓存里 148 个 .deb 用 `dpkg -i`
  一次装回，8 个 -dev 包因依赖未满足留待配置（libtiff-dev /
  libgdk-pixbuf-2.0-dev / libgtk-3-dev / librsvg2-dev /
  libwebkit2gtk-4.1-dev / libayatana-appindicator3-dev /
  libayatana-ido3-dev / libayatana-indicator3-dev）；② 卡点仍是
  libzstd-dev——缓存里没有它的 .deb，`apt-get download` 因索引只在
  partial 里而找不到包；改从 azure.archive.ubuntu.com 直接下载
  1.5.5+dfsg2-2build1 的 .deb（池路径 `pool/main/libz/libzstd/`），
  按前几轮做法重打包放宽依赖（`libzstd1 (>= 1.5.5)`，本机装的
  libzstd1 是 1.5.5+dfsg2-2build1.1+hatch2）后装好，并把重打包后
  的 .deb 拷回 `/var/cache/apt/archives/` 备下次用；③
  `dpkg --configure -a` 把 8 个 -dev 包全部配好，`pkg-config` 逐项
  验证通过（webkit2gtk-4.1 / gtk+-3.0 / libsoup-3.0 /
  javascriptcoregtk-4.1 / librsvg-2.0 / gdk-3.0 / gdk-pixbuf-2.0 /
  atk / ayatana-appindicator3-0.1）。
- 遗留：旧 `libappindicator3-dev` 不在缓存里，`appindicator3-0.1`
  的 .pc 仍缺；Tauri 2 用的是 ayatana（已就绪），工作区测试
  19/19 正常通过，不影响。注意：环境重启会丢这些 dev 包，每次
  大版本验证前先确认链接环境；运行时闭包可从缓存 `dpkg -i`
  装回，libzstd-dev 现已把重打包后的 .deb 留在缓存里，下次可直接
  `dpkg -i`（仍需 `dpkg --configure -a` 配好 8 个 -dev 包）。

## 发版

- 旧 Release id 464768425 与 tag v0.1.0-dev 已删（删 Release 与删 tag
  各调一次 API；DELETE 返回 204 空体、helper 的 JSON 解析会报错，
  属已知 quirks，以随后 GET 返回 404 为准）；tag 重打到清单同步提交
  884f472b 并验证指向正确。
- Release run 46658563771 completed SUCCESS（2026-12-01 21:54 核查，
  约 15 分钟跑完）：5 个 job 全 success——fmt / clippy / test /
  frontend build、Build Linux、Build Windows、Build macOS、Build
  Android APK (debug, arm64)。
- CI run 46658494863（884f472b）、46658320905（d6d4ae70）均 completed
  SUCCESS。
- 新 Release id 464840731，target 884f472b，15 个资产（含
  agent-cut_0.1.0_arm64-debug.apk + latest.json）。发版链闭合。
- 仓库总提交数：211（分页 recount：100 + 100 + 11，含发版结论补充提交）。

## 下一步

- 待用户决定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）；
  日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；
  本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- Concat 计划 P0 已全部落地；下一阶段 P1（等用户决定自动换轨后再排）。
- 稳定 Clip id 方案三步全部闭合（PUSH-100/101/108）；PUSH-101 留下
  的歧义转场已知限制本轮修掉（PUSH-110）。
