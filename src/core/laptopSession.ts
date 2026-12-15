import type { RepRecord } from "./deskRep";
import {
  DEFAULT_LAPTOP_TIMING,
  LAPTOP_TARGETS,
  type LaptopEffect,
  LaptopRep,
  parseLaptopTargetId,
  type Side,
} from "./laptopRep";
import {
  MAX_ATTEMPTS_PER_REP,
  type PlannedRep,
  planSession,
  seededRandom,
  sessionComplete,
} from "./session";
import type { TraceOnset } from "./trace";
import { type TraceHeader, TraceRecorder } from "./trace";
import type { LandmarkFrame } from "./types";

export interface LaptopSessionConfig {
  reps: number;
  targetSet: "simple" | "cross";
  delayMinMs: number;
  delayMaxMs: number;
  timeoutMs: number;
  visionOffsetMs: number;
  visualOffsetMs: number;
  /** Pause between a rep's result and the next rep, so the feedback can be read. */
  pauseMs: number;
  seed: number;
  /** Frame width / height. */
  aspect: number;
}

export type SessionEffect =
  | { type: "waitingForHands" }
  | { type: "armed" }
  | { type: "showCue"; hand: Side; side: Side }
  | { type: "result"; record: RepRecord }
  | { type: "done"; records: RepRecord[] };

/**
 * Runs a Laptop session: one `LaptopRep` after another, with a pause after each result,
 * until enough reps are judged. Records everything into a trace. Pure: time only arrives
 * through events, like the reps it runs.
 */
export class LaptopSession {
  private readonly plan: PlannedRep[];
  private readonly recorder: TraceRecorder;
  private readonly records: RepRecord[] = [];
  private rep: LaptopRep | null = null;
  private next = 0;
  private resumeAt: number | null = null;
  private now = Number.NEGATIVE_INFINITY;
  private finished = false;

  constructor(
    private readonly config: LaptopSessionConfig,
    header: TraceHeader,
  ) {
    this.plan = planSession(
      {
        reps: config.reps * MAX_ATTEMPTS_PER_REP,
        targetIds: LAPTOP_TARGETS[config.targetSet],
        delayMinMs: config.delayMinMs,
        delayMaxMs: config.delayMaxMs,
      },
      seededRandom(config.seed),
    );
    this.recorder = new TraceRecorder(header);
  }

  get done(): boolean {
    return this.finished;
  }

  get results(): readonly RepRecord[] {
    return this.records;
  }

  trace() {
    return this.recorder.toJSON();
  }

  /** Starts the first rep. */
  start(t: number): SessionEffect[] {
    this.now = t;
    return this.startRep(t);
  }

  frame(frame: LandmarkFrame): SessionEffect[] {
    if (this.finished) return [];
    this.now = Math.max(this.now, frame.t);
    this.recorder.frame(frame);
    return this.handle(this.rep?.step({ type: "frame", frame }) ?? []);
  }

  onset(onset: TraceOnset): SessionEffect[] {
    if (this.finished) return [];
    this.recorder.onset(onset);
    if (onset.verdict !== "accepted") return [];
    return this.handle(this.rep?.step({ type: "onset", t: onset.t }) ?? []);
  }

  tick(t: number): SessionEffect[] {
    if (this.finished) return [];
    this.now = Math.max(this.now, t);
    if (this.resumeAt !== null && t >= this.resumeAt) {
      this.resumeAt = null;
      return this.startRep(t);
    }
    const fx = this.rep?.step({ type: "tick", t }) ?? [];
    if (fx.some((e) => e.type === "showCue")) this.recorder.cueRequested(t);
    return this.handle(fx);
  }

  cueShown(t: number): SessionEffect[] {
    if (this.finished || !this.rep) return [];
    this.recorder.cueShown(t);
    return this.handle(this.rep.step({ type: "cueShown", t }));
  }

  /** Ends the session now, keeping the reps finished so far. */
  stop(): SessionEffect[] {
    if (this.finished) return [];
    this.finished = true;
    this.rep = null;
    return [{ type: "done", records: [...this.records] }];
  }

  private startRep(t: number): SessionEffect[] {
    const planned = this.plan[this.next++];
    if (!planned || sessionComplete(this.records, this.config.reps)) return this.stop();
    const { hand, side } = parseLaptopTargetId(planned.calledTargetId);
    this.rep = new LaptopRep({
      aspect: this.config.aspect,
      calledHand: hand,
      calledSide: side,
      cueType: "visual",
      delayMs: planned.delayMs,
      timeoutMs: this.config.timeoutMs,
      visionOffsetMs: this.config.visionOffsetMs,
      visualOffsetMs: this.config.visualOffsetMs,
      ...DEFAULT_LAPTOP_TIMING,
    });
    this.recorder.repStarted(planned.index, planned.calledTargetId, planned.delayMs, t);
    return [{ type: "waitingForHands" }];
  }

  private handle(fx: LaptopEffect[]): SessionEffect[] {
    const out: SessionEffect[] = [];
    for (const e of fx) {
      if (e.type === "armed") out.push({ type: "armed" });
      else if (e.type === "disarmed") out.push({ type: "waitingForHands" });
      else if (e.type === "showCue") out.push({ type: "showCue", hand: e.hand, side: e.side });
      else if (e.type === "result") {
        this.records.push(e.record);
        this.recorder.repEnded(e.record);
        this.rep = null;
        out.push({ type: "result", record: e.record });
        if (sessionComplete(this.records, this.config.reps)) out.push(...this.stop());
        else this.resumeAt = this.now + this.config.pauseMs;
      }
    }
    return out;
  }
}
