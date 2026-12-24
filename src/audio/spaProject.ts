/**
 * Self-contained .spa (SP Architect) project archive.
 *
 * Layout (all entries STORED, no compression):
 *   project.json
 *   samples/A01.SMP | samples/A01.wav
 *   ...
 *
 * MK2 pads keep their original RFWV `.SMP` bytes, so a project can be
 * reopened without re-importing the hardware folder and without decoding
 * thousands of megabytes up front. Other devices store WAV audio.
 *
 * Large projects are written directly to disk with the File System Access
 * API; the in-memory fallback is intentionally limited to small projects.
 */

import {
  ALL_BANK_IDS,
  BankId,
  DEFAULT_MK2_PAD_PARAMS,
  DEFAULT_OG_PAD_PARAMS,
  DEFAULT_SP303_PAD_PARAMS,
  DeviceId,
  DEVICE_PROFILES,
  Mk2BankDefaults,
  Mk2PadParams,
  OgBankDefaults,
  OgPadParams,
  PadSample,
  ProjectBanks,
  Sp303BankDefaults,
  Sp555BankDefaults,
  Sp555PadParams,
  DEFAULT_SP555_PAD_PARAMS,
  Sp303PadParams,
  SxBankDefaults,
  SxPadParams,
} from '../types/sp404';
import { cacheMk2Sample } from './mk2SampleCache';
import { isIOSHost, IS_ANDROID_HOST } from './platform';
import { blobToBase64 } from './nativeAudio';
import { openDesktopSaveFile } from './desktopSave';
import { getSpaFilesPlugin } from './nativeFiles';
import { audioBufferToWavBlob, base64ToBlob } from './wavEncoder';
import { getSampleBytes, sampleStoreKey } from './sampleStore';

export interface SpaPadAudio {
  path: string;
  kind: 'mk2-smp' | 'sp555-spd' | 'wav';
  size: number;
  type: string;
}

export interface SpaPadEntry {
  name: string;
  originalFileName: string;
  duration: number;
  channels: 1 | 2;
  sampleRate: number;
  waveform: number[];
  waveformPeaks?: number[];
  mk2?: Mk2PadParams;
  mk2Start?: number;
  mk2LoopStart?: number;
  sx?: SxPadParams;
  og?: OgPadParams;
  sp555?: Sp555PadParams;
  sp303?: Sp303PadParams;
  /** Source length in frames for native lazy formats (SP-555). */
  sourceSampleLen?: number;
  audio?: SpaPadAudio;
}

/** One MK2 project file carried inside the .spa (patterns, screens). */
export interface SpaProjectFile {
  name: string;
  /** Raw file bytes, base64 encoded. */
  data: string;
}

/** MK2 extras kept with the project so the app stays self-contained. */
export interface SpaProjectExtras {
  patterns?: { name: string; data: Uint8Array }[];
  pictures?: { name: string; data: Uint8Array }[];
}

export interface SpaProjectManifest {
  format: 'spa';
  version: 1;
  /** MK2 `PTN/*.BIN` of the project (optional, iOS local workflow). */
  patterns?: SpaProjectFile[];
  /** MK2 `PICTURE/*.bmp` of the project (optional, iOS local workflow). */
  pictures?: SpaProjectFile[];
  appName: 'SP_Architect';
  targetDevice: DeviceId;
  setName: string;
  createdAt: string;
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>;
  sxBankDefaults?: Record<BankId, SxBankDefaults>;
  ogBankDefaults?: Record<BankId, OgBankDefaults>;
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
  banks: Record<BankId, Record<number, SpaPadEntry | null>>;
}

export interface LoadedSpaProject {
  setName: string;
  patterns?: { name: string; data: Uint8Array }[];
  pictures?: { name: string; data: Uint8Array }[];
  banks: ProjectBanks;
  targetDevice: DeviceId;
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>;
  sxBankDefaults?: Record<BankId, SxBankDefaults>;
  ogBankDefaults?: Record<BankId, OgBankDefaults>;
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
}

export interface SpaSaveProgress {
  phase: 'choosing' | 'preparing' | 'writing' | 'done';
  bytesWritten: number;
  totalBytes: number;
  name?: string;
}

/** Set by the Cancel button; the writer checks it between chunks. */
let saveAbortRequested = false;

export function cancelSpaSave(): void {
  saveAbortRequested = true;
}

export interface SpaSaveResult {
  cancelled: boolean;
  filename?: string;
  bytes?: number;
}

interface PreparedEntry {
  name: string;
  blob: Blob;
  /**
   * Optional late binding of the bytes. iOS file handles from an imported
   * folder expire when the app restarts; the durable IndexedDB copy is the
   * reliable source at save time and avoids holding every sample in memory.
   */
  open?: () => Promise<Blob>;
}

interface ZipCentralRecord {
  nameBytes: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

interface ZipIndexEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

/** Small projects can still use the download fallback. */
const MAX_MEMORY_ZIP_BYTES = 512 * 1024 * 1024;
const STORE_METHOD = 0;
const UTF8_AND_DATA_DESCRIPTOR = 0x0808;
const ZIP64_EXTRA_ID = 0x0001;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;

function setUint64(dv: DataView, offset: number, value: number): void {
  dv.setUint32(offset, value >>> 0, true);
  dv.setUint32(offset + 4, Math.floor(value / 0x100000000), true);
}

function getUint64(dv: DataView, offset: number): number {
  return dv.getUint32(offset, true) + dv.getUint32(offset + 4, true) * 0x100000000;
}

/** ZIP64 extended-information extra field (ID 0x0001). */
function zip64Extra(values: { uncompressed?: number; compressed?: number; offset?: number }): Uint8Array {
  const count =
    (values.uncompressed !== undefined ? 1 : 0) +
    (values.compressed !== undefined ? 1 : 0) +
    (values.offset !== undefined ? 1 : 0);
  const out = new Uint8Array(4 + count * 8);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, ZIP64_EXTRA_ID, true);
  dv.setUint16(2, count * 8, true);
  let p = 4;
  if (values.uncompressed !== undefined) {
    setUint64(dv, p, values.uncompressed);
    p += 8;
  }
  if (values.compressed !== undefined) {
    setUint64(dv, p, values.compressed);
    p += 8;
  }
  if (values.offset !== undefined) {
    setUint64(dv, p, values.offset);
  }
  return out;
}

