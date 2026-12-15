// agent-cut 项目文件格式版本化与未知字段容忍（Concat 计划 P0-3）
// 的纯函数 node 断言：直接 import src/timeline.ts（Node 24 类型剥离，
// 无需编译），覆盖 parseTimeline / serializeTimeline 的版本与 extra 行为。
//
// 跑法：`npm run test:timeline`（或 `node e2e/timeline-format.mjs`）。
// 退出码 0 = 全部通过。
//
// 断言：
//  1. 旧文件缺失 "agent-cut-project" 时按版本 1 加载；
//  2. 版本 1 正常加载；
//  3. 版本 2 明确报错拒绝（含版本号）；
//  4. 版本 0 明确报错拒绝；
//  5. 版本号是字符串 "1" 时明确报错拒绝（不做宽容转换）；
//  6. 未知顶层字段解析后进 extra，序列化写回、再解析仍在；
//  7. 未知 clip 字段解析后进 extra，序列化写回、再解析仍在；
//  8. 含未知字段的文件往返后已知字段与校验结果不变；
//  9. 内置示例时间线自带版本 1，序列化后首个字段就是版本号；
// 10. 无未知字段的文件序列化后不含 extra 键。
// 11. 旧名单词 fade 解析时归一化为 cross-fade；五种新类型都校验通过；
// 12. 非法转场类型校验报错（错误里点名该类型）。
// 13. 总时长整数毫秒求和：0.1+0.2+0.3 减 0.1+0.1 转场重叠 = 精确 0.4；
// 14. 总时长保留后端切出的 0.75 秒精度（0.75+0.75-0.5 = 精确 1）；
// 15. 字幕平移毫秒整数算：0.05+0.1 = 0.15（不再四舍五入到 0.2）；
// 16. 字幕缩放毫秒整数算：0.75×0.5 = 0.375（不再抹成 0.4）；
// 17. formatSecs 去尾零显示：0.75 → "0.75 秒"，3 → "3 秒"，null → "—"；
// 18. defaultClipDuration 按毫秒取整：probe 0.7512 → 0.751（不再抹成 0.8）；
// 19. 校验报错文案说 0.75 不说 0.8（转场等于相邻片段时长时）；
// 20. shot_list 用短格式写 0.75s（不再写 0.8s）。
// 21. 双轨文件解析：tracks 与每片段 track 保留，序列化往返不变；
//     主轨是第一条 video 轨。
// 22. 旧文件（无 tracks、无 clip track）迁移到主轨 v1。
// 23. 总时长只计主轨：叠加轨片段不拉长总时长；主轨间转场重叠仍扣除；
//     跨轨转场不参与主轨重叠扣除。
// 24. 校验：跨轨转场休眠不拒绝（PUSH-101）、片段轨道不存在拒绝、
//     轨道 id 重复拒绝、轨道类型非法时解析抛错。
// 25. 校验：标题轨纯文字片段 src 可空须有 caption，其他轨 src 空仍拒绝。
// 26. 新增轨道建议 id 与默认名：按类型前缀取最小未用序号。
// 27. trackWindows：顺序放置 / 显式 start / 转场重叠的窗口位置。
// 28. start 解析保留、序列化写回、无 start 时不写 start 键。
// 29. 校验：显式 start 为负拒绝、主轨显式 start 通过（PUSH-84）、
//     主轨重叠仍拒绝。
// 30. 校验：同轨重叠拒绝、转场连入须等于顺序位置（等于时通过）。
// 31. simulatePlaceClip：首选轨放得下、原位置 noop。
// 32. simulatePlaceClip：首选轨被占 → 自动换同种空轨。
// 33. simulatePlaceClip：没有空轨道 → 新建一轨。
// 34. simulatePlaceClip：主轨接受落点、带显式 start（PUSH-86）。
// 35. simulatePlaceClip：带转场 / 负落点 / 未知轨道拒绝。
// 36. 总时长计主轨空隙：中间空隙拉长总时长，叠加轨仍不计。
// 37. 空白段底色：gap_color 解析保留、序列化写回、缺失时不写键；
//     validateLocally 接受 #RRGGBB、拒绝非 hex。
// 38. 空白段底色 hex 校验：isValidGapColor 只接受 #RRGGBB。
// 39. 标题卡底色：title_card_color 解析保留、序列化写回、缺失时
//     不写键；validateLocally 接受 #RRGGBB、拒绝非 hex。
// 40. hex 颜色通用校验：isValidHexColor 只接受 #RRGGBB
//     （与 isValidGapColor 同规则，PUSH-92 起共用）。
// 41. 字幕底色：subtitle_bg_color 解析保留、序列化写回、缺失时
//     不写键；validateLocally 接受 #RRGGBB、拒绝非 hex。
// 42. 字幕底框透明度：subtitle_bg_opacity 解析保留、序列化写回、
//     缺失时不写键；validateLocally 接受 0–100 整数、拒绝 101 /
//     负数 / 小数 / 非数字。
// 43. 稀疏转场（PUSH-96）：叠加轨转场在全局顺序末尾仍生效——
//     片段 [主轨、主轨、叠加、叠加]、转场 index 2；旧稠密文件
//     （无 index）按数组位置读入、保存时写出 left / right
//     （PUSH-101）；重复 id 对拒绝、越界 index 解析抛错、跨轨
//     的对休眠不拒绝。
// 44. 转场跟随片段走（PUSH-101：按 id 对认）：删除丢弃涉及被删
//     片段的转场；移动 / 换轨 / 复制时转场保留、暂时不相邻的休
//     眠、恢复相邻即恢复；分割时左边界归前一半、右边界改认后一半。
// 45. 添加 / 删除转场（PUSH-98）：无转场的边界可新建（默认类型
//     交叉淡化、时长 0.5 秒，总时长减去重叠）；已有转场的边界再
//     添加、跨轨边界、越界边界、时长不短于片段时都拒绝、不改时间
//     线；删除已有转场后总时长恢复，删除不存在的转场拒绝。
// 46. 新建转场自选时长 / 类型（PUSH-99）：新建时传 1 秒淡入黑场
//     就按 1 秒淡入黑场建、总时长按新时长减；时长不短于片段时
//     拒绝、时间线原样不动（与后端 AddTransition 同规则，界面
//     新建输入框 / 下拉框读的就是这组值）。
// 47. 稳定 Clip id（PUSH-100）：旧文件（无 id）解析后每片得
//     clip-{n} 且互不相同；序列化写出 id、再解析后 id 不变；
//     已有 id 原样保留；nextClipId 取最大后缀 + 1 且不复用。
// 48. 转场按片段 id 对认（PUSH-101）：旧文件 index 转场迁移为
//     id 对、保存写出 left / right 不写 index；重复 id 加载时
//     重命名、迁移后的转场指向重命名后的 id；删片段丢弃转场、
//     移开再移回转场不丢、暂时不相邻时保留、分割改认后一半。
// 49. 休眠转场按 id 对改 / 删（PUSH-102）：没有边界的休眠对用
//     setTransitionDurationByIds / setTransitionTypeByIds /
//     removeTransitionByIds 改时长 / 类型 / 删除；未知 id 与非法
//     时长拒绝、时间线不动；删一条后其余原样不动；移回相邻后
//     改过的值仍在、恢复生效。
// 50. 转场时长即时校验（PUSH-103）：纯函数
//     validateTransitionDuration——合法（> 0 且短于两片中较短一
//     片）返回 null，0 / 负数 / 等于或长于较短一片 / 非数字返回
//     中文原因，未知 id 返回“没有连接片段”；休眠对按它连接的两
//     片算（与 addTransition / setTransitionDurationByIds 同规则）。
//     行内提示、按钮禁用与失焦回滚是 main.ts 的 DOM 行为，见
//     e2e/interaction.mjs 第 32 项。
// 51. 片段时长与字幕起止即时校验（PUSH-105）：纯函数
//     validateClipDuration——合法（> 0）返回 null，0 / 负数 /
//     非数字返回“片段时长必须大于 0”（后端对片段时长没有上限，
//     60 秒只是前端微调 / 拖拽的上限）；纯函数
//     validateSubtitleRange——合法（开始 ≥ 0、开始 < 结束、
//     结束 ≤ 总时长）返回 null，否则返回带具体秒数的中文原因。
//     行内提示与失焦回滚是 main.ts 的 DOM 行为，见
//     e2e/interaction.mjs 第 33 项。
// 52. 批量输入框即时校验（PUSH-106）：纯函数
//     validateBatchDuration——合法（> 0）返回 null，0 / 负数 /
//     非数字返回“批量时长必须大于 0”；纯函数 validateBatchScale
//     ——倍数合法返回 null，0 / 负数 / 非数字返回“缩放倍数必须
//     大于 0”，倍数合法但缩放后某片段变 0 秒时点名该片段与当前
//     时长、字幕缩放后越界时复用 scaleSubtitles 的原因（带具体
//     秒数）；纯函数 validateSubtitleShift——按方向判：秒数 ≤ 0
//     或非数字返回“请输入大于 0 的平移秒数。”，前移早于 0 秒 /
//     后移超出总时长时各有具体原因，合法返回 null。行内提示与
//     按钮禁用是 main.ts 的 DOM 行为，见 e2e/interaction.mjs
//     第 34 项。
// 53. 批量即时校验的刷新前提（PUSH-107）：纯函数
//     validateSubtitleShift——示例时间线默认平移 1 秒前后都非法
//     （第 1 条从 0 开始、第 4 条到总时长 10.5 秒），0.5 秒同样
//     前后都非法，所以改默认值不能解决问题，加载后刷新会同时
//     禁用两个平移按钮；纯函数 validateBatchScale——同一倍数在
//     缩放成功前后合法性会翻转（4 秒片段 ×0.5 合法，缩放成功后
//     片段 2 秒、字幕减半，同一倍数 0.5 就非法），提交成功后的
//     刷新就是要把这个变化反映到按钮与提示上。DOM 的刷新点见
//     e2e/interaction.mjs 第 35 项。
// 54. 稳定 Clip id 第三步验证（PUSH-108）：四片时间线移开再移
//     回——一次打乱（a 移到位置 2、再把 c 移到末尾，[b, a, d, c]）
//     后三条转场全休眠、总时长 12 秒；移回原位后三条全恢复、总
//     时长回到 10.5 秒，序列化与移开前逐字节一致（转场对、类型、
//     时长一个不少）。第 48 项已覆盖单步移动的休眠与恢复，这里
//     补的是批量打乱 + 序列化不变这一层。
// 55. 工程时间到画面坐标的映射与缩放。
// 56. 歧义转场加载拒绝（PUSH-110）：手写文件里某个片段 id 出现
//     两次以上、且某条转场用 left / right 指了这个重复 id 时，
//     parseTimeline 抛错并点名该 id（不再静默改认第一个同 id 片
//     段）；同文件把转场改成 index 形式仍能加载、重复 id 被重命
//     名；只有重复 id、无转场指它时同样正常加载。

