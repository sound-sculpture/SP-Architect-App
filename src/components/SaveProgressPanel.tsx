import React from 'react';
import { Save, X } from 'lucide-react';
import { useI18n } from '../i18n';

export interface SaveProgressState {
  phase: 'choosing' | 'preparing' | 'writing' | 'done';
  bytesWritten: number;
  totalBytes: number;
}

interface SaveProgressPanelProps {
  progress: SaveProgressState;
  isLightMode?: boolean;
  onCancel: () => void;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1073741824).toFixed(2)} GB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function formatClock(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total <= 0) return '<1s';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

/**
 * Live progress for a project save.
 *
 * Large `.spa` archives take minutes (2.7 GB = hundreds of bridge chunks), so
 * the save must show where it is, how much is left, and let the user cancel.
 * Same visual language as the export strip so both read as one family.
 */
export const SaveProgressPanel: React.FC<SaveProgressPanelProps> = ({
  progress,
  isLightMode = false,
  onCancel,
}) => {
  const { t } = useI18n();
  const startedRef = React.useRef(Date.now());
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const choosing = progress.phase === 'choosing';
  const known = progress.totalBytes > 0 && progress.phase === 'writing';
  const percent = known
    ? Math.max(0, Math.min(100, Math.round((progress.bytesWritten / progress.totalBytes) * 100)))
    : 0;
  const elapsed = Date.now() - startedRef.current;
  const etaMs =
    known && percent > 1 ? Math.max(0, (elapsed * (100 - percent)) / percent) : null;

  const status = choosing
    ? t('save.chooseFolder')
    : progress.phase === 'preparing'
    ? t('save.preparing')
    : t('save.writing');

  return (
    <div
      className={`fixed bottom-4 right-4 z-50 w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border p-3 shadow-2xl backdrop-blur ${
        isLightMode
          ? 'bg-white/95 border-zinc-300 text-zinc-900'
          : 'bg-neutral-900/95 border-neutral-700 text-neutral-100'
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 mb-2">
        <Save className="w-4 h-4 text-amber-500 shrink-0" />
        <span className="font-['Chakra_Petch',_sans-serif] font-bold text-[11px] tracking-wide truncate">
          {t('save.title')}
        </span>
        <span className="ml-auto font-mono text-[11px] font-bold text-amber-500">
          {known ? `${percent}%` : '—'}
        </span>
        <button
          type="button"
          onClick={onCancel}
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            isLightMode ? 'hover:bg-zinc-200 text-zinc-600' : 'hover:bg-neutral-800 text-neutral-400'
          }`}
          title={t('save.cancel')}
          aria-label={t('save.cancel')}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className={`font-mono text-[10px] truncate ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
        {status}
      </div>

      <div
        className={`w-full h-2 mt-2 rounded-full overflow-hidden ${
          isLightMode ? 'bg-zinc-200' : 'bg-neutral-800'
        }`}
      >
        <div
          className={`h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-500 ${
            choosing || !known ? 'animate-pulse w-1/4' : 'transition-all duration-300'
          }`}
          style={known ? { width: `${Math.max(2, percent)}%` } : undefined}
        />
      </div>

      <div
        className={`flex justify-between mt-1.5 font-mono text-[10px] ${
          isLightMode ? 'text-zinc-500' : 'text-neutral-500'
        }`}
      >
        <span>
          {known
            ? `${formatSize(progress.bytesWritten)} / ${formatSize(progress.totalBytes)}`
            : formatSize(progress.bytesWritten)}
        </span>
        <span>
          {formatClock(elapsed)}
          {etaMs !== null ? ` · ~${formatClock(etaMs)}` : ''}
        </span>
      </div>
    </div>
  );
};
