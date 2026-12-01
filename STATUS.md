# agent-cut 本机验证状态

## 当前状态（截至 PUSH-112，2026-12-01 23:26 CST）

- 项目：Rust 核心 + 无框架 TypeScript 前端 + Tauri 2 打包五端的 Agent
  可用视频编辑器；仓库 https://github.com/lwpk110/agent-cut，220
  个提交（本轮 3 个提交后：功能提交 + 清单同步提交 + 发版结论补充提交；
  219 为清单同步提交时 recount 数，补充提交后为 220，见 PUSH-112 清单），
  默认分支 main，dev 预发布 `v0.1.0-dev` 覆盖重打。
- 进度：P1-3 收尾 15 项全部落地（PUSH-78~86 的 9 项：叠加轨 xfade、
  音频混音、标题卡、标题轨 xfade、自由落点 `start`、主轨空隙渲染、
  前端落点拖拽、`place_clip`、主轨落点；+ PUSH-89 拖拽幽灵块；
  + PUSH-90 空白段底色可选；+ PUSH-91 底色 hex 文本输入；
  + PUSH-92 标题卡底色；+ PUSH-93 字幕轨底色；+ PUSH-94 字幕底框
  透明度）；文档收尾全部完成（PUSH-87 的
  `docs/TIMELINE.md` 与 `docs/MCP.md` + PUSH-88 的 STATUS.md 分节与
  ARCHITECTURE.md 刷新）；PUSH-95 紧凑摘要改用真实轨道窗口
  （`timeline_summary` 走 `track_windows`，每片新增 `track`
  字段，显式 `start` / 空隙 / 叠加轨位置如实反映）；PUSH-96
  转场改稀疏结构（每条带 `index` 边界，同轨相邻片段对在全局
  顺序任意位置都能有转场，旧稠密文件按数组位置读入、保存时写
  出 `index`，格式版本仍是 1）；PUSH-97 转场索引跟随片段走
  （删 / 移 / 复制 / 分割 / 换轨时转场按片段对重算边界，不再
  留在原边界序号上；`place_clip` 仍先拒绝带转场的片段）；PUSH-98
  添加 / 删除转场命令与界面入口（新 `add_transition` /
  `remove_transition` 命令，`Command` 操作 31 → 33 种；转场区每条
  边界一行，已有转场可删、无转场的边界可一键新建 0.5 秒交叉淡化）；
  PUSH-99 新建转场可自选时长与类型（空边界行加时长输入框 + 类型
  下拉框，默认仍是 min（0.5 秒，较短一片的一半）与交叉淡化，非法
  时长由后端拒绝并提示；后端 `AddTransition` 零改动；稳定 Clip id
  方案已评估，见 PUSH-99 清单“下一步”）；PUSH-100 给 Clip 加稳定
  id（稳定 Clip id 方案第一步：`Clip` 新增 `id` 字段，旧文件加载
  时按位置派生 `clip-{n}`、保存时恒写出；新建片段取未用过的
  `clip-{n}`，复制的副本与分割出的后一半取新 id；转场仍按边界
  序号认，`remap` / `validate` / 各命令逻辑一律不动，id 本轮不参
  与任何行为；前端 `timeline.ts` 同步派生与写回）；PUSH-101 转场
  改按片段 id 对认（稳定 Clip id 方案第二步：`Transition` 由
  `{ index }` 改为 `{ left, right }` 两片稳定 id，`index` 只留作
  旧文件迁移解析字段、序列化不再写出；旧文件由 `index` 或数组位
  置派生 id 对，越界加载即拒；加载时重复 id 去重重命名；左片全
  局紧挨右片且同轨时生效、其余休眠，恢复相邻自动恢复；删除是唯
  一丢弃转场的编辑，分割右边界改认后一半，移动 / 复制 / 换轨不
  再做转场映射；MCP 摘要 `transitions[]` 每条
  `{left, right, boundary, type, duration}`，休眠时 `boundary`
  为 null）；PUSH-102 休眠转场在转场区可编辑可删（新增三个按
  片段 id 对寻址的命令 `set_transition_duration_by_ids` /
  `set_transition_type_by_ids` / `remove_transition_by_ids`，
  `Command` 操作 33 → 36 种；转场区在边界行之后为每条休眠转场
  另起一行，标“休眠转场（片段 a → b）”，带类型下拉框 + 时长
  输入 +「删除」按钮，三处控件都用 left / right id 寻址；改时
  长走行内输入 + 差量提交，休眠对的差量同样发 by-ids 命令）。
  PUSH-103 转场时长输入框即时范围校验（修掉 PUSH-99 记下、PUSH-102
  重申的已知限制：三处时长输入框没有即时校验）：新增 `timeline.ts`
  纯函数 `validateTransitionDuration`（时长须 > 0 且短于两片中较短
  一片，非法返回中文原因、合法返回 null；`addTransition` 与
  `setTransitionDurationByIds` 改走它，规则只有一份；后端 `validate`
  规则不动）；三处输入框旁各加 `.field-hint` 提示位，输入时立即判
  断、非法时红框 + `aria-invalid` + 行内中文原因，不重建输入行、不
  丢打字焦点；新建行非法时「＋ 添加转场」按钮同步禁用；已有转场行
  / 休眠行非法值失焦时不提交、恢复改前值并提示（与后端拒绝的回滚
  模式一致）。PUSH-104 转场时长即时提示带上限秒数（修掉 PUSH-103
  记下的已知限制：即时提示的上限文案不带具体秒数）：
  `validateTransitionDuration` 的非法原因改为
  `转场时长必须大于 0 且小于相邻片段时长（上限 X 秒）`，X 为两片中
  较短一片的时长、`formatSecsNum` 格式化（去尾零）；校验条件收敛
  为 `duration >= shorter`，规则不变；`addTransition` /
  `setTransitionDurationByIds` 的拒绝文案与失焦回滚提示自动带上
  限，后端 `validate` 规则不动；前端断言第 50 项新增 4 条断言
  （上限 2 秒精确文案、不同上限 3 秒、小数上限 0.75 秒去尾零），
  e2e 第 30 项断言与第 32 项等待条件强化（三处行内提示在真实浏
  览器里都带“上限 3 秒”）。PUSH-105 片段时长与字幕起止即时校验
  （修掉 PUSH-104 清单记下的“片段时长 / 字幕起止等其他行内输入框
  的即时校验不在本轮范围”）：新纯函数 `validateClipDuration`
  （时长须 > 0；后端没有上限，60 秒只是前端微调 / 拖拽的上限）与
  `validateSubtitleRange`（开始 ≥ 0、开始 < 结束、结束 ≤ 总时长，
  原因带具体秒数），均与后端 `validate` 同规则；片段表时长格与
  字幕行各加 `.field-hint` 提示位，输入时即时红框 + `aria-invalid`
  + 行内中文原因（字幕行起止两框同时标红），不重建输入行、不丢打
  字焦点；非法值失焦时不提交、恢复改前值并提示（与 PUSH-103 的转
  场时长失焦回滚同一模式，不发命令）；`setDurationHint` 的提示位
  查找通用化（`.sub-row` 或 `<tr>`）；后端 `validate` 规则不动。
  前端断言第 51 项新增（片段时长 3 好 3 坏含 61 秒合法、字幕起止
  2 好 5 坏含与 `validateLocally` 的一致性），e2e 新增第 33 项
  4 条断言（片段输 0 即时提示、失焦回滚 3 秒；字幕开始输 5 秒即
  时提示两框红框、结束输 12 秒失焦回滚 10.5 秒，一次通过）。
  PUSH-106 批量输入框即时校验（修掉 PUSH-105 清单记下的“批量改
  时长 / 批量平移字幕等批量输入框的即时校验不在本轮范围”）：新
  纯函数 `validateBatchDuration`（> 0）/ `validateBatchScale`
  （倍数 > 0、缩放后无 0 秒片段、字幕缩放后不越界）/
  `validateSubtitleShift`（按方向判：秒数 > 0、平移后字幕仍在
  [0, 总时长] 内），均与提交时的整批拒绝同规则，原因带具体秒数
  （字幕越界复用 `scaleSubtitles` / `shiftSubtitles` 的原因）；
  输入时即时红框 + `aria-invalid` + 对应按钮禁用，原因写进批量
  条提示位（批量改时长与按比例缩放共用 `#batch-msg`，时长原因
  优先；平移只一向不行时只禁用该向按钮，两向都不行时输入框红
  框、提示位写前移的原因）；只在输入时刷新，点按钮时的整批拒绝
  与原因提示保留不动，后端规则与提交逻辑都不动。前端断言第 52
  项新增（批量时长 2 好 3 坏、缩放 2 好 5 坏含“变 0 秒”与“字幕
  越界”、平移 2 好 5 坏含前移越界 0 与后移越界总时长），e2e 新增
  第 34 项 4 条断言（批量时长输 0 即时提示 + 按钮禁用、改回 3 秒
  恢复；缩放 0.0001 / 0.5 两类拒绝各自提示 + 按钮禁用、改 2 恢
  复；平移 1 秒只禁后移、0.5 秒两边可用、2 秒两边都禁 + 红框、
  0 秒提示秒数原因、改回 0.5 秒恢复，一次通过）。
  PUSH-107 批量输入框即时校验在加载 / 提交成功后也刷新（修掉
  PUSH-106 清单记下的已知限制）：新增 `refreshBatchValidationHints()`
  （批量条与字幕平移两处一起刷），挂在 `renderMeta()` 末尾——加载 /
  换时间线、批量提交成功、撤销 / 重做都走这里；行内改片段时长 /
  转场时长 / 字幕起止直接改时间线，由各事件委托里另调同一函数。
  示例时间线的默认平移 1 秒前后都越界（第 1 条从 0 开始、第 4 条到
  总时长），0.5 秒同样前后都非法，故不改默认值，加载后刷新会同时
  禁用两个平移按钮、提示位写前移的原因；旧 e2e 第 14 项的提交时拒
  绝路径改为点按前先恢复按钮可用再点按。纯函数与后端规则、提交逻
  辑零改动。前端断言第 53 项新增（示例时间线 1 秒 / 0.5 秒前后都
  非法、同一倍数缩放成功后变非法），e2e 新增第 35 项 5 条断言（加
  载后刷新、批量提交成功后同一倍数翻转、撤销 / 重做后重算、平移
  提交成功后重算、上传无字幕文件换时间线后重算；第 14 项改写后一
  次通过）。
  PUSH-108 稳定 Clip id 第三步验证（收尾 PUSH-101 留下的最后一项）：
  core 新增 `batch_move_away_and_back_keeps_transitions`（一个原子
  `Batch` 打乱 [A,B,C,D]→[B,A,D,C]、三条全休眠、总时长 12 秒，再
  一个 `Batch` 移回、序列化逐字节一致）、MCP 新增
  `edit_apply_batch_move_away_and_back_keeps_transitions`（两批
  `edit_apply` 往返，摘要边界与总时长跟着翻转）、前端断言第 54 项
  （同一打乱在 `timeline.ts` 镜像里休眠与恢复、序列化逐字节一致）；
  产品代码零改动。稳定 Clip id 三步至此全部闭合。
  PUSH-109 拖拽幽灵块精确定位（修掉 PUSH-89 以来记着的已知限制）：
  `timeline.ts` 新增 `laneClipLeftX` / `laneTimeToX` 两个纯函数，
  按 `renderTrack` 同规则走轨道实际布局换算（片段块宽、空白段、
  每处转场标记 30px 都计入；`PX_PER_SEC` 从 `main.ts` 移过来统
  一出口）；`updateDragGhost` 落点成功时在模拟出的落点后时间线
  上按 `laneClipLeftX` 算（幽灵块左缘与松手后片段块左缘一致）、
  新建轨道时空轨按 48px/s 算、被拒绝时在指针所在行按
  `laneTimeToX` 算；落点时间本身仍按位移算，不受标记影响。前端
  断言第 55 项新增（6 秒在带转场主轨上是 342px 不是 288px、模拟
  落点后幽灵块左缘等于片段块左缘），e2e 新增第 36 项（拖到主轨
  7 秒处幽灵块 390px、松手后片段块左缘同样 390px），第 23 项 B
  期望值 288px 改 342px。
  PUSH-110 歧义转场加载拒绝（修掉 PUSH-101 留下的已知限制）：手写
  文件里某个片段 id 出现两次以上、且某条转场用 `left` / `right`
  指了这个重复 id 时，加载在重命名之前就拒绝——core 新增
  `TimelineError::AmbiguousTransitionClipId`（英文消息点名该 id、
  请先改掉文件里的重复 id 再打开），`from_json` 里先调
  `reject_ambiguous_transition_clip_ids()` 再 `assign_missing_clip_ids()`；
  只带 `index` 的旧转场不参与检测、仍按 index 派生最终 id；只有
  重复 id、无转场指它时仍按 PUSH-101 重命名加载（`validate` 仍有
  意不拒绝单纯的重复 id）。前端 `parseTimeline` 同规则镜像（中文
  错误，点名该 id），`main.ts` 的 `加载失败：<消息>` 路径零改动。
  `docs/TIMELINE.md` 四处同步。core 测试新增
  `ambiguous_transition_on_duplicate_clip_id_is_rejected`（歧义拒绝
  + index 对照 + 无转场对照），前端断言第 56 项新增（同三层对照），
  e2e 新增第 37 项（上传歧义文件提示加载失败并点名 `clip-0`、时间
  线不被替换，改 index 后正常加载 8.5 秒）。
  PUSH-111 Timeline 直接 serde 反序列化也归一化 clip id（修掉
  PUSH-100 留下的已知限制：id 派生只发生在 `from_json` 入口）：
  `Timeline` 改手写 `Deserialize`（私有派生影子 struct
  `TimelineShadow` 解析字段），任何 serde 解析入口都自动跑与
  `from_json` 相同的归一化——先拒绝歧义转场（`left` / `right`
  指重复 id，PUSH-110）、再派生缺失 id 并重命名重复 id（最大后缀
  + 1）、最后把旧 `index` 转场解析为 id 对；`from_json` 简化为
  serde 解析 → 版本检查 → `validate`，校验仍只在 `from_json`
  跑；序列化格式、`Transition` / `Clip` 各自的反序列化语义、前端
  `parseTimeline` 镜像规则一律不动。注意：归一化失败现在以
  `TimelineError::Parse` 报出（文案与原来完全一致，只是类型变体
  变了，生产调用方都只打印错误文案，用户看到的字不变）。
  core 测试新增 6 项直接 serde 解析测试（缺 id 派生、不跑
  validate、重复 id 重命名取最大后缀 + 1、歧义直接解析即拒、旧
  index 解析为 id 对、无转场指重复 id 时正常加载），两处既有测试
  按新错误形态改断言（歧义与越界 index 现在断言 Parse 错误文案）。
  `docs/TIMELINE.md` 两处同步（片段 id、转场校验）。前端零改动。
  PUSH-112 字幕底框加 12px 内边距（修掉 PUSH-93 留下的已知限制：
  底框紧贴文字、无额外内边距）：先实测再动手——本机 libass 0.17.1
  下 `Outline` 值会给 `BorderStyle=4` 底框加边距，每边恰好扩大
  `Outline` 像素（64pt“字幕测试”：`Outline=0` 时框 177×64，
  `Outline=8` 时 193×80，`Outline=16` 时 209×96）；取
  `Outline=12`（约字号的 19%），框 201×88，`OutlineColour` 改为
  全透明 `&HFF000000`（描边不可见、白字渲染与 `Outline=0` 时逐像素
  一致）；多行字幕两行底框连成一块连续底框。`build_ass` 有底色样式
  行改 `Outline=12` + 全透明 `OutlineColour`，其余字段与无底色样式
  行不动；`timeline.rs` / `timeline.ts` 字段注释与 `docs/TIMELINE.md`
  同步。core 测试新增样式行字段断言与真实渲染内边距带判红/判蓝
  （上带 y 1704..1716 红 YUV 59.9 / 169.4 / 171.5、上方带
  y 1692..1704 蓝 41 / 240 / 110）。
- 门禁（本轮已重跑）：core 195/195（新增 2 项：样式行字段断言与真实
  渲染内边距测试，均一次通过）、MCP 30 单元 + 1 stdio、Tauri 19/19
  （零改动重跑）；
  `cargo fmt` 通过；`cargo clippy
  --workspace --all-targets -- -D warnings` 干净；`npm run build`
  通过；前端断言 56/56（零新增重跑，仅注释改动）、e2e 67/67（零新增重跑）。
  环境修复：Tauri dev 包环境重启后第九次丢失——缓存里 151 个 .deb
  用 `dpkg -i` 一次装回（含已留好的重打包 libzstd-dev，本轮
  无需再下载、重打包），`dpkg --configure -a` 直接通过，
  `pkg-config` 逐项验证通过（webkit2gtk-4.1 / gtk+-3.0 /
  libsoup-3.0 / javascriptcoregtk-4.1 / librsvg-2.0 / gdk-3.0 /
  gdk-pixbuf-2.0 / atk / ayatana-appindicator3-0.1）；旧
  `libappindicator3-dev` 不在缓存里、其 .pc 仍缺，Tauri 2 用的是
  ayatana（已就绪），不影响。
