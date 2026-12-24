import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Trash2, Usb, HardDrive, Folder, FileAudio, RefreshCw, Download, AlertTriangle, ArrowLeft, Loader2, Unplug, Archive, ArchiveRestore, CheckSquare, Square, Pencil, MoveRight } from 'lucide-react';
import { useI18n } from '../i18n';
import { Mk2FileManagerModal } from './Mk2FileManagerModal';
import { useModalA11y } from '../hooks/useModalA11y';
import {
  INTERNAL_ROOT,
  Mk2Entry,
  Mk2Project,
  Mk2DownloadProgress,
  Mk2Status,
  Mk2Volume,
  Mk2BackupManifest,
  Mk2BackupProgress,
  Mk2RestoreProgress,
  formatBytes,
  mk2Bridge,
} from '../audio/mk2Storage';
import { DroppedFile } from '../audio/importService';
import { DEVICE_PROFILES } from '../types/sp404';

interface Mk2StorageModalProps {
  isLightMode?: boolean;
  onClose: () => void;
  /** Load a project pulled from the device into the sampler view. */
  onLoadProject?: (files: DroppedFile[]) => void;
}

function joinPath(base: string, name: string): string {
  return base ? `${base}/${name}` : name;
}

function volumeTitle(volume: Mk2Volume, t: (key: string) => string): string {
  return volume === 'internal' ? t('storage.internalMemory') : t('storage.sdCard');
}

