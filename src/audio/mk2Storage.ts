/**
 * Renderer side of the SP-404 MK2 USB link.
 *
 * The serial protocol runs in the Electron main process (`app/mk2-link.js`),
 * because Electron/Chromium cannot open a CDC-ACM port without a user gesture
 * and because the tty path needs no native module. This module only wraps the
 * IPC bridge, so it degrades to "unavailable" in a plain browser build.
 *
 * Browsing is read-only. Project send and raw BACKUP PROJECT restore are
 * explicit, confirmed writes handled by the main process.
 */

import { MK2_USB_AVAILABLE } from '../platform';

export type Mk2Volume = 'internal' | 'card';

export interface Mk2Entry {
  name: string;
  dir: boolean;
  size: number;
}

export interface Mk2Status {
  project: number;
  bank: number;
  pad: number;
  mode: number;
  /** Timestamp added by the main process; used by the LOCAL latency log. */
  ts?: number;
}

export interface Mk2Port {
  path: string;
  label: string;
}

export interface Mk2ConnectResult {
  ok: boolean;
  reason?: string;
  message?: string;
  device?: string;
  status?: Mk2Status;
  freeKb?: number;
  /** True when connect() reused an already-healthy link (no reconnect). */
  reused?: boolean;
  /** Current USB link counter (increments on every disconnect/reconnect). */
  linkGeneration?: number;
}

export interface Mk2ListResult {
  ok: boolean;
  reason?: string;
  message?: string;
  errno?: number;
  entries?: Mk2Entry[];
}

export interface Mk2DownloadProgress {
  /** 'pull' = copy from the device to a temp folder, with totals known. */
  phase?: 'pull';
  file: string;
  fileDone: number;
  fileSize: number;
  files: number;
  bytes: number;
  totalBytes?: number;
  totalFiles?: number;
}

export interface Mk2Project {
  index: number;
  occupied: boolean;
  name: string;
  samples: number;
  /** Total sample bytes, computed from PADCONF (0 when unknown). */
  bytes?: number;
  /** PADCONF could not be read or failed validation; never selectable. */
  unreadable?: boolean;
  /** Catalog scan stopped before this slot was checked. */
  unchecked?: boolean;
  /** Some PADCONF sample sizes looked impossible; bytes are partial. */
  suspect?: boolean;
}

export interface Mk2Slot {
  index: number;
  dir: string;
  occupied: boolean;
}

export interface Mk2SendProgress {
  /** 'backup' while the target slot is copied locally, 'write' during the upload. */
  phase?: 'backup' | 'erase' | 'write';
  file: string;
  fileDone?: number;
  fileSize?: number;
  files: number;
  bytes: number;
}

export interface Mk2SendBeginResult {
  ok: boolean;
  reason?: string;
  message?: string;
  backupFiles?: number;
  backupBytes?: number;
  freeBytes?: number;
  needed?: number;
  /** True when the slot's previous content was written back automatically. */
  restored?: boolean;
  /** Local folder holding the pre-write copy, when the rollback failed. */
  backupPath?: string | null;
}

export interface Mk2BackupProject {
  slot: number;
  name: string;
  samples: number;
  files: number;
  bytes: number;
  folder: string;
}

export interface Mk2BackupManifest {
  format: string;
  version: number;
  app?: string;
  device?: string;
  source?: string;
  createdAt: string;
  complete: boolean;
  projects: Mk2BackupProject[];
}

export interface Mk2BackupProgress {
  phase: 'scan' | 'copy' | 'done';
  projectIndex?: number;
  projectCount?: number;
  projectName?: string;
  file?: string;
  files?: number;
  bytes?: number;
  totalBytes?: number;
  totalFiles?: number;
}

export interface Mk2RestoreProgress {
  phase: 'backup' | 'write' | 'reload';
  file?: string;
  files?: number;
  bytes?: number;
  fileSize?: number;
  totalBytes?: number;
  totalFiles?: number;
}

export interface Mk2BackupResult {
  ok: boolean;
  reason?: string;
  message?: string;
  dest?: string;
  files?: number;
  bytes?: number;
  projects?: Mk2BackupProject[];
}

