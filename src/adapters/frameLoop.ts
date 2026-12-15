import type { LandmarkFrame } from "../core/types";
import type { Landmarker } from "./handLandmarker";

export type FrameClock = "captureTime" | "presentationTime";

export interface FrameLoop {
  stop(): void;
}

/**
 * Runs the landmarker on every new camera frame. Frames are stamped with `captureTime` where
 * the browser provides it, otherwise `presentationTime`; both are on the `performance.now()`
 * clock. Results are stamped with the frame's time, not the time inference finished.
 */
export function startFrameLoop(
  video: HTMLVideoElement,
  landmarker: Landmarker,
  mirror: boolean,
  onFrame: (frame: LandmarkFrame, clock: FrameClock) => void,
): FrameLoop {
  if (!("requestVideoFrameCallback" in video)) {
    throw new Error("This browser does not support requestVideoFrameCallback");
  }
  let handle = 0;
  let stopped = false;
  let last = Number.NEGATIVE_INFINITY;
  const tick = (_now: number, meta: VideoFrameCallbackMetadata) => {
    if (stopped) return;
    const clock: FrameClock = meta.captureTime !== undefined ? "captureTime" : "presentationTime";
    const t = meta.captureTime ?? meta.presentationTime;
    // MediaPipe needs strictly increasing timestamps; a repeated frame is skipped.
    if (t > last) {
      last = t;
      onFrame({ t, hands: landmarker.detect(video, t, mirror) }, clock);
    }
    handle = video.requestVideoFrameCallback(tick);
  };
  handle = video.requestVideoFrameCallback(tick);
  return {
    stop() {
      stopped = true;
      video.cancelVideoFrameCallback(handle);
    },
  };
}