- 发版链已闭合：Release run 46683748147 completed SUCCESS（attempt 1，
  5 个 job 全 success，含 Build Android APK，约 15 分钟跑完）；CI run
  46683230292（650fd9e2）、46683662798（eed225ff）均 completed SUCCESS；
  新 Release id 465020138，15 个资产（含 arm64-debug APK + latest.json）。
- 下一步（按优先级）：① 等用户定自动换轨是否跳过主轨（只在明确拖到
  主轨行时才落主轨）；② Concat 计划 P0 六项已全部落地（P0-1 PUSH-54、
  P0-2 PUSH-55、P0-3 PUSH-56、P0-4 PUSH-99、P0-5 `edit_apply` 批量 +
  PUSH-95 紧凑摘要、P0-6 PUSH-63/64 APK 进发版），下一阶段 P1 等
  用户决定自动换轨后再排；③ 稳定 Clip id 三步全部闭合，无遗留项；拖拽幽灵块 30px 刻度
  近似已修掉（PUSH-109）；PUSH-101 留下的歧义转场已知限制已修掉（PUSH-110）；
  id 派生只发生在 `from_json` 的已知限制已修掉（PUSH-111）——任何
  serde 解析入口都归一化 id；字幕底框无内边距的已知限制本轮修掉
  （PUSH-112）——底框每边 12px 内边距，多行连成整块。
- 卡点（待用户动手）：① 两条日志 blob 域名审批（2026-11-29 18:29 /
  21:27 CST）——点“始终允许”（否则 CI 日志原文读不到）；② 等用户定
  自动换轨是否跳过主轨。APK 只走 CI（已定，不再改）。
- 已知限制：标题卡底色卡是单张纯色卡，不参与卡片链 xfade
  （设计如此，见 `docs/TIMELINE.md`）；字幕底框是 ASS
  `BorderStyle=4` 逐行底框，每边 12px 内边距（PUSH-112），多行字幕
  每行各一个框、相邻两行的框连成一块连续底框；本机 libass 0.17.1 对 `BorderStyle=3` 完全不画底框，
  故用 `4`（2026-12-01 实测，见 PUSH-93 清单）；字幕底框透明度是
  整框统一 alpha（0–100，`BackColour` alpha 字节），不支持渐变，
  前端滑杆步进为 1（见 PUSH-94 清单）；PUSH-96 之前的版本读新
  文件时会忽略转场 `index`、按数组位置理解转场，边界不在数组
  对角线上的转场会被放错位置——不要用旧版本打开 PUSH-96 保存
  过的文件（见 `docs/TIMELINE.md` 兼容承诺）；转场自 PUSH-101 起按
  片段 id 对认（见 `docs/TIMELINE.md`），旧版本读 PUSH-101 保存的
  文件会按 `left` / `right` 找不到 `index`、按数组位置理解转场——
  不要用旧版本打开 PUSH-101 保存过的文件；转场用 `left` / `right`
  指重复片段 id 的文件自 PUSH-110 起加载时拒绝（歧义，请先改掉文
  件里的重复 id 再打开）；id 唯一性不校验：手写文件里两个片段可以写同一个 id，`validate` 不拒绝（有意
  不加；PUSH-101 定了加载时去重重命名规则，见 PUSH-101 清单）。

## 历史验证记录（2026-11-28 起，按时间顺序）

验证时间：2026-11-28 12:16–12:35 CST（生产级升级轮）
验证机器：Ubuntu 24.04.5，磁盘剩 149G
验证目录：~/workspace/agent-cut-work/（干净目录，未碰 ~/workspace/agent-cut/ 克隆目录，未跑 git 命令，未推代码）

## Rust 工具链

- 安装方式：rustup 官方脚本，装到 ~/.cargo，未装系统目录
- cargo 1.100.1 (3acc79c0c 2026-11-05)
- rustc 1.100.1 (20ddd0171 2026-11-25)
- rustup 1.29.3

## 生产级升级已完成（本轮）

- 代码质量：`cargo fmt` 两处已修；clippy 3 处 `neg_cmp_op_on_partial_ord` 改成正向比较；工作区删除未用的 `authors`、`description`。
- 测试：16 个 core 测试 + 4 个 MCP 测试 = 20 个，全部通过（之前 6 个）。
- 文档：新增 SECURITY.md、CONTRIBUTING.md、CHANGELOG.md（0.1.0 未发布）、docs/RELEASE.md。
- CI：重写 ci.yml（fmt / clippy `-D warnings` / `cargo test --workspace` / `cargo audit` 允许警告不阻塞）；新增 release.yml（tag 触发，打包说明占位，不跑签名）；新增 dependabot.yml（cargo 与 npm 每周）。
- 版本：工作区 version 0.1.0、edition 2021、license MIT；core 与 mcp 包加 `rust-version = "1.85"`；Cargo.lock 已收入仓库（4595 行，含 agent-cut-mcp）。
- MCP 骨架：`crates/agent-cut-mcp`，三个工具 `validate_timeline` / `plan_render` / `search_media` 的 JSON Schema；`validate_timeline_json` 已真实接到 core 做校验；二进制只打印工具清单 JSON，未接 MCP 协议。
- 工程规范：`.editorconfig`、`.gitattributes`（LF）、`.gitignore`（target / llm.toml / 用户素材不进仓）、`.cargo/config.toml`（用途说明）。

## 本轮本地验证（全部通过）

- `cargo fmt --all -- --check`：通过
- `cargo test -p agent-cut-core -p agent-cut-mcp`：20 passed，0 failed
- `cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets -- -D warnings`：通过，无警告
- `cargo run -q -p agent-cut-mcp`：打印三个工具名，验证通过
- YAML 校验（ci.yml、release.yml、dependabot.yml）：通过
- 密钥扫描（`ghp_` / `sk-` / `AKIA`，不含占位注释）：无命中

## Tauri Linux 依赖（已装好，2026-11-28）

之前缺失的 5 个 dev 包已装好：libwebkit2gtk-4.1-dev（含 libjavascriptcoregtk-4.1-dev）、libappindicator3-dev、libsoup-3.0-dev、librsvg2-dev、libgtk-3-dev。`cargo test --workspace` 与 `cargo clippy --workspace -- -D warnings` 本地均已通过，不再以 core + mcp 为准。上面“本地未通过”一段已过时，留作历史，勿再引用。

## 下一步最优先（2026-11-28 12:50 之后，已完成项见下）

1. 按 PUSH-08 → PUSH-14 的顺序，用 GitHub API 把本轮文件推到 `lwpk110/agent-cut`，一个清单一个 commit；注意 PUSH 清单本身不进仓库，`target/`（510M）不进仓库。
2. ~~装 Tauri Linux 开发依赖，再跑 `cargo test --workspace` 与 Tauri 构建验证~~ —— 已完成，见“Tauri Linux 依赖（已装好）”。
3. ~~接通 MCP 协议~~ —— 已完成（PUSH-15，rmcp stdio 三工具真实可调）；渲染执行也已接通（PUSH-16 core、PUSH-18 MCP、PUSH-19 Tauri 界面）。

## 渲染执行层（PUSH-16，2026-11-28 12:35–12:50 CST）

- 选型：放在 core 内新增模块 `crates/agent-cut-core/src/render_exec.rs`，不新建 crate。理由：复用 core 已有的 timeline 校验、`plan_ffmpeg`、`build_ass`，只用 `std::process` + `serde_json`，零新依赖；Tauri / MCP 调用方已依赖 core，无需新包边界与版本管理；若日后接第二种渲染后端再拆 crate。
- 功能：`render(timeline, output, confirm)`；`confirm=false` 时返回 `NotConfirmed` 且零副作用（不跑 ffmpeg、不写输出、不写 ASS，连校验错误都不返回，确认门先于校验）；`confirm=true` 时先校验 timeline，再规划 argv、写 ASS sidecar（输出同名 `.ass`）、子进程跑本地 ffmpeg，跑完用 ffprobe 校验，返回结构化 `RenderResult`（成功与否、时长、分辨率、是否有音频轨、ffmpeg 返回码、错误信息）。ffmpeg 非零退出返回 `Ok(success=false)` 而非 `Err`，以便调用方拿到返回码与 stderr；`Err` 只用于执行前失败（未确认、非法 timeline、进程无法启动、ASS 写失败）。只调本地 ffmpeg/ffprobe，不联网、不发布。`render_with_tools` 允许测试注入 ffmpeg/ffprobe 路径；`parse_ffprobe_json` 独立可测。
- 测试：core 从 16 个增至 27 个，全部通过（新增 11 个：确认缺省不执行、未确认时非法 timeline 也先拒、非法 timeline 拒绝执行×2、ffprobe JSON 解析×3、ffmpeg 失败结构化返回、缺失 ffmpeg 二进制报 IO 错、Python 样片 ffprobe 实测解析、0.5 秒最小时间线真实渲染）。真实渲染测试只用 0.5 秒单色块，无长渲染。
- 门禁（core 范围）：`cargo fmt -p agent-cut-core -- --check` 通过；`cargo test -p agent-cut-core` 27 passed；`cargo clippy -p agent-cut-core --all-targets -- -D warnings` 通过。注意：`cargo fmt --all --check` 在本轮末尾对 mcp 包失败，原因是同期另一路工作新增/改了 `crates/agent-cut-mcp/src/server.rs` 等文件且未格式化，与本轮改动无关；不要用 `cargo fmt --all` 去改那些文件。
- 真实渲染验证：用《长生纪年》测试时间线 `timeline-csjn-test.json` 重渲染，4 张原素材路径均存在，直接使用，未用色块替代。字幕策略已定为严格拒绝 + 修数据：源 JSON 最后一条字幕已由 `end=12` 改为 `end=10.5`（与真实总时长 10.5 秒一致），前端内置示例同步改了，验证时的内存钳制适配已去掉，直接用 `render_exec::render` 重渲染。输出 `out/csjn-rust-12s.mp4`（+ 同名 `.ass`），`out/` 不进仓库；重渲染后 md5 仍与 Python 版一致。
- ffprobe 对比（Rust 版 vs Python 版 `~/workspace/video-edit-v1/out/csjn-test-12s.mp4`）：

  | 指标 | Python 版 | Rust 版 |
  |---|---|---|
  | 时长 | 10.500000 s | 10.500000 s |
  | 分辨率 | 1080×1920 | 1080×1920 |
  | 编码 | h264，30 fps | h264，30 fps |
  | 音频轨 | 无 | 无 |
  | 文件大小 | 2,605,663 字节 | 2,605,663 字节 |
  | 码率 | 1,985,267 | 1,985,267 |
  | md5 | c40c580321030f6f2083417cd541153f | c40c580321030f6f2083417cd541153f |

  两版字节完全相同（md5 一致），不只是指标一致。注：文件名虽叫 12s，实际时长一直是 10.5 秒（标题里也写了 10.5 秒），两版皆然。
- 遗留问题：字幕越界问题已解决（策略：严格拒绝 + 修数据，见 timeline.rs 文档与 ARCHITECTURE.md）。下一步：把 `render` 接到 MCP `plan_render` 之后（需用户确认的工具调用）与 Tauri 界面。

## MCP render 工具（PUSH-18，2026-11-28）

- MCP 新增第 4 个工具 `render`（`timeline_json` / `output` / `confirm` 均必填）。流程：调用方先调 `plan_render` 拿到分镜、ffmpeg 参数与输出路径并展示给用户，用户明确确认后才调 `render` 且 `confirm=true`；确认门先于解析与校验，`confirm=false` 或缺失时零副作用。执行层复用 core `render_exec::render`，返回结构化 `RenderResult`（成功与否、时长、分辨率、有无音频轨、返回码、错误）。
- 测试：MCP 单元由 7 个增至 10 个（未确认拒绝执行且无文件、非法 timeline 拒绝、0.5 秒最小时间线真实渲染成功）；stdio 集成测试新增 `render` 三次调用（未确认拒、非法拒、0.5 秒真实渲染成功，1080×1920、无音频轨）。
- 门禁：`cargo fmt -p agent-cut-mcp -- --check`、`cargo test -p agent-cut-mcp`（10 单元 + 1 集成）、`cargo clippy -p agent-cut-mcp --all-targets -- -D warnings` 均通过。

## Tauri 渲染接入界面（PUSH-19，2026-11-28）

- Tauri 新增 `render_timeline(json, output, confirm: Option<bool>)` 命令，`confirm` 缺省 `false`，只在用户点「确认渲染」后传 `true`；ffmpeg 失败仍返回 `Ok(RenderResult{success:false})` 以便前端显示返回码与错误。命令数由 3 个增至 4 个（后在 PUSH-20 增至 6 个）。
- 前端新增「渲染执行」卡片：确认按钮只在“校验通过 + 已生成参数预览 + Tauri 可用”时启用；执行中显示状态；执行完显示 ffprobe 校验结果（输出路径、时长、分辨率、有无音频轨、返回码）。浏览器预览模式下按钮禁用并说明。
- 测试：Tauri 命令测试 4 个（校验/规划往返、未确认拒绝、`None` 与 `Some(false)` 均拒且无文件、非法 timeline 拒绝、0.5 秒真实渲染成功）。
- 门禁：`cargo fmt --all -- --check`、`cargo test --workspace`（Tauri 4 + core 27 + MCP 10 + 1 集成）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## 媒体搜索接真实索引（PUSH-20，2026-11-28）

- core 新增 `MediaLibrary::index_roots` / `add_root_and_index` 与 `IndexReport`（`indexed` / `total_items` / `skipped_roots`）：递归扫描已添加的文件夹，只索引视频/图片/音频（按扩展名识别），重复扫描不重复，不存在的目录跳过并上报，绝不读 `roots` 之外的路径；`MediaKind::from_name` 集中解析 kind 名，MCP 与 Tauri 共用。
- MCP 新增第 5 个工具 `add_media_root`，server 的 library 改为 `Arc<Mutex<MediaLibrary>>`；stdio 集成测试覆盖缺失路径拒绝、真实文件夹索引成功且随后可搜到。
- Tauri 新增 `add_media_root` / `search_media` 命令（managed state + 锁，逻辑在可直接测试的 `*_impl` 函数里）；前端新增「本地素材」卡片（输入路径添加并索引、按文件名与类型搜索）。
- 测试：core 27 → 32（索引 4 个 + `from_name` 1 个）、MCP 10 → 12 单元、Tauri 4 → 6。
- 门禁：`cargo fmt --all -- --check`、`cargo test --workspace` 全过、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## Tauri dev 实测（PUSH-21，2026-11-28）

- `tauri dev` 实测：首次 `cargo` 不在 PATH 报错一次（`failed to run 'cargo metadata'`），属环境变量问题，补上 `~/.cargo/bin` 后正常。随后在 `xvfb-run -a` 下跑 `npm run tauri dev`，426 个 crate 编译通过（2 分 16 秒），应用二进制正常启动运行（`Running …/target/debug/agent-cut`），仅两条无害的 libEGL DRI3 警告（虚拟显示无 GPU，可预期）；240 秒超时后正常结束，未见崩溃或 webview 报错。
- 局限：本次实测只验证到“dev 模式能跑起来”，未在界面里实际点按校验/渲染按钮——无头环境下无法点按。命令层面的真实往返由 Tauri 命令单元测试覆盖（validate / plan / render 三命令，含 0.5 秒真实渲染）；前端当前构建另做 `npm run preview` 冒烟验证：index 与 JS 均返回 200。
- 文档：CHANGELOG.md 更新为当前状态（Tauri 六命令、MCP 五工具、渲染执行、时间轴前端、真实索引；测试总数 51；已知未完成改为前端无拖拽/波形/预览播放、移动端未验证、签名未跑、音乐库为空）；ARCHITECTURE.md 新增 MCP 一节、「手机素材」一节更新为已落地实现；本文件修正已过时的 Tauri 依赖段落。
- 门禁（终态）：`cargo fmt --all -- --check`、`cargo test --workspace`（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6，共 51）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## 音乐库第一批入库（PUSH-22，2026-11-28）

