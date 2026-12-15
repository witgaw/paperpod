import { describe, expect, it } from "vitest";
import { percent, seconds } from "./format";

describe("format", () => {
  it("seconds use the locale's decimal separator", () => {
    expect(seconds(421.6, "en")).toBe("0.42 s");
    expect(seconds(421.6, "pl")).toBe("0,42 s");
    expect(seconds(1005, "en")).toBe("1.01 s");
  });

  it("percent rounds to whole numbers", () => {
    expect(percent(0.875, "en")).toBe("88%");
    expect(percent(1, "en")).toBe("100%");
    expect(percent(0, "pl")).toMatch(/^0\s?%$/);
  });
});
