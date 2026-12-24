/**
 * Lazy readers for ZIP archives.
 *
 * Two paths, both without ever holding the whole archive in memory:
 *
 * 1. "Stored" archives (method 0) — every ZIP this app exports — are read
 *    through their central directory and each entry becomes a File backed by a
 *    lazy slice of the picked file. ZIP64 end records and extra fields are
 *    supported, so a multi-gigabyte project still opens on any host.
 *
 * 2. Electron: anything else (a folder zipped by Finder or Explorer) is handed
 *    to the main process, which extracts it into the app's temp folder entry
 *    by entry. The files are then read over the local HTTP server, one at a
 *    time, so Windows no longer has a size limit.
 *
 * Returns null when neither path applies (a browser, or a broken archive) so
 * the caller can fall back to JSZip with its size guard.
 */

export interface StoredZipEntry {
  name: string;
  size: number;
  file: File;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const ZIP64_EXTRA_ID = 0x0001;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;

function getUint64(dv: DataView, offset: number): number {
  return dv.getUint32(offset, true) + dv.getUint32(offset + 4, true) * 0x100000000;
}

/** Locate the end record, then read the central directory (ZIP and ZIP64). */
async function readCentralDirectory(
  file: File
): Promise<{ count: number; bytes: Uint8Array } | null> {
  if (file.size < 22) return null;
  const tailSize = Math.min(file.size, 22 + 0xffff);
  const tailStart = file.size - tailSize;
  const tailBytes = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const tail = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

  let eocd = -1;
  for (let i = tailBytes.length - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) !== EOCD) continue;
    const commentLength = tail.getUint16(i + 20, true);
    if (i + 22 + commentLength <= tailBytes.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);

  if (count === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) {
    const locatorAt = tailStart + eocd - 20;
    if (locatorAt < 0) return null;
    const locator = new Uint8Array(await file.slice(locatorAt, locatorAt + 20).arrayBuffer());
    if (locator.length < 20) return null;
    const ldv = new DataView(locator.buffer, locator.byteOffset, locator.byteLength);
    if (ldv.getUint32(0, true) !== ZIP64_LOCATOR) return null;
    const z64At = getUint64(ldv, 8);
    const z64 = new Uint8Array(await file.slice(z64At, z64At + 56).arrayBuffer());
    if (z64.length < 56) return null;
    const zdv = new DataView(z64.buffer, z64.byteOffset, z64.byteLength);
    if (zdv.getUint32(0, true) !== ZIP64_EOCD) return null;
    count = getUint64(zdv, 32);
    cdSize = getUint64(zdv, 40);
    cdOffset = getUint64(zdv, 48);
  }

  if (cdOffset + cdSize > file.size) return null;
  const bytes = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  return { count, bytes };
}

/** Values that a ZIP64 extra field replaced with 0xffffffff. */
function readZip64Extra(
  extra: Uint8Array,
  values: { size: number; compressed: number; localOffset: number }
): { size: number; compressed: number; localOffset: number } {
  const out = { ...values };
  const dv = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = dv.getUint16(p, true);
    const length = dv.getUint16(p + 2, true);
    p += 4;
    if (id === ZIP64_EXTRA_ID && p + length <= extra.length) {
      let q = p;
      if (out.size === U32_MAX && q + 8 <= p + length) {
        out.size = getUint64(dv, q);
        q += 8;
      }
      if (out.compressed === U32_MAX && q + 8 <= p + length) {
        out.compressed = getUint64(dv, q);
        q += 8;
      }
      if (out.localOffset === U32_MAX && q + 8 <= p + length) {
        out.localOffset = getUint64(dv, q);
      }
    }
    p += length;
  }
  return out;
}

/**
 * Read a stored (uncompressed) archive. Null for deflate, encrypted or broken
 * archives, which the temp-extraction path (Electron) handles instead.
 */