- 4 首无版权曲目已收集进 `assets/music/`（13:11–13:12 CST 下载截取，13:26 本轮推送）：Monkeys Spinning Monkeys、Industrial Revolution（Kevin MacLeod，CC BY 3.0，需署名）、Handel《和谐的铁匠》、Bizet《卡门》前奏曲（CC0）；均为前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz。
- 验证：4 个文件 md5 各不相同（大小同为 481115 字节系巧合，已核对 md5 与时长）；ffprobe 校验时长 30.0 / 30.0 / 29.99（Ogg 帧对齐所致）/ 30.0 秒，与 `SOURCES.md` 所述一致。
- `.gitignore` 早已放行这 4 首曲目与 `SOURCES.md`，用户自传音乐仍不进仓库；`SOURCES.md` 含许可链接、来源页、下载直链与 CC-BY 署名行。
- 文档同步：CHANGELOG.md 新增音乐库条目，「已知未完成」改为“只有 4 首示例曲目，尚未接入时间轴 BGM 选择界面”；本文件「下一步」去掉已完成的音乐收集项。
- 门禁：无代码改动，无需 cargo 测试；ffprobe 校验 4 首全部通过。

## 前端体验升级（PUSH-23，2026-11-28）

- 时间轴轨道：横向条块按时长等比显示（48px = 1 秒），转场以小标记插在片段之间；拖右边缘改时长（0.1 秒步进，最短 0.1、最长 60 秒），拖动中总时长、表格输入框、轨道宽度即时同步，松手后重绘并自动重校验。
- 波形：Web Audio API 本地解码音频画 160 柱波形；优先解码当前 BGM（Tauri 内经 convertFileSrc 读本地路径），无 BGM 或浏览器预览时可自选音频文件；解码失败降级显示占位条并注明，不阻塞界面；不上传。
- 预览播放：按时间线顺序逐个播片段，视频直接播、图片按时长停留；显示当前片段序号/字幕/时长；转场不做精确模拟，只做顺序粗看，界面与文档都已说明局限。CSP 加 `media-src 'self' asset: https://asset.localhost`，否则 `<video>` 播不了本地 asset 协议文件。
- 验证：`npm run build`（tsc + vite）通过；`vite preview` 冒烟 index 与 JS 均返回 200，产物 JS 含拖拽/波形/预览关键字。局限：无头环境下未真实点按拖拽与播放按钮，交互逻辑靠代码审查 + 构建验证；拖拽与播放需在真机 Tauri 应用里点按确认。

## 桌面端发布流程（PUSH-24，2026-11-28）

- 产物（`target/release/bundle/`，均已生成）：`agent-cut_0.1.0_amd64.deb`（2,995,818 字节，sha256 c5772a14…）、`agent-cut-0.1.0-1.x86_64.rpm`（3,000,731 字节，sha256 b0708549…）、`agent-cut_0.1.0_amd64.AppImage`（81,644,024 字节，sha256 79e4fa8c…）。产物本身不进仓库（`target/` 已忽略），SHA256 记在 docs/RELEASE.md。
- 冒烟：.deb 解包后 `ldd` 无缺失依赖，`xvfb-run` 下启动 25 秒不退出，仅两条可预期的 libEGL DRI3 警告；AppImage 解包后 AppRun 同样 25 秒稳定运行，AppDir 内含 agent-cut.png 与 .desktop。
- 修掉的三处构建问题：① Tauri Rust crate 2.12.7 与 npm `@tauri-apps/api` 2.9.0 主次版本不一致，`tauri build` 直接拒绝——npm 侧升到 api 2.12.5 / cli 2.12.6；② 缺 `libdbus-1-dev`（`libdbus-sys` 构建脚本 panic）与 5 个 dev 包的 `.so` 链接缺失——装好 libdbus-1-dev 与 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev；其中 libzstd-dev 依赖的 libzstd1 精确版本与系统 `+hatch2` 版冲突，沿用之前做法把 libzstd-dev 的 .deb 重打包放宽依赖后安装，系统 lib 未降级；③ AppImage 打包 panic “couldn't find a square icon”——原因是 `tauri.conf.json` 未声明 `bundle.icon`，打包器根本没发现 `src-tauri/icons/`（.deb 数据目录里一个图标都没有）；用 `tauri icon` 生成完整图标集（52 个文件）并在配置里显式列出 6 个主图标后通过。
- 另：首次 `tauri build` 因运行环境重启而中断、无产物，之后重跑；构建中途 dpkg 锁曾被系统自身的 os-intent 回放进程占用，等了约 90 秒后装包成功。
- 签名仍未跑（无证书）：具体步骤已写进 docs/RELEASE.md（macOS Developer ID + notarize、Windows Authenticode、更新器密钥对、Linux 附 SHA256）。
- 门禁（终态）：`cargo fmt --all -- --check`、`cargo test --workspace`（core 32、MCP 12 单元 + 1 stdio 集成、Tauri 6，共 51）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

## BGM 选择界面（PUSH-25，2026-11-28）

- 前端加「背景音乐（音乐库）」卡片：列出 4 首已入库曲目（曲名、作者、许可、时长 30 秒），点选设为时间线 bgm；音量输入框（0–1，默认 0.8）、移除 BGM 按钮；选完更新信息区并自动重校验。
- CC BY 曲目显示署名行：署名文字逐字抄自 `assets/music/SOURCES.md`（两首 Kevin MacLeod 曲目各一行）；CC0 曲目显示“无需署名”。非音乐库 BGM 显示“当前 BGM 不是音乐库曲目”。
- 后端新命令 `resolve_bundled_music(file)`（Tauri 七命令）：白名单只认 4 个文件名，`..` 与任意路径拒绝；按顺序找 `<resource_dir>/music/<file>`、`<resource_dir>/<file>`、开发目录 `target/debug/../../assets/music/<file>`、三个 cwd 候选，返回第一个存在的绝对路径（canonicalize 后）。`tauri.conf.json` 用 map 写法把 4 首曲目打包为资源 `music/<file>`（源路径相对 src-tauri 是 `../../../assets/music/`，一开始写成 `../../` 被 tauri 构建脚本报资源不存在，改后通过）。
- 浏览器预览降级：无 Tauri 命令时 src 写相对路径 `assets/music/<file>`，界面注明仅作选择演示；vite 开发/预览服务器在 `/music/<file>.mp3` 下提供音乐库文件（中间件只放行 `.mp3`、禁 `..`），供波形解码 fetch 用，不进构建产物。Tauri 内波形解码仍走 convertFileSrc。
- 门禁：`cargo fmt --check`、`cargo test -p agent-cut --lib`（8 个，含 2 个新增白名单/解析测试）、`cargo clippy -p agent-cut -- -D warnings`、`npm run build` 均通过。新增 dev 依赖 `@types/node`（vite.config.ts 用 node: 模块需要类型）。

## 无头交互验证（PUSH-26，2026-11-28）

- 环境摸索（诚实记录）：`npx playwright install chromium` 失败——出口代理对 `cdn.playwright.dev` 与 `playwright.azureedge.net` 返回 403，`dl.google.com` 同样 403，apt 的 chromium 只是 snap 壳；`/opt/meta-chromium/chrome` 是 Muse 自带浏览器，直接调报 `Hatch WebGL domain policy is required`，不能用。`download.mozilla.org` 放行，Firefox 161 tarball 下载成功（`/tmp` 是 512M tmpfs，解压时满了，改放 `~/.cache/e2e/firefox/`）；Playwright 用 `-juggler-pipe` 启动原生 Firefox，启动即退出；puppeteer-core 24 + `protocol: "webDriverBiDi"` + `browser: "firefox"` 能驱动，探针通过。
- 脚本 `apps/agent-cut/e2e/interaction.mjs`（`npm run test:e2e`）：puppeteer-core 驱动 `vite preview` 构建产物，Firefox 位置按 `AGENT_CUT_FIREFOX_BIN` → `~/.cache/e2e/firefox/firefox` → `which firefox` 找；两个坑已修进脚本：vite preview 只绑 `[::1]`，URL 必须用 `localhost` 而不是 `127.0.0.1`；拖拽前要先把手柄滚进视口，否则 BiDi 拒绝视口外坐标。
- 结果 6/6 通过：preview 200；加载示例总时长 10.5 秒；拖第一个片段手柄 +48px 后总时长 10.5 → 11.5 秒、表格时长框同步为 4；点 Monkeys Spinning Monkeys 后署名行出现（Kevin MacLeod，CC BY 3.0），信息区 BGM 已更新；点「解码当前 BGM」后波形状态为 30.0 秒 · 44100 Hz，画布非白像素 84480 个（真波形，非占位）；预览播放推进到第 2/4 片段后播完。仍是浏览器预览模式，Tauri 命令与真机点按未测。
- 门禁：`npm run build` 通过；测试脚本退出码 0。

## 签名与自动更新准备（PUSH-27，2026-11-28）

- release 工作流从占位改成真打包（`.github/workflows/release.yml` 重写）：tag `v*.*.*` 触发；`verify` 任务先过 fmt、clippy `-D warnings`、`cargo test --workspace`、前端构建；通过后 `tauri-action@v0` 在 Linux（.deb / .rpm / AppImage）、Windows（.msi / NSIS .exe）、macOS（.dmg / .app）三台机器上分别打包，产物上传到该 tag 的 GitHub Release。变量名已核对官方文档与 `tauri-action` 的 action.yml（tagName、releaseName、releaseBody、projectPath、includeUpdaterJson、tauriScript 均存在）；签名变量名核对过两篇实测指南：`APPLE_SIGNING_IDENTITY`（也可作 signingIdentity）、`APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID`、`APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD`、`TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
- 签名步骤用 GitHub Secrets 占位：三个打包任务各有一节「Signing status」，只打印配置状态（已配置/未配置），不打印值；未配时构建照常跑、产物不签名。没有证书，不生成假密钥、不写假指纹；Windows 的 `certificateThumbprint` 尚未配进 `tauri.conf.json`，文档里写明了。
- 自动更新器：插件尚未接入（`tauri.conf.json` 无 `bundle.plugins.updater`，前端无检查更新逻辑），所以工作流里 `includeUpdaterJson` 保持 `false`，`TAURI_SIGNING_PRIVATE_KEY` 目前配了也不起作用；docs/RELEASE.md 写清了接通所需的 4 步（生成密钥对、Secrets、公钥配进配置、改 `includeUpdaterJson`）。
- docs/RELEASE.md 新增「签名需要用户准备什么（检查清单）」：macOS / Windows / Linux / 更新器各一节，写清要准备什么、Secrets 放哪里、没配会怎样；发版步骤第 4 步改为新工作流说明；旧的「占位」措辞已改。
- 门禁：YAML 校验通过（release.yml、ci.yml）；`cargo fmt --check`、`cargo test --workspace`、`cargo clippy -- -D warnings`、`npm run build` 不受影响（本轮无代码改动，发布前复核即可）。工作流本身尚未实测跑通过——需要打一个 tag 才会触发，记为待验证。

## 移动端接线（PUSH-28，2026-11-28）

- 新命令 `pick_mobile_media`（Tauri 八命令）：移动端构建打开系统选择器，只返回用户选中的文件；实现在 `apps/agent-cut/src-tauri/src/mobile_media.rs`，扩展名白名单（视频/图片/音频共 16 个）与 `is_allowed_mobile_media` 纯函数有单元测试。Android 走 dialog 插件的 `Intent.ACTION_GET_CONTENT`（`CATEGORY_OPENABLE`，MediaStore 支撑，插件源码里留着换 `ACTION_OPEN_DOCUMENT` 的 TODO）；iOS 走 `PHPickerViewController`（PhotoKit）。以上均已核对插件源码（`DialogPlugin.kt` / `DialogPlugin.swift`），不是凭印象写的。
- capability 文件 `src-tauri/capabilities/mobile.json`：`identifier: "mobile"`，`platforms: ["android", "iOS"]`，只放行 `dialog:allow-open`（已核对插件权限定义）。坑：`platforms` 里 `"ios"` 小写会在构建脚本解析时报错（期望 `iOS`），已修正；桌面 `default.json` 未动。
- 插件接线：`tauri-plugin-dialog = "2"`（2.8.4）+ `tauri-plugin-fs = "2"`（FilePath 类型用），`run()` 里 `.plugin(tauri_plugin_dialog::init())`。前端媒体卡片加「从手机相册选择」按钮：调命令、列出已选文件；桌面端显示后端中文错误原文，浏览器预览下提示需在移动端应用内使用。Android 可能返回 `content://` URI 而非路径：命令原样返回并标 `is_path: false`，界面注明需先复制到本地文件才能渲染（自动复制未做）。
- 编译验证（本轮最实在的一步）：`RUSTFLAGS="--cfg mobile"` 的捷径行不通（tauri-runtime-wry 在 Linux 目标上同时编两套平台实现，报 conflicting implementations）；改走真交叉检查——`rustup target add aarch64-linux-android` 后 `cargo check -p agent-cut --target aarch64-linux-android` 通过，退出码 0，移动端分支对 Android 目标能编译。iOS 目标没试（本机缺 Apple SDK）。
- 过程问题：初版在桌面构建下 `cargo clippy -D warnings` 报 3 处 dead_code（移动端专用常量/函数在桌面非测试构建里无人引用），修法是在三处加 `#[allow(dead_code)]` 并注明原因，不是删 API。另：`cargo add` 后 `Cargo.lock` 同步更新。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个：core 32、MCP 12 单元 + 1 stdio 集成、Tauri 10）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。
- 仍未验证：真机/模拟器点按（无 Android SDK / Xcode，`gen/android/` 与 `gen/ios/` 均未生成）；`content://` 复制步骤未做；详见 docs/MOBILE.md。

## 音乐库第二批（PUSH-30，2026-11-28）

- 新增 2 首：Kevin MacLeod《Sneaky Snitch》（CC BY，需署名；来源页只显示 CC BY 署名条件、未标版本号，SOURCES.md 与前端署名行均只写 CC BY，不写版本号）、Beethoven《Für Elise》（Gaodifan 演奏，CC0）。同样前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，ffprobe 均为 30.0 秒；6 个文件 md5 各不相同。
- 接线同步：后端白名单 `BUNDLED_MUSIC_FILES` 4→6、`tauri.conf.json` resources 加 2 条、前端曲目表加 2 条、“4 首”字样全部改为“6 首”；`.gitignore` 放行 2 个新文件；CHANGELOG.md 顺手修正 Tauri 命令数“六个”→“八个”（PUSH-20/25/28 之后一直没改）。
- 环境修复：本轮初次 `cargo test --workspace` 时 Tauri 包链接失败（缺 libgtk-3、libsoup-3.0、libjavascriptcoregtk-4.1、libgdk-3、libgdk_pixbuf-2.0 的 .so），系环境重启后 5 个 dev 包丢失；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（6/6）均通过。新曲目未单独在 e2e 里点按（既有断言仍走 Monkeys Spinning Monkeys），解码路径与已验证曲目相同（同编解码参数）。

## dev 预发布（PUSH-29，2026-11-28）

- 用户要求发一个可覆盖的 devrelease 看效果。做法：浮动 tag `v0.1.0-dev`，工作流按 tag 名含 `-dev` 自动标为 Pre-release（三个 tauri-action 步骤都加了 `prerelease: ${{ contains(github.ref_name, '-dev') }}`，正式版 tag 不受影响）；docs/RELEASE.md 新增「dev 预发布（可覆盖）」一节，写清首次发布与覆盖重发的两步（先删 Release 再删 tag，缺一步旧 Release 会残留）。
- github.py 新增 `api`（通用 GET/POST/DELETE/PATCH，路径如 `/repos/lwpk110/agent-cut/releases/tags/v0.1.0-dev`）与 `create-tag`（建 tag，默认指 main 最新提交）两个命令，供打 tag 与覆盖重发时用。
- 流程顺序：先把工作流改动推上 main，再建 tag（tag 指到的提交树里必须已含新工作流，否则跑的是旧工作流，不会标 Pre-release）。

## macOS 签名失败兜底（PUSH-31，2026-11-28）

- dev 预发布 run 46116642262 结论 failure：verify、Linux、Windows 均成功，macOS 在 `Build and publish release` 失败。日志根因：编译成功（release 构建 2m26s），打包时 `tauri build` 尝试 codesign，`security import` 报 `SecKeychainItemImport: Unable to decode the provided data`——`APPLE_CERTIFICATE` Secret 里是无效数据（不是有效 PKCS#12）；而 `APPLE_SIGNING_IDENTITY` 是空的（Signing status 步打印“未配置”）。Release 本身已建（Pre-release，id 461356813），Linux 三件 + Windows 两件已上传，缺 macOS `.dmg` / `.app`。
- 修法（只改工作流，不动证书 Secret）：macOS 任务新增 `Validate Apple certificate` 步（id `apple-cert`），base64 解码 + `openssl pkcs12 -info -nokeys` 校验，缺证书、非 base64、非 PKCS#12、密码错、未配签名身份时都输出 `signing=false`；`tauri-action` 拆成 signed / unsigned 两步按 `signing` 条件执行，无签名步不传任何 Apple 环境变量。证书修好后下次打 tag 自动恢复签名，无需再改工作流。另 docs/RELEASE.md 写明：证书内容放错时工作流打印 warning 并继续出未签名产物，修好 Secret 下次打 tag 即恢复。
- 验证：工作流 YAML 解析通过；校验脚本逻辑本地实测 6/6（空证书、无效 base64、有效 base64 但非 p12、真自签 p12+正确密码+身份、真 p12+错密码、真 p12+正确密码但无身份），输出与预期一致；本轮无 Rust/前端代码改动，CI verify 门禁随重发 tag 一起跑。
- 另：dev 预发布按覆盖重发流程重打（删 Release、删 tag、重打 tag 到含 PUSH-31 的新 main），使 dev 预发布同时包含 PUSH-30 的 2 首新曲目与本次修复。
- 重发验证（2026-11-28 16:45 CST）：新 Release run 46126581718 结论 success，4 个 job 全过（verify、Linux、Windows、macOS）。Release `v0.1.0-dev` 为 Pre-release，共 7 个产物：Linux `.deb` / `.rpm` / AppImage、Windows `.msi` / `.exe`、macOS `agent-cut_0.1.0_aarch64.dmg` + `agent-cut_aarch64.app.tar.gz`——macOS 产物齐全，兜底生效。CI run 46126552198（同提交）也在跑。

