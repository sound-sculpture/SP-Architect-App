/**
 * SP-404 OG CF-card codec + sidecar builder (reverse-engineered, verified).
 *
 * A complete OG card layout is generated here:
 *  - ROLAND/SP404/PWDCHECK.SPD  (1 byte 0x00)
 *  - ROLAND/SP404/WVCINFO0.SPD  (96 slots x 23 bytes = 2208 bytes)
 *  - ROLAND/SP404/SMP<slot><L|R>.SPD (RDAC "unit-8" audio, 16 B -> 16 samples)
 *
 * WVCINFO0: 96 entries, banks C,D,E,F,G,H,I,J x pads 1..12, big-endian.
 * Layout of one 23-byte entry (big-endian), same field family as the SP-404SX
 * `PADINFO.BIN` (32-byte records) but with the two start/end pairs merged and a
 * stereo flag instead of a channel count:
 *   bytes 0-3   start                         (always 0: `.SPD` has no header)
 *   bytes 4-7   end                           = ceil(frames/16)*16
 *   bytes 8-11  user end                      same value
 *   byte 12     LO-FI     (0/1)  sampling grade, not exposed per pad
 *   byte 13     stereo    (0/1)  0 = mono, 1 = play Left+Right
 *   byte 14     GATE      (0/1)
 *   byte 15     LOOP      (0/1)
 *   byte 16     REVERSE   (0/1)
 *   byte 17     volume    (0-127)
 *   bytes 18-19 original tempo                BPM x 10
 *   byte 20     tempo mode (0 = off, 1 = pattern, 2 = user)
 *   bytes 21-22 user tempo                    BPM x 10
 * Empty slots are all zero except volume 0x7F and both tempos 0x03C0 (96.0 BPM).
 *
 * Hardware validation (SP-404 OG, 2026-10-23 test card, 14 pads) settled the
 * flag order: 12 = LO-FI, 13 = STEREO, 14 = GATE, 15 = LOOP, 16 = REVERSE.
 * Earlier builds wrote 12 = REVERSE, 13 = LOOP, 15 = STEREO, which made every
 * flag land one slot early on the machine (E2 lit LO-FI instead of REVERSE,
 * E5 looped because its stereo bit became LOOP, E3/E6 played stereo because
 * their LOOP bit became STEREO, and C1-C4 lost stereo because their LOOP bit
 * cleared it). The old factory-backup inference (a missing LO-FI byte) was
 * wrong: the OG does keep a per-pad LO-FI flag.
 *
 * SMP audio is a Roland RDAC block codec at "unit-8": 16-byte blocks, 16 PCM
 * samples each, one byte per sample, the allocation rounded up to 16 KB. Real
 * machine cards import directly (decode) and the encoder writes cards the
 * machine plays (encode).
 */

import { decodeBlock, parseControl, encodeBlockStreamFast } from './rdac303';
import { DEFAULT_OG_PAD_PARAMS, resolveOgParams } from '../types/sp404';
import type { OgPadParams } from '../types/sp404';

export type { OgPadParams } from '../types/sp404';
export { DEFAULT_OG_PAD_PARAMS, resolveOgParams } from '../types/sp404';

export const OG_BANKS = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
export type OgBank = (typeof OG_BANKS)[number];

export const OG_PADS_PER_BANK = 12;
export const OG_SLOT_COUNT = 96;
const ENTRY_SIZE = 23;
export const OG_EMPTY_PARAM = 0x03c0; // 960 = 96.0 BPM: the tempo the firmware stores itself

export function ogSlotIndex(bank: OgBank, pad: number): number {
  return (bank.charCodeAt(0) - 'C'.charCodeAt(0)) * OG_PADS_PER_BANK + (pad - 1);
}

export function ogSlotToBankPad(slot: number): { bank: OgBank; pad: number } {
  return {
    bank: OG_BANKS[Math.floor(slot / OG_PADS_PER_BANK)],
    pad: (slot % OG_PADS_PER_BANK) + 1,
  };
}

