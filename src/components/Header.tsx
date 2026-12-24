import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, Save, Volume2, VolumeX, Sparkles, HelpCircle, Sun, Moon, Settings, Usb, Heart, Menu, Info, FilePlus, type LucideIcon, ListMusic, Monitor } from 'lucide-react';
import { LedDisplay } from './LedDisplay';
import { StorageGaugeInfo } from '../audio/storageGauge';
import { DeviceId, VISIBLE_DEVICE_IDS, DEVICE_PROFILES } from '../types/sp404';
import { APP_NAME, APP_VERSION } from '../appMeta';
import { LoadChoiceModal } from './LoadChoiceModal';
import { useI18n } from '../i18n';

interface HeaderProps {
  targetDevice: DeviceId;
  onSelectDevice: (dev: DeviceId) => void;
  setName: string;
  onSetNameChange: (name: string) => void;
  ledText: string;
  ledSubtext: string;
  totalSamples: number;
  totalCapacity: number;
  storageInfo?: StorageGaugeInfo;
  volume: number;
  onVolumeChange: (vol: number) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onLoadDemoKit: () => void;
  onOpenGuide: () => void;
  onOpenSettings?: () => void;
  /** MK2 only: read-only pattern list + MIDI export. */
  onOpenPatterns?: () => void;
  /** MK2 only: startup and screen saver image editor. */
  onOpenScreens?: () => void;
  onOpenAbout: () => void;
  onNewProject?: () => void;
  /** Selected pad, e.g. "C.01" — the card shows this instead of the LED text. */
  padLabel?: string;
  onSaveProject: () => void;
  onLoadProject: (file: File) => void;
  onLoadFolder: (files: File[]) => void;
  onExportSP: () => void;
  isExporting: boolean;
  showMk2Storage?: boolean;
  onOpenMk2Storage?: () => void;
  /** Automatic read-only MK2 vendor-link follow indicator. */
  showMk2Follow?: boolean;
  followActive?: boolean;
  /** True when the user paused the automatic MK2 follow. */
  followPaused?: boolean;
  onToggleFollow?: () => void;
  /** LOCAL: MK2 -> app controller only. LIVE: app <-> MK2. */
  mk2Mode?: 'local' | 'live';
  onToggleMk2Mode?: () => void;
  /** Open the MK2 project picker (LIVE enters or switches project). */
  onOpenMk2ProjectPicker?: () => void;
  /** iOS: LIVE MIDI mode (CoreMIDI, no USB storage link). */
  showMidiLive?: boolean;
  midiLiveActive?: boolean;
  midiLiveConnected?: boolean;
  onToggleMidiLive?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  targetDevice,
  onSelectDevice,
  setName,
  onSetNameChange,
  ledText,
  ledSubtext,
  volume,
  onVolumeChange,
  theme,
  onToggleTheme,
  onLoadDemoKit,
  onOpenGuide,
  onOpenSettings,
  onOpenPatterns,
  onOpenScreens,
  onOpenAbout,
  onNewProject,
  padLabel,
  onSaveProject,
  onLoadProject,
  onLoadFolder,
  onExportSP,
  isExporting,
  showMk2Storage = false,
  onOpenMk2Storage,
  showMk2Follow = false,
  followActive = false,
  followPaused = false,
  onToggleFollow,
  mk2Mode = 'local',
  onToggleMk2Mode,
  onOpenMk2ProjectPicker,
  showMidiLive = false,
  midiLiveActive = false,
  midiLiveConnected = false,
  onToggleMidiLive,
}) => {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState<boolean>(false);

  // Touch devices have no mouseleave: tapping anywhere outside the menu closes
  // it (the toggle itself is inside the root and keeps working).
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-menu-root]')) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [menuOpen]);

  /**
   * iOS sets `navigator.standalone` for a home-screen app, but its
   * `safe-area-inset-top` is 0 in that mode on some iPadOS versions: the
   * header and the status bar overlapped. Keep a hard floor for that case.
   */
  // The web clip now uses `apple-mobile-web-app-status-bar-style=default`, so
  // iOS reserves the status bar and the page starts below it: no padding hack.
  const standaloneTop = '0px';
  // The mobile (portrait) bar has its own button: the desktop one is hidden
  // below `lg`, which is exactly an iPad in portrait.
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [mobileMenuPos, setMobileMenuPos] = useState<{ left: number; top: number }>({
    left: 8,
    top: 72,
  });
  const mobileMenuRootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-mobile-menu-root]')) setMobileMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [mobileMenuOpen]);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [isLoadChoiceOpen, setIsLoadChoiceOpen] = React.useState(false);
  const isLightMode = theme === 'light';

  useEffect(() => {
    // `webkitdirectory` is not in React's HTML input typings.
    const input = folderInputRef.current;
    if (!input) return;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
  }, []);
  const currentProfile = DEVICE_PROFILES[targetDevice];

  // Group the hamburger menu by intent instead of listing features.
  type MenuEntry = { label: string; Icon: LucideIcon; run: () => void };
  const menuGroups: Array<{ title: string; items: MenuEntry[] }> = [
    {
      title: t('menu.project'),
      items: [
        ...(onNewProject ? [{ label: t('menu.newProject'), Icon: FilePlus, run: onNewProject }] : []),
        { label: t('menu.demoKit'), Icon: Sparkles, run: onLoadDemoKit },
      ],
    },
    {
      title: t('menu.hardware'),
      items: [
        { label: t('menu.hardwareGuide'), Icon: HelpCircle, run: onOpenGuide },
        ...(onOpenPatterns ? [{ label: t('menu.patterns'), Icon: ListMusic, run: onOpenPatterns }] : []),
        ...(onOpenScreens ? [{ label: t('menu.screens'), Icon: Monitor, run: onOpenScreens }] : []),
      ],
    },
    {
      title: t('menu.application'),
      items: [
        ...(onOpenSettings ? [{ label: t('menu.settings'), Icon: Settings, run: onOpenSettings }] : []),
        {
          label: isLightMode ? t('header.themeDark') : t('header.themeLight'),
          Icon: isLightMode ? Moon : Sun,
          run: onToggleTheme,
        },
        { label: t('menu.about'), Icon: Info, run: onOpenAbout },
      ],
    },
  ].filter((group) => group.items.length > 0);

  const handleProjectFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onLoadProject(file);
    }
    e.target.value = '';
  };

  const handleFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onLoadFolder(files);
    }
    e.target.value = '';
  };

  const renderMenuBody = (close: () => void) => (
    <>
                {menuGroups.map((group, groupIndex) => (
                  <div
                    key={group.title}
                    className={
                      groupIndex > 0
                        ? `border-t ${isLightMode ? 'border-zinc-200' : 'border-[#33373d]'}`
                        : ''
                    }
                  >
                    <div className="px-3 pt-2 pb-1 text-[8px] font-mono font-bold uppercase tracking-widest opacity-45">
                      {group.title}
                    </div>
                    {group.items.map(({ label, Icon, run }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => { close(); run(); }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-[11px] font-mono cursor-pointer ${
                          isLightMode ? 'hover:bg-zinc-100 text-zinc-700' : 'hover:bg-white/[0.06] text-neutral-300'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 opacity-70" />
                        {label}
                      </button>
                    ))}
                  </div>
                ))}
                <a
                  href="https://www.paypal.com/paypalme/lawkyz"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => close()}
                  className={`flex items-center gap-2.5 px-3 py-2 text-[11px] font-mono border-t ${
                    isLightMode ? 'border-zinc-200 text-rose-600 hover:bg-zinc-100' : 'border-[#33373d] text-rose-400 hover:bg-white/[0.06]'
                  }`}
                >
                  <Heart className="w-3.5 h-3.5 opacity-80" />
                  {t('menu.support')}
                </a>
    </>
  );

  const renderMidiLiveControl = (variant: 'desktop' | 'tablet' | 'phone') => {
    if (!showMidiLive || !onToggleMidiLive) return null;
    const height = variant === 'tablet' ? 'h-10' : 'h-9';
    const textCls = variant === 'desktop' ? 'hidden xl:inline text-[10px]' : 'text-[10px]';
    return (
      <button
        type="button"
        onClick={onToggleMidiLive}
        aria-pressed={midiLiveActive}
        title={midiLiveActive ? t('header.midiLiveOffTitle') : t('header.midiLiveOnTitle')}
        className={`${height} flex items-center gap-1 px-2 rounded-lg border font-mono transition-colors cursor-pointer shrink-0 ${variant === 'desktop' ? 'max-sm:hidden' : ''} ${
          midiLiveActive
            ? isLightMode
              ? 'border-amber-400 bg-amber-100 text-amber-900'
              : 'border-amber-500/70 bg-amber-500/15 text-amber-300'
            : isLightMode
              ? 'border-zinc-300 bg-zinc-200/70 text-zinc-600 hover:bg-zinc-200'
              : 'border-[#2c2f35] bg-[#1e2024] text-neutral-400 hover:bg-[#262a30]'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            midiLiveActive
              ? midiLiveConnected
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-amber-400'
              : 'bg-neutral-400'
          }`}
        />
        <span className={textCls}>{midiLiveActive ? t('header.midiLiveOn') : t('header.midiLive')}</span>
      </button>
    );
  };

  return (
    <header
      style={{ paddingTop: standaloneTop }}
      className={`w-full border-b sticky top-0 z-30 backdrop-blur-md px-2.5 sm:px-3 py-2 shadow-md transition-colors shrink-0 ${
        isLightMode
          ? 'bg-zinc-100/95 border-zinc-300 text-zinc-900 shadow-zinc-300/40'
          : 'bg-[#151719]/95 border-[#282a2f] text-neutral-100 shadow-black/80'
      }`}
    >
      <input
        ref={projectInputRef}
        type="file"
        accept=".spa,.zip,application/zip,application/x-zip-compressed,application/octet-stream"
        data-project-input="true"
        className="hidden"
        onChange={handleProjectFileChange}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        data-project-input="true"
        className="hidden"
        onChange={handleFolderChange}
        aria-label="Choose native project folder"
      />

      {/* =========================================================================
          DESKTOP TOP BAR (lg:flex) - Unified horizontal row with uniform h-9 elements
          ========================================================================= */}
      <div className="sp-desktop-bar hidden lg:flex max-w-7xl mx-auto items-center gap-[10px]">
        {/* Left Section: Branding and Target Device Selector */}
        <div className="sp-desktop-left flex items-center gap-[10px] shrink-0 ml-auto">
          {/* App Name opens the About / version / license panel. */}
          <button
            type="button"
            onClick={onOpenAbout}
            title={`About ${APP_NAME} — version ${APP_VERSION}`}
            aria-label={`About ${APP_NAME}, version ${APP_VERSION}`}
            className="h-9 flex items-center gap-1.5 shrink-0 text-left cursor-pointer rounded-md hover:opacity-90 focus-visible:outline-2 focus-visible:outline-amber-500"
          >
            <div className="flex flex-col justify-center">
              <div className="flex items-center gap-1 leading-none">
                <span className={`font-['Chakra_Petch',_sans-serif] font-bold text-sm tracking-wider ${isLightMode ? 'text-zinc-900' : 'text-white'}`}>
                  SP
                </span>
                <span className="font-['Chakra_Petch',_sans-serif] font-extrabold text-sm text-[var(--dev-accent)]">
                  ARCHITECT
                </span>

              </div>
              <span className="text-[8px] font-mono opacity-60 tracking-wider leading-none mt-0.5">
                {t('header.tagline')}
              </span>
            </div>
          </button>

          {/* App menu: the rarely used functions live here (nothing removed). */}
          <div className="relative shrink-0" data-menu-root>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              title={t('menu.title')}
              aria-label={t('menu.aria')}
              data-testid="app-menu"
              data-modal-return
              aria-expanded={menuOpen}
              className={`h-9 w-9 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200/90 border-zinc-300 text-zinc-700 hover:bg-zinc-200'
                  : 'bg-[#1e2024] border-[#2c2f35] text-neutral-300 hover:bg-[#262a30]'
              }`}
            >
              <Menu className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div
                className={`absolute right-0 top-11 z-50 w-56 max-w-[calc(100vw-1rem)] rounded-xl border shadow-xl overflow-hidden ${
                  isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1b1d21] border-[#33373d]'
                }`}
                onMouseLeave={() => setMenuOpen(false)}
              >
                {renderMenuBody(() => setMenuOpen(false))}
              </div>
            )}
          </div>

          {/* TARGET DEVICE SELECTOR DROPDOWN (Uniform h-9, Centered text, Slider icon removed) */}
          <div
            className={`h-9 flex flex-col justify-center px-2.5 rounded-lg border transition-colors shrink-0 ${
              isLightMode
                ? 'bg-[var(--dev-accent)] border-transparent'
                : 'bg-[#1e2024] border-[#2c2f35]'
            }`}
          >
            <label className="text-[7px] font-mono uppercase font-bold opacity-60 leading-none mb-0.5 text-center">
              {t('header.device')}
            </label>
            <select
              value={targetDevice}
              onChange={(e) => onSelectDevice(e.target.value as DeviceId)}
              aria-label="Target sampler"
              style={{ textAlign: 'center' }}
              className={`sp-device-select bg-transparent font-['Chakra_Petch',_sans-serif] font-bold text-xs sm:text-sm focus:outline-none cursor-pointer text-center [text-align-last:center] leading-none ${
                isLightMode ? 'text-black/85' : 'text-amber-400'
              }`}
            >
              {VISIBLE_DEVICE_IDS.map((devId) => {
                const prof = DEVICE_PROFILES[devId];
                return (
                  <option
                    key={devId}
                    value={devId}
                    className={`text-center ${isLightMode ? 'bg-white text-zinc-900' : 'bg-neutral-900 text-neutral-100'}`}
                  >
                    {prof.name}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Middle-Left Section: Centered Set Name and Compact Volume Slider (Uniform h-9) */}
        <div className="flex items-center gap-[10px] shrink-0">
          {/* Set Name Container (Uniform h-9, Centered text) */}
          <div
            className={`h-9 flex flex-col justify-center px-2.5 rounded-lg border transition-colors shrink-0 w-24 xl:w-32 2xl:w-36 ${
              isLightMode
                ? 'bg-zinc-200/90 border-zinc-300'
                : 'bg-[#1e2024] border-[#2c2f35]'
            }`}
          >
            <label className="text-[7px] font-mono font-bold uppercase opacity-60 leading-none mb-0.5 text-center">
              {t('header.setName')}
            </label>
            <input
              type="text"
              value={setName}
              onChange={(e) => onSetNameChange(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={(e) => onSetNameChange(e.currentTarget.value)}
              enterKeyHint="done"
              aria-label="Set name"
              placeholder="Live_Set"
              style={{ textAlign: 'center' }}
              className={`sp-setname-input w-full bg-transparent text-xs font-mono font-bold focus:outline-none leading-none text-center ${
                isLightMode ? 'text-black/85' : 'text-amber-400'
              }`}
            />
          </div>

        {/* =====================================================================
            CENTRAL "HARDWARE SCREEN" LAYOUT (Selected Pad Display)
            Positioned in the exact center between the Volume slider and Light/Dark toggle.
            Styled as an authentic hardware sampler digital screen (Uniform h-9).
            ===================================================================== */}
        <div
          className={`h-9 hidden xl:flex items-center gap-2 px-2.5 rounded-lg border transition-all select-none shrink-0 ${
            isLightMode
              ? 'bg-[#18191d] border-zinc-400/90 text-amber-400 shadow-[inset_0_2px_4px_rgba(0,0,0,0.6),0_1px_2px_rgba(0,0,0,0.08)]'
              : 'bg-[#0b0c0f] border-[#2c2f36] text-amber-400 shadow-[inset_0_2px_5px_rgba(0,0,0,0.95)]'
          }`}
          title={`Central Hardware Screen: Selected Pad ${ledText} (${ledSubtext})`}
        >
          {/* Card of the selected pad: replaces the round LED bezel (mockup). */}
          <div className="flex flex-col justify-center leading-none">
            <div className="flex items-center gap-1 leading-none mb-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shadow-[0_0_5px_#f59e0b] animate-pulse shrink-0" />
              <span className="text-[7px] font-mono uppercase tracking-widest text-amber-500/80 font-bold leading-none">
                {t('header.selectedPad')}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5 leading-none">
              <span className="font-['Chakra_Petch',_monospace] font-extrabold text-sm tracking-wider text-white leading-none">
                {padLabel ?? ledText}
              </span>
              <span className="text-[8px] font-mono px-1 rounded bg-white/15 text-white font-bold border border-white/25 leading-none uppercase">
                {ledSubtext}
              </span>
            </div>
          </div>
        </div>

          {/* Compact Horizontal Master Volume Slider Container (Uniform h-9, max-w-[120px]) */}
          <div
            className={`h-9 flex items-center gap-1.5 px-2 rounded-lg border transition-colors shrink-0 max-w-[120px] ${
              isLightMode
                ? 'bg-zinc-200/90 border-zinc-300 text-zinc-800'
                : 'bg-[#1e2024] border-[#2c2f35] text-neutral-200'
            }`}
            title={t('header.masterVolume', { percent: Math.round(volume * 100) })}
          >
            <button
              type="button"
              onClick={() => onVolumeChange(volume > 0 ? 0 : 0.85)}
              className="opacity-75 hover:opacity-100 hover:text-amber-500 transition-colors cursor-pointer shrink-0"
              title={volume === 0 ? t('header.unmute') : t('header.mute')}
            >
              {volume === 0 ? (
                <VolumeX className="w-3.5 h-3.5 text-red-500" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-amber-500" />
              )}
            </button>
            <div className="flex items-center gap-1 min-w-0">
              <input
                type="range"
                min="0"
                max="1"
                step="0.02"
                value={volume}
                onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                className="sp-vol-slider accent-amber-500 cursor-pointer max-sm:hidden"
                style={{ width: '48px', maxWidth: '56px' }}
                aria-label="Master Volume"
              />
              <span className={`hidden lg:inline text-[8px] font-mono font-bold w-6 text-right shrink-0 ${isLightMode ? 'text-black/85' : 'text-amber-500'}`}>
                {Math.round(volume * 100)}%
              </span>
            </div>
          </div>
        </div>

        {/* Right Section: Utilities & Project Actions (nowrap, labels hide on narrow) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* MK2 internal storage and raw project backups (USB) */}
          {showMk2Storage && onOpenMk2Storage && (
            <button
              type="button"
              onClick={onOpenMk2Storage}
              title={t('header.usbTitle')}
              className={`h-9 flex items-center gap-1 px-2.5 rounded-lg border text-xs font-mono transition-all cursor-pointer shrink-0 ${
                isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-700'
                  : 'bg-[#1e2024] hover:bg-[#282b30] border-[#2c2f35] text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <Usb className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">USB</span>
            </button>
          )}
          {showMk2Follow && onToggleMk2Mode && (
            <div
              className={`h-9 hidden lg:flex items-center gap-0.5 p-0.5 rounded-lg border shrink-0 ${
                isLightMode ? 'border-zinc-300 bg-zinc-200/70' : 'border-[#2c2f35] bg-[#1e2024]'
              }`}
              title={
                mk2Mode === 'live'
                  ? 'MK2 mode switch: LIVE writes app edits to the MK2 current project. Click LOCAL to return.'
                  : 'MK2 mode switch: LOCAL keeps app edits local and lets the MK2 control the local project. Click LIVE to bind to the MK2 project.'
              }
            >
              <button
                type="button"
                onClick={() => { if (mk2Mode !== 'local') onToggleMk2Mode(); }}
                aria-pressed={mk2Mode === 'local'}
                title={t('header.localTitle')}
                className={`h-7 px-1.5 rounded-md text-[9px] font-mono font-bold transition-colors cursor-pointer ${
                  mk2Mode === 'local'
                    ? isLightMode
                      ? 'bg-cyan-100 text-cyan-800 shadow-sm'
                      : 'bg-cyan-500/20 text-cyan-300 shadow-sm'
                    : isLightMode
                      ? 'text-zinc-500 hover:text-zinc-800 hover:bg-white/70'
                      : 'text-neutral-500 hover:text-neutral-200 hover:bg-white/5'
                }`}
              >
                LOCAL
              </button>
              <button
                type="button"
                onClick={() => onOpenMk2ProjectPicker?.()}
                aria-pressed={mk2Mode === 'live'}
                title={mk2Mode === 'live' ? 'LIVE: click to choose another MK2 project.' : 'LIVE: choose an MK2 project and write app edits to it.'}
                className={`h-7 px-1.5 rounded-md text-[9px] font-mono font-bold transition-colors cursor-pointer ${
                  mk2Mode === 'live'
                    ? isLightMode
                      ? 'bg-amber-200 text-amber-900 shadow-sm'
                      : 'bg-amber-500/30 text-amber-200 shadow-sm'
                    : isLightMode
                      ? 'text-zinc-500 hover:text-zinc-800 hover:bg-white/70'
                      : 'text-neutral-500 hover:text-neutral-200 hover:bg-white/5'
                }`}
              >
                LIVE
              </button>
            </div>
          )}
          {showMk2Follow && (
            <button
              type="button"
              onClick={onToggleFollow}
              title={
                followPaused
                  ? 'MK2 -> app sync is paused — click to resume'
                  : mk2Mode === 'live'
                  ? 'MK2 -> app live sync — click to pause (app -> MK2 writes stay active)'
                  : 'MK2 -> app controller sync — click to pause'
              }
              className={`h-9 hidden lg:flex items-center gap-1 px-2 rounded-lg border text-[10px] font-mono transition-colors cursor-pointer shrink-0 ${
                followActive
                  ? isLightMode
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-700'
                    : 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400'
                  : followPaused
                    ? isLightMode
                      ? 'border-amber-400 bg-amber-50 text-amber-700'
                      : 'border-amber-500/60 bg-amber-500/10 text-amber-400'
                    : isLightMode
                      ? 'border-zinc-300 bg-zinc-200/60 text-zinc-500'
                      : 'border-[#2c2f35] bg-[#1e2024] text-neutral-500'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  followActive ? 'bg-emerald-500 animate-pulse' : followPaused ? 'bg-amber-500' : 'bg-zinc-400'
                }`}
              />
              <span className="hidden 2xl:inline">{followPaused ? t('header.followPaused') : t('header.follow')}</span>
            </button>
          )}
          {renderMidiLiveControl('desktop')}
          {/* Load Project (Uniform h-9) */}
          <button
            type="button"
            onClick={() => setIsLoadChoiceOpen(true)}
            title={t('header.loadProjectTitle')}
            aria-label={t('header.loadProject')}
            className={`h-9 w-9 flex items-center justify-center rounded-lg border text-xs font-mono transition-all cursor-pointer shrink-0 ${
              isLightMode
                ? 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-800'
                : 'bg-[#1e2024] hover:bg-[#282b30] border-[#2c2f35] text-neutral-300 hover:text-white'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 text-cyan-500" />
          </button>

          {/* Save Project (Uniform h-9) */}
          <button
            type="button"
            onClick={onSaveProject}
            title={t('header.saveProjectTitle')}
            aria-label={t('header.saveProject')}
            className={`h-9 w-9 flex items-center justify-center rounded-lg border text-xs font-mono transition-all cursor-pointer shrink-0 ${
              isLightMode
                ? 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-800'
                : 'bg-[#1e2024] hover:bg-[#282b30] border-[#2c2f35] text-neutral-300 hover:text-white'
            }`}
          >
            <Save className="w-3.5 h-3.5 text-emerald-500" />
          </button>

          {/* Prominent Primary Action: EXPORT TO SP (Uniform h-9) */}
          <button
            type="button"
            onClick={onExportSP}
            disabled={isExporting}
            title={t('header.exportTitle', { device: currentProfile.fullName })}
            className={`h-9 flex items-center gap-1.5 px-2.5 rounded-lg font-['Chakra_Petch',_sans-serif] font-bold text-xs tracking-wider transition-all shadow-md cursor-pointer whitespace-nowrap active:scale-95 shrink-0 ${
              isExporting
                ? 'bg-amber-600/50 text-amber-200 cursor-wait'
                : 'bg-gradient-to-r from-amber-500 via-amber-400 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black shadow-amber-500/25 hover:shadow-amber-500/40 ring-1 ring-amber-300/60'
            }`}
          >
            <Download className="w-3.5 h-3.5 text-black stroke-[2.5]" />
            <span>{t('header.export')}</span>
          </button>
        </div>
      </div>

      {/* =========================================================================
          MOBILE / PORTRAIT BAR — one row, 40 px targets, space shared by the
          module / set name / export fields so nothing scrolls at 744 px.
          ========================================================================= */}
      <div className="flex lg:hidden max-sm:flex-nowrap max-sm:gap-0.5 max-sm:overflow-x-auto items-center gap-1 w-full pt-3 pb-1">
        <button
          type="button"
          onClick={onOpenAbout}
          title={`About ${APP_NAME} — version ${APP_VERSION}`}
          aria-label={`About ${APP_NAME}, version ${APP_VERSION}`}
          className="h-10 px-0.5 flex items-center gap-1 shrink-0 cursor-pointer rounded-md max-sm:hidden"
        >
          <span className={`font-['Chakra_Petch',_sans-serif] font-bold text-[11px] tracking-wider ${isLightMode ? 'text-zinc-900' : 'text-white'}`}>SP</span>
          <span className="font-['Chakra_Petch',_sans-serif] font-extrabold text-[11px] tracking-wide text-[var(--dev-accent)]">ARCHITECT</span>
        </button>

        <div className="relative shrink-0" data-mobile-menu-root ref={mobileMenuRootRef}>
          <button
            type="button"
            onClick={() => {
              // The portrait bar uses overflow-x-auto to fit its fields, which
              // also clips an absolutely positioned dropdown. Position the
              // mobile menu with `fixed` so it is never cut off.
              if (!mobileMenuOpen) {
                const rect = mobileMenuRootRef.current?.getBoundingClientRect();
                if (rect) {
                  const width = 224;
                  setMobileMenuPos({
                    left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
                    top: rect.bottom + 8,
                  });
                }
              }
              setMobileMenuOpen((v) => !v);
            }}
            title={t('menu.title')}
            aria-label={t('menu.aria')}
            aria-expanded={mobileMenuOpen}
            className={`h-10 w-10 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              isLightMode ? 'bg-zinc-200 border-zinc-300 text-zinc-700' : 'bg-[#1e2024] border-[#2c2f35] text-neutral-300'
            }`}
          >
            <Menu className="w-4 h-4" />
          </button>
          {mobileMenuOpen && (
            <div
              className={`fixed z-50 w-56 max-w-[calc(100vw-1rem)] rounded-xl border shadow-xl overflow-hidden ${
                isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1b1d21] border-[#33373d]'
              }`}
              style={{ left: mobileMenuPos.left, top: mobileMenuPos.top }}
            >
              {renderMenuBody(() => setMobileMenuOpen(false))}
            </div>
          )}
        </div>

        <select
          value={targetDevice}
          onChange={(e) => onSelectDevice(e.target.value as DeviceId)}
          aria-label="Target sampler"
          style={{ textAlign: 'center' }}
          className={`h-10 flex-[1.1] min-w-[64px] rounded-lg border px-1 font-['Chakra_Petch',_sans-serif] font-bold text-[10px] focus:outline-none cursor-pointer text-center [text-align-last:center] ${
            isLightMode ? 'bg-zinc-200/90 border-zinc-300 text-black/85' : 'bg-[#1e2024] border-[#2c2f35] text-amber-400'
          }`}
        >
          {VISIBLE_DEVICE_IDS.map((devId) => (
            <option key={devId} value={devId} className={isLightMode ? 'bg-white text-zinc-900' : 'bg-neutral-900 text-neutral-100'}>
              {DEVICE_PROFILES[devId].name}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={setName}
          onChange={(e) => onSetNameChange(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => onSetNameChange(e.currentTarget.value)}
          enterKeyHint="done"
          aria-label="Set name"
          placeholder="Live_Set"
          style={{ textAlign: 'center' }}
          className={`h-10 flex-1 min-w-[60px] max-sm:min-w-0 rounded-lg border px-1 text-[10px] font-mono font-bold focus:outline-none text-center ${
            isLightMode ? 'bg-zinc-200/90 border-zinc-300 text-black/85' : 'bg-[#1e2024] border-[#2c2f35] text-amber-400'
          }`}
        />

        <div
          className={`h-10 flex items-center gap-1 px-1 rounded-lg border shrink-0 ${
            isLightMode ? 'bg-zinc-200/90 border-zinc-300' : 'bg-[#1e2024] border-[#2c2f35]'
          }`}
          title={t('header.masterVolume', { percent: Math.round(volume * 100) })}
        >
          <button
            type="button"
            onClick={() => onVolumeChange(volume > 0 ? 0 : 0.85)}
            className="opacity-80 hover:opacity-100 cursor-pointer shrink-0"
            title={volume === 0 ? t('header.unmute') : t('header.mute')}
          >
            {volume === 0 ? <VolumeX className="w-4 h-4 text-red-500" /> : <Volume2 className="w-4 h-4 text-amber-500" />}
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            className="sp-vol-slider accent-amber-500 cursor-pointer max-sm:hidden"
            style={{ width: '36px' }}
            aria-label="Master Volume"
          />
        </div>

        {showMk2Storage && onOpenMk2Storage && (
          <button
            type="button"
            onClick={onOpenMk2Storage}
            title={t('header.usbTitle')}
            aria-label="MK2 USB storage"
            className={`h-10 w-10 max-sm:hidden flex items-center justify-center rounded-lg border shrink-0 cursor-pointer ${
              isLightMode ? 'bg-zinc-200 border-zinc-300 text-zinc-700' : 'bg-[#1e2024] border-[#2c2f35] text-neutral-300'
            }`}
          >
            <Usb className="w-4 h-4" />
          </button>
        )}

        {showMk2Follow && onToggleMk2Mode && (
          <div
            className={`h-10 max-sm:hidden flex items-center gap-0.5 p-0.5 rounded-lg border shrink-0 ${
              isLightMode ? 'border-zinc-300 bg-zinc-200/70' : 'border-[#2c2f35] bg-[#1e2024]'
            }`}
          >
            <button
              type="button"
              onClick={() => { if (mk2Mode !== 'local') onToggleMk2Mode(); }}
              aria-pressed={mk2Mode === 'local'}
              title={t('header.localTitle')}
              className={`h-8 px-1 rounded-md text-[9px] font-mono font-bold cursor-pointer ${
                mk2Mode === 'local'
                  ? isLightMode ? 'bg-cyan-100 text-cyan-800' : 'bg-cyan-500/20 text-cyan-300'
                  : isLightMode ? 'text-zinc-500' : 'text-neutral-500'
              }`}
            >
              LOCAL
            </button>
            <button
              type="button"
              onClick={() => onOpenMk2ProjectPicker?.()}
              aria-pressed={mk2Mode === 'live'}
              title={t('header.liveTitle')}
              className={`h-8 px-1 rounded-md text-[9px] font-mono font-bold cursor-pointer ${
                mk2Mode === 'live'
                  ? isLightMode ? 'bg-amber-200 text-amber-900' : 'bg-amber-500/30 text-amber-200'
                  : isLightMode ? 'text-zinc-500' : 'text-neutral-500'
              }`}
            >
              LIVE
            </button>
          </div>
        )}

        {showMk2Follow && (
          <button
            type="button"
            onClick={onToggleFollow}
            title={followPaused ? t('header.followPaused') : t('header.follow')}
            aria-label={t('header.follow')}
            className={`h-10 w-7 max-sm:hidden flex items-center justify-center rounded-lg border shrink-0 cursor-pointer ${
              followActive
                ? isLightMode ? 'border-emerald-400 bg-emerald-50' : 'border-emerald-500/60 bg-emerald-500/10'
                : followPaused
                  ? isLightMode ? 'border-amber-400 bg-amber-50' : 'border-amber-500/60 bg-amber-500/10'
                  : isLightMode ? 'border-zinc-300 bg-zinc-200/60' : 'border-[#2c2f35] bg-[#1e2024]'
            }`}
          >
            <span className={`w-2.5 h-2.5 rounded-full ${followActive ? 'bg-emerald-500 animate-pulse' : followPaused ? 'bg-amber-500' : 'bg-zinc-400'}`} />
          </button>
        )}

        {renderMidiLiveControl('tablet')}
        <button
          type="button"
          onClick={() => setIsLoadChoiceOpen(true)}
          title={t('header.loadProjectTitle')}
          aria-label={t('header.loadProject')}
          className={`h-10 w-10 flex items-center justify-center rounded-lg border shrink-0 cursor-pointer ${
            isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1e2024] border-[#2c2f35]'
          }`}
        >
          <FolderOpen className="w-4 h-4 text-cyan-500" />
        </button>

        <button
          type="button"
          onClick={onSaveProject}
          title={t('header.saveProjectTitle')}
          aria-label={t('header.saveProject')}
          className={`h-10 w-10 flex items-center justify-center rounded-lg border shrink-0 cursor-pointer ${
            isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1e2024] border-[#2c2f35]'
          }`}
        >
          <Save className="w-4 h-4 text-emerald-500" />
        </button>

        <button
          type="button"
          onClick={onExportSP}
          disabled={isExporting}
          title={t('header.exportTitle', { device: currentProfile.fullName })}
          aria-label={t('header.export')}
          className={`h-10 flex-1 min-w-[64px] max-sm:flex-none max-sm:w-10 max-sm:min-w-0 flex items-center justify-center gap-1 px-1.5 rounded-lg font-['Chakra_Petch',_sans-serif] font-bold text-[10px] tracking-wider transition-all shadow-md cursor-pointer whitespace-nowrap active:scale-95 ${
            isExporting
              ? 'bg-amber-600/50 text-amber-200 cursor-wait'
              : 'bg-gradient-to-r from-amber-500 via-amber-400 to-orange-500 text-black shadow-amber-500/25 ring-1 ring-amber-300/60'
          }`}
        >
          <Download className="w-4 h-4 text-black stroke-[2.5] shrink-0" />
          <span className="truncate max-sm:hidden">{t('header.export')}</span>
        </button>
      </div>

      {/* Phone portrait: the main mobile bar hides USB/LOCAL/LIVE with
          `max-sm:hidden` to keep one row. Add a dedicated MK2 row so those
          controls stay reachable on a phone, without breaking landscape or
          tablets. */}
      {(showMk2Follow || showMk2Storage || showMidiLive) && (
        <div className="flex sm:hidden items-center gap-1 w-full pb-1 overflow-x-auto">
          {renderMidiLiveControl('phone')}
          {showMk2Follow && onToggleMk2Mode && (
            <div
              className={`h-9 flex items-center gap-0.5 p-0.5 rounded-lg border shrink-0 ${
                isLightMode ? 'border-zinc-300 bg-zinc-200/70' : 'border-[#2c2f35] bg-[#1e2024]'
              }`}
            >
              <button
                type="button"
                onClick={() => { if (mk2Mode !== 'local') onToggleMk2Mode(); }}
                aria-pressed={mk2Mode === 'local'}
                title={t('header.localTitle')}
                className={`h-8 px-2 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                  mk2Mode === 'local'
                    ? isLightMode ? 'bg-cyan-100 text-cyan-800' : 'bg-cyan-500/20 text-cyan-300'
                    : isLightMode ? 'text-zinc-500' : 'text-neutral-500'
                }`}
              >
                LOCAL
              </button>
              <button
                type="button"
                onClick={() => onOpenMk2ProjectPicker?.()}
                aria-pressed={mk2Mode === 'live'}
                title={t('header.liveTitle')}
                className={`h-8 px-2 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                  mk2Mode === 'live'
                    ? isLightMode ? 'bg-amber-200 text-amber-900' : 'bg-amber-500/30 text-amber-200'
                    : isLightMode ? 'text-zinc-500' : 'text-neutral-500'
                }`}
              >
                LIVE
              </button>
            </div>
          )}

          {showMk2Storage && onOpenMk2Storage && (
            <button
              type="button"
              onClick={onOpenMk2Storage}
              title={t('header.usbTitle')}
              aria-label="MK2 USB storage"
              className={`h-9 flex items-center gap-1 px-2 rounded-lg border text-[10px] font-mono shrink-0 cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200 border-zinc-300 text-zinc-700'
                  : 'bg-[#1e2024] border-[#2c2f35] text-neutral-300'
              }`}
            >
              <Usb className="w-3.5 h-3.5" />
              <span>USB</span>
            </button>
          )}

          {showMk2Follow && (
            <button
              type="button"
              onClick={onToggleFollow}
              title={followPaused ? t('header.followPaused') : t('header.follow')}
              aria-label={t('header.follow')}
              className={`h-9 flex items-center gap-1 px-2 rounded-lg border text-[10px] font-mono shrink-0 cursor-pointer ${
                followActive
                  ? isLightMode ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400'
                  : followPaused
                    ? isLightMode ? 'border-amber-400 bg-amber-50 text-amber-700' : 'border-amber-500/60 bg-amber-500/10 text-amber-400'
                    : isLightMode ? 'border-zinc-300 bg-zinc-200/60 text-zinc-500' : 'border-[#2c2f35] bg-[#1e2024] text-neutral-500'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${followActive ? 'bg-emerald-500 animate-pulse' : followPaused ? 'bg-amber-500' : 'bg-zinc-400'}`} />
              <span>{followPaused ? t('header.followPaused') : t('header.follow')}</span>
            </button>
          )}
        </div>
      )}

      {isLoadChoiceOpen && (
        <LoadChoiceModal
          isLightMode={isLightMode}
          onChooseFile={() => {
            setIsLoadChoiceOpen(false);
            projectInputRef.current?.click();
          }}
          onChooseFolder={() => {
            setIsLoadChoiceOpen(false);
            folderInputRef.current?.click();
          }}
          onClose={() => setIsLoadChoiceOpen(false)}
        />
      )}
    </header>
  );
};
