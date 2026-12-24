/**
 * Roland SP-404MK2 native PROJECT export (reverse-engineered, device-validated).
 *
 * Generates an importable IMPORT PROJECT folder:
 *   IMPORT/<ProjectName>/PADCONF.BIN  (RFPD, 52000 bytes, internal form)
 *   IMPORT/<ProjectName>/SMPL/BANK<b>-<p>.SMP (RFWV, 48kHz 16-bit BE PCM)
 *   IMPORT/<ProjectName>/PTN/          (empty, patterns)
 *
 * Copy the <ProjectName> folder into the SD card IMPORT/ folder, then on the
 * MK2: SHIFT+13 > IMPORT > IMPORT from SD-CARD > PROJECT.
 *
 * Format references (byte-level):
 * - ConvertWithMoss (LGPLv3, Jürgen Moßgraber): SP404Mk2Creator / SP404Mk2Detector /
 *   SP404Mk2Constants + documentation/design/SP404MK2_FORMAT.md — RFPD/RFWV layout,
 *   record fields, RFWV header. Reimplemented here in TypeScript from the spec
 *   (no Java code copied).
 * - gsterlin/sp404mk2-tools — independent PADCONF.BIN diff log (firmware 5.01).
 * - ciscoittech/sp404mk2-sample-agent — Python read/write reference.
 * - DECISIVE: real device EXPORT/PROJECT/P16_WEDDING/PADCONF.BIN (52000 B, v3,
 *   header 0xA0 + 160x172 records + 160x24 names + 160x128 fixed trailer).
 *   Field-by-field discriminator analysis (97 used vs 63 empty pads):
 *   END/END2 = file size (0 when empty), START/LOOP_START = 512 (0 when empty),
 *   empty VOL = 127, empty GATE = 1, empty BPM = project tempo.
 * - DECISIVE #2: hardware-imported PROJECT_16/PADCONF.BIN (same 12 samples):
 *   name block NUL-padded (empty = 23 spaces + NUL), trailer all-0xFF.
 *   The earlier 31488 B v2 form imported as EMPTY pads on this unit.
 * - DECISIVE #3: gsterlin PADCONF022/023 (attack 1, hold 64, release 127) and
 *   firmware v5.52: attack/hold/release = u32 at +0x58/+0x5C/+0x60. (The
 *   PADCONF_LIST.TXT diff log prints absolute offsets 4 bytes high; the raw
 *   files are authoritative.) Mute group = u32 at +0x1C (0 = none, 1-10 =
 *   A-J hardware colors), verified against P16_WEDDING (group A = banks A-D
 *   pads 1/5/9/13 exact).
 * - DECISIVE #4: 512 B RFWV headers required (MD5 over bytes 4..19 + MSVCRT
 *   rand pad); 32 B-header files import as empty pads. Verified by A/B import.
 * - DECISIVE #5: pad link group = u32 at +0x4C (0 = none, 1-10 = A-J per manual,
 *   max 4 pads/group); verified: linked pair B3-01+B3-03 reads 1, all others 0.
 *
 * All multi-byte integers AND audio PCM are big-endian.
 */

import { BankId, ALL_BANK_IDS, Mk2BankDefaults } from '../types/sp404';

export const MK2_SAMPLE_RATE = 48000;
export const MK2_BANK_COUNT = 10;
export const MK2_PADS_PER_BANK = 16;
export const MK2_PAD_COUNT = 160;

// PADCONF.BIN internal form (as written by the device itself)
export const MK2_PADCONF_SIZE = 52000;
export const MK2_HEADER_SIZE = 0xa0;
// Older/export form (ConvertWithMoss): no project name prefix, 128-byte header.
export const MK2_EXPORT_PADCONF_SIZE = 31488;
export const MK2_EXPORT_HEADER_SIZE = 0x80;
export const MK2_PAD_RECORD_SIZE = 172;
export const MK2_NAME_SIZE = 24;
export const MK2_NAME_MAX_CHARS = 23;
export const MK2_TRAILER_RECORD_SIZE = 128;

// Header fields
const HDR_PAD_COUNT = 0x04;
const HDR_VERSION = 0x08;
const HDR_DATA_SIZE = 0x0c;
const HDR_PROJECT_TEMPO = 0x10; // project tempo BPM*100 (9000 = 90.00 on device dump)
const HDR_BANK_BPM = 0x40; // 10 x u32, BPM*200
const HDR_PROJECT_NAME = 0x80; // 32 bytes: ASCII, space-padded, NUL-terminated

