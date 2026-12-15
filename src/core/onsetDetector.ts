export interface OnsetConfig {
  sampleRate: number;
  /** Samples per analysis hop; energy is measured per hop. */
  hop: number;
  /** FFT window for spectral flux, a power of two and a multiple of `hop`. */
  window: number;
  /** Hop energy above this multiple of the noise floor opens a candidate. */
  candidateRatio: number;
  /** A candidate is accepted if its peak hop energy reaches this multiple of the noise floor... */
  energyRatio: number;
  /** ...and its peak spectral flux (relative magnitude increase) reaches this. */
  minFlux: number;
  /** Accepted onsets closer than this to the previous accepted one are rejected. */
  refractoryMs: number;
  /** Time constant for the noise floor rising toward louder background noise. */
  floorRiseMs: number;
  /** Time constant for the noise floor falling toward quieter background noise. */
  floorFallMs: number;
  /** The onset sample is the first in the opening hop above this multiple of the noise RMS. */
  onsetRmsMultiple: number;
}

export const DEFAULT_ONSET_CONFIG: Omit<OnsetConfig, "sampleRate"> = {
  hop: 64,
  window: 256,
  candidateRatio: 4,
  energyRatio: 20,
  minFlux: 1,
  refractoryMs: 50,
  floorRiseMs: 2000,
  floorFallMs: 100,
  onsetRmsMultiple: 4,
};

export type OnsetVerdict = "accepted" | "weak" | "notSharp" | "refractory";

/** Every candidate is reported, accepted or not, so thresholds can be tuned from traces. */
export interface OnsetCandidate {
  /** Absolute index of the first sample of the onset. */
  sample: number;
  /** Peak hop energy over the noise floor while the candidate was open. */
  energyRatio: number;
  /** Peak relative spectral flux while the candidate was open. */
  flux: number;
  /** Noise floor (mean square) when the candidate opened. */
  floor: number;
  verdict: OnsetVerdict;
}

/** Smallest floor, so digital silence does not make every sample an onset. */
const FLOOR_EPSILON = 1e-10;

/**
 * Finds sharp sound onsets (taps, slaps) in a mono stream, sample accurate. Pure: feed it
 * sample blocks of any size with `process`; it keeps its own absolute sample count.
 */
export class OnsetDetector {
  private readonly ring: Float32Array;
  private readonly hann: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private prevMag: Float32Array;
  private readonly mag: Float32Array;
  private readonly riseAlpha: number;
  private readonly fallAlpha: number;
  private readonly openHops: number;
  private readonly refractorySamples: number;
  private written = 0;
  private hopFill = 0;
  private hopEnergy = 0;
  private floor = Number.NaN;
  private above = false;
  private open: {
    sample: number;
    floor: number;
    energy: number;
    flux: number;
    hops: number;
  } | null = null;
  private lastAccepted = Number.NEGATIVE_INFINITY;

