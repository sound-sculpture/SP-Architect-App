import React, { useEffect } from 'react';
import { AudioLines, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

export type BatchAudioKind = 'normalize' | 'fadeIn' | 'fadeOut' | 'trim' | 'emphasis';

interface BatchAudioModalProps {
  selectedCount: number;
  occupiedCount: number;
  isLightMode?: boolean;
  onApply: (kind: BatchAudioKind) => void;
  onClose: () => void;
}

const ACTIONS: Array<{
  kind: BatchAudioKind;
  labelKey: string;
  titleKey: string;
}> = [
  { kind: 'normalize', labelKey: 'pad.normalize', titleKey: 'batch.normalizeTitle' },
  { kind: 'fadeIn', labelKey: 'pad.fadeIn', titleKey: 'batch.fadeInTitle' },
  { kind: 'fadeOut', labelKey: 'pad.fadeOut', titleKey: 'batch.fadeOutTitle' },
  { kind: 'trim', labelKey: 'pad.trimSilence', titleKey: 'batch.trimTitle' },
  { kind: 'emphasis', labelKey: 'pad.emphasis', titleKey: 'batch.emphasisTitle' },
];

/**
 * Host-side batch audio edit. The action is undoable through the global
 * history, so one click applies it to the whole selection.
 */
export const BatchAudioModal: React.FC<BatchAudioModalProps> = ({
  selectedCount,
  occupiedCount,
  isLightMode = false,
  onApply,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref } = useModalA11y({ onClose, label: t('dialog.aria') });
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
  const disabled = occupiedCount === 0;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
      role="dialog"
      aria-modal="true"
      aria-label={t('batch.title')}
    >
      <div
        ref={ref}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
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
          <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-500">
            <AudioLines className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('batch.title')}
            </h3>
            <p className="text-xs font-mono text-cyan-500">
              {t('batch.counts', { selected: selectedCount, occupied: occupiedCount })}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          {ACTIONS.map((action) => (
            <button
              key={action.kind}
              type="button"
              disabled={disabled}
              title={t(action.titleKey)}
              onClick={() => onApply(action.kind)}
              className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                disabled
                  ? 'opacity-40 cursor-not-allowed border-neutral-700'
                  : isLightMode
                  ? 'bg-white hover:bg-zinc-50 border-zinc-300 text-zinc-800 cursor-pointer'
                  : 'bg-neutral-950 hover:bg-neutral-800 border-neutral-700 text-neutral-200 cursor-pointer'
              }`}
            >
              <span className="text-[11px] font-mono font-bold">{t(action.labelKey)}</span>
              <span className="text-[9px] font-mono opacity-55 text-right">{t(action.titleKey)}</span>
            </button>
          ))}
        </div>

        <p className="mt-3 text-[10px] font-mono opacity-60 leading-relaxed">
          {t('batch.note')}
        </p>

        <div className="flex gap-2 pt-3 mt-3 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
            }`}
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
};