// Pad record fields (relative)
const PAD_END = 0x00;
const PAD_START = 0x04;
const PAD_END2 = 0x08;
const PAD_VOLUME = 0x0c;
const PAD_GATE = 0x10;
const PAD_LOOP = 0x14;
const PAD_USED = 0x18;
const PAD_MUTE_GROUP = 0x1c;
const PAD_BPM = 0x24;
const PAD_BPM_SYNC = 0x20; // id 0x6E, 0/1
const PAD_FLAGS = 0x28; // id 0x70: bit0 Fixed Velocity, bits3/4 Chromatic
const PAD_LOOP_START = 0x2c;
const PAD_PITCH = 0x34; // signed semitones (firmware v5.52, device dumps)
const PAD_FINE = 0x38; // signed cents
const PAD_PLAY_MODE = 0x3c; // bit 0 reverse, bit 1 ping-pong
const PAD_SPEED = 0x40;
const PAD_VINYL = 0x44;
const PAD_PAN = 0x48;
const PAD_LINK_GROUP = 0x4c;
const PAD_BUS = 0x50; // 0 = DRY, 1 = BUS 1, 2 = BUS 2
// Record +0x54 is live field 21 = Roll (id 0x7B). The channel count is only
// in the SMP header; writing it here used to force Roll to 1/4 (2) on every
// stereo export.
const PAD_ROLL = 0x54;
const PAD_ATTACK = 0x58;
const PAD_HOLD = 0x5c;
const PAD_RELEASE = 0x60; // 0-127

const START_SENTINEL = 512;
const PAN_CENTER = 0x40;
const DEFAULT_TEMPO = 12000; // 120.00 BPM * 100 (pad BPM, project tempo, empty pads)
const DEFAULT_BANK_BPM = 24000; // 120.00 BPM * 200
const SPEED_100 = 10000;

const RFPD_MAGIC = [0x52, 0x46, 0x50, 0x44]; // RFPD
const RFWV_MAGIC = [0x52, 0x46, 0x57, 0x56]; // RFWV
export const MK2_RFWV_HEADER_SIZE = 512;

export function mk2NameBlockStart(headerSize: number): number {
  return headerSize + MK2_PAD_COUNT * MK2_PAD_RECORD_SIZE;
}

/** BANK1-01.SMP ... BANK10-16.SMP (bankIdx 0-9, padIdx 0-15). */
/** BANK1-01.SMP ... BANK10-16.SMP (bankIdx 0-9, padIdx 0-15). */
export function mk2SmpFilename(bankIdx: number, padIdx: number): string {
  return `BANK${bankIdx + 1}-${String(padIdx + 1).padStart(2, '0')}.SMP`;
}

/** Encode a sanitized Latin-1 string to bytes (1 byte/char, charCode & 0xFF). */
function latin1Bytes(s: string): number[] {
  const bytes: number[] = [];
  for (const c of s) bytes.push((c.codePointAt(0) ?? 0x5f) & 0xff);
  return bytes;
}

/** Pad name: up to 23 Latin-1 chars, NUL-terminated, space-padded to 24.
 *  The device stores 8-bit chars raw (accents kept) — NOT pure ASCII. */
export function sanitizeMk2PadName(name: string, fallback: string): string {
  const mapLatin1 = (s: string): string =>
    Array.from(s)
      .map((c) => {
        const code = c.codePointAt(0) ?? 0x5f;
        if (code === 0x00 || code === 0x0a || code === 0x0d) return ' ';
        return code <= 0xff ? c : '_';
      })
      .join('');
  const cleaned = mapLatin1(name || fallback).trim();
  const cut = cleaned.slice(0, MK2_NAME_MAX_CHARS) || fallback.slice(0, MK2_NAME_MAX_CHARS);
  return cut;
}

/**
 * Minimal MD5 (RFC 1321), sync, no dependencies — for the RFWV header
 * fingerprint. Adapted from the project's own SP-404MK2 generator module.
 */
