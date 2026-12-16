import { describe, expect, it } from "vitest";
import { DEFAULT_DESK_TIMING, DeskRep, type RepRecord } from "./deskRep";
import { replayDesk } from "./replay";
import { frame, hand, zone } from "./testHands";
import { parseTrace, type Trace, type TraceHeader, TraceRecorder, traceFrames } from "./trace";
import type { Point } from "./types";

const padL = zone("padL", 0.2, 0.7, 0.1, 0.1, "pad");
const padR = zone("padR", 0.7, 0.7, 0.1, 0.1, "pad");
const targets = [0.1, 0.3, 0.5, 0.7].map((x, i) => zone(`t${i + 1}`, x, 0.4, 0.1, 0.1));
const L = { x: 0.25, y: 0.75 };
const R = { x: 0.75, y: 0.75 };

const header: TraceHeader = {
  version: 1,
  startedAt: "2026-12-15T10:00:00.000Z",
  app: { commit: "test" },
  device: { userAgent: "test" },
  settings: {
    profile: "desk",
    mode: "random",
    reps: 3,
    delayMinMs: 1500,
    delayMaxMs: 4000,
    timeoutMs: 3000,
    cueType: "visual",
    visionOffsetMs: 20,
    visualOffsetMs: 35,
  },
  camera: { width: 1280, height: 720, facing: "user", clock: "presentationTime" },
  audio: { sampleRate: 48000 },
  zones: [...targets, padL, padR],
};

interface PlannedRep {
  called: string;
  touched: string;
  delayMs: number;
  /** Reaction delay after the cue before the hand arrives. */
  reachMs: number;
  /** Audio onset relative to arrival, or null for a silent touch. */
  onsetMs: number | null;
}

/** Runs a scripted session live through DeskRep, recording it, at an uneven ~30 fps. */
function liveSession(plan: PlannedRep[]): { trace: Trace; records: RepRecord[] } {
  const rec = new TraceRecorder(header);
  const records: RepRecord[] = [];
  let t = 1000.37;
  const centre = (id: string): Point => {
    const z = targets.find((x) => x.id === id) as (typeof targets)[number];
    return { x: z.x + 0.05, y: 0.45 };
  };
  plan.forEach((p, index) => {
    const rep = new DeskRep({
      zones: header.zones,
      aspect: 1280 / 720,
      calledTargetId: p.called,
      cueType: "visual",
      delayMs: p.delayMs,
      timeoutMs: 3000,
      visionOffsetMs: 20,
      visualOffsetMs: 35,
      ...DEFAULT_DESK_TIMING,
    });
    rec.repStarted(index, p.called, p.delayMs, t);
    let t0: number | null = null;
    let onsetSent = false;
    for (let guard = 0; guard < 1000 && !rep.done; guard++) {
      t += 33.3 + (guard % 3) * 0.7;
      let right: Point = R;
      if (t0 !== null) {
        const arrive = t0 + p.reachMs;
        const k = Math.max(0, Math.min(1, 1 - (arrive - t) / 130));
        const to = centre(p.touched);
        right = { x: R.x + (to.x - R.x) * k, y: R.y + (to.y - R.y) * k };
        if (p.onsetMs !== null && !onsetSent && t >= arrive + p.onsetMs) {
          onsetSent = true;
          const ot = arrive + p.onsetMs;
          rec.onset({ t: ot, energyRatio: 300, flux: 3, floor: 1e-6, verdict: "accepted" });
          rec.onset({ t: ot + 5, energyRatio: 250, flux: 2, floor: 1e-6, verdict: "refractory" });
          for (const e of rep.step({ type: "onset", t: ot }))
            if (e.type === "result") records.push(e.record);
        }
      }
      const f = frame(t, hand(L), hand(right));
      rec.frame(f);
      for (const e of [
        ...rep.step({ type: "frame", frame: f }),
        ...(rep.done ? [] : rep.step({ type: "tick", t })),
      ]) {
        if (e.type === "showCue") {
          rec.cueRequested(t);
          t0 = t;
          rec.cueShown(t0);
          rep.step({ type: "cueShown", t: t0 });
        }
        if (e.type === "result") {
          records.push(e.record);
          rec.repEnded(e.record);
        }
      }
    }
    // Hands back on the pads before the next rep.
    t += 400;
  });
  return { trace: JSON.parse(JSON.stringify(rec.toJSON())) as Trace, records };
}

const plan: PlannedRep[] = [
  { called: "t2", touched: "t2", delayMs: 2000, reachMs: 340, onsetMs: -6.4 },
  { called: "t3", touched: "t1", delayMs: 1700, reachMs: 410, onsetMs: -3.1 },
  { called: "t4", touched: "t4", delayMs: 2500, reachMs: 380, onsetMs: null },
];

