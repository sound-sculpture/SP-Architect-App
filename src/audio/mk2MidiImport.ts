/**
 * MIDI file → SP-404 MK2 pattern (`PTN/PTNnnnnn.BIN`).
 *
 * Scope of this first version: **plain notes only**. A MIDI note is mapped to a
 * pad of the pattern's bank; velocity, timing and duration are kept. Pitched
 * (chromatic) notes are not produced yet: their record byte is not fully
 * understood, and a wrong value would make the pad play the wrong pitch.
 *
 * The file layout comes from the observation notes in SparkyMK2
 * (`docs/re/04-patterns.md`, GPL-3.0-or-later, see NOTICE) and from the real
 * pattern files of a project backup (8-byte records, end record `00 8C …`,
 * 8-byte trailer).
 */

import {
  MK2_PATTERN_TICKS_PER_QUARTER,
  Mk2PatternNote,
  patternNumerator,
  patternSignatureCode,
} from './mk2Patterns';
import { MidiFileNote, ParsedMidiFile } from './midiFile';

/** Note number → pad for the MK2's own MIDI layout (pad 13 = note 36). */
const NOTE_TO_PAD = new Map<number, number>([
  [36, 13], [37, 14], [38, 15], [39, 16],
  [40, 9], [41, 10], [42, 11], [43, 12],
  [44, 5], [45, 6], [46, 7], [47, 8],
  [48, 1], [49, 2], [50, 3], [51, 4],
]);

export type MidiPadMapping = 'mk2' | 'ascending';

export interface Mk2MidiImportOptions {
  /** Bank index 0..9 (A..J) of the target pattern. */
  bank: number;
  mapping: MidiPadMapping;
}

export interface Mk2MidiImportPlan {
  notes: Mk2PatternNote[];
  /** Number of notes that could not be mapped to a pad. */
  ignoredNotes: number;
  /** Distinct MIDI notes found in the file (helps spot a melody). */
  distinctNotes: number;
  bars: number;
  /** 0 = 4/4, 1 = 1/4 … 6 = 7/4. */
  timeSignature: number;
  /** True when the file's signature had to fall back to 4/4. */
  signatureAdjusted: boolean;
  ticksPerBar: number;
  totalTicks: number;
  tempoBpm: number | null;
}

const MAX_BARS = 64;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Turn parsed MIDI notes into MK2 pattern notes, in the target bank.
 * Returns null when nothing can be mapped (better no file than a silent one).
 */
export function planMk2MidiImport(
  parsed: ParsedMidiFile,
  options: Mk2MidiImportOptions
): Mk2MidiImportPlan | null {
  const scale = MK2_PATTERN_TICKS_PER_QUARTER / parsed.division;
  const bank = clamp(options.bank, 0, 9);

  const ascending = [...new Set(parsed.notes.map((note) => note.note))].sort(
    (a, b) => a - b
  );
  const ascendingPad = new Map<number, number>();
  for (let i = 0; i < ascending.length && i < 16; i++) {
    ascendingPad.set(ascending[i], i + 1);
  }

  const notes: Mk2PatternNote[] = [];
  let ignoredNotes = 0;
  let lastTick = 0;

  for (const source of parsed.notes) {
    const pad =
      options.mapping === 'mk2'
        ? NOTE_TO_PAD.get(source.note) ?? null
        : ascendingPad.get(source.note) ?? null;
    if (!pad) {
      ignoredNotes += 1;
      continue;
    }
    const tick = Math.max(0, Math.round(source.startTick * scale));
    const end = Math.max(tick + 1, Math.round(source.endTick * scale));
    notes.push({
      bank,
      pad,
      tick,
      gate: Math.min(0xffff, end - tick),
      velocity: clamp(source.velocity || 100, 1, 127),
      offVelocity: 64,
      pitch: 0,
      pitchFlag: false,
    });
    lastTick = Math.max(lastTick, end);
  }

  if (notes.length === 0) return null;

  const signatureCode =
    parsed.denominator === 4 ? patternSignatureCode(parsed.numerator) : null;
  const validSignature = signatureCode !== null;
  const numerator = validSignature ? parsed.numerator : 4;
  const timeSignature = validSignature ? signatureCode! : 0;
  const ticksPerBar = MK2_PATTERN_TICKS_PER_QUARTER * numerator;
  // Keep the trailing rests the MIDI file carries (its end-of-track tick), so a
  // 4-bar loop with notes in bar 1 does not come back as a 1-bar pattern.
  const fileEnd = Math.max(lastTick, Math.round(parsed.endTick * scale));
  const bars = Math.min(MAX_BARS, Math.max(1, Math.ceil(fileEnd / ticksPerBar)));
  const totalTicks = bars * ticksPerBar;

  // Keep every note inside the pattern: a note longer than the last bar is cut.
  for (const note of notes) {
    if (note.tick >= totalTicks) note.tick = totalTicks - 1;
    note.gate = Math.max(1, Math.min(note.gate, totalTicks - note.tick));
  }
  notes.sort((a, b) => a.tick - b.tick || a.pad - b.pad);

  return {
    notes,
    ignoredNotes,
    distinctNotes: ascending.length,
    bars,
    timeSignature,
    signatureAdjusted: !validSignature,
    ticksPerBar,
    totalTicks,
    tempoBpm: parsed.tempoBpm,
  };
}

