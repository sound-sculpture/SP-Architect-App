const { app, BrowserWindow, shell, session, ipcMain, dialog, clipboard, nativeImage, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const http = require('http');
const { execFileSync, spawn } = require('child_process');

app.setName('SP Architect');

// Build number actually shipped in the bundle's Info.plist. The About panel
// used to show the number baked into the web build, which lagged one release
// behind after a re-sign/upload (build 3 displayed "2").
function bundleBuildNumber() {
  try {
    if (app.isPackaged) {
      const plist = path.join(path.dirname(process.execPath), '..', 'Info.plist');
      const xml = fs.readFileSync(plist, 'utf8');
      const m = xml.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/);
      if (m) return m[1].trim();
    }
  } catch {
    /* fall through to the package version */
  }
  try {
    return app.getVersion();
  } catch {
    return '';
  }
}

// Crash diagnostics: a renderer that disappears (or an uncaught main-process
// error) used to close the app with no trace. Write a small log next to the
// user data so a report can be attached to an issue.
const crashLog = () => path.join(app.getPath('userData'), 'crash-diagnostics.log');
function logCrash(kind, detail) {
  try {
    fs.appendFileSync(crashLog(), `${new Date().toISOString()} ${kind} ${detail}\n`);
  } catch {}
}
process.on('uncaughtException', (err) => logCrash('uncaughtException', err && err.stack ? err.stack : String(err)));
process.on('unhandledRejection', (err) => logCrash('unhandledRejection', String(err && err.stack ? err.stack : err)));
// Create the timing log at startup: the user should not have to guess whether
// the file exists before reproducing a slow LIVE session.
try {
  fs.appendFileSync(path.join(app.getPath('userData'), 'mk2-timings.log'),
    `# SP Architect MK2 timings — started ${new Date().toISOString()}\n`);
} catch {}

app.on('render-process-gone', (_event, _contents, details) => {
  logCrash('render-process-gone', JSON.stringify(details || {}));
});

// Windows-only hardening for direct card writes (short writes, delayed writes,
// antivirus locks) plus a diagnostic log the tester can send. On macOS this is
// null and every card path below stays exactly as it was.
const cardWin = process.platform === 'win32' ? require('./card-write-win') : null;
const { extractZipToTemp } = require('./zip-temp');

// Electron does not expose the File System Access API or Web MIDI by
// default. Both are local APIs: enabling them does not add any network
// dependency, but it lets the packaged app write directly to SD/CF/SmartMedia
// and talk to the SP-404 MK2 over MIDI.
app.commandLine.appendSwitch('enable-features', 'FileSystemAccessAPI');

const DIST = path.join(__dirname, 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.map': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
};

// Native folder picker bridge. The renderer still uses the File System Access
// shape, but in Electron the actual folder dialog and file I/O run in the main
// process. This is more reliable than Chromium's directory picker in Electron
// and will also be used by the future Windows build.
const fsRoots = new Map();
const fsWriters = new Map();
let rootSeq = 0;
let writerSeq = 0;
let fsBridgeReady = false;

// ZIP archives are extracted into the app's temp folder and served over the
// local HTTP server, exactly like projects pulled from the MK2. The renderer
// then builds one File per entry without a base64 IPC copy per megabyte.
const zipImportRoots = new Map();
let zipImportSeq = 0;
let zipImportReady = false;

function resolveInside(root, rel) {
  const abs = path.resolve(root, rel || '.');
  const base = path.resolve(root);
  if (abs !== base && !abs.startsWith(base + path.sep)) {
    throw new Error('Path escapes the selected card folder.');
  }
  return abs;
}

function registerFsBridge() {
  if (fsBridgeReady) return;
  fsBridgeReady = true;

  ipcMain.handle('spa-fs:pick-directory', async () => {
    // Test hook (never set in normal use): automated non-regression runs cannot
    // click a native folder dialog, so SPA_TEST_PICK_DIR forces the destination.
    const forced = process.env.SPA_TEST_PICK_DIR;
    if (forced) {
      const root = path.resolve(forced);
      await fsp.mkdir(root, { recursive: true });
      const token = `root-${++rootSeq}`;
      fsRoots.set(token, root);
      return { token, name: path.basename(root), path: root };
    }
    const parent = BrowserWindow.getFocusedWindow();
    const properties = ['openDirectory'];
    if (process.platform === 'darwin') properties.push('createDirectory');
    else if (process.platform === 'win32') properties.push('promptToCreate');
    const result = parent
      ? await dialog.showOpenDialog(parent, { properties })
      : await dialog.showOpenDialog({ properties });
    if (result.canceled || !result.filePaths[0]) return null;
    const root = result.filePaths[0];
    const token = `root-${++rootSeq}`;
    fsRoots.set(token, root);
    // Tells us, in the Windows log, whether the native bridge was used at all
    // (a missing line means the Chromium picker fallback ran instead).
    if (cardWin) cardWin.log(`picker  ${root}`);
    return { token, name: path.basename(root), path: root };
  });

  ipcMain.handle('spa-fs:get-dir', async (_event, token, relPath, create) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath);
    try {
      const st = await fsp.stat(abs);
      if (!st.isDirectory()) throw new Error('Not a directory.');
    } catch (err) {
      if (!create) throw err;
      await fsp.mkdir(abs, { recursive: true });
    }
  });

  ipcMain.handle('spa-fs:get-file', async (_event, token, relPath, create) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath);
    try {
      const st = await fsp.stat(abs);
      if (!st.isFile()) throw new Error('Not a file.');
    } catch (err) {
      if (!create) throw err;
      await fsp.mkdir(path.dirname(abs), { recursive: true });
    }
  });

  ipcMain.handle('spa-fs:create-writer', async (_event, token, relPath) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const writerId = `writer-${++writerSeq}`;
    if (cardWin) {
      const handle = await cardWin.openForWrite(abs);
      fsWriters.set(writerId, { handle, abs, bytes: 0 });
      return writerId;
    }
    const handle = await fsp.open(abs, 'w');
    fsWriters.set(writerId, handle);
    return writerId;
  });

  ipcMain.handle('spa-fs:write', async (_event, writerId, data) => {
    const entry = fsWriters.get(writerId);
    if (!entry) throw new Error('Card writer expired.');
    if (cardWin) {
      await cardWin.writeAll(entry, Buffer.from(data));
      return;
    }
    await entry.write(Buffer.from(data));
  });

  ipcMain.handle('spa-fs:close', async (_event, writerId) => {
    const entry = fsWriters.get(writerId);
    if (!entry) return;
    fsWriters.delete(writerId);
    if (cardWin) {
      await cardWin.closeWriter(entry);
      return;
    }
    await entry.close();
  });

  ipcMain.handle('spa-fs:abort', async (_event, writerId) => {
    const entry = fsWriters.get(writerId);
    if (!entry) return;
    fsWriters.delete(writerId);
    if (cardWin) {
      await cardWin.abortWriter(entry);
      return;
    }
    try { await entry.close(); } catch (_) { /* ignore */ }
  });

  // Free space on the selected volume. A 64 MB SmartMedia fills up fast and a
  // write that runs out of room mid-card unmounts the volume on macOS, so the
  // renderer checks this before touching the card.
  ipcMain.handle('spa-fs:free-space', async (_event, token) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    try {
      const st = await fsp.statfs(root);
      const free = Number(st.bavail) * Number(st.bsize);
      const total = Number(st.blocks) * Number(st.bsize);
      if (cardWin) cardWin.log(`free    ${root} free=${free} total=${total}`);
      return { free, total };
    } catch {
      return null;
    }
  });

  ipcMain.handle('spa-fs:read-file', async (_event, token, relPath) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath);
    const data = await fsp.readFile(abs);
    return new Uint8Array(data);
  });

  ipcMain.handle('spa-fs:list-dir', async (_event, token, relPath) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath || '.');
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      const full = path.join(abs, entry.name);
      let size = 0;
      if (!entry.isDirectory()) {
        try { size = (await fsp.stat(full)).size; } catch { size = 0; }
      }
      out.push({ name: entry.name, size, dir: entry.isDirectory() });
    }
    return out;
  });

  ipcMain.handle('spa-fs:stat', async (_event, token, relPath) => {
    const root = fsRoots.get(token);
    if (!root) throw new Error('Card folder token expired.');
    const abs = resolveInside(root, relPath);
    const st = await fsp.stat(abs);
    return { size: st.size };
  });
}

