/**
 * Native project import for the SP-family export formats (round-trip).
 *
 * Additive only — this module never touches the export code paths. It lets a
 * user drop the very archive the app exports (ZIP) or its extracted files back
 * onto a bank and have every sample land on the pad it belongs to, exactly like
 * the SP-303 `.SP0` path already does.
 *
 * Supported here:
 *   - SP-404 SX/A : A0000001.WAV… naming + PAD_INFO.BIN native pad params
 *   - SP-404 OG   : C01.wav… naming (96 slots)
 *   - SP-202      : A01.wav…D08.wav naming
 *   - SP-505      : C01_name.wav… naming
 *   - SP-555      : C01_name.wav… naming (ROLAND/IMPORT)
 * ZIP archives are expanded transparently (folder paths preserved).
 *
 * Not yet: SP-404 MK2 (RFWV `.SMP`) and SP-202/SP-555 native RDAC card decoding.
 */

import JSZip from 'jszip';
import { BankId, DeviceId, SxPadParams } from '../types/sp404';
import { openZipEntries } from './zipReader';

export interface DroppedFile {
  /** Basename as it appears on disk / inside the archive. */
  name: string;
  /** Path inside the archive (folder-preserving); equals `name` for loose files. */
  path: string;
  /** File size; used to tell the 96-slot OG table from the 128-slot SP-555 one. */
  size?: number;
  file: File;
}

const BANK_IDS: BankId[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const SXA_BANK_LETTERS = 'ABCDEFGHIJ';

/** Above this size the in-browser fallback would run out of memory. */
const BROWSER_ZIP_LIMIT = 512 * 1024 * 1024;

/** Expand any dropped `.zip` archives into their contained files (paths kept). */
export async function expandDroppedArchives(files: File[]): Promise<DroppedFile[]> {
  const out: DroppedFile[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      try {
        // Lazy reader first: stored archives stream from disk, and Electron
        // extracts anything else into its temp folder. JSZip is the last
        // resort (browser dev), where the archive has to fit in memory.
        const lazy = await openZipEntries(f);
        if (lazy) {
          for (const entry of lazy) {
            const base = entry.name.split('/').pop() || entry.name;
            if (!base || base.startsWith('.')) continue;
            out.push({ name: base, path: entry.name, size: entry.size, file: entry.file });
          }
          continue;
        }
        if (f.size > BROWSER_ZIP_LIMIT) {
          console.error('ZIP too large for the in-browser reader:', f.name);

          continue;
        }
        const zip = await JSZip.loadAsync(await f.arrayBuffer());
        for (const entry of Object.values(zip.files)) {
          if (entry.dir) continue;
          const base = entry.name.split('/').pop() || entry.name;
          if (!base || base.startsWith('.')) continue;
          const blob = await entry.async('blob');
          out.push({ name: base, path: entry.name, size: blob.size, file: new File([blob], base) });
        }
      } catch (err) {
        console.error('ZIP expand failed:', f.name, err);
      }
    } else if (!f.name.startsWith('.')) {
      const relative = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
      out.push({ name: f.name, path: relative || f.name, size: f.size, file: f });
    }
  }
  return out;
}

/** Extensions accepted by the drop targets: audio plus native project files. */
const IMPORTABLE_EXT = /\.(wav|mp3|aif|aiff|ogg|flac|m4a|sp0|spd|bin|smp|zip|spa|spset)$/i;

/** True for files a pad/bank drop should accept (audio or native project). */
export function isImportableFile(file: File): boolean {
  return file.type.startsWith('audio/') || IMPORTABLE_EXT.test(file.name);
}

function readFileEntry(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

function readAllEntries(entry: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = entry.createReader();
  const out: FileSystemEntry[] = [];
  return new Promise((resolve, reject) => {
    const readBatch = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(out);
          return;
        }
        out.push(...batch);
        readBatch();
      }, reject);
    };
    readBatch();
  });
}

async function walkEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    out.push(await readFileEntry(entry as FileSystemFileEntry));
  } else if (entry.isDirectory) {
    const children = await readAllEntries(entry as FileSystemDirectoryEntry);
    for (const child of children) await walkEntry(child, out);
  }
}

