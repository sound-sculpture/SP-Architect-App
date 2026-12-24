// Android bridge for the SP-404 MK2 USB link.
//
// The protocol engine is the desktop mk2-link.js, ported to run in the
// WebView (see android-mk2-protocol.js). This file only maps it to the
// window.spArchitectMk2 API used by the web app.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Buffer } from 'buffer';
import { Mk2Link, AndroidTransport, parseMk2PadState, parseMk2PadconfCatalog, virtualFiles } from './android-mk2-protocol.js';

const Mk2Usb = registerPlugin('Mk2Usb');
const SpaPower = registerPlugin('SpaPower');
if (Capacitor.getPlatform() === 'android') {
  // The shared app uses window.spaPower (Electron exposes the same shape).
  // Keep the screen awake during long card / SP-555 exports.
  window.spaPower = {
    block: () => SpaPower.block(),
    unblock: () => SpaPower.unblock(),
  };
}
const SpaFiles = registerPlugin('SpaFiles');

function cleanPath(value) {
  return String(value || '').replace(/^[/\\]+/, '');
}

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  return btoa(text);
}

function fromBase64(text) {
  const binary = atob(text || '');
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

class Mk2AndroidBridge {
  constructor() {
    this.link = null;
    this.device = null;
    this.padFrame = null;
    this.followTimer = null;
    this.followEnabled = false;
    this.followLastPad = null;
    this.followStatusHandlers = new Set();
    this.followPadHandlers = new Set();
    this.sendPadHandlers = new Set();
    this.progressHandlers = new Set();
    this.pullRoots = new Map();
    this.projectTokens = new Map();
    this.pullAbort = false;
    this.sendState = null;
    this.renderHandlers = new Set();
    this.backupHandlers = new Set();
    this.restoreHandlers = new Set();
    this.backupTokens = new Map();
    this.log = [];
    this.connectPromise = null;
    this.linkGeneration = 0;
    this.sessionSeq = 0;
    this.sessionId = 0;
    this.sessionFailure = null;
    this.sessionIncidents = [];
    this.sessionHistory = [];
    this.lastFailedSession = null;
    this.followToken = 0;
    this.followInFlight = null;
    this.lastTransportDiag = null;
    this.lastReadTrace = null;
    this.lastListTrace = null;
    this.padWriteLog = [];
    this.appVersion = '1.0.0-v14';
  }

  _linkHealthy() {
    const l = this.link;
    return !!(l && !l.dead && !l.closed && !l.t?.closed && !l.t?.error);
  }

  _linkIdentity() {
    return {
      generation: this.link?.t?.generation ?? null,
      linkGeneration: this.linkGeneration,
    };
  }

  _invalidatePadFrame(reason) {
    if (this.padFrame) this._log('padFrame invalidated', { reason });
    this.padFrame = null;
  }

  _logPadWrite(entry) {
    const rec = { at: new Date().toISOString(), ...this._linkIdentity(), ...entry };
    this.padWriteLog.push(rec);
    if (this.padWriteLog.length > 80) this.padWriteLog.shift();
    try {
      this._log(`padWrite ${entry.op || 'event'}`, {
        ok: entry.ok, reason: entry.reason, op: entry.op, project: entry.project,
        target: entry.target, padName: entry.padName, generation: rec.generation,
        label: entry.label, value: entry.value, error: entry.error, applied: entry.applied,
        expectedGeneration: entry.expectedGeneration, expectedLinkGeneration: entry.expectedLinkGeneration,
        currentGeneration: entry.currentGeneration, currentLinkGeneration: entry.currentLinkGeneration,
        phase: entry.phase, linkClosedAfter: entry.linkClosedAfter, failed: entry.failed,
      });
    } catch (e) { /* ignore */ }
    return rec;
  }

  _beginSession() {
    // If the old link recorded a failure that never went through
    // _recordFailure (e.g. a caught follow/pad transport error), fold it into
    // the previous session's history before opening the new session.
    let prevFailure = this.sessionFailure;
    if (!prevFailure && this.link?.lastFailure) {
      const lf = this.link.lastFailure;
      prevFailure = {
        sessionId: this.sessionId,
        at: lf.at || new Date().toISOString(),
        op: 'link',
        stage: lf.stage || 'operation',
        message: lf.message || 'link failure',
        code: lf.code ?? null,
        errno: lf.errno ?? null,
        context: null,
        linkFailure: lf,
        readTrace: (this.link.readTrace || []).slice(-80),
        listTrace: (this.link.listTrace || []).slice(-40),
        partial: lf.counters?.transport?.partialInfo ?? null,
        counters: lf.counters || null,
        padWriteLog: this.padWriteLog.slice(-40),
      };
      this.sessionIncidents.push(prevFailure);
      if (!this.lastFailedSession) this.lastFailedSession = prevFailure;
    }
    // Keep the first failure + detailed traces of the session being replaced:
    // Retry reconnects and opens a new session, which must not erase the
    // evidence of the previous incident.
    if (prevFailure || this.sessionIncidents.length) {
      this.sessionHistory.push({
        sessionId: this.sessionId,
        firstFailure: prevFailure || this.sessionIncidents[0],
        incidents: this.sessionIncidents.slice(-10),
        transport: this.lastTransportDiag,
      });
      if (this.sessionHistory.length > 8) this.sessionHistory.shift();
    }
    this.sessionSeq += 1;
    this.sessionId = this.sessionSeq;
    this.sessionFailure = null;
    this.sessionIncidents = [];
  }

  _rememberLink(link) {
    if (!link) return;
    try { this.lastTransportDiag = link.t?.diagnostics?.() ?? this.lastTransportDiag; } catch (e) { /* ignore */ }
    try { if (Array.isArray(link.readTrace)) this.lastReadTrace = link.readTrace.slice(-160); } catch (e) { /* ignore */ }
    try { if (Array.isArray(link.listTrace)) this.lastListTrace = link.listTrace.slice(-80); } catch (e) { /* ignore */ }
  }

  _recordFailure(op, err, context) {
    const transport = (() => { try { return this.link?.snapshotCounters?.() ?? null; } catch { return null; } })();
    const failure = {
      sessionId: this.sessionId,
      at: new Date().toISOString(),
      op,
      stage: err?.stage || op,
      message: String(err?.message || err),
      code: err?.deviceCode ?? null,
      errno: err?.errno ?? null,
      context: context || null,
      linkFailure: this.link?.lastFailure || null,
      // Snapshot the detailed traces with the failure itself: later Retry
      // sessions replace link.readTrace/listTrace.
      readTrace: (this.link?.readTrace || this.lastReadTrace || []).slice(-80),
      listTrace: (this.link?.listTrace || this.lastListTrace || []).slice(-40),
      partial: transport?.transport?.partialInfo ?? null,
      counters: transport,
      padWriteLog: this.padWriteLog.slice(-40),
    };
    // Keep every incident of the session (poll/close after the first failure),
    // but preserve the FIRST one as sessionFailure/lastFailedSession.
    this.sessionIncidents.push(failure);
    if (this.sessionIncidents.length > 20) this.sessionIncidents.shift();
    if (!this.sessionFailure) {
      this.sessionFailure = failure;
      this.lastFailedSession = failure;
      this._log(`failure ${op}`, { stage: failure.stage, message: failure.message });
    } else {
      this._log(`incident ${op}`, { stage: failure.stage, message: failure.message });
    }
    return this.sessionFailure;
  }
  _incidentFor(op, err, context) {
    return this._recordFailure(op, err, context);
  }

  _log(message, extra) {
    const line = `${new Date().toISOString()} ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}`;
    this.log.push(line);
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    try { console.info('[SPAMk2]', line); } catch (e) { /* ignore */ }
  }

  _emit(set, value) {
    for (const handler of set) {
      try { handler(value); } catch (e) { /* ignore */ }
    }
  }

  async ports() {
    try {
      const res = await Mk2Usb.list();
      return (res.devices || []).map((d) => ({ path: d.path, label: d.label }));
    } catch (e) {
      return [];
    }
  }

  async connect(devicePath) {
    if (this.connectPromise) return this.connectPromise;
    const run = this._connect(devicePath).finally(() => {
      if (this.connectPromise === run) this.connectPromise = null;
    });
    this.connectPromise = run;
    return run;
  }

  async _connect(devicePath) {
    this._invalidatePadFrame('reconnect');
    this._beginSession();
    let ports = [];
    try { ports = await this.ports(); } catch (e) { ports = []; }
    this._log('connect', { devicePath: devicePath || null, ports: ports.length });
    if (this.link && (!devicePath || this.link.device === devicePath)) {
      try {
        const status = await this.link.poll();
        if (this.link && this.link.connected !== false && !this.link.dead && !this.link.closed) {
          this.link.lastFailure = null;
          return { ok: true, device: this.link.device, status, reused: true, linkGeneration: this.linkGeneration };
        }
      } catch (e) {
        this._log('reuse failed, reconnecting', { error: String(e?.message || e) });
      }
      const old = this.link;
      this._rememberLink(old);
      this.link = null;
      this.device = null;
      this.linkGeneration += 1;
      try { await old.close(); } catch (ignored) {}
    }
    if (this.link) {
      const old = this.link;
      this._rememberLink(old);
      this.link = null;
      this.device = null;
      this.linkGeneration += 1;
      try { await old.close(); } catch (ignored) {}
    }
    if (!ports.length) return { ok: false, reason: 'no-port' };
    const target = devicePath || ports[0].path;
    const transport = new AndroidTransport(target, Mk2Usb);
    const link = new Mk2Link(target, { transport });
    const generation = ++this.linkGeneration;
    link.setRawHandler((msg) => {
      if (generation !== this.linkGeneration || this.link !== link) return;
      if (msg.channel === 5 && !msg.short) {
        const parsed = parseMk2PadState(msg.payload);
        if (parsed) {
          this.padFrame = { buf: Buffer.from(msg.payload), parsed, ts: Date.now() };
          const key = JSON.stringify(parsed);
          if (key !== this.followLastPad) {
            this.followLastPad = key;
            this._emit(this.followPadHandlers, parsed);
          }
        }
      }
    });
    try {
      const status = await link.connect();
      if (generation !== this.linkGeneration) {
        try { await link.close(); } catch (ignored) {}
        return { ok: false, reason: 'cancelled', message: 'Connection superseded.' };
      }
      this.link = link;
      this.device = target;
      this._log('connected', { device: target, generation });
      return { ok: true, device: target, status, linkGeneration: generation };
    } catch (err) {
      const failure = this._recordFailure('connect', err, { devicePath: target });
      this._log('connect failed', { error: failure.message });
      try { await link.close(); } catch (ignored) {}
      return { ok: false, reason: 'connect-failed', message: failure.message };
    }
  }

  async disconnect() {
    this.linkGeneration += 1;
    this.followToken += 1;
    this.followEnabled = false;
    if (this.followTimer) clearTimeout(this.followTimer);
    this.followTimer = null;
    try { if (this.followInFlight) await this.followInFlight; } catch (e) { /* ignore */ }
    this.followInFlight = null;
    const old = this.link;
    this._rememberLink(old);
    this.link = null;
    this.device = null;
    if (old) {
      this._log('disconnect');
      try { await old.close(); } catch (e) { /* ignore */ }
      this._rememberLink(old);
    }
    this.padFrame = null;
    return { ok: true };
  }

  async _nativeDiagnostics() {
    try { return await Mk2Usb.diagnostics?.() ?? null; }
    catch (e) { return { error: String(e?.message || e) }; }
  }

  _transportSnapshot() {
    try { return this.link?.t?.diagnostics?.() ?? null; }
    catch (e) { return { error: String(e?.message || e) }; }
  }

  _linkState() {
    const link = this.link;
    if (!link) {
      return {
        present: false, connected: false, dead: false, closed: true,
        transportClosed: true, transportError: null,
      };
    }
    return {
      present: true,
      connected: link.connected === true,
      dead: !!link.dead,
      closed: !!link.closed,
      transportClosed: !!link.t?.closed,
      transportError: link.t?.error ? String(link.t.error) : null,
    };
  }

  async diag() {
    const started = Date.now();
    const ports = await this.ports();
    const linkState = this._linkState();
    const nativeBefore = await this._nativeDiagnostics();
    const linkLive = !!(this.link && linkState.connected && !linkState.dead && !linkState.closed && !linkState.transportClosed && !linkState.transportError && nativeBefore?.connected !== false);
    const report = {
      app: {
        version: this.appVersion,
        build: this.appVersion,
        platform: 'android',
        userAgent: (typeof navigator !== 'undefined' ? navigator.userAgent : ''),
        sessionId: this.sessionId,
        generatedAt: new Date().toISOString(),
      },
      platform: 'android',
      ports,
      connected: linkLive,
      device: this.link ? this.device : null,
      linkState: linkState,
      probes: [],
      probeDurationMs: null,
      log: this.log.slice(-160),
      transportBefore: this._transportSnapshot() || this.lastTransportDiag,
      nativeBefore,
      transport: null,
      native: null,
      lastFailedSession: this.lastFailedSession,
      linkFailure: this.link?.lastFailure || this.sessionFailure || null,
      readTrace: (this.link?.readTrace || this.lastReadTrace || []).slice(-160),
      listTrace: (this.link?.listTrace || this.lastListTrace || []).slice(-80),
      sessionIncidents: this.sessionIncidents.slice(-20),
      sessionHistory: this.sessionHistory.slice(-8),
      padWriteLog: this.padWriteLog.slice(-80),
      transport: this._transportSnapshot() || this.lastTransportDiag,
    };
    const probe = async (label, fn, optional = false) => {
      const t0 = Date.now();
      try {
        // Await the probe first, then compute its duration: in v8 the
        // duration of the object literal was evaluated before `await fn()`.
        const value = await fn();
        report.probes.push({ label, ok: true, ms: Date.now() - t0, value, ...(optional ? { optional: true } : {}) });
      } catch (err) {
        report.probes.push({
          label, ok: false, ms: Date.now() - t0,
          error: String(err?.message || err), errno: err?.errno,
          ...(optional ? { optional: true } : {}),
        });
      }
    };
    if (!linkLive) {
      this._log('diag requested while link is not active');
      report.transportAfter = this._transportSnapshot() || this.lastTransportDiag;
      if (this.link) report.transport = this._transportSnapshot();
      report.native = nativeBefore;
      report.nativeAfter = await this._nativeDiagnostics();
      report.probeDurationMs = Date.now() - started;
      report.probesOk = false;
      return { ok: false, reason: this.link ? 'link-inactive' : 'not-connected', report };
    }
    this._log('diag start');
    let selected = null;
    await probe('status poll', async () => {
      selected = await this.link.poll();
      return selected;
    });
    await probe('pad block selected', async () => {
      if (!selected) throw new Error('no status');
      const padIndex = selected.bank * 16 + (selected.pad - 1);
      const block = await this.link.padBlock(padIndex);
      const parsed = parseMk2PadState(block, padIndex);
      return { padIndex, length: block.length, occupied: parsed?.occupied ?? null, state: parsed };
    });
    await probe('free internal', () => this.link.freeKbFor('internal'));
    await probe('free card', () => this.link.freeKbFor('card'), true);
    for (const path of ['/SP404REMOTE//', '/SP404REMOTE///', '/SP404REMOTE///ROLAND', '/SP404REMOTE///ROLAND/SP-404MKII']) {
      await probe(`list ${path}`, async () => {
        const entries = await this.link.listPath(path, false);
        return { count: entries.length, names: entries.slice(0, 10).map((e) => e.name + (e.dir ? '/' : '')) };
      });
    }
    report.transport = this._transportSnapshot();
    report.native = await this._nativeDiagnostics();
    report.transportAfter = this._transportSnapshot();
    report.nativeAfter = await this._nativeDiagnostics();
    report.probeDurationMs = Date.now() - started;
    report.probesOk = report.probes.every((p) => p.ok || p.optional);
    report.optionalProbeFailures = report.probes.filter((p) => !p.ok && p.optional).length;
    return { ok: true, report };
  }

  async list(volume, relPath) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try {
      const entries = await this.link.listDir(volume === 'card' ? 'card' : 'internal', relPath || '');
      return { ok: true, entries };
    } catch (err) {
      return { ok: false, reason: 'list-failed', message: String(err?.message || err), errno: err?.errno };
    }
  }

  async freeSpace(volume) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try {
      return { ok: true, freeKb: await this.link.freeKbFor(volume === 'card' ? 'card' : 'internal') };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async padState() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    if (!this._linkHealthy()) {
      this._invalidatePadFrame('link-inactive');
      return { ok: false, reason: 'link-inactive', message: 'USB link is closed; reconnect before capturing the pad.' };
    }
    const id = this._linkIdentity();
    try {
      // Fresh status + block without changing the hardware selection. The old
      // cached padFrame (possibly minutes old, other pad, other project or
      // previous USB generation) is never returned as a write target.
      const status = await this.link.poll();
      const padIndex = status.bank * 16 + (status.pad - 1);
      const block = await this.link.padBlock(padIndex);
      const parsed = parseMk2PadState(block, padIndex);
      if (!parsed) return { ok: false, reason: 'no-frame' };
      const parsedIndex = (parsed.bank.charCodeAt(0) - 65) * 16 + (parsed.pad - 1);
      // Re-check link identity after the awaited reads: if a reconnect
      // happened meanwhile the capture belongs to the old generation only.
      const idAfter = this._linkIdentity();
      if (idAfter.generation !== id.generation || idAfter.linkGeneration !== id.linkGeneration) {
        this._invalidatePadFrame('generation-changed');
        return { ok: false, reason: 'stale-capture', message: 'USB link changed during capture; Capture again.' };
      }
      if (parsedIndex !== padIndex || parsed.bank !== String.fromCharCode(65 + status.bank) || parsed.pad !== status.pad) {
        this._logPadWrite({
          op: 'padState', ok: false, reason: 'identity-mismatch', project: status.project,
          target: padIndex, parsed: { bank: parsed.bank, pad: parsed.pad },
          selected: { bank: String.fromCharCode(65 + status.bank), pad: status.pad },
        });
        return { ok: false, reason: 'identity-mismatch', message: 'Pad block does not match the selected pad; Capture again.' };
      }
      this.padFrame = {
        buf: block, parsed, ts: Date.now(), project: status.project, padIndex,
        generation: id.generation, linkGeneration: id.linkGeneration,
      };
      this._logPadWrite({
        op: 'padState', ok: true, project: status.project, target: padIndex,
        padName: `${String.fromCharCode(65 + status.bank)}-${status.pad}`,
        occupied: parsed.occupied, gate: parsed.gate, loop: parsed.loop, reverse: parsed.reverse,
        bytes: block.length,
      });
      return {
        ok: true, pad: parsed, length: block.length, ageMs: 0,
        project: status.project, padIndex, generation: id.generation,
        linkGeneration: id.linkGeneration, status, fresh: true,
      };
    } catch (err) {
      const failure = this._recordFailure('padState', err, { ...id });
      this._invalidatePadFrame('pad-state-error');
      return { ok: false, reason: 'error', message: failure.message };
    }
  }

  async padRead(padIndex) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    if (!this._linkHealthy()) return { ok: false, reason: 'link-inactive' };
    if (!Number.isInteger(padIndex) || padIndex < 0 || padIndex > 159) {
      return { ok: false, reason: 'no-pad' };
    }
    const id = this._linkIdentity();
    try {
      await this.link.selectPad(padIndex);
      const status = await this.link.poll();
      if (status.bank * 16 + (status.pad - 1) !== padIndex) {
        return { ok: false, reason: 'selection-moved', message: 'The selected pad moved on the MK2.' };
      }
      const block = await this.link.padBlock(padIndex);
      const parsed = parseMk2PadState(block, padIndex);
      if (!parsed) return { ok: false, reason: 'no-frame' };
      const parsedIndex = (parsed.bank.charCodeAt(0) - 65) * 16 + (parsed.pad - 1);
      if (parsedIndex !== padIndex) return { ok: false, reason: 'identity-mismatch' };
      this.padFrame = {
        buf: block, parsed, ts: Date.now(), project: status.project, padIndex,
        generation: id.generation, linkGeneration: id.linkGeneration,
      };
      return { ok: true, pad: parsed, project: status.project, generation: id.generation };
    } catch (err) {
      const failure = this._recordFailure('padRead', err, { padIndex, ...id });
      return { ok: false, reason: 'error', message: failure.message };
    }
  }

  async padWrite(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    if (!this._linkHealthy()) {
      this._invalidatePadFrame('link-closed');
      this._logPadWrite({ op: 'refuse', ok: false, reason: 'link-closed', target: request?.padIndex ?? null });
      return { ok: false, reason: 'link-closed', message: 'USB link is closed; reconnect before writing.' };
    }
    const req = request || {};
    const id = this._linkIdentity();
    const captureBound = req.requireSelected === true;
    const expLink = req.expectedLinkGeneration;
    // Capture-bound writes (diagnostics capture form) must prove which USB
    // connection they belong to. A missing or stale linkGeneration is refused
    // before any status read or pad command.
    if (captureBound && !Number.isInteger(expLink)) {
      const rec = this._logPadWrite({
        op: 'refuse', ok: false, reason: 'stale-capture', target: req.padIndex ?? null,
        expectedLinkGeneration: expLink ?? null, expectedGeneration: req.expectedGeneration ?? null,
        currentLinkGeneration: id.linkGeneration, currentGeneration: id.generation,
        identityError: 'missing-link-generation',
      });
      return {
        ok: false, reason: 'stale-capture',
        message: 'Capture has no USB link identity; Capture again before writing.',
        expectedLinkGeneration: expLink ?? null, linkGeneration: id.linkGeneration,
        diagnostic: rec,
      };
    }
    if (Number.isInteger(expLink) && expLink !== id.linkGeneration) {
      const rec = this._logPadWrite({
        op: 'refuse', ok: false, reason: 'stale-capture', target: req.padIndex ?? null,
        expectedLinkGeneration: expLink, expectedGeneration: req.expectedGeneration ?? null,
        currentLinkGeneration: id.linkGeneration, currentGeneration: id.generation,
      });
      return {
        ok: false, reason: 'stale-capture',
        message: `Capture is from USB link ${expLink}; current is ${id.linkGeneration}. Capture again.`,
        expectedLinkGeneration: expLink, linkGeneration: id.linkGeneration,
        diagnostic: rec,
      };
    }
    if (Number.isInteger(req.expectedGeneration) && req.expectedGeneration !== id.generation) {
      const rec = this._logPadWrite({
        op: 'refuse', ok: false, reason: 'stale-capture', target: req.padIndex ?? null,
        expectedGeneration: req.expectedGeneration, expectedLinkGeneration: expLink ?? null,
        currentGeneration: id.generation, currentLinkGeneration: id.linkGeneration,
      });
      return {
        ok: false, reason: 'stale-capture',
        message: `Capture is from USB generation ${req.expectedGeneration}; current is ${id.generation}. Capture again.`,
        expectedLinkGeneration: expLink ?? null, linkGeneration: id.linkGeneration,
        diagnostic: rec,
      };
    }
    // Re-check the awaited reads: a disconnect/reconnect during poll or pre-read
    // must never let the old capture emit a parameter command.
    const checkLinkIdentity = (phase) => {
      const cur = this._linkIdentity();
      const linkChanged = Number.isInteger(req.expectedLinkGeneration) && cur.linkGeneration !== req.expectedLinkGeneration;
      const genChanged = Number.isInteger(req.expectedGeneration) && cur.generation !== req.expectedGeneration;
      if (!linkChanged && !genChanged) return null;
      const rec = this._logPadWrite({
        op: 'refuse', ok: false, reason: 'stale-capture', phase,
        target: req.padIndex ?? null,
        expectedLinkGeneration: req.expectedLinkGeneration ?? null,
        expectedGeneration: req.expectedGeneration ?? null,
        currentLinkGeneration: cur.linkGeneration, currentGeneration: cur.generation,
      });
      this._invalidatePadFrame('generation-changed');
      const detail = linkChanged
        ? `link ${req.expectedLinkGeneration} -> ${cur.linkGeneration}`
        : `USB gen ${req.expectedGeneration} -> ${cur.generation}`;
      return {
        ok: false, reason: 'stale-capture',
        message: `USB link changed during write (${detail}); Capture again.`,
        expectedLinkGeneration: req.expectedLinkGeneration ?? null,
        linkGeneration: cur.linkGeneration,
        expectedGeneration: req.expectedGeneration ?? null,
        generation: cur.generation,
        diagnostic: rec,
      };
    };
    let status;
    try {
      status = await this.link.poll();
    } catch (err) {
      const failure = this._recordFailure('padWrite', err, { operation: 'status', ...id });
      this._invalidatePadFrame('status-failed');
      return { ok: false, reason: 'status-failed', message: failure.message, linkClosedAfter: !this._linkHealthy() };
    }
    const staleAfterPoll = checkLinkIdentity('after-poll');
    if (staleAfterPoll) return staleAfterPoll;
    const selectedIndex = status.bank * 16 + (status.pad - 1);
    let padIndex = Number.isInteger(req.padIndex) ? req.padIndex : null;
    if (padIndex === null) padIndex = selectedIndex;
    if (padIndex < 0 || padIndex > 159) {
      this._logPadWrite({ op: 'refuse', ok: false, reason: 'no-pad', target: padIndex });
      return { ok: false, reason: 'no-pad' };
    }
    const bankLetter = String.fromCharCode(65 + Math.floor(padIndex / 16));
    const padNumber = (padIndex % 16) + 1;
    const targetName = `${bankLetter}-${padNumber}`;
    if (req.expectedProject != null && status.project !== req.expectedProject) {
      const rec = this._logPadWrite({ op: 'refuse', ok: false, reason: 'project-mismatch', project: status.project, expectedProject: req.expectedProject, target: padIndex, padName: targetName });
      return { ok: false, reason: 'project-mismatch', project: status.project, message: `Capture target is PROJECT_${String(req.expectedProject).padStart(2, '0')} but the MK2 is on PROJECT_${String(status.project).padStart(2, '0')}. Capture again.`, diagnostic: rec };
    }
    if (req.requireSelected === true && padIndex !== selectedIndex) {
      const selectedName = `${String.fromCharCode(65 + status.bank)}-${status.pad}`;
      const rec = this._logPadWrite({ op: 'refuse', ok: false, reason: 'selection-moved', project: status.project, target: padIndex, padName: targetName, selected: selectedName });
      return { ok: false, reason: 'selection-moved', project: status.project, selectedPad: selectedName, message: `The MK2 selection is ${selectedName}, not ${targetName}. Capture again.`, diagnostic: rec };
    }
    // Fresh read of the target pad BEFORE any parameter write; never select
    // or refresh the hardware while validating.
    let block;
    let last;
    try {
      block = await this.link.padBlock(padIndex);
      last = parseMk2PadState(block, padIndex);
    } catch (err) {
      const failure = this._recordFailure('padWrite', err, { operation: 'pre-read', project: status.project, padIndex, padName: targetName, ...id });
      this._logPadWrite({ op: 'pre-read', ok: false, project: status.project, target: padIndex, padName: targetName, error: failure.message });
      return { ok: false, reason: 'write-failed', message: failure.message, padIndex, project: status.project, applied: [], linkClosedAfter: !this._linkHealthy() };
    }
    const staleAfterPreRead = checkLinkIdentity('after-pre-read');
    if (staleAfterPreRead) return staleAfterPreRead;
    if (!last) {
      return { ok: false, reason: 'readback-failed', message: 'Could not parse the target pad block.', padIndex, project: status.project, applied: [] };
    }
    const freshIndex = (last.bank.charCodeAt(0) - 65) * 16 + (last.pad - 1);
    if (freshIndex !== padIndex) {
      const rec = this._logPadWrite({ op: 'refuse', ok: false, reason: 'identity-mismatch', project: status.project, target: padIndex, parsed: { bank: last.bank, pad: last.pad } });
      return { ok: false, reason: 'identity-mismatch', message: `Pad block returned ${last.bank}-${last.pad} instead of ${targetName}.`, diagnostic: rec };
    }
    if (!last.occupied) {
      const rec = this._logPadWrite({ op: 'refuse', ok: false, reason: 'empty-pad', project: status.project, target: padIndex, padName: targetName });
      return {
        ok: false, reason: 'empty-pad', occupied: false, padIndex, project: status.project,
        state: last, message: `Pad ${targetName} is empty on the MK2; nothing written.`, diagnostic: rec,
      };
    }
    const writes = [];
    const add = (paramId, value, label) => writes.push({ paramId, value: value | 0, label });
    const flagsTouched = typeof req.fixedVelocity === 'boolean' || Number.isFinite(req.chromaticMode);
    if (Number.isFinite(req.volume)) add(0x69, req.volume, 'volume');
    if (typeof req.gate === 'boolean') add(0x6a, req.gate ? 1 : 0, 'gate');
    if (typeof req.loop === 'boolean') add(0x6b, req.loop ? 1 : 0, 'loop');
    if (req.pingPong === true && req.loop !== true) add(0x6b, 1, 'loop-for-pingpong');
    if (Number.isFinite(req.muteGroup)) add(0x6d, req.muteGroup, 'mute');
    if (Number.isFinite(req.bpm)) add(0x6f, req.bpm, 'bpm');
    if (Number.isFinite(req.pitch)) add(0x73, req.pitch, 'pitch');
    if (Number.isFinite(req.fine)) add(0x74, req.fine, 'fine');
    if (typeof req.reverse === 'boolean' || typeof req.pingPong === 'boolean') {
      const reverse = typeof req.reverse === 'boolean' ? req.reverse : !!last.reverse;
      const pingPong = typeof req.pingPong === 'boolean' ? req.pingPong : !!last.pingPong;
      add(0x75, pingPong ? (reverse ? 3 : 2) : reverse ? 1 : 0, 'direction');
    }
    if (Number.isFinite(req.pan)) add(0x78, Math.max(13, Math.min(115, req.pan)), 'pan');
    if (Number.isFinite(req.linkGroup)) add(0x79, req.linkGroup, 'link');
    if (Number.isFinite(req.bus)) add(0x7a, req.bus, 'bus');
    if (Number.isFinite(req.release)) add(0x7f, req.release, 'release');
    if (typeof req.bpmSync === 'boolean') add(0x6e, req.bpmSync ? 1 : 0, 'bpmSync');
    if (flagsTouched) {
      let flags = last.flags ?? 0;
      if (typeof req.fixedVelocity === 'boolean') flags = req.fixedVelocity ? flags | 0x01 : flags & ~0x01;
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
    const vinyl = typeof req.vinyl === 'boolean' ? req.vinyl : !!last.vinyl;
    const pitch = Number.isFinite(req.pitch) ? req.pitch : (last.pitch ?? 0);
    const fine = Number.isFinite(req.fine) ? req.fine : (last.fine ?? 0);
    const pitchTouched = Number.isFinite(req.pitch) || Number.isFinite(req.fine);
    const timeStretch = Number.isFinite(req.timeStretch)
      ? Math.max(5000, Math.min(15000, Math.round(req.timeStretch))) : null;
    if (typeof req.vinyl === 'boolean' || (vinyl && pitchTouched)) {
      if (!Number.isFinite(req.pitch)) add(0x73, pitch, 'pitch');
      if (!Number.isFinite(req.fine)) add(0x74, fine, 'fine');
    }
    if (vinyl) {
      if (pitchTouched || typeof req.vinyl === 'boolean') {
        const semis = Math.max(-12, Math.min(7, pitch + fine / 100));
        const speed = Math.max(5000, Math.min(15000, Math.round(10000 * Math.pow(2, semis / 12))));
        add(0x77, 1, 'vinyl-pre');
        add(0x76, speed, 'speed');
      }
    } else if (typeof req.vinyl === 'boolean' && req.vinyl === false) {
      add(0x77, 0, 'vinyl-pre');
      add(0x76, timeStretch ?? 10000, 'speed');
    } else if (timeStretch !== null && !vinyl) {
      add(0x76, timeStretch, 'timeStretch');
    }
    if (typeof req.vinyl === 'boolean') add(0x77, req.vinyl ? 1 : 0, 'vinyl');
    if (!writes.length) return { ok: false, reason: 'no-params' };
    const applied = [];
    const steps = [];
    let firstFailure = null;
    let firstFailed = null;
    for (const w of writes) {
      try {
        const echo = await this.link.setPadParam(w.paramId, padIndex, w.value);
        const echoHex = Buffer.isBuffer(echo) ? echo.toString('hex') : null;
        steps.push({ paramId: w.paramId, label: w.label, value: w.value, ok: true, echo: echoHex });
        applied.push(w.label);
        this._logPadWrite({
          op: 'setPadParam', ok: true, project: status.project, target: padIndex, padName: targetName,
          paramId: w.paramId, label: w.label, value: w.value, echo: echoHex,
        });
      } catch (err) {
        steps.push({ paramId: w.paramId, label: w.label, value: w.value, ok: false, error: String(err?.message || err) });
        firstFailed = { paramId: w.paramId, label: w.label, value: w.value, echo: null, error: String(err?.message || err) };
        firstFailure = this._recordFailure('padWrite', err, {
          operation: 'setPadParam', project: status.project, padIndex, padName: targetName,
          paramId: w.paramId, label: w.label, value: w.value, echo: null, ...id,
        });
        this._logPadWrite({
          op: 'setPadParam', ok: false, project: status.project, target: padIndex, padName: targetName,
          paramId: w.paramId, label: w.label, value: w.value, error: String(err?.message || err),
        });
        break;
      }
    }
    if (firstFailure) {
      let readback = null;
      let readbackError = null;
      if (this._linkHealthy()) {
        try {
          const b = await this.link.padBlock(padIndex);
          readback = parseMk2PadState(b, padIndex);
        } catch (e) { readbackError = String(e?.message || e); }
      }
      const linkClosedAfter = !this._linkHealthy();
      this._logPadWrite({
        op: 'result', ok: false, reason: 'write-failed', project: status.project,
        target: padIndex, padName: targetName, applied, failed: firstFailed,
        readback: readback ? { gate: readback.gate, loop: readback.loop, reverse: readback.reverse, occupied: readback.occupied } : null,
        readbackError, linkClosedAfter,
      });
      return {
        ok: false, reason: 'write-failed', message: firstFailure.message,
        padIndex, project: status.project, generation: id.generation, linkGeneration: id.linkGeneration,
        applied, steps, failed: firstFailed, state: readback,
        linkClosedAfter, linkState: this._linkState(),
        errors: readbackError ? [{ op: 'readback', error: readbackError }] : [],
      };
    }
    // Readback BEFORE selectPad/fireRefreshPad; record every step result.
    let afterBlock;
    let after;
    try {
      afterBlock = await this.link.padBlock(padIndex);
      after = parseMk2PadState(afterBlock, padIndex);
      if (!after) throw new Error('empty pad block');
    } catch (err) {
      const failure = this._recordFailure('padWrite', err, { operation: 'readback', project: status.project, padIndex, applied, ...id });
      this._logPadWrite({ op: 'readback', ok: false, project: status.project, target: padIndex, padName: targetName, applied, error: failure.message });
      return {
        ok: false, reason: 'readback-failed', message: failure.message,
        padIndex, project: status.project, generation: id.generation, linkGeneration: id.linkGeneration, applied, steps, state: null,
        linkClosedAfter: !this._linkHealthy(), linkState: this._linkState(),
      };
    }
    const afterIndex = (after.bank.charCodeAt(0) - 65) * 16 + (after.pad - 1);
    if (afterIndex !== padIndex) {
      return { ok: false, reason: 'readback-mismatch', message: `Readback returned ${after.bank}-${after.pad} instead of ${targetName}.`, applied, steps, state: after, generation: id.generation, linkGeneration: id.linkGeneration };
    }
    const errors = [];
    try { await this.link.selectPad(padIndex); }
    catch (e) {
      const error = String(e?.message || e);
      errors.push({ op: 'selectPad', error });
      this._logPadWrite({ op: 'selectPad', ok: false, project: status.project, target: padIndex, padName: targetName, error });
    }
    try { await this.link.fireRefreshPad(padIndex); }
    catch (e) {
      const error = String(e?.message || e);
      errors.push({ op: 'fireRefreshPad', error });
      this._logPadWrite({ op: 'fireRefreshPad', ok: false, project: status.project, target: padIndex, padName: targetName, error });
    }
    const linkClosedAfter = !this._linkHealthy();
    this.padFrame = {
      buf: afterBlock, parsed: after, ts: Date.now(), project: status.project, padIndex,
      generation: id.generation, linkGeneration: id.linkGeneration,
    };
    const readbackState = {
      gate: after.gate, loop: after.loop, reverse: after.reverse,
      occupied: after.occupied,
    };
    this._logPadWrite({
      op: 'result', ok: true, project: status.project, target: padIndex, padName: targetName,
      applied, steps, state: readbackState, linkClosedAfter, errors,
    });
    return {
      ok: true, padIndex, project: status.project, generation: id.generation, linkGeneration: id.linkGeneration,
      applied, steps, state: after, bytes: afterBlock.length,
      linkClosedAfter, linkState: this._linkState(), errors,
    };
  }

  async sendPad(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    const smp = Buffer.from(req.smp || []);
    const block = Buffer.from(req.block || []);
    if (!smp.length || block.length < 199) return { ok: false, reason: 'bad-payload' };
    let status;
    try { status = await this.link.poll(); } catch { return { ok: false, reason: 'not-connected' }; }
    const project = status.project;
    const bank = Math.floor(pad / 16);
    const inBank = pad % 16;
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/SMPL`;
    const file = `${dir}/BANK${bank + 1}-${String(inBank + 1).padStart(2, '0')}.SMP`;
    let backupSmp = null;
    let backupBlock = null;
    let backupParsed = null;
    try {
      const st = await this.link.stat('internal', file);
      if (st && st.size > 0) backupSmp = await this.link.readWholeFile('internal', file);
      backupBlock = await this.link.padBlock(pad);
      backupParsed = backupBlock ? parseMk2PadState(backupBlock, pad) : null;
    } catch (e) { /* empty target */ }
    const progress = (sent, total) => this._emit(this.sendPadHandlers, { padIndex: pad, sent, total });
    try {
      await this.link.importBracketStart();
      await this.link.allocatePad(pad);
      await this.link.writeFile('internal', file, smp, progress);
      await this.link.sendPadBlock(block);
      await this.link.refreshPad(pad);
      await this.link.importBracketEnd();
      for (const [paramId, value] of [
        [0x8a, Number.isFinite(req.groove) ? Math.max(0, Math.min(8, req.groove)) : null],
        [0x8b, Number.isFinite(req.rate) ? Math.max(-7, Math.min(7, req.rate)) : null],
        [0x8c, Number.isFinite(req.humanize) ? Math.max(0, Math.min(3, req.humanize)) : null],
      ]) {
        if (value === null) continue;
        try { await this.link.setPadParam(paramId, pad, value); } catch (e) { /* best effort */ }
      }
      try { await this.link.refreshPad(pad); } catch (e) { /* best effort */ }
      const st = await this.link.stat('internal', file);
      const after = await this.link.padBlock(pad);
      const parsed = parseMk2PadState(after, pad);
      if (parsed) this.padFrame = { buf: after, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, project, size: st ? st.size : null, state: parsed };
    } catch (err) {
      try {
        if (backupSmp) await this.link.writeFile('internal', file, backupSmp);
        else await this.link.unlink('internal', file);
        if (backupBlock) {
          await this.link.sendPadBlock(backupBlock.subarray(0, 199));
          await this.link.refreshPad(pad);
        }
        await this.link.importBracketEnd();
      } catch (e) { /* best effort */ }
      return { ok: false, reason: 'write-failed', message: String(err?.message || err), restored: !!backupSmp };
    }
  }

  async deletePad(padIndex) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const pad = Number(padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try {
      await this.link.deletePadSample(pad);
      const block = await this.link.padBlock(pad).catch(() => null);
      const parsed = block ? parseMk2PadState(block, pad) : null;
      if (parsed) this.padFrame = { buf: block, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, state: parsed };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async renamePad(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const pad = Number(request?.padIndex);
    const name = String(request?.name || '').trim().slice(0, 23);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    if (!name) return { ok: false, reason: 'bad-name' };
    try {
      await this.link.renamePadSample(pad, name);
      const block = await this.link.padBlock(pad).catch(() => null);
      const parsed = block ? parseMk2PadState(block, pad) : null;
      if (parsed) this.padFrame = { buf: block, parsed, ts: Date.now() };
      return { ok: true, padIndex: pad, name, state: parsed };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async bankSelect(bankIndex) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const bank = Number(bankIndex);
    if (!Number.isInteger(bank) || bank < 0 || bank > 9) return { ok: false, reason: 'bad-bank' };
    try {
      await this.link.setGlobalParam(0x00, bank);
      return { ok: true, bank };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async bankFlags(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const bank = Number(req.bank);
    if (!Number.isInteger(bank) || bank < 0 || bank > 9) return { ok: false, reason: 'bad-bank' };
    const base = bank * 16;
    const valueAt = (v, p) => Array.isArray(v) ? (v[p] ? 1 : 0) : (v ? 1 : 0);
    try {
      for (let p = 0; p < 16; p++) {
        if (req.gate !== undefined) await this.link.firePadParam(0x6a, base + p, valueAt(req.gate, p));
        if (req.loop !== undefined) await this.link.firePadParam(0x6b, base + p, valueAt(req.loop, p));
      }
      return { ok: true, bank, pads: 16 };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async selectPad(padIndex) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const pad = Number(padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try { await this.link.selectPad(pad); return { ok: true, padIndex: pad }; }
    catch (err) { return { ok: false, reason: 'write-failed', message: String(err?.message || err) }; }
  }

  async preview(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const pad = Number(request?.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try { await this.link.previewPad(pad, !!request?.play); return { ok: true }; }
    catch (err) { return { ok: false, reason: 'write-failed', message: String(err?.message || err) }; }
  }

  async waveform(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const pad = Number(req.padIndex);
    if (!Number.isInteger(pad) || pad < 0 || pad > 159) return { ok: false, reason: 'bad-pad' };
    try {
      const channels = Number(req.channels) === 2 ? 2 : 1;
      const rawPairs = await this.link.padWaveform(pad, channels, Number(req.sizeBytes) || 0);
      if (!rawPairs.length) return { ok: false, reason: 'no-peaks' };
      const pairs = rawPairs.map((v) => Math.max(-1, Math.min(1, Number(v) / 32768)));
      const points = pairs.length / 2;
      const wave = [];
      for (let i = 0; i < points; i++) wave.push(Math.max(Math.abs(pairs[i * 2]), Math.abs(pairs[i * 2 + 1])));
      return { ok: true, peaks: pairs, wave };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async selectProject(index) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, message: 'Invalid project slot.' };
    try {
      this._invalidatePadFrame('select-project');
      await this.link.selectProject(n - 1);
      const deadline = Date.now() + 15000;
      for (;;) {
        const status = await this.link.poll();
        if (status.project === n) return { ok: true, project: n };
        if (Date.now() > deadline) return { ok: false, message: 'The device did not switch to the project.' };
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async renameProject(index, name) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, message: 'Invalid project slot.' };
    const clean = String(name || '').trim().slice(0, 31);
    if (!clean) return { ok: false, message: 'The name is empty.' };
    if (/[^\x20-\x7e]/.test(clean)) return { ok: false, message: 'Only printable ASCII characters are allowed.' };
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(n).padStart(2, '0')}`;
    const padconf = `${dir}/PADCONF.BIN`;
    try {
      const status = await this.link.poll();
      if (status.mode === 4) return { ok: false, reason: 'playing', message: 'Stop playback on the MK2 first.' };
      const st = await this.link.stat('internal', padconf);
      if (!st) return { ok: false, reason: 'empty', message: 'This project is empty; add a sample before naming it.' };
      const previous = await this.link.readWholeFile('internal', padconf);
      if (previous.length < 0x80 + 32) return { ok: false, reason: 'invalid', message: 'Invalid PADCONF.BIN.' };
      if (previous.length >= 9 && previous[8] < 3) return { ok: false, reason: 'old-version', message: 'This project was saved by older firmware and cannot hold a name.' };
      const patched = Buffer.from(previous);
      patched.fill(0x20, 0x80, 0x80 + 32);
      Buffer.from(clean, 'latin1').copy(patched, 0x80);
      patched[0x9f] = 0x00;
      try { await this.link.writeFile('internal', padconf, patched); }
      catch (err) {
        try { await this.link.writeFile('internal', padconf, previous); } catch (e) { /* ignore */ }
        return { ok: false, message: String(err?.message || err) };
      }
      if (status.project === n) { try { await this.link.reloadProject(n - 1); } catch (e) { /* best effort */ } }
      return { ok: true, name: clean };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async projects() {
    if (!this.link) return { ok: false, reason: 'not-connected', message: 'MK2 not connected.' };
    let projects;
    try {
      projects = await this.link.projectCatalog();
    } catch (err) {
      const failure = this._recordFailure('catalog', err);
      this._log('projects failed', { error: failure.message });
      return { ok: false, message: failure.message };
    }
    const catalogError = this.link._catalogError;
    let current = 0;
    let currentUnknown = false;
    let pollError = null;
    try {
      current = (await this.link.poll()).project;
    } catch (err) {
      pollError = err;
      currentUnknown = true;
    }
    const warnings = [];
    if (catalogError) warnings.push(`catalog${this.link._catalogStage ? ` (${this.link._catalogStage})` : ''}: ${String(catalogError?.message || catalogError)}`);
    if (pollError) warnings.push(`final status poll: ${String(pollError?.message || pollError)}`);
    const warning = warnings.length ? warnings.join(' · ') : undefined;
    const usable = projects.filter((p) => p.occupied && !p.unreadable && !p.unchecked && !p.suspect);
    const linkDead = !this.link || !!this.link.dead || !!this.link.closed || !!this.link.t?.closed || !!this.link.t?.error;
    const incident = catalogError
      ? this._recordFailure('catalog', catalogError, { rows: projects.length, partial: true })
      : (pollError ? this._recordFailure('final-poll', pollError, { rows: projects.length }) : null);
    if (pollError) this._recordFailure('final-poll', pollError, { rows: projects.length, currentUnknown: true });
    if (usable.length === 0 && catalogError && projects.every((p) => !p.occupied || p.unreadable || p.unchecked || p.suspect)) {
      return { ok: false, message: warning, projects, current, currentUnknown, linkDead, incident };
    }
    // A final poll failure must never discard rows already built. Keep them,
    // mark current unknown and require a fresh status before side effects.
    return { ok: true, projects, current, currentUnknown, linkDead, cachedProjects: [], ...(warning ? { warning } : {}), ...(incident ? { incident } : {}) };
  }

  /**
   * Read-only test of one slot, independent from the 16-slot scan. Never
   * selects, writes, deletes or starts a pull; only reads PADCONF.BIN with
   * the same bounded validated read path.
   */
  async probeSlot(index) {
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, reason: 'invalid-slot', message: 'Invalid project slot.' };
    if (!this.link) return { ok: false, reason: 'not-connected', message: 'MK2 not connected.' };
    if (this.link.dead || this.link.closed || this.link.t?.closed || this.link.t?.error) {
      return { ok: false, reason: 'link-inactive', message: 'USB link is closed; reconnect or retry the list first.' };
    }
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(n).padStart(2, '0')}`;
    const path = `${dir}/PADCONF.BIN`;
    try {
      const conf = await this.link.readBytes('internal', path, 0x10000);
      if (conf == null) {
        const project = { index: n, occupied: false, name: '', samples: 0, bytes: 0 };
        return { ok: true, absent: true, project, bytes: 0 };
      }
      const meta = parseMk2PadconfCatalog(conf);
      if (!meta) {
        const project = { index: n, occupied: false, unreadable: true, name: '', samples: 0, bytes: 0 };
        return { ok: false, reason: 'invalid-padconf', message: `Invalid PADCONF.BIN in slot ${String(n).padStart(2, '0')}.`, project, bytes: conf.length };
      }
      let samples = meta.samples;
      let bytes = meta.bytes;
      let suspect = meta.suspect;
      if (suspect) {
        // Keep suspect metadata flagged and non-loadable (as in projectCatalog).
        samples = 0;
        bytes = conf.length;
      }
      const project = {
        index: n, occupied: true, name: meta.name, samples, bytes,
        ...(suspect ? { suspect: true } : {}),
      };
      return { ok: !suspect, project, bytes: conf.length, ...(suspect ? { reason: 'suspect', message: `Slot ${String(n).padStart(2, '0')} needs verification against its SMPL files.` } : {}) };
    } catch (err) {
      const failure = this._recordFailure('probe-slot', err, { index: n, path });
      const project = { index: n, occupied: false, unreadable: true, name: '', samples: 0, bytes: 0 };
      return { ok: false, reason: 'read-failed', message: failure.message, project };
    }
  }

  async slots() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try { return { ok: true, slots: await this.link.projectSlots() }; }
    catch (err) { return { ok: false, message: String(err?.message || err) }; }
  }

  async readPadconf(index) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const project = Number(index);
    if (!Number.isInteger(project) || project < 1 || project > 16) return { ok: false, message: 'Invalid project slot.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/PADCONF.BIN`;
    try {
      await this.link.selectProject(project - 1);
      const data = await this.link.readWholeFile('internal', target);
      return { ok: true, data: Array.from(data) };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async readProjectPatterns(index, bank) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const project = Number(index);
    if (!Number.isInteger(project) || project < 1 || project > 16) return { ok: false, message: 'Invalid project slot.' };
    const bankIndex = Number(bank);
    const bankOnly = Number.isInteger(bankIndex) && bankIndex >= 0 && bankIndex <= 9 ? bankIndex : null;
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/PTN`;
    try {
      await this.link.selectProject(project - 1);
      const entries = await this.link.listDir('internal', dir);
      const patterns = [];
      for (const entry of entries) {
        if (entry.dir || !/^PTN\d{5}\.BIN$/i.test(entry.name)) continue;
        const slot = Number(entry.name.slice(3, 8));
        if (bankOnly !== null && (slot < bankOnly * 16 + 1 || slot > bankOnly * 16 + 16)) continue;
        const data = await this.link.readWholeFile('internal', `${dir}/${entry.name}`);
        patterns.push({ name: entry.name, data: Array.from(data) });
      }
      return { ok: true, patterns };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async readProjectFile(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const project = Number(req.project);
    if (!Number.isInteger(project) || project < 1 || project > 16) return { ok: false, message: 'Invalid project slot.' };
    const folder = String(req.folder || '').toUpperCase();
    if (folder !== 'PTN') return { ok: false, message: 'Invalid folder.' };
    const name = String(req.name || '');
    if (!/^PTN\d{5}\.BIN$/i.test(name)) return { ok: false, message: 'Invalid file name.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/${folder}/${name}`;
    try {
      await this.link.selectProject(project - 1);
      const data = await this.link.readWholeFile('internal', target);
      return { ok: true, data: Array.from(data) };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async projectExtras(index) {
    const n = Number(index);
    const ref = this.projectTokens.get(n);
    if (!ref) return { ok: true, cached: false, patterns: [], pictures: [] };
    const readFolder = async (sub, pattern) => {
      try {
        const listing = await Filesystem.readdir({
          path: `${ref.root}/${sub}`,
          directory: Directory.Cache,
        });
        const names = (listing.files || [])
          .map((entry) => entry.name)
          .filter((name) => pattern.test(name))
          .sort();
        const out = [];
        for (const name of names) {
          const file = await Filesystem.readFile({
            path: `${ref.root}/${sub}/${name}`,
            directory: Directory.Cache,
          });
          out.push({ name, data: fromBase64(file.data) });
        }
        return out;
      } catch (e) {
        return [];
      }
    };
    return {
      ok: true,
      cached: true,
      folder: ref.folder,
      patterns: await readFolder('PTN', /^PTN\d{5}\.BIN$/i),
      pictures: await readFolder('PICTURE', /\.bmp$/i),
    };
  }

  async _removeCacheRoot(root) {
    let removed = false;
    try {
      await Filesystem.rmdir({ path: root, directory: Directory.Cache, recursive: true });
      removed = true;
    } catch (e) { /* verify below */ }
    const exists = async () => {
      try {
        if (typeof Filesystem.stat === 'function') {
          await Filesystem.stat({ path: root, directory: Directory.Cache });
          return true;
        }
        if (typeof Filesystem.readdir === 'function') {
          const listing = await Filesystem.readdir({ path: root, directory: Directory.Cache });
          return ((listing.files || []).length + (listing.directories || []).length) > 0;
        }
      } catch (e) { return false; }
      return false;
    };
    let leftover = await exists();
    if (leftover) {
      try { await Filesystem.rmdir({ path: root, directory: Directory.Cache, recursive: true }); } catch (e) { /* ignore */ }
      leftover = await exists();
    }
    return { removed, leftover };
  }

  async pull(volume, relPath, options) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    this._log('pull start', { volume, relPath, options });
    this.pullAbort = false;
    try { this.link.resetPullAbort?.(); } catch (e) { /* ignore */ }
    const vol = volume === 'card' ? 'card' : 'internal';
    const token = `mk2-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const root = `mk2/${token}`;
    const projectMatch = /PROJECT_(\d{2})/i.exec(String(relPath || ''));
    const project = projectMatch ? Number(projectMatch[1]) : null;
    const cancelError = () => Object.assign(new Error('cancelled'), { cancelled: true });
    let plan;
    try {
      // planTree errors must not be silently swallowed: a cancelled plan or a
      // USB error has to stop here, before any partial copy is attempted.
      plan = await this.link.planTree(vol, relPath);
    } catch (err) {
      const message = String(err?.message || err);
      if (this.pullAbort || /cancel/i.test(message)) {
        this._log('pull cancelled during plan', { relPath });
        return { ok: false, reason: 'cancelled', message: 'cancelled', cleaned: true };
      }
      const failure = this._recordFailure('pull-plan', err, { volume: vol, relPath });
      return { ok: false, reason: 'plan-failed', message: failure.message };
    }
    const entries = [];
    let completedBytes = 0;
    let published = false;
    const verifyPersisted = async (target, expectedSize, rel) => {
      let persisted = null;
      try {
        if (typeof Filesystem.stat === 'function') {
          const st = await Filesystem.stat({ path: target, directory: Directory.Cache });
          persisted = Number(st?.size);
        } else if (typeof Filesystem.readFile === 'function') {
          const f = await Filesystem.readFile({ path: target, directory: Directory.Cache });
          persisted = fromBase64(f.data).length;
        }
      } catch (e) {
        const err = new Error(`could not verify persisted file ${rel}: ${String(e?.message || e)}`);
        err.stage = 'persist-verify';
        throw err;
      }
      if (!Number.isFinite(persisted) || persisted !== expectedSize) {
        const err = new Error(`persisted size mismatch ${rel}: ${persisted}/${expectedSize}`);
        err.stage = 'persist-verify';
        throw err;
      }
    };
    const walk = async (dir, prefix) => {
      if (this.pullAbort) throw cancelError();
      const list = await this.link.listDir(vol, dir);
      for (const entry of list) {
        if (this.pullAbort) throw cancelError();
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.dir) {
          await walk(`${dir}/${entry.name}`, rel);
          continue;
        }
        const target = `${root}/${rel}`;
        const pending = [];
        let pendingBytes = 0;
        let total = 0;
        let first = true;
        // One sequential writer: every flush is awaited by the read callback
        // and the final tail is awaited before publishing the entry.
        const flush = async () => {
          if (!pending.length) return;
          const buf = Buffer.concat(pending);
          pending.length = 0;
          pendingBytes = 0;
          const data = toBase64(buf);
          if (first) {
            await Filesystem.writeFile({ path: target, data, directory: Directory.Cache, recursive: true });
            first = false;
          } else {
            await Filesystem.appendFile({ path: target, data, directory: Directory.Cache });
          }
        };
        await this.link.readFile(vol, `${dir}/${entry.name}`, async (chunk, readTotal) => {
          if (this.pullAbort) throw cancelError();
          pending.push(Buffer.from(chunk));
          pendingBytes += chunk.length;
          total += chunk.length;
          if (pendingBytes >= 1048576) await flush();
          if (this.pullAbort) throw cancelError();
          this._emit(this.progressHandlers, {
            phase: 'pull', file: rel,
            bytes: completedBytes + total, fileDone: total,
            files: entries.length,
            totalBytes: plan.bytes, totalFiles: plan.files,
          });
        });
        if (this.pullAbort) throw cancelError();
        if (total === 0 && first) {
          // Zero-length files must exist and be verified too.
          await Filesystem.writeFile({ path: target, data: '', directory: Directory.Cache, recursive: true });
          first = false;
        } else {
          await flush();
        }
        const declared = Number(entry.size);
        if (Number.isFinite(declared) && declared > 0 && total !== declared) {
          const err = new Error(`short read ${rel}: ${total}/${declared} bytes`);
          err.stage = 'pull-size';
          throw err;
        }
        await verifyPersisted(target, total, rel);
        completedBytes += total;
        const uri = await Filesystem.getUri({ path: target, directory: Directory.Cache });
        entries.push({
          name: entry.name, path: rel, size: total,
          url: Capacitor.convertFileSrc(uri.uri),
        });
      }
    };
    try {
      let attempt = 0;
      for (;;) {
        if (this.pullAbort) throw cancelError();
        try {
          await walk(relPath, '');
          break;
        } catch (err) {
          const message = String(err?.message || err);
          if (this.pullAbort || /cancel/i.test(message)) throw cancelError();
          const readError = /read stalled|timeout: read|USB link error|USB link closed|partial USB frame|device disconnected|native read/i.test(message);
          if (attempt === 0 && readError) {
            attempt += 1;
            this._log('pull retry after read error', { relPath, error: message });
            entries.length = 0;
            completedBytes = 0;
            await this._removeCacheRoot(root);
            try { await this.disconnect(); } catch (e) { /* ignore */ }
            // Never resume automatically if the user cancelled while the
            // reconnect was in progress.
            if (this.pullAbort) throw cancelError();
            const reconnected = await this.connect();
            if (this.pullAbort) throw cancelError();
            if (!reconnected.ok) throw err;
            try { this.link.resetPullAbort?.(); } catch (e) { /* ignore */ }
            continue;
          }
          throw err;
        }
      }
      if (this.pullAbort) throw cancelError();
      // Publish only after all data is verified.
      published = true;
      this.pullRoots.set(token, { root });
      if (project) this.projectTokens.set(project, { root, folder: `PROJECT_${String(project).padStart(2, '0')}` });
      this._log('pull done', { relPath, files: entries.length, bytes: entries.reduce((n, e) => n + (e.size || 0), 0) });
      return { ok: true, token, entries, cached: false };
    } catch (err) {
      const cancelled = this.pullAbort || err?.cancelled === true || /cancel/i.test(String(err?.message || err));
      // Always remove the unpublished temp directory, including cancellation
      // that bypassed walk() (during connection or reconnect).
      let cleanup = { removed: false, leftover: false };
      try { cleanup = await this._removeCacheRoot(root); } catch (e) { /* ignore */ }
      if (cancelled) {
        this._log('pull cancelled', { relPath, cleanup });
        return { ok: false, reason: 'cancelled', message: 'cancelled', cleaned: !cleanup.leftover, cleanup };
      }
      const failure = this._recordFailure('pull', err, { volume: vol, relPath });
      this._log('pull failed', { relPath, error: failure.message, cleanup });
      return { ok: false, reason: 'pull-failed', message: failure.message, cleaned: !cleanup.leftover, cleanup };
    } finally {
      if (!published && this.pullAbort) {
        // last-resort cleanup attempt after all awaited writes settled
        try { await this._removeCacheRoot(root); } catch (e) { /* ignore */ }
      }
    }
  }

  async cancelPull() {
    this.pullAbort = true;
    try { this.link?.cancelPull?.(); } catch (e) { /* ignore */ }
    return { ok: true };
  }

  async release(token) {
    const ref = this.pullRoots.get(token);
    if (ref) {
      try { await Filesystem.rmdir({ path: ref.root, directory: Directory.Cache, recursive: true }); } catch (e) { /* ignore */ }
      this.pullRoots.delete(token);
    }
    return { ok: true };
  }


  _ensureProjectCache(index) {
    const n = Number(index);
    let ref = this.projectTokens.get(n);
    if (!ref) {
      ref = { root: `mk2/local-PROJECT_${String(n).padStart(2, '0')}`, folder: `PROJECT_${String(n).padStart(2, '0')}` };
      this.projectTokens.set(n, ref);
    }
    return ref;
  }

  async savePattern(index, name, bytes) {
    const ref = this._ensureProjectCache(index);
    const path = `${ref.root}/PTN/${name}`;
    try {
      await Filesystem.writeFile({ path, data: toBase64(Buffer.from(bytes)), directory: Directory.Cache, recursive: true });
      return { ok: true, path };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async deletePatternCache(index, name) {
    const ref = this._ensureProjectCache(index);
    try {
      await Filesystem.deleteFile({ path: `${ref.root}/PTN/${name}`, directory: Directory.Cache });
      return { ok: true };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async savePicture(index, name, bytes) {
    const ref = this._ensureProjectCache(index);
    const path = `${ref.root}/PICTURE/${name}`;
    try {
      await Filesystem.writeFile({ path, data: toBase64(Buffer.from(bytes)), directory: Directory.Cache, recursive: true });
      return { ok: true, path };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async writeProjectFile(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const project = Number(req.project);
    const folder = String(req.folder || '').toUpperCase();
    const name = String(req.name || '');
    if (!Number.isInteger(project) || project < 1 || project > 16) return { ok: false, message: 'Invalid project slot.' };
    if (folder !== 'PTN' && folder !== 'PICTURE') return { ok: false, message: 'Invalid folder.' };
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) return { ok: false, message: 'Invalid file name.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/${folder}/${name}`;
    try {
      await this.link.selectProject(project - 1);
      await this.link.writeFile('internal', target, Buffer.from(req.bytes || []));
      if (req.reload !== false) await this.link.reloadProject(project - 1);
      return { ok: true, path: target, bytes: (req.bytes || []).length };
    } catch (err) {
      return { ok: false, reason: 'write-failed', message: String(err?.message || err) };
    }
  }

  async deleteProjectFile(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const project = Number(req.project);
    const folder = String(req.folder || '').toUpperCase();
    const name = String(req.name || '');
    if (!Number.isInteger(project) || project < 1 || project > 16) return { ok: false, message: 'Invalid project slot.' };
    if (folder !== 'PTN') return { ok: false, message: 'Invalid folder.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(project).padStart(2, '0')}/${folder}/${name}`;
    let previous = null;
    try { previous = await this.link.readWholeFile('internal', target); } catch (e) { /* ignore */ }
    try {
      await this.link.selectProject(project - 1);
      await this.link.unlink('internal', target);
      if (req.reload !== false) await this.link.reloadProject(project - 1);
      return { ok: true, deleted: true, path: target };
    } catch (err) {
      let restored = false;
      try { if (previous) { await this.link.writeFile('internal', target, previous); restored = true; } } catch (e) { /* ignore */ }
      return { ok: false, message: String(err?.message || err), restored };
    }
  }

  async projectSignature(index) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, message: 'Invalid project slot.' };
    const target = `ROLAND/SP-404MKII/PROJECT_${String(n).padStart(2, '0')}/PADCONF.BIN`;
    try {
      const data = await this.link.readWholeFile('internal', target);
      if (!data?.length) return { ok: false, reason: 'empty' };
      let hex = '';
      try {
        const digest = await crypto.subtle.digest('SHA-1', data);
        hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch (e) {
        let sum = 0; for (const b of data) sum = (sum * 31 + b) >>> 0;
        hex = sum.toString(16);
      }
      return { ok: true, signature: `${data.length}:${hex}` };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async deleteProject(index) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1 || n > 16) return { ok: false, message: 'Invalid project slot.' };
    try {
      await this.link.selectProject(n - 1);
      await this.link.waitProject(n - 1);
      await this.link.prepareRestore();
      await this.link.reloadProject(n - 1);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async deleteEntry(volume, relPath) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    if (volume !== 'card') return { ok: false, message: 'Deletion is only available on the SD card.' };
    try { const res = await this.link.deleteTree('card', relPath); return { ok: true, ...res }; }
    catch (err) { return { ok: false, message: String(err?.message || err) }; }
  }

  async moveEntry(volume, from, to) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try { await this.link.rename(volume === 'card' ? 'card' : 'internal', cleanPath(from), cleanPath(to)); return { ok: true }; }
    catch (err) { return { ok: false, message: String(err?.message || err) }; }
  }

  async copyEntry(request) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const req = request || {};
    const fv = req.fromVolume === 'card' ? 'card' : 'internal';
    const tv = req.toVolume === 'card' ? 'card' : 'internal';
    try {
      if (fv === tv && !req.copy) {
        await this.link.rename(fv, cleanPath(req.from), cleanPath(req.to));
        return { ok: true, bytes: 0, moved: true };
      }
      const bytes = await this.link.copyFile(fv, cleanPath(req.from), tv, cleanPath(req.to));
      if (req.deleteSource) await this.link.unlink(fv, cleanPath(req.from));
      return { ok: true, bytes, copied: true };
    } catch (err) {
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async free() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try { return { ok: true, freeKb: await this.link.freeKbFor('internal') }; }
    catch (err) { return { ok: false, message: String(err?.message || err) }; }
  }

  async status() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    try { return { ok: true, status: await this.link.poll() }; }
    catch (err) { return { ok: false, message: String(err?.message || err) }; }
  }

  async startRaw() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    this.rawHandlers = this.rawHandlers || new Set();
    this.link.setRawHandler((msg) => {
      const frame = { channel: msg.channel, short: msg.short, hex: Buffer.from(msg.payload).toString('hex') };
      for (const handler of this.rawHandlers) { try { handler(frame); } catch (e) {} }
    });
    return { ok: true };
  }

  async stopRaw() {
    try { this.link?.setRawHandler(null); } catch (e) {}
    return { ok: true };
  }

  onRawFrame(handler) {
    this.rawHandlers = this.rawHandlers || new Set();
    this.rawHandlers.add(handler);
    return () => this.rawHandlers.delete(handler);
  }

  async followParams() { return { ok: true }; }
  onSendProgress(handler) { this.progressHandlers.add(handler); return () => this.progressHandlers.delete(handler); }


  async _saveJournal(state) {
    try {
      if (typeof Filesystem.writeFile !== 'function') return;
      const journal = {
        format: 'sp-architect-mk2-send-journal', version: 1,
        savedAt: new Date().toISOString(),
        state: {
          index: state.index, dir: state.dir, token: state.token,
          entries: state.entries, preserveTargetMedia: state.preserveTargetMedia,
        },
      };
      await Filesystem.writeFile({
        path: 'mk2/send-journal.json',
        data: toBase64(Buffer.from(JSON.stringify(journal))),
        directory: Directory.Cache, recursive: true,
      });
    } catch (e) { /* best effort */ }
  }

  async _clearJournal() {
    try {
      if (typeof Filesystem.deleteFile === 'function') {
        await Filesystem.deleteFile({ path: 'mk2/send-journal.json', directory: Directory.Cache });
      }
    } catch (e) { /* ignore */ }
  }

  async sendBegin(target, expectedBytes) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const index = Number(target);
    if (!Number.isInteger(index) || index < 1 || index > 16) return { ok: false, message: 'Invalid project slot.' };
    let status;
    try {
      status = await this.link.poll();
    } catch (err) {
      const failure = this._recordFailure('sendBegin-status', err, { index });
      return { ok: false, message: failure.message };
    }
    if (status.mode === 4) return { ok: false, reason: 'playing', message: 'Stop playback on the MK2 first.' };
    if (status.project != null && status.project !== index) {
      return { ok: false, reason: 'not-current', message: `Slot ${index} is not the current MK2 project.` };
    }
    if (status.project == null) {
      return { ok: false, reason: 'unknown-project', message: 'Could not confirm the current MK2 project.' };
    }
    const dir = `ROLAND/SP-404MKII/PROJECT_${String(index).padStart(2, '0')}`;
    if (typeof expectedBytes === 'number' && (!Number.isFinite(expectedBytes) || expectedBytes < 0)) {
      return { ok: false, message: 'Invalid payload size.' };
    }
    // Verified complete backup BEFORE any destructive command. pull verifies
    // each persisted file size, so a partial cache cannot become a backup.
    const backup = await this.pull('internal', dir);
    if (!backup.ok) {
      this._recordFailure('sendBegin-backup', new Error(backup.message || 'backup failed'), { index });
      return { ok: false, reason: 'backup-failed', message: backup.message || 'Could not back up the target project.' };
    }
    for (const entry of backup.entries || []) {
      try {
        if (typeof Filesystem.stat === 'function') {
          const st = await Filesystem.stat({ path: `mk2/${backup.token}/${entry.path}`, directory: Directory.Cache });
          if (Number(st?.size) !== Number(entry.size)) throw new Error('backup size mismatch');
        }
      } catch (err) {
        this._recordFailure('sendBegin-backup', err, { index, file: entry.path });
        return { ok: false, reason: 'backup-failed', message: `Backup verification failed for ${entry.path}.` };
      }
    }
    const backupBytes = (backup.entries || []).reduce((sum, e) => sum + (e.size || 0), 0);
    this._emit(this.progressHandlers, { phase: 'backup', file: '', files: (backup.entries || []).length, bytes: backupBytes });
    const state = {
      index, dir, token: backup.token, tokenRoot: `mk2/${backup.token}`,
      entries: backup.entries || [],
      writtenFiles: 0, writtenBytes: 0, backupFiles: (backup.entries || []).length, backupBytes,
    };
    // Store the recovery state and journal BEFORE preparing/erasing anything.
    this.sendState = state;
    await this._saveJournal(state);
    try {
      await this.link.selectProject(index - 1);
      await this.link.waitProject(index - 1);
      this._emit(this.progressHandlers, { phase: 'erase', file: '', files: 0, bytes: 0 });
      await this.link.editBracketStart();
      await this.link.prepareRestore();
      for (const sub of ['SMPL', 'PTN', 'PICTURE']) await this.link.mkdir('internal', `${dir}/${sub}`);
      return { ok: true, backupFiles: state.backupFiles, backupBytes };
    } catch (err) {
      const failure = this._recordFailure('sendBegin-prepare', err, { index });
      // The target may already have been erased or partially recreated:
      // always attempt to restore the verified backup.
      let restored = false;
      let rollbackError = null;
      try {
        await this._restoreBackup(state, false);
        if (typeof this.link.reloadProject === 'function') await this.link.reloadProject(index - 1);
        try { await this.link.editBracketEnd?.(); } catch (e) { /* ignore */ }
        restored = true;
      } catch (e) {
        rollbackError = String(e?.message || e);
      }
      if (restored) {
        this.sendState = null;
        await this._clearJournal();
        this._log('sendBegin failure rolled back', { index });
        return { ok: false, message: failure.message, restored: true, canRollback: false };
      }
      this._log('sendBegin failure kept backup', { index, rollbackError });
      return {
        ok: false, message: failure.message, restored: false, canRollback: true,
        rollbackError, backupToken: state.token,
      };
    }
  }

  async sendFile(relPath, bytes) {
    if (!this.link || !this.sendState) return { ok: false, reason: 'not-started' };
    const safe = cleanPath(relPath);
    if (!safe || safe.includes('..')) return { ok: false, message: 'Invalid path.' };
    const state = this.sendState;
    const buf = Buffer.from(bytes || []);
    try {
      await this.link.writeFile('internal', `${state.dir}/${safe}`, buf, (sent, total) => {
        this._emit(this.progressHandlers, {
          phase: 'write', file: safe, fileDone: sent, fileSize: total,
          files: state.writtenFiles, bytes: state.writtenBytes + sent,
        });
      });
      state.writtenFiles += 1;
      state.writtenBytes += buf.length;
      return { ok: true };
    } catch (err) {
      this._recordFailure('sendFile', err, { index: state.index, file: safe });
      return { ok: false, message: String(err?.message || err) };
    }
  }

  async _readBackupFile(state, rel) {
    const file = await Filesystem.readFile({ path: `${state.tokenRoot || `mk2/${state.token}`}/${rel}`, directory: Directory.Cache });
    return fromBase64(file.data);
  }

  async _restoreBackup(state, onlyMedia) {
    for (const entry of state.entries || []) {
      const rel = String(entry.path || '');
      if (!rel) continue;
      if (onlyMedia && !/^(PTN|PICTURE)\//.test(rel)) continue;
      const data = await this._readBackupFile(state, rel);
      await this.link.writeFile('internal', `${state.dir}/${rel}`, Buffer.from(data));
    }
  }

  async sendEnd() {
    if (!this.link || !this.sendState) return { ok: false, reason: 'not-started' };
    const state = this.sendState;
    // Keep sendState through commit OR verified rollback: v8 cleared it first,
    // leaving sendAbort(true) with nothing to restore.
    try {
      if (state.preserveTargetMedia !== false) await this._restoreBackup(state, true);
      await this.link.reloadProject(state.index - 1);
      try { await this.link.editBracketEnd?.(); } catch (e) { /* ignore */ }
      this.sendState = null;
      await this._clearJournal();
      return { ok: true, files: state.writtenFiles, bytes: state.writtenBytes };
    } catch (err) {
      const failure = this._recordFailure('sendEnd', err, { index: state.index });
      // Automatic full rollback before reporting a recoverable failure.
      let rolledBack = false;
      let rollbackError = null;
      try {
        await this._restoreBackup(state, false);
        await this.link.reloadProject(state.index - 1);
        try { await this.link.editBracketEnd?.(); } catch (e) { /* ignore */ }
        rolledBack = true;
      } catch (e) {
        rollbackError = String(e?.message || e);
      }
      if (rolledBack) {
        this.sendState = null;
        await this._clearJournal();
        return {
          ok: false, message: failure.message,
          rolledBack: true, restored: true, canRollback: false,
        };
      }
      // State + backup stay available for a later sendAbort(true).
      return {
        ok: false, message: failure.message,
        rolledBack: false, restored: false, canRollback: true,
        rollbackError, backupToken: state.token,
      };
    }
  }

  async sendAbort(rollback) {
    const state = this.sendState;
    if (!this.link || !state) return { ok: true, restored: false, alreadySettled: true };
    try {
      if (rollback) {
        await this._restoreBackup(state, false);
      }
      await this.link.reloadProject(state.index - 1);
      try { await this.link.editBracketEnd?.(); } catch (e) { /* ignore */ }
      this.sendState = null;
      await this._clearJournal();
      return { ok: true, restored: !!rollback };
    } catch (err) {
      this._recordFailure('sendAbort', err, { index: state.index, rollback: !!rollback });
      // Keep state and backup: never report a successful rollback when the
      // reload or restore failed.
      return {
        ok: false, restored: false, canRollback: true,
        message: String(err?.message || err), backupToken: state.token,
      };
    }
  }

  async download() { return { ok: false, reason: 'not-supported', message: 'Use project pull / export instead.' }; }


  async renderBounce(index, defaultName, durationMs) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const fileName = /\.wav$/i.test(defaultName || '') ? defaultName : `${defaultName || 'bounce'}.wav`;
    const picked = await SpaFiles.pickFolder({});
    if (!picked || picked.cancelled || !picked.id) return { ok: false, reason: 'cancelled' };
    const dest = `/virtual/${Date.now()}-${fileName}`;
    try {
      const result = await this.link.renderBounce(index, dest, durationMs, (percent) => {
        this._emit(this.renderHandlers, { percent });
      });
      const chunks = virtualFiles.get(dest) || [];
      const bytes = Buffer.concat(chunks);
      virtualFiles.delete(dest);
      await SpaFiles.writeToFolder({ id: picked.id, path: fileName, base64: toBase64(bytes) });
      await SpaFiles.endFolder({ id: picked.id });
      return { ok: true, path: picked.name || fileName, bytes: bytes.length, info: null };
    } catch (err) {
      virtualFiles.delete(dest);
      try { await SpaFiles.endFolder({ id: picked.id }); } catch (e) { /* ignore */ }
      return { ok: false, reason: 'render-failed', message: String(err?.message || err) };
    }
  }

  async renderMultipad(index, baseName, durationMs) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const picked = await SpaFiles.pickFolder({});
    if (!picked || picked.cancelled || !picked.id) return { ok: false, reason: 'cancelled' };
    const dir = `/virtual/${Date.now()}-multipad`;
    try {
      const result = await this.link.renderMultipad(index, dir, baseName || 'multipad', durationMs, (progress) => {
        this._emit(this.renderHandlers, progress);
      });
      const files = result?.files || [];
      let count = 0;
      for (const file of files) {
        const chunks = virtualFiles.get(file) || [];
        const bytes = Buffer.concat(chunks);
        virtualFiles.delete(file);
        const name = String(file).split('/').pop();
        await SpaFiles.writeToFolder({ id: picked.id, path: name, base64: toBase64(bytes) });
        count += 1;
      }
      await SpaFiles.endFolder({ id: picked.id });
      return { ok: true, dir: picked.name || dir, count };
    } catch (err) {
      for (const key of [...virtualFiles.keys()]) if (key.startsWith(dir)) virtualFiles.delete(key);
      try { await SpaFiles.endFolder({ id: picked.id }); } catch (e) { /* ignore */ }
      return { ok: false, reason: 'render-failed', message: String(err?.message || err) };
    }
  }

  onRenderProgress(handler) { this.renderHandlers.add(handler); return () => this.renderHandlers.delete(handler); }

  async startFileDrag(payload) {
    const bytes = Buffer.from(payload?.bytes || []);
    if (!bytes.length) return { ok: false, message: 'No audio' };
    const name = payload?.name || 'pad.wav';
    const picked = await SpaFiles.pickFolder({});
    if (!picked || picked.cancelled || !picked.id) return { ok: false, reason: 'cancelled' };
    try {
      await SpaFiles.writeToFolder({ id: picked.id, path: name, base64: toBase64(bytes) });
      await SpaFiles.endFolder({ id: picked.id });
      return { ok: true, path: picked.name || name };
    } catch (err) {
      try { await SpaFiles.endFolder({ id: picked.id }); } catch (e) { /* ignore */ }
      return { ok: false, message: String(err?.message || err) };
    }
  }


  onBackupProgress(handler) { this.backupHandlers.add(handler); return () => this.backupHandlers.delete(handler); }
  onRestoreProgress(handler) { this.restoreHandlers.add(handler); return () => this.restoreHandlers.delete(handler); }

  async backupProjects(indexes) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const picked = await SpaFiles.pickFolder({});
    if (!picked || picked.cancelled || !picked.id) return { ok: false, reason: 'cancelled' };
    const id = picked.id;
    const projects = [];
    let files = 0;
    let bytes = 0;
    const catalog = await this.projects().catch(() => ({ projects: [] }));
    try {
      for (const rawIndex of indexes || []) {
        const index = Number(rawIndex);
        if (!Number.isInteger(index) || index < 1 || index > 16) continue;
        const folder = `PROJECT_${String(index).padStart(2, '0')}`;
        const dir = `ROLAND/SP-404MKII/${folder}`;
        this._emit(this.backupHandlers, { phase: 'scan', projectIndex: index, projectCount: (indexes || []).length });
        const pulled = await this.pull('internal', dir);
        if (!pulled.ok) throw new Error(pulled.message || `Could not read ${folder}`);
        const info = (catalog.projects || []).find((p) => p.index === index);
        let projectBytes = 0;
        for (const entry of pulled.entries || []) {
          const cached = await Filesystem.readFile({ path: `mk2/${pulled.token}/${entry.path}`, directory: Directory.Cache });
          await SpaFiles.writeToFolder({ id, path: `${folder}/${entry.path}`, base64: cached.data });
          files += 1;
          bytes += entry.size || 0;
          projectBytes += entry.size || 0;
          this._emit(this.backupHandlers, {
            phase: 'copy', projectIndex: index, projectCount: (indexes || []).length,
            projectName: info?.name, file: entry.path, files, bytes,
          });
        }
        projects.push({
          slot: index, name: info?.name || folder, samples: info?.samples || 0,
          files: (pulled.entries || []).length, bytes: projectBytes, folder,
        });
      }
      const manifest = {
        format: 'sp-architect-mk2-backup', version: 1, app: 'SP Architect',
        device: 'SP-404MK2', createdAt: new Date().toISOString(), complete: true, projects,
      };
      await SpaFiles.writeToFolder({
        id, path: 'manifest.json', base64: toBase64(Buffer.from(JSON.stringify(manifest))),
      });
      await SpaFiles.endFolder({ id });
      this._emit(this.backupHandlers, { phase: 'done', files, bytes });
      return { ok: true, dest: picked.name, files, bytes, projects };
    } catch (err) {
      try { await SpaFiles.endFolder({ id }); } catch (e) { /* ignore */ }
      return { ok: false, reason: 'backup-failed', message: String(err?.message || err), dest: picked.name, files, bytes, projects };
    }
  }

  async openBackup() {
    const picked = await SpaFiles.pickFolder({});
    if (!picked || picked.cancelled || !picked.id) return { ok: false, reason: 'cancelled' };
    try {
      const file = await SpaFiles.readFile({ id: picked.id, path: 'manifest.json' });
      const manifest = JSON.parse(Buffer.from(fromBase64(file.base64)).toString('utf8'));
      const token = `backup-${Date.now().toString(36)}`;
      this.backupTokens.set(token, { id: picked.id, root: picked.name, manifest });
      return { ok: true, token, root: picked.name, manifest };
    } catch (err) {
      try { await SpaFiles.endFolder({ id: picked.id }); } catch (e) { /* ignore */ }
      return { ok: false, reason: 'invalid-backup', message: String(err?.message || err) };
    }
  }

  async closeBackup(token) {
    const state = this.backupTokens.get(token);
    if (state) {
      try { await SpaFiles.endFolder({ id: state.id }); } catch (e) { /* ignore */ }
      this.backupTokens.delete(token);
    }
    return { ok: true };
  }

  async restoreProject(token, backupSlot, targetSlot) {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    const state = this.backupTokens.get(token);
    if (!state) return { ok: false, reason: 'no-backup', message: 'Backup folder is no longer open.' };
    const project = (state.manifest.projects || []).find((p) => p.slot === Number(backupSlot));
    if (!project) return { ok: false, message: 'Project not found in backup.' };
    const target = Number(targetSlot);
    if (!Number.isInteger(target) || target < 1 || target > 16) {
      return { ok: false, message: 'Invalid project slot.' };
    }
    let begin = null;
    try {
      const listing = await SpaFiles.listFolder({ id: state.id, path: project.folder });
      const list = listing.files || [];
      if (list.length === 0) throw new Error('Backup project is empty.');
      const total = list.reduce((sum, f) => sum + (f.size || 0), 0);
      // Stage and validate the full source payload before sendBegin so a
      // missing/unreadable backup file can never trigger prepareRestore.
      const staged = [];
      for (const file of list) {
        const read = await SpaFiles.readFile({ id: state.id, path: `${project.folder}/${file.path}` });
        const data = fromBase64(read.base64);
        if (typeof file.size === 'number' && file.size > 0 && data.length !== file.size) {
          throw new Error(`Backup file size mismatch: ${file.path}`);
        }
        staged.push({ path: file.path, data });
      }
      begin = await this.sendBegin(target, total);
      if (!begin.ok) {
        return { ok: false, message: begin.message || 'Could not prepare target.', restored: begin.restored, canRollback: begin.canRollback };
      }
      this.sendState.preserveTargetMedia = false;
      let bytes = 0;
      const verifier = async () => undefined;
      void verifier;
      for (const item of staged) {
        const res = await this.sendFile(item.path, item.data);
        if (!res.ok) throw new Error(res.message || `Write failed: ${item.path}`);
        bytes += item.data.length;
        this._emit(this.restoreHandlers, {
          phase: 'write', file: item.path, files: staged.length, bytes, totalBytes: total,
        });
      }
      const end = await this.sendEnd();
      if (!end.ok) {
        let abort = null;
        if (this.sendState) abort = await this.sendAbort(true);
        const restored = !!(abort?.ok && abort.restored) || !!end.restored;
        return {
          ok: false, message: end.message || 'Reload failed.',
          restored, rolledBack: restored,
          canRollback: !restored,
          backupPath: !restored ? begin.backupToken || this.sendState?.token : null,
        };
      }
      return { ok: true, target, files: staged.length, bytes, project };
    } catch (err) {
      let abort = null;
      if (this.sendState) abort = await this.sendAbort(true);
      const restored = !!(abort?.ok && abort.restored) || !!begin?.restored;
      this._recordFailure('restoreProject', err, { backupSlot, targetSlot });
      return {
        ok: false, message: String(err?.message || err),
        restored, canRollback: !restored,
        backupPath: !restored ? (this.sendState?.token || begin?.backupToken || null) : null,
      };
    }
  }

  async followStart() {
    if (!this.link) return { ok: false, reason: 'not-connected' };
    this.followEnabled = true;
    if (this.followTimer || this.followInFlight) return { ok: true };
    const token = ++this.followToken;
    const tick = async () => {
      if (!this.followEnabled || token !== this.followToken || !this.link) return;
      const link = this.link;
      this.followTimer = null;
      const run = (async () => {
        try {
          const status = await link.poll();
          if (!this.followEnabled || token !== this.followToken) return;
          this._emit(this.followStatusHandlers, status);
          const padIndex = status.bank * 16 + (status.pad - 1);
          const block = await link.padBlock(padIndex);
          if (!this.followEnabled || token !== this.followToken) return;
          const parsed = parseMk2PadState(block, padIndex);
          if (parsed) {
            this.padFrame = {
              buf: block, parsed, ts: Date.now(), project: status.project, padIndex,
              generation: this.link?.t?.generation ?? null, linkGeneration: this.linkGeneration,
            };
            const key = JSON.stringify(parsed);
            if (key !== this.followLastPad) {
              this.followLastPad = key;
              this._emit(this.followPadHandlers, parsed);
            }
          }
        } catch (e) {
          // Keep the first failure visible to diagnostics; do not hide it.
          this._recordFailure('follow', e, { ...this._linkIdentity() });
          if (!this._linkHealthy()) this._invalidatePadFrame('link-closed');
        }
      })();
      this.followInFlight = run;
      try { await run; } finally {
        if (this.followInFlight === run) this.followInFlight = null;
        if (this.followEnabled && token === this.followToken && this.link) {
          this.followTimer = setTimeout(() => { void tick(); }, 150);
        }
      }
    };
    this.followTimer = setTimeout(() => { void tick(); }, 150);
    return { ok: true };
  }

  async followStop() {
    this.followEnabled = false;
    this.followToken += 1;
    if (this.followTimer) clearTimeout(this.followTimer);
    this.followTimer = null;
    const pending = this.followInFlight;
    if (pending) {
      try { await pending; } catch (e) { /* ignore */ }
    }
    if (this.followInFlight === pending) this.followInFlight = null;
    return { ok: true };
  }

  onFollowStatus(handler) { this.followStatusHandlers.add(handler); return () => this.followStatusHandlers.delete(handler); }
  onFollowPad(handler) { this.followPadHandlers.add(handler); return () => this.followPadHandlers.delete(handler); }
  onSendPadProgress(handler) { this.sendPadHandlers.add(handler); return () => this.sendPadHandlers.delete(handler); }
  onProgress(handler) { this.progressHandlers.add(handler); return () => this.progressHandlers.delete(handler); }

}


