import React, { useRef, useState, useEffect } from 'react';
import { Play, Square, MoreVertical, UploadCloud, CheckSquare, Square as UncheckedSquare, ArrowLeftRight, GripVertical } from 'lucide-react';
import {
  BankId,
  DeviceId,
  DEVICE_PROFILES,
  PadSample,
  resolveMk2Params,
  resolveSxParams,
  resolveOgParams,
  resolveSp555Params,
  resolveSp303Params,
  MK2_MUTE_GROUP_COLORS,
  MK2_MUTE_GROUP_NAMES,
  MK2_BUS_NAMES,
  MK2_BUS_COLORS,
} from '../types/sp404';
import { useI18n } from '../i18n';
import { isIOSHost } from '../audio/platform';
import { IS_WINDOWS } from '../platform';
import { collectDroppedFiles, isImportableFile } from '../audio/importService';
import { Waveform } from './Waveform';
import { usePlayhead } from '../audio/usePlayhead';

interface PadItemProps {
  targetDevice?: DeviceId;
  bank: BankId;
  padNumber: number; // 1 to 16
  /** Visual grid position; differs from padNumber on SP-555. */
  displayIndex?: number;
  playbackTick?: number;
  /** iPhone: no length / channels / BPM line on the card. */
  compactInfo?: boolean;
  sample: PadSample | null;
  isPlaying: boolean;
  isEditMode: boolean;
  isSelected: boolean;
  shortcutKey: string;
  isLightMode: boolean;
  isFilteredOut?: boolean;
  /**
   * Export-level bank force (GATE / LOOP / REV switches). Shown as an outlined
   * badge so the force is visible on the pad without pretending the pad's own
   * setting changed (a tester could not tell the switches were engaged).
   */
  bankForce?: { gate?: boolean; loop?: boolean; reverse?: boolean };
  onPlay: (padNumber: number) => void;
  onStop: (padNumber: number) => void;
  /** Touch: long-press starts a move, the next tap is the destination. */
  onLongPress?: (padNumber: number) => void;
  moveMode?: boolean;
  onMoveTarget?: (padNumber: number) => void;
  isMoveSource?: boolean;
  onLoadFile: (padNumber: number, file: File) => void;
  onBatchDropOnPad: (files: File[], startingPad: number) => void;
  onToggleSelect: (padNumber: number) => void;
  onOpenDetails: (padNumber: number) => void;
  onDropMove: (sourceBank: BankId, sourcePad: number, targetBank: BankId, targetPad: number) => void;
  /** Start a native drag of this pad's sample to the Finder or a DAW. */
  onDragOut: (padNumber: number) => void;
}

