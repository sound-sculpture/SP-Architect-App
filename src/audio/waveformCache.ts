/**
 * Small IndexedDB cache for computed waveform previews.
 *
 * The MK2 native importer reads several small windows per `.SMP` to build a
 * 40-point preview. Re-importing the same kit should not repeat those reads.
 * Only the 40 normalized numbers are cached; audio buffers are never stored.
 */

const DB_NAME = 'sp-architect-waveforms';
const DB_VERSION = 1;
const STORE_NAME = 'mk2-waveforms';
const MAX_MEMORY_ENTRIES = 600;

const memory = new Map<string, number[]>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        store.createIndex('updatedAt', 'updatedAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });

  return dbPromise;
}

function sanitize(values: number[]): number[] | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  // Legacy 40-point preview: normalized absolute peaks in 0..1.
  if (values.length === 40) {
    return values.map((value) =>
      Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.08
    );
  }
  // Detailed 256-slice envelope: interleaved [min,max] pairs in -1..1.
  // The previous sanitizer truncated this array to 40 positive values, which
  // is why reopened .spa projects showed a coarse/false waveform until the
  // pad was played (playback computes the envelope directly).
  if (values.length % 2 === 0 && values.length >= 8) {
    return values.map((value) =>
      Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
    );
  }
  return null;
}

function remember(key: string, values: number[]): number[] {
  if (memory.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.set(key, values);
  return values;
}

export async function getCachedWaveform(key: string): Promise<number[] | null> {
  const hit = memory.get(key);
  if (hit) return hit.slice();

  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => {
        const record = request.result as { values?: unknown } | undefined;
        const values = Array.isArray(record?.values) ? sanitize(record.values as number[]) : null;
        resolve(values ? remember(key, values) : null);
      };
      request.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedWaveform(key: string, values: number[]): Promise<void> {
  const safe = sanitize(values);
  if (!safe) return;
  remember(key, safe);

  const db = await openDb();
  if (!db) return;

  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      key,
      values: safe,
      updatedAt: Date.now(),
    });
    tx.onerror = () => {
      // Cache is best-effort; never fail an import because of storage.
    };
  } catch {
    // Cache is best-effort.
  }
}

/** Return a cached waveform or compute + cache it once. */
export async function getOrComputeWaveform(
  key: string,
  compute: () => Promise<number[]>
): Promise<number[]> {
  const cached = await getCachedWaveform(key);
  if (cached) return cached;
  const values = await compute();
  await setCachedWaveform(key, values);
  return values;
}

/** Optional maintenance hook for tests / diagnostics. */
export async function clearWaveformCache(): Promise<void> {
  memory.clear();
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
  } catch {
    // Ignore.
  }
}
