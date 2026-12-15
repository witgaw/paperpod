import type { HandObservation, LandmarkFrame, Point, Zone } from "./types";

const FINGERTIPS = new Set([4, 8, 12, 16, 20]);

/** A synthetic hand: palm landmarks at `palm`, all five fingertips at `tips` (default: the palm). */
export function hand(
  palm: Point,
  tips: Point = palm,
  handedness: "Left" | "Right" = "Right",
): HandObservation {
  const landmarks = Array.from({ length: 21 }, (_, i) => (FINGERTIPS.has(i) ? tips : palm));
  return { landmarks, handedness, score: 0.9 };
}

export function frame(t: number, ...hands: HandObservation[]): LandmarkFrame {
  return { t, hands };
}

export function zone(
  id: string,
  x: number,
  y: number,
  w = 0.1,
  h = 0.1,
  kind: Zone["kind"] = "target",
): Zone {
  return { id, kind, x, y, w, h };
}
