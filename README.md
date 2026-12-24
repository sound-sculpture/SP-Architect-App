# SP Architect — source (desktop + Android)

Free and open-source (GPL-3.0-or-later) live-set manager and sample librarian for
the Roland **SP-303**, **SP-404 (OG)**, **SP-404 SX/A**, **SP-404 MK2** and **SP-555**.

This repository contains the source code for the desktop application
(macOS / Windows / Linux, Electron + React + Vite) and the Android application
(Capacitor). The iOS application distributed through TestFlight / the App Store is
maintained separately.

## License

SP Architect is free software: you can redistribute it and/or modify it under the
terms of the **GNU General Public License v3.0 or later**. See [LICENSE](LICENSE)
and [NOTICE](NOTICE).

This repository was opened to fix the attribution of the SP-404 MK2 USB
implementation. That implementation in `desktop/mk2-link.js` and
`android-app/android-mk2-protocol.js` is based on
[SparkyMK2](https://github.com/TuscanPL/SparkyMK2) by TuscanPL
(GPL-3.0-or-later). Earlier distributed builds incorrectly stated that no
third-party code was used; that statement has been removed. Protocol notes in
SparkyMK2 `docs/re/` and other community sources are credited in
[NOTICE](NOTICE) and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).

## Layout

- `src/` — shared React/TypeScript application (desktop and mobile UI)
- `desktop/` — Electron main/preload process, MK2 USB link, Windows serial helper
- `public/`, `assets/`, `design/` — static assets and icons
- `HARNESSES/linux/` — Linux packaging script and udev rule
- `android-app/` — Capacitor Android wrapper and Android MK2 bridge (see
  `android-app/README.md`)
- `tests/` — small regression tests

## Build — web bundle (desktop renderer)

Requires Node.js 22+ (Node 24 recommended).

```sh
npm install
npm run build      # outputs dist/
npm run lint       # TypeScript check
```

The Electron runtime is not bundled in this repository; the releases use
Electron 38.8.6. Put `dist/` and `desktop/{main.js,preload.js,mk2-link.js,zip-temp.js,card-write-win.js,package.json}`
in `resources/app/` of the Electron runtime (same layout for macOS, Windows and
Linux). See `HARNESSES/linux/package-linux.sh` for the Linux assembly script
(used by `.github/workflows/linux.yml` upstream).

## Build — Android APK

See [`android-app/README.md`](android-app/README.md). In short:

1. `npm install && npm run build` at the repository root;
2. copy `dist/` to `android-app/www/`;
3. in `android-app/`: `npm install`, `npx cap sync android`, then
   `./android/gradlew -p android assembleRelease` with JDK 21 and the Android SDK.

Signing is **not** included: create `android-app/android/keystore.properties`
(see `keystore.properties.example`) and use your own release key.

## Notes

- SP-404 MK2 USB requires firmware 4.x/5.x, a data-capable USB cable and, on
  Android, a USB OTG cable and Android's USB permission prompt.
- The Linux `.deb` installs the udev rule for USB `0582:02e7`; with the AppImage
  install `HARNESSES/linux/99-sp-architect.rules` manually.
- No account, no cloud, no telemetry: the app runs locally.
- Roland and Boss are trademarks of their respective owners. SP Architect is not
  affiliated with or endorsed by Roland or Boss.
