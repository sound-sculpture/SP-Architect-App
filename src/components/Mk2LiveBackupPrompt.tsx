import React, { useEffect } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { DeviceId } from '../types/sp404';

/** Common shape of the LIVE safety backup and the LOCAL session autosave. */
export interface RestorableProjectBackup {
  blob: Blob;
  filename: string;
  setName: string;
  targetDevice: DeviceId;
  savedAt: number;
  padCount?: number;
}

interface Mk2LiveBackupPromptProps {
  backup: RestorableProjectBackup;
  isLightMode?: boolean;
  title?: string;
  subtitle?: string;
  note?: string;
  restoreLabel?: string;
  onRestore: () => void;
  onDiscard: () => void;
  onClose: () => void;
}

/**
 * Offered at startup when a LOCAL safety backup was left behind by a previous
 * MK2 LIVE session. Restoring loads the .spa archive through the normal project
 * loader; discarding removes the backup.
 */
export const Mk2LiveBackupPrompt: React.FC<Mk2LiveBackupPromptProps> = ({
  backup,
  isLightMode = false,
  title = 'Local project backup found',
  subtitle = 'Saved before the previous MK2 LIVE session.',
  note = 'Restore it if the app crashed or was closed while MK2 LIVE was active. Discard removes this backup permanently.',
  restoreLabel = 'Restore local project',
  onRestore,
  onDiscard,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('backup.aria') });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const card = isLightMode
    ? 'bg-zinc-100 border-amber-400 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-amber-500/60 text-neutral-100 shadow-black';
  const date = new Date(backup.savedAt);
  const size = backup.blob.size >= 1_000_000
    ? `${(backup.blob.size / 1_000_000).toFixed(1)} MB`
    : `${Math.max(1, Math.round(backup.blob.size / 1000))} KB`;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in cursor-pointer"
      role="alertdialog"
      aria-modal="true"
      aria-label={t('backup.aria')}
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode
              ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
          title={t('backup.later')}
          aria-label={t('backup.later')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-start gap-3 mb-3 pr-8">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/60 flex items-center justify-center text-amber-500 shrink-0">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg text-amber-500">
              {title}
            </h3>
            <p className="text-xs font-mono opacity-70">{subtitle}</p>
          </div>
        </div>

        <div className={`rounded-xl border p-3 text-[11px] font-mono ${
          isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'
        }`}>
          <div className="flex justify-between gap-3">
            <span className="opacity-60">{t('backup.project')}</span>
            <span className="font-bold truncate">{backup.setName || t('backup.localProject')}</span>
          </div>
          <div className="flex justify-between gap-3 mt-1">
            <span className="opacity-60">{t('backup.saved')}</span>
            <span>{date.toLocaleString()}</span>
          </div>
          <div className="flex justify-between gap-3 mt-1">
            <span className="opacity-60">{t('backup.pads')}</span>
            <span>{backup.padCount ?? '?'}</span>
          </div>
          <div className="flex justify-between gap-3 mt-1">
            <span className="opacity-60">{t('backup.archive')}</span>
            <span>{backup.filename} · {size}</span>
          </div>
        </div>

        <p className="mt-3 text-[10px] font-mono opacity-60 leading-snug">{note}</p>
        {backup.padCount === 0 && (
          <p className="mt-1 text-[10px] font-mono text-amber-500 leading-snug">
            {t('backup.emptyArchive')}
          </p>
        )}

        <div className="flex gap-2 pt-3 mt-3 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onDiscard}
            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-red-50 hover:bg-red-100 border-red-300 text-red-700'
                : 'bg-red-500/15 hover:bg-red-500/25 border-red-500/50 text-red-400'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('backup.discard')}
          </button>
          <button
            type="button"
            onClick={onRestore}
            disabled={backup.padCount === 0}
            title={backup.padCount === 0 ? t('backup.noPads') : undefined}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border text-xs font-mono font-bold ${
              backup.padCount === 0
                ? 'bg-amber-500/30 border-amber-500/30 text-black/40 cursor-not-allowed'
                : 'border-amber-400 bg-amber-500 hover:bg-amber-400 text-black cursor-pointer'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {restoreLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
