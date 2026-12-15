import { describe, expect, it } from "vitest";
import { DEFAULT_ONSET_CONFIG, fft, type OnsetCandidate, OnsetDetector } from "./onsetDetector";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Room noise at `level` RMS-ish, with taps (decaying noise bursts) added at given samples. */
function signal(
  sampleRate: number,
  seconds: number,
  opts: {
    noise?: number;
    taps?: { at: number; amp: number; tauMs?: number }[];
    seed?: number;
  } = {},
): Float32Array {
  const r = rng(opts.seed ?? 1);
  const n = Math.round(sampleRate * seconds);
  const x = new Float32Array(n);
  const noise = opts.noise ?? 0.001;
  for (let i = 0; i < n; i++) x[i] = (r() + r() + r() - 1.5) * 2 * noise;
  for (const tap of opts.taps ?? []) {
    const tau = ((tap.tauMs ?? 4) / 1000) * sampleRate;
    for (let i = tap.at; i < n && i < tap.at + tau * 10; i++) {
      x[i] = (x[i] as number) + (r() * 2 - 1) * tap.amp * Math.exp(-(i - tap.at) / tau);
    }
  }
  return x;
}

function detect(x: Float32Array, sampleRate = 48000, blocks = [128]): OnsetCandidate[] {
  const d = new OnsetDetector({ ...DEFAULT_ONSET_CONFIG, sampleRate });
  const out: OnsetCandidate[] = [];
  let i = 0;
  let b = 0;
  while (i < x.length) {
    const size = blocks[b++ % blocks.length] as number;
    out.push(...d.process(x.subarray(i, i + size)));
    i += size;
  }
  return out;
}
const accepted = (c: OnsetCandidate[]) => c.filter((x) => x.verdict === "accepted");

