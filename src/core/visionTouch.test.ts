import { describe, expect, it } from "vitest";
import { frame, hand, zone } from "./testHands";
import type { LandmarkFrame, Point } from "./types";
import { DEFAULT_VISION_CONFIG, type VisionFrame, VisionTouchDetector } from "./visionTouch";

const ASPECT = 16 / 9;
const target = zone("t1", 0.4, 0.4, 0.1, 0.1);
const other = zone("t2", 0.52, 0.4, 0.1, 0.1);
const pad = zone("padL", 0.4, 0.2, 0.1, 0.1, "pad");
const inTarget = { x: 0.45, y: 0.45 };

function run(frames: LandmarkFrame[], zones = [target, other, pad]): VisionFrame[] {
  const d = new VisionTouchDetector(zones, ASPECT);
  return frames.map((f) => d.push(f)).filter((r): r is VisionFrame => r !== null);
}
const touches = (out: VisionFrame[]) => out.flatMap((o) => o.touches);
const still = (p: Point, ts: number[], tips?: Point) => ts.map((t) => frame(t, hand(p, tips)));

describe("VisionTouchDetector", () => {
  it("confirms a touch on the second slow frame, stamped with the first", () => {
    // A hand's first frame has no speed, so the run starts on its second frame.
    const out = run(still(inTarget, [0, 33, 66]));
    expect(touches(out)).toEqual([{ t: 33, zoneId: "t1", trackId: 1 }]);
  });

  it("does not confirm on a single slow frame", () => {
    expect(touches(run(still(inTarget, [0, 33])))).toEqual([]);
  });

  it("emits one touch per stay, however long", () => {
    const ts = Array.from({ length: 30 }, (_, i) => i * 33);
    expect(touches(run(still(inTarget, ts)))).toHaveLength(1);
  });

  it("a fast swipe through the zone is not a touch", () => {
    const xs = [0.3, 0.42, 0.48, 0.6, 0.7];
    const out = run(
      xs.map((x, i) => frame(i * 33, hand({ x, y: 0.45 }))),
      [target],
    );
    expect(out.some((o) => o.contacts.length > 0)).toBe(true);
    expect(touches(out)).toEqual([]);
  });

  it("decelerating into the zone is a touch from the first slow frame", () => {
    const pts = [0.2, 0.3, 0.44, 0.445, 0.445, 0.445];
    const out = run(
      pts.map((x, i) => frame(i * 33, hand({ x, y: 0.45 }))),
      [target],
    );
    // Frame 2 arrives at 0.14 * 16/9 / 0.033 s, far above threshold; frame 3 is slow.
    expect(touches(out)).toEqual([{ t: 99, zoneId: "t1", trackId: 1 }]);
  });

  it("a missing frame breaks the run of consecutive frames", () => {
    const frames = [
      frame(0, hand(inTarget)),
      frame(33, hand(inTarget)),
      frame(66),
      frame(99, hand(inTarget)),
      frame(132, hand(inTarget)),
    ];
    expect(touches(run(frames))).toEqual([{ t: 99, zoneId: "t1", trackId: 1 }]);
  });

  it("leaving and returning gives a second touch", () => {
    const away = { x: 0.1, y: 0.9 };
    const frames = [
      ...still(inTarget, [0, 33, 66]),
      ...still(away, [99, 200, 300, 400]),
      ...still(inTarget, [433, 466, 499]),
    ];
    // Away long enough for the first track to expire, so the return is a new track.
    expect(touches(run(frames)).map((t) => t.t)).toEqual([33, 466]);
  });

  it("returning to a target within the dropout gap resumes the old track", () => {
    const away = { x: 0.1, y: 0.9 };
    const frames = [
      ...still(inTarget, [0, 33, 66]),
      ...still(away, [99]),
      ...still(inTarget, [132, 165]),
    ];
    // The old track (last seen at 66) is still alive and the hand is where it left it.
    expect(touches(run(frames)).map((t) => t.t)).toEqual([33, 132]);
  });

  it("a fingertip alone in the zone counts", () => {
    const out = run(still({ x: 0.45, y: 0.65 }, [0, 33, 66], inTarget), [target]);
    expect(touches(out)).toHaveLength(1);
  });

  it("the zone margin is honoured on both sides of its edge", () => {
    const m = DEFAULT_VISION_CONFIG.margin;
    const justIn = { x: 0.5 + m * 0.9, y: 0.45 };
    const justOut = { x: 0.5 + m * 1.1, y: 0.45 };
    expect(touches(run(still(justIn, [0, 33, 66]), [target]))).toHaveLength(1);
    expect(touches(run(still(justOut, [0, 33, 66]), [target]))).toHaveLength(0);
  });

  describe("pads take priority", () => {
    it("a hand on its pad with fingertips reaching into a target zone is not in the target", () => {
      const out = run(still({ x: 0.45, y: 0.25 }, [0, 33, 66, 99], inTarget));
      expect(out.every((o) => o.contacts.length === 0)).toBe(true);
      expect(touches(out)).toEqual([]);
    });

    it("the pad margin absorbs palm jitter at the pad edge", () => {
      const m = DEFAULT_VISION_CONFIG.margin;
      const jitter = [0.3 + m * 0.5, 0.3, 0.3 + m * 0.9, 0.3 + m * 0.2];
      const frames = jitter.map((y, i) => frame(i * 33, hand({ x: 0.45, y }, inTarget)));
      expect(touches(run(frames))).toEqual([]);
    });

    it("the first frame off the pad cannot start a touch, even with a still fingertip", () => {
      const frames = [
        ...still({ x: 0.45, y: 0.25 }, [0, 33], inTarget),
        ...still(inTarget, [66, 99, 132]),
      ];
      expect(touches(run(frames))).toEqual([{ t: 99, zoneId: "t1", trackId: 1 }]);
    });
  });

  describe("a hand in two zones at once", () => {
    const boundary = { x: 0.51, y: 0.45 };
    const split = (from: Point) => {
      const tips = { x: 0.53, y: 0.45 };
      const path = [
        from,
        { x: (from.x + boundary.x) / 2, y: from.y },
        boundary,
        boundary,
        boundary,
      ];
      return path.map((p, i) => frame(i * 50, hand(p, i >= 2 ? tips : p)));
    };

    it("goes to the zone the hand was moving toward, from the left", () => {
      const out = run(split({ x: 0.3, y: 0.45 }), [target, other]);
      // Coming from the left the hand passes over t1 on its way to t2.
      expect(touches(out).map((t) => t.zoneId)).toEqual(["t2"]);
    });

    it("goes to the zone the hand was moving toward, from the right", () => {
      const out = run(
        [0.9, 0.7, 0.51, 0.51, 0.51].map((x, i) =>
          frame(i * 50, hand({ x, y: 0.45 }, i >= 2 ? { x: 0.49, y: 0.45 } : { x, y: 0.45 })),
        ),
        [target, other],
      );
      expect(touches(out).map((t) => t.zoneId)).toEqual(["t1"]);
    });

    it("a resting hand keeps its zone instead of flipping on ties", () => {
      // Arrives from the right into t1, then rests where its points sit in both zones equally.
      const both = { x: 0.51, y: 0.45 };
      const frames = [0.7, 0.6, 0.51, 0.51, 0.51, 0.51].map((x, i) =>
        frame(i * 50, hand({ x, y: 0.45 }, i >= 2 ? both : { x, y: 0.45 })),
      );
      const out = run(frames, [other, target]);
      const zones = out.flatMap((o) => o.contacts.map((c) => c.zoneId));
      expect(new Set(zones.slice(2))).toEqual(new Set(["t1"]));
    });

    it("without motion or history, the zone holding more contact points wins", () => {
      // Palm in the gap between zones but within both margins; fingertips in t2.
      const out = run(still({ x: 0.51, y: 0.45 }, [0, 33, 66], { x: 0.55, y: 0.45 }), [
        target,
        other,
      ]);
      expect(touches(out).map((t) => t.zoneId)).toEqual(["t2"]);
    });
  });

  it("tracks two hands independently", () => {
    const a = { x: 0.45, y: 0.45 };
    const b = { x: 0.57, y: 0.45 };
    const frames = [0, 33, 66].map((t) => frame(t, hand(a), hand(b)));
    const got = touches(run(frames, [target, other]));
    expect(got.map((t) => t.zoneId).sort()).toEqual(["t1", "t2"]);
    expect(new Set(got.map((t) => t.trackId)).size).toBe(2);
  });

  it("drops frames that are not newer than the last", () => {
    const d = new VisionTouchDetector([target], ASPECT);
    expect(d.push(frame(10, hand(inTarget)))).not.toBeNull();
    expect(d.push(frame(10, hand(inTarget)))).toBeNull();
    expect(d.push(frame(5, hand(inTarget)))).toBeNull();
  });
});
