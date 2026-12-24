import React from 'react';
import { BookOpen, Code2, Heart, Shield, X } from 'lucide-react';
import { APP_BUILD, APP_CHANNEL, APP_NAME, APP_STORE_BUILD, APP_VERSION, currentBuildId } from '../appMeta';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { getAboutContent } from '../i18n/aboutContent';

interface AboutModalProps {
  isLightMode?: boolean;
  /** Which playback engine is active (shown to testers: iPad uses the native one). */
  audioBackend?: string;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ isLightMode = false, audioBackend, onClose }) => {
  const { language, t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: `About ${APP_NAME}` });
  const about = getAboutContent(language);
  // Packaged desktop builds know their real CFBundleVersion; prefer it over
  // the number frozen into the web bundle at build time.
  const hostBuild =
    typeof window !== 'undefined' ? window.spArchitectApp?.build?.trim() ?? '' : '';
  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl p-4 sm:p-6 shadow-2xl border cursor-default ${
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
          title={t('about.close')}
          aria-label={t('about.close')}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-start gap-3 pr-8">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-['Chakra_Petch',_sans-serif] font-bold text-lg sm:text-xl leading-tight">
              {APP_NAME}
            </h2>
            <p className="text-[11px] font-mono text-amber-500 mt-0.5">
              {t('about.version', {
                version: APP_VERSION,
                // iOS builds inject their TestFlight number; desktop keeps the
                // bundle hash.
                build: hostBuild || (/^\d+$/.test(APP_STORE_BUILD) ? APP_STORE_BUILD : currentBuildId()),
              })}
              {audioBackend ? ` · ${audioBackend}` : ''}
            </p>
            <p className="text-[10px] font-mono opacity-55 mt-1">
              {t('about.planned')}
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3">
          <section
            className={`rounded-xl border p-3.5 ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#111317] border-[#2d3036]'
            }`}
          >
            <div className="flex items-center gap-2 text-amber-500 mb-2">
              <BookOpen className="w-4 h-4" />
              <h3 className="font-mono font-bold text-[11px] uppercase tracking-wider">
                {about.overviewTitle}
              </h3>
            </div>
            <p className="whitespace-pre-line text-[11px] leading-relaxed opacity-85">
              {about.overviewText}
            </p>
          </section>

          <section
            className={`rounded-xl border p-3.5 ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#111317] border-[#2d3036]'
            }`}
          >
            <div className="flex items-center gap-2 text-amber-500 mb-2">
              <Shield className="w-4 h-4" />
              <h3 className="font-mono font-bold text-[11px] uppercase tracking-wider">
                {about.licenseTitle}
              </h3>
            </div>
            <p className="whitespace-pre-line text-[11px] leading-relaxed opacity-85">
              {about.licenseText}
            </p>
            <p className="mt-2 text-[10px] font-mono opacity-55">{about.copyright}</p>
          </section>

          <section
            className={`rounded-xl border p-3.5 ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#111317] border-[#2d3036]'
            }`}
          >
            <div className="flex items-center gap-2 text-amber-500 mb-2">
              <Code2 className="w-4 h-4" />
              <h3 className="font-mono font-bold text-[11px] uppercase tracking-wider">
                {t('about.technical')}
              </h3>
            </div>
            <ul className="space-y-1.5 text-[10px] leading-relaxed opacity-80">
              {about.references.map((ref) => (
                <li key={ref} className="flex gap-1.5">
                  <span className="text-amber-500">•</span>
                  <span>{ref}</span>
                </li>
              ))}
            </ul>
          </section>

          <section
            className={`rounded-xl border p-3.5 ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#111317] border-[#2d3036]'
            }`}
          >
            <div className="flex items-center gap-2 text-amber-500 mb-2">
              <Heart className="w-4 h-4" />
              <h3 className="font-mono font-bold text-[11px] uppercase tracking-wider">
                {t('about.thanks')}
              </h3>
            </div>
            <ul className="space-y-1.5 text-[10px] leading-relaxed opacity-80">
              {about.thanks.map((thanks) => (
                <li key={thanks} className="flex gap-1.5">
                  <span className="text-amber-500">•</span>
                  <span>{thanks}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-amber-500 bg-amber-500 text-black text-xs font-mono font-bold cursor-pointer hover:bg-amber-400 transition-colors"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