describe("OnsetDetector", () => {
  it.each([44100, 48000])("times a tap to within 0.5 ms at %i Hz", (sr) => {
    const at = Math.round(sr * 0.7321);
    const got = accepted(detect(signal(sr, 1.5, { taps: [{ at, amp: 0.3 }] }), sr));
    expect(got).toHaveLength(1);
    expect(Math.abs((got[0] as OnsetCandidate).sample - at)).toBeLessThan(sr * 0.0005);
  });

  it("finds a moderate tap at 20 dB over room noise", () => {
    const got = accepted(
      detect(signal(48000, 1, { noise: 0.003, taps: [{ at: 30000, amp: 0.1 }] })),
    );
    expect(got.map((c) => c.sample)).toHaveLength(1);
  });

  it("room noise alone produces no accepted onsets", () => {
    for (const seed of [1, 2, 3]) expect(accepted(detect(signal(48000, 3, { seed })))).toEqual([]);
  });

  it("digital silence produces nothing and does not divide by zero", () => {
    expect(detect(new Float32Array(48000))).toEqual([]);
  });

  it("a tap after digital silence is still found", () => {
    const x = new Float32Array(48000);
    x.set(signal(48000, 0.5, { noise: 0, taps: [{ at: 1000, amp: 0.3 }] }), 20000);
    expect(accepted(detect(x)).map((c) => c.sample)).toEqual([21000]);
  });

  it("result does not depend on block size", () => {
    const x = signal(48000, 2, {
      taps: [
        { at: 12345, amp: 0.3 },
        { at: 60001, amp: 0.2 },
      ],
    });
    const ref = detect(x, 48000, [128]);
    expect(ref.filter((c) => c.verdict === "accepted")).toHaveLength(2);
    expect(detect(x, 48000, [1])).toEqual(ref);
    expect(detect(x, 48000, [127, 3, 1000])).toEqual(ref);
  });

  describe("rise time decides sharpness", () => {
    const swell = (riseMs: number, hz: number) => {
      const sr = 48000;
      const x = signal(sr, 2, { noise: 0.002 });
      for (let i = 0; i < sr; i++) {
        const env = Math.min(1, i / ((riseMs / 1000) * sr));
        x[sr / 2 + i] =
          (x[sr / 2 + i] as number) + 0.3 * env * Math.sin((2 * Math.PI * hz * i) / sr);
      }
      return detect(x).map((c) => c.verdict);
    };

    // A voice or a passing car swells over tens to hundreds of ms. Each swell is reported once
    // and rejected: too quiet within the evaluation window, or loud enough but not sharp.
    it.each([
      [400, 300],
      [400, 3000],
    ])("a %i ms swell at %i Hz is reported once and rejected", (riseMs, hz) => {
      const v = swell(riseMs, hz);
      expect(v).toHaveLength(1);
      expect(["weak", "notSharp"]).toContain(v[0]);
    });

    it.each([
      [50, 300],
      [50, 3000],
    ])("a %i ms swell at %i Hz is loud enough but not sharp", (riseMs, hz) => {
      expect(swell(riseMs, hz)).toEqual(["notSharp"]);
    });

    it.each([
      [10, 300],
      [2, 3000],
    ])("a %i ms rise at %i Hz is accepted", (riseMs, hz) => {
      expect(swell(riseMs, hz)).toEqual(["accepted"]);
    });
  });

  it("a second tap inside the refractory period is reported but rejected", () => {
    const sr = 48000;
    const c = detect(
      signal(sr, 1, {
        taps: [
          { at: 20000, amp: 0.3, tauMs: 1 },
          { at: 21500, amp: 0.3, tauMs: 1 },
        ],
      }),
    );
    expect(c.map((x) => x.verdict)).toEqual(["accepted", "refractory"]);
  });

  it("two taps 80 ms apart are both accepted", () => {
    const c = detect(
      signal(48000, 1, {
        taps: [
          { at: 20000, amp: 0.3, tauMs: 2 },
          { at: 23840, amp: 0.3, tauMs: 2 },
        ],
      }),
    );
    expect(accepted(c).map((x) => x.sample)).toEqual([20000, 23840]);
  });

  it("a tap too quiet to accept is still reported, as weak", () => {
    const c = detect(signal(48000, 1, { taps: [{ at: 20000, amp: 0.006 }] }));
    expect(c.map((x) => x.verdict)).toEqual(["weak"]);
  });

  it("adapts to louder background noise and finds taps in it", () => {
    const sr = 48000;
    const quiet = signal(sr, 1, { noise: 0.001, seed: 4 });
    const loud = signal(sr, 6, { noise: 0.01, seed: 5, taps: [{ at: 5 * sr, amp: 0.5 }] });
    const x = new Float32Array(quiet.length + loud.length);
    x.set(quiet);
    x.set(loud, quiet.length);
    const got = accepted(detect(x));
    // The fan switching on may count once; after that only the tap.
    const late = got.filter((c) => c.sample > quiet.length + sr);
    expect(late.map((c) => c.sample)).toEqual([quiet.length + 5 * sr]);
    expect(got.length).toBeLessThanOrEqual(2);
  });

  it("recovers quickly when the background gets quieter", () => {
    const sr = 48000;
    const loud = signal(sr, 2, { noise: 0.02, seed: 6 });
    const quiet = signal(sr, 1, { noise: 0.001, seed: 7, taps: [{ at: sr / 2, amp: 0.05 }] });
    const x = new Float32Array(loud.length + quiet.length);
    x.set(loud);
    x.set(quiet, loud.length);
    expect(accepted(detect(x)).map((c) => c.sample)).toEqual([loud.length + sr / 2]);
  });

  it("rejects an invalid window", () => {
    expect(
      () => new OnsetDetector({ ...DEFAULT_ONSET_CONFIG, sampleRate: 48000, window: 200 }),
    ).toThrow();
    expect(
      () => new OnsetDetector({ ...DEFAULT_ONSET_CONFIG, sampleRate: 48000, hop: 96 }),
    ).toThrow();
  });
});

describe("fft", () => {
  it("matches a direct DFT", () => {
    const r = rng(9);
    const n = 64;
    const x = Float32Array.from({ length: n }, () => r() - 0.5);
    const re = Float32Array.from(x);
    const im = new Float32Array(n);
    fft(re, im);
    for (const k of [0, 1, 5, 31, 32, 63]) {
      let dr = 0;
      let di = 0;
      for (let t = 0; t < n; t++) {
        dr += (x[t] as number) * Math.cos((-2 * Math.PI * k * t) / n);
        di += (x[t] as number) * Math.sin((-2 * Math.PI * k * t) / n);
      }
      expect(re[k]).toBeCloseTo(dr, 4);
      expect(im[k]).toBeCloseTo(di, 4);
    }
  });
});