/** Read the ZIP64 values that replaced 0xffffffff fields in a central entry. */
function readZip64Extra(
  extra: Uint8Array,
  sizes: { uncompressed: number; compressed: number; offset: number }
): { uncompressed: number; compressed: number; offset: number } {
  const out = { ...sizes };
  const dv = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = dv.getUint16(p, true);
    const size = dv.getUint16(p + 2, true);
    p += 4;
    if (id === ZIP64_EXTRA_ID && p + size <= extra.length) {
      let q = p;
      if (out.uncompressed === U32_MAX && q + 8 <= p + size) {
        out.uncompressed = getUint64(dv, q);
        q += 8;
      }
      if (out.compressed === U32_MAX && q + 8 <= p + size) {
        out.compressed = getUint64(dv, q);
        q += 8;
      }
      if (out.offset === U32_MAX && q + 8 <= p + size) {
        out.offset = getUint64(dv, q);
      }
    }
    p += size;
  }
  return out;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function safeFileBase(setName: string, targetDevice: DeviceId): string {
  const base = (setName.trim() || 'Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${base}_${targetDevice}`;
}

/** Bytes kept in IndexedDB when the file handle is gone (iOS reload). */
async function durableBytes(file: Blob): Promise<Blob | null> {
  if (!isIOSHost()) return null;
  const named = file as File;
  if (!named.name) return null;
  try {
    const bytes = await getSampleBytes(sampleStoreKey(named.name, named.size));
    return bytes ? new Blob([bytes], { type: file.type }) : null;
  } catch {
    return null;
  }
}

/** Read the blob, falling back to the durable copy when WebKit refuses it. */
async function readWithDurableFallback(file: Blob): Promise<Blob> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return file;
  } catch (err) {
    const durable = await durableBytes(file);
    if (durable) return durable;
    throw err;
  }
}

function packSp555Source(source: { left: Blob; right: Blob | null }): Blob {
  const header = new Uint8Array(8);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, source.left.size, false);
  dv.setUint32(4, source.right?.size ?? 0, false);
  return new Blob([header, source.left, source.right ?? new Blob()]);
}

function blobForSample(
  sample: PadSample
): { blob: Blob; kind: 'mk2-smp' | 'sp555-spd' | 'wav'; open?: () => Promise<Blob> } | null {
  // Native sources win: they are bit-for-bit and can be lazily decoded.
  if (sample.sourceFormat === 'sp555-spd' && sample.sourceFiles) {
    const packed = packSp555Source(sample.sourceFiles);
    return { blob: packed, kind: 'sp555-spd' };
  }
  if (sample.sourceFormat === 'mk2-smp' && sample.sourceFile) {
    const file = sample.sourceFile;
    return {
      blob: file,
      kind: 'mk2-smp',
      // Prefer the durable copy on iOS: the folder handle may be stale.
      open: async () => (await durableBytes(file)) ?? readWithDurableFallback(file),
    };
  }
  if (sample.wavBlob) {
    return { blob: sample.wavBlob, kind: 'wav' };
  }
  if (sample.wavBase64) {
    return { blob: base64ToBlob(sample.wavBase64, 'audio/wav'), kind: 'wav' };
  }
  if (sample.audioBuffer) {
    return { blob: audioBufferToWavBlob(sample.audioBuffer), kind: 'wav' };
  }
  // A metadata-only pad saved by an older .spset has no audio to embed.
  return null;
}

function buildSpaProject(
  setName: string,
  banks: ProjectBanks,
  targetDevice: DeviceId,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  ogBankDefaults?: Record<BankId, OgBankDefaults>,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>,
  extras?: SpaProjectExtras
): { manifest: SpaProjectManifest; entries: PreparedEntry[]; totalBytes: number } {
  const manifest: SpaProjectManifest = {
    format: 'spa',
    version: 1,
    appName: 'SP_Architect',
    targetDevice,
    setName: setName.trim() || 'Live_Set',
    createdAt: new Date().toISOString(),
    mk2BankDefaults,
    sxBankDefaults,
    ogBankDefaults,
    sp303BankDefaults,
    sp555BankDefaults,
    banks: {} as Record<BankId, Record<number, SpaPadEntry | null>>,
  };

  if (extras?.patterns?.length) {
    manifest.patterns = extras.patterns.map((file) => ({
      name: file.name,
      data: bytesToBase64(file.data),
    }));
  }
  if (extras?.pictures?.length) {
    manifest.pictures = extras.pictures.map((file) => ({
      name: file.name,
      data: bytesToBase64(file.data),
    }));
  }

  const sampleEntries: PreparedEntry[] = [];

  for (const bank of ALL_BANK_IDS) {
    manifest.banks[bank] = {};
    for (let pad = 1; pad <= 16; pad++) {
      const sample = banks[bank]?.[pad];
      if (!sample) {
        manifest.banks[bank][pad] = null;
        continue;
      }

      const entry: SpaPadEntry = {
        name: sample.name,
        originalFileName: sample.originalFileName,
        duration: sample.duration,
        channels: sample.channels,
        sampleRate: sample.sampleRate,
        waveform: sample.waveform,
        waveformPeaks: sample.waveformPeaks,
        mk2: sample.mk2,
        mk2Start: sample.mk2Start,
        mk2LoopStart: sample.mk2LoopStart,
        sx: sample.sx,
        og: sample.og,
        sp555: sample.sp555,
        sp303: sample.sp303,
        sourceSampleLen: sample.sourceSampleLen,
      };

      const audio = blobForSample(sample);
      if (audio) {
        const ext = audio.kind === 'mk2-smp' ? 'SMP' : audio.kind === 'sp555-spd' ? 'SPD' : 'wav';
        const path = `samples/${bank}${String(pad).padStart(2, '0')}.${ext}`;
        entry.audio = {
          path,
          kind: audio.kind,
          size: audio.blob.size,
          type: audio.blob.type || (audio.kind === 'wav' ? 'audio/wav' : 'application/octet-stream'),
        };
        sampleEntries.push({ name: path, blob: audio.blob, open: audio.open });
      }

      manifest.banks[bank][pad] = entry;
    }
  }

  const manifestBlob = new Blob([JSON.stringify(manifest, null, 2)], {
    type: 'application/json',
  });
  const entries: PreparedEntry[] = [{ name: 'project.json', blob: manifestBlob }, ...sampleEntries];

  let totalBytes = 22; // EOCD
  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name);
    totalBytes += 30 + nameBytes.length + entry.blob.size + 16; // local + data + descriptor
    totalBytes += 46 + nameBytes.length; // central directory
  }

  return { manifest, entries, totalBytes };
}

