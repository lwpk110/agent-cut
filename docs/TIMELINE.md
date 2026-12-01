# 时间线模型参考

**权威实现：** `crates/agent-cut-core/src/timeline.rs`（`Timeline::validate`、
`Timeline::track_windows`、`Timeline::total_duration`）、
`crates/agent-cut-core/src/command.rs`（`place_clip` 与全部编辑命令）、
`crates/agent-cut-core/src/render.rs`（`plan_ffmpeg`）。
本文档只描述模型，不复制实现；实现改了，文档要跟着改。

## 文件格式（timeline.json）

顶层字段（旧文件缺字段时按默认值读，不报错）：

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `agent-cut-project` | 整数 | `1` | 项目格式版本（`PROJECT_FORMAT_VERSION`）。不是 `1` 时拒绝加载。 |
| `title` | 字符串 | — | 标题，必填。 |
| `aspect` | `"9:16"` / `"16:9"` | `"9:16"` | 画幅；输出尺寸 1080×1920 / 1920×1080。 |
| `fps` | 整数 | `30` | 帧率；为 `0` 时校验拒绝。 |
| `tracks` | 数组 | `[主轨]` | 轨道，见下。 |
| `clips` | 数组 | — | 片段，至少一个。 |
| `transitions` | 数组 | `[]` | 转场，见下。 |
| `bgm` | 对象 / null | null | `{src, volume}`，volume 在 0..1。 |
| `subtitles` | 数组 | `[]` | `{start, end, text}`，起止必须在总时长内。 |
| 其他顶层字段 | 任意 | — | 未知字段原样保留，保存时写回（`extra`，PUSH-56）。 |

时间在文件里写十进制秒；内部是整数 `Tick`（1 tick = 0.1 微秒，
`TICKS_PER_SECOND = 10_000_000`），加减乘按 tick 取整，不攒浮点误差。
旧文件（无 `start`、无 `track`、无 `agent-cut-project`）按默认值读入，
与新文件语义相同。

## 轨道（Track）

- `id`：非空、轨道内唯一。主轨默认 `v1`（`DEFAULT_TRACK_ID`）。
- `kind`：`"video"` / `"audio"` / `"title"`，其他值解析时拒绝。
  - video：画面叠加，主轨是底图，后面的视频轨盖在上面。
  - audio：混音。
  - title：文字叠加（标题卡）。
- `name`：显示名；`visible` / `muted`：默认 true / false。

**主轨** = 第一个 video 轨道，否则为第一个轨道（`main_track_id`）。
新建轨道时 id 按 kind 自动编号：`v` / `a` / `t` + 最小未用序号
（`next_track_id`），name 默认 `V2` / `A1` 这类。

## 片段（Clip）

- `src`：源文件路径。标题轨上的纯文字卡可以为空 `src`（须有非空
  `caption`，PUSH-80）；其他片段空 `src` 校验拒绝。
- `duration`：时长，必须 > 0。
- `track`：所在轨道 id，缺省为 `v1`；必须指向已存在的轨道。
- `start`：可选，显式落点时间（秒）。缺省 = 顺序摆放，见
  `track_windows`。`duplicate_clip` / `split_clip` 产生的新片段
  不继承显式 `start`（PUSH-82）。
- `caption`：可选文案。标题轨上是标题卡文字（96pt 居中大标题，
  与字幕走同一条 ASS 路径，PUSH-80）。
