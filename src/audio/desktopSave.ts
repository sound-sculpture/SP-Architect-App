/**
 * Desktop save destination.
 *
 * Chromium's File System Access API (`showSaveFilePicker` + `createWritable`)
 * is unreliable inside the sandboxed Mac App Store build: the save panel can
 * create a 0-byte file and the write then fails with an NSFileWrite error.
 * The desktop shell already has a proven IPC path for direct card writes
 * (`spArchitectFs`): pick a folder, then stream a file into it. Use it for
 * `.zip` / `.spa` exports too, and keep `showSaveFilePicker` as the web
 * fallback only.
 */

import { translate } from '../i18n';

export interface DesktopFileWritable {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface DesktopFileHandle {
  name: string;
  createWritable(): Promise<DesktopFileWritable>;
}

export interface DesktopSaveOptions {
  suggestedName: string;
  description: string;
  mimeType: string;
  extension: string;
}

interface SaveFsBridge {
  pickDirectory(): Promise<{ token: string; name: string; path: string } | null>;
  getFile?(token: string, relPath: string, create: boolean): Promise<void>;
  createWritable(token: string, relPath: string): Promise<string>;
  write(writerId: string, data: Uint8Array): Promise<void>;
  close(writerId: string): Promise<void>;
  abort(writerId: string): Promise<void>;
}

function bridge(): SaveFsBridge | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  }).Capacitor;
  // Android/iOS have their own file plugins; this bridge is desktop-only.
  if (cap?.isNativePlatform?.()) return null;
  const fs = (window as unknown as { spArchitectFs?: SaveFsBridge }).spArchitectFs;
  if (!fs?.pickDirectory || !fs?.createWritable || !fs?.write || !fs?.close) return null;
  return fs;
}

/** True when the desktop shell can stream a file into a chosen folder. */
export function desktopFolderSaveAvailable(): boolean {
  return bridge() !== null;
}

/**
 * Pick the destination and return a File System Access-like handle.
 * Cancelling throws a DOMException named `AbortError`, matching the picker.
 * Returns null when neither the shell bridge nor the web picker exists.
 */
export async function openDesktopSaveFile(
  options: DesktopSaveOptions
): Promise<DesktopFileHandle | null> {
  const fs = bridge();
  if (fs) {
    const picked = await fs.pickDirectory();
    if (!picked) {
      throw new DOMException('The user aborted a request.', 'AbortError');
    }
    // Writing opens the file with 'w' (truncate). Never replace an existing
    // export without asking: the old save panel used to do that for us.
    let exists = false;
    try {
      await fs.getFile?.(picked.token, options.suggestedName, false);
      exists = true;
    } catch {
      exists = false;
    }
    if (
      exists &&
      !window.confirm(
        translate('save.confirmReplace', { file: options.suggestedName })
      )
    ) {
      throw new DOMException('The user aborted a request.', 'AbortError');
    }
    return {
      name: options.suggestedName,
      async createWritable() {
        const writerId = await fs.createWritable(picked.token, options.suggestedName);
        return {
          write: (data: Uint8Array) => fs.write(writerId, data),
          close: () => fs.close(writerId),
          abort: () => fs.abort(writerId),
        };
      },
    };
  }

  const picker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<unknown>;
  }).showSaveFilePicker;
  if (typeof picker !== 'function') return null;
  return (await picker.call(window, {
    suggestedName: options.suggestedName,
    types: [
      {
        description: options.description,
        accept: { [options.mimeType]: [options.extension] },
      },
    ],
  })) as DesktopFileHandle;
}
