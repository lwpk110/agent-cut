# PUSH-87 — 时间线模型与 MCP 参考文档（文档收尾第一部分）

- 时间：2026-11-30 21:26 轮
- 提交：文档提交 2fedaee3（内容提交；另有一次重复推送 c12b60c8，
  同内容同消息，见“已知问题”）+ 清单同步提交 7a1ccf79
- 发版：v0.1.0-dev 重打到 7a1ccf79（tag 已验证）；Release run
  46429922325 completed SUCCESS（21:51 CST 核查，5 jobs 全过，
  含 Android APK；发版 15 个产物，含 arm64-debug APK +
  latest.json，Pre-release）；CI run 46429803938（7a1ccf79）与
  46429702320（2fedaee3）、46429649061（c12b60c8）均 completed
  SUCCESS。发版链已闭合。132 个提交（分页重数 100+32）。
- 目标：文档收尾第一部分——补齐缺失的两份参考文档
  `docs/TIMELINE.md` 与 `docs/MCP.md`，索引与变更日志同步。
  STATUS.md 分节与 ARCHITECTURE.md 刷新仍留待下一轮。

## 写了什么

- `docs/TIMELINE.md`（新）：
  - 文件格式表：`agent-cut-project`（版本 1）、title、aspect、
    fps（默认 30）、tracks / clips / transitions / bgm /
    subtitles、未知字段原样保留写回。
  - 时间：文件内十进制秒，内部整数 `Tick`（1 tick = 0.1 微秒，
    `TICKS_PER_SECOND = 10_000_000`）；旧文件缺字段按默认值读入。
  - 轨道：id 非空唯一、kind video / audio / title；主轨 = 第一个
    video 轨道（默认 `v1`）；新建轨道 id 按 v / a / t + 最小未用序号。
  - 片段：`src` / `duration > 0` / `track`（缺省 `v1`）/
    `start`（可选显式落点）/ `caption`；标题轨纯文字卡可空 `src`。
  - `track_windows` 是唯一窗口定义：显式 start 播在 start、无则
    顺序摆放；转场重叠 = 转场时长 clamp 到 1 秒；end 是内容结束，
    不减重叠。`validate`、渲染各轨循环、前端 `trackWindows` 同规则。
  - `total_duration` = 最后一个主轨窗口的结束；叠加轨不拉长总时长。
  - 校验规则六条（按检查顺序）：fps、轨道、片段、转场、显式 start
    （非负、同轨不重叠、贴合通过、转场连入须等于顺序位置）、BGM、
    字幕在总时长内。
  - 空隙渲染：主轨空隙为黑色 `nullsrc` 空白段（同尺寸、同帧率、
    yuv420p）；主轨链路按段序列组织，相邻两段有转场时 xfade。
  - `place_clip` 算法四步：拒绝条件、候选轨试放顺序、都放不下则
    新建一轨、落点一律带显式 start；待用户定的主轨自动换轨问题
    如实记下。
  - 转场类型六种 + `fade` 等同 `cross-fade`；转场须短于所连两片；
    标题轨 / 音频轨渲染要点；兼容承诺。
- `docs/MCP.md`（新）：
  - 八个工具表：`validate_timeline`、`plan_render`、`render`
    （`confirm=true` 门，先展示 plan 再执行）、`search_media`、
    `add_media_root`、`add_media_file`、`edit_apply`、`timeline_read`，
    各工具的关键参数与安全要点。
  - `edit_apply` 原子批处理语义：副本先校验、任一失败整批不做、
    嵌套 batch 展平、空数组无操作；返回字段
    `ok` / `applied` / `timeline_json` / `total_duration_secs` /
    `summary`。
  - 操作表 27 个（含 `batch`），与 core `Command` 枚举一一对应。
  - `timeline_summary` 字段；**已知限制如实记下**：摘要里的片段起止
    按 `clips` 顺序累进算，不反映显式 `start` 与所在轨道——多轨 /
    自由落点时间线要读 `timeline_json` 按 `track_windows` 推导；
    这是 PUSH-58 摘要原样，自由落点之后没改过，改它属于功能改动，
    不在本轮做。
- `docs/README.md`：文档索引补 TIMELINE.md 与 MCP.md 两条入口；
  历史段落从 PUSH-68 补齐到 PUSH-86（PUSH-69–72 整数时间收尾、
  PUSH-73–77 多轨道、PUSH-78–81 渲染收尾、PUSH-82–86 自由落点）。
- `CHANGELOG.md`：新增 PUSH-87 条目。

## 不在本轮做的

- STATUS.md 分节仍未做；ARCHITECTURE.md 刷新仍未做（下一轮 PUSH-88）。
- 摘要起止不反映显式 `start` 的问题只记为已知限制，不改代码。
- 自动换轨是否跳过主轨：仍待用户定（PUSH-86 已记）。

## 验证

- 纯文档改动，代码零改动：`git` 差异只涉及 4 个 markdown 文件
  （本轮不读 `~/workspace/agent-cut` 克隆目录、不在其中运行 git；
  上述文件均在 `~/workspace/agent-cut-work/` 从零搭建的 staging 区）。
- 文档引用的标识符逐项对代码核对过，全部存在且语义与文档一致：
  `PROJECT_FORMAT_VERSION` / `DEFAULT_TRACK_ID` /
  `track_windows` / `total_duration` / `main_track_id` /
  `next_track_id` / `title_windows` / `plan_ffmpeg` /
  `timeline_summary` / `edit_apply_json` / `timeline_read_json` /
  `list_tools` / `DeleteTrack` 拒绝主轨与有片段轨道 /
  `SetClipCaption` 传 null 清空 / `SetSubtitle` 的
  `start?` / `end?` / `text?` / 前端 `trackWindows` /
  `totalDuration` / `validateLocally` / `simulatePlaceClip`；
  校验错误变体 `BadClipStart` / `ClipOverlapsOnTrack` /
  `TransitionWithExplicitStart` 与文档规则对应。
- 操作数核对：MCP 操作表 27 行（含 `batch`），与
  `Command::op_name` 的 27 个名字一致。
- 测试数不变（代码未动）：core 145/145、MCP 25 单元 + 1 stdio、
  Tauri 19/19、前端断言 36/36、e2e 31/31，以 PUSH-86 的验证为准，
  本轮未重跑全套门禁（无代码改动可跑）。

## 发版说明

纯文档改动，不含代码、不断言、不改行为。是否把 v0.1.0-dev
重打到本轮提交，按以往每轮惯例照常重打（发版链不断），Release
工作流仍会跑全套门禁；若 Release 因文档提交失败，属工作流问题，
不影响已发布的代码产物。

## 已知问题（本轮，非代码）

- 文档提交被我推了两次：第一条 `push-files` 命令的输出被 `tail`
  截断，我误以为没推成功又推了一次，结果产生两个同内容、同消息
  的提交 c12b60c8 与 2fedaee3（后者为 main 最新）。内容完全一致，
  无害，不改写历史（与 PUSH-75 / PUSH-86 的重复提交同类情况）。
  教训：输出截断时先查 `list-commits` 再决定是否重推，不要直接重推。

## 下一步

- PUSH-88：STATUS.md 分节 + ARCHITECTURE.md 刷新（文档收尾第二部分）。
- 待用户定：自动换轨是否跳过主轨（只在明确拖到主轨行时才落主轨）。
- 待用户决定：日志 blob 域名审批（两条待审批，2026-11-29 18:29 / 21:27 CST）；本机 JVM 直连 TCP 的 `other_tcp` Deny → Ask。
