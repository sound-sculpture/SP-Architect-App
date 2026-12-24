import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Scissors, X } from 'lucide-react';
import {
  ALL_BANK_IDS,
  BankId,
  DeviceId,
  PadSample,
  ProjectBanks,
} from '../types/sp404';
import { Waveform } from './Waveform';
import { audioEngine } from '../audio/audioEngine';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import {
  buildMonoEnvelope,
  ChopAutoMode,
  detectChopMarkers,
  markersToSlices,
  TransientSensitivity,
} from '../audio/chopDetect';

export interface ChopTarget {
  bank: BankId;
  pad: number;
}

interface EditChopModalProps {
  sample: PadSample;
  sourceBank: BankId;
  sourcePad: number;
  banks: ProjectBanks;
  targetDevice: DeviceId;
  isLightMode?: boolean;
  canSendToMk2?: boolean;
  onCreate: (
    slices: Array<{ start: number; end: number }>,
    targets: ChopTarget[],
    sendToMk2: boolean
  ) => void;
  onPreview: (start: number, end: number) => void;
  onStopPreview: () => void;
  onClose: () => void;
}

const fmt = (seconds: number) => {
  const safe = Math.max(0, seconds);
  return safe < 10 ? `${safe.toFixed(2)}s` : `${Math.floor(safe / 60)}:${(safe % 60).toFixed(1).padStart(4, '0')}`;
};

/**
 * Edit Chop / Auto Assign for the host-side project.
 *
 * Markers are in seconds and include 0 and the sample duration. The user can
 * accept an automatic proposal, then add/remove/drag markers before creating
 * the chops as pads. Destination is automatic (first free pads after the
 * source) or a chosen bank + starting pad.
 */
