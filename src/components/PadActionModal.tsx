import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  X,
  Play,
  Square,
  Repeat,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { BankId, DeviceId, DEVICE_PROFILES, PadSample, Mk2PadParams, DEFAULT_MK2_PAD_PARAMS, MK2_MUTE_GROUP_NAMES, MK2_MUTE_GROUP_COLORS, MK2_BUS_NAMES, MK2_ROLL_OPTIONS, MK2_CHROMATIC_OPTIONS, MK2_GROOVE_OPTIONS, MK2_HUMANIZE_OPTIONS, SxPadParams, SxBankDefaults, DEFAULT_SX_PAD_PARAMS, OgPadParams, OgBankDefaults, DEFAULT_OG_PAD_PARAMS, Sp303PadParams, Sp303BankDefaults, DEFAULT_SP303_PAD_PARAMS, Sp555PadParams, Sp555BankDefaults, DEFAULT_SP555_PAD_PARAMS } from '../types/sp404';
import { downloadBlob, getDeviceExportPath } from '../audio/exportService';
import { Waveform } from './Waveform';
import { usePlayhead } from '../audio/usePlayhead';
import { isIOSHost } from '../audio/platform';
import { audioEngine } from '../audio/audioEngine';
import { PadAnalysis } from './PadAnalysis';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface PadActionModalProps {
  targetDevice?: DeviceId;
  bank: BankId;
  padNumber: number;
  sample: PadSample;
  isPlaying: boolean;
  /** Shared waveform-bar playhead (0..1), when available. */
  progressOverride?: number;
  playbackTick?: number;
  isLightMode?: boolean;
  onPlay: (padNumber: number, loop?: boolean, reverseOverride?: boolean) => void;
  onStop: (padNumber: number) => void;
  onRename: (padNumber: number, newName: string) => void;
  onReplaceFile: (padNumber: number, file: File) => void;
  onClearPad: (padNumber: number) => void;
  onMoveTo: (targetBank: BankId, targetPad: number) => void;
  /** Copy the current pad's playback settings (not its audio) to another pad. */
  onCopySettings?: (targetBank: BankId, targetPad: number) => void;
  /** Copy the whole pad (audio + settings) to another slot. */
  onCopyPad?: (targetBank: BankId, targetPad: number) => void;
  onMk2Change?: (padNumber: number, params: Mk2PadParams) => void;
  onReadMk2Pad?: (padNumber: number) => void;
  /** Last MK2 write result, shown inside the window. */
  mk2Notice?: string | null;
  /** Analyse the pad audio and store the detected tempo. */
  onDetectBpm?: (padNumber: number) => void;
  /** Derive the tempo from the played length (start/end). */
  onSetBpmFromLength?: (padNumber: number) => void;
  /** Host-side key detection (display only). */
  onDetectKey?: (padNumber: number) => void;
  /** Audition the pad on the machine (8E/8F). */
  onPreviewOnMk2?: (padNumber: number, play: boolean) => void;
  /** Load the waveform peaks computed by the machine (9C). */
  onLoadMk2Waveform?: (padNumber: number) => void;
  /** True while the BPM analysis for this pad is running. */
  bpmBusy?: boolean;
  /** Alternate tempo candidates after an analysis. */
  bpmCandidates?: number[];
  onPickBpm?: (padNumber: number, bpm: number) => void;
  /** Multiply/divide the current tempo by 2. */
  onScaleBpm?: (padNumber: number, factor: number) => void;
  /** True while the key analysis for this pad is running. */
  keyBusy?: boolean;
  /** Send this pad's audio + settings to the MK2. */
  onSendPadToMk2?: (padNumber: number) => void;
  /** Host-side audio edit. */
  onEditAudio?: (
    padNumber: number,
    kind: 'normalize' | 'fadeIn' | 'fadeOut' | 'trim' | 'truncate' | 'emphasis',
    options?: { start?: number; end?: number }
  ) => void;
  onDeletePadOnMk2?: (padNumber: number) => void;
  onRenamePadOnMk2?: (padNumber: number, name: string) => void;
  /** Host-side Edit Chop / Auto Assign. */
  onEditChop?: (padNumber: number) => void;
  /** True when the MK2 vendor link is up. */
  mk2Connected?: boolean;
  /** LOCAL: app edits stay local. LIVE: they are written to the MK2. */
  mk2Mode?: 'local' | 'live';
  sendPadBusy?: boolean;
  sendPadPercent?: number | null;
  onSxChange?: (padNumber: number, params: SxPadParams) => void;
  /** SP-404 SX/A bank force switches (ON wins over the pad params). */
  sxBank?: SxBankDefaults;
  onOgChange?: (padNumber: number, params: OgPadParams) => void;
  /** SP-404 OG bank force switches (ON wins over the pad params). */
  ogBank?: OgBankDefaults;
  onSp303Change?: (padNumber: number, params: Sp303PadParams) => void;
  /** SP-303 bank force switches (ON wins over the pad params). */
  sp303Bank?: Sp303BankDefaults;
  onSp555Change?: (padNumber: number, params: Sp555PadParams) => void;
  /** SP-555 bank force switches (ON wins over the pad params). */
  sp555Bank?: Sp555BankDefaults;
  onClose: () => void;
  /** Phone only: move to the previous/next loaded pad without closing. */
  onNavigatePad?: (delta: -1 | 1) => void;
}

/** Digital stepper: - value + with direct numeric input (MK2 params). */
const DigitalStepper: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  isLightMode: boolean;
  disabled?: boolean;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step = 1, format, isLightMode, disabled = false, onChange }) => {
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v / step) * step));
  const btn = `w-6 h-6 flex items-center justify-center rounded font-mono font-bold text-sm leading-none transition-colors cursor-pointer shrink-0 ${
    isLightMode ? 'bg-zinc-200 hover:bg-zinc-300 text-zinc-800' : 'bg-neutral-800 hover:bg-neutral-700 text-amber-400'
  }`;
  // While the user is typing, the raw text wins. Clamping on every keystroke
  // made "1" jump to the minimum and "12" to the maximum, so a value could
  // never be typed in. The draft is committed on blur or Enter.
  const [draft, setDraft] = React.useState<string | null>(null);
  // Escape clears the draft and blurs; the following blur must not commit the
  // text the user just cancelled.
  const cancelRef = React.useRef(false);
  const commit = (text: string) => {
    if (cancelRef.current) {
      cancelRef.current = false;
      return;
    }
    const parsed = Number(text.replace(',', '.'));
    if (text.trim() === '' || Number.isNaN(parsed)) return;
    onChange(clamp(parsed));
  };
  const bump = (delta: number) => {
    setDraft(null);
    onChange(clamp(value + delta));
  };
  return (
    <div className={disabled ? 'opacity-40 pointer-events-none' : ''}>
      <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{label}</span>
      <div className="flex items-center justify-center gap-1">
        <button type="button" className={btn} onClick={() => bump(-step)}>−</button>
        <input
          type="text"
          inputMode="decimal"
          value={draft ?? String(value)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => {
            commit(e.target.value);
            setDraft(null);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              commit((e.target as HTMLInputElement).value);
              setDraft(null);
              (e.target as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              cancelRef.current = true;
              setDraft(null);
              (e.target as HTMLInputElement).blur();
            }
          }}
          className={`w-14 text-center border rounded px-1 py-0.5 text-[11px] font-mono font-bold focus:outline-none focus:ring-1 focus:ring-amber-500 ${
            isLightMode ? 'bg-white border-zinc-300 text-zinc-900' : 'bg-neutral-950 border-neutral-700 text-amber-400'
          }`}
        />
        <button type="button" className={btn} onClick={() => bump(step)}>+</button>
      </div>
      {format && <span className="text-[9px] font-mono text-amber-500">{format(value)}</span>}
    </div>
  );
};

/** Pan slider with hardware-style L/C/R readout instead of the raw 0-127 value. */
const PanControl: React.FC<{
  value: number;
  isLightMode: boolean;
  onChange: (v: number) => void;
}> = ({ value, isLightMode, onChange }) => {
  const { t } = useI18n();
  // MK2 balance range is 13..115 (centre 64), i.e. L51..R51.
  const clamped = Math.min(115, Math.max(13, value));
  const label = clamped === 64 ? 'C' : clamped < 64 ? `L${64 - clamped}` : `R${clamped - 64}`;
  return (
    <div>
      <div className="flex items-center justify-center gap-2 mb-0.5">
        <span className="opacity-60 text-[9px] font-mono">{t('pad.pan')}</span>
        <span className="text-[10px] font-mono font-bold text-amber-500 leading-none">{label}</span>
      </div>
      <input
        type="range"
        min={13}
        max={115}
        value={clamped}
        aria-label={t('pad.pan')}
        title={t('pad.panHint')}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(64)}
        onKeyDown={(e) => e.stopPropagation()}
        className={`w-full h-1.5 cursor-pointer ${isLightMode ? 'accent-amber-600' : 'accent-amber-500'}`}
      />
      <div className="flex items-center justify-between mt-0.5 text-[8px] font-mono opacity-60 leading-none">
        <span>L51</span>
        <button
          type="button"
          onClick={() => onChange(64)}
          title={t('pad.recenter')}
          className="px-1 -my-0.5 rounded hover:text-amber-500 cursor-pointer"
        >
          C
        </button>
        <span>R51</span>
      </div>
    </div>
  );
};

