import { describe, expect, it } from "vitest";
import { DEFAULT_ONSET_CONFIG } from "./onsetDetector";
import { countsAsHit, TAP_CHECK_FRACTION, tapThreshold } from "./sensitivity";
import type { TraceOnset } from "./trace";

const hit = (energyRatio: number, verdict: TraceOnset["verdict"] = "accepted"): TraceOnset => ({
  t: 0,
  energyRatio,
  flux: 2,
  floor: 1e-6,
  verdict,
});

describe("tapThreshold", () => {
  it("is a fraction of the quietest check hit", () => {
    expect(tapThreshold([hit(400), hit(1000), hit(250)])).toBeCloseTo(TAP_CHECK_FRACTION * 250);
  });

  it("ignores one very loud hit", () => {
    expect(tapThreshold([hit(300), hit(1e9)])).toBeCloseTo(TAP_CHECK_FRACTION * 300);
  });

  it("never drops below the detector's own threshold", () => {
    expect(tapThreshold([hit(21), hit(25)])).toBe(DEFAULT_ONSET_CONFIG.energyRatio);
  });

  it("needs at least two usable hits", () => {
    expect(tapThreshold([])).toBeNull();
    expect(tapThreshold([hit(500)])).toBeNull();
    expect(tapThreshold([hit(500), hit(800, "weak")])).toBeNull();
  });

  it("skips rejected candidates and broken values", () => {
    expect(
      tapThreshold([
        hit(500),
        hit(600),
        hit(5, "weak"),
        hit(10_000, "notSharp"),
        hit(Number.NaN),
        hit(Number.POSITIVE_INFINITY),
        hit(-3),
      ]),
    ).toBeCloseTo(TAP_CHECK_FRACTION * 500);
  });
});

describe("countsAsHit", () => {
  it("takes accepted onsets when no check was done", () => {
    expect(countsAsHit(hit(21), undefined)).toBe(true);
    expect(countsAsHit(hit(1000, "refractory"), undefined)).toBe(false);
  });

  it("rejects accepted onsets quieter than the threshold", () => {
    expect(countsAsHit(hit(59), 60)).toBe(false);
    expect(countsAsHit(hit(60), 60)).toBe(true);
  });

  it("never takes a rejected onset, however loud", () => {
    expect(countsAsHit(hit(1e6, "notSharp"), 60)).toBe(false);
    expect(countsAsHit(hit(1e6, "weak"), 60)).toBe(false);
  });
});
