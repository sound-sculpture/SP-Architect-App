import React, { useEffect } from 'react';
import { Library, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

export interface ScreensLibraryEntry {
  id: string;
  name: string;
  kind: 'frame' | 'set';
  /** Base64 BMP frames; one for a frame, six for a set. */
  frames: string[];
}

interface Mk2ScreensLibraryModalProps {
  isLightMode?: boolean;
  entries: ScreensLibraryEntry[];
  name: string;
  canSaveFrame: boolean;
  canSaveSet: boolean;
  /** Last message from the editor (saved / applied / failed). */
  status?: string | null;
  onNameChange: (value: string) => void;
  onSaveFrame: () => void;
  onSaveSet: () => void;
  onApply: (entry: ScreensLibraryEntry) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

/**
 * Local library of screen frames and sets. Kept out of the editor panel so the
 * canvas and the actions no longer require scrolling.
 */
export const Mk2ScreensLibraryModal: React.FC<Mk2ScreensLibraryModalProps> = ({
  isLightMode = false,
  entries,
  name,
  canSaveFrame,
  canSaveSet,
  status = null,
  onNameChange,
  onSaveFrame,
  onSaveSet,
  onApply,
  onDelete,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('screens.library') });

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
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';
  const field = isLightMode
    ? 'bg-white border-zinc-300 text-zinc-800'
    : 'bg-neutral-950 border-neutral-700 text-neutral-200';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
  }`;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-xl max-h-[92vh] flex flex-col rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode
              ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
          title={t('common.cancel')}
          aria-label={t('common.cancel')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3 pr-8">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <Library className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('screens.library')}
            </h3>
            <p className={`text-xs font-mono ${muted}`}>
              {t('screens.libraryCount', { count: entries.length })}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={t('screens.libraryName')}
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono flex-1 min-w-40 ${field}`}
          />
          <button
            type="button"
            onClick={onSaveFrame}
            disabled={!canSaveFrame}
            className={btn}
            title={t('screens.saveFrame')}
          >
            {t('screens.saveFrame')}
          </button>
          <button
            type="button"
            onClick={onSaveSet}
            disabled={!canSaveSet}
            className={btn}
            title={t('screens.saveSet')}
          >
            {t('screens.saveSet')}
          </button>
        </div>

        <div className="mt-3 flex-1 min-h-0 overflow-y-auto">
          {entries.length === 0 ? (
            <p className={`py-6 text-center text-[11px] font-mono ${muted}`}>
              {t('screens.emptyLibrary')}
            </p>
          ) : (
            <div className="space-y-1">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[10px] font-mono ${field}`}
                >
                  <span className="truncate min-w-0">
                    <span className="font-bold">{entry.name}</span>
                    <span className={`ml-1 ${muted}`}>
                      {entry.kind === 'set'
                        ? `${entry.frames.length}× ${t('screens.set')}`
                        : `1 ${t('screens.set')}`}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onApply(entry)}
                      className={btn}
                    >
                      {t('screens.applyLibrary')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(entry.id)}
                      className={btn}
                      title={t('screens.delete')}
                      aria-label={t('screens.delete')}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {status && (
          <p className="mt-2 text-[10px] font-mono text-emerald-500">{status}</p>
        )}
        <p className={`mt-2 text-[9px] font-mono ${muted}`}>{t('screens.libraryNote')}</p>

        <div className="flex gap-2 pt-3 mt-2 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
            }`}
          >
            {t('storage.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
