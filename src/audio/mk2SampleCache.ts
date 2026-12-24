/**
 * iPhone: copy every MK2 `.SMP` into the durable byte store as soon as the
 * project is opened, and use that one read to also produce the 40-point pad
 * waveform. Sequential on purpose: it keeps memory flat on a phone and never
 * blocks the project load.
 */
import { parseRfwvHeader, readMk2SmpHeader, extractMk2SmpWaveform, extractMk2SmpWaveformFromBytes } from './mk2Import';
import { hasSampleBytes, putSampleBytes, sampleStoreKey } from './sampleStore';
import { isIOSPhoneHost } from './platform';

let queue: Promise<void> = Promise.resolve();

export function cacheMk2Sample(file: File, onWaveform?: (waveform: number[]) => void): void {
  if (!isIOSPhoneHost()) return;
  queue = queue
    .then(async () => {
      try {
        const key = sampleStoreKey(file.name, file.size);
        if (await hasSampleBytes(key)) {
          // Already stored: only the small preview reads are needed.
          const header = await readMk2SmpHeader(file);
          onWaveform?.(await extractMk2SmpWaveform(file, header, 40));
          return;
        }
        const bytes = await file.arrayBuffer();
        await putSampleBytes(key, bytes);
        const view = new Uint8Array(bytes);
        const header = parseRfwvHeader(view, bytes.byteLength);
        onWaveform?.(extractMk2SmpWaveformFromBytes(view, header, 40));
      } catch {
        /* quota or invalid file: the Blob path stays available */
      }
    })
    .catch(() => {
      /* keep the queue alive */
    });
}