import assert from "node:assert/strict";
import {
  PROJECT_FORMAT_VERSION,
  SAMPLE_TIMELINE,
  addTransition,
  defaultClipDuration,
  formatSecs,
  formatSecsNum,
  formatSecsShort,
  followTransitionsOnRemove,
  followTransitionsOnSplit,
  isValidGapColor,
  isValidHexColor,
  laneTimeToX,
  mainTrackId,
  nextClipId,
  parseTimeline,
  removeTransition,
  removeTransitionByIds,
  scaleSubtitles,
  serializeTimeline,
  setTransitionDurationByIds,
  setTransitionTypeByIds,
  shiftSubtitles,
  simulatePlaceClip,
  suggestTrack,
  totalDuration,
  trackWindows,
  transitionBoundary,
  validateBatchDuration,
  validateBatchScale,
  validateClipDuration,
  validateLocally,
  validateSubtitleRange,
  validateSubtitleShift,
  validateTransitionDuration,
} from "../src/timeline.ts";

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

const base = {
  title: "test",
  aspect: "9:16",
  fps: 30,
  // 两个片段才能让那条转场合法：PUSH-96 起转场越界（没有后一片
  // 可连接）校验拒绝，单片段时间线不能带转场。
  clips: [
    { src: "a.webp", duration: 3 },
    { src: "b.webp", duration: 3 },
  ],
  transitions: [{ type: "fade", duration: 0.5 }],
  bgm: null,
  subtitles: [{ start: 0, end: 3, text: "雪夜青溪" }],
};

check("缺失版本号按版本 1 加载", () => {
  const t = parseTimeline(structuredClone(base));
  assert.equal(t["agent-cut-project"], 1);
  assert.equal(t["agent-cut-project"], PROJECT_FORMAT_VERSION);
});

check("版本 1 正常加载", () => {
  const t = parseTimeline({ ...structuredClone(base), "agent-cut-project": 1 });
  assert.equal(t["agent-cut-project"], 1);
  assert.equal(validateLocally(t).ok, true);
});

check("版本 2 明确报错拒绝", () => {
  assert.throws(
    () => parseTimeline({ ...structuredClone(base), "agent-cut-project": 2 }),
    /不支持的 agent-cut 项目版本 2/,
  );
});

check("版本 0 明确报错拒绝", () => {
  assert.throws(
    () => parseTimeline({ ...structuredClone(base), "agent-cut-project": 0 }),
    /不支持的 agent-cut 项目版本 0/,
  );
});

check("版本号是字符串时明确报错拒绝", () => {
  assert.throws(
    () => parseTimeline({ ...structuredClone(base), "agent-cut-project": "1" }),
    /不支持的 agent-cut 项目版本 1/,
  );
});

check("未知顶层字段往返保留", () => {
  const raw = {
    ...structuredClone(base),
    "agent-cut-project": 1,
    "future-flag": true,
    notes: { author: "future-app" },
  };
  const t = parseTimeline(raw);
  assert.equal(t.extra?.["future-flag"], true);
  assert.deepEqual(t.extra?.notes, { author: "future-app" });
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out["future-flag"], true);
  assert.deepEqual(out.notes, { author: "future-app" });
  const t2 = parseTimeline(out);
  assert.equal(t2.extra?.["future-flag"], true);
});

check("未知 clip 字段往返保留", () => {
  const raw = {
    ...structuredClone(base),
    "agent-cut-project": 1,
    clips: [{ src: "a.webp", duration: 3, effect: "glow", "effect-strength": 0.8 }],
    // 单片段没有转场可连（PUSH-101：带转场的单片段文件解析即抛错，
    // 与后端 from_json 拒绝一致）。
    transitions: [],
  };
  const t = parseTimeline(raw);
  assert.equal(t.clips[0].extra?.effect, "glow");
  assert.equal(t.clips[0].extra?.["effect-strength"], 0.8);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.clips[0].effect, "glow");
  assert.equal(out.clips[0]["effect-strength"], 0.8);
  const t2 = parseTimeline(out);
  assert.equal(t2.clips[0].extra?.effect, "glow");
});

check("含未知字段的文件往返后校验仍通过、已知字段不变", () => {
  const raw = {
    ...structuredClone(base),
    "agent-cut-project": 1,
    "future-flag": true,
    clips: [
      { src: "a.webp", duration: 3, effect: "glow" },
      { src: "b.webp", duration: 3 },
    ],
  };
  const t = parseTimeline(raw);
  const t2 = parseTimeline(JSON.parse(serializeTimeline(t)));
  assert.equal(validateLocally(t2).ok, true);
  assert.equal(t2.title, "test");
  assert.equal(t2.clips[0].src, "a.webp");
  assert.equal(t2.clips[0].duration, 3);
});

check("内置示例时间线自带版本 1，序列化后首字段是版本号", () => {
  assert.equal(SAMPLE_TIMELINE["agent-cut-project"], 1);
  const out = serializeTimeline(SAMPLE_TIMELINE);
  assert.equal(Object.keys(JSON.parse(out))[0], "agent-cut-project");
  assert.equal(JSON.parse(out)["agent-cut-project"], 1);
});

check("无未知字段的文件序列化后不含 extra 键", () => {
  const t = parseTimeline(structuredClone(base));
  const out = JSON.parse(serializeTimeline(t));
  assert.equal("extra" in out, false);
  assert.equal("extra" in out.clips[0], false);
});

check("旧名单词 fade 归一化为 cross-fade，五种新类型都校验通过", () => {
  const t = parseTimeline(structuredClone(base));
  assert.equal(t.transitions[0].type, "cross-fade");
  assert.equal(validateLocally(t).ok, true);
  for (const type of ["cross-fade", "fade-black", "fade-white", "wipe-left", "wipe-right", "dissolve"]) {
    const raw = structuredClone(base);
    raw.transitions[0].type = type;
    const tt = parseTimeline(raw);
    assert.equal(tt.transitions[0].type, type);
    assert.equal(validateLocally(tt).ok, true, `${type} 应校验通过`);
  }
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.transitions[0].type, "cross-fade");
});

check("非法转场类型校验报错并点名该类型", () => {
  const raw = structuredClone(base);
  raw.transitions[0].type = "spin";
  const t = parseTimeline(raw);
  assert.equal(t.transitions[0].type, "spin");
  const v = validateLocally(t);
  assert.equal(v.ok, false);
  assert.match(v.errors.join("；"), /片段 1 → 片段 2.*类型 "spin" 不支持/);
});

function msTimeline() {
  return parseTimeline({
    title: "ms",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 0.1 },
      { src: "b.webp", duration: 0.2 },
      { src: "c.webp", duration: 0.3 },
    ],
    transitions: [
      { type: "cross-fade", duration: 0.1 },
      { type: "cross-fade", duration: 0.1 },
    ],
    bgm: null,
    subtitles: [{ start: 0, end: 0.4, text: "ms" }],
  });
}

check("总时长整数毫秒求和：0.1+0.2+0.3-0.1-0.1 = 精确 0.4", () => {
  assert.equal(totalDuration(msTimeline()), 0.4);
});

check("总时长保留 0.75 秒精度：0.75+0.75-0.5 = 精确 1", () => {
  const t = parseTimeline({
    title: "split",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 0.75 },
      { src: "b.webp", duration: 0.75 },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.equal(totalDuration(t), 1);
});

check("字幕平移毫秒整数算：0.05+0.1 = 0.15，不抹成 0.2", () => {
  const res = shiftSubtitles([{ start: 0.05, end: 0.75, text: "x" }], 2, 0.1);
  assert.equal(res.ok, true);
  assert.equal(res.shifted[0].start, 0.15);
  assert.equal(res.shifted[0].end, 0.85);
});

check("字幕缩放毫秒整数算：0.75×0.5 = 0.375，不抹成 0.4", () => {
  const res = scaleSubtitles([{ start: 0, end: 0.75, text: "x" }], 2, 0.5);
  assert.equal(res.ok, true);
  assert.equal(res.scaled[0].end, 0.375);
});

check("formatSecs 去尾零显示：0.75 / 3 / null", () => {
  assert.equal(formatSecs(0.75), "0.75 秒");
  assert.equal(formatSecs(3), "3 秒");
  assert.equal(formatSecs(10.5), "10.5 秒");
  assert.equal(formatSecs(null), "—");
  assert.equal(formatSecsShort(0.75), "0.75s");
  assert.equal(formatSecsNum(5.25), "5.25");
  assert.equal(formatSecsShort(1), "1s");
});

check("defaultClipDuration 按毫秒取整：probe 0.7512 → 0.751", () => {
  assert.equal(defaultClipDuration("video", { duration_secs: 0.7512 }), 0.751);
});

check("校验报错文案说 0.75 不说 0.8", () => {
  const t = parseTimeline({
    title: "t",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 0.75 },
      { src: "b.webp", duration: 0.75 },
    ],
    transitions: [{ type: "cross-fade", duration: 0.75 }],
    bgm: null,
    subtitles: [],
  });
  const v = validateLocally(t);
  assert.equal(v.ok, false);
  assert.match(v.errors.join("；"), /0\.75/);
  assert.doesNotMatch(v.errors.join("；"), /0\.8/);
});

check("shot_list 用短格式写 0.75s", () => {
  const t = parseTimeline({
    title: "shot",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 0.1 },
      { src: "b.webp", duration: 3 },
    ],
    transitions: [{ type: "cross-fade", duration: 0.05 }],
    bgm: null,
    subtitles: [],
  });
  const v = validateLocally(t);
  assert.equal(v.ok, true);
  assert.match(v.shot_list[0], /\(0\.1s\)/);
});

