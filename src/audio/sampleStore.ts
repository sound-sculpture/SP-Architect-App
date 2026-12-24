/**
 * Durable store for native sample bytes, used on iPhone only.
 *
 * A `.SMP`/`.SPD` imported from a project ZIP is a Blob sliced out of the ZIP.
 * WebKit can invalidate that backing file during a session (reading it later
 * throws `NotFoundError: The object can not be found here`). Copying the bytes
 * into IndexedDB when the ZIP is opened gives us a stable source to decode from
 * when the original Blob is gone.
 *
 * Everything here is a no-op for callers that do not opt in: iPad, macOS and
 * Windows keep reading the Blob.
 */
const DB_NAME = 'spa-sample-bytes';
const DB_VERSION = 1;
const STORE = 'samples';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * Stable key: original file name + size. Deliberately independent of the
 * project name so renaming a set does not orphan the stored bytes.
 */
export function sampleStoreKey(fileName: string, size: number): string {
  return `${fileName}|${size}`;
}

/** Fallback budget when the browser cannot report a quota (iOS). */
const FALLBACK_MAX_BYTES = 900 * 1024 * 1024;
let maxStoreBytes = FALLBACK_MAX_BYTES;
let budgetChecked = false;
let storedBytes = 0;
let storeDisabled = false;

/**
 * Ask WebKit to keep our data (it can evict IndexedDB under pressure) and size
 * the copy to the real quota instead of a fixed ceiling.
 */
async function ensureBudget(): Promise<void> {
  if (budgetChecked) return;
  budgetChecked = true;
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* not granted: still store, best effort */
  }
  try {
    const estimate = await navigator.storage?.estimate?.();
    const quota = estimate?.quota ?? 0;
    if (quota > 0) {
      maxStoreBytes = Math.min(
        FALLBACK_MAX_BYTES,
        Math.max(128 * 1024 * 1024, Math.floor(quota * 0.25))
      );
    }
  } catch {
    /* keep the fallback */
  }
}

export async function hasSampleBytes(key: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).count(key);
      req.onsuccess = () => resolve(req.result > 0);
      req.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function putSampleBytes(key: string, bytes: ArrayBuffer): Promise<boolean> {
  await ensureBudget();
  if (storeDisabled) return false;
  if (storedBytes + bytes.byteLength > maxStoreBytes) {
    storeDisabled = true;
    return false;
  }
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(bytes, key);
      tx.oncomplete = () => {
        storedBytes += bytes.byteLength;
        resolve(true);
      };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getSampleBytes(key: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const value = req.result;
        resolve(value instanceof ArrayBuffer ? value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function clearSampleBytes(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
