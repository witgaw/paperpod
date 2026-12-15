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
