import { describe, expect, it } from "vitest";
import { ClockMap } from "./clockMap";

describe("ClockMap", () => {
  it("throws before any reading", () => {
    expect(() => new ClockMap().toPerf(1)).toThrow();
    expect(new ClockMap().ready).toBe(false);
  });

  it("with one reading assumes the clocks run at the same rate", () => {
    const m = new ClockMap();
    m.add(2, 5000);
    expect(m.toPerf(2.5)).toBeCloseTo(5500, 9);
  });

  it("fits drift and averages out reading jitter", () => {
    const m = new ClockMap();
    // Audio clock 50 ppm fast, offset 1234 ms, with +-1 ms jitter.
    const jitter = [0.8, -1, 0.3, -0.6, 1, -0.2, 0.5, -0.9, 0.1, -0.4];
    jitter.forEach((j, i) => {
      m.add(i, 1234 + i * 1000 * (1 - 50e-6) + j);
    });
    const truth = (s: number) => 1234 + s * 1000 * (1 - 50e-6);
    expect(Math.abs(m.toPerf(4.5) - truth(4.5))).toBeLessThan(0.5);
    expect(Math.abs(m.toPerf(10.2) - truth(10.2))).toBeLessThan(1);
  });

  it("ignores non-finite and non-increasing readings", () => {
    const m = new ClockMap();
    m.add(1, 1000);
    m.add(Number.NaN, 2000);
    m.add(2, Number.POSITIVE_INFINITY);
    m.add(0.5, 3000);
    m.add(3, 900);
    m.add(1, 1000);
    expect(m.toPerf(2)).toBeCloseTo(2000, 9);
  });

  it("keeps only the most recent readings", () => {
    const m = new ClockMap(3);
    // An old reading with a different offset must stop mattering.
    m.add(0, 0);
    for (let i = 1; i <= 3; i++) m.add(i, 500 + i * 1000);
    expect(m.toPerf(4)).toBeCloseTo(4500, 6);
  });
});
