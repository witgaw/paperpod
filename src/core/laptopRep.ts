import type { CueType, RepRecord } from "./deskRep";
import { PALM_CONTACT } from "./geometry";
import { DEFAULT_TRACKER_CONFIG, HandTracker, type TrackedHand } from "./handTracker";
import type { LandmarkFrame, Point } from "./types";

export type Side = "left" | "right";

/**
 * Laptop mode: the laptop stands upright, its webcam facing the player, who raises both hands
 * in view and hits the desk to the left or right when that half of the screen lights up. The
 * desk spot can be out of view: the microphone times the hit, and the side is the direction
 * the hand moved from where it started.
 */
export interface LaptopRepConfig {
  /** Frame width / height. */
  aspect: number;
  calledSide: Side;
  cueType: CueType;
  delayMs: number;
  timeoutMs: number;
  /** Both hands must be visible and still this long before the rep arms. */
  stillMs: number;
  /** A palm slower than this (frame heights per second) counts as still. */
  stillSpeed: number;
  /** Moving a palm further than this from its armed position (frame heights) before the cue is a false start. */
  startTolerance: number;
  /** A hand must have moved at least this far sideways (fraction of frame width) to name a side. */
  minTravel: number;
  /** Hand positions up to this long after an onset still count toward its side (vision lags audio). */
  afterMs: number;
  minReactionMs: number;
  visionOffsetMs: number;
  visualOffsetMs: number;
}

export const DEFAULT_LAPTOP_TIMING = {
  stillMs: 500,
  stillSpeed: 0.3,
  startTolerance: 0.08,
  minTravel: 0.1,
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
  | { type: "showCue"; side: Side }
  | { type: "result"; record: RepRecord };

type Phase = "waiting" | "armed" | "cueRequested" | "cued" | "done";

interface Armed {
  id: number;
  start: Point;
  side: Side;
  /** Last seen palm position (vision timestamps corrected by visionOffsetMs). */
  samples: { t: number; p: Point }[];
  lastSeen: number;
}

export class LaptopRep {
  private readonly tracker: HandTracker;
  private phase: Phase = "waiting";
  private now = Number.NEGATIVE_INFINITY;
  private stillSince: number | null = null;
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
          return [{ type: "showCue", side: this.config.calledSide }];
        }
        return this.maybeFinish();
      case "cueShown":
        if (this.phase !== "cueRequested") return [];
        this.phase = "cued";
        this.t0 = event.t;
        return this.maybeFinish();
    }
  }

  private onFrame(frame: LandmarkFrame): LaptopEffect[] {
    const hands = this.tracker.update(frame);
    if (!hands) return [];
    if (this.phase === "waiting") return this.tryArm(hands, frame.t);

    const palm = (h: TrackedHand) => h.contacts[PALM_CONTACT] as Point;
    for (const a of this.armed) {
      const h = hands.find((x) => x.id === a.id);
      if (h) {
        a.lastSeen = frame.t;
        a.samples.push({ t: frame.t - this.config.visionOffsetMs, p: palm(h) });
      }
    }
    if (this.phase === "cued") return [];

    // Before the cue: moving a hand away from its start is a false start. A hand that
    // vanished while another, unknown hand is in view moved too fast for the tracker.
    const { startTolerance, aspect } = this.config;
    for (const a of this.armed) {
      const h = hands.find((x) => x.id === a.id);
      const moved = (p: Point) =>
        Math.hypot((p.x - a.start.x) * aspect, p.y - a.start.y) > startTolerance;
      if (h && moved(palm(h))) return this.finish(this.record("falseStart", {}));
      if (!h) {
        const stranger = hands.some((x) => !this.armed.some((b) => b.id === x.id));
        if (stranger) return this.finish(this.record("falseStart", {}));
        if (frame.t - a.lastSeen > DEFAULT_TRACKER_CONFIG.maxGapMs) {
          if (this.phase === "cueRequested") return this.finish(this.record("falseStart", {}));
          this.phase = "waiting";
          this.armed = [];
          this.stillSince = null;
          return [{ type: "disarmed", t: frame.t }];
        }
      }
    }
    return [];
  }

  private tryArm(hands: readonly TrackedHand[], t: number): LaptopEffect[] {
    const still = hands.filter(
      (h) => h.speeds !== null && (h.speeds[PALM_CONTACT] as number) < this.config.stillSpeed,
    );
    if (hands.length !== 2 || still.length !== 2) {
      this.stillSince = null;
      return [];
    }
    this.stillSince ??= t;
    if (t - this.stillSince < this.config.stillMs) return [];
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
    this.cueAt = t + this.config.delayMs;
    return [{ type: "armed", t, cueAt: this.cueAt }];
  }

  /** The hand that moved furthest sideways from its start, using samples up to `until`. */
  private sideMove(until: number): { side: Side; hand: Side } | null {
    let best: { dx: number; hand: Side } | null = null;
    for (const a of this.armed) {
      let last: Point | undefined;
      for (const s of a.samples) if (s.t <= until) last = s.p;
      if (!last) continue;
      const dx = last.x - a.start.x;
      if (!best || Math.abs(dx) > Math.abs(best.dx)) best = { dx, hand: a.side };
    }
    if (!best || Math.abs(best.dx) < this.config.minTravel) return null;
    return { side: best.dx < 0 ? "left" : "right", hand: best.hand };
  }

  private maybeFinish(): LaptopEffect[] {
    if (this.phase !== "cued") return [];
    const { timeoutMs, afterMs, visionOffsetMs } = this.config;
    const settle = afterMs + Math.max(0, visionOffsetMs);
    const end = this.t0 + timeoutMs;
    for (const o of [...this.onsets].sort((a, b) => a - b)) {
      if (o < this.t0 || o > end) continue;
      if (this.now < o + settle) return [];
      // A hit counts once a hand has moved out to a side; a sound with both hands still
      // near their starts (a door, a cough) is ignored.
      const move = this.sideMove(o + afterMs);
      if (move) return this.finish(this.touch(o, move, "audio"));
    }
    if (this.now < end + settle) return [];
    const move = this.sideMove(end);
    return this.finish(
      move ? this.touch(null, move, "vision") : this.record("timeout", { t0: this.t0 }),
    );
  }

  private touch(
    onset: number | null,
    move: { side: Side; hand: Side },
    source: "audio" | "vision",
  ): RepRecord {
    const { cueType, visualOffsetMs, minReactionMs, calledSide } = this.config;
    if (onset === null) {
      // Moved to a side but no hit was heard: the side is known, the time is not.
      return this.record(move.side === calledSide ? "hit" : "wrong", {
        t0: this.t0,
        touchedTargetId: move.side,
        hand: move.hand,
        source,
        lowerPrecision: true,
      });
    }
    const rawMs = onset - this.t0;
    const correctedMs = rawMs - (cueType === "visual" ? visualOffsetMs : 0);
    const outcome =
      correctedMs < minReactionMs ? "tooEarly" : move.side === calledSide ? "hit" : "wrong";
    return this.record(outcome, {
      t0: this.t0,
      touchedTargetId: move.side,
      hand: move.hand,
      touchT: onset,
      rawMs,
      correctedMs,
      source,
      lowerPrecision: false,
    });
  }

  private record(outcome: RepRecord["outcome"], rest: Partial<RepRecord>): RepRecord {
    return {
      outcome,
      cueType: this.config.cueType,
      calledTargetId: this.config.calledSide,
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
