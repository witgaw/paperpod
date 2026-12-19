import type { RepRecord } from "./deskRep";
import { summarise } from "./session";

/**
 * High scores, kept on the device. One table per setup (target set and number of reps), because
 * a longer session adds up to more points. Only sessions played to the end with the standard
 * limits count, so a short or lenient setup cannot fill the table.
 */
export const TABLE_SIZE = 5;
export const MIN_REPS = 10;
export const MAX_TIMEOUT_MS = 2000;
/** At most this share of judged reps may lack a time (hit not heard). */
export const MAX_LOWER_PRECISION = 0.2;

export interface HighScore {
  score: number;
  medianMs: number | null;
  /** ISO time the session started. */
  at: string;
}

export interface HighScoreTable {
  scores: HighScore[];
  /** Lowest median reaction time of any counted session. */
  bestMedianMs: number | null;
}

export type HighScores = Record<string, HighScoreTable>;

export function tableKey(targetSet: string, reps: number): string {
  return `${targetSet}-${reps}`;
}

/** Why a session does not count, or null if it does. */
export function ineligibility(
  records: readonly RepRecord[],
  settings: { reps: number; timeoutMs: number },
): "short" | "unfinished" | "lenient" | "unheard" | null {
  if (settings.reps < MIN_REPS) return "short";
  if (settings.timeoutMs > MAX_TIMEOUT_MS) return "lenient";
  const s = summarise(records);
  const judged = s.hits + s.wrong + s.timeouts;
  if (judged < settings.reps) return "unfinished";
  if (s.lowerPrecision > MAX_LOWER_PRECISION * judged) return "unheard";
  return null;
}

export interface Placement {
  scores: HighScores;
  /** 1-based place in the table, or null if the score did not make it. */
  rank: number | null;
  newBestTime: boolean;
}

/** Adds a counted session to its table. Equal scores keep the older one ahead. */
export function placeScore(scores: HighScores, key: string, entry: HighScore): Placement {
  const table = scores[key] ?? { scores: [], bestMedianMs: null };
  const at = table.scores.findIndex((s) => s.score < entry.score);
  const index = at === -1 ? table.scores.length : at;
  const rank = index < TABLE_SIZE ? index + 1 : null;
  const newBestTime =
    entry.medianMs !== null && (table.bestMedianMs === null || entry.medianMs < table.bestMedianMs);
  const next: HighScoreTable = {
    scores: [...table.scores.slice(0, index), entry, ...table.scores.slice(index)].slice(
      0,
      TABLE_SIZE,
    ),
    bestMedianMs: newBestTime ? entry.medianMs : table.bestMedianMs,
  };
  return { scores: { ...scores, [key]: next }, rank, newBestTime };
}

/** Reads stored high scores, dropping anything malformed instead of failing. */
export function parseHighScores(raw: unknown): HighScores {
  const out: HighScores = {};
  if (typeof raw !== "object" || raw === null) return out;
  const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  for (const [key, value] of Object.entries(raw)) {
    const t = value as Partial<HighScoreTable> | null;
    if (typeof t !== "object" || t === null || !Array.isArray(t.scores)) continue;
    const scores = t.scores
      .filter(
        (s): s is HighScore =>
          typeof s === "object" &&
          s !== null &&
          finite(s.score) &&
          (s.medianMs === null || finite(s.medianMs)) &&
          typeof s.at === "string",
      )
      .sort((a, b) => b.score - a.score)
      .slice(0, TABLE_SIZE);
    out[key] = { scores, bestMedianMs: finite(t.bestMedianMs) ? t.bestMedianMs : null };
  }
  return out;
}
