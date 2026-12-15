/// <reference lib="webworker" />
import { DEFAULT_ONSET_CONFIG, OnsetDetector } from "../core/onsetDetector";

// AudioWorkletGlobalScope members; not in TypeScript's DOM or worker libs.
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

export type WorkletMessage =
  | {
      type: "onset";
      /** Absolute sample index on the audio context's clock. */
      sample: number;
      energyRatio: number;
      flux: number;
      floor: number;
      verdict: string;
    }
  | { type: "level"; floor: number };

/** Runs the onset detector on the raw microphone signal, off the main thread. */
class OnsetProcessor extends AudioWorkletProcessor {
  private readonly detector = new OnsetDetector({ ...DEFAULT_ONSET_CONFIG, sampleRate });
  private startFrame: number | null = null;
  private lastLevel = 0;

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    // The detector counts samples from its first block; anchor that to the context clock.
    this.startFrame ??= currentFrame;
    for (const c of this.detector.process(channel)) {
      const msg: WorkletMessage = { type: "onset", ...c, sample: c.sample + this.startFrame };
      this.port.postMessage(msg);
    }
    if (currentFrame - this.lastLevel >= sampleRate / 4) {
      this.lastLevel = currentFrame;
      const msg: WorkletMessage = { type: "level", floor: this.detector.noiseFloor };
      this.port.postMessage(msg);
    }
    return true;
  }
}

registerProcessor("onset-detector", OnsetProcessor);
