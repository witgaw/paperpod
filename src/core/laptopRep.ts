import type { CueType, RepRecord } from "./deskRep";
import { PALM_CONTACT } from "./geometry";
import { DEFAULT_TRACKER_CONFIG, HandTracker, type TrackedHand } from "./handTracker";
import { windowCovered } from "./settle";
import type { LandmarkFrame, Point } from "./types";

export type Side = "left" | "right";

/** Target ids for Laptop mode: which hand, to which side, e.g. "right>left" (crossing over). */
export function laptopTargetId(hand: Side, side: Side): string {
  return `${hand}>${side}`;
}

export function parseLaptopTargetId(id: string): { hand: Side; side: Side } {
  const parts = id.split(">");
  const ok = (v: string | undefined): v is Side => v === "left" || v === "right";
  const [hand, side] = parts;
  if (parts.length !== 2 || !ok(hand) || !ok(side))
    throw new Error(`Not a Laptop target id: ${id}`);
  return { hand, side };
}

/** Each hand to its own side, or (cross) either hand to either side. */
export const LAPTOP_TARGETS = {
  simple: [laptopTargetId("left", "left"), laptopTargetId("right", "right")],
  cross: (["left", "right"] as const).flatMap((h) =>
    (["left", "right"] as const).map((s) => laptopTargetId(h, s)),
  ),
};

/**
 * Laptop mode: the laptop stands upright, its webcam facing the player, who raises both hands
 * in view. The cue names a hand and a side; the player hits the desk on that side with that
 * hand. The desk spot can be out of view: the microphone times the hit, and the side is the
 * direction the hand moved from where it started. Hands are named by where they started (the
 * one further left is the left hand), not by MediaPipe's handedness label.
 */
export interface LaptopRepConfig {
  /** Frame width / height. */
  aspect: number;
  calledHand: Side;
  calledSide: Side;
  cueType: CueType;
  delayMs: number;
  timeoutMs: number;
  /**
   * The rep arms as soon as both hands are in view; the random delay is the settling time.
   * False starts are not judged for this long after arming, while hands come back into place.
   */
  settleMs: number;
  /**
   * Before the cue, a palm moving further sideways than this (fraction of frame width) within
   * `earlyWindowMs` is a false start. Slower drift, and any vertical movement, is settling.
   */
  earlyTravel: number;
  earlyWindowMs: number;
  /** A hand must have moved at least this far sideways (fraction of frame width) to name a side. */
  minTravel: number;
  /**
   * The same for a hand that has left the view. Hitting the desk takes the hand down and out of
   * the picture, often before it has travelled far sideways; its last sideways movement still
   * shows the direction.
   */
  minTravelLost: number;
  /**
   * With no hand far enough sideways, a hand that dropped at least this far (fraction of frame
   * height) hits its own side: the player brought it straight down onto the desk beside the
   * laptop. Unless it also drifted toward the other side by `minTravel` / 2 or more.
   */
  minDrop: number;
  /** The same for a hand that has left the view, as `minTravelLost` is to `minTravel`. */
  minDropLost: number;
  /** Hand positions up to this long after an onset still count toward its side (vision lags audio). */
  afterMs: number;
  minReactionMs: number;
  visionOffsetMs: number;
  visualOffsetMs: number;
}

export const DEFAULT_LAPTOP_TIMING = {
  settleMs: 400,
  earlyTravel: 0.06,
  earlyWindowMs: 200,
  minTravel: 0.1,
  minTravelLost: 0.03,
  minDrop: 0.2,
  minDropLost: 0.06,
  afterMs: 150,
  minReactionMs: 100,
} as const;

export type LaptopEvent =
  | { type: "frame"; frame: LandmarkFrame }
  | { type: "onset"; t: number }
  | { type: "tick"; t: number }
  | { type: "cueShown"; t: number };

export type LaptopEffect =
  | { type: "armed"; t: number; cueAt: number }
  | { type: "disarmed"; t: number }
  | { type: "showCue"; hand: Side; side: Side }
  | { type: "result"; record: RepRecord };

/** A hand unseen this long (about three frames at 30 fps) has left the view. */
const LOST_MS = 100;

type Phase = "waiting" | "armed" | "cueRequested" | "cued" | "done";

interface Armed {
  id: number;
  /** Where the hand was when the cue appeared; until then, where it was when the rep armed. */
  start: Point;
  /** Which hand this is, by start position. */
  side: Side;
  /** Palm positions seen since arming, vision timestamps corrected by visionOffsetMs. */
  samples: { t: number; p: Point }[];
  lastSeen: number;
}

export class LaptopRep {
  private readonly tracker: HandTracker;
  private phase: Phase = "waiting";
  private now = Number.NEGATIVE_INFINITY;
  /** Timestamp of the latest frame seen, corrected by visionOffsetMs. */
  private lastFrameT = Number.NEGATIVE_INFINITY;
  private armedAt = 0;
  private armed: Armed[] = [];
  private cueAt = Number.POSITIVE_INFINITY;
  private t0 = 0;
  private onsets: number[] = [];

