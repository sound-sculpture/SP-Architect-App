/**
 * Streaming card export for iPadOS.
 *
 * The ZIP-in-memory path has a size cap (the archive, the unzipped entries and
 * their base64 copies all live at once). Here every file is written to the app
 * cache in 4 MB chunks as soon as it is produced, then the whole folder is
 * handed to Files, which copies it to the SD card / external drive in the
 * background. Memory stays flat; the only limits are free space and time.
 *
 * Inactive everywhere else: `nativeAudio`/Capacitor are absent on Mac, Windows
 * and the browser.
 */
import { blobToBase64, capacitorGlobal } from './nativeAudio';

interface SpaFilesPlugin {
  beginExport(options: { name: string }): Promise<{ name: string }>;
  writeFile(options: {
    name: string;
    path: string;
    base64: string;
    append?: boolean;
  }): Promise<{ bytes: number }>;
  presentExport(options: { name: string }): Promise<{ ok: boolean; cancelled?: boolean }>;
  presentFile?(options: { name: string; file: string }): Promise<{ ok: boolean; cancelled?: boolean }>;
  /** Android folder-first destination: pick once, stream chunks to the SAF tree. */
  pickFolder?(options?: { sandbox?: boolean }): Promise<{ id?: string; name?: string; cancelled?: boolean }>;
  writeToFolder?(options: {
    id: string;
    path: string;
    base64: string;
    append?: boolean;
  }): Promise<{ bytes: number }>;
  endFolder?(options: { id: string }): Promise<unknown>;
  clear(): Promise<void>;
}

const CHUNK_BYTES = 4 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  // Chunked to stay under the argument limit of String.fromCharCode.
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export interface NativeExportSink {
  /** `append` keeps writing to an existing file (ZIP parts, chunked files). */
  write(path: string, data: Uint8Array | Blob, append?: boolean): Promise<void>;
  /** `file` selects presentFile (single file, e.g. ZIP) when supported. */
  finish(file?: string): Promise<boolean>;
  abort(): Promise<void>;
}

/**
 * `file` is a single-file export (ZIP): always cache then presentFile.
 * `auto` is a card/folder tree: on Android, `presentExport` is unsupported, so
 * the SAF folder picker is used once and every entry is streamed straight into
 * the chosen tree (DocumentsUI cannot pick a destination folder after the fact).
 */
export type NativeExportMode = 'file' | 'auto';

function plugin(): SpaFilesPlugin | null {
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return null;
  const p = cap.Plugins?.SpaFiles as SpaFilesPlugin | undefined;
  return p?.writeFile ? p : null;
}

export function nativeSinkAvailable(): boolean {
  return plugin() !== null;
}

/** Open a streaming export. Null when the native plugin is not available. */
export function openNativeExport(name: string, mode: NativeExportMode = 'auto'): NativeExportSink | null {
  const files = plugin();
  if (!files) return null;
  const safe = name.replace(/[^\w .-]+/g, '_').slice(0, 80) || 'SP-Architect';
  const cap = capacitorGlobal();
  const folderMode =
    mode === 'auto' &&
    cap?.getPlatform?.() === 'android' &&
    typeof files.pickFolder === 'function' &&
    typeof files.writeToFolder === 'function' &&
    typeof files.endFolder === 'function';

  if (folderMode) {
    let folder: Promise<string | null> | null = null;
    const ensureFolder = () => {
      if (!folder) {
        folder = (async () => {
          try {
            const picked = await files.pickFolder!();
            if (!picked || picked.cancelled || !picked.id) return null;
            console.info('[nativeStream] folder picked:', picked.name || picked.id);
            return picked.id;
          } catch (err) {
            console.warn('native folder picker failed:', err);
            return null;
          }
        })();
      }
      return folder;
    };
    const endFolder = async (id: string) => {
      try {
        await files.endFolder!({ id });
      } catch {
        /* ignore */
      }
    };
    return {
      async write(path, data, append = false) {
        const id = await ensureFolder();
        if (!id) return; // cancelled: keep the UI flow calm, finish() returns false
        const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
        let offset = 0;
        while (offset < blob.size || (blob.size === 0 && offset === 0)) {
          const slice = blob.slice(offset, Math.min(blob.size, offset + CHUNK_BYTES));
          const base64 = await blobToBase64(slice);
          await files.writeToFolder!({
            id,
            path,
            base64,
            append: append || offset > 0,
          });
          offset += CHUNK_BYTES;
          if (blob.size === 0) break;
        }
      },
      async finish() {
        const id = await ensureFolder();
        if (!id) return false;
        await endFolder(id);
        return true;
      },
      async abort() {
        const id = await folder;
        if (id) await endFolder(id);
      },
    };
  }

  const start = files.beginExport({ name: safe });

  return {
    async write(path, data, append = false) {
      await start;
      const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
      let offset = 0;
      while (offset < blob.size || (blob.size === 0 && offset === 0)) {
        const slice = blob.slice(offset, Math.min(blob.size, offset + CHUNK_BYTES));
        const base64 = await blobToBase64(slice);
        await files.writeFile({
          name: safe,
          path,
          base64,
          append: append || offset > 0,
        });
        offset += CHUNK_BYTES;
        if (blob.size === 0) break;
      }
    },
    async finish(file?: string) {
      await start;
      try {
        if (file && typeof files.presentFile === 'function') {
          const res = await files.presentFile({ name: safe, file });
          return !!res?.ok;
        }
        const res = await files.presentExport({ name: safe });
        return !!res?.ok;
      } catch {
        return false;
      }
    },
    async abort() {
      try {
        await files.clear();
      } catch {
        /* ignore */
      }
    },
  };
}

/** Same, but from an already-built entry list (MK2, SP-555). */
export async function writeEntriesNative(
  name: string,
  entries: Array<{ path: string; data: Uint8Array | Blob }>,
  onProgress?: (done: number, total: number, file: string) => void
): Promise<boolean> {
  const sink = openNativeExport(name);
  if (!sink) return false;
  try {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      await sink.write(entry.path, entry.data);
      if (onProgress) onProgress(i + 1, entries.length, entry.path);
    }
    return await sink.finish();
  } catch (err) {
    console.warn('native card write failed:', err);
    await sink.abort();
    return false;
  }
}