export interface Mk2BackupOpenResult {
  ok: boolean;
  reason?: string;
  message?: string;
  token?: string;
  root?: string;
  manifest?: Mk2BackupManifest;
}

export interface Mk2RestoreResult {
  ok: boolean;
  reason?: string;
  message?: string;
  target?: number;
  files?: number;
  bytes?: number;
  restored?: boolean;
  backupPath?: string | null;
  project?: Mk2BackupProject;
}

export interface Mk2PulledFile {
  name: string;
  path: string;
  size: number;
  url: string;
}

export interface Mk2PullResult {
  ok: boolean;
  reason?: string;
  message?: string;
  token?: string;
  entries?: Mk2PulledFile[];
  files?: number;
  bytes?: number;
  /** True when the main process served an on-disk project cache. */
  cached?: boolean;
  /** True when only PADCONF.BIN was refreshed and the cached samples reused. */
  revalidated?: boolean;
}

export interface Mk2PadFlags {
  bank: string;
  pad: number;
  name?: string;
  occupied?: boolean;
  volume?: number;
  gate: boolean;
  loop: boolean;
  reverse: boolean;
  pingPong?: boolean;
  vinyl?: boolean;
  /** VINYL playback speed (10000 = 100%); PITCH/FINE are derived from it. */
  speed?: number;
  direction?: number;
  muteGroup?: number;
  bpm?: number;
  pitch?: number;
  fine?: number;
  pan?: number;
  linkGroup?: number;
  bus?: number;
  release?: number;
  /** Raw trigger/mode flags (id 0x70): bit0 Fixed Velocity, bits3/4 Chromatic. */
  flags?: number;
  bpmSync?: boolean;
  roll?: number;
  attack?: number;
  hold?: number;
  groove?: number;
  /** Wire value, signed -7..7 (UI = value + 8). */
  rate?: number;
  humanize?: number;
}

export interface Mk2DiagProbe {
  label: string;
  ok: boolean;
  ms: number;
  value?: unknown;
  error?: string;
  errno?: number;
}

export interface Mk2DiagReport {
  platform: string;
  ports: Mk2Port[];
  connected: boolean;
  device: string | null;
  probes: Mk2DiagProbe[];
}

