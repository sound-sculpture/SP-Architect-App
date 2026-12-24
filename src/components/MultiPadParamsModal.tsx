import React, { useEffect, useState } from 'react';
import { Check, SlidersHorizontal, X } from 'lucide-react';
import {
  BankId,
  DeviceId,
  DEVICE_PROFILES,
  PadFlagChanges,
  PadFlagKey,
} from '../types/sp404';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface MultiPadParamsModalProps {
  targetDevice: DeviceId;
  bank: BankId;
  selectedCount: number;
  occupiedCount: number;
  isLightMode?: boolean;
  /**
   * What the selected pads already have. Without it the panel always opened on
   * KEEP, so a flag that was genuinely ON looked unset when the panel was
   * reopened after an edit.
   */
  initialStates?: Partial<Record<PadFlagKey, FlagState>>;
  onApply: (changes: PadFlagChanges) => void;
  onClose: () => void;
}

interface FlagDef {
  key: PadFlagKey;
  label: string;
  titleKey: string;
}

const flag = (key: PadFlagKey, label: string, titleKey: string): FlagDef => ({ key, label, titleKey });

const COMMON_FLAGS: FlagDef[] = [
  flag('gate', 'GATE', 'multi.gateTitle'),
  flag('loop', 'LOOP', 'multi.loopTitle'),
  flag('reverse', 'REVERSE', 'multi.reverseTitle'),
];

const DEVICE_FLAGS: Record<DeviceId, FlagDef[]> = {
  'SP-404_MK2': [
    ...COMMON_FLAGS,
    flag('pingPong', 'PING-PONG', 'multi.pingPongTitle'),
  ],
  'SP-404_OG': [
    ...COMMON_FLAGS,
    flag('lofi', 'LO-FI', 'multi.lofiTitle'),
  ],
  'SP-404_SX_A': [
    ...COMMON_FLAGS,
    flag('lofi', 'LO-FI', 'multi.lofiTitle'),
  ],
  // SP-555 LO-FI is a machine sampling grade, not a flag that can be
  // applied to a standard 44.1 kHz sample. Imported native LO-FI pads keep
  // their card flag, but the app does not create new LO-FI samples yet.
  'SP-555': COMMON_FLAGS,
  'SP-303': COMMON_FLAGS,
  'SP-202': [
    ...COMMON_FLAGS,
    flag('lofi', 'LO-FI', 'multi.lofiTitle'),
  ],
  'SP-505': [
    ...COMMON_FLAGS,
    flag('lofi', 'LO-FI', 'multi.lofiTitle'),
  ],
};

export type FlagState = 'keep' | 'on' | 'off';

/** Boolean flags that exist on a given machine, in display order. */
export const deviceFlagKeys = (device: DeviceId): PadFlagKey[] =>
  (DEVICE_FLAGS[device] || COMMON_FLAGS).map((flagDef) => flagDef.key);

/**
 * Apply boolean pad flags to several selected pads at once. KEEP leaves each
 * pad's current value untouched, which makes it safe to add or remove only one
 * flag across a mixed selection.
 */
export const MultiPadParamsModal: React.FC<MultiPadParamsModalProps> = ({
  targetDevice,
  bank,
  selectedCount,
  occupiedCount,
  isLightMode = false,
  initialStates,
  onApply,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref } = useModalA11y({ onClose, label: t('dialog.aria') });
  const flags = DEVICE_FLAGS[targetDevice] || COMMON_FLAGS;
  const [states, setStates] = useState<Record<string, FlagState>>(() => ({ ...(initialStates ?? {}) }));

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

  const changes: PadFlagChanges = {};
  for (const def of flags) {
    if (states[def.key] === 'on') changes[def.key] = true;
    if (states[def.key] === 'off') changes[def.key] = false;
  }
  const changeCount = Object.keys(changes).length;
  const profile = DEVICE_PROFILES[targetDevice];
  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';

  const stateButton = (value: FlagState, active: boolean) => {
    const base =
      'flex-1 py-1 rounded-md border text-[10px] font-mono font-bold transition-colors cursor-pointer';
    if (!active) {
      return `${base} ${
        isLightMode
          ? 'bg-white border-zinc-300 text-zinc-500 hover:bg-zinc-50'
          : 'bg-neutral-900 border-neutral-700 text-neutral-500 hover:bg-neutral-800'
      }`;
    }
    if (value === 'on') return `${base} bg-emerald-500/20 border-emerald-500 text-emerald-500`;
    if (value === 'off') return `${base} bg-red-500/15 border-red-500 text-red-500`;
    return `${base} bg-amber-500/20 border-amber-500 text-amber-500`;
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
      role="dialog"
      aria-modal="true"
      aria-label={t('multi.aria', { device: profile?.name || targetDevice })}
    >
      <div
        ref={ref}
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

        <div className="flex items-center gap-3 mb-3 pr-8">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('multi.title')}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {t('multi.summary', {
                bank,
                selected: selectedCount,
                occupied: occupiedCount,
                device: profile?.shortLabel || targetDevice,
              })}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          {flags.map((def) => (
            <div
              key={def.key}
              className={`flex items-center gap-2 rounded-xl border p-2 ${
                isLightMode
                  ? 'bg-white border-zinc-300'
                  : 'bg-neutral-950 border-neutral-800'
              }`}
            >
              <div className="w-24 sm:w-28 shrink-0">
                <span className="block text-[11px] font-mono font-bold">{def.label}</span>
                <span className="block text-[8px] font-mono opacity-55 leading-tight">
                  {t(def.titleKey)}
                </span>
              </div>
              <div className="flex flex-1 gap-1">
                {(['keep', 'on', 'off'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setStates((prev) => ({ ...prev, [def.key]: value }))}
                    aria-pressed={(states[def.key] || 'keep') === value}
                    className={stateButton(value, (states[def.key] || 'keep') === value)}
                  >
                    {value === 'keep' ? t('multi.keep') : value.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-3 text-[10px] font-mono opacity-60 leading-relaxed">
          {t('multi.note')}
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
          <button
            type="button"
            disabled={changeCount === 0 || occupiedCount === 0}
            onClick={() => {
              if (changeCount === 0 || occupiedCount === 0) return;
              onApply(changes);
            }}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl border text-xs font-mono font-bold transition-colors ${
              changeCount === 0 || occupiedCount === 0
                ? 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-not-allowed opacity-50'
                : 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-black cursor-pointer'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            {t('multi.apply', { count: occupiedCount })}
          </button>
        </div>
      </div>
    </div>
  );
};
