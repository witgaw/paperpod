import type { CueType, RepRecord } from "./deskRep";
import type { OnsetVerdict } from "./onsetDetector";
import type { Handedness, LandmarkFrame, Point, Zone } from "./types";

/**
 * Session trace: everything the core saw and decided, as numbers only (no video, no audio), so
 * a trace from a device test can be committed under `fixtures/` and replayed in unit tests.
 * Coordinates are rounded to 4 decimal places and times to 0.1 ms to keep files small; both
 * are far below landmark jitter and clock precision.
 */
export const TRACE_VERSION = 1;

export interface TraceHand {
  /** Handedness as reported by the landmarker. */
  h: Handedness;
  /** Landmarker confidence. */
  s: number;
  /** 21 landmarks as x0, y0, x1, y1, ... in screen space (mirrored for the front camera). */
  p: number[];
}

export interface TraceFrame {
  /** Frame timestamp, ms, `performance.now()` clock, before any offset correction. */
  t: number;
  hands: TraceHand[];
}

export interface TraceOnset {
  /** Onset time, ms, `performance.now()` clock. */
  t: number;
  energyRatio: number;
  flux: number;
  floor: number;
  verdict: OnsetVerdict;
}

export interface TraceRep {
  index: number;
  calledTargetId: string;
  delayMs: number;
  /** When the rep started listening for hands on pads. */
  startT: number;
  /** When the cue was requested (null if the rep ended before). */
  cueRequestedT: number | null;
  /** The cue's t0 (null if the rep ended before). */
  t0: number | null;
  record: RepRecord | null;
}

export interface TraceSettings {
  profile: "desk" | "laptop";
  mode: "random";
  /** Laptop mode: each hand to its own side, or either hand to either side. */
  targetSet?: "simple" | "cross";
  /** Seed the session's targets and delays were drawn from. */
  seed?: number;
  reps: number;
  delayMinMs: number;
  delayMaxMs: number;
  timeoutMs: number;
  cueType: CueType;
  visionOffsetMs: number;
  visualOffsetMs: number;
  /** Energy ratio threshold from the tap check; absent if no check was done. */
  minEnergyRatio?: number;
}

export interface TraceCamera {
  width: number;
  height: number;
  facing: "user" | "environment";
  /** Which `requestVideoFrameCallback` field stamped the frames. */
  clock: "captureTime" | "presentationTime";
}

export interface Trace {
  version: typeof TRACE_VERSION;
  startedAt: string;
  app: { commit: string };
  device: { userAgent: string };
  settings: TraceSettings;
  camera: TraceCamera;
  audio: { sampleRate: number } | null;
  zones: Zone[];
  frames: TraceFrame[];
  onsets: TraceOnset[];
  reps: TraceRep[];
}

export type TraceHeader = Omit<Trace, "frames" | "onsets" | "reps">;

const coord = (x: number) => Math.round(x * 1e4) / 1e4;
const time = (t: number) => Math.round(t * 10) / 10;

/** Collects a trace while a session runs. Values are rounded as they are recorded. */
export class TraceRecorder {
  private readonly frames: TraceFrame[] = [];
  private readonly onsets: TraceOnset[] = [];
  private readonly reps: TraceRep[] = [];

  constructor(private readonly header: TraceHeader) {}

  frame(frame: LandmarkFrame): void {
    this.frames.push({
      t: time(frame.t),
      hands: frame.hands.map((h) => ({
        h: h.handedness,
        s: coord(h.score),
        p: h.landmarks.flatMap((l) => [coord(l.x), coord(l.y)]),
      })),
    });
  }

  onset(onset: TraceOnset): void {
    this.onsets.push({ ...onset, t: time(onset.t) });
  }

  repStarted(index: number, calledTargetId: string, delayMs: number, startT: number): void {
    this.reps.push({
      index,
      calledTargetId,
      delayMs,
      startT: time(startT),
      cueRequestedT: null,
      t0: null,
      record: null,
    });
  }

