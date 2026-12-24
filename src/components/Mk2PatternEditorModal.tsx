import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardPaste, Copy, Download, Magnet, Pencil, Play, RotateCcw, Save, Square, Trash2, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useI18n } from '../i18n';
import { useModalA11y } from '../hooks/useModalA11y';
import {
  buildPatternMidi,
  Mk2Pattern,
  Mk2PatternNote,
  patternNumerator,
} from '../audio/mk2Patterns';
import { downloadBlob } from '../audio/exportService';
import { isIOSHost } from '../audio/platform';

interface Mk2PatternEditorModalProps {
  isLightMode?: boolean;
  pattern: Mk2Pattern;
  bankTempo: number;
  liveMode: boolean;
  onPlayPad: (bank: number, pad: number) => void;
  /** Pattern playback: loops are retriggered, not toggled like a pad press. */
  onPlayPatternNote: (bank: number, pad: number) => void;
  onStopPad: (bank: number, pad: number) => void;
  onPreparePlayback: (targets: { bank: number; pad: number }[]) => Promise<void>;
  /** Pad GATE setting: when false, a one-shot rings to its natural end. */
  padGate: (bank: number, pad: number) => boolean;
  /** Write the edited notes back to this slot (cache + MK2). */
  onSave?: (draft: {
    notes: Mk2PatternNote[];
    bars: number;
    timeSignature: number;
  }) => Promise<{ ok: boolean; message?: string }>;
  onClose: () => void;
}

type GridChoice =
  | '1/4'
  | '1/4T'
  | '1/4D'
  | '1/8'
  | '1/8T'
  | '1/8D'
  | '1/16'
  | '1/16T'
  | '1/16D'
  | '1/32'
  | '1/32T'
  | '1/32D';

const GRID_TICKS: Record<GridChoice, number> = {
  '1/4': 480,
  '1/4T': 320,
  '1/4D': 720,
  '1/8': 240,
  '1/8T': 160,
  '1/8D': 360,
  '1/16': 120,
  '1/16T': 80,
  '1/16D': 180,
  '1/32': 60,
  '1/32T': 40,
  '1/32D': 90,
};

/** 14 px for a 1/16 note: the other grids derive their spacing from it. */
const PX_PER_TICK = 14 / 120;
const LANE_HEIGHT = 18;

const LANE_LETTERS = 'ABCDEFGHIJ';

interface EditorSnapshot {
  notes: Mk2PatternNote[];
  bars: number;
  signature: number;
}

function laneLabel(bank: number, pad: number): string {
  return `${LANE_LETTERS[bank] ?? '?'}-${String(pad).padStart(2, '0')}`;
}

/**
 * Step-grid editor for one MK2 pattern. First milestone: read, edit, preview
 * and export the edited pattern as MIDI. Nothing is written to the project or
 * to the machine yet.
 *
 * Notes are kept as absolute ticks (the file format), so straight, triplet and
 * dotted positions/lengths are all representable; the grid is only a view.
 */
