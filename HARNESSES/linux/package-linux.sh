#!/usr/bin/env bash
# Assemble the Linux x86_64 beta from the Electron runtime + Vite bundle.
#
# Produces (in $OUT_DIR):
#   SP-Architect-Linux-x86_64-$VERSION.AppImage
#   SP-Architect-Linux-x86_64-$VERSION.deb
#   SP-Architect-Linux-x86_64-$VERSION.tar.gz
#
# Required:
#   ELECTRON_ZIP   electron-v38.8.6-linux-x64.zip
#   dist/          fresh `npm run build` output (or VITE bundle)
# Optional:
#   APPIMAGE_TOOL  appimagetool-x86_64.AppImage (skip AppImage when absent)
#   VERSION        default 1.0.0-beta.10
#   OUT_DIR        default $HOME/SP-Architect-LINUX
#
# Runs on Ubuntu 22.04+ (dpkg-deb, tar, unzip). No macOS-specific tools.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="${VERSION:-1.0.0-beta.10}"
OUT_DIR="${OUT_DIR:-$HOME/SP-Architect-LINUX}"
ELECTRON_ZIP="${ELECTRON_ZIP:?set ELECTRON_ZIP to electron-v38.8.6-linux-x64.zip}"
APPIMAGE_TOOL="${APPIMAGE_TOOL:-}"
DEB_VERSION="${VERSION//-/\~}"   # Debian sorts 1.0.0~beta.10 before 1.0.0

[ -f "$ELECTRON_ZIP" ] || { echo "missing $ELECTRON_ZIP" >&2; exit 1; }
[ -d "$ROOT/dist" ] || { echo "missing $ROOT/dist (run npm run build)" >&2; exit 1; }
for f in main.js preload.js mk2-link.js zip-temp.js package.json; do
  [ -f "$ROOT/desktop/$f" ] || { echo "missing desktop/$f" >&2; exit 1; }
done
[ -f "$ROOT/assets/app-icon.png" ] || { echo "missing assets/app-icon.png" >&2; exit 1; }

WORK="$(mktemp -d /tmp/spa-linux-XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/SP-Architect"
mkdir -p "$STAGE" "$OUT_DIR"

echo "-- Electron runtime"
unzip -q "$ELECTRON_ZIP" -d "$STAGE"
rm -f "$STAGE/resources/default_app.asar"
mv "$STAGE/electron" "$STAGE/sp-architect"
chmod +x "$STAGE/sp-architect" "$STAGE/chrome-sandbox" 2>/dev/null || true

echo "-- app payload"
mkdir -p "$STAGE/resources/app"
cp -R "$ROOT/dist" "$STAGE/resources/app/dist"
cp "$ROOT/desktop/main.js" "$ROOT/desktop/preload.js" \
   "$ROOT/desktop/mk2-link.js" "$ROOT/desktop/zip-temp.js" \
   "$STAGE/resources/app/"
# Windows-only helper; harmless on Linux and keeps main.js's conditional require.
cp "$ROOT/desktop/card-write-win.js" "$STAGE/resources/app/" 2>/dev/null || true
cp "$ROOT/assets/app-icon.png" "$STAGE/resources/app/icon.png"

python3 - "$ROOT/desktop/package.json" "$STAGE/resources/app/package.json" "$VERSION" <<'PY'
import json, sys
src, dst, version = sys.argv[1], sys.argv[2], sys.argv[3]
with open(src) as f:
    data = json.load(f)
data["version"] = version
data["productName"] = "SP Architect"
data["private"] = True
with open(dst, "w") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
PY

BUILD_ID="$(grep -o 'assets/index-[^"]*\.js' "$ROOT/dist/index.html" | head -1 | sed 's|assets/index-||; s|\.js||')"
cat > "$WORK/README-LINUX.txt" <<TXT
SP Architect — version Linux (beta)
===================================

Version : ${VERSION}
Build  : ${BUILD_ID:-dev}
Date   : $(date +%d/%m/%Y)

LANCER L'APPIMAGE
-----------------
  chmod +x SP-Architect-Linux-x86_64-${VERSION}.AppImage
  ./SP-Architect-Linux-x86_64-${VERSION}.AppImage
