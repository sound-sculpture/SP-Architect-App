// Generated from desktop/mk2-link.js for the Android WebView transport.
import { Buffer } from 'buffer';
const process = { platform: 'android' };
const virtualFiles = new Map();
const fs = {
  openSync(path) { virtualFiles.set(path, []); return path; },
  writeSync(fd, data, offset, length) {
    const chunks = virtualFiles.get(fd) || [];
    chunks.push(Buffer.from(data.subarray(offset || 0, (offset || 0) + (length || data.length))));
    virtualFiles.set(fd, chunks);
    return length || data.length;
  },
  closeSync() {},
  mkdirSync() {},
  statSync(path) {
    const chunks = virtualFiles.get(path) || [];
    const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    return { size, isFile() { return true; }, isDirectory() { return false; } };
  },
};
const path = { join: (...parts) => parts.join('/') };

// SP Architect — SP-404 MK2 remote link.
//
// Part of SP Architect, licensed under GNU GPL v3.0 or later (see LICENSE).
// The SP-404 MK2 serial protocol and file API are based on SparkyMK2 by
// TuscanPL (GPL-3.0-or-later, https://github.com/TuscanPL/SparkyMK2):
// see NOTICE. Modifications for SP Architect: read-only browsing, streaming
// pull, backups, pattern and screen helpers, and Android/Windows integration.
//
// The MK2 does not expose mass storage. It speaks a small POSIX-like file API
// over a CDC-ACM serial link (USB 0582:02E7, 921600 8N1), on channel 6 of a
// 12/16-byte framed protocol.


const KIND_SHORT = 0x12;
const KIND_LONG = 0x13;
const HOST = 0x60;
const DEVICE = 0xe0;
const CH_CONTROL = 0x05;
const CH_FILE = 0x06;

// The device volume is mounted at `/SP404REMOTE/` and its root is
// `/SP404REMOTE//`, so a path inside it starts with three slashes.
const VOLUME = '/SP404REMOTE//';
const CARD_PREFIX = 'SD:';

const CHUNK = 0x5000;
// v9 hardware evidence (18 Dec): a multi-chunk read request on Android USB
// returned a 31,520 / 52,000 byte prefix on several projects (exactly one
// 20,480-byte CHUNK missing) while native RX had received every byte. Keep
// each request bounded to one CHUNK without FLAG_MULTI; sequential reads are
// slower but every frame is checked against its announced length.
const BULK_READ = CHUNK;
const FLAG_MULTI = 0x20;
// Marks the last write chunk of a batch, which is when the device answers.
const FLAG_LAST = 0x40;

const HEAD = [0xf0, 0x41, 0x7a];
const END = 0xf7;
const CMD_REQUEST = 0x03;
const CMD_STATUS = 0x7a;
const CMD_DATA = 0x02;

const Op = {
  Open: 0x00,
  Close: 0x03,
  Read: 0x04,
  Write: 0x06,
  Seek: 0x07,
  Mkdir: 0x09,
  Unlink: 0x0a,
  Rmdir: 0x0b,
  OpenDir: 0x0c,
  CloseDir: 0x0d,
  ReadDir: 0x0e,
  Stat: 0x12,
  FStat: 0x13,
  Rename: 0x17,
  FreeKb: 0x18,
};

// ---------------------------------------------------------------- framing

function encodeShort(channel, payload) {
  const out = Buffer.alloc(12);
  out[0] = KIND_SHORT;
  out[1] = HOST;
  out[2] = DEVICE;
  out[3] = channel;
  Buffer.from(payload).copy(out, 4);
  out[11] = payload.length;
  return out;
}

function encodeLong(channel, payload) {
  const body = Buffer.from(payload);
  const out = Buffer.alloc(16 + body.length);
  out[0] = KIND_LONG;
  out[1] = HOST;
  out[2] = DEVICE;
  out[3] = channel;
  out.writeUInt32LE(body.length, 12);
  body.copy(out, 16);
  return out;
}

class Decoder {
  constructor() {
    this.buf = Buffer.alloc(0);
  }

  push(bytes) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, bytes]) : Buffer.from(bytes);
  }

  next() {
    for (;;) {
      if (this.buf.length < 1) return null;
      const kind = this.buf[0];
      let total;
      if (kind === KIND_SHORT) {
        total = 12;
      } else if (kind === KIND_LONG) {
        if (this.buf.length < 16) return null;
        const len = this.buf.readUInt32LE(12);
        if (len > 1 << 24) {
          this.buf = this.buf.subarray(1);
          continue;
        }
        total = 16 + len;
      } else {
        this.buf = this.buf.subarray(1);
        continue;
      }
      if (this.buf.length < total) return null;
      const frame = this.buf.subarray(0, total);
      this.buf = this.buf.subarray(total);
      const short = kind === KIND_SHORT;
      const payload = short
        ? frame.subarray(4, 4 + Math.min(frame[11], 7))
        : frame.subarray(16);
      return { channel: frame[3], short, payload };
    }
  }

  partialInfo() {
    const present = this.buf.length;
    if (!present) return null;
    const kind = this.buf[0];
    if (kind === KIND_SHORT) {
      return { kind: 'short', channel: this.buf[3] ?? null, frameTotal: 12, present, missing: Math.max(0, 12 - present) };
    }
    if (kind === KIND_LONG) {
      if (present < 16) {
        return { kind: 'long', channel: this.buf[3] ?? null, declared: null, frameTotal: null, present, missing: null, headerHex: this.buf.subarray(0, Math.min(present, 16)).toString('hex') };
      }
      const declared = this.buf.readUInt32LE(12);
      const frameTotal = 16 + declared;
      return {
        kind: 'long', channel: this.buf[3] ?? null, declared,
        frameTotal, present, missing: Math.max(0, frameTotal - present),
        headerHex: this.buf.subarray(0, 16).toString('hex'),
        headHex: this.buf.subarray(0, Math.min(present, 32)).toString('hex'),
      };
    }
    return { kind: 'unknown', byte: kind, present };
  }
}

// ---------------------------------------------------------------- septets

function septets(value) {
  const raw = BigInt.asUintN(64, BigInt(value)) & 0x7ffffffffn;
  const out = Buffer.alloc(5);
  for (let i = 0; i < 5; i++) out[i] = Number((raw >> BigInt(7 * (4 - i))) & 0x7fn);
  return out;
}

function decodeSeptets(buf, off) {
  let raw = 0n;
  for (let i = 0; i < 5; i++) raw = (raw << 7n) | BigInt(buf[off + i] & 0x7f);
  return {
    i32: Number(BigInt.asIntN(32, raw)),
    u32: Number(raw & 0xffffffffn),
    last: ((raw >> 32n) & 0x4n) !== 0n,
  };
}

// ---------------------------------------------------------------- requests

function remotePath(volume, path) {
  const rel = String(path || '').replace(/^[/\\]+/, '');
  if (volume === 'card') return '/' + rel;
  // The internal volume root is `/SP404REMOTE///` (three slashes). Listing
  // `/SP404REMOTE//` (two slashes) silently returns the SD card root instead,
  // so the empty relative path must keep the trailing slash.
  return `${VOLUME}/${rel}`;
}

function request(op, first, second, tail) {
  return Buffer.concat([
    Buffer.from(HEAD),
    Buffer.from([CMD_REQUEST, op]),
    first,
    second,
    tail || Buffer.alloc(0),
    Buffer.from([END]),
  ]);
}

function pathRequest(volume, op, path, first) {
  const bytes = Buffer.concat([Buffer.from(remotePath(volume, path), 'latin1'), Buffer.from([0])]);
  return request(op, septets(first || 0), septets(bytes.length), bytes);
}

function controlShort(payload) {
  return encodeShort(CH_CONTROL, payload);
}

function handleRequest(op, handle, arg) {
  return request(op, septets(handle), arg, Buffer.from([0]));
}

function parseReply(payload) {
  const buf = Buffer.from(payload);
  if (buf.length < 15 || buf[0] !== 0xf0 || buf[1] !== 0x41 || buf[2] !== 0x7a) {
    throw new Error('unexpected reply shape');
  }
  const body = buf.subarray(3, buf.length - 1);
  const first = decodeSeptets(body, 1);
  const second = decodeSeptets(body, 6);
  if (body[0] === CMD_STATUS) return { kind: 'status', result: first.i32, extra: second.i32 };
  if (body[0] === CMD_DATA) {
    const available = body.length - 11;
    if (second.u32 < 0 || second.u32 > available) {
      const err = new Error(`truncated data frame: announced ${second.u32}, actual ${Math.max(0, available)}`);
      err.stage = 'frame';
      err.announced = second.u32;
      err.actual = Math.max(0, available);
      throw err;
    }
    return {
      kind: 'data',
      handle: first.i32,
      last: second.last,
      data: body.subarray(11, 11 + second.u32),
    };
  }
  throw new Error(`unexpected command 0x${body[0].toString(16)}`);
}

/**
 * Real status-poll reply: long control frame whose payload starts with 0x7E
 * (documented by the WebUSB spike) and has the status layout read by _poll().
 * Parameter echoes (01 paramId 00 target value, 9 bytes) and pad blocks (1E…)
 * must never be parsed as a status, and are left in the inbox for their owner.
 */
function isMk2StatusPayload(p) {
  if (!p || p.length < 13) return false;
  if (p[0] !== 0x7e) return false;
  const project = p[1], bank = p[3], pad = p[5], mode = p[12];
  if (!(project >= 0 && project <= 15)) return false;
  if (!(bank >= 0 && bank <= 9)) return false;
  if (!(pad >= 0 && pad <= 15)) return false;
  if (!(mode >= 0 && mode <= 15)) return false;
  return true;
}

// ---------------------------------------------------------------- transport


function bytesToBase64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }
function base64ToBytes(text) { const bin = atob(text || ''); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }

