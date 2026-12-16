import type { DeskEvent, RepRecord } from "./deskRep";
import { countsAsHit } from "./sensitivity";
import {
  MAX_ATTEMPTS_PER_REP,
  type PlannedRep,
  planSession,
  seededRandom,
  sessionComplete,
} from "./session";
import { type TraceHeader, type TraceOnset, TraceRecorder } from "./trace";
import type { LandmarkFrame } from "./types";

/** Events every rep takes: frames, accepted onsets, clock ticks and the cue's t0. */
export type RepEvent = DeskEvent;

/** What a rep reports, in the shape the runner needs whatever the profile. */
export type RepEffect =
  | { type: "armed" }
  | { type: "disarmed" }
  | { type: "showCue"; targetId: string }
  | { type: "result"; record: RepRecord };

export interface RepLike {
  step(event: RepEvent): RepEffect[];
}

export interface RunnerConfig {
  /** Judged reps to run; discarded reps (false starts, anticipations) do not count. */
  reps: number;
  targetIds: readonly string[];
  delayMinMs: number;
  delayMaxMs: number;
  /** Pause between a rep's result and the next rep, so the feedback can be read. */
  pauseMs: number;
  seed: number;
  /** Onsets quieter than this energy ratio are ignored (from the tap check; see `sensitivity.ts`). */
  minEnergyRatio?: number;
}

export type SessionEffect =
  | { type: "waitingForHands" }
  | { type: "armed" }
  | { type: "showCue"; targetId: string }
  | { type: "result"; record: RepRecord }
  | { type: "done"; records: RepRecord[] };

/**
 * Runs a session: one rep after another, with a pause after each result, until enough reps
 * are judged. Targets and delays are drawn up front from the seed. Records everything into a
 * trace. Pure: time only arrives through events, like the reps it runs. Profiles supply
 * `createRep`.
 */
export class SessionRunner {
  private readonly plan: PlannedRep[];
  private readonly recorder: TraceRecorder;
  private readonly records: RepRecord[] = [];
  private rep: RepLike | null = null;
  private next = 0;
  private resumeAt: number | null = null;
  private now = Number.NEGATIVE_INFINITY;
  private finished = false;

  constructor(
    private readonly config: RunnerConfig,
    header: TraceHeader,
    private readonly createRep: (planned: PlannedRep) => RepLike,
  ) {
    this.plan = planSession(
      {
        reps: config.reps * MAX_ATTEMPTS_PER_REP,
        targetIds: config.targetIds,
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
    if (!countsAsHit(onset, this.config.minEnergyRatio)) return [];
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
    this.rep = this.createRep(planned);
    this.recorder.repStarted(planned.index, planned.calledTargetId, planned.delayMs, t);
    return [{ type: "waitingForHands" }];
  }

  private handle(fx: RepEffect[]): SessionEffect[] {
    const out: SessionEffect[] = [];
    for (const e of fx) {
      if (e.type === "armed") out.push({ type: "armed" });
      else if (e.type === "disarmed") out.push({ type: "waitingForHands" });
      else if (e.type === "showCue") out.push({ type: "showCue", targetId: e.targetId });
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
