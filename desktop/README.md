# Bureau / Electron

Copie versionnée du processus principal utilisé par le build macOS/Windows.

- `main.js` — fenêtre, IPC, lien vendor MK2, MIDI, SP-555, export
- `preload.js` — pont `window.spArchitect*`
- `mk2-link.js` — protocole USB MK2 (lecture + écriture)
- `package.json` — dépendances Electron

Le dossier `native/` (libusb + pont SP-555) reste hors dépôt : ce sont des
binaires, copiés depuis `~/sp-architect-build/app/native` au packaging.

Ces fichiers sont copiés dans `~/sp-architect-build/app` puis dans
`SP Architect.app/Contents/Resources/app` par le script de build.