export async function openStoredZip(
  file: File
): Promise<{ entries: StoredZipEntry[] } | null> {
  const directory = await readCentralDirectory(file);
  if (!directory) return null;
  const { count, bytes } = directory;
  const cd = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: StoredZipEntry[] = [];
  let off = 0;

  for (let i = 0; i < count; i++) {
    if (off + 46 > bytes.length || cd.getUint32(off, true) !== CENTRAL) return null;
    const method = cd.getUint16(off + 10, true);
    const nameLen = cd.getUint16(off + 28, true);
    const extraLen = cd.getUint16(off + 30, true);
    const commentLen = cd.getUint16(off + 32, true);
    const fullName = decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen));
    const extra = bytes.subarray(off + 46 + nameLen, off + 46 + nameLen + extraLen);

    let sizes = {
      size: cd.getUint32(off + 24, true),
      compressed: cd.getUint32(off + 20, true),
      localOffset: cd.getUint32(off + 42, true),
    };
    if (
      sizes.size === U32_MAX ||
      sizes.compressed === U32_MAX ||
      sizes.localOffset === U32_MAX
    ) {
      sizes = readZip64Extra(extra, sizes);
    }
    off += 46 + nameLen + extraLen + commentLen;

    if (method !== 0) return null;
    if (!fullName || fullName.endsWith('/')) continue;

    // Local header: the data starts after its own name/extra fields, which can
    // differ from the central directory's.
    const lhBytes = new Uint8Array(await file.slice(sizes.localOffset, sizes.localOffset + 30).arrayBuffer());
    if (lhBytes.length < 30) return null;
    const lh = new DataView(lhBytes.buffer, lhBytes.byteOffset, lhBytes.byteLength);
    if (lh.getUint32(0, true) !== LOCAL) return null;
    const dataStart = sizes.localOffset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    if (dataStart + sizes.size > file.size) return null;

    const baseName = fullName.split('/').pop() || fullName;
    const blob = file.slice(dataStart, dataStart + sizes.size);
    entries.push({ name: fullName, size: sizes.size, file: new File([blob], baseName) });
  }

  return entries.length > 0 ? { entries } : null;
}

// ---------------------------------------------------------------- Electron

interface ElectronZipEntry {
  name: string;
  path: string;
  size: number;
  url: string;
}

interface ElectronZipResult {
  ok: boolean;
  token?: string;
  entries?: ElectronZipEntry[];
  message?: string;
  cancelled?: boolean;
}

interface ElectronZipBridge {
  pathForFile?(file: File): string;
  extract?(filePath: string): Promise<ElectronZipResult | null>;
  pick?(): Promise<ElectronZipResult | null>;
}

declare global {
  interface Window {
    spArchitectZip?: ElectronZipBridge;
  }
}

function electronZip(): ElectronZipBridge | null {
  if (typeof window === 'undefined') return null;
  return window.spArchitectZip && typeof window.spArchitectZip.extract === 'function'
    ? window.spArchitectZip
    : null;
}

export function electronZipAvailable(): boolean {
  return electronZip() !== null;
}

/**
 * Extract a ZIP in the Electron main process (its temp folder), then read each
 * entry over the local server. Returns null outside Electron.
 */
export async function openZipViaTemp(
  file: File,
  onProgress?: (done: number, total: number, name: string) => void
): Promise<StoredZipEntry[] | null> {
  const bridge = electronZip();
  if (!bridge?.extract) return null;
  const path = bridge.pathForFile?.(file);
  if (!path) return null;

  let result: ElectronZipResult | null = null;
  try {
    result = await bridge.extract(path);
  } catch {
    return null;
  }
  if (!result?.ok || !result.entries?.length) return null;

  const entries: StoredZipEntry[] = [];
  for (let i = 0; i < result.entries.length; i++) {
    const entry = result.entries[i];
    try {
      const res = await fetch(entry.url);
      if (!res.ok) continue;
      const blob = await res.blob();
      entries.push({
        name: entry.path,
        size: blob.size,
        file: new File([blob], entry.name),
      });
      onProgress?.(i + 1, result.entries.length, entry.path);
    } catch {
      /* one bad entry must not abort the whole import */
    }
  }
  return entries.length > 0 ? entries : null;
}

/**
 * Any ZIP, with no size limit where the host allows it: the stored fast path
 * first, then the Electron temp extraction.
 */
export async function openZipEntries(
  file: File,
  onProgress?: (done: number, total: number, name: string) => void
): Promise<StoredZipEntry[] | null> {
  const stored = await openStoredZip(file);
  if (stored) return stored.entries;
  return openZipViaTemp(file, onProgress);
}
