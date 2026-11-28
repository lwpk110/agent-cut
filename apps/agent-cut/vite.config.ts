import { defineConfig } from "vite";

// Tauri 2 + Vite: dev server on 1420 (matches src-tauri/tauri.conf.json),
// build output goes to dist/ (frontendDist in tauri.conf.json).
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
