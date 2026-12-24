// Offline regression tests for the Android MK2 bridge/protocol sources.
// No hardware, no APK extraction: the maintainable sources are evaluated in a
// VM with fake transport + fake Capacitor Filesystem, mirroring the v8
// reproducer cases with the expected (fixed) behaviour.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
function readSource(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}
function stripModule(src) {
  return src
    .replace(/^import .*$/gm, '')
    .replace(/^export default .*$/gm, '')
    .replace(/^export \{[^}]*\};?$/gm, '');
}
let protocolSrc = stripModule(readSource('android-mk2-protocol.js'));
let bridgeSrc = stripModule(readSource('android-mk2-bridge.js'));
bridgeSrc = bridgeSrc.slice(0, bridgeSrc.indexOf('const bridge = new Mk2AndroidBridge();'));

const Filesystem = {};
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function makeContext() {
  const timers = [];
  const fakeSetTimeout = (fn, ms) => { const id = timers.length; timers.push(fn); queueMicrotask(() => { try { fn(); } catch (e) { /* test will observe */ } }); return id; };
  const fakeSetInterval = () => 0;
  const noop = () => {};
  const plugin = {
    async addListener() { return { remove() {} }; },
    async open() {}, async close() {}, async write() {},
    async list() { return { devices: [] }; },
    async diagnostics() { return { connected: true, readEvents: 0 }; },
  };
  const ctx = {
    Buffer, btoa, atob, console, Filesystem, Directory: { Cache: 'mock' },
    Capacitor: { getPlatform: () => 'node', convertFileSrc: (x) => x },
    registerPlugin: () => plugin,
    setTimeout: fakeSetTimeout, clearTimeout: noop,
    setInterval: fakeSetInterval, clearInterval: noop,
    queueMicrotask,
    navigator: { userAgent: 'node-test' },
    performance: { now: () => Date.now() },
    window: {},
    crypto: require('node:crypto').webcrypto,
  };
  vm.createContext(ctx);
  const api = vm.runInContext(
    protocolSrc + '\n' + bridgeSrc +
      '\n;({ Mk2AndroidBridge, Mk2Link, AndroidTransport, parseMk2PadconfCatalog })',
    ctx,
    { filename: 'android-mk2-sources.js' }
  );
  return { ...api, ctx };
}
let api;
function resetFilesystem() {
  for (const key of Object.keys(Filesystem)) delete Filesystem[key];
  Filesystem.writeFile = async () => {};
  Filesystem.appendFile = async () => {};
  Filesystem.readFile = async () => ({ data: '' });
  Filesystem.deleteFile = async () => {};
  Filesystem.rmdir = async () => {};
  Filesystem.getUri = async () => ({ uri: 'mock://file' });
  Filesystem.stat = async () => ({ size: 0 });
}
function fakeLink(transport = {}) {
  return new api.Mk2Link('mock', { transport: { write() {}, close() {}, diagnostics() { return { counters: {} }; }, ...transport } });
}
function bridge(link) {
  const b = new api.Mk2AndroidBridge();
  b.link = link;
  return b;
}
function header(length) {
  const data = Buffer.alloc(length);
  data.write('RFPD');
  data.writeUInt32BE(160, 4);
  return data;
}
const folders = Array.from({ length: 16 }, (_, n) => ({
  dir: true, name: 'PROJECT_' + String(n + 1).padStart(2, '0'),
}));

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('A: connect awaits delayed native open before writing or polling', async () => {
  let ready = false;
  let unlock;
  const gate = new Promise((resolve) => { unlock = resolve; });
  let earlyWrites = 0;
  let polls = 0;
  const link = fakeLink({
    async open() { await gate; ready = true; },
    async waitReady() { return true; },
    write() { if (!ready) earlyWrites += 1; },
  });
  link._poll = async () => { polls += 1; return { ready, project: 1 }; };
  const connecting = link.connect();
  await Promise.resolve();
  assert.equal(ready, false);
  assert.equal(polls, 0);
  assert.equal(earlyWrites, 0);
  unlock();
  const status = await connecting;
  assert.equal(status.ready, true);
  assert.equal(earlyWrites, 0);
  assert.ok(polls >= 1);
  assert.equal(link.connected, true);
});

test('A2: rejected native open propagates and cleans up listeners', async () => {
  let removed = 0;
  let closedPlugin = 0;
  const plugin = {
    async addListener() { return { remove() { removed += 1; } }; },
    async open() { throw new Error('permission denied'); },
    async close() { closedPlugin += 1; },
    async write() {},
  };
  const transport = new api.AndroidTransport('usb:1', plugin);
  await assert.rejects(() => transport.open(), /permission denied/);
  assert.equal(removed, 3);
  assert.equal(closedPlugin, 1);
  assert.equal(transport.closed, true);
});

test('A3: rejected native write surfaces to the next wait', async () => {
  let fail = true;
  const plugin = {
    async addListener() { return { remove() {} }; },
    async open() {},
    async close() {},
    async write() { if (fail) throw new Error('USB write failed'); },
  };
  const transport = new api.AndroidTransport('usb:1', plugin);
  await transport.open();
  transport.write(Buffer.from([1, 2, 3]));
  await delay(5);
  await assert.rejects(() => transport.waitFor(() => false, 'reply', 100), /write error|USB link error/);
  assert.equal(transport.counters.writeErrors, 1);
});

test('B: final poll failure keeps catalog rows and marks current unknown', async () => {
  resetFilesystem();
  const conf = header(52000);
  conf.writeUInt32BE(4096, 160); // one valid sample in A01
  conf.write('WEDDING', 0x80);
  const link = fakeLink();
  link._listDir = async () => folders;
  link._readBytes = async () => conf;
  link._poll = async () => { throw new Error('timeout: status poll'); };
  const result = await bridge(link).projects();
  assert.equal(result.ok, true);
  assert.equal(result.projects.length, 16);
  assert.equal(result.projects[0].occupied, true);
  assert.equal(result.projects[0].name, 'WEDDING');
  assert.equal(result.projects[0].samples, 1);
  assert.equal(result.projects[0].bytes, 52000 + 4096);
  assert.equal(result.currentUnknown, true);
  assert.match(result.warning, /final status poll/);
});

test('C: mid-catalog timeout keeps partial rows and first cause', async () => {
  resetFilesystem();
  const link = fakeLink();
  link._listDir = async () => folders;
  let reads = 0;
  link._readBytes = async () => {
    reads += 1;
    if (reads === 3) throw new Error('timeout: read');
    return header(52000);
  };
  const b = bridge(link);
  const result = await b.projects();
  assert.equal(result.ok, true);
  assert.equal(result.projects.length, 16);
  assert.equal(result.projects.filter((p) => p.occupied).length, 2);
  assert.equal(result.projects[2].unreadable, true);
  assert.equal(result.projects[3].unchecked, true);
  assert.match(result.warning, /catalog/);
  assert.match(result.warning, /timeout: read/);
  assert.equal(b.lastFailedSession.op, 'catalog');
  assert.match(b.lastFailedSession.message, /timeout: read/);
});

