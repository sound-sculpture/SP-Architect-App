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

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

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
// One read request may ask for several chunks; the device streams them back as
// separate data frames and flags the last one. One request per chunk would be
// latency-bound at roughly 0.5 MB/s; this value was tuned against the machine
// and matches the load time of Roland's own app.
const BULK_READ = 0x20000;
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
    return {
      kind: 'data',
      handle: first.i32,
      last: second.last,
      data: body.subarray(11, 11 + second.u32),
    };
  }
  throw new Error(`unexpected command 0x${body[0].toString(16)}`);
}

// ---------------------------------------------------------------- transport

function findPorts() {
  if (process.platform === 'win32') return findPortsWindows();
  const ports = [];
  try {
    if (process.platform === 'darwin') {
      for (const name of fs.readdirSync('/dev')) {
        // On macOS both `cu.*` and `tty.*` exist for one device: `cu` is the
        // callout side, which is the one to open for outgoing traffic.
        if (/^(cu|tty)\.(usbmodem|usbserial|ACM)/i.test(name)) {
          ports.push({ path: `/dev/${name}`, label: name });
        }
      }
      const cuNames = new Set(
        ports.filter((p) => p.label.startsWith('cu.')).map((p) => p.label.slice(3))
      );
      ports.splice(
        0,
        ports.length,
        ...ports.filter((p) => p.label.startsWith('cu.') || !cuNames.has(p.label.slice(4)))
      );
    } else if (process.platform === 'linux') {
      // Linux names CDC-ACM and FTDI ports `ttyACM0` / `ttyUSB0` (no dot).
      for (const name of fs.readdirSync('/dev')) {
        if (!/^tty(ACM|USB)\d+$/.test(name)) continue;
        ports.push({ path: `/dev/${name}`, label: name });
      }
      // Label the MK2 by its USB IDs when sysfs is readable: the picker then
      // offers "SP-404MK2 ttyACM0" first instead of an anonymous port.
      for (const port of ports) {
        try {
          let dir = fs.realpathSync(`/sys/class/tty/${port.label}/device`);
          for (let depth = 0; depth < 4; depth += 1) {
            const vidFile = path.join(dir, 'idVendor');
            const pidFile = path.join(dir, 'idProduct');
            if (fs.existsSync(vidFile) && fs.existsSync(pidFile)) {
              const vid = fs.readFileSync(vidFile, 'utf8').trim().toLowerCase();
              const pid = fs.readFileSync(pidFile, 'utf8').trim().toLowerCase();
              if (vid === '0582' && pid === '02e7') port.label = `SP-404MK2 ${port.label}`;
              break;
            }
            dir = path.dirname(dir);
          }
        } catch {
          /* sysfs not available: keep the plain tty name */
        }
      }
    }
  } catch {
    /* no /dev */
  }
  return ports.sort((a, b) => {
    const am = a.label.startsWith('SP-404MK2') ? 0 : 1;
    const bm = b.label.startsWith('SP-404MK2') ? 0 : 1;
    return am !== bm ? am - bm : a.label.localeCompare(b.label);
  });
}

/**
 * Windows has no `/dev`: the port list comes from .NET, and the MK2 is
 * identified by its USB IDs (0582:02E7) so a Bluetooth COM port is never
 * picked by mistake. One PowerShell call answers both questions; the result is
 * cached for a few seconds because the renderer asks on every MK2 panel open.
 */
let winPortsCache = { at: 0, ports: [] };
/** Last port identified as the MK2 (kept for the session: the WMI query is slow). */
let winMk2Port = '';

function serialPortNames() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        '[System.IO.Ports.SerialPort]::GetPortNames()',
      ],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    return out
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter((name) => /^COM\d+$/i.test(name))
      .map((name) => name.toUpperCase());
  } catch {
    return [];
  }
}

