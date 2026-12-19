import { describe, expect, it } from "vitest";
import type { RepRecord } from "./deskRep";
import {
  DEFAULT_LAPTOP_TIMING,
  LAPTOP_TARGETS,
  type LaptopEffect,
  type LaptopEvent,
  LaptopRep,
  type LaptopRepConfig,
  laptopTargetId,
  parseLaptopTargetId,
} from "./laptopRep";
import { frame, hand } from "./testHands";
import type { Point } from "./types";

const L = { x: 0.35, y: 0.6 };
const R = { x: 0.65, y: 0.6 };
const FRAME_MS = 33;

const config = (over: Partial<LaptopRepConfig> = {}): LaptopRepConfig => ({
  aspect: 16 / 9,
  calledHand: "left",
  calledSide: "left",
  cueType: "visual",
  delayMs: 2000,
  timeoutMs: 3000,
  visionOffsetMs: 0,
  visualOffsetMs: 0,
  ...DEFAULT_LAPTOP_TIMING,
  ...over,
});
const range = (from: number, to: number) => {
  const ts: number[] = [];
  for (let t = from; t <= to; t += FRAME_MS) ts.push(t);
  return ts;
};
const both = (t: number, l: Point = L, r: Point = R): LaptopEvent => ({
  type: "frame",
  frame: frame(t, hand(l), hand(r)),
});
const timeOf = (e: LaptopEvent) => (e.type === "frame" ? e.frame.t : e.t);
function drive(rep: LaptopRep, events: LaptopEvent[]): LaptopEffect[] {
  const out: LaptopEffect[] = [];
  const ordered = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => timeOf(a.e) - timeOf(b.e) || a.i - b.i);
  for (const { e } of ordered) out.push(...rep.step(e));
  return out;
}
const result = (fx: LaptopEffect[]): RepRecord | undefined =>
  fx.flatMap((e) => (e.type === "result" ? [e.record] : []))[0];

function cued(over: Partial<LaptopRepConfig> = {}) {
  const rep = new LaptopRep(config(over));
  const fx = drive(
    rep,
    range(0, 2990).map((t) => both(t)),
  );
  expect(fx.some((e) => e.type === "armed")).toBe(true);
  fx.push(...drive(rep, [{ type: "tick", t: 3000 }]));
  expect(fx).toContainEqual({
    type: "showCue",
    hand: over.calledHand ?? "left",
    side: over.calledSide ?? "left",
  });
  drive(rep, [{ type: "cueShown", t: 3000 }]);
  return rep;
}

/** One hand sweeps out to `toX` starting at `start`, over 150 ms; optionally leaves the frame after. */
function sweep(
  which: "left" | "right",
  toX: number,
  start: number,
  until: number,
  exitAfter?: number,
): LaptopEvent[] {
  const from = which === "left" ? L : R;
  return range(start - 66, until).map((t) => {
    const k = Math.max(0, Math.min(1, (t - start) / 150));
    const p = { x: from.x + (toX - from.x) * k, y: from.y + 0.1 * k };
    const gone = exitAfter !== undefined && t > exitAfter;
    return {
      type: "frame",
      frame:
        which === "left"
          ? frame(t, ...(gone ? [] : [hand(p)]), hand(R))
          : frame(t, hand(L), ...(gone ? [] : [hand(p)])),
    };
  });
}

