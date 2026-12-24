/**
 * Host capabilities.
 *
 * The renderer ships as one bundle for macOS and Windows; only a few features
 * depend on the host. The values come from the preload bridge, so a plain
 * browser (dev server, harnesses) falls back to the macOS defaults it has
 * always behaved like.
 */

interface SpArchitectAppBridge {
  platform?: string;
  /** CFBundleVersion of the packaged desktop app (App Store / DMG builds). */
  build?: string;
  versions?: { electron?: string; chrome?: string; node?: string };
}

interface Sp555Bridge {
  start(): Promise<{ ok: boolean; running?: boolean; reason?: string }>;
  stop(): Promise<{ ok: boolean }>;
  status(): Promise<{ ok: boolean; running: boolean; wanted: boolean; helper: boolean }>;
}

interface ClipboardBridge {
  write(text: string): Promise<{ ok: boolean; message?: string }>;
}

interface PowerBridge {
  block(): Promise<{ ok: boolean; id?: number }>;
  unblock(): Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    spArchitectApp?: SpArchitectAppBridge;
    spArchitectSp555?: Sp555Bridge;
    spArchitectClipboard?: ClipboardBridge;
    spaPower?: PowerBridge;
  }
}

/** Native SP-555 MIDI helper (bundled, macOS only). */
export function sp555MidiBridge(): Sp555Bridge | null {
  if (typeof window === 'undefined') return null;
  return window.spArchitectSp555 ?? null;
}

export const HOST_PLATFORM: string =
  typeof window !== 'undefined' ? window.spArchitectApp?.platform ?? 'darwin' : 'darwin';

export const IS_WINDOWS = HOST_PLATFORM === 'win32';

/**
 * The MK2 USB link speaks a CDC-ACM serial protocol. macOS opens the tty
 * directly; Windows goes through `desktop/mk2-serial-win.ps1`, because Node
 * cannot set a COM port's baud rate and its synchronous reads block the main
 * process. Both backends are compiled in, so the flag is on for both — it stays
 * as the single switch for a host that ships without a serial backend.
 */
const capacitor = typeof window !== 'undefined' ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string; platform?: string } }).Capacitor : undefined;
/** True inside the iPad (Capacitor) build. */
export const IS_CAPACITOR_APP = !!(
  capacitor &&
  (typeof capacitor.isNativePlatform === 'function' ? capacitor.isNativePlatform() : capacitor.platform === 'ios')
);

/** True inside the Android (Capacitor) build. */
export const IS_ANDROID_HOST = !!(
  capacitor &&
  (typeof capacitor.getPlatform === 'function' ? capacitor.getPlatform() : capacitor.platform) === 'android'
);

/** The MK2 link needs a serial port: iPadOS has none, Android has the native USB plugin. */
export const MK2_USB_AVAILABLE = !IS_CAPACITOR_APP || IS_ANDROID_HOST;

/** Reliable clipboard write in the packaged Electron app. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const bridge = window.spArchitectClipboard;
    if (bridge) {
      const res = await bridge.write(text);
      if (res.ok) return true;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  return false;
}
