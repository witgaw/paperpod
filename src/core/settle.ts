/**
 * Frames arrive after the moment they show: camera pipeline and inference take tens to
 * hundreds of ms, while a frame is stamped with its capture time. A decision about a time
 * window therefore waits until a frame stamped at or after the window's end has arrived, not
 * until the wall clock passes it. If the camera stalls, it waits at most this much longer.
 */
export const FRAME_LAG_FALLBACK_MS = 1000;

/** Whether the frames needed to judge everything up to `windowEnd` are in. */
export function windowCovered(windowEnd: number, lastFrameT: number, now: number): boolean {
  return lastFrameT >= windowEnd || now >= windowEnd + FRAME_LAG_FALLBACK_MS;
}
