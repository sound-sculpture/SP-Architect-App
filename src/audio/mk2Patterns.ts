/**
 * SP-404 MK2 patterns: read `PTN/PTNnnnnn.BIN` and write a Standard MIDI File.
 *
 * The layout comes from the protocol notes of the SparkyMK2 project
 * (`docs/re/04-patterns.md`, GPL-3.0-or-later, see NOTICE) and was checked
 * against the 144 pattern files of a real project backup: every file totals
 * 7680 ticks (4 bars of 4/4), as documented.
 *
 * Read-only: nothing here writes to the machine, the card or the project.
 */

export const MK2_PATTERN_TICKS_PER_QUARTER = 480;

/**
 * Trailer time-signature code → numerator. The codes are an enumeration, not
 * numerator − 1: 0 = 4/4, 1 = 1/4, 2 = 2/4, 3 = 3/4, 4 = 5/4, 5 = 6/4, 6 = 7/4.
 */
const SIGNATURE_NUMERATORS = [4, 1, 2, 3, 5, 6, 7];

export function patternNumerator(timeSignature: number): number {
  const code = Math.max(0, Math.min(6, Math.round(timeSignature || 0)));
  return SIGNATURE_NUMERATORS[code] ?? 4;
}

/** Numerator → trailer code, or null when the signature has no code. */
export function patternSignatureCode(numerator: number): number | null {
  const index = SIGNATURE_NUMERATORS.indexOf(Math.round(numerator));
  return index >= 0 ? index : null;
}

/** Pad → semitone offset used by the official app for the MIDI export. */
const PAD_TO_SEMITONE = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];

const RECORD_SIZE = 8;
const TYPE_END = 0x8c;
const TYPE_CC = 0x8e;
const TYPE_NOTE_MIN = 0x2f;
const TYPE_NOTE_MAX = 0x7f;

export interface Mk2PatternNote {
  /** 0 = bank A … 9 = bank J. */
  bank: number;
  /** 1..16. */
  pad: number;
  /** Absolute tick from the start of the pattern. */
  tick: number;
  /** Gate length in ticks. */
  gate: number;
  velocity: number;
  offVelocity: number;
  /** Byte 3 of the record: 0 for a plain note, else the pitched value. */
  pitch: number;
  /** True when bit 7 of the pitch byte is set (aftertouch base 64). */
  pitchFlag: boolean;
}

export interface Mk2PatternControl {
  channel: number;
  tick: number;
  controller: number;
  value: number;
}

export interface Mk2Pattern {
  /** 1..160, from the file name. */
  slot: number;
  name: string;
  /** Bank letter + pad, e.g. "A-01". */
  label: string;
  notes: Mk2PatternNote[];
  controls: Mk2PatternControl[];
  /** Last tick reached while walking the records. */
  ticks: number;
  /** Bars from the trailer (4 in each observed file). */
  bars: number;
  /** 0 = 4/4, 1 = 1/4 … 6 = 7/4, ≥ 7 treated as 4/4. */
  timeSignature: number;
  /** Original file bytes, kept so a slot can be moved/swapped without re-encoding. */
  raw?: Uint8Array;
}

const BANK_LETTERS = 'ABCDEFGHIJ';

/** `PTN00042.BIN` → 42, or null. */
export function patternSlotFromName(name: string): number | null {
  const match = /^PTN(\d{5})\.BIN$/i.exec(name);
  if (!match) return null;
  const slot = Number(match[1]);
  return slot >= 1 && slot <= 160 ? slot : null;
}

export function patternLabel(slot: number): string {
  const index = Math.max(0, slot - 1);
  return `${BANK_LETTERS[Math.floor(index / 16)]}-${String((index % 16) + 1).padStart(2, '0')}`;
}

/**
 * Parse one pattern file. Returns null when the file is too short or does not
 * end with the documented end record: better no pattern than a wrong one.
 */
