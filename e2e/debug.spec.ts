import { expect, test } from "./fixtures";

// Chromium's fake camera shows a test pattern (no hands) and its fake microphone beeps about
// once a second. This checks the whole pipeline runs from the app's own origin; detection and
// timing correctness are covered by unit tests against traces.
test("debug screen runs the camera, hand model and microphone pipeline", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#debug");
  await page.getByRole("button", { name: "Start camera and microphone" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 45_000 });

  const stat = (key: string) => page.locator(`[data-stat="${key}"]`);
  await expect(stat("debug.delegate")).toHaveText(/^(GPU|CPU)$/);
  await expect(stat("debug.clock")).toHaveText(/^(captureTime|presentationTime)$/);
  await expect(stat("debug.mic")).toHaveText(/\d+ Hz/);
  await expect(stat("debug.camera")).toHaveText(/^\d+x\d+$/);
  await expect(stat("debug.hands")).toHaveText("0");
  // Frames flowing is enough: CI runs the model on a slow CPU at a few fps, which says
  // nothing about a phone. Frame rate is measured on devices.
  await expect
    .poll(async () => Number(await stat("debug.fps").textContent()), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await expect(stat("debug.commit")).not.toHaveText("");
  await expect(stat("debug.inference")).toHaveText(/^\d+ ms$/);
  await expect
    .poll(async () => Number(await stat("debug.cameraFps").textContent()))
    .toBeGreaterThan(0);

  // The fake microphone's beeps are sharp tones; the detector should report them.
  await expect(page.locator('[data-stat="onsets"] li').first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Start camera and microphone" })).toBeVisible();
});

const startDebug = async (page: import("@playwright/test").Page) => {
  await page.goto("/#debug");
  await page.getByRole("button", { name: "Start camera and microphone" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 45_000 });
};

test("microphone still starts when the combined camera and microphone request fails", async ({
  page,
}) => {
  test.setTimeout(60_000);
  // Some Android devices reject video and audio requested together but allow each alone.
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c?: MediaStreamConstraints) =>
      c?.audio && c?.video
        ? Promise.reject(new DOMException("Could not start video source", "NotReadableError"))
        : original(c);
  });
  await startDebug(page);
  await expect(page.locator('[data-stat="debug.mic"]')).toHaveText(/\d+ Hz/);
});

test("a denied microphone shows why and the camera keeps running", async ({ page }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c?: MediaStreamConstraints) =>
      c?.audio
        ? Promise.reject(new DOMException("Permission denied", "NotAllowedError"))
        : original(c);
  });
  await startDebug(page);
  await expect(page.locator('[data-stat="debug.mic"]')).toHaveText(
    "off (vision only) (NotAllowedError: Permission denied)",
  );
  await expect
    .poll(async () => Number(await page.locator('[data-stat="debug.fps"]').textContent()))
    .toBeGreaterThan(0);
});

test("the lower resolution option opens the camera at 640x480", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#debug");
  await page.getByLabel("Resolution").selectOption("640x480");
  await page.getByRole("button", { name: "Start camera and microphone" }).click();
  await expect(page.locator('[data-stat="debug.camera"]')).toHaveText("640x480", {
    timeout: 45_000,
  });
});

test("the landmark overlay covers exactly the video, whatever its shape", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#debug");
  // 4:3, unlike a 16:9 laptop camera; a portrait phone camera is similarly off 16:9.
  await page.getByLabel("Resolution").selectOption("640x480");
  await page.getByRole("button", { name: "Start camera and microphone" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 45_000 });
  const boxes = await page.evaluate(() => {
    const v = document.querySelector(".preview video") as HTMLVideoElement;
    const c = document.querySelector(".preview canvas") as HTMLCanvasElement;
    const r = (e: Element) => {
      const b = e.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    };
    return { video: r(v), canvas: r(c), intrinsic: v.videoWidth / v.videoHeight };
  });
  expect(boxes.canvas.x).toBeCloseTo(boxes.video.x, 0);
  expect(boxes.canvas.y).toBeCloseTo(boxes.video.y, 0);
  expect(boxes.canvas.w).toBeCloseTo(boxes.video.w, 0);
  expect(boxes.canvas.h).toBeCloseTo(boxes.video.h, 0);
  // The displayed box has the video's own shape, so no letterboxing shifts the picture.
  expect(boxes.video.w / boxes.video.h).toBeCloseTo(boxes.intrinsic, 2);
});
