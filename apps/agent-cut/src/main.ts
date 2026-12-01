// agent-cut 时间轴前端（深色编辑器布局）。
//
// 做二十八件事：
//  1. 加载 / 编辑 timeline.json（片段的字幕 caption 与时长可改，改完总时长即时更新）；
//  2. 调 Tauri 命令 validate_timeline 校验，显示通过 / 失败及错误；
//  3. 调 Tauri 命令 plan_render，预览 ffmpeg 参数（只读文本，不执行）。
//  4. 从音乐库选 BGM：点选已入库的无版权曲目设为时间线 bgm，
//     Tauri 内解析打包资源的绝对路径，CC BY 曲目显示署名行。
//  5. 检查应用更新：调 updater 插件查 GitHub Release 的 latest.json，
//     有新版本时经用户确认才下载安装（安装完重启生效）；
//     浏览器预览下检查更新不可用，只显示提示，不联网。
//  6. 手机相册选择（移动端）：系统选择器只返回用户选中的文件，
//     不是路径的链接（Android 的 content:// 等）自动复制到应用
//     私有目录，成功后就地换成本地路径并自动加入媒体索引供搜索，
//     失败的保留原样并汇总提示。
//  7. 一键加到时间线：媒体搜索结果与手机选择结果里的视频 / 图片
//     可点“加到时间线”，追加为当前时间线的最后一个片段（时长取
//     probe，没有就按类型默认：视频 5 秒、图片 3 秒；音频请用作 BGM）。
//     未加载时间线时提示先加载，不静默失败。
//  8. 从时间线移除：片段表每行有「移除」按钮，点后删该片段（先停
//     预览，预览按序号推进，删片段会错位），刷新片段表、总时长、
//     轨道并触发重校验；与字幕删除同一模式。
//  9. 片段上下移动：片段表每行有 ↑ / ↓ 按钮，点后与相邻片段换位
//     （先停预览，换位会让预览序号错位），刷新片段表、总时长、
//     轨道并触发重校验；首行 ↑ 与末行 ↓ 置灰不可点。
// 10. 复制片段：片段表每行有「复制」按钮，点后把该片段原样克隆
//     一份插在它之后（先停预览，预览按序号推进，插片段会错位），
//     刷新片段表、总时长、轨道并触发重校验；序号非法不做任何事。
// 11. 转场时长编辑：转场列表里每个转场可直接改时长（0.001 秒步进），
//     改完总时长、轨道转场标记与校验即时更新；转场时长须小于
//     相邻两片段的时长，否则校验不通过（与后端同规则，不静默截断）。
// 12. 批量设置片段时长：片段表上方输入一个时长，点「全部设为
//     此时长」把全部片段的 duration 都改成该值（先停预览，改
//     时长会让预览序号错位），刷新片段表、总时长、轨道并触发
//     重校验；输入 ≤ 0 或非数字时不做任何事，只给一句提示，
//     不静默截断、不自动修正（新时长若不大于转场时长，校验会
//     按后端同规则报错，由用户自己改转场）。
// 13. 中点分割片段：片段表每行有「分割」按钮，点后把该片段在
//     中点切成两段（各为原时长一半，同一素材、字幕不变），后
//     一段插在它之后（先停预览，预览按序号推进，插片段会错
//     位），刷新片段表、总时长、轨道并触发重校验；总时长不变
//     （片段时长之和不变，转场列表不新增，只计前 n−1 个重叠）；
//     切后两段若不大于相邻转场时长，校验会按后端同规则报错，
//     由用户自己改转场，这里不自动改转场。
// 14. 批量缩放片段时长：片段表上方输入一个倍数，点「按比例
//     缩放」把全部片段的 duration 都乘以该倍数，同时把全部字幕
//     的 start / end 按同一倍数缩放（先停预览，改时长会让预览
//     序号错位），刷新片段表、字幕表、总时长、轨道并触发重校验；
//     倍数 ≤ 0 或非数字时不做任何事，只给一句提示，不静默截断、
//     不自动修正；缩放后片段与字幕都毫秒取整（避免浮点尾巴），若有
//     片段被缩到 0 秒、或缩放后任一条字幕超出新总时长，整批拒
//     绝并提示换更大倍数或先改字幕；新时长若不大于转场时长，校
//     验会按后端同规则报错，由用户自己改转场。界面上所有时长显
//     示（片段表、转场行、字幕行、轨道、信息区、校验结果）统一
//     用 formatSecsNum / formatSecsShort 格式化（最多 3 位小数、去尾零），不再出现多位小数的浮点尾巴。
// 15. 片段时长微调：片段表每行有「−步进 / +步进」按钮，点后把该
//     片段的 duration 按当前微调步进加减（先停预览，改时长会让预览序号
//     错位），刷新片段表、总时长、轨道并触发重校验；毫秒取整
//     （避免浮点尾巴）；时长 ≤ 步进时「−步进」置灰、≥ 60
//     秒时「+步进」置灰（与 ↑ / ↓ 边界置灰同一模式），不写非法
//     时长进时间线；新时长若不大于转场时长，校验会按后端同规则
//     报错，由用户自己改转场。
// 16. 微调步进可配：片段表上方批量条里有个步进下拉框（0.1 / 0.5 /
//     1 秒，默认 0.5 秒），改后全部微调按钮的步进、文案（−0.1s /
//     +1s 等）与「−步进」置灰边界即时跟着变；步进只影响微调按钮，
//     不影响批量设置、批量缩放与轨道拖拽。
// 17. 字幕批量平移：字幕区上方输入一个秒数，点「整体前移 / 后移」
//     把全部字幕的 start / end 一起平移（毫秒取整），刷新
//     字幕列表与校验；平移后任一条字幕超出 [0, 总时长] 时整批拒
//     绝并提示，不静默截断；输入 ≤ 0 或非数字、无字幕时只提示。
// 18. 撤销 / 重做：顶栏「撤销 / 重做」按钮 + Ctrl+Z /
//     Ctrl+Shift+Z / Ctrl+Y；Tauri 应用内全部 mutation 都发成
//     core 命令、走后端 History（init_timeline_history /
//     apply_timeline_command / timeline_undo / timeline_redo，
//     一次真改动 = 一步，拒绝与无操作不进栈），前端只接管后端
//     返回的时间线与 can_undo / can_redo；浏览器预览下没有
//     Tauri 命令，沿用本地快照栈（上限 50 步，新操作清空重做
//     栈）；什么都没改的操作（非法输入、被拒绝的批量、没拖动
//     的拖拽）不进栈；行内输入（时长 / 字幕 / 转场 / 标题 / 帧
//     率 / BGM 音量）聚焦时拍快照、失焦时把差量发成命令；空栈
//     时按钮置灰、无操作；撤销 / 重做后全量重绘并触发重校验。
//     后端调用串行排队（同一时间只跑一个历史操作），加载新时
//     间线会让进行中的旧操作结果作废，不会把旧时间线写回来。
// 19. 转场类型选择：每个转场行一个类型下拉框（交叉淡化 / 淡入黑
//     场 / 淡入白场 / 左擦除 / 右擦除 / 溶解），改类型只改类型不
//     改时长、总时长不变，刷新轨道标记与摘要并重校验；改类型先拍
//     快照、可撤销；非法类型本地校验报错；渲染规划按类型映射到
//     ffmpeg xfade（fade / fadeblack / fadewhite / wipeleft /
//     wiperight / dissolve），旧名单词 fade 等同 cross-fade。
// 20. 多轨道时间线（前端）：轨道区按 tracks 各成一行（表头：名
//     称 · 类型，主轨标“（主轨）”），片段按 track 落行，转场标记
//     只画在同一轨道上全局相邻的片段之间；片段表“轨道”下拉框与
//     按住片段块身上下拖到另一行都能跨轨移动（发 move_clip_to_track
//     命令，可撤销；带转场且邻片不在目标轨时拒绝）；总时长只计主轨，
//     叠加轨不拉长总时长；旧单轨文件默认落主轨 v1。
// 21. 落点拖拽（前端）：按住片段块身拖到某轨某时间点，松手发
//     place_clip 命令（可撤销）：落点 = 拖前窗口开始 + 横向位移
//     换算的秒数（毫秒取整、≥ 0）；首选轨放不下时后端自动换同种
//     空轨、都没有则新建一轨；带转场的片段须先移除转场；主轨也
//     可落点（PUSH-86，落下带显式 start、前面留出空隙）。4px 以
//     内的点按不产生落点。显式 start 的片段
//     在轨道行里按窗口位置显示（前面有空隙时留出相应宽度的空白），
//     前端 Clip 类型与 validateLocally 与后端 start 四条规则同步。
// 22. 新增轨道入口（前端）：轨道区上方选类型（视频 / 音频 / 标题）
//     点「＋ 新增轨道」发 add_track 命令（id 按 v / a / t + 最小未
//     用序号自动编、默认名 V2 / A1 这类），可撤销；每行表头 ✎ 改名
//     （行内输入框，回车 / 失焦提交、Esc 取消，发 rename_track 命
//     令，空名拒绝）、✕ 删除空轨道（发 delete_track 命令；主轨没
//     有删除按钮，有片段的轨道删除时后端拒绝并提示先移走片段）。
//     浏览器预览下走本地同规则降级（id / 默认名按 suggestTrack 算）。
// 23. 拖拽幽灵块（前端）：落点拖拽进行中，目标轨道上跟随指针显示
//     一个半透明虚线幽灵块，标出松手后片段会落在哪里：位置与轨道
//     是 simulatePlaceClip 算出的真实落点（含自动换轨：首选轨放不
//     下时幽灵块会跳到能放下的同种轨道）；没有空轨、松手会新建一轨
//     时幽灵块用点状边框、文案带“· 新轨道”；带转场等会被拒绝的落
//     点幽灵块变红虚线框；4px 以内的点按、无操作落点、指针移出轨道
//     行时不显示；松手或取消即移除，不进撤销栈。幽灵块横坐标按轨
//     道实际布局精确算（laneClipLeftX / laneTimeToX：片段块宽、空
//     白段、每处转场标记 30px 都计入），左缘与松手后片段块左缘一致。
// 24. 空白段底色（前端）：时间线信息区有颜色选择器，改后即时写
//     timeline.gapColor（#RRGGBB，浏览器 color 输入恒合法）、触发
//     重校验；点「恢复黑色」清掉 gapColor，缺省仍是黑色；保存时
//     serializeTimeline 把它写回 gap_color 字段。
// 25. 空白段底色 hex 文本输入（前端）：颜色选择器旁的文本框可直接
//     输 #RRGGBB 精确值，合法时即时写 timeline.gapColor（统一小写）
//     并同步颜色选择器；非法值不写入时间线、只把文本框标红，失焦 /
//     回车时恢复为当前值；空值视为编辑中途、不标红。
// 26. 标题卡底色（前端）：时间线信息区有第二组颜色选择器 + hex 文本
//     框 +「清除底色」按钮，改后即时写 timeline.titleCardColor
//     （#RRGGBB，统一小写），纯文字标题才有底色卡；点「清除底色」
//     清掉字段、纯文字标题回到无卡片；保存时 serializeTimeline 把
//     它写回 title_card_color 字段。
// 27. 字幕底色（前端）：时间线信息区有第三组颜色选择器 + hex 文本
//     框 +「清除底色」按钮，改后即时写 timeline.subtitleBgColor
//     （#RRGGBB，统一小写），字幕文字才有不透明底框；点「清除底色」
//     清掉字段、字幕回到无底框；保存时 serializeTimeline 把它写回
//     subtitle_bg_color 字段。
// 28. 字幕底框透明度（前端）：「字幕底色」行下有一条 0–100 滑杆 +
//     百分比数字，拖动即时写 timeline.subtitleBgOpacity（100 =
//     完全不透明、0 = 完全透明、底框不可见），未设底色时滑杆仍可
//     调（值存着、渲染不用，不做禁用态）；点「清除底色」只清颜色、
//     滑杆值保留；保存时 serializeTimeline 把它写回
//     subtitle_bg_opacity 字段。
// 29. 添加 / 删除转场（前端）：转场区每条边界一行——已有转场的
//     边界是类型下拉框 + 时长输入 +「删除」按钮，尚无转场的边界
//     是类型下拉框 + 时长输入 +「＋ 添加转场」按钮（PUSH-99：
//     新建时可自选时长与类型，默认值仍是 min（0.5 秒，较短一片
//     的一半）与交叉淡化）；点添加发 add_transition 命令（带用户
//     选的时长/类型，非法时长后端拒绝并提示），点删除按边界发
//     remove_transition 命令；两个都是离散操作、可撤销，后端拒绝
//     时提示原因、不改时间线；浏览器预览下走本地同规则降级（先在
//     快照副本上探一次，探通了再压栈、真改）。
//
// 不执行渲染、不联网、不加载外部资源。浏览器里打开（无 Tauri）时，
// Tauri 命令不可用：界面会提示，并用本地同规则校验代替，编辑功能照常可用。

import "./style.css";
import {
  DEFAULT_TRACK_ID,
  SAMPLE_TIMELINE,
  TRANSITION_TYPES,
  PX_PER_SEC,
  addTransition,
  clipIdAt,
  clipIndexById,
  defaultClipDuration,
  formatSecs,
  formatSecsNum,
  formatSecsShort,
  followTransitionsOnRemove,
  followTransitionsOnSplit,
  isValidGapColor,
  isValidHexColor,
  isValidTransitionType,
  laneClipLeftX,
  laneTimeToX,
  mainTrackId,
  nextClipId,
  parseTimeline,
  removeTransition,
  removeTransitionByIds,
  scaleSubtitles,
  serializeTimeline,
  setTransitionTypeByIds,
  shiftSubtitles,
  simulatePlaceClip,
  suggestTrack,
  totalDuration,
  trackLabel,
  trackWindows,
  transitionAt,
  transitionBetween,
  transitionBoundary,
  validateBatchDuration,
  validateBatchScale,
  validateClipDuration,
  validateLocally,
  validateSubtitleRange,
  validateSubtitleShift,
  validateTransitionDuration,
} from "./timeline";
import type {
  IndexReport,
  LocalCopy,
  MediaItem,
  PickedMedia,
  RenderResult,
  Timeline,
  TrackKind,
  ValidationResult,
} from "./timeline";

// ---------- Tauri 调用（可降级） ----------

let tauriAvailable: boolean | null = null;

