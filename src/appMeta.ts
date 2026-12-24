/**
 * Public application metadata. Keep the version here (and in package.json)
 * so the About panel, the beta badge and the packaged app agree.
 */
export const APP_NAME = 'SP Architect';
// Desktop keeps its beta label; the iOS bundle overrides both values from the
// environment at build time so About shows the TestFlight build actually
// installed (1.0.0 (17)), not the web bundle's date.
// Written as literal `import.meta.env.X` so Vite replaces it at build time.
export const APP_VERSION = import.meta.env.VITE_APP_VERSION || '1.0.0-beta.9';
export const APP_CHANNEL = 'Beta';
export const APP_BUILD = '2026.11.25';
/** TestFlight build number, injected only by the iOS build. */
export const APP_STORE_BUILD = import.meta.env.VITE_APP_BUILD || '';
export const APP_AUTHOR = 'Sébastien Charpiot';
/**
 * Build id of the running bundle (the `index-XXXX.js` hash). Falls back to the
 * compile date when the app runs outside a Vite build (dev server).
 */
export function currentBuildId(): string {
  try {
    for (const script of Array.from(document.scripts)) {
      const match = /\/assets\/index-([A-Za-z0-9_-]+)\.js/.exec(script.src || '');
      if (match) return match[1];
    }
  } catch {
    /* no DOM */
  }
  return APP_BUILD;
}

export const APP_COPYRIGHT = '© 2026 Sébastien Charpiot. Licensed under GNU GPL v3.0 or later.';

export const APP_LICENSE_TITLE = 'GNU General Public License v3.0 or later';

export const APP_LICENSE_TEXT = `SP Architect is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

The source code is available at https://github.com/sound-sculpture/SP-Architect-App.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You remain responsible for backing up your projects and your cards before writing anything.

Everything runs locally. SP Architect collects no data, sends nothing to any server, and needs no account.

Roland and Boss are trademarks of their respective owners. SP Architect is not affiliated with or endorsed by Roland or Boss.`;

export const APP_REFERENCES = [
  'SP-404MK2 protocol and USB implementation: TuscanPL/SparkyMK2 (GPL-3.0-or-later) — see NOTICE',
  'Roland SP-404MK2 — RFPD / RFWV project format: ConvertWithMoss, gsterlin/sp404mk2-tools, ciscoittech/sp404mk2-sample-agent',
  'Roland SP-404 OG — RDAC / WVCINFO0 format: community analysis and test-card dumps',
  'Roland SP-404SX / A — PAD_INFO.BIN: MatthewCallis/super-pads (MIT), Uttori data-tools',
  'Roland SP-303 — RDAC / SMPINFO0: community documentation and tools',
  'Libraries: React, Vite, Tailwind CSS, lucide-react, JSZip, Electron',
];

export const APP_THANKS = [
  'Thanks to the first beta testers for their field reports and feedback.',
  'Full credits and acknowledgements to come.',
];