const GroupSelect: React.FC<{
  label: string;
  value: number;
  isLightMode: boolean;
  onChange: (v: number) => void;
}> = ({ label, value, isLightMode, onChange }) => {
  const safe = Math.max(0, Math.min(10, value));
  const color = safe > 0 ? MK2_MUTE_GROUP_COLORS[safe] : undefined;
  return (
    <div>
      <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{label}</span>
      <div className="relative">
        <select
          value={safe}
          onChange={(e) => onChange(Number(e.target.value))}
          className={`w-full h-6 block appearance-none rounded px-4 text-[10px] font-mono leading-none text-center cursor-pointer border ${
            color
              ? 'font-bold'
              : isLightMode
                ? 'bg-white text-zinc-500 border-zinc-300'
                : 'bg-neutral-900 text-neutral-400 border-neutral-700'
          }`}
          style={color ? { backgroundColor: color, color: '#000', borderColor: color } : undefined}
        >
          <option value={0} className={isLightMode ? 'bg-white text-zinc-500' : 'bg-neutral-900 text-neutral-400'}>
            OFF
          </option>
          {MK2_MUTE_GROUP_NAMES.slice(1).map((name, i) => {
            const optionColor = MK2_MUTE_GROUP_COLORS[i + 1];
            return (
              <option
                key={name}
                value={i + 1}
                className="font-bold"
                style={{ backgroundColor: optionColor, color: '#000' }}
              >{`GROUP ${name}`}</option>
            );
          })}
        </select>
        <span
          aria-hidden
          className={`pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[7px] leading-none ${
            color ? 'text-black/70' : isLightMode ? 'text-zinc-500' : 'text-neutral-400'
          }`}
        >
          ▼
        </span>
      </div>
    </div>
  );
};

/**
 * Phone-only section tabs. A small module store is enough: only one Pad Options
 * dialog is ever open, and the modal resets it on mount. On iPad/desktop the
 * hook is inert and every group renders as before.
 */
let phoneSectionState = { active: null as string | null, labels: [] as string[] };
const phoneSectionListeners = new Set<() => void>();

function resetPhoneSections() {
  phoneSectionState = { active: null, labels: [] };
  phoneSectionListeners.forEach((listener) => listener());
}

function usePhoneSections() {
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    phoneSectionListeners.add(listener);
    return () => {
      phoneSectionListeners.delete(listener);
    };
  }, []);
  return {
    active: phoneSectionState.active,
    labels: phoneSectionState.labels,
    setActive(label: string) {
      phoneSectionState.active = label;
      phoneSectionListeners.forEach((listener) => listener());
    },
    register(label: string) {
      if (phoneSectionState.labels.includes(label)) return;
      phoneSectionState.labels = [...phoneSectionState.labels, label];
      phoneSectionListeners.forEach((listener) => listener());
    },
  };
}

function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setPhone(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);
  return phone;
}

const PhoneSectionsBar: React.FC<{ isLightMode: boolean }> = ({ isLightMode }) => {
  const ctx = usePhoneSections();
  if (ctx.labels.length === 0) return null;
  return (
    <div className={`hidden max-sm:grid sticky top-0 z-10 -mx-1 mb-1.5 grid-cols-[repeat(auto-fit,minmax(100px,1fr))] gap-1 px-1 py-1 backdrop-blur-sm ${isLightMode ? 'bg-white/95' : 'bg-[#1b1d20]/95'}`}>
      {ctx.labels.map((label) => {
        const isActive = ctx.active === label || (ctx.active === null && ctx.labels[0] === label);
        const short = label.split('/')[0].trim() || label;
        return (
          <button
            key={label}
            type="button"
            onClick={() => ctx.setActive(label)}
            aria-pressed={isActive}
            title={label}
            className={`min-w-0 px-1 py-1 rounded-full text-[9px] font-mono uppercase tracking-wide cursor-pointer truncate ${
              isActive ? 'bg-amber-500 text-black font-bold' : isLightMode ? 'bg-white/70 text-zinc-600' : 'bg-white/[0.06] text-neutral-300'
            }`}
          >
            {short}
          </button>
        );
      })}
    </div>
  );
};

const ParamGroup: React.FC<{
  label: string;
  isLightMode: boolean;
  /** Use 3 equal columns (fills the row) instead of 4 on wide screens. */
  three?: boolean;
  /** Open by default on a phone when there are no tabs (unused with tabs). */
  startOpen?: boolean;
  /** Columns used on a phone (default: 1 for `three`, 2 otherwise). */
  phoneCols?: 1 | 2 | 3;
  children: React.ReactNode;
}> = ({ label, isLightMode, three = false, startOpen = false, phoneCols, children }) => {
  const [phone, setPhone] = useState(false);
  const section = usePhoneSections();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setPhone(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  useEffect(() => {
    if (phone) section.register(label);
  }, [phone, label, section]);

  const active = section.active;
  const first = section.labels[0] ?? null;
  const open = !phone || active === label || (active === null && first === label);
  if (phone && !open) return null;

  return (
    <fieldset
      className={`rounded-lg border p-1 ${
        isLightMode ? 'border-zinc-300 bg-white/50' : 'border-neutral-800 bg-black/10'
      }`}
    >
      <legend
        className={`mx-auto px-1 text-center text-[8px] font-mono uppercase tracking-wider ${
          isLightMode ? 'text-zinc-500' : 'text-neutral-500'
        }`}
      >
        {label}
      </legend>
      {open && (
        <div className={`grid gap-1.5 ${three ? 'grid-cols-3' : 'grid-cols-3 lg:grid-cols-4'} ${(phoneCols ?? (three ? 1 : 2)) === 1 ? 'max-sm:grid-cols-1' : (phoneCols ?? 2) === 3 ? 'max-sm:grid-cols-3' : 'max-sm:grid-cols-2'}`}>{children}</div>
      )}
    </fieldset>
  );
};

/** A tab section on a phone, absolutely nothing on an iPad/desktop. */
const PhoneSection: React.FC<{
  label: string;
  isLightMode: boolean;
  cols?: 1 | 2 | 3;
  children: React.ReactNode;
}> = ({ label, isLightMode, cols = 2, children }) => {
  const phone = usePhone();
  if (!phone) return <>{children}</>;
  return (
    <ParamGroup label={label} isLightMode={isLightMode} phoneCols={cols}>
      {children}
    </ParamGroup>
  );
};

const LabeledSelect: React.FC<{
  label: string;
  value: number;
  options: ReadonlyArray<{ value: number; label: string }>;
  isLightMode: boolean;
  title?: string;
  disabled?: boolean;
  /** Render the control as unlit when the value is 0 (OFF). */
  dimWhenOff?: boolean;
  /** Hide the caption above the control and show the state inside it. */
  hideLabel?: boolean;
  /** Compact height/text for dense rows. */
  small?: boolean;
  onChange: (v: number) => void;
}> = ({ label, value, options, isLightMode, title, disabled = false, dimWhenOff = false, hideLabel = false, small = false, onChange }) => {
  const unlit = dimWhenOff && value === 0;
  return (
    <div className={disabled ? 'opacity-40 pointer-events-none' : ''} title={title}>
      {!hideLabel && (
        <span className="block text-[9px] font-mono mb-0.5 text-center opacity-60">{label}</span>
      )}
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className={`w-full block appearance-none rounded px-4 font-mono leading-none text-center cursor-pointer border ${
            small ? 'h-5 text-[9px]' : 'h-6 text-[10px]'
          } ${
            unlit
              ? isLightMode
                ? 'bg-white text-zinc-400 border-zinc-300'
                : 'bg-neutral-900 text-neutral-500 border-neutral-700'
              : isLightMode
                ? 'bg-white text-zinc-900 border-zinc-300'
                : 'bg-neutral-800 text-amber-400 border-neutral-700'
          }`}
        >
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              className={isLightMode ? 'bg-white text-zinc-900' : 'bg-neutral-900 text-amber-300'}
            >
              {option.label}
            </option>
          ))}
        </select>
        <span
          aria-hidden
          className={`pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[7px] leading-none ${
            unlit
              ? isLightMode ? 'text-zinc-400' : 'text-neutral-500'
              : isLightMode ? 'text-zinc-500' : 'text-amber-400'
          }`}
        >
          ▼
        </span>
      </div>
    </div>
  );
};