function hasTauriInternals(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

let invokeFn: InvokeFn | null = null;

async function getInvoke(): Promise<InvokeFn> {
  if (invokeFn) return invokeFn;
  // 动态 import：浏览器里没有 Tauri 运行时也能加载本模块，
  // 调用时才失败，失败后走本地降级。
  const mod = await import("@tauri-apps/api/core");
  invokeFn = mod.invoke as InvokeFn;
  return invokeFn;
}

/** 调 Tauri 命令；失败时返回 null（调用方走本地降级）。 */
async function callTauri<T>(cmd: string, args: Record<string, unknown>): Promise<T | null> {
  if (!hasTauriInternals()) {
    tauriAvailable = false;
    return null;
  }
  try {
    const invoke = await getInvoke();
    const result = (await invoke(cmd, args)) as T;
    tauriAvailable = true;
    return result;
  } catch {
    tauriAvailable = false;
    return null;
  }
}

/** 调 Tauri 命令，带错误信息：调用方需要区分“命令报错”和
 *  “Tauri 不可用”时用它（例如解析打包音乐路径失败时要把后端
 *  的错误原文显示出来，而不是笼统地说命令不可用）。 */
async function callTauriChecked<T>(
  cmd: string,
  args: Record<string, unknown>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  if (!hasTauriInternals()) {
    tauriAvailable = false;
    return { ok: false, error: "Tauri 不可用" };
  }
  try {
    const invoke = await getInvoke();
    const value = (await invoke(cmd, args)) as T;
    tauriAvailable = true;
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------- 音乐库（已入库的 8 首无版权曲目） ----------

/** 与 assets/music/SOURCES.md 一致：曲名、作者、许可、时长、署名行。
 *  CC BY 曲目的 attribution 是 SOURCES.md 里的署名行原文，选曲后
 *  界面会原样显示；CC0 曲目无需署名，attribution 为 null。 */
interface BundledTrack {
  file: string;
  title: string;
  artist: string;
  license: string;
  durationLabel: string;
  attribution: string | null;
}

const BUNDLED_TRACKS: BundledTrack[] = [
  {
    file: "monkeys-spinning-monkeys.mp3",
    title: "Monkeys Spinning Monkeys",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY 3.0",
    durationLabel: "30 秒",
    attribution:
      "Music: Monkeys Spinning Monkeys by Kevin MacLeod (incompetech.com) — CC BY 3.0",
  },
  {
    file: "industrial-revolution.mp3",
    title: "Industrial Revolution",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY 3.0",
    durationLabel: "30 秒",
    attribution:
      "Music: Industrial Revolution by Kevin MacLeod (incompetech.com) — CC BY 3.0",
  },
  {
    file: "handel-harmonious-blacksmith.mp3",
    title: "The Harmonious Blacksmith",
    artist: "George Frideric Handel（Musopen 录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "carmen-prelude.mp3",
    title: "Carmen — Prelude to Act 1",
    artist: "Georges Bizet（Musopen 录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "sneaky-snitch.mp3",
    title: "Sneaky Snitch",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY",
    durationLabel: "30 秒",
    attribution:
      "Music: Sneaky Snitch by Kevin MacLeod (incompetech.com) — CC BY",
  },
  {
    file: "fur-elise.mp3",
    title: "Für Elise",
    artist: "Ludwig van Beethoven（Gaodifan 演奏录音）",
    license: "CC0",
    durationLabel: "30 秒",
    attribution: null,
  },
  {
    file: "carefree.mp3",
    title: "Carefree",
    artist: "Kevin MacLeod（incompetech.com）",
    license: "CC BY",
    durationLabel: "30 秒",
    attribution:
      "Music: Carefree by Kevin MacLeod (incompetech.com) — CC BY",
  },
  {
    file: "vivaldi-spring-allegro.mp3",
    title: "The Four Seasons — Spring, RV 269, I. Allegro",
    artist: "Antonio Vivaldi（The Modena Chamber Orchestra 演奏）",
    license: "公有领域",
    durationLabel: "30 秒",
    attribution: null,
  },
];

// ---------- 状态 ----------

let timeline: Timeline | null = null;
let validation: ValidationResult | null = null;
let planArgv: string[] | null = null;
let planError: string | null = null;
let renderResult: RenderResult | null = null;
let renderError: string | null = null;
let renderRunning = false;
let mediaRoots: string[] = [];
let mediaItems: MediaItem[] | null = null;
let mediaMsg: string | null = null;
let mediaNote: string | null = null;
let mediaIndexNote: string | null = null;
let outputName = "agent-cut-output.mp4";
let validateTimer: number | undefined;
let bgmMsg: string | null = null;
let pickedMedia: PickedMedia[] | null = null;
let pickMsg: string | null = null;
let pickCopyNote: string | null = null;

// ---------- 应用更新（updater 插件） ----------
let currentVersion: string | null = null;
let updateMsg: string | null = null;
let updateAvailable: { version: string; body: string | null } | null = null;
let updateChecking = false;
let updateInstalling = false;
let updateDownloaded = 0;
let updateTotalBytes: number | null = null;
let nudgeStep = 0.5; // 片段时长微调当前步进（秒），批量条下拉框可改

// ---------- 撤销 / 重做（Tauri 内走 core History，预览用快照栈，见文件头第 18 条） ----------
const UNDO_LIMIT = 50; // 本地快照栈上限 50 步
let undoStack: Timeline[] = [];
let redoStack: Timeline[] = [];
/** 后端 History 状态（PUSH-65 的四个 Tauri 命令返回）：
 *  当前时间线 + 中文提交描述 + 撤销/重做可用性 + 栈深。 */
interface HistoryState {
  timeline: Timeline;
  description: string | null;
  can_undo: boolean;
  can_redo: boolean;
  undo_depth: number;
  redo_depth: number;
}
/** core 历史是否接管当前时间线：Tauri 应用内且 init 成功时为 true，
 *  此时撤销/重做与全部 mutation 都走后端 History；浏览器预览下为 false，
 *  沿用本地快照栈。 */
let coreHistoryReady = false;
let coreCanUndo = false;
let coreCanRedo = false;
/** 时间线代际：加载新时间线 / 清空时 +1；进行中的历史操作回来时
 *  若代际已变，说明用户已换了时间线，旧结果直接作废。 */
let timelineGeneration = 0;
/** 后端历史操作串行队列：同一时间只跑一个 init / apply / undo /
 *  redo，后到的按调用顺序执行——先发的旧操作一定在后发的
 *  init 之前跑完，init 会丢弃它，不会把旧时间线写回来。 */
let historyQueue: Promise<void> = Promise.resolve();
function queueHistoryTask<T>(task: () => Promise<T>): Promise<T> {
  const run = historyQueue.then(task);
  historyQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
/** 行内输入（时长 / 字幕 / 转场 / 标题等）聚焦时的时间线快照：
 *  失焦（change）时若时间线已变，就把这份快照压入撤销栈；
 *  没改就不进栈（与按钮操作“什么都没改不进栈”同一规则）。 */
let pendingEditSnapshot: Timeline | null = null;
/** 轨道拖拽开始时的时间线快照：松手时若时长真变了才进栈。 */
let dragSnapshot: Timeline | null = null;

// ---------- 时间轴拖拽 / 波形 / 预览播放 ----------
// 轨道刻度 PX_PER_SEC 从 timeline.ts 导入（与 laneClipLeftX /
// laneTimeToX 共用同一刻度）。
let dragState: {
  index: number;
  startX: number;
  startDuration: number;
  pointerId: number;
} | null = null;
/** 跨轨 / 落点拖拽：按住片段块身拖到某轨某时间点，松手时调
 *  place_clip；只点住不动（4px 以内且没换行）时什么都不做。
 *  落点 = 拖前窗口开始（startMs，毫秒）+ 横向位移换算的秒数。 */
let moveDragState: {
  index: number;
  pointerId: number;
  targetTrack: string | null;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startMs: number;
} | null = null;
let previewTimer: number | undefined;
let previewIndex = 0;
let previewPlaying = false;

// ---------- 工具 ----------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`缺少元素 #${id}`);
  return node as T;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fileNameOf(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

/** shell 引用：含空格或特殊字符的参数加单引号。 */
function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

// ---------- 界面骨架 ----------

function renderShell(): void {
  el("app").innerHTML = `
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <h1>agent-cut · 时间轴</h1>
          <span id="tauri-badge" class="badge off">检测 Tauri 连接中…</span>
        </div>
        <p class="topbar-sub">时间线是唯一事实来源：先确认分镜，再规划渲染。</p>
        <div class="topbar-actions">
          <button id="undo-btn" type="button" disabled title="撤销 (Ctrl+Z)">↩ 撤销</button>
          <button id="redo-btn" type="button" disabled title="重做 (Ctrl+Shift+Z)">↪ 重做</button>
          <button id="download-btn" type="button" disabled>下载 timeline.json</button>
          <button id="clear-btn" type="button" disabled>清空</button>
        </div>
      </header>

      <div class="workbench">
        <aside class="panel-left">
          <section class="card" id="load-card">
            <h2>加载时间线</h2>
            <div class="row">
              <input id="file-input" type="file" accept=".json,application/json" />
              <button id="sample-btn" type="button">加载《长生纪年》测试时间线</button>
            </div>
            <p id="load-msg" class="note"></p>
          </section>

          <section class="card" id="media-card">
            <h2>本地素材（只索引你选的文件夹）</h2>
            <p class="note">输入本地文件夹路径并点「添加并索引」，只递归扫描该文件夹内的视频 / 图片 / 音频（按扩展名识别），不扫描其他目录，不上传。默认索引为空，搜索返回空列表。</p>
            <div class="row">
              <input id="media-root-input" type="text" placeholder="例如 /home/you/视频" aria-label="媒体文件夹路径" />
              <button id="add-root-btn" type="button" class="primary">添加并索引</button>
            </div>
            <p id="media-roots" class="note">尚未添加文件夹。</p>
            <div class="row">
              <input id="media-search-input" type="text" placeholder="按文件名搜索，留空为全部" aria-label="搜索文件名" />
              <select id="media-kind-select" aria-label="媒体类型">
                <option value="">全部类型</option>
                <option value="video">视频</option>
                <option value="image">图片</option>
                <option value="audio">音频</option>
              </select>
              <button id="media-search-btn" type="button">搜索</button>
            </div>
            <div id="media-result" style="margin-top:12px"></div>
            <div class="row" style="margin-top:12px">
              <button id="pick-mobile-btn" type="button">从手机相册选择</button>
              <span class="hint">仅移动端 Tauri 应用内可用：打开系统选择器，只返回你选中的文件，不扫描相册。</span>
            </div>
            <div id="pick-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="update-card">
            <h2>应用更新</h2>
            <p class="note">检查 GitHub Release 是否有新版本。只在 Tauri 应用内可用；有新版本时点「下载并安装」才会下载安装，安装完重启应用生效。更新包用签名密钥对校验（PUSH-33 接入的更新器插件）。</p>
            <div class="row">
              <button id="check-update-btn" type="button" class="primary">检查更新</button>
              <button id="install-update-btn" type="button" disabled>下载并安装</button>
              <span id="current-version" class="hint">当前版本：检测中…</span>
            </div>
            <div id="update-result" style="margin-top:12px"></div>
          </section>
        </aside>

        <main class="stage">
          <div class="stage-empty" id="stage-empty">
            <div class="stage-empty-title">还没有加载时间线</div>
            <p>从左侧选择 timeline.json，或加载内置的《长生纪年》测试时间线，预览与编辑面板会在这里出现。</p>
          </div>

          <section class="card" id="preview-card" hidden>
            <h2>预览播放（渲染前粗看）</h2>
            <p class="note">按时间线顺序逐个播片段：视频片段直接播，图片片段按时长停留显示。转场不做精确模拟，只做顺序粗看；以真实渲染结果为准。本地路径只在 Tauri 应用内能播，浏览器预览下可能播不出来。</p>
            <div class="row">
              <button id="preview-play-btn" type="button" class="primary">▶ 播放预览</button>
              <button id="preview-stop-btn" type="button" disabled>停止</button>
            </div>
            <div id="preview-stage" class="preview-stage">
              <img id="preview-img" alt="预览画面" hidden />
              <video id="preview-video" playsinline muted hidden></video>
            </div>
            <p id="preview-status" class="preview-status note">未开始预览</p>
          </section>

          <section class="card" id="editor-card" hidden>
            <h2>时间线信息</h2>
            <div class="meta-grid">
              <div>
                <label for="title-input">标题</label>
                <input id="title-input" type="text" />
              </div>
              <div>
                <label for="aspect-select">画幅</label>
                <select id="aspect-select">
                  <option value="9:16">9:16（竖屏）</option>
                  <option value="16:9">16:9（横屏）</option>
                </select>
              </div>
              <div>
                <label for="fps-input">帧率 fps</label>
                <input id="fps-input" type="number" min="1" step="1" />
              </div>
              <div>
                <label for="gap-color-input">空白段底色</label>
                <div class="row">
                  <input id="gap-color-input" type="color" value="#000000" aria-label="空白段底色" />
                  <input id="gap-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="空白段底色 hex 值" />
                  <button id="gap-color-clear-btn" type="button" class="mini">恢复黑色</button>
                </div>
              </div>
              <div>
                <label for="title-card-color-input">标题卡底色（纯文字卡）</label>
                <div class="row">
                  <input id="title-card-color-input" type="color" value="#000000" aria-label="标题卡底色" />
                  <input id="title-card-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="标题卡底色 hex 值" />
                  <button id="title-card-color-clear-btn" type="button" class="mini">清除底色</button>
                </div>
              </div>
              <div>
                <label for="subtitle-bg-color-input">字幕底色</label>
                <div class="row">
                  <input id="subtitle-bg-color-input" type="color" value="#000000" aria-label="字幕底色" />
                  <input id="subtitle-bg-color-hex-input" type="text" value="#000000" maxlength="7" spellcheck="false" aria-label="字幕底色 hex 值" />
                  <button id="subtitle-bg-color-clear-btn" type="button" class="mini">清除底色</button>
                </div>
                <div class="row">
                  <label for="subtitle-bg-opacity-input">底框不透明度</label>
                  <input id="subtitle-bg-opacity-input" type="range" min="0" max="100" step="1" value="100" aria-label="字幕底框不透明度（百分比）" />
                  <span id="subtitle-bg-opacity-value">100%</span>
                </div>
              </div>
              <div>
                <label>总时长（片段之和 − 转场重叠）</label>
                <div class="total"><span id="total-duration">—</span></div>
              </div>
            </div>
            <p id="meta-summary" class="note"></p>

            <h3>片段（点击时长 / 字幕可直接编辑）</h3>
            <div class="row" id="batch-bar">
              <label for="batch-duration-input">批量改时长</label>
              <input id="batch-duration-input" type="number" min="0.1" step="0.001" value="3" aria-label="批量设置片段时长（秒）" /> 秒
              <button id="batch-all-btn" type="button" class="mini">全部设为此时长</button>
              <label for="batch-scale-input">按比例缩放</label>
              <input id="batch-scale-input" type="number" min="0.1" step="0.1" value="1" aria-label="批量缩放片段时长倍数" /> 倍
              <button id="batch-scale-btn" type="button" class="mini">按比例缩放</button>
              <label for="nudge-step-select">微调步进</label>
              <select id="nudge-step-select" aria-label="片段时长微调步进（秒）">
                <option value="0.1">0.1 秒</option>
                <option value="0.5" selected>0.5 秒</option>
                <option value="1">1 秒</option>
              </select>
              <span id="batch-msg" class="hint"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th style="width:44px">序号</th><th>素材</th><th style="width:100px">时长（秒）</th><th style="width:110px">轨道</th><th>字幕 caption</th><th style="width:280px">操作</th></tr>
                </thead>
                <tbody id="clip-rows"></tbody>
              </table>
            </div>

            <h3>字幕</h3>
            <div class="row" id="subtitle-shift-bar">
              <label for="subtitle-shift-input">批量平移字幕</label>
              <input id="subtitle-shift-input" type="number" min="0.1" step="0.001" value="1" aria-label="字幕批量平移秒数" /> 秒
              <button id="shift-subtitles-back-btn" type="button" class="mini">整体前移</button>
              <button id="shift-subtitles-forward-btn" type="button" class="mini">整体后移</button>
              <span id="subtitle-shift-msg" class="hint"></span>
            </div>
            <div id="subtitle-rows"></div>
            <button id="add-subtitle-btn" type="button">+ 添加字幕</button>

            <h3>转场 / 背景音乐</h3>
            <p id="extra-summary" class="note"></p>
            <div id="transition-rows"></div>
            <p class="note">转场时长须小于相邻两片段的时长，否则校验不通过；改转场只影响总时长（片段之和 − 转场重叠），不改片段本身。</p>
          </section>
        </main>

        <aside class="panel-right">
          <section class="card" id="bgm-card" hidden>
            <h2>背景音乐（音乐库）</h2>
            <p class="note">从已入库的 8 首无版权曲目里选一首作 BGM（均为原曲前 30 秒截取）。点选后设为时间线的 bgm 并自动重校验；CC BY 曲目用在视频里时必须保留署名行。</p>
            <div id="bgm-tracks"></div>
            <div class="row" id="bgm-controls" hidden>
              <label for="bgm-volume-input">音量（0–1）</label>
              <input id="bgm-volume-input" type="number" min="0" max="1" step="0.05" value="0.8" />
              <button id="bgm-remove-btn" type="button">移除 BGM</button>
            </div>
            <p id="bgm-attribution" class="note"></p>
            <p id="bgm-msg" class="note"></p>
          </section>

          <section class="card" id="wave-card" hidden>
            <h2>波形</h2>
            <p class="note">用 Web Audio API 在本地解码音频画波形，只读本地文件，不上传。优先解码当前时间线的 BGM，没有 BGM 时可自选一个音频文件。</p>
            <div class="row">
              <input id="wave-file-input" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" />
              <button id="wave-bgm-btn" type="button">解码当前 BGM</button>
            </div>
            <canvas id="wave-canvas" class="wave-canvas" width="880" height="96"></canvas>
            <p id="wave-status" class="note">未加载音频</p>
          </section>

          <section class="card" id="validate-card" hidden>
            <h2>校验</h2>
            <div class="row">
              <button id="validate-btn" type="button" class="primary">校验时间线</button>
              <span id="validate-source" class="hint"></span>
            </div>
            <div id="validate-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="plan-card" hidden>
            <h2>渲染规划（只预览，不执行）</h2>
            <div class="row">
              <label for="output-input">输出文件名</label>
              <input id="output-input" type="text" value="agent-cut-output.mp4" />
              <button id="plan-btn" type="button" class="primary">生成 ffmpeg 参数预览</button>
            </div>
            <p class="note">只显示 plan_render 返回的 ffmpeg 参数，不执行渲染。真实渲染需在下方单独确认。</p>
            <div id="plan-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="render-card" hidden>
            <h2>渲染执行（先看计划，再确认）</h2>
            <p class="note">流程：上方「校验」通过且「渲染规划」已生成参数预览后，再点「确认渲染」才真正执行。未确认时不跑 ffmpeg、不写任何文件。执行完显示 ffprobe 校验结果。</p>
            <div class="row">
              <button id="render-btn" type="button" class="primary" disabled>确认渲染</button>
              <span id="render-hint" class="hint"></span>
            </div>
            <div id="render-result" style="margin-top:12px"></div>
          </section>
        </aside>

        <footer class="timeline-dock">
          <section class="card" id="track-card" hidden>
            <h2>时间轴（多轨道，可跨轨移动）</h2>
            <p class="note">每条轨道一行：拖动片段右侧边缘改时长（48px = 1 秒，最短 0.1 秒），按住片段块身上下拖到另一行可跨轨移动；片段表里的“轨道”下拉框也能换轨。带转场的片段跨轨前要先去掉相邻转场。表头 ✎ 改轨道名，✕ 删除空轨道（主轨与有片段的轨道删不掉）。</p>
            <div class="row track-add-row">
              <label>新增轨道
                <select id="add-track-kind" aria-label="新增轨道类型">
                  <option value="video">视频轨</option>
                  <option value="audio">音频轨</option>
                  <option value="title">标题轨</option>
                </select>
              </label>
              <button id="add-track-btn" type="button">＋ 新增轨道</button>
            </div>
            <div class="track-scroll"><div class="track" id="track"></div></div>
          </section>
        </footer>
      </div>
    </div>`;
}

// ---------- 渲染 ----------

function renderMeta(): void {
  if (!timeline) return;
  el<HTMLInputElement>("title-input").value = timeline.title;
  el<HTMLSelectElement>("aspect-select").value = timeline.aspect;
  el<HTMLInputElement>("fps-input").value = String(timeline.fps);
  el<HTMLInputElement>("gap-color-input").value = timeline.gapColor ?? "#000000";
  const gapHex = el<HTMLInputElement>("gap-color-hex-input");
  gapHex.value = timeline.gapColor ?? "#000000";
  gapHex.classList.remove("invalid");
  el<HTMLInputElement>("title-card-color-input").value =
    timeline.titleCardColor ?? "#000000";
  const titleCardHex = el<HTMLInputElement>("title-card-color-hex-input");
  titleCardHex.value = timeline.titleCardColor ?? "#000000";
  titleCardHex.classList.remove("invalid");
  el<HTMLInputElement>("subtitle-bg-color-input").value =
    timeline.subtitleBgColor ?? "#000000";
  const subtitleBgHex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
  subtitleBgHex.value = timeline.subtitleBgColor ?? "#000000";
  subtitleBgHex.classList.remove("invalid");
  // 字幕底框不透明度（PUSH-94）：缺省 100（完全不透明），
  // 与 PUSH-93 行为一致；未设底色时滑杆仍显示该值。
  const subtitleBgOpacity = timeline.subtitleBgOpacity ?? 100;
  el<HTMLInputElement>("subtitle-bg-opacity-input").value = String(subtitleBgOpacity);
  el("subtitle-bg-opacity-value").textContent = `${subtitleBgOpacity}%`;
  el("meta-summary").textContent =
    `${timeline.clips.length} 个片段 · ${timeline.tracks.length} 条轨道 · ${timeline.transitions.length} 个转场 · ` +
    `${timeline.subtitles.length} 条字幕 · ` +
    (timeline.bgm ? `BGM：${fileNameOf(timeline.bgm.src)}（音量 ${timeline.bgm.volume}）` : "无 BGM");
  renderExtraSummary();
  renderTransitions();
  updateTotal();
  // PUSH-107：时间线变了，批量条当前输入值的合法性可能变了，
  // 一起重算提示与按钮禁用（加载 / 提交成功 / 撤销 / 重做都
  // 走这里；行内输入改时间线时由各事件委托里另调）。
  refreshBatchValidationHints();
}

/** 转场文字摘要（“转场 / 背景音乐”区）：单独抽出来，改转场时长
 *  时只更新这一行，不重建转场输入行，避免打字中途丢焦点。 */
function renderExtraSummary(): void {
  if (!timeline) return;
  // 闭包里拿不到上面的非空收窄，先取一份局部引用。
  const tl = timeline;
  el("extra-summary").textContent =
    tl.transitions.length > 0
      ? `转场：${tl.transitions
          .map((t) => {
            // PUSH-101：转场按 id 对认，边界现算；休眠的对没有边
            // 界，标“休眠”。
            const b = transitionBoundary(tl, t);
            return `${b !== undefined ? `${b + 1}. ` : "休眠 "}${t.type} ${formatSecsShort(t.duration)}`;
          })
          .join("； ")}`
      : "无转场";
}

/** 渲染转场编辑行：每个边界一行（PUSH-98）——已有转场的边界是
 *  类型下拉框 + 时长输入 +「删除」按钮；尚无转场的边界是「＋ 添加
 *  转场」按钮（点后按默认 0.5 秒交叉淡化新建，可撤销）。没有边界
 *  的休眠转场（PUSH-102）在边界行之后另起一行：标“休眠转场
 *  （片段 a → b）”，同样带类型下拉框 + 时长输入 +「删除」按钮，
 *  改 / 删按片段 id 对发 by-ids 命令（data 属性传 left / right，
 *  不传边界号）。改类型是离散操作，change 事件里先拍快照再改值
 *  （进撤销栈）；改时长走下面的 input 事件委托，不在这里重建，
 *  避免打字中途丢焦点。
 *  类型不在下拉框里时（如旧文件里的非法值），多渲染一项原值选项
 *  并选中，值不丢、校验会报错提示。只有一个片段时没有边界，
 *  显示提示。三处时长输入框旁都有 `.field-hint` 提示位（PUSH-103
 *  即时校验：输入时红框 + 原因、不重建输入行；新建行非法时「＋
 *  添加转场」按钮禁用）。 */
function renderTransitions(): void {
  if (!timeline) return;
  const box = el("transition-rows");
  if (timeline.clips.length < 2) {
    box.innerHTML = `<p class="empty">无转场（片段之间直接硬切）。</p>`;
    return;
  }
  // 闭包里拿不到上面的非空收窄，先取一份局部引用。
  const tl = timeline;
  const boundaryRows = Array.from({ length: tl.clips.length - 1 }, (_, b) => {
    const tr = transitionAt(tl, b);
    if (!tr) {
      // 空边界：添加入口带时长输入 + 类型下拉框（PUSH-99）——
      // 默认仍是 min（0.5 秒，较短一片的一半）与交叉淡化，和
      // 旧默认规则一致；改了再点添加就按改的值建，非法时长由
      // 后端 / 本地镜像拒绝并提示。类型选项与已有转场行同一组。
      const left = tl.clips[b];
      const right = tl.clips[b + 1];
      const def = Math.min(0.5, Math.min(left.duration, right.duration) / 2);
      const typeOptions = TRANSITION_TYPES.map(
        (o) =>
          `<option value="${o.value}"${o.value === "cross-fade" ? " selected" : ""}>${o.label}</option>`,
      ).join("");
      return `<div class="sub-row">
        <span>边界 ${b + 1}（片段 ${b + 1} → ${b + 2}）：无转场</span>
        <select data-add-transition-type="${b}" aria-label="边界 ${b + 1} 新建转场类型">${typeOptions}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(def)}"
          data-add-transition-duration="${b}" aria-label="边界 ${b + 1} 新建转场时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-add-transition="${b}" aria-label="在边界 ${b + 1} 添加转场">＋ 添加转场</button>
      </div>`;
    }
    const i = tl.transitions.indexOf(tr);
    const options = TRANSITION_TYPES.map(
      (o) =>
        `<option value="${o.value}"${o.value === tr.type ? " selected" : ""}>${o.label}</option>`,
    ).join("");
    const unknown =
      !isValidTransitionType(tr.type) && tr.type
        ? `<option value="${esc(tr.type)}" selected>未知类型：${esc(tr.type)}</option>`
        : "";
    // 行号 i 只是 DOM 行的序号（data-transition-* 传它）；显示的
    // “转场 N（片段 a → b）”与后端命令都按当前边界 b 算（PUSH-101：
    // 边界由 id 对现算，不再是存下来的序号）；删除按边界发
    // remove_transition。
    return `<div class="sub-row">
        <span>转场 ${b + 1}（片段 ${b + 1} → ${b + 2}）</span>
        <select data-transition-type="${i}" aria-label="转场 ${b + 1} 类型">${unknown}${options}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(tr.duration)}"
          data-transition="${i}" aria-label="转场 ${b + 1} 时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-remove-transition="${b}" aria-label="删除转场 ${b + 1}">删除</button>
      </div>`;
  });
  // 休眠转场行（PUSH-102）：没有边界的对在这里出单独一行，
  // 片段号按当前全局序号现算（clipIndexById，1 起）；三处控件
  // 都用 left / right id 寻址（data-dormant-left / right），
  // 不用边界号、不用数组序号——数组序号随删 / 移变，id 对稳定。
  const dormantRows = tl.transitions
    .filter((tr) => transitionBoundary(tl, tr) === undefined)
    .map((tr) => {
      const li = clipIndexById(tl, tr.left);
      const ri = clipIndexById(tl, tr.right);
      const label = `休眠转场（片段 ${li !== undefined ? li + 1 : "?"} → ${ri !== undefined ? ri + 1 : "?"}）`;
      const options = TRANSITION_TYPES.map(
        (o) =>
          `<option value="${o.value}"${o.value === tr.type ? " selected" : ""}>${o.label}</option>`,
      ).join("");
      const unknown =
        !isValidTransitionType(tr.type) && tr.type
          ? `<option value="${esc(tr.type)}" selected>未知类型：${esc(tr.type)}</option>`
          : "";
      return `<div class="sub-row">
        <span>${label}</span>
        <select data-dormant-transition-type data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="${label}类型">${unknown}${options}</select>
        <input type="number" min="0.1" step="0.001" value="${formatSecsNum(tr.duration)}"
          data-dormant-transition data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="${label}时长（秒）" /> 秒
        <span class="field-hint"></span>
        <button type="button" data-remove-dormant-transition data-dormant-left="${esc(tr.left)}" data-dormant-right="${esc(tr.right)}" aria-label="删除${label}">删除</button>
      </div>`;
    });
  box.innerHTML = boundaryRows.join("") + dormantRows.join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-103）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshTransitionDurationHints();
}

/** 给一个行内时长输入框写即时校验提示（PUSH-103，转场时长；
 *  PUSH-105 起片段时长与字幕起止共用）：非法时红框 +
 *  `aria-invalid` + 同行 `.field-hint` 里写原因，合法时清空。
 *  提示位在最近的 `.sub-row` 里（转场行 / 字幕行）或最近的
 *  `<tr>` 里（片段表行）。 */
function setDurationHint(input: HTMLInputElement, err: string | null): void {
  input.classList.toggle("invalid", err !== null);
  if (err !== null) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  const scope = input.closest(".sub-row") ?? input.closest("tr");
  const hint = scope?.querySelector(".field-hint");
  if (hint) hint.textContent = err ?? "";
}

/** 刷新三处转场时长输入框的即时校验提示（PUSH-103）：逐行按当前
 *  输入值算（> 0 且 < 相邻两片中较短一片；休眠行按它连接的两片
 *  算；新建行按边界两片算），非法时行内即时提示，新建行的
 *  「＋ 添加转场」按钮同步禁用；合法时提示清空、按钮恢复。只改
 *  提示位、红框与按钮置灰，不重建输入行、不动焦点。 */
function refreshTransitionDurationHints(): void {
  if (!timeline) return;
  const tl = timeline;
  const box = document.getElementById("transition-rows");
  if (!box) return;
  box.querySelectorAll<HTMLInputElement>("input[data-add-transition-duration]").forEach((input) => {
    const b = Number(input.dataset.addTransitionDuration);
    if (!Number.isInteger(b) || !tl.clips[b] || !tl.clips[b + 1]) return;
    const err = validateTransitionDuration(
      tl,
      clipIdAt(tl, b),
      clipIdAt(tl, b + 1),
      Number(input.value),
    );
    setDurationHint(input, err);
    const btn = input.closest(".sub-row")?.querySelector<HTMLButtonElement>("[data-add-transition]");
    if (btn) btn.disabled = err !== null;
  });
  box.querySelectorAll<HTMLInputElement>("input[data-transition]").forEach((input) => {
    const tr = tl.transitions[Number(input.dataset.transition)];
    if (!tr) return;
    setDurationHint(input, validateTransitionDuration(tl, tr.left, tr.right, Number(input.value)));
  });
  box.querySelectorAll<HTMLInputElement>("input[data-dormant-transition]").forEach((input) => {
    setDurationHint(
      input,
      validateTransitionDuration(
        tl,
        input.dataset.dormantLeft ?? "",
        input.dataset.dormantRight ?? "",
        Number(input.value),
      ),
    );
  });
}

/** 找出本次行内编辑里被改成非法的转场时长（PUSH-103）：逐条比对
 *  改前 / 改后转场，时长变了且新值不满足“> 0 且 < 相邻两片”时
 *  返回中文原因，否则 null。调用方（`commitPendingEdit`）据此在
 *  失焦时直接回滚、不发命令——与后端拒绝的回滚模式一致。 */
function findInvalidChangedTransitionDuration(before: Timeline, after: Timeline): string | null {
  if (before.transitions.length !== after.transitions.length) return null;
  for (let i = 0; i < after.transitions.length; i++) {
    const prev = before.transitions[i];
    const next = after.transitions[i];
    if (prev.duration === next.duration) continue;
    const err = validateTransitionDuration(after, next.left, next.right, next.duration);
    if (err) return err;
  }
  return null;
}

/** 找出本次行内编辑里被改成非法的片段时长（PUSH-105）：逐条比对
 *  改前 / 改后片段，时长变了且新值 ≤ 0 时返回中文原因，否则 null。
 *  调用方（`commitPendingEdit`）据此在失焦时直接回滚、不发命令
 *  ——与 PUSH-103 的转场时长失焦回滚同一模式。 */
function findInvalidChangedClipDuration(before: Timeline, after: Timeline): string | null {
  if (before.clips.length !== after.clips.length) return null;
  for (let i = 0; i < after.clips.length; i++) {
    if (before.clips[i].duration === after.clips[i].duration) continue;
    const err = validateClipDuration(after.clips[i].duration);
    if (err) return `片段 ${i + 1}：${err}`;
  }
  return null;
}

/** 找出本次行内编辑里被改成非法的字幕起止（PUSH-105）：逐条比对
 *  改前 / 改后字幕，起止变了且新值不满足“开始 ≥ 0、开始 < 结束、
 *  结束 ≤ 总时长”时返回中文原因，否则 null。调用方
 *  （`commitPendingEdit`）据此在失焦时直接回滚、不发命令。 */
function findInvalidChangedSubtitleRange(before: Timeline, after: Timeline): string | null {
  if (before.subtitles.length !== after.subtitles.length) return null;
  const total = totalDuration(after);
  for (let i = 0; i < after.subtitles.length; i++) {
    const prev = before.subtitles[i];
    const next = after.subtitles[i];
    if (prev.start === next.start && prev.end === next.end) continue;
    const err = validateSubtitleRange(next.start, next.end, total);
    if (err) return `字幕 ${i + 1}：${err}`;
  }
  return null;
}

/** 刷新片段时长输入框的即时校验提示（PUSH-105）：逐行按当前
 *  输入值算（时长须 > 0），非法时红框 + `aria-invalid` + 同行
 *  `.field-hint` 写原因，合法时清空。只改提示位与红框，不重建
 *  输入行、不动焦点。 */
function refreshClipDurationHints(): void {
  if (!timeline) return;
  const body = document.getElementById("clip-rows");
  if (!body) return;
  body.querySelectorAll<HTMLInputElement>('input[data-field="duration"]').forEach((input) => {
    setDurationHint(input, validateClipDuration(Number(input.value)));
  });
}

/** 刷新字幕起止输入框的即时校验提示（PUSH-105）：逐行按当前
 *  输入值算（开始 ≥ 0、开始 < 结束、结束 ≤ 总时长），非法时两
 *  个输入框都红框 + `aria-invalid` + 行内 `.field-hint` 写原因，
 *  合法时清空。输入框里的值以 DOM 为准（正在打的字还没写进时间
 *  线也能判），非数字时回落到时间线里的值、不误报。只改提示位
 *  与红框，不重建输入行、不动焦点。 */
function refreshSubtitleRangeHints(): void {
  if (!timeline) return;
  const tl = timeline;
  const box = document.getElementById("subtitle-rows");
  if (!box) return;
  const total = totalDuration(tl);
  box.querySelectorAll<HTMLElement>(".sub-row").forEach((row) => {
    const startInput = row.querySelector<HTMLInputElement>('input[data-field="start"]');
    const endInput = row.querySelector<HTMLInputElement>('input[data-field="end"]');
    if (!startInput || !endInput) return;
    const idx = Number(startInput.dataset.sub);
    const sub = tl.subtitles[idx];
    if (!sub) return;
    const start = Number.isFinite(Number(startInput.value))
      ? Number(startInput.value)
      : sub.start;
    const end = Number.isFinite(Number(endInput.value)) ? Number(endInput.value) : sub.end;
    const err = validateSubtitleRange(start, end, total);
    setDurationHint(startInput, err);
    endInput.classList.toggle("invalid", err !== null);
    if (err !== null) endInput.setAttribute("aria-invalid", "true");
    else endInput.removeAttribute("aria-invalid");
  });
}

/** 刷新批量条两个输入框的即时校验提示（PUSH-106）：批量改时长
 *  按当前输入值算（须 > 0），按比例缩放按当前输入值与时间线算
 *  （倍数 > 0、缩放后无 0 秒片段、字幕缩放后不越界）；非法时输
 *  入框红框 + `aria-invalid`、对应按钮禁用，原因写进两框共用的
 *  #batch-msg（时长框的原因优先）；合法时清空提示、按钮恢复。
 *  输入时刷新；PUSH-107 起时间线变化时也刷新（见
 *  `refreshBatchValidationHints`），点按钮时的整批拒绝与原因
 *  提示保留不动。 */
function refreshBatchHints(): void {
  if (!timeline) return;
  const durInput = el<HTMLInputElement>("batch-duration-input");
  const scaleInput = el<HTMLInputElement>("batch-scale-input");
  const durErr = validateBatchDuration(Number(durInput.value));
  const scaleErr = validateBatchScale(timeline, Number(scaleInput.value));
  durInput.classList.toggle("invalid", durErr !== null);
  if (durErr !== null) durInput.setAttribute("aria-invalid", "true");
  else durInput.removeAttribute("aria-invalid");
  scaleInput.classList.toggle("invalid", scaleErr !== null);
  if (scaleErr !== null) scaleInput.setAttribute("aria-invalid", "true");
  else scaleInput.removeAttribute("aria-invalid");
  el("batch-msg").textContent = durErr ?? scaleErr ?? "";
  el<HTMLButtonElement>("batch-all-btn").disabled = durErr !== null;
  el<HTMLButtonElement>("batch-scale-btn").disabled = scaleErr !== null;
}

/** 刷新字幕平移输入框的即时校验提示（PUSH-106）：按当前输入值
 *  与时间线算前后两个方向（秒数须 > 0、平移后全部字幕仍在
 *  [0, 总时长] 内）；秒数本身非法或两个方向都不行时输入框红框
 *  + `aria-invalid`，原因写进 #subtitle-shift-msg（秒数非法时
 *  写秒数的原因，只一个方向不行时写该方向的原因，两个方向都
 *  不行时写前移的原因）；只一个方向不行时只禁用该方向的按钮。
 *  输入时刷新；PUSH-107 起时间线变化时也刷新（见
 *  `refreshBatchValidationHints`），点按钮时的整批拒绝与原因
 *  提示保留不动。 */
function refreshSubtitleShiftHints(): void {
  if (!timeline) return;
  const input = el<HTMLInputElement>("subtitle-shift-input");
  const secs = Number(input.value);
  const backErr = validateSubtitleShift(timeline, secs, -1);
  const fwdErr = validateSubtitleShift(timeline, secs, 1);
  const inputErr = backErr !== null && fwdErr !== null ? backErr : null;
  input.classList.toggle("invalid", inputErr !== null);
  if (inputErr !== null) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  el("subtitle-shift-msg").textContent = backErr ?? fwdErr ?? "";
  el<HTMLButtonElement>("shift-subtitles-back-btn").disabled = backErr !== null;
  el<HTMLButtonElement>("shift-subtitles-forward-btn").disabled = fwdErr !== null;
}

/** 批量条两处即时校验一起刷新（PUSH-107）：输入框的值在时间线
 *  换了之后可能变合法 / 变非法（例如缩放成功后同一倍数会让字
 *  幕越界、平移成功后同一秒数可能越界），只在 `input` 事件时
 *  刷新会留 stale 的提示与按钮状态。调用点：`renderMeta` 末尾
 *  （加载 / 换时间线、批量提交成功、撤销 / 重做等一切走
 *  `renderMeta` 的时间线变化）与三处行内输入的事件委托（片段
 *  时长、转场时长、字幕起止直接改时间线、不走 `renderMeta`）。
 *  只读输入框当前值、改提示位与按钮禁用，不重建输入行、不动
 *  焦点；提交函数与后端规则零改动。 */
function refreshBatchValidationHints(): void {
  refreshBatchHints();
  refreshSubtitleShiftHints();
}

function updateTotal(): void {
  if (!timeline) return;
  el("total-duration").textContent = formatSecs(totalDuration(timeline));
}

// ---------- 撤销 / 重做（快照栈） ----------

/** 深拷贝当前时间线（快照用；timeline 只有纯数据，JSON 往返足够）。 */
function snapshotTimeline(): Timeline | null {
  return timeline ? (JSON.parse(JSON.stringify(timeline)) as Timeline) : null;
}

/** 把一份快照压入撤销栈并清空重做栈（新操作使重做失效）。 */
function pushUndoSnapshot(snap: Timeline): void {
  undoStack.push(JSON.parse(JSON.stringify(snap)) as Timeline);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

/** 在一次时间线 mutation 之前调用：把改前状态压栈。
 *  调用方须先完成全部合法性校验——被拒绝的操作不进栈。 */
function pushUndo(): void {
  const snap = snapshotTimeline();
  if (snap) pushUndoSnapshot(snap);
}

/** 刷新撤销 / 重做按钮的置灰状态：无时间线或栈空时禁用。
 *  core 接管时按后端返回的 can_undo / can_redo，否则按本地
 *  快照栈。直接读 DOM 而不用 el()：加载新时间线前也可能被调用。 */
function updateUndoButtons(): void {
  const undoBtn = document.getElementById("undo-btn") as HTMLButtonElement | null;
  const redoBtn = document.getElementById("redo-btn") as HTMLButtonElement | null;
  const canUndo = coreHistoryReady ? coreCanUndo : undoStack.length > 0;
  const canRedo = coreHistoryReady ? coreCanRedo : redoStack.length > 0;
  if (undoBtn) undoBtn.disabled = !timeline || !canUndo;
  if (redoBtn) redoBtn.disabled = !timeline || !canRedo;
}

/** 把后端 HistoryState 接成当前时间线并全量重绘（applySnapshot 的
 *  后端版：时间线以 core 返回的为准，撤销按钮按 core 的
 *  can_undo / can_redo 置灰）。 */
function applyHistoryState(state: HistoryState): void {
  coreCanUndo = state.can_undo;
  coreCanRedo = state.can_redo;
  applySnapshot(state.timeline);
  updateUndoButtons();
}

/** 把当前时间线载入后端 History（加载新时间线时调用）：
 *  成功则 core 接管此后全部 mutation，失败（浏览器预览）
 *  则沿用本地快照栈。任务进串行队列，执行时重读当前时间线，
 *  所以加载后立刻又改了时间线也不会把旧版本载进去。 */
async function syncCoreHistory(): Promise<void> {
  const gen = timelineGeneration;
  await queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return;
    const current = timeline;
    if (!current) {
      coreHistoryReady = false;
      updateUndoButtons();
      return;
    }
    const state = await callTauri<HistoryState>("init_timeline_history", {
      json: serializeTimeline(current),
    });
    if (gen !== timelineGeneration) return;
    if (state) {
      coreHistoryReady = true;
      coreCanUndo = state.can_undo;
      coreCanRedo = state.can_redo;
    } else {
      coreHistoryReady = false;
    }
    updateUndoButtons();
  });
}

/** 一个 core 命令的发送结果：applied（后端已提交，前端已接管
 *  返回的状态）、fallback（Tauri 不可用，调用方走本地降级）、
 *  rejected（后端拒绝，本地一个字都没改）、stale（发送期间用户
 *  已加载新时间线，本次操作作废、什么都不做）。 */
type CommandOutcome =
  | { status: "applied" }
  | { status: "fallback" }
  | { status: "rejected"; error: string }
  | { status: "stale" };

/** 把一个 core 命令发给后端 History。成功时接管返回的状态；
 *  Tauri 不可用时回落本地（并把 core 接管标记清掉）；后端拒
 *  绝时不改本地，原因交给调用方显示。 */
async function applyTimelineCommand(command: unknown): Promise<CommandOutcome> {
  if (!coreHistoryReady || !timeline) return { status: "fallback" };
  const gen = timelineGeneration;
  return queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return { status: "stale" } as CommandOutcome;
    const res = await callTauriChecked<HistoryState>("apply_timeline_command", {
      command: JSON.stringify(command),
    });
    if (gen !== timelineGeneration) return { status: "stale" } as CommandOutcome;
    if (res.ok) {
      applyHistoryState(res.value);
      return { status: "applied" } as CommandOutcome;
    }
    if (res.error === "Tauri 不可用") {
      coreHistoryReady = false;
      updateUndoButtons();
      return { status: "fallback" } as CommandOutcome;
    }
    return { status: "rejected", error: res.error } as CommandOutcome;
  });
}

/** 后端拒绝一次编辑时，把原因写进加载卡的状态行（通用提示位，
 *  调用方不再本地改时间线）。 */
function showEditRejection(error: string): void {
  el("load-msg").textContent = `操作被拒绝：${error}`;
}

/** 把一份快照恢复为当前时间线并全量重绘（撤销 / 重做共用）。
 *  校验与渲染规划结果随时间线失效，先清空再走防抖重校验。 */
function applySnapshot(next: Timeline): void {
  timeline = JSON.parse(JSON.stringify(next)) as Timeline;
  validation = null;
  planArgv = null;
  planError = null;
  renderResult = null;
  renderError = null;
  renderRunning = false;
  stopPreview();
  renderMeta();
  renderClips();
  renderSubtitles();
  renderTrack();
  renderBgmPicker();
  renderValidation();
  renderPlan();
  renderRenderResult();
  updateRenderButton();
  scheduleValidation();
}

/** 调一个无参后端历史命令（timeline_undo / timeline_redo）：
 *  进串行队列，代际变化时结果作废；返回后端状态或失败原因。 */
async function runHistoryCommand(
  cmd: string,
): Promise<
  | { status: "ok"; state: HistoryState }
  | { status: "fallback" }
  | { status: "rejected"; error: string }
  | { status: "stale" }
> {
  const gen = timelineGeneration;
  return queueHistoryTask(async () => {
    if (gen !== timelineGeneration) return { status: "stale" } as const;
    const res = await callTauriChecked<HistoryState>(cmd, {});
    if (gen !== timelineGeneration) return { status: "stale" } as const;
    if (res.ok) return { status: "ok", state: res.value } as const;
    if (res.error === "Tauri 不可用") {
      coreHistoryReady = false;
      updateUndoButtons();
      return { status: "fallback" } as const;
    }
    return { status: "rejected", error: res.error } as const;
  });
}

async function undoTimeline(): Promise<void> {
  if (!timeline) return;
  if (coreHistoryReady) {
    const outcome = await runHistoryCommand("timeline_undo");
    if (outcome.status === "ok") applyHistoryState(outcome.state);
    return;
  }
  if (undoStack.length === 0) return;
  const current = snapshotTimeline();
  const prev = undoStack.pop() as Timeline;
  if (current) {
    redoStack.push(current);
    if (redoStack.length > UNDO_LIMIT) redoStack.shift();
  }
  applySnapshot(prev);
  updateUndoButtons();
}

async function redoTimeline(): Promise<void> {
  if (!timeline) return;
  if (coreHistoryReady) {
    const outcome = await runHistoryCommand("timeline_redo");
    if (outcome.status === "ok") applyHistoryState(outcome.state);
    return;
  }
  if (redoStack.length === 0) return;
  const current = snapshotTimeline();
  const next = redoStack.pop() as Timeline;
  if (current) undoStack.push(current);
  applySnapshot(next);
  updateUndoButtons();
}

/** 比较改前快照与当前时间线，生成能表达这组改动的 core 命令：
 *  行内输入一次只改一个字段，这里按字段逐个比对（标题 / 比例 /
 *  帧率 / 片段时长与字幕 / 转场时长与类型 / 字幕起止与文本 /
 *  BGM 音量）。结构变化（片段 / 字幕 / 转场增减、BGM 换曲）
 *  是离散操作、不走行内输入，出现时返回 null——调用方改走重建历史。 */
function diffTimelineCommands(before: Timeline, after: Timeline): unknown[] | null {
  if (
    before.clips.length !== after.clips.length ||
    before.transitions.length !== after.transitions.length ||
    before.subtitles.length !== after.subtitles.length ||
    (before.bgm?.src ?? null) !== (after.bgm?.src ?? null)
  ) {
    return null;
  }
  const commands: unknown[] = [];
  if (before.title !== after.title) {
    commands.push({ op: "set_title", title: after.title });
  }
  if (before.aspect !== after.aspect) {
    commands.push({ op: "set_aspect", aspect: after.aspect });
  }
  if (before.fps !== after.fps) {
    commands.push({ op: "set_fps", fps: after.fps });
  }
  if (before.bgm && after.bgm && before.bgm.volume !== after.bgm.volume) {
    commands.push({ op: "set_bgm_volume", volume: after.bgm.volume });
  }
  before.clips.forEach((clip, i) => {
    const next = after.clips[i];
    if (clip.duration !== next.duration) {
      commands.push({ op: "set_clip_duration", index: i, duration: next.duration });
    }
    if ((clip.track ?? DEFAULT_TRACK_ID) !== (next.track ?? DEFAULT_TRACK_ID)) {
      commands.push({
        op: "move_clip_to_track",
        index: i,
        track: next.track ?? DEFAULT_TRACK_ID,
      });
    }
    if ((clip.caption ?? null) !== (next.caption ?? null)) {
      commands.push({
        op: "set_clip_caption",
        index: i,
        caption: next.caption ?? null,
      });
    }
  });
  before.transitions.forEach((tr, i) => {
    const next = after.transitions[i];
    // 发给后端的寻址：有边界的对按边界发
    // set_transition_duration / set_transition_type
    // （PUSH-101：由 id 对现算）；没有边界的休眠对按 id 对发
    // by-ids 命令（PUSH-102），行内输入也能改到它。
    const boundary = transitionBoundary(after, tr);
    if (boundary === undefined) {
      if (tr.duration !== next.duration) {
        commands.push({
          op: "set_transition_duration_by_ids",
          left: tr.left,
          right: tr.right,
          duration: next.duration,
        });
      }
      if (tr.type !== next.type) {
        commands.push({
          op: "set_transition_type_by_ids",
          left: tr.left,
          right: tr.right,
          type: next.type,
        });
      }
      return;
    }
    if (tr.duration !== next.duration) {
      commands.push({ op: "set_transition_duration", index: boundary, duration: next.duration });
    }
    if (tr.type !== next.type) {
      commands.push({ op: "set_transition_type", index: boundary, type: next.type });
    }
  });
  before.subtitles.forEach((sub, i) => {
    const next = after.subtitles[i];
    const patch: Record<string, unknown> = { op: "set_subtitle", index: i };
    let changed = false;
    if (sub.start !== next.start) {
      patch.start = next.start;
      changed = true;
    }
    if (sub.end !== next.end) {
      patch.end = next.end;
      changed = true;
    }
    if (sub.text !== next.text) {
      patch.text = next.text;
      changed = true;
    }
    if (changed) commands.push(patch);
  });
  return commands;
}

/** 行内输入的编辑收尾：聚焦时拍的快照若与当前时间线不同，
 *  说明这次编辑真改了东西。core 接管时把差量发成命令（单个
 *  命令或 Batch），成功后以后端返回的时间线为准；被拒时把本地
 *  改回改前快照并提示原因；Tauri 不可用时回落本地快照栈；差量
 *  无法表达成命令时（结构变了）以后端重建历史为准。 */
async function commitPendingEdit(): Promise<void> {
  if (!pendingEditSnapshot || !timeline) {
    pendingEditSnapshot = null;
    return;
  }
  const before = pendingEditSnapshot;
  pendingEditSnapshot = null;
  if (JSON.stringify(before) === JSON.stringify(timeline)) return;
  // PUSH-103：行内改的转场时长若非法（> 0 且 < 相邻两片），失焦时
  // 不提交、直接恢复改前值并提示——与后端拒绝的回滚模式一致
  // （不发命令；浏览器预览与 Tauri 接管都走这里）。
  const badDuration = findInvalidChangedTransitionDuration(before, timeline);
  if (badDuration) {
    showEditRejection(badDuration);
    applySnapshot(before);
    return;
  }
  // PUSH-105：行内改的片段时长 / 字幕起止若非法，失焦时不提交、
  // 直接恢复改前值并提示——与上面转场时长的失焦回滚同一模式
  // （不发命令；浏览器预览与 Tauri 接管都走这里）。
  const badClipDuration = findInvalidChangedClipDuration(before, timeline);
  if (badClipDuration) {
    showEditRejection(badClipDuration);
    applySnapshot(before);
    return;
  }
  const badSubtitleRange = findInvalidChangedSubtitleRange(before, timeline);
  if (badSubtitleRange) {
    showEditRejection(badSubtitleRange);
    applySnapshot(before);
    return;
  }
  const commands = diffTimelineCommands(before, timeline);
  if (!coreHistoryReady) {
    pushUndoSnapshot(before);
    return;
  }
  if (commands === null || commands.length === 0) {
    await syncCoreHistory();
    return;
  }
  const command = commands.length === 1 ? commands[0] : { op: "batch", commands };
  const outcome = await applyTimelineCommand(command);
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "fallback") {
    pushUndoSnapshot(before);
    return;
  }
  // 被拒：本地改回改前快照（行内输入已实时改了本地时间线），
  // 提示后端原因，并重绘输入框回到改前值。
  showEditRejection(outcome.error);
  applySnapshot(before);
}

function renderClips(): void {
  if (!timeline) return;
  const body = el("clip-rows");
  const clips = timeline.clips;
  if (clips.length === 0) {
    body.innerHTML = `<tr><td colspan="6" class="empty">暂无片段</td></tr>`;
    return;
  }
  body.innerHTML = clips
    .map(
      (c, i) => `<tr>
        <td>${i + 1}</td>
        <td><span class="src" title="${esc(c.src)}">${esc(fileNameOf(c.src))}</span></td>
        <td><input type="number" min="0.1" step="0.001" value="${formatSecsNum(c.duration)}"
             data-clip="${i}" data-field="duration" aria-label="片段 ${i + 1} 时长" /> <span class="field-hint"></span></td>
        <td><select data-clip-track="${i}" aria-label="片段 ${i + 1} 轨道">${trackOptions(c.track ?? DEFAULT_TRACK_ID)}</select></td>
        <td><input type="text" value="${esc(c.caption ?? "")}"
             data-clip="${i}" data-field="caption" placeholder="无字幕"
             aria-label="片段 ${i + 1} 字幕" /></td>
        <td><button type="button" class="mini" data-move-clip="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="片段 ${i + 1} 上移">↑</button> <button type="button" class="mini" data-move-clip="${i}" data-dir="1" ${i === clips.length - 1 ? "disabled" : ""} aria-label="片段 ${i + 1} 下移">↓</button> <button type="button" class="mini" data-nudge-clip="${i}" data-step="${-nudgeStep}" ${c.duration <= nudgeStep ? "disabled" : ""} aria-label="片段 ${i + 1} 时长减 ${nudgeStep} 秒">−${nudgeStep}s</button> <button type="button" class="mini" data-nudge-clip="${i}" data-step="${nudgeStep}" ${c.duration >= 60 ? "disabled" : ""} aria-label="片段 ${i + 1} 时长加 ${nudgeStep} 秒">+${nudgeStep}s</button> <button type="button" class="mini" data-dup-clip="${i}" aria-label="复制片段 ${i + 1}">复制</button> <button type="button" class="mini" data-split-clip="${i}" aria-label="分割片段 ${i + 1}">分割</button> <button type="button" class="del" data-del-clip="${i}" aria-label="移除片段 ${i + 1}">移除</button></td>
      </tr>`,
    )
    .join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-105）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshClipDurationHints();
}

/** 片段行“轨道”下拉框的选项：每条轨道一项；片段落在未知轨道
 *  id 上时多渲染一项原值并选中，值不丢、校验会报错提示
 *  （与转场类型下拉框的未知值处理同一模式）。 */
function trackOptions(currentTrackId: string): string {
  if (!timeline) return "";
  const t = timeline;
  const known = t.tracks.some((tr) => tr.id === currentTrackId);
  const unknown = !known
    ? `<option value="${esc(currentTrackId)}" selected>未知轨道：${esc(currentTrackId)}</option>`
    : "";
  return (
    unknown +
    t.tracks
      .map(
        (tr) =>
          `<option value="${esc(tr.id)}"${tr.id === currentTrackId ? " selected" : ""}>${esc(trackLabel(t, tr))}</option>`,
      )
      .join("")
  );
}

function renderSubtitles(): void {
  if (!timeline) return;
  const box = el("subtitle-rows");
  if (timeline.subtitles.length === 0) {
    box.innerHTML = `<p class="empty">暂无字幕，可点击下方按钮添加。</p>`;
    return;
  }
  box.innerHTML = timeline.subtitles
    .map(
      (s, i) => `<div class="sub-row">
        <span>${i + 1}.</span>
        <input type="number" min="0" step="0.001" value="${formatSecsNum(s.start)}"
          data-sub="${i}" data-field="start" aria-label="字幕 ${i + 1} 开始时间" /> —
        <input type="number" min="0" step="0.001" value="${formatSecsNum(s.end)}"
          data-sub="${i}" data-field="end" aria-label="字幕 ${i + 1} 结束时间" />
        <span class="field-hint"></span>
        <input type="text" value="${esc(s.text)}"
          data-sub="${i}" data-field="text" placeholder="字幕文本"
          aria-label="字幕 ${i + 1} 文本" />
        <button type="button" class="del" data-del-sub="${i}">删除</button>
      </div>`,
    )
    .join("");
  // 重建后按当前输入值刷一次即时校验提示（PUSH-105）：已填非法值
  // 的行一出现就有红框 + 提示，不用等下一次输入。
  refreshSubtitleRangeHints();
}

// ---------- 背景音乐选择（音乐库） ----------

/** 当前 BGM 是否为音乐库曲目，是则返回文件名，否则返回 null。 */
function currentBgmFile(): string | null {
  const src = timeline?.bgm?.src ?? "";
  const base = fileNameOf(src);
  return BUNDLED_TRACKS.some((t) => t.file === base) ? base : null;
}

function renderBgmPicker(): void {
  const box = el("bgm-tracks");
  const current = currentBgmFile();
  box.innerHTML = BUNDLED_TRACKS.map((t) => {
    const selected = current === t.file;
    return `<div class="bgm-track${selected ? " selected" : ""}">
      <button type="button" data-bgm-track="${t.file}" aria-pressed="${selected}">
        ${selected ? "✓ 已选 · " : ""}${esc(t.title)}
      </button>
      <span class="hint">${esc(t.artist)} · ${esc(t.license)} · ${t.durationLabel}</span>
    </div>`;
  }).join("");
  const controls = el("bgm-controls");
  const attribution = el("bgm-attribution");
  if (timeline?.bgm) {
    controls.hidden = false;
    el<HTMLInputElement>("bgm-volume-input").value = String(timeline.bgm.volume);
    const track = BUNDLED_TRACKS.find((t) => t.file === current);
    attribution.textContent = track?.attribution
      ? `署名（用在视频里时保留这行）：${track.attribution}`
      : track
        ? `${track.license}曲目，无需署名。`
        : `当前 BGM 不是音乐库曲目：${fileNameOf(timeline.bgm.src)}`;
  } else {
    controls.hidden = true;
    attribution.textContent = "";
  }
  el("bgm-msg").textContent = bgmMsg ?? "";
}

/** 选一首音乐库曲目作 BGM。
 *
 * Tauri 应用内：调 resolve_bundled_music 命令解析打包资源的绝对
 * 路径（后端只接受白名单里的 8 个文件名），失败时显示后端错误
 * 原文，不静默回退。浏览器预览下没有 Tauri 命令，src 写相对路径
 * `assets/music/<file>` 仅作选择演示，渲染仍需在 Tauri 应用内做。
 * 选完更新信息区并自动重校验。 */
async function selectBgmTrack(file: string): Promise<void> {
  if (!timeline) return;
  bgmMsg = null;
  const volume = timeline.bgm?.volume ?? 0.8;
  if (hasTauriInternals()) {
    const resolved = await callTauriChecked<string>("resolve_bundled_music", { file });
    updateTauriBadge();
    if (!resolved.ok) {
      bgmMsg = `设置 BGM 失败：${resolved.error}`;
      renderBgmPicker();
      return;
    }
    // 同一曲目重复点选不产生新撤销步。
    if (!timeline.bgm || timeline.bgm.src !== resolved.value) {
      const outcome = await applyTimelineCommand({
        op: "set_bgm",
        src: resolved.value,
        volume,
      });
      if (outcome.status === "applied" || outcome.status === "stale") {
        renderMeta();
        renderBgmPicker();
        scheduleValidation();
        return;
      }
      if (outcome.status === "rejected") {
        bgmMsg = `设置 BGM 失败：${outcome.error}`;
        renderBgmPicker();
        return;
      }
      pushUndo();
    }
    timeline.bgm = { src: resolved.value, volume };
  } else {
    if (!timeline.bgm || timeline.bgm.src !== `assets/music/${file}`) pushUndo();
    timeline.bgm = { src: `assets/music/${file}`, volume };
    bgmMsg =
      "浏览器预览模式：BGM 路径为相对路径，仅作选择演示；在 Tauri 应用内选择时会解析为打包资源的绝对路径，渲染才用得到。";
  }
  renderMeta();
  renderBgmPicker();
  scheduleValidation();
}

// ---------- 时间轴轨道（拖拽改时长） ----------

function renderTrack(): void {
  const track = el("track");
  const t = timeline;
  if (!t) {
    track.innerHTML = "";
    return;
  }
  // 片段按 track 分组；轨道按 tracks 顺序各成一行，未知轨道 id
  // 的片段单独成行（校验会报错，这里不丢显示）。
  const byTrack = new Map<string, number[]>();
  t.clips.forEach((c, i) => {
    const id = c.track ?? DEFAULT_TRACK_ID;
    const list = byTrack.get(id) ?? [];
    list.push(i);
    byTrack.set(id, list);
  });
  const lanes: {
    id: string;
    head: string;
    indices: number[];
    isMain: boolean;
    known: boolean;
  }[] = t.tracks.map((tr) => ({
    id: tr.id,
    head: trackLabel(t, tr),
    indices: byTrack.get(tr.id) ?? [],
    isMain: tr.id === mainTrackId(t),
    known: true,
  }));
  for (const [id, indices] of byTrack) {
    if (!t.tracks.some((tr) => tr.id === id)) {
      lanes.push({ id, head: `未知轨道 ${id}`, indices, isMain: false, known: false });
    }
  }
  track.innerHTML = lanes
    .map((lane) => {
      const parts: string[] = [];
      // 显式 start 的片段按窗口位置显示：窗口开始晚于上一窗口
      // 结束时，前面留出相应宽度的空白（转场标记仍画在两片段之间，
      // 空白画在标记之后）。顺序放置的片段窗口首尾相接，无空白。
      const windows = new Map(
        trackWindows(t, lane.id).map((w) => [w.index, w]),
      );
      let prevEndMs = 0;
      lane.indices.forEach((i, j) => {
        const c = t.clips[i];
        const w = Math.max(24, c.duration * PX_PER_SEC);
        const invalid = !Number.isFinite(c.duration) || c.duration <= 0;
        const cap = (c.caption ?? "").trim() || fileNameOf(c.src);
        const win = windows.get(i);
        if (win && win.startMs > prevEndMs) {
          const gapPx = ((win.startMs - prevEndMs) / 1000) * PX_PER_SEC;
          parts.push(`<div class="clip-gap" style="width:${gapPx}px"></div>`);
        }
        parts.push(
          `<div class="clip-block${invalid ? " invalid" : ""}" style="width:${w}px" data-track-clip="${i}" title="${esc(fileNameOf(c.src))}">` +
            `<span>${esc(cap)}</span>` +
            `<span class="clip-dur" data-track-dur="${i}">${formatSecsShort(c.duration)}</span>` +
            `<div class="clip-handle" data-handle="${i}" title="拖动改时长"></div>` +
            `</div>`,
        );
        if (win) prevEndMs = Math.max(prevEndMs, win.endMs);
        // 转场只画在同一轨道上全局相邻的两个片段之间
        // （按边界查转场，PUSH-96）。
        const next = lane.indices[j + 1];
        if (next === i + 1) {
          const tr = transitionAt(t, i);
          if (tr) {
            parts.push(
              `<div class="transition-mark" title="转场 ${esc(tr.type)}">${esc(tr.type)}<br>${formatSecsShort(tr.duration)}</div>`,
            );
          }
        }
      });
      const empty =
        parts.length === 0 ? `<div class="lane-empty">空轨道，把片段拖到这里</div>` : "";
      // 已知轨道的表头带改名 / 删除按钮；主轨没有删除按钮
      // （后端同样拒绝删主轨），未知轨道行不带操作按钮。
      const actions = !lane.known
        ? ""
        : `<button type="button" class="lane-btn" data-rename-track="${esc(lane.id)}" title="改名">✎</button>` +
          (lane.isMain
            ? ""
            : `<button type="button" class="lane-btn lane-del" data-delete-track="${esc(lane.id)}" title="删除轨道">✕</button>`);
      return `<div class="track-lane" data-lane="${esc(lane.id)}"><div class="track-lane-head"><span class="lane-name">${esc(lane.head)}</span>${actions}</div><div class="track-lane-clips">${parts.join("")}${empty}</div></div>`;
    })
    .join("");
}

/** 把第 index（0 起）个片段移到轨道 trackId：
 *  Tauri 应用内发 move_clip_to_track 命令走后端 History（可撤销；
 *  PUSH-101 起换轨不丢弃转场，涉及该片段的对休眠、移回同轨恢复）；
 *  浏览器预览下走本地快照栈，同样什么都不用做。
 *  移到当前轨道是无操作。 */
async function moveClipToTrack(index: number, trackId: string): Promise<void> {
  if (!timeline) return;
  const clip = timeline.clips[index];
  if (!clip) return;
  if ((clip.track ?? DEFAULT_TRACK_ID) === trackId) return;
  const outcome = await applyTimelineCommand({
    op: "move_clip_to_track",
    index,
    track: trackId,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderClips();
    renderTrack();
    return;
  }
  const t = timeline;
  if (!t.tracks.some((tr) => tr.id === trackId)) {
    showEditRejection(`轨道 ${trackId} 不存在。`);
    renderClips();
    renderTrack();
    return;
  }
  // 本地降级按后端同规则（PUSH-101）：换轨什么都不用做——转场
  // 按 id 对自动跟随，涉及该片段的对休眠、移回即恢复；不再拦住移动。
  pushUndo();
  clip.track = trackId;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 把第 index（0 起）个片段落点到轨道 trackId 的 startSecs 秒处：
 *  Tauri 应用内发 place_clip 命令走后端 History（可撤销；首选轨
 *  放不下时后端自动换同种空轨、都没有则新建一轨；带转场时后端
 *  拒绝；主轨也可落点，落下带显式 start）；浏览器预览下走本地
 *  同规则试放（simulatePlaceClip）。落点与原位置相同时无操作。 */
async function placeClip(
  index: number,
  trackId: string,
  startSecs: number,
): Promise<void> {
  if (!timeline) return;
  const clip = timeline.clips[index];
  if (!clip) return;
  const outcome = await applyTimelineCommand({
    op: "place_clip",
    index,
    track: trackId,
    start: startSecs,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderClips();
    renderTrack();
    return;
  }
  const sim = simulatePlaceClip(timeline, index, trackId, startSecs);
  if (!sim.ok) {
    showEditRejection(sim.error ?? "无法落点。");
    renderClips();
    renderTrack();
    return;
  }
  if (sim.noop) return;
  pushUndo();
  if (sim.newTrack) timeline.tracks.push(sim.newTrack);
  clip.track = sim.track as string;
  if (sim.start === null || sim.start === undefined) {
    delete clip.start;
  } else {
    clip.start = sim.start;
  }
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 新增一条指定类型的空轨道：Tauri 应用内发 add_track 命令
 *  走后端 History（id / 默认名由后端按最小未用序号编，可撤销）；
 *  浏览器预览下走本地降级，按 suggestTrack 的同规则算 id 与名。 */
async function addTrack(): Promise<void> {
  if (!timeline) return;
  const kind = (el<HTMLSelectElement>("add-track-kind").value || "video") as TrackKind;
  const outcome = await applyTimelineCommand({ op: "add_track", kind });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  const { id, name } = suggestTrack(timeline, kind);
  timeline.tracks.push({ id, kind, name, visible: true, muted: false });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 轨道改名：Tauri 应用内发 rename_track 命令走后端 History；
 *  浏览器预览下走本地降级。空名与改成现名时不发命令、不进栈。 */
async function renameTrack(trackId: string, name: string): Promise<void> {
  if (!timeline) return;
  const track = timeline.tracks.find((tr) => tr.id === trackId);
  if (!track) return;
  const trimmed = name.trim();
  if (!trimmed) {
    showEditRejection("轨道名不能为空。");
    renderTrack();
    return;
  }
  if (trimmed === ((track.name ?? "").trim() || track.id)) {
    renderTrack();
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "rename_track",
    track: trackId,
    name: trimmed,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTrack();
    return;
  }
  pushUndo();
  track.name = trimmed;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 把轨道名换成行内输入框：回车 / 失焦提交改名，Esc 取消。
 *  提交后重绘由 renameTrack 负责；取消时直接重绘还原。 */
function startRenameTrack(trackId: string, head: HTMLElement): void {
  const track = timeline?.tracks.find((tr) => tr.id === trackId);
  if (!track) return;
  const current = (track.name ?? "").trim() || track.id;
  head.innerHTML = `<input type="text" class="lane-rename-input" value="${esc(current)}" aria-label="轨道改名" maxlength="24">`;
  const input = head.querySelector("input") as HTMLInputElement;
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean): void => {
    if (done) return;
    done = true;
    if (commit) void renameTrack(trackId, input.value);
    else renderTrack();
  };
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    }
    if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
}

/** 删除一条轨道：Tauri 应用内发 delete_track 命令走后端 History；
 *  浏览器预览下走本地降级，守住后端同一条规则（主轨、有片段的
 *  轨道都删不掉）。删除成功后片段表的轨道下拉框也要重建。 */
async function deleteTrack(trackId: string): Promise<void> {
  if (!timeline) return;
  const outcome = await applyTimelineCommand({ op: "delete_track", track: trackId });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTrack();
    return;
  }
  if (trackId === mainTrackId(timeline)) {
    showEditRejection(`主轨 ${trackId} 不能删除。`);
    renderTrack();
    return;
  }
  if (timeline.clips.some((c) => (c.track ?? DEFAULT_TRACK_ID) === trackId)) {
    showEditRejection(`轨道 ${trackId} 上还有片段，请先移走。`);
    renderTrack();
    return;
  }
  pushUndo();
  timeline.tracks = timeline.tracks.filter((tr) => tr.id !== trackId);
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 指针纵坐标落在第几行轨道上（跨轨拖拽用；用各行矩形判断，
 *  不用 elementFromPoint——拖拽时指针捕获在片段块上）。 */
function laneIdAtPoint(clientY: number): string | null {
  const lanes = document.querySelectorAll("[data-lane]");
  for (const lane of lanes) {
    const rect = (lane as HTMLElement).getBoundingClientRect();
    if (clientY >= rect.top && clientY <= rect.bottom) {
      return (lane as HTMLElement).dataset.lane ?? null;
    }
  }
  return null;
}

function onMoveDragMove(e: PointerEvent): void {
  const state = moveDragState;
  if (!state || !timeline) return;
  state.lastX = e.clientX;
  state.lastY = e.clientY;
  const current = timeline.clips[state.index]?.track ?? DEFAULT_TRACK_ID;
  const target = laneIdAtPoint(e.clientY);
  state.targetTrack = target;
  // 只高亮“换了轨”的目标行，当前行不高亮。
  document.querySelectorAll("[data-lane]").forEach((lane) => {
    (lane as HTMLElement).classList.toggle(
      "drag-target",
      (lane as HTMLElement).dataset.lane === target && target !== current,
    );
  });
  updateDragGhost();
}

/** 落点拖拽的落点毫秒数（与 endMoveDrag 同规则：拖前窗口开始 +
 *  横向位移换算，不小于 0），幽灵块与松手落点共用这一算式。 */
function dropMsOf(state: NonNullable<typeof moveDragState>): number {
  return Math.max(
    0,
    state.startMs + Math.round(((state.lastX - state.startX) / PX_PER_SEC) * 1000),
  );
}

/** 移除拖拽幽灵块（松手、取消、点按无操作时调；renderTrack 重建
 *  innerHTML 时幽灵块作为子节点也一并消失，这里是显式兜底）。 */
function hideDragGhost(): void {
  document.querySelector(".drag-ghost")?.remove();
}

/** 按当前拖拽状态刷新幽灵块：只在会产生改动的落点上显示，位置
 *  与轨道取 simulatePlaceClip 的真实落点（含自动换轨）；落点被拒
 *  绝时在指针所在行显示红虚线块；无空轨、松手会新建一轨时在指针
 *  所在行显示点状边框块（文案带“· 新轨道”）；4px 以内的点按、
 *  无操作落点、指针移出轨道行时隐藏。 */
function updateDragGhost(): void {
  const state = moveDragState;
  if (!state || !timeline) {
    hideDragGhost();
    return;
  }
  const clip = timeline.clips[state.index];
  const target = state.targetTrack;
  if (!clip || !target) {
    hideDragGhost();
    return;
  }
  const currentTrack = clip.track ?? DEFAULT_TRACK_ID;
  const dx = state.lastX - state.startX;
  const dy = state.lastY - state.startY;
  // 4px 以内的点按不产生落点（与 endMoveDrag 同阈值），不显示幽灵块。
  if (Math.abs(dx) < 4 && Math.abs(dy) < 4 && target === currentTrack) {
    hideDragGhost();
    return;
  }
  const dropMs = dropMsOf(state);
  const sim = simulatePlaceClip(timeline, state.index, target, dropMs / 1000);
  if (sim.noop) {
    hideDragGhost();
    return;
  }
  // 落点被拒绝（带转场等）：在指针所在行、落点处显示红虚线块。
  // 没有空轨、松手会新建一轨：新轨在 DOM 里还不存在，同样在指针
  // 所在行显示，点状边框 + 文案后缀标明会新建轨道。
  const ghostLane = sim.ok && !sim.newTrack && sim.track ? sim.track : target;
  const ghostStartSecs = sim.ok && !sim.newTrack && sim.start != null ? sim.start : dropMs / 1000;
  const laneClips = document.querySelector(
    `[data-lane="${ghostLane}"] .track-lane-clips`,
  ) as HTMLElement | null;
  if (!laneClips) {
    hideDragGhost();
    return;
  }
  let ghost = document.querySelector(".drag-ghost") as HTMLElement | null;
  if (!ghost) {
    ghost = document.createElement("div");
    ghost.className = "drag-ghost";
  }
  const cap = (clip.caption ?? "").trim() || fileNameOf(clip.src);
  ghost.textContent = `${cap} · ${formatSecsShort(clip.duration)}${sim.ok && sim.newTrack ? " · 新轨道" : ""}`;
  ghost.title = sim.ok
    ? sim.newTrack
      ? "松手后新建轨道并落到这里"
      : `松手后落到 ${ghostLane} 的 ${formatSecsShort(ghostStartSecs)} 处`
    : (sim.error ?? "该落点会被拒绝");
  ghost.classList.toggle("ghost-invalid", !sim.ok);
  ghost.classList.toggle("ghost-new-track", Boolean(sim.ok && sim.newTrack));
  // 幽灵块横坐标：落点在目标轨道渲染刻度上的精确位置——落点成功
  // 时在模拟出的落点后时间线上按 laneClipLeftX 算（被拖片段已换
  // 轨 / 改 start，幽灵块左缘与松手后片段块左缘一致）；没有空轨、
  // 松手会新建一轨时新轨是空轨，时间直接按 48px/s 算；落点被拒绝
  // 时在指针所在行的当前布局里按 laneTimeToX 算。三种都计入了转
  // 场标记 30px 宽与空白段，PUSH-109 前的 秒数 × 48 近似在带转场
  // 的轨道上每过一个标记偏左 30px。
  let ghostLeftPx: number;
  if (sim.ok && sim.newTrack) {
    ghostLeftPx = ghostStartSecs * PX_PER_SEC;
  } else if (sim.ok) {
    const simTimeline = JSON.parse(JSON.stringify(timeline)) as Timeline;
    simTimeline.clips[state.index].track = ghostLane;
    simTimeline.clips[state.index].start = sim.start ?? null;
    ghostLeftPx = laneClipLeftX(simTimeline, ghostLane, state.index);
  } else {
    ghostLeftPx = laneTimeToX(timeline, target, dropMs / 1000);
  }
  ghost.style.left = `${ghostLeftPx}px`;
  ghost.style.width = `${Math.max(24, clip.duration * PX_PER_SEC)}px`;
  if (ghost.parentElement !== laneClips) laneClips.appendChild(ghost);
}

async function endMoveDrag(): Promise<void> {
  const state = moveDragState;
  if (!state) return;
  moveDragState = null;
  hideDragGhost();
  document.querySelectorAll("[data-lane]").forEach((lane) => {
    (lane as HTMLElement).classList.remove("drag-target");
  });
  if (!state.targetTrack) return;
  const clip = timeline?.clips[state.index];
  if (!clip) return;
  const currentTrack = clip.track ?? DEFAULT_TRACK_ID;
  // 4px 以内的点按不产生落点（防手抖误拖）；只上下换行、横向
  // 没动时落点就是原窗口开始，place_clip 会自己判断是否无操作。
  const dx = state.lastX - state.startX;
  const dy = state.lastY - state.startY;
  if (
    Math.abs(dx) < 4 &&
    Math.abs(dy) < 4 &&
    state.targetTrack === currentTrack
  ) {
    return;
  }
  // 落点 = 拖前窗口开始 + 横向位移（毫秒取整，不小于 0）；
  // 纵向只定目标轨道。落点按位移算，不按指针绝对 x 算——转场标
  // 记占 30px 宽只影响轨道上的渲染刻度（幽灵块按 laneClipLeftX /
  // laneTimeToX 精确换算，见 updateDragGhost），不影响落点时间。
  const dropMs = dropMsOf(state);
  await placeClip(state.index, state.targetTrack, dropMs / 1000);
}

function onDragMove(e: PointerEvent): void {
  if (!dragState || !timeline) return;
  const clip = timeline.clips[dragState.index];
  if (!clip) return;
  const raw = dragState.startDuration + (e.clientX - dragState.startX) / PX_PER_SEC;
  const next = Math.min(60, Math.max(0.1, Math.round(raw * 1000) / 1000));
  clip.duration = next;
  // 拖动中只改 DOM，不重建轨道，避免打断 pointer capture。
  const block = document.querySelector(
    `[data-track-clip="${dragState.index}"]`,
  ) as HTMLElement | null;
  if (block) block.style.width = `${Math.max(24, next * PX_PER_SEC)}px`;
  const dur = document.querySelector(`[data-track-dur="${dragState.index}"]`);
  if (dur) dur.textContent = formatSecsShort(next);
  const input = document.querySelector(
    `input[data-clip="${dragState.index}"][data-field="duration"]`,
  ) as HTMLInputElement | null;
  if (input) input.value = String(next);
  updateTotal();
}

async function endDrag(): Promise<void> {
  if (!dragState) return;
  // 拖拽改了时长才进栈：只点住没拖动不产生撤销步。
  const index = dragState.index;
  const startDuration = dragState.startDuration;
  const finalDuration = timeline?.clips[index]?.duration;
  const changed = finalDuration !== undefined && finalDuration !== startDuration;
  const snap = dragSnapshot;
  dragState = null;
  dragSnapshot = null;
  if (!changed || finalDuration === undefined) {
    renderClips();
    renderMeta();
    scheduleValidation();
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "set_clip_duration",
    index,
    duration: finalDuration,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    // 拖动中已实时改了本地时长：被拒时改回拖前值。
    if (timeline?.clips[index]) timeline.clips[index].duration = startDuration;
    renderClips();
    renderMeta();
    scheduleValidation();
    return;
  }
  if (snap) pushUndoSnapshot(snap);
  renderClips();
  renderMeta();
  scheduleValidation();
}

// ---------- 波形（Web Audio API 本地解码） ----------

function drawWaveform(peaks: number[], label: string, isPlaceholder: boolean): void {
  const canvas = el<HTMLCanvasElement>("wave-canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const barW = w / peaks.length;
  ctx.fillStyle = isPlaceholder ? "#565863" : "#5aa2ff";
  peaks.forEach((p, i) => {
    const barH = Math.max(2, p * (h - 8));
    ctx.fillRect(i * barW + 1, (h - barH) / 2, Math.max(1, barW - 2), barH);
  });
  el("wave-status").textContent =
    label + (isPlaceholder ? "（占位波形，未成功解码音频）" : "");
}

function drawPlaceholderWaveform(label: string): void {
  // 确定性占位条：解码失败或未加载时显示，不阻塞界面。
  const peaks = Array.from(
    { length: 160 },
    (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 0.35)) + 0.15 * Math.abs(Math.sin(i * 0.11)),
  );
  drawWaveform(peaks, label, true);
}

async function decodeAndDraw(buf: ArrayBuffer, label: string): Promise<void> {
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const audio = await audioCtx.decodeAudioData(buf);
    const channel = audio.getChannelData(0);
    const buckets = 160;
    const peaks: number[] = [];
    const step = Math.max(1, Math.floor(channel.length / buckets));
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const start = i * step;
      for (let j = 0; j < step; j += 8) {
        const v = Math.abs(channel[start + j] ?? 0);
        if (v > max) max = v;
      }
      peaks.push(Math.min(1, max));
    }
    drawWaveform(peaks, `${label} · ${formatSecsNum(audio.duration)} 秒 · ${audio.sampleRate} Hz`, false);
  } catch {
    drawPlaceholderWaveform(`${label}：无法解码该音频`);
  } finally {
    if (audioCtx) void audioCtx.close();
  }
}

async function runWaveformFromBgm(): Promise<void> {
  const bgm = timeline?.bgm;
  if (!bgm) {
    el("wave-status").textContent = "当前时间线没有 BGM，请自选一个音频文件。";
    return;
  }
  const src = bgm.src;
  if (!hasTauriInternals()) {
    // 浏览器预览模式：音乐库曲目由 Vite 开发 / 预览服务器在
    // /music/<file> 下提供（见 vite.config.ts），可直接取来解码；
    // 其他本地路径浏览器读不到，只能自选音频文件。
    const file = fileNameOf(src);
    if (BUNDLED_TRACKS.some((t) => t.file === file)) {
      try {
        const res = await fetch(`/music/${file}`);
        if (!res.ok) throw new Error(`读取失败：${res.status}`);
        await decodeAndDraw(await res.arrayBuffer(), `BGM：${file}`);
      } catch {
        drawPlaceholderWaveform(`BGM：${file} 无法读取或解码`);
      }
      return;
    }
    el("wave-status").textContent = "浏览器预览模式读不到本地 BGM 路径，请自选音频文件。";
    return;
  }
  try {
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    const url = convertFileSrc(src);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`读取失败：${res.status}`);
    await decodeAndDraw(await res.arrayBuffer(), `BGM：${fileNameOf(src)}`);
  } catch {
    drawPlaceholderWaveform(`BGM：${fileNameOf(src)} 无法读取或解码`);
  }
  updateTauriBadge();
}

// ---------- 预览播放（按顺序粗看，不含精确转场） ----------

function isVideoSrc(src: string): boolean {
  return /\.(mp4|webm|mov|mkv|m4v)$/i.test(src);
}

/** 本地路径转 webview 可播的 asset URL；浏览器预览下原样返回。 */
async function resolveAssetSrc(src: string): Promise<string> {
  if (!hasTauriInternals()) return src;
  try {
    const { convertFileSrc } = await import("@tauri-apps/api/core");
    return convertFileSrc(src);
  } catch {
    return src;
  }
}

function stopPreview(): void {
  previewPlaying = false;
  window.clearTimeout(previewTimer);
  previewTimer = undefined;
  const video = el<HTMLVideoElement>("preview-video");
  video.pause();
  video.removeAttribute("src");
  video.load();
  el<HTMLButtonElement>("preview-play-btn").disabled = false;
  el<HTMLButtonElement>("preview-stop-btn").disabled = true;
  el("preview-status").textContent = previewIndex > 0 ? "预览已停止" : "未开始预览";
}

async function playPreview(): Promise<void> {
  if (!timeline || timeline.clips.length === 0 || previewPlaying) return;
  previewPlaying = true;
  previewIndex = 0;
  el<HTMLButtonElement>("preview-play-btn").disabled = true;
  el<HTMLButtonElement>("preview-stop-btn").disabled = false;
  await showPreviewClip(0);
}

async function showPreviewClip(index: number): Promise<void> {
  if (!timeline || !previewPlaying) return;
  if (index >= timeline.clips.length) {
    stopPreview();
    el("preview-status").textContent = "预览播放完毕（顺序粗看，不含精确转场）。";
    return;
  }
  previewIndex = index;
  const clip = timeline.clips[index];
  const stage = el("preview-stage");
  stage.classList.toggle("wide", timeline.aspect === "16:9");
  const img = el<HTMLImageElement>("preview-img");
  const video = el<HTMLVideoElement>("preview-video");
  const durMs = Math.max(100, clip.duration * 1000);
  const label = `第 ${index + 1}/${timeline.clips.length} 片段 · ${(clip.caption ?? "").trim() || fileNameOf(clip.src)} · ${formatSecs(clip.duration)}`;
  el("preview-status").textContent = `正在预览：${label}`;
  const url = await resolveAssetSrc(clip.src);
  window.clearTimeout(previewTimer);
  previewTimer = undefined;
  if (isVideoSrc(clip.src)) {
    img.hidden = true;
    video.hidden = false;
    video.src = url;
    try {
      await video.play();
    } catch {
      // 播不出来也继续按时长推进，不阻塞预览。
    }
  } else {
    video.pause();
    video.hidden = true;
    img.hidden = false;
    img.src = url;
  }
  previewTimer = window.setTimeout(() => void showPreviewClip(index + 1), durMs);
}

function renderValidation(): void {
  const box = el("validate-result");
  const source = el("validate-source");
  if (!validation) {
    box.innerHTML = "";
    source.textContent = "";
    return;
  }
  source.textContent =
    tauriAvailable === false
      ? "浏览器预览模式：Tauri 命令不可用，以下为本地同规则校验结果"
      : "由 Tauri 命令 validate_timeline 校验";
  if (validation.ok) {
    box.innerHTML = `
      <div class="status-ok">✓ 校验通过 · 总时长 ${formatSecs(validation.total_duration_secs)}</div>
      <ul class="shots">${validation.shot_list.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`;
  } else {
    box.innerHTML = `
      <div class="status-bad">✗ 校验未通过</div>
      <ul class="errors">${validation.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;
  }
}

function renderPlan(): void {
  const box = el("plan-result");
  if (planError) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(planError)}</div>`;
    return;
  }
  if (!planArgv) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <p class="note">ffmpeg 参数预览（只读，不执行）：</p>
    <pre class="plan">ffmpeg ${planArgv.map(shellQuote).join(" ")}</pre>`;
  updateRenderButton();
}

/** 确认按钮只在“校验通过 + 已生成参数预览 + Tauri 可用”时启用。 */
function updateRenderButton(): void {
  const btn = el<HTMLButtonElement>("render-btn");
  const hint = el("render-hint");
  if (!timeline) {
    btn.disabled = true;
    hint.textContent = "";
    return;
  }
  if (tauriAvailable === false) {
    btn.disabled = true;
    hint.textContent = "浏览器预览模式：渲染需在 Tauri 应用内运行。";
    return;
  }
  if (renderRunning) {
    btn.disabled = true;
    hint.textContent = "渲染进行中…";
    return;
  }
  if (!validation?.ok) {
    btn.disabled = true;
    hint.textContent = "请先让上方校验通过。";
    return;
  }
  if (!planArgv) {
    btn.disabled = true;
    hint.textContent = "请先点上方「生成 ffmpeg 参数预览」。";
    return;
  }
  btn.disabled = false;
  hint.textContent = `将输出到 ${outputName}，点按钮即执行。`;
}

function renderRenderResult(): void {
  const box = el("render-result");
  if (renderError) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(renderError)}</div>`;
    return;
  }
  if (renderRunning) {
    box.innerHTML = `<div class="note">渲染进行中，请稍候…</div>`;
    return;
  }
  if (!renderResult) {
    box.innerHTML = "";
    return;
  }
  const r = renderResult;
  if (r.success) {
    box.innerHTML = `
      <div class="status-ok">✓ 渲染成功 · ffprobe 校验通过</div>
      <ul class="shots">
        <li>输出：${esc(r.output)}</li>
        <li>时长：${formatSecs(r.duration_secs)}</li>
        <li>分辨率：${r.width ?? "—"}×${r.height ?? "—"}</li>
        <li>音频轨：${r.has_audio ? "有" : "无"}</li>
        <li>ffmpeg 返回码：${r.ffmpeg_exit_code ?? "—"}</li>
      </ul>`;
  } else {
    box.innerHTML = `
      <div class="status-bad">✗ 渲染失败</div>
      <ul class="errors"><li>${esc(r.error ?? "未知错误")}</li></ul>`;
  }
}

/** 按扩展名判断本地路径的媒体类型，与后端
 *  `MediaKind::from_path` 用同一份扩展名表；对不上时
 *  返回 unknown，调用方不给“加到时间线”按钮。 */
function kindOfPath(path: string): "video" | "image" | "audio" | "unknown" {
  const lower = path.toLowerCase();
  if (/\.(mp4|mov|mkv|webm)$/.test(lower)) return "video";
  if (/\.(png|jpg|jpeg|webp|gif)$/.test(lower)) return "image";
  if (/\.(mp3|wav|aac|flac|ogg|m4a)$/.test(lower)) return "audio";
  return "unknown";
}

/** 把一个素材追加为当前时间线的最后一个片段，返回给用户
 *  看的提示。未加载时间线时不静默失败；音频与 unknown 类型
 *  不给片段（音频请用作 BGM），同样返回提示而不是猜时长。
 *  成功后刷新片段表、总时长与轨道，并触发重校验。 */
async function addClipToTimeline(
  src: string,
  kind: "video" | "image" | "audio" | "unknown",
  probe: unknown,
): Promise<string> {
  if (!timeline) return "请先加载或新建一个时间线，再把素材加进来。";
  const duration = defaultClipDuration(kind, probe);
  if (duration === null) {
    return kind === "audio"
      ? "音频素材请用作 BGM，不能直接加为视频片段。"
      : "无法识别该文件类型，暂不能加到时间线（可手动写进 timeline.json 再加载）。";
  }
  const outcome = await applyTimelineCommand({
    op: "add_clip",
    src,
    duration,
    caption: null,
  });
  if (outcome.status === "applied" || outcome.status === "stale") {
    if (outcome.status === "stale") return "已加载新时间线，本次添加已取消。";
    return `已把 ${fileNameOf(src)} 加到时间线（第 ${timeline.clips.length} 个片段，${formatSecs(duration)}），可在片段表里改时长。`;
  }
  if (outcome.status === "rejected") {
    return `添加片段被拒绝：${outcome.error}`;
  }
  pushUndo();
  timeline.clips.push({
    id: nextClipId(timeline),
    src,
    duration,
    track: mainTrackId(timeline),
    caption: null,
  });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
  return `已把 ${fileNameOf(src)} 加到时间线（第 ${timeline.clips.length} 个片段，${formatSecs(duration)}），可在片段表里改时长。`;
}

/** 从时间线移除第 index（0 起）个片段：先停预览（预览按
 *  序号推进，删片段会错位），再刷新片段表、总时长、轨道并
 *  触发重校验。序号非法时不做任何事。 */
async function removeClipFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const outcome = await applyTimelineCommand({ op: "remove_clip", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：删片段时涉及它的转场丢
  // 弃、其余原样不动（墓碑规则）。
  followTransitionsOnRemove(timeline, index);
  timeline.clips.splice(index, 1);
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 把第 index（0 起）个片段上移（dir=-1）或下移（dir=+1）：先停
 *  预览（预览按序号推进，换位会错位），再与相邻片段交换位置，
 *  刷新片段表、总时长、轨道并触发重校验。已到边界或序号非法时
 *  不做任何事（边界按钮在渲染时已置灰）。 */
async function moveClipInTimeline(index: number, dir: -1 | 1): Promise<void> {
  if (!timeline) return;
  const target = index + dir;
  if (!Number.isInteger(index) || !timeline.clips[index] || !timeline.clips[target]) return;
  const outcome = await applyTimelineCommand({
    op: "move_clip",
    index,
    to: target,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：转场按 id 对自动跟随，换
  // 位什么都不用重算——仍同轨相邻的对保持生效，不再相邻的休眠、
  // 换回来即恢复。
  [timeline.clips[index], timeline.clips[target]] = [timeline.clips[target], timeline.clips[index]];
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 复制第 index（0 起）个片段：先停预览（预览按序号推进，
 *  插片段会错位），再把该片段原样克隆一份插在它之后，刷新
 *  片段表、总时长、轨道并触发重校验。序号非法时不做任何事。
 *  caption 为字符串或 null，浅拷贝即可。 */
async function duplicateClipInTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const outcome = await applyTimelineCommand({ op: "duplicate_clip", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：副本不带转场，原片段的对
  // 在副本插进来后暂时休眠（删掉副本即恢复），什么都不用重算。
  // PUSH-100：副本是另一片段，取新 id（与后端 DuplicateClip
  // 同规则），不沿用原片段的 id。
  timeline.clips.splice(index + 1, 0, {
    ...timeline.clips[index],
    id: nextClipId(timeline),
  });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 中点分割第 index（0 起）个片段：先停预览（预览按序号推进，
 *  插片段会错位），再把该片段在中点切成两段（各为原时长一半，
 *  同一素材、字幕不变），后一段插在它之后，刷新片段表、总时长、
 *  轨道并触发重校验。序号非法时不做任何事。总时长不变（片段
 *  时长之和不变；PUSH-97 起左边界归前一半、右边界归后一半，
 *  两半之间不产生新转场）；切后两段若不大于相邻转场时长，
 *  本地校验会按后端同规则报错，由用户自己改转场。 */
async function splitClipInTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const outcome = await applyTimelineCommand({ op: "split_clip", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  // 本地降级按后端同规则（PUSH-101）：左边界归前一半、右边界改
  // 认后一半（`followTransitionsOnSplit` 拿后一半的新 id 改），
  // 两半之间不产生新转场。先算后一半的 id、再改认、再插后一半。
  const secondId = nextClipId(timeline);
  followTransitionsOnSplit(timeline, index, secondId);
  const half = timeline.clips[index].duration / 2;
  timeline.clips[index].duration = half;
  // PUSH-100：后一半是新片段，取新 id（与后端 SplitClip 同规则）；
  // 前一半保留原 id。
  timeline.clips.splice(index + 1, 0, {
    ...timeline.clips[index],
    id: secondId,
  });
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 批量设置片段时长：把全部片段的 duration 都改成批量输入框
 *  里的值。先停预览（预览按序号推进，改时长会错位），再刷新
 *  片段表、总时长、轨道并触发重校验。输入 ≤ 0 或非数字时不做
 *  任何事，只在批量条上给一句提示，不静默截断、不自动修正；
 *  新时长若不大于转场时长，本地校验会按后端同规则报错，由
 *  用户自己去改转场时长，这里不自动改转场。 */
async function setAllClipDurations(): Promise<void> {
  if (!timeline) return;
  const msg = el("batch-msg");
  const v = Number(el<HTMLInputElement>("batch-duration-input").value);
  if (!Number.isFinite(v) || v <= 0) {
    msg.textContent = "请输入大于 0 的时长（秒）。";
    return;
  }
  msg.textContent = "";
  const outcome = await applyTimelineCommand({
    op: "set_all_clip_durations",
    duration: v,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  stopPreview();
  for (const clip of timeline.clips) clip.duration = v;
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 批量缩放片段时长：把全部片段的 duration 都乘以批量缩放
 *  输入框里的倍数，毫秒取整（避免浮点尾巴），同时把
 *  全部字幕的 start / end 按同一倍数缩放（纯函数 scaleSubtitles，
 *  见 timeline.ts；演示 2 的教训：只缩片段不缩字幕，字幕会超出
 *  缩短后的总时长、校验失败）。先停预览（预览按序号推进，改
 *  时长会错位），再刷新片段表、字幕表、总时长、轨道并触发重校
 *  验。倍数 ≤ 0 或非数字时不做任何事，只在批量条上给一句提示，
 *  不静默截断、不自动修正；若有片段按该倍数缩放后会变成 0 秒，
 *  或缩放后任一条字幕超出新总时长，整批拒绝并提示（片段与字
 *  幕一个都不改；注意转场重叠不缩放，所以总时长不按倍数变，
 *  字幕按倍数缩放后仍可能越界——例如示例时间线 3/3/3/3 秒、
 *  字幕 9–10.5 秒 ×0.5 后总时长只有 4.5 秒、字幕末尾 5.3 秒
 *  会越界，这时请先改字幕或转场）；新时长若不大于转场时长，
 *  本地校验会按后端同规则报错，由用户自己去改转场时长，这
 *  里不自动改转场。 */
async function scaleAllClipDurations(): Promise<void> {
  if (!timeline) return;
  const msg = el("batch-msg");
  const factor = Number(el<HTMLInputElement>("batch-scale-input").value);
  if (!Number.isFinite(factor) || factor <= 0) {
    msg.textContent = "请输入大于 0 的缩放倍数。";
    return;
  }
  const scaled = timeline.clips.map(
    (clip) => Math.round(clip.duration * factor * 1000) / 1000,
  );
  if (scaled.some((d) => d <= 0)) {
    msg.textContent = "缩放后有片段时长会变成 0 秒，请用更大的倍数。";
    return;
  }
  // 先算新总时长（转场重叠不缩放），再校验字幕缩放是否越界：
  // 任一条件不满足都整批拒绝，片段与字幕一个都不改。
  const nextTotal = totalDuration({
    ...timeline,
    clips: timeline.clips.map((clip, i) => ({ ...clip, duration: scaled[i] })),
  });
  const subRes = scaleSubtitles(timeline.subtitles, nextTotal, factor);
  if (!subRes.ok || !subRes.scaled) {
    msg.textContent = subRes.error ?? "缩放失败。";
    return;
  }
  msg.textContent = "";
  const outcome = await applyTimelineCommand({ op: "scale_clips", factor });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  stopPreview();
  timeline.clips.forEach((clip, i) => {
    clip.duration = scaled[i];
  });
  timeline.subtitles = subRes.scaled;
  renderClips();
  renderSubtitles();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 字幕批量平移：把全部字幕的 start / end 一起加减输入框里的秒数
 *  （前移传 -1、后移传 +1，毫秒取整）。字幕只影响字幕
 *  列表与校验，不影响预览的片段推进，所以不用先停预览。输入
 *  ≤ 0 或非数字、无字幕、平移后任一条字幕超出 [0, 总时长] 时
 *  整批拒绝，只在字幕批量条上给一句提示，不静默截断、不自动
 *  修正（纯函数 shiftSubtitles 已先算好并校验，见 timeline.ts）。 */
async function shiftAllSubtitles(dir: 1 | -1): Promise<void> {
  if (!timeline) return;
  const msg = el("subtitle-shift-msg");
  const secs = Number(el<HTMLInputElement>("subtitle-shift-input").value);
  if (!Number.isFinite(secs) || secs <= 0) {
    msg.textContent = "请输入大于 0 的平移秒数。";
    return;
  }
  const res = shiftSubtitles(timeline.subtitles, totalDuration(timeline), dir * secs);
  if (!res.ok || !res.shifted) {
    msg.textContent = res.error ?? "平移失败。";
    return;
  }
  msg.textContent = `已把 ${timeline.subtitles.length} 条字幕整体${dir < 0 ? "前移" : "后移"} ${secs} 秒。`;
  const outcome = await applyTimelineCommand({
    op: "shift_subtitles",
    seconds: dir * secs,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    msg.textContent = outcome.error;
    return;
  }
  pushUndo();
  timeline.subtitles = res.shifted;
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 片段时长微调：把第 index（0 起）个片段的 duration 加减
 *  delta 秒（调用方只传 ±0.5）。先停预览（预览按序号推进，
 *  改时长会错位），再刷新片段表、总时长、轨道并触发重校验。
 *  结果毫秒取整（避免浮点尾巴）；结果 ≤ 0 时不做
 *  任何事（渲染时「−0.5s」在时长 ≤ 0.5 秒时已置灰，正常点按
 *  到不了这里），结果 > 60 秒时截到 60 秒（与轨道拖拽上限
 *  一致；渲染时「+0.5s」在时长 ≥ 60 秒时已置灰）。序号非法
 *  时不做任何事。新时长若不大于转场时长，本地校验会按后端
 *  同规则报错，由用户自己改转场。 */
async function nudgeClipDuration(index: number, delta: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.clips[index]) return;
  const next = Math.round((timeline.clips[index].duration + delta) * 1000) / 1000;
  if (next <= 0) return;
  const outcome = await applyTimelineCommand({
    op: "set_clip_duration",
    index,
    duration: Math.min(60, next),
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  stopPreview();
  timeline.clips[index].duration = Math.min(60, next);
  renderClips();
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 转场类型选择：下拉框改类型是离散操作，发 set_transition_type
 *  命令（可撤销）；只改类型不改时长，总时长不变，刷新轨道标记、
 *  摘要并触发重校验。本次改动由本函数自己负责撤销：先把行内输入
 *  的待提交快照清掉，避免 document 的 change 监听又按差量发一遍。
 *  `index` 是转场行的数组位置（data-transition-type 传它），发给
 *  后端的 index 是该对在当前时间线里的边界
 *  （PUSH-101：`transitionBoundary` 现算）；没有边界的休眠对
 *  （PUSH-102）改走 set_transition_type_by_ids，按 left / right
 *  id 寻址，本地降级走 `setTransitionTypeByIds` 探针。 */
async function setTransitionType(index: number, type: string): Promise<void> {
  if (!timeline) return;
  const tr = timeline.transitions[index];
  if (!Number.isInteger(index) || !tr) return;
  if (!isValidTransitionType(type)) return;
  if (tr.type === type) return;
  pendingEditSnapshot = null;
  const boundary = transitionBoundary(timeline, tr);
  if (boundary === undefined) {
    const outcome = await applyTimelineCommand({
      op: "set_transition_type_by_ids",
      left: tr.left,
      right: tr.right,
      type,
    });
    if (outcome.status === "applied" || outcome.status === "stale") return;
    if (outcome.status === "rejected") {
      showEditRejection(outcome.error);
      renderTransitions();
      return;
    }
    const probe = snapshotTimeline();
    if (!probe) return;
    const err = setTransitionTypeByIds(probe, tr.left, tr.right, type);
    if (err) {
      showEditRejection(err);
      return;
    }
    pushUndo();
    setTransitionTypeByIds(timeline, tr.left, tr.right, type);
    renderTrack();
    renderExtraSummary();
    scheduleValidation();
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "set_transition_type",
    index: boundary,
    type,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    renderTransitions();
    return;
  }
  pushUndo();
  tr.type = type;
  renderTrack();
  renderExtraSummary();
  scheduleValidation();
}

/** 在边界 `index` 上添加转场（PUSH-98 建、PUSH-99 改）：发
 *  add_transition 命令（可撤销）。时长与类型读该边界行上的
 *  新建输入框 / 下拉框（PUSH-99：用户没改时就是默认值——时长
 *  min（0.5 秒，较短一片的一半）、类型交叉淡化）；非法时长
 *  （如不短于较短片段）后端 validate / 本地镜像会拒绝，原因
 *  经 `showEditRejection` 显示、不改时间线。Tauri 不可用时走
 *  本地降级：先在快照副本上探一次（`addTransition` 只在合法
 *  时改），探通了再压栈、真改，避免失败的操作也进撤销栈。 */
async function addTransitionToTimeline(index: number): Promise<void> {
  if (!timeline) return;
  const left = timeline.clips[index];
  const right = timeline.clips[index + 1];
  if (!Number.isInteger(index) || !left || !right) return;
  const durationInput = document.querySelector(
    `input[data-add-transition-duration="${index}"]`,
  ) as HTMLInputElement | null;
  const typeSelect = document.querySelector(
    `select[data-add-transition-type="${index}"]`,
  ) as HTMLSelectElement | null;
  const duration = durationInput
    ? Number(durationInput.value)
    : Math.min(0.5, Math.min(left.duration, right.duration) / 2);
  const type =
    typeSelect && isValidTransitionType(typeSelect.value)
      ? typeSelect.value
      : "cross-fade";
  if (!Number.isFinite(duration)) {
    showEditRejection("转场时长必须是数字。");
    return;
  }
  const outcome = await applyTimelineCommand({
    op: "add_transition",
    index,
    duration,
    type,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = addTransition(probe, index, duration, type);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  addTransition(timeline, index, duration, type);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除边界 `index` 上的转场（PUSH-98）：发 remove_transition
 *  命令（可撤销）。Tauri 不可用时走本地降级，与添加同一模式：
 *  先在快照副本上探一次，探通了再压栈、真改。 */
async function removeTransitionFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !transitionAt(timeline, index)) return;
  const outcome = await applyTimelineCommand({ op: "remove_transition", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = removeTransition(probe, index);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  removeTransition(timeline, index);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除片段 id 对（`left` → `right`）的转场（PUSH-102）：发
 *  remove_transition_by_ids 命令（可撤销）。没有边界的休眠对
 *  只能走这条路；有边界的对仍走 `removeTransitionFromTimeline`。
 *  Tauri 不可用时走本地降级：先在快照副本上用
 *  `removeTransitionByIds` 探一次，探通了再压栈、真改。 */
async function removeTransitionByIdsFromTimeline(left: string, right: string): Promise<void> {
  if (!timeline) return;
  if (!transitionBetween(timeline, left, right)) return;
  const outcome = await applyTimelineCommand({
    op: "remove_transition_by_ids",
    left,
    right,
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  const probe = snapshotTimeline();
  if (!probe) return;
  const err = removeTransitionByIds(probe, left, right);
  if (err) {
    showEditRejection(err);
    return;
  }
  pushUndo();
  removeTransitionByIds(timeline, left, right);
  renderMeta();
  renderTrack();
  scheduleValidation();
}

/** 删除一条字幕：发 remove_subtitle 命令；回落本地时沿用旧的
 *  快照压栈模式。 */
async function removeSubtitleFromTimeline(index: number): Promise<void> {
  if (!timeline) return;
  if (!Number.isInteger(index) || !timeline.subtitles[index]) return;
  const outcome = await applyTimelineCommand({ op: "remove_subtitle", index });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.subtitles.splice(index, 1);
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 新增一条字幕：从 0 秒起、长 1 秒（不超过总时长），空文本，
 *  发 add_subtitle 命令；回落本地时沿用旧的快照压栈模式。 */
async function addSubtitleToTimeline(): Promise<void> {
  if (!timeline) return;
  const total = totalDuration(timeline);
  const outcome = await applyTimelineCommand({
    op: "add_subtitle",
    start: 0,
    end: Math.min(1, total),
    text: "",
  });
  if (outcome.status === "applied" || outcome.status === "stale") return;
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.subtitles.push({ start: 0, end: Math.min(1, total), text: "" });
  renderSubtitles();
  renderMeta();
  scheduleValidation();
}

/** 移除 BGM：发 clear_bgm 命令；回落本地时沿用旧的快照压栈模式。 */
async function removeBgm(): Promise<void> {
  if (!timeline || !timeline.bgm) return;
  const outcome = await applyTimelineCommand({ op: "clear_bgm" });
  if (outcome.status === "applied" || outcome.status === "stale") {
    bgmMsg = null;
    renderMeta();
    renderBgmPicker();
    scheduleValidation();
    return;
  }
  if (outcome.status === "rejected") {
    showEditRejection(outcome.error);
    return;
  }
  pushUndo();
  timeline.bgm = null;
  bgmMsg = null;
  renderMeta();
  renderBgmPicker();
  scheduleValidation();
}

function renderMedia(): void {
  el("media-roots").textContent =
    mediaRoots.length === 0
      ? "尚未添加文件夹。"
      : `已索引文件夹（${mediaRoots.length} 个）：${mediaRoots.join("； ")}` +
        (mediaIndexNote ? ` · ${mediaIndexNote}` : "");
  const box = el("media-result");
  if (mediaMsg) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(mediaMsg)}</div>`;
    return;
  }
  if (mediaItems === null) {
    box.innerHTML = "";
    return;
  }
  if (mediaItems.length === 0) {
    box.innerHTML = `<p class="empty">没有匹配的素材（索引为空或无匹配项）。</p>`;
    return;
  }
  const note = mediaNote ? `<p class="note">${esc(mediaNote)}</p>` : "";
  box.innerHTML =
    note +
    `<ul class="shots">${mediaItems
      .map(
        (m, i) =>
          `<li>[${esc(m.kind)}] ${esc(fileNameOf(m.path))} <span class="hint">${esc(m.path)}</span>` +
          (m.kind === "video" || m.kind === "image"
            ? ` <button type="button" data-add-clip="${i}">加到时间线</button>`
            : ` <span class="hint">音频请用作 BGM</span>`) +
          `</li>`,
      )
      .join("")}</ul>`;
}

async function runAddRoot(): Promise<void> {
  const path = el<HTMLInputElement>("media-root-input").value.trim();
  if (!path) {
    mediaMsg = "请先输入一个本地文件夹路径。";
    mediaItems = null;
    renderMedia();
    return;
  }
  const report = await callTauri<IndexReport>("add_media_root", { path });
  updateTauriBadge();
  if (report === null) {
    mediaMsg = "当前为浏览器预览模式，媒体索引需在 Tauri 应用内运行。";
    mediaItems = null;
  } else {
    mediaMsg = null;
    if (!mediaRoots.includes(path)) mediaRoots.push(path);
    mediaItems = null;
    mediaIndexNote =
      `本次新增 ${report.indexed} 个，索引共 ${report.total_items} 个` +
      (report.skipped_roots.length > 0
        ? ` · 跳过不存在的目录：${report.skipped_roots.join("； ")}`
        : "");
  }
  renderMedia();
}

async function runMediaSearch(): Promise<void> {
  const query = el<HTMLInputElement>("media-search-input").value;
  const kind = el<HTMLSelectElement>("media-kind-select").value || null;
  const items = await callTauri<MediaItem[]>("search_media", { query, kind });
  updateTauriBadge();
  mediaNote = null;
  if (items === null) {
    mediaMsg = "当前为浏览器预览模式，媒体搜索需在 Tauri 应用内运行。";
    mediaItems = null;
  } else {
    mediaMsg = null;
    mediaItems = items;
  }
  renderMedia();
}

function renderPickResult(): void {
  const box = el("pick-result");
  if (pickMsg) {
    box.innerHTML = `<div class="status-bad">✗ ${esc(pickMsg)}</div>`;
    return;
  }
  if (pickedMedia === null) {
    box.innerHTML = "";
    return;
  }
  if (pickedMedia.length === 0) {
    box.innerHTML = `<p class="empty">未选择任何文件。</p>`;
    return;
  }
  const note = pickCopyNote ? `<p class="note">${esc(pickCopyNote)}</p>` : "";
  box.innerHTML =
    note +
    `<ul class="shots">${pickedMedia
      .map((m, i) => {
        if (!m.is_path) {
          return `<li>${esc(m.display)}（链接，复制到本地失败，暂无法用于渲染）</li>`;
        }
        const kind = kindOfPath(m.display);
        const action =
          kind === "video" || kind === "image"
            ? ` <button type="button" data-add-pick="${i}">加到时间线</button>`
            : kind === "audio"
              ? ` <span class="hint">音频请用作 BGM</span>`
              : ` <span class="hint">未识别类型，暂不能一键加到时间线</span>`;
        return `<li>${esc(m.display)}${action}</li>`;
      })
      .join("")}</ul>`;
}

/** 手机相册选择：只在移动端 Tauri 应用内打开系统选择器。
 *  桌面端后端直接返回中文错误原文，浏览器预览下提示不可用，
 *  两种情况都不静默失败。选完后把不是路径的条目（Android 的
 *  content:// 链接等）逐个调 copy_mobile_media_to_local 复制
 *  到应用私有目录，成功后就地换成本地路径，并调 add_media_file
 *  把复制好的文件加入媒体索引（可在媒体搜索中找到；无扩展名
 *  的 .bin 复制件无法识别类型时不入索引，但仍可用于渲染），
 *  失败的保留原样并在上方汇总提示。 */
async function runPickMobileMedia(): Promise<void> {
  const res = await callTauriChecked<PickedMedia[]>("pick_mobile_media", {});
  updateTauriBadge();
  if (!res.ok) {
    pickMsg =
      res.error === "Tauri 不可用"
        ? "当前为浏览器预览模式，手机相册选择需在 Tauri 移动端应用内运行。"
        : res.error;
    pickedMedia = null;
    pickCopyNote = null;
  } else {
    pickMsg = null;
    pickedMedia = res.value;
    pickCopyNote = null;
    let copied = 0;
    let failed = 0;
    let indexed = 0;
    let unindexed = 0;
    for (const m of pickedMedia) {
      if (m.is_path) continue;
      const copy = await callTauriChecked<LocalCopy>("copy_mobile_media_to_local", {
        uri: m.display,
      });
      if (copy.ok) {
        m.display = copy.value.local_path;
        m.is_path = true;
        copied += 1;
        const added = await callTauriChecked<MediaItem>("add_media_file", {
          path: copy.value.local_path,
        });
        if (added.ok) indexed += 1;
        else unindexed += 1;
      } else {
        failed += 1;
      }
    }
    if (copied > 0 || failed > 0) {
      const indexNote =
        indexed > 0
          ? `其中 ${indexed} 个已加入媒体索引，可在媒体搜索中找到。`
          : "";
      const unindexedNote =
        unindexed > 0
          ? `（${unindexed} 个因无法识别文件类型未加入索引，但文件已在本地，可直接用于渲染。）`
          : "";
      pickCopyNote =
        failed === 0
          ? `已把 ${copied} 个手机链接复制到本地，可用于渲染。${indexNote}${unindexedNote}`
          : `已复制 ${copied} 个，${failed} 个复制失败（仍显示为链接，无法用于渲染）。${indexNote}${unindexedNote}`;
    }
  }
  renderPickResult();
}

function renderUpdate(): void {
  el("current-version").textContent =
    currentVersion === null
      ? "当前版本：检测中…"
      : currentVersion === ""
        ? "当前版本：浏览器预览（Tauri 不可用）"
        : `当前版本：v${currentVersion}`;
  const checkBtn = el<HTMLButtonElement>("check-update-btn");
  const installBtn = el<HTMLButtonElement>("install-update-btn");
  checkBtn.disabled = updateChecking || updateInstalling;
  installBtn.disabled = updateAvailable === null || updateChecking || updateInstalling;
  const box = el("update-result");
  const parts: string[] = [];
  if (updateMsg) parts.push(`<div class="note">${esc(updateMsg)}</div>`);
  if (updateAvailable) {
    parts.push(
      `<div class="status-ok">✓ 发现新版本 v${esc(updateAvailable.version)}（当前 v${esc(currentVersion ?? "?")}）</div>` +
        (updateAvailable.body
          ? `<p class="note">更新说明：</p><pre class="plan">${esc(updateAvailable.body)}</pre>`
          : `<p class="note">该版本没有附带更新说明。</p>`) +
        (updateInstalling
          ? `<p class="note">正在下载安装…` +
            (updateTotalBytes !== null
              ? `已下载 ${updateDownloaded} / ${updateTotalBytes} 字节`
              : updateDownloaded > 0
                ? `已下载 ${updateDownloaded} 字节`
                : "") +
            `</p>`
          : ""),
    );
  }
  box.innerHTML = parts.join("");
}

/** 读当前版本号：Tauri 应用内调 app 插件的 getVersion，
 *  浏览器预览下返回空串，界面显示“浏览器预览”。 */
async function detectCurrentVersion(): Promise<void> {
  if (!hasTauriInternals()) {
    currentVersion = "";
    renderUpdate();
    return;
  }
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    currentVersion = await getVersion();
  } catch {
    currentVersion = "";
  }
  renderUpdate();
}

/** 检查更新：只在 Tauri 应用内调 updater 插件的 check()，
 *  查 tauri.conf.json 里配的 latest.json。浏览器预览下不联网，
 *  只显示提示。check() 返回的 Update 对象持有 Rust 端资源，
 *  不安装时要 close()，这里用完即关，只保留版本号与说明。 */
async function runCheckUpdate(): Promise<void> {
  if (updateChecking || updateInstalling) return;
  if (!hasTauriInternals()) {
    updateMsg = "当前为浏览器预览模式，检查更新需在 Tauri 应用内运行。";
    updateAvailable = null;
    renderUpdate();
    return;
  }
  updateChecking = true;
  updateMsg = "正在检查更新…";
  updateAvailable = null;
  renderUpdate();
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      updateMsg = `当前已是最新版本（v${currentVersion ?? "?"}）。`;
      updateAvailable = null;
    } else {
      updateAvailable = { version: update.version, body: update.body ?? null };
      updateMsg = null;
      // 只保留版本号与说明，资源立即释放；真正安装时重新 check。
      await update.close().catch(() => {});
    }
  } catch (err) {
    updateMsg = `检查更新失败：${err instanceof Error ? err.message : String(err)}`;
    updateAvailable = null;
  } finally {
    updateChecking = false;
    updateTauriBadge();
    renderUpdate();
  }
}

/** 下载并安装：只有检查出新版本后按钮才可用，点一次即执行，
 *  与渲染执行一样是“先检查、再确认”的两步流程。装完需重启应用。
 *  为避免 check() 返回的资源在两次调用之间失效，这里重新 check
 *  一次再下载安装。 */
async function runInstallUpdate(): Promise<void> {
  if (updateAvailable === null || updateChecking || updateInstalling) return;
  if (!hasTauriInternals()) {
    updateMsg = "当前为浏览器预览模式，下载安装需在 Tauri 应用内运行。";
    renderUpdate();
    return;
  }
  const targetVersion = updateAvailable.version;
  updateInstalling = true;
  updateDownloaded = 0;
  updateTotalBytes = null;
  updateMsg = `正在下载 v${targetVersion}…`;
  renderUpdate();
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      updateMsg = "没有可安装的更新（可能已是最新版本），请重新检查更新。";
      updateAvailable = null;
    } else {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          updateTotalBytes = event.data.contentLength ?? null;
        } else if (event.event === "Progress") {
          updateDownloaded += event.data.chunkLength;
        }
        renderUpdate();
      });
      updateMsg = `v${update.version} 已下载并安装，重启应用后生效。`;
      updateAvailable = null;
      await update.close().catch(() => {});
    }
  } catch (err) {
    updateMsg = `下载安装失败：${err instanceof Error ? err.message : String(err)}`;
  } finally {
    updateInstalling = false;
    updateTauriBadge();
    renderUpdate();
  }
}

function updateTauriBadge(): void {
  const badge = el("tauri-badge");
  if (tauriAvailable === true) {
    badge.textContent = "Tauri 已连接";
    badge.classList.remove("off");
  } else if (tauriAvailable === false) {
    badge.textContent = "浏览器预览：Tauri 不可用（编辑与本地校验可用）";
    badge.classList.add("off");
  } else {
    badge.textContent = "检测 Tauri 连接中…";
    badge.classList.add("off");
  }
}

function setTimeline(t: Timeline, msg: string): void {
  timeline = t;
  validation = null;
  planArgv = null;
  planError = null;
  renderResult = null;
  renderError = null;
  renderRunning = false;
  el("stage-empty").hidden = true;
  el("editor-card").hidden = false;
  el("track-card").hidden = false;
  el("bgm-card").hidden = false;
  el("wave-card").hidden = false;
  el("preview-card").hidden = false;
  el("validate-card").hidden = false;
  el("plan-card").hidden = false;
  el("render-card").hidden = false;
  el<HTMLButtonElement>("download-btn").disabled = false;
  el<HTMLButtonElement>("clear-btn").disabled = false;
  el("load-msg").textContent = msg;
  // 新时间线与旧时间线无关：撤销 / 重做栈清空，后端历史重建
  // （代际 +1 让进行中的旧操作结果作废）。
  timelineGeneration += 1;
  coreHistoryReady = false;
  coreCanUndo = false;
  coreCanRedo = false;
  undoStack.length = 0;
  redoStack.length = 0;
  pendingEditSnapshot = null;
  dragSnapshot = null;
  void syncCoreHistory();
  renderMeta();
  renderClips();
  renderTrack();
  renderBgmPicker();
  drawPlaceholderWaveform("未加载音频");
  stopPreview();
  renderSubtitles();
  renderValidation();
  renderPlan();
  renderRenderResult();
  updateRenderButton();
  updateUndoButtons();
  void runValidation();
}

// ---------- 校验 / 规划 ----------

async function runValidation(): Promise<void> {
  if (!timeline) return;
  const json = serializeTimeline(timeline);
  const remote = await callTauri<ValidationResult>("validate_timeline", { json });
  validation = remote ?? validateLocally(timeline);
  updateTauriBadge();
  renderValidation();
  updateRenderButton();
}

/** 确认渲染：只有用户点了「确认渲染」才会走到这里，confirm 固定为 true。 */
async function runRender(): Promise<void> {
  if (!timeline || renderRunning) return;
  renderRunning = true;
  renderResult = null;
  renderError = null;
  renderRenderResult();
  updateRenderButton();
  const json = serializeTimeline(timeline);
  const remote = await callTauri<RenderResult>("render_timeline", {
    json,
    output: outputName,
    confirm: true,
  });
  renderRunning = false;
  updateTauriBadge();
  if (remote === null) {
    renderError =
      "当前为浏览器预览模式，渲染需在 Tauri 应用内运行。编辑与本地校验不受影响。";
  } else {
    renderResult = remote;
  }
  renderRenderResult();
  updateRenderButton();
}

function scheduleValidation(): void {
  window.clearTimeout(validateTimer);
  validateTimer = window.setTimeout(() => void runValidation(), 400);
}

async function runPlanPreview(): Promise<void> {
  if (!timeline) return;
  planArgv = null;
  planError = null;
  renderPlan();
  const json = serializeTimeline(timeline);
  const remote = await callTauri<string[]>("plan_render", { json, output: outputName });
  updateTauriBadge();
  if (remote === null) {
    planError =
      "当前为浏览器预览模式，plan_render 需要在 Tauri 应用内运行。编辑与本地校验不受影响。";
  } else {
    planArgv = remote;
  }
  renderPlan();
}

// ---------- 事件 ----------

function wireEvents(): void {
  el<HTMLInputElement>("file-input").addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseTimeline(JSON.parse(String(reader.result)));
        setTimeline(parsed, `已加载 ${file.name}`);
      } catch (err) {
        el("load-msg").textContent = `加载失败：${err instanceof Error ? err.message : String(err)}`;
      }
    };
    reader.onerror = () => {
      el("load-msg").textContent = "读取文件失败，请重试。";
    };
    reader.readAsText(file);
  });

  el("sample-btn").addEventListener("click", () => {
    // PUSH-101：示例也要过 parseTimeline——片段带上稳定 id，
    // 否则 clipIdAt 的位置回退会让换位后 id 对仍按位置匹配，
    // 转场休眠语义在界面上失效。
    const copy = parseTimeline(JSON.parse(JSON.stringify(SAMPLE_TIMELINE)));
    setTimeline(copy, "已加载内置《长生纪年》测试时间线（示例数据）");
  });

  el("download-btn").addEventListener("click", () => {
    if (!timeline) return;
    const blob = new Blob([serializeTimeline(timeline)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "timeline.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  el("clear-btn").addEventListener("click", () => {
    timeline = null;
    validation = null;
    planArgv = null;
    planError = null;
    renderResult = null;
    renderError = null;
    renderRunning = false;
    stopPreview();
    timelineGeneration += 1;
    coreHistoryReady = false;
    coreCanUndo = false;
    coreCanRedo = false;
    undoStack.length = 0;
    redoStack.length = 0;
    pendingEditSnapshot = null;
    dragSnapshot = null;
    updateUndoButtons();
    el("editor-card").hidden = true;
    el("track-card").hidden = true;
    el("bgm-card").hidden = true;
    el("wave-card").hidden = true;
    el("preview-card").hidden = true;
    el("validate-card").hidden = true;
    el("plan-card").hidden = true;
    el("render-card").hidden = true;
    el("stage-empty").hidden = false;
    el<HTMLButtonElement>("download-btn").disabled = true;
    el<HTMLButtonElement>("clear-btn").disabled = true;
    el("load-msg").textContent = "";
  });

  el<HTMLInputElement>("title-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.title = (e.target as HTMLInputElement).value;
    scheduleValidation();
  });

  el<HTMLSelectElement>("aspect-select").addEventListener("change", (e) => {
    if (!timeline) return;
    timeline.aspect = (e.target as HTMLSelectElement).value as Timeline["aspect"];
    scheduleValidation();
  });

  el<HTMLInputElement>("fps-input").addEventListener("input", (e) => {
    if (!timeline) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) timeline.fps = Math.trunc(v);
    scheduleValidation();
  });

  // 空白段底色（PUSH-90）：颜色选择器恒产合法 #RRGGBB，改后
  // 即时写 timeline.gapColor 并重校验；「恢复黑色」清掉字段。
  // hex 文本框与选择器双向同步。
  el<HTMLInputElement>("gap-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.gapColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("gap-color-hex-input");
    hex.value = timeline.gapColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  // 空白段底色 hex 文本输入（PUSH-91）：合法 #RRGGBB 即时写
  // timeline.gapColor（统一小写）并同步颜色选择器；非法值不写
  // 入时间线、只标红文本框；空值视为编辑中途、不标红；失焦 /
  // 回车（change）时合法值归一化为小写、非法值（含空值）恢复
  // 为当前值并去掉标红。
  const gapHexInput = el<HTMLInputElement>("gap-color-hex-input");
  gapHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = gapHexInput.value.trim();
    if (v === "") {
      gapHexInput.classList.remove("invalid");
      return;
    }
    if (isValidGapColor(v)) {
      timeline.gapColor = v.toLowerCase();
      el<HTMLInputElement>("gap-color-input").value = timeline.gapColor;
      gapHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      gapHexInput.classList.add("invalid");
    }
  });
  gapHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = gapHexInput.value.trim();
    if (isValidGapColor(v)) {
      timeline.gapColor = v.toLowerCase();
      gapHexInput.value = timeline.gapColor;
      el<HTMLInputElement>("gap-color-input").value = timeline.gapColor;
      gapHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      gapHexInput.value = timeline.gapColor ?? "#000000";
      gapHexInput.classList.remove("invalid");
    }
  });

  el("gap-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    timeline.gapColor = undefined;
    el<HTMLInputElement>("gap-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("gap-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  // 标题卡底色（PUSH-92，与空白段底色同机制）：颜色选择器恒产合法
  // #RRGGBB，改后即时写 timeline.titleCardColor 并重校验；hex 文本框
  // 与选择器双向同步，非法值不写入、只标红，失焦 / 回车时恢复为当
  // 前值；「清除底色」清掉字段（纯文字标题回到无卡片）。
  el<HTMLInputElement>("title-card-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.titleCardColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("title-card-color-hex-input");
    hex.value = timeline.titleCardColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  const titleCardHexInput = el<HTMLInputElement>("title-card-color-hex-input");
  titleCardHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = titleCardHexInput.value.trim();
    if (v === "") {
      titleCardHexInput.classList.remove("invalid");
      return;
    }
    if (isValidHexColor(v)) {
      timeline.titleCardColor = v.toLowerCase();
      el<HTMLInputElement>("title-card-color-input").value = timeline.titleCardColor;
      titleCardHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      titleCardHexInput.classList.add("invalid");
    }
  });
  titleCardHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = titleCardHexInput.value.trim();
    if (isValidHexColor(v)) {
      timeline.titleCardColor = v.toLowerCase();
      titleCardHexInput.value = timeline.titleCardColor;
      el<HTMLInputElement>("title-card-color-input").value = timeline.titleCardColor;
      titleCardHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      titleCardHexInput.value = timeline.titleCardColor ?? "#000000";
      titleCardHexInput.classList.remove("invalid");
    }
  });

  el("title-card-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    timeline.titleCardColor = undefined;
    el<HTMLInputElement>("title-card-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("title-card-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  // 字幕底色（PUSH-93，与标题卡底色同机制）：颜色选择器恒产合法
  // #RRGGBB，改后即时写 timeline.subtitleBgColor 并重校验；hex 文本框
  // 与选择器双向同步，非法值不写入、只标红，失焦 / 回车时恢复为当
  // 前值；「清除底色」清掉字段（字幕回到无底框）。
  el<HTMLInputElement>("subtitle-bg-color-input").addEventListener("input", (e) => {
    if (!timeline) return;
    timeline.subtitleBgColor = (e.target as HTMLInputElement).value;
    const hex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
    hex.value = timeline.subtitleBgColor;
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  const subtitleBgHexInput = el<HTMLInputElement>("subtitle-bg-color-hex-input");
  subtitleBgHexInput.addEventListener("input", () => {
    if (!timeline) return;
    const v = subtitleBgHexInput.value.trim();
    if (v === "") {
      subtitleBgHexInput.classList.remove("invalid");
      return;
    }
    if (isValidHexColor(v)) {
      timeline.subtitleBgColor = v.toLowerCase();
      el<HTMLInputElement>("subtitle-bg-color-input").value = timeline.subtitleBgColor;
      subtitleBgHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      subtitleBgHexInput.classList.add("invalid");
    }
  });
  subtitleBgHexInput.addEventListener("change", () => {
    if (!timeline) return;
    const v = subtitleBgHexInput.value.trim();
    if (isValidHexColor(v)) {
      timeline.subtitleBgColor = v.toLowerCase();
      subtitleBgHexInput.value = timeline.subtitleBgColor;
      el<HTMLInputElement>("subtitle-bg-color-input").value = timeline.subtitleBgColor;
      subtitleBgHexInput.classList.remove("invalid");
      scheduleValidation();
    } else {
      subtitleBgHexInput.value = timeline.subtitleBgColor ?? "#000000";
      subtitleBgHexInput.classList.remove("invalid");
    }
  });

  el("subtitle-bg-color-clear-btn").addEventListener("click", () => {
    if (!timeline) return;
    timeline.subtitleBgColor = undefined;
    el<HTMLInputElement>("subtitle-bg-color-input").value = "#000000";
    const hex = el<HTMLInputElement>("subtitle-bg-color-hex-input");
    hex.value = "#000000";
    hex.classList.remove("invalid");
    scheduleValidation();
  });

  // 字幕底框不透明度（PUSH-94）：滑杆 0–100，拖动即时写
  // timeline.subtitleBgOpacity 并同步百分比数字、重校验；
  // 未设底色时仍可调（值存着、渲染不用），不做禁用态。
  el<HTMLInputElement>("subtitle-bg-opacity-input").addEventListener("input", (e) => {
    if (!timeline) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(v)) return;
    timeline.subtitleBgOpacity = Math.round(v);
    el("subtitle-bg-opacity-value").textContent = `${timeline.subtitleBgOpacity}%`;
    scheduleValidation();
  });

  // 片段编辑（事件委托）：改时长 / 字幕后即时更新总时长，校验防抖触发。
  el("clip-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    const idx = Number(input.dataset.clip);
    const field = input.dataset.field;
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    if (field === "duration") {
      const v = Number(input.value);
      if (Number.isFinite(v)) timeline.clips[idx].duration = v;
      updateTotal();
      renderTrack();
      // PUSH-105：改时长时即时校验提示（> 0），非法就红框 + 行内原因。
      refreshClipDurationHints();
      // PUSH-107：片段时长改了，总时长可能变，批量条（缩放 /
      // 平移都按总时长判）也一起重算。
      refreshBatchValidationHints();
    } else if (field === "caption") {
      timeline.clips[idx].caption = input.value;
    }
    scheduleValidation();
  });

  // 转场时长编辑（事件委托）：改时长后即时更新总时长、轨道转场标记
  // 与校验；只更新摘要文字，不重建输入行，避免打字中途丢焦点。
  // 休眠行（PUSH-102）的输入用 left / right id 寻址
  // （data-dormant-transition + data-dormant-left / right）。
  // 新建行（PUSH-103）的时长输入没有对应的转场，不写时间线，只
  // 刷即时校验提示、非法时禁用「＋ 添加转场」按钮。
  el("transition-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    if (input.dataset.addTransitionDuration !== undefined) {
      refreshTransitionDurationHints();
      return;
    }
    if (input.dataset.dormantTransition !== undefined) {
      const tr = transitionBetween(
        timeline,
        input.dataset.dormantLeft ?? "",
        input.dataset.dormantRight ?? "",
      );
      if (!tr) return;
      const v = Number(input.value);
      if (Number.isFinite(v)) tr.duration = v;
      updateTotal();
      renderTrack();
      renderExtraSummary();
      scheduleValidation();
      refreshTransitionDurationHints();
      // PUSH-107：转场时长改了，总时长可能变，批量条也一起重算。
      refreshBatchValidationHints();
      return;
    }
    const idx = Number(input.dataset.transition);
    if (!Number.isInteger(idx) || !timeline.transitions[idx]) return;
    const v = Number(input.value);
    if (Number.isFinite(v)) timeline.transitions[idx].duration = v;
    updateTotal();
    renderTrack();
    renderExtraSummary();
    scheduleValidation();
    refreshTransitionDurationHints();
    // PUSH-107：转场时长改了，总时长可能变，批量条也一起重算。
    refreshBatchValidationHints();
  });

  // 片段轨道选择（事件委托）：下拉框改轨道是离散操作，发
  // move_clip_to_track 命令（可 Ctrl+Z）；带转场且邻片不在
  // 目标轨时后端/本地都会拒绝并提示，不改时间线。
  el("clip-rows").addEventListener("change", (e) => {
    if (!timeline) return;
    const select = e.target as HTMLSelectElement;
    const idx = Number(select.dataset.clipTrack);
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    if (!select.value) return;
    void moveClipToTrack(idx, select.value);
  });

  // 转场类型选择（事件委托）：下拉框改类型是离散操作，发
  // set_transition_type 命令（可 Ctrl+Z）；只改类型不改时长，
  // 总时长不变，刷新轨道标记、摘要并触发重校验。休眠行
  // （PUSH-102）的下拉框用 left / right id 寻址，解析出数组位置
  // 后同样调 `setTransitionType`（它内部按有无边界分流）。
  el("transition-rows").addEventListener("change", (e) => {
    if (!timeline) return;
    const select = e.target as HTMLSelectElement;
    if (select.dataset.dormantTransitionType !== undefined) {
      const tr = transitionBetween(
        timeline,
        select.dataset.dormantLeft ?? "",
        select.dataset.dormantRight ?? "",
      );
      if (!tr) return;
      const idx = timeline.transitions.indexOf(tr);
      if (idx < 0 || !isValidTransitionType(select.value)) return;
      if (tr.type === select.value) return;
      void setTransitionType(idx, select.value);
      return;
    }
    const idx = Number(select.dataset.transitionType);
    if (!Number.isInteger(idx) || !timeline.transitions[idx]) return;
    if (!isValidTransitionType(select.value)) return;
    if (timeline.transitions[idx].type === select.value) return;
    void setTransitionType(idx, select.value);
  });

  // 转场添加 / 删除（事件委托，PUSH-98 建、PUSH-99 改）：空边界
  // 的「＋ 添加转场」按该行时长输入 / 类型下拉框的值发
  // add_transition，已有转场行的「删除」按边界发
  // remove_transition；休眠行（PUSH-102）的「删除」按 left / right
  // id 发 remove_transition_by_ids；三个都是离散操作、可撤销。
  el("transition-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const addBtn = (e.target as HTMLElement).closest("[data-add-transition]") as HTMLElement | null;
    if (addBtn) {
      void addTransitionToTimeline(Number(addBtn.dataset.addTransition));
      return;
    }
    const dormantDelBtn = (e.target as HTMLElement).closest(
      "[data-remove-dormant-transition]",
    ) as HTMLElement | null;
    if (dormantDelBtn) {
      void removeTransitionByIdsFromTimeline(
        dormantDelBtn.dataset.dormantLeft ?? "",
        dormantDelBtn.dataset.dormantRight ?? "",
      );
      return;
    }
    const delBtn = (e.target as HTMLElement).closest(
      "[data-remove-transition]",
    ) as HTMLElement | null;
    if (!delBtn) return;
    void removeTransitionFromTimeline(Number(delBtn.dataset.removeTransition));
  });

  // 片段移动 / 微调时长 / 复制 / 分割 / 移除（事件委托）：点行内 ↑ / ↓ 与相邻片段换位，
  // 点「−步进 / +步进」把该片段时长按当前步进加减，点「复制」把该片段克隆一份插在它之后，
  // 点「分割」把该片段在中点切成两段，点「移除」删该片段，刷新片段表、总时长、轨道并触发重校验；
  // 与字幕删除同一模式。
  el("clip-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const moveBtn = (e.target as HTMLElement).closest("[data-move-clip]") as HTMLElement | null;
    if (moveBtn) {
      void moveClipInTimeline(
        Number(moveBtn.dataset.moveClip),
        Number(moveBtn.dataset.dir) === -1 ? -1 : 1,
      );
      return;
    }
    const nudgeBtn = (e.target as HTMLElement).closest("[data-nudge-clip]") as HTMLElement | null;
    if (nudgeBtn) {
      void nudgeClipDuration(Number(nudgeBtn.dataset.nudgeClip), Number(nudgeBtn.dataset.step));
      return;
    }
    const dupBtn = (e.target as HTMLElement).closest("[data-dup-clip]") as HTMLElement | null;
    if (dupBtn) {
      void duplicateClipInTimeline(Number(dupBtn.dataset.dupClip));
      return;
    }
    const splitBtn = (e.target as HTMLElement).closest("[data-split-clip]") as HTMLElement | null;
    if (splitBtn) {
      void splitClipInTimeline(Number(splitBtn.dataset.splitClip));
      return;
    }
    const btn = (e.target as HTMLElement).closest("[data-del-clip]") as HTMLElement | null;
    if (!btn) return;
    void removeClipFromTimeline(Number(btn.dataset.delClip));
  });

  // 批量设置片段时长：点「全部设为此时长」把全部片段改成输入值。
  el("batch-all-btn").addEventListener("click", () => void setAllClipDurations());

  // 新增轨道：点「＋ 新增轨道」按所选类型加一条空轨道。
  el("add-track-btn").addEventListener("click", () => void addTrack());

  // 轨道表头按钮：✎ 改名（行内输入框）、✕ 删除空轨道；主轨没有
  // 删除按钮。点按在输入框里时不触发（输入框自己处理回车 / 失焦）。
  el("track").addEventListener("click", (e) => {
    if (!timeline) return;
    const target = e.target as HTMLElement;
    if (target.closest("input")) return;
    const renameBtn = target.closest("[data-rename-track]") as HTMLElement | null;
    if (renameBtn) {
      const head = renameBtn.closest(".track-lane-head") as HTMLElement | null;
      if (head) startRenameTrack(renameBtn.dataset.renameTrack ?? "", head);
      return;
    }
    const delBtn = target.closest("[data-delete-track]") as HTMLElement | null;
    if (!delBtn) return;
    void deleteTrack(delBtn.dataset.deleteTrack ?? "");
  });

  // 批量缩放片段时长：点「按比例缩放」把全部片段时长乘以输入倍数。
  el("batch-scale-btn").addEventListener("click", () => void scaleAllClipDurations());

  // 批量输入框即时校验（PUSH-106）：输批量时长 / 倍数时即时刷新
  // 提示与按钮禁用（> 0、缩放后无 0 秒片段、字幕缩放后不越界）。
  el("batch-duration-input").addEventListener("input", () => refreshBatchHints());
  el("batch-scale-input").addEventListener("input", () => refreshBatchHints());

  // 微调步进可配：改下拉框后更新当前步进并重建片段表（按钮文案与
  // 「−步进」置灰边界跟着变）；非法值不做任何事。
  el<HTMLSelectElement>("nudge-step-select").addEventListener("change", (e) => {
    const v = Number((e.target as HTMLSelectElement).value);
    if (![0.1, 0.5, 1].includes(v)) return;
    nudgeStep = v;
    renderClips();
  });

  el("subtitle-rows").addEventListener("input", (e) => {
    if (!timeline) return;
    const input = e.target as HTMLInputElement;
    const idx = Number(input.dataset.sub);
    const field = input.dataset.field;
    if (!Number.isInteger(idx) || !timeline.subtitles[idx]) return;
    if (field === "start" || field === "end") {
      const v = Number(input.value);
      if (Number.isFinite(v)) timeline.subtitles[idx][field] = v;
      // PUSH-105：改起止时即时校验提示（开始 ≥ 0、开始 < 结束、
      // 结束 ≤ 总时长），非法就红框 + 行内原因。
      refreshSubtitleRangeHints();
      // PUSH-107：字幕起止改了，平移的合法性可能变，一起重算
      // （第 1 条开始改成 1 秒后，前移 1 秒就从非法变合法）。
      refreshBatchValidationHints();
    } else if (field === "text") {
      timeline.subtitles[idx].text = input.value;
    }
    scheduleValidation();
  });

  el("subtitle-rows").addEventListener("click", (e) => {
    if (!timeline) return;
    const btn = (e.target as HTMLElement).closest("[data-del-sub]") as HTMLElement | null;
    if (!btn) return;
    void removeSubtitleFromTimeline(Number(btn.dataset.delSub));
  });

  el("add-subtitle-btn").addEventListener("click", () => {
    void addSubtitleToTimeline();
  });

  // 字幕批量平移：点「整体前移 / 后移」把全部字幕一起平移输入框里的秒数。
  el("shift-subtitles-back-btn").addEventListener("click", () => void shiftAllSubtitles(-1));
  el("shift-subtitles-forward-btn").addEventListener("click", () => void shiftAllSubtitles(1));

  // 字幕平移输入框即时校验（PUSH-106）：输秒数时即时刷新提示与
  // 前移 / 后移按钮禁用（秒数 > 0、平移后字幕仍在 [0, 总时长] 内）。
  el("subtitle-shift-input").addEventListener("input", () => refreshSubtitleShiftHints());

  // 轨道拖拽：按住片段右边缘拖动改时长；按住片段块身拖到某轨某
  // 时间点落点（place_clip，横向位移换算落点时间、纵向定目标轨）。
  el("track").addEventListener("pointerdown", (e) => {
    if (!timeline) return;
    const handle = (e.target as HTMLElement).closest("[data-handle]") as HTMLElement | null;
    if (handle) {
      const idx = Number(handle.dataset.handle);
      const clip = timeline.clips[idx];
      if (!clip) return;
      // 拖拽开始时拍快照（拖前状态）；松手时若时长真变了才进栈。
      dragSnapshot = snapshotTimeline();
      dragState = { index: idx, startX: e.clientX, startDuration: clip.duration, pointerId: e.pointerId };
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const block = (e.target as HTMLElement).closest("[data-track-clip]") as HTMLElement | null;
    if (!block) return;
    const idx = Number(block.dataset.trackClip);
    if (!Number.isInteger(idx) || !timeline.clips[idx]) return;
    // 落点拖拽：记下拖前窗口开始（毫秒），松手时落点 = 它 + 横向位移；
    // 只点住不动时松手什么都不做（endMoveDrag 里 4px 阈值判断）。
    const clipTrack = timeline.clips[idx].track ?? DEFAULT_TRACK_ID;
    const startMs =
      trackWindows(timeline, clipTrack).find((w) => w.index === idx)?.startMs ?? 0;
    moveDragState = {
      index: idx,
      pointerId: e.pointerId,
      targetTrack: null,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startMs,
    };
    block.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  document.addEventListener("pointermove", (e) => onDragMove(e));
  document.addEventListener("pointerup", () => void endDrag());
  document.addEventListener("pointercancel", () => void endDrag());
  document.addEventListener("pointermove", (e) => onMoveDragMove(e));
  document.addEventListener("pointerup", () => void endMoveDrag());
  document.addEventListener("pointercancel", () => void endMoveDrag());

  // BGM 选择：点曲目设为时间线 bgm，改音量、移除都自动重校验。
  el("bgm-tracks").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-bgm-track]") as HTMLElement | null;
    if (!btn) return;
    void selectBgmTrack(btn.dataset.bgmTrack as string);
  });

  el<HTMLInputElement>("bgm-volume-input").addEventListener("input", (e) => {
    if (!timeline?.bgm) return;
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) timeline.bgm.volume = Math.min(1, Math.max(0, v));
    renderMeta();
    scheduleValidation();
  });

  el("bgm-remove-btn").addEventListener("click", () => {
    void removeBgm();
  });

  el<HTMLInputElement>("wave-file-input").addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void (async () => {
      const buf = await file.arrayBuffer();
      await decodeAndDraw(buf, file.name);
    })();
  });
  el("wave-bgm-btn").addEventListener("click", () => void runWaveformFromBgm());

  el("preview-play-btn").addEventListener("click", () => void playPreview());
  el("preview-stop-btn").addEventListener("click", () => stopPreview());

  el("validate-btn").addEventListener("click", () => void runValidation());

  el<HTMLInputElement>("output-input").addEventListener("input", (e) => {
    outputName = (e.target as HTMLInputElement).value.trim() || "agent-cut-output.mp4";
  });

  el("plan-btn").addEventListener("click", () => void runPlanPreview());

  el("render-btn").addEventListener("click", () => void runRender());

  el("add-root-btn").addEventListener("click", () => void runAddRoot());
  el("media-search-btn").addEventListener("click", () => void runMediaSearch());
  el("pick-mobile-btn").addEventListener("click", () => void runPickMobileMedia());

  // 一键加到时间线：媒体搜索结果与手机选择结果里的按钮（事件委托，
  // 列表由 innerHTML 重绘）。点后把对应文件追加为最后一个片段。
  el("media-result").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-add-clip]") as HTMLElement | null;
    if (!btn || !mediaItems) return;
    const m = mediaItems[Number(btn.dataset.addClip)];
    if (!m) return;
    void (async () => {
      mediaNote = await addClipToTimeline(m.path, m.kind, m.probe);
      renderMedia();
    })();
  });
  el("pick-result").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-add-pick]") as HTMLElement | null;
    if (!btn || !pickedMedia) return;
    const m = pickedMedia[Number(btn.dataset.addPick)];
    if (!m || !m.is_path) return;
    void (async () => {
      pickCopyNote = await addClipToTimeline(m.display, kindOfPath(m.display), null);
      renderPickResult();
    })();
  });

  el("check-update-btn").addEventListener("click", () => void runCheckUpdate());
  el("install-update-btn").addEventListener("click", () => void runInstallUpdate());

  // 撤销 / 重做：顶栏按钮 + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y。
  el("undo-btn").addEventListener("click", () => void undoTimeline());
  el("redo-btn").addEventListener("click", () => void redoTimeline());
  document.addEventListener("keydown", (e) => {
    // 输入框里按 Ctrl+Z 走浏览器原生文本撤销，不抢。
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT")
    )
      return;
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      void undoTimeline();
    } else if ((key === "z" && e.shiftKey) || key === "y") {
      e.preventDefault();
      void redoTimeline();
    }
  });

  // 行内输入（时长 / 字幕 / 转场 / 标题 / 帧率 / BGM 音量）的
  // 撤销支持：聚焦时拍快照，失焦（change）时把差量发成命令
  // （core 接管时）或压入本地快照栈（浏览器预览）。
  document.addEventListener("focusin", (e) => {
    void commitPendingEdit();
    const target = e.target as HTMLElement | null;
    if (!timeline || !target) return;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (!target.closest("#editor-card, #bgm-card")) return;
    pendingEditSnapshot = snapshotTimeline();
  });
  document.addEventListener("change", () => void commitPendingEdit());
  el<HTMLInputElement>("media-search-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runMediaSearch();
  });
}

// ---------- 启动 ----------

renderShell();
wireEvents();
renderMedia();
renderUpdate();
updateTauriBadge();
void detectCurrentVersion();
// 先探测一次 Tauri 是否可用，让角标尽早给出正确状态。
void (async () => {
  await callTauri("get_timeline", { json: serializeTimeline(SAMPLE_TIMELINE) });
  updateTauriBadge();
})();
