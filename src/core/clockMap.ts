/**
 * Maps audio context time (seconds) to the `performance.now()` clock (ms) from paired readings
 * of `AudioContext.getOutputTimestamp()`, taken about once a second. A least-squares line over
 * the recent pairs absorbs reading jitter and the small drift between the two clocks.
 */
export class ClockMap {
  private pairs: { context: number; perf: number }[] = [];

  constructor(private readonly maxPairs = 10) {}

  /** Adds a reading; ignored unless both times are finite and later than the previous pair. */
  add(contextSeconds: number, perfMs: number): void {
    if (!Number.isFinite(contextSeconds) || !Number.isFinite(perfMs)) return;
    const last = this.pairs[this.pairs.length - 1];
    if (last && (contextSeconds <= last.context || perfMs <= last.perf)) return;
    this.pairs.push({ context: contextSeconds, perf: perfMs });
    if (this.pairs.length > this.maxPairs) this.pairs.shift();
  }

  get ready(): boolean {
    return this.pairs.length > 0;
  }

  /** Context seconds to perf ms. Throws before the first reading. */
  toPerf(contextSeconds: number): number {
    const n = this.pairs.length;
    const first = this.pairs[0];
    if (!first) throw new Error("ClockMap has no readings yet");
    if (n === 1) return first.perf + (contextSeconds - first.context) * 1000;
    let mx = 0;
    let my = 0;
    for (const p of this.pairs) {
      mx += p.context;
      my += p.perf;
    }
    mx /= n;
    my /= n;
    let sxy = 0;
    let sxx = 0;
    for (const p of this.pairs) {
      sxy += (p.context - mx) * (p.perf - my);
      sxx += (p.context - mx) ** 2;
    }
    return my + (sxy / sxx) * (contextSeconds - mx);
  }
}
