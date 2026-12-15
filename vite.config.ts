import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

// BASE_PATH lets the same build serve from /paperpod/ on GitHub Pages or / on a custom domain.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [preact()],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