- `id`：稳定片段 id（PUSH-100 加字段，PUSH-101 起参与行为）。
  旧文件缺失时加载按位置派生 `clip-{n}`（已有 `clip-{n}` 时跳过），
  保存时恒写出；已有 id 原样保留；重复 id 加载时重命名去重——后
  出现者改取新的 `clip-{n}`（n 为已用后缀最大值 + 1），永不拒绝
  以前能加载的文件，`validate` 不拒绝重复 id（PUSH-101）。例外
  （PUSH-110）：转场用 `left` / `right` 指了一个重复 id 时加载
  直接拒绝（无法确定连的是哪一片，见下“转场”一节），请先把文件
  里的重复 id 改掉再打开；只给 `index` 的旧转场不受影响，按
  index 派生最终 id。派生与重命名发生在反序列化时（PUSH-111）：
  `Timeline` 的 `Deserialize` 是手写的（私有影子 struct 解析字
  段），任何 serde 解析入口都会先拒绝歧义转场、再派生缺失 id 并
  重命名重复 id、最后把旧 `index` 解析为 id 对——直接用 serde 反
  序列化也不会拿到空串 id；校验仍只在加载入口跑，不在反序列化
  里跑。新建
  片段（加 / 复制 / 分割出的后一半）取 `clip-{n}`（n 为已用后缀
  最大值 + 1，不复用在用 id）；复制的副本与分割出的后一半都取
  新 id，前一半保留原 id。转场自 PUSH-101 起按 id 对认（见下
  “转场”一节）。

## 片段窗口：`track_windows` 是唯一定义

`Timeline::track_windows(track_id)` 返回该轨道上每个片段的
`(全局序号, start, end)`，按时间线顺序。规则：

- 有显式 `start` 的片段播在 `start`；没有的播在前一片结束处。
- 相邻两片之间有转场时（全局相邻、同一轨道），后一片的顺序位置是
  前一片结束 − 转场重叠，重叠 = 转场时长 clamp 到 1 秒。
- `end` 是内容结束（`start + duration`），**不减**转场重叠；需要
  显示窗口的调用方自己减（如 `render.rs` 的 `title_windows`）。

`validate`、渲染的各轨循环、前端的 `trackWindows` 都读同一套规则，
不要在别处另算一套。

## 总时长：`total_duration`

输出时长 = 最后一个**主轨**窗口的结束。顺序主轨时等于
`片段时长和 − 主轨转场重叠和`；主轨有空隙时空隙计入总时长
（PUSH-84）。叠加轨、音频轨、标题轨的片段不拉长总时长。

## 校验规则（`validate`，按检查顺序）

1. `fps != 0`；`tracks` 非空；轨道 id 非空且唯一；`gap_color`
   有值时必须是 `#RRGGBB`（PUSH-90）；`title_card_color` 有值时
   也必须是 `#RRGGBB`（PUSH-92）；`subtitle_bg_color` 有值时
   也必须是 `#RRGGBB`（PUSH-93）；`subtitle_bg_opacity` 有值时
   必须是 0–100 的整数（PUSH-94）。
2. `clips` 非空；每片 `src` 非空（标题轨纯文字卡除外）、
   `duration > 0`、`track` 存在。
3. 转场（PUSH-101：按片段 id 对认）：每条转场带 `left` / `right`
   （两片的稳定 id）；`duration > 0`；同一对片段只能有一条转场；
   两片 id 必须都存在；转场时长必须短于它连接的两个片段（休眠
   的转场也校验时长，坏时长不能藏到恢复相邻时才暴露）。转场用
   `left` / `right` 指了一个在文件里出现多次的片段 id 时，加载
   在重命名之前就拒绝（PUSH-110，歧义：无法确定连的是哪一片），
   错误点名该 id；只给 `index` 的旧转场不受影响，按 index 派生
   最终 id。删 / 移 /
   复制 / 分割片段时转场按 id 对跟随（见下“转场”一节），不是留在
   原边界序号上。旧文件条目带 `index` 时加载按 index 派生 id 对
   （没有 `index` 的稠密旧文件按数组位置派生），越界 index 加载
   时拒绝；保存时一律写出 `left` / `right`、不再写 `index`。
4. 显式 `start`（PUSH-82 起，PUSH-84 起主轨也适用）：
   - 不能为负；
   - 同轨道上不能与前一片重叠，**贴合算放得下**（`start == 前一片 end` 通过）；
   - 有转场连入时，`start` 必须等于顺序位置（前一片结束 − 转场重叠），
     否则渲染的 xfade 链会错位。
5. `bgm.volume` 在 0..1；`bgm.src` 非空。
6. 每条字幕：`0 <= start < end <= 总时长`。越界直接报错，不静默钳制。

校验失败时调用方修数据，核心不替调用方改时间。

