import React, { useState } from 'react';
import { CheckSquare, Square, MoveRight, Copy, Trash2, X, SlidersHorizontal, AudioLines, LayoutGrid, Undo2, Redo2, ListMusic, Search, Monitor, Usb } from 'lucide-react';
import { useI18n } from '../i18n';
import { BankId, Mk2BankDefaults, SxBankDefaults, OgBankDefaults, Sp303BankDefaults, Sp555BankDefaults } from '../types/sp404';

interface EditBarProps {
  currentBank: BankId;
  isEditMode: boolean;
  onToggleEditMode: () => void;
  selectedPads: number[];
  totalAssignedInBank: number;
  isLightMode?: boolean;
  setView: 'bank' | 'all';
  onToggleView: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  mk2BankState?: Mk2BankDefaults;
  onToggleMk2BankKey?: (key: 'gate' | 'loop' | 'tempoDown' | 'tempoUp') => void;
  onSetMk2BankTempo?: (tempo: number) => void;
  sxBankState?: SxBankDefaults;
  onToggleSxBankKey?: (key: 'gate' | 'loop' | 'reverse') => void;
  ogBankState?: OgBankDefaults;
  onToggleOgBankKey?: (key: 'gate' | 'loop' | 'reverse') => void;
  sp303BankState?: Sp303BankDefaults;
  onToggleSp303BankKey?: (key: 'gate' | 'loop' | 'reverse') => void;
  sp555BankState?: Sp555BankDefaults;
  onToggleSp555BankKey?: (key: 'gate' | 'loop' | 'reverse') => void;
  onOpenGroups?: (mode: 'mute' | 'link' | 'bus') => void;
  /** MK2 only: switch the main area to the patterns view. */
  onTogglePatterns?: () => void;
  patternsActive?: boolean;
  /** MK2 only: switch the main area to the screens editor. */
  onToggleScreens?: () => void;
  screensActive?: boolean;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onOpenMoveModal: (isCopy: boolean) => void;
  onOpenPadParams?: () => void;
  /** Host-side audio editing over the whole selection. */
  onOpenAudioTools?: () => void;
  /** Send the selected pads to the MK2 (LIVE + connected). */
  canSendMk2?: boolean;
  onSendSelectedToMk2?: () => void;
  onDeleteSelected: () => void;
  onClearBank: () => void;
  /** Empty every bank of the current module (undoable). */
  onClearAllBanks?: () => void;
  filterQuery?: string;
  onFilterChange?: (query: string) => void;
  /** Pad-level flags for the current target (iPhone/iPad only). */
  padFlags?: { gate: 'on' | 'off' | 'mixed' | null; loop: 'on' | 'off' | 'mixed' | null; reverse: 'on' | 'off' | 'mixed' | null };
  onTogglePadFlag?: (flag: 'gate' | 'loop' | 'reverse') => void;
  showPadFlags?: boolean;
}