/**
 * Encode the plan as the native pattern file.
 *
 * Record: `delta, type, group, byte3, velocity, offVelocity, gate:u16 LE`.
 * `type` = 0x2F + bank-within-group × 16 + pad − 1, and `group` = 0 for banks
 * A–E, 1 for banks F–J. Gaps longer than 255 ticks use the `FF 80 …` filler.
 */
export interface Mk2PatternFileSource {
  notes: Mk2PatternNote[];
  bars: number;
  timeSignature: number;
}

export function buildMk2PatternFile(plan: Mk2PatternFileSource): Uint8Array {
  const out: number[] = [];
  const notes = [...plan.notes]
    .map((note) => ({ ...note, tick: Math.max(0, Math.round(note.tick)) }))
    .sort((a, b) => a.tick - b.tick || a.bank - b.bank || a.pad - b.pad);
  const endTick = Math.max(
    1,
    notes.reduce((max, note) => Math.max(max, note.tick), 0),
    plan.bars * MK2_PATTERN_TICKS_PER_QUARTER * patternNumerator(plan.timeSignature)
  );

  // SparkyMK2: byte 0 is the time from THIS record to the NEXT one. Build the
  // record list first, then write each record followed by the gap to the next
  // record (or to the end of the pattern). Writing the gap before the note,
  // as the old encoder did, shifted every note late by its own gap.
  const records: { tick: number; bytes?: number[] }[] = [];
  if (notes.length > 0 && notes[0].tick > 0) {
    // A leading rest needs a no-op record at tick 0; the first note's own
    // delta is the gap that follows it.
    records.push({ tick: 0 });
  }
  for (const note of notes) {
    const group = note.bank >= 5 ? 1 : 0;
    const padInGroup = (note.bank % 5) * 16 + (note.pad - 1);
    const type = 0x2f + padInGroup;
    records.push({
      tick: Math.min(note.tick, endTick - 1),
      bytes: [
        type & 0xff,
        group,
        0x00,
        note.velocity & 0x7f,
        note.offVelocity & 0x7f,
        note.gate & 0xff,
        (note.gate >> 8) & 0xff,
      ],
    });
  }

  const writeRecord = (delta: number, bytes?: number[]) => {
    if (bytes) {
      out.push(delta, ...bytes);
    } else {
      // Time filler: no event, only advances the clock.
      out.push(delta, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00);
    }
  };

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const nextTick = i + 1 < records.length ? records[i + 1].tick : endTick;
    let remaining = Math.max(0, nextTick - record.tick);
    const first = Math.min(255, remaining);
    writeRecord(first, record.bytes);
    remaining -= first;
    while (remaining > 0) {
      const step = Math.min(255, remaining);
      writeRecord(step);
      remaining -= step;
    }
  }

  // End record, then the trailer: bars, 0, 0, 0, signature, 0, 1, 1 — the
  // shape found in every real pattern file of the reference project.
  out.push(0x00, 0x8c, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00);
  out.push(
    plan.bars & 0xff,
    0x00,
    0x00,
    0x00,
    plan.timeSignature & 0xff,
    0x00,
    0x01,
    0x01
  );

  return new Uint8Array(out);
}

/** Notes of a parsed MIDI file, for the modal's summary. */
export function midiNoteRange(notes: MidiFileNote[]): { low: number; high: number } {
  let low = 127;
  let high = 0;
  for (const note of notes) {
    if (note.note < low) low = note.note;
    if (note.note > high) high = note.note;
  }
  return { low: low === 127 ? 0 : low, high };
}
