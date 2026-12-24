import React, { useEffect, useState } from 'react';
import {
  X,
  Settings as SettingsIcon,
  Sun,
  Moon,
  Palette,
  SlidersHorizontal,
  Piano,
  Info,
  Heart,
  Wrench,
} from 'lucide-react';
import { APP_BUILD, APP_CHANNEL, APP_NAME, APP_VERSION, currentBuildId } from '../appMeta';
import { LANGUAGES } from '../i18n/languages';
import { useI18n } from '../i18n';
import { MidiSettingsPanel, MidiSettingsPanelProps } from './MidiSettingsPanel';
import { Mk2DiagnosticsPanel } from './Mk2DiagnosticsPanel';
import { useModalA11y } from '../hooks/useModalA11y';

export type BpmRangeChoice = 'default' | 'r99' | 'r79' | 'r69' | 'r49';

type SettingsTab = 'appearance' | 'audio' | 'midi' | 'about' | 'advanced';

interface SettingsModalProps extends MidiSettingsPanelProps {
  isLightMode?: boolean;
  theme: 'dark' | 'light';
  onSetTheme: (theme: 'dark' | 'light') => void;
  onOpenSkin: () => void;
  /** Analyse every file imported onto an MK2 pad and store its tempo. */
  autoBpm: boolean;
  onChangeAutoBpm: (value: boolean) => void;
  bpmRange: BpmRangeChoice;
  onChangeBpmRange: (value: BpmRangeChoice) => void;
  fadeMs: number;
  onChangeFadeMs: (value: number) => void;
  /** '' = the OS default output. */
  audioOutputId: string;
  onChangeAudioOutputId: (value: string) => void;
  /** iPhone only: hide the pad metadata line. */
  padInfo: 'minimal' | 'full';
  onChangePadInfo: (value: 'minimal' | 'full') => void;
  onClose: () => void;
}

import { MK2_USB_AVAILABLE } from '../platform';
import { isIOSHost } from '../audio/platform';

const ALL_TABS: Array<{ id: SettingsTab; labelKey: string; Icon: typeof Sun }> = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', Icon: Palette },
  { id: 'audio', labelKey: 'settings.tab.audio', Icon: SlidersHorizontal },
  { id: 'midi', labelKey: 'settings.tab.midi', Icon: Piano },
  { id: 'about', labelKey: 'settings.tab.about', Icon: Info },
  { id: 'advanced', labelKey: 'settings.tab.advanced', Icon: Wrench },
];

// The Advanced tab only holds MK2 USB support tools: hide it on iPad, where
// the link does not exist.
const TABS = ALL_TABS.filter((tab) => tab.id !== 'advanced' || MK2_USB_AVAILABLE);

/**
 * Global application settings. Stored with the other preferences (theme,
 * volume, MIDI ports, skin) so they survive a restart.
 */
