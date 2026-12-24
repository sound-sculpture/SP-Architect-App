/**
 * Web MIDI bridge for the Roland SP-404MK2 (firmware-native Mode A mapping).
 *
 * Note map source: SP-404MK2 Reference Manual MIDI Implementation Chart
 * (via fxcircus/roland-sp404mkii-controller midi map, MIT) + Compa device
 * profile (MIT): banks A-J = MIDI channels 1-10, pads = notes 36-51 with
 * row-flipped layout. Note 35 = EXT SOURCE. Velocity recognized on Note On;
 * Note Off is NOT recognized (pads play per their own gate/loop setting).
 *
 * Requires Chrome/Edge (Web MIDI) over a secure context (https or localhost)
 * and MIDI Tx/Rx enabled on the MK2 (UTILITY > MIDI).
 */

import { BankId, ALL_BANK_IDS } from '../types/sp404';

export function mk2BankToChannel(bank: BankId): number {
  return ALL_BANK_IDS.indexOf(bank) + 1; // A=1 ... J=10
}

export function mk2ChannelToBank(channel: number): BankId | null {
  if (channel < 1 || channel > 10) return null;
  return ALL_BANK_IDS[channel - 1];
}

/** Pad 1-16 -> MIDI note 36-51 (row-flipped hardware layout). */
export function mk2PadToNote(pad: number): number {
  const p = Math.max(1, Math.min(16, Math.round(pad)));
  return 48 - 4 * Math.floor((p - 1) / 4) + ((p - 1) % 4);
}

/** MIDI note 36-51 -> pad 1-16, or null outside range. */
export function mk2NoteToPad(note: number): number | null {
  if (note < 36 || note > 51) return null;
  const k = note - 36;
  return 13 - 4 * Math.floor(k / 4) + (k % 4);
}

/**
 * SP-555 pad map: 80 notes (35-114) across two adjacent channels, Pad Base Ch
 * and Pad Base Ch+1. The default Pad Base Ch on the machine is 1.
 *
 *   35-50  -> A (base) / F (base+1)
 *   51-66  -> B / G
 *   67-82  -> C / H
 *   83-98  -> D / I
 *   99-114 -> E / J
 */
export function sp555NoteToBankPad(
  note: number,
  channel: number,
  baseChannel = 1
): { bank: BankId; pad: number } | null {
  const offset = note - 35;
  if (offset < 0 || offset >= 80) return null;
  const pair = channel - baseChannel;
  if (pair !== 0 && pair !== 1) return null;
  const range = Math.floor(offset / 16);
  const pad = (offset % 16) + 1;
  // Base channel carries banks A-E, base+1 carries F-J.
  const bankIndex = range + (pair === 1 ? 5 : 0);
  const bank = ALL_BANK_IDS[bankIndex];
  return bank ? { bank, pad } : null;
}

export interface MidiRawEvent {
  t: number;
  hex: string;
  type: number;
  channel: number;
  note: number;
  velocity: number;
  mapped: string | null;
}

export interface MidiDeviceInfo {
  id: string;
  name: string;
}

type NoteHandler = (bank: BankId, pad: number, velocity: number) => void;
type NoteOffHandler = (bank: BankId, pad: number) => void;
export type TransportEvent = 'start' | 'continue' | 'stop';
type TransportHandler = (event: TransportEvent) => void;

class MidiEngine {
  private access: MIDIAccess | null = null;
  private deviceMode: 'mk2' | 'sp555' = 'mk2';
  private input: MIDIInput | null = null;
  private output: MIDIOutput | null = null;
  private noteHandler: NoteHandler | null = null;
  private noteOffHandler: NoteOffHandler | null = null;
  private transportHandler: TransportHandler | null = null;
  private activityHandler: (() => void) | null = null;
  /** Last raw messages, kept only for the read-only diagnostic panel. */
  private rawLog: MidiRawEvent[] = [];

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  async request(): Promise<MIDIAccess> {
    if (!this.isSupported()) {
      throw new Error('Web MIDI not supported — use Chrome or Edge (localhost or HTTPS).');
    }
    if (!this.access) {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    }
    return this.access;
  }

  listInputs(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const out: MidiDeviceInfo[] = [];
    this.access.inputs.forEach((port) => {
      out.push({ id: port.id, name: port.name || `Input ${port.id.slice(0, 6)}` });
    });
    return out;
  }

  listOutputs(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const out: MidiDeviceInfo[] = [];
    this.access.outputs.forEach((port) => {
      out.push({ id: port.id, name: port.name || `Output ${port.id.slice(0, 6)}` });
    });
    return out;
  }

  /** Prefer ports whose name mentions SP-404 / Roland. */
  guessMk2Port(devices: MidiDeviceInfo[]): MidiDeviceInfo | null {
    const scored = devices.map((d) => {
      const n = d.name.toLowerCase();
      let score = 0;
      if (n.includes('sp-404')) score += 3;
      if (n.includes('roland')) score += 2;
      if (n.includes('mk2') || n.includes('mkii')) score += 2;
      return { d, score };
    });
    scored.sort((x, y) => y.score - x.score);
    return scored.length > 0 && scored[0].score > 0 ? scored[0].d : null;
  }

