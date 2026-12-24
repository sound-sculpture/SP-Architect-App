import React from 'react';
import { Loader2 } from 'lucide-react';
import { useI18n } from '../i18n';

interface Mk2LiveLoadingModalProps {
  percent: number;
  message: string;
  isLightMode?: boolean;
  cancelling?: boolean;
  onCancel?: () => void;
}

/**
 * Blocking progress while LIVE pulls the current MK2 project into the app.
 * The local project is snapshotted before this starts and restored on LOCAL.
 */
export const Mk2LiveLoadingModal: React.FC<Mk2LiveLoadingModalProps> = ({
  percent,
  message,
  isLightMode = false,
  cancelling = false,
  onCancel,
}) => {
  const { t } = useI18n();
  const card = isLightMode
    ? 'bg-zinc-100 border-amber-400 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-amber-500/70 text-neutral-100 shadow-black';
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-label={t('liveLoading.title')}
    >
      <div className={`w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border ${card}`}>
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/60 flex items-center justify-center text-amber-500 shrink-0">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base text-amber-500">
              {t('liveLoading.title')}
            </h3>
            <p className="text-[11px] font-mono opacity-70">
              {t('liveLoading.subtitle')}
            </p>
          </div>
        </div>

        <div className={`h-2 rounded-full overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-neutral-800'}`}>
          <div
            className="h-full bg-amber-500 transition-[width] duration-200"
            style={{ width: `${clamped}%` }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono">
          <span className="opacity-70">{message}</span>
          <span className="font-bold text-amber-500">{clamped}%</span>
        </div>

        <p className="mt-3 text-[10px] font-mono opacity-60 leading-snug">
          Your current app project is saved in memory. It will be restored when you switch
          back to MK2 LOCAL.
        </p>

        {onCancel && (
          <div className="flex pt-3 mt-3 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              onClick={onCancel}
              disabled={cancelling}
              className={`flex-1 py-2 rounded-xl border text-xs font-mono transition-colors ${
                cancelling
                  ? 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-wait opacity-60'
                  : isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800 cursor-pointer'
                  : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300 cursor-pointer'
              }`}
            >
              {cancelling ? 'Cancelling…' : 'Cancel'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
