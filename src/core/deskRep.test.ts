import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESK_TIMING,
  type DeskEffect,
  type DeskEvent,
  DeskRep,
  type DeskRepConfig,
  type RepRecord,
} from "./deskRep";
import { frame, hand, zone } from "./testHands";
import type { Point } from "./types";

const padL = zone("padL", 0.2, 0.7, 0.1, 0.1, "pad");
const padR = zone("padR", 0.7, 0.7, 0.1, 0.1, "pad");
const targets = [0.1, 0.3, 0.5, 0.7].map((x, i) => zone(`t${i + 1}`, x, 0.4, 0.1, 0.1));
const L = { x: 0.25, y: 0.75 };
const R = { x: 0.75, y: 0.75 };
const centre = (id: string): Point => {
  const z = targets.find((t) => t.id === id);
  if (!z) throw new Error(id);
  return { x: z.x + 0.05, y: 0.45 };
};

const config = (over: Partial<DeskRepConfig> = {}): DeskRepConfig => ({
  zones: [...targets, padR, padL],
  aspect: 16 / 9,
  calledTargetId: "t2",
  cueType: "visual",
  delayMs: 2000,
  timeoutMs: 3000,
  visionOffsetMs: 0,
  visualOffsetMs: 0,
  ...DEFAULT_DESK_TIMING,
  ...over,
});

const FRAME_MS = 33;
const both = (t: number, l: Point = L, r: Point = R): DeskEvent => ({
  type: "frame",
  frame: frame(t, hand(l), hand(r)),
});

const timeOf = (e: DeskEvent) => (e.type === "frame" ? e.frame.t : e.t);

/** Feeds events in time order (stable for equal times), returning all effects. */
function drive(rep: DeskRep, events: DeskEvent[]): DeskEffect[] {
  const out: DeskEffect[] = [];
  const ordered = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => timeOf(a.e) - timeOf(b.e) || a.i - b.i);
  for (const { e } of ordered) out.push(...rep.step(e));
  return out;
}
const result = (effects: DeskEffect[]): RepRecord | undefined =>
  effects.flatMap((e) => (e.type === "result" ? [e.record] : []))[0];
const range = (from: number, to: number) => {
  const ts: number[] = [];
  for (let t = from; t <= to; t += FRAME_MS) ts.push(t);
  return ts;
};

/** Hands still on pads from 0 until armed, then until the cue; returns the rep at t0 = 3000. */
function cuedRep(over: Partial<DeskRepConfig> = {}) {
  const rep = new DeskRep(config(over));
  const effects = drive(
    rep,
    range(0, 2990).map((t) => both(t)),
  );
  const armed = effects.find((e) => e.type === "armed");
  expect(armed).toBeDefined();
  effects.push(...drive(rep, [{ type: "tick", t: 3000 }]));
  expect(effects).toContainEqual({ type: "showCue", targetId: over.calledTargetId ?? "t2" });
  effects.push(...drive(rep, [{ type: "cueShown", t: 3000 }]));
  return { rep, effects };
}

