import { describe, expect, it } from "vitest";
import { addDeskZone, checkDeskLayout, MIN_ZONE_PX, resizeZones } from "./layout";
import type { Zone } from "./types";

const frame = { width: 1280, height: 720 };
const place = (points: [number, number][], size = 0.12) =>
  points.reduce<Zone[]>((zs, [x, y]) => addDeskZone(zs, { x, y }, size, frame), []);
const arc: [number, number][] = [
  [0.2, 0.45],
  [0.4, 0.4],
  [0.6, 0.4],
  [0.8, 0.45],
  [0.35, 0.8],
  [0.65, 0.8],
];

describe("addDeskZone", () => {
  it("numbers targets in tap order, then adds two pads, then stops", () => {
    const zs = place([...arc, [0.5, 0.1]]);
    expect(zs.map((z) => `${z.kind}:${z.id}`)).toEqual([
      "target:t1",
      "target:t2",
      "target:t3",
      "target:t4",
      "pad:pad1",
      "pad:pad2",
    ]);
  });

  it("centres a square zone on the tap, square in pixels", () => {
    const z = place([[0.5, 0.5]], 0.2)[0] as Zone;
    expect(z.x + z.w / 2).toBeCloseTo(0.5, 12);
    expect(z.y + z.h / 2).toBeCloseTo(0.5, 12);
    expect(z.w * frame.width).toBeCloseTo(z.h * frame.height, 9);
  });

  it("works in a portrait frame too", () => {
    const [z] = [addDeskZone([], { x: 0.5, y: 0.5 }, 0.1, { width: 720, height: 1280 })[0]];
    expect((z?.w ?? 0) * 720).toBeCloseTo((z?.h ?? 0) * 1280, 9);
  });
});

describe("checkDeskLayout", () => {
  it("a full, well spread layout has no issues", () => {
    expect(checkDeskLayout(place(arc), frame)).toEqual([]);
  });

  it("reports an incomplete layout with counts", () => {
    expect(checkDeskLayout(place(arc.slice(0, 5)), frame)).toContainEqual({
      kind: "incomplete",
      targets: 4,
      pads: 1,
    });
  });

  it("reports a zone hanging off the frame edge", () => {
    const zs = place([[0.01, 0.45], ...arc.slice(1)]);
    expect(checkDeskLayout(zs, frame)).toContainEqual({ kind: "outOfFrame", zoneId: "t1" });
  });

  it("reports zones smaller than the minimum on either side", () => {
    const size = (MIN_ZONE_PX - 1) / frame.height;
    const issues = checkDeskLayout(place(arc, size), frame);
    expect(issues.filter((i) => i.kind === "tooSmall")).toHaveLength(6);
    const ok = checkDeskLayout(place(arc, MIN_ZONE_PX / frame.height), frame);
    expect(ok.filter((i) => i.kind === "tooSmall")).toEqual([]);
  });

  it("reports a pad overlapping a target", () => {
    const zs = place([...arc.slice(0, 4), [0.42, 0.45], [0.65, 0.8]]);
    expect(checkDeskLayout(zs, frame)).toContainEqual({ kind: "overlap", a: "t2", b: "pad1" });
  });

  it("zones that only touch do not overlap", () => {
    const w = (0.12 * frame.height) / frame.width;
    const zs = place([[0.3, 0.45], [0.3 + w, 0.45], ...arc.slice(2)]);
    expect(checkDeskLayout(zs, frame).filter((i) => i.kind === "overlap")).toEqual([]);
  });
});

describe("resizeZones", () => {
  it("keeps centres and ids", () => {
    const zs = place(arc, 0.1);
    const big = resizeZones(zs, 0.2, frame);
    big.forEach((z, i) => {
      const o = zs[i] as Zone;
      expect(z.id).toBe(o.id);
      expect(z.x + z.w / 2).toBeCloseTo(o.x + o.w / 2, 12);
      expect(z.h).toBe(0.2);
    });
  });
});
