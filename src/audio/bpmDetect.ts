/**
 * Host-side BPM analysis for pad samples.
 *
 * The sampler itself has no "analyze BPM" call: SparkyMK2 and the official app
 * compute the tempo on the computer and store it in the pad parameter `0x6f`
 * (BPM × 100). This is the same idea, dependency-free:
 *
 *   1. downmix to mono and downsample to ~11 kHz;
 *   2. build an onset envelope from a log-energy difference at a fine hop;
 *   3. autocorrelate the envelope, then score every candidate tempo with its
 *      harmonics (lag, 2×lag, 3×lag) so a half/double reading does not win;
 *   4. apply a mild musical-tempo prior around 120 BPM;
 *   5. fold the result into the requested range.
 *
 * Validated on synthetic click tracks and kick/snare/hat patterns before being
 * wired to the UI; the value stays editable.
 */

export interface BpmRange {
  min: number;
  max: number;
}

/** Ranges of the official app's "BPM detect range" setting. */
export type BpmRangeId = 'default' | 'r99' | 'r79' | 'r69' | 'r49';

export const BPM_RANGES: Record<BpmRangeId, BpmRange> = {
  default: { min: 75, max: 150 },
  r99: { min: 99, max: 199 },
  r79: { min: 79, max: 159 },
  r69: { min: 69, max: 139 },
  r49: { min: 49, max: 99 },
};

export const DEFAULT_BPM_RANGE: BpmRange = BPM_RANGES.default;

/** Audio analysis is done on ~11 kHz mono: enough for rhythm, cheap on CPU. */
const TARGET_RATE = 11025;
const HOP = 128;
const WIN = 512;

function downmixMono(buffer: AudioBuffer): { mono: Float32Array; rate: number } {
  const factor = Math.max(1, Math.floor(buffer.sampleRate / TARGET_RATE));
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const frames = Math.floor(left.length / factor);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const start = i * factor;
    let sum = 0;
    for (let j = 0; j < factor; j++) {
      const a = left[start + j] ?? 0;
      const b = right ? right[start + j] ?? 0 : a;
      sum += (a + b) * 0.5;
    }
    mono[i] = sum / factor;
  }
  return { mono, rate: buffer.sampleRate / factor };
}

function onsetEnvelope(mono: Float32Array): Float32Array {
  const frames = Math.max(0, Math.floor((mono.length - WIN) / HOP));
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * HOP;
    let sum = 0;
    for (let i = 0; i < WIN; i++) {
      const v = mono[start + i] ?? 0;
      sum += v * v;
    }
    energy[f] = sum / WIN;
  }
  const onset = new Float32Array(frames);
  let previous = Math.log1p(0);
  for (let f = 0; f < frames; f++) {
    const current = Math.log1p(energy[f] * 1000);
    onset[f] = Math.max(0, current - previous);
    previous = current;
  }
  let mean = 0;
  for (let f = 0; f < frames; f++) mean += onset[f];
  mean /= Math.max(1, frames);
  for (let f = 0; f < frames; f++) onset[f] -= mean;
  return onset;
}

function autocorrelation(onset: Float32Array, fps: number): Float32Array {
  const n = onset.length;
  const maxLag = Math.min(n - 1, Math.ceil(fps * 3));
  const acf = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    const count = n - lag;
    for (let i = lag; i < n; i++) sum += onset[i] * onset[i - lag];
    acf[lag] = count > 0 ? sum / count : 0;
  }
  const zero = acf[0] || 1;
  for (let lag = 0; lag <= maxLag; lag++) acf[lag] /= zero;
  return acf;
}

function acfAt(acf: Float32Array, lag: number): number {
  if (lag <= 0 || lag >= acf.length - 1) return 0;
  const i = Math.floor(lag);
  const frac = lag - i;
  return acf[i] * (1 - frac) + acf[i + 1] * frac;
}

export interface BpmCandidate {
  bpm: number;
  score: number;
}