export const Mk2PatternEditorModal: React.FC<Mk2PatternEditorModalProps> = ({
  isLightMode = false,
  pattern,
  bankTempo,
  liveMode,
  onPlayPad,
  onPlayPatternNote,
  onStopPad,
  onPreparePlayback,
  padGate,
  onSave,
  onClose,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('editor.title') });

  const patternBank = Math.floor((pattern.slot - 1) / 16);
  const [notes, setNotes] = useState<Mk2PatternNote[]>(() =>
    pattern.notes.map((note) => ({ ...note }))
  );
  const [bars, setBars] = useState(() => Math.max(1, Math.min(16, pattern.bars || 4)));
  const [signature, setSignature] = useState(() =>
    pattern.timeSignature >= 0 && pattern.timeSignature <= 6 ? pattern.timeSignature : 0
  );
  const [grid, setGrid] = useState<GridChoice>('1/16');
  // iPad/iPhone: the lanes are small, start zoomed so a finger can grab a note.
  const [zoom, setZoom] = useState(() => (isIOSHost() ? 2 : 1));
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [marquee, setMarquee] = useState<{
    startTick: number;
    endTick: number;
    startLane: number;
    endLane: number;
  } | null>(null);
  const [length, setLength] = useState(1);
  const [velocity, setVelocity] = useState(100);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [auditioning, setAuditioning] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [selectedNoteIndex, setSelectedNoteIndex] = useState<number | null>(null);
  const [selectedNoteIndices, setSelectedNoteIndices] = useState<number[]>([]);
  const [clipboard, setClipboard] = useState<Mk2PatternNote[]>([]);
  const [mutedLanes, setMutedLanes] = useState<Set<string>>(() => new Set());
  const [soloLanes, setSoloLanes] = useState<Set<string>>(() => new Set());
  const [playOriginal, setPlayOriginal] = useState(false);
  const [cursorBar, setCursorBar] = useState(0);
  const [cursorTick, setCursorTick] = useState<number | null>(null);
  const [duplicateCount, setDuplicateCount] = useState(1);

  const timersRef = useRef<number[]>([]);
  const tickerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const previewTokenRef = useRef(0);
  const activePadsRef = useRef<Set<string>>(new Set());
  const draggingRef = useRef(false);
  const justDraggedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Two-finger pinch zoom on the timeline (iPad/iPhone).
  const pinchPointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchStartRef = useRef<{ distance: number; zoom: number } | null>(null);
  const pinchDistance = () => {
    const points = [...pinchPointersRef.current.values()];
    if (points.length < 2) return 0;
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  };
  // One finger pans (scrollLeft/Top), two fingers pinch-zoom. The browser's
  // own scrolling is disabled on this area (touch-action: none), otherwise
  // Safari cancels the pointers as soon as the pan starts and the pinch is
  // never seen.
  const panRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null
  );
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pinchActiveRef = useRef(false);
  // Notes and lanes stop propagation on pointerdown, so the scroll container
  // never received the second finger and the pinch was impossible. Listen on
  // the window in the capture phase, restricted to the timeline area.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const isNote = (target: EventTarget | null) =>
      !!(target as HTMLElement | null)?.closest?.('[data-note]');
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      if (!el.contains(event.target as Node)) return;
      pinchPointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinchPointersRef.current.size === 2) {
        pinchStartRef.current = { distance: pinchDistance(), zoom: zoomRef.current };
        pinchActiveRef.current = true;
        panRef.current = null;
        return;
      }
      if (pinchPointersRef.current.size === 1 && !isNote(event.target)) {
        panRef.current = {
          x: event.clientX,
          y: event.clientY,
          left: el.scrollLeft,
          top: el.scrollTop,
          moved: false,
        };
      }
    };
    const move = (event: PointerEvent) => {
      if (!pinchPointersRef.current.has(event.pointerId)) return;
      pinchPointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const start = pinchStartRef.current;
      if (pinchPointersRef.current.size >= 2 && start && start.distance >= 12) {
        const ratio = pinchDistance() / start.distance;
        const next = Math.max(0.5, Math.min(4, start.zoom * ratio));
        setZoom(Math.round(next * 20) / 20);
        return;
      }
      const pan = panRef.current;
      if (pan && pinchPointersRef.current.size === 1) {
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
          pan.moved = true;
          justDraggedRef.current = true;
        }
        if (pan.moved) {
          el.scrollLeft = pan.left - dx;
          el.scrollTop = pan.top - dy;
        }
      }
    };
    const end = (event: PointerEvent) => {
      pinchPointersRef.current.delete(event.pointerId);
      if (pinchPointersRef.current.size < 2) {
        pinchStartRef.current = null;
        pinchActiveRef.current = false;
      }
      if (pinchPointersRef.current.size === 0) {
        if (panRef.current?.moved) {
          window.setTimeout(() => {
            justDraggedRef.current = false;
          }, 250);
        }
        panRef.current = null;
      }
    };
    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
    };
  }, []);
  const onPlayRef = useRef(onPlayPad);
  const onPlayPatternRef = useRef(onPlayPatternNote);
  const onStopRef = useRef(onStopPad);
  onPlayRef.current = onPlayPad;
  onPlayPatternRef.current = onPlayPatternNote;
  onStopRef.current = onStopPad;

  const numerator = patternNumerator(signature);
  const totalTicks = Math.max(1, bars * numerator * 480);
  const stepTicks = GRID_TICKS[grid];
  const pxPerTick = PX_PER_TICK * zoom;
  const cellPx = Math.max(2, stepTicks * pxPerTick);
  const barPx = numerator * 480 * pxPerTick;
  const laneWidth = totalTicks * pxPerTick;

  // One lane per pad of the pattern's bank, plus any other pad the pattern uses.
  const lanes = useMemo(() => {
    const keys = new Set<string>();
    for (let pad = 1; pad <= 16; pad++) keys.add(`${patternBank}:${pad}`);
    for (const note of pattern.notes) keys.add(`${note.bank}:${note.pad}`);
    return [...keys]
      .map((key) => {
        const [bank, pad] = key.split(':').map(Number);
        return { bank, pad };
      })
      .sort((a, b) => a.bank - b.bank || a.pad - b.pad);
  }, [pattern.notes, patternBank]);

  const notesByLane = useMemo(() => {
    const map = new Map<string, Mk2PatternNote[]>();
    for (const note of notes) {
      const key = `${note.bank}:${note.pad}`;
      const list = map.get(key) ?? [];
      list.push(note);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.tick - b.tick);
    return map;
  }, [notes]);

  const outOfRange = notes.filter((note) => note.tick >= totalTicks).length;

  const stopPreview = useCallback(() => {
    previewTokenRef.current += 1;
    playingRef.current = false;
    for (const timer of timersRef.current) window.clearTimeout(timer);
    timersRef.current = [];
    if (tickerRef.current !== null) {
      window.clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const key of activePadsRef.current) {
      const [bank, pad] = key.split(':').map(Number);
      onStopRef.current(bank, pad);
    }
    activePadsRef.current.clear();
    setPlaying(false);
    setPlayhead(0);
  }, []);

  useEffect(() => {
    return () => stopPreview();
  }, [stopPreview]);


  useEffect(() => {
    if (selectedNoteIndex !== null && selectedNoteIndex >= notes.length) {
      setSelectedNoteIndex(null);
    }
    setSelectedNoteIndices((prev) => prev.filter((index) => index < notes.length));
  }, [notes.length, selectedNoteIndex]);

  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current;
    if (!el) return;
    // The sticky lane labels occupy 64 px at the left of the scroll content.
    const x = 64 + playhead * laneWidth;
    const margin = 60;
    if (x < el.scrollLeft + margin || x > el.scrollLeft + el.clientWidth - margin) {
      el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
    }
  }, [playing, playhead, laneWidth]);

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

  const pushUndo = () => {
    setUndoStack((stack) => [
      ...stack.slice(-19),
      { notes: notes.map((note) => ({ ...note })), bars, signature },
    ]);
  };

  const undo = () => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const snapshot = stack[stack.length - 1];
      setNotes(snapshot.notes);
      setBars(snapshot.bars);
      setSignature(snapshot.signature);
      return stack.slice(0, -1);
    });
    setSelectedNoteIndex(null);
    setSelectedNoteIndices([]);
  };

  const reset = () => {
    pushUndo();
    setNotes(pattern.notes.map((note) => ({ ...note })));
    setBars(Math.max(1, Math.min(16, pattern.bars || 4)));
    setSignature(pattern.timeSignature);
    setSelectedNoteIndex(null);
    setSelectedNoteIndices([]);
  };

  const addNote = (bank: number, pad: number, rawTick: number) => {
    const snapped = Math.round(rawTick / stepTicks) * stepTicks;
    if (snapped >= totalTicks) return;
    const gate = Math.max(
      1,
      Math.min(Math.round(stepTicks * length), totalTicks - snapped)
    );
    pushUndo();
    setSelectedNoteIndex(notes.length);
    setSelectedNoteIndices([notes.length]);
    setNotes((prev) => [
      ...prev,
      {
        bank,
        pad,
        tick: snapped,
        gate,
        velocity: Math.max(1, Math.min(127, Math.round(velocity))),
        offVelocity: 64,
        pitch: 0,
        pitchFlag: false,
      },
    ]);
  };

  const removeNote = (note: Mk2PatternNote) => {
    pushUndo();
    setNotes((prev) => prev.filter((item) => item !== note));
    setSelectedNoteIndex(null);
    setSelectedNoteIndices([]);
  };

  const selectNote = (
    index: number,
    modifier?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }
  ) => {
    if (modifier?.metaKey || modifier?.ctrlKey) {
      setSelectedNoteIndices((prev) =>
        prev.includes(index) ? prev.filter((item) => item !== index) : [...prev, index]
      );
      setSelectedNoteIndex(index);
      return;
    }
    if (modifier?.shiftKey && selectedNoteIndex !== null && selectedNoteIndex !== index) {
      const start = Math.min(selectedNoteIndex, index);
      const end = Math.max(selectedNoteIndex, index);
      setSelectedNoteIndices(
        Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
      );
      setSelectedNoteIndex(index);
      return;
    }
    setSelectedNoteIndices([index]);
    setSelectedNoteIndex(index);
  };

  const patchSelectedNote = (patch: Partial<Mk2PatternNote>) => {
    if (selectedNoteIndex === null) return;
    setNotes((prev) =>
      prev.map((note, index) => (index === selectedNoteIndex ? { ...note, ...patch } : note))
    );
  };

  const deleteSelectedNote = () => {
    const indices =
      selectedNoteIndices.length > 0
        ? selectedNoteIndices
        : selectedNoteIndex !== null
          ? [selectedNoteIndex]
          : [];
    if (indices.length === 0) return;
    pushUndo();
    setNotes((prev) => prev.filter((_, index) => !indices.includes(index)));
    setSelectedNoteIndex(null);
    setSelectedNoteIndices([]);
  };

  const copySelectedNote = () => {
    const indices =
      selectedNoteIndices.length > 0
        ? selectedNoteIndices
        : selectedNoteIndex !== null
          ? [selectedNoteIndex]
          : [];
    const copies = indices
      .map((index) => notes[index])
      .filter(Boolean)
      .map((note) => ({ ...note }));
    if (copies.length > 0) setClipboard(copies);
  };

  const pasteNote = () => {
    if (clipboard.length === 0) return;
    const reference = selectedNoteIndex !== null ? notes[selectedNoteIndex] : null;
    const firstSourceTick = Math.min(...clipboard.map((note) => note.tick));
    const base =
      cursorTick ??
      (reference ? reference.tick + stepTicks : firstSourceTick);
    const startIndex = notes.length;
    const pasted = clipboard.map((note) => {
      const tick = Math.max(
        0,
        Math.min(totalTicks - note.gate, base + (note.tick - firstSourceTick))
      );
      return { ...note, tick };
    });
    pushUndo();
    setNotes((prev) => [...prev, ...pasted]);
    setSelectedNoteIndices(pasted.map((_, offset) => startIndex + offset));
    setSelectedNoteIndex(startIndex);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.shiftKey && (event.key === '+' || event.key === '=')) {
          event.preventDefault();
          event.stopPropagation();
          zoomIn();
          return;
        }
        if (event.shiftKey && (event.key === '-' || event.key === '_')) {
          event.preventDefault();
          event.stopPropagation();
          zoomOut();
          return;
        }
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'c' && selectedNoteIndex !== null) {
        event.preventDefault();
        event.stopPropagation();
        copySelectedNote();
      } else if (key === 'v' && clipboard.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        pasteNote();
      } else if (key === 'a') {
        event.preventDefault();
        event.stopPropagation();
        setSelectedNoteIndices(notes.map((_, index) => index));
        setSelectedNoteIndex(notes.length > 0 ? 0 : null);
      } else if (key === 'z' && !event.shiftKey) {
        // Capture phase: keep Ctrl/Cmd+Z inside the editor instead of undoing
        // a pad edit in the main app.
        event.preventDefault();
        event.stopPropagation();
        undo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [selectedNoteIndex, selectedNoteIndices, clipboard, cursorTick, notes, undoStack]);

  const toggleLaneSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    key: string
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const duplicateBar = () => {
    const barTicks = numerator * 480;
    const start = cursorBar * barTicks;
    const end = start + barTicks;
    const available = 16 - (cursorBar + 1);
    const count = Math.max(1, Math.min(duplicateCount, available));
    if (count < 1) return;
    const source = notes.filter((note) => note.tick >= start && note.tick < end);
    if (source.length === 0) return;
    const copies = source.flatMap((note) =>
      Array.from({ length: count }, (_, offset) => ({
        ...note,
        tick: note.tick - start + end + offset * barTicks,
      }))
    );
    pushUndo();
    const requiredBars = cursorBar + 1 + count;
    if (requiredBars > bars) setBars(requiredBars);
    setNotes((prev) => [...prev, ...copies]);
  };

  const duplicateAllBars = () => {
    if (bars >= 16) return;
    const barTicks = numerator * 480;
    const total = bars * barTicks;
    const newBars = Math.min(16, bars * 2);
    const copyBars = newBars - bars;
    const copies = notes
      .filter((note) => note.tick < copyBars * barTicks)
      .map((note) => ({ ...note, tick: note.tick + total }));
    pushUndo();
    setBars(newBars);
    if (copies.length > 0) setNotes((prev) => [...prev, ...copies]);
  };

  const remapPads = (mode: 'mk2-asc' | 'asc-mk2') => {
    const mk2Order = [13, 14, 15, 16, 9, 10, 11, 12, 5, 6, 7, 8, 1, 2, 3, 4];
    const map = new Map<number, number>();
    if (mode === 'mk2-asc') {
      for (let i = 0; i < mk2Order.length; i += 1) map.set(mk2Order[i], i + 1);
    } else {
      for (let i = 0; i < mk2Order.length; i += 1) map.set(i + 1, mk2Order[i]);
    }
    pushUndo();
    setNotes((prev) =>
      prev.map((note) => ({ ...note, pad: map.get(note.pad) ?? note.pad }))
    );
  };

  const auditionPad = (bank: number, pad: number) => {
    const key = `${bank}:${pad}`;
    const playing = auditioning.has(key);
    if (playing) {
      onStopRef.current(bank, pad);
      setAuditioning((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      return;
    }
    onPlayRef.current(bank, pad);
    setAuditioning((prev) => new Set(prev).add(key));
  };

  const startNoteDrag = (
    event: React.PointerEvent,
    note: Mk2PatternNote,
    index: number,
    mode: 'move' | 'resize'
  ) => {
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startTick = note.tick;
    const startGate = note.gate;
    const sourceLane = Math.max(
      0,
      lanes.findIndex((lane) => lane.bank === note.bank && lane.pad === note.pad)
    );
    let moved = false;
    draggingRef.current = false;
    const onMove = (moveEvent: PointerEvent) => {
      if (pinchActiveRef.current) return;
      if (!moved) {
        moved = true;
        justDraggedRef.current = true;
        moveEvent.preventDefault();
        pushUndo();
      }
      const deltaTicks = ((moveEvent.clientX - startX) / laneWidth) * totalTicks;
      if (mode === 'resize') {
        const rawEnd = startTick + startGate + deltaTicks;
        const end = snapToGrid
          ? Math.round(rawEnd / stepTicks) * stepTicks
          : Math.round(rawEnd);
        const gate = Math.max(1, Math.min(totalTicks - startTick, end - startTick));
        setNotes((prev) =>
          prev.map((item, itemIndex) => (itemIndex === index ? { ...item, gate } : item))
        );
      } else {
        const rawTick = startTick + deltaTicks;
        const tick = Math.max(
          0,
          Math.min(
            totalTicks - startGate,
            snapToGrid ? Math.round(rawTick / stepTicks) * stepTicks : Math.round(rawTick)
          )
        );
        const deltaLane = Math.round((moveEvent.clientY - startY) / LANE_HEIGHT);
        const targetLane =
          lanes[Math.max(0, Math.min(lanes.length - 1, sourceLane + deltaLane))];
        setNotes((prev) =>
          prev.map((item, itemIndex) =>
            itemIndex === index
              ? {
                  ...item,
                  tick,
                  bank: targetLane?.bank ?? item.bank,
                  pad: targetLane?.pad ?? item.pad,
                }
              : item
          )
        );
      }
      draggingRef.current = true;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      // A click without movement selects the note; a drag moves/resizes it and
      // leaves that note selected (so Ctrl/Cmd+click can extend the selection).
      if (!moved) {
        selectNote(index, event);
      } else {
        setSelectedNoteIndex(index);
        setSelectedNoteIndices([index]);
      }
      window.setTimeout(() => {
        draggingRef.current = false;
        justDraggedRef.current = false;
      }, 120);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const quantize = () => {
    if (notes.length === 0) return;
    pushUndo();
    setNotes((prev) =>
      prev.map((note) => {
        const tick = Math.max(
          0,
          Math.min(totalTicks - 1, Math.round(note.tick / stepTicks) * stepTicks)
        );
        const gate = Math.max(1, Math.min(note.gate, totalTicks - tick));
        return { ...note, tick, gate };
      })
    );
  };

  const shiftAll = (direction: -1 | 1) => {
    if (notes.length === 0) return;
    pushUndo();
    const delta = direction * stepTicks;
    setNotes((prev) =>
      prev.map((note) => {
        const tick = Math.max(
          0,
          Math.min(totalTicks - note.gate, note.tick + delta)
        );
        return { ...note, tick };
      })
    );
  };

  const saveToMk2 = async () => {
    if (!onSave || saving) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await onSave({
        notes: notes
          .filter((note) => note.tick < totalTicks)
          .sort((a, b) => a.tick - b.tick || a.bank - b.bank || a.pad - b.pad),
        bars,
        timeSignature: signature,
      });
      if (res.ok) {
        onClose();
      } else {
        setSaveMessage(res.message || t('editor.saveFailed'));
      }
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : t('editor.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const ZOOM_LEVELS = [0.5, 1, 2, 3, 4];
  const zoomIn = () =>
    setZoom((value) => ZOOM_LEVELS.find((level) => level > value) ?? value);
  const zoomOut = () =>
    setZoom((value) => [...ZOOM_LEVELS].reverse().find((level) => level < value) ?? value);

  const startPreview = async () => {
    if (!liveMode || playing || preparing) return;
    stopPreview();
    const token = previewTokenRef.current;
    const sourceNotes = playOriginal ? pattern.notes : notes;
    const solo = soloLanes.size > 0;
    const included = sourceNotes.filter((note) => {
      if (note.tick >= totalTicks) return false;
      const key = `${note.bank}:${note.pad}`;
      return solo ? soloLanes.has(key) : !mutedLanes.has(key);
    });
    const targets: { bank: number; pad: number }[] = [];
    const seen = new Set<string>();
    for (const note of included) {
      const key = `${note.bank}:${note.pad}`;
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push({ bank: note.bank, pad: note.pad });
    }
    setPreparing(true);
    try {
      await onPreparePlayback(targets);
    } catch {
      /* play with whatever is decoded */
    } finally {
      setPreparing(false);
    }
    if (token !== previewTokenRef.current) return;

    const tempo = bankTempo > 0 ? bankTempo : 120;
    const msPerTick = 60000 / Math.max(20, tempo) / 480;
    const totalMs = totalTicks * msPerTick;
    const start = performance.now() + 60;
    const ordered = [...included].sort((a, b) => a.tick - b.tick);
    let index = 0;
    let base = start;

    const pump = () => {
      if (!playingRef.current) return;
      const horizon = performance.now() + 220;
      for (;;) {
        if (index >= ordered.length) {
          if (performance.now() < base + totalMs) return;
          // Loop.
          index = 0;
          base += totalMs;
          continue;
        }
        const note = ordered[index];
        const at = base + note.tick * msPerTick;
        if (at > horizon) return;
        index += 1;
        const key = `${note.bank}:${note.pad}`;
        const startDelay = Math.max(0, at - performance.now());
        timersRef.current.push(
          window.setTimeout(() => {
            activePadsRef.current.add(key);
            onPlayPatternRef.current(note.bank, note.pad);
          }, startDelay)
        );
        // A pad with GATE OFF rings to its natural end on the machine; only
        // schedule the note-length stop when the pad is actually gated.
        if (padGate(note.bank, note.pad)) {
          const stopAt = at + Math.max(1, note.gate) * msPerTick;
          timersRef.current.push(
            window.setTimeout(() => {
              onStopRef.current(note.bank, note.pad);
              activePadsRef.current.delete(key);
            }, Math.max(startDelay + 20, stopAt - performance.now()))
          );
        }
      }
    };

    playingRef.current = true;
    setPlaying(true);
    tickerRef.current = window.setInterval(pump, 25);
    pump();
    const frame = () => {
      if (!playingRef.current) return;
      const elapsed = performance.now() - base;
      const ratio = (((elapsed % totalMs) + totalMs) % totalMs) / totalMs;
      setPlayhead(ratio);
      rafRef.current = requestAnimationFrame(frame);
    };
    rafRef.current = requestAnimationFrame(frame);
  };

  const exportMidi = () => {
    const draft: Mk2Pattern = {
      ...pattern,
      notes: notes
        .filter((note) => note.tick < totalTicks)
        .sort((a, b) => a.tick - b.tick || a.bank - b.bank || a.pad - b.pad),
      ticks: totalTicks,
      bars,
      timeSignature: signature,
    };
    const bytes = buildPatternMidi(draft, bankTempo > 0 ? bankTempo : 120);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    downloadBlob(
      new Blob([buffer], { type: 'audio/midi' }),
      `PTN_${pattern.label.replace('-', '')}_EDIT.mid`
    );
  };

  const card = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900 shadow-zinc-500/20'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100 shadow-black';
  const field = isLightMode
    ? 'bg-white border-zinc-300 text-zinc-800'
    : 'bg-neutral-950 border-neutral-700 text-neutral-200';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
  }`;
  const gridLine = isLightMode ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.07)';
  const gridBg = `repeating-linear-gradient(to right, ${gridLine} 0 1px, transparent 1px ${cellPx}px), repeating-linear-gradient(to right, rgba(245,166,35,0.35) 0 1px, transparent 1px ${barPx}px)`;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-5xl max-h-[94vh] flex flex-col rounded-2xl p-4 sm:p-5 shadow-2xl border cursor-default ${card}`}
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
            <Pencil className="w-4 h-4" />
          </div>
          <div>
            <h3 className="font-['Chakra_Petch',_sans-serif] font-bold text-base sm:text-lg">
              {t('editor.title')} — {pattern.label}
            </h3>
            <p className={`text-xs font-mono ${muted}`}>
              {t('editor.subtitle', { notes: notes.length, bars })}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1 text-[10px] font-mono">
        <div className="flex flex-wrap items-center gap-2">
          <label className={muted}>
            {t('editor.grid')}
            <select
              value={grid}
              onChange={(event) => setGrid(event.target.value as GridChoice)}
              className={`ml-1 rounded border px-1 py-0.5 ${field}`}
            >
              <option value="1/4">1/4</option>
              <option value="1/4T">1/4T</option>
              <option value="1/4D">1/4D</option>
              <option value="1/8">1/8</option>
              <option value="1/8T">1/8T</option>
              <option value="1/8D">1/8D</option>
              <option value="1/16">1/16</option>
              <option value="1/16T">1/16T</option>
              <option value="1/16D">1/16D</option>
              <option value="1/32">1/32</option>
              <option value="1/32T">1/32T</option>
              <option value="1/32D">1/32D</option>
            </select>
          </label>
          <label className={muted}>
            {t('editor.zoom')}
            <button
              type="button"
              onClick={zoomOut}
              disabled={zoom <= 0.5}
              title={t('editor.zoomOut')}
              className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded border align-middle cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <select
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              className={`mx-1 rounded border px-1 py-0.5 ${field}`}
            >
              <option value={0.5}>×0.5</option>
              <option value={1}>×1</option>
              <option value={2}>×2</option>
              <option value={3}>×3</option>
              <option value={4}>×4</option>
            </select>
            <button
              type="button"
              onClick={zoomIn}
              disabled={zoom >= 4}
              title={t('editor.zoomIn')}
              className="inline-flex h-5 w-5 items-center justify-center rounded border align-middle cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
          </label>
          <label className={muted}>
            {t('editor.length')}
            <select
              value={length}
              onChange={(event) => setLength(Number(event.target.value))}
              className={`ml-1 rounded border px-1 py-0.5 ${field}`}
            >
              <option value={1}>×1</option>
              <option value={1.5}>×1,5</option>
              <option value={2 / 3}>×2/3</option>
            </select>
          </label>
          <label className={muted}>
            {t('editor.bars')}
            <select
              value={bars}
              onChange={(event) => setBars(Number(event.target.value))}
              className={`ml-1 rounded border px-1 py-0.5 ${field}`}
            >
              {Array.from({ length: 16 }, (_, i) => i + 1).map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className={muted}>
            {t('editor.signature')}
            <select
              value={signature}
              onChange={(event) => setSignature(Number(event.target.value))}
              className={`ml-1 rounded border px-1 py-0.5 ${field}`}
            >
              <option value={0}>4/4</option>
              <option value={1}>1/4</option>
              <option value={2}>2/4</option>
              <option value={3}>3/4</option>
              <option value={4}>5/4</option>
              <option value={5}>6/4</option>
              <option value={6}>7/4</option>
            </select>
          </label>
          <label className={muted}>
            {t('editor.velocity')} {velocity}
            <input
              type="range"
              min={1}
              max={127}
              value={velocity}
              onChange={(event) => setVelocity(Number(event.target.value))}
              className="ml-1 align-middle w-20"
            />
          </label>
          <label className={muted}>
            <select
              value=""
              data-testid="editor-remap"
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'mk2-asc' || value === 'asc-mk2') remapPads(value);
                event.currentTarget.value = '';
              }}
              className={`rounded border px-1 py-0.5 ${field}`}
              title={t('editor.remap')}
            >
              <option value="">{t('editor.remap')}</option>
              <option value="mk2-asc">{t('editor.remapMk2Asc')}</option>
              <option value="asc-mk2">{t('editor.remapAscMk2')}</option>
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="editor-undo"
              onClick={undo}
              disabled={undoStack.length === 0}
              className={btn}
            >
              <Undo2 className="w-3 h-3" />
              {t('editor.undo')}
            </button>
            <button
              type="button"
              onClick={quantize}
              disabled={notes.length === 0}
              data-testid="editor-quantize"
              title={t('editor.quantizeHint')}
              className={btn}
            >
              <Magnet className="w-3 h-3" />
              {t('editor.quantize')}
            </button>
            <button
              type="button"
              onClick={() => shiftAll(-1)}
              disabled={notes.length === 0}
              title={t('editor.shiftBack')}
              className={btn}
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => shiftAll(1)}
              disabled={notes.length === 0}
              title={t('editor.shiftForward')}
              className={btn}
            >
              <ChevronRight className="w-3 h-3" />
            </button>
            <input
              type="number"
              min={1}
              max={8}
              value={duplicateCount}
              onChange={(event) =>
                setDuplicateCount(Math.max(1, Math.min(8, Number(event.target.value) || 1)))
              }
              title={t('editor.duplicateCount')}
              className={`w-10 rounded border px-1 py-0.5 ${field}`}
            />
            <button
              type="button"
              onClick={duplicateBar}
              disabled={bars < 2}
              data-testid="editor-duplicate-bar"
              title={t('editor.duplicateBarHint')}
              className={btn}
            >
              <Copy className="w-3 h-3" />
              {t('editor.duplicateBar')}
            </button>
            <button
              type="button"
              onClick={duplicateAllBars}
              disabled={bars >= 16}
              title={t('editor.duplicateAllHint')}
              className={btn}
            >
              <Copy className="w-3 h-3" />
              {t('editor.duplicateAll')}
            </button>
            <span
              className={`inline-flex shrink-0 overflow-hidden rounded-lg border ${
                isLightMode ? 'border-zinc-300' : 'border-neutral-700'
              }`}
            >
              <button
                type="button"
                onClick={() => setSnapToGrid(true)}
                aria-pressed={snapToGrid}
                title={t('editor.snapHint')}
                className={`whitespace-nowrap px-2 py-1 text-[10px] font-mono font-bold cursor-pointer ${
                  snapToGrid ? 'bg-amber-500 text-black' : muted
                }`}
              >
                <Magnet className="w-3 h-3 inline mr-1 -mt-0.5" />
                {t('editor.snap')}
              </button>
              <button
                type="button"
                onClick={() => setSnapToGrid(false)}
                aria-pressed={!snapToGrid}
                title={t('editor.snapHint')}
                className={`whitespace-nowrap px-2 py-1 text-[10px] font-mono font-bold border-l cursor-pointer ${
                  isLightMode ? 'border-zinc-300' : 'border-neutral-700'
                } ${snapToGrid ? muted : 'bg-amber-500 text-black'}`}
              >
                {t('editor.free')}
              </button>
            </span>
            <button type="button" onClick={reset} className={btn}>
              <RotateCcw className="w-3 h-3" />
              {t('editor.reset')}
            </button>
            <button type="button" onClick={exportMidi} className={btn}>
              <Download className="w-3 h-3" />
              MIDI
            </button>
            {onSave && (
              <button
                type="button"
                onClick={() => void saveToMk2()}
                disabled={saving}
                data-testid="editor-save"
                title={t('editor.saveHint')}
                className={btn}
              >
                <Save className="w-3 h-3" />
                {saving ? t('editor.saving') : t('editor.save')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPlayOriginal((value) => !value)}
              data-testid="editor-ab"
              title={t('editor.abHint')}
              aria-pressed={playOriginal}
              className={`${btn} ${playOriginal ? 'ring-2 ring-cyan-400' : ''}`}
            >
              {playOriginal ? t('editor.original') : t('editor.edited')}
            </button>
            <button
              type="button"
              onClick={() => (playing ? stopPreview() : void startPreview())}
              disabled={!liveMode || preparing}
              title={liveMode ? t('editor.playHint') : t('patterns.needLive')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                !liveMode || preparing
                  ? 'opacity-40 cursor-not-allowed border-neutral-700 text-neutral-500'
                  : playing
                    ? 'bg-amber-500 border-amber-500 text-black hover:bg-amber-400 cursor-pointer'
                    : isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50 cursor-pointer'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800 cursor-pointer'
              }`}
            >
              {playing ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {preparing ? t('patterns.preparing') : playing ? t('patterns.stop') : t('patterns.play')}
            </button>
          </div>
        </div>

        {onSave && (
          <p className={`mt-2 text-[9px] font-mono leading-snug ${muted}`}>
            {t('editor.saveNote')}
          </p>
        )}
        <p className={`mt-1 text-[9px] font-mono leading-snug ${muted}`}>
          {t('editor.tempoNote', { tempo: bankTempo.toFixed(1) })}
        </p>
        <p className={`mt-1 text-[9px] font-mono leading-snug ${muted}`}>
          {t('editor.swingNote')}
        </p>

        {selectedNoteIndex !== null && notes[selectedNoteIndex] ? (
          <div
            className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1 text-[10px] font-mono ${
              isLightMode ? 'bg-zinc-100 border-zinc-300' : 'bg-[#171a1e] border-[#2c3038]'
            }`}
          >
            <span className="font-bold text-amber-500">
              {laneLabel(notes[selectedNoteIndex].bank, notes[selectedNoteIndex].pad)}
            </span>
            <label className={muted}>
              {t('editor.noteTick')}
              <input
                type="number"
                min={0}
                max={Math.max(0, totalTicks - notes[selectedNoteIndex].gate)}
                value={notes[selectedNoteIndex].tick}
                onChange={(event) =>
                  patchSelectedNote({
                    tick: Math.max(
                      0,
                      Math.min(
                        totalTicks - notes[selectedNoteIndex].gate,
                        Number(event.target.value) || 0
                      )
                    ),
                  })
                }
                className={`ml-1 w-16 rounded border px-1 py-0.5 ${field}`}
              />
            </label>
            <label className={muted}>
              {t('editor.noteGate')}
              <input
                type="number"
                min={1}
                max={Math.max(1, totalTicks - notes[selectedNoteIndex].tick)}
                value={notes[selectedNoteIndex].gate}
                onChange={(event) =>
                  patchSelectedNote({
                    gate: Math.max(
                      1,
                      Math.min(
                        totalTicks - notes[selectedNoteIndex].tick,
                        Number(event.target.value) || 1
                      )
                    ),
                  })
                }
                className={`ml-1 w-16 rounded border px-1 py-0.5 ${field}`}
              />
            </label>
            <label className={muted}>
              {t('editor.noteVelocity')} {notes[selectedNoteIndex].velocity}
              <input
                type="range"
                min={1}
                max={127}
                value={notes[selectedNoteIndex].velocity}
                onChange={(event) =>
                  patchSelectedNote({ velocity: Number(event.target.value) })
                }
                className="ml-1 align-middle w-20"
              />
            </label>
            <button
              type="button"
              onClick={copySelectedNote}
              data-testid="editor-copy"
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-bold cursor-pointer ${
                isLightMode
                  ? 'border-zinc-300 text-zinc-700 hover:bg-zinc-50'
                  : 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
              }`}
            >
              <Copy className="w-3 h-3" />
              {t('editor.copyNote')}
            </button>
            <button
              type="button"
              onClick={pasteNote}
              disabled={clipboard.length === 0}
              data-testid="editor-paste"
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isLightMode
                  ? 'border-zinc-300 text-zinc-700 hover:bg-zinc-50'
                  : 'border-neutral-700 text-neutral-200 hover:bg-neutral-800'
              }`}
            >
              <ClipboardPaste className="w-3 h-3" />
              {t('editor.pasteNote')}
            </button>
            <button
              type="button"
              onClick={deleteSelectedNote}
              className={`ml-auto inline-flex items-center gap-1 rounded border px-2 py-0.5 font-bold cursor-pointer ${
                isLightMode
                  ? 'border-red-300 text-red-600 hover:bg-red-50'
                  : 'border-red-500/50 text-red-400 hover:bg-red-950/40'
              }`}
            >
              <Trash2 className="w-3 h-3" />
              {t('editor.deleteNote')}
            </button>
          </div>
        ) : null}

        {outOfRange > 0 && (
          <p className="mt-2 text-[10px] font-mono text-amber-500">
            {t('editor.outOfRange', { count: outOfRange })}
          </p>
        )}

        <div
          ref={scrollRef}
          style={{ touchAction: 'none' }}
          className="mt-3 flex-1 min-h-0 overflow-auto rounded-xl border border-[#2c3038] bg-black/20"
        >
          <div className="flex min-w-max">
            <div className={`sticky left-0 z-10 shrink-0 w-16 ${isLightMode ? 'bg-zinc-100' : 'bg-[#1b1d20]'}`}>
              <div className={`h-5 border-b ${isLightMode ? 'border-zinc-300' : 'border-[#2c3038]'}`} />
              {lanes.map((lane) => {
                const key = `${lane.bank}:${lane.pad}`;
                const active = auditioning.has(key);
                const mutedLane = mutedLanes.has(key);
                const soloLane = soloLanes.has(key);
                return (
                  <div
                    key={key}
                    className={`flex h-[18px] items-center border-b ${
                      isLightMode ? 'border-zinc-200' : 'border-[#23262b]'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`editor-lane-${lane.bank}-${lane.pad}`}
                      onClick={() => auditionPad(lane.bank, lane.pad)}
                      title={t('editor.auditionPad')}
                      className={`min-w-0 flex-1 px-1 text-left text-[9px] font-mono leading-[18px] cursor-pointer hover:text-amber-500 ${
                        active ? 'text-amber-500' : muted
                      }`}
                    >
                      {laneLabel(lane.bank, lane.pad)}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleLaneSet(setMutedLanes, key)}
                      data-testid={`editor-mute-${lane.bank}-${lane.pad}`}
                      title={t('editor.muteLane')}
                      aria-pressed={mutedLane}
                      className={`w-3 text-[8px] font-bold cursor-pointer ${
                        mutedLane ? 'text-red-400' : isLightMode ? 'text-zinc-400' : 'text-neutral-600'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleLaneSet(setSoloLanes, key)}
                      data-testid={`editor-solo-${lane.bank}-${lane.pad}`}
                      title={t('editor.soloLane')}
                      aria-pressed={soloLane}
                      className={`w-3 text-[8px] font-bold cursor-pointer ${
                        soloLane ? 'text-amber-400' : isLightMode ? 'text-zinc-400' : 'text-neutral-600'
                      }`}
                    >
                      S
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="relative" style={{ width: laneWidth }}>
              <div className={`flex h-5 border-b ${isLightMode ? 'border-zinc-300' : 'border-[#2c3038]'}`}>
                {Array.from({ length: bars }, (_, bar) => (
                  <button
                    key={bar}
                    type="button"
                    onClick={() => setCursorBar(bar)}
                    data-testid={`editor-bar-${bar + 1}`}
                    title={t('editor.barCursorHint')}
                    className={`text-[9px] font-mono leading-5 text-center border-r cursor-pointer ${
                      cursorBar === bar ? 'text-cyan-400 font-bold' : muted
                    } ${isLightMode ? 'border-zinc-300' : 'border-[#2c3038]'}`}
                    style={{ width: barPx }}
                  >
                    {bar + 1}
                  </button>
                ))}
              </div>

              {lanes.map((lane, laneIndex) => {
                const laneNotes = notesByLane.get(`${lane.bank}:${lane.pad}`) ?? [];
                return (
                  <div
                    key={`${lane.bank}:${lane.pad}`}
                    data-lane={`${lane.bank}:${lane.pad}`}
                    className={`relative h-[18px] border-b cursor-crosshair ${
                      isLightMode ? 'border-zinc-200' : 'border-[#23262b]'
                    }`}
                    style={{ backgroundImage: gridBg }}
                    onClick={(event) => {
                      if (draggingRef.current || justDraggedRef.current) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      const ratio = (event.clientX - rect.left) / rect.width;
                      const tick = Math.max(
                        0,
                        Math.min(
                          totalTicks - 1,
                          Math.round((ratio * totalTicks) / stepTicks) * stepTicks
                        )
                      );
                      setCursorTick(tick);
                      setCursorBar(Math.floor(tick / (numerator * 480)));
                    }}
                    onDoubleClick={(event) => {
                      if (draggingRef.current || justDraggedRef.current) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      const ratio = (event.clientX - rect.left) / rect.width;
                      addNote(lane.bank, lane.pad, ratio * totalTicks);
                    }}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const rect = event.currentTarget.getBoundingClientRect();
                      const clampTick = (value: number) =>
                        Math.max(
                          0,
                          Math.min(
                            totalTicks - 1,
                            Math.round(value / stepTicks) * stepTicks
                          )
                        );
                      const startTick = clampTick(
                        ((event.clientX - rect.left) / rect.width) * totalTicks
                      );
                      const startLane = laneIndex;
                      const startY = event.clientY;
                      let endTick = startTick;
                      let endLane = startLane;
                      let moved = false;
                      const onMove = (moveEvent: PointerEvent) => {
                        moved = true;
                        endTick = clampTick(
                          ((moveEvent.clientX - rect.left) / rect.width) * totalTicks
                        );
                        const deltaLane = Math.round(
                          (moveEvent.clientY - startY) / LANE_HEIGHT
                        );
                        endLane = Math.max(
                          0,
                          Math.min(lanes.length - 1, startLane + deltaLane)
                        );
                        setMarquee({ startTick, endTick, startLane, endLane });
                      };
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                        window.removeEventListener('pointercancel', onUp);
                        if (moved) {
                          const minTick = Math.min(startTick, endTick);
                          const maxTick = Math.max(startTick, endTick);
                          const minLane = Math.min(startLane, endLane);
                          const maxLane = Math.max(startLane, endLane);
                          const indices = notes
                            .map((note, index) => {
                              const noteLane = lanes.findIndex(
                                (item) => item.bank === note.bank && item.pad === note.pad
                              );
                              return note.tick >= minTick &&
                                note.tick <= maxTick &&
                                noteLane >= minLane &&
                                noteLane <= maxLane
                                ? index
                                : -1;
                            })
                            .filter((index) => index >= 0);
                          setSelectedNoteIndices(indices);
                          setSelectedNoteIndex(indices[0] ?? null);
                        } else {
                          setCursorTick(startTick);
                          setCursorBar(Math.floor(startTick / (numerator * 480)));
                        }
                        setMarquee(null);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                      window.addEventListener('pointercancel', onUp);
                    }}
                  >
                    {laneNotes.map((note) => {
                      const noteIndex = notes.indexOf(note);
                      const left = (note.tick / totalTicks) * laneWidth;
                      const width = Math.max(8, (note.gate / totalTicks) * laneWidth);
                      const opacity = 0.35 + (Math.min(127, note.velocity) / 127) * 0.65;
                      return (
                        <button
                          key={`note-${noteIndex}`}
                          type="button"
                          data-testid="editor-note"
                          data-note-tick={note.tick}
                          data-note-gate={note.gate}
                          onClick={(event) => {
                            // Selection is handled on pointer-up (including
                            // Ctrl/Cmd/Shift); a click here must not toggle it
                            // a second time.
                            event.stopPropagation();
                          }}
                          data-note
                          onPointerDown={(event) => {
                            if (event.button !== 0) return;
                            startNoteDrag(event, note, noteIndex, 'move');
                          }}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            if (draggingRef.current) return;
                            if (selectedNoteIndex === noteIndex) setSelectedNoteIndex(null);
                            removeNote(note);
                          }}
                          title={`${t('editor.noteAt', {
                            tick: note.tick,
                            gate: note.gate,
                            velocity: note.velocity,
                          })} — ${t('editor.resizeHint')}`}
                          className={`absolute top-[3px] h-3 rounded-sm bg-amber-500 hover:bg-amber-400 cursor-pointer ${
                            selectedNoteIndices.includes(noteIndex) ? 'ring-2 ring-white z-20' : ''
                          }`}
                          style={{ left, width, opacity }}
                        >
                          <span
                            data-testid="editor-note-move"
                            data-note
                            onPointerDown={(event) => startNoteDrag(event, note, noteIndex, 'move')}
                            onClick={(event) => event.stopPropagation()}
                            className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-ew-resize"
                            aria-hidden="true"
                          />
                          <span
                            data-testid="editor-note-resize"
                            data-note
                            onPointerDown={(event) => startNoteDrag(event, note, noteIndex, 'resize')}
                            onClick={(event) => event.stopPropagation()}
                            className="absolute right-0 top-0 z-10 h-full w-1.5 cursor-ew-resize"
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              {cursorBar >= 0 && cursorBar < bars && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-cyan-400/60"
                  style={{ left: cursorBar * barPx }}
                />
              )}
              {marquee && (() => {
                const minTick = Math.min(marquee.startTick, marquee.endTick);
                const maxTick = Math.max(marquee.startTick, marquee.endTick);
                const minLane = Math.min(marquee.startLane, marquee.endLane);
                const maxLane = Math.max(marquee.startLane, marquee.endLane);
                return (
                  <div
                    className="pointer-events-none absolute border border-cyan-400 bg-cyan-400/10"
                    style={{
                      left: (minTick / totalTicks) * laneWidth,
                      width: Math.max(1, ((maxTick - minTick) / totalTicks) * laneWidth),
                      top: 20 + minLane * LANE_HEIGHT,
                      height: Math.max(LANE_HEIGHT, (maxLane - minLane + 1) * LANE_HEIGHT),
                    }}
                  />
                );
              })()}
              {cursorTick !== null && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-cyan-300"
                  style={{ left: (Math.max(0, Math.min(totalTicks, cursorTick)) / totalTicks) * laneWidth }}
                />
              )}
              {playing && (
                <div
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-emerald-400"
                  style={{ left: playhead * laneWidth }}
                />
              )}
            </div>
          </div>
        </div>

        <p className={`mt-2 text-[9px] font-mono ${muted}`}>{t('editor.hint')}</p>
        {saveMessage && (
          <p className="mt-1 text-[10px] font-mono text-red-400" role="alert">
            {saveMessage}
          </p>
        )}

        <div className="flex gap-2 pt-3 mt-2 border-t border-black/10 dark:border-white/10">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 py-2 rounded-xl border text-xs font-mono cursor-pointer ${
              isLightMode
                ? 'bg-zinc-200 hover:bg-zinc-300 border-zinc-300 text-zinc-800'
                : 'bg-[#25282d] hover:bg-[#2e3238] border-neutral-700 text-neutral-300'
            }`}
          >
            {t('storage.close')}
          </button>
        </div>
      </div>
    </div>
  );
};
