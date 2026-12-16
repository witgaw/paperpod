import { DEFAULT_ONSET_CONFIG } from "./onsetDetector";
import type { TraceOnset } from "./trace";

/**
 * Tap sensitivity from a setup check where the player hits each spot once, as hard as in the
 * drill. Loudness is the onset's peak energy over the noise floor (`energyRatio`). Hits are
 * accepted down to a fraction of the quietest check hit, so a softer hit in the drill still
 * counts, while quieter sounds near the microphone (a scratch, a click) do not. The threshold
 * never drops below the detector's own, so the check can only make the app stricter.
 */
export const TAP_CHECK_FRACTION = 0.3;
/** Check hits needed before a threshold is set. */
export const TAP_CHECK_MIN_HITS = 2;

/** The energy ratio threshold from the check's hits; null if there are too few usable hits. */
export function tapThreshold(checkHits: readonly TraceOnset[]): number | null {
  const levels = checkHits
    .filter((o) => o.verdict === "accepted")
    .map((o) => o.energyRatio)
    .filter((e) => Number.isFinite(e) && e > 0);
  if (levels.length < TAP_CHECK_MIN_HITS) return null;
  return Math.max(DEFAULT_ONSET_CONFIG.energyRatio, TAP_CHECK_FRACTION * Math.min(...levels));
}

/** Whether a session counts this onset as a hit, given the check's threshold (if any). */
export function countsAsHit(onset: TraceOnset, minEnergyRatio: number | undefined): boolean {
  if (onset.verdict !== "accepted") return false;
  return minEnergyRatio === undefined || onset.energyRatio >= minEnergyRatio;
}
