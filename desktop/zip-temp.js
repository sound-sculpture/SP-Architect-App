/**
 * Streaming ZIP extraction into the app's temporary folder.
 *
 * The renderer used to inflate the whole archive with JSZip before importing
 * it, which capped Windows (and macOS) imports at ~600 MB and doubled the
 * memory cost of a card. Here the central directory is read first, then each
 * entry is copied from the archive to disk through a stream: memory stays
 * bounded by the zlib window, whatever the archive size.
 *
 * Electron only. The destination is always `app.getPath('temp')`, never the
 * folder the user dropped the file from (a read-only SD card, a network share).
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;
const ZIP64_EXTRA_ID = 0x0001;
/** Refuse absurd central directories instead of allocating gigabytes. */
const MAX_CENTRAL_DIRECTORY = 256 * 1024 * 1024;

function getUint64(dv, offset) {
  return dv.getUint32(offset, true) + dv.getUint32(offset + 4, true) * 0x100000000;
}

async function readAt(handle, start, length) {
  const buf = Buffer.allocUnsafe(length);
  const { bytesRead } = await handle.read(buf, 0, length, start);
  return buf.subarray(0, bytesRead);
}

/** Locate and parse the end-of-central-directory records (ZIP and ZIP64). */
async function readIndex(handle, size) {
  if (size < 22) throw new Error('ZIP file is too small.');
  const tailSize = Math.min(size, 22 + 0xffff);
  const tailStart = size - tailSize;
  const tail = await readAt(handle, tailStart, tailSize);
  const tailDv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tailDv.getUint32(i, true) !== EOCD_SIG) continue;
    const commentLength = tailDv.getUint16(i + 20, true);
    if (i + 22 + commentLength <= tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive (end record not found).');

  let count = tailDv.getUint16(eocd + 10, true);
  let cdSize = tailDv.getUint32(eocd + 12, true);
  let cdOffset = tailDv.getUint32(eocd + 16, true);

  if (count === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) {
    const locatorAt = tailStart + eocd - 20;
    if (locatorAt < 0) throw new Error('Broken ZIP64 archive (missing locator).');
    const locator = await readAt(handle, locatorAt, 20);
    if (locator.length < 20) throw new Error('Broken ZIP64 archive (short locator).');
    const ldv = new DataView(locator.buffer, locator.byteOffset, locator.byteLength);
    if (ldv.getUint32(0, true) !== ZIP64_LOCATOR_SIG) {
      throw new Error('Broken ZIP64 archive (bad locator).');
    }
    const z64Offset = getUint64(ldv, 8);
    const z64 = await readAt(handle, z64Offset, 56);
    if (z64.length < 56) throw new Error('Broken ZIP64 archive (short end record).');
    const zdv = new DataView(z64.buffer, z64.byteOffset, z64.byteLength);
    if (zdv.getUint32(0, true) !== ZIP64_EOCD_SIG) {
      throw new Error('Broken ZIP64 archive (bad end record).');
    }
    count = getUint64(zdv, 32);
    cdSize = getUint64(zdv, 40);
    cdOffset = getUint64(zdv, 48);
  }

  if (cdSize > MAX_CENTRAL_DIRECTORY) {
    throw new Error('ZIP archive has too many entries to import safely.');
  }
  const cd = await readAt(handle, cdOffset, cdSize);
  if (cd.length < cdSize) throw new Error('Broken ZIP archive (truncated directory).');
  return { count, cd };
}

/** Pull the ZIP64 values that replaced 0xffffffff fields in one entry. */
function zip64Values(extra, values) {
  const out = { ...values };
  const dv = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  let p = 0;
  while (p + 4 <= extra.length) {
    const id = dv.getUint16(p, true);
    const len = dv.getUint16(p + 2, true);
    p += 4;
    if (id === ZIP64_EXTRA_ID && p + len <= extra.length) {
      let q = p;
      if (out.uncompressedSize === U32_MAX && q + 8 <= p + len) {
        out.uncompressedSize = getUint64(dv, q);
        q += 8;
      }
      if (out.compressedSize === U32_MAX && q + 8 <= p + len) {
        out.compressedSize = getUint64(dv, q);
        q += 8;
      }
      if (out.localOffset === U32_MAX && q + 8 <= p + len) {
        out.localOffset = getUint64(dv, q);
      }
    }
    p += len;
  }
  return out;
}

