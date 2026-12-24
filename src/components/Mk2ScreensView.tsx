import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { ArrowLeft, Download, Eraser, Library, Pencil, Play, RefreshCw, RotateCcw, Save, Square, Trash2, Upload, Usb, Wand2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { downloadBlob } from '../audio/exportService';

const W = 128;
const H = 64;
const SCALE = 5;

interface Picture {
  name: string;
  data: Uint8Array;
}

function bmpDataOffset(data: Uint8Array): number {
  return data[10] | (data[11] << 8) | (data[12] << 16) | (data[13] << 24);
}

function decodePicture(data: Uint8Array): { header: Uint8Array; bits: Uint8Array } | null {
  if (data.length < 64 || data[0] !== 0x42 || data[1] !== 0x4d) return null;
  const offset = bmpDataOffset(data);
  if (offset + 1024 > data.length) return null;
  const bits = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = H - 1 - y;
    for (let x = 0; x < W; x++) {
      const byte = data[offset + row * 16 + (x >> 3)];
      bits[y * W + x] = (byte >> (7 - (x & 7))) & 1;
    }
  }
  return { header: data.slice(0, offset), bits };
}

function encodePicture(header: Uint8Array, bits: Uint8Array): Uint8Array {
  const out = new Uint8Array(header.length + 1024);
  out.set(header, 0);
  const offset = header.length;
  for (let y = 0; y < H; y++) {
    const row = H - 1 - y;
    for (let x = 0; x < W; x++) {
      if (bits[y * W + x]) out[offset + row * 16 + (x >> 3)] |= 1 << (7 - (x & 7));
    }
  }
  return out;
}

/**
 * Standard 128 × 64 one-bit BMP header (62 bytes) used to create a screen
 * from scratch when the project has no PICTURE files yet.
 */
export function blankScreenBmpHeader(): Uint8Array {
  const out = new Uint8Array(62);
  const dataSize = 1024;
  const offset = 62;
  out[0] = 0x42;
  out[1] = 0x4d;
  const dv = new DataView(out.buffer);
  dv.setUint32(2, offset + dataSize, true); // file size
  dv.setUint32(10, offset, true); // pixel data offset
  dv.setUint32(14, 40, true); // DIB header size
  dv.setInt32(18, W, true);
  dv.setInt32(22, H, true);
  dv.setUint16(26, 1, true); // planes
  dv.setUint16(28, 1, true); // bits per pixel
  dv.setUint32(30, 0, true); // BI_RGB
  dv.setUint32(34, dataSize, true);
  dv.setInt32(38, 2835, true); // 72 dpi
  dv.setInt32(42, 2835, true);
  dv.setUint32(46, 2, true); // palette entries
  dv.setUint32(50, 2, true);
  // Palette: index 0 black, index 1 white (decodePicture maps 1 -> white).
  out.set([0, 0, 0, 0, 255, 255, 255, 0], 54);
  return out;
}

function frameGroup(name: string): 'startup' | 'screen_saver' | null {
  const match = /^(startup|screen_saver)_\d+\.bmp$/i.exec(name);
  return match ? (match[1].toLowerCase() as 'startup' | 'screen_saver') : null;
}

/** Draw a 128 × 64 one-bit frame into a canvas at the given integer scale. */
function drawBits(canvas: HTMLCanvasElement, bits: Uint8Array, scale: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const value = bits[i] === 1 ? 255 : 0;
    image.data[i * 4] = value;
    image.data[i * 4 + 1] = value;
    image.data[i * 4 + 2] = value;
    image.data[i * 4 + 3] = 255;
  }
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  off.getContext('2d')?.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, W * scale, H * scale);
  ctx.drawImage(off, 0, 0, W * scale, H * scale);
}

const LibraryThumb: React.FC<{
  data: string;
  isLightMode: boolean;
  small?: boolean;
  fluid?: boolean;
}> = ({ data, isLightMode, small = false, fluid = false }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const decoded = decodePicture(fromBase64(data));
    if (decoded) drawBits(canvas, decoded.bits, 1);
  }, [data]);
  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      className={`rounded border ${fluid ? 'block w-full' : 'shrink-0'} ${
        isLightMode ? 'border-zinc-300' : 'border-[#2c3038]'
      }`}
      style={
        fluid
          ? { imageRendering: 'pixelated', aspectRatio: '2 / 1' }
          : { width: small ? 48 : 96, height: small ? 24 : 48, imageRendering: 'pixelated' }
      }
    />
  );
};

interface LibraryEntry {
  id: string;
  name: string;
  kind: 'frame' | 'set';
  frames: string[];
}

const LIBRARY_KEY = 'sp-architect.screens.v1';

