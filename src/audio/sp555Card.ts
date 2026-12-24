/**
 * SP-555 Compact Flash card layout.
 *
 * The SP-555 uses the same RDAC `.SPD` audio and the same 23-byte
 * `WVCINFO0.SPD` entry family as the SP-404 OG, with two differences:
 *   - 16 pads per bank and 128 slots (banks C-J) instead of 12 / 96.
 *   - The card tree is `ROLAND/SP555/` instead of `ROLAND/SP404/`.
 *
 * Entry layout (big-endian), validated against a real SP-555 card:
 *   bytes 0-3   loop start (frames)
 *   bytes 4-7   loop end (frames)
 *   bytes 8-11  sample length (frames, rounded to 16)
 *   byte 12     LO-FI, 13 STEREO, 14 GATE, 15 LOOP, 16 REVERSE
 *   byte 17     volume (0-127)
 *   bytes 18-19 original tempo (BPM x 10)
 *   byte 20     tempo mode (0 = off, 1 = pattern, 2 = user)
 *   bytes 21-22 user tempo (BPM x 10)
 *
 * Empty entries are all zero except volume 0x7F and both tempo fields at
 * 102.0 BPM (0x03FC), exactly what the SP-555 firmware writes.
 */

import {
  DEFAULT_SP555_PAD_PARAMS,
  resolveSp555Params,
  type Sp555PadParams,
} from '../types/sp404';
import { decodeOgSmpChannel, ogCeil16 } from './sp404og';

export const SP555_BANKS = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
export type Sp555Bank = (typeof SP555_BANKS)[number];

export const SP555_PADS_PER_BANK = 16;
export const SP555_SLOT_COUNT = 128;
const ENTRY_SIZE = 23;
/** 102.0 BPM, the value the SP-555 firmware stores in empty slots. */
export const SP555_EMPTY_TEMPO = 0x03fc;

export const SP555_CARD_ROOT = 'ROLAND/SP555';
export const SP555_WVCINFO_PATH = `${SP555_CARD_ROOT}/WVCINFO0.SPD`;
export const SP555_PWDCHECK_PATH = `${SP555_CARD_ROOT}/PWDCHECK.SPD`;

export interface Sp555Slot {
  index: number;
  bank: Sp555Bank;
  pad: number;
  occupied: boolean;
  /** Total sample length in frames (WVCINFO0 bytes 8-11). */
  sampleLen: number;
  /** Loop start in frames (bytes 0-3). */
  loopStart: number;
  /** Loop end in frames (bytes 4-7). 0 = end of sample. */
  loopEnd: number;
  params: Sp555PadParams;
  stereo: boolean;
}

export function sp555SlotIndex(bank: Sp555Bank, pad: number): number {
  return (bank.charCodeAt(0) - 'C'.charCodeAt(0)) * SP555_PADS_PER_BANK + (pad - 1);
}

export function sp555SlotToBankPad(slot: number): { bank: Sp555Bank; pad: number } {
  return {
    bank: SP555_BANKS[Math.floor(slot / SP555_PADS_PER_BANK)],
    pad: (slot % SP555_PADS_PER_BANK) + 1,
  };
}

/** `SMP0000L.SPD` … `SMP007FL.SPD` (four upper-case hex digits). */
export function sp555SmpFilename(slot: number, channel: 'L' | 'R'): string {
  return `SMP${slot.toString(16).toUpperCase().padStart(4, '0')}${channel}.SPD`;
}

export function sp555RootWavName(bank: Sp555Bank, pad: number): string {
  return `${bank}${String(pad).padStart(2, '0')}.wav`;
}

export interface Sp555SlotSpec {
  /** Total PCM frame count (per channel). null = empty slot. */
  frames: number | null;
  /** Per-pad playback params + loop points. */
  params?: Sp555PadParams;
  stereo?: boolean;
}

function clampVolume(v: number): number {
  return Math.max(0, Math.min(127, Math.round(v)));
}

function clampTenths(bpm: number): number {
  return Math.max(0, Math.min(0xffff, Math.round((Number.isFinite(bpm) ? bpm : 120) * 10)));
}

function clampFrame(v: number, max: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(max, Math.floor(v / 16) * 16);
}

