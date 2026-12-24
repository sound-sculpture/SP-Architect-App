/**
 * Host-side musical key detection.
 *
 * The SP-404 MK2 has no per-pad key parameter that survives (id 0x89 is
 * accepted but not stored), so like SparkyMK2 the key is computed on the host
 * and shown in the editor only.
 *
 * Method: downsample to ~11 kHz, FFT each window, fold the magnitude spectrum
 * into a 12-bin chroma, then correlate the chroma with the Krumhansl-Schmuckler
 * major/minor profiles. The result is shown in Camelot notation, the notation
 * DJs use next to the BPM.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

// Camelot wheel, indexed by pitch class (C = 0).
const CAMELOT_MAJOR = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'];
const CAMELOT_MINOR = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'];

export interface DetectedKey {
  key: string;
  mode: 'major' | 'minor';
  camelot: string;
  confidence: number;
  /** "8A · A min" */
  label: string;
}

function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr;
        im[i + j + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

function chromaOf(buffer: AudioBuffer): Float32Array {
  const target = 11025;
  const factor = Math.max(1, Math.floor(buffer.sampleRate / target));
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const sr = buffer.sampleRate / factor;
  const n = Math.floor(left.length / factor);
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const start = i * factor;
    let sum = 0;
    for (let j = 0; j < factor; j++) {
      const a = left[start + j] ?? 0;
      const b = right ? right[start + j] ?? 0 : a;
      sum += (a + b) * 0.5;
    }
    mono[i] = sum / factor;
  }

  const chroma = new Float32Array(12);
  const size = 4096;
  const hop = 2048;
  if (n < size) return chroma;
  const re = new Float32Array(size);
  const im = new Float32Array(size);
  const window = new Float32Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));

  for (let start = 0; start + size <= n; start += hop) {
    for (let i = 0; i < size; i++) {
      re[i] = mono[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < size / 2; k++) {
      const f = (k * sr) / size;
      if (f < 55 || f > 2000) continue;
      const mag = Math.hypot(re[k], im[k]);
      const midi = 69 + 12 * Math.log2(f / 440);
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += mag;
    }
  }
  const total = chroma.reduce((a, b) => a + b, 0);
  if (total > 0) for (let i = 0; i < 12; i++) chroma[i] /= total;
  return chroma;
}

function correlate(chroma: Float32Array, profile: number[], root: number): number {
  const meanC = chroma.reduce((a, b) => a + b, 0) / 12;
  const meanP = profile.reduce((a, b) => a + b, 0) / 12;
  let num = 0;
  let denC = 0;
  let denP = 0;
  for (let i = 0; i < 12; i++) {
    const c = chroma[(root + i) % 12] - meanC;
    const p = profile[i] - meanP;
    num += c * p;
    denC += c * c;
    denP += p * p;
  }
  return denC > 0 && denP > 0 ? num / Math.sqrt(denC * denP) : 0;
}

export function detectKey(buffer: AudioBuffer): DetectedKey | null {
  if (!buffer || buffer.length < 4096) return null;
  const chroma = chromaOf(buffer);
  if (chroma.reduce((a, b) => a + b, 0) <= 0) return null;

  let best = { score: -2, root: 0, mode: 'major' as 'major' | 'minor' };
  for (let root = 0; root < 12; root++) {
    const major = correlate(chroma, KRUMHANSL_MAJOR, root);
    const minor = correlate(chroma, KRUMHANSL_MINOR, root);
    if (major > best.score) best = { score: major, root, mode: 'major' };
    if (minor > best.score) best = { score: minor, root, mode: 'minor' };
  }
  if (best.score < 0.2) return null;

  const key = NOTE_NAMES[best.root];
  const camelot =
    best.mode === 'major' ? CAMELOT_MAJOR[best.root] : CAMELOT_MINOR[best.root];
  return {
    key,
    mode: best.mode,
    camelot,
    confidence: best.score,
    label: `${camelot} · ${key} ${best.mode === 'major' ? 'maj' : 'min'}`,
  };
}