export function parseMk2Pattern(data: Uint8Array, slot: number): Mk2Pattern | null {
  if (!data || data.length < RECORD_SIZE * 3) return null;
  const notes: Mk2PatternNote[] = [];
  const controls: Mk2PatternControl[] = [];
  let tick = 0;
  let offset = 0;
  let endOffset = -1;

  while (offset + RECORD_SIZE <= data.length) {
    const delta = data[offset];
    const type = data[offset + 1];

    // Byte 0 is the time from THIS record to the NEXT one (SparkyMK2,
    // docs/re/04-patterns.md and crates/sp404-formats/src/pattern.rs). The
    // event therefore belongs to the tick reached by the previous records;
    // adding the delta before the event shifts every note late by the gap
    // that follows it.
    if (type === TYPE_END) {
      endOffset = offset;
      break;
    }
    if (type >= TYPE_NOTE_MIN && type <= TYPE_NOTE_MAX) {
      const group = data[offset + 2] & 1;
      const padInGroup = type - TYPE_NOTE_MIN;
      const bank = group * 5 + Math.floor(padInGroup / 16);
      const pad = (padInGroup % 16) + 1;
      if (padInGroup < 80 && bank < 10) {
        notes.push({
          bank,
          pad,
          tick,
          gate: data[offset + 6] | (data[offset + 7] << 8),
          velocity: data[offset + 4],
          offVelocity: data[offset + 5],
          pitch: data[offset + 3],
          pitchFlag: (data[offset + 3] & 0x80) !== 0,
        });
      }
    } else if (type === TYPE_CC) {
      controls.push({
        channel: data[offset + 2],
        tick,
        controller: data[offset + 5],
        value: data[offset + 6],
      });
    }
    // Any other value ≥ 0x80 is a time filler or an unexplained no-op record.
    tick += delta;
    offset += RECORD_SIZE;
  }

  if (endOffset < 0) return null;
  const trailer = data.subarray(endOffset + RECORD_SIZE, endOffset + RECORD_SIZE * 2);
  const trailerBars = trailer.length > 0 ? trailer[0] : 0;
  const timeSignature = trailer.length > 4 ? trailer[4] : 0;
  // The machine derives the pattern length from the events, not from the
  // trailer: an imported 3-bar trailer with notes ending at 2 bars is shown
  // and looped as 2 bars on the MK2. Use the same rule so the grid, the
  // editor and the playback agree with the machine.
  const eventBars = Math.max(
    1,
    Math.ceil(tick / (MK2_PATTERN_TICKS_PER_QUARTER * patternNumerator(timeSignature)))
  );
  const bars = tick > 0 ? eventBars : trailerBars > 0 ? trailerBars : 4;

  return {
    slot,
    name: `PTN${String(slot).padStart(5, '0')}.BIN`,
    label: patternLabel(slot),
    notes,
    controls,
    ticks: tick,
    bars,
    timeSignature,
    raw: data.slice(),
  };
}

// --------------------------------------------------------------------------
// Standard MIDI File (format 0, one track)
// --------------------------------------------------------------------------

function vlq(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function meta(type: number, payload: number[]): number[] {
  return [0xff, type, ...vlq(payload.length), ...payload];
}

function u32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

interface TimedEvent {
  tick: number;
  order: number;
  bytes: number[];
}

/**
 * MIDI channel of a bank, as the official app does it: the bank row inside its
 * group plus 5 × group, so A–J become channels 1–10.
 */
export function patternChannelForBank(bank: number): number {
  const group = bank >= 5 ? 1 : 0;
  return (bank % 5) + 5 * group;
}

/** MIDI note number of a pad: 36 + the official per-pad offset. */
export function patternNoteForPad(pad: number): number {
  return 36 + PAD_TO_SEMITONE[Math.min(15, Math.max(0, pad - 1))];
}

/**
 * Build a format-0 MIDI file for one pattern.
 *
 * @param tempoBpm tempo of the pattern's bank, in BPM (e.g. 96.0)
 */
export function buildPatternMidi(pattern: Mk2Pattern, tempoBpm: number): Uint8Array {
  const events: TimedEvent[] = [];
  let order = 0;
  const push = (tick: number, bytes: number[], orderBias = 0) => {
    events.push({ tick: Math.max(0, Math.round(tick)), order: order++ + orderBias, bytes });
  };

  const tempo = Math.max(20, tempoBpm || 120);
  const microseconds = Math.round(60_000_000 / tempo);
  push(0, meta(0x51, [(microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff]), -2);

  const numerator = patternNumerator(pattern.timeSignature);
  // The official app writes the signature at tick 0 after any note starting
  // there, then again at the end of the pattern.
  const timeSig = meta(0x58, [numerator, 2, 1, 0x60]);

  for (const note of pattern.notes) {
    const channel = patternChannelForBank(note.bank);
    const number = patternNoteForPad(note.pad);
    push(note.tick, [0x90 | channel, number, Math.min(127, note.velocity || 127)], 1);
    if (note.pitch !== 0) {
      const value = ((note.pitchFlag ? 64 : 0) + (note.pitch & 0x7f)) & 0x7f;
      push(note.tick, [0xa0 | channel, number, value], 1);
      push(note.tick + note.gate, [0xa0 | channel, number, value], 1);
    }
    push(note.tick + note.gate, [0x80 | channel, number, Math.min(127, note.offVelocity || 64)], 1);
  }

  for (const cc of pattern.controls) {
    const channel = Math.max(0, Math.min(15, cc.channel));
    push(cc.tick, [0xb0 | channel, cc.controller & 0x7f, cc.value & 0x7f], 1);
  }

  const endTick = events.reduce((max, event) => Math.max(max, event.tick), 0);
  push(0, timeSig, 1);
  push(endTick, timeSig, 1);

  events.sort((a, b) => (a.tick === b.tick ? a.order - b.order : a.tick - b.tick));

  const track: number[] = [];
  let previousTick = 0;
  for (const event of events) {
    track.push(...vlq(event.tick - previousTick), ...event.bytes);
    previousTick = event.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);

  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, // MThd
    ...u32(6),
    0x00, 0x00, // format 0
    0x00, 0x01, // one track
    (MK2_PATTERN_TICKS_PER_QUARTER >> 8) & 0xff, MK2_PATTERN_TICKS_PER_QUARTER & 0xff,
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    ...u32(track.length),
    ...track,
  ]);
}

/** `PTN00003.BIN` → `PTN_A-03.mid` (bank and pad, easier to sort on disk). */
export function patternMidiFileName(pattern: Mk2Pattern, projectTag?: string): string {
  const prefix = projectTag ? `${projectTag}_` : '';
  return `${prefix}PTN_${pattern.label.replace('-', '')}.mid`;
}
