/**
 * SP Architect v1.0.0-beta.1
 * Live Set & Sample Architecture for Roland & Boss SP samplers:
 * SP-202, SP-303, SP-404 OG, SP-404 SX/A, SP-404 MK2, SP-505, and SP-555.
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  BankId,
  ALL_BANK_IDS,
  DeviceId,
  DEVICE_PROFILES,
  HIDDEN_DEVICE_IDS,
  ProjectBanks,
  PadSample,
  Mk2PadParams,
  SxPadParams,
  Mk2BankDefaults,
  SxBankDefaults,
  OgBankDefaults,
  defaultMk2BankDefaults,
  defaultSxBankDefaults,
  defaultOgBankDefaults,
  DEFAULT_MK2_PAD_PARAMS,
  resolveMk2Params,
  DEFAULT_SX_PAD_PARAMS,
  resolveSxParams,
  OgPadParams,
  DEFAULT_OG_PAD_PARAMS,
  resolveOgParams,
  Sp303PadParams,
  DEFAULT_SP303_PAD_PARAMS,
  Sp303BankDefaults,
  defaultSp303BankDefaults,
  resolveSp303Params,
  Sp555PadParams,
  Sp555BankDefaults,
  DEFAULT_SP555_PAD_PARAMS,
  PadFlagChanges,
  PadFlagKey,
  defaultSp555BankDefaults,
  resolveSp555Params,
  MK2_MUTE_GROUP_NAMES,
  MK2_BUS_NAMES,
} from './types/sp404';
import { calculateDeviceStorageInfo } from './audio/storageGauge';
import { usePlayhead } from './audio/usePlayhead';
import { padForCode, loadKeyboardLayout } from './utils/keyboardLayout';
import { audioEngine } from './audio/audioEngine';
import {
  parseSmpInfo,
  decodeSmpFile,
  decodeStandardStream,
  stripPageTrailers,
  playableSamples,
  SP303_SLOT_COUNT,
} from './audio/rdac303';
import { midiEngine } from './audio/midiEngine';
import type { MidiDeviceInfo } from './audio/midiEngine';
import {
  isSdWriteSupported,
  pickSdRoot,
  writeMk2ProjectToSd,
  writeWavEntriesToSd,
  cardFreeSpace,
  entriesByteSize,
  formatBytes,
  rememberSdRoot,
  loadRememberedSdRoot,
  ensureSdPermission,
  forgetSdRoot,
  verifySdEntries,
  inspectSdCard,
  readCardBytes,
  listCardDir,
} from './audio/sdDirect';
import type { FSDirHandle } from './audio/sdDirect';
import { CardAnalysisModal } from './components/CardAnalysisModal';
import { OG_BANKS, ogSlotIndex } from './audio/sp404og';
import type { OgBank } from './audio/sp404og';
import { planOgCardWrite, ogConflictsByBank, BankConflictAction } from './audio/ogCardPlan';
import {
  scanSp555Card,
  sp555MergeBase,
  sp555MergePreservedCount,
} from './audio/sp555CardScan';
import { planSp555CardWrite, sp555ConflictsByBank } from './audio/sp555CardPlan';
import { SP555_BANKS, sp555SlotIndex } from './audio/sp555Card';
import { scanSp303Card, SP303_BANKS, sp303SlotIndex } from './audio/sp303CardScan';
import {
  scanSxaCard,
  sxaMergeBase,
  sxaMergePreservedCount,
  SXA_BANKS,
  SXA_CARD_ROOT,
  SXA_CARD_TABLE as SXA_CARD_TABLE_PATH,
  sxaSlotIndex,
} from './audio/sxaCardScan';
import { planSxaCardWrite, sxaConflictsByBank } from './audio/sxaCardPlan';
import {
  scanOgCard,
  ogMergeBase,
  ogMergePreservedCount,
  CardFs,
  CardWriteMode,
  OgCardInventory,
} from './audio/ogCardScan';
import { blobToBase64, base64ToBlob, audioBufferToWavBlob, audioBufferToWavArrayBuffer } from './audio/wavEncoder';
import {
  expandDroppedArchives,
  matchDeviceFileName,
  parseSxaPadInfo,
  parseRiffPcm16,
  resampleLinearBuffer,
  detectArchiveDevice,
  deviceSupportsNativeImport,
  isImportableFile,
  SxaPadInfoEntry,
  DroppedFile,
} from './audio/importService';
import { parseOgWvcInfo0, decodeOgSmpChannel, ogSmpFilename } from './audio/sp404og';
import {
  parseSp555WvcInfo0,
  sp555SmpFilename,
  extractSp555WaveformPeaks,
  decodeSp555SourceToAudioBuffer,
} from './audio/sp555Card';
import {
  parseMk2Padconf,
  readMk2SmpHeader,
  extractMk2SmpWaveformPeaksCached,
  decodeMk2SmpToAudioBuffer,
} from './audio/mk2Import';
import { extractWavBlobWaveformPeaks } from './audio/pcmEnvelope';
import { mk2SmpFilename, audioBufferToRfwv } from './audio/mk2Project';
import JSZip from 'jszip';
import { getSpaFilesPlugin, isNativeFileHost } from './audio/nativeFiles';
import { nativeAudio } from './audio/nativeAudio';
import { isIOSHost, isIOSPhoneHost } from './audio/platform';
import { cacheMk2Sample } from './audio/mk2SampleCache';
import { clearSampleBytes, getSampleBytes, sampleStoreKey } from './audio/sampleStore';
import { openNativeExport } from './audio/nativeStream';
import { openNativeZip } from './audio/nativeZip';
import { openZipEntries } from './audio/zipReader';
import { buildMk2PadBlock199 } from './audio/mk2PadBlock';
import { generateFullDemoBank } from './audio/demoKit';
import {
  exportToSPZip,
  downloadBlob,
  loadProjectFromFile,
  buildMk2ProjectEntries,
  buildSXAEntries,
  buildOgEntries,
  buildSp555Entries,
  buildSP303Entries,
  applySP303Remap,
  applyOgRemap,
  applySp555Remap,
  RemapMove,
  ExportProgress,
} from './audio/exportService';
import { buildSpaProjectBlob, cancelSpaSave, loadSpaProjectFromFile, saveSpaProjectToFile } from './audio/spaProject';
import { LiveBackup, clearLiveBackup, readLiveBackup, saveLiveBackup } from './audio/liveBackup';
import {
  SessionAutosave,
  clearSessionAutosave,
  readSessionAutosave,
  saveSessionAutosave,
} from './audio/sessionAutosave';
import { MultiPadParamsModal, deviceFlagKeys } from './components/MultiPadParamsModal';
import { BatchAudioModal, BatchAudioKind } from './components/BatchAudioModal';
import { Mk2LiveWarningModal } from './components/Mk2LiveWarningModal';
import { Mk2LiveLoadingModal } from './components/Mk2LiveLoadingModal';
import { Mk2LiveProjectPicker } from './components/Mk2LiveProjectPicker';
import { Mk2LiveBackupPrompt } from './components/Mk2LiveBackupPrompt';
import {
  AppPreferences,
  firstBankForDevice,
  loadPreferences,
  savePreferences,
  SkinPreference,
} from './audio/appPreferences';
import {
  cloneBankDefaults,
  cloneBanks,
  cloneProjectSnapshot,
  ProjectSnapshot,
} from './utils/projectHistory';
import { AboutModal } from './components/AboutModal';
import { getDeviceUITheme } from './deviceThemes';
import { Header } from './components/Header';
import { BankBar } from './components/BankBar';
import { PadWaveformBar } from './components/PadWaveformBar';
import { PadMatrix } from './components/PadMatrix';
import { SetMatrixView } from './components/SetMatrixView';
import { EditBar } from './components/EditBar';
import { MemoryGauge } from './components/MemoryGauge';
import { PadActionModal } from './components/PadActionModal';
import { EditChopModal } from './components/EditChopModal';
import { MoveModal } from './components/MoveModal';
import { Mk2GroupMatrixModal } from './components/Mk2GroupMatrixModal';
import type { Mk2Pattern } from './audio/mk2Patterns';
import { Mk2PatternsView } from './components/Mk2PatternsView';
import { blankScreenBmpHeader, Mk2ScreensView } from './components/Mk2ScreensView';
import { buildMk2PatternFile } from './audio/mk2MidiImport';
import { ImportSpreadModal, ImportSpreadChoice } from './components/ImportSpreadModal';
import { ExportModal } from './components/ExportModal';
import { ExportProgressWidget, estimateExportTiming } from './components/ExportProgressWidget';
import { SaveProgressPanel, type SaveProgressState } from './components/SaveProgressPanel';
import { Sp303RemapModal } from './components/Sp303RemapModal';
import { OgExportChoiceModal } from './components/OgExportChoiceModal';
import { ExportChoiceModal, ExportChoice } from './components/ExportChoiceModal';
import { DeviceGuideModal } from './components/DeviceGuideModal';
import { Mk2StorageModal } from './components/Mk2StorageModal';
import { SettingsModal, BpmRangeChoice } from './components/SettingsModal';
import { LanguageProvider, translate as tr } from './i18n';
import { WelcomeScreen } from './components/WelcomeScreen';
import { IS_ANDROID_HOST, MK2_USB_AVAILABLE, sp555MidiBridge } from './platform';
import {
  ensureMk2Connection,
  isMk2StorageAvailable,
  mk2Bridge,
  Mk2PadFlags,
  Mk2Project,
} from './audio/mk2Storage';
import { isValidMk2Target } from './audio/mk2Selection';
import { analyzeBpm, analyzeBpmCandidates, bpmFromLength, BPM_RANGES } from './audio/bpmDetect';
import { detectKey } from './audio/keyDetect';
import { Mk2SendModal } from './components/Mk2SendModal';
import { SkinModal } from './components/SkinModal';
import { DeviceSwitchModal } from './components/DeviceSwitchModal';
import { Check, Info } from 'lucide-react';

const createEmptyBanks = (): ProjectBanks => ({
  A: {}, B: {}, C: {}, D: {}, E: {}, F: {}, G: {}, H: {}, I: {}, J: {},
});

const INITIAL_BANKS: ProjectBanks = createEmptyBanks();

const padPlaybackKey = (bank: BankId, pad: number) => `${bank}-${pad}`;


const parsePadPlaybackKey = (key: string): { bank: BankId; pad: number } => {
  const [bank, pad] = key.split('-');
  return { bank: bank as BankId, pad: Number(pad) };
};

export default function App() {
  // Preferences are read once, before the first render, so the last device,
  // bank, theme, set name and per-device skins are restored immediately.
  const [initialPreferences] = useState<AppPreferences>(() => loadPreferences());
  const [targetDevice, setTargetDevice] = useState<DeviceId>(initialPreferences.targetDevice);
  const [setName, setSetName] = useState<string>(initialPreferences.setName);
  const [currentBank, setCurrentBank] = useState<BankId>(initialPreferences.currentBank);
  const [banks, setBanksRaw] = useState<ProjectBanks>(INITIAL_BANKS);
  const [theme, setTheme] = useState<'dark' | 'light'>(initialPreferences.theme);
  const [language, setLanguage] = useState(initialPreferences.language);
  const [skins, setSkins] = useState<Partial<Record<DeviceId, SkinPreference>>>(
    initialPreferences.skins
  );

  // Read the user's keyboard layout once, then re-render so the pad labels
  // follow it (AZERTY shows A where QWERTY shows Q).
  const [, setKbLayout] = useState(0);
  useEffect(() => {
    void loadKeyboardLayout().then(() => setKbLayout((v) => v + 1));
  }, []);

  const currentProfile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const customSkin = skins[targetDevice];
  const activeSkin = customSkin;

  // Playback state: a set of active `${bank}-${pad}` keys so polyphonic
  // previews (and MIDI poly mode) can highlight every pad that is sounding.
  const [playingKeys, setPlayingKeys] = useState<Set<string>>(() => new Set());
  const playingKeysRef = useRef<Set<string>>(new Set());
  // Increments on every trigger, even when the pad is already playing, so the
  // waveform playhead restarts at 0 on a retrigger.
  const [padPlaybackTicks, setPadPlaybackTicks] = useState<Record<string, number>>({});
  // Last pad that was triggered: feeds the iPhone waveform bar, which keeps
  // showing it once the sound has stopped.
  const [lastPlayedPad, setLastPlayedPad] = useState<{ bank: BankId; pad: number } | null>(null);
  const lastGateRef = useRef(0);
  const mediaPlayRef = useRef<() => void>(() => {});
  const handlePlayPadRef = useRef<((pad: number, loop?: boolean) => Promise<void>) | null>(null);
  const mediaInfoRef = useRef<{ banks: ProjectBanks; setName: string; label: string }>({
    banks: {} as ProjectBanks,
    setName: '',
    label: '',
  });
  const mediaStopRef = useRef<() => void>(() => {});

  // LED Screen State (Iconic SP circular readout)
  const [ledText, setLedText] = useState<string>('C.01');
  const [ledSubtext, setLedSubtext] = useState<string>('SP-404');

  // Master Volume
  const [volume, setVolume] = useState<number>(initialPreferences.volume);

  // Pad Edit / Multi-Select State
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [selectedPads, setSelectedPads] = useState<number[]>([]);
  const [setView, setSetView] = useState<'bank' | 'all'>(initialPreferences.setView);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const loadFolderHandlerRef = useRef<(
    files: File[],
    startingPad?: number,
    targetBankId?: BankId
  ) => Promise<void>>(async () => {});

  // Modals
  const [detailedPadNumber, setDetailedPadNumber] = useState<number | null>(null);
  const [isPadParamsOpen, setIsPadParamsOpen] = useState<boolean>(false);
  const [isBatchAudioOpen, setIsBatchAudioOpen] = useState<boolean>(false);
  const [isMoveModalOpen, setIsMoveModalOpen] = useState<boolean>(false);
  const [isMoveCopy, setIsMoveCopy] = useState<boolean>(false);
  const [isGroupMatrixOpen, setIsGroupMatrixOpen] = useState<boolean>(false);
  const [isPatternsView, setIsPatternsView] = useState<boolean>(false);
  const [isScreensView, setIsScreensView] = useState<boolean>(false);
  // Project tempo read from PADCONF: the machine can play a pattern at this
  // tempo while the bounce and the MIDI export use the bank tempo.
  const [mk2ProjectTempo, setMk2ProjectTempo] = useState<number | null>(null);
  const [groupMatrixMode, setGroupMatrixMode] = useState<'mute' | 'link' | 'bus'>('mute');
  // Multi-file drop that does not fit the target bank: ask where the files go.
  const [spreadPrompt, setSpreadPrompt] = useState<{
    count: number;
    bank: BankId;
    here: number;
    other: number;
    banks: BankId[];
  } | null>(null);
  const spreadResolveRef = useRef<((choice: ImportSpreadChoice) => void) | null>(null);
  const [isWritingSd, setIsWritingSd] = useState<boolean>(false);
  const [sdRemembered, setSdRemembered] = useState<boolean>(false);
  // SD (MK2/SX) and CF (OG) are separate remembered handles: never write an OG
  // card tree onto the last SD card by accident.
  const sdHandleKey =
    targetDevice === 'SP-404_OG'
      ? 'cfdir'
      : targetDevice === 'SP-555'
      ? 'cf555dir'
      : targetDevice === 'SP-303'
      ? 'smdir'
      : 'sddir';

  // Check for a remembered card folder on startup / device change
  // (permission is re-granted on the write click).
  useEffect(() => {
    if (!isSdWriteSupported()) return;
    setSdRemembered(false);
    void loadRememberedSdRoot(sdHandleKey).then((entry) => {
      setSdRemembered(!!entry);
    });
  }, [sdHandleKey]);
  const [mk2BankDefaults, setMk2BankDefaults] = useState<Record<BankId, Mk2BankDefaults>>(() =>
    defaultMk2BankDefaults()
  );
  const [sxBankDefaults, setSxBankDefaults] = useState<Record<BankId, SxBankDefaults>>(() =>
    defaultSxBankDefaults()
  );
  const [ogBankDefaults, setOgBankDefaults] = useState<Record<BankId, OgBankDefaults>>(() =>
    defaultOgBankDefaults()
  );
  const [sp303BankDefaults, setSp303BankDefaults] = useState<Record<BankId, Sp303BankDefaults>>(() =>
    defaultSp303BankDefaults()
  );
  const [sp555BankDefaults, setSp555BankDefaults] = useState<Record<BankId, Sp555BankDefaults>>(() =>
    defaultSp555BankDefaults()
  );
  const reversedCacheRef = useRef<WeakMap<AudioBuffer, AudioBuffer>>(new WeakMap());
  const pingPongCacheRef = useRef<WeakMap<AudioBuffer, AudioBuffer>>(new WeakMap());
  // One hardware chord can deliver several notes of the same link group.
  // Suppress duplicate group triggers inside a short window.
  const lastMk2LinkRef = useRef<Map<number, number>>(new Map());
  const getReversedBuffer = (buffer: AudioBuffer): AudioBuffer => {
    const cached = reversedCacheRef.current.get(buffer);
    if (cached) return cached;
    const rev = audioEngine.getAudioContext().createBuffer(
      buffer.numberOfChannels,
      buffer.length,
      buffer.sampleRate
    );
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const src = buffer.getChannelData(c);
      const dst = rev.getChannelData(c);
      for (let i = 0, j = src.length - 1; i < src.length; i++, j--) {
        dst[i] = src[j];
      }
    }
    reversedCacheRef.current.set(buffer, rev);
    return rev;
  };
  // Forward + reversed copy, played as one buffer. Looping it gives the
  // hardware's forward/backward ping-pong with no click at the turnaround.
  const getPingPongBuffer = (buffer: AudioBuffer): AudioBuffer => {
    const cached = pingPongCacheRef.current.get(buffer);
    if (cached) return cached;
    const ctx = audioEngine.getAudioContext();
    const pp = ctx.createBuffer(
      buffer.numberOfChannels,
      buffer.length * 2,
      buffer.sampleRate
    );
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const src = buffer.getChannelData(c);
      const dst = pp.getChannelData(c);
      for (let i = 0; i < src.length; i++) dst[i] = src[i];
      for (let i = 0; i < src.length; i++) dst[src.length + i] = src[src.length - 1 - i];
    }
    pingPongCacheRef.current.set(buffer, pp);
    return pp;
  };

  // Web MIDI bridge (MK2 <-> App)
  const [midiSupported] = useState<boolean>(() => midiEngine.isSupported());
  const [midiInputs, setMidiInputs] = useState<MidiDeviceInfo[]>([]);
  const [midiOutputs, setMidiOutputs] = useState<MidiDeviceInfo[]>([]);
  const [midiInputId, setMidiInputId] = useState<string | null>(initialPreferences.midiInputId ?? null);
  const [midiOutputId, setMidiOutputId] = useState<string | null>(initialPreferences.midiOutputId ?? null);
  const [midiHwToApp, setMidiHwToApp] = useState<boolean>(initialPreferences.midiHwToApp ?? true);
  // The MK2 is the transport master: while it plays a pattern, the app follows
  // its notes with pattern semantics (poly, loop retrigger) and must not run
  // its own pattern scheduler on top, or every note is doubled.
  const [machinePatternPlaying, setMachinePatternPlaying] = useState(false);
  const machinePatternPlayingRef = useRef(false);
  /** Throttles the APP→HW explanation toast. */
  const routedHintRef = useRef(0);
  const lastMachineNoteRef = useRef(0);
  /**
   * Voices started by a pattern note (patternPreview). The machine is the
   * transport master, so its silence must silence those loops — but never a
   * pad the user hit or clicked: that one rings out like on the hardware.
   */
  const patternVoiceKeysRef = useRef<Set<string>>(new Set());
  const [midiAppToHw, setMidiAppToHw] = useState<boolean>(initialPreferences.midiAppToHw ?? false);
  const [midiPoly, setMidiPoly] = useState<boolean>(initialPreferences.midiPoly ?? true);
  const [mk2AutoBpm, setMk2AutoBpm] = useState<boolean>(initialPreferences.mk2AutoBpm ?? false);
  const [bpmRange, setBpmRange] = useState<BpmRangeChoice>(initialPreferences.bpmRange ?? 'default');
  const bpmRangeRef = useRef<BpmRangeChoice>(initialPreferences.bpmRange ?? 'default');
  bpmRangeRef.current = bpmRange;
  const [fadeMs, setFadeMs] = useState<number>(initialPreferences.fadeMs ?? 500);
  const [padInfo, setPadInfo] = useState<'minimal' | 'full'>(() => {
    const stored = initialPreferences.padInfo;
    return stored === 'minimal' || stored === 'full' ? stored : 'minimal';
  });
  const [padInfoTablet, setPadInfoTablet] = useState<'minimal' | 'full'>(
    initialPreferences.padInfoTablet === 'minimal' ? 'minimal' : 'full'
  );
  const [audioOutputId, setAudioOutputId] = useState<string>(
    initialPreferences.audioOutputId ?? ''
  );
  const fadeMsRef = useRef<number>(initialPreferences.fadeMs ?? 500);
  fadeMsRef.current = fadeMs;
  const [bpmCandidates, setBpmCandidates] = useState<{ pad: number; list: number[] } | null>(null);
  const mk2AutoBpmRef = useRef<boolean>(initialPreferences.mk2AutoBpm ?? false);
  mk2AutoBpmRef.current = mk2AutoBpm;
  const [midiTouchVelocity, setMidiTouchVelocity] = useState<boolean>(false);
  const [midiFixedVelocity, setMidiFixedVelocity] = useState<number>(100);
  const [midiActivityTick, setMidiActivityTick] = useState<number>(0);
  const [midiError, setMidiError] = useState<string | null>(null);
  // Web MIDI access resolves asynchronously. The selection effect below may
  // run before `access` exists (with a persisted port id), so the ports have
  // to be connected explicitly once access is ready.
  const midiInputIdRef = useRef<string | null>(midiInputId);
  const midiOutputIdRef = useRef<string | null>(midiOutputId);
  midiInputIdRef.current = midiInputId;
  midiOutputIdRef.current = midiOutputId;

  const refreshMidiPorts = useCallback(async () => {
    try {
      setMidiError(null);
      await midiEngine.request();
      const ins = midiEngine.listInputs();
      const outs = midiEngine.listOutputs();
      setMidiInputs(ins);
      setMidiOutputs(outs);
      // Auto-pick the port of the selected module. A persisted port may have
      // disappeared after a reconnect or a module switch, so validate it and
      // fall back to the matching family instead of keeping a dead selection.
      const prefer555 = deviceForMidiRef.current === 'SP-555';
      const pick = (list: typeof ins) => {
        const match = prefer555
          ? list.find((d) => /SP-555/i.test(d.name || '')) ?? null
          : midiEngine.guessMk2Port(list);
        return match ?? (list.length === 1 ? list[0] : null);
      };
      const isNetworkPort = (name?: string) => /r[ée]seau|network|session/i.test(name || '');
      const choose = (prev: string | null, list: typeof ins) => {
        const current = prev ? list.find((d) => d.id === prev) : null;
        const preferred = pick(list);
        if (!current) return preferred?.id ?? null;
        // iPad starts on the OS "network session" port: switch to the machine
        // as soon as it appears.
        if (preferred && isNetworkPort(current.name) && preferred.id !== current.id) {
          return preferred.id;
        }
        // Do not keep an SP-555 port when the module is a MK2 (or vice versa).
        if (prefer555 && !/SP-555/i.test(current.name || '') && preferred) return preferred.id;
        if (!prefer555 && /SP-555/i.test(current.name || '') && preferred) return preferred.id;
        return prev;
      };
      const nextInput = choose(midiInputIdRef.current, ins);
      const nextOutput = choose(midiOutputIdRef.current, outs);
      midiInputIdRef.current = nextInput;
      midiOutputIdRef.current = nextOutput;
      setMidiInputId(nextInput);
      setMidiOutputId(nextOutput);
      if (
        midiEngine.connectedInputId !== nextInput ||
        midiEngine.connectedOutputId !== nextOutput
      ) {
        midiEngine.connect(nextInput, nextOutput);
      }
    } catch (err) {
      setMidiError((err as Error).message || 'MIDI access failed');
    }
  }, []);

  // (Re)connect ports whenever selection changes
  useEffect(() => {
    midiEngine.connect(midiInputId, midiOutputId);
  }, [midiInputId, midiOutputId]);

  useEffect(() => {
    midiEngine.onActivity(() => setMidiActivityTick((t) => t + 1));
    return () => midiEngine.onActivity(null);
  }, []);

  // Keep the Web MIDI note map aligned with the selected sampler.
  useEffect(() => {
    midiEngine.setDeviceMode(targetDevice === 'SP-555' ? 'sp555' : 'mk2');
  }, [targetDevice]);

  // Ask for Web MIDI and auto-select the matching ports as soon as an MK2 or
  // SP-555 is selected; the MIDI panel no longer has to be opened first.
  useEffect(() => {
    if (!midiSupported) return;
    if (targetDevice !== 'SP-404_MK2' && targetDevice !== 'SP-555') return;
    void refreshMidiPorts();
    const retry = window.setInterval(() => {
      if (!midiInputId) void refreshMidiPorts();
    }, 2000);
    const onFocus = () => void refreshMidiPorts();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(retry);
      window.removeEventListener('focus', onFocus);
    };
  }, [targetDevice, midiSupported, refreshMidiPorts, midiInputId]);

  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  // Refresh ports while the MIDI panel is open: devices can be plugged or
  // powered after the dialog is already visible.
  useEffect(() => {
    if (!isSettingsOpen) return;
    void refreshMidiPorts();
    const timer = window.setInterval(() => void refreshMidiPorts(), 3000);
    return () => window.clearInterval(timer);
  }, [isSettingsOpen, refreshMidiPorts, targetDevice]);

  // Start the bundled SP-555 MIDI helper only while its MIDI panel is open.
  // This removes the external .command requirement on macOS.
  useEffect(() => {
    const bridge = sp555MidiBridge();
    if (!bridge) return;
    const shouldRun = isSettingsOpen && targetDevice === 'SP-555';
    if (shouldRun) void bridge.start();
    else void bridge.stop();
    return () => { void bridge.stop(); };
  }, [isSettingsOpen, targetDevice]);

  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isMk2StorageOpen, setIsMk2StorageOpen] = useState<boolean>(false);
  const [isMk2SendOpen, setIsMk2SendOpen] = useState<boolean>(false);
  const [mk2FollowActive, setMk2FollowActive] = useState<boolean>(false);
  // LOCAL (default): machine -> app only, the MK2 is a controller for the
  // local project. LIVE: app <-> MK2, both sides bound to the same project.
  const [mk2Mode, setMk2Mode] = useState<'local' | 'live'>('local');
  const [isMk2LiveWarningOpen, setIsMk2LiveWarningOpen] = useState<boolean>(false);
  const [liveProjectLoading, setLiveProjectLoading] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [liveLoadCancelling, setLiveLoadCancelling] = useState(false);
  const [isLiveLoadSettling, setIsLiveLoadSettling] = useState(false);
  const liveLoadSeqRef = useRef(0);
  const liveLoadAbortSeqRef = useRef<number | null>(null);
  const liveLoadPromiseRef = useRef<Promise<boolean> | null>(null);
  const mk2ListSeqRef = useRef(0);
  const mk2ListPromiseRef = useRef<Promise<boolean> | null>(null);
  const mk2LiveProjectsRef = useRef<Mk2Project[]>([]);
  const mk2StartBusyRef = useRef(false);
  const [isMk2LivePickerOpen, setIsMk2LivePickerOpen] = useState(false);
  const [mk2LivePickerError, setMk2LivePickerError] = useState<string | null>(null);
  const [mk2LiveProjects, setMk2LiveProjects] = useState<Mk2Project[]>([]);
  useEffect(() => { mk2LiveProjectsRef.current = mk2LiveProjects; }, [mk2LiveProjects]);
  /** iPad: PTN files of a project imported from a folder or ZIP (read-only). */
  const [mk2LocalPatterns, setMk2LocalPatterns] = useState<
    { name: string; data: Uint8Array }[] | null
  >(null);
  /** iPad: PICTURE/*.bmp of a project imported locally (editable). */
  /** Full-screen notice while a card/project folder is being read. */
  const [projectLoadStage, setProjectLoadStage] = useState<string | null>(null);
  const projectPickPendingRef = useRef(false);
  const projectImportRunningRef = useRef(false);
  const [mk2LocalPictures, setMk2LocalPictures] = useState<
    { name: string; data: Uint8Array }[] | null
  >(null);
  // Stable empty lists: the Patterns/Screens views put their source list in a
  // useEffect dependency, and a fresh [] on every render would loop forever.
  const iosLocalPatterns = useMemo(
    () => mk2LocalPatterns ?? [],
    [mk2LocalPatterns]
  );
  const iosLocalPictures = useMemo(
    () => mk2LocalPictures ?? [],
    [mk2LocalPictures]
  );
  const [mk2LiveCurrent, setMk2LiveCurrent] = useState<number>(0);
  const mk2LiveCurrentRef = useRef<number>(0);
  mk2LiveCurrentRef.current = mk2LiveCurrent;
  const [mk2LiveCurrentUnknown, setMk2LiveCurrentUnknown] = useState(false);
  const [mk2CachedProjects, setMk2CachedProjects] = useState<number[]>([]);
  const [mk2LivePickerBusy, setMk2LivePickerBusy] = useState(false);
  const [mk2LiveLinkDead, setMk2LiveLinkDead] = useState(false);
  const [mk2TestingSlot, setMk2TestingSlot] = useState<number | null>(null);
  const [isMk2ProjectPickerLoading, setIsMk2ProjectPickerLoading] = useState(false);
  const [liveBackupInfo, setLiveBackupInfo] = useState<LiveBackup | null>(null);
  const [isLiveBackupPromptOpen, setIsLiveBackupPromptOpen] = useState(false);
  const [sessionAutosaveInfo, setSessionAutosaveInfo] = useState<SessionAutosave | null>(null);
  const [isSessionRestorePromptOpen, setIsSessionRestorePromptOpen] = useState(false);
  const sessionAutosaveReadyRef = useRef(false);
  const sessionAutosaveTimerRef = useRef<number | null>(null);
  const sessionAutosaveBusyRef = useRef(false);
  const sessionAutosaveSkipNoticeRef = useRef(false);
  const pendingAutosaveRef = useRef<null | (() => void)>(null);
  const localProjectBeforeLiveRef = useRef<ProjectSnapshot | null>(null);
  const localBankBeforeLiveRef = useRef<BankId | null>(null);
  // Async write flush must observe the latest mode, not the mode captured
  // when the edit was queued.
  const mk2ModeRef = useRef<'local' | 'live'>(mk2Mode);
  mk2ModeRef.current = mk2Mode;
  const targetDeviceRef = useRef(targetDevice);
  targetDeviceRef.current = targetDevice;
  // User-controlled pause: lets the MIDI side be tested without the vendor
  // link, and stays paused until the user resumes it.
  const [mk2FollowPaused, setMk2FollowPaused] = useState<boolean>(false);
  /** Last MK2 write result shown inside the Pad Options window. */
  const [mk2Notice, setMk2Notice] = useState<string | null>(null);
  const [mk2LinkUp, setMk2LinkUp] = useState<boolean>(false);
  const [bpmAnalysisPad, setBpmAnalysisPad] = useState<number | null>(null);
  const [keyAnalysisPad, setKeyAnalysisPad] = useState<number | null>(null);
  const [sendPadPad, setSendPadPad] = useState<number | null>(null);
  const [sendPadPercent, setSendPadPercent] = useState<number | null>(null);
  const [chopState, setChopState] = useState<{
    bank: BankId;
    pad: number;
    sample: PadSample;
  } | null>(null);
  // Serialises automatic LIVE copies so two quick drops never overlap on the
  // exclusive USB link.
  const mk2SendChainRef = useRef<Promise<unknown>>(Promise.resolve());
  // While a SEND PAD write is in flight the machine transiently reports an
  // empty pad; FOLLOW must not mirror that as a hardware deletion.
  const mk2WriteInProgressRef = useRef(0);
  const lastHardwareBankRef = useRef<number | null>(null);
  // Last pad block seen from the machine, used in LOCAL mode to apply only
  // the fields the user actually changed on the MK2 (controller behaviour)
  // and never overwrite a local edit with an unchanged machine value.
  const lastFollowPadStatesRef = useRef<Map<string, Mk2PadFlags>>(new Map());
  // Pads removed by a hardware DELETE: if the user undoes, send them back.
  const hardwareDeletedRef = useRef<Set<string>>(new Set());
  const followSuspendedRef = useRef(false);
  // Read-only card analysis shown before an OG write. The promise resolves when
  // the user answers, so the write flow stays linear.
  const [cardAnalysis, setCardAnalysis] = useState<{
    inventory: OgCardInventory;
    appPads: number;
    conflicts: number;
    preservable: number;
    conflictsByBank: { bank: OgBank; appPads: number; conflicts: number }[];
    resolve: (value: {
      choice: CardWriteMode;
      actions?: Partial<Record<OgBank, BankConflictAction>>;
    }) => void;
  } | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState<boolean>(false);
  const [isSkinOpen, setIsSkinOpen] = useState<boolean>(false);
  const [pendingDevice, setPendingDevice] = useState<DeviceId | null>(null);

  // Export state
  const [exportProgress, setExportProgress] = useState<ExportProgress>({
    status: 'idle',
    processedCount: 0,
    totalCount: 0,
    percent: 0,
  });
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  /** Live .spa save progress (large projects take minutes: bar + cancel). */
  const [saveProgress, setSaveProgress] = useState<SaveProgressState | null>(null);
  /**
   * First-run screen: on an empty project the app shows the two ways to start
   * instead of 96 empty pads. It never comes back on its own once dismissed.
   */
  const [showWelcome, setShowWelcome] = useState<boolean>(true);
  // One background waveform upgrade per render: each completed pad bumps the
  // tick so the next one starts. This avoids cancelling a long .SMP read when
  // the previous waveform update changes `banks`.
  const [waveformUpgradeTick, setWaveformUpgradeTick] = useState(0);
  /** Batch import progress: shown as a bar while 30-40 files are converted. */
  const [importProgress, setImportProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  // Set by the Cancel button of the import overlay: the batch loop stops after
  // the file it is working on, keeping what was already imported.
  const importCancelRef = useRef(false);
  /** Wall-clock start of the running export, used for the elapsed/ETA display. */
  const exportStartedAtRef = useRef<number | null>(null);
  const [exportClockNow, setExportClockNow] = useState<number>(Date.now());
  const isExportRunning =
    exportProgress.status === 'preparing' ||
    exportProgress.status === 'converting' ||
    exportProgress.status === 'compressing';
  const isImporting = importProgress !== null;

  // A 20+ minute OG export must keep Windows awake: the tester's PC went to
  // sleep in the middle of one. The main process owns the Electron
  // powerSaveBlocker; the renderer only says when work is running.
  const powerBlockedRef = useRef(false);
  useEffect(() => {
    const bridge = window.spaPower;
    // Android: the native SpaPower plugin adds FLAG_KEEP_SCREEN_ON and a
    // partial wake lock. Without it a long RDAC/SP-555 export keeps running
    // with the screen off, but the WebView is throttled and takes far longer.
    const cap = (window as unknown as {
      Capacitor?: {
        Plugins?: Record<string, { block?: () => Promise<unknown>; unblock?: () => Promise<unknown> }>;
      };
    }).Capacitor;
    const androidPower = IS_ANDROID_HOST ? cap?.Plugins?.SpaPower : undefined;
    if (!bridge && !androidPower) return;
    const active =
      isExportRunning || isImporting || !!liveProjectLoading || (IS_ANDROID_HOST && !!saveProgress);
    const apply = (on: boolean) => {
      if (bridge) {
        void (on ? bridge.block() : bridge.unblock());
      } else if (androidPower) {
        void (on ? androidPower.block?.() : androidPower.unblock?.());
      }
    };
    if (active && !powerBlockedRef.current) {
      powerBlockedRef.current = true;
      apply(true);
    } else if (!active && powerBlockedRef.current) {
      powerBlockedRef.current = false;
      apply(false);
    }
  }, [isExportRunning, isImporting, liveProjectLoading, saveProgress]);

  // Apply a pad block coming from the MK2 to the local project. `followBank`
  // is true for hardware notifications (they may switch the visible bank) and
  // false for the read-back that follows one of our own writes.
  //
  // `onlyChangedFrom` is used in LOCAL controller mode: only the fields that
  // actually changed on the machine are copied, so a local edit is never
  // overwritten by a machine value that did not move.
  const applyMk2PadStateToBanks = useCallback(
    (
      pad: Mk2PadFlags,
      followBank: boolean,
      onlyChangedFrom?: Mk2PadFlags,
      previousState?: Mk2PadFlags
    ) => {
      const bank = pad.bank as BankId;
      if (!ALL_BANK_IDS.includes(bank)) return;
      const bankIndex = ALL_BANK_IDS.indexOf(bank);
      if (followBank && bankIndex !== lastHardwareBankRef.current) {
        lastHardwareBankRef.current = bankIndex;
        setCurrentBank(bank);
      }
      if (pad.occupied === false) {
        // Hardware DELETE: mirror it only when this pad was occupied on the
        // previous poll. The first poll of an empty pad must never wipe an
        // app-only sample that has not been sent to the MK2 yet.
        if (previousState?.occupied === true) {
          let removed = false;
          setBanks((prev) => {
            const existing = prev[bank]?.[pad.pad];
            if (!existing) return prev;
            removed = true;
            return { ...prev, [bank]: { ...prev[bank], [pad.pad]: null } };
          });
          if (removed) {
            hardwareDeletedRef.current.add(`${bank}:${pad.pad}`);
            showToast(
              tr('toast.mk2PadDeletedRemote', {
                pad: `${bank}${String(pad.pad).padStart(2, '0')}`,
              }),
              'info'
            );
          }
        }
        return;
      }
      const prevPad = onlyChangedFrom;
      setBanks((prev) => {
        const sample = prev[bank]?.[pad.pad];
        if (!sample) return prev;
        const cur: Mk2PadParams = { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2 };
        const next: Mk2PadParams = { ...cur };
        if (typeof pad.volume === 'number' && (!prevPad || pad.volume !== prevPad.volume)) {
          next.volume = pad.volume;
        }
        if (typeof pad.pan === 'number' && (!prevPad || pad.pan !== prevPad.pan)) {
          next.pan = pad.pan;
        }
        if (typeof pad.pitch === 'number' && (!prevPad || pad.pitch !== prevPad.pitch)) {
          next.pitch = pad.pitch;
        }
        if (typeof pad.fine === 'number' && (!prevPad || pad.fine !== prevPad.fine)) {
          next.fine = pad.fine;
        }
        if (typeof pad.bpm === 'number' && (!prevPad || pad.bpm !== prevPad.bpm)) {
          next.bpm = pad.bpm;
        }
        if (typeof pad.release === 'number' && (!prevPad || pad.release !== prevPad.release)) {
          next.release = pad.release;
        }
        if (typeof pad.muteGroup === 'number' && (!prevPad || pad.muteGroup !== prevPad.muteGroup)) {
          next.muteGroup = pad.muteGroup;
        }
        if (typeof pad.linkGroup === 'number' && (!prevPad || pad.linkGroup !== prevPad.linkGroup)) {
          next.linkGroup = pad.linkGroup;
        }
        if (typeof pad.bus === 'number' && (!prevPad || pad.bus !== prevPad.bus)) {
          next.bus = Math.max(0, Math.min(2, pad.bus)) as 0 | 1 | 2;
        }
        if (!prevPad || !!pad.gate !== !!prevPad.gate) next.gate = !!pad.gate;
        if (!prevPad || !!pad.loop !== !!prevPad.loop) next.loop = !!pad.loop;
        if (!prevPad || !!pad.reverse !== !!prevPad.reverse) next.reverse = !!pad.reverse;
        if (
          typeof pad.pingPong === 'boolean' &&
          (!prevPad || !!pad.pingPong !== !!prevPad.pingPong)
        ) {
          next.pingPong = pad.pingPong;
        }
        if (typeof pad.vinyl === 'boolean' && (!prevPad || !!pad.vinyl !== !!prevPad.vinyl)) {
          next.vinyl = pad.vinyl;
        }
        if (typeof pad.flags === 'number') {
          next.rawFlags = pad.flags;
          if (!prevPad || pad.flags !== prevPad.flags) {
            // Fixed Velocity is write-only: the machine's pad block does not
            // report it (Shift + Pad 1 leaves the flags byte unchanged), so the
            // app keeps its own value instead of resetting it to OFF.
            const chromaticBits = pad.flags & 0x18;
            next.chromaticMode =
              chromaticBits === 0x08 ? 1 : chromaticBits === 0x10 ? 2 : 0;
          }
        }
        if (typeof pad.bpmSync === 'boolean' && (!prevPad || pad.bpmSync !== prevPad.bpmSync)) {
          next.bpmSync = pad.bpmSync;
        }
        if (typeof pad.roll === 'number' && (!prevPad || pad.roll !== prevPad.roll)) {
          next.roll = Math.max(0, Math.min(10, pad.roll));
        }
        if (typeof pad.attack === 'number' && (!prevPad || pad.attack !== prevPad.attack)) {
          next.attack = Math.max(0, Math.min(127, pad.attack));
        }
        if (typeof pad.hold === 'number' && (!prevPad || pad.hold !== prevPad.hold)) {
          next.hold = Math.max(1, Math.min(100, pad.hold));
        }
        if (typeof pad.groove === 'number' && (!prevPad || pad.groove !== prevPad.groove)) {
          next.groove = Math.max(0, Math.min(8, pad.groove));
        }
        if (typeof pad.rate === 'number' && (!prevPad || pad.rate !== prevPad.rate)) {
          next.rate = Math.max(1, Math.min(15, pad.rate + 8));
        }
        if (typeof pad.humanize === 'number' && (!prevPad || pad.humanize !== prevPad.humanize)) {
          next.humanize = Math.max(0, Math.min(3, pad.humanize));
        }
        // In SEMI mode the SPEED field is the Time Stretch percentage. In
        // VINYL it carries the pitch-derived speed and must not overwrite the
        // app's Time Stretch value.
        if (
          typeof pad.speed === 'number' &&
          pad.vinyl === false &&
          (!prevPad || pad.speed !== prevPad.speed)
        ) {
          next.timeStretch = Math.max(5000, Math.min(15000, pad.speed));
        }
        const changed = (Object.keys(next) as Array<keyof Mk2PadParams>).some(
          (key) => next[key] !== cur[key]
        );
        if (!changed) return prev;
        return {
          ...prev,
          [bank]: { ...prev[bank], [pad.pad]: { ...sample, mk2: next, updatedAt: Date.now() } },
        };
      });
    },
    []
  );

  // Startup restore: the LIVE safety backup takes precedence (the local
  // project was saved just before entering LIVE). Otherwise offer the LOCAL
  // session autosave written while working outside LIVE.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const live = await readLiveBackup().catch(() => null);
      if (!alive) return;
      if (live && (live.padCount ?? 0) > 0) {
        setLiveBackupInfo(live);
        setIsLiveBackupPromptOpen(true);
        sessionAutosaveReadyRef.current = true;
        return;
      }
      if (live) void clearLiveBackup().catch(() => {});
      const session = await readSessionAutosave().catch(() => null);
      if (!alive) return;
      if (session && (session.padCount ?? 0) > 0) {
        setSessionAutosaveInfo(session);
        setIsSessionRestorePromptOpen(true);
      } else if (session) {
        void clearSessionAutosave().catch(() => {});
      }
      sessionAutosaveReadyRef.current = true;
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Automatic read-only MK2 follow: the vendor USB link exposes the current
  // bank and the selected pad's GATE/LOOP/REVERSE state. Pause while a
  // storage/send/export/import operation is using the device.
  useEffect(() => {
    const bridge = mk2Bridge();
    if (!bridge) return;
    const shouldRun =
      targetDevice === 'SP-404_MK2' &&
      !mk2FollowPaused &&
      !followSuspendedRef.current &&
      !isMk2StorageOpen &&
      !isMk2SendOpen &&
      !isExportRunning &&
      !isImporting &&
      !liveProjectLoading &&
      !isMk2ProjectPickerLoading &&
      !isMk2LivePickerOpen &&
      !isLiveLoadSettling;
    if (!shouldRun) {
      setMk2FollowActive(false);
      void bridge.followStop();
      return;
    }
    let alive = true;
    lastHardwareBankRef.current = null;
    let inFlight = false;
    const tick = async () => {
      if (!alive || inFlight) return; // one follow request at a time
      inFlight = true;
      try {
        const res = await bridge.followStart();
        if (alive) {
          setMk2FollowActive(!!res.ok);
          setMk2LinkUp(!!res.ok);
        }
      } catch {
        if (alive) {
          setMk2FollowActive(false);
          setMk2LinkUp(false);
        }
      } finally {
        inFlight = false;
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 250);
    return () => {
      alive = false;
      window.clearInterval(timer);
      setMk2FollowActive(false);
      lastHardwareBankRef.current = null;
      void bridge.followStop();
    };
  }, [
    targetDevice,
    mk2FollowPaused,
    isMk2StorageOpen,
    isMk2SendOpen,
    isExportRunning,
    isImporting,
    liveProjectLoading,
    isMk2ProjectPickerLoading,
    isMk2LivePickerOpen,
    isLiveLoadSettling,
  ]);

  // The patterns tab only exists for the MK2: leaving the module returns to pads.
  useEffect(() => {
    if (targetDevice !== 'SP-404_MK2' || !MK2_USB_AVAILABLE) {
      setIsPatternsView(false);
      setIsScreensView(false);
    }
  }, [targetDevice]);

  // Switching between LOCAL and LIVE starts a fresh comparison baseline:
  // LOCAL ignores the first snapshot of a pad, LIVE mirrors the full state.
  useEffect(() => {
    lastFollowPadStatesRef.current.clear();
    hardwareDeletedRef.current.clear();
  }, [mk2Mode]);

  const lastSentBankRef = useRef<number | null>(null);
  // Timestamp of the last bank change that came from the machine. Heavy
  // background work (tempo scan, pre-decode) waits until the UI has caught up,
  // which is what made a LOCAL bank change feel slow.
  const lastHardwareBankChangeRef = useRef(0);
  // Values saved when BANK GATE / BANK LOOP is switched on, restored on OFF.
  const mk2BankFlagBackupRef = useRef<Map<string, Record<number, boolean>>>(new Map());
  useEffect(() => {
    // Bank changes are the one thing that stays synchronised in LOCAL: pressing
    // BANK on the machine shows the right bank in the app, and clicking a bank
    // in the app switches the machine.
    if (targetDevice !== 'SP-404_MK2') return;
    // Wait until FOLLOW has reported the hardware bank once: otherwise merely
    // opening a project would switch the machine's bank.
    if (lastHardwareBankRef.current === null) return;
    const bridge = mk2Bridge();
    if (!bridge?.bankSelect) return;
    const index = ALL_BANK_IDS.indexOf(currentBank);
    if (index < 0) return;
    if (index === lastHardwareBankRef.current) return;
    if (index === lastSentBankRef.current) return;
    lastSentBankRef.current = index;
    void bridge.bankSelect(index).then((res) => {
      if (!res.ok) showToast(tr('toast.mk2WriteFailed'), 'warn');
    });
    // `mk2FollowActive` makes this run again as soon as the first hardware
    // status arrives: a bank clicked before the link was ready used to be lost.
  }, [currentBank, targetDevice, mk2Mode, mk2FollowActive]);

  useEffect(() => {
    const bridge = mk2Bridge();
    if (!bridge?.onFollowStatus || !bridge?.onFollowPad) return;
    // LOCAL only needs the machine's bank/pad position: ask the main process to
    // stop reading the pad parameter block (50 ms of USB traffic that we no
    // longer use).
    void bridge.followParams?.(mk2Mode === 'live');
    const offStatus = bridge.onFollowStatus((status) => {
      if (targetDevice !== 'SP-404_MK2') return;
      // Only follow a real hardware bank change. Otherwise polling would keep
      // forcing the old bank back when the user browses another bank in the app.
      if (status.bank === lastHardwareBankRef.current) return;
      const receivedAt = Date.now();
      lastHardwareBankRef.current = status.bank;
      lastHardwareBankChangeRef.current = receivedAt;
      // The machine is authoritative here: mark this bank as already synced.
      // Without this, a bank sent earlier stayed in `lastSentBankRef` and
      // clicking it again after a machine-side change was silently skipped,
      // leaving the two out of step.
      lastSentBankRef.current = status.bank;
      const bank = ALL_BANK_IDS[status.bank];
      if (bank) setCurrentBank(bank);
      // LOCAL latency measurement: link poll -> IPC -> React commit -> paint.
      // Written to mk2-timings.log next to the main-process timings.
      const timing = (window as Window & {
        spaTiming?: { log: (line: string) => void };
      }).spaTiming;
      if (timing && bank) {
        const ipc = status.ts ? receivedAt - status.ts : -1;
        requestAnimationFrame(() => {
          timing.log(
            `bank-ui ${bank} ipc=${ipc}ms apply=${Date.now() - receivedAt}ms mode=${mk2Mode}`
          );
        });
      }
    });
    const offPad = bridge.onFollowPad((pad) => {
      if (targetDevice !== 'SP-404_MK2') return;
      const key = `${pad.bank}-${pad.pad}`;
      const previous = lastFollowPadStatesRef.current.get(key);
      lastFollowPadStatesRef.current.set(key, pad);
      // A write in flight briefly shows the target pad as empty; do not treat
      // that as a hardware delete.
      const previousForDelete = mk2WriteInProgressRef.current > 0 ? undefined : previous;
      // LOCAL is strictly local: the machine no longer pushes pad settings
      // (volume, pitch, flags, groups…) into the app. Only pad hits and bank
      // changes travel between the two. LIVE still mirrors everything.
      if (mk2Mode === 'live') {
        // The pad block must not drive the bank: a stale block (the machine
        // keeps the old selected pad after a bank change) made the app flip
        // between two banks every poll. The status poll is authoritative.
        applyMk2PadStateToBanks(pad, false, undefined, previousForDelete);
        // A pad already playing keeps its gain from the trigger; follow the
        // machine's volume so turning the knob is heard immediately.
        const followedBank = pad.bank as BankId;
        const sample = banks[followedBank]?.[pad.pad];
        const key = padPlaybackKey(followedBank, pad.pad);
        const volume = pad.volume ?? sample?.mk2?.volume;
        if (typeof volume === 'number') {
          audioEngine.setVoiceGain(key, Math.max(0, Math.min(1, volume / 127)));
        }
        if (typeof pad.pan === 'number') {
          audioEngine.setVoicePan(key, Math.max(-1, Math.min(1, (pad.pan - 64) / 51)));
        }
        if (typeof pad.pitch === 'number' || typeof pad.fine === 'number') {
          const semis = Math.max(-24, Math.min(24, (pad.pitch ?? 0) + (pad.fine ?? 0) / 100));
          const storedBpm = (pad.bpm ?? 0) / 100;
          const bankTempo = mk2BankDefaultsRef.current[followedBank]?.tempo ?? 120;
          const synced =
            pad.bpmSync && storedBpm > 0 && bankTempo > 0
              ? Math.max(0.25, Math.min(4, bankTempo / storedBpm))
              : 1;
          audioEngine.setVoiceRate(key, Math.pow(2, semis / 12) * synced);
        }
      }
    });
    return () => {
      offStatus();
      offPad();
    };
  }, [targetDevice, mk2Mode, applyMk2PadStateToBanks]);

  useEffect(() => {
    if (!isExportRunning) return;
    const id = setInterval(() => setExportClockNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [isExportRunning]);  const [remapPlan, setRemapPlan] = useState<{
    device: 'SP-303' | 'SP-404_OG' | 'SP-555';
    moves: RemapMove[];
    dropped: string[];
  } | null>(null);
  const [isOgExportChoiceOpen, setIsOgExportChoiceOpen] = useState<boolean>(false);
  const [isExportChoiceOpen, setIsExportChoiceOpen] = useState<boolean>(false);
  const [lastExportedFilename, setLastExportedFilename] = useState<string>('');
  const [lastExportedBlob, setLastExportedBlob] = useState<Blob | null>(null);
  const [lastExportSavedToFile, setLastExportSavedToFile] = useState<boolean>(false);

  // Toast notifications
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'info' | 'success' | 'warn' } | null>(null);

  const showToast = (text: string, type: 'info' | 'success' | 'warn' = 'info') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  };

  // LOCAL/LIVE switch helpers are defined after the MK2 project importer,
  // because LIVE loads the current MK2 project into the app first.

  // Lazily decode a native MK2 `.SMP` on first use. Importing a real 2.7 GB
  // project only stores File handles + metadata; this keeps the app usable.
  const lazyAudioPromisesRef = useRef<Map<string, Promise<PadSample>>>(new Map());

  // Undo/redo now covers the full editable project state: bank contents,
  // bank GATE/LOOP/REV switches and the set name. Audio buffers stay shared.
  const MAX_HISTORY = 50;
  const banksRef = useRef<ProjectBanks>(banks);
  banksRef.current = banks;
  const setNameRef = useRef(setName);
  setNameRef.current = setName;

  const captureSnapshot = useCallback(
    (): ProjectSnapshot => ({
      banks: cloneBanks(banksRef.current),
      setName: setNameRef.current,
      mk2BankDefaults: cloneBankDefaults(mk2BankDefaultsRef.current),
      sxBankDefaults: cloneBankDefaults(sxBankDefaultsRef.current),
      ogBankDefaults: cloneBankDefaults(ogBankDefaultsRef.current),
      sp303BankDefaults: cloneBankDefaults(sp303BankDefaultsRef.current),
      sp555BankDefaults: cloneBankDefaults(sp555BankDefaultsRef.current),
    }),
    []
  );

  const historyRef = useRef<{ past: ProjectSnapshot[]; future: ProjectSnapshot[] }>({
    past: [],
    future: [],
  });
  const pendingHistoryRef = useRef<ProjectSnapshot | null>(null);
  const historyTimerRef = useRef<number | null>(null);
  const [historyState, setHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });

  const commitPendingHistory = useCallback(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    const before = pendingHistoryRef.current;
    if (!before) return;
    pendingHistoryRef.current = null;
    const history = historyRef.current;
    history.past.push(before);
    if (history.past.length > MAX_HISTORY) history.past.shift();
    history.future = [];
    setHistoryState({ canUndo: history.past.length > 0, canRedo: false });
  }, []);

  const scheduleHistory = useCallback(() => {
    if (!pendingHistoryRef.current) {
      pendingHistoryRef.current = captureSnapshot();
    }
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
    }
    historyTimerRef.current = window.setTimeout(() => {
      historyTimerRef.current = null;
      commitPendingHistory();
    }, 320);
  }, [captureSnapshot, commitPendingHistory]);

  const setBanks = useCallback(
    (
      action: React.SetStateAction<ProjectBanks>,
      options?: { history?: boolean }
    ) => {
      const current = banksRef.current;
      const next =
        typeof action === 'function'
          ? (action as (prev: ProjectBanks) => ProjectBanks)(current)
          : action;
      if (next === current) return;
      if (options?.history !== false) scheduleHistory();
      banksRef.current = next;
      setBanksRaw(next);
    },
    [scheduleHistory]
  );

  const applySnapshot = useCallback((snapshot: ProjectSnapshot) => {
    const next = cloneProjectSnapshot(snapshot);
    banksRef.current = next.banks;
    setBanksRaw(next.banks);
    setNameRef.current = next.setName;
    setSetName(next.setName);
    mk2BankDefaultsRef.current = next.mk2BankDefaults;
    setMk2BankDefaults(next.mk2BankDefaults);
    sxBankDefaultsRef.current = next.sxBankDefaults;
    setSxBankDefaults(next.sxBankDefaults);
    ogBankDefaultsRef.current = next.ogBankDefaults;
    setOgBankDefaults(next.ogBankDefaults);
    sp303BankDefaultsRef.current = next.sp303BankDefaults;
    setSp303BankDefaults(next.sp303BankDefaults);
    sp555BankDefaultsRef.current = next.sp555BankDefaults;
    setSp555BankDefaults(next.sp555BankDefaults);
  }, []);

  const clearHistory = useCallback(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    pendingHistoryRef.current = null;
    historyRef.current = { past: [], future: [] };
    setHistoryState({ canUndo: false, canRedo: false });
  }, []);

  // Option A: fresh MK2 imports stay empty until playback. Older .spa/.spset
  // projects may only carry the legacy 40-point preview; upgrade those to the
  // precise 256-slice envelope in the background (never runs for empty pads).
  const enhancedWaveformsRef = useRef<Set<string>>(new Set());
  const waveformUpgradeBusyRef = useRef<string | null>(null);
  const waveformUpgradeFailedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (isImporting || isExportRunning || liveProjectLoading) return;
    if (waveformUpgradeBusyRef.current) return;
    let target: { pad: number; sample: PadSample } | null = null;
    for (let pad = 1; pad <= 16; pad++) {
      const sample = banks[currentBank]?.[pad];
      if (!sample) continue;
      // Option A (Mac/Windows): an empty waveform stays empty until playback.
      // On iPad we fill the visible bank in the background instead, so the
      // cards show a waveform shortly after a card import.
      if (!sample.waveform || sample.waveform.length === 0) {
        if (!(isNativeFileHost() && sample.sourceFormat === 'mk2-smp')) continue;
      }
      if (sample.waveformPeaks && sample.waveformPeaks.length >= 1024) continue;
      if (enhancedWaveformsRef.current.has(sample.id)) continue;
      if (waveformUpgradeFailedRef.current.has(sample.id)) continue;
      target = { pad, sample };
      break;
    }
    if (!target) return;
    const { pad, sample } = target;
    const sampleId = sample.id;
    waveformUpgradeBusyRef.current = sampleId;
    void (async () => {
      let precise: number[] | null = null;
      try {
        if (sample.audioBuffer) {
          precise = audioEngine.extractWaveformPeaks(sample.audioBuffer, 1024);
        } else if (sample.wavBlob) {
          // Read the PCM directly when possible: decoding a 26-minute legacy
          // project pad just to draw a waveform took seconds per pad.
          precise = await extractWavBlobWaveformPeaks(sample.wavBlob, 1024);
          if (!precise) {
            const buf = await audioEngine.getAudioContext().decodeAudioData(
              await sample.wavBlob.arrayBuffer()
            );
            precise = audioEngine.extractWaveformPeaks(buf);
          }
        } else if (sample.wavBase64) {
          const blob = base64ToBlob(sample.wavBase64);
          precise = await extractWavBlobWaveformPeaks(blob, 1024);
          if (!precise) {
            const buf = await audioEngine.getAudioContext().decodeAudioData(
              await blob.arrayBuffer()
            );
            precise = audioEngine.extractWaveformPeaks(buf);
          }
        } else if (sample.sourceFormat === 'mk2-smp' && sample.sourceFile) {
          const header = await readMk2SmpHeader(sample.sourceFile);
          precise = await extractMk2SmpWaveformPeaksCached(sample.sourceFile, header, 1024);
        } else if (
          sample.sourceFormat === 'sp555-spd' &&
          sample.sourceFiles &&
          sample.sourceSampleLen
        ) {
          // Legacy .spa projects saved before the 555 envelope existed only
          // carry the 8-window preview.
          precise = await extractSp555WaveformPeaks(
            sample.sourceFiles,
            sample.sourceSampleLen,
            1024
          );
        }
      } catch {
        precise = null;
      }
      if (precise && precise.length >= 8) {
        const waveform: number[] = [];
        for (let p = 0; p < precise.length; p += 2) {
          waveform.push(Math.max(Math.abs(precise[p]), Math.abs(precise[p + 1])));
        }
        if (mountedRef.current) {
          setBanks((prev) => {
            const cur = prev[currentBank]?.[pad];
            if (!cur || cur.id !== sampleId) return prev;
            return {
              ...prev,
              [currentBank]: {
                ...prev[currentBank],
                [pad]: { ...cur, waveform, waveformPeaks: precise!, updatedAt: Date.now() },
              },
            };
          }, { history: false });
        }
        enhancedWaveformsRef.current.add(sampleId);
      } else {
        waveformUpgradeFailedRef.current.add(sampleId);
      }
      if (waveformUpgradeBusyRef.current === sampleId) {
        waveformUpgradeBusyRef.current = null;
      }
      if (mountedRef.current) setWaveformUpgradeTick((tick) => tick + 1);
    })();
  }, [
    banks,
    currentBank,
    targetDevice,
    setBanks,
    isImporting,
    isExportRunning,
    liveProjectLoading,
    waveformUpgradeTick,
  ]);

  const undoEdit = useCallback(() => {
    commitPendingHistory();
    const history = historyRef.current;
    const before = history.past.pop();
    if (!before) {
      setHistoryState({ canUndo: false, canRedo: history.future.length > 0 });
      return;
    }
    history.future.push(captureSnapshot());
    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
    lazyAudioPromisesRef.current.clear();
    applySnapshot(before);
    setSelectedPads([]);
    setDetailedPadNumber(null);
    setIsGroupMatrixOpen(false);
    setHistoryState({ canUndo: history.past.length > 0, canRedo: true });
    showToast(tr('toast.undo'), 'info');
  }, [applySnapshot, captureSnapshot, commitPendingHistory]);

  const redoEdit = useCallback(() => {
    const history = historyRef.current;
    const next = history.future.pop();
    if (!next) {
      setHistoryState({ canUndo: history.past.length > 0, canRedo: false });
      return;
    }
    history.past.push(captureSnapshot());
    if (history.past.length > MAX_HISTORY) history.past.shift();
    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
    lazyAudioPromisesRef.current.clear();
    applySnapshot(next);
    setSelectedPads([]);
    setDetailedPadNumber(null);
    setIsGroupMatrixOpen(false);
    setHistoryState({ canUndo: true, canRedo: history.future.length > 0 });
    showToast(tr('toast.redo'), 'info');
  }, [applySnapshot, captureSnapshot]);

  const hydrateLazySample = useCallback(
    async (bank: BankId, pad: number, sample: PadSample): Promise<PadSample> => {
      if (sample.audioBuffer) return sample;
      const isMk2 = sample.sourceFormat === 'mk2-smp' && !!sample.sourceFile;
      const is555 = sample.sourceFormat === 'sp555-spd' && !!sample.sourceFiles;
      if (!isMk2 && !is555) return sample;

      const existing = lazyAudioPromisesRef.current.get(sample.id);
      if (existing) return existing;

      const job = (async () => {
        const ctx = audioEngine.getAudioContext();
        const chunked = isIOSPhoneHost();
        const decodeMk2 = async () => {
          const file = sample.sourceFile!;
          try {
            return await decodeMk2SmpToAudioBuffer(file, ctx, { chunked });
          } catch (err) {
            if (!chunked) throw err;
            // The Blob sliced out of the project ZIP can be invalidated by
            // WebKit mid-session (NotFoundError). Decode the durable copy.
            const bytes = await getSampleBytes(sampleStoreKey(file.name, file.size));
            if (!bytes) throw err;
            const copy = new File([bytes], file.name, { type: 'application/octet-stream' });
            return await decodeMk2SmpToAudioBuffer(copy, ctx, { chunked: true });
          }
        };
        const decode = () =>
          is555
            ? decodeSp555SourceToAudioBuffer(
                sample.sourceFiles!,
                sample.sourceSampleLen ?? Math.round(sample.duration * 44100),
                ctx
              )
            : decodeMk2();
        let buffer: AudioBuffer;
        try {
          buffer = await decode();
        } catch (firstError) {
          if (!chunked) throw firstError;
          // iPhone: the audio context can still be suspended, and a blob read
          // can fail transiently under memory pressure. Resume and retry once.
          try { await ctx.resume(); } catch { /* ignore */ }
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          buffer = await decode();
        }
        const updated: PadSample = {
          ...sample,
          audioBuffer: buffer,
          duration: buffer.length / buffer.sampleRate,
          channels: buffer.numberOfChannels >= 2 ? 2 : 1,
          sampleRate: buffer.sampleRate,
          sizeBytes: is555 ? sample.sizeBytes : sample.sourceFile!.size,
          waveform: audioEngine.extractWaveform(buffer, 40),
          waveformPeaks: audioEngine.extractWaveformPeaks(buffer),
          updatedAt: Date.now(),
        };
        setBanks((prev) => {
          const current = prev[bank]?.[pad];
          if (!current || current.id !== sample.id) return prev;
          return { ...prev, [bank]: { ...prev[bank], [pad]: updated } };
        }, { history: false });
        return updated;
      })();

      // A Blob read can hang after the iPhone wakes (WebKit bug): never leave
      // the pad waiting forever, and never cache a stuck promise.
      let timer: number | undefined;
      const timeout = new Promise<PadSample>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Hydration timeout')), 8000);
      });
      const guarded = (async () => {
        try {
          return await Promise.race([job, timeout]);
        } finally {
          window.clearTimeout(timer);
          lazyAudioPromisesRef.current.delete(sample.id);
        }
      })();
      lazyAudioPromisesRef.current.set(sample.id, guarded);
      return guarded;
    },
    []
  );

  /**
   * Resolve playable audio for host-side analysis (BPM, key) after a session
   * reload. Restored projects keep their audio as a Blob or base64 WAV and
   * may have no AudioBuffer yet, so decoding it here avoids a false
   * "audio unavailable" on DETECT BPM / DETECT KEY.
   */
  // Pre-decode the visible bank in the background so the first tap on a pad is
  // immediate. Covers every card source (MK2 .SMP, SP-555 .SPD, WAV blobs):
  // bounded to ~48 MB of source audio so a 2.7 GB project never decodes whole
  // on a tablet.
  // Decoded-buffer LRU: long sessions on a 2.7 GB project used to keep every
  // played sample in RAM. Buffers are dropped (not the sample itself) and the
  // lazy loader re-decodes them on the next hit.
  const decodedLruRef = useRef<{ order: string[]; bytes: Map<string, number> }>({
    order: [],
    bytes: new Map(),
  });
  const decodedBudget = () =>
    (isIOSPhoneHost() ? 64 : isNativeFileHost() ? 256 : 512) * 1024 * 1024;
  const noteDecodedBuffer = useCallback(
    (key: string, buffer?: AudioBuffer | null) => {
      if (!buffer) return;
      const bytes = buffer.length * buffer.numberOfChannels * 4;
      const lru = decodedLruRef.current;
      lru.bytes.set(key, bytes);
      lru.order = [key, ...lru.order.filter((k) => k !== key)];
      let total = 0;
      for (const value of lru.bytes.values()) total += value;
      const budget = decodedBudget();
      if (total <= budget) return;
      const keep = new Set(playingKeysRef.current);
      const evicted: string[] = [];
      while (total > budget * 0.75 && lru.order.length > 0) {
        const candidate = [...lru.order].reverse().find((k) => !keep.has(k));
        if (!candidate) break;
        const size = lru.bytes.get(candidate) ?? 0;
        lru.bytes.delete(candidate);
        lru.order = lru.order.filter((k) => k !== candidate);
        evicted.push(candidate);
        total -= size;
      }
      if (evicted.length === 0) return;
      const drop = new Set(evicted);
      setBanks((prev) => {
        let changed = false;
        const next: typeof prev = { ...prev };
        for (const bank of ALL_BANK_IDS) {
          const pads = prev[bank];
          if (!pads) continue;
          let bankCopy: typeof pads | null = null;
          for (let pad = 1; pad <= 16; pad++) {
            const sample = pads[pad];
            if (!sample?.audioBuffer) continue;
            if (!drop.has(padPlaybackKey(bank, pad))) continue;
            bankCopy = bankCopy ?? { ...pads };
            bankCopy[pad] = { ...sample, audioBuffer: undefined };
            changed = true;
          }
          if (bankCopy) next[bank] = bankCopy;
        }
        return changed ? next : prev;
      }, { history: false });
    },
    [setBanks]
  );

  const predecodeBusyRef = useRef(false);
  const predecodedRef = useRef<Set<string>>(new Set());
  const predecodeBytesRef = useRef(0);
  useEffect(() => {
    predecodeBytesRef.current = 0;
  }, [currentBank]);
  useEffect(() => {
    if (isImporting || isExportRunning || liveProjectLoading) return;
    if (predecodeBusyRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const bank = currentBank;
    predecodeBusyRef.current = true;
    void (async () => {
      const BUDGET = 48 * 1024 * 1024;
      try {
        // A bank change coming from the MK2 should repaint immediately; the
        // pre-decode pass can wait until the follow loop has settled.
        const quietLeft = 2500 - (Date.now() - lastHardwareBankChangeRef.current);
        await new Promise((resolve) => setTimeout(resolve, Math.max(1200, quietLeft)));
        for (let pad = 1; pad <= 16; pad++) {
          if (predecodeBytesRef.current >= BUDGET) break;
          const sample = banks[bank]?.[pad];
          if (!sample || sample.audioBuffer) continue;
          if (predecodedRef.current.has(sample.id)) continue;
          const native =
            (sample.sourceFormat === 'mk2-smp' && !!sample.sourceFile) ||
            (sample.sourceFormat === 'sp555-spd' && !!sample.sourceFiles);
          const wav = sample.wavBlob ?? (sample.wavBase64 ? base64ToBlob(sample.wavBase64) : null);
          if (!native && !wav) continue;
          const size = native
            ? sample.sizeBytes || sample.sourceFile?.size || sample.sourceFiles?.left.size || 0
            : wav?.size || 0;
          if (size <= 0 || predecodeBytesRef.current + size > BUDGET) continue;
          predecodeBytesRef.current += size;
          try {
            if (native) {
              const updated = await hydrateLazySample(bank, pad, sample);
              if (updated.audioBuffer) {
                void audioEngine.stageNativeBuffer(
                  padPlaybackKey(bank, pad),
                  updated.audioBuffer
                );
              }
            } else if (wav) {
              const buffer = await audioEngine
                .getAudioContext()
                .decodeAudioData(await wav.arrayBuffer());
              setBanks((prev) => {
                const current = prev[bank]?.[pad];
                if (!current || current.id !== sample.id) return prev;
                return {
                  ...prev,
                  [bank]: {
                    ...prev[bank],
                    [pad]: {
                      ...current,
                      audioBuffer: buffer,
                      duration: buffer.length / buffer.sampleRate,
                      channels: buffer.numberOfChannels >= 2 ? 2 : 1,
                      sampleRate: buffer.sampleRate,
                      updatedAt: Date.now(),
                    },
                  },
                };
              }, { history: false });
              void audioEngine.stageNativeBuffer(padPlaybackKey(bank, pad), buffer);
            }
          } catch {
            /* one bad sample must not stop the pass */
          }
          predecodedRef.current.add(sample.id);
        }
      } finally {
        predecodeBusyRef.current = false;
      }
    })();
  }, [
    banks,
    currentBank,
    isImporting,
    isExportRunning,
    liveProjectLoading,
    hydrateLazySample,
    setBanks,
  ]);

  const resolveSampleAudioBuffer = useCallback(
    async (bank: BankId, pad: number, sample: PadSample): Promise<AudioBuffer | null> => {
      let hydrated = sample;
      if (!hydrated.audioBuffer) {
        hydrated = await hydrateLazySample(bank, pad, hydrated);
      }
      if (!hydrated.audioBuffer) {
        const blob =
          hydrated.wavBlob ??
          (hydrated.wavBase64 ? base64ToBlob(hydrated.wavBase64) : null);
        if (blob) {
          const buf = await audioEngine
            .getAudioContext()
            .decodeAudioData(await blob.arrayBuffer());
          hydrated = {
            ...hydrated,
            audioBuffer: buf,
            duration: buf.length / buf.sampleRate,
            channels: buf.numberOfChannels >= 2 ? 2 : 1,
            sampleRate: buf.sampleRate,
          };
        }
      }
      return hydrated.audioBuffer ?? null;
    },
    [hydrateLazySample]
  );

  // Drag a pad out to the Finder or a DAW: encode the sample as WAV and let the
  // main process start a native drag. Nothing is written to the project or card.
  const handleDragPadOut = useCallback(
    async (bank: BankId, padNumber: number, sample: PadSample | null) => {
      if (!sample) return;
      const bridge = mk2Bridge();
      if (!bridge?.startFileDrag) return;
      try {
        const buffer = await resolveSampleAudioBuffer(bank, padNumber, sample);
        if (!buffer) {
          showToast(tr('toast.dragOutNoAudio'), 'warn');
          return;
        }
        const wav = audioBufferToWavArrayBuffer(buffer);
        const base =
          (sample.name || `pad-${padNumber}`).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'sample';
        const name = /\.wav$/i.test(base) ? base : `${base}.wav`;
        const res = await bridge.startFileDrag({ name, bytes: new Uint8Array(wav) });
        if (!res.ok) showToast(res.message || tr('toast.dragOutFailed'), 'warn');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'warn');
      }
    },
    [resolveSampleAudioBuffer, showToast, tr]
  );

  // Sync theme with HTML root class
  useEffect(() => {
    document.title = 'SP Architect';
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Restore the saved master volume on the first render (audioEngine otherwise
  // keeps its own default until the next slider move).
  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  // Persist UI preferences. Small debounce avoids a localStorage write on every
  // keystroke in the set-name field. Audio/pads are intentionally NOT stored
  // Keep OS playback on the device the user picked. Windows moves its default
  // output to the MK2 as soon as it is plugged in, which is why this exists.
  useEffect(() => {
    void audioEngine.setOutputDevice(audioOutputId);
  }, [audioOutputId]);

  // iPadOS keeps an AudioContext suspended until a real gesture. Resuming it on
  // the first touch removes a wake-up delay from the first pad hit; coming back
  // from the Files share sheet can also leave it suspended.
  useEffect(() => {
    const resume = () => {
      void audioEngine.getAudioContext().resume().catch(() => {});
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') resume();
    };
    window.addEventListener('pointerdown', resume, { passive: true });
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // here: projects remain explicit .spa/.spset files.
  useEffect(() => {
    const id = window.setTimeout(() => {
      savePreferences({
        targetDevice,
        language,
        theme,
        currentBank,
        setName,
        setView,
        volume,
        skins,
        midiInputId,
        midiOutputId,
        midiHwToApp,
        midiAppToHw,
        midiPoly,
        mk2AutoBpm,
        bpmRange,
        fadeMs,
        audioOutputId,
        padInfo,
        padInfoTablet,
      });
    }, 180);
    return () => window.clearTimeout(id);
  }, [targetDevice, language, theme, currentBank, setName, setView, volume, skins, midiInputId, midiOutputId, midiHwToApp, midiAppToHw, midiPoly, mk2AutoBpm, bpmRange, fadeMs, audioOutputId, padInfo, padInfoTablet]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleSetNameChange = (name: string) => {
    if (name === setNameRef.current) return;
    scheduleHistory();
    setNameRef.current = name;
    setSetName(name);
  };

  const handleSkinChange = (skin: SkinPreference | null) => {
    const next = { ...skins };
    if (skin) next[targetDevice] = skin;
    else delete next[targetDevice];
    setSkins(next);
    const saved = savePreferences({
      targetDevice,
      language,
      theme,
      currentBank,
      setName,
      setView,
      volume,
      skins: next,
    });
    if (!saved) {
      showToast(tr('toast.skinStorageFull'), 'warn');
    }
  };

  // Unlock audio on first user touch/click anywhere
  useEffect(() => {
    const handleFirstUserGesture = () => {
      audioEngine.unlock().catch(() => {});
    };
    window.addEventListener('pointerdown', handleFirstUserGesture, { once: true });
    window.addEventListener('keydown', handleFirstUserGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstUserGesture);
      window.removeEventListener('keydown', handleFirstUserGesture);
    };
  }, []);

  // Keep volume synced with AudioEngine
  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    audioEngine.setVolume(vol);
  };

  // Background tempo detection for cards/projects that carry no BPM: one pad
  // per tick, so loading a 150-pad card never freezes the interface. Pads that
  // already have a tempo (from the card, the machine or a previous scan) are
  // left untouched.
  const bpmScanDoneRef = useRef<Set<string>>(new Set());
  const bpmScanBusyRef = useRef(false);
  useEffect(() => {
    if (targetDevice === 'SP-303' || bpmScanBusyRef.current) return;
    // Never compete with the MK2 two-way sync: a tempo scan is expensive and
    // made LIVE pad edits feel slow.
    if (mk2ModeRef.current === 'live' || document.hidden) return;
    const pending: Array<{ bank: BankId; pad: number; sample: PadSample }> = [];
    for (const bank of ALL_BANK_IDS) {
      for (const [padStr, sample] of Object.entries(banks[bank] || {})) {
        if (!sample) continue;
        if (bpmScanDoneRef.current.has(sample.id)) continue;
        const known =
          targetDevice === 'SP-404_MK2'
            ? (sample.mk2?.bpm ?? 0) > 0
            : targetDevice === 'SP-404_SX_A'
              ? (sample.sx?.tempo ?? 0) > 0
              : targetDevice === 'SP-555'
                ? (sample.sp555?.tempo ?? 0) > 0
                : (sample.og?.tempo ?? 0) > 0;
        if (known) {
          bpmScanDoneRef.current.add(sample.id);
          continue;
        }
        pending.push({ bank, pad: Number(padStr), sample });
      }
    }
    if (pending.length === 0) return;
    bpmScanBusyRef.current = true;
    const { bank, pad, sample } = pending[0];
    // One pad at a time, and never right after a bank change from the machine:
    // `analyzeBpm` is synchronous and used to make the LOCAL bank switch wait.
    const quietLeft = 2000 - (Date.now() - lastHardwareBankChangeRef.current);
    const delay = Math.max(200, quietLeft + 120);
    const timer = window.setTimeout(async () => {
      // Lazy sources (MK2 .SMP, SP-555 .SPD) and cards that only kept a WAV
      // blob have no decoded buffer yet: decode just this pad, then analyse.
      let buffer = sample.audioBuffer;
      if (!buffer) {
        try {
          if (sample.sourceFormat === 'mk2-smp' || sample.sourceFormat === 'sp555-spd') {
            const hydrated = await hydrateLazySample(bank, pad, sample);
            buffer = hydrated.audioBuffer;
          } else if (sample.wavBlob) {
            const ctx = audioEngine.getAudioContext();
            buffer = await ctx.decodeAudioData(await sample.wavBlob.arrayBuffer());
          } else if (sample.sourceFile) {
            const ctx = audioEngine.getAudioContext();
            buffer = await ctx.decodeAudioData(await sample.sourceFile.arrayBuffer());
          }
        } catch {
          buffer = undefined;
        }
      }
      let bpm = 0;
      try {
        bpm = buffer ? analyzeBpm(buffer) ?? 0 : 0;
      } catch {
        bpm = 0;
      }
      bpmScanDoneRef.current.add(sample.id);
      bpmScanBusyRef.current = false;
      if (bpm <= 0) return;
      setBanks((prev) => {
        const cur = prev[bank]?.[pad];
        if (!cur || cur.id !== sample.id) return prev;
        const next: PadSample = { ...cur, updatedAt: Date.now() };
        if (targetDevice === 'SP-404_MK2') {
          next.mk2 = { ...DEFAULT_MK2_PAD_PARAMS, ...cur.mk2, bpm: Math.round(bpm * 100) };
        } else if (targetDevice === 'SP-404_SX_A') {
          next.sx = { ...DEFAULT_SX_PAD_PARAMS, ...cur.sx, tempo: bpm, tempoMode: 2 };
        } else if (targetDevice === 'SP-555') {
          next.sp555 = { ...DEFAULT_SP555_PAD_PARAMS, ...cur.sp555, tempo: bpm, tempoMode: 2 };
        } else if (targetDevice === 'SP-404_OG') {
          next.og = { ...DEFAULT_OG_PAD_PARAMS, ...cur.og, tempo: bpm, tempoMode: 2 };
        }
        return { ...prev, [bank]: { ...prev[bank], [pad]: next } };
      }, { history: false });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      // The effect re-runs on every banks change: release the lock, otherwise
      // the first cancellation would freeze the scan for the rest of the session.
      bpmScanBusyRef.current = false;
    };
  }, [banks, targetDevice, setBanks, hydrateLazySample]);

  const countAllSamples = useCallback((): number => {
    let count = 0;
    for (const bank of ALL_BANK_IDS) {
      for (const sample of Object.values(banks[bank] || {})) {
        if (sample) count++;
      }
    }
    return count;
  }, [banks]);

  // Apply a sampler-family change: the new machine starts empty and on its
  // first available bank (A for SX/MK2, C for OG/505/555, etc.). Audio and
  // bank defaults are deliberately never carried across devices.
  const applyDeviceChange = (newDev: DeviceId, silent = false) => {
    const newProfile = DEVICE_PROFILES[newDev];
    if (!newProfile) return;

    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
    lazyAudioPromisesRef.current.clear();

    setPendingDevice(null);
    setTargetDevice(newDev);
    // Choosing the MK2 module is an explicit action: open the vendor link so
    // LOCAL keeps bank/pad sync. A restored project (silent) does not.
    if (newDev === 'SP-404_MK2' && MK2_USB_AVAILABLE && !silent) {
      // Never let a serial/USB failure take the whole app down when the user
      // just switches module: report it and keep the project usable.
      void ensureMk2Connection().catch((err) => {
        console.error('[mk2] connect after device change failed', err);
      });
    }
    clearHistory();
    setBanks(createEmptyBanks(), { history: false });
    setMk2BankDefaults(defaultMk2BankDefaults());
    setSxBankDefaults(defaultSxBankDefaults());
    setOgBankDefaults(defaultOgBankDefaults());
    setSp303BankDefaults(defaultSp303BankDefaults());
    setSp555BankDefaults(defaultSp555BankDefaults());
    setSelectedPads([]);
    setIsEditMode(false);
    setSetView('bank');
    setFilterQuery('');
    setDetailedPadNumber(null);
    setIsGroupMatrixOpen(false);

    const firstBank = firstBankForDevice(newDev);
    setCurrentBank(firstBank);
    setLedText(`${firstBank}.01`);
    setLedSubtext(newProfile.name);
    if (!silent) {
      showToast(
        tr('toast.deviceSwitched', {
          device: newProfile.fullName,
          pads: newProfile.padCount,
          rate: newProfile.sampleRate === 31250 ? '31.25 kHz Lo-Fi' : `${newProfile.sampleRate / 1000} kHz`,
        }),
        'info'
      );
    }
  };

  // Handle device switching. If the set has audio, ask before clearing it:
  // samples must not leak from an OG/303/SX project into an MK2 project.
  const handleSelectDevice = (newDev: DeviceId) => {
    if (newDev === targetDevice) return;
    if (!DEVICE_PROFILES[newDev]) return;
    if (countAllSamples() > 0) {
      setPendingDevice(newDev);
      return;
    }
    applyDeviceChange(newDev);
  };

  // Calculate total sample count for active device
  const calculateTotalSamples = useCallback((): number => {
    let count = 0;
    for (const b of currentProfile.banks) {
      const bankPads = banks[b] || {};
      for (let p = 1; p <= currentProfile.padCount; p++) {
        if (bankPads[p]) count++;
      }
    }
    return count;
  }, [banks, currentProfile]);

  const totalCapacity = currentProfile.banks.length * currentProfile.padCount;

  // Dynamic storage memory usage calculation based on device specs
  const storageInfo = useMemo(() => {
    return calculateDeviceStorageInfo(banks, currentProfile, { cardAware: isIOSHost() });
  }, [banks, currentProfile]);

  // iPhone waveform bar: the pad that is playing, or the last one triggered.
  const waveTarget = useMemo(() => {
    const keys = [...playingKeys];
    if (keys.length > 0) return parsePadPlaybackKey(keys[keys.length - 1]);
    return lastPlayedPad;
  }, [playingKeys, lastPlayedPad]);
  const waveSample = waveTarget ? banks[waveTarget.bank]?.[waveTarget.pad] ?? null : null;
  const waveBpm = (() => {
    if (!waveSample) return null;
    const raw =
      targetDevice === 'SP-404_MK2'
        ? waveSample.mk2?.bpm
        : targetDevice === 'SP-404_SX_A'
        ? waveSample.sx?.tempo
        : targetDevice === 'SP-404_OG'
        ? waveSample.og?.tempo
        : targetDevice === 'SP-555'
        ? waveSample.sp555?.tempo
        : null;
    if (!raw) return null;
    return targetDevice === 'SP-404_MK2' ? raw / 100 : raw;
  })();
  const waveReverse = (() => {
    if (!waveSample) return false;
    if (targetDevice === 'SP-404_MK2') return !!waveSample.mk2?.reverse;
    if (targetDevice === 'SP-404_SX_A') return !!waveSample.sx?.reverse;
    if (targetDevice === 'SP-404_OG') return !!waveSample.og?.reverse;
    if (targetDevice === 'SP-303') return !!waveSample.sp303?.reverse;
    if (targetDevice === 'SP-555') return !!waveSample.sp555?.reverse;
    return false;
  })();
  const waveKey = waveTarget ? padPlaybackKey(waveTarget.bank, waveTarget.pad) : null;
  const waveIsPlaying = waveKey ? playingKeys.has(waveKey) : false;
  const waveTick = waveKey ? padPlaybackTicks[waveKey] ?? 0 : 0;
  // One source of truth for the playing pad: the waveform bar and Pad Options
  // both receive this value, so their playheads cannot drift apart.
  const sharedPlayhead = usePlayhead(
    isIOSHost() ? waveKey : null,
    waveIsPlaying,
    waveSample?.duration ?? 0,
    waveTick
  );

  // Update LED text when changing bank
  useEffect(() => {
    setLedText(`${currentBank}.01`);
    setLedSubtext(`BANK ${currentBank}`);
    setSelectedPads([]);
  }, [currentBank]);

  mediaInfoRef.current = { banks, setName, label: currentProfile.shortLabel };

  const markPadPlaying = useCallback((bank: BankId, pad: number) => {
    const next = new Set(playingKeysRef.current);
    // Re-inserting an existing key moves it to the end (last-played order).
    next.delete(padPlaybackKey(bank, pad));
    next.add(padPlaybackKey(bank, pad));
    playingKeysRef.current = next;
    setPlayingKeys(next);
    if (isIOSHost() && typeof navigator !== 'undefined') {
      const info = mediaInfoRef.current;
      const sample = info.banks?.[bank]?.[pad];
      const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
      const sampleTitle = (sample?.name || `Pad ${bank}-${pad}`).trim();
      const album = [info.setName, `${bank}${pad}`].filter(Boolean).join(' · ');
      if (ms && typeof MediaMetadata !== 'undefined') {
        try {
          ms.metadata = new MediaMetadata({
            title: sampleTitle,
            artist: 'SP Architect',
            album,
            artwork: [
              { src: 'apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
            ],
          });
          ms.playbackState = 'playing';
        } catch {
          /* ignore */
        }
      }
      // Native Now Playing info overrides WKWebView's capacitor://localhost
      // host in the Dynamic Island / Lock Screen widget on iPhone and iPad.
      try {
        void nativeAudio()
          ?.setNowPlaying?.({ title: sampleTitle, artist: 'SP Architect', album })
          .catch(() => {});
      } catch {
        /* plugin absent */
      }
    }
    const key = padPlaybackKey(bank, pad);
    setPadPlaybackTicks((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
    setLastPlayedPad({ bank, pad });
  }, []);

  const markPadStopped = useCallback((bank: BankId, pad: number) => {
    const next = new Set(playingKeysRef.current);
    next.delete(padPlaybackKey(bank, pad));
    playingKeysRef.current = next;
    setPlayingKeys(next);
    if (isIOSHost() && next.size === 0) {
      try {
        const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
        if (ms) ms.playbackState = 'none';
        void nativeAudio()?.clearNowPlaying?.().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }, []);

  // Stop one pad (poly preview) or all pads when no pad number is given.
  const handleStopPad = useCallback((padNumber?: number, bank: BankId = currentBank) => {
    if (padNumber !== undefined) {
      audioEngine.stop(padPlaybackKey(bank, padNumber));
      markPadStopped(bank, padNumber);
      setLedText(`${bank}.${String(padNumber).padStart(2, '0')}`);
      const remaining = Array.from(playingKeysRef.current);
      if (remaining.length > 0) {
        const last = parsePadPlaybackKey(remaining[remaining.length - 1]);
        setLedText(`${last.bank}.${String(last.pad).padStart(2, '0')}`);
        setLedSubtext(remaining.length > 1 ? `POLY ${remaining.length}` : 'PLAY');
      } else {
        setLedSubtext('STOP');
      }
      return;
    }
    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
    setLedSubtext('STOP');
  }, [currentBank, markPadStopped]);

  // MK2 link/mute groups apply to live MIDI playback, not only to export.
  // Link groups start up to four pads together; mute groups stop the previous
  // pad in the same group. Scanning is bank-wide, like the hardware.
  const mk2GroupTargets = useCallback(
    (bank: BankId, padNumber: number): { bank: BankId; pad: number }[] => {
      const sample = banks[bank]?.[padNumber];
      const group = sample?.mk2?.linkGroup ?? 0;
      if (!group) return [{ bank, pad: padNumber }];
      const targets: { bank: BankId; pad: number }[] = [];
      for (const b of ALL_BANK_IDS) {
        const pads = banks[b];
        if (!pads) continue;
        for (let p = 1; p <= 16; p++) {
          if (pads[p]?.mk2?.linkGroup === group) targets.push({ bank: b, pad: p });
        }
      }
      return targets.length > 0 ? targets : [{ bank, pad: padNumber }];
    },
    [banks]
  );

  const stopMk2MuteGroup = useCallback(
    (bank: BankId, padNumber: number, keep: Set<string>) => {
      const mute = banks[bank]?.[padNumber]?.mk2?.muteGroup ?? 0;
      if (!mute) return;
      const stopped: { bank: BankId; pad: number }[] = [];
      for (const key of Array.from(playingKeysRef.current)) {
        if (keep.has(key)) continue;
        const parsed = parsePadPlaybackKey(key);
        const other = banks[parsed.bank]?.[parsed.pad];
        if (other?.mk2?.muteGroup === mute) {
          audioEngine.stop(key);
          stopped.push(parsed);
        }
      }
      for (const p of stopped) markPadStopped(p.bank, p.pad);
    },
    [banks, markPadStopped]
  );

  // Importing new audio should never leave a previous preview/loop running
  // under the file picker or conversion. This only touches playback state.
  const stopPlaybackForImport = useCallback(() => {
    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
  }, []);

  // Apply the MK2 pad parameters to the app's own playback. In LOCAL mode
  // the MK2 is a controller: a local pad with PITCH -2 is heard at -2 in the
  // app instead of showing a value that only exists on paper.
  const mk2PlaybackParams = (sample: PadSample, bankTempo: number) => {
    if (targetDevice !== 'SP-404_MK2') return null;
    const p = { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2 };
    const semis = Math.max(-24, Math.min(24, p.pitch + p.fine / 100));
    // BPM SYNC: the machine plays the sample at the bank tempo, changing its
    // speed (and therefore its pitch). The app used to ignore it, so a synced
    // pad sounded at its original tempo while the machine followed the tempo.
    const storedBpm = p.bpm > 0 ? p.bpm / 100 : 0;
    const synced =
      p.bpmSync && storedBpm > 0 && bankTempo > 0
        ? Math.max(0.25, Math.min(4, bankTempo / storedBpm))
        : 1;
    return {
      playbackRate: Math.pow(2, semis / 12) * synced,
      volumeScale: Math.max(0, Math.min(1, p.volume / 127)),
      pan: Math.max(-1, Math.min(1, (p.pan - 64) / 51)),
    };
  };

  /** Pads a pad-level GATE/LOOP/REVERSE tap applies to. */
  const padFlagTargets = (): number[] => {
    if (isEditMode && selectedPads.length > 0) return selectedPads;
    const last = lastPlayedPad;
    if (last && last.bank === currentBank) return [last.pad];
    return [];
  };

  const readPadFlag = (pad: number, flag: 'gate' | 'loop' | 'reverse'): boolean => {
    const sample = banks[currentBank]?.[pad];
    if (!sample) return false;
    if (targetDevice === 'SP-404_MK2') return !!(sample.mk2?.[flag]);
    if (targetDevice === 'SP-404_SX_A') return !!(sample.sx?.[flag]);
    if (targetDevice === 'SP-404_OG') return !!(sample.og?.[flag]);
    if (targetDevice === 'SP-303') return !!(sample.sp303?.[flag]);
    if (targetDevice === 'SP-555') return !!(sample.sp555?.[flag]);
    return false;
  };

  const padFlagState = (flag: 'gate' | 'loop' | 'reverse'): 'on' | 'off' | 'mixed' | null => {
    const targets = padFlagTargets();
    if (targets.length === 0) return null;
    const values = targets.map((pad) => readPadFlag(pad, flag));
    if (values.every(Boolean)) return 'on';
    if (values.every((v) => !v)) return 'off';
    return 'mixed';
  };

  const togglePadFlag = (flag: 'gate' | 'loop' | 'reverse') => {
    const targets = padFlagTargets();
    if (targets.length === 0) return;
    const next = !targets.every((pad) => readPadFlag(pad, flag));
    scheduleHistory();
    setBanks((prev) => {
      const bankCopy = { ...(prev[currentBank] || {}) };
      for (const pad of targets) {
        const sample = bankCopy[pad];
        if (!sample) continue;
        if (targetDevice === 'SP-404_MK2') {
          bankCopy[pad] = {
            ...sample,
            mk2: { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, [flag]: next,
              ...(flag === 'loop' ? { pingPong: false } : {}) },
          };
        } else if (targetDevice === 'SP-404_SX_A') {
          bankCopy[pad] = { ...sample, sx: { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, [flag]: next } };
        } else if (targetDevice === 'SP-404_OG') {
          bankCopy[pad] = { ...sample, og: { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, [flag]: next } };
        } else if (targetDevice === 'SP-303') {
          bankCopy[pad] = { ...sample, sp303: { ...DEFAULT_SP303_PAD_PARAMS, ...sample.sp303, [flag]: next } };
        } else if (targetDevice === 'SP-555') {
          bankCopy[pad] = { ...sample, sp555: { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, [flag]: next } };
        }
      }
      return { ...prev, [currentBank]: bankCopy };
    });
    if (flag === 'gate' && next) {
      // GATE means "sound only while held": turning it ON on a pad that is
      // already sounding must stop it now.
      for (const pad of targets) {
        const key = padPlaybackKey(currentBank, pad);
        if (!playingKeysRef.current.has(key)) continue;
        audioEngine.stop(key);
        markPadStopped(currentBank, pad);
      }
    }
    // Only REVERSE needs a restart: the buffer is pre-rendered. GATE/LOOP are
    // read live by the engine and must not restart the sample.
    if (flag !== 'reverse') return;
    for (const pad of targets) {
      if (!playingKeysRef.current.has(padPlaybackKey(currentBank, pad))) continue;
      audioEngine.stop(padPlaybackKey(currentBank, pad));
      markPadStopped(currentBank, pad);
      window.setTimeout(() => {
        void handlePlayPadRef.current?.(pad);
      }, 90);
    }
  };

  // Play a sample on pad (instant and resilient audio playback).
  // Preview honors the pad's loop/reverse flags (SX/A + MK2) unless overridden.
  const handleMidiPadRef = useRef<
    | ((
        bank: BankId,
        padNumber: number,
        velocity?: number,
        options?: { skipGroups?: boolean; skipMute?: boolean }
      ) => Promise<void>)
    | null
  >(null);

  const handlePlayPad = useCallback(
    async (padNumber: number, loop = false, reverseOverride?: boolean) => {
      // App -> HW routing: trigger the hardware pad instead of local preview
      if (midiAppToHw && midiEngine.triggerPad(currentBank, padNumber, midiFixedVelocityRef.current)) {
        setLedText(`${currentBank}.${String(padNumber).padStart(2, '0')}`);
        setLedSubtext('MIDI');
        // Explain why the app itself stays silent in this mode.
        if (Date.now() - routedHintRef.current > 5000) {
          routedHintRef.current = Date.now();
          showToast(tr('toast.routedToMk2'), 'info');
        }
        return;
      }
      let sample = banks[currentBank]?.[padNumber];
      if (!sample) return;

      // A metadata-only MK2 pad (saved without embedded audio) cannot
      // play until the original PADCONF/SMPL folder is re-imported.
      if (
        !sample.audioBuffer &&
        !sample.wavBlob &&
        !sample.wavBase64 &&
        sample.mk2 &&
        !sample.sourceFile
      ) {
        setLedSubtext('NO AUDIO');
        showToast(tr('toast.mk2NoAudio'), 'warn');
        return;
      }

      // Large MK2 projects keep the .SMP on disk until the first preview.
      if (
        !sample.audioBuffer &&
        (sample.sourceFormat === 'mk2-smp' || sample.sourceFormat === 'sp555-spd')
      ) {
        setLedText(`${currentBank}.${String(padNumber).padStart(2, '0')}`);
        setLedSubtext('LOAD');
        try {
          sample = await hydrateLazySample(currentBank, padNumber, sample);
        } catch (err) {
          console.error('Native lazy decode error:', err);
          // On iPhone, surface the browser error name too: it tells a memory
          // failure (RangeError) from a lost file handle (NotReadableError).
          let reason = '';
          if (isIOSPhoneHost()) {
            const detail = err instanceof Error
              ? `${err.name}${err.message ? `: ${err.message.slice(0, 60)}` : ''}`
              : typeof err;
            const size = sample.sourceFile
              ? `${(sample.sourceFile.size / 1048576).toFixed(1)} MB`
              : '';
            reason = ` (${detail}${size ? ` · ${size}` : ''})`;
          }
          showToast(`${tr('toast.smpLoadFailed', { name: sample.name })}${reason}`, 'warn');
          setLedSubtext('ERR');
          return;
        }
      }

      if (isIOSHost()) {
        // A Web Audio context only produces sound once AVAudioSession is
        // active. HTMLAudio activates it implicitly, Web Audio does not: this
        // is why some pads were silent while others played. Activate the
        // session (rebuilding the engine after a long pause) and wait for it,
        // with hard ceilings so a stuck iOS call can never block the tap.
        const race = <T,>(promise: Promise<T>, ms: number) =>
          Promise.race([promise, new Promise<void>((resolve) => window.setTimeout(resolve, ms))]);
        const idle = Date.now() - lastGateRef.current > 5000;
        lastGateRef.current = Date.now();
        try {
          await race(nativeAudio()?.wake?.({ force: idle }) ?? Promise.resolve(), 500);
        } catch {
          /* plugin absent */
        }
        try {
          const ctx = audioEngine.getAudioContext();
          if (ctx.state !== 'running') await race(ctx.resume().catch(() => {}), 500);
        } catch {
          /* context not ready */
        }
        // iOS: stream through the native player when possible; staging is a
        // no-op after the first tap and must never delay the second one.
        try {
          await race(
            audioEngine.ensureNativeStage(
              padPlaybackKey(currentBank, padNumber),
              sample,
              sample.audioBuffer?.duration ?? sample.duration
            ),
            1200
          );
        } catch {
          /* fall back to the WebView path */
        }
      }
      if (isIOSHost()) {
        // Re-arm the native session first: WKWebView media can stay muted after
        // a screen lock until AVAudioSession is activated again.
        try {
          void nativeAudio()?.wake?.().catch(() => {});
        } catch {
          /* plugin absent */
        }
      }
      if (isIOSPhoneHost()) {
        // Never block playback on resume(): after the screen locks, iOS can
        // leave the promise pending forever, which used to stall the whole tap
        // (no sound, no playhead, no error). HTMLAudio does not need the
        // context anyway.
        try {
          const ctx = audioEngine.getAudioContext();
          if (ctx.state !== 'running') {
            await Promise.race([
              ctx.resume().catch(() => {}),
              new Promise<void>((resolve) => window.setTimeout(resolve, 600)),
            ]);
          }
        } catch {
          /* best effort: the engine retries on its own */
        }
      }
      // Audition mode: mono cuts the previous sound, poly overlaps like hardware.
      if (!midiPolyRef.current) {
        audioEngine.stopAll();
        playingKeysRef.current = new Set();
        setPlayingKeys(new Set());
      }
      // LOCAL: mirror the MK2 mute/link groups on app pad clicks too.
      if (targetDevice === 'SP-404_MK2') {
        const linkTargets = mk2GroupTargets(currentBank, padNumber);
        const keep = new Set(linkTargets.map((target) => padPlaybackKey(target.bank, target.pad)));
        stopMk2MuteGroup(currentBank, padNumber, keep);
        const playLinked = handleMidiPadRef.current;
        if (playLinked) {
          for (const target of linkTargets) {
            if (target.bank === currentBank && target.pad === padNumber) continue;
            void playLinked(target.bank, target.pad, 1, { skipGroups: true, skipMute: true });
          }
        }
      }
      markPadPlaying(currentBank, padNumber);
      noteDecodedBuffer(padPlaybackKey(currentBank, padNumber), sample.audioBuffer);
      setLedText(`${currentBank}.${String(padNumber).padStart(2, '0')}`);
      const ogEffect = resolveOgParams(sample.og, ogBankDefaultsRef.current[currentBank]);
      const sxEffect =
        targetDevice === 'SP-404_SX_A'
          ? resolveSxParams(sample.sx, sxBankDefaultsRef.current[currentBank])
          : null;
      const sp303Effect =
        targetDevice === 'SP-303'
          ? resolveSp303Params(sample.sp303, sp303BankDefaultsRef.current[currentBank])
          : null;
      const sp555Effect =
        targetDevice === 'SP-555'
          ? resolveSp555Params(sample.sp555, sp555BankDefaultsRef.current[currentBank])
          : null;
      const mk2Reverse =
        targetDevice === 'SP-404_MK2' &&
        (reverseOverride ?? sample.mk2?.reverse ?? false);
      const mk2PingPong =
        targetDevice === 'SP-404_MK2' && !!sample.mk2?.pingPong;
      const isReversed =
        mk2Reverse ||
        !!sxEffect?.reverse ||
        ogEffect.reverse ||
        !!sp303Effect?.reverse ||
        !!sp555Effect?.reverse;
      setLedSubtext(isReversed ? 'REV' : 'PLAY');

      const doLoop =
        loop ||
        mk2PingPong ||
        (sample.mk2?.loop ?? mk2BankDefaultsRef.current[currentBank]?.loop ?? false) ||
        !!sxEffect?.loop ||
        ogEffect.loop ||
        !!sp303Effect?.loop ||
        !!sp555Effect?.loop;
      if (isIOSHost() && !sample.audioBuffer && (isReversed || mk2PingPong)) {
        // iOS keeps only the WAV blob after an import: decode on demand when a
        // reversed/ping-pong preview actually needs the buffer.
        const buffer = await resolveSampleAudioBuffer(currentBank, padNumber, sample);
        if (buffer) sample = { ...sample, audioBuffer: buffer };
      }
      if (isIOSHost() && (isReversed || mk2PingPong)) {
        // The staged file is the forward audio: never let it win over a
        // reversed or ping-pong preview.
        audioEngine.dropNativeStage(padPlaybackKey(currentBank, padNumber));
      }
      let playSample: PadSample = sample;
      if (isReversed && sample.audioBuffer) {
        // Bypass the forward wavBlob/wavBase64 or the engine would play those first.
        playSample = {
          ...sample,
          audioBuffer: getReversedBufferRef.current(sample.audioBuffer),
          wavBlob: undefined,
          wavBase64: undefined,
        };
      }
      if (mk2PingPong && playSample.audioBuffer) {
        // The app preview must mirror the machine: forward, then backward.
        playSample = {
          ...playSample,
          audioBuffer: getPingPongBufferRef.current(playSample.audioBuffer),
          wavBlob: undefined,
          wavBase64: undefined,
        };
      }

      try {
        const mk2Play = mk2PlaybackParams(sample, mk2BankDefaultsRef.current[currentBank]?.tempo ?? 120);
        // The machine starts each pad at its START point; the host used to
        // start at 0, which made a tight pattern sound shifted. The offset is
        // in frames of the source sample (PADCONF), converted to seconds.
        const startSeconds =
          !isReversed && !mk2PingPong && sample.mk2Start && sample.sampleRate > 0
            ? sample.mk2Start / (Math.max(1, sample.channels) * 2) / sample.sampleRate
            : 0;
        const loopStartSeconds =
          doLoop && !isReversed && !mk2PingPong && sample.mk2LoopStart && sample.sampleRate > 0
            ? sample.mk2LoopStart / (Math.max(1, sample.channels) * 2) / sample.sampleRate
            : 0;
        audioEngine.play(
          padPlaybackKey(currentBank, padNumber),
          playSample,
          doLoop,
          () => {
            markPadStopped(currentBank, padNumber);
            if (playingKeysRef.current.size === 0) setLedSubtext('IDLE');
          },
          mk2Play?.volumeScale ?? 1,
          // iOS previews must not be forced through Web Audio: that context
          // goes silent after a screen lock while the media element keeps
          // working. Rate/volume still apply; MIDI keeps its Web Audio path.
          false,
          mk2Play?.playbackRate ?? 1,
          mk2Play?.pan ?? 0,
          startSeconds,
          loopStartSeconds
        );
      } catch (err) {
        console.error('Audio playback error:', err);
        if (isIOSPhoneHost()) {
          const name = err instanceof Error ? err.name : typeof err;
          showToast(`Playback failed (${name})`, 'warn');
        }
        markPadStopped(currentBank, padNumber);
        if (playingKeysRef.current.size === 0) setLedSubtext('IDLE');
      }
    },
    [banks, currentBank, midiAppToHw, targetDevice, hydrateLazySample, markPadPlaying, markPadStopped, mk2GroupTargets, stopMk2MuteGroup]
  );

  handlePlayPadRef.current = handlePlayPad;

  mediaStopRef.current = () => {
    audioEngine.stopAll();
    playingKeysRef.current = new Set();
    setPlayingKeys(new Set());
    setLedSubtext('IDLE');
    try {
      const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
      if (ms) ms.playbackState = 'none';
      void nativeAudio()?.clearNowPlaying?.().catch(() => {});
    } catch {
      /* ignore */
    }
  };
  mediaPlayRef.current = () => {
    const last = lastPlayedPad;
    if (!last) return;
    if (last.bank !== currentBank) setCurrentBank(last.bank);
    void handlePlayPad(last.pad, true);
  };

  // Play a pad from any bank (HW -> App MIDI path)
  const handleMidiPad = useCallback(
    async (
      bank: BankId,
      padNumber: number,
      velocity = 1,
      options?: { skipGroups?: boolean; skipMute?: boolean; patternPreview?: boolean }
    ) => {
      let sample = banks[bank]?.[padNumber];
      if (!sample) return;

      const linkGroup = sample.mk2?.linkGroup ?? 0;
      if (!options?.skipGroups && linkGroup > 0) {
        const now = performance.now();
        const last = lastMk2LinkRef.current.get(linkGroup) ?? 0;
        if (now - last < 60) return;
        lastMk2LinkRef.current.set(linkGroup, now);
      }

      if (
        !sample.audioBuffer &&
        !sample.wavBlob &&
        !sample.wavBase64 &&
        sample.mk2 &&
        !sample.sourceFile
      ) {
        setLedSubtext('NO AUDIO');
        showToast(
          tr('toast.mk2AudioNotEmbedded'),
          'warn'
        );
        return;
      }

      if (
        !sample.audioBuffer &&
        (sample.sourceFormat === 'mk2-smp' || sample.sourceFormat === 'sp555-spd')
      ) {
        setLedText(`${bank}.${String(padNumber).padStart(2, '0')}`);
        setLedSubtext('LOAD');
        try {
          sample = await hydrateLazySample(bank, padNumber, sample);
        } catch (err) {
          console.error('Native lazy decode error:', err);
          setLedSubtext('ERR');
          return;
        }
      }

      const linkTargets = options?.skipGroups
        ? [{ bank, pad: padNumber }]
        : mk2GroupTargets(bank, padNumber);

      // Hardware loop behaviour: a LOOP pad toggles on note-on. First press
      // starts the loop, second press stops it, third starts again from the
      // beginning. GATE+LOOP is excluded: GATE already stops on note-off.
      const midiGate = sample.mk2?.gate ?? mk2BankDefaultsRef.current[bank]?.gate ?? false;
      const midiLoop = sample.mk2?.loop ?? mk2BankDefaultsRef.current[bank]?.loop ?? false;
      if (!options?.skipGroups && !options?.patternPreview && midiLoop && !midiGate) {
        const isAnyPlaying = linkTargets.some((t) =>
          playingKeysRef.current.has(padPlaybackKey(t.bank, t.pad))
        );
        if (isAnyPlaying) {
          for (const target of linkTargets) {
            audioEngine.stop(padPlaybackKey(target.bank, target.pad));
            markPadStopped(target.bank, target.pad);
          }
          setLedText(`${bank}.${String(padNumber).padStart(2, '0')}`);
          setLedSubtext('STOP');
          return;
        }
      }

      if (!options?.skipMute) {
        const keep = new Set(linkTargets.map((t) => padPlaybackKey(t.bank, t.pad)));
        stopMk2MuteGroup(bank, padNumber, keep);
      }

      // Start the other linked pads on the same audio clock. Each recursive
      // call skips link/mute expansion so a group cannot re-trigger itself.
      if (!options?.skipGroups && linkTargets.length > 1) {
        for (const target of linkTargets) {
          if (target.bank === bank && target.pad === padNumber) continue;
          void handleMidiPadRef.current!(target.bank, target.pad, velocity, {
            skipGroups: true,
            skipMute: true,
          });
        }
      }

      // A link group is inherently polyphonic; do not let the mono audition
      // setting cut its members before they start.
      if (!options?.patternPreview && !midiPolyRef.current && linkTargets.length <= 1) {
        audioEngine.stopAll();
        playingKeysRef.current = new Set();
        setPlayingKeys(new Set());
      }
      markPadPlaying(bank, padNumber);
      noteDecodedBuffer(padPlaybackKey(bank, padNumber), sample.audioBuffer);
      setLedText(`${bank}.${String(padNumber).padStart(2, '0')}`);
      // Pattern voices are the only ones the machine's silence may cut; a pad
      // the user triggers takes the key over.
      if (options?.patternPreview) {
        patternVoiceKeysRef.current.add(padPlaybackKey(bank, padNumber));
      } else {
        patternVoiceKeysRef.current.delete(padPlaybackKey(bank, padNumber));
      }
      const ogEffectMidi = resolveOgParams(sample.og, ogBankDefaultsRef.current[bank]);
      const sxEffectMidi =
        targetDevice === 'SP-404_SX_A'
          ? resolveSxParams(sample.sx, sxBankDefaultsRef.current[bank])
          : null;
      const sp303EffectMidi =
        targetDevice === 'SP-303'
          ? resolveSp303Params(sample.sp303, sp303BankDefaultsRef.current[bank])
          : null;
      const sp555EffectMidi =
        targetDevice === 'SP-555'
          ? resolveSp555Params(sample.sp555, sp555BankDefaultsRef.current[bank])
          : null;
      const mk2ReverseMidi = targetDevice === 'SP-404_MK2' && (sample.mk2?.reverse ?? false);
      const mk2PingPongMidi =
        targetDevice === 'SP-404_MK2' && !!sample.mk2?.pingPong;
      setLedSubtext(
        mk2ReverseMidi ||
          sxEffectMidi?.reverse ||
          ogEffectMidi.reverse ||
          sp303EffectMidi?.reverse ||
          sp555EffectMidi?.reverse
          ? 'REV'
          : 'MIDI'
      );
      try {
        // A pattern note carries its own velocity (byte 4 of the PTN record).
        // Ignoring it played J13 at full level (2.2x too loud) and saturated the
        // mix; the machine always applies it.
        const scale = options?.patternPreview
          ? Math.max(0, Math.min(1, velocity))
          : midiTouchVelocityRef.current
            ? velocity
            : 1;
        const doLoop =
          mk2PingPongMidi ||
          (sample.mk2?.loop ?? mk2BankDefaultsRef.current[bank]?.loop ?? false) ||
          !!sxEffectMidi?.loop ||
          ogEffectMidi.loop ||
          !!sp303EffectMidi?.loop ||
          !!sp555EffectMidi?.loop;
        const ogEffect = ogEffectMidi;
        let playSample: PadSample = sample;
        if (
          (mk2ReverseMidi ||
            sxEffectMidi?.reverse ||
            ogEffect.reverse ||
            sp303EffectMidi?.reverse ||
            sp555EffectMidi?.reverse) &&
          sample.audioBuffer
        ) {
          playSample = {
            ...sample,
            audioBuffer: getReversedBufferRef.current(sample.audioBuffer),
            wavBlob: undefined,
            wavBase64: undefined,
          };
        }
        if (mk2PingPongMidi && playSample.audioBuffer) {
          playSample = {
            ...playSample,
            audioBuffer: getPingPongBufferRef.current(playSample.audioBuffer),
            wavBlob: undefined,
            wavBase64: undefined,
          };
        }
        const mk2PlayMidi = mk2PlaybackParams(sample, mk2BankDefaultsRef.current[bank]?.tempo ?? 120);
        const reversedMidi =
          mk2ReverseMidi ||
          !!sxEffectMidi?.reverse ||
          ogEffect.reverse ||
          !!sp303EffectMidi?.reverse ||
          !!sp555EffectMidi?.reverse;
        const startSeconds =
          !reversedMidi && !mk2PingPongMidi && sample.mk2Start && sample.sampleRate > 0
            ? sample.mk2Start / (Math.max(1, sample.channels) * 2) / sample.sampleRate
            : 0;
        const loopStartSeconds =
          doLoop &&
          !reversedMidi &&
          !mk2PingPongMidi &&
          sample.mk2LoopStart &&
          sample.sampleRate > 0
            ? sample.mk2LoopStart / (Math.max(1, sample.channels) * 2) / sample.sampleRate
            : 0;
        audioEngine.play(
          padPlaybackKey(bank, padNumber),
          playSample,
          doLoop,
          () => {
            markPadStopped(bank, padNumber);
            if (playingKeysRef.current.size === 0) setLedSubtext('IDLE');
          },
          scale * (mk2PlayMidi?.volumeScale ?? 1),
          // Pattern previews on iOS use the media element: the Web Audio
          // context stops rendering after a screen lock/background trip, and
          // the preview then stayed silent while pads still played.
          isIOSHost() && options?.patternPreview ? false : true,
          mk2PlayMidi?.playbackRate ?? 1,
          mk2PlayMidi?.pan ?? 0,
          startSeconds,
          loopStartSeconds
        );
      } catch (err) {
        console.error('MIDI playback error:', err);
        markPadStopped(bank, padNumber);
        if (playingKeysRef.current.size === 0) setLedSubtext('IDLE');
      }
    },
    [
      banks,
      targetDevice,
      hydrateLazySample,
      markPadPlaying,
      markPadStopped,
      mk2GroupTargets,
      stopMk2MuteGroup,
    ]
  );

  // Subscribe MIDI notes -> app pads (any bank)
  const midiHwToAppRef = useRef(midiHwToApp);
  midiHwToAppRef.current = midiHwToApp;
  machinePatternPlayingRef.current = machinePatternPlaying;
  const midiPolyRef = useRef(midiPoly);
  midiPolyRef.current = midiPoly;
  const mk2BankDefaultsRef = useRef(mk2BankDefaults);
  mk2BankDefaultsRef.current = mk2BankDefaults;
  const sxBankDefaultsRef = useRef(sxBankDefaults);
  sxBankDefaultsRef.current = sxBankDefaults;
  const ogBankDefaultsRef = useRef(ogBankDefaults);
  ogBankDefaultsRef.current = ogBankDefaults;
  const sp303BankDefaultsRef = useRef(sp303BankDefaults);
  sp303BankDefaultsRef.current = sp303BankDefaults;
  const sp555BankDefaultsRef = useRef(sp555BankDefaults);
  sp555BankDefaultsRef.current = sp555BankDefaults;
  const getReversedBufferRef = useRef(getReversedBuffer);
  getReversedBufferRef.current = getReversedBuffer;
  const getPingPongBufferRef = useRef(getPingPongBuffer);
  getPingPongBufferRef.current = getPingPongBuffer;
  const midiTouchVelocityRef = useRef(midiTouchVelocity);
  midiTouchVelocityRef.current = midiTouchVelocity;
  const midiFixedVelocityRef = useRef(midiFixedVelocity);
  midiFixedVelocityRef.current = midiFixedVelocity;
  const deviceForMidiRef = useRef(targetDevice);
  deviceForMidiRef.current = targetDevice;
  handleMidiPadRef.current = handleMidiPad;


  // Note Off only stops pads whose GATE flag (or bank GATE default) is ON.
  // Linked GATE pads stop together; non-GATE pads ring out naturally.
  const handleMidiNoteOff = useCallback(
    (bank: BankId, padNumber: number) => {
      for (const target of mk2GroupTargets(bank, padNumber)) {
        const sample = banks[target.bank]?.[target.pad];
        const gate =
          sample?.mk2?.gate ??
          mk2BankDefaultsRef.current[target.bank]?.gate ??
          false;
        if (!gate) continue;
        const key = padPlaybackKey(target.bank, target.pad);
        audioEngine.stop(key);
        markPadStopped(target.bank, target.pad);
      }
    },
    [banks, mk2GroupTargets, markPadStopped]
  );
  const handleMidiNoteOffRef = useRef(handleMidiNoteOff);
  handleMidiNoteOffRef.current = handleMidiNoteOff;

  useEffect(() => {
    midiEngine.onNote((bank, pad, velocity) => {
      if (!midiHwToAppRef.current) return;
      // Android LIVE: the MK2 is the sound source. Its USB MIDI notes must
      // update the app state without playing the same pad a second time in
      // the WebView. LOCAL keeps local playback; iOS/desktop are unchanged.
      if (IS_ANDROID_HOST && mk2ModeRef.current === 'live' && deviceForMidiRef.current === 'SP-404_MK2') {
        lastMachineNoteRef.current = performance.now();
        if (!machinePatternPlayingRef.current) setMachinePatternPlaying(true);
        if (deviceForMidiRef.current === 'SP-404_MK2') setCurrentBank(bank);
        return;
      }
      // The machine's MIDI notes are the only reliable transport signal: the
      // vendor status `mode` is the working mode (a menu can be mode 4), not
      // playback. Note activity marks the machine as playing; a short watchdog
      // below clears it when the machine stops.
      lastMachineNoteRef.current = performance.now();
      if (!machinePatternPlayingRef.current) setMachinePatternPlaying(true);
      // Follow the machine's bank: pressing an MK2 pad in bank E while the app
      // shows bank A should bring bank E to the front. The SP-555 map returns
      // its own bank from the two-channel note layout.
      if (deviceForMidiRef.current === 'SP-404_MK2' || deviceForMidiRef.current === 'SP-555') {
        setCurrentBank(bank);
      }
      // SP-555 : pas de link/mute/bus, on joue simplement le pad.
      // Le chemin MK2 reste intact derriere cette branche.
      if (deviceForMidiRef.current === 'SP-555') {
        // Pas de link / mute / bus sur ce module : on joue le pad tel quel.
        handleMidiPadRef.current!(bank, pad, velocity, { skipGroups: true, skipMute: true });
        return;
      }
      if (machinePatternPlayingRef.current) {
        // Follow the machine's pattern: no mono cut, no loop toggle. The
        // machine is the transport master; this is what keeps its kick and
        // loop timing identical to the hardware.
        (handleMidiPadRef.current as unknown as (
          bank: BankId,
          pad: number,
          velocity: number,
          options: { patternPreview: boolean }
        ) => Promise<void>)(bank, pad, velocity, { patternPreview: true });
        return;
      }
      handleMidiPadRef.current!(bank, pad, velocity);
    });
    midiEngine.onNoteOff((bank, pad) => {
      if (midiHwToAppRef.current) handleMidiNoteOffRef.current(bank, pad);
    });
    // The MK2 is the transport master when its patterns drive the app. A LOOP
    // pad has no note-off to stop it, so Stop must silence every app voice
    // (including the cymbal loop that otherwise rings forever).
    midiEngine.onTransport((event) => {
      if (event === 'start' || event === 'continue') {
        lastMachineNoteRef.current = performance.now();
        setMachinePatternPlaying(true);
      }
      if (event === 'stop') {
        setMachinePatternPlaying(false);
      }
      if (event === 'stop' || event === 'start') {
        audioEngine.stopAll();
        patternVoiceKeysRef.current.clear();
        playingKeysRef.current = new Set();
        setPlayingKeys(new Set());
        setLedSubtext(event === 'stop' ? 'STOP' : 'PLAY');
      }
    });
    return () => {
      midiEngine.onNote(null);
      midiEngine.onNoteOff(null);
      midiEngine.onTransport(null);
    };
  }, []);

  // The MK2 does not report which pattern plays and its status `mode` is the
  // working mode (a settings screen can be mode 4), not transport. While the
  // machine sends notes, it is playing; silence for 1.5 s means it stopped and
  // its loops (the J11 cymbal has no note-off) must be silenced.
  useEffect(() => {
    if (!machinePatternPlaying) return;
    // LOCAL does not follow patterns: a pad hit must not change the transport
    // state at all (it used to stop every voice on the next render).
    if (mk2Mode !== 'live') {
      setMachinePatternPlaying(false);
      return;
    }
    const stopPatternVoices = () => {
      for (const key of patternVoiceKeysRef.current) {
        audioEngine.stop(key);
        playingKeysRef.current.delete(key);
      }
      patternVoiceKeysRef.current.clear();
      setPlayingKeys(new Set(playingKeysRef.current));
    };
    const id = window.setInterval(() => {
      if (performance.now() - lastMachineNoteRef.current > 1500) {
        setMachinePatternPlaying(false);
        // Only the machine's own patterns are silenced here. A single pad hit
        // also sets `machinePatternPlaying` (there is no other signal), so a
        // global stopAll() cut every long sample after 1.5 s.
        stopPatternVoices();
        setLedSubtext('STOP');
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [machinePatternPlaying, mk2Mode]);

  // Pre-roll for the Patterns preview: stop anything still ringing (pads from
  // the local project, loops left over), then decode the samples the pattern
  // needs one by one. Decoding ten MK2 samples at trigger time is what made the
  // preview crackle.
  // Decode a pattern's samples in the background when the slot is selected, so
  // pressing PLAY does not have to (and never triggers a decode mid-playback).
  const warmPatternSamples = useCallback(
    async (targets: { bank: BankId; pad: number }[]) => {
      for (const target of targets) {
        const sample = banks[target.bank]?.[target.pad];
        if (!sample || sample.audioBuffer) continue;
        try {
          await hydrateLazySample(target.bank, target.pad, sample);
        } catch {
          /* ignore */
        }
      }
    },
    [banks, hydrateLazySample]
  );

  const preparePatternPlayback = useCallback(
    async (targets: { bank: BankId; pad: number }[]) => {
      handleStopPad();
      await new Promise((resolve) => window.setTimeout(resolve, 30));
      for (const target of targets) {
        const sample = banks[target.bank]?.[target.pad];
        if (!sample || sample.audioBuffer) continue;
        try {
          await hydrateLazySample(target.bank, target.pad, sample);
        } catch {
          /* a missing sample simply stays silent */
        }
      }
    },
    [banks, handleStopPad, hydrateLazySample]
  );

  // Process and load an audio file onto a pad with device-specific sample rate
  const handleLoadFileToPad = async (padNumber: number, file: File) => {
    // A dropped project archive routes to the project/bank importer.
    if (/\.(zip|spa|spset)$/i.test(file.name)) {
      await handleBatchLoadFiles([file], 1, currentBank);
      return;
    }
    // Dropping on a pad that already holds audio replaces it: never silently.
    const existing = banks[currentBank]?.[padNumber];
    if (existing) {
      const ok = window.confirm(
        tr('toast.replacePadConfirm', {
          bank: currentBank,
          pad: padNumber,
          name: existing.name,
          file: file.name,
        })
      );
      if (!ok) {
        showToast(tr('toast.importCancelledPad'), 'info');
        return;
      }
    }
    stopPlaybackForImport();
    // SP-303 native samples decode through the RDAC path instead of Web Audio
    if (/\.sp0$/i.test(file.name)) {
      if (targetDevice === 'SP-303') {
        await handleSp0Import([file], padNumber, currentBank);
      } else {
        showToast(tr('toast.sp0OnlyOn303'), 'warn');
      }
      return;
    }    setLedText('LOAD');
    setLedSubtext('CONV');
    try {
      const targetRate = currentProfile.sampleRate;
      const processed = await audioEngine.processAudioFile(file, targetRate);
      // iPhone/iPad: a 16-file import used to keep three copies of every
      // sample (decoded float buffer + WAV blob + base64 string), which killed
      // the webview on a 2 GB iPad. Keep the Blob only; decode on demand.
      const trimForIOS = isIOSHost();
      const base64 = trimForIOS ? '' : await blobToBase64(processed.wavBlob);

      // Detect the tempo on import so every module can show (and store) a BPM:
      // MK2, SX/A, OG and 555 all keep a per-pad tempo in their pad table.
      let importedBpm = 0;
      if (targetDevice !== 'SP-303') {
        try {
          importedBpm = analyzeBpm(processed.buffer) ?? 0;
        } catch {
          importedBpm = 0;
        }
      }

      const newSample: PadSample = {
        id: `sample_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        name: file.name.replace(/\.[^/.]+$/, ''),
        originalFileName: file.name,
        duration: processed.duration,
        channels: processed.channels,
        sampleRate: targetRate,
        bitDepth: 16,
        sizeBytes: processed.sizeBytes,
        waveform: processed.waveform,
        waveformPeaks: processed.waveformPeaks,
        audioBuffer: trimForIOS ? undefined : processed.buffer,
        wavBlob: processed.wavBlob,
        wavBase64: trimForIOS ? undefined : base64,
        updatedAt: Date.now(),
        // New pads inherit the current bank defaults (export-consistent).
        mk2: targetDevice === 'SP-404_MK2'
          ? { ...DEFAULT_MK2_PAD_PARAMS, gate: mk2BankDefaults[currentBank].gate, loop: mk2BankDefaults[currentBank].loop,
              bpm: Math.round((importedBpm > 0 ? importedBpm : mk2BankDefaults[currentBank].tempo) * 100) }
          : undefined,
        // New pads start from the OEM defaults; the bank switches are a force
        // layer applied at export/preview, they are never baked into the pad.
        sx: targetDevice === 'SP-404_SX_A'
          ? { ...DEFAULT_SX_PAD_PARAMS, tempo: importedBpm > 0 ? importedBpm : DEFAULT_SX_PAD_PARAMS.tempo,
              tempoMode: importedBpm > 0 ? 2 : DEFAULT_SX_PAD_PARAMS.tempoMode }
          : undefined,
        og: targetDevice === 'SP-404_OG'
          ? { ...DEFAULT_OG_PAD_PARAMS, tempo: importedBpm > 0 ? importedBpm : DEFAULT_OG_PAD_PARAMS.tempo,
              tempoMode: importedBpm > 0 ? 2 : DEFAULT_OG_PAD_PARAMS.tempoMode }
          : undefined,
        sp555: targetDevice === 'SP-555'
          ? { ...DEFAULT_SP555_PAD_PARAMS, tempo: importedBpm > 0 ? importedBpm : DEFAULT_SP555_PAD_PARAMS.tempo,
              tempoMode: importedBpm > 0 ? 2 : DEFAULT_SP555_PAD_PARAMS.tempoMode }
          : undefined,
      };

      setBanks((prev) => ({
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: newSample,
        },
      }));

      setLedText(`${currentBank}.${String(padNumber).padStart(2, '0')}`);
      setLedSubtext('DONE');
      showToast(
        tr('toast.padLoaded', {
          bank: currentBank,
          pad: String(padNumber).padStart(2, '0'),
          name: newSample.name,
          rate: targetRate === 31250 ? '31.25kHz Lo-Fi' : `${targetRate / 1000}kHz`,
        }),
        'success'
      );

      // LIVE: the official app copies a sample dropped on a pad into the MK2
      // project over USB. Queue the write so quick successive drops stay
      // serialised on the exclusive link.
      if (
        targetDevice === 'SP-404_MK2' &&
        mk2ModeRef.current === 'live' &&
        mk2Bridge()?.sendPad
      ) {
        mk2SendChainRef.current = mk2SendChainRef.current
          .catch(() => {})
          .then(() => sendSampleToMk2(padNumber, newSample, { confirm: false }));
      }
    } catch (err) {
      console.error('Audio load error:', err);
      setLedText('ERR');
      setLedSubtext('FAIL');
      showToast(tr('toast.decodeAudioFailed'), 'warn');
    }
  };

  // SP-303 native import: SMPINFO0.SP0 + SMPxxxxL/R.SP0 (RDAC) -> pads C/D.
  // With SMPINFO the trim is exact; lone .SP0 files decode fully (padded tail).
  const handleSp0Import = async (files: File[], _startingPad = 1, _targetBankId: BankId = currentBank) => {
    setLedText('SP0');
    setLedSubtext('IMPORT');
    try {
      const blobs = new Map<string, ArrayBuffer>();
      for (const f of files) blobs.set(f.name.toUpperCase(), await f.arrayBuffer());

      let slots: ReturnType<typeof parseSmpInfo>['slots'] | null = null;
      for (const [name, bytes] of blobs) {
        if (name === 'SMPINFO0.SP0') {
          slots = parseSmpInfo(new Uint8Array(bytes)).slots;
          break;
        }
      }

      const buildSample = (
        bank: BankId,
        pad: number,
        channelsData: number[][],
        label: string,
        fileName: string
      ) => {
        const channels = (channelsData.length >= 2 ? 2 : 1) as 1 | 2;
        const frames = Math.min(...channelsData.map((c) => c.length));
        const ctx = audioEngine.getAudioContext();
        const buf = ctx.createBuffer(channels, frames, 44100);
        for (let c = 0; c < channels; c++) {
          const dst = buf.getChannelData(c);
          const src = channelsData[c];
          for (let i = 0; i < frames; i++) dst[i] = Math.max(-1, Math.min(1, src[i] / 32768));
        }
        return { buf, frames, channels, label, fileName };
      };

      const commitSample = (
        bank: BankId,
        pad: number,
        built: { buf: AudioBuffer; frames: number; channels: 1 | 2; label: string; fileName: string },
        params?: Sp303PadParams
      ) => {
        const wavBlob = audioBufferToWavBlob(built.buf);
        const sample: PadSample = {
          id: `sp0_${bank}_${pad}_${Date.now()}`,
          name: built.label,
          originalFileName: built.fileName,
          duration: built.frames / 44100,
          channels: built.channels,
          sampleRate: 44100,
          bitDepth: 16,
          sizeBytes: wavBlob.size,
          waveform: audioEngine.extractWaveform(built.buf, 40),
          waveformPeaks: audioEngine.extractWaveformPeaks(built.buf),
          audioBuffer: built.buf,
          wavBlob,
          updatedAt: Date.now(),
          sp303: params,
        };
        void blobToBase64(wavBlob).then((b64) => {
          sample.wavBase64 = b64;
        });
        setBanks((prev) => ({
          ...prev,
          [bank]: { ...prev[bank], [pad]: sample },
        }));
      };

      let imported = 0;
      let lastBank: BankId | null = null;
      // Params of the pads this import wrote, keyed bank:pad. Used to rebuild
      // the bank switches from the *resulting* bank contents (a card import
      // can land next to pads that were already in the project).
      if (slots) {
        for (const slot of slots) {
          if (slot.empty) continue;
          if (slot.rateField !== 4410) {
            showToast(tr('toast.sp303NonStandard', { bank: slot.bank, pad: slot.pad }), 'warn');
            continue;
          }
          const hex = slot.index.toString(16).toUpperCase().padStart(4, '0');
          const leftBytes = blobs.get(`SMP${hex}L.SP0`);
          if (!leftBytes) continue;
          const bank = slot.bank as BankId;
          lastBank = bank;
          const left = decodeSmpFile(new Uint8Array(leftBytes), slot.sampleLen);
          const rightBytes = blobs.get(`SMP${hex}R.SP0`);
          const label = `${slot.bank}${slot.pad}`;
          // Restore the pad's own SMPINFO0 settings (bytes 0x23-0x27).
          const params: Sp303PadParams = {
            volume: slot.volume,
            gate: slot.gate,
            loop: slot.loop,
            reverse: slot.reverse,
          };
          if (rightBytes) {
            const right = decodeSmpFile(new Uint8Array(rightBytes), slot.sampleLen);
            commitSample(bank, slot.pad, buildSample(bank, slot.pad, [left, right], label, `SMP${hex}.SP0`), params);
          } else {
            commitSample(bank, slot.pad, buildSample(bank, slot.pad, [left], label, `SMP${hex}L.SP0`), params);
          }
          imported++;
        }
        // Pad flags are imported as-is; the bank force switches stay manual.
        setSp303BankDefaults(defaultSp303BankDefaults());
        if (lastBank && lastBank !== currentBank) setCurrentBank(lastBank);
      } else {
        // Lone .SP0 files: decode the whole stream (may include padding tail).
        showToast(tr('toast.sp303NoSmpinfo'), 'warn');
        let pad = _startingPad;
        for (const f of files) {
          if (!/\.sp0$/i.test(f.name) || /SMPINFO0\.SP0/i.test(f.name) || /PTNINFO0\.SP0/i.test(f.name)) continue;
          const bytes = new Uint8Array(blobs.get(f.name.toUpperCase()) as ArrayBuffer);
          const audio = stripPageTrailers(bytes);
          const full = decodeStandardStream(audio);
          if (pad > 8) break;
          commitSample(_targetBankId, pad, buildSample(_targetBankId, pad, [full], f.name.replace(/\.sp0$/i, ''), f.name));
          pad++;
          imported++;
        }
        if (currentBank !== _targetBankId) setCurrentBank(_targetBankId);
      }

      setLedText('DONE');
      setLedSubtext('SP0');
      showToast(tr('toast.sp303Imported', { count: imported, exact: slots ? ' (exact trims)' : '' }), 'success');
    } catch (err) {
      console.error('SP0 import error:', err);
      setLedText('ERR');
      setLedSubtext('FAIL');
      showToast(tr('toast.sp303DecodeFailed'), 'warn');
    }
  };

  // Decode one native sample file to a buffer at the device rate (RIFF fallback
  // covers SX/A files whose 512-byte header `decodeAudioData` may reject).
  const decodeNativeSampleFile = async (
    file: File,
    targetRate: number
  ): Promise<{ buffer: AudioBuffer; wavBlob: Blob; channels: 1 | 2 }> => {
    try {
      const processed = await audioEngine.processAudioFile(file, targetRate);
      return { buffer: processed.buffer, wavBlob: processed.wavBlob, channels: processed.channels };
    } catch (err) {
      const pcm = parseRiffPcm16(new Uint8Array(await file.arrayBuffer()));
      if (!pcm) throw err;
      const ctx = audioEngine.getAudioContext();
      const buf = ctx.createBuffer(pcm.channels, pcm.frames, pcm.sampleRate);
      buf.getChannelData(0).set(pcm.ch0);
      if (pcm.ch1) buf.getChannelData(1).set(pcm.ch1);
      const finalBuf = pcm.sampleRate === targetRate ? buf : resampleLinearBuffer(ctx, buf, targetRate);
      return { buffer: finalBuf, wavBlob: audioBufferToWavBlob(finalBuf), channels: pcm.channels };
    }
  };

  const commitImportedSample = (
    bank: BankId,
    pad: number,
    opts: {
      name: string;
      fileName: string;
      buffer: AudioBuffer;
      wavBlob: Blob;
      channels: 1 | 2;
      sampleRate: number;
      sx?: SxPadParams;
      og?: OgPadParams;
    }
  ) => {
    const sample: PadSample = {
      id: `imp_${bank}_${pad}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: opts.name,
      originalFileName: opts.fileName,
      duration: opts.buffer.length / opts.buffer.sampleRate,
      channels: opts.channels,
      sampleRate: opts.sampleRate,
      bitDepth: 16,
      sizeBytes: opts.wavBlob.size,
      waveform: audioEngine.extractWaveform(opts.buffer, 40),
      waveformPeaks: audioEngine.extractWaveformPeaks(opts.buffer),
      audioBuffer: opts.buffer,
      wavBlob: opts.wavBlob,
      updatedAt: Date.now(),
      sx: opts.sx,
      og: opts.og,
    };
    void blobToBase64(opts.wavBlob).then((b64) => {
      sample.wavBase64 = b64;
    });
    setBanks((prev) => ({ ...prev, [bank]: { ...prev[bank], [pad]: sample } }));
  };

  // SP-404 OG real-machine card: audio lives in proprietary RDAC `.SPD` blocks
  // (SMP<slot><L|R>.SPD) indexed by WVCINFO0.SPD. Decode each occupied slot.
  const handleOgCardImport = async (drop: DroppedFile[]): Promise<boolean> => {
    const infoFile = drop.find((d) => /WVCINFO0\.SPD$/i.test(d.name));
    if (!infoFile) return false;

    let slots;
    try {
      slots = parseOgWvcInfo0(new Uint8Array(await infoFile.file.arrayBuffer()));
    } catch (err) {
      console.error('WVCINFO0.SPD parse failed:', err);
      return false;
    }

    const byName = new Map(drop.map((d) => [d.name.toUpperCase(), d]));
    const targetRate = currentProfile.sampleRate;
    const ctx = audioEngine.getAudioContext();
    let imported = 0;
    let lastBank: BankId | null = null;
    // Pad flags are imported as-is. The bank GATE/LOOP/REV switches stay
    // manual (OFF) so a card import never looks like it changed project
    // settings; the badges still show every pad's own flags.

    setLedText('IMP');
    setLedSubtext('OG');
    const ogImportable = slots.filter((slot) => slot.occupied && slot.sampleLen > 0).length;
    if (ogImportable > 0) {
      showToast(tr('toast.importStarted', { count: ogImportable }), 'info');
      setImportProgress({ done: 0, total: ogImportable, name: 'SP-404 OG card' });
    }
    let ogProcessed = 0;
    for (const slot of slots) {
      if (!slot.occupied || slot.sampleLen <= 0) continue;
      const lFile = byName.get(ogSmpFilename(slot.index, 'L'));
      if (!lFile) continue;
      const rFile = byName.get(ogSmpFilename(slot.index, 'R'));
      try {
        setLedText(`${slot.bank}${String(slot.pad).padStart(2, '0')}`);
        const lPcm = decodeOgSmpChannel(new Uint8Array(await lFile.file.arrayBuffer()), slot.sampleLen);
        const rPcm = rFile
          ? decodeOgSmpChannel(new Uint8Array(await rFile.file.arrayBuffer()), slot.sampleLen)
          : null;
        if (lPcm.length === 0) continue;
        // Channel count comes from the entry's stereo flag (byte 13), not from
        // the presence of R: a mono sample is stored in both files but must be
        // imported as one channel.
        const useRight = slot.stereo && !!rPcm;
        const channels: 1 | 2 = useRight ? 2 : 1;
        const buffer = ctx.createBuffer(channels, lPcm.length, targetRate);
        const c0 = buffer.getChannelData(0);
        for (let i = 0; i < lPcm.length; i++) c0[i] = lPcm[i] / 32768;
        if (useRight) {
          const c1 = buffer.getChannelData(1);
          for (let i = 0; i < rPcm!.length; i++) c1[i] = rPcm![i] / 32768;
        }
        commitImportedSample(slot.bank, slot.pad, {
          name: `${slot.bank}${String(slot.pad).padStart(2, '0')}`,
          fileName: ogSmpFilename(slot.index, 'L'),
          buffer,
          wavBlob: audioBufferToWavBlob(buffer),
          channels,
          sampleRate: targetRate,
          og: slot.params,
        });
        imported++;
        lastBank = slot.bank;
      } catch (err) {
        console.error('SP-404 OG slot decode failed:', slot.index, err);
      }
      ogProcessed += 1;
      setImportProgress({
        done: ogProcessed,
        total: ogImportable,
        name: `${slot.bank}${String(slot.pad).padStart(2, '0')}`,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    setImportProgress(null);

    if (imported === 0) return false;
    setOgBankDefaults(defaultOgBankDefaults());
    if (lastBank && lastBank !== currentBank) setCurrentBank(lastBank);
    setLedText('DONE');
    setLedSubtext('IMP');
    showToast(tr('toast.ogDecoded', { count: imported }), 'success');
    return true;
  };

  // SP-555 native CF card: same RDAC blocks as the OG, but 128 slots
  // (banks C-J x 16 pads) under ROLAND/SP555. The audio stays as the original
  // L/R .SPD blobs and is decoded lazily, so a 500 MB card is not expanded in
  // RAM at import time.
  const handleSp555CardImport = async (drop: DroppedFile[]): Promise<boolean> => {
    const infoFile = drop.find((d) => /WVCINFO0\.SPD$/i.test(d.name));
    if (!infoFile) return false;
    // A 96-slot OG table is 2208 bytes; the SP-555 table is 2944 bytes.
    const pathIs555 = /\/SP555\//i.test(infoFile.path) || /^ROLAND\/SP555\//i.test(infoFile.path);
    if (!pathIs555 && infoFile.file.size !== 2944) return false;

    let slots;
    try {
      slots = parseSp555WvcInfo0(new Uint8Array(await infoFile.file.arrayBuffer()));
    } catch (err) {
      console.error('WVCINFO0.SPD (SP-555) parse failed:', err);
      return false;
    }

    const byName = new Map(drop.map((d) => [d.name.toUpperCase(), d]));
    const updates: { bank: BankId; pad: number; sample: PadSample }[] = [];
    let imported = 0;
    let firstBank: BankId | null = null;

    setLedText('IMP');
    setLedSubtext('555');
    const sp555Importable = slots.filter((slot) => slot.occupied && slot.sampleLen > 0).length;
    if (sp555Importable > 0) {
      showToast(tr('toast.importStarted', { count: sp555Importable }), 'info');
      setImportProgress({ done: 0, total: sp555Importable, name: 'SP-555 card' });
    }
    let sp555Processed = 0;
    for (const slot of slots) {
      if (!slot.occupied || slot.sampleLen <= 0) continue;
      const lFile = byName.get(sp555SmpFilename(slot.index, 'L'));
      if (!lFile) continue;
      const rFile = slot.stereo ? byName.get(sp555SmpFilename(slot.index, 'R')) : null;
      try {
        setLedText(`${slot.bank}${String(slot.pad).padStart(2, '0')}`);
        const waveformPeaks = await extractSp555WaveformPeaks(
          { left: lFile.file, right: rFile?.file ?? null },
          slot.sampleLen,
          1024
        );
        const waveform: number[] = [];
        for (let p = 0; p < waveformPeaks.length; p += 2) {
          waveform.push(Math.max(Math.abs(waveformPeaks[p]), Math.abs(waveformPeaks[p + 1])));
        }
        const params: Sp555PadParams = { ...DEFAULT_SP555_PAD_PARAMS, ...slot.params };
        updates.push({
          bank: slot.bank,
          pad: slot.pad,
          sample: {
            id: `sp555_${slot.bank}_${slot.pad}_${Date.now()}_${imported}`,
            name: `${slot.bank}${String(slot.pad).padStart(2, '0')}`,
            originalFileName: lFile.name,
            duration: slot.sampleLen / 44100,
            channels: slot.stereo && rFile ? 2 : 1,
            sampleRate: 44100,
            bitDepth: 16,
            sizeBytes: lFile.file.size + (rFile?.file.size ?? 0),
            waveform,
            waveformPeaks,
            sourceFormat: 'sp555-spd',
            sourceFiles: { left: lFile.file, right: rFile?.file ?? null },
            sourceSampleLen: slot.sampleLen,
            sp555: params,
            updatedAt: Date.now(),
          },
        });
        imported++;
        if (!firstBank) firstBank = slot.bank;
      } catch (err) {
        console.error('SP-555 slot decode failed:', slot.index, err);
      }
      sp555Processed += 1;
      setImportProgress({
        done: sp555Processed,
        total: sp555Importable,
        name: `${slot.bank}${String(slot.pad).padStart(2, '0')}`,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    setImportProgress(null);

    if (imported === 0) return false;
    setBanks((prev) => {
      const next: ProjectBanks = { ...prev };
      for (const update of updates) {
        next[update.bank] = { ...next[update.bank], [update.pad]: update.sample };
      }
      return next;
    });
    setSp555BankDefaults(defaultSp555BankDefaults());
    if (firstBank && firstBank !== currentBank) setCurrentBank(firstBank);
    setLedText('DONE');
    setLedSubtext('555');
    showToast(tr('toast.sp555Decoded', { count: imported }), 'success');
    return true;
  };

  // Native project import: place each dropped file on the pad its name encodes
  // (SX/A / OG / 202 / 505 / 555), restoring native params when available.
  const handleNativeProjectImport = async (drop: DroppedFile[]): Promise<boolean> => {
    const deviceId = targetDevice;
    if (deviceId === 'SP-303' || deviceId === 'SP-404_MK2') return false;

    // Real OG machine card (proprietary `.SPD` blocks) takes priority over the
    // root-WAV naming convention.
    if (deviceId === 'SP-404_OG' && drop.some((d) => /WVCINFO0\.SPD$/i.test(d.name))) {
      const handled = await handleOgCardImport(drop);
      if (handled) return true;
    }
    if (deviceId === 'SP-555' && drop.some((d) => /WVCINFO0\.SPD$/i.test(d.name))) {
      const handled = await handleSp555CardImport(drop);
      if (handled) return true;
    }

    const matched = drop
      .map((d) => ({ d, pos: matchDeviceFileName(deviceId, d.name) }))
      .filter((x): x is { d: DroppedFile; pos: { bank: BankId; pad: number } } => x.pos !== null);
    if (matched.length === 0) return false;

    let sxaInfo: (SxaPadInfoEntry | null)[] | null = null;
    if (deviceId === 'SP-404_SX_A') {
      const info = drop.find((d) => /PAD_INFO\.BIN$/i.test(d.name));
      if (info) {
        try {
          sxaInfo = parseSxaPadInfo(new Uint8Array(await info.file.arrayBuffer()));
        } catch (err) {
          console.error('PAD_INFO.BIN parse failed:', err);
        }
      }
    }

    setLedText('IMP');
    setLedSubtext('PROJ');
    showToast(tr('toast.importStarted', { count: matched.length }), 'info');
    setImportProgress({
      done: 0,
      total: matched.length,
      name: matched[0]?.d.name || '',
    });
    const targetRate = currentProfile.sampleRate;
    let imported = 0;
    let lastBank: BankId | null = null;
    for (let index = 0; index < matched.length; index += 1) {
      const { d, pos } = matched[index];
      try {
        setLedText(`${pos.bank}${String(pos.pad).padStart(2, '0')}`);
        const decoded = await decodeNativeSampleFile(d.file, targetRate);
        let sxParams: SxPadParams | undefined;
        if (sxaInfo) {
          const bankIdx = 'ABCDEFGHIJ'.indexOf(pos.bank);
          const entry = bankIdx >= 0 ? sxaInfo[bankIdx * 12 + (pos.pad - 1)] : null;
          if (entry) {
            sxParams = {
              volume: entry.volume,
              lofi: entry.lofi,
              loop: entry.loop,
              gate: entry.gate,
              reverse: entry.reverse,
              tempoMode: entry.tempoMode,
              tempo: entry.tempo,
            };
          }
        }
        commitImportedSample(pos.bank, pos.pad, {
          name: d.name.replace(/\.[^.]+$/, ''),
          fileName: d.name,
          buffer: decoded.buffer,
          wavBlob: decoded.wavBlob,
          channels: decoded.channels,
          sampleRate: targetRate,
          sx: sxParams,
        });
        imported++;
        lastBank = pos.bank;
      } catch (err) {
        console.error('Native import file error:', d.name, err);
        showToast(tr('toast.skippedDecode', { name: d.name }), 'warn');
      }
      setImportProgress({ done: index + 1, total: matched.length, name: d.name });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    setImportProgress(null);

    if (imported === 0) return false;
    if (sxaInfo) setSxBankDefaults(defaultSxBankDefaults());
    if (lastBank && lastBank !== currentBank) setCurrentBank(lastBank);
    setLedText('DONE');
    setLedSubtext('IMP');
    showToast(
      tr('toast.importedByName', {
        count: imported,
        device: currentProfile.shortLabel,
        params: sxaInfo ? ' + native params' : '',
      }),
      'success'
    );
    return true;
  };

  // iPhone: the durable .SMP copy also produces the pad waveform. Results can
  // arrive before the project state is committed, so they are kept and flushed
  // once the banks are in place.
  const pendingPadWaveformsRef = useRef(new Map<string, { id: string; waveform: number[] }>());
  const patchPadWaveform = useCallback(
    (bank: BankId, pad: number, id: string, waveform: number[]) => {
      setBanks((prev) => {
        const current = prev[bank]?.[pad];
        if (!current || current.id !== id || (current.waveform?.length ?? 0) > 0) return prev;
        return { ...prev, [bank]: { ...prev[bank], [pad]: { ...current, waveform } } };
      }, { history: false });
    },
    [setBanks]
  );
  const applyPadWaveform = useCallback(
    (bank: BankId, pad: number, id: string, waveform: number[]) => {
      pendingPadWaveformsRef.current.set(`${bank}-${pad}`, { id, waveform });
      patchPadWaveform(bank, pad, id, waveform);
    },
    [patchPadWaveform]
  );
  const flushPendingPadWaveforms = useCallback(() => {
    pendingPadWaveformsRef.current.forEach((entry, key) => {
      const [bank, pad] = key.split('-');
      patchPadWaveform(bank as BankId, Number(pad), entry.id, entry.waveform);
    });
  }, [patchPadWaveform]);

  // Native MK2 PROJECT import. PADCONF.BIN is the only required file: real
  // machine dumps often have no PROJECT.BIN. Audio stays lazy (File handles)
  // so a multi-GB project does not have to fit in memory.
  const handleMk2ProjectImport = async (
    drop: DroppedFile[],
    options?: { replace?: boolean }
  ): Promise<boolean> => {
    const padconfFile =
      drop.find((d) => /PADCONF\.BIN$/i.test(d.name)) ??
      drop.find((d) => /PROJECT\.BIN$/i.test(d.name));
    if (!padconfFile) {
      showToast(tr('toast.mk2DropNoPadconf'), 'warn');
      return false;
    }

    setLedText('MK2');
    setLedSubtext('PROJ');
    let conf: ReturnType<typeof parseMk2Padconf>;
    try {
      conf = parseMk2Padconf(new Uint8Array(await padconfFile.file.arrayBuffer()));
    } catch (err) {
      console.error('PADCONF.BIN parse failed:', err);
      showToast(tr('toast.padconfUnreadable'), 'warn');
      return false;
    }

    const usedPads = conf.pads.filter((p) => p.used);
    if (usedPads.length === 0) {
      showToast(tr('toast.padconfNoUsed'), 'warn');
      return false;
    }

    const existingCount = ALL_BANK_IDS.reduce(
      (n, b) => n + Object.values(banks[b] || {}).filter(Boolean).length,
      0
    );
    if (
      existingCount > 0 &&
      !options?.replace &&
      !window.confirm(
        tr('toast.replaceProjectConfirm', {
          count: existingCount,
          project: conf.projectName || 'MK2 project',
          pads: usedPads.length,
        })
      )
    ) {
      return false;
    }

    const smpFiles = new Map<string, DroppedFile>();
    for (const d of drop) {
      if (/\.SMP$/i.test(d.name)) smpFiles.set(d.name.toUpperCase(), d);
    }

    const importedBanks: ProjectBanks = {
      A: {}, B: {}, C: {}, D: {}, E: {}, F: {}, G: {}, H: {}, I: {}, J: {},
    };
    const busCounts = [0, 0, 0];
    let imported = 0;
    let missing = 0;
    let firstBank: BankId | null = null;

    for (let i = 0; i < usedPads.length; i++) {
      const rec = usedPads[i];
      const bankIdx = ALL_BANK_IDS.indexOf(rec.bank);
      const expectedName = mk2SmpFilename(bankIdx, rec.pad - 1).toUpperCase();
      const smp = smpFiles.get(expectedName);
      setLedText(`${rec.bank}${String(rec.pad).padStart(2, '0')}`);
      setLedSubtext(`MK2 ${i + 1}/${usedPads.length}`);

      const mk2 = {
        volume: rec.volume,
        pan: rec.pan,
        pitch: rec.pitch,
        fine: rec.fine,
        bpm: rec.bpm,
        gate: rec.gate,
        loop: rec.loop,
        release: rec.release,
        muteGroup: rec.muteGroup,
        linkGroup: rec.linkGroup,
        bus: rec.bus,
        reverse: rec.reverse,
        pingPong: rec.pingPong,
        vinyl: rec.vinyl,
        fixedVelocity: rec.fixedVelocity,
        chromaticMode: rec.chromaticMode,
        bpmSync: rec.bpmSync,
        timeStretch: rec.timeStretch,
        roll: rec.roll,
        groove: rec.groove,
        rate: rec.rate + 8, // wire -7..7 -> UI 1..15
        humanize: rec.humanize,
        attack: rec.attack,
        hold: rec.hold,
      } as const;

      // A PADCONF record can survive after the pad was deleted/emptied on the
      // machine. Do not create a phantom pad in the LIVE grid: without a real
      // .SMP file (or a readable header), the slot must stay empty.
      if (!smp) {
        missing++;
        continue;
      }

      let sample: PadSample;
      try {
        const header = await readMk2SmpHeader(smp.file);
        sample = {
          id: `mk2_${rec.bank}_${rec.pad}_${Date.now()}_${i}`,
          name: rec.name || smp.name.replace(/\.SMP$/i, ''),
          originalFileName: smp.name,
          duration: header.frames / header.sampleRate,
          channels: header.channels,
          sampleRate: header.sampleRate,
          bitDepth: 16,
          sizeBytes: smp.file.size,
          // Option A: no waveform on the pad tiles before the sample has been
          // read. Playback fills this in; WAVEFORM MK2 can fetch it on demand.
          waveform: [],
          sourceFile: smp.file,
          sourceFormat: 'mk2-smp',
          updatedAt: Date.now(),
          mk2,
          mk2Start: rec.start,
          mk2LoopStart: rec.loopStart,
        };
        cacheMk2Sample(smp.file, (waveform) =>
          applyPadWaveform(rec.bank, rec.pad, sample.id, waveform)
        );
        imported++;
        busCounts[rec.bus]++;
      } catch (err) {
        console.error('MK2 .SMP header read failed:', smp.name, err);
        missing++;
        continue;
      }

      importedBanks[rec.bank][rec.pad] = sample;
      if (!firstBank) firstBank = rec.bank;
      if (i % 8 === 7) await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // PADCONF can outlive the samples (deleted files, interrupted copy, empty
    // slot). Never replace the current project with a phantom empty set: that
    // was how a failed LIVE load landed the user back on the welcome screen.
    if (imported === 0) {
      setLedText('ERR');
      setLedSubtext('MK2');
      showToast(
        tr('toast.mk2NoReadableSmp', { pads: usedPads.length }),
        'warn'
      );
      return false;
    }

    const defaults = defaultMk2BankDefaults();
    for (const b of ALL_BANK_IDS) defaults[b].tempo = conf.bankTempos[b];
    setMk2BankDefaults(defaults);
    setMk2ProjectTempo(conf.projectTempo ?? null);
    setBanks(importedBanks);
    if (isIOSHost()) {
      // Warm the session once the project is in place: the first pad tap after
      // a restore should not be the very first audio activation.
      try {
        void nativeAudio()?.wake?.({ force: true }).catch(() => {});
        void audioEngine.getAudioContext().resume();
      } catch {
        /* plugin absent */
      }
    }
    window.setTimeout(flushPendingPadWaveforms, 0);
    setSetName(conf.projectName || 'MK2_Project');
    if (firstBank) setCurrentBank(firstBank);

    setLedText('DONE');
    setLedSubtext('MK2');
    const missingText = missing > 0 ? ` · ${missing} source(s) missing` : '';
    showToast(
      tr('toast.mk2Imported', {
        pads: imported,
        dry: busCounts[0],
        bus1: busCounts[1],
        bus2: busCounts[2],
        missing: missingText,
      }),
      missing > 0 ? 'warn' : 'success'
    );
    // A successful import is a real project: leave the start screen even when
    // the import came from LIVE (the project loader already did this, the MK2
    // importer did not).
    if (imported > 0) setShowWelcome(false);
    return true;
  };

  // Pull the project currently loaded on the MK2 into the app, then import it
  // with the existing PADCONF + SMP path. Used only when entering LIVE.
  // Read the 16 project slots. This is the slow part (PADCONF + SMPL per
  // slot over USB), so it is separated from the dialog: when the picker is
  // reopened in LIVE, the last list is shown at once and this refreshes it in
  // the background.
  const refreshMk2LiveProjectList = async (): Promise<boolean> => {
    // Single flight + generation: rapid retries share one scan, and a late
    // answer from a closed/cancelled picker cannot change the current screen.
    if (mk2ListPromiseRef.current) return mk2ListPromiseRef.current;
    const seq = ++mk2ListSeqRef.current;
    const isCurrent = () => seq === mk2ListSeqRef.current;
    const bridge = mk2Bridge();
    let run: Promise<boolean>;
    run = (async () => {
      if (!bridge?.projects) {
        if (isCurrent()) setMk2LivePickerError(tr('toast.liveUnavailable'));
        return false;
      }
      // Stop FOLLOW first: reading the catalog must not race the poll loop.
      try { await bridge.followStop?.(); } catch { /* best effort */ }
      if (!isCurrent()) return false;
      // LIVE is a user action: open the link if the previous screen closed it.
      if (!(await ensureMk2Connection())) {
        if (!isCurrent()) return false;
        setMk2LiveLinkDead(true);
        const message = tr('toast.liveUnavailable');
        setMk2LivePickerError(message);
        showToast(message, 'warn');
        return false;
      }
      if (!isCurrent()) return false;
      let res: Awaited<ReturnType<typeof bridge.projects>>;
      try {
        res = await bridge.projects();
      } catch (err) {
        if (!isCurrent()) return false;
        const message = tr('toast.liveListReadFailed', {
          detail: err instanceof Error ? ` (${err.message})` : '',
        });
        setMk2LivePickerError(message);
        showToast(message, 'warn');
        return false;
      }
      if (!isCurrent()) return false;
      if (res.projects) {
        mk2LiveProjectsRef.current = res.projects;
        setMk2LiveProjects(res.projects);
      }
      if (typeof res.current === 'number' || res.currentUnknown !== undefined) {
        setMk2LiveCurrent(res.current ?? 0);
        setMk2LiveCurrentUnknown(!!res.currentUnknown);
      }
      if (res.linkDead !== undefined) setMk2LiveLinkDead(!!res.linkDead);
      if (!res.ok || !res.projects) {
        const message = res.message || tr('toast.liveListReadFailed', { detail: '' });
        setMk2LivePickerError(message);
        showToast(message, 'warn');
        return false;
      }
      setMk2CachedProjects(res.cachedProjects ?? []);
      setMk2LivePickerError(res.warning ?? null);
      return true;
    })().finally(() => {
      if (mk2ListPromiseRef.current === run) mk2ListPromiseRef.current = null;
    });
    mk2ListPromiseRef.current = run;
    return run;
  };

  const retryMk2LiveProjectList = async () => {
    if (mk2LivePickerBusy) return;
    setMk2LivePickerBusy(true);
    setIsMk2ProjectPickerLoading(true);
    setMk2LivePickerError(null);
    const expectedSeq = mk2ListSeqRef.current + 1;
    try {
      // Retry only ensures connection + runs projects(); never confirm/pull.
      await refreshMk2LiveProjectList();
    } finally {
      if (mk2ListSeqRef.current === expectedSeq) {
        setMk2LivePickerBusy(false);
        setIsMk2ProjectPickerLoading(false);
      }
    }
  };

  const closeMk2LivePicker = () => {
    // Invalidate any in-flight catalog answer and release its single flight.
    mk2ListSeqRef.current += 1;
    mk2ListPromiseRef.current = null;
    setIsMk2LivePickerOpen(false);
    setMk2LivePickerBusy(false);
    setIsMk2ProjectPickerLoading(false);
  };

  const mk2LiveUnavailable = () => {
    if (MK2_USB_AVAILABLE) return false;
    showToast(tr('toast.windowsBetaNoLive'), 'warn');
    return true;
  };

  const openMk2ProjectPicker = async () => {
    if (mk2LiveUnavailable()) return;
    const bridge = mk2Bridge();
    if (!bridge?.projects) {
      showToast(tr('toast.liveUnavailable'), 'warn');
      return;
    }
    try { await bridge.followStop?.(); } catch { /* best effort */ }
    const pendingLoad = liveLoadPromiseRef.current;
    if (pendingLoad) {
      setIsLiveLoadSettling(true);
      showToast(tr('toast.liveWaitingPrevious'), 'info');
      try { await pendingLoad; } catch { /* ignore */ }
      if (liveLoadPromiseRef.current === pendingLoad) {
        liveLoadPromiseRef.current = null;
      }
      setIsLiveLoadSettling(false);
    }

    if (mk2Mode === 'live' && mk2LiveProjectsRef.current.length > 0) {
      // Reopening while LIVE: display the known list immediately. The refresh
      // runs behind the dialog and only swaps the list when it completes.
      setIsMk2LivePickerOpen(true);
      setIsMk2ProjectPickerLoading(true);
      setMk2LivePickerError(null);
      const seq = mk2ListSeqRef.current + 1;
      void refreshMk2LiveProjectList()
        .catch((err) => {
          if (mk2ListSeqRef.current === seq) {
            setMk2LivePickerError(
              tr('toast.liveRefreshFailed', {
                detail: err instanceof Error ? ` (${err.message})` : '',
              })
            );
          }
        })
        .finally(() => {
          if (mk2ListSeqRef.current === seq) setIsMk2ProjectPickerLoading(false);
        });
      return;
    }

    setMk2LivePickerBusy(true);
    setIsMk2ProjectPickerLoading(true);
    setMk2LivePickerError(null);
    // Show the picker immediately; the list fills in as soon as the fast
    // catalog returns, instead of waiting behind a toast.
    setIsMk2LivePickerOpen(true);
    showToast(tr('toast.liveReadingList'), 'info');
    const seq = mk2ListSeqRef.current + 1;
    try {
      await refreshMk2LiveProjectList();
    } catch (err) {
      if (mk2ListSeqRef.current === seq) {
        setMk2LivePickerError(
          tr('toast.liveListReadFailed', {
            detail: err instanceof Error ? ` (${err.message})` : '',
          })
        );
      }
    } finally {
      if (mk2ListSeqRef.current === seq) {
        setMk2LivePickerBusy(false);
        setIsMk2ProjectPickerLoading(false);
      }
    }
  };

  // Pull one chosen MK2 project into the app. The project is selected on the
  // machine first when needed, then copied through the existing USB pull path.
  const loadMk2ProjectIntoApp = async (
    projectIndex: number,
    seq: number,
    options?: { refresh?: boolean }
  ): Promise<boolean> => {
    const bridge = mk2Bridge();
    if (!isValidMk2Target(mk2LiveProjectsRef.current, projectIndex)) {
      if (seq === liveLoadSeqRef.current) showToast(tr('toast.liveInvalidProject'), 'warn');
      return false;
    }
    if (
      targetDevice !== 'SP-404_MK2' ||
      !bridge?.status ||
      !bridge?.slots ||
      !bridge?.pull
    ) {
      if (seq === liveLoadSeqRef.current) {
        showToast(tr('toast.liveUnavailable'), 'warn');
      }
      return false;
    }
    let token: string | undefined;
    let offProgress: (() => void) | undefined;
    const loadStartedAt = performance.now();
    const isCurrent = () => seq === liveLoadSeqRef.current;
    const isAborted = () => liveLoadAbortSeqRef.current === seq;
    const setProgress = (progress: { percent: number; message: string }) => {
      if (isCurrent() && !isAborted()) setLiveProjectLoading(progress);
    };
    if (!isCurrent()) return false;
    setLiveLoadCancelling(false);
    const label = `PROJECT_${String(projectIndex).padStart(2, '0')}`;
    setProgress({ percent: 1, message: `Preparing ${label}…` });
    try {
      // The vendor link is exclusive: stop FOLLOW before selecting/pulling.
      try { await bridge.followStop?.(); } catch { /* best effort */ }
      if (projectIndex !== mk2LiveCurrent || options?.refresh) {
        // Selecting also stops the machine's pattern playback; without that,
        // file reads/writes time out while the MK2 is playing.
        setProgress({ percent: 2, message: `Selecting ${label} on the MK2…` });
        const selected = await bridge.selectProject(projectIndex);
        if (!selected.ok) throw new Error(selected.message || 'project select');
      }
      if (isAborted() || !isCurrent()) throw new Error('cancelled');
      // PROJECT_01…16 is a fixed layout on the machine. Statting all 16 slots
      // over USB first (the old slots() call) cost several seconds per load.
      const slotDir = `ROLAND/SP-404MKII/PROJECT_${String(projectIndex).padStart(2, '0')}`;

      // Project cache: the main process keeps the pulled tree on disk under a
      // key built from the slot and the PADCONF signature. A match skips the
      // USB copy; "Refresh from MK2" forces a fresh copy.
      let cacheKey: string | undefined;
      if (bridge.projectSignature) {
        try {
          const sig = await bridge.projectSignature(projectIndex);
          if (sig.ok && sig.signature) {
            cacheKey = `PROJECT_${String(projectIndex).padStart(2, '0')}_${sig.signature.replace(
              /[^A-Za-z0-9]/g,
              ''
            )}`;
          }
        } catch {
          /* the cache is optional */
        }
      }

      // Throughput readout: the remaining cost of a LIVE load is the USB copy,
      // so show the actual rate instead of a bare percentage.
      let pullStartedAt = 0;
      offProgress = bridge.onProgress?.((p) => {
        if (p.phase !== 'pull' || isAborted() || !isCurrent()) return;
        const total = p.totalBytes || 0;
        // p.bytes counts completed files only; add the bytes already read from
        // the file in flight, otherwise the rate reads far too low.
        const done = (p.bytes || 0) + (p.fileDone || 0);
        if (!pullStartedAt && done > 0) pullStartedAt = Date.now();
        const seconds = pullStartedAt ? Math.max(0.3, (Date.now() - pullStartedAt) / 1000) : 0;
        const rate = seconds > 0 ? done / seconds / (1024 * 1024) : 0;
        const pct = total > 0 ? 3 + Math.round((done / total) * 91) : 3;
        const rateText = rate > 0.2 ? ` · ${rate.toFixed(1)} MB/s` : '';
        const sizeText =
          total > 0 ? ` · ${(done / 1048576).toFixed(0)}/${(total / 1048576).toFixed(0)} MB` : '';
        setProgress({
          percent: Math.min(94, pct),
          message: p.file
            ? `Loading ${p.file}…${rateText}${sizeText}`
            : 'Scanning the MK2 project…',
        });
      });
      setProgress({
        percent: 3,
        message: options?.refresh ? 'Refreshing from the MK2…' : 'Scanning the MK2 project…',
      });
      const pull = await bridge.pull('internal', slotDir, {
        cacheKey,
        refresh: options?.refresh,
      });
      if (!pull.ok || !pull.token || !pull.entries) {
        throw new Error(pull.message || 'project pull');
      }
      token = pull.token;
      const pullEntries = pull.entries;
      if (pull.cached) {
        setProgress({
          percent: 40,
          message: pull.revalidated
            ? 'Refreshing settings — samples reused from cache…'
            : 'Reading the cached project…',
        });
      }
      const totalBytes = pullEntries.reduce((n, f) => n + (f.size || 0), 0) || 1;
      let doneBytes = 0;
      // Read the pulled files four at a time. The old loop fetched one file per
      // round trip and yielded to the event loop between each: on a project with
      // many small samples that was a noticeable part of the 8 s LIVE load.
      const dropped: DroppedFile[] = new Array(pullEntries.length);
      const failedFiles: string[] = [];
      let nextEntry = 0;
      const readWorker = async () => {
        for (;;) {
          const index = nextEntry++;
          if (index >= pullEntries.length) return;
          if (isAborted() || !isCurrent()) throw new Error('cancelled');
          const f = pullEntries[index];
          try {
            let resp: Response | null = null;
            for (let attempt = 0; attempt < 2; attempt += 1) {
              try {
                resp = await fetch(f.url);
                break;
              } catch {
                // A transient local-server hiccup should not abort a 239 MB load:
                // retry once after a short yield before reporting the failure.
                if (attempt === 0) {
                  await new Promise((resolve) => window.setTimeout(resolve, 200));
                }
              }
            }
            if (!resp || !resp.ok) {
              failedFiles.push(f.path);
              continue;
            }
            const blob = await resp.blob();
            dropped[index] = {
              name: f.name,
              path: f.path,
              size: f.size,
              file: new File([blob], f.name, { type: 'application/octet-stream' }),
            };
            doneBytes += f.size || 0;
            // The main-process pull already reported 3-94%; the renderer copy is
            // quick, so keep the last 94-96% for reading the temp files.
            setProgress({
              percent: Math.min(96, 94 + Math.round((doneBytes / totalBytes) * 2)),
              message: `Reading ${f.name}…`,
            });
          } catch (err) {
            // One flaky file must not cancel the whole project: the importer
            // can still load every other pad. Cancellation still propagates.
            if (isAborted() || !isCurrent()) throw err;
            failedFiles.push(f.path);
          }
        }
      };
      // All workers must finish before the pull token is released; releasing
      // early is what turned one failed file into a cascade of 404s.
      await Promise.all(
        Array.from({ length: Math.min(4, pullEntries.length) }, () => readWorker())
      );
      if (token) {
        await bridge.release(token);
        token = undefined;
      }
      if (isAborted() || !isCurrent()) throw new Error('cancelled');
      if (failedFiles.some((file) => /PADCONF\.BIN$/i.test(file))) {
        throw new Error('PADCONF.BIN could not be read');
      }
      if (failedFiles.length > 0) {
        showToast(tr('toast.liveLoadPartial', { count: failedFiles.length }), 'warn');
      }
      setProgress({ percent: 96, message: 'Importing pads into the app…' });
      const imported = await handleMk2ProjectImport(dropped.filter(Boolean), { replace: true });
      if (!imported) throw new Error('project import');
      if (isAborted() || !isCurrent()) throw new Error('cancelled');

      setProgress({ percent: 100, message: `${label} loaded.` });
      console.info('[mk2-live] project loaded', {
        project: label,
        cache: pull.cached ? (pull.revalidated ? 'revalidated' : 'hit') : 'miss',
        files: pullEntries.length,
        bytes: totalBytes,
        ms: Math.round(performance.now() - loadStartedAt),
        mbPerSecond: Number(
          (totalBytes / 1048576 / Math.max(0.1, (performance.now() - loadStartedAt) / 1000)).toFixed(1)
        ),
      });
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      const cancelled = isAborted() || /cancel/i.test(String((err as Error)?.message || err));
      console.error('MK2 LIVE project load failed:', err);
      showToast(
        cancelled
          ? tr('toast.liveLoadCancelled')
          : tr('toast.liveLoadFailed', {
              label,
              detail: err instanceof Error ? ` (${err.message})` : '',
            }),
        cancelled ? 'info' : 'warn'
      );
      return false;
    } finally {
      offProgress?.();
      if (token) void bridge.release(token);
      if (isCurrent()) {
        setLiveLoadCancelling(false);
        setIsLiveLoadSettling(false);
        // Let the 100% frame paint before the blocking modal disappears.
        window.setTimeout(() => {
          if (isCurrent() && !isAborted()) setLiveProjectLoading(null);
        }, 350);
      }
    }
  };

  // Fast refresh of pad settings only (PADCONF.BIN, ~52 KB). Pattern editing
  // must not require re-copying the samples: GATE/LOOP/START/volume/tempo can
  // change on the machine, and those settings decide how a pattern sounds.
  const reloadMk2PadSettings = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    const bridge = mk2Bridge();
    const project = mk2LiveCurrent;
    if (!bridge?.readPadconf || project < 1) {
      const message = tr('patterns.padsNeedLive');
      showToast(message, 'warn');
      return { ok: false, message };
    }
    try {
      const res = await bridge.readPadconf(project);
      if (!res.ok || !res.data) {
        throw new Error(res.message || 'PADCONF.BIN');
      }
      const conf = parseMk2Padconf(new Uint8Array(res.data));
      const defaults = defaultMk2BankDefaults();
      for (const b of ALL_BANK_IDS) defaults[b].tempo = conf.bankTempos[b];
      setMk2BankDefaults(defaults);
      setMk2ProjectTempo(conf.projectTempo ?? null);
      let updated = 0;
      for (const rec of conf.pads) {
        if (rec.used && banks[rec.bank]?.[rec.pad]) updated += 1;
      }
      setBanks((prev) => {
        const next = { ...prev };
        for (const rec of conf.pads) {
          if (!rec.used) continue;
          const sample = next[rec.bank]?.[rec.pad];
          if (!sample) continue;
          next[rec.bank] = {
            ...next[rec.bank],
            [rec.pad]: {
              ...sample,
              mk2: {
                volume: rec.volume,
                pan: rec.pan,
                pitch: rec.pitch,
                fine: rec.fine,
                bpm: rec.bpm,
                gate: rec.gate,
                loop: rec.loop,
                release: rec.release,
                muteGroup: rec.muteGroup,
                linkGroup: rec.linkGroup,
                bus: rec.bus,
                reverse: rec.reverse,
                pingPong: rec.pingPong,
                vinyl: rec.vinyl,
                fixedVelocity: rec.fixedVelocity,
                chromaticMode: rec.chromaticMode,
                bpmSync: rec.bpmSync,
                timeStretch: rec.timeStretch,
                roll: rec.roll,
                groove: rec.groove,
                rate: rec.rate + 8,
                humanize: rec.humanize,
                attack: rec.attack,
                hold: rec.hold,
              },
              mk2Start: rec.start,
              mk2LoopStart: rec.loopStart,
            },
          };
        }
        return next;
      });
      const message = tr('patterns.padsReloaded', { count: updated });
      showToast(message, 'success');
      return { ok: true, message };
    } catch (err) {
      const message = `${tr('patterns.padsReloadFailed')}${
        err instanceof Error ? `: ${err.message}` : ''
      }`;
      showToast(message, 'warn');
      return { ok: false, message };
    }
  }, [banks, mk2LiveCurrent, showToast, tr]);

  // Read-only test of one slot, independent from the 16-slot scan. Never
  // confirms/loads/pulls or writes; only refreshes that row in the picker.
  const testMk2Slot = async (index: number) => {
    const bridge = mk2Bridge();
    if (!bridge?.probeSlot) return;
    if (mk2TestingSlot !== null) return;
    setMk2TestingSlot(index);
    try {
      const res = await bridge.probeSlot(index);
      if (res.project) {
        setMk2LiveProjects((prev) => {
          const next = prev.some((p) => p.index === index)
            ? prev.map((p) => (p.index === index ? res.project! : p))
            : [...prev, res.project!].sort((a, b) => a.index - b.index);
          mk2LiveProjectsRef.current = next;
          return next;
        });
      }
      if (res.ok) {
        setMk2LiveLinkDead(false);
        setMk2LivePickerError(res.project?.occupied ? null : (res.message ?? null));
      } else {
        setMk2LivePickerError(res.message || tr('toast.liveListReadFailed', { detail: '' }));
        if (res.reason === 'link-inactive' || /closed|reconnect|USB link|not-connected/i.test(res.message || '')) {
          setMk2LiveLinkDead(true);
        }
      }
    } catch (err) {
      setMk2LivePickerError(err instanceof Error ? err.message : String(err));
    } finally {
      setMk2TestingSlot(null);
    }
  };

  // Rename the loaded project. The machine only renames the current one and
  // refuses while it plays; the main process enforces both.
  const handleRenameMk2Project = async (index: number, name: string) => {
    const bridge = mk2Bridge();
    if (!bridge?.renameProject) return;
    const res = await bridge.renameProject(index, name);
    if (!res.ok) {
      showToast(res.message || tr('toast.mk2RenameFailed'), 'warn');
      return;
    }
    showToast(tr('toast.mk2Renamed', { name: res.name || name }), 'success');
    await refreshMk2LiveProjectList();
  };

  const startMk2Live = async (
    projectIndex: number,
    options?: { refresh?: boolean }
  ) => {
    if (mk2LiveUnavailable()) return;
    if (mk2StartBusyRef.current) return;
    if (!isValidMk2Target(mk2LiveProjectsRef.current, projectIndex)) {
      showToast(tr('toast.liveInvalidProject'), 'warn');
      return;
    }
    mk2StartBusyRef.current = true;
    try {
      const entering = mk2Mode !== 'live';
      const previousProject = mk2LiveCurrent;
      setIsMk2LivePickerOpen(false);
      if (entering) {
        // LIVE is meant to be heard: make sure pad hits on the MK2 also play
        // through the app (HW -> APP). The user can still turn it off in Settings.
        if (!midiHwToApp) setMidiHwToApp(true);
        localProjectBeforeLiveRef.current = captureSnapshot();
        localBankBeforeLiveRef.current = currentBank;
        setDetailedPadNumber(null);
        setSelectedPads([]);
        setIsEditMode(false);
        setMk2Notice(null);
        setBpmCandidates(null);
        // Persistent .spa backup: survives an app crash during LIVE. An empty
        // local project has nothing to protect, so do not create a misleading
        // 0-pad archive (and clear any older one).
        const padCount = ALL_BANK_IDS.reduce(
          (n, b) => n + Object.values(banks[b] || {}).filter(Boolean).length,
          0
        );
        if (padCount === 0) {
          void clearLiveBackup().catch(() => {});
          setLiveBackupInfo(null);
          setIsLiveBackupPromptOpen(false);
        } else {
          try {
            showToast(tr('toast.liveSafetyBackupSaving'), 'info');
            const { blob, filename } = await buildSpaProjectBlob(
              setName,
              banks,
              targetDevice,
              mk2BankDefaults,
              sxBankDefaults,
              ogBankDefaults,
              sp303BankDefaults,
              sp555BankDefaults,
              undefined,
              collectSpaExtras()
            );
            await saveLiveBackup({
              blob,
              filename,
              setName,
              targetDevice,
              savedAt: Date.now(),
              padCount,
            });
            setLiveBackupInfo(null);
            setIsLiveBackupPromptOpen(false);
          } catch (err) {
            console.warn('MK2 LIVE local backup failed:', err);
            showToast(tr('toast.liveBackupFailed'), 'warn');
          }
        }
      }

      // If a previous load was cancelled but has not settled yet, wait for it
      // before touching the machine again. This prevents the old pull from
      // continuing in the background and cancelling the new project load.
      const previousLoad = liveLoadPromiseRef.current;
      if (previousLoad) {
        setIsLiveLoadSettling(true);
        showToast(tr('toast.liveWaitingPrevious'), 'info');
        try { await previousLoad; } catch { /* ignore */ }
        if (liveLoadPromiseRef.current === previousLoad) {
          liveLoadPromiseRef.current = null;
        }
      }
      setIsLiveLoadSettling(false);

      if (!isValidMk2Target(mk2LiveProjectsRef.current, projectIndex)) {
        showToast(tr('toast.liveInvalidProject'), 'warn');
        setIsMk2LivePickerOpen(false);
        return;
      }
      const seq = ++liveLoadSeqRef.current;
      const promise = loadMk2ProjectIntoApp(projectIndex, seq, options);
      liveLoadPromiseRef.current = promise;
      const loaded = await promise;
      if (liveLoadPromiseRef.current === promise) liveLoadPromiseRef.current = null;
      if (seq !== liveLoadSeqRef.current) return;
      if (!loaded) {
        // If the machine already switched, put it back on the previous project.
        if (previousProject && projectIndex !== previousProject) {
          const bridge = mk2Bridge();
          try { await bridge?.selectProject?.(previousProject); } catch { /* best effort */ }
        }
        if (entering) {
          localProjectBeforeLiveRef.current = null;
          localBankBeforeLiveRef.current = null;
          // The local project was untouched, so the safety archive is redundant.
          void clearLiveBackup().catch(() => {});
          setLiveBackupInfo(null);
        }
        return;
      }
      setMk2LiveCurrent(projectIndex);
      clearHistory();
      lastFollowPadStatesRef.current.clear();
      hardwareDeletedRef.current.clear();
      const label = `PROJECT_${String(projectIndex).padStart(2, '0')}`;
      if (entering) {
        setMk2Mode('live');
        setMk2FollowPaused(false);
        showToast(tr('toast.liveLoaded', { label }), 'warn');
      } else {
        showToast(tr('toast.liveSwitched', { label }), 'warn');
      }
  
    } finally {
      mk2StartBusyRef.current = false;
    }
  };

  const cancelLiveLoad = () => {
    // Tag only the current load as aborted. A later load gets a new sequence
    // and must not be cancelled by this old request.
    const seq = liveLoadSeqRef.current;
    liveLoadAbortSeqRef.current = seq;
    setLiveProjectLoading(null);
    setLiveLoadCancelling(false);
    setIsLiveLoadSettling(true);
    void mk2Bridge()?.cancelPull?.();
    showToast(tr('toast.liveCancelling'), 'info');
  };

  // iOS/iPadOS LIVE MIDI: CoreMIDI is available on both devices, so enable
  // both directions (app pads -> MK2 MIDI notes, MK2 pads -> app samples)
  // without touching the USB storage/LIVE project paths.
  const iosMidiLiveActive = isIOSHost() && targetDevice === 'SP-404_MK2' && midiAppToHw;
  const toggleIosMidiLive = () => {
    if (!isIOSHost()) return;
    if (targetDevice !== 'SP-404_MK2') {
      showToast(tr('toast.liveMidiNoPort'), 'warn');
      return;
    }
    if (iosMidiLiveActive) {
      setMidiAppToHw(false);
      showToast(tr('toast.liveMidiOff'), 'info');
      return;
    }
    setMidiHwToApp(true);
    setMidiAppToHw(true);
    showToast(tr('toast.liveMidiOn'), 'info');
    void refreshMidiPorts()
      .then(() => {
        if (!midiEngine.listOutputs().length && !midiEngine.listInputs().length) {
          showToast(tr('toast.liveMidiNoPort'), 'warn');
        }
      })
      .catch(() => {});
  };

  const enableMk2Live = () => {
    setIsMk2LiveWarningOpen(false);
    if (mk2LiveUnavailable()) return;
    void openMk2ProjectPicker();
  };

  const disableMk2Live = () => {
    setMk2Mode('local');
    const snapshot = localProjectBeforeLiveRef.current;
    const bank = localBankBeforeLiveRef.current;
    localProjectBeforeLiveRef.current = null;
    localBankBeforeLiveRef.current = null;
    setDetailedPadNumber(null);
    setSelectedPads([]);
    setIsEditMode(false);
    setMk2Notice(null);
    setBpmCandidates(null);
    if (snapshot) {
      applySnapshot(snapshot);
      if (bank) setCurrentBank(bank);
      clearHistory();
      void clearLiveBackup().catch(() => {});
      setLiveBackupInfo(null);
      setIsLiveBackupPromptOpen(false);
      showToast(tr('toast.localRestored'), 'info');
    } else {
      showToast(tr('toast.localScratch'), 'info');
    }
  };

  // LOCAL segment: leave LIVE (no warning). LIVE segment: enter LIVE with the
  // warning, or choose another MK2 project while already LIVE.
  const toggleMk2Mode = () => {
    if (mk2Mode === 'live') {
      disableMk2Live();
      return;
    }
    if (mk2LiveUnavailable()) return;
    setIsMk2LiveWarningOpen(true);
  };

  const selectLiveMode = () => {
    if (mk2Mode === 'live') {
      void openMk2ProjectPicker();
      return;
    }
    if (mk2LiveUnavailable()) return;
    setIsMk2LiveWarningOpen(true);
  };

  // Robust multi-file batch import for any bank and starting pad
  // Ask where a multi-file drop should land when it does not fit the target
  // bank but the machine still has free pads in the banks before it.
  const askImportSpread = (info: {
    count: number;
    bank: BankId;
    here: number;
    other: number;
    banks: BankId[];
  }): Promise<ImportSpreadChoice> =>
    new Promise((resolve) => {
      spreadResolveRef.current = (choice) => {
        spreadResolveRef.current = null;
        setSpreadPrompt(null);
        resolve(choice);
      };
      setSpreadPrompt(info);
    });

  const handleBatchLoadFiles = async (
    rawFiles: File[],
    startingPad = 1,
    targetBankId: BankId = currentBank
  ) => {
    if (rawFiles.length === 0) return;

    // A dropped .spa / .spset is a complete project, not a sample. Route it
    // through the normal project loader so the target machine and audio are
    // restored exactly like Load → Open Project File.
    const droppedProject = rawFiles.find((f) => /\.(spa|spset)$/i.test(f.name));
    if (droppedProject) {
      await handleLoadProject(droppedProject);
      return;
    }

    stopPlaybackForImport();

    // Expand dropped ZIP archives so a full exported project round-trips.
    // Ignore companion files (.spset, .txt, README, macOS metadata) that are
    // not audio or native card payloads.
    const drop = (await expandDroppedArchives(rawFiles)).filter((entry) =>
      isImportableFile(entry.file)
    );
    if (drop.length === 0) return;

    const detected = detectArchiveDevice(drop);
    if (detected && HIDDEN_DEVICE_IDS.includes(detected)) {
      showToast(tr('toast.hiddenDevice', { device: DEVICE_PROFILES[detected].shortLabel }), 'warn');
      return;
    }
    if (detected && detected !== targetDevice) {
      const detectedProfile = DEVICE_PROFILES[detected];
      showToast(
        tr('toast.detectedProject', { device: detectedProfile.shortLabel }),
        'info'
      );
      // Native cards carry their own machine family. Switch first, then run the
      // importer again with the new device state so the card is placed natively.
      applyDeviceChange(detected, true);
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      await loadFolderHandlerRef.current(rawFiles, 1, detectedProfile.banks[0]);
      return;
    }
    if (detected === 'SP-404_MK2' && targetDevice === 'SP-404_MK2') {
      const handled = await handleMk2ProjectImport(drop);
      if (handled) return;
    }

    // Native by-name placement + native params (SP-404 SX/A, OG, SP-202, SP-505, SP-555).
    if (deviceSupportsNativeImport(targetDevice)) {
      const handled = await handleNativeProjectImport(drop);
      if (handled) return;
    }

    let files = drop.map((d) => d.file);
    // SP-303 native samples take the RDAC path (other devices reject .SP0)
    if (targetDevice === 'SP-303') {
      const sp0Files = files.filter((f) => /\.sp0$/i.test(f.name));
      if (sp0Files.length > 0) {
        await handleSp0Import(sp0Files, startingPad, targetBankId);
        files = files.filter((f) => !/\.sp0$/i.test(f.name));
        if (files.length === 0) return;
      }
    } else if (files.some((f) => /\.sp0$/i.test(f.name))) {
      showToast(tr('toast.sp0OnlyOn303'), 'warn');
      files = files.filter((f) => !/\.sp0$/i.test(f.name));
      if (files.length === 0) return;
    }
    // Native card markers are not audio; if they survived here they are unusable.
    files = files.filter((f) => !/\.(bin|smp|spd)$/i.test(f.name) && !/^pwdcheck/i.test(f.name));
    if (files.length === 0) {
      showToast(tr('toast.noImportableAudio'), 'warn');
      return;
    }
    setLedText('BAT');
    setLedSubtext('IMPORT');

    const maxPad = currentProfile.padCount;
    const targetRate = currentProfile.sampleRate;

    // A set can span banks: build the slot order from the requested bank/pad to
    // the end of the machine, so 30-40 files spill over instead of stopping.
    const bankOrder = currentProfile.banks as BankId[];
    const startBank = Math.max(0, bankOrder.indexOf(targetBankId));
    const slotOrder: { bank: BankId; pad: number }[] = [];
    for (let b = startBank; b < bankOrder.length; b++) {
      const bank = bankOrder[b];
      for (let pad = b === startBank ? startingPad : 1; pad <= maxPad; pad++) {
        slotOrder.push({ bank, pad });
      }
    }
    // Free pads sitting in the banks *before* the drop target. They are only
    // used when the user explicitly asks for a spread in the dialog below.
    const wrapOrder: { bank: BankId; pad: number }[] = [];
    for (let b = 0; b < startBank; b++) {
      const bank = bankOrder[b];
      for (let pad = 1; pad <= maxPad; pad++) wrapOrder.push({ bank, pad });
    }

    const draft: ProjectBanks = { ...banks };
    for (const bank of bankOrder) draft[bank] = { ...(banks[bank] || {}) };
    let placementOrder = slotOrder;
    const freeForward = slotOrder.filter((slot) => !draft[slot.bank][slot.pad]);
    const freeWrap = wrapOrder.filter((slot) => !draft[slot.bank][slot.pad]);
    if (files.length > freeForward.length && freeWrap.length > 0) {
      const choice = await askImportSpread({
        count: files.length,
        bank: targetBankId,
        here: freeForward.length,
        other: freeWrap.length,
        banks: bankOrder.slice(0, startBank),
      });
      if (choice === 'cancel') {
        showToast(tr('toast.importCancelledNothing'), 'info');
        return;
      }
      if (choice === 'all') placementOrder = [...slotOrder, ...wrapOrder];
    }
    const freeSlots = placementOrder.filter((slot) => !draft[slot.bank][slot.pad]);
    const targetSlots = placementOrder.slice(0, files.length);
    const conflicts = targetSlots.filter((slot) => draft[slot.bank][slot.pad]);

    // Dropping onto audio that is already there must never be silent: the demo
    // kit and drag & drop both destroyed work in tester reports.
    if (conflicts.length > 0) {
      const ok = window.confirm(
        tr('toast.conflictImportConfirm', {
          conflicts: conflicts.length,
          total: Math.min(files.length, slotOrder.length),
          device: currentProfile.shortLabel,
        })
      );
      if (!ok) {
        showToast(tr('toast.importCancelledNothing'), 'info');
        return;
      }
    }

    if (files.length > freeSlots.length) {
      const ok = window.confirm(
        tr('toast.notEnoughPadsConfirm', {
          device: currentProfile.shortLabel,
          free: freeSlots.length,
          count: files.length,
          first: placementOrder[0]?.bank ?? bankOrder[startBank],
          last: placementOrder[placementOrder.length - 1]?.bank ?? bankOrder[bankOrder.length - 1],
        })
      );
      if (!ok) {
        showToast(tr('toast.importCancelledNothing'), 'info');
        return;
      }
      files = files.slice(0, freeSlots.length);
    }

    let slotIndex = 0;
    let importedCount = 0;
    importCancelRef.current = false;
    setImportProgress({ done: 0, total: files.length, name: files[0]?.name || '' });

    for (let i = 0; i < files.length; i++) {
      if (importCancelRef.current) break;
      const file = files[i];

      const slot = freeSlots[slotIndex];
      if (!slot) {
        showToast(tr('toast.noFreePad', { device: currentProfile.shortLabel, count: importedCount }), 'info');
        break;
      }
      const { bank: slotBank, pad: curPad } = slot;

      try {
        setLedText(`P.${String(curPad).padStart(2, '0')}`);
        setLedSubtext(`IMPORT ${i + 1}/${files.length}`);
        if (file.size > 50 * 1024 * 1024) {
          showToast(tr('toast.largeFile', { size: (file.size / 1048576).toFixed(0) }), 'info');
        }
        const processed = await audioEngine.processAudioFile(file, targetRate);
        const trimForIOS = isIOSHost();
        const base64 = trimForIOS ? '' : await blobToBase64(processed.wavBlob);
        // Tempo detection for every module that stores a per-pad BPM
        // (MK2, SX/A, OG, 555). The 303 has no tempo field.
        let importedBpm = Math.round(mk2BankDefaults[targetBankId].tempo * 100);
        let detectedBpm = 0;
        if (targetDevice !== 'SP-303' && (targetDevice !== 'SP-404_MK2' || mk2AutoBpmRef.current)) {
          try {
            detectedBpm = analyzeBpm(processed.buffer, BPM_RANGES[bpmRangeRef.current]) ?? 0;
          } catch {
            detectedBpm = 0;
          }
          if (detectedBpm > 0) importedBpm = Math.round(detectedBpm * 100);
        }

        draft[slotBank][curPad] = {
          id: `sample_${Date.now()}_${slotBank}_${curPad}_${i}`,
          name: file.name.replace(/\.[^/.]+$/, ''),
          originalFileName: file.name,
          duration: processed.duration,
          channels: processed.channels,
          sampleRate: targetRate,
          bitDepth: 16,
          sizeBytes: processed.sizeBytes,
          waveform: processed.waveform,
          waveformPeaks: processed.waveformPeaks,
          audioBuffer: trimForIOS ? undefined : processed.buffer,
          wavBlob: processed.wavBlob,
          wavBase64: trimForIOS ? undefined : base64,
          updatedAt: Date.now(),
          mk2: targetDevice === 'SP-404_MK2'
            ? { ...DEFAULT_MK2_PAD_PARAMS, gate: mk2BankDefaults[targetBankId].gate, loop: mk2BankDefaults[targetBankId].loop, bpm: importedBpm }
            : undefined,
          // New pads start from the OEM defaults; bank switches are a force
          // layer applied at export, never baked into the pad.
          sx: targetDevice === 'SP-404_SX_A'
            ? { ...DEFAULT_SX_PAD_PARAMS, tempo: detectedBpm > 0 ? detectedBpm : DEFAULT_SX_PAD_PARAMS.tempo,
                tempoMode: detectedBpm > 0 ? 2 : DEFAULT_SX_PAD_PARAMS.tempoMode }
            : undefined,
          og: targetDevice === 'SP-404_OG'
            ? { ...DEFAULT_OG_PAD_PARAMS, tempo: detectedBpm > 0 ? detectedBpm : DEFAULT_OG_PAD_PARAMS.tempo,
                tempoMode: detectedBpm > 0 ? 2 : DEFAULT_OG_PAD_PARAMS.tempoMode }
            : undefined,
          sp555: targetDevice === 'SP-555'
            ? { ...DEFAULT_SP555_PAD_PARAMS, tempo: detectedBpm > 0 ? detectedBpm : DEFAULT_SP555_PAD_PARAMS.tempo,
                tempoMode: detectedBpm > 0 ? 2 : DEFAULT_SP555_PAD_PARAMS.tempoMode }
            : undefined,
        };
        importedCount++;
        slotIndex++;
        setImportProgress({ done: i + 1, total: files.length, name: file.name });
      } catch (err) {
        console.error('Batch import file error:', file.name, err);
        showToast(tr('toast.skippedDecode', { name: file.name }), 'warn');
      }
      // Yield to the UI between files so big batch imports don't freeze the app.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    setBanks(draft);
    setImportProgress(null);


    if (currentBank !== targetBankId) {
      setCurrentBank(targetBankId);
    }

    setLedText(`${targetBankId}.${String(importedCount).padStart(2, '0')}`);
    setLedSubtext('DONE');

    // Capacity first, then the success toast: a single toast slot means the
    // later message wins, and the warning is the one that matters.
    const after = calculateDeviceStorageInfo(draft, currentProfile);
    if (after.isExceeded) {
      showToast(
        `${importedCount} sample(s) imported, but the project is over the ` +
          `${currentProfile.shortLabel} capacity (${after.displayText}). ` +
          `Trim a few pads before writing the card.`,
        'warn'
      );
      return;
    }
    showToast(tr('toast.importedToBank', { count: importedCount, bank: targetBankId }), 'success');
  };

  // Keep the latest batch-importer available to the folder loader after a
  // programmatic device switch has rendered.
  loadFolderHandlerRef.current = handleBatchLoadFiles;

  // Centralised Load → native folder. Detect the hardware family from marker
  // files, switch to that machine if needed, then run the normal native import.
  useEffect(() => {
    if (!isNativeFileHost()) return;
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
      // A pad "replace" input must not raise the project-reading overlay.
      if (target.dataset.projectInput !== 'true') return;
      projectPickPendingRef.current = true;
      setProjectLoadStage(tr('card.loading'));
      // Safety: never leave the notice up if the picker never returns.
      window.setTimeout(() => {
        if (!projectImportRunningRef.current) {
          projectPickPendingRef.current = false;
          setProjectLoadStage(null);
        }
      }, 120000);
    };
    // Do not clear the notice on window focus: iOS returns focus from the
    // folder picker before it has finished enumerating a card, then the loader
    // raises the notice again. That made "Reading the project…" blink. A
    // cancelled picker is handled by pointerdown/visibilitychange, and the
    // overlay itself is clickable to dismiss.
    // A picked file hands over to the loader: drop the "reading" notice at
    // once. Without this, choosing files through a dialog that does not go
    // through the folder loader (e.g. the project file input) left the notice
    // on screen after the project was already loaded behind it.
    const onChange = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'file') return;
      const count = target.files?.length || 0;
      if (count === 0) {
        projectPickPendingRef.current = false;
        setProjectLoadStage(null);
        return;
      }
      window.setTimeout(() => {
        if (!projectImportRunningRef.current) {
          projectPickPendingRef.current = false;
          setProjectLoadStage(null);
        }
      }, 600);
    };
    // Cancelling the picker must clear the notice as soon as the user touches
    // the screen again (some iPadOS/iOS builds do not send a focus event).
    const clearPending = () => {
      if (projectPickPendingRef.current && !projectImportRunningRef.current) {
        projectPickPendingRef.current = false;
        setProjectLoadStage(null);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') clearPending();
    };
    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('pointerdown', clearPending, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('pointerdown', clearPending, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleLoadFolder = async (files: File[]) => {
    if (files.length === 0) return;
    // Card/project folder imports can take a while before the pad view opens.
    showToast(tr('toast.importStarted', { count: files.length }), 'info');
    setLedText('IMP');
    setLedSubtext('CARD');
    projectImportRunningRef.current = true;
    projectPickPendingRef.current = false;
    setProjectLoadStage(tr('card.loading'));
    // Two animation frames + a short pause: the overlay is guaranteed to be
    // composited before the (synchronous) device detection and the decoding.
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.setTimeout(resolve, 40);
        });
      });
    });
    const entries = files.map((file) => ({
      name: file.name,
      path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      size: file.size,
      file,
    }));
    const detected = detectArchiveDevice(entries);
    const abortFolderLoad = () => {
      projectImportRunningRef.current = false;
      projectPickPendingRef.current = false;
      setProjectLoadStage(null);
    };
    // iPad: a card folder carries no project-name metadata. Use the selected
    // folder name as the Set Name so the ZIP export is named after the project
    // instead of keeping a stale "A" from a previous set.
    if (isIOSHost() && detected) {
      const rootName = entries
        .map((entry) => entry.path.split('/').filter(Boolean)[0] || '')
        .find(
          (name) =>
            name.length > 0 &&
            !/^(ROLAND|SMPL|IMPORT|PAD_INFO|SP-404SX|SP-404|SP-555|SP-303|SP-404MKII)$/i.test(name)
        );
      if (rootName) {
        setNameRef.current = rootName;
        setSetName(rootName);
      }
    }
    if (!detected) {
      showToast(
        tr('toast.noNativeProject'),
        'warn'
      );
      abortFolderLoad();
      return;
    }
    if (HIDDEN_DEVICE_IDS.includes(detected)) {
      showToast(tr('toast.hiddenDevice', { device: DEVICE_PROFILES[detected].shortLabel }), 'warn');
      abortFolderLoad();
      return;
    }

    const profile = DEVICE_PROFILES[detected];
    try {
    // Keep the pattern files of a locally imported MK2 project so the Patterns
    // view can show them without the machine (iPad).
    const bmp = files.filter((file) => /^(startup|screen_saver)_\d+\.bmp$/i.test(file.name));
    if (bmp.length > 0) {
      const parsedBmp: { name: string; data: Uint8Array }[] = [];
      for (const file of bmp) {
        try {
          parsedBmp.push({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
        } catch {
          /* one unreadable picture must not block the import */
        }
      }
      setMk2LocalPictures(parsedBmp.length > 0 ? parsedBmp : null);
    } else {
      setMk2LocalPictures(null);
    }
    const ptn = files.filter((file) => /^PTN\d{5}\.BIN$/i.test(file.name));
    if (ptn.length > 0) {
      const parsed: { name: string; data: Uint8Array }[] = [];
      for (const file of ptn) {
        try {
          parsed.push({ name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
        } catch {
          /* one unreadable pattern must not block the import */
        }
      }
      setMk2LocalPatterns(parsed.length > 0 ? parsed : null);
    } else {
      setMk2LocalPatterns(null);
    }
    // Explicit Load replaces the current project, even on the same device.
    applyDeviceChange(detected, true);
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    await loadFolderHandlerRef.current(files, 1, profile.banks[0]);
    } finally {
      projectImportRunningRef.current = false;
      setProjectLoadStage(null);
    }
  };

  // Dropping files directly on a bank tab in the BankBar
  const handleDropFilesOnBank = (bank: BankId, files: File[]) => {
    setCurrentBank(bank);
    handleBatchLoadFiles(files, 1, bank);
  };

  // Reorder / Swap pads via Drag & Drop
  const handleDropMove = (
    sourceBank: BankId,
    sourcePad: number,
    targetBank: BankId,
    targetPad: number
  ) => {
    if (sourceBank === targetBank && sourcePad === targetPad) return;

    // A move swaps the samples under the voices that may still be playing:
    // stop both pads first, otherwise the sound keeps ringing with no pad able
    // to stop it.
    const sourceKey = padPlaybackKey(sourceBank, sourcePad);
    const targetKey = padPlaybackKey(targetBank, targetPad);
    if (playingKeysRef.current.has(sourceKey) || playingKeysRef.current.has(targetKey)) {
      audioEngine.stop(sourceKey);
      audioEngine.stop(targetKey);
      markPadStopped(sourceBank, sourcePad);
      markPadStopped(targetBank, targetPad);
    }

    setBanks((prev) => {
      const sourceSample = prev[sourceBank]?.[sourcePad];
      if (!sourceSample) return prev;

      const targetSample = prev[targetBank]?.[targetPad] || null;

      // Inside same bank: swap
      if (sourceBank === targetBank) {
        const updatedCurrent = {
          ...prev[sourceBank],
          [sourcePad]: targetSample,
          [targetPad]: sourceSample,
        };
        return {
          ...prev,
          [sourceBank]: updatedCurrent,
        };
      }

      // Across banks
      return {
        ...prev,
        [sourceBank]: {
          ...prev[sourceBank],
          [sourcePad]: targetSample,
        },
        [targetBank]: {
          ...prev[targetBank],
          [targetPad]: sourceSample,
        },
      };
    });

    const isSwap = !!banks[targetBank]?.[targetPad];
    setLedText(isSwap ? 'SWAP' : 'MOVE');
    setLedSubtext('DONE');
    showToast(
      isSwap
        ? `Pads swapped: ${sourceBank}${sourcePad} ⇄ ${targetBank}${targetPad}`
        : `Pad moved: ${sourceBank}${sourcePad} ➜ ${targetBank}${targetPad}`,
      'info'
    );
  };

  // Dropping a pad onto a bank in the BankBar
  const handleDropPadOnBank = (
    sourceBank: BankId,
    sourcePad: number,
    targetBank: BankId
  ) => {
    if (sourceBank === targetBank) return;

    setBanks((prev) => {
      const sourceSample = prev[sourceBank]?.[sourcePad];
      if (!sourceSample) return prev;

      const maxPad = currentProfile.padCount;
      const targetObj = { ...(prev[targetBank] || {}) };
      let freePad = 1;
      while (freePad <= maxPad && targetObj[freePad]) {
        freePad++;
      }

      if (freePad > maxPad) {
        showToast(tr('toast.bankFull', { bank: targetBank, max: maxPad }), 'warn');
        return prev;
      }

      return {
        ...prev,
        [sourceBank]: {
          ...prev[sourceBank],
          [sourcePad]: null,
        },
        [targetBank]: {
          ...prev[targetBank],
          [freePad]: sourceSample,
        },
      };
    });

    setCurrentBank(targetBank);
    showToast(tr('toast.padMoved', { from: `${sourceBank}${sourcePad}`, to: targetBank }), 'success');
  };

  // Load Built-in Demo Kit with model-specific pad count & sample rate
  const handleLoadDemoKit = async () => {
    // The demo kit replaces the whole current bank. Ask before destroying work.
    const occupied = Object.values(banks[currentBank] || {}).filter(Boolean).length;
    if (occupied > 0) {
      const ok = window.confirm(
        `Load the demo kit into bank [${currentBank}]?\n\n` +
          `The ${occupied} pad(s) currently in this bank will be replaced. ` +
          `Nothing is written to a card.\n\n` +
          `Use Undo (Cmd/Ctrl+Z) if you change your mind.`
      );
      if (!ok) {
        showToast(tr('toast.demoCancelled'), 'info');
        return;
      }
    }
    setLedText('DEMO');
    setLedSubtext('LOAD');
    try {
      const demoBank = await generateFullDemoBank(
        currentProfile.padCount,
        currentProfile.sampleRate
      );
      setBanks((prev) => ({
        ...prev,
        [currentBank]: demoBank,
      }));
      setLedText(`${currentBank}.${String(currentProfile.padCount).padStart(2, '0')}`);
      setLedSubtext('READY');
      showToast(
        tr('toast.demoKitLoaded', {
          bank: currentBank,
          pads: currentProfile.padCount,
          rate: currentProfile.sampleRate,
        }),
        'success'
      );
    } catch (err) {
      console.error('Demo kit error:', err);
      setLedText('ERR');
      showToast(tr('toast.demoError'), 'warn');
    }
  };

  // Multi-pad selection toggle
  const handleToggleSelect = (padNumber: number) => {
    setSelectedPads((prev) =>
      prev.includes(padNumber) ? prev.filter((p) => p !== padNumber) : [...prev, padNumber]
    );
    setLedText(`${currentBank}.${String(padNumber).padStart(2, '0')}`);
    setLedSubtext('SELECT');
  };

  // Clear single pad
  const handleClearPad = (padNumber: number) => {
    if (playingKeys.has(padPlaybackKey(currentBank, padNumber))) {
      handleStopPad(padNumber);
    }
    setBanks((prev) => ({
      ...prev,
      [currentBank]: {
        ...prev[currentBank],
        [padNumber]: null,
      },
    }));
    showToast(tr('toast.padCleared', { bank: currentBank, pad: padNumber }), 'info');
  };

  // Rename single sample
  const handleRenamePad = (padNumber: number, newName: string) => {
    setBanks((prev) => {
      const current = prev[currentBank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: {
            ...current,
            name: newName,
            updatedAt: Date.now(),
          },
        },
      };
    });
    showToast(tr('toast.renamed'), 'success');
  };

  // Debounced write of pad parameters to the MK2. Boolean flags go out at
  // once (the user expects the LED to move immediately); numeric sliders are
  // coalesced over 250 ms.
  const mk2WriteQueueRef = useRef<
    Map<number, { patch: Record<string, number | boolean>; timer: number | null }>
  >(new Map());

  useEffect(() => {
    if (mk2Mode !== 'local') return;
    for (const entry of mk2WriteQueueRef.current.values()) {
      if (entry.timer) window.clearTimeout(entry.timer);
    }
    mk2WriteQueueRef.current.clear();
  }, [mk2Mode]);

  const queueMk2PadWrite = (padIndex: number, patch: Record<string, number | boolean>) => {
    // LOCAL is strictly one-way (MK2 -> app). Only LIVE writes app edits.
    if (targetDevice !== 'SP-404_MK2' || mk2ModeRef.current !== 'live') return;
    const bridge = mk2Bridge();
    if (!bridge?.padWrite) return;
    const immediate = [
      'gate',
      'loop',
      'reverse',
      'pingPong',
      'fixedVelocity',
      'chromaticMode',
      'bpmSync',
    ].some((k) => k in patch);
    const entry =
      mk2WriteQueueRef.current.get(padIndex) ?? { patch: {}, timer: null };
    Object.assign(entry.patch, patch);
    if (entry.timer) window.clearTimeout(entry.timer);
    const flush = () => {
      mk2WriteQueueRef.current.delete(padIndex);
      // The user may have switched back to LOCAL or to another module while
      // this was debounced.
      if (targetDeviceRef.current !== 'SP-404_MK2' || mk2ModeRef.current !== 'live') return;
      const payload = {
        padIndex,
        expectedProject: mk2LiveCurrentRef.current || undefined,
        ...entry.patch,
      };
      void bridge
        .padWrite(payload)
        .then((res) => {
          // The MK2 is simply not connected: no write happened, nothing to
          // report. The pad flag stays local until the device is back.
          if (!res.ok && res.reason === 'not-connected') return;
          if (!res.ok && res.reason === 'empty-pad') {
            setMk2Notice('Pad vide sur la MK2 : ce réglage sera appliqué à l’export.');
            return;
          }
          if (!res.ok) {
            const applied = res.applied?.length ? ` · ${res.applied.join(', ')}` : '';
            setMk2Notice(
              `MK2 : écriture impossible (${res.reason})${res.message ? ` — ${res.message}` : ''}${applied}`
            );
            // Keep the launch's notice style too (visible outside the modal).
            showToast(
              `MK2 write failed (${res.reason})${res.message ? `: ${res.message}` : ''}`,
              'warn'
            );
            return;
          }
          if (res.occupied === false) {
            setMk2Notice('Pad vide sur la MK2 : ce réglage sera appliqué à l’export.');
            return;
          }
          if (res.vinylOffFailed) {
            setMk2Notice('MK2 : VINYL OFF n’a pas été appliqué (la machine a gardé VINYL ON).');
            showToast(tr('toast.vinylOffNotApplied'), 'warn');
            return;
          }
          if (res.vinylApplied === false) {
            setMk2Notice('MK2 : VINYL n’a pas été appliqué — la machine a gardé son état.');
            showToast(tr('toast.vinylNotApplied'), 'warn');
            return;
          }
          // The new value was read back, but report a dead link separately:
          // readback success and link availability are two distinct facts.
          if (res.linkClosedAfter) {
            setMk2Notice(
              'MK2 : valeur relue, mais le lien USB s’est fermé après la relecture — reconnectez avant toute nouvelle action.'
            );
            showToast('MK2: readback OK, USB link closed after readback', 'warn');
          } else if (res.errors?.length) {
            setMk2Notice(`MK2 : étape non confirmée (${res.errors.map((e) => `${e.op}: ${e.error}`).join('; ')}).`);
          } else {
            setMk2Notice(null);
          }
          // Use the block the device just sent back: this is what makes the
          // control show the real value without closing the window.
          if (res.state) applyMk2PadStateToBanks(res.state, false);
          if (res.flagsApplied === false) {
            // Fixed Velocity is not stored by every firmware revision. Say so
            // instead of pretending the machine took it.
            setMk2Notice(
              'MK2 : la machine n’a pas gardé Fixed Velocity / Chromatic — le réglage reste dans l’app et dans l’export.'
            );
            showToast(tr('toast.mk2FlagsNotApplied'), 'warn');
          }
        })
        .catch(() => {
          setMk2Notice('MK2 : écriture impossible.');
          showToast(tr('toast.mk2WriteFailed'), 'warn');
        });
    };
    if (immediate) {
      entry.timer = null;
      mk2WriteQueueRef.current.set(padIndex, entry);
      flush();
      return;
    }
    entry.timer = window.setTimeout(flush, 250);
    mk2WriteQueueRef.current.set(padIndex, entry);
  };

  // Update MK2 per-pad params. Link groups are capped at 4 pads and mute
  // groups at 16 pads, matching the hardware and the group matrix.
  const handleMk2PadChange = (padNumber: number, params: Mk2PadParams) => {
    const current = banks[currentBank]?.[padNumber];
    if (!current) return;
    const prevLink = current.mk2?.linkGroup ?? 0;
    if (params.linkGroup !== prevLink && params.linkGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === currentBank && p === padNumber) continue;
          if (bankPads[p]?.mk2?.linkGroup === params.linkGroup) count++;
        }
      }
      if (count >= 4) {
        showToast(tr('toast.linkFull', { group: MK2_MUTE_GROUP_NAMES[params.linkGroup] ?? params.linkGroup }), 'warn');
        return;
      }
    }
    const prevMute = current.mk2?.muteGroup ?? 0;
    if (params.muteGroup !== prevMute && params.muteGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === currentBank && p === padNumber) continue;
          if (bankPads[p]?.mk2?.muteGroup === params.muteGroup) count++;
        }
      }
      if (count >= 16) {
        showToast(tr('toast.muteFull', { group: MK2_MUTE_GROUP_NAMES[params.muteGroup] ?? params.muteGroup }), 'warn');
        return;
      }
    }
    setBanks((prev) => {
      const latest = prev[currentBank]?.[padNumber];
      if (!latest) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: { ...latest, mk2: params, updatedAt: Date.now() },
        },
      };
    });

    // Mirror the pad parameters to the MK2. The vendor link writes them through
    // the documented parameter packets, so the machine and the app stay in sync
    // instead of drifting until the next export. Numeric controls are debounced
    // so dragging a slider does not flood the serial link.
    if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
    const prev = current.mk2 ?? DEFAULT_MK2_PAD_PARAMS;
    const patch: Record<string, number | boolean> = {};
    if (params.volume !== prev.volume) patch.volume = params.volume;
    if (params.pan !== prev.pan) patch.pan = params.pan;
    if (params.pitch !== prev.pitch) patch.pitch = params.pitch;
    if (params.fine !== prev.fine) patch.fine = params.fine;
    if (params.bpm !== prev.bpm) patch.bpm = params.bpm;
    if (params.gate !== prev.gate) patch.gate = !!params.gate;
    if (params.loop !== prev.loop) patch.loop = !!params.loop;
    if (params.release !== prev.release) patch.release = params.release;
    if (params.muteGroup !== prev.muteGroup) patch.muteGroup = params.muteGroup;
    if (params.linkGroup !== prev.linkGroup) patch.linkGroup = params.linkGroup;
    if (params.bus !== prev.bus) patch.bus = params.bus;
    if (params.vinyl !== prev.vinyl) {
      // The main process needs the current PITCH/FINE to compute the VINYL
      // SPEED (and to restore them when switching back to SEMI). When leaving
      // VINYL, hand it the stored Time Stretch instead of resetting to 100%.
      patch.vinyl = !!params.vinyl;
      patch.pitch = params.pitch;
      patch.fine = params.fine;
      if (!params.vinyl) patch.timeStretch = params.timeStretch;
    }
    if (params.reverse !== prev.reverse || params.pingPong !== prev.pingPong) {
      patch.reverse = !!params.reverse;
      patch.pingPong = !!params.pingPong;
    }
    if (
      params.fixedVelocity !== prev.fixedVelocity ||
      params.chromaticMode !== prev.chromaticMode
    ) {
      patch.fixedVelocity = !!params.fixedVelocity;
      patch.chromaticMode = params.chromaticMode;
    }
    if (params.bpmSync !== prev.bpmSync) {
      patch.bpmSync = !!params.bpmSync;
      // Leaving BPM Sync reactivates the stored Time Stretch on the machine.
      if (!params.bpmSync) patch.timeStretch = params.timeStretch;
    }
    if (params.timeStretch !== prev.timeStretch) patch.timeStretch = params.timeStretch;
    if (params.roll !== prev.roll) patch.roll = params.roll;
    if (params.attack !== prev.attack) patch.attack = params.attack;
    if (params.hold !== prev.hold) patch.hold = params.hold;
    if (params.groove !== prev.groove) patch.groove = params.groove;
    if (params.rate !== prev.rate) patch.rate = params.rate - 8;
    if (params.humanize !== prev.humanize) patch.humanize = params.humanize;
    if (Object.keys(patch).length > 0) {
      const padIndex = ALL_BANK_IDS.indexOf(currentBank) * 16 + (padNumber - 1);
      queueMk2PadWrite(padIndex, patch);
    }
  };

  // Copy a whole pad (audio + settings) to another slot. This is the Pad
  // Options counterpart of the Edit-mode Copy action, for a single pad.
  const handleCopyPad = (
    sourceBank: BankId,
    sourcePad: number,
    targetBank: BankId,
    targetPad: number
  ) => {
    if (sourceBank === targetBank && sourcePad === targetPad) return;
    const source = banks[sourceBank]?.[sourcePad];
    if (!source) {
      showToast(tr('toast.copyPadEmpty'), 'warn');
      return;
    }
    const target = banks[targetBank]?.[targetPad];
    const ok = window.confirm(
      `Copy pad ${sourceBank}${String(sourcePad).padStart(2, '0')} to ` +
        `${targetBank}${String(targetPad).padStart(2, '0')}?\n\n` +
        (target ? 'The target pad will be replaced.\n\n' : '') +
        (targetDevice === 'SP-404_MK2'
          ? 'This copies the pad in the app project. To copy the audio on the MK2 itself, ' +
            'select the copied pad and use SEND PAD TO MK2.'
          : 'The audio and all playback settings are copied.')
    );
    if (!ok) return;
    scheduleHistory();
    setBanks((prev) => {
      const src = prev[sourceBank]?.[sourcePad];
      if (!src) return prev;
      const copy: PadSample = {
        ...src,
        id: `copy_${Date.now()}_${targetBank}_${targetPad}`,
        updatedAt: Date.now(),
        mk2: src.mk2 ? { ...src.mk2 } : undefined,
        sx: src.sx ? { ...src.sx } : undefined,
        og: src.og ? { ...src.og } : undefined,
        sp303: src.sp303 ? { ...src.sp303 } : undefined,
        sp555: src.sp555 ? { ...src.sp555 } : undefined,
      };
      return {
        ...prev,
        [targetBank]: { ...prev[targetBank], [targetPad]: copy },
      };
    });
    showToast(
      tr('toast.padCopied', {
        from: `${sourceBank}${String(sourcePad).padStart(2, '0')}`,
        to: `${targetBank}${String(targetPad).padStart(2, '0')}`,
      }),
      'success'
    );
  };

  // Copy only the playback settings of a pad to another pad. The target keeps
  // its own audio/name; this is the non-destructive counterpart of MOVE.
  const handleCopyPadSettings = (
    sourceBank: BankId,
    sourcePad: number,
    targetBank: BankId,
    targetPad: number
  ) => {
    if (sourceBank === targetBank && sourcePad === targetPad) return;
    const source = banks[sourceBank]?.[sourcePad];
    const target = banks[targetBank]?.[targetPad];
    if (!source) {
      showToast(tr('toast.copySettingsEmpty'), 'warn');
      return;
    }
    if (!target) {
      showToast(tr('toast.copySettingsTargetEmpty'), 'warn');
      return;
    }
    const ok = window.confirm(
      `Copy the playback settings of ${sourceBank}${String(sourcePad).padStart(2, '0')} ` +
        `to ${targetBank}${String(targetPad).padStart(2, '0')}?\n\n` +
        'The target keeps its own audio and name; only the module settings are replaced.'
    );
    if (!ok) return;
    scheduleHistory();
    setBanks((prev) => {
      const src = prev[sourceBank]?.[sourcePad];
      const dst = prev[targetBank]?.[targetPad];
      if (!src || !dst) return prev;
      const next: PadSample = { ...dst, updatedAt: Date.now() };
      if (targetDevice === 'SP-404_MK2') next.mk2 = src.mk2 ? { ...src.mk2 } : undefined;
      else if (targetDevice === 'SP-404_SX_A') next.sx = src.sx ? { ...src.sx } : undefined;
      else if (targetDevice === 'SP-404_OG') next.og = src.og ? { ...src.og } : undefined;
      else if (targetDevice === 'SP-303') next.sp303 = src.sp303 ? { ...src.sp303 } : undefined;
      else if (targetDevice === 'SP-555') next.sp555 = src.sp555 ? { ...src.sp555 } : undefined;
      return {
        ...prev,
        [targetBank]: { ...prev[targetBank], [targetPad]: next },
      };
    });
    // On the MK2 the settings live on the machine too: mirror the whole pad
    // parameter set to the target so app and hardware do not drift.
    if (targetDevice === 'SP-404_MK2') {
      const src = source.mk2 ?? DEFAULT_MK2_PAD_PARAMS;
      const targetIndex =
        ALL_BANK_IDS.indexOf(targetBank) * 16 + (targetPad - 1);
      queueMk2PadWrite(targetIndex, {
        volume: src.volume,
        pan: src.pan,
        pitch: src.pitch,
        fine: src.fine,
        bpm: src.bpm,
        gate: src.gate,
        loop: src.loop,
        release: src.release,
        muteGroup: src.muteGroup,
        linkGroup: src.linkGroup,
        bus: src.bus,
        reverse: src.reverse,
        pingPong: src.pingPong,
        vinyl: src.vinyl,
      });
    }
    showToast(
      tr('toast.settingsCopied', {
        from: `${sourceBank}${String(sourcePad).padStart(2, '0')}`,
        to: `${targetBank}${String(targetPad).padStart(2, '0')}`,
      }),
      'success'
    );
  };

  // Host-side BPM analysis, shared by every module that has a tempo field.
  const currentPadBpm = useCallback(
    (padNumber: number): number => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return 120;
      if (targetDevice === 'SP-404_MK2') {
        return (sample.mk2?.bpm ?? DEFAULT_MK2_PAD_PARAMS.bpm) / 100;
      }
      if (targetDevice === 'SP-404_SX_A') return sample.sx?.tempo ?? DEFAULT_SX_PAD_PARAMS.tempo;
      if (targetDevice === 'SP-404_OG') return sample.og?.tempo ?? DEFAULT_OG_PAD_PARAMS.tempo;
      if (targetDevice === 'SP-555') return sample.sp555?.tempo ?? DEFAULT_SP555_PAD_PARAMS.tempo;
      return 120;
    },
    [banks, currentBank, targetDevice]
  );

  const applyPadBpm = useCallback(
    (padNumber: number, bpm: number): boolean => {
      if (targetDevice === 'SP-404_MK2') {
        const sample = banks[currentBank]?.[padNumber];
        handleMk2PadChange(padNumber, {
          ...DEFAULT_MK2_PAD_PARAMS,
          ...sample?.mk2,
          bpm: Math.round(bpm * 100),
        });
        return true;
      }
      const rounded = Math.round(bpm * 10) / 10;
      let applied = false;
      setBanks((prev) => {
        const sample = prev[currentBank]?.[padNumber];
        if (!sample) return prev;
        const next = { ...sample, updatedAt: Date.now() } as typeof sample;
        if (targetDevice === 'SP-404_SX_A') {
          next.sx = { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, tempo: rounded };
          applied = true;
        } else if (targetDevice === 'SP-404_OG') {
          next.og = { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, tempo: rounded };
          applied = true;
        } else if (targetDevice === 'SP-555') {
          next.sp555 = { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, tempo: rounded };
          applied = true;
        } else {
          return prev;
        }
        return { ...prev, [currentBank]: { ...prev[currentBank], [padNumber]: next } };
      });
      return applied;
    },
    [banks, currentBank, targetDevice, handleMk2PadChange]
  );

  const detectPadBpm = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return;
      setBpmAnalysisPad(padNumber);
      try {
        const buffer = await resolveSampleAudioBuffer(currentBank, padNumber, sample);
        if (!buffer) {
          showToast(tr('toast.bpmUnavailable'), 'warn');
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 30));
        const candidates = analyzeBpmCandidates(buffer, BPM_RANGES[bpmRangeRef.current]);
        if (candidates.length === 0) {
          showToast(tr('toast.bpmNone'), 'warn');
          return;
        }
        const bpm = candidates[0].bpm;
        setBpmCandidates({ pad: padNumber, list: candidates.map((c) => c.bpm) });
        if (!applyPadBpm(padNumber, bpm)) {
          showToast(tr('toast.bpmNoStore'), 'warn');
          return;
        }
        showToast(tr('toast.bpmDetected', { bpm: bpm.toFixed(1) }), 'success');
      } catch {
        showToast(tr('toast.bpmReadFailed'), 'warn');
      } finally {
        setBpmAnalysisPad(null);
      }
    },
    [banks, currentBank, resolveSampleAudioBuffer, applyPadBpm, showToast]
  );

  const setPadBpmFromLength = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return;
      try {
        const buffer = await resolveSampleAudioBuffer(currentBank, padNumber, sample);
        if (!buffer) {
          showToast(tr('toast.bpmLenUnavailable'), 'warn');
          return;
        }
        const bpm = bpmFromLength(buffer.length, buffer.sampleRate, currentPadBpm(padNumber));
        if (!bpm) {
          showToast(tr('toast.bpmLenFailed'), 'warn');
          return;
        }
        if (!applyPadBpm(padNumber, bpm)) {
          showToast(tr('toast.bpmNoStore'), 'warn');
          return;
        }
        showToast(tr('toast.bpmLengthDetected', { bpm: bpm.toFixed(1) }), 'success');
      } catch {
        showToast(tr('toast.bpmLengthFailed'), 'warn');
      }
    },
    [banks, currentBank, resolveSampleAudioBuffer, currentPadBpm, applyPadBpm, showToast]
  );

  const scaleBpm = useCallback(
    (padNumber: number, factor: number) => {
      const next = currentPadBpm(padNumber) * factor;
      if (!Number.isFinite(next) || next < 40 || next > 300) {
        showToast(tr('toast.bpmOutOfRange'), 'warn');
        return;
      }
      if (!applyPadBpm(padNumber, next)) return;
      showToast(tr('toast.bpmSet', { bpm: next.toFixed(1) }), 'success');
    },
    [currentPadBpm, applyPadBpm, showToast]
  );

  const pickBpm = useCallback(
    (padNumber: number, bpm: number) => {
      if (!applyPadBpm(padNumber, bpm)) return;
      showToast(tr('toast.bpmSet', { bpm: bpm.toFixed(1) }), 'success');
    },
    [applyPadBpm, showToast]
  );

  const padIndexFor = (padNumber: number) =>
    ALL_BANK_IDS.indexOf(currentBank) * 16 + (padNumber - 1);

  // Select the pad on the hardware when its editor opens (F8 7F).
  const selectPadOnMk2 = useCallback(
    (padNumber: number) => {
      // LOCAL: the MK2 drives the app, not the other way around.
      if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
      const bridge = mk2Bridge();
      if (!bridge?.selectPad) return;
      void bridge.selectPad(padIndexFor(padNumber)).catch(() => {});
    },
    [targetDevice, currentBank, mk2Mode]
  );

  // Audition the pad on the device itself (8E / 8F).
  const previewOnMk2 = useCallback(
    (padNumber: number, play: boolean) => {
      if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
      const bridge = mk2Bridge();
      if (!bridge?.preview) return;
      void bridge
        .preview({ padIndex: padIndexFor(padNumber), play })
        .then((res) => {
          if (!res.ok && res.reason !== 'not-connected') {
            showToast(tr('toast.mk2PreviewFailed'), 'warn');
          }
        })
        .catch(() => {});
    },
    [targetDevice, currentBank, mk2Mode, showToast]
  );

  // Waveform of an MK2 pad. The device's own peaks request can return data
  // from a previously loaded project, so compute it from the SMP/WAV instead.
  const loadMk2Waveform = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample || targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
      try {
        let precise: number[] | null = null;
        if (sample.audioBuffer) {
          precise = audioEngine.extractWaveformPeaks(sample.audioBuffer, 1024);
        } else if (sample.wavBlob) {
          precise = await extractWavBlobWaveformPeaks(sample.wavBlob, 1024);
          if (!precise) {
            const buf = await audioEngine
              .getAudioContext()
              .decodeAudioData(await sample.wavBlob.arrayBuffer());
            precise = audioEngine.extractWaveformPeaks(buf, 1024);
          }
        } else if (sample.wavBase64) {
          const blob = base64ToBlob(sample.wavBase64);
          precise = await extractWavBlobWaveformPeaks(blob, 1024);
          if (!precise) {
            const buf = await audioEngine
              .getAudioContext()
              .decodeAudioData(await blob.arrayBuffer());
            precise = audioEngine.extractWaveformPeaks(buf, 512);
          }
        } else if (sample.sourceFormat === 'mk2-smp' && sample.sourceFile) {
          const header = await readMk2SmpHeader(sample.sourceFile);
          precise = await extractMk2SmpWaveformPeaksCached(sample.sourceFile, header, 1024);
        }
        if (!precise || precise.length < 8) {
          showToast(tr('toast.waveformUnavailable'), 'warn');
          return;
        }
        const waveform: number[] = [];
        for (let p = 0; p < precise.length; p += 2) {
          waveform.push(Math.max(Math.abs(precise[p]), Math.abs(precise[p + 1])));
        }
        setBanks((prev) => {
          const current = prev[currentBank]?.[padNumber];
          if (!current) return prev;
          return {
            ...prev,
            [currentBank]: {
              ...prev[currentBank],
              [padNumber]: {
                ...current,
                waveform,
                waveformPeaks: precise!,
                updatedAt: Date.now(),
              },
            },
          };
        });
        showToast(tr('toast.waveformLoaded'), 'success');
      } catch {
        showToast(tr('toast.waveformUnavailable'), 'warn');
      }
    },
    [banks, currentBank, targetDevice, mk2Mode, showToast]
  );

  const editPadAudio = useCallback(
    async (
      padNumber: number,
      kind: 'normalize' | 'fadeIn' | 'fadeOut' | 'trim' | 'truncate' | 'emphasis',
      options?: { start?: number; end?: number },
      ui?: { silent?: boolean }
    ): Promise<boolean> => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return false;
      try {
        let hydrated = sample;
        if (!hydrated.audioBuffer) {
          hydrated = await hydrateLazySample(currentBank, padNumber, hydrated);
        }
        if (!hydrated.audioBuffer) {
          // WAV-only pads restored from .spa/.spset: decode the stored blob.
          const blob =
            hydrated.wavBlob ??
            (hydrated.wavBase64 ? base64ToBlob(hydrated.wavBase64) : null);
          if (blob) {
            const buf = await audioEngine
              .getAudioContext()
              .decodeAudioData(await blob.arrayBuffer());
            hydrated = {
              ...hydrated,
              audioBuffer: buf,
              duration: buf.length / buf.sampleRate,
              channels: buf.numberOfChannels >= 2 ? 2 : 1,
              sampleRate: buf.sampleRate,
            };
          }
        }
        const src = hydrated.audioBuffer;
        if (!src) {
          if (!ui?.silent) showToast(tr('toast.audioUnavailable'), 'warn');
          return false;
        }
        const ctx = audioEngine.getAudioContext();
        const out = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
        let peak = 0;
        for (let c = 0; c < src.numberOfChannels; c++) {
          const d = src.getChannelData(c);
          for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
        }
        const gain = kind === 'normalize' && peak > 0 ? 0.98 / peak : 1;
        const fadeSamples = Math.min(
          Math.floor((src.sampleRate * fadeMsRef.current) / 1000),
          Math.floor(src.length / 2)
        );
        // Trim silence: keep a 20 ms margin around the audible part.
        let trimStart = 0;
        let trimEnd = src.length;
        if (kind === 'truncate') {
          const startIdx = Math.max(
            0,
            Math.min(src.length - 1, Math.round((options?.start ?? 0) * src.sampleRate))
          );
          const endIdx = Math.max(
            startIdx + 1,
            Math.min(
              src.length,
              Math.round((options?.end ?? src.duration) * src.sampleRate)
            )
          );
          if (endIdx - startIdx < src.sampleRate * 0.01) {
            if (!ui?.silent) showToast(tr('toast.truncateTooShort'), 'warn');
            return false;
          }
          trimStart = startIdx;
          trimEnd = endIdx;
        } else if (kind === 'trim') {
          const threshold = 0.001; // about -60 dBFS
          const margin = Math.floor(src.sampleRate * 0.02);
          const isLoud = (i: number) => {
            for (let c = 0; c < src.numberOfChannels; c++) {
              if (Math.abs(src.getChannelData(c)[i]) > threshold) return true;
            }
            return false;
          };
          let first = -1;
          let last = -1;
          for (let i = 0; i < src.length; i++) {
            if (isLoud(i)) {
              first = i;
              break;
            }
          }
          for (let i = src.length - 1; i >= 0; i--) {
            if (isLoud(i)) {
              last = i;
              break;
            }
          }
          if (first < 0 || last < first) {
            if (!ui?.silent) showToast(tr('toast.trimNoSignal'), 'warn');
            return false;
          }
          trimStart = Math.max(0, first - margin);
          trimEnd = Math.min(src.length, last + margin + 1);
          if (trimEnd - trimStart < src.length * 0.98) {
            // rebuild the output buffer with the trimmed length
          } else {
            if (!ui?.silent) showToast(tr('toast.trimNothing'), 'info');
            return false;
          }
        }
        const trimLength = trimEnd - trimStart;
        const outTrimmed =
          kind === 'trim' || kind === 'truncate'
            ? ctx.createBuffer(src.numberOfChannels, trimLength, src.sampleRate)
            : out;
        // Emphasis: fixed high-shelf (+6 dB above ~3.5 kHz). Host-side edit;
        // SEND PAD transfers the result to the MK2.
        const emphasis = (() => {
          if (kind !== 'emphasis') return null;
          const f0 = 3500;
          const S = 1;
          const A = Math.pow(10, 6 / 40);
          const w0 = (2 * Math.PI * f0) / src.sampleRate;
          const cos = Math.cos(w0);
          const sin = Math.sin(w0);
          const alpha = (sin / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
          const b0 = A * (A + 1 + (A - 1) * cos + 2 * Math.sqrt(A) * alpha);
          const b1 = -2 * A * (A - 1 + (A + 1) * cos);
          const b2 = A * (A + 1 + (A - 1) * cos - 2 * Math.sqrt(A) * alpha);
          const a0 = A + 1 - (A - 1) * cos + 2 * Math.sqrt(A) * alpha;
          const a1 = 2 * (A - 1 - (A + 1) * cos);
          const a2 = A + 1 - (A - 1) * cos - 2 * Math.sqrt(A) * alpha;
          return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
        })();
        for (let c = 0; c < src.numberOfChannels; c++) {
          const d = src.getChannelData(c);
          const o = outTrimmed.getChannelData(c);
          const offset = kind === 'trim' || kind === 'truncate' ? trimStart : 0;
          const state = { x1: 0, x2: 0, y1: 0, y2: 0 };
          for (let i = 0; i < trimLength; i++) {
            const si = i + offset;
            if (emphasis) {
              const x = d[si];
              const y =
                emphasis.b0 * x +
                emphasis.b1 * state.x1 +
                emphasis.b2 * state.x2 -
                emphasis.a1 * state.y1 -
                emphasis.a2 * state.y2;
              state.x2 = state.x1;
              state.x1 = x;
              state.y2 = state.y1;
              state.y1 = y;
              o[i] = Math.max(-1, Math.min(1, y));
              continue;
            }
            let g = gain;
            if (kind === 'fadeIn' && fadeSamples > 0 && i < fadeSamples) g *= i / fadeSamples;
            if (kind === 'fadeOut' && fadeSamples > 0 && i >= trimLength - fadeSamples) {
              g *= (trimLength - 1 - i) / fadeSamples;
            }
            o[i] = Math.max(-1, Math.min(1, d[si] * g));
          }
        }
        const finalBuffer = outTrimmed;
        const wavBlob = audioBufferToWavBlob(finalBuffer);
        const wavBase64 = await blobToBase64(wavBlob);
        setBanks((prev) => {
          const current = prev[currentBank]?.[padNumber];
          if (!current) return prev;
          return {
            ...prev,
            [currentBank]: {
              ...prev[currentBank],
              [padNumber]: {
                ...current,
                audioBuffer: finalBuffer,
                wavBlob,
                wavBase64,
                duration: finalBuffer.length / finalBuffer.sampleRate,
                sizeBytes: wavBlob.size,
                waveform: audioEngine.extractWaveform(finalBuffer, 40),
                waveformPeaks: audioEngine.extractWaveformPeaks(finalBuffer),
                // The host-side edit replaces the native source: drop the
                // lazy file handles so export/send use the edited buffer
                // instead of copying the untouched .SMP/.SPD again.
                sourceFile: undefined,
                sourceFiles: undefined,
                sourceFormat: undefined,
                sourceSampleLen: undefined,
                updatedAt: Date.now(),
              },
            },
          };
        });
        if (!ui?.silent) {
          showToast(
            kind === 'normalize'
              ? tr('toast.audioNormalized')
              : kind === 'fadeIn'
              ? tr('toast.fadeInApplied')
              : kind === 'fadeOut'
              ? tr('toast.fadeOutApplied')
              : kind === 'truncate'
              ? tr('toast.audioTruncated')
              : kind === 'emphasis'
              ? tr('toast.emphasisApplied')
              : tr('toast.silenceTrimmed'),
            'success'
          );
        }
        return true;
      } catch {
        if (!ui?.silent) showToast(tr('toast.audioEditFailed'), 'warn');
        return false;
      }
    },
    [banks, currentBank, hydrateLazySample, showToast]
  );

  // Batch audio edit: run the same host-side processor over every selected
  // pad that contains audio, sequentially, then report one summary toast.
  const handleBatchAudio = useCallback(
    async (kind: BatchAudioKind) => {
      const pads = selectedPads.filter((pad) => !!banks[currentBank]?.[pad]);
      if (pads.length === 0) {
        showToast(tr('toast.batchNoAudio'), 'warn');
        return;
      }
      setIsBatchAudioOpen(false);
      scheduleHistory();
      let done = 0;
      let skipped = 0;
      for (let i = 0; i < pads.length; i++) {
        setLedText('AUDIO');
        setLedSubtext(`${i + 1}/${pads.length}`);
        const ok = await editPadAudio(pads[i], kind, undefined, { silent: true });
        if (ok) done += 1;
        else skipped += 1;
        // Let the interface repaint between two large buffers.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      setLedText('AUDIO');
      setLedSubtext('DONE');
      const label =
        kind === 'normalize'
          ? 'Normalized'
          : kind === 'fadeIn'
          ? 'Fade in'
          : kind === 'fadeOut'
          ? 'Fade out'
          : kind === 'emphasis'
          ? 'Emphasis'
          : 'Silence trimmed';
      showToast(
        tr('toast.batchAudioDone', {
          label,
          done,
          skipped: skipped ? `, ${skipped} skipped` : '',
        }),
        done > 0 ? 'success' : 'warn'
      );
    },
    [selectedPads, banks, currentBank, editPadAudio, scheduleHistory, showToast]
  );

  // Send a given sample to the device: encode the SMP, build the 199-byte
  // block, then let the main process write it with a backup/rollback. Used by
  // both the explicit SEND PAD button (with confirmation) and the automatic
  // LIVE copy when a file is dropped on a pad (official-app behaviour).
  const sendSampleToMk2 = useCallback(
    async (
      padNumber: number,
      sample: PadSample,
      options?: { confirm?: boolean; bank?: BankId; silent?: boolean }
    ): Promise<boolean> => {
      if (targetDevice !== 'SP-404_MK2' || !sample) return false;
      const bridge = mk2Bridge();
      if (!bridge?.sendPad) return false;
      const bank = options?.bank ?? currentBank;
      try {
        let hydrated = sample;
        if (!hydrated.audioBuffer) {
          hydrated = await hydrateLazySample(bank, padNumber, hydrated);
        }
        const buffer = hydrated.audioBuffer;
        if (!buffer) {
          if (!options?.silent) showToast(tr('toast.sendNoAudio'), 'warn');
          return false;
        }
        const params = resolveMk2Params(sample.mk2, mk2BankDefaults[bank]);
        const smp = audioBufferToRfwv(buffer);
        const padIndex = ALL_BANK_IDS.indexOf(bank) * 16 + (padNumber - 1);
        const block = buildMk2PadBlock199(padIndex, sample.name || 'PAD', smp.length, params);
        const bankLetter = bank;
        const padNum = padNumber;
        if (options?.confirm !== false) {
          const ok = window.confirm(
            `Send "${sample.name}" to the MK2 pad ${bankLetter}-${padNum}?\n\n` +
              'The target pad is replaced. Its current sample and settings are backed up first ' +
              'and restored if the write fails.'
          );
          if (!ok) return false;
        } else if (!options?.silent) {
          showToast(
            `LIVE: copying "${sample.name}" to MK2 ${bankLetter}-${padNum} over USB…`,
            'info'
          );
        }
        setSendPadPad(padNumber);
        setSendPadPercent(0);
        const off = bridge.onSendPadProgress?.((progress) => {
          if (progress.padIndex === padIndex) {
            setSendPadPercent(
              progress.total ? Math.round((progress.sent / progress.total) * 100) : 0
            );
          }
        });
        mk2WriteInProgressRef.current += 1;
        try {
          const res = await bridge.sendPad({
            padIndex,
            smp,
            block,
            groove: params.groove,
            rate: params.rate - 8,
            humanize: params.humanize,
          });
          if (res.ok) {
            if (!options?.silent) {
              showToast(
                `Pad ${bankLetter}-${padNum} copied to the MK2 (${formatBytes(smp.length)}).`,
                'success'
              );
            }
            if (res.state) applyMk2PadStateToBanks(res.state, false);
            return true;
          }
          if (!options?.silent) {
            showToast(
              res.reason === 'not-connected'
                ? 'MK2 not connected — the pad stays in the app only.'
                : `MK2 send failed: ${res.message || res.reason}`,
              'warn'
            );
          }
          return false;
        } finally {
          mk2WriteInProgressRef.current = Math.max(0, mk2WriteInProgressRef.current - 1);
          off?.();
        }
      } catch {
        if (!options?.silent) showToast(tr('toast.mk2SendFailed'), 'warn');
        return false;
      } finally {
        setSendPadPad(null);
        setSendPadPercent(null);
      }
    },
    [
      currentBank,
      targetDevice,
      hydrateLazySample,
      mk2BankDefaults,
      showToast,
      applyMk2PadStateToBanks,
    ]
  );

  // A pad deleted on the machine is removed from the app; if the user undoes
  // (or drops a new sample on it), put it back on the MK2.
  useEffect(() => {
    if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
    for (const key of [...hardwareDeletedRef.current]) {
      const [bankLetter, padText] = key.split(':');
      const bank = bankLetter as BankId;
      const pad = Number(padText);
      const sample = banks[bank]?.[pad];
      if (!sample) continue;
      hardwareDeletedRef.current.delete(key);
      void sendSampleToMk2(pad, sample, { confirm: false, silent: true, bank });
    }
  }, [banks, targetDevice, mk2Mode, sendSampleToMk2]);

  // Send every selected pad to the MK2 in one pass. One confirmation, then the
  // existing per-pad backup/restore path for each pad.
  const sendSelectedPadsToMk2 = useCallback(async () => {
    if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
    const pads = selectedPads.filter((pad) => !!banks[currentBank]?.[pad]);
    if (pads.length === 0) {
      showToast(tr('toast.batchNoAudio'), 'warn');
      return;
    }
    const ok = window.confirm(
      `Send ${pads.length} pad(s) from bank ${currentBank} to the MK2?\n\n` +
        'Each target pad is replaced. The previous sample and settings are backed up first.'
    );
    if (!ok) return;
    setIsBatchAudioOpen(false);
    let done = 0;
    for (const pad of pads) {
      const sample = banks[currentBank]?.[pad];
      if (!sample) continue;
      const sent = await sendSampleToMk2(pad, sample, { confirm: false, silent: true });
      if (sent) done += 1;
    }
    showToast(
      tr('toast.batchSentMk2', { done, total: pads.length }),
      done === pads.length ? 'success' : 'warn'
    );
  }, [
    targetDevice,
    mk2Mode,
    selectedPads,
    banks,
    currentBank,
    sendSampleToMk2,
    showToast,
  ]);

  const sendPadToMk2 = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return;
      await sendSampleToMk2(padNumber, sample, { confirm: true });
    },
    [banks, currentBank, sendSampleToMk2]
  );

  const openEditChop = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return;
      setDetailedPadNumber(null);
      setLedText('CHOP');
      setLedSubtext('LOAD');
      try {
        let hydrated = sample;
        if (!hydrated.audioBuffer) {
          hydrated = await hydrateLazySample(currentBank, padNumber, hydrated);
        }
        if (!hydrated.audioBuffer) {
          // Older .spa/.spset projects keep WAV audio as a Blob/base64 only;
          // decode it here so audio edits and Edit Chop work after a reload.
          const blob =
            hydrated.wavBlob ??
            (hydrated.wavBase64 ? base64ToBlob(hydrated.wavBase64) : null);
          if (blob) {
            const buf = await audioEngine
              .getAudioContext()
              .decodeAudioData(await blob.arrayBuffer());
            hydrated = {
              ...hydrated,
              audioBuffer: buf,
              duration: buf.length / buf.sampleRate,
              channels: buf.numberOfChannels >= 2 ? 2 : 1,
              sampleRate: buf.sampleRate,
            };
          }
        }
        if (!hydrated.audioBuffer) {
          showToast(tr('toast.chopNoAudio'), 'warn');
          return;
        }
        if (!hydrated.waveformPeaks || hydrated.waveformPeaks.length < 256) {
          // The chop editor must show the precise envelope even for older
          // projects that only stored the 40-point preview.
          const peaks = audioEngine.extractWaveformPeaks(hydrated.audioBuffer);
          const waveform: number[] = [];
          for (let p = 0; p < peaks.length; p += 2) {
            waveform.push(Math.max(Math.abs(peaks[p]), Math.abs(peaks[p + 1])));
          }
          hydrated = { ...hydrated, waveform, waveformPeaks: peaks };
        }
        setChopState({ bank: currentBank, pad: padNumber, sample: hydrated });
        setLedSubtext('EDIT');
      } catch {
        showToast(tr('toast.chopLoadFailed'), 'warn');
      }
    },
    [banks, currentBank, hydrateLazySample, showToast]
  );

  const stopChopPreview = useCallback(() => {
    audioEngine.stop('chop-preview');
  }, []);

  const previewChop = useCallback(
    (start: number, end: number) => {
      const source = chopState?.sample.audioBuffer;
      if (!source) return;
      const sr = source.sampleRate;
      const startFrame = Math.max(0, Math.min(source.length - 1, Math.round(start * sr)));
      const endFrame = Math.max(
        startFrame + 1,
        Math.min(source.length, Math.round(end * sr))
      );
      const length = endFrame - startFrame;
      const ctx = audioEngine.getAudioContext();
      const buffer = ctx.createBuffer(source.numberOfChannels, length, sr);
      for (let c = 0; c < source.numberOfChannels; c++) {
        buffer
          .getChannelData(c)
          .set(source.getChannelData(c).subarray(startFrame, endFrame));
      }
      audioEngine.play('chop-preview', buffer, false, undefined, 1, true);
    },
    [chopState]
  );

  const createChops = useCallback(
    async (
      slices: Array<{ start: number; end: number }>,
      targets: Array<{ bank: BankId; pad: number }>,
      sendToMk2: boolean
    ) => {
      const source = chopState?.sample;
      const sourceBuffer = source?.audioBuffer;
      if (!source || !sourceBuffer || slices.length === 0) return;
      if (targets.length !== slices.length) return;
      if (targets.some((target) => banks[target.bank]?.[target.pad])) {
        showToast(tr('toast.chopDestNotFree'), 'warn');
        return;
      }
      setChopState(null);
      stopChopPreview();
      setLedText('CHOP');
      setLedSubtext(`0/${slices.length}`);
      const next: ProjectBanks = { ...banks };
      for (const target of targets) {
        next[target.bank] = { ...(next[target.bank] || {}) };
      }
      const created: Array<{ target: { bank: BankId; pad: number }; sample: PadSample }> = [];
      const sr = sourceBuffer.sampleRate;
      for (let i = 0; i < slices.length; i++) {
        const target = targets[i];
        const startFrame = Math.max(
          0,
          Math.min(sourceBuffer.length - 1, Math.round(slices[i].start * sr))
        );
        const endFrame = Math.max(
          startFrame + 1,
          Math.min(sourceBuffer.length, Math.round(slices[i].end * sr))
        );
        const length = endFrame - startFrame;
        const ctx = audioEngine.getAudioContext();
        const buffer = ctx.createBuffer(sourceBuffer.numberOfChannels, length, sr);
        for (let c = 0; c < sourceBuffer.numberOfChannels; c++) {
          buffer
            .getChannelData(c)
            .set(sourceBuffer.getChannelData(c).subarray(startFrame, endFrame));
        }
        const wavBlob = audioBufferToWavBlob(buffer);
        const wavBase64 = await blobToBase64(wavBlob);
        const baseName = `${source.name.slice(0, 20)} ${String(i + 1).padStart(2, '0')}`;
        const sample: PadSample = {
          id: `chop_${Date.now()}_${target.bank}_${target.pad}_${i}`,
          name: baseName,
          originalFileName: `${baseName}.wav`,
          duration: length / sr,
          channels: buffer.numberOfChannels >= 2 ? 2 : 1,
          sampleRate: sr,
          bitDepth: 16,
          sizeBytes: wavBlob.size,
          waveform: audioEngine.extractWaveform(buffer, 40),
          waveformPeaks: audioEngine.extractWaveformPeaks(buffer),
          audioBuffer: buffer,
          wavBlob,
          wavBase64,
          updatedAt: Date.now(),
          mk2: source.mk2 ? { ...source.mk2 } : undefined,
          sx: source.sx ? { ...source.sx } : undefined,
          og: source.og ? { ...source.og } : undefined,
          sp303: source.sp303 ? { ...source.sp303 } : undefined,
          sp555: source.sp555 ? { ...source.sp555 } : undefined,
        };
        next[target.bank][target.pad] = sample;
        created.push({ target, sample });
        setLedSubtext(`${i + 1}/${slices.length}`);
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
      setBanks(next);
      const targetText = created
        .slice(0, 6)
        .map(({ target }) => `${target.bank}${String(target.pad).padStart(2, '0')}`)
        .join(', ');
      showToast(
        tr('toast.chopsCreated', {
          count: created.length,
          target: targetText,
          more: created.length > 6 ? '…' : '',
        }),
        'success'
      );
      setLedSubtext('DONE');
      if (sendToMk2 && targetDevice === 'SP-404_MK2' && mk2Mode === 'live') {
        void (async () => {
          let sent = 0;
          for (const { target, sample } of created) {
            const ok = await sendSampleToMk2(target.pad, sample, {
              confirm: false,
              bank: target.bank,
              silent: true,
            });
            if (ok) sent += 1;
          }
          showToast(
            tr('toast.chopsSent', { sent, total: created.length }),
            sent === created.length ? 'success' : 'warn'
          );
        })();
      }
    },
    [
      banks,
      chopState,
      mk2Mode,
      sendSampleToMk2,
      showToast,
      stopChopPreview,
      targetDevice,
    ]
  );

  const deletePadOnMk2 = useCallback(
    async (padNumber: number) => {
      if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
      const sample = banks[currentBank]?.[padNumber];
      const bridge = mk2Bridge();
      if (!sample || !bridge?.deletePad) return;
      const padIndex = padIndexFor(padNumber);
      const bankLetter = ALL_BANK_IDS[Math.floor(padIndex / 16)];
      const padNum = (padIndex % 16) + 1;
      const ok = window.confirm(
        `Delete the sample on MK2 pad ${bankLetter}-${padNum}?\n\n` +
          'This removes it from the machine and from the LIVE grid. ' +
          'Undo restores the app copy; use SEND PAD to put it back on the MK2.'
      );
      if (!ok) return;
      try {
        const res = await bridge.deletePad(padIndex);
        if (!res.ok) {
          showToast(res.reason === 'not-connected' ? tr('toast.mk2NotConnected') : `${tr('toast.mk2DeleteFailed')} ${res.message || res.reason}`, 'warn');
          return;
        }
        // The LIVE workspace mirrors the machine: an empty MK2 pad must also
        // disappear from the app grid. setBanks records the previous state,
        // so Undo restores the app copy (the machine stays empty).
        setBanks((prev) => ({
          ...prev,
          [currentBank]: { ...prev[currentBank], [padNumber]: null },
        }));
        setMk2Notice(`Pad ${bankLetter}-${padNum} vidé sur la MK2 et retiré de la grille LIVE.`);
        showToast(
          tr('toast.mk2PadDeleted', { pad: `${bankLetter}-${padNum}` }),
          'success'
        );
      } catch {
        showToast(tr('toast.mk2DeleteFailed'), 'warn');
      }
    },
    [banks, currentBank, targetDevice, mk2Mode, showToast]
  );

  const renamePadOnMk2 = useCallback(
    async (padNumber: number, nextName: string) => {
      if (targetDevice !== 'SP-404_MK2' || mk2Mode !== 'live') return;
      const sample = banks[currentBank]?.[padNumber];
      const bridge = mk2Bridge();
      if (!sample || !bridge?.renamePad) return;
      const name = String(nextName || '').trim().slice(0, 23);
      if (!name) return;
      try {
        const res = await bridge.renamePad({ padIndex: padIndexFor(padNumber), name });
        if (!res.ok) {
          showToast(res.reason === 'not-connected' ? tr('toast.mk2NotConnected') : `${tr('toast.mk2RenameFailed')} ${res.message || res.reason}`, 'warn');
          return;
        }
        setBanks((prev) => {
          const current = prev[currentBank]?.[padNumber];
          if (!current) return prev;
          return {
            ...prev,
            [currentBank]: { ...prev[currentBank], [padNumber]: { ...current, name, updatedAt: Date.now() } },
          };
        });
        showToast(tr('toast.mk2Renamed'), 'success');
      } catch {
        showToast(tr('toast.mk2RenameFailed'), 'warn');
      }
    },
    [banks, currentBank, targetDevice, mk2Mode, showToast]
  );

  // Host-side key detection (display only).
  const detectPadKey = useCallback(
    async (padNumber: number) => {
      const sample = banks[currentBank]?.[padNumber];
      if (!sample) return;
      setKeyAnalysisPad(padNumber);
      try {
        const buffer = await resolveSampleAudioBuffer(currentBank, padNumber, sample);
        if (!buffer) {
          showToast(tr('toast.keyNoAudio'), 'warn');
          return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 30));
        const key = detectKey(buffer);
        if (!key) {
          showToast(tr('toast.keyNone'), 'warn');
          return;
        }
        setBanks((prev) => {
          const current = prev[currentBank]?.[padNumber];
          if (!current) return prev;
          return {
            ...prev,
            [currentBank]: {
              ...prev[currentBank],
              [padNumber]: { ...current, detectedKey: key.label, updatedAt: Date.now() },
            },
          };
        }, { history: false });
        showToast(tr('toast.keyDetected', { key: key.label }), 'success');
      } catch {
        showToast(tr('toast.keyFailed'), 'warn');
      } finally {
        setKeyAnalysisPad(null);
      }
    },
    [banks, currentBank, resolveSampleAudioBuffer, showToast]
  );

  // Update SP-404 OG per-pad params (GATE / LOOP / volume / tempo)
  const handleOgPadChange = (padNumber: number, params: OgPadParams) => {
    setBanks((prev) => {
      const current = prev[currentBank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: { ...current, og: params, updatedAt: Date.now() },
        },
      };
    });
  };

  // Update SP-555 per-pad params (GATE / LOOP / volume / tempo / loop points)
  const handleSp555PadChange = (padNumber: number, params: Sp555PadParams) => {
    setBanks((prev) => {
      const current = prev[currentBank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: { ...current, sp555: params, updatedAt: Date.now() },
        },
      };
    });
  };

  // Apply boolean pad flags to every selected pad in the current bank.
  const handleApplyMultiPadParams = (changes: PadFlagChanges) => {
    const keys = Object.keys(changes) as PadFlagKey[];
    const targetPads = selectedPads.filter((pad) => !!currentBankPads[pad]);
    if (keys.length === 0 || targetPads.length === 0) {
      setIsPadParamsOpen(false);
      showToast(tr('toast.noAudioSelected'), 'warn');
      return;
    }

    const withFlags = <T extends object>(base: T, allowed: PadFlagKey[]): T => {
      const next = { ...base } as Record<string, unknown>;
      for (const key of allowed) {
        if (key in next && changes[key] !== undefined) next[key] = changes[key];
      }
      return next as T;
    };

    setBanks((prev) => {
      const bankPads = { ...(prev[currentBank] || {}) };
      let changed = false;
      for (const pad of targetPads) {
        const sample = bankPads[pad];
        if (!sample) continue;
        const next = { ...sample };
        if (targetDevice === 'SP-404_MK2') {
          next.mk2 = withFlags(
            { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2 },
            ['gate', 'loop', 'reverse', 'pingPong']
          );
        } else if (targetDevice === 'SP-404_OG') {
          next.og = withFlags(
            { ...DEFAULT_OG_PAD_PARAMS, ...sample.og },
            ['gate', 'loop', 'reverse', 'lofi']
          );
        } else if (targetDevice === 'SP-404_SX_A') {
          next.sx = withFlags(
            { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx },
            ['gate', 'loop', 'reverse', 'lofi']
          );
        } else if (targetDevice === 'SP-555') {
          next.sp555 = withFlags(
            { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555 },
            ['gate', 'loop', 'reverse', 'lofi']
          );
        } else if (targetDevice === 'SP-303') {
          next.sp303 = withFlags(
            { ...DEFAULT_SP303_PAD_PARAMS, ...sample.sp303 },
            ['gate', 'loop', 'reverse']
          );
        } else {
          continue;
        }
        next.updatedAt = Date.now();
        bankPads[pad] = next;
        changed = true;
      }
      return changed ? { ...prev, [currentBank]: bankPads } : prev;
    });

    const labels = keys
      .map((key) => (key === 'lofi' ? 'LO-FI' : key === 'pingPong' ? 'PING-PONG' : key.toUpperCase()))
      .join(', ');
    showToast(tr('toast.flagsUpdated', { labels, count: targetPads.length }), 'success');
    setIsPadParamsOpen(false);
  };

  // Update SP-303 per-pad params (volume / GATE / LOOP / REVERSE)
  const handleSp303PadChange = (padNumber: number, params: Sp303PadParams) => {
    setBanks((prev) => {
      const current = prev[currentBank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: { ...current, sp303: params, updatedAt: Date.now() },
        },
      };
    });
  };

  // Update SX/A per-pad params
  const handleSxPadChange = (padNumber: number, params: SxPadParams) => {
    setBanks((prev) => {
      const current = prev[currentBank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [currentBank]: {
          ...prev[currentBank],
          [padNumber]: { ...current, sx: params, updatedAt: Date.now() },
        },
      };
    });
  };

  // Assign mute/link/bus from the matrix (any bank).
  // Only the assigned field is written — other params stay undefined so that
  // per-bank defaults (gate/loop/tempo) keep applying at export.
  // Hardware limits: max 16 pads per MUTE group, max 4 per LINK group.
  const handleGroupAssign = (
    bank: BankId,
    padNumber: number,
    patch: { muteGroup?: number; linkGroup?: number; bus?: 0 | 1 | 2 }
  ) => {
    if (patch.linkGroup !== undefined && patch.linkGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === bank && p === padNumber) continue;
          if (bankPads[p]?.mk2?.linkGroup === patch.linkGroup) count++;
        }
      }
      if (count >= 4) {
        showToast(tr('toast.linkFull', { group: MK2_MUTE_GROUP_NAMES[patch.linkGroup] ?? patch.linkGroup }), 'warn');
        return;
      }
    }
    if (patch.muteGroup !== undefined && patch.muteGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === bank && p === padNumber) continue;
          if (bankPads[p]?.mk2?.muteGroup === patch.muteGroup) count++;
        }
      }
      if (count >= 16) {
        showToast(tr('toast.muteFull', { group: MK2_MUTE_GROUP_NAMES[patch.muteGroup] ?? patch.muteGroup }), 'warn');
        return;
      }
    }
    setBanks((prev) => {
      const current = prev[bank]?.[padNumber];
      if (!current) return prev;
      return {
        ...prev,
        [bank]: {
          ...prev[bank],
          [padNumber]: {
            ...current,
            mk2: { ...current.mk2, ...patch },
            updatedAt: Date.now(),
          },
        },
      };
    });
    // LIVE: mirror the group/bus change to the MK2 as well. In LOCAL the
    // change stays in the app (one-way link).
    if (targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && banks[bank]?.[padNumber]) {
      const padIndex = ALL_BANK_IDS.indexOf(bank) * 16 + (padNumber - 1);
      queueMk2PadWrite(padIndex, patch);
    }
  };

  // Batch assignment from the matrix: apply the chosen mute/link/bus to all
  // selected pads of the current bank. Capacity checks count the pads already
  // in the group, excluding the selected pads that will be reassigned.
  const handleGroupAssignMany = (
    bank: BankId,
    pads: number[],
    patch: { muteGroup?: number; linkGroup?: number; bus?: 0 | 1 | 2 }
  ) => {
    const targets = [...new Set(pads)].filter((p) => !!banks[bank]?.[p]);
    if (targets.length === 0) return;
    const targetSet = new Set(targets);

    if (patch.linkGroup !== undefined && patch.linkGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === bank && targetSet.has(p)) continue;
          if (bankPads[p]?.mk2?.linkGroup === patch.linkGroup) count++;
        }
      }
      if (count + targets.length > 4) {
        showToast(
          tr('toast.linkExceed', {
            group: MK2_MUTE_GROUP_NAMES[patch.linkGroup] ?? patch.linkGroup,
            existing: count,
            selected: targets.length,
          }),
          'warn'
        );
        return;
      }
    }
    if (patch.muteGroup !== undefined && patch.muteGroup > 0) {
      let count = 0;
      for (const b of ALL_BANK_IDS) {
        const bankPads = banks[b] || {};
        for (let p = 1; p <= 16; p++) {
          if (b === bank && targetSet.has(p)) continue;
          if (bankPads[p]?.mk2?.muteGroup === patch.muteGroup) count++;
        }
      }
      if (count + targets.length > 16) {
        showToast(
          tr('toast.muteExceed', {
            group: MK2_MUTE_GROUP_NAMES[patch.muteGroup] ?? patch.muteGroup,
            existing: count,
            selected: targets.length,
          }),
          'warn'
        );
        return;
      }
    }

    setBanks((prev) => {
      const updatedBank = { ...(prev[bank] || {}) };
      let changed = 0;
      for (const p of targets) {
        const current = updatedBank[p];
        if (!current) continue;
        updatedBank[p] = {
          ...current,
          mk2: { ...current.mk2, ...patch } as Mk2PadParams,
          updatedAt: Date.now(),
        };
        changed++;
      }
      if (changed === 0) return prev;
      return { ...prev, [bank]: updatedBank };
    });

    if (targetDevice === 'SP-404_MK2' && mk2Mode === 'live') {
      for (const p of targets) {
        const padIndex = ALL_BANK_IDS.indexOf(bank) * 16 + (p - 1);
        queueMk2PadWrite(padIndex, patch);
      }
    }

    const label =
      patch.bus !== undefined
        ? MK2_BUS_NAMES[patch.bus]
        : patch.muteGroup !== undefined
        ? `mute ${MK2_MUTE_GROUP_NAMES[patch.muteGroup] ?? patch.muteGroup}`
        : `link ${MK2_MUTE_GROUP_NAMES[patch.linkGroup ?? 0] ?? patch.linkGroup}`;
    showToast(tr('toast.targetsLabeled', { count: targets.length, label }), 'success');
  };

  // Move or Copy selected pads
  const handleConfirmMoveSelected = (
    targetBank: BankId,
    startPad: number,
    isCopy: boolean
  ) => {
    const sortedSelected = [...selectedPads].sort((a, b) => a - b);
    if (sortedSelected.length === 0) return;
    const maxPad = currentProfile.padCount;

    // Warn before replacing pads that already hold audio in the target bank.
    const destinations = sortedSelected
      .map((srcPad, index) => ({ srcPad, destPad: startPad + index }))
      .filter((entry) => entry.destPad <= maxPad);
    const occupied = destinations.filter((entry) => !!banks[targetBank]?.[entry.destPad]);
    if (occupied.length > 0) {
      const list = occupied
        .map((entry) => `${targetBank}${String(entry.destPad).padStart(2, '0')}`)
        .join(', ');
      const ok = window.confirm(
        `This will replace ${occupied.length} occupied pad(s) in bank ${targetBank}: ${list}.\n\n` +
          'Their current samples and settings will be overwritten. Continue?'
      );
      if (!ok) return;
    }

    setBanks((prev) => {
      const newBanks = { ...prev };
      const sourceBankObj = { ...(newBanks[currentBank] || {}) };
      const targetBankObj = { ...(newBanks[targetBank] || {}) };

      sortedSelected.forEach((srcPad, idx) => {
        const destPad = startPad + idx;
        if (destPad <= maxPad) {
          const sample = sourceBankObj[srcPad];
          if (sample) {
            targetBankObj[destPad] = isCopy
              ? { ...sample, id: `copy_${Date.now()}_${destPad}` }
              : sample;

            if (!isCopy && (targetBank !== currentBank || destPad !== srcPad)) {
              sourceBankObj[srcPad] = null;
            }
          }
        }
      });

      newBanks[currentBank] = sourceBankObj;
      newBanks[targetBank] = targetBankObj;
      return newBanks;
    });

    setSelectedPads([]);
    setIsEditMode(false);
    showToast(
      isCopy
        ? tr('toast.padsCopied', { count: sortedSelected.length, bank: targetBank })
        : tr('toast.padsMoved', { count: sortedSelected.length, bank: targetBank }),
      'success'
    );

    // LIVE: mirror the copied/moved pads to the MK2. The local edit is already
    // done; a failed send leaves the app copy intact and is reported.
    if (targetDevice === 'SP-404_MK2' && mk2Mode === 'live') {
      const toSend = destinations
        .map((entry) => ({ pad: entry.destPad, sample: banks[currentBank]?.[entry.srcPad] }))
        .filter((entry): entry is { pad: number; sample: PadSample } => !!entry.sample);
      if (toSend.length > 0) {
        showToast(tr('toast.padsSendingMk2', { count: toSend.length }), 'info');
        void (async () => {
          let sent = 0;
          for (const entry of toSend) {
            const ok = await sendSampleToMk2(entry.pad, entry.sample, {
              confirm: false,
              silent: true,
              bank: targetBank,
            });
            if (ok) sent += 1;
          }
          showToast(
            tr('toast.padsSentMk2', { done: sent, total: toSend.length }),
            sent === toSend.length ? 'success' : 'warn'
          );
        })();
      }
    }
  };

  // Delete selected pads
  const handleDeleteSelected = () => {
    if (selectedPads.length === 0) return;
    if (playingKeysRef.current.size > 0) {
      audioEngine.stopAll();
      playingKeysRef.current = new Set();
      setPlayingKeys(new Set());
    }
    setBanks((prev) => {
      const bankObj = { ...(prev[currentBank] || {}) };
      selectedPads.forEach((p) => {
        bankObj[p] = null;
      });
      return {
        ...prev,
        [currentBank]: bankObj,
      };
    });
    setSelectedPads([]);
    showToast(tr('toast.padsCleared', { count: selectedPads.length }), 'info');
  };

  // Clear current bank
  /** Clear the whole set (every bank of the current module) in one action. */
  /** Back to the start screen with an empty project (asks first if needed). */
  const handleNewProject = () => {
    if (isIOSPhoneHost()) void clearSampleBytes();
    const occupied = ALL_BANK_IDS.reduce(
      (n, bank) => n + Object.values(banks[bank] || {}).filter(Boolean).length,
      0
    );
    if (occupied > 0) {
      const ok = window.confirm(
        `Start a new project?\n\n` +
          `The current set (${occupied} pad(s), "${setName}") will be discarded. ` +
          `Save it first if you want to keep it.\n\n` +
          `Use Undo (Cmd/Ctrl+Z) if you change your mind.`
      );
      if (!ok) return;
      scheduleHistory();
    }
    setBanks(
      ALL_BANK_IDS.reduce<ProjectBanks>((acc, bank) => {
        acc[bank] = {};
        return acc;
      }, {} as ProjectBanks)
    );
    setSelectedPads([]);
    setIsExportModalOpen(false);
    setShowWelcome(true);
  };

  const handleClearAllBanks = () => {
    const occupied = ALL_BANK_IDS.reduce(
      (n, bank) => n + Object.values(banks[bank] || {}).filter(Boolean).length,
      0
    );
    if (occupied === 0) {
      showToast(tr('toast.projectAlreadyEmpty'), 'info');
      return;
    }
    const ok = window.confirm(
      `Clear the whole project?\n\n` +
        `${occupied} pad(s) across all banks of the ${currentProfile.shortLabel} will be emptied. ` +
        `Nothing is written to a card.\n\n` +
        `Use Undo (Cmd/Ctrl+Z) if you change your mind.`
    );
    if (!ok) return;
    if (playingKeysRef.current.size > 0) {
      audioEngine.stopAll();
      playingKeysRef.current = new Set();
      setPlayingKeys(new Set());
      setLedSubtext('IDLE');
    }
    scheduleHistory();
    const cleared = ALL_BANK_IDS.reduce<ProjectBanks>((acc, bank) => {
      acc[bank] = {};
      return acc;
    }, {} as ProjectBanks);
    setBanks(cleared);
    setSelectedPads([]);
    showToast(tr('toast.allBanksCleared'), 'info');
  };

  const handleClearBank = () => {
    if (!window.confirm(`Are you sure you want to clear all pads in Bank [${currentBank}]?`)) {
      return;
    }
    if (playingKeysRef.current.size > 0) {
      audioEngine.stopAll();
      playingKeysRef.current = new Set();
      setPlayingKeys(new Set());
      setLedSubtext('IDLE');
    }
    scheduleHistory();
    setBanks((prev) => ({
      ...prev,
      [currentBank]: {},
    }));
    setSelectedPads([]);
    showToast(tr('toast.bankCleared', { bank: currentBank }), 'info');
  };

  // Save Project as a self-contained .spa archive. MK2 pads keep their
  // original .SMP bytes; other devices embed WAV audio.
  /** iOS: pattern edits live in the app project, never on a machine. */
  const saveLocalPattern = useCallback((name: string, data: Uint8Array | null) => {
    setMk2LocalPatterns((prev) => {
      const list = (prev ?? []).filter((file) => file.name !== name);
      if (data) list.push({ name, data });
      list.sort((a, b) => a.name.localeCompare(b.name));
      return list;
    });
  }, []);

  /** MK2 patterns and screens travel inside the .spa (iOS local workflow). */
  const collectSpaExtras = () =>
    mk2LocalPatterns || mk2LocalPictures
      ? { patterns: mk2LocalPatterns ?? undefined, pictures: mk2LocalPictures ?? undefined }
      : undefined;

  const handleSaveProject = async () => {
    if (saveProgress) return;
    try {
      setLedText('SAVE');
      setLedSubtext('PROJ');
      setSaveProgress({ phase: 'preparing', bytesWritten: 0, totalBytes: 0 });
      const result = await saveSpaProjectToFile(
        setName,
        banks,
        targetDevice,
        mk2BankDefaults,
        sxBankDefaults,
        ogBankDefaults,
        sp303BankDefaults,
        sp555BankDefaults,
        (progress) => {
          setSaveProgress({
            phase: progress.phase,
            bytesWritten: progress.bytesWritten,
            totalBytes: progress.totalBytes,
          });
          if (progress.phase === 'preparing' || progress.phase === 'choosing') {
            setLedSubtext('PREP');
          } else if (progress.phase === 'writing' && progress.totalBytes > 0) {
            const pct = Math.max(1, Math.min(99, Math.round((progress.bytesWritten / progress.totalBytes) * 100)));
            setLedSubtext(`${pct}%`);
          }
        },
        collectSpaExtras()
      );
      if (result.cancelled) {
        setLedText('IDLE');
        setLedSubtext('READY');
        return;
      }
      const sizeText = result.bytes
        ? ` (${(result.bytes / 1048576).toFixed(1)} MB)`
        : '';
      showToast(tr('toast.projectSaved', { size: sizeText, device: currentProfile.name }), 'success');
      setLedText('DONE');
    } catch (err) {
      console.error('Project save error:', err);
      setLedText('ERR');
      const notFound = err instanceof Error && /not found|cannot be found|NotFound/i.test(err.message);
      const hint = isIOSHost() && notFound
        ? ' — reopen the project, then save again (a sample file handle expired).'
        : '';
      showToast(`${(err as Error).message || tr('toast.projectSaveError')}${hint}`, 'warn');
    } finally {
      setSaveProgress(null);
    }
  };

  // TEMP: App Store screenshot mode. One page per launch (localStorage counter).
  const [shotReady, setShotReady] = useState(false);
  const shotLoadedRef = useRef(false);
  const shotMode = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SPA_SHOTS;
  const [shotState] = useState(() => {
    if (typeof window === 'undefined') return 0;
    // Screenshot harness only: never touch localStorage in a normal build.
    if (shotMode !== 'dark' && shotMode !== 'light') return 0;
    const idx = Number(window.localStorage.getItem('spa-shot-idx') || '0');
    window.localStorage.setItem('spa-shot-idx', String(idx + 1));
    return idx % 7;
  });
  useEffect(() => {
    if (shotMode !== 'dark' && shotMode !== 'light') return;
    setShowWelcome(false);
    setIsSessionRestorePromptOpen(false);
    setIsLiveBackupPromptOpen(false);
    setLanguage('en');
    setTheme(shotMode);
    setPadInfo('minimal');
    setPadInfoTablet('full');
    applyDeviceChange('SP-404_MK2', true);
    void clearSessionAutosave().catch(() => {});
    void clearLiveBackup().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (shotMode !== 'dark' && shotMode !== 'light') return;
    if (shotState === 4) return;
    if (targetDevice !== 'SP-404_MK2' || shotLoadedRef.current) return;
    shotLoadedRef.current = true;
    setCurrentBank('A');
    const timer = window.setTimeout(() => void handleLoadDemoKit(), 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetDevice]);
  useEffect(() => {
    if (shotMode !== 'dark' && shotMode !== 'light') return;
    if (shotReady) return;
    if (shotState === 4) {
      const timer = window.setTimeout(() => {
        setShowWelcome(true);
        setShotReady(true);
      }, 2200);
      return () => window.clearTimeout(timer);
    }
    const pads = Object.keys(banks.A || {}).length;
    if (pads === 0) return;
    const timer = window.setTimeout(() => {
      // Real-set pad names for the screenshots.
      const names = [
        'DUSTY_BREAK_90', 'WARM_KEYS', 'NIGHT_BASS', 'TAPE_HISS',
        'SOFT_CHORDS', 'JAZZ_FLUTE', 'ROOM_CLAP', 'RIM_SHOT',
        'LOW_TOM', 'GHOST_SNARE', 'OPEN_HAT', 'SHAKER',
        'BELL_LOOP', 'SUB_PULSE', 'CASSETTE_PAD', 'VINYL_SWELL',
      ];
      setBanks((prev) => {
        const A = { ...prev.A };
        for (let i = 1; i <= 16; i += 1) {
          const sample = A[i];
          if (sample) A[i] = { ...sample, name: names[(i - 1) % names.length] };
        }
        return { ...prev, A };
      });
      // One filled 2-bar pattern (A01 kick, A02 snare, A05 hats).
      const notes = [];
      for (const tick of [0, 960, 1920, 2880]) notes.push({ bank: 0, pad: 1, tick, gate: 120, velocity: 110, offVelocity: 64, pitch: 0, pitchFlag: false });
      for (const tick of [960, 2880]) notes.push({ bank: 0, pad: 2, tick, gate: 120, velocity: 100, offVelocity: 64, pitch: 0, pitchFlag: false });
      for (let i = 0; i < 16; i += 1) notes.push({ bank: 0, pad: 5, tick: i * 240, gate: 60, velocity: 72, offVelocity: 64, pitch: 0, pitchFlag: false });
      const ptn = buildMk2PatternFile({ notes, bars: 2, timeSignature: 0 });
      setMk2LocalPatterns([{ name: 'PTN00001.BIN', data: ptn }]);
      // One demo screen image (startup_1) + standard blanks.
      const header = blankScreenBmpHeader();
      const blank = () => {
        const out = new Uint8Array(header.length + 1024);
        out.set(header, 0);
        return out;
      };
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 128, 64);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 34px monospace';
        ctx.fillText('SP', 64, 24);
        ctx.font = 'bold 11px monospace';
        ctx.fillText('ARCHITECT', 64, 48);
      }
      const pixels = ctx ? ctx.getImageData(0, 0, 128, 64).data : null;
      const pic = blank();
      if (pixels) {
        for (let y = 0; y < 64; y += 1) {
          const row = 63 - y;
          for (let x = 0; x < 128; x += 1) {
            if (pixels[(y * 128 + x) * 4] > 128) {
              pic[header.length + row * 16 + (x >> 3)] |= 1 << (7 - (x & 7));
            }
          }
        }
      }
      const standard = [
        'startup_1.bmp', 'startup_2.bmp',
        'screen_saver_1.bmp', 'screen_saver_2.bmp',
        'screen_saver_3.bmp', 'screen_saver_4.bmp',
      ];
      setMk2LocalPictures(standard.map((name, i) => ({ name, data: i === 0 ? pic : blank() })));
      setIsSessionRestorePromptOpen(false);
      setIsLiveBackupPromptOpen(false);
      setShotReady(true);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [banks.A, shotReady, shotState, shotMode]);
  useEffect(() => {
    if (!shotReady) return;
    const timer = window.setTimeout(() => {
      setDetailedPadNumber(null);
      setIsPatternsView(false);
      setIsScreensView(false);
      setIsGuideOpen(false);
      setIsExportModalOpen(false);
      setShowWelcome(false);
      if (shotState === 0) {
        // pads
      } else if (shotState === 1) {
        openPadDetails('A', 1);
      } else if (shotState === 2) {
        setIsPatternsView(true);
      } else if (shotState === 3) {
        setIsScreensView(true);
      } else if (shotState === 4) {
        setShowWelcome(true);
      } else if (shotState === 5) {
        window.dispatchEvent(new Event('spa-shot-load'));
      } else {
        setIsGuideOpen(true);
      }
    }, 500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotReady]);

  // Load Project from .spa (self-contained ZIP) or legacy .spset JSON.  // Load Project from .spa (self-contained ZIP) or legacy .spset JSON.
  const handleLoadProject = async (file: File): Promise<boolean> => {
    try {
      setLedText('LOAD');
      // A card/project ZIP exported from this app: unzip it and hand the
      // entries to the native-folder importer, which detects the machine from
      // its marker files.
      if (file.name.toLowerCase().endsWith('.zip')) {
        setLedSubtext('ZIP');
        // Stored archives stream from disk; anything else (a folder zipped by
        // the Finder or Explorer) is extracted in the Electron main process,
        // so a multi-gigabyte archive no longer has to fit in memory.
        const entries = await openZipEntries(file);
        if (entries) {
          setShowWelcome(false);
          await handleLoadFolder(entries.map((entry) => entry.file));
          return true;
        }
        if (file.size > 600 * 1024 * 1024) {
          showToast(tr('toast.zipTooLarge'), 'warn');
          return false;
        }
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const zipEntries = Object.values(zip.files).filter((entry) => !entry.dir);
        if (zipEntries.length === 0) {
          showToast(tr('toast.zipEmpty'), 'warn');
          return false;
        }
        const files: File[] = [];
        for (const entry of zipEntries) {
          const blob = await entry.async('blob');
          const name = entry.name.split('/').pop() || entry.name;
          files.push(new File([blob], name));
        }
        setShowWelcome(false);
        await handleLoadFolder(files);
        return true;
      }
      const isSpa = file.name.toLowerCase().endsWith('.spa');
      setLedSubtext(isSpa ? 'SPA' : 'SPSET');
      const loaded = isSpa
        ? await loadSpaProjectFromFile(file, {
            onMk2Waveform: (bank, pad, sampleId, waveform) =>
              applyPadWaveform(bank, pad, sampleId, waveform),
          })
        : await loadProjectFromFile(file);

      // An explicit project load may target another sampler. Do not call
      // handleSelectDevice here: that path intentionally clears the set.
      audioEngine.stopAll();
      playingKeysRef.current = new Set();
      setPlayingKeys(new Set());
      lazyAudioPromisesRef.current.clear();
      setPendingDevice(null);
      setSelectedPads([]);
      setIsEditMode(false);
      setSetView('bank');
      setFilterQuery('');
      setDetailedPadNumber(null);
      setIsGroupMatrixOpen(false);

      setSetName(loaded.setName);
      // Only the .spa loader carries MK2 patterns/screens; the legacy .spset
      // format has none.
      const extras = loaded as unknown as {
        patterns?: { name: string; data: Uint8Array }[];
        pictures?: { name: string; data: Uint8Array }[];
      };
      const loadedPatterns = extras.patterns;
      const loadedPictures = extras.pictures;
      setMk2LocalPatterns(loadedPatterns?.length ? loadedPatterns : null);
      setMk2LocalPictures(loadedPictures?.length ? loadedPictures : null);
      clearHistory();
      setBanks(loaded.banks, { history: false });
      window.setTimeout(flushPendingPadWaveforms, 0);
    if (isIOSHost()) {
      // Warm the session once the project is in place: the first pad tap after
      // a restore should not be the very first audio activation.
      try {
        void nativeAudio()?.wake?.({ force: true }).catch(() => {});
        void audioEngine.getAudioContext().resume();
      } catch {
        /* plugin absent */
      }
    }
      // Start from clean device-specific defaults; old defaults from the
      // previously selected machine must never leak into the loaded project.
      setMk2BankDefaults(defaultMk2BankDefaults());
      setSxBankDefaults(defaultSxBankDefaults());
      setOgBankDefaults(defaultOgBankDefaults());
      setSp303BankDefaults(defaultSp303BankDefaults());
      if (loaded.mk2BankDefaults) {
        setMk2BankDefaults({ ...defaultMk2BankDefaults(), ...loaded.mk2BankDefaults });
      }
      if (loaded.sxBankDefaults) {
        // Normalise old projects that predate the REVERSE bank switch: keep
        // saved values, fill any missing bank/key from the all-OFF defaults.
        const merged = defaultSxBankDefaults();
        for (const b of ALL_BANK_IDS) {
          merged[b] = { ...merged[b], ...(loaded.sxBankDefaults[b] || {}) };
        }
        setSxBankDefaults(merged);
      }
      // Older .spa/.spset files without bank-switch data keep the switches
      // OFF: the pad flags already restore the exported result, and the bank
      // switches are manual force controls.
      const loadedDevice = loaded.targetDevice || targetDevice;
      if (loaded.targetDevice) {
        setTargetDevice(loaded.targetDevice);
      }
      const loadedProfile = DEVICE_PROFILES[loadedDevice] || currentProfile;
      const firstOccupiedBank = loadedProfile.banks.find((bank) =>
        Object.values(loaded.banks[bank] || {}).some(Boolean)
      );
      const restoredBank = firstOccupiedBank || loadedProfile.banks[0];
      setCurrentBank(restoredBank);
      const loadedPadCount = ALL_BANK_IDS.reduce(
        (n, b) => n + Object.values(loaded.banks[b] || {}).filter(Boolean).length,
        0
      );
      if (loadedPadCount > 0) setShowWelcome(false);
      setLedText('DONE');
      setLedSubtext('READY');
      showToast(
        loadedPadCount > 0
          ? tr('toast.projectRestored', {
              name: loaded.setName,
              suffix: isSpa ? ' from .spa' : ' from legacy .spset',
            })
          : tr('toast.projectLoadedNoPads', { name: loaded.setName }),
        loadedPadCount > 0 ? 'success' : 'info'
      );
      return loadedPadCount > 0;
    } catch (err) {
      console.error('Project load error:', err);
      setLedText('ERR');
      showToast((err as Error).message || tr('toast.projectLoadError'), 'warn');
      return false;
    }
  };

  /**
   * Samples restored from an archive are lazy slices of that archive. When the
   * archive comes from IndexedDB (autosave or LIVE backup), replacing or
   * deleting that record can make the bytes unreadable later — the pad then
   * reports "Audio element error (4) · head ?". Copy small archives into memory
   * so every slice stays valid for the whole session.
   */
  const archiveFileForLoad = async (blob: Blob, filename: string): Promise<File> => {
    const MAX_IN_MEMORY = 320 * 1024 * 1024;
    if (blob.size > 0 && blob.size <= MAX_IN_MEMORY) {
      try {
        const bytes = await blob.arrayBuffer();
        return new File([bytes], filename, { type: 'application/zip' });
      } catch {
        /* fall through to the lazy blob */
      }
    }
    return new File([blob], filename, { type: 'application/zip' });
  };

  // Restore/discard the persistent LOCAL backup left by a previous LIVE
  // session. The .spa blob is fed through the normal project loader.
  const restoreLiveBackup = async () => {
    const backup = liveBackupInfo;
    if (!backup) return;
    if (backup.padCount === 0) {
      showToast(tr('toast.backupNoPads'), 'info');
      return;
    }
    setIsLiveBackupPromptOpen(false);
    try {
      const file = await archiveFileForLoad(backup.blob, backup.filename);
      const restored = await handleLoadProject(file);
      if (!restored) {
        // Keep the archive so the user can inspect/discard it; the prompt
        // shows the saved pad count (0 means the local project was empty).
        setIsLiveBackupPromptOpen(true);
        showToast(tr('toast.backupEmptyOrUnreadable'), 'warn');
        return;
      }
      await clearLiveBackup();
      setLiveBackupInfo(null);
      showToast(tr('toast.localBackupRestored'), 'success');
    } catch (err) {
      showToast(
        tr('toast.backupRestoreFailed', {
          detail: err instanceof Error ? ` (${err.message})` : '',
        }),
        'warn'
      );
    }
  };

  const discardLiveBackup = async () => {
    setIsLiveBackupPromptOpen(false);
    await clearLiveBackup().catch(() => {});
    setLiveBackupInfo(null);
    showToast(tr('toast.localBackupDiscarded'), 'info');
  };

  const restoreSessionAutosave = async () => {
    const autosave = sessionAutosaveInfo;
    if (!autosave) return;
    if (autosave.padCount === 0) {
      showToast(tr('toast.autosaveNoPads'), 'info');
      return;
    }
    setIsSessionRestorePromptOpen(false);
    try {
      const file = await archiveFileForLoad(autosave.blob, autosave.filename);
      const restored = await handleLoadProject(file);
      if (!restored) {
        setIsSessionRestorePromptOpen(true);
        showToast(tr('toast.autosaveRestoreFailed'), 'warn');
        return;
      }
      setSessionAutosaveInfo(null);
      showToast(tr('toast.lastProjectRestored'), 'success');
    } catch (err) {
      setIsSessionRestorePromptOpen(true);
      showToast(
        tr('toast.autosaveRestoreFailedDetail', {
          detail: err instanceof Error ? ` (${err.message})` : '',
        }),
        'warn'
      );
    }
  };

  const discardSessionAutosave = async () => {
    setIsSessionRestorePromptOpen(false);
    await clearSessionAutosave().catch(() => {});
    setSessionAutosaveInfo(null);
    showToast(tr('toast.autosaveDiscarded'), 'info');
  };

  // Export to Device-Specific Format (EXPORT TO SP)
  const runExport = async (
    exportBanks: ProjectBanks,
    options?: {
      ogNativeCard?: boolean;
      ogBankDefaults?: Record<BankId, OgBankDefaults>;
      sp555NativeCard?: boolean;
      sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
      sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
    }
  ) => {
    const total = calculateTotalSamples();

    // Native card content on iPad: write the ZIP sequentially instead of
    // building it in memory (JSZip), which iOS killed on large projects.
    const nativeContent =
      targetDevice === 'SP-404_MK2' ||
      targetDevice === 'SP-404_SX_A' ||
      targetDevice === 'SP-303' ||
      !!options?.ogNativeCard ||
      !!options?.sp555NativeCard;
    if (isNativeFileHost() && nativeContent) {
      await handleNativeZipExport(options);
      return;
    }

    // Remaining iPad path (legacy WAV ZIP): keep a memory guard.
    if (isNativeFileHost()) {
      let bytes = 0;
      for (const bank of ALL_BANK_IDS) {
        const pads = banks[bank];
        if (!pads) continue;
        for (const sample of Object.values(pads)) {
          if (sample) bytes += sample.sizeBytes || 0;
        }
      }
      if (bytes > 400 * 1024 * 1024) {
        showToast(tr('toast.zipTooBigNative'), 'warn');
        setIsExportModalOpen(false);
        return;
      }
    }

    setIsExportModalOpen(true);
    exportStartedAtRef.current = Date.now();
    setExportClockNow(Date.now());
    setLedText('EXP');
    setLedSubtext('PACK');

    try {
      const result = await exportToSPZip(
        setName,
        exportBanks,
        targetDevice,
        (progress) => {
          setExportProgress(progress);
          if (progress.currentFile) {
            const nameOnly = progress.currentFile.split('/').pop()?.replace('.wav', '').replace('.WAV', '') || 'EXP';
            setLedText(nameOnly.substring(0, 4));
          }
        },
        mk2BankDefaults,
        sxBankDefaults,
        {
          ...options,
          ogBankDefaults,
          sp555BankDefaults,
          sp303BankDefaults,
          mk2Extras: await collectMk2Extras(),
        }
      );

      if (result.cancelled) {
        setIsExportModalOpen(false);
        setLedText('IDLE');
        setLedSubtext('READY');
        return;
      }

      setLastExportedBlob(result.blob ?? null);
      setLastExportedFilename(result.filename);
      setLastExportSavedToFile(!!result.savedToFile);

      if (result.blob) downloadBlob(result.blob, result.filename);
      setLedText('DONE');
      setLedSubtext('EXPORT');
      const noteSuffix = result.notes && result.notes.length > 0 ? ` — ${result.notes.join(' | ')}` : '';
      const sizeSuffix = result.bytes ? ` · ${(result.bytes / 1048576).toFixed(1)} MB` : '';
      showToast(
        result.savedToFile
          ? tr('toast.archiveSaved', {
              device: currentProfile.name,
              file: result.filename,
              count: result.sampleCount,
              size: sizeSuffix,
              notes: noteSuffix,
            })
          : tr('toast.archiveGenerated', {
              device: currentProfile.name,
              file: result.filename,
              count: result.sampleCount,
              notes: noteSuffix,
            }),
        result.notes && result.notes.length > 0 ? 'warn' : 'success'
      );
    } catch (err) {
      console.error('SP export error:', err);
      setExportProgress({
        status: 'error',
        processedCount: 0,
        totalCount: total,
        percent: 0,
        errorMessage: (err as Error).message || tr('toast.exportZipError'),
      });
      setLedText('ERR');
      setLedSubtext('FAIL');
    }
  };

  const handleExportSP = async () => {
    const total = calculateTotalSamples();
    // Card machines can still reach the card with an empty project: loading the
    // card's own pads into the editor is a valid starting point.
    if (total === 0 && !['SP-404_OG', 'SP-555', 'SP-303', 'SP-404_SX_A'].includes(targetDevice)) {
      showToast(tr('toast.noSamplesExport', { device: currentProfile.shortLabel }), 'warn');
      return;
    }

    // Devices with direct card write choose the destination BEFORE any build.
    // This prevents the old ZIP -> cancel -> direct-write double conversion.
    if (['SP-404_MK2', 'SP-404_SX_A', 'SP-404_OG', 'SP-555', 'SP-303'].includes(targetDevice)) {
      setIsExportChoiceOpen(true);
      return;
    }

    await runExport(banks);
  };

  const handleExportChoice = async (choice: ExportChoice) => {
    setIsExportChoiceOpen(false);

    if (choice === 'mk2-usb') {
      if (!MK2_USB_AVAILABLE) {
        showToast(tr('toast.windowsBetaNoUsb'), 'warn');
        return;
      }
      setIsMk2SendOpen(true);
      return;
    }

    if (choice === 'direct') {
      await handleWriteSD();
      return;
    }

    if (targetDevice === 'SP-404_OG') {
      if (choice === 'zip-native') await handleOgChooseNative();
      else if (choice === 'zip-wav') await handleOgChooseWav();
      return;
    }

    if (targetDevice === 'SP-555') {
      if (choice === 'zip-native') await handleSp555ChooseNative();
      else if (choice === 'zip-wav') await handleSp555ChooseWav();
      return;
    }

    if (targetDevice === 'SP-303') {
      const plan = applySP303Remap(banks);
      if (plan.moves.length > 0) {
        setRemapPlan({ device: 'SP-303', moves: plan.moves, dropped: plan.dropped });
        return;
      }
    }

    await runExport(banks);
  };

  const handleOgChooseNative = async () => {
    setIsOgExportChoiceOpen(false);
    const plan = applyOgRemap(banks);
    if (plan.moves.length > 0) {
      setRemapPlan({ device: 'SP-404_OG', moves: plan.moves, dropped: plan.dropped });
      return;
    }
    await runExport(banks, { ogNativeCard: true });
  };

  const handleOgChooseWav = async () => {
    setIsOgExportChoiceOpen(false);
    await runExport(banks);
  };

  const handleSp555ChooseNative = async () => {
    const plan = applySp555Remap(banks);
    if (plan.moves.length > 0) {
      setRemapPlan({ device: 'SP-555', moves: plan.moves, dropped: plan.dropped });
      return;
    }
    await runExport(banks, { sp555NativeCard: true });
  };

  const handleSp555ChooseWav = async () => {
    await runExport(banks);
  };

  const handleConfirmRemap = async () => {
    if (!remapPlan) return;
    const isOg = remapPlan.device === 'SP-404_OG';
    const is555 = remapPlan.device === 'SP-555';
    const plan = isOg
      ? applyOgRemap(banks)
      : is555
      ? applySp555Remap(banks)
      : applySP303Remap(banks);
    setBanks(plan.banks);
    setCurrentBank(plan.moves[0]?.toBank ?? 'C');
    setRemapPlan(null);
    const moved = plan.moves.map((m) => `${m.from}→${m.to}`).join(', ');
    showToast(
      tr('toast.remapMoved', {
        count: plan.moves.length,
        banks: isOg || is555 ? 'C-J' : 'C/D',
        list: moved,
        dropped: plan.dropped.length ? ` (dropped: ${plan.dropped.join(', ')})` : '',
      }),
      'warn'
    );
    await runExport(plan.banks, is555 ? { sp555NativeCard: true } : { ogNativeCard: isOg });
  };

  // Write project directly onto the SD card (File System Access, no ZIP).
  // MK2: IMPORT/<project>/ native project. SX/A: ROLAND/… WAVs (read straight off the card).
  /**
   * P4 — Integrate: read the card's table and audio, then hand them to the
   * existing OG card importer. Nothing is written to the card; the point is to
   * bring the card's pads into the editor.
   */
  const integrateOgCard = async (
    inventory: OgCardInventory,
    sdRoot: FSDirHandle,
    cardRoot: string,
    is555: boolean
  ): Promise<number> => {
    const drop: DroppedFile[] = [];
    const table = await readCardBytes(sdRoot, `${cardRoot}/WVCINFO0.SPD`);
    if (!table) return 0;
    drop.push({
      name: 'WVCINFO0.SPD',
      path: 'WVCINFO0.SPD',
      size: table.length,
      file: new File([table as unknown as BlobPart], 'WVCINFO0.SPD', { type: 'application/octet-stream' }),
    });
    for (const slot of inventory.slots) {
      if (slot.status === 'empty' || slot.status === 'missing-file') continue;
      for (const name of [slot.leftFile, slot.rightFile]) {
        if (!name) continue;
        const bytes = await readCardBytes(sdRoot, `${cardRoot}/${name}`);
        if (!bytes) continue;
        drop.push({
          name,
          path: name,
          size: bytes.length,
          file: new File([bytes as unknown as BlobPart], name, { type: 'application/octet-stream' }),
        });
      }
    }
    if (drop.length <= 1) return 0;
    // The OG and the SP-555 share the file naming but not the entry layout:
    // using the OG parser on a 555 card silently dropped a third of the pads.
    if (is555) await handleSp555CardImport(drop);
    else await handleOgCardImport(drop);
    return inventory.usedSlots;
  };

  // Resolving the promise inside the state updater ran the whole write flow
  // during a React render: the SP-555 Replace path deadlocked that way. Keep
  // the resolver aside and call it after the state update.
  const cardAnalysisResolveRef = useRef<
    ((value: { choice: CardWriteMode; actions?: Partial<Record<OgBank, BankConflictAction>> }) => void) | null
  >(null);

  const askCardAnalysis = (payload: {
    inventory: OgCardInventory;
    appPads: number;
    conflicts: number;
    preservable: number;
    conflictsByBank: { bank: OgBank; appPads: number; conflicts: number }[];
  }) =>
    new Promise<{ choice: CardWriteMode; actions?: Partial<Record<OgBank, BankConflictAction>> }>(
      (resolve) => {
        cardAnalysisResolveRef.current = resolve;
        setCardAnalysis({ ...payload, resolve });
      }
    );

  const answerCardAnalysis = (
    choice: CardWriteMode,
    actions?: Partial<Record<OgBank, BankConflictAction>>
  ) => {
    const resolve = cardAnalysisResolveRef.current;
    cardAnalysisResolveRef.current = null;
    setCardAnalysis(null);
    resolve?.({ choice, actions });
  };

  // Patterns and screens of the LIVE project copy: the MK2 export includes them
  // instead of creating empty PTN/ and PICTURE/ folders.
  const collectMk2Extras = async () => {
    if (targetDevice !== 'SP-404_MK2') return undefined;
    // iPad: pictures/patterns come from the locally imported project.
    if (isNativeFileHost() && (mk2LocalPictures || mk2LocalPatterns)) {
      return {
        patterns: mk2LocalPatterns ?? undefined,
        pictures: mk2LocalPictures ?? undefined,
      };
    }
    if (mk2LiveCurrent < 1) return undefined;
    const bridge = mk2Bridge();
    if (!bridge?.projectExtras) return undefined;
    try {
      const res = await bridge.projectExtras(mk2LiveCurrent);
      if (!res.ok) return undefined;
      return { patterns: res.patterns, pictures: res.pictures };
    } catch {
      return undefined;
    }
  };

  /**
   * iPad card export: no directory handle, so every entry is streamed to the
   * app cache and the folder is handed to Files at the end. OG/SX/303 stream
   * through the builders' `onEntry` hook (no entries array), the others build
   * their list first.
   */
  /**
   * iPad: render a pattern to WAV without the machine. Bounce mixes every note
   * into one stereo file; MULTIPAD writes one file per pad used by the pattern.
   */
  const renderPatternLocal = async (
    pattern: Mk2Pattern,
    mode: 'bounce' | 'multipad',
    tempo: number
  ): Promise<boolean> => {
    const tps = (Math.max(20, tempo) / 60) * 480; // ticks per second
    const notes = pattern.notes.filter((note) => note.pad >= 1 && note.pad <= 16);
    if (notes.length === 0) {
      showToast(tr('patterns.sendNeedLive'), 'warn');
      return false;
    }
    setLedText('PTN');
    setLedSubtext(mode === 'bounce' ? 'WAV' : 'PAD');
    try {
      const ctx = audioEngine.getAudioContext();
      const sampleRate = ctx.sampleRate || 48000;
      const buffers = new Map<string, AudioBuffer | null>();
      const load = async (bankIndex: number, pad: number): Promise<AudioBuffer | null> => {
        const key = `${bankIndex}-${pad}`;
        if (buffers.has(key)) return buffers.get(key) ?? null;
        const bank = ALL_BANK_IDS[bankIndex];
        let sample = banks[bank]?.[pad];
        let result: AudioBuffer | null = null;
        if (sample) {
          try {
            sample = await hydrateLazySample(bank, pad, sample);
          } catch {
            /* fall through */
          }
          result = sample.audioBuffer ?? null;
        }
        buffers.set(key, result);
        return result;
      };

      type Job = {
        bankIndex: number;
        pad: number;
        start: number;
        end: number;
        velocity: number;
        loop: boolean;
        /** Pitch + BPM SYNC, pad volume and pan, as the app plays them. */
        rate: number;
        gain: number;
        pan: number;
      };
      const jobs: Job[] = [];
      let maxEnd = 0;
      for (const note of notes) {
        const buffer = await load(note.bank, note.pad);
        if (!buffer) continue;
        const start = note.tick / tps;
        const gate = note.gate > 0 ? note.gate / tps : buffer.duration;
        const sourceSample = banks[ALL_BANK_IDS[note.bank]]?.[note.pad];
        const playback = sourceSample ? mk2PlaybackParams(sourceSample, tempo) : null;
        const loop = !!sourceSample?.mk2?.loop;
        const rate = Math.max(0.25, Math.min(4, playback?.playbackRate ?? 1));
        // A pitched pad is shorter (rate > 1) or longer (rate < 1) than its
        // source; the note must not cut it at the source duration.
        const natural = buffer.duration / rate;
        const end = start + (loop ? gate : Math.min(gate, natural));
        jobs.push({
          bankIndex: note.bank,
          pad: note.pad,
          start,
          end,
          velocity: note.velocity,
          loop,
          rate,
          gain: Math.max(0, Math.min(1, (note.velocity / 127) * (playback?.volumeScale ?? 1))),
          pan: Math.max(-1, Math.min(1, playback?.pan ?? 0)),
        });
        if (end > maxEnd) maxEnd = end;
      }
      if (jobs.length === 0) {
        showToast(tr('patterns.sendNeedLive'), 'warn');
        return false;
      }
      const renderBlob = async (subset: Job[]): Promise<Blob> => {
        const seconds = Math.max(1, Math.min(900, maxEnd + 1));
        const off = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
        for (const job of subset) {
          const buffer = await load(job.bankIndex, job.pad);
          if (!buffer) continue;
          const source = off.createBufferSource();
          source.buffer = buffer;
          source.loop = job.loop;
          source.playbackRate.value = job.rate;
          const gain = off.createGain();
          gain.gain.value = job.gain;
          if (typeof off.createStereoPanner === 'function') {
            const panner = off.createStereoPanner();
            panner.pan.value = job.pan;
            source.connect(panner);
            panner.connect(gain);
          } else {
            source.connect(gain);
          }
          gain.connect(off.destination);
          source.start(Math.max(0, job.start));
          if (!job.loop) source.stop(Math.max(job.start + 0.01, job.end));
        }
        const rendered = await off.startRendering();
        return audioBufferToWavBlob(rendered);
      };

      const tag = (setName || 'SP-Architect').replace(/[^\w .-]+/g, '_');
      if (mode === 'bounce') {
        downloadBlob(await renderBlob(jobs), `${tag}_PTN_${pattern.label.replace('-', '')}.wav`);
      } else {
        const groups = new Map<string, Job[]>();
        for (const job of jobs) {
          const key = `${job.bankIndex}-${job.pad}`;
          const list = groups.get(key) ?? [];
          list.push(job);
          groups.set(key, list);
        }
        // On iPad one file per share sheet is unreliable: write the whole set
        // into an export folder and present it once.
        const sink = isNativeFileHost()
          ? openNativeExport(`${tag}_PTN_${pattern.label.replace('-', '')}_MULTIPAD`)
          : null;
        for (const [key, subset] of groups) {
          const [bankIndex, pad] = key.split('-').map(Number);
          const name = `${tag}_PTN_${pattern.label.replace('-', '')}_${ALL_BANK_IDS[bankIndex]}${String(pad).padStart(2, '0')}.wav`;
          const blob = await renderBlob(subset);
          if (sink) await sink.write(name, blob);
          else downloadBlob(blob, name);
        }
        if (sink) await sink.finish();
      }
      setLedSubtext('DONE');
      showToast(tr('patterns.exportedWav'), 'success');
      return true;
    } catch (err) {
      console.error('local pattern render failed:', err);
      showToast(tr('patterns.failed'), 'warn');
      return false;
    }
  };

  /** iPad: ZIP written sequentially to disk, so a 2.7 GB project fits. */
  const handleNativeZipExport = async (options?: {
    ogNativeCard?: boolean;
    sp555NativeCard?: boolean;
  }): Promise<boolean> => {
    const name = `${setNameRef.current || 'SP-Architect'}-${currentProfile.name}`;
    const zip = openNativeZip(name);
    if (!zip) return false;
    setIsExportModalOpen(true);
    setExportProgress({
      status: 'converting',
      processedCount: 0,
      totalCount: calculateTotalSamples(),
      percent: 0,
    });
    let written = 0;
    const total = Math.max(1, calculateTotalSamples());
    const addEntry = async (entry: { path: string; data: Uint8Array | Blob }) => {
      await zip.add(entry.path, entry.data);
      written += 1;
      setExportProgress({
        status: 'converting',
        currentFile: entry.path,
        processedCount: written,
        totalCount: total,
        percent: Math.min(99, Math.floor((written / total) * 100)),
      });
    };
    try {
      if (targetDevice === 'SP-404_MK2') {
        const build = await buildMk2ProjectEntries(
          setName,
          banks,
          (p) => setExportProgress(p),
          mk2BankDefaults,
          await collectMk2Extras()
        );
        for (const entry of build.entries) await addEntry(entry);
      } else if (targetDevice === 'SP-555') {
        const build = await buildSp555Entries(banks, (p) => setExportProgress(p), sp555BankDefaults);
        for (const entry of build.entries) await addEntry(entry);
      } else if (targetDevice === 'SP-404_OG') {
        await buildOgEntries(banks, (p) => setExportProgress(p), ogBankDefaults, addEntry);
      } else if (targetDevice === 'SP-404_SX_A') {
        await buildSXAEntries(banks, (p) => setExportProgress(p), sxBankDefaults, addEntry);
      } else if (targetDevice === 'SP-303') {
        await buildSP303Entries(banks, (p) => setExportProgress(p), sp303BankDefaults, addEntry);
      }
      setExportProgress({
        status: 'converting',
        processedCount: written,
        totalCount: written,
        percent: 100,
        currentFile: tr('toast.chooseCardFolder'),
      });
      setIsExportModalOpen(false);
      setExportProgress({ status: 'idle', processedCount: 0, totalCount: 0, percent: 0 });
      const ok = await zip.finish();
      if (ok) showToast(tr('toast.archiveGenerated', {
        device: currentProfile.name,
        file: `${name}.zip`,
        count: written,
        notes: '',
      }), 'success');
      return ok;
    } catch (err) {
      console.error('native zip export failed:', err);
      await zip.abort();
      showToast(tr('toast.directWriteUnavailable'), 'warn');
      return false;
    } finally {
      setIsWritingSd(false);
      setIsExportModalOpen(false);
      setExportProgress({ status: 'idle', processedCount: 0, totalCount: 0, percent: 0 });
    }
  };

  const handleNativeCardWrite = async () => {
    const name = `${setNameRef.current || 'SP-Architect'}-${currentProfile.name}`;
    const sink = openNativeExport(name);
    if (!sink) {
      showToast(tr('toast.directWriteUnavailable'), 'warn');
      return;
    }
    setIsWritingSd(true);
    setLedText('CARD');
    setLedSubtext('WRITE');
    setExportProgress({
      status: 'converting',
      processedCount: 0,
      totalCount: calculateTotalSamples(),
      percent: 0,
    });
    let written = 0;
    const writeEntry = async (entry: { path: string; data: Uint8Array | Blob }) => {
      await sink.write(entry.path, entry.data);
      written += 1;
      const total = Math.max(written, calculateTotalSamples());
      setExportProgress({
        status: 'converting',
        currentFile: entry.path,
        processedCount: written,
        totalCount: total,
        percent: Math.min(99, Math.floor((written / total) * 100)),
      });
    };
    try {
      if (targetDevice === 'SP-404_OG') {
        await buildOgEntries(banks, (p) => setExportProgress(p), ogBankDefaults, writeEntry);
      } else if (targetDevice === 'SP-404_SX_A') {
        await buildSXAEntries(banks, (p) => setExportProgress(p), sxBankDefaults, writeEntry);
      } else if (targetDevice === 'SP-303') {
        await buildSP303Entries(banks, (p) => setExportProgress(p), sp303BankDefaults, writeEntry);
      } else if (targetDevice === 'SP-555') {
        const build = await buildSp555Entries(banks, (p) => setExportProgress(p), sp555BankDefaults);
        for (const entry of build.entries) await writeEntry(entry);
      } else if (targetDevice === 'SP-404_MK2') {
        const build = await buildMk2ProjectEntries(
          setName,
          banks,
          (p) => setExportProgress(p),
          mk2BankDefaults,
          await collectMk2Extras()
        );
        for (const entry of build.entries) await writeEntry(entry);
      }
      // Everything is written: show 100 %, release the in-app modal, then let
      // the native Files sheet take over. Keeping the modal open on top of a
      // native sheet left the export blocked at 99 %.
      setExportProgress({
        status: 'converting',
        processedCount: written,
        totalCount: written,
        percent: 100,
        currentFile: tr('toast.chooseCardFolder'),
      });
      setIsWritingSd(false);
      setIsExportModalOpen(false);
      // Never hang if the native sheet does not report back.
      const ok = await Promise.race([
        sink.finish(),
        new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 180000)),
      ]);
      if (ok) {
        showToast(
          tr('toast.sdProjectWritten', { folder: name, files: written }),
          'success'
        );
        setLedSubtext('DONE');
      } else {
        setLedSubtext('CANCEL');
      }
    } catch (err) {
      console.error('iPad card write failed:', err);
      await sink.abort();
      showToast(tr('toast.directWriteUnavailable'), 'warn');
    } finally {
      setIsWritingSd(false);
      setIsExportModalOpen(false);
      setExportProgress({
        status: 'idle',
        processedCount: 0,
        totalCount: 0,
        percent: 0,
      });
    }
  };

  const handleWriteSD = async () => {
    const sdCapable =
      targetDevice === 'SP-404_MK2' ||
      targetDevice === 'SP-404_SX_A' ||
      targetDevice === 'SP-404_OG' ||
      targetDevice === 'SP-555' ||
      targetDevice === 'SP-303';
    if (!sdCapable) return;
    if (!isSdWriteSupported()) {
      // iPad: no writable directory handle. Stream the card tree into the app
      // cache, then let Files copy it to the SD card / external drive.
      if (isNativeFileHost()) {
        await handleNativeCardWrite();
        return;
      }
      showToast(tr('toast.directWriteUnavailable'), 'warn');
      return;
    }
    // Resolve SD folder: remembered (re-grant in this click gesture) or fresh picker.
    let sdRoot;
    try {
      const remembered = await loadRememberedSdRoot(sdHandleKey);
      if (remembered && (remembered.granted || (await ensureSdPermission(remembered.handle)))) {
        sdRoot = remembered.handle;
      } else {
        sdRoot = await pickSdRoot();
        await rememberSdRoot(sdRoot, sdHandleKey);
        setSdRemembered(true);
      }
    } catch (err) {
      const e = err as Error;
      if (e?.name !== 'AbortError') {
        console.error('Card folder picker failed:', e?.name, e?.message, e);
        showToast(tr('toast.cardFolderError', { name: e?.name || 'Error', message: e?.message || 'unknown' }), 'warn');
      }
      return; // user cancelled or picker failed
    }

    // Preflight: identify the card from its existing project tree. Media type
    // alone cannot tell OG from SP-555 (both CF) or SX/A from MK2 (both SD).
    try {
      const inspection = await inspectSdCard(sdRoot);
      const target = DEVICE_PROFILES[targetDevice];
      const foreign = inspection.families.filter((family) => family !== targetDevice);
      if (foreign.length > 0) {
        const found = inspection.families
          .map((family) => DEVICE_PROFILES[family]?.shortLabel || family)
          .join(', ');
        const ok = window.confirm(
          `This card already contains a ${found} project (${inspection.evidence.join(', ')}).\n\n` +
            `You are about to write a ${target.shortLabel} project to it.\n\n` +
            `Continue? Existing files with the same names will be overwritten.`
        );
        if (!ok) {
          showToast(tr('toast.directWriteCancelledMismatch'), 'info');
          return;
        }
      } else if (inspection.blank) {
        // No ROLAND project detected. If the folder is not empty, make the user
        // confirm: this is how files end up in the wrong place.
        let top: { name: string; dir: boolean }[] = [];
        try {
          top = await listCardDir(sdRoot, '');
        } catch {
          top = [];
        }
        const interesting = top.filter((e) => !e.name.startsWith('.'));
        if (interesting.length > 0) {
          const preview = interesting.slice(0, 6).map((e) => e.name + (e.dir ? '/' : '')).join(', ');
          const hasRoland = inspection.rolandRoot === true;
          const headline = hasRoland
            ? `This card has no ${target.shortLabel} project index yet.\n\n` +
              `A ROLAND folder is already there, but it carries no pad table ` +
              `(${target.shortLabel === 'SP-303' ? 'SMPINFO0.SP0' : 'WVCINFO0.SPD'}), so the card is ` +
              `either blank or was formatted by the machine and never written.`
            : `This folder does not look like a ${target.shortLabel} card: no ROLAND project was found.`;
          const ok = window.confirm(
            `${headline}\n\n` +
              `It already contains: ${preview}${interesting.length > 6 ? ', …' : ''}\n\n` +
              `Writing will add or overwrite files directly in this folder.\nContinue?`
          );
          if (!ok) {
            showToast(tr('toast.directWriteNothing'), 'info');
            return;
          }
        } else {
          showToast(
            tr('toast.emptyFolderWriting', { device: target.shortLabel }),
            'info'
          );
        }
      }
    } catch (err) {
      // Detection is best-effort: never block a write because a read failed.
      console.warn('Card family preflight failed:', err);
    }

    // Read-only analysis before an SP-404 OG write. The OG keeps its pads in a
    // single table, so rebuilding that table hides any audio the app does not
    // know about. Show it before touching anything.
    let ogMergeSpecs: ReturnType<typeof ogMergeBase> | ReturnType<typeof sp555MergeBase> | undefined;
    let ogEffectiveBanks: typeof banks | undefined;
    let ogPlanNote = '';
    // Both card machines share the same analysis -> merge -> conflicts flow.
    const cardTool =
      targetDevice === 'SP-404_OG'
        ? {
            scan: scanOgCard,
            mergeBase: ogMergeBase,
            preserved: ogMergePreservedCount,
            conflicts: ogConflictsByBank,
            plan: planOgCardWrite,
            banks: OG_BANKS as readonly string[],
            padsPerBank: 12,
            slotIndex: ogSlotIndex as (bank: string, pad: number) => number,
          }
        : targetDevice === 'SP-555'
          ? {
              scan: scanSp555Card,
              mergeBase: sp555MergeBase,
              preserved: sp555MergePreservedCount,
              conflicts: sp555ConflictsByBank,
              plan: planSp555CardWrite,
              banks: SP555_BANKS as readonly string[],
              padsPerBank: 16,
              slotIndex: sp555SlotIndex as (bank: string, pad: number) => number,
            }
          : targetDevice === 'SP-404_SX_A'
            ? {
                scan: scanSxaCard,
                mergeBase: sxaMergeBase,
                preserved: sxaMergePreservedCount,
                conflicts: sxaConflictsByBank,
                plan: planSxaCardWrite,
                banks: SXA_BANKS as readonly string[],
                padsPerBank: 12,
                slotIndex: sxaSlotIndex as (bank: string, pad: number) => number,
              }
            : targetDevice === 'SP-303'
            ? {
                scan: scanSp303Card,
                // The SP-303 table is a different record layout: analysis and
                // import are supported, but the card is rewritten whole.
                mergeBase: () => [],
                preserved: () => 0,
                conflicts: () => [],
                plan: () => ({ banks, moves: [], kept: [], dropped: [] }),
                banks: SP303_BANKS as readonly string[],
                padsPerBank: 8,
                slotIndex: sp303SlotIndex as (bank: string, pad: number) => number,
              }
            : null;
    if (cardTool) {
      try {
        const cardFs: CardFs = {
          readFile: (rel) => readCardBytes(sdRoot, rel),
          listDir: (rel) => listCardDir(sdRoot, rel),
        };
        const inventory: any = await cardTool.scan(cardFs as any);
        // A card with no table and no audio has nothing to lose: no need to
        // interrupt the user with an analysis screen.
        const worthShowing =
          inventory.hasTable || inventory.totalSmpBytes > 0 || inventory.othersCount > 0;
        if (worthShowing) {
          const profile = DEVICE_PROFILES[targetDevice];
          let appPads = 0;
          for (const bank of profile.banks) {
            const bankPads = banks[bank];
            if (!bankPads) continue;
            for (let pad = 1; pad <= profile.padCount; pad++) if (bankPads[pad]) appPads += 1;
          }
          let conflicts = 0;
          for (const bank of cardTool.banks) {
            const bankPads = banks[bank as keyof typeof banks];
            if (!bankPads) continue;
            for (let pad = 1; pad <= cardTool.padsPerBank; pad++) {
              if (!bankPads[pad]) continue;
              if (inventory.slots[cardTool.slotIndex(bank, pad)]?.status !== 'empty') conflicts += 1;
            }
          }
          const decision = await askCardAnalysis({
            inventory,
            appPads,
            conflicts,
            // Pads the merge actually keeps: healthy card pads minus the ones
            // this project overwrites.
            preservable: Math.max(0, cardTool.preserved(inventory) - conflicts),
            conflictsByBank: cardTool.conflicts(banks, inventory) as any,
          });
          if (decision.choice === 'cancel') {
            showToast(tr('toast.writeCancelled'), 'info');
            return;
          }
          if (decision.choice === 'integrate') {
            const existing = ALL_BANK_IDS.reduce(
              (n, b) => n + Object.values(banks[b] || {}).filter(Boolean).length,
              0
            );
            if (
              existing > 0 &&
              !window.confirm(
                `Load ${inventory.usedSlots} pad(s) from the card into the project?\n\n` +
                  `The current project (${existing} pad(s)) will be replaced. Nothing is written to the card.`
              )
            ) {
              showToast(tr('toast.loadCancelled'), 'info');
              return;
            }
            let loaded = 0;
            if (targetDevice === 'SP-303') {
              // 303 files live at the card root, not in a ROLAND folder.
              const files: File[] = [];
              for (const slot of inventory.slots) {
                if (slot.status === 'empty' || slot.status === 'missing-file') continue;
                for (const name of [slot.leftFile, slot.rightFile]) {
                  if (!name) continue;
                  const bytes = await readCardBytes(sdRoot, name);
                  if (!bytes) continue;
                  files.push(new File([bytes as unknown as BlobPart], name));
                }
              }
              const table = await readCardBytes(sdRoot, 'SMPINFO0.SP0');
              if (table) files.unshift(new File([table as unknown as BlobPart], 'SMPINFO0.SP0'));
              if (files.length > 0) await handleSp0Import(files, 1, currentBank);
              loaded = inventory.usedSlots;
            } else if (targetDevice === 'SP-404_SX_A') {
              const drop: DroppedFile[] = [];
              const table = await readCardBytes(sdRoot, SXA_CARD_TABLE_PATH);
              if (table) {
                drop.push({
                  name: 'PAD_INFO.BIN',
                  path: 'PAD_INFO.BIN',
                  size: table.length,
                  file: new File([table as unknown as BlobPart], 'PAD_INFO.BIN'),
                });
              }
              for (const slot of inventory.slots) {
                if (slot.status === 'empty' || slot.status === 'missing-file') continue;
                const bytes = await readCardBytes(sdRoot, `${SXA_CARD_ROOT}/${slot.file}`);
                if (!bytes) continue;
                drop.push({
                  name: slot.file,
                  path: slot.file,
                  size: bytes.length,
                  file: new File([bytes as unknown as BlobPart], slot.file),
                });
              }
              if (drop.length > 1) await handleNativeProjectImport(drop);
              loaded = inventory.usedSlots;
            } else {
              loaded = await integrateOgCard(
                inventory,
                sdRoot,
                targetDevice === 'SP-555' ? 'ROLAND/SP555' : 'ROLAND/SP404',
                targetDevice === 'SP-555'
              );
            }
            showToast(
              loaded > 0
                ? `Loaded ${loaded} pad(s) from the card. Review, then export again.`
                : 'Nothing could be loaded from this card.',
              loaded > 0 ? 'success' : 'warn'
            );
            return;
          }
          if (appPads === 0) {
            showToast(tr('toast.noPadsProject'), 'info');
            return;
          }
          if (decision.choice === 'merge') {
            ogMergeSpecs = cardTool.mergeBase(inventory) as any;
            const plan: any = cardTool.plan(banks, inventory, (decision.actions ?? {}) as any);
            ogEffectiveBanks = plan.banks;
            if (plan.moves.length > 0) {
              ogPlanNote += ` Relocated: ${plan.moves
                .map((m: any) => `${m.from}->${m.to}`)
                .join(', ')}.`;
            }
            if (plan.kept.length > 0) {
              ogPlanNote += ` Kept card pads in ${plan.kept
                .map((k: any) => `${k.bank} (${k.count})`)
                .join(', ')}.`;
            }
            if (plan.dropped.length > 0) {
              ogPlanNote += ` Dropped: ${plan.dropped.join(', ')}.`;
            }
          }
        }
      } catch (err) {
        // Never block a write because the analysis failed.
        console.warn('Card analysis failed:', err);
      }
    }

    // The card path never went through the ZIP exporter, so the shared elapsed
    // clock was never started: the dialog showed "<1s elapsed · estimating…"
    // for the whole conversion, which reads as a frozen app on a long project.
    exportStartedAtRef.current = Date.now();
    setExportClockNow(Date.now());
    /**
     * Refuse to start a write that cannot fit. A 64 MB SmartMedia fills up in a
     * few pads, and running out of space mid-card made macOS unmount the
     * volume on a tester's machine. Nothing is written when this returns false.
     */
    const spaceGuard = async (
      entries: { data: Uint8Array | Blob }[],
      label: string
    ): Promise<boolean> => {
      const needed = entriesByteSize(entries);
      const space = await cardFreeSpace(sdRoot);
      if (!space) return true; // host cannot tell: keep the old behaviour
      // FAT tables, directory entries and the cluster rounding on the last
      // file: 128 KB or 2% of the volume, whichever is larger. Cap the margin
      // so a card path hosted on a huge disk (test harness, folder volume) does
      // not require several GB of reserve.
      const margin = Math.min(
        512 * 1024 * 1024,
        Math.max(128 * 1024, Math.round(space.total * 0.02))
      );
      if (needed + margin <= space.free) return true;
      showToast(
        tr('toast.notEnoughRoom', {
          media: label,
          needed: formatBytes(needed),
          free: formatBytes(space.free),
        }),
        'warn'
      );
      return false;
    };

    setIsWritingSd(true);
    const mediaLabel =
      targetDevice === 'SP-404_OG' || targetDevice === 'SP-555'
        ? 'CF'
        : targetDevice === 'SP-303'
        ? 'SM'
        : 'SD';
    setLedText(mediaLabel);
    setLedSubtext('WRITE');
    try {
      if (targetDevice === 'SP-404_MK2') {
        const build = await buildMk2ProjectEntries(
          setName,
          banks,
          (progress) => {
            setExportProgress(progress);
          },
          mk2BankDefaults,
          await collectMk2Extras()
        );
        if (!(await spaceGuard(build.entries, 'SD card'))) return;
        const { filesWritten } = await writeMk2ProjectToSd(sdRoot, build, (written, total, file) => {
          setExportProgress({
            status: 'converting',
            currentFile: file,
            processedCount: written,
            totalCount: total,
            percent: Math.floor((written / Math.max(1, total)) * 100),
          });
        });
        const verify = await verifySdEntries(sdRoot, build.entries);
        if (verify.bad.length > 0) {
          showToast(tr('toast.verify', { media: 'SD', ok: verify.ok, bad: verify.bad.length, first: verify.bad[0] }), 'warn');
        } else {
          showToast(tr('toast.sdProjectWritten', { folder: build.projectFolder, files: filesWritten }), 'success');
          setTimeout(() => setIsExportModalOpen(false), 1500);
        }
      } else if (targetDevice === 'SP-555') {
        const build = await buildSp555Entries(
          (ogEffectiveBanks ?? banks) as typeof banks,
          (progress) => {
            setExportProgress(progress);
          },
          sp555BankDefaults,
          (ogMergeSpecs ?? Array.from({ length: 128 }, () => ({ frames: null }))) as any
        );
        if (!(await spaceGuard(build.entries, 'CF card'))) return;
        const { filesWritten } = await writeWavEntriesToSd(sdRoot, build.entries, (written, total, file) => {
          setExportProgress({
            status: 'converting',
            currentFile: file,
            processedCount: written,
            totalCount: total,
            percent: Math.floor((written / Math.max(1, total)) * 100),
          });
        });
        const verify = await verifySdEntries(sdRoot, build.entries);
        const remapNote =
          build.remapped.length > 0 ? ` Remapped: ${build.remapped.join(', ')}.` : '';
        if (verify.bad.length > 0) {
          showToast(tr('toast.verify', { media: 'CF', ok: verify.ok, bad: verify.bad.length, first: verify.bad[0] }), 'warn');
        } else {
          showToast(
            tr('toast.cfWritten555', {
              pads: build.sampleCount,
              kept: build.preservedCount,
              files: filesWritten,
              plan: ogPlanNote,
              remap: remapNote,
            }),
            build.skipped.length > 0 ? 'warn' : 'success'
          );
          setTimeout(() => setIsExportModalOpen(false), 1500);
        }
      } else if (targetDevice === 'SP-303') {
        const build = await buildSP303Entries(banks, (progress) => {
          setExportProgress(progress);
        }, sp303BankDefaults);
        if (!(await spaceGuard(build.entries, 'SmartMedia card'))) return;
        const { filesWritten } = await writeWavEntriesToSd(sdRoot, build.entries, (written, total, file) => {
          setExportProgress({
            status: 'converting',
            currentFile: file,
            processedCount: written,
            totalCount: total,
            percent: Math.floor((written / Math.max(1, total)) * 100),
          });
        });
        const verify = await verifySdEntries(sdRoot, build.entries);
        const remapNote =
          build.remapped.length > 0 ? ` Remapped: ${build.remapped.join(', ')}.` : '';
        if (verify.bad.length > 0) {
          showToast(tr('toast.verify', { media: 'SmartMedia', ok: verify.ok, bad: verify.bad.length, first: verify.bad[0] }), 'warn');
        } else {
          showToast(
            tr('toast.smWritten', {
              samples: build.sampleCount,
              files: filesWritten,
              remap: remapNote,
            }),
            build.skipped.length > 0 ? 'warn' : 'success'
          );
          setTimeout(() => setIsExportModalOpen(false), 1500);
        }
      } else if (targetDevice === 'SP-404_OG') {
        const build = await buildOgEntries(
          ogEffectiveBanks ?? banks,
          (progress) => {
            setExportProgress(progress);
          },
          ogBankDefaults,
          undefined,
          ogMergeSpecs
        );
        if (!(await spaceGuard(build.entries, 'CF card'))) return;
        const { filesWritten } = await writeWavEntriesToSd(sdRoot, build.entries, (written, total, file) => {
          setExportProgress({
            status: 'converting',
            currentFile: file,
            processedCount: written,
            totalCount: total,
            percent: Math.floor((written / Math.max(1, total)) * 100),
          });
        });
        const verify = await verifySdEntries(sdRoot, build.entries);
        const remapNote =
          build.remapped.length > 0 ? ` Remapped: ${build.remapped.join(', ')}.` : '';
        if (verify.bad.length > 0) {
          showToast(tr('toast.verify', { media: 'CF', ok: verify.ok, bad: verify.bad.length, first: verify.bad[0] }), 'warn');
        } else {
          showToast(
            tr('toast.cfWrittenOg', {
              pads: build.sampleCount,
              kept: build.preservedCount,
              files: filesWritten,
              plan: ogPlanNote,
              remap: remapNote,
            }),
            build.skipped.length > 0 ? 'warn' : 'success'
          );
          setTimeout(() => setIsExportModalOpen(false), 1500);
        }
      } else {
        const { entries, sampleCount } = await buildSXAEntries(
          (ogEffectiveBanks ?? banks) as typeof banks,
          (progress) => {
            setExportProgress(progress);
          },
          sxBankDefaults,
          undefined,
          ogMergeSpecs as any
        );
        if (!(await spaceGuard(entries, 'SD card'))) return;
        const { filesWritten } = await writeWavEntriesToSd(sdRoot, entries, (written, total, file) => {
          setExportProgress({
            status: 'converting',
            currentFile: file,
            processedCount: written,
            totalCount: total,
            percent: Math.floor((written / Math.max(1, total)) * 100),
          });
        });
        const verify = await verifySdEntries(sdRoot, entries.map((e) => ({ path: e.path, data: e.data })));
        if (verify.bad.length > 0) {
          showToast(tr('toast.verify', { media: 'SD', ok: verify.ok, bad: verify.bad.length, first: verify.bad[0] }), 'warn');
        } else {
          showToast(tr('toast.sdWavsWritten', { files: filesWritten, samples: sampleCount, device: currentProfile.name }), 'success');
          setTimeout(() => setIsExportModalOpen(false), 1500);
        }
      }
      setExportProgress((prev) => ({
        ...prev,
        status: 'complete',
        processedCount: prev.totalCount || prev.processedCount,
        percent: 100,
      }));
      setLedText('DONE');
      setLedSubtext(mediaLabel);
    } catch (err) {
      console.error('Card write error:', err);
      showToast((err as Error).message || tr('toast.cardWriteError'), 'warn');
    } finally {
      setIsWritingSd(false);
    }
  };

  // Keyboard shortcut listener for up to 16 pads and spacebar stop
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Disable pad triggering whenever user is typing in an input, textarea, or contentEditable
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable) ||
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA' ||
        document.activeElement?.tagName === 'SELECT' ||
        Boolean((document.activeElement as HTMLElement)?.isContentEditable);

      if (isInput) {
        return;
      }

      // A modal owns the keyboard while it is open: pad shortcuts and the
      // global save/export keys must not fire behind the dialog.
      if (document.querySelector('[aria-modal="true"]')) {
        return;
      }

      // The patterns view uses Space to play/stop its own preview.
      if (isPatternsView && e.code === 'Space') {
        return;
      }

      // The Edit Chop window owns the keyboard (digits preview slices,
      // arrows move, space plays). Do not trigger the pad grid behind it.
      if (chopState) {
        return;
      }

      // Undo / redo pad edits: Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y.
      const modifier = e.metaKey || e.ctrlKey;

      if (modifier && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redoEdit();
        else undoEdit();
        return;
      }
      // Global: save / open / export (physical key where possible).
      if (modifier && !e.altKey) {
        const code = e.code;
        if (code === 'KeyS' || e.key.toLowerCase() === 's') {
          e.preventDefault();
          void handleSaveProject();
          return;
        }
        if (code === 'KeyE' || e.key.toLowerCase() === 'e') {
          e.preventDefault();
          void handleExportSP();
          return;
        }
      }

      if (modifier && !e.altKey && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redoEdit();
        return;
      }

      // Any other modifier combination belongs to the system (Cmd+Q, Cmd+S…):
      // it must never be swallowed into a pad trigger.
      if (modifier || e.altKey) {
        return;
      }

      // Spacebar stops all audio
      if (e.code === 'Space') {
        e.preventDefault();
        handleStopPad();
        return;
      }

      const keyMap: Record<string, number> = {
        '1': 1, '2': 2, '3': 3, '4': 4,
        'q': 5, 'w': 6, 'e': 7, 'r': 8,
        'a': 9, 's': 10, 'd': 11, 'f': 12,
        'z': 13, 'x': 14, 'c': 15, 'v': 16,
        'Q': 5, 'W': 6, 'E': 7, 'R': 8,
        'A': 9, 'S': 10, 'D': 11, 'F': 12,
        'Z': 13, 'X': 14, 'C': 15, 'V': 16,
      };

      // Physical position first (works on AZERTY/QWERTY/QWERTZ), letter as a
      // fallback for synthetic events and exotic layouts.
      const byCode = padForCode(e.code);
      const pad = byCode || keyMap[e.key];
      if (pad && pad >= 1 && pad <= currentProfile.padCount) {
        e.preventDefault();
        if (banks[currentBank]?.[pad]) {
          handlePlayPad(pad);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [banks, currentBank, currentProfile, handlePlayPad, handleStopPad, undoEdit, redoEdit, chopState, isPatternsView]);

  const totalAssignedSamples = calculateTotalSamples();
  const currentBankPads = banks[currentBank] || {};
  const currentBankAssignedCount = Array.from(
    { length: currentProfile.padCount },
    (_, i) => i + 1
  ).filter((p) => !!currentBankPads[p]).length;

  const isLightMode = theme === 'light';

  // Estimate for the "send to MK2" dialog, before anything is encoded.
  const mk2SendStats = useMemo(() => {
    let pads = 0;
    let bytes = 52000; // PADCONF.BIN
    for (const b of ALL_BANK_IDS) {
      const bank = banks[b] || {};
      for (const key of Object.keys(bank)) {
        const sample = bank[Number(key)];
        if (!sample) continue;
        pads += 1;
        bytes += sample.sizeBytes || 0;
      }
    }
    return { pads, bytes };
  }, [banks]);
  // The launch restore prompts describe an archived project: tint them with
  // the machine stored in that archive, never with the previous session's
  // module (an MK2 backup used to show up in SX colours on iPad).
  const restoreThemeDevice =
    isSessionRestorePromptOpen && sessionAutosaveInfo?.targetDevice
      ? sessionAutosaveInfo.targetDevice
      : isLiveBackupPromptOpen && liveBackupInfo?.targetDevice
      ? liveBackupInfo.targetDevice
      : null;
  const launchThemeDevice = restoreThemeDevice ?? targetDevice;
  const deviceUI = getDeviceUITheme(launchThemeDevice, theme);
  const deviceUIStyle = {
    '--dev-accent': deviceUI.accent,
    '--dev-accent-text': deviceUI.accentText,
    '--dev-display': deviceUI.display,
    '--dev-shell-1': deviceUI.shell1,
    '--dev-shell-2': deviceUI.shell2,
    '--dev-panel-tint': deviceUI.panelTint,
    '--dev-pad-surface': deviceUI.padSurface,
    '--dev-pad-border': deviceUI.padBorder,
    '--dev-pad-empty': deviceUI.padEmpty,
    '--dev-radius': deviceUI.radius,
  } as React.CSSProperties;
  /** Occupied pads across every bank: 0 means the project is still empty. */
  const projectPadCount = ALL_BANK_IDS.reduce(
    (total, bank) => total + Object.values(banks[bank] || {}).filter(Boolean).length,
    0
  );

  // LOCAL session autosave: a debounced .spa in IndexedDB. LIVE projects are
  // owned by the MK2 (and can be multi-GB), so they are never duplicated here.
  useEffect(() => {
    if (!sessionAutosaveReadyRef.current) return;
    if (sessionAutosaveTimerRef.current !== null) {
      window.clearTimeout(sessionAutosaveTimerRef.current);
      sessionAutosaveTimerRef.current = null;
    }
    if (mk2Mode !== 'local' || isImporting || isExportRunning || isLiveLoadSettling) return;
    if (projectPadCount === 0) {
      // Keep an autosave that the user has not restored/discarded yet.
      if (!sessionAutosaveInfo) {
        void clearSessionAutosave().catch(() => {});
      }
      return;
    }
    const padCount = projectPadCount;
    const runSave = () => {
      void (async () => {
        if (sessionAutosaveBusyRef.current) return;
        sessionAutosaveBusyRef.current = true;
        try {
          const { blob, filename } = await buildSpaProjectBlob(
            setName,
            banks,
            targetDevice,
            mk2BankDefaults,
            sxBankDefaults,
            ogBankDefaults,
            sp303BankDefaults,
            sp555BankDefaults,
            undefined,
            collectSpaExtras()
          );
          await saveSessionAutosave({
            blob,
            filename,
            setName,
            targetDevice,
            savedAt: Date.now(),
            padCount,
          });
        } catch (err) {
          if (!sessionAutosaveSkipNoticeRef.current) {
            sessionAutosaveSkipNoticeRef.current = true;
            showToast(
              tr('toast.autosaveSkipped'),
              'warn'
            );
          }
          console.warn('Session autosave skipped:', err);
        } finally {
          sessionAutosaveBusyRef.current = false;
        }
      })();
    };
    // iPhone gets a shorter debounce: the app can be suspended at any time.
    const delay = isIOSPhoneHost() ? 900 : 1800;
    const timer = window.setTimeout(() => {
      sessionAutosaveTimerRef.current = null;
      pendingAutosaveRef.current = null;
      runSave();
    }, delay);
    sessionAutosaveTimerRef.current = timer;
    pendingAutosaveRef.current = runSave;
    return () => {
      if (sessionAutosaveTimerRef.current === timer) {
        window.clearTimeout(timer);
        sessionAutosaveTimerRef.current = null;
        pendingAutosaveRef.current = null;
      }
    };
  }, [
    banks,
    setName,
    targetDevice,
    mk2Mode,
    mk2BankDefaults,
    sxBankDefaults,
    ogBankDefaults,
    sp303BankDefaults,
    sp555BankDefaults,
    projectPadCount,
    isImporting,
    isExportRunning,
    isLiveLoadSettling,
    sessionAutosaveInfo,
    mk2LocalPatterns,
    mk2LocalPictures,
  ]);

  // iPhone: WebKit suspends the AudioContext while the app is in the
  // background. Re-arm it when the app comes back or on the first touch, so
  // the next pad tap is never silent.
  // iOS (iPhone + iPad): let the audio engine surface silent failures.
  useEffect(() => {
    if (!isIOSHost()) return;
    audioEngine.setErrorReporter((message) => showToast(message, 'warn'));
    return () => audioEngine.setErrorReporter(null);
  }, [showToast]);

  // iPhone diagnostics: surface the first uncaught error / rejected promise so
  // a silent failure (e.g. audio after wake) is visible instead of mute.
  useEffect(() => {
    if (!isIOSPhoneHost()) return;
    let lastAt = 0;
    const report = (label: string) => {
      const now = Date.now();
      if (now - lastAt < 2500) return;
      lastAt = now;
      showToast(label, 'warn');
    };
    const onError = (event: ErrorEvent) => {
      report(`JS error: ${(event.message || 'unknown').slice(0, 50)}`);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason as { name?: string; message?: string } | undefined;
      const name = reason?.name ?? typeof event.reason;
      const detail = reason?.message ? ` — ${reason.message.slice(0, 40)}` : '';
      report(`Promise: ${name}${detail}`);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [showToast]);

  useEffect(() => {
    if (!isIOSHost()) return;
    if (typeof document !== 'undefined') document.title = 'SP Architect';
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
    if (!ms?.setActionHandler) return;
    const play = () => mediaPlayRef.current();
    const stop = () => mediaStopRef.current();
    try {
      ms.setActionHandler('play', play);
      ms.setActionHandler('pause', stop);
      ms.setActionHandler('stop', stop);
    } catch {
      /* unsupported */
    }
    return () => {
      try {
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('stop', null);
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    if (!isIOSPhoneHost()) return;
    const resume = () => {
      if (document.visibilityState !== 'visible') return;
      lazyAudioPromisesRef.current.clear();
      try {
        void nativeAudio()?.wake?.({ force: true }).catch(() => {});
      } catch {
        /* plugin absent */
      }
      try {
        void audioEngine.getAudioContext().resume();
      } catch {
        /* context not ready yet */
      }
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('pointerdown', resume, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pointerdown', resume);
    };
  }, []);

  // Leaving the app (background, swipe away, tab hidden) must not drop the
  // pending autosave: write it now instead of waiting for the debounce.
  useEffect(() => {
    const flush = () => {
      const run = pendingAutosaveRef.current;
      if (!run) return;
      pendingAutosaveRef.current = null;
      if (sessionAutosaveTimerRef.current !== null) {
        window.clearTimeout(sessionAutosaveTimerRef.current);
        sessionAutosaveTimerRef.current = null;
      }
      run();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // What the selected pads already have, so reopening the multi-pad panel shows
  // ON / OFF instead of KEEP when every selected pad agrees. Pad-level values
  // only: a bank force switch is an export layer, not a pad setting.
  const multiPadInitialStates = (() => {
    const out: Record<string, 'keep' | 'on' | 'off'> = {};
    const pads = selectedPads.filter((pad) => !!currentBankPads[pad]);
    if (pads.length === 0) return out;
    for (const key of deviceFlagKeys(targetDevice)) {
      const values = pads.map((pad) => {
        const sample = currentBankPads[pad]!;
        let params: Record<string, unknown> | undefined;
        if (targetDevice === 'SP-404_MK2') params = resolveMk2Params(sample.mk2, undefined) as unknown as Record<string, unknown>;
        else if (targetDevice === 'SP-404_SX_A') params = resolveSxParams(sample.sx) as unknown as Record<string, unknown>;
        else if (targetDevice === 'SP-404_OG') params = resolveOgParams(sample.og) as unknown as Record<string, unknown>;
        else if (targetDevice === 'SP-555') params = resolveSp555Params(sample.sp555) as unknown as Record<string, unknown>;
        else params = resolveSp303Params(sample.sp303) as unknown as Record<string, unknown>;
        return Boolean(params?.[key]);
      });
      out[key] = values.every(Boolean) ? 'on' : values.every((v) => !v) ? 'off' : 'keep';
    }
    return out;
  })();

  // Elapsed / remaining time for the running export (refreshed twice a second).
  // Progress only advances when a pad finishes, so the raw ETA bounces upward
  // while the current pad is encoding: clamp it to never grow, except for a
  // clear re-estimate (material slower than the pads already done).
  const [exportEtaMs, setExportEtaMs] = useState<number | null>(null);
  const exportEtaRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isExportRunning) {
      exportEtaRef.current = null;
      setExportEtaMs(null);
      return;
    }
    const started = exportStartedAtRef.current;
    const elapsed = started ? Date.now() - started : 0;
    // The first progress events arrive while the pad is being decoded, when
    // "audio done / time spent" is not meaningful yet: wait a moment.
    if (!started || elapsed < 800) {
      exportEtaRef.current = null;
      setExportEtaMs(null);
      return;
    }
    const raw = estimateExportTiming(exportProgress, started, Date.now()).etaMs;
    const prev = exportEtaRef.current;
    // macOS/Windows keep the ETA non-increasing so it does not creep up while
    // a pad is still encoding. Android RDAC/555 exports start fast and then
    // slow down (single-core WebView, thermal): allow the estimate to grow or
    // it stays stuck around 6 min for a 20+ min export.
    const next =
      raw !== null && prev !== null && !IS_ANDROID_HOST
        ? Math.min(prev, raw)
        : raw;
    exportEtaRef.current = next;
    setExportEtaMs(next);
  }, [isExportRunning, exportProgress, exportClockNow]);
  const exportTiming = {
    ...estimateExportTiming(exportProgress, exportStartedAtRef.current, exportClockNow),
    etaMs: exportEtaMs,
  };

  const isPadGated = (bankIndex: number, pad: number): boolean => {
    const bank = ALL_BANK_IDS[bankIndex];
    const sample = banks[bank]?.[pad];
    if (!sample) return false;
    if (targetDevice === 'SP-404_MK2') {
      return !!(sample.mk2?.gate ?? mk2BankDefaults[bank]?.gate ?? false);
    }
    return false;
  };

  // Open Pad Options for any pad (used by the pad menu and the waveform bar).
  const openPadDetails = useCallback((bank: BankId, padNum: number) => {
    setCurrentBank(bank);
    setMk2Notice(null);
    setBpmCandidates(null);
    selectPadOnMk2(padNum);
    setDetailedPadNumber(padNum);
    setLedText(`${bank}.${String(padNum).padStart(2, '0')}`);
    setLedSubtext('EDIT');
    // Pad Options needs the decoded audio to draw a detailed waveform when
    // zooming; MK2 samples are lazy until first playback.
    const sample = banks[bank]?.[padNum];
    if (sample && !sample.audioBuffer) {
      void (async () => {
        try {
          const hydrated = await hydrateLazySample(bank, padNum, sample);
          if (hydrated.audioBuffer) {
            setBanks((prev) => ({
              ...prev,
              [bank]: { ...prev[bank], [padNum]: hydrated },
            }));
          }
        } catch {
          /* keep the stored peaks */
        }
      })();
    }
  }, [banks]);

  return (
    <LanguageProvider language={language} onLanguageChange={setLanguage}>
    <div
      data-device-ui={launchThemeDevice}
      data-ui-theme={theme}
      data-build="2026-11-06-r12"
      style={deviceUIStyle}
      className={`relative min-h-[100dvh] min-[700px]:h-[100dvh] min-[700px]:max-h-[100dvh] w-full max-w-full overflow-x-hidden flex flex-col justify-between font-sans select-none transition-colors duration-150 ${
        isLightMode
          ? 'bg-[#eef0f3] text-zinc-900 selection:bg-amber-500 selection:text-black'
          : 'bg-[#121316] text-neutral-100 selection:bg-amber-500 selection:text-black'
      }`}
    >
      {/* Per-device custom background. Kept behind the existing opaque panels
          so text contrast and hardware-style surfaces stay unchanged. */}
      {activeSkin?.image && (
        <div
          aria-hidden="true"
          data-skin-background="true"
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            backgroundImage: `url("${activeSkin.image}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            opacity: activeSkin.opacity,
          }}
        />
      )}

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-3 focus:py-2 focus:rounded-lg focus:bg-amber-500 focus:text-black focus:text-xs focus:font-mono focus:font-bold"
      >
        Skip to pad controls
      </a>

      {/* Top Navigation & SP Hardware Panel with Target Device Selector */}
      <Header
        targetDevice={targetDevice}
        onSelectDevice={handleSelectDevice}
        setName={setName}
        onSetNameChange={handleSetNameChange}
        ledText={ledText}
        padLabel={`${currentBank}.${String(detailedPadNumber ?? 1).padStart(2, '0')}`}
        ledSubtext={ledSubtext}
        totalSamples={totalAssignedSamples}
        totalCapacity={totalCapacity}
        storageInfo={storageInfo}
        volume={volume}
        onVolumeChange={handleVolumeChange}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onLoadDemoKit={handleLoadDemoKit}
        onOpenGuide={() => setIsGuideOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenPatterns={
          targetDevice === 'SP-404_MK2'
            ? () => {
                setIsScreensView(false);
                setIsPatternsView(true);
              }
            : undefined
        }
        onOpenScreens={
          targetDevice === 'SP-404_MK2'
            ? () => {
                setIsPatternsView(false);
                setIsScreensView(true);
                if (isIOSHost() && (mk2LocalPictures?.length ?? 0) === 0) {
                  const header = blankScreenBmpHeader();
                  setMk2LocalPictures(
                    [
                      'startup_1.bmp',
                      'startup_2.bmp',
                      'screen_saver_1.bmp',
                      'screen_saver_2.bmp',
                      'screen_saver_3.bmp',
                      'screen_saver_4.bmp',
                    ].map((name) => {
                      const data = new Uint8Array(header.length + 1024);
                      data.set(header, 0);
                      return { name, data };
                    })
                  );
                }
              }
            : undefined
        }
        onOpenAbout={() => setIsAboutOpen(true)}
        onNewProject={handleNewProject}
        onSaveProject={handleSaveProject}
        onLoadProject={handleLoadProject}
        onLoadFolder={handleLoadFolder}
        onExportSP={handleExportSP}
        isExporting={exportProgress.status === 'converting' || exportProgress.status === 'compressing'}
        showMk2Storage={targetDevice === 'SP-404_MK2' && isMk2StorageAvailable()}
        showMk2Follow={targetDevice === 'SP-404_MK2' && isMk2StorageAvailable()}
        showMidiLive={isIOSHost() && targetDevice === 'SP-404_MK2'}
        midiLiveActive={iosMidiLiveActive}
        midiLiveConnected={!!(midiInputId || midiOutputId)}
        onToggleMidiLive={toggleIosMidiLive}
        followActive={mk2FollowActive}
        followPaused={mk2FollowPaused}
        onToggleFollow={() => setMk2FollowPaused((v) => !v)}
        mk2Mode={mk2Mode}
        onToggleMk2Mode={toggleMk2Mode}
        onOpenMk2ProjectPicker={selectLiveMode}
        onOpenMk2Storage={() => {
          if (!MK2_USB_AVAILABLE) {
            showToast(tr('toast.windowsBetaNoUsb'), 'warn');
            return;
          }
          followSuspendedRef.current = true;
          const bridge = mk2Bridge();
          if (bridge) {
            void bridge.followStop().finally(() => setIsMk2StorageOpen(true));
          } else {
            setIsMk2StorageOpen(true);
          }
        }}
      />

      {/* Main Sampler Surface (Strictly fits viewport without scrolling) */}
      <main
        id="main-content"
        tabIndex={-1}
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 0.375rem)' }}
        className="relative z-10 flex-1 min-h-0 max-w-7xl w-full mx-auto p-1.5 sm:p-2.5 flex flex-col gap-1.5 sm:gap-2 overflow-y-auto overflow-x-hidden"
      >
        {/* Dynamic Bank Bar — hidden behind the first-run screen: an empty
            project has nothing to switch yet. */}
        {!(showWelcome && projectPadCount === 0) && (
        <>
        <PadWaveformBar
          bank={waveTarget?.bank ?? null}
          padNumber={waveTarget?.pad ?? null}
          name={waveSample?.name ?? null}
          duration={waveSample?.duration ?? 0}
          channels={waveSample?.channels ?? 1}
          sampleRate={waveSample?.sampleRate ?? currentProfile.sampleRate}
          bpm={waveBpm}
          waveform={waveSample?.waveform}
          waveformPeaks={waveSample?.waveformPeaks}
          isPlaying={waveIsPlaying}
          playbackTick={waveTick}
          progressOverride={isIOSHost() ? sharedPlayhead : undefined}
          reverse={waveReverse}
          isLightMode={isLightMode}
          onOpen={
            waveTarget && waveSample
              ? () => openPadDetails(waveTarget.bank, waveTarget.pad)
              : undefined
          }
        />

        <BankBar
          targetDevice={targetDevice}
          currentBank={currentBank}
          onSelectBank={setCurrentBank}
          banks={banks}
          isLightMode={isLightMode}
          onDropFilesOnBank={handleDropFilesOnBank}
          onDropPadOnBank={handleDropPadOnBank}
          filterQuery={filterQuery}
          onFilterChange={setFilterQuery}
        />

        {/* Compact Edit Bar */}
        <EditBar
          padFlags={{ gate: padFlagState('gate'), loop: padFlagState('loop'), reverse: padFlagState('reverse') }}
          onTogglePadFlag={togglePadFlag}
          showPadFlags={isIOSHost()}
          currentBank={currentBank}
          isEditMode={isEditMode}
          onToggleEditMode={() => {
            setIsEditMode(!isEditMode);
            setSelectedPads([]);
          }}
          selectedPads={selectedPads}
          totalAssignedInBank={currentBankAssignedCount}
          isLightMode={isLightMode}
          setView={setView}
          onToggleView={() => setSetView((v) => (v === 'all' ? 'bank' : 'all'))}
          canUndo={historyState.canUndo}
          canRedo={historyState.canRedo}
          onUndo={undoEdit}
          onRedo={redoEdit}
          mk2BankState={targetDevice === 'SP-404_MK2' ? mk2BankDefaults[currentBank] : undefined}
          onToggleMk2BankKey={(key) => {
            scheduleHistory();
            if (key === 'tempoDown' || key === 'tempoUp') {
              setMk2BankDefaults((prev) => {
                const cur = prev[currentBank];
                const tempo = Math.max(40, Math.min(300, Math.round(cur.tempo + (key === 'tempoUp' ? 1 : -1))));
                return { ...prev, [currentBank]: { ...cur, tempo } };
              });
              return;
            }
            // Gate/Loop bank buttons apply to every pad in the bank immediately
            // (uniform new value — the bank default follows the pads, not the reverse).
            const nextBankValue = !mk2BankDefaults[currentBank][key];
            setMk2BankDefaults((prev) => ({ ...prev, [currentBank]: { ...prev[currentBank], [key]: nextBankValue } }));
            const backupKey = `${currentBank}:${key}`;
            let restore: Record<number, boolean> | undefined;
            if (nextBankValue) {
              // Remember every pad's own value before forcing the bank ON.
              const snapshot: Record<number, boolean> = {};
              for (let p = 1; p <= 16; p++) {
                snapshot[p] = banks[currentBank]?.[p]?.mk2?.[key] ?? mk2BankDefaults[currentBank][key];
              }
              mk2BankFlagBackupRef.current.set(backupKey, snapshot);
            } else {
              restore = mk2BankFlagBackupRef.current.get(backupKey);
            }
            const perPad = Array.from({ length: 16 }, (_, i) =>
              nextBankValue ? true : (restore?.[i + 1] ?? false)
            );
            if (targetDevice === 'SP-404_MK2' && mk2Mode === 'live') {
              const bridge = mk2Bridge();
              const bankIndex = ALL_BANK_IDS.indexOf(currentBank);
              if (bridge?.bankFlags && bankIndex >= 0) {
                void bridge
                  .bankFlags({ bank: bankIndex, [key]: perPad })
                  .then((res) => {
                    if (!res.ok) {
                      showToast(
                        tr('toast.mk2BankFailed', {
                          key: key.toUpperCase(),
                          detail: res.message ? `: ${res.message}` : '',
                        }),
                        'warn'
                      );
                    }
                  });
              }
            }
            setBanks((prev) => {
              const bankPads = prev[currentBank] || {};
              const next: typeof bankPads = {};
              for (const [p, sample] of Object.entries(bankPads)) {
                if (!sample) continue;
                const value = nextBankValue ? true : (restore?.[Number(p)] ?? false);
                next[Number(p)] = { ...sample, mk2: { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, [key]: value }, updatedAt: Date.now() };
              }
              return { ...prev, [currentBank]: next };
            }, { history: false });
          }}
          onSetMk2BankTempo={(tempo) => {
            scheduleHistory();
            setMk2BankDefaults((prev) => ({ ...prev, [currentBank]: { ...prev[currentBank], tempo } }));
          }}
          sxBankState={targetDevice === 'SP-404_SX_A' ? sxBankDefaults[currentBank] : undefined}
          onToggleSxBankKey={(key) => {
            // Force layer: the bank switch only sets bank state, it never
            // rewrites the pads, so turning it back OFF restores every pad's
            // own GATE/LOOP/REV setting untouched.
            scheduleHistory();
            setSxBankDefaults((prev) => ({
              ...prev,
              [currentBank]: { ...prev[currentBank], [key]: !prev[currentBank][key] },
            }));
          }}
          ogBankState={targetDevice === 'SP-404_OG' ? ogBankDefaults[currentBank] : undefined}
          onToggleOgBankKey={(key) => {
            // Force layer: the bank switch only sets bank state, it never
            // rewrites the pads, so turning it back OFF restores every pad's
            // own GATE/LOOP/REV setting untouched.
            scheduleHistory();
            setOgBankDefaults((prev) => ({
              ...prev,
              [currentBank]: { ...prev[currentBank], [key]: !prev[currentBank][key] },
            }));
          }}
          sp303BankState={targetDevice === 'SP-303' ? sp303BankDefaults[currentBank] : undefined}
          onToggleSp303BankKey={(key) => {
            // Same force layer as the SP-404 OG: ON is applied at export, OFF
            // never rewrites the pads, so each pad keeps its own settings.
            scheduleHistory();
            setSp303BankDefaults((prev) => ({
              ...prev,
              [currentBank]: { ...prev[currentBank], [key]: !prev[currentBank][key] },
            }));
          }}
          sp555BankState={targetDevice === 'SP-555' ? sp555BankDefaults[currentBank] : undefined}
          onToggleSp555BankKey={(key) => {
            scheduleHistory();
            setSp555BankDefaults((prev) => ({
              ...prev,
              [currentBank]: { ...prev[currentBank], [key]: !prev[currentBank][key] },
            }));
          }}
          onOpenGroups={targetDevice === 'SP-404_MK2' ? (mode: 'mute' | 'link' | 'bus') => { setGroupMatrixMode(mode); setIsGroupMatrixOpen(true); } : undefined}
          onToggleScreens={
            targetDevice === 'SP-404_MK2'
              ? () => {
                  const opening = !isScreensView;
                  setIsPatternsView(false);
                  setIsScreensView(opening);
                  // A project copied without PICTURE files still has the six
                  // machine slots: create them blank so the list, the preview
                  // and the import targets exist right away.
                  if (
                    opening &&
                    isIOSHost() &&
                    (mk2LocalPictures?.length ?? 0) === 0
                  ) {
                    setMk2LocalPictures(
                      [
                        'startup_1.bmp',
                        'startup_2.bmp',
                        'screen_saver_1.bmp',
                        'screen_saver_2.bmp',
                        'screen_saver_3.bmp',
                        'screen_saver_4.bmp',
                      ].map((name) => ({
                        name,
                        data: new Uint8Array(
                          (() => {
                            const header = blankScreenBmpHeader();
                            const out = new Uint8Array(header.length + 1024);
                            out.set(header, 0);
                            return out;
                          })()
                        ),
                      }))
                    );
                  }
                }
              : undefined
          }
          screensActive={isScreensView}
          onTogglePatterns={
            targetDevice === 'SP-404_MK2'
              ? () => {
                  setIsScreensView(false);
                  setIsPatternsView((value) => !value);
                }
              : undefined
          }
          patternsActive={isPatternsView}
          onSelectAll={() => {
            const allPads = Array.from({ length: currentProfile.padCount }, (_, i) => i + 1);
            const assigned = allPads.filter((p) => !!currentBankPads[p]);
            setSelectedPads(assigned.length > 0 ? assigned : allPads);
          }}
          onDeselectAll={() => setSelectedPads([])}
          onOpenMoveModal={(isCopy) => {
            setIsMoveCopy(isCopy);
            setIsMoveModalOpen(true);
          }}
          onOpenPadParams={() => setIsPadParamsOpen(true)}
          onOpenAudioTools={() => setIsBatchAudioOpen(true)}
          canSendMk2={targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && mk2LinkUp}
          onSendSelectedToMk2={() => void sendSelectedPadsToMk2()}
          onDeleteSelected={handleDeleteSelected}
          onClearBank={handleClearBank}
          onClearAllBanks={handleClearAllBanks}
          filterQuery={filterQuery}
          onFilterChange={setFilterQuery}
        />
        </>
        )}

        {/* Bank 4x4 Matrix or full-set view */}
        {showWelcome && projectPadCount === 0 ? (
          <WelcomeScreen
            targetDevice={targetDevice}
            setName={setName}
            onSetNameChange={handleSetNameChange}
            isLightMode={isLightMode}
            onSelectDevice={(device) => applyDeviceChange(device, true)}
            mk2LinkAvailable={isMk2StorageAvailable()}
            onStartMidiLive={
              isIOSHost() && targetDevice === 'SP-404_MK2' ? toggleIosMidiLive : undefined
            }
            midiLiveActive={iosMidiLiveActive}
            onOpenCard={() => {
              if (targetDevice === 'SP-404_MK2') {
                if (!isMk2StorageAvailable()) {
                  showToast(tr('toast.windowsBetaNoUsb'), 'warn');
                  return;
                }
                setIsMk2StorageOpen(true);
                return;
              }
              // Card machines open their own folder picker inside the screen.
            }}
            onStartMk2Live={
              targetDevice === 'SP-404_MK2' && isMk2StorageAvailable()
                ? () => {
                    if (!isMk2StorageAvailable()) {
                      showToast(tr('toast.windowsBetaNoUsb'), 'warn');
                      return;
                    }
                    setIsMk2LiveWarningOpen(true);
                  }
                : undefined
            }
            onOpenCardFolder={(files) => {
              setShowWelcome(false);
              void handleLoadFolder(files);
            }}
            onOpenProjectFile={(file) => {
              setShowWelcome(false);
              void handleLoadProject(file);
            }}
            onCreateSet={(files) => {
              setShowWelcome(false);
              void handleBatchLoadFiles(files, 1, currentBank);
            }}
            onStartEmpty={() => setShowWelcome(false)}
          />
        ) : isScreensView && targetDevice === 'SP-404_MK2' ? (
          <Mk2ScreensView
            isLightMode={isLightMode}
            projectIndex={isIOSHost() || mk2LocalPictures ? 1 : mk2LiveCurrent}
            localPictures={isIOSHost() ? iosLocalPictures : mk2LocalPictures}
            machineAvailable={!isIOSHost()}
            onSaveLocalPicture={(name, data) =>
              setMk2LocalPictures((prev) => {
                // Upsert: a project without PICTURE files starts from an empty
                // list, and mapping only existing items used to drop the new
                // screen (nothing appeared after an import).
                const list = (prev ?? []).filter((item) => item.name !== name);
                list.push({ name, data });
                list.sort((a, b) => a.name.localeCompare(b.name));
                return list;
              })
            }
            projectName={setName}
            onBackToPads={() => setIsScreensView(false)}
          />
        ) : isPatternsView && targetDevice === 'SP-404_MK2' ? (
          <Mk2PatternsView
            isLightMode={isLightMode}
            currentBank={currentBank}
            projectIndex={isIOSHost() || mk2LocalPatterns ? 1 : mk2LiveCurrent}
            localPatterns={isIOSHost() ? iosLocalPatterns : mk2LocalPatterns}
            onSaveLocalPattern={isIOSHost() ? saveLocalPattern : undefined}
            onRenderLocal={renderPatternLocal}
            bankTempos={ALL_BANK_IDS.map((bank) => mk2BankDefaults[bank]?.tempo ?? 120)}
            projectName={setName}
            projectTempo={mk2ProjectTempo}
            onBackToPads={() => setIsPatternsView(false)}
            onPlayPad={(bank, pad) => handleMidiPad(ALL_BANK_IDS[bank], pad)}
            onPlayPatternNote={(bank, pad, velocity = 1) =>
              handleMidiPad(ALL_BANK_IDS[bank], pad, velocity, { patternPreview: true })
            }
            onStopPad={(bank, pad) => handleStopPad(pad, ALL_BANK_IDS[bank])}
            liveMode={isIOSHost() ? true : mk2Mode === 'live' || !!mk2LocalPatterns}
            machineAvailable={!isIOSHost()}
            hasSample={(bank, pad) => !!banks[ALL_BANK_IDS[bank]]?.[pad]}
            padGate={isPadGated}
            onRefreshProject={() => {
              if (mk2LiveCurrent < 1) return;
              setIsPatternsView(false);
              void startMk2Live(mk2LiveCurrent, { refresh: true });
            }}
            onReloadPadSettings={reloadMk2PadSettings}
            onNotify={showToast}
            machinePlaying={machinePatternPlaying}
            padLoop={(bank, pad) => {
              const sample = banks[ALL_BANK_IDS[bank]]?.[pad];
              return !!(
                sample?.mk2?.loop ??
                mk2BankDefaults[ALL_BANK_IDS[bank]]?.loop ??
                false
              );
            }}
            onWarmPlayback={(targets: { bank: number; pad: number }[]) =>
              warmPatternSamples(
                targets.map((target) => ({ bank: ALL_BANK_IDS[target.bank], pad: target.pad }))
              )
            }
            onPreparePlayback={(targets) =>
              preparePatternPlayback(
                targets.map((target) => ({ bank: ALL_BANK_IDS[target.bank], pad: target.pad }))
              )
            }
          />
        ) : setView === 'all' ? (
          <SetMatrixView
            targetDevice={targetDevice}
            currentBank={currentBank}
            banks={banks}
            playingKeys={playingKeys}
            isLightMode={isLightMode}
            onPlayPad={(bank, pad) => handleMidiPad(bank, pad)}
            onStopPad={(bank, pad) => handleStopPad(pad, bank)}
            onStopAll={() => handleStopPad()}
            onViewBank={(bank) => {
              setCurrentBank(bank);
              setSetView('bank');
            }}
            onSelectBank={(bank) => setCurrentBank(bank)}
            onDropFilesOnBank={handleDropFilesOnBank}
            filterQuery={filterQuery}
            playbackTicks={padPlaybackTicks}
          />
        ) : (
          <PadMatrix
            padInfo={isIOSPhoneHost() ? padInfo : padInfoTablet}
          targetDevice={targetDevice}
          bankForce={
            targetDevice === 'SP-404_OG'
              ? ogBankDefaults[currentBank]
              : targetDevice === 'SP-404_SX_A'
              ? sxBankDefaults[currentBank]
              : targetDevice === 'SP-303'
              ? sp303BankDefaults[currentBank]
              : undefined
          }
          currentBank={currentBank}
          bankPads={currentBankPads}
          playingKeys={playingKeys}
          isEditMode={isEditMode}
          selectedPads={selectedPads}
          isLightMode={isLightMode}
          playbackTicks={padPlaybackTicks}
          onPlay={handlePlayPad}
          onStop={handleStopPad}
          onLoadFile={handleLoadFileToPad}
          onBatchLoadFiles={(files, start) => handleBatchLoadFiles(files, start || 1, currentBank)}
          onToggleSelect={handleToggleSelect}
          onOpenDetails={(padNum) => openPadDetails(currentBank, padNum)}
          onDropMove={handleDropMove}
          onDragOut={handleDragPadOut}
          filterQuery={filterQuery}
          />
        )}

        {/* Batch import progress: a 40-file set takes a while to convert. */}
        {importProgress && (
          <div className={`fixed bottom-20 left-1/2 z-50 w-[min(28rem,90vw)] -translate-x-1/2 rounded-xl border px-3 py-2 shadow-2xl ${
            isLightMode ? 'bg-white border-zinc-300' : 'bg-[#171a1e] border-[#2c3038]'
          }`}>
            <div className="flex items-center justify-between text-[10px] font-mono mb-1">
              <span className="truncate opacity-70">IMPORTING {importProgress.name}</span>
              <span className="font-bold text-amber-500 ml-2 shrink-0">
                {importProgress.done}/{importProgress.total}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  importCancelRef.current = true;
                }}
                className={`ml-2 shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-mono ${
                  isLightMode ? 'border-zinc-300 text-zinc-600 hover:bg-zinc-100' : 'border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                }`}
              >
                ✕
              </button>
            </div>
            <div className="h-1.5 rounded-full bg-black/20 overflow-hidden">
              <div
                className="h-full bg-amber-500 transition-all"
                style={{ width: `${Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Compact Hardware Status Footer with Centrally Aligned Memory Gauge */}
        <div
          className={`sp-ui-panel w-full rounded-xl px-2 sm:px-3 py-1.5 flex flex-row items-center justify-between gap-2 text-[10px] sm:text-[11px] font-mono transition-colors shrink-0 ${
            isLightMode
              ? 'bg-zinc-200/90 text-zinc-600 shadow-[0_1px_2px_rgba(40,30,10,0.05)]'
              : 'bg-[#1b1d20] text-neutral-400'
          }`}
        >
          {/* Left: Hardware Status Indicator */}
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981] shrink-0" />
            <span className="truncate">
              {currentProfile.shortLabel}
            </span>
          </div>

          {/* Centrally Aligned Storage / Memory Progress Bar Gauge */}
          <div className="flex-1 min-w-0 min-[700px]:max-w-md flex items-center justify-center">
            <MemoryGauge storageInfo={storageInfo} isLightMode={isLightMode} className="w-full max-w-sm" />
          </div>

          {/* Right: Bank Assigned Stats & Guide */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span>Bank {currentBank}: <strong className="text-amber-500">{currentBankAssignedCount}/{currentProfile.padCount}</strong></span>
            <span className="hidden sm:inline">Total: <strong className="text-amber-500">{totalAssignedSamples}/{totalCapacity}</strong></span>
          </div>
        </div>
      </main>

      {/* Card / project folder import: full-screen notice while the pads are
          being decoded, before the grid can be shown. */}
      {projectLoadStage && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => {
            if (!projectImportRunningRef.current) {
              projectPickPendingRef.current = false;
              setProjectLoadStage(null);
            }
          }}
        >
          <div className="flex flex-col items-center gap-3 px-6 py-5 rounded-2xl border border-amber-500/50 bg-[#1b1d21] text-amber-400 font-mono text-xs shadow-2xl min-w-[220px]">
            <span className="font-bold tracking-wide">{projectLoadStage}</span>
            {importProgress && importProgress.total > 0 ? (
              <>
                <div className="w-48 h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-amber-500 transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((importProgress.done / importProgress.total) * 100))}%`,
                    }}
                  />
                </div>
                <span className="text-[9px] opacity-70">
                  {importProgress.done}/{importProgress.total}
                  {importProgress.name ? ` · ${importProgress.name}` : ''}
                </span>
              </>
            ) : (
              <div className="w-48 h-1.5 rounded-full bg-white/10 overflow-hidden relative">
                <div className="spa-indeterminate absolute inset-y-0 w-1/3 bg-amber-500 rounded-full" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="fixed bottom-4 right-4 z-[60] animate-fade-in pointer-events-none"
        >
          <div
            className={`px-3 py-2 rounded-lg border shadow-xl flex items-center gap-2 text-xs font-mono backdrop-blur-md ${
              toastMessage.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500 text-emerald-200 shadow-emerald-900/30'
                : toastMessage.type === 'warn'
                ? 'bg-amber-950/95 border-amber-500 text-amber-200 shadow-amber-900/30'
                : 'bg-neutral-900/95 border-neutral-700 text-neutral-200'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span>{toastMessage.text}</span>
          </div>
        </div>
      )}

      {/* Pad Inspection & Settings Modal */}
      {detailedPadNumber !== null && currentBankPads[detailedPadNumber] && (
        <PadActionModal
          targetDevice={targetDevice}
          bank={currentBank}
          padNumber={detailedPadNumber}
          sample={currentBankPads[detailedPadNumber]!}
          isPlaying={playingKeys.has(padPlaybackKey(currentBank, detailedPadNumber))}
          playbackTick={padPlaybackTicks[padPlaybackKey(currentBank, detailedPadNumber)] ?? 0}
          progressOverride={
            isIOSHost() &&
            waveTarget &&
            waveTarget.bank === currentBank &&
            waveTarget.pad === detailedPadNumber
              ? sharedPlayhead
              : undefined
          }
          isLightMode={isLightMode}
          onPlay={(pad, loop, reverseOverride) => handlePlayPad(pad, loop, reverseOverride)}
          onStop={(pad) => handleStopPad(pad)}
          onRename={handleRenamePad}
          onMk2Change={handleMk2PadChange}
          onDetectBpm={detectPadBpm}
          onSetBpmFromLength={setPadBpmFromLength}
          onDetectKey={detectPadKey}
          bpmBusy={bpmAnalysisPad === detailedPadNumber}
          bpmCandidates={bpmCandidates?.pad === detailedPadNumber ? bpmCandidates.list : undefined}
          onPickBpm={pickBpm}
          onScaleBpm={scaleBpm}
          keyBusy={keyAnalysisPad === detailedPadNumber}
          onPreviewOnMk2={previewOnMk2}
          onLoadMk2Waveform={loadMk2Waveform}
          onSendPadToMk2={sendPadToMk2}
          onEditAudio={editPadAudio}
          onEditChop={(pad) => { void openEditChop(pad); }}
          onDeletePadOnMk2={deletePadOnMk2}
          onRenamePadOnMk2={renamePadOnMk2}
          mk2Connected={mk2LinkUp}
          mk2Mode={mk2Mode}
          sendPadBusy={sendPadPad === detailedPadNumber}
          sendPadPercent={sendPadPad === detailedPadNumber ? sendPadPercent : null}
          mk2Notice={mk2Notice}
          onSxChange={handleSxPadChange}
          sxBank={targetDevice === 'SP-404_SX_A' ? sxBankDefaults[currentBank] : undefined}
          onOgChange={handleOgPadChange}
          ogBank={targetDevice === 'SP-404_OG' ? ogBankDefaults[currentBank] : undefined}
          onSp303Change={handleSp303PadChange}
          sp303Bank={targetDevice === 'SP-303' ? sp303BankDefaults[currentBank] : undefined}
          onSp555Change={handleSp555PadChange}
          sp555Bank={targetDevice === 'SP-555' ? sp555BankDefaults[currentBank] : undefined}
          onReplaceFile={handleLoadFileToPad}
          onClearPad={handleClearPad}
          onMoveTo={(targetB, targetP) =>
            handleDropMove(currentBank, detailedPadNumber, targetB, targetP)
          }
          onCopySettings={(targetB, targetP) =>
            handleCopyPadSettings(currentBank, detailedPadNumber, targetB, targetP)
          }
          onCopyPad={(targetB, targetP) =>
            handleCopyPad(currentBank, detailedPadNumber, targetB, targetP)
          }
          onClose={() => {
            setDetailedPadNumber(null);
            setMk2Notice(null);
          }}
          onNavigatePad={(delta) => {
            if (detailedPadNumber === null) return;
            const max = currentProfile.padCount;
            let next = detailedPadNumber;
            for (let i = 0; i < max; i += 1) {
              next += delta;
              if (next < 1) next = max;
              if (next > max) next = 1;
              if (currentBankPads[next]) {
                openPadDetails(currentBank, next);
                return;
              }
            }
          }}
        />
      )}

      {chopState && (
        <EditChopModal
          key={`${chopState.bank}-${chopState.pad}-${chopState.sample.id}`}
          sample={chopState.sample}
          sourceBank={chopState.bank}
          sourcePad={chopState.pad}
          banks={banks}
          targetDevice={targetDevice}
          isLightMode={isLightMode}
          canSendToMk2={
            targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && mk2LinkUp
          }
          onCreate={(slices, targets, sendToMk2) => {
            void createChops(slices, targets, sendToMk2).catch(() => {
              showToast(tr('toast.chopCreateFailed'), 'warn');
            });
          }}
          onPreview={previewChop}
          onStopPreview={stopChopPreview}
          onClose={() => {
            stopChopPreview();
            setChopState(null);
          }}
        />
      )}

      {/* Multi-pad boolean flags (GATE / LOOP / REVERSE / LO-FI / PING-PONG) */}
      {isLiveBackupPromptOpen && liveBackupInfo && (
        <Mk2LiveBackupPrompt
          backup={liveBackupInfo}
          isLightMode={isLightMode}
          title={tr('backup.liveTitle')}
          subtitle={tr('backup.liveSubtitle')}
          note={tr('backup.liveNote')}
          restoreLabel={tr('backup.restoreLocal')}
          onRestore={() => { void restoreLiveBackup(); }}
          onDiscard={() => { void discardLiveBackup(); }}
          onClose={() => setIsLiveBackupPromptOpen(false)}
        />
      )}

      {isSessionRestorePromptOpen && sessionAutosaveInfo && (
        <Mk2LiveBackupPrompt
          backup={sessionAutosaveInfo}
          isLightMode={isLightMode}
          title={tr('backup.sessionTitle')}
          subtitle={tr('backup.sessionSubtitle')}
          note={tr('backup.sessionNote')}
          restoreLabel={tr('backup.restoreLast')}
          onRestore={() => { void restoreSessionAutosave(); }}
          onDiscard={() => { void discardSessionAutosave(); }}
          onClose={() => setIsSessionRestorePromptOpen(false)}
        />
      )}

      {isMk2LiveWarningOpen && (
        <Mk2LiveWarningModal
          isLightMode={isLightMode}
          onConfirm={enableMk2Live}
          onClose={() => setIsMk2LiveWarningOpen(false)}
        />
      )}

      {isMk2LivePickerOpen && (
        <Mk2LiveProjectPicker
          projects={mk2LiveProjects}
          current={mk2LiveCurrent}
          currentUnknown={mk2LiveCurrentUnknown}
          linkDead={mk2LiveLinkDead}
          testingSlot={mk2TestingSlot}
          isLightMode={isLightMode}
          busy={mk2LivePickerBusy}
          cachedProjects={mk2CachedProjects}
          cacheSupported={!IS_ANDROID_HOST}
          error={mk2LivePickerError}
          onRetryList={() => { void retryMk2LiveProjectList(); }}
          onTestSlot={(index) => { void testMk2Slot(index); }}
          onConfirm={(index, options) => { void startMk2Live(index, options); }}
          onRename={(index, name) => void handleRenameMk2Project(index, name)}
          onClose={closeMk2LivePicker}
        />
      )}

      {liveProjectLoading && (
        <Mk2LiveLoadingModal
          isLightMode={isLightMode}
          percent={liveProjectLoading.percent}
          message={liveProjectLoading.message}
          cancelling={liveLoadCancelling}
          onCancel={liveProjectLoading.percent < 96 ? cancelLiveLoad : undefined}
        />
      )}

      {isBatchAudioOpen && (
        <BatchAudioModal
          selectedCount={selectedPads.length}
          occupiedCount={selectedPads.filter((pad) => !!currentBankPads[pad]).length}
          isLightMode={isLightMode}
          onApply={handleBatchAudio}
          onClose={() => setIsBatchAudioOpen(false)}
        />
      )}

      {isPadParamsOpen && (
        <MultiPadParamsModal
          targetDevice={targetDevice}
          bank={currentBank}
          initialStates={multiPadInitialStates}
          selectedCount={selectedPads.length}
          occupiedCount={selectedPads.filter((pad) => !!currentBankPads[pad]).length}
          isLightMode={isLightMode}
          onApply={handleApplyMultiPadParams}
          onClose={() => setIsPadParamsOpen(false)}
        />
      )}

      {/* Move / Duplicate Modal */}
      {isMoveModalOpen && (
        <MoveModal
          targetDevice={targetDevice}
          isCopy={isMoveCopy}
          selectedPads={selectedPads}
          currentBank={currentBank}
          isLightMode={isLightMode}
          onConfirm={handleConfirmMoveSelected}
          onClose={() => setIsMoveModalOpen(false)}
        />
      )}

      {/* MK2 Mute/Link/Bus Matrix Modal */}
      {isGroupMatrixOpen && (
        <Mk2GroupMatrixModal
          banks={banks}
          isLightMode={isLightMode}
          initialMode={groupMatrixMode}
          currentBank={currentBank}
          selectedPads={selectedPads}
          onAssign={handleGroupAssign}
          onAssignMany={handleGroupAssignMany}
          onClose={() => setIsGroupMatrixOpen(false)}
        />
      )}

      {/* Multi-file drop overflowing the target bank: fill one bank or spread */}
      {spreadPrompt && (
        <ImportSpreadModal
          isLightMode={isLightMode}
          fileCount={spreadPrompt.count}
          bank={spreadPrompt.bank}
          freeHere={spreadPrompt.here}
          freeOther={spreadPrompt.other}
          otherBanks={spreadPrompt.banks}
          onChoose={(choice) => spreadResolveRef.current?.(choice)}
        />
      )}

      {/* .spa save: bar, byte count, elapsed/ETA and cancel */}
      {saveProgress && (
        <SaveProgressPanel
          progress={saveProgress}
          isLightMode={isLightMode}
          onCancel={() => {
            cancelSpaSave();
            setSaveProgress(null);
          }}
        />
      )}

      {/* Compact progress strip: keeps the export visible when the dialog is closed */}
      {!isExportModalOpen && (
        <ExportProgressWidget
          progress={exportProgress}
          timing={exportTiming}
          deviceLabel={currentProfile.shortLabel}
          isLightMode={isLightMode}
          onOpen={() => setIsExportModalOpen(true)}
        />
      )}

      {/* Export to SP Modal */}
      {isExportModalOpen && (
        <ExportModal
          targetDevice={targetDevice}
          progress={exportProgress}
          timing={exportTiming}
          filename={lastExportedFilename}
          savedToFile={lastExportSavedToFile}
          isLightMode={isLightMode}
          onDownloadAgain={
            lastExportedBlob
              ? () => {
                  if (lastExportedBlob && lastExportedFilename) {
                    downloadBlob(lastExportedBlob, lastExportedFilename);
                  }
                }
              : undefined
          }
          onClose={() => setIsExportModalOpen(false)}
        />
      )}

      {/* SP-303 / SP-404 OG A/B → card banks remap warning before export */}
      {remapPlan && (
        <Sp303RemapModal
          moves={remapPlan.moves}
          dropped={remapPlan.dropped}
          device={remapPlan.device}
          isLightMode={isLightMode}
          onConfirm={handleConfirmRemap}
          onClose={() => setRemapPlan(null)}
        />
      )}

      {/* Destination choice: ZIP vs direct card write, before any conversion. */}
      {isExportChoiceOpen && (
        <ExportChoiceModal
          targetDevice={targetDevice}
          sampleCount={totalAssignedSamples}
          isLightMode={isLightMode}
          directSupported={isSdWriteSupported() || isNativeFileHost()}
          usbAvailable={MK2_USB_AVAILABLE && !isNativeFileHost()}
          onChoose={(choice) => void handleExportChoice(choice)}
          onClose={() => setIsExportChoiceOpen(false)}
        />
      )}

      {/* SP-404 OG ZIP format choice (only when ZIP was selected). */}
      {isOgExportChoiceOpen && (
        <OgExportChoiceModal
          isLightMode={isLightMode}
          sampleCount={totalAssignedSamples}
          onChooseNative={handleOgChooseNative}
          onChooseWav={handleOgChooseWav}
          onClose={() => setIsOgExportChoiceOpen(false)}
        />
      )}

      {/* Hardware Guide for all samplers */}
      {isGuideOpen && (
        <DeviceGuideModal
          initialDeviceId={targetDevice}
          isLightMode={isLightMode}
          onClose={() => setIsGuideOpen(false)}
        />
      )}

      {isMk2StorageOpen && (
        <Mk2StorageModal
          isLightMode={isLightMode}
          onClose={() => {
            followSuspendedRef.current = false;
            setIsMk2StorageOpen(false);
          }}
          onLoadProject={(files) => {
            void handleMk2ProjectImport(files);
          }}
        />
      )}

      {cardAnalysis && (
        <CardAnalysisModal
          isLightMode={isLightMode}
          deviceLabel={DEVICE_PROFILES[targetDevice].shortLabel}
          inventory={cardAnalysis.inventory}
          appPads={cardAnalysis.appPads}
          conflicts={cardAnalysis.conflicts}
          preservable={cardAnalysis.preservable}
          conflictsByBank={cardAnalysis.conflictsByBank}
          tableLabel={
            targetDevice === 'SP-303'
              ? 'SMPINFO0.SP0'
              : targetDevice === 'SP-404_SX_A'
                ? 'PAD_INFO.BIN'
                : 'WVCINFO0.SPD'
          }
          supportsMerge={targetDevice !== 'SP-303'}
          onChoose={(choice, actions) => answerCardAnalysis(choice, actions)}
        />
      )}

      {isMk2SendOpen && (
        <Mk2SendModal
          isLightMode={isLightMode}
          projectName={setName || 'MK2_Project'}
          padCount={mk2SendStats.pads}
          estimatedBytes={mk2SendStats.bytes}
          buildProject={async (onProgress) =>
            // The build progress stays inside the send dialog: pushing it into
            // the global export state left a "converting / compressing ZIP"
            // strip running forever after an MK2 send.
            buildMk2ProjectEntries(
              setName,
              banks,
              onProgress,
              mk2BankDefaults,
              await collectMk2Extras()
            )
          }
          onExportToSd={() => {
            setIsMk2SendOpen(false);
            void handleWriteSD();
          }}
          onClose={() => setIsMk2SendOpen(false)}
        />
      )}

      {isSettingsOpen && (
        <SettingsModal
          isLightMode={isLightMode}
          theme={theme}
          onSetTheme={setTheme}
          onOpenSkin={() => setIsSkinOpen(true)}
          autoBpm={mk2AutoBpm}
          onChangeAutoBpm={setMk2AutoBpm}
          bpmRange={bpmRange}
          onChangeBpmRange={setBpmRange}
          fadeMs={fadeMs}
          onChangeFadeMs={setFadeMs}
          audioOutputId={audioOutputId}
          padInfo={isIOSPhoneHost() ? padInfo : padInfoTablet}
          onChangePadInfo={isIOSPhoneHost() ? setPadInfo : setPadInfoTablet}
          onChangeAudioOutputId={setAudioOutputId}
          deviceLabel={currentProfile.shortLabel}
          supported={midiSupported}
          inputs={midiInputs}
          outputs={midiOutputs}
          inputId={midiInputId}
          outputId={midiOutputId}
          hwToApp={midiHwToApp}
          appToHw={midiAppToHw}
          polyAudition={midiPoly}
          touchVelocity={midiTouchVelocity}
          fixedVelocity={midiFixedVelocity}
          activityTick={midiActivityTick}
          error={midiError}
          onRefresh={() => void refreshMidiPorts()}
          onSelectInput={setMidiInputId}
          onSelectOutput={setMidiOutputId}
          onToggleHwToApp={() => setMidiHwToApp((v) => !v)}
          onToggleAppToHw={() => setMidiAppToHw((v) => !v)}
          onTogglePoly={() => setMidiPoly((v) => !v)}
          onToggleTouchVelocity={() => setMidiTouchVelocity((v) => !v)}
          onFixedVelocityChange={(v) => setMidiFixedVelocity(Math.max(1, Math.min(127, Math.round(v))))}
          onTestPad={() => midiEngine.triggerPad('A', 1, midiFixedVelocityRef.current)}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {isAboutOpen && (
        <AboutModal
          isLightMode={isLightMode}
          audioBackend={
            audioEngine.usesNativeAudio()
              ? 'AVAudioEngine (iOS)'
              : 'Web Audio'
          }
          onClose={() => setIsAboutOpen(false)}
        />
      )}

      {/* Per-device custom skin / background */}
      {isSkinOpen && (
        <SkinModal
          deviceId={targetDevice}
          deviceName={currentProfile.name}
          skin={customSkin}
          isLightMode={isLightMode}
          onChange={handleSkinChange}
          onClose={() => setIsSkinOpen(false)}
        />
      )}

      {/* Device isolation warning before clearing the current set */}
      {pendingDevice && (
        <DeviceSwitchModal
          fromDevice={targetDevice}
          toDevice={pendingDevice}
          sampleCount={countAllSamples()}
          isLightMode={isLightMode}
          onConfirm={() => {
            const device = pendingDevice;
            if (device) applyDeviceChange(device);
          }}
          onCancel={() => setPendingDevice(null)}
        />
      )}
    </div>
    </LanguageProvider>
  );
}