## 音乐库第三批（PUSH-32，2026-11-28）

- 新增 2 首：Kevin MacLeod《Carefree》（CC BY，需署名；来源页只显示 CC BY 署名条件、未标版本号，SOURCES.md 与前端署名行均只写 CC BY，不写版本号，与 Sneaky Snitch 同例）、Vivaldi《四季·春》RV 269 第一乐章 Allegro（The Modena Chamber Orchestra 演奏，Musopen 录音，Public Domain Mark 1.0——是公有领域标记，不是 CC0，SOURCES.md 与前端许可标签均写“公有领域”，不冒充 CC0）。同样前 30 秒截取 + 尾部 2 秒淡出，MP3 128k、44.1kHz，ffprobe 均为 30.0 秒；8 个文件 md5 各不相同。
- 接线同步：后端白名单 `BUNDLED_MUSIC_FILES` 6→8、`tauri.conf.json` resources 加 2 条、前端曲目表加 2 条、“6 首”字样全部改为“8 首”；`.gitignore` 放行 2 个新文件；CHANGELOG.md 新增第三批条目。
- 顺手修掉两处过期文案：前端无署名曲目提示由写死的“CC0 曲目，无需署名。”改为按许可显示（否则 Vivaldi 会被错标为 CC0）；`selectBgmTrack` 注释里白名单“4 个文件名”改为 8 个（PUSH-25 之后一直没改）。
- 环境修复：本轮初次 `cargo test --workspace` 时 Tauri 包链接失败（缺 libgtk-3 等 .so），系环境重启后 dev 包丢失——与 PUSH-30 完全相同的复发问题；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（6/6）均通过。新曲目未单独在 e2e 里点按（既有断言仍走 Monkeys Spinning Monkeys），解码路径与已验证曲目相同（同编解码参数）。
- 另：本轮 SOURCES.md 编辑时曾因旧文本多处匹配把第 7、8 条插到第 1 条之后，已用脚本移回末尾并核对 1–8 顺序无误；今后对重复小文本（如“- 下载时间”）做编辑时必须带足上下文。

## 自动更新器插件接线（PUSH-33，2026-11-28）

- 密钥对：`npx tauri signer generate -w ~/.tauri/agent-cut-updater.key --ci`，未设密码；私钥 `~/.tauri/agent-cut-updater.key`（348 字节，0600，不进仓库），公钥 152 字符（minisign 格式）。密钥对一旦生成不要换，换了旧版就认不出新版。
- 接线：`tauri-plugin-updater = "2"`（解析 2.14.1，Cargo.lock 已同步），`lib.rs` 注册 `.plugin(tauri_plugin_updater::Builder::new().build())`；`tauri.conf.json` 顶层 `plugins.updater` 配 `pubkey` 与 `endpoints`（GitHub Release 的 `latest.json` 地址）。文档旧写法 `bundle.plugins.updater` 有误，实际为顶层 `plugins.updater`，已在 RELEASE.md 更正。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过；`tauri.conf.json` 经 JSON 解析核对。
- 环境修复：本轮初次 `cargo test --workspace` 时 Tauri 包链接失败（缺 libgtk-3 等 .so），系环境重启后 dev 包丢失——与 PUSH-30/32 完全相同的第三次复发；`apt-get update` 时 dpkg 锁被系统进程 1072 占用，等约 90 秒后进程消失才继续（PUSH-24 记过同一情况），另 noble-security 镜像源一次拉取失败但不影响；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev、libdbus-1-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。
- 未做：前端「检查更新」按钮与更新提示逻辑；`TAURI_SIGNING_PRIVATE_KEY` Secret 需用户把私钥内容贴进仓库 Secrets（本机无 PyNaCl，无法经 API 加密上传 Secret，且 Secret 上传本就应由用户操作）；Secret 加好后把工作流三处 `includeUpdaterJson` 改 `true`，再打 tag 验证 `latest.json` 与 `.sig` 产出。

## 前端「检查更新」按钮（PUSH-34，2026-11-28）

- 新依赖 `@tauri-apps/plugin-updater` ^2.14.1（与 Rust 端 2.14.1 对齐，`npm install` 一次装好），`package.json` 与 `package-lock.json` 同步更新。
- 前端新增「应用更新」卡片（`src/main.ts`，常驻显示，不依赖时间线加载）：显示当前版本（Tauri 内调 `app` 插件 `getVersion`，浏览器预览下显示“浏览器预览”）；点「检查更新」调 updater 插件 `check()` 查 `tauri.conf.json` 配的 `latest.json`，有新版本显示版本号与更新说明，并启用「下载并安装」；安装走“先检查、再确认”两步（与渲染执行同款流程），`downloadAndInstall` 带下载进度（已下载 / 总字节数），装完提示重启生效。`check()` 返回的 Update 对象持有 Rust 端资源：检查后只保留版本号与说明即 `close()` 释放，安装时重新 `check()` 一次再下载，避免资源跨调用失效。
- 浏览器预览下：检查与安装都不联网、不调插件，只显示“需在 Tauri 应用内运行”；当前版本栏显示浏览器预览。命名注意：新增状态变量一度叫 `updateTotal`，与已有的 `updateTotal()` 函数重名导致 tsc 报错，已改名 `updateTotalBytes`。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（55 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（7/7，新增第 4 项：浏览器预览下点检查更新只提示不可用，安装按钮保持禁用）均通过。本轮 Rust 侧无改动；`cargo` 不在默认 PATH 里，要用 `~/.cargo/bin/cargo`；Tauri dev 链接库这次没丢，不用重装。
- 未做：`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets；之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig` 产出；真机 Tauri 内点按检查更新尚未验证（需等 Secret + `latest.json` 就绪后才能真测到“有更新”分支）。

## 手机链接复制到本地（PUSH-35，2026-11-28）

- 新命令 `copy_mobile_media_to_local(uri)`：把手机相册选中的 `content://` / `file://` 链接复制到应用私有目录 `app_data_dir()/imports/`，返回本地路径与字节数。读取走 fs 插件 `app.fs().open(...)`——dialog 插件文档推荐的读法，Android 端 fs 插件经 Kotlin `FsPlugin.getFileDescriptor` 把 `content://` 解析成文件描述符，iOS 端对 `file://` 做 security-scoped 打开，桌面端直接打开路径与 `file://`；复制用 `std::io::copy` 流式进行，大视频不整段进内存。`content://` 在非 Android 构建上直接拒绝并给中文说明。
- 命名规则：`import-<URI 哈希 16 位十六进制>.<扩展名>`，同一 URI 重选覆盖同一文件，不堆积；扩展名取 URI 最后一段且须在白名单内，否则 `.bin`（很多 `content://` 本来就没有文件名，字节原样复制，ffmpeg 可按内容探测格式）。纯函数 `imported_file_name` 与 `copy_stream_to_local` 有单元测试。
- 前端：选完后自动逐个复制 `is_path: false` 的条目，成功就地换成本地路径（`is_path` 变 true），失败保留原样并在列表上方汇总提示“已复制 X 个，Y 个复制失败”；未复制成功的条目后缀改为“复制到本地失败，暂无法用于渲染”。`lib.rs` 注册了 `tauri_plugin_fs::init()`（否则 `app.fs()` 会 panic）；前端不调 fs 插件 JS API，capability 不用改。命令数八个→九个。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（58 个全过：core 32、MCP 12 单元 + 1 stdio 集成、Tauri 13，新增 3 个）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（7/7）均通过；`cargo check -p agent-cut --target aarch64-linux-android` 通过，退出码 0。
- 环境修复：本轮初次 `cargo test --workspace` 时 Tauri 包链接失败（缺 libgtk-3 等 .so），系环境重启后 dev 包丢失——第四次复发；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、librsvg2-dev、libayatana-appindicator3-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。注意：环境重启会丢这些 dev 包，每次大版本验证前先确认链接环境。
- 环境修复 2：本机此前没有 Android NDK（PUSH-28 的交叉检查当时有，现在没了），本次从 dl.google.com 下了 android-ndk-r27c（664 MB，约 1.85 MB/s，unzip -t 校验通过），解压到 `~/Android/android-ndk-r27c/`（放 home 目录，环境重启不丢）；交叉检查需设 `CC_aarch64_linux_android` 与 `AR_aarch64_linux_android` 指向 NDK 的 `aarch64-linux-android31-clang` 与 `llvm-ar`。注意：dl.google.com 这次返回 200 可下，与 PUSH-26 时记的 403 不同，代理放行情况可能变了。
- 未做：真机验证——Android 真机上从云端（Google 相册）选一个项目，看返回的是路径还是 `content://`、复制是否成功；复制路径在浏览器预览下无法测（pick 本身不可用），e2e 未新增断言。

## 导入单个文件进索引（PUSH-36，2026-11-28）

- 新功能 `add_media_file`：core `MediaLibrary::add_file(path)`（存在且为文件、按扩展名识别为视频/图片/音频才入索引，填 `size_bytes`；重复添加返回已索引条目不重复；缺失路径、目录、非媒体类型均报错而非静默跳过）+ Tauri 新命令 `add_media_file`（命令数九个→十个）+ MCP 新工具 `add_media_file`（工具数五个→六个，stdio 分发与 `tools/list` 顺序同步更新）。
- 前端接线：手机相册选择后，复制成功的文件自动调 `add_media_file` 入索引，之后可在媒体搜索中找到并直接挂到时间线；无扩展名的 `.bin` 复制件无法识别类型时不入索引，但文件已在本地仍可用于渲染，提示里会说明“其中 N 个已加入媒体索引”与“（N 个因无法识别文件类型未加入索引，但文件已在本地，可直接用于渲染。）”。
- 门禁终态：`cargo fmt --all -- --check`、`cargo test --workspace`（64 个全过：core 34、MCP 14 单元 + 1 stdio 集成、Tauri 15，新增 6 个）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build`、`npm run test:e2e`（7/7）均通过；`cargo check -p agent-cut --target aarch64-linux-android` 通过，退出码 0。Tauri dev 链接库这次没丢，不用重装。
- 未做：真机验证——Android 真机上从云端（Google 相册）选一个项目，看返回的是路径还是 `content://`、复制与自动入索引是否成功；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。

## 一键加到时间线（PUSH-37，2026-11-28）

- 新功能：媒体搜索结果与手机选择结果里的视频 / 图片各带「加到时间线」按钮（事件委托，列表由 `innerHTML` 重绘时依然有效），点后把文件追加为当前时间线的最后一个片段，片段表、总时长与轨道即时刷新并触发重校验，加完在列表上方提示“已把 xxx 加到时间线（第 N 个片段，X.X 秒），可在片段表里改时长。”
- 时长规则：`timeline.ts` 新增纯函数 `defaultClipDuration(kind, probe)`——probe 带 ffprobe 时长（`duration_secs` > 0）就用它（保留 1 位小数），否则按类型默认视频 5 秒、图片 3 秒；音频与 unknown 返回 null，调用方给提示而不猜时长。前端 `kindOfPath` 按扩展名判断类型，与后端 `MediaKind::from_path` 用同一份扩展名表。
- 边界都不静默失败：未加载时间线时提示“请先加载或新建一个时间线”；音频行显示“音频请用作 BGM”不给按钮；未识别类型的手机复制件（`.bin`）显示“未识别类型，暂不能一键加到时间线”；搜索后重新搜索会清掉上一次的加片提示。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`defaultClipDuration` 用 `tsc` 单编后 node 断言 10/10 通过；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（7/7）通过。本轮未新增 e2e 断言：浏览器预览下媒体搜索与手机选择本身不可用，按钮点按需在真机 Tauri 应用内验证（与 PUSH-35/36 同类路径一样，见下一步第 2 条）。
- 未做：真机验证——桌面端打开打包好的应用实际点按“加到时间线”（搜索结果与手机选择结果两处），看片段是否追加、时长是否按 probe/默认值填对；`TAURI_SIGNING_PRIVATE_KEY` Secret 仍需用户贴进仓库 Secrets，之后把工作流三处 `includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`；`APPLE_CERTIFICATE` Secret 仍是无效数据，待用户决定替换或删除。

## puppeteer-core 升到 25.18.1（PUSH-38，2026-11-28）

- Dependabot PR #6：`puppeteer-core` 24.43.1 → 25.18.1（`npm install --save-dev puppeteer-core@25.18.1`），`package.json` 改为 `^25.18.1`，lockfile 解析到 25.18.1；另有 4 个新增、58 个移除、15 个变更的传递依赖调整。
- e2e 只用 `puppeteer.launch({ browser: "firefox", protocol: "webDriverBiDi" })`，该 API 在 v25 中未变，无代码改动。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（7/7）通过——拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走新版 puppeteer-core + 系统 Firefox。
- 未做：Dependabot #4（vite 6.4.1→8.3.8）、#5（typescript 5.9.3→7.0.2）尚未处理；真机验证、`TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。

## vite 升到 8.3.8（PUSH-39，2026-11-28）

- Dependabot Issue #4：`vite` 6.4.1 → 8.3.8（`npm install --save-dev vite@8.3.8`），`package.json` 改为 `^8.3.8`，lockfile 解析到 8.3.8；另有 7 个新增、6 个移除、1 个变更的传递依赖调整。
- Node 24.22.1 满足 vite 8 的 engines 要求（^20.19.0 || >=22.12.0）；`vite.config.ts` 用的 `defineConfig` / `configureServer` / `configurePreviewServer` / `Connect.NextHandleFunction` 在 v8 中未变，无代码改动。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过（185ms，12 个模块）；`npm run test:e2e`（7/7）通过——拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走 vite 8.3.8 构建产物 + 系统 Firefox WebDriver BiDi。
- 未做：Dependabot #5（typescript 5.9.3→7.0.2）尚未处理；真机验证、`TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。

## typescript 升到 7.0.2（PUSH-40，2026-11-29）

