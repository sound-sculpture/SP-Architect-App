import React, { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { Mk2Project, formatBytes } from '../audio/mk2Storage';
import { isValidMk2Target, resolveMk2PickerSelection } from '../audio/mk2Selection';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface Mk2LiveProjectPickerProps {
  projects: Mk2Project[];
  current: number;
  isLightMode?: boolean;
  busy?: boolean;
  /** Project slots already present in the local cache. */
  cachedProjects?: number[];
  /** Retry reading the catalog only; never loads or writes a project. */
  onRetryList?: () => void;
  /** Last catalog error, shown persistently inside the picker. */
  error?: string | null;
  /** False on Android where cachedProjects is always empty. */
  cacheSupported?: boolean;
  /** The final status poll failed: do not present an old CURRENT as confirmed. */
  currentUnknown?: boolean;
  /** USB link died/closed: keep Retry list active but disable Load/Refresh. */
  linkDead?: boolean;
  /** Slot currently being probed read-only. */
  testingSlot?: number | null;
  /** Read-only single-slot test independent from the 16-slot scan. */
  onTestSlot?: (index: number) => void;
  onConfirm: (index: number, options?: { refresh?: boolean }) => void;
  /** Rename the current project (the machine only renames the loaded one). */
  onRename?: (index: number, name: string) => void;
  onClose: () => void;
}

/**
 * Choose which project currently stored on the MK2 becomes the LIVE workspace.
 * Selecting a different slot switches the machine to that project first, then
 * the app pulls it. The app's LOCAL project is snapshotted before this starts.
 */
export const Mk2LiveProjectPicker: React.FC<Mk2LiveProjectPickerProps> = ({
  projects,
  current,
  isLightMode = false,
  busy = false,
  cachedProjects = [],
  onRetryList,
  error = null,
  cacheSupported = true,
  currentUnknown = false,
  linkDead = false,
  testingSlot = null,
  onTestSlot,
  onConfirm,
  onRename,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('picker.aria') });
  const isValidProject = (project: Mk2Project | undefined) =>
    project != null && isValidMk2Target(projects, project.index);
  const [selected, setSelected] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  // A selection is either the user's click or the current MK2 project, and
  // only while that row is still valid. Never clamp 0/null to slot 1: an
  // unknown current slot must not become a load or overwrite target.
  const effectiveSelected = resolveMk2PickerSelection(projects, current, selected);
  const selectedProject = effectiveSelected != null
    ? projects.find((p) => p.index === effectiveSelected)
    : undefined;
  const canLoad = effectiveSelected != null && isValidProject(selectedProject) && !busy && !linkDead;
  const verifiedCount = projects.filter((p) => isValidMk2Target(projects, p.index)).length;

  useEffect(() => {
    if (selected != null && !isValidProject(projects.find((p) => p.index === selected))) {
      setSelected(null);
    }
  }, [projects, selected]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const card = isLightMode
    ? 'bg-zinc-100 border-amber-400 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-amber-500/60 text-neutral-100 shadow-black';

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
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
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/60 flex items-center justify-center text-amber-500 shrink-0">
            <FolderOpen className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg text-amber-500">
              {t('picker.title')}
            </h3>
            <p className="text-[11px] font-mono opacity-70">
              {t('picker.subtitle')}
            </p>
            <p className="text-[10px] font-mono opacity-60 mt-0.5">
              {t('picker.verifiedCount', { count: verifiedCount, total: 16 })}
            </p>
          </div>
        </div>

        <div className={`max-h-[52vh] overflow-y-auto rounded-xl border divide-y ${
          isLightMode ? 'border-zinc-300 bg-white divide-zinc-200' : 'border-neutral-800 bg-neutral-950 divide-neutral-800'
        }`}>
          {busy && projects.length === 0 && (
            <div className={`flex items-center justify-center gap-2 px-3 py-6 text-[11px] font-mono ${
              isLightMode ? 'text-zinc-500' : 'text-neutral-500'
            }`}>
              <span className="w-3 h-3 rounded-full border-2 border-amber-500 border-t-transparent animate-spin" />
              {t('toast.liveReadingList')}
            </div>
          )}
          {projects.map((project) => {
            const active = project.index === effectiveSelected;
            const isCurrent = project.index === current && !currentUnknown && !project.unreadable && !project.unchecked && !project.suspect;
            const noSamples = (project.samples ?? 0) === 0;
            const unreadable = !!project.unreadable;
            const unchecked = !!project.unchecked;
            const suspect = !!project.suspect;
            const flagged = unreadable || unchecked || suspect;
            const blocked = !project.occupied || noSamples || flagged;
            return (
              <div key={project.index} className="flex items-stretch">
                <button
                  key={project.index}
                  type="button"
                  disabled={blocked}
                  onClick={() => setSelected(project.index)}
                  className={`flex-1 min-w-0 flex items-center gap-2 px-3 py-2 text-left transition-colors ${
                    blocked
                      ? 'opacity-35 cursor-not-allowed'
                      : active
                      ? isLightMode
                        ? 'bg-amber-100 cursor-pointer'
                        : 'bg-amber-500/15 cursor-pointer'
                      : isLightMode
                      ? 'hover:bg-zinc-100 cursor-pointer'
                      : 'hover:bg-white/[0.05] cursor-pointer'
                  }`}
                >
                  <span className={`w-4 text-center text-[10px] font-mono font-bold ${active ? 'text-amber-500' : 'opacity-50'}`}>
                    {active ? '●' : ''}
                  </span>
                  <span className="w-20 shrink-0 text-[10px] font-mono font-bold">
                    PROJECT_{String(project.index).padStart(2, '0')}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-[11px] font-mono font-bold">
                      {unreadable
                        ? t('picker.unreadable')
                        : unchecked
                        ? t('picker.unchecked')
                        : suspect
                        ? t('picker.unverified')
                        : project.occupied
                        ? project.name || t('picker.untitled')
                        : t('picker.empty')}
                    </span>
                    {flagged ? (
                      <span className="block text-[9px] font-mono opacity-55">
                        {t('picker.flagHint')}
                      </span>
                    ) : project.occupied && (
                      <span className="block text-[9px] font-mono opacity-55">
                        {noSamples
                          ? t('picker.noSamples')
                          : project.bytes
                            ? t('picker.samplesSize', { count: project.samples, size: formatBytes(project.bytes) })
                            : t('picker.samples', { count: project.samples })}
                      </span>
                    )}
                  </span>
                  {cacheSupported && cachedProjects.includes(project.index) && (
                    <span
                      title={t('picker.cachedTitle')}
                      className="shrink-0 rounded border border-emerald-500/60 bg-emerald-500/10 px-1 py-0.5 text-[8px] font-mono font-bold text-emerald-500"
                    >
                      {t('picker.cached')}
                    </span>
                  )}
                  {isCurrent && (
                    <span className="shrink-0 rounded border border-cyan-500/60 bg-cyan-500/10 px-1 py-0.5 text-[8px] font-mono font-bold text-cyan-500">
                      {t('picker.current')}
                    </span>
                  )}
                </button>
                {onTestSlot && (
                  <button
                    type="button"
                    disabled={busy || testingSlot != null}
                    onClick={() => onTestSlot(project.index)}
                    title={t('picker.testSlotTitle')}
                    className={`shrink-0 px-2 text-[9px] font-mono font-bold border-l disabled:opacity-40 cursor-pointer ${
                      isLightMode
                        ? 'border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                        : 'border-neutral-800 text-neutral-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    {testingSlot === project.index ? '…' : t('picker.testSlot')}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className={`mt-2 rounded-xl border px-3 py-2 text-[10px] font-mono break-words ${
              isLightMode
                ? 'border-amber-400 bg-amber-50 text-amber-900'
                : 'border-amber-500/50 bg-amber-500/10 text-amber-200'
            }`}
          >
            <span>{error}</span>
            {onRetryList && (
              <button
                type="button"
                disabled={busy}
                onClick={onRetryList}
                className="ml-2 underline font-bold cursor-pointer disabled:opacity-40"
              >
                {t('picker.retryList')}
              </button>
            )}
          </div>
        )}

        {linkDead && (
          <div
            role="status"
            className={`mt-2 rounded-xl border px-3 py-2 text-[10px] font-mono ${
              isLightMode
                ? 'border-red-400 bg-red-50 text-red-800'
                : 'border-red-500/50 bg-red-500/10 text-red-300'
            }`}
          >
            {t('picker.linkDead')}
          </div>
        )}

        <p className="mt-2 text-[9px] font-mono opacity-60 leading-snug">
          {cacheSupported ? t('picker.note') : t('picker.noteNoCache')}
        </p>

        {onRename && selectedProject?.occupied && effectiveSelected != null && (
          renaming ? (
            <div className="mt-2 flex items-center gap-1">
              <input
                autoFocus
                value={renaming.value}
                onChange={(event) => setRenaming({ ...renaming, value: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && renaming.value.trim()) {
                    onRename(renaming.index, renaming.value.trim());
                    setRenaming(null);
                  }
                  if (event.key === 'Escape') setRenaming(null);
                }}
                placeholder={t('picker.renamePrompt', {
                  project: String(effectiveSelected ?? '').padStart(2, '0'),
                })}
                className={`flex-1 px-2 py-1.5 rounded-lg border text-[11px] font-mono ${
                  isLightMode
                    ? 'bg-white border-zinc-300 text-zinc-800'
                    : 'bg-neutral-950 border-neutral-700 text-neutral-100'
                }`}
              />
              <button
                type="button"
                disabled={busy || !renaming.value.trim()}
                onClick={() => {
                  if (!renaming.value.trim()) return;
                  onRename(renaming.index, renaming.value.trim());
                  setRenaming(null);
                }}
                className="px-2 py-1.5 rounded-lg border border-amber-500 bg-amber-500/20 text-amber-500 text-[10px] font-mono font-bold cursor-pointer disabled:opacity-40"
              >
                {t('picker.renameOk')}
              </button>
              <button
                type="button"
                onClick={() => setRenaming(null)}
                className="px-2 py-1.5 rounded-lg border border-neutral-700 text-[10px] font-mono cursor-pointer"
              >
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setRenaming({ index: effectiveSelected, value: selectedProject.name || '' })}
              className={`mt-2 w-full py-1.5 rounded-xl border text-[10px] font-mono font-bold cursor-pointer disabled:opacity-40 ${
                isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
              }`}
            >
              {t('picker.rename')}
            </button>
          )
        )}

        <div className="flex gap-2 pt-3 mt-3 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 py-2 rounded-xl border text-[11px] font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
            }`}
          >
            {t('common.cancel')}
          </button>
          {canLoad && effectiveSelected != null ? (
            <button
              type="button"
              disabled={busy || linkDead}
              onClick={() => {
                if (effectiveSelected != null) onConfirm(effectiveSelected, { refresh: true });
              }}
              title={t('picker.refreshTitle')}
              className={`flex-1 py-2 rounded-xl border text-[11px] font-mono font-bold transition-colors ${
                !busy
                  ? isLightMode
                    ? 'bg-white hover:bg-zinc-100 border-emerald-500 text-emerald-700 cursor-pointer'
                    : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/60 text-emerald-300 cursor-pointer'
                  : 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-not-allowed opacity-50'
              }`}
            >
              {busy ? t('picker.working') : t('picker.refresh')}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !onRetryList}
              onClick={onRetryList}
              title={t('picker.retryTitle')}
              className={`flex-1 py-2 rounded-xl border text-[11px] font-mono font-bold transition-colors disabled:opacity-40 cursor-pointer ${
                isLightMode
                  ? 'bg-white hover:bg-zinc-100 border-emerald-500 text-emerald-700'
                  : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
              }`}
            >
              {busy ? t('picker.working') : t('picker.retryList')}
            </button>
          )}
          <button
            type="button"
            disabled={!canLoad || effectiveSelected == null || busy || linkDead}
            onClick={() => { if (canLoad && effectiveSelected != null) onConfirm(effectiveSelected); }}
            className={`flex-[1.25] py-2 rounded-xl border text-[11px] font-mono font-bold transition-colors ${
              canLoad
                ? 'bg-amber-500 hover:bg-amber-400 border-amber-400 text-black cursor-pointer'
                : 'bg-neutral-800/40 border-neutral-700 text-neutral-500 cursor-not-allowed opacity-50'
            }`}
          >
            {busy ? t('picker.working') : t('picker.load')}
          </button>
        </div>
      </div>
    </div>
  );
};
