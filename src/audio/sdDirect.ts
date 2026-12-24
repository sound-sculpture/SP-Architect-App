/**
 * Direct SD-card write for MK2 projects via the File System Access API
 * (Chrome/Edge, localhost or HTTPS). Writes IMPORT/<Project>/ straight onto
 * the card: no ZIP, no manual copy, no AppleDouble `._` files (the API writes
 * data forks only — dot_clean becomes unnecessary).
 */

import { Mk2ProjectBuild } from './exportService';

// Minimal File System Access API shapes (avoids depending on TS DOM lib version).
export interface FSFileHandle {
  createWritable(): Promise<{
    write(data: Uint8Array | Blob): Promise<void>;
    close(): Promise<void>;
  }>;
  getFile?(): Promise<File>;
}
export interface FSDirHandle {
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FSDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FSFileHandle>;
  /** Set when the folder was picked through the Electron IPC bridge. */
  __spaFsToken?: string;
  __spaFsPath?: string;
}

export interface SpArchitectFsBridge {
  pickDirectory(): Promise<{ token: string; name: string; path: string } | null>;
  getDir(token: string, relPath: string, create: boolean): Promise<void>;
  getFile(token: string, relPath: string, create: boolean): Promise<void>;
  createWritable(token: string, relPath: string): Promise<string>;
  write(writerId: string, data: Uint8Array): Promise<void>;
  close(writerId: string): Promise<void>;
  abort(writerId: string): Promise<void>;
  stat(token: string, relPath: string): Promise<{ size: number }>;
  readFile(token: string, relPath: string): Promise<Uint8Array>;
  listDir(
    token: string,
    relPath: string
  ): Promise<{ name: string; size: number; dir: boolean }[]>;
  freeSpace?(token: string): Promise<{ free: number; total: number } | null>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FSDirHandle>;
    spArchitectFs?: SpArchitectFsBridge;
  }
}

function ipcJoin(base: string, name: string): string {
  return base ? `${base}/${name}` : name;
}

function makeIpcDirHandle(token: string, relPath: string): FSDirHandle {
  const bridge = () => window.spArchitectFs!;
  const handle: FSDirHandle = {
    __spaFsToken: token,
    __spaFsPath: relPath,
    async getDirectoryHandle(name, opts) {
      const rel = ipcJoin(relPath, name);
      await bridge().getDir(token, rel, !!opts?.create);
      return makeIpcDirHandle(token, rel);
    },
    async getFileHandle(name, opts) {
      const rel = ipcJoin(relPath, name);
      await bridge().getFile(token, rel, !!opts?.create);
      return makeIpcFileHandle(token, rel);
    },
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
  } as FSDirHandle & {
    queryPermission(): Promise<'granted'>;
    requestPermission(): Promise<'granted'>;
  };
  return handle;
}

function makeIpcFileHandle(token: string, relPath: string): FSFileHandle {
  const bridge = () => window.spArchitectFs!;
  return {
    async createWritable() {
      const writerId = await bridge().createWritable(token, relPath);
      return {
        async write(data: Uint8Array | Blob) {
          const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
          await bridge().write(writerId, bytes);
        },
        async close() {
          await bridge().close(writerId);
        },
        async abort() {
          await bridge().abort(writerId);
        },
      };
    },
    async getFile() {
      const st = await bridge().stat(token, relPath);
      return { size: st.size } as File;
    },
  } as FSFileHandle & { getFile(): Promise<File> };
}

/**
 * Read-only view of a card folder, shared by the FSA handle and the Electron
 * IPC handle. Used by the card analysis screen; never writes.
 */