  connect(inputId: string | null, outputId: string | null): void {
    this.disconnect();
    if (!this.access) return;
    if (inputId) {
      const port = this.access.inputs.get(inputId) ?? null;
      if (port) {
        this.input = port;
        port.onmidimessage = (ev: MIDIMessageEvent) => this.handleMessage(ev);
        // A port must be open to deliver messages. Chrome usually opens it
        // implicitly when a handler is assigned, but not always — and then the
        // port is listed while nothing ever reaches the app.
        void port.open().catch(() => { /* reported by the diagnostic */ });
      }
    }
    if (outputId) {
      const port = this.access.outputs.get(outputId) ?? null;
      if (port) {
        this.output = port;
        void port.open().catch(() => { /* reported by the diagnostic */ });
      }
    }
  }

  disconnect(): void {
    if (this.input) {
      this.input.onmidimessage = null;
      this.input = null;
    }
    this.output = null;
  }

  onNote(handler: NoteHandler | null): void {
    this.noteHandler = handler;
  }

  onNoteOff(handler: NoteOffHandler | null): void {
    this.noteOffHandler = handler;
  }

  onTransport(handler: TransportHandler | null): void {
    this.transportHandler = handler;
  }

  onActivity(handler: (() => void) | null): void {
    this.activityHandler = handler;
  }

  setDeviceMode(mode: 'mk2' | 'sp555'): void {
    this.deviceMode = mode;
  }

  get connectedInputName(): string | null {
    return this.input?.name ?? null;
  }

  get connectedInputId(): string | null {
    return this.input?.id ?? null;
  }

  get connectedOutputId(): string | null {
    return this.output?.id ?? null;
  }

  get connectedOutputName(): string | null {
    return this.output?.name ?? null;
  }

  /** Diagnostic snapshot: is a handler attached, and what did the device send? */
  debugState(): {
    accessReady: boolean;
    connectedInput: string | null;
    connectedInputId: string | null;
    connectedOutput: string | null;
    inputState: string | null;
    inputConnection: string | null;
    deviceMode: 'mk2' | 'sp555';
    recent: MidiRawEvent[];
  } {
    return {
      accessReady: !!this.access,
      connectedInput: this.input?.name ?? null,
      connectedInputId: this.input?.id ?? null,
      connectedOutput: this.output?.name ?? null,
      inputState: this.input?.state ?? null,
      inputConnection: this.input?.connection ?? null,
      deviceMode: this.deviceMode,
      recent: this.rawLog.slice(-40),
    };
  }

  private handleMessage(ev: MIDIMessageEvent): void {
    const data = ev.data;
    if (!data || data.length < 1) return;
    // System real-time: Start/Continue/Stop are one byte, so they must be
    // handled before the three-byte note path. The machine is the transport
    // master: its Stop must also stop the app's loops.
    const first = data[0];
    if (first === 0xfa || first === 0xfb || first === 0xfc) {
      this.activityHandler?.();
      this.transportHandler?.(
        first === 0xfa ? 'start' : first === 0xfb ? 'continue' : 'stop'
      );
      return;
    }
    if (first === 0xf8) {
      this.activityHandler?.();
      return;
    }
    if (data.length < 3) return;
    const status = data[0];
    const type = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    this.activityHandler?.();
    const note = data[1];
    const velocity = data[2];
    let bank: BankId | null = null;
    let pad: number | null = null;
    if (this.deviceMode === 'sp555') {
      const mapped = sp555NoteToBankPad(note, channel);
      bank = mapped?.bank ?? null;
      pad = mapped?.pad ?? null;
    } else {
      bank = mk2ChannelToBank(channel);
      pad = mk2NoteToPad(note);
    }

    this.rawLog.push({
      t: Date.now(),
      hex: Array.from(data).map((b) => b.toString(16).padStart(2, '0')).join(' '),
      type,
      channel,
      note,
      velocity,
      mapped: bank !== null && pad !== null ? `${bank}-${pad}` : null,
    });
    if (this.rawLog.length > 120) this.rawLog.splice(0, this.rawLog.length - 120);

    // Note Off, or Note On with velocity 0. GATE pads must stop here; a pad
    // with GATE OFF is allowed to ring out to its natural end.
    if (type === 0x80 || (type === 0x90 && velocity === 0)) {
      if (bank !== null && pad !== null) this.noteOffHandler?.(bank, pad);
      return;
    }
    if (type !== 0x90) return;
    if (bank !== null && pad !== null) {
      this.noteHandler?.(bank, pad, velocity / 127);
    }
  }

  /**
   * Select a pattern on the MK2 with a Program Change. The channel is the
   * bank (A..J -> 1..10) and the program is the slot inside the bank (0..15).
   * The device never reports which pattern plays, so this is the only way to
   * drive it from the app.
   */
  sendProgramChange(bankIndex: number, program: number): boolean {
    if (!this.output) return false;
    const bank = Math.max(0, Math.min(9, Math.round(bankIndex)));
    const slot = Math.max(0, Math.min(15, Math.round(program)));
    try {
      this.output.send([0xc0 | bank, slot]);
      this.activityHandler?.();
      return true;
    } catch {
      return false;
    }
  }

  /** Trigger an MK2 pad: Note On on the bank channel (velocity fixed 100). */
  triggerPad(bank: BankId, pad: number, velocity = 100): boolean {
    if (!this.output) return false;
    try {
      const channel = mk2BankToChannel(bank) - 1; // 0-based for status byte
      const note = mk2PadToNote(pad);
      this.output.send([0x90 | channel, note, Math.max(1, Math.min(127, velocity))]);
      this.activityHandler?.();
      return true;
    } catch {
      return false;
    }
  }
}

export const midiEngine = new MidiEngine();
