import { DeviceId } from '../types/sp404';

/**
 * Autosave of the LOCAL project between launches.
 *
 * The LIVE safety backup covers the moment the app replaces the local project
 * with an MK2 project. This store covers the other case: the app is closed
 * while working in LOCAL, or crashes, and the user expects to find the set
 * again on the next launch.
 *
 * The archive is a normal .spa Blob. It is only written for LOCAL mode: a
 * multi-GB MK2 LIVE project must not be duplicated (the MK2 already owns it,
 * and the project cache reopens it quickly).
 */
export interface SessionAutosave {
  blob: Blob;
  filename: string;
  setName: string;
  targetDevice: DeviceId;
  savedAt: number;
  /** Number of occupied pads in the saved project (0 = empty). */
  padCount: number;
}

const DB_NAME = 'spa-session-autosave';
const DB_VERSION = 1;
const STORE = 'session';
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

export async function saveSessionAutosave(entry: SessionAutosave): Promise<void> {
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

export async function readSessionAutosave(): Promise<SessionAutosave | null> {
  const db = await openDb();
  try {
    return await new Promise<SessionAutosave | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(KEY);
      request.onsuccess = () => {
        const value = request.result;
        resolve(
          value && value.blob instanceof Blob
            ? (value as SessionAutosave)
            : null
        );
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
    });
  } finally {
    db.close();
  }
}

export async function clearSessionAutosave(): Promise<void> {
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