function buildEntry(spec: Sp555SlotSpec): Uint8Array {
  const out = new Uint8Array(ENTRY_SIZE);
  const view = new DataView(out.buffer);
  const occupied = spec.frames !== null && spec.frames !== undefined && spec.frames > 0;

  if (!occupied) {
    // Firmware defaults for a quiet slot.
    out[17] = 0x7f;
    view.setUint16(18, SP555_EMPTY_TEMPO);
    view.setUint16(21, SP555_EMPTY_TEMPO);
    return out;
  }

  const length = ogCeil16(spec.frames as number);
  const p = resolveSp555Params(spec.params);
  const start = clampFrame(p.loopStart, length);
  let end = clampFrame(p.loopEnd, length);
  if (end <= start) end = length;

  view.setUint32(0, start);
  view.setUint32(4, end);
  view.setUint32(8, length);
  out[12] = p.lofi ? 0x01 : 0x00;
  out[13] = spec.stereo ? 0x01 : 0x00;
  out[14] = p.gate ? 0x01 : 0x00;
  out[15] = p.loop ? 0x01 : 0x00;
  out[16] = p.reverse ? 0x01 : 0x00;
  out[17] = clampVolume(p.volume);
  const tenths = clampTenths(p.tempo);
  view.setUint16(18, tenths);
  out[20] = p.tempoMode & 0x03;
  view.setUint16(21, tenths);
  return out;
}

/** Build the 2944-byte `WVCINFO0.SPD` table (128 slots x 23 bytes). */
export function buildSp555WvcInfo0(slots: Sp555SlotSpec[]): Uint8Array {
  if (slots.length !== SP555_SLOT_COUNT) {
    throw new Error(`WVCINFO0 needs exactly ${SP555_SLOT_COUNT} slots, got ${slots.length}`);
  }
  const out = new Uint8Array(SP555_SLOT_COUNT * ENTRY_SIZE);
  slots.forEach((spec, i) => out.set(buildEntry(spec), i * ENTRY_SIZE));
  return out;
}

/** Parse a 2944-byte `WVCINFO0.SPD` table. */
export function parseSp555WvcInfo0(data: Uint8Array): Sp555Slot[] {
  const slots: Sp555Slot[] = [];
  for (let i = 0; i < SP555_SLOT_COUNT; i++) {
    const off = i * ENTRY_SIZE;
    if (off + ENTRY_SIZE > data.length) break;
    const view = new DataView(data.buffer, data.byteOffset + off, ENTRY_SIZE);
    const sampleLen = view.getUint32(8);
    const { bank, pad } = sp555SlotToBankPad(i);
    const loopStart = view.getUint32(0);
    const rawLoopEnd = view.getUint32(4);
    const tempo = view.getUint16(18) / 10;
    slots.push({
      index: i,
      bank,
      pad,
      occupied: sampleLen > 0,
      sampleLen,
      loopStart,
      loopEnd: rawLoopEnd,
      stereo: data[off + 13] !== 0,
      params: {
        ...DEFAULT_SP555_PAD_PARAMS,
        volume: data[off + 17],
        lofi: data[off + 12] !== 0,
        gate: data[off + 14] !== 0,
        loop: data[off + 15] !== 0,
        reverse: data[off + 16] !== 0,
        tempo: Number.isFinite(tempo) && tempo > 0 ? tempo : DEFAULT_SP555_PAD_PARAMS.tempo,
        tempoMode: (data[off + 20] & 0x03) as 0 | 1 | 2,
        loopStart,
        loopEnd: rawLoopEnd,
      } as Sp555PadParams,
    });
  }
  return slots;
}

/** One-byte guard file the SP-555 expects next to the card tree. */
export function buildSp555PwdCheck(): Uint8Array {
  return new Uint8Array([0x00]);
}

/**
 * Decode the two native `.SPD` channels of one pad into an AudioBuffer.
 * Used lazily on first playback/export so a 500 MB card never has to be
 * decoded in one go.
 */
