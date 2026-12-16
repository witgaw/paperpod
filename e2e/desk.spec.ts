import { expect, test } from "./fixtures";

/**
 * Desk mode end to end: calibrate by tapping the preview, then a short session. A scripted
 * hand model (via the app's test hooks) reads the saved layout, rests both hands on the pads,
 * and on each cue moves the right hand onto the lit target; a hit is "heard" 300 ms after the
 * cue.
 */
const TARGETS = [0.2, 0.4, 0.6, 0.8].map((x) => ({ x, y: 0.4 }));
const PADS = [
  { x: 0.35, y: 0.8 },
  { x: 0.65, y: 0.8 },
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    type P = { x: number; y: number };
    type Z = { id: string; kind: string; x: number; y: number; w: number; h: number };
    const handAt = (p: P) => ({
      landmarks: Array.from({ length: 21 }, () => ({ x: p.x, y: p.y })),
      handedness: "Right" as const,
      score: 0.9,
    });
    const centre = (z: Z): P => ({ x: z.x + z.w / 2, y: z.y + z.h / 2 });
    let emit: ((t: number) => void) | null = null;
    let cue: { id: string; t: number; heard: boolean } | null = null;
    (window as unknown as { __paperpodTest: unknown }).__paperpodTest = {
      onsets: (e: (t: number) => void) => {
        emit = e;
      },
      landmarker: {
        delegate: "CPU",
        close() {},
        detect(_video: unknown, t: number) {
          const raw = localStorage.getItem("paperpod.desk.layout");
          if (!raw) return [];
          const zones = (JSON.parse(raw) as { zones: Z[] }).zones;
          const pads = zones.filter((z) => z.kind === "pad").sort((a, b) => a.x - b.x);
          const [left, right] = pads.map(centre) as [P, P];
          const current = document.body.dataset.cue;
          if (current && !cue) cue = { id: current, t, heard: false };
          if (!current) cue = null;
          let r = right;
          if (cue) {
            const target = zones.find((z) => z.id === cue?.id);
            if (target) {
              const to = centre(target);
              const k = Math.max(0, Math.min(1, (t - cue.t - 150) / 130));
              r = { x: right.x + (to.x - right.x) * k, y: right.y + (to.y - right.y) * k };
            }
            if (!cue.heard && t - cue.t >= 300) {
              cue.heard = true;
              emit?.(cue.t + 300);
            }
          }
          return [handAt(left), handAt(r)];
        },
      },
    };
  });
});

async function calibrate(page: import("@playwright/test").Page) {
  await page.goto("/#desk");
  await page.getByRole("button", { name: "Open camera" }).click();
  const canvas = page.getByTestId("calibration-canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");
  const instruction = page.locator('[data-stat="instruction"]');
  for (const [i, p] of TARGETS.entries()) {
    await expect(instruction).toHaveText(`Tap target ${i + 1}`);
    await canvas.click({ position: { x: box.width * p.x, y: box.height * p.y } });
  }
  for (const p of PADS) {
    await expect(instruction).toHaveText("Tap a hand pad");
    await canvas.click({ position: { x: box.width * p.x, y: box.height * p.y } });
  }
  await expect(instruction).toContainText("All set");
  await page.getByRole("button", { name: "Save layout" }).click();
}

test("calibrate, then a short Desk session runs to results", async ({ page }) => {
  test.setTimeout(90_000);
  await calibrate(page);
  await page.getByLabel("Reps").fill("3");
  await page.getByText("Advanced").click();
  await page.getByLabel("Shortest delay (s)").fill("0.5");
  await page.getByLabel("Longest delay (s)").fill("0.7");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-stat="judged"]')).toHaveText("3");
  await expect(page.locator('[data-stat="accuracy"]')).toHaveText("100%");
  const ms =
    Number((await page.locator('[data-stat="median"]').textContent())?.replace(" s", "")) * 1000;
  expect(ms).toBeGreaterThan(200);
  expect(ms).toBeLessThan(400);
});

test("the layout is kept: reopening Desk goes straight to setup", async ({ page }) => {
  test.setTimeout(60_000);
  await calibrate(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
  await page.getByRole("button", { name: "Set up targets again" }).click();
  await page.getByRole("button", { name: "Open camera" }).click();
  // The scripted hands rest on the saved pads, and the preview says so.
  await expect(page.locator('[data-stat="on-pads"]')).toHaveText("Hands on pads: 2 / 2", {
    timeout: 30_000,
  });
  // A palm is drawn (contact points in the target yellow) at the centre of each pad.
  const palmPixels = await page.evaluate(() => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement;
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    type Z = { kind: string; x: number; y: number; w: number; h: number };
    const zones = JSON.parse(localStorage.getItem("paperpod.desk.layout") as string).zones as Z[];
    return zones
      .filter((z) => z.kind === "pad")
      .map((z) => {
        const x = Math.round((z.x + z.w / 2) * canvas.width);
        const y = Math.round((z.y + z.h / 2) * canvas.height);
        return Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
      });
  });
  expect(palmPixels).toEqual([
    [0xff, 0xd2, 0x3f],
    [0xff, 0xd2, 0x3f],
  ]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator('[data-stat="on-pads"]')).toHaveText("Hands on pads: 1 / 1");
});

test("overlapping zones block saving until fixed", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#desk");
  await page.getByRole("button", { name: "Open camera" }).click();
  const canvas = page.getByTestId("calibration-canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("no canvas");
  const at = (p: { x: number; y: number }) =>
    canvas.click({ position: { x: box.width * p.x, y: box.height * p.y } });
  for (const p of TARGETS) await at(p);
  // First pad right on top of target 2.
  await at({ x: 0.42, y: 0.42 });
  await at(PADS[1] as { x: number; y: number });
  await expect(page.locator('[data-stat="issues"]')).toContainText("Target 2 overlaps Pad 1");
  await expect(page.getByRole("button", { name: "Save layout" })).toBeDisabled();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  for (const p of PADS) await at(p);
  await expect(page.getByRole("button", { name: "Save layout" })).toBeEnabled();
});
