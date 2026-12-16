import { expect, test } from "./fixtures";

test("app renders its name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("paperpod");
});

test.describe("in a Polish browser", () => {
  test.use({ locale: "pl-PL" });

  test("the UI is Polish", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Trening reakcji z papierowymi celami")).toBeVisible();
  });
});

test("fake camera and microphone are available", async ({ page }) => {
  await page.goto("/");
  const tracks = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    const kinds = stream.getTracks().map((t) => t.kind);
    for (const t of stream.getTracks()) t.stop();
    return kinds.sort();
  });
  expect(tracks).toEqual(["audio", "video"]);
});

test("the content security policy blocks requests to other hosts", async ({ page }) => {
  await page.goto("/");
  const outcome = await page.evaluate(() =>
    fetch("https://example.com/").then(
      () => "sent",
      () => "blocked",
    ),
  );
  expect(outcome).toBe("blocked");
});

test("after the first load the app, hand model and WASM work offline", async ({
  page,
  context,
}) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // The worker claims the page once active; wait until it controls it.
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("paperpod");
  const sizes = await page.evaluate(async () => {
    const size = async (path: string) => {
      const response = await fetch(path);
      return response.ok ? (await response.arrayBuffer()).byteLength : -response.status;
    };
    return {
      model: await size("models/hand_landmarker.task"),
      wasm: await size("mediapipe/wasm/vision_wasm_internal.wasm"),
      icon: await size("icons/icon-192.png"),
    };
  });
  expect(sizes.model).toBeGreaterThan(1_000_000);
  expect(sizes.wasm).toBeGreaterThan(1_000_000);
  expect(sizes.icon).toBeGreaterThan(1000);
  // A route loads offline too, and the Debug screen starts the hand model from the cache.
  await page.goto("/#debug");
  await page.getByRole("button", { name: "Start camera and microphone" }).click();
  await expect(page.locator('[data-stat="debug.delegate"]')).toHaveText(/^(GPU|CPU)$/, {
    timeout: 45_000,
  });
});

test("the manifest makes the app installable", async ({ page }) => {
  await page.goto("/");
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement;
    return (await fetch(link.href)).json();
  });
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toContain("512x512");
  const touchIcon = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement;
    return (await fetch(link.href)).status;
  });
  expect(touchIcon).toBe(200);
});