## 空隙怎么渲染

主轨片段带显式 `start`、前面留出空隙时，空隙渲染为一段空白：
缺省（`gap_color` 未设，含全部旧文件）是黑色 `nullsrc`：
`nullsrc=size=WxH:duration=空隙:rate=fps,format=yuv420p,setsar=1`；
设了 `gap_color`（`#RRGGBB`，PUSH-90）时是同尺寸、同帧率、同
像素格式的纯色段：`color=c=0xRRGGBB:size=WxH:duration=空隙:rate=fps,format=yuv420p,setsar=1`。
`gap_color` 非 `#RRGGBB` 时校验拒绝，不会进渲染。
主轨链路按“段序列”组织：每段是一个主轨片段或一段空白，相邻两段
有转场时 xfade、其余 concat。叠加轨 / 音频轨 / 标题轨的空隙不产生
空白段，只影响该轨片段的启用窗口（overlay enable、音频 adelay、
标题窗口）。

## 落点：`place_clip`（PUSH-83、PUSH-86）

`{"op": "place_clip", "index", "track", "start"}`，把片段放到某轨道某
时间点：

1. 拒绝：`start` 为负、轨道不存在、片段带转场连接（先移除转场再落点）。
2. 候选轨：首选轨在前，其次同种（同 kind）其他轨按时间线顺序；
   每条候选轨都在模拟副本上试放（设 `start` 后按 `track_windows`
   查重叠，贴合算放得下）。
3. 都放不下：按 `add_track` 的编号规则新建一条同种轨道，落上去
   （空轨一定放得下）。
4. 落点一律带显式 `start`（落在主轨也不例外，主轨是普通候选轨，
   PUSH-86）；同一落点再发一次无提交。

**待用户定（PUSH-86 记下，未改）：** 拖到被占的叠加轨时，若主轨有
空位，自动换轨现在可能把片段落到主轨、变成底图；另一种做法是自动
换轨跳过主轨、只在明确拖到主轨行时才落主轨。

## 转场（Transition）

- `left` / `right`：转场连接的两片的稳定 id（PUSH-101 起，转场
  按 id 对认，不再按边界序号）。旧文件条目带 `index` 时加载按
  index 派生 id 对（没有 `index` 的稠密旧文件按数组位置派生，
  稀疏 / 稠密旧文件都能读）；越界 `index` 加载时拒绝；保存时
  一律写出 `left` / `right`、不再写 `index`；`index` 字段只在旧
  文件解析时作迁移用，不参与任何行为。版本号仍是 1。
- `type`：`cross-fade`、`fade-black`、`fade-white`、`wipe-left`、
  `wipe-right`、`dissolve`；旧写法 `fade` 仍解析为 `cross-fade`。
  其他字符串解析时拒绝，不静默退回硬切。
- `duration`：必须短于它连接的两个片段；渲染规划时 clamp 到 1 秒。
  休眠的转场也校验时长。
- 生效与休眠：转场只在它连接的两片全局相邻且同轨时生效（渲染
  为 xfade、总时长扣重叠）；两片暂时不相邻或跨轨时转场休眠——
  保留在数组里、渲染为硬切、恢复同轨相邻即恢复生效（不丢）。
  跨轨但全局相邻的对仍有边界（界面上能看到、可编辑与删除）；
  不相邻的对没有边界，但自 PUSH-102 起界面上在边界行之后另起
  “休眠转场（片段 a → b）”行，同样带类型下拉框 + 时长输入 +
  「删除」按钮，可改类型 / 时长、可删除——走按片段 id 对寻址的
  三个新命令（见下）。
- 校验：同一对重复、未知片段 id、时长不短于两片段时都拒绝；跨轨
  连接不再拒绝（休眠）。转场用 `left` / `right` 指重复片段 id
  时加载直接拒绝（PUSH-110，歧义），只给 `index` 的旧转场按
  index 派生最终 id、不受影响（PUSH-111：歧义拒绝、id 派生与重
  命名、index 解析这三步归一化发生在反序列化时，任何 serde 解析
  入口都一样）。