test('D: legacy 31488 PADCONF uses header 128 and reads exact record sizes', async () => {
  resetFilesystem();
  const conf = header(31488);
  conf.writeUInt32BE(4096, 128);          // A01 size
  conf.writeUInt32BE(1, 128 + 172 + 32);  // A02 BPM Sync field, not a size
  const meta = api.parseMk2PadconfCatalog(conf);
  assert.equal(meta.headerSize, 128);
  assert.equal(meta.name, '');
  assert.equal(meta.samples, 1);
  assert.equal(meta.bytes, 31488 + 4096);
  assert.equal(meta.suspect, false);
  const reader = fakeLink();
  reader._listDir = async () => [folders[0]];
  reader._readBytes = async () => conf;
  const row = (await reader.projectCatalog())[0];
  assert.equal(row.occupied, true);
  assert.equal(row.samples, 1);
  assert.equal(row.bytes - conf.length, 4096);
});

test('D2: 52000 PADCONF reads name at 0x80 and header 160', async () => {
  const conf = header(52000);
  conf.write('MY PROJECT', 0x80);
  conf.writeUInt32BE(8192, 160);
  const meta = api.parseMk2PadconfCatalog(conf);
  assert.equal(meta.headerSize, 160);
  assert.equal(meta.name, 'MY PROJECT');
  assert.equal(meta.samples, 1);
  assert.equal(meta.bytes, 52000 + 8192);
});

test('E: impossible declared sizes are flagged suspect, never shown as GB', async () => {
  resetFilesystem();
  const oversized = header(52000);
  for (let i = 0; i < 5; i++) oversized.writeUInt32BE(0xffffffff, 160 + 172 * i);
  const reader = fakeLink();
  reader._listDir = async () => [folders[0]];
  reader._readBytes = async () => oversized;
  const row = (await reader.projectCatalog())[0];
  assert.equal(row.suspect, true);
  assert.equal(row.samples, 0);
  assert.equal(row.bytes, 52000);
  assert.ok(row.bytes < 16 * 1024 ** 3);
  // A suspect row is never usable for LIVE load/overwrite.
  const b = bridge(reader);
  reader._poll = async () => ({ project: 1 });
  const res = await b.projects();
  assert.equal(res.ok, true);
  const usable = res.projects.filter((p) => p.occupied && !p.unreadable && !p.unchecked && !p.suspect);
  assert.equal(usable.length, 0);
});

function frameData(handle, data, last = true) {
  const lenRaw = (last ? (1n << 34n) : 0n) + BigInt(data.length);
  return Buffer.concat([
    Buffer.from([240, 65, 122, 2]), septets(handle), septets(lenRaw), data, Buffer.from([247]),
  ]);
}
function septets(value) {
  const raw = BigInt.asUintN(64, BigInt(value)) & 0x7ffffffffn;
  const out = Buffer.alloc(5);
  for (let i = 0; i < 5; i++) out[i] = Number((raw >> BigInt(7 * (4 - i))) & 0x7fn);
  return out;
}

test('F: pull awaits slow disk flush, verifies persisted size before returning', async () => {
  resetFilesystem();
  let releaseWrite;
  const gate = new Promise((resolve) => { releaseWrite = resolve; });
  const writes = [];
  let stored = 0;
  Filesystem.writeFile = async ({ data }) => {
    const bytes = data ? Buffer.from(data, 'base64').length : 0;
    writes.push(['writeFile', bytes]);
    if (writes.length === 1) await gate;
    stored = bytes;
  };
  Filesystem.appendFile = async ({ data }) => {
    const bytes = Buffer.from(data || '', 'base64').length;
    writes.push(['appendFile', bytes]);
    stored += bytes;
  };
  Filesystem.stat = async () => ({ size: stored });
  const block = 20480;
  const chunks = 54;
  const size = chunks * block; // > 1 MiB: flush at chunk 52, tail 2 chunks
  const payload = frameData(1, Buffer.alloc(block, 0x55), true);
  const pulling = fakeLink({ async waitFor() { return { payload }; } });
  pulling._stat = async () => ({ size });
  pulling._statusCall = async () => 1;
  pulling._listDir = async () => [{ name: 'TEST.SMP', size, dir: false }];
  let settled = false;
  const promise = bridge(pulling).pull('internal', 'TEST').then((res) => { settled = true; return res; });
  for (let i = 0; i < 500 && writes.length === 0; i++) await delay(1);
  await delay(10);
  assert.equal(writes.length, 1);
  assert.equal(settled, false, 'pull must not resolve before the write is persisted');
  releaseWrite();
  const pull = await promise;
  assert.equal(pull.ok, true);
  assert.equal(pull.entries[0].size, size);
  assert.equal(stored, size);
  assert.deepEqual(writes, [['writeFile', 52 * block], ['appendFile', 2 * block]]);
  assert.equal(pulling.readTrace.filter((t) => t.got > 0).length, chunks);
});

test('F2: rejected disk write fails pull truthfully and cleans temp folder', async () => {
  resetFilesystem();
  let removed = 0;
  const existing = new Set();
  Filesystem.writeFile = async ({ path }) => { existing.add(path); throw new Error('disk full'); };
  Filesystem.rmdir = async ({ path }) => {
    removed += 1;
    for (const k of [...existing]) if (k === path || k.startsWith(path + '/')) existing.delete(k);
  };
  Filesystem.stat = async ({ path }) => {
    if (!existing.has(path)) throw new Error('ENOENT');
    return { size: 0 };
  };
  const block = 20480;
  const payload = frameData(1, Buffer.alloc(block, 0x33), true);
  const pulling = fakeLink({ async waitFor() { return { payload }; } });
  pulling._stat = async () => ({ size: block });
  pulling._statusCall = async () => 1;
  pulling._listDir = async () => [{ name: 'TEST.SMP', size: block, dir: false }];
  const b = bridge(pulling);
  const res = await b.pull('internal', 'TEST');
  assert.equal(res.ok, false);
  assert.match(res.message, /disk full/);
  assert.equal(b.lastFailedSession.op, 'pull');
  assert.ok(removed >= 1);
  assert.equal(res.cleaned, true);
  assert.equal(res.cleanup.leftover, false);
  assert.equal(existing.size, 0);
});

