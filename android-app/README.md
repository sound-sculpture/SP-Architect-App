# SP Architect — Android wrapper

Capacitor Android wrapper for SP Architect (GPL-3.0-or-later, see `../LICENSE`).

## Contents

- `android/` — Gradle project (`com.sparchitect.app`), native plugins:
  - `Mk2UsbPlugin.java` — USB serial transport for the SP-404 MK2 (CDC-ACM),
  - `SpaMidiPlugin.java`, `SpaFilesPlugin.java`, `SpaPowerPlugin.java`
- `android-mk2-bridge.js` — Android WebView bridge around the MK2 protocol
- `android-mk2-protocol.js` — protocol/file API module generated from
  `../desktop/mk2-link.js`; based on SparkyMK2 (GPL-3.0-or-later, see `../NOTICE`)
- `android-midi-shim.js` — Web MIDI shim
- `tests/mk2-regressions.cjs` — Node regression suite for the bridge/protocol

## Build

Prerequisites: JDK 21, Android SDK (platform 36, build-tools 36), Node.js 22+.

```sh
# 1. Build the web app from the repository root
npm install && npm run build
# 2. Copy the built UI into the Capacitor www folder
rm -rf android-app/www && cp -R dist android-app/www
# 3. Install wrapper deps and sync Capacitor
cd android-app && npm install && npx cap sync android
# 4. Provide your own signing key (never commit it)
cp android/keystore.properties.example android/keystore.properties
# edit storeFile/storePassword/keyAlias/keyPassword, place your .jks outside git
# 5. Build
export JAVA_HOME=/path/to/jdk-21
./android/gradlew -p android assembleRelease
```

The release APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

## Test

```sh
node tests/mk2-regressions.cjs
```

Requires the files from `../desktop/mk2-link.js` (protocol generator); no device
needed. The Android app targets Android 7.0+ (API 24) and is distributed outside
Google Play.