/** SMP0000L.SPD .. SMPFFFFL.SPD — 4 upper-case hex digits of the slot index. */
export function ogSmpFilename(slot: number, channel: 'L' | 'R'): string {
  return `SMP${slot.toString(16).toUpperCase().padStart(4, '0')}${channel}.SPD`;
}

export function ogRootWavName(bank: OgBank, pad: number): string {
  return `${bank}${String(pad).padStart(2, '0')}.wav`;
}

export function ogCeil16(n: number): number {
  return Math.ceil(n / 16) * 16;
}

export interface OgSlotSpec {
  /** PCM frame count (per channel). null/undefined = empty pad. */
  frames: number | null;
  /** Per-pad playback params (bytes 12-22). Defaults = firmware defaults. */
  params?: OgPadParams;
  /** True when the sample is stereo (entry byte 13). */
  stereo?: boolean;
}

function clampVolume(v: number): number {
  return Math.max(0, Math.min(127, Math.round(v)));
}

function tempoTenths(bpm: number): number {
  return Math.max(0, Math.min(0xffff, Math.round(bpm * 10)));
}

function buildEntry(spec: OgSlotSpec): Uint8Array {
  const out = new Uint8Array(ENTRY_SIZE);
  const view = new DataView(out.buffer);
  const occupied = spec.frames !== null && spec.frames !== undefined;
  const length = occupied ? ogCeil16(spec.frames as number) : 0;
  const p = resolveOgParams(spec.params);
  const tenths = tempoTenths(p.tempo);
  view.setUint32(0, 0);
  view.setUint32(4, length);
  view.setUint32(8, length);
  out[12] = occupied && p.lofi ? 0x01 : 0x00;
  out[13] = occupied && spec.stereo ? 0x01 : 0x00;
  out[14] = occupied && p.gate ? 0x01 : 0x00;
  out[15] = occupied && p.loop ? 0x01 : 0x00;
  out[16] = occupied && p.reverse ? 0x01 : 0x00;
  out[17] = occupied ? clampVolume(p.volume) : 0x7f;
  view.setUint16(18, occupied ? tenths : OG_EMPTY_PARAM);
  out[20] = occupied ? (p.tempoMode & 0x03) : 0x00;
  view.setUint16(21, occupied ? tenths : OG_EMPTY_PARAM);
  return out;
}

/** Build the 2208-byte WVCINFO0.SPD from 96 slot specs. */
export function buildOgWvcInfo0(slots: OgSlotSpec[]): Uint8Array {
  if (slots.length !== OG_SLOT_COUNT) {
    throw new Error(`WVCINFO0 needs exactly ${OG_SLOT_COUNT} slots, got ${slots.length}`);
  }
  const out = new Uint8Array(OG_SLOT_COUNT * ENTRY_SIZE);
  slots.forEach((spec, i) => {
    out.set(buildEntry(spec), i * ENTRY_SIZE);
  });
  return out;
}

export function buildOgPwdCheck(): Uint8Array {
  return new Uint8Array([0x00]);
}

// ---- Native card encode: PCM -> machine `.SPD` ----

/** The hardware rounds every sample allocation up to 16 KB. */
export const OG_SMP_ALLOC_BYTES = 16384;

/**
 * Encode one channel to a card-ready `SMP<slot><L|R>.SPD` payload.
 *
 * `sampleLen` is the value WVCINFO0 stores as `la`: the frame count rounded up
 * to 16 samples. The file is then silence-padded to a whole 16 KB allocation
 * block, exactly like the hardware (RDAC unit-8 is ~1 byte per sample).
 */
export function buildOgSmpFile(
  samples: number[] | Int16Array,
  onProgress?: (done: number, total: number) => void
): {
  data: Uint8Array;
  sampleLen: number;
} {
  const sampleLen = ogCeil16(samples.length);
  if (sampleLen === 0) return { data: new Uint8Array(0), sampleLen: 0 };
  const total = Math.ceil(sampleLen / OG_SMP_ALLOC_BYTES) * OG_SMP_ALLOC_BYTES;
  const target = new Int16Array(total);
  const count = Math.min(samples.length, total);
  for (let i = 0; i < count; i++) target[i] = samples[i];
  // Report against the real sample length, not the 16 KB-padded buffer.
  const progress = onProgress
    ? (doneBlocks: number) => {
        const doneSamples = Math.min(sampleLen, doneBlocks * 16);
        onProgress(doneSamples, sampleLen);
      }
    : undefined;
  return { data: encodeBlockStreamFast(target, 8, undefined, progress), sampleLen };
}