test('G: failed sendEnd keeps state/backup and sendAbort reports rollback failure', async () => {
  resetFilesystem();
  let restores = 0;
  let reloads = 0;
  const link = { async reloadProject() { reloads += 1; throw new Error('mock reload failure'); } };
  const send = bridge(link);
  send.sendState = { index: 1, dir: 'ROLAND/SP-404MKII/PROJECT_01', token: 'mock', tokenRoot: 'mk2/mock', entries: [{ path: 'PADCONF.BIN' }] };
  send._restoreBackup = async (_state, mediaOnly) => { if (!mediaOnly) restores += 1; };
  const end = await send.sendEnd();
  assert.equal(end.ok, false);
  assert.equal(end.canRollback, true);
  assert.ok(restores >= 1, 'sendEnd must attempt a full rollback');
  assert.ok(send.sendState, 'sendState must survive a failed sendEnd');
  assert.equal(send.lastFailedSession.op, 'sendEnd');
  const abort = await send.sendAbort(true);
  assert.equal(abort.ok, false, 'abort must not claim success while reload fails');
  assert.equal(abort.restored, false);
  assert.ok(restores >= 2);
  assert.ok(send.sendState, 'state remains recoverable for a later retry');
});

test('G2: failed reload rolls back automatically and reports actual result', async () => {
  resetFilesystem();
  let restores = 0;
  let reloads = 0;
  const link = {
    async reloadProject() {
      reloads += 1;
      if (reloads === 1) throw new Error('mock reload failure');
    },
  };
  const send = bridge(link);
  send.sendState = { index: 1, dir: 'ROLAND/SP-404MKII/PROJECT_01', token: 'mock', tokenRoot: 'mk2/mock', entries: [{ path: 'PADCONF.BIN' }] };
  send._restoreBackup = async (_state, mediaOnly) => { if (!mediaOnly) restores += 1; };
  const end = await send.sendEnd();
  assert.equal(end.ok, false);
  assert.equal(end.restored, true);
  assert.equal(end.canRollback, false);
  assert.equal(restores, 1);
  assert.equal(send.sendState, null);
});

test('H: failure after prepare restores verified backup instead of losing original', async () => {
  resetFilesystem();
  Filesystem.stat = async () => ({ size: 52000 });
  const calls = [];
  const link = {
    async poll() { return { mode: 0, project: 1 }; },
    async selectProject() { calls.push('selectProject'); },
    async waitProject() { calls.push('waitProject'); },
    async editBracketStart() { calls.push('editBracketStart'); },
    async prepareRestore() { calls.push('prepareRestore'); },
    async mkdir() { throw new Error('mock mkdir failure'); },
    async editBracketEnd() { calls.push('editBracketEnd'); },
    async reloadProject() { calls.push('reloadProject'); },
  };
  const prep = bridge(link);
  prep.pull = async () => ({ ok: true, token: 'mock', entries: [{ path: 'PADCONF.BIN', size: 52000 }] });
  prep._restoreBackup = async (_state, onlyMedia) => { calls.push(onlyMedia ? 'restore-media' : 'restore-full'); };
  const begin = await prep.sendBegin(1, 52000);
  assert.equal(begin.ok, false);
  assert.equal(begin.restored, true);
  assert.ok(calls.includes('prepareRestore'));
  assert.ok(calls.includes('restore-full'), 'backup must be restored after destructive prepare failed');
  assert.ok(calls.includes('reloadProject'));
  assert.equal(prep.sendState, null);
});

test('H2: failed restore after prepare keeps recoverable state and backup', async () => {
  resetFilesystem();
  Filesystem.stat = async () => ({ size: 52000 });
  const calls = [];
  const link = {
    async poll() { return { mode: 0, project: 1 }; },
    async selectProject() {}, async waitProject() {}, async editBracketStart() {},
    async prepareRestore() { calls.push('prepareRestore'); },
    async mkdir() { throw new Error('mock mkdir failure'); },
    async editBracketEnd() {}, async reloadProject() {},
  };
  const prep = bridge(link);
  prep.pull = async () => ({ ok: true, token: 'mock', entries: [{ path: 'PADCONF.BIN', size: 52000 }] });
  prep._restoreBackup = async () => { calls.push('restore'); throw new Error('restore failed'); };
  const begin = await prep.sendBegin(1, 52000);
  assert.equal(begin.ok, false);
  assert.equal(begin.canRollback, true);
  assert.ok(prep.sendState, 'state kept for recovery');
  const abort = await prep.sendAbort(true);
  assert.equal(abort.ok, false);
  assert.equal(abort.canRollback, true);
  assert.ok(prep.sendState);
});

test('I: _stat does not treat refused status as missing file', async () => {
  const link = fakeLink();
  link._fileCall = async () => ({ kind: 'status', result: -1, extra: 13 });
  await assert.rejects(() => link._stat('internal', 'X'), /stat .*refused/);
  link._fileCall = async () => ({ kind: 'status', result: -1, extra: 2 });
  assert.equal(await link._stat('internal', 'X'), null);
});

test('J: diag computes probe duration after awaiting the probe', async () => {
  resetFilesystem();
  const link = fakeLink();
  link.connected = true;
  const b = bridge(link);
  link._enqueue = async (fn) => fn();
  link._control = async () => { await delay(25); return Buffer.from([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]); };
  link._statusCall = async () => 0;
  link._fileCall = async () => ({ kind: 'data', data: Buffer.from([0x00, 0x40, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]) });
  link.readWholeFile = async () => Buffer.alloc(10);
  link.freeKbFor = async () => 1000;
  link.listPath = async () => [];
  const res = await b.diag();
  assert.equal(res.ok, true);
  const statusProbe = res.report.probes.find((p) => p.label === 'status poll');
  assert.ok(statusProbe.ms >= 20, `expected measured duration, got ${statusProbe.ms}`);
  assert.ok(res.report.transportBefore && res.report.transportAfter);
  assert.ok(res.report.nativeBefore && res.report.nativeAfter);
  assert.ok(res.report.probeDurationMs >= 20);
});

test('K: disconnected diag still exports native/log/last failure', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  b.lastFailedSession = { op: 'connect', message: 'no-port' };
  const res = await b.diag();
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'not-connected');
  assert.equal(res.report.lastFailedSession.op, 'connect');
  assert.ok(Array.isArray(res.report.log));
  assert.ok('native' in res.report);
});

test('L: ReadDir terminal status -1/2 is normal end-of-directory with entries', async () => {
  resetFilesystem();
  const link = fakeLink();
  link._statusCall = async () => 1;
  const entries = [
    { name: 'ROLAND', dir: true }, { name: 'PROJECT_01', dir: true }, { name: 'PROJECT_02', dir: true },
  ];
  const replies = entries.map((e) => {
    const name = Buffer.from(e.name, 'latin1');
    const d = Buffer.concat([Buffer.alloc(4), Buffer.from([name.length, e.dir ? 4 : 0]), name]);
    return { kind: 'data', data: d };
  });
  replies.push({ kind: 'status', result: -1, extra: 2 });
  link._fileCall = async () => replies.shift();
  const list = await link.listDir('internal', 'ROLAND', false);
  assert.deepEqual([...list.map((e) => e.name)], ['PROJECT_01', 'PROJECT_02', 'ROLAND']);
  const trace = link.listTrace[link.listTrace.length - 1];
  assert.equal(trace.ok, true);
  assert.equal(trace.entries, 3);
  assert.equal(trace.terminal.result, -1);
  assert.equal(trace.terminal.extra, 2);
});

