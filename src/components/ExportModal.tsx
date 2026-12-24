import React from 'react';
import { X, CheckCircle, AlertTriangle, Download, HardDrive, Disc } from 'lucide-react';
import { ExportProgress, getDeviceReadmeInstructions } from '../audio/exportService';
import { DeviceId, DEVICE_PROFILES } from '../types/sp404';
import { formatClock, type ExportTiming } from './ExportProgressWidget';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface ExportModalProps {
  targetDevice?: DeviceId;
  progress: ExportProgress;
  timing?: ExportTiming;
  filename: string;
  savedToFile?: boolean;
  isLightMode?: boolean;
  onDownloadAgain?: () => void;
  onWriteToSD?: () => void;
  sdSupported?: boolean;
  isWritingSd?: boolean;
  sdRemembered?: boolean;
  onForgetSd?: () => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  targetDevice = 'SP-404_OG',
  progress,
  timing,
  filename,
  savedToFile = false,
  isLightMode = false,
  onDownloadAgain,
  onWriteToSD,
  sdSupported = false,
  isWritingSd = false,
  sdRemembered = false,
  onForgetSd,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('dialog.aria') });
  const profile = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];
  const isComplete = progress.status === 'complete';
  const isError = progress.status === 'error';
  const isOgCard = targetDevice === 'SP-404_OG' || targetDevice === 'SP-555';
  const isSmartMedia = targetDevice === 'SP-303';
  const writeLabel = isOgCard
    ? t('export.writeCf')
    : isSmartMedia
    ? t('export.writeSmartMedia')
    : t('export.writeSd');

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-5 sm:p-6 shadow-2xl border transition-colors cursor-default ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-4 right-4 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200' : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
          title={t('export.closeDialog')}
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500 shrink-0">
            {isComplete ? (
              <CheckCircle className="w-5 h-5 text-emerald-500" />
            ) : isError ? (
              <AlertTriangle className="w-5 h-5 text-red-500" />
            ) : (
              <Disc className="w-5 h-5 text-amber-500 animate-spin" />
            )}
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {isComplete
                ? t('export.completeTitle', { device: profile.name })
                : isError
                ? t('export.errorTitle')
                : t('export.preparingTitle', { device: profile.name })}
            </h3>
            <p className="text-xs font-mono text-amber-500">
              {isComplete
                ? t('export.completeSubtitle', {
                    count: progress.totalCount,
                    rate: profile.sampleRate === 31250 ? '31.25kHz LoFi' : `${profile.sampleRate / 1000}kHz`,
                    media: profile.mediaType,
                  })
                : isError
                ? progress.errorMessage
                : t('export.convertingSubtitle', {
                    done: progress.processedCount,
                    total: progress.totalCount,
                  })}
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="my-4">
          <div className="flex justify-between text-xs font-mono mb-1.5 opacity-80">
            <span>
              {progress.status === 'preparing' && t('export.status.preparing')}
              {progress.status === 'converting' && t('export.status.converting', { file: progress.currentFile || '...' })}
              {progress.status === 'compressing' && t('export.status.compressing')}
              {progress.status === 'complete' && (savedToFile ? t('export.status.saved') : t('export.status.ready'))}
              {progress.status === 'error' && t('export.status.error')}
            </span>
            <span className="font-bold text-amber-500">{progress.percent}%</span>
          </div>

          <div
            className={`w-full h-2.5 rounded-full overflow-hidden border p-[1px] ${
              isLightMode ? 'bg-zinc-200 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
            }`}
          >
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                isComplete
                  ? 'bg-gradient-to-r from-emerald-500 to-green-400'
                  : isError
                  ? 'bg-red-500'
                  : 'bg-gradient-to-r from-amber-500 to-orange-500 shadow-[0_0_10px_rgba(245,158,11,0.5)]'
              }`}
              style={{ width: `${progress.percent}%` }}
            />
          </div>

          {!isComplete && !isError && timing && (
            <div className="flex justify-between mt-1.5 font-mono text-[10px] opacity-70">
              <span>
                {t('export.pads', { done: progress.processedCount, total: progress.totalCount })}
                {progress.totalDuration
                  ? ` · ${t('export.audio', {
                      done: formatClock((progress.processedDuration ?? 0) * 1000),
                      total: formatClock(progress.totalDuration * 1000),
                    })}`
                  : ''}
              </span>
              <span>
                {t('export.elapsed', { time: formatClock(timing.elapsedMs) })}
                {progress.status !== 'compressing' &&
                  (timing.etaMs !== null
                    ? ` · ${t('export.left', { time: formatClock(timing.etaMs) })}`
                    : ` · ${t('export.estimating')}`)}
              </span>
            </div>
          )}
        </div>

        {/* Instructions for device media upon completion */}
        {isComplete && (
          <div
            className={`my-3 p-3.5 rounded-xl border text-xs font-mono space-y-1.5 max-h-48 overflow-y-auto ${
              isLightMode ? 'bg-zinc-200/80 border-zinc-300 text-zinc-800' : 'bg-neutral-950 border-neutral-800 text-neutral-300'
            }`}
          >
            <div className="flex items-center gap-1.5 text-amber-500 font-bold text-xs">
              <HardDrive className="w-4 h-4" />
              <span>{t('export.howTo', { device: profile.fullName.toUpperCase() })}</span>
            </div>
            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed opacity-90">
              {getDeviceReadmeInstructions(profile, filename)}
            </pre>
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-2 pt-2.5 border-t border-black/10 dark:border-white/10">
          {isComplete && onDownloadAgain && (
            <button
              type="button"
              onClick={onDownloadAgain}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-mono transition-colors cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 text-zinc-800 border border-zinc-300'
                  : 'bg-[#25282d] hover:bg-[#2e3238] text-neutral-200 border border-neutral-700'
              }`}
            >
              <Download className="w-3.5 h-3.5 text-emerald-500" />
              <span>{t('export.downloadAgain')}</span>
            </button>
          )}

          {isComplete && onWriteToSD && (targetDevice === 'SP-404_MK2' || targetDevice === 'SP-404_SX_A' || targetDevice === 'SP-404_OG' || targetDevice === 'SP-555' || targetDevice === 'SP-303') && (
            <button
              type="button"
              onClick={onWriteToSD}
              disabled={!sdSupported || isWritingSd}
              title={
                sdSupported
                  ? sdRemembered
                    ? isOgCard
                      ? 'Write directly to the remembered CompactFlash card root'
                      : isSmartMedia
                      ? 'Write directly to the remembered SmartMedia card root'
                      : 'Write directly to the remembered SD folder'
                    : isOgCard
                    ? 'Choose the CF card root and write ROLAND/SP404 or ROLAND/SP555 directly (Chrome/Edge)'
                    : isSmartMedia
                    ? 'Choose the SmartMedia card root and write SMPINFO0/SMP files directly (Chrome/Edge)'
                    : 'Choose the SD card and write directly (Chrome/Edge)'
                  : 'Direct card write needs Chrome or Edge'
              }
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-mono transition-colors cursor-pointer ${
                !sdSupported || isWritingSd
                  ? 'opacity-40 cursor-not-allowed bg-[#25282d] text-neutral-400 border border-neutral-700'
                  : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-600 dark:text-cyan-400 border border-cyan-500/50'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>{isWritingSd ? t('export.writing') : sdRemembered ? `${writeLabel} ✓` : writeLabel}</span>
            </button>
          )}
          {isComplete && sdRemembered && onForgetSd && (
            <button
              type="button"
              onClick={onForgetSd}
              title={t('export.forgetSd')}
              className="px-2 py-2 rounded-xl text-[10px] font-mono opacity-60 hover:opacity-100 hover:text-red-500 cursor-pointer"
            >
              ✕
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-mono font-bold transition-all shadow-md shadow-amber-500/20 cursor-pointer"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
