import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const MEDIAPIPE_WASM_DIR = fileURLToPath(
  new URL("./node_modules/@mediapipe/tasks-vision/wasm/", import.meta.url),
);
const MEDIAPIPE_WASM_FILES = ["vision_wasm_internal.js", "vision_wasm_internal.wasm"];
const MEDIAPIPE_LICENSE = fileURLToPath(new URL("./public/models/LICENSE", import.meta.url));

/**
 * Self-hosts the MediaPipe WASM runtime at `<base>mediapipe/wasm/`, copied from the npm
 * package so its version always matches the JS API (pinned in package-lock.json). The files
 * are about 15 MB, so they are taken from node_modules rather than committed.
 */
function mediapipeWasm(): Plugin {
  let base = "/";
  return {
    name: "mediapipe-wasm",
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const prefix = `${base}mediapipe/wasm/`;
        const name = req.url?.split("?")[0]?.slice(prefix.length);
        if (!req.url?.startsWith(prefix) || !name || !MEDIAPIPE_WASM_FILES.includes(name)) {
          next();
          return;
        }
        res.setHeader(
          "Content-Type",
          name.endsWith(".wasm") ? "application/wasm" : "text/javascript",
        );
        res.end(readFileSync(MEDIAPIPE_WASM_DIR + name));
      });
    },
    generateBundle() {
      for (const name of MEDIAPIPE_WASM_FILES) {
        this.emitFile({
          type: "asset",
          fileName: `mediapipe/wasm/${name}`,
          source: readFileSync(MEDIAPIPE_WASM_DIR + name),
        });
      }
      this.emitFile({
        type: "asset",
        fileName: "mediapipe/wasm/LICENSE",
        source: readFileSync(MEDIAPIPE_LICENSE),
      });
    },
  };
}

// BASE_PATH lets the same build serve from /paperpod/ on GitHub Pages or / on a custom domain.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [preact(), mediapipeWasm()],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
