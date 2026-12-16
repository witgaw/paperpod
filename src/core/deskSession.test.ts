import { describe, expect, it } from "vitest";
import type { RepRecord } from "./deskRep";
import { DeskSession, type DeskSessionConfig } from "./deskSession";
import { replayDesk } from "./replay";
import type { SessionEffect } from "./sessionRunner";
import { frame, hand, zone } from "./testHands";
import type { TraceHeader } from "./trace";
import type { Point } from "./types";

const padL = zone("pad1", 0.2, 0.7, 0.1, 0.1, "pad");
const padR = zone("pad2", 0.7, 0.7, 0.1, 0.1, "pad");
const targets = [0.1, 0.3, 0.5, 0.7].map((x, i) => zone(`t${i + 1}`, x, 0.4, 0.1, 0.1));
const zones = [...targets, padL, padR];
const L = { x: 0.25, y: 0.75 };
const R = { x: 0.75, y: 0.75 };

const config: DeskSessionConfig = {
  reps: 3,
  zones,
  delayMinMs: 800,
  delayMaxMs: 1200,
  timeoutMs: 2000,
  visionOffsetMs: 0,
  visualOffsetMs: 0,
  pauseMs: 600,
  seed: 11,
  aspect: 16 / 9,
};

const header: TraceHeader = {
  version: 1,
  startedAt: "2026-12-15T10:00:00.000Z",
  app: { commit: "test" },
  device: { userAgent: "test" },
  settings: {
    profile: "desk",
    mode: "random",
    seed: 11,
    reps: 3,
    delayMinMs: 800,
    delayMaxMs: 1200,
    timeoutMs: 2000,
    cueType: "visual",
    visionOffsetMs: 0,
    visualOffsetMs: 0,
  },
  camera: { width: 1280, height: 720, facing: "user", clock: "captureTime" },
  audio: { sampleRate: 48000 },
  zones,
};

/** A player at 30 fps: right hand on its pad until a cue, then to the target, with a tap. */
function play(session: DeskSession, untilMs: number) {
  const fx: SessionEffect[] = [...session.start(0)];
  let cue: { id: string; t0: number; heard: boolean } | null = null;
  for (let t = 33; t < untilMs && !session.done; t += 33) {
    let right: Point = R;
    if (cue) {
      const z = targets.find((x) => x.id === cue?.id);
      const to = { x: (z?.x ?? 0) + 0.05, y: 0.45 };
      const k = Math.max(0, Math.min(1, (t - cue.t0 - 150) / 130));
      right = { x: R.x + (to.x - R.x) * k, y: R.y + (to.y - R.y) * k };
    }
    const step: SessionEffect[] = [...session.frame(frame(t, hand(L), hand(right)))];
    if (cue && !cue.heard && t - cue.t0 >= 290) {
      cue.heard = true;
      step.push(
        ...session.onset({
          t: cue.t0 + 290,
          energyRatio: 300,
          flux: 3,
          floor: 1e-6,
          verdict: "accepted",
        }),
      );
    }
    for (const e of session.tick(t)) {
      step.push(e);
      if (e.type === "showCue") {
        cue = { id: e.targetId, t0: t, heard: false };
        step.push(...session.cueShown(t));
      }
    }
    for (const e of step) if (e.type === "result" || e.type === "waitingForHands") cue = null;
    fx.push(...step);
  }
  return fx;
}

describe("DeskSession", () => {
  it("runs a Random session over the calibrated targets", () => {
    const s = new DeskSession(config, header);
    const fx = play(s, 30000);
    expect(s.done).toBe(true);
    expect(s.results.map((r) => r.outcome)).toEqual(["hit", "hit", "hit"]);
    for (const r of s.results) {
      expect(r.rawMs).toBe(290);
      expect(r.hand).toBe("right");
      expect(r.source).toBe("audio");
    }
    const cues = fx.flatMap((e) => (e.type === "showCue" ? [e.targetId] : []));
    expect(cues.every((c) => ["t1", "t2", "t3", "t4"].includes(c))).toBe(true);
  });

  it("its trace replays to the same records", () => {
    const s = new DeskSession(config, header);
    play(s, 30000);
    const trace = JSON.parse(JSON.stringify(s.trace()));
    const replayed = replayDesk(trace);
    const recorded = trace.reps.map((r: { record: RepRecord }) => r.record);
    expect(replayed.map((r) => r?.outcome)).toEqual(recorded.map((r: RepRecord) => r.outcome));
    expect(replayed.map((r) => r?.touchedTargetId)).toEqual(
      recorded.map((r: RepRecord) => r.touchedTargetId),
    );
  });

  it("a trace with a tap check threshold replays with it", () => {
    const strict = { ...header, settings: { ...header.settings, minEnergyRatio: 301 } };
    const s = new DeskSession({ ...config, minEnergyRatio: 301 }, strict);
    play(s, 30000);
    // The taps are below the threshold: vision alone times the touches.
    expect(s.results.every((r) => r.source === "vision")).toBe(true);
    const trace = JSON.parse(JSON.stringify(s.trace()));
    expect(replayDesk(trace).map((r) => r?.source)).toEqual(s.results.map((r) => r.source));
    trace.settings.minEnergyRatio = undefined;
    expect(replayDesk(trace).every((r) => r?.source === "audio")).toBe(true);
  });

  it("never calls a pad as a target", () => {
    const s = new DeskSession({ ...config, reps: 10 }, header);
    const cues = play(s, 120000).flatMap((e) => (e.type === "showCue" ? [e.targetId] : []));
    expect(cues.length).toBeGreaterThanOrEqual(10);
    expect(cues.some((c) => c.startsWith("pad"))).toBe(false);
  });
});
