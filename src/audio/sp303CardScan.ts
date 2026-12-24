/**
 * SP-303 card scanner — read-only.
 *
 * The SP-303 keeps its 16 slots in `SMPINFO0.SP0` at the card root (a 64 KB
 * append-only log; the last written block is the current state). Audio lives in
 * `SMP<slot><L|R>.SP0` files beside it. As on the OG and the 555, the machine
 * only plays what the table references: files can sit on the card and stay
 * invisible.
 *
 * Pure and hardware-free: the caller supplies a small filesystem reader.
 */

import { SP303_SLOT_COUNT, parseSmpInfo, slotFilename } from './rdac303';
import type { Sp303PadParams } from '../types/sp404';

export const SP303_CARD_TABLE = 'SMPINFO0.SP0';
export const SP303_BANKS = ['C', 'D'] as const;
export type Sp303Bank = (typeof SP303_BANKS)[number];
export const SP303_PADS_PER_BANK = 8;

export interface CardDirEntry {
  name: string;
  size: number;
}

export interface CardFs {
  readFile(path: string): Promise<Uint8Array | null>;
  listDir(path: string): Promise<CardDirEntry[]>;
}

export type Sp303SlotStatus = 'empty' | 'ok' | 'missing-file' | 'short-file' | 'no-table';

export interface Sp303SlotReport {
  slot: number;
  bank: Sp303Bank;
  pad: number;
  status: Sp303SlotStatus;
  params: Sp303PadParams;
  stereo: boolean;
  /** Bytes the table claims for this pad. */
  sampleLen: number;
  expectedBytes: number;
  leftFile: string;
  rightFile: string;
  leftBytes: number | null;
  rightBytes: number | null;
}

export interface Sp303Orphan {
  file: string;
  slot: number | null;
  bytes: number;
}

export interface Sp303CardInventory {
  hasTable: boolean;
  tableBytes: number;
  slots: Sp303SlotReport[];
  orphans: Sp303Orphan[];
  otherFiles: CardDirEntry[];
  usedSlots: number;
  emptySlots: number;
  indexedBytes: number;
  orphanBytes: number;
  totalSmpBytes: number;
  othersCount: number;
  warnings: string[];
}

const SMP_PATTERN = /^SMP([0-9A-F]{4})([LR])\.SP0$/i;

function decodeSmpName(name: string): { slot: number; channel: 'L' | 'R' } | null {
  const m = SMP_PATTERN.exec(name);
  if (!m) return null;
  return { slot: parseInt(m[1], 16), channel: m[2].toUpperCase() as 'L' | 'R' };
}

export function sp303SlotToBankPad(slot: number): { bank: Sp303Bank; pad: number } {
  return {
    bank: slot < SP303_PADS_PER_BANK ? 'C' : 'D',
    pad: (slot % SP303_PADS_PER_BANK) + 1,
  };
}

export function sp303SlotIndex(bank: Sp303Bank, pad: number): number {
  return (bank === 'C' ? 0 : 1) * SP303_PADS_PER_BANK + (pad - 1);
}

export async function scanSp303Card(fs: CardFs): Promise<Sp303CardInventory> {
  const warnings: string[] = [];
  const tableBytes = await fs.readFile(SP303_CARD_TABLE);
  const hasTable = !!tableBytes && tableBytes.length >= SP303_SLOT_COUNT * 48;

  if (tableBytes && !hasTable) {
    warnings.push(`SMPINFO0.SP0 is ${tableBytes.length} bytes, expected at least ${SP303_SLOT_COUNT * 48}.`);
  }
  if (!hasTable) {
    warnings.push('No valid SMPINFO0.SP0 on the card — it cannot be indexed by an SP-303.');
  }

  const parsed = hasTable ? parseSmpInfo(tableBytes!).slots : [];
  const files = await fs.listDir('').catch(() => [] as CardDirEntry[]);

  const smpBySlot = new Map<number, { L?: CardDirEntry; R?: CardDirEntry }>();
  const others: CardDirEntry[] = [];
  for (const file of files) {
    const decoded = decodeSmpName(file.name);
    if (decoded) {
      const entry = smpBySlot.get(decoded.slot) ?? {};
      entry[decoded.channel] = file;
      smpBySlot.set(decoded.slot, entry);
    } else if (!/^(SMPINFO0|PTNINFO0)\.SP0$/i.test(file.name)) {
      others.push(file);
    }
  }

  const slots: Sp303SlotReport[] = [];
  for (let slot = 0; slot < SP303_SLOT_COUNT; slot++) {
    const { bank, pad } = sp303SlotToBankPad(slot);
    const record = parsed[slot];
    const occupied = !!record && record.sampleLen > 0;
    const left = smpBySlot.get(slot)?.L ?? null;
    const right = smpBySlot.get(slot)?.R ?? null;
    const expectedBytes = occupied ? record.sampleLen : 0;

    let status: Sp303SlotStatus = 'empty';
    if (occupied) {
      if (!left) status = hasTable ? 'missing-file' : 'no-table';
      else if (left.size < expectedBytes) status = 'short-file';
      else status = 'ok';
    }

    slots.push({
      slot,
      bank,
      pad,
      status,
      params: {
        volume: record?.volume ?? 127,
        gate: record?.gate ?? false,
        loop: record?.loop ?? false,
        reverse: record?.reverse ?? false,
      },
      stereo: record?.stereo ?? false,
      sampleLen: expectedBytes,
      expectedBytes,
      leftFile: slotFilename(slot, 'L'),
      rightFile: slotFilename(slot, 'R'),
      leftBytes: left?.size ?? null,
      rightBytes: right?.size ?? null,
    });
  }

  const orphans: Sp303Orphan[] = [];
  for (const [slot, pair] of smpBySlot) {
    const indexed = !!parsed[slot] && parsed[slot].sampleLen > 0;
    if (indexed) continue;
    for (const file of [pair.L, pair.R]) {
      if (file) orphans.push({ file: file.name, slot: slot < SP303_SLOT_COUNT ? slot : null, bytes: file.size });
    }
  }
  orphans.sort((a, b) => a.file.localeCompare(b.file));

  const usedSlots = slots.filter((s) => s.status !== 'empty').length;
  const indexedBytes = slots.reduce((n, s) => n + (s.status === 'empty' ? 0 : s.leftBytes ?? 0), 0);
  const orphanBytes = orphans.reduce((n, o) => n + o.bytes, 0);
  const totalSmpBytes = [...smpBySlot.values()].reduce(
    (n, p) => n + (p.L?.size ?? 0) + (p.R?.size ?? 0),
    0
  );

  const missing = slots.filter((s) => s.status === 'missing-file').length;
  if (missing > 0) warnings.push(`${missing} indexed pad(s) have no audio file on the card.`);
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
    emptySlots: SP303_SLOT_COUNT - usedSlots,
    indexedBytes,
    orphanBytes,
    totalSmpBytes,
    othersCount: others.length,
    warnings,
  };
}