function twoTrackTimeline() {
  return parseTimeline({
    title: "two-track",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
      { src: "c.webp", duration: 10, track: "v2" },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
}

check("双轨文件解析：tracks 与每片段 track 保留，往返不变，主轨是第一条 video 轨", () => {
  const t = twoTrackTimeline();
  assert.equal(t.tracks.length, 2);
  assert.equal(t.tracks[1].id, "v2");
  assert.equal(t.tracks[1].kind, "video");
  assert.equal(t.clips[2].track, "v2");
  assert.equal(mainTrackId(t), "v1");
  assert.equal(validateLocally(t).ok, true);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.tracks.length, 2);
  assert.equal(out.clips[2].track, "v2");
  const t2 = parseTimeline(out);
  assert.equal(t2.tracks[1].name, "V2");
  assert.equal(t2.clips[2].track, "v2");
});

check("旧文件（无 tracks、无 clip track）迁移到主轨 v1", () => {
  const t = parseTimeline(structuredClone(base));
  assert.equal(t.tracks.length, 1);
  assert.equal(t.tracks[0].id, "v1");
  assert.equal(t.tracks[0].kind, "video");
  assert.equal(t.clips[0].track, "v1");
  assert.equal(mainTrackId(t), "v1");
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.tracks[0].id, "v1");
  assert.equal(out.clips[0].track, "v1");
});

check("总时长只计主轨：叠加轨 10 秒不拉长总时长，主轨间转场重叠仍扣除", () => {
  const t = twoTrackTimeline();
  assert.equal(totalDuration(t), 5.5);
  // 转场连的是主轨内相邻两片才扣：改成跨轨转场（v1→v2）就不扣。
  const cross = parseTimeline({
    title: "cross",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "c.webp", duration: 10, track: "v2" },
      { src: "b.webp", duration: 3, track: "v1" },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.equal(totalDuration(cross), 6);
});

check("校验：跨轨转场休眠不拒绝、未知轨道 / 重复轨道 id 拒绝，非法轨道类型解析抛错", () => {
  // PUSH-101：跨轨的对只是休眠——加载、校验都通过，渲染为硬切
  // （总时长只计主轨一片：3 秒，不扣重叠）；移回同轨即恢复。
  const cross = parseTimeline({
    title: "cross",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v2" },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.equal(validateLocally(cross).ok, true);
  assert.equal(totalDuration(cross), 3);
  // 全局相邻所以仍有边界（界面上能看到、可删除）。
  assert.equal(transitionBoundary(cross, cross.transitions[0]), 0);

  const unknown = twoTrackTimeline();
  unknown.clips[0].track = "v9";
  const v2 = validateLocally(unknown);
  assert.equal(v2.ok, false);
  assert.match(v2.errors.join("；"), /片段 1 的轨道 "v9" 不存在/);

  const dup = twoTrackTimeline();
  dup.tracks.push({ id: "v1", kind: "audio", name: "A1" });
  const v3 = validateLocally(dup);
  assert.equal(v3.ok, false);
  assert.match(v3.errors.join("；"), /轨道 id "v1" 重复/);

  assert.throws(
    () =>
      parseTimeline({
        ...structuredClone(base),
        tracks: [{ id: "x", kind: "3d", name: "X" }],
      }),
    /类型 "3d" 不支持/,
  );
});

check("校验：标题轨纯文字片段 src 可空须有 caption，其他轨 src 空仍拒绝", () => {
  const textOnly = parseTimeline({
    title: "titles",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "t1", kind: "title", name: "标题" },
    ],
    clips: [
      { src: "a.webp", duration: 2, track: "v1" },
      { src: "", duration: 1, track: "t1", caption: "第一章" },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  assert.equal(validateLocally(textOnly).ok, true);

  // 标题轨上空 src 且无 caption 仍拒绝。
  const noCaption = structuredClone(textOnly);
  noCaption.clips[1].caption = undefined;
  const v1 = validateLocally(noCaption);
  assert.equal(v1.ok, false);
  assert.match(v1.errors.join("；"), /片段 2 的 src 为空/);

  // 主轨上有 caption 也不能空 src。
  const mainEmpty = structuredClone(textOnly);
  mainEmpty.clips[0].src = "";
  mainEmpty.clips[0].caption = "第一章";
  const v2 = validateLocally(mainEmpty);
  assert.equal(v2.ok, false);
  assert.match(v2.errors.join("；"), /片段 1 的 src 为空/);
});

check("新增轨道建议 id 与默认名：按类型前缀取最小未用序号", () => {
  const t = twoTrackTimeline();
  assert.deepEqual(suggestTrack(t, "video"), { id: "v3", name: "V3" });
  assert.deepEqual(suggestTrack(t, "audio"), { id: "a1", name: "A1" });
  assert.deepEqual(suggestTrack(t, "title"), { id: "t1", name: "T1" });
  // 删掉 v2 再新增会复用 v2（与后端 next_track_id 同规则）。
  t.tracks = t.tracks.filter((tr) => tr.id !== "v2");
  assert.deepEqual(suggestTrack(t, "video"), { id: "v2", name: "V2" });
});

// 落点拖拽共用夹具：v1 有 a(3)、b(3)（转场 0.5 相连），v2 有
// c(4)、d(2)；c、d 都没有转场连接，可自由落点。
function placeFixture(withV3 = false) {
  return parseTimeline({
    title: "place",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
      ...(withV3 ? [{ id: "v3", kind: "video", name: "V3" }] : []),
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
      { src: "c.webp", duration: 4, track: "v2" },
      { src: "d.webp", duration: 2, track: "v2" },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
}

check("trackWindows：顺序放置 / 显式 start / 转场重叠的窗口位置", () => {
  const t = placeFixture();
  // 主轨：a 0..3，b 从 3 − 0.5 转场重叠 = 2.5 起。
  assert.deepEqual(trackWindows(t, "v1"), [
    { index: 0, startMs: 0, endMs: 3000 },
    { index: 1, startMs: 2500, endMs: 5500 },
  ]);
  // 叠加轨：c 0..4，d 顺序跟在 4 起。
  assert.deepEqual(trackWindows(t, "v2"), [
    { index: 2, startMs: 0, endMs: 4000 },
    { index: 3, startMs: 4000, endMs: 6000 },
  ]);
  // c 显式落到 2 秒：c 2..6，d 顺序跟在 6 起。
  t.clips[2].start = 2;
  assert.deepEqual(trackWindows(t, "v2"), [
    { index: 2, startMs: 2000, endMs: 6000 },
    { index: 3, startMs: 6000, endMs: 8000 },
  ]);
});

check("start 解析保留、序列化写回、无 start 时不写 start 键", () => {
  const t = placeFixture();
  t.clips[2].start = 2;
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.clips[2].start, 2);
  assert.equal("start" in out.clips[0], false);
  assert.equal("start" in out.clips[3], false);
  // 字段顺序与后端 serde 一致：src、duration、track、start、caption、id。
  assert.deepEqual(Object.keys(out.clips[2]), ["src", "duration", "track", "start", "id"]);
  const t2 = parseTimeline(out);
  assert.equal(t2.clips[2].start, 2);
  assert.equal(t2.clips[0].start, undefined);
  assert.equal(validateLocally(t2).ok, true);
});

check("校验：显式 start 为负拒绝、主轨显式 start 通过、主轨重叠仍拒绝", () => {
  const neg = placeFixture();
  neg.clips[2].start = -1;
  const v1 = validateLocally(neg);
  assert.equal(v1.ok, false);
  assert.match(v1.errors.join("；"), /片段 3 的开始时间不能为负/);

  // PUSH-84：主轨也可自由落点——去掉转场后，a 从 1 秒起，
  // b 顺序跟在 4 秒起，总时长 7 秒（a 1..4，b 4..7）。
  const onMain = placeFixture();
  onMain.transitions = [];
  onMain.clips[0].start = 1;
  assert.equal(validateLocally(onMain).ok, true);
  assert.equal(totalDuration(onMain), 7);
  assert.deepEqual(trackWindows(onMain, "v1"), [
    { index: 0, startMs: 1000, endMs: 4000 },
    { index: 1, startMs: 4000, endMs: 7000 },
  ]);
  // 主轨重叠仍拒绝：b 落到 3.5 秒，与 a（1..4）重叠。
  onMain.clips[1].start = 3.5;
  const v2 = validateLocally(onMain);
  assert.equal(v2.ok, false);
  assert.match(v2.errors.join("；"), /片段 2 与同轨上一个片段重叠/);
});

check("校验：同轨重叠拒绝、转场连入须等于顺序位置（等于时通过）", () => {
  // d 显式落到 3 秒：与 c（0..4）重叠。
  const overlap = placeFixture();
  overlap.clips[3].start = 3;
  const v1 = validateLocally(overlap);
  assert.equal(v1.ok, false);
  assert.match(v1.errors.join("；"), /片段 4 与同轨上一个片段重叠/);
  // d 落到 4 秒：贴合 c 的结束，通过。
  overlap.clips[3].start = 4;
  assert.equal(validateLocally(overlap).ok, true);

  // 转场连入的片段：v2 上 c、d 全局相邻且有转场时，d 的开始
  // 须等于顺序位置（c 结束 4 − 转场 0.5 = 3.5）。
  const joined = parseTimeline({
    title: "joined",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "c.webp", duration: 2, track: "v2" },
      { src: "d.webp", duration: 2, track: "v2" },
      { src: "a.webp", duration: 3, track: "v1" },
    ],
    transitions: [{ type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  joined.clips[1].start = 1.5;
  assert.equal(validateLocally(joined).ok, true);
  joined.clips[1].start = 2;
  const v2 = validateLocally(joined);
  assert.equal(v2.ok, false);
  assert.match(v2.errors.join("；"), /开始时间须等于顺序位置 1.5 秒/);
});

check("simulatePlaceClip：首选轨放得下、原位置 noop", () => {
  const t = placeFixture();
  // c 从 0..4 拖到 6 秒：贴合 d 的结束（4..6），放得下。
  const r1 = simulatePlaceClip(t, 2, "v2", 6);
  assert.equal(r1.ok, true);
  assert.equal(r1.track, "v2");
  assert.equal(r1.start, 6);
  assert.equal(r1.newTrack, undefined);
  // c 已在 6 秒处：再落同一点是无操作。
  t.clips[2].start = 6;
  const r2 = simulatePlaceClip(t, 2, "v2", 6);
  assert.equal(r2.ok, true);
  assert.equal(r2.noop, true);
});

check("simulatePlaceClip：首选轨被占 → 自动换同种空轨", () => {
  const t = placeFixture(true);
  // d 拖到 v2 的 2 秒：与 c（0..4）重叠；主轨也被 a（0..3）、
  // b（2.5..5.5）占着；空 v3 放得下。
  const r = simulatePlaceClip(t, 3, "v2", 2);
  assert.equal(r.ok, true);
  assert.equal(r.track, "v3");
  assert.equal(r.start, 2);
  assert.equal(r.newTrack, undefined);
});

check("simulatePlaceClip：没有空轨道 → 新建一轨", () => {
  const t = placeFixture();
  const r = simulatePlaceClip(t, 3, "v2", 2);
  assert.equal(r.ok, true);
  assert.equal(r.track, "v3");
  assert.equal(r.start, 2);
  assert.deepEqual(r.newTrack, {
    id: "v3",
    kind: "video",
    name: "V3",
    visible: true,
    muted: false,
  });
});

check("simulatePlaceClip：主轨接受落点、带显式 start", () => {
  const t = placeFixture();
  // d 落到主轨 5.5 秒：贴合 b 的结束（2.5..5.5），落主轨、start
  // 为 5.5（PUSH-86 起不再回 null）。
  const r1 = simulatePlaceClip(t, 3, "v1", 5.5);
  assert.equal(r1.ok, true);
  assert.equal(r1.track, "v1");
  assert.equal(r1.start, 5.5);
  // d 落到主轨 6 秒：b 结束 5.5 之后留 0.5 秒空隙，同样落主轨。
  const r2 = simulatePlaceClip(t, 3, "v1", 6);
  assert.equal(r2.ok, true);
  assert.equal(r2.track, "v1");
  assert.equal(r2.start, 6);
  // d 落到主轨 2 秒：与 a（0..3）、b（2.5..5.5）都重叠，主轨放
  // 不下；v2 被 c（0..4）占着，只能新建 v3。
  const r3 = simulatePlaceClip(t, 3, "v1", 2);
  assert.equal(r3.ok, true);
  assert.equal(r3.track, "v3");
  assert.equal(r3.start, 2);
});

check("simulatePlaceClip：带转场 / 负落点 / 未知轨道拒绝", () => {
  const t = placeFixture();
  const joined = simulatePlaceClip(t, 1, "v2", 0);
  assert.equal(joined.ok, false);
  assert.match(joined.error, /有转场连接/);
  const neg = simulatePlaceClip(t, 3, "v2", -1);
  assert.equal(neg.ok, false);
  assert.match(neg.error, /不能为负/);
  const unknown = simulatePlaceClip(t, 3, "v9", 0);
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /轨道 v9 不存在/);
});

check("总时长计主轨空隙：中间空隙拉长总时长，叠加轨仍不计", () => {
  // a 0..3，b 显式落到 6 秒（空隙 3 秒），总时长 9 秒；
  // v2 上 10 秒的叠加片段不拉长总时长。
  const t = twoTrackTimeline();
  t.transitions = [];
  t.clips[1].start = 6;
  assert.equal(validateLocally(t).ok, true);
  assert.equal(totalDuration(t), 9);
});

check("空白段底色：解析保留、序列化写回、缺失不写键、校验 hex", () => {
  const t = parseTimeline({ ...base, gap_color: "#1a2b3c" });
  assert.equal(t.gapColor, "#1a2b3c");
  assert.equal(validateLocally(t).ok, true);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.gap_color, "#1a2b3c");
  // 往返后仍在。
  assert.equal(parseTimeline(out).gapColor, "#1a2b3c");
  // 缺失时不写 gap_color 键（旧文件行为不变）。
  const plain = parseTimeline({ ...base });
  assert.equal(plain.gapColor, undefined);
  assert.equal("gap_color" in JSON.parse(serializeTimeline(plain)), false);
  // 非 hex 拒绝，错误里点名该值。
  const bad = parseTimeline({ ...base, gap_color: "red" });
  const r = validateLocally(bad);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /red/);
});

check("空白段底色 hex 校验：只接受 #RRGGBB", () => {
  assert.equal(isValidGapColor("#1a2b3c"), true);
  assert.equal(isValidGapColor("#FFFFFF"), true);
  assert.equal(isValidGapColor("#000000"), true);
  assert.equal(isValidGapColor("red"), false);
  assert.equal(isValidGapColor("#12345"), false);
  assert.equal(isValidGapColor("#1234567"), false);
  assert.equal(isValidGapColor("1a2b3c"), false);
  assert.equal(isValidGapColor("#gggggg"), false);
  assert.equal(isValidGapColor(""), false);
});

check("标题卡底色：解析保留、序列化写回、缺失不写键、校验 hex", () => {
  const t = parseTimeline({ ...base, title_card_color: "#1a2b3c" });
  assert.equal(t.titleCardColor, "#1a2b3c");
  assert.equal(validateLocally(t).ok, true);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.title_card_color, "#1a2b3c");
  // 往返后仍在。
  assert.equal(parseTimeline(out).titleCardColor, "#1a2b3c");
  // 缺失时不写 title_card_color 键（旧文件行为不变）。
  const plain = parseTimeline({ ...base });
  assert.equal(plain.titleCardColor, undefined);
  assert.equal("title_card_color" in JSON.parse(serializeTimeline(plain)), false);
  // 非 hex 拒绝，错误里点名该值。
  const bad = parseTimeline({ ...base, title_card_color: "red" });
  const r = validateLocally(bad);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /red/);
});

check("hex 颜色通用校验：只接受 #RRGGBB", () => {
  assert.equal(isValidHexColor("#1a2b3c"), true);
  assert.equal(isValidHexColor("#FFFFFF"), true);
  assert.equal(isValidHexColor("#000000"), true);
  assert.equal(isValidHexColor("red"), false);
  assert.equal(isValidHexColor("#12345"), false);
  assert.equal(isValidHexColor("#1234567"), false);
  assert.equal(isValidHexColor("1a2b3c"), false);
  assert.equal(isValidHexColor("#gggggg"), false);
  assert.equal(isValidHexColor(""), false);
});

check("字幕底色：解析保留、序列化写回、缺失不写键、校验 hex", () => {
  const t = parseTimeline({ ...base, subtitle_bg_color: "#1a2b3c" });
  assert.equal(t.subtitleBgColor, "#1a2b3c");
  assert.equal(validateLocally(t).ok, true);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.subtitle_bg_color, "#1a2b3c");
  // 往返后仍在。
  assert.equal(parseTimeline(out).subtitleBgColor, "#1a2b3c");
  // 缺失时不写 subtitle_bg_color 键（旧文件行为不变）。
  const plain = parseTimeline({ ...base });
  assert.equal(plain.subtitleBgColor, undefined);
  assert.equal("subtitle_bg_color" in JSON.parse(serializeTimeline(plain)), false);
  // 非 hex 拒绝，错误里点名该值。
  const bad = parseTimeline({ ...base, subtitle_bg_color: "red" });
  const r = validateLocally(bad);
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /red/);
});

