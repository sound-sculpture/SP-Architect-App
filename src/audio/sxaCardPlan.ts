/**
 * SP-404 SX/A — conflict planning before a card write.
 *
 * Pure functions over the project banks and the card inventory. Nothing here
 * touches the filesystem or the writers: the result is simply a different
 * `banks` object that the existing export path already knows how to handle.
 *
 * Three outcomes per conflicting bank:
 *   replace — the project pad wins the slot (default, today's behaviour)
 *   keep    — the project pads of that bank are not exported; the card keeps
 *             its own pads untouched
 *   move    — the project pads are relocated to free slots, so both sides
 *             survive
 *
 * Pads in banks A/B are not card-addressable; they are always relocated, and
 * the relocation now avoids slots the card already occupies.
 */

import { ALL_BANK_IDS, BankId, ProjectBanks } from '../types/sp404';
import {
  SXA_BANKS,
  SXA_PADS_PER_BANK,
  SXA_SLOT_COUNT,
  sxaSlotIndex,
  sxaSlotToBankPad,
} from './sxaCardScan';
import type { SxaBank } from './sxaCardScan';
import type { SxaCardInventory } from './sxaCardScan';

export type BankConflictAction = 'replace' | 'keep' | 'move';

export interface SxaConflictPlan {
  banks: ProjectBanks;
  moves: { from: string; to: string }[];
  kept: { bank: SxaBank; count: number }[];
  dropped: string[];
}

/** Slots already used by the card, as a lookup set. */
export function cardOccupiedSlots(inventory: SxaCardInventory): Set<number> {
  const used = new Set<number>();
  for (const slot of inventory.slots) {
    if (slot.status !== 'empty') used.add(slot.slot);
  }
  return used;
}

/**
 * Conflicts per bank: how many project pads would overwrite a card pad.
 * Banks without any collision are omitted.
 */
export function sxaConflictsByBank(
  banks: ProjectBanks,
  inventory: SxaCardInventory
): { bank: SxaBank; appPads: number; conflicts: number }[] {
  const occupied = cardOccupiedSlots(inventory);
  const out: { bank: SxaBank; appPads: number; conflicts: number }[] = [];
  for (const bank of SXA_BANKS) {
    const pads = banks[bank];
    if (!pads) continue;
    let appPads = 0;
    let conflicts = 0;
    for (let pad = 1; pad <= SXA_PADS_PER_BANK; pad++) {
      if (!pads[pad]) continue;
      appPads += 1;
      if (occupied.has(sxaSlotIndex(bank, pad))) conflicts += 1;
    }
    if (conflicts > 0) out.push({ bank, appPads, conflicts });
  }
  return out;
}

function cloneBanks(banks: ProjectBanks): ProjectBanks {
  const next = {} as ProjectBanks;
  for (const bank of ALL_BANK_IDS) {
    next[bank] = { ...(banks[bank] || {}) } as ProjectBanks[BankId];
  }
  return next;
}

export function planSxaCardWrite(
  banks: ProjectBanks,
  inventory: SxaCardInventory,
  actions: Partial<Record<SxaBank, BankConflictAction>>
): SxaConflictPlan {
  const next = cloneBanks(banks);
  const used = cardOccupiedSlots(inventory);
  const moves: { from: string; to: string }[] = [];
  const kept: { bank: SxaBank; count: number }[] = [];
  const dropped: string[] = [];

  const freeSlot = (): number => {
    for (let slot = 0; slot < SXA_SLOT_COUNT; slot++) {
      if (!used.has(slot)) return slot;
    }
    return -1;
  };

  // Snapshot the pads that will move *before* anything is placed: a pad
  // relocated into a "move" bank must not be picked up again by the next pass.
  // On the SX/A every bank is card-addressable, so there is no forced A/B
  // relocation here. Keeping it (as the OG and SP-555 need) made a pad chosen
  // as "Move" on bank A or B get relocated twice, writing it to two slots.
  const abToMove: { bank: BankId; pad: number; sample: unknown }[] = [];
  const bankToMove: { bank: SxaBank; pad: number; sample: unknown }[] = [];
  for (const bank of SXA_BANKS) {
    if (actions[bank] !== 'move') continue;
    const pads = next[bank];
    if (!pads) continue;
    for (let pad = 1; pad <= SXA_PADS_PER_BANK; pad++) {
      if (pads[pad]) bankToMove.push({ bank, pad, sample: pads[pad] });
    }
  }

  // 1. Banks that keep the card: their pads leave the export entirely.
  for (const bank of SXA_BANKS) {
    if (actions[bank] !== 'keep') continue;
    const pads = next[bank] || {};
    let count = 0;
    for (let pad = 1; pad <= SXA_PADS_PER_BANK; pad++) {
      if (!pads[pad]) continue;
      delete pads[pad];
      count += 1;
    }
    if (count > 0) kept.push({ bank, count });
  }

  // 2. Reserve every project pad that stays on its own slot.
  for (const bank of SXA_BANKS) {
    if (actions[bank] === 'keep' || actions[bank] === 'move') continue;
    const pads = next[bank];
    if (!pads) continue;
    for (let pad = 1; pad <= SXA_PADS_PER_BANK; pad++) {
      if (pads[pad]) used.add(sxaSlotIndex(bank, pad));
    }
  }

  const relocate = (list: { bank: BankId; pad: number; sample: unknown }[]) => {
    for (const item of list) {
      const slot = freeSlot();
      if (slot < 0) {
        dropped.push(`${item.bank}${item.pad}`);
      } else {
        used.add(slot);
        const to = sxaSlotToBankPad(slot);
        next[to.bank] = { ...next[to.bank], [to.pad]: item.sample } as ProjectBanks[BankId];
        moves.push({ from: `${item.bank}${item.pad}`, to: `${to.bank}${to.pad}` });
      }
      const pads = next[item.bank] as Record<number, unknown>;
      if (pads && pads[item.pad] === item.sample) delete pads[item.pad];
    }
  };

  // 3. Banks A/B cannot live on an OG card: relocate them, avoiding the card's
  //    own pads as well as the project pads already placed.
  relocate(abToMove);
  // 4. Then the pads of the banks the user asked to move.
  relocate(bankToMove);

  return { banks: next, moves, kept, dropped };
}