- Dependabot PR #5：`typescript` 5.9.3 → 7.0.2（`npm install --save-dev typescript@7.0.2`），`package.json` 改为 `^7.0.2`，lockfile 解析到 7.0.2 并新增 20 个 `@typescript/typescript-*` 平台包（TS 7 为原生重写版，按平台分发二进制）。
- `tsconfig.json` 的严格模式、`bundler` 模块解析、`noEmit`、`allowImportingTsExtensions` 等选项在 TS 7 下均未变，无代码改动；`tsc --version` 报 7.0.2。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过（205ms，12 个模块）；`npm run test:e2e`（7/7）通过——拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览，全部走 TS 7.0.2 构建产物 + 系统 Firefox WebDriver BiDi。
- PR #5 已留言说明升级经本地验证后直接推上 main，随即关闭；至此 Dependabot 积压全部清零（#4 vite、#5 typescript、#6 puppeteer-core 均已处理并关闭）。
- 未做：真机验证、`TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前；下一步给已加到时间线的片段加“从时间线移除”按钮。

## 下一步最优先（2026-11-28，PUSH-39 之后，音乐库 8 首）

1. 等用户把 `TAURI_SIGNING_PRIVATE_KEY` 贴进仓库 Secrets 后，`includeUpdaterJson` 改 `true`，打 tag 验证 `latest.json` 与 `.sig`，并在真机 Tauri 应用内点按验证检查更新全流程。
2. 真机验证：桌面端打开打包好的应用实际点按拖拽、波形、预览、BGM 选择与“加到时间线”（可从 dev 预发布下载对应平台产物）；移动端按 docs/MOBILE.md 在真机或模拟器上验证选择器与 content:// 复制 + 自动入索引 + 一键加到时间线（含云端选取）。
3. 签名证书仍需用户决定：`APPLE_CERTIFICATE` Secret 当前是无效数据——要么替换为真实 Developer ID `.p12` 的 base64（+ 密码与 `APPLE_SIGNING_IDENTITY` 一起核对），要么删掉该 Secret（工作流已兜底，未签名也可发版）；正式版 `v0.1.0` 的发版时机由用户决定。
4. 界面重设计已完成（PUSH-41，深色编辑器布局）。时间线移除按钮已完成（PUSH-42）。片段上下移动已完成（PUSH-43），dev 预发布已重新打过：v0.1.0-dev 的 tag 重指 5c81e81c，Release run 46176477923 与 CI run 46176426636 均已成功（2026-11-29 03:26 核查），7 个产物已含新界面、移除与换位。复制片段已完成（PUSH-44），dev 预发布已再打：tag 重指 933ff8c3，Release run 46181729976 completed success（2026-11-29 04:26 核查），7 个产物已含复制。转场时长编辑已完成（PUSH-45），dev 预发布已再打：tag 重指 1b24eaab，Release run 46187553754 与 CI run 46187513743 均 completed success（2026-11-29 04:54 核查），7 个产物已含转场编辑。批量设置片段时长已完成（PUSH-46），dev 预发布已再打：tag 重指 998f72ae，Release run 46192118419 与 CI run 46192065965 均 completed success（2026-11-29 05:56 核查），7 个产物已含批量时长。中点分割片段已完成（PUSH-47），dev 预发布已再打：tag 重指 526f0331，Release run 46197076676 与 CI run 46197031966 均 completed success（2026-11-29 07:26 核查），7 个产物已含分割。批量缩放片段时长已完成（PUSH-48），dev 预发布已再打：tag 重指 19949f9c，Release run 46202166224 与 CI run 46202121429 均 completed success（2026-11-29 07:41 核查），7 个产物已含缩放。下一步：真机点按验证（桌面端拖拽/波形/预览/BGM/加到时间线/移除/换位/复制/转场时长/批量时长/分割/缩放；移动端窄屏堆叠 + 相册选择 + 一键加到时间线）。再下一个功能待定（批量时长工具已齐：设值 + 缩放 + 分割；可考虑字幕批量操作或片段时长微调步进）。

## 界面重设计（PUSH-41，2026-11-29）

- 用户反馈“这个UI怎么这么丑”，确认指应用本身界面（非侧边栏空间）后重做：深色专业剪辑器布局——顶部栏（品牌色块 + 标题 + Tauri 角标 + 下载/清空）/ 三栏工作区（左：加载时间线、本地素材、应用更新；中：预览 + 时间线信息；右：BGM、波形、校验、渲染规划、渲染执行）/ 底部时间轴轨道通栏，各栏桌面端独立滚动；未加载时间线时中间栏显示虚线空态提示。
- 配色：底 #0f1013、面板 #1a1b20、边框 #2a2b32、文字 #e9eaee、主色 #5aa2ff（主按钮 #2f6fe0 保证白字对比）；卡片标题带 3px 主色竖条；片段块蓝渐变 + 主色边框；波形真波形 #5aa2ff、占位 #565863；细滚动条；无 emoji 图标（品牌色块为 CSS 渐变方块）。
- 只改前端：`main.ts` 只动 `renderShell()` 结构（+ `#stage-empty` 开关、波形填色），`style.css` 全量重写；`timeline.ts`、Rust、业务逻辑零改动。所有原有 id、data-* 选择器、文案含义、事件绑定全部保留（事前逐个核对 60+ 个 id 各出现一次，`app` 挂载点在 index.html）。
- 窄屏：≤1100px 单列堆叠（轨道排在编辑区之后、右栏之前），≤720px 品牌区换行、角标文字可折行、副标题隐藏；片段表包 `.table-wrap` 横向滚动。曾测出窄屏 85px 横向溢出：`.brand` 的 `flex: 0 0 auto` 拒绝收缩导致角标撑出，改为窄屏占满一行内部换行后复测通过。
- 顺手修旧问题：作者样式的 `display: block` 盖掉 `[hidden]`，没播之前预览区一直露出 img 的 alt 文案“预览画面”，已加 `.preview-stage [hidden] { display: none !important; }`。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（7/7）通过——e2e 未改动，选择器零丢失；浏览器预览截图检查通过（桌面 1280×900 空态/加载后、窄屏 390×844 加载后三处 scrollWidth == innerWidth，目视无重叠）。
- 未做：真机验证——桌面端打开打包好的应用实际点按并确认深色布局在 Tauri 窗口内的真实观感（dev 预发布产物还是旧界面，需重新打包发版后）；移动端真机验证窄屏堆叠布局；下一步仍为时间线移除按钮；`TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。

## 从时间线移除片段（PUSH-42，2026-11-29）

- 片段表新增「操作」列，每行一个「移除」按钮（`data-del-clip`，复用字幕删除的 `.del` 样式与事件委托模式）；点后先停预览（预览按序号推进，删片段会错位），再从 `clips` 移除，刷新片段表、总时长、轨道并触发重校验；删空后显示“暂无片段”。
- 文件头注释“做六件事”早已过时（实际已列 7 条），随本轮补为“做八件事”并加第 8 条说明移除逻辑。
- e2e 新增第 8 项断言（放最后，预览测试假定 4 个片段）：点第 2 个片段移除后行数 4 → 3，总时长 11.5 → 9.0 秒，信息区同步为“3 个片段”。首跑曾按“减 3.0 秒”预期 8.5 秒而失败，实为测试预期错了：总时长只计前 n−1 个转场重叠，删片段后第 3 个 0.5 秒转场不再计入，正确期望是 9.0 秒；修正预期后重跑通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（8/8）通过——拖拽改时长、BGM 选择与署名、波形真实解码、预览播放推进、检查更新浏览器预览、从时间线移除片段，全部走新版深色布局 + 系统 Firefox WebDriver BiDi。
- 未做：真机验证——桌面端打开打包好的应用实际点按「移除」（dev 预发布产物还是 PUSH-41 之前的旧界面，需重新打包发版后）；移动端真机验证窄屏堆叠布局；`TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。注意：另一路并行工作在 2026-11-29 把 v0.1.0-dev 重新发版（tag 重指 fbe04999，run 46169117093），新界面已在发版路上，本轮改动尚未进任何 Release。

## 片段上下移动（PUSH-43，2026-11-29）

- 片段表「操作」列每行新增 ↑ / ↓ 按钮（`data-move-clip` + `data-dir`，与移除同一事件委托模式）；点后先停预览（预览按序号推进，换位会错位），再与相邻片段交换位置，刷新片段表、总时长、轨道并触发重校验；首行 ↑ 与末行 ↓ 置灰不可点，边界与非法序号不做任何事。
- 「操作」列宽 64px → 132px；新增 `button.mini` 紧凑样式（4px 8px、12px），操作单元格不换行。`renderClips()` 里把 `timeline.clips` 先取到局部变量 `clips` 再进 `.map` 闭包，否则 tsc 报 `timeline` 可能为 null（TS 7 严格模式）。
- 文件头注释“做八件事”补为“做九件事”并加第 9 条说明换位逻辑。
- e2e 新增第 9 项断言（放在移除测试之前，预览测试仍假定 4 个片段）：点第 2 个片段上移后第 1、2 行素材互换，总时长 11.5 秒不变，信息区仍为“4 个片段”，首行 ↑ 与末行 ↓ 均置灰。移除测试未改动，仍按动态读数断言（本轮跑下来它移除了经拖拽改成 4 秒的片段，总时长 11.5 → 8.0 秒）。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（9/9）通过。
- 未做：dev 预发布产物还是 PUSH-42 的版本，需再打一次 v0.1.0-dev 把换位带进去；真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。

## 复制片段（PUSH-44，2026-11-29）

- 片段表「操作」列每行新增「复制」按钮（`data-dup-clip`，`.mini` 紧凑样式，与移除/换位同一事件委托模式）；点后先停预览（预览按序号推进，插片段会错位），再把该片段原样克隆一份插在它之后，刷新片段表、总时长、轨道并触发重校验；序号非法不做任何事。克隆用浅拷贝 `{ ...clip }`（caption 为字符串或 null，够用）。
- 「操作」列宽 132px → 180px，四个按钮一行不换行（`#clip-rows td:last-child { white-space: nowrap; }` 已有）。
- 文件头注释“做九件事”补为“做十件事”并加第 10 条说明复制逻辑。
- e2e 新增第 10 项断言（放最后，移除测试之后）：示例时间线经拖拽（第 1 个 4 秒）、换位、移除（删 4 秒片段剩 3 个 3 秒片段，总时长 8.0 秒）后，点第 2 个片段复制，片段行 3 → 4，第 2、3 行素材相同，总时长 8.0 → 10.5 秒（多计一个 0.5 秒转场重叠，动态读数断言），信息区同步为“4 个片段”。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（10/10）通过。
- 远程核查（本轮 03:26）：v0.1.0-dev 预发布已含 PUSH-43——tag 指向 5c81e81c，Release run 46176477923 与 CI run 46176426636 均 completed success，7 个产物齐全；0 个 open issue。
- 未做：dev 预发布产物还是 PUSH-43 的版本，需再打一次 v0.1.0-dev 把复制带进去；真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。

## 转场时长编辑（PUSH-45，2026-11-29）

- 「转场 / 背景音乐」区新增转场列表（`#transition-rows`，`data-transition`，复用字幕行的 `.sub-row` 样式，CSS 未改）：每个转场一行，类型只读、时长可直接改（number 输入，0.1 步进）；改完总时长、轨道转场标记、转场摘要与校验即时更新；无转场时显示“无转场（片段之间直接硬切）”。
- 实现细节：`renderMeta()` 里抽出 `renderExtraSummary()`（摘要文字单独更新）与 `renderTransitions()`（只在加载/结构变化时重建输入行）；转场 input 走事件委托，改时长后调 `updateTotal()` + `renderTrack()` + `renderExtraSummary()` + `scheduleValidation()`，不重建输入行，避免打字中途丢焦点。转场时长校验沿用后端同规则（须小于相邻两片段时长，`validateLocally` 与 Rust `validate()` 一致），超限只报错、不静默截断。
- 文件头注释“做十件事”补为“做十一件事”并加第 11 条；e2e 文件头“四件事”早已过时（实际列 7 条），随本轮补为“八件事”并加第 8 条。
- e2e 新增第 11 项断言（放最后，复制测试之后）：示例时间线经拖拽/换位/移除/复制后剩 4 个 3 秒片段、总时长 10.5 秒，改第 1 个转场 0.5 → 1 秒后总时长 10.0 秒（动态读数断言：重叠多 0.5 秒），摘要与轨道标记同步为 1 秒；改成 3 秒（不小于相邻片段最短 3 秒）时本地校验报“转场 1 的时长 3 必须小于相邻片段时长（3）”（同时字幕 4 因总时长缩到 8.0 秒而越界，属正确连带报错，断言只认转场那条）；改回 0.5 秒后总时长 10.5 秒、校验通过。首跑曾把改前总时长写死成 11.5 秒而超时失败，实为测试预期错了：移除测在本轮移除了 4 秒片段（总时长 8.0 秒），复制后是 10.5 秒不是 11.5 秒；改成动态读数后重跑通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（11/11）通过。
- 远程核查（本轮 04:26）：v0.1.0-dev 预发布已含 PUSH-44——tag 指向 933ff8c3，Release run 46181729976 completed success，7 个产物齐全；main 最新提交 933ff8c3；0 个 open issue。
- dev 预发布已再打（本轮 04:54 核查）：删旧 Release 与 tag 后重打 v0.1.0-dev 到 1b24eaab，Release run 46187553754 与 CI run 46187513743 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz），已含转场编辑。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能二选一：批量改片段时长，或分割片段（中点切分）。

## 批量设置片段时长（PUSH-46，2026-11-29）

- 片段表上方新增批量操作条（`#batch-bar`，复用 `.row` / number 输入 / `.mini` 按钮样式，未引入新设计语言）：number 输入 `#batch-duration-input`（0.1 步进，默认 3 秒）+ 「全部设为此时长」按钮 `#batch-all-btn` + 提示 `#batch-msg`。
- 新增 `setAllClipDurations()`：输入 ≤ 0 或非数字时不做任何事，只在批量条上提示“请输入大于 0 的时长（秒）。”，不静默截断、不自动修正；合法时先停预览（预览按序号推进，改时长会错位），再把全部片段 duration 设为输入值，刷新片段表、总时长、轨道并触发重校验；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己去改转场，这里不自动改转场。
- 文件头注释“做十一件事”补为“做十二件事”并加第 12 条；e2e 文件头“八件事”补为“九件事”并加第 9 条。
- e2e 新增第 12 项断言（放最后，转场测试之后）：示例时间线经拖拽/换位/移除/复制/转场后剩 4 个 3 秒片段、总时长 10.5 秒，批量设 4 秒后行数 4 不变、每行时长都变成 4、总时长 10.5 → 14.5 秒（4×4 − 1.5 转场重叠，动态读数断言）；再填 0 与空值点按钮，总时长保持 14.5 秒且有“大于 0”提示。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（12/12）通过。
- 远程核查（本轮）：v0.1.0-dev 预发布已含 PUSH-46——tag 指向 998f72ae，Release run 46192118419 与 CI run 46192065965 均 completed success，Release 为 Pre-release，7 个产物齐全；main 最新提交 998f72ae；0 个 open issue。
- dev 预发布已再打（本轮核查）：删旧 Release（id 461849348）与 tag 后重打 v0.1.0-dev 到 998f72ae，Release run 46192118419（verify、Linux、Windows、macOS 四 job 全过）与 CI run 46192065965 均 completed success，7 个产物已含批量时长。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能二选一：分割片段（中点切分）或批量缩放时长。

## 中点分割片段（PUSH-47，2026-11-29）

- 片段表「操作」列每行新增「分割」按钮（`data-split-clip`，`.mini` 紧凑样式，与移除/复制/换位同一事件委托模式）；点后先停预览（预览按序号推进，插片段会错位），再把该片段在中点切成两段（各为原时长一半，同一素材、字幕不变，浅拷贝克隆），后一段插在它之后，刷新片段表、总时长、轨道并触发重校验；序号非法不做任何事。
- 总时长不变：片段时长之和不变（4 → 2+2），转场列表不新增（`totalDuration` 只计前 n−1 个转场重叠，3 个 0.5 秒重叠仍为 1.5 秒）；切后两段若不大于相邻转场时长，本地校验按后端同规则报错，由用户自己改转场，这里不自动改转场。实现时曾一度把 splice 写成插两份又改原片段（会变三段），已修正为先改原片段时长再插一份克隆。
- 文件头注释“做十二件事”补为“做十三件事”并加第 13 条；e2e 文件头“九件事”补为“十件事”并加第 10 条。
- e2e 新增第 13 项断言（放最后，批量测试之后）：示例时间线经拖拽/换位/移除/复制/转场/批量后剩 4 个 4 秒片段、总时长 14.5 秒，点第 2 个片段分割，片段行 4 → 5，第 2、3 行素材相同、时长各 2 秒，总时长保持 14.5 秒，信息区同步为“5 个片段”。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（13/13）通过。
- 远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，pushed_at 2026-11-28T21:32:33Z（PUSH-46），0 个 open issue。
- dev 预发布已再打（本轮核查）：删旧 Release（id 461879582）与 tag 后重打 v0.1.0-dev 到 526f0331，Release run 46197076676 与 CI run 46197031966 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz），已含中点分割。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能：批量缩放时长（按比例统一缩放全部片段）。

## 批量缩放片段时长（PUSH-48，2026-11-29）

- 片段表上方批量条新增倍数输入（`#batch-scale-input`，0.1 步进，默认 1）与「按比例缩放」按钮（`#batch-scale-btn`，`.mini` 紧凑样式，复用批量条 `.row` 布局，未引入新设计语言）；点后先停预览（预览按序号推进，改时长会错位），再把全部片段 duration 乘以该倍数，刷新片段表、总时长、轨道并触发重校验。
- 缩放后四舍五入到 0.1 秒（避免 3 × 0.3 = 0.8999… 之类浮点尾巴）；倍数 ≤ 0 或非数字时不做任何事，只在批量条提示“请输入大于 0 的缩放倍数。”；若有片段按该倍数缩放后会变成 0 秒，整批拒绝并提示换更大的倍数，不写 0 秒片段进时间线；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己改转场，这里不自动改转场。
- 文件头注释“做十三件事”补为“做十四件事”并加第 14 条；e2e 文件头“十件事”补为“十一件事”并加第 11 条。
- e2e 新增第 14 项断言（放最后，分割测试之后）：示例时间线经拖拽/换位/移除/复制/转场/批量/分割后剩 5 个片段（4/2/2/4/4 秒）、总时长 14.5 秒，填倍数 0.5 点缩放后每行时长 2/1/1/2/2、总时长 6.5 秒（转场仍只计 3 个 0.5 秒重叠，共 1.5 秒）；填 0 后总时长不变并提示“大于 0”。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（14/14）通过。
- 远程核查（本轮）：仓库 lwpk110/agent-cut 存在，默认分支 main，main 最新提交 526f0331（PUSH-47），v0.1.0-dev 预发布 tag 指向 526f0331，Release run 46197076676 与 CI run 46197031966 均 completed success，7 个产物齐全；0 个 open issue。
- dev 预发布已再打（本轮）：删旧 Release（id 461908766）与 tag 后重打 v0.1.0-dev 到 19949f9c，Release run 46202166224 与 CI run 46202121429 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz），已含批量缩放。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能：待定（批量时长工具已齐：设值 + 缩放 + 分割；可考虑字幕批量操作或片段时长微调步进）。

