import React from 'react';
import { HardDrive, AlertTriangle } from 'lucide-react';
import { StorageGaugeInfo } from '../audio/storageGauge';
import { useI18n } from '../i18n';

interface MemoryGaugeProps {
  storageInfo: StorageGaugeInfo;
  isLightMode?: boolean;
  className?: string;
}

export const MemoryGauge: React.FC<MemoryGaugeProps> = ({
  storageInfo,
  isLightMode = false,
  className = '',
}) => {
  const { t } = useI18n();
  const { clampedPercent, statusColor, isExceeded, isWarning, totalDurationSec, sampleCount } =
    storageInfo;
  // On a phone the gauge shares one line with the machine name and the bank
  // count: show a short "Storage: used / total" instead of the long label.
  const [phone, setPhone] = React.useState(false);
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setPhone(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  // Visual bar styling based on capacity rules
  const getBarColorClass = () => {
    if (statusColor === 'danger') {
      return 'bg-gradient-to-r from-red-600 to-rose-500 shadow-[0_0_8px_rgba(239,68,68,0.7)] animate-pulse';
    }
    if (statusColor === 'warning') {
      return 'bg-gradient-to-r from-amber-500 to-orange-500 shadow-[0_0_6px_rgba(249,115,22,0.6)]';
    }
    // Default green/blue
    return 'bg-gradient-to-r from-emerald-500 to-teal-400 shadow-[0_0_6px_rgba(16,185,129,0.4)]';
  };

  const getTextColorClass = () => {
    if (statusColor === 'danger') {
      return 'text-red-500 dark:text-red-400 font-extrabold';
    }
    if (statusColor === 'warning') {
      return 'text-amber-600 dark:text-amber-400 font-bold';
    }
    return isLightMode ? 'text-emerald-700 font-bold' : 'text-emerald-400 font-bold';
  };

  const maxFormatted =
    storageInfo.maxMB >= 1024 ? `${storageInfo.maxMB / 1024} GB` : `${storageInfo.maxMB} MB`;
  const usedFormatted =
    storageInfo.totalMB >= 1024
      ? `${(storageInfo.totalMB / 1024).toFixed(2)} GB`
      : storageInfo.totalMB === 0
        ? '0 MB'
        : storageInfo.totalMB < 0.1
          ? `${storageInfo.totalMB.toFixed(2)} MB`
          : `${storageInfo.totalMB.toFixed(1)} MB`;
  const percentFormatted =
    storageInfo.percent === 0
      ? '0%'
      : storageInfo.percent < 0.1
        ? '<0.1%'
        : storageInfo.percent < 10
          ? `${storageInfo.percent.toFixed(1)}%`
          : `${Math.round(storageInfo.percent)}%`;
  const usedText = t('gauge.used', { used: usedFormatted, max: maxFormatted, percent: percentFormatted });

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${mins}m ${s}s`;
  };

  return (
    <div
      title={t('gauge.title', {
        used: usedText,
        count: sampleCount,
        duration: formatDuration(totalDurationSec),
      })}
      className={`flex flex-col justify-center min-w-[140px] sm:min-w-[180px] max-w-[280px] px-2.5 py-1 rounded-lg border transition-all select-none shadow-xs ${
        isLightMode
          ? 'bg-white/70 border-zinc-300'
          : 'bg-white/[0.06] border-[#292c33]'
      } ${isExceeded ? 'ring-1 ring-red-500/70' : isWarning ? 'ring-1 ring-amber-500/50' : ''} ${className}`}
    >
      {/* Label and Formatted Text */}
      <div className="flex items-center justify-between gap-1.5 text-[8px] sm:text-[9px] font-mono leading-none mb-0.5">
        <span className="opacity-60 uppercase font-bold flex items-center gap-1 max-sm:hidden">
          {isExceeded ? (
            <AlertTriangle className="w-2.5 h-2.5 text-red-500 shrink-0" />
          ) : (
            <HardDrive className={`w-2.5 h-2.5 shrink-0 ${statusColor === 'warning' ? 'text-amber-500' : 'text-emerald-500'}`} />
          )}
          <span>{t('gauge.label')}</span>
        </span>

        {/* Text format: "Used: X MB / Y GB (Z%)" */}
        <span className={`tracking-tight ${getTextColorClass()}`}>
          {phone ? `${t('gauge.short')}: ${usedFormatted} / ${maxFormatted}` : usedText}
        </span>
      </div>

      {/* Slim elegant Hardware Progress Bar Line */}
      <div
        className={`w-full h-1 rounded-full overflow-hidden relative ${
          isLightMode ? 'bg-zinc-300' : 'bg-black/80'
        }`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${getBarColorClass()}`}
          style={{ width: `${Math.max(clampedPercent, totalDurationSec > 0 ? 1 : 0)}%` }}
        />
      </div>
    </div>
  );
};
