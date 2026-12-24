import React, { useState } from 'react';
import { X, HardDrive, Check, AlertTriangle, FileAudio, Info, Cpu, Disc, Activity, Usb } from 'lucide-react';
import { DeviceId, VISIBLE_DEVICE_IDS, DEVICE_PROFILES } from '../types/sp404';
import { getDeviceUITheme } from '../deviceThemes';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { isIOSHost } from '../audio/platform';

interface DeviceGuideModalProps {
  initialDeviceId?: DeviceId;
  isLightMode?: boolean;
  onClose: () => void;
}

export const DeviceGuideModal: React.FC<DeviceGuideModalProps> = ({
  initialDeviceId = 'SP-404_OG',
  isLightMode = false,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('guide.title') });
  const firstVisible: DeviceId = VISIBLE_DEVICE_IDS.includes(initialDeviceId)
    ? initialDeviceId
    : VISIBLE_DEVICE_IDS[0];
  const [selectedDevice, setSelectedDevice] = useState<DeviceId>(firstVisible);
  const [tab, setTab] = useState<'start' | 'card' | 'live' | 'usb' | 'patterns' | 'tuto'>('start');
  const device = DEVICE_PROFILES[selectedDevice];
  const isMk2 = selectedDevice === 'SP-404_MK2';
  // A tab that does not exist on the new module falls back to "Démarrage".
  const activeTab =
    !isMk2 && (tab === 'usb' || tab === 'patterns' || tab === 'live') ? 'start' : tab;
  // iOS cannot reach the USB link, LOCAL or LIVE: those two tabs are desktop
  // only, and a single note in GETTING STARTED points Mac/Windows users there.
  const sectionTabs: { id: typeof tab; label: string }[] = isMk2
    ? isIOSHost()
      ? [
          { id: 'card', label: t('guide.tab.card') },
          { id: 'start', label: t('guide.tab.start') },
          { id: 'patterns', label: t('guide.tab.patterns') },
          { id: 'tuto', label: t('guide.tab.tutoMk2') },
        ]
      : [
          { id: 'card', label: t('guide.tab.card') },
          { id: 'start', label: t('guide.tab.start') },
          { id: 'live', label: t('guide.tab.live') },
          { id: 'patterns', label: t('guide.tab.patterns') },
          { id: 'tuto', label: t('guide.tab.tutoMk2') },
          { id: 'usb', label: t('guide.tab.usb') },
        ]
    : [
        { id: 'card', label: t('guide.tab.card') },
        { id: 'start', label: t('guide.tab.start') },
        { id: 'tuto', label: t('guide.tab.tuto') },
      ];
  const guideWriteLabel =
    selectedDevice === 'SP-404_OG' || selectedDevice === 'SP-555'
      ? t('export.writeCf')
      : selectedDevice === 'SP-303'
        ? t('export.writeSmartMedia')
        : t('export.writeSd');
  const deviceTheme = getDeviceUITheme(selectedDevice, isLightMode ? 'light' : 'dark');
  const guideStyle = {
    '--guide-accent': deviceTheme.accent,
    '--guide-accent-text': deviceTheme.accentText,
    '--guide-panel': deviceTheme.panelTint,
  } as React.CSSProperties;

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={guideStyle}
        className={`relative w-full max-w-3xl max-h-[92vh] rounded-2xl p-4 sm:p-5 shadow-2xl border transition-colors flex flex-col overflow-hidden cursor-default ${
          isLightMode
            ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
            : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black'
        }`}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-3 right-3 p-1.5 rounded-lg transition-colors cursor-pointer ${
            isLightMode ? 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200' : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
          }`}
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="flex items-center gap-3 mb-3 shrink-0 pr-10">
          <div className="w-9 h-9 rounded-xl bg-[var(--guide-panel)] border border-[var(--guide-accent)] flex items-center justify-center text-[var(--guide-accent-text)] shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('guide.title', { device: device.fullName })}
            </h3>
            <p className="text-xs font-mono text-[var(--guide-accent-text)]">
              {t('guide.subtitle', {
                storage: device.maxStorageLabel,
                media:
                  selectedDevice === 'SP-404_MK2'
                    ? isIOSHost()
                      ? t('guide.media.files')
                      : t('guide.media.usb')
                    : t('guide.media.card'),
              })}
            </p>
          </div>
        </div>

        {/* Device Switcher Tabs */}
        <div className="flex flex-wrap items-center justify-center gap-1 pb-2 mb-2 shrink-0 border-b border-black/10 dark:border-white/10">
          {VISIBLE_DEVICE_IDS.map((devId) => {
            const dev = DEVICE_PROFILES[devId];
            const isTabActive = devId === selectedDevice;
            return (
              <button
                key={devId}
                type="button"
                onClick={() => setSelectedDevice(devId)}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                  isTabActive
                    ? 'bg-[var(--guide-accent)] text-black shadow-sm'
                    : isLightMode
                    ? 'bg-zinc-200 hover:bg-zinc-300 text-zinc-700'
                    : 'bg-[#25282d] hover:bg-[#2e3238] text-neutral-300'
                }`}
              >
                {dev.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Section tabs (per module, alphabetical) */}
        <div className="flex flex-wrap items-center justify-center gap-1 pb-2 mb-2 shrink-0">
          {sectionTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-pressed={activeTab === item.id}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                activeTab === item.id
                  ? 'bg-[var(--guide-panel)] border border-[var(--guide-accent)] text-[var(--guide-accent-text)]'
                  : isLightMode
                  ? 'bg-zinc-200/70 hover:bg-zinc-300 text-zinc-600'
                  : 'bg-[#25282d]/70 hover:bg-[#2e3238] text-neutral-400'
              }`}
            >
              {item.id === 'usb' && <Usb className="w-3 h-3" />}
              {item.label}
            </button>
          ))}
        </div>

        {(() => {
          const intro =
            activeTab === 'start'
              ? t('guide.intro.start')
              : activeTab === 'tuto'
              ? t('guide.intro.tuto')
              : activeTab === 'live'
              ? t('guide.intro.live')
              : activeTab === 'usb'
              ? t('guide.intro.usb')
              : '';
          return intro ? (
            <p className={`text-[10px] leading-relaxed mb-2 shrink-0 ${isLightMode ? 'text-zinc-600' : 'text-neutral-400'}`}>
              {intro}
            </p>
          ) : null;
        })()}

        {/* Content specific to selected device */}
        <div className="flex-1 overflow-y-auto pr-1 space-y-3 text-xs font-mono">
          {activeTab === 'start' && (<>
          {/* Quick Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <div className={`p-2 rounded-lg border ${isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <span className="opacity-60 block text-[9px]">{t('guide.quick.pads')}</span>
              <span className="text-[var(--guide-accent-text)] font-bold">{t('guide.quick.padsValue', { count: device.padCount, rows: device.gridRows, cols: device.gridCols })}</span>
            </div>
            <div className={`p-2 rounded-lg border ${isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <span className="opacity-60 block text-[9px]">{t('guide.quick.banks')}</span>
              <span className="text-[var(--guide-accent-text)] font-bold">{t('guide.quick.banksValue', { first: device.banks[0], last: device.banks[device.banks.length - 1] })}</span>
            </div>
            <div className={`p-2 rounded-lg border ${isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <span className="opacity-60 block text-[9px]">{t('guide.quick.rate')}</span>
              <span className="text-[var(--guide-accent-text)] font-bold">{device.sampleRate === 31250 ? '31.25 kHz (Lo-Fi)' : `${device.sampleRate / 1000} kHz`}</span>
            </div>
            <div className={`p-2 rounded-lg border ${isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <span className="opacity-60 block text-[9px]">{t('guide.quick.media')}</span>
              <span className="text-[var(--guide-accent-text)] font-bold truncate block">{device.mediaType}</span>
            </div>
          </div>

          {/* Entry flow: the app now opens on a start screen, not on the grid. */}
          <div className={`p-3 rounded-xl border space-y-1.5 ${
            isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'
          }`}>
            <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
              <Info className="w-4 h-4" />
              {t('guide.start.title')}
            </h4>
            <p className="text-[11px] leading-relaxed">
              {t('guide.start.intro')}
            </p>
            <ul className="text-[11px] leading-relaxed space-y-0.5 pl-4 list-disc">
              {isMk2 && !isIOSHost() ? (
                <>
                  <li><strong>{t('guide.start.mk2Live')}</strong>{t('guide.start.mk2LiveDesc')}</li>
                  <li><strong>{t('guide.start.mk2Project')}</strong>{t('guide.start.mk2ProjectDesc')}</li>
                </>
              ) : (
                <li><strong>{t('guide.start.openCard')}</strong>{t('guide.start.openCardDesc')}</li>
              )}
              <li><strong>{t('guide.start.createSet')}</strong>{t('guide.start.createSetDesc')}</li>
              <li><strong>{t('guide.start.empty')}</strong>{t('guide.start.emptyDesc')}</li>
            </ul>
            {isMk2 && isIOSHost() && (
              <p className="text-[10px] leading-relaxed opacity-70">{t('guide.start.iosNote')}</p>
            )}
            <p className="text-[10px] leading-relaxed opacity-70">
              {t('guide.start.note')}
            </p>
          </div>

          </>)}
          {activeTab === 'card' && (<>
          {/* Direct card write is available for these modules. */}
          {['SP-404_MK2', 'SP-404_SX_A', 'SP-404_OG', 'SP-555', 'SP-303'].includes(selectedDevice) ? (
            <div className={`p-3 rounded-xl border space-y-1.5 ${
              isLightMode ? 'bg-[var(--guide-panel)] border-[var(--guide-accent)]' : 'bg-[var(--guide-panel)] border-[var(--guide-accent)]'
            }`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <HardDrive className="w-4 h-4" />
                {t('guide.direct.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">
                {t('guide.direct.before')}{' '}
                <strong>{guideWriteLabel}</strong>
                {t('guide.direct.after')} <strong>{t('guide.direct.root')}</strong> {t('guide.direct.end')}
              </p>
              <p className="text-[10px] opacity-70">
                {selectedDevice === 'SP-404_MK2' && t('guide.direct.noteMk2')}
                {selectedDevice === 'SP-404_SX_A' && t('guide.direct.noteSx')}
                {selectedDevice === 'SP-404_OG' && t('guide.direct.noteOg')}
                {selectedDevice === 'SP-555' && t('guide.direct.note555')}
                {selectedDevice === 'SP-303' && t('guide.direct.note303')}
              </p>
            </div>
          ) : (
            <div className={`p-3 rounded-xl border ${
              isLightMode ? 'bg-[var(--guide-panel)] border-[var(--guide-accent)]' : 'bg-[var(--guide-panel)] border-[var(--guide-accent)]'
            }`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                {t('guide.direct.unavailable')}
              </h4>
              <p className="text-[10px] leading-relaxed opacity-80">
                {t('guide.direct.unavailableDesc')}
              </p>
            </div>
          )}

          {/* Card analysis + Merge / Move / Integrate, shared by every card machine. */}
          {['SP-404_OG', 'SP-555', 'SP-404_SX_A', 'SP-303'].includes(selectedDevice) && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${
              isLightMode ? 'bg-[var(--guide-panel)] border-[var(--guide-accent)]' : 'bg-[var(--guide-panel)] border-[var(--guide-accent)]'
            }`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Disc className="w-4 h-4" />
                {t('guide.analysis.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">
                {t('guide.analysis.intro')}
              </p>
              <ul className="text-[11px] leading-relaxed space-y-0.5 pl-4 list-disc">
                <li><strong>{t('guide.analysis.replace')}</strong>{t('guide.analysis.replaceDesc')}</li>
                {selectedDevice !== 'SP-303' && (
                  <li><strong>{t('guide.analysis.merge')}</strong>{t('guide.analysis.mergeDesc')}</li>
                )}
                {selectedDevice !== 'SP-303' && (
                  <li><strong>{t('guide.analysis.keep')}</strong>{t('guide.analysis.keepDesc')}</li>
                )}
                {selectedDevice !== 'SP-303' && (
                  <li><strong>{t('guide.analysis.move')}</strong>{t('guide.analysis.moveDesc')}</li>
                )}
                <li><strong>{t('guide.analysis.integrate')}</strong>{t('guide.analysis.integrateDesc')}</li>
              </ul>
              <p className="text-[10px] leading-relaxed opacity-70">
                {selectedDevice === 'SP-303'
                  ? t('guide.analysis.note303')
                  : t('guide.analysis.noteOther')}{' '}
                {t('guide.analysis.noteEnd')}
              </p>
            </div>
          )}

          </>)}
          {activeTab === 'usb' && isMk2 && (<>
          {/* MK2 project management over USB. */}
          {selectedDevice === 'SP-404_MK2' && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Cpu className="w-4 h-4" />
                {isIOSHost() ? t('guide.usb.titleIos') : t('guide.usb.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">
                {isIOSHost() ? t('guide.usb.iosNote') : t('guide.usb.intro')}
              </p>
              {!isIOSHost() && (
                <ul className="text-[11px] leading-relaxed space-y-0.5 pl-4 list-disc">
                  <li><strong>{t('guide.usb.load')}</strong>{t('guide.usb.loadDesc')}</li>
                  <li><strong>{t('guide.usb.send')}</strong>{t('guide.usb.sendDesc')}</li>
                  <li><strong>{t('guide.usb.erase')}</strong>{t('guide.usb.eraseDesc')}</li>
                  <li><strong>{t('guide.usb.delete')}</strong>{t('guide.usb.deleteDesc')}</li>
                  <li><strong>{t('guide.usb.rename')}</strong>{t('guide.usb.renameDesc')}</li>
                  <li><strong>{t('guide.usb.copy')}</strong>{t('guide.usb.copyDesc')}</li>
                </ul>
              )}
              <p className="text-[10px] leading-relaxed opacity-70">
                {t('guide.usb.note')}
              </p>
            </div>
          )}

          {/* MK2 pad velocity: two settings, a frequent confusion. */}
          {selectedDevice === 'SP-404_MK2' && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Activity className="w-4 h-4" />
                {t('guide.mk2Vel.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">{t('guide.mk2Vel.intro')}</p>
              <ul className="text-[11px] leading-relaxed space-y-0.5 pl-4 list-disc">
                <li><strong>{t('guide.mk2Vel.perPad')}</strong>{t('guide.mk2Vel.perPadDesc')}</li>
                <li><strong>{t('guide.mk2Vel.global')}</strong>{t('guide.mk2Vel.globalDesc')}</li>
              </ul>
              <p className="text-[10px] leading-relaxed opacity-70">{t('guide.mk2Vel.note')}</p>
            </div>
          )}

          </>)}
          {activeTab === 'card' && (<>
          {/* Device specific guide */}
          {selectedDevice === 'SP-202' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.sp202.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp202.media')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sp202.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp202.files')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-303' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  {t('guide.sp303.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp303.format')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sp303.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp303.layout')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.sp303.title3')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp303.lofi')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-404_OG' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.og.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.cf')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.og.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.root')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.og.title3')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.drag1')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.drag2')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Disc className="w-4 h-4" />
                  {t('guide.og.title4')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.native1')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.native2')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.perpad')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.dev.tempo')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.og.bytes')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-404_SX_A' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.sx.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sx.sd')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sx.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sx.folder')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.dev.tempo')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                           {t('guide.sx.title3')}
       </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sx.drag')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-404_MK2' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.mk2.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.mk2.sd')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.mk2.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.mk2.import')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-505' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.sp505.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp505.card')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sp505.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp505.files')}
                </p>
              </div>
            </div>
          )}

          {selectedDevice === 'SP-555' && (
            <div className="space-y-2">
              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <Info className="w-4 h-4" />
                  {t('guide.sp555.title1')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp555.cf')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sp555.title2')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp555.native')}
                </p>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.dev.tempo')}
                </p>
              </div>

              <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
                <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                  <FileAudio className="w-4 h-4" />
                  {t('guide.sp555.title3')}
                </h4>
                <p className="text-[11px] leading-relaxed">
                  {t('guide.sp555.legacy')}
                </p>
              </div>
            </div>
          )}
          </>)}
          {activeTab === 'live' && isMk2 && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Cpu className="w-4 h-4" />
                {t('guide.live.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">{t('guide.live.intro')}</p>
              <ul className="text-[11px] leading-relaxed space-y-1 pl-4 list-disc">
                <li><strong>LOCAL</strong> — {t('guide.live.local')}</li>
                <li><strong>LIVE</strong> — {t('guide.live.live')}</li>
                <li><strong>Start MK2 Live</strong> — {t('guide.live.start')}</li>
              </ul>
              <p className="text-[11px] leading-relaxed">{t('guide.live.projects')}</p>
              {isIOSHost() && (
                <p className="text-[10px] leading-relaxed opacity-70">{t('guide.live.ios')}</p>
              )}
            </div>
          )}
          {activeTab === 'patterns' && isMk2 && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Activity className="w-4 h-4" />
                {t('guide.patterns.title')}
              </h4>
              <p className="text-[11px] leading-relaxed">{t('guide.patterns.intro')}</p>
              <p className="text-[11px] leading-relaxed">{t('guide.patterns.local')}</p>
              <p className="text-[11px] leading-relaxed">{t('guide.patterns.desktop')}</p>
            </div>
          )}
          {activeTab === 'tuto' && (
            <div className={`p-3 rounded-xl border space-y-1.5 ${isLightMode ? 'bg-zinc-200/80 border-zinc-300' : 'bg-neutral-950 border-neutral-800'}`}>
              <h4 className="text-xs font-bold text-[var(--guide-accent-text)] flex items-center gap-1.5">
                <Check className="w-4 h-4" />
                {isMk2 ? t('guide.tutoMk2.title') : t('guide.tuto.title')}
              </h4>
              {isMk2 ? (
                <div className="space-y-2">
                  {[
                    { title: t('guide.tutoMk2.blankTitle'), steps: [t('guide.tutoMk2.blank1'), t('guide.tutoMk2.blank2'), t('guide.tutoMk2.blank3')] },
                    { title: t('guide.tutoMk2.existingTitle'), steps: [t('guide.tutoMk2.existing1'), t('guide.tutoMk2.existing2')] },
                    ...(isIOSHost()
                      ? []
                      : [{ title: t('guide.tutoMk2.liveTitle'), steps: [t('guide.tutoMk2.live1'), t('guide.tutoMk2.live2'), t('guide.tutoMk2.live3')] }]),
                  ].map((block) => (
                    <div key={block.title}>
                      <p className="text-[11px] font-bold text-[var(--guide-accent-text)]">{block.title}</p>
                      <ol className="text-[11px] leading-relaxed space-y-1 pl-4 list-decimal">
                        {block.steps.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              ) : (
                <ol className="text-[11px] leading-relaxed space-y-1 pl-4 list-decimal">
                  {[t('guide.tuto.s1'), t('guide.tuto.s2'), t('guide.tuto.s3'), t('guide.tuto.s4')].map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-2.5 border-t border-black/10 dark:border-white/10 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-[var(--guide-accent)] hover:opacity-90 text-black text-xs font-mono font-bold transition-all cursor-pointer"
          >
            {t('guide.gotIt')}
          </button>
        </div>
      </div>
    </div>
  );
};

// Backwards-compatible export for CfGuideModal
export const CfGuideModal = DeviceGuideModal;