// ---- Native card decode: real machine `.SPD` -> PCM ----

/** One entry of WVCINFO0.SPD. */
export interface OgSlot {
  index: number;
  bank: OgBank;
  pad: number;
  occupied: boolean;
  /** Per-channel sample count, always a multiple of 16. */
  sampleLen: number;
  volume: number;
  /** Full per-pad playback params decoded from the entry. */
  params: OgPadParams;
  stereo: boolean;
  /** Raw original tempo field (bytes 18-19, BPM x 10). */
  param: number;
}

/** Parse the 96-slot WVCINFO0.SPD table (23-byte big-endian records). */
export function parseOgWvcInfo0(data: Uint8Array): OgSlot[] {
  const slots: OgSlot[] = [];
  for (let i = 0; i < OG_SLOT_COUNT; i++) {
    const off = i * ENTRY_SIZE;
    if (off + ENTRY_SIZE > data.length) break;
    const view = new DataView(data.buffer, data.byteOffset + off, ENTRY_SIZE);
    const sampleLen = view.getUint32(4);
    const { bank, pad } = ogSlotToBankPad(i);
    slots.push({
      index: i,
      bank,
      pad,
      // Occupancy is the length field, not a flag (a mono/loop-off slot is
      // perfectly valid and must still be imported).
      occupied: sampleLen > 0,
      sampleLen,
      volume: data[off + 17],
      params: {
        volume: data[off + 17],
        lofi: data[off + 12] !== 0,
        reverse: data[off + 16] !== 0,
        loop: data[off + 15] !== 0,
        gate: data[off + 14] !== 0,
        tempo: view.getUint16(18) / 10,
        tempoMode: (data[off + 20] & 0x03) as 0 | 1 | 2,
      },
      stereo: data[off + 13] !== 0,
      param: view.getUint16(18),
    });
  }
  return slots;
}

/**
 * Decode one `SMP<slot><L|R>.SPD` channel to 16-bit PCM.
 *
 * The payload is a flat sequence of RDAC "unit-8" blocks (16 bytes -> 16
 * samples); `sampleLen` bounds the meaningful region, the remainder of the file
 * is allocation padding rounded up to 16 KB.
 */
export function decodeOgSmpChannel(data: Uint8Array, sampleLen: number): Int16Array {
  const blocks = Math.max(0, Math.floor(sampleLen / 16));
  const out = new Int16Array(blocks * 16);
  const bad = new Array<boolean>(blocks).fill(false);
  let previous = 0;
  for (let b = 0; b < blocks; b++) {
    const block = data.subarray(b * 16, b * 16 + 16);
    if (parseControl(block, 8).family === 'A') {
      bad[b] = true;
      continue;
    }
    const [decoded, next] = decodeBlock(block, previous, 8);
    for (let j = 0; j < 16; j++) out[b * 16 + j] = decoded[j];
    previous = next;
  }
  // Family A (control 0xEF) uses a hardware bit-scramble we do not decode; it
  // accounts for well under 0.01% of blocks. Patch each run by linear
  // interpolation between the neighbouring samples so the result is click-free.
  let b = 0;
  while (b < blocks) {
    if (!bad[b]) {
      b++;
      continue;
    }
    let end = b;
    while (end < blocks && bad[end]) end++;
    const count = (end - b) * 16;
    const left = b > 0 ? out[b * 16 - 1] : 0;
    const right = end < blocks ? out[end * 16] : left;
    for (let k = 0; k < count; k++) {
      out[b * 16 + k] = Math.round(left + ((right - left) * (k + 1)) / (count + 1));
    }
    b = end;
  }
  return out;
}
