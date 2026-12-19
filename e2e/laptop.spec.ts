import { expect, test } from "./fixtures";

/**
 * A whole Laptop session in the browser. Chromium's fake camera shows no hands, so a scripted
 * hand model (via the app's test hooks) plays the player: hands still at the start; when the
 * cue appears, the cued hand sweeps to the cued side and a hit is "heard" 350 ms after the cue.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const L = { x: 0.35, y: 0.6 };
    const R = { x: 0.65, y: 0.6 };
    const handAt = (p: { x: number; y: number }) => ({
      landmarks: Array.from({ length: 21 }, () => ({ x: p.x, y: p.y })),
      handedness: "Right" as const,
      score: 0.9,
    });
    let emit: ((t: number) => void) | null = null;
    let cue: { hand: string; side: string; t: number; heard: boolean } | null = null;
    (window as unknown as { __paperpodTest: unknown }).__paperpodTest = {
      onsets: (e: (t: number) => void) => {
        emit = e;
        (window as unknown as { __emit: typeof e }).__emit = e;
      },
      landmarker: {
        delegate: "CPU",
        close() {},
        detect(_video: unknown, t: number) {
          const current = document.body.dataset.cue;
          if (current && !cue) {
            const [hand, side] = current.split(">") as [string, string];
            cue = { hand, side, t, heard: false };
          }
          if (!current) cue = null;
          let l = L;
          let r = R;
          if (cue) {
            const k = Math.max(0, Math.min(1, (t - cue.t - 150) / 150));
            const to = { x: cue.side === "left" ? 0.08 : 0.92, y: 0.7 };
            const from = cue.hand === "left" ? L : R;
            const p = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
            if (cue.hand === "left") l = p;
            else r = p;
            if (!cue.heard && t - cue.t >= 350) {
              cue.heard = true;
              emit?.(cue.t + 350);
            }
          }
          return [handAt(l), handAt(r)];
        },
      },
    };
  });
});

test("a short Laptop session runs to results and exports its trace", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/#laptop");
  await page.getByLabel("Reps").fill("3");
  await page.getByText("Advanced").click();
  await page.getByLabel("Shortest delay (s)").fill("0.5");
  await page.getByLabel("Longest delay (s)").fill("0.7");
  await page.getByRole("button", { name: "Start" }).click();

  // Each result launches a points bubble and the score grows.
  await expect(page.locator('[data-stat="bubble"]').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-stat="bubble"]').first()).toHaveText(/^\+\d+/);

  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-stat="judged"]')).toHaveText("3");
  // Hits about 350 ms after the cue score about 43 points each, more with the streak.
  const finalScore = Number(await page.locator('[data-stat="final-score"]').textContent());
  expect(finalScore).toBeGreaterThan(100);
  await expect(page.locator('[data-stat="not-counted"]')).toContainText("at least 10 reps");
  await expect(page.locator('[data-stat="high-scores"]')).toBeHidden();
  await expect(page.locator('[data-stat="accuracy"]')).toHaveText("100%");
  // Hit heard 350 ms after the cue's frame; t0 is the paint frame, within a frame of it.
  const median = await page.locator('[data-stat="median"]').textContent();
  const ms = Number(median?.replace(" s", "")) * 1000;
  expect(ms).toBeGreaterThan(250);
  expect(ms).toBeLessThan(400);
  await expect(page.locator('[data-stat="reps"] tbody tr')).toHaveCount(3);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export session trace" }).click();
  const file = await download;
  const trace = JSON.parse(
    await new Promise<string>((resolve, reject) => {
      file
        .createReadStream()
        .then((s) => {
          let data = "";
          s.on("data", (c) => {
            data += c;
          });
          s.on("end", () => resolve(data));
          s.on("error", reject);
        })
        .catch(reject);
    }),
  );
  expect(trace.version).toBe(1);
  expect(trace.settings.profile).toBe("laptop");
  expect(trace.reps).toHaveLength(3);
  expect(trace.reps.every((r: { record: { outcome: string } }) => r.record.outcome === "hit")).toBe(
    true,
  );
  expect(trace.frames.length).toBeGreaterThan(30);
});

test("a finished 10 rep session enters the high scores", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/#laptop");
  await page.getByLabel("Reps").fill("10");
  await page.getByText("Advanced").click();
  await page.getByLabel("Shortest delay (s)").fill("0.5");
  await page.getByLabel("Longest delay (s)").fill("0.6");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('[data-stat="new-high"]')).toHaveText("New high score!");
  await expect(page.locator('[data-stat="new-best-time"]')).toBeVisible();
  const rows = page.locator('[data-stat="high-scores"] li');
  await expect(rows).toHaveCount(1);
  const finalScore = await page.locator('[data-stat="final-score"]').textContent();
  await expect(rows.first()).toContainText(finalScore ?? "missing");
  // The table survives a reload.
  await page.reload();
  const stored = await page.evaluate(() => localStorage.getItem("paperpod.laptop.highscores"));
  expect(JSON.parse(stored ?? "{}")["simple-10"].scores).toHaveLength(1);
});

test("the tap check's threshold is saved and ignores quieter hits in the session", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/#laptop");
  const status = page.locator('[data-stat="tap-threshold"]');
  await expect(status).toContainText("Not done");
  await page.getByRole("button", { name: "Check taps" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeDisabled();
  const save = page.getByRole("button", { name: "Use these hits" });
  await expect(save).toBeDisabled();
  const hit = (energyRatio: number) =>
    page.evaluate(
      (e) =>
        (window as unknown as { __emit: (t: number, e: number) => void }).__emit(
          performance.now(),
          e,
        ),
      energyRatio,
    );
  await hit(600);
  await expect(page.locator('[data-stat="tap-hits"] li')).toHaveCount(1);
  await expect(save).toBeDisabled();
  await hit(400);
  await save.click();
  // 0.3 of the quieter check hit.
  await expect(status).toContainText("120 times");
  await page.reload();
  await expect(status).toContainText("120 times");

  // The scripted session hits at energy ratio 100: below the threshold, so no times.
  await page.getByLabel("Reps").fill("2");
  await page.getByText("Advanced").click();
  await page.getByLabel("Shortest delay (s)").fill("0.5");
  await page.getByLabel("Longest delay (s)").fill("0.7");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[data-stat="judged"]')).toHaveText("2");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export session trace" }).click();
  const stream = await (await download).createReadStream();
  let data = "";
  for await (const chunk of stream) data += chunk;
  const trace = JSON.parse(data);
  expect(trace.settings.minEnergyRatio).toBe(120);
  expect(trace.onsets.map((o: { energyRatio: number }) => o.energyRatio)).toEqual([100, 100]);
  for (const r of trace.reps) {
    expect(r.record.outcome).toBe("hit");
    expect(r.record.rawMs).toBeNull();
  }

  await page.getByRole("button", { name: "Again" }).click();
  await page.getByRole("button", { name: "Forget the check" }).click();
  await expect(status).toContainText("Not done");
});

test("stopping before any rep goes to an empty results screen", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#laptop");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible();
  await expect(page.locator('[data-stat="judged"]')).toHaveText("0");
  await page.getByRole("button", { name: "Again" }).click();
  await expect(page.getByRole("button", { name: "Start" })).toBeVisible();
});

test("stopping a running session keeps the results on screen", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/#laptop");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator('[data-stat="hands"]')).toHaveText("Hands seen: 2", {
    timeout: 45_000,
  });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible();
  // Nothing restarts behind the results.
  await page.waitForTimeout(1500);
  await expect(page.getByRole("heading", { name: "Results" })).toBeVisible();
  await expect(page.locator(".drill")).toBeHidden();
});
