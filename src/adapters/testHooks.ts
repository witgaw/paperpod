import type { Landmarker } from "./handLandmarker";

/**
 * Browser tests replace the hand model and add scripted microphone onsets by defining
 * `window.__paperpodTest` before the app loads (Playwright `addInitScript`). Chromium's fake
 * camera shows no hands, so this is the only way to run a whole session in CI. Never set in
 * normal use; when absent the real adapters run.
 */
export interface TestHooks {
  landmarker?: Landmarker;
  /**
   * Called once a session or the tap check listens for onsets; `emit` takes a time on the
   * performance clock and optionally the loudness (energy ratio, default 100). When set, the
   * real microphone is not started: the fake device's beeps would be timed as hits.
   */
  onsets?: (emit: (t: number, energyRatio?: number) => void) => void;
}

export function testHooks(): TestHooks | undefined {
  return (globalThis as { __paperpodTest?: TestHooks }).__paperpodTest;
}
