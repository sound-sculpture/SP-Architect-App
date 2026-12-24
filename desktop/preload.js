const { contextBridge, ipcRenderer, webUtils } = require('electron');

const argValue = (prefix) => {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
};

// Native folder access for direct SD/CF/SmartMedia writes. The renderer keeps
// the File System Access shape, but Electron delegates the dialog and file I/O
// to the main process so it works reliably on macOS and Windows.
contextBridge.exposeInMainWorld('spArchitectFs', {
  pickDirectory: () => ipcRenderer.invoke('spa-fs:pick-directory'),
  getDir: (token, relPath, create) => ipcRenderer.invoke('spa-fs:get-dir', token, relPath, create),
  getFile: (token, relPath, create) => ipcRenderer.invoke('spa-fs:get-file', token, relPath, create),
  createWritable: (token, relPath) => ipcRenderer.invoke('spa-fs:create-writer', token, relPath),
  write: (writerId, data) => ipcRenderer.invoke('spa-fs:write', writerId, data),
  close: (writerId) => ipcRenderer.invoke('spa-fs:close', writerId),
  abort: (writerId) => ipcRenderer.invoke('spa-fs:abort', writerId),
  stat: (token, relPath) => ipcRenderer.invoke('spa-fs:stat', token, relPath),
  readFile: (token, relPath) => ipcRenderer.invoke('spa-fs:read-file', token, relPath),
  freeSpace: (token) => ipcRenderer.invoke('spa-fs:free-space', token),
  listDir: (token, relPath) => ipcRenderer.invoke('spa-fs:list-dir', token, relPath),
});

// ZIP import: extract on the main process into the app temp folder, then read
// the entries from the local HTTP server. A dropped File has no path in newer
// Electron versions, hence `webUtils.getPathForFile`.
contextBridge.exposeInMainWorld('spArchitectZip', {
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },
  extract: (filePath) => ipcRenderer.invoke('spa-zip:extract', filePath),
  pick: () => ipcRenderer.invoke('spa-zip:pick'),
});

// Keep the host awake during a long export/import (Windows sleep used to run
// during a 20+ minute OG export).
contextBridge.exposeInMainWorld('spaPower', {
  block: () => ipcRenderer.invoke('spa-power:block'),
  unblock: () => ipcRenderer.invoke('spa-power:unblock'),
});

// Clipboard bridge (used by diagnostic logs; Chromium clipboard permissions
// are unreliable in the packaged Electron app).
contextBridge.exposeInMainWorld('spArchitectClipboard', {
  write: (text) => ipcRenderer.invoke('spa-clipboard:write', text),
});

// Renderer-side timings, appended to mk2-timings.log by the main process.
contextBridge.exposeInMainWorld('spaTiming', {
  log: (line) => ipcRenderer.invoke('spa-timing:log', line),
});

// Native SP-555 MIDI bridge. The helper is bundled with the app and started
// only while the MIDI panel is open; it publishes the CoreMIDI ports that the
// renderer sees through Web MIDI.
contextBridge.exposeInMainWorld('spArchitectSp555', {
  start: () => ipcRenderer.invoke('spa-sp555:start'),
  stop: () => ipcRenderer.invoke('spa-sp555:stop'),
  status: () => ipcRenderer.invoke('spa-sp555:status'),
});

// Host facts the renderer needs to adapt itself (the Windows beta ships
// without the MK2 USB link, which is only validated on macOS).
contextBridge.exposeInMainWorld('spArchitectApp', {
  platform: process.platform,
  build: argValue('--spa-build='),
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
});

