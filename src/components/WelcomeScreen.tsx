import React, { useRef, useState } from 'react';
import { ArrowRight, MemoryStick, FolderOpen, Disc, FilePlus, Zap } from 'lucide-react';
import { DEVICE_PROFILES, VISIBLE_DEVICE_IDS, type DeviceId } from '../types/sp404';
import { useI18n } from '../i18n';

interface WelcomeScreenProps {
  targetDevice: DeviceId;
  setName: string;
  onSetNameChange: (name: string) => void;
  isLightMode?: boolean;
  /** The module can be changed right here: the two actions follow it. */
  onSelectDevice: (device: DeviceId) => void;
  /** MK2: the USB project list. Card machines: unused (the button opens the picker). */
  onOpenCard: () => void;
  /** False on a host without the MK2 link (iPad/web): hide the USB cards. */
  mk2LinkAvailable?: boolean;
  /** MK2 only: enter LIVE directly (warning, then the project picker). */
  onStartMk2Live?: () => void;
  /** iOS/iPadOS: LIVE MIDI mode over CoreMIDI (no USB storage link). */
  onStartMidiLive?: () => void;
  midiLiveActive?: boolean;
  /** A whole card folder chosen with the picker (same path as a drag & drop). */
  onOpenCardFolder: (files: File[]) => void;
  /** A single .spa/.spset dropped on the card button opens as a project. */
  onOpenProjectFile?: (file: File) => void;
  /** Files chosen or dropped for a new set, in the order they should land. */
  onCreateSet: (files: File[]) => void;
  onStartEmpty: () => void;
}

/**
 * First thing the user sees on an empty project: the two actions that actually
 * start a session, instead of a 96-pad grid they have to decode.
 *
 * Both paths reuse the existing importers:
 *  - "Open a card" feeds the folder loader, which detects the machine from its
 *    marker files and imports the pads;
 *  - "Create a set" feeds the batch loader, which drops the files on the pads
 *    in order, starting from the first free one.
 */
