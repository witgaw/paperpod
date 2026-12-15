import { describe, expect, it } from "vitest";
import {
  contactPoints,
  distance,
  inZone,
  mirrorX,
  PALM_CONTACT,
  palmCentre,
  zonesOverlap,
} from "./geometry";
import { zone } from "./testHands";
import type { Point } from "./types";

const landmarks = (f: (i: number) => Point) => Array.from({ length: 21 }, (_, i) => f(i));

describe("contact points", () => {
  it("are the five fingertips then the palm centre", () => {
    const pts = contactPoints(landmarks((i) => ({ x: i / 100, y: 0 })));
    const expected = [0.04, 0.08, 0.12, 0.16, 0.2, (0 + 5 + 9 + 13 + 17) / 500];
    for (const [i, p] of pts.entries()) expect(p.x).toBeCloseTo(expected[i] as number, 12);
    expect(PALM_CONTACT).toBe(5);
  });

  it("palm centre ignores fingertips entirely", () => {
    const a = palmCentre(
      landmarks((i) => ({ x: [4, 8, 12, 16, 20].includes(i) ? 0.9 : 0.1, y: 0.5 })),
    );
    expect(a.x).toBeCloseTo(0.1, 12);
  });

  it.each([0, 20, 22])("reject %i landmarks", (n) => {
    const l = Array.from({ length: n }, () => ({ x: 0, y: 0 }));
    expect(() => contactPoints(l)).toThrow(/21/);
    expect(() => palmCentre(l)).toThrow(/21/);
  });
});

describe("inZone", () => {
  const z = zone("a", 0.2, 0.3, 0.1, 0.1);

  it("counts edges and corners as inside", () => {
    expect(inZone(z, { x: 0.2, y: 0.3 })).toBe(true);
    expect(inZone(z, { x: 0.3, y: 0.4 })).toBe(true);
  });

  it("excludes points just outside unless the margin covers them", () => {
    const p = { x: 0.31, y: 0.35 };
    expect(inZone(z, p)).toBe(false);
    expect(inZone(z, p, 0.009)).toBe(false);
    expect(inZone(z, p, 0.011)).toBe(true);
  });

  it("treats NaN coordinates as outside", () => {
    expect(inZone(z, { x: Number.NaN, y: 0.35 })).toBe(false);
    expect(inZone(z, { x: 0.25, y: Number.NaN }, 1)).toBe(false);
  });

  it("a negative margin shrinks the zone", () => {
    expect(inZone(z, { x: 0.205, y: 0.35 }, -0.01)).toBe(false);
  });
});

describe("zonesOverlap", () => {
  it("is symmetric and needs shared area", () => {
    const a = zone("a", 0, 0, 0.2, 0.2);
    const b = zone("b", 0.1, 0.1, 0.2, 0.2);
    const edge = zone("c", 0.2, 0, 0.2, 0.2);
    const inside = zone("d", 0.05, 0.05, 0.01, 0.01);
    expect(zonesOverlap(a, b)).toBe(true);
    expect(zonesOverlap(b, a)).toBe(true);
    expect(zonesOverlap(a, edge)).toBe(false);
    expect(zonesOverlap(a, inside)).toBe(true);
    expect(zonesOverlap(inside, a)).toBe(true);
  });
});

describe("distance", () => {
  it("measures in frame heights, scaling x by aspect", () => {
    expect(distance({ x: 0, y: 0 }, { x: 0.5, y: 0 }, 16 / 9)).toBeCloseTo(8 / 9, 12);
    expect(distance({ x: 0, y: 0 }, { x: 0, y: 0.5 }, 16 / 9)).toBeCloseTo(0.5, 12);
  });

  it("mirrorX is an involution", () => {
    const p = { x: 0.3, y: 0.7 };
    expect(mirrorX(mirrorX(p)).x).toBeCloseTo(p.x, 12);
    expect(mirrorX(p).x).toBeCloseTo(0.7, 12);
  });
});
