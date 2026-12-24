export type BankId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';

export const ALL_BANK_IDS: BankId[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
export const BANK_IDS = ALL_BANK_IDS;

export type DeviceId =
  | 'SP-202'
  | 'SP-303'
  | 'SP-404_OG'
  | 'SP-404_SX_A'
  | 'SP-404_MK2'
  | 'SP-505'
  | 'SP-555';

export interface DeviceProfile {
  id: DeviceId;
  name: string;
  shortLabel: string;
  fullName: string;
  padCount: 8 | 12 | 16;
  gridCols: 4;
  gridRows: 2 | 3 | 4;
  /** SP-555 hardware numbers pad 1 bottom-left; reverse the visual rows. */
  reversePadRows?: boolean;
  banks: BankId[];
  /**
   * Banks the card can actually hold. Banks missing from this list live in the
   * machine's internal memory only (A/B on the SP-303 and SP-404 family), so
   * the UI marks them: writing them to a card is impossible.
   */
  cardBanks?: BankId[];
  sampleRate: number; // 31250, 44100, 48000
  bitDepth: 16;
  mediaType: string;
  maxStorageMB: number; // 4, 64, 128, 1024, 2048, 32768
  maxStorageLabel: string; // '4 MB', '64 MB', '128 MB', '1 GB', '2 GB', '32 GB'
  defaultBank: BankId;
  description: string;
}

export const DEVICE_PROFILES: Record<DeviceId, DeviceProfile> = {
  'SP-202': {
    id: 'SP-202',
    name: 'SP-202',
    shortLabel: 'SP-202',
    fullName: 'Boss SP-202 Dr. Sample',
    padCount: 8,
    gridCols: 4,
    gridRows: 2,
    banks: ['A', 'B', 'C', 'D'],
    sampleRate: 31250,
    bitDepth: 16,
    mediaType: 'SmartMedia 5V (2MB - 4MB)',
    maxStorageMB: 4,
    maxStorageLabel: '4 MB',
    defaultBank: 'A',
    description: '8 pads (2x4). Banks A-D. Resampling: 31.25 kHz Lo-Fi grain. Files at root: A01.wav ... D08.wav.',
  },
  'SP-303': {
    id: 'SP-303',
    name: 'SP-303',
    shortLabel: 'SP-303',
    fullName: 'Boss SP-303 Dr. Sample',
    padCount: 8,
    gridCols: 4,
    gridRows: 2,
    banks: ['A', 'B', 'C', 'D'],
    cardBanks: ['C', 'D'],
    sampleRate: 44100,
    bitDepth: 16,
    mediaType: 'SmartMedia 3.3V (8MB - 64MB)',
    maxStorageMB: 64,
    maxStorageLabel: '64 MB',
    defaultBank: 'A',
    description: '8 pads (2x4). Banks A-D. RDAC STANDARD card export (banks C/D addressable).',
  },
  'SP-404_OG': {
    id: 'SP-404_OG',
    name: 'SP-404 OG',
    shortLabel: 'SP-404 OG',
    fullName: 'Roland SP-404 OG',
    padCount: 12,
    gridCols: 4,
    gridRows: 3,
    banks: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    cardBanks: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    sampleRate: 44100,
    bitDepth: 16,
    mediaType: 'Compact Flash Type I (16MB - 1GB FAT16)',
    maxStorageMB: 1024,
    maxStorageLabel: '1 GB',
    defaultBank: 'C',
    description: '12 pads (3x4). Banks C-J (CF card). Resampling: 44.1 kHz. Files at root: C01.wav ... J12.wav.',
  },
  'SP-404_SX_A': {
    id: 'SP-404_SX_A',
    name: 'SP-404 SX/A',
    shortLabel: 'SP-404 SX/A',
    fullName: 'Roland SP-404SX / SP-404A',
    padCount: 12,
    gridCols: 4,
    gridRows: 3,
    banks: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    sampleRate: 44100,
    bitDepth: 16,
    mediaType: 'SD/SDHC Card (up to 32GB)',
    maxStorageMB: 32768,
    maxStorageLabel: '32 GB',
    defaultBank: 'A',
    description: '12 pads (3x4). Banks A-J. Resampling: 44.1 kHz. Files in ROLAND/SP-404SX/SMPL/A0000001.WAV.',
  },
  'SP-404_MK2': {
    id: 'SP-404_MK2',
    name: 'SP-404 MK2',
    shortLabel: 'SP-404 MKII',
    fullName: 'Roland SP-404MKII',
    padCount: 16,
    gridCols: 4,
    gridRows: 4,
    banks: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    sampleRate: 48000,
    bitDepth: 16,
    mediaType: 'Internal 16 GB + SD / SDHC / SDXC',
    maxStorageMB: 16384,
    maxStorageLabel: '16 GB',
    defaultBank: 'A',
    description: '16 pads (4x4). Banks A-J. Resampling: 48 kHz. Native PROJECT: IMPORT/<Project>/PADCONF.BIN + SMPL/BANK1-01.SMP...',
  },
  'SP-505': {
    id: 'SP-505',
    name: 'SP-505',
    shortLabel: 'SP-505',
    fullName: 'Boss SP-505 Groove Sampling Workstation',
    padCount: 16,
    gridCols: 4,
    gridRows: 4,
    banks: ['C', 'D', 'E', 'F'],
    sampleRate: 44100,
    bitDepth: 16,
    mediaType: 'SmartMedia 3.3V (16MB - 128MB)',
    maxStorageMB: 128,
    maxStorageLabel: '128 MB',
    defaultBank: 'C',
    description: '16 pads (4x4). Banks C-F (SmartMedia). Resampling: 44.1 kHz. Files at root: C01_name.wav ... F16_name.wav.',
  },
  'SP-555': {
    id: 'SP-555',
    name: 'SP-555',
    shortLabel: 'SP-555',
    fullName: 'Roland SP-555 Creative Sampler',
    padCount: 16,
    gridCols: 4,
    gridRows: 4,
    reversePadRows: true,
    banks: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    cardBanks: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
    sampleRate: 44100,
    bitDepth: 16,
    mediaType: 'Compact Flash (up to 2GB)',
    maxStorageMB: 2048,
    maxStorageLabel: '2 GB',
    defaultBank: 'C',
    description: '16 pads (4x4). Banks C-J (CF card). Resampling: 44.1 kHz. Native card: ROLAND/SP555/ (SPD + WVCINFO0). Legacy: ROLAND/IMPORT/C01_name.wav.',
  },
};

// Exact order required by user
export const ORDERED_DEVICE_IDS: DeviceId[] = [
  'SP-202',
  'SP-303',
  'SP-404_OG',
  'SP-404_SX_A',
  'SP-404_MK2',
  'SP-505',
  'SP-555',
];

/**
 * Temporarily hidden from the device selector and guides. Profiles and import
 * code stay in place so 202/505 can be re-enabled without losing work.
 */
export const HIDDEN_DEVICE_IDS: DeviceId[] = ['SP-202', 'SP-505'];
export const VISIBLE_DEVICE_IDS: DeviceId[] = ORDERED_DEVICE_IDS.filter(
  (id) => !HIDDEN_DEVICE_IDS.includes(id)
);

/** Per-pad SP-404SX/A params (PAD_INFO.BIN fields). Defaults = app defaults (same as OG/303). */
export interface SxPadParams {
  volume: number; // 0-127, default 127
  lofi: boolean; // default false
  loop: boolean; // default false
  gate: boolean; // default false (app, like OG/303)
  reverse: boolean; // default false
  tempoMode: 0 | 1 | 2; // 0 = Off, 1 = Pattern, 2 = User
  tempo: number; // BPM float, stored x10, default 120
}

export const DEFAULT_SX_PAD_PARAMS: SxPadParams = {
  volume: 127,
  lofi: false,
  loop: false,
  // Same starting point as the OG/303 modules: GATE/LOOP/REV are OFF on a
  // fresh pad, so the bank force switches have a visible effect. (Empty
  // PAD_INFO records still carry the OEM gate=1; see sxaEmptyRecord.)
  gate: false,
  reverse: false,
  tempoMode: 0,
  tempo: 120,
};

export function resolveSxParams(padParams: SxPadParams | undefined, bankDefaults?: SxBankDefaults): SxPadParams {
  return {
    volume: padParams?.volume ?? DEFAULT_SX_PAD_PARAMS.volume,
    lofi: padParams?.lofi ?? DEFAULT_SX_PAD_PARAMS.lofi,
    // Force layer, exactly like the SP-404 OG and SP-303: a bank switch ON
    // applies to every pad of the bank; a bank switch OFF never touches the
    // pad's own setting.
    loop: bankDefaults?.loop ? true : (padParams?.loop ?? DEFAULT_SX_PAD_PARAMS.loop),
    gate: bankDefaults?.gate ? true : (padParams?.gate ?? DEFAULT_SX_PAD_PARAMS.gate),
    reverse: bankDefaults?.reverse ? true : (padParams?.reverse ?? DEFAULT_SX_PAD_PARAMS.reverse),
    tempoMode: padParams?.tempoMode ?? DEFAULT_SX_PAD_PARAMS.tempoMode,
    tempo: padParams?.tempo ?? DEFAULT_SX_PAD_PARAMS.tempo,
  };
}

/**
 * Per-bank SX/A master switches — same force layer as the OG/303 ones:
 * ON applies to every pad of the bank at export, OFF never touches the pads
 * (so a pad with its own GATE/LOOP/REV keeps it). All OFF by default.
 */
export interface SxBankDefaults {
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

export function defaultSxBankDefaults(): Record<BankId, SxBankDefaults> {
  const out = {} as Record<BankId, SxBankDefaults>;
  for (const b of ALL_BANK_IDS) out[b] = { gate: false, loop: false, reverse: false };
  return out;
}

/**
 * Rebuild the SX/A bank switches from pad params: a switch is ON only when
 * every occupied pad of that bank has the setting ON. Mixed banks stay OFF,
 * so each pad keeps its own value. Used after a native card import and when
 * loading a project that predates `sxBankDefaults`.
 */
export function sxBankDefaultsFromPads(
  perBank: Partial<Record<BankId, (SxPadParams | undefined)[]>>
): Record<BankId, SxBankDefaults> {
  const out = defaultSxBankDefaults();
  for (const b of ALL_BANK_IDS) {
    const list = perBank[b];
    if (!list || list.length === 0) continue;
    const effective = list.map((p) => resolveSxParams(p));
    out[b] = {
      gate: effective.every((p) => p.gate),
      loop: effective.every((p) => p.loop),
      reverse: effective.every((p) => p.reverse),
    };
  }
  return out;
}

/**
 * Per-pad SP-404 OG playback params, stored in the pad's WVCINFO0 entry.
 *
 * The OG record is 23 bytes: 12 bytes of offsets (start / end / user end) then
 * lo-fi, stereo, gate, loop, reverse, volume, tempo mode and the two tempos.
 * That is one single-byte field less than the 32-byte SP-404SX `PADINFO.BIN`
 * record. Hardware validation (2026-10-23) confirmed the flag order:
 * 12 = LO-FI, 13 = STEREO, 14 = GATE, 15 = LOOP, 16 = REVERSE.
 */
export interface OgPadParams {
  /** Entry byte 17 — 0-127. */
  volume: number;
  /**
   * Entry byte 12 — LO-FI. Preserved when a card is imported; the app never
   * forces it on export (new samples default to off).
   */
  lofi: boolean;
  /** Entry byte 16 — REVERSE (plays the sample backwards). */
  reverse: boolean;
  /** Entry byte 15 — LOOP. */
  loop: boolean;
  /** Entry byte 14 — GATE (only sounds while the pad is held). */
  gate: boolean;
  /** Entry bytes 18-19 / 21-22 — BPM, stored as BPM x 10. */
  tempo: number;
  /** Entry byte 20 — 0 = off, 1 = pattern, 2 = user. */
  tempoMode: 0 | 1 | 2;
}

/**
 * Defaults = what the firmware itself writes (volume 127, tempo 96.0 BPM which
 * is the 0x03C0 it stores in quiet slots, everything else off). Keep gate/loop
 * off: an SP-404 OG one-shot plays to its end with both off, which is what a
 * sample dropped in the app should do.
 */
export const DEFAULT_OG_PAD_PARAMS: OgPadParams = {
  volume: 127,
  lofi: false,
  reverse: false,
  loop: false,
  gate: false,
  tempo: 96,
  tempoMode: 0,
};

/**
 * Per-bank SP-404 OG master switches.
 *
 * Unlike the MK2 ones these are a *force layer*, not a fallback: a bank
 * switch set to ON applies to every pad of the bank at export (that is the
 * "one button for the whole bank" behaviour), while a switch left OFF never
 * touches the pads — so a pad that has GATE/LOOP set on its own keeps it.
 * All three are OFF by default.
 */
export interface OgBankDefaults {
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

export function defaultOgBankDefaults(): Record<BankId, OgBankDefaults> {
  const out = {} as Record<BankId, OgBankDefaults>;
  for (const b of ALL_BANK_IDS) out[b] = { gate: false, loop: false, reverse: false };
  return out;
}

/** Merge pad-level params over defaults, with the bank force switches on top. */
export function resolveOgParams(
  params: OgPadParams | undefined,
  bankDefaults?: OgBankDefaults
): OgPadParams {
  return {
    ...DEFAULT_OG_PAD_PARAMS,
    ...params,
    gate: bankDefaults?.gate ? true : (params?.gate ?? DEFAULT_OG_PAD_PARAMS.gate),
    loop: bankDefaults?.loop ? true : (params?.loop ?? DEFAULT_OG_PAD_PARAMS.loop),
    reverse: bankDefaults?.reverse ? true : (params?.reverse ?? DEFAULT_OG_PAD_PARAMS.reverse),
  };
}

/**
 * Per-pad SP-555 playback params. The SP-555 CF card uses the same 23-byte
 * `WVCINFO0.SPD` entry family as the SP-404 OG:
 *   bytes 0-3   loop start (frames)
 *   bytes 4-7   loop end (frames)
 *   bytes 8-11  sample length (frames)
 *   byte 12     LO-FI, 13 STEREO, 14 GATE, 15 LOOP, 16 REVERSE
 *   byte 17     volume, 18-19 original tempo, 20 tempo mode, 21-22 user tempo
 *
 * `loopEnd = 0` means "end of sample" for pads created in the app. Imported
 * pads keep the exact loop points found on the card; the UI preserves them.
 */
export interface Sp555PadParams {
  volume: number;
  lofi: boolean;
  reverse: boolean;
  loop: boolean;
  gate: boolean;
  tempo: number;
  tempoMode: 0 | 1 | 2;
  loopStart: number;
  loopEnd: number;
}

export const DEFAULT_SP555_PAD_PARAMS: Sp555PadParams = {
  volume: 127,
  lofi: false,
  reverse: false,
  loop: false,
  gate: false,
  tempo: 120,
  tempoMode: 0,
  loopStart: 0,
  loopEnd: 0,
};

/**
 * Per-bank SP-555 master switches — same force layer as the SP-404 OG:
 * ON applies to every pad of the bank at export, OFF never touches the pads.
 */
export interface Sp555BankDefaults {
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

export function defaultSp555BankDefaults(): Record<BankId, Sp555BankDefaults> {
  const out = {} as Record<BankId, Sp555BankDefaults>;
  for (const b of ALL_BANK_IDS) out[b] = { gate: false, loop: false, reverse: false };
  return out;
}

/** Merge pad-level params over defaults, with the bank force switches on top. */
export function resolveSp555Params(
  params: Sp555PadParams | undefined,
  bankDefaults?: Sp555BankDefaults
): Sp555PadParams {
  return {
    ...DEFAULT_SP555_PAD_PARAMS,
    ...params,
    gate: bankDefaults?.gate ? true : (params?.gate ?? DEFAULT_SP555_PAD_PARAMS.gate),
    loop: bankDefaults?.loop ? true : (params?.loop ?? DEFAULT_SP555_PAD_PARAMS.loop),
    reverse: bankDefaults?.reverse ? true : (params?.reverse ?? DEFAULT_SP555_PAD_PARAMS.reverse),
  };
}

/** ON only when every occupied pad of the bank has the setting ON. */
export function sp555BankDefaultsFromPads(
  perBank: Partial<Record<BankId, (Sp555PadParams | undefined)[]>>
): Record<BankId, Sp555BankDefaults> {
  const out = defaultSp555BankDefaults();
  for (const b of ALL_BANK_IDS) {
    const list = perBank[b];
    if (!list || list.length === 0) continue;
    const effective = list.map((p) => resolveSp555Params(p));
    out[b] = {
      gate: effective.every((p) => p.gate),
      loop: effective.every((p) => p.loop),
      reverse: effective.every((p) => p.reverse),
    };
  }
  return out;
}

/**
 * Per-pad SP-303 playback params, stored in the `SMPINFO0.SP0` slot record:
 * byte 0x23 volume (0-127), 0x25 GATE, 0x26 LOOP, 0x27 REVERSE.
 *
 * Validated on hardware 2026-10-22: with these bytes at 0 the machine shows
 * GATE/LOOP off. The ON states are what the settings test card is checking.
 */
export interface Sp303PadParams {
  volume: number;
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

/** What a freshly loaded pad does: one-shot, full volume, like the factory pads. */
export const DEFAULT_SP303_PAD_PARAMS: Sp303PadParams = {
  volume: 127,
  gate: false,
  loop: false,
  reverse: false,
};

/**
 * Per-bank SP-303 master switches — same force layer as the SP-404 OG ones:
 * ON applies to every pad of the bank at export, OFF never touches the pads
 * (so a pad with its own GATE/LOOP/REV keeps it). Both OFF by default.
 */
export interface Sp303BankDefaults {
  gate: boolean;
  loop: boolean;
  reverse: boolean;
}

export function defaultSp303BankDefaults(): Record<BankId, Sp303BankDefaults> {
  const out = {} as Record<BankId, Sp303BankDefaults>;
  for (const b of ALL_BANK_IDS) out[b] = { gate: false, loop: false, reverse: false };
  return out;
}

/** Merge pad-level params over defaults, with the bank force switches on top. */
export function resolveSp303Params(
  params: Sp303PadParams | undefined,
  bankDefaults?: Sp303BankDefaults
): Sp303PadParams {
  return {
    ...DEFAULT_SP303_PAD_PARAMS,
    ...params,
    gate: bankDefaults?.gate ? true : (params?.gate ?? DEFAULT_SP303_PAD_PARAMS.gate),
    loop: bankDefaults?.loop ? true : (params?.loop ?? DEFAULT_SP303_PAD_PARAMS.loop),
    reverse: bankDefaults?.reverse ? true : (params?.reverse ?? DEFAULT_SP303_PAD_PARAMS.reverse),
  };
}

/**
 * SP-303 bank switches summarise the pads they were imported from, exactly like
 * the SP-404 OG ones: a switch reads ON only when *every* occupied pad of the
 * bank has that setting ON. A mixed bank keeps its switches OFF so each pad
 * keeps its own value — a bank switch never overwrites a pad.
 */
export function sp303BankDefaultsFromPads(
  perBank: Partial<Record<BankId, (Sp303PadParams | undefined)[]>>
): Record<BankId, Sp303BankDefaults> {
  const out = defaultSp303BankDefaults();
  for (const b of ALL_BANK_IDS) {
    const list = perBank[b];
    if (!list || list.length === 0) continue;
    const effective = list.map((p) => resolveSp303Params(p));
    out[b] = {
      gate: effective.every((p) => p.gate),
      loop: effective.every((p) => p.loop),
      reverse: effective.every((p) => p.reverse),
    };
  }
  return out;
}

export type PadFlagKey = 'gate' | 'loop' | 'reverse' | 'lofi' | 'pingPong';
export type PadFlagChanges = Partial<Record<PadFlagKey, boolean>>;

export interface PadSample {
  id: string;
  name: string;
  originalFileName: string;
  duration: number; // in seconds
  channels: 1 | 2; // 1 = mono, 2 = stereo
  sampleRate: number; // 31250, 44100, 48000
  bitDepth: 16;
  sizeBytes: number;
  waveform: number[]; // normalized 0..1 values for visualizer (e.g. 40 points)
  /** Optional real min/max envelope: 256 interleaved [min,max] pairs. */
  waveformPeaks?: number[];
  audioBuffer?: AudioBuffer;
  wavBlob?: Blob;
  wavBase64?: string; // used for JSON project persistence
  /**
   * Native source for lazy imports (MK2 `.SMP`, SP-555 `.SPD` L/R). Large
   * projects keep the file handles only and decode the PCM on first
   * playback/export.
   */
  sourceFile?: File;
  sourceFiles?: { left: Blob; right: Blob | null };
  sourceSampleLen?: number;
  sourceFormat?: 'mk2-smp' | 'sp555-spd';
  updatedAt: number;
  /** Optional per-pad SP-404MK2 playback params (defaults apply when absent). */
  mk2?: Mk2PadParams;
  /** MK2 sample start point in frames (START knob / PADCONF). */
  mk2Start?: number;
  /** MK2 loop start point in frames. */
  mk2LoopStart?: number;
  /** Host-detected musical key (display only; the MK2 does not store it). */
  detectedKey?: string;
  /** Optional per-pad SP-404SX/A params (defaults apply when absent). */
  sx?: SxPadParams;
  /** Optional per-pad SP-404 OG params (defaults apply when absent). */
  og?: OgPadParams;
  /** Optional per-pad SP-555 params (WVCINFO0 23-byte entry). */
  sp555?: Sp555PadParams;
  /** Optional per-pad SP-303 params (SMPINFO0: volume/gate/loop/reverse). */
  sp303?: Sp303PadParams;
}

/** Per-pad SP-404MK2 playback parameters (all digital, device ranges). */
export interface Mk2PadParams {
  volume: number; // 0-127, default 127 (+0x0C)
  pan: number; // 0-127, 64 = center, default 64 (+0x48)
  pitch: number; // -12..+12 semitones, default 0 (+0x34)
  fine: number; // -100..+100 cents, default 0 (+0x38)
  bpm: number; // BPM * 100, e.g. 12000, default 12000 (+0x24)
  gate: boolean; // default false (+0x10 = 1/0)
  loop: boolean; // default false (+0x14 = 0x7FFFFFFF/0)
  release: number; // 0-127, default 0 (+0x60)
  muteGroup: number; // 0 = none, 1-10 = mute groups A-J, default 0 (+0x1C)
  /** Pad-link group 0-10 (0 = none, 1-10 = A-J per manual, max 4 pads/group). */
  linkGroup: number;
  /** Effect bus: 0 = DRY (white), 1 = BUS 1 (orange), 2 = BUS 2 (green). +0x50. */
  bus: 0 | 1 | 2;
  /** Reverse playback (PLAY MODE bit 0, +0x3C). */
  reverse: boolean;
  /** Ping-pong loop (PLAY MODE bit 1, +0x3C); preserved on import/export. */
  pingPong: boolean;
  /** VINYL mode (+0x44): when on, the machine ignores PITCH/FINE. */
  vinyl: boolean;
  /** Fixed Velocity (pad flags id 0x70, bit 0). */
  fixedVelocity: boolean;
  /** Roll interval: 0 Off, 1 1/2, 2 1/4, 3 1/8, 4 1/16, 5 1/32, 6 1/64. */
  roll: number;
  /** Chromatic mode: 0 Mono, 1 Legato, 2 Poly. */
  chromaticMode: 0 | 1 | 2;
  /** BPM Sync (id 0x6E). */
  bpmSync: boolean;
  /** Time stretch percent x100 (5000-15000), active with Vinyl OFF and BPM Sync OFF. */
  timeStretch: number;
  /** Groove: 0 Off, 1-8 (8<, 8<<, 8>, 8>>, 16<, 16<<, 16>, 16>>). */
  groove: number;
  /** Rate shown 1-15; the device stores it signed -7..7 (UI 8 = 0). */
  rate: number;
  /** Humanize: 0 Off, 1 Low, 2 Mid, 3 High. */
  humanize: number;
  /** Attack 0-127 (id 0x7D). */
  attack: number;
  /** Hold 1-100 % (id 0x7E). */
  hold: number;
  /** Raw MK2 flags word (id 0x70) from the last pad block, for diagnostics. */
  rawFlags?: number;
}

/** Per-bank MK2 defaults applied at export to pads without explicit params. */
export interface Mk2BankDefaults {
  gate: boolean;
  loop: boolean;
  /** Bank tempo in BPM (float), default 120. Written to header (x200) and used as pad BPM fallback. */
  tempo: number;
}

export const DEFAULT_MK2_PAD_PARAMS: Mk2PadParams = {
  volume: 127,
  pan: 64,
  pitch: 0,
  fine: 0,
  bpm: 12000,
  gate: false,
  loop: false,
  release: 0,
  muteGroup: 0,
  linkGroup: 0,
  // BUS 1 is the historical writer default. Keeping it here preserves the
  // byte-identical PADCONF output for projects that never touched bus routing.
  bus: 1,
  reverse: false,
  pingPong: false,
  vinyl: false,
  fixedVelocity: false,
  roll: 0,
  chromaticMode: 0,
  bpmSync: false,
  timeStretch: 10000,
  groove: 0,
  rate: 8,
  humanize: 0,
  attack: 0,
  hold: 100,
};

export function defaultMk2BankDefaults(): Record<BankId, Mk2BankDefaults> {
  const out = {} as Record<BankId, Mk2BankDefaults>;
  for (const b of ALL_BANK_IDS) out[b] = { gate: false, loop: false, tempo: 120 };
  return out;
}

/** Merge pad-level params over bank defaults over factory defaults. */
export function resolveMk2Params(
  padParams: Mk2PadParams | undefined,
  bankDefaults: Mk2BankDefaults | undefined
): Mk2PadParams {
  const bankTempo = bankDefaults?.tempo;
  return {
    volume: padParams?.volume ?? DEFAULT_MK2_PAD_PARAMS.volume,
    pan: padParams?.pan ?? DEFAULT_MK2_PAD_PARAMS.pan,
    pitch: padParams?.pitch ?? DEFAULT_MK2_PAD_PARAMS.pitch,
    fine: padParams?.fine ?? DEFAULT_MK2_PAD_PARAMS.fine,
    bpm: padParams?.bpm ?? (bankTempo !== undefined ? Math.round(bankTempo * 100) : DEFAULT_MK2_PAD_PARAMS.bpm),
    gate: padParams?.gate ?? bankDefaults?.gate ?? DEFAULT_MK2_PAD_PARAMS.gate,
    loop: padParams?.loop ?? bankDefaults?.loop ?? DEFAULT_MK2_PAD_PARAMS.loop,
    release: padParams?.release ?? DEFAULT_MK2_PAD_PARAMS.release,
    muteGroup: padParams?.muteGroup ?? DEFAULT_MK2_PAD_PARAMS.muteGroup,
    linkGroup: padParams?.linkGroup ?? DEFAULT_MK2_PAD_PARAMS.linkGroup,
    bus: padParams?.bus ?? DEFAULT_MK2_PAD_PARAMS.bus,
    reverse: padParams?.reverse ?? DEFAULT_MK2_PAD_PARAMS.reverse,
    pingPong: padParams?.pingPong ?? DEFAULT_MK2_PAD_PARAMS.pingPong,
    vinyl: padParams?.vinyl ?? DEFAULT_MK2_PAD_PARAMS.vinyl,
    fixedVelocity: padParams?.fixedVelocity ?? DEFAULT_MK2_PAD_PARAMS.fixedVelocity,
    roll: padParams?.roll ?? DEFAULT_MK2_PAD_PARAMS.roll,
    chromaticMode: padParams?.chromaticMode ?? DEFAULT_MK2_PAD_PARAMS.chromaticMode,
    bpmSync: padParams?.bpmSync ?? DEFAULT_MK2_PAD_PARAMS.bpmSync,
    timeStretch: padParams?.timeStretch ?? DEFAULT_MK2_PAD_PARAMS.timeStretch,
    groove: padParams?.groove ?? DEFAULT_MK2_PAD_PARAMS.groove,
    rate: padParams?.rate ?? DEFAULT_MK2_PAD_PARAMS.rate,
    humanize: padParams?.humanize ?? DEFAULT_MK2_PAD_PARAMS.humanize,
    attack: padParams?.attack ?? DEFAULT_MK2_PAD_PARAMS.attack,
    hold: padParams?.hold ?? DEFAULT_MK2_PAD_PARAMS.hold,
  };
}

/** UI order and labels for the MK2 performance parameters. */
export const MK2_ROLL_OPTIONS = [
  { value: 0, label: 'OFF' },
  { value: 1, label: '1/2' },
  { value: 2, label: '1/4' },
  { value: 3, label: '1/8' },
  { value: 4, label: '1/16' },
  { value: 5, label: '1/32' },
  { value: 6, label: '1/64' },
] as const;

export const MK2_CHROMATIC_OPTIONS = [
  { value: 0, label: 'MONO' },
  { value: 1, label: 'LEGATO' },
  { value: 2, label: 'POLY' },
] as const;

export const MK2_GROOVE_OPTIONS = [
  { value: 0, label: 'OFF' },
  { value: 1, label: '8<' },
  { value: 2, label: '8<<' },
  { value: 3, label: '8>' },
  { value: 4, label: '8>>' },
  { value: 5, label: '16<' },
  { value: 6, label: '16<<' },
  { value: 7, label: '16>' },
  { value: 8, label: '16>>' },
] as const;

export const MK2_HUMANIZE_OPTIONS = [
  { value: 0, label: 'OFF' },
  { value: 1, label: 'LOW' },
  { value: 2, label: 'MID' },
  { value: 3, label: 'HIGH' },
] as const;

// The machine exposes one Ping-Pong mode (forward/backward loop). The wire
// value 3 (Rev Ping-Pong) is still readable, but the UI stays on the three
// modes shown by the hardware.
export const MK2_PLAY_MODE_OPTIONS = [
  { value: 0, label: 'FORWARD' },
  { value: 1, label: 'REVERSE' },
  { value: 2, label: 'PING-PONG' },
] as const;

export const MK2_MUTE_GROUP_NAMES = ['OFF', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

/** MK2 effect-bus labels and hardware LED colours. */
export const MK2_BUS_NAMES = ['DRY', 'BUS 1', 'BUS 2'] as const;
export const MK2_BUS_COLORS = ['#f4f4f5', '#f97316', '#22c55e'] as const;

/** Mute/link group colors (hardware pad colors): A red, B blue, C green, D cyan, E yellow, F violet, G pale green, H pink, I pale blue, J brown. */
export const MK2_MUTE_GROUP_COLORS = [  '', // OFF
  '#ef4444', // A red
  '#3b82f6', // B blue
  '#22c55e', // C green
  '#06b6d4', // D cyan
  '#eab308', // E yellow
  '#8b5cf6', // F violet
  '#86efac', // G pale green
  '#ec4899', // H pink
  '#7dd3fc', // I pale blue
  '#a16207', // J brown
];

export type BankPads = Record<number, PadSample | null>; // pads 1 to 16

export type ProjectBanks = Record<BankId, BankPads>;

export interface ProjectFileFormat {
  version: 2;
  appName: 'SP_Architect' | 'SP_Sample_Manager';
  targetDevice: DeviceId;
  setName: string;
  createdAt: string;
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>;
  sxBankDefaults?: Record<BankId, SxBankDefaults>;
  ogBankDefaults?: Record<BankId, OgBankDefaults>;
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
  banks: Record<BankId, Record<number, {
    name: string;
    originalFileName: string;
    duration: number;
    channels: 1 | 2;
    sampleRate: number;
    waveform: number[];
    waveformPeaks?: number[];
    wavBase64: string;
    mk2?: Mk2PadParams;
    sx?: SxPadParams;
    og?: OgPadParams;
    sp555?: Sp555PadParams;
    sp303?: Sp303PadParams;
  } | null>>;
}
