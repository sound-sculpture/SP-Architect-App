/**
 * Roland SP-303 STANDARD-mode RDAC decoder (clean-room TypeScript).
 *
 * Decodes `SMPxxxxL/R.SP0` card files (12-byte blocks, 16 PCM samples each,
 * 512-byte pages of 504 audio bytes + 8-byte zero trailer) to 44.1 kHz 16-bit
 * PCM, plus the `SMPINFO0.SP0` slot table (64 KB append-only log, 16 x 48 B
 * big-endian records).
 *
 * Method: re-derived from the documented format (mode/rate table, page framing,
 * slot record layout, family bit-grids) and validated block-by-block against
 * real hardware-written STANDARD cards (correlation > 0.999 vs source WAVs).
 * No third-party codec code is copied here.
 *
 * Scope: STANDARD decode only. LONG (same codec, half rate), LO-FI, and the
 * byte-exact ENCODER follow after hardware validation.
 */

export const SP303_BLOCK_BYTES = 12;
export const SP303_SAMPLES_PER_BLOCK = 16;
export const SP303_PAGE_BYTES = 512;
export const SP303_PAGE_AUDIO_BYTES = 504;
export const SP303_STANDARD_RATE = 44100;
export const SP303_SLOT_COUNT = 16;
export const SP303_PAD_RECORD_SIZE = 48;
export const SP303_SMPINFO_SIZE = 65536;

// ---- 32-bit integer helpers (mirrors the firmware's wraparound) ----

function s16(v: number): number {
  v &= 0xffff;
  return v & 0x8000 ? v - 0x10000 : v;
}

function s32(v: number): number {
  return v | 0;
}

function u32(v: number): number {
  return v >>> 0;
}

function sar32(v: number, count: number): number {
  return s32(v) >> count;
}

function avg16(left: number, right: number): number {
  return s16((left + right) >> 1);
}

function avg32(left: number, right: number): number {
  return sar32(u32(left + right), 1);
}

function addWords(left: number, right: number): number {
  return s16((left + right) & 0xffff);
}

function satUpperS16(value: number): number {
  return Math.min(value, 0x7fff);
}

function signExtend(value: number, width: number): number {
  const sign = 1 << (width - 1);
  return (value ^ sign) - sign;
}

function maskBias(exponent: number, unitBytes: number): [number, number] {
  const shift = exponent + 4;
  return [sar32(s32(-(1 << shift)), unitBytes), sar32(1 << shift, unitBytes + 1)];
}

function applyQuant(value: number, mask: number, bias: number): number {
  return s16((s32(value) & mask) | bias);
}

function applyQuant32(value: number, mask: number, bias: number): number {
  return s32((s32(value) & u32(mask)) | u32(bias));
}

function wordFromBytes(hi: number, lo: number): number {
  return ((hi & 0xff) << 8) | (lo & 0xff);
}

// ---- Control-byte parser (family + exponent selector) ----

export interface RdacControl {
  family: string;
  exponent: number;
  control: number;
}

function prepareControlBytes(block: Uint8Array, unitBytes: number): Uint8Array {
  const needed = unitBytes * 2;
  if (block.length < needed) throw new Error('control block too short');
  const staged = Uint8Array.from(block.slice(0, needed));
  if (unitBytes === 4) {
    const t2 = staged[2]; staged[2] = staged[4]; staged[4] = t2;
    const t3 = staged[3]; staged[3] = staged[5]; staged[5] = t3;
  } else if (unitBytes & 1) {
    staged[unitBytes * 2 - 1] = staged[unitBytes * 2 - 2];
  }
  return staged;
}

function parseFamilyDControl(control: number, cl: number, unitBytes: number): RdacControl {
  let exponent: number;
  if (unitBytes === 4) {
    exponent = cl >= 0xee ? 0x0a : ((((control >> 1) & 0x70) | (control & 0x0e)) >> 1) - 0x34;
  } else if (cl >= 0xea) {
    exponent = 0x0a;
  } else {
    exponent = ((((control >> 1) & 0x70) | (control & 0x0e)) >> 1) - 0x33;
  }
  return { family: 'D', exponent, control };
}

export function parseControl(block: Uint8Array, unitBytes = 6): RdacControl {
  const staged = prepareControlBytes(block, unitBytes);
  const control = (staged[0] & 0xf0) | (staged[2] >> 4);
  const dl = control & 0xcc;
  if (dl < 0x48) {
    return { family: 'E', exponent: ((((control >> 2) & 0x30) | (control & 0x0c)) >> 2) + 2, control };
  }
  const cl = control & 0xee;
  if (cl === 0xce && unitBytes === 4) {
    return { family: 'E', exponent: 8, control };
  }
  if (cl === 0xcc && unitBytes !== 4) {
    return { family: 'E', exponent: 8, control };
  }
  if (dl < 0xc0) {
    return { family: 'C', exponent: (((control >> 2) & 0x30) | (control & 0x0c)) >> 2, control };
  }
  if ((cl < 0xce && unitBytes === 4) || (cl < 0xcc && unitBytes !== 4)) {
    let exponent = ((((control >> 1) & 0x70) | (control & 0x0e)) >> 1) - 0x30;
    if (unitBytes !== 4) exponent += 1;
    return { family: 'F', exponent, control };
  }
  if ((cl < 0xec || control === 0xfe) && unitBytes === 4) {
    return parseFamilyDControl(control, cl, unitBytes);
  }
  if ((cl < 0xea || control === 0xfa) && unitBytes !== 4) {
    return parseFamilyDControl(control, cl, unitBytes);
  }
  if (control > 0xfa && unitBytes !== 4) {
    return { family: 'G', exponent: control < 0xfd ? control - 0xfb : control - 0x100, control };
  }
  if (control < 0xfe && cl !== 0xec && unitBytes === 4) {
    return { family: 'G', exponent: control - 0xee, control };
  }
  if (control === 0xff && unitBytes === 4) {
    return { family: 'B', exponent: 0x0c, control };
  }
  if (control === 0xef || control === 0xff || unitBytes === 4) {
    return { family: 'A', exponent: 0x0d, control };
  }
  return { family: 'B', exponent: control - 0xe2, control };
}

