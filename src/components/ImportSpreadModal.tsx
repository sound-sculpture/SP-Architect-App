import React from 'react';
import { X, CornerDownRight, LayoutGrid } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { BankId } from '../types/sp404';

export type ImportSpreadChoice = 'target' | 'all' | 'cancel';

interface ImportSpreadModalProps {
  isLightMode?: boolean;
  fileCount: number;
  bank: BankId;
  freeHere: number;
  freeOther: number;
  otherBanks: BankId[];
  onChoose: (choice: ImportSpreadChoice) => void;
}

/**
 * Shown when a multi-file drop does not fit in the target bank but the rest of
 * the machine still has room. Dropping 20 files on bank J used to fill J's free
 * pads only and ignore the empty banks before it; the user now picks between a
 * single-bank import and a spread over every free pad.
 */
export const ImportSpreadModal: React.FC<ImportSpreadModalProps> = ({
  isLightMode = false,
  fileCount,
  bank,
  freeHere,
  freeOther,
  otherBanks,
  onChoose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({
    onClose: () => onChoose('cancel'),
    label: t('spread.title'),
  });
  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';

  const others = otherBanks.join(', ');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoose('cancel');
      }}
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border transition-colors cursor-default outline-none ${card}`}
      >
        <button
          type="button"
          onClick={() => onChoose('cancel')}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode
              ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
          title={t('common.close')}
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base pr-8">
          {t('spread.title')}
        </h3>
        <p className="mt-1 text-[11px] font-mono opacity-70">
          {t('spread.body', {
            count: fileCount,
            bank,
            here: freeHere,
            other: freeOther,
            banks: others,
          })}
        </p>

        <div className="mt-3 space-y-2">
          <button
            type="button"
            onClick={() => onChoose('all')}
            className={`w-full flex items-start gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
              isLightMode
                ? 'bg-white border-zinc-300 hover:border-amber-500 hover:bg-amber-50'
                : 'bg-neutral-950 border-neutral-800 hover:border-amber-500 hover:bg-amber-500/5'
            }`}
          >
            <LayoutGrid className="w-4 h-4 mt-0.5 text-amber-500 shrink-0" />
            <span>
              <span className="block text-xs font-mono font-bold">
                {t('spread.all', { count: freeHere + freeOther })}
              </span>
              <span className="block text-[10px] font-mono opacity-60">
                {t('spread.allHint', { banks: others })}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => onChoose('target')}
            disabled={freeHere === 0}
            className={`w-full flex items-start gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
              freeHere === 0 ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
            } ${
              isLightMode
                ? 'bg-white border-zinc-300 hover:border-amber-500 hover:bg-amber-50'
                : 'bg-neutral-950 border-neutral-800 hover:border-amber-500 hover:bg-amber-500/5'
            }`}
          >
            <CornerDownRight className="w-4 h-4 mt-0.5 text-neutral-400 shrink-0" />
            <span>
              <span className="block text-xs font-mono font-bold">
                {t('spread.target', { bank })}
              </span>
              <span className="block text-[10px] font-mono opacity-60">
                {t('spread.targetHint', { here: freeHere, count: fileCount })}
              </span>
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => onChoose('cancel')}
          className={`w-full mt-3 py-1.5 rounded-lg border text-[11px] font-mono font-bold cursor-pointer ${
            isLightMode
              ? 'bg-white border-zinc-300 text-zinc-600 hover:bg-zinc-100'
              : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
          }`}
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
};