// Android implementation of the desktop spa-fs bridge, backed by SAF.
// sdDirect.ts uses this for direct card writes (IMPORT/<project>/...).
const fsWriters = new Map();
let fsWriterSeq = 0;
async function androidFsListDir(token, relPath) {
  const listing = await SpaFiles.listFolder({ id: token, path: relPath || '' });
  const dirs = new Set();
  const files = [];
  for (const entry of listing.files || []) {
    const rel = String(entry.path || '');
    if (!rel) continue;
    const slash = rel.indexOf('/');
    if (slash >= 0) dirs.add(rel.slice(0, slash));
    else files.push({ name: rel, size: entry.size || 0, dir: false });
  }
  return [...[...dirs].map((name) => ({ name, size: 0, dir: true })), ...files];
}
if (typeof window !== 'undefined' && !window.spArchitectFs) {
  window.spArchitectFs = {
    async pickDirectory() {
      const picked = await SpaFiles.pickFolder({});
      if (!picked || picked.cancelled || !picked.id) return null;
      return { token: picked.id, name: picked.name || 'card', path: picked.name || 'card' };
    },
    // The shared desktop bridge treats these as existence checks when the
    // `create` flag is false (inspectSdCard). The Android SAF tree is only
    // readable via listFolder, so answer from a real listing: no-op stubs made
    // every card look like it already held all five machine families.
    async getDir(token, relPath, create) {
      if (create) return;
      const parts = String(relPath || '').split('/').filter(Boolean);
      const name = parts.pop();
      if (!name) return;
      const parent = parts.join('/');
      const entries = await androidFsListDir(token, parent);
      if (!entries.some((e) => e.dir && e.name === name)) {
        throw new Error('directory not found: ' + relPath);
      }
    },
    async getFile(token, relPath, create) {
      if (create) return;
      const parts = String(relPath || '').split('/').filter(Boolean);
      const name = parts.pop();
      if (!name) throw new Error('file not found: ' + relPath);
      const parent = parts.join('/');
      const entries = await androidFsListDir(token, parent);
      if (!entries.some((e) => !e.dir && e.name === name)) {
        throw new Error('file not found: ' + relPath);
      }
    },
    async createWritable(token, relPath) {
      const id = `w-${++fsWriterSeq}`;
      fsWriters.set(id, { token, relPath, started: false });
      return id;
    },
    async write(writerId, data) {
      const writer = fsWriters.get(writerId);
      if (!writer) throw new Error('writer expired');
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      await SpaFiles.writeToFolder({
        id: writer.token,
        path: writer.relPath,
        base64: toBase64(bytes),
        append: writer.started,
      });
      writer.started = true;
    },
    async close(writerId) { fsWriters.delete(writerId); },
    async abort(writerId) { fsWriters.delete(writerId); },
    async stat(token, relPath) {
      const listing = await SpaFiles.listFolder({ id: token, path: '' });
      const entry = (listing.files || []).find((f) => f.path === relPath);
      return { size: entry?.size || 0 };
    },
    async readFile(token, relPath) {
      const file = await SpaFiles.readFile({ id: token, path: relPath });
      return fromBase64(file.base64);
    },
    async listDir(token, relPath) {
      return androidFsListDir(token, relPath);
    },
    async freeSpace() { return null; },
  };
}

const bridge = new Mk2AndroidBridge();
window.spArchitectMk2 = bridge;

export default bridge;