function findPortsWindows() {
  if (Date.now() - winPortsCache.at < 4000) return winPortsCache.ports;
  const names = serialPortNames();
  // Reconnect fast path: once the MK2 has been identified, a present port with
  // the same name is enough. Skipping the PnP query saves about a second on
  // every Storage/LIVE connect.
  if (winMk2Port && names.includes(winMk2Port)) {
    const ports = [{ path: winMk2Port, label: `SP-404MK2 ${winMk2Port}` }];
    winPortsCache = { at: Date.now(), ports };
    return ports;
  }
  const ports = names.map((name) => ({ path: name, label: name }));
  const mk2 = new Set();
  try {
    const script = [
      "try { $dev = Get-CimInstance Win32_PnPEntity | Where-Object { $_.DeviceID -match 'VID_0582&PID_02E7' -or $_.Name -match 'SP-404' } | ForEach-Object { $_.Name } } catch { $dev = @() }",
      "Write-Output ('M:' + (($dev | Where-Object { $_ }) -join '|'))",
    ].join('; ');
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { encoding: 'utf8', timeout: 8000, windowsHide: true }
    );
    for (const raw of out.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith('M:')) {
        for (const match of line.slice(2).matchAll(/\((COM\d+)\)/gi)) {
          mk2.add(match[1].toUpperCase());
        }
      }
    }
  } catch {
    /* PowerShell blocked: the caller reports "no-port" */
  }
  if (mk2.size > 0) winMk2Port = mk2.values().next().value;
  for (const port of ports) {
    if (mk2.has(port.path.toUpperCase())) port.label = `SP-404MK2 ${port.path}`;
  }
  const ordered = ports.sort((a, b) => {
    const am = a.label.startsWith('SP-404MK2') ? 0 : 1;
    const bm = b.label.startsWith('SP-404MK2') ? 0 : 1;
    return am !== bm ? am - bm : a.label.localeCompare(b.label);
  });
  // Same rule as SparkyMK2: when the sampler is identified, only its ports are
  // offered, so connect never picks a Bluetooth/handset COM port by mistake.
  const onlyMk2 = ordered.filter((port) => mk2.has(port.path.toUpperCase()));
  const result = onlyMk2.length > 0 ? onlyMk2 : ordered;
  winPortsCache = { at: Date.now(), ports: result };
  return result;
}

class Transport {
  constructor(device) {
    this.device = device;
    this.fd = null;
    this.decoder = new Decoder();
    this.inbox = [];
    this.timer = null;
    this.error = null;
    this.rawHandler = null;
    // Windows uses a PowerShell SerialPort child process instead of fs: Node
    // cannot set the baud rate and its synchronous reads block forever on a
    // COM handle, which froze the whole main process.
    this.proc = null;
    this.ready = false;
    this.closed = false;
    this.stderr = '';
    // A mis-framed byte can make `next()` believe it is waiting for a huge
    // long frame; everything after that is buffered and never parsed, so the
    // device looks silent. A partial frame that never completes is dropped.
    this.partialSince = 0;
    this.onWarn = null;
  }

  open() {
    if (process.platform === 'win32') {
      this.openWindows();
      return;
    }
    try {
      execFileSync(
        'stty',
        [
          process.platform === 'linux' ? '-F' : '-f',
          this.device,
          '921600', 'cs8', '-cstopb', '-parenb', '-crtscts', 'clocal', '-hupcl', 'raw',
        ],
        { stdio: 'pipe' }
      );
    } catch {
      // CDC-ACM ignores the line rate on most firmware revisions.
    }
    this.fd = fs.openSync(
      this.device,
      fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK
    );
    this.timer = setInterval(() => {
      this.pump();
      this.checkPartial();
    }, 2);
    if (this.timer.unref) this.timer.unref();
  }

