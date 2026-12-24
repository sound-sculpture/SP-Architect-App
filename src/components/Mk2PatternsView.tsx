import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { Download, FileMusic, LayoutGrid, ListMusic, Pencil, Play, RefreshCw, SlidersHorizontal, Square, Trash2, Undo2, Usb } from 'lucide-react';
import { useI18n } from '../i18n';
import { downloadBlob } from '../audio/exportService';
import { parseMidiFile } from '../audio/midiFile';
import { buildMk2PatternFile, planMk2MidiImport } from '../audio/mk2MidiImport';
import { midiEngine } from '../audio/midiEngine';
import {
  Mk2MidiImportModal,
  Mk2MidiImportRequest,
  Mk2MidiImportResult,
} from './Mk2MidiImportModal';
import { Mk2PatternEditorModal } from './Mk2PatternEditorModal';
import {
  buildPatternMidi,
  Mk2Pattern,
  Mk2PatternNote,
  parseMk2Pattern,
  patternLabel,
  patternNumerator,
  patternMidiFileName,
  patternSlotFromName,
} from '../audio/mk2Patterns';
import { ALL_BANK_IDS, BankId } from '../types/sp404';

interface Mk2PatternsViewProps {
  isLightMode?: boolean;
  currentBank: BankId;
  /** Project shown in LIVE, 1..16. 0 means no project loaded. */
  projectIndex: number;
  /** Bank tempos in BPM, indexed like ALL_BANK_IDS (A..J). */
  bankTempos: number[];
  projectName?: string;
  /** Project tempo from PADCONF, shown when it differs from the bank tempo. */
  projectTempo?: number | null;
  onBackToPads: () => void;
  /** Play a pad of any bank with the pattern's timing (host-side preview). */
  onPlayPad: (bank: number, pad: number) => void;
  /** Pattern playback: a loop pad is retriggered, not toggled like a pad press. */
  onPlayPatternNote: (bank: number, pad: number, velocity?: number) => void;
  onStopPad: (bank: number, pad: number) => void;
  /** Stop leftovers and decode the samples the pattern needs before playing. */
  onPreparePlayback: (targets: { bank: number; pad: number }[]) => Promise<void>;
  /** Preview needs the app banks to be the project (local or LIVE). */
  liveMode: boolean;
  /**
   * False on iPad/iPhone: there is no USB link to the MK2, so every machine
   * control (refresh, reload pads, send, Program Change) is hidden/disabled.
   */
  machineAvailable?: boolean;
  /** Decode the samples of the selected pattern in the background. */
  onWarmPlayback: (targets: { bank: number; pad: number }[]) => Promise<void>;
  /** False when the pattern references a pad with no sample in the app. */
  hasSample: (bank: number, pad: number) => boolean;
  /** Pad GATE setting, used so the preview rings like the machine. */
  padGate: (bank: number, pad: number) => boolean;
  /** Reload the whole LIVE project (samples, pad settings and patterns). */
  onRefreshProject?: () => void;
  /** Fast reload of pad settings only (PADCONF), without re-copying samples. */
  onReloadPadSettings?: () => Promise<{ ok: boolean; message: string }>;
  /** App-level toast, so refresh results are visible even outside this view. */
  onNotify?: (message: string, type?: 'info' | 'success' | 'warn') => void;
  /** The MK2 is playing a pattern: it is the transport master, follow it. */
  machinePlaying?: boolean;
  /** True when the pad is a LOOP pad (sample continues across pattern cycles). */
  padLoop?: (bank: number, pad: number) => boolean;
  /**
   * iPad: patterns read from a project imported locally (folder or ZIP).
   * When set, the view never talks to the machine and the write actions are
   * disabled.
   */
  localPatterns?: { name: string; data: Uint8Array }[] | null;
  /**
   * iPad: store a pattern change in the app project instead of the machine.
   * `data === null` deletes the slot. Providing this callback makes the local
   * view editable (create from MIDI, edit, move, delete, undo).
   */
  onSaveLocalPattern?: (name: string, data: Uint8Array | null) => void;
  /** iPad: render Bounce / MULTIPAD locally, without the machine. */
  onRenderLocal?: (
    pattern: Mk2Pattern,
    mode: 'bounce' | 'multipad',
    tempo: number
  ) => Promise<boolean>;
}

const LANE_HEIGHT = 20;

interface PatternHistoryEntry {
  before: Mk2Pattern[];
  slots: number[];
  label: string;
}

type PatternOp = { slot: number; mode: 'write' | 'delete'; bytes?: Uint8Array };

const slotFileName = (slot: number) => `PTN${String(slot).padStart(5, '0')}.BIN`;

/**
 * Patterns tab of the MK2 module: bank slots on the left, details and the note
 * timeline on the right. Read-only: the pattern files come from the project
 * already pulled in LIVE, and only MIDI export writes anything (to the disk).
 */
