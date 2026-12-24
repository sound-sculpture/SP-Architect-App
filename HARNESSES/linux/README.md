# Linux beta build

The Linux build uses the official Electron runtime + the Vite bundle, exactly
like the macOS and Windows builds. No apt packages are needed on the build
machine beyond `unzip`, `dpkg-deb`, `tar` and (for the smoke test) `xvfb`.

## Local build

```sh
# 1. Fresh web bundle
VITE_APP_VERSION=1.0.0-beta.10 npm run build

# 2. Linux Electron runtime
curl -L -o /tmp/electron-v38.8.6-linux-x64.zip \
  https://github.com/electron/electron/releases/download/v38.8.6/electron-v38.8.6-linux-x64.zip

# 3. appimagetool (optional; skips the AppImage when absent)
curl -L -o /tmp/appimagetool \
  https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
chmod +x /tmp/appimagetool

# 4. Package
ELECTRON_ZIP=/tmp/electron-v38.8.6-linux-x64.zip \
APPIMAGE_TOOL=/tmp/appimagetool \
VERSION=1.0.0-beta.10 \
OUT_DIR="$HOME/SP-Architect-LINUX" \
bash HARNESSES/linux/package-linux.sh
```

On Ubuntu 22.04 the script also runs a headless smoke test (`xvfb-run`):
`window-ready` + `smoke-ok` must appear, otherwise the build fails.

## GitHub Actions

`.github/workflows/linux.yml` is **manual only** (`workflow_dispatch`). It runs
on `ubuntu-22.04` for glibc compatibility and uploads the three artifacts plus
`SHA256SUMS.txt`. It does not build, sign, notarize or publish any other
platform.

## USB — SP-404 MK2

The `.deb` installs `/lib/udev/rules.d/99-sp-architect.rules` for USB
`0582:02e7` and reloads udev. Reconnect the MK2 after installing.

For the AppImage, copy the same rule manually:

```sh
sudo cp 99-sp-architect.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
sudo udevadm trigger
```

The serial code opens `/dev/ttyACM*`/`/dev/ttyUSB*` with `stty -F` on Linux and
prefers the port whose sysfs USB IDs are `0582:02e7` (labelled
`SP-404MK2 ttyACM0`).

## Known limitations (first Linux beta)

- SP-555 MIDI: the native CoreMIDI helper is macOS-only. Web MIDI remains
  available depending on the distribution/ALSA setup.
- The app is unsigned; the AppImage runs with `--no-sandbox` because a setuid
  Chromium sandbox cannot be installed inside an AppImage. The `.deb` sets
  `chrome-sandbox` setuid in `postinst` and runs with the sandbox enabled.
- Hardware USB/MIDI must be validated by testers; CI only proves the app
  launches.