export function md5Bytes(data: Uint8Array): Uint8Array {
  const safeAdd = (x: number, y: number): number => {
    const lsw = (x & 0xffff) + (y & 0xffff);
    const msw = (x >> 16) + (y >> 16) + (lsw >> 16);
    return (msw << 16) | (lsw & 0xffff);
  };
  const rol = (n: number, c: number): number => (n << c) | (n >>> (32 - c));
  const cmn = (q: number, a: number, b: number, x: number, s: number, t: number): number =>
    safeAdd(rol(safeAdd(safeAdd(a, q), safeAdd(x, t)), s), b);
  const ff = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number =>
    cmn((b & c) | (~b & d), a, b, x, s, t);
  const gg = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number =>
    cmn((b & d) | (c & ~d), a, b, x, s, t);
  const hh = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number =>
    cmn(b ^ c ^ d, a, b, x, s, t);
  const ii = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number =>
    cmn(c ^ (b | ~d), a, b, x, s, t);

  const nBytes = data.length;
  const nWords = (((nBytes + 8) >> 6) + 1) << 4;
  const words = new Int32Array(nWords);
  for (let i = 0; i < nBytes; i++) words[i >> 2] |= data[i] << ((i % 4) * 8);
  words[nBytes >> 2] |= 0x80 << ((nBytes % 4) * 8);
  words[nWords - 2] = (nBytes * 8) & 0xffffffff;

  let a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;

  for (let i = 0; i < nWords; i += 16) {
    const oa = a, ob = b, oc = c, od = d;
    // Round 1 (explicit sequential rotation a->d->c->b per RFC 1321).
    a = ff(a, b, c, d, words[i], 7, -680876936);
    d = ff(d, a, b, c, words[i + 1], 12, -389564586);
    c = ff(c, d, a, b, words[i + 2], 17, 606105819);
    b = ff(b, c, d, a, words[i + 3], 22, -1044525330);
    a = ff(a, b, c, d, words[i + 4], 7, -176418897);
    d = ff(d, a, b, c, words[i + 5], 12, 1200080426);
    c = ff(c, d, a, b, words[i + 6], 17, -1473231341);
    b = ff(b, c, d, a, words[i + 7], 22, -45705983);
    a = ff(a, b, c, d, words[i + 8], 7, 1770035416);
    d = ff(d, a, b, c, words[i + 9], 12, -1958414417);
    c = ff(c, d, a, b, words[i + 10], 17, -42063);
    b = ff(b, c, d, a, words[i + 11], 22, -1990404162);
    a = ff(a, b, c, d, words[i + 12], 7, 1804603682);
    d = ff(d, a, b, c, words[i + 13], 12, -40341101);
    c = ff(c, d, a, b, words[i + 14], 17, -1502002290);
    b = ff(b, c, d, a, words[i + 15], 22, 1236535329);
    // Round 2.
    a = gg(a, b, c, d, words[i + 1], 5, -165796510);
    d = gg(d, a, b, c, words[i + 6], 9, -1069501632);
    c = gg(c, d, a, b, words[i + 11], 14, 643717713);
    b = gg(b, c, d, a, words[i], 20, -373897302);
    a = gg(a, b, c, d, words[i + 5], 5, -701558691);
    d = gg(d, a, b, c, words[i + 10], 9, 38016083);
    c = gg(c, d, a, b, words[i + 15], 14, -660478335);
    b = gg(b, c, d, a, words[i + 4], 20, -405537848);
    a = gg(a, b, c, d, words[i + 9], 5, 568446438);
    d = gg(d, a, b, c, words[i + 14], 9, -1019803690);
    c = gg(c, d, a, b, words[i + 3], 14, -187363961);
    b = gg(b, c, d, a, words[i + 8], 20, 1163531501);
    a = gg(a, b, c, d, words[i + 13], 5, -1444681467);
    d = gg(d, a, b, c, words[i + 2], 9, -51403784);
    c = gg(c, d, a, b, words[i + 7], 14, 1735328473);
    b = gg(b, c, d, a, words[i + 12], 20, -1926607734);
    // Round 3.
    a = hh(a, b, c, d, words[i + 5], 4, -378558);
    d = hh(d, a, b, c, words[i + 8], 11, -2022574463);
    c = hh(c, d, a, b, words[i + 11], 16, 1839030562);
    b = hh(b, c, d, a, words[i + 14], 23, -35309556);
    a = hh(a, b, c, d, words[i + 1], 4, -1530992060);
    d = hh(d, a, b, c, words[i + 4], 11, 1272893353);
    c = hh(c, d, a, b, words[i + 7], 16, -155497632);
    b = hh(b, c, d, a, words[i + 10], 23, -1094730640);
    a = hh(a, b, c, d, words[i + 13], 4, 681279174);
    d = hh(d, a, b, c, words[i], 11, -358537222);
    c = hh(c, d, a, b, words[i + 3], 16, -722521979);
    b = hh(b, c, d, a, words[i + 6], 23, 76029189);
    a = hh(a, b, c, d, words[i + 9], 4, -640364487);
    d = hh(d, a, b, c, words[i + 12], 11, -421815835);
    c = hh(c, d, a, b, words[i + 15], 16, 530742520);
    b = hh(b, c, d, a, words[i + 2], 23, -995338651);
    // Round 4.
    a = ii(a, b, c, d, words[i], 6, -198630844);
    d = ii(d, a, b, c, words[i + 7], 10, 1126891415);
    c = ii(c, d, a, b, words[i + 14], 15, -1416354905);
    b = ii(b, c, d, a, words[i + 5], 21, -57434055);
    a = ii(a, b, c, d, words[i + 12], 6, 1700485571);
    d = ii(d, a, b, c, words[i + 3], 10, -1894986606);
    c = ii(c, d, a, b, words[i + 10], 15, -1051523);
    b = ii(b, c, d, a, words[i + 1], 21, -2054922799);
    a = ii(a, b, c, d, words[i + 8], 6, 1873313359);
    d = ii(d, a, b, c, words[i + 15], 10, -30611744);
    c = ii(c, d, a, b, words[i + 6], 15, -1560198380);
    b = ii(b, c, d, a, words[i + 13], 21, 1309151649);
    a = ii(a, b, c, d, words[i + 4], 6, -145523070);
    d = ii(d, a, b, c, words[i + 11], 10, -1120210379);
    c = ii(c, d, a, b, words[i + 2], 15, 718787259);
    b = ii(b, c, d, a, words[i + 9], 21, -343485551);
    a = safeAdd(a, oa); b = safeAdd(b, ob); c = safeAdd(c, oc); d = safeAdd(d, od);
  }
  const out = new Uint8Array(16);
  for (let w = 0; w < 4; w++) {
    const v = [a, b, c, d][w];
    out[w * 4] = v & 0xff; out[w * 4 + 1] = (v >> 8) & 0xff;
    out[w * 4 + 2] = (v >> 16) & 0xff; out[w * 4 + 3] = (v >> 24) & 0xff;
  }
  return out;
}
function msvcrtRand0(length: number): Uint8Array {
  let state = 0;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 214013) + 2531011) >>> 0;
    out[i] = (state >>> 16) & 0xff;
  }
  return out;
}

