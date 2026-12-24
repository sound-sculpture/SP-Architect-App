/**
 * SP-404 SX / A card scanner — read-only.
 *
 * Unlike the OG, 555 and 303, this machine has no slot indirection: one WAV file
 * per pad, named by its bank letter and pad number (`A0000001.WAV`), and an
 * index describing each pad (`PAD_INFO.BIN`, 120 × 32 bytes). A WAV with no
 * matching record is dead weight the machine ignores.
 *
 * Pure and hardware-free: the caller supplies a small filesystem reader.
 */

import { SXA_PADS_PER_BANK } from './sxProject';
export { SXA_PADS_PER_BANK };
import type { SxPadParams } from '../types/sp404';
import { parseSxaPadInfo } from './importService';
import type { SxPadSpec } from './sxProject';

export const SXA_CARD_ROOT = 'ROLAND/SP-404SX/SMPL';
export const SXA_CARD_TABLE = `${SXA_CARD_ROOT}/PAD_INFO.BIN`;
export const SXA_BANKS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
export type SxaBank = (typeof SXA_BANKS)[number];
export const SXA_SLOT_COUNT = 120;

export interface CardDirEntry {
  name: string;
  size: number;
}

export interface CardFs {
  readFile(path: string): Promise<Uint8Array | null>;
  listDir(path: string): Promise<CardDirEntry[]>;
}

export type SxaSlotStatus = 'empty' | 'ok' | 'missing-file' | 'short-file';

export interface SxaSlotReport {
  slot: number;
  bank: SxaBank;
  pad: number;
  status: SxaSlotStatus;
  params: SxPadParams;
  stereo: boolean;
  expectedBytes: number;
  file: string;
  fileBytes: number | null;
}

export interface SxaOrphan {
  file: string;
  slot: number | null;
  bytes: number;
}

export interface SxaCardInventory {
  hasTable: boolean;
  tableBytes: number;
  slots: SxaSlotReport[];
  orphans: SxaOrphan[];
  otherFiles: CardDirEntry[];
  usedSlots: number;
  emptySlots: number;
  indexedBytes: number;
  orphanBytes: number;
  totalSmpBytes: number;
  othersCount: number;
  warnings: string[];
}

const WAV_PATTERN = /^([A-J])(\d{7})\.WAV$/i;

function decodeWavName(name: string): { slot: number } | null {
  const m = WAV_PATTERN.exec(name);
  if (!m) return null;
  const bankIdx = SXA_BANKS.indexOf(m[1].toUpperCase() as SxaBank);
  const padIdx = parseInt(m[2], 10) - 1;
  if (bankIdx < 0 || padIdx < 0 || padIdx >= SXA_PADS_PER_BANK) return null;
  return { slot: bankIdx * SXA_PADS_PER_BANK + padIdx };
}

export function sxaSlotToBankPad(slot: number): { bank: SxaBank; pad: number } {
  return {
    bank: SXA_BANKS[Math.floor(slot / SXA_PADS_PER_BANK)],
    pad: (slot % SXA_PADS_PER_BANK) + 1,
  };
}

export function sxaSlotIndex(bank: SxaBank, pad: number): number {
  return SXA_BANKS.indexOf(bank) * SXA_PADS_PER_BANK + (pad - 1);
}