L'AppImage lance l'app avec --no-sandbox (le bac à sable Chromium ne peut pas
être installé en setuid dans une AppImage). Si FUSE n'est pas disponible :
  ./SP-Architect-Linux-x86_64-${VERSION}.AppImage --appimage-extract-and-run

INSTALLER LE .DEB (recommandé pour le lien USB MK2)
---------------------------------------------------
  sudo apt install ./SP-Architect-Linux-x86_64-${VERSION}.deb
  sp-architect
Le paquet installe aussi la règle udev du SP-404 MK2 (VID 0582, PID 02e7).
Débranche/rebranche la MK2 après l'installation.

LIEN USB SP-404 MK2
-------------------
- Brancher la MK2 en USB, l'allumer, puis ouvrir MK2 > STORAGE ou LIVE.
- Le port doit apparaître comme "SP-404MK2 ttyACM0" (ou ttyUSB0).
- Si aucun port : vérifier \`ls /dev/ttyACM*\`, puis
  \`sudo udevadm control --reload-rules && sudo udevadm trigger\`.
- L'AppImage ne peut pas installer udev : copier la règle fournie
  (99-sp-architect.rules) dans /etc/udev/rules.d/ et recharger udev.

CE QUI EST DISPONIBLE
---------------------
- Modules SP-303, SP-404 OG, SP-404 SX/A, SP-404 MK2, SP-555.
- Import/export, cartes, projets .spa, écriture directe.
- Lien USB MK2 (LIVE, pull, envoi projet, patterns, écrans).
- Écriture carte via le sélecteur de dossier natif.

LIMITES CONNUES (BETA LINUX)
----------------------------
- MIDI SP-555 : le pont CoreMIDI natif est macOS-only ; le MIDI Web reste
  disponible selon la distribution/ALSA.
- L'app n'est pas signée.
- Testé en CI (lancement sans interface) ; le matériel USB doit être validé
  par les testeurs.

EN CAS DE PROBLÈME
------------------
Lancer depuis un terminal pour voir les messages, et préciser la distribution,
la version du noyau et le modèle de SP.
TXT

# ------------------------------------------------------------------ smoke test
if command -v xvfb-run >/dev/null 2>&1; then
  echo "-- smoke test (xvfb)"
  set +e
  timeout 30s xvfb-run -a env SP_SMOKE=1 "$STAGE/sp-architect" --no-sandbox --disable-gpu \
    > "$WORK/smoke.log" 2>&1
  RC=$?
  set -e
  if ! grep -q "smoke-ok" "$WORK/smoke.log"; then
    echo "smoke test failed (rc=$RC)" >&2
    tail -60 "$WORK/smoke.log" >&2
    exit 1
  fi
  echo "   window-ready + smoke-ok"
fi

# ---------------------------------------------------------------------- tar.gz
echo "-- tar.gz"
TAR="$OUT_DIR/SP-Architect-Linux-x86_64-${VERSION}.tar.gz"
rm -f "$TAR"
cp "$WORK/README-LINUX.txt" "$STAGE/LISEZ-MOI.txt"
cp "$ROOT/HARNESSES/linux/99-sp-architect.rules" "$STAGE/99-sp-architect.rules"
tar -C "$WORK" -czf "$TAR" "SP-Architect"
cp "$ROOT/HARNESSES/linux/99-sp-architect.rules" "$OUT_DIR/99-sp-architect.rules"

# ------------------------------------------------------------------------- deb
echo "-- deb"
DEBROOT="$WORK/deb"
mkdir -p "$DEBROOT/DEBIAN" \
         "$DEBROOT/opt/sp-architect" \
         "$DEBROOT/usr/bin" \
         "$DEBROOT/usr/share/applications" \
         "$DEBROOT/usr/share/icons/hicolor/512x512/apps" \
         "$DEBROOT/lib/udev/rules.d"
cp -R "$STAGE"/. "$DEBROOT/opt/sp-architect/"
cp "$ROOT/assets/app-icon.png" "$DEBROOT/usr/share/icons/hicolor/512x512/apps/sp-architect.png"
cat > "$DEBROOT/usr/bin/sp-architect" <<'SH'
#!/bin/sh
exec /opt/sp-architect/sp-architect "$@"
SH
chmod 755 "$DEBROOT/usr/bin/sp-architect"
cat > "$DEBROOT/usr/share/applications/sp-architect.desktop" <<'DESK'
[Desktop Entry]
Type=Application
Name=SP Architect
GenericName=SP Sampler Editor
Comment=Editor for Roland SP samplers
Exec=sp-architect %U
Icon=sp-architect
Terminal=false
Categories=AudioVideo;Audio;Music;
StartupWMClass=SP Architect
DESK
cp "$ROOT/HARNESSES/linux/99-sp-architect.rules" "$DEBROOT/lib/udev/rules.d/99-sp-architect.rules"
INSTALLED_KB="$(du -sk "$DEBROOT/opt/sp-architect" | awk '{print $1}')"
cat > "$DEBROOT/DEBIAN/control" <<CTRL
Package: sp-architect
Version: ${DEB_VERSION}
Section: sound
Priority: optional
Architecture: amd64
Installed-Size: ${INSTALLED_KB}
Maintainer: Sébastien Charpiot <sound.sculpture@gmail.com>
Depends: libgtk-3-0 | libgtk-3-0t64, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0 | libatspi2.0-0t64, libuuid1, libsecret-1-0, libasound2 | libasound2t64, libgbm1
Description: Editor for Roland SP samplers
 SP Architect edits and organizes sets for the SP-303, SP-404 OG,
 SP-404 SX/A, SP-404 MK2 and SP-555, including direct USB to the MK2.
CTRL
cat > "$DEBROOT/DEBIAN/postinst" <<'SH'
#!/bin/sh
set -e
chmod 4755 /opt/sp-architect/chrome-sandbox 2>/dev/null || true
if command -v udevadm >/dev/null 2>&1; then
  udevadm control --reload-rules >/dev/null 2>&1 || true
  udevadm trigger --subsystem-match=usb --attr-match=idVendor=0582 >/dev/null 2>&1 || true
fi
exit 0
SH
cat > "$DEBROOT/DEBIAN/postrm" <<'SH'
#!/bin/sh
set -e
if command -v udevadm >/dev/null 2>&1; then
  udevadm control --reload-rules >/dev/null 2>&1 || true
fi
exit 0
SH
chmod 755 "$DEBROOT/DEBIAN/postinst" "$DEBROOT/DEBIAN/postrm"
DEB="$OUT_DIR/SP-Architect-Linux-x86_64-${VERSION}.deb"
rm -f "$DEB"
dpkg-deb --build --root-owner-group "$DEBROOT" "$DEB" >/dev/null

# -------------------------------------------------------------------- AppImage
if [ -n "$APPIMAGE_TOOL" ] && [ -x "$APPIMAGE_TOOL" ]; then
  echo "-- AppImage"
  APPDIR="$WORK/SP Architect.AppDir"
  mkdir -p "$APPDIR/usr/bin" "$APPDIR/usr/share/icons/hicolor/512x512/apps"
  cp -R "$STAGE" "$APPDIR/usr/bin/sp-architect"
  cp "$ROOT/assets/app-icon.png" "$APPDIR/sp-architect.png"
  cp "$ROOT/assets/app-icon.png" "$APPDIR/usr/share/icons/hicolor/512x512/apps/sp-architect.png"
  cp "$DEBROOT/usr/share/applications/sp-architect.desktop" "$APPDIR/sp-architect.desktop"
  cat > "$APPDIR/AppRun" <<'SH'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/bin/sp-architect/sp-architect" --no-sandbox "$@"
SH
  chmod 755 "$APPDIR/AppRun"
  APPIMAGE="$OUT_DIR/SP-Architect-Linux-x86_64-${VERSION}.AppImage"
  rm -f "$APPIMAGE"
  ARCH=x86_64 VERSION="$VERSION" APPIMAGE_EXTRACT_AND_RUN=1 \
    "$APPIMAGE_TOOL" "$APPDIR" "$APPIMAGE" >/dev/null
  chmod +x "$APPIMAGE"
else
  echo "-- AppImage skipped (APPIMAGE_TOOL not set)"
fi

# ---------------------------------------------------------------------- hashes
cd "$OUT_DIR"
sha256sum SP-Architect-Linux-x86_64-${VERSION}.* > SHA256SUMS.txt
echo
ls -lh SP-Architect-Linux-x86_64-${VERSION}.*
echo
cat SHA256SUMS.txt
