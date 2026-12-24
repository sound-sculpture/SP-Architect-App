import { padKeyLabels } from '../utils/keyboardLayout';
import React, { useState } from 'react';
import {
  BankId,
  BankPads,
  DeviceId,
  DEVICE_PROFILES,
  PadSample,
} from '../types/sp404';
import { PadItem } from './PadItem';
import { UploadCloud } from 'lucide-react';
import { collectDroppedFiles, isImportableFile } from '../audio/importService';
import { padMatchesQuery } from '../utils/padSearch';

interface PadMatrixProps {
  targetDevice: DeviceId;
  currentBank: BankId;
  bankPads: BankPads;
  playingKeys: Set<string>;
  isEditMode: boolean;
  selectedPads: number[];
  isLightMode: boolean;
  onPlay: (padNumber: number) => void;
  onStop: (padNumber: number) => void;
  onLoadFile: (padNumber: number, file: File) => void;
  onBatchLoadFiles: (files: File[], startingPad?: number) => void;
  onToggleSelect: (padNumber: number) => void;
  onOpenDetails: (padNumber: number) => void;
  onDropMove: (sourceBank: BankId, sourcePad: number, targetBank: BankId, targetPad: number) => void;
  onDragOut: (bank: BankId, padNumber: number, sample: PadSample | null) => void;
  filterQuery: string;
  playbackTicks: Record<string, number>;
  /** iPhone only: hide the pad metadata line when minimal. */
  padInfo?: 'minimal' | 'full';
  /** Export-level bank switches, painted as outlined badges on the pads. */
  bankForce?: { gate?: boolean; loop?: boolean; reverse?: boolean };
}

// Labels come from the user's own layout (AZERTY shows A where QWERTY shows Q).
const shortcutLabel = (pad: number) => padKeyLabels()[pad - 1] ?? '';

