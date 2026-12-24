/**
 * Off-main-thread RDAC encoding.
 *
 * `encodeRdacChannels()` hands one pad's channels to a module worker and
 * resolves with the card-ready files. If workers are unavailable (or the worker
 * fails to start / crashes), it silently falls back to the exact same encoder
 * on the main thread — the caller never has to care, and the bytes are
 * identical either way because both paths call `buildOgSmpFile`/`buildSmpFile`.
 *
 * An optional `onProgress(fraction)` reports 0..1 for the whole pad (both
 * channels), throttled, so the export dialog can show a smooth percentage.
 */
import { buildSmpFile } from './rdac303';
import { buildOgSmpFile } from './sp404og';
import type { RdacChannelFile, RdacKind, RdacWorkerRequest, RdacWorkerResponse } from './rdacWorker';

export type { RdacChannelFile, RdacKind };

interface Pending {
  resolve: (files: RdacChannelFile[]) => void;
  reject: (err: Error) => void;
  onProgress?: (fraction: number) => void;
}

let worker: Worker | null = null;
let workerBroken = false;
let seq = 1;
const pending = new Map<number, Pending>();

/** True when the last encode really ran in the worker (used by the smoke test). */
let lastRunInWorker = false;
export function lastEncodingRanInWorker(): boolean {
  return lastRunInWorker;
}

function startWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./rdacWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<RdacWorkerResponse>) => {
    const msg = event.data;
    const entry = pending.get(msg.id);
    if (!entry) return;
    if ('progress' in msg) {
      entry.onProgress?.(msg.progress);
      return;
    }
    pending.delete(msg.id);
    if ('files' in msg) entry.resolve(msg.files);
    else entry.reject(new Error(msg.error));
  };
  worker.onerror = (event) => {
    // A worker that dies mid-export used to mark the whole encoder as broken:
    // every later pad then ran synchronously on the main thread and the window
    // looked frozen for minutes. Drop this worker only — the next call starts a
    // fresh one — and log why, so the failure is diagnosable.
    console.error('rdac worker failed:', (event as ErrorEvent)?.message || 'unknown error');
    try {
      worker?.terminate();
    } catch {
      /* ignore */
    }
    worker = null;
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new Error('rdac worker failed'));
    }
  };
  return worker;
}

function floatToInt16(channel: Float32Array): Int16Array {
  const pcm = new Int16Array(channel.length);
  for (let i = 0; i < channel.length; i++) {
    const x = channel[i];
    pcm[i] = x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff);
  }
  return pcm;
}

function encodeInThread(
  kind: RdacKind,
  channels: Float32Array[],
  onProgress?: (fraction: number) => void
): RdacChannelFile[] {
  let lastEmit = 0;
  const count = channels.length;
  return channels.map((ch, index) => {
    const pcm = floatToInt16(ch);
    const report = onProgress
      ? (done: number, total: number) => {
          const now = Date.now();
          if (now - lastEmit < 150 && done < total) return;
          lastEmit = now;
          onProgress((index + (total > 0 ? done / total : 1)) / count);
        }
      : undefined;
    return kind === 'og' ? buildOgSmpFile(pcm, report) : buildSmpFile(pcm, report);
  });
}

/**
 * Encode 1 or 2 channels of one pad. Always resolves with one file per channel,
 * in the same order. Never throws because of the worker itself.
 */
export async function encodeRdacChannels(
  kind: RdacKind,
  channels: Float32Array[],
  onProgress?: (fraction: number) => void
): Promise<RdacChannelFile[]> {
  // Copy: transferring the AudioBuffer's own Float32Array would detach it and
  // the sample could not be played/exported again afterwards.
  const copies = channels.map((ch) => new Float32Array(ch));
  const w = startWorker();
  if (!w) {
    lastRunInWorker = false;
    return encodeInThread(kind, copies, onProgress);
  }
  try {
    const files = await new Promise<RdacChannelFile[]>((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject, onProgress });
      const request: RdacWorkerRequest = { id, kind, channels: copies };
      w.postMessage(request, copies.map((c) => c.buffer));
    });
    lastRunInWorker = true;
    return files;
  } catch {
    lastRunInWorker = false;
    return encodeInThread(kind, channels, onProgress);
  }
}
