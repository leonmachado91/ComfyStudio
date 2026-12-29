import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(webDir, "..");

export default defineConfig({
  root: webDir,
  plugins: [react()],
  resolve: {
    alias: {
      "@studio/sdk": path.resolve(webDir, "src/extensions/sdk.ts"),
    },
  },
  build: {
    outDir: path.resolve(webDir, "dist"),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    fs: {
      allow: [projectRoot],
    },
    proxy: {
      "/api": "http://127.0.0.1:3100",
    },
  },
});
