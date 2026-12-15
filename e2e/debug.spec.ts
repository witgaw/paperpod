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

  // The fake microphone's beeps are sharp tones; the detector should report them.
  await expect(page.locator('[data-stat="onsets"] li').first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Start camera and microphone" })).toBeVisible();
});