class AndroidTransport {
  constructor(device, plugin) {
    this.device = device; this.plugin = plugin; this.decoder = new Decoder();
    this.inbox = []; this.rawHandler = null; this.closed = true; this.error = null;
    this.partialSince = 0; this.timer = null; this.dataHandle = null; this.disHandle = null;
    this.errorHandle = null;
    this.generation = 0;
    this.counters = { rxBytes: 0, rxEvents: 0, partialTimeouts: 0, writeErrors: 0, errors: 0, eventGaps: 0, inboxDrops: 0 };
    this.expectedSeq = 0;
    this.lastActivity = 0;
    this.pendingWrites = Promise.resolve();
    this.pendingWrite = 0;
    this.log = [];
    this.frameLog = [];
  }
  _log(line) {
    const entry = `${new Date().toISOString()} ${line}`;
    this.log.push(entry);
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    try { console.info('[SPAMk2]', entry); } catch (e) { /* ignore */ }
  }
  async open() {
    if (!this.plugin) throw new Error('USB plugin unavailable');
    // Cancel / replace any previous open attempt cleanly.
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try { this.dataHandle?.remove(); } catch (e) {}
    try { this.errorHandle?.remove(); } catch (e) {}
    try { this.disHandle?.remove(); } catch (e) {}
    this.dataHandle = this.errorHandle = this.disHandle = null;
    this.decoder = new Decoder();
    this.inbox = [];
    this.closed = false;
    this.error = null;
    this.partialSince = 0;
    this.lastActivity = 0;
    this.expectedSeq = 0;
    this.generation += 1;
    const generation = this.generation;
    const stale = () => this.closed || generation !== this.generation;
    try {
      this.dataHandle = await this.plugin.addListener('data', (event) => {
        if (stale()) return;
        if (typeof event.seq === 'number') {
          if (event.seq !== this.expectedSeq) {
            this.counters.eventGaps += 1;
            this.counters.errors += 1;
            this.error = `data event gap (expected ${this.expectedSeq}, got ${event.seq})`;
            this.closed = true;
            this._log(this.error);
            return;
          }
          this.expectedSeq = event.seq + 1;
        }
        const bytes = base64ToBytes(event.base64);
        this.counters.rxBytes += bytes.length;
        this.counters.rxEvents += 1;
        this.lastActivity = Date.now();
        this.partialSince = this.decoder.buf.length ? this.partialSince : 0;
        this.decoder.push(bytes); this.drain();
      });
      this.errorHandle = await this.plugin.addListener('error', (event) => {
        if (stale()) return;
        this.counters.errors += 1;
        this.error = String(event?.message || 'USB read error');
        this.closed = true;
        this._log(`native read error: ${this.error}`);
      });
      this.disHandle = await this.plugin.addListener('disconnected', () => {
        if (stale()) return;
        this.counters.errors += 1;
        this.error = 'disconnected';
        this.closed = true;
        this._log('USB device disconnected');
      });
      this._log(`opening ${this.device}`);
      await this.plugin.open({ deviceId: this.device });
      if (stale()) throw new Error('USB open cancelled');
      this._log('USB link open');
      this.timer = setInterval(() => this.checkPartial(), 2000);
    } catch (err) {
      this.closed = true;
      this.error = this.error || String(err?.message || err);
      try { this.dataHandle?.remove(); } catch (e) {}
      try { this.errorHandle?.remove(); } catch (e) {}
      try { this.disHandle?.remove(); } catch (e) {}
      this.dataHandle = this.errorHandle = this.disHandle = null;
      try { await this.plugin.close?.(); } catch (e) {}
      throw err;
    }
  }
  async waitReady() {
    if (this.error) throw new Error(`USB link error (${this.error})`);
    if (this.closed) throw new Error('USB link closed');
    return true;
  }
  drain() {
    for (;;) { const msg = this.decoder.next(); if (!msg) return;
      if (this.decoder.buf.length) this.partialSince = this.partialSince || Date.now();
      if (this.rawHandler) { try { this.rawHandler(msg); } catch (e) {} }
      this.inbox.push(msg);
      if (this.inbox.length > 512) {
        const dropped = this.inbox.length - 512;
        this.counters.inboxDrops += dropped;
        this._log(`inbox overflow: dropping ${dropped} frames`);
        this.inbox.splice(0, dropped);
      }
    }
  }
  checkPartial() {
    if (!this.decoder.buf.length) { this.partialSince = 0; return; }
    if (!this.partialSince) { this.partialSince = Date.now(); return; }
    const age = Date.now() - this.partialSince;
    // Never discard a half frame silently: that shifts the whole stream and
    // turns into "read stalled" / "timeout: read" several files later.
    // A real stall is reported and the bridge reconnects instead.
    if (age > 10000 && !this.closed) {
      this.counters.partialTimeouts += 1;
      const info = this.decoder.partialInfo();
      const detail = info
        ? `${info.kind} channel=${info.channel ?? '?'} declared=${info.declared ?? '?'} frameTotal=${info.frameTotal ?? '?'} present=${info.present} missing=${info.missing ?? '?'}`
        : 'no data';
      this.error = `partial USB frame stuck (${this.decoder.buf.length} bytes, ${Math.round(age / 1000)}s; ${detail})`;
      this.closed = true;
      const entry = {
        at: new Date().toISOString(),
        ageMs: age,
        lastActivityMs: this.lastActivity ? Date.now() - this.lastActivity : null,
        expectedSeq: this.expectedSeq,
        partial: info,
      };
      this.frameLog.push(entry);
      if (this.frameLog.length > 40) this.frameLog.shift();
      this._log(this.error);
    }
  }
  diagnostics() {
    const partial = this.decoder.partialInfo();
    return {
      device: this.device,
      generation: this.generation,
      closed: this.closed,
      error: this.error,
      partialBytes: this.decoder.buf.length,
      partialAgeMs: this.partialSince ? Date.now() - this.partialSince : 0,
      partialInfo: partial,
      lastActivityMs: this.lastActivity ? Date.now() - this.lastActivity : null,
      expectedSeq: this.expectedSeq,
      pendingWrites: this.pendingWrite,
      counters: { ...this.counters },
      frameLog: this.frameLog.slice(-40),
      log: this.log.slice(-120),
    };
  }
  write(bytes) {
    if (this.closed) throw new Error('USB link closed');
    if (this.error) throw new Error(`USB link error (${this.error})`);
    const payload = bytesToBase64(Buffer.from(bytes));
    const generation = this.generation;
    this.pendingWrite += 1;
    this.pendingWrites = this.pendingWrites.then(async () => {
      try {
        await this.plugin.write({ base64: payload });
      } catch (e) {
        if (generation === this.generation) {
          this.counters.writeErrors += 1;
          this.error = `write error: ${String(e?.message || e)}`;
          this.closed = true;
          this._log(this.error);
        }
        throw e;
      } finally {
        if (generation === this.generation) this.pendingWrite = Math.max(0, this.pendingWrite - 1);
      }
    }).catch(() => { /* error is surfaced through this.error */ });
  }
  async close() {
    if (!this.closed) this._log('closing USB link');
    this.closed = true;
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try { this.dataHandle?.remove(); } catch (e) {}
    try { this.errorHandle?.remove(); } catch (e) {}
    try { this.disHandle?.remove(); } catch (e) {}
    this.dataHandle = this.errorHandle = this.disHandle = null;
    try { await this.pendingWrites; } catch (e) {}
    try { await this.plugin?.close?.(); } catch (e) {}
  }
  async waitFor(predicate, what, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || 45000);
    for (;;) {
      for (let i = 0; i < this.inbox.length; i++) if (predicate(this.inbox[i])) return this.inbox.splice(i, 1)[0];
      if (this.error) throw new Error(`USB link error (${this.error})`);
      if (this.closed) throw new Error('USB link closed');
      if (Date.now() > deadline) { this.inbox.length = 0; throw new Error(`timeout: ${what}`); }
      await new Promise((r) => setTimeout(r, 2));
    }
  }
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

const MK2_MAX_SAMPLE_BYTES = 512 * 1024 * 1024;
const MK2_BANK_IDS = 'ABCDEFGHIJ';

/**
 * Shared PADCONF metadata parser: same layout as the app importer.
 *   52000 bytes: header 0xA0, project name at 0x80, 160 x 172 records
 *   31488 bytes: header 0x80, no project name, 160 x 172 records
 * Returns null when the file is not a valid RFPD / 160-pad file.
 */
function parseMk2PadconfCatalog(conf) {
  if (!conf) return null;
  if (conf.length !== 52000 && conf.length !== 31488) return null;
  if (conf.length < 0x80 || conf.toString('latin1', 0, 4) !== 'RFPD') return null;
  if (conf.readUInt32BE(4) !== 160) return null;
  const headerSize = conf.length === 52000 ? 0xa0 : 0x80;
  const metaStart = headerSize;
  const nameStart = metaStart + 160 * 172;
  if (nameStart + 160 * 24 > conf.length) return null;
  const name = headerSize >= 0xa0
    ? conf.subarray(0x80, 0xa0).toString('latin1').replace(/\0.*$/, '').replace(/\s+$/, '').trim()
    : '';
  const records = [];
  let samples = 0;
  let bytes = conf.length;
  let suspect = false;
  for (let i = 0; i < 160; i++) {
    const rec = metaStart + i * 172;
    if (rec + 172 > nameStart) { suspect = true; break; }
    const size = conf.readUInt32BE(rec);
    if (size <= 0) continue;
    const padIndex = i;
    if (size > MK2_MAX_SAMPLE_BYTES) {
      // Impossible declared size: flag the project, never turn it into GBs.
      suspect = true;
      records.push({ index: padIndex, size, invalid: true });
      continue;
    }
    samples += 1;
    bytes += size;
    records.push({ index: padIndex, size });
  }
  return { headerSize, name, samples, bytes, records, suspect };
}

