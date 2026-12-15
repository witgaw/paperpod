import { test as base, expect } from "@playwright/test";

/**
 * Every test gets an automatic fixture that records requests to any host other than the app's
 * own origin and fails the test if there were any. The app must make no network requests
 * beyond loading itself from its origin.
 */
export const test = base.extend<{ foreignRequests: string[] }>({
  foreignRequests: [
    async ({ page, baseURL }, use) => {
      const origin = new URL(baseURL ?? "http://localhost").origin;
      const foreign: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol === "data:" || url.protocol === "blob:") return;
        if (url.origin !== origin) foreign.push(request.url());
      });
      await use(foreign);
      expect(foreign, "requests to hosts other than the app origin").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