export async function readCardBytes(
  root: FSDirHandle,
  relPath: string
): Promise<Uint8Array | null> {
  const segments = relPath.split('/').filter(Boolean);
  if (root.__spaFsToken) {
    try {
      return await window.spArchitectFs!.readFile(root.__spaFsToken, segments.join('/'));
    } catch {
      return null;
    }
  }
  try {
    let dir = root;
    for (const seg of segments.slice(0, -1)) dir = await dir.getDirectoryHandle(seg);
    const handle = await dir.getFileHandle(segments[segments.length - 1]);
    const file = await handle.getFile!();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export async function listCardDir(
  root: FSDirHandle,
  relPath: string
): Promise<{ name: string; size: number; dir: boolean }[]> {
  const segments = relPath.split('/').filter(Boolean);
  if (root.__spaFsToken) {
    try {
      const rel = ipcJoin(root.__spaFsPath || '', segments.join('/'));
      return await window.spArchitectFs!.listDir(root.__spaFsToken, rel);
    } catch {
      return [];
    }
  }
  try {
    let dir = root;
    for (const seg of segments) dir = await dir.getDirectoryHandle(seg);
    const iterator = (dir as unknown as { values(): AsyncIterable<[string, any]> }).values();
    const out: { name: string; size: number; dir: boolean }[] = [];
    for await (const [name, handle] of iterator) {
      if (handle.kind === 'directory') {
        out.push({ name, size: 0, dir: true });
      } else {
        const file = await handle.getFile();
        out.push({ name, size: file.size, dir: false });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function isSdWriteSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    (typeof window.spArchitectFs !== 'undefined' ||
      typeof window.showDirectoryPicker === 'function')
  );
}

const SD_DB = 'sp-architect';
const SD_STORE = 'handles';
const SD_KEY = 'sddir';

function openSdDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SD_DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(SD_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Remember the SD folder handle for next time (no re-pick). Best effort. */
export async function rememberSdRoot(handle: FSDirHandle, key = SD_KEY): Promise<void> {
  // IPC folder handles cannot be serialised; the user simply picks the folder
  // again next time.
  if (handle.__spaFsToken) return;
  try {
    const db = await openSdDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SD_STORE, 'readwrite');
      tx.objectStore(SD_STORE).put(handle, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Private mode etc: skip silently.
  }
}

export async function loadRememberedSdRoot(key = SD_KEY): Promise<{ handle: FSDirHandle; granted: boolean } | null> {
  // In Electron the folder is picked through the native IPC dialog every time.
  // Do not touch IndexedDB: a stale/blocked handle DB can make the write click
  // appear to do nothing.
  if (typeof window !== 'undefined' && window.spArchitectFs) return null;
  try {
    const db = await openSdDb();
    const handle = await new Promise<FSDirHandle | null>((resolve) => {
      const tx = db.transaction(SD_STORE, 'readonly');
      const req = tx.objectStore(SD_STORE).get(key);
      req.onsuccess = () => resolve((req.result as FSDirHandle) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    if (!handle) return null;
    // Check permission state without prompting; caller re-grants in-gesture if needed.
    try {
      const query = (handle as unknown as { queryPermission?: (o: { mode: string }) => Promise<string> }).queryPermission;
      const state = query ? await query.call(handle, { mode: 'readwrite' }) : 'granted';
      return { handle, granted: state === 'granted' };
    } catch {
      return { handle, granted: false };
    }
  } catch {
    return null;
  }
}

export async function ensureSdPermission(handle: FSDirHandle): Promise<boolean> {
  if (handle.__spaFsToken) return true;
  const h = handle as unknown as {
    queryPermission?: (o: { mode: string }) => Promise<string>;
    requestPermission?: (o: { mode: string }) => Promise<string>;
  };
  try {
    if (await h.queryPermission?.({ mode: 'readwrite' }) === 'granted') return true;
    return (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

export async function forgetSdRoot(key = SD_KEY): Promise<void> {
  try {
    const db = await openSdDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SD_STORE, 'readwrite');
      tx.objectStore(SD_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

/** Re-read every written file size and compare with expected bytes. */
export async function verifySdEntries(
  sdRoot: FSDirHandle,
  entries: { path: string; data: Uint8Array | Blob }[]
): Promise<{ ok: number; bad: string[] }> {
  let ok = 0;
  const bad: string[] = [];
  for (const entry of entries) {
    try {
      const parts = entry.path.split('/').filter(Boolean);
      const fileName = parts.pop() as string;
      let dir = sdRoot;
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const handle = await dir.getFileHandle(fileName);
      const file = await (handle as unknown as { getFile(): Promise<File> }).getFile();
      const expected = entry.data instanceof Blob ? entry.data.size : entry.data.byteLength;
      if (file.size === expected) ok++;
      else bad.push(`${entry.path} (size ${file.size} != ${expected})`);
    } catch {
      bad.push(`${entry.path} (unreadable)`);
    }
  }
  return { ok, bad };
}

export type CardFamily =
  | 'SP-404_OG'
  | 'SP-555'
  | 'SP-404_SX_A'
  | 'SP-404_MK2'
  | 'SP-303';

export interface CardInspection {
  families: CardFamily[];
  evidence: string[];
  blank: boolean;
  /** A ROLAND/ folder exists, even if it carries no project marker yet. */
  rolandRoot?: boolean;
}

async function hasDir(root: FSDirHandle, path: string): Promise<boolean> {
  try {
    const parts = path.split('/').filter(Boolean);
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a path one component at a time, matching names case-insensitively.
 * FAT volumes written by the machines are not consistently cased ("Roland",
 * "SP404", "smpl"...), and a wrong case made a perfectly valid card look blank.
 * Returns the real path as it exists on the card, or null.
 */
async function resolveCardPath(
  root: FSDirHandle,
  path: string,
  wantDir: boolean
): Promise<string | null> {
  // Fast path: the exact spelling. Cards written by the machines use it, and
  // test doubles may not implement directory listing at all.
  const exact = wantDir ? await hasDir(root, path) : await hasFile(root, path);
  if (exact) return path;

  const parts = path.split('/').filter(Boolean);
  let real = '';
  for (const part of parts) {
    const entries = await listCardDir(root, real);
    const hit =
      entries.find((e) => e.name === part && e.dir === wantDir) ??
      entries.find((e) => e.name.toLowerCase() === part.toLowerCase() && e.dir === wantDir);
    if (!hit) return null;
    real = real ? `${real}/${hit.name}` : hit.name;
  }
  return real;
}

async function hasFile(root: FSDirHandle, path: string): Promise<boolean> {
  try {
    const parts = path.split('/').filter(Boolean);
    const fileName = parts.pop() as string;
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    await dir.getFileHandle(fileName);
    return true;
  } catch {
    return false;
  }
}

/**
 * Content-based card-family preflight. A CF or SD card cannot be identified by
 * its physical media type: OG and SP-555 are both CompactFlash, SX/A and MK2
 * are both SD. The existing project tree is the reliable marker.
 */
export async function inspectSdCard(root: FSDirHandle): Promise<CardInspection> {
  const evidence: string[] = [];
  const families = new Set<CardFamily>();
  const add = (family: CardFamily, mark: string) => {
    families.add(family);
    evidence.push(mark);
  };
  const file = (path: string) => resolveCardPath(root, path, false);
  const dir = (path: string) => resolveCardPath(root, path, true);

  // Native OG / SP-555 CF trees. A directory written by the machine is enough;
  // a card whose index was never created still gets its family from the audio
  // files it already carries.
  const ogTable = await file('ROLAND/SP404/WVCINFO0.SPD');
  const ogDir = ogTable ? 'ROLAND/SP404' : await dir('ROLAND/SP404');
  if (ogTable) {
    add('SP-404_OG', ogTable);
  } else if (ogDir) {
    const files = await listCardDir(root, ogDir);
    const smp = files.filter((f) => !f.dir && /^SMP[0-9A-F]{4}[LR]\.SPD$/i.test(f.name)).length;
    add('SP-404_OG', smp > 0 ? `${ogDir}/ (${smp} SMP files)` : `${ogDir}/`);
  }

  const sp555Table = await file('ROLAND/SP555/WVCINFO0.SPD');
  const sp555Dir = sp555Table ? 'ROLAND/SP555' : await dir('ROLAND/SP555');
  if (sp555Table) {
    add('SP-555', sp555Table);
  } else if (sp555Dir) {
    const files = await listCardDir(root, sp555Dir);
    const smp = files.filter((f) => !f.dir && /^SMP[0-9A-F]{4}[LR]\.SPD$/i.test(f.name)).length;
    add('SP-555', smp > 0 ? `${sp555Dir}/ (${smp} SMP files)` : `${sp555Dir}/`);
  } else {
    const importDir = await dir('ROLAND/IMPORT');
    if (importDir) add('SP-555', `${importDir}/`);
  }

  // SX/A SD tree (SP-404SX and SP-404A share it).
  const sxInfo = await file('ROLAND/SP-404SX/SMPL/PAD_INFO.BIN');
  if (sxInfo) {
    add('SP-404_SX_A', sxInfo);
  } else {
    const sxDir = (await dir('ROLAND/SP-404SX')) || (await dir('ROLAND/SP-404A'));
    if (sxDir) add('SP-404_SX_A', `${sxDir}/`);
  }

  // MK2 native project tree.
  const mk2Import = await dir('IMPORT');
  if (mk2Import) add('SP-404_MK2', `${mk2Import}/`);
  else {
    const padconf = await file('PADCONF.BIN');
    if (padconf) add('SP-404_MK2', padconf);
  }

  // SP-303 SmartMedia root.
  const sp303Info = await file('SMPINFO0.SP0');
  if (sp303Info) add('SP-303', sp303Info);

  const rolandRoot = await dir('ROLAND');
  return { families: [...families], evidence, blank: families.size === 0, rolandRoot: !!rolandRoot };
}

export async function pickSdRoot(): Promise<FSDirHandle> {
  if (!isSdWriteSupported()) {
    throw new Error('Direct SD write is not available in this build.');
  }
  if (window.spArchitectFs) {
    const picked = await window.spArchitectFs.pickDirectory();
    if (!picked) {
      throw new DOMException('The user aborted a request.', 'AbortError');
    }
    return makeIpcDirHandle(picked.token, '');
  }
  return window.showDirectoryPicker!({ mode: 'readwrite' });
}

async function ensureDir(root: FSDirHandle, path: string): Promise<FSDirHandle> {
  let dir = root;
  for (const part of path.split('/').filter(Boolean)) {
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  return dir;
}

/**
 * Write a built MK2 project onto the SD root (select the card volume itself:
 * the folder that contains IMPORT/). Creates missing folders, overwrites files.
 */
export async function writeMk2ProjectToSd(
  sdRoot: FSDirHandle,
  build: Mk2ProjectBuild,
  onProgress?: (written: number, total: number, currentFile: string) => void
): Promise<{ filesWritten: number }> {
  const total = build.entries.length + build.emptyDirs.length;
  let written = 0;

  for (const dir of build.emptyDirs) {
    await ensureDir(sdRoot, dir);
    written++;
    onProgress?.(written, total, `${dir}/`);
  }

  for (const entry of build.entries) {
    await writeEntry(sdRoot, entry.path, entry.data);
    written++;
    const segs = entry.path.split('/').filter(Boolean);
    onProgress?.(written, total, segs.length > 0 ? segs[segs.length - 1] : entry.path);
  }

  return { filesWritten: written };
}

async function writeEntry(sdRoot: FSDirHandle, path: string, data: Uint8Array | Blob): Promise<void> {
  const parts = path.split('/').filter(Boolean);
  const fileName = parts.pop() as string;
  const dir = await ensureDir(sdRoot, parts.join('/'));
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
}

/** Write converted WAV entries (SX/A: ROLAND/…/A0000001.WAV) onto the SD root. */
export async function writeWavEntriesToSd(
  sdRoot: FSDirHandle,
  entries: { path: string; data: Uint8Array | Blob }[],
  onProgress?: (written: number, total: number, currentFile: string) => void
): Promise<{ filesWritten: number }> {
  let written = 0;
  for (const entry of entries) {
    await writeEntry(sdRoot, entry.path, entry.data);
    written++;
    const segs = entry.path.split('/').filter(Boolean);
    onProgress?.(written, entries.length, segs.length > 0 ? segs[segs.length - 1] : entry.path);
  }
  return { filesWritten: written };
}

/**
 * Free space on the volume behind a card handle, in bytes, or null when the
 * host cannot tell (browser File System Access has no portable API).
 *
 * A 64 MB SmartMedia fills up quickly, and a write that runs out of room in
 * the middle of the card makes macOS unmount the volume. Callers check this
 * before writing anything.
 */
export async function cardFreeSpace(
  root: FSDirHandle
): Promise<{ free: number; total: number } | null> {
  if (root.__spaFsToken && window.spArchitectFs?.freeSpace) {
    try {
      return await window.spArchitectFs.freeSpace(root.__spaFsToken);
    } catch {
      return null;
    }
  }
  return null;
}

/** Total bytes an entry list will write. */
export function entriesByteSize(entries: { data: Uint8Array | Blob }[]): number {
  let total = 0;
  for (const entry of entries) {
    total += entry.data instanceof Blob ? entry.data.size : entry.data.byteLength;
  }
  return total;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}
