import { execSync } from "node:child_process";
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

/**
 * The app makes no network requests after it loads. A Content-Security-Policy makes the
 * browser enforce that for every library: MediaPipe, for one, posts usage metrics to a Google
 * endpoint with no option to turn it off, and `connect-src 'self'` blocks it on the device.
 * Build only: the dev server needs inline scripts for hot reload.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
        injectTo: "head-prepend",
      },
    ],
  };
}

/** Short commit of the build, shown on the debug screen so device tests can name what they ran. */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

// BASE_PATH lets the same build serve from /paperpod/ on GitHub Pages or / on a custom domain.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [preact(), mediapipeWasm(), contentSecurityPolicy()],
  define: { __APP_COMMIT__: JSON.stringify(commit()) },
  test: {
    include: ["src/**/*.test.ts"],
  },
});