export interface SpArchitectMk2Bridge {
  ports(): Promise<Mk2Port[]>;
  connect(devicePath?: string): Promise<Mk2ConnectResult>;
  disconnect(): Promise<{ ok: boolean }>;
  list(volume: Mk2Volume, relPath: string): Promise<Mk2ListResult>;
  /** Read-only probe of several volume roots, used by the storage diagnostic. */
  diag(): Promise<{ ok: boolean; reason?: string; report?: Mk2DiagReport }>;
  padState(): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    pad?: Mk2PadFlags;
    length?: number;
    ageMs?: number;
    project?: number;
    padIndex?: number;
    generation?: number | null;
    linkGeneration?: number;
    fresh?: boolean;
    status?: Mk2Status;
  }>;
  /** Force a fresh read of one pad block from the MK2. */
  padRead(padIndex: number): Promise<{ ok: boolean; reason?: string; message?: string; pad?: Mk2PadFlags }>;
  bankSelect(bankIndex: number): Promise<{ ok: boolean; reason?: string; message?: string; bank?: number }>;
  selectPad(padIndex: number): Promise<{ ok: boolean; reason?: string; message?: string; padIndex?: number }>;
  selectProject(index: number): Promise<{ ok: boolean; project?: number; reason?: string; message?: string }>;
  /** Rename the current project on the MK2 (it must be the loaded one). */
  renameProject(
    index: number,
    name: string
  ): Promise<{ ok: boolean; name?: string; reason?: string; message?: string }>;
  preview(request: { padIndex: number; play: boolean }): Promise<{ ok: boolean; reason?: string; message?: string }>;
  waveform(request: {
    padIndex: number;
    channels: number;
    sizeBytes: number;
  }): Promise<{ ok: boolean; reason?: string; message?: string; peaks?: number[]; wave?: number[] }>;
  sendPad(request: {
    padIndex: number;
    smp: Uint8Array;
    block: Uint8Array;
    /** Fields 66-68, outside the 199-byte block. Rate is wire -7..7. */
    groove?: number;
    rate?: number;
    humanize?: number;
  }): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    padIndex?: number;
    project?: number;
    size?: number | null;
    state?: Mk2PadFlags | null;
    restored?: boolean;
  }>;
  deletePad(padIndex: number): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    padIndex?: number;
    state?: Mk2PadFlags | null;
  }>;
  renamePad(request: { padIndex: number; name: string }): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    padIndex?: number;
    name?: string;
    state?: Mk2PadFlags | null;
  }>;
  onSendPadProgress(
    handler: (progress: { padIndex: number; sent: number; total: number }) => void
  ): () => void;
  bankFlags(request: {
    bank: number;
    /** A boolean applies to every pad; an array restores per-pad values. */
    gate?: boolean | boolean[];
    loop?: boolean | boolean[];
  }): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    bank?: number;
    pads?: number;
    sent?: string[];
  }>;
  padWrite(request: {
    padIndex?: number;
    /** Diagnostics target identity: stale captures are refused by the bridge. */
    expectedProject?: number;
    expectedGeneration?: number | null;
    /** USB link identity captured with the pad block; a reconnect invalidates it. */
    expectedLinkGeneration?: number | null;
    requireSelected?: boolean;
    volume?: number;
    gate?: boolean;
    loop?: boolean;
    reverse?: boolean;
    pingPong?: boolean;
    muteGroup?: number;
    bpm?: number;
    pitch?: number;
    fine?: number;
    pan?: number;
    linkGroup?: number;
    bus?: number;
    release?: number;
    vinyl?: boolean;
    fixedVelocity?: boolean;
    chromaticMode?: 0 | 1 | 2;
    bpmSync?: boolean;
    timeStretch?: number;
    roll?: number;
    attack?: number;
    hold?: number;
    groove?: number;
    /** Wire value, signed -7..7 (UI = value + 8). */
    rate?: number;
    humanize?: number;
  }): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    padIndex?: number;
    project?: number;
    generation?: number | null;
    linkGeneration?: number | null;
    applied?: string[];
    steps?: Array<{ paramId: number; label: string; value: number; ok: boolean; echo?: string | null; error?: string }>;
    failed?: { paramId: number; label: string; value: number; echo: null; error: string } | null;
    selectedPad?: string;
    echoed?: number;
    occupied?: boolean | null;
    bytes?: number;
    linkClosedAfter?: boolean;
    linkState?: unknown;
    errors?: Array<{ op: string; error: string }>;
    vinylOffFailed?: boolean;
    /** false when the machine kept its previous VINYL state. */
    vinylApplied?: boolean | null;
    /** false when the machine kept its previous mode flags (Fixed Velocity). */
    flagsApplied?: boolean | null;
    state?: Mk2PadFlags | null;
  }>;
  free(): Promise<{ ok: boolean; freeKb?: number; message?: string }>;
  status(): Promise<{ ok: boolean; status?: Mk2Status; message?: string; reason?: string }>;
  startRaw(): Promise<{ ok: boolean; reason?: string }>;
  stopRaw(): Promise<{ ok: boolean }>;
  onRawFrame(handler: (frame: { channel: number; short: boolean; hex: string }) => void): () => void;
  followStart(): Promise<{ ok: boolean; reason?: string }>;
  /** false in LOCAL: only the machine's bank/pad position is polled. */
  followParams?(enabled: boolean): Promise<{ ok: boolean }>;
  followStop(): Promise<{ ok: boolean }>;
  onFollowStatus(handler: (status: Mk2Status) => void): () => void;
  onFollowPad(handler: (pad: Mk2PadFlags) => void): () => void;
  download(
    volume: Mk2Volume,
    relPath: string
  ): Promise<{
    ok: boolean;
    reason?: string;
    message?: string;
    dest?: string;
    files?: number;
    bytes?: number;
  }>;
  pull(
    volume: Mk2Volume,
    relPath: string,
    options?: { cacheKey?: string; refresh?: boolean }
  ): Promise<Mk2PullResult>;
  cancelPull(): Promise<{ ok: boolean }>;
  release(token: string): Promise<{ ok: boolean }>;
  slots(): Promise<{ ok: boolean; slots?: Mk2Slot[]; message?: string }>;
  projects(): Promise<{
    ok: boolean;
    projects?: Mk2Project[];
    current?: number;
    currentUnknown?: boolean;
    /** True when the USB link died/closed during or before the scan. */
    linkDead?: boolean;
    /** Slots already present in the on-disk project cache. */
    cachedProjects?: number[];
    message?: string;
    warning?: string;
  }>;
  /** Read-only test of one slot, independent from the 16-slot scan. */
  probeSlot(index: number): Promise<{
    ok: boolean;
    project?: Mk2Project;
    bytes?: number;
    reason?: string;
    message?: string;
    absent?: boolean;
  }>;
  /** Signature of the machine's PADCONF.BIN, used to validate the project cache. */
  /** Patterns and screen pictures of a project already pulled in LIVE. */
  projectExtras(index: number): Promise<{
    ok: boolean;
    cached?: boolean;
    folder?: string;
    patterns?: { name: string; data: Uint8Array }[];
    pictures?: { name: string; data: Uint8Array }[];
    message?: string;
  }>;
  /** Render a pattern to a WAV file chosen by the user. */
  renderBounce(
    index: number,
    defaultName: string,
    durationMs: number
  ): Promise<{
    ok: boolean;
    path?: string;
    bytes?: number;
    info?: {
      channels: number;
      sampleRate: number;
      bits: number;
      dataBytes: number;
      seconds: number;
      expected: number;
    } | null;
    reason?: string;
    message?: string;
  }>;
  /** MULTIPAD: one WAV per pad, in a folder chosen by the user. */
  renderMultipad(
    index: number,
    baseName: string,
    durationMs: number
  ): Promise<{ ok: boolean; dir?: string; count?: number; reason?: string; message?: string }>;
  /** Write one screen picture into the project copy (LIVE cache). */
  savePicture(
    index: number,
    name: string,
    bytes: Uint8Array
  ): Promise<{ ok: boolean; path?: string; reason?: string; message?: string }>;
  /** Start a native OS drag for a WAV file (Finder, DAW). */
  startFileDrag(payload: {
    name: string;
    bytes: Uint8Array;
  }): Promise<{ ok: boolean; path?: string; message?: string }>;

  /** Write a PTN file into the newest local copy of the project. */
  savePattern(
    index: number,
    name: string,
    bytes: Uint8Array
  ): Promise<{ ok: boolean; path?: string; reason?: string; message?: string }>;
  /** Remove a pattern from the newest local copy of the project. */
  deletePatternCache(
    index: number,
    name: string
  ): Promise<{ ok: boolean; path?: string; reason?: string; message?: string }>;
  onRenderProgress(
    handler: (progress: { percent: number; pad?: string; index?: number; total?: number }) => void
  ): () => void;
  projectSignature(index: number): Promise<{
    ok: boolean;
    signature?: string;
    reason?: string;
    message?: string;
  }>;
  deleteProject(index: number): Promise<{ ok: boolean; message?: string }>;
  deleteEntry(
    volume: Mk2Volume,
    relPath: string,
    isDir: boolean
  ): Promise<{ ok: boolean; deleted?: number; bytes?: number; message?: string }>;
  /** Move or rename a file/folder inside one volume. */
  moveEntry(
    volume: Mk2Volume,
    from: string,
    to: string
  ): Promise<{ ok: boolean; message?: string }>;
  /** Move (same volume) or copy (across volumes) an entry. */
  copyEntry(request: {
    fromVolume: Mk2Volume;
    from: string;
    toVolume: Mk2Volume;
    to: string;
    copy?: boolean;
    deleteSource?: boolean;
  }): Promise<{ ok: boolean; bytes?: number; moved?: boolean; copied?: boolean; message?: string }>;
  freeSpace(
    volume: Mk2Volume
  ): Promise<{ ok: boolean; freeKb?: number; message?: string }>;
  sendBegin(target: number, expectedBytes: number): Promise<Mk2SendBeginResult>;
  sendFile(relPath: string, bytes: Uint8Array): Promise<{ ok: boolean; message?: string }>;
  /** Write one file (PICTURE/*.bmp, PTN/PTN*.BIN) into a project on the MK2. */
  writeProjectFile(request: {
    project: number;
    folder: 'PICTURE' | 'PTN';
    name: string;
    bytes: Uint8Array;
    /** false to defer the project reload (batch of six frames). */
    reload?: boolean;
  }): Promise<{
    ok: boolean;
    path?: string;
    bytes?: number;
    reason?: string;
    message?: string;
  }>;
  /** Read one pattern file from the MK2, to verify a save. */
  readProjectFile(request: {
    project: number;
    folder: 'PTN';
    name: string;
  }): Promise<{
    ok: boolean;
    data?: number[];
    reason?: string;
    message?: string;
  }>;
  /** Read only PADCONF.BIN (pad settings + bank tempos), without samples. */
  readPadconf(index: number): Promise<{
    ok: boolean;
    data?: number[];
    reason?: string;
    message?: string;
  }>;
  /** Read the PTN files of a project directly from the MK2. */
  readProjectPatterns(index: number, bank?: number): Promise<{
    ok: boolean;
    patterns?: Array<{ name: string; data: number[] }>;
    reason?: string;
    message?: string;
  }>;
  /** Delete one PTN file from a project on the MK2. */
  deleteProjectFile(request: {
    project: number;
    folder: 'PTN';
    name: string;
    /** false to defer the project reload. */
    reload?: boolean;
  }): Promise<{
    ok: boolean;
    deleted?: boolean;
    path?: string;
    reason?: string;
    message?: string;
    restored?: boolean;
  }>;
  sendEnd(): Promise<{ ok: boolean; message?: string; files?: number; bytes?: number }>;
  sendAbort(rollback: boolean): Promise<{ ok: boolean; message?: string }>;
  onSendProgress(handler: (p: Mk2SendProgress) => void): () => void;
  backupProjects(indexes: number[]): Promise<Mk2BackupResult>;
  openBackup(): Promise<Mk2BackupOpenResult>;
  closeBackup(token: string): Promise<{ ok: boolean }>;
  restoreProject(token: string, backupSlot: number, targetSlot: number): Promise<Mk2RestoreResult>;
  onBackupProgress(handler: (p: Mk2BackupProgress) => void): () => void;
  onRestoreProgress(handler: (p: Mk2RestoreProgress) => void): () => void;
  onProgress(handler: (p: Mk2DownloadProgress) => void): () => void;
}