  constructor(private readonly config: LaptopRepConfig) {
    this.tracker = new HandTracker({ ...DEFAULT_TRACKER_CONFIG, aspect: config.aspect });
  }

  get done(): boolean {
    return this.phase === "done";
  }

  step(event: LaptopEvent): LaptopEffect[] {
    if (this.phase === "done") return [];
    const t = event.type === "frame" ? event.frame.t : event.t;
    if (t > this.now) this.now = t;
    switch (event.type) {
      case "frame":
        return [...this.onFrame(event.frame), ...this.maybeFinish()];
      case "onset":
        if (this.phase === "cued") this.onsets.push(event.t);
        return this.maybeFinish();
      case "tick":
        if (this.phase === "armed" && event.t >= this.cueAt) {
          this.phase = "cueRequested";
          const { calledHand: hand, calledSide: side } = this.config;
          return [{ type: "showCue", hand, side }];
        }
        return this.maybeFinish();
      case "cueShown":
        if (this.phase !== "cueRequested") return [];
        this.phase = "cued";
        this.t0 = event.t;
        // Sides are measured from where each hand was when the cue appeared.
        for (const a of this.armed) {
          let at = a.start;
          for (const x of a.samples) if (x.t <= this.t0) at = x.p;
          a.start = at;
        }
        return this.maybeFinish();
    }
  }

  private onFrame(frame: LandmarkFrame): LaptopEffect[] {
    const hands = this.tracker.update(frame);
    if (!hands) return [];
    this.lastFrameT = frame.t - this.config.visionOffsetMs;
    if (this.phase === "waiting") return this.tryArm(hands, frame.t);

    const palm = (h: TrackedHand) => h.contacts[PALM_CONTACT] as Point;
    if (this.phase === "cued") {
      // A fast sweep across the body, or a dropout longer than the tracker bridges, starts new
      // tracks. After the cue only the two started hands are in play, so unknown hands take
      // over the identities of missing ones, nearest to where each was last seen first.
      const missing = this.armed.filter((a) => !hands.some((h) => h.id === a.id));
      const unknown = hands.filter((h) => !this.armed.some((a) => a.id === h.id));
      const pairs = missing.flatMap((a) =>
        unknown.map((h) => {
          const last = (a.samples[a.samples.length - 1] as { p: Point }).p;
          const p = palm(h);
          return { a, h, d: Math.hypot((p.x - last.x) * this.config.aspect, p.y - last.y) };
        }),
      );
      pairs.sort((x, y) => x.d - y.d);
      const taken = new Set<number>();
      const rebound = new Set<Armed>();
      for (const { a, h } of pairs) {
        if (rebound.has(a) || taken.has(h.id)) continue;
        a.id = h.id;
        rebound.add(a);
        taken.add(h.id);
      }
    }
    for (const a of this.armed) {
      const h = hands.find((x) => x.id === a.id);
      if (h) {
        a.lastSeen = frame.t;
        a.samples.push({ t: frame.t - this.config.visionOffsetMs, p: palm(h) });
      }
    }
    if (this.phase === "cued") return [];

    // Before the cue, tracks may change as hands settle; with both hands in view, they are
    // named again by position. A fast sideways move after settling is a false start.
    if (hands.length === 2 && this.armed.some((a) => !hands.some((h) => h.id === a.id))) {
      const sorted = [...hands].sort((x, y) => palm(x).x - palm(y).x);
      for (const a of this.armed) {
        const h = sorted[a.side === "left" ? 0 : 1] as TrackedHand;
        a.id = h.id;
        a.lastSeen = frame.t;
        a.samples.push({ t: frame.t - this.config.visionOffsetMs, p: palm(h) });
      }
    }
    const now = frame.t - this.config.visionOffsetMs;
    const { earlyTravel, earlyWindowMs, settleMs } = this.config;
    for (const a of this.armed) {
      if (frame.t - a.lastSeen > DEFAULT_TRACKER_CONFIG.maxGapMs) {
        if (this.phase === "cueRequested") return this.finish(this.record("falseStart", {}));
        this.phase = "waiting";
        this.armed = [];
        return [{ type: "disarmed", t: frame.t }];
      }
      if (frame.t - this.armedAt < settleMs || a.lastSeen !== frame.t) continue;
      const latest = a.samples[a.samples.length - 1] as { t: number; p: Point };
      let earlier: Point | undefined;
      // Only positions after settling count: a hand swinging into place is not a false start.
      const settled = this.armedAt - this.config.visionOffsetMs + settleMs;
      for (const x of a.samples) if (x.t >= settled && x.t <= now - earlyWindowMs) earlier = x.p;
      if (earlier && Math.abs(latest.p.x - earlier.x) > earlyTravel) {
        return this.finish(this.record("falseStart", {}));
      }
    }
    return [];
  }

