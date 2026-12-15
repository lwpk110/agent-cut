import { createReadStream, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect, type Plugin } from "vite";

// Tauri 2 + Vite: dev server on 1420 (matches src-tauri/tauri.conf.json),
// build output goes to dist/ (frontendDist in tauri.conf.json).
//
// 音乐库文件住在仓库根目录的 assets/music/（不进 dist，不重复拷贝）。
// 开发与预览服务器在 /music/<file>.mp3 下提供本地波形解码和配乐播放。
const MUSIC_DIR = fileURLToPath(new URL("../../assets/music", import.meta.url));

function serveMusic(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const url = req.url ?? "";
    if (!url.startsWith("/music/")) return next();
    const file = url.slice("/music/".length).split("?")[0];
    if (
      !file ||
      file.includes("/") ||
      file.includes("..") ||
      !file.endsWith(".mp3")
    ) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    const path = join(MUSIC_DIR, file);
    const stat = existsSync(path) && statSync(path);
    if (!stat || !stat.isFile() || !stat.size) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", "audio/mpeg");
    // 浏览器需要可寻址的字节范围，否则从工程中间开始播放时配乐会回到开头。
    res.setHeader("Accept-Ranges", "bytes");
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    let start = 0;
    let end = stat.size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) {
        res.statusCode = 416;
        res.setHeader("Content-Range", `bytes */${stat.size}`);
        return res.end();
      }
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    }
    res.setHeader("Content-Length", end - start + 1);
    if (req.method === "HEAD") return res.end();
    const stream = createReadStream(path, { start, end });
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  };
  return {
    name: "agent-cut-serve-music",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  clearScreen: false,
  plugins: [serveMusic()],
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