check("字幕底框透明度：解析保留、序列化写回、缺失不写键、校验 0–100", () => {
  const t = parseTimeline({ ...base, subtitle_bg_opacity: 50 });
  assert.equal(t.subtitleBgOpacity, 50);
  assert.equal(validateLocally(t).ok, true);
  const out = JSON.parse(serializeTimeline(t));
  assert.equal(out.subtitle_bg_opacity, 50);
  // 往返后仍在。
  assert.equal(parseTimeline(out).subtitleBgOpacity, 50);
  // 边界 0 / 100 通过。
  assert.equal(validateLocally(parseTimeline({ ...base, subtitle_bg_opacity: 0 })).ok, true);
  assert.equal(validateLocally(parseTimeline({ ...base, subtitle_bg_opacity: 100 })).ok, true);
  // 缺失时不写 subtitle_bg_opacity 键（旧文件行为不变）。
  const plain = parseTimeline({ ...base });
  assert.equal(plain.subtitleBgOpacity, undefined);
  assert.equal("subtitle_bg_opacity" in JSON.parse(serializeTimeline(plain)), false);
  // 101 / 负数 / 小数拒绝，错误里点名该值。
  for (const badValue of [101, -1, 12.5]) {
    const bad = parseTimeline({ ...base, subtitle_bg_opacity: badValue });
    const r = validateLocally(bad);
    assert.equal(r.ok, false, `${badValue} should be rejected`);
    assert.match(r.errors.join(" "), /不透明度/);
  }
  // 非数字进不了时间线（parse 直接丢弃）；validateLocally
  // 本身也拒绝非数字（万一对象被别处改坏）。
  assert.equal(parseTimeline({ ...base, subtitle_bg_opacity: "50" }).subtitleBgOpacity, undefined);
  const tampered = parseTimeline({ ...base, subtitle_bg_opacity: 50 });
  tampered.subtitleBgOpacity = "50";
  assert.equal(validateLocally(tampered).ok, false);
});

