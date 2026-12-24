import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Copy,
  FileAudio,
  Folder,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { formatBytes, Mk2Entry, Mk2Volume, mk2Bridge } from '../audio/mk2Storage';

interface Mk2FileManagerModalProps {
  isLightMode?: boolean;
  onClose: () => void;
}

type PaneSide = 'left' | 'right';

interface PaneState {
  volume: Mk2Volume;
  path: string;
  entries: Mk2Entry[];
  loading: boolean;
  error: string | null;
}

interface DragPayload {
  volume: Mk2Volume;
  path: string;
  name: string;
  dir: boolean;
}

function joinPath(base: string, name: string): string {
  return base ? `${base}/${name}` : name;
}

function parentPath(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

/**
 * Two-pane file explorer for the MK2 and its SD card. Same-volume transfers use
 * the device Rename op; cross-volume transfers copy the file and can delete the
 * source (move). Folders cannot be copied across volumes.
 */
export const Mk2FileManagerModal: React.FC<Mk2FileManagerModalProps> = ({
  isLightMode = false,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('fileman.title') });
  const bridge = useMemo(() => mk2Bridge(), []);
  const [left, setLeft] = useState<PaneState>({
    volume: 'card',
    path: '',
    entries: [],
    loading: true,
    error: null,
  });
  const [right, setRight] = useState<PaneState>({
    volume: 'internal',
    path: '',
    entries: [],
    loading: true,
    error: null,
  });
  const [mode, setMode] = useState<'copy' | 'move'>('copy');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const setPane = (side: PaneSide, patch: Partial<PaneState>) => {
    if (side === 'left') setLeft((prev) => ({ ...prev, ...patch }));
    else setRight((prev) => ({ ...prev, ...patch }));
  };

  const loadPane = useCallback(
    async (side: PaneSide, volume: Mk2Volume, path: string) => {
      if (!bridge) return;
      setPane(side, { loading: true, error: null });
      try {
        const res = await bridge.list(volume, path);
        if (!res.ok) {
          setPane(side, {
            loading: false,
            entries: [],
            error: res.message || t('storage.couldNotReadFolder'),
          });
          return;
        }
        setPane(side, { loading: false, entries: res.entries ?? [], error: null });
      } catch (err) {
        setPane(side, {
          loading: false,
          entries: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [bridge, t]
  );

  useEffect(() => {
    void loadPane('left', left.volume, left.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left.volume, left.path, loadPane]);

  useEffect(() => {
    void loadPane('right', right.volume, right.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [right.volume, right.path, loadPane]);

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

  const transfer = async (source: DragPayload, toVolume: Mk2Volume, toFolder: string) => {
    if (!bridge?.copyEntry || busy) return;
    const to = joinPath(toFolder, source.name);
    if (source.volume === toVolume && source.path === to) return;
    if (source.dir && source.volume !== toVolume) {
      setNotice(t('fileman.foldersOnly'));
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await bridge.copyEntry({
        fromVolume: source.volume,
        from: source.path,
        toVolume,
        to,
        copy: mode === 'copy',
        deleteSource: mode === 'move' && source.volume !== toVolume,
      });
      if (!res.ok) {
        setNotice(res.message || t('fileman.failed'));
        return;
      }
      setNotice(
        source.volume === toVolume
          ? t('fileman.moved')
          : mode === 'move'
            ? t('fileman.moved')
            : t('fileman.copied')
      );
      await loadPane('left', left.volume, left.path);
      await loadPane('right', right.volume, right.path);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setDragOver(null);
    }
  };

  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';
  const paneCard = isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c3038] bg-[#15171a]';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';

  const renderPane = (side: PaneSide, pane: PaneState) => {
    const other = side === 'left' ? 'right' : 'left';
    const dropKey = `${side}:${pane.path}`;
    return (
      <div
        className={`flex-1 min-w-0 flex flex-col rounded-xl border ${paneCard} ${
          dragOver === dropKey ? 'ring-2 ring-amber-400' : ''
        }`}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDragOver(dropKey);
        }}
        onDragLeave={() => setDragOver((prev) => (prev === dropKey ? null : prev))}
        onDrop={(event) => {
          event.preventDefault();
          const raw = event.dataTransfer.getData('application/spa-file');
          if (!raw) return;
          try {
            const source = JSON.parse(raw) as DragPayload;
            void transfer(source, pane.volume, pane.path);
          } catch {
            /* ignore */
          }
        }}
      >
        <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1.5">
          {(['internal', 'card'] as Mk2Volume[]).map((volume) => (
            <button
              key={volume}
              type="button"
              onClick={() => setPane(side, { volume, path: '' })}
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold cursor-pointer ${
                pane.volume === volume
                  ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                  : isLightMode
                    ? 'border-zinc-300 text-zinc-600'
                    : 'border-[#34383e] text-neutral-400'
              }`}
            >
              {volume === 'card' ? t('fileman.card') : t('fileman.internal')}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPane(side, { path: '' })}
            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
              isLightMode ? 'border-zinc-300 text-zinc-600' : 'border-[#34383e] text-neutral-400'
            }`}
            title={t('fileman.root')}
          >
            {pane.volume === 'card' ? 'SD:' : 'MK2:'}
          </button>
          {pane.path
            .split('/')
            .filter(Boolean)
            .map((segment, index, list) => {
              const target = list.slice(0, index + 1).join('/');
              return (
                <span key={target} className="flex items-center gap-1 text-[10px] font-mono">
                  <span className="opacity-40">/</span>
                  <button
                    type="button"
                    onClick={() => setPane(side, { path: target })}
                    className="px-1 py-0.5 rounded border border-transparent hover:border-neutral-600 hover:bg-amber-500/10 cursor-pointer"
                  >
                    {segment}
                  </button>
                </span>
              );
            })}
          <button
            type="button"
            onClick={() => setPane(side, { path: parentPath(pane.path) })}
            disabled={!pane.path}
            className={`ml-auto px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer disabled:opacity-30 ${
              isLightMode ? 'border-zinc-300' : 'border-[#34383e]'
            }`}
            title={t('fileman.up')}
          >
            ..
          </button>
          <button
            type="button"
            onClick={() => void loadPane(side, pane.volume, pane.path)}
            className={`px-1.5 py-0.5 rounded border cursor-pointer ${
              isLightMode ? 'border-zinc-300' : 'border-[#34383e]'
            }`}
            title={t('fileman.refresh')}
          >
            <RefreshCw className={`w-3 h-3 ${pane.loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto">
          {pane.loading ? (
            <div className={`flex items-center gap-2 p-4 text-[11px] font-mono ${muted}`}>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {t('fileman.loading')}
            </div>
          ) : pane.error ? (
            <div className="p-4 text-[11px] font-mono text-amber-500">{pane.error}</div>
          ) : pane.entries.length === 0 ? (
            <div className={`p-4 text-[11px] font-mono ${muted}`}>{t('fileman.empty')}</div>
          ) : (
            <table className="w-full text-xs">
              <tbody>
                {pane.entries.map((entry) => {
                  const full = joinPath(pane.path, entry.name);
                  const rowKey = `${side}:${full}`;
                  return (
                    <tr
                      key={entry.name}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'copyMove';
                        event.dataTransfer.setData(
                          'application/spa-file',
                          JSON.stringify({
                            volume: pane.volume,
                            path: full,
                            name: entry.name,
                            dir: entry.dir,
                          })
                        );
                      }}
                      onDragOver={(event) => {
                        if (!entry.dir) return;
                        event.preventDefault();
                        event.stopPropagation();
                        event.dataTransfer.dropEffect = 'move';
                        setDragOver(rowKey);
                      }}
                      onDragLeave={() => setDragOver((prev) => (prev === rowKey ? null : prev))}
                      onDrop={(event) => {
                        if (!entry.dir) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const raw = event.dataTransfer.getData('application/spa-file');
                        if (!raw) return;
                        try {
                          const source = JSON.parse(raw) as DragPayload;
                          void transfer(source, pane.volume, full);
                        } catch {
                          /* ignore */
                        }
                      }}
                      onClick={() => {
                        if (entry.dir) setPane(side, { path: full });
                      }}
                      className={`border-b last:border-b-0 ${
                        isLightMode ? 'border-zinc-200' : 'border-[#23262a]'
                      } ${entry.dir ? 'cursor-pointer hover:bg-amber-500/10' : ''} ${
                        dragOver === rowKey ? 'ring-2 ring-inset ring-amber-400 bg-amber-500/10' : ''
                      }`}
                    >
                      <td className="py-1 pl-2 pr-1 w-5">
                        {entry.dir ? (
                          <Folder className="w-3.5 h-3.5 text-amber-500" />
                        ) : (
                          <FileAudio className="w-3.5 h-3.5 text-cyan-500" />
                        )}
                      </td>
                      <td className="py-1 pr-2 font-mono truncate">{entry.name}</td>
                      <td className={`py-1 pr-2 text-right font-mono whitespace-nowrap ${muted}`}>
                        {entry.dir ? '' : formatBytes(entry.size)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className={`relative w-full max-w-6xl max-h-[94vh] flex flex-col rounded-2xl border p-3 sm:p-4 shadow-2xl cursor-default ${card}`}
      >
        <div className="flex items-center gap-3 mb-2 pr-10">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <ArrowRightLeft className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('fileman.title')}
            </h3>
            <p className={`text-[10px] font-mono ${muted}`}>{t('fileman.hint')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`absolute top-3.5 right-3.5 p-1.5 rounded-lg cursor-pointer ${
              isLightMode ? 'hover:bg-zinc-200' : 'hover:bg-neutral-800'
            }`}
            aria-label={t('common.cancel')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-2 text-[10px] font-mono">
          <span className={muted}>{t('fileman.across')}</span>
          {(['copy', 'move'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              aria-pressed={mode === value}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                mode === value
                  ? 'border-amber-500 bg-amber-500/20 text-amber-500'
                  : isLightMode
                    ? 'border-zinc-300 text-zinc-600'
                    : 'border-[#34383e] text-neutral-400'
              }`}
            >
              {value === 'copy' ? <Copy className="w-3 h-3 inline mr-1 -mt-0.5" /> : null}
              {value === 'copy' ? t('fileman.copy') : t('fileman.move')}
            </button>
          ))}
          {busy && (
            <span className="flex items-center gap-1 text-amber-500">
              <Loader2 className="w-3 h-3 animate-spin" />
              {t('fileman.working')}
            </span>
          )}
          {notice && <span className="text-amber-500">{notice}</span>}
        </div>

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2">
          {renderPane('left', left)}
          {renderPane('right', right)}
        </div>
      </div>
    </div>
  );
};