const MSVCRT_PAD = msvcrtRand0(MK2_RFWV_HEADER_SIZE - 48);

/**
 * Encode an AudioBuffer (48kHz, 1-2ch, float32) to a full RFWV .SMP file:
 * 512 B header (RFWV magic, BE size-8, 48000, channels, 16, 12 zeros,
 * MD5 over bytes 4..19, MSVCRT-rand pad) + interleaved signed 16-bit
 * BIG-endian PCM. The 512 B header is REQUIRED: 32 B-header files import
 * as empty pads on hardware (verified IMPORT PROJECT A/B test).
 */
export function audioBufferToRfwv(buffer: AudioBuffer): Uint8Array {
  const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
  const frames = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = channels === 2 ? buffer.getChannelData(1) : null;
  const pcmLength = frames * channels * 2;
  const out = new Uint8Array(MK2_RFWV_HEADER_SIZE + pcmLength);
  const view = new DataView(out.buffer);

  out[0] = RFWV_MAGIC[0];
  out[1] = RFWV_MAGIC[1];
  out[2] = RFWV_MAGIC[2];
  out[3] = RFWV_MAGIC[3];
  view.setUint32(4, MK2_RFWV_HEADER_SIZE + pcmLength - 8); // BE
  view.setUint32(8, buffer.sampleRate); // 48000
  view.setUint32(12, channels);
  view.setUint32(16, 16);
  // 20..31 already zero
  // MD5 over bytes 4..19 at 0x20 (verified in hardware-imported files).
  out.set(md5Bytes(out.slice(4, 20)), 32);
  // 48..511: MSVCRT-rand pad (verified in hardware-imported files).
  out.set(MSVCRT_PAD, 48);

  let o = MK2_RFWV_HEADER_SIZE;
  for (let i = 0; i < frames; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    view.setInt16(o, Math.floor(s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff)); // BE
    o += 2;
    if (ch1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(o, Math.floor(s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff));
      o += 2;
    }
  }
  return out;
}