/**
 * Collect the files of a drag-and-drop payload, recursively traversing dropped
 * folders (a device card is a folder tree, not a flat file list). Falls back to
 * `dataTransfer.files` when the entry API is unavailable.
 */
export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  // `webkitGetAsEntry()` must be read synchronously, before any await.
  const entries: FileSystemEntry[] = [];
  const items = dataTransfer.items;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind !== 'file') continue;
      const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
      if (entry) entries.push(entry);
    }
  }
  if (entries.length > 0) {
    const out: File[] = [];
    for (const entry of entries) await walkEntry(entry, out);
    if (out.length > 0) return out;
  }
  return Array.from(dataTransfer.files || []);
}

/**
 * Map a native filename to its (bank, pad) for a given device. Returns null when
 * the name does not follow the device's export convention.
 */
export function matchDeviceFileName(
  deviceId: DeviceId,
  name: string
): { bank: BankId; pad: number } | null {
  const n = name.trim();
  const mk = (bankLetter: string, padStr: string, maxPad: number) => {
    const bank = bankLetter.toUpperCase() as BankId;
    if (!BANK_IDS.includes(bank)) return null;
    const pad = parseInt(padStr, 10);
    if (!Number.isFinite(pad) || pad < 1 || pad > maxPad) return null;
    return { bank, pad };
  };
  switch (deviceId) {
    case 'SP-404_SX_A': {
      const m = /^([A-J])(\d{7})\.wav$/i.exec(n);
      return m ? mk(m[1], m[2].slice(-2), 12) : null;
    }
    case 'SP-404_OG': {
      const m = /^([C-J])(\d{2})\.wav$/i.exec(n);
      return m ? mk(m[1], m[2], 12) : null;
    }
    case 'SP-202': {
      const m = /^([A-D])(\d{2})\.wav$/i.exec(n);
      return m ? mk(m[1], m[2], 8) : null;
    }
    case 'SP-505': {
      const m = /^([C-F])(\d{2})_.*\.wav$/i.exec(n);
      return m ? mk(m[1], m[2], 16) : null;
    }
    case 'SP-555': {
      const m = /^([C-J])(\d{2})_.*\.wav$/i.exec(n);
      return m ? mk(m[1], m[2], 16) : null;
    }
    default:
      return null;
  }
}

export interface SxaPadInfoEntry extends SxPadParams {
  start: number;
  end: number;
  fileFormat: number;
  channels: 1 | 2;
}

/**
 * Parse PAD_INFO.BIN (120 × 32 B big-endian records). Empty pads are returned as
 * null; occupied pads expose the native playback params (volume/lofi/loop/gate/
 * reverse/tempoMode/tempo) plus their byte range.
 */
export function parseSxaPadInfo(bytes: Uint8Array): (SxaPadInfoEntry | null)[] {
  const out: (SxaPadInfoEntry | null)[] = new Array(120).fill(null);
  if (bytes.byteLength < 120 * 32) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 120; i++) {
    const o = i * 32;
    const start = view.getUint32(o + 0, false);
    const end = view.getUint32(o + 4, false);
    if (end <= start) continue; // empty slot (start == end == 512)
    const originalTempo = view.getUint32(o + 24, false) / 10;
    const userTempo = view.getUint32(o + 28, false) / 10;
    out[i] = {
      start,
      end,
      volume: bytes[o + 16],
      lofi: bytes[o + 17] !== 0,
      loop: bytes[o + 18] !== 0,
      gate: bytes[o + 19] !== 0,
      reverse: bytes[o + 20] !== 0,
      fileFormat: bytes[o + 21],
      channels: bytes[o + 22] === 1 ? 1 : 2,
      tempoMode: (bytes[o + 23] === 1 ? 1 : bytes[o + 23] === 2 ? 2 : 0) as 0 | 1 | 2,
      // The pad's user tempo is the value the machine uses in USER mode and
      // the one this app edits. Fall back to the analysed original tempo.
      tempo: userTempo > 0 ? userTempo : originalTempo > 0 ? originalTempo : 120,
    };
  }
  return out;
}

export interface RiffPcm {
  ch0: Float32Array;
  ch1: Float32Array | null;
  frames: number;
  channels: 1 | 2;
  sampleRate: number;
}