class Mk2Link {
  constructor(device, options = {}) {
    this.device = device;
    // Optional timing logger (main process writes it to a file): used to find
    // why LIVE edits and bank changes feel slower than the 20 November build.
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.t = options.transport || new Transport(device);
    this.readOnly = !!options.readOnly;
    this.t.onWarn = (line) => this.log(`${new Date().toISOString()} ${line}`);
    // The protocol has no request id: replies are matched by order alone, so
    // every call must be serialised. Without this, a free-space probe running
    // next to a directory listing returned an empty folder.
    this._queue = Promise.resolve();
    this.connected = false;
    this.closed = false;
    this.dead = false;
    this.lastFailure = null;
    this._station = 0;
    this.readTrace = [];
    this.listTrace = [];
    // One bounded chunk per read request, never FLAG_MULTI. Instrumentation
    // and tests may lower readChunk (e.g. 8192) without touching the transport.
    const requestedChunk = Number(options.readChunk);
    this.readChunk = Number.isFinite(requestedChunk) && requestedChunk > 0
      ? Math.min(Math.floor(requestedChunk), CHUNK)
      : CHUNK;
  }

  _traceRead(entry) {
    this.readTrace.push({ at: new Date().toISOString(), generation: this.t?.generation ?? null, ...entry });
    if (this.readTrace.length > 160) this.readTrace.splice(0, this.readTrace.length - 160);
  }

  _traceList(entry) {
    this.listTrace.push({ at: new Date().toISOString(), generation: this.t?.generation ?? null, ...entry });
    if (this.listTrace.length > 80) this.listTrace.splice(0, this.listTrace.length - 80);
  }

  snapshotCounters() {
    try { return { transport: this.t.diagnostics?.() ?? null }; } catch { return { transport: null }; }
  }

  _assertWritable() {
    if (this.readOnly) {
      throw new Error('Read-only preview: writing to the SP-404MKII is disabled until backup/restore is validated.');
    }
  }

