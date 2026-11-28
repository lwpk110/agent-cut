import { createReadStream, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect, type Plugin } from "vite";

// Tauri 2 + Vite: dev server on 1420 (matches src-tauri/tauri.conf.json),
// build output goes to dist/ (frontendDist in tauri.conf.json).
//
// 音乐库文件住在仓库根目录的 assets/music/（不进 dist，不重复拷贝）。
// 开发与预览服务器在 /music/<file>.mp3 下提供它们，只供本地波形解码
// 用（Web Audio API fetch 后解码），不改构建产物、不联网。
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
    if (!existsSync(path) || !statSync(path).isFile()) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("Content-Type", "audio/mpeg");
    createReadStream(path).pipe(res);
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
