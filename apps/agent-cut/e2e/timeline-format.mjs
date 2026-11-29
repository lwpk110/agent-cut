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

import assert from "node:assert/strict";
import {
  PROJECT_FORMAT_VERSION,
  SAMPLE_TIMELINE,
  parseTimeline,
  serializeTimeline,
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

console.log(`\n${passed}/12 timeline-format assertions passed`);