test('L2: real ReadDir error is incomplete, keeps partial entries and reports terminal status', async () => {
  resetFilesystem();
  const link = fakeLink();
  link._statusCall = async () => 1;
  const name = Buffer.from('ROLAND', 'latin1');
  const d = Buffer.concat([Buffer.alloc(4), Buffer.from([name.length, 4]), name]);
  const replies = [{ kind: 'data', data: d }, { kind: 'status', result: -1, extra: 5 }];
  link._fileCall = async () => replies.shift();
  let caught = null;
  try { await link.listDir('internal', '', false); } catch (e) { caught = e; }
  assert.ok(caught);
  assert.match(caught.message, /refused \(5\) after 1 entries/);
  assert.equal(caught.partialEntries.length, 1);
  const trace = link.listTrace[link.listTrace.length - 1];
  assert.equal(trace.ok, false);
  assert.equal(trace.terminal.extra, 5);
});

test('M: readBytes uses bounded <=20480 requests without FLAG_MULTI and assembles 20480+20480+11040', async () => {
  resetFilesystem();
  const full = Buffer.alloc(52000, 0x41);
  const requests = [];
  const frames = [
    frameData(7, full.subarray(0, 20480), true),
    frameData(7, full.subarray(20480, 40960), true),
    frameData(7, full.subarray(40960, 52000), true),
  ];
  const link = fakeLink({
    write(bytes) {
      // encodeLong header is 16 bytes; request payload: f0 41 7a | 03 cmd | 04 op | handle 5 | arg 5
      if (bytes.length >= 31 && bytes[0] === 0x13 && bytes[3] === 6 && bytes[19] === 0x03 && bytes[20] === 0x04) {
        requests.push(Buffer.from(bytes));
      }
    },
    async waitFor() { return { channel: 6, short: false, payload: frames.shift() }; },
  });
  link._stat = async () => ({ size: 52000, dir: false });
  link._statusCall = async (_p, what) => (what === 'open' ? 7 : 1);
  const out = await link._readBytes('internal', 'PADCONF.BIN', 0x10000);
  assert.equal(out.length, 52000);
  assert.ok(out.equals(full));
  assert.equal(requests.length, 3);
  const wants = requests.map((req) => {
    let raw = 0n;
    for (let i = 26; i < 31; i++) raw = (raw << 7n) | BigInt(req[i] & 0x7f);
    return { length: Number(raw & 0xffffffffn), multi: (raw & (1n << 33n)) !== 0n };
  });
  assert.deepEqual(wants, [
    { length: 20480, multi: false },
    { length: 20480, multi: false },
    { length: 11040, multi: false },
  ]);
});

test('M2: missing CHUNK is refused, bounded retry reopens from start and succeeds', async () => {
  resetFilesystem();
  const full = Buffer.alloc(52000, 0x42);
  let opens = 0;
  // Attempt 1: 20480 + 11040 only, then empty frame on the next request.
  // Attempt 2: three complete chunks.
  const replies = [
    frameData(9, full.subarray(0, 20480), true),
    frameData(9, full.subarray(20480, 31520), true),
    frameData(9, Buffer.alloc(0), false),
    frameData(9, full.subarray(0, 20480), true),
    frameData(9, full.subarray(20480, 40960), true),
    frameData(9, full.subarray(40960, 52000), true),
  ];
  const link = fakeLink({ async waitFor() { return { channel: 6, short: false, payload: replies.shift() }; } });
  link._stat = async () => ({ size: 52000, dir: false });
  link._statusCall = async (_p, what) => { if (what === 'open') { opens += 1; return 9; } return 1; };
  const out = await link._readBytes('internal', 'PADCONF.BIN', 0x10000);
  assert.equal(opens, 2, 'must reopen cleanly and restart at byte 0');
  assert.ok(out.equals(full));
  const failures = link.readTrace.filter((t) => t.error);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].retry, true);
  assert.match(failures[0].error, /stalled at 31520\/52000/);
});

test('M3: truncated data frame is rejected, never zero-padded or returned short', async () => {
  resetFilesystem();
  // Announced 20480, actual only 11040.
  const payload = Buffer.concat([
    Buffer.from([240, 65, 122, 2]), septets(7), septets((1n << 34n) + 20480n),
    Buffer.alloc(11040, 1), Buffer.from([247]),
  ]);
  const link = fakeLink({ async waitFor() { return { channel: 6, short: false, payload }; } });
  link._stat = async () => ({ size: 52000, dir: false });
  link._statusCall = async (_p, what) => (what === 'open' ? 7 : 1);
  await assert.rejects(() => link._readBytes('internal', 'PADCONF.BIN', 0x10000), /truncated data frame: announced 20480, actual 11040/);
});

test('N: catalog keeps valid slots when one slot has a non-fatal integrity error', async () => {
  resetFilesystem();
  const good = header(52000);
  good.writeUInt32BE(4096, 160);
  const link = fakeLink();
  link._listDir = async () => folders;
  link._readBytes = async (_v, path) => {
    if (path.includes('PROJECT_01')) throw new Error('MK2 short read 31520/52000 bytes (' + path + ')');
    return good;
  };
  link._poll = async () => ({ project: 2 });
  const res = await bridge(link).projects();
  assert.equal(res.ok, true);
  assert.equal(res.projects[0].unreadable, true);
  assert.equal(res.projects[0].occupied, false);
  assert.equal(res.projects[1].occupied, true);
  assert.equal(res.projects.filter((p) => p.occupied).length, 15);
  assert.match(res.warning, /PROJECT_01/);
});

test('O: optional SD free-space refusal does not poison link first failure', async () => {
  resetFilesystem();
  const link = fakeLink();
  link._statusCall = async () => { throw new Error('free space: refused (22)'); };
  link.t.write = () => {};
  let caught = null;
  try { await link.freeKbFor('card'); } catch (e) { caught = e; }
  assert.ok(caught);
  assert.equal(link.lastFailure, null);
  try { await link.stat('internal', 'X'); } catch (e2) { caught = e2; }
  assert.ok(link.lastFailure, 'the real read failure is recorded as first failure');
  assert.ok(link.lastFailure.message.length > 0);
});

