import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import {
  BankId,
  ALL_BANK_IDS,
  ProjectBanks,
  MK2_MUTE_GROUP_NAMES,
  MK2_MUTE_GROUP_COLORS,
  MK2_BUS_NAMES,
  MK2_BUS_COLORS,
} from '../types/sp404';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

export type Mk2MatrixMode = 'mute' | 'link' | 'bus';

type Mk2MatrixPatch = {
  muteGroup?: number;
  linkGroup?: number;
  bus?: 0 | 1 | 2;
};

interface Mk2GroupMatrixModalProps {
  banks: ProjectBanks;
  isLightMode?: boolean;
  initialMode?: Mk2MatrixMode;
  currentBank?: BankId;
  selectedPads?: number[];
  onAssign: (bank: BankId, pad: number, patch: Mk2MatrixPatch) => void;
  onAssignMany?: (bank: BankId, pads: number[], patch: Mk2MatrixPatch) => void;
  onClose: () => void;
}

const MODES: Array<{ id: Mk2MatrixMode; label: string; title: string }> = [
  { id: 'mute', label: 'MUTE', title: 'Mute groups (A–J, 16 pads max)' },
  { id: 'link', label: 'LINK', title: 'Pad-link groups (A–J, 4 pads max)' },
  { id: 'bus', label: 'BUS', title: 'Effect bus: DRY / BUS 1 / BUS 2' },
];

/**
 * Assign mute groups (A-J, device-verified +0x1C), pad-link groups (+0x4C)
 * and the effect bus (DRY/BUS 1/BUS 2, +0x50) across all banks.
 *
 * The matrix works in two ways:
 *  - click any populated pad to assign the selected value;
 *  - select pads in Edit Mode, then use "Apply to selected" for a batch.
 */