export const EditBar: React.FC<EditBarProps> = ({
  currentBank,
  isEditMode,
  onToggleEditMode,
  selectedPads,
  totalAssignedInBank,
  isLightMode = false,
  setView,
  onToggleView,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  mk2BankState,
  onToggleMk2BankKey,
  onSetMk2BankTempo,
  sxBankState,
  onToggleSxBankKey,
  ogBankState,
  onToggleOgBankKey,
  sp303BankState,
  onToggleSp303BankKey,
  sp555BankState,
  onToggleSp555BankKey,
  onOpenGroups,
  onTogglePatterns,
  patternsActive = false,
  onToggleScreens,
  screensActive = false,
  onSelectAll,
  onDeselectAll,
  onOpenMoveModal,
  onOpenPadParams,
  onOpenAudioTools,
  canSendMk2 = false,
  onSendSelectedToMk2,
  onDeleteSelected,
  onClearBank,
  onClearAllBanks,
  filterQuery,
  onFilterChange,
  padFlags,
  onTogglePadFlag,
  showPadFlags = false,
}) => {
  const { t } = useI18n();
  const count = selectedPads.length;
  const [editingTempo, setEditingTempo] = useState(false);
  const [tempoDraft, setTempoDraft] = useState('');
  const bankTempo = mk2BankState?.tempo ?? 120;
  const [flagTarget, setFlagTarget] = React.useState<'bank' | 'pad'>('pad');

  const commitTempo = () => {
    const v = Number(tempoDraft);
    if (!Number.isNaN(v) && onSetMk2BankTempo) {
      onSetMk2BankTempo(Math.max(40, Math.min(300, Math.round(v))));
    }
    setEditingTempo(false);
  };

  const padFlagButtons = padFlags ? (
    <div className="flex items-center gap-1">
      {(['gate', 'loop', 'reverse'] as const).map((flag) => {
        const state = padFlags[flag];
        const shortLabel = t(flag === 'gate' ? 'pad.gate' : flag === 'loop' ? 'pad.loop' : 'pad.reverse');
        return (
          <button
            key={flag}
            type="button"
            disabled={state === null}
            onClick={() => onTogglePadFlag?.(flag)}
            className={`px-2 py-0.5 max-sm:px-1.5 max-sm:text-[9px] h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold whitespace-nowrap transition-colors ${
              state === null ? 'opacity-35 cursor-not-allowed' : 'cursor-pointer'
            } ${
              state === 'on' || state === 'mixed'
                ? 'bg-[var(--dev-accent)] text-black/85'
                : isLightMode
                ? 'bg-white/70 text-zinc-600'
                : 'bg-white/[0.06] text-neutral-400'
            } ${state === 'mixed' ? 'ring-1 ring-amber-500' : ''}`}
          >
            {flag === 'reverse' ? (
              <>
                <span className="max-sm:hidden">{shortLabel}</span>
                <span className="sm:hidden">REV</span>
              </>
            ) : (
              shortLabel
            )}
            {state === 'mixed' ? ' ±' : ''}
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <div
      role="toolbar"
      aria-label={t('edit.aria')}
      className={`sp-ui-panel w-full flex ${
        mk2BankState ? 'flex-wrap' : 'flex-nowrap overflow-hidden max-sm:flex-wrap max-sm:overflow-visible'
      } items-center justify-between gap-1 py-1 px-2 rounded-lg border transition-colors shrink-0 ${
        isLightMode
          ? 'bg-zinc-200/90 border-zinc-300 text-zinc-900'
          : 'bg-[#1b1d20] border-[#2e3136] text-neutral-100'
      }`}
    >
      {/* Left: Mode Toggle */}
      <div className={mk2BankState
        ? 'flex items-center gap-1.5 max-sm:flex-wrap max-sm:w-full max-sm:gap-1'
        : 'sp-editbar-left flex items-center gap-1.5 max-sm:flex-wrap max-sm:gap-1'}>
        <button
          type="button"
          onClick={onToggleEditMode}
          className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold transition-all cursor-pointer ${
            isEditMode
              ? 'bg-amber-500 text-black shadow-sm'
              : isLightMode
              ? 'bg-[var(--dev-accent)] text-black/85 shadow-sm'
              : 'bg-white/[0.06] hover:bg-white/[0.10] text-neutral-300'
          }`}
        >
          <SlidersHorizontal className="w-3 h-3" />
          <span>{isEditMode ? t('edit.on') : t('edit.off')}</span>
        </button>

        {/* Set view toggle: single bank 4x4 vs all banks */}
        <button
          type="button"
          onClick={onToggleView}
          title={setView === 'all' ? t('edit.singleView') : t('edit.allView')}
          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold transition-all cursor-pointer ${
            setView === 'all'
              ? 'bg-amber-500 text-black shadow-sm'
              : isLightMode
              ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-800 border border-zinc-300'
              : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border border-[#353941]'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" />
        </button>

        {/* MK2 patterns view toggle */}
        {onTogglePatterns && (
          <button
            type="button"
            onClick={onTogglePatterns}
            title={t('patterns.title')}
            aria-pressed={patternsActive}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold transition-all cursor-pointer ${
              patternsActive
                ? 'bg-amber-500 text-black shadow-sm'
                : isLightMode
                ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-800 border border-zinc-300'
                : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border border-[#353941]'
            }`}
          >
            <ListMusic className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{t('patterns.tab')}</span>
          </button>
        )}

        {/* MK2 screens toggle */}
        {onToggleScreens && (
          <button
            type="button"
            onClick={onToggleScreens}
            title={t('screens.title')}
            aria-pressed={screensActive}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-semibold transition-all cursor-pointer ${
              screensActive
                ? 'bg-amber-500 text-black shadow-sm'
                : isLightMode
                ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-800 border border-zinc-300'
                : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border-[#353941]'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{t('screens.tab')}</span>
          </button>
        )}

        {/* Undo/redo pad edits */}
        <div className="flex items-center gap-0.5 ml-0.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title={t('edit.undo')}
            aria-label={t('edit.undo')}
            className={`h-5 w-5 flex items-center justify-center rounded border transition-colors ${
              canUndo
                ? isLightMode
                  ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-700 border-zinc-300 cursor-pointer'
                  : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border-[#353941] cursor-pointer'
                : 'bg-transparent text-neutral-600 border-transparent cursor-not-allowed opacity-35'
            }`}
          >
            <Undo2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title={t('edit.redo')}
            aria-label={t('edit.redo')}
            className={`h-5 w-5 flex items-center justify-center rounded border transition-colors ${
              canRedo
                ? isLightMode
                  ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-700 border-zinc-300 cursor-pointer'
                  : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border-[#353941] cursor-pointer'
                : 'bg-transparent text-neutral-600 border-transparent cursor-not-allowed opacity-35'
            }`}
          >
            <Redo2 className="w-3 h-3" />
          </button>
        </div>

        {showPadFlags && (
          <div className="hidden sm:flex items-center gap-0.5 p-0.5 rounded-full bg-black/5 dark:bg-white/[0.06]">
            {(['bank', 'pad'] as const).map((target) => (
              <button
                key={target}
                type="button"
                onClick={() => setFlagTarget(target)}
                aria-pressed={flagTarget === target}
                className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold cursor-pointer ${
                  flagTarget === target
                    ? 'bg-[var(--dev-accent)] text-black/85'
                    : isLightMode
                    ? 'text-zinc-500'
                    : 'text-neutral-500'
                }`}
              >
                {target === 'bank' ? 'BANK' : 'PAD'}
              </button>
            ))}
          </div>
        )}

        {showPadFlags && onFilterChange && (
          <label
            title={t('edit.filter')}
            className={`hidden max-sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full cursor-text ${
              isLightMode ? 'bg-white/70 text-zinc-800' : 'bg-white/[0.06] text-neutral-200'
            }`}
          >
            <Search className="w-3 h-3 opacity-60 shrink-0" aria-hidden="true" />
            <input
              type="search"
              value={filterQuery ?? ''}
              onChange={(e) => onFilterChange(e.target.value)}
              aria-label={t('edit.filter')}
              placeholder=""
              className="w-8 min-w-0 bg-transparent text-[11px] font-mono focus:outline-none focus:w-20"
            />
          </label>
        )}
        {showPadFlags && <span className="w-full h-0 min-[900px]:hidden" aria-hidden="true" />}
        {showPadFlags && (
          <div className="hidden max-sm:flex items-center gap-0.5 p-0.5 rounded-full bg-black/5 dark:bg-white/[0.06] shrink-0">
            {(['bank', 'pad'] as const).map((target) => (
              <button
                key={target}
                type="button"
                onClick={() => setFlagTarget(target)}
                aria-pressed={flagTarget === target}
                className={`px-1 h-4 rounded-full text-[9px] font-mono font-bold cursor-pointer ${
                  flagTarget === target
                    ? 'bg-[var(--dev-accent)] text-black/85'
                    : isLightMode
                    ? 'text-zinc-500'
                    : 'text-neutral-500'
                }`}
              >
                {target === 'bank' ? 'BANK' : 'PAD'}
              </button>
            ))}
          </div>
        )}
        {showPadFlags && flagTarget === 'pad' && padFlagButtons}
        {showPadFlags && flagTarget === 'pad' && onOpenGroups && (
          <button
            type="button"
            onClick={() => onOpenGroups('bus')}
            title={t('edit.busTitle')}
            className={`hidden max-sm:flex items-center gap-1 px-1 max-sm:text-[9px] h-6 max-sm:h-5 leading-none rounded border text-[10px] font-mono font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              isLightMode
                ? 'bg-emerald-500/20 text-emerald-700 border-emerald-500/50'
                : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/50'
            }`}
          >
            {t('edit.bus')}
          </button>
        )}
        {showPadFlags && flagTarget === 'pad' && onOpenGroups && (
          <div className="hidden max-sm:flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenGroups('mute')}
              title={t('edit.muteGroupsTitle')}
              className={`flex items-center gap-1 px-1 max-sm:text-[9px] h-6 max-sm:h-5 leading-none rounded border text-[10px] font-mono font-semibold cursor-pointer whitespace-nowrap ${
                isLightMode
                  ? 'bg-amber-500 text-amber-950 border-amber-500 font-bold'
                  : 'bg-amber-500/25 text-amber-200 border-amber-500/60'
              }`}
            >
              {t('edit.muteShort')}
            </button>
            <button
              type="button"
              onClick={() => onOpenGroups('link')}
              title={t('edit.padLinkTitle')}
              className={`flex items-center gap-1 px-1 max-sm:text-[9px] h-6 max-sm:h-5 leading-none rounded border text-[10px] font-mono font-semibold cursor-pointer whitespace-nowrap ${
                isLightMode
                  ? 'bg-cyan-500/20 text-cyan-700 border-cyan-500/50'
                  : 'bg-cyan-500/20 text-cyan-400 border-cyan-500/50'
              }`}
            >
              {t('edit.linkShort')}
            </button>
          </div>
        )}

        {/* MK2 per-bank defaults (OFF by default): GATE/LOOP + TEMPO */}
        {mk2BankState && onToggleMk2BankKey && (
          <div className="flex items-center gap-1 ml-1" title={t('edit.bankDefaults', { bank: currentBank })}>
              {(!showPadFlags || flagTarget === 'bank') && (['gate', 'loop'] as const).map((key) => {
              const on = mk2BankState[key];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onToggleMk2BankKey(key)}
                  className={`px-2 max-sm:px-1 max-sm:text-[9px] max-sm:flex-1 max-sm:text-center h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                        on
                          ? 'bg-[var(--dev-accent)] text-black/85'
                          : isLightMode
                          ? 'bg-white/70 text-zinc-600 hover:bg-white'
                          : 'bg-white/[0.06] text-neutral-400 hover:bg-white/[0.10]'
                      }`}
                >
                  {(key === 'gate' ? t('pad.gate') : t('pad.loop'))}{' '}
                  <span className="max-sm:hidden">{on ? 'ON' : 'OFF'}</span>
                </button>
              );
            })}
            {/* Tempo compact : une seule pastille, double-clic pour saisir.
                Sorti de la rangee d'edition pour que la barre MK2 tienne sur une ligne. */}
            <button
              type="button"
              onDoubleClick={() => {
                setTempoDraft(String(Math.round(bankTempo)));
                setEditingTempo(true);
              }}
              title={t('edit.bankTempoTitle')}
              className={`${flagTarget === 'pad' ? 'max-sm:hidden' : ''} px-2 py-1 rounded-full text-[10px] font-mono font-bold cursor-text transition-colors ${
                isLightMode ? 'bg-white/70 text-amber-600 hover:bg-white' : 'bg-white/[0.06] text-amber-400 hover:bg-white/[0.10]'
              }`}
            >
              {editingTempo ? (
                <input
                  autoFocus
                  type="number"
                  value={tempoDraft}
                  min={40}
                  max={300}
                  onChange={(e) => setTempoDraft(e.target.value)}
                  onBlur={commitTempo}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') commitTempo();
                    if (e.key === 'Escape') setEditingTempo(false);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className={`w-10 text-center bg-transparent focus:outline-none ${
                    isLightMode ? 'text-zinc-900' : 'text-amber-400'
                  }`}
                />
              ) : (
                `${bankTempo.toFixed(0)} BPM`
              )}
            </button>
          </div>
        )}

        {/* SX/A bank force switches: GATE/LOOP/REV, same logic as OG/303. */}
        {(!showPadFlags || flagTarget === 'bank') && sxBankState && onToggleSxBankKey && (
          <div
            className="flex items-center gap-1 ml-1 max-sm:flex-1"
            title={t('edit.sxBankTitle', { bank: currentBank })}
          >
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
              const on = sxBankState[key];
              const labels = showPadFlags
                ? { gate: t('pad.gate'), loop: t('pad.loop'), reverse: t('pad.reverse') }
                : { gate: t('edit.bankGate'), loop: t('edit.bankLoop'), reverse: t('edit.bankRev') };
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onToggleSxBankKey(key)}
                  className={`px-2 max-sm:px-1 max-sm:text-[9px] max-sm:flex-1 max-sm:text-center h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                        on
                          ? 'bg-[var(--dev-accent)] text-black/85'
                          : isLightMode
                          ? 'bg-white/70 text-zinc-600 hover:bg-white'
                          : 'bg-white/[0.06] text-neutral-400 hover:bg-white/[0.10]'
                      }`}
                >
                  <span className="max-sm:hidden">{labels[key]}</span>
                  <span className="hidden max-sm:inline">{labels[key].replace(/^\S+\s/, '')}</span>{' '}
                  <span className="max-sm:hidden">{on ? 'ON' : 'OFF'}</span>
                </button>
              );
            })}
          </div>
        )}

        {(!showPadFlags || flagTarget === 'bank') && ogBankState && onToggleOgBankKey && (
          <div
            className="flex items-center gap-1 ml-1 max-sm:flex-1"
            title={`SP-404 OG bank ${currentBank}: ON applies to every pad of the bank at export; OFF leaves each pad's own setting untouched.`}
          >
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
              const on = ogBankState[key];
              const labels = (showPadFlags
                ? { gate: 'GATE', loop: 'LOOP', reverse: 'REV' }
                : { gate: 'BANK GATE', loop: 'BANK LOOP', reverse: 'BANK REV' }) as { gate: string; loop: string; reverse: string };
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onToggleOgBankKey(key)}
                  title={
                    key === 'gate'
                      ? 'GATE on every pad of this bank (samples stop when the pad is released)'
                      : key === 'loop'
                      ? 'LOOP on every pad of this bank (samples repeat)'
                      : 'REVERSE on every pad of this bank (samples play backwards)'
                  }
                  className={`px-2 max-sm:px-1 max-sm:text-[9px] max-sm:flex-1 max-sm:text-center h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                        on
                          ? 'bg-[var(--dev-accent)] text-black/85'
                          : isLightMode
                          ? 'bg-white/70 text-zinc-600 hover:bg-white'
                          : 'bg-white/[0.06] text-neutral-400 hover:bg-white/[0.10]'
                      }`}
                >
                  <span className="max-sm:hidden">{labels[key]}</span>
                  <span className="hidden max-sm:inline">{labels[key].replace(/^\S+\s/, '')}</span>{' '}
                  <span className="max-sm:hidden">{on ? 'ON' : 'OFF'}</span>
                </button>
              );
            })}
          </div>
        )}

        {(!showPadFlags || flagTarget === 'bank') && sp303BankState && onToggleSp303BankKey && (
          <div
            className="flex items-center gap-1 ml-1 max-sm:flex-1"
            title={`SP-303 bank ${currentBank}: ON is applied to every pad of the bank at export (force layer); OFF leaves each pad's own setting untouched.`}
          >
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
              const on = sp303BankState[key];
              const labels = (showPadFlags
                ? { gate: 'GATE', loop: 'LOOP', reverse: 'REV' }
                : { gate: 'BANK GATE', loop: 'BANK LOOP', reverse: 'BANK REV' }) as { gate: string; loop: string; reverse: string };
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onToggleSp303BankKey(key)}
                  title={
                    key === 'gate'
                      ? 'GATE on every pad of this bank (samples stop when the pad is released)'
                      : key === 'loop'
                      ? 'LOOP on every pad of this bank (samples repeat)'
                      : 'REVERSE on every pad of this bank (samples play backwards)'
                  }
                  className={`px-2 max-sm:px-1 max-sm:text-[9px] max-sm:flex-1 max-sm:text-center h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                        on
                          ? 'bg-[var(--dev-accent)] text-black/85'
                          : isLightMode
                          ? 'bg-white/70 text-zinc-600 hover:bg-white'
                          : 'bg-white/[0.06] text-neutral-400 hover:bg-white/[0.10]'
                      }`}
                >
                  <span className="max-sm:hidden">{labels[key]}</span>
                  <span className="hidden max-sm:inline">{labels[key].replace(/^\S+\s/, '')}</span>{' '}
                  <span className="max-sm:hidden">{on ? 'ON' : 'OFF'}</span>
                </button>
              );
            })}
          </div>
        )}

        {(!showPadFlags || flagTarget === 'bank') && sp555BankState && onToggleSp555BankKey && (
          <div
            className="flex items-center gap-1 ml-1 max-sm:flex-1"
            title={`SP-555 bank ${currentBank}: ON applies to every pad of the bank at export; OFF leaves each pad's own setting untouched.`}
          >
              {(['gate', 'loop', 'reverse'] as const).map((key) => {
              const on = sp555BankState[key];
              const labels = (showPadFlags
                ? { gate: 'GATE', loop: 'LOOP', reverse: 'REV' }
                : { gate: 'BANK GATE', loop: 'BANK LOOP', reverse: 'BANK REV' }) as { gate: string; loop: string; reverse: string };
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onToggleSp555BankKey(key)}
                  title={
                    key === 'gate'
                      ? 'GATE on every pad of this bank (samples stop when the pad is released)'
                      : key === 'loop'
                      ? 'LOOP on every pad of this bank (samples repeat)'
                      : 'REVERSE on every pad of this bank (samples play backwards)'
                  }
                  className={`px-2 max-sm:px-1 max-sm:text-[9px] max-sm:flex-1 max-sm:text-center h-6 max-sm:h-5 leading-none rounded-full text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                        on
                          ? 'bg-[var(--dev-accent)] text-black/85'
                          : isLightMode
                          ? 'bg-white/70 text-zinc-600 hover:bg-white'
                          : 'bg-white/[0.06] text-neutral-400 hover:bg-white/[0.10]'
                      }`}
                >
                  <span className="max-sm:hidden">{labels[key]}</span>
                  <span className="hidden max-sm:inline">{labels[key].replace(/^\S+\s/, '')}</span>{' '}
                  <span className="max-sm:hidden">{on ? 'ON' : 'OFF'}</span>
                </button>
              );
            })}
          </div>
        )}

        {onOpenGroups && (
          <button
            type="button"
            onClick={() => onOpenGroups('mute')}
            title={t('edit.muteGroupsTitle')}
            className={`flex items-center gap-1 px-2 py-0.5 max-sm:hidden rounded border text-[11px] font-mono font-semibold cursor-pointer ${
              isLightMode
                ? 'bg-amber-500 text-amber-950 border-amber-500 font-bold'
                : 'bg-amber-500/25 hover:bg-amber-500/40 text-amber-200 border-amber-500/60'
            }`}
          >
            <span>{t('edit.muteGroups')}</span>
          </button>
        )}
        {onOpenGroups && (
          <button
            type="button"
            onClick={() => onOpenGroups('link')}
            title={t('edit.padLinkTitle')}
            className={`flex items-center gap-1 px-2 py-0.5 max-sm:hidden rounded border text-[11px] font-mono font-semibold cursor-pointer ${
              isLightMode
                ? 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-700 border-cyan-500/50'
                : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-400 border-cyan-500/50'
            }`}
          >
            <span>{t('edit.padLink')}</span>
          </button>
        )}
        {onOpenGroups && (
          <button
            type="button"
            onClick={() => onOpenGroups('bus')}
            title={t('edit.busTitle')}
            className={`flex items-center gap-1 px-2 py-0.5 max-sm:px-1.5 max-sm:text-[10px] rounded border text-[11px] font-mono font-semibold cursor-pointer max-sm:hidden ${
              isLightMode
                ? 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 border-emerald-500/50'
                : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border-emerald-500/50'
            }`}
          >
            <span>{t('edit.bus')}</span>
          </button>
        )}


        {/* Phone: clear actions belong to the bank row. */}
        <div className={`${showPadFlags && flagTarget !== 'bank' ? 'hidden' : 'hidden max-sm:flex'} items-center gap-1`}>
          <button
            type="button"
            onClick={onClearBank}
            disabled={totalAssignedInBank === 0}
            className={`px-1 py-0.5 rounded-full text-[9px] font-mono transition-colors flex items-center justify-center gap-1 whitespace-nowrap bg-white/70 dark:bg-white/[0.06] ${
              totalAssignedInBank === 0
                ? 'opacity-35 cursor-not-allowed'
                : 'opacity-80 hover:opacity-100 hover:text-red-500 cursor-pointer'
            }`}
            title={totalAssignedInBank === 0 ? t('edit.bankEmpty') : t('edit.clearBankTitle', { bank: currentBank })}
          >
            <span className="max-sm:hidden">{t('edit.clearBank', { bank: currentBank })}</span>
            <span className="sm:hidden">CLR {currentBank}</span>
          </button>
          {onClearAllBanks && (
            <button
              type="button"
              onClick={onClearAllBanks}
              className="px-1 py-0.5 rounded-full text-[9px] font-mono opacity-80 hover:opacity-100 hover:text-red-500 transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap bg-white/70 dark:bg-white/[0.06]"
              title={t('edit.clearAll')}
            >
              <span className="max-sm:hidden">{t('edit.clearAll')}</span>
              <span className="sm:hidden">CLR ALL</span>
            </button>
          )}
        </div>

        {isEditMode && (
          <span className="text-[11px] font-mono text-amber-500 font-medium hidden sm:inline">
            {count > 0 ? t('edit.selected', { count }) : t('edit.clickSelect')}
          </span>
        )}
      </div>

      {/* Middle/Right: Actions when Edit Mode is active */}
      {isEditMode ? (
        <div className="flex items-center flex-wrap gap-1 max-sm:w-full max-sm:justify-between">
          {/* Select all */}
          <button
            type="button"
            onClick={onSelectAll}
            className={`flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-800 border-zinc-300'
                : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border-[#353941]'
            }`}
          >
            <CheckSquare className="w-3 h-3 text-amber-500" />
            <span className="hidden sm:inline">{t('edit.selectAll')}</span>
          </button>

          {count > 0 && (
            <>
              {/* Deselect all */}
              <button
                type="button"
                onClick={onDeselectAll}
                className={`flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
                  isLightMode
                    ? 'bg-zinc-100 hover:bg-zinc-50 text-zinc-800 border-zinc-300'
                    : 'bg-[#22252a] hover:bg-[#2b2e34] text-neutral-300 border-[#353941]'
                }`}
              >
                <Square className="w-3 h-3" />
                <span className="hidden sm:inline">{t('edit.deselect')}</span>
              </button>

              {/* Edit pad flags on the whole selection */}
              {onOpenPadParams && (
                <button
                  type="button"
                  onClick={onOpenPadParams}
                  title={t('edit.paramsTitle')}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/50 text-violet-600 dark:text-violet-300 font-semibold text-[11px] font-mono cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{t('edit.params')}</span>
                </button>
              )}

              {onOpenAudioTools && (
                <button
                  type="button"
                  onClick={onOpenAudioTools}
                  title={t('edit.audioTitle')}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/50 text-cyan-700 dark:text-cyan-300 font-semibold text-[11px] font-mono cursor-pointer"
                >
                  <AudioLines className="w-3 h-3" />
                  <span>{t('edit.audio')}</span>
                </button>
              )}

              {/* Move selected */}
              <button
                type="button"
                onClick={() => onOpenMoveModal(false)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-500 font-semibold text-[11px] font-mono cursor-pointer"
              >
                <MoveRight className="w-3 h-3" />
                <span>{t('edit.move')}</span>
              </button>

              {/* Duplicate/Copy selected */}
              <button
                type="button"
                onClick={() => onOpenMoveModal(true)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/50 text-cyan-600 dark:text-cyan-400 font-semibold text-[11px] font-mono cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>{t('edit.copy')}</span>
              </button>

              {canSendMk2 && onSendSelectedToMk2 && count > 0 && (
                <button
                  type="button"
                  onClick={onSendSelectedToMk2}
                  title={t('edit.sendMk2Title')}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-600 dark:text-emerald-400 font-semibold text-[11px] font-mono cursor-pointer"
                >
                  <Usb className="w-3 h-3" />
                  <span>{t('edit.sendMk2')} {count}</span>
                </button>
              )}

              {/* Delete selected */}
              <button
                type="button"
                onClick={onDeleteSelected}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-600 dark:text-red-400 font-semibold text-[11px] font-mono cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>{t('edit.delete', { count })}</span>
              </button>
            </>
          )}

          {/* Close edit mode */}
          <button
            type="button"
            onClick={onToggleEditMode}
            className="p-1 opacity-70 hover:opacity-100 rounded ml-1 cursor-pointer"
            title={t('edit.exit')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 shrink-0 max-sm:w-full max-sm:justify-between">
          <button
            type="button"
            onClick={onClearBank}
            disabled={totalAssignedInBank === 0}
            className={`px-2 py-0.5 max-sm:px-1.5 rounded-full text-[11px] font-mono transition-colors flex items-center justify-center gap-1 max-sm:hidden max-sm:bg-white/70 dark:max-sm:bg-white/[0.06] ${
              totalAssignedInBank === 0
                ? 'opacity-35 cursor-not-allowed'
                : 'opacity-80 hover:opacity-100 hover:text-red-500 cursor-pointer'
            }`}
            title={totalAssignedInBank === 0 ? t('edit.bankEmpty') : t('edit.clearBankTitle', { bank: currentBank })}
          >
            <span className="max-sm:hidden">{t('edit.clearBank', { bank: currentBank })}</span>
            <span className="sm:hidden">CLR {currentBank}</span>
          </button>
          {onClearAllBanks && (
            <button
              type="button"
              onClick={onClearAllBanks}
              className="px-2 py-0.5 max-sm:px-1.5 rounded-full text-[11px] font-mono opacity-80 hover:opacity-100 hover:text-red-500 transition-colors cursor-pointer flex items-center justify-center gap-1 max-sm:hidden max-sm:bg-white/70 dark:max-sm:bg-white/[0.06]"
              title={t('edit.clearAll')}
            >
              <span className="max-sm:hidden">{t('edit.clearAll')}</span>
              <span className="sm:hidden">CLR ALL</span>
            </button>
          )}
          {/* Phone: groups live on the pad row, with the pad flags. */}
          {onFilterChange && (
            <label
              title={t('edit.filter')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full cursor-text max-sm:hidden ${
                isLightMode ? 'bg-white/70 text-zinc-800' : 'bg-white/[0.06] text-neutral-200'
              }`}
            >
              <Search className="w-3 h-3 opacity-60 shrink-0" aria-hidden="true" />
              <input
                type="search"
                value={filterQuery ?? ''}
                onChange={(e) => onFilterChange(e.target.value)}
                aria-label={t('edit.filter')}
                placeholder=""
                className="w-10 min-w-0 bg-transparent text-[11px] font-mono focus:outline-none max-sm:w-0 max-sm:focus:w-24"
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
};