test('P: diag reports real link state, probes separately and retains offline transport snapshot', async () => {
  resetFilesystem();
  const link = fakeLink();
  link.connected = false;
  const b = bridge(link);
  const dead = await b.diag();
  assert.equal(dead.ok, false);
  assert.equal(dead.reason, 'link-inactive');
  assert.equal(dead.report.connected, false);
  assert.equal(dead.report.linkState.present, true);
  // Successful link: connected only when native agrees too.
  link.connected = true;
  link.t.closed = false;
  link.t.error = null;
  link.t.diagnostics = () => ({ counters: { rxBytes: 2600 }, closed: false });
  link._enqueue = async () => ({ project: 1 });
  link.poll = async () => ({ project: 1, bank: 0, pad: 1, mode: 0 });
  link.padBlock = async () => Buffer.alloc(180, 0);
  link.freeKbFor = async () => 1000;
  link.listPath = async () => [];
  const live = await b.diag();
  assert.equal(live.ok, true);
  assert.equal(live.report.connected, true);
  assert.ok(live.report.probes.every((p) => typeof p.ms === 'number'));
  await b.disconnect();
  const offline = await b.diag();
  assert.equal(offline.reason, 'not-connected');
  assert.ok(offline.report.transportBefore, 'last transport counters survive disconnect');
  assert.ok(offline.report.readTrace !== undefined);
});

test('Q: partial frame diagnostics name channel, declared and missing bytes', async () => {
  const listeners = {};
  const plugin = {
    async addListener(name, fn) { listeners[name] = fn; return { remove() {} }; },
    async open() {}, async close() {}, async write() {},
  };
  const transport = new api.AndroidTransport('usb:1', plugin);
  await transport.open();
  // Long frame channel 6, outer declared payload length = 20495 (15 + 20480 data),
  // actual bytes present = 20505 (six bytes short of frame total 20511).
  const frame = Buffer.alloc(20505, 0);
  frame[0] = 0x13; frame[1] = 0x60; frame[2] = 0xe0; frame[3] = 6;
  frame.writeUInt32LE(20495, 12);
  listeners.data({ seq: 0, base64: frame.toString('base64') });
  transport.partialSince = Date.now() - 12000;
  transport.checkPartial();
  assert.equal(transport.closed, true);
  assert.match(transport.error, /partial USB frame stuck \(20505 bytes, 12s/);
  assert.match(transport.error, /channel=6/);
  assert.match(transport.error, /declared=20495/);
  assert.match(transport.error, /frameTotal=20511/);
  assert.match(transport.error, /present=20505/);
  assert.match(transport.error, /missing=6/);
  const diag = transport.diagnostics();
  assert.equal(diag.partialInfo.missing, 6);
  assert.equal(diag.frameLog.length, 1);
});

test('R: first failure keeps its detailed readTrace across Retry sessions', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  b._beginSession();
  const link1 = fakeLink();
  link1.readTrace = [{ path: 'PROJECT_03/PADCONF.BIN', offset: 40960, got: 11040 }];
  link1.listTrace = [{ path: 'ROLAND', entries: 1 }];
  link1.lastFailure = { message: 'first' };
  b.link = link1;
  b._recordFailure('catalog', Object.assign(new Error('USB link error (partial frame)'), { stage: 'read' }), { rows: 16 });
  const first = b.lastFailedSession;
  assert.equal(first.message, 'USB link error (partial frame)');
  assert.equal(first.readTrace[0].path, 'PROJECT_03/PADCONF.BIN');
  // Retry opens a second session and fails on another slot.
  const link2 = fakeLink();
  link2.readTrace = [{ path: 'PROJECT_10/PADCONF.BIN', offset: 0, got: 10027 }];
  b.link = link2;
  b._beginSession();
  b._recordFailure('catalog', Object.assign(new Error('USB link error (partial frame 2)'), { stage: 'read' }), { rows: 16 });
  assert.equal(b.lastFailedSession.message, 'USB link error (partial frame 2)');
  assert.equal(b.sessionHistory.length, 1);
  assert.equal(b.sessionHistory[0].firstFailure.message, 'USB link error (partial frame)');
  assert.equal(b.sessionHistory[0].firstFailure.readTrace[0].path, 'PROJECT_03/PADCONF.BIN');
  link2.connected = true;
  link2._enqueue = async (fn) => fn();
  link2._poll = async () => ({ project: 1 });
  link2._statusCall = async () => 0;
  link2._fileCall = async () => ({ kind: 'data', data: Buffer.alloc(12) });
  link2.listPath = async () => [];
  link2.padBlock = async () => Buffer.alloc(180);
  const diag = await b.diag();
  assert.ok(Array.isArray(diag.report.sessionHistory));
  assert.equal(diag.report.sessionHistory[0].firstFailure.readTrace[0].path, 'PROJECT_03/PADCONF.BIN');
  assert.ok(Array.isArray(diag.report.sessionIncidents));
});

test('S1: cancel mid-pull waits for engaged writes and removes unpublished temp dir', async () => {
  resetFilesystem();
  const existing = new Map();
  let rmdirSawBytes = 0;
  Filesystem.writeFile = async ({ path, data }) => { existing.set(path, Buffer.from(data || '', 'base64')); };
  Filesystem.appendFile = async ({ path, data }) => { existing.set(path, Buffer.concat([existing.get(path), Buffer.from(data || '', 'base64')])); };
  Filesystem.stat = async ({ path }) => {
    if (existing.has(path)) return { size: existing.get(path).length };
    if ([...existing.keys()].some((k) => k.startsWith(path + '/'))) return { size: 0 };
    throw new Error('ENOENT');
  };
  Filesystem.rmdir = async ({ path }) => {
    const keys = [...existing.keys()].filter((k) => k === path || k.startsWith(path + '/'));
    if (!keys.length) throw new Error('ENOENT');
    rmdirSawBytes = keys.reduce((n, k) => n + existing.get(k).length, 0);
    for (const k of keys) existing.delete(k);
  };
  const link = fakeLink();
  const chunk = Buffer.alloc(20480, 0x7a);
  const totalChunks = 60;
  const size = 20480 * totalChunks;
  link._listDir = async () => [{ name: 'TEST.SMP', dir: false, size }];
  link._stat = async () => ({ dir: false, size });
  link._statusCall = async () => 1;
  link._readFile = async (_v, _p, onChunk) => {
    for (let i = 0; i < totalChunks; i++) await onChunk(chunk, (i + 1) * chunk.length, size);
    return size;
  };
  const b = bridge(link);
  b.onProgress((p) => { if (p.bytes >= 52 * 20480) void b.cancelPull(); });
  const res = await b.pull('internal', 'PROJECT_07');
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'cancelled');
  assert.equal(res.token, undefined);
  assert.equal(res.cleaned, true);
  assert.equal(res.cleanup.removed, true);
  assert.equal(rmdirSawBytes, 52 * 20480, 'engaged flush was awaited before cleanup');
  assert.equal(existing.size, 0, 'no unpublished temp files must remain');
  assert.equal(b.pullRoots.size, 0);
});

