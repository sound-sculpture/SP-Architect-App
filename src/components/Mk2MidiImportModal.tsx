import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileMusic, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import { parseMidiFile, ParsedMidiFile } from '../audio/midiFile';
import {
  buildMk2PatternFile,
  MidiPadMapping,
  Mk2MidiImportPlan,
  planMk2MidiImport,
} from '../audio/mk2MidiImport';
import { patternLabel, patternNumerator } from '../audio/mk2Patterns';

export interface Mk2MidiImportRequest {
  slot: number;
  name: string;
  bytes: Uint8Array;
}

export interface Mk2MidiImportResult {
  ok: boolean;
  sent: boolean;
  label: string;
  message?: string;
}

interface Mk2MidiImportModalProps {
  isLightMode?: boolean;
  /** Bank index 0..9 (A..J). */
  bankIndex: number;
  bankTempo: number;
  /** The 16 slots of the bank, with their note count (0 = empty). */
  slots: Array<{ slot: number; notes: number }>;
  initialSlot: number;
  /** A file dropped on a pattern slot; loaded immediately when provided. */
  initialFile?: File | null;
  liveMode: boolean;
  onImport: (request: Mk2MidiImportRequest) => Promise<Mk2MidiImportResult>;
  onClose: () => void;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Import a Standard MIDI File into a native MK2 pattern. First version: plain
 * notes only (a note is a pad hit), mapped to the pads of the pattern's bank.
 * Chromatic (pitched) notes are not produced yet.
 */
export const Mk2MidiImportModal: React.FC<Mk2MidiImportModalProps> = ({
  isLightMode = false,
  bankIndex,
  bankTempo,
  slots,
  initialSlot,
  initialFile,
  liveMode,
  onImport,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('patterns.importTitle') });
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedMidiFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<MidiPadMapping>('mk2');
  const [slot, setSlot] = useState(initialSlot);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Mk2MidiImportResult | null>(null);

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

  const plan: Mk2MidiImportPlan | null = useMemo(() => {
    if (!parsed) return null;
    return planMk2MidiImport(parsed, { bank: bankIndex, mapping });
  }, [parsed, bankIndex, mapping]);

  const targetNotes = slots.find((entry) => entry.slot === slot)?.notes ?? 0;

