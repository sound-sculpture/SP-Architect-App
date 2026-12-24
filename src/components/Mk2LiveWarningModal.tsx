import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface Mk2LiveWarningModalProps {
  isLightMode?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Explicit acknowledgement before entering MK2 LIVE. This is intentionally a
 * blocking warning: LIVE writes app edits to the project currently loaded on
 * the machine, which is exactly what LOCAL is designed to prevent.
 */
export const Mk2LiveWarningModal: React.FC<Mk2LiveWarningModalProps> = ({
  isLightMode = false,
  onConfirm,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('liveWarn.aria') });
  const [accepted, setAccepted] = useState(false);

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
    : 'bg-[#1b1d20] border-amber-500/70 text-neutral-100 shadow-black';

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in cursor-pointer"
      role="alertdialog"
      aria-modal="true"
      aria-label={t('liveWarn.aria')}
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
          title={t('common.cancel')}
          aria-label={t('common.cancel')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-start gap-3 mb-3 pr-8">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/60 flex items-center justify-center text-amber-500 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg text-amber-500">
              {t('liveWarn.title')}
            </h3>
            <p className="text-xs font-mono opacity-70">
              {t('liveWarn.subtitle')}
            </p>
          </div>
        </div>

        <ul className="space-y-1.5 text-[11px] font-mono leading-snug">
          <li>• {t('liveWarn.b1')}</li>
          <li>• {t('liveWarn.b2')}</li>
          <li>• {t('liveWarn.b3')}</li>
          <li>• {t('liveWarn.b4')}</li>
          <li>• {t('liveWarn.b5')}</li>
          <li>• {t('liveWarn.b6')}</li>
          <li>• {t('liveWarn.b7')}</li>
          <li>• {t('liveWarn.b8')}</li>
          <li>• {t('liveWarn.b9')}</li>
        </ul>

        <label
          className={`mt-3 flex items-start gap-2 rounded-xl border p-2.5 cursor-pointer ${
            isLightMode ? 'bg-white border-amber-300' : 'bg-neutral-950 border-amber-500/40'
          }`}
        >
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            className="mt-0.5 accent-amber-500"
          />
          <span className="text-[10px] font-mono leading-snug">
            {t('liveWarn.accept')}
          </span>
        </label>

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
          <button
            type="button"
            disabled={!accepted}
            onClick={onConfirm}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono font-bold transition-colors ${
              accepted
                ? 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-black cursor-pointer'
                : 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-not-allowed opacity-50'
            }`}
          >
            {t('liveWarn.enable')}
          </button>
        </div>
      </div>
    </div>
  );
};