describe("trace round trip", () => {
  const { trace, records } = liveSession(plan);

  it("the live session produced the scripted outcomes", () => {
    expect(records.map((r) => [r.outcome, r.source])).toEqual([
      ["hit", "audio"],
      ["wrong", "audio"],
      ["hit", "vision"],
    ]);
  });

  it("replaying the serialised trace reproduces every rep record", () => {
    const parsed = parseTrace(JSON.stringify(trace));
    const replayed = replayDesk(parsed);
    const recorded = trace.reps.map((r) => r.record);
    expect(replayed).toHaveLength(recorded.length);
    // Times are stored to 0.1 ms, so replayed times may differ by float noise around that.
    const times = ["t0", "touchT", "rawMs", "correctedMs"] as const;
    replayed.forEach((r, i) => {
      const want = recorded[i] as RepRecord;
      expect(r).not.toBeNull();
      const got = r as RepRecord;
      for (const k of times) {
        const [a, b] = [got[k], want[k]];
        expect(a === null ? null : typeof a, k).toBe(b === null ? null : typeof b);
        if (a !== null && b !== null) expect(Math.abs(a - b), k).toBeLessThan(0.15);
      }
      const strip = (x: RepRecord) =>
        Object.fromEntries(
          Object.entries(x).filter(([k]) => !(times as readonly string[]).includes(k)),
        );
      expect(strip(got)).toEqual(strip(want));
    });
  });

  it("rounds coordinates to 4 places and times to 0.1 ms", () => {
    for (const f of trace.frames) {
      expect(f.t * 10).toBeCloseTo(Math.round(f.t * 10), 6);
      for (const h of f.hands)
        for (const v of h.p) expect(v * 1e4).toBeCloseTo(Math.round(v * 1e4), 6);
    }
  });

  it("traceFrames inverts the flat landmark encoding", () => {
    const f = traceFrames(trace)[0];
    expect(f?.hands).toHaveLength(2);
    expect(f?.hands[0]?.landmarks).toHaveLength(21);
    expect(f?.hands[0]?.landmarks[0]).toEqual(L);
  });

  it("stays compact: under 700 bytes per frame with two hands", () => {
    const bytes = JSON.stringify(trace).length;
    expect(bytes / trace.frames.length).toBeLessThan(700);
  });

  it("keeps rejected onsets for tuning", () => {
    expect(trace.onsets.filter((o) => o.verdict === "refractory")).toHaveLength(2);
  });
});

describe("parseTrace rejects malformed files", () => {
  const { trace } = liveSession(plan.slice(0, 1));
  const broken = (mutate: (t: Record<string, unknown> & Trace) => void) => {
    const copy = JSON.parse(JSON.stringify(trace));
    mutate(copy);
    return () => parseTrace(JSON.stringify(copy));
  };

  it("accepts the valid trace", () => {
    expect(() => parseTrace(JSON.stringify(trace))).not.toThrow();
  });

  it.each([
    ["a future version", (t: Trace) => Object.assign(t, { version: 2 }), /version/],
    ["a missing frames array", (t: Trace) => Object.assign(t, { frames: undefined }), /\$\.frames/],
    [
      "a short landmark array",
      (t: Trace) => t.frames[3]?.hands[0]?.p.pop(),
      /frames\[3\]\.hands\[0\]\.p/,
    ],
    [
      "a null coordinate (NaN in JSON)",
      (t: Trace) => {
        const h = t.frames[2]?.hands[1];
        if (h) (h.p as unknown[])[7] = null;
      },
      /p\[7\]/,
    ],
    [
      "frame times going backwards",
      (t: Trace) => {
        const f = t.frames[5];
        if (f) f.t = 0;
      },
      /frames\[5\]\.t/,
    ],
    [
      "an unknown handedness",
      (t: Trace) => {
        const h = t.frames[0]?.hands[0];
        if (h) (h as { h: string }).h = "left";
      },
      /\.h/,
    ],
    [
      "a zone of unknown kind",
      (t: Trace) => {
        const z = t.zones[0];
        if (z) (z as { kind: string }).kind = "button";
      },
      /zones\[0\]\.kind/,
    ],
    [
      "a tap check threshold that is not a number",
      (t: Trace) => Object.assign(t.settings, { minEnergyRatio: "60" }),
      /settings\.minEnergyRatio/,
    ],
  ])("%s", (_label, mutate, message) => {
    expect(broken(mutate as (t: Trace) => void)).toThrow(message);
  });

  it("rejects non-object JSON", () => {
    expect(() => parseTrace("[]")).toThrow(/\$/);
    expect(() => parseTrace("null")).toThrow(/\$/);
    expect(() => parseTrace("not json")).toThrow();
  });
});
