/**
 * SP-404 OG card scanner — read-only.
 *
 * An OG CF card holds two independent things: the audio files
 * (`ROLAND/SP404/SMP<slot><L|R>.SPD`) and the index that points at them
 * (`WVCINFO0.SPD`, 96 entries of 23 bytes). The machine only sees what the
 * index references, so files can exist on the card and be invisible at the same
 * time. This module reports exactly that, and never writes.
 *
 * Pure and hardware-free: the caller supplies a minimal filesystem reader, so
 * the same code runs against the File System Access handle, the Electron IPC
 * bridge, or a plain folder in a test.
 */

import {
  OG_PADS_PER_BANK,
  OG_SLOT_COUNT,
  type OgSlotSpec,
  ogSmpFilename,
  ogSlotToBankPad,
  parseOgWvcInfo0,
} from './sp404og';
import type { OgBank, OgPadParams } from './sp404og';
import { DEFAULT_OG_PAD_PARAMS } from '../types/sp404';

/** What the user chose on the analysis screen. */
export type CardWriteMode = 'cancel' | 'replace' | 'merge' | 'integrate';

export const OG_CARD_ROOT = 'ROLAND/SP404';
export const OG_CARD_TABLE = `${OG_CARD_ROOT}/WVCINFO0.SPD`;
/** RDAC "unit-8" is one byte per sample, so the table length is a byte count. */
const OG_ALLOCATION = 16 * 1024;

export interface CardDirEntry {
  name: string;
  size: number;
}

/** Minimal read-only view of a card. Implemented for FSA, IPC and tests. */
export interface CardFs {
  readFile(path: string): Promise<Uint8Array | null>;
  listDir(path: string): Promise<CardDirEntry[]>;
}

export type OgCardSlotStatus =
  | 'empty'
  | 'ok'
  | 'missing-file'
  | 'incomplete-pair'
  | 'short-file';

export interface OgCardSlotReport {
  slot: number;
  bank: OgBank;
  pad: number;
  status: OgCardSlotStatus;
  /** Always present: the pad params decoded from the table (defaults when empty). */
  params: OgPadParams;
  stereo: boolean;
  /** Raw length field from the table (frames, rounded up to 16 samples). */
  sampleLen: number;
  /** Bytes the table claims for this pad (16 KB allocation units). */
  expectedBytes: number;
  leftFile: string;
  rightFile: string;
  leftBytes: number | null;
  rightBytes: number | null;
}

export interface OgCardOrphan {
  file: string;
  slot: number | null;
  channel: 'L' | 'R' | null;
  bytes: number;
  /** True when the slot exists but the table says it is empty. */
  slotEmpty: boolean;
}

export interface OgCardInventory {
  hasTable: boolean;
  tableBytes: number;
  slots: OgCardSlotReport[];
  orphans: OgCardOrphan[];
  /** Files on the card that are neither the table, PWDCHECK, nor an SMP pair. */
  otherFiles: CardDirEntry[];
  usedSlots: number;
  emptySlots: number;
  indexedBytes: number;
  orphanBytes: number;
  totalSmpBytes: number;
  /** Files on the card that are not part of the OG layout at all. */
  othersCount: number;
  warnings: string[];
}

const SMP_PATTERN = /^SMP([0-9A-F]{4})([LR])\.SPD$/i;

function decodeSmpName(name: string): { slot: number; channel: 'L' | 'R' } | null {
  const m = SMP_PATTERN.exec(name);
  if (!m) return null;
  return { slot: parseInt(m[1], 16), channel: m[2].toUpperCase() as 'L' | 'R' };
}

/** Round a table length to the 16 KB allocation the firmware uses. */
function allocatedBytes(sampleLen: number): number {
  if (sampleLen <= 0) return 0;
  return Math.ceil(sampleLen / OG_ALLOCATION) * OG_ALLOCATION;
}

