/**
 * Windows-only hardening for direct card writes (CF / SD / SmartMedia).
 *
 * macOS has written directly to cards without trouble. On Windows the same
 * write failed near the end of the export ("Error Revoking Remote", ~90 %,
 * whatever the pad count) on build BZrfYkSt — the build that still used
 * Chromium's File System Access picker. Every build since 2026-11-04 goes
 * through the native bridge in main.js instead, so this module hardens that
 * bridge for removable FAT media:
 *
 *   - write every byte: fs.write may return a short count;
 *   - flush to the device (fsync) before closing, so a delayed-write failure
 *     surfaces while we can still report it;
 *   - retry EBUSY / EPERM / EACCES / EIO a few times: antivirus scanners and
 *     Explorer thumbnails briefly lock newly created files;
 *   - pace the files slightly: cheap USB card readers dislike bursts;
 *   - append everything to %APPDATA%\SP Architect\card-write.log so a tester
 *     can send us the exact failure point.
 *
 * Loaded only when process.platform === 'win32'. Nothing here runs on macOS,
 * and the macOS code path in main.js is unchanged.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const ENABLED = process.platform === 'win32';

/** Revision tag, written in the log so a report identifies this patch. */
const REV = 'w2';

const LOG_MAX = 2 * 1024 * 1024;
/** Small pause between two files: some CF/SD readers drop out on bursts. */
const PACE_MS = 15;

/** fs errors worth retrying on removable media (locks, transient I/O). */
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EIO', 'EAGAIN', 'UNKNOWN']);
const RETRY_DELAYS = [0, 150, 350, 800, 1500];

let appVersion = '';
let logFile = '';
let logBytes = 0;
let headerWritten = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function logDir() {
  const base = process.env.APPDATA || path.join(process.env.USERPROFILE || '.', 'AppData', 'Roaming');
  return path.join(base, 'SP Architect');
}

function logPath() {
  if (!logFile) logFile = path.join(logDir(), 'card-write.log');
  return logFile;
}

function describe(err) {
  if (!err) return 'unknown error';
  const code = err.code ? `${err.code} ` : '';
  const msg = err.message || String(err);
  return `${code}${msg}`.slice(0, 600);
}

/** Append one line to the Windows card-write log. Never throws. */
function log(text) {
  if (!ENABLED) return;
  try {
    const file = logPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!headerWritten) {
      headerWritten = true;
      const header =
        `\n===== SP Architect card write ${REV} =====\n` +
        `time      : ${new Date().toISOString()}\n` +
        `app       : ${appVersion || '?'}\n` +
        `electron  : ${process.versions.electron}\n` +
        `chrome    : ${process.versions.chrome}\n` +
        `node      : ${process.versions.node}\n` +
        `platform  : ${process.platform} ${process.arch} ${require('os').release()}\n`;
      fs.appendFileSync(file, header);
      logBytes = safeSize(file);
    }
    if (logBytes > LOG_MAX) {
      try {
        fs.renameSync(file, `${file}.1`);
      } catch {
        /* ignore: writing a log must never break an export */
      }
      logBytes = 0;
      headerWritten = false;
      return log(text);
    }
    const line = `${new Date().toISOString()} [${REV}] ${text}\n`;
    fs.appendFileSync(file, line);
    logBytes += Buffer.byteLength(line);
  } catch {
    /* ignore */
  }
}

function safeSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function setAppVersion(version) {
  appVersion = version || '';
}

/** Wrap an fs error with the file name and what we were doing. */
function wrap(err, abs, what) {
  const detail = describe(err);
  const out = new Error(`${what} ${path.basename(abs)}: ${detail}`);
  if (err && err.code) out.code = err.code;
  return out;
}

async function retry(label, fn) {
  let last = null;
  for (let i = 0; i < RETRY_DELAYS.length; i++) {
    if (RETRY_DELAYS[i]) await sleep(RETRY_DELAYS[i]);
    try {
      return await fn();
    } catch (err) {
      last = err;
      const code = err && err.code;
      if (!RETRY_CODES.has(code)) break;
      log(`retry ${i + 1}/${RETRY_DELAYS.length} ${label}: ${describe(err)}`);
    }
  }
  throw last;
}

/** Open a file for writing, creating its folder, with retries. */
async function openForWrite(abs) {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const handle = await retry(`open ${path.basename(abs)}`, () => fsp.open(abs, 'w'));
  log(`open    ${abs}`);
  return handle;
}

/**
 * Write the whole buffer. Positions are explicit so a retry rewrites the same
 * bytes instead of appending them twice.
 */
async function writeAll(entry, buffer) {
  const total = buffer.length;
  const name = path.basename(entry.abs);
  // `entry.bytes` is the absolute position of the next byte in this file.
  // Chunked ZIP/.spa writers call this several times: starting every chunk at
  // offset 0 used to overwrite the beginning of the file, leaving a truncated
  // archive with no central directory.
  const base = entry.bytes;
  let offset = 0;
  while (offset < total) {
    const rest = buffer.subarray(offset);
    const written = await retry(`write ${name} @${base + offset}`, async () => {
      const res = await entry.handle.write(rest, 0, rest.length, base + offset);
      return res.bytesWritten;
    });
    if (!written || written <= 0) {
      throw new Error(`Card write stalled on ${name} at ${base + offset}/${base + total} bytes.`);
    }
    offset += written;
  }
  entry.bytes += total;
  return offset;
}

/** Flush to the device, then close. Both steps retried. */
async function closeWriter(entry) {
  const name = path.basename(entry.abs);
  let flushError = null;
  try {
    await retry(`flush ${name}`, () => entry.handle.sync());
  } catch (err) {
    flushError = err;
    log(`FLUSH FAILED ${entry.abs} after ${entry.bytes} bytes: ${describe(err)}`);
  }
  try {
    await retry(`close ${name}`, () => entry.handle.close());
  } catch (err) {
    log(`CLOSE FAILED ${entry.abs} after ${entry.bytes} bytes: ${describe(err)}`);
    throw wrap(err, entry.abs, 'Closing the card file failed:');
  }
  if (flushError) throw wrap(flushError, entry.abs, 'Flushing the card file failed:');
  log(`closed  ${entry.abs} (${entry.bytes} bytes)`);
  if (PACE_MS) await sleep(PACE_MS);
}

async function abortWriter(entry) {
  try {
    await entry.handle.close();
  } catch {
    /* ignore */
  }
  log(`aborted ${entry.abs} after ${entry.bytes} bytes`);
}

/**
 * Renderer console lines (errors and warnings only) land in the same log, so a
 * tester's report carries the exact toast text and the failing file name.
 */
function logConsole(args) {
  try {
    const level = typeof args[0] === 'number' ? args[0] : undefined;
    if (level !== undefined && level < 2) return;
    const text = args
      .filter((a) => typeof a === 'string')
      .join(' | ')
      .slice(0, 600);
    if (!text) return;
    if (!/error|fail|card|write|verify|denied|busy|EIO|ENOSPC|abort/i.test(text)) return;
    log(`renderer: ${text}`);
  } catch {
    /* ignore */
  }
}

module.exports = {
  ENABLED,
  REV,
  log,
  logPath,
  setAppVersion,
  openForWrite,
  writeAll,
  closeWriter,
  abortWriter,
  logConsole,
};
