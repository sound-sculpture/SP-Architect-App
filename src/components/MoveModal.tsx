import React, { useState } from 'react';
import { X, MoveRight, Copy } from 'lucide-react';
import { BankId, DeviceId, DEVICE_PROFILES } from '../types/sp404';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface MoveModalProps {
  targetDevice?: DeviceId;
  isCopy: boolean;
  selectedPads: number[];
  currentBank: BankId;
  isLightMode?: boolean;
  onConfirm: (targetBank: BankId, startPad: number, isCopy: boolean) => void;
  onClose: () => void;
}

export const MoveModal: React.FC<MoveModalProps> = ({
  targetDevice = 'SP-404_OG',
  isCopy,
  selectedPads,
  currentBank,
  isLightMode = false,
  onConfirm,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: isCopy ? t('move.copyTitle') : t('move.moveTitle') });
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const [targetBank, setTargetBank] = useState<BankId>(currentBank);
  const [startPad, setStartPad] = useState<number>(1);

  const availableBanks = profile.banks;
  const padCount = profile.padCount;
  const padsArray = Array.from({ length: padCount }, (_, i) => i + 1);

  const handleConfirm = () => {
    onConfirm(targetBank, startPad, isCopy);
    onClose();
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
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
            {isCopy ? <Copy className="w-4 h-4" /> : <MoveRight className="w-4 h-4" />}
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {isCopy ? t('move.copyTitle') : t('move.moveTitle')}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {t('move.selected', { count: selectedPads.length, bank: currentBank })}
            </p>
          </div>
        </div>

        <div className="space-y-3 my-3">
          {/* Target Bank Selection */}
          <div>
            <label className="block text-[10px] font-mono uppercase opacity-70 mb-1">
              {t('move.destBank', { device: profile.name })}
            </label>
            <div className={`grid ${availableBanks.length <= 4 ? 'grid-cols-4' : availableBanks.length <= 8 ? 'grid-cols-4' : 'grid-cols-5'} gap-1.5`}>
              {availableBanks.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setTargetBank(b)}
                  className={`py-1.5 rounded-lg font-mono font-bold text-xs border transition-all cursor-pointer ${
                    targetBank === b
                      ? 'bg-amber-500 text-black border-amber-400 shadow-md'
                      : isLightMode
                      ? 'bg-white text-zinc-800 border-zinc-300 hover:border-zinc-400'
                      : 'bg-neutral-950 text-neutral-300 border-neutral-800 hover:border-neutral-700'
                  }`}
                >
                  {t('move.bank', { bank: b })}
                </button>
              ))}
            </div>
          </div>

          {/* Starting Pad Selection */}
          <div>
            <label className="block text-[10px] font-mono uppercase opacity-70 mb-1">
              {t('move.startPad', { count: padCount })}
            </label>
            <select
              value={startPad}
              onChange={(e) => setStartPad(parseInt(e.target.value))}
              className={`w-full rounded-lg p-2 text-xs font-mono text-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 border ${
                isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-700'
              }`}
            >
              {padsArray.map((p) => (
                <option key={p} value={p}>
                  {t('pad.padOption', { pad: p, code: `${targetBank}${String(p).padStart(2, '0')}` })}
                </option>
              ))}
            </select>
            <p className="text-[10px] font-mono opacity-60 mt-1">
              {t('move.placed', { count: selectedPads.length, pad: startPad })}
            </p>
          </div>
        </div>

        <div className="flex gap-2 pt-2.5 border-t border-black/10 dark:border-white/10">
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
            onClick={handleConfirm}
            className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-mono font-bold transition-all shadow-md shadow-amber-500/20 cursor-pointer"
          >
            {isCopy ? t('move.confirmCopy') : t('move.confirmMove')}
          </button>
        </div>
      </div>
    </div>
  );
};
