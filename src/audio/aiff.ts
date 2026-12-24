/**
 * Minimal AIFF / AIFF-C decoder.
 *
 * Chromium's `decodeAudioData` rejects AIFF (verified: EncodingError), but the
 * file pickers advertise `.aif/.aiff`. Rather than remove the promise, decode
 * the container ourselves — AIFF PCM is simple and unambiguous.
 *
 * Supported: uncompressed PCM (NONE, big-endian 8/16/24/32-bit), `sowt`
 * (little-endian 16/24/32-bit), and IEEE float (`fl32`/`FL32`, `fl64`/`FL64`).
 * Compressed AIFF-C codecs (ima4, ulaw, …) are rejected with a clear message.
 */

export interface AiffAudio {
  sampleRate: number;
  channels: number;
  frames: number;
  /** One Float32Array per channel, -1..1. */
  channelData: Float32Array[];
}

function readFourCC(bytes: Uint8Array, off: number): string {
  return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
}

function readU32(bytes: Uint8Array, off: number): number {
  return (
    ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0
  );
}

function readU16(bytes: Uint8Array, off: number): number {
  return (bytes[off] << 8) | bytes[off + 1];
}

/** 80-bit IEEE 754 extended precision, as used by AIFF for the sample rate. */
function readExtended(bytes: Uint8Array, off: number): number {
  const exp = ((bytes[off] & 0x7f) << 8) | bytes[off + 1];
  const negative = (bytes[off] & 0x80) !== 0;
  // 64-bit mantissa: accumulate in two 32-bit halves. A single JS number loses
  // precision above 2^53 (it read 44100 Hz as 21069 before this fix).
  const hi = readU32(bytes, off + 2);
  const lo = readU32(bytes, off + 6);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  const value = (hi * 4294967296 + lo) * Math.pow(2, exp - 16383 - 63);
  return negative ? -value : value;
}

export function isAiff(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    readFourCC(bytes, 0) === 'FORM' &&
    (readFourCC(bytes, 8) === 'AIFF' || readFourCC(bytes, 8) === 'AIFC')
  );
}

export function decodeAiff(bytes: Uint8Array): AiffAudio {
  if (!isAiff(bytes)) throw new Error('Not an AIFF file.');

  const aifc = readFourCC(bytes, 8) === 'AIFC';
  let off = 12;
  let channels = 0;
  let frames = 0;
  let bits = 0;
  let sampleRate = 0;
  let compression = 'NONE';
  let soundOffset = -1;
  let soundLength = 0;

  while (off + 8 <= bytes.length) {
    const id = readFourCC(bytes, off);
    const size = readU32(bytes, off + 4);
    const body = off + 8;
    if (body + size > bytes.length && id !== 'SSND') break;

    if (id === 'COMM') {
      channels = readU16(bytes, body);
      frames = readU32(bytes, body + 2);
      bits = readU16(bytes, body + 6);
      sampleRate = Math.round(readExtended(bytes, body + 8));
      if (aifc && size >= 22) compression = readFourCC(bytes, body + 18);
    } else if (id === 'SSND') {
      const dataOffset = readU32(bytes, body);
      soundOffset = body + 8 + dataOffset;
      soundLength = Math.max(0, Math.min(size - 8 - dataOffset, bytes.length - soundOffset));
    }

    off = body + size + (size % 2); // chunks are word-aligned
  }

  if (!channels || !sampleRate || soundOffset < 0) {
    throw new Error('AIFF is missing its COMM or SSND chunk.');
  }

  const bytesPerSample = Math.max(1, Math.ceil(bits / 8));
  const frameBytes = bytesPerSample * channels;
  const totalFrames = Math.min(frames || Math.floor(soundLength / frameBytes), Math.floor(soundLength / frameBytes));
  const littleEndian = compression === 'sowt';
  const isFloat = compression === 'fl32' || compression === 'FL32' || compression === 'fl64' || compression === 'FL64';

  if (!['NONE', 'sowt', 'fl32', 'FL32', 'fl64', 'FL64', 'twos'].includes(compression)) {
    throw new Error(`Unsupported AIFF-C compression "${compression}".`);
  }

  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) channelData.push(new Float32Array(totalFrames));

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readSample = (pos: number): number => {
    if (isFloat) {
      return bytesPerSample === 8 ? view.getFloat64(pos, littleEndian) : view.getFloat32(pos, littleEndian);
    }
    if (bytesPerSample === 1) return (view.getUint8(pos) - 128) / 128;
    if (bytesPerSample === 2) return view.getInt16(pos, littleEndian) / 32768;
    if (bytesPerSample === 3) {
      const b0 = bytes[pos + (littleEndian ? 2 : 0)];
      const b1 = bytes[pos + 1];
      const b2 = bytes[pos + (littleEndian ? 0 : 2)];
      let value = (b0 << 16) | (b1 << 8) | b2;
      if (value & 0x800000) value |= ~0xffffff;
      return value / 8388608;
    }
    return view.getInt32(pos, littleEndian) / 2147483648;
  };

  for (let f = 0; f < totalFrames; f++) {
    const base = soundOffset + f * frameBytes;
    for (let c = 0; c < channels; c++) {
      channelData[c][f] = readSample(base + c * bytesPerSample);
    }
  }

  return { sampleRate, channels, frames: totalFrames, channelData };
}
