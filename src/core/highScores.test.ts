import { describe, expect, it } from "vitest";
import type { Outcome, RepRecord } from "./deskRep";
import {
  type HighScore,
  type HighScores,
  ineligibility,
  parseHighScores,
  placeScore,
  TABLE_SIZE,
} from "./highScores";

const rep = (outcome: Outcome, correctedMs: number | null = 300): RepRecord => ({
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
const reps = (n: number, outcome: Outcome = "hit", ms: number | null = 300) =>
  Array.from({ length: n }, () => rep(outcome, ms));
const entry = (score: number, medianMs: number | null = 300, at = `t${score}`): HighScore => ({
  score,
  medianMs,
  at,
});

describe("ineligibility", () => {
  const std = { reps: 20, timeoutMs: 2000 };

  it("counts a finished standard session, discarded reps and misses included", () => {
    expect(ineligibility([...reps(18), ...reps(2, "timeout"), rep("falseStart")], std)).toBeNull();
  });

  it("rejects short, lenient, unfinished and mostly unheard sessions", () => {
    expect(ineligibility(reps(9), { reps: 9, timeoutMs: 2000 })).toBe("short");
    expect(ineligibility(reps(20), { reps: 20, timeoutMs: 2500 })).toBe("lenient");
    expect(ineligibility([...reps(19), ...reps(5, "falseStart")], std)).toBe("unfinished");
    expect(ineligibility([...reps(16), ...reps(4, "hit", null)], std)).toBeNull();
    expect(ineligibility([...reps(15), ...reps(5, "hit", null)], std)).toBe("unheard");
  });
});

describe("placeScore", () => {
  it("ranks into an empty table and records the best median", () => {
    const p = placeScore({}, "simple-20", entry(500, 320));
    expect(p.rank).toBe(1);
    expect(p.newBestTime).toBe(true);
    expect(p.scores["simple-20"]).toEqual({ scores: [entry(500, 320)], bestMedianMs: 320 });
  });

  it("keeps the table sorted, at most TABLE_SIZE long, older first on ties", () => {
    let s: HighScores = {};
    for (const n of [300, 700, 500, 100, 900, 500])
      s = placeScore(s, "k", entry(n, 300, `${n}-${s.k?.scores.length ?? 0}`)).scores;
    expect(s.k?.scores.map((e) => e.score)).toEqual([900, 700, 500, 500, 300]);
    expect(s.k?.scores[2]?.at).toBe("500-2");
    expect(s.k?.scores).toHaveLength(TABLE_SIZE);
  });

  it("a score below a full table is not placed but can still set the best time", () => {
    let s: HighScores = {};
    for (const n of [900, 800, 700, 600, 500]) s = placeScore(s, "k", entry(n, 300)).scores;
    const p = placeScore(s, "k", entry(400, 250));
    expect(p.rank).toBeNull();
    expect(p.newBestTime).toBe(true);
    expect(p.scores.k?.scores.map((e) => e.score)).toEqual([900, 800, 700, 600, 500]);
    expect(p.scores.k?.bestMedianMs).toBe(250);
  });

  it("an equal median is not a new best time, and no median never is", () => {
    const s = placeScore({}, "k", entry(100, 300)).scores;
    expect(placeScore(s, "k", entry(50, 300)).newBestTime).toBe(false);
    expect(placeScore(s, "k", entry(50, null)).newBestTime).toBe(false);
  });

  it("keeps tables apart and does not change its input", () => {
    const s = placeScore({}, "simple-20", entry(100)).scores;
    const frozen = JSON.stringify(s);
    const p = placeScore(s, "cross-20", entry(50));
    expect(JSON.stringify(s)).toBe(frozen);
    expect(p.rank).toBe(1);
    expect(Object.keys(p.scores).sort()).toEqual(["cross-20", "simple-20"]);
  });
});

describe("parseHighScores", () => {
  it("round-trips through JSON", () => {
    const s = placeScore({}, "k", entry(100, 300)).scores;
    expect(parseHighScores(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it("drops malformed entries and tables instead of failing", () => {
    expect(parseHighScores(null)).toEqual({});
    expect(parseHighScores("x")).toEqual({});
    expect(
      parseHighScores({
        a: {
          scores: [
            entry(5),
            { score: "9", medianMs: 1, at: "x" },
            null,
            { score: 7, at: "y", medianMs: Number.NaN },
          ],
          bestMedianMs: "fast",
        },
        b: { scores: "nope" },
        c: null,
      }),
    ).toEqual({ a: { scores: [entry(5)], bestMedianMs: null } });
  });

  it("re-sorts and trims a tampered table", () => {
    const scores = [1, 2, 3, 4, 5, 6, 7].map((n) => entry(n));
    expect(
      parseHighScores({ k: { scores, bestMedianMs: 200 } }).k?.scores.map((e) => e.score),
    ).toEqual([7, 6, 5, 4, 3]);
  });
});