export const PadItem: React.FC<PadItemProps> = ({
  targetDevice = 'SP-404_OG',
  bank,
  padNumber,
  displayIndex,
  playbackTick = 0,
  compactInfo = false,
  sample,
  isPlaying,
  isEditMode,
  isSelected,
  shortcutKey,
  isLightMode,
  isFilteredOut = false,
  bankForce,
  onPlay,
  onStop,
  onLongPress,
  moveMode = false,
  onMoveTarget,
  isMoveSource = false,
  onLoadFile,
  onBatchDropOnPad,
  onToggleSelect,
  onOpenDetails,
  onDropMove,
  onDragOut,
}) => {
  const { t } = useI18n();
  const hideInfo = compactInfo && isIOSHost();
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dragActionType, setDragActionType] = useState<'move' | 'swap' | 'files' | null>(null);
  // Playhead: local progress ticker while this pad plays (isolated re-renders).
  const [playProgress, setPlayProgress] = useState(0);
  // iPad/iPhone: read the engine position, exactly like the waveform bar and
  // Pad Options. The local timer started at 0 and drifted from the real audio
  // (start offset, load delay), so the two cursors never matched.
  const engineProgress = usePlayhead(
    isIOSHost() && sample ? `${bank}-${padNumber}` : null,
    isPlaying,
    sample?.duration ?? 0,
    playbackTick,
    true
  );
  useEffect(() => {
    if (!isPlaying || !sample || sample.duration <= 0) {
      setPlayProgress(0);
      return;
    }
    const start = Date.now();
    const tick = () => {
      const elapsed = (Date.now() - start) / 1000;
      setPlayProgress(Math.min(1, elapsed / sample.duration));
    };
    tick();
    const id = setInterval(tick, 100);
    return () => clearInterval(id);
  }, [isPlaying, sample, playbackTick]);
  // A reversed pad must read right-to-left: mirror the playhead position.
  const effectivePlayProgress = isIOSHost() ? engineProgress : playProgress;
  const reverseActive = (() => {
    if (!sample) return false;
    if (targetDevice === 'SP-404_MK2') return !!sample.mk2?.reverse;
    if (targetDevice === 'SP-404_SX_A') return !!sample.sx?.reverse;
    if (targetDevice === 'SP-404_OG') return !!sample.og?.reverse;
    if (targetDevice === 'SP-303') return !!sample.sp303?.reverse;
    if (targetDevice === 'SP-555') return !!sample.sp555?.reverse;
    return false;
  })();
  const shownProgress = reverseActive ? 1 - effectivePlayProgress : effectivePlayProgress;

  // Ghost click guard: a drop can be followed by a synthetic click that would
  // (de)select or play the pad right after a multi-file import.
  const lastDropAtRef = useRef<number>(0);
  // On touch, playback starts on pointerdown: waiting for `click` means waiting
  // for the finger to lift, which is felt as latency on iPad.
  const pointerHandledRef = useRef<number>(0);

  const activatePad = () => {
    if (moveMode) {
      onMoveTarget?.(padNumber);
      return;
    }
    if (isEditMode) {
      onToggleSelect(padNumber);
      return;
    }
    if (sample) {
      if (isPlaying) onStop(padNumber);
      else onPlay(padNumber);
    } else {
      fileInputRef.current?.click();
    }
  };

  const longPressTimerRef = useRef<number | null>(null);
  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  /** Gate = sound only while the pad is held (hardware behaviour). */
  const gateOn = (() => {
    if (!sample) return false;
    if (bankForce?.gate) return true;
    if (targetDevice === 'SP-404_MK2') return !!sample.mk2?.gate;
    if (targetDevice === 'SP-404_SX_A') return !!sample.sx?.gate;
    if (targetDevice === 'SP-404_OG') return !!sample.og?.gate;
    if (targetDevice === 'SP-303') return !!sample.sp303?.gate;
    if (targetDevice === 'SP-555') return !!sample.sp555?.gate;
    return false;
  })();

  const releaseGate = (e: React.PointerEvent) => {
    cancelLongPress();
    if (e.pointerType === 'mouse') return;
    // Edit mode taps select; everything else (including a long-press that
    // started a move) must release a gated pad.
    if (isEditMode) return;
    if (gateOn) onStop(padNumber);
  };

  const handlePadPointerDown = (e: React.PointerEvent) => {
    // Mouse keeps the click semantics (toggle, drag, selection); touch and pen
    // start the sound immediately, like the hardware.
    if (e.pointerType === 'mouse') return;
    if (isEditMode) return;
    if (!sample) return;
    if ((e.target as HTMLElement).closest('.pad-action-btn')) return;
    if (Date.now() - lastDropAtRef.current < 400) return;
    pointerHandledRef.current = Date.now();
    // Long-press starts a move instead of playing; the tap is suppressed if it
    // fires. A normal tap keeps the immediate playback above.
    if (onLongPress && sample && !gateOn) {
      cancelLongPress();
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        pointerHandledRef.current = Date.now();
        onLongPress(padNumber);
      }, 420);
    }
    activatePad();
  };

  const handlePadClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.pad-action-btn')) {
      return;
    }
    if (Date.now() - lastDropAtRef.current < 400) {
      return;
    }
    // The click that follows a touch pointerdown must not toggle again.
    if (Date.now() - pointerHandledRef.current < 700) {
      return;
    }
    activatePad();
  };

  const handlePadKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // Do not hijack Enter on the small action buttons inside the pad.
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      activatePad();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      if (files.length === 1) {
        onLoadFile(padNumber, files[0]);
      } else {
        onBatchDropOnPad(Array.from(files), padNumber);
      }
    }
    e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    setIsDragOver(true);

    if (e.dataTransfer.types.includes('Files')) {
      setDragActionType('files');
    } else {
      setDragActionType(sample ? 'swap' : 'move');
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    setDragActionType(null);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    setDragActionType(null);
    lastDropAtRef.current = Date.now();

    const dragData = e.dataTransfer.getData('application/sp404-pad');
    if (dragData) {
      try {
        const { sourceBank, sourcePad } = JSON.parse(dragData);
        if (sourceBank && sourcePad) {
          onDropMove(sourceBank, sourcePad, bank, padNumber);
          return;
        }
      } catch {
        // Fallback
      }
    }

    const collected = await collectDroppedFiles(e.dataTransfer);
    if (collected.length === 0) return;
    const filesArray = collected.filter(isImportableFile);
    if (filesArray.length === 0) return;
    // Route by RAW drop count: a multi-file drop always takes the batch path
    // (single-file load stays exclusive to true single drops).
    if (collected.length === 1) {
      onLoadFile(padNumber, filesArray[0]);
    } else {
      onBatchDropOnPad(filesArray, padNumber);
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    if (isEditMode || !sample) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData(
      'application/sp404-pad',
      JSON.stringify({ sourceBank: bank, sourcePad: padNumber })
    );
    e.dataTransfer.effectAllowed = 'move';
  };

  // Badges describe what is stored on the pad itself. The bank GATE / LOOP /
  // REVERSE switches are an export-level force layer shown in the edit bar, so
  // they must not paint a badge on every pad of the bank.
  const paramBadges = (() => {
    if (!sample) return [] as { label: string; title: string; className: string }[];
    const badges: { label: string; title: string; className: string }[] = [];
    const push = (label: string, title: string, className: string) =>
      badges.push({ label, title, className });
    const tone = (kind: 'gate' | 'loop' | 'reverse' | 'lofi') => {
      const dark = {
        gate: 'text-emerald-300 border-emerald-400/70 bg-emerald-950/80',
        loop: 'text-cyan-300 border-cyan-400/70 bg-cyan-950/80',
        reverse: 'text-red-300 border-red-400/70 bg-red-950/80',
        lofi: 'text-amber-300 border-amber-400/70 bg-amber-950/80',
      };
      const light = {
        gate: 'text-emerald-800 border-emerald-600 bg-emerald-100',
        loop: 'text-cyan-800 border-cyan-600 bg-cyan-100',
        reverse: 'text-red-800 border-red-600 bg-red-100',
        lofi: 'text-amber-800 border-amber-600 bg-amber-100',
      };
      return (isLightMode ? light : dark)[kind];
    };
    // Bank switches are an export layer: dashed outline, same letter.
    const forcedTone = (kind: 'gate' | 'loop' | 'reverse') => {
      const dark = {
        gate: 'text-emerald-200/80 border-emerald-300/50 border-dashed bg-transparent',
        loop: 'text-cyan-200/80 border-cyan-300/50 border-dashed bg-transparent',
        reverse: 'text-red-200/80 border-red-300/50 border-dashed bg-transparent',
      };
      const light = {
        gate: 'text-emerald-700 border-emerald-500/60 border-dashed bg-transparent',
        loop: 'text-cyan-700 border-cyan-500/60 border-dashed bg-transparent',
        reverse: 'text-red-700 border-red-500/60 border-dashed bg-transparent',
      };
      return (isLightMode ? light : dark)[kind];
    };

    if (targetDevice === 'SP-404_MK2') {
      const p = resolveMk2Params(sample.mk2, undefined);
      if (p.gate) push('G', 'GATE ON', tone('gate'));
      if (p.loop) push('L', 'LOOP ON', tone('loop'));
      if (p.reverse) push('R', 'REVERSE ON', tone('reverse'));
    } else if (targetDevice === 'SP-404_SX_A') {
      const p = resolveSxParams(sample.sx);
      if (p.lofi) push('LF', 'LO-FI ON', tone('lofi'));
      if (p.gate) push('G', 'GATE ON', tone('gate'));
      if (p.loop) push('L', 'LOOP ON', tone('loop'));
      if (p.reverse) push('R', 'REVERSE ON', tone('reverse'));
    } else if (targetDevice === 'SP-404_OG') {
      const p = resolveOgParams(sample.og);
      if (p.lofi) push('LF', 'LO-FI ON', tone('lofi'));
      if (p.gate) push('G', 'GATE ON', tone('gate'));
      if (p.loop) push('L', 'LOOP ON', tone('loop'));
      if (p.reverse) push('R', 'REVERSE ON', tone('reverse'));
    } else if (targetDevice === 'SP-555') {
      const p = resolveSp555Params(sample.sp555);
      if (p.lofi) push('LF', 'LO-FI ON', tone('lofi'));
      if (p.gate) push('G', 'GATE ON', tone('gate'));
      if (p.loop) push('L', 'LOOP ON', tone('loop'));
      if (p.reverse) push('R', 'REVERSE ON', tone('reverse'));
    } else if (targetDevice === 'SP-303') {
      const p = resolveSp303Params(sample.sp303);
      if (p.gate) push('G', 'GATE ON', tone('gate'));
      if (p.loop) push('L', 'LOOP ON', tone('loop'));
      if (p.reverse) push('R', 'REVERSE ON', tone('reverse'));
    }

    // Export-level forces: only shown when the pad itself would not carry the
    // flag, so the badge means "the bank switch will add it on export".
    if (bankForce?.gate && !badges.some((b) => b.label === 'G')) {
      push('G', 'GATE will be forced ON by the bank switch at export', forcedTone('gate'));
    }
    if (bankForce?.loop && !badges.some((b) => b.label === 'L')) {
      push('L', 'LOOP will be forced ON by the bank switch at export', forcedTone('loop'));
    }
    if (bankForce?.reverse && !badges.some((b) => b.label === 'R')) {
      push('R', 'REVERSE will be forced ON by the bank switch at export', forcedTone('reverse'));
    }
    return badges;
  })();
  const paramSummary = paramBadges.map((badge) => badge.title).join(', ');

  // Per-pad tempo, whichever module stores it (MK2, SX/A, OG and 555 all keep
  // a BPM in their pad table; the 303 does not).
  const padBpm = (() => {
    if (!sample) return 0;
    switch (targetDevice) {
      case 'SP-404_MK2': return (sample.mk2?.bpm ?? 0) / 100;
      case 'SP-404_SX_A': return sample.sx?.tempo ?? 0;
      case 'SP-555': return sample.sp555?.tempo ?? 0;
      case 'SP-404_OG': return sample.og?.tempo ?? 0;
      default: return 0;
    }
  })();

  return (
    <div
      draggable={!isEditMode && !!sample}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={handlePadClick}
      onPointerDown={handlePadPointerDown}
      onPointerUp={releaseGate}
      onPointerCancel={releaseGate}
      onPointerLeave={releaseGate}
      onKeyDown={handlePadKeyDown}
      role="button"
      tabIndex={0}
      aria-label={`${bank}${String(padNumber).padStart(2, '0')} — ${
        sample ? sample.name : 'empty'
      }${isPlaying ? ', playing' : ''}${isEditMode && isSelected ? ', selected' : ''}${
        paramSummary ? `, ${paramSummary}` : ''
      }`}
      aria-pressed={sample ? isPlaying : undefined}
      data-pad-index={displayIndex ?? padNumber - 1}
      data-pad-state={isPlaying ? 'playing' : isSelected ? 'selected' : sample ? 'loaded' : 'empty'}
      data-filtered-out={isFilteredOut ? 'true' : undefined}
      className={`sp-pad-item group relative rounded-xl transition-all duration-100 select-none cursor-pointer touch-manipulation flex flex-col justify-between overflow-hidden p-1 sm:p-2 w-full h-full min-h-0 ${
        isDragOver
          ? 'ring-2 ring-amber-400 bg-amber-500/20 scale-[1.01] shadow-lg z-20'
          : isPlaying
          ? 'bg-gradient-to-b from-amber-500/35 via-amber-600/20 to-neutral-900 border-2 border-amber-400 shadow-[0_0_18px_rgba(245,158,11,0.7)] scale-[0.99]'
          : sample
          ? isSelected
            ? isLightMode
              ? 'bg-[#fff8e4] ring-2 ring-[var(--dev-accent)] shadow-[0_6px_18px_rgba(224,138,18,0.18)]'
              : 'bg-[#292c31] border-2 border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.35)]'
            : isLightMode
            ? 'bg-[#fdf8ee] hover:bg-[#fffdf7] border-0 shadow-[0_1px_2px_rgba(40,30,10,0.06),0_6px_16px_rgba(40,30,10,0.08)]'
            : 'bg-[#24272c] hover:bg-[#2b2f35] border border-[#353940] hover:border-amber-500/70 shadow-sm'
          : isSelected
          ? 'bg-amber-500/10 border-2 border-amber-500'
          : isLightMode
          ? 'bg-white/40 hover:bg-white/70 border border-dashed border-zinc-300'
          : 'bg-[#181a1d] hover:bg-[#202226] border border-[#26282e] shadow-inner'
      } ${isFilteredOut ? 'opacity-20 grayscale saturate-50' : ''}`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".wav,.mp3,.aif,.aiff,.aifc,.ogg,.flac,.m4a,.sp0,.zip"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Top Bevel Highlight */}
      <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-white/20 via-white/10 to-transparent pointer-events-none" />

      {/* Drag Overlay */}
      {isDragOver && (
        <div className="absolute inset-0 bg-amber-950/85 backdrop-blur-xs flex flex-col items-center justify-center text-amber-300 font-mono font-bold text-[10px] p-1 z-30 pointer-events-none">
          {dragActionType === 'swap' ? (
            <>
              <ArrowLeftRight className="w-5 h-5 mb-0.5 text-amber-400 animate-pulse" />
              <span>SWAP PADS</span>
            </>
          ) : dragActionType === 'files' ? (
            <>
              <UploadCloud className="w-5 h-5 mb-0.5 text-amber-400 animate-bounce" />
              <span>DROP FILE(S)</span>
            </>
          ) : (
            <>
              <ArrowLeftRight className="w-5 h-5 mb-0.5 text-amber-400" />
              <span>MOVE HERE</span>
            </>
          )}
        </div>
      )}

      {/* Top row */}
      <div className="flex items-center justify-between w-full gap-1 z-10">
        <div className="flex items-center gap-1 sm:gap-1.5">
          <span
            className={`font-['Chakra_Petch',_sans-serif] font-bold text-xs sm:text-sm leading-none px-1.5 py-0.5 rounded ${
              sample
                ? 'bg-amber-500/20 text-amber-500 border border-amber-500/40'
                : isLightMode
                ? 'bg-zinc-300 text-zinc-700 border border-zinc-400'
                : 'bg-[#2b2e34] text-neutral-400 border border-[#3b3f47]'
            }`}
          >
            {padNumber}
          </span>

        </div>

        <div className="flex items-center gap-1">
          {isEditMode ? (
            <button
              type="button"
              className="pad-action-btn p-0.5 text-amber-500 hover:text-amber-400 cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                // A file drop can synthesize a click at the drop point; never
                // turn that into a selection toggle.
                if (Date.now() - lastDropAtRef.current < 400) return;
                onToggleSelect(padNumber);
              }}
            >
              {isSelected ? (
                <CheckSquare className="w-4 h-4 text-amber-500 fill-amber-500/20" />
              ) : (
                <UncheckedSquare className="w-4 h-4 opacity-60 hover:opacity-100" />
              )}
            </button>
          ) : (
            <>
              <span
                className={`hidden lg:inline-block text-[9px] font-mono px-1 py-0.2 rounded border ${
                  isLightMode
                    ? 'bg-zinc-200 border-zinc-300 text-zinc-600'
                    : 'bg-[#181a1d] border-[#2c2f35] text-neutral-400'
                }`}
              >
                [{shortcutKey}]
              </span>

              {sample && (
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDragOut(padNumber);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  title={t('pad.dragOutTitle')}
                  aria-label={t('pad.dragOutTitle')}
                  className={`pad-action-btn p-0.5 rounded transition-colors cursor-grab ${
                    isLightMode
                      ? 'text-zinc-500 hover:text-amber-600 hover:bg-zinc-200'
                      : 'text-neutral-500 hover:text-amber-400 hover:bg-neutral-800'
                  }`}
                >
                  <GripVertical className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                title={sample ? 'Pad Options' : 'Load sample onto this pad'}
                onClick={(e) => {
                  e.stopPropagation();
                  // Dropping a file right over the small action button must
                  // load the sample, not open Pad Options.
                  if (Date.now() - lastDropAtRef.current < 400) return;
                  if (sample) {
                    onOpenDetails(padNumber);
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
                className={`pad-action-btn p-0.5 rounded transition-colors ${
                  isLightMode
                    ? 'text-zinc-600 hover:text-amber-600 hover:bg-zinc-200'
                    : 'text-neutral-400 hover:text-amber-400 hover:bg-neutral-800'
                }`}
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Per-module playback flags: GATE / LOOP / REVERSE / LO-FI. */}
      {sample && paramBadges.length > 0 && (
        <span
          className="absolute bottom-1 left-1 z-20 flex items-center gap-0.5 pointer-events-none"
          aria-label={paramSummary}
        >
          {paramBadges.map((badge) => (
            <span
              key={badge.label}
              title={badge.title}
              className={`px-1 py-0.5 rounded-sm border text-[8px] font-mono font-extrabold leading-none shadow-sm ${badge.className}`}
            >
              {badge.label}
            </span>
          ))}
        </span>
      )}

      {/* MK2 bus + mute/link badges. Kept out of the top row so the pad
          number and action button never overflow on narrow cards. */}
      {sample && (padBpm > 0 || targetDevice === 'SP-404_MK2') && (() => {
        const bus = sample.mk2?.bus ?? 1;
        const mute = sample.mk2?.muteGroup ?? 0;
        const link = sample.mk2?.linkGroup ?? 0;
        return (
          <span
            className={`absolute bottom-1 right-1 z-20 flex items-center gap-0.5 rounded-md px-0.5 py-0.5 border ${
              isLightMode
                ? 'bg-white/80 border-zinc-300/80'
                : 'bg-black/45 border-white/10'
            }`}
            aria-label={`MK2 bus ${MK2_BUS_NAMES[bus]}${mute ? `, mute group ${MK2_MUTE_GROUP_NAMES[Math.min(mute, 10)]}` : ''}${link ? `, link group ${MK2_MUTE_GROUP_NAMES[Math.min(link, 10)]}` : ''}`}
          >


            <span
              title={`Effect bus: ${MK2_BUS_NAMES[bus]}`}
              className="w-2 h-2 rounded-full border border-black/30 shrink-0"
              style={{ backgroundColor: MK2_BUS_COLORS[bus] }}
            />
            {mute > 0 && (
              <span
                title={`Mute group ${MK2_MUTE_GROUP_NAMES[Math.min(mute, 10)]}`}
                className="w-3 h-3 rounded-full flex items-center justify-center text-[7px] font-mono font-bold shrink-0"
                style={{
                  backgroundColor: MK2_MUTE_GROUP_COLORS[Math.min(mute, 10)],
                  color: '#fff',
                  textShadow: '0 0 2px #000',
                }}
              >
                M
              </span>
            )}
            {link > 0 && (
              <span
                title={`Link group ${MK2_MUTE_GROUP_NAMES[Math.min(link, 10)]}`}
                className="w-3 h-3 rounded-full flex items-center justify-center text-[7px] font-mono font-bold shrink-0"
                style={{
                  backgroundColor: MK2_MUTE_GROUP_COLORS[Math.min(link, 10)],
                  color: '#fff',
                  textShadow: '0 0 2px #000',
                }}
              >
                L
              </span>
            )}
          </span>
        );
      })()}

      {/* Middle: Sample Name */}
      <div className="my-auto py-0.5 z-10 overflow-hidden">
        {sample ? (
          IS_WINDOWS ? (
            /* Windows keeps the same pad proportions but the rows are shorter:
               name and metadata share one line so nothing is pushed out. */
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`truncate min-w-0 text-xs font-semibold tracking-tight font-sans ${
                  isLightMode ? 'text-zinc-900' : 'text-neutral-100'
                }`}
              >
                {sample.name}
              </span>
              <span className={`flex items-center gap-1 shrink-0 text-[8.5px] font-mono leading-none ${
                isLightMode ? 'opacity-100' : 'opacity-80'
              }`}>
                <span className="text-amber-500 font-semibold">
                  {sample.duration < 10
                    ? `${sample.duration.toFixed(2)}s`
                    : `${Math.floor(sample.duration / 60)}:${(sample.duration % 60)
                        .toFixed(0)
                        .padStart(2, '0')}s`}
                </span>
                <span>•</span>
                <span className={sample.channels === 2 ? (isLightMode ? 'text-cyan-700 font-medium' : 'text-cyan-400 font-medium') : ''}>
                  {sample.channels === 2 ? 'STEREO' : 'MONO'}
                </span>
                {padBpm > 0 && (
                  <>
                    <span>•</span>
                    <span className={isLightMode ? 'text-amber-700 font-medium' : 'text-amber-400 font-medium'}>
                      {padBpm.toFixed(1)} BPM
                    </span>
                  </>
                )}
              </span>
            </div>
          ) : (
            <div>
              <div
                className={`text-xs sm:text-sm font-semibold truncate tracking-tight font-sans ${
                  isLightMode ? 'text-zinc-900' : 'text-neutral-100'
                }`}
              >
                {sample.name}
              </div>
              <div className={`flex items-center flex-wrap gap-x-1.5 gap-y-0.5 mt-0.5 text-[9px] sm:text-[10px] font-mono leading-none ${
                isLightMode ? 'opacity-100' : 'opacity-80'
              } ${hideInfo ? 'hidden' : ''}`}>
                <span className="text-amber-500 font-semibold">
                  {sample.duration < 10
                    ? `${sample.duration.toFixed(2)}s`
                    : `${Math.floor(sample.duration / 60)}:${(sample.duration % 60)
                        .toFixed(0)
                        .padStart(2, '0')}s`}
                </span>
                <span>•</span>
                <span className={sample.channels === 2 ? (isLightMode ? 'text-cyan-700 font-medium' : 'text-cyan-400 font-medium') : ''}>
                  {sample.channels === 2 ? 'STEREO' : 'MONO'}
                </span>
                {padBpm > 0 && (
                  <>
                    <span className="max-sm:hidden">•</span>
                    <span
                      title={t('pad.bpmHint')}
                      className={`max-sm:basis-full ${isLightMode ? 'text-amber-700 font-medium' : 'text-amber-400 font-medium'}`}
                    >
                      {padBpm.toFixed(1)} BPM
                    </span>
                  </>
                )}
              </div>
            </div>
          )
        ) : (
          <div className={`flex flex-col items-center justify-center text-center opacity-40 group-hover:opacity-100 transition-opacity py-1 ${
            hideInfo ? 'hidden' : ''
          }`}>
            <UploadCloud className="w-4 h-4 mb-0.5 stroke-1 text-amber-500/80" />
            <span className="text-[10px] font-mono font-medium leading-none">EMPTY</span>
            <span className="text-[8px] opacity-70 hidden sm:inline mt-0.5">
              Click or drop
            </span>
          </div>
        )}
      </div>

      {/* Bottom: Waveform & Play button */}
      <div className="z-10 flex items-end justify-between gap-1.5 pt-0.5 border-t border-black/10 dark:border-white/10 max-sm:hidden">
        {sample ? (
          (sample.waveformPeaks?.length ?? 0) >= 8 || (sample.waveform?.length ?? 0) > 0 ? (
            <Waveform
              peaks={sample.waveform}
              peakPairs={sample.waveformPeaks}
              isPlaying={isPlaying}
              progress={shownProgress}
              isLightMode={isLightMode}
              className="flex-1 h-6 sm:h-7 max-sm:h-5"
              gapClassName="gap-[1px]"
              barClassName="rounded-[1px]"
              playheadClassName="w-[2px]"
            />
          ) : (
            // Option A: no fake/flat waveform before the sample is read.
            <span
              title={t('pad.waveformHint')}
              className={`flex-1 h-6 sm:h-7 flex items-center justify-center text-[7px] sm:text-[8px] font-mono tracking-[0.12em] truncate ${
                isLightMode ? 'text-zinc-400' : 'text-neutral-600'
              }`}
            >
              PLAY TO LOAD
            </span>
          )
        ) : null}
      </div>

      {isPlaying && (
        <div className="absolute inset-0 bg-amber-500/15 pointer-events-none animate-pulse" />
      )}
    </div>
  );
};