  constructor(private readonly config: OnsetConfig) {
    const { window, hop, sampleRate } = config;
    if (window & (window - 1) || window % hop !== 0) {
      throw new Error("window must be a power of two and a multiple of hop");
    }
    this.ring = new Float32Array(window);
    this.hann = Float32Array.from(
      { length: window },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / window),
    );
    this.re = new Float32Array(window);
    this.im = new Float32Array(window);
    this.prevMag = new Float32Array(window / 2);
    this.mag = new Float32Array(window / 2);
    const hopMs = (hop / sampleRate) * 1000;
    this.riseAlpha = 1 - Math.exp(-hopMs / config.floorRiseMs);
    this.fallAlpha = 1 - Math.exp(-hopMs / config.floorFallMs);
    this.openHops = window / hop;
    this.refractorySamples = (config.refractoryMs / 1000) * sampleRate;
  }

  /** Current noise floor (mean square per sample). */
  get noiseFloor(): number {
    return this.floor;
  }

  process(block: ArrayLike<number>): OnsetCandidate[] {
    const out: OnsetCandidate[] = [];
    const { window, hop } = this.config;
    for (let i = 0; i < block.length; i++) {
      const x = block[i] as number;
      this.ring[this.written % window] = x;
      this.written++;
      this.hopEnergy += x * x;
      if (++this.hopFill === hop) {
        const c = this.endHop(this.hopEnergy / hop);
        if (c) out.push(c);
        this.hopFill = 0;
        this.hopEnergy = 0;
      }
    }
    return out;
  }

  private endHop(energy: number): OnsetCandidate | null {
    const flux = this.spectralFlux();
    if (Number.isNaN(this.floor)) {
      this.floor = Math.max(energy, FLOOR_EPSILON);
      return null;
    }
    const ratio = energy / this.floor;
    let result: OnsetCandidate | null = null;

    if (this.open) {
      this.open.energy = Math.max(this.open.energy, ratio);
      this.open.flux = Math.max(this.open.flux, flux);
      if (++this.open.hops >= this.openHops) {
        result = this.close(this.open);
        this.open = null;
      }
    } else if (!this.above && ratio >= this.config.candidateRatio) {
      this.open = {
        sample: this.onsetSample(),
        floor: this.floor,
        energy: ratio,
        flux,
        hops: 1,
      };
    }
    // Hysteresis: one candidate per crossing, re-armed once the level falls back below half
    // the candidate threshold. A slow swell still opens a candidate (reported as not sharp).
    if (ratio >= this.config.candidateRatio) this.above = true;
    else if (ratio < this.config.candidateRatio / 2) this.above = false;

    // Rise slowly toward loud sound (so a tap barely moves the floor), fall fast toward quiet.
    const alpha = energy > this.floor ? this.riseAlpha : this.fallAlpha;
    this.floor = Math.max(this.floor + (energy - this.floor) * alpha, FLOOR_EPSILON);
    return result;
  }

  private close(c: {
    sample: number;
    floor: number;
    energy: number;
    flux: number;
  }): OnsetCandidate {
    let verdict: OnsetVerdict;
    if (c.energy < this.config.energyRatio) verdict = "weak";
    else if (c.flux < this.config.minFlux) verdict = "notSharp";
    else if (c.sample - this.lastAccepted < this.refractorySamples) verdict = "refractory";
    else verdict = "accepted";
    if (verdict === "accepted") this.lastAccepted = c.sample;
    return { sample: c.sample, energyRatio: c.energy, flux: c.flux, floor: c.floor, verdict };
  }

  /** First sample of the newest hop above the noise threshold; the hop start if none is. */
  private onsetSample(): number {
    const { window, hop, onsetRmsMultiple } = this.config;
    const threshold = onsetRmsMultiple * Math.sqrt(this.floor);
    const first = this.written - hop;
    for (let s = first; s < this.written; s++) {
      if (Math.abs(this.ring[s % window] as number) > threshold) return s;
    }
    return first;
  }

  /** Half-wave rectified magnitude increase over the previous window, relative to it. */
  private spectralFlux(): number {
    const { window } = this.config;
    const start = this.written - window;
    for (let i = 0; i < window; i++) {
      const s = start + i;
      this.re[i] = s < 0 ? 0 : (this.ring[s % window] as number) * (this.hann[i] as number);
      this.im[i] = 0;
    }
    fft(this.re, this.im);
    let rise = 0;
    let prevSum = 0;
    for (let k = 0; k < window / 2; k++) {
      const m = Math.hypot(this.re[k] as number, this.im[k] as number);
      this.mag[k] = m;
      const d = m - (this.prevMag[k] as number);
      if (d > 0) rise += d;
      prevSum += this.prevMag[k] as number;
    }
    this.prevMag.set(this.mag);
    return prevSum > 0 ? rise / prevSum : 0;
  }
}

/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = (re[b] as number) * cr - (im[b] as number) * ci;
        const ti = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}