export const Mk2GroupMatrixModal: React.FC<Mk2GroupMatrixModalProps> = ({
  banks,
  isLightMode = false,
  initialMode = 'mute',
  currentBank = 'A',
  selectedPads = [],
  onAssign,
  onAssignMany,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('matrix.aria') });
  const [mode, setMode] = useState<Mk2MatrixMode>(initialMode);
  const [selected, setSelected] = useState<number>(initialMode === 'mute' ? 1 : initialMode === 'bus' ? 1 : 0);

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  const isBus = mode === 'bus';
  const palette = isBus ? MK2_BUS_NAMES : MK2_MUTE_GROUP_NAMES;
  const max = isBus ? 2 : 10;

  const counts = useMemo(() => {
    const out = new Array<number>(11).fill(0);
    if (isBus) return out;
    for (const b of ALL_BANK_IDS) {
      for (let p = 1; p <= 16; p++) {
        const sample = banks[b]?.[p];
        if (!sample?.mk2) continue;
        const g = mode === 'mute' ? sample.mk2.muteGroup : sample.mk2.linkGroup;
        if (g > 0 && g < out.length) out[g]++;
      }
    }
    return out;
  }, [banks, isBus, mode]);

  const colorFor = (g: number) => (isBus ? MK2_BUS_COLORS[g] : MK2_MUTE_GROUP_COLORS[g]);
  const labelFor = (g: number) => (isBus ? MK2_BUS_NAMES[g] : MK2_MUTE_GROUP_NAMES[g]);

  const patch: Mk2MatrixPatch = isBus
    ? { bus: selected as 0 | 1 | 2 }
    : mode === 'mute'
    ? { muteGroup: selected }
    : { linkGroup: selected };

  const selectedLabel = isBus
    ? MK2_BUS_NAMES[selected as 0 | 1 | 2]
    : `${mode === 'mute' ? 'Mute' : 'Link'} ${MK2_MUTE_GROUP_NAMES[selected]}`;

  const switchMode = (next: Mk2MatrixMode) => {
    setMode(next);
    // MUTE starts on A, BUS on BUS 1, LINK on OFF (so it is easy to clear).
    setSelected(next === 'link' ? 0 : 1);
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
        className={`relative w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default outline-none ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100'
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:bg-zinc-200' : 'text-neutral-400 hover:bg-neutral-800'
          }`}
          title={t('matrix.close')}
        >
          <X className="w-5 h-5" />
        </button>

        <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base">
          MK2 MUTE / LINK / BUS MATRIX
        </h3>
        <p className="text-[11px] font-mono text-amber-500 mb-3">
          Pick a value, then click a pad. Click it again to clear it (OFF / DRY). Click the selected
          chip a second time to go back to OFF. Mute groups are A–J (16 pads max), link groups A–J
          (4 pads max), bus is DRY / BUS 1 / BUS 2.
        </p>

        {/* Mode + palette */}
        <div className="flex flex-wrap items-center gap-1.5 mb-2">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => switchMode(m.id)}
              title={m.title}
              className={`px-3 py-1 rounded-lg text-xs font-mono font-bold border cursor-pointer ${
                mode === m.id
                  ? 'bg-amber-500 text-black border-amber-500'
                  : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
              }`}
            >
              {m.label}
            </button>
          ))}
          <span className="w-2" />
          {palette.slice(0, max + 1).map((label, g) => {
            const color = colorFor(g);
            const active = selected === g;
            const off = g === 0 && !isBus;
            return (
              <button
                key={`${mode}-${g}`}
                type="button"
                onClick={() => setSelected(prev => (prev === g ? 0 : g))}
                title={
                  isBus
                    ? `Effect bus ${label}`
                    : g === 0
                    ? mode === 'mute'
                      ? 'No mute group'
                      : 'No link'
                    : `${mode === 'mute' ? 'Mute' : 'Link'} group ${label}`
                }
                className={`w-7 h-7 rounded-lg text-[11px] font-mono font-bold border-2 cursor-pointer ${
                  active ? 'ring-2 ring-amber-400 scale-110' : 'opacity-80 hover:opacity-100'
                } ${isLightMode ? 'border-zinc-400' : 'border-neutral-600'}`}
                style={off ? undefined : { backgroundColor: color, color: '#000' }}
              >
                {isBus && g === 0 ? 'D' : label}
              </button>
            );
          })}
        </div>

        {!isBus && (
          <div className="flex flex-wrap items-center gap-1 mb-3 text-[9px] font-mono">
            <span className="text-neutral-500">Pads per group:</span>
            {palette.slice(1).map((label, idx) => {
              const g = idx + 1;
              const count = counts[g];
              const over = mode === 'link' ? count > 4 : count > 16;
              return (
                <span
                  key={`count-${mode}-${g}`}
                  className={`px-1 rounded border ${
                    over
                      ? 'border-red-500/60 bg-red-500/15 text-red-400'
                      : isLightMode
                      ? 'border-zinc-300 text-zinc-600'
                      : 'border-neutral-700 text-neutral-400'
                  }`}
                  title={over ? `${label} is over the hardware limit` : `${label}: ${count} pad(s)`}
                >
                  {label}:{count}
                  {over ? ' ⚠' : ''}
                </span>
              );
            })}
          </div>
        )}

        {onAssignMany && selectedPads.length > 0 && (
          <div
            className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-2 ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <div className="text-[10px] font-mono">
              <span className="font-bold text-amber-500">Batch:</span>{' '}
              {selectedPads.length} selected pad{selectedPads.length > 1 ? 's' : ''} in bank [{currentBank}]
              <span className="text-neutral-500"> → {selectedLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => onAssignMany(currentBank, selectedPads, patch)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[10px] font-mono font-bold cursor-pointer"
            >
              APPLY TO SELECTED
            </button>
          </div>
        )}

        {/* 10 banks as 4x4 grids in app reading order (1-4 top row, 13-16 bottom) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          {ALL_BANK_IDS.map((bank) => (
            <div
              key={bank}
              className={`rounded-xl border p-1.5 ${isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}
            >
              <div className="text-center text-xs font-mono font-bold text-amber-500 mb-1">{bank}</div>
              <div className="grid grid-cols-4 gap-1">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((pad) => {
                  const sample = banks[bank]?.[pad];
                  const g = isBus
                    ? sample?.mk2?.bus ?? 1
                    : mode === 'mute'
                    ? sample?.mk2?.muteGroup ?? 0
                    : sample?.mk2?.linkGroup ?? 0;
                  const color = sample ? colorFor(g) : undefined;
                  const gLabel = labelFor(g);
                  return (
                    <button
                      key={pad}
                      type="button"
                      disabled={!sample}
                      title={
                        sample
                          ? `${bank}${String(pad).padStart(2, '0')} ${sample.name} — ${
                              isBus
                                ? `bus ${gLabel}`
                                : mode === 'mute'
                                ? `mute ${gLabel}`
                                : `link ${gLabel}`
                            }`
                          : `${bank}${String(pad).padStart(2, '0')} empty`
                      }
                      onClick={() => {
                        if (!sample) return;
                        // Clicking a pad that already carries the chosen value
                        // clears it (back to OFF / DRY): no need to go back
                        // through the OFF chip just to reset one pad.
                        const already = selected !== 0 && g === selected;
                        onAssign(
                          bank,
                          pad,
                          already
                            ? isBus
                              ? { bus: 0 }
                              : mode === 'mute'
                              ? { muteGroup: 0 }
                              : { linkGroup: 0 }
                            : patch
                        );
                      }}
                      className={`h-7 rounded text-[10px] font-mono font-bold border transition-all ${
                        !sample
                          ? 'opacity-20 cursor-not-allowed'
                          : 'cursor-pointer hover:ring-2 hover:ring-amber-400'
                      } ${isLightMode ? 'border-zinc-300' : 'border-neutral-700'}`}
                      style={
                        sample && color
                          ? { backgroundColor: color, color: '#000', borderColor: color }
                          : undefined
                      }
                    >
                      {pad}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full mt-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-mono font-bold cursor-pointer"
        >
          Done
        </button>
      </div>
    </div>
  );
};
