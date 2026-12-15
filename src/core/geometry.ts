import type { Point, Zone } from "./types";

export const LANDMARK_COUNT = 21;
const FINGERTIPS = [4, 8, 12, 16, 20] as const;
const PALM = [0, 5, 9, 13, 17] as const;

/** Index of the palm centre in the array returned by `contactPoints`; fingertips come first. */
export const PALM_CONTACT = FINGERTIPS.length;

function checkLandmarks(landmarks: readonly Point[]): void {
  if (landmarks.length !== LANDMARK_COUNT) {
    throw new Error(`Expected ${LANDMARK_COUNT} hand landmarks, got ${landmarks.length}`);
  }
}

/** Mean of the wrist and the four finger bases: where a slap lands. */
export function palmCentre(landmarks: readonly Point[]): Point {
  checkLandmarks(landmarks);
  let x = 0;
  let y = 0;
  for (const i of PALM) {
    const p = landmarks[i] as Point;
    x += p.x;
    y += p.y;
  }
  return { x: x / PALM.length, y: y / PALM.length };
}

/** The six points that can touch a target: five fingertips, then the palm centre. */
export function contactPoints(landmarks: readonly Point[]): Point[] {
  checkLandmarks(landmarks);
  return [...FINGERTIPS.map((i) => landmarks[i] as Point), palmCentre(landmarks)];
}

export function mirrorX(p: Point): Point {
  return { x: 1 - p.x, y: p.y };
}

/** Whether `p` is inside `zone` grown by `margin` (normalised units) on every side. Edges count as inside. */
export function inZone(zone: Zone, p: Point, margin = 0): boolean {
  return (
    p.x >= zone.x - margin &&
    p.x <= zone.x + zone.w + margin &&
    p.y >= zone.y - margin &&
    p.y <= zone.y + zone.h + margin
  );
}

export function zoneCentre(zone: Zone): Point {
  return { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
}

/** Whether two zones share any area. Zones that only touch along an edge do not overlap. */
export function zonesOverlap(a: Zone, b: Zone): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Distance in frame heights. Normalised x spans the frame width, so it is scaled by the
 * aspect ratio (width / height) to make both axes the same unit.
 */
export function distance(a: Point, b: Point, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}
