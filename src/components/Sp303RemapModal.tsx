import React from 'react';
import { X, AlertTriangle, MoveRight } from 'lucide-react';
import { RemapMove } from '../audio/exportService';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface Sp303RemapModalProps {
  moves: RemapMove[];
  dropped: string[];
  isLightMode?: boolean;
  /** Which machine's card rule triggered the remap (wording only). */
  device?: 'SP-303' | 'SP-404_OG' | 'SP-555';
  onConfirm: () => void;
  onClose: () => void;
}

export const Sp303RemapModal: React.FC<Sp303RemapModalProps> = ({
  moves,
  dropped,
  isLightMode = false,
  device = 'SP-303',
  onConfirm,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('remap.title') });
  const isOg = device === 'SP-404_OG';
  const isCard = isOg || device === 'SP-555';
  const bankLabel = isCard ? 'C-J' : 'C/D';
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border transition-colors cursor-default ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200' : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('remap.title', { banks: bankLabel })}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {isOg ? t('remap.ogSubtitle') : t('remap.smSubtitle')}
            </p>
          </div>
        </div>

        <p className={`text-xs leading-relaxed mb-3 ${isLightMode ? 'text-zinc-700' : 'text-neutral-300'}`}>
          {isOg
            ? t('remap.ogBody', { count: moves.length, banks: bankLabel })
            : t('remap.smBody', { count: moves.length })}
        </p>

        <div
          className={`max-h-40 overflow-y-auto rounded-xl border p-2 font-mono text-[11px] space-y-0.5 ${
            isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'
          }`}
        >
          {moves.map((m) => (
            <div key={m.from} className="flex items-center gap-2 text-amber-500">
              <span className={isLightMode ? 'text-zinc-700' : 'text-neutral-300'}>{m.from}</span>
              <MoveRight className="w-3 h-3 opacity-60" />
              <span className="font-bold">{m.to}</span>
            </div>
          ))}
        </div>

        {dropped.length > 0 && (
          <p className="text-[11px] font-mono text-red-500 mt-2">
            {t('remap.dropped', { banks: bankLabel, list: dropped.join(', ') })}
          </p>
        )}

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
            onClick={onConfirm}
            className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-mono font-bold transition-all shadow-md shadow-amber-500/20 cursor-pointer"
          >
            {t('remap.moveExport', { banks: bankLabel })}
          </button>
        </div>
      </div>
    </div>
  );
};