  _enqueue(fn) {
    const run = this._queue.then(async () => {
      if (this.dead) throw new Error('device link closed after a timeout: reconnect');
      if (this.closed) throw new Error('device link closed: reconnect');
      const station = ++this._station;
      try {
        return await fn();
      } catch (err) {
        // Preserve the FIRST failure and its stage before any reset/close so
        // the diagnostic export can name the operation, slot and counters.
        try {
          if (!this.lastFailure && err?.optional !== true && err?.malformedList !== true) {
            this.lastFailure = {
              at: new Date().toISOString(),
              station,
              stage: err?.stage || 'operation',
              what: err?.what || null,
              message: String(err?.message || err),
              code: err?.deviceCode ?? null,
              errno: err?.errno ?? null,
              counters: this.snapshotCounters(),
            };
          }
        } catch { /* never mask the original error */ }
        // The protocol has no request id: a command that timed out leaves its
        // reply in flight, and the next command would read the previous
        // answer (the whole stream shifts by one — this is what turned a slow
        // card read into "timeout: status poll" and into stuck erases).
        // Closing the link is the only deterministic resynchronisation; the
        // app reconnects on the next connect/follow tick.
        if (/^timeout:/i.test(String((err && err.message) || ''))) {
          this.dead = true;
          this.log(`${new Date().toISOString()} link reset after ${err.message}`);
          // Best effort: close the edit bracket and leave the import session so
          // the unit is not left waiting for file data.
          try {
            this.t.write(controlShort([0xfc, 0x00, 0x00]));
            this.t.write(controlShort([0x9d]));
          } catch {
            /* ignore */
          }
          try { this.close(); } catch { /* ignore */ }
        }
        throw err;
      }
    });
    this._queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  setRawHandler(fn) {
    this.t.rawHandler = fn || null;
  }

  async connect() {
    this.closed = false;
    this.dead = false;
    this.lastFailure = null;
    try {
      // Await the native open and readiness: `t.open()` resolves only when
      // the USB interfaces are claimed, so no command may be written before.
      await this.t.open();
      await this.t.waitReady();
      if (this.t.closed) throw new Error('USB link closed during open');
      await new Promise((r) => setTimeout(r, 350));
      if (this.t.closed) throw new Error('USB link closed during open');
      // A previous session may have left the unit inside an import/edit bracket
      // (a failed send does exactly that). `FC` closes the bracket and `9D`
      // leaves the import session, after which the unit answers status polls
      // again. No reply is awaited here: older firmware ignores both.
      try {
        this.t.write(controlShort([0xfc, 0x00, 0x00]));
        this.t.write(controlShort([0x9d]));
      } catch (err) {
        if (this.t.error || this.t.closed) throw err;
      }
      await new Promise((r) => setTimeout(r, 150));
      if (this.t.closed) throw new Error('USB link closed during open');
      const status = await this.poll();
      this.connected = true;
      return status;
    } catch (err) {
      this.connected = false;
      this.closed = true;
      try { await this.t.close?.(); } catch { /* ignore */ }
      throw err;
    }
  }

  close() {
    this.connected = false;
    this.closed = true;
    // On the desktop Windows build `9D` leaves the remote/app screen. The
    // Android transport only reads; closing releases the listeners.
    if (process.platform === 'win32') {
      try {
        this.t.write(encodeShort(CH_CONTROL, Buffer.from([0x9d])));
      } catch {
        /* ignore */
      }
    }
    try { return this.t.close(); } catch { return undefined; }
  }

  async control(payload, what, timeout) {
    return this._enqueue(() => this._control(payload, what, timeout));
  }

  async _control(payload, what, timeout, matcher) {
    this.t.write(encodeShort(CH_CONTROL, payload));
    const msg = await this._awaitReply(
      (m) => m.channel === CH_CONTROL && !m.short && (!matcher || matcher(m.payload)),
      what,
      timeout
    );
    return Buffer.from(msg.payload);
  }

  /**
   * Wait for a reply, but abort as soon as the unit reports an error
   * (`32 code:i32`, unsolicited, on the control channel). Without this a
   * refusal is indistinguishable from a device that went silent, and the UI
   * waited the full timeout on "Erasing…".
   */
  async _awaitReply(predicate, what, timeout) {
    const msg = await this.t.waitFor(
      (m) => {
        if (m.channel === CH_CONTROL && m.payload[0] === 0x32) return true;
        return predicate(m);
      },
      what,
      timeout
    );
    if (msg.channel === CH_CONTROL && msg.payload[0] === 0x32) {
      const code = msg.payload.length >= 5 ? msg.payload.readInt32LE(1) : -1;
      const err = new Error(`device error ${code} (${what})`);
      err.deviceCode = code;
      throw err;
    }
    return msg;
  }

  async fileCall(payload, what, timeout) {
    return this._enqueue(() => this._fileCall(payload, what, timeout));
  }

  async _fileCall(payload, what, timeout) {
    const started = Date.now();
    const report = () => {
      const ms = Date.now() - started;
      if (ms >= 50) {
        this.log(`${new Date().toISOString()} ${what} ${ms}ms`);
        // Remember the last operation that held the USB queue for a while:
        // the follow loop is starved by those, not by its own 3 ms poll.
        if (ms >= 750) this.lastSlowOp = { what, ms, at: Date.now() };
      }
    };
    try {
      return await this._fileCallInner(payload, what, timeout);
    } finally {
      report();
    }
  }

  async _fileCallInner(payload, what, timeout) {
    // No automatic retry: resending after a timeout is exactly what shifted the
    // reply stream by one. The deadline is long enough (45 s by default) for
    // the machine's first slow storage read; a real timeout now closes the
    // link instead of replaying a command whose answer may still arrive.
    this.t.write(encodeLong(CH_FILE, payload));
    const msg = await this._awaitReply((m) => m.channel === CH_FILE && !m.short, what, timeout);
    return parseReply(msg.payload);
  }

  async statusCall(payload, what, timeout) {
    return this._enqueue(() => this._statusCall(payload, what, timeout));
  }

  async _statusCall(payload, what, timeout) {
    const r = await this._fileCall(payload, what, timeout);
    if (r.kind !== 'status') {
      const err = new Error(`${what}: unexpected reply`);
      err.stage = what;
      throw err;
    }
    if (r.result === -1) {
      const err = new Error(`${what}: refused (${r.extra})`);
      err.errno = r.extra;
      err.stage = what;
      throw err;
    }
    return r.result;
  }

  /** Short control command whose reply is a short message (B8 → 38). */
  async _shortControl(payload, what, timeout) {
    this.t.write(encodeShort(CH_CONTROL, payload));
    const msg = await this.t.waitFor(
      (m) => m.channel === CH_CONTROL && m.short,
      what,
      timeout
    );
    return Buffer.from(msg.payload);
  }

  async renderBounce(index, destPath, durationMs, onProgress) {
    const ptn = Math.max(0, Math.min(159, Number(index) - 1));
    return this._enqueue(() => this._renderToFile(ptn, 1003, destPath, durationMs, onProgress));
  }

  /** Pads a pattern plays, from the long `37 …` reply to B7. */
  async patternPads(index) {
    return this._enqueue(() => this._patternPadsRaw(Math.max(0, Math.min(159, Number(index) - 1))));
  }

  async _patternPadsRaw(ptn) {
    this.t.inbox.length = 0;
    this.t.write(
      encodeShort(CH_CONTROL, Buffer.from([0xb7, ptn & 0xff, (ptn >> 8) & 0xff]))
    );
    const msg = await this.t.waitFor(
      (m) => m.channel === CH_CONTROL && !m.short && Buffer.from(m.payload)[0] === 0x37,
      'pattern pads',
      4000
    );
    const p = Buffer.from(msg.payload);
    const nbytes = p[3] || 0;
    const bitmap = p.subarray(4, 4 + nbytes);
    const pads = [];
    for (let i = 0; i < 160; i++) {
      const byte = bitmap[i >> 3];
      if (byte && (byte & (1 << (i & 7))) !== 0) pads.push(i);
    }
    return pads;
  }

  /**
   * MULTIPAD: one full render session per pad of the pattern, each into its own
   * WAV. The device renders one pad at a time (op = pad index).
   */
  async renderMultipad(index, destDir, baseName, durationMs, onProgress) {
    const ptn = Math.max(0, Math.min(159, Number(index) - 1));
    return this._enqueue(async () => {
      const pads = await this._patternPadsRaw(ptn);
      const files = [];
      for (let i = 0; i < pads.length; i++) {
        const pad = pads[i];
        const letter = 'ABCDEFGHIJ'[Math.floor(pad / 16)];
        const num = String((pad % 16) + 1).padStart(2, '0');
        const dest = path.join(destDir, `${baseName}_${letter}${num}.wav`);
        await this._renderToFile(ptn, pad, dest, durationMs, (percent) => {
          if (onProgress) {
            onProgress({
              percent: Math.round(((i + percent / 100) / pads.length) * 100),
              pad: `${letter}${num}`,
              index: i + 1,
              total: pads.length,
            });
          }
        });
        files.push(dest);
      }
      return { files };
    });
  }

  /** One render session: edit begin, B8 BEGIN, B8 <op>, serve the host file, B8 END, edit end. */
  async _renderToFile(ptn, renderOp, destPath, durationMs, onProgress) {
      const sendControl = (bytes) => this.t.write(encodeShort(CH_CONTROL, Buffer.from(bytes)));
      const control = (op) =>
        sendControl([0xb8, ptn & 0xff, (ptn >> 8) & 0xff, op & 0xff, (op >> 8) & 0xff, 0x00, 0x00]);
      const waitAck = async (op, what) => {
        return this.t.waitFor(
          (m) => {
            if (m.channel !== CH_CONTROL || !m.short) return false;
            const p = Buffer.from(m.payload);
            return p[0] === 0x38 && p.length >= 5 && (p[3] | (p[4] << 8)) === op;
          },
          what,
          4000
        );
      };
      const ack = Buffer.from([0xf0, 0x41, 0x7a, 0x7c, 0x00, 0xf7]);
      const status = (result) =>
        Buffer.concat([
          Buffer.from([0xf0, 0x41, 0x7a, 0x7a]),
          septets(result),
          septets(-1),
          Buffer.from([0xf7]),
        ]);

      this.t.inbox.length = 0;
      const fd = fs.openSync(destPath, 'w+');
      let position = 0;
      const started = Date.now();
      try {
        sendControl([0xfb, 0x00, 0x00]);
        control(1000);
        await waitAck(1000, 'render begin');
        control(renderOp);

        let lastPoll = 0;
        let finished = false;
        const seen = [];
        const note = (m) => {
          seen.push(`${m.channel}:${m.short ? 'S' : 'L'}:${Buffer.from(m.payload).toString('hex').slice(0, 40)}`);
          if (seen.length > 8) seen.shift();
        };
        const deadline = Date.now() + 120000;
        while (Date.now() < deadline) {
          if (Date.now() - lastPoll >= 500) {
            sendControl([0xfe, 0x66, 0x00]);
            lastPoll = Date.now();
          }
          const msg = this.t.inbox.shift();
          if (!msg) {
            if (durationMs > 0 && onProgress) {
              onProgress(Math.min(95, Math.round(((Date.now() - started) / durationMs) * 100)));
            }
            await new Promise((resolve) => setTimeout(resolve, 5));
            continue;
          }
          note(msg);
          if (msg.channel === CH_FILE && !msg.short) {
            const b = Buffer.from(msg.payload);
            if (b.length >= 17 && b[0] === 0xf0 && b[1] === 0x41 && b[2] === 0x7a && b[3] === 0x03) {
              const op = b[4];
              const arg = decodeSeptets(b, 10);
              if (op === 0x06) {
                const length = arg.u32 & 0x0fffffff;
                const data = b.subarray(15, 15 + length);
                let written = -1;
                try {
                  fs.writeSync(fd, data, 0, data.length, position);
                  position += data.length;
                  written = data.length;
                } catch {
                  written = -1;
                }
                this.t.write(encodeShort(CH_FILE, ack));
                this.t.write(encodeLong(CH_FILE, status(written)));
              } else if (op === 0x07) {
                position = arg.u32 & 0x0fffffff;
                this.t.write(encodeShort(CH_FILE, ack));
                this.t.write(encodeLong(CH_FILE, status(position)));
              }
            }
            continue;
          }
          if (msg.channel === CH_CONTROL) {
            const p = Buffer.from(msg.payload);
            if (p[0] === 0x39 && p.length >= 9) {
              const doneOp = p[3] | (p[4] << 8);
              const result = p[7] | (p[8] << 8);
              // Some firmware revisions flag the completion frame differently;
              // accept it whatever the frame kind, as long as the op matches.
              if (doneOp === renderOp) {
                if (result !== 0) throw new Error(`render failed (${result})`);
                finished = true;
                break;
              }
            }
          }
        }
        if (!finished) {
          throw new Error(`render timed out (frames: ${seen.join(' | ') || 'none'})`);
        }
        control(1001);
        await waitAck(1001, 'render end');
        sendControl([0xfc, 0x00, 0x00]);
        onProgress?.(100);
        return { bytes: position };
      } finally {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
      }
  }

  async poll() {
    return this._enqueue(() => this._poll());
  }

  async _poll() {
    // Only a real 0x7E status payload is accepted. Parameter echoes stay in
    // the inbox and are returned to the setPadParam/setGlobalParam requester.
    const p = await this._control(Buffer.from([0xfe, 0x66, 0x00]), 'status poll', undefined, isMk2StatusPayload);
    return {
      project: p[1] + 1,
      bank: p[3],
      pad: p[5] + 1,
      mode: p[12],
    };
  }

  async freeKb() {
    return this.freeKbFor('internal');
  }

  /** Free space for one volume. The card does not implement it on most firmware. */
  async freeKbFor(volume, timeout) {
    return this._enqueue(() => this._freeKbFor(volume, timeout));
  }

  async _freeKbFor(volume, timeout) {
    try {
      return await this._statusCall(pathRequest(volume, Op.FreeKb, ''), 'free space', timeout);
    } catch (err) {
      // SD free space is optional and not reported by most firmware; it must
      // not become the link's "first failure" or poison a diagnostic export.
      if (volume === 'card') err.optional = true;
      throw err;
    }
  }

  // ------------------------------------------------------------ write side

  async mkdir(volume, path) {
    this._assertWritable();
    return this._enqueue(() => this._mkdir(volume, path));
  }

  async _mkdir(volume, path) {
    try {
      await this._statusCall(pathRequest(volume, Op.Mkdir, path), 'mkdir');
    } catch (err) {
      if (err.errno !== 17) throw err; // EEXIST is fine
    }
  }

  async rmdir(volume, path) {
    this._assertWritable();
    return this._enqueue(() => this._rmdir(volume, path));
  }

  async _rmdir(volume, path) {
    await this._statusCall(pathRequest(volume, Op.Rmdir, path), 'rmdir');
  }

  /** Delete a file, or a folder and everything under it. */
  async deleteTree(volume, path, onProgress) {
    this._assertWritable();
    return this._enqueue(() => this._deleteTree(volume, path, onProgress));
  }

  async _deleteTree(volume, path, onProgress) {
    const st = await this._stat(volume, path);
    if (!st) return { deleted: 0, bytes: 0 };
    if (!st.dir) {
      await this._unlink(volume, path);
      return { deleted: 1, bytes: st.size || 0 };
    }
    let deleted = 0;
    let bytes = 0;
    const entries = await this._listDir(volume, path, false);
    for (const entry of entries) {
      const child = `${path}/${entry.name}`;
      const res = await this._deleteTree(volume, child, onProgress);
      deleted += res.deleted;
      bytes += res.bytes;
      if (onProgress) onProgress({ files: deleted, bytes });
    }
    await this._rmdir(volume, path);
    return { deleted, bytes };
  }

  async unlink(volume, path) {
    this._assertWritable();
    return this._enqueue(() => this._unlink(volume, path));
  }

  async _unlink(volume, path) {
    try {
      await this._statusCall(pathRequest(volume, Op.Unlink, path), 'unlink');
    } catch (err) {
      if (err.errno !== 2) throw err; // ENOENT is fine
    }
  }

  /** Write a whole file. `data` is a Buffer of any size. */
  async writeFile(volume, path, data, onProgress) {
    this._assertWritable();
    return this._enqueue(() => this._writeFile(volume, path, data, onProgress));
  }

  async _writeFile(volume, path, data, onProgress) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const h = await this._statusCall(pathRequest(volume, Op.Open, path, 0x602), 'open for write');
    try {
      let sent = 0;
      while (sent < buf.length) {
        // Up to 15 chunks per round trip; the device answers once per batch
        // with the number of bytes stored.
        const batch = [];
        for (let i = 0; i < 15 && sent < buf.length; i++) {
          const n = Math.min(CHUNK, buf.length - sent);
          batch.push({ data: buf.subarray(sent, sent + n), last: i === 14 || sent + n >= buf.length });
          sent += n;
        }
        for (let i = 0; i < batch.length; i++) {
          const arg = septets(batch[i].data.length);
          if (batch[i].last) arg[0] |= FLAG_LAST;
          this.t.write(
            encodeLong(CH_FILE, request(Op.Write, septets(h), arg, batch[i].data))
          );
        }
        const msg = await this.t.waitFor(
          (m) => m.channel === CH_FILE && !m.short,
          'write status',
          20000
        );
        const r = parseReply(msg.payload);
        if (r.kind !== 'status' || r.result < 0) {
          throw new Error(`write ${path}: refused`);
        }
        if (onProgress) onProgress(sent, buf.length);
      }
    } finally {
      try {
        await this._statusCall(handleRequest(Op.Close, h, septets(0)), 'close', 20000);
      } catch {
        /* ignore */
      }
    }
    return buf.length;
  }

