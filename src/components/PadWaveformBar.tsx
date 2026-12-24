import React from 'react';
import { Waveform } from './Waveform';
import { useI18n } from '../i18n';
import { usePlayhead } from '../audio/usePlayhead';

interface PadWaveformBarProps {
  /** Bank letter of the pad shown in the bar. */
  bank: string | null;
  /** Pad number of the pad shown in the bar. */
  padNumber: number | null;
  name: string | null;
  duration: number;
  channels: 1 | 2;
  sampleRate: number;
  bpm: number | null;
  waveform?: number[];
  waveformPeaks?: number[];
  isPlaying: boolean;
  /** App-level playhead, shared with Pad Options. */
  progressOverride?: number;
  playbackTick: number;
  reverse: boolean;
  isLightMode: boolean;
  /** Tap on the bar opens Pad Options for the pad it shows. */
  onOpen?: () => void;
}

/**
 * iPhone-only waveform strip, between the header and the bank row.
 * It replaces the tiny per-pad waveforms: it always occupies the same height so
 * selecting or playing a pad never moves the layout.
 */
export const PadWaveformBar: React.FC<PadWaveformBarProps> = ({
  bank,
  padNumber,
  name,
  duration,
  channels,
  sampleRate,
  bpm,
  waveform,
  waveformPeaks,
  isPlaying,
  progressOverride,
  playbackTick,
  reverse,
  isLightMode,
  onOpen,
}) => {
  const { t } = useI18n();
  const localProgress = usePlayhead(
    bank !== null && padNumber !== null ? `${bank}-${padNumber}` : null,
    isPlaying,
    duration,
    playbackTick
  );
  const progress = progressOverride ?? localProgress;
  const shownProgress = reverse ? 1 - progress : progress;
  const elapsedSeconds = progress * duration;
  const ready = padNumber !== null && name !== null;
  const formatClock = (seconds: number) => {
    if (!(seconds > 0)) return '—';
    const minutes = Math.floor(seconds / 60);
    const rest = seconds - minutes * 60;
    return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
  };
  const durationText = formatClock(duration);
  const rateText = sampleRate === 31250 ? '31.25 kHz' : `${(sampleRate / 1000).toFixed(1)} kHz`;

  return (
    <div
      onClick={onOpen}
      role={onOpen ? 'button' : undefined}
      className={`sp-ui-panel hidden max-sm:flex w-full h-[72px] overflow-hidden rounded-xl border px-2 py-1.5 flex-col gap-1 shrink-0 ${
        onOpen ? 'cursor-pointer active:opacity-80' : ''
      } ${
        isLightMode
          ? 'bg-zinc-200/90 border-zinc-300 text-zinc-800'
          : 'bg-[#1b1d20] border-[#2e3136] text-neutral-200'
      }`}
    >
      {ready ? (
        <>
          <div className="flex items-baseline gap-1.5 min-w-0 text-[9px] font-mono">
            <span
              className={`shrink-0 px-1 rounded font-bold border ${
                isLightMode
                  ? 'bg-amber-500/20 text-amber-700 border-amber-500/40'
                  : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              }`}
            >
              {bank}
              {padNumber}
            </span>
            <span className="truncate font-bold">{name}</span>
            <span className="ml-auto shrink-0 flex items-baseline gap-1.5">
              <span className="opacity-70">
                {isPlaying && duration > 0
                  ? `${formatClock(elapsedSeconds)} / ${durationText}`
                  : durationText}
              </span>
              <span
                className={
                  channels === 2
                    ? 'font-bold text-cyan-600 dark:text-cyan-400'
                    : 'font-bold opacity-55'
                }
              >
                {channels === 2 ? 'STEREO' : 'MONO'}
              </span>
              {bpm ? (
                <span className="font-bold text-amber-600 dark:text-amber-400">{bpm.toFixed(1)}</span>
              ) : null}
            </span>
          </div>
          <div className="min-w-0">
            {(waveformPeaks?.length ?? 0) >= 8 || (waveform?.length ?? 0) > 0 ? (
              <Waveform
                peaks={waveform ?? []}
                peakPairs={waveformPeaks}
                isPlaying={isPlaying}
                progress={shownProgress}
                isLightMode={isLightMode}
                className="w-full h-10"
                gapClassName="gap-[1px]"
                barClassName="rounded-[1px]"
                playheadClassName="w-[2px]"
              />
            ) : (
              <div className="h-8 flex items-center justify-center text-[8px] font-mono tracking-[0.12em] opacity-50">
                {rateText} · PLAY TO LOAD
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center text-[10px] font-mono opacity-45">
          {t('wave.empty')}
        </div>
      )}
    </div>
  );
};