// ---- Shared per-family code bit-widths (unit-8 base; unit-6 = width - 2) ----

const PREDICTIVE_WIDTHS_BASE: Record<string, number[]> = {
  B: [7, 8, 7, 8, 7, 8, 7, 8],
  C: [7, 8, 7, 9, 7, 8, 7, 7],
  D: [6, 8, 6, 10, 6, 8, 6, 10],
  E: [6, 8, 6, 9, 6, 8, 6, 11],
  F: [6, 7, 6, 9, 6, 7, 6, 13],
};

function baseWidths(family: string): number[] {
  return (PREDICTIVE_WIDTHS_BASE[family] || []).map((w) => w - 2);
}

function q14ExtraBitCount(family: string, exponent: number): number {
  if (family === 'B') return 0;
  if (family === 'C') return 2;
  if (family === 'D') return exponent === 10 ? 0 : 1;
  if (family === 'E') return exponent === 8 ? 1 : 2;
  if (family === 'F') return 1;
  return 0;
}

function predictiveAdd(family: string, base: number, average: number, index: number): number {
  if (family === 'C') return addWords(base, average);
  if (family === 'F') {
    if (index === 0 || index === 6) return addWords(base, average);
    if (index === 2 || index === 4) return s16(satUpperS16(base + average));
    return s16(base + average);
  }
  if ((family === 'D' || family === 'E') && (index === 2 || index === 4)) {
    return s16(satUpperS16(base + average));
  }
  return s16(base + average);
}

function dequant(code: number, width: number, exponent: number, unitBytes: number): number {
  const shift = exponent - unitBytes + 4;
  const value = signExtend(code, width);
  if (shift >= 0) {
    const midpoint = shift ? 1 << (shift - 1) : 0;
    return s32(value * (1 << shift) + midpoint);
  }
  return s32(Math.floor(value / (1 << -shift)));
}

function scaleSignedCode(value: number, shift: number): number {
  if (shift >= 0) {
    const midpoint = shift ? 1 << (shift - 1) : 0;
    return s32(value * (1 << shift) + midpoint);
  }
  return s32(Math.floor(value / (1 << -shift)));
}

// ---- Predictive window decoder (two 8-sample halves per 12-byte block) ----

/**
 * Reorder the bytes of one 8-sample window payload, LSB byte first, and return
 * the control nibble. The window is 6 bytes (44 used bits) for unit-6 / SP-303
 * STANDARD, and 8 bytes (60 used bits) for unit-8 / SP-404 OG `.SPD`.
 */
function windowPayload(staged: Uint8Array, start: number, unitBytes = 6): [number[], number] {
  let ordered: number[];
  let controlNibble: number;
  if (unitBytes === 8) {
    if (start === 0) {
      ordered = [staged[13], staged[12], staged[9], staged[8], staged[5], staged[4], staged[1], staged[0] & 0x0f];
      controlNibble = staged[0] >> 4;
    } else {
      ordered = [staged[15], staged[14], staged[11], staged[10], staged[7], staged[6], staged[3], staged[2] & 0x0f];
      controlNibble = staged[2] >> 4;
    }
  } else if (start === 0) {
    ordered = [staged[9], staged[8], staged[5], staged[4], staged[1], staged[0] & 0x0f];
    controlNibble = staged[0] >> 4;
  } else {
    ordered = [staged[11], staged[10], staged[7], staged[6], staged[3], staged[2] & 0x0f];
    controlNibble = staged[2] >> 4;
  }
  return [ordered, controlNibble];
}

/**
 * Reconstruct one 8-sample half-window from explicit code words. Shared by the
 * decoder (codes parsed from the packed payload) and the encoder (codes chosen
 * by the quantiser), so the two cannot drift.
 */
function reconstructWindow(
  family: string,
  exponent: number,
  unitBytes: number,
  effective: number[],
  codes: number[],
  previous: number
): [number[], number] {
  const bases = codes.map((code, i) => dequant(code, effective[i], exponent, unitBytes));
  const decoded = new Array<number>(8).fill(0);
  decoded[7] = s16(bases[7]);
  if (family === 'B' || family === 'C' || (family === 'D' && exponent === 10)) {
    decoded[3] = s16(bases[3]);
  } else {
    decoded[3] = s16(bases[3] + avg16(previous, decoded[7]));
  }
  if (family === 'B') {
    decoded[1] = s16(bases[1]);
    decoded[5] = s16(bases[5]);
  } else {
    decoded[1] = s16(bases[1] + avg16(previous, decoded[3]));
    decoded[5] = s16(bases[5] + avg16(decoded[3], decoded[7]));
  }
  const pairs: Array<[number, number, number]> = [[0, -1, 1], [2, 1, 3], [4, 3, 5], [6, 5, 7]];
  for (const [index, leftIndex, rightIndex] of pairs) {
    const left = leftIndex < 0 ? previous : decoded[leftIndex];
    decoded[index] = predictiveAdd(family, bases[index], avg16(left, decoded[rightIndex]), index);
  }
  return [decoded, decoded[7]];
}

function decodeWindow(
  staged: Uint8Array,
  start: number,
  previous: number,
  family: string,
  exponent: number,
  unitBytes: number
): [number[], number] {
  const widths = unitBytes === 8 ? PREDICTIVE_WIDTHS_BASE[family] || [] : baseWidths(family);
  const [ordered, controlNibble] = windowPayload(staged, start, unitBytes);
  // Read the packed payload LSB-first, one bit at a time. This is exact for the
  // 44-bit unit-6 window and the 60-bit unit-8 window (a float accumulator would
  // lose precision beyond 2^53).
  let bit = 0;
  const readBits = (count: number): number => {
    let value = 0;
    for (let i = 0; i < count; i++) {
      value |= ((ordered[bit >> 3] >> (bit & 7)) & 1) << i;
      bit++;
    }
    return value;
  };
  const codes: number[] = widths.map((width) => readBits(width));
  const effective = widths.slice();
  const extra = q14ExtraBitCount(family, exponent);
  if (extra) {
    codes[7] += (controlNibble % 2 ** extra) * 2 ** widths[7];
    effective[7] += extra;
  }
  return reconstructWindow(family, exponent, unitBytes, effective, codes, previous);
}

