import type { RepRecord } from "./deskRep";

export interface SessionPlanConfig {
  reps: number;
  targetIds: readonly string[];
  delayMinMs: number;
  delayMaxMs: number;
}

export interface PlannedRep {
  index: number;
  calledTargetId: string;
  delayMs: number;
}

/**
 * Draws the session's reps up front from `random` (values in [0, 1)), so a session is
 * reproducible from its seed and the trace records exactly what was planned. With three or
 * more targets the same target is never called twice in a row (a repeat lets the player stay
 * on its side); with two, that rule would make the sequence strictly alternate, so repeats
 * are allowed.
 */
export function planSession(config: SessionPlanConfig, random: () => number): PlannedRep[] {
  const { reps, targetIds, delayMinMs, delayMaxMs } = config;
  if (targetIds.length === 0) throw new Error("A session needs at least one target");
  if (!(delayMaxMs >= delayMinMs) || delayMinMs < 0) throw new Error("Invalid delay range");
  const plan: PlannedRep[] = [];
  let previous: string | undefined;
  for (let index = 0; index < reps; index++) {
    const choices = targetIds.length > 2 ? targetIds.filter((id) => id !== previous) : targetIds;
    const calledTargetId = choices[
      Math.min(choices.length - 1, Math.floor(random() * choices.length))
    ] as string;
    const delayMs = Math.round(delayMinMs + random() * (delayMaxMs - delayMinMs));
    plan.push({ index, calledTargetId, delayMs });
    previous = calledTargetId;
  }
  return plan;
}

/** Small deterministic PRNG (mulberry32) so sessions can be replayed from a seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SessionSummary {
  reps: number;
  hits: number;
  wrong: number;
  timeouts: number;
  falseStarts: number;
  tooEarly: number;
  /** Hits over reps that got a touch or timed out; false starts and anticipations excluded. */
  accuracy: number | null;
  /** Of correct hits, corrected reaction time. */
  medianMs: number | null;
  bestMs: number | null;
  lowerPrecision: number;
}

export function summarise(records: readonly RepRecord[]): SessionSummary {
  const count = (o: RepRecord["outcome"]) => records.filter((r) => r.outcome === o).length;
  const hits = count("hit");
  const wrong = count("wrong");
  const timeouts = count("timeout");
  const judged = hits + wrong + timeouts;
  const times = records
    .filter((r) => r.outcome === "hit" && r.correctedMs !== null)
    .map((r) => r.correctedMs as number)
    .sort((a, b) => a - b);
  const mid = times.length >> 1;
  const medianMs =
    times.length === 0
      ? null
      : times.length % 2
        ? (times[mid] as number)
        : ((times[mid - 1] as number) + (times[mid] as number)) / 2;
  return {
    reps: records.length,
    hits,
    wrong,
    timeouts,
    falseStarts: count("falseStart"),
    tooEarly: count("tooEarly"),
    accuracy: judged === 0 ? null : hits / judged,
    medianMs,
    bestMs: times[0] ?? null,
    lowerPrecision: records.filter((r) => r.lowerPrecision).length,
  };
}

/** Discarded reps (false starts, anticipations) do not count toward the session's reps. */
export const MAX_ATTEMPTS_PER_REP = 2;

export function isDiscarded(r: RepRecord): boolean {
  return r.outcome === "falseStart" || r.outcome === "tooEarly";
}

/** Done after `reps` judged reps, or after `reps * MAX_ATTEMPTS_PER_REP` attempts in total. */
export function sessionComplete(records: readonly RepRecord[], reps: number): boolean {
  const judged = records.filter((r) => !isDiscarded(r)).length;
  return judged >= reps || records.length >= reps * MAX_ATTEMPTS_PER_REP;
}
