/**
 * SP-404MK2 native project reader.
 *
 * Kept separate from the export module: importing a real 2.7 GB project must
 * not load every sample into memory. This module parses PADCONF.BIN metadata and
 * exposes on-demand RFWV `.SMP` decoding + a cheap sparse waveform reader.
 *
 * Byte layout references:
 * - Firmware v5.52 analysis (oblivia-simplex/404-stems)
 * - gsterlin/sp404mk2-tools PADCONF diff log (firmware 5.01)
 * - real device dump P16_WEDDING (52000-byte internal PADCONF form)
 */

import { ALL_BANK_IDS, BankId } from '../types/sp404';
import { getOrComputeWaveform } from './waveformCache';
import { boundedPcm16Envelope } from './pcmEnvelope';
import {
  MK2_EXPORT_HEADER_SIZE,
  MK2_EXPORT_PADCONF_SIZE,
  MK2_HEADER_SIZE,
  MK2_NAME_SIZE,
  MK2_PADCONF_SIZE,
  MK2_PAD_COUNT,
  MK2_PAD_RECORD_SIZE,
  MK2_RFWV_HEADER_SIZE,
  MK2_TRAILER_RECORD_SIZE,
  md5Bytes,
} from './mk2Project';

export interface Mk2PadconfRecord {
  index: number;
  bank: BankId;
  pad: number;
  name: string;
  used: boolean;
  fileSize: number;
  start: number;
  loopStart: number;
  volume: number;
  pan: number;
  pitch: number;
  fine: number;
  bpm: number;
  gate: boolean;
  loop: boolean;
  release: number;
  muteGroup: number;
  linkGroup: number;
  bus: 0 | 1 | 2;
  reverse: boolean;
  pingPong: boolean;
  vinyl: boolean;
  fixedVelocity: boolean;
  chromaticMode: 0 | 1 | 2;
  bpmSync: boolean;
  timeStretch: number;
  roll: number;
  groove: number;
  /** Wire value, signed -7..7 (UI = value + 8). */
  rate: number;
  humanize: number;
  attack: number;
  hold: number;
}

export interface Mk2PadconfData {
  headerSize: number;
  projectName: string;
  projectTempo: number;
  bankTempos: Record<BankId, number>;
  pads: Mk2PadconfRecord[];
}

export interface Mk2RfwvHeader {
  headerSize: number;
  sampleRate: number;
  channels: 1 | 2;
  bitDepth: 16;
  frames: number;
  fileSize: number;
  dataOffset: number;
  dataBytes: number;
}

function latin1(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] || 0);
  return out;
}