export const SettingsModal: React.FC<SettingsModalProps> = ({
  isLightMode = false,
  theme,
  onSetTheme,
  onOpenSkin,
  autoBpm,
  onChangeAutoBpm,
  bpmRange,
  onChangeBpmRange,
  fadeMs,
  onChangeFadeMs,
  audioOutputId,
  padInfo,
  onChangePadInfo,
  onChangeAudioOutputId,
  onClose,
  ...midiProps
}) => {
  const { language, setLanguage, t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('menu.settings') });
  const [tab, setTab] = useState<SettingsTab>('appearance');
  // Output devices: Chromium exposes `setSinkId` on the AudioContext and on
  // media elements. Windows moves its default output to the MK2 when it is
  // plugged in, so the app offers an explicit choice.
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [canPickOutput, setCanPickOutput] = useState(false);
  useEffect(() => {
    const proto = typeof window !== 'undefined' ? window.AudioContext?.prototype : undefined;
    setCanPickOutput(
      !!proto && typeof (proto as unknown as { setSinkId?: unknown }).setSinkId === 'function'
    );
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!media?.enumerateDevices) return;
    let alive = true;
    const load = async () => {
      try {
        const devices = await media.enumerateDevices();
        if (alive) setOutputs(devices.filter((device) => device.kind === 'audiooutput'));
      } catch {
        /* no permission/devices: keep the default entry */
      }
    };
    void load();
    media.addEventListener?.('devicechange', load);
    return () => {
      alive = false;
      media.removeEventListener?.('devicechange', load);
    };
  }, []);

  const selectCls = `w-full h-8 rounded-lg border px-2 text-[11px] font-mono cursor-pointer ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-800'
      : 'bg-[#1b1d21] border-[#34383e] text-amber-400'
  }`;
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const optionCls = (active: boolean) =>
    `flex-1 h-9 flex items-center justify-center gap-2 rounded-lg border text-xs font-mono font-bold cursor-pointer ${
      active
        ? 'bg-amber-500/20 border-amber-500 text-amber-500'
        : isLightMode
          ? 'bg-zinc-100 border-zinc-300 text-zinc-600 hover:bg-zinc-50'
          : 'bg-neutral-900 border-neutral-700 text-neutral-400 hover:bg-neutral-800'
    }`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
      onClick={onClose}
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        className={`w-full ${tab === 'advanced' ? 'max-w-3xl' : 'max-w-2xl'} max-h-[92vh] flex flex-col rounded-2xl border shadow-2xl cursor-default overflow-hidden outline-none ${
          isLightMode ? 'bg-white border-zinc-300' : 'bg-[#17191d] border-[#2c2f35]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`flex items-center justify-between px-4 py-3 border-b shrink-0 ${
            isLightMode ? 'border-zinc-200' : 'border-[#2c2f35]'
          }`}
        >
          <div className="flex items-center gap-2">
            <SettingsIcon className="w-4 h-4 text-amber-500" />
            <span className="text-xs font-mono font-bold tracking-wider">{t('settings.title')}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('settings.close')}
            className={`h-7 w-7 flex items-center justify-center rounded-lg border cursor-pointer ${
              isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
            }`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div
          className={`flex gap-1 px-3 py-2 border-b shrink-0 ${
            isLightMode ? 'border-zinc-200' : 'border-[#2c2f35]'
          }`}
        >
          {TABS.map(({ id, labelKey, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-pressed={active}
                className={`flex-1 h-8 flex items-center justify-center gap-1.5 rounded-lg border text-[11px] font-mono font-bold cursor-pointer ${
                  active
                    ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                    : isLightMode
                      ? 'bg-zinc-100 border-zinc-300 text-zinc-600 hover:bg-zinc-50'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-400 hover:bg-neutral-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t(labelKey)}
              </button>
            );
          })}
        </div>

        <div className="p-4 overflow-y-auto min-h-[320px]">
          {tab === 'appearance' && (
            <div className="space-y-5">
              <div>
                <span className="block text-xs font-mono font-bold mb-2">{t('settings.theme')}</span>
                <div className="flex gap-2">
                  {([
                    { value: 'light' as const, labelKey: 'settings.theme.light', Icon: Sun },
                    { value: 'dark' as const, labelKey: 'settings.theme.dark', Icon: Moon },
                  ]).map(({ value, labelKey, Icon }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => onSetTheme(value)}
                      aria-pressed={theme === value}
                      className={optionCls(theme === value)}
                    >
                      <Icon className="w-4 h-4" />
                      {t(labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-mono font-bold mb-1">{t('settings.language')}</span>
                <div className="flex gap-2">
                  {LANGUAGES.map(({ value, label }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setLanguage(value)}
                      aria-pressed={language === value}
                      className={optionCls(language === value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className={`text-[10px] mt-1.5 ${muted}`}>{t('settings.language.note')}</p>
              </div>

              <div className={isIOSHost() ? 'block' : 'hidden'}>
                <span className="block text-xs font-mono font-bold mb-1">{t('settings.padInfo')}</span>
                <div className="flex gap-2">
                  {([
                    { value: 'minimal' as const, labelKey: 'settings.padInfo.minimal' },
                    { value: 'full' as const, labelKey: 'settings.padInfo.full' },
                  ]).map(({ value, labelKey }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => onChangePadInfo(value)}
                      aria-pressed={padInfo === value}
                      className={optionCls(padInfo === value)}
                    >
                      {t(labelKey)}
                    </button>
                  ))}
                </div>
                <p className={`text-[10px] mt-1.5 ${muted}`}>{t('settings.padInfo.desc')}</p>
              </div>

              <div>
                <span className="block text-xs font-mono font-bold mb-1">{t('settings.skin')}</span>
                <p className={`text-[11px] mb-2 ${muted}`}>{t('settings.skin.description')}</p>
                <button
                  type="button"
                  onClick={onOpenSkin}
                  className={`h-9 px-3 rounded-lg border text-xs font-mono font-bold cursor-pointer ${
                    isLightMode
                      ? 'bg-zinc-100 border-zinc-300 text-zinc-700 hover:bg-zinc-50'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-300 hover:bg-neutral-800'
                  }`}
                >
                  {t('settings.skin.open')}
                </button>
              </div>
            </div>
          )}

          {tab === 'audio' && (
            <div className="space-y-4">
              <div>
                <span className="block text-xs font-mono font-bold mb-1">
                  {t('settings.audio.output')}
                </span>
                <select
                  value={audioOutputId}
                  onChange={(e) => onChangeAudioOutputId(e.target.value)}
                  disabled={!canPickOutput}
                  className={`${selectCls} ${canPickOutput ? '' : 'opacity-50 cursor-not-allowed'}`}
                >
                  <option value="">{t('settings.audio.outputDefault')}</option>
                  {outputs
                    .filter((device) => device.deviceId && device.deviceId !== 'default')
                    .map((device, index) => (
                      <option key={device.deviceId} value={device.deviceId}>
                        {device.label || `Output ${index + 1}`}
                      </option>
                    ))}
                </select>
                <span className={`block text-[10px] mt-1 ${muted}`}>
                  {canPickOutput
                    ? t('settings.audio.outputDesc')
                    : t('settings.audio.outputUnsupported')}
                </span>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoBpm}
                  onChange={(e) => onChangeAutoBpm(e.target.checked)}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  <span className="block text-xs font-mono font-bold">
                    {t('settings.audio.detectBpm')}
                  </span>
                  <span className={`block text-[11px] mt-0.5 ${muted}`}>
                    {t('settings.audio.detectBpmDesc')}
                  </span>
                </span>
              </label>

              <div>
                <span className="block text-xs font-mono font-bold mb-1">
                  {t('settings.audio.bpmRange')}
                </span>
                <select
                  value={bpmRange}
                  onChange={(e) => onChangeBpmRange(e.target.value as BpmRangeChoice)}
                  className={selectCls}
                >
                  <option value="default">{t('settings.audio.range.default')}</option>
                  <option value="r99">{t('settings.audio.range.fast')}</option>
                  <option value="r79">{t('settings.audio.range.r79')}</option>
                  <option value="r69">{t('settings.audio.range.r69')}</option>
                  <option value="r49">{t('settings.audio.range.slow')}</option>
                </select>
                <span className={`block text-[10px] mt-1 ${muted}`}>
                  {t('settings.audio.bpmRangeDesc')}
                </span>
              </div>

              <div>
                <span className="block text-xs font-mono font-bold mb-1">
                  {t('settings.audio.fade')}
                </span>
                <select
                  value={fadeMs}
                  onChange={(e) => onChangeFadeMs(Number(e.target.value))}
                  className={selectCls}
                >
                  <option value={250}>250 ms</option>
                  <option value={500}>{t('settings.audio.fade.default')}</option>
                  <option value={1000}>1 s</option>
                  <option value={2000}>2 s</option>
                </select>
              </div>

              <p className={`text-[10px] font-mono ${muted}`}>{t('settings.audio.stored')}</p>
            </div>
          )}

          {tab === 'midi' && <MidiSettingsPanel isLightMode={isLightMode} {...midiProps} />}

          {tab === 'advanced' && <Mk2DiagnosticsPanel isLightMode={isLightMode} />}

          {tab === 'about' && (
            <div className="space-y-4 text-xs font-mono">
              <div>
                <div className="text-sm font-bold">{APP_NAME}</div>
                <div className={`text-[11px] mt-0.5 ${muted}`}>
                  {t('settings.about.version', {
                    version: APP_VERSION,
                  })}
                </div>
                <div className={`text-[10px] mt-0.5 ${muted}`}>
                  {t('settings.about.build', { build: currentBuildId(), date: APP_BUILD })}
                </div>
              </div>
              <p className={`text-[11px] leading-relaxed ${muted}`}>
                {t('settings.about.description')}
              </p>
              <div className={`text-[10px] leading-relaxed ${muted}`}>
                {t('settings.about.licence')}
              </div>
              <a
                href="https://www.paypal.com/paypalme/lawkyz"
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-xs font-mono font-bold ${
                  isLightMode
                    ? 'border-rose-300 bg-rose-50 text-rose-600 hover:bg-rose-100'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
                }`}
              >
                <Heart className="w-3.5 h-3.5" />
                {t('menu.support')}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
