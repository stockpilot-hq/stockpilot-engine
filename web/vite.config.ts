import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { serviceWorker } from "./sw-plugin";

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // One chunk per pane: each `src/panes/<name>/index.tsx` is a dynamic import (src/main.tsx), so Rollup builds it as its own
  // chunk with whatever only it uses; the chunk is named `pane-<name>`. Code several panes share lands in shared chunks.
  build: {
    rollupOptions: {
      output: {
        chunkFileNames: (chunk) => {
          const m = /\/src\/panes\/([^/]+)\/index\.tsx$/.exec(chunk.facadeModuleId ?? "");
          return m ? `assets/pane-${m[1]}-[hash].js` : "assets/[name]-[hash].js";
        },
      },
    },
  },
  server: { proxy: { "/api": "http://localhost:8787" } },
  test: {
    environment: "jsdom",
    globals: false,
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./test-setup.ts"],
  },
});