function dosDateTime(date = new Date()): { date: number; time: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { date: dosDate, time: dosTime };
}

let crcTable: Uint32Array | null = null;

function crc32Update(crc: number, data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = crc;
  for (let i = 0; i < data.length; i++) {
    c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return c;
}

function localHeader(
  nameBytes: Uint8Array,
  dt: { date: number; time: number },
  zip64 = false
): Uint8Array {
  const extraLength = zip64 ? 20 : 0;
  const header = new Uint8Array(30);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint16(4, zip64 ? 45 : 20, true);
  dv.setUint16(6, UTF8_AND_DATA_DESCRIPTOR, true);
  dv.setUint16(8, STORE_METHOD, true);
  dv.setUint16(10, dt.time, true);
  dv.setUint16(12, dt.date, true);
  dv.setUint32(14, 0, true);
  // Bit 3 is set: CRC and sizes live in the data descriptor. In ZIP64 mode
  // the 64-bit placeholders are in the extra field and the descriptor is 24 B.
  dv.setUint32(18, 0, true);
  dv.setUint32(22, 0, true);
  dv.setUint16(26, nameBytes.length, true);
  dv.setUint16(28, extraLength, true);
  return header;
}

function dataDescriptor(crc: number, size: number, zip64 = false): Uint8Array {
  const descriptor = new Uint8Array(zip64 ? 24 : 16);
  const dv = new DataView(descriptor.buffer);
  dv.setUint32(0, 0x08074b50, true);
  dv.setUint32(4, crc, true);
  if (zip64) {
    setUint64(dv, 8, size);
    setUint64(dv, 16, size);
  } else {
    dv.setUint32(8, size, true);
    dv.setUint32(12, size, true);
  }
  return descriptor;
}

function centralHeader(
  record: ZipCentralRecord,
  dt: { date: number; time: number },
  zip64 = false
): Uint8Array {
  const extraLength = zip64 ? 28 : 0;
  const header = new Uint8Array(46);
  const dv = new DataView(header.buffer);
  dv.setUint32(0, 0x02014b50, true);
  dv.setUint16(4, zip64 ? 45 : 20, true);
  dv.setUint16(6, zip64 ? 45 : 20, true);
  dv.setUint16(8, UTF8_AND_DATA_DESCRIPTOR, true);
  dv.setUint16(10, STORE_METHOD, true);
  dv.setUint16(12, dt.time, true);
  dv.setUint16(14, dt.date, true);
  dv.setUint32(16, record.crc, true);
  dv.setUint32(20, zip64 ? U32_MAX : record.size, true);
  dv.setUint32(24, zip64 ? U32_MAX : record.size, true);
  dv.setUint16(28, record.nameBytes.length, true);
  dv.setUint16(30, extraLength, true);
  dv.setUint16(32, 0, true);
  dv.setUint16(34, 0, true);
  dv.setUint16(36, 0, true);
  dv.setUint32(38, 0, true);
  dv.setUint32(42, zip64 ? U32_MAX : record.offset, true);
  return header;
}

function endOfCentralDirectory(
  count: number,
  cdSize: number,
  cdOffset: number,
  zip64 = false
): Uint8Array {
  const eocd = new Uint8Array(22);
  const dv = new DataView(eocd.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(4, 0, true);
  dv.setUint16(6, 0, true);
  dv.setUint16(8, zip64 || count >= U16_MAX ? U16_MAX : count, true);
  dv.setUint16(10, zip64 || count >= U16_MAX ? U16_MAX : count, true);
  dv.setUint32(12, zip64 || cdSize >= U32_MAX ? U32_MAX : cdSize, true);
  dv.setUint32(16, zip64 || cdOffset >= U32_MAX ? U32_MAX : cdOffset, true);
  dv.setUint16(20, 0, true);
  return eocd;
}

function zip64EndRecord(count: number, cdSize: number, cdOffset: number): Uint8Array {
  const record = new Uint8Array(56);
  const dv = new DataView(record.buffer);
  dv.setUint32(0, ZIP64_EOCD_SIG, true);
  setUint64(dv, 4, 44); // size of the remaining ZIP64 EOCD record
  dv.setUint16(12, 45, true);
  dv.setUint16(14, 45, true);
  dv.setUint32(16, 0, true);
  dv.setUint32(20, 0, true);
  setUint64(dv, 24, count);
  setUint64(dv, 32, count);
  setUint64(dv, 40, cdSize);
  setUint64(dv, 48, cdOffset);
  return record;
}

function zip64Locator(recordOffset: number): Uint8Array {
  const locator = new Uint8Array(20);
  const dv = new DataView(locator.buffer);
  dv.setUint32(0, ZIP64_LOCATOR_SIG, true);
  dv.setUint32(4, 0, true);
  setUint64(dv, 8, recordOffset);
  dv.setUint32(16, 1, true);
  return locator;
}

async function streamBlob(
  blob: Blob,
  onChunk: (chunk: Uint8Array) => Promise<void>
): Promise<void> {
  // 4 MB windows keep peak memory bounded even for a 2.7 GB project and are
  // much more efficient than the browser's default 64 KB Blob stream chunks.
  const chunkSize = 4 * 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, blob.size);
    const data = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    if (data.length) await onChunk(data);
  }
}

