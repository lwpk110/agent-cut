// 缓存只持有压缩数据。各图层自行创建与释放 URL，拆除一个图层不会中断另一个。
type Job = {
  key: string;
  priority: number;
  readers: (() => boolean)[];
  load: () => Promise<Blob>;
  result: Promise<Blob | null>;
  finish: (data: Blob | null) => void;
  fail: (reason: unknown) => void;
};

export function previewCache(maxBytes = 64 * 1024 * 1024, maxItems = 96) {
  const recent = new Map<string, Blob>();
  const pending = new Map<string, Job>();
  const queue: Job[] = [];
  let bytes = 0;
  let running = 0;

  function retain(key: string, data: Blob) {
    if (data.size > maxBytes) return;
    bytes += data.size;
    recent.set(key, data);
    for (const [old, blob] of recent) {
      if (bytes <= maxBytes && recent.size <= maxItems) break;
      recent.delete(old);
      bytes -= blob.size;
    }
  }

  async function run(job: Job) {
    running++;
    try {
      const data = await job.load();
      // 打开另一个工程后，同一路径可能已对应新的素材。
      if (pending.get(job.key) === job) {
        retain(job.key, data);
        job.finish(data);
      }
    } catch (e) {
      job.fail(e);
    } finally {
      if (pending.get(job.key) === job) pending.delete(job.key);
      running--;
      pump();
    }
  }

  function pump() {
    // 后台最多同时预取两路，保留一个位置响应新的播放或定位请求。
    queue.sort((a, b) => a.priority - b.priority);
    while (queue.length && running < (queue[0].priority ? 2 : 3)) {
      const job = queue.shift()!;
      if (job.readers.some(current => current())) void run(job);
      else {
        pending.delete(job.key);
        job.finish(null);
      }
    }
  }

  function get(key: string, load: Job["load"], current: () => boolean, priority: number) {
    if (!current()) return Promise.resolve(null);
    const cached = recent.get(key);
    if (cached) {
      recent.delete(key);
      recent.set(key, cached);
      return Promise.resolve(cached);
    }
    const existing = pending.get(key);
    if (existing) {
      existing.readers.push(current);
      existing.priority = Math.min(existing.priority, priority);
      pump();
      return existing.result;
    }
    let finish!: Job["finish"], fail!: Job["fail"];
    const result = new Promise<Blob | null>((resolve, reject) => { finish = resolve; fail = reject; });
    const job = { key, load, priority, readers: [current], result, finish, fail };
    pending.set(key, job);
    queue.push(job);
    pump();
    return result;
  }

  function clear() {
    bytes = 0;
    recent.clear();
    queue.length = 0;
    for (const job of pending.values()) job.finish(null);
    pending.clear();
  }
  return { get, clear, has: (key: string) => recent.has(key) || pending.has(key) };
}
