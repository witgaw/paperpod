import { inZone, PALM_CONTACT, zoneCentre } from "./geometry";
import { DEFAULT_TRACKER_CONFIG, HandTracker, type TrackedHand } from "./handTracker";
import type { LandmarkFrame, Point, Zone } from "./types";

export interface VisionConfig {
  /** Zones are grown by this much (normalised units) on every side. */
  margin: number;
  /** A contact point slower than this (frame heights per second) counts as resting on a target. */
  speedThreshold: number;
  /** Consecutive slow in-zone frames needed to confirm a vision touch. */
  confirmFrames: number;
  /** How far back to look for the hand's direction when it is in two zones at once. */
  directionWindowMs: number;
}

export const DEFAULT_VISION_CONFIG: VisionConfig = {
  margin: 0.02,
  speedThreshold: 1,
  confirmFrames: 2,
  directionWindowMs: 100,
};

/** A hand with at least one contact point in a target zone in one frame. */
export interface HandContact {
  trackId: number;
  zoneId: string;
}

/** A confirmed vision touch, stamped with the first frame of the confirming run. */
export interface VisionTouch {
  t: number;
  zoneId: string;
  trackId: number;
}

export interface VisionFrame {
  t: number;
  hands: TrackedHand[];
  /** At most one per hand: the target zone it is in this frame, regardless of speed. */
  contacts: HandContact[];
  touches: VisionTouch[];
}

interface Streak {
  zoneId: string;
  startT: number;
  count: number;
  emitted: boolean;
}

/**
 * Applies the vision touch rule to landmark frames: a contact point inside a target zone and
 * slower than the threshold for `confirmFrames` consecutive frames. Pads take priority: a hand
 * whose palm centre is on a pad is not in any target zone, because a low front camera sees the
 * far pads just above the near targets.
 */
export class VisionTouchDetector {
  private readonly tracker: HandTracker;
  private readonly targets: Zone[];
  private readonly pads: Zone[];
  private streaks = new Map<number, Streak>();
  /** Per track: whether its palm was on a pad, and the zone it was in, on its previous frame. */
  private previous = new Map<number, { onPad: boolean; zoneId: string | undefined }>();

  constructor(
    zones: readonly Zone[],
    aspect: number,
    private readonly config: VisionConfig = DEFAULT_VISION_CONFIG,
  ) {
    this.tracker = new HandTracker({ ...DEFAULT_TRACKER_CONFIG, aspect });
    this.targets = zones.filter((z) => z.kind === "target");
    this.pads = zones.filter((z) => z.kind === "pad");
  }

  /** Returns null if the frame is not newer than the previous one. */
  push(frame: LandmarkFrame): VisionFrame | null {
    const hands = this.tracker.update(frame);
    if (!hands) return null;
    const contacts: HandContact[] = [];
    const touches: VisionTouch[] = [];
    const seen = new Set<number>();

    for (const hand of hands) {
      seen.add(hand.id);
      const prev = this.previous.get(hand.id);
      const onPad = this.onPad(hand);
      const zone = onPad ? undefined : this.resolveZone(hand, frame.t, prev?.zoneId);
      this.previous.set(hand.id, { onPad, zoneId: zone?.id });
      if (zone) contacts.push({ trackId: hand.id, zoneId: zone.id });
      const speeds = hand.speeds;
      // A fingertip can rest in a target zone while the palm is on the pad. When the palm lifts
      // off, that fingertip still looks still, so the first frame off a pad cannot start a touch.
      const slow =
        zone !== undefined &&
        speeds !== null &&
        prev?.onPad !== true &&
        hand.contacts.some(
          (c, k) =>
            inZone(zone, c, this.config.margin) &&
            (speeds[k] as number) < this.config.speedThreshold,
        );
      if (!slow) {
        this.streaks.delete(hand.id);
        continue;
      }
      let streak = this.streaks.get(hand.id);
      if (!streak || streak.zoneId !== zone.id) {
        streak = { zoneId: zone.id, startT: frame.t, count: 0, emitted: false };
        this.streaks.set(hand.id, streak);
      }
      streak.count++;
      if (!streak.emitted && streak.count >= this.config.confirmFrames) {
        streak.emitted = true;
        touches.push({ t: streak.startT, zoneId: zone.id, trackId: hand.id });
      }
    }
    // A frame without the hand breaks its run of consecutive frames.
    for (const id of [...this.streaks.keys()]) if (!seen.has(id)) this.streaks.delete(id);
    for (const id of [...this.previous.keys()]) if (!seen.has(id)) this.previous.delete(id);

    return { t: frame.t, hands, contacts, touches };
  }

  /** The palm position of a tracked hand at or before `t`, for callers that need history. */
  palmAt(trackId: number, t: number): Point | undefined {
    return this.tracker.palmAt(trackId, t);
  }

  private onPad(hand: TrackedHand): boolean {
    const palm = hand.contacts[PALM_CONTACT] as Point;
    return this.pads.some((pad) => inZone(pad, palm, this.config.margin));
  }

  private resolveZone(
    hand: TrackedHand,
    t: number,
    previousZoneId: string | undefined,
  ): Zone | undefined {
    const { margin } = this.config;
    const palm = hand.contacts[PALM_CONTACT] as Point;
    const inside = this.targets.map(
      (z) => hand.contacts.filter((c) => inZone(z, c, margin)).length,
    );
    const candidates = this.targets.filter((_, i) => (inside[i] as number) > 0);
    if (candidates.length <= 1) return candidates[0];

    // Contact points in two zones at once: pick the zone the hand is moving toward, measured
    // from where it is now (from where it was, every zone ahead of it would score the same).
    const before = this.tracker.palmAt(hand.id, t - this.config.directionWindowMs);
    if (before) {
      const vx = palm.x - before.x;
      const vy = palm.y - before.y;
      const v = Math.hypot(vx, vy);
      if (v > 0) {
        let best: Zone | undefined;
        let bestCos = Number.NEGATIVE_INFINITY;
        for (const z of candidates) {
          const c = zoneCentre(z);
          const dx = c.x - palm.x;
          const dy = c.y - palm.y;
          const d = Math.hypot(dx, dy);
          const cos = d > 0 ? (vx * dx + vy * dy) / (v * d) : 1;
          if (cos > bestCos) {
            bestCos = cos;
            best = z;
          }
        }
        return best;
      }
    }
    // No usable motion: stay in the zone the hand was already in, so a resting hand does not
    // flip between zones; otherwise the zone holding the most contact points, first on ties.
    const stay = candidates.find((z) => z.id === previousZoneId);
    if (stay) return stay;
    let best = candidates[0];
    let most = 0;
    this.targets.forEach((z, i) => {
      const n = inside[i] as number;
      if (n > most) {
        most = n;
        best = z;
      }
    });
    return best;
  }
}
