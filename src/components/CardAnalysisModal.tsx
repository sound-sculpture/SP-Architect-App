import React from 'react';
import { X, AlertTriangle, ShieldCheck, HardDrive, FileAudio, Layers } from 'lucide-react';
import { OgCardInventory } from '../audio/ogCardScan';
import { BankConflictAction } from '../audio/ogCardPlan';
import type { OgBank } from '../audio/sp404og';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface CardAnalysisModalProps {
  isLightMode?: boolean;
  deviceLabel: string;
  inventory: OgCardInventory;
  /** Pads in the app project, and how many of them land on an occupied slot. */
  appPads: number;
  conflicts: number;
  /** Card pads a merge would carry over untouched. */
  preservable: number;
  /** Banks where the project and the card want the same slot. */
  conflictsByBank: { bank: OgBank; appPads: number; conflicts: number }[];
  /** File name of the pad table, e.g. WVCINFO0.SPD or SMPINFO0.SP0. */
  tableLabel?: string;
  /** False for machines whose table is always rewritten whole. */
  supportsMerge?: boolean;
  onChoose: (
    choice: 'cancel' | 'replace' | 'merge' | 'integrate',
    actions?: Partial<Record<OgBank, BankConflictAction>>
  ) => void;
}

function mb(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const CardAnalysisModal: React.FC<CardAnalysisModalProps> = ({
  isLightMode = false,
  deviceLabel,
  inventory,
  appPads,
  conflicts,
  preservable,
  conflictsByBank,
  tableLabel = 'WVCINFO0.SPD',
  supportsMerge = true,
  onChoose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose: () => onChoose('cancel'), label: t('card.title') });
  const [actions, setActions] = React.useState<Partial<Record<OgBank, BankConflictAction>>>({});
  const actionFor = (bank: OgBank): BankConflictAction => actions[bank] ?? 'replace';
  const setAction = (bank: OgBank, action: BankConflictAction) =>
    setActions((current) => ({ ...current, [bank]: action }));
  const moving = conflictsByBank.filter((c) => actionFor(c.bank) === 'move');
  // Both "keep" and "move" leave the card pad in place: one skips the project
  // pad, the other relocates it. Only "replace" overwrites.
  const preservedBanks = conflictsByBank.filter((c) => actionFor(c.bank) !== 'replace');
  const effectivePreserved =
    preservable + preservedBanks.reduce((n, c) => n + c.conflicts, 0);
  const panel = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100';
  const sub = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const row = isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]';

  const lostBytes = inventory.orphanBytes;
  const hasLoss = inventory.orphans.length > 0;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoose('cancel');
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border flex flex-col overflow-hidden cursor-default ${panel}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-cyan-500" />
              {t('card.title', { device: deviceLabel })}
            </h2>
            <p className={`text-xs mt-1 ${sub}`}>
              {t('card.readOnly')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onChoose('cancel')}
            className={`shrink-0 p-1.5 rounded-lg border transition-colors cursor-pointer ${
              isLightMode ? 'border-zinc-300 hover:bg-zinc-200' : 'border-[#34383e] hover:bg-[#24272b]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`mt-3 rounded-xl border p-3 space-y-2 text-xs ${row}`}>
          <div className="flex items-center justify-between">
            <span className={`flex items-center gap-2 ${sub}`}>
              <Layers className="w-3.5 h-3.5" /> {t('card.padTable')}
            </span>
            <span className="font-mono">
              {inventory.hasTable ? `${tableLabel} · ${inventory.tableBytes} B` : t('card.notFound')}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={`flex items-center gap-2 ${sub}`}>
              <FileAudio className="w-3.5 h-3.5" /> {t('card.padsOnCard')}
            </span>
            <span className="font-mono">
              {t('card.usedEmpty', { used: inventory.usedSlots, empty: inventory.emptySlots })}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={`pl-5.5 ${sub}`}>{t('card.audioIndexed')}</span>
            <span className="font-mono">{mb(inventory.indexedBytes)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className={`pl-5.5 ${sub}`}>{t('card.yourProject')}</span>
            <span className="font-mono">
              {t('card.pads', { count: appPads })}
              {conflicts > 0 ? t('card.conflicts', { count: conflicts }) : ''}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className={`pl-5.5 ${sub}`}>{t('card.audioNotIndexed')}</span>
            <span className={`font-mono ${hasLoss ? 'text-amber-500 font-bold' : ''}`}>
              {t('card.filesSize', { count: inventory.orphans.length, size: mb(inventory.orphanBytes) })}
            </span>
          </div>
        </div>

        {inventory.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 text-[11px] text-amber-500">
            {inventory.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
            hasLoss
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-600'
              : isLightMode
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
          }`}
        >
          {hasLoss ? (
            <>
              {t('card.lossWarning', { files: inventory.orphans.length, size: mb(lostBytes) })}
            </>
          ) : (
            <>
              <ShieldCheck className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
              {t('card.noLoss')}
            </>
          )}
        </div>

        {conflictsByBank.length > 0 && (
          <div className="mt-3">
            <div className={`text-[11px] font-mono font-bold mb-1.5 ${sub}`}>
              {t('card.slotConflicts')}
            </div>
            <div className="space-y-1.5">
              {conflictsByBank.map(({ bank, appPads, conflicts }) => (
                <div
                  key={bank}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] ${row}`}
                >
                  <span className="font-mono font-bold w-4">{bank}</span>
                  <span className={`${sub} flex-1`}>
                    {t('card.collide', { conflicts, pads: appPads })}
                  </span>
                  <div className="flex gap-1">
                    {/* A machine whose table is rewritten whole (SP-303) cannot honour
                        Keep or Move: offering them silently did nothing. */}
                    {!supportsMerge && (
                      <span className={`text-[10px] font-mono ${sub}`}>{t('card.overwritten')}</span>
                    )}
                    {supportsMerge && ([
                      ['replace', t('guide.analysis.replace')],
                      ['keep', t('guide.analysis.keep')],
                      ['move', t('guide.analysis.move')],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setAction(bank, value)}
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                          actionFor(bank) === value
                            ? 'border-amber-500 bg-amber-500/20 text-amber-600'
                            : isLightMode
                              ? 'border-zinc-300 bg-white text-zinc-500'
                              : 'border-neutral-700 bg-neutral-900 text-neutral-500'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {moving.length > 0 && (
              <p className={`mt-1 text-[10px] ${sub}`}>
                {t('card.moveNote')}
              </p>
            )}
          </div>
        )}

        {!supportsMerge ? (
          <p className={`mt-3 text-[11px] leading-relaxed ${sub}`}>
            {t('card.noMergeNote')}
          </p>
        ) : preservable > 0 ? (
          <p className={`mt-3 text-[11px] leading-relaxed ${sub}`}>
            {t('card.mergeNote', { count: preservable })}
          </p>
        ) : (
          <p className={`mt-3 text-[11px] leading-relaxed ${sub}`}>
            {t('card.noHealthyNote')}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2">
          {inventory.usedSlots > 0 && (
            <button
              type="button"
              onClick={() => onChoose('integrate')}
              className={`w-full py-2 rounded-xl border text-xs font-mono font-bold cursor-pointer ${
                isLightMode
                  ? 'border-zinc-400 bg-white text-zinc-700 hover:bg-zinc-100'
                  : 'border-neutral-600 bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
              }`}
            >
              {t('card.loadPads', { count: inventory.usedSlots })}
            </button>
          )}
          {appPads > 0 && effectivePreserved > 0 && (
            <button
              type="button"
              onClick={() => onChoose('merge', actions)}
              className="w-full py-2 rounded-xl border text-xs font-mono font-bold cursor-pointer border-emerald-500 bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25"
            >
              {t('card.mergeKeep', { count: effectivePreserved })}
            </button>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onChoose('cancel')}
              className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                  : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
              }`}
            >
              {t('common.cancel')}
            </button>
            {appPads > 0 && (
            <button
              type="button"
              onClick={() => onChoose('replace')}
              className={`flex-1 py-2 rounded-xl border text-xs font-mono font-bold cursor-pointer ${
                hasLoss
                  ? 'border-amber-500 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25'
                  : 'border-cyan-500 bg-cyan-500/15 text-cyan-500 hover:bg-cyan-500/25'
              }`}
            >
              {t('card.replaceIndex')}
            </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