  openWindows() {
    this.timer = setInterval(() => this.checkPartial(), 500);
    if (this.timer.unref) this.timer.unref();
    const script = path.join(__dirname, 'mk2-serial-win.ps1');
    if (!fs.existsSync(script)) throw new Error('mk2-serial-win.ps1 is missing');
    let port = String(this.device || '');
    if (port.startsWith('\\\\.\\')) port = port.slice(4);
    this.proc = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-Port',
        port,
        '-Baud',
        '921600',
      ],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    let pending = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      pending += chunk;
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).replace(/\r$/, '');
        pending = pending.slice(nl + 1);
        if (!line) continue;
        if (line === 'READY') {
          this.ready = true;
          continue;
        }
        const tag = line[0];
        const body = line.slice(1);
        if (tag === 'R') {
          try {
            this.decoder.push(Buffer.from(body, 'base64'));
            this.drain();
          } catch {
            /* ignore a truncated line at shutdown */
          }
        } else if (tag === 'E') {
          this.error = body || 'serial bridge error';
        }
      }
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk) => {
      this.stderr = (this.stderr + String(chunk)).slice(-400).trim();
    });
    this.proc.on('error', (err) => {
      this.error = String(err.message || err);
    });
    this.proc.on('exit', () => {
      if (!this.closed) {
        this.error = this.error || this.stderr || 'serial bridge exited';
      }
    });
    if (this.proc.stdin.on) {
      this.proc.stdin.on('error', () => {
        /* the exit handler reports the real reason */
      });
    }
  }

  /** Windows: wait for the helper to open the port and start its reader. */
  async waitReady(timeoutMs = 8000) {
    if (!this.proc) return;
    const deadline = Date.now() + timeoutMs;
    while (!this.ready) {
      if (this.error) throw new Error(this.error);
      if (Date.now() > deadline) throw new Error('serial bridge did not start');
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  drain() {
    for (;;) {
      const msg = this.decoder.next();
      if (!msg) return;
      if (this.rawHandler) {
        try { this.rawHandler(msg); } catch { /* diagnostic only */ }
      }
      this.inbox.push(msg);
      // Unsolicited frames (pad/status notifications) are never consumed by a
      // command. Without a cap the inbox grows all session long, and `waitFor`
      // rescans it every 2 ms: the loop then slows down, the USB buffer
      // overflows and an acknowledgement is lost. 512 frames is far more than
      // any command needs.
      if (this.inbox.length > 512) this.inbox.splice(0, this.inbox.length - 512);
    }
  }

  pump() {
    if (this.fd === null) return;
    const buf = Buffer.alloc(16384);
    for (;;) {
      let n;
      try {
        n = fs.readSync(this.fd, buf, 0, buf.length, null);
      } catch (e) {
        if (e.code === 'EAGAIN' || e.code === 'EWOULDBLOCK') return;
        if (e.code === 'EIO' || e.code === 'ENXIO' || e.code === 'EBADF') {
          this.error = e.code;
          this.close();
          return;
        }
        return;
      }
      if (!n) return;
      this.decoder.push(buf.subarray(0, n));
      this.drain();
    }
  }

  /** Drop a frame that never completes (see partialSince). */
  checkPartial() {
    if (this.decoder.buf.length === 0) {
      this.partialSince = 0;
      return;
    }
    if (!this.partialSince) {
      this.partialSince = Date.now();
      return;
    }
    if (Date.now() - this.partialSince > 3000) {
      this.decoder.buf = Buffer.alloc(0);
      this.partialSince = 0;
      if (this.onWarn) {
        try { this.onWarn('decoder: partial frame dropped, stream resynchronised'); } catch { /* ignore */ }
      }
    }
  }

  write(bytes) {
    if (this.proc) {
      // Base64 keeps the text pipe byte-exact (a raw 0x0a would split a line).
      this.proc.stdin.write(Buffer.from(bytes).toString('base64') + '\n');
      return;
    }
    let off = 0;
    while (off < bytes.length) {
      try {
        off += fs.writeSync(this.fd, bytes, off, bytes.length - off);
      } catch (e) {
        if (e.code === 'EAGAIN') continue;
        throw e;
      }
    }
  }

  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.proc) {
      // Let PowerShell read the pending EXIT line and close the port itself;
      // kill only if it lingers (disconnect without quitting the app).
      const child = this.proc;
      this.proc = null;
      try { child.stdin.end(); } catch { /* ignore */ }
      const killer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
      }, 600);
      if (killer.unref) killer.unref();
    }
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd);
      } catch {
        /* ignore */
      }
      this.fd = null;
    }
  }

  async waitFor(predicate, what, timeoutMs) {
    // 45 s: the MK2's storage layer legitimately takes 6-13 s for `stat` and
    // `free space` on a busy card, and an erase can hold the link much longer.
    // The old 6 s deadline turned a slow answer into a timeout, and the late
    // answer then desynchronised every command that followed.
    const deadline = Date.now() + (timeoutMs || 45000);
    for (;;) {
      for (let i = 0; i < this.inbox.length; i++) {
        if (predicate(this.inbox[i])) return this.inbox.splice(i, 1)[0];
      }
      if (this.error) throw new Error(`device disconnected (${this.error})`);
      if (Date.now() > deadline) {
        // Give a late reply time to land *before* dropping the inbox: clearing
        // it immediately let the answer arrive afterwards and be handed to the
        // next command, which then waited for a reply already consumed.
        const graceEnd = Date.now() + 1500;
        while (Date.now() < graceEnd) {
          await new Promise((r) => setTimeout(r, 25));
          for (let i = 0; i < this.inbox.length; i++) {
            if (predicate(this.inbox[i])) {
              // The answer arrived after all: use it instead of failing.
              return this.inbox.splice(i, 1)[0];
            }
          }
        }
        this.inbox.length = 0;
        throw new Error(`timeout: ${what}`);
      }
      await new Promise((r) => setTimeout(r, 2));
    }
  }
}

