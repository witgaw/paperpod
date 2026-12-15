import { zonesOverlap } from "./geometry";
import type { Point, Zone } from "./types";

export const DESK_TARGETS = 4;
export const DESK_PADS = 2;

/** Smallest zone side in camera pixels that the setup check accepts (the brief's 40x40 px). */
export const MIN_ZONE_PX = 40;

export interface FrameSize {
  width: number;
  height: number;
}

/**
 * Adds a zone centred on a tap. Desk calibration places the targets first, in the order of
 * their numbers, then the two pads. `size` is the zone's side as a fraction of the frame
 * height, so zones stay square on screen. Returns the zones unchanged once the layout is full.
 */
export function addDeskZone(
  zones: readonly Zone[],
  at: Point,
  size: number,
  frame: FrameSize,
): Zone[] {
  const targets = zones.filter((z) => z.kind === "target").length;
  const pads = zones.filter((z) => z.kind === "pad").length;
  if (targets >= DESK_TARGETS && pads >= DESK_PADS) return [...zones];
  const kind = targets < DESK_TARGETS ? "target" : "pad";
  const w = (size * frame.height) / frame.width;
  const zone: Zone = {
    id: kind === "target" ? `t${targets + 1}` : `pad${pads + 1}`,
    kind,
    x: at.x - w / 2,
    y: at.y - size / 2,
    w,
    h: size,
  };
  return [...zones, zone];
}

/** Grows or shrinks every zone around its centre; `size` as in `addDeskZone`. */
export function resizeZones(zones: readonly Zone[], size: number, frame: FrameSize): Zone[] {
  const w = (size * frame.height) / frame.width;
  return zones.map((z) => ({
    ...z,
    x: z.x + z.w / 2 - w / 2,
    y: z.y + z.h / 2 - size / 2,
    w,
    h: size,
  }));
}

/** What the setup check found; the layout can be used only without errors. */
export type LayoutIssue =
  | { kind: "incomplete"; targets: number; pads: number }
  | { kind: "outOfFrame"; zoneId: string }
  | { kind: "tooSmall"; zoneId: string; px: number }
  | { kind: "overlap"; a: string; b: string };

export function checkDeskLayout(zones: readonly Zone[], frame: FrameSize): LayoutIssue[] {
  const issues: LayoutIssue[] = [];
  const targets = zones.filter((z) => z.kind === "target").length;
  const pads = zones.filter((z) => z.kind === "pad").length;
  if (targets !== DESK_TARGETS || pads !== DESK_PADS)
    issues.push({ kind: "incomplete", targets, pads });
  for (const z of zones) {
    if (z.x < 0 || z.y < 0 || z.x + z.w > 1 || z.y + z.h > 1)
      issues.push({ kind: "outOfFrame", zoneId: z.id });
    const px = Math.min(z.w * frame.width, z.h * frame.height);
    if (px < MIN_ZONE_PX) issues.push({ kind: "tooSmall", zoneId: z.id, px: Math.round(px) });
  }
  // Overlapping zones make the touched target ambiguous; a pad over a target would also hide
  // touches behind the pad priority rule.
  zones.forEach((a, i) => {
    for (const b of zones.slice(i + 1))
      if (zonesOverlap(a, b)) issues.push({ kind: "overlap", a: a.id, b: b.id });
  });
  return issues;
}
