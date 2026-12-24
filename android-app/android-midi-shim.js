// Android Web MIDI shim.
//
// Android WebView does not expose Web MIDI on every build, and the SP-555 /
// SP-404 MK2 are class-compliant USB MIDI devices. This module gives the web
// app a small MIDIAccess implementation backed by the native SpaMidi plugin,
// so the existing midiEngine works unchanged.
import { registerPlugin, Capacitor } from '@capacitor/core';

const SpaMidi = registerPlugin('SpaMidi');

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

class ShimPort {
  constructor(info) {
    this.id = info.id;
    this.name = info.name || info.id;
    this.manufacturer = info.manufacturer || '';
    this.type = info.direction;
    this.state = 'connected';
    this.connection = 'closed';
    this.onmidimessage = null;
    this._listeners = new Set();
  }
  async open() {
    if (this.connection !== 'open') {
      await SpaMidi.open({ portId: this.id });
      this.connection = 'open';
    }
    return this;
  }
  async close() {
    if (this.connection === 'open') {
      try { await SpaMidi.close({ portId: this.id }); } catch (e) { /* ignore */ }
      this.connection = 'closed';
    }
  }
  send(data) {
    const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data || []);
    const run = async () => {
      await this.open();
      await SpaMidi.send({ portId: this.id, data: toBase64(bytes) });
    };
    void run().catch(() => { /* the UI reports port errors separately */ });
  }
  addEventListener(type, handler) {
    if (type === 'midimessage' && handler) this._listeners.add(handler);
  }
  removeEventListener(type, handler) {
    if (type === 'midimessage' && handler) this._listeners.delete(handler);
  }
  _message(data) {
    const event = { data, target: this, currentTarget: this, timeStamp: Date.now() };
    try { this.onmidimessage?.(event); } catch (e) { /* ignore */ }
    for (const handler of this._listeners) {
      try { handler(event); } catch (e) { /* ignore */ }
    }
  }
}

async function buildAccess() {
  const result = await SpaMidi.list();
  const inputs = new Map();
  const outputs = new Map();
  const byId = new Map();
  for (const info of result.ports || []) {
    const port = new ShimPort(info);
    byId.set(port.id, port);
    if (info.direction === 'input') inputs.set(port.id, port);
    else outputs.set(port.id, port);
  }
  const access = {
    inputs,
    outputs,
    sysexEnabled: false,
    onstatechange: null,
    _byId: byId,
  };
  SpaMidi.addListener('midi', (event) => {
    const port = byId.get(event.portId);
    if (port) port._message(fromBase64(event.data));
  });
  return access;
}

if (typeof navigator !== 'undefined' && Capacitor?.getPlatform?.() === 'android') {
  const nativeRequest = typeof navigator.requestMIDIAccess === 'function'
    ? navigator.requestMIDIAccess.bind(navigator)
    : null;
  try {
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async function requestMIDIAccess(options) {
        try {
          return await buildAccess();
        } catch (err) {
          if (nativeRequest) return nativeRequest(options);
          throw err;
        }
      },
    });
  } catch (e) {
    // Some WebViews define a non-configurable property; the native Web MIDI
    // implementation is then used as-is.
  }
}