  _fire(payload) {
    this.t.write(controlShort(payload));
  }

  /**
   * Set one pad parameter. Channel-5 long packet, 25 bytes:
   *   13 60 e0 05 | f7 7f 00 00 | txID | 09 00 00 00 | 01 id 00 target:u16 value:i32
   * The device echoes the same 9-byte payload, which is the acknowledgement.
   */
  async setPadParam(paramId, padIndex, value) {
    this._assertWritable();
    return this._enqueue(() => this._setPadParam(paramId, padIndex, value));
  }

  _paramPacket(targetMod, paramId, target, value) {
    this._txId = ((this._txId || 0) + 1) >>> 0;
    const pkt = Buffer.alloc(25);
    pkt[0] = 0x13;
    pkt[1] = HOST;
    pkt[2] = DEVICE;
    pkt[3] = CH_CONTROL;
    Buffer.from(targetMod).copy(pkt, 4);
    pkt.writeUInt32LE(this._txId, 8);
    pkt.writeUInt32LE(9, 12);
    pkt[16] = 0x01;
    pkt[17] = paramId & 0xff;
    pkt[18] = 0x00;
    pkt.writeUInt16LE(target & 0xffff, 19);
    pkt.writeInt32LE(value | 0, 21);
    return pkt;
  }

  async _setParam(targetMod, paramId, target, value) {
    const pkt = this._paramPacket(targetMod, paramId, target, value);
    this.t.write(pkt);
    const msg = await this.t.waitFor(
      (m) =>
        m.channel === CH_CONTROL &&
        !m.short &&
        m.payload.length >= 9 &&
        m.payload[0] === 0x01 &&
        m.payload[1] === (paramId & 0xff) &&
        m.payload.readUInt16LE(3) === (target & 0xffff) &&
        m.payload.readInt32LE(5) === (value | 0),
      'param echo',
      2500
    );
    return Buffer.from(msg.payload);
  }

  async _setPadParam(paramId, padIndex, value) {
    return this._setParam([0xf7, 0x7f, 0x00, 0x00], paramId, padIndex, value);
  }

  /** Project-wide parameter (selected bank, selected pad, tempo...). */
  async setGlobalParam(paramId, value) {
    this._assertWritable();
    return this._enqueue(() => this._setParam([0x1a, 0x00, 0x00, 0x00], paramId, 0xffff, value));
  }

  /** Fire-and-forget pad parameter, used for whole-bank writes. */
  firePadParam(paramId, padIndex, value) {
    return this._enqueue(() => {
      this.t.write(this._paramPacket([0xf7, 0x7f, 0x00, 0x00], paramId, padIndex, value));
    });
  }

  /** Start/end the device's import bracket. */
  importBracketStart() {
    return this._enqueue(() => this.t.write(encodeShort(CH_CONTROL, Buffer.from([0xfb, 0xa0, 0x00]))));
  }

  importBracketEnd() {
    return this._enqueue(() => this.t.write(encodeShort(CH_CONTROL, Buffer.from([0xfc, 0x00, 0x00]))));
  }

  /** Bracket an edit that rewrites a pad block (FB 00 00 … FC 00 00). */
  editBracketStart() {
    return this._enqueue(() => this.t.write(encodeShort(CH_CONTROL, Buffer.from([0xfb, 0x00, 0x00]))));
  }

  editBracketEnd() {
    return this._enqueue(() => this.t.write(encodeShort(CH_CONTROL, Buffer.from([0xfc, 0x00, 0x00]))));
  }

  /** Allocate the pad before writing its sample (91 pad 01 00). */
  allocatePad(padIndex) {
    return this._enqueue(() =>
      this.t.write(
        encodeShort(CH_CONTROL, Buffer.from([0x91, padIndex & 0xff, (padIndex >> 8) & 0xff, 0x01, 0x00]))
      )
    );
  }

  /** Send the 199-byte pad block (1E pad ...). */
  sendPadBlock(block) {
    return this._enqueue(() => {
      this.t.write(encodeLong(CH_CONTROL, Buffer.from(block)));
    });
  }

  /** Commit/refresh the pad after its block (9F pad). */
  /** Fire-and-forget pad refresh (no ack wait), used after live parameter writes. */
  fireRefreshPad(padIndex) {
    return this._enqueue(() => {
      this.t.write(
        encodeShort(CH_CONTROL, Buffer.from([0x9f, padIndex & 0xff, (padIndex >> 8) & 0xff]))
      );
    });
  }

  async refreshPad(padIndex, timeoutMs = 8000) {
    return this._enqueue(async () => {
      this.t.write(
        encodeShort(CH_CONTROL, Buffer.from([0x9f, padIndex & 0xff, (padIndex >> 8) & 0xff]))
      );
      try {
        await this.t.waitFor(
          (m) => m.channel === CH_CONTROL && m.short && m.payload[0] === 0x1f,
          'pad refresh',
          timeoutMs
        );
      } catch {
        /* some firmware revisions do not ack */
      }
    });
  }

  /** Copy one file to another volume (whole file in memory; small files). */
  async copyFile(fromVolume, fromPath, toVolume, toPath) {
    const data = await this.readWholeFile(fromVolume, fromPath);
    if (data.length > 256 * 1024 * 1024) {
      throw new Error('File too large to copy across volumes (256 MB max).');
    }
    await this.writeFile(toVolume, toPath, data);
    const check = await this.stat(toVolume, toPath);
    if (!check || Number(check.size) !== data.length) {
      throw new Error('Copy verification failed.');
    }
    return data.length;
  }

  /** Move or rename a file/folder inside one volume (`17`, two 200-byte paths). */
  async rename(volume, from, to) {
    this._assertWritable();
    return this._enqueue(async () => {
      const block = Buffer.alloc(400);
      const a = Buffer.from(remotePath(volume, from), 'latin1');
      const b = Buffer.from(remotePath(volume, to), 'latin1');
      a.copy(block, 0, 0, Math.min(199, a.length));
      b.copy(block, 200, 0, Math.min(199, b.length));
      await this._statusCall(request(Op.Rename, septets(0), septets(400), block), 'rename');
    });
  }

  /** Read a whole file into a Buffer (used for the pre-write backup). */
  async readWholeFile(volume, path) {
    const chunks = [];
    await this.readFile(volume, path, (chunk) => chunks.push(Buffer.from(chunk)));
    return Buffer.concat(chunks);
  }

  /** Delete the pad's sample on the device (91 pad 00 00). */
  async deletePadSample(padIndex) {
    this._assertWritable();
    return this._enqueue(async () => {
      this.t.write(
        encodeShort(CH_CONTROL, Buffer.from([0x91, padIndex & 0xff, (padIndex >> 8) & 0xff, 0x00, 0x00]))
      );
      try {
        await this.t.waitFor(
          (m) => m.channel === CH_CONTROL && m.short && m.payload[0] === 0x11,
          'delete pad',
          8000
        );
      } catch {
        /* some firmware revisions do not ack */
      }
    });
  }

  /** Rename the pad's sample (02 pad 00 name). */
  async renamePadSample(padIndex, name) {
    this._assertWritable();
    return this._enqueue(async () => {
      const nameBytes = Buffer.from(String(name).slice(0, 23), 'latin1');
      const payloadLen = 3 + nameBytes.length;
      this._txId = ((this._txId || 0) + 1) >>> 0;
      const pkt = Buffer.alloc(16 + payloadLen);
      pkt[0] = 0x13;
      pkt[1] = HOST;
      pkt[2] = DEVICE;
      pkt[3] = CH_CONTROL;
      pkt.writeUInt32LE(this._txId, 8);
      pkt.writeUInt32LE(payloadLen, 12);
      pkt[16] = 0x02;
      pkt[17] = padIndex & 0xff;
      pkt[18] = 0x00;
      nameBytes.copy(pkt, 19);
      this.t.write(pkt);
      await this.t
        .waitFor(
          (m) =>
            m.channel === CH_CONTROL &&
            !m.short &&
            m.payload[0] === 0x02 &&
            m.payload[1] === (padIndex & 0xff),
          'rename',
          2500
        )
        .catch(() => {});
    });
  }

  /** Rename the current project (`35 proj name`). The device ignores the
   * project byte and renames whatever project is loaded. */
  async renameProject(index, name) {
    this._assertWritable();
    return this._enqueue(async () => {
      const nameBytes = Buffer.from(String(name).slice(0, 31), 'latin1');
      const payloadLen = 2 + nameBytes.length;
      this._txId = ((this._txId || 0) + 1) >>> 0;
      const pkt = Buffer.alloc(16 + payloadLen);
      pkt[0] = 0x13;
      pkt[1] = HOST;
      pkt[2] = DEVICE;
      pkt[3] = CH_CONTROL;
      pkt.writeUInt32LE(this._txId, 8);
      pkt.writeUInt32LE(payloadLen, 12);
      pkt[16] = 0x35;
      pkt[17] = index & 0xff;
      nameBytes.copy(pkt, 18);
      this.t.write(pkt);
      const msg = await this.t.waitFor(
        (m) =>
          m.channel === CH_CONTROL &&
          !m.short &&
          m.payload[0] === 0x35 &&
          m.payload[1] === (index & 0xff),
        'project name',
        2500
      );
      return Buffer.from(msg.payload);
    });
  }