test('S2: cancel during automatic reconnect forbids resuming the pull', async () => {
  resetFilesystem();
  const existing = new Map();
  Filesystem.writeFile = async ({ path, data }) => { existing.set(path, Buffer.from(data || '', 'base64')); };
  Filesystem.appendFile = async ({ path, data }) => { existing.set(path, Buffer.concat([existing.get(path), Buffer.from(data || '', 'base64')])); };
  Filesystem.stat = async ({ path }) => {
    if (existing.has(path)) return { size: existing.get(path).length };
    if ([...existing.keys()].some((k) => k.startsWith(path + '/'))) return { size: 0 };
    throw new Error('ENOENT');
  };
  Filesystem.rmdir = async ({ path }) => {
    for (const k of [...existing.keys()]) if (k === path || k.startsWith(path + '/')) existing.delete(k);
  };
  let readCalls = 0;
  let connectCalls = 0;
  const link = fakeLink();
  link._listDir = async () => [{ name: 'TEST.SMP', dir: false, size: 40960 }];
  link._stat = async () => ({ dir: false, size: 40960 });
  link._statusCall = async () => 1;
  link._readFile = async (_v, _p, onChunk) => {
    readCalls += 1;
    await onChunk(Buffer.alloc(20480, 1), 20480, 40960);
    throw new Error('USB link error (partial USB frame stuck (9970 bytes, 10s))');
  };
  const b = bridge(link);
  const origDisconnect = b.disconnect.bind(b);
  b.disconnect = async () => { await origDisconnect(); };
  b.connect = async () => {
    connectCalls += 1;
    await b.cancelPull(); // user cancels while reconnect is in flight
    return { ok: true, device: 'mock' };
  };
  const res = await b.pull('internal', 'PROJECT_06');
  assert.equal(connectCalls, 1);
  assert.equal(readCalls, 1, 'must not restart reading after cancel during reconnect');
  assert.equal(b.pullAbort, true, 'cancel flag must not be reset by reconnect');
  assert.equal(res.reason, 'cancelled');
  assert.equal(res.cleaned, true);
  assert.equal(existing.size, 0);
});

test('T: probeSlot is a read-only single-slot read (no select/write/pull)', async () => {
  resetFilesystem();
  const conf = header(52000);
  conf.write('SLOT12', 0x80);
  conf.writeUInt32BE(2048, 160);
  let sideEffects = 0;
  let reads = 0;
  const link = fakeLink();
  link.readBytes = async (vol, path) => {
    reads += 1;
    assert.equal(path, 'ROLAND/SP-404MKII/PROJECT_12/PADCONF.BIN');
    return conf;
  };
  link.selectProject = () => { sideEffects += 1; throw new Error('select forbidden'); };
  link.writeFile = () => { sideEffects += 1; throw new Error('write forbidden'); };
  const b = bridge(link);
  b.pull = () => { sideEffects += 1; throw new Error('pull forbidden'); };
  const ok = await b.probeSlot(12);
  assert.equal(ok.ok, true);
  assert.equal(ok.project.index, 12);
  assert.equal(ok.project.name, 'SLOT12');
  assert.equal(ok.project.samples, 1);
  assert.equal(ok.project.bytes, 52000 + 2048);
  assert.equal(sideEffects, 0);
  const bad = await b.probeSlot(0);
  assert.equal(bad.ok, false);
  assert.equal(reads, 1, 'invalid slot must not touch the link');
  link.readBytes = async () => { throw new Error('USB link error (partial USB frame stuck)'); };
  const failed = await b.probeSlot(3);
  assert.equal(failed.ok, false);
  assert.equal(failed.project.unreadable, true);
  assert.equal(sideEffects, 0);
});

test('U: readChunk=8192 option changes only request size, still no FLAG_MULTI', async () => {
  resetFilesystem();
  const size = 31488;
  const full = Buffer.alloc(size, 0x5a);
  let pos = 0;
  const wants = [];
  const link = new api.Mk2Link('mock', {
    readChunk: 8192,
    transport: {
      write(b) {
        if (b.length >= 31 && b[0] === 0x13 && b[3] === 6 && b[19] === 0x03 && b[20] === 0x04) {
          let raw = 0n;
          for (let i = 26; i < 31; i++) raw = (raw << 7n) | BigInt(b[i] & 0x7f);
          assert.equal(raw & (1n << 33n), 0n, 'FLAG_MULTI must stay off');
          wants.push(Number(raw & 0xffffffffn));
        }
      },
      close() {},
      diagnostics() { return { counters: {} }; },
      async waitFor() {
        const len = Math.min(wants[wants.length - 1], size - pos);
        const chunk = full.subarray(pos, pos + len);
        pos += len;
        return { channel: 6, short: false, payload: frameData(1, chunk, true) };
      },
    },
  });
  link._stat = async () => ({ size, dir: false });
  link._statusCall = async () => 1;
  const out = await link._readBytes('internal', 'PADCONF.BIN', 65536);
  assert.ok(out.equals(full));
  assert.equal(Math.max(...wants), 8192);
  assert.deepEqual(wants, [8192, 8192, 8192, 6912]);
});

function padPayload(padIndex, opts = {}) {
  const b = Buffer.alloc(327, 0);
  b[0] = 0x1e;
  const bank = String.fromCharCode(65 + Math.floor(padIndex / 16));
  const num = (padIndex % 16) + 1;
  b.write(`${bank}-${num}`, 175, 'latin1');
  b.writeUInt32LE(opts.occupied === false ? 0 : 1, 0x03);
  b.writeUInt32LE(127, 0x0f);
  b.writeUInt32LE(opts.gate === false ? 0 : 1, 0x13);
  b.writeUInt32LE(opts.loop ? 1 : 0, 0x17);
  b.writeUInt32LE(opts.reverse ? 1 : 0, 0x3f);
  b.writeUInt32LE(10000, 0x43);
  b.writeUInt32LE(opts.occupied === false ? 0 : 1, 0x47);
  return b;
}
function padMsg(payload) { return { channel: 5, short: false, payload }; }

