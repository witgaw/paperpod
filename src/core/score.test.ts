import { describe, expect, it } from "vitest";
import type { Outcome, RepRecord } from "./deskRep";
import {
  basePoints,
  EARLY_PENALTY,
  MAX_MULTIPLIER,
  MAX_POINTS,
  NO_TIME_POINTS,
  scoreSession,
} from "./score";

const rep = (outcome: Outcome, correctedMs: number | null = null): RepRecord => ({
  outcome,
  cueType: "visual",
  calledTargetId: "left>left",
  touchedTargetId: null,
  hand: null,
  t0: 0,
  touchT: null,
  rawMs: correctedMs,
  correctedMs,
  source: correctedMs === null ? null : "audio",
  lowerPrecision: correctedMs === null,
});
const hit = (ms: number | null) => rep("hit", ms);

describe("basePoints", () => {
  it.each([
    [150, 100],
    [200, 75],
    [300, 50],
    [600, 25],
    [1000, 15],
  ])("a hit in %i ms is worth %f", (ms, points) => {
    expect(basePoints(hit(ms))).toBeCloseTo(points);
  });

  it("is capped at the maximum however fast, and never divides by zero", () => {
    expect(basePoints(hit(120))).toBe(MAX_POINTS);
    expect(basePoints(hit(0))).toBe(MAX_POINTS);
  });

  it("is strictly higher for every faster hit above the cap", () => {
    for (let ms = 151; ms < 2000; ms++) {
      expect(basePoints(hit(ms))).toBeGreaterThan(basePoints(hit(ms + 1)));
    }
  });

  it("scores the other outcomes", () => {
    expect(basePoints(hit(null))).toBe(NO_TIME_POINTS);
    expect(basePoints(rep("wrong", 200))).toBe(0);
    expect(basePoints(rep("timeout"))).toBe(0);
    expect(basePoints(rep("falseStart"))).toBe(EARLY_PENALTY);
    expect(basePoints(rep("tooEarly", 60))).toBe(EARLY_PENALTY);
  });
});

describe("scoreSession", () => {
  it("multiplies a streak by 10% per hit already in it", () => {
    const s = scoreSession([hit(300), hit(300), hit(300)]);
    expect(s.reps.map((r) => r.multiplier)).toEqual([1, 1.1, 1.2]);
    expect(s.reps.map((r) => r.points)).toEqual([50, 55, 60]);
    expect(s.total).toBe(165);
    expect(s.streak).toBe(3);
  });

  it("caps the multiplier", () => {
    const s = scoreSession(Array.from({ length: 30 }, () => hit(150)));
    expect(Math.max(...s.reps.map((r) => r.multiplier))).toBe(MAX_MULTIPLIER);
    expect(s.reps[29]?.points).toBe(MAX_POINTS * MAX_MULTIPLIER);
  });

  it("a miss of any kind ends the streak; the penalty is not multiplied", () => {
    const s = scoreSession([hit(300), hit(300), rep("falseStart"), hit(300), rep("wrong", 250)]);
    expect(s.reps.map((r) => r.points)).toEqual([50, 55, EARLY_PENALTY, 50, 0]);
    expect(s.streak).toBe(0);
    expect(s.bestStreak).toBe(2);
    expect(s.total).toBe(105);
  });

  it("a correct side without a time keeps the streak going", () => {
    const s = scoreSession([hit(300), hit(null), hit(300)]);
    expect(s.reps.map((r) => r.points)).toEqual([50, 11, 60]);
    expect(s.bestStreak).toBe(3);
  });

  it("can go below zero, and an empty session is zero", () => {
    expect(scoreSession([rep("tooEarly", 50), rep("timeout")]).total).toBe(EARLY_PENALTY);
    expect(scoreSession([])).toEqual({ total: 0, reps: [], streak: 0, bestStreak: 0 });
  });
});
