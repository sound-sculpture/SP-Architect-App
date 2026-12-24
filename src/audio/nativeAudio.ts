/**
 * Bridge to the native iOS audio engine (`SpaAudioPlugin.swift`).
 *
 * Present only inside the Capacitor iPad app: `window.Capacitor` is undefined
 * in the Electron builds and in a plain browser, so every helper here is a
 * no-op there and the Web Audio engine stays in charge, unchanged.
 *
 * The native side streams from a file, which is what keeps memory flat on
 * multi-gigabyte projects and removes the first-tap decode.
 */

export interface NativeAudioPlugin {
  stage(options: { id: string; base64: string }): Promise<{ path: string; bytes: number }>;
  play(options: {
    id: string;
    path: string;
    gain?: number;
    rate?: number;
    pan?: number;
    loop?: boolean;
    start?: number;
    end?: number;
  }): Promise<void>;
  stop(options: { id: string }): Promise<void>;
  stopAll(): Promise<void>;
  unload(options: { path: string }): Promise<void>;
  setVolume(options: { id: string; gain: number }): Promise<void>;
  setPan(options: { id: string; pan: number }): Promise<void>;
  setRate(options: { id: string; rate: number }): Promise<void>;
  /** Re-arm the AVAudioSession + engine after the app wakes. `force` rebuilds it. */
  wake?(options?: { force?: boolean }): Promise<void>;
  /** Native Now Playing metadata (Dynamic Island / Lock Screen / widget). */
  setNowPlaying?(options: { title: string; artist?: string; album?: string }): Promise<void>;
  clearNowPlaying?(): Promise<void>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
}

export function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap ?? null;
}

/** The native plugin, or null on every host that does not have it. */
export function nativeAudio(): NativeAudioPlugin | null {
  const cap = capacitorGlobal();
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.SpaAudio as NativeAudioPlugin | undefined;
  return plugin && typeof plugin.play === 'function' ? plugin : null;
}

/** Blob -> base64 (no data: prefix), used for the one-time staging call. */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}