test('V: _poll rejects parameter echoes (and bad bounds), leaves them for setPadParam', async () => {
  const echoes = ['010000ffff00000000', '010100ffff00000000'].map((hex) => padMsg(Buffer.from(hex, 'hex')));
  const status = Buffer.alloc(19, 0);
  status[0] = 0x7e; status[1] = 6; status[3] = 0; status[5] = 0; status[12] = 0; // project 7, A, pad1
  const inbox = [...echoes, padMsg(status)];
  const writes = [];
  const link = fakeLink({
    write(b) { writes.push(Buffer.from(b)); },
    async waitFor(pred, what) {
      for (let i = 0; i < inbox.length; i++) if (pred(inbox[i])) return inbox.splice(i, 1)[0];
      throw new Error(`timeout: ${what}`);
    },
  });
  const poll = await link.poll();
  assert.deepEqual({ ...poll }, { project: 7, bank: 0, pad: 1, mode: 0 });
  assert.equal(inbox.length, 2, 'echoes must remain in the inbox for their requester');
  // The same echoes are returned to setGlobalParam (not consumed as status).
  const e0 = await link.setGlobalParam(0x00, 0);
  assert.equal(Buffer.from(e0).toString('hex'), '010000ffff00000000');
  const e1 = await link.setGlobalParam(0x01, 0);
  assert.equal(Buffer.from(e1).toString('hex'), '010100ffff00000000');
  assert.equal(inbox.length, 0);
  // Echo-only inbox must time out as status, never report project 1/2 bank 255.
  inbox.push(padMsg(Buffer.from('010000ffff00000000', 'hex')));
  await assert.rejects(() => link.poll(), /timeout: status poll|device link closed after a timeout/);
  // Bad bank (echo-like bounds) with 0x7e signature is rejected too.
  const bad = Buffer.from(status); bad[3] = 255;
  inbox.length = 0; inbox.push(padMsg(bad));
  const link2 = fakeLink({
    write() {},
    async waitFor(pred, what) {
      for (let i = 0; i < inbox.length; i++) if (pred(inbox[i])) return inbox.splice(i, 1)[0];
      throw new Error(`timeout: ${what}`);
    },
  });
  await assert.rejects(() => link2.poll(), /timeout: status poll/);
  assert.equal(inbox.length, 1, 'invalid status payload must stay for its true owner');
});

function padLink(status, blocks, opts = {}) {
  const link = fakeLink();
  link.connected = true;
  if (!link.t) link.t = {};
  link.t.generation = opts.generation ?? 5;
  link.poll = async () => ({ ...status });
  link.padBlock = async (idx) => {
    if (opts.blockHook) return opts.blockHook(idx);
    return blocks[idx] || padPayload(idx, { occupied: false });
  };
  link.selectPad = async (idx) => { if (opts.onSelect) opts.onSelect(idx); };
  link.fireRefreshPad = async (idx) => { if (opts.onRefresh) opts.onRefresh(idx); };
  link.setPadParam = async (pid, idx, val) => {
    if (opts.setHook) return opts.setHook(pid, idx, val);
    return Buffer.from([0x01, pid & 0xff]);
  };
  return link;
}

test('W: padState always re-reads fresh status+block, ignores stale F-1 cache, binds identity', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  const link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0),
    80: padPayload(80, { loop: false }) });
  let selects = 0;
  link.selectPad = async () => { selects += 1; };
  b.link = link;
  b.padFrame = { buf: padPayload(80), parsed: { bank: 'F', pad: 1 }, ts: Date.now() - 516000 };
  const res = await b.padState();
  assert.equal(res.ok, true);
  assert.equal(res.pad.bank, 'A');
  assert.equal(res.pad.pad, 1);
  assert.equal(res.project, 7);
  assert.equal(res.padIndex, 0);
  assert.equal(res.generation, 5);
  assert.equal(res.fresh, true);
  assert.equal(res.ageMs, 0);
  assert.equal(selects, 0, 'capture must not change the hardware selection');
  assert.equal(b.padFrame.parsed.bank, 'A');
  // Identity mismatch: block says F-1 while status selects A-1.
  link.padBlock = async () => padPayload(80);
  const bad = await b.padState();
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'identity-mismatch');
  // Closed link is reported and cache invalidated.
  b.padFrame = { buf: padPayload(0), parsed: { bank: 'A', pad: 1 }, ts: Date.now() };
  link.t.closed = true;
  const closed = await b.padState();
  assert.equal(closed.ok, false);
  assert.equal(closed.reason, 'link-inactive');
  assert.equal(b.padFrame, null);
});

test('X: padWrite refuses stale/moved/empty/closed targets and reports failures truthfully', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  let writes = [];
  let status = { project: 7, bank: 0, pad: 1, mode: 0 };
  let blocks = { 0: padPayload(0), 1: padPayload(1, { occupied: false }), 80: padPayload(80) };
  const baseOpts = {
    onSelect: () => {}, onRefresh: () => {},
    setHook: (pid, idx, val) => { writes.push([pid, idx, val]); return Buffer.from([1, pid & 0xff]); },
  };
  const link = padLink(status, blocks, baseOpts);
  b.link = link;
  b.linkGeneration = 2;
  // Wrong USB generation -> stale-capture, zero writes.
  const staleGen = await b.padWrite({ padIndex: 0, expectedProject: 7, expectedGeneration: 4, expectedLinkGeneration: 2, requireSelected: true, loop: true });
  assert.equal(staleGen.reason, 'stale-capture');
  assert.equal(writes.length, 0);
  // Selection moved to A-1 but captured target was F-1.
  const moved = await b.padWrite({ padIndex: 80, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true });
  assert.equal(moved.reason, 'selection-moved');
  assert.equal(writes.length, 0);
  // Project mismatch.
  const wrongProject = await b.padWrite({ padIndex: 0, expectedProject: 6, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true });
  assert.equal(wrongProject.reason, 'project-mismatch');
  assert.equal(writes.length, 0);
  // Empty target pad refused.
  const empty = await b.padWrite({ padIndex: 1, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, loop: true });
  assert.equal(empty.reason, 'empty-pad');
  assert.equal(empty.occupied, false);
  assert.equal(writes.length, 0);
  // Successful write: pre-read, one param echo, readback state, refresh.
  let blockCalls = 0;
  link.padBlock = async (idx) => {
    if (idx === 1) return padPayload(1, { occupied: false });
    blockCalls += 1;
    return padPayload(0, { loop: blockCalls > 1, gate: true });
  };
  b.padWriteLog.length = 0;
  const ok = await b.padWrite({ padIndex: 0, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true, gate: true });
  assert.equal(ok.ok, true);
  assert.deepEqual([...ok.applied], ['gate', 'loop']);
  assert.equal(ok.state.loop, true);
  assert.equal(ok.linkClosedAfter, false);
  assert.deepEqual(writes, [[0x6a, 0, 1], [0x6b, 0, 1]]);
  assert.ok(b.padWriteLog.some((e) => e.op === 'setPadParam' && e.ok && e.generation === 5 && e.target === 0));
  // setPadParam failure: failed command is NOT counted applied; first error kept.
  const b2 = new api.Mk2AndroidBridge();
  const link2 = padLink(status, blocks, {
    ...baseOpts,
    setHook: (pid, idx, val) => {
      writes.push([pid, idx, val]);
      if (pid === 0x6b) { link2.closed = true; throw new Error('timeout: param echo'); }
      return Buffer.from([1, pid & 0xff]);
    },
  });
  b2.link = link2;
  b2.linkGeneration = 2;
  writes = [];
  const failed = await b2.padWrite({ padIndex: 0, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true, gate: true });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'write-failed');
  assert.deepEqual([...failed.applied], ['gate'], 'failed loop command must not be reported applied');
  assert.equal(failed.failed.label, 'loop');
  assert.equal(failed.failed.echo, null);
  assert.equal(failed.linkClosedAfter, true);
  assert.equal(failed.state, null);
  assert.equal(b2.lastFailedSession.op, 'padWrite');
  assert.equal(b2.lastFailedSession.message, 'timeout: param echo');
  const failRec = b2.padWriteLog.find((e) => e.op === 'setPadParam' && e.ok === false);
  assert.equal(failRec.generation, 5);
  assert.equal(failRec.target, 0);
  assert.equal(failRec.value, 1);
  assert.equal(failRec.echo, undefined);
  // Link closes AFTER readback: return BOTH readback state and closed link fact.
  const b3 = new api.Mk2AndroidBridge();
  const link3 = padLink(status, blocks, {
    ...baseOpts,
    onRefresh: () => { link3.t.closed = true; },
  });
  link3.padBlock = async () => padPayload(0, { loop: true });
  b3.link = link3;
  b3.linkGeneration = 2;
  const closedAfter = await b3.padWrite({ padIndex: 0, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true });
  assert.equal(closedAfter.ok, true);
  assert.equal(closedAfter.state.loop, true);
  assert.equal(closedAfter.linkClosedAfter, true);
  assert.deepEqual([...closedAfter.applied], ['loop']);
  // Closed link refuses before any command.
  const b4 = new api.Mk2AndroidBridge();
  const link4 = padLink(status, blocks, baseOpts);
  link4.t.closed = true;
  b4.link = link4;
  writes = [];
  const closed = await b4.padWrite({ padIndex: 0, loop: true });
  assert.equal(closed.reason, 'link-closed');
  assert.equal(writes.length, 0);
});