// ---- Family A: verbatim bit-grid (MSB-first bit indices per sample) ----

const FAMILY_A_BIT_LAYOUT: number[][] = [
  [75, 76, 77, 78, 79],
  [69, 70, 71, 72, 73, 74],
  [64, 65, 66, 67, 68],
  [42, 43, 44, 45, 46, 47],
  [37, 38, 39, 40, 41],
  [15, 32, 33, 34, 35, 36],
  [10, 11, 12, 13, 14],
  [4, 5, 6, 7, 8, 9],
  [91, 92, 93, 94, 95],
  [85, 86, 87, 88, 89, 90],
  [80, 81, 82, 83, 84],
  [58, 59, 60, 61, 62, 63],
  [53, 54, 55, 56, 57],
  [31, 48, 49, 50, 51, 52],
  [26, 27, 28, 29, 30],
  [20, 21, 22, 23, 24, 25],
];

function decodeFamilyA(block: Uint8Array): [number[], number] {
  let bits = 0n;
  for (let i = 0; i < SP303_BLOCK_BYTES; i++) bits = (bits << 8n) | BigInt(block[i]);
  const decoded: number[] = [];
  for (const positions of FAMILY_A_BIT_LAYOUT) {
    let code = 0;
    for (const bitIndex of positions) {
      code = (code << 1) | Number((bits >> BigInt(95 - bitIndex)) & 1n);
    }
    const width = positions.length;
    const signed = signExtend(code, width);
    const shift = 16 - width;
    decoded.push(s16(signed * 2 ** shift + 2 ** (shift - 1)));
  }
  return [decoded, decoded[decoded.length - 1]];
}

export function decodeBlock(block: Uint8Array, previous: number, unitBytes = 6): [number[], number] {
  const control = parseControl(block, unitBytes);
  if (control.family === 'A') {
    const [decoded, next] = decodeFamilyA(block);
    return [decoded, next];
  }
  if (control.family !== 'B' && control.family !== 'C' && control.family !== 'D' && control.family !== 'E' && control.family !== 'F') {
    return [new Array(SP303_SAMPLES_PER_BLOCK).fill(0), previous];
  }
  const staged = Uint8Array.from(block.slice(0, unitBytes * 2));
  const [first, firstPrev] = decodeWindow(staged, 0, previous, control.family, control.exponent, unitBytes);
  const [second, secondPrev] = decodeWindow(staged, 2, firstPrev, control.family, control.exponent, unitBytes);
  return [first.concat(second), secondPrev];
}

// ---- Page framing + SMPINFO slot table ----

