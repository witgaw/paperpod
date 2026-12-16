import {
  DEFAULT_LAPTOP_TIMING,
  LAPTOP_TARGETS,
  LaptopRep,
  laptopTargetId,
  parseLaptopTargetId,
} from "./laptopRep";
import { SessionRunner } from "./sessionRunner";
import type { TraceHeader } from "./trace";

export interface LaptopSessionConfig {
  reps: number;
  targetSet: "simple" | "cross";
  delayMinMs: number;
  delayMaxMs: number;
  timeoutMs: number;
  visionOffsetMs: number;
  visualOffsetMs: number;
  /** Pause between a rep's result and the next rep, so the feedback can be read. */
  pauseMs: number;
  seed: number;
  /** Frame width / height. */
  aspect: number;
  /** Onsets quieter than this energy ratio are ignored (from the tap check). */
  minEnergyRatio?: number;
}

/** A session of Laptop reps; cues are target ids like "right>left" (see `laptopTargetId`). */
export class LaptopSession extends SessionRunner {
  constructor(config: LaptopSessionConfig, header: TraceHeader) {
    super({ ...config, targetIds: LAPTOP_TARGETS[config.targetSet] }, header, (planned) => {
      const { hand, side } = parseLaptopTargetId(planned.calledTargetId);
      const rep = new LaptopRep({
        aspect: config.aspect,
        calledHand: hand,
        calledSide: side,
        cueType: "visual",
        delayMs: planned.delayMs,
        timeoutMs: config.timeoutMs,
        visionOffsetMs: config.visionOffsetMs,
        visualOffsetMs: config.visualOffsetMs,
        ...DEFAULT_LAPTOP_TIMING,
      });
      return {
        step: (e) =>
          rep
            .step(e)
            .map((fx) =>
              fx.type === "showCue"
                ? { type: "showCue" as const, targetId: laptopTargetId(fx.hand, fx.side) }
                : fx.type === "armed"
                  ? { type: "armed" as const }
                  : fx.type === "disarmed"
                    ? { type: "disarmed" as const }
                    : fx,
            ),
      };
    });
  }
}
