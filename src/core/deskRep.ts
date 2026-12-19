import { DEFAULT_FUSION_CONFIG, type FusionConfig, fuseTouch } from "./fusion";
import { inZone, PALM_CONTACT } from "./geometry";
import { DEFAULT_TRACKER_CONFIG, type TrackedHand } from "./handTracker";
import { windowCovered } from "./settle";
import type { LandmarkFrame, Point, Zone } from "./types";
import {
  DEFAULT_VISION_CONFIG,
  type HandContact,
  type VisionConfig,
  type VisionTouch,
  VisionTouchDetector,
} from "./visionTouch";

export type CueType = "visual" | "audio";
export type PadSide = "left" | "right";

export interface DeskRepConfig {
  /** Target and pad zones in screen space; exactly two pads. */
  zones: readonly Zone[];
  /** Frame width / height. */
  aspect: number;
  calledTargetId: string;
  cueType: CueType;
  /** Random delay between arming and the cue, drawn by the caller. */
  delayMs: number;
  timeoutMs: number;
  /** Both hands must rest on their pads this long before the rep arms. */
  stillMs: number;
  /** A palm slower than this (frame heights per second) counts as still. */
  stillSpeed: number;
  /** A palm counts as on its pad until it leaves the pad grown by this much (normalised units). */
  padHysteresis: number;
  /** Corrected reaction times below this are anticipations. */
  minReactionMs: number;
  visionOffsetMs: number;
  visualOffsetMs: number;
  vision?: VisionConfig;
  fusion?: FusionConfig;
}

export const DEFAULT_DESK_TIMING = {
  stillMs: 300,
  stillSpeed: 0.3,
  padHysteresis: 0.03,
  minReactionMs: 100,
} as const;

export type DeskEvent =
  | { type: "frame"; frame: LandmarkFrame }
  /** An accepted audio onset, ms. */
  | { type: "onset"; t: number }
  /** The current time, ms; drives the cue and finalisation. */
  | { type: "tick"; t: number }
  /** The cue's t0: the paint frame for visual cues, the measured acoustic onset for audio cues. */
  | { type: "cueShown"; t: number };

export type Outcome = "hit" | "wrong" | "timeout" | "falseStart" | "tooEarly";

export interface RepRecord {
  outcome: Outcome;
  cueType: CueType;
  calledTargetId: string;
  touchedTargetId: string | null;
  /** Which pad the touching hand started on. */
  hand: PadSide | null;
  t0: number | null;
  /** Touch time as measured: the onset, or the uncorrected vision timestamp. */
  touchT: number | null;
  rawMs: number | null;
  /** After `visionOffsetMs` (vision-timed reps) and `visualOffsetMs` (visual cues). */
  correctedMs: number | null;
  source: "audio" | "vision" | null;
  lowerPrecision: boolean;
}

export type DeskEffect =
  | { type: "armed"; t: number; cueAt: number }
  /** Hands left the pads or were lost before arming finished; still waiting. */
  | { type: "disarmed"; t: number }
  | { type: "showCue"; targetId: string }
  | { type: "result"; record: RepRecord };

type Phase = "waiting" | "armed" | "cueRequested" | "cued" | "done";

/**
 * One Desk-mode rep as a pure state machine. Feed it events in time order; it returns the
 * effects to carry out. It never reads a clock: time only arrives through events.
 */
export class DeskRep {
  private readonly detector: VisionTouchDetector;
  private readonly pads: Record<PadSide, Zone>;
  private readonly vision: VisionConfig;
  private readonly fusion: FusionConfig;
  private phase: Phase = "waiting";
  private now = Number.NEGATIVE_INFINITY;
  /** Timestamp of the latest frame seen, corrected by visionOffsetMs. */
  private lastFrameT = Number.NEGATIVE_INFINITY;
  /** Track id resting on each pad, kept with hysteresis. */
  private onPad: Partial<Record<PadSide, number>> = {};
  private lastSeen: Partial<Record<PadSide, number>> = {};
  private stillSince: number | null = null;
  private armedTracks: Record<PadSide, number> | null = null;
  private cueAt = Number.POSITIVE_INFINITY;
  private t0 = 0;
  private frames: { t: number; contacts: readonly HandContact[] }[] = [];
  private touches: VisionTouch[] = [];
  private onsets: number[] = [];

  constructor(private readonly config: DeskRepConfig) {
    const pads = config.zones.filter((z) => z.kind === "pad");
    if (pads.length !== 2) throw new Error(`Desk mode needs exactly 2 pads, got ${pads.length}`);
    const [a, b] = pads as [Zone, Zone];
    // Screen space is mirrored like a selfie, so smaller x is the player's left.
    this.pads = a.x + a.w / 2 <= b.x + b.w / 2 ? { left: a, right: b } : { left: b, right: a };
    if (!config.zones.some((z) => z.kind === "target" && z.id === config.calledTargetId)) {
      throw new Error(`Called target ${config.calledTargetId} is not a target zone`);
    }
    this.vision = config.vision ?? DEFAULT_VISION_CONFIG;
    this.fusion = config.fusion ?? DEFAULT_FUSION_CONFIG;
    this.detector = new VisionTouchDetector(config.zones, config.aspect, this.vision);
  }

  get done(): boolean {
    return this.phase === "done";
  }