// ZIP import bridge. Extracting on the main process keeps the renderer from
// holding the archive *and* its inflated copy in memory, so there is no
// practical size limit any more (the only limits are disk space and time).
function registerZipImportBridge() {
  if (zipImportReady) return;
  zipImportReady = true;

  const publish = (result) => {
    // Keep one extraction at a time: the previous tree is dead weight.
    for (const entry of zipImportRoots.values()) {
      try { fs.rmSync(entry.root, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    zipImportRoots.clear();
    const token = `zip-${++zipImportSeq}`;
    zipImportRoots.set(token, { root: result.root });
    const entries = [];
    const walk = (dir, prefix) => {
      for (const name of fs.readdirSync(dir)) {
        const abs = path.join(dir, name);
        const rel = prefix ? `${prefix}/${name}` : name;
        let st;
        try { st = fs.statSync(abs); } catch { continue; }
        if (st.isDirectory()) walk(abs, rel);
        else entries.push({ name, path: rel, size: st.size, url: `/__zipimport/${token}/${rel}` });
      }
    };
    walk(result.root, '');
    return { ok: true, token, entries, bytes: result.bytes };
  };

  ipcMain.handle('spa-zip:extract', async (_event, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return { ok: false, reason: 'missing-path' };
    try {
      return publish(await extractZipToTemp(filePath, app.getPath('temp')));
    } catch (err) {
      logCrash('zip-extract', `${filePath} :: ${err && err.message ? err.message : err}`);
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-zip:pick', async () => {
    const parent = BrowserWindow.getFocusedWindow();
    const options = {
      properties: ['openFile'],
      filters: [{ name: 'ZIP', extensions: ['zip'] }],
    };
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, cancelled: true };
    try {
      return publish(await extractZipToTemp(picked.filePaths[0], app.getPath('temp')));
    } catch (err) {
      logCrash('zip-extract', `${picked.filePaths[0]} :: ${err && err.message ? err.message : err}`);
      return { ok: false, message: String((err && err.message) || err) };
    }
  });
}

// MK2 USB link bridge. Browsing is read-only; project send and raw
// BACKUP PROJECT restore are explicit writes with a target backup/rollback.
let mk2Link = null;
let mk2BridgeReady = false;
// token -> { root, persistent }, served by the local HTTP server so the
// renderer can pull a project without one IPC round trip per megabyte.
const mk2PullRoots = new Map();
let mk2PullSeq = 0;

// Projects already copied from the MK2, kept on disk between launches. Keyed
// by slot + PADCONF signature, so a machine-side change invalidates them.
// Two projects is enough for a live set and leaves room on a full disk.
const MK2_PROJECT_CACHE_LIMIT = 2;
function mk2CacheRoot() {
  return path.join(app.getPath('userData'), 'mk2-cache');
}
// A cached tree is only usable when every pad referenced by PADCONF has its
// .SMP with the exact size recorded there. A USB hiccup used to leave a
// zero-byte file behind and the import then looked like an empty project.
function mk2CacheIsComplete(cacheDir) {
  try {
    const conf = fs.readFileSync(path.join(cacheDir, 'PADCONF.BIN'));
    if (conf.length < 0xa0 || conf.readUInt32BE(4) !== 160) return false;
    for (let i = 0; i < 160; i++) {
      const offset = 0xa0 + i * 172;
      if (offset + 4 > conf.length) return false;
      const size = conf.readUInt32BE(offset);
      if (size <= 0) continue;
      const bank = Math.floor(i / 16) + 1;
      const pad = (i % 16) + 1;
      const name = `BANK${bank}-${String(pad).padStart(2, '0')}.SMP`;
      const st = fs.statSync(path.join(cacheDir, 'SMPL', name), { throwIfNoEntry: false });
      if (!st || !st.isFile() || st.size !== size) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Audio identity of a project: which pad slots hold a sample and their byte
// sizes. Pad names/parameters can change without touching the audio files;
// comparing this lets us refresh only PADCONF.BIN and reuse the samples.
function mk2PadconfAudioSignature(conf) {
  if (!conf || conf.length < 0xa0 || conf.readUInt32BE(4) !== 160) return null;
  const parts = [];
  for (let i = 0; i < 160; i++) {
    const offset = 0xa0 + i * 172;
    if (offset + 4 > conf.length) break;
    const size = conf.readUInt32BE(offset);
    if (size > 0) parts.push(`${i}:${size}`);
  }
  return parts.join('|');
}

function findMk2CacheSibling(cacheKey) {
  try {
    const root = mk2CacheRoot();
    const slotPrefix = cacheKey.split('_').slice(0, 2).join('_') + '_';
    if (!fs.existsSync(root)) return null;
    const candidates = fs
      .readdirSync(root)
      .filter((name) => name !== cacheKey && name.startsWith(slotPrefix))
      .map((name) => {
        const abs = path.join(root, name);
        return { abs, mtime: fs.statSync(abs).mtimeMs };
      })
      .filter((entry) => fs.existsSync(path.join(entry.abs, 'PADCONF.BIN')))
      .sort((a, b) => b.mtime - a.mtime);
    return candidates.length > 0 ? candidates[0].abs : null;
  } catch {
    return null;
  }
}

function pruneMk2ProjectCache(keepDir) {
  try {
    const root = mk2CacheRoot();
    if (!fs.existsSync(root)) return;
    const dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const abs = path.join(root, entry.name);
        return { abs, mtime: fs.statSync(abs).mtimeMs };
      })
      .filter((entry) => entry.abs !== keepDir)
      .sort((a, b) => b.mtime - a.mtime);
    for (const entry of dirs.slice(Math.max(0, MK2_PROJECT_CACHE_LIMIT - 1))) {
      try { fs.rmSync(entry.abs, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  } catch {
    /* the cache is best effort */
  }
}
// In-flight project upload: { token, index, dir, backupDir, ... }
let mk2Send = null;
// In-flight raw restore from a BACKUP PROJECT folder. Kept separate from
// mk2Send so the normal "Send project" path keeps its exact behaviour.
let mk2Restore = null;
// Long storage jobs that hold the USB queue (backup before a send, restore,
// pull). `mk2Send`/`mk2Restore` only exist once the job is under way, so the
// background bank follow kept polling during the minutes-long backup and
// competed with it. A deadline is refreshed while bytes flow: no counter to
// unwind on error paths, and follow resumes by itself.
let mk2HeavyUntil = 0;

function mk2MarkHeavy(ms) {
  mk2HeavyUntil = Math.max(mk2HeavyUntil, Date.now() + Math.max(1000, Number(ms) || 10000));
}

const mk2RestoreSources = new Map();
let mk2RestoreSeq = 0;

let sp555Bridge = null;
let sp555BridgeWanted = false;
let sp555RestartTimer = null;

const SP555_HELPER = path.join(__dirname, 'native', 'sp555_tool');

function startSp555Bridge() {
  if (process.platform !== 'darwin') return { ok: false, reason: 'platform' };
  sp555BridgeWanted = true;
  if (sp555Bridge) return { ok: true, running: true };
  if (!fs.existsSync(SP555_HELPER)) return { ok: false, reason: 'missing-helper' };
  const child = spawn(SP555_HELPER, ['midi', '86400'], {
    cwd: path.dirname(SP555_HELPER),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  sp555Bridge = child;
  child.stdout.on('data', (d) => console.log('[sp555-midi]', String(d).trim()));
  child.stderr.on('data', (d) => console.warn('[sp555-midi]', String(d).trim()));
  child.on('exit', () => {
    sp555Bridge = null;
    if (!sp555BridgeWanted || sp555RestartTimer) return;
    sp555RestartTimer = setTimeout(() => {
      sp555RestartTimer = null;
      if (sp555BridgeWanted) startSp555Bridge();
    }, 5000);
  });
  return { ok: true, running: true };
}

function stopSp555Bridge() {
  sp555BridgeWanted = false;
  if (sp555RestartTimer) {
    clearTimeout(sp555RestartTimer);
    sp555RestartTimer = null;
  }
  if (sp555Bridge) {
    try { sp555Bridge.kill('SIGTERM'); } catch { /* ignore */ }
    sp555Bridge = null;
  }
  return { ok: true };
}

const MK2_PROJECT_ROOT = 'ROLAND/SP-404MKII';
const MK2_BACKUP_FORMAT = 'sp-architect-mk2-backup';
const MK2_BACKUP_VERSION = 1;

function mk2SlotDir(index) {
  return `${MK2_PROJECT_ROOT}/PROJECT_${String(index).padStart(2, '0')}`;
}

function mk2ValidSlot(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 16 ? n : null;
}

function mk2Busy() {
  return !!(mk2Send || mk2Restore || Date.now() < mk2HeavyUntil);
}

function mk2JobEvent(event, channel, payload) {
  if (event.sender && !event.sender.isDestroyed()) event.sender.send(channel, payload);
}

function mk2BytesLabel(n) {
  const value = Number(n) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function mk2FolderStamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function uniqueBackupDir(parent) {
  const base = path.join(parent, `SP-Architect-MK2-Backup_${mk2FolderStamp()}`);
  if (!fs.existsSync(base)) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}-${i}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not create a unique backup folder.');
}

function writeBackupManifest(root, manifest) {
  const target = path.join(root, 'manifest.json');
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.renameSync(tmp, target);
}

function localTreePlan(root) {
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error('The backup project is not a real folder.');
  }
  const entries = [];
  let files = 0;
  let bytes = 0;
  const walk = (dir, prefix) => {
    const names = fs.readdirSync(dir).sort((a, b) => a.localeCompare(b));
    for (const name of names) {
      const abs = path.join(dir, name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) {
        throw new Error(`The backup contains a symbolic link (${name}); copy it as real files first.`);
      }
      const rel = prefix ? `${prefix}/${name}` : name;
      if (st.isDirectory()) {
        walk(abs, rel);
      } else if (st.isFile()) {
        files += 1;
        bytes += st.size;
        entries.push({ abs, rel, size: st.size });
      } else {
        throw new Error(`The backup contains an unsupported file (${rel}).`);
      }
    }
  };
  walk(root, '');
  return { files, bytes, entries };
}

function findBackupRoot(chosen) {
  if (fs.existsSync(path.join(chosen, 'manifest.json'))) return chosen;
  const candidates = fs
    .readdirSync(chosen, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(chosen, e.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'manifest.json')));
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new Error('Several backups were found. Choose the folder that contains manifest.json.');
  }
  throw new Error('No manifest.json found. Choose a folder created by BACKUP PROJECT.');
}

function readBackupManifest(chosen) {
  const root = findBackupRoot(chosen);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  } catch (err) {
    throw new Error(`Invalid backup manifest: ${err.message || err}`);
  }
  if (raw.format !== MK2_BACKUP_FORMAT || Number(raw.version) !== MK2_BACKUP_VERSION) {
    throw new Error('This folder is not a SP Architect MK2 backup (wrong format or version).');
  }
  if (!Array.isArray(raw.projects) || raw.projects.length === 0) {
    throw new Error('The backup manifest contains no project.');
  }
  const base = path.resolve(root);
  const projects = raw.projects.map((p) => {
    const slot = mk2ValidSlot(p.slot);
    if (!slot) throw new Error('The backup manifest contains an invalid project slot.');
    const folder = String(p.folder || `PROJECT_${String(slot).padStart(2, '0')}`);
    if (!/^PROJECT_\d{2}$/.test(folder)) {
      throw new Error(`The backup manifest contains an invalid folder (${folder}).`);
    }
    const abs = path.resolve(base, folder);
    if (abs !== base && !abs.startsWith(base + path.sep)) {
      throw new Error('The backup manifest points outside its own folder.');
    }
    return {
      slot,
      name: String(p.name || `PROJECT_${String(slot).padStart(2, '0')}`),
      samples: Number(p.samples) || 0,
      files: Number(p.files) || 0,
      bytes: Number(p.bytes) || 0,
      folder,
    };
  });
  return { root, manifest: { ...raw, projects } };
}

async function pickFolder(title) {
  const parent = BrowserWindow.getFocusedWindow();
  const properties = ['openDirectory'];
  if (process.platform === 'darwin') properties.push('createDirectory');
  else if (process.platform === 'win32') properties.push('promptToCreate');
  const picked = parent
    ? await dialog.showOpenDialog(parent, { title, properties })
    : await dialog.showOpenDialog({ title, properties });
  if (picked.canceled || !picked.filePaths[0]) return null;
  return picked.filePaths[0];
}

// Write a local backup tree back onto the device. Used by the rollback path.
async function restoreBackupTree(state) {
  await mk2Link.selectProject(state.index - 1);
  await mk2Link.prepareRestore();
  for (const sub of ['SMPL', 'PTN', 'PICTURE']) {
    await mk2Link.mkdir('internal', `${state.dir}/${sub}`);
  }
  const walk = async (dir, prefix) => {
    for (const name of fs.readdirSync(dir)) {
      const abs = path.join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      if (fs.statSync(abs).isDirectory()) await walk(abs, rel);
      else await mk2Link.writeFile('internal', `${state.dir}/${rel}`, fs.readFileSync(abs));
    }
  };
  await walk(state.backupDir, '');
  await mk2Link.reloadProject(state.index - 1);
}

let powerBlockId = null;

/** Keep the machine awake during a long export/import. */
function registerPowerBridge() {
  ipcMain.handle('spa-power:block', () => {
    if (powerBlockId === null || !powerSaveBlocker.isStarted(powerBlockId)) {
      powerBlockId = powerSaveBlocker.start('prevent-app-suspension');
    }
    return { ok: true, id: powerBlockId };
  });
  ipcMain.handle('spa-power:unblock', () => {
    if (powerBlockId !== null && powerSaveBlocker.isStarted(powerBlockId)) {
      powerSaveBlocker.stop(powerBlockId);
    }
    powerBlockId = null;
    return { ok: true };
  });
}

function registerClipboardBridge() {
  ipcMain.handle('spa-clipboard:write', async (_event, text) => {
    try {
      clipboard.writeText(String(text || ''));
      return { ok: true };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });
}

function registerSp555Bridge() {
  ipcMain.handle('spa-sp555:start', async () => startSp555Bridge());
  ipcMain.handle('spa-sp555:stop', async () => stopSp555Bridge());
  ipcMain.handle('spa-sp555:status', async () => ({
    ok: true,
    running: !!sp555Bridge,
    wanted: sp555BridgeWanted,
    helper: fs.existsSync(SP555_HELPER),
  }));
}

function registerMk2Bridge() {
  if (mk2BridgeReady) return;
  mk2BridgeReady = true;

  const { findPorts, Mk2Link } = require('./mk2-link');

  ipcMain.handle('spa-mk2:ports', async () => findPorts());

  ipcMain.handle('spa-mk2:connect', async (_event, devicePath) => {
    await stopMk2FollowAsync();
    const ports = findPorts();
    // Reuse the open link whenever possible. Closing and reopening the CDC
    // port makes the device drop the session (and can reset it), which is what
    // left the folder view empty after FOLLOW had been running.
    if (mk2Link && (!devicePath || mk2Link.device === devicePath)) {
      try {
        mk2Link.setRawHandler(null);
        const status = await mk2Link.poll();
        // No free-space probe here. It takes 6-12 s on a busy card, and no
        // matter how it is bounded it risks leaving a reply in flight that the
        // next command would consume. The storage view asks for it explicitly
        // (`spa-mk2:free`), on its own, once the link is up.
        installMk2RawHandler();
        return { ok: true, device: mk2Link.device, status, reused: true };
      } catch {
        try { mk2Link.setRawHandler(null); } catch { /* ignore */ }
        try { mk2Link.close(); } catch { /* ignore */ }
        mk2Link = null;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    if (mk2Link) {
      try { mk2Link.setRawHandler(null); } catch { /* ignore */ }
      mk2Link.close();
      mk2Link = null;
      // Give the CDC-ACM interface a moment to be released before reopening it.
      await new Promise((r) => setTimeout(r, 400));
    }
    if (ports.length === 0) return { ok: false, reason: 'no-port' };
    const target = devicePath || ports[0].path;
    const owner = mk2PortOwner(target);
    if (owner) {
      return {
        ok: false,
        reason: 'port-busy',
        message: `Another application is using ${target} (PID ${owner}). Quit the other copy of SP Architect, then connect again.`,
      };
    }
    const link = newMk2Link(target);
    try {
      const status = await link.connect();
      mk2Link = link;
      installMk2RawHandler();
      return { ok: true, device: target, status };
    } catch (err) {
      link.close();
      return { ok: false, reason: 'connect-failed', message: String(err.message || err) };
    }
  });

  // Read-only diagnostic: probes several possible volume roots so an empty
  // folder can be traced to a path problem instead of guessed at.
  ipcMain.handle('spa-mk2:diag', async () => {
    const report = {
      platform: process.platform,
      ports: findPorts(),
      connected: !!mk2Link,
      device: mk2Link ? mk2Link.device : null,
      probes: [],
    };
    if (!mk2Link) return { ok: false, reason: 'not-connected', report };
    const probe = async (label, fn) => {
      const started = Date.now();
      try {
        const value = await fn();
        report.probes.push({ label, ok: true, ms: Date.now() - started, value });
      } catch (err) {
        report.probes.push({
          label,
          ok: false,
          ms: Date.now() - started,
          error: String((err && err.message) || err),
          errno: err && err.errno,
        });
      }
    };
    let selected = null;
    await probe('status poll', async () => {
      selected = await mk2Link.poll();
      return selected;
    });
    await probe('pad block selected', async () => {
      if (!selected) throw new Error('no status');
      const padIndex = selected.bank * 16 + (selected.pad - 1);
      const block = await mk2Link.padBlock(padIndex);
      const parsed = parseMk2PadState(block, padIndex);
      return {
        padIndex,
        length: block.length,
        occupied: parsed ? parsed.occupied : null,
        state: parsed,
        hex: block.toString('hex'),
      };
    });
    await probe('free internal', () => mk2Link.freeKbFor('internal'));
    await probe('free card', () => mk2Link.freeKbFor('card'));
    // The device root is `/SP404REMOTE//`, so a child is `/SP404REMOTE///X`
    // (three slashes). Both forms are probed: the two-slash form is what a
    // wrong path looks like, and it returns an empty folder instead of an
    // error, which is exactly the symptom this diagnostic must expose.
    const paths = [
      '/SP404REMOTE//',
      '/SP404REMOTE///',
      '/SP404REMOTE///ROLAND',
      '/SP404REMOTE///ROLAND/SP-404MKII',
      '/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_01',
      '/SP404REMOTE//ROLAND',
      'SD:',
      'SD:/',
      'SD:/ROLAND',
      '/',
      '/ROLAND',
    ];
    for (const path of paths) {
      await probe(`list ${path}`, async () => {
        const entries = await mk2Link.listPath(path, false);
        return {
          count: entries.length,
          names: entries.slice(0, 10).map((e) => e.name + (e.dir ? '/' : '')),
        };
      });
    }
    report.lastPadWrite = lastPadWrite;
    report.padWriteLog = padWriteLog;
    report.padFrame = padFrame ? { parsed: padFrame.parsed, ageMs: Date.now() - padFrame.ts } : null;
    return { ok: true, report };
  });

  ipcMain.handle('spa-mk2:pad-read', async (_event, padIndex) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (!Number.isInteger(padIndex) || padIndex < 0 || padIndex > 159) {
      return { ok: false, reason: 'no-pad' };
    }
    try {
      // Re-select the pad first: the device can keep a stale pad block after
      // edits made on the machine itself (Fixed Velocity via Shift+Pad 1).
      try { await mk2Link.selectPad(padIndex); } catch { /* best effort */ }
      const block = await mk2Link.padBlock(padIndex);
      const parsed = parseMk2PadState(block, padIndex);
      if (!parsed) return { ok: false, reason: 'no-frame' };
      padFrame = { buf: block, parsed, ts: Date.now() };
      return { ok: true, pad: parsed };
    } catch (err) {
      return { ok: false, reason: 'error', message: String(err?.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:pad-state', async () => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (!padFrame) return { ok: false, reason: 'no-frame' };
    return {
      ok: true,
      pad: padFrame.parsed,
      length: padFrame.buf.length,
      ageMs: Date.now() - padFrame.ts,
    };
  });

  // Write pad parameters with the documented channel-5 packets. The device
  // echoes each packet, then the pad block is re-read so the returned state is
  // the real one (and an empty pad is reported as such).
  ipcMain.handle('spa-mk2:pad-write', async (_event, request) => {
    // Test hook: with SP_PAD_WRITE_LOG set, every pad parameter write appends
    // one line. The feature harness uses it to prove that LOCAL never writes.
    if (process.env.SP_PAD_WRITE_LOG) {
      try {
        fs.appendFileSync(
          process.env.SP_PAD_WRITE_LOG,
          `${new Date().toISOString()} ${JSON.stringify(request || {})}\n`
        );
      } catch {
        /* never break a write because of the log */
      }
    }
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    let padIndex = Number.isInteger(req.padIndex) ? req.padIndex : null;
    if (padIndex === null && padFrame?.parsed) {
      padIndex =
        (padFrame.parsed.bank.charCodeAt(0) - 65) * 16 + (padFrame.parsed.pad - 1);
    }
    if (padIndex === null || padIndex < 0 || padIndex > 159) {
      return { ok: false, reason: 'no-pad' };
    }
    const last = padFrame?.parsed ?? null;
    const writes = [];
    const add = (paramId, value, label) => writes.push({ paramId, value: value | 0, label });
    const flagsTouched =
      typeof req.fixedVelocity === 'boolean' || Number.isFinite(req.chromaticMode);
    const lastPadIndex = last && last.bank
      ? (String(last.bank).charCodeAt(0) - 65) * 16 + (Number(last.pad) - 1)
      : -1;
    let baseFlags =
      lastPadIndex === padIndex && typeof last?.flags === 'number' ? last.flags : null;
    if (flagsTouched && baseFlags === null) {
      // Preserve One Shot and the unknown bit 2 when editing Fixed
      // Velocity/Chromatic without a fresh pad frame.
      try {
        const block = await mk2Link.padBlock(padIndex);
        const parsed = parseMk2PadState(block, padIndex);
        baseFlags = typeof parsed?.flags === 'number' ? parsed.flags : 0;
      } catch {
        baseFlags = 0;
      }
    }
    if (Number.isFinite(req.volume)) add(0x69, req.volume, 'volume');
    if (typeof req.gate === 'boolean') add(0x6a, req.gate ? 1 : 0, 'gate');
    if (typeof req.loop === 'boolean') add(0x6b, req.loop ? 1 : 0, 'loop');
    // Ping-pong only plays when LOOP is on (and lights the LOOP button).
    if (req.pingPong === true && req.loop !== true) add(0x6b, 1, 'loop-for-pingpong');
    if (Number.isFinite(req.muteGroup)) add(0x6d, req.muteGroup, 'mute');
    if (Number.isFinite(req.bpm)) add(0x6f, req.bpm, 'bpm');
    if (Number.isFinite(req.pitch)) add(0x73, req.pitch, 'pitch');
    if (Number.isFinite(req.fine)) add(0x74, req.fine, 'fine');
    if (typeof req.reverse === 'boolean' || typeof req.pingPong === 'boolean') {
      const reverse = typeof req.reverse === 'boolean' ? req.reverse : !!last?.reverse;
      const pingPong = typeof req.pingPong === 'boolean' ? req.pingPong : !!last?.pingPong;
      const direction = pingPong ? (reverse ? 3 : 2) : reverse ? 1 : 0;
      add(0x75, direction, 'direction');
    }
    if (Number.isFinite(req.pan)) add(0x78, Math.max(13, Math.min(115, req.pan)), 'pan');
    if (Number.isFinite(req.linkGroup)) add(0x79, req.linkGroup, 'link');
    if (Number.isFinite(req.bus)) add(0x7a, req.bus, 'bus');
    if (Number.isFinite(req.release)) add(0x7f, req.release, 'release');
    // Phase 2 performance parameters (protocol 03-parameters.md).
    if (typeof req.bpmSync === 'boolean') add(0x6e, req.bpmSync ? 1 : 0, 'bpmSync');
    if (flagsTouched) {
      let flags = baseFlags ?? 0;
      if (typeof req.fixedVelocity === 'boolean') {
        flags = req.fixedVelocity ? flags | 0x01 : flags & ~0x01;
      }
      if (Number.isFinite(req.chromaticMode)) {
        flags &= ~0x18;
        if (req.chromaticMode === 1) flags |= 0x08;
        else if (req.chromaticMode === 2) flags |= 0x10;
      }
      add(0x70, flags, 'flags');
    }
    if (Number.isFinite(req.roll)) add(0x7b, Math.max(0, Math.min(10, req.roll)), 'roll');
    if (Number.isFinite(req.attack)) add(0x7d, Math.max(0, Math.min(127, req.attack)), 'attack');
    if (Number.isFinite(req.hold)) add(0x7e, Math.max(1, Math.min(100, req.hold)), 'hold');
    if (Number.isFinite(req.groove)) add(0x8a, Math.max(0, Math.min(8, req.groove)), 'groove');
    if (Number.isFinite(req.rate)) add(0x8b, Math.max(-7, Math.min(7, req.rate)), 'rate');
    if (Number.isFinite(req.humanize)) add(0x8c, Math.max(0, Math.min(3, req.humanize)), 'humanize');

    // VINYL is a playback mode, not just a flag. In VINYL the machine drives
    // the audible pitch from SPEED (0x76, 10000 = 100%), and writing PITCH or
    // FINE alone can be ignored. Write PITCH/FINE for the live display, then
    // VINYL, then the matching SPEED so app -> machine follows in both modes.
    const vinyl = typeof req.vinyl === 'boolean' ? req.vinyl : !!last?.vinyl;
    const pitch = Number.isFinite(req.pitch) ? req.pitch : (last?.pitch ?? 0);
    const fine = Number.isFinite(req.fine) ? req.fine : (last?.fine ?? 0);
    const pitchTouched = Number.isFinite(req.pitch) || Number.isFinite(req.fine);
    const timeStretch = Number.isFinite(req.timeStretch)
      ? Math.max(5000, Math.min(15000, Math.round(req.timeStretch)))
      : null;
    if (typeof req.vinyl === 'boolean' || (vinyl && pitchTouched)) {
      if (!Number.isFinite(req.pitch)) add(0x73, pitch, 'pitch');
      if (!Number.isFinite(req.fine)) add(0x74, fine, 'fine');
    }
    if (vinyl) {
      if (pitchTouched || typeof req.vinyl === 'boolean') {
        // The MK2's VINYL range is roughly 50-150% (-12..+7 semitones).
        const semis = Math.max(-12, Math.min(7, pitch + fine / 100));
        const speed = Math.max(
          5000,
          Math.min(15000, Math.round(10000 * Math.pow(2, semis / 12)))
        );
        // Some firmware revisions drop the mode change when SPEED is the last
        // thing it sees: put the mode before SPEED, then confirm it last.
        add(0x77, 1, 'vinyl-pre');
        add(0x76, speed, 'speed');
      }
    } else if (typeof req.vinyl === 'boolean' && req.vinyl === false) {
      // Some firmware revisions re-assert VINYL when SPEED is written: put
      // an OFF before and after the SPEED reset so the final state is SEMI.
      add(0x77, 0, 'vinyl-pre');
      // Back to SEMI: reset the vinyl speed so PITCH/FINE are again the only
      // playback-rate controls, matching the machine's SEMI behaviour. If the
      // same edit carries a Time Stretch value, use it instead of 100%.
      add(0x76, timeStretch ?? 10000, 'speed');
    } else if (timeStretch !== null && !vinyl) {
      // SEMI + BPM Sync OFF: field 0x76 is the Time Stretch percentage.
      add(0x76, timeStretch, 'timeStretch');
    }
    // Keep the mode flag last: the machine repaints its VINYL OFF/ON
    // indicator when it receives this parameter, and a later SPEED write
    // must not be the final state it sees.
    if (typeof req.vinyl === 'boolean') add(0x77, req.vinyl ? 1 : 0, 'vinyl');
    if (writes.length === 0) return { ok: false, reason: 'no-params' };
    const applied = [];
    let echoed = 0;
    try {
      for (const w of writes) {
        try {
          await mk2Link.setPadParam(w.paramId, padIndex, w.value);
          echoed += 1;
        } catch {
          // Some firmware revisions may not echo; the block read below decides.
        }
        applied.push(w.label);
      }
      let block = await mk2Link.padBlock(padIndex);
      let parsed = parseMk2PadState(block, padIndex);
      // Re-select the pad so the device redraws its pad screen with the new
      // value instead of waiting for the user to leave the menu. This now uses
      // the global bank/pad parameters, so it no longer jumps to another pad.
      try { await mk2Link.selectPad(padIndex); } catch { /* best effort */ }
      // Refresh after every live parameter write: the machine can otherwise
      // keep the previous pad values in its audio engine until the pad screen
      // is refreshed. Fire-and-forget so a numeric drag stays smooth.
      try { await mk2Link.fireRefreshPad(padIndex); } catch { /* best effort */ }

      // Fixed Velocity / Chromatic live in the mode-flags word (0x70). Some
      // firmware revisions acknowledge the parameter but do not keep bit 0
      // until the pad block itself is written back, so verify after the
      // refresh and fall back to the documented block write (1E pad …).
      let flagsApplied = null;
      let flagsAfterParam = null;
      let flagsAfterBlock = null;
      if (flagsTouched) {
        const wanted = writes.filter((w) => w.label === 'flags').pop();
        if (wanted) {
          const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          const readFlags = async () => {
            const freshBlock = await mk2Link.padBlock(padIndex);
            const freshParsed = parseMk2PadState(freshBlock, padIndex);
            return {
              freshBlock,
              freshParsed,
              flags: typeof freshParsed?.flags === 'number' ? freshParsed.flags : null,
            };
          };
          await wait(200);
          let check = await readFlags();
          flagsAfterParam = check.flags;
          if (check.freshBlock && check.freshBlock.length >= 199) {
            try {
              const raw = Buffer.from(check.freshBlock.subarray(0, 199));
              raw.writeUInt32LE(wanted.value >>> 0, 0x2b);
              await mk2Link.editBracketStart();
              await mk2Link.sendPadBlock(raw);
              await mk2Link.refreshPad(padIndex);
              await mk2Link.editBracketEnd();
              await wait(250);
              check = await readFlags();
              flagsAfterBlock = check.flags;
            } catch {
              /* keep flagsAfterBlock null and report it to the app */
            }
          }
          flagsApplied = (flagsAfterBlock ?? flagsAfterParam) === wanted.value;
          if (check.freshParsed) {
            block = check.freshBlock;
            parsed = check.freshParsed;
          }
        }
      }

      let vinylOffFailed = false;
      let vinylApplied = null;
      if (typeof req.vinyl === 'boolean') {
        // VINYL ON/OFF is a mode flag: verify that it really changed. Some
        // firmware revisions drop the write when SPEED is the last thing it
        // sees, so retry the mode once after the refresh, in both directions.
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        await wait(250);
        let afterBlock = await mk2Link.padBlock(padIndex);
        let after = parseMk2PadState(afterBlock, padIndex);
        const wrong = () => (after ? after.vinyl !== req.vinyl : false);
        if (wrong()) {
          try { await mk2Link.setPadParam(0x77, padIndex, req.vinyl ? 1 : 0); } catch { /* best effort */ }
          try { await mk2Link.fireRefreshPad(padIndex); } catch { /* best effort */ }
          await wait(250);
          afterBlock = await mk2Link.padBlock(padIndex);
          after = parseMk2PadState(afterBlock, padIndex);
        }
        vinylApplied = after ? after.vinyl === req.vinyl : null;
        if (req.vinyl === false && after?.vinyl) {
          vinylOffFailed = true;
        }
        if (after) {
          parsed = after;
          block = afterBlock;
        }
        // Force the machine to repaint the pad screen; without this, VINYL
        // only appears after leaving and re-entering the screen.
        // Force the pad screen to repaint: some firmware revisions only redraw
        // VINYL after the selected pad changes, so visit a neighbour and come
        // back. Harmless if the device ignores it.
        try {
          const neighbour = padIndex === 0 ? 1 : padIndex - 1;
          await mk2Link.selectPad(neighbour);
          await wait(120);
          await mk2Link.selectPad(padIndex);
          await mk2Link.fireRefreshPad(padIndex);
        } catch {
          /* best effort */
        }
      }
      if (parsed) {
        padFrame = { buf: block, parsed, ts: Date.now() };
        if (follow && !follow.sender.isDestroyed()) {
          const key = JSON.stringify(parsed);
          if (key !== follow.lastPad) {
            follow.lastPad = key;
            follow.sender.send('spa-mk2:follow-pad', parsed);
          }
        }
      }
      const result = {
        ok: true,
        padIndex,
        applied,
        echoed,
        occupied: parsed ? parsed.occupied : null,
        state: parsed,
        vinylOffFailed,
        vinylApplied,
        flagsApplied,
        flagsAfterParam,
        flagsAfterBlock,
        bytes: block.length,
      };
      lastPadWrite = { at: Date.now(), request: req, result };
      padWriteLog.push(lastPadWrite);
      if (padWriteLog.length > 10) padWriteLog.splice(0, padWriteLog.length - 10);
      return result;
    } catch (err) {
      const result = {
        ok: false,
        reason: 'write-failed',
        message: String((err && err.message) || err),
        applied,
      };
      lastPadWrite = { at: Date.now(), request: req, result };
      padWriteLog.push(lastPadWrite);
      if (padWriteLog.length > 10) padWriteLog.splice(0, padWriteLog.length - 10);
      return result;
    }
  });

  ipcMain.handle('spa-mk2:rename-project', async (_event, index, name) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const clean = String(name || '').trim().slice(0, 31);
    if (!clean) return { ok: false, message: 'The name is empty.' };
    if (/[^\x20-\x7e]/.test(clean)) {
      return { ok: false, message: 'Only printable ASCII characters are allowed.' };
    }
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(n).padStart(2, '0')}`;
    const padconf = `${dir}/PADCONF.BIN`;
    try {
      const status = await mk2Link.poll();
      if (status.mode === 4) {
        return { ok: false, reason: 'playing', message: 'Stop playback on the MK2 first.' };
      }
      const st = await mk2Link.stat('internal', padconf);
      if (!st) {
        return {
          ok: false,
          reason: 'empty',
          message: 'This project is empty; add a sample before naming it.',
        };
      }
      const previous = await mk2Link.readWholeFile('internal', padconf);
      if (previous.length < 0x80 + 32) {
        return { ok: false, reason: 'invalid', message: 'Invalid PADCONF.BIN.' };
      }
      if (previous.length >= 9 && previous[8] < 3) {
        return {
          ok: false,
          reason: 'old-version',
          message: 'This project was saved by older firmware and cannot hold a name.',
        };
      }
      // The project name lives at 0x80 in PADCONF.BIN (32 bytes, space-padded,
      // NUL-terminated). Patching the file works for any slot without making it
      // the current project first.
      const patched = Buffer.from(previous);
      patched.fill(0x20, 0x80, 0x80 + 32);
      Buffer.from(clean, 'latin1').copy(patched, 0x80);
      patched[0x9f] = 0x00;
      try {
        await mk2Link.writeFile('internal', padconf, patched);
      } catch (err) {
        try { await mk2Link.writeFile('internal', padconf, previous); } catch { /* ignore */ }
        return { ok: false, message: String((err && err.message) || err) };
      }
      if (status.project === n) {
        // The loaded project reads its name from the file on reload.
        try { await mk2Link.reloadProject(n - 1); } catch { /* best effort */ }
      }
      return { ok: true, name: clean };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:select-project', async (_event, index) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    try {
      await mk2Link.selectProject(n - 1);
      const deadline = Date.now() + 15000;
      for (;;) {
        const status = await mk2Link.poll();
        if (status.project === n) return { ok: true, project: n };
        if (Date.now() > deadline) {
          return { ok: false, message: 'The device did not switch to the project.' };
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:select-pad', async (_event, padIndex) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const pad = Number(padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try {
      await mk2Link.selectPad(pad);
      return { ok: true, padIndex: pad };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:preview', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try {
      await mk2Link.previewPad(pad, !!req.play);
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:waveform', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try {
      const channels = Number(req.channels) === 2 ? 2 : 1;
      const sizeBytes = Number(req.sizeBytes) || 0;
      const rawPairs = await mk2Link.padWaveform(pad, channels, sizeBytes);
      if (!rawPairs.length) return { ok: false, reason: 'no-peaks' };
      // padWaveform returns raw int16 min/max pairs. The Waveform component
      // expects -1..1; without this normalization every pair clamps to +-1
      // and the pad renders as a solid block.
      const pairs = rawPairs.map((v) => Math.max(-1, Math.min(1, Number(v) / 32768)));
      const points = pairs.length / 2;
      const wave = [];
      for (let i = 0; i < points; i++) {
        wave.push(Math.max(Math.abs(pairs[i * 2]), Math.abs(pairs[i * 2 + 1])));
      }
      return { ok: true, peaks: pairs, wave };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  // Send one pad to the device: back up the target, write the SMP, send the
  // 199-byte pad block, commit, then verify. On any failure the previous SMP
  // and block are restored.
  ipcMain.handle('spa-mk2:send-pad', async (event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    const smp = Buffer.from(req.smp || []);
    const block = Buffer.from(req.block || []);
    if (!smp.length || block.length < 199) return { ok: false, reason: 'bad-payload' };
    let status;
    try {
      status = await mk2Link.poll();
    } catch {
      return { ok: false, reason: 'not-connected' };
    }
    const project = status.project;
    const bank = Math.floor(pad / 16);
    const inBank = pad % 16;
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/SMPL`;
    const file = `${dir}/BANK${bank + 1}-${String(inBank + 1).padStart(2, '0')}.SMP`;
    await stopMk2FollowAsync();
    installMk2RawHandler();
    let backupSmp = null;
    let backupBlock = null;
    let backupParsed = null;
    try {
      const st = await mk2Link.stat('internal', file);
      if (st && st.size > 0) backupSmp = await mk2Link.readWholeFile('internal', file);
      backupBlock = await mk2Link.padBlock(pad);
      backupParsed = backupBlock ? parseMk2PadState(backupBlock, pad) : null;
    } catch {
      /* empty target: nothing to back up */
    }
    const progress = (sent, total) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('spa-mk2:send-pad-progress', { padIndex: pad, sent, total });
      }
    };
    try {
      await mk2Link.importBracketStart();
      await mk2Link.allocatePad(pad);
      await mk2Link.writeFile('internal', file, smp, progress);
      await mk2Link.sendPadBlock(block);
      await mk2Link.refreshPad(pad);
      await mk2Link.importBracketEnd();
      // Groove/Rate/Humanize are fields 66-68, beyond the 199-byte block and
      // outside the import bracket. Send them after the pad is committed.
      const extended = [];
      if (Number.isFinite(req.groove)) {
        extended.push([0x8a, Math.max(0, Math.min(8, req.groove))]);
      }
      if (Number.isFinite(req.rate)) {
        extended.push([0x8b, Math.max(-7, Math.min(7, req.rate))]);
      }
      if (Number.isFinite(req.humanize)) {
        extended.push([0x8c, Math.max(0, Math.min(3, req.humanize))]);
      }
      for (const [paramId, value] of extended) {
        try {
          await mk2Link.setPadParam(paramId, pad, value);
        } catch {
          /* best effort: the block itself is already committed */
        }
      }
      try { await mk2Link.refreshPad(pad); } catch { /* best effort */ }
      const st = await mk2Link.stat('internal', file);
      const after = await mk2Link.padBlock(pad);
      const parsed = parseMk2PadState(after, pad);
      padFrame = { buf: after, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, project, size: st ? st.size : null, state: parsed };
    } catch (err) {
      // Rollback: restore the previous sample and block, or remove the new file.
      try {
        if (backupSmp) {
          await mk2Link.writeFile('internal', file, backupSmp);
        } else {
          await mk2Link.unlink('internal', file);
        }
        if (backupBlock) {
          await mk2Link.sendPadBlock(backupBlock.subarray(0, 199));
          if (backupParsed) {
            for (const [paramId, value] of [
              [0x8a, backupParsed.groove ?? 0],
              [0x8b, backupParsed.rate ?? 0],
              [0x8c, backupParsed.humanize ?? 0],
            ]) {
              try { await mk2Link.setPadParam(paramId, pad, value); } catch { /* best effort */ }
            }
          }
          await mk2Link.refreshPad(pad);
        }
        await mk2Link.importBracketEnd();
      } catch {
        /* best effort */
      }
      return {
        ok: false,
        reason: 'write-failed',
        message: String((err && err.message) || err),
        restored: !!backupSmp,
      };
    }
  });

  ipcMain.handle('spa-mk2:delete-pad', async (_event, padIndex) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const pad = Number(padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    await stopMk2FollowAsync();
    installMk2RawHandler();
    try {
      await mk2Link.deletePadSample(pad);
      const block = await mk2Link.padBlock(pad).catch(() => null);
      const parsed = block ? parseMk2PadState(block, pad) : null;
      if (parsed) padFrame = { buf: block, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, state: parsed };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:rename-pad', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    const name = String(req.name || '').trim().slice(0, 23);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    if (!name) return { ok: false, reason: 'bad-name' };
    await stopMk2FollowAsync();
    installMk2RawHandler();
    try {
      await mk2Link.renamePadSample(pad, name);
      const block = await mk2Link.padBlock(pad).catch(() => null);
      const parsed = block ? parseMk2PadState(block, pad) : null;
      if (parsed) padFrame = { buf: block, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, name, state: parsed };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  // Select the bank on the device (global parameter 0x00, 0..9).
  ipcMain.handle('spa-mk2:bank-select', async (_event, bankIndex) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const bank = Number(bankIndex);
    if (!Number.isInteger(bank) || bank < 0 || bank > 9) {
      return { ok: false, reason: 'bad-bank' };
    }
    try {
      await mk2Link.setGlobalParam(0x00, bank);
      return { ok: true, bank };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  // Apply GATE / LOOP to every pad of one bank (the MK2 has no bank-level
  // gate/loop parameter, so this is 16 pad writes fired in sequence).
  ipcMain.handle('spa-mk2:bank-flags', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const bank = Number(req.bank);
    if (!Number.isInteger(bank) || bank < 0 || bank > 9) {
      return { ok: false, reason: 'bad-bank' };
    }
    const base = bank * 16;
    const sent = [];
    try {
      await stopMk2FollowAsync();
      installMk2RawHandler();
      const valueAt = (v, p) => {
        if (Array.isArray(v)) return v[p] ? 1 : 0;
        return v ? 1 : 0;
      };
      for (let p = 0; p < 16; p++) {
        if (req.gate !== undefined) {
          await mk2Link.firePadParam(0x6a, base + p, valueAt(req.gate, p));
          sent.push('gate');
        }
        if (req.loop !== undefined) {
          await mk2Link.firePadParam(0x6b, base + p, valueAt(req.loop, p));
          sent.push('loop');
        }
      }
      return { ok: true, bank, pads: 16, sent: [...new Set(sent)] };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:disconnect', async () => {
    await stopMk2FollowAsync();
    if (mk2Link) {
      mk2Link.close();
      mk2Link = null;
    }
    mk2Send = null;
    mk2Restore = null;
    stopMk2Follow();
    rawSink = null;
    return { ok: true };
  });

  ipcMain.handle('spa-mk2:list', async (_event, volume, relPath) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      const entries = await mk2Link.listDir(volume === 'card' ? 'card' : 'internal', relPath || '');
      return { ok: true, entries };
    } catch (err) {
      return { ok: false, reason: 'list-failed', message: String(err.message || err), errno: err.errno };
    }
  });

  ipcMain.handle('spa-mk2:free-space', async (_event, volume) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      return { ok: true, freeKb: await mk2Link.freeKbFor(volume === 'card' ? 'card' : 'internal') };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  // ---- diagnostic: raw frames, status, and read-only hardware follow ----

  let rawSink = null;
  let follow = null;
// LIVE mirrors pad parameters; LOCAL only polls the bank/pad position. Kept
// outside `follow` so the setting survives a stop/start of the loop.
let followParamsEnabled = true;

  // LOCAL polls the 3-byte status quickly; LIVE also reads a pad block per
  // tick, and 20 pad-block reads per second disturbed the machine's own pads.
  function followIntervalMs() {
    return followParamsEnabled ? 150 : 50;
  }

  function restartFollowTimer() {
    if (!follow) return;
    if (follow.timer) clearInterval(follow.timer);
    follow.timer = setInterval(() => void followTick(), followIntervalMs());
  }
  // Last `1e` pad-parameter frame, kept so a captured block can be sent back
  // with one flag changed (see spa-mk2:pad-write).
  let padFrame = null;
  let padWatcher = null;
  let lastPadWrite = null;
  const padWriteLog = [];

  function handlePadNotification(payload) {
    const buf = Buffer.from(payload || []);
    if (buf.length < 180 || buf[0] !== 0x1e) return null;
    const parsed = parseMk2PadState(buf);
    padFrame = { buf, parsed, ts: Date.now() };
    if (padWatcher && padFrame.ts >= padWatcher.from) {
      const resolve = padWatcher.resolve;
      padWatcher = null;
      resolve({ parsed, buf });
    }
    return parsed;
  }

  function installMk2RawHandler() {
    if (!mk2Link) return;
    // Always keep a lightweight handler while connected: the device pushes a
    // `1e` pad block only when a pad setting changes, so this costs nothing
    // and the last block stays available for the write test.
    mk2Link.setRawHandler((msg) => {
      if (rawSink) rawSink(msg);
      if (msg.channel === 5 && !msg.short) {
        const padState = handlePadNotification(msg.payload);
        if (padState && follow && !follow.sender.isDestroyed()) {
          const key = JSON.stringify(padState);
          if (key !== follow.lastPad) {
            follow.lastPad = key;
            follow.sender.send('spa-mk2:follow-pad', padState);
          }
        }
      }
    });
  }

  function parseMk2PadState(payload, padIndex) {
    const buf = Buffer.from(payload || []);
    if (buf.length < 180 || buf[0] !== 0x1e) return null;
    // The frame carries the selected pad name as ASCII ("A-1", "A-2"...).
    // An empty pad may have a blank name, so fall back to the known index.
    const text = buf.toString('latin1');
    const m = text.match(/([A-J])-(\d{1,2})/);
    let bank;
    let pad;
    if (m) {
      bank = m[1];
      pad = Number(m[2]);
    } else if (Number.isInteger(padIndex) && padIndex >= 0 && padIndex <= 159) {
      bank = String.fromCharCode(65 + Math.floor(padIndex / 16));
      pad = (padIndex % 16) + 1;
    } else {
      return null;
    }
    if (pad < 1 || pad > 16) return null;
    // Fields are u32 LE from byte 3, parameter id = 0x66 + field index:
    // id 0x69 volume -> 0x0f, 0x6a gate -> 0x13, 0x6b loop -> 0x17,
    // 0x6d mute -> 0x1f, 0x6f bpm -> 0x27, 0x73 pitch -> 0x37,
    // 0x74 fine -> 0x3b, 0x75 direction -> 0x3f, 0x76 speed -> 0x43,
    // 0x77 vinyl -> 0x47, 0x78 pan -> 0x4b, 0x79 link -> 0x4f,
    // 0x7a bus -> 0x53, 0x7f release -> 0x63.
    const nameRaw = buf.subarray(175, 199).toString('latin1');
    const name = nameRaw.replace(/\0.*$/, '').replace(/\s+$/, '').trim();
    // VINYL mode uses the SPEED field (0x43, 10000 = 100%) for the audible
    // pitch and may leave the stored PITCH/FINE fields untouched. Derive the
    // displayed semitones/cents from SPEED so machine -> app follows the
    // pitch knob in both SEMI and VINYL modes.
    const vinyl = buf.readUInt32LE(0x47) !== 0;
    const speed = buf.readUInt32LE(0x43);
    let pitch = buf.readInt32LE(0x37);
    let fine = buf.readInt32LE(0x3b);
    if (vinyl && speed >= 5000 && speed <= 15000) {
      // If the machine refreshed PITCH/FINE but left SPEED at 100%, trust the
      // explicit fields; otherwise SPEED is the audible value in VINYL mode.
      if (speed !== 10000 || (pitch === 0 && fine === 0)) {
        const semis = 12 * Math.log2(speed / 10000);
        const rounded = Math.round(Math.max(-12, Math.min(12, semis)) * 100) / 100;
        pitch = Math.trunc(rounded);
        fine = Math.round((rounded - pitch) * 100);
      }
    }
    return {
      bank,
      pad,
      name,
      occupied: buf.readUInt32LE(0x03) > 0,
      volume: buf.readUInt32LE(0x0f),
      gate: buf.readUInt32LE(0x13) !== 0,
      loop: buf.readUInt32LE(0x17) !== 0,
      muteGroup: buf.readUInt32LE(0x1f),
      bpm: buf.readUInt32LE(0x27),
      pitch,
      fine,
      speed,
      direction: buf.readUInt32LE(0x3f),
      reverse: buf.readUInt32LE(0x3f) === 1 || buf.readUInt32LE(0x3f) === 3,
      pingPong: buf.readUInt32LE(0x3f) >= 2,
      pan: buf.readUInt32LE(0x4b),
      linkGroup: buf.readUInt32LE(0x4f),
      bus: buf.readUInt32LE(0x53),
      vinyl,
      flags: buf.readUInt32LE(0x2b),
      bpmSync: buf.readUInt32LE(0x23) !== 0,
      roll: buf.readUInt32LE(0x57),
      attack: buf.readUInt32LE(0x5b),
      hold: buf.readUInt32LE(0x5f),
      // Fields 66/67/68 are after the chop points; older 199-byte blocks do
      // not carry them.
      groove: buf.length >= 0x10f ? buf.readUInt32LE(0x10b) : 0,
      rate: buf.length >= 0x113 ? buf.readInt32LE(0x10f) : 0,
      humanize: buf.length >= 0x117 ? buf.readUInt32LE(0x113) : 0,
      // Hardware-confirmed: field 24 (0x63). A pad with RELEASE 80 shows
      // 0x50 there; 0x67 is always 0.
      release: buf.readUInt32LE(0x63),
    };
  }

  async function followTick() {
    const state = follow;
    if (!mk2Link || !state || state.busy || mk2Busy()) return;
    state.busy = true;
    state.tick = (state.tick || 0) + 1;
    state.inFlight = (async () => {
      try {
        const startedAt = Date.now();
        const status = await mk2Link.poll();
        const valid =
          status.project >= 1 && status.project <= 16 &&
          status.bank >= 0 && status.bank <= 9 &&
          status.pad >= 1 && status.pad <= 16;
        if (valid && !state.sender.isDestroyed()) {
          // Bank changes are the one event a tester feels: log how long the
          // poll took and how long the previous tick was missing, so a slow
          // follow can be told apart from a slow UI (mk2-timings.log).
          if (state.lastBank !== null && state.lastBank !== status.bank) {
            const gap = state.lastPollAt ? startedAt - state.lastPollAt : -1;
            const slow = mk2Link.lastSlowOp;
            const blocked =
              slow && state.lastPollAt && slow.at >= state.lastPollAt
                ? `${slow.what} ${slow.ms}ms`
                : 'none';
            mk2Link.log(
              `bank    ${state.lastBank}->${status.bank} tick=${state.tick} gap=${gap}ms poll=${Date.now() - startedAt}ms blocked=${blocked}`
            );
          }
          state.lastPollAt = Date.now();
          state.lastBank = status.bank;
          state.lastProject = status.project;
          state.sender.send('spa-mk2:follow-status', { ...status, ts: Date.now() });
        }
        // Read the whole pad block of the selected pad on every follow tick
        // (50 ms). Some firmware revisions only push a `1e` block for a subset
        // of edits, so this is what keeps machine -> app in sync for volume,
        // pan, pitch, flags, etc. followTick already serialises reads: if the
        // previous read is still in flight, the next tick is skipped.
        // LOCAL asks for the bank/pad position only: skip the 50 ms pad block
        // read entirely (no parameter mirroring, less USB traffic).
        if (valid && state.params !== false) {
          const padIndex = status.bank * 16 + (status.pad - 1);
          // Read the 327-byte pad block every 2nd tick (~300 ms) when the unit
          // answers quickly, every 3rd when it is slow: a slow read holds the
          // shared USB queue and delays the status poll that drives bank
          // changes (measured: ~450 ms per cycle on a busy project). 20 reads/s
          // made the machine's own pads stop after a blip, so 2 is the floor.
          const blockEvery = state.blockEvery || 2;
          if (state.tick % blockEvery === 0) {
            // Some firmware revisions keep the pad block cached after a
            // Shift+Pad toggle (Fixed Velocity, etc.). Refresh it rarely
            // (~1.8 s): this is a write to the machine and must not run while
            // the user is playing pads on the unit.
            if (state.tick % 15 === 0) {
              try { await mk2Link.fireRefreshPad(padIndex); } catch { /* best effort */ }
            }
            const blockStarted = Date.now();
            const block = await mk2Link.padBlock(padIndex);
            state.blockEvery = Date.now() - blockStarted > 120 ? 3 : 2;
            const parsed = parseMk2PadState(block, padIndex);
            if (parsed) {
              padFrame = { buf: block, parsed, ts: Date.now() };
              const key = JSON.stringify(parsed);
              if (key !== state.lastPad) {
                state.lastPad = key;
                if (!state.sender.isDestroyed()) {
                  state.sender.send('spa-mk2:follow-pad', parsed);
                }
              }
            }
          }
        }
      } catch {
        // A timeout closes the link (see Mk2Link._enqueue): drop it so the
        // next follow-start opens a clean session instead of failing forever.
        if (mk2Link && mk2Link.dead) {
          try { mk2Link.close(); } catch { /* ignore */ }
          mk2Link = null;
        }
      }
    })();
    try {
      await state.inFlight;
    } finally {
      state.busy = false;
      state.inFlight = null;
    }
  }

  async function stopMk2FollowAsync() {
    const current = follow;
    if (current?.timer) clearInterval(current.timer);
    follow = null;
    installMk2RawHandler();
    // Wait for an in-flight status poll before the caller closes/reopens the
    // serial link. A stale reply would otherwise be matched to the next file
    // operation and make the card look empty.
    if (current?.inFlight) {
      try { await current.inFlight; } catch { /* ignore */ }
    }
  }

  function stopMk2Follow() {
    void stopMk2FollowAsync();
  }

  ipcMain.handle('spa-mk2:raw-start', async (event) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    rawSink = (msg) => {
      if (event.sender.isDestroyed()) return;
      event.sender.send('spa-mk2:raw-frame', {
        channel: msg.channel,
        short: msg.short,
        hex: Buffer.from(msg.payload || []).toString('hex'),
      });
    };
    installMk2RawHandler();
    return { ok: true };
  });

  ipcMain.handle('spa-mk2:raw-stop', async () => {
    rawSink = null;
    installMk2RawHandler();
    return { ok: true };
  });

  // Read-only status poll for the diagnostic monitor. Does not touch files.
  ipcMain.handle('spa-mk2:status', async () => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      return { ok: true, status: await mk2Link.poll() };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  // Two processes can open the same CDC serial port on macOS: each one then
  // reads a share of the replies, and the link looks broken (timeouts, stuck
  // erases). Refuse to share it and name the culprit.
  function mk2PortOwner(devicePath) {
    if (process.platform === 'win32') return null;
    try {
      const out = execFileSync('/usr/sbin/lsof', ['-t', devicePath], { stdio: 'pipe' })
        .toString()
        .trim();
      const pids = out
        .split(/\s+/)
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v > 0 && v !== process.pid);
      return pids.length ? pids[0] : null;
    } catch {
      return null; // lsof exits 1 when nothing holds the file
    }
  }

  const mk2Log = (line) => {
    try {
      fs.appendFileSync(path.join(app.getPath('userData'), 'mk2-timings.log'), line + '\n');
    } catch {
      /* diagnostics must never break the app */
    }
  };

  function newMk2Link(devicePath) {
    return new Mk2Link(devicePath, { log: mk2Log });
  }

  ipcMain.handle('spa-mk2:follow-start', async (event) => {
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    if (!mk2Link) {
      // Windows: the follow poll runs every 3 s from startup. Opening the
      // serial bridge there would spawn PowerShell before the user asked for
      // anything, so the link must be established explicitly first.
      if (process.platform === 'win32') return { ok: false, reason: 'connect-first' };
      const ports = findPorts();
      if (ports.length === 0) return { ok: false, reason: 'no-port' };
      const owner = mk2PortOwner(ports[0].path);
      if (owner) return { ok: false, reason: 'port-busy' };
      const link = newMk2Link(ports[0].path);
      try {
        await link.connect();
        mk2Link = link;
      } catch (err) {
        link.close();
        return { ok: false, reason: 'connect-failed', message: String(err.message || err) };
      }
    }
    if (follow) return { ok: true, running: true };
    follow = { sender: event.sender, busy: false, timer: null, params: followParamsEnabled, lastBank: null, lastProject: null };
    installMk2RawHandler();
    restartFollowTimer();
    return { ok: true, running: true };
  });

  // LIVE mirrors every pad parameter; LOCAL only needs the bank/pad position.
  ipcMain.handle('spa-mk2:follow-params', async (_event, enabled) => {
    followParamsEnabled = enabled !== false;
    if (follow) {
      follow.params = followParamsEnabled;
      // LOCAL: 20 status polls per second (a 3-byte command, ~4 ms each) so a
      // bank change on the machine shows up almost instantly. LIVE keeps the
      // slower cadence: there each tick also reads the 327-byte pad block, and
      // 20 reads/s disturbed the machine's own pads.
      restartFollowTimer();
    }
    return { ok: true };
  });

  // Renderer-side timings (bank applied, pad repaint) land in the same log as
  // the link timings, so a report shows both halves of the chain.
  ipcMain.handle('spa-timing:log', async (_event, line) => {
    try {
      fs.appendFileSync(
        path.join(app.getPath('userData'), 'mk2-timings.log'),
        `${new Date().toISOString()} ui      ${String(line).slice(0, 240)}\n`
      );
    } catch {
      /* diagnostics must never break the app */
    }
    return { ok: true };
  });

  ipcMain.handle('spa-mk2:follow-stop', async () => {
    const wasRunning = !!follow;
    await stopMk2FollowAsync();
    // MKII EXIT + close the edit bracket. The official application leaves the
    // remote screen when LIVE stops; without it the unit stays in that screen
    // and the next erase runs but never acknowledges (`Timeout: prepare
    // restore` on the delete from the USB view after a LIVE session).
    if (wasRunning && mk2Link && !mk2Busy()) {
      try {
        mk2Link._fire([0x3a, 0x00, 0x00, 0x00]);
        mk2Link._fire([0xfc, 0x00, 0x00]);
      } catch {
        /* best effort */
      }
    }
    return { ok: true };
  });

  ipcMain.handle('spa-mk2:free', async () => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      return { ok: true, freeKb: await mk2Link.freeKb() };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:download', async (event, volume, relPath) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const parent = BrowserWindow.getFocusedWindow();
    const picked = parent
      ? await dialog.showOpenDialog(parent, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, reason: 'cancelled' };
    const name = String(relPath || 'SP404MK2').split('/').filter(Boolean).pop() || 'SP404MK2';
    const dest = path.join(picked.filePaths[0], name);
    try {
      const result = await mk2Link.downloadTree(
        volume === 'card' ? 'card' : 'internal',
        relPath,
        dest,
        (p) => {
          if (!event.sender.isDestroyed()) event.sender.send('spa-mk2:progress', p);
        }
      );
      return { ok: true, dest, ...result };
    } catch (err) {
      return { ok: false, reason: 'download-failed', message: String(err.message || err) };
    }
  });

  // Pull a project folder and hand the renderer a URL prefix.
  //
  // With options.cacheKey, the tree is kept under userData/mk2-cache/<key> so
  // the next LIVE load of the same project (same PADCONF signature) skips the
  // USB copy entirely. options.refresh forces a new copy. Without a cacheKey
  // the old temp-dir behaviour is unchanged.
  ipcMain.handle('spa-mk2:pull', async (event, volume, relPath, options) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const opts = options || {};
    const rawKey = typeof opts.cacheKey === 'string' ? opts.cacheKey : '';
    const cacheKey = rawKey.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 96);
    const cacheDir = cacheKey ? path.join(mk2CacheRoot(), cacheKey) : null;
    let alreadyCached = !!cacheDir && !opts.refresh && mk2CacheIsComplete(cacheDir);
    if (cacheDir && !alreadyCached && fs.existsSync(cacheDir)) {
      // Partial/legacy cache: never serve it, rebuild it from the machine.
      try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    let revalidated = false;
    if (!alreadyCached && cacheDir && !opts.refresh) {
      // Settings-only change: the PADCONF signature changed but the audio
      // files are the same size in the same slots. Refresh the header and
      // rename the sibling cache instead of copying gigabytes again.
      const sibling = findMk2CacheSibling(cacheKey);
      if (sibling && mk2CacheIsComplete(sibling)) {
        try {
          const deviceConf = await mk2Link.readBytes(
            'internal',
            `${relPath}/PADCONF.BIN`,
            52000
          );
          const cachedConf = fs.readFileSync(path.join(sibling, 'PADCONF.BIN'));
          const deviceAudio = mk2PadconfAudioSignature(deviceConf);
          if (deviceAudio && deviceAudio === mk2PadconfAudioSignature(cachedConf)) {
            const tmp = path.join(sibling, 'PADCONF.BIN.tmp');
            fs.writeFileSync(tmp, deviceConf);
            fs.renameSync(tmp, path.join(sibling, 'PADCONF.BIN'));
            fs.renameSync(sibling, cacheDir);
            alreadyCached = true;
            revalidated = true;
          }
        } catch {
          /* fall back to a full pull */
        }
      }
    }
    if (!alreadyCached) mk2Link.resetPullAbort();
    const token = `pull-${++mk2PullSeq}-${Date.now().toString(36)}`;
    const base = cacheDir || path.join(app.getPath('temp'), 'spa-mk2', token);
    const vol = volume === 'card' ? 'card' : 'internal';
    try {
      // Count first so the renderer can show a real percentage while copying.
      let plan = { files: 0, bytes: 0 };
      if (!alreadyCached) {
        try {
          plan = await mk2Link.planTree(vol, relPath);
        } catch {
          plan = { files: 0, bytes: 0 };
        }
        if (!event.sender.isDestroyed()) {
          event.sender.send('spa-mk2:progress', {
            phase: 'pull',
            file: '',
            bytes: 0,
            files: 0,
            totalBytes: plan.bytes,
            totalFiles: plan.files,
          });
        }
      }
      let result = null;
      if (!alreadyCached) {
        if (cacheDir) {
          // A refresh (or a new signature for the same slot) replaces the old
          // tree, and sibling copies of the same project slot are dropped.
          try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch { /* ignore */ }
          try {
            const root = mk2CacheRoot();
            const slotPrefix = cacheKey.split('_').slice(0, 2).join('_') + '_';
            if (fs.existsSync(root)) {
              for (const name of fs.readdirSync(root)) {
                if (name !== cacheKey && name.startsWith(slotPrefix)) {
                  fs.rmSync(path.join(root, name), { recursive: true, force: true });
                }
              }
            }
          } catch { /* best effort */ }
        }
        fs.mkdirSync(base, { recursive: true });
        result = await mk2Link.downloadTree(
          vol,
          relPath,
          base,
          (p) => {
            mk2MarkHeavy(20000);
            if (!event.sender.isDestroyed()) {
              event.sender.send('spa-mk2:progress', {
                ...p,
                phase: 'pull',
                totalBytes: plan.bytes,
                totalFiles: plan.files,
              });
            }
          },
          plan.sizes
        );
        if (cacheDir) pruneMk2ProjectCache(cacheDir);
      }
      // Only register the root once the copy is complete, so a partial tree is
      // never served.
      mk2PullRoots.set(token, { root: base, persistent: !!cacheDir });
      const files = [];
      const walk = (dir, prefix) => {
        for (const name of fs.readdirSync(dir)) {
          const abs = path.join(dir, name);
          const st = fs.statSync(abs);
          const rel = prefix ? `${prefix}/${name}` : name;
          if (st.isDirectory()) walk(abs, rel);
          else files.push({ name, path: rel, size: st.size, url: `/__mk2pull/${token}/${rel}` });
        }
      };
      walk(base, '');
      mk2HeavyUntil = 0;
      return {
        ok: true,
        token,
        entries: files,
        cached: alreadyCached,
        revalidated,
        ...(result || {}),
      };
    } catch (err) {
      mk2HeavyUntil = 0;
      if (cacheDir) {
        try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch { /* ignore */ }
      } else {
        try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      return { ok: false, reason: 'pull-failed', message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:pull-cancel', async () => {
    if (mk2Link) mk2Link.cancelPull();
    return { ok: true };
  });

  ipcMain.handle('spa-mk2:release', async (_event, token) => {
    const entry = mk2PullRoots.get(token);
    if (!entry) return { ok: true };
    mk2PullRoots.delete(token);
    // A cached project tree survives the release; a temp pull does not.
    if (!entry.persistent) {
      try { fs.rmSync(entry.root, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    return { ok: true };
  });

  // ---- sending a project to the device's own storage ----

  ipcMain.handle('spa-mk2:slots', async () => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      const slots = await mk2Link.projectSlots();
      return { ok: true, slots };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  // The renderer estimates the payload, backs the target up, then streams the
  // files one by one. Nothing is erased until the backup is safely on disk.
  // Deletion is offered on the SD card only: removing pieces of an internal
  // project would leave it inconsistent. Projects are erased as a whole above.
  // Copy/move an entry between the two panes: same volume = Rename, different
  // volumes = read + write + verify (small files).
  ipcMain.handle('spa-mk2:copy-entry', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const fromVolume = req.fromVolume === 'card' ? 'card' : 'internal';
    const toVolume = req.toVolume === 'card' ? 'card' : 'internal';
    const clean = (value) => String(value || '').replace(/^[/\\]+/, '');
    const from = clean(req.from);
    const to = clean(req.to);
    if (!from || !to || from.includes('..') || to.includes('..')) {
      return { ok: false, message: 'Invalid path.' };
    }
    if (fromVolume === toVolume && from === to) return { ok: true, bytes: 0 };
    try {
      if (fromVolume === toVolume) {
        if (req.copy) {
          // Copy keeps the source: read it back, write the new file, verify.
          const bytes = await mk2Link.copyFile(fromVolume, from, toVolume, to);
          return { ok: true, bytes, copied: true };
        }
        await mk2Link.rename(fromVolume, from, to);
        return { ok: true, bytes: 0, moved: true };
      }
      const bytes = await mk2Link.copyFile(fromVolume, from, toVolume, to);
      if (req.deleteSource) {
        // Only the exact file that was just copied and verified: never a tree.
        await mk2Link.unlink(fromVolume, from);
        return { ok: true, bytes, moved: true };
      }
      return { ok: true, bytes };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Move or rename a file/folder inside one volume (device Rename op).
  ipcMain.handle('spa-mk2:move-entry', async (_event, volume, from, to) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const vol = volume === 'card' ? 'card' : 'internal';
    const clean = (value) => String(value || '').replace(/^[/\\]+/, '');
    const a = clean(from);
    const b = clean(to);
    if (!a || !b || a.includes('..') || b.includes('..')) {
      return { ok: false, message: 'Invalid path.' };
    }
    if (a === b) return { ok: true };
    try {
      await mk2Link.rename(vol, a, b);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('spa-mk2:delete-entry', async (event, volume, relPath, isDir) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (volume !== 'card') return { ok: false, message: 'Deletion is only available on the SD card.' };
    try {
      const result = await mk2Link.deleteTree('card', relPath, (p) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('spa-mk2:progress', { phase: 'delete', ...p, file: relPath });
        }
      });
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:projects', async () => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    try {
      const projects = await mk2Link.projectCatalog();
      const current = (await mk2Link.poll()).project;
      let cachedProjects = [];
      try {
        const root = mk2CacheRoot();
        if (fs.existsSync(root)) {
          cachedProjects = [
            ...new Set(
              fs
                .readdirSync(root)
                .map((name) => /^PROJECT_(\d{2})_/.exec(name)?.[1])
                .filter(Boolean)
                .map(Number)
            ),
          ];
        }
      } catch {
        /* the badge is best effort */
      }
      return { ok: true, projects, current, cachedProjects };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  // Cache key for a project already pulled over USB. Only PADCONF.BIN is read
  // (52 KB): any pad parameter, name or sample-size change rewrites it, which
  // is exactly when a cached copy must be discarded.
  ipcMain.handle('spa-mk2:project-signature', async (_event, index) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    try {
      const dir = `ROLAND/SP-404MKII/PROJECT_${String(n).padStart(2, '0')}`;
      // Full 52 000-byte PADCONF: the dictionary/chop area at the end is
      // small but must still invalidate the cache when it changes.
      const conf = await mk2Link.readBytes('internal', `${dir}/PADCONF.BIN`, 52000);
      if (!conf || conf.length === 0) return { ok: false, reason: 'empty' };
      const hash = crypto.createHash('sha1').update(conf).digest('hex');
      return { ok: true, signature: `${conf.length}:${hash}` };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  // Write one screen picture back into the project copy on disk (the LIVE
  // cache). Nothing is sent to the machine yet: the picture lands in the same
  // PICTURE/ folder the ZIP and SD exports use.
  ipcMain.handle('spa-mk2:save-picture', async (_event, index, name, bytes) => {
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, message: 'Invalid project slot.' };
    if (!/^[A-Za-z0-9_.-]+\.bmp$/i.test(String(name || ''))) {
      return { ok: false, message: 'Invalid picture name.' };
    }
    const prefix = `PROJECT_${String(n).padStart(2, '0')}_`;
    try {
      const root = mk2CacheRoot();
      if (!fs.existsSync(root)) return { ok: false, reason: 'no-cache' };
      const dirs = fs
        .readdirSync(root)
        .filter((dir) => dir.startsWith(prefix))
        .map((dir) => ({ dir, mtime: fs.statSync(path.join(root, dir)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (dirs.length === 0) return { ok: false, reason: 'no-cache' };
      const folder = path.join(root, dirs[0].dir, 'PICTURE');
      fs.mkdirSync(folder, { recursive: true });
      const dest = path.join(folder, String(name));
      fs.writeFileSync(dest, Buffer.from(bytes));
      return { ok: true, path: dest };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Native drag-out: the renderer sends the WAV bytes, main writes a temp file
  // and starts a real OS drag so the sample can be dropped in the Finder or a
  // DAW. Nothing is written to the project or the card.
  const DRAG_ICON = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAO0lEQVR42u3XsQkAIAwAwewhguDubmgdt9CAV3x/7UfrI18WZQB7zasBAAAAAAAAAAAAAAAA1AN8e8cHPQ+k6AQ6+oEAAAAASUVORK5CYII='
  );
  ipcMain.handle('spa-file:start-drag', async (event, payload) => {
    const req = payload || {};
    const raw = String(req.name || 'sample.wav');
    const safe = raw.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'sample.wav';
    const name = /\.wav$/i.test(safe) ? safe : `${safe}.wav`;
    const bytes = Buffer.from(req.bytes || []);
    if (bytes.length === 0) return { ok: false, message: 'Empty file.' };
    if (bytes.length > 256 * 1024 * 1024) return { ok: false, message: 'File too large.' };
    const dir = path.join(app.getPath('temp'), 'spa-drag');
    try {
      fs.mkdirSync(dir, { recursive: true });
      // Drop temp files older than an hour; a drag never needs them longer.
      const cutoff = Date.now() - 60 * 60 * 1000;
      for (const entry of fs.readdirSync(dir)) {
        const full = path.join(dir, entry);
        try {
          if (fs.statSync(full).mtimeMs < cutoff) fs.rmSync(full, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      // One folder per drag keeps the file name the user sees clean.
      const sub = path.join(dir, String(Date.now()));
      fs.mkdirSync(sub, { recursive: true });
      const file = path.join(sub, name);
      fs.writeFileSync(file, bytes);
      event.sender.startDrag({ file, icon: DRAG_ICON });
      return { ok: true, path: file };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Write a pattern into the newest local copy of a project (the same cache
  // the Patterns view and the ZIP/SD exports read). The machine itself is
  // written by spa-mk2:write-project-file.
  ipcMain.handle('spa-mk2:save-pattern', async (_event, index, name, bytes) => {
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    if (!/^PTN\d{5}\.BIN$/i.test(String(name || ''))) {
      return { ok: false, message: 'Invalid pattern name.' };
    }
    const buf = Buffer.from(bytes || []);
    if (buf.length === 0 || buf.length > 1024 * 1024) {
      return { ok: false, message: 'Invalid pattern size.' };
    }
    const prefix = `PROJECT_${String(n).padStart(2, '0')}_`;
    try {
      const root = mk2CacheRoot();
      if (!fs.existsSync(root)) return { ok: false, reason: 'no-cache' };
      const dirs = fs
        .readdirSync(root)
        .filter((dir) => dir.startsWith(prefix))
        .map((dir) => ({ dir, mtime: fs.statSync(path.join(root, dir)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (dirs.length === 0) return { ok: false, reason: 'no-cache' };
      const folder = path.join(root, dirs[0].dir, 'PTN');
      fs.mkdirSync(folder, { recursive: true });
      const dest = path.join(folder, String(name).toUpperCase());
      fs.writeFileSync(dest, buf);
      return { ok: true, path: dest };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Remove a pattern from the newest local copy of the project.
  ipcMain.handle('spa-mk2:delete-pattern-cache', async (_event, index, name) => {
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    if (!/^PTN\d{5}\.BIN$/i.test(String(name || ''))) {
      return { ok: false, message: 'Invalid pattern name.' };
    }
    const prefix = `PROJECT_${String(n).padStart(2, '0')}_`;
    try {
      const root = mk2CacheRoot();
      if (!fs.existsSync(root)) return { ok: false, reason: 'no-cache' };
      const dirs = fs
        .readdirSync(root)
        .filter((dir) => dir.startsWith(prefix))
        .map((dir) => ({ dir, mtime: fs.statSync(path.join(root, dir)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      if (dirs.length === 0) return { ok: false, reason: 'no-cache' };
      const dest = path.join(root, dirs[0].dir, 'PTN', String(name).toUpperCase());
      try { fs.unlinkSync(dest); } catch { /* already gone */ }
      return { ok: true, path: dest };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // F-5: write ONE file into a project on the MK2 over USB. No erase, no
  // whole-project copy: the screens editor uses it for PICTURE/*.bmp, and
  // pattern import can reuse it for PTN/PTN*.BIN.
  ipcMain.handle('spa-mk2:write-project-file', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    const req = request || {};
    const project = Number(req.project);
    if (!Number.isInteger(project) || project < 1 || project > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const folder = String(req.folder || '').toUpperCase();
    if (folder !== 'PICTURE' && folder !== 'PTN') {
      return { ok: false, message: 'Invalid folder.' };
    }
    const name = String(req.name || '');
    const validName =
      folder === 'PICTURE'
        ? /^[A-Za-z0-9_.-]+\.bmp$/i.test(name)
        : /^PTN\d{5}\.BIN$/i.test(name);
    if (!validName) return { ok: false, message: 'Invalid file name.' };
    const buf = Buffer.from(req.bytes || []);
    if (buf.length === 0) return { ok: false, message: 'Empty file.' };
    if (buf.length > 4 * 1024 * 1024) return { ok: false, message: 'File too large.' };
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}`;
    const target = `${dir}/${folder}/${name}`;
    // A batch (the six screen frames) reloads the project once, on its last
    // file, instead of once per file.
    const reload = req.reload !== false;
    let bracketed = false;
    // These files are small: keep the previous one so a failed write can be
    // put back instead of leaving a truncated picture or pattern.
    let previous = null;
    try {
      previous = await mk2Link.readWholeFile('internal', target);
    } catch {
      previous = null;
    }
    try {
      // The device only reads files from the project it has loaded: switch to
      // it first (a no-op when it is already the current one).
      // Always select, even for the current project: this stops playback and
      // makes the file write reliable.
      await mk2Link.selectProject(project - 1);
      mk2Link._fire([0xfb, 0x00, 0x00]); // edit begin
      bracketed = true;
      await mk2Link.mkdir('internal', `${dir}/${folder}`);
      await mk2Link.writeFile('internal', target, buf);
      // Reload from the card so the machine picks the file up (startup image,
      // screen saver, pattern list) instead of keeping its cached copy.
      if (reload) await mk2Link.reloadProject(project - 1);
      mk2Link._fire([0xfc, 0x00, 0x00]); // edit end
      bracketed = false;
      return { ok: true, path: target, bytes: buf.length, reloaded: reload };
    } catch (err) {
      if (bracketed) {
        try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      }
      let restored = false;
      try {
        if (previous && previous.length > 0) {
          await mk2Link.writeFile('internal', target, previous);
          restored = true;
        } else {
          await mk2Link.unlink('internal', target);
        }
      } catch {
        /* the original message matters more than the rollback failure */
      }
      return {
        ok: false,
        message: String((err && err.message) || err),
        restored,
      };
    }
  });

  // Read only PADCONF.BIN (52 KB): refreshes pad settings and bank tempos
  // without copying the samples. Fast enough to use while editing patterns.
  ipcMain.handle('spa-mk2:read-padconf', async (_event, index) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const project = Number(index);
    if (!Number.isInteger(project) || project < 1 || project > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/PADCONF.BIN`;
    try {
      // Stops pattern playback, which otherwise makes file access time out.
      await mk2Link.selectProject(project - 1);
      const data = await mk2Link.readWholeFile('internal', target);
      return { ok: true, data: Array.from(data) };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Read ONE pattern file from the MK2, to verify a save.
  ipcMain.handle('spa-mk2:read-project-file', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const project = Number(req.project);
    if (!Number.isInteger(project) || project < 1 || project > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const folder = String(req.folder || '').toUpperCase();
    if (folder !== 'PTN') return { ok: false, message: 'Invalid folder.' };
    const name = String(req.name || '');
    if (!/^PTN\d{5}\.BIN$/i.test(name)) return { ok: false, message: 'Invalid file name.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/${folder}/${name}`;
    try {
      await mk2Link.selectProject(project - 1);
      const data = await mk2Link.readWholeFile('internal', target);
      return { ok: true, data: Array.from(data) };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Read the PTN files of one project directly from the MK2 (bypasses the
  // local cache). Used by the Patterns view to refresh after editing on the
  // machine.
  ipcMain.handle('spa-mk2:read-project-patterns', async (_event, index, bank) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    const project = Number(index);
    if (!Number.isInteger(project) || project < 1 || project > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const bankIndex = Number(bank);
    const bankOnly =
      Number.isInteger(bankIndex) && bankIndex >= 0 && bankIndex <= 9 ? bankIndex : null;
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/PTN`;
    try {
      // Selecting the project stops pattern playback; file access times out
      // while the machine is playing.
      await mk2Link.selectProject(project - 1);
      const entries = await mk2Link.listDir('internal', dir);
      const patterns = [];
      for (const entry of entries) {
        if (entry.dir || !/^PTN\d{5}\.BIN$/i.test(entry.name)) continue;
        const slot = Number(entry.name.slice(3, 8));
        if (bankOnly !== null && (slot < bankOnly * 16 + 1 || slot > bankOnly * 16 + 16)) {
          continue;
        }
        const data = await mk2Link.readWholeFile('internal', `${dir}/${entry.name}`);
        patterns.push({ name: entry.name, data: Array.from(data) });
      }
      return { ok: true, patterns };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Delete ONE pattern from a project on the MK2 (PTN/PTN*.BIN). The previous
  // file is kept in memory so a failed reload can put it back.
  ipcMain.handle('spa-mk2:delete-project-file', async (_event, request) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    const req = request || {};
    const project = Number(req.project);
    if (!Number.isInteger(project) || project < 1 || project > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const folder = String(req.folder || '').toUpperCase();
    if (folder !== 'PTN') return { ok: false, message: 'Invalid folder.' };
    const name = String(req.name || '');
    if (!/^PTN\d{5}\.BIN$/i.test(name)) return { ok: false, message: 'Invalid file name.' };
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}`;
    const target = `${dir}/${folder}/${name}`;
    const reload = req.reload !== false;
    let bracketed = false;
    let previous = null;
    try {
      previous = await mk2Link.readWholeFile('internal', target);
    } catch {
      previous = null;
    }
    try {
      await mk2Link.selectProject(project - 1);
      mk2Link._fire([0xfb, 0x00, 0x00]);
      bracketed = true;
      await mk2Link.unlink('internal', target);
      if (reload) await mk2Link.reloadProject(project - 1);
      mk2Link._fire([0xfc, 0x00, 0x00]);
      bracketed = false;
      return { ok: true, deleted: true, path: target };
    } catch (err) {
      if (bracketed) {
        try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      }
      let restored = false;
      try {
        if (previous && previous.length > 0) {
          await mk2Link.writeFile('internal', target, previous);
          restored = true;
        }
      } catch {
        /* the original message matters more than the rollback failure */
      }
      return {
        ok: false,
        message: String((err && err.message) || err),
        restored,
      };
    }
  });

  // MULTIPAD: one WAV per pad of the pattern, in a folder the user picks.
  ipcMain.handle('spa-mk2:render-multipad', async (event, index, baseName, durationMs) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    const parent = BrowserWindow.getFocusedWindow();
    const options = { properties: ['openDirectory', 'createDirectory'] };
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, reason: 'cancelled' };
    try {
      const result = await mk2Link.renderMultipad(
        index,
        picked.filePaths[0],
        String(baseName || 'PATTERN'),
        Number(durationMs) || 0,
        (progress) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('spa-mk2:render-progress', progress);
          }
        }
      );
      return { ok: true, dir: picked.filePaths[0], count: (result.files || []).length };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Render a pattern to a WAV on disk: the device renders in real time and
  // streams the file back through the channel-6 host requests.
  ipcMain.handle('spa-mk2:render-bounce', async (event, index, defaultName, durationMs) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    const parent = BrowserWindow.getFocusedWindow();
    const options = {
      defaultPath: path.join(app.getPath('downloads'), String(defaultName || 'PATTERN_BOUNCE.wav')),
      filters: [{ name: 'WAV', extensions: ['wav'] }],
    };
    const picked = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { ok: false, reason: 'cancelled' };
    try {
      const result = await mk2Link.renderBounce(index, picked.filePath, Number(durationMs) || 0, (percent) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('spa-mk2:render-progress', { percent });
        }
      });
      // Read back the WAV header: this catches a rate/size mismatch immediately
      // instead of guessing from the playback speed.
      let info = null;
      try {
        const head = Buffer.alloc(64);
        const fd = fs.openSync(picked.filePath, 'r');
        const read = fs.readSync(fd, head, 0, head.length, 0);
        fs.closeSync(fd);
        if (read >= 44 && head.toString('latin1', 0, 4) === 'RIFF') {
          const channels = head.readUInt16LE(22);
          const sampleRate = head.readUInt32LE(24);
          const bits = head.readUInt16LE(34);
          const dataBytes = head.readUInt32LE(40);
          const frames = channels > 0 && bits > 0 ? dataBytes / (channels * (bits / 8)) : 0;
          info = {
            channels,
            sampleRate,
            bits,
            dataBytes,
            seconds: sampleRate > 0 ? Number((frames / sampleRate).toFixed(3)) : 0,
            expected: Number((Number(durationMs) / 1000).toFixed(3)),
          };
        }
      } catch {
        /* the header readout is best effort */
      }
      return { ok: true, path: picked.filePath, ...result, info };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });


  // Diagnostic: open and close the pattern render channel (no file written).
  ipcMain.handle('spa-mk2:render-test', async (_event, index) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, reason: 'busy' };
    try {
      return await mk2Link.renderTest(index);
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Read-only extras of a project already pulled in LIVE: pattern files and
  // screen pictures. Used by the Patterns window and the future screen editor.
  ipcMain.handle('spa-mk2:project-extras', async (_event, index) => {
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    const prefix = `PROJECT_${String(n).padStart(2, '0')}_`;
    try {
      const root = mk2CacheRoot();
      if (!fs.existsSync(root)) return { ok: true, cached: false, patterns: [], pictures: [] };
      const dirs = fs
        .readdirSync(root)
        .filter((name) => name.startsWith(prefix))
        .map((name) => ({
          dir: path.join(root, name),
          mtime: fs.statSync(path.join(root, name)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime);
      if (dirs.length === 0) return { ok: true, cached: false, patterns: [], pictures: [] };
      const base = dirs[0].dir;
      const readFolder = (sub, filter, limit) => {
        const dir = path.join(base, sub);
        if (!fs.existsSync(dir)) return [];
        return fs
          .readdirSync(dir)
          .filter((name) => filter.test(name))
          .sort()
          .slice(0, limit)
          .map((name) => ({ name, data: new Uint8Array(fs.readFileSync(path.join(dir, name))) }));
      };
      return {
        ok: true,
        cached: true,
        folder: path.basename(base),
        patterns: readFolder('PTN', /^PTN\d{5}\.BIN$/i, 160),
        pictures: readFolder('PICTURE', /\.bmp$/i, 6),
      };
    } catch (err) {
      return { ok: false, message: String((err && err.message) || err) };
    }
  });

  // Erase a project slot. Same sequence the firmware expects: select, prepare
  // (erase), reload. The previously current project is restored afterwards.
  ipcMain.handle('spa-mk2:delete-project', async (_event, index) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, message: 'A transfer is already in progress.' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    try {
      const before = await mk2Link.poll();
      if (before.mode === 4) {
        return { ok: false, reason: 'playing', message: 'Stop playback on the MK2 first.' };
      }
      await mk2Link.selectProject(n - 1);
      await mk2Link.waitProject(n - 1);
      mk2Link._fire([0xfb, 0x00, 0x00]);
      // Erasing holds the USB queue for tens of seconds: pause the bank follow
      // instead of queueing a poll behind every erase step.
      mk2MarkHeavy(120000);
      await mk2Link.prepareRestore();
      await mk2Link.reloadProject(n - 1);
      // Confirm the slot is really empty: some firmware skips the 0x12 ack.
      const catalog = await mk2Link.projectCatalog();
      const target = catalog.find((p) => p.index === n);
      if (target && target.occupied) {
        throw new Error('The MK2 did not erase this project.');
      }
      mk2Link._fire([0xfc, 0x00, 0x00]);
      if (before.project !== n) {
        try { await mk2Link.selectProject(before.project - 1); } catch { /* best effort */ }
      }
      mk2HeavyUntil = 0;
      return { ok: true };
    } catch (err) {
      mk2HeavyUntil = 0;
      try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      return { ok: false, message: String(err.message || err) };
    }
  });

  // ---- BACKUP PROJECT: raw copies of the internal project slots ----

  ipcMain.handle('spa-mk2:backup-projects', async (event, indexes) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, message: 'A transfer is already in progress.' };
    const slots = [...new Set((Array.isArray(indexes) ? indexes : []).map(mk2ValidSlot).filter(Boolean))]
      .sort((a, b) => a - b);
    if (slots.length === 0) return { ok: false, message: 'Select at least one occupied project.' };

    const parent = await pickFolder('Choose where to create the MK2 backup folder');
    if (!parent) return { ok: false, reason: 'cancelled' };
    mk2MarkHeavy(30000);

    let root = null;
    let currentDest = null;
    const backedUp = [];
    let totalBytes = 0;
    let totalFiles = 0;

    try {
      // Confirm every selected slot is still occupied and collect its name.
      const catalog = await mk2Link.projectCatalog();
      const bySlot = new Map(catalog.map((p) => [p.index, p]));
      const selected = slots.map((slot) => {
        const project = bySlot.get(slot);
        if (!project || !project.occupied) {
          throw new Error(`Project slot ${String(slot).padStart(2, '0')} is empty. Refresh the list and try again.`);
        }
        return project;
      });

      // Plan first so the Mac's free space can be checked before copying.
      const plans = [];
      for (const project of selected) {
        mk2JobEvent(event, 'spa-mk2:backup-progress', {
          phase: 'scan',
          projectIndex: project.index,
          projectCount: selected.length,
          projectName: project.name,
        });
        const plan = await mk2Link.planTree('internal', mk2SlotDir(project.index));
        plans.push({ project, plan });
        totalBytes += plan.bytes;
        totalFiles += plan.files;
      }

      try {
        const st = fs.statfsSync(parent);
        const freeBytes = Number(st.bavail) * Number(st.bsize);
        if (Number.isFinite(freeBytes) && totalBytes + 1024 * 1024 > freeBytes) {
          return {
            ok: false,
            reason: 'no-space',
            message: `Not enough room on the Mac for this backup: ${mk2BytesLabel(totalBytes)} needed, ${mk2BytesLabel(freeBytes)} free.`,
          };
        }
      } catch {
        /* free space is best effort */
      }

      root = uniqueBackupDir(parent);
      fs.mkdirSync(root, { recursive: true });
      let doneBytes = 0;
      let doneFiles = 0;

      for (const { project, plan } of plans) {
        const folder = `PROJECT_${String(project.index).padStart(2, '0')}`;
        currentDest = path.join(root, folder);
        fs.mkdirSync(currentDest, { recursive: true });
        const result = await mk2Link.downloadTree(
          'internal',
          mk2SlotDir(project.index),
          currentDest,
          (p) => {
            mk2MarkHeavy(20000);
            mk2JobEvent(event, 'spa-mk2:backup-progress', {
              phase: 'copy',
              projectIndex: project.index,
              projectCount: selected.length,
              projectName: project.name,
              file: p.file,
              files: doneFiles + p.files,
              bytes: doneBytes + p.bytes,
              totalBytes,
              totalFiles,
            });
          }
        );
        doneBytes += result.bytes;
        doneFiles += result.files;
        backedUp.push({
          slot: project.index,
          name: project.name,
          samples: project.samples,
          files: result.files,
          bytes: result.bytes,
          folder,
        });
        currentDest = null;

        // A manifest is written after every project, so an interrupted backup
        // still leaves the completed slots restorable.
        writeBackupManifest(root, {
          format: MK2_BACKUP_FORMAT,
          version: MK2_BACKUP_VERSION,
          app: 'SP Architect',
          device: 'SP-404 MK2',
          source: 'internal',
          createdAt: new Date().toISOString(),
          complete: false,
          projects: backedUp,
        });
      }

      writeBackupManifest(root, {
        format: MK2_BACKUP_FORMAT,
        version: MK2_BACKUP_VERSION,
        app: 'SP Architect',
        device: 'SP-404 MK2',
        source: 'internal',
        createdAt: new Date().toISOString(),
        complete: true,
        projects: backedUp,
      });
      mk2JobEvent(event, 'spa-mk2:backup-progress', {
        phase: 'done',
        files: doneFiles,
        bytes: doneBytes,
        totalBytes,
        totalFiles,
      });
      mk2HeavyUntil = 0;
      return { ok: true, dest: root, files: doneFiles, bytes: doneBytes, projects: backedUp };
    } catch (err) {
      mk2HeavyUntil = 0;
      if (currentDest) {
        try { fs.rmSync(currentDest, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      if (root && backedUp.length > 0) {
        try {
          writeBackupManifest(root, {
            format: MK2_BACKUP_FORMAT,
            version: MK2_BACKUP_VERSION,
            app: 'SP Architect',
            device: 'SP-404 MK2',
            source: 'internal',
            createdAt: new Date().toISOString(),
            complete: false,
            projects: backedUp,
          });
        } catch { /* ignore */ }
        return {
          ok: false,
          message: String(err.message || err),
          dest: root,
          projects: backedUp,
        };
      }
      if (root) {
        try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      return { ok: false, message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:backup-open', async () => {
    const picked = await pickFolder('Choose an SP Architect MK2 backup folder');
    if (!picked) return { ok: false, reason: 'cancelled' };
    try {
      const { root, manifest } = readBackupManifest(picked);
      const token = `restore-${++mk2RestoreSeq}-${Date.now().toString(36)}`;
      mk2RestoreSources.set(token, { root, manifest });
      return { ok: true, token, root, manifest };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:backup-close', async (_event, token) => {
    mk2RestoreSources.delete(String(token || ''));
    return { ok: true };
  });

  // Restore one raw project folder into one slot. The target slot is copied
  // to a temp folder first and put back if anything fails. PADCONF.BIN is
  // written last so an interrupted restore reads as an empty slot.
  ipcMain.handle('spa-mk2:restore-project', async (event, token, backupSlot, targetSlot) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, message: 'A transfer is already in progress.' };
    const source = mk2RestoreSources.get(String(token || ''));
    if (!source) return { ok: false, message: 'This backup is no longer open. Choose it again.' };
    const project = source.manifest.projects.find((p) => p.slot === Number(backupSlot));
    if (!project) return { ok: false, message: 'Project not found in this backup.' };
    const target = mk2ValidSlot(targetSlot);
    if (!target) return { ok: false, message: 'Invalid target project slot.' };

    const sourceDir = path.resolve(source.root, project.folder);
    const sourceBase = path.resolve(source.root);
    if (sourceDir !== sourceBase && !sourceDir.startsWith(sourceBase + path.sep)) {
      return { ok: false, message: 'Invalid backup folder.' };
    }

    let plan;
    try {
      plan = localTreePlan(sourceDir);
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
    if (!plan.entries.some((e) => /^PADCONF\.BIN$/i.test(e.rel))) {
      return { ok: false, message: 'This backup project has no PADCONF.BIN; it cannot be restored.' };
    }

    const dir = mk2SlotDir(target);
    const backupDir = path.join(
      app.getPath('temp'),
      'spa-mk2',
      `restore-${target}-${Date.now().toString(36)}`
    );
    let backupFiles = 0;
    let backupBytes = 0;
    let targetSelected = false;
    const state = { index: target, dir, backupDir, backupFiles: 0, backupBytes: 0 };

    try {
      const conf = await mk2Link.stat('internal', `${dir}/PADCONF.BIN`);
      if (conf) {
        // Count the target slot first so the UI can show MB/total and a real
        // progress bar while it is being copied to the Mac.
        let targetPlan = { files: 0, bytes: 0 };
        try {
          targetPlan = await mk2Link.planTree('internal', dir);
        } catch { /* progress falls back to the moving byte count */ }
        mk2JobEvent(event, 'spa-mk2:restore-progress', {
          phase: 'backup',
          file: '',
          files: 0,
          bytes: 0,
          totalBytes: targetPlan.bytes,
          totalFiles: targetPlan.files,
        });
        const r = await mk2Link.downloadTree('internal', dir, backupDir, (p) => {
          mk2JobEvent(event, 'spa-mk2:restore-progress', {
            phase: 'backup',
            file: p.file,
            files: p.files,
            bytes: p.bytes,
            totalBytes: targetPlan.bytes,
            totalFiles: targetPlan.files,
          });
        });
        backupFiles = r.files;
        backupBytes = r.bytes;
        state.backupFiles = backupFiles;
        state.backupBytes = backupBytes;
      }

      const freeBytes = (await mk2Link.freeKb()) * 1024;
      // Erasing the target frees its own bytes, so count them as available.
      if (plan.bytes > freeBytes + backupBytes) {
        try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
        return {
          ok: false,
          reason: 'no-space',
          message: `Not enough space on the MK2: ${mk2BytesLabel(plan.bytes)} needed, ${mk2BytesLabel(freeBytes + backupBytes)} available.`,
        };
      }

      mk2Restore = state;
      await mk2Link.selectProject(target - 1);
      await mk2Link.waitProject(target - 1);
      targetSelected = true;
      mk2Link._fire([0xfb, 0x00, 0x00]); // edit begin
      await mk2Link.prepareRestore();
      for (const sub of ['SMPL', 'PTN', 'PICTURE']) {
        await mk2Link.mkdir('internal', `${dir}/${sub}`);
      }

      const entries = plan.entries.slice().sort((a, b) => {
        const pa = /^PADCONF\.BIN$/i.test(a.rel) ? 1 : 0;
        const pb = /^PADCONF\.BIN$/i.test(b.rel) ? 1 : 0;
        return pa - pb;
      });
      let writtenFiles = 0;
      let writtenBytes = 0;
      for (const entry of entries) {
        const data = fs.readFileSync(entry.abs);
        await mk2Link.writeFile('internal', `${dir}/${entry.rel}`, data, (sent, total) => {
          mk2JobEvent(event, 'spa-mk2:restore-progress', {
            phase: 'write',
            file: entry.rel,
            files: writtenFiles,
            bytes: writtenBytes + sent,
            fileSize: total,
            totalBytes: plan.bytes,
            totalFiles: plan.files,
          });
        });
        writtenFiles += 1;
        writtenBytes += entry.size;
      }

      mk2JobEvent(event, 'spa-mk2:restore-progress', {
        phase: 'reload',
        files: writtenFiles,
        bytes: writtenBytes,
        totalBytes: plan.bytes,
        totalFiles: plan.files,
      });
      await mk2Link.reloadProject(target - 1);
      mk2Link._fire([0xfc, 0x00, 0x00]); // edit end
      mk2Restore = null;
      try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return {
        ok: true,
        target,
        files: writtenFiles,
        bytes: writtenBytes,
        project,
      };
    } catch (err) {
      // Put the target slot back exactly as it was. If that also fails, keep
      // the local copy and tell the user where it is.
      let restored = false;
      let keptPath = null;
      try {
        if (backupFiles > 0) {
          await restoreBackupTree(state);
          restored = true;
        }
      } catch (rollbackErr) {
        keptPath = backupDir;
        console.error('rollback after failed restore:', rollbackErr);
      }
      if (restored) {
        try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
      } else if (backupFiles === 0 && targetSelected) {
        // The target was empty: clear the partial files so it reads as empty.
        try {
          await mk2Link.prepareRestore();
          await mk2Link.reloadProject(target - 1);
        } catch { /* best effort */ }
      }
      try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      mk2Restore = null;
      return {
        ok: false,
        message: String(err.message || err),
        restored,
        backupPath: keptPath,
      };
    }
  });

  ipcMain.handle('spa-mk2:send-begin', async (event, target, expectedBytes) => {
    if (!mk2Link) return { ok: false, reason: 'not-connected' };
    if (mk2Busy()) return { ok: false, message: 'A transfer is already in progress.' };
    const index = Number(target);
    if (!Number.isInteger(index) || index < 1 || index > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    // A second attempt used to queue behind the first one (which may still be
    // waiting on a slow erase) and looked like a hang on "Erasing…".
    mk2MarkHeavy(30000);
    // The unit ignores storage commands while it is playing; refusing here is
    // better than waiting two minutes for an answer that never comes.
    try {
      const status = await mk2Link.poll();
      if (status.mode === 4) {
        return { ok: false, reason: 'playing', message: 'Stop playback on the MK2 first.' };
      }
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(index).padStart(2, '0')}`;
    const token = `send-${Date.now().toString(36)}`;
    const backupDir = path.join(app.getPath('temp'), 'spa-mk2', token);

    // Declared before the try: the catch/rollback path needs them, and a
    // block-scoped variable made a failed send throw a ReferenceError instead
    // of restoring the backup.
    let backupBytes = 0;
    let backupFiles = 0;
    try {
      const conf = await mk2Link.stat('internal', `${dir}/PADCONF.BIN`);
      if (conf) {
        // The backup can take minutes: pause the bank follow for as long as
        // bytes keep flowing (refreshed on every progress tick), so closing
        // or cancelling the dialog never leaves a long busy window behind.
        mk2MarkHeavy(20000);
        const r = await mk2Link.downloadTree('internal', dir, backupDir, (p) => {
          mk2MarkHeavy(20000);
          if (!event.sender.isDestroyed()) {
            event.sender.send('spa-mk2:send-progress', {
              phase: 'backup',
              file: p.file,
              bytes: p.bytes,
              files: p.files,
            });
          }
        });
        backupBytes = r.bytes;
        backupFiles = r.files;
      }

      // A slow storage probe must not abort a send: the device reports a
      // write failure anyway if the slot is really full.
      let freeBytes = Number.POSITIVE_INFINITY;
      try {
        freeBytes = (await mk2Link.freeKb()) * 1024;
      } catch {
        /* keep the check open: a real write failure reports the slot as full */
      }
      const needed = Number(expectedBytes) || 0;
      // Erasing the target frees its own bytes, so count them as available.
      if (needed > freeBytes + backupBytes) {
        try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
        mk2HeavyUntil = 0;
        return {
          ok: false,
          reason: 'no-space',
          freeBytes,
          needed,
          message: 'Not enough space on the MK2 internal storage.',
        };
      }

      if (!event.sender.isDestroyed()) {
        event.sender.send('spa-mk2:send-progress', { phase: 'erase', file: '', files: 0, bytes: 0 });
      }
      await mk2Link.selectProject(index - 1);
      // `1A` only accepts the request: wait until the unit says it is there,
      // otherwise the erase lands while it is still loading the project.
      await mk2Link.waitProject(index - 1);
      mk2Link._fire([0xfb, 0x00, 0x00]); // edit begin
      // Erasing a large project can take a while on the device's flash.
      mk2MarkHeavy(120000);
      await mk2Link.prepareRestore();
      for (const sub of ['SMPL', 'PTN', 'PICTURE']) {
        await mk2Link.mkdir('internal', `${dir}/${sub}`);
      }

      mk2Send = { token, index, dir, backupDir, backupFiles, backupBytes, writtenFiles: 0, writtenBytes: 0 };
      return { ok: true, backupFiles, backupBytes, freeBytes };
    } catch (err) {
      try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      // The device may already have erased the target. Try to put the backup
      // back; if that fails, KEEP it on disk and tell the user where it is.
      let restored = false;
      let keptPath = null;
      if (backupFiles > 0) {
        try {
          await restoreBackupTree({ token, index, dir, backupDir });
          restored = true;
        } catch (rollbackErr) {
          keptPath = backupDir;
          console.error('rollback after failed prepare:', rollbackErr);
        }
        if (restored) {
          try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
      mk2HeavyUntil = 0;
      return {
        ok: false,
        message: String(err.message || err),
        restored,
        backupPath: keptPath,
        backupFiles,
      };
    }
  });

  ipcMain.handle('spa-mk2:send-file', async (event, relPath, bytes) => {
    if (!mk2Link || !mk2Send) return { ok: false, reason: 'not-started' };
    const safe = String(relPath).replace(/^[/\\]+/, '');
    if (safe.includes('..')) return { ok: false, message: 'Invalid path.' };
    try {
      const buf = Buffer.from(bytes);
      await mk2Link.writeFile(
        'internal',
        `${mk2Send.dir}/${safe}`,
        buf,
        (sent, total) => {
          if (!event.sender.isDestroyed()) {
            mk2MarkHeavy(20000);
            event.sender.send('spa-mk2:send-progress', {
              phase: 'write',
              file: safe,
              fileDone: sent,
              fileSize: total,
              files: mk2Send.writtenFiles,
              bytes: mk2Send.writtenBytes + sent,
            });
          }
        }
      );
      mk2Send.writtenFiles += 1;
      mk2Send.writtenBytes += buf.length;
      return { ok: true };
    } catch (err) {
      return { ok: false, message: String(err.message || err) };
    }
  });

  ipcMain.handle('spa-mk2:send-end', async () => {
    if (!mk2Link || !mk2Send) return { ok: false, reason: 'not-started' };
    const state = mk2Send;
    try {
      // Patterns and screen images were erased by prepare: put them back from
      // the backup, untouched.
      for (const sub of ['PTN', 'PICTURE']) {
        const from = path.join(state.backupDir, sub);
        if (!fs.existsSync(from)) continue;
        const walk = async (dir, prefix) => {
          for (const name of fs.readdirSync(dir)) {
            const abs = path.join(dir, name);
            const rel = prefix ? `${prefix}/${name}` : name;
            if (fs.statSync(abs).isDirectory()) await walk(abs, rel);
            else await mk2Link.writeFile('internal', `${state.dir}/${sub}/${rel}`, fs.readFileSync(abs));
          }
        };
        await walk(from, '');
      }
      await mk2Link.reloadProject(state.index - 1);
      mk2Link._fire([0xfc, 0x00, 0x00]); // edit end
      mk2Send = null;
      mk2HeavyUntil = 0;
      try { fs.rmSync(state.backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: true, files: state.writtenFiles, bytes: state.writtenBytes };
    } catch (err) {
      mk2Send = null;
      mk2HeavyUntil = 0;
      return { ok: false, message: String(err.message || err), canRollback: true };
    }
  });

  ipcMain.handle('spa-mk2:send-abort', async (_event, rollback) => {
    if (!mk2Link || !mk2Send) { mk2HeavyUntil = 0; return { ok: true }; }
    const state = mk2Send;
    mk2Send = null;
    mk2HeavyUntil = 0;
    let restored = false;
    try {
      if (rollback && state.backupFiles > 0) {
        await restoreBackupTree(state);
        restored = true;
      }
      try { mk2Link._fire([0xfc, 0x00, 0x00]); } catch { /* ignore */ }
      if (state.backupFiles === 0 || restored) {
        try { fs.rmSync(state.backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
      return { ok: true, restored };
    } catch (err) {
      // Keep the local copy: it is the only remaining source for that slot.
      return {
        ok: false,
        message: String(err.message || err),
        backupPath: state.backupDir,
      };
    }
  });
}

// Temp folders from a crashed pull or send are never released. Drop the stale
// ones at startup so they cannot pile up.
function cleanStaleMk2Temp() {
  const base = path.join(app.getPath('temp'), 'spa-mk2');
  let names = [];
  try { names = fs.readdirSync(base); } catch { return; }
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const name of names) {
    const target = path.join(base, name);
    try {
      if (fs.statSync(target).mtimeMs < cutoff) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    } catch {
      /* ignore */
    }
  }
}

/** Remove ZIP extractions left behind by a crash or a forced quit. */
function cleanStaleZipTemp() {
  const base = app.getPath('temp');
  let names = [];
  try { names = fs.readdirSync(base); } catch { return; }
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const name of names) {
    if (!name.startsWith('import-')) continue;
    const target = path.join(base, name);
    try {
      if (fs.statSync(target).isDirectory() && fs.statSync(target).mtimeMs < cutoff) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    } catch {
      /* ignore */
    }
  }
}

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let rel = '/index.html';
      try { rel = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch (_) {}
      if (!rel || rel === '/') rel = '/index.html';

      // Projects pulled from the MK2 are served from a temp folder so the
      // renderer can turn them into File objects without a second IPC copy of
      // every byte. The route is token-scoped and only exists while a pull is
      // registered.
      const pull = /^\/__mk2pull\/([A-Za-z0-9-]+)\/(.+)$/.exec(rel);
      if (pull) {
        const entry = mk2PullRoots.get(pull[1]);
        if (!entry) { res.writeHead(404); res.end('Not found'); return; }
        const root = entry.root;
        const target = path.resolve(root, pull[2]);
        if (target !== root && !target.startsWith(root + path.sep)) {
          res.writeHead(403); res.end('Forbidden'); return;
        }
        fs.readFile(target, (err, data) => {
          if (err) { res.writeHead(404); res.end('Not found'); return; }
          res.writeHead(200, {
            'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
          });
          res.end(data);
        });
        return;
      }

      // ZIP archives are extracted into a temp folder (see zip-temp.js) and
      // served the same way, entry by entry.
      const zipEntry = /^\/__zipimport\/([A-Za-z0-9-]+)\/(.+)$/.exec(rel);
      if (zipEntry) {
        const entry = zipImportRoots.get(zipEntry[1]);
        if (!entry) { res.writeHead(404); res.end('Not found'); return; }
        const target = path.resolve(entry.root, zipEntry[2]);
        if (target !== entry.root && !target.startsWith(entry.root + path.sep)) {
          res.writeHead(403); res.end('Forbidden'); return;
        }
        fs.readFile(target, (err, data) => {
          if (err) { res.writeHead(404); res.end('Not found'); return; }
          res.writeHead(200, {
            'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
          });
          res.end(data);
        });
        return;
      }

      const safe = path.normalize(rel).replace(/^([/\\]|\.\.[/\\])+/, '');
      const filePath = path.join(DIST, safe);
      if (!filePath.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          fs.readFile(path.join(DIST, 'index.html'), (e2, html) => {
            if (e2) { res.writeHead(404); res.end('Not found'); return; }
            res.writeHead(200, { 'Content-Type': MIME['.html'] }); res.end(html);
          });
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
        res.end(data);
      });
    });
    // One error listener only: an earlier `server.on('error', reject)` fired
    // before the EADDRINUSE fallback below, so a second instance (or a harness
    // copy) died instead of moving to a free port.
    // The renderer stores its preferences in localStorage, which is scoped to
    // the origin: a random port every launch meant a new origin, so the module,
    // theme and set name were forgotten each time. Prefer a stable port and fall
    // back to a random one only if it is taken.
    const preferred = Number(process.env.SP_HTTP_PORT || 43917);
    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        server.removeAllListeners('error');
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
      } else {
        reject(err);
      }
    });
    server.listen(preferred, '127.0.0.1', () => resolve(server.address().port));
  });
}


// Window size/position survive a restart: read on open, write on close.
function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}
function readWindowState() {
  try {
    const raw = fs.readFileSync(windowStateFile(), 'utf8');
    const st = JSON.parse(raw);
    if (typeof st.width === 'number' && typeof st.height === 'number') return st;
  } catch { /* first run */ }
  return null;
}
function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getBounds();
    fs.writeFileSync(windowStateFile(), JSON.stringify(b));
  } catch { /* ignore */ }
}

async function createWindow() {
  // Allow Web MIDI (and SysEx) for the MK2 bridge. Deny everything else.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'midi' || permission === 'midiSysex');
  });
  registerFsBridge();
  registerZipImportBridge();
  registerMk2Bridge();
  registerSp555Bridge();
  registerClipboardBridge();
  registerPowerBridge();
  cleanStaleMk2Temp();
  cleanStaleZipTemp();
  if (cardWin) {
    cardWin.setAppVersion(app.getVersion());
    cardWin.log('app start — Windows card write hardening active');
  }
  const port = await startServer();
  // Windows takes its window icon from this option (the .exe keeps Electron's
  // icon unless it is patched with a resource editor), and the default menu
  // would expose View/Reload/DevTools, so drop it outside macOS.
  const iconPath = path.join(__dirname, 'icon.ico');
  const saved = readWindowState();
  const win = new BrowserWindow({
    width: saved?.width ?? 1040,
    height: saved?.height ?? 900,
    ...(saved && typeof saved.x === 'number' ? { x: saved.x, y: saved.y } : {}),
    minWidth: 1024, minHeight: 700, title: 'SP Architect',
    backgroundColor: '#121316',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--spa-build=${bundleBuildNumber()}`],
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => console.error('load-failed', code, desc));
  // Windows: keep the renderer's error lines in the card-write log, so a test
  // report carries the exact toast text next to the failing file.
  if (cardWin) {
    win.webContents.on('console-message', (_event, ...args) => cardWin.logConsole(args));
  }
  win.on('close', () => saveWindowState(win));
  await win.loadURL(`http://127.0.0.1:${port}/`);
  console.log('window-ready');
  if (process.env.SP_SMOKE) setTimeout(() => { console.log('smoke-ok'); app.quit(); }, 4000);
}

// Windows has no use for the default menu (it exposes Reload and DevTools).
// macOS keeps one, and it must contain Quit: without an explicit menu Cmd+Q
// did nothing, and the renderer's pad shortcuts swallowed the keystroke.
if (process.platform !== 'darwin') {
  const { Menu } = require('electron');
  Menu.setApplicationMenu(null);
} else {
  const { Menu } = require('electron');
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ])
  );
}

// One instance only. macOS happily lets two processes open the same CDC serial
// port, and then each one reads a share of the replies: the MK2 link looks
// broken (timeouts, stuck erases) although nothing is wrong with the protocol.
// A second copy (Downloads + Applications) now focuses the running one instead.
const gotSingleInstance = app.requestSingleInstanceLock();
if (!gotSingleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}

// Release the device link and any pulled project folder on the way out.
app.on('will-quit', () => {
  stopSp555Bridge();
  if (mk2Link) {
    try { mk2Link.close(); } catch { /* ignore */ }
    mk2Link = null;
  }
  for (const entry of mk2PullRoots.values()) {
    if (entry.persistent) continue;
    try { fs.rmSync(entry.root, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  mk2PullRoots.clear();
  for (const entry of zipImportRoots.values()) {
    try { fs.rmSync(entry.root, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  zipImportRoots.clear();
});
