import { contactPoints } from "../core/geometry";
import type { HandObservation } from "../core/types";

/** Landmarks as small dots and the contact points (fingertips, palm centre) as large ones. */
export function drawHands(
  ctx: CanvasRenderingContext2D,
  hands: readonly HandObservation[],
  w: number,
  h: number,
): void {
  const r = Math.max(7, h / 100);
  for (const hand of hands) {
    ctx.fillStyle = "#7fd1ff";
    for (const p of hand.landmarks)
      ctx.fillRect(p.x * w - r / 3, p.y * h - r / 3, r / 1.5, r / 1.5);
    ctx.fillStyle = "#ffd23f";
    for (const p of contactPoints(hand.landmarks)) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, r, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}
