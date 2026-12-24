/**
 * Bounded 16-bit PCM envelope reader shared by the MK2 `.SMP` loader and the
 * legacy WAV project upgrader.
 *
 * Reading one slice at a time (`File.slice` per slice) is what made a 2.7 GB
 * project crawl: 1024 reads per pad. Everything here reads a bounded number of
 * large chunks instead, so the cost per pad is predictable.
 */

/** Anything with Blob-compatible `slice()` (File, Blob, Electron wrapper). */
export interface Sliceable {
  size: number;
  slice(start?: number, end?: number): Blob;
}

/** Read the whole sample up to this size, in one call. */
export const PCM16_MAX_READ_BYTES = 8 * 1024 * 1024;
/** Size of one centred read when a sample is larger than the budget above. */
const PCM16_WINDOW_BYTES = 65536;

/**
 * Min/max envelope of raw interleaved 16-bit PCM, one pair per slice.
 * Values are normalised to -1..1. A sample shorter than `slices` keeps its
 * real pairs first and is padded with silence by the caller.
 */
export function envelopeFromPcm16(
  pcm: Uint8Array,
  channels: number,
  slices: number,
  littleEndian = false
): number[] {
  const frameStride = channels * 2;
  const frames = Math.max(0, Math.floor(pcm.byteLength / frameStride));
  const out: number[] = [];
  if (frames === 0 || slices <= 0) return out;
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  // Never create empty slices when `slices` exceeds the frame count.
  const effectiveSlices = Math.max(1, Math.min(slices, frames));

  for (let i = 0; i < effectiveSlices; i++) {
    const from = Math.floor((i * frames) / effectiveSlices);
    const next = Math.floor(((i + 1) * frames) / effectiveSlices);
    const to = Math.min(frames, Math.max(from + 1, next));
    let min = 0;
    let max = 0;
    for (let f = from; f < to; f++) {
      let p = f * frameStride;
      const v0 = view.getInt16(p, littleEndian) / 32768;
      if (v0 < min) min = v0;
      if (v0 > max) max = v0;
      if (channels === 2 && p + 3 < pcm.byteLength) {
        p += 2;
        const v1 = view.getInt16(p, littleEndian) / 32768;
        if (v1 < min) min = v1;
        if (v1 > max) max = v1;
      }
    }
    out.push(Math.max(-1, min), Math.max(-1, Math.min(1, max)));
  }
  return out;
}

/**
 * Min/max envelope of interleaved 16-bit PCM stored in a Blob/File.
 *
 * - under `PCM16_MAX_READ_BYTES`: one read, sliced in memory;
 * - longer: 128 evenly spaced 64 KB windows (~8 MB per pad). Each window
 *   yields a few slices, which is already more detail than a pad card shows.
 *
 * The result always contains exactly `slices` pairs.
 */
export async function boundedPcm16Envelope(
  source: Sliceable,
  dataOffset: number,
  frames: number,
  channels: number,
  slices: number,
  littleEndian = false
): Promise<number[]> {
  const frameStride = channels * 2;
  const totalFrames = Math.max(1, frames);
  const totalBytes = totalFrames * frameStride;

  if (totalBytes <= PCM16_MAX_READ_BYTES) {
    const chunk = new Uint8Array(
      await source.slice(dataOffset, dataOffset + totalBytes).arrayBuffer()
    );
    const pairs = envelopeFromPcm16(chunk, channels, slices, littleEndian);
    while (pairs.length < slices * 2) pairs.push(0);
    return pairs;
  }

  const windows = Math.min(128, Math.max(16, Math.floor(slices / 4)));
  const readFrames = Math.max(1, Math.min(totalFrames, Math.floor(PCM16_WINDOW_BYTES / frameStride)));
  const slicesPerWindow = Math.max(1, Math.ceil(slices / windows));
  const out: number[] = [];

  for (let w = 0; w < windows && out.length < slices * 2; w++) {
    const windowStart = Math.floor((w * totalFrames) / windows);
    const windowEnd = Math.floor(((w + 1) * totalFrames) / windows);
    const available = Math.max(1, windowEnd - windowStart);
    const framesToRead = Math.min(readFrames, available);
    // Centre the read so a short transient at the window edge is not lost.
    const readStart = windowStart + Math.floor((available - framesToRead) / 2);
    const byteStart = dataOffset + readStart * frameStride;
    const byteLen = framesToRead * frameStride;
    const chunk = new Uint8Array(await source.slice(byteStart, byteStart + byteLen).arrayBuffer());
    const pairs = envelopeFromPcm16(chunk, channels, slicesPerWindow, littleEndian);
    if (pairs.length === 0) continue;
    for (let i = 0; i < pairs.length && out.length < slices * 2; i++) out.push(pairs[i]);
  }

  while (out.length < slices * 2) out.push(0);
  return out.slice(0, slices * 2);
}

/**
 * Fast envelope for a PCM16 WAV Blob, without decoding it into an
 * AudioBuffer. Returns null for anything unusual (float/24-bit, broken
 * chunks) so the caller can fall back to `decodeAudioData`.
 */
export async function extractWavBlobWaveformPeaks(
  blob: Blob,
  slices = 1024
): Promise<number[] | null> {
  if (blob.size < 44) return null;
  // The `data` chunk normally sits right after `fmt `, but skip unknown chunks
  // (LIST/bext/…) up to a sane bound instead of assuming a 44-byte header.
  const scanBytes = Math.min(blob.size, 4 * 1024 * 1024);
  const head = new Uint8Array(await blob.slice(0, scanBytes).arrayBuffer());
  if (head.byteLength < 44) return null;
  const tag = (o: number) =>
    String.fromCharCode(head[o], head[o + 1], head[o + 2], head[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let off = 12;
  let channels = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataLen = 0;

  while (off + 8 <= head.byteLength) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      channels = view.getUint16(body + 2, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      // Streaming writers may leave 0 or 0xffffffff as the size.
      dataLen = size > 0 && size !== 0xffffffff ? Math.min(size, blob.size - body) : blob.size - body;
      break;
    }
    if (size > scanBytes) break;
    off = body + size + (size & 1);
  }

  if (bits !== 16 || (channels !== 1 && channels !== 2) || dataOffset < 0 || dataLen <= 0) {
    return null;
  }
  const frames = Math.floor(dataLen / (channels * 2));
  if (frames < 1) return null;
  // WAV PCM is little-endian, unlike the big-endian MK2 `.SMP` payload.
  return boundedPcm16Envelope(blob, dataOffset, frames, channels, slices, true);
}
