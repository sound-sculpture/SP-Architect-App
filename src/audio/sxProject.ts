/**
 * Roland SP-404SX / SP-404A native SD export (reverse-engineered, device-validated).
 *
 * Layout on the card (matches Super Pads / Roland Wave Converter):
 *   ROLAND/SP-404SX/SMPL/A0000001.WAV ... J0000012.WAV (WAV 44.1kHz 16-bit, 512 B header)
 *   ROLAND/SP-404SX/SMPL/PAD_INFO.BIN   (120 x 32 B big-endian pad records)
 *   (ROLAND/SP-404SX/PTN/*.BIN patterns are left untouched.)
 *   (STPINFO.BIN is device-managed — Super Pads never writes it either.)
 *
 * References (byte-level):
 * - MatthewCallis/super-pads (MIT): card layout ROLAND/SP-404SX/SMPL + PTN,
 *   A0000001.WAV naming, 512 B WAV headers, PAD_INFO.BIN semantics.
 * - Uttori/uttori-data-tools (MIT): SP404PadInfo 120x32 BE layout, RLND chunk
 *   (466 B: 'RLND' + u32LE 458 + 'roifspsx' + 04 00 00 00 + sampleIndex u8),
 *   FMT 26 B, data at offset 512. Reimplemented here in dependency-free
 *   TypeScript from the spec (no library code copied).
 * - Paul Battley gist: original SP-404SX sample file format notes.
 * - Validated against a real working session: PAD_INFO.BIN (3840 B, 36 used
 *   pads, start=512, end=fileSize, vol 127, gate mixed, fmt WAVE, stereo).
 *
 * WAV integers are little-endian (standard RIFF); PAD_INFO integers big-endian.
 */

export const SXA_SAMPLE_RATE = 44100;
export const SXA_BANK_COUNT = 10;
export const SXA_PADS_PER_BANK = 12;
export const SXA_PAD_COUNT = 120;
export const SXA_WAV_HEADER_SIZE = 512;
export const SXA_PAD_RECORD_SIZE = 32;

const SXA_BANK_LETTERS = 'ABCDEFGHIJ';

/** A0000001.WAV ... J0000012.WAV (bankIdx 0-9, padIdx 0-11). Uppercase required. */
export function sxaSmpFilename(bankIdx: number, padIdx: number): string {
  return `${SXA_BANK_LETTERS[bankIdx]}${String(padIdx + 1).padStart(7, '0')}.WAV`;
}

/** RLND sampleIndex: A1 = 0 ... J12 = 119. */
export function sxaSampleIndex(bankIdx: number, padIdx: number): number {
  return bankIdx * SXA_PADS_PER_BANK + padIdx;
}

export interface SxPadSpec {
  bankIdx: number; // 0-9 (A-J)
  padIdx: number; // 0-11
  fileSize: number; // full WAV file size (512 B header + PCM), == END fields
  volume: number; // 0-127, default 127
  lofi: boolean; // default false
  loop: boolean; // default false
  gate: boolean; // default false (app); OEM empty records keep gate=1
  reverse: boolean; // default false
  channels: 1 | 2;
  tempoMode: 0 | 1 | 2; // 0 = Off, 1 = Pattern, 2 = User
  tempo: number; // BPM float, stored x10, default 120
}

/** Empty-pad record: offsets 512, OEM defaults (matches device files). */
export function sxaEmptyRecord(): Uint8Array {
  const out = new Uint8Array(SXA_PAD_RECORD_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, 512);
  view.setUint32(4, 512);
  view.setUint32(8, 512);
  view.setUint32(12, 512);
  out[16] = 127; // volume
  out[17] = 0; // lofi
  out[18] = 0; // loop
  out[19] = 1; // gate
  out[20] = 0; // reverse
  out[21] = 1; // WAVE
  out[22] = 2; // stereo
  out[23] = 0; // tempoMode Off
  view.setUint32(24, 1200); // 120.0 BPM
  view.setUint32(28, 1200);
  return out;
}