test('Y: readback failure after commands is not reported as success', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  let blockCalls = 0;
  const link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, {}, {
    blockHook: () => {
      blockCalls += 1;
      if (blockCalls === 1) return padPayload(0);
      throw new Error('USB link error (closed during readback)');
    },
  });
  b.link = link;
  b.linkGeneration = 2;
  const res = await b.padWrite({ padIndex: 0, expectedProject: 7, expectedGeneration: 5, expectedLinkGeneration: 2, requireSelected: true, loop: true });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'readback-failed');
  assert.deepEqual([...res.applied], ['loop']);
  assert.equal(res.state, null);
  assert.match(res.message, /closed during readback/);
  assert.equal(b.lastFailedSession.op, 'padWrite');
});

test('Z: reconnect / missing or late linkGeneration refuses capture before any pad command', async () => {
  resetFilesystem();
  const b = new api.Mk2AndroidBridge();
  let writes = [];
  const opts = {
    generation: 1,
    onSelect: () => {}, onRefresh: () => {},
    setHook: (pid, idx, val) => { writes.push([pid, idx, val]); return Buffer.from([1, pid & 0xff]); },
  };
  // Capture on the first link (transport gen 1, bridge linkGeneration 3).
  b.link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0) }, opts);
  b.linkGeneration = 3;
  const captured = await b.padState();
  assert.equal(captured.ok, true);
  assert.equal(captured.generation, 1);
  assert.equal(captured.linkGeneration, 3);
  const freshForm = {
    padIndex: 0, expectedProject: 7, expectedGeneration: captured.generation,
    expectedLinkGeneration: captured.linkGeneration, requireSelected: true, reverse: true,
  };
  // Unplug + reconnect: the USB transport counter restarts at 1, the bridge
  // connection counter moves from 3 to 5. Same project, same pad, occupied.
  b.linkGeneration = 5;
  b.link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0) }, opts);
  b.padWriteLog.length = 0;
  const stale = await b.padWrite(freshForm);
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale-capture');
  assert.equal(stale.linkGeneration, 5);
  assert.equal(writes.length, 0, 'old capture must not emit setPadParam after reconnect');
  const staleLog = b.padWriteLog.find((e) => e.op === 'refuse' && e.reason === 'stale-capture');
  assert.equal(staleLog.expectedLinkGeneration, 3);
  assert.equal(staleLog.linkGeneration, 5);
  // Old form without expectedLinkGeneration: missing identity is refused too.
  const legacy = { ...freshForm };
  delete legacy.expectedLinkGeneration;
  const missing = await b.padWrite(legacy);
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'stale-capture');
  assert.equal(writes.length, 0);
  // New capture on the new link is accepted and writes once.
  const recaptured = await b.padState();
  assert.equal(recaptured.linkGeneration, 5);
  const ok = await b.padWrite({ ...freshForm, expectedLinkGeneration: recaptured.linkGeneration });
  assert.equal(ok.ok, true);
  assert.equal(ok.linkGeneration, 5);
  assert.deepEqual([...ok.applied], ['direction']);
  assert.equal(writes.length, 1);

  // Link replaced while the pre-read is awaiting: refused before any command.
  const b2 = new api.Mk2AndroidBridge();
  writes = [];
  const first = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0) }, opts);
  b2.link = first;
  b2.linkGeneration = 3;
  await b2.padState();
  first.padBlock = async (idx) => {
    // Simulate reconnect during the awaited read.
    b2.linkGeneration = 5;
    b2.link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0) }, opts);
    return padPayload(idx);
  };
  b2.padWriteLog.length = 0;
  const late = await b2.padWrite(freshForm);
  assert.equal(late.ok, false);
  assert.equal(late.reason, 'stale-capture');
  assert.match(late.message, /during write/);
  assert.equal(writes.length, 0, 'late link change must not emit setPadParam');
  const lateLog = b2.padWriteLog.find((e) => e.op === 'refuse' && e.phase === 'after-pre-read');
  assert.equal(lateLog.expectedLinkGeneration, 3);
  assert.equal(lateLog.currentLinkGeneration, 5);

  // LIVE-style write (no capture identity) keeps working within one link.
  const b3 = new api.Mk2AndroidBridge();
  writes = [];
  b3.link = padLink({ project: 7, bank: 0, pad: 1, mode: 0 }, { 0: padPayload(0) }, opts);
  b3.linkGeneration = 2;
  const live = await b3.padWrite({ padIndex: 0, expectedProject: 7, loop: true });
  assert.equal(live.ok, true);
  assert.equal(writes.length, 1);
});

(async () => {
  api = makeContext();
  let failed = 0;
  for (const t of tests) {
    try {
      resetFilesystem();
      await t.fn();
      console.log(`ok - ${t.name}`);
    } catch (err) {
      failed += 1;
      console.error(`not ok - ${t.name}`);
      console.error(err);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  if (failed) process.exitCode = 1;
})();