/**
 * Minimal RIFF/WAVE PCM16 reader that skips unknown chunks — needed for SX/A
 * files whose 512-byte header carries a non-standard `RLND` chunk (which
 * `decodeAudioData` may reject). Returns null for anything it can't read.
 */
export function parseRiffPcm16(bytes: Uint8Array): RiffPcm | null {
  if (bytes.byteLength < 44) return null;
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 12;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= bytes.byteLength) {
    const id = tag(off);
    const size = view.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, bytes.byteLength - body);
      break;
    }
    off = body + size + (size & 1);
  }
  if (bits !== 16 || channels < 1 || dataOff < 0 || sampleRate <= 0) return null;
  const ch = channels >= 2 ? 2 : 1;
  const frames = Math.floor(dataLen / (2 * ch));
  const ch0 = new Float32Array(frames);
  const ch1 = ch === 2 ? new Float32Array(frames) : null;
  let p = dataOff;
  for (let i = 0; i < frames; i++) {
    ch0[i] = view.getInt16(p, true) / 32768;
    p += 2;
    if (ch1) {
      ch1[i] = view.getInt16(p, true) / 32768;
      p += 2;
    }
  }
  return { ch0, ch1, frames, channels: ch as 1 | 2, sampleRate };
}

/** Linear resample of an AudioBuffer to a new rate (fallback path only). */
export function resampleLinearBuffer(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  targetRate: number
): AudioBuffer {
  const numChannels = buffer.numberOfChannels;
  const oldRate = buffer.sampleRate;
  const oldLength = buffer.length;
  const newLength = Math.max(1, Math.ceil((oldLength * targetRate) / oldRate));
  const out = ctx.createBuffer(numChannels, newLength, targetRate);
  const ratio = (oldLength - 1) / (newLength - 1 || 1);
  for (let c = 0; c < numChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < newLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = src[idx] ?? 0;
      const s1 = src[Math.min(idx + 1, oldLength - 1)] ?? 0;
      dst[i] = s0 + frac * (s1 - s0);
    }
  }
  return out;
}

/** True for devices that support by-name native project import. */
export function deviceSupportsNativeImport(deviceId: DeviceId): boolean {
  return (
    deviceId === 'SP-404_SX_A' ||
    deviceId === 'SP-404_OG' ||
    deviceId === 'SP-202' ||
    deviceId === 'SP-505' ||
    deviceId === 'SP-555'
  );
}

/** Detect which device an expanded drop belongs to (marker files first). */
export function detectArchiveDevice(
  items: { name: string; path: string; size?: number }[]
): DeviceId | null {
  const paths = items.map((i) => i.path.toUpperCase());
  const has = (suffix: string) => paths.some((p) => p.endsWith(suffix));
  if (has('SMPINFO0.SP0')) return 'SP-303';
  if (has('PADCONF.BIN') || paths.some((p) => p.endsWith('.SMP'))) return 'SP-404_MK2';
  if (has('PAD_INFO.BIN')) return 'SP-404_SX_A';
  // SP-555 and SP-404 OG share the WVCINFO0.SPD name. The folder path is the
  // reliable discriminator; the table size (2944 vs 2208) covers a flat drop.
  const wvc = items.find((i) => /WVCINFO0\.SPD$/i.test(i.name));
  const wvcPath = (wvc?.path || '').toUpperCase();
  if (wvc) {
    if (wvcPath.includes('/ROLAND/SP555/') || wvcPath.startsWith('ROLAND/SP555/') ||
        wvcPath.includes('/SP555/') || wvcPath.startsWith('SP555/')) {
      return 'SP-555';
    }
    if (wvc.size === 2944) return 'SP-555';
    if (wvc.size === 2208 || wvcPath.includes('/SP404/') || wvcPath.startsWith('SP404/')) {
      return 'SP-404_OG';
    }
  }
  if (has('WVCINFO0.SPD')) return 'SP-404_OG';
  if (paths.some((p) => p.includes('/ROLAND/IMPORT/') || p.startsWith('ROLAND/IMPORT/'))) {
    return 'SP-555';
  }
  return null;
}