// SP-404 MK2 USB link (read-only browse of the device storage and SD card).
contextBridge.exposeInMainWorld('spArchitectMk2', {
  ports: () => ipcRenderer.invoke('spa-mk2:ports'),
  connect: (devicePath) => ipcRenderer.invoke('spa-mk2:connect', devicePath),
  disconnect: () => ipcRenderer.invoke('spa-mk2:disconnect'),
  list: (volume, relPath) => ipcRenderer.invoke('spa-mk2:list', volume, relPath),
  diag: () => ipcRenderer.invoke('spa-mk2:diag'),
  padState: () => ipcRenderer.invoke('spa-mk2:pad-state'),
  padRead: (padIndex) => ipcRenderer.invoke('spa-mk2:pad-read', padIndex),
  padWrite: (request) => ipcRenderer.invoke('spa-mk2:pad-write', request),
  bankSelect: (bankIndex) => ipcRenderer.invoke('spa-mk2:bank-select', bankIndex),
  selectPad: (padIndex) => ipcRenderer.invoke('spa-mk2:select-pad', padIndex),
  selectProject: (index) => ipcRenderer.invoke('spa-mk2:select-project', index),
  renameProject: (index, name) => ipcRenderer.invoke('spa-mk2:rename-project', index, name),
  preview: (request) => ipcRenderer.invoke('spa-mk2:preview', request),
  waveform: (request) => ipcRenderer.invoke('spa-mk2:waveform', request),
  sendPad: (request) => ipcRenderer.invoke('spa-mk2:send-pad', request),
  deletePad: (padIndex) => ipcRenderer.invoke('spa-mk2:delete-pad', padIndex),
  renamePad: (request) => ipcRenderer.invoke('spa-mk2:rename-pad', request),
  onSendPadProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:send-pad-progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:send-pad-progress', listener);
  },
  bankFlags: (request) => ipcRenderer.invoke('spa-mk2:bank-flags', request),
  free: () => ipcRenderer.invoke('spa-mk2:free'),
  status: () => ipcRenderer.invoke('spa-mk2:status'),
  startRaw: () => ipcRenderer.invoke('spa-mk2:raw-start'),
  stopRaw: () => ipcRenderer.invoke('spa-mk2:raw-stop'),
  onRawFrame: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:raw-frame', listener);
    return () => ipcRenderer.removeListener('spa-mk2:raw-frame', listener);
  },
  followStart: () => ipcRenderer.invoke('spa-mk2:follow-start'),
  followParams: (enabled) => ipcRenderer.invoke('spa-mk2:follow-params', enabled),
  followStop: () => ipcRenderer.invoke('spa-mk2:follow-stop'),
  onFollowStatus: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:follow-status', listener);
    return () => ipcRenderer.removeListener('spa-mk2:follow-status', listener);
  },
  onFollowPad: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:follow-pad', listener);
    return () => ipcRenderer.removeListener('spa-mk2:follow-pad', listener);
  },
  download: (volume, relPath) => ipcRenderer.invoke('spa-mk2:download', volume, relPath),
  pull: (volume, relPath, options) => ipcRenderer.invoke('spa-mk2:pull', volume, relPath, options),
  cancelPull: () => ipcRenderer.invoke('spa-mk2:pull-cancel'),
  slots: () => ipcRenderer.invoke('spa-mk2:slots'),
  projects: () => ipcRenderer.invoke('spa-mk2:projects'),
  projectSignature: (index) => ipcRenderer.invoke('spa-mk2:project-signature', index),
  projectExtras: (index) => ipcRenderer.invoke('spa-mk2:project-extras', index),
  renderBounce: (index, defaultName, durationMs) =>
    ipcRenderer.invoke('spa-mk2:render-bounce', index, defaultName, durationMs),
  renderMultipad: (index, baseName, durationMs) =>
    ipcRenderer.invoke('spa-mk2:render-multipad', index, baseName, durationMs),
  savePicture: (index, name, bytes) => ipcRenderer.invoke('spa-mk2:save-picture', index, name, bytes),
  savePattern: (index, name, bytes) => ipcRenderer.invoke('spa-mk2:save-pattern', index, name, bytes),
  deletePatternCache: (index, name) => ipcRenderer.invoke('spa-mk2:delete-pattern-cache', index, name),
  deleteProjectFile: (request) => ipcRenderer.invoke('spa-mk2:delete-project-file', request),
  readProjectPatterns: (index, bank) => ipcRenderer.invoke('spa-mk2:read-project-patterns', index, bank),
  readPadconf: (index) => ipcRenderer.invoke('spa-mk2:read-padconf', index),
  readProjectFile: (request) => ipcRenderer.invoke('spa-mk2:read-project-file', request),
  onRenderProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:render-progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:render-progress', listener);
  },
  deleteEntry: (volume, relPath, isDir) =>
    ipcRenderer.invoke('spa-mk2:delete-entry', volume, relPath, isDir),
  moveEntry: (volume, from, to) => ipcRenderer.invoke('spa-mk2:move-entry', volume, from, to),
  copyEntry: (request) => ipcRenderer.invoke('spa-mk2:copy-entry', request),
  freeSpace: (volume) => ipcRenderer.invoke('spa-mk2:free-space', volume),
  deleteProject: (index) => ipcRenderer.invoke('spa-mk2:delete-project', index),
  sendBegin: (target, expectedBytes) => ipcRenderer.invoke('spa-mk2:send-begin', target, expectedBytes),
  sendFile: (relPath, bytes) => ipcRenderer.invoke('spa-mk2:send-file', relPath, bytes),
  writeProjectFile: (request) => ipcRenderer.invoke('spa-mk2:write-project-file', request),
  startFileDrag: (payload) => ipcRenderer.invoke('spa-file:start-drag', payload),
  sendEnd: () => ipcRenderer.invoke('spa-mk2:send-end'),
  sendAbort: (rollback) => ipcRenderer.invoke('spa-mk2:send-abort', rollback),
  onSendProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:send-progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:send-progress', listener);
  },
  backupProjects: (indexes) => ipcRenderer.invoke('spa-mk2:backup-projects', indexes),
  openBackup: () => ipcRenderer.invoke('spa-mk2:backup-open'),
  closeBackup: (token) => ipcRenderer.invoke('spa-mk2:backup-close', token),
  restoreProject: (token, backupSlot, targetSlot) =>
    ipcRenderer.invoke('spa-mk2:restore-project', token, backupSlot, targetSlot),
  onBackupProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:backup-progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:backup-progress', listener);
  },
  onRestoreProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:restore-progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:restore-progress', listener);
  },
  release: (token) => ipcRenderer.invoke('spa-mk2:release', token),
  onProgress: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('spa-mk2:progress', listener);
    return () => ipcRenderer.removeListener('spa-mk2:progress', listener);
  },
});

window.addEventListener('DOMContentLoaded', () => { document.title = 'SP Architect'; });
