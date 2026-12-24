import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidMk2Target, mk2SlotStatus, resolveMk2PickerSelection } from '../src/audio/mk2Selection.ts';
import type { Mk2Project } from '../src/audio/mk2Storage.ts';

const row = (index: number, extra: Partial<Mk2Project> = {}): Mk2Project => ({
  index, occupied: true, name: `PROJECT_${String(index).padStart(2, '0')}`, samples: 1, bytes: 4096, ...extra,
});
const all = Array.from({ length: 16 }, (_, i) => row(i + 1));

test('P0.1: empty list with current=0 has no selection (never clamps to slot 1)', () => {
  assert.equal(resolveMk2PickerSelection([], 0, null), null);
  assert.equal(resolveMk2PickerSelection([], 0, 0), null);
  assert.equal(resolveMk2PickerSelection([], 0, 1), null);
  assert.equal(isValidMk2Target([], 1), false);
});

test('P0.1: missing or stale current row is not selected', () => {
  const partial = [row(2), row(3)];
  assert.equal(resolveMk2PickerSelection(partial, 0, null), null);
  assert.equal(resolveMk2PickerSelection(partial, 99, null), null);
  assert.equal(resolveMk2PickerSelection(partial, 1, null), null);
  assert.equal(resolveMk2PickerSelection(partial, 0, 1), null);
  assert.equal(resolveMk2PickerSelection(partial, 2, 3), 3);
  assert.equal(resolveMk2PickerSelection(partial, 2, 99), 2);
  assert.equal(resolveMk2PickerSelection(partial, 1, 99), null);
});

test('P0.1: zero samples, empty, unreadable, unchecked and suspect rows are rejected', () => {
  const blocked: Mk2Project[] = [
    row(1, { samples: 0 }),
    row(2, { occupied: false }),
    row(3, { unreadable: true }),
    row(4, { unchecked: true }),
    row(5, { suspect: true }),
  ];
  for (const r of blocked) {
    assert.equal(isValidMk2Target(blocked, r.index), false, `slot ${r.index}`);
    assert.equal(resolveMk2PickerSelection(blocked, r.index, r.index), null, `slot ${r.index}`);
  }
});

test('P0.1: complete readable row selects; 1..16 boundaries enforced without wire -1 leaks', () => {
  assert.equal(resolveMk2PickerSelection(all, 0, null), null);
  assert.equal(resolveMk2PickerSelection(all, 1, null), 1);
  assert.equal(resolveMk2PickerSelection(all, 16, null), 16);
  assert.equal(isValidMk2Target(all, 1), true);
  assert.equal(isValidMk2Target(all, 16), true);
  assert.equal(isValidMk2Target(all, 0), false);
  assert.equal(isValidMk2Target(all, 17), false);
  assert.equal(isValidMk2Target(all, 1.5), false);
  assert.equal(isValidMk2Target(all, NaN), false);
  assert.equal(resolveMk2PickerSelection(all, 7, 0), 7);
  assert.equal(resolveMk2PickerSelection(all, 7, -1), 7);
  assert.equal(resolveMk2PickerSelection(all, 7, 17), 7);
});

test('P1: unreadable/unchecked/suspect status wins over occupied/empty in all views', () => {
  assert.equal(mk2SlotStatus(undefined), 'empty');
  assert.equal(mk2SlotStatus(row(1, { occupied: false })), 'empty');
  assert.equal(mk2SlotStatus(row(1, { occupied: false, unreadable: true })), 'unreadable');
  assert.equal(mk2SlotStatus(row(1, { occupied: false, unchecked: true })), 'unchecked');
  assert.equal(mk2SlotStatus(row(1, { occupied: false, suspect: true })), 'suspect');
  // Even if a future producer leaves occupied=true on a flagged row, the flag wins.
  assert.equal(mk2SlotStatus(row(1, { occupied: true, unreadable: true })), 'unreadable');
  assert.equal(mk2SlotStatus(row(1, { occupied: true, suspect: true })), 'suspect');
  assert.equal(mk2SlotStatus(row(1)), 'occupied');
});