async function writeZip(
  entries: PreparedEntry[],
  write: (data: Uint8Array) => Promise<void>,
  totalBytes: number,
  onProgress?: (progress: SpaSaveProgress) => void
): Promise<number> {
  let bytesWritten = 0;
  let lastReport = 0;
  const report = (name?: string, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    onProgress({ phase: 'writing', bytesWritten, totalBytes, name });
  };

  const central: ZipCentralRecord[] = [];
  const dt = dosDateTime();
  const zip64 = totalBytes >= U32_MAX || entries.some((entry) => entry.blob.size >= U32_MAX);

  for (const entry of entries) {
    // One sample at a time: a lazily opened blob is dropped after its entry.
    const blob = entry.open ? await entry.open() : entry.blob;
    const nameBytes = textEncoder.encode(entry.name);
    if (blob.size > 0xffffffff) {
      throw new Error(`"${entry.name}" is too large for the current .spa writer (4 GB per file limit).`);
    }

    const offset = bytesWritten;
    const header = localHeader(nameBytes, dt, zip64);
    await write(header);
    bytesWritten += header.length;
    await write(nameBytes);
    bytesWritten += nameBytes.length;
    if (zip64) {
      const extra = zip64Extra({ uncompressed: 0, compressed: 0 });
      await write(extra);
      bytesWritten += extra.length;
    }

    let crc = 0xffffffff;
    let size = 0;
    await streamBlob(blob, async (chunk) => {
      crc = crc32Update(crc, chunk);
      size += chunk.length;
      await write(chunk);
      bytesWritten += chunk.length;
      report(entry.name);
    });
    const finalCrc = (crc ^ 0xffffffff) >>> 0;

    const descriptor = dataDescriptor(finalCrc, size, zip64);
    await write(descriptor);
    bytesWritten += descriptor.length;

    central.push({ nameBytes, crc: finalCrc, size, offset });
    report(entry.name, true);
  }

  const cdOffset = bytesWritten;
  for (const record of central) {
    const header = centralHeader(record, dt, zip64);
    await write(header);
    await write(record.nameBytes);
    bytesWritten += header.length + record.nameBytes.length;
    if (zip64) {
      const extra = zip64Extra({ uncompressed: record.size, compressed: record.size, offset: record.offset });
      await write(extra);
      bytesWritten += extra.length;
    }
  }
  const cdSize = bytesWritten - cdOffset;
  const useZip64 =
    zip64 || central.length >= U16_MAX || cdSize >= U32_MAX || cdOffset >= U32_MAX;
  if (useZip64) {
    const recordOffset = bytesWritten;
    const record = zip64EndRecord(central.length, cdSize, cdOffset);
    await write(record);
    bytesWritten += record.length;
    const locator = zip64Locator(recordOffset);
    await write(locator);
    bytesWritten += locator.length;
  }
  const eocd = endOfCentralDirectory(central.length, cdSize, cdOffset, useZip64);
  await write(eocd);
  bytesWritten += eocd.length;

  report(undefined, true);
  return bytesWritten;
}

/**
 * Stream STORED ZIP entries directly to a writable (File System Access).
 * Shared with hardware exports so a large MK2 project never has to build the
 * whole ZIP in memory. The archive is valid ZIP; compression is skipped.
 */
export async function writeStoredZipToWritable(
  entries: { name: string; blob: Blob }[],
  write: (data: Uint8Array) => Promise<void>,
  onProgress?: (progress: SpaSaveProgress) => void
): Promise<number> {
  const totalBytes = entries.reduce((sum, entry) => sum + entry.blob.size, 0);
  return writeZip(entries, write, totalBytes, onProgress);
}

export interface StoredZipStreamWriter {
  /** Add one entry and write it immediately (STORED, no compression). */
  add(name: string, blob: Blob): Promise<void>;
  /** Write the central directory and EOCD; returns total bytes written. */
  close(): Promise<number>;
  readonly bytesWritten: number;
}

/**
 * Entry-by-entry STORED ZIP writer used by hardware exports that build their
 * audio lazily. It never keeps the full archive in memory.
 */