export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  targetDevice,
  setName,
  onSetNameChange,
  isLightMode = false,
  onSelectDevice,
  onOpenCard,
  mk2LinkAvailable = true,
  onStartMk2Live,
  onStartMidiLive,
  midiLiveActive = false,
  onOpenCardFolder,
  onOpenProjectFile,
  onCreateSet,
  onStartEmpty,
}) => {
  const { t } = useI18n();
  const folderInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const isMk2 = targetDevice === 'SP-404_MK2';
  const profile = DEVICE_PROFILES[targetDevice];

  const card = isLightMode ? 'bg-white border-zinc-300' : 'bg-[#171a1e] border-[#2c3038]';
  const sub = isLightMode ? 'text-zinc-500' : 'text-neutral-400';
  const label = isLightMode ? 'text-zinc-800' : 'text-neutral-200';

  const addFiles = (files: File[]) => {
    const audio = files.filter((f) => /\.(wav|aif|aiff|aifc|mp3|flac|ogg)$/i.test(f.name));
    if (audio.length > 0) setPending(audio);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto flex items-center justify-center px-4 py-6">
      <div className="w-full max-w-3xl">
        <div className="text-center mb-6">
          <p className={`text-[10px] font-mono tracking-[0.2em] uppercase ${sub}`}>{t('welcome.new')}</p>
          <h2 className="font-['Chakra_Petch',sans-serif] font-bold text-2xl mt-1">
            {t('welcome.title')}
          </h2>
        </div>

        <div className="flex items-center justify-center gap-3 mb-6">
          <label
            className={`flex flex-col justify-center h-11 px-3 rounded-xl border min-w-[190px] ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1e2024] border-[#2c2f35]'
            }`}
          >
            <span className={`text-[7px] font-mono uppercase font-bold leading-none mb-1 ${sub}`}>{t('header.setName')}</span>
            <input
              type="text"
              value={setName}
              onChange={(e) => onSetNameChange(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Live_Set"
              aria-label={t('header.setName')}
              className={`w-full bg-transparent font-mono font-bold text-xs focus:outline-none ${
                isLightMode ? 'text-[var(--dev-accent)]' : 'text-amber-400'
              }`}
            />
          </label>
          <label
            className={`flex flex-col justify-center h-11 px-3 rounded-xl border min-w-[150px] ${
              isLightMode ? 'bg-white border-zinc-300' : 'bg-[#1e2024] border-[#2c2f35]'
            }`}
          >
            <span className={`text-[7px] font-mono uppercase font-bold leading-none mb-1 ${sub}`}>{t('welcome.module')}</span>
            <select
              value={targetDevice}
              onChange={(e) => onSelectDevice(e.target.value as DeviceId)}
              aria-label={t('welcome.targetSampler')}
              className={`bg-transparent font-['Chakra_Petch',sans-serif] font-bold text-xs focus:outline-none cursor-pointer ${
                isLightMode ? 'text-[var(--dev-accent)]' : 'text-amber-400'
              }`}
            >
              {VISIBLE_DEVICE_IDS.map((devId) => (
                <option key={devId} value={devId} className={isLightMode ? 'bg-white text-zinc-900' : 'bg-neutral-900 text-neutral-100'}>
                  {DEVICE_PROFILES[devId].name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {/* iOS/iPadOS: LIVE MIDI over CoreMIDI (no USB storage link). */}
          {isMk2 && onStartMidiLive && (
            <button
              type="button"
              onClick={onStartMidiLive}
              className={`sm:col-span-2 text-left rounded-2xl border p-5 transition-colors cursor-pointer ${
                midiLiveActive
                  ? isLightMode
                    ? 'border-emerald-400 bg-emerald-50 hover:bg-emerald-100'
                    : 'border-emerald-500/70 bg-emerald-500/10 hover:bg-emerald-500/15'
                  : isLightMode
                    ? 'border-amber-400 bg-amber-50 hover:bg-amber-100'
                    : 'border-amber-500/70 bg-amber-500/10 hover:bg-amber-500/15'
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <Zap className={`w-5 h-5 ${midiLiveActive ? 'text-emerald-500' : 'text-amber-500'}`} />
                <span className="font-['Chakra_Petch',sans-serif] font-bold text-sm">
                  {t('welcome.startLiveMidi')}
                </span>
                <span className={`ml-auto shrink-0 rounded border px-1.5 py-0.5 text-[8px] font-mono font-bold ${
                  midiLiveActive
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-amber-500/60 bg-amber-500/10 text-amber-500'
                }`}>
                  MIDI · USB-C
                </span>
              </div>
              <p className={`text-[12px] leading-relaxed ${sub}`}>
                {t('welcome.liveMidiDesc')}
              </p>
              <span className={`mt-3 inline-flex items-center gap-1 text-[11px] font-mono font-bold ${
                midiLiveActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-500'
              }`}>
                {midiLiveActive ? t('welcome.midiLiveActive') : t('welcome.goLiveMidi')} <ArrowRight className="w-3 h-3" />
              </span>
            </button>
          )}

          {/* MK2 LIVE: the fastest path from a blank app to a synced session. */}
          {isMk2 && onStartMk2Live && (
            <button
              type="button"
              onClick={onStartMk2Live}
              className={`sm:col-span-2 text-left rounded-2xl border p-5 transition-colors cursor-pointer ${
                isLightMode
                  ? 'border-amber-400 bg-amber-50 hover:bg-amber-100'
                  : 'border-amber-500/70 bg-amber-500/10 hover:bg-amber-500/15'
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <Zap className="w-5 h-5 text-amber-500" />
                <span className="font-['Chakra_Petch',sans-serif] font-bold text-sm">
                  {t('welcome.startLive')}
                </span>
                <span className="ml-auto shrink-0 rounded border border-amber-500/60 bg-amber-500/10 px-1.5 py-0.5 text-[8px] font-mono font-bold text-amber-500">
                  USB · 2-WAY
                </span>
              </div>
              <p className={`text-[12px] leading-relaxed ${sub}`}>
                {t('welcome.liveDesc')}
              </p>
              <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-500">
                {t('welcome.goLive')} <ArrowRight className="w-3 h-3" />
              </span>
            </button>
          )}

          {/* 1. Open a card / a MK2 project. Without the MK2 link (iPad) the
              same button opens a card: pick every file from the card, or drag
              its folder from Files in Split View. */}
          <button
            type="button"
            onClick={() => {
              if (isMk2 && mk2LinkAvailable) onOpenCard();
              else folderInput.current?.click();
            }}
            className={`text-left rounded-2xl border p-5 transition-colors cursor-pointer hover:border-amber-500 ${card}`}
          >
            <div className="flex items-center gap-2 mb-2">
              {isMk2 && mk2LinkAvailable ? <FolderOpen className="w-5 h-5 text-[var(--dev-accent)]" /> : <MemoryStick className="w-5 h-5 text-[var(--dev-accent)]" />}
              <span className="font-['Chakra_Petch',sans-serif] font-bold text-sm">
                {isMk2 && mk2LinkAvailable ? t('welcome.openMk2') : t('welcome.openCard')}
              </span>
            </div>
            <p className={`text-[12px] leading-relaxed ${sub}`}>
              {isMk2 && mk2LinkAvailable
                ? t('welcome.openMk2Desc')
                : t('welcome.openCardDesc')}
            </p>
            <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[var(--dev-accent)]">
              {isMk2 && mk2LinkAvailable ? t('welcome.browse') : t('welcome.chooseCard')} <ArrowRight className="w-3 h-3" />
            </span>
          </button>

          {/* 2. Create a set from files, on whichever module is selected */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              addFiles(Array.from(e.dataTransfer.files || []));
            }}
            className={`rounded-2xl border p-5 transition-colors ${
              dragOver
                ? 'border-amber-500 bg-amber-500/10'
                : isLightMode
                ? 'border-zinc-300 bg-white'
                : 'border-[#2c3038] bg-[#171a1e]'
            }`}
          >
            <div className="flex items-center gap-2 mb-2">
              <Disc className="w-5 h-5 text-[var(--dev-accent)]" />
              <span className="font-['Chakra_Petch',sans-serif] font-bold text-sm">{t('welcome.createSet')}</span>
            </div>
            {pending.length === 0 ? (
              <>
                <p className={`text-[12px] leading-relaxed ${sub}`}>
                  {t('welcome.dropDesc')}
                </p>
                <button
                  type="button"
                  onClick={() => filesInput.current?.click()}
                  className="mt-3 inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[var(--dev-accent)] cursor-pointer"
                >
                  {t('welcome.chooseFiles')} <ArrowRight className="w-3 h-3" />
                </button>
              </>
            ) : (
              <>
                <p className={`text-[12px] leading-relaxed ${sub}`}>
                  <strong className={label}>
                    {t('welcome.filesLanded', { count: pending.length })}
                  </strong>
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onCreateSet(pending)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-black text-[11px] font-mono font-bold cursor-pointer"
                  >
                    {t('welcome.create')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setPending([]); filesInput.current?.click(); }}
                    className={`text-[11px] font-mono underline cursor-pointer ${sub}`}
                  >
                    {t('welcome.change')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onStartEmpty}
          className={`mt-3 w-full h-[92px] rounded-2xl border text-left px-5 transition-colors cursor-pointer ${
            isLightMode
              ? 'border-zinc-300 bg-white hover:bg-zinc-50'
              : 'border-[#2c3038] bg-[#171a1e] hover:bg-[#1c1f24]'
          }`}
        >
          <span className="flex items-center gap-2 mb-1">
            <FilePlus className="w-5 h-5 text-[var(--dev-accent)]" />
            <span className={`font-['Chakra_Petch',sans-serif] font-bold text-sm ${label}`}>
              {t('welcome.emptyTitle')}
            </span>
          </span>
          <span className={`block text-[12px] leading-relaxed mt-1 ${sub}`}>
            {t('welcome.emptyDesc')}
          </span>
          <span className="mt-2 inline-flex items-center gap-1 text-[11px] font-mono font-bold text-[var(--dev-accent)]">
            {t('welcome.startBlank')} <ArrowRight className="w-3 h-3" />
          </span>
        </button>


        {/* A folder picker keeps the whole card tree, so the loader can detect
            the machine from its marker files exactly like a drag & drop does. */}
        <input
          ref={folderInput}
          type="file"
          multiple
          data-project-input="true"
          // @ts-expect-error non-standard but supported by Chromium
          webkitdirectory=""
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            const one = files[0];
            if (
              files.length === 1 &&
              one &&
              /\.(spa|spset|json)$/i.test(one.name) &&
              onOpenProjectFile
            ) {
              onOpenProjectFile(one);
            } else if (files.length > 0) {
              onOpenCardFolder(files);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={filesInput}
          type="file"
          multiple
          accept=".wav,.aif,.aiff,.aifc,.mp3,.flac,.ogg,.m4a"
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
};
