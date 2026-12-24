import React from 'react';
import { DeviceId } from '../types/sp404';
import { useI18n } from '../i18n';

/**
 * Compact analysis strip shared by every module. It lives next to the tempo
 * field instead of in its own box, so DETECT BPM / BPM ST/END / key detection
 * are found where the user expects them. SP-303 has no tempo: only key
 * detection is shown there.
 */
export interface PadAnalysisProps {
  targetDevice: DeviceId;
  padNumber: number;
  isLightMode?: boolean;
  bpmBusy?: boolean;
  onDetectBpm?: (padNumber: number) => void;
  onSetBpmFromLength?: (padNumber: number) => void;
  onScaleBpm?: (padNumber: number, factor: number) => void;
  bpmCandidates?: number[];
  onPickBpm?: (padNumber: number, bpm: number) => void;
  keyBusy?: boolean;
  onDetectKey?: (padNumber: number) => void;
  detectedKey?: string;
  /** Hide the ANALYSIS caption and keep the buttons on a single line. */
  compact?: boolean;
  /**
   * Split the controls into two columns so the buttons line up with the
   * LEVEL/PITCH row above: DETECT BPM + BPM ST/END on the left, ÷2 + ×2 on
   * the right.
   */
  split?: boolean;
}

export const PadAnalysis: React.FC<PadAnalysisProps> = ({
  targetDevice,
  padNumber,
  isLightMode = false,
  bpmBusy,
  onDetectBpm,
  onSetBpmFromLength,
  onScaleBpm,
  bpmCandidates,
  onPickBpm,
  keyBusy,
  onDetectKey,
  detectedKey,
  compact = false,
  split = false,
}) => {
  const { t } = useI18n();
  const hasTempo = targetDevice !== 'SP-303';
  const showTempo = hasTempo && !!onDetectBpm;
  const showKey = !!onDetectKey;
  if (!showTempo && !showKey) return null;

  const h = compact ? 'h-6' : 'h-5';
  const neutral = `${h} px-1.5 inline-flex items-center justify-center leading-none whitespace-nowrap rounded text-[9px] font-mono font-bold border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-wait ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
      : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
  }`;
  const tempo = `${h} px-1.5 inline-flex items-center justify-center leading-none whitespace-nowrap rounded text-[9px] font-mono font-bold border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-wait ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
      : 'bg-neutral-900 border-neutral-700 text-amber-400 hover:bg-neutral-800'
  }`;
  const small = `${h} px-1.5 inline-flex items-center justify-center leading-none whitespace-nowrap rounded text-[9px] font-mono font-bold border cursor-pointer transition-colors ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
      : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
  }`;
  const candidate = `${h} px-1.5 inline-flex items-center justify-center leading-none whitespace-nowrap rounded text-[9px] font-mono border cursor-pointer transition-colors ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
      : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
  }`;
  const key = `${h} px-1.5 inline-flex items-center justify-center leading-none whitespace-nowrap rounded text-[9px] font-mono font-bold border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-wait ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
      : 'bg-neutral-900 border-neutral-700 text-cyan-400 hover:bg-neutral-800'
  }`;

  const detectBpmButton = showTempo ? (
    <button
      type="button"
      onClick={() => onDetectBpm!(padNumber)}
      disabled={bpmBusy}
      title={t('analysis.detectBpmTitle')}
      className={tempo}
    >
      {bpmBusy ? 'BPM…' : t('analysis.detectBpm')}
    </button>
  ) : null;

  const fromLengthButton = showTempo && onSetBpmFromLength ? (
    <button
      type="button"
      onClick={() => onSetBpmFromLength(padNumber)}
      title={t('analysis.bpmStEndTitle')}
      className={neutral}
    >
      {t('analysis.bpmStEnd')}
    </button>
  ) : null;

  const scaleButtons = showTempo && onScaleBpm ? (
    <>
      <button
        type="button"
        onClick={() => onScaleBpm(padNumber, 0.5)}
        title={t('analysis.halve')}
        className={small}
      >
        ÷2
      </button>
      <button
        type="button"
        onClick={() => onScaleBpm(padNumber, 2)}
        title={t('analysis.double')}
        className={small}
      >
        ×2
      </button>
    </>
  ) : null;

  const candidateButtons =
    showTempo && bpmCandidates && bpmCandidates.length > 1 && onPickBpm ? (
      <span className="flex items-center gap-1">
        <span
          className={`text-[8px] font-mono ${
            isLightMode ? 'text-zinc-500' : 'text-neutral-500'
          }`}
        >
          {t('analysis.others')}
        </span>
        {bpmCandidates.slice(1).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => onPickBpm(padNumber, value)}
            className={candidate}
          >
            {value.toFixed(1)}
          </button>
        ))}
      </span>
    ) : null;

  const keyButton = showKey ? (
    <button
      type="button"
      onClick={() => onDetectKey!(padNumber)}
      disabled={keyBusy}
      title={t('pad.keyTitle')}
      className={key}
    >
      {keyBusy ? 'KEY…' : 'DETECT KEY'}
    </button>
  ) : null;

  const keyLabel = detectedKey ? (
    <span
      className={`text-[9px] font-mono ${
        isLightMode ? 'text-zinc-600' : 'text-neutral-400'
      }`}
    >
      {detectedKey}
    </span>
  ) : null;

  if (split) {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {detectBpmButton}
          {fromLengthButton}
          {keyButton}
          {keyLabel}
          {candidateButtons}
        </div>
        <div className="flex items-center gap-1">{scaleButtons}</div>
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-1 ${compact ? 'w-full justify-center' : 'flex-wrap'}`}>
      {!compact && (
        <span
          className={`text-[8px] font-mono font-bold tracking-wide ${
            isLightMode ? 'text-zinc-500' : 'text-neutral-500'
          }`}
        >
          {t('pad.analysis')}
        </span>
      )}
      {detectBpmButton}
      {fromLengthButton}
      {scaleButtons}
      {candidateButtons}
      {keyButton}
      {keyLabel}
    </div>
  );
};
