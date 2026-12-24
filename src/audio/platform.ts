/**
 * Host detection shared by the audio layer.
 *
 * `isIOSPhoneHost` is deliberately narrow: iPhone only (Capacitor iOS + phone
 * width). iPad, macOS and Windows must keep their previous code paths.
 */
export function isIOSPhoneHost(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  if (cap?.getPlatform?.() !== 'ios') return false;
  return window.matchMedia('(max-width: 639px)').matches;
}

/** True in the Capacitor iOS app, iPad included (audio/engine diagnostics). */
export function isIOSHost(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return cap?.getPlatform?.() === 'ios';
}

/** True inside the Android (Capacitor) build. */
export const IS_ANDROID_HOST = (() => {
  if (typeof window === 'undefined') return false;
  const cap = (window as Window & { Capacitor?: { getPlatform?: () => string; platform?: string } }).Capacitor;
  return (typeof cap?.getPlatform === 'function' ? cap.getPlatform() : cap?.platform) === 'android';
})();