export const Mk2PatternsView: React.FC<Mk2PatternsViewProps> = ({
  isLightMode = false,
  currentBank,
  projectIndex,
  bankTempos,
  projectName,
  projectTempo,
  onBackToPads,
  onPlayPad,
  onPlayPatternNote,
  onStopPad,
  onPreparePlayback,
  liveMode,
  machineAvailable = true,
  onWarmPlayback,
  hasSample,
  padGate,
  onRefreshProject,
  onReloadPadSettings,
  onNotify,
  machinePlaying = false,
  padLoop,
  localPatterns = null,
  onSaveLocalPattern,
  onRenderLocal,
}) => {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cached, setCached] = useState(false);
  const [patterns, setPatterns] = useState<Mk2Pattern[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  // Mirror the pattern selected in the app to the MK2 with a MIDI Program
  // Change. Off by default for the initial selection (opening the view must
  // not change the machine); armed when the user clicks a slot.
  const [autoSelectOnMk2, setAutoSelectOnMk2] = useState(() => {
    try {
      return window.localStorage.getItem('spa.patterns.autoSelectMk2') !== '0';
    } catch {
      return true;
    }
  });
  const autoArmedRef = useRef(false);
  const autoSentSlotRef = useRef<number | null>(null);
  const autoWarnedRef = useRef(false);
  // Result of the last Program Change sent to the machine (LIVE only).
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [sendOk, setSendOk] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  // Touch drag-and-drop: HTML5 DnD is unreliable on iPad (works vertically,
  // not horizontally). A long press starts a drag handled with pointers.
  const touchDragRef = useRef<{
    source: number;
    startX: number;
    startY: number;
    timer: number | null;
    active: boolean;
  } | null>(null);
  const touchDragConsumedRef = useRef(false);
  const [touchDragSlot, setTouchDragSlot] = useState<number | null>(null);
  const [history, setHistory] = useState<PatternHistoryEntry[]>([]);
  const [patternBusy, setPatternBusy] = useState(false);
  const patternBusyRef = useRef(false);
  const [dragSlot, setDragSlot] = useState<number | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const [dropFile, setDropFile] = useState<File | null>(null);
  const [pendingImportSlot, setPendingImportSlot] = useState<number | null>(null);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [padsBusy, setPadsBusy] = useState(false);
  // The machine can play patterns at the project tempo or the bank tempo
  // (TEMPO SEL). Let the user match the machine without changing the data.
  const [tempoSource, setTempoSource] = useState<'bank' | 'project'>('bank');
  // Solo one lane in the Patterns preview: useful to check a kick or a loop
  // against the machine without the rest of the mix masking it.
  const [soloLane, setSoloLane] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const bridge = window.spArchitectMk2;
    setLoading(true);
    setError(null);
    if (localPatterns) {
      const parsed: Mk2Pattern[] = [];
      for (const file of localPatterns) {
        const slot = patternSlotFromName(file.name);
        if (!slot) continue;
        const pattern = parseMk2Pattern(file.data, slot);
        if (pattern) parsed.push(pattern);
      }
      parsed.sort((a, b) => a.slot - b.slot);
      setPatterns(parsed);
      setCached(true);
      setLoading(false);
      setError(null);
      return () => {
        alive = false;
      };
    }
    if (projectIndex < 1 || !bridge?.projectExtras) {
      setPatterns([]);
      setCached(false);
      setLoading(false);
      return () => {
        alive = false;
      };
    }
    void bridge
      .projectExtras(projectIndex)
      .then((res) => {
        if (!alive) return;
        if (!res.ok) {
          setError(res.message || t('patterns.failed'));
          return;
        }
        setCached(!!res.cached);
        const parsed: Mk2Pattern[] = [];
        for (const file of res.patterns || []) {
          const slot = patternSlotFromName(file.name);
          if (!slot) continue;
          const pattern = parseMk2Pattern(new Uint8Array(file.data), slot);
          if (pattern) parsed.push(pattern);
        }
        parsed.sort((a, b) => a.slot - b.slot);
        setPatterns(parsed);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [projectIndex, t, localPatterns]);

  const bankIndex = ALL_BANK_IDS.indexOf(currentBank);
  const bySlot = useMemo(() => {
    const map = new Map<number, Mk2Pattern>();
    for (const pattern of patterns) map.set(pattern.slot, pattern);
    return map;
  }, [patterns]);

  const bankSlots = useMemo(() => {
    const start = Math.max(0, bankIndex) * 16;
    return Array.from({ length: 16 }, (_, index) => start + index + 1);
  }, [bankIndex]);

  // Keep a sensible selection: first pattern with notes of this bank.
  useEffect(() => {
    setSendNotice(null);
    setDeleteArmed(false);
    const inBank = bankSlots.filter((slot) => (bySlot.get(slot)?.notes.length ?? 0) > 0);
    setSelectedSlot((prev) => {
      if (prev && bankSlots.includes(prev) && (bySlot.get(prev)?.notes.length ?? 0) > 0) return prev;
      return inBank[0] ?? null;
    });
  }, [bankSlots, bySlot]);

  const selected = selectedSlot ? bySlot.get(selectedSlot) ?? null : null;

  const tempoFor = (pattern: Mk2Pattern): number => {
    if (tempoSource === 'project' && projectTempo && projectTempo > 0) {
      return projectTempo;
    }
    const tempo = bankTempos[Math.floor((pattern.slot - 1) / 16)];
    return Number.isFinite(tempo) && tempo > 0 ? tempo : 120;
  };

  const exportOne = () => {
    if (!selected) return;
    const bytes = buildPatternMidi(selected, tempoFor(selected));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const tag = projectName ? projectName.replace(/[^\w.-]+/g, '_') : undefined;
    downloadBlob(new Blob([buffer], { type: 'audio/midi' }), patternMidiFileName(selected, tag));
  };

  /** Read-only when the patterns come from a local import (no machine). */
  const requireMachine = (): boolean => {
    if (!localPatterns) return true;
    // A local project is editable when the app owns the storage (iPad).
    if (onSaveLocalPattern) return true;
    onNotify?.(t('patterns.localOnly'), 'info');
    return false;
  };

  const exportAll = async () => {
    if (!requireMachine()) return;
    const playable = patterns.filter((pattern) => pattern.notes.length > 0);
    if (playable.length === 0) return;
    const zip = new JSZip();
    for (const pattern of playable) {
      zip.file(patternMidiFileName(pattern), buildPatternMidi(pattern, tempoFor(pattern)));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const tag = projectName
      ? projectName.replace(/[^\w.-]+/g, '_')
      : `PROJECT_${String(projectIndex).padStart(2, '0')}`;
    downloadBlob(blob, `${tag}_PATTERNS.zip`);
  };

  // Drive the machine's pattern from the app: Program Change, channel = bank,
  // program = slot in the bank. The device sends nothing back, so the notice
  // only says what was sent.
  const sendPatternToMk2 = () => {
    if (!selected) return;
    if (!liveMode || !machineAvailable) {
      setSendOk(false);
      setSendNotice(t('patterns.sendNeedLive'));
      return;
    }
    const bank = Math.floor((selected.slot - 1) / 16);
    const program = (selected.slot - 1) % 16;
    const ok = midiEngine.sendProgramChange(bank, program);
    setSendOk(ok);
    setSendNotice(
      ok
        ? t('patterns.sentToMk2', {
            label: selected.label,
            channel: bank + 1,
            program: program + 1,
          })
        : t('patterns.sendNoMidi')
    );
  };

  useEffect(() => {
    if (!machineAvailable || !autoSelectOnMk2 || !liveMode || !selected || machinePlaying) return;
    if (!autoArmedRef.current || autoSentSlotRef.current === selected.slot) return;
    const timer = window.setTimeout(() => {
      const bank = Math.floor((selected.slot - 1) / 16);
      const program = (selected.slot - 1) % 16;
      const ok = midiEngine.sendProgramChange(bank, program);
      if (ok) {
        autoSentSlotRef.current = selected.slot;
        autoWarnedRef.current = false;
      } else if (!autoWarnedRef.current) {
        autoWarnedRef.current = true;
        onNotify?.(t('patterns.autoSelectNoMidi'), 'warn');
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    machineAvailable,
    autoSelectOnMk2,
    liveMode,
    selected,
    selectedSlot,
    machinePlaying,
    onNotify,
    t,
  ]);

  const importFirstEmpty = bankSlots.find((slot) => (bySlot.get(slot)?.notes.length ?? 0) === 0);

  const pushHistory = (before: Mk2Pattern[], slots: number[], label: string) => {
    setHistory((prev) => [...prev.slice(-19), { before, slots, label }]);
  };

  // Apply writes/deletes to the local project copy and, in LIVE, to the MK2.
  // The last operation triggers the project reload so a swap is picked up once.
  const applyPatternOps = async (ops: PatternOp[]): Promise<boolean> => {
    if (!requireMachine()) return false;
    // iPad: the project lives in the app; write the slots straight into it.
    if (onSaveLocalPattern) {
      for (const op of ops) {
        onSaveLocalPattern(
          slotFileName(op.slot),
          op.mode === 'write' ? op.bytes ?? null : null
        );
      }
      return true;
    }
    if (patternBusyRef.current) return false;
    const bridge = window.spArchitectMk2;
    patternBusyRef.current = true;
    setPatternBusy(true);
    setSendNotice(t('patterns.working'));
    try {
      const last = ops.length - 1;
      for (let i = 0; i < ops.length; i += 1) {
        const op = ops[i];
        const name = slotFileName(op.slot);
        const isLast = i === last;
        if (op.mode === 'write' && op.bytes) {
          if (bridge?.savePattern) {
            const cached = await bridge.savePattern(projectIndex, name, op.bytes);
            if (!cached.ok && cached.reason !== 'no-cache') {
              throw new Error(cached.message || t('patterns.writeFailed'));
            }
          }
          if (liveMode && bridge?.writeProjectFile) {
            const written = await bridge.writeProjectFile({
              project: projectIndex,
              folder: 'PTN',
              name,
              bytes: op.bytes,
              reload: isLast,
            });
            if (!written.ok && written.reason !== 'not-connected') {
              throw new Error(written.message || t('patterns.writeFailed'));
            }
          }
        } else if (op.mode === 'delete') {
          if (bridge?.deletePatternCache) {
            const cached = await bridge.deletePatternCache(projectIndex, name);
            if (!cached.ok && cached.reason !== 'no-cache') {
              throw new Error(cached.message || t('patterns.deleteFailed'));
            }
          }
          if (liveMode && bridge?.deleteProjectFile) {
            const deleted = await bridge.deleteProjectFile({
              project: projectIndex,
              folder: 'PTN',
              name,
              reload: isLast,
            });
            if (!deleted.ok && deleted.reason !== 'not-connected') {
              throw new Error(deleted.message || t('patterns.deleteFailed'));
            }
          }
        }
      }
      return true;
    } catch (err) {
      setSendNotice(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      patternBusyRef.current = false;
      setPatternBusy(false);
    }
  };

  const restoreOpsFor = (entry: PatternHistoryEntry): PatternOp[] => {
    const ops: PatternOp[] = [];
    for (const slot of entry.slots) {
      const before = entry.before.find((pattern) => pattern.slot === slot);
      if (before?.raw) ops.push({ slot, mode: 'write', bytes: before.raw });
      else ops.push({ slot, mode: 'delete' });
    }
    return ops;
  };

  const moveOrSwapPatterns = async (sourceSlot: number, targetSlot: number) => {
    if (!requireMachine()) return;
    if (sourceSlot === targetSlot || patternBusyRef.current) return;
    const source = bySlot.get(sourceSlot);
    if (!source?.raw) return;
    const target = bySlot.get(targetSlot);
    if (target && !target.raw) return;
    const before = patterns;
    const slots = [sourceSlot, targetSlot];
    const ops: PatternOp[] = [];
    let next: Mk2Pattern[];
    let label: string;

    if (!target) {
      ops.push({ slot: targetSlot, mode: 'write', bytes: source.raw });
      ops.push({ slot: sourceSlot, mode: 'delete' });
      next = [
        ...patterns.filter((pattern) => pattern.slot !== sourceSlot),
        {
          ...source,
          slot: targetSlot,
          name: slotFileName(targetSlot),
          label: patternLabel(targetSlot),
        },
      ];
      label = t('patterns.moved', {
        from: patternLabel(sourceSlot),
        to: patternLabel(targetSlot),
      });
    } else {
      // Target first, so a failure leaves the source intact in memory.
      ops.push({ slot: sourceSlot, mode: 'write', bytes: target.raw });
      ops.push({ slot: targetSlot, mode: 'write', bytes: source.raw });
      next = patterns.map((pattern) => {
        if (pattern.slot === sourceSlot) {
          return {
            ...target,
            slot: sourceSlot,
            name: slotFileName(sourceSlot),
            label: patternLabel(sourceSlot),
          };
        }
        if (pattern.slot === targetSlot) {
          return {
            ...source,
            slot: targetSlot,
            name: slotFileName(targetSlot),
            label: patternLabel(targetSlot),
          };
        }
        return pattern;
      });
      label = t('patterns.swapped', {
        a: patternLabel(sourceSlot),
        b: patternLabel(targetSlot),
      });
    }

    next.sort((a, b) => a.slot - b.slot);
    pushHistory(before, slots, label);
    const ok = await applyPatternOps(ops);
    if (!ok) return;
    setPatterns(next);
    setSelectedSlot(targetSlot);
    setSendNotice(label);
  };

  const deleteSelectedPattern = async () => {
    if (!requireMachine()) return;
    if (!selected?.raw || patternBusyRef.current) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    const before = patterns;
    const slot = selected.slot;
    const label = t('patterns.deleted', { label: selected.label });
    setDeleteArmed(false);
    pushHistory(before, [slot], label);
    const ok = await applyPatternOps([{ slot, mode: 'delete' }]);
    if (!ok) return;
    setPatterns(patterns.filter((pattern) => pattern.slot !== slot));
    setSelectedSlot(null);
    setSendNotice(label);
  };

  const undoPatternChange = async () => {
    if (!requireMachine()) return;
    const entry = history[history.length - 1];
    if (!entry || patternBusyRef.current) return;
    const ok = await applyPatternOps(restoreOpsFor(entry));
    if (!ok) return;
    setPatterns(entry.before);
    setHistory((prev) => prev.slice(0, -1));
    setSelectedSlot(entry.slots[0] ?? null);
    setSendNotice(t('patterns.undone'));
  };

  const importMidiFileToSlot = async (file: File, slot: number) => {
    if (patternBusyRef.current) return;
    if (file.size > 5 * 1024 * 1024) {
      setSendNotice(t('patterns.importTooLarge'));
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseMidiFile(bytes);
      const plan = planMk2MidiImport(parsed, { bank: Math.max(0, bankIndex), mapping: 'mk2' });
      if (!plan) {
        setSendNotice(t('patterns.importFailed'));
        return;
      }
      const patternBytes = buildMk2PatternFile(plan);
      const result = await handleMidiImport({
        slot,
        name: slotFileName(slot),
        bytes: patternBytes,
      });
      if (!result.ok) {
        setSendNotice(result.message || t('patterns.importFailed'));
      }
    } catch (err) {
      setSendNotice(
        `${t('patterns.importFailed')}${err instanceof Error ? `: ${err.message}` : ''}`
      );
    }
  };

  const onSlotDrop = (event: React.DragEvent, slot: number) => {
    event.preventDefault();
    event.stopPropagation();
    const raw = event.dataTransfer.getData('application/spa-pattern');
    if (raw) {
      const source = Number(raw);
      if (Number.isInteger(source) && source !== slot) {
        void moveOrSwapPatterns(source, slot);
      }
    } else {
      const file = event.dataTransfer.files?.[0];
      if (file && /\.(mid|midi)$/i.test(file.name)) {
        const target = bySlot.get(slot);
        const empty = !target || target.notes.length === 0;
        if (empty) {
          void importMidiFileToSlot(file, slot);
        } else {
          // Occupied slot: keep the import window so the overwrite warning is shown.
          setPendingImportSlot(slot);
          setDropFile(file);
          setImportOpen(true);
        }
      } else {
        setSendNotice(t('patterns.dropMidiOnly'));
      }
    }
    setDragSlot(null);
    setDropSlot(null);
  };

  // Write the pattern to the local project copy (so the view and the exports
  // follow), then to the machine when LIVE. The machine write is the same F-5
  // path as the screens: previous file kept, project reloaded.
  const handleMidiImport = async (
    request: Mk2MidiImportRequest,
    reason: 'import' | 'save' = 'import'
  ): Promise<Mk2MidiImportResult> => {
    const bridge = window.spArchitectMk2;
    const before = patterns;
    const parsedPattern = parseMk2Pattern(request.bytes, request.slot);
    const label = patternLabel(request.slot);
    if (!parsedPattern) {
      return { ok: false, sent: false, label, message: t('patterns.importFailed') };
    }
    let sent = false;
    let message: string | undefined;
    if (onSaveLocalPattern) {
      onSaveLocalPattern(request.name, request.bytes);
    }
    if (bridge?.savePattern) {
      const cached = await bridge.savePattern(projectIndex, request.name, request.bytes);
      if (!cached.ok && cached.reason !== 'no-cache') {
        message = cached.message;
      }
    }
    if (liveMode && bridge?.writeProjectFile) {
      const written = await bridge.writeProjectFile({
        project: projectIndex,
        folder: 'PTN',
        name: request.name,
        bytes: request.bytes,
      });
      if (written.ok) {
        sent = true;
        // Read the file back: a reload can silently leave the previous pattern
        // on the machine, and the app would then show a pattern the MK2 does
        // not have.
        if (bridge.readProjectFile) {
          try {
            const readBack = await bridge.readProjectFile({
              project: projectIndex,
              folder: 'PTN',
              name: request.name,
            });
            if (!readBack.ok) {
              message = readBack.message || t('patterns.verifyFailed');
            } else if (
              !readBack.data ||
              readBack.data.length !== request.bytes.length ||
              readBack.data.some((byte, index) => byte !== request.bytes[index])
            ) {
              message = t('patterns.verifyMismatch');
            }
          } catch (err) {
            message = err instanceof Error ? err.message : t('patterns.verifyFailed');
          }
        }
      } else if (written.reason !== 'not-connected') {
        message = written.message || t('patterns.importFailed');
      }
    }
    pushHistory(
      before,
      [request.slot],
      reason === 'save' ? t('editor.saved', { label }) : t('patterns.imported', { label })
    );
    setPatterns((prev) =>
      [...prev.filter((pattern) => pattern.slot !== request.slot), parsedPattern].sort(
        (a, b) => a.slot - b.slot
      )
    );
    setSelectedSlot(request.slot);
    setPendingImportSlot(null);
    const successNotice =
      reason === 'save'
        ? t('editor.saved', { label })
        : t('patterns.imported', { label });
    setSendNotice(message ? `${successNotice} — ${message}` : successNotice);
    return { ok: true, sent, label, message };
  };

  const card = isLightMode ? 'bg-white border-zinc-300' : 'bg-[#171a1e] border-[#2c3038]';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const chip = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-700'
    : 'bg-[#22262b] border-[#343941] text-neutral-300';

  // ---- Host-side playback -------------------------------------------------
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopPattern, setLoopPattern] = useState(false);
  const [bounce, setBounce] = useState<{
    status: 'idle' | 'running' | 'done' | 'error';
    mode: 'bounce' | 'multipad';
    percent: number;
    message?: string;
    detail?: string;
    pad?: string;
  }>({ status: 'idle', mode: 'bounce', percent: 0 });
  const auditionTimersRef = useRef<number[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const timersRef = useRef<number[]>([]);
  const rafRef = useRef<number | null>(null);
  const padsRef = useRef<Set<string>>(new Set());
  const loopRef = useRef(loopPattern);
  loopRef.current = loopPattern;
  const startPlaybackRef = useRef<() => void>(() => {});
  const onPlayRef = useRef(onPlayPatternNote);
  const onAuditionRef = useRef(onPlayPad);
  const onStopRef = useRef(onStopPad);
  const onPrepareRef = useRef(onPreparePlayback);
  const onWarmRef = useRef(onWarmPlayback);
  onPlayRef.current = onPlayPatternNote;
  onAuditionRef.current = onPlayPad;
  onStopRef.current = onStopPad;
  onPrepareRef.current = onPreparePlayback;
  onWarmRef.current = onWarmPlayback;

  const schedRef = useRef({
    notes: [] as Mk2PatternNote[],
    index: 0,
    base: 0,
    totalMs: 1,
    msPerTick: 1,
    ticker: null as number | null,
    stopAt: null as number | null,
  });
  const playingRef = useRef(false);

  const stopPlayback = useCallback(() => {
    playingRef.current = false;
    const sched = schedRef.current;
    if (sched.ticker !== null) {
      window.clearInterval(sched.ticker);
      sched.ticker = null;
    }
    if (sched.stopAt !== null) {
      window.clearTimeout(sched.stopAt);
      sched.stopAt = null;
    }
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const key of padsRef.current) {
      const [bank, pad] = key.split(':').map(Number);
      onStopRef.current(bank, pad);
    }
    padsRef.current.clear();
    setIsPlaying(false);
    setPlayhead(0);
  }, []);

  // The machine is the transport master. If its pattern starts while the app
  // is playing, stop the app scheduler so notes are not doubled/phase-cancelled.
  useEffect(() => {
    if (machinePlaying) stopPlayback();
  }, [machinePlaying, stopPlayback]);

  // Look-ahead scheduler: notes are queued up to ~220 ms before they are due,
  // and the next loop iteration is queued before the current one ends. That is
  // what makes the loop seamless instead of restarting after the last frame.
  const pump = useCallback(() => {
    const sched = schedRef.current;
    const horizon = performance.now() + 220;
    for (;;) {
      if (sched.index >= sched.notes.length) {
        if (loopRef.current) {
          sched.index = 0;
          sched.base += sched.totalMs;
          continue;
        }
        if (sched.stopAt === null) {
          sched.stopAt = window.setTimeout(
            () => stopPlayback(),
            Math.max(0, sched.base + sched.totalMs - performance.now())
          );
        }
        if (sched.ticker !== null) {
          window.clearInterval(sched.ticker);
          sched.ticker = null;
        }
        return;
      }
      const note = sched.notes[sched.index];
      const at = sched.base + note.tick * sched.msPerTick;
      if (at > horizon) return;
      sched.index += 1;
      const key = `${note.bank}:${note.pad}`;
      // A LOOP pad whose note is at the top of the pattern keeps running on
      // the machine; restarting it every cycle resets the loop's internal
      // kicks (J11 is 5.68 s for a 5.33 s pattern). Only the first cycle starts
      // it; later cycles leave it alone.
      if (note.tick === 0 && padLoop?.(note.bank, note.pad) && padsRef.current.has(key)) {
        continue;
      }
      const startDelay = Math.max(0, at - performance.now());
      timersRef.current.push(
        window.setTimeout(() => {
          padsRef.current.add(key);
          onPlayRef.current(note.bank, note.pad, note.velocity / 127);
        }, startDelay)
      );
      // Pattern note length is the sequencer note-off: the machine cuts the
      // sample at tick + gate, even when the pad's GATE flag is off. Only a
      // LOOP pad without GATE (J11) keeps ringing across the step. SparkyMK2
      // documents this length in `docs/re/04-patterns.md` and exports it as
      // note-off at t + gate. Without this cut, a long kick masks the next one
      // and the pattern sounds shifted.
      const loopPad = padLoop?.(note.bank, note.pad) ?? false;
      const stopAtGate = padGate(note.bank, note.pad) || !loopPad;
      if (stopAtGate) {
        const endAt = at + Math.max(1, note.gate) * sched.msPerTick;
        const stopDelay = Math.max(startDelay + 20, endAt - performance.now());
        timersRef.current.push(
          window.setTimeout(() => {
            onStopRef.current(note.bank, note.pad);
            padsRef.current.delete(key);
          }, stopDelay)
        );
      }
    }
  }, [stopPlayback, padGate, padLoop]);

  const pumpRef = useRef(pump);
  pumpRef.current = pump;

  const startPlayback = useCallback(async () => {
    if (!selected || preparing || !liveMode) return;
    if (machinePlaying) {
      onNotify?.(t('patterns.machineMaster'), 'info');
      return;
    }
    stopPlayback();
    // Decode first: triggering ten lazy MK2 samples at once crackled.
    const playableNotes = soloLane
      ? selected.notes.filter((note) => `${note.bank}:${note.pad}` === soloLane)
      : selected.notes;
    const targets: { bank: number; pad: number }[] = [];
    const seen = new Set<string>();
    for (const note of playableNotes) {
      const key = `${note.bank}:${note.pad}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ bank: note.bank, pad: note.pad });
    }
    setPreparing(true);
    try {
      await onPrepareRef.current(targets);
    } catch {
      /* play with whatever is decoded */
    } finally {
      setPreparing(false);
    }
    const tempo = tempoFor(selected);
    const msPerTick = 60000 / Math.max(20, tempo) / 480;
    const LEAD_MS = 60;
    const totalMs = Math.max(1, selected.ticks) * msPerTick;
    // The machine has a finite polyphony; starting every overlapping note of a
    // dense pattern at once is what made the mix sound rough.
    const MAX_VOICES = 12;
    const activeVoices: number[] = [];
    const notesToPlay: Mk2PatternNote[] = [];
    const lengthTicks = Math.max(1, selected.ticks);
    for (const note of [...playableNotes]
      .filter((note) => note.tick < lengthTicks)
      .sort((a, b) => a.tick - b.tick)) {
      for (let i = activeVoices.length - 1; i >= 0; i--) {
        if (activeVoices[i] <= note.tick) activeVoices.splice(i, 1);
      }
      if (activeVoices.length >= MAX_VOICES) continue;
      activeVoices.push(note.tick + Math.max(1, note.gate));
      notesToPlay.push(note);
    }
    const sched = schedRef.current;
    sched.notes = notesToPlay;
    sched.index = 0;
    sched.msPerTick = msPerTick;
    sched.totalMs = totalMs;
    sched.base = performance.now() + LEAD_MS;
    sched.stopAt = null;
    if (sched.ticker !== null) window.clearInterval(sched.ticker);
    sched.ticker = window.setInterval(() => pumpRef.current(), 25);
    pumpRef.current();
    playingRef.current = true;
    setIsPlaying(true);
    const frame = () => {
      if (!playingRef.current) return;
      const elapsed = performance.now() - sched.base;
      const ratio = loopRef.current
        ? (((elapsed % sched.totalMs) + sched.totalMs) % sched.totalMs) / sched.totalMs
        : Math.min(1, Math.max(0, elapsed / sched.totalMs));
      setPlayhead(ratio);
      rafRef.current = requestAnimationFrame(frame);
    };
    rafRef.current = requestAnimationFrame(frame);
  }, [selected, stopPlayback, preparing, liveMode, machinePlaying, onNotify, t, soloLane]);

  const refreshPatternsFromMk2 = async () => {
    if (!requireMachine()) return;
    const bridge = window.spArchitectMk2;
    if (!bridge?.readProjectPatterns || projectIndex < 1 || refreshing) return;
    stopPlayback();
    setRefreshing(true);
    setSendNotice(null);
    setSendOk(false);
    try {
      const res = await bridge.readProjectPatterns(projectIndex, bankIndex);
      if (!res.ok) {
        const message = res.message || t('patterns.refreshFailed');
        setSendOk(false);
        setSendNotice(message);
        onNotify?.(message, 'warn');
        return;
      }
      const parsed: Mk2Pattern[] = [];
      for (const file of res.patterns || []) {
        const slot = patternSlotFromName(file.name);
        if (!slot) continue;
        const pattern = parseMk2Pattern(new Uint8Array(file.data), slot);
        if (pattern) parsed.push(pattern);
      }
      parsed.sort((a, b) => a.slot - b.slot);
      // Refresh only the visible bank; keep the other banks from the cache.
      setPatterns((prev) =>
        [...prev.filter((pattern) => Math.floor((pattern.slot - 1) / 16) !== bankIndex), ...parsed].sort(
          (a, b) => a.slot - b.slot
        )
      );
      setCached(true);
      setSelectedSlot((prev) =>
        prev && parsed.some((pattern) => pattern.slot === prev)
          ? prev
          : parsed[0]?.slot ?? null
      );
      const message = t('patterns.refreshed', { count: parsed.length });
      setSendOk(true);
      setSendNotice(message);
      onNotify?.(message, 'success');
      // Keep the local cache in sync for the next cached load.
      for (const file of res.patterns || []) {
        try {
          await bridge.savePattern(projectIndex, file.name, new Uint8Array(file.data));
        } catch {
          /* cache update is best-effort */
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : t('patterns.refreshFailed');
      setSendNotice(message);
      onNotify?.(message, 'warn');
    } finally {
      setRefreshing(false);
    }
  };

  const reloadPadSettings = async () => {
    if (!onReloadPadSettings || padsBusy) return;
    stopPlayback();
    setPadsBusy(true);
    try {
      await onReloadPadSettings();
    } finally {
      setPadsBusy(false);
    }
  };

  // Decode the selected pattern's samples in the background (no stop, no sound).
  useEffect(() => {
    if (!selected || !liveMode) return;
    const targets: { bank: number; pad: number }[] = [];
    const seen = new Set<string>();
    for (const note of selected.notes) {
      const key = `${note.bank}:${note.pad}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ bank: note.bank, pad: note.pad });
    }
    const timer = window.setTimeout(() => void onWarmRef.current(targets), 250);
    return () => window.clearTimeout(timer);
  }, [selected, liveMode]);

  startPlaybackRef.current = () => void startPlayback();

  // Toggling solo while the pattern is playing must be heard immediately:
  // restart the preview with the new lane filter.
  const soloRef = useRef(soloLane);
  useEffect(() => {
    if (soloRef.current === soloLane) return;
    soloRef.current = soloLane;
    if (isPlaying) {
      stopPlayback();
      window.setTimeout(() => startPlaybackRef.current(), 50);
    }
  }, [soloLane, isPlaying, stopPlayback]);

  useEffect(() => {
    const bridge = window.spArchitectMk2;
    if (!bridge?.onRenderProgress) return;
    return bridge.onRenderProgress((progress) => {
      setBounce((prev) =>
        prev.status === 'running'
          ? {
              ...prev,
              percent: progress.percent,
              pad: progress.pad ?? prev.pad,
            }
          : prev
      );
    });
  }, []);

  const runBounce = async () => {
    if (localPatterns) {
      if (selected && onRenderLocal) await onRenderLocal(selected, 'bounce', tempoFor(selected));
      return;
    }
    if (!requireMachine()) return;
    const bridge = window.spArchitectMk2;
    if (!selected || !liveMode || !bridge?.renderBounce) return;
    const bpm = tempoFor(selected);
    const numerator =
      patternNumerator(selected.timeSignature);
    const durationMs = selected.bars * numerator * (60000 / Math.max(20, bpm));
    const tag = (projectName || `PROJECT_${String(projectIndex).padStart(2, '0')}`).replace(
      /[^\w.-]+/g,
      '_'
    );
    const fileName = `${tag}_${selected.label.replace('-', '')}_${Math.round(bpm)}BPM_BOUNCE.wav`;
    stopPlayback();
    setBounce({ status: 'running', mode: 'bounce', percent: 0 });
    try {
      const res = await bridge.renderBounce(selected.slot, fileName, durationMs);
      if (res.ok) {
        const i = res.info;
        const detail = i
          ? `${i.sampleRate} Hz · ${i.channels === 2 ? 'stereo' : 'mono'} · ${i.bits} bit · ${i.seconds}s (attendu ${i.expected}s)`
          : undefined;
        setBounce({ status: 'done', mode: 'bounce', percent: 100, message: res.path, detail });
      } else if (res.reason === 'cancelled') {
        setBounce({ status: 'idle', mode: 'bounce', percent: 0 });
      } else {
        setBounce({
          status: 'error',
          mode: 'bounce',
          percent: 0,
          message: res.message || res.reason || 'failed',
        });
      }
    } catch (err) {
      setBounce({
        status: 'error',
        mode: 'bounce',
        percent: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const runMultipad = async () => {
    if (localPatterns) {
      if (selected && onRenderLocal) await onRenderLocal(selected, 'multipad', tempoFor(selected));
      return;
    }
    if (!requireMachine()) return;
    const bridge = window.spArchitectMk2;
    if (!selected || !liveMode || !bridge?.renderMultipad) return;
    const bpm = tempoFor(selected);
    const numerator =
      patternNumerator(selected.timeSignature);
    const durationMs = selected.bars * numerator * (60000 / Math.max(20, bpm));
    const tag = (projectName || `PROJECT_${String(projectIndex).padStart(2, '0')}`).replace(
      /[^\w.-]+/g,
      '_'
    );
    stopPlayback();
    setBounce({ status: 'running', mode: 'multipad', percent: 0 });
    try {
      const res = await bridge.renderMultipad(selected.slot, `${tag}_PTN_${selected.label}`, durationMs);
      if (res.ok) {
        setBounce({
          status: 'done',
          mode: 'multipad',
          percent: 100,
          message: t('patterns.multipadDone', { count: res.count ?? 0, path: res.dir ?? '' }),
        });
      } else if (res.reason === 'cancelled') {
        setBounce({ status: 'idle', mode: 'multipad', percent: 0 });
      } else {
        setBounce({
          status: 'error',
          mode: 'multipad',
          percent: 0,
          message: res.message || res.reason || 'failed',
        });
      }
    } catch (err) {
      setBounce({
        status: 'error',
        mode: 'multipad',
        percent: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  // Stop when the selection changes or the view unmounts.
  useEffect(() => stopPlayback, [stopPlayback]);
  useEffect(
    () => () => {
      for (const timer of auditionTimersRef.current) window.clearTimeout(timer);
      auditionTimersRef.current = [];
    },
    []
  );
  useEffect(() => {
    stopPlayback();
  }, [selectedSlot, currentBank, stopPlayback]);

  // Space plays/stops; the app's global pad shortcuts are disabled while this
  // view is open (see App.tsx).
  const toggleRef = useRef<() => void>(() => {});
  toggleRef.current = () => (isPlaying ? stopPlayback() : void startPlayback());
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      toggleRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const auditionPad = (bank: number, pad: number) => {
    stopPlayback();
    onPlayRef.current(bank, pad);
    const timer = window.setTimeout(() => onStopRef.current(bank, pad), 1500);
    auditionTimersRef.current.push(timer);
  };

  const exportBank = async () => {
    const inBank = patterns.filter(
      (pattern) => Math.floor((pattern.slot - 1) / 16) === bankIndex && pattern.notes.length > 0
    );
    if (inBank.length === 0) return;
    const zip = new JSZip();
    for (const pattern of inBank) {
      zip.file(patternMidiFileName(pattern), buildPatternMidi(pattern, tempoFor(pattern)));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const tag = projectName ? projectName.replace(/[^\w.-]+/g, '_') : `PROJECT_${String(projectIndex).padStart(2, '0')}`;
    downloadBlob(blob, `${tag}_${currentBank}_PATTERNS.zip`);
  };

  // Arrow keys move between slots of the bank (4x4 grid).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step =
        event.key === 'ArrowLeft' ? -1
        : event.key === 'ArrowRight' ? 1
        : event.key === 'ArrowUp' ? -4
        : event.key === 'ArrowDown' ? 4
        : 0;
      if (!step) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      const filled = bankSlots.filter((slot) => (bySlot.get(slot)?.notes.length ?? 0) > 0);
      if (filled.length === 0) return;
      const current = selectedSlot ?? filled[0];
      const index = bankSlots.indexOf(current);
      let next = current;
      for (let i = index + step; i >= 0 && i < bankSlots.length; i += step) {
        if ((bySlot.get(bankSlots[i])?.notes.length ?? 0) > 0) {
          next = bankSlots[i];
          break;
        }
      }
      if (next !== current) {
        stopPlayback();
        setSelectedSlot(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bankSlots, bySlot, selectedSlot, stopPlayback]);

  const roll = useMemo(() => {
    if (!selected) return null;
    const total = Math.max(1, selected.ticks || selected.bars * 1920);
    const lanes = new Map<string, { bank: number; pad: number; label: string }>();
    for (const note of selected.notes) {
      const key = `${note.bank}-${note.pad}`;
      if (!lanes.has(key)) {
        lanes.set(key, {
          bank: note.bank,
          pad: note.pad,
          label: `${'ABCDEFGHIJ'[note.bank]}${note.pad}`,
        });
      }
    }
    const ordered = [...lanes.values()].sort((a, b) => a.bank - b.bank || a.pad - b.pad);
    const bars = Math.max(1, selected.bars);
    return { total, lanes: ordered, bars };
  }, [selected]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 p-2">
      <div className="flex items-center justify-between gap-2 max-sm:flex-wrap max-sm:gap-1">
        <div className="flex items-baseline gap-2 min-w-0 max-sm:w-full">
          <h2 className="font-['Chakra_Petch',_sans-serif] font-bold text-sm tracking-wide max-sm:text-xs whitespace-nowrap">
            {t('patterns.title')}
          </h2>
          <span className={`text-[11px] font-mono truncate max-sm:hidden ${muted}`}>
            {projectName || (projectIndex > 0 ? `PROJECT_${String(projectIndex).padStart(2, '0')}` : '')}
          </span>
        </div>
        <div className="flex items-center gap-1.5 max-sm:w-full max-sm:justify-between max-sm:gap-1">
          {onRefreshProject && machineAvailable && (
            <button
              type="button"
              onClick={onRefreshProject}
              disabled={!machineAvailable || projectIndex < 1}
              title={t('patterns.refreshProjectHint')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                !machineAvailable || projectIndex < 1
                  ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                  : isLightMode
                    ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                    : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
              }`}
            >
              <RefreshCw className="w-3 h-3" />
              {t('patterns.refreshProject')}
            </button>
          )}
          {machineAvailable && (
          <button
            type="button"
            onClick={() => void refreshPatternsFromMk2()}
            disabled={!machineAvailable || projectIndex < 1 || refreshing}
            title={t('patterns.refreshHint')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
              !machineAvailable || projectIndex < 1 || refreshing
                ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
            }`}
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            {t('patterns.refresh')}
          </button>
          )}
          {onReloadPadSettings && machineAvailable && (
            <button
              type="button"
              onClick={() => void reloadPadSettings()}
              disabled={!machineAvailable || projectIndex < 1 || padsBusy}
              title={t('patterns.reloadPadsHint')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                !machineAvailable || projectIndex < 1 || padsBusy
                  ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                  : isLightMode
                    ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                    : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
              }`}
            >
              <SlidersHorizontal className={`w-3 h-3 ${padsBusy ? 'animate-pulse' : ''}`} />
              {t('patterns.reloadPads')}
            </button>
          )}
          <button
            type="button"
            data-testid="patterns-undo-header"
            onClick={() => void undoPatternChange()}
            disabled={projectIndex < 1 || !cached || history.length === 0 || patternBusy}
            title={
              history.length > 0
                ? `${t('patterns.undo')} — ${history[history.length - 1].label}`
                : t('patterns.nothingToUndo')
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
              projectIndex < 1 || !cached || history.length === 0 || patternBusy
                ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
            }`}
          >
            <Undo2 className="w-3 h-3" />
            <span className="max-sm:hidden">{t('patterns.undo')}{history.length > 0 ? ` (${history.length})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingImportSlot(null);
              setImportOpen(true);
            }}
            disabled={projectIndex < 1 || !cached}
            title={projectIndex < 1 || !cached ? t('patterns.noProject') : t('patterns.importTitle')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
              projectIndex < 1 || !cached
                ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                : isLightMode
                ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
            }`}
          >
            <FileMusic className="w-3 h-3" />
            <span className="max-sm:hidden">{t('patterns.importMidi')}</span>
          </button>
          <button
            type="button"
            onClick={() => void exportAll()}
            disabled={patterns.every((p) => p.notes.length === 0)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
              patterns.every((p) => p.notes.length === 0)
                ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                : isLightMode
                ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
            }`}
          >
            <ListMusic className="w-3 h-3" />
            <span className="max-sm:hidden">{t('patterns.exportAll')}</span>
          </button>
          <button
            type="button"
            onClick={onBackToPads}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
              isLightMode
                ? 'bg-zinc-100 border-zinc-300 text-zinc-700 hover:bg-zinc-50'
                : 'bg-[#22262b] border-[#343941] text-neutral-300 hover:bg-[#2a2f35]'
            }`}
          >
            <LayoutGrid className="w-3 h-3" />
            <span className="max-sm:hidden">{t('patterns.backToPads')}</span>
          </button>
        </div>
      </div>

      {!liveMode && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[10px] font-mono shrink-0 ${
            isLightMode
              ? 'bg-amber-50 border-amber-300 text-amber-800'
              : 'bg-amber-500/10 border-amber-500/40 text-amber-200'
          }`}
        >
          <Usb className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{t('patterns.localWarning')}</span>
        </div>
      )}

      {history.length > 0 && (
        <div
          className={`flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1 text-[10px] font-mono shrink-0 ${
            isLightMode
              ? 'bg-amber-50 border-amber-300 text-amber-800'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
          }`}
        >
          <Undo2 className="w-3 h-3 shrink-0" />
          <span className="truncate">{history[history.length - 1].label}</span>
          <button
            type="button"
            data-testid="patterns-undo-banner"
            onClick={() => void undoPatternChange()}
            disabled={patternBusy}
            className={`ml-auto rounded border px-2 py-0.5 font-bold cursor-pointer disabled:opacity-40 ${
              isLightMode
                ? 'border-amber-400 bg-white text-amber-700 hover:bg-amber-100'
                : 'border-amber-500/60 bg-black/30 text-amber-300 hover:bg-black/50'
            }`}
          >
            {t('patterns.undo')} ({history.length})
          </button>
        </div>
      )}

      {sendNotice && (
        <div
          className={`rounded-lg border px-2 py-1 text-[10px] font-mono shrink-0 ${
            sendOk
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
          }`}
        >
          {sendNotice}
        </div>
      )}

      {projectIndex < 1 ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>
          {t('patterns.noProject')}
        </div>
      ) : loading ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>
          {t('patterns.loading')}
        </div>
      ) : error ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} text-red-400`}>{error}</div>
      ) : !cached ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>
          {t('patterns.noProject')}
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[190px_1fr] gap-2">
          {/* Slots of the current bank */}
          <div className={`rounded-xl border p-1.5 overflow-y-auto ${card}`}>
            <div className="grid grid-cols-4 gap-1" style={{ touchAction: 'none' }}>
              {bankSlots.map((slot) => {
                const pattern = bySlot.get(slot);
                const empty = !pattern || pattern.notes.length === 0;
                const active = slot === selectedSlot;
                return (
                  <button
                    key={slot}
                    type="button"
                    data-slot={slot}
                    draggable={!empty && !patternBusy}
                    onContextMenu={(event) => event.preventDefault()}
                    onPointerDown={(event) => {
                      if (event.pointerType === 'mouse' || empty || patternBusy) return;
                      const source = slot;
                      touchDragConsumedRef.current = false;
                      touchDragRef.current = {
                        source,
                        startX: event.clientX,
                        startY: event.clientY,
                        timer: null,
                        active: false,
                      };
                      try {
                        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
                      } catch {
                        /* capture is best effort */
                      }
                    }}
                    onPointerMove={(event) => {
                      const drag = touchDragRef.current;
                      if (!drag) return;
                      if (!drag.active) {
                        const far =
                          Math.abs(event.clientX - drag.startX) > 6 ||
                          Math.abs(event.clientY - drag.startY) > 6;
                        if (!far) return;
                        drag.active = true;
                        setTouchDragSlot(drag.source);
                      }
                      const el = document
                        .elementFromPoint(event.clientX, event.clientY)
                        ?.closest('[data-slot]') as HTMLElement | null;
                      const target = el ? Number(el.dataset.slot) : null;
                      setDropSlot(target && target !== drag.source ? target : null);
                    }}
                    onPointerUp={(event) => {
                      const drag = touchDragRef.current;
                      touchDragRef.current = null;
                      setTouchDragSlot(null);
                      if (!drag) return;
                      if (!drag.active) return;
                      // A click follows pointerup: swallow it so the drag does
                      // not also open the slot or the MIDI import.
                      touchDragConsumedRef.current = true;
                      window.setTimeout(() => {
                        touchDragConsumedRef.current = false;
                      }, 400);
                      const el = document
                        .elementFromPoint(event.clientX, event.clientY)
                        ?.closest('[data-slot]') as HTMLElement | null;
                      const target = el ? Number(el.dataset.slot) : null;
                      setDropSlot(null);
                      if (target && target !== drag.source) {
                        void moveOrSwapPatterns(drag.source, target);
                      }
                    }}
                    onPointerCancel={() => {
                      if (touchDragRef.current?.timer != null) {
                        window.clearTimeout(touchDragRef.current.timer);
                      }
                      touchDragRef.current = null;
                      setTouchDragSlot(null);
                      setDropSlot(null);
                    }}
                    onClick={() => {
                      if (touchDragConsumedRef.current) return;
                      if (empty) {
                        setPendingImportSlot(slot);
                        setDropFile(null);
                        setImportOpen(true);
                      } else {
                        autoArmedRef.current = true;
                        setSelectedSlot(slot);
                        setDeleteArmed(false);
                      }
                    }}
                    onDragStart={(event) => {
                      if (empty) return;
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('application/spa-pattern', String(slot));
                      setDragSlot(slot);
                    }}
                    onDragEnd={() => {
                      setDragSlot(null);
                      setDropSlot(null);
                    }}
                    onDragOver={(event) => {
                      const types = event.dataTransfer.types;
                      if (types.includes('application/spa-pattern') || types.includes('Files')) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = types.includes('Files') ? 'copy' : 'move';
                        setDropSlot(slot);
                      }
                    }}
                    onDragLeave={() => setDropSlot((prev) => (prev === slot ? null : prev))}
                    onDrop={(event) => onSlotDrop(event, slot)}
                    title={`${patternLabel(slot)}${
                      empty
                        ? ` — ${t('patterns.dropHint')}`
                        : ` — ${pattern?.bars} bar(s), ${pattern?.notes.length} note(s)`
                    }`}
                    className={`rounded-lg border px-1 py-1.5 text-left transition-colors ${
                      active ? 'ring-2 ring-amber-400' : ''
                    } ${dropSlot === slot ? 'ring-2 ring-emerald-400' : ''} ${
                      dragSlot === slot || touchDragSlot === slot ? 'opacity-50' : ''
                    } ${
                      empty
                        ? isLightMode
                          ? 'border-dashed border-zinc-300 text-zinc-400 hover:bg-zinc-50 cursor-pointer'
                          : 'border-dashed border-[#33383f] text-neutral-600 hover:bg-white/[0.03] cursor-pointer'
                        : isLightMode
                        ? 'bg-amber-50 border-amber-300 text-zinc-800 hover:bg-amber-100 cursor-grab active:cursor-grabbing'
                        : 'bg-amber-500/10 border-amber-500/40 text-neutral-200 hover:bg-amber-500/20 cursor-grab active:cursor-grabbing'
                    }`}
                  >
                    <div className="text-[10px] font-mono font-bold">{patternLabel(slot).slice(-2)}</div>
                    <div className="text-[8px] font-mono opacity-70 truncate">
                      {empty ? t('patterns.emptySlot') : `${pattern?.bars}b · ${pattern?.notes.length}`}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className={`mt-1.5 text-[9px] font-mono leading-snug ${muted}`}>
              {t('patterns.manageHint')}
            </p>
          </div>

          {/* Details + timeline */}
          <div className={`rounded-xl border p-3 overflow-auto ${card}`}>
            {!selected || !roll ? (
              <div className={`text-[11px] font-mono ${muted}`}>{t('patterns.selectSlot')}</div>
            ) : (
              <>
                <div className="flex flex-wrap items-end gap-6">
                  <div>
                    <div className={`text-[9px] font-mono uppercase tracking-widest ${muted}`}>
                      {t('patterns.colSlot')}
                    </div>
                    <div className="font-['Chakra_Petch',_sans-serif] font-bold text-xl text-amber-500 leading-none">
                      {selected.label}
                    </div>
                  </div>
                  <div>
                    <div className={`text-[9px] font-mono uppercase tracking-widest ${muted}`}>
                      {t('patterns.length')}
                    </div>
                    <div className="text-sm font-mono">{t('patterns.bars', { count: selected.bars })}</div>
                  </div>
                  <div>
                    <div className={`text-[9px] font-mono uppercase tracking-widest ${muted}`}>
                      {t('patterns.time')}
                    </div>
                    <div className="text-sm font-mono">
                      {`${patternNumerator(selected.timeSignature)}/4`}
                    </div>
                  </div>
                  <div>
                    <div className={`text-[9px] font-mono uppercase tracking-widest ${muted}`}>
                      {t('patterns.bankTempo')}
                    </div>
                    <div className="text-sm font-mono">
                      {tempoFor(selected).toFixed(2)}
                      {tempoSource === 'bank' &&
                      projectTempo &&
                      Math.abs(projectTempo - tempoFor(selected)) >= 0.5 ? (
                        <span className="ml-1 text-[9px] opacity-60">
                          (projet {projectTempo.toFixed(2)})
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 inline-flex overflow-hidden rounded border text-[8px] font-mono">
                      <button
                        type="button"
                        onClick={() => setTempoSource('bank')}
                        title={t('patterns.tempoBankHint')}
                        className={`px-1.5 py-0.5 cursor-pointer ${
                          tempoSource === 'bank'
                            ? 'bg-amber-500 text-black font-bold'
                            : muted
                        }`}
                      >
                        {t('patterns.tempoBank')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTempoSource('project')}
                        title={t('patterns.tempoProjectHint')}
                        className={`px-1.5 py-0.5 border-l cursor-pointer ${
                          tempoSource === 'project'
                            ? 'bg-amber-500 text-black font-bold'
                            : `${muted} ${isLightMode ? 'border-zinc-300' : 'border-neutral-700'}`
                        }`}
                      >
                        {t('patterns.tempoProject')}
                      </button>
                    </div>
                  </div>
                  <div>
                    <div className={`text-[9px] font-mono uppercase tracking-widest ${muted}`}>
                      {t('patterns.colNotes')}
                    </div>
                    <div className="text-sm font-mono">{selected.notes.length}</div>
                  </div>
                </div>

                <div className="mt-3">
                  <div className={`text-[9px] font-mono uppercase tracking-widest mb-1 ${muted}`}>
                    {t('patterns.padsPlayed')}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {roll.lanes.map((lane) => {
                      const key = `${lane.bank}:${lane.pad}`;
                      const active = soloLane === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSoloLane(active ? null : key)}
                          title={t('patterns.soloLane')}
                          className={`px-1.5 py-0.5 rounded border text-[9px] font-mono cursor-pointer ${
                            active
                              ? 'bg-amber-500 border-amber-500 text-black font-bold'
                              : chip
                          }`}
                        >
                          {lane.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {bounce.status === 'running' && (
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[10px] font-mono mb-1">
                      <span>
                        {t('patterns.rendering')}
                        {bounce.mode === 'multipad' && bounce.pad ? ` ${bounce.pad}` : ''}
                      </span>
                      <span className="font-bold text-amber-500">{bounce.percent}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-black/30 overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-[width] duration-200"
                        style={{ width: `${bounce.percent}%` }}
                      />
                    </div>
                  </div>
                )}
                {bounce.status === 'done' && bounce.message && (
                  <div className="mt-2">
                    <p className="text-[10px] font-mono text-emerald-500 break-all">
                      {t('patterns.rendered', { path: bounce.message })}
                    </p>
                    {bounce.detail && (
                      <p className="text-[10px] font-mono opacity-70">{bounce.detail}</p>
                    )}
                  </div>
                )}
                {bounce.status === 'error' && bounce.message && (
                  <p className="mt-2 text-[10px] font-mono text-red-400 break-all">
                    {t('patterns.renderFailed', { detail: bounce.message })}
                  </p>
                )}
                {!liveMode && (
                  <p className="mt-3 text-[10px] font-mono text-amber-500">{t('patterns.needLive')}</p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={exportOne}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                      preparing || !liveMode ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                    } ${
                      isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t('patterns.export')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLoopPattern((value) => !value)}
                    aria-pressed={loopPattern}
                    className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                      loopPattern
                        ? 'bg-amber-500 border-amber-500 text-black'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-600'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-300'
                    }`}
                  >
                    {t('patterns.loop')}
                  </button>
                  <button
                    type="button"
                    data-testid="patterns-editor-open"
                    onClick={() => setEditorOpen(true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                      isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    {t('editor.open')}
                  </button>
                  <button
                    type="button"
                    data-testid="patterns-delete"
                    onClick={() => void deleteSelectedPattern()}
                    disabled={patternBusy}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                      patternBusy
                        ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                        : deleteArmed
                          ? 'bg-red-500 border-red-500 text-white hover:bg-red-400 cursor-pointer'
                          : isLightMode
                            ? 'bg-white border-zinc-300 text-red-600 hover:bg-red-50 cursor-pointer'
                            : 'bg-neutral-900 border-neutral-700 text-red-400 hover:bg-red-950/40 cursor-pointer'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                    {deleteArmed ? t('patterns.confirmDelete') : t('patterns.delete')}
                  </button>
                  <button
                    type="button"
                    data-testid="patterns-undo-detail"
                    onClick={() => void undoPatternChange()}
                    disabled={history.length === 0 || patternBusy}
                    title={
                      history.length > 0
                        ? `${t('patterns.undo')} — ${history[history.length - 1].label}`
                        : t('patterns.nothingToUndo')
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                      history.length === 0 || patternBusy
                        ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                        : isLightMode
                          ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                          : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
                    }`}
                  >
                    <Undo2 className="w-3 h-3" />
                    {t('patterns.undo')}
                  </button>
                  {machineAvailable && (
                    <>
                      <button
                        type="button"
                        onClick={sendPatternToMk2}
                        disabled={!liveMode || !machineAvailable}
                        title={liveMode && machineAvailable ? t('patterns.sendToMk2Title') : t('patterns.sendNeedLive')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                          liveMode && machineAvailable
                            ? 'border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 cursor-pointer'
                            : 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                        }`}
                      >
                        <Usb className="w-3 h-3" />
                        {t('patterns.sendToMk2')}
                      </button>
                      <label
                        className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-lg border text-[9px] font-mono cursor-pointer ${
                          isLightMode
                            ? 'bg-white border-zinc-300 text-zinc-700'
                            : 'bg-neutral-900 border-neutral-700 text-neutral-300'
                        }`}
                        title={t('patterns.autoSelectMk2Hint')}
                      >
                        <input
                          type="checkbox"
                          checked={autoSelectOnMk2}
                          onChange={(event) => {
                            const next = event.target.checked;
                            setAutoSelectOnMk2(next);
                            autoArmedRef.current = next;
                            autoSentSlotRef.current = null;
                            try {
                              window.localStorage.setItem(
                                'spa.patterns.autoSelectMk2',
                                next ? '1' : '0'
                              );
                            } catch {
                              /* ignore */
                            }
                          }}
                          className="accent-amber-500"
                        />
                        {t('patterns.autoSelectMk2')}
                      </label>
                    </>
                  )}
                  <button
                    type="button"
                    data-testid="patterns-play"
                    onClick={() => (isPlaying ? stopPlayback() : void startPlayback())}
                    disabled={preparing || !liveMode || (machinePlaying && !isPlaying)}
                    title={
                      machinePlaying && !isPlaying
                        ? t('patterns.machineMaster')
                        : liveMode
                          ? t('patterns.spaceHint')
                          : t('patterns.needLive')
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                      isPlaying
                        ? 'bg-amber-500 border-amber-500 text-black hover:bg-amber-400'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                    }`}
                  >
                    {isPlaying ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    {preparing ? t('patterns.preparing') : isPlaying ? t('patterns.stop') : t('patterns.play')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void exportBank()}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                      isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                    }`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t('patterns.exportBank')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runBounce()}
                    disabled={!liveMode || bounce.status === 'running'}
                    title={!liveMode ? t('patterns.needLive') : t('patterns.bounce')}
                    className={`px-3 py-1.5 rounded-lg border text-[11px] font-mono font-bold ${
                      !liveMode || bounce.status === 'running'
                        ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
                    }`}
                  >
                    {bounce.status === 'running' ? t('patterns.rendering') : t('patterns.bounce')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runMultipad()}
                    disabled={!liveMode || bounce.status === 'running'}
                    title={!liveMode ? t('patterns.needLive') : t('patterns.multipad')}
                    className={`px-3 py-1.5 rounded-lg border text-[11px] font-mono font-bold ${
                      !liveMode || bounce.status === 'running'
                        ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                        : isLightMode
                        ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                        : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
                    }`}
                  >
                    {t('patterns.multipad')}
                  </button>
                </div>

                {/* Timeline */}
                <div className="mt-3 flex gap-2">
                  {/* Labels live outside the roll so note blocks never cover them. */}
                  <div
                    className="w-9 shrink-0 relative"
                    style={{ height: roll.lanes.length * LANE_HEIGHT + 8 }}
                  >
                    {roll.lanes.map((lane, laneIndex) => (
                      <button
                        key={`label-${lane.bank}-${lane.pad}`}
                        type="button"
                        onClick={() => auditionPad(lane.bank, lane.pad)}
                        title={t('patterns.audition')}
                        className={`absolute left-0 right-0 h-4 flex items-center text-[9px] font-mono cursor-pointer hover:text-amber-500 ${
                          hasSample(lane.bank, lane.pad) ? muted : 'text-red-400'
                        }`}
                        style={{ top: laneIndex * LANE_HEIGHT }}
                      >
                        {lane.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex-1 relative" style={{ height: roll.lanes.length * LANE_HEIGHT + 8 }}>
                    {/* bar / beat grid */}
                    <div className="absolute inset-0">
                      {Array.from({ length: roll.bars * 4 + 1 }, (_, index) => {
                        const left = (index / (roll.bars * 4)) * 100;
                        const isBar = index % 4 === 0;
                        return (
                          <div
                            key={index}
                            className={`absolute top-0 bottom-0 border-l ${
                              isBar
                                ? isLightMode
                                  ? 'border-zinc-300'
                                  : 'border-[#3a3f47]'
                                : isLightMode
                                ? 'border-zinc-200'
                                : 'border-[#262a30]'
                            }`}
                            style={{ left: `${left}%` }}
                          />
                        );
                      })}
                    </div>
                    {isPlaying && (
                      <div
                        className="absolute top-0 bottom-0 w-px bg-amber-400 pointer-events-none"
                        style={{ left: `${playhead * 100}%` }}
                      />
                    )}
                    {roll.lanes.map((lane, laneIndex) => {
                      const notes = selected.notes.filter((n) => n.bank === lane.bank && n.pad === lane.pad);
                      return (
                        <div key={`${lane.bank}-${lane.pad}`}>
                          {notes.map((note, noteIndex) => (
                            <div
                              key={noteIndex}
                              className="absolute rounded-sm bg-amber-500"
                              style={{
                                left: `${(note.tick / roll.total) * 100}%`,
                                width: `${Math.max(0.4, (note.gate / roll.total) * 100)}%`,
                                top: laneIndex * LANE_HEIGHT + 4,
                                height: LANE_HEIGHT - 8,
                              }}
                              title={`${lane.label} · tick ${note.tick} · ${note.velocity}`}
                            />
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
                {sendNotice && (
                  <div
                    className={`mt-2 flex flex-wrap items-center gap-2 text-[10px] font-mono break-all ${
                      sendOk ? 'text-emerald-500' : 'text-amber-500'
                    }`}
                  >
                    <span>{sendNotice}</span>
                    {history.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void undoPatternChange()}
                        disabled={patternBusy}
                        className="underline underline-offset-2 font-bold cursor-pointer disabled:opacity-40"
                      >
                        {t('patterns.undo')}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {editorOpen && selected && (
        <Mk2PatternEditorModal
          isLightMode={isLightMode}
          pattern={selected}
          bankTempo={tempoFor(selected)}
          liveMode={liveMode}
          onPlayPad={onPlayPad}
          onPlayPatternNote={onPlayPatternNote}
          onStopPad={onStopPad}
          onPreparePlayback={onPreparePlayback}
          padGate={padGate}
          onSave={async (draft) => {
            const bytes = buildMk2PatternFile({
              notes: draft.notes,
              bars: draft.bars,
              timeSignature: draft.timeSignature,
            });
            const res = await handleMidiImport(
              {
                slot: selected.slot,
                name: slotFileName(selected.slot),
                bytes,
              },
              'save'
            );
            return { ok: res.ok, message: res.message };
          }}
          onClose={() => setEditorOpen(false)}
        />
      )}

      {importOpen && (
        <Mk2MidiImportModal
          isLightMode={isLightMode}
          bankIndex={Math.max(0, bankIndex)}
          bankTempo={bankTempos[Math.max(0, bankIndex)] || 120}
          slots={bankSlots.map((slot) => ({
            slot,
            notes: bySlot.get(slot)?.notes.length ?? 0,
          }))}
          initialSlot={pendingImportSlot ?? selectedSlot ?? importFirstEmpty ?? bankSlots[0]}
          initialFile={dropFile}
          liveMode={liveMode}
          onImport={handleMidiImport}
          onClose={() => {
            setImportOpen(false);
            setDropFile(null);
            setPendingImportSlot(null);
          }}
        />
      )}
    </div>
  );
};