check("稀疏转场：叠加轨转场在全局顺序末尾仍生效，旧稠密文件按位置读入", () => {
  // 片段 [主轨、主轨、叠加、叠加]，转场只在边界 2（叠加对），
  // 前面两个边界没有任何条目——稠密数组写不出这种文件。
  const sparse = parseTimeline({
    title: "sparse",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
      { src: "c.webp", duration: 2, track: "v2" },
      { src: "d.webp", duration: 2, track: "v2" },
    ],
    transitions: [{ index: 2, type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.equal(validateLocally(sparse).ok, true);
  // PUSH-101：旧 index 迁移为 id 对（片段按位置得 clip-0..3）。
  assert.equal(sparse.transitions[0].left, "clip-2");
  assert.equal(sparse.transitions[0].right, "clip-3");
  assert.equal(transitionBoundary(sparse, sparse.transitions[0]), 2);
  // 叠加轨窗口：第二片被转场重叠提前到 1.5 开始。
  const wins = trackWindows(sparse, "v2");
  assert.deepEqual(
    wins.map((w) => [w.index, w.startMs, w.endMs]),
    [
      [2, 0, 2000],
      [3, 1500, 3500],
    ],
  );
  // 总时长只计主轨：3 + 3 = 6。
  assert.equal(totalDuration(sparse), 6);
  // 保存时写出 left / right，不写 index，往返后仍在边界 2。
  const out = JSON.parse(serializeTimeline(sparse));
  assert.equal(out.transitions[0].left, "clip-2");
  assert.equal(out.transitions[0].right, "clip-3");
  assert.equal("index" in out.transitions[0], false);
  assert.equal(parseTimeline(out).transitions[0].left, "clip-2");
  const back = parseTimeline(out);
  assert.equal(transitionBoundary(back, back.transitions[0]), 2);
  // 旧稠密文件（无 index）按数组位置读入、保存时写出 left / right。
  const dense = parseTimeline({
    title: "dense",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 3 },
      { src: "b.webp", duration: 3 },
      { src: "c.webp", duration: 3 },
    ],
    transitions: [
      { type: "fade", duration: 0.5 },
      { type: "wipe-left", duration: 0.5 },
    ],
    bgm: null,
    subtitles: [],
  });
  assert.equal(dense.transitions[0].left, "clip-0");
  assert.equal(dense.transitions[0].right, "clip-1");
  assert.equal(dense.transitions[0].type, "cross-fade");
  assert.equal(dense.transitions[1].left, "clip-1");
  assert.equal(dense.transitions[1].right, "clip-2");
  assert.equal(validateLocally(dense).ok, true);
  const denseOut = JSON.parse(serializeTimeline(dense));
  assert.equal(denseOut.transitions[0].left, "clip-0");
  assert.equal(denseOut.transitions[1].right, "clip-2");
  assert.equal("index" in denseOut.transitions[0], false);
  // 非法情况：重复 id 对拒绝、越界 index 解析抛错、未知片段拒绝；
  // 跨轨的对休眠，通过。
  const dup = parseTimeline({
    ...structuredClone(sparse),
    transitions: [
      { index: 2, type: "cross-fade", duration: 0.5 },
      { index: 2, type: "fade-black", duration: 0.5 },
    ],
  });
  assert.equal(validateLocally(dup).ok, false);
  assert.match(validateLocally(dup).errors.join(" "), /重复/);
  assert.throws(
    () =>
      parseTimeline({
        ...structuredClone(sparse),
        transitions: [{ index: 3, type: "cross-fade", duration: 0.5 }],
      }),
    /越界/,
  );
  const unknown = parseTimeline({
    ...structuredClone(sparse),
    transitions: [{ left: "clip-0", right: "clip-9", type: "cross-fade", duration: 0.5 }],
  });
  assert.equal(validateLocally(unknown).ok, false);
  assert.match(validateLocally(unknown).errors.join(" "), /不存在/);
  const cross = parseTimeline({
    ...structuredClone(sparse),
    transitions: [{ index: 1, type: "cross-fade", duration: 0.5 }],
  });
  assert.equal(validateLocally(cross).ok, true);
  assert.equal(totalDuration(cross), 6);
});

check("转场跟随片段走：删除丢弃、移动 / 换轨 / 复制休眠恢复、分割改认后一半", () => {
  // 四片主轨时间线 [a, b, c, d]、转场在三对上（解析后 id 为 clip-0..3）。
  const four = () =>
    parseTimeline({
      title: "follow",
      aspect: "9:16",
      fps: 30,
      clips: [
        { src: "a.webp", duration: 3 },
        { src: "b.webp", duration: 3 },
        { src: "c.webp", duration: 3 },
        { src: "d.webp", duration: 3 },
      ],
      transitions: [
        { index: 0, type: "cross-fade", duration: 0.5 },
        { index: 1, type: "cross-fade", duration: 0.5 },
        { index: 2, type: "cross-fade", duration: 0.5 },
      ],
      bgm: null,
      subtitles: [],
    });
  const boundaries = (t) =>
    t.transitions.map((tr) => transitionBoundary(t, tr));
  const pairs = (t) => t.transitions.map((tr) => `${tr.left}→${tr.right}`);
  // 删除 b：涉及 b 的两条丢弃，只剩 c→d（新边界 1）；删后仍校验通过。
  const removed = four();
  followTransitionsOnRemove(removed, 1);
  removed.clips.splice(1, 1);
  assert.deepEqual(pairs(removed), ["clip-2→clip-3"]);
  assert.deepEqual(boundaries(removed), [1]);
  assert.equal(validateLocally(removed).ok, true);
  // 移动 a 到位置 2：[b, c, a, d]，三对都保留；只有 b→c 仍相邻
  // （新边界 0），a→b 与 c→d 休眠；移回 a 后三条全恢复。
  const moved = four();
  const [a] = moved.clips.splice(0, 1);
  moved.clips.splice(2, 0, a);
  assert.deepEqual(pairs(moved), ["clip-0→clip-1", "clip-1→clip-2", "clip-2→clip-3"]);
  assert.deepEqual(boundaries(moved), [undefined, 0, undefined]);
  assert.equal(validateLocally(moved).ok, true);
  assert.equal(totalDuration(moved), 11.5);
  moved.clips.splice(2, 1);
  moved.clips.splice(0, 0, a);
  assert.deepEqual(boundaries(moved), [0, 1, 2]);
  // 相邻换位 [b, a, c, d]：a→b 反向、b→c 不再相邻，都休眠；
  // 只有 c→d 仍在边界 2；换回来即恢复。
  const swapped = four();
  [swapped.clips[0], swapped.clips[1]] = [swapped.clips[1], swapped.clips[0]];
  assert.deepEqual(pairs(swapped), ["clip-0→clip-1", "clip-1→clip-2", "clip-2→clip-3"]);
  assert.deepEqual(boundaries(swapped), [undefined, undefined, 2]);
  assert.equal(validateLocally(swapped).ok, true);
  [swapped.clips[0], swapped.clips[1]] = [swapped.clips[1], swapped.clips[0]];
  assert.deepEqual(boundaries(swapped), [0, 1, 2]);
  // 换轨不丢转场：b 移到 v2 后两对仍在（跨轨休眠），移回即恢复。
  const tracked = four();
  tracked.tracks.push({ id: "v2", kind: "video", name: "V2" });
  tracked.clips[1].track = "v2";
  assert.deepEqual(pairs(tracked), ["clip-0→clip-1", "clip-1→clip-2", "clip-2→clip-3"]);
  assert.equal(validateLocally(tracked).ok, true);
  tracked.clips[1].track = "v1";
  assert.deepEqual(boundaries(tracked), [0, 1, 2]);
  // 复制 b：副本（新 id）插在 b 之后，三对都保留；b→c 休眠
  // （副本隔在中间），a→b 仍在边界 0、c→d 在边界 3；删掉副本即恢复。
  const dup = four();
  const copyId = nextClipId(dup);
  dup.clips.splice(2, 0, { ...dup.clips[1], id: copyId });
  assert.deepEqual(pairs(dup), ["clip-0→clip-1", "clip-1→clip-2", "clip-2→clip-3"]);
  assert.deepEqual(boundaries(dup), [0, undefined, 3]);
  assert.equal(validateLocally(dup).ok, true);
  dup.clips.splice(2, 1);
  assert.deepEqual(boundaries(dup), [0, 1, 2]);
  // 分割 b：左边界 0 不动、右边界改认后一半（边界 2）、边界 3 不动。
  const split = four();
  const secondId = nextClipId(split);
  followTransitionsOnSplit(split, 1, secondId);
  split.clips[1].duration = 1.5;
  split.clips.splice(2, 0, { ...split.clips[1], id: secondId, duration: 1.5 });
  assert.deepEqual(pairs(split), ["clip-0→clip-1", `${secondId}→clip-2`, "clip-2→clip-3"]);
  assert.deepEqual(boundaries(split), [0, 2, 3]);
  assert.equal(validateLocally(split).ok, true);
});

check("添加 / 删除转场：新建、拒绝、删除按边界走", () => {
  const two = () => ({
    title: "test",
    aspect: "9:16",
    fps: 30,
    tracks: [{ id: "v1", kind: "video", name: "V1" }],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  // 新建：边界 0 上多一条 0.5 秒交叉淡化，总时长 6 → 5.5 秒。
  const added = two();
  assert.equal(addTransition(added, 0, 0.5, "cross-fade"), null);
  assert.deepEqual(
    added.transitions.map((tr) => [tr.left, tr.right, tr.type, tr.duration]),
    [["clip-0", "clip-1", "cross-fade", 0.5]],
  );
  assert.equal(totalDuration(added), 5.5);
  assert.equal(validateLocally(added).ok, true);
  // 已有转场的边界再添加、越界边界、时长不短于片段、非法类型
  // 都拒绝，时间线原样不动。
  assert.match(addTransition(added, 0, 0.5, "cross-fade"), /已有转场/);
  assert.match(addTransition(added, 1, 0.5, "cross-fade"), /没有后一片/);
  assert.match(addTransition(added, 9, 0.5, "cross-fade"), /没有后一片/);
  const tooLong = two();
  assert.match(addTransition(tooLong, 0, 3, "cross-fade"), /小于相邻片段/);
  assert.match(addTransition(tooLong, 0, 0, "cross-fade"), /大于 0/);
  assert.match(addTransition(tooLong, 0, 0.5, "spin"), /非法/);
  assert.deepEqual(tooLong.transitions, []);
  // 跨轨边界拒绝：第二片换到 v2 后边界 0 连的是两条轨道。
  const cross = two();
  cross.tracks.push({ id: "v2", kind: "video", name: "V2" });
  cross.clips[1].track = "v2";
  assert.match(addTransition(cross, 0, 0.5, "cross-fade"), /不在同一轨道/);
  assert.deepEqual(cross.transitions, []);
  // 删除：删掉后总时长回到 6 秒；再删同一边界拒绝。
  assert.equal(removeTransition(added, 0), null);
  assert.deepEqual(added.transitions, []);
  assert.equal(totalDuration(added), 6);
  assert.match(removeTransition(added, 0), /没有转场/);
  assert.match(removeTransition(added, 9), /没有转场/);
});

check("新建转场自选时长 / 类型：自定义值生效、非法时长拒绝且不改时间线", () => {
  const two = () => ({
    title: "test",
    aspect: "9:16",
    fps: 30,
    tracks: [{ id: "v1", kind: "video", name: "V1" }],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  // 自选：边界 0 上建 1 秒淡入黑场，总时长 6 → 5 秒。
  const added = two();
  assert.equal(addTransition(added, 0, 1, "fade-black"), null);
  assert.deepEqual(
    added.transitions.map((tr) => [tr.left, tr.right, tr.type, tr.duration]),
    [["clip-0", "clip-1", "fade-black", 1]],
  );
  assert.equal(totalDuration(added), 5);
  assert.equal(validateLocally(added).ok, true);
  // 另一种类型同样生效：0.25 秒左擦除，总时长 6 → 5.75 秒。
  const wiped = two();
  assert.equal(addTransition(wiped, 0, 0.25, "wipe-left"), null);
  assert.equal(wiped.transitions[0].type, "wipe-left");
  assert.equal(totalDuration(wiped), 5.75);
  // 非法时长（3 秒，不短于 3 秒的片段）拒绝，时间线原样不动。
  const tooLong = two();
  assert.match(addTransition(tooLong, 0, 3, "dissolve"), /小于相邻片段/);
  assert.deepEqual(tooLong.transitions, []);
  assert.equal(totalDuration(tooLong), 6);
});

check("稳定 Clip id：旧文件派生 id、往返保留、已有 id 不动、新 id 不复用", () => {
  // 旧文件：三片都没有 id，解析后按位置得 clip-0/1/2，互不相同。
  const old = parseTimeline({
    "agent-cut-project": 1,
    title: "test",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 3 },
      { src: "b.webp", duration: 3 },
      { src: "c.webp", duration: 3 },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  assert.deepEqual(
    old.clips.map((c) => c.id),
    ["clip-0", "clip-1", "clip-2"],
  );
  // 序列化写出 id，再解析后 id 不变、第二轮往返字节相同。
  const out = serializeTimeline(old);
  assert.match(out, /"id": "clip-0"/);
  assert.match(out, /"id": "clip-2"/);
  const reloaded = parseTimeline(JSON.parse(out));
  assert.deepEqual(
    reloaded.clips.map((c) => c.id),
    ["clip-0", "clip-1", "clip-2"],
  );
  assert.equal(serializeTimeline(reloaded), out);
  // 已有 id 原样保留；缺失的跳过已被占用的 clip-1。
  const mixed = parseTimeline({
    "agent-cut-project": 1,
    title: "test",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 3, id: "intro" },
      { src: "b.webp", duration: 3 },
      { src: "c.webp", duration: 3, id: "clip-1" },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  assert.deepEqual(
    mixed.clips.map((c) => c.id),
    ["intro", "clip-2", "clip-1"],
  );
  // 新 id 取最大后缀 + 1，不复用在用的 id。
  assert.equal(nextClipId(old), "clip-3");
  assert.equal(nextClipId(mixed), "clip-3");
});

check("转场按片段 id 对认：旧文件迁移、重复 id 重命名、休眠与恢复、分割改认", () => {
  // 旧文件（index 转场 + 稀疏 index 2）迁移为 id 对；保存写出
  // left / right，不写 index；往返后仍是同一对。
  const migrated = parseTimeline({
    title: "migrate",
    aspect: "9:16",
    fps: 30,
    tracks: [
      { id: "v1", kind: "video", name: "V1" },
      { id: "v2", kind: "video", name: "V2" },
    ],
    clips: [
      { src: "a.webp", duration: 3, track: "v1" },
      { src: "b.webp", duration: 3, track: "v1" },
      { src: "c.webp", duration: 2, track: "v2" },
      { src: "d.webp", duration: 2, track: "v2" },
    ],
    transitions: [{ index: 2, type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.equal(migrated.transitions[0].left, "clip-2");
  assert.equal(migrated.transitions[0].right, "clip-3");
  const saved = JSON.parse(serializeTimeline(migrated));
  assert.equal(saved.transitions[0].left, "clip-2");
  assert.equal(saved.transitions[0].right, "clip-3");
  assert.equal("index" in saved.transitions[0], false);
  const reloaded = parseTimeline(saved);
  assert.equal(reloaded.transitions[0].left, "clip-2");
  assert.equal(reloaded.transitions[0].right, "clip-3");
  // 重复 id 加载时重命名：第二个 clip-0 变成 clip-1；index 转场
  // 迁移时指向重命名后的 id。
  const renamed = parseTimeline({
    title: "rename",
    aspect: "9:16",
    fps: 30,
    clips: [
      { id: "clip-0", src: "a.webp", duration: 3 },
      { id: "clip-0", src: "b.webp", duration: 3 },
      { src: "c.webp", duration: 3 },
    ],
    transitions: [{ index: 1, type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  assert.deepEqual(
    renamed.clips.map((c) => c.id),
    ["clip-0", "clip-1", "clip-2"],
  );
  assert.equal(renamed.transitions[0].left, "clip-1");
  assert.equal(renamed.transitions[0].right, "clip-2");
  // 删片段丢弃转场、移开再移回不丢：三片 [a, b, c]、转场 a→b、b→c。
  const three = () =>
    parseTimeline({
      title: "dormant",
      aspect: "9:16",
      fps: 30,
      clips: [
        { src: "a.webp", duration: 3 },
        { src: "b.webp", duration: 3 },
        { src: "c.webp", duration: 3 },
      ],
      transitions: [
        { index: 0, type: "cross-fade", duration: 0.5 },
        { index: 1, type: "cross-fade", duration: 0.5 },
      ],
      bgm: null,
      subtitles: [],
    });
  const moved = three();
  const [a] = moved.clips.splice(0, 1);
  moved.clips.splice(1, 0, a);
  // [b, a, c]：a→b 反向休眠、b→c 不再相邻休眠；两条都在数组里。
  assert.equal(moved.transitions.length, 2);
  assert.deepEqual(
    moved.transitions.map((tr) => transitionBoundary(moved, tr)),
    [undefined, undefined],
  );
  assert.equal(validateLocally(moved).ok, true);
  assert.equal(totalDuration(moved), 9);
  moved.clips.splice(1, 1);
  moved.clips.splice(0, 0, a);
  assert.deepEqual(
    moved.transitions.map((tr) => transitionBoundary(moved, tr)),
    [0, 1],
  );
  assert.equal(totalDuration(moved), 8);
  // 删 b：两条都丢弃。
  const cut = three();
  followTransitionsOnRemove(cut, 1);
  cut.clips.splice(1, 1);
  assert.deepEqual(cut.transitions, []);
  assert.equal(totalDuration(cut), 6);
});

check("休眠转场按 id 对改 / 删：改时长 / 类型、删除后其余不动、移回恢复", () => {
  // 三片 [a, b, c]、转场 a→b、b→c；把 b 移到末尾成 [a, c, b]，
  // 两条都休眠（没有边界）、总时长 9 秒（无重叠可扣）。
  const three = () =>
    parseTimeline({
      title: "dormant-by-ids",
      aspect: "9:16",
      fps: 30,
      clips: [
        { src: "a.webp", duration: 3 },
        { src: "b.webp", duration: 3 },
        { src: "c.webp", duration: 3 },
      ],
      transitions: [
        { index: 0, type: "cross-fade", duration: 0.5 },
        { index: 1, type: "cross-fade", duration: 0.5 },
      ],
      bgm: null,
      subtitles: [],
    });
  const t = three();
  const [b] = t.clips.splice(1, 1);
  t.clips.push(b);
  assert.deepEqual(
    t.transitions.map((tr) => transitionBoundary(t, tr)),
    [undefined, undefined],
  );
  assert.equal(totalDuration(t), 9);
  // 改休眠对 a→b 的时长：0.5 → 1 秒，总时长不变（休眠不扣重叠）。
  assert.equal(setTransitionDurationByIds(t, "clip-0", "clip-1", 1), null);
  assert.equal(t.transitions[0].duration, 1);
  assert.equal(totalDuration(t), 9);
  assert.equal(validateLocally(t).ok, true);
  // 改另一条休眠对 b→c 的类型：交叉淡化 → 淡入黑场。
  assert.equal(setTransitionTypeByIds(t, "clip-1", "clip-2", "fade-black"), null);
  assert.equal(t.transitions[1].type, "fade-black");
  // 未知 id 拒绝，三条都一样、时间线不动。
  const before = serializeTimeline(t);
  assert.match(setTransitionDurationByIds(t, "clip-9", "clip-1", 1), /没有连接片段/);
  assert.match(setTransitionTypeByIds(t, "clip-1", "nope", "fade-black"), /没有连接片段/);
  assert.match(removeTransitionByIds(t, "clip-1", "clip-9"), /没有连接片段/);
  assert.equal(serializeTimeline(t), before);
  // 非法时长（3 秒，不短于 3 秒的片段）拒绝，时间线不动。
  assert.match(setTransitionDurationByIds(t, "clip-1", "clip-2", 3), /小于相邻片段/);
  assert.match(setTransitionDurationByIds(t, "clip-1", "clip-2", 0), /大于 0/);
  assert.equal(t.transitions[1].duration, 0.5);
  assert.equal(serializeTimeline(t), before);
  // 删休眠对 a→b：只剩 b→c（改过的淡入黑场还在），总时长仍 9 秒。
  assert.equal(removeTransitionByIds(t, "clip-0", "clip-1"), null);
  assert.deepEqual(
    t.transitions.map((tr) => [tr.left, tr.right, tr.type, tr.duration]),
    [["clip-1", "clip-2", "fade-black", 0.5]],
  );
  assert.equal(totalDuration(t), 9);
  // b 移回中间成 [a, b, c]：剩下的 b→c 恢复生效（边界 1），
  // 总时长 9 − 0.5 = 8.5 秒，改过的类型仍在。
  const [moved] = t.clips.splice(2, 1);
  t.clips.splice(1, 0, moved);
  assert.equal(transitionBoundary(t, t.transitions[0]), 1);
  assert.equal(t.transitions[0].type, "fade-black");
  assert.equal(totalDuration(t), 8.5);
  assert.equal(validateLocally(t).ok, true);
});

check("转场时长即时校验：合法返回 null，非法与未知 id 返回中文原因", () => {
  // 三片 [a 4 秒, b 2 秒, c 3 秒]、转场 a→b 0.5、b→c 0.5；
  // a→b 的上限是较短一片 b 的 2 秒，b→c 的上限同样是 2 秒。
  const t = parseTimeline({
    title: "duration-hint",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 4 },
      { src: "b.webp", duration: 2 },
      { src: "c.webp", duration: 3 },
    ],
    transitions: [
      { index: 0, type: "cross-fade", duration: 0.5 },
      { index: 1, type: "cross-fade", duration: 0.5 },
    ],
    bgm: null,
    subtitles: [],
  });
  // 合法：0.5 与 1.9（短于较短一片 2 秒）都返回 null。
  assert.equal(validateTransitionDuration(t, "clip-0", "clip-1", 0.5), null);
  assert.equal(validateTransitionDuration(t, "clip-0", "clip-1", 1.9), null);
  assert.equal(validateTransitionDuration(t, "clip-1", "clip-2", 1.9), null);
  // 非法：0、负数、等于较短一片（2 秒）、长于较短一片、非数字。
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", 0), /大于 0/);
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", -1), /大于 0/);
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", 2), /小于相邻片段/);
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", 3), /小于相邻片段/);
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", Number.NaN), /大于 0/);
  // 未知 id：没有连接片段。
  assert.match(validateTransitionDuration(t, "clip-9", "clip-1", 1), /没有连接片段/);
  assert.match(validateTransitionDuration(t, "clip-0", "nope", 1), /没有连接片段/);
  // 休眠对按它连接的两片算：把 b 移到末尾成 [a, c, b]，a→b 与
  // b→c 都休眠，校验仍按 a 4 秒 / b 2 秒算（2 秒非法、1.9 合法）。
  const [b] = t.clips.splice(1, 1);
  t.clips.push(b);
  assert.deepEqual(
    t.transitions.map((tr) => transitionBoundary(t, tr)),
    [undefined, undefined],
  );
  assert.match(validateTransitionDuration(t, "clip-0", "clip-1", 2), /小于相邻片段/);
  assert.equal(validateTransitionDuration(t, "clip-0", "clip-1", 1.9), null);
  // PUSH-104：非法原因带上限的具体秒数——a→b 上限 2 秒（精确文案）；
  // b 移到末尾后 a→c 上限是较短一片 c 的 3 秒；小数上限去尾零
  // （1.5 / 0.75 秒的两片，上限写 0.75 秒不是 0.750 秒）。
  assert.equal(
    validateTransitionDuration(t, "clip-0", "clip-1", 2),
    "转场时长必须大于 0 且小于相邻片段时长（上限 2 秒）",
  );
  assert.match(validateTransitionDuration(t, "clip-0", "clip-2", 3), /上限 3 秒/);
  const frac = parseTimeline({
    title: "duration-hint-frac",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 1.5 },
      { src: "b.webp", duration: 0.75 },
    ],
    transitions: [],
    bgm: null,
    subtitles: [],
  });
  assert.equal(
    validateTransitionDuration(frac, "clip-0", "clip-1", 1),
    "转场时长必须大于 0 且小于相邻片段时长（上限 0.75 秒）",
  );
  assert.equal(validateTransitionDuration(frac, "clip-0", "clip-1", 0.5), null);
  // 共用的镜像仍同规则：addTransition 与 setTransitionDurationByIds
  // 的非法时长拒绝文案与即时校验一致。
  assert.match(addTransition(t, 0, 3, "cross-fade"), /小于相邻片段/);
  assert.match(setTransitionDurationByIds(t, "clip-1", "clip-2", 0), /大于 0/);
});

check("片段时长与字幕起止即时校验：合法返回 null，非法返回带具体秒数的中文原因", () => {
  // validateClipDuration：只有 > 0 一条规则（后端没有上限，
  // 60 秒只是前端微调 / 拖拽的上限，大于 60 也合法）。
  assert.equal(validateClipDuration(3), null);
  assert.equal(validateClipDuration(0.001), null);
  assert.equal(validateClipDuration(61), null);
  assert.equal(validateClipDuration(0), "片段时长必须大于 0");
  assert.equal(validateClipDuration(-1), "片段时长必须大于 0");
  assert.equal(validateClipDuration(Number.NaN), "片段时长必须大于 0");
  // validateSubtitleRange：总时长 10.5 秒。合法的起止返回 null；
  // 开始为负、开始 ≥ 结束、结束超出总时长时各有具体原因。
  assert.equal(validateSubtitleRange(0, 3, 10.5), null);
  assert.equal(validateSubtitleRange(9, 10.5, 10.5), null);
  assert.equal(validateSubtitleRange(-0.5, 3, 10.5), "字幕开始时间不能为负");
  assert.equal(
    validateSubtitleRange(5, 3, 10.5),
    "字幕开始时间（5 秒）必须小于结束时间（3 秒）",
  );
  assert.equal(
    validateSubtitleRange(3, 3, 10.5),
    "字幕开始时间（3 秒）必须小于结束时间（3 秒）",
  );
  assert.equal(
    validateSubtitleRange(9, 12, 10.5),
    "字幕结束时间（12 秒）不能超出总时长（10.5 秒）",
  );
  assert.equal(validateSubtitleRange(Number.NaN, 3, 10.5), "字幕起止时间必须是数字");
  // 与 validateLocally 同规则：上面三条非法起止在整条时间线
  // 校验里同样报错，合法起止同样通过。
  const bad = parseTimeline({
    title: "subtitle-range",
    aspect: "9:16",
    fps: 30,
    clips: [{ src: "a.webp", duration: 10.5 }],
    transitions: [],
    bgm: null,
    subtitles: [{ start: 9, end: 12, text: "越界" }],
  });
  assert.match(validateLocally(bad).errors.join(" "), /字幕 1 的时间范围无效/);
  const good = parseTimeline({
    title: "subtitle-range",
    aspect: "9:16",
    fps: 30,
    clips: [{ src: "a.webp", duration: 10.5 }],
    transitions: [],
    bgm: null,
    subtitles: [{ start: 9, end: 10.5, text: "正好到头" }],
  });
  assert.equal(validateLocally(good).ok, true);
});

check("批量输入框即时校验：合法返回 null，非法返回带具体秒数的中文原因", () => {
  // validateBatchDuration：只有 > 0 一条规则。
  assert.equal(validateBatchDuration(3), null);
  assert.equal(validateBatchDuration(0.001), null);
  assert.equal(validateBatchDuration(0), "批量时长必须大于 0");
  assert.equal(validateBatchDuration(-1), "批量时长必须大于 0");
  assert.equal(validateBatchDuration(Number.NaN), "批量时长必须大于 0");
  // 批量缩放用时间线：两片各 3 秒、转场 0.5 秒，总时长 5.5 秒；
  // 字幕 0–3 / 4–5.5。
  const scaleT = parseTimeline({
    title: "batch-scale",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 3 },
      { src: "b.webp", duration: 3 },
    ],
    transitions: [{ type: "fade", duration: 0.5 }],
    bgm: null,
    subtitles: [
      { start: 0, end: 3, text: "一" },
      { start: 4, end: 5.5, text: "二" },
    ],
  });
  assert.equal(totalDuration(scaleT), 5.5);
  // 倍数合法：×2 片段 6 秒、总时长 11.5 秒，字幕 0–6 / 8–11 不越界。
  assert.equal(validateBatchScale(scaleT, 2), null);
  assert.equal(validateBatchScale(scaleT, 1), null);
  assert.equal(validateBatchScale(scaleT, 0), "缩放倍数必须大于 0");
  assert.equal(validateBatchScale(scaleT, -1), "缩放倍数必须大于 0");
  assert.equal(validateBatchScale(scaleT, Number.NaN), "缩放倍数必须大于 0");
  // 倍数合法但缩放后片段变 0 秒：3 秒 × 0.0001 → 毫秒取整后 0 秒。
  assert.equal(
    validateBatchScale(scaleT, 0.0001),
    "第 1 个片段缩放后会变成 0 秒（当前 3 秒 × 0.0001 倍）",
  );
  // 倍数合法但字幕越界：×0.5 后总时长 2.5 秒，第 2 条字幕末尾 2.75 秒。
  assert.equal(
    validateBatchScale(scaleT, 0.5),
    "第 2 条字幕缩放后会超出总时长 2.5 秒，整批未缩放。",
  );
  // 字幕平移用时间线：与上面同结构，字幕改成 1–3 / 3–5（前后都
  // 留 0.5 秒以上的平移空间）。
  const shiftT = parseTimeline({
    title: "batch-shift",
    aspect: "9:16",
    fps: 30,
    clips: [
      { src: "a.webp", duration: 3 },
      { src: "b.webp", duration: 3 },
    ],
    transitions: [{ type: "fade", duration: 0.5 }],
    bgm: null,
    subtitles: [
      { start: 1, end: 3, text: "一" },
      { start: 3, end: 5, text: "二" },
    ],
  });
  assert.equal(validateSubtitleShift(shiftT, 0.5, -1), null);
  assert.equal(validateSubtitleShift(shiftT, 0.5, 1), null);
  assert.equal(validateSubtitleShift(shiftT, 0, 1), "请输入大于 0 的平移秒数。");
  assert.equal(validateSubtitleShift(shiftT, -1, 1), "请输入大于 0 的平移秒数。");
  assert.equal(validateSubtitleShift(shiftT, Number.NaN, -1), "请输入大于 0 的平移秒数。");
  // 前移 1.5 秒：第 1 条开始 1 − 1.5，早于 0 秒。
  assert.equal(
    validateSubtitleShift(shiftT, 1.5, -1),
    "第 1 条字幕前移后会早于 0 秒，整批未平移。",
  );
  // 后移 1 秒：第 2 条结束 5 + 1，超出总时长 5.5 秒。
  assert.equal(
    validateSubtitleShift(shiftT, 1, 1),
    "第 2 条字幕后移后会超出总时长 5.5 秒，整批未平移。",
  );
});

check("批量即时校验的刷新前提：示例时间线默认平移值前后都非法、同一倍数缩放成功后变非法", () => {
  // 加载后刷新要用的原因：示例时间线 4 片各 3 秒、转场 0.5 秒 ×3、
  // 总时长 10.5 秒，字幕 0–3 / 3–6 / 6–9 / 9–10.5——默认平移 1 秒
  // 前移（第 1 条早于 0）与后移（第 4 条超出总时长）都非法，所以
  // 加载后两个平移按钮都会被禁用；0.5 秒同样前后都非法（第 1 条
  // 从 0 开始、第 4 条到总时长，任何正数平移都越界），改默认值
  // 不能解决问题，见 e2e 第 14 项。
  const sample = parseTimeline(structuredClone(SAMPLE_TIMELINE));
  assert.equal(totalDuration(sample), 10.5);
  assert.equal(
    validateSubtitleShift(sample, 1, -1),
    "第 1 条字幕前移后会早于 0 秒，整批未平移。",
  );
  assert.equal(
    validateSubtitleShift(sample, 1, 1),
    "第 4 条字幕后移后会超出总时长 10.5 秒，整批未平移。",
  );
  assert.equal(
    validateSubtitleShift(sample, 0.5, -1),
    "第 1 条字幕前移后会早于 0 秒，整批未平移。",
  );
  assert.equal(
    validateSubtitleShift(sample, 0.5, 1),
    "第 4 条字幕后移后会超出总时长 10.5 秒，整批未平移。",
  );
  // 同一倍数缩放成功后变非法：先批量设 4 秒（总时长 14.5 秒），
  // ×0.5 合法；缩放成功后片段 2 秒、总时长 6.5 秒、字幕减半，
  // 同一倍数 0.5 再算就非法（第 4 条末尾 2.625 > 2.5 秒）——
  // 提交成功后的刷新就是要把这个变化反映到按钮与提示上。
  const four = parseTimeline(structuredClone(SAMPLE_TIMELINE));
  four.clips.forEach((c) => {
    c.duration = 4;
  });
  assert.equal(totalDuration(four), 14.5);
  assert.equal(validateBatchScale(four, 0.5), null);
  const halved = parseTimeline(structuredClone(SAMPLE_TIMELINE));
  halved.clips.forEach((c) => {
    c.duration = 2;
  });
  halved.subtitles = scaleSubtitles(SAMPLE_TIMELINE.subtitles, 6.5, 0.5).scaled ?? [];
  assert.equal(totalDuration(halved), 6.5);
  assert.equal(
    validateBatchScale(halved, 0.5),
    "第 4 条字幕缩放后会超出总时长 2.5 秒，整批未缩放。",
  );
});

check("移开再移回：批量打乱后转场全休眠、移回后序列化逐字节一致", () => {
  // PUSH-108：稳定 Clip id 第三步验证的前端镜像。第 48 项已
  // 覆盖单步移动的休眠与恢复，这里补批量打乱 + 序列化不变。
  const four = () =>
    parseTimeline({
      title: "roundtrip",
      aspect: "9:16",
      fps: 30,
      clips: [
        { src: "a.webp", duration: 3 },
        { src: "b.webp", duration: 3 },
        { src: "c.webp", duration: 3 },
        { src: "d.webp", duration: 3 },
      ],
      transitions: [
        { index: 0, type: "cross-fade", duration: 0.5 },
        { index: 1, type: "cross-fade", duration: 0.5 },
        { index: 2, type: "cross-fade", duration: 0.5 },
      ],
      bgm: null,
      subtitles: [],
    });
  const boundaries = (t) =>
    t.transitions.map((tr) => transitionBoundary(t, tr));
  const t = four();
  const before = serializeTimeline(t);
  assert.equal(totalDuration(t), 10.5);
  assert.deepEqual(boundaries(t), [0, 1, 2]);
  // 一次打乱：a 移到位置 2（[b, c, a, d]），再把 c 移到末尾
  // （[b, a, d, c]）——三对都不再相邻，全休眠，总时长 12 秒。
  const [a] = t.clips.splice(0, 1);
  t.clips.splice(2, 0, a);
  const [c] = t.clips.splice(1, 1);
  t.clips.splice(3, 0, c);
  assert.deepEqual(
    t.clips.map((clip) => clip.id),
    ["clip-1", "clip-0", "clip-3", "clip-2"],
  );
  assert.deepEqual(boundaries(t), [undefined, undefined, undefined]);
  assert.equal(totalDuration(t), 12);
  assert.equal(validateLocally(t).ok, true);
  // 移回原位：d、a 各归原位——[a, b, c, d]，三条全恢复，序列化
  // 与移开前逐字节一致（转场对、类型、时长一个不少）。
  const [back] = t.clips.splice(1, 1);
  t.clips.splice(0, 0, back);
  const [d] = t.clips.splice(2, 1);
  t.clips.splice(3, 0, d);
  assert.deepEqual(
    t.clips.map((clip) => clip.id),
    ["clip-0", "clip-1", "clip-2", "clip-3"],
  );
  assert.deepEqual(boundaries(t), [0, 1, 2]);
  assert.equal(totalDuration(t), 10.5);
  assert.equal(serializeTimeline(t), before);
});

check("统一时间坐标：转场、短片段、留白和缩放均不改变工程落点", () => {
  const t = placeFixture();
  const left = (t, id, index, scale) =>
    laneTimeToX(trackWindows(t, id).find(w => w.index === index).startMs / 1000, scale);
  assert.equal(left(t, "v1", 1), 120);
  assert.equal(left(t, "v1", 1, 96), 240);
  assert.equal(laneTimeToX(5.5), 264);
  assert.equal(laneTimeToX(6), 288);
  assert.equal(left(t, "v2", 3), 192);
  t.clips[2].start = 2;
  assert.equal(left(t, "v2", 2), 96);
  assert.equal(left(t, "v2", 3), 288);
  t.clips[2].duration = 0.25;
  assert.equal(left(t, "v2", 3), 108);
  const placed = simulatePlaceClip(t, 2, "v1", 6);
  assert.equal(placed.ok, true);
  t.clips[2].track = placed.track;
  t.clips[2].start = placed.start;
  assert.equal(left(t, "v1", 2), laneTimeToX(6));
});

check("歧义转场加载拒绝：转场指重复片段 id 时抛错并点名该 id，index 形式与无转场时仍加载", () => {
  const ambiguousFile = () => ({
    title: "ambiguous",
    aspect: "9:16",
    fps: 30,
    tracks: [{ id: "v1", kind: "video", name: "V1" }],
    clips: [
      { id: "clip-0", src: "a.webp", duration: 3, track: "v1" },
      { id: "clip-0", src: "b.webp", duration: 3, track: "v1" },
      { id: "clip-2", src: "c.webp", duration: 3, track: "v1" },
    ],
    transitions: [{ left: "clip-0", right: "clip-2", type: "cross-fade", duration: 0.5 }],
    bgm: null,
    subtitles: [],
  });
  // 转场用 left / right 指重复 id：加载拒绝，错误消息点名该 id。
  assert.throws(
    () => parseTimeline(ambiguousFile()),
    (err) => err instanceof Error && err.message.includes("clip-0"),
  );
  // 对照：同一文件、转场只给 index 时仍能加载，重复 id 按
  // PUSH-101 重命名，index 转场指向重命名后的最终 id。
  const byIndex = ambiguousFile();
  byIndex.transitions = [{ index: 0, type: "cross-fade", duration: 0.5 }];
  const loaded = parseTimeline(byIndex);
  assert.equal(loaded.clips[0].id, "clip-0");
  // 重命名取最大后缀 + 1：文件里已有 clip-2，所以是 clip-3。
  assert.equal(loaded.clips[1].id, "clip-3");
  assert.equal(loaded.transitions[0].left, "clip-0");
  assert.equal(loaded.transitions[0].right, "clip-3");
  // 对照：只有重复 id、无转场指它时同样正常加载。
  const noTransition = ambiguousFile();
  noTransition.transitions = [];
  const plain = parseTimeline(noTransition);
  assert.equal(plain.clips[0].id, "clip-0");
  assert.equal(plain.clips[1].id, "clip-3");
  assert.equal(plain.clips[2].id, "clip-2");
});


check("片段入点、原声音量、静音与花字样式往返保留，旧工程获得兼容默认值", () => {
  const old = parseTimeline(structuredClone(base));
  assert.equal(old.clips[0].in_point, 0);
  assert.equal(old.clips[0].volume, undefined);
  assert.equal(old.clips[0].muted, false);
  assert.equal(old.clips[0].title_style, undefined);

  const raw = {
    ...structuredClone(base),
    "agent-cut-project": 1,
    clips: [
      {
        id: "shot-a", src: "a.mp4", duration: 3, track: "v1",
        in_point: 1.25, volume: 0.65, muted: false,
        title_style: { position: "top", font_size: 72, color: "#F4F4F4", future_style: { weight: 600 } },
        future_clip_field: "keep me",
      },
      { id: "shot-b", src: "b.mp4", duration: 3, track: "v1", muted: true },
    ],
  };
  const timeline = parseTimeline(raw);
  assert.equal(timeline.clips[0].in_point, 1.25);
  assert.equal(timeline.clips[0].volume, 0.65);
  assert.equal(timeline.clips[1].muted, true);
  assert.deepEqual(timeline.clips[0].title_style, raw.clips[0].title_style);
  assert.equal(timeline.clips[0].extra?.future_clip_field, "keep me");
  const saved = JSON.parse(serializeTimeline(timeline));
  assert.equal(saved.clips[0].in_point, 1.25);
  assert.equal(saved.clips[0].volume, 0.65);
  assert.equal(saved.clips[1].muted, true);
  assert.deepEqual(saved.clips[0].title_style, raw.clips[0].title_style);
  assert.equal(saved.clips[0].future_clip_field, "keep me");
});

check("扩展字段不会覆盖显式编辑字段，原声与花字参数按后端规则校验", () => {
  const timeline = parseTimeline(structuredClone(base));
  timeline.extra = { title: "旧标题", aspect: "16:9" };
  timeline.clips[0].extra = {
    src: "old.mp4", in_point: 99, volume: 9, muted: true,
    title_style: { position: "broken" },
  };
  timeline.clips[0].in_point = 0.75;
  timeline.clips[0].volume = 0.5;
  timeline.clips[0].muted = false;
  timeline.clips[0].title_style = { position: "bottom", font_size: 48 };
  const saved = JSON.parse(serializeTimeline(timeline));
  assert.equal(saved.title, "test");
  assert.equal(saved.aspect, "9:16");
  assert.equal(saved.clips[0].src, "a.webp");
  assert.equal(saved.clips[0].in_point, 0.75);
  assert.equal(saved.clips[0].volume, 0.5);
  assert.equal(saved.clips[0].muted, undefined);
  assert.deepEqual(saved.clips[0].title_style, { position: "bottom", font_size: 48 });

  const invalid = parseTimeline(structuredClone(base));
  invalid.clips[0].in_point = -0.1;
  invalid.clips[0].volume = -1;
  invalid.clips[0].title_style = { position: "sideways", font_size: 0, color: "white" };
  const errors = validateLocally(invalid).errors.join("；");
  assert.match(errors, /入点必须/);
  assert.match(errors, /原声音量必须/);
  assert.match(errors, /花字位置必须/);
  assert.match(errors, /花字字号必须/);
  assert.match(errors, /花字颜色必须/);
  assert.throws(() => parseTimeline({ ...structuredClone(base), clips: [{ src: "a", duration: 1, in_point: "1" }] }), /in_point 必须是数字/);
});

console.log(`\n${passed}/58 timeline-format assertions passed`);
