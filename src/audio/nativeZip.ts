/**
 * Streaming ZIP writer for the iPad app.
 *
 * JSZip builds the whole archive in memory: a 2.7 GB project got the app killed
 * by iOS. This writer produces a "stored" (uncompressed) ZIP sequentially —
 * each entry is streamed to the native sink in 4 MB chunks, with a data
 * descriptor carrying its CRC and sizes, then the central directory is written
 * at the end. Memory stays flat.
 *
 * Only used on native hosts; every other platform keeps JSZip.
 */
import { openNativeExport, NativeExportSink } from './nativeStream';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, seed = 0): number {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()): { time: number; date: number } {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day =
    ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

interface CentralEntry {
  name: string;
  crc: number;
  size: number;
  offset: number;
}

export interface NativeZipWriter {
  add(path: string, data: Uint8Array | Blob): Promise<void>;
  /** Close the archive and open the Files sheet. */
  finish(): Promise<boolean>;
  abort(): Promise<void>;
  readonly bytesWritten: () => number;
}

export function openNativeZip(name: string): NativeZipWriter | null {
  const sink: NativeExportSink | null = openNativeExport(name, 'file');
  if (!sink) return null;
  const fileName = `${name}.zip`;
  const central: CentralEntry[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  let first = true;

  const write = async (bytes: Uint8Array) => {
    await sink.write(fileName, bytes, !first);
    first = false;
    offset += bytes.length;
  };

  return {
    bytesWritten: () => offset,
    async add(path, data) {
      // Classic ZIP: offsets are 32-bit. Beyond ~4 GB the archive would need
      // ZIP64; stop cleanly instead of writing a corrupt file.
      if (offset > 0xf0000000) {
        throw new Error('ZIP exceeds 4 GB: split the project or use the folder export.');
      }
      const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
      const nameBytes = encoder.encode(path.replace(/^\/+/, ''));
      const { time, date } = dosDateTime();
      const header = new Uint8Array(30 + nameBytes.length);
      const view = new DataView(header.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0008, true); // data descriptor + UTF-8
      view.setUint16(8, 0, true); // stored
      view.setUint16(10, time, true);
      view.setUint16(12, date, true);
      view.setUint32(14, 0, true); // crc, in the descriptor
      view.setUint32(18, 0, true);
      view.setUint32(22, 0, true);
      view.setUint16(26, nameBytes.length, true);
      view.setUint16(28, 0, true);
      header.set(nameBytes, 30);
      const entryOffset = offset;
      await write(header);

      let crc = 0;
      let size = 0;
      const chunk = 4 * 1024 * 1024;
      for (let pos = 0; pos < blob.size; pos += chunk) {
        const bytes = new Uint8Array(
          await blob.slice(pos, Math.min(blob.size, pos + chunk)).arrayBuffer()
        );
        crc = crc32(bytes, crc);
        size += bytes.length;
        await write(bytes);
      }
      const descriptor = new Uint8Array(16);
      const dview = new DataView(descriptor.buffer);
      dview.setUint32(0, 0x08074b50, true);
      dview.setUint32(4, crc >>> 0, true);
      dview.setUint32(8, size, true);
      dview.setUint32(12, size, true);
      await write(descriptor);
      central.push({ name: path, crc, size, offset: entryOffset });
    },
    async finish() {
      const { time, date } = dosDateTime();
      const cdStart = offset;
      for (const entry of central) {
        const nameBytes = encoder.encode(entry.name.replace(/^\/+/, ''));
        const record = new Uint8Array(46 + nameBytes.length);
        const view = new DataView(record.buffer);
        view.setUint32(0, 0x02014b50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, 0x0008, true);
        view.setUint16(10, 0, true);
        view.setUint16(12, time, true);
        view.setUint16(14, date, true);
        view.setUint32(16, entry.crc >>> 0, true);
        view.setUint32(20, entry.size, true);
        view.setUint32(24, entry.size, true);
        view.setUint16(28, nameBytes.length, true);
        view.setUint16(30, 0, true);
        view.setUint16(32, 0, true);
        view.setUint16(34, 0, true);
        view.setUint16(36, 0, true);
        view.setUint32(38, 0, true);
        view.setUint32(42, entry.offset, true);
        record.set(nameBytes, 46);
        await write(record);
      }
      const cdSize = offset - cdStart;
      const eocd = new Uint8Array(22);
      const view = new DataView(eocd.buffer);
      view.setUint32(0, 0x06054b50, true);
      view.setUint16(8, central.length, true);
      view.setUint16(10, central.length, true);
      view.setUint32(12, cdSize, true);
      view.setUint32(16, cdStart, true);
      await write(eocd);
      return sink.finish(fileName);
    },
    async abort() {
      await sink.abort();
    },
  };
}
