import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Usb, Loader2, AlertTriangle, HardDrive, CheckCircle2, ArrowRight } from 'lucide-react';
import { Mk2Slot, Mk2SendProgress, formatBytes, mk2Bridge } from '../audio/mk2Storage';
import { Mk2ProjectBuild, ExportProgress } from '../audio/exportService';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';

interface Mk2SendModalProps {
  isLightMode?: boolean;
  onClose: () => void;
  projectName: string;
  padCount: number;
  estimatedBytes: number;
  buildProject: (onProgress?: (p: ExportProgress) => void) => Promise<Mk2ProjectBuild>;
  /** Fall back to the SD-card export when the device is full. */
  onExportToSd: () => void;
}

type Phase = 'connect' | 'slots' | 'ready' | 'sending' | 'done' | 'error' | 'no-space';

export const Mk2SendModal: React.FC<Mk2SendModalProps> = ({
  isLightMode = false,
  onClose,
  projectName,
  padCount,
  estimatedBytes,
  buildProject,
  onExportToSd,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('send.title') });
  const bridge = useMemo(() => mk2Bridge(), []);
  const [phase, setPhase] = useState<Phase>('connect');
  const [slots, setSlots] = useState<Mk2Slot[]>([]);
  const [target, setTarget] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<Mk2SendProgress | null>(null);
  const [buildPercent, setBuildPercent] = useState<number | null>(null);
  const [phaseText, setPhaseText] = useState<string>('');
  const [result, setResult] = useState<{ files: number; bytes: number } | null>(null);
  const [keptBackup, setKeptBackup] = useState<string | null>(null);
  const progressRef = useRef<'backup' | 'erase' | 'write' | null>(null);
  const started = useRef(false);

  const selected = slots.find((s) => s.index === target) ?? null;

  const loadSlots = useCallback(async () => {
    if (!bridge) {
      setPhase('error');
      setMessage(t('send.noUsb'));
      return;
    }
    setPhase('connect');
    setMessage(null);
    try {
      const conn = await bridge.connect();
      if (!conn.ok) {
        setPhase('error');
        setMessage(
          conn.reason === 'no-port'
            ? t('send.noPort')
            : conn.message || t('send.cantConnect')
        );
        return;
      }
      const res = await bridge.slots();
      if (!res.ok || !res.slots) {
        setPhase('error');
        setMessage(res.message || t('send.cantReadSlots'));
        return;
      }
      setSlots(res.slots);
      const firstFree = res.slots.find((s) => !s.occupied);
      setTarget(firstFree ? firstFree.index : res.slots[0]?.index ?? 1);
      setPhase('slots');
    } catch (err) {
      setPhase('error');
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }, [bridge, t]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void loadSlots();
    return () => {
      if (bridge) void bridge.disconnect();
    };
  }, [bridge, loadSlots]);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onSendProgress((p) => {
      progressRef.current = p.phase ?? 'write';
      if (p.phase === 'erase') {
        setProgress(null);
        setPhaseText(t('send.erasing'));
        return;
      }
      setProgress(p);
      if (p.phase === 'backup') setPhaseText(t('send.backingUp'));
    });
  }, [bridge]);

  const doSend = async () => {
    if (!bridge || target === null) return;
    const occupied = selected?.occupied;
    const warning = occupied
      ? t('send.confirmOverwrite', { slot: String(target).padStart(2, '0') })
      : t('send.confirmWrite', { project: projectName, slot: String(target).padStart(2, '0') });
    if (!window.confirm(warning)) return;

    setPhase('sending');
    setMessage(null);
    setProgress(null);
    let begin: Awaited<ReturnType<NonNullable<typeof bridge>['sendBegin']>> | null = null;

    try {
      setPhaseText(t('send.backingUp'));
      begin = await bridge.sendBegin(target, estimatedBytes);
      if (!begin.ok) {
        if (begin.backupPath) setKeptBackup(begin.backupPath);
        if (begin.reason === 'no-space') {
          setPhase('no-space');
          setMessage(
            t('send.noSpace', { needed: formatBytes(begin.needed ?? 0), free: formatBytes(begin.freeBytes ?? 0) })
          );
          return;
        }
        throw new Error(begin.message || t('send.cantStart'));
      }

      setPhaseText(t('send.building'));
      setBuildPercent(0);
      const build = await buildProject((p) => {
        const pct = Math.max(0, Math.min(100, p?.percent ?? 0));
        setBuildPercent(pct);
        setPhaseText(t('send.buildingPct', { percent: pct }));
      });
      setBuildPercent(null);
      const prefix = `${build.basePath}/`;
      // Internal projects have no PROJECT.BIN, and PADCONF.BIN goes last: if the
      // transfer is interrupted, the slot then has no valid pad table and simply
      // reads as empty instead of pointing at samples that were never written.
      const files = build.entries
        .filter((e) => !/PROJECT\.BIN$/i.test(e.path))
        .sort((a, b) => {
          const pa = /PADCONF\.BIN$/i.test(a.path) ? 1 : 0;
          const pb = /PADCONF\.BIN$/i.test(b.path) ? 1 : 0;
          return pa - pb;
        });

      let sent = 0;
      for (const entry of files) {
        const rel = entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : entry.path;
        const data =
          entry.data instanceof Blob ? new Uint8Array(await entry.data.arrayBuffer()) : entry.data;
        sent += 1;
        setPhaseText(t('send.writing', { sent, total: files.length, file: rel }));
          const res = await bridge.sendFile(rel, data);
        if (!res.ok) throw new Error(res.message || t('send.writeFailed', { file: rel }));
      }

      setPhaseText(t('send.reloading'));
      const end = await bridge.sendEnd();
      if (!end.ok) throw new Error(end.message || t('send.reloadFailed'));

      setResult({ files: end.files ?? sent, bytes: end.bytes ?? estimatedBytes });
      setPhase('done');
      await bridge.disconnect();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
      setPhase('error');
      try {
        await bridge.sendAbort(true);
      } catch {
        /* best effort */
      }
      await bridge.disconnect();
    }
  };

  const cancel = async () => {
    if (bridge) {
      try {
        await bridge.sendAbort(false);
      } catch {
        /* ignore */
      }
      await bridge.disconnect();
    }
    onClose();
  };

  const panel = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100';
  const sub = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const rowBase = isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]';

  const overall =
    buildPercent !== null
      ? buildPercent
      : progress && estimatedBytes > 0
        ? Math.min(100, Math.round((progress.bytes / estimatedBytes) * 100))
        : 0;
  const backingUp = progress?.phase === 'backup';

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && phase !== 'sending') void cancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-xl max-h-[92vh] rounded-2xl p-4 sm:p-5 shadow-2xl border flex flex-col overflow-auto cursor-default ${panel}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Usb className="w-4 h-4 text-amber-500" />
              {t('send.title')}
            </h2>
            <p className={`text-xs mt-1 ${sub}`}>
              {t('send.subtitle', { project: projectName, pads: padCount, size: formatBytes(estimatedBytes) })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void cancel()}
            disabled={phase === 'sending'}
            className={`shrink-0 p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 ${
              isLightMode ? 'border-zinc-300 hover:bg-zinc-200' : 'border-[#34383e] hover:bg-[#24272b]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Slot picker */}
        {(phase === 'connect' || phase === 'slots' || phase === 'ready') && (
          <>
            <div className={`mt-3 text-[11px] ${sub}`}>
              {t('send.slotIntro')}
            </div>
            {phase === 'connect' ? (
              <div className={`mt-4 p-6 rounded-xl border text-center text-xs ${rowBase} ${sub}`}>
                <Loader2 className="w-4 h-4 animate-spin inline mr-2 -mt-0.5" />
                {t('send.reading')}
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-4 gap-2">
                {slots.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    onClick={() => setTarget(s.index)}
                    className={`relative px-2 py-2 rounded-lg border text-xs font-mono transition-colors cursor-pointer ${
                      target === s.index
                        ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                        : isLightMode
                          ? 'border-zinc-300 bg-white hover:border-zinc-400'
                          : 'border-[#34383e] bg-[#15171a] hover:border-[#4a4f57]'
                    }`}
                  >
                    <span className="block font-bold">{String(s.index).padStart(2, '0')}</span>
                    <span
                      className={`block text-[9px] uppercase tracking-wide font-bold ${
                        s.occupied ? 'text-amber-500' : 'text-emerald-500'
                      }`}
                    >
                      {s.occupied ? t('send.used') : t('send.empty')}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {selected && (
              <div
                className={`mt-3 rounded-lg border px-3 py-2 text-[11px] ${
                  selected.occupied
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                    : isLightMode
                      ? 'border-zinc-300 bg-white text-zinc-600'
                      : 'border-[#34383e] bg-[#15171a] text-neutral-400'
                }`}
              >
                {selected.occupied
                  ? t('send.inUse', { slot: String(selected.index).padStart(2, '0') })
                  : t('send.isEmpty', { slot: String(selected.index).padStart(2, '0') })}
              </div>
            )}
          </>
        )}

        {/* Sending */}
        {(phase === 'sending' || phase === 'done') && (
          <div className={`mt-4 rounded-xl border p-3 ${rowBase}`}>
            <div className="flex items-center gap-2 text-xs font-mono">
              {phase === 'done' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
              )}
              <span className="truncate">{phase === 'done' ? t('send.projectWritten') : phaseText}</span>
            </div>
            <div className={`mt-2 h-1.5 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
              <div
                className={`h-full transition-all ${phase === 'done' ? 'bg-emerald-500' : 'bg-amber-500'}`}
                style={{ width: `${phase === 'done' ? 100 : overall}%` }}
              />
            </div>
            {progress && phase !== 'done' && (
              <div className={`mt-1 text-[10px] font-mono ${sub}`}>
                {backingUp
                  ? t('send.backupProgress', { bytes: formatBytes(progress.bytes), files: progress.files })
                  : t('send.progress', {
                      done: formatBytes(progress.bytes),
                      total: formatBytes(estimatedBytes),
                      percent: overall,
                    })}
              </div>
            )}
            {phase === 'done' && result && (
              <div className={`mt-1 text-[10px] font-mono ${sub}`}>
                {t('send.result', { files: result.files, bytes: formatBytes(result.bytes) })}
              </div>
            )}
          </div>
        )}

        {/* Errors and fallbacks */}
        {(phase === 'error' || phase === 'no-space') && message && (
          <div className="mt-3 flex items-start gap-2 text-xs text-amber-500">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        {phase === 'no-space' && (
          <button
            type="button"
            onClick={() => {
              onExportToSd();
              onClose();
            }}
            className={`mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'border-cyan-400 bg-cyan-50 text-cyan-800 hover:bg-cyan-100'
                : 'border-cyan-500 bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            {t('send.exportSd')}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}

        {phase === 'error' && (
          <div className={`mt-2 text-[11px] ${sub}`}>
            {keptBackup ? (
              <>
                {t('send.restoreFailed')}
                <span className="block mt-1 font-mono break-all text-amber-500">{keptBackup}</span>
              </>
            ) : (
              t('send.restored')
            )}
          </div>
        )}

        {/* Footer */}
        <div className="mt-4 flex gap-2">
          {phase === 'slots' && (
            <button
              type="button"
              onClick={() => void doSend()}
              disabled={target === null}
              className="flex-1 py-2 rounded-xl border border-amber-500 bg-amber-500 text-black text-xs font-mono font-bold hover:bg-amber-400 transition-colors cursor-pointer disabled:opacity-50"
            >
              {t('send.sendTo', { slot: String(target ?? 1).padStart(2, '0') })}
            </button>
          )}
          {(phase === 'done' || phase === 'error' || phase === 'no-space') && (
            <button
              type="button"
              onClick={() => void cancel()}
              className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                  : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
              }`}
            >
              {t('send.close')}
            </button>
          )}
          {phase !== 'sending' && phase !== 'done' && (
            <button
              type="button"
              onClick={() => void cancel()}
              className={`py-2 px-4 rounded-xl border text-xs font-mono cursor-pointer ${
                isLightMode
                  ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                  : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
              }`}
            >
              {t('common.cancel')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
