// Renders the app icons from assets/mole.svg with Playwright's Chromium (already a dev
// dependency for the browser tests). Run `node scripts/render-icons.mjs` after editing the SVG
// and commit the PNGs: the manifest and iOS need raster icons.
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = readFileSync(new URL("../assets/mole.svg", import.meta.url), "utf8");
const out = new URL("../public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });

const sizes = {
  "icon-512.png": 512,
  "icon-192.png": 192,
  "apple-touch-icon.png": 180,
  "favicon-32.png": 32,
};

const browser = await chromium.launch();
for (const [name, size] of Object.entries(sizes)) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  await page.screenshot({ path: new URL(name, out).pathname, omitBackground: false });
  await page.close();
  console.log(`${name} ${size}x${size}`);
}
await browser.close();
