/**
 * Minimal Standard MIDI File reader, used by the MK2 pattern import.
 *
 * Only what a pattern needs is kept: notes (with their duration), the first
 * tempo, the first time signature and the file's tick resolution. Controllers,
 * pitch bend, sysex and the remaining meta events are counted and ignored.
 *
 * Supports format 0 and 1 (all tracks are merged into one timeline), running
 * status, and note on/off pairing. SMPTE timecode files are refused: a pattern
 * is musical time, not frames.
 */

export interface MidiFileNote {
  /** 0-based MIDI channel. */
  channel: number;
  /** MIDI note number 0..127. */
  note: number;
  /** Note-on velocity 1..127. */
  velocity: number;
  /** Absolute tick from the start of the file. */
  startTick: number;
  /** Absolute tick of the note off (at least startTick + 1). */
  endTick: number;
}

export interface ParsedMidiFile {
  format: number;
  trackCount: number;
  /** Ticks per quarter note. */
  division: number;
  notes: MidiFileNote[];
  /** First Set Tempo, in BPM, or null when the file has none. */
  tempoBpm: number | null;
  /** First time signature, numerator over denominator. */
  numerator: number;
  denominator: number;
  /** Last tick reached by any track. */
  endTick: number;
  /** Events we read but do not use (CC, pitch bend, sysex, other meta). */
  ignoredEvents: number;
}

const MAX_NOTES = 20000;

class Reader {
  constructor(
    private readonly data: Uint8Array,
    private pos = 0,
    private readonly end = data.length
  ) {}

  get offset(): number {
    return this.pos;
  }

  get remaining(): number {
    return this.end - this.pos;
  }

  u8(): number {
    if (this.pos >= this.end) throw new Error('MIDI file ends unexpectedly.');
    return this.data[this.pos++];
  }

  peek(): number {
    if (this.pos >= this.end) throw new Error('MIDI file ends unexpectedly.');
    return this.data[this.pos];
  }

  u16(): number {
    return (this.u8() << 8) | this.u8();
  }

  u32(): number {
    return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0;
  }

  ascii(length: number): string {
    let out = '';
    for (let i = 0; i < length; i++) out += String.fromCharCode(this.u8());
    return out;
  }

  skip(length: number): void {
    this.pos = Math.min(this.end, this.pos + Math.max(0, length));
  }

  /** Variable-length quantity (up to 4 bytes, as in the SMF spec). */
  varInt(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.u8();
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    return value;
  }
}

interface OpenNote {
  tick: number;
  velocity: number;
}

export function parseMidiFile(data: Uint8Array): ParsedMidiFile {
  const reader = new Reader(data);
  if (reader.remaining < 14) throw new Error('Not a MIDI file (too short).');
  if (reader.ascii(4) !== 'MThd') throw new Error('Not a MIDI file (missing MThd).');
  const headerLength = reader.u32();
  if (headerLength < 6) throw new Error('Invalid MIDI header.');
  const format = reader.u16();
  const trackCount = reader.u16();
  const division = reader.u16();
  if (division & 0x8000) {
    throw new Error('SMPTE timecode MIDI files are not supported.');
  }
  if (division === 0) throw new Error('Invalid MIDI resolution.');
  reader.skip(headerLength - 6);

  const notes: MidiFileNote[] = [];
  let tempoBpm: number | null = null;
  let numerator = 4;
  let denominator = 4;
  let endTick = 0;
  let ignoredEvents = 0;

  for (let track = 0; track < trackCount && reader.remaining >= 8; track++) {
    if (reader.ascii(4) !== 'MTrk') {
      // Unknown chunk: skip it rather than refusing the whole file.
      const length = reader.u32();
      reader.skip(length);
      continue;
    }
    const trackLength = reader.u32();
    const trackEnd = Math.min(data.length, reader.offset + trackLength);
    const trackReader = new Reader(data, reader.offset, trackEnd);
    let tick = 0;
    let runningStatus = 0;
    const open = new Map<number, OpenNote[]>();

    const closeNote = (key: number, channel: number, note: number, at: number) => {
      const stack = open.get(key);
      const started = stack?.pop();
      if (!started) return;
      notes.push({
        channel,
        note,
        velocity: started.velocity,
        startTick: started.tick,
        endTick: Math.max(started.tick + 1, at),
      });
      if (notes.length > MAX_NOTES) throw new Error('Too many notes in this MIDI file.');
    };

    while (trackReader.remaining > 0) {
      const delta = trackReader.varInt();
      tick += delta;
      if (tick > endTick) endTick = tick;

      let status = trackReader.peek();
      if (status < 0x80) {
        if (!runningStatus) throw new Error('Invalid MIDI event (no running status).');
        status = runningStatus;
      } else {
        trackReader.u8();
        if (status < 0xf0) runningStatus = status;
        else runningStatus = 0;
      }

      const type = status & 0xf0;
      const channel = status & 0x0f;

      if (status === 0xff) {
        const metaType = trackReader.u8();
        const length = trackReader.varInt();
        if (metaType === 0x51 && length >= 3) {
          const micros =
            (trackReader.u8() << 16) | (trackReader.u8() << 8) | trackReader.u8();
          trackReader.skip(length - 3);
          if (tempoBpm === null && micros > 0) tempoBpm = 60_000_000 / micros;
        } else if (metaType === 0x58 && length >= 2) {
          const num = trackReader.u8();
          const denPow = trackReader.u8();
          trackReader.skip(length - 2);
          if (num >= 1 && num <= 32) numerator = num;
          if (denPow <= 6) denominator = 2 ** denPow;
        } else if (metaType === 0x2f) {
          // End of track.
          trackReader.skip(length);
          break;
        } else {
          trackReader.skip(length);
          ignoredEvents += 1;
        }
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const length = trackReader.varInt();
        trackReader.skip(length);
        ignoredEvents += 1;
        continue;
      }

      if (type === 0x90 || type === 0x80) {
        const note = trackReader.u8();
        const velocity = trackReader.u8();
        const key = (channel << 8) | note;
        if (type === 0x90 && velocity > 0) {
          const stack = open.get(key) ?? [];
          stack.push({ tick, velocity });
          open.set(key, stack);
        } else {
          closeNote(key, channel, note, tick);
        }
        continue;
      }

      if (type === 0xc0 || type === 0xd0) {
        trackReader.u8();
        ignoredEvents += 1;
        continue;
      }

      // 0xA0 aftertouch, 0xE0 pitch bend, 0xB0 controller: two data bytes.
      trackReader.u8();
      trackReader.u8();
      ignoredEvents += 1;
    }

    // A note left on at the end of a track stops at that track's last tick.
    for (const [key, stack] of open) {
      const channel = (key >> 8) & 0x0f;
      const note = key & 0xff;
      while (stack.length > 0) closeNote(key, channel, note, Math.max(tick, 1));
    }

    reader.skip(trackEnd - reader.offset);
  }

  if (notes.length === 0) {
    throw new Error('This MIDI file has no notes.');
  }
  notes.sort((a, b) => a.startTick - b.startTick || a.note - b.note);

  return {
    format,
    trackCount,
    division,
    notes,
    tempoBpm,
    numerator,
    denominator,
    endTick,
    ignoredEvents,
  };
}
