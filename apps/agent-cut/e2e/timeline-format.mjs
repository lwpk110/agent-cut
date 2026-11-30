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
// 24. 校验：跨轨转场拒绝、片段轨道不存在拒绝、轨道 id 重复拒绝、
//     轨道类型非法时解析抛错。

import assert from "node:assert/strict";
import {
  PROJECT_FORMAT_VERSION,
  SAMPLE_TIMELINE,
  defaultClipDuration,
  formatSecs,
  formatSecsNum,
  formatSecsShort,
  mainTrackId,
  parseTimeline,
  scaleSubtitles,
  serializeTimeline,
  shiftSubtitles,
  suggestTrack,
  totalDuration,
  validateLocally,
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
  clips: [{ src: "a.webp", duration: 3 }],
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
    clips: [{ src: "a.webp", duration: 3, effect: "glow" }],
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
  assert.match(v.errors.join("；"), /转场 1 的类型 "spin" 不支持/);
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

check("校验：跨轨转场 / 未知轨道 / 重复轨道 id 拒绝，非法轨道类型解析抛错", () => {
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
  const v1 = validateLocally(cross);
  assert.equal(v1.ok, false);
  assert.match(v1.errors.join("；"), /转场 1 连接了不同轨道的片段/);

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

console.log(`\n${passed}/26 timeline-format assertions passed`);
