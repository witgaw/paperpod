import type { HandContact, VisionTouch } from "./visionTouch";

export interface FusionConfig {
  /** A frame this long before an onset can place it. */
  windowBeforeMs: number;
  /** A frame this long after an onset can place it; longer because the hand stays on the target. */
  windowAfterMs: number;
}

export const DEFAULT_FUSION_CONFIG: FusionConfig = { windowBeforeMs: 100, windowAfterMs: 250 };

export interface FusionInput {
  /** Cue time, ms. */
  t0: number;
  timeoutMs: number;
  /** Per-frame target contacts, timestamps already corrected by `visionOffsetMs`. */
  frames: readonly { t: number; contacts: readonly HandContact[] }[];
  /** Confirmed vision touches, timestamps already corrected by `visionOffsetMs`. */
  touches: readonly VisionTouch[];
  /** Accepted audio onset times, ms, already outside the cue-sound blanking. */
  onsets: readonly number[];
}

export interface FusedTouch {
  t: number;
  zoneId: string;
  trackId: number;
  /** "audio": timed by the microphone, placed by vision. "vision": no matching onset, lower precision. */
  source: "audio" | "vision";
}

/**
 * Vision decides where, audio decides when. Returns the first touch in [t0, t0 + timeout]:
 * an onset placed by a hand in a target zone within the window around it, or a confirmed
 * vision touch that no such onset accounts for. Onsets with no hand in a zone (a door, the TV)
 * are ignored. Onsets earlier than t0 + 100 ms are kept so the caller can apply the
 * anticipation rule to them instead of silently falling back to a later vision time.
 */
export function fuseTouch(
  input: FusionInput,
  config: FusionConfig = DEFAULT_FUSION_CONFIG,
): FusedTouch | null {
  const { t0, timeoutMs, frames, touches, onsets } = input;
  const end = t0 + timeoutMs;
  const inRange = (t: number) => t >= t0 && t <= end;
  const candidates: FusedTouch[] = [];

  for (const o of [...onsets].filter(inRange).sort((a, b) => a - b)) {
    let best: { dt: number; t: number; contact: HandContact } | undefined;
    for (const f of frames) {
      const contact = f.contacts[0];
      if (!contact) continue;
      if (f.t < o - config.windowBeforeMs || f.t > o + config.windowAfterMs) continue;
      const dt = Math.abs(f.t - o);
      if (!best || dt < best.dt || (dt === best.dt && f.t < best.t)) best = { dt, t: f.t, contact };
    }
    if (best) {
      candidates.push({
        t: o,
        zoneId: best.contact.zoneId,
        trackId: best.contact.trackId,
        source: "audio",
      });
    }
  }

  for (const v of touches) {
    if (!inRange(v.t)) continue;
    const covered = candidates.some(
      (c) =>
        c.source === "audio" &&
        c.zoneId === v.zoneId &&
        c.trackId === v.trackId &&
        c.t >= v.t - config.windowAfterMs &&
        c.t <= v.t + config.windowBeforeMs,
    );
    if (!covered) candidates.push({ ...v, source: "vision" });
  }

  candidates.sort((a, b) => a.t - b.t);
  return candidates[0] ?? null;
}