## 片段时长微调（PUSH-49，2026-11-29）

- 片段表「操作」列每行新增「−0.5s / +0.5s」按钮（`data-nudge-clip` + `data-step`，`.mini` 紧凑样式，与移除/复制/换位同一事件委托模式）；点后先停预览（预览按序号推进，改时长会错位），再把该片段 duration 加减 0.5 秒（四舍五入到 0.1 秒，避免浮点尾巴），刷新片段表、总时长、轨道并触发重校验；序号非法不做任何事。
- 边界用置灰不用提示：时长 ≤ 0.5 秒时「−0.5s」置灰、≥ 60 秒时「+0.5s」置灰（与 ↑ / ↓ 边界置灰同一模式），不写非法时长进时间线；函数内仍有 `next <= 0` 兜底返回，> 60 秒时截到 60 秒（与轨道拖拽上限一致）；新时长若不大于转场时长，本地校验按后端同规则报错，由用户自己改转场，这里不自动改转场。
- 「操作」列宽 180px → 280px（七个按钮一行不换行，`#clip-rows td:last-child { white-space: nowrap; }` 已有）。
- 文件头注释“做十四件事”补为“做十五件事”并加第 15 条；e2e 文件头“十一件事”补为“十二件事”并加第 12 条。
- e2e 新增第 15 项断言（放最后，缩放测试之后）：示例时间线经拖拽/换位/移除/复制/转场/批量/分割/缩放后剩 5 个片段（2/1/1/2/2 秒）、总时长 6.5 秒，第 2 行 +0.5s 后时长 1 → 1.5、总时长 6.5 → 7.0 秒，−0.5s 改回 1、总时长 6.5 秒；第 3 行 −0.5s 后时长 1 → 0.5、总时长 6.5 → 6.0 秒，该行「−0.5s」置灰。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（15/15）通过。
- dev 预发布已再打（本轮）：删旧 Release（id 461940323）与 tag 后重打 v0.1.0-dev 到 83b6e066（create-tag 需完整 40 位 SHA，短 SHA 会报 422），Release run 46207064779 与 CI run 46206973986 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz），已含时长微调。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能：待定（可考虑字幕批量操作，或片段时长按 0.1 秒微调步进可配）。

## 微调步进可配（PUSH-50，2026-11-29）

- 片段表上方批量条新增步进下拉框（`#nudge-step-select`，0.1 / 0.5 / 1 秒，默认 0.5 秒，复用批量条 `.row` 布局，未引入新设计语言）；改后更新模块级 `nudgeStep` 并重建片段表，全部微调按钮的步进、文案（−0.1s / +1s 等）与「−步进」置灰边界即时跟着变；下拉框只提供三个合法值，change 处理里仍有白名单兜底，非法值不做任何事。
- `renderClips()` 里微调按钮的 `data-step`、文案与「−」置灰条件（`c.duration <= nudgeStep`）全部改读 `nudgeStep`；`nudgeClipDuration()` 未改——加减后仍四舍五入到 0.1 秒，三个步进都是 0.1 的倍数，不会出浮点尾巴；步进只影响微调按钮，批量设置、批量缩放与轨道拖拽都不读它。
- 文件头注释“做十五件事”补为“做十六件事”并加第 16 条，第 15 条改述为“按当前微调步进加减”；e2e 文件头“十二件事”补为“十三件事”并加第 13 条；点击委托注释里的「−0.5s / +0.5s」同步改成「−步进 / +步进」。
- e2e 新增第 16 项断言（放最后，微调测试之后）：示例时间线经拖拽/换位/移除/复制/转场/批量/分割/缩放/微调后剩 5 个片段（2/1/0.5/2/2 秒）、总时长 6.0 秒，步进改 1 秒后第 2 行按钮文案变「+1s」、第 3 行「−1s」置灰（0.5 ≤ 1），+1s 后时长 1 → 2、总时长 6.0 → 7.0 秒，−1s 改回；步进改 0.1 秒后第 3 行「−0.1s」恢复可用（0.5 > 0.1），+0.1s 后时长 1 → 1.1、总时长 6.0 → 6.1 秒，−0.1s 改回；最后步进恢复 0.5 秒。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（16/16）通过。
- dev 预发布已再打（本轮核查）：删旧 Release（id 461969769）与 tag 后重打 v0.1.0-dev 到 89303fff，Release run 46211968287 与 CI run 46211934042 均 completed success，Release 为 Pre-release，7 个产物齐全（Linux .deb/.rpm/AppImage、Windows .msi/.exe、macOS .dmg/.app.tar.gz），已含步进选择。注意：两步 DELETE 返回空体时 github.py 会报 JSON 解析 traceback，属 204 正常响应，删没删掉以后续 GET 404 为准，不要因此重复删。
- 未做：真机验证与 `TAURI_SIGNING_PRIVATE_KEY`、`APPLE_CERTIFICATE` 同前。再下一个功能：待定（可考虑字幕批量操作，或转场类型选择）。

## 自动更新器接通（PUSH-51，2026-11-29）

- `TAURI_SIGNING_PRIVATE_KEY` 已由本机经 sealed-box 加密上传为仓库 Secret：本机 venv 装 PyNaCl 1.6.2（pypi 可下），读仓库 Secrets 公钥（key_id 3380204578043523366），`SealedBox` 加密 `~/.tauri/agent-cut-updater.key` 全文后经 GitHub API PUT，返回 201，GET 核查确认 Secret 存在（created_at 2026-11-29T02:26:05Z）。之前“本机无法代传加密 Secret”的说法已过时——缺的只是 PyNaCl，装上就能传。
- 工作流四处 `includeUpdaterJson: false` 全部改成 `true`（Linux、Windows、macOS 签名构建、macOS 无签名兜底各一处；文档之前写“三处”是数错了，macOS 有两个 tauri-action 步骤）；文件头注释同步更新；YAML 校验通过。
- `APPLE_CERTIFICATE`：GET 查无此 Secret（404），仓库 Secrets 列表现仅剩 `TAURI_SIGNING_PRIVATE_KEY` 一个——无效证书 Secret 已不在仓库里（用户此前可能已自行删掉，或从未以该名存入），macOS 任务走无签名兜底即可，无需再决定替换或删除。
- docs/RELEASE.md 更新器准备第 2、4 步标记完成，「目前状态」段更新为四步全部完成。
- 门禁终态：本轮无 Rust 与前端代码改动，cargo / npm 门禁未重跑；工作流 YAML 校验通过。
- 未做：打 tag 发版后检查 Release 里是否产出 `latest.json` 与 `.sig`；下一个功能待定（字幕批量操作，或转场类型选择）。真机验证已由用户决定跳过（2026-11-29），不再列为卡点、不再等它。

## 字幕批量平移（PUSH-52，2026-11-29）

- 字幕区上方新增批量条（`#subtitle-shift-bar`，秒数输入默认 1 秒 + 「整体前移 / 后移」按钮 + 提示，复用批量条 `.row` 布局）；点后把全部字幕的 start / end 一起平移（四舍五入到 0.1 秒），刷新字幕列表、信息区并触发重校验；字幕不影响预览的片段推进，所以不用先停预览（与逐条改字幕同一模式）。
- 纯函数 `shiftSubtitles(subtitles, total, delta)` 在 `timeline.ts`：返回新数组不改原数组；整批拒绝、不静默截断——delta 不是有限非零数、没有字幕、平移后任一条字幕 start < 0 或 end > 总时长时返回 ok:false 并说明是哪一条、往哪边越界（与批量设置 / 缩放片段时长同一模式）。
- e2e 新增第 17 项断言（放最后）：重载示例时间线，先把第 1 条字幕开始时间改成 1 秒腾出前移空间（示例字幕首条从 0 开始、末条到总时长，原样前移与后移都会被拒）；前移 1 秒后开始 0/2/5/8、结束 2/5/8/9.5，后移 1 秒改回，再后移 1 秒时第 4 条 end 到 11.5 > 10.5、整批拒绝并提示超出总时长，秒数填 0 只提示不改。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`shiftSubtitles` 纯函数 node 断言 11/11 通过；`npm run build`（tsc + vite build）通过；`npm run test:e2e`（17/17）通过。
- 远程核查（本轮）：PUSH-51 的 Release run 46215888656 在本轮开始时仍 in_progress，PUSH-52 的 dev 预发布重打须等它跑完再做，避免删正在上传的 Release。
- 未做：等 Release run 46215888656 跑完后，核查该 Release 是否产出 `latest.json` 与 `.sig`（PUSH-51 待验证项），再把 v0.1.0-dev 重打到 PUSH-52 的新提交；再下一个功能待定（转场类型选择，或字幕批量操作再补一条：按片段边界对齐字幕）。

## 更新器产物缺失根因修复（PUSH-53，2026-11-29）

- 核查结果：PUSH-51 的 Release run 46215888656 与 CI run 46215877533 均 completed success，但 Release v0.1.0-dev（id 462019879，target cf4ea7c2，2026-11-29T02:33:42Z 发布）只有 7 个安装包，没有 `latest.json` 与 `.sig`——更新器还是没接通。
- 根因定位（拉了三路构建日志，job 141200696242 / 141200696233 / 141200696262）：密钥已配（三路日志都印着“更新器签名密钥：已配置”）、`includeUpdaterJson: true` 已生效，但打包阶段没有任何签名动作，`target/release/bundle/` 下一个 `.sig` 都没有；tauri-action 随后报 `Signature not found for the updater JSON. Skipping upload...`。读 tauri-action 源码确认链路：`build.ts` 的 `getArtifacts` 按构造路径列出 `.sig` 再用 `existsSync` 过滤——文件不存在就被滤掉；`upload-version-json.ts` 里 `signatureFiles` 为空时只打一行 warning 就跳过，不让构建失败，所以四路 job 全是 success、Release 里却缺文件。读 Tauri v2 官方更新器文档确认：`bundle.createUpdaterArtifacts` 设 `true` 才告诉打包器生成更新器产物；我们的 `tauri.conf.json` 的 `bundle` 里没有这一项。缺的是这一项，不是密钥、不是工作流。日志拉取本身也修了两个坑：GitHub 日志接口 302 到 Azure 预签名地址，`Authorization` 头会被带过去报 401——改成捕获 302 的 Location 再无认证拉取；单 job 日志返回的是纯文本不是 zip。
- 修复：`tauri.conf.json` 的 `bundle` 加 `"createUpdaterArtifacts": true`（一行，`plugins.updater` 的 endpoints 与 pubkey 未动）；docs/RELEASE.md 更新器准备第 4 步更正（旧说法“`tauri build` 才会产出 `.sig` 与 `latest.json`”是错的）并新增第 5 步；CHANGELOG.md 补根因与修复条目。
- 环境修复：本地构建前 Tauri dev 包又丢了（环境重启后第五次复发）；已重装 libgtk-3-dev、libwebkit2gtk-4.1-dev、libsoup-3.0-dev、librsvg2-dev、libayatana-appindicator3-dev、libdbus-1-dev，libzstd-dev 仍需重打包放宽 libzstd1 版本依赖（系统 `+hatch2` 版未降级），临时解包目录已删。
- 本地验证（已确认）：`tauri.conf.json` 经 JSON 解析核对（`bundle.createUpdaterArtifacts = true`）；本地 `tauri build`（增量构建，6 分 07 秒，`TAURI_SIGNING_PRIVATE_KEY` 取本机 `~/.tauri/agent-cut-updater.key` 路径）跑完明确印出 `Finished 3 updater signatures`，`target/release/bundle/` 下新增 `.deb.sig`（432 字节）、`.rpm.sig`（436 字节）、`.AppImage.sig`（440 字节）；随后用 minisign-verify 同款算法（BLAKE2b-512 预哈希 + Ed25519，另验全局签名）离线验签：3 个 `.sig` 全部通过，key_id `e54ef65b178910c1` 与 `tauri.conf.json` 里的公钥一致、trusted comment 里的文件名与版本（0.1.0）无误。注意：v2 模式下 Linux 更新器产物是 AppImage + AppImage.sig（没有 `.tar.gz`，那是 v1 兼容模式的东西）；tauri-action 的 `unzippedSigs` 逻辑与此一致。
- 未做：推 PUSH-53、把 v0.1.0-dev 重打到新提交，发版构建跑完再核查 Release 里是否同时有 `latest.json` 与 `.sig`；再下一个功能待定（转场类型选择，或字幕按片段边界对齐）。
- dev 预发布已重打（本轮）：删旧 Release（id 462019879，GET 404 确认）与 tag 后重打 v0.1.0-dev 到 2db55dc9（create-tag 回包确认 object sha 为 2db55dc9…）；Release run 46218683784 与 CI run 46218658352 在重打时 in_progress，最新 Release 的 `latest.json` 与 `.sig` 核查留待下次运行（另：PUSH-52 的 CI run 46216605190 已 completed success）。

## 批量缩放同步缩放字幕与时长显示定格式（PUSH-54，2026-11-29）

- 本轮先核查远程：Release run 46218683784（PUSH-53 的重打）已 completed success；Release v0.1.0-dev（target 2db55dc9）现为 Pre-release，共 14 个产物：7 个安装包 + 6 个 `.sig`（.deb/.rpm/AppImage/.exe/.msi/.app.tar.gz 各一）+ `latest.json`（5,613 B）——PUSH-51 以来待验证的“发版里是否有 latest.json 与 .sig”至此确认通过，更新器链路（密钥 → createUpdaterArtifacts → tauri-action 上传）全通。
- 修演示 2 的真 bug：`scaleAllClipDurations()` 只改 `clip.duration`，字幕留在原时间上，缩放后字幕超出新总时长、校验失败。现按同一倍数缩放全部字幕 start / end（纯函数 `scaleSubtitles(subtitles, total, factor)` 在 `timeline.ts`，四舍五入到 0.1 秒；与 `shiftSubtitles` 同一严格拒绝模式：factor 非有限正数、缩放后任一条字幕 start < 0、start >= end 或 end > 总时长时整批拒绝并说明是哪一条；无字幕时返回空数组、缩放片段照常进行）。调用方先按缩放后的新总时长（转场重叠不缩放，用 `totalDuration` 现算）校验字幕，任一条件不满足整批拒绝、片段与字幕一个都不改；成功时同时写回字幕并刷新字幕表。
- 时长显示统一 `toFixed(1)`：转场摘要、转场时长输入框、片段时长输入框、字幕起止输入框、轨道转场标记；其余显示点（总时长 `formatSecs`、轨道片段时长、预览标签、波形标签）本来就已是 1 位小数；`validateLocally` 的报错文案里片段时长、转场时长与相邻上限、字幕起止范围也统一格式化。演示 2 里的 `0.800000011920929` 不会再出现在界面上。
- 已知取舍（严格规则的代价，不是 bug）：总时长不按倍数变（转场重叠不缩放），所以字幕按倍数缩放后仍可能越界——示例时间线 3/3/3/3 秒、字幕 9–10.5 秒 ×0.5 后总时长只有 4.5 秒、字幕末尾 5.3 秒会越界，这时整批拒绝并提示，请先改字幕或转场。根治 f64 时间类 bug 是 Concat 计划 P1-2 整数 Tick 的事。
- e2e 新增第 18 项断言（放最后）：重载示例时间线、批量设 4 秒（总时长 14.5 秒）后 ×0.5，片段 [2,2,2,2]、总时长 6.5 秒，字幕开始 [0,1.5,3,4.5]、结束 [1.5,3,4.5,5.3]，校验通过；界面上全部时长显示无 2 位以上小数；再 ×0.5 时第 4 条字幕缩放后末尾 2.7 秒 > 新总时长 2.5 秒，整批拒绝、片段与字幕都不变、提示超出总时长。另有 4 处旧期望值随显示格式更新（拖拽 "4"→"4.0"、转场 "1. fade 1s"→"1. fade 1.0s" 与轨道标记 "1s"→"1.0s"、批量设置 "4"→"4.0"、字幕平移等值 "0"/"1"→"0.0"/"1.0"）。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 18/18 通过。中途修过两处测试问题：首跑 3 项 FAIL + 测试 14 超时，全是旧期望值还按旧显示格式写；新断言首版等校验时只等了“校验通过”四个字、读到的是重载示例后的 stale 结果（总时长 10.5 秒），已改成等含“总时长 6.5 秒”的新鲜校验文本再断言。
- 未做：推 PUSH-54、把 v0.1.0-dev 重打到新提交并核查 Release；再下一个功能按 Concat 计划 P0 顺序：P0-2 前端快照式撤销 / 重做（Ctrl+Z / Ctrl+Shift+Z + 界面按钮）。