class Mk2Link {
  constructor(device, options = {}) {
    this.device = device;
    // Optional timing logger (main process writes it to a file): used to find
    // why LIVE edits and bank changes feel slower than the 20 November build.
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this.t = new Transport(device);
    this.t.onWarn = (line) => this.log(`${new Date().toISOString()} ${line}`);
    // The protocol has no request id: replies are matched by order alone, so
    // every call must be serialised. Without this, a free-space probe running
    // next to a directory listing returned an empty folder.
    this._queue = Promise.resolve();
  }

  _enqueue(fn) {
    const run = this._queue.then(async () => {
      if (this.dead) throw new Error('device link closed after a timeout: reconnect');
      try {
        return await fn();
      } catch (err) {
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
    this.t.open();
    await this.t.waitReady();
    await new Promise((r) => setTimeout(r, 350));
    // A previous session may have left the unit inside an import/edit bracket
    // (a failed send does exactly that). `FC` closes the bracket and `9D`
    // leaves the import session, after which the unit answers status polls
    // again. No reply is awaited here: older firmware ignores both.
    try {
      this.t.write(controlShort([0xfc, 0x00, 0x00]));
      this.t.write(controlShort([0x9d]));
    } catch {
      /* ignore */
    }
    await new Promise((r) => setTimeout(r, 150));
    const status = await this.poll();
    return status;
  }

  close() {
    // `9D` tells the unit to leave its remote/app screen (the official app and
    // SparkyMK2 send it on disconnect). Windows only for now: the macOS build
    // is stable and its disconnect path must not change without a test.
    if (process.platform === 'win32') {
      try {
        this.t.write(encodeShort(CH_CONTROL, Buffer.from([0x9d])));
      } catch {
        /* ignore */
      }
    }
    this.t.close();
  }

  async control(payload, what, timeout) {
    return this._enqueue(() => this._control(payload, what, timeout));
  }

  async _control(payload, what, timeout) {
    this.t.write(encodeShort(CH_CONTROL, payload));
    const msg = await this._awaitReply((m) => m.channel === CH_CONTROL && !m.short, what, timeout);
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
    if (r.kind !== 'status') throw new Error(`${what}: unexpected reply`);
    if (r.result === -1) {
      const err = new Error(`${what}: refused (${r.extra})`);
      err.errno = r.extra;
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
    const p = await this._control(Buffer.from([0xfe, 0x66, 0x00]), 'status poll');
    return {
      project: p[1] + 1,
      bank: p[3],
      pad: p[5] + 1,
      mode: p.length >= 13 ? p[12] : 0,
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
    return this._statusCall(pathRequest(volume, Op.FreeKb, ''), 'free space', timeout);
  }

  // ------------------------------------------------------------ write side

  async mkdir(volume, path) {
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
    return this._enqueue(() => this._rmdir(volume, path));
  }

  async _rmdir(volume, path) {
    await this._statusCall(pathRequest(volume, Op.Rmdir, path), 'rmdir');
  }

  /** Delete a file, or a folder and everything under it. */
  async deleteTree(volume, path, onProgress) {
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
    // Some firmware revisions erase the project but never send 0x12. Do not
    // hold the USB queue for two minutes: wait 20 s, then let reloadProject
    // and the occupancy check confirm whether the erase really happened.
    try {
      const reply = await this._controlReply(
        [0x92, 100, 0, 0, 0, 0, 0],
        0x12,
        'prepare restore',
        20000
      );
      if (reply.length > 1 && reply[1] !== 0) throw new Error(`prepare refused (${reply[1]})`);
    } catch (err) {
      if (!/timeout/i.test(String(err && err.message))) throw err;
    }
  }

  async reloadProject(index) {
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
    const h = await this._statusCall(pathRequest(volume, Op.Open, path), 'open');
    const chunks = [];
    let total = 0;
    const wantTotal = Math.min(st.size, limit);
    try {
      // The device flags the last frame of *one reply*, not the end of the
      // file. A 52 KB PADCONF arrives as several 20 KB frames: keep asking
      // until wantTotal bytes are read, otherwise the last 32 KB are silently
      // dropped (this truncated the project catalog and the cache signature).
      while (total < wantTotal) {
        const want = Math.min(BULK_READ, wantTotal - total);
        const flags = want > CHUNK ? FLAG_MULTI : 0;
        const arg = septets(want);
        arg[0] |= flags;
        this.t.write(encodeLong(CH_FILE, handleRequest(Op.Read, h, arg)));
        let got = 0;
        for (;;) {
          const msg = await this.t.waitFor((m) => m.channel === CH_FILE && !m.short, 'read');
          const r = parseReply(msg.payload);
          if (r.kind !== 'data' || r.data.length === 0) break;
          chunks.push(Buffer.from(r.data));
          total += r.data.length;
          got += r.data.length;
          if (r.last) break;
        }
        if (got === 0) break;
      }
    } finally {
      try {
        await this._statusCall(handleRequest(Op.Close, h, septets(0)), 'close');
      } catch { /* ignore */ }
    }
    return Buffer.concat(chunks);
  }

  /**
   * The 16 project slots with their stored name and *usable* sample count.
   * A PADCONF record only counts when its .SMP exists with the size recorded
   * in PADCONF; a phantom record or a zero-byte file must not show as a sample
   * (that made empty/broken projects look loadable).
   */
  async projectCatalog() {
    // Fast path: one parent listing + one PADCONF read per project. PADCONF
    // already carries the stored name and every used pad's .SMP size, so we
    // no longer stat each project folder or list its SMPL directory. That
    // removes ~32 USB round trips and makes the LIVE picker open quickly.
    const base = 'ROLAND/SP-404MKII';
    const present = new Set();
    try {
      const entries = await this.listDir('internal', base);
      for (const entry of entries) {
        if (entry.dir && /^PROJECT_\d{2}$/.test(entry.name)) present.add(entry.name);
      }
    } catch {
      /* listing unsupported: probe every slot below */
    }
    const out = [];
    for (let i = 1; i <= 16; i++) {
      const folder = `PROJECT_${String(i).padStart(2, '0')}`;
      if (present.size > 0 && !present.has(folder)) {
        out.push({ index: i, occupied: false, name: '', samples: 0, bytes: 0 });
        continue;
      }
      const dir = `${base}/${folder}`;
      let name = '';
      let samples = 0;
      let bytes = 0;
      try {
        const conf = await this.readBytes('internal', `${dir}/PADCONF.BIN`, 0xcb00);
        if (!conf || conf.length < 0xa0) {
          out.push({ index: i, occupied: false, name: '', samples: 0, bytes: 0 });
          continue;
        }
        const raw = conf.subarray(0x80, 0xa0).toString('latin1');
        name = raw.replace(/\0.*$/, '').trim();
        bytes = conf.length;
        const records = Math.min(160, Math.floor((conf.length - 0xa0) / 172));
        for (let r = 0; r < records; r++) {
          const size = conf.readUInt32BE(0xa0 + r * 172);
          if (size <= 0) continue;
          samples += 1;
          bytes += size;
        }
      } catch {
        out.push({ index: i, occupied: false, name: '', samples: 0, bytes: 0 });
        continue;
      }
      out.push({ index: i, occupied: true, name, samples, bytes });
    }
    return out;
  }

  async stat(volume, path) {
    return this._enqueue(() => this._stat(volume, path));
  }

  async _stat(volume, path) {
    const r = await this._fileCall(pathRequest(volume, Op.Stat, path), 'stat');
    if (r.kind === 'status') return null;
    if (r.data.length < 8) return null;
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
    const h = await this._statusCall(request(Op.OpenDir, septets(0), septets(bytes.length), bytes), 'opendir');
    const entries = [];
    try {
      for (let guard = 0; guard < 10000; guard++) {
        const r = await this._fileCall(handleRequest(Op.ReadDir, h, septets(0)), 'readdir');
        if (r.kind !== 'data') break;
        const d = r.data;
        const nameLen = d[4];
        const type = d[5];
        const name = d.subarray(6, 6 + nameLen).toString('latin1');
        if (name && name !== '.' && name !== '..') {
          entries.push({ name, dir: type === 4 });
        }
      }
    } finally {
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
    const h = await this._statusCall(pathRequest(volume, Op.Open, path), 'open');
    let total = 0;
    try {
      while (total < st.size) {
        // Ask for a large block in one request: the device answers with several
        // 20480-byte data frames and flags the last one.
        const want = Math.min(BULK_READ, st.size - total);
        const flags = want > CHUNK ? FLAG_MULTI : 0;
        const arg = septets(want);
        arg[0] |= flags;
        this.t.write(encodeLong(CH_FILE, handleRequest(Op.Read, h, arg)));
        let got = 0;
        for (;;) {
          const msg = await this.t.waitFor(
            (m) => m.channel === CH_FILE && !m.short,
            'read'
          );
          const r = parseReply(msg.payload);
          if (r.kind !== 'data' || r.data.length === 0) break;
          total += r.data.length;
          got += r.data.length;
          if (onChunk) onChunk(r.data, total, st.size);
          if (r.last) break;
        }
        // Never spin on the same failing request: report the stall instead.
        if (got === 0) {
          throw new Error(`MK2 read stalled at ${total}/${st.size} bytes (${path}).`);
        }
      }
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

module.exports = { findPorts, Mk2Link, VOLUME };
