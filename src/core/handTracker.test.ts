import { describe, expect, it } from "vitest";
import { DEFAULT_TRACKER_CONFIG, HandTracker } from "./handTracker";
import { frame, hand } from "./testHands";

const tracker = () => new HandTracker({ ...DEFAULT_TRACKER_CONFIG, aspect: 2 });

describe("HandTracker", () => {
  it("gives a new hand no speed, then speed in frame heights per second", () => {
    const tr = tracker();
    const [a] = tr.update(frame(0, hand({ x: 0.5, y: 0.5 }))) ?? [];
    expect(a?.speeds).toBeNull();
    // 0.05 in x at aspect 2 is 0.1 frame heights, over 50 ms: 2 heights/s.
    const [b] = tr.update(frame(50, hand({ x: 0.55, y: 0.5 }))) ?? [];
    expect(b?.id).toBe(a?.id);
    for (const s of b?.speeds ?? []) expect(s).toBeCloseTo(2, 9);
  });

  it("keeps ids with positions when the landmarker swaps hand order", () => {
    const tr = tracker();
    const left = { x: 0.2, y: 0.5 };
    const right = { x: 0.8, y: 0.5 };
    const first = tr.update(frame(0, hand(left), hand(right))) ?? [];
    const second = tr.update(frame(33, hand(right), hand(left))) ?? [];
    expect(second[0]?.id).toBe(first[1]?.id);
    expect(second[1]?.id).toBe(first[0]?.id);
  });

  it("ignores the handedness label when matching", () => {
    const tr = tracker();
    const [a] = tr.update(frame(0, hand({ x: 0.3, y: 0.5 }, undefined, "Left"))) ?? [];
    const [b] = tr.update(frame(33, hand({ x: 0.3, y: 0.5 }, undefined, "Right"))) ?? [];
    expect(b?.id).toBe(a?.id);
  });

  it("starts a new track after a jump larger than maxJump", () => {
    const tr = tracker();
    const [a] = tr.update(frame(0, hand({ x: 0.1, y: 0.5 }))) ?? [];
    const [b] = tr.update(frame(33, hand({ x: 0.9, y: 0.5 }))) ?? [];
    expect(b?.id).not.toBe(a?.id);
    expect(b?.speeds).toBeNull();
  });

  it("bridges a short dropout but not a long one", () => {
    const tr = tracker();
    const p = { x: 0.5, y: 0.5 };
    const [a] = tr.update(frame(0, hand(p))) ?? [];
    tr.update(frame(100, ...[]));
    const [b] = tr.update(frame(200, hand(p))) ?? [];
    expect(b?.id).toBe(a?.id);
    tr.update(frame(300));
    const [c] = tr.update(frame(600, hand(p))) ?? [];
    expect(c?.id).not.toBe(a?.id);
  });

  it("two hands cannot claim the same track", () => {
    const tr = tracker();
    const [a] = tr.update(frame(0, hand({ x: 0.5, y: 0.5 }))) ?? [];
    const next = tr.update(frame(33, hand({ x: 0.51, y: 0.5 }), hand({ x: 0.52, y: 0.5 }))) ?? [];
    expect(next.map((h) => h.id).filter((id) => id === a?.id)).toHaveLength(1);
    expect(next[0]?.id).toBe(a?.id);
  });

  it.each([
    ["equal", 0],
    ["earlier", -10],
    ["NaN", Number.NaN],
  ])("rejects a frame with an %s timestamp", (_label, t) => {
    const tr = tracker();
    tr.update(frame(0, hand({ x: 0.5, y: 0.5 })));
    expect(tr.update(frame(t, hand({ x: 0.5, y: 0.5 })))).toBeNull();
  });

  it("palmAt returns the latest sample at or before t", () => {
    const tr = tracker();
    const [a] = tr.update(frame(0, hand({ x: 0.1, y: 0.5 }))) ?? [];
    tr.update(frame(50, hand({ x: 0.2, y: 0.5 })));
    tr.update(frame(100, hand({ x: 0.3, y: 0.5 })));
    const id = a?.id ?? -1;
    expect(tr.palmAt(id, 75)?.x).toBeCloseTo(0.2, 12);
    expect(tr.palmAt(id, 100)?.x).toBeCloseTo(0.3, 12);
    expect(tr.palmAt(id, -1)).toBeUndefined();
    expect(tr.palmAt(999, 100)).toBeUndefined();
  });
});