export function createStoredZipWriter(
  write: (data: Uint8Array) => Promise<void>,
  onProgress?: (progress: SpaSaveProgress) => void,
  options?: { zip64?: boolean }
): StoredZipStreamWriter {
  let bytesWritten = 0;
  let lastReport = 0;
  let closed = false;
  const central: ZipCentralRecord[] = [];
  const dt = dosDateTime();
  const zip64 = options?.zip64 ?? true;

  const report = (name?: string, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastReport < 100) return;
    lastReport = now;
    // totalBytes is unknown until the archive is complete; hardware UIs use
    // the entry name and their own sample counter instead of a byte percent.
    onProgress({ phase: 'writing', bytesWritten, totalBytes: 0, name });
  };

  return {
    get bytesWritten() {
      return bytesWritten;
    },
    async add(name: string, blob: Blob) {
      if (closed) throw new Error('ZIP stream already closed.');
      const nameBytes = textEncoder.encode(name);
      if (blob.size > 0xffffffff) {
        throw new Error(`"${name}" is too large for the current ZIP writer (4 GB per file limit).`);
      }
      const offset = bytesWritten;
      const header = localHeader(nameBytes, dt, zip64);
      await write(header);
      bytesWritten += header.length;
      await write(nameBytes);
      bytesWritten += nameBytes.length;
      if (zip64) {
        const extra = zip64Extra({ uncompressed: 0, compressed: 0 });
        await write(extra);
        bytesWritten += extra.length;
      }

      let crc = 0xffffffff;
      let size = 0;
      await streamBlob(blob, async (chunk) => {
        crc = crc32Update(crc, chunk);
        size += chunk.length;
        await write(chunk);
        bytesWritten += chunk.length;
        report(name);
      });
      const finalCrc = (crc ^ 0xffffffff) >>> 0;
      const descriptor = dataDescriptor(finalCrc, size, zip64);
      await write(descriptor);
      bytesWritten += descriptor.length;
      central.push({ nameBytes, crc: finalCrc, size, offset });
      report(name, true);
    },
    async close() {
      if (closed) return bytesWritten;
      closed = true;
      const cdOffset = bytesWritten;
      for (const record of central) {
        const header = centralHeader(record, dt, zip64);
        await write(header);
        await write(record.nameBytes);
        bytesWritten += header.length + record.nameBytes.length;
        if (zip64) {
          const extra = zip64Extra({ uncompressed: record.size, compressed: record.size, offset: record.offset });
          await write(extra);
          bytesWritten += extra.length;
        }
      }
      const cdSize = bytesWritten - cdOffset;
      const useZip64 =
        zip64 || central.length >= U16_MAX || cdSize >= U32_MAX || cdOffset >= U32_MAX;
      if (useZip64) {
        const recordOffset = bytesWritten;
        const record = zip64EndRecord(central.length, cdSize, cdOffset);
        await write(record);
        bytesWritten += record.length;
        const locator = zip64Locator(recordOffset);
        await write(locator);
        bytesWritten += locator.length;
      }
      const eocd = endOfCentralDirectory(central.length, cdSize, cdOffset, useZip64);
      await write(eocd);
      bytesWritten += eocd.length;
      report(undefined, true);
      return bytesWritten;
    },
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Save a complete .spa project. The file picker is opened before any heavy
 * work so the browser keeps the user-gesture activation.
 */
/**
 * iOS: stream the .spa into the plugin cache (4 MB chunks) and hand it to the
 * native Files picker. No in-memory ZIP limit and a real "Save As".
 */
type NativeSaveOutcome = { status: 'ok' | 'cancelled' | 'failed'; reason?: string };

/**
 * iOS: ask for the destination folder FIRST, then stream the ZIP straight into
 * it in 4 MB chunks. The archive is never copied into the app cache, so a
 * 2.7 GB project only needs 2.7 GB of destination space and constant memory.
 */
async function saveSpaViaFolderPicker(
  entries: PreparedEntry[],
  totalBytes: number,
  filename: string,
  onProgress?: (progress: SpaSaveProgress) => void
): Promise<NativeSaveOutcome> {
  const plugin = getSpaFilesPlugin();
  if (!plugin?.pickFolder || !plugin.writeToFolder || !plugin.endFolder) {
    return { status: 'failed', reason: 'SpaFiles folder writer unavailable' };
  }
  onProgress?.({ phase: 'choosing', bytesWritten: 0, totalBytes });
  let id: string | undefined;
  try {
    const picked = await plugin.pickFolder();
    if (!picked || picked.cancelled || !picked.id) return { status: 'cancelled' };
    id = picked.id;

    const chunks: Uint8Array[] = [];
    let buffered = 0;
    let append = false;
    const flush = async () => {
      if (buffered === 0) return;
      if (saveAbortRequested) throw new Error('__spa_cancelled__');
      const blob = new Blob(chunks as BlobPart[]);
      const base64 = await blobToBase64(blob);
      await plugin.writeToFolder!({ id: id!, path: filename, base64, append });
      append = true;
      chunks.length = 0;
      buffered = 0;
    };
    await writeZip(
      entries,
      async (data) => {
        if (saveAbortRequested) throw new Error('__spa_cancelled__');
        chunks.push(data);
        buffered += data.byteLength;
        if (buffered >= 4 * 1024 * 1024) await flush();
      },
      totalBytes,
      onProgress
    );
    await flush();
    await plugin.endFolder({ id });
    return { status: 'ok' };
  } catch (err) {
    if (id) {
      try {
        await plugin.endFolder({ id, deletePath: filename });
      } catch {
        /* best effort */
      }
    }
    if (saveAbortRequested || (err instanceof Error && err.message === '__spa_cancelled__')) {
      return { status: 'cancelled' };
    }
    console.warn('native .spa folder save failed:', err);
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

async function saveSpaViaNativePicker(
  entries: PreparedEntry[],
  totalBytes: number,
  filename: string,
  onProgress?: (progress: SpaSaveProgress) => void
): Promise<NativeSaveOutcome> {
  const plugin = getSpaFilesPlugin();
  if (!plugin?.beginExport || !plugin.writeFile || !plugin.presentFile) {
    const diag = (window as Window & { __spaDiag?: { headers?: string[]; nativePromise?: string } }).__spaDiag;
    const detail = diag
      ? ` (hdr: ${(diag.headers ?? []).join(',') || 'none'} · np: ${diag.nativePromise ?? '?'})`
      : '';
    return { status: 'failed', reason: `SpaFiles plugin unavailable${detail}` };
  }
  const folder = `spa-${Date.now()}`;
  try {
    await plugin.beginExport({ name: folder });
    const chunks: Uint8Array[] = [];
    let buffered = 0;
    let append = false;
    const flush = async () => {
      if (buffered === 0) return;
      const blob = new Blob(chunks as BlobPart[]);
      const base64 = await blobToBase64(blob);
      await plugin.writeFile!({ name: folder, path: filename, base64, append });
      append = true;
      chunks.length = 0;
      buffered = 0;
    };
    await writeZip(
      entries,
      async (data) => {
        chunks.push(data);
        buffered += data.byteLength;
        if (buffered >= 4 * 1024 * 1024) await flush();
      },
      totalBytes,
      onProgress
    );
    await flush();
    const presented = await plugin.presentFile({ name: folder, file: filename });
    return presented?.cancelled ? { status: 'cancelled' } : { status: 'ok' };
  } catch (err) {
    console.warn('native .spa save failed:', err);
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}

export async function saveSpaProjectToFile(
  setName: string,
  banks: ProjectBanks,
  targetDevice: DeviceId,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  ogBankDefaults?: Record<BankId, OgBankDefaults>,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>,
  onProgress?: (progress: SpaSaveProgress) => void,
  extras?: SpaProjectExtras
): Promise<SpaSaveResult> {
  const filename = `${safeFileBase(setName, targetDevice)}.spa`;
  saveAbortRequested = false;
  // The File System Access types are not part of the app's TS lib target.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;

  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP Architect project',
      mimeType: 'application/zip',
      extension: '.spa',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true };
    }
    // Some embedded contexts expose the API but refuse it. Fall back to the
    // in-memory download path when the project is small enough.
    console.warn('save picker unavailable, falling back:', err);
  }

  onProgress?.({ phase: 'preparing', bytesWritten: 0, totalBytes: 0 });
  const { entries, totalBytes } = buildSpaProject(
    setName,
    banks,
    targetDevice,
    mk2BankDefaults,
    sxBankDefaults,
    ogBankDefaults,
    sp303BankDefaults,
    sp555BankDefaults,
    extras
  );

  if (fileHandle) {
    const writable = await fileHandle.createWritable();
    let bytes = 0;
    try {
      bytes = await writeZip(entries, (chunk) => writable.write(chunk), totalBytes, onProgress);
      await writable.close();
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
    return { cancelled: false, filename: fileHandle.name || filename, bytes };
  }

  if (!fileHandle && (isIOSHost() || IS_ANDROID_HOST)) {
    const plugin = getSpaFilesPlugin();
    const outcome =
      plugin?.pickFolder && plugin.writeToFolder && plugin.endFolder
        ? await saveSpaViaFolderPicker(entries, totalBytes, filename, onProgress)
        : await saveSpaViaNativePicker(entries, totalBytes, filename, onProgress);
    if (outcome.status === 'ok') {
      return { cancelled: false, filename, bytes: totalBytes };
    }
    if (outcome.status === 'cancelled') {
      return { cancelled: true, filename, bytes: 0 };
    }
    // Never pretend the file was saved when the native writer failed.
    throw new Error(
      `Save failed: ${outcome.reason ?? 'the file could not be written'}. Reopen the project and try again.`
    );
  }

  if (totalBytes > MAX_MEMORY_ZIP_BYTES) {
    throw new Error(
      'This project is too large for the in-memory .spa fallback. Open SP Architect in the desktop app or a Chromium browser that supports File System Access.'
    );
  }

  const parts: BlobPart[] = [];
  await writeZip(
    entries,
    async (chunk) => {
      parts.push(chunk as unknown as BlobPart);
    },
    totalBytes,
    onProgress
  );
  const blob = new Blob(parts, { type: 'application/zip' });
  if (isIOSHost() || IS_ANDROID_HOST) {
    throw new Error('Save failed: the native file writer is unavailable.');
  }
  downloadBlob(blob, filename);
  return { cancelled: false, filename, bytes: blob.size };
}

/**
 * Build a complete .spa archive in memory. Used for the automatic LOCAL
 * safety backup before MK2 LIVE replaces the workspace with the MK2 project.
 * Throws when the project exceeds the in-memory ZIP limit.
 */
export async function buildSpaProjectBlob(
  setName: string,
  banks: ProjectBanks,
  targetDevice: DeviceId,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  ogBankDefaults?: Record<BankId, OgBankDefaults>,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>,
  onProgress?: (progress: SpaSaveProgress) => void,
  extras?: SpaProjectExtras
): Promise<{ blob: Blob; filename: string; bytes: number }> {
  const filename = `${safeFileBase(setName, targetDevice)}.spa`;
  onProgress?.({ phase: 'preparing', bytesWritten: 0, totalBytes: 0 });
  const { entries, totalBytes } = buildSpaProject(
    setName,
    banks,
    targetDevice,
    mk2BankDefaults,
    sxBankDefaults,
    ogBankDefaults,
    sp303BankDefaults,
    sp555BankDefaults,
    extras
  );
  if (totalBytes > MAX_MEMORY_ZIP_BYTES) {
    throw new Error(
      'This project is too large for the automatic in-memory LIVE backup.'
    );
  }
  const parts: BlobPart[] = [];
  await writeZip(
    entries,
    async (chunk) => {
      parts.push(chunk as unknown as BlobPart);
    },
    totalBytes,
    onProgress
  );
  const blob = new Blob(parts, { type: 'application/zip' });
  return { blob, filename, bytes: blob.size };
}

async function readZipIndex(file: Blob): Promise<Map<string, ZipIndexEntry>> {
  if (file.size < 22) throw new Error('Invalid .spa file (too small).');
  const tailStart = Math.max(0, file.size - (22 + 0xffff));
  const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const tailDv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tailDv.getUint32(i, true) !== 0x06054b50) continue;
    const commentLength = tailDv.getUint16(i + 20, true);
    if (i + 22 + commentLength <= tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid .spa file (ZIP end record not found).');

  let count = tailDv.getUint16(eocd + 10, true);
  let cdSize = tailDv.getUint32(eocd + 12, true);
  let cdOffset = tailDv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    // ZIP64 end-of-central-directory locator sits immediately before the
    // classic EOCD record.
    const locatorAbsolute = tailStart + eocd - 20;
    if (locatorAbsolute < 0) throw new Error('Invalid ZIP64 .spa (missing locator).');
    const locator = new Uint8Array(await file.slice(locatorAbsolute, locatorAbsolute + 20).arrayBuffer());
    const ldv = new DataView(locator.buffer, locator.byteOffset, locator.byteLength);
    if (ldv.getUint32(0, true) !== ZIP64_LOCATOR_SIG) {
      throw new Error('Invalid ZIP64 .spa (bad locator signature).');
    }
    const z64Offset = getUint64(ldv, 8);
    const z64 = new Uint8Array(await file.slice(z64Offset, z64Offset + 56).arrayBuffer());
    const zdv = new DataView(z64.buffer, z64.byteOffset, z64.byteLength);
    if (z64.length < 56 || zdv.getUint32(0, true) !== ZIP64_EOCD_SIG) {
      throw new Error('Invalid ZIP64 .spa (bad end record).');
    }
    count = getUint64(zdv, 32);
    cdSize = getUint64(zdv, 40);
    cdOffset = getUint64(zdv, 48);
  }

  const cd = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cdv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const entries = new Map<string, ZipIndexEntry>();
  let p = 0;

  for (let i = 0; i < count; i++) {
    if (cdv.getUint32(p, true) !== 0x02014b50) {
      throw new Error('Invalid .spa central directory.');
    }
    const flags = cdv.getUint16(p + 8, true);
    const method = cdv.getUint16(p + 10, true);
    const crc = cdv.getUint32(p + 16, true);
    let compressedSize = cdv.getUint32(p + 20, true);
    let uncompressedSize = cdv.getUint32(p + 24, true);
    const nameLength = cdv.getUint16(p + 28, true);
    const extraLength = cdv.getUint16(p + 30, true);
    const commentLength = cdv.getUint16(p + 32, true);
    let localOffset = cdv.getUint32(p + 42, true);
    const name = textDecoder.decode(cd.subarray(p + 46, p + 46 + nameLength));
    if (
      compressedSize === U32_MAX ||
      uncompressedSize === U32_MAX ||
      localOffset === U32_MAX
    ) {
      const extraStart = p + 46 + nameLength;
      const extra = cd.subarray(extraStart, extraStart + extraLength);
      const z = readZip64Extra(extra, { uncompressed: uncompressedSize, compressed: compressedSize, offset: localOffset });
      compressedSize = z.compressed;
      uncompressedSize = z.uncompressed;
      localOffset = z.offset;
    }
    entries.set(name, {
      name,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    p += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

async function dataOffsetForEntry(file: Blob, entry: ZipIndexEntry): Promise<number> {
  const header = new Uint8Array(
    await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer()
  );
  if (header.length < 30) throw new Error(`Missing local header for ${entry.name}.`);
  const dv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (dv.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`Invalid local header for ${entry.name}.`);
  }
  const nameLength = dv.getUint16(26, true);
  const extraLength = dv.getUint16(28, true);
  return entry.localOffset + 30 + nameLength + extraLength;
}

async function readEntryBlob(file: Blob, entry: ZipIndexEntry): Promise<Blob> {
  const dataOffset = await dataOffsetForEntry(file, entry);
  if (entry.method === STORE_METHOD) {
    return file.slice(dataOffset, dataOffset + entry.uncompressedSize);
  }
  if (entry.method === 8) {
    const compressed = await file.slice(dataOffset, dataOffset + entry.compressedSize).arrayBuffer();
    const Decompression = (globalThis as unknown as { DecompressionStream?: typeof DecompressionStream })
      .DecompressionStream;
    if (!Decompression) throw new Error('This .spa uses compression unsupported by this browser.');
    const stream = new Blob([compressed]).stream().pipeThrough(new Decompression('deflate-raw'));
    return new Response(stream).blob();
  }
  throw new Error(`Unsupported ZIP method ${entry.method} in ${entry.name}.`);
}

async function readEntryText(file: Blob, entry: ZipIndexEntry): Promise<string> {
  return (await readEntryBlob(file, entry)).text();
}

/**
 * Restore a .spa project. MK2 `.SMP` entries are exposed as lazy Blob slices:
 * loading a 2.7 GB project only reads the ZIP index and small manifest.
 */
/** Callbacks used by the app to fill in late data (iPhone waveforms). */
export interface SpaLoadHooks {
  onMk2Waveform?: (
    bank: BankId,
    pad: number,
    sampleId: string,
    waveform: number[]
  ) => void;
}

export async function loadSpaProjectFromFile(
  file: Blob,
  hooks: SpaLoadHooks = {}
): Promise<LoadedSpaProject> {
  const index = await readZipIndex(file);
  const manifestEntry = index.get('project.json');
  if (!manifestEntry) throw new Error('Invalid .spa file: project.json is missing.');

  let manifest: SpaProjectManifest;
  try {
    manifest = JSON.parse(await readEntryText(file, manifestEntry)) as SpaProjectManifest;
  } catch (err) {
    throw new Error(`Invalid .spa manifest: ${(err as Error).message}`);
  }
  if (manifest.format !== 'spa' || !manifest.banks) {
    throw new Error('Invalid .spa file: unsupported manifest.');
  }

  const targetDevice = manifest.targetDevice || 'SP-404_OG';
  const device = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const restoredBanks: ProjectBanks = {
    A: {}, B: {}, C: {}, D: {}, E: {}, F: {}, G: {}, H: {}, I: {}, J: {},
  };
  let idCounter = 0;

  for (const bank of ALL_BANK_IDS) {
    restoredBanks[bank] = {};
    for (let pad = 1; pad <= 16; pad++) {
      const raw = manifest.banks[bank]?.[pad];
      if (!raw) {
        restoredBanks[bank][pad] = null;
        continue;
      }

      let wavBlob: Blob | undefined;
      let sourceFile: File | undefined;
      let sourceFiles: { left: Blob; right: Blob | null } | undefined;
      let sourceFormat: 'mk2-smp' | 'sp555-spd' | undefined;
      let audioSize = 0;

      if (raw.audio) {
        const entry = index.get(raw.audio.path);
        if (!entry) {
          throw new Error(`Invalid .spa: missing audio entry ${raw.audio.path}.`);
        }
        const dataOffset = await dataOffsetForEntry(file, entry);
        const blob =
          entry.method === STORE_METHOD
            ? file.slice(dataOffset, dataOffset + entry.uncompressedSize)
            : await readEntryBlob(file, entry);
        audioSize = blob.size;
        if (raw.audio.kind === 'mk2-smp') {
          sourceFile = new File([blob], raw.originalFileName || `${bank}${pad}.SMP`, {
            type: raw.audio.type || 'application/octet-stream',
          });
          sourceFormat = 'mk2-smp';
        } else if (raw.audio.kind === 'sp555-spd') {
          const header = new DataView(await blob.slice(0, 8).arrayBuffer());
          const leftLen = header.getUint32(0, false);
          const rightLen = header.getUint32(4, false);
          const left = blob.slice(8, 8 + leftLen);
          const right = rightLen > 0 ? blob.slice(8 + leftLen, 8 + leftLen + rightLen) : null;
          sourceFiles = { left, right };
          sourceFormat = 'sp555-spd';
          audioSize = left.size + (right?.size ?? 0);
        } else {
          // The slice inherits the .spa MIME (application/zip). WebKit then
          // refuses the media element with MEDIA_ERR_SRC_NOT_SUPPORTED (4).
          wavBlob =
            blob.type && blob.type.startsWith('audio/')
              ? blob
              : new Blob([blob], { type: 'audio/wav' });
        }
      }

      const sample: PadSample = {
        id: `spa_${bank}_${pad}_${Date.now()}_${idCounter++}`,
        name: raw.name || `Pad ${pad}`,
        originalFileName: raw.originalFileName || `${bank}${pad}.${sourceFormat ? 'SMP' : 'wav'}`,
        duration: raw.duration || 0,
        channels: raw.channels || 2,
        sampleRate: raw.sampleRate || device.sampleRate,
        bitDepth: 16,
        sizeBytes: audioSize || raw.audio?.size || 0,
        waveform: raw.waveform?.length ? raw.waveform : new Array(40).fill(0.08),
        waveformPeaks: raw.waveformPeaks?.length ? raw.waveformPeaks : undefined,
        wavBlob,
        sourceFile,
        sourceFiles,
        sourceSampleLen: raw.sourceSampleLen,
        sourceFormat,
        updatedAt: Date.now(),
        mk2: raw.mk2 ? { ...DEFAULT_MK2_PAD_PARAMS, ...raw.mk2 } : undefined,
        mk2Start: typeof raw.mk2Start === 'number' ? raw.mk2Start : undefined,
        mk2LoopStart: typeof raw.mk2LoopStart === 'number' ? raw.mk2LoopStart : undefined,
        sx: raw.sx,
        og: raw.og
          ? {
              ...DEFAULT_OG_PAD_PARAMS,
              ...(raw.og as typeof raw.og & { lofi?: boolean }),
              reverse: raw.og.reverse ?? false,
            }
          : undefined,
        sp555: raw.sp555
          ? { ...DEFAULT_SP555_PAD_PARAMS, ...(raw.sp555 as Sp555PadParams) }
          : undefined,
        sp303: raw.sp303 ? { ...DEFAULT_SP303_PAD_PARAMS, ...raw.sp303 } : undefined,
      };

      if (sourceFile) {
        // iPhone: a Blob sliced out of the ZIP can be invalidated later in the
        // session. Copy the bytes (and derive the pad waveform) in background.
        cacheMk2Sample(sourceFile, (waveform) =>
          hooks.onMk2Waveform?.(bank, pad, sample.id, waveform)
        );
      }
      restoredBanks[bank][pad] = sample;
    }
  }

  const decodeExtras = (
    files: SpaProjectFile[] | undefined
  ): { name: string; data: Uint8Array }[] | undefined => {
    if (!files?.length) return undefined;
    const out: { name: string; data: Uint8Array }[] = [];
    for (const file of files) {
      if (!file?.name || typeof file.data !== 'string') continue;
      try {
        out.push({ name: file.name, data: base64ToBytes(file.data) });
      } catch {
        /* skip a corrupt entry rather than failing the whole project */
      }
    }
    return out.length > 0 ? out : undefined;
  };

  return {
    setName: manifest.setName || 'Live_Set',
    banks: restoredBanks,
    patterns: decodeExtras(manifest.patterns),
    pictures: decodeExtras(manifest.pictures),
    targetDevice,
    mk2BankDefaults: manifest.mk2BankDefaults,
    sxBankDefaults: manifest.sxBankDefaults,
    ogBankDefaults: manifest.ogBankDefaults,
    sp303BankDefaults: manifest.sp303BankDefaults,
    sp555BankDefaults: manifest.sp555BankDefaults,
  };
}
