/**
 * Saving files on iPad.
 *
 * WKWebView ignores `a[download]` with a `blob:` URL, so an exported ZIP
 * simply never reaches Files. Inside the Capacitor app we write the blob to
 * the app cache with the Filesystem plugin, then open the iOS share sheet
 * (Save to Files, AirDrop, iCloud Drive…).
 *
 * No-op in the Electron builds and in a browser, where the normal download
 * path keeps working.
 */
import JSZip from 'jszip';
import { blobToBase64, capacitorGlobal } from './nativeAudio';

interface FilesystemPlugin {
  writeFile(options: {
    path: string;
    data: string;
    directory?: string;
    recursive?: boolean;
  }): Promise<{ uri: string }>;
}

interface SharePlugin {
  share(options: { title?: string; url?: string; files?: string[]; dialogTitle?: string }): Promise<unknown>;
}

export interface SaveFilesPlugin {
  beginExport(options: { name: string }): Promise<{ name: string }>;
  writeFile(options: {
    name: string;
    path: string;
    base64: string;
    append?: boolean;
  }): Promise<{ bytes: number }>;
  presentFile?(options: { name: string; file: string }): Promise<{ ok: boolean; cancelled?: boolean }>;
  /** Direct-to-folder streaming (large .spa): pick once, then write chunks. */
  pickFolder?(options?: { sandbox?: boolean }): Promise<{ id?: string; name?: string; cancelled?: boolean }>;
  writeToFolder?(options: {
    id: string;
    path: string;
    base64: string;
    append?: boolean;
  }): Promise<{ bytes: number }>;
  endFolder?(options: { id: string; deletePath?: string }): Promise<unknown>;
}

/** Above this size the base64 hop would cost more than the export itself. */
const MAX_NATIVE_SAVE_BYTES = 180 * 1024 * 1024;

/**
 * iPhone/iPad: write the file in 4 MB chunks to the plugin cache, then let the
 * user choose the destination with the native Files picker. No size cap and a
 * real "Save As" instead of the share sheet.
 */
async function saveBlobViaPicker(blob: Blob, filename: string): Promise<boolean> {
  const plugin = getSpaFilesPlugin();
  if (!plugin) return false;

  // Folder-first: the user picks the destination, then the bytes are streamed
  // straight into it. No cache copy, so file size is limited by free space.
  if (plugin.pickFolder && plugin.writeToFolder && plugin.endFolder) {
    let id: string | undefined;
    try {
      const picked = await plugin.pickFolder();
      if (!picked || picked.cancelled || !picked.id) return false;
      id = picked.id;
      const CHUNK = 4 * 1024 * 1024;
      for (let offset = 0; offset < blob.size; offset += CHUNK) {
        const slice = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
        const base64 = await blobToBase64(slice);
        await plugin.writeToFolder({
          id,
          path: filename,
          base64,
          append: offset > 0,
        });
      }
      await plugin.endFolder({ id });
      return true;
    } catch (err) {
      if (id) {
        try {
          await plugin.endFolder({ id, deletePath: filename });
        } catch {
          /* best effort */
        }
      }
      console.warn('native folder save failed:', err);
      return false;
    }
  }

  if (!plugin.beginExport || !plugin.writeFile || !plugin.presentFile) return false;
  const folder = `export-${Date.now()}`;
  try {
    await plugin.beginExport({ name: folder });
    const CHUNK = 4 * 1024 * 1024;
    let offset = 0;
    let append = false;
    while (offset < blob.size) {
      const slice = blob.slice(offset, Math.min(offset + CHUNK, blob.size));
      const base64 = await blobToBase64(slice);
      await plugin.writeFile({ name: folder, path: filename, base64, append });
      append = true;
      offset += CHUNK;
    }
    await plugin.presentFile({ name: folder, file: filename });
    return true;
  } catch (err) {
    console.warn('native picker save failed:', err);
    return false;
  }
}