export const EditChopModal: React.FC<EditChopModalProps> = ({
  sample,
  sourceBank,
  sourcePad,
  banks,
  targetDevice,
  isLightMode = false,
  canSendToMk2 = false,
  onCreate,
  onPreview,
  onStopPreview,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref } = useModalA11y({ onClose, label: t('dialog.aria') });
  const duration = Math.max(0.001, sample.duration);
  const waveRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<ChopAutoMode>('time');
  const [divisions, setDivisions] = useState(8);
  const [level, setLevel] = useState(5);
  const [transient, setTransient] = useState<TransientSensitivity>('mid');
  const [destinationMode, setDestinationMode] = useState<'auto' | 'manual'>('auto');
  const [destBank, setDestBank] = useState<BankId>(sourceBank);
  const [destStart, setDestStart] = useState(Math.min(16, sourcePad + 1));
  const [sendToMk2, setSendToMk2] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [waveZoom, setWaveZoom] = useState(1);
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
  const zoomPeaks = useMemo(() => {
    if (!sample.audioBuffer) return sample.waveformPeaks;
    return audioEngine.extractWaveformPeaks(
      sample.audioBuffer,
      Math.min(8192, Math.max(1024, 1024 * waveZoom))
    );
  }, [sample.audioBuffer, sample.waveformPeaks, waveZoom]);

  const envelope = useMemo(() => {
    const buffer = sample.audioBuffer;
    if (!buffer) return new Float32Array(0);
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      channels.push(buffer.getChannelData(c));
    }
    return buildMonoEnvelope(channels, 256);
  }, [sample]);

  const [markers, setMarkers] = useState<number[]>(() =>
    detectChopMarkers(envelope, duration, 'time', 8)
  );

  // Auto Assign updates live when the mode or its value changes. Manual
  // markers stay untouched until the next mode/value change.
  useEffect(() => {
    const value: number | TransientSensitivity =
      mode === 'time' ? divisions : mode === 'level' ? level : transient;
    setMarkers(detectChopMarkers(envelope, duration, mode, value));
    setPreviewIndex(null);
  }, [mode, divisions, level, transient, envelope, duration]);

  const slices = useMemo(() => markersToSlices(markers, duration), [markers, duration]);

  // Keyboard audition: 1–9/0 preview slices, arrows move, space/enter plays
  // the selected slice. Ignore typing fields.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const previewAt = (index: number) => {
        if (index < 0 || index >= slices.length) return;
        setPreviewIndex(index);
        onPreview(slices[index].start, slices[index].end);
      };
      // Physical digit keys: works on AZERTY/QWERTY without requiring Shift.
      const digit = /^Digit([0-9])$/.exec(event.code);
      if (digit) {
        const n = Number(digit[1]);
        previewAt(n === 0 ? 9 : n - 1);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // 11–16: A–F (layout-aware key labels, independent of the number row).
      const letter = event.key.toLowerCase();
      if (/^[a-f]$/.test(letter) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        previewAt(10 + (letter.charCodeAt(0) - 97));
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'ArrowLeft') {
        previewAt(Math.max(0, (previewIndex ?? 0) - 1));
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'ArrowRight') {
        previewAt(Math.min(slices.length - 1, (previewIndex ?? -1) + 1));
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        previewAt(previewIndex ?? 0);
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // Capture phase: beat the global pad-grid shortcuts.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [slices, previewIndex, onPreview]);

  const autoTargets = useMemo(() => {
    const targets: ChopTarget[] = [];
    let bankIndex = ALL_BANK_IDS.indexOf(sourceBank);
    let startPad = sourcePad + 1;
    while (targets.length < slices.length && bankIndex < ALL_BANK_IDS.length) {
      const bank = ALL_BANK_IDS[bankIndex];
      for (let pad = startPad; pad <= 16 && targets.length < slices.length; pad++) {
        if (!banks[bank]?.[pad]) targets.push({ bank, pad });
      }
      bankIndex += 1;
      startPad = 1;
    }
    return targets;
  }, [banks, sourceBank, sourcePad, slices.length]);

  const manualTargets = useMemo(() => {
    const targets: ChopTarget[] = [];
    for (let pad = destStart; pad <= 16 && targets.length < slices.length; pad++) {
      if (!banks[destBank]?.[pad]) targets.push({ bank: destBank, pad });
    }
    return targets;
  }, [banks, destBank, destStart, slices.length]);

  const targets = destinationMode === 'auto' ? autoTargets : manualTargets;
  const enoughRoom = targets.length === slices.length && slices.length > 0;
  const freeInManual = useMemo(() => {
    let free = 0;
    for (let pad = destStart; pad <= 16; pad++) if (!banks[destBank]?.[pad]) free++;
    return free;
  }, [banks, destBank, destStart]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onStopPreview();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose, onStopPreview]);

  const addMarker = (event: React.MouseEvent) => {
    const rect = waveRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const time = ratio * duration;
    setMarkers((prev) => {
      if (prev.some((m) => Math.abs(m - time) < 0.01)) return prev;
      return [...prev, time].sort((a, b) => a - b);
    });
    setPreviewIndex(null);
  };

  const removeMarker = (index: number) => {
    if (index <= 0 || index >= markers.length - 1) return;
    setMarkers((prev) => prev.filter((_, i) => i !== index));
    setPreviewIndex(null);
  };

  const moveDrag = (event: React.PointerEvent) => {
    if (dragIndex === null) return;
    const rect = waveRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const time = ratio * duration;
    setMarkers((prev) => {
      if (dragIndex <= 0 || dragIndex >= prev.length - 1) return prev;
      const min = prev[dragIndex - 1] + 0.01;
      const max = prev[dragIndex + 1] - 0.01;
      return prev.map((m, i) =>
        i === dragIndex ? Math.max(min, Math.min(max, time)) : m
      );
    });
  };

  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100';
  const panel = isLightMode
    ? 'bg-white border-zinc-300'
    : 'bg-neutral-950 border-neutral-800';

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in cursor-pointer"
      role="dialog"
      aria-modal="true"
      aria-label={t('chop.title')}
    >
      <div
        ref={ref}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl p-4 sm:p-5 shadow-2xl border ${card}`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:bg-zinc-200' : 'text-neutral-400 hover:bg-neutral-800'
          }`}
          aria-label={t('common.close')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3 pr-8">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/60 flex items-center justify-center text-amber-500 shrink-0">
            <Scissors className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',sans-serif] font-bold text-base sm:text-lg text-amber-500">
              {t('chop.title')}
            </h3>
            <p className="text-[11px] font-mono opacity-70">
              {sample.name} · {sourceBank}{String(sourcePad).padStart(2, '0')} · {fmt(duration)}
            </p>
          </div>
        </div>

        {/* Waveform + markers */}
        <div className={`rounded-xl border p-2 ${panel}`}>
          <div className="flex items-center justify-end gap-1 mb-1 text-[9px] font-mono">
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
                onClick={() => setWaveZoom(value)}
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
          </div>
          <div className="overflow-x-auto" ref={waveScrollRef}>
          <div
            ref={waveRef}
            onClick={addMarker}
            onPointerMove={moveDrag}
            onPointerUp={() => setDragIndex(null)}
            onPointerCancel={() => setDragIndex(null)}
            className="relative select-none touch-none cursor-crosshair"
            style={{ width: `${waveZoom * 100}%` }}
            title={t('chop.waveHint')}
          >
            <Waveform
              peaks={sample.waveform}
              peakPairs={zoomPeaks}
              isPlaying={false}
              progress={0}
              isLightMode={isLightMode}
              className="h-40"
              gapClassName="gap-[1px]"
              barClassName="rounded-[1px]"
            />
            {slices.map((slice, index) => (
              <div
                key={`region-${index}`}
                className={`absolute inset-y-0 pointer-events-none border-l ${
                  index % 2 === 0
                    ? 'bg-amber-500/[0.06] border-amber-500/20'
                    : 'bg-cyan-500/[0.05] border-cyan-500/15'
                }`}
                style={{
                  left: `${(slice.start / duration) * 100}%`,
                  width: `${((slice.end - slice.start) / duration) * 100}%`,
                }}
              >
                <span className="absolute top-0.5 left-1 text-[8px] font-mono font-bold text-amber-500/70">
                  {index + 1}
                </span>
              </div>
            ))}
            {markers.map((marker, index) => {
              const ratio = Math.max(0, Math.min(1, marker / duration));
              const edge = index === 0 || index === markers.length - 1;
              return (
                <div
                  key={index}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (edge) return;
                    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
                    setDragIndex(index);
                  }}
                  onPointerMove={moveDrag}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    removeMarker(index);
                  }}
                  onClick={(event) => event.stopPropagation()}
                  className={`absolute top-0 bottom-0 w-[2px] ${
                    edge ? 'bg-cyan-400/80' : 'bg-amber-400 cursor-ew-resize'
                  }`}
                  style={{ left: `${ratio * 100}%` }}
                  title={edge ? fmt(marker) : t('chop.markerDrag', { time: fmt(marker) })}
                >
                  {!edge && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded bg-amber-500 px-1 text-[8px] font-mono font-bold text-black">
                      {index}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          </div>
          {waveZoom > 1 && (
            <p className="mt-1 text-[9px] font-mono opacity-60">{t('common.zoomHint')}</p>
          )}
          <div className="flex items-center justify-between mt-1.5 text-[9px] font-mono opacity-60">
            <span>0:00</span>
            <span>{t('chop.slicesInfo', { count: slices.length })}</span>
            <span>{fmt(duration)}</span>
          </div>
        </div>

        {/* Auto Assign controls */}
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => setMode('time')}
            className={`py-1.5 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
              mode === 'time'
                ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                : isLightMode
                ? 'bg-white border-zinc-300 text-zinc-600'
                : 'bg-neutral-900 border-neutral-700 text-neutral-400'
            }`}
          >
            {t('chop.mode.time')}
          </button>
          <button
            type="button"
            onClick={() => setMode('level')}
            className={`py-1.5 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
              mode === 'level'
                ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                : isLightMode
                ? 'bg-white border-zinc-300 text-zinc-600'
                : 'bg-neutral-900 border-neutral-700 text-neutral-400'
            }`}
          >
            {t('chop.mode.level')}
          </button>
          <button
            type="button"
            onClick={() => setMode('transient')}
            className={`py-1.5 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
              mode === 'transient'
                ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                : isLightMode
                ? 'bg-white border-zinc-300 text-zinc-600'
                : 'bg-neutral-900 border-neutral-700 text-neutral-400'
            }`}
          >
            {t('chop.mode.transient')}
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-black/10 dark:border-white/10 p-2">
          {mode === 'time' && (
            <>
              <span className="text-[10px] font-mono opacity-60">{t('chop.divisions')}</span>
              <input
                type="range"
                min={2}
                max={16}
                value={divisions}
                onChange={(e) => setDivisions(Number(e.target.value))}
                className="w-40 accent-amber-500"
              />
              <span className="text-[10px] font-mono font-bold text-amber-500">{divisions}</span>
            </>
          )}
          {mode === 'level' && (
            <>
              <span className="text-[10px] font-mono opacity-60">{t('chop.sensitivity')}</span>
              <input
                type="range"
                min={1}
                max={10}
                value={level}
                onChange={(e) => setLevel(Number(e.target.value))}
                className="w-40 accent-amber-500"
              />
              <span className="text-[10px] font-mono font-bold text-amber-500">{level}</span>
            </>
          )}
          {mode === 'transient' && (
            <div className="flex gap-1">
              {(['hard', 'mid', 'soft'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTransient(value)}
                  className={`px-2 py-1 rounded border text-[10px] font-mono font-bold cursor-pointer ${
                    transient === value
                      ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                      : isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-600'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-400'
                  }`}
                >
                  {value.toUpperCase()}
                </button>
              ))}
            </div>
          )}
          <span className="ml-auto text-[9px] font-mono opacity-60">
            {t('chop.markersLive')}
          </span>
          <button
            type="button"
            onClick={() => setMarkers([0, duration])}
            className={`px-2 py-1 rounded border text-[10px] font-mono cursor-pointer ${
              isLightMode ? 'border-zinc-300 text-zinc-600' : 'border-neutral-700 text-neutral-400'
            }`}
          >
            {t('chop.reset')}
          </button>
        </div>

        {/* Slice preview chips */}
        <div className="mt-2 flex flex-wrap gap-1">
          {slices.map((slice, index) => (
            <button
              key={index}
              type="button"
              onClick={() => {
                setPreviewIndex(index);
                onPreview(slice.start, slice.end);
              }}
              className={`px-2 py-1 rounded border text-[9px] font-mono cursor-pointer ${
                previewIndex === index
                  ? 'bg-cyan-500/20 border-cyan-500 text-cyan-500'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
              }`}
              title={t('chop.previewSlice', {
                index: index + 1,
                duration: fmt(slice.end - slice.start),
                key: index < 9 ? index + 1 : index === 9 ? 0 : String.fromCharCode(65 + index - 10),
              })}
            >
              <Play className="inline w-2.5 h-2.5 mr-0.5" />
              {index + 1}
            </button>
          ))}
          <button
            type="button"
            onClick={onStopPreview}
            className={`px-2 py-1 rounded border text-[9px] font-mono cursor-pointer ${
              isLightMode ? 'border-zinc-300 text-zinc-600' : 'border-neutral-700 text-neutral-400'
            }`}
          >
            {t('pad.stop')}
          </button>
        </div>
        <p className="mt-1 text-[9px] font-mono opacity-60">
          {t('chop.keysHint')}
        </p>

        {/* Destination */}
        <div className="mt-3 rounded-xl border border-black/10 dark:border-white/10 p-2.5">
  <span className="opacity-60 block text-[9px] font-mono mb-1">{t('chop.destination')}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDestinationMode('auto')}
              className={`px-2 py-1 rounded border text-[10px] font-mono font-bold cursor-pointer ${
                destinationMode === 'auto'
                  ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
              }`}
            >
              {t('chop.auto')}
            </button>
            <button
              type="button"
              onClick={() => setDestinationMode('manual')}
              className={`px-2 py-1 rounded border text-[10px] font-mono font-bold cursor-pointer ${
                destinationMode === 'manual'
                  ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
              }`}
            >
              {t('chop.choose')}
            </button>
            {destinationMode === 'manual' && (
              <>
                <label className="text-[10px] font-mono opacity-60">{t('chop.bank')}</label>
                <select
                  value={destBank}
                  onChange={(e) => setDestBank(e.target.value as BankId)}
                  className={`h-6 rounded px-1 text-[10px] font-mono border ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-800 border-neutral-700 text-amber-400'
                  }`}
                >
                  {ALL_BANK_IDS.map((bank) => (
                    <option key={bank} value={bank}>{bank}</option>
                  ))}
                </select>
                <label className="text-[10px] font-mono opacity-60">{t('chop.startPad')}</label>
                <select
                  value={destStart}
                  onChange={(e) => setDestStart(Number(e.target.value))}
                  className={`h-6 rounded px-1 text-[10px] font-mono border ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-800 border-neutral-700 text-amber-400'
                  }`}
                >
                  {Array.from({ length: 16 }, (_, i) => i + 1).map((pad) => (
                    <option key={pad} value={pad}>{pad}</option>
                  ))}
                </select>
                <span className="text-[9px] font-mono opacity-60">
                  {t('chop.freeFrom', { count: freeInManual })}
                </span>
              </>
            )}
          </div>
          <p className={`mt-1 text-[9px] font-mono ${enoughRoom ? 'opacity-60' : 'text-amber-500'}`}>
            {destinationMode === 'auto'
              ? t('chop.autoDesc', { code: `${sourceBank}${String(sourcePad).padStart(2, '0')}` })
              : t('chop.manualDesc', {
                  code: `${destBank}${String(destStart).padStart(2, '0')}`,
                  bank: destBank,
                })}{' '}
            {t('chop.slicesTo', { slices: slices.length, targets: targets.length })}
            {targets.length > 0 && `: ${targets.map((t) => `${t.bank}${String(t.pad).padStart(2, '0')}`).join(', ')}`}
          </p>
        </div>

        {canSendToMk2 && (
          <label className="mt-2 flex items-center gap-2 text-[10px] font-mono cursor-pointer">
            <input
              type="checkbox"
              checked={sendToMk2}
              onChange={(e) => setSendToMk2(e.target.checked)}
              className="accent-amber-500"
            />
            {t('chop.sendToMk2')}
          </label>
        )}

        <div className="flex gap-2 pt-3 mt-3 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={() => {
              onStopPreview();
              onClose();
            }}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] border-neutral-700 text-neutral-300'
            }`}
          >
            {t('chop.cancel')}
          </button>
          <button
            type="button"
            disabled={!enoughRoom}
            onClick={() => onCreate(slices, targets, sendToMk2)}
            className={`flex-[1.4] py-2 rounded-xl border text-xs font-mono font-bold ${
              enoughRoom
                ? 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-black cursor-pointer'
                : 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-not-allowed opacity-50'
            }`}
          >
            {t('chop.create', { count: slices.length })}
          </button>
        </div>
      </div>
    </div>
  );
};