  private tryArm(hands: readonly TrackedHand[], t: number): LaptopEffect[] {
    if (hands.length !== 2) return [];
    const palms = hands.map((h) => ({ id: h.id, p: h.contacts[PALM_CONTACT] as Point }));
    palms.sort((a, b) => a.p.x - b.p.x);
    this.armed = palms.map((x, i) => ({
      id: x.id,
      start: x.p,
      side: i === 0 ? "left" : "right",
      samples: [{ t: t - this.config.visionOffsetMs, p: x.p }],
      lastSeen: t,
    }));
    this.phase = "armed";
    this.armedAt = t;
    this.cueAt = t + this.config.delayMs;
    return [{ type: "armed", t, cueAt: this.cueAt }];
  }

  /**
   * The hand that moved furthest sideways from its start, using samples up to `until`. A hand
   * not seen for the last `LOST_MS` before `until` has left the view and needs less travel.
   * If no hand moved far enough sideways, the hand that dropped furthest names its own side.
   */
  private sideMove(until: number): { side: Side; hand: Side } | null {
    const { minTravel, minTravelLost, minDrop, minDropLost } = this.config;
    let sideways: { reach: number; side: Side; hand: Side } | null = null;
    let down: { reach: number; side: Side; hand: Side } | null = null;
    for (const a of this.armed) {
      let last: { t: number; p: Point } | undefined;
      for (const s of a.samples) if (s.t <= until) last = s;
      if (!last) continue;
      const dx = last.p.x - a.start.x;
      const dy = last.p.y - a.start.y;
      const lost = last.t < until - LOST_MS;
      // How far past its own threshold the hand went; 1 is just enough.
      const reach = Math.abs(dx) / (lost ? minTravelLost : minTravel);
      if (!sideways || reach > sideways.reach)
        sideways = { reach, side: dx < 0 ? "left" : "right", hand: a.side };
      const towardOther = a.side === "left" ? dx : -dx;
      const dropReach = towardOther < minTravel / 2 ? dy / (lost ? minDropLost : minDrop) : 0;
      if (!down || dropReach > down.reach) down = { reach: dropReach, side: a.side, hand: a.side };
    }
    for (const m of [sideways, down]) if (m && m.reach >= 1) return { side: m.side, hand: m.hand };
    return null;
  }

  private maybeFinish(): LaptopEffect[] {
    if (this.phase !== "cued") return [];
    const { timeoutMs, afterMs } = this.config;
    const covered = (until: number) => windowCovered(until, this.lastFrameT, this.now);
    const end = this.t0 + timeoutMs;
    for (const o of [...this.onsets].sort((a, b) => a - b)) {
      if (o < this.t0 || o > end) continue;
      if (!covered(o + afterMs)) return [];
      // A hit counts once a hand has moved out to a side; a sound with both hands still
      // near their starts (a door, a cough) is ignored.
      const move = this.sideMove(o + afterMs);
      if (move) return this.finish(this.touch(o, move));
    }
    if (!covered(end + afterMs)) return [];
    const move = this.sideMove(end);
    return this.finish(move ? this.touch(null, move) : this.record("timeout", { t0: this.t0 }));
  }

  private touch(onset: number | null, move: { side: Side; hand: Side }): RepRecord {
    const { cueType, visualOffsetMs, minReactionMs, calledHand, calledSide } = this.config;
    const touchedTargetId = laptopTargetId(move.hand, move.side);
    const correct = touchedTargetId === laptopTargetId(calledHand, calledSide);
    if (onset === null) {
      // Moved to a side but no hit was heard: the side is known, the time is not.
      return this.record(correct ? "hit" : "wrong", {
        t0: this.t0,
        touchedTargetId,
        hand: move.hand,
        source: "vision",
        lowerPrecision: true,
      });
    }
    const rawMs = onset - this.t0;
    const correctedMs = rawMs - (cueType === "visual" ? visualOffsetMs : 0);
    const outcome = correctedMs < minReactionMs ? "tooEarly" : correct ? "hit" : "wrong";
    return this.record(outcome, {
      t0: this.t0,
      touchedTargetId,
      hand: move.hand,
      touchT: onset,
      rawMs,
      correctedMs,
      source: "audio",
      lowerPrecision: false,
    });
  }

  private record(outcome: RepRecord["outcome"], rest: Partial<RepRecord>): RepRecord {
    return {
      outcome,
      cueType: this.config.cueType,
      calledTargetId: laptopTargetId(this.config.calledHand, this.config.calledSide),
      touchedTargetId: null,
      hand: null,
      t0: null,
      touchT: null,
      rawMs: null,
      correctedMs: null,
      source: null,
      lowerPrecision: false,
      ...rest,
    };
  }

  private finish(record: RepRecord): LaptopEffect[] {
    this.phase = "done";
    return [{ type: "result", record }];
  }
}
