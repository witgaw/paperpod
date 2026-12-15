import { contactPoints, distance, PALM_CONTACT } from "./geometry";
import type { Handedness, LandmarkFrame, Point } from "./types";

export interface TrackedHand {
  /** Stable while the hand stays in view; a new id when a hand appears. */
  id: number;
  t: number;
  handedness: Handedness;
  /** Five fingertips, then the palm centre. */
  contacts: Point[];
  /** Speed of each contact point in frame heights per second; null on a track's first frame. */
  speeds: number[] | null;
}

export interface TrackerConfig {
  /** Frame width / height. */
  aspect: number;
  /** A hand whose palm moved further than this (frame heights) since its last frame is a new hand. */
  maxJump: number;
  /** A track not seen for longer than this is dropped. */
  maxGapMs: number;
  /** How much palm history to keep for direction estimates. */
  historyMs: number;
}

export const DEFAULT_TRACKER_CONFIG: Omit<TrackerConfig, "aspect"> = {
  maxJump: 0.3,
  maxGapMs: 250,
  historyMs: 500,
};

interface Track {
  last: TrackedHand;
  palms: { t: number; p: Point }[];
}

/**
 * Gives hands stable ids across frames by matching each hand to the nearest previous palm.
 * MediaPipe returns hands in no particular order and its handedness label is unreliable, so
 * identity comes from position continuity instead.
 */
export class HandTracker {
  private tracks: Track[] = [];
  private nextId = 1;
  private lastT = Number.NEGATIVE_INFINITY;

  constructor(private readonly config: TrackerConfig) {}

  /** Returns the tracked hands in input order, or null if the frame is not newer than the last one. */
  update(frame: LandmarkFrame): TrackedHand[] | null {
    if (!(frame.t > this.lastT)) return null;
    this.lastT = frame.t;
    const { aspect, maxJump, maxGapMs, historyMs } = this.config;
    this.tracks = this.tracks.filter((tr) => frame.t - tr.last.t <= maxGapMs);

    const observed = frame.hands.map((h) => ({ hand: h, contacts: contactPoints(h.landmarks) }));
    const pairs: { obs: number; track: number; d: number }[] = [];
    observed.forEach((o, obs) => {
      this.tracks.forEach((tr, track) => {
        const d = distance(
          o.contacts[PALM_CONTACT] as Point,
          tr.last.contacts[PALM_CONTACT] as Point,
          aspect,
        );
        if (d <= maxJump) pairs.push({ obs, track, d });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const trackFor = new Map<number, number>();
    const usedTracks = new Set<number>();
    for (const { obs, track } of pairs) {
      if (trackFor.has(obs) || usedTracks.has(track)) continue;
      trackFor.set(obs, track);
      usedTracks.add(track);
    }

    return observed.map((o, obs) => {
      const trackIndex = trackFor.get(obs);
      const track = trackIndex === undefined ? undefined : this.tracks[trackIndex];
      let hand: TrackedHand;
      if (track) {
        const dt = (frame.t - track.last.t) / 1000;
        hand = {
          id: track.last.id,
          t: frame.t,
          handedness: o.hand.handedness,
          contacts: o.contacts,
          speeds: o.contacts.map(
            (c, k) => distance(c, track.last.contacts[k] as Point, aspect) / dt,
          ),
        };
        track.last = hand;
      } else {
        hand = {
          id: this.nextId++,
          t: frame.t,
          handedness: o.hand.handedness,
          contacts: o.contacts,
          speeds: null,
        };
        this.tracks.push({ last: hand, palms: [] });
      }
      const tr = this.tracks.find((x) => x.last === hand) as Track;
      tr.palms.push({ t: frame.t, p: hand.contacts[PALM_CONTACT] as Point });
      while (tr.palms.length > 1 && frame.t - (tr.palms[0] as { t: number }).t > historyMs) {
        tr.palms.shift();
      }
      return hand;
    });
  }

  /** The latest recorded palm position of track `id` at or before time `t`. */
  palmAt(id: number, t: number): Point | undefined {
    const track = this.tracks.find((tr) => tr.last.id === id);
    if (!track) return undefined;
    let found: Point | undefined;
    for (const s of track.palms) {
      if (s.t > t) break;
      found = s.p;
    }
    return found;
  }
}