- 跟随片段走（PUSH-101，id 对语义）：删 / 移 / 复制 / 分割片段时
  转场按 id 对自动跟随，不用重算边界——删除丢弃涉及被删片段的
  转场、其余原样不动；移动 / 换轨 / 复制时转场一个都不丢，只是
  暂时不相邻的休眠、恢复相邻即恢复；分割时左边界归前一半、右
  边界改认后一半（移到新 id），两半之间不产生新转场。`delete_track`
  拒绝非空轨道、不碰片段，转场不受影响。`place_clip` 不变：带转
  场连接的片段仍先拒绝、请先移除转场再落点。实现在 core
  `Timeline::transition_between` / `transition_boundary`（按 id
  对现算边界）与前端 `timeline.ts` 的同规则镜像函数（只服务
  Tauri 不可用的本地降级；后端可用时以后端返回的状态为准）。
  最终 `validate` 仍是兜底。
- 兼容承诺（PUSH-101）：新版读全部旧文件（`index` / 稠密无
  `index` 都迁移为 id 对）；PUSH-101 之前版本读新文件时会忽略
  `left` / `right`、按数组位置理解转场，边界不在数组对角线上的
  转场会被放错位置——不要用旧版本打开 PUSH-101 保存过的文件。
  同一条规则也适用于 PUSH-96 的承诺（旧版本读 PUSH-96 保存的
  文件同样会放错位置）。PUSH-110 起：转场 `left` / `right` 指
  重复片段 id 的文件加载时拒绝（歧义），请先改掉文件里的重复 id
  再打开；只有重复 id、无转场指它时仍按 PUSH-101 重命名加载。
- 添加 / 删除转场（PUSH-98 建、PUSH-99 改）：`add_transition{index, duration,
  type?}` 在边界上新建一条转场——边界须连接同轨相邻两片段、
  该边界尚无转场、时长须短于两片段（时长规则仍由最终 `validate`
  兜底），`type` 缺省为 `cross-fade`；`remove_transition{index}`
  删掉边界上的转场，该边界没有转场时拒绝。两者都是 core `Command`
  （`AddTransition` / `RemoveTransition`），走 `History`、可撤销，
  MCP `edit_apply` 经 `Command::from_json` 自动覆盖，Tauri
  `apply_timeline_command` 是通用命令入口、无需新增命令。前端
  转场区每条边界一行：已有转场的边界是类型下拉框 + 时长输入 +
  「删除」按钮，尚无转场的边界是类型下拉框 + 时长输入 +「＋ 添加
  转场」按钮（PUSH-99：新建时可自选时长与类型，选项与已有转场行
  同一组；默认值仍是 0.5 秒交叉淡化，较短一片不足 1 秒时时长默认
  取它的一半；非法时长由后端 `validate` / 本地镜像拒绝，原因显示
  在加载卡状态行、不改时间线）；浏览器预览下走 `timeline.ts` 的
  `addTransition` / `removeTransition` 同规则镜像（本地降级时先
  在快照副本上探一次，探通了再压栈、真改，失败的操作不进撤销栈）。
  三处时长输入框自 PUSH-103 起有即时范围校验（见下）。
- 按 id 对改 / 删转场（PUSH-102）：`set_transition_duration_by_ids
  {left, right, duration}`、`set_transition_type_by_ids{left, right,
  type}`、`remove_transition_by_ids{left, right}`——只认片段 id 对、
  不认边界，专供没有边界的休眠对（有边界的对仍走按边界的四个命令，
  两套命令的时长 / 类型规则完全相同：未知 id 对拒绝、时长须短于
  两片、由最终 `validate` 兜底）。三者都是 core `Command`
  （`SetTransitionDurationByIds` / `SetTransitionTypeByIds` /
  `RemoveTransitionByIds`），走 `History`、可撤销，MCP `edit_apply`
  经 `Command::from_json` 自动覆盖；前端转场区在边界行之后为每条
  休眠转场另起一行（标“休眠转场（片段 a → b）”，a / b 按当前全局
  序号现算），带类型下拉框 + 时长输入（0.001 步进）+「删除」按钮，
  三处控件都用 left / right id 寻址；浏览器预览下改类型 / 删除走
  `timeline.ts` 的 `setTransitionTypeByIds` /
  `removeTransitionByIds` 同规则镜像（先在快照副本上探一次），
  改时长走行内输入 + 差量提交（有 core 时发 by-ids 命令）。
