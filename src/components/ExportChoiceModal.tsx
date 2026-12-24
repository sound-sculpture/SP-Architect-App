import React from 'react';
import { Disc, Download, FileAudio, HardDrive, Usb, X } from 'lucide-react';
import { DEVICE_PROFILES, DeviceId } from '../types/sp404';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

export type ExportChoice = 'zip' | 'zip-native' | 'zip-wav' | 'direct' | 'mk2-usb';

interface ExportChoiceModalProps {
  targetDevice: DeviceId;
  sampleCount: number;
  isLightMode?: boolean;
  directSupported: boolean;
  /** Hide the USB option on a host without the MK2 serial backend. */
  usbAvailable?: boolean;
  onChoose: (choice: ExportChoice) => void;
  onClose: () => void;
}

/**
 * Pick the destination before any conversion starts. This prevents the old
 * double-work flow: export a ZIP, cancel/close the save dialog, then click
 * "Write to card" and re-encode the whole project.
 */
export const ExportChoiceModal: React.FC<ExportChoiceModalProps> = ({
  targetDevice,
  sampleCount,
  isLightMode = false,
  directSupported,
  usbAvailable = true,
  onChoose,
  onClose,
}) => {
  const { t } = useI18n();
  const profile = DEVICE_PROFILES[targetDevice];
  const { ref, dialogProps } = useModalA11y({
    onClose,
    label: t('exportChoice.aria', { device: profile.name }),
  });
  const isOg = targetDevice === 'SP-404_OG';
  const is555 = targetDevice === 'SP-555';
  const isNativeCard = isOg || is555;
  const directLabel =
    targetDevice === 'SP-404_OG' || targetDevice === 'SP-555'
      ? 'Write to CF Card'
      : targetDevice === 'SP-303'
      ? 'Write to SmartMedia'
      : 'Write to SD';
  const directPath =
    targetDevice === 'SP-404_OG'
      ? 'ROLAND/SP404/ (SPD + WVCINFO0 + PWDCHECK)'
      : targetDevice === 'SP-555'
      ? 'ROLAND/SP555/ (SPD + WVCINFO0 + PWDCHECK)'
      : targetDevice === 'SP-303'
      ? 'SMPINFO0.SP0 + PTNINFO0.SP0 + SMPxxxxL/R.SP0'
      : targetDevice === 'SP-404_MK2'
      ? 'IMPORT/<project>/ (PADCONF + PROJECT + SMPL)'
      : 'ROLAND/SP-404SX/SMPL/ (WAV + PAD_INFO.BIN)';

  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';

  const optionClass =
    `w-full text-left p-3 rounded-xl border mb-2 transition-colors cursor-pointer ${
      isLightMode
        ? 'bg-white hover:bg-amber-50 border-zinc-300 hover:border-amber-400'
        : 'bg-neutral-950 hover:bg-amber-500/10 border-neutral-800 hover:border-amber-500/50'
    }`;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border transition-colors cursor-default ${card}`}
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
            <Disc className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('exportChoice.title', { device: profile.name })}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {t('exportChoice.subtitle', { count: sampleCount })}
            </p>
          </div>
        </div>

        {isNativeCard ? (
          <>
            <button type="button" onClick={() => onChoose('zip-native')} className={optionClass}>
              <div className="flex items-center gap-2 mb-1">
                <Download className="w-4 h-4 text-emerald-500" />
                <span className="font-mono text-xs font-bold text-emerald-500">
                  {t('exportChoice.nativeZip')}
                </span>
              </div>
              <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
                {t('exportChoice.nativeZipDesc', { folder: is555 ? 'SP555' : 'SP404' })}
              </p>
            </button>
            <button type="button" onClick={() => onChoose('zip-wav')} className={optionClass}>
              <div className="flex items-center gap-2 mb-1">
                <FileAudio className="w-4 h-4 text-amber-500" />
                <span className="font-mono text-xs font-bold text-amber-500">
                  {t('exportChoice.legacyZip')}
                </span>
              </div>
              <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
                {is555 ? t('exportChoice.legacy555Desc') : t('exportChoice.legacyOgDesc')}
              </p>
            </button>
          </>
        ) : (
          <button type="button" onClick={() => onChoose('zip')} className={optionClass}>
            <div className="flex items-center gap-2 mb-1">
              <Download className="w-4 h-4 text-amber-500" />
              <span className="font-mono text-xs font-bold text-amber-500">
                {t('exportChoice.zip')}
              </span>
            </div>
            <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
              {t('exportChoice.zipDesc')}
            </p>
          </button>
        )}

        {targetDevice === 'SP-404_MK2' && usbAvailable && (
          <button type="button" onClick={() => onChoose('mk2-usb')} className={optionClass}>
            <div className="flex items-center gap-2 mb-1">
              <Usb className="w-4 h-4 text-fuchsia-500" />
              <span className="font-mono text-xs font-bold text-fuchsia-500">
                {t('exportChoice.mk2Usb')}
              </span>
            </div>
            <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
              {t('exportChoice.mk2UsbDesc')}
            </p>
          </button>
        )}

        <button
          type="button"
          onClick={() => directSupported && onChoose('direct')}
          disabled={!directSupported}
          className={`w-full text-left p-3 rounded-xl border transition-colors ${
            directSupported ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
          } ${
            isLightMode
              ? 'bg-white hover:bg-cyan-50 border-zinc-300 hover:border-cyan-400'
              : 'bg-neutral-950 hover:bg-cyan-500/10 border-neutral-800 hover:border-cyan-500/50'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <HardDrive className="w-4 h-4 text-cyan-500" />
            <span className="font-mono text-xs font-bold text-cyan-500">
              {directLabel}
            </span>
          </div>
          <p className={`text-[11px] leading-relaxed ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
            {directSupported
              ? t('exportChoice.directPath', { path: directPath })
              : t('exportChoice.directUnsupported')}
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
