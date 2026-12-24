import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, RefreshCw, Unplug } from 'lucide-react';
import { useI18n } from '../i18n';
import { Mk2PadFlags, Mk2Status, mk2Bridge } from '../audio/mk2Storage';
import { copyText } from '../platform';
import { midiEngine } from '../audio/midiEngine';
import { saveBlobNative } from '../audio/nativeFiles';
import JSZip from 'jszip';

interface Mk2DiagnosticsPanelProps {
  isLightMode?: boolean;
}

/**
 * Read-only diagnostics for the MK2 vendor link, moved out of the storage
 * window. Everything here is for support: status polling, raw frames, the
 * device dump, and a small pad-flag write test. Nothing runs until the user
 * asks for it, and the panel never opens or closes the link on its own, so it
 * cannot disturb LIVE follow.
 */
export const Mk2DiagnosticsPanel: React.FC<Mk2DiagnosticsPanelProps> = ({
  isLightMode = false,
}) => {
  const { t } = useI18n();
  const bridge = useMemo(() => mk2Bridge(), []);
  const [device, setDevice] = useState<string | null>(null);
  const [status, setStatus] = useState<Mk2Status | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [monitorOn, setMonitorOn] = useState(false);
  const [monitorLog, setMonitorLog] = useState<string[]>([]);
  const [rawOn, setRawOn] = useState(false);
  const [rawLog, setRawLog] = useState<string[]>([]);
  const [rawCopied, setRawCopied] = useState(false);
  const [followPad, setFollowPad] = useState<Mk2PadFlags | null>(null);
  const monitorPrevRef = useRef<Mk2Status | null>(null);
  const [diagText, setDiagText] = useState<string | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [capturedPad, setCapturedPad] = useState<Mk2PadFlags | null>(null);
  const [capturedTarget, setCapturedTarget] = useState<{
    project?: number;
    generation?: number | null;
    linkGeneration?: number | null;
    padIndex: number;
    capturedAt: number;
  } | null>(null);
  const [writeBusy, setWriteBusy] = useState(false);
  const [writeResult, setWriteResult] = useState<string | null>(null);
  const captureActiveRef = useRef(false);

  const connected = device !== null;
  const sub = isLightMode ? 'text-zinc-500' : 'text-neutral-500';

  useEffect(() => {
    captureActiveRef.current = !!(capturedPad && capturedTarget);
  }, [capturedPad, capturedTarget]);

  const clearCapture = useCallback((message?: string) => {
    captureActiveRef.current = false;
    setCapturedPad(null);
    setCapturedTarget(null);
    if (message) setWriteResult(message);
  }, []);

  // Probe the link without opening it: Settings must stay harmless when the
  // app is already connected for LIVE.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await bridge?.status?.();
      if (!alive || !res?.ok) return;
      setDevice('MK2');
      setStatus(res.status ?? null);
    })();
    return () => {
      alive = false;
    };
  }, [bridge]);

  // Read-only monitor: poll the status while it is on. Never writes.
  useEffect(() => {
    if (!monitorOn || !connected || !bridge || rawOn) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await bridge.status?.();
        if (!alive) return;
        if (!res?.ok) {
          // Unexpected link loss (unplug, device reset): the capture must not
          // survive into a future reconnection even if the panel stayed open.
          if (captureActiveRef.current) clearCapture('Capture cleared: USB link lost. Capture again.');
          return;
        }
        if (!res.status) return;
        const next = res.status;
        setStatus(next);
        const prev = monitorPrevRef.current;
        if (
          !prev ||
          prev.project !== next.project ||
          prev.bank !== next.bank ||
          prev.pad !== next.pad ||
          prev.mode !== next.mode
        ) {
          monitorPrevRef.current = next;
          const time = new Date().toLocaleTimeString();
          const bank = String.fromCharCode(65 + next.bank);
          setMonitorLog((log) => [
            ...log.slice(-59),
            `${time}  project ${next.project} · bank ${bank} · pad ${next.pad} · mode ${next.mode}`,
          ]);
        }
      } catch {
        /* keep the monitor alive on a transient read error */
      }
    };
    void poll();
    const timer = window.setInterval(poll, 500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [monitorOn, connected, bridge, rawOn, clearCapture]);

  useEffect(() => {
    if (!bridge?.onRawFrame) return;
    const off = bridge.onRawFrame((frame) => {
      if (!rawOn) return;
      const time = new Date().toLocaleTimeString();
      setRawLog((log) => [
        ...log.slice(-99),
        `${time}  ch=${frame.channel} ${frame.short ? 'short' : 'long'}  ${frame.hex}`,
      ]);
    });
    return off;
  }, [bridge, rawOn]);

  // Listen to the app's LIVE follow (display only): this panel never starts or
  // stops the follow, so opening Settings cannot break the LIVE sync.
  useEffect(() => {
    if (!bridge?.onFollowStatus || !bridge?.onFollowPad) return;
    const offStatus = bridge.onFollowStatus((next) => setStatus(next));
    const offPad = bridge.onFollowPad((pad) => setFollowPad(pad));
    return () => {
      offStatus();
      offPad();
    };
  }, [bridge]);

  useEffect(() => {
    if (!capturedTarget || !status) return;
    const selected = status.bank * 16 + (status.pad - 1);
    const projectChanged = capturedTarget.project != null && status.project !== capturedTarget.project;
    if (projectChanged || selected !== capturedTarget.padIndex) {
      clearCapture('Capture cleared: the MK2 project or pad selection changed. Capture again.');
    }
  }, [status, capturedTarget, clearCapture]);

  const connect = useCallback(async () => {
    if (!bridge) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await bridge.connect();
      if (!res.ok) {
        setConnectError(
          res.reason === 'no-port'
            ? t('storage.noPort')
            : res.message || t('storage.connectionFailed')
        );
        return;
      }
      setDevice(res.device ?? 'MK2');
      setStatus(res.status ?? null);
      // A genuinely reused link keeps its capture valid; any new connection
      // (fresh linkGeneration) invalidates it until a new Capture.
      if (!res.reused) clearCapture('Capture cleared: USB link reconnected. Capture again.');
    } finally {
      setConnecting(false);
    }
  }, [bridge, t, clearCapture]);

  const disconnect = useCallback(async () => {
    if (!bridge) return;
    await bridge.disconnect();
    setDevice(null);
    setStatus(null);
    setMonitorOn(false);
    setRawOn(false);
    setFollowPad(null);
    clearCapture(
      captureActiveRef.current
        ? 'Capture cleared: USB link disconnected. Capture again.'
        : undefined
    );
  }, [bridge, clearCapture]);

  const runDiag = useCallback(async () => {
    if (!bridge?.diag) {
      setDiagText(t('storage.diagUnavailable'));
      return;
    }
    setDiagBusy(true);
    try {
      const res = await bridge.diag();
      // Web MIDI is the other half of the same USB connection: report what the
      // renderer can actually see, next to the vendor-link probes.
      let midi: unknown;
      try {
        await midiEngine.request();
        midi = {
          supported: true,
          inputs: midiEngine.listInputs().map((d) => d.name),
          outputs: midiEngine.listOutputs().map((d) => d.name),
          ...midiEngine.debugState(),
        };
      } catch (err) {
        midi = {
          supported: midiEngine.isSupported(),
          error: String((err as Error).message || err),
        };
      }
      setDiagText(JSON.stringify({ ...res, webMidi: midi }, null, 2));
    } catch (err) {
      setDiagText(String((err as Error).message || err));
    } finally {
      setDiagBusy(false);
    }
  }, [bridge, t]);

  const exportDiag = useCallback(async () => {
    if (!diagText) return;
    setExportBusy(true);
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const name = `spa-mk2-diagnostic-${stamp}.json`;
      const ok = await saveBlobNative(new Blob([diagText], { type: 'application/json' }), name);
      if (!ok) await copyText(diagText);
    } finally {
      setExportBusy(false);
    }
  }, [diagText]);

  // Works disconnected too: includes the last failed session, bounded native
  // + JS logs, counters, version/build and a fresh diag when a link exists.
  const exportLogs = useCallback(async () => {
    setExportBusy(true);
    try {
      let res: unknown;
      try {
        res = await bridge?.diag?.();
      } catch (err) {
        res = { ok: false, error: String((err as Error).message || err) };
      }
      const report = (res as { report?: unknown })?.report ?? res ?? {};
      const payload = {
        exportedAt: new Date().toISOString(),
        kind: 'spa-mk2-logs',
        // Export success is separate from live diag/probe success.
        ok: true,
        exportOk: true,
        diagOk: (res as { ok?: boolean })?.ok ?? false,
        reason: (res as { reason?: string })?.reason ?? null,
        ...(typeof report === 'object' && report ? report : { value: report }),
      };
      const text = JSON.stringify(payload, null, 2);
      setDiagText(text);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      let ok = false;
      try {
        const zip = new JSZip();
        zip.file('spa-mk2-logs.json', text);
        zip.file(
          'lisez-moi.txt',
          'SP Architect — journaux MK2 Android\n\n' +
            'spa-mk2-logs.json contient les journaux JS et natifs bornés, les compteurs, ' +
            'la version, le matériel, USB/MIDI et le dernier échec. Aucun audio ni fichier personnel.\n'
        );
        const blob = await zip.generateAsync({ type: 'blob' });
        ok = await saveBlobNative(blob as Blob, `spa-mk2-logs-${stamp}.zip`);
      } catch {
        ok = false;
      }
      if (!ok) {
        ok = await saveBlobNative(
          new Blob([text], { type: 'application/json' }),
          `spa-mk2-logs-${stamp}.json`
        );
      }
      if (!ok) await copyText(text);
    } finally {
      setExportBusy(false);
    }
  }, [bridge]);

  const capturePad = useCallback(async () => {
    const res = await bridge?.padState?.();
    if (res?.ok && res.pad) {
      const padIndex = typeof res.padIndex === 'number'
        ? res.padIndex
        : (res.pad.bank.charCodeAt(0) - 65) * 16 + (res.pad.pad - 1);
      setCapturedPad(res.pad);
      setCapturedTarget({
        project: res.project,
        generation: res.generation ?? null,
        linkGeneration: res.linkGeneration ?? null,
        padIndex,
        capturedAt: Date.now(),
      });
      if (res.status) setStatus(res.status);
      setWriteResult(
        `${res.project != null ? `project ${res.project} · ` : ''}${res.pad.bank}-${res.pad.pad} · GATE ${
          res.pad.gate ? 'ON' : 'OFF'
        } · LOOP ${res.pad.loop ? 'ON' : 'OFF'} · REVERSE ${res.pad.reverse ? 'ON' : 'OFF'} (trame ${
          res.length
        } o, fraîche, USB gen ${res.generation ?? '?'})`
      );
    } else {
      setCapturedPad(null);
      setCapturedTarget(null);
      setWriteResult(
        res?.message
          ? `${res.message}`
          : res?.reason === 'no-frame'
          ? t('storage.noPadFrame')
          : t('storage.captureFailed')
      );
    }
  }, [bridge, t]);

  const writePad = useCallback(
    async (patch: { gate?: boolean; loop?: boolean; reverse?: boolean }) => {
      if (!bridge?.padWrite) return;
      if (!capturedPad || !capturedTarget) {
        setWriteResult(t('storage.noCapturedPad'));
        return;
      }
      const target = capturedTarget;
      const targetPad = capturedPad;
      setWriteBusy(true);
      try {
        const effective = { ...patch } as {
          gate?: boolean;
          loop?: boolean;
          reverse?: boolean;
          pingPong?: boolean;
        };
        if ('reverse' in patch) effective.pingPong = !!targetPad.pingPong;
        const res = await bridge.padWrite({
          ...effective,
          padIndex: target.padIndex,
          expectedProject: target.project,
          expectedGeneration: target.generation ?? null,
          expectedLinkGeneration: target.linkGeneration ?? null,
          requireSelected: true,
        });
        if (!res.ok) {
          if (res.state) setCapturedPad(res.state);
          const parts = [
            `Write refused (${res.reason || 'error'})${res.message ? `: ${res.message}` : ''}`,
          ];
          if (res.applied?.length) parts.push(`commands echoed: ${res.applied.join(', ')}`);
          if (res.failed) {
            parts.push(`failed ${res.failed.label}=${res.failed.value}: ${res.failed.error}`);
          }
          if (res.state) {
            const s = res.state;
            parts.push(
              `readback ${s.bank}-${s.pad} · GATE ${s.gate ? 'ON' : 'OFF'} · LOOP ${
                s.loop ? 'ON' : 'OFF'
              } · REVERSE ${s.reverse ? 'ON' : 'OFF'}`
            );
          }
          if (res.linkClosedAfter) parts.push('USB link closed');
          setWriteResult(
            `${target.project != null ? `project ${target.project} · ` : ''}${targetPad.bank}-${
              targetPad.pad
            } · ${parts.join(' · ')}`
          );
          if (
            res.linkClosedAfter ||
            res.reason === 'link-closed' ||
            res.reason === 'status-failed' ||
            res.reason === 'not-connected' ||
            res.reason === 'stale-capture'
          ) {
            clearCapture();
          }
          return;
        }
        if (!res.state) {
          setWriteResult(`${res.bytes} o read back · state unavailable`);
          return;
        }
        const st = res.state;
        const matches =
          (patch.gate === undefined || patch.gate === st.gate) &&
          (patch.loop === undefined || patch.loop === st.loop) &&
          (patch.reverse === undefined || patch.reverse === st.reverse);
        const projectLabel = res.project ?? target.project;
        const linkNote = res.linkClosedAfter
          ? ' · USB link closed AFTER readback — reconnect before next action'
          : '';
        const stepErrors = res.errors?.length
          ? ` · ${res.errors.map((e) => `${e.op}: ${e.error}`).join('; ')}`
          : '';
        setWriteResult(
          `${projectLabel != null ? `project ${projectLabel} · ` : ''}${st.bank}-${st.pad} · GATE ${
            st.gate ? 'ON' : 'OFF'
          } · LOOP ${st.loop ? 'ON' : 'OFF'} · REVERSE ${st.reverse ? 'ON' : 'OFF'} · ${
            st.occupied === false ? 'PAD VIDE sur la MK2' : matches ? 'APPLIED (readback)' : 'mismatch'
          }${linkNote}${stepErrors}`
        );
        if (res.linkClosedAfter) {
          setCapturedPad(null);
          setCapturedTarget(null);
        } else {
          setCapturedPad(st);
          setCapturedTarget({
            ...target,
            project: projectLabel,
            generation: res.generation ?? target.generation,
            linkGeneration: res.linkGeneration ?? target.linkGeneration,
            capturedAt: Date.now(),
          });
          setFollowPad(st);
        }
      } catch (err) {
        setWriteResult(String((err as Error).message || err));
      } finally {
        setWriteBusy(false);
      }
    },
    [bridge, capturedPad, capturedTarget, t, clearCapture]
  );

  const box = isLightMode
    ? 'border-zinc-300 bg-white'
    : 'border-[#2c2f35] bg-[#15171a]';
  const btn = `px-2 py-0.5 rounded border text-[10px] font-mono cursor-pointer disabled:opacity-40 ${
    isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
  }`;

  return (
    <div className="space-y-2">
      <p className={`text-[10px] font-mono ${sub}`}>{t('settings.advancedHint')}</p>

      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
        <button
          type="button"
          onClick={() => void exportLogs()}
          disabled={exportBusy}
          title={t('storage.exportLogsTitle')}
          className={btn}
        >
          {exportBusy ? '…' : t('storage.exportLogs')}
        </button>
        <span className={sub}>{t('storage.exportLogsHint')}</span>
      </div>

      <div className={`rounded-xl border px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[10px] font-mono ${box}`}>
        <span className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`} />
          {connected ? (
            <span>{device}</span>
          ) : (
            <span className={sub}>{t('storage.notConnected')}</span>
          )}
        </span>
        {connected && status && (
          <span className={sub}>
            {t('storage.projectLine', {
              project: status.project,
              bank: String.fromCharCode(65 + status.bank),
              pad: status.pad,
            })}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {connected ? (
            <>
              <button
                type="button"
                onClick={() => void runDiag()}
                disabled={diagBusy}
                title={t('storage.diagTitle')}
                className={btn}
              >
                {diagBusy ? t('storage.diagBusy') : t('storage.diag')}
              </button>
              <button
                type="button"
                onClick={() => {
                  monitorPrevRef.current = null;
                  setMonitorLog([]);
                  setMonitorOn((v) => !v);
                }}
                title={t('storage.monitorTitle')}
                className={`px-2 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                  monitorOn
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : isLightMode
                      ? 'border-zinc-300 hover:bg-zinc-100'
                      : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                <Activity className="w-3 h-3 inline mr-1 -mt-0.5" />
                {monitorOn ? t('storage.stopMonitor') : t('storage.monitor')}
              </button>
              <button
                type="button"
                onClick={() => void connect()}
                disabled={connecting}
                className={btn}
              >
                <RefreshCw className={`w-3 h-3 ${connecting ? 'animate-spin' : ''}`} />
              </button>
              <button type="button" onClick={() => void disconnect()} className={btn}>
                <Unplug className="w-3 h-3" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void runDiag()}
                disabled={diagBusy}
                title={t('storage.diagTitle')}
                className={btn}
              >
                {diagBusy ? t('storage.diagBusy') : t('storage.diag')}
              </button>
              <button
                type="button"
                onClick={() => void connect()}
                disabled={connecting || !bridge}
                className="px-2.5 py-0.5 rounded border border-amber-500 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 transition-colors cursor-pointer disabled:opacity-50"
              >
                {connecting ? t('storage.connecting') : t('storage.connect')}
              </button>
            </>
          )}
        </div>
        {connectError && (
          <div className="w-full text-red-500">{connectError}</div>
        )}
      </div>

      {diagText && (
        <div className={`rounded-xl border px-3 py-2 ${box}`}>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-mono font-bold text-amber-500">
              {t('storage.diagReadonly')}
            </span>
            <span className="text-[10px] font-mono opacity-60">{t('storage.diagHint')}</span>
            <button
              type="button"
              onClick={() => void copyText(diagText)}
              className="ml-auto text-[10px] font-mono underline opacity-70 hover:opacity-100 cursor-pointer"
            >
              {t('storage.copy')}
            </button>
            <button
              type="button"
              onClick={() => void exportDiag()}
              disabled={exportBusy}
              className="text-[10px] font-mono underline opacity-70 hover:opacity-100 cursor-pointer disabled:opacity-40"
            >
              {exportBusy ? '…' : t('storage.exportDiag')}
            </button>
            <button
              type="button"
              onClick={() => setDiagText(null)}
              className="text-[10px] font-mono underline opacity-70 hover:opacity-100 cursor-pointer"
            >
              {t('storage.close')}
            </button>
          </div>
          <pre className="text-[10px] leading-tight font-mono max-h-56 overflow-auto whitespace-pre-wrap break-all opacity-90">
            {diagText}
          </pre>
        </div>
      )}

      {connected && monitorOn && (
        <div
          className={`rounded-xl border px-3 py-2 ${
            isLightMode
              ? 'border-emerald-300 bg-emerald-50'
              : 'border-emerald-500/40 bg-emerald-500/10'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
            <span className="font-bold text-emerald-600 dark:text-emerald-400">
              {t('storage.monitor')}
            </span>
            <span className={sub}>
              {t('storage.monitorReadonly')}
              {rawOn ? t('storage.pollingPaused') : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                setRawLog([]);
                if (rawOn) {
                  void bridge?.stopRaw();
                  setRawOn(false);
                } else {
                  void bridge?.startRaw();
                  setRawOn(true);
                }
              }}
              className={`ml-auto px-2 py-0.5 rounded border cursor-pointer ${
                rawOn
                  ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : isLightMode
                    ? 'border-zinc-300 hover:bg-white'
                    : 'border-[#34383e] hover:bg-[#24272b]'
              }`}
            >
              {rawOn ? t('storage.stopRaw') : t('storage.rawFrames')}
            </button>
            <button
              type="button"
              onClick={async () => {
                if (rawLog.length === 0) return;
                const ok = await copyText(rawLog.join('\n'));
                setRawCopied(ok);
                window.setTimeout(() => setRawCopied(false), 1500);
              }}
              disabled={rawLog.length === 0}
              className={`px-2 py-0.5 rounded border cursor-pointer disabled:opacity-40 ${
                rawCopied
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : isLightMode
                    ? 'border-zinc-300 hover:bg-white'
                    : 'border-[#34383e] hover:bg-[#24272b]'
              }`}
            >
              {rawCopied ? t('storage.copied') : t('storage.copyRaw')}
            </button>
            <button
              type="button"
              onClick={() => setMonitorLog([])}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                isLightMode ? 'border-zinc-300 hover:bg-white' : 'border-[#34383e] hover:bg-[#24272b]'
              }`}
            >
              {t('storage.clearLog')}
            </button>
          </div>
          <div className={`mt-1 text-xs font-mono ${status ? '' : sub}`}>
            {status
              ? `project ${status.project} · bank ${String.fromCharCode(65 + status.bank)} · pad ${status.pad} · mode ${status.mode}`
              : t('storage.waitingFirst')}
          </div>
          {followPad && (
            <div className="mt-1 text-xs font-mono">
              {`pad ${followPad.bank}-${followPad.pad} · GATE ${followPad.gate ? 'ON' : 'OFF'} · LOOP ${
                followPad.loop ? 'ON' : 'OFF'
              } · REVERSE ${followPad.reverse ? 'ON' : 'OFF'}`}
            </div>
          )}
          <div
            className={`mt-2 rounded-lg border px-2 py-1.5 text-[10px] font-mono ${
              isLightMode
                ? 'border-amber-300 bg-amber-50'
                : 'border-amber-500/40 bg-amber-500/10'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-amber-600 dark:text-amber-400">
                {t('storage.writeTest')}
              </span>
              <span className={sub}>{t('storage.writeTestHint')}</span>
              <button
                type="button"
                onClick={() => void capturePad()}
                disabled={writeBusy}
                className={`px-1.5 py-0.5 rounded border cursor-pointer disabled:opacity-40 ${
                  isLightMode
                    ? 'border-zinc-300 hover:bg-white'
                    : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                {t('storage.capturePad')}
              </button>
            </div>
            {capturedPad ? (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="opacity-80">
                  {capturedTarget?.project != null ? `project ${capturedTarget.project} · ` : ''}
                  {capturedPad.bank}-{capturedPad.pad}
                  {capturedTarget ? ` · USB gen ${capturedTarget.generation ?? '?'} · link ${capturedTarget.linkGeneration ?? '?'}` : ''}
                </span>
                {(
                  [
                    ['GATE', 'gate'],
                    ['LOOP', 'loop'],
                    ['REVERSE', 'reverse'],
                  ] as const
                ).map(([label, key]) => (
                  <span key={key} className="flex items-center gap-0.5">
                    <span className="opacity-60">{label}</span>
                    <button
                      type="button"
                      disabled={writeBusy}
                      aria-label={`${label} ON`}
                      title={`${label} ON`}
                      onClick={() => void writePad({ [key]: true } as never)}
                      className={`px-1 rounded border cursor-pointer disabled:opacity-40 ${
                        capturedPad[key]
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                          : 'border-[#34383e]'
                      }`}
                    >
                      ON
                    </button>
                    <button
                      type="button"
                      disabled={writeBusy}
                      aria-label={`${label} OFF`}
                      title={`${label} OFF`}
                      onClick={() => void writePad({ [key]: false } as never)}
                      className={`px-1 rounded border cursor-pointer disabled:opacity-40 ${
                        !capturedPad[key]
                          ? 'border-red-500 bg-red-500/20 text-red-600 dark:text-red-400'
                          : 'border-[#34383e]'
                      }`}
                    >
                      OFF
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className={`mt-1 ${sub}`}>{t('storage.selectPadFirst')}</div>
            )}
            {writeResult && <div className="mt-1 break-all opacity-90">{writeResult}</div>}
          </div>
          <div
            className={`mt-1 max-h-28 overflow-auto rounded border px-2 py-1 text-[10px] font-mono ${
              isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'
            }`}
          >
            {monitorLog.length === 0 ? (
              <span className={sub}>{t('storage.pressButtons')}</span>
            ) : (
              monitorLog.map((line, i) => <div key={i}>{line}</div>)
            )}
          </div>
          {rawOn && (
            <div
              className={`mt-1 max-h-32 overflow-auto rounded border px-2 py-1 text-[9px] font-mono whitespace-pre ${
                isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'
              }`}
            >
              {rawLog.length === 0 ? (
                <span className={sub}>{t('storage.rawFramesHint')}</span>
              ) : (
                rawLog.map((line, i) => <div key={i}>{line}</div>)
              )}
            </div>
          )}
          <div className={`mt-1 text-[9px] font-mono ${sub}`}>
            Stop the monitor before any file transfer or the Roland app.
          </div>
        </div>
      )}
    </div>
  );
};