export const PadMatrix: React.FC<PadMatrixProps> = ({
  targetDevice,
  currentBank,
  bankPads,
  playingKeys,
  isEditMode,
  selectedPads,
  isLightMode,
  onPlay,
  onStop,
  onLoadFile,
  onBatchLoadFiles,
  onToggleSelect,
  onOpenDetails,
  onDropMove,
  onDragOut,
  filterQuery,
  playbackTicks,
  bankForce,
  padInfo = 'full',
}) => {
  // Touch has no HTML5 drag & drop: long-press marks a source pad, the next
  // tap is the destination, both inside the visible bank.
  const [moveSource, setMoveSource] = useState<number | null>(null);


  const [isMatrixDragOver, setIsMatrixDragOver] = useState(false);
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const padCount = profile.padCount;
  const padsArray = Array.from({ length: padCount }, (_, i) => i + 1);
  // SP-555 hardware numbers pad 1 bottom-left, 16 top-right. Keep the data
  // and MIDI mapping unchanged, but render the rows in hardware order.
  const displayPads = profile.reversePadRows
    ? Array.from({ length: padCount }, (_, i) => {
        const row = Math.floor(i / 4);
        const col = i % 4;
        return padCount - (row + 1) * 4 + col + 1;
      })
    : padsArray;
  const activeFilter = filterQuery.trim();
  const matchCount = activeFilter
    ? padsArray.filter((pad) => padMatchesQuery(bankPads[pad], currentBank, pad, activeFilter)).length
    : 0;

  const handleMatrixDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      setIsMatrixDragOver(true);
    }
  };

  const handleMatrixDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsMatrixDragOver(false);
  };

  const handleMatrixDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsMatrixDragOver(false);
    const filesArray = (await collectDroppedFiles(e.dataTransfer)).filter(isImportableFile);
    if (filesArray.length > 0) {
      onBatchLoadFiles(filesArray, 1);
    }
  };

  const getGridRowsClass = () => {
    if (padCount === 8) return 'grid-rows-2';
    if (padCount === 16) return 'grid-rows-4';
    return 'grid-rows-3';
  };

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const padElement = target?.closest('[data-pad-index]') as HTMLElement | null;
    if (!padElement) return;
    const index = Number(padElement.dataset.padIndex);
    if (!Number.isFinite(index)) return;

    let next = index;
    if (e.key === 'ArrowRight') next = Math.min(padCount - 1, index + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, index - 1);
    else if (e.key === 'ArrowDown') next = Math.min(padCount - 1, index + 4);
    else if (e.key === 'ArrowUp') next = Math.max(0, index - 4);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = padCount - 1;
    else return;

    e.preventDefault();
    const nextElement = e.currentTarget.querySelector<HTMLElement>(
      `[data-pad-index="${next}"]`
    );
    nextElement?.focus();
  };

  return (
    <div
      role="region"
      aria-label={`${profile.name} pad matrix, bank ${currentBank}`}
      onDragOver={handleMatrixDragOver}
      onDragLeave={handleMatrixDragLeave}
      onDrop={handleMatrixDrop}
      // Capture phase runs before PadItem stops propagation: clear the
      // full-matrix overlay on ANY drop, including a single file dropped
      // directly on a pad.
      onDropCapture={() => setIsMatrixDragOver(false)}
      className={`sp-ui-panel relative w-full flex-1 flex flex-col rounded-2xl p-2 sm:p-2.5 border shadow-xl transition-all min-h-0 overflow-hidden ${
        isLightMode
          ? 'bg-zinc-200/90 border-zinc-300 text-zinc-900 shadow-zinc-400/20'
          : 'bg-[#181a1d] border-[#292c32] text-neutral-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
      } ${isMatrixDragOver ? 'ring-3 ring-amber-400 bg-amber-500/10' : ''}`}
    >
      {/* Visual Overlay when dragging multiple files onto the matrix background */}
      {isMatrixDragOver && (
        <div className="absolute inset-0 bg-neutral-950/85 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center pointer-events-none border-2 border-dashed border-amber-400">
          <UploadCloud className="w-10 h-10 text-amber-400 animate-bounce mb-1" />
          <h3 className="text-base font-bold text-amber-300 font-mono">
            DROP AUDIO FILES HERE
          </h3>
          <p className="text-xs text-neutral-300 font-mono">
            Auto-assigns to empty pads in Bank [{currentBank}]
          </p>
        </div>
      )}

      {/* Center Container for Strictly Square Physical Hardware Pads */}
      <div className="sp-pad-matrix-wrapper flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden py-0.5">
        <div
          onKeyDown={handleGridKeyDown}
          className={`sp-pad-grid grid grid-cols-4 ${getGridRowsClass()} gap-1.5 sm:gap-2.5 h-full max-h-full w-full max-w-[1180px]`}
          data-pads={padCount}
        >
          {displayPads.map((padNumber, displayIndex) => (
            <PadItem
              key={`${currentBank}-${padNumber}`}
              targetDevice={targetDevice}
              bank={currentBank}
              padNumber={padNumber}
              displayIndex={displayIndex}
              playbackTick={playbackTicks[`${currentBank}-${padNumber}`] ?? 0}
              compactInfo={padInfo === 'minimal'}
              sample={bankPads[padNumber] || null}
              isPlaying={playingKeys.has(`${currentBank}-${padNumber}`)}
              isEditMode={isEditMode}
              isSelected={selectedPads.includes(padNumber)}
              shortcutKey={shortcutLabel(padNumber)}
              isLightMode={isLightMode}
              bankForce={bankForce}
              isFilteredOut={!!activeFilter && !padMatchesQuery(bankPads[padNumber], currentBank, padNumber, activeFilter)}
              onPlay={onPlay}
              onStop={onStop}
              moveMode={moveSource !== null}
              isMoveSource={moveSource === padNumber}
              onLongPress={(pad) => setMoveSource(pad)}
              onMoveTarget={(pad) => {
                if (moveSource === null) return;
                if (pad !== moveSource) onDropMove(currentBank, moveSource, currentBank, pad);
                setMoveSource(null);
              }}
              onLoadFile={onLoadFile}
              onBatchDropOnPad={(files, start) => onBatchLoadFiles(files, start)}
              onToggleSelect={onToggleSelect}
              onOpenDetails={onOpenDetails}
              onDropMove={onDropMove}
              onDragOut={(pad) => onDragOut(currentBank, pad, bankPads[pad] || null)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};
