import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { FileArchive, FolderOpen, X } from 'lucide-react';

interface LoadChoiceModalProps {
  isLightMode?: boolean;
  onChooseFile: () => void;
  onChooseFolder: () => void;
  onClose: () => void;
}

/**
 * Centralise project loading: a file archive (.spa/.spset) or a native
 * hardware folder (MK2 IMPORT, OG card, SX/A card, SP-303 SmartMedia).
 */
export const LoadChoiceModal: React.FC<LoadChoiceModalProps> = ({
  isLightMode = false,
  onChooseFile,
  onChooseFolder,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('load.aria') });
  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    // The modal lives outside the sticky header via a portal; lock the page so
    // the options cannot scroll away on short windows.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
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
          <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-500">
            <FolderOpen className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('load.title')}
            </h3>
            <p className="text-xs font-mono text-cyan-500">
              {t('load.subtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onChooseFile}
          className={`w-full text-left p-3 rounded-xl border mb-2 transition-colors cursor-pointer ${
            isLightMode
              ? 'bg-white hover:bg-cyan-50 border-zinc-300 hover:border-cyan-400'
              : 'bg-neutral-950 hover:bg-cyan-500/10 border-neutral-800 hover:border-cyan-500/50'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <FileArchive className="w-4 h-4 text-cyan-500" />
            <span className="font-mono text-xs font-bold text-cyan-500">
              {t('load.file')}
            </span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
            {t('load.fileDesc')}
          </p>
        </button>

        <button
          type="button"
          onClick={onChooseFolder}
          className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
            isLightMode
              ? 'bg-white hover:bg-cyan-50 border-zinc-300 hover:border-cyan-400'
              : 'bg-neutral-950 hover:bg-cyan-500/10 border-neutral-800 hover:border-cyan-500/50'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <FolderOpen className="w-4 h-4 text-cyan-500" />
            <span className="font-mono text-xs font-bold text-cyan-500">
              {t('load.folder')}
            </span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
            {t('load.folderDesc')}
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
    </div>,
    document.body
  );
};
