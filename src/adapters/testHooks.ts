import type { Landmarker } from "./handLandmarker";

/**
 * Browser tests replace the hand model and add scripted microphone onsets by defining
 * `window.__paperpodTest` before the app loads (Playwright `addInitScript`). Chromium's fake
 * camera shows no hands, so this is the only way to run a whole session in CI. Never set in
 * normal use; when absent the real adapters run.
 */
export interface TestHooks {
  landmarker?: Landmarker;
  /** Called once a session listens for onsets; `emit` takes a time on the performance clock. */
  onsets?: (emit: (t: number) => void) => void;
}

export function testHooks(): TestHooks | undefined {
  return (globalThis as { __paperpodTest?: TestHooks }).__paperpodTest;
}