- 转场时长即时校验（PUSH-103）：三处时长输入框（已有转场边界行、
  新建行、休眠行）输入时立即校验——时长须 > 0 且短于相邻两片中
  较短一片（休眠行按它连接的两片算），非法时输入框红框 +
  `aria-invalid` + 同行 `.field-hint` 写中文原因，原因里带上限的
  具体秒数（PUSH-104：`…小于相邻片段时长（上限 2 秒）`，小数去尾
  零），用户不用自己去看相邻片段时长；不重建输入行、
  不丢打字焦点；新建行非法时「＋ 添加转场」按钮同步禁用；已有
  转场行 / 休眠行非法值失焦时不提交、恢复改前值并提示（与后端
  拒绝的回滚模式一致）。校验逻辑是 `timeline.ts` 的纯函数
  `validateTransitionDuration`（与后端 `validate` 的时长规则同源，
  `addTransition` / `setTransitionDurationByIds` 也共用它）；真正
  提交仍走后端 `validate` / 本地镜像，后端规则不动。
- 片段时长与字幕起止即时校验（PUSH-105）：与转场时长同一模式
  ——片段表时长输入框（时长须 > 0；后端没有上限，60 秒只是前端
  微调 / 拖拽的上限）与字幕行起止输入框（开始 ≥ 0、开始 < 结束、
  结束 ≤ 总时长，原因带具体秒数）输入时立即校验，非法时红框 +
  `aria-invalid` + 行内 `.field-hint` 写中文原因（字幕行起止两框
  同时标红）；非法值失焦时不提交、恢复改前值并提示。校验逻辑是
  `timeline.ts` 的纯函数 `validateClipDuration` /
  `validateSubtitleRange`（与后端 `validate` 的片段时长 / 字幕规
  则同源）；真正提交仍走后端 `validate` / 本地镜像，后端规则不动。
- 批量输入框即时校验（PUSH-106）：与转场时长同一模式——批量条
  的三个输入框输入时立即校验，非法时红框 + `aria-invalid`、对应
  提交按钮禁用，原因写进批量条的提示位（批量改时长与按比例缩放
  共用 `#batch-msg`，时长的原因优先；字幕平移用
  `#subtitle-shift-msg`）。批量改时长只要求 > 0；按比例缩放要求
  倍数 > 0、缩放后（毫秒取整）无 0 秒片段、字幕按同一倍数缩放后
  不超出新总时长（新总时长按转场重叠不缩放算），原因带具体秒数
  （如“第 1 个片段缩放后会变成 0 秒（当前 3 秒 × 0.0001 倍）”、
  “第 4 条字幕缩放后会超出总时长 4.5 秒”）；字幕平移按前后两个
  方向分别判（秒数 > 0、平移后全部字幕仍在 [0, 总时长] 内），只
  一个方向不行时只禁用该方向的按钮，两个方向都不行时输入框红
  框、提示位写前移的原因。校验逻辑是 `timeline.ts` 的纯函数
  `validateBatchDuration` / `validateBatchScale` /
  `validateSubtitleShift`（与 `setAllClipDurations` /
  `scaleAllClipDurations` / `shiftAllSubtitles` 的提交规则同源，
  字幕越界的原因复用 `scaleSubtitles` / `shiftSubtitles`）；点按
  钮时的整批拒绝与原因提示保留不动，后端规则不动。刷新点除输入
  外还有时间线变化时（PUSH-107）：加载 / 换时间线、批量提交成功、
  撤销 / 重做都走 `renderMeta` 末尾的 `refreshBatchValidationHints`
  一起重算；行内改片段时长 / 转场时长 / 字幕起止直接改时间线，
  由各事件委托里另调同一函数。示例时间线默认平移 1 秒前后都越界
  （第 1 条从 0 开始、第 4 条到总时长），所以加载后刷新会同时禁
  用两个平移按钮、提示位写前移的原因；想点按时拿提交拒绝提示须
  先把时间线改到该方向合法（或改平移值），见 e2e 第 14 项。