/** Reject absolute paths, `..`, drive letters and Windows streams. */
function safeRelativeName(raw) {
  const parts = String(raw)
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..');
  if (!parts.length) return '';
  const last = parts.join('/');
  if (path.isAbsolute(last)) return '';
  if (/^[a-zA-Z]:/.test(parts[0])) return '';
  return parts.map((part) => part.replace(/[\u0000-\u001f<>:"|?*]/g, '_')).join('/');
}

function isJunk(name) {
  return (
    name.startsWith('__MACOSX/') ||
    name.split('/').pop() === '.DS_Store' ||
    name.split('/').pop() === 'Thumbs.db'
  );
}

/**
 * Extract `zipPath` under `destRoot/<random>`. Returns the directory path.
 * Only regular stored (0) and deflate (8) entries are supported, which covers
 * every card archive this app and the Finder/Explorer create.
 */
async function extractZipToTemp(zipPath, destRoot) {
  const handle = await fsp.open(zipPath, 'r');
  try {
    const { size } = await handle.stat();
    const { count, cd } = await readIndex(handle, size);
    const cdv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);

    const entries = [];
    let totalBytes = 0;
    let offset = 0;
    for (let i = 0; i < count; i++) {
      if (offset + 46 > cd.length || cdv.getUint32(offset, true) !== CENTRAL_SIG) {
        throw new Error('Broken ZIP archive (bad central directory).');
      }
      const flags = cdv.getUint16(offset + 8, true);
      const method = cdv.getUint16(offset + 10, true);
      const nameLength = cdv.getUint16(offset + 28, true);
      const extraLength = cdv.getUint16(offset + 30, true);
      const commentLength = cdv.getUint16(offset + 32, true);
      const rawName = cd.subarray(offset + 46, offset + 46 + nameLength);
      const name = (flags & 0x800 ? rawName.toString('utf8') : rawName.toString('latin1'))
        .replace(/\\/g, '/');
      const extra = cd.subarray(offset + 46 + nameLength, offset + 46 + nameLength + extraLength);

      let entry = {
        compressedSize: cdv.getUint32(offset + 20, true),
        uncompressedSize: cdv.getUint32(offset + 24, true),
        localOffset: cdv.getUint32(offset + 42, true),
      };
      if (
        entry.compressedSize === U32_MAX ||
        entry.uncompressedSize === U32_MAX ||
        entry.localOffset === U32_MAX
      ) {
        entry = zip64Values(extra, entry);
      }

      offset += 46 + nameLength + extraLength + commentLength;
      if (name.endsWith('/') || !name) continue;
      const safe = safeRelativeName(name);
      if (!safe || isJunk(safe)) continue;
      if (flags & 0x1) continue; // encrypted: cannot read it
      if (method !== 0 && method !== 8) continue; // unsupported compression
      entries.push({ name: safe, method, ...entry });
      totalBytes += entry.uncompressedSize;
    }

    const dir = path.join(destRoot, `import-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
    await fsp.mkdir(dir, { recursive: true });

    try {
      const st = await fsp.statfs(destRoot);
      const free = Number(st.bavail) * Number(st.bsize);
      if (totalBytes > 0 && totalBytes > free) {
        throw new Error(
          `Not enough free disk space to unzip this archive (needs ${Math.ceil(totalBytes / 1048576)} MB).`
        );
      }

      for (const entry of entries) {
        const header = await readAt(handle, entry.localOffset, 30);
        if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_SIG) {
          throw new Error('Broken ZIP archive (bad local header).');
        }
        const dataStart =
          entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
        if (dataStart + entry.compressedSize > size) {
          throw new Error('Broken ZIP archive (entry outside the file).');
        }
        const target = path.join(dir, entry.name);
        const root = path.resolve(dir) + path.sep;
        if (!path.resolve(target).startsWith(root)) continue;
        await fsp.mkdir(path.dirname(target), { recursive: true });
        const input = fs.createReadStream(zipPath, {
          start: dataStart,
          end: dataStart + entry.compressedSize - 1,
        });
        const output = fs.createWriteStream(target);
        if (entry.compressedSize === 0) {
          await pipeline(input, output);
        } else if (entry.method === 8) {
          await pipeline(input, zlib.createInflateRaw(), output);
        } else {
          await pipeline(input, output);
        }
      }
    } catch (err) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    return { root: dir, files: entries.length, bytes: totalBytes };
  } finally {
    await handle.close();
  }
}

module.exports = { extractZipToTemp };