/**
 * Returns the strongest tempo candidates (folded into the range). The first
 * one is the best guess; the others let the user fix a 3/2 or dotted-rhythm
 * misread without editing the number by hand.
 */
export function analyzeBpmCandidates(
  buffer: AudioBuffer,
  range: BpmRange = DEFAULT_BPM_RANGE
): BpmCandidate[] {
  if (!buffer || buffer.length < 1024) return [];
  const { mono, rate } = downmixMono(buffer);
  if (mono.length < rate * 0.4) return [];
  const onset = onsetEnvelope(mono);
  // The downsample factor is floored, so the real frame rate is not 11025 Hz.
  // Using the constant here scaled every tempo by 11025/12000 on a 48 kHz
  // buffer (the MK2 rate): 96 BPM was reported as 88.1, 95 as 87.5, etc.
  const fps = rate / HOP;
  if (onset.length < fps * 0.5) return [];
  const acf = autocorrelation(onset, fps);

  const grid: { bpm: number; score: number }[] = [];
  // Score every tempo on a 0.25 BPM grid, including its harmonics.
  for (let bpm = 50; bpm <= 210; bpm += 0.25) {
    const lag = (60 * fps) / bpm;
    let score = acfAt(acf, lag);
    if (lag * 2 < acf.length) score += 0.5 * acfAt(acf, lag * 2);
    if (lag * 3 < acf.length) score += 0.25 * acfAt(acf, lag * 3);
    // Mild prior: musical tempos cluster around 120 BPM.
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.7, 2));
    score *= 0.75 + 0.25 * prior;
    grid.push({ bpm, score });
  }

  const fold = (bpm: number) => {
    let value = bpm;
    while (value < range.min && value * 2 <= 210) value *= 2;
    while (value > range.max && value / 2 >= 40) value /= 2;
    return value;
  };

  // Local maxima of the score curve.
  const peaks: BpmCandidate[] = [];
  for (let i = 1; i < grid.length - 1; i++) {
    if (grid[i].score >= grid[i - 1].score && grid[i].score >= grid[i + 1].score) {
      const bpm = fold(grid[i].bpm);
      if (bpm < 20 || bpm > 400) continue;
      const existing = peaks.find((p) => Math.abs(p.bpm - bpm) < 0.8);
      if (existing) {
        if (grid[i].score > existing.score) existing.score = grid[i].score;
      } else {
        peaks.push({ bpm, score: grid[i].score });
      }
    }
  }
  peaks.sort((a, b) => b.score - a.score);
  return peaks.slice(0, 4);
}

/** Returns the tempo in BPM, or null when the sample has no usable pulse. */
export function analyzeBpm(
  buffer: AudioBuffer,
  range: BpmRange = DEFAULT_BPM_RANGE
): number | null {
  const candidates = analyzeBpmCandidates(buffer, range);
  return candidates.length > 0 ? candidates[0].bpm : null;
}

/**
 * "Set BPM by Start/End": derive the tempo from the pad's length in frames and
 * the current BPM, as the official app does. `lengthFrames` is the played
 * region (end - start) in sample frames.
 */
export function bpmFromLength(
  lengthFrames: number,
  sampleRate: number,
  currentBpm: number
): number | null {
  if (lengthFrames <= 0 || sampleRate <= 0) return null;
  const current = currentBpm > 0 ? currentBpm : 96;
  for (let beats = 4; beats <= 256; beats += 4) {
    const candidate = (beats * 60 * sampleRate) / lengthFrames;
    if (candidate >= current) {
      const previousBeats = beats - 4;
      const previous = previousBeats > 0 ? (previousBeats * 60 * sampleRate) / lengthFrames : 0;
      const closest =
        Math.abs(candidate - current) <= Math.abs(current - previous) ? candidate : previous;
      if (closest < 20 || closest > 400) return null;
      return closest;
    }
  }
  return null;
}
