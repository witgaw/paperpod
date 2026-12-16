import { describe, expect, it } from "vitest";
import { parseLaptopTargetId, type Side } from "./laptopRep";
import { LaptopSession, type LaptopSessionConfig } from "./laptopSession";
import type { SessionEffect } from "./sessionRunner";
import { frame, hand } from "./testHands";
import type { TraceHeader } from "./trace";
import type { Point } from "./types";

const L = { x: 0.35, y: 0.6 };
const R = { x: 0.65, y: 0.6 };

const config = (over: Partial<LaptopSessionConfig> = {}): LaptopSessionConfig => ({
  reps: 2,
  targetSet: "cross",
  delayMinMs: 1000,
  delayMaxMs: 1500,
  timeoutMs: 2000,
  visionOffsetMs: 0,
  visualOffsetMs: 0,
  pauseMs: 800,
  seed: 42,
  aspect: 16 / 9,
  ...over,
});

const header: TraceHeader = {
  version: 1,
  startedAt: "2026-12-15T10:00:00.000Z",
  app: { commit: "test" },
  device: { userAgent: "test" },
  settings: {
    profile: "laptop",
    mode: "random",
    targetSet: "cross",
    seed: 42,
    reps: 2,
    delayMinMs: 1000,
    delayMaxMs: 1500,
    timeoutMs: 2000,
    cueType: "visual",
    visionOffsetMs: 0,
    visualOffsetMs: 0,
  },
  camera: { width: 1280, height: 720, facing: "user", clock: "captureTime" },
  audio: { sampleRate: 48000 },
  zones: [],
};

/**
 * Simulates a player at 30 fps: hands still until a cue, then the called hand sweeps to the
 * called side (or, if `misbehave` says so for this cue, jumps the gun) and hits the desk.
 */
function play(session: LaptopSession, opts: { untilMs: number; falseStartFirst?: boolean }) {
  const fx: SessionEffect[] = [...session.start(0)];
  let cue: { hand: Side; side: Side; t0: number } | null = null;
  let falseStartPending = opts.falseStartFirst ?? false;
  let armedAt: number | null = null;
  for (let t = 33; t < opts.untilMs && !session.done; t += 33) {
    let l: Point = L;
    let r: Point = R;
    if (cue) {
      const k = Math.min(1, (t - cue.t0 - 200) / 150);
      if (k > 0) {
        const to = { x: cue.side === "left" ? 0.08 : 0.92, y: 0.7 };
        const from = cue.hand === "left" ? L : R;
        const p = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
        if (cue.hand === "left") l = p;
        else r = p;
      }
    } else if (falseStartPending && armedAt !== null && t > armedAt + 300) {
      l = { x: L.x - 0.2, y: L.y };
    }
    const step: SessionEffect[] = [...session.frame(frame(t, hand(l), hand(r)))];
    if (cue && t - cue.t0 >= 380 && t - cue.t0 < 413) {
      step.push(
        ...session.onset({
          t: cue.t0 + 380,
          energyRatio: 200,
          flux: 3,
          floor: 1e-6,
          verdict: "accepted",
        }),
      );
    }
    for (const e of session.tick(t)) {
      step.push(e);
      if (e.type === "showCue") {
        cue = { ...parseLaptopTargetId(e.targetId), t0: t };
        step.push(...session.cueShown(t));
      }
    }
    for (const e of step) {
      if (e.type === "armed") armedAt = t;
      if (e.type === "result" || e.type === "waitingForHands") {
        cue = null;
        if (e.type === "result" && e.record.outcome === "falseStart") falseStartPending = false;
        armedAt = null;
      }
    }
    fx.push(...step);
  }
  return fx;
}

describe("LaptopSession", () => {
  it("runs reps back to back and ends after the configured number of judged reps", () => {
    const s = new LaptopSession(config(), header);
    const fx = play(s, { untilMs: 20000 });
    expect(s.done).toBe(true);
    expect(s.results.map((r) => r.outcome)).toEqual(["hit", "hit"]);
    expect(fx[fx.length - 1]).toMatchObject({ type: "done" });
    for (const r of s.results) expect(r.rawMs).toBe(380);
  });

  it("calls the cue it planned, and the trace records the plan and results", () => {
    const s = new LaptopSession(config(), header);
    const fx = play(s, { untilMs: 20000 });
    const cues = fx.flatMap((e) => (e.type === "showCue" ? [e.targetId] : []));
    const trace = s.trace();
    expect(trace.reps.map((r) => r.calledTargetId)).toEqual(cues);
    expect(trace.reps.map((r) => r.record?.outcome)).toEqual(["hit", "hit"]);
    for (const r of trace.reps) {
      expect(r.t0).not.toBeNull();
      expect(parseLaptopTargetId(r.calledTargetId)).toBeTruthy();
    }
    expect(trace.frames.length).toBeGreaterThan(100);
    expect(trace.onsets).toHaveLength(2);
  });

  it("ignores hits quieter than the tap check's threshold but still records them", () => {
    const s = new LaptopSession(config({ minEnergyRatio: 201 }), header);
    play(s, { untilMs: 20000 });
    // The hands still went to the called sides, so the reps are hits without a time.
    for (const r of s.results) {
      expect(r.outcome).toBe("hit");
      expect(r.rawMs).toBeNull();
      expect(r.source).toBe("vision");
    }
    expect(s.trace().onsets).toHaveLength(2);
  });

  it("takes hits at the tap check's threshold", () => {
    const s = new LaptopSession(config({ minEnergyRatio: 200 }), header);
    play(s, { untilMs: 20000 });
    expect(s.results.map((r) => r.rawMs)).toEqual([380, 380]);
  });

  it("pauses between a result and the next rep", () => {
    const s = new LaptopSession(config({ pauseMs: 800 }), header);
    const fx = play(s, { untilMs: 20000 });
    const trace = s.trace();
    const first = trace.reps[0];
    const second = trace.reps[1];
    const resultT = (first?.t0 ?? 0) + 380 + 150; // onset plus the settle window
    expect(second?.startT).toBeGreaterThanOrEqual(resultT + 800);
    expect(fx.filter((e) => e.type === "waitingForHands")).toHaveLength(2);
  });

  it("a false start does not count toward the reps", () => {
    const s = new LaptopSession(config(), header);
    play(s, { untilMs: 30000, falseStartFirst: true });
    expect(s.results.map((r) => r.outcome)).toEqual(["falseStart", "hit", "hit"]);
  });

  it("stop ends the session with the reps so far, and ignores later events", () => {
    const s = new LaptopSession(config(), header);
    s.start(0);
    expect(s.stop()).toEqual([{ type: "done", records: [] }]);
    expect(s.frame(frame(100, hand(L), hand(R)))).toEqual([]);
    expect(s.tick(5000)).toEqual([]);
    expect(s.stop()).toEqual([]);
  });

  it("the same seed gives the same cues", () => {
    const cues = (seed: number) => {
      const fx = play(new LaptopSession(config({ seed, reps: 4 }), header), { untilMs: 60000 });
      return fx.flatMap((e) => (e.type === "showCue" ? [e.targetId] : []));
    };
    expect(cues(5)).toEqual(cues(5));
    expect(cues(5)).toHaveLength(4);
  });
});