  /**
   * Select a pad on the hardware through the global parameters the device
   * itself echoes: 0x00 = selected bank (0..9), 0x01 = selected pad (0..15).
   * The F8 7F packet is not the pad selector: it made the device jump to
   * pad 16 (it read the 0xFF target byte instead of the pad id).
   */
  async selectPad(padIndex) {
    const bank = Math.floor(padIndex / 16);
    const pad = padIndex % 16;
    await this.setGlobalParam(0x00, bank);
    await this.setGlobalParam(0x01, pad);
  }

  /** Audition a pad on the device itself (8E play / 8F stop). */
  async previewPad(padIndex, play) {
    return this._enqueue(async () => {
      const lo = padIndex & 0xff;
      const hi = (padIndex >> 8) & 0xff;
      const payload = play
        ? Buffer.from([0x8e, lo, hi, 0x7f, 0xff])
        : Buffer.from([0x8f, lo, hi, 0x00]);
      this.t.write(encodeShort(CH_CONTROL, payload));
      const expect = play ? 0x0e : 0x0f;
      try {
        await this.t.waitFor(
          (m) => m.channel === CH_CONTROL && m.short && m.payload[0] === expect,
          play ? 'preview start' : 'preview stop',
          1500
        );
      } catch {
        /* the audition itself still works even without the ack */
      }
    });
  }

  /**
   * Waveform peaks computed by the device (9C 05 ...). One request covers the
   * whole sample with 256 points.
   */
  async padWaveform(padIndex, channels, sizeBytes) {
    return this._enqueue(async () => {
      const frames = Math.max(1, Math.floor((sizeBytes - 512) / (2 * Math.max(1, channels))));
      const points = 256;
      const perPoint = Math.max(1, Math.ceil(frames / points));
      const pkt = Buffer.alloc(16 + 2 + 2 + 1 + 4 + 4 + 4);
      pkt[0] = 0x13;
      pkt[1] = HOST;
      pkt[2] = DEVICE;
      pkt[3] = CH_CONTROL;
      pkt.writeUInt32LE(16 + 2 + 2 + 1 + 4 + 4 + 4 - 16, 12);
      let o = 16;
      pkt[o++] = 0x9c;
      pkt[o++] = 0x05;
      pkt.writeUInt16LE(padIndex & 0xffff, o); o += 2;
      pkt[o++] = 0x00;
      pkt.writeUInt32LE(0, o); o += 4;
      pkt.writeUInt32LE(points, o); o += 4;
      pkt.writeUInt32LE(perPoint, o);
      this.t.write(pkt);
      const msg = await this.t.waitFor(
        (m) => m.channel === CH_CONTROL && !m.short && m.payload[0] === 0x1c,
        'waveform',
        4000
      );
      const p = Buffer.from(msg.payload);
      const pairs = [];
      // Echo header is 16 bytes after 1C (pad, channel, start, points, perPoint).
      for (let i = 0; i + 3 < p.length - 16 && pairs.length < points * 2; i += 4) {
        const off = 16 + i;
        if (off + 3 >= p.length) break;
        pairs.push(p.readInt16LE(off), p.readInt16LE(off + 2));
      }
      return pairs;
    });
  }

  /** Ask for the 327-byte pad parameter block (short 9E pad:u16). */
  async padBlock(padIndex) {
    return this._enqueue(() => this._padBlock(padIndex));
  }

  async _padBlock(padIndex) {
    // Replies are matched by order: drop any old `1e` block still sitting in
    // the inbox, otherwise the oldest block is returned instead of the fresh
    // one (this made empty pads look occupied and hid parameter changes).
    this.t.inbox = this.t.inbox.filter(
      (m) => !(m.channel === CH_CONTROL && !m.short && m.payload && m.payload[0] === 0x1e)
    );
    const payload = Buffer.from([0x9e, padIndex & 0xff, (padIndex >> 8) & 0xff]);
    this.t.write(encodeShort(CH_CONTROL, payload));
    const msg = await this.t.waitFor(
      (m) => m.channel === CH_CONTROL && !m.short && m.payload.length >= 180 && m.payload[0] === 0x1e,
      'pad block',
      3000
    );
    return Buffer.from(msg.payload);
  }

  async controlReply(payload, replyByte, what, timeout) {
    return this._enqueue(() => this._controlReply(payload, replyByte, what, timeout));
  }

  async _controlReply(payload, replyByte, what, timeout) {
    const started = Date.now();
    try {
      this.t.write(controlShort(payload));
      // These replies are short messages (12 bytes) on this channel, unlike the
      // file API which always answers with a long frame.
      const msg = await this._awaitReply(
        (m) => m.channel === CH_CONTROL && m.payload[0] === replyByte,
        what,
        timeout
      );
      return Buffer.from(msg.payload);
    } catch (err) {
      // Name the exact command that failed: "prepare restore" and "reload
      // project" are the ones that hold the UI on "Erasing…".
      this.log(
        `${new Date().toISOString()} ${what} FAILED after ${Date.now() - started}ms: ${err.message}`
      );
      throw err;
    } finally {
      const ms = Date.now() - started;
      if (ms >= 1000) this.log(`${new Date().toISOString()} ${what} ${ms}ms`);
      if (ms >= 750) this.lastSlowOp = { what, ms, at: Date.now() };
    }
  }

  async selectProject(index) {
    // SparkyMK2's lesson: `1A 00` is only the acknowledgement, and the unit has
    // not loaded the project yet — settings read (or an erase sent) at that
    // moment still describe the old project. The loaded signal is the
    // unsolicited `1A proj 00 00 00` notification. Wait for that one.
    return this._enqueue(async () => {
      this.t.write(controlShort([0x9a, index, 0x00]));
      const msg = await this._awaitReply(
        (m) => {
          if (m.channel !== CH_CONTROL) return false;
          const p = m.payload;
          if (!p.length || p[0] !== 0x1a) return false;
          // Short `1A status`: acknowledgement (0) or refusal (non-zero).
          if (p.length === 2) return true;
          // Loaded: `1A proj 00 00 00`.
          return p[1] === index;
        },
        'select project',
        45000
      );
      const payload = Buffer.from(msg.payload);
      if (payload.length === 2) {
        if (payload[1] !== 0) throw new Error(`select project refused (${payload[1]})`);
        // Acknowledgement only (`1A 00`). When the unit is already on that
        // project it never sends the loaded notification, so confirm by
        // polling the status rather than waiting for a frame that won't come.
        await this._pollUntilProject(index, 45000);
      }
      return payload;
    });
  }

  /**
   * Wait until `project` (0-based) really is the current one. `select_project`
   * answers `1A` as soon as the request is accepted, but the unit then loads
   * the project: sending the erase command during that load is what left
   * "Erasing…" unanswered. SparkyMK2 refuses to restore unless the target is
   * already current for the same reason.
   */
  async waitProject(index, timeout = 45000) {
    return this._enqueue(async () => {
      await this._pollUntilProject(index, timeout);
      return true;
    });
  }

