import React from 'react';
import { Disc, ArrowUpRight } from 'lucide-react';
import type { ExportProgress } from '../audio/exportService';
import { useI18n } from '../i18n';

/** `94s`, `2:31` — short enough for the compact strip. */
export function formatClock(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total <= 0) return '<1s';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

export interface ExportTiming {
  elapsedMs: number;
  etaMs: number | null;
  /** 0..1, duration-weighted when the exporter provides audio seconds. */
  fraction: number;
}

/**
 * Elapsed time and remaining-time estimate.
 *
 * Encoding cost tracks the number of samples, not the number of pads, so the
 * estimate is weighted by audio seconds when the exporter reports them (it
 * does for the OG and SP-303 card paths) and falls back to a pad count.
 */
export function estimateExportTiming(
  progress: ExportProgress,
  startedAt: number | null,
  now: number
): ExportTiming {
  const elapsedMs = startedAt ? Math.max(0, now - startedAt) : 0;
  // The audio is done by then: the ZIP pass has no useful time estimate.
  if (progress.status === 'compressing') return { elapsedMs, etaMs: null, fraction: 1 };
  const totalDur = progress.totalDuration ?? 0;
  const doneDur = progress.processedDuration ?? 0;
  let fraction = 0;
  if (totalDur > 0 && doneDur > 0) {
    fraction = Math.min(0.99, doneDur / totalDur);
  } else if (progress.totalCount > 0) {
    fraction = Math.min(0.99, progress.processedCount / progress.totalCount);
  }
  if (fraction <= 0) return { elapsedMs, etaMs: null, fraction };
  const etaMs = Math.max(0, (elapsedMs * (1 - fraction)) / fraction);
  return { elapsedMs, etaMs, fraction };
}

interface ExportProgressWidgetProps {
  progress: ExportProgress;
  timing: ExportTiming;
  deviceLabel: string;
  isLightMode?: boolean;
  onOpen: () => void;
}

/**
 * Compact progress strip shown when the export dialog is closed: the export
 * keeps running in the background, and the user can still see where it is.
 * Clicking it brings the full dialog back.
 */
export const ExportProgressWidget: React.FC<ExportProgressWidgetProps> = ({
  progress,
  timing,
  deviceLabel,
  isLightMode = false,
  onOpen,
}) => {
  const { t } = useI18n();
  const running =
    progress.status === 'preparing' ||
    progress.status === 'converting' ||
    progress.status === 'compressing';
  if (!running) return null;

  const statusText =
    progress.status === 'preparing'
      ? 'Preparing archive'
      : progress.status === 'compressing'
      ? 'Compressing ZIP'
      : progress.currentFile || 'Encoding';

  const count = progress.totalCount > 0 ? `${progress.processedCount}/${progress.totalCount}` : '';

  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('export.showDialog')}
      className={`fixed bottom-4 right-4 z-40 w-[330px] max-w-[calc(100vw-2rem)] text-left rounded-xl border p-3 shadow-2xl backdrop-blur transition-colors cursor-pointer ${
        isLightMode
          ? 'bg-white/95 border-zinc-300 text-zinc-900 hover:border-amber-500'
          : 'bg-neutral-900/95 border-neutral-700 text-neutral-100 hover:border-amber-500'
      }`}
    >
      <div className="flex items-center gap-2 mb-2">
        <Disc className="w-4 h-4 text-amber-500 animate-spin shrink-0" />
        <span className="font-['Chakra_Petch',_sans-serif] font-bold text-[11px] tracking-wide truncate">
          {deviceLabel} EXPORT
        </span>
        <span className="ml-auto font-mono text-[11px] font-bold text-amber-500">
          {progress.percent}%
        </span>
        <ArrowUpRight className="w-3.5 h-3.5 opacity-50 shrink-0" />
      </div>

      <div className={`font-mono text-[10px] truncate ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
        {statusText}
      </div>

      <div
        className={`w-full h-1.5 mt-2 rounded-full overflow-hidden ${
          isLightMode ? 'bg-zinc-200' : 'bg-neutral-800'
        }`}
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-500 transition-all duration-300"
          style={{ width: `${Math.max(2, progress.percent)}%` }}
        />
      </div>

      <div className={`flex justify-between mt-1.5 font-mono text-[10px] ${isLightMode ? 'text-zinc-500' : 'text-neutral-500'}`}>
        <span>{count}</span>
        <span>
          {formatClock(timing.elapsedMs)} elapsed
          {progress.status !== 'compressing' &&
            (timing.etaMs !== null ? ` · ~${formatClock(timing.etaMs)} left` : ' · estimating…')}
        </span>
      </div>
    </button>
  );
};
