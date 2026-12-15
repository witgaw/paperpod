/**
 * A point in normalised screen space: x and y in [0, 1], origin top left, as the player sees
 * the preview. For the front camera the preview is mirrored, so adapters mirror landmarks
 * before they reach the core.
 */
export interface Point {
  x: number;
  y: number;
}

export type Handedness = "Left" | "Right";

/** One hand from the landmarker: 21 landmarks in MediaPipe order. */
export interface HandObservation {
  landmarks: readonly Point[];
  handedness: Handedness;
  score: number;
}

/** Landmarker result for one camera frame. `t` is the frame timestamp in ms on the `performance.now()` clock. */
export interface LandmarkFrame {
  t: number;
  hands: readonly HandObservation[];
}

export type ZoneKind = "target" | "pad";

/** Axis-aligned rectangle in normalised screen space. */
export interface Zone {
  id: string;
  kind: ZoneKind;
  x: number;
  y: number;
  w: number;
  h: number;
}
