/**
 * Web MIDI shim for the iPad app.
 *
 * WKWebView has no `navigator.requestMIDIAccess`. The native `SpaMidi` plugin
 * (CoreMIDI) lists the ports and exchanges bytes, and this shim presents the
 * small part of the Web MIDI API the app's engine uses: `inputs`/`outputs`
 * maps, `onmidimessage`, and `output.send()`.
 *
 * Installed only in the Capacitor build; Safari, Electron and the desktop
 * builds keep their real Web MIDI / MIDI bridge untouched.
 */
import { capacitorGlobal } from './nativeAudio';

interface NativeMidiPort {
  id: string;
  name: string;
}

interface NativeMidiPlugin {
  list(): Promise<{ inputs?: NativeMidiPort[]; outputs?: NativeMidiPort[] }>;
  openInput(options: { id: string }): Promise<unknown>;
  closeInput(options: { id: string }): Promise<unknown>;
  send(options: { id: string; bytes: number[] }): Promise<unknown>;
  addListener?(event: string, handler: (payload: { bytes: number[] }) => void): void;
}

export function installNativeMidiShim(): void {
  if (typeof navigator === 'undefined') return;
  if ('requestMIDIAccess' in navigator) return;
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return;
  const plugin = cap.Plugins?.SpaMidi as NativeMidiPlugin | undefined;
  if (!plugin?.list) return;

  const listeners = new Set<(bytes: number[]) => void>();
  plugin.addListener?.('midiMessage', (payload) => {
    if (!payload?.bytes) return;
    for (const listener of listeners) {
      try {
        listener(payload.bytes);
      } catch {
        /* one bad handler must not stop the others */
      }
    }
  });

  const requestMIDIAccess = async () => {
    const res = await plugin.list();
    const inputs = new Map<string, Record<string, unknown>>();
    const outputs = new Map<string, Record<string, unknown>>();

    for (const port of res.inputs ?? []) {
      const entry: Record<string, unknown> = {
        id: port.id,
        name: port.name,
        type: 'input',
        state: 'connected',
        // Web MIDI ports expose open()/close(); the engine calls them.
        open: () => Promise.resolve(entry),
        close: () => {
          void plugin.closeInput({ id: port.id }).catch(() => undefined);
          return Promise.resolve(entry);
        },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      let handler: ((event: { data: Uint8Array }) => void) | null = null;
      const forward = (bytes: number[]) => {
        if (!handler) return;
        handler({ data: new Uint8Array(bytes) });
      };
      listeners.add(forward);
      Object.defineProperty(entry, 'onmidimessage', {
        get: () => handler,
        set: (fn: ((event: { data: Uint8Array }) => void) | null) => {
          handler = fn;
          if (fn) void plugin.openInput({ id: port.id }).catch(() => undefined);
          else void plugin.closeInput({ id: port.id }).catch(() => undefined);
        },
      });
      inputs.set(port.id, entry);
    }

    for (const port of res.outputs ?? []) {
      outputs.set(port.id, {
        id: port.id,
        name: port.name,
        type: 'output',
        state: 'connected',
        open: () => Promise.resolve(null),
        close: () => Promise.resolve(null),
        clear: () => undefined,
        send: (data: Uint8Array | number[]) => {
          void plugin
            .send({ id: port.id, bytes: Array.from(data as ArrayLike<number>) })
            .catch(() => undefined);
        },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      });
    }

    return {
      inputs,
      outputs,
      sysexEnabled: false,
      onstatechange: null,
    };
  };

  Object.defineProperty(navigator, 'requestMIDIAccess', {
    value: requestMIDIAccess,
    configurable: true,
  });
}
