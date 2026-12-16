import { DEFAULT_DESK_TIMING, type DeskEvent, DeskRep, type RepRecord } from "./deskRep";
import { countsAsHit } from "./sensitivity";
import { type Trace, traceFrames } from "./trace";

/**
 * Replays a Desk trace through `DeskRep`, rep by rep, using the recorded called targets,
 * delays and cue times, and returns the records the core produces now. Comparing them with
 * the recorded ones turns a device trace into a regression test.
 */
export function replayDesk(
  trace: Trace,
  overrides: Partial<typeof DEFAULT_DESK_TIMING> = {},
): (RepRecord | null)[] {
  const frames = traceFrames(trace);
  const onsets = trace.onsets.filter((o) => countsAsHit(o, trace.settings.minEnergyRatio));
  const { width, height } = trace.camera;
  const results: (RepRecord | null)[] = [];

  const lastT = Math.max(
    ...trace.frames.map((f) => f.t),
    ...trace.onsets.map((o) => o.t),
    Number.NEGATIVE_INFINITY,
  );

  trace.reps.forEach((rep, i) => {
    const next = trace.reps[i + 1]?.startT;
    const end = next ?? lastT;
    const inRep = (t: number) => t >= rep.startT && (next === undefined ? t <= end : t < end);
    const desk = new DeskRep({
      zones: trace.zones,
      aspect: width / height,
      calledTargetId: rep.calledTargetId,
      cueType: trace.settings.cueType,
      delayMs: rep.delayMs,
      timeoutMs: trace.settings.timeoutMs,
      visionOffsetMs: trace.settings.visionOffsetMs,
      visualOffsetMs: trace.settings.visualOffsetMs,
      ...DEFAULT_DESK_TIMING,
      ...overrides,
    });
    const events: DeskEvent[] = [
      ...frames.filter((f) => inRep(f.t)).map((frame): DeskEvent => ({ type: "frame", frame })),
      ...onsets.filter((o) => inRep(o.t)).map((o): DeskEvent => ({ type: "onset", t: o.t })),
    ];
    if (rep.cueRequestedT !== null) events.push({ type: "tick", t: rep.cueRequestedT });
    if (rep.t0 !== null) events.push({ type: "cueShown", t: rep.t0 });
    const at = (e: DeskEvent) => (e.type === "frame" ? e.frame.t : e.t);
    // At equal times the cue request precedes cueShown, and both precede frames at that time.
    const rank = (e: DeskEvent) => (e.type === "tick" ? 0 : e.type === "cueShown" ? 1 : 2);
    events.sort((a, b) => at(a) - at(b) || rank(a) - rank(b));

    let record: RepRecord | null = null;
    for (const e of events) {
      for (const effect of desk.step(e)) if (effect.type === "result") record = effect.record;
      if (record) break;
    }
    if (!record) {
      for (const effect of desk.step({ type: "tick", t: end }))
        if (effect.type === "result") record = effect.record;
    }
    results.push(record);
  });
  return results;
}
