import React from 'react';
import { X, Disc, FileAudio } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface OgExportChoiceModalProps {
  isLightMode?: boolean;
  sampleCount: number;
  onChooseNative: () => void;
  onChooseWav: () => void;
  onClose: () => void;
}

/**
 * SP-404 OG only: the card can be written either as a native ready-to-play
 * RDAC card (.SPD files the machine plays straight off the card) or as plain
 * root WAVs (C01.wav ... J12.wav) that the user imports on the machine. Both
 * are correct; they differ in speed of use versus familiarity.
 */
export const OgExportChoiceModal: React.FC<OgExportChoiceModalProps> = ({
  isLightMode = false,
  sampleCount,
  onChooseNative,
  onChooseWav,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('ogChoice.title') });
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };
  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';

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
        className={`relative w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border transition-colors cursor-default ${card}`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode
              ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <Disc className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('ogChoice.title')}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {t('ogChoice.subtitle', { count: sampleCount })}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onChooseNative}
          className={`w-full text-left p-3 rounded-xl border mb-2 transition-colors cursor-pointer ${
            isLightMode
              ? 'bg-white hover:bg-emerald-50 border-zinc-300 hover:border-emerald-400'
              : 'bg-neutral-950 hover:bg-emerald-500/10 border-neutral-800 hover:border-emerald-500/50'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <Disc className="w-4 h-4 text-emerald-500" />
            <span className="font-mono text-xs font-bold text-emerald-500">
              {t('ogChoice.native')}
            </span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
            {t('ogChoice.nativeDesc')}
          </p>
        </button>

        <button
          type="button"
          onClick={onChooseWav}
          className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
            isLightMode
              ? 'bg-white hover:bg-zinc-50 border-zinc-300 hover:border-amber-400'
              : 'bg-neutral-950 hover:bg-amber-500/10 border-neutral-800 hover:border-amber-500/50'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <FileAudio className="w-4 h-4 text-amber-500" />
            <span className="font-mono text-xs font-bold text-amber-500">
              {t('ogChoice.wav')}
            </span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
            {t('ogChoice.wavDesc')}
          </p>
        </button>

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
        </div>
      </div>
    </div>
  );
};