  step(event: DeskEvent): DeskEffect[] {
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
          return [{ type: "showCue", targetId: this.config.calledTargetId }];
        }
        return this.maybeFinish();
      case "cueShown":
        if (this.phase !== "cueRequested") return [];
        this.phase = "cued";
        this.t0 = event.t;
        return this.maybeFinish();
    }
  }

  private onFrame(frame: LandmarkFrame): DeskEffect[] {
    const vf = this.detector.push(frame);
    if (!vf) return [];
    this.lastFrameT = frame.t - this.config.visionOffsetMs;
    this.updatePads(vf.hands, frame.t);

    if (this.phase === "cued") {
      const shift = (x: number) => x - this.config.visionOffsetMs;
      this.frames.push({ t: shift(vf.t), contacts: vf.contacts });
      for (const v of vf.touches) this.touches.push({ ...v, t: shift(v.t) });
      return [];
    }
    if (this.phase === "waiting") return this.tryArm(vf.hands, frame.t);

    // Armed or cue requested: a pad hand leaving its pad is a false start; a pad hand lost
    // from view for longer than the tracker bridges is not, and the rep re-arms. A fast move
    // can outrun the tracker's jump limit, so a pad hand vanishing while an unknown hand
    // appears off the pads also counts as leaving.
    const tracks = this.armedTracks as Record<PadSide, number>;
    const stranger = vf.hands.some(
      (h) =>
        h.id !== tracks.left &&
        h.id !== tracks.right &&
        !inZone(this.pads.left, h.contacts[PALM_CONTACT] as Point, this.config.padHysteresis) &&
        !inZone(this.pads.right, h.contacts[PALM_CONTACT] as Point, this.config.padHysteresis),
    );
    for (const side of ["left", "right"] as const) {
      const seen = vf.hands.some((h) => h.id === tracks[side]);
      if (seen && this.onPad[side] !== tracks[side]) return this.finish(this.falseStart());
      if (!seen && stranger) return this.finish(this.falseStart());
      const last = this.lastSeen[side] ?? Number.NEGATIVE_INFINITY;
      if (!seen && frame.t - last > DEFAULT_TRACKER_CONFIG.maxGapMs) {
        if (this.phase === "cueRequested") return this.finish(this.falseStart());
        this.phase = "waiting";
        this.armedTracks = null;
        this.stillSince = null;
        return [{ type: "disarmed", t: frame.t }];
      }
    }
    return [];
  }

  private updatePads(hands: readonly TrackedHand[], t: number): void {
    for (const side of ["left", "right"] as const) {
      const pad = this.pads[side];
      const holder = hands.find((h) => h.id === this.onPad[side]);
      if (
        holder &&
        inZone(pad, holder.contacts[PALM_CONTACT] as Point, this.config.padHysteresis)
      ) {
        this.lastSeen[side] = t;
        continue;
      }
      if (holder) {
        delete this.onPad[side];
        continue;
      }
      const entering = hands.find(
        (h) =>
          inZone(pad, h.contacts[PALM_CONTACT] as Point) &&
          !Object.values(this.onPad).includes(h.id),
      );
      if (entering && this.phase === "waiting") {
        this.onPad[side] = entering.id;
        this.lastSeen[side] = t;
      }
    }
  }

  private tryArm(hands: readonly TrackedHand[], t: number): DeskEffect[] {
    const { left, right } = this.onPad;
    const still = (id: number | undefined) => {
      const h = hands.find((x) => x.id === id);
      return h?.speeds != null && (h.speeds[PALM_CONTACT] as number) < this.config.stillSpeed;
    };
    if (left === undefined || right === undefined || !still(left) || !still(right)) {
      this.stillSince = null;
      return [];
    }
    this.stillSince ??= t;
    if (t - this.stillSince < this.config.stillMs) return [];
    this.phase = "armed";
    this.armedTracks = { left, right };
    this.cueAt = t + this.config.delayMs;
    return [{ type: "armed", t, cueAt: this.cueAt }];
  }

  private maybeFinish(): DeskEffect[] {
    if (this.phase !== "cued") return [];
    const { windowAfterMs } = this.fusion;
    const covered = (end: number) => windowCovered(end, this.lastFrameT, this.now);
    const fused = fuseTouch(
      {
        t0: this.t0,
        timeoutMs: this.config.timeoutMs,
        frames: this.frames,
        touches: this.touches,
        onsets: this.onsets,
      },
      this.fusion,
    );
    if (fused && covered(fused.t + windowAfterMs)) return this.finish(this.touchRecord(fused));
    if (covered(this.t0 + this.config.timeoutMs + windowAfterMs)) {
      return this.finish(this.record("timeout", { t0: this.t0 }));
    }
    return [];
  }

  private touchRecord(fused: NonNullable<ReturnType<typeof fuseTouch>>): RepRecord {
    const { visionOffsetMs, visualOffsetMs, cueType, minReactionMs, calledTargetId } = this.config;
    const vision = fused.source === "vision";
    const touchT = vision ? fused.t + visionOffsetMs : fused.t;
    const rawMs = touchT - this.t0;
    const correctedMs =
      rawMs - (vision ? visionOffsetMs : 0) - (cueType === "visual" ? visualOffsetMs : 0);
    const tracks = this.armedTracks;
    const hand = tracks
      ? tracks.left === fused.trackId
        ? "left"
        : tracks.right === fused.trackId
          ? "right"
          : null
      : null;
    const outcome: Outcome =
      correctedMs < minReactionMs ? "tooEarly" : fused.zoneId === calledTargetId ? "hit" : "wrong";
    return this.record(outcome, {
      t0: this.t0,
      touchedTargetId: fused.zoneId,
      hand,
      touchT,
      rawMs,
      correctedMs,
      source: fused.source,
      lowerPrecision: vision,
    });
  }

  private falseStart(): RepRecord {
    return this.record("falseStart", {});
  }

  private record(outcome: Outcome, rest: Partial<RepRecord>): RepRecord {
    return {
      outcome,
      cueType: this.config.cueType,
      calledTargetId: this.config.calledTargetId,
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

  private finish(record: RepRecord): DeskEffect[] {
    this.phase = "done";
    return [{ type: "result", record }];
  }
}
