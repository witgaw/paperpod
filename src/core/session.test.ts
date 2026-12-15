import { describe, expect, it } from "vitest";
import type { RepRecord } from "./deskRep";
import { planSession, seededRandom, sessionComplete, summarise } from "./session";

const targets = ["t1", "t2", "t3", "t4"];

describe("planSession", () => {
  it("is reproducible from a seed", () => {
    const cfg = { reps: 40, targetIds: targets, delayMinMs: 1500, delayMaxMs: 4000 };
    expect(planSession(cfg, seededRandom(7))).toEqual(planSession(cfg, seededRandom(7)));
    expect(planSession(cfg, seededRandom(7))).not.toEqual(planSession(cfg, seededRandom(8)));
  });

  it("never repeats a target back to back, uses all targets, keeps delays in range", () => {
    const plan = planSession(
      { reps: 500, targetIds: targets, delayMinMs: 1500, delayMaxMs: 4000 },
      seededRandom(1),
    );
    for (let i = 1; i < plan.length; i++)
      expect(plan[i]?.calledTargetId).not.toBe(plan[i - 1]?.calledTargetId);
    expect(new Set(plan.map((p) => p.calledTargetId))).toEqual(new Set(targets));
    for (const p of plan) {
      expect(p.delayMs).toBeGreaterThanOrEqual(1500);
      expect(p.delayMs).toBeLessThanOrEqual(4000);
    }
  });

  it("survives a random source that returns its extremes", () => {
    for (const v of [0, 0.9999999999]) {
      const plan = planSession(
        { reps: 5, targetIds: targets, delayMinMs: 1000, delayMaxMs: 2000 },
        () => v,
      );
      for (const p of plan) expect(targets).toContain(p.calledTargetId);
    }
  });

  it("with two targets, does not just alternate", () => {
    const plan = planSession(
      { reps: 200, targetIds: ["a", "b"], delayMinMs: 0, delayMaxMs: 0 },
      seededRandom(3),
    );
    const repeats = plan.filter(
      (p, i) => i > 0 && p.calledTargetId === plan[i - 1]?.calledTargetId,
    ).length;
    expect(repeats).toBeGreaterThan(50);
    expect(repeats).toBeLessThan(150);
  });

  it("with one target, repeats it", () => {
    const plan = planSession(
      { reps: 3, targetIds: ["t1"], delayMinMs: 0, delayMaxMs: 0 },
      seededRandom(1),
    );
    expect(plan.map((p) => p.calledTargetId)).toEqual(["t1", "t1", "t1"]);
  });

  it("rejects no targets or an inverted delay range", () => {
    expect(() =>
      planSession({ reps: 1, targetIds: [], delayMinMs: 0, delayMaxMs: 1 }, Math.random),
    ).toThrow();
    expect(() =>
      planSession({ reps: 1, targetIds: targets, delayMinMs: 2, delayMaxMs: 1 }, Math.random),
    ).toThrow();
    expect(() =>
      planSession(
        { reps: 1, targetIds: targets, delayMinMs: Number.NaN, delayMaxMs: 1 },
        Math.random,
      ),
    ).toThrow();
  });
});

const rec = (
  outcome: RepRecord["outcome"],
  correctedMs: number | null = null,
  lowerPrecision = false,
): RepRecord => ({
  outcome,
  cueType: "visual",
  calledTargetId: "t1",
  touchedTargetId: null,
  hand: null,
  t0: null,
  touchT: null,
  rawMs: correctedMs,
  correctedMs,
  source: null,
  lowerPrecision,
});

describe("summarise", () => {
  it("median and best come from hits only; accuracy excludes discarded reps", () => {
    const s = summarise([
      rec("hit", 300),
      rec("hit", 250, true),
      rec("wrong", 200),
      rec("timeout"),
      rec("falseStart"),
      rec("tooEarly", 60),
      rec("hit", 400),
      rec("hit", 350),
    ]);
    expect(s).toMatchObject({
      reps: 8,
      hits: 4,
      wrong: 1,
      timeouts: 1,
      falseStarts: 1,
      tooEarly: 1,
      lowerPrecision: 1,
    });
    expect(s.medianMs).toBe(325);
    expect(s.bestMs).toBe(250);
    expect(s.accuracy).toBeCloseTo(4 / 6, 12);
  });

  it("odd number of hits gives the middle value", () => {
    expect(summarise([rec("hit", 300), rec("hit", 100), rec("hit", 200)]).medianMs).toBe(200);
  });

  it("no hits: no times, and no judged reps: no accuracy", () => {
    expect(summarise([])).toMatchObject({ medianMs: null, bestMs: null, accuracy: null });
    expect(summarise([rec("falseStart")])).toMatchObject({ accuracy: null });
    expect(summarise([rec("timeout")])).toMatchObject({ accuracy: 0, medianMs: null });
  });
});

describe("sessionComplete", () => {
  it("counts judged reps only, and caps attempts at twice the reps", () => {
    expect(sessionComplete([rec("hit", 1), rec("falseStart")], 2)).toBe(false);
    expect(sessionComplete([rec("hit", 1), rec("falseStart"), rec("timeout")], 2)).toBe(true);
    expect(sessionComplete([rec("falseStart"), rec("tooEarly"), rec("falseStart")], 2)).toBe(false);
    expect(
      sessionComplete(
        [rec("falseStart"), rec("tooEarly"), rec("falseStart"), rec("falseStart")],
        2,
      ),
    ).toBe(true);
  });
});