  /** Poll the status until `index` (0-based) is the current project. */
  async _pollUntilProject(index, timeout = 45000) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const status = await this._poll();
      if (status.project === index + 1) {
        // The status flips as soon as the switch is accepted by the firmware;
        // give the storage layer a moment before the erase.
        await new Promise((r) => setTimeout(r, 300));
        return true;
      }
      if (Date.now() > deadline) {
        throw new Error(`project ${index + 1} did not become current`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  /**
   * Erase the current project and put the device in import mode. This is the
   * destructive step: everything after it must either complete or restore a
   * backup.
   */
  async prepareRestore() {
    this._assertWritable();
    return this._enqueue(() => this._prepareRestore());
  }

  async _prepareRestore() {
    // The official app sends `9D` (stop / leave the previous import session)
    // before a new import, and waits for `1D`. Without it, a *second* prepare
    // in the same session never received its `12` acknowledgement: the target
    // was erased but the UI stayed on "Erasing…" for two minutes.
    // Best effort: firmware that does not answer must not fail the import.
    try {
      await this._controlReply([0x9d], 0x1d, 'stop', 1500);
    } catch {
      /* no acknowledgement: proceed */
    }
    // Erasing a large project on the device's flash can take far longer than
    // a simple command: 20 s was not enough for a 144-sample project.
    const reply = await this._controlReply(
      [0x92, 100, 0, 0, 0, 0, 0],
      0x12,
      'prepare restore',
      120000
    );
    if (reply.length > 1 && reply[1] !== 0) throw new Error(`prepare refused (${reply[1]})`);
  }

  async reloadProject(index) {
    this._assertWritable();
    return this._enqueue(() => this._reloadProject(index));
  }

  async _reloadProject(index) {
    const ack = await this._controlReply([0xb1, index, 0x00], 0x31, 'reload project', 60000);
    if (ack.length > 1 && ack[1] !== 0) throw new Error(`reload refused (${ack[1]})`);
    // The unsolicited "reloaded" notification is not sent by every firmware
    // revision, so treat it as best effort and confirm by polling instead.
    try {
      await this.t.waitFor(
        (m) => m.channel === CH_CONTROL && m.payload[0] === 0x2c,
        'reloaded notification',
        15000
      );
    } catch {
      /* ignore */
    }
    const deadline = Date.now() + 60000;
    for (;;) {
      const status = await this._poll();
      if (status.project === index + 1) return;
      if (Date.now() > deadline) {
        throw new Error('the device did not switch to the new project');
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /** Occupancy of the 16 project slots. One stat per slot, so it stays quick. */
  async projectSlots() {
    // Occupancy is "this slot has a PADCONF.BIN", not "the folder exists": the
    // firmware keeps a PROJECT_xx folder for every slot, so a listing marked
    // all 16 as USED in the send dialog.
    const base = 'ROLAND/SP-404MKII';
    const slots = [];
    for (let i = 1; i <= 16; i++) {
      const folder = `PROJECT_${String(i).padStart(2, '0')}`;
      const dir = `${base}/${folder}`;
      const conf = await this.stat('internal', `${dir}/PADCONF.BIN`);
      slots.push({ index: i, dir, occupied: !!conf });
    }
    return slots;
  }

  /** Read a whole file into memory. Used for the 52 KB PADCONF headers. */
  async readBytes(volume, path, limit = 128 * 1024) {
    return this._enqueue(() => this._readBytes(volume, path, limit));
  }

  async _readBytes(volume, path, limit = 128 * 1024) {
    const st = await this._stat(volume, path);
    if (!st) return null;
    if (st.dir) throw new Error(`read ${path}: is a directory`);
    const wantTotal = Math.min(Number(st.size) || 0, Math.max(0, limit));
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.dead || this.closed) break;
      let h = null;
      const chunks = [];
      let total = 0;
      let live = null;
      try {
        h = await this._statusCall(pathRequest(volume, Op.Open, path), 'open');
        let zeroSizeDone = false;
        while (total < wantTotal) {
          // Bounded single-chunk read: never FLAG_MULTI (v9 lost a CHUNK on
          // Android multi-read replies). Re-request remaining bytes sequentially.
          const want = Math.min(this.readChunk, wantTotal - total);
          const arg = septets(want);
          const offset = total;
          live = { offset, want, got: 0, frames: 0 };
          this.t.write(encodeLong(CH_FILE, handleRequest(Op.Read, h, arg)));
          let got = 0;
          let frames = 0;
          let lastSeen = false;
          let terminal = null;
          for (;;) {
            const msg = await this.t.waitFor((m) => m.channel === CH_FILE && !m.short, 'read');
            const r = parseReply(msg.payload);
            if (r.kind === 'status') {
              terminal = { kind: 'status', result: r.result, extra: r.extra };
              if (r.result < 0) {
                const err = new Error(`read ${path} at ${total}: refused (${r.extra})`);
                err.errno = r.extra; err.stage = 'read';
                throw err;
              }
              break;
            }
            if (r.kind !== 'data') {
              const err = new Error(`read ${path}: unexpected reply`);
              err.stage = 'read'; throw err;
            }
            if (r.data.length === 0) { terminal = { kind: 'empty-data' }; break; }
            if (r.handle !== h) {
              const err = new Error(`read ${path}: wrong handle ${r.handle} (wanted ${h})`);
              err.stage = 'read'; throw err;
            }
            if (r.data.length > want - got || total + r.data.length > wantTotal) {
              const err = new Error(`read ${path}: reply overflow (${got + r.data.length}/${want})`);
              err.stage = 'read'; throw err;
            }
            chunks.push(Buffer.from(r.data));
            total += r.data.length;
            got += r.data.length;
            frames += 1;
            live.got = got;
            live.frames = frames;
            lastSeen = r.last;
            if (r.last || got >= want) break;
          }
          this._traceRead({
            path, handle: h, offset, want, got, frames,
            last: lastSeen, total, expected: wantTotal,
            terminal: terminal || null, attempt,
          });
          if (got === 0 && wantTotal > 0) {
            const err = new Error(`MK2 read stalled at ${total}/${wantTotal} bytes (${path}).`);
            err.stage = 'read'; throw err;
          }
          if (got === 0 && wantTotal === 0) { zeroSizeDone = true; break; }
        }
        void zeroSizeDone;
        if (total !== wantTotal) {
          const err = new Error(`MK2 short read ${total}/${wantTotal} bytes (${path}).`);
          err.stage = 'read'; throw err;
        }
        return Buffer.concat(chunks);
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || err);
        const retryable =
          attempt === 0 && !this.dead && !this.closed &&
          !/^timeout:/i.test(msg) &&
          /stalled|short read|truncated data frame|unexpected reply|malformed|reply overflow|read .*refused/i.test(msg);
        let partial = null;
        try { partial = this.t?.diagnostics?.()?.partialInfo ?? null; } catch (e) { /* ignore */ }
        this._traceRead({
          path, attempt, error: msg, retry: retryable, total, expected: wantTotal,
          ...(live || {}), partial,
        });
        if (!retryable) throw err;
      } finally {
        if (h != null) {
          try { await this._statusCall(handleRequest(Op.Close, h, septets(0)), 'close'); } catch { /* ignore */ }
        }
      }
    }
    throw lastErr || new Error(`MK2 read failed (${path}).`);
  }

  /**
   * The 16 project slots with their stored name and *usable* sample count.
   * A PADCONF record only counts when its .SMP exists with the size recorded
   * in PADCONF; a phantom record or a zero-byte file must not show as a sample
   * (that made empty/broken projects look loadable).
   */
  async projectCatalog() {
    // One parent listing + one PADCONF read per project. PADCONF carries the
    // stored name and every used pad's .SMP size. Both firmware layouts are
    // parsed with the shared parser above:
    //   52000 bytes: header 0xA0, 160 x 172 records, names at 0x6C20
    //   31488 bytes: header 0x80, 160 x 172 records, names at 0x6C00
    const base = 'ROLAND/SP-404MKII';
    const present = new Set();
    let listError = null;
    let listPartial = false;
    try {
      const entries = await this.listDir('internal', base);
      for (const entry of entries) {
        if (entry.dir && /^PROJECT_\d{2}$/.test(entry.name)) present.add(entry.name);
      }
    } catch (err) {
      // Listing can be unsupported or return a real mid-list error: probe
      // every slot below, but keep the first error and partial rows so an
      // all-empty result is never mistaken for a clean empty inventory.
      listError = err;
      listPartial = Array.isArray(err?.partialEntries) && err.partialEntries.length > 0;
    }
    const out = [];
    let firstError = null;
    let firstStage = null;
    let aborted = false;
    for (let i = 1; i <= 16; i++) {
      const folder = `PROJECT_${String(i).padStart(2, '0')}`;
      if (aborted) {
        out.push({ index: i, occupied: false, unchecked: true, name: '', samples: 0, bytes: 0 });
        continue;
      }
      if (present.size > 0 && !present.has(folder)) {
        out.push({ index: i, occupied: false, name: '', samples: 0, bytes: 0 });
        continue;
      }
      const dir = `${base}/${folder}`;
      try {
        const conf = await this.readBytes('internal', `${dir}/PADCONF.BIN`, 0x10000);
        if (conf == null) {
          // Only a confirmed ENOENT from stat reaches here.
          out.push({ index: i, occupied: false, name: '', samples: 0, bytes: 0 });
          continue;
        }
        const meta = parseMk2PadconfCatalog(conf);
        if (!meta) {
          out.push({ index: i, occupied: false, unreadable: true, name: '', samples: 0, bytes: 0 });
          continue;
        }
        let { samples, bytes, suspect } = meta;
        if (suspect) {
          // Suspect records only: verify declared sizes against the actual
          // nonzero SMPL files (deferred, expensive path, never for normal slots).
          let files = null;
          try {
            const listing = await this.listDir('internal', `${dir}/SMPL`, true);
            files = new Map();
            for (const e of listing) {
              if (!e.dir) files.set(String(e.name).toUpperCase(), Number(e.size) || 0);
            }
          } catch (e) {
            files = null;
          }
          samples = 0;
          bytes = conf.length;
          let unresolved = false;
          for (const rec of meta.records) {
            const bank = MK2_BANK_IDS[Math.floor(rec.index / 16)] || 'A';
            const num = String((rec.index % 16) + 1).padStart(2, '0');
            const fname = `BANK${Math.floor(rec.index / 16) + 1}-${num}.SMP`;
            const actual = files ? (files.get(fname) || 0) : 0;
            if (actual > 0 && actual <= MK2_MAX_SAMPLE_BYTES) {
              samples += 1;
              bytes += actual;
            } else {
              unresolved = true;
            }
          }
          suspect = true;
          if (unresolved) bytes = bytes; // keep verified partial; marked suspect
        }
        out.push({
          index: i, occupied: true, name: meta.name, samples, bytes,
          ...(suspect ? { suspect: true } : {}),
        });
      } catch (err) {
        if (!firstError) { firstError = err; firstStage = err?.stage || 'catalog'; }
        out.push({ index: i, occupied: false, unreadable: true, name: '', samples: 0, bytes: 0 });
        const msg = String(err?.message || err);
        // A dead/closed link or a timeout cannot be reused for later slots;
        // a bounded integrity/refused error on one slot leaves the link usable.
        const fatal = this.dead || this.closed || !!this.t?.closed || /^timeout:|USB link (closed|error)|device link closed/i.test(msg);
        if (fatal) aborted = true;
      }
    }
    const err = firstError || (present.size === 0 && listError ? listError : null);
    this._catalogError = err;
    this._catalogStage = err ? (firstStage || 'list') : null;
    this._catalogPartialList = listPartial;
    return out;
  }

  async stat(volume, path) {
    return this._enqueue(() => this._stat(volume, path));
  }

  async _stat(volume, path) {
    const r = await this._fileCall(pathRequest(volume, Op.Stat, path), 'stat');
    if (r.kind === 'status') {
      // Only confirmed ENOENT means the path is absent. Any other status
      // (refusal, parse quirk) must not be mistaken for a free destination.
      if (r.result === -1 && r.extra === 2) return null;
      const err = new Error(`stat ${path}: refused (${r.result}/${r.extra})`);
      err.errno = r.extra;
      err.stage = 'stat';
      throw err;
    }
    if (r.kind !== 'data' || r.data.length < 8) {
      const err = new Error(`stat ${path}: malformed reply`);
      err.stage = 'stat';
      throw err;
    }
    const mode = r.data.readUInt32LE(0);
    return { size: r.data.readUInt32LE(4), dir: (mode & 0xf000) === 0x4000 };
  }

  async listDir(volume, path, withSizes = true) {
    return this._enqueue(() => this._listDir(volume, path, withSizes));
  }

  /** Diagnostic helper: list a raw device path (already prefixed). */
  async listPath(path, withSizes = false) {
    return this._enqueue(() => this._listRawPath(path, withSizes));
  }

  async _listDir(volume, path, withSizes = true) {
    return this._listRawPath(remotePath(volume, path), withSizes, volume, path);
  }

  async _listRawPath(devicePath, withSizes = true, volume = null, relPath = '') {
    const bytes = Buffer.concat([Buffer.from(String(devicePath), 'latin1'), Buffer.from([0])]);
    let h = null;
    try {
      h = await this._statusCall(request(Op.OpenDir, septets(0), septets(bytes.length), bytes), 'opendir');
    } catch (err) {
      this._traceList({ path: devicePath, op: 'opendir', ok: false, error: String(err?.message || err), errno: err?.errno ?? null });
      throw err;
    }
    const entries = [];
    let terminal = null;
    let terminalError = null;
    try {
      for (let guard = 0; guard < 10000; guard++) {
        const r = await this._fileCall(handleRequest(Op.ReadDir, h, septets(0)), 'readdir');
        if (r.kind !== 'data') {
          terminal = { kind: r.kind, result: r.result ?? null, extra: r.extra ?? null, entries: entries.length };
          if (r.kind === 'status') {
            // Hardware v6/v8/v9: ReadDir ends with status -1 / errno 2 after
            // OpenDir succeeded. OpenDir itself already fails for a missing
            // path, so this terminal -1/2 is end-of-directory, not a missing
            // folder. Any other negative status is a real incomplete list.
            const normalEnd = r.result === -1 && (r.extra === 2 || r.extra === 0);
            if (r.result < 0 && !normalEnd) {
              const err = new Error(`readdir ${devicePath}: refused (${r.extra}) after ${entries.length} entries`);
              err.errno = r.extra; err.stage = 'readdir';
              err.partialEntries = entries.slice();
              err.terminal = terminal;
              terminalError = err;
              throw err;
            }
            break;
          }
          break;
        }
        const d = r.data;
        if (d.length < 6 || 6 + d[4] > d.length) {
          const err = new Error(`readdir ${devicePath}: malformed entry after ${entries.length} entries`);
          err.stage = 'readdir';
          err.partialEntries = entries.slice();
          terminal = { kind: 'malformed', entries: entries.length };
          terminalError = err;
          throw err;
        }
        const nameLen = d[4];
        const type = d[5];
        const name = d.subarray(6, 6 + nameLen).toString('latin1');
        if (name && name !== '.' && name !== '..') {
          entries.push({ name, dir: type === 4 });
        }
      }
    } finally {
      this._traceList({
        path: devicePath, op: 'list', ok: !terminalError, entries: entries.length,
        terminal, error: terminalError ? String(terminalError.message) : null,
      });
      try {
        await this._statusCall(handleRequest(Op.CloseDir, h, septets(0)), 'closedir');
      } catch {
        /* the card closes handles itself */
      }
    }
    // Sizes come from a separate stat call; only directories skip it.
    if (!withSizes) {
      for (const e of entries) e.size = 0;
      entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
      return entries;
    }
    for (const e of entries) {
      if (e.dir) {
        e.size = 0;
        continue;
      }
      try {
        const st = volume
          ? await this._stat(volume, relPath ? `${relPath}/${e.name}` : e.name)
          : null;
        e.size = st ? st.size : 0;
      } catch {
        e.size = 0;
      }
    }
    entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    return entries;
  }

  async readFile(volume, path, onChunk) {
    return this._enqueue(() => this._readFile(volume, path, onChunk));
  }

  async _readFile(volume, path, onChunk) {
    const st = await this._stat(volume, path);
    if (!st) throw new Error(`missing file: ${path}`);
    if (st.dir) throw new Error(`read ${path}: is a directory`);
    const expected = Number(st.size) || 0;
    const h = await this._statusCall(pathRequest(volume, Op.Open, path), 'open');
    let total = 0;
    let live = null;
    try {
      while (total < expected) {
        // Bounded one-chunk requests, no FLAG_MULTI (see _readBytes).
        const want = Math.min(this.readChunk, expected - total);
        const arg = septets(want);
        const offset = total;
        live = { offset, want, got: 0, frames: 0 };
        this.t.write(encodeLong(CH_FILE, handleRequest(Op.Read, h, arg)));
        let got = 0;
        let frames = 0;
        let lastSeen = false;
        let terminal = null;
        for (;;) {
          const msg = await this.t.waitFor(
            (m) => m.channel === CH_FILE && !m.short,
            'read'
          );
          const r = parseReply(msg.payload);
          if (r.kind === 'status') {
            terminal = { kind: 'status', result: r.result, extra: r.extra };
            if (r.result < 0) {
              const err = new Error(`read ${path} at ${total}: refused (${r.extra})`);
              err.errno = r.extra; err.stage = 'read'; throw err;
            }
            break;
          }
          if (r.kind !== 'data') {
            const err = new Error(`read ${path}: unexpected reply`);
            err.stage = 'read'; throw err;
          }
          if (r.data.length === 0) { terminal = { kind: 'empty-data' }; break; }
          if (r.handle !== h) {
            const err = new Error(`read ${path}: wrong handle ${r.handle} (wanted ${h})`);
            err.stage = 'read'; throw err;
          }
          if (r.data.length > want - got || total + r.data.length > expected) {
            const err = new Error(`read ${path}: reply overflow (${got + r.data.length}/${want})`);
            err.stage = 'read'; throw err;
          }
          total += r.data.length;
          got += r.data.length;
          frames += 1;
          live.got = got;
          live.frames = frames;
          lastSeen = r.last;
          if (onChunk) await onChunk(r.data, total, expected);
          if (r.last || got >= want) break;
        }
        this._traceRead({
          path, handle: h, offset, want, got, frames,
          last: lastSeen, total, expected, terminal: terminal || null, streaming: true,
        });
        // Never spin on the same failing request: report the stall instead.
        if (got === 0) {
          const err = new Error(`MK2 read stalled at ${total}/${expected} bytes (${path}).`);
          err.stage = 'read'; throw err;
        }
      }
      if (total !== expected) {
        const err = new Error(`MK2 short read ${total}/${expected} bytes (${path}).`);
        err.stage = 'read'; throw err;
      }
    } catch (err) {
      let partial = null;
      try { partial = this.t?.diagnostics?.()?.partialInfo ?? null; } catch (e) { /* ignore */ }
      this._traceRead({
        path, streaming: true, error: String(err?.message || err), total, expected,
        ...(live || {}), partial,
      });
      throw err;
    } finally {
      try {
        await this._statusCall(handleRequest(Op.Close, h, septets(0)), 'close');
      } catch {
        /* ignore */
      }
    }
    return total;
  }

  /**
   * Walk a folder and return its total size and file count. One stat per file,
   * so a 144-sample project costs a few seconds — that is the price of a real
   * percentage during the copy instead of a moving byte counter.
   */
  async planTree(volume, path) {
    if (this._abortPull) throw new Error('pull cancelled');
    let files = 0;
    let bytes = 0;
    // Sizes found here are handed to downloadTree(), which would otherwise
    // stat every file a second time (~1-2 s on a 144-sample project).
    const sizes = new Map();
    const walk = async (rel) => {
      if (this._abortPull) throw new Error('pull cancelled');
      const entries = await this.listDir(volume, rel);
      for (const entry of entries) {
        if (this._abortPull) throw new Error('pull cancelled');
        const child = `${rel}/${entry.name}`;
        if (entry.dir) await walk(child);
        else {
          files += 1;
          bytes += entry.size || 0;
          sizes.set(child, entry.size || 0);
        }
      }
    };
    await walk(path);
    return { files, bytes, sizes };
  }

  /** Ask an in-flight downloadTree() to stop at the next file/chunk. */
  cancelPull() {
    this._abortPull = true;
  }

  resetPullAbort() {
    this._abortPull = false;
  }

  async downloadTree(volume, path, destDir, onProgress, sizes) {
    if (this._abortPull) throw new Error('pull cancelled');
    fs.mkdirSync(destDir, { recursive: true });
    // With a plan, the listing skips its per-file stat: the sizes are already
    // known from planTree().
    const entries = await this.listDir(volume, path, !sizes);
    let files = 0;
    let bytes = 0;
    for (const e of entries) {
      if (this._abortPull) throw new Error('pull cancelled');
      const rel = `${path}/${e.name}`;
      const target = `${destDir}/${e.name}`;
      if (e.dir) {
        const sub = await this.downloadTree(volume, rel, target, onProgress, sizes);
        files += sub.files;
        bytes += sub.bytes;
        continue;
      }
      const out = fs.openSync(target, 'w');
      try {
        await this.readFile(volume, rel, (chunk, done, total) => {
          if (this._abortPull) throw new Error('pull cancelled');
          fs.writeSync(out, chunk);
          if (onProgress) onProgress({ file: rel, fileDone: done, fileSize: total, files, bytes });
        });
      } finally {
        fs.closeSync(out);
      }
      // Never keep a short/zero-byte file: it would later look like an empty
      // project (PADCONF references it) and poison the on-disk cache.
      const expected = sizes ? sizes.get(rel) : e.size;
      if (typeof expected === 'number' && expected > 0) {
        const written = fs.statSync(target).size;
        if (written !== expected) {
          throw new Error(`short read ${rel}: ${written}/${expected} bytes`);
        }
      }
      files += 1;
      bytes += expected || 0;
    }
    return { files, bytes };
  }
}


export { Mk2Link, AndroidTransport, parseMk2PadState, parseMk2PadconfCatalog, virtualFiles, VOLUME };