function loadLibrary(): LibraryEntry[] {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLibrary(entries: LibraryEntry[]) {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.slice(0, 40)));
  } catch {
    /* quota: keep going without the library */
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function pictureLabel(name: string, t: (key: string, vars?: Record<string, string | number>) => string) {
  const match = /^(startup|screen_saver)_(\d+)\.bmp$/i.exec(name);
  if (!match) return name;
  return `${match[1] === 'startup' ? t('screens.startup') : t('screens.saver')} ${match[2]}`;
}

interface Mk2ScreensViewProps {
  isLightMode?: boolean;
  projectIndex: number;
  /** iPad: pictures of a project imported locally (read/write, no machine). */
  localPictures?: { name: string; data: Uint8Array }[] | null;
  /** False on iOS/iPadOS: no vendor link, so hide the send-to-MK2 actions. */
  machineAvailable?: boolean;
  onSaveLocalPicture?: (name: string, data: Uint8Array) => void;
  projectName?: string;
  onBackToPads: () => void;
}

/**
 * MK2 screens: the two startup frames and the four screen-saver frames of the
 * project, 128 × 64 in one bit. Editing happens on the project copy; the file
 * lands in PICTURE/ so the ZIP and SD exports carry it.
 */
export const Mk2ScreensView: React.FC<Mk2ScreensViewProps> = ({
  isLightMode = false,
  projectIndex,
  localPictures = null,
  machineAvailable = true,
  onSaveLocalPicture,
  projectName,
  onBackToPads,
}) => {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [selected, setSelected] = useState(0);
  const [bits, setBits] = useState<Uint8Array>(() => new Uint8Array(W * H));
  const [original, setOriginal] = useState<Uint8Array>(() => new Uint8Array(W * H));
  const [header, setHeader] = useState<Uint8Array | null>(null);
  const [tool, setTool] = useState<'draw' | 'erase'>('draw');
  const [undoStack, setUndoStack] = useState<Uint8Array[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [screenTab, setScreenTab] = useState<'editor' | 'library'>('editor');
  const [threshold, setThreshold] = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [fit, setFit] = useState<'inside' | 'cover' | 'stretch'>('inside');
  const [dither, setDither] = useState(false);
  const [invertImport, setInvertImport] = useState(false);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [libraryName, setLibraryName] = useState('');
  const [librarySelectedId, setLibrarySelectedId] = useState<string | null>(null);
  const [libraryFrame, setLibraryFrame] = useState(0);
  const [libraryPlaying, setLibraryPlaying] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  // A late projectExtras reply must not overwrite frames opened from the
  // library (or any newer load).
  const loadTokenRef = useRef(0);
  const [previewOn, setPreviewOn] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  useEffect(() => {
    const entries = loadLibrary();
    setLibrary(entries);
    setLibrarySelectedId(entries[0]?.id ?? null);
  }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  const emptyFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const token = ++loadTokenRef.current;
    const bridge = window.spArchitectMk2;
    setLoading(true);
    setError(null);
    if (localPictures) {
      const list = localPictures
        .filter((picture) => /\.bmp$/i.test(picture.name))
        .map((picture) => ({ name: picture.name, data: new Uint8Array(picture.data) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      setPictures(list);
      setSelected(0);
      setLoading(false);
      return () => {
        alive = false;
      };
    }
    if (projectIndex < 1 || !bridge?.projectExtras) {
      setLoading(false);
      return () => {
        alive = false;
      };
    }
    void bridge
      .projectExtras(projectIndex)
      .then((res) => {
        if (!alive || loadTokenRef.current !== token) return;
        if (!res.ok) {
          setError(res.message || t('screens.failed'));
          return;
        }
        const list = (res.pictures || [])
          .filter((picture) => /\.bmp$/i.test(picture.name))
          .map((picture) => ({ name: picture.name, data: new Uint8Array(picture.data) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setPictures(list);
        setSelected(0);
      })
      .catch((err) => {
        if (alive && loadTokenRef.current === token) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [projectIndex, t, localPictures]);

  // A project copied without PICTURE files still has the six machine slots:
  // create them blank on first open so the list, the preview and the import
  // targets exist (2 startup + 4 screen saver), like on the MK2.
  const provisionedRef = useRef(false);
  useEffect(() => {
    if (!onSaveLocalPicture || !localPictures || localPictures.length > 0) return;
    if (provisionedRef.current) return;
    provisionedRef.current = true;
    const header = blankScreenBmpHeader();
    for (const name of [
      'startup_1.bmp',
      'startup_2.bmp',
      'screen_saver_1.bmp',
      'screen_saver_2.bmp',
      'screen_saver_3.bmp',
      'screen_saver_4.bmp',
    ]) {
      const data = new Uint8Array(header.length + 1024);
      data.set(header, 0);
      onSaveLocalPicture(name, data);
    }
  }, [localPictures, onSaveLocalPicture]);

  // Load the selected picture into the editor.
  useEffect(() => {
    const picture = pictures[selected];
    if (!picture) return;
    const decoded = decodePicture(picture.data);
    if (!decoded) {
      setHeader(null);
      return;
    }
    setHeader(decoded.header);
    setBits(decoded.bits.slice());
    setOriginal(decoded.bits.slice());
    setUndoStack([]);
    setStatus(null);
  }, [pictures, selected]);

  // Paint the editor canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) drawBits(canvas, bits, SCALE);
  }, [bits]);

  // Animation preview: the frames of the selected group (2 startup frames or
  // 4 screen-saver frames), looping in a small canvas. Host-side only.
  const previewGroup = useMemo(() => {
    const current = pictures[selected];
    const group = current ? frameGroup(current.name) : null;
    if (!group) return [];
    return pictures
      .filter((picture) => frameGroup(picture.name) === group)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [pictures, selected]);

  useEffect(() => {
    setPreviewOn(false);
    setPreviewIndex(0);
  }, [selected]);

  useEffect(() => {
    if (!previewOn || previewGroup.length < 2) return;
    const timer = window.setInterval(() => {
      setPreviewIndex((index) => (index + 1) % previewGroup.length);
    }, 250);
    return () => window.clearInterval(timer);
  }, [previewOn, previewGroup.length]);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const frame = previewGroup[previewOn ? previewIndex % previewGroup.length : 0];
    if (!frame) {
      canvas.getContext('2d')?.clearRect(0, 0, W * 2, H * 2);
      return;
    }
    const decoded = decodePicture(frame.data);
    if (decoded) drawBits(canvas, decoded.bits, 1);
  }, [previewGroup, previewIndex, previewOn]);

  const filteredLibrary = useMemo(() => {
    const query = librarySearch.trim().toLowerCase();
    if (!query) return library;
    return library.filter((entry) => entry.name.toLowerCase().includes(query));
  }, [library, librarySearch]);

  const librarySelected = useMemo(
    () => library.find((entry) => entry.id === librarySelectedId) ?? null,
    [library, librarySelectedId]
  );

  useEffect(() => {
    setLibraryFrame(0);
    setLibraryPlaying(false);
  }, [librarySelectedId]);

  useEffect(() => {
    if (!libraryPlaying || !librarySelected || librarySelected.frames.length < 2) return;
    const timer = window.setInterval(() => {
      setLibraryFrame((index) => (index + 1) % librarySelected.frames.length);
    }, 400);
    return () => window.clearInterval(timer);
  }, [libraryPlaying, librarySelected]);

  const paintAt = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * W);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * H);
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const index = y * W + x;
    const value = tool === 'draw' ? 1 : 0;
    if (bits[index] === value) return;
    setBits((prev) => {
      const next = prev.slice();
      next[index] = value;
      return next;
    });
  };

  const pushUndo = () => {
    setUndoStack((prev) => [...prev.slice(-19), bits.slice()]);
  };

  const undo = () => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setBits(last.slice());
      return prev.slice(0, -1);
    });
  };

  const applyAll = (value: number) => {
    pushUndo();
    setBits(() => new Uint8Array(W * H).fill(value));
  };

  const invert = () => {
    pushUndo();
    setBits((prev) => prev.map((v) => (v ? 0 : 1)));
  };

  const revert = () => {
    pushUndo();
    setBits(original.slice());
  };

  const importImage = async (file: File) => {
    let objectUrl: string | null = null;
    try {
      // Photos on iOS are often HEIC/HEIF: createImageBitmap refuses them in
      // WKWebView while <img> decodes them fine. Fall back to an <img>.
      let bitmap: ImageBitmap | HTMLImageElement;
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        objectUrl = URL.createObjectURL(file);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('image decode failed'));
          img.src = objectUrl as string;
        });
        bitmap = img;
      }
      const off = document.createElement('canvas');
      off.width = W;
      off.height = H;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      const sx = W / bitmap.width;
      const sy = H / bitmap.height;
      const scale = fit === 'stretch' ? 0 : fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
      if (fit === 'stretch') {
        ctx.drawImage(bitmap, 0, 0, W, H);
      } else {
        const dw = Math.max(1, Math.round(bitmap.width * scale));
        const dh = Math.max(1, Math.round(bitmap.height * scale));
        ctx.drawImage(bitmap, Math.floor((W - dw) / 2), Math.floor((H - dh) / 2), dw, dh);
      }
      const pixels = ctx.getImageData(0, 0, W, H).data;
      // Grayscale with brightness / contrast, then threshold (or dither).
      const gray = new Float32Array(W * H);
      const c = (contrast + 100) / 100;
      for (let i = 0; i < W * H; i++) {
        let luma = 0.299 * pixels[i * 4] + 0.587 * pixels[i * 4 + 1] + 0.114 * pixels[i * 4 + 2];
        if (invertImport) luma = 255 - luma;
        luma = (luma - 128) * c + 128 + brightness;
        gray[i] = Math.max(0, Math.min(255, luma));
      }
      const next = new Uint8Array(W * H);
      if (dither) {
        // Floyd-Steinberg, one bit per pixel.
        const buffer = Float32Array.from(gray);
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const index = y * W + x;
            const old = buffer[index];
            const value = old >= threshold ? 255 : 0;
            next[index] = value ? 1 : 0;
            const error = old - value;
            if (x + 1 < W) buffer[index + 1] += (error * 7) / 16;
            if (y + 1 < H) {
              if (x > 0) buffer[index + W - 1] += (error * 3) / 16;
              buffer[index + W] += (error * 5) / 16;
              if (x + 1 < W) buffer[index + W + 1] += error / 16;
            }
          }
        }
      } else {
        for (let i = 0; i < W * H; i++) next[i] = gray[i] >= threshold ? 1 : 0;
      }
      if (pictures.length === 0 || !header) {
        createLocalPicture(next);
        return;
      }
      pushUndo();
      setBits(next);
      setStatus(t('screens.imported'));
      void saveBitsToProject(next);
    } catch {
      setStatus(t('screens.importFailed'));
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  };

  /** Create a new screen in the project (used when PICTURE/ is empty). */
  const createLocalPicture = (nextBits: Uint8Array) => {
    if (!onSaveLocalPicture) return;
    const used = new Set(pictures.map((picture) => picture.name.toLowerCase()));
    let name = 'startup_1.bmp';
    for (let i = 1; i <= 99; i += 1) {
      const candidate = `startup_${i}.bmp`;
      if (!used.has(candidate.toLowerCase())) {
        name = candidate;
        break;
      }
    }
    const headerBytes = blankScreenBmpHeader();
    const data = encodePicture(headerBytes, nextBits);
    onSaveLocalPicture(name, data);
    const next = [...pictures, { name, data }].sort((a, b) => a.name.localeCompare(b.name));
    setHeader(headerBytes);
    setBits(nextBits.slice());
    setOriginal(nextBits.slice());
    setUndoStack([]);
    setSelected(next.findIndex((picture) => picture.name === name));
    setStatus(t('screens.imported'));
  };

  const saveFrameToLibrary = () => {
    const picture = pictures[selected];
    if (!encoded || !picture) return;
    const entry: LibraryEntry = {
      id: `f-${Date.now()}`,
      name: libraryName.trim() || pictureLabel(picture.name, t),
      kind: 'frame',
      frames: [toBase64(encoded)],
    };
    const next = [entry, ...library];
    setLibrary(next);
    saveLibrary(next);
    setLibrarySelectedId(entry.id);
    setLibraryName('');
    setStatus(t('screens.savedToLibrary'));
  };

  const saveSetToLibrary = () => {
    if (!header) return;
    const frames = pictures.map((picture) => {
      const decoded = decodePicture(picture.data);
      const bitsToSave = picture.name === pictures[selected]?.name ? bits : decoded?.bits;
      return toBase64(encodePicture(header, bitsToSave ?? new Uint8Array(W * H)));
    });
    const entry: LibraryEntry = {
      id: `s-${Date.now()}`,
      name: libraryName.trim() || projectName || t('screens.set'),
      kind: 'set',
      frames,
    };
    const next = [entry, ...library];
    setLibrary(next);
    saveLibrary(next);
    setLibrarySelectedId(entry.id);
    setLibraryName('');
    setStatus(t('screens.savedToLibrary'));
  };

  const applyLibraryEntry = async (entry: LibraryEntry) => {
    const bridge = window.spArchitectMk2;
    if (!bridge?.savePicture || pictures.length === 0) return;
    const targets = entry.kind === 'set' ? pictures : [pictures[selected]];
    const frames = entry.frames;
    const updated: Picture[] = [];
    for (let i = 0; i < targets.length && i < frames.length; i++) {
      const data = fromBase64(frames[i]);
      const res = await bridge.savePicture(projectIndex, targets[i].name, data);
      if (res.ok) updated.push({ ...targets[i], data });
    }
    if (updated.length > 0) {
      setPictures((prev) =>
        prev.map((item) => updated.find((next) => next.name === item.name) ?? item)
      );
      setStatus(t('screens.libraryApplied', { count: updated.length }));
    } else {
      setStatus(t('screens.applyFailed'));
    }
  };

  const deleteLibraryEntry = (id: string) => {
    const next = library.filter((entry) => entry.id !== id);
    setLibrary(next);
    saveLibrary(next);
    if (librarySelectedId === id) setLibrarySelectedId(next[0]?.id ?? null);
  };

  const libraryFrameNames = (entry: LibraryEntry): string[] => {
    if (entry.kind === 'set') {
      return entry.frames.map((_, index) =>
        index < 2 ? `startup_${index + 1}.bmp` : `screen_saver_${index - 1}.bmp`
      );
    }
    return [`${entry.name.replace(/[^\w.-]+/g, '_') || 'screen'}.bmp`];
  };

  const openLibraryInEditor = (entry: LibraryEntry) => {
    if (entry.frames.length === 0) return;
    const names =
      entry.frames.length === pictures.length && pictures.length > 0
        ? pictures.map((picture) => picture.name)
        : libraryFrameNames(entry);
    const list: Picture[] = entry.frames.map((data, index) => ({
      name: names[index] ?? `screen_saver_${index + 1}.bmp`,
      data: fromBase64(data),
    }));
    loadTokenRef.current += 1;
    setPictures(list);
    setSelected(0);
    setScreenTab('editor');
    setError(null);
    setLoading(false);
    setStatus(t('screens.openedInEditor'));
  };

  const saveLibraryEntryFile = async (entry: LibraryEntry) => {
    if (entry.frames.length === 0) return;
    const names = libraryFrameNames(entry);
    if (entry.frames.length === 1) {
      const bytes = fromBase64(entry.frames[0]);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      downloadBlob(new Blob([buffer], { type: 'image/bmp' }), names[0]);
      return;
    }
    const zip = new JSZip();
    entry.frames.forEach((frame, index) => {
      zip.file(names[index] ?? `image_${index + 1}.bmp`, fromBase64(frame));
    });
    const blob = await zip.generateAsync({ type: 'blob' });
    const base = entry.name.replace(/[^\w.-]+/g, '_') || 'screens';
    downloadBlob(blob, `${base}.zip`);
  };

  const encoded = useMemo(() => {
    if (!header) return null;
    return encodePicture(header, bits);
  }, [header, bits]);

  const saveFile = () => {
    const picture = pictures[selected];
    if (!encoded || !picture) return;
    const buffer = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) as ArrayBuffer;
    downloadBlob(new Blob([buffer], { type: 'image/bmp' }), picture.name);
  };

  const applyToProject = async () => {
    const picture = pictures[selected];
    if (!encoded || !picture) return;
    const bridge = window.spArchitectMk2;
    if (localPictures) {
      onSaveLocalPicture?.(picture.name, encoded.slice());
      setPictures((prev) =>
        prev.map((item) => (item.name === picture.name ? { ...item, data: encoded.slice() } : item))
      );
      setOriginal(bits.slice());
      setStatus(t('screens.applied'));
      return;
    }
    if (!bridge?.savePicture) return;
    const res = await bridge.savePicture(projectIndex, picture.name, encoded);
    if (res.ok) {
      setPictures((prev) =>
        prev.map((item) => (item.name === picture.name ? { ...item, data: encoded.slice() } : item))
      );
      setOriginal(bits.slice());
      setStatus(t('screens.applied'));
    } else {
      setStatus(res.message || t('screens.applyFailed'));
    }
  };

  // An imported image is immediately written to the project copy: importing is
  // an edit, and the user should not have to press Apply afterwards.
  const saveBitsToProject = async (nextBits: Uint8Array) => {
    const picture = pictures[selected];
    if (!header || !picture) return;
    const bridge = window.spArchitectMk2;
    if (localPictures) {
      const data = encodePicture(header, nextBits);
      onSaveLocalPicture?.(picture.name, data);
      setPictures((prev) =>
        prev.map((item) => (item.name === picture.name ? { ...item, data } : item))
      );
      setOriginal(nextBits.slice());
      setStatus(t('screens.applied'));
      return;
    }
    if (!bridge?.savePicture) return;
    const data = encodePicture(header, nextBits);
    const res = await bridge.savePicture(projectIndex, picture.name, data);
    if (res.ok) {
      setPictures((prev) =>
        prev.map((item) => (item.name === picture.name ? { ...item, data } : item))
      );
      setOriginal(nextBits.slice());
      setStatus(t('screens.applied'));
    } else {
      setStatus(res.message || t('screens.applyFailed'));
    }
  };

  // Write frames straight into the project on the MK2 over USB: no ZIP, no
  // card, no whole-project copy. A batch of six reloads the project once.
  const sendToDevice = async (all = false) => {
    if (localPictures) {
      setStatus(t('patterns.localOnly'));
      return;
    }
    const bridge = window.spArchitectMk2;
    const current = pictures[selected];
    if (!encoded || !current || !bridge?.writeProjectFile || sending) return;
    const targets = all
      ? pictures.map((picture, index) => ({
          name: picture.name,
          bytes: index === selected ? encoded : picture.data,
        }))
      : [{ name: current.name, bytes: encoded }];
    setSending(true);
    setStatus(t('screens.sending'));
    try {
      for (let i = 0; i < targets.length; i++) {
        const res = await bridge.writeProjectFile({
          project: projectIndex,
          folder: 'PICTURE',
          name: targets[i].name,
          bytes: targets[i].bytes,
          reload: i === targets.length - 1,
        });
        if (!res.ok) {
          setStatus(
            res.reason === 'not-connected'
              ? t('screens.sendNoLink')
              : res.message || t('screens.sendFailed')
          );
          return;
        }
      }
      // Keep the local project copy in step, so the ZIP and SD exports carry
      // exactly what the machine now holds.
      await bridge.savePicture?.(projectIndex, current.name, encoded);
      setPictures((prev) =>
        prev.map((item) =>
          item.name === current.name ? { ...item, data: encoded.slice() } : item
        )
      );
      setOriginal(bits.slice());
      setStatus(
        targets.length > 1
          ? t('screens.sentAllToMk2', { count: targets.length })
          : t('screens.sentToMk2')
      );
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const card = isLightMode ? 'bg-white border-zinc-300' : 'bg-[#171a1e] border-[#2c3038]';
  const muted = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const btn = `inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
    isLightMode
      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
  }`;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 p-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="font-['Chakra_Petch',_sans-serif] font-bold text-sm tracking-wide">
            {t('screens.title')}
          </h2>
          <span className={`text-[11px] font-mono truncate ${muted}`}>{projectName || ''}</span>
        </div>
        <button type="button" onClick={onBackToPads} className={btn}>
          <ArrowLeft className="w-3 h-3" />
          {t('patterns.backToPads')}
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        {([
          ['editor', 'screens.tab.editor', Pencil],
          ['library', 'screens.tab.library', Library],
        ] as const).map(([id, key, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setScreenTab(id)}
            aria-pressed={screenTab === id}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
              screenTab === id
                ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                : isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-600'
                  : 'bg-neutral-900 border-neutral-700 text-neutral-400'
            }`}
          >
            <Icon className="w-3 h-3" />
            {t(key)}
          </button>
        ))}
      </div>

      {projectIndex < 1 ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>{t('patterns.noProject')}</div>
      ) : loading ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>{t('screens.loading')}</div>
      ) : error ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} text-red-400`}>{error}</div>
      ) : pictures.length === 0 ? (
        <div className={`rounded-xl border p-6 text-[11px] font-mono ${card} ${muted}`}>
          <p>{t('screens.empty')}</p>
          {onSaveLocalPicture && (
            <>
              <p className="mt-2">{t('screens.emptyHint')}</p>
              <input
                ref={emptyFileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importImage(file);
                  event.target.value = '';
                }}
              />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => emptyFileRef.current?.click()}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-bold cursor-pointer ${
                    isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                  }`}
                >
                  <Upload className="w-3 h-3" />
                  {t('screens.import')}
                </button>
                <button
                  type="button"
                  onClick={() => createLocalPicture(new Uint8Array(W * H))}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-bold cursor-pointer ${
                    isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  {t('screens.newBlank')}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        screenTab === 'editor' && (
        <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-2">
          <div className={`rounded-xl border p-1.5 overflow-y-auto ${card}`}>
            {pictures.map((picture, index) => (
              <button
                key={picture.name}
                type="button"
                onClick={() => setSelected(index)}
                className={`w-full mb-1 rounded-lg border px-2 py-1.5 text-left text-[10px] font-mono cursor-pointer ${
                  index === selected
                    ? 'bg-amber-500/20 border-amber-500 text-amber-500'
                    : isLightMode
                    ? 'bg-zinc-50 border-zinc-300 text-zinc-700 hover:bg-amber-50'
                    : 'bg-[#202329] border-[#343941] text-neutral-300 hover:bg-[#262b31]'
                }`}
              >
                {pictureLabel(picture.name, t)}
              </button>
            ))}
            {previewGroup.length > 1 && (
              <div className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg border p-2 ${
                isLightMode ? 'border-zinc-300 bg-white/60' : 'border-[#2c3038] bg-black/20'
              }`}>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewIndex(0);
                    setPreviewOn((value) => !value);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold cursor-pointer ${
                    previewOn
                      ? 'bg-amber-500 border-amber-500 text-black hover:bg-amber-400'
                      : isLightMode
                      ? 'bg-white border-zinc-300 text-zinc-700 hover:bg-amber-50'
                      : 'bg-neutral-900 border-neutral-700 text-neutral-200 hover:bg-neutral-800'
                  }`}
                >
                  {previewOn ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  {previewOn ? t('screens.previewStop') : t('screens.preview')}
                </button>
                <canvas
                  ref={previewRef}
                  width={W}
                  height={H}
                  className="rounded border border-[#2c3038]"
                  style={{ width: W, height: H, imageRendering: 'pixelated' }}
                />
                <span className={`text-[9px] font-mono ${muted}`}>
                  {t('screens.previewHint', { count: previewGroup.length })}
                </span>
              </div>
            )}

          </div>

          <div className={`rounded-xl border p-3 overflow-auto ${card}`}>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              <button
                type="button"
                onClick={() => setTool('draw')}
                className={`${btn} ${tool === 'draw' ? 'ring-2 ring-amber-400' : ''}`}
              >
                <Pencil className="w-3 h-3" />
                {t('screens.draw')}
              </button>
              <button
                type="button"
                onClick={() => setTool('erase')}
                className={`${btn} ${tool === 'erase' ? 'ring-2 ring-amber-400' : ''}`}
              >
                <Eraser className="w-3 h-3" />
                {t('screens.erase')}
              </button>
              <button type="button" onClick={invert} className={btn}>
                <Wand2 className="w-3 h-3" />
                {t('screens.invert')}
              </button>
              <button type="button" onClick={() => applyAll(0)} className={btn}>
                <Trash2 className="w-3 h-3" />
                {t('screens.clear')}
              </button>
              <button type="button" onClick={() => applyAll(1)} className={btn}>
                <Save className="w-3 h-3" />
                {t('screens.fill')}
              </button>
              <button type="button" onClick={undo} disabled={undoStack.length === 0} className={`${btn} ${undoStack.length === 0 ? 'opacity-40' : ''}`}>
                <RotateCcw className="w-3 h-3" />
                {t('screens.undo')}
              </button>
              <button type="button" onClick={revert} className={btn}>
                <RefreshCw className="w-3 h-3" />
                {t('screens.revert')}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-2 text-[10px] font-mono">
              <label className={muted}>
                {t('screens.fit')}
                <select
                  value={fit}
                  onChange={(event) => setFit(event.target.value as 'inside' | 'cover' | 'stretch')}
                  className={`ml-1 rounded border px-1 py-0.5 ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-900 border-neutral-700'
                  }`}
                >
                  <option value="inside">{t('screens.fit.inside')}</option>
                  <option value="cover">{t('screens.fit.cover')}</option>
                  <option value="stretch">{t('screens.fit.stretch')}</option>
                </select>
              </label>
              <label className={muted}>
                {t('screens.brightness')}
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={brightness}
                  onChange={(event) => setBrightness(Number(event.target.value))}
                  className="ml-1 align-middle w-20"
                />
              </label>
              <label className={muted}>
                {t('screens.contrast')}
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={contrast}
                  onChange={(event) => setContrast(Number(event.target.value))}
                  className="ml-1 align-middle w-20"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <input type="checkbox" checked={dither} onChange={(event) => setDither(event.target.checked)} />
                {t('screens.dither')}
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={invertImport}
                  onChange={(event) => setInvertImport(event.target.checked)}
                />
                {t('screens.invertImport')}
              </label>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void importImage(file);
                  event.target.value = '';
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className={btn}>
                <Upload className="w-3 h-3" />
                {t('screens.import')}
              </button>
              <label className={`text-[10px] font-mono ${muted}`}>
                {t('screens.threshold')} {threshold}
                <input
                  type="range"
                  min={16}
                  max={240}
                  value={threshold}
                  onChange={(event) => setThreshold(Number(event.target.value))}
                  className="ml-1 align-middle w-24"
                />
              </label>
              <button type="button" onClick={saveFile} className={btn}>
                <Download className="w-3 h-3" />
                {t('screens.save')}
              </button>
              <button
                type="button"
                onClick={() => void applyToProject()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold bg-amber-500 border-amber-500 text-black hover:bg-amber-400 cursor-pointer"
              >
                <Save className="w-3 h-3" />
                {t('screens.apply')}
              </button>
              {machineAvailable && (
                <>
                  <button
                    type="button"
                    onClick={() => void sendToDevice(false)}
                    disabled={sending}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 cursor-pointer disabled:opacity-50"
                  >
                    <Usb className="w-3 h-3" />
                    {sending ? t('screens.sending') : t('screens.sendToMk2')}
                  </button>
                  {pictures.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void sendToDevice(true)}
                      disabled={sending}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold border-emerald-500/50 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/15 cursor-pointer disabled:opacity-50"
                    >
                      <Usb className="w-3 h-3" />
                      {t('screens.sendAllToMk2')}
                    </button>
                  )}
                </>
              )}
            </div>

            <canvas
              ref={canvasRef}
              width={W * SCALE}
              height={H * SCALE}
              onMouseDown={(event) => {
                pushUndo();
                paintAt(event);
              }}
              onMouseMove={(event) => {
                if (event.buttons !== 1) return;
                paintAt(event);
              }}
              className="rounded border border-[#2c3038] cursor-crosshair"
              style={{
                // Keep the whole 128×64 screen visible without a huge canvas
                // eating the portrait viewport.
                maxWidth: '100%',
                maxHeight: '42vh',
                width: 'auto',
                height: 'auto',
                imageRendering: 'pixelated',
              }}
            />

            {status && <p className="mt-2 text-[10px] font-mono text-emerald-500">{status}</p>}
            <p className={`mt-2 text-[10px] font-mono ${muted}`}>{t('screens.hint')}</p>
          </div>
        </div>
        )
      )}

      {screenTab === 'library' && (
        <div className={`flex-1 min-h-0 overflow-y-auto rounded-xl border p-3 ${card}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              value={libraryName}
              onChange={(event) => setLibraryName(event.target.value)}
              placeholder={t('screens.libraryName')}
              className={`px-2 py-1.5 rounded-lg border text-[11px] font-mono flex-1 min-w-40 ${
                isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-700'
              }`}
            />
            <button type="button" onClick={saveFrameToLibrary} disabled={!encoded || !pictures[selected]} className={btn}>
              {t('screens.saveFrame')}
            </button>
            <button type="button" onClick={saveSetToLibrary} disabled={!header || pictures.length === 0} className={btn}>
              {t('screens.saveSet')}
            </button>
          </div>

          {library.length === 0 ? (
            <p className={`py-6 text-center text-[11px] font-mono ${muted}`}>{t('screens.emptyLibrary')}</p>
          ) : (
            <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_21rem]">
              <div className="min-w-0">
                <input
                  value={librarySearch}
                  onChange={(event) => setLibrarySearch(event.target.value)}
                  placeholder={t('screens.searchLibrary')}
                  className={`mb-2 w-full px-2 py-1.5 rounded-lg border text-[11px] font-mono ${
                    isLightMode ? 'bg-white border-zinc-300' : 'bg-neutral-950 border-neutral-700'
                  }`}
                />
                <div className="space-y-2">
                  {filteredLibrary.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => setLibrarySelectedId(entry.id)}
                      className={`block w-full rounded-lg border p-2 text-left cursor-pointer transition-colors ${
                        entry.id === librarySelectedId
                          ? 'border-amber-500 ring-1 ring-amber-400 bg-amber-500/5'
                          : isLightMode
                            ? 'border-zinc-300 bg-white/60 hover:border-zinc-400'
                            : 'border-[#2c3038] bg-black/20 hover:border-[#4a4f57]'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-mono">
                        <span className="truncate font-bold">{entry.name}</span>
                        <span className={`shrink-0 ${muted}`}>
                          {entry.frames.length === 1
                            ? t('screens.oneImage')
                            : t('screens.images', { count: entry.frames.length })}
                        </span>
                      </div>
                      <div
                        className={`grid gap-1 ${
                          entry.frames.length > 1 ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-1 max-w-[45%]'
                        }`}
                      >
                        {entry.frames.slice(0, 6).map((frame, frameIndex) => (
                          <LibraryThumb key={frameIndex} data={frame} isLightMode={isLightMode} fluid />
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={`min-w-0 rounded-lg border p-2 ${
                  isLightMode ? 'border-zinc-300 bg-white/60' : 'border-[#2c3038] bg-black/20'
                }`}
              >
                {librarySelected ? (
                  <>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <h4 className="truncate text-xs font-bold">{librarySelected.name}</h4>
                      <span className={`shrink-0 text-[10px] font-mono ${muted}`}>
                        {librarySelected.frames.length === 1
                          ? t('screens.oneImage')
                          : t('screens.images', { count: librarySelected.frames.length })}
                      </span>
                    </div>
                    <div className="mx-auto w-full max-w-[17rem] overflow-hidden rounded border border-neutral-700 bg-black">
                      <LibraryThumb
                        data={librarySelected.frames[libraryFrame] ?? librarySelected.frames[0]}
                        isLightMode={isLightMode}
                        fluid
                      />
                    </div>
                    {librarySelected.frames.length > 1 && (
                      <div className="mt-1 flex items-center gap-2 text-[10px] font-mono">
                        <button
                          type="button"
                          onClick={() => setLibraryPlaying((value) => !value)}
                          className={btn}
                        >
                          {libraryPlaying ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          {libraryPlaying ? t('screens.previewStop') : t('screens.preview')}
                        </button>
                        <span className={muted}>
                          {libraryFrame + 1} / {librarySelected.frames.length}
                        </span>
                      </div>
                    )}
                    <div className={`mt-2 grid gap-1 ${librarySelected.frames.length > 1 ? 'grid-cols-6' : 'grid-cols-1 max-w-[50%]'}`}>
                      {librarySelected.frames.map((frame, frameIndex) => (
                        <button
                          key={frameIndex}
                          type="button"
                          onClick={() => {
                            setLibraryFrame(frameIndex);
                            setLibraryPlaying(false);
                          }}
                          className={`rounded cursor-pointer ${
                            frameIndex === libraryFrame ? 'ring-2 ring-amber-400' : ''
                          }`}
                        >
                          <LibraryThumb data={frame} isLightMode={isLightMode} fluid />
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => void applyLibraryEntry(librarySelected)}
                        className="px-2 py-1 rounded-lg border text-[10px] font-mono font-bold bg-amber-500 border-amber-500 text-black hover:bg-amber-400 cursor-pointer"
                      >
                        {t('screens.applyLibrary')}
                      </button>
                      <div className="grid grid-cols-2 gap-1">
                        <button type="button" onClick={() => openLibraryInEditor(librarySelected)} className={btn}>
                          {t('screens.openInEditor')}
                        </button>
                        <button type="button" onClick={() => void saveLibraryEntryFile(librarySelected)} className={btn}>
                          {t('screens.saveAsFile')}
                        </button>
                      </div>
                      <button type="button" onClick={() => deleteLibraryEntry(librarySelected.id)} className={btn}>
                        {t('screens.delete')}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className={`py-6 text-center text-[11px] font-mono ${muted}`}>
                    {t('screens.selectEntry')}
                  </p>
                )}
              </div>
            </div>
          )}
          <p className={`mt-2 text-[9px] font-mono ${muted}`}>{t('screens.libraryNote')}</p>
        </div>
      )}
    </div>
  );
};
