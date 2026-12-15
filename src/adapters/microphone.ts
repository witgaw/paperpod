import { ClockMap } from "../core/clockMap";
import type { OnsetVerdict } from "../core/onsetDetector";
import type { TraceOnset } from "../core/trace";
import type { WorkletMessage } from "./onsetWorklet";
import workletUrl from "./onsetWorklet.ts?worker&url";

export interface Microphone {
  sampleRate: number;
  /** Latest noise floor, mean square; NaN until the first report. */
  noiseFloor(): number;
  close(): Promise<void>;
}

/**
 * Creates and resumes the AudioContext. Call it first thing in the Start tap's handler, before
 * any await: iOS Safari only lets audio start inside the gesture itself.
 */
export function unlockAudio(): AudioContext {
  // No sampleRate option: Safari fails to connect a mic stream to a context at another rate.
  const ctx = new AudioContext();
  void ctx.resume().catch(() => {});
  return ctx;
}

/**
 * Feeds the microphone into the onset worklet and reports onsets on the `performance.now()`
 * clock. Context time is mapped to it from `getOutputTimestamp()` readings taken every second.
 * Takes over `ctx` (from `unlockAudio`) and closes it on `close()`.
 */
export async function startMicrophone(
  stream: MediaStream,
  onOnset: (onset: TraceOnset) => void,
  ctx: AudioContext,
): Promise<Microphone> {
  await ctx.resume();
  await ctx.audioWorklet.addModule(workletUrl);
  const clock = new ClockMap();
  const read = () => {
    const ts = ctx.getOutputTimestamp();
    if (ts.contextTime !== undefined && ts.performanceTime !== undefined) {
      clock.add(ts.contextTime, ts.performanceTime);
    }
  };
  read();
  const timer = setInterval(read, 1000);

  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "onset-detector", { numberOfOutputs: 0 });
  let floor = Number.NaN;
  node.port.onmessage = (e: MessageEvent<WorkletMessage>) => {
    const m = e.data;
    if (m.type === "level") {
      floor = m.floor;
      return;
    }
    if (!clock.ready) return;
    onOnset({
      t: clock.toPerf(m.sample / ctx.sampleRate),
      energyRatio: m.energyRatio,
      flux: m.flux,
      floor: m.floor,
      verdict: m.verdict as OnsetVerdict,
    });
  };
  source.connect(node);

  return {
    sampleRate: ctx.sampleRate,
    noiseFloor: () => floor,
    async close() {
      clearInterval(timer);
      source.disconnect();
      node.port.onmessage = null;
      await ctx.close();
    },
  };
}