- 同一标题轨上相邻两张标题卡先链后 xfade（PUSH-81）；纯文字标题卡
  打断卡片链。

## 其他渲染要点

- 标题轨：`src` 为全幅卡片（全幅叠加在画面上，不是画中画），
  `caption` 为居中大标题；空 `src` + `caption` 的纯文字卡也支持
  （PUSH-80）。设了 `title_card_color`（`#RRGGBB`，PUSH-92）时纯文
  字卡带一张同色全幅底色卡（ffmpeg `color` 源，与空白段同机制，
  仍是单张卡、不参与卡片链 xfade）；缺省无卡片，字幕直接烧在画面
  上。纯文字卡仍打断卡片链。
- 音频轨：同轨转场连接的片段先链后整链一次 adelay；链长 = 时长和 −
  转场重叠；超出总时长截断、起点在总时长之后跳过、静音轨整轨跳过
  （PUSH-79）。0 个音频源 → `-an`，1 个直接 `-map`，≥ 2 个 amix；
  BGM 链加 48kHz 立体声归一化。
- 字幕：ASS 烧录；字幕起止越界由校验拒绝，不钳制。设了
  `subtitle_bg_color`（`#RRGGBB`，PUSH-93）时字幕文字带一张同色
  底框（ASS `Default` 样式 `BackColour` = 该颜色转
  `&H00BBGGRR`、`BorderStyle=4` 逐行底框、`Outline=12`、
  `Shadow=0`；`Title` 样式不动）；底框每边有 12px 内边距
  （PUSH-112：libass 把 `BorderStyle=4` 的底框按 `Outline`
  值向四边各扩 `Outline` 像素，64pt 字号下 12px 约为字号的
  19%，实测单行“字幕测试”底框 177×64 → 201×88；`OutlineColour`
  为全透明 `&HFF000000`，字形描边不可见、白色文字渲染与
  `Outline=0` 时逐像素一致；多行字幕每行各一个框，相邻两行
  的框上下各扩 12px 后连成一块连续底框，无缝隙）；缺省无底框，字幕直接烧在画面
  上。用 `BorderStyle=4` 而不用 `3`：本机 libass 0.17.1 对 `3`
  完全不画底框（2026-12-01 实测），`4` 正常。设了
  `subtitle_bg_opacity`（0–100，PUSH-94）时底框不透明度进
  `BackColour` 的 alpha 字节（`&HAABBGGRR`，100 = `00` 完全不
  透明、50 ≈ `80`、0 = `FF` 完全透明、框不可见，取整为
  `round((100 - opacity) * 255 / 100)`）；缺省为完全不透明，
  与 PUSH-93 行为一致；未设底色时该字段无视觉效果。

## 兼容承诺

- 旧 timeline.json 文件（无 `start` / `track` / `agent-cut-project`
  字段）按默认值读入，语义不变；未知字段原样保留并写回。
- 片段旧文件（无 `id`）加载时每片按位置派生 `clip-{n}`，保存时
  恒写出（PUSH-100）；PUSH-100 之前的版本读新文件时会把 `id`
  收进 `extra` 再写回，id 不丢、行为不变——可以混用，只是旧版本
  不会给无 id 的片段派生 id。
- 转场旧文件（条目无 `index` 的稠密数组）按数组位置读入，语义
  不变（PUSH-96）；保存时一律写出带 `index` 的稀疏形式。注意：
  PUSH-96 之前的版本读新文件时会忽略 `index`、按数组位置理解
  转场，边界不在数组对角线上的转场会被放错位置——不要用旧版
  本打开 PUSH-96 保存过的文件。
- `track_windows` / `total_duration` / `validate` 三处是模型定义，
  前端 `timeline.ts` 的 `trackWindows` / `totalDuration` /
  `validateLocally` 与后端同规则改动（PUSH-82、PUSH-84、PUSH-85、
  PUSH-86），改一边要同步另一边。
