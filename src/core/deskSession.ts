import { DEFAULT_DESK_TIMING, DeskRep } from "./deskRep";
import { SessionRunner } from "./sessionRunner";
import type { TraceHeader } from "./trace";
import type { Zone } from "./types";

export interface DeskSessionConfig {
  reps: number;
  zones: readonly Zone[];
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

/** A session of Desk reps over the calibrated target zones, Random mode with visual cues. */
export class DeskSession extends SessionRunner {
  constructor(config: DeskSessionConfig, header: TraceHeader) {
    const targetIds = config.zones.filter((z) => z.kind === "target").map((z) => z.id);
    super({ ...config, targetIds }, header, (planned) => {
      const rep = new DeskRep({
        zones: config.zones,
        aspect: config.aspect,
        calledTargetId: planned.calledTargetId,
        cueType: "visual",
        delayMs: planned.delayMs,
        timeoutMs: config.timeoutMs,
        visionOffsetMs: config.visionOffsetMs,
        visualOffsetMs: config.visualOffsetMs,
        ...DEFAULT_DESK_TIMING,
      });
      return {
        step: (e) =>
          rep
            .step(e)
            .map((fx) =>
              fx.type === "armed"
                ? { type: "armed" as const }
                : fx.type === "disarmed"
                  ? { type: "disarmed" as const }
                  : fx,
            ),
      };
    });
  }
}