export function stripPageTrailers(data: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let start = 0; start < data.length; start += SP303_PAGE_BYTES) {
    const end = Math.min(start + SP303_PAGE_AUDIO_BYTES, data.length);
    chunks.push(data.slice(start, end));
    total += end - start;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Decode a trailer-free STANDARD block stream to PCM samples. */
export function decodeStandardStream(data: Uint8Array): number[] {
  let previous = 0;
  const samples: number[] = [];
  for (let off = 0; off + SP303_BLOCK_BYTES <= data.length; off += SP303_BLOCK_BYTES) {
    const [decoded, next] = decodeBlock(data.slice(off, off + SP303_BLOCK_BYTES), previous);
    previous = next;
    for (const s of decoded) samples.push(s);
  }
  return samples;
}

/**
 * Decode a trailer-free block stream with an explicit unit size:
 * unit-6 = 12-byte SP-303 STANDARD blocks, unit-8 = 16-byte SP-404 OG `.SPD`.
 */
export function decodeBlockStream(data: Uint8Array, unitBytes = 6): number[] {
  const blockBytes = unitBytes * 2;
  let previous = 0;
  const samples: number[] = [];
  for (let off = 0; off + blockBytes <= data.length; off += blockBytes) {
    const [decoded, next] = decodeBlock(data.slice(off, off + blockBytes), previous, unitBytes);
    previous = next;
    for (const s of decoded) samples.push(s);
  }
  return samples;
}

export interface Sp303Slot {
  index: number;
  bank: 'C' | 'D';
  pad: number;
  sampleLen: number;
  loopStart: number;
  rateField: number;
  volume: number;
  stereo: boolean;
  gate: boolean;
  loop: boolean;
  reverse: boolean;
  empty: boolean;
}

function getU32BE(d: Uint8Array, off: number): number {
  return ((d[off] * 0x1000000 + (d[off + 1] << 16) + (d[off + 2] << 8) + d[off + 3]) >>> 0);
}

function getU16BE(d: Uint8Array, off: number): number {
  return (d[off] << 8) + d[off + 1];
}

/** Parse SMPINFO0.SP0: scan 1KB blocks for the current state, decode 16 slot records. */
export function parseSmpInfo(data: Uint8Array): { slots: Sp303Slot[]; blockOffset: number } {
  let current = 0;
  for (let off = 0; off + 4 <= data.length; off += 0x400) {
    if (data[off] === 0xff && data[off + 1] === 0xff && data[off + 2] === 0xff && data[off + 3] === 0xff) {
      break;
    }
    current = off;
  }
  const slots: Sp303Slot[] = [];
  for (let n = 0; n < SP303_SLOT_COUNT; n++) {
    const o = current + n * SP303_PAD_RECORD_SIZE;
    const sampleLen = getU32BE(data, o + 0x0c);
    const loopStart = getU32BE(data, o + 0x10);
    const rateField = getU16BE(data, o + 0x20);
    slots.push({
      index: n,
      bank: n < 8 ? 'C' : 'D',
      pad: (n % 8) + 1,
      sampleLen,
      loopStart,
      rateField,
      volume: data[o + 0x23],
      stereo: data[o + 0x24] !== 0,
      gate: data[o + 0x25] !== 0,
      loop: data[o + 0x26] !== 0,
      reverse: data[o + 0x27] !== 0,
      empty: sampleLen === 0,
    });
  }
  return { slots, blockOffset: current };
}

/** Playable sample count for a slot: len/12 blocks x 16 samples. */
export function playableSamples(sampleLen: number): number {
  return Math.floor(sampleLen / SP303_BLOCK_BYTES) * SP303_SAMPLES_PER_BLOCK;
}

/** Decode one mono SMPxxxxL.SP0 file (STANDARD framing), trimmed to the slot length. */
export function decodeSmpFile(data: Uint8Array, sampleLen: number): number[] {
  const audio = stripPageTrailers(data);
  const useLen = Math.min(sampleLen, audio.length);
  const full = decodeStandardStream(audio.slice(0, useLen - (useLen % SP303_BLOCK_BYTES)));
  return full.slice(0, playableSamples(sampleLen));
}

export interface Sp303SlotSpec {
  index: number; // 0-15 (bank C = 0-7, D = 8-15)
  sampleLen: number; // audio bytes, trailer-free, multiple of 12
  loopStart: number; // byte offset; equals sampleLen for one-shot
  volume: number; // 0-127
  stereo: boolean;
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

function setU32BE(d: Uint8Array, off: number, v: number): void {
  d[off] = Math.floor(v / 0x1000000) % 256;
  d[off + 1] = Math.floor(v / 0x10000) % 256;
  d[off + 2] = Math.floor(v / 0x100) % 256;
  d[off + 3] = v % 256;
}

function setU16BE(d: Uint8Array, off: number, v: number): void {
  d[off] = Math.floor(v / 0x100) % 256;
  d[off + 1] = v % 256;
}

/** flags = nearest power of 2 to (sample_len x 1200 / 312500). */
export function slotFlags(sampleLen: number): number {
  if (sampleLen <= 0) return 0x100;
  const target = (sampleLen * 1200) / 312500;
  let p = 1;
  while (p < target) p *= 2;
  const lower = p / 2;
  return target - lower < p - target ? lower : p;
}

/** Empty-slot template (hardware writes the params template even when empty). */
function emptySlotRecord(): Uint8Array {
  const out = new Uint8Array(SP303_PAD_RECORD_SIZE);
  setU32BE(out, 0x00, 0);
  setU32BE(out, 0x04, 0);
  setU32BE(out, 0x08, 0);
  setU32BE(out, 0x0c, 0);
  setU32BE(out, 0x10, 0);
  setU32BE(out, 0x14, 0);
  setU32BE(out, 0x18, 0x100);
  out[0x1c] = 0x04; out[0x1d] = 0xb0; out[0x1e] = 0x04; out[0x1f] = 0xb0;
  setU32BE(out, 0x20, (4410 << 16) | 0x0600);
  out[0x23] = 127;
  out[0x24] = 0;
  out[0x25] = 0;
  out[0x26] = 0;
  out[0x27] = 0;
  out[0x28] = 0x00; out[0x29] = 0x00; out[0x2a] = 0x40; out[0x2b] = 0x00;
  out[0x2c] = 0x03; out[0x2d] = 0x00; out[0x2e] = 0x00; out[0x2f] = 0x00;
  return out;
}

/**
 * Build SMPINFO0.SP0 (64 KB): block 0 with 16 slot records + pad mapping,
 * rest filled with 0xFF (Dr.Sidekick-compatible single-block form).
 */
export function buildSmpInfo(specs: Sp303SlotSpec[]): Uint8Array {
  const out = new Uint8Array(SP303_SMPINFO_SIZE);
  out.fill(0xff);
  const byIndex = new Map(specs.map((s) => [s.index, s]));
  for (let n = 0; n < SP303_SLOT_COUNT; n++) {
    const o = n * SP303_PAD_RECORD_SIZE;
    const spec = byIndex.get(n);
    if (!spec || spec.sampleLen <= 0) {
      out.set(emptySlotRecord(), o);
      continue;
    }
    const rec = emptySlotRecord();
    const view = rec;
    setU32BE(view, 0x0c, spec.sampleLen);
    setU32BE(view, 0x10, spec.loopStart);
    setU32BE(view, 0x14, spec.sampleLen);
    setU32BE(view, 0x18, slotFlags(spec.sampleLen));
    view[0x23] = Math.max(0, Math.min(127, Math.round(spec.volume)));
    view[0x24] = spec.stereo ? 1 : 0;
    view[0x25] = spec.gate ? 1 : 0;
    view[0x26] = spec.loop ? 1 : 0;
    view[0x27] = spec.reverse ? 1 : 0;
    out.set(view, o);
  }
  // Pad mapping table at 0x0300: opcode B0 04 02 + pad number, 1:1 default.
  for (let n = 0; n < SP303_SLOT_COUNT; n++) {
    const o = 0x0300 + n * 4;
    out[o] = 0xb0; out[o + 1] = 0x04; out[o + 2] = 0x02; out[o + 3] = n + 1;
  }
  // 0x0340-0x035F: reserved FF (already filled)
  // 0x0360-0x037F: reserved 00
  out.fill(0x00, 0x0360, 0x0380);
  // 0x0380-0x03FF: DSP command list — zeros (device accepts; hardware rewrites)
  out.fill(0x00, 0x0380, 0x0400);
  return out;
}

/**
 * PTNINFO0.SP0 — 64-byte pad → slot map (16 × `B0 04 02 nn`).
 * Byte-identical to the pad-mapping table the machine keeps at SMPINFO0 offset
 * 0x0300; hardware cards carry both, so we emit both.
 */
export function buildPtnInfo(): Uint8Array {
  const out = new Uint8Array(SP303_SLOT_COUNT * 4);
  for (let n = 0; n < SP303_SLOT_COUNT; n++) {
    out[n * 4] = 0xb0;
    out[n * 4 + 1] = 0x04;
    out[n * 4 + 2] = 0x02;
    out[n * 4 + 3] = n + 1;
  }
  return out;
}

/** Card-root filename for a slot: SMPxxxxL.SP0 / SMPxxxxR.SP0 (uppercase hex). */
export function slotFilename(index: number, channel: 'L' | 'R'): string {
  return `SMP${index.toString(16).toUpperCase().padStart(4, '0')}${channel}.SP0`;
}

// ---------------------------------------------------------------------------
// STANDARD (unit-6) RDAC encoder
//
// White-room encoder built on the verified decoder (analysis-by-synthesis):
// for every 12-byte block we try each legal predictive control byte, quantise
// the 16 target samples greedily in decoder order, then score the assembled
// block with the real `decodeBlock` and keep the best.  Because the machine
// merely runs the matching decoder, a self-consistent stream is a valid stream.
// ---------------------------------------------------------------------------

interface ControlOption {
  control: number;
  family: string;
  exponent: number;
  extra: number;
  highNibble0: number;
  highNibble1: number;
  extraBits0: number;
  extraBits1: number;
}

const CONTROL_OPTIONS_CACHE = new Map<number, ControlOption[]>();

/**
 * Smallest exponent the firmware can represent.
 *
 * `dequant()` computes `shift = exponent - unitBytes + 4`; a negative shift means
 * a step smaller than one PCM unit (e.g. 0.25 for unit-8/E2), which a real
 * decoder cannot express with an integer shift — the hardware's exponent table
 * simply starts at the first step >= 1. Measured on real cards, this holds
 * exactly: a machine-written SP-404 OG card (unit-8) never emits E2, E3, F1,
 * F2 or F3 (26 groups in 8.7M blocks), and a machine-written SP-303 card
 * (unit-6) never emits F1 while it happily uses E2/E3/F2/F3 (step >= 1 there).
 * Emitting such a control byte produces a block the hardware is not known to be
 * able to decode, so the encoders must stay at or above this exponent.
 */
function minLegalExponent(unitBytes: number): number {
  return unitBytes - 4;
}

/** Every distinct achievable block configuration (family/exponent/extra bits). */
function controlOptions(unitBytes = 6): ControlOption[] {
  const cached = CONTROL_OPTIONS_CACHE.get(unitBytes);
  if (cached) return cached;
  const options: ControlOption[] = [];
  const seen = new Set<string>();
  for (let control = 0; control < 256; control++) {
    const probe = new Uint8Array(unitBytes * 2);
    probe[0] = control & 0xf0;
    probe[2] = (control & 0x0f) << 4;
    const parsed = parseControl(probe, unitBytes);
    if (!'BCDEF'.includes(parsed.family)) continue;
    // Never emit a control byte whose exponent has no representable step in the
    // firmware's table (see minLegalExponent): the hardware is not known to be
    // able to decode such a block.
    if (parsed.exponent < minLegalExponent(unitBytes)) continue;
    const extra = q14ExtraBitCount(parsed.family, parsed.exponent);
    if (extra > 2) continue;
    const highNibble0 = control >> 4;
    const highNibble1 = control & 0x0f;
    const extraBits0 = highNibble0 & ((1 << extra) - 1);
    const extraBits1 = highNibble1 & ((1 << extra) - 1);
    const key = `${parsed.family}|${parsed.exponent}|${extra}|${extraBits0}|${extraBits1}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      control,
      family: parsed.family,
      exponent: parsed.exponent,
      extra,
      highNibble0,
      highNibble1,
      extraBits0,
      extraBits1,
    });
  }
  CONTROL_OPTIONS_CACHE.set(unitBytes, options);
  return options;
}

/** Invert `dequant` to a nearby code word for a desired base value. */
function inverseDequant(neededBase: number, width: number, exponent: number, unitBytes: number): number {
  const shift = exponent - unitBytes + 4;
  let value: number;
  if (shift >= 0) {
    const midpoint = shift ? 1 << (shift - 1) : 0;
    value = Math.round((neededBase - midpoint) / 2 ** shift);
  } else {
    value = neededBase * 2 ** -shift;
  }
  const mod = 2 ** width;
  return ((value % mod) + mod) % mod;
}

interface EncodedWindow {
  codes: number[];
  next: number;
  /** Reconstructed samples (index 0..7 of the half-window). */
  decoded: number[];
  /** High bits carried by the control nibble for code 7. */
  high7: number;
}

/**
 * Greedy per-sample code selection for one half-window, following the decoder's
 * dependency order (7, 3, 1, 5, 0, 2, 4, 6).
 */
function encodeWindow(
  target: number[],
  previous: number,
  family: string,
  exponent: number,
  forcedHigh7: number,
  unitBytes = 6,
  opts: { refine?: boolean; autoHigh7?: boolean } = {}
): EncodedWindow {
  const refine = opts.refine !== false;
  const autoHigh7 = opts.autoHigh7 === true;
  const widths = unitBytes === 8 ? PREDICTIVE_WIDTHS_BASE[family] || [] : baseWidths(family);
  const extra = q14ExtraBitCount(family, exponent);
  const effective = widths.slice();
  effective[7] += extra;
  const codes = new Array<number>(8).fill(0);
  const decoded = new Array<number>(8).fill(0);
  let high7 = forcedHigh7;

  const reconstructAt = (index: number, base: number): number => {
    switch (index) {
      case 7:
        return s16(base);
      case 3:
        if (family === 'B' || family === 'C' || (family === 'D' && exponent === 10)) return s16(base);
        return s16(base + avg16(previous, decoded[7]));
      case 1:
        if (family === 'B') return s16(base);
        return s16(base + avg16(previous, decoded[3]));
      case 5:
        if (family === 'B') return s16(base);
        return s16(base + avg16(decoded[3], decoded[7]));
      case 0:
        return predictiveAdd(family, base, avg16(previous, decoded[1]), 0);
      case 2:
        return predictiveAdd(family, base, avg16(decoded[1], decoded[3]), 2);
      case 4:
        return predictiveAdd(family, base, avg16(decoded[3], decoded[5]), 4);
      default:
        return predictiveAdd(family, base, avg16(decoded[5], decoded[7]), 6);
    }
  };

  const averageFor = (index: number): number => {
    switch (index) {
      case 7:
        return 0;
      case 3:
        return family === 'B' || family === 'C' || (family === 'D' && exponent === 10)
          ? 0
          : avg16(previous, decoded[7]);
      case 1:
        return family === 'B' ? 0 : avg16(previous, decoded[3]);
      case 5:
        return family === 'B' ? 0 : avg16(decoded[3], decoded[7]);
      case 0:
        return avg16(previous, decoded[1]);
      case 2:
        return avg16(decoded[1], decoded[3]);
      case 4:
        return avg16(decoded[3], decoded[5]);
      default:
        return avg16(decoded[5], decoded[7]);
    }
  };

  const statusOrder = [7, 3, 1, 5, 0, 2, 4, 6];
  for (const index of statusOrder) {
    const width = effective[index];
    if (index === 7 && autoHigh7) {
      // Index 7 has no neighbour average, so its ideal code follows straight
      // from the target: split it into the free low bits and the carried high
      // bits instead of enumerating every control variant.
      const ideal = inverseDequant(target[7], width, exponent, unitBytes);
      codes[7] = ideal;
      decoded[7] = s16(dequant(ideal, width, exponent, unitBytes));
      high7 = extra ? Math.floor(ideal / 2 ** widths[7]) : 0;
      continue;
    }
    const freeWidth = index === 7 && extra ? widths[7] : width;
    const freeMask = 2 ** freeWidth;
    const neededBase = target[index] - averageFor(index);
    const center = inverseDequant(neededBase, width, exponent, unitBytes) % freeMask;
    let bestCode = center;
    let bestBase = dequant(center, width, exponent, unitBytes);
    if (!refine) {
      codes[index] = bestCode;
      decoded[index] = reconstructAt(index, bestBase);
      continue;
    }
    let bestErr = Math.abs(reconstructAt(index, bestBase) - target[index]);
    for (let delta = -3; delta <= 3; delta++) {
      if (delta === 0) continue;
      const low = ((center + delta) % freeMask + freeMask) % freeMask;
      const code = index === 7 && extra ? low + forcedHigh7 * freeMask : low;
      const base = dequant(code, width, exponent, unitBytes);
      const err = Math.abs(reconstructAt(index, base) - target[index]);
      if (err < bestErr) {
        bestErr = err;
        bestCode = code;
        bestBase = base;
      }
    }
    codes[index] = bestCode;
    decoded[index] = reconstructAt(index, bestBase);
  }
  return { codes, next: decoded[7], decoded, high7 };
}

/**
 * Pack a window's 8 codes (only the low `widths[i]` bits each) into the payload
 * bytes. `byteOrder` lists the payload slots LSB-first; the trailing entry is
 * shared — its low nibble is payload, its high nibble carries the control.
 * Written bit by bit so the 60-bit unit-8 window stays exact (a float
 * accumulator would lose precision past 2^53).
 */
function packWindow(
  block: Uint8Array,
  codes: number[],
  widths: number[],
  byteOrder: number[],
  lowNibbleByte: number,
  highNibble: number
): void {
  const ordered = new Array<number>(byteOrder.length + 1).fill(0);
  let bit = 0;
  for (let i = 0; i < 8; i++) {
    const code = codes[i] % 2 ** widths[i];
    for (let k = 0; k < widths[i]; k++) {
      ordered[bit >> 3] |= ((code >> k) & 1) << (bit & 7);
      bit++;
    }
  }
  for (let j = 0; j < byteOrder.length; j++) block[byteOrder[j]] = ordered[j];
  block[lowNibbleByte] = (highNibble << 4) | (ordered[byteOrder.length] & 0x0f);
}

function packBlock(
  family: string,
  codes0: number[],
  codes1: number[],
  unitBytes: number,
  highNibble0: number,
  highNibble1: number
): Uint8Array {
  const widths = unitBytes === 8 ? PREDICTIVE_WIDTHS_BASE[family] || [] : baseWidths(family);
  const block = new Uint8Array(unitBytes * 2);
  if (unitBytes === 8) {
    packWindow(block, codes0, widths, [13, 12, 9, 8, 5, 4, 1], 0, highNibble0);
    packWindow(block, codes1, widths, [15, 14, 11, 10, 7, 6, 3], 2, highNibble1);
  } else {
    packWindow(block, codes0, widths, [9, 8, 5, 4, 1], 0, highNibble0);
    packWindow(block, codes1, widths, [11, 10, 7, 6, 3], 2, highNibble1);
  }
  return block;
}

/** Encode one 12-byte family-A (verbatim) block for 16 samples. */
export function encodeFamilyA(target: number[]): Uint8Array {
  const control = 0xef;
  const highNibble0 = control >> 4;
  const highNibble1 = control & 0x0f;
  let bits = 0n;
  for (let i = 0; i < FAMILY_A_BIT_LAYOUT.length; i++) {
    const positions = FAMILY_A_BIT_LAYOUT[i];
    const width = positions.length;
    const shift = 16 - width;
    const step = 2 ** shift;
    const midpoint = 2 ** (shift - 1);
    const half = 2 ** (width - 1);
    let code = Math.round((target[i] - midpoint) / step);
    if (code > half - 1) code = half - 1;
    if (code < -half) code = -half;
    const masked = code & (2 ** width - 1);
    for (let k = 0; k < width; k++) {
      if ((masked >> (width - 1 - k)) & 1) bits |= 1n << BigInt(95 - positions[k]);
    }
  }
  // Bit indices 0-3 and 16-19 are unused by payload and carry the control nibbles.
  for (let k = 0; k < 4; k++) {
    if ((highNibble0 >> (3 - k)) & 1) bits |= 1n << BigInt(95 - k);
    if ((highNibble1 >> (3 - k)) & 1) bits |= 1n << BigInt(95 - (16 + k));
  }
  const block = new Uint8Array(SP303_BLOCK_BYTES);
  for (let j = 0; j < SP303_BLOCK_BYTES; j++) {
    block[j] = Number((bits >> BigInt((11 - j) * 8)) & 0xffn);
  }
  return block;
}

/**
 * Encode 16 samples as one RDAC block, returning the carried state.
 * `unitBytes` selects the unit size (6 = SP-303 12-byte block, 8 = SP-404 OG
 * 16-byte block).  Every legal control byte is tried and the lowest-error
 * reconstruction wins, so the stream is always decoder-consistent.
 */
export function encodeBlock(target: number[], previous: number, unitBytes = 6): [Uint8Array, number] {
  let bestBlock: Uint8Array | null = null;
  let bestNext = previous;
  let bestScore = Infinity;
  const consider = (block: Uint8Array) => {
    const [decoded, next] = decodeBlock(block, previous, unitBytes);
    let score = 0;
    for (let i = 0; i < 16; i++) {
      const d = decoded[i] - target[i];
      score += d * d;
    }
    if (score < bestScore) {
      bestScore = score;
      bestBlock = block;
      bestNext = next;
    }
  };
  // Family A is a verbatim layout unique to the 12-byte unit-6 block.
  if (unitBytes === 6) consider(encodeFamilyA(target));
  const options = controlOptions(unitBytes);
  for (const option of options) {
    let window0: EncodedWindow;
    let window1: EncodedWindow;
    try {
      window0 = encodeWindow(target.slice(0, 8), previous, option.family, option.exponent, option.extraBits0, unitBytes);
      window1 = encodeWindow(target.slice(8, 16), window0.next, option.family, option.exponent, option.extraBits1, unitBytes);
    } catch {
      continue;
    }
    consider(packBlock(option.family, window0.codes, window1.codes, unitBytes, option.highNibble0, option.highNibble1));
  }
  if (bestBlock === null) {
    // No option fit (should not happen): fall back to a silent payload block.
    if (unitBytes === 6) {
      bestBlock = encodeFamilyA(target);
    } else {
      const fallback = options[0];
      bestBlock = fallback
        ? packBlock(fallback.family, new Array<number>(8).fill(0), new Array<number>(8).fill(0), unitBytes, fallback.highNibble0, fallback.highNibble1)
        : new Uint8Array(unitBytes * 2);
    }
  }
  return [bestBlock, bestNext];
}

/** Encode a PCM sample array (16-bit values) to a trailer-free STANDARD stream. */
export function encodeStandardStream(
  samples: number[] | Int16Array,
  onProgress?: (done: number, total: number) => void
): Uint8Array {
  const total = Math.floor(samples.length / SP303_SAMPLES_PER_BLOCK) * SP303_SAMPLES_PER_BLOCK;
  const blocks = total / SP303_SAMPLES_PER_BLOCK;
  const out = new Uint8Array(blocks * SP303_BLOCK_BYTES);
  const target = new Array<number>(SP303_SAMPLES_PER_BLOCK);
  let previous = 0;
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < SP303_SAMPLES_PER_BLOCK; i++) target[i] = samples[b * SP303_SAMPLES_PER_BLOCK + i];
    const [block, next] = encodeBlock(target, previous);
    previous = next;
    out.set(block, b * SP303_BLOCK_BYTES);
    // Progress only: called every 32 blocks (512 samples) to stay free.
    if (onProgress && (b & 31) === 31) onProgress(b + 1, blocks);
  }
  onProgress?.(blocks, blocks);
  return out;
}

/**
 * Encode PCM to a trailer-free block stream.  `unitBytes` selects the RDAC unit
 * size: 6 for SP-303 STANDARD blocks (12 bytes / 16 samples), 8 for the
 * SP-404 OG card format (16 bytes / 16 samples).
 */
export function encodeBlockStream(samples: number[] | Int16Array, unitBytes = 6): Uint8Array {
  const perBlock = SP303_SAMPLES_PER_BLOCK;
  const blockBytes = unitBytes * 2;
  const total = Math.floor(samples.length / perBlock) * perBlock;
  const blocks = total / perBlock;
  const out = new Uint8Array(blocks * blockBytes);
  const target = new Array<number>(perBlock);
  let previous = 0;
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < perBlock; i++) target[i] = samples[b * perBlock + i];
    const [block, next] = encodeBlock(target, previous, unitBytes);
    previous = next;
    out.set(block, b * blockBytes);
  }
  return out;
}

// ---- Fast encoder for large payloads (SP-404 OG unit-8 cards) ----
//
// The exhaustive `encodeBlock` tries all 250 distinct control variants per
// block.  Only 31 (family, exponent) groups differ in bit layout, and a
// variant's "extra bits" merely pick the high bits of code 7 — which the greedy
// can derive directly from the target.  Grouping the search, dropping the ±3
// refinement around the ideal code and scoring from the reconstruction (rather
// than re-decoding the packed block) makes this ~60x faster for near-identical
// output.

interface ControlGroup {
  family: string;
  exponent: number;
  extra: number;
  control: number;
}

const FAST_GROUP_CACHE = new Map<number, ControlGroup[]>();

function fastGroups(unitBytes: number): ControlGroup[] {
  const cached = FAST_GROUP_CACHE.get(unitBytes);
  if (cached) return cached;
  const groups: ControlGroup[] = [];
  const seen = new Set<string>();
  for (const option of controlOptions(unitBytes)) {
    const key = `${option.family}|${option.exponent}`;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push({ family: option.family, exponent: option.exponent, extra: option.extra, control: option.control });
  }
  FAST_GROUP_CACHE.set(unitBytes, groups);
  return groups;
}

const FAST_OPTS = { refine: false, autoHigh7: true };

/** Mean-squared error under which the previous block's group is reused as-is. */
const FAST_ACCEPT_MSE = 1;

/**
 * Fast RDAC block encoder: returns the packed block, the carried state and the
 * winning group index (pass it back as `hint` for the following block).
 */
export function encodeBlockFast(
  target: number[],
  previous: number,
  unitBytes = 8,
  hint = -1,
  acceptMse = FAST_ACCEPT_MSE
): [Uint8Array, number, number] {
  const groups = fastGroups(unitBytes);
  const evaluate = (group: ControlGroup): { block: Uint8Array; next: number; mse: number } | null => {
    let w0: EncodedWindow;
    let w1: EncodedWindow;
    try {
      w0 = encodeWindow(target.slice(0, 8), previous, group.family, group.exponent, 0, unitBytes, FAST_OPTS);
      w1 = encodeWindow(target.slice(8, 16), w0.next, group.family, group.exponent, 0, unitBytes, FAST_OPTS);
    } catch {
      return null;
    }
    let mse = 0;
    for (let i = 0; i < 8; i++) {
      const d0 = w0.decoded[i] - target[i];
      const d1 = w1.decoded[i] - target[8 + i];
      mse += d0 * d0 + d1 * d1;
    }
    // The control byte's nibbles each carry their window's high code-7 bits in
    // their low `extra` bits; keep the family/exponent bits untouched.
    const extraMask = (1 << group.extra) - 1;
    const nibble0 = ((group.control >> 4) & ~extraMask) | (w0.high7 & extraMask);
    const nibble1 = ((group.control & 0x0f) & ~extraMask) | (w1.high7 & extraMask);
    return {
      block: packBlock(group.family, w0.codes, w1.codes, unitBytes, nibble0, nibble1),
      next: w1.next,
      mse,
    };
  };

  let best: { block: Uint8Array; next: number; mse: number } | null = null;
  let bestGroup = -1;
  if (hint >= 0 && hint < groups.length) {
    const carried = evaluate(groups[hint]);
    if (carried && carried.mse <= acceptMse) return [carried.block, carried.next, hint];
    best = carried;
    bestGroup = hint;
  }
  for (let g = 0; g < groups.length; g++) {
    if (g === bestGroup) continue;
    const result = evaluate(groups[g]);
    if (!result) continue;
    if (best === null || result.mse < best.mse) {
      best = result;
      bestGroup = g;
    }
    if (result.mse === 0) break;
  }
  if (best === null) {
    // Nothing encoded (should not happen): emit a silent payload block.
    const group = groups[0];
    best = {
      block: group
        ? packBlock(group.family, new Array<number>(8).fill(0), new Array<number>(8).fill(0), unitBytes, group.control & 0xf0, group.control & 0x0f)
        : new Uint8Array(unitBytes * 2),
      next: previous,
      mse: 0,
    };
    bestGroup = 0;
  }
  return [best.block, best.next, bestGroup];
}

/** `encodeBlockStream` using the fast per-block search. */
export function encodeBlockStreamFast(
  samples: number[] | Int16Array,
  unitBytes = 8,
  acceptMse = FAST_ACCEPT_MSE,
  onProgress?: (done: number, total: number) => void
): Uint8Array {
  const perBlock = SP303_SAMPLES_PER_BLOCK;
  const blockBytes = unitBytes * 2;
  const total = Math.floor(samples.length / perBlock) * perBlock;
  const blocks = total / perBlock;
  const out = new Uint8Array(blocks * blockBytes);
  const target = new Array<number>(perBlock);
  let previous = 0;
  let hint = -1;
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < perBlock; i++) target[i] = samples[b * perBlock + i];
    const [block, next, group] = encodeBlockFast(target, previous, unitBytes, hint, acceptMse);
    previous = next;
    hint = group;
    out.set(block, b * blockBytes);
    // Progress only: called every 32 blocks (512 samples) to stay free.
    if (onProgress && (b & 31) === 31) onProgress(b + 1, blocks);
  }
  onProgress?.(blocks, blocks);
  return out;
}

/** Wrap a trailer-free audio stream in 512-byte pages (504 audio + 8 zero bytes). */
export function frameStandardStream(audio: Uint8Array): Uint8Array {
  const pages = Math.max(1, Math.ceil(audio.length / SP303_PAGE_AUDIO_BYTES));
  const out = new Uint8Array(pages * SP303_PAGE_BYTES);
  for (let p = 0; p < pages; p++) {
    const start = p * SP303_PAGE_AUDIO_BYTES;
    const len = Math.max(0, Math.min(SP303_PAGE_AUDIO_BYTES, audio.length - start));
    if (len > 0) out.set(audio.subarray(start, start + len), p * SP303_PAGE_BYTES);
  }
  return out;
}

/** Encode PCM samples into a card-ready `SMPxxxxL/R.SP0` file (STANDARD mode). */
export function buildSmpFile(
  samples: number[] | Int16Array,
  onProgress?: (done: number, total: number) => void
): { data: Uint8Array; sampleLen: number } {
  // The fast block search was developed for the OG unit-8 path and is now
  // shared with the 303 unit-6 STANDARD path (~60x faster than the exhaustive
  // search). Decoded PCM is closer to the source than the exhaustive variant
  // on the reference card; the card framing is unchanged.
  const audio = encodeBlockStreamFast(samples, 6, FAST_ACCEPT_MSE, onProgress);
  return { data: frameStandardStream(audio), sampleLen: audio.length };
}