export async function scanOgCard(fs: CardFs): Promise<OgCardInventory> {
  const warnings: string[] = [];
  const tableBytes = await fs.readFile(OG_CARD_TABLE);
  const hasTable = !!tableBytes && tableBytes.length >= OG_SLOT_COUNT * 23;

  const parsed = hasTable ? parseOgWvcInfo0(tableBytes!) : [];
  const files = await fs.listDir(OG_CARD_ROOT).catch(() => [] as CardDirEntry[]);
  // A card formatted by the machine but never written has no WVCINFO0.SPD yet:
  // that is a perfectly good target, not an error. Only warn when the card has
  // an unreadable table or already holds files we cannot index.
  if (tableBytes && !hasTable) {
    warnings.push(
      `WVCINFO0.SPD is ${tableBytes.length} bytes, expected ${OG_SLOT_COUNT * 23}. The card may be from another machine.`
    );
  } else if (!hasTable && files.length > 0) {
    warnings.push('No valid WVCINFO0.SPD on the card — it has never been written by an SP-404 OG.');
  }
  const byName = new Map(files.map((f) => [f.name.toUpperCase(), f]));

  // Files that look like OG samples, indexed by slot.
  const smpBySlot = new Map<number, { L?: CardDirEntry; R?: CardDirEntry }>();
  const others: CardDirEntry[] = [];
  for (const file of files) {
    const decoded = decodeSmpName(file.name);
    if (decoded) {
      const entry = smpBySlot.get(decoded.slot) ?? {};
      entry[decoded.channel] = file;
      smpBySlot.set(decoded.slot, entry);
    } else if (!/^(WVCINFO0|PWDCHECK)\.SPD$/i.test(file.name)) {
      others.push(file);
    }
  }

  const slots: OgCardSlotReport[] = [];
  for (let slot = 0; slot < OG_SLOT_COUNT; slot++) {
    const { bank, pad } = ogSlotToBankPad(slot);
    const record = parsed[slot];
    const occupied = !!record?.occupied;
    const expectedBytes = occupied ? allocatedBytes(record.sampleLen) : 0;
    const left = smpBySlot.get(slot)?.L ?? null;
    const right = smpBySlot.get(slot)?.R ?? null;
    const stereo = !!record?.stereo;

    let status: OgCardSlotStatus = 'empty';
    if (occupied) {
      // The OG loader opens the L/R pair even for a mono sample: every card the
      // machine writes carries both files, and so does ours. A missing right
      // channel is therefore a real defect, not a mono pad.
      if (!left) status = 'missing-file';
      else if (!right) status = 'incomplete-pair';
      else if (left.size < expectedBytes) status = 'short-file';
      else status = 'ok';
    }

    slots.push({
      slot,
      bank,
      pad,
      status,
      params: record?.params ?? { ...DEFAULT_OG_PAD_PARAMS },
      stereo,
      sampleLen: occupied ? record.sampleLen : 0,
      expectedBytes,
      leftFile: ogSmpFilename(slot, 'L'),
      rightFile: ogSmpFilename(slot, 'R'),
      leftBytes: left?.size ?? null,
      rightBytes: right?.size ?? null,
    });
  }

  const orphans: OgCardOrphan[] = [];
  for (const [slot, pair] of smpBySlot) {
    const record = parsed[slot];
    const indexed = !!record?.occupied;
    const report = slots[slot];
    // Only files whose slot is empty in the table are unreachable: the machine
    // indexes by slot and opens the L/R pair together.
    for (const channel of ['L', 'R'] as const) {
      const file = pair[channel];
      if (!file) continue;
      if (!indexed) {
        orphans.push({
          file: file.name,
          slot: slot < OG_SLOT_COUNT ? slot : null,
          channel,
          bytes: file.size,
          slotEmpty: !indexed,
        });
      }
    }
  }
  orphans.sort((a, b) => a.file.localeCompare(b.file));

  const usedSlots = slots.filter((s) => s.status !== 'empty').length;
  const indexedBytes = slots.reduce(
    (n, s) => n + (s.status === 'empty' ? 0 : (s.leftBytes ?? 0) + (s.rightBytes ?? 0)),
    0
  );
  const orphanBytes = orphans.reduce((n, o) => n + o.bytes, 0);
  const totalSmpBytes = [...smpBySlot.values()].reduce(
    (n, p) => n + (p.L?.size ?? 0) + (p.R?.size ?? 0),
    0
  );

  const missing = slots.filter((s) => s.status === 'missing-file').length;
  const incomplete = slots.filter((s) => s.status === 'incomplete-pair').length;
  if (missing > 0) warnings.push(`${missing} indexed pad(s) have no audio file on the card.`);
  if (incomplete > 0) {
    warnings.push(`${incomplete} indexed pad(s) are missing their right channel file.`);
  }
  if (orphans.length > 0) {
    warnings.push(
      `${orphans.length} audio file(s) sit on the card but are not in the table — the machine cannot see them.`
    );
  }

  return {
    hasTable,
    tableBytes: tableBytes?.length ?? 0,
    slots,
    orphans,
    otherFiles: others.sort((a, b) => a.name.localeCompare(b.name)),
    usedSlots,
    emptySlots: OG_SLOT_COUNT - usedSlots,
    indexedBytes,
    orphanBytes,
    totalSmpBytes,
    othersCount: others.length,
    warnings,
  };
}


/**
 * Merge base for a card write: every slot the scanner found healthy is carried
 * over untouched (same length, same params, same stereo flag). Slots with a
 * missing or truncated file are left empty rather than pointing at broken audio.
 */
export function ogMergeBase(inv: OgCardInventory): OgSlotSpec[] {
  return inv.slots.map((slot) =>
    slot.status === 'ok'
      ? { frames: slot.sampleLen, params: slot.params, stereo: slot.stereo }
      : { frames: null }
  );
}

/** Slots the merge would carry over. */
export function ogMergePreservedCount(inv: OgCardInventory): number {
  return inv.slots.filter((s) => s.status === 'ok').length;
}

/** Unused helper kept for the merge step: the slot index of a bank/pad pair. */
export function ogSlot(bank: OgBank, pad: number): number {
  return (bank.charCodeAt(0) - 'C'.charCodeAt(0)) * OG_PADS_PER_BANK + (pad - 1);
}
