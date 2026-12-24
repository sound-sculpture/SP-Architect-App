import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Palette, Trash2, Upload, X } from 'lucide-react';
import { DeviceId } from '../types/sp404';
import { prepareSkinImage, SkinPreference } from '../audio/appPreferences';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface SkinModalProps {
  deviceId: DeviceId;
  deviceName: string;
  skin?: SkinPreference;
  isLightMode?: boolean;
  onChange: (skin: SkinPreference | null) => void;
  onClose: () => void;
}

export const SkinModal: React.FC<SkinModalProps> = ({
  deviceId,
  deviceName,
  skin,
  isLightMode = false,
  onChange,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref } = useModalA11y({ onClose, label: t('dialog.aria') });
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(skin?.opacity ?? 0.42);

  useEffect(() => {
    setOpacity(skin?.opacity ?? 0.42);
  }, [skin?.image, skin?.opacity]);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const image = await prepareSkinImage(file);
      onChange({ image, opacity });
    } catch (err) {
      setError((err as Error).message || t('skin.error'));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleOpacity = (value: number) => {
    setOpacity(value);
    if (skin?.image) {
      onChange({ image: skin.image, opacity: value });
    }
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
      role="dialog"
      aria-modal="true"
      aria-label={t('skin.aria', { device: deviceName })}
    >
      <div
        ref={ref}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-xl rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3 right-3 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode
              ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
          title={t('skin.close')}
          aria-label={t('skin.close')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-3 pr-8">
          <div className="w-9 h-9 rounded-xl bg-fuchsia-500/15 border border-fuchsia-500/40 flex items-center justify-center text-fuchsia-400 shrink-0">
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('skin.title')}
            </h3>
            <p className="text-[11px] font-mono text-fuchsia-400">
              {t('skin.subtitle', { device: deviceName })}
            </p>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />

        <div
          className={`relative overflow-hidden rounded-xl border aspect-[16/9] flex items-center justify-center ${
            isLightMode ? 'bg-zinc-200 border-zinc-300' : 'bg-[#101114] border-[#303338]'
          }`}
        >
          {skin?.image ? (
            <img
              src={skin.image}
              alt={t('skin.preview', { device: deviceName })}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 opacity-60">
              <ImageIcon className="w-8 h-8" />
              <span className="text-[11px] font-mono">{t('skin.none')}</span>
            </div>
          )}
          <div className="absolute inset-0 bg-black/35 pointer-events-none" />
          <div className="absolute left-3 bottom-3 px-2 py-1 rounded-md bg-black/65 border border-white/15 text-[10px] font-mono text-white/90">
            {t('skin.preview', { device: deviceName })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className={`h-9 flex items-center gap-1.5 px-3 rounded-lg border text-xs font-mono font-bold transition-all cursor-pointer ${
              busy
                ? 'opacity-50 cursor-wait'
                : isLightMode
                ? 'bg-white hover:bg-zinc-50 border-zinc-300 text-zinc-800'
                : 'bg-[#24272c] hover:bg-[#2d3137] border-[#3a3e45] text-neutral-100'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-fuchsia-400" />
            {busy ? t('skin.importing') : t('skin.import')}
          </button>
          {skin?.image && (
            <button
              type="button"
              onClick={() => {
                onChange(null);
                setOpacity(0.42);
              }}
              className={`h-9 flex items-center gap-1.5 px-3 rounded-lg border text-xs font-mono font-bold transition-all cursor-pointer ${
                isLightMode
                  ? 'bg-white hover:bg-red-50 border-zinc-300 text-red-600'
                  : 'bg-[#24272c] hover:bg-red-950/40 border-[#3a3e45] text-red-400'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t('skin.remove')}
            </button>
          )}
        </div>

        <div className="mt-3">
          <div className="flex items-center justify-between text-[10px] font-mono mb-1">
            <span className="opacity-70">{t('skin.opacity')}</span>
            <span className="text-fuchsia-400 font-bold">{Math.round(opacity * 100)}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={opacity}
            disabled={!skin?.image}
            onChange={(e) => handleOpacity(parseFloat(e.target.value))}
            className="w-full accent-fuchsia-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label={t('skin.opacityAria')}
          />
        </div>

        {error && (
          <p className="mt-3 text-[11px] font-mono text-red-500" role="alert">
            {error}
          </p>
        )}

        <p className="mt-3 text-[10px] font-mono opacity-55 leading-relaxed">
          {t('skin.notes', { device: deviceName })}
        </p>
      </div>
    </div>
  );
};