export const PadActionModal: React.FC<PadActionModalProps> = ({
  targetDevice = 'SP-404_OG',
  bank,
  padNumber,
  sample,
  isPlaying,
  progressOverride,
  playbackTick = 0,
  isLightMode = false,
  onPlay,
  onStop,
  onRename,
  onReplaceFile,
  onClearPad,
  onMoveTo,
  onCopySettings,
  onCopyPad,
  onMk2Change,
  onReadMk2Pad,
  mk2Notice = null,
  onNavigatePad,
  onDetectBpm,
  onSetBpmFromLength,
  onDetectKey,
  onPreviewOnMk2,
  onLoadMk2Waveform,
  bpmBusy = false,
  bpmCandidates,
  onPickBpm,
  onScaleBpm,
  keyBusy = false,
  onSendPadToMk2,
  onEditAudio,
  onDeletePadOnMk2,
  onRenamePadOnMk2,
  onEditChop,
  mk2Connected = false,
  mk2Mode = 'local',
  sendPadBusy = false,
  sendPadPercent = null,
  onSxChange,
  sxBank,
  onOgChange,
  ogBank,
  onSp303Change,
  sp303Bank,
  onSp555Change,
  sp555Bank,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({
    onClose,
    label: t('pad.optionsAria', { pad: `${bank}.${String(padNumber).padStart(2, '0')}` }),
  });
  const loopModeOptions = [
    { value: 0, label: t('pad.loopOff') },
    { value: 1, label: t('pad.loopOn') },
    { value: 2, label: t('pad.loopPingPong') },
  ];
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const [name, setName] = useState(sample.name);
  const [isLooping, setIsLooping] = useState(false);
  const [targetBank, setTargetBank] = useState<BankId>(bank);
  const [targetPad, setTargetPad] = useState<number>(padNumber);
  const [showMoveSection, setShowMoveSection] = useState(false);
  const [mk2OpsOpen, setMk2OpsOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const targetPath = getDeviceExportPath(profile, bank, padNumber, sample.name);
  const targetFilename = targetPath.split('/').pop() || targetPath;
  const [playProgress, setPlayProgress] = useState(0);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(sample.duration);
  const [waveZoom, setWaveZoom] = useState(1);
  // 256 points are enough at 1×; at higher zoom, recompute a denser envelope
  // from the decoded buffer so the waveform keeps its detail instead of
  // showing wide staircase blocks.
  const zoomPeaks = useMemo(() => {
    if (!sample.audioBuffer) return sample.waveformPeaks;
    return audioEngine.extractWaveformPeaks(
      sample.audioBuffer,
      Math.min(8192, Math.max(1024, 1024 * waveZoom))
    );
  }, [sample.audioBuffer, sample.waveformPeaks, waveZoom]);
  const waveScrollRef = useRef<HTMLDivElement>(null);
  // Arrow keys scroll the zoomed waveform; they are ignored while typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      const el = waveScrollRef.current;
      if (!el || waveZoom <= 1) return;
      event.preventDefault();
      el.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * el.clientWidth * 0.8;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [waveZoom]);
  const changeWaveZoom = (value: number) => {
    setWaveZoom(value);
    window.setTimeout(() => {
      if (waveScrollRef.current) waveScrollRef.current.scrollLeft = 0;
    }, 0);
  };
  const [renaming, setRenaming] = useState(false);
  const vinylOn = !!sample.mk2?.vinyl;
  const mk2BpmSync = sample.mk2?.bpmSync ?? DEFAULT_MK2_PAD_PARAMS.bpmSync;
  // The device only applies Time Stretch in SEMI mode with BPM Sync off.
  const timeStretchDisabled = vinylOn || mk2BpmSync;
  // The machine shows three modes: Forward, Reverse, Ping-Pong. A stored
  // Rev Ping-Pong (wire 3) is displayed as Ping-Pong.
  const loopMode = sample.mk2?.pingPong ? 2 : sample.mk2?.loop ? 1 : 0;
  const sameTarget = targetBank === bank && targetPad === padNumber;
  const analysisRow = (
    <div className="col-span-full">
      <PadAnalysis
        targetDevice={targetDevice}
        padNumber={padNumber}
        isLightMode={isLightMode}
        bpmBusy={bpmBusy}
        onDetectBpm={onDetectBpm}
        onSetBpmFromLength={onSetBpmFromLength}
        onScaleBpm={onScaleBpm}
        bpmCandidates={bpmCandidates}
        onPickBpm={onPickBpm}
      />
    </div>
  );
  const [renameValue, setRenameValue] = useState(sample.name);
  const isPhone = usePhone();

  // Fresh tab state every time the panel opens (or the pad changes).
  useEffect(() => {
    resetPhoneSections();
  }, [padNumber, bank]);
  const waveRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<'start' | 'end' | null>(null);
  React.useEffect(() => {
    setTrimStart(0);
    setTrimEnd(sample.duration);
    setRenaming(false);
    setRenameValue(sample.name);
  }, [sample.id, sample.duration, sample.name]);

  // The panel can now move from pad to pad without closing: every pad-local
  // field must follow the sample that is displayed.
  React.useEffect(() => {
    setName(sample.name);
    setTargetBank(bank);
    setTargetPad(padNumber);
    setShowMoveSection(false);
    setMk2OpsOpen(false);
    setIsLooping(false);
  }, [bank, padNumber, sample.id, sample.name]);
  const fmtTime = (seconds: number) => {
    const safe = Math.max(0, seconds || 0);
    const minutes = Math.floor(safe / 60);
    const rest = safe - minutes * 60;
    return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`;
  };
  const pctOf = (seconds: number) =>
    sample.duration > 0 ? Math.max(0, Math.min(100, (seconds / sample.duration) * 100)) : 0;
  const moveHandle = (clientX: number) => {
    const rect = waveRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const time = fraction * sample.duration;
    if (dragRef.current === 'start') setTrimStart(Math.min(time, Math.max(0, trimEnd - 0.01)));
    if (dragRef.current === 'end') setTrimEnd(Math.max(time, Math.min(sample.duration, trimStart + 0.01)));
  };
  // Same rule as the pad tile: a reversed pad reads right-to-left.
  const reverseActive = (() => {
    if (targetDevice === 'SP-404_MK2') return !!sample.mk2?.reverse;
    if (targetDevice === 'SP-404_SX_A') return !!sample.sx?.reverse;
    if (targetDevice === 'SP-404_OG') return !!sample.og?.reverse;
    if (targetDevice === 'SP-303') return !!sample.sp303?.reverse;
    if (targetDevice === 'SP-555') return !!sample.sp555?.reverse;
    return false;
  })();
  // On a phone the dialog can open while the pad is already playing: read the
  // engine position so the playhead matches the waveform bar exactly. Other
  // hosts keep their local timer unchanged.
  const precisePlayhead = isIOSHost();
  const engineProgress = usePlayhead(
    `${bank}-${padNumber}`,
    isPlaying,
    sample.duration,
    playbackTick,
    precisePlayhead
  );
  // When App knows the playing pad, it passes the waveform-bar value so both
  // views can never disagree.
  const effectiveProgress =
    progressOverride ?? (precisePlayhead ? engineProgress : playProgress);
  // Reverse changes cannot be applied to a running buffer: restart the preview
  // so the change is heard immediately (all modules).
  const prevReverseRef = React.useRef(reverseActive);
  React.useEffect(() => {
    if (prevReverseRef.current === reverseActive) return;
    prevReverseRef.current = reverseActive;
    if (!isPlaying) return;
    onStop(padNumber);
    window.setTimeout(() => onPlay(padNumber), 90);
  }, [reverseActive, isPlaying, onPlay, onStop, padNumber]);

  const shownProgress = reverseActive ? 1 - effectiveProgress : effectiveProgress;

  useEffect(() => {
    if (precisePlayhead) return;
    if (!isPlaying || sample.duration <= 0) {
      setPlayProgress(0);
      return;
    }
    const start = Date.now();
    const tick = () => {
      setPlayProgress(Math.min(1, ((Date.now() - start) / 1000) / sample.duration));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [precisePlayhead, isPlaying, sample.duration, playbackTick]);

  const handleSaveName = () => {
    if (name.trim()) {
      onRename(padNumber, name.trim());
    }
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      onStop(padNumber);
    } else {
      onPlay(padNumber, isLooping);
    }
  };

  const handleReverseToggle = () => {
    const next = !(sample.mk2?.reverse ?? false);
    onMk2Change?.(padNumber, {
      ...DEFAULT_MK2_PAD_PARAMS,
      ...sample.mk2,
      reverse: next,
      // Keep the three-mode model: Reverse toggles between Forward and
      // Reverse, and turns Ping-Pong off.
      pingPong: false,
    });
    // Hardware-style behaviour: toggling REVERSE while the pad is audible
    // restarts it in the new direction immediately.
    if (isPlaying) onPlay(padNumber, isLooping, next);
  };

  const handleDownloadWav = () => {
    if (sample.wavBlob) {
      downloadBlob(sample.wavBlob, targetFilename);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onReplaceFile(padNumber, file);
      onClose();
    }
  };

  const handleExecuteMove = () => {
    onMoveTo(targetBank, targetPad);
    onClose();
  };

  const handleExecuteCopySettings = () => {
    onCopySettings?.(targetBank, targetPad);
  };

  const handleExecuteCopyPad = () => {
    onCopyPad?.(targetBank, targetPad);
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 max-sm:pt-[calc(0.75rem+env(safe-area-inset-top))] max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".wav,.mp3,.aif,.aiff,.aifc,.ogg,.flac,.m4a,.sp0,.zip"
        className="hidden"
        onChange={handleFileChange}
      />

      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-[50rem] max-sm:max-w-[calc(100vw-0.75rem)] max-h-[94vh] flex flex-col overflow-hidden rounded-2xl shadow-2xl border transition-colors cursor-default outline-none ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200' : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header: pad + sample name + rename */}
        <div className="flex flex-wrap items-center gap-2 mb-2 pr-8">
          <div className="flex items-center gap-0.5 shrink-0">
            {onNavigatePad && (
              <button
                type="button"
                onClick={() => onNavigatePad(-1)}
                aria-label={t('pad.previous')}
                className={`${isIOSHost() ? 'flex' : 'hidden'} w-6 h-8 items-center justify-center rounded-lg cursor-pointer ${
                  isLightMode ? 'text-zinc-600 active:bg-zinc-200' : 'text-neutral-300 active:bg-neutral-800'
                }`}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-10 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center font-['Chakra_Petch',_sans-serif] font-bold text-amber-500 text-sm shrink-0">
              {bank}{padNumber}
            </div>
            {onNavigatePad && (
              <button
                type="button"
                onClick={() => onNavigatePad(1)}
                aria-label={t('pad.next')}
                className={`${isIOSHost() ? 'flex' : 'hidden'} w-6 h-8 items-center justify-center rounded-lg cursor-pointer ${
                  isLightMode ? 'text-zinc-600 active:bg-zinc-200' : 'text-neutral-300 active:bg-neutral-800'
                }`}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="sp-pad-actions flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:grid max-sm:grid-cols-6 max-sm:gap-1.5">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={handleSaveName}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') handleSaveName();
                }}
                aria-label={t('pad.sampleName')}
                className={`min-w-0 flex-1 max-sm:col-span-6 max-sm:w-full max-sm:flex-none bg-transparent border-b border-transparent hover:border-black/10 dark:hover:border-white/10 focus:border-amber-500 focus:outline-none font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg truncate ${
                  isLightMode ? 'text-zinc-900' : 'text-neutral-100'
                }`}
              />
              <button
                type="button"
                onClick={handleSaveName}
                className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono cursor-pointer max-sm:col-span-2 ${
                  isLightMode
                    ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                    : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                }`}
              >
                {t('pad.rename')}
              </button>
              {targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && onRenamePadOnMk2 && (
                <button
                  type="button"
                  onClick={() => onRenamePadOnMk2(padNumber, name)}
                  title={t('pad.renameTitle')}
                  className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono cursor-pointer max-sm:col-span-2 ${
                    isLightMode
                      ? 'bg-amber-100 hover:bg-amber-200 border-amber-400 text-amber-900'
                      : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/60 text-amber-300'
                  }`}
                >
                  MK2
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title={t('pad.replaceTitle')}
                className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono cursor-pointer max-sm:col-span-2 ${
                  isLightMode
                    ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                    : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                }`}
              >
                {t('pad.replace')}
              </button>
              <button
                type="button"
                onClick={handleDownloadWav}
                title={t('pad.wavTitle')}
                className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono cursor-pointer max-sm:col-span-2 ${
                  isLightMode
                    ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                    : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                }`}
              >
                {t('pad.wav')}
              </button>
              <button
                type="button"
                onClick={() => setShowMoveSection(!showMoveSection)}
                title={t('pad.moveCopyTitle')}
                className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono cursor-pointer max-sm:col-span-3 ${
                  isLightMode
                    ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                    : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-neutral-200'
                }`}
              >
                {t('pad.moveCopy')}
              </button>
              <button
                type="button"
                onClick={() => {
                  onClearPad(padNumber);
                  onClose();
                }}
                className="shrink-0 px-2 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-600 dark:text-red-400 border border-red-500/40 text-[10px] font-mono cursor-pointer max-sm:col-span-3"
              >
                {t('pad.clear')}
              </button>
              {targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && mk2Connected && (
                <button
                  type="button"
                  onClick={() => setMk2OpsOpen((value) => !value)}
                  aria-expanded={mk2OpsOpen}
                  title={t('pad.opsShort')}
                  className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer max-sm:col-span-2 ${
                    mk2OpsOpen
                      ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                      : isLightMode
                        ? 'border-zinc-300 text-zinc-600 hover:bg-zinc-200'
                        : 'border-[#34383e] text-neutral-300 hover:bg-neutral-800'
                  }`}
                >
                  {t('pad.opsShort')} ▾
                </button>
              )}
            </div>
          </div>
          {mk2Connected && targetDevice === 'SP-404_MK2' && onSendPadToMk2 && (
            <button
              type="button"
              onClick={() => onSendPadToMk2(padNumber)}
              disabled={sendPadBusy}
              title={t('pad.sendTitle')}
              className={`ml-auto mr-6 h-7 px-2.5 rounded-lg text-[10px] font-mono font-bold border cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
                isLightMode
                  ? 'bg-amber-100 border-amber-400 text-amber-800 hover:bg-amber-200'
                  : 'bg-amber-500/20 border-amber-500 text-amber-300 hover:bg-amber-500/30'
              }`}
            >
              {sendPadBusy ? t('pad.sending', { percent: sendPadPercent ?? 0 }) : t('pad.send')}
            </button>
          )}
        </div>

        {targetDevice === 'SP-404_MK2' && mk2Mode === 'live' && mk2Connected && mk2OpsOpen && (
          <div
            className={`mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 ${
              isLightMode ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/5'
            }`}
          >
            <span className="text-[9px] font-mono font-bold text-amber-500 mr-1">
              {t('pad.opsShort')}
            </span>
            {onPreviewOnMk2 && (
              <>
                <button
                  type="button"
                  onClick={() => onPreviewOnMk2(padNumber, true)}
                  title={t('pad.auditionTitle')}
                  className="h-6 px-2 rounded border border-amber-500/60 bg-amber-500/20 text-amber-600 dark:text-amber-300 font-mono font-bold text-[10px] cursor-pointer"
                >
                  {t('pad.playOnMk2')}
                </button>
                <button
                  type="button"
                  onClick={() => onPreviewOnMk2(padNumber, false)}
                  title={t('pad.auditionStopTitle')}
                  className={`h-6 px-2 rounded border font-mono font-bold text-[10px] cursor-pointer ${
                    isLightMode
                      ? 'border-zinc-300 bg-white text-zinc-600'
                      : 'border-neutral-700 bg-neutral-900 text-neutral-300'
                  }`}
                >
                  {t('pad.stop')}
                </button>
              </>
            )}
            {onDeletePadOnMk2 && (
              <button
                type="button"
                onClick={() => onDeletePadOnMk2(padNumber)}
                title={t('pad.deleteTitle')}
                className="h-6 px-2 rounded border border-red-500/50 bg-red-500/15 text-red-600 dark:text-red-400 font-mono font-bold text-[10px] cursor-pointer"
              >
                {t('pad.deleteOnMk2')}
              </button>
            )}
          </div>
        )}

        {targetDevice === 'SP-404_MK2' && mk2Mode !== 'live' && (
          <div className={`mb-2 rounded-lg border px-2 py-1.5 text-[10px] font-mono max-sm:hidden ${
            isLightMode
              ? 'border-amber-300 bg-amber-50 text-amber-800'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
          }`}>
            {t('pad.localNotice')}
          </div>
        )}

        {/* Move Accordion */}
        {showMoveSection && (
          <div
            className={`mb-3 p-2.5 rounded-xl border animate-fade-in ${
              isLightMode ? 'bg-zinc-200 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <span className="block text-[11px] font-mono font-bold mb-1.5">
              {t('pad.moveTo')}
            </span>
            <div className="flex gap-2 items-center mb-2">
              <div className="flex-1">
                <label className="text-[9px] font-mono opacity-70 block">{t('pad.bank')}</label>
                <select
                  value={targetBank}
                  onChange={(e) => setTargetBank(e.target.value as BankId)}
                  className={`w-full border rounded p-1 text-xs font-mono text-amber-500 ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-900 border-neutral-700'
                  }`}
                >
                  {profile.banks.map((b) => (
                    <option key={b} value={b}>
                      {t('pad.bankOption', { bank: b })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex-1">
                <label className="text-[9px] font-mono opacity-70 block">{t('pad.pad')}</label>
                <select
                  value={targetPad}
                  onChange={(e) => setTargetPad(parseInt(e.target.value))}
                  className={`w-full border rounded p-1 text-xs font-mono text-amber-500 ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-900 border-neutral-700'
                  }`}
                >
                  {Array.from({ length: profile.padCount }, (_, i) => i + 1).map((p) => (
                    <option key={p} value={p}>
                      {t('pad.padOption', { pad: p, code: `${targetBank}${String(p).padStart(2, '0')}` })}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={handleExecuteMove}
              disabled={sameTarget}
              title={sameTarget ? t('pad.sameTarget') : undefined}
              className={`w-full py-1 rounded font-mono font-bold text-xs transition-colors ${
                sameTarget
                  ? 'bg-amber-500/30 text-black/50 cursor-not-allowed'
                  : 'bg-amber-500 hover:bg-amber-400 text-black cursor-pointer'
              }`}
            >
              {t('pad.confirmMove', { code: `${targetBank}${String(targetPad).padStart(2, '0')}` })}
            </button>
            {sameTarget && (
              <p className={`mt-1 text-[9px] font-mono ${isLightMode ? 'text-zinc-500' : 'text-neutral-500'}`}>
                {t('pad.chooseOther')}
              </p>
            )}
            {onCopyPad && (
              <button
                type="button"
                onClick={handleExecuteCopyPad}
                disabled={sameTarget}
                title={sameTarget ? t('pad.sameTarget') : t('pad.copyPadTitle')}
                className={`w-full mt-1 py-1 rounded border font-mono font-bold text-xs transition-colors ${
                  sameTarget
                    ? 'opacity-40 cursor-not-allowed border-neutral-600 text-neutral-500'
                    : isLightMode
                    ? 'bg-cyan-100 hover:bg-cyan-50 border-cyan-400 text-cyan-900 cursor-pointer'
                    : 'bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-500 text-cyan-200 cursor-pointer'
                }`}
              >
                {t('pad.copyPad', { code: `${targetBank}${String(targetPad).padStart(2, '0')}` })}
              </button>
            )}
            {onCopySettings && (
              <button
                type="button"
                onClick={handleExecuteCopySettings}
                disabled={sameTarget}
                title={sameTarget ? t('pad.sameTarget') : t('pad.copySettingsTitle')}
                className={`w-full mt-1 py-1 rounded border font-mono font-bold text-xs transition-colors ${
                  sameTarget
                    ? 'opacity-40 cursor-not-allowed border-neutral-600 text-neutral-500'
                    : isLightMode
                    ? 'bg-zinc-100 hover:bg-zinc-50 border-zinc-300 text-zinc-700 cursor-pointer'
                    : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-cyan-300 cursor-pointer'
                }`}
              >
                {t('pad.copySettings', { code: `${targetBank}${String(targetPad).padStart(2, '0')}` })}
              </button>
            )}
          </div>
        )}
        {/* Waveform Visualization */}
        <div
          className={`my-1.5 p-2 rounded-xl border ${
            isLightMode ? 'bg-zinc-200/90 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9px] font-mono opacity-75 mb-1">
            <span className="text-emerald-500 font-bold">16-bit PCM</span>
            <span>·</span>
            <span className="text-amber-500 font-bold">
              {profile.sampleRate === 31250 ? '31.25 kHz' : `${profile.sampleRate / 1000} kHz`}
            </span>
            <span>·</span>
            <span className="text-cyan-500 font-bold">{sample.channels === 2 ? 'STEREO' : 'MONO'}</span>
            <span>·</span>
            <span>{(sample.sizeBytes / 1024).toFixed(0)} KB</span>
            {sample.detectedKey && (
              <span className="hidden max-sm:inline text-violet-500 font-bold">· {sample.detectedKey}</span>
            )}
            <span className="ml-auto flex items-center gap-1">
              {waveZoom > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => { if (waveScrollRef.current) waveScrollRef.current.scrollLeft = 0; }}
                    title={t('common.scrollStart')}
                    className={`px-1 rounded border text-[9px] cursor-pointer ${isLightMode ? 'border-zinc-300 text-zinc-600' : 'border-[#34383e] text-neutral-400'}`}
                  >
                    ⇤
                  </button>
                  <button
                    type="button"
                    onClick={() => { const el = waveScrollRef.current; if (el) el.scrollLeft = el.scrollWidth; }}
                    title={t('common.scrollEnd')}
                    className={`px-1 rounded border text-[9px] cursor-pointer ${isLightMode ? 'border-zinc-300 text-zinc-600' : 'border-[#34383e] text-neutral-400'}`}
                  >
                    ⇥
                  </button>
                </>
              )}
              <span className="opacity-60">{t('common.zoom')}</span>
              {[1, 2, 4, 8].map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => changeWaveZoom(value)}
                  aria-pressed={waveZoom === value}
                  className={`px-1 rounded border text-[9px] cursor-pointer ${
                    waveZoom === value
                      ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                      : isLightMode
                        ? 'border-zinc-300 text-zinc-600'
                        : 'border-[#34383e] text-neutral-400'
                  }`}
                >
                  {value}×
                </button>
              ))}
            </span>
          </div>
          <div className="overflow-x-auto" ref={waveScrollRef}>
          <div
            ref={waveRef}
            className="relative select-none touch-none"
            style={{ width: `${waveZoom * 100}%` }}
            onPointerMove={(e) => {
              if (dragRef.current) moveHandle(e.clientX);
            }}
            onPointerUp={() => { dragRef.current = null; }}
            onPointerCancel={() => { dragRef.current = null; }}
          >
            <Waveform
              peaks={sample.waveform}
              peakPairs={zoomPeaks}
              isPlaying={isPlaying}
              progress={shownProgress}
              isLightMode={isLightMode}
              className="h-14"
              gapClassName="gap-[2px]"
              barClassName="rounded-full"
            />
            {onEditAudio && (
              <>
                <div className="absolute inset-y-0 left-0 bg-black/45" style={{ width: `${pctOf(trimStart)}%` }} />
                <div className="absolute inset-y-0 right-0 bg-black/45" style={{ width: `${100 - pctOf(trimEnd)}%` }} />
                <div
                  role="slider"
                  aria-label={t('pad.trimStart')}
                  aria-valuenow={trimStart}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    dragRef.current = 'start';
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  }}
                  className="absolute inset-y-0 w-3 -ml-1.5 cursor-ew-resize flex justify-center"
                  style={{ left: `${pctOf(trimStart)}%` }}
                >
                  <span className="relative w-[2px] h-full rounded-full bg-amber-400 shadow-[0_0_6px_#f59e0b]">
                    <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-amber-300 shadow-[0_0_6px_#f59e0b]" />
                  </span>
                </div>
                <div
                  role="slider"
                  aria-label={t('pad.trimEnd')}
                  aria-valuenow={trimEnd}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    dragRef.current = 'end';
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  }}
                  className="absolute inset-y-0 w-3 -ml-1.5 cursor-ew-resize flex justify-center"
                  style={{ left: `${pctOf(trimEnd)}%` }}
                >
                  <span className="relative w-[2px] h-full rounded-full bg-amber-400 shadow-[0_0_6px_#f59e0b]">
                    <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-amber-300 shadow-[0_0_6px_#f59e0b]" />
                  </span>
                </div>
              </>
            )}
          </div>
          </div>
          {waveZoom > 1 && (
            <p className={`text-[9px] font-mono ${isLightMode ? 'text-zinc-500' : 'text-neutral-500'}`}>
              {t('common.zoomHint')}
            </p>
          )}
          <div className="sp-audio-tools mt-1.5 flex flex-wrap items-center gap-0.5">
            <button
              type="button"
              onClick={handleTogglePlay}
              className={`h-5 w-[78px] px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer flex items-center justify-center gap-1 ${
                isPlaying
                  ? 'bg-amber-500 border-amber-400 text-black'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-700'
                  : 'bg-neutral-900 border-neutral-700 text-amber-400'
              }`}
            >
              {isPlaying ? <Square className="w-2.5 h-2.5 fill-black" /> : <Play className="w-2.5 h-2.5 fill-current" />}
              {isPlaying
                ? isPhone ? t('pad.short.stop') : t('pad.stop')
                : isPhone ? t('pad.short.preview') : t('pad.preview')}
            </button>
            <button
              type="button"
              onClick={() => setIsLooping(!isLooping)}
              className={`h-5 px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer flex items-center gap-1 ${
                isLooping
                  ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
              }`}
            >
              <Repeat className="w-2.5 h-2.5" />
              {t('pad.loop')}
            </button>
            {onEditAudio && (
              <>
                {onDetectKey && (
                  <button
                    type="button"
                    onClick={() => onDetectKey(padNumber)}
                    disabled={keyBusy}
                    title={t('pad.detectKeyTitle')}
                    className={`h-5 px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer disabled:opacity-50 disabled:cursor-wait ${
                      isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
                        : 'bg-neutral-900 border-neutral-700 text-cyan-400 hover:bg-neutral-800'
                    }`}
                  >
                    {keyBusy ? 'KEY…' : isPhone ? t('pad.short.detectKey') : t('pad.detectKey')}
                  </button>
                )}
                {sample.detectedKey && (
                  <span className={`max-sm:hidden text-[9px] font-mono ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
                    {sample.detectedKey}
                  </span>
                )}
                {onEditChop && targetDevice === 'SP-404_MK2' && (
                  <button
                    type="button"
                    onClick={() => onEditChop(padNumber)}
                    title={t('pad.editChopTitle')}
                    className={`h-5 px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                      isLightMode
                        ? 'bg-cyan-50 border-cyan-300 text-cyan-700 hover:bg-cyan-100'
                        : 'bg-cyan-500/10 border-cyan-500/50 text-cyan-300 hover:bg-cyan-500/20'
                    }`}
                  >
                    {isPhone ? t('pad.short.chop') : t('pad.editChop')}
                  </button>
                )}
                {(['emphasis', 'fadeIn', 'fadeOut', 'normalize', 'trim'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onEditAudio(padNumber, kind)}
                    title={
                      kind === 'normalize'
                        ? 'Normalize the pad audio to -0.2 dBFS'
                        : kind === 'fadeIn'
                        ? 'Apply a fade in'
                        : kind === 'fadeOut'
                        ? 'Apply a fade out'
                        : kind === 'emphasis'
                        ? 'Boost the high frequencies (host-side; use SEND PAD to put it on the MK2)'
                        : 'Remove leading and trailing silence'
                    }
                    className={`h-5 px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                      isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                    }`}
                  >
                    {kind === 'normalize'
                      ? isPhone ? t('pad.short.normalize') : t('pad.normalize')
                      : kind === 'fadeIn'
                      ? t('pad.fadeIn')
                      : kind === 'fadeOut'
                      ? t('pad.fadeOut')
                      : kind === 'emphasis'
                      ? isPhone ? t('pad.short.emphasis') : t('pad.emphasis')
                      : isPhone ? t('pad.short.trim') : t('pad.trimSilence')}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => onEditAudio(padNumber, 'truncate', { start: trimStart, end: trimEnd })}
                  title={t('pad.truncateTitle')}
                  className={`h-5 px-1.5 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                    isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
                      : 'bg-neutral-900 border-neutral-700 text-amber-400 hover:bg-neutral-800'
                  }`}
                >
                  {isPhone ? t('pad.short.truncate') : t('pad.truncate')}
                </button>
              </>
            )}
          </div>
          <div className="flex justify-between items-center mt-1.5 text-[10px] font-mono opacity-70">
            <span>{fmtTime(isPlaying ? shownProgress * sample.duration : trimStart)}</span>
            <span className="text-amber-500 font-semibold">{fmtTime(trimEnd)}</span>
          </div>
        </div>

        <PhoneSectionsBar isLightMode={isLightMode} />

        {/* MK2 Pad Params — only for SP-404 MK2 */}
        {targetDevice === 'SP-404_MK2' && onMk2Change && (
          <div
            className={`mb-2 p-2 rounded-xl border ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[10px] font-mono font-bold text-amber-500">
                {t('pad.section.mk2')}
              </span>
            </div>
            {mk2Notice && (
              <div className="mb-1.5 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[10px] font-mono text-amber-500">
                MK2 · {mk2Notice}
              </div>
            )}
            <div className="space-y-1">
              <ParamGroup label={t('pad.group.mode')} isLightMode={isLightMode} three startOpen>
                <button
                  type="button"
                  onClick={() => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, gate: !(sample.mk2?.gate ?? false) })}
                  title={t('pad.gateTitle')}
                  className={`w-full h-6 flex items-center justify-center leading-none whitespace-nowrap rounded text-[10px] font-mono font-bold border cursor-pointer ${
                    (sample.mk2?.gate ?? false)
                      ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                      : isLightMode ? 'bg-white border-zinc-300 text-zinc-400' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                  }`}
                >
                  {t('pad.gate')} {(sample.mk2?.gate ?? false) ? 'ON' : 'OFF'}
                </button>
                <LabeledSelect
                  label={t('pad.loop')}
                  value={loopMode}
                  options={loopModeOptions}
                  isLightMode={isLightMode}
                  dimWhenOff
                  hideLabel
                  title={t('pad.loopTitle')}
                  onChange={(v) =>
                    onMk2Change(padNumber, {
                      ...DEFAULT_MK2_PAD_PARAMS,
                      ...sample.mk2,
                      loop: v !== 0,
                      pingPong: v === 2,
                    })
                  }
                />
                <button
                  type="button"
                  title={t('pad.reverseTitle')}
                  onClick={handleReverseToggle}
                  className={`w-full h-6 flex items-center justify-center leading-none whitespace-nowrap rounded text-[10px] font-mono font-bold border cursor-pointer ${
                    (sample.mk2?.reverse ?? false)
                      ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                      : isLightMode ? 'bg-white border-zinc-300 text-zinc-400' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                  }`}
                >
                  {t('pad.reverse')} {(sample.mk2?.reverse ?? false) ? 'ON' : 'OFF'}
                </button>
              </ParamGroup>

              <ParamGroup label={t('pad.group.routing')} isLightMode={isLightMode} three>
                <GroupSelect
                  label={t('pad.muteGroup')}
                  value={sample.mk2?.muteGroup ?? DEFAULT_MK2_PAD_PARAMS.muteGroup}
                  isLightMode={isLightMode}
                  onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, muteGroup: v })}
                />
                <GroupSelect
                  label={t('pad.padLink')}
                  value={sample.mk2?.linkGroup ?? DEFAULT_MK2_PAD_PARAMS.linkGroup}
                  isLightMode={isLightMode}
                  onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, linkGroup: v })}
                />
                <div>
                  <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.bus')}</span>
                  <div className="flex gap-1">
                    {([0, 1, 2] as const).map((bus) => {
                      const active = (sample.mk2?.bus ?? DEFAULT_MK2_PAD_PARAMS.bus) === bus;
                      const activeClass =
                        bus === 0
                          ? isLightMode
                            ? 'bg-zinc-100 border-zinc-400 text-zinc-700'
                            : 'bg-neutral-200/10 border-neutral-300 text-neutral-100'
                          : bus === 1
                          ? 'bg-orange-500/20 border-orange-500 text-orange-500'
                          : 'bg-green-500/20 border-green-500 text-green-500';
                      return (
                        <button
                          key={bus}
                          type="button"
                          title={
                            bus === 0
                              ? 'DRY — no BUS effect (white)'
                              : bus === 1
                              ? 'BUS 1 effect (orange)'
                              : 'BUS 2 effect (green)'
                          }
                          onClick={() =>
                            onMk2Change(padNumber, {
                              ...DEFAULT_MK2_PAD_PARAMS,
                              ...sample.mk2,
                              bus,
                            })
                          }
                          className={`flex-1 h-6 flex items-center justify-center leading-none rounded text-[8px] font-mono font-bold border cursor-pointer ${
                            active
                              ? activeClass
                              : isLightMode
                              ? 'bg-white border-zinc-300 text-zinc-500'
                              : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                          }`}
                        >
                          {MK2_BUS_NAMES[bus]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </ParamGroup>

              <ParamGroup label={t('pad.group.level')} isLightMode={isLightMode} three startOpen>
                <div className={`rounded-lg border p-1 flex flex-col gap-1 ${isLightMode ? 'border-zinc-300' : 'border-neutral-800'}`}>
                  <DigitalStepper
                    label={t('pad.volume')}
                    value={sample.mk2?.volume ?? DEFAULT_MK2_PAD_PARAMS.volume}
                    min={0}
                    max={127}
                    isLightMode={isLightMode}
                    onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, volume: v })}
                  />
                  <PanControl
                    value={sample.mk2?.pan ?? DEFAULT_MK2_PAD_PARAMS.pan}
                    isLightMode={isLightMode}
                    onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, pan: v })}
                  />
                </div>
                <div className={`rounded-lg border p-1 flex flex-col gap-1 ${isLightMode ? 'border-zinc-300' : 'border-neutral-800'}`}>
                  <div>
                    <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.vinyl')}</span>
                    <button
                      type="button"
                      onClick={() => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, vinyl: !vinylOn })}
                      title={t('pad.vinylTitle')}
                      className={`w-full h-6 flex items-center justify-center leading-none whitespace-nowrap rounded text-[10px] font-mono font-bold border cursor-pointer ${
                        vinylOn
                          ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                          : isLightMode
                            ? 'bg-white border-zinc-300 text-zinc-400'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                      }`}
                    >
                      VINYL {vinylOn ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <DigitalStepper
                    label={t('pad.timeStretch')}
                    value={(sample.mk2?.timeStretch ?? DEFAULT_MK2_PAD_PARAMS.timeStretch) / 100}
                    min={50}
                    max={150}
                    step={0.1}
                    isLightMode={isLightMode}
                    disabled={timeStretchDisabled}
                    onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, timeStretch: Math.round(v * 100) })}
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <DigitalStepper
                      label={t('pad.pitchSt')}
                      value={sample.mk2?.pitch ?? DEFAULT_MK2_PAD_PARAMS.pitch}
                      min={-12}
                      max={12}
                      isLightMode={isLightMode}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, pitch: v })}
                    />
                    <DigitalStepper
                      label={t('pad.fineCt')}
                      value={sample.mk2?.fine ?? DEFAULT_MK2_PAD_PARAMS.fine}
                      min={-100}
                      max={100}
                      isLightMode={isLightMode}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, fine: v })}
                    />
                  </div>
                </div>
                <div className={`rounded-lg border p-1 flex flex-col gap-1 ${isLightMode ? 'border-zinc-300' : 'border-neutral-800'}`}>
                  <div>
                    <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.bpmSync')}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onMk2Change(padNumber, {
                          ...DEFAULT_MK2_PAD_PARAMS,
                          ...sample.mk2,
                          bpmSync: !mk2BpmSync,
                        })
                      }
                      title={t('pad.bpmSyncTitle')}
                      className={`w-full h-6 flex items-center justify-center leading-none whitespace-nowrap rounded text-[10px] font-mono font-bold border cursor-pointer ${
                        mk2BpmSync
                          ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                          : isLightMode
                          ? 'bg-white border-zinc-300 text-zinc-400'
                          : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                      }`}
                    >
                      BPM SYNC {mk2BpmSync ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <DigitalStepper
                    label={t('pad.bpm')}
                    value={(sample.mk2?.bpm ?? DEFAULT_MK2_PAD_PARAMS.bpm) / 100}
                    min={40}
                    max={300}
                    step={1}
                    isLightMode={isLightMode}
                    onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, bpm: Math.round(v * 100) })}
                  />
                  <div>
                    <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.analysis')}</span>
                    <PadAnalysis
                      targetDevice={targetDevice}
                      padNumber={padNumber}
                      isLightMode={isLightMode}
                      bpmBusy={bpmBusy}
                      onDetectBpm={onDetectBpm}
                      onSetBpmFromLength={onSetBpmFromLength}
                      onScaleBpm={onScaleBpm}
                      bpmCandidates={bpmCandidates}
                      onPickBpm={onPickBpm}
                      compact
                    />
                  </div>
                </div>
                {timeStretchDisabled && (
                  <p className="col-span-full text-[9px] font-mono opacity-60 leading-snug text-center">
                    {t('pad.timeStretchHint')}
                  </p>
                )}
              </ParamGroup>

              <ParamGroup label={t('pad.group.envelope')} isLightMode={isLightMode} three>
                <DigitalStepper
                  label={t('pad.attack')}
                  value={sample.mk2?.attack ?? DEFAULT_MK2_PAD_PARAMS.attack}
                  min={0}
                  max={127}
                  isLightMode={isLightMode}
                  onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, attack: v })}
                />
                <DigitalStepper
                  label={t('pad.hold')}
                  value={sample.mk2?.hold ?? DEFAULT_MK2_PAD_PARAMS.hold}
                  min={1}
                  max={100}
                  isLightMode={isLightMode}
                  onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, hold: v })}
                />
                <DigitalStepper
                  label={t('pad.release')}
                  value={sample.mk2?.release ?? DEFAULT_MK2_PAD_PARAMS.release}
                  min={0}
                  max={127}
                  isLightMode={isLightMode}
                  onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, release: v })}
                />
              </ParamGroup>

              <div className={`rounded-lg border p-1 max-sm:border-0 max-sm:bg-transparent max-sm:p-0 ${isLightMode ? 'border-zinc-300 bg-white/50' : 'border-neutral-800 bg-black/10'}`}>
                <span className="block text-center text-[10px] font-mono font-bold text-amber-500 mb-1 max-sm:hidden">
                  {t('pad.group.performance')}
                </span>
                <div className="space-y-1">
                  <ParamGroup label={t('pad.group.crv')} isLightMode={isLightMode} three>
                    <LabeledSelect
                      label={t('pad.chromatic')}
                      value={sample.mk2?.chromaticMode ?? DEFAULT_MK2_PAD_PARAMS.chromaticMode}
                      options={MK2_CHROMATIC_OPTIONS}
                      isLightMode={isLightMode}
                      title={t('pad.chromaticTitle')}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, chromaticMode: v as 0 | 1 | 2 })}
                    />
                    <div>
                      <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.fixedVel')}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onMk2Change(padNumber, {
                            ...DEFAULT_MK2_PAD_PARAMS,
                            ...sample.mk2,
                            fixedVelocity: !(sample.mk2?.fixedVelocity ?? false),
                          })
                        }
                        title={t('pad.fixedVelTitle')}
                        className={`w-full h-6 flex items-center justify-center leading-none whitespace-nowrap rounded text-[10px] font-mono font-bold border cursor-pointer ${
                          (sample.mk2?.fixedVelocity ?? false)
                            ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                            : isLightMode
                            ? 'bg-white border-zinc-300 text-zinc-400'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                        }`}
                      >
                        FIXED VEL {(sample.mk2?.fixedVelocity ?? false) ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    <LabeledSelect
                      label={t('pad.roll')}
                      value={sample.mk2?.roll ?? DEFAULT_MK2_PAD_PARAMS.roll}
                      options={MK2_ROLL_OPTIONS}
                      dimWhenOff
                      isLightMode={isLightMode}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, roll: v })}
                    />
                  </ParamGroup>

                  <ParamGroup label={t('pad.group.groove')} isLightMode={isLightMode} three>
                    <LabeledSelect
                      label={t('pad.humanize')}
                      value={sample.mk2?.humanize ?? DEFAULT_MK2_PAD_PARAMS.humanize}
                      options={MK2_HUMANIZE_OPTIONS}
                      dimWhenOff
                      isLightMode={isLightMode}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, humanize: v })}
                    />
                    <DigitalStepper
                      label={t('pad.rate')}
                      value={sample.mk2?.rate ?? DEFAULT_MK2_PAD_PARAMS.rate}
                      min={1}
                      max={15}
                      isLightMode={isLightMode}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, rate: v })}
                    />
                    <LabeledSelect
                      label={t('pad.groove')}
                      value={sample.mk2?.groove ?? DEFAULT_MK2_PAD_PARAMS.groove}
                      options={MK2_GROOVE_OPTIONS}
                      dimWhenOff
                      isLightMode={isLightMode}
                      title={t('pad.grooveTitle')}
                      onChange={(v) => onMk2Change(padNumber, { ...DEFAULT_MK2_PAD_PARAMS, ...sample.mk2, groove: v })}
                    />
                  </ParamGroup>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SX/A Pad Params (digital) — only for SP-404 SX/A */}
        {targetDevice === 'SP-404_SX_A' && onSxChange && (
          <div
            className={`mb-3 p-2.5 rounded-xl border ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <span className="block text-[10px] font-mono font-bold text-amber-500 mb-1.5">
              {t('pad.section.sx')}
            </span>
            {(sample.sx?.tempoMode ?? 0) === 0 && (
              <p className="mb-1.5 text-[9px] font-mono leading-snug opacity-60">
                Stored only — the machine ignores this BPM while TEMPO MODE is Off.
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1 text-[11px] font-mono">
              <PhoneSection label={t('pad.group.level')} isLightMode={isLightMode}>
              <DigitalStepper
                label={t('pad.volume')}
                value={sample.sx?.volume ?? DEFAULT_SX_PAD_PARAMS.volume}
                min={0}
                max={127}
                isLightMode={isLightMode}
                onChange={(v) => onSxChange(padNumber, { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, volume: v })}
              />
              <DigitalStepper
                label={t('pad.tempo')}
                value={sample.sx?.tempo ?? DEFAULT_SX_PAD_PARAMS.tempo}
                min={40}
                max={200}
                step={0.5}
                isLightMode={isLightMode}
                format={(v) => `${v.toFixed(1)}`}
                onChange={(v) => onSxChange(padNumber, { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, tempo: v })}
              />
              <div className="max-sm:col-span-2">
                <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.tmode')}</span>
                <div className="flex gap-1">
                  {(['Off', 'Pattern', 'User'] as const).map((label, idx) => {
                    const active = (sample.sx?.tempoMode ?? 0) === idx;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => onSxChange(padNumber, { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, tempoMode: idx as 0 | 1 | 2 })}
                        className={`flex-1 py-1 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                            : isLightMode ? 'bg-white border-zinc-300 text-zinc-500' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                        }`}
                      >
                        {label === 'Pattern' ? 'Ptn' : label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {analysisRow}
              </PhoneSection>
              <PhoneSection label={t('pad.group.playback')} isLightMode={isLightMode}>
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
                const labels = { gate: 'GATE', loop: 'LOOP', reverse: 'REV' } as const;
                const own = sample.sx?.[key] ?? DEFAULT_SX_PAD_PARAMS[key];
                const forced = sxBank?.[key] === true;
                const on = forced || own;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    disabled={forced}
                    title={
                      forced
                        ? `Forced ON by the bank ${bank} switch (turn the bank switch off to edit the pad)`
                        : key === 'gate'
                        ? 'GATE — the sample stops as soon as the pad is released'
                        : key === 'loop'
                        ? 'LOOP — the sample repeats until the pad is pressed again'
                        : 'REVERSE — the sample plays backwards'
                    }
                    onClick={() => onSxChange(padNumber, { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, [key]: !own })}
                    className={`py-1 rounded text-[10px] font-mono font-bold border ${
                      forced
                        ? 'bg-amber-500/10 border-amber-500/60 text-amber-500 cursor-not-allowed'
                        : on
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500 cursor-pointer'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-500 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-500 cursor-pointer'
                    }`}
                  >
                    {labels[key]} {on ? 'ON' : 'OFF'}
                    {forced ? ' ·B' : ''}
                  </button>
                );
              })}
              {(['lofi'] as const).map((key) => {
                const on = sample.sx?.lofi ?? DEFAULT_SX_PAD_PARAMS.lofi;
                return (
                  <button
                    key={key}
                    type="button"
                    title={t('pad.lofiTitle')}
                    onClick={() => onSxChange(padNumber, { ...DEFAULT_SX_PAD_PARAMS, ...sample.sx, lofi: !on })}
                    className={`py-1 rounded text-[10px] font-mono font-bold border cursor-pointer ${
                      on
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                        : isLightMode ? 'bg-white border-zinc-300 text-zinc-500' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                    }`}
                  >
                    LOFI {on ? 'ON' : 'OFF'}
                  </button>
                );
              })}
              <div className="col-span-2 flex items-center justify-between px-2 py-1 rounded border border-dashed text-[9px] font-mono opacity-70">
                <span>{t('pad.stereoAuto')}</span>
                <span className="font-bold">{sample.channels === 2 ? 'ON' : 'OFF'}</span>
              </div>
            </PhoneSection>
            </div>
            <p className="mt-2 text-[9px] font-mono opacity-60 leading-snug max-sm:hidden">
              Written to PAD_INFO.BIN (bytes 16 volume, 17 LO-FI, 18 LOOP, 19 GATE, 20 REVERSE,
              21 WAVE format, 22 mono/stereo, 23 tempo mode, 24-31 tempo).{' '}
              <span className="text-amber-500">·B</span> = forced by the bank switch.
            </p>
          </div>
        )}

        {/* SP-404 OG Pad Params (digital) — only for SP-404 OG */}
        {targetDevice === 'SP-404_OG' && onOgChange && (
          <div
            className={`mb-3 p-2.5 rounded-xl border ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <span className="block text-[10px] font-mono font-bold text-amber-500 mb-1.5">
              {t('pad.section.og')}
            </span>
            {(sample.og?.tempoMode ?? 0) === 0 && (
              <p className="mb-1.5 text-[9px] font-mono leading-snug opacity-60">
                Stored only — the machine ignores this BPM while TEMPO MODE is Off.
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1 text-[11px] font-mono">
              <PhoneSection label={t('pad.group.level')} isLightMode={isLightMode}>
              <DigitalStepper
                label={t('pad.volume')}
                value={sample.og?.volume ?? DEFAULT_OG_PAD_PARAMS.volume}
                min={0}
                max={127}
                isLightMode={isLightMode}
                onChange={(v) => onOgChange(padNumber, { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, volume: v })}
              />
              <DigitalStepper
                label={t('pad.tempo')}
                value={sample.og?.tempo ?? DEFAULT_OG_PAD_PARAMS.tempo}
                min={40}
                max={200}
                step={0.5}
                isLightMode={isLightMode}
                format={(v) => `${v.toFixed(1)}`}
                onChange={(v) => onOgChange(padNumber, { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, tempo: v })}
              />
              <div className="max-sm:col-span-2">
                <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.tmode')}</span>
                <div className="flex gap-1">
                  {(['Off', 'Pattern', 'User'] as const).map((label, idx) => {
                    const active = (sample.og?.tempoMode ?? 0) === idx;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => onOgChange(padNumber, { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, tempoMode: idx as 0 | 1 | 2 })}
                        className={`flex-1 py-1 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                            : isLightMode ? 'bg-white border-zinc-300 text-zinc-500' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                        }`}
                      >
                        {label === 'Pattern' ? 'Ptn' : label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {analysisRow}
              </PhoneSection>
              <PhoneSection label={t('pad.group.playback')} isLightMode={isLightMode}>
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
                const labels = { gate: 'GATE', loop: 'LOOP', reverse: 'REVERSE' } as const;
                const own = sample.og?.[key] ?? DEFAULT_OG_PAD_PARAMS[key];
                const forced = ogBank?.[key] === true;
                const on = forced || own;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    disabled={forced}
                    title={
                      forced
                        ? `Forced ON by the bank ${bank} switch (turn the bank switch off to edit the pad)`
                        : key === 'reverse'
                        ? 'Byte 16 — plays the sample backwards (order validated on hardware 2026-10-23)'
                        : undefined
                    }
                    onClick={() => onOgChange(padNumber, { ...DEFAULT_OG_PAD_PARAMS, ...sample.og, [key]: !own })}
                    className={`py-1 rounded text-[10px] font-mono font-bold border ${
                      forced
                        ? 'bg-amber-500/10 border-amber-500/60 text-amber-500 cursor-not-allowed'
                        : on
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500 cursor-pointer'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-500 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-500 cursor-pointer'
                    }`}
                  >
                    {labels[key]} {on ? 'ON' : 'OFF'}
                    {forced ? ' ·B' : ''}
                  </button>
                );
              })}
              <div className="col-span-2 flex items-center justify-between px-2 py-1 rounded border border-dashed text-[9px] font-mono opacity-70">
                <span>{t('pad.stereoAuto')}</span>
                <span className="font-bold">{sample.channels === 2 ? 'ON' : 'OFF'}</span>
              </div>
            </PhoneSection>
            </div>
            <p className="mt-2 text-[9px] font-mono opacity-60 leading-snug max-sm:hidden">
              Written to WVCINFO0.SPD (bytes 13/14/15/16/17/18-22). GATE OFF + LOOP OFF =
              one-shot played to the end, like factory samples.{' '}
              <span className="text-amber-500">·B</span> = forced by the bank switch.
            </p>
          </div>
        )}

        {/* SP-555 Pad Params (digital) — only for SP-555 */}
        {targetDevice === 'SP-555' && onSp555Change && (
          <div
            className={`mb-3 p-2.5 rounded-xl border ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <span className="block text-[10px] font-mono font-bold text-amber-500 mb-1.5">
              {t('pad.section.sp555')}
            </span>
            {(sample.sp555?.tempoMode ?? 0) === 0 && (
              <p className="mb-1.5 text-[9px] font-mono leading-snug opacity-60">
                Stored only — the machine ignores this BPM while TEMPO MODE is Off.
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1 text-[11px] font-mono">
              <PhoneSection label={t('pad.group.level')} isLightMode={isLightMode}>
              <DigitalStepper
                label={t('pad.volume')}
                value={sample.sp555?.volume ?? DEFAULT_SP555_PAD_PARAMS.volume}
                min={0}
                max={127}
                isLightMode={isLightMode}
                onChange={(v) => onSp555Change(padNumber, { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, volume: v })}
              />
              <DigitalStepper
                label={t('pad.tempo')}
                value={sample.sp555?.tempo ?? DEFAULT_SP555_PAD_PARAMS.tempo}
                min={40}
                max={200}
                step={0.5}
                isLightMode={isLightMode}
                format={(v) => `${v.toFixed(1)}`}
                onChange={(v) => onSp555Change(padNumber, { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, tempo: v })}
              />
              <div className="max-sm:col-span-2">
                <span className="opacity-60 block text-[9px] font-mono mb-0.5 text-center">{t('pad.tmode')}</span>
                <div className="flex gap-1">
                  {(['Off', 'Pattern', 'User'] as const).map((label, idx) => {
                    const active = (sample.sp555?.tempoMode ?? 0) === idx;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => onSp555Change(padNumber, { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, tempoMode: idx as 0 | 1 | 2 })}
                        className={`flex-1 py-1 rounded text-[9px] font-mono font-bold border cursor-pointer ${
                          active
                            ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                            : isLightMode ? 'bg-white border-zinc-300 text-zinc-500' : 'bg-neutral-900 border-neutral-700 text-neutral-500'
                        }`}
                      >
                        {label === 'Pattern' ? 'Ptn' : label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {analysisRow}
              </PhoneSection>
              <PhoneSection label={t('pad.group.playback')} isLightMode={isLightMode}>
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
                const labels = { gate: 'GATE', loop: 'LOOP', reverse: 'REVERSE' } as const;
                const own = sample.sp555?.[key] ?? DEFAULT_SP555_PAD_PARAMS[key];
                const forced = sp555Bank?.[key] === true;
                const on = forced || own;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    disabled={forced}
                    title={
                      forced
                        ? `Forced ON by the bank ${bank} switch (turn the bank switch off to edit the pad)`
                        : undefined
                    }
                    onClick={() => onSp555Change(padNumber, { ...DEFAULT_SP555_PAD_PARAMS, ...sample.sp555, [key]: !own })}
                    className={`py-1 rounded text-[10px] font-mono font-bold border ${
                      forced
                        ? 'bg-amber-500/10 border-amber-500/60 text-amber-500 cursor-not-allowed'
                        : on
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500 cursor-pointer'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-500 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-500 cursor-pointer'
                    }`}
                  >
                    {labels[key]} {on ? 'ON' : 'OFF'}
                    {forced ? ' ·B' : ''}
                  </button>
                );
              })}
              <div className="col-span-3 max-sm:col-span-2 flex items-center justify-between px-2 py-1 rounded border border-dashed text-[9px] font-mono opacity-70">
                <span>{t('pad.loopPoints')}</span>
                <span className="font-bold">
                  {Math.round(sample.sp555?.loopStart ?? 0)} →{' '}
                  {sample.sp555?.loopEnd ? Math.round(sample.sp555.loopEnd) : 'END'}
                </span>
              </div>
              <div className="col-span-3 max-sm:col-span-2 flex items-center justify-between px-2 py-1 rounded border border-dashed text-[9px] font-mono opacity-70">
                <span>{t('pad.stereoAuto')}</span>
                <span className="font-bold">{sample.channels === 2 ? 'ON' : 'OFF'}</span>
              </div>
            </PhoneSection>
            </div>
            <p className="mt-2 text-[9px] font-mono opacity-60 leading-snug max-sm:hidden">
              Written to WVCINFO0.SPD (bytes 0-3 loop start, 4-7 loop end, 8-11 sample length,
              12-17 flags/volume, 18-22 tempo). The loop points imported from the card are
              preserved. <span className="text-amber-500">·B</span> = forced by the bank switch.
              LO-FI is a machine sampling grade: imported native LO-FI pads keep their flag,
              but the app does not create new LO-FI samples from 44.1 kHz audio.
            </p>
          </div>
        )}

        {/* SP-303 Pad Params — only for SP-303 */}
        {targetDevice === 'SP-303' && onSp303Change && (
          <div
            className={`mb-3 p-2.5 rounded-xl border ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <span className="block text-[10px] font-mono font-bold text-amber-500 mb-1.5">
              {t('pad.section.sp303')}
            </span>
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1 text-[11px] font-mono">
              <PhoneSection label={t('pad.group.level')} isLightMode={isLightMode} cols={1}>
              <DigitalStepper
                label={t('pad.volume')}
                value={sample.sp303?.volume ?? DEFAULT_SP303_PAD_PARAMS.volume}
                min={0}
                max={127}
                isLightMode={isLightMode}
                onChange={(v) => onSp303Change(padNumber, { ...DEFAULT_SP303_PAD_PARAMS, ...sample.sp303, volume: v })}
              />
              {analysisRow}
              </PhoneSection>
              <PhoneSection label={t('pad.group.playback')} isLightMode={isLightMode}>
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
                const labels = { gate: 'GATE', loop: 'LOOP', reverse: 'REVERSE' } as const;
                const own = sample.sp303?.[key] ?? DEFAULT_SP303_PAD_PARAMS[key];
                const forced = sp303Bank?.[key] === true;
                const on = forced || own;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    disabled={forced}
                    title={
                      forced
                        ? `Forced ON by the bank ${bank} switch (turn the bank switch off to edit the pad)`
                        : key === 'gate'
                        ? 'GATE — the sample stops as soon as the pad is released'
                        : key === 'loop'
                        ? 'LOOP — the sample repeats until the pad is pressed again'
                        : 'REVERSE — the sample plays backwards'
                    }
                    onClick={() => onSp303Change(padNumber, { ...DEFAULT_SP303_PAD_PARAMS, ...sample.sp303, [key]: !own })}
                    className={`py-1 rounded text-[10px] font-mono font-bold border ${
                      forced
                        ? 'bg-amber-500/10 border-amber-500/60 text-amber-500 cursor-not-allowed'
                        : on
                        ? 'bg-amber-500/20 border-amber-500 text-amber-500 cursor-pointer'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-500 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-500 cursor-pointer'
                    }`}
                  >
                    {labels[key]} {on ? 'ON' : 'OFF'}
                    {forced ? ' ·B' : ''}
                  </button>
                );
              })}
              <div className="col-span-2 flex items-center justify-between px-2 py-1 rounded border border-dashed text-[9px] font-mono opacity-70">
                <span>{t('pad.stereoAuto')}</span>
                <span className="font-bold">{sample.channels === 2 ? 'ON' : 'OFF'}</span>
              </div>
            </PhoneSection>
            </div>
            <p className="mt-2 text-[9px] font-mono opacity-60 leading-snug max-sm:hidden">
              Written to SMPINFO0.SP0 (bytes 0x23 volume, 0x25 GATE, 0x26 LOOP, 0x27 REVERSE).
              LOOP ON = loops from the start of the sample.{' '}
              <span className="text-amber-500">·B</span> = forced by the bank switch.
            </p>
          </div>
        )}

        </div>


      </div>
    </div>
  );
};