/** Right hand travels from its pad to `to`, arriving at `arrive` and resting there. */
function reach(to: Point, arrive: number, until = arrive + 600, from = R): DeskEvent[] {
  const start = arrive - 4 * FRAME_MS;
  return range(start, until).map((t) => {
    const k = Math.min(1, (t - start) / (arrive - start));
    return both(t, L, { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
  });
}

describe("DeskRep arming", () => {
  it("arms after both hands are still on their pads for stillMs, then cues after the delay", () => {
    const rep = new DeskRep(config());
    const effects = drive(
      rep,
      range(0, 700).map((t) => both(t)),
    );
    const armed = effects.find((e) => e.type === "armed");
    // First frame has no speed; still from t=33, armed at the first frame >= 333.
    expect(armed).toEqual({ type: "armed", t: 363, cueAt: 2363 });
    expect(drive(rep, [{ type: "tick", t: 2362 }])).toEqual([]);
    expect(drive(rep, [{ type: "tick", t: 2363 }])).toEqual([{ type: "showCue", targetId: "t2" }]);
    expect(drive(rep, [{ type: "tick", t: 2400 }])).toEqual([]);
  });

  it("does not arm with one hand", () => {
    const rep = new DeskRep(config());
    const evs = range(0, 2000).map((t): DeskEvent => ({ type: "frame", frame: frame(t, hand(L)) }));
    expect(drive(rep, evs)).toEqual([]);
  });

  it("does not arm with both hands on the same pad", () => {
    const rep = new DeskRep(config());
    const l2 = { x: 0.28, y: 0.75 };
    expect(
      drive(
        rep,
        range(0, 2000).map((t) => both(t, L, l2)),
      ),
    ).toEqual([]);
  });

  it("does not arm while a hand fidgets above stillSpeed", () => {
    const rep = new DeskRep(config());
    // 0.02 in x every frame at aspect 16/9 is about 1.1 frame heights/s.
    const evs = range(0, 2000).map((t, i) => both(t, L, { x: R.x + (i % 2) * 0.02, y: R.y }));
    expect(drive(rep, evs)).toEqual([]);
  });

  it("a pause in stillness restarts the stillMs count", () => {
    const rep = new DeskRep(config());
    const evs = range(0, 1500).map((t, i) => both(t, L, i === 9 ? { x: R.x + 0.03, y: R.y } : R));
    const armed = drive(rep, evs).find((e) => e.type === "armed");
    // Still from t=33; the jolt at frame 9 (t=297) comes 264 ms in, short of stillMs. The jolt
    // and the return at frame 10 are both fast; still again from 363, armed at 693.
    expect(armed).toMatchObject({ t: 693 });
  });

  it("rejects a layout without exactly two pads, or a called zone that is not a target", () => {
    expect(() => new DeskRep(config({ zones: [...targets, padL] }))).toThrow(/2 pads/);
    expect(() => new DeskRep(config({ calledTargetId: "padL" }))).toThrow(/not a target/);
    expect(() => new DeskRep(config({ calledTargetId: "nope" }))).toThrow(/not a target/);
  });

  it("assigns left and right by screen position, not by zone order", () => {
    const { rep } = cuedRep({ zones: [padR, ...targets, padL] });
    const r = result(drive(rep, reach(centre("t2"), 3300, 3700, R)));
    expect(r?.hand).toBe("right");
  });
});

describe("DeskRep false starts", () => {
  it("a hand leaving its pad during the delay is a false start and no cue follows", () => {
    const rep = new DeskRep(config());
    drive(
      rep,
      range(0, 1000).map((t) => both(t)),
    );
    const effects = drive(rep, [
      ...range(1033, 1300).map((t) => both(t, L, { x: R.x, y: R.y - 0.2 })),
      { type: "tick", t: 5000 },
    ]);
    expect(result(effects)?.outcome).toBe("falseStart");
    expect(effects.some((e) => e.type === "showCue")).toBe(false);
    expect(rep.done).toBe(true);
  });

  it("jitter inside the pad hysteresis is not a false start", () => {
    const rep = new DeskRep(config());
    // Palm wanders 0.025 past the pad edge, inside the 0.03 hysteresis.
    const edge = { x: padR.x + padR.w + 0.025, y: R.y };
    const evs = [
      ...range(0, 1000).map((t) => both(t)),
      ...range(1033, 1600).map((t, i) => both(t, L, i % 3 === 0 ? edge : R)),
    ];
    expect(result(drive(rep, evs))).toBeUndefined();
  });

  it("leaving after the cue was requested but before it was painted is a false start", () => {
    const rep = new DeskRep(config());
    drive(
      rep,
      range(0, 2600).map((t) => both(t)),
    );
    expect(drive(rep, [{ type: "tick", t: 2600 }])).toContainEqual({
      type: "showCue",
      targetId: "t2",
    });
    const r = result(drive(rep, reach(centre("t3"), 2800, 2900)));
    expect(r?.outcome).toBe("falseStart");
  });

  it("a move too fast for the tracker to follow is still a false start", () => {
    const rep = new DeskRep(config());
    drive(
      rep,
      range(0, 1000).map((t) => both(t)),
    );
    // The right hand reappears at a target in one frame, beyond the tracker's jump limit.
    const r = result(drive(rep, [both(1033, L, centre("t3"))]));
    expect(r?.outcome).toBe("falseStart");
  });

  it("losing a hand from view while armed disarms without a false start, then re-arms", () => {
    const rep = new DeskRep(config());
    drive(
      rep,
      range(0, 1000).map((t) => both(t)),
    );
    const gone = drive(
      rep,
      range(1033, 1400).map((t): DeskEvent => ({ type: "frame", frame: frame(t, hand(L)) })),
    );
    expect(gone).toContainEqual({ type: "disarmed", t: expect.any(Number) });
    expect(result(gone)).toBeUndefined();
    const back = drive(
      rep,
      range(1433, 2200).map((t) => both(t)),
    );
    expect(back.some((e) => e.type === "armed")).toBe(true);
  });

  it("a brief dropout while armed is bridged", () => {
    const rep = new DeskRep(config());
    drive(
      rep,
      range(0, 1000).map((t) => both(t)),
    );
    const evs: DeskEvent[] = [
      { type: "frame", frame: frame(1033, hand(L)) },
      { type: "frame", frame: frame(1066, hand(L)) },
      ...range(1099, 1300).map((t) => both(t)),
    ];
    expect(drive(rep, evs)).toEqual([]);
  });
});

describe("DeskRep touches", () => {
  it("audio-timed hit: reaction time from the onset", () => {
    const { rep } = cuedRep();
    const effects = drive(rep, [...reach(centre("t2"), 3330, 3500), { type: "onset", t: 3321 }]);
    expect(result(effects)).toBeUndefined();
    // Decided once a frame covering the window after the onset (3321 + 250) arrives.
    const r = result(drive(rep, [both(3600, L, centre("t2"))]));
    expect(r).toMatchObject({
      outcome: "hit",
      touchedTargetId: "t2",
      hand: "right",
      t0: 3000,
      touchT: 3321,
      rawMs: 321,
      correctedMs: 321,
      source: "audio",
      lowerPrecision: false,
    });
  });

  it("waits for frames covering the window after the onset, not the wall clock", () => {
    const { rep } = cuedRep();
    drive(rep, reach(centre("t2"), 3330, 3400));
    drive(rep, [{ type: "onset", t: 3321 }]);
    // The wall clock passing the window decides nothing: those frames may still be in flight.
    expect(result(drive(rep, [{ type: "tick", t: 3800 }]))).toBeUndefined();
    expect(result(drive(rep, [both(3570, L, centre("t2"))]))).toBeUndefined();
    expect(result(drive(rep, [both(3571, L, centre("t2"))]))).toBeDefined();
  });

  it("if the camera stalls, decides a second after the window anyway", () => {
    const { rep } = cuedRep();
    drive(rep, reach(centre("t2"), 3330, 3400));
    drive(rep, [{ type: "onset", t: 3321 }]);
    expect(result(drive(rep, [{ type: "tick", t: 4570 }]))).toBeUndefined();
    expect(result(drive(rep, [{ type: "tick", t: 4571 }]))?.outcome).toBe("hit");
  });

  it("with a lagging camera, a hit just inside the time limit is not taken for a timeout", () => {
    // Frames reach the core 350 ms after their capture time (a slow phone at low frame rate);
    // the onset arrives promptly. The hit lands 30 ms before the 3 s limit. By the wall clock
    // the limit has passed long before the frames showing the hand at the target are in.
    const { rep } = cuedRep();
    const frames = [...range(3000, 5800).map((t) => both(t)), ...reach(centre("t2"), 5980, 6600)];
    const out: DeskEffect[] = [];
    let onsetSent = false;
    for (const f of frames) {
      const t = f.type === "frame" ? f.frame.t : 0;
      if (!onsetSent && t + 350 >= 5970) {
        onsetSent = true;
        out.push(...rep.step({ type: "onset", t: 5970 }));
      }
      out.push(...rep.step({ type: "tick", t: t + 350 }), ...rep.step(f));
      if (rep.done) break;
    }
    expect(result(out)).toMatchObject({ outcome: "hit", touchedTargetId: "t2", rawMs: 2970 });
  });

  it("wrong target", () => {
    const { rep } = cuedRep();
    const r = result(drive(rep, [...reach(centre("t4"), 3330, 3700), { type: "onset", t: 3325 }]));
    expect(r).toMatchObject({ outcome: "wrong", touchedTargetId: "t4", calledTargetId: "t2" });
  });

  it("vision-only touch is lower precision and corrected by visionOffsetMs", () => {
    const { rep } = cuedRep({ visionOffsetMs: 60 });
    const r = result(drive(rep, reach(centre("t2"), 3399, 3900)));
    // The confirming run starts on the first slow frame after arrival.
    expect(r?.source).toBe("vision");
    expect(r?.lowerPrecision).toBe(true);
    expect(r?.touchT).toBe(3432);
    expect(r?.rawMs).toBe(432);
    expect(r?.correctedMs).toBe(372);
  });

  it("visual cues subtract visualOffsetMs; audio cues do not", () => {
    const run = (cueType: "visual" | "audio") => {
      const { rep } = cuedRep({ cueType, visualOffsetMs: 40 });
      return result(drive(rep, [...reach(centre("t2"), 3330, 3700), { type: "onset", t: 3300 }]));
    };
    expect(run("visual")?.correctedMs).toBe(260);
    expect(run("audio")?.correctedMs).toBe(300);
  });

  it("a touch under 100 ms corrected is too early, even if 100 ms or more raw", () => {
    const { rep } = cuedRep({ visualOffsetMs: 40 });
    const r = result(drive(rep, [...reach(centre("t2"), 3130, 3600), { type: "onset", t: 3120 }]));
    expect(r).toMatchObject({ outcome: "tooEarly", rawMs: 120, correctedMs: 80 });
  });

  it("an anticipated tap right at the cue is too early, not a late vision touch", () => {
    const { rep } = cuedRep();
    const r = result(drive(rep, [...reach(centre("t2"), 3040, 3600), { type: "onset", t: 3030 }]));
    expect(r).toMatchObject({ outcome: "tooEarly", source: "audio", rawMs: 30 });
  });

  it("an onset with no hand at a target does not end the rep", () => {
    const { rep } = cuedRep();
    const effects = drive(rep, [
      ...range(3000, 3500).map((t) => both(t)),
      { type: "onset", t: 3200 },
      { type: "tick", t: 3500 },
    ]);
    expect(result(effects)).toBeUndefined();
  });

  it("timeout only after timeout plus the settle window", () => {
    const { rep, effects } = cuedRep();
    // Frames up to 6234, just short of t0 + timeout + 250 ms.
    const mid = drive(
      rep,
      range(3000, 6240).map((t) => both(t)),
    );
    expect(result([...effects, ...mid])).toBeUndefined();
    expect(result(drive(rep, [both(6249)]))).toBeUndefined();
    const r = result(drive(rep, [both(6250)]));
    expect(r).toMatchObject({ outcome: "timeout", t0: 3000, touchedTargetId: null, rawMs: null });
  });

  it("ignores onsets before the cue and every event after the result", () => {
    const rep = new DeskRep(config());
    drive(rep, [{ type: "onset", t: 10 }, ...range(0, 2990).map((t) => both(t))]);
    drive(rep, [
      { type: "tick", t: 3000 },
      { type: "cueShown", t: 3000 },
    ]);
    const effects = drive(rep, [...reach(centre("t2"), 3330, 3700), { type: "onset", t: 3321 }]);
    expect(result(effects)?.touchT).toBe(3321);
    expect(drive(rep, [{ type: "onset", t: 3800 }, { type: "tick", t: 9000 }, both(9033)])).toEqual(
      [],
    );
  });

  it("cueShown before a cue was requested is ignored", () => {
    const rep = new DeskRep(config());
    expect(drive(rep, [{ type: "cueShown", t: 5 }])).toEqual([]);
    drive(
      rep,
      range(0, 4000).map((t) => both(t)),
    );
    expect(rep.done).toBe(false);
  });
});