declare global {
  interface Window {
    spArchitectMk2?: SpArchitectMk2Bridge;
  }
}

/**
 * Make sure the vendor link is open before a user-initiated MK2 action (LIVE,
 * patterns, screens). On Windows the link is never opened in the background:
 * the app waits for an explicit action, so those screens must ask for it.
 * Concurrent callers share one connect attempt.
 */
let ensureConnect: Promise<boolean> | null = null;
export async function ensureMk2Connection(): Promise<boolean> {
  const bridge = mk2Bridge();
  if (!bridge) return false;
  try {
    const status = await bridge.status();
    if (status?.ok) return true;
  } catch {
    /* fall through to a connect attempt */
  }
  if (!ensureConnect) {
    ensureConnect = (async () => {
      try {
        const res = await bridge.connect();
        return !!res?.ok;
      } catch {
        return false;
      }
    })().finally(() => {
      ensureConnect = null;
    });
  }
  return ensureConnect;
}

export function mk2Bridge(): SpArchitectMk2Bridge | null {
  // The Windows beta has no MK2 serial backend. Returning null here stops every
  // vendor call (followStart, status poll, file API) that could block the main
  // process and freeze the renderer.
  if (!MK2_USB_AVAILABLE) return null;
  if (typeof window === 'undefined') return null;
  return window.spArchitectMk2 ?? null;
}

export function isMk2StorageAvailable(): boolean {
  return mk2Bridge() !== null;
}

/**
 * The device cannot enumerate its own volume root (opendir succeeds but
 * readdir is refused), so the top level is a fixed list of the two directories
 * the firmware exposes. Everything else is walked normally.
 */
export const INTERNAL_ROOT: Mk2Entry[] = [
  { name: 'ROLAND', dir: true, size: 0 },
  { name: 'FCTRY', dir: true, size: 0 },
];

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