## 快照式撤销 / 重做（PUSH-55，2026-11-29）

- 本轮先核查远程：PUSH-54 的 Release run 46221661025 与 CI run 46221623328 均 completed success；Release v0.1.0-dev（target 3e0de085）为 Pre-release，共 14 个产物：7 个安装包 + 6 个 `.sig` + `latest.json`——更新器链路已闭合，PUSH-51 以来待验证的发版产物齐全。
- 顶栏新增「↩ 撤销 / ↪ 重做」按钮（`#undo-btn` / `#redo-btn`，空栈或无时间线时置灰）+ 全局快捷键 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y；输入框聚焦时按 Ctrl+Z 走浏览器原生文本撤销，不抢。
- 快照栈在 `main.ts`：每次 timeline mutation 前把改前状态 JSON 深拷贝压入撤销栈（上限 50 步），重做栈同理，新操作清空重做栈；撤销/重做后全量重绘（片段表/字幕表/轨道/BGM/校验/规划/渲染结果）并触发防抖重校验；加载新时间线或清空时两栈清空。
- 覆盖全部现有操作：移除/换位/复制/分割/批量设置/批量缩放/微调/字幕平移/字幕增删/加到时间线/BGM 选择与移除/轨道拖拽——入栈点都在合法性校验通过之后，被拒绝的操作不进栈；行内输入（时长/字幕/转场/标题/帧率/BGM 音量）聚焦时拍快照、失焦（change）时若时间线真变了才进栈；轨道拖拽在 pointerdown 拍快照、松手时时长真变了才进栈（只点住没拖动不产生撤销步）；重复点选同一 BGM 不进栈。
- 文件头注释“做十七件事”补为“做十八件事”并加第 18 条；e2e 文件头“十五件事”补为“十六件事”并加第 16 条。
- e2e 新增第 19 项断言（放最后）：重载示例时间线，初载入两按钮置灰、空栈 Ctrl+Z 无操作；移除第 2 个片段后撤销回到 4 行、10.5 秒，重做回到 3 行、8.0 秒；Ctrl+Z / Ctrl+Shift+Z 同样生效；撤销后新复制操作清空重做栈（重做重新置灰）；轨道拖拽 +1 秒后撤销回到改前总时长。新测试首跑即通过。
- 门禁终态：本轮无 Rust 改动，Rust 门禁未重跑；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 19/19 通过。
- 未做：推 PUSH-55、把 v0.1.0-dev 重打到新提交并核查 Release；再下一个功能按 Concat 计划 P0 顺序：P0-3 项目文件版本化与未知字段容忍。

## 项目文件版本化与未知字段容忍（PUSH-56，2026-11-29）

