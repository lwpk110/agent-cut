import assert from "node:assert/strict";
import { test } from "node:test";
import { previewCache } from "../src/preview-cache.ts";

const current = () => true;
const data = (s) => new Blob([s]);

test("并发请求合并，取消其中一路不影响其他读者，失败后可以重试", async () => {
  const cache = previewCache();
  let calls = 0, active = true;
  const load = async () => { calls++; return data("segment"); };
  const a = cache.get("a", load, () => active, 1);
  active = false;
  const b = cache.get("a", load, current, 0);
  assert.equal(await a, await b);
  assert.equal(await cache.get("a", load, current, 0), await b);
  assert.equal(calls, 1);
  await assert.rejects(cache.get("b", async () => { throw Error("解码失败"); }, current, 0));
  assert.equal(await (await cache.get("b", load, current, 0)).text(), "segment");
  assert.equal(calls, 2);
});

test("优先播放，最多三个任务，跳过过期的后台预取和拖动请求", async () => {
  const cache = previewCache();
  const started = [];
  const gates = new Map();
  const enqueue = (key, priority, valid = current) => cache.get(key, () => {
    started.push(key);
    return new Promise(resolve => gates.set(key, () => resolve(data(key))));
  }, valid, priority);
  const a = enqueue("a", 1), b = enqueue("b", 1);
  const poster = enqueue("poster", 2);
  let keep = true;
  const stale = enqueue("stale", 1, () => keep);
  const foreground = enqueue("current", 0);
  const scrub = enqueue("scrub", 0, () => keep);
  const next = enqueue("next", 1);
  assert.deepEqual(started, ["a", "b", "current"]);
  keep = false;
  gates.get("a")();
  await a;
  assert.equal(await scrub, null);
  gates.get("b")();
  await b;
  assert.equal(await stale, null);
  assert.deepEqual(started, ["a", "b", "current", "next"]);
  gates.get("current")();
  await foreground;
  assert.equal(started.at(-1), "poster");
  gates.get("next")();
  gates.get("poster")();
  await Promise.all([next, poster]);
});

test("按字节和条目数淘汰，最近回看过的片段优先保留，超限片段不入缓存", async () => {
  const cache = previewCache(5, 2);
  const loads = [];
  const read = key => cache.get(key, async () => { loads.push(key); return data(key); }, current, 0);
  for (const key of ["a", "b", "a", "c", "a", "b", "12345", "b", "123456", "123456", "b"]) await read(key);
  assert.deepEqual(loads, ["a", "b", "c", "b", "12345", "b", "123456", "123456"]);
});

test("换工程后，迟到的旧代理不能覆盖同名素材", async () => {
  const cache = previewCache();
  let finish;
  const old = cache.get("same", () => new Promise(resolve => { finish = resolve; }), current, 0);
  cache.clear();
  assert.equal(await old, null);
  const fresh = await cache.get("same", async () => data("new"), current, 0);
  finish(data("old"));
  await Promise.resolve();
  assert.equal(await cache.get("same", async () => data("unexpected"), current, 0), fresh);
  assert.equal(await fresh.text(), "new");
});
