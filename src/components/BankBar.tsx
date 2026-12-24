import React, { useEffect, useMemo, useState } from 'react';
import { BankId, DeviceId, DEVICE_PROFILES, ProjectBanks } from '../types/sp404';
import { collectDroppedFiles, isImportableFile } from '../audio/importService';
import { countPadMatches } from '../utils/padSearch';
import { useI18n } from '../i18n';

interface BankBarProps {
  targetDevice: DeviceId;
  currentBank: BankId;
  onSelectBank: (bank: BankId) => void;
  banks: ProjectBanks;
  isLightMode: boolean;
  onDropFilesOnBank: (bank: BankId, files: File[]) => void;
  onDropPadOnBank: (sourceBank: BankId, sourcePad: number, targetBank: BankId) => void;
  filterQuery: string;
  onFilterChange: (query: string) => void;
}

export const BankBar: React.FC<BankBarProps> = ({
  targetDevice,
  currentBank,
  onSelectBank,
  banks,
  isLightMode,
  onDropFilesOnBank,
  onDropPadOnBank,
  filterQuery,
  onFilterChange,
}) => {
  const { t } = useI18n();
  const [dragOverBank, setDragOverBank] = useState<BankId | null>(null);
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setIsPhone(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const availableBanks = profile.banks;
  const padCount = profile.padCount;
  const activeFilter = filterQuery.trim();
  const matchCount = activeFilter
    ? countPadMatches(banks, availableBanks, padCount, activeFilter)
    : 0;

  /**
   * On a phone, banks are paired like the hardware (A/F, B/G, C/H, D/I, E/J)
   * so the strip stays on one row and leaves room for the waveform bar.
   * Modules with four banks keep one button per bank.
   */
  const bankGroups = useMemo<BankId[][]>(() => {
    if (!isPhone || availableBanks.length <= 5) return availableBanks.map((bank) => [bank]);
    const half = Math.ceil(availableBanks.length / 2);
    const first = availableBanks.slice(0, half);
    const second = availableBanks.slice(half);
    return first.map((bank, index) => (second[index] ? [bank, second[index]] : [bank]));
  }, [isPhone, availableBanks]);

  /** Which bank a tap on a group selects. */
  const resolveGroupTarget = (group: BankId[]): BankId => {
    if (group.length === 1) return group[0];
    if (group.includes(currentBank)) {
      // Already on one of the pair: switch to the sibling (A <-> F).
      return group.find((bank) => bank !== currentBank) || group[0];
    }
    // Other pair: stay in the same half as the current bank (C -> G, A -> C).
    const half = Math.ceil(availableBanks.length / 2);
    const currentIndex = availableBanks.indexOf(currentBank);
    return currentIndex >= half ? group[1] : group[0];
  };

  const handleDragOver = (e: React.DragEvent, bank: BankId) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverBank(bank);
  };

  const handleDragLeave = (e: React.DragEvent, bank: BankId) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragOverBank === bank) {
      setDragOverBank(null);
    }
  };

  const handleDrop = async (e: React.DragEvent, bank: BankId) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverBank(null);

    const dragData = e.dataTransfer.getData('application/sp404-pad');
    if (dragData) {
      try {
        const { sourceBank, sourcePad } = JSON.parse(dragData);
        if (sourceBank && sourcePad) {
          onDropPadOnBank(sourceBank, sourcePad, bank);
          return;
        }
      } catch {
        // Fallback
      }
    }

    const filesArray = (await collectDroppedFiles(e.dataTransfer)).filter(isImportableFile);
    if (filesArray.length > 0) {
      onDropFilesOnBank(bank, filesArray);
    }
  };

  // Determine grid columns based on bank count
  const getGridColsClass = () => {
    if (availableBanks.length <= 4) return 'grid-cols-4';
    if (availableBanks.length <= 8) return 'grid-cols-4 sm:grid-cols-8';
    return 'grid-cols-5 sm:grid-cols-10';
  };

  return (
    <div
      className={`sp-ui-panel w-full rounded-xl p-1.5 sm:p-2 border shadow-sm transition-colors shrink-0 ${
        isLightMode
          ? 'bg-zinc-200/90 border-zinc-300 text-zinc-800'
          : 'bg-[#1b1d20] border-[#2e3136] text-neutral-100'
      }`}
    >
      {/* Pas de titre : la rangée de banques se lit d'elle-même, et la banque
          active est déjà signalée par la pastille blanche et le pied de page. */}
      <div className={`grid ${getGridColsClass()} gap-1 sm:gap-1.5 rounded-2xl p-1 ${
        isLightMode ? 'bg-black/[0.035]' : 'bg-white/[0.045]'
      }`}>
        {bankGroups.map((group) => {
          // The bank the button displays and acts on.
          const isSelectedGroup = group.includes(currentBank);
          // Counter + drop target: the bank a tap on this pair would select.
          const displayBank = isSelectedGroup ? currentBank : resolveGroupTarget(group);
          const isSelected = displayBank === currentBank;
          const isHovered = dragOverBank === displayBank;
          const bankPads = banks[displayBank] || {};
          const assignedCount = Object.values(bankPads).filter(Boolean).length;
          const hasSamples = assignedCount > 0;
          // Banks the card cannot hold (A/B on the SP-303 and SP-404 family)
          // are still usable pads, but they only ever live in the machine.
          const onCard = !profile.cardBanks || profile.cardBanks.includes(displayBank);

          return (
            <button
              key={isPhone ? `${group.join('-')}-${currentBank}` : group.join('-')}
              type="button"
              aria-label={t('bank.selectAria', {
                bank: group.join('/'),
                count: assignedCount,
                total: padCount,
                internal: onCard ? '' : t('bank.internalSuffix'),
              })}
              title={
                onCard
                  ? undefined
                  : t('bank.internalTitle', { bank: displayBank })
              }
              aria-pressed={isSelected}
              onClick={() => onSelectBank(resolveGroupTarget(group))}
              onDragOver={(e) => handleDragOver(e, displayBank)}
              onDragLeave={(e) => handleDragLeave(e, displayBank)}
              onDrop={(e) => handleDrop(e, displayBank)}
              data-bank-state={isSelected ? 'selected' : hasSamples ? 'has' : 'empty'}
              className={`sp-bank-tab group relative flex flex-col items-center justify-center py-1 sm:py-1.5 px-1 rounded-lg border transition-all duration-100 select-none cursor-pointer ${
                isPhone ? 'max-sm:py-1' : ''
              } ${
                isPhone && isSelected ? 'sp-bank-pulse' : ''
              } ${
                isHovered
                  ? 'ring-2 ring-amber-400 bg-amber-500/30 scale-105 border-amber-400'
                  : isSelected
                  ? isLightMode
                    ? 'bg-[var(--dev-accent)] border-transparent shadow-sm text-black/85'
                    : 'bg-gradient-to-b from-amber-500/25 via-[#23262a] to-[#181a1c] border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.4)]'
                  : isLightMode
                  ? 'bg-transparent hover:bg-white/70 border-transparent text-zinc-700'
                  : 'bg-[#212428] hover:bg-[#282c32] border-[#2f333a] text-neutral-300 shadow-inner'
              }${onCard ? '' : ' opacity-70 border-dashed'}`}
            >
              {isPhone ? (
                <>
                  {/* Filled bank marker (the counter is gone on a phone). */}
                  {hasSamples && !isSelected && (
                    <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500" />
                  )}
                  {/* Paired letters: the active one is highlighted. */}
                  <div className="flex items-baseline justify-center gap-0.5 font-['Chakra_Petch',_sans-serif] font-bold text-[15px] leading-none">
                    {group.map((bank, index) => (
                      <React.Fragment key={bank}>
                        {index > 0 && <span className="text-[10px] opacity-40">/</span>}
                        <span className={bank === currentBank ? (isLightMode ? 'text-black' : 'text-white') : 'opacity-40'}>
                          {bank}
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  {/* LED dot */}
                  <div
                    className={`w-1.5 h-1.5 rounded-full mb-0.5 transition-all ${
                      isSelected
                        ? 'bg-black/55'
                        : hasSamples
                        ? 'bg-amber-600/80'
                        : isLightMode
                        ? 'bg-zinc-300'
                        : 'bg-[#151719]'
                    }`}
                  />

                  {/* Bank character */}
                  <div className="flex items-center justify-center font-['Chakra_Petch',_sans-serif] font-bold text-sm sm:text-base leading-none">
                    <span className={isSelected ? (isLightMode ? 'text-black' : 'text-white') : ''}>
                      {displayBank}
                    </span>
                  </div>

                  {/* Counter */}
                  <div className="text-[9px] font-mono leading-tight mt-0.5">
                    <span
                      className={
                        assignedCount > 0
                          ? isSelected
                            ? (isLightMode ? 'text-black font-bold' : 'text-white font-bold')
                            : 'text-amber-600/90 font-medium'
                          : 'opacity-40'
                      }
                    >
                      {assignedCount}/{padCount}
                    </span>
                    {!onCard && (
                      <span
                        className={`ml-1 px-0.5 rounded-sm border text-[7px] font-bold tracking-wide align-middle ${
                          isLightMode
                            ? 'border-black/40 text-black'
                            : 'border-white/40 text-white/80'
                        }`}
                      >
                        INT
                      </span>
                    )}
                  </div>
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