export interface Mk2PadSpec {
  bankIdx: number; // 0-9 (A-J)
  padIdx: number; // 0-15
  name: string;
  fileSize: number; // full .SMP file size (header + PCM), == END fields
  channels: 1 | 2;
  volume: number; // 0-127
  pan: number; // 0-127, 64 = center
  pitch: number; // -12..+12 semitones (MK2 PITCH/SPEED, VINYL off)
  fine: number; // -100..+100 (signed)
  bpm: number; // BPM * 100
  gate: boolean; // +0x10 = 1/0
  loop: boolean; // +0x14 = 0x7FFFFFFF/0
  release: number; // 0-127, +0x60
  muteGroup: number; // 0 = none, 1-10 = A-J, +0x1C (device-verified: group A = banks A-D pads 1/5/9/13)
  linkGroup: number; // 0 = none, 1-10 = A-J, +0x4C (device-verified: linked pair reads 1)
  bus: 0 | 1 | 2; // +0x50
  reverse: boolean; // +0x3C bit 0
  pingPong: boolean; // +0x3C bit 1
  /** Explicit VINYL mode; undefined keeps the historical export rule. */
  vinyl?: boolean;
  fixedVelocity: boolean; // flags +0x28 bit 0
  chromaticMode: 0 | 1 | 2; // flags +0x28 bits 3/4
  bpmSync: boolean; // +0x20
  timeStretch: number; // +0x40, percent x100 (only used when VINYL is off)
  roll: number; // +0x54
  groove: number; // trailer tail word 1
  rate: number; // trailer tail word 2, signed -7..7
  humanize: number; // trailer tail word 3
  attack: number; // +0x58
  hold: number; // +0x5C
}

function writeEmptyRecord(view: DataView, o: number): void {
  // Matches device layout for empty pads: VOL 127, GATE 1, BPM = project tempo,
  // START/END left 0 (pad unused), fixed scaffold constants.
  view.setUint32(o + PAD_VOLUME, 127);
  view.setUint32(o + PAD_GATE, 1);
  view.setUint32(o + PAD_USED, 1);
  view.setUint32(o + PAD_BPM, DEFAULT_TEMPO);
  view.setUint32(o + PAD_SPEED, SPEED_100);
  view.setUint32(o + PAD_VINYL, 1);
  view.setUint32(o + PAD_PAN, PAN_CENTER);
  view.setUint32(o + PAD_BUS, 1);
  view.setUint32(o + PAD_HOLD, 100);
}

/**
 * Build the 52000-byte internal-form PADCONF.BIN (byte-identical scaffold to
 * what the device writes itself) from used-pad specs.
 */