  const chooseFile = async (file: File) => {
    setError(null);
    setResult(null);
    setParsed(null);
    setFileName(file.name);
    if (file.size > MAX_FILE_BYTES) {
      setError(t('patterns.importTooLarge'));
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setParsed(parseMidiFile(bytes));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (initialFile) void chooseFile(initialFile);
    // The dropped file is used once, when the modal opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runImport = async () => {
    if (!plan || busy) return;
    setBusy(true);
    try {
      const name = `PTN${String(slot).padStart(5, '0')}.BIN`;
      const bytes = buildMk2PatternFile(plan);
      const res = await onImport({ slot, name, bytes });
      if (res.ok) {
        // Success: close immediately; the Patterns view shows the confirmation.
        onClose();
        return;
      }
      setResult(res);
    } catch (err) {
      setResult({
        ok: false,
        sent: false,
        label: patternLabel(slot),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';
  const field = isLightMode
    ? 'bg-white border-zinc-300 text-zinc-800'
    : 'bg-neutral-950 border-neutral-700 text-neutral-200';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const canImport = !!plan && !busy && !result;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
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
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
            <FileMusic className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('patterns.importTitle')}
            </h3>
            <p className={`text-xs font-mono ${muted}`}>{t('patterns.importIntro')}</p>
          </div>
        </div>

        <p className={`mt-2 text-[10px] font-mono leading-relaxed ${muted}`}>
          {t('patterns.importSamplesNote')}
        </p>

        <input
          ref={fileRef}
          type="file"
          accept=".mid,.midi,audio/midi,audio/x-midi"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void chooseFile(file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left cursor-pointer ${
            isLightMode ? 'bg-white hover:bg-zinc-50 border-zinc-300' : 'bg-neutral-950 hover:bg-neutral-800 border-neutral-700'
          }`}
        >
          <span className="text-[11px] font-mono font-bold">{t('patterns.importChoose')}</span>
          <span className={`text-[10px] font-mono truncate max-w-[55%] ${muted}`}>
            {fileName || '—'}
          </span>
        </button>

        {error && (
          <p className="mt-2 text-[10px] font-mono text-red-400 break-all">{error}</p>
        )}

        {parsed && (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[10px] font-mono">
              <div className={`rounded-lg border px-2 py-1.5 ${field}`}>
                <span className={`block text-[9px] uppercase tracking-widest ${muted}`}>
                  {t('patterns.importNotes')}
                </span>
                {parsed.notes.length}
                {plan ? ` → ${plan.notes.length}` : ''}
              </div>
              <div className={`rounded-lg border px-2 py-1.5 ${field}`}>
                <span className={`block text-[9px] uppercase tracking-widest ${muted}`}>
                  {t('patterns.importBars')}
                </span>
                {plan ? plan.bars : '—'}
              </div>
              <div className={`rounded-lg border px-2 py-1.5 ${field}`}>
                <span className={`block text-[9px] uppercase tracking-widest ${muted}`}>
                  {t('patterns.importSignature')}
                </span>
                {plan ? `${patternNumerator(plan.timeSignature)}/4` : '—'}
              </div>
              <div className={`rounded-lg border px-2 py-1.5 ${field}`}>
                <span className={`block text-[9px] uppercase tracking-widest ${muted}`}>
                  {t('patterns.importTempoLabel')}
                </span>
                {parsed.tempoBpm ? `${parsed.tempoBpm.toFixed(1)} BPM` : '—'}
              </div>
            </div>

            <div className="mt-3">
              <span className={`block text-[9px] font-mono uppercase tracking-widest mb-1 ${muted}`}>
                {t('patterns.importMapping')}
              </span>
              <div className="flex flex-col gap-1">
                {(
                  [
                    ['mk2', 'patterns.importMappingMk2'],
                    ['ascending', 'patterns.importMappingAscending'],
                  ] as const
                ).map(([value, key]) => (
                  <label
                    key={value}
                    className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[10px] font-mono cursor-pointer ${field}`}
                  >
                    <input
                      type="radio"
                      name="mk2-midi-mapping"
                      checked={mapping === value}
                      onChange={() => setMapping(value)}
                    />
                    {t(key)}
                  </label>
                ))}
              </div>
              <p className={`mt-1 text-[9px] font-mono leading-snug ${muted}`}>
                {t('patterns.importMappingHint')}
              </p>
            </div>

            <div className="mt-3">
              <span className={`block text-[9px] font-mono uppercase tracking-widest mb-1 ${muted}`}>
                {t('patterns.importSlot')}
              </span>
              <select
                value={slot}
                onChange={(event) => setSlot(Number(event.target.value))}
                className={`w-full h-8 rounded-lg border px-2 text-[11px] font-mono cursor-pointer ${field}`}
              >
                {slots.map((entry) => (
                  <option key={entry.slot} value={entry.slot}>
                    {patternLabel(entry.slot)} —{' '}
                    {entry.notes > 0
                      ? t('patterns.importOccupied', { count: entry.notes })
                      : t('patterns.importEmpty')}
                  </option>
                ))}
              </select>
              {targetNotes > 0 && (
                <p className="mt-1 text-[10px] font-mono text-amber-500">
                  {t('patterns.importReplace', { count: targetNotes })}
                </p>
              )}
            </div>

            {plan && plan.ignoredNotes > 0 && (
              <p className="mt-2 text-[10px] font-mono text-amber-500">
                {t('patterns.importIgnored', { count: plan.ignoredNotes })}
              </p>
            )}
            {plan && plan.distinctNotes > 16 && (
              <p className="mt-1 text-[10px] font-mono text-amber-500">
                {t('patterns.importMelody')}
              </p>
            )}
            {!plan && (
              <p className="mt-2 text-[10px] font-mono text-amber-500">
                {t('patterns.importNoNotes')}
              </p>
            )}
            <p className={`mt-2 text-[10px] font-mono leading-relaxed ${muted}`}>
              {t('patterns.importTempoNote', {
                file: parsed.tempoBpm ? parsed.tempoBpm.toFixed(1) : '—',
                bank: bankTempo.toFixed(1),
              })}
            </p>
          </>
        )}

        {result && (
          <p
            className={`mt-3 text-[10px] font-mono break-all ${
              result.ok ? 'text-emerald-500' : 'text-red-400'
            }`}
          >
            {result.ok
              ? result.sent
                ? t('patterns.importDoneSent', { label: result.label })
                : t('patterns.importDoneCache', { label: result.label })
              : result.message || t('patterns.importFailed')}
            {result.ok && result.message ? ` ${result.message}` : ''}
          </p>
        )}

        <div className="flex gap-2 pt-3 mt-3 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            data-testid="patterns-import-cancel"
            onClick={onClose}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
            }`}
          >
            {result ? t('storage.close') : t('patterns.importCancel')}
          </button>
          <button
            type="button"
            onClick={() => void runImport()}
            disabled={!canImport}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono font-bold ${
              canImport
                ? 'bg-amber-500 border-amber-500 text-black hover:bg-amber-400 cursor-pointer'
                : 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
            }`}
          >
            {busy ? t('patterns.importBusy') : t('patterns.importAction')}
          </button>
        </div>

        {liveMode && !result && (
          <p className={`mt-2 text-[9px] font-mono ${muted}`}>{t('patterns.importLiveNote')}</p>
        )}
      </div>
    </div>
  );
};
