import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { HandObservation } from "../core/types";
import { testHooks } from "./testHooks";

export type Delegate = "GPU" | "CPU";

export interface Landmarker {
  delegate: Delegate;
  /** Detects hands in the current video frame. `mirror` flips x into selfie screen space. */
  detect(video: HTMLVideoElement, t: number, mirror: boolean): HandObservation[];
  close(): void;
}

/** Loads the self-hosted model and WASM runtime; tries the GPU delegate, then the CPU. */
export async function createLandmarker(): Promise<Landmarker> {
  const fake = testHooks()?.landmarker;
  if (fake) return fake;
  const base = import.meta.env.BASE_URL;
  const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
  let lastError: unknown;
  for (const delegate of ["GPU", "CPU"] as const) {
    try {
      const lm = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}models/hand_landmarker.task`, delegate },
        runningMode: "VIDEO",
        numHands: 2,
      });
      return {
        delegate,
        detect(video, t, mirror) {
          const r = lm.detectForVideo(video, t);
          return r.landmarks.map((points, i) => {
            const category = r.handedness[i]?.[0];
            const label = category?.categoryName === "Left" ? "Left" : "Right";
            return {
              landmarks: points.map((p) => ({ x: mirror ? 1 - p.x : p.x, y: p.y })),
              handedness: label,
              score: category?.score ?? 0,
            };
          });
        },
        close: () => lm.close(),
      };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