function cleanNativeName(raw: string): string {
  const nul = raw.indexOf('\0');
  return (nul >= 0 ? raw.slice(0, nul) : raw).replace(/\s+$/g, '').trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Parse both PADCONF forms:
 * - 52000 bytes: device internal, 0xA0 header, names at 0x6C20, 128-byte trailer
 * - 31488 bytes: old/export form, 0x80 header, names at 0x6C00
 */
export function parseMk2Padconf(bytes: Uint8Array): Mk2PadconfData {
  let headerSize: number;
  if (bytes.byteLength === MK2_PADCONF_SIZE) {
    headerSize = MK2_HEADER_SIZE;
  } else if (bytes.byteLength === MK2_EXPORT_PADCONF_SIZE) {
    headerSize = MK2_EXPORT_HEADER_SIZE;
  } else {
    throw new Error(
      `unsupported PADCONF size ${bytes.byteLength} (expected ${MK2_PADCONF_SIZE} or ${MK2_EXPORT_PADCONF_SIZE})`
    );
  }

  if (
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x46 ||
    bytes[2] !== 0x50 ||
    bytes[3] !== 0x44
  ) {
    throw new Error('bad RFPD magic in PADCONF.BIN');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const padCount = view.getUint32(4, false);
  if (padCount !== MK2_PAD_COUNT) {
    throw new Error(`PADCONF pad count ${padCount}, expected ${MK2_PAD_COUNT}`);
  }

  const projectTempoRaw = view.getUint32(0x10, false);
  const projectTempo = projectTempoRaw > 0 ? projectTempoRaw / 100 : 120;

  const bankTempos = {} as Record<BankId, number>;
  for (let i = 0; i < ALL_BANK_IDS.length; i++) {
    const raw = view.getUint32(0x40 + i * 4, false);
    bankTempos[ALL_BANK_IDS[i]] = raw > 0 ? clamp(raw / 200, 40, 300) : projectTempo;
  }

  const projectName =
    headerSize >= 0xa0 ? cleanNativeName(latin1(bytes, 0x80, 32)) : '';

  const metaStart = headerSize;
  const nameStart = headerSize + MK2_PAD_COUNT * MK2_PAD_RECORD_SIZE;
  // Version 3 files add the chop-point/tail trailer after the name block.
  const trailerStart = nameStart + MK2_PAD_COUNT * MK2_NAME_SIZE;
  const pads: Mk2PadconfRecord[] = [];

  for (let i = 0; i < MK2_PAD_COUNT; i++) {
    const o = metaStart + i * MK2_PAD_RECORD_SIZE;
    const no = nameStart + i * MK2_NAME_SIZE;
    const name = cleanNativeName(latin1(bytes, no, MK2_NAME_SIZE));
    const end = view.getUint32(o + 0x00, false);
    const start = view.getUint32(o + 0x04, false);
    const loopStart = view.getUint32(o + 0x2c, false);
    const playMode = view.getUint32(o + 0x3c, false);
    const busRaw = view.getUint32(o + 0x50, false);
    const bus: 0 | 1 | 2 = busRaw === 0 ? 0 : busRaw === 2 ? 2 : 1;
    const volumeRaw = view.getUint32(o + 0x0c, false);
    const panRaw = view.getUint32(o + 0x48, false);
    const bpmRaw = view.getUint32(o + 0x24, false);
    const releaseRaw = view.getUint32(o + 0x60, false);
    const muteRaw = view.getUint32(o + 0x1c, false);
    const linkRaw = view.getUint32(o + 0x4c, false);
    const vinyl = view.getUint32(o + 0x44, false) !== 0;
    const speedRaw = view.getUint32(o + 0x40, false);
    const flagsRaw = view.getUint32(o + 0x28, false);
    const chromaticBits = flagsRaw & 0x18;
    const chromaticMode: 0 | 1 | 2 =
      chromaticBits === 0x08 ? 1 : chromaticBits === 0x10 ? 2 : 0;
    const attackRaw = view.getUint32(o + 0x58, false);
    const holdRaw = view.getUint32(o + 0x5c, false);
    const rollRaw = view.getUint32(o + 0x54, false);
    // Trailer tail words 1/2/3 = Groove/Rate/Humanize (big-endian). Version 2
    // files stop after the name block.
    let groove = 0;
    let rate = 0;
    let humanize = 0;
    if (headerSize >= MK2_HEADER_SIZE && bytes.byteLength >= trailerStart + (i + 1) * MK2_TRAILER_RECORD_SIZE) {
      const tail = trailerStart + i * MK2_TRAILER_RECORD_SIZE + 64;
      const rawGroove = view.getUint32(tail + 4, false);
      const rawRate = view.getInt32(tail + 8, false);
      const rawHumanize = view.getUint32(tail + 12, false);
      // Older app exports filled the whole trailer with 0xFF; treat those
      // words as "unset" instead of Groove=255 / Rate=-1 / Humanize=255.
      groove = rawGroove === 0xffffffff ? 0 : rawGroove;
      rate = rawRate === -1 && rawHumanize === 0xffffffff ? 0 : rawRate;
      humanize = rawHumanize === 0xffffffff ? 0 : rawHumanize;
    }

    const bank = ALL_BANK_IDS[Math.floor(i / 16)];
    const pad = (i % 16) + 1;

    pads.push({
      index: i,
      bank,
      pad,
      name,
      used: end > 0,
      fileSize: end,
      start,
      loopStart,
      volume: clamp(volumeRaw, 0, 127),
      pan: clamp(panRaw, 0, 127),
      pitch: clamp(view.getInt32(o + 0x34, false), -12, 12),
      fine: clamp(view.getInt32(o + 0x38, false), -100, 100),
      bpm: bpmRaw > 0 ? bpmRaw : Math.round(projectTempo * 100),
      gate: view.getUint32(o + 0x10, false) !== 0,
      loop: view.getUint32(o + 0x14, false) !== 0,
      release: clamp(releaseRaw, 0, 127),
      muteGroup: clamp(muteRaw, 0, 10),
      linkGroup: clamp(linkRaw, 0, 10),
      bus,
      reverse: (playMode & 1) !== 0,
      pingPong: (playMode & 2) !== 0,
      vinyl,
      fixedVelocity: (flagsRaw & 0x01) !== 0,
      chromaticMode,
      bpmSync: view.getUint32(o + 0x20, false) !== 0,
      timeStretch: vinyl ? 10000 : clamp(speedRaw || 10000, 5000, 15000),
      roll: clamp(rollRaw, 0, 10),
      groove: clamp(groove, 0, 8),
      rate: clamp(rate, -7, 7),
      humanize: clamp(humanize, 0, 3),
      attack: clamp(attackRaw, 0, 127),
      hold: clamp(holdRaw || 100, 1, 100),
    });
  }

  return { headerSize, projectName, projectTempo, bankTempos, pads };
}

/**
 * Parse an RFWV header. The device's real projects use a 512-byte header with
 * an MD5 fingerprint at 0x20; older 32-byte-header files are accepted as a
 * fallback (the MD5 check is strong enough to distinguish them).
 */
export function parseRfwvHeader(bytes: Uint8Array, fileSize?: number): Mk2RfwvHeader {
  if (bytes.byteLength < 32) throw new Error('RFWV header too short');
  if (
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x46 ||
    bytes[2] !== 0x57 ||
    bytes[3] !== 0x56
  ) {
    throw new Error('bad RFWV magic in .SMP file');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sizeField = view.getUint32(4, false);
  const sampleRate = view.getUint32(8, false);
  const channels: 1 | 2 = view.getUint32(12, false) === 1 ? 1 : 2;
  const bits = view.getUint32(16, false);
  if (bits !== 16) throw new Error(`unsupported RFWV bit depth ${bits}`);
  if (sampleRate <= 0) throw new Error('bad RFWV sample rate');

  let headerSize = 32;
  if (bytes.byteLength >= 48) {
    const digest = md5Bytes(bytes.slice(4, 20));
    let matches = true;
    for (let i = 0; i < 16; i++) {
      if (bytes[32 + i] !== digest[i]) {
        matches = false;
        break;
      }
    }
    if (matches) headerSize = MK2_RFWV_HEADER_SIZE;
  }

  const actualSize = fileSize ?? sizeField + 8;
  if (actualSize < headerSize) throw new Error('RFWV file smaller than its header');
  const dataBytes = actualSize - headerSize;
  const frames = Math.floor(dataBytes / (channels * 2));
  if (frames <= 0) throw new Error('RFWV file contains no audio frames');

  return {
    headerSize,
    sampleRate,
    channels,
    bitDepth: 16,
    frames,
    fileSize: actualSize,
    dataOffset: headerSize,
    dataBytes,
  };
}

/** Read only the first 512 bytes of a `.SMP` and return its audio metadata. */
export async function readMk2SmpHeader(file: File): Promise<Mk2RfwvHeader> {
  const head = new Uint8Array(
    await file.slice(0, Math.min(MK2_RFWV_HEADER_SIZE, file.size)).arrayBuffer()
  );
  return parseRfwvHeader(head, file.size);
}

/** Decode one RFWV `.SMP` (big-endian int16 PCM) to an AudioBuffer. */
export async function decodeMk2SmpToAudioBuffer(
  file: File,
  ctx: BaseAudioContext,
  options: { chunked?: boolean; chunkBytes?: number } = {}
): Promise<AudioBuffer> {
  // Chunked path: read the header alone, then stream the PCM in slices. The
  // whole file is never held in memory next to the decoded buffer, which is
  // what used to blow the iPhone tab memory budget after a few pads.
  if (options.chunked) {
    const header = await readMk2SmpHeader(file);
    const out = ctx.createBuffer(header.channels, header.frames, header.sampleRate);
    const ch0 = out.getChannelData(0);
    const ch1 = header.channels === 2 ? out.getChannelData(1) : null;
    const frameStride = header.channels * 2;
    const chunkFrames = Math.max(4096, Math.floor((options.chunkBytes ?? 4 * 1024 * 1024) / frameStride));
    for (let startFrame = 0; startFrame < header.frames; startFrame += chunkFrames) {
      const frames = Math.min(chunkFrames, header.frames - startFrame);
      const byteStart = header.dataOffset + startFrame * frameStride;
      const slice = await file.slice(byteStart, byteStart + frames * frameStride).arrayBuffer();
      const view = new DataView(slice);
      let p = 0;
      for (let i = 0; i < frames; i++) {
        ch0[startFrame + i] = view.getInt16(p, false) / 32768;
        p += 2;
        if (ch1) {
          ch1[startFrame + i] = view.getInt16(p, false) / 32768;
          p += 2;
        }
      }
    }
    return out;
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = parseRfwvHeader(bytes, file.size);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = ctx.createBuffer(header.channels, header.frames, header.sampleRate);
  const ch0 = out.getChannelData(0);
  const ch1 = header.channels === 2 ? out.getChannelData(1) : null;
  let p = header.dataOffset;
  for (let i = 0; i < header.frames; i++) {
    ch0[i] = view.getInt16(p, false) / 32768;
    p += 2;
    if (ch1) {
      ch1[i] = view.getInt16(p, false) / 32768;
      p += 2;
    }
  }
  return out;
}

/**
 * Cheap waveform preview: read 8 small windows spread across the file instead
 * of decoding 15 MB of PCM for every pad at import time.
 */
export async function extractMk2SmpWaveform(
  file: File,
  header: Mk2RfwvHeader,
  points = 40
): Promise<number[]> {
  const windows = 8;
  const perWindow = Math.max(1, Math.ceil(points / windows));
  const frameStride = header.channels * 2;
  const values: number[] = [];

  for (let w = 0; w < windows; w++) {
    const firstFrame = Math.floor((w * header.frames) / windows);
    const windowEnd = Math.floor(((w + 1) * header.frames) / windows);
    const windowFrames = Math.max(0, windowEnd - firstFrame);
    // Sample the centre of each window. Reading the start would return silence
    // for almost every pad whose sample begins with a rest.
    const framesToRead = Math.min(16384, windowFrames);
    const readStartFrame = firstFrame + Math.floor((windowFrames - framesToRead) / 2);
    const byteStart = header.dataOffset + readStartFrame * frameStride;
    const byteLen = framesToRead * frameStride;
    if (byteLen <= 0) continue;

    const chunk = new Uint8Array(await file.slice(byteStart, byteStart + byteLen).arrayBuffer());
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const framesInChunk = Math.floor(chunk.byteLength / frameStride);
    if (framesInChunk <= 0) continue;

    const subFrames = Math.max(1, Math.floor(framesInChunk / perWindow));
    for (let s = 0; s < perWindow; s++) {
      const from = s * subFrames;
      const to = Math.min(framesInChunk, from + subFrames);
      let peak = 0;
      for (let f = from; f < to; f++) {
        let p = f * frameStride;
        const v0 = Math.abs(view.getInt16(p, false));
        if (v0 > peak) peak = v0;
        if (header.channels === 2) {
          p += 2;
          const v1 = Math.abs(view.getInt16(p, false));
          if (v1 > peak) peak = v1;
        }
      }
      values.push(peak / 32768);
      if (values.length >= points) break;
    }
    if (values.length >= points) break;
  }

  while (values.length < points) values.push(0.08);
  const trimmed = values.slice(0, points);
  const max = Math.max(...trimmed, 0.001);
  return trimmed.map((v) => Math.max(0.08, Math.min(1, (v / max) * 0.9)));
}

/**
 * Same sparse preview as `extractMk2SmpWaveform`, computed from bytes that are
 * already in memory (used when the .SMP is copied into the durable store).
 */
export function extractMk2SmpWaveformFromBytes(
  bytes: Uint8Array,
  header: Mk2RfwvHeader,
  points = 40
): number[] {
  const windows = 8;
  const perWindow = Math.max(1, Math.ceil(points / windows));
  const frameStride = header.channels * 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values: number[] = [];

  for (let w = 0; w < windows; w++) {
    const firstFrame = Math.floor((w * header.frames) / windows);
    const windowEnd = Math.floor(((w + 1) * header.frames) / windows);
    const windowFrames = Math.max(0, windowEnd - firstFrame);
    const framesToRead = Math.min(16384, windowFrames);
    const readStartFrame = firstFrame + Math.floor((windowFrames - framesToRead) / 2);
    const byteStart = header.dataOffset + readStartFrame * frameStride;
    const framesInChunk = Math.min(
      framesToRead,
      Math.floor((bytes.byteLength - byteStart) / frameStride)
    );
    if (framesInChunk <= 0) continue;

    const subFrames = Math.max(1, Math.floor(framesInChunk / perWindow));
    for (let s = 0; s < perWindow; s++) {
      const from = s * subFrames;
      const to = Math.min(framesInChunk, from + subFrames);
      let peak = 0;
      for (let f = from; f < to; f++) {
        let p = byteStart + f * frameStride;
        const v0 = Math.abs(view.getInt16(p, false));
        if (v0 > peak) peak = v0;
        if (header.channels === 2) {
          p += 2;
          const v1 = Math.abs(view.getInt16(p, false));
          if (v1 > peak) peak = v1;
        }
      }
      values.push(peak / 32768);
      if (values.length >= points) break;
    }
    if (values.length >= points) break;
  }

  while (values.length < points) values.push(0.08);
  const trimmed = values.slice(0, points);
  const max = Math.max(...trimmed, 0.001);
  return trimmed.map((v) => Math.max(0.08, Math.min(1, (v / max) * 0.9)));
}

/**
 * Detailed min/max envelope for an MK2 `.SMP`.
 *
 * A 2.7 GB project used to crawl here: the first version issued one
 * `File.slice()` per slice (1024 reads per pad). The shared bounded reader
 * reads at most ~8 MB per pad instead, in one call for short samples and in a
 * fixed number of 64 KB windows for long ones.
 */
export async function extractMk2SmpWaveformPeaks(
  file: File,
  header: Mk2RfwvHeader,
  slices = 1024
): Promise<number[]> {
  return boundedPcm16Envelope(file, header.dataOffset, header.frames, header.channels, slices);
}

/**
 * Cache key deliberately avoids `File.lastModified`: files extracted from a
 * ZIP get a fresh timestamp, but the same .SMP name/size/header must reuse the
 * same 40-point preview.
 */
export function mk2WaveformCacheKey(
  file: File,
  header: Mk2RfwvHeader,
  points = 40
): string {
  return [
    'mk2-waveform',
    'v1',
    file.name,
    file.size,
    header.headerSize,
    header.sampleRate,
    header.channels,
    header.frames,
    points,
  ].join('|');
}

/** Cached version of the sparse MK2 waveform reader. */
export async function extractMk2SmpWaveformCached(
  file: File,
  header: Mk2RfwvHeader,
  points = 40
): Promise<number[]> {
  return getOrComputeWaveform(mk2WaveformCacheKey(file, header, points), () =>
    extractMk2SmpWaveform(file, header, points)
  );
}

/** Cached 256-slice min/max envelope for an MK2 `.SMP`. */
export async function extractMk2SmpWaveformPeaksCached(
  file: File,
  header: Mk2RfwvHeader,
  slices = 256
): Promise<number[]> {
  // Negative `points` keeps this key distinct from the sparse absolute-peak
  // preview for the same file.
  // The exact reader replaced the earlier centre-sampled preview; use a new
  // key suffix so caches written by that preview are not reused.
  return getOrComputeWaveform(
    // `exact512` invalidates the old entries that the 40-point sanitizer
    // truncated to 40 values.
    `${mk2WaveformCacheKey(file, header, -slices)}|exact512`,
    () => extractMk2SmpWaveformPeaks(file, header, slices)
  );
}