describe("LaptopRep", () => {
  it("arms as soon as both hands are in view, cues after the delay", () => {
    const rep = new LaptopRep(config());
    const fx = drive(
      rep,
      range(0, 700).map((t) => both(t)),
    );
    expect(fx).toContainEqual({ type: "armed", t: 0, cueAt: 2000 });
  });

  it("arms while the hands are still coming back up, without holding still", () => {
    const rep = new LaptopRep(config());
    // Both hands rising quickly into place over 600 ms.
    const rising = (t: number, p: Point) => ({ x: p.x, y: p.y + 0.4 * Math.max(0, 1 - t / 600) });
    const fx = drive(rep, [
      ...range(0, 3200).map((t) => both(t, rising(t, L), rising(t, R))),
      { type: "tick", t: 2000 },
    ]);
    expect(fx[0]).toEqual({ type: "armed", t: 0, cueAt: 2000 });
    expect(fx).toContainEqual({ type: "showCue", hand: "left", side: "left" });
    expect(result(fx)).toBeUndefined();
  });

  it("hands settling sideways right after arming are not a false start", () => {
    const rep = new LaptopRep(config());
    // The left hand swings in from the left edge during the first 300 ms.
    const swing = (t: number) => ({ x: L.x - 0.25 * Math.max(0, 1 - t / 300), y: L.y });
    const fx = drive(
      rep,
      range(0, 1500).map((t) => both(t, swing(t))),
    );
    expect(result(fx)).toBeUndefined();
  });

  it("slow drift before the cue is not a false start, and the side counts from the cue", () => {
    const rep = new LaptopRep(config());
    // The left hand drifts 0.1 to the right over two seconds, then sweeps left after the cue.
    const drift = (t: number) => ({ x: L.x + 0.1 * Math.min(1, t / 2000), y: L.y });
    const fx = drive(rep, [
      ...range(0, 2990).map((t) => both(t, drift(t))),
      { type: "tick", t: 3000 },
      { type: "cueShown", t: 3000 },
    ]);
    expect(result(fx)).toBeUndefined();
    // From x=0.45 at the cue, 0.06 to the left while in view: not yet a side...
    const small = range(3033, 3500).map((t) => both(t, { x: L.x + 0.04, y: L.y }));
    expect(result(drive(rep, [...small, { type: "onset", t: 3300 }]))).toBeUndefined();
    // ...0.12 to the left is, although it is still right of where the rep armed.
    const r = result(
      drive(rep, [
        ...range(3533, 4000).map((t) => both(t, { x: L.x - 0.02, y: L.y })),
        { type: "onset", t: 3700 },
      ]),
    );
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "left>left", rawMs: 700 });
  });

  it("a hand lost and found again before the cue keeps its name by position", () => {
    const rep = new LaptopRep(config({ calledHand: "right", calledSide: "right" }));
    const evs: LaptopEvent[] = [
      ...range(0, 990).map((t) => both(t)),
      // Both tracks lost for 400 ms, then the hands are back where they were.
      ...range(1023, 1400).map((t): LaptopEvent => ({ type: "frame", frame: frame(t) })),
    ];
    const fx = drive(rep, evs);
    // Disarmed once the tracker gives up on them (250 ms unseen).
    expect(fx).toContainEqual({ type: "disarmed", t: 1254 });
    const back = drive(rep, [
      ...range(1433, 3500).map((t) => both(t)),
      { type: "tick", t: 3433 },
      { type: "cueShown", t: 3433 },
    ]);
    expect(back).toContainEqual({ type: "armed", t: 1433, cueAt: 3433 });
    const r = result(drive(rep, [...sweep("right", 0.9, 3600, 4300), { type: "onset", t: 3800 }]));
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "right>right", hand: "right" });
  });

  it("does not arm with one hand in view", () => {
    const rep = new LaptopRep(config());
    const evs = range(0, 2000).map(
      (t): LaptopEvent => ({ type: "frame", frame: frame(t, hand(L)) }),
    );
    expect(drive(rep, evs)).toEqual([]);
  });

  it("left hit: side from the movement, time from the tap", () => {
    const rep = cued();
    const r = result(drive(rep, [...sweep("left", 0.1, 3200, 3700), { type: "onset", t: 3410 }]));
    expect(r).toMatchObject({
      outcome: "hit",
      calledTargetId: "left>left",
      touchedTargetId: "left>left",
      hand: "left",
      rawMs: 410,
      source: "audio",
    });
  });

  it("the hand may leave the frame before the hit; its last position still names the side", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    const r = result(
      drive(rep, [...sweep("right", 0.95, 3200, 3800, 3300), { type: "onset", t: 3450 }]),
    );
    expect(r).toMatchObject({
      outcome: "hit",
      touchedTargetId: "right>right",
      hand: "right",
      rawMs: 450,
    });
  });

  it("crossing over: right hand to the left, when called, is a hit", () => {
    const rep = cued({ calledHand: "right", calledSide: "left" });
    const r = result(drive(rep, [...sweep("right", 0.15, 3200, 3700), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "right>left", hand: "right" });
  });

  it("the right side with the wrong hand is wrong", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    const r = result(drive(rep, [...sweep("left", 0.9, 3200, 3700), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({ outcome: "wrong", touchedTargetId: "left>right" });
  });

  it("the right hand to the wrong side is wrong", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    const r = result(drive(rep, [...sweep("right", 0.1, 3200, 3700), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({ outcome: "wrong", touchedTargetId: "right>left" });
  });

  it("a cross-body jump within one frame keeps the hand's identity", () => {
    const rep = cued({ calledHand: "right", calledSide: "left" });
    const evs: LaptopEvent[] = [
      ...range(3033, 3233).map((t) => both(t)),
      { type: "frame", frame: frame(3266, hand(L), hand({ x: 0.08, y: 0.7 })) },
      { type: "frame", frame: frame(3299, hand(L), hand({ x: 0.06, y: 0.7 })) },
      { type: "onset", t: 3300 },
      { type: "frame", frame: frame(3460, hand(L), hand({ x: 0.06, y: 0.7 })) },
    ];
    expect(result(drive(rep, evs))).toMatchObject({
      outcome: "hit",
      touchedTargetId: "right>left",
      hand: "right",
    });
  });

  it("after a dropout that loses both tracks, hands are re-identified by position", () => {
    const rep = cued({ calledHand: "right", calledSide: "left" });
    // The right hand jumps from its start to the far left within one frame.
    const evs: LaptopEvent[] = [
      both(3233),
      { type: "frame", frame: frame(3266, hand(L), hand({ x: 0.08, y: 0.7 })) },
      { type: "frame", frame: frame(3299, hand(L), hand({ x: 0.06, y: 0.7 })) },
      { type: "frame", frame: frame(3332, hand(L), hand({ x: 0.06, y: 0.7 })) },
      { type: "onset", t: 3300 },
      { type: "frame", frame: frame(3460, hand(L), hand({ x: 0.06, y: 0.7 })) },
    ];
    expect(result(drive(rep, evs))).toMatchObject({
      outcome: "hit",
      touchedTargetId: "right>left",
      hand: "right",
    });
  });

  it("a hand that drops out of view after a short sideways move still names the side", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    // 0.05 of the frame width toward the right, then gone (down to the desk).
    const r = result(
      drive(rep, [...sweep("right", R.x + 0.05, 3200, 3800, 3300), { type: "onset", t: 3450 }]),
    );
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "right>right", rawMs: 450 });
  });

  it("the same short move with the hand still in view names no side", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    const fx = drive(rep, [...sweep("right", R.x + 0.05, 3200, 3800), { type: "onset", t: 3450 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("a hand that vanishes without moving names no side", () => {
    const rep = cued();
    const fx = drive(rep, [
      ...range(3000, 3233).map((t) => both(t)),
      ...range(3266, 3800).map((t): LaptopEvent => ({ type: "frame", frame: frame(t, hand(R)) })),
      { type: "onset", t: 3450 },
    ]);
    expect(result(fx)).toBeUndefined();
  });

  /** One hand moves straight down by `dy` (plus `dx` sideways) over 150 ms; optionally leaves. */
  function drop(which: "left" | "right", dy: number, dx = 0, exitAfter?: number): LaptopEvent[] {
    const from = which === "left" ? L : R;
    return range(3000, 3800).map((t) => {
      const k = Math.max(0, Math.min(1, (t - 3200) / 150));
      const p = { x: from.x + dx * k, y: from.y + dy * k };
      const gone = exitAfter !== undefined && t > exitAfter;
      const moved = gone ? [] : [hand(p)];
      return {
        type: "frame",
        frame: which === "left" ? frame(t, ...moved, hand(R)) : frame(t, hand(L), ...moved),
      };
    });
  }

  it("a hand brought straight down hits its own side", () => {
    const rep = cued({ calledHand: "right", calledSide: "right" });
    const r = result(drive(rep, [...drop("right", 0.3), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({
      outcome: "hit",
      touchedTargetId: "right>right",
      hand: "right",
      rawMs: 400,
    });
  });

  it("a hand that drops a little and leaves the view downward hits its own side", () => {
    const rep = cued();
    // Last seen 0.07 lower than its start, then gone below the frame.
    const r = result(drive(rep, [...drop("left", 0.1, 0, 3300), { type: "onset", t: 3450 }]));
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "left>left", rawMs: 450 });
  });

  it("the same small drop with the hand still in view names no side", () => {
    const rep = cued();
    const fx = drive(rep, [...drop("left", 0.1), { type: "onset", t: 3450 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("straight down with the hand called to the other side is wrong", () => {
    const rep = cued({ calledHand: "left", calledSide: "right" });
    const r = result(drive(rep, [...drop("left", 0.3), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({ outcome: "wrong", touchedTargetId: "left>left" });
  });

  it("a drop drifting toward the other side does not count as its own side", () => {
    const rep = cued({ calledHand: "left", calledSide: "right" });
    // Down a lot, and 0.06 toward the right: short of a sideways move, but not "own side".
    const fx = drive(rep, [...drop("left", 0.3, 0.06), { type: "onset", t: 3400 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("a sideways move outranks a drop: crossing over while dropping is still a crossing", () => {
    const rep = cued({ calledHand: "left", calledSide: "right" });
    const r = result(drive(rep, [...drop("left", 0.4, 0.12), { type: "onset", t: 3400 }]));
    expect(r).toMatchObject({ outcome: "hit", touchedTargetId: "left>right" });
  });

  it("moving up does not name a side", () => {
    const rep = cued();
    const fx = drive(rep, [...drop("left", -0.3), { type: "onset", t: 3400 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("a sound while both hands are still at the start is ignored", () => {
    const rep = cued();
    const fx = drive(rep, [...range(3000, 3600).map((t) => both(t)), { type: "onset", t: 3200 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("a small sideways wobble does not name a side", () => {
    const rep = cued();
    const fx = drive(rep, [...sweep("left", L.x - 0.08, 3200, 3700), { type: "onset", t: 3400 }]);
    expect(result(fx)).toBeUndefined();
  });

  it("a move with no hit heard records the side but no time", () => {
    const rep = cued();
    const r = result(drive(rep, [...sweep("left", 0.1, 3200, 6400)]));
    expect(r).toMatchObject({
      outcome: "hit",
      touchedTargetId: "left>left",
      rawMs: null,
      correctedMs: null,
      lowerPrecision: true,
    });
  });

  it("no movement and no hit: timeout", () => {
    const rep = cued();
    expect(
      result(
        drive(
          rep,
          range(3000, 6400).map((t) => both(t)),
        ),
      )?.outcome,
    ).toBe("timeout");
  });

  it("moving a hand before the cue is a false start; so is a move too fast to track", () => {
    const a = new LaptopRep(config());
    drive(
      a,
      range(0, 1000).map((t) => both(t)),
    );
    expect(
      result(
        drive(
          a,
          range(1033, 1300).map((t) => both(t, { x: L.x - 0.1, y: L.y })),
        ),
      )?.outcome,
    ).toBe("falseStart");
    const b = new LaptopRep(config());
    drive(
      b,
      range(0, 1000).map((t) => both(t)),
    );
    expect(result(drive(b, [both(1033, { x: 0.02, y: 0.2 })]))?.outcome).toBe("falseStart");
  });

  it("small jitter at the start is not a false start", () => {
    const rep = new LaptopRep(config());
    drive(
      rep,
      range(0, 1000).map((t) => both(t)),
    );
    const evs = range(1033, 2000).map((t, i) =>
      both(t, { x: L.x + (i % 2 ? 0.02 : -0.02), y: L.y }),
    );
    expect(result(drive(rep, evs))).toBeUndefined();
  });

  it("a tap under 100 ms after the cue (corrected) is too early", () => {
    const rep = cued({ visualOffsetMs: 40 });
    const r = result(drive(rep, [...sweep("left", 0.1, 2960, 3500), { type: "onset", t: 3120 }]));
    expect(r).toMatchObject({ outcome: "tooEarly", rawMs: 120, correctedMs: 80 });
  });

  it("waits for frames covering the onset's window, not the wall clock", () => {
    const rep = cued();
    drive(rep, sweep("left", 0.1, 3200, 3400));
    expect(result(drive(rep, [{ type: "onset", t: 3400 }]))).toBeUndefined();
    expect(result(drive(rep, [{ type: "tick", t: 3700 }]))).toBeUndefined();
    expect(result(drive(rep, [both(3549, { x: 0.1, y: 0.7 })]))).toBeUndefined();
    expect(result(drive(rep, [both(3550, { x: 0.1, y: 0.7 })]))?.outcome).toBe("hit");
  });

  it("with a lagging camera, a hit just inside the time limit is not taken for a timeout", () => {
    // Frames reach the core 350 ms after capture (a slow phone at low frame rate). The hit
    // lands 50 ms before the 3 s limit. When the wall clock passes the limit, the frames in
    // hand still show both hands near the start.
    const rep = cued();
    const events = [...range(3000, 5700).map((t) => both(t)), ...sweep("left", 0.1, 5750, 6600)];
    const out: LaptopEffect[] = [];
    let onsetSent = false;
    for (const f of events) {
      const t = f.type === "frame" ? f.frame.t : 0;
      if (!onsetSent && t + 350 >= 5950) {
        onsetSent = true;
        out.push(...rep.step({ type: "onset", t: 5950 }));
      }
      out.push(...rep.step({ type: "tick", t: t + 350 }), ...rep.step(f));
      if (rep.done) break;
    }
    expect(result(out)).toMatchObject({ outcome: "hit", rawMs: 2950, source: "audio" });
  });

  it("if the camera stalls, decides a second after the window anyway", () => {
    const rep = cued();
    drive(rep, sweep("left", 0.1, 3200, 3400));
    drive(rep, [{ type: "onset", t: 3400 }]);
    expect(result(drive(rep, [{ type: "tick", t: 4549 }]))).toBeUndefined();
    expect(result(drive(rep, [{ type: "tick", t: 4550 }]))?.outcome).toBe("hit");
  });
});

describe("laptop target ids", () => {
  it("round-trip and reject junk", () => {
    for (const id of LAPTOP_TARGETS.cross) {
      const { hand: h, side } = parseLaptopTargetId(id);
      expect(laptopTargetId(h, side)).toBe(id);
    }
    expect(LAPTOP_TARGETS.cross).toHaveLength(4);
    expect(LAPTOP_TARGETS.simple).toEqual(["left>left", "right>right"]);
    for (const bad of ["left", "left>up", ">left", "left>left>left", ""])
      expect(() => parseLaptopTargetId(bad)).toThrow();
  });
});