/** Build the 3840-byte PAD_INFO.BIN (120 x 32 B, big-endian). */
export function buildSxaPadInfo(pads: SxPadSpec[]): Uint8Array {
  const out = new Uint8Array(SXA_PAD_COUNT * SXA_PAD_RECORD_SIZE);
  const empty = sxaEmptyRecord();
  for (let i = 0; i < SXA_PAD_COUNT; i++) {
    out.set(empty, i * SXA_PAD_RECORD_SIZE);
  }
  const view = new DataView(out.buffer);
  for (const pad of pads) {
    const idx = pad.bankIdx * SXA_PADS_PER_BANK + pad.padIdx;
    if (idx < 0 || idx >= SXA_PAD_COUNT) continue;
    const o = idx * SXA_PAD_RECORD_SIZE;
    view.setUint32(o + 0, 512);
    view.setUint32(o + 4, pad.fileSize);
    view.setUint32(o + 8, 512);
    view.setUint32(o + 12, pad.fileSize);
    out[o + 16] = Math.max(0, Math.min(127, Math.round(pad.volume)));
    out[o + 17] = pad.lofi ? 1 : 0;
    out[o + 18] = pad.loop ? 1 : 0;
    out[o + 19] = pad.gate ? 1 : 0;
    out[o + 20] = pad.reverse ? 1 : 0;
    out[o + 21] = 1; // WAVE
    out[o + 22] = pad.channels === 1 ? 1 : 2;
    out[o + 23] = pad.tempoMode === 1 ? 1 : pad.tempoMode === 2 ? 2 : 0;
    const tempoInt = Math.max(0, Math.round(pad.tempo * 10));
    view.setUint32(o + 24, tempoInt);
    view.setUint32(o + 28, tempoInt);
  }
  return out;
}

export interface SxPcmSource {
  ch0: Float32Array;
  ch1?: Float32Array | null;
  frames: number;
  channels: 1 | 2;
  sampleRate: number;
}

/**
 * Encode 16-bit PCM (+ 512 B Roland header) to a complete SX/A .WAV file:
 * [0:12] RIFF/size-8/WAVE, [12:38] fmt 26 B, [38:504] RLND 466 B,
 * [504:512] data/size, [512:] PCM16LE. Sample data starts at offset 512.
 */
export function encodeSxaWav(pcm: SxPcmSource, sampleIndex: number): Uint8Array {
  const channels = pcm.channels === 1 ? 1 : 2;
  const sampleRate = pcm.sampleRate;
  const blockAlign = channels * 2;
  const byteRate = sampleRate * blockAlign;
  const pcmBytes = pcm.frames * blockAlign;
  const total = SXA_WAV_HEADER_SIZE + pcmBytes;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };

  // RIFF header
  writeAscii(0, 'RIFF');
  view.setUint32(4, total - 8, true);
  writeAscii(8, 'WAVE');

  // fmt chunk (26 B)
  writeAscii(12, 'fmt ');
  view.setUint32(16, 18, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  // bytes 36-37 stay zero

  // RLND chunk (466 B)
  writeAscii(38, 'RLND');
  view.setUint32(42, 458, true);
  writeAscii(46, 'roifspsx');
  out[54] = 4;
  out[55] = 0;
  out[56] = 0;
  out[57] = 0;
  out[58] = Math.max(0, Math.min(255, sampleIndex));
  // bytes 59-503 stay zero

  // data chunk header
  writeAscii(504, 'data');
  view.setUint32(508, pcmBytes, true);

  // PCM16LE interleaved
  let o = SXA_WAV_HEADER_SIZE;
  for (let i = 0; i < pcm.frames; i++) {
    const s0 = Math.max(-1, Math.min(1, pcm.ch0[i]));
    view.setInt16(o, Math.floor(s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff), true);
    o += 2;
    if (channels === 2) {
      const s1 = Math.max(-1, Math.min(1, (pcm.ch1 ?? pcm.ch0)[i]));
      view.setInt16(o, Math.floor(s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff), true);
      o += 2;
    }
  }
  return out;
}

/** Thin AudioBuffer wrapper (buffers are pre-resampled to 44.1 kHz on load). */
export function audioBufferToSxaWav(buffer: AudioBuffer, sampleIndex: number): Uint8Array {
  const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
  return encodeSxaWav(
    {
      ch0: buffer.getChannelData(0),
      ch1: channels === 2 ? buffer.getChannelData(1) : null,
      frames: buffer.length,
      channels,
      sampleRate: buffer.sampleRate,
    },
    sampleIndex
  );
}
