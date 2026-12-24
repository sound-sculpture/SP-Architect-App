import React from 'react';
import { BankId, DeviceId, DEVICE_PROFILES, PadSample, ProjectBanks } from '../types/sp404';
import { collectDroppedFiles, isImportableFile } from '../audio/importService';
import { padMatchesQuery } from '../utils/padSearch';
import { useI18n } from '../i18n';

interface SetMatrixViewProps {
  targetDevice: DeviceId;
  currentBank: BankId;
  banks: ProjectBanks;
  playingKeys: Set<string>;
  isLightMode: boolean;
  onPlayPad: (bank: BankId, pad: number) => void;
  onStopPad: (bank: BankId, pad: number) => void;
  onStopAll: () => void;
  onViewBank: (bank: BankId) => void;
  onSelectBank: (bank: BankId) => void;
  onDropFilesOnBank: (bank: BankId, files: File[]) => void;
  filterQuery: string;
  playbackTicks: Record<string, number>;
}

interface MapPadButtonProps {
  bank: BankId;
  pad: number;
  sample: PadSample | null;
  active: boolean;
  isLightMode: boolean;
  matchesFilter: boolean;
  playbackTick: number;
  onPlay: () => void;
  onStop: () => void;
}

/** One compact MAP pad with a local playback progress ticker. */
const MapPadButton: React.FC<MapPadButtonProps> = ({
  bank,
  pad,
  sample,
  active,
  isLightMode,
  matchesFilter,
  playbackTick,
  onPlay,
  onStop,
}) => {
  const [progress, setProgress] = React.useState(0);

  React.useEffect(() => {
    if (!active || !sample || sample.duration <= 0) {
      setProgress(0);
      return;
    }
    const startedAt = Date.now();
    const tick = () => {
      setProgress(Math.min(1, (Date.now() - startedAt) / (sample.duration * 1000)));
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [active, sample?.id, sample?.duration, playbackTick]);

  const hasSample = !!sample;

  return (
    <button
      type="button"
      disabled={!hasSample}
      onClick={(e) => {
        e.stopPropagation();
        if (active) onStop();
        else if (hasSample) onPlay();
      }}
      title={
        !hasSample
          ? `${bank}${pad} empty`
          : active
          ? `${bank}${String(pad).padStart(2, '0')} — stop`
          : `${bank}${String(pad).padStart(2, '0')} — play`
      }
      aria-label={
        !hasSample
          ? `${bank}${pad} empty`
          : active
          ? `Stop ${bank}${String(pad).padStart(2, '0')}`
          : `Play ${bank}${String(pad).padStart(2, '0')}`
      }
      aria-pressed={active}
      data-filtered-out={!matchesFilter ? 'true' : undefined}
      style={!matchesFilter ? { opacity: 0.12 } : undefined}
      className={`relative aspect-square overflow-hidden rounded-md text-xs sm:text-sm font-mono font-bold border transition-all ${
        active
          ? 'bg-amber-400 text-black border-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.8)]'
          : hasSample
          ? 'bg-amber-500/25 text-amber-500 border-amber-500/50 hover:bg-amber-500/40 cursor-pointer'
          : 'opacity-25 cursor-default'
      } ${
        isLightMode && !active
          ? hasSample
            ? ''
            : 'bg-zinc-300 border-zinc-300'
          : !hasSample
          ? 'bg-neutral-900 border-neutral-800'
          : ''
      }`}
    >
      {pad}
      {active && (
        <span className="absolute inset-x-1 bottom-0.5 h-0.5 overflow-hidden rounded-full bg-black/30">
          <span
            className="block h-full rounded-full bg-white/90"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </span>
      )}
    </button>
  );
};

/** All-banks overview: every bank as a compact 4x4 grid. Click a pad to play
 *  or stop it, click a bank header to switch to the 16-pad bank view. */
export const SetMatrixView: React.FC<SetMatrixViewProps> = ({
  targetDevice,
  currentBank,
  banks,
  playingKeys,
  isLightMode,
  onPlayPad,
  onStopPad,
  onStopAll,
  onViewBank,
  onSelectBank,
  onDropFilesOnBank,
  filterQuery,
  playbackTicks,
}) => {
  const { t } = useI18n();
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const activeFilter = filterQuery.trim();
  const [dragOverBank, setDragOverBank] = React.useState<BankId | null>(null);

  const handleDragOver = (e: React.DragEvent, bank: BankId) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setDragOverBank(bank);
    }
  };

  const handleDrop = async (e: React.DragEvent, bank: BankId) => {
    e.preventDefault();
    setDragOverBank(null);
    const filesArray = (await collectDroppedFiles(e.dataTransfer)).filter(isImportableFile);
    if (filesArray.length > 0) {
      onDropFilesOnBank(bank, filesArray);
    }
  };

  return (
    <div
      role="region"
      aria-label={t('matrix.overviewAria')}
      className="flex-1 min-h-0 overflow-y-auto"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5 px-1 text-[10px] font-mono">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-bold tracking-wider text-amber-500">
            {profile.shortLabel} — MAP
          </span>
          <span className="opacity-60 hidden sm:inline">
            {profile.banks.length} BANKS · {profile.padCount} PADS
          </span>
          {activeFilter && (
            <span className="text-amber-500 truncate">
              FILTER “{activeFilter}”
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className={playingKeys.size > 0 ? 'text-amber-500 font-bold' : 'opacity-40'}>
            PLAYING {playingKeys.size}
          </span>
          <button
            type="button"
            onClick={onStopAll}
            disabled={playingKeys.size === 0}
            title={t('matrix.stopAllTitle')}
            aria-label={t('matrix.stopAllTitle')}
            className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold transition-colors ${
              playingKeys.size > 0
                ? 'border-amber-500 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 cursor-pointer'
                : isLightMode
                ? 'border-zinc-300 text-zinc-400 cursor-not-allowed opacity-50'
                : 'border-neutral-800 text-neutral-600 cursor-not-allowed opacity-50'
            }`}
          >
            STOP ALL
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 gap-2 sm:gap-2.5">
        {profile.banks.map((bank) => {
          const bankPads = banks[bank] || {};
          const isCurrent = bank === currentBank;
          const isDragOver = dragOverBank === bank;
          return (
            <div
              key={bank}
              onClick={() => onSelectBank(bank)}
              onDragOver={(e) => handleDragOver(e, bank)}
              onDragLeave={() => setDragOverBank(null)}
              onDrop={(e) => handleDrop(e, bank)}
              title={`Select bank ${bank} — click the letter to open its 4x4 view, or drop audio files to fill it`}
              className={`rounded-xl border p-1.5 transition-colors cursor-pointer ${
                isDragOver
                  ? 'ring-2 ring-amber-400 bg-amber-500/20'
                  : isCurrent
                  ? 'border-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.35)]'
                  : isLightMode
                  ? 'bg-zinc-200/80 border-zinc-300 hover:border-amber-500'
                  : 'bg-[#181a1d] border-[#292c32] hover:border-amber-500/60'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewBank(bank);
                }}
                title={`Open bank ${bank} 4x4 view`}
                aria-label={`Open bank ${bank} 4x4 view`}
                aria-current={isCurrent ? 'true' : undefined}
                className="w-full text-center text-xs font-mono font-bold text-amber-500 hover:underline cursor-pointer mb-1"
              >
                [{bank}]
              </button>
              <div className="grid grid-cols-4 gap-1">
                {(profile.reversePadRows
                  ? Array.from({ length: profile.padCount }, (_, i) => {
                      const row = Math.floor(i / 4);
                      const col = i % 4;
                      return profile.padCount - (row + 1) * 4 + col + 1;
                    })
                  : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].slice(0, profile.padCount)
                ).map((pad) => {
                    const sample = bankPads[pad] || null;
                    const active = playingKeys.has(`${bank}-${pad}`);
                    const matchesFilter =
                      !activeFilter || padMatchesQuery(sample, bank, pad, activeFilter);
                    return (
                      <MapPadButton
                        key={pad}
                        bank={bank}
                        pad={pad}
                        sample={sample}
                        active={active}
                        playbackTick={playbackTicks[`${bank}-${pad}`] ?? 0}
                        isLightMode={isLightMode}
                        matchesFilter={matchesFilter}
                        onPlay={() => onPlayPad(bank, pad)}
                        onStop={() => onStopPad(bank, pad)}
                      />
                    );
                  })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