export async function decodeSp555SourceToAudioBuffer(
  source: { left: Blob; right: Blob | null },
  sampleLen: number,
  context: BaseAudioContext
): Promise<AudioBuffer> {
  const [leftBytes, rightBytes] = await Promise.all([
    source.left.arrayBuffer(),
    source.right ? source.right.arrayBuffer() : Promise.resolve(null),
  ]);
  const left = decodeOgSmpChannel(new Uint8Array(leftBytes), sampleLen);
  const right = rightBytes
    ? decodeOgSmpChannel(new Uint8Array(rightBytes), sampleLen)
    : null;
  const channels = right ? 2 : 1;
  const buffer = context.createBuffer(channels, left.length, 44100);
  const c0 = buffer.getChannelData(0);
  for (let i = 0; i < left.length; i++) c0[i] = left[i] / 32768;
  if (right) {
    const c1 = buffer.getChannelData(1);
    for (let i = 0; i < right.length; i++) c1[i] = right[i] / 32768;
  }
  return buffer;
}

/**
 * Min/max envelope for one SP-555 pad, in the same format as
 * `audioEngine.extractWaveformPeaks` (1024 interleaved pairs, -1..1).
 *
 * The `.SPD` payload is predictive RDAC, so a slice cannot be decoded on its
 * own: the old 8-window preview produced eight plateaus. This reads 64 evenly
 * spaced 4096-frame windows (~6% of the sample) and decodes each window with
 * the real block decoder. It is cheap enough to run at import time, and the
 * pad grid gets the same kind of envelope as OG/MK2 pads.
 */
export async function extractSp555WaveformPeaks(
  source: { left: Blob; right: Blob | null },
  sampleLen: number,
  points = 1024
): Promise<number[]> {
  const windows = Math.min(128, Math.max(8, Math.round(points / 16)));
  const perWindow = Math.max(1, Math.ceil(points / windows));
  const windowFrames = 4096;
  const total = windows * perWindow;
  const mins = new Float32Array(total);
  const maxs = new Float32Array(total);

  for (let w = 0; w < windows; w++) {
    const start = Math.floor((w * sampleLen) / windows / 16) * 16;
    const frames = Math.max(16, Math.min(windowFrames, sampleLen - start));
    const end = Math.min(sampleLen, start + Math.floor(frames / 16) * 16);
    if (end <= start) continue;
    try {
      const [leftBytes, rightBytes] = await Promise.all([
        source.left.slice(start, end).arrayBuffer(),
        source.right ? source.right.slice(start, end).arrayBuffer() : Promise.resolve(null),
      ]);
      const pcmLeft = decodeOgSmpChannel(new Uint8Array(leftBytes), end - start);
      const pcmRight = rightBytes
        ? decodeOgSmpChannel(new Uint8Array(rightBytes), end - start)
        : null;
      if (pcmLeft.length === 0) continue;
      // Remove the window mean: a mid-stream predictor start shows up as DC.
      const meanLeft = meanOf(pcmLeft);
      const meanRight = pcmRight ? meanOf(pcmRight) : 0;
      const step = Math.max(1, Math.floor(pcmLeft.length / perWindow));
      for (let b = 0; b < perWindow; b++) {
        const from = b * step;
        const to = Math.min(pcmLeft.length, from + step);
        let min = 0;
        let max = 0;
        for (let i = from; i < to; i++) {
          const l = (pcmLeft[i] - meanLeft) / 32768;
          const v = pcmRight ? pickLouder(l, (pcmRight[i] ?? 0) - meanRight) : l;
          if (v < min) min = v;
          if (v > max) max = v;
        }
        const at = w * perWindow + b;
        if (at < total) {
          mins[at] = min;
          maxs[at] = max;
        }
      }
    } catch {
      // Leave this window silent; the rest of the pad still draws.
    }
  }

  let globalMax = 0;
  for (let i = 0; i < total; i++) {
    globalMax = Math.max(globalMax, Math.abs(mins[i]), Math.abs(maxs[i]));
  }
  const scale = globalMax > 0.001 ? 0.95 / globalMax : 0;
  const out: number[] = [];
  for (let i = 0; i < points; i++) {
    out.push(mins[i] * scale, maxs[i] * scale);
  }
  return out;
}

function meanOf(pcm: Int16Array): number {
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i];
  return pcm.length > 0 ? sum / pcm.length : 0;
}

/** Same rule as `extractWaveformPeaks`: keep the channel with the larger value. */
function pickLouder(left: number, right: number): number {
  return Math.abs(left) >= Math.abs(right) ? left : right;
}