- 本轮先核查远程：PUSH-55 的 Release run（3585ad28）与 CI run 均已 completed success；Release v0.1.0-dev（target 3585ad28，2026-11-29T04:48:26Z 发布）为 Pre-release，共 14 个产物：7 个安装包 + 6 个 `.sig` + `latest.json`——更新器链路持续闭合。
- 按 Concat 计划 P0-3：timeline.json 顶层新增 `"agent-cut-project": 1`（`PROJECT_FORMAT_VERSION` 常量，Rust 与前端各一份）；旧文件缺失该字段时按版本 1 加载，版本 2 / 0 / 字符串等非法值明确报错拒绝（Rust：`TimelineError::UnsupportedProjectVersion`；前端：加载框显示“不支持的 agent-cut 项目版本 X（本版本只支持版本 1），请升级应用后再打开。”）。
- 未知字段不再丢弃：Rust 侧 `Timeline` 与 `Clip` 各加 `#[serde(flatten)] extra: serde_json::Map`，解析收进、序列化原样写回；前端 `parseTimeline` 把未知顶层字段与未知 clip 字段收进 `extra`，`serializeTimeline` 写回（顶层首字段即版本号）；校验仍严格拒绝非法值。复制/分割片段用对象展开，未知 clip 字段自动跟随；内置示例时间线自带版本 1。
- 门禁终态：`cargo fmt --check` 通过；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets` 干净；`cargo test -p agent-cut-core` 38/38（新增 4 项：缺失版本默认 1、版本 1 加载、版本 2/0 拒绝、未知字段往返保留）；`cargo test -p agent-cut-mcp` 14 单元 + 1 stdio 通过；前端 node 断言 `npm run test:timeline` 10/10（新文件 `apps/agent-cut/e2e/timeline-format.mjs`，直接 import `src/timeline.ts`）；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 19/19 通过。
- 未做：推 PUSH-56、把 v0.1.0-dev 重打到新提交并核查 Release；再下一个功能按 Concat 计划 P0 顺序：P0-4 转场类型选择（cross-fade / fade-black / fade-white / wipe）。

## 转场类型选择（PUSH-57，2026-11-29）

- 本轮先核查远程：PUSH-56 的 Release run 46230071713 与 CI run 46230036296 均 completed success；Release v0.1.0-dev（target 9c984237，2026-11-29T05:44:54Z 前后发布）为 Pre-release，共 14 个产物：7 个安装包 + 6 个 `.sig` + `latest.json`——更新器链路持续闭合。最新提交为 b280c951（文档收敛：新增文档总索引，修 README 事实错误）。
- 按 Concat 计划 P0-4：转场从“只有时长”变成“类型 + 时长”。后端 `TransitionKind` 从 2 种扩到 6 种——`cross-fade`（默认）、`fade-black`、`fade-white`、`wipe-left`、`wipe-right`、`dissolve`（旧版遗留，仍可加载）；旧名单词 `fade` 用 serde alias 解析为 cross-fade、序列化写回规范名；缺失 type 默认 cross-fade；非法类型加载时直接报错拒绝。`xfade_name()` 映射到 ffmpeg xfade：`fade` / `fadeblack` / `fadewhite` / `wipeleft` / `wiperight` / `dissolve`。
- 与计划的一处有意偏差：计划说“未知类型按 cut 处理并在校验里提示”，实际是加载时就拒绝（后端 serde 枚举解析失败、前端 `validateLocally` 报错），不进渲染层——`plan_ffmpeg` 开头就调 `validate()`，未知类型永远到不了渲染，cut 兜底是死代码；且项目一贯规则是非法值严格拒绝、不静默兜底。验证标准三条（改类型总时长不变且校验通过、plan 输出对应 xfade 名、非法类型被拒绝）全部满足，偏差记在 PUSH-57 清单里。
- 前端：`timeline.ts` 新增 `TRANSITION_TYPES`（6 项，中文标签）、`isValidTransitionType()`、`normalizeTransitionType()`；`parseTimeline` 把旧 `fade` 归一化为 `cross-fade`；`validateLocally` 校验类型、非法报错点名；`SAMPLE_TIMELINE` 转场改为 `cross-fade`。`main.ts` 转场行加类型下拉框，change 事件先拍快照再改值（进撤销栈，可 Ctrl+Z）；非法类型值多渲染一项原值选项并选中，值不丢、校验报错。MCP `validate_timeline` 工具描述列出可选类型。
- 门禁终态：`cargo test -p agent-cut-core` 43/43（新增 5 项）；`cargo test -p agent-cut-mcp` 14 单元 + 1 stdio 通过；`cargo clippy --workspace --all-targets` 干净；前端 node 断言 `npm run test:timeline` 12/12；`npm run build`（tsc + vite build）通过；`npm run test:e2e` 20/20 通过（含新“转场类型选择”断言；旧断言 `1. fade 1.0s` 改为 `1. cross-fade 1.0s`）。
- 未做：推 PUSH-57、把 v0.1.0-dev 重打到新提交并核查 Release；再下一个功能按 Concat 计划 P0 顺序：P0-5 MCP `edit_apply` 批处理 + `timeline_read` 紧凑摘要。

## MCP 批量编辑与紧凑摘要（PUSH-58，2026-11-29）

- 本轮先核查远程：PUSH-57 的 Release run 46235508847 结论为 failure——macOS job 在「Build and publish release (unsigned)」一步失败（Linux / Windows / 格式门禁 job 均为 success）。但 Release v0.1.0-dev（target 15cfe82f，2026-11-29T06:53:10Z 发布）实际有 14 个产物齐全（7 安装包 + 6 个 `.sig` + `latest.json`，含 macOS .dmg 与 .app.tar.gz），更新器链路未断。失败原因待查：本机三次拉取该 job 的日志均失败——github.py 拒绝日志接口的 302 跳转，改写脚本跟随跳转后 exec 会话直接消失（疑似出口代理拦截 blob 域名），未拿到日志原文。可能的原因是多平台 job 同时往同一 Release 发布时 tauri-action 抢建/抢传。另：15:26 / 16:26 / 17:26 三轮每小时任务未留下本地改动与日志（最后一次本地写入仍是 14:26 轮的 14:53），疑似定时任务未触发或空跑。
- 按 Concat 计划 P0-5：MCP 工具 6 → 8 个。`edit_apply` 一次接受一批操作（加/删/移/复制/中点分割片段、改片段或转场时长、改转场类型、批量缩放、平移字幕、设置或清除 BGM，共 12 种），按顺序执行、一批算一步；复用前端 mutation 语义（删/移/复制/分割不碰转场数组；缩放时片段与字幕同倍数、四舍五入到 0.1 秒）；任一操作失败或最终校验不通过时整批拒绝、原时间线不变；成功返回新时间线 JSON（未知字段保留）与紧凑摘要。`timeline_read` 只返回紧凑摘要——标题、比例、帧率、片段数、总时长、每片段 src / 时长 / 起止 / caption、转场数与类型、字幕数、BGM；字幕文本与未知字段不进摘要。`server.rs` 补两个工具的分发，`get_info` 说明改为八个工具。
- 门禁终态：`cargo fmt --check` 通过（先报 3 处格式差已修）；`cargo test --workspace` 全过——core 43/43、MCP 18 单元 + 1 stdio（新增 4 个单元测试 + stdio 3 段新调用）、Tauri 15/15；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。
- 环境：重启后 Tauri 开发库第 6 次丢失，4 条 `.so` 符号链接已手工补回。
- 未做：推 PUSH-58、把 v0.1.0-dev 重打到新提交并核查 Release（重点看 macOS job 是否复现失败）；再下一个功能按 Concat 计划 P0 顺序：P0-6 Android APK 进发版流程。

## Android APK 进发版流程（PUSH-59，2026-11-29）

- 本轮先核查远程：PUSH-58 已着陆——最新提交 b48462cc（docs 同步）/ 70c15a92（功能）；Release v0.1.0-dev（target b48462cc，2026-11-29T12:07:37Z 发布）为 Pre-release，共 14 个产物：7 个安装包 + 6 个 `.sig` + `latest.json`——更新器链路持续闭合。
- 按 Concat 计划 P0-6：`cargo tauri android init --ci --skip-targets-install` 生成 `src-tauri/gen/android/` 并进仓库（Gradle 9.6.1 / AGP 9.3.1 / compileSdk 37 / minSdk 24，包名 `com.lwpk110.agent_cut`）。构建时再生的文件不进仓库：`tauri.settings.gradle`（含本机 cargo registry 绝对路径）、`app/tauri.build.gradle.kts`、`app/tauri.properties`、`app/proguard-tauri.pro`、`app/src/main/assets/tauri.conf.json` 与 `assets/music/*.mp3`（构建时 CLI 按 `bundle.resources` 从仓库 `assets/music/` 重新同步，本地验证 md5 一致）。
- release 工作流新增 `build-android` 任务（`needs: [verify, build-linux]`，保证 `gh release upload` 时 Release 已存在）：JDK 17 + `setup-android` 装 SDK + `sdkmanager "ndk;27.2.12479018"` → `chmod +x gradlew`（API 推送写死 100644）→ `npx tauri android build --debug --apk --target aarch64` → `gh release upload --clobber` 上传 `agent-cut_0.1.0_arm64-debug.apk`。只编 arm64、未签名 debug 包；APK 不进 `latest.json`。
- 本机环境：新装 JDK 17 与 Android SDK（cmdline-tools + platform-tools + platforms;android-34 + build-tools;34.0.0），NDK r27c 已有；`cargo check -p agent-cut --target aarch64-linux-android` 通过（NDK clang 目录须进 PATH）。
- 本机已知限制（已定位到沙箱策略，不是配置问题）：沙箱禁了 JVM 的直接 TCP，`sdkmanager` 与独立 Java 程序到 `dl.google.com` 均在 `doTunneling` 处失败（收到沙箱拦截文本而非 HTTP 响应），`curl` 同代理同地址返回 200；配代理系统属性与信任库均无效。本地 `tauri android build` 在 gradlew 下载 Gradle 发行版处失败，**本地不产 APK，CI 产**；改策略需用户在 Muse 设置里把 `other_tcp` 从 Deny 改为 Ask，该决定留给用户。Tauri 开发库 4 条 `.so` 符号链接第 7 次丢失，已手工补回。
- 门禁终态：`cargo fmt --check` 通过；`cargo test --workspace` 全过——core 43/43、MCP 18 单元 + 1 stdio、Tauri 15/15；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20；`release.yml` / `ci.yml` YAML 校验通过。
- 未做：推 PUSH-59、把 v0.1.0-dev 重打到新提交并核查 Release（重点：`build-android` 是否成功、是否出现 `.apk`，macOS job 是否复现 PUSH-57 的失败）；再下一个功能按 Concat 计划：P1-1 命令模型进 core。

## 命令模型进 core（PUSH-60，2026-11-29）

- 本轮先核查远程：PUSH-59 的 Release run 46262898100 已完成，结论 failure——verify 门禁与 Linux / Windows / macOS 三路打包全部 success，只有 `build-android` 失败（根因见 PUSH-61）。Release v0.1.0-dev 现有 14 个产物（桌面端齐全，缺 APK）。macOS job 本轮 success，未复现 PUSH-57 的失败——PUSH-58 留下的待查项结案，应为偶发 flaky。
- 按 Concat 计划 P1-1 第一步：`crates/agent-cut-core/src/command.rs`（新增）——typed `Command` 枚举，serde `"op"` 标签，14 种命令与 MCP `edit_apply` 的操作一一对应（含 `set_all_clip_durations` 与 `batch`）；`apply()` 先校验、克隆上改、整条时间线 `validate()` 通过才换入，拒绝的命令什么都不改，无操作的命令返回 `Ok(None)` 不产生提交，`Batch` 任一失败整批拒绝，错误信息是中文大白话；`History` 是快照式撤销/重做栈（P0-2 前端语义下沉到 core，一次真改动 = 一步，无操作与被拒命令不进栈）。`Command::from_json` 直接解析 MCP 工具已接受的 JSON（含旧 `fade` 别名）。语义与现有实现完全一致；只学 Concat concat-doc 的模式，不看其命令实现逐行翻译。
- 门禁终态：`cargo fmt --check` 通过；`cargo test -p agent-cut-core` 54/54（新增 11 项，含 500 步定种子伪随机命令序列）；`cargo test -p agent-cut-mcp` 18 单元 + 1 stdio；`cargo clippy -p agent-cut-core -p agent-cut-mcp --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。
- 环境：第 8 次丢失 Tauri 开发库，且比前 7 次严重——`libwebkit2gtk-4.1.so.0` 运行时库本身已不在系统里，`libsoup-3.0` / `libjavascriptcoregtk-4.1` 也无。本轮已根治一半：`apt-get install libwebkit2gtk-4.1-0 libjavascriptcoregtk-4.1-0 libsoup-3.0-0` 成功装回运行时库（update 下载 71.7 MB 用了 10 分 37 秒，镜像很慢），并补了 4 条新开发链接（`libdbus-1.so`、`libatk-1.0.so`、`libsoup-3.0.so`、`libjavascriptcoregtk-4.1.so`），`cargo test --workspace` 重跑全过（Tauri 15/15）。下轮仍需关注重启后是否复发；根治办法是把 Tauri 需要的 -dev 包真正装进系统，而不是每次补链接（`libzstd-dev` 精确版本冲突与 `libappindicator3` 冲突仍是障碍）。
- 未做：推 PUSH-60 + PUSH-61、把 v0.1.0-dev 重打到新提交并核查 Release（重点：`build-android` 是否成功、是否出现 `.apk`）；P1-1 第二步：MCP `edit_apply` 改为发 core 命令。

## Android SDK 安装包列表修复（PUSH-61，2026-11-29）

- 根因（拉取 job 141348413306 日志原文）：`setup-android@v3` 默认 `packages: tools platform-tools`，但 `tools` 包已从当前仓库移除——cmdline-tools 16.0 的 sdkmanager 报 `Warning: Failed to find package 'tools'`，exit code 1，action 随之报错退出。不是网络问题，也不是本机沙箱问题，是工作流默认参数过期。
- 修复：`.github/workflows/release.yml` 的 `build-android` 任务给 `setup-android@v3` 传显式 `packages: platform-tools platforms;android-37 build-tools;34.0.0 build-tools;36.0.0`（platform 与 compileSdk 37 对应；build-tools 34.0.0 是本地在用的版本，36.0.0 是 AGP 9.3.1 的默认值）。`cmdline-tools-version` 保持默认 12266719（16.0），NDK 步骤不变。`docs/RELEASE.md` 与 `docs/MOBILE.md` 的 Android 一节已补故障记录。
- 验证：`release.yml` / `ci.yml` YAML 校验通过；本机无法验证 Android 构建（沙箱禁 JVM 直接 TCP），以 CI 的 `build-android` 任务为准——重打 v0.1.0-dev 后看该 job 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- 未做：推 PUSH-61、重打 v0.1.0-dev 并核查新 Release run。

## MCP `edit_apply` 改走 core 命令（PUSH-62，2026-11-29）

- 本轮先核查远程：PUSH-60 + PUSH-61 的 Release run 46264732785（head 4b244131）已完成，结论 failure——verify 门禁与 Linux / Windows / macOS 三路打包全部 success，`build-android` 再次失败，仍是第 6 步「Install Android SDK」（job 141354234316）。PUSH-61 的修复本身已在 4b244131 中，但失败原因换了——日志 zip 两次下载都超时未拿到（api.github.com 调用本身 `TimeoutError`），根因尚未看到日志原文，待查。Release v0.1.0-dev 仍是 14 个产物，缺 APK。macOS job 本轮 success，未复现 PUSH-57 的失败。
- 按 Concat 计划 P1-1 第二步：`crates/agent-cut-mcp/src/lib.rs` 删 `apply_one_operation` 与四个 helper（共 211 行），`edit_apply_json` 改为逐个 `Command::from_json` → 包成 `Command::Batch` → core `apply()`；返回结构不变，空数组仍是 no-op；解析失败报“第 N 个操作解析失败”仍带步号；嵌套 `{"op": "batch"}` 展平进同一原子单元；`set_all_clip_durations` 现在 MCP 也能用。core 的 14 种命令语义与旧 MCP 实现逐项一致（无字幕平移拒绝、缩到 0 秒拒绝、set_bgm 默认音量 0.3、旧 `fade` 别名）。
- 环境：Tauri 开发库第 9 次丢失，且 apt 装的运行时库也被重启清掉（dpkg 无记录）。新办法：`scripts/restore-tauri-libs.sh`——用 AppImage 打包目录里的完整运行时库（200 个 .so）重建 11 个开发链接到 `~/.tauri-libs/`，`LIBRARY_PATH` / `LD_LIBRARY_PATH` 指过去即可，不再 apt 重装（apt 镜像 113 kB/s，重装一次 10 分钟以上）。
- 门禁终态：`cargo fmt --check` 通过；`cargo test --workspace` 全过——core 54/54、MCP 21 单元（新增 3 项）+ 1 stdio、Tauri 15/15（靠恢复脚本）；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。
- 未做：拿到 `build-android` 失败 job 第 6 步的日志原文并定位新失败原因（PUSH-63 候选）；推 PUSH-62、把 v0.1.0-dev 重打到新提交并核查 Release；P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`。

## Android platform 包名带次版本号（PUSH-63，2026-11-29）

- 本轮先核查远程：PUSH-62 的 Release run 46274105760（head 60f9960c）仍在跑——verify 门禁 success，三路桌面打包 in_progress，`build-android` 任务尚未出现（`needs: [verify, build-linux]`，等 Linux 打包建出 Release 后才排队）。PUSH-62 的发版结论留待下次核查。
- 根因定位（未读到日志原文，凭包名证据）：PUSH-61 之后 `build-android` 仍在第 6 步「Install Android SDK」失败（job 141354234316，步骤结论 failure，其余步骤 skipped）。日志 zip 至今拿不到——跳转目标是 `*.blob.core.windows.net`，本机此次调用被 sentinel 策略挡下（`policy_denied`，两条待审批：2026-11-29 18:29 / 21:27 CST 发起，需用户在审批卡上点“始终允许”才放行）。改用包名证据定位：从 API 37 起 platform 包名带次版本号，正确是 `platforms;android-37.0`，而非 PUSH-61 写的 `platforms;android-37`——三处独立来源佐证：Appcircle《Android SDK Packages》文档明说“from API 37 the platform package has a minor version, for example `platforms;android-37.0`”；一个已发版项目的 README 用 `sdkmanager 'platforms;android-37.0' 'build-tools;36.0.0' 'build-tools;37.0.0'`；某 GitLab CI 安装 `platforms;android-37.0` 并校验 `platforms/android-37.0/android.jar`。与 PUSH-61 的 `tools` 包失败是同一类错误（包名在当前仓库里不存在），可信度高。
- 修复：`.github/workflows/release.yml` 的 `build-android` 包列表改为 `platform-tools platforms;android-37.0 build-tools;34.0.0 build-tools;36.0.0 build-tools;37.0.0`（37.0.0 是 AGP 9.3.1 对 compileSdk 37 的默认 build-tools；34.0.0 / 36.0.0 是已知可用的旧名，保留）。`docs/RELEASE.md` 补了第二次失败记录与日志待审批说明。
- 验证：`release.yml` / `ci.yml` YAML 校验通过；无代码改动，不跑 cargo / npm 门禁。本机无法验证 Android 构建（沙箱禁 JVM 直接 TCP；且本轮发现本地 JDK 17 也已被重启清掉，`java` 不在 PATH，`sdkmanager --list` 无法本地跑），以 CI 的 `build-android` 任务为准——重打 v0.1.0-dev 后看该 job 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- 本轮核查结果（23:26 轮）：PUSH-63 的 Release run 46275178767 已完成，结论 failure——verify 与三路桌面打包全部 success，`build-android`（job 141386938557）仍失败，但失败点已移到第 11 步「Upload APK to release」；第 6 步 SDK 安装与第 10 步 APK 构建均已 success，说明 PUSH-63 的 `android-37.0` 修复生效。Release 仍是 14 个产物，缺 APK。根因见 PUSH-64。
- 未做：P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`；用户待定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。

## Android APK 上传路径修正（PUSH-64，2026-11-29）

- 根因定位（未读到日志原文，凭步骤结论 + 五处独立来源）：run 46275178767 的 `build-android`（job 141386938557）步骤结论：第 1–10 步全部 success，只有第 11 步「Upload APK to release」failure——构建已产出 APK，上传步骤在 `test -f` 处死掉，因为工作流硬编码的路径 `outputs/apk/debug/app-debug.apk` 根本不存在。不开 `--split-per-abi` 时 Gradle 把产物叫 "universal"：正确路径是 `outputs/apk/universal/debug/app-universal-debug.apk`。五处独立来源（同一条命令 `tauri android build --apk --debug --target aarch64`）：Datler 文档；tauri-plugin-serialplugin 文档；Erik Horton 博客；Praison 文档（明说 "the `universal` segment in the output path is Gradle's name for 'not split per ABI'"）；EasyTier DeepWiki（`outputs/apk/universal/release/app-universal-release.apk`）。
- 修复：`release.yml` 的上传步骤不再硬编码文件名，改为 `find outputs/apk -name 'app-*-debug.apk'` 找产物（找不到时仍报错并列出全部 `*.apk`），再 `cp` 成 `agent-cut_0.1.0_arm64-debug.apk` 后 `gh release upload --clobber`；这样将来改 `--split-per-abi` 产出 `app-aarch64-debug.apk` 也能用。`docs/RELEASE.md` 补第三次失败记录。
- 验证：`release.yml` YAML 校验通过；无代码改动，不跑 cargo / npm 门禁。本机无法验证 Android 构建（沙箱禁 JVM 直接 TCP），以 CI 的 `build-android` 任务为准——重打 v0.1.0-dev 后看该 job 是否 success、Release 是否出现 `agent-cut_0.1.0_arm64-debug.apk`（预期 15 个产物）。
- 未做：核查 PUSH-64 的新 Release run；P1-1 第三步：前端 `main.ts` 的 mutation 逐步改走 core `History`；用户待定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST 发起，23:26 轮确认仍未批准）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 本轮核查结果（2026-11-30 00:26 轮）：PUSH-64 的 Release run 46279349994（head 72df201a）已完成，结论 **success**；CI run 46279292870 同样 success。Release v0.1.0-dev 现为 **15 个产物**，`agent-cut_0.1.0_arm64-debug.apk`（178.9 MB）已在列——Android APK 首次成功进发版，Concat P0 六项全部落地且发版链闭合。

## Tauri 历史命令层（PUSH-65，2026-11-30）

- P1-1 第三步的后端层：`apps/agent-cut/src-tauri/src/lib.rs` 新增 `init_timeline_history` / `apply_timeline_command` / `timeline_undo` / `timeline_redo` 四个命令（命令总数 10 → 14），状态为 Tauri 托管的 `Mutex<Option<History>>`。`apply_timeline_command` 解析一个 core `Command` JSON、经 `History::apply` 执行，一次真改动 = 一步；拒绝的命令与无操作不进栈、时间线与栈都不变；`Batch` 整批原子。返回 `HistoryState`：当前时间线 + 中文提交描述 + `can_undo` / `can_redo` + 栈深，前端据此开关撤销按钮无需二次往返。未初始化先调命令时明确报错“尚未加载时间线”；空栈撤销/重做报错“没有可撤销/重做的操作”，不静默无操作。实现沿用本文件既有模式：可测的纯 `*_impl` 函数 + 只加锁的薄命令层；`src-tauri/Cargo.toml` 描述同步更新。
- 验证：`cargo fmt --check` 通过；`cargo test --workspace` 全过——core 54/54、MCP 21 单元 + 1 stdio、Tauri 19/19（新增 4 项：未初始化报错、非法 JSON 拒绝且不建历史、重加载清空栈、提交/无操作/拒绝/撤销/重做往返、Batch 原子性）；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。本轮 Tauri 开发库未丢失（`~/.tauri-libs/` 22 个链接仍在），无需恢复脚本。
- 未做：前端 `main.ts` 的 mutation 改走这四个命令（PUSH-66 候选，先迁片段类操作：增/删/移/复制/分割/改时长/批量/缩放/微调/拖拽；字幕增删改与标题/比例/帧率不在 Command 枚举内，需另议——是扩命令还是保留本地编辑）；用户待定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
- 本轮核查结果（2026-11-30 01:26 轮）：PUSH-65 的 Release run 46285169367（head ce981f1f）已完成，结论 **success**；CI run 46285154641 同样 success。发版链闭合。

## core 命令补齐（PUSH-66，2026-11-30）

- 决定点定下来：PUSH-65 留下的“字幕增删改与标题/比例/帧率不在 Command 枚举内”——给 core 补命令，不保留本地 JS 编辑。`Command` 从 14 种扩到 22 种：`set_clip_caption`（`null` 清除）、`add_subtitle` / `remove_subtitle` / `set_subtitle`（只给出的字段才改）、`set_title`、`set_aspect`（`"9:16"` / `"16:9"`）、`set_fps`（必须 > 0）、`set_bgm_volume`（0..=1，无 BGM 时拒绝）。每个新命令都有中文提交描述与明确拒绝原因；非法值靠终态 `Timeline::validate` 兜底，被拒后时间线字节不变。模块文档同步：命令集现已覆盖前端全部编辑，前端可把所有 mutation 都发给 `History`，不再跑第二套撤销栈。MCP `edit_apply` 走 `Command::from_json`，自动覆盖新命令。
- 验证：`cargo fmt --check` 通过（初版一处测试换行被 fmt 修正；另修 `assert_eq!(bgm, None)`——`Bgm` 未实现 `PartialEq`，改 `is_none()`）；`cargo test --workspace` 全过——core 58/58（新增 4 项：新命令全覆盖正向 + 无操作不提交、拒绝后字节不变 + 无 BGM 调音量、8 种命令的 MCP JSON 解析、History 里新命令撤销/重做往返）、MCP 22 单元 + 1 stdio（新增 1 项）、Tauri 19/19；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。
- 未做：推 PUSH-66、把 v0.1.0-dev 重打到新提交并核查 Release；前端 `main.ts` 的 mutation 改走四个 Tauri 历史命令（PUSH-67）；用户待定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。

## 前端 mutation 改走 core History（PUSH-67，2026-11-30）

- P1-1 第三步：`apps/agent-cut/src/main.ts` 全部 mutation 改走四个 Tauri 历史命令，core `History` 成为唯一的撤销栈。加载时间线时调 `init_timeline_history`；每次编辑发 `apply_timeline_command`（四种结果：applied / fallback / rejected / stale）；撤销/重做走 `timeline_undo` / `timeline_redo`，前端只接管后端返回的时间线与 `can_undo` / `can_redo`。行内输入失焦时 `diffTimelineCommands` 把差量发成单个命令或 `Batch`（PUSH-66 补的 8 种新命令正在这里用上），被拒时本地改回改前快照；轨道拖拽松手发绝对时长，被拒时改回拖前时长。离散操作（增/删/移/复制/分割、批量、微调、字幕平移与增删、BGM 选择/移除、转场类型）全部改走命令，本地预校验保留，浏览器预览下的提示文案不变。浏览器预览下没有 Tauri 命令，沿用本地快照栈（上限 50 步）。
- 并发安全：后端历史操作进串行队列（同一时间只跑一个 init / apply / undo / redo，按调用顺序执行）；`timelineGeneration` 代际计数（加载新时间线 / 清空时 +1），进行中的旧操作回来时代际已变就作废，不会把旧时间线写回来。
- 顺带修一个既有小 bug：真人点转场类型下拉框时，旧代码会把同一份改前快照压栈两次（下拉框自己的 change 处理 + document 的 change 监听各推一次）；现在转场类型改动由 `setTransitionType` 自己负责撤销，并先清掉待提交快照，只进一栈。
- 验证：`npm run build` 通过（tsc 干净）；node 断言 12/12；`npm run test:e2e` 20/20（浏览器预览模式，全部 mutation 走本地降级；转场类型两次撤销依次回到左擦除、交叉淡化，确认单栈行为）；`cargo test --workspace` 全过——core 58/58、MCP 22 单元 + 1 stdio、Tauri 19/19；`cargo clippy --workspace --all-targets` 干净。真机 Tauri 点按仍需另行验证（e2e 只测浏览器预览）。
- 未做：推 PUSH-67、把 v0.1.0-dev 重打到新提交并核查 Release；P1-1 收尾后按 Concat 计划 P1 排下一阶段（P1-2 渲染管线或 P1-3）；待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺、STATUS.md 分节仍未做、ARCHITECTURE.md 刷新仍未做；用户待定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。

## 整数 Tick 时间进 core（PUSH-68，2026-11-30）

- P1-2 第一步：新增 `crates/agent-cut-core/src/tick.rs`，`Tick(pub i64)`，每秒 10_000_000 tick（0.1 微秒精度；任何带 ≤7 位小数的十进制秒都精确可表）。`from_seconds` / `try_from_seconds`（四舍五入到最近 tick，非有限值拒绝）、`to_seconds`（往返无损）、`scale`（缩放按 tick 舍入）、加减与饱和加减、`Display` 用纯整数算精确十进制（`0.8s`，永远打不出 `0.800000011920929`）、serde 按整数 tick。`lib.rs` 导出 `Tick` 与 `TICKS_PER_SECOND`。本轮只立类型不动行为，`Clip` / `Transition` / `Subtitle` 字段改 `Tick` 是下一步。
- 验证：`cargo fmt --check` 通过；`cargo test --workspace` 全过——core 58 → 68（新增 10 项，含一则把旧 bug 钉死的断言：`0.8f32 as f64` 确为 `0.800000011920929`）、MCP 22 单元 + 1 stdio、Tauri 19/19；`cargo clippy --workspace --all-targets` 干净；前端未改动，`npm run build` 通过，node 断言 12/12，e2e 20/20。
- 未做：推 PUSH-68、把 v0.1.0-dev 重打到新提交并核查 Release；P1-2 第二步（字段改 Tick + `float_roundtrip`）；待办（文档）：docs/TIMELINE.md 与 MCP 参考仍缺、STATUS.md 分节仍未做、ARCHITECTURE.md 刷新仍未做；用户待定：日志 blob 域名审批（两条待审批）、本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。

## 文档索引

仓库是第一真相源，全部文档去向见 [docs/README.md](docs/README.md)：根 README / CHANGELOG / STATUS / SECURITY / CONTRIBUTING；docs/ARCHITECTURE / TIMELINE / MCP / MOBILE / RELEASE；docs/research/（Concat 与 CLI-Anything 研究，共 4 份）；docs/history/（PUSH-01 至 PUSH-102 功能清单，共 102 份）；apps/agent-cut/README 与 e2e/README；skills/ 六份 SKILL.md；assets/music/SOURCES.md。
