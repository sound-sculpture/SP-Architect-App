import React from 'react';
import { AlertTriangle, ArrowRight, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { DEVICE_PROFILES, DeviceId } from '../types/sp404';

interface DeviceSwitchModalProps {
  fromDevice: DeviceId;
  toDevice: DeviceId;
  sampleCount: number;
  isLightMode?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Switching sampler family must not carry audio across devices: a SX set
 * loaded as MK2 (or vice versa) is a format/semantics accident waiting to
 * happen. Confirm explicitly before clearing the current set.
 */
export const DeviceSwitchModal: React.FC<DeviceSwitchModalProps> = ({
  fromDevice,
  toDevice,
  sampleCount,
  isLightMode = false,
  onConfirm,
  onCancel,
}) => {
  const { t } = useI18n();
  const { ref } = useModalA11y({ onClose: onCancel, label: t('dialog.aria') });
  const from = DEVICE_PROFILES[fromDevice];
  const to = DEVICE_PROFILES[toDevice];

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onCancel();
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
      role="dialog"
      aria-modal="true"
      aria-label={t('switch.aria')}
    >
      <div
        ref={ref}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        <button
          type="button"
          onClick={onCancel}
          className={`absolute top-3 right-3 p-1.5 rounded-lg transition-colors cursor-pointer ${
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
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('switch.title')}
            </h3>
            <p className="text-[11px] font-mono text-amber-400">
              {t('switch.subtitle')}
            </p>
          </div>
        </div>

        <div
          className={`rounded-xl border p-3 mb-3 text-xs font-mono ${
            isLightMode ? 'bg-white border-zinc-300' : 'bg-[#111216] border-[#303338]'
          }`}
        >
          <div className="flex items-center justify-center gap-2 text-sm font-bold">
            <span>{from.name}</span>
            <ArrowRight className="w-4 h-4 text-amber-500" />
            <span className="text-amber-500">{to.name}</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed opacity-80">
            {t('switch.body', { count: sampleCount })}
          </p>
        </div>

        <p className="text-[10px] font-mono opacity-60 mb-3">
          {t('switch.saveHint')}
        </p>

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={`h-9 px-3 rounded-lg border text-xs font-mono font-bold cursor-pointer ${
              isLightMode
                ? 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-700'
                : 'bg-[#24272c] hover:bg-[#2d3137] border-[#3a3e45] text-neutral-300'
            }`}
          >
            {t('switch.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-9 px-3 rounded-lg border border-amber-500 bg-amber-500 hover:bg-amber-400 text-black text-xs font-mono font-bold cursor-pointer"
          >
            {t('switch.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
};