export async function scanSxaCard(fs: CardFs): Promise<SxaCardInventory> {
  const warnings: string[] = [];
  const tableBytes = await fs.readFile(SXA_CARD_TABLE);
  const hasTable = !!tableBytes && tableBytes.length >= SXA_SLOT_COUNT * 32;

  if (tableBytes && !hasTable) {
    warnings.push(`PAD_INFO.BIN is ${tableBytes.length} bytes, expected ${SXA_SLOT_COUNT * 32}.`);
  }
  if (!hasTable) {
    warnings.push('No valid PAD_INFO.BIN — this is not an SP-404 SX/A card layout.');
  }

  const records = hasTable ? parseSxaPadInfo(tableBytes!) : new Array(120).fill(null);
  const files = await fs.listDir(SXA_CARD_ROOT).catch(() => [] as CardDirEntry[]);

  const bySlot = new Map<number, CardDirEntry>();
  const others: CardDirEntry[] = [];
  for (const file of files) {
    const decoded = decodeWavName(file.name);
    if (decoded) bySlot.set(decoded.slot, file);
    else if (!/^PAD_INFO\.BIN$/i.test(file.name)) others.push(file);
  }

  const slots: SxaSlotReport[] = [];
  for (let slot = 0; slot < SXA_SLOT_COUNT; slot++) {
    const { bank, pad } = sxaSlotToBankPad(slot);
    const rec = records[slot];
    const occupied = !!rec;
    const expectedBytes = rec ? rec.end : 0;
    const file = bySlot.get(slot) ?? null;

    let status: SxaSlotStatus = 'empty';
    if (occupied) {
      if (!file) status = 'missing-file';
      else if (file.size < expectedBytes) status = 'short-file';
      else status = 'ok';
    }

    slots.push({
      slot,
      bank,
      pad,
      status,
      params: {
        volume: rec?.volume ?? 127,
        lofi: rec?.lofi ?? false,
        loop: rec?.loop ?? false,
        gate: rec?.gate ?? false,
        reverse: rec?.reverse ?? false,
        tempoMode: rec?.tempoMode ?? 0,
        tempo: rec?.tempo ?? 120,
      },
      stereo: (rec?.channels ?? 2) === 2,
      expectedBytes,
      file: `${bank}${String(pad).padStart(7, '0')}.WAV`,
      fileBytes: file?.size ?? null,
    });
  }

  const orphans: SxaOrphan[] = [];
  for (const [slot, file] of bySlot) {
    if (records[slot]) continue;
    orphans.push({ file: file.name, slot: slot < SXA_SLOT_COUNT ? slot : null, bytes: file.size });
  }
  orphans.sort((a, b) => a.file.localeCompare(b.file));

  const usedSlots = slots.filter((s) => s.status !== 'empty').length;
  const indexedBytes = slots.reduce((n, s) => n + (s.status === 'empty' ? 0 : s.fileBytes ?? 0), 0);
  const orphanBytes = orphans.reduce((n, o) => n + o.bytes, 0);
  const totalSmpBytes = [...bySlot.values()].reduce((n, f) => n + f.size, 0);

  const missing = slots.filter((s) => s.status === 'missing-file').length;
  if (missing > 0) warnings.push(`${missing} indexed pad(s) have no WAV file on the card.`);
  if (orphans.length > 0) {
    warnings.push(
      `${orphans.length} WAV file(s) sit on the card but are not in the table — the machine cannot see them.`
    );
  }

  return {
    hasTable,
    tableBytes: tableBytes?.length ?? 0,
    slots,
    orphans,
    otherFiles: others.sort((a, b) => a.name.localeCompare(b.name)),
    usedSlots,
    emptySlots: SXA_SLOT_COUNT - usedSlots,
    indexedBytes,
    orphanBytes,
    totalSmpBytes,
    othersCount: others.length,
    warnings,
  };
}

/**
 * Merge base for a card write: every healthy pad is carried over untouched.
 * Pads with a missing or truncated WAV are left out rather than pointing at
 * broken audio.
 */
export function sxaMergeBase(inv: SxaCardInventory): SxPadSpec[] {
  const out: SxPadSpec[] = [];
  for (const slot of inv.slots) {
    if (slot.status !== 'ok') continue;
    out.push({
      bankIdx: SXA_BANKS.indexOf(slot.bank),
      padIdx: slot.pad - 1,
      fileSize: slot.expectedBytes,
      volume: slot.params.volume,
      lofi: slot.params.lofi,
      loop: slot.params.loop,
      gate: slot.params.gate,
      reverse: slot.params.reverse,
      channels: slot.stereo ? 2 : 1,
      tempoMode: slot.params.tempoMode,
      tempo: slot.params.tempo,
    });
  }
  return out;
}

/** Slots a merge would carry over. */
export function sxaMergePreservedCount(inv: SxaCardInventory): number {
  return inv.slots.filter((s) => s.status === 'ok').length;
}
