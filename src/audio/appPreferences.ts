import {
  BankId,
  DEVICE_PROFILES,
  DeviceId,
  ORDERED_DEVICE_IDS,
  VISIBLE_DEVICE_IDS,
} from '../types/sp404';
import { DEFAULT_LANGUAGE, isLanguage, Language } from '../i18n/languages';
import { MK2_USB_AVAILABLE } from '../platform';
import { isIOSHost } from './platform';

export type AppTheme = 'light' | 'dark';
export type SetView = 'bank' | 'all';

export interface SkinPreference {
  /** Compressed data URL. Kept local to this browser/app install. */
  image: string;
  /** 0 = invisible, 1 = fully opaque. */
  opacity: number;
}

export interface AppPreferences {
  targetDevice: DeviceId;
  /** UI language. Defaults to English; untranslated keys fall back to English. */
  language: Language;
  theme: AppTheme;
  currentBank: BankId;
  setName: string;
  setView: SetView;
  volume: number;
  skins: Partial<Record<DeviceId, SkinPreference>>;
  /** MIDI: the port chosen per machine, and the routing switches. */
  midiInputId?: string | null;
  midiOutputId?: string | null;
  midiHwToApp?: boolean;
  midiAppToHw?: boolean;
  midiPoly?: boolean;
  /** Analyse the tempo of each file imported onto an MK2 pad. */
  mk2AutoBpm?: boolean;
  /** Tempo search range for the host-side BPM analysis. */
  bpmRange?: 'default' | 'r99' | 'r79' | 'r69' | 'r49';
  /** Fade length for the audio edit buttons, in milliseconds. */
  fadeMs?: number;
  /** Chosen playback device (`''` = the OS default, `setSinkId` id otherwise). */
  audioOutputId?: string;
  /** iPhone pad cards: `minimal` hides the length/MONO/BPM line entirely. */
  padInfo?: 'minimal' | 'full';
  /** iPad keeps its own choice: cards with details unless changed. */
  padInfoTablet?: 'minimal' | 'full';
}

export const PREFERENCES_STORAGE_KEY = 'sp-architect.preferences.v1';

/** Keep one skin under this size so all seven devices still fit in localStorage. */
export const MAX_SKIN_DATA_URL_LENGTH = 700_000;

export const DEFAULT_PREFERENCES: AppPreferences = {
  targetDevice: 'SP-404_OG',
  language: DEFAULT_LANGUAGE,
  theme: 'light',
  currentBank: 'C',
  setName: 'Live_Set_2026',
  setView: 'bank',
  volume: 0.85,
  skins: {},
  midiInputId: null,
  midiOutputId: null,
  midiHwToApp: true,
  midiAppToHw: false,
  midiPoly: true,
  mk2AutoBpm: false,
  bpmRange: 'default',
  fadeMs: 500,
  audioOutputId: '',
  padInfo: 'minimal',
};

export function firstBankForDevice(device: DeviceId): BankId {
  return DEVICE_PROFILES[device]?.banks[0] ?? 'A';
}

export function bankForDevice(device: DeviceId, bank: unknown): BankId {
  const profile = DEVICE_PROFILES[device];
  if (profile && profile.banks.includes(bank as BankId)) {
    return bank as BankId;
  }
  return firstBankForDevice(device);
}

function isVisibleDeviceId(value: unknown): value is DeviceId {
  return typeof value === 'string' && (VISIBLE_DEVICE_IDS as string[]).includes(value);
}