export function buildMk2Padconf(
  pads: Mk2PadSpec[],
  projectName = 'MK2_Project',
  bankDefaults?: Record<BankId, Mk2BankDefaults>
): Uint8Array {
  const out = new Uint8Array(MK2_PADCONF_SIZE);
  const view = new DataView(out.buffer);

  out[0] = RFPD_MAGIC[0];
  out[1] = RFPD_MAGIC[1];
  out[2] = RFPD_MAGIC[2];
  out[3] = RFPD_MAGIC[3];
  view.setUint32(HDR_PAD_COUNT, MK2_PAD_COUNT);
  view.setUint32(HDR_VERSION, 0x03000000);
  view.setUint32(HDR_DATA_SIZE, MK2_PAD_COUNT * MK2_PAD_RECORD_SIZE + MK2_PAD_COUNT * MK2_NAME_SIZE);
  view.setUint32(HDR_PROJECT_TEMPO, DEFAULT_TEMPO);
  view.setUint32(0x1c, 0x40);
  view.setUint32(0x20, 0x40);
  view.setUint32(0x24, 0x40);
  // 0x2C-0x3F: zeros (matches a hardware-imported project; device exports
  // carry 0x20 constants here, but the IMPORT path is proven with zeros).
  for (let b = 0; b < MK2_BANK_COUNT; b++) {
    const tempo = bankDefaults?.[ALL_BANK_IDS[b]]?.tempo ?? 120;
    view.setUint32(HDR_BANK_BPM + b * 4, Math.round(Math.max(40, Math.min(300, tempo)) * 200));
  }

  // 0x68-0x7F: fixed 24 bytes, copied from a hardware-imported project.
  // (Device exports leave this range zeroed; both forms import.)
  const tail68 = [0, 0, 0, 0, 0, 2, 0, 1, 0, 4, 0, 3, 0, 6, 0, 5, 0, 8, 0, 7, 0, 9, 0, 9];
  for (let k = 0; k < tail68.length; k++) out[0x68 + k] = tail68[k];

  // Project name at 0x80: 32 bytes, NUL-padded (hardware-imported layout).
  const nameOff = HDR_PROJECT_NAME;
  const projBytes = latin1Bytes(
    Array.from(projectName)
      .map((c) => {
        const code = c.codePointAt(0) ?? 0x5f;
        return code <= 0xff && code >= 0x20 ? c : '_';
      })
      .join('')
      .slice(0, 31)
  );
  for (let k = 0; k < projBytes.length; k++) out[nameOff + k] = projBytes[k];
  out[nameOff + 31] = 0x00;

  const metaStart = MK2_HEADER_SIZE;
  const nameStart = mk2NameBlockStart(MK2_HEADER_SIZE);
  const trailerStart = nameStart + MK2_PAD_COUNT * MK2_NAME_SIZE;

  // Name block: zero-filled. Empty pad = 23 spaces + NUL; used pad =
  // name + NUL + NUL-pad (device layout — NOT space-padded).
  for (let i = 0; i < MK2_PAD_COUNT; i++) {
    const no = nameStart + i * MK2_NAME_SIZE;
    for (let k = 0; k < MK2_NAME_SIZE - 1; k++) out[no + k] = 0x20;
    out[no + MK2_NAME_SIZE - 1] = 0x00;
  }
  for (let i = 0; i < MK2_PAD_COUNT; i++) writeEmptyRecord(view, metaStart + i * MK2_PAD_RECORD_SIZE);

  // Fixed trailer: 160 x 128 bytes of 0xFF (matches a hardware-imported
  // project byte-for-byte; device exports use FFx64+00x64 here, but the
  // trailer carries no per-pad data — all-FF is the proven-importable form).
  for (let i = 0; i < MK2_PAD_COUNT; i++) {
    const t = trailerStart + i * MK2_TRAILER_RECORD_SIZE;
    for (let k = 0; k < MK2_TRAILER_RECORD_SIZE; k++) out[t + k] = 0xff;
  }

  // Overlay used pads
  for (const pad of pads) {
    const idx = pad.bankIdx * MK2_PADS_PER_BANK + pad.padIdx;
    if (idx < 0 || idx >= MK2_PAD_COUNT) continue;
    const o = metaStart + idx * MK2_PAD_RECORD_SIZE;
    view.setUint32(o + PAD_END, pad.fileSize);
    view.setUint32(o + PAD_END2, pad.fileSize);
    view.setUint32(o + PAD_START, START_SENTINEL);
    view.setUint32(o + PAD_LOOP_START, START_SENTINEL);
    view.setUint32(o + PAD_VOLUME, Math.max(0, Math.min(127, Math.round(pad.volume))));
    // +0x10 GATE (0/1), +0x14 LOOP (0/0x7FFFFFFF): device-confirmed via
    // hardware calibration (B3-01 gate-only, B3-02 loop-only, B3-03 both).
    // Gate OFF (+0x10=0) imports fine with 512 B RFWV headers (proven).
    view.setUint32(o + PAD_GATE, pad.gate ? 1 : 0);
    view.setUint32(o + PAD_LOOP, pad.loop || pad.pingPong ? 0x7fffffff : 0);
    view.setUint32(o + PAD_LINK_GROUP, Math.max(0, Math.min(10, Math.round(pad.linkGroup))));
    view.setUint32(o + PAD_USED, 1);
    view.setUint32(o + PAD_BPM_SYNC, pad.bpmSync ? 1 : 0);
    view.setUint32(
      o + PAD_FLAGS,
      (pad.fixedVelocity ? 0x01 : 0) |
        (pad.chromaticMode === 1 ? 0x08 : pad.chromaticMode === 2 ? 0x10 : 0)
    );
    view.setUint32(o + PAD_MUTE_GROUP, Math.max(0, Math.min(10, Math.round(pad.muteGroup))));
    view.setUint32(o + PAD_BPM, Math.max(0, Math.round(pad.bpm)));
    // Firmware v5.52 / real dumps: +0x34 pitch, +0x38 fine. +0x3C carries
    // the playback direction bits (reverse + ping-pong).
    view.setInt32(o + PAD_PITCH, Math.max(-12, Math.min(12, Math.round(pad.pitch))));
    view.setInt32(o + PAD_FINE, Math.max(-100, Math.min(100, Math.round(pad.fine))));
    view.setUint32(
      o + PAD_PLAY_MODE,
      (pad.reverse ? 1 : 0) | (pad.pingPong ? 2 : 0)
    );
    // Hardware test 2026-10-26: with VINYL=1 the MK2 stores/displays the
    // imported PITCH/FINE in REMAIN but applies SPEED at playback. VINYL=0
    // ("SEMI") makes PITCH/FINE active. When the app has an explicit VINYL
    // setting, export it; otherwise keep the historical rule (VINYL=1 for
    // zero pitch/fine) so untouched pads export byte-identically.
    const vinyl = pad.vinyl ?? (pad.pitch !== 0 || pad.fine !== 0 ? false : true);
    const semis = Math.max(-12, Math.min(7, pad.pitch + pad.fine / 100));
    view.setUint32(
      o + PAD_SPEED,
      vinyl
        ? Math.max(5000, Math.min(15000, Math.round(10000 * Math.pow(2, semis / 12))))
        : Math.max(5000, Math.min(15000, Math.round(pad.timeStretch)))
    );
    view.setUint32(o + PAD_VINYL, vinyl ? 1 : 0);
    view.setUint32(o + PAD_PAN, Math.max(0, Math.min(127, Math.round(pad.pan))));
    view.setUint32(o + PAD_BUS, pad.bus === 0 ? 0 : pad.bus === 2 ? 2 : 1);
    view.setUint32(
      o + PAD_ROLL,
      Math.max(0, Math.min(10, Math.round(pad.roll)))
    );
    // Envelope: attack/hold/release at +0x58/+0x5C/+0x60 (device-verified),
    // then the fixed 1/0 tail used by the IMPORT loader.
    view.setUint32(o + PAD_ATTACK, Math.max(0, Math.min(127, Math.round(pad.attack))));
    view.setUint32(o + PAD_HOLD, Math.max(1, Math.min(100, Math.round(pad.hold))));
    view.setUint32(o + PAD_RELEASE, Math.max(0, Math.min(127, Math.round(pad.release))));
    view.setUint32(o + 0x64, 0);
    view.setUint32(o + 0x68, 1);
    view.setUint32(o + 0x6c, 0);
    // +0x74..record end: zeros (device zeroes the embedded label on export;
    // display names live in the 0x6C20 name block).

    // Name block: name + NUL + NUL-pad.
    const no = nameStart + idx * MK2_NAME_SIZE;
    const clean = sanitizeMk2PadName(pad.name, `Bank${pad.bankIdx + 1}-${pad.padIdx + 1}`);
    const bytes = latin1Bytes(clean);
    const n = Math.min(bytes.length, MK2_NAME_MAX_CHARS);
    for (let k = 0; k < n; k++) out[no + k] = bytes[k];
    out[no + n] = 0x00;
    for (let k = n + 1; k < MK2_NAME_SIZE; k++) out[no + k] = 0x00;

    // PADCONF trailer: after the 16 chop points (64 bytes) comes the same
    // 16-word tail as the live pad block. Groove/Rate/Humanize are fields
    // 66/67/68, i.e. tail words 1/2/3 (big-endian in PADCONF).
    const tail = trailerStart + idx * MK2_TRAILER_RECORD_SIZE + 64;
    view.setUint32(tail + 4, Math.max(0, Math.min(8, Math.round(pad.groove))));
    view.setInt32(tail + 8, Math.max(-7, Math.min(7, Math.round(pad.rate))));
    view.setUint32(tail + 12, Math.max(0, Math.min(3, Math.round(pad.humanize))));
  }
  return out;
}

/** Validate a PADCONF buffer (internal 52000 B form): magic + size + pad count. */
export function validateMk2Padconf(data: Uint8Array): { ok: boolean; reason?: string } {
  if (data.length !== MK2_PADCONF_SIZE) {
    return { ok: false, reason: `bad size ${data.length}, expected ${MK2_PADCONF_SIZE}` };
  }
  if (data[0] !== 0x52 || data[1] !== 0x46 || data[2] !== 0x50 || data[3] !== 0x44) {
    return { ok: false, reason: 'bad RFPD magic' };
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.getUint32(4) !== 160) return { ok: false, reason: 'bad pad count' };
  return { ok: true };
}