export async function saveBlobNative(blob: Blob, filename: string): Promise<boolean> {
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return false;
  if (blob.size <= 0) return false;

  // Preferred: the Files picker (choose the folder, no 180 MB ceiling).
  if (await saveBlobViaPicker(blob, filename)) return true;

  const plugins = cap.Plugins ?? {};
  const fs = plugins.Filesystem as FilesystemPlugin | undefined;
  const share = plugins.Share as SharePlugin | undefined;
  if (!fs?.writeFile || !share?.share) return false;
  if (blob.size > MAX_NATIVE_SAVE_BYTES) return false;

  try {
    const base64 = await blobToBase64(blob);
    // Documents, not CACHE: the file survives the share sheet and shows up in
    // Files > On My iPad > SP Architect.
    let uri = '';
    try {
      const written = await fs.writeFile({
        path: filename,
        data: base64,
        directory: 'DOCUMENTS',
        recursive: true,
      });
      uri = written?.uri ?? '';
    } catch {
      /* fall back to the cache below */
    }
    if (!uri) {
      const cached = await fs.writeFile({
        path: filename,
        data: base64,
        directory: 'CACHE',
        recursive: true,
      });
      uri = cached?.uri ?? '';
    }
    if (!uri) return false;
    // `files` is what makes iOS offer "Save to Files" for the document.
    await share.share({ title: filename, url: uri, files: [uri], dialogTitle: filename });
    return true;
  } catch (err) {
    console.warn('native save failed:', err);
    return false;
  }
}

/**
 * Capacitor 8 does not populate `Capacitor.Plugins`; plugins are reached through
 * the low-level `nativePromise` bridge and the `PluginHeaders` list. Building
 * the proxy here is what makes SpaFiles reachable at runtime.
 */
export function getSpaFilesPlugin(): SaveFilesPlugin | null {
  const cap = capacitorGlobal() as
    | (ReturnType<typeof capacitorGlobal> & {
        nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
        PluginHeaders?: Array<{ name: string; methods: Array<{ name: string; rtype: string }> }>;
      })
    | null;
  if (!cap?.isNativePlatform?.()) return null;
  if (typeof cap.nativePromise !== 'function') {
    (window as Window & { __spaDiag?: unknown }).__spaDiag = {
      headers: (cap.PluginHeaders ?? []).map((h) => h.name),
      nativePromise: 'missing',
    };
    return null;
  }
  const header = (cap.PluginHeaders ?? []).find((h) => h.name === 'SpaFiles');
  if (!header) {
    (window as Window & { __spaDiag?: unknown }).__spaDiag = {
      headers: (cap.PluginHeaders ?? []).map((h) => h.name),
      nativePromise: typeof cap.nativePromise,
    };
    return null;
  }
  const methods = new Set(header.methods.map((m) => m.name));
  if (!methods.has('beginExport') || !methods.has('writeFile')) return null;
  const call = (name: string) => (options?: unknown) =>
    cap.nativePromise!('SpaFiles', name, options) as Promise<never>;
  return {
    beginExport: call('beginExport') as SaveFilesPlugin['beginExport'],
    writeFile: call('writeFile') as SaveFilesPlugin['writeFile'],
    presentFile: methods.has('presentFile')
      ? (call('presentFile') as SaveFilesPlugin['presentFile'])
      : undefined,
    pickFolder: methods.has('pickFolder')
      ? (call('pickFolder') as SaveFilesPlugin['pickFolder'])
      : undefined,
    writeToFolder: methods.has('writeToFolder')
      ? (call('writeToFolder') as SaveFilesPlugin['writeToFolder'])
      : undefined,
    endFolder: methods.has('endFolder')
      ? (call('endFolder') as SaveFilesPlugin['endFolder'])
      : undefined,
  };
}

export function isNativeFileHost(): boolean {
  const cap = capacitorGlobal();
  return !!cap?.isNativePlatform?.();
}


interface SpaFilesPlugin {
  exportFolder(options: {
    name: string;
    files: Array<{ path: string; base64: string }>;
  }): Promise<{ ok: boolean; cancelled?: boolean }>;
  clear(): Promise<void>;
}

/**
 * Unzip the generated archive and hand the tree to the iOS document picker,
 * which copies it to the SD card / external drive the user chooses.
 */
export async function exportZipAsFolderNative(blob: Blob, name: string): Promise<boolean> {
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return false;
  const plugin = cap.Plugins?.SpaFiles as SpaFilesPlugin | undefined;
  if (!plugin?.exportFolder) return false;
  // The whole tree passes through base64: keep it to a sane size.
  if (blob.size <= 0 || blob.size > 450 * 1024 * 1024) return false;
  try {
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const files: Array<{ path: string; base64: string }> = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const data = await entry.async('blob');
      files.push({ path: entry.name, base64: await blobToBase64(data) });
    }
    if (files.length === 0) return false;
    await plugin.exportFolder({ name, files });
    return true;
  } catch (err) {
    console.warn('native folder export failed:', err);
    return false;
  }
}