function isBankId(value: unknown): value is BankId {
  return typeof value === 'string' && (['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as string[]).includes(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function parseSkins(raw: unknown): Partial<Record<DeviceId, SkinPreference>> {
  const out: Partial<Record<DeviceId, SkinPreference>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const device of ORDERED_DEVICE_IDS) {
    const entry = (raw as Record<string, unknown>)[device];
    if (!entry || typeof entry !== 'object') continue;
    const image = (entry as { image?: unknown }).image;
    const opacity = (entry as { opacity?: unknown }).opacity;
    if (
      typeof image !== 'string' ||
      !image.startsWith('data:image/') ||
      image.length > MAX_SKIN_DATA_URL_LENGTH
    ) {
      continue;
    }
    out[device] = {
      image,
      opacity: typeof opacity === 'number' && Number.isFinite(opacity) ? clamp(opacity, 0, 1) : 0.42,
    };
  }
  return out;
}

export function loadPreferences(): AppPreferences {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_PREFERENCES, skins: {} };
  }
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES, skins: {} };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const savedDevice = isVisibleDeviceId(parsed.targetDevice)
      ? parsed.targetDevice
      : DEFAULT_PREFERENCES.targetDevice;
    // A host without the MK2 serial backend used to fall back to SX because the
    // MK2 module needed USB. On iPad/iPhone the MK2 module is now fully usable
    // locally (pads, patterns, screens), so the last module must be restored.
    const targetDevice =
      !MK2_USB_AVAILABLE && savedDevice === 'SP-404_MK2' && !isIOSHost()
        ? 'SP-404_SX_A'
        : savedDevice;
    const theme: AppTheme =
      parsed.theme === 'dark' || parsed.theme === 'light'
        ? parsed.theme
        : DEFAULT_PREFERENCES.theme;
    const currentBank = bankForDevice(
      targetDevice,
      isBankId(parsed.currentBank) ? parsed.currentBank : undefined
    );
    const setName =
      typeof parsed.setName === 'string' && parsed.setName.length <= 200
        ? parsed.setName
        : DEFAULT_PREFERENCES.setName;
    const setView: SetView =
      parsed.setView === 'all' || parsed.setView === 'bank'
        ? parsed.setView
        : DEFAULT_PREFERENCES.setView;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? clamp(parsed.volume, 0, 1)
        : DEFAULT_PREFERENCES.volume;
    return {
      targetDevice,
      language: isLanguage(parsed.language) ? parsed.language : DEFAULT_LANGUAGE,
      theme,
      currentBank,
      setName,
      setView,
      volume,
      skins: parseSkins(parsed.skins),
      midiInputId: typeof parsed.midiInputId === 'string' ? parsed.midiInputId : null,
      midiOutputId: typeof parsed.midiOutputId === 'string' ? parsed.midiOutputId : null,
      midiHwToApp: parsed.midiHwToApp !== false,
      midiAppToHw: parsed.midiAppToHw === true,
      midiPoly: parsed.midiPoly !== false,
      mk2AutoBpm: parsed.mk2AutoBpm === true,
      bpmRange:
        parsed.bpmRange === 'r99' ||
        parsed.bpmRange === 'r79' ||
        parsed.bpmRange === 'r69' ||
        parsed.bpmRange === 'r49'
          ? parsed.bpmRange
          : 'default',
      audioOutputId:
        typeof parsed.audioOutputId === 'string' && parsed.audioOutputId.length <= 200
          ? parsed.audioOutputId
          : '',
      fadeMs:
        parsed.fadeMs === 250 || parsed.fadeMs === 1000 || parsed.fadeMs === 2000
          ? parsed.fadeMs
          : 500,
    };
  } catch (err) {
    console.warn('SP Architect: could not read preferences', err);
    return { ...DEFAULT_PREFERENCES, skins: {} };
  }
}

export function savePreferences(preferences: AppPreferences): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
    return true;
  } catch (err) {
    console.warn('SP Architect: could not save preferences (storage full?)', err);
    return false;
  }
}

/**
 * Downscale/recompress a user skin before putting it in localStorage.
 * The returned data URL is deliberately bounded: seven device skins must not
 * exceed the browser's usual ~5 MB localStorage quota.
 */
export async function prepareSkinImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a PNG, JPEG, WebP or GIF image.');
  }
  if (file.size > 30 * 1024 * 1024) {
    throw new Error('Image is too large (30 MB maximum).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not read this image.'));
      image.src = objectUrl;
    });

    let maxWidth = 1600;
    let maxHeight = 1000;
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is not available.');
      // Flatten transparency onto a neutral dark background.
      ctx.fillStyle = '#17181b';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      let quality = 0.8;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > MAX_SKIN_DATA_URL_LENGTH && quality > 0.36) {
        quality -= 0.08;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
      if (dataUrl.length <= MAX_SKIN_DATA_URL_LENGTH) return dataUrl;
      maxWidth = Math.round(maxWidth * 0.72);
      maxHeight = Math.round(maxHeight * 0.72);
    }
    throw new Error('This image is still too heavy after compression. Try a smaller/simpler image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
