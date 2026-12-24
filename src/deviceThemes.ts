import { DeviceId } from './types/sp404';

export type UIThemeMode = 'light' | 'dark';

export interface DeviceUITheme {
  /** Primary accent used for selected bank/pad, buttons, links. */
  accent: string;
  /** Slightly darker accent for text on light surfaces. */
  accentText: string;
  /** LED / display readout colour (SP machines use red LEDs). */
  display: string;
  /** Metallic shell top/bottom for the header. */
  shell1: string;
  shell2: string;
  /** Subtle tint layered over the main panels. */
  panelTint: string;
  /** Loaded pad surface, per machine. */
  padSurface: string;
  /** Loaded pad border, per machine. */
  padBorder: string;
  /** Empty pad surface, per machine. */
  padEmpty: string;
  /** Panel/pad radius, per machine. */
  radius: string;
}

const THEMES: Record<DeviceId, Record<UIThemeMode, DeviceUITheme>> = {
  'SP-202': {
    dark: { accent: '#d8b36a', accentText: '#d8b36a', display: '#ff3b30', shell1: '#2a2720', shell2: '#171612', panelTint: 'rgba(216,179,106,0.12)', padSurface: '#24211b', padBorder: '#4a4030', padEmpty: '#181612', radius: '10px' },
    light: { accent: '#a8782c', accentText: '#8a5e1e', display: '#c92a2a', shell1: '#d9d2c0', shell2: '#bdb4a0', panelTint: 'rgba(168,120,44,0.10)', padSurface: '#e9e1cf', padBorder: '#b8a98c', padEmpty: '#ddd3c0', radius: '10px' },
  },
  'SP-303': {
    dark: { accent: '#e23b3b', accentText: '#ff5a5a', display: '#ff3b30', shell1: '#24262a', shell2: '#101113', panelTint: 'rgba(226,59,59,0.14)', padSurface: '#241f21', padBorder: '#4a2a2e', padEmpty: '#171416', radius: '10px' },
    light: { accent: '#b91c1c', accentText: '#7f1616', display: '#c92a2a', shell1: '#c3c6ca', shell2: '#8d9298', panelTint: 'rgba(185,28,28,0.10)', padSurface: '#f3e3e3', padBorder: '#c98c8c', padEmpty: '#ead7d7', radius: '10px' },
  },
  'SP-404_OG': {
    dark: { accent: '#ff7a00', accentText: '#ff9a33', display: '#ff2a2a', shell1: '#1c1e22', shell2: '#0b0c0e', panelTint: 'rgba(255,122,0,0.13)', padSurface: '#242320', padBorder: '#4a4034', padEmpty: '#181715', radius: '12px' },
    light: { accent: '#ff8a1f', accentText: '#a34800', display: '#c92a2a', shell1: '#c7cbd1', shell2: '#98a0a8', panelTint: 'rgba(224,106,0,0.14)', padSurface: '#fdf1e3', padBorder: '#e0b77e', padEmpty: '#f2e4d3', radius: '12px' },
  },
  'SP-404_SX_A': {
    dark: { accent: '#46d17a', accentText: '#6ee39a', display: '#ff2b2b', shell1: '#2a2c2f', shell2: '#111214', panelTint: 'rgba(70,209,122,0.13)', padSurface: '#18211c', padBorder: '#2f5140', padEmpty: '#101613', radius: '12px' },
    light: { accent: '#23b465', accentText: '#0f6440', display: '#c92a2a', shell1: '#b7bbc0', shell2: '#82878d', panelTint: 'rgba(47,191,107,0.14)', padSurface: '#eafaf0', padBorder: '#86d3a8', padEmpty: '#dcf2e5', radius: '12px' },
  },
  'SP-404_MK2': {
    dark: { accent: '#f7c948', accentText: '#ffd95e', display: '#ff3b30', shell1: '#17181b', shell2: '#08090a', panelTint: 'rgba(247,201,72,0.12)', padSurface: '#221f14', padBorder: '#4d4425', padEmpty: '#16140c', radius: '8px' },
    light: { accent: '#ffd21f', accentText: '#8a6d00', display: '#c92a2a', shell1: '#b8b9bd', shell2: '#8a8b8f', panelTint: 'rgba(245,196,0,0.16)', padSurface: '#fffae6', padBorder: '#e3c65e', padEmpty: '#f7f0cf', radius: '8px' },
  },
  'SP-505': {
    dark: { accent: '#4aa3ff', accentText: '#74b9ff', display: '#ff3b30', shell1: '#22262b', shell2: '#111419', panelTint: 'rgba(74,163,255,0.12)', padSurface: '#1d2229', padBorder: '#2e4a66', padEmpty: '#14181d', radius: '10px' },
    light: { accent: '#1f6fae', accentText: '#195d91', display: '#c92a2a', shell1: '#c3c9d1', shell2: '#a4adb8', panelTint: 'rgba(31,111,174,0.10)', padSurface: '#e3edf7', padBorder: '#8fb3d4', padEmpty: '#d8e5f1', radius: '10px' },
  },
  'SP-555': {
    dark: { accent: '#3aa6ff', accentText: '#6fc0ff', display: '#ff3b30', shell1: '#25272b', shell2: '#101113', panelTint: 'rgba(58,166,255,0.12)', padSurface: '#1c2329', padBorder: '#2c4a63', padEmpty: '#12181d', radius: '12px' },
    light: { accent: '#4dc3ff', accentText: '#0a6a9e', display: '#c92a2a', shell1: '#c8ccd2', shell2: '#9aa0a8', panelTint: 'rgba(63,181,255,0.16)', padSurface: '#e8f5fd', padBorder: '#9ccdea', padEmpty: '#dceffa', radius: '12px' },
  },
};

export function getDeviceUITheme(device: DeviceId, mode: UIThemeMode): DeviceUITheme {
  return THEMES[device]?.[mode] ?? THEMES['SP-404_OG'][mode];
}