  cueRequested(t: number): void {
    this.current().cueRequestedT = time(t);
  }

  cueShown(t0: number): void {
    this.current().t0 = time(t0);
  }

  repEnded(record: RepRecord): void {
    const t = (v: number | null) => (v === null ? null : time(v));
    this.current().record = {
      ...record,
      t0: t(record.t0),
      touchT: t(record.touchT),
      rawMs: t(record.rawMs),
      correctedMs: t(record.correctedMs),
    };
  }

  toJSON(): Trace {
    return { ...this.header, frames: this.frames, onsets: this.onsets, reps: this.reps };
  }

  private current(): TraceRep {
    const rep = this.reps[this.reps.length - 1];
    if (!rep) throw new Error("No rep has started");
    return rep;
  }
}

/** Landmark frames back in the shape the core consumes. */
export function traceFrames(trace: Trace): LandmarkFrame[] {
  return trace.frames.map((f) => ({
    t: f.t,
    hands: f.hands.map((h) => {
      const landmarks: Point[] = [];
      for (let i = 0; i < h.p.length; i += 2)
        landmarks.push({ x: h.p[i] as number, y: h.p[i + 1] as number });
      return { handedness: h.h, score: h.s, landmarks };
    }),
  }));
}

/** Parses and validates a trace file. Throws with the path of the first problem found. */
export function parseTrace(json: string): Trace {
  const raw: unknown = JSON.parse(json);
  const fail = (path: string, what: string): never => {
    throw new Error(`Invalid trace at ${path}: ${what}`);
  };
  const obj = (v: unknown, path: string) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : fail(path, "expected an object");
  const arr = (v: unknown, path: string) =>
    Array.isArray(v) ? v : fail(path, "expected an array");
  const num = (v: unknown, path: string) =>
    typeof v === "number" && Number.isFinite(v) ? v : fail(path, "expected a finite number");

  const t = obj(raw, "$");
  if (t.version !== TRACE_VERSION) fail("$.version", `unsupported version ${String(t.version)}`);
  arr(t.zones, "$.zones").forEach((z, i) => {
    const zo = obj(z, `$.zones[${i}]`);
    for (const k of ["x", "y", "w", "h"]) num(zo[k], `$.zones[${i}].${k}`);
    if (zo.kind !== "target" && zo.kind !== "pad")
      fail(`$.zones[${i}].kind`, "expected target or pad");
  });
  let last = Number.NEGATIVE_INFINITY;
  arr(t.frames, "$.frames").forEach((f, i) => {
    const fo = obj(f, `$.frames[${i}]`);
    const ft = num(fo.t, `$.frames[${i}].t`);
    if (ft <= last) fail(`$.frames[${i}].t`, "frame times must increase");
    last = ft;
    arr(fo.hands, `$.frames[${i}].hands`).forEach((h, j) => {
      const path = `$.frames[${i}].hands[${j}]`;
      const ho = obj(h, path);
      if (ho.h !== "Left" && ho.h !== "Right") fail(`${path}.h`, "expected Left or Right");
      num(ho.s, `${path}.s`);
      const p = arr(ho.p, `${path}.p`);
      if (p.length !== 42) fail(`${path}.p`, `expected 42 numbers, got ${p.length}`);
      p.forEach((v, k) => {
        num(v, `${path}.p[${k}]`);
      });
    });
  });
  arr(t.onsets, "$.onsets").forEach((o, i) => {
    num(obj(o, `$.onsets[${i}]`).t, `$.onsets[${i}].t`);
  });
  arr(t.reps, "$.reps").forEach((r, i) => {
    const ro = obj(r, `$.reps[${i}]`);
    num(ro.delayMs, `$.reps[${i}].delayMs`);
    num(ro.startT, `$.reps[${i}].startT`);
  });
  const so = obj(t.settings, "$.settings");
  if (so.minEnergyRatio !== undefined) num(so.minEnergyRatio, "$.settings.minEnergyRatio");
  obj(t.camera, "$.camera");
  return raw as Trace;
}