export const Mk2StorageModal: React.FC<Mk2StorageModalProps> = ({
  isLightMode = false,
  onClose,
  onLoadProject,
}) => {
  const { t } = useI18n();
  const { ref, dialogProps } = useModalA11y({ onClose, label: t('storage.title') });
  const bridge = useMemo(() => mk2Bridge(), []);
  // Android's SAF bridge does not implement folder copy (download() returns
  // not-supported): hide the desktop-only "Copy folder" action there.
  const supportsFolderDownload = useMemo(
    () => typeof window === 'undefined' || !(window as { spArchitectMk2?: unknown }).spArchitectMk2,
    []
  );
  const [device, setDevice] = useState<string | null>(null);
  const [status, setStatus] = useState<Mk2Status | null>(null);
  const [freeKb, setFreeKb] = useState<number | null>(null);
  const totalKb = (DEVICE_PROFILES['SP-404_MK2'].maxStorageMB || 16384) * 1024;
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [volume, setVolume] = useState<Mk2Volume>('internal');
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<Mk2Entry[]>(INTERNAL_ROOT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [progress, setProgress] = useState<Mk2DownloadProgress | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [fileManagerOpen, setFileManagerOpen] = useState(false);
  const [projects, setProjects] = useState<Mk2Project[]>([]);
  const [projectsBusy, setProjectsBusy] = useState(false);
  const [linkDead, setLinkDead] = useState(false);
  const [deletingIndex, setDeletingIndex] = useState<number | null>(null);
  // Seconds spent erasing: a multi-gigabyte project legitimately holds the
  // device for a while, and a bare "erasing…" looked like a hang.
  const [eraseSeconds, setEraseSeconds] = useState(0);
  const [renamingProject, setRenamingProject] = useState<{ index: number; value: string } | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [dragOverEntry, setDragOverEntry] = useState<string | null>(null);
  const [movePicker, setMovePicker] = useState<{ entry: Mk2Entry; folder: string; entries: Mk2Entry[]; loading: boolean } | null>(null);
  const [lastMoveDest, setLastMoveDest] = useState<string | null>(null);
  const [cardFree, setCardFree] = useState<number | null>(null);
  const [pulling, setPulling] = useState(false);
  const [pullMsg, setPullMsg] = useState<string | null>(null);
  const [pullPercent, setPullPercent] = useState<number | null>(null);
  // Phase 1 of a pull copies the project to a temp folder on the Mac: the total
  // size is not known yet, so we show the moving byte count instead of a %.
  const [pullBytes, setPullBytes] = useState(0);
  const [pullFiles, setPullFiles] = useState(0);
  const [pullTotalBytes, setPullTotalBytes] = useState(0);
  const [pullTotalFiles, setPullTotalFiles] = useState(0);
  // scan = counting the project, copy = device -> Mac, read = Mac -> editor
  const [pullStage, setPullStage] = useState<'scan' | 'copy' | 'read'>('scan');

  // BACKUP PROJECT: raw copies of the internal slots and raw restore.
  const [showBackup, setShowBackup] = useState(false);
  const [selectedBackupSlots, setSelectedBackupSlots] = useState<number[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProgress, setBackupProgress] = useState<Mk2BackupProgress | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<Mk2RestoreProgress | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [backupSource, setBackupSource] = useState<{
    token: string;
    root: string;
    manifest: Mk2BackupManifest;
  } | null>(null);
  const [restoreSourceSlot, setRestoreSourceSlot] = useState<number | null>(null);
  const [restoreTargetSlot, setRestoreTargetSlot] = useState(1);

  const pullingRef = useRef(false);
  pullingRef.current = pulling;

  const connected = device !== null;
  const connectedRef = useRef(false);
  connectedRef.current = connected;

  const connect = useCallback(async () => {
    if (!bridge) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await bridge.connect();
      if (!res.ok) {
        setConnectError(
          res.reason === 'no-port'
            ? t('storage.noPort')
            : res.message || t('storage.connectionFailed')
        );
        return;
      }
      setDevice(res.device ?? null);
      setStatus(res.status ?? null);
      setFreeKb(res.freeKb ?? null);
      setVolume('internal');
      setPath('');
      setEntries(INTERNAL_ROOT);
      // Connect no longer probes free space (a 6-12 s storage read that could
      // desynchronise the link). Ask for it once the link is up, on its own.
      if (res.freeKb === undefined) {
        void bridge
          .free()
          .then((free) => {
            if (free.ok && typeof free.freeKb === 'number') setFreeKb(free.freeKb);
          })
          .catch(() => {
            /* the gauge stays empty */
          });
      }
    } finally {
      setConnecting(false);
    }
  }, [bridge]);

  const disconnect = useCallback(async () => {
    if (!bridge) return;
    await bridge.disconnect();
    setDevice(null);
    setStatus(null);
    setFreeKb(null);
    void bridge?.followStop?.();
    setEntries(INTERNAL_ROOT);
    setPath('');
  }, [bridge]);

  useEffect(() => {
    void connect();
    return () => {
      if (connectedRef.current && bridge) void bridge.disconnect();
    };
  }, [connect, bridge]);

  useEffect(() => {
    if (!bridge) return;
    return bridge.onProgress((p) => {
      setProgress(p);
      if (pullingRef.current && p.phase === 'pull') {
        setPullStage('copy');
        setPullBytes(p.bytes ?? 0);
        setPullFiles(p.files ?? 0);
        if (p.totalBytes) setPullTotalBytes(p.totalBytes);
        if (p.totalFiles) setPullTotalFiles(p.totalFiles);
        if (p.totalBytes && p.totalBytes > 0) {
          setPullPercent(Math.min(100, Math.round(((p.bytes ?? 0) / p.totalBytes) * 100)));
        }
      }
    });
  }, [bridge]);

  const load = useCallback(
    async (vol: Mk2Volume, rel: string) => {
      if (!bridge) return;
      setLoading(true);
      setError(null);
      try {
        if (vol === 'internal' && rel === '') {
          setEntries(INTERNAL_ROOT);
          return;
        }
        const res = await bridge.list(vol, rel);
        if (!res.ok) {
          setEntries([]);
          setError(
            res.reason === 'not-connected'
              ? t('storage.deviceDisconnected')
              : vol === 'card' && rel === ''
                ? t('storage.noSd')
                : res.errno === 8 || res.errno === 22
                  ? t('storage.folderUnreadable')
                  : res.message || t('storage.couldNotReadFolder')
          );
          return;
        }
        setEntries(res.entries ?? []);
      } finally {
        setLoading(false);
      }
    },
    [bridge]
  );

  useEffect(() => {
    if (!connected) return;
    void load(volume, path);
  }, [connected, volume, path, load]);

  const inProjectFolder = volume === 'internal' && path === 'ROLAND/SP-404MKII';

  const refreshFree = useCallback(async () => {
    if (!bridge) return;
    try {
      const res = await bridge.free();
      if (res.ok && typeof res.freeKb === 'number') setFreeKb(res.freeKb);
    } catch {
      /* keep the previous value */
    }
  }, [bridge]);

  const renameProjectRow = async (project: Mk2Project) => {
    if (!bridge?.renameProject || !renamingProject) return;
    const value = renamingProject.value.trim();
    if (!value) return;
    const res = await bridge.renameProject(project.index, value);
    if (res.ok) {
      setProjects((prev) =>
        prev.map((p) => (p.index === project.index ? { ...p, name: res.name || value } : p))
      );
      setNotice(t('storage.renamed', { name: res.name || value }));
      setRenamingProject(null);
    } else {
      setNotice(res.message || t('storage.renameFailed'));
    }
  };

  const loadProjects = useCallback(async () => {
    if (!bridge || !connected) return;
    setProjectsBusy(true);
    try {
      const res = await bridge.projects();
      // Always publish partial rows, and surface a typed/warning error in
      // Storage instead of silently handling only the success case.
      if (res.projects) setProjects(res.projects);
      if (res.linkDead !== undefined) setLinkDead(!!res.linkDead);
      if (!res.ok) {
        setNotice(res.message || t('storage.couldNotReadFolder'));
      } else if (res.warning) {
        setNotice(res.warning);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setProjectsBusy(false);
    }
  }, [bridge, connected, t]);

  useEffect(() => {
    if (connected && (inProjectFolder || showBackup)) void loadProjects();
  }, [connected, inProjectFolder, showBackup, loadProjects]);

  useEffect(() => {
    setSelectedBackupSlots((prev) =>
      prev.filter((slot) => projects.some((p) => p.index === slot && p.occupied))
    );
  }, [projects]);

  useEffect(() => {
    if (!bridge) return;
    const offBackup = bridge.onBackupProgress((p) => setBackupProgress(p));
    const offRestore = bridge.onRestoreProgress((p) => setRestoreProgress(p));
    return () => {
      offBackup();
      offRestore();
    };
  }, [bridge]);

  useEffect(() => {
    return () => {
      if (backupSource) void bridge?.closeBackup(backupSource.token);
    };
  }, [backupSource, bridge]);

  useEffect(() => {
    if (deletingIndex === null) {
      setEraseSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setEraseSeconds(0);
    const timer = window.setInterval(() => {
      setEraseSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [deletingIndex]);

  const deleteProject = async (project: Mk2Project) => {
    if (!bridge) return;
    const label = project.name || `PROJECT_${String(project.index).padStart(2, '0')}`;
    const ok = window.confirm(
      `Erase "${label}" (${project.samples} sample(s)) from the device?\n\n` +
        `This cannot be undone on the MK2.`
    );
    if (!ok) return;
    setNotice(null);
    setDeletingIndex(project.index);
    // Some firmware erases the project but never acknowledges the reload.
    // Do not leave the UI stuck on "erasing…" for ever: after two minutes,
    // clear the row state and reconcile from the device.
    let eraseTimer = 0;
    try {
      const outcome = await Promise.race([
        bridge
          .deleteProject(project.index)
          .then((res) => ({ kind: 'result' as const, res }))
          .catch((err) => ({ kind: 'error' as const, err })),
        new Promise<{ kind: 'timeout' }>((resolve) => {
          eraseTimer = window.setTimeout(
            () => resolve({ kind: 'timeout' }),
            45000
          );
        }),
      ]);
      if (outcome.kind === 'timeout') {
        setNotice(t('storage.eraseNoConfirm'));
        // The device has usually erased already; refresh without blocking the
        // modal. A manual refresh will confirm if the call is still busy.
        void bridge.projects().then((fresh) => {
          if (fresh.ok && fresh.projects) setProjects(fresh.projects);
        }).catch(() => { /* keep the current rows */ });
        return;
      }
      if (outcome.kind === 'error') throw outcome.err;
      const res = outcome.res;
      if (!res.ok) {
        setNotice(res.message || t('storage.couldNotErase'));
        return;
      }
      setNotice(`Erased "${label}".`);
      // The device acknowledges the reload before its FAT is updated, so show
      // the result at once and reconcile afterwards without ever reverting.
      setProjects((prev) =>
        prev.map((p) =>
          p.index === project.index ? { ...p, occupied: false, name: '', samples: 0 } : p
        )
      );
      // Release the row as soon as the device has confirmed: the reconcile and
      // the folder refresh below can take several seconds on a big card.
      setDeletingIndex(null);
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const fresh = await bridge.projects();
        const row = fresh.projects?.find((p) => p.index === project.index);
        if (fresh.ok && fresh.projects && (!row || !row.occupied)) {
          setProjects(fresh.projects);
        }
      } catch {
        /* keep the optimistic row: a reopen will confirm */
      }
      await load(volume, path);
      // Erasing frees space: refresh the gauge immediately.
      await refreshFree();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      window.clearTimeout(eraseTimer);
      // Always drop the "erasing…" state, even if the device call threw.
      setDeletingIndex(null);
    }
  };

  useEffect(() => {
    if (!connected || !bridge || volume !== 'card') return;
    let alive = true;
    void bridge.freeSpace('card').then((res) => {
      // A negative or zero answer means "not reported" on this firmware.
      if (alive) setCardFree(res.ok && typeof res.freeKb === 'number' && res.freeKb > 0 ? res.freeKb : null);
    });
    return () => {
      alive = false;
    };
  }, [connected, bridge, volume]);

  const deleteEntry = async (entry: Mk2Entry) => {
    if (!bridge || volume !== 'card') return;
    const rel = joinPath(path, entry.name);
    const ok = window.confirm(
      entry.dir
        ? `Delete the folder "${entry.name}" and everything inside it from the SD card?\n\nThis cannot be undone.`
        : `Delete "${entry.name}" from the SD card?\n\nThis cannot be undone.`
    );
    if (!ok) return;
    setDeletingPath(rel);
    setNotice(null);
    try {
      const res = await bridge.deleteEntry(volume, rel, entry.dir);
      if (!res.ok) {
        setNotice(res.message || t('storage.couldNotDelete'));
      } else {
        setNotice(
          `Deleted ${res.deleted ?? 1} file(s), ${formatBytes(res.bytes ?? 0)}.`
        );
      }
      setEntries((prev) => prev.filter((e) => e.name !== entry.name));
    } finally {
      setDeletingPath(null);
    }
  };

  const openMovePicker = async (entry: Mk2Entry) => {
    if (!bridge) return;
    setMovePicker({ entry, folder: path, entries: [], loading: true });
    const res = await bridge.list(volume, path);
    setMovePicker((prev) =>
      prev
        ? {
            ...prev,
            entries: (res.ok ? res.entries ?? [] : []).filter((e) => e.dir),
            loading: false,
          }
        : prev
    );
  };

  const movePickerGo = async (folder: string) => {
    if (!bridge) return;
    setMovePicker((prev) => (prev ? { ...prev, folder, entries: [], loading: true } : prev));
    const res = await bridge.list(volume, folder);
    setMovePicker((prev) =>
      prev
        ? {
            ...prev,
            entries: (res.ok ? res.entries ?? [] : []).filter((e) => e.dir),
            loading: false,
          }
        : prev
    );
  };

  const moveEntryTo = async (entry: Mk2Entry, destFolder: string) => {
    if (!bridge?.moveEntry) return;
    const from = joinPath(path, entry.name);
    const to = joinPath(destFolder, entry.name);
    if (from === to) return;
    // Never move a folder into itself or one of its children.
    if (entry.dir && (destFolder === from || destFolder.startsWith(`${from}/`))) return;
    setNotice(null);
    try {
      const res = await bridge.moveEntry(volume, from, to);
      if (res.ok) {
        setNotice(t('storage.movedTo', { name: entry.name, folder: destFolder || '/' }));
        setLastMoveDest(destFolder);
        await load(volume, path);
      } else {
        setNotice(res.message || t('storage.moveFailed'));
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setDragOverEntry(null);
      setMovePicker(null);
    }
  };

  const openEntry = (entry: Mk2Entry) => {
    if (!entry.dir) return;
    setPath(joinPath(path, entry.name));
  };

  const goUp = () => {
    if (!path) return;
    const parts = path.split('/');
    parts.pop();
    setPath(parts.join('/'));
  };

  const downloadCurrent = async () => {
    if (!bridge || !connected) return;
    setDownloading(true);
    setProgress(null);
    setNotice(null);
    try {
      const res = await bridge.download(volume, path);
      if (res.ok) {
        setNotice(`${res.files ?? 0} fichier(s), ${formatBytes(res.bytes ?? 0)} → ${res.dest}`);
      } else if (res.reason !== 'cancelled') {
        setNotice(res.message || t('storage.copyFailed'));
      }
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  // A folder that holds PADCONF.BIN is a restorable project. Pull it into a
  // temp folder, then turn each file into a File object through the local
  // server so the existing MK2 import path can take over unchanged.
  const canLoadProject = useMemo(
    () => connected && !linkDead && entries.some((e) => !e.dir && /^PADCONF\.BIN$/i.test(e.name)),
    [connected, linkDead, entries]
  );

  const loadProject = async () => {
    if (!bridge || !connected || !onLoadProject) return;
    setPulling(true);
    setPullPercent(null);
    setPullBytes(0);
    setPullFiles(0);
    setPullTotalBytes(0);
    setPullTotalFiles(0);
    setPullStage('scan');
    setPullMsg(t('storage.scanning'));
    setNotice(null);
    try {
      const res = await bridge.pull(volume, path);
      if (!res.ok || !res.token || !res.entries) {
        setNotice(res.message || t('storage.couldNotReadProject'));
        return;
      }
      setPullStage('read');
      const dropped: DroppedFile[] = [];
      const totalBytes = res.entries.reduce((n, f) => n + (f.size || 0), 0) || 1;
      let doneBytes = 0;
      let done = 0;
      setPullPercent(0);
      for (const f of res.entries) {
        const resp = await fetch(f.url);
        if (!resp.ok) throw new Error(`unreadable file: ${f.path}`);
        const blob = await resp.blob();
        dropped.push({
          name: f.name,
          path: f.path,
          size: f.size,
          file: new File([blob], f.name, { type: 'application/octet-stream' }),
        });
        done += 1;
        doneBytes += f.size || 0;
        const pct = Math.min(100, Math.round((doneBytes / totalBytes) * 100));
        setPullPercent(pct);
        setPullMsg(
          `Loading ${done}/${res.entries.length} · ${formatBytes(doneBytes)} / ${formatBytes(totalBytes)}`
        );
      }
      void bridge.release(res.token);
      onLoadProject(dropped);
      onClose();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setPulling(false);
      setPullMsg(null);
      setPullPercent(null);
      setPullBytes(0);
      setPullFiles(0);
      setPullStage('scan');
    }
  };

  const toggleBackupSlot = (slot: number) => {
    setSelectedBackupSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]
    );
  };

  const allOccupiedSlots = projects.filter((p) => p.occupied).map((p) => p.index);
  const allSelected =
    allOccupiedSlots.length > 0 && allOccupiedSlots.every((slot) => selectedBackupSlots.includes(slot));

  const toggleAllBackupSlots = () => {
    setSelectedBackupSlots(allSelected ? [] : allOccupiedSlots);
  };

  const backupSelected = async () => {
    if (!bridge || !connected || linkDead || backupBusy || restoreBusy || selectedBackupSlots.length === 0) return;
    setBackupBusy(true);
    setBackupProgress(null);
    setBackupNotice(null);
    try {
      const res = await bridge.backupProjects(selectedBackupSlots);
      if (res.ok) {
        const count = res.projects?.length ?? selectedBackupSlots.length;
        setBackupNotice(
          `Backup created: ${count} project(s), ${res.files ?? 0} file(s), ` +
            `${formatBytes(res.bytes ?? 0)} → ${res.dest}`
        );
        setSelectedBackupSlots([]);
      } else if (res.reason !== 'cancelled') {
        const partial = res.dest
          ? ` Completed projects were kept in ${res.dest}.`
          : '';
        setBackupNotice(`${res.message || t('storage.backupFailed')}${partial}`);
      }
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
      setBackupProgress(null);
    }
  };

  const openBackupFolder = async () => {
    if (!bridge) return;
    setRestoreNotice(null);
    setRestoreProgress(null);
    try {
      const res = await bridge.openBackup();
      if (!res.ok) {
        if (res.reason !== 'cancelled') setRestoreNotice(res.message || t('storage.couldNotOpenBackup'));
        return;
      }
      if (!res.token || !res.root || !res.manifest) {
        setRestoreNotice(t('storage.noManifest'));
        return;
      }
      setBackupSource({ token: res.token, root: res.root, manifest: res.manifest });
      const first = res.manifest.projects[0];
      setRestoreSourceSlot(first?.slot ?? null);
      setRestoreTargetSlot(first?.slot ?? 1);
      setShowBackup(true);
    } catch (err) {
      setRestoreNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const closeBackupFolder = () => {
    if (backupSource) void bridge?.closeBackup(backupSource.token);
    setBackupSource(null);
    setRestoreNotice(null);
    setRestoreProgress(null);
  };

  const restoreFromBackup = async () => {
    if (
      !bridge ||
      !connected ||
      linkDead ||
      !backupSource ||
      restoreSourceSlot === null ||
      backupBusy ||
      restoreBusy
    ) {
      return;
    }
    const project = backupSource.manifest.projects.find((p) => p.slot === restoreSourceSlot);
    if (!project) return;
    const target = projects.find((p) => p.index === restoreTargetSlot);
    const targetLabel = target?.occupied
      ? `slot ${String(restoreTargetSlot).padStart(2, '0')} — "${target.name}" (${target.samples} sample(s)) will be replaced`
      : `slot ${String(restoreTargetSlot).padStart(2, '0')} (empty)`;
    const ok = window.confirm(
      `Restore "${project.name}" (${project.samples} sample(s), ${formatBytes(project.bytes)})?\n\n` +
        `${targetLabel}.\n\n` +
        `The target slot is copied to a temporary folder first and restored if anything fails. ` +
        `The backup on the Mac is never modified.`
    );
    if (!ok) return;

    setRestoreBusy(true);
    setRestoreNotice(null);
    setRestoreProgress(null);
    try {
      const res = await bridge.restoreProject(
        backupSource.token,
        project.slot,
        restoreTargetSlot
      );
      if (res.ok) {
        setRestoreNotice(
          `Restored "${project.name}" to slot ${String(restoreTargetSlot).padStart(2, '0')} — ` +
            `${res.files ?? project.files} file(s), ${formatBytes(res.bytes ?? project.bytes)}.`
        );
        await loadProjects();
        await refreshFree();
        if (path) await load(volume, path);
      } else {
        const kept = res.backupPath
          ? `\nThe previous content was kept on the Mac at: ${res.backupPath}`
          : res.restored
            ? '\nThe previous slot content was restored.'
            : '';
        setRestoreNotice(`Restore failed: ${res.message || t('storage.unknownError')}${kept}`);
        await loadProjects();
      }
    } catch (err) {
      setRestoreNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoreBusy(false);
      setRestoreProgress(null);
    }
  };

  const panel = isLightMode
    ? 'bg-zinc-100 border-zinc-300 text-zinc-900'
    : 'bg-[#1b1d20] border-[#303338] text-neutral-100';
  const sub = isLightMode ? 'text-zinc-500' : 'text-neutral-500';
  const rowHover = isLightMode ? 'hover:bg-zinc-200' : 'hover:bg-[#24272b]';
  const tabOn = isLightMode
    ? 'bg-zinc-900 text-white border-zinc-900'
    : 'bg-amber-500 text-black border-amber-500';
  const tabOff = isLightMode
    ? 'bg-white text-zinc-600 border-zinc-300 hover:border-zinc-400'
    : 'bg-[#23262a] text-neutral-400 border-[#34383e] hover:border-[#4a4f57]';

  const backupPercent =
    backupProgress?.totalBytes && backupProgress.bytes != null
      ? Math.min(100, Math.max(0, Math.round((backupProgress.bytes / backupProgress.totalBytes) * 100)))
      : backupProgress?.totalFiles && backupProgress.files != null
        ? Math.min(100, Math.max(0, Math.round((backupProgress.files / backupProgress.totalFiles) * 100)))
        : null;

  const restorePercent =
    (restoreProgress?.phase === 'backup' || restoreProgress?.phase === 'write') &&
    restoreProgress.totalBytes &&
    restoreProgress.bytes != null
      ? Math.min(100, Math.max(0, Math.round((restoreProgress.bytes / restoreProgress.totalBytes) * 100)))
      : restoreProgress?.phase === 'reload'
        ? 100
        : null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !backupBusy && !restoreBusy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in cursor-pointer"
    >
      <div
        ref={ref}
        {...dialogProps}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-3xl max-h-[92vh] rounded-2xl p-4 sm:p-5 shadow-2xl border flex flex-col overflow-hidden cursor-default ${panel}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Usb className="w-4 h-4 text-amber-500" />
              {t('storage.title')}
            </h2>
            <p className={`text-xs mt-1 ${sub}`}>
              {t('storage.subtitle')}
            </p>
          </div>
            <button
              type="button"
              onClick={onClose}
              disabled={backupBusy || restoreBusy}
            className={`shrink-0 p-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isLightMode
                ? 'border-zinc-300 hover:bg-zinc-200'
                : 'border-[#34383e] hover:bg-[#24272b]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Connection bar */}
        <div
          className={`mt-3 rounded-xl border px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs ${
            isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'
          }`}
        >
          <span className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`}
            />
            {connected ? (
              <span className="font-mono">{device?.split('/').pop()}</span>
            ) : (
              <span className={sub}>{t('storage.notConnected')}</span>
            )}
          </span>

          {connected && status && (
            <span className={`flex items-center gap-2 font-mono ${sub}`}>
              {t('storage.projectLine', { project: status.project, bank: String.fromCharCode(65 + status.bank), pad: status.pad })}
              <button
                type="button"
                onClick={() => {
                  setRenameValue(projects.find((p) => p.index === status.project)?.name || '');
                  setRenameOpen(true);
                }}
                className={`px-2 py-0.5 rounded border text-[10px] cursor-pointer ${
                  isLightMode
                    ? 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                    : 'border-[#34383e] text-neutral-300 hover:bg-[#24272b]'
                }`}
                title={t('storage.renameTitle')}
              >
                {t('storage.rename')}
              </button>
            </span>
          )}

          {connected && freeKb !== null && (
            <span className={`font-mono ${sub}`}>
              {t('storage.freeLine', { size: (freeKb / 1048576).toFixed(2) })}
            </span>
          )}

          <div className="ml-auto flex items-center gap-2">
            {connected ? (
              <>
                <button
                  type="button"
                  onClick={() => void connect()}
                  disabled={connecting || backupBusy || restoreBusy}
                  className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 ${
                    isLightMode
                      ? 'border-zinc-300 hover:bg-zinc-100'
                      : 'border-[#34383e] hover:bg-[#24272b]'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${connecting ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void disconnect()}
                  disabled={backupBusy || restoreBusy}
                  className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 ${
                    isLightMode
                      ? 'border-zinc-300 hover:bg-zinc-100'
                      : 'border-[#34383e] hover:bg-[#24272b]'
                  }`}
                >
                  <Unplug className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void connect()}
                disabled={connecting || !bridge}
                className="px-3 py-1 rounded-lg border border-amber-500 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 transition-colors cursor-pointer disabled:opacity-50"
              >
                {connecting ? t('storage.connecting') : t('storage.connect')}
              </button>
            )}
          </div>
        </div>

        {connected && status && renameOpen && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <input
              autoFocus
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={async (event) => {
                if (event.key === 'Escape') setRenameOpen(false);
                if (event.key === 'Enter' && bridge?.renameProject && renameValue.trim()) {
                  setRenameBusy(true);
                  const res = await bridge.renameProject(status.project, renameValue.trim());
                  setRenameBusy(false);
                  if (res.ok) {
                    setNotice(t('storage.renamed', { name: res.name || renameValue.trim() }));
                    setRenameOpen(false);
                    await loadProjects();
                  } else {
                    setNotice(res.message || t('storage.renameFailed'));
                  }
                }
              }}
              placeholder={t('storage.renamePrompt', { project: status.project })}
              className={`flex-1 min-w-40 px-2 py-1.5 rounded-lg border text-[11px] font-mono ${
                isLightMode
                  ? 'bg-white border-zinc-300 text-zinc-800'
                  : 'bg-neutral-950 border-neutral-700 text-neutral-100'
              }`}
            />
            <button
              type="button"
              disabled={renameBusy || !renameValue.trim()}
              onClick={async () => {
                if (!bridge?.renameProject || !renameValue.trim()) return;
                setRenameBusy(true);
                const res = await bridge.renameProject(status.project, renameValue.trim());
                setRenameBusy(false);
                if (res.ok) {
                  setNotice(t('storage.renamed', { name: res.name || renameValue.trim() }));
                  setRenameOpen(false);
                  await loadProjects();
                } else {
                  setNotice(res.message || t('storage.renameFailed'));
                }
              }}
              className="px-2 py-1.5 rounded-lg border border-amber-500 bg-amber-500/20 text-amber-500 text-[10px] font-mono font-bold cursor-pointer disabled:opacity-40"
            >
              {t('picker.renameOk')}
            </button>
            <button
              type="button"
              onClick={() => setRenameOpen(false)}
              className="px-2 py-1.5 rounded-lg border border-neutral-700 text-[10px] font-mono cursor-pointer"
            >
              {t('common.cancel')}
            </button>
          </div>
        )}

        {connected && (
          <div className={`mt-2 rounded-lg border px-3 py-2 ${isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'}`}>
            <div className="flex items-center gap-3 text-[10px] font-mono">
              <span className={`w-16 ${sub}`}>{t('storage.internalShort')}</span>
              <div className={`flex-1 h-1.5 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
                <div
                  className={`h-full ${freeKb !== null && freeKb / totalKb < 0.1 ? 'bg-red-500' : 'bg-cyan-500'}`}
                  style={{
                    width: `${freeKb === null ? 0 : Math.min(100, Math.max(0, 100 - (freeKb / totalKb) * 100))}%`,
                  }}
                />
              </div>
              <span className="whitespace-nowrap">
                {freeKb === null
                  ? '—'
                  : `${((totalKb - freeKb) / 1048576).toFixed(2)} / ${Math.round(totalKb / 1048576)} GB used`}
              </span>
            </div>
            <div className="flex items-center gap-3 text-[10px] font-mono mt-1">
              <span className={`w-16 ${sub}`}>{t('storage.sdCard')}</span>
              <span className="flex-1 opacity-60">
                {cardFree === null
                  ? t('storage.freeNotReported')
                  : `${(cardFree / 1048576).toFixed(2)} GB free`}
              </span>
            </div>
          </div>
        )}

        {connectError && (
          <div className="mt-2 flex items-start gap-2 text-xs text-amber-500">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>{connectError}</span>
          </div>
        )}
        {!bridge && (
          <div className="mt-2 flex items-start gap-2 text-xs text-amber-500">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>
              {t('storage.desktopOnly')}
            </span>
          </div>
        )}

        {/* Transfer speed guidance */}
        {connected && (
          <div
            className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
              isLightMode
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            USB reads and writes run at about <strong>2–3 MB/s</strong>. Roughly: 200&nbsp;MB ≈ 1–2&nbsp;min,
            1&nbsp;GB ≈ 6&nbsp;min, 2.7&nbsp;GB ≈ 20&nbsp;min. Above roughly 1&nbsp;GB, writing the
            project to the SD card with a card reader and importing it on the device is faster,
            and it leaves the device memory free.
          </div>
        )}

        {/* Volume tabs */}
        <div className="mt-3 flex items-center gap-2">
          {(['internal', 'card'] as Mk2Volume[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setShowBackup(false);
                setVolume(v);
                setPath('');
                setError(null);
              }}
              disabled={backupBusy || restoreBusy}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                !showBackup && volume === v ? tabOn : tabOff
              }`}
            >
              {v === 'internal' ? (
                <HardDrive className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
              ) : (
                <FileAudio className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
              )}
              {volumeTitle(v, t)}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setShowBackup(true);
              setRestoreNotice(null);
              if (connected) void loadProjects();
            }}
            disabled={backupBusy || restoreBusy}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              showBackup ? tabOn : tabOff
            }`}
          >
            <Archive className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
            {t('storage.backupTab')}
          </button>

          <button
            type="button"
            onClick={() => setFileManagerOpen(true)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              isLightMode
                ? 'border-zinc-300 hover:bg-zinc-100'
                : 'border-[#34383e] hover:bg-[#24272b]'
            }`}
          >
            {t('fileman.open')}
          </button>

          <div className="ml-auto flex items-center gap-2">
            {!showBackup && connected && path && (
              <button
                type="button"
                onClick={goUp}
                className={`px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  isLightMode
                    ? 'border-zinc-300 hover:bg-zinc-100'
                    : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            {!showBackup && canLoadProject && (
              <button
                type="button"
                onClick={() => void loadProject()}
                disabled={pulling || downloading || loading || linkDead}
                className={`px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                  isLightMode
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20'
                    : 'border-emerald-500 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                }`}
              >
                {pulling ? (
                  <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1.5 -mt-0.5" />
                ) : (
                  <Download className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                )}
                {t('storage.loadIntoApp')}
              </button>
            )}
            {!showBackup && supportsFolderDownload && (
            <button
              type="button"
              onClick={() => void downloadCurrent()}
              disabled={!connected || downloading || loading || path === ''}
              title={path === '' ? t('storage.chooseFolder') : t('storage.copyFolder')}
              className={`px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer disabled:opacity-50 ${
                isLightMode
                  ? 'border-zinc-300 hover:bg-zinc-100'
                  : 'border-[#34383e] hover:bg-[#24272b]'
              }`}
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1.5 -mt-0.5" />
              ) : (
                <Download className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
              )}
              Copy folder
            </button>
            )}
          </div>
        </div>

        {/* Breadcrumb */}
        {connected && !showBackup && (
          <div className={`mt-2 text-[11px] font-mono truncate ${sub}`}>
            {volume === 'internal' ? 'internal' : 'SD'}:/{path}
          </div>
        )}

        {/* BACKUP PROJECT */}
        {showBackup && (
          <div
            className={`mt-2 flex-1 min-h-[220px] flex flex-col rounded-xl border overflow-hidden ${
              isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'
            }`}
          >
            <div
              className={`flex flex-wrap items-center gap-2 px-3 py-1.5 border-b text-[10px] font-mono ${
                isLightMode ? 'border-zinc-200 text-zinc-500' : 'border-[#23262a] text-neutral-500'
              }`}
            >
              <span className="font-bold">{t('storage.internalProjects')}</span>
              <span className={sub}>
                {t('storage.occupied16', { count: projects.filter((p) => p.occupied).length })}
              </span>
              <span className={sub}>
                {t('picker.verifiedCount', {
                  count: projects.filter((p) => p.occupied && !p.unreadable && !p.unchecked && !p.suspect).length,
                  total: 16,
                })}
              </span>
              <button
                type="button"
                onClick={toggleAllBackupSlots}
                disabled={!connected || projectsBusy || backupBusy || restoreBusy || allOccupiedSlots.length === 0}
                className={`ml-auto flex items-center gap-1 px-2 py-1 rounded border cursor-pointer disabled:opacity-40 ${
                  isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                {allSelected ? <CheckSquare className="w-3 h-3" /> : <Square className="w-3 h-3" />}
                {t('storage.selectAll')}
              </button>
              <button
                type="button"
                onClick={() => void loadProjects()}
                disabled={!connected || projectsBusy || backupBusy || restoreBusy}
                title={t('storage.reread')}
                className={`p-1 rounded border cursor-pointer disabled:opacity-40 ${
                  isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                <RefreshCw className={`w-3 h-3 ${projectsBusy ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {!connected ? (
              <div className={`p-6 text-center text-xs ${sub}`}>
                {t('storage.connectList')}
              </div>
            ) : projectsBusy && projects.length === 0 ? (
              <div className={`p-6 text-center text-xs ${sub}`}>
                <Loader2 className="w-4 h-4 animate-spin inline mr-2 -mt-0.5" />
                {t('storage.readingSlots')}
              </div>
            ) : (
              <div className="flex-1 overflow-auto">
                <table className="w-full table-fixed text-xs">
                  <tbody>
                    {projects.map((p) => {
                      const selected = selectedBackupSlots.includes(p.index);
                      return (
                        <tr
                          key={p.index}
                          onClick={() => {
                            if (!p.occupied || backupBusy || restoreBusy) return;
                            toggleBackupSlot(p.index);
                          }}
                          className={`border-b last:border-b-0 ${
                            isLightMode ? 'border-zinc-200' : 'border-[#23262a]'
                          } ${p.occupied ? `cursor-pointer ${rowHover}` : 'opacity-45'}`}
                        >
                          <td className="py-1.5 pl-3 pr-2 w-6">
                            {p.occupied &&
                              (selected ? (
                                <CheckSquare className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Square className="w-3.5 h-3.5 opacity-60" />
                              ))}
                          </td>
                          <td className="py-1.5 pr-3 w-8 font-mono font-bold">
                            {String(p.index).padStart(2, '0')}
                          </td>
                          <td className="py-1.5 pr-3 font-mono truncate">
                            {p.unreadable
                              ? t('picker.unreadable')
                              : p.unchecked
                              ? t('picker.unchecked')
                              : p.suspect
                              ? t('picker.unverified')
                              : p.occupied
                              ? p.name || `PROJECT_${String(p.index).padStart(2, '0')}`
                              : t('storage.empty')}
                          </td>
                          <td className={`py-1.5 pr-3 text-right font-mono whitespace-nowrap ${sub}`}>
                            {p.unreadable || p.unchecked || p.suspect
                              ? t('picker.readOnly')
                              : p.occupied
                              ? p.bytes
                                ? t('storage.samplesSize', { count: p.samples, size: formatBytes(p.bytes) })
                                : t('picker.samples', { count: p.samples })
                              : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div
              className={`flex flex-wrap items-center gap-2 px-3 py-2 border-t ${
                isLightMode ? 'border-zinc-200' : 'border-[#23262a]'
              }`}
            >
              <button
                type="button"
                onClick={() => void backupSelected()}
                disabled={!connected || linkDead || backupBusy || restoreBusy || selectedBackupSlots.length === 0}
                className="px-3 py-1.5 rounded-lg border border-amber-500 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 transition-colors cursor-pointer disabled:opacity-40 text-xs font-medium"
              >
                {backupBusy ? (
                  <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1.5 -mt-0.5" />
                ) : (
                  <Archive className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                )}
                {t('storage.backupSelected', { count: selectedBackupSlots.length })}
              </button>
              <button
                type="button"
                onClick={() => void openBackupFolder()}
                disabled={!bridge || backupBusy || restoreBusy}
                className={`px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer disabled:opacity-40 ${
                  isLightMode
                    ? 'border-zinc-300 hover:bg-zinc-100'
                    : 'border-[#34383e] hover:bg-[#24272b]'
                }`}
              >
                <ArchiveRestore className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                {t('storage.restoreProject')}
              </button>
              <span className={`ml-auto text-[10px] font-mono ${sub}`}>
                {t('storage.rawCopy')}
              </span>
            </div>

            {backupBusy && (
              <div className={`px-3 pb-2 text-[11px] font-mono ${sub}`}>
                <div className="flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">
                    {backupProgress?.phase === 'scan'
                      ? t('storage.scanningProject', {
                          index: backupProgress.projectIndex ?? '',
                          count: backupProgress.projectCount ?? '',
                        })
                      : backupProgress?.phase === 'copy'
                        ? t('storage.projectProgress', {
                            index: backupProgress.projectIndex ?? '',
                            count: backupProgress.projectCount ?? '',
                            name: backupProgress.projectName || '',
                            files: backupProgress.files ?? 0,
                            total: backupProgress.totalFiles ?? 0,
                            done: formatBytes(backupProgress.bytes ?? 0),
                            totalSize: formatBytes(backupProgress.totalBytes ?? 0),
                          })
                        : t('storage.writingManifest')}
                  </span>
                  {backupPercent !== null && (
                    <span className="ml-auto font-bold">{backupPercent}%</span>
                  )}
                </div>
                <div className={`mt-1 h-1 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${backupPercent ?? 0}%` }}
                  />
                </div>
              </div>
            )}

            {backupNotice && (
              <div className={`px-3 pb-2 text-[11px] font-mono break-all ${sub}`}>
                {backupNotice}
              </div>
            )}

            {restoreNotice && !backupSource && (
              <div className="px-3 pb-2 text-[11px] font-mono break-all text-amber-500">
                {restoreNotice}
              </div>
            )}

            {backupSource && (
              <div
                className={`m-3 mt-0 rounded-lg border p-2.5 ${
                  isLightMode ? 'border-emerald-300 bg-emerald-50' : 'border-emerald-500/40 bg-emerald-500/10'
                }`}
              >
                <div className="flex items-start gap-2">
                  <ArchiveRestore className="w-4 h-4 mt-0.5 shrink-0 text-emerald-500" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-emerald-500">{t('storage.backupReady')}</div>
                    <div className={`text-[10px] font-mono break-all ${sub}`}>{backupSource.root}</div>
                    <div className={`text-[10px] font-mono ${sub}`}>
                      {new Date(backupSource.manifest.createdAt).toLocaleString()} ·{' '}
                      {t('storage.projectsCount', { count: backupSource.manifest.projects.length })}
                      {backupSource.manifest.complete ? '' : t('storage.partialBackup')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeBackupFolder}
                    disabled={restoreBusy}
                    className={`p-1 rounded border cursor-pointer disabled:opacity-40 ${
                      isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
                    }`}
                    title={t('storage.closeBackup')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    value={restoreSourceSlot ?? ''}
                    onChange={(e) => {
                      const slot = Number(e.target.value);
                      setRestoreSourceSlot(slot);
                      setRestoreTargetSlot(slot);
                    }}
                    disabled={restoreBusy}
                    className={`min-w-0 flex-1 px-2 py-1.5 rounded-lg border text-xs font-mono ${
                      isLightMode ? 'bg-white border-zinc-300' : 'bg-[#15171a] border-[#34383e]'
                    }`}
                  >
                    {backupSource.manifest.projects.map((p) => (
                      <option key={p.slot} value={p.slot}>
                        {String(p.slot).padStart(2, '0')} · {p.name} ({p.samples})
                      </option>
                    ))}
                  </select>
                  <span className={`text-xs font-mono ${sub}`}>→</span>
                  <select
                    value={restoreTargetSlot}
                    onChange={(e) => setRestoreTargetSlot(Number(e.target.value))}
                    disabled={restoreBusy}
                    className={`min-w-0 flex-1 px-2 py-1.5 rounded-lg border text-xs font-mono ${
                      isLightMode ? 'bg-white border-zinc-300' : 'bg-[#15171a] border-[#34383e]'
                    }`}
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((slot) => {
                      const p = projects.find((x) => x.index === slot);
                      return (
                        <option key={slot} value={slot}>
                          {String(slot).padStart(2, '0')} · {p?.occupied ? p.name : 'empty'}
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    onClick={() => void restoreFromBackup()}
                    disabled={!connected || linkDead || restoreBusy || backupBusy}
                    className="px-3 py-1.5 rounded-lg border border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 transition-colors cursor-pointer disabled:opacity-40 text-xs font-medium"
                  >
                    {restoreBusy ? (
                      <Loader2 className="w-3.5 h-3.5 inline animate-spin mr-1.5 -mt-0.5" />
                    ) : (
                      <ArchiveRestore className="w-3.5 h-3.5 inline mr-1.5 -mt-0.5" />
                    )}
                    Restore project
                  </button>
                </div>

                {!connected && (
                  <div className="mt-1 text-[10px] font-mono text-amber-500">
                    Connect the MK2 to restore this backup.
                  </div>
                )}

                {restoreBusy && (
                  <div className={`mt-2 text-[10px] font-mono ${sub}`}>
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      <span className="truncate">
                        {restoreProgress?.phase === 'backup'
                          ? `Backing up the target slot… ${formatBytes(restoreProgress.bytes ?? 0)}${
                              restoreProgress.totalBytes
                                ? ` / ${formatBytes(restoreProgress.totalBytes)}`
                                : ''
                            }`
                          : restoreProgress?.phase === 'write'
                            ? `Writing ${restoreProgress.files ?? 0}/${restoreProgress.totalFiles ?? 0} · ${
                                restoreProgress.file || ''
                              } · ${formatBytes(restoreProgress.bytes ?? 0)} / ${formatBytes(
                                restoreProgress.totalBytes ?? 0
                              )}`
                            : t('storage.reloading')}
                      </span>
                      {restorePercent !== null && <span className="ml-auto font-bold">{restorePercent}%</span>}
                    </div>
                    <div className={`mt-1 h-1 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${restorePercent ?? 0}%` }}
                      />
                    </div>
                  </div>
                )}

                {restoreNotice && (
                  <div className={`mt-1 text-[10px] font-mono break-all ${sub}`}>{restoreNotice}</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* File list */}
        {!showBackup && (
        <div
          className={`mt-2 flex-1 min-h-[180px] overflow-auto rounded-xl border ${
            isLightMode ? 'border-zinc-300 bg-white' : 'border-[#2c2f35] bg-[#15171a]'
          }`}
        >
          {!connected ? (
            <div className={`p-6 text-center text-xs ${sub}`}>
              Connect the device to browse its storage.
            </div>
          ) : loading ? (
            <div className={`p-6 text-center text-xs ${sub}`}>
              <Loader2 className="w-4 h-4 animate-spin inline mr-2 -mt-0.5" />
              Reading…
            </div>
          ) : error ? (
            <div className="p-6 text-center text-xs text-amber-500">{error}</div>
          ) : inProjectFolder && projects.length > 0 ? (
            <>
              <div
                className={`flex items-center gap-2 px-3 py-1.5 border-b text-[10px] font-mono ${
                  isLightMode ? 'border-zinc-200 text-zinc-500' : 'border-[#23262a] text-neutral-500'
                }`}
              >
                <span>{t('storage.projectsOnDevice')}</span>
                <button
                  type="button"
                  onClick={() => void loadProjects()}
                  disabled={projectsBusy}
                  title={t('storage.reread')}
                  className={`ml-auto p-1 rounded border cursor-pointer disabled:opacity-40 ${
                    isLightMode ? 'border-zinc-300 hover:bg-zinc-100' : 'border-[#34383e] hover:bg-[#24272b]'
                  }`}
                >
                  <RefreshCw className={`w-3 h-3 ${projectsBusy ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <table className="w-full table-fixed text-xs">
              <tbody>
                {projects.map((p) => (
                  <tr
                    key={p.index}
                    className={`border-b last:border-b-0 ${isLightMode ? 'border-zinc-200' : 'border-[#23262a]'}`}
                  >
                    <td className="py-1.5 px-3 w-8 font-mono font-bold">
                      {String(p.index).padStart(2, '0')}
                    </td>
                    <td
                      onClick={() => {
                        if (p.occupied && renamingProject?.index !== p.index) {
                          setPath(`ROLAND/SP-404MKII/PROJECT_${String(p.index).padStart(2, '0')}`);
                        }
                      }}
                      className={`py-1.5 pr-3 font-mono truncate ${p.occupied ? `cursor-pointer ${rowHover}` : sub}`}
                    >
                      {deletingIndex === p.index ? (
                        eraseSeconds >= 15
                          ? t('storage.erasingSlow', { seconds: eraseSeconds })
                          : t('storage.erasing')
                      ) : renamingProject?.index === p.index ? (
                        <input
                          autoFocus
                          value={renamingProject.value}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setRenamingProject({ index: p.index, value: e.target.value })
                          }
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') void renameProjectRow(p);
                            if (e.key === 'Escape') setRenamingProject(null);
                          }}
                          className={`w-full px-1 py-0.5 rounded border text-[11px] font-mono ${
                            isLightMode
                              ? 'bg-white border-zinc-300 text-zinc-800'
                              : 'bg-neutral-950 border-neutral-700 text-neutral-100'
                          }`}
                        />
                      ) : p.unreadable ? (
                        t('picker.unreadable')
                      ) : p.unchecked ? (
                        t('picker.unchecked')
                      ) : p.suspect ? (
                        t('picker.unverified')
                      ) : p.occupied ? (
                        p.name || `PROJECT_${String(p.index).padStart(2, '0')}`
                      ) : (
                        t('storage.empty')
                      )}
                    </td>
                    <td className={`py-1.5 pr-3 text-right font-mono whitespace-nowrap ${sub}`}>
                      {deletingIndex === p.index
                        ? ''
                        : p.unreadable || p.unchecked || p.suspect
                          ? t('picker.readOnly')
                          : p.occupied
                          ? `${p.samples} sample(s)${
                              p.bytes ? ` · ${formatBytes(p.bytes)}` : ''
                            }`
                          : ''}
                    </td>
                    <td className="py-1 pr-2 text-right">
                      {p.occupied && deletingIndex !== p.index && renamingProject?.index !== p.index && (
                        <button
                          type="button"
                          title={t('storage.renameRow')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingProject({
                              index: p.index,
                              value: p.name || `PROJECT_${String(p.index).padStart(2, '0')}`,
                            });
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            isLightMode ? 'hover:bg-zinc-200 text-zinc-500' : 'hover:bg-neutral-800 text-neutral-400'
                          }`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {p.occupied && renamingProject?.index === p.index && (
                        <button
                          type="button"
                          title={t('picker.renameOk')}
                          onClick={(e) => {
                            e.stopPropagation();
                            void renameProjectRow(p);
                          }}
                          className="px-1.5 py-0.5 rounded border border-amber-500 text-amber-500 text-[9px] font-mono font-bold cursor-pointer"
                        >
                          OK
                        </button>
                      )}
                      {p.occupied && deletingIndex !== p.index ? (
                        <button
                          type="button"
                          title={t('storage.eraseTitle')}
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteProject(p);
                          }}
                          className="p-1 rounded hover:bg-red-500/20 text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              </table>
            </>
          ) : entries.length === 0 ? (
            <div className={`p-6 text-center text-xs ${sub}`}>{t('storage.emptyFolder')}</div>
          ) : (
            <>
            <div className={`px-3 py-1 text-[9px] font-mono ${sub}`}>
              {t('storage.moveHint')}
            </div>
            {movePicker && (
              <div className={`border-b px-3 py-2 ${
                isLightMode ? 'border-zinc-200 bg-zinc-50' : 'border-[#23262a] bg-[#15171a]'
              }`}>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span>{t('storage.moveTo', { name: movePicker.entry.name })}</span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => movePickerGo('')}
                      className="px-1 py-0.5 rounded border border-neutral-700 hover:bg-amber-500/10 cursor-pointer"
                      title={t('storage.root')}
                    >
                      {volume === 'card' ? 'SD:' : 'MK2:'}
                    </button>
                    {movePicker.folder
                      .split('/')
                      .filter(Boolean)
                      .map((segment, index, list) => {
                        const target = list.slice(0, index + 1).join('/');
                        return (
                          <span key={target} className="flex items-center gap-1">
                            <span className="opacity-50">/</span>
                            <button
                              type="button"
                              onClick={() => movePickerGo(target)}
                              className="px-1 py-0.5 rounded border border-transparent hover:border-neutral-700 hover:bg-amber-500/10 cursor-pointer"
                            >
                              {segment}
                            </button>
                          </span>
                        );
                      })}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      movePickerGo(
                        movePicker.folder.includes('/')
                          ? movePicker.folder.slice(0, movePicker.folder.lastIndexOf('/'))
                          : ''
                      )
                    }
                    className="px-1.5 py-0.5 rounded border border-neutral-700 cursor-pointer"
                    title={t('storage.up')}
                  >
                    ..
                  </button>
                  <button
                    type="button"
                    onClick={() => void moveEntryTo(movePicker.entry, movePicker.folder)}
                    disabled={movePicker.folder === path}
                    title={movePicker.folder === path ? t('storage.sameFolder') : t('storage.moveHere')}
                    className="px-2 py-0.5 rounded border border-amber-500 text-amber-500 font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {t('storage.moveHere')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMovePicker(null)}
                    className="px-2 py-0.5 rounded border border-neutral-700 cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
                <div className="mt-1 max-h-32 overflow-auto">
                  {movePicker.loading ? (
                    <span className={`text-[10px] font-mono ${sub}`}>{t('storage.loading')}</span>
                  ) : movePicker.entries.length === 0 ? (
                    <span className={`text-[10px] font-mono ${sub}`}>{t('storage.noSubfolder')}</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {movePicker.entries.map((folder) => (
                        <button
                          key={folder.name}
                          type="button"
                          onClick={() => movePickerGo(joinPath(movePicker.folder, folder.name))}
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                            isLightMode
                              ? 'border-zinc-300 bg-white text-zinc-700 hover:bg-amber-50'
                              : 'border-[#34383e] bg-neutral-900 text-neutral-300 hover:bg-neutral-800'
                          }`}
                        >
                          {folder.name}/
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
            {notice && (
              <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-[10px] font-mono text-amber-500">
                <span>{notice}</span>
                {lastMoveDest !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setPath(lastMoveDest);
                      setLastMoveDest(null);
                      setNotice(null);
                    }}
                    className="px-1.5 py-0.5 rounded border border-amber-500/60 underline cursor-pointer"
                  >
                    {t('storage.openFolder')}
                  </button>
                )}
              </div>
            )}
            <table className="w-full text-xs">
              <tbody>
                {entries.map((e) => (
                  <tr
                    key={e.name}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.effectAllowed = 'move';
                      ev.dataTransfer.setData(
                        'application/spa-entry',
                        JSON.stringify({ name: e.name, dir: e.dir })
                      );
                    }}
                    onDragOver={(ev) => {
                      if (!e.dir) return;
                      ev.preventDefault();
                      ev.dataTransfer.dropEffect = 'move';
                      setDragOverEntry(e.name);
                    }}
                    onDragLeave={() => setDragOverEntry((prev) => (prev === e.name ? null : prev))}
                    onDrop={(ev) => {
                      if (!e.dir) return;
                      ev.preventDefault();
                      ev.stopPropagation();
                      const raw = ev.dataTransfer.getData('application/spa-entry');
                      if (!raw) return;
                      try {
                        const dragged = JSON.parse(raw) as { name: string; dir: boolean };
                        if (!dragged?.name || dragged.name === e.name) return;
                        void moveEntryTo(dragged as Mk2Entry, joinPath(path, e.name));
                      } catch {
                        /* ignore */
                      }
                    }}
                    onClick={() => openEntry(e)}
                    className={`border-b last:border-b-0 ${
                      isLightMode ? 'border-zinc-200' : 'border-[#23262a]'
                    } ${e.dir ? `cursor-pointer ${rowHover}` : ''} ${
                      dragOverEntry === e.name ? 'ring-2 ring-inset ring-amber-400 bg-amber-500/10' : ''
                    }`}
                  >
                    <td className="py-1.5 px-3 w-6">
                      {e.dir ? (
                        <Folder className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <FileAudio className="w-3.5 h-3.5 text-cyan-500" />
                      )}
                    </td>
                    <td className="py-1.5 pr-3 font-mono truncate">{e.name}</td>
                    <td className={`py-1.5 pr-3 text-right font-mono whitespace-nowrap ${sub}`}>
                      {e.dir ? '' : formatBytes(e.size)}
                    </td>
                    <td className="py-1 pr-1 text-right">
                      <button
                        type="button"
                        title={t('storage.moveTitle')}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void openMovePicker(e);
                        }}
                        className={`p-1 rounded cursor-pointer ${
                          isLightMode ? 'hover:bg-zinc-200 text-zinc-500' : 'hover:bg-neutral-800 text-neutral-400'
                        }`}
                      >
                        <MoveRight className="w-3.5 h-3.5 inline -mt-0.5" />
                        <span className="ml-1">{t('storage.move')}</span>
                      </button>
                    </td>
                    {volume === 'card' && (
                      <td className="py-1 pr-2 text-right">
                        {deletingPath === joinPath(path, e.name) ? (
                          <span className="text-[9px] font-mono text-amber-500">…</span>
                        ) : (
                          <button
                            type="button"
                            title={t('storage.deleteTitle')}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              void deleteEntry(e);
                            }}
                            className="p-1 rounded hover:bg-red-500/20 text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            </>
          )}
        </div>
        )}

        {/* Progress / notice */}
        {pulling && (
          <div className="mt-2 text-[11px] font-mono text-emerald-500">
            <div className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="truncate">
                {pullStage === 'scan'
                  ? t('storage.scanning')
                  : pullStage === 'copy'
                    ? `Reading from the MK2… ${pullFiles}/${pullTotalFiles} · ${formatBytes(pullBytes)} / ${formatBytes(pullTotalBytes)}`
                    : (pullMsg ?? t('storage.loadingIntoProject'))}
              </span>
              {pullPercent !== null && pullStage !== 'scan' && (
                <span className="ml-auto font-bold">{pullPercent}%</span>
              )}
            </div>
            <div className={`mt-1 h-1 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
              {pullStage === 'scan' || pullPercent === null ? (
                // Only until the device has been scanned for totals.
                <div className="h-full w-1/3 bg-emerald-500/70 animate-pulse" />
              ) : (
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pullPercent}%` }} />
              )}
            </div>
          </div>
        )}
        {downloading && (
          <div className="mt-2 text-[11px] font-mono">
            <div className={`truncate ${sub}`}>
              {progress ? progress.file : 'Preparing…'}
              {progress ? ` · ${formatBytes(progress.fileDone)} / ${formatBytes(progress.fileSize)}` : ''}
            </div>
            <div className={`mt-1 h-1 rounded overflow-hidden ${isLightMode ? 'bg-zinc-300' : 'bg-[#2c2f35]'}`}>
              <div
                className="h-full bg-amber-500 transition-all"
                style={{
                  width: progress && progress.fileSize > 0
                    ? `${Math.round((progress.fileDone / progress.fileSize) * 100)}%`
                    : '0%',
                }}
              />
            </div>
          </div>
        )}
        {notice && !downloading && (
          <div className={`mt-2 text-[11px] break-all ${sub}`}>{notice}</div>
        )}
      </div>

      {fileManagerOpen && (
        <Mk2FileManagerModal
          isLightMode={isLightMode}
          onClose={() => setFileManagerOpen(false)}
        />
      )}
    </div>
  );
};
