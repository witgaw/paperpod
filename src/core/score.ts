import type { RepRecord } from "./deskRep";

/**
 * Laptop drill score. A correct hit earns points in proportion to speed, 100 at `PERFECT_MS`
 * or faster: shaving 20 ms off 300 ms is harder than off 800 ms, so the fast end pays more.
 * Correct hits in a row multiply their points (streak), anticipating costs points, and other
 * misses earn nothing and end the streak.
 */
export const PERFECT_MS = 150;
export const MAX_POINTS = 100;
/** A correct side with no hit heard: the player did their part, but there is no time to score. */
export const NO_TIME_POINTS = 10;
export const EARLY_PENALTY = -50;
export const STREAK_STEP = 0.1;
export const MAX_MULTIPLIER = 2;

/** Points for a rep before the streak multiplier. */
export function basePoints(r: RepRecord): number {
  switch (r.outcome) {
    case "hit":
      if (r.correctedMs === null) return NO_TIME_POINTS;
      return Math.min(MAX_POINTS, (MAX_POINTS * PERFECT_MS) / Math.max(r.correctedMs, 1));
    case "falseStart":
    case "tooEarly":
      return EARLY_PENALTY;
    default:
      return 0;
  }
}

export interface ScoredRep {
  points: number;
  multiplier: number;
}

export interface SessionScore {
  total: number;
  reps: ScoredRep[];
  /** Correct hits in a row at the end of the records. */
  streak: number;
  bestStreak: number;
}

/** Scores reps in order; each rep's points are rounded to a whole number. */
export function scoreSession(records: readonly RepRecord[]): SessionScore {
  let streak = 0;
  let bestStreak = 0;
  let total = 0;
  const reps = records.map((r): ScoredRep => {
    const base = basePoints(r);
    if (r.outcome !== "hit") {
      streak = 0;
      total += base;
      return { points: base, multiplier: 1 };
    }
    const multiplier = Math.min(MAX_MULTIPLIER, 1 + STREAK_STEP * streak);
    const points = Math.round(base * multiplier);
    streak++;
    bestStreak = Math.max(bestStreak, streak);
    total += points;
    return { points, multiplier };
  });
  return { total, reps, streak, bestStreak };
}
