/**
 * Keyboard layout awareness for the pad shortcuts.
 *
 * The pads are triggered by PHYSICAL key position (`KeyboardEvent.code`), so a
 * second-row key is always the same pad whatever the language of the keyboard.
 * The label shown on the pad follows the user's layout instead: on AZERTY the
 * key that produces "a" sits where a QWERTY keyboard has "q", and the pad shows
 * the letter the user actually sees.
 *
 * `navigator.keyboard.getLayoutMap()` is Chromium-only (Electron: available).
 * When it is missing we fall back to the QWERTY labels, so nothing breaks.
 */

/** Physical key for each of the 16 pads, in pad order (1..16). */
export const PAD_PHYSICAL_CODES = [
  'Digit1', 'Digit2', 'Digit3', 'Digit4',
  'KeyQ', 'KeyW', 'KeyE', 'KeyR',
  'KeyA', 'KeyS', 'KeyD', 'KeyF',
  'KeyZ', 'KeyX', 'KeyC', 'KeyV',
] as const;

/** QWERTY fallback labels, used when the layout map is unavailable. */
const QWERTY_LABELS: Record<string, string> = {
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
  KeyQ: 'Q', KeyW: 'W', KeyE: 'E', KeyR: 'R',
  KeyA: 'A', KeyS: 'S', KeyD: 'D', KeyF: 'F',
  KeyZ: 'Z', KeyX: 'X', KeyC: 'C', KeyV: 'V',
};

let layoutMap: Map<string, string> | null = null;
let loading: Promise<void> | null = null;

/**
 * Load the layout map once. Safe to call repeatedly; resolves even when the API
 * is unavailable (the fallback labels are used).
 */
export async function loadKeyboardLayout(): Promise<void> {
  if (layoutMap || typeof navigator === 'undefined') return;
  const api = (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } })
    .keyboard;
  if (!api?.getLayoutMap) return;
  if (!loading) {
    loading = api
      .getLayoutMap()
      .then((map) => {
        layoutMap = map;
      })
      .catch(() => {
        layoutMap = null;
      });
  }
  await loading;
}

/** True when the real layout has been read (used by the UI to re-render). */
export function hasKeyboardLayout(): boolean {
  return !!layoutMap;
}

/** Label to print on a pad for a given physical key. */
export function padKeyLabel(code: string): string {
  // Row 1 is the numeric row: on AZERTY the physical key prints &, é, ", ' —
  // the pad still means "pad 1..4", so label it with the digit.
  if (/^Digit[1-4]$/.test(code)) return code.slice(5);
  const fromLayout = layoutMap?.get(code);
  if (fromLayout) return fromLayout.toUpperCase();
  return QWERTY_LABELS[code] ?? code.replace(/^Key|^Digit/, '');
}

/** All 16 labels, in pad order. */
export function padKeyLabels(): string[] {
  return PAD_PHYSICAL_CODES.map((code) => padKeyLabel(code));
}

/** Pad number (1..16) for a physical key, or 0 when the key is not a pad key. */
export function padForCode(code: string): number {
  const index = (PAD_PHYSICAL_CODES as readonly string[]).indexOf(code);
  if (index >= 0) return index + 1;
  // Numpad digits 1-4 also map to the first row.
  const numpad = /^Numpad([1-4])$/.exec(code);
  if (numpad) return Number(numpad[1]);
  return 0;
}
