import { DeviceId } from '../types/sp404';

/**
 * Persistent safety backup of the LOCAL project taken just before MK2 LIVE
 * replaces the app workspace with the project loaded on the machine.
 *
 * The .spa archive is already the app's self-contained project format, so we
 * store the Blob in IndexedDB (Blob is structured-cloneable). On the next
 * launch the app can offer to restore it if the previous session crashed while
 * in LIVE.
 */
export interface LiveBackup {
  blob: Blob;
  filename: string;
  setName: string;
  targetDevice: DeviceId;
  savedAt: number;
  /** Number of occupied pads in the saved local project (0 = empty). */
  padCount?: number;
}

const DB_NAME = 'spa-live-backup';
const DB_VERSION = 1;
const STORE = 'backup';
const KEY = 'local';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

export async function saveLiveBackup(entry: LiveBackup): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(entry, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
  } finally {
    db.close();
  }
}

export async function readLiveBackup(): Promise<LiveBackup | null> {
  const db = await openDb();
  try {
    return await new Promise<LiveBackup | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(KEY);
      request.onsuccess = () => {
        const value = request.result;
        resolve(
          value && value.blob instanceof Blob
            ? (value as LiveBackup)
            : null
        );
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

export async function clearLiveBackup(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
    });
  } finally {
    db.close();
  }
}
