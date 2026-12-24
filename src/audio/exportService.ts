/**
 * Multi-Sampler Export and Project Persistence Service for Roland / Boss SP Series.
 * Supports SP-202, SP-303, SP-404 OG, SP-404 SX/A, SP-404 MK2, SP-505, and SP-555.
 */

import JSZip from 'jszip';
import { isNativeFileHost, saveBlobNative } from './nativeFiles';
import {
  BankId,
  DeviceId,
  DEVICE_PROFILES,
  DeviceProfile,
  ProjectBanks,
  ProjectFileFormat,
  PadSample,
  Mk2BankDefaults,
  SxBankDefaults,
  OgBankDefaults,
  Sp303BankDefaults,
  resolveMk2Params,
  resolveSxParams,
  resolveOgParams,
  resolveSp303Params,
  DEFAULT_OG_PAD_PARAMS,
  DEFAULT_SP303_PAD_PARAMS,
  DEFAULT_MK2_PAD_PARAMS,
  Sp555BankDefaults,
  resolveSp555Params,
  DEFAULT_SP555_PAD_PARAMS,
} from '../types/sp404';
import { audioBufferToWavBlob, base64ToBlob, blobToBase64 } from './wavEncoder';
import { encodeRdacChannels } from './rdacEncoderClient';
import { audioEngine } from './audioEngine';
import {
  buildSmpInfo,
  buildPtnInfo,
  slotFilename,
  Sp303SlotSpec,
} from './rdac303';
import {
  audioBufferToRfwv,
  buildMk2Padconf,
  mk2SmpFilename,
  Mk2PadSpec,
} from './mk2Project';
import { decodeMk2SmpToAudioBuffer, parseRfwvHeader } from './mk2Import';
import { createStoredZipWriter, writeStoredZipToWritable } from './spaProject';
import { openDesktopSaveFile } from './desktopSave';
import {
  SXA_SAMPLE_RATE,
  sxaSmpFilename,
  sxaSampleIndex,
  audioBufferToSxaWav,
  buildSxaPadInfo,
  SxPadSpec,
} from './sxProject';
import {
  buildOgPwdCheck,
  buildOgWvcInfo0,
  ogSmpFilename,
  ogCeil16,
  OG_SLOT_COUNT,
  OgSlotSpec,
} from './sp404og';
import {
  buildSp555PwdCheck,
  buildSp555WvcInfo0,
  decodeSp555SourceToAudioBuffer,
  sp555SmpFilename,
  SP555_CARD_ROOT,
  SP555_SLOT_COUNT,
  Sp555SlotSpec,
} from './sp555Card';

export interface ExportProgress {
  status: 'idle' | 'preparing' | 'converting' | 'compressing' | 'complete' | 'error';
  currentFile?: string;
  processedCount: number;
  totalCount: number;
  percent: number;
  errorMessage?: string;
  /** Audio seconds already encoded (used for a duration-weighted ETA). */
  processedDuration?: number;
  /** Total audio seconds to encode. */
  totalDuration?: number;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned || 'sample';
}

export function getDeviceExportPath(
  device: DeviceProfile,
  bank: BankId,
  padNumber: number,
  sampleName: string
): string {
  const padded2 = String(padNumber).padStart(2, '0');
  const padded4 = String(padNumber).padStart(4, '0');
  const padded7 = String(padNumber).padStart(7, '0');
  const cleanName = sanitizeFilename(sampleName);

  switch (device.id) {
    case 'SP-202':
      // Root: A01.wav ... D08.wav
      return `${bank}${padded2}.wav`;

    case 'SP-303':
      // Card root, machine-import naming: SMPL0001.WAV ... SMPL0008.WAV
      // (Card playback uses RDAC SMPxxxxL/R.SP0 via the SP-303 export.)
      return `SMPL${padded4}.WAV`;

    case 'SP-404_OG':
      // Root: C01.wav ... J12.wav
      return `${bank}${padded2}.wav`;

    case 'SP-404_SX_A':
      // ROLAND/SP-404SX/SMPL/A0000001.WAV (1 letter, 7 digits)
      return `ROLAND/SP-404SX/SMPL/${bank}${padded7}.WAV`;

    case 'SP-404_MK2':
      // Legacy SAMPLE path (unused: MK2 now uses native PROJECT export).
      return `IMPORT/Bank_${bank}/${bank}${padded2}_${cleanName}.wav`;

    case 'SP-505':
      // Root: C01_name.wav ... F16_name.wav
      return `${bank}${padded2}_${cleanName}.wav`;

    case 'SP-555':
      // /ROLAND/IMPORT/C01_name.wav ... J16_name.wav
      return `ROLAND/IMPORT/${bank}${padded2}_${cleanName}.wav`;

    default:
      return `${bank}${padded2}.wav`;
  }
}

export function getDeviceReadmeInstructions(device: DeviceProfile, setName: string): string {
  switch (device.id) {
    case 'SP-202':
      return `ROLAND / BOSS SP-202 DR. SAMPLE - SMARTMEDIA INSTRUCTIONS
------------------------------------------------------------------------
1. Use a 5V SmartMedia card (2MB or 4MB formatted on SP-202).
2. Copy all .wav files from this archive directly into the ROOT directory of the card.
3. Turn off your SP-202, insert the SmartMedia card.
4. Turn on your SP-202. Banks C & D (or A/B/C/D) are ready to play!
Note: Resampled at 31.25 kHz Lo-Fi grain for authentic SP-202 pitch/aliasing response.`;

    case 'SP-303':
      return `ROLAND / BOSS SP-303 DR. SAMPLE - SMARTMEDIA INSTRUCTIONS
------------------------------------------------------------------------
1. Use a 3.3V SmartMedia card (8MB, 16MB, 32MB, or 64MB).
2. Copy every file in this archive (SMPINFO0.SP0 + PTNINFO0.SP0 + SMPxxxxL/R.SP0)
   directly into the ROOT of the SmartMedia card.
3. Turn off the SP-303, insert the card, and power on.
4. Banks C and D are ready to play (C1-C8 = slots 0000-0007, D1-D8 = 0008-000F).
   A card cannot address banks A/B, so the app moved any A/B pads onto free C/D
   slots before exporting; COPY a C/D pad back into A/B on the machine if needed.`;

    case 'SP-404_OG':
      return `ROLAND SP-404 OG - COMPACT FLASH INSTRUCTIONS
------------------------------------------------------------------------
1. Use a Compact Flash Type I card (16MB to 1GB formatted FAT16).
2. Format on SP-404 OG if needed: hold [CANCEL] + [RESAMPLE] while powering on, press [REC].
3. Copy all .wav files (C01.wav to J12.wav) DIRECTLY TO THE ROOT of the card (no folders).
4. Power off, insert CF card, power on, and trigger banks C through J!`;

    case 'SP-404_SX_A':
      return `ROLAND SP-404SX / SP-404A - SD CARD INSTRUCTIONS
------------------------------------------------------------------------
1. Use an SD/SDHC card (up to 32GB).
2. Format on SP-404SX: Press [CANCEL] + [REMAIN], select FORMAT, press [REC].
3. Copy the /ROLAND/ folder from this archive directly to the root of the SD card.
   Path: /ROLAND/SP-404SX/SMPL/A0000001.WAV ...
4. Insert SD card into the SP-404SX, power on, and all pads are instantly loaded!`;

    case 'SP-404_MK2':
      return `ROLAND SP-404MKII - SD CARD PROJECT IMPORT (NATIVE)
------------------------------------------------------------------------
1. Unzip this archive and copy the project folder to the SD card:
   SD:/IMPORT/${setName.trim() || 'MK2_Project'}/
   (contains ONLY PADCONF.BIN + PROJECT.BIN + SMPL/BANK1-01.SMP ... + PTN/ + PICTURE/ — nothing else)
2. MAC USERS — REQUIRED: open Terminal and run:
   dot_clean /Volumes/SP404MKII
   (removes invisible ._ files that make the MK2 import an empty project).
   Then eject the card properly.
3. Insert the SD card into the MK2.
2. Insert the SD card into the MK2.
3. On the MK2: hold [SHIFT] + PAD [13] (UTILITY) > IMPORT >
   IMPORT from SD-CARD > PROJECT.
4. The screen first shows IMPORT/. If needed press [ROLL] to switch
   IMPORT <-> EXPORT view, select the project folder, press VALUE.
5. Choose destination project pads [1]-[16] (blinking yellow = empty),
   press VALUE to import. All 10 banks A-J + 16 pads restore at once.
Audio: RFWV 48 kHz 16-bit (native MK2, big-endian PCM + PADCONF.BIN export form).`; 

    case 'SP-505':
      return `ROLAND / BOSS SP-505 GROOVE WORKSTATION - SMARTMEDIA INSTRUCTIONS
------------------------------------------------------------------------
1. Use a 3.3V SmartMedia card (16MB to 128MB).
2. Format on SP-505: Press [CARD] -> [FORMAT].
3. Copy the .wav files (C01_name.wav ... F16_name.wav) to the root of the card.
4. On the SP-505, use [CARD] -> [IMPORT] to assign files to Bank C, D, E, F!`;

    case 'SP-555':
      return `ROLAND SP-555 - COMPACT FLASH INSTRUCTIONS
------------------------------------------------------------------------
NATIVE CARD (recommended):
1. Use a Compact Flash card (up to 2GB), formatted FAT16/FAT32.
2. Copy the ROLAND/SP555/ folder to the card root:
   SMP0000L/R.SPD ... + WVCINFO0.SPD + PWDCHECK.SPD.
3. Power the SP-555 off, insert the card, power on. Banks C-J are ready to play.

LEGACY WAV (ROLAND/IMPORT):
1. Copy the ROLAND/IMPORT/ folder to the card root.
2. On the SP-555, press [FUNCTION] + PAD [1] (IMPORT) to load WAVs onto Banks C-J.`;

    default:
      return 'Copy WAV files to your storage media.';
  }
}

export function sanitizeProjectFolder(name: string): string {
  const clean = (name.trim() || 'MK2_Project').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
  return (clean || 'MK2_Project').slice(0, 32);
}

/**
 * Native MK2 PROJECT export (IMPORT PROJECT workflow).
 * Builds IMPORT/<Project>/PADCONF.BIN (RFPD 52000 B) + PROJECT.BIN (copy)
 * + SMPL/BANK*-*.SMP (RFWV 512 B header) + PTN/ + PICTURE/.
 */
export interface Mk2ProjectEntry {
  /** Path relative to the SD root, e.g. IMPORT/Live_Set/SMPL/BANK1-01.SMP */
  path: string;
  /** A native .SMP can stay a File/Blob and be streamed without reading it. */
  data: Uint8Array | Blob;
}

export interface Mk2ProjectExtras {
  /** `PTN/PTNnnnnn.BIN` files of the project pulled in LIVE. */
  patterns?: { name: string; data: Uint8Array }[];
  /** `PICTURE/*.bmp` screen images. */
  pictures?: { name: string; data: Uint8Array }[];
}

export interface Mk2ProjectBuild {
  projectFolder: string;
  basePath: string;
  entries: Mk2ProjectEntry[];
  emptyDirs: string[];
  sampleCount: number;
  mappingLines: string[];
  readmeText: () => string;
}

/**
 * Build the native MK2 PROJECT file set (shared by ZIP export and SD direct write).
 */
export async function buildMk2ProjectEntries(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  extras?: Mk2ProjectExtras
): Promise<Mk2ProjectBuild> {
  const device = DEVICE_PROFILES['SP-404_MK2'];
  const projectFolder = sanitizeProjectFolder(setName);
  const basePath = `IMPORT/${projectFolder}`;

  // Gather pads in bank order A-J (BANK1-10), pads 1-16
  const items: { bankIdx: number; padIdx: number; bank: BankId; padNumber: number; sample: PadSample }[] = [];
  device.banks.forEach((bank, bankIdx) => {
    const bankPads = banks[bank];
    if (!bankPads) return;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) items.push({ bankIdx, padIdx: padNum - 1, bank, padNumber: padNum, sample });
    }
  });

  if (items.length === 0) {
    throw new Error(`No samples assigned in MK2 banks (A-J). Assign at least one pad before exporting.`);
  }

  onProgress?.({ status: 'preparing', processedCount: 0, totalCount: items.length, percent: 5 });

  const padSpecs: Mk2PadSpec[] = [];
  const smpEntries: Mk2ProjectEntry[] = [];
  const mappingLines: string[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.({
      status: 'converting',
      currentFile: `BANK${item.bankIdx + 1}-${String(item.padIdx + 1).padStart(2, '0')}.SMP`,
      processedCount: i + 1,
      totalCount: items.length,
      percent: 5 + Math.floor(((i + 1) / items.length) * 65),
    });

    // Fast path: a lazily imported native MK2 pad is already a valid RFWV
    // 48 kHz / 16-bit file. Pad params live in PADCONF, not in the audio, so
    // copying the source preserves it bit-for-bit and skips decode/re-encode.
    let rfwvData: Uint8Array | Blob | null = null;
    let rfwvSize = 0;
    let channels: 1 | 2 = item.sample.channels;
    let duration = item.sample.duration;
    if (item.sample.sourceFormat === 'mk2-smp' && item.sample.sourceFile) {
      try {
        const head = new Uint8Array(
          await item.sample.sourceFile.slice(0, 512).arrayBuffer()
        );
        const header = parseRfwvHeader(head, item.sample.sourceFile.size);
        if (
          header.headerSize === 512 &&
          header.sampleRate === MK2_SAMPLE_RATE_FALLBACK() &&
          header.bitDepth === 16
        ) {
          rfwvData = item.sample.sourceFile;
          rfwvSize = item.sample.sourceFile.size;
          channels = header.channels;
          duration = header.frames / header.sampleRate;
        }
      } catch (err) {
        console.warn('MK2 source copy failed, re-encoding:', item.sample.name, err);
      }
    }

    if (!rfwvData) {
      // Resolve a 48kHz AudioBuffer (fast path: already-converted buffer).
      let buffer: AudioBuffer | null = item.sample.audioBuffer ?? null;
      if (!buffer && item.sample.sourceFormat === 'mk2-smp' && item.sample.sourceFile) {
        buffer = await decodeMk2SmpToAudioBuffer(
          item.sample.sourceFile,
          audioEngine.getAudioContext()
        );
      }
      if (!buffer || buffer.sampleRate !== MK2_SAMPLE_RATE_FALLBACK()) {
        const srcBlob =
          item.sample.wavBlob ??
          (item.sample.wavBase64 ? base64ToBlob(item.sample.wavBase64) : null) ??
          (buffer ? audioBufferToWavBlob(buffer) : null);
        if (!srcBlob) continue;
        const processed = await audioEngine.processAudioFile(srcBlob, device.sampleRate);
        buffer = processed.buffer;
      }
      if (!buffer) continue;
      rfwvData = audioBufferToRfwv(buffer);
      rfwvSize = rfwvData.length;
      channels = buffer.numberOfChannels >= 2 ? 2 : 1;
      duration = buffer.duration;
    }
    if (!rfwvData) continue;

    const smpName = mk2SmpFilename(item.bankIdx, item.padIdx);
    const smpPath = `${basePath}/SMPL/${smpName}`;
    smpEntries.push({ path: smpPath, data: rfwvData });
    const params = resolveMk2Params(item.sample.mk2, mk2BankDefaults?.[item.bank]);
    padSpecs.push({
      bankIdx: item.bankIdx,
      padIdx: item.padIdx,
      name: item.sample.name,
      fileSize: rfwvSize,
      channels,
      volume: params.volume,
      pan: params.pan,
      pitch: params.pitch,
      fine: params.fine,
      bpm: params.bpm,
      gate: params.gate,
      loop: params.loop,
      release: params.release,
      muteGroup: params.muteGroup,
      linkGroup: params.linkGroup,
      bus: params.bus,
      reverse: params.reverse,
      pingPong: params.pingPong,
      // Only forward an explicit app setting; undefined keeps the historical
      // PADCONF bytes for pads the user never touched.
      vinyl: item.sample.mk2?.vinyl,
      fixedVelocity: params.fixedVelocity,
      chromaticMode: params.chromaticMode,
      bpmSync: params.bpmSync,
      timeStretch: params.timeStretch,
      roll: params.roll,
      groove: params.groove,
      rate: params.rate - 8, // UI 1..15 -> wire -7..7
      humanize: params.humanize,
      attack: params.attack,
      hold: params.hold,
    });
    mappingLines.push(
      `- ${smpName} (Bank ${item.bank}, Pad ${item.padNumber}): "${item.sample.name}" [${channels === 2 ? 'Stereo' : 'Mono'}, ${duration.toFixed(2)}s, 48kHz]`
    );
  }

  if (padSpecs.length === 0) {
    throw new Error('No convertible audio buffers found for MK2 project export.');
  }

  const padconf = buildMk2Padconf(padSpecs, projectFolder, mk2BankDefaults);
  const entries: Mk2ProjectEntry[] = [
    ...smpEntries,
    { path: `${basePath}/PADCONF.BIN`, data: padconf },
    // PROJECT.BIN is a byte-identical copy of PADCONF.BIN — the IMPORT PROJECT
    // loader requires it (verified: folder without it imports as empty pads,
    // byte-identical folder with it imports populated).
    { path: `${basePath}/PROJECT.BIN`, data: padconf },
  ];
  // Patterns and screens come from the project copy pulled in LIVE: the folders
  // used to be exported empty, which lost both on a ZIP/SD export.
  const patternFiles = extras?.patterns ?? [];
  const pictureFiles = extras?.pictures ?? [];
  for (const file of patternFiles) {
    entries.push({ path: `${basePath}/PTN/${file.name}`, data: file.data });
  }
  for (const file of pictureFiles) {
    entries.push({ path: `${basePath}/PICTURE/${file.name}`, data: file.data });
  }
  // Empty folders only when there is nothing to put in them.
  const emptyDirs: string[] = [];
  if (patternFiles.length === 0) emptyDirs.push(`${basePath}/PTN`);
  if (pictureFiles.length === 0) emptyDirs.push(`${basePath}/PICTURE`);

  // NOTE: keep the device folder byte-identical to a real export
  // (PADCONF.BIN + PROJECT.BIN + SMPL/ + PTN/ + PICTURE/). The pad mapping goes
  // at ZIP root / app side — unexpected files can break IMPORT.
  const readmeText = () => {
    const device = DEVICE_PROFILES['SP-404_MK2'];
    return `========================================================================
${device.fullName.toUpperCase()} - NATIVE PROJECT ARCHIVE (IMPORT PROJECT)
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Project Folder: IMPORT/${projectFolder}/
Target Device: ${device.fullName}
Audio Spec: RFWV 48 kHz 16-bit big-endian PCM (512 B header) + PADCONF.BIN (52000 B)
Storage Media: ${device.mediaType}
Total Exported Pads: ${padSpecs.length}
Generated: ${new Date().toISOString()}

${getDeviceReadmeInstructions(device, projectFolder)}

EXPORTED PAD MAPPING:
------------------------------------------------------------------------
${mappingLines.join('\n')}

Format refs: ConvertWithMoss SP404Mk2 (RFPD/RFWV spec), gsterlin/sp404mk2-tools,
ciscoittech/sp404mk2-sample-agent. Validated against real EXPORT/IMPORT PROJECT dumps.
Generated with SP Architect.
========================================================================
`;
  };

  return {
    projectFolder,
    basePath,
    entries,
    emptyDirs,
    sampleCount: padSpecs.length,
    mappingLines,
    readmeText,
  };
}

/**
 * Native MK2 PROJECT export as a ZIP file (IMPORT PROJECT workflow).
 */
export interface HardwareExportResult {
  blob?: Blob;
  filename: string;
  sampleCount: number;
  notes?: string[];
  cancelled?: boolean;
  savedToFile?: boolean;
  bytes?: number;
}

export async function exportMK2ProjectZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  extras?: Mk2ProjectExtras
): Promise<HardwareExportResult> {
  const projectFolder = sanitizeProjectFolder(setName);
  const filename = `${projectFolder}_SP-404MK2_PROJECT.zip`;

  // Open the destination before any heavy work so the user gesture is still
  // valid, then stream the ZIP entry by entry (STORED, no whole-archive RAM).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-404MK2 project archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('MK2 ZIP picker unavailable, falling back to memory:', err);
  }

  const build = await buildMk2ProjectEntries(setName, banks, onProgress, mk2BankDefaults, extras);
  const total = build.sampleCount;

  if (fileHandle) {
    const zipEntries: { name: string; blob: Blob }[] = build.entries.map((entry) => ({
      name: entry.path,
      blob: entry.data instanceof Blob ? entry.data : new Blob([entry.data as BlobPart], { type: 'application/octet-stream' }),
    }));
    for (const dir of build.emptyDirs) {
      zipEntries.push({ name: `${dir}/`, blob: new Blob([], { type: 'application/octet-stream' }) });
    }
    zipEntries.push({
      name: `${build.projectFolder}_PAD_MAP.txt`,
      blob: new Blob([build.readmeText()], { type: 'text/plain;charset=utf-8' }),
    });

    const writable = await fileHandle.createWritable();
    try {
      const bytes = await writeStoredZipToWritable(
        zipEntries,
        (chunk) => writable.write(chunk),
        (progress) => {
          const percent =
            progress.totalBytes > 0
              ? 75 + Math.floor((progress.bytesWritten / progress.totalBytes) * 24)
              : 75;
          onProgress?.({
            status: 'compressing',
            currentFile: progress.name,
            processedCount: total,
            totalCount: total,
            percent,
          });
        }
      );
      await writable.close();
      onProgress?.({ status: 'complete', processedCount: total, totalCount: total, percent: 100 });
      return {
        filename: fileHandle.name || filename,
        sampleCount: total,
        savedToFile: true,
        bytes,
      };
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
  }

  // Fallback for browsers without File System Access: keep the historic
  // compressed in-memory path. Large projects should use the desktop app.
  const zip = new JSZip();
  for (const entry of build.entries) {
    zip.file(entry.path, entry.data);
  }
  for (const dir of build.emptyDirs) {
    zip.folder(dir);
  }
  zip.file(`${build.projectFolder}_PAD_MAP.txt`, build.readmeText());

  onProgress?.({ status: 'compressing', processedCount: total, totalCount: total, percent: 75 });
  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.({
        status: 'compressing',
        processedCount: total,
        totalCount: total,
        percent: 75 + Math.floor(metadata.percent * 0.24),
      });
    }
  );

  onProgress?.({ status: 'complete', processedCount: total, totalCount: total, percent: 100 });
  return { blob: zipBlob, filename, sampleCount: total };
}

function MK2_SAMPLE_RATE_FALLBACK(): number {
  return DEVICE_PROFILES['SP-404_MK2'].sampleRate;
}

export interface WavProjectEntry {
  /** Path relative to the SD root, e.g. ROLAND/SP-404SX/SMPL/A0000001.WAV */
  path: string;
  data: Uint8Array;
}

/**
 * Build the native SX/A SD file set (shared by ZIP export and SD direct write):
 *   ROLAND/SP-404SX/SMPL/A0000001.WAV … (WAV 44.1kHz 16-bit, 512 B RLND header)
 *   ROLAND/SP-404SX/SMPL/PAD_INFO.BIN (120 x 32 B).
 * The SX/A reads WAVs straight off the card; PAD_INFO.BIN assigns them to pads.
 * (Hardware-tested: SMPL/ is the canonical location.)
 */
export async function buildSXAEntries(
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  onEntry?: (entry: WavProjectEntry) => Promise<void> | void,
  /** Existing PAD_INFO entries to carry over (merge mode). */
  baseSpecs?: SxPadSpec[]
): Promise<{ entries: WavProjectEntry[]; sampleCount: number; preservedCount: number }> {
  const device = DEVICE_PROFILES['SP-404_SX_A'];
  const basePath = 'ROLAND/SP-404SX/SMPL';
  const entries: WavProjectEntry[] = [];
  const emit = async (entry: WavProjectEntry) => {
    if (onEntry) await onEntry(entry);
    else entries.push(entry);
  };
  const specs: SxPadSpec[] = [];

  const jobs: { bankIdx: number; padIdx: number; bank: BankId; padNumber: number; sample: PadSample }[] = [];
  device.banks.forEach((bank, bankIdx) => {
    const bankPads = banks[bank];
    if (!bankPads) return;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) jobs.push({ bankIdx, padIdx: padNum - 1, bank, padNumber: padNum, sample });
    }
  });

  if (jobs.length === 0) {
    throw new Error(`No samples assigned in SX/A banks (A-J). Assign at least one pad before exporting.`);
  }

  for (let i = 0; i < jobs.length; i++) {
    const item = jobs[i];
    const smpName = sxaSmpFilename(item.bankIdx, item.padIdx);
    onProgress?.({
      status: 'converting',
      currentFile: smpName,
      processedCount: i + 1,
      totalCount: jobs.length,
      percent: 5 + Math.floor(((i + 1) / jobs.length) * 70),
    });

    let buffer: AudioBuffer | null = item.sample.audioBuffer ?? null;
    if (!buffer || buffer.sampleRate !== SXA_SAMPLE_RATE) {
      const srcBlob =
        item.sample.wavBlob ??
        (item.sample.wavBase64 ? base64ToBlob(item.sample.wavBase64) : null);
      if (!srcBlob) continue;
      const processed = await audioEngine.processAudioFile(srcBlob, device.sampleRate);
      buffer = processed.buffer;
    }
    if (!buffer) continue;

    const wav = audioBufferToSxaWav(buffer, sxaSampleIndex(item.bankIdx, item.padIdx));
    await emit({ path: `${basePath}/${smpName}`, data: wav });
    const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
    const sx = resolveSxParams(item.sample.sx, sxBankDefaults?.[item.bank]);
    specs.push({
      bankIdx: item.bankIdx,
      padIdx: item.padIdx,
      fileSize: wav.length,
      volume: sx.volume,
      lofi: sx.lofi,
      loop: sx.loop,
      gate: sx.gate,
      reverse: sx.reverse,
      channels,
      tempoMode: sx.tempoMode,
      tempo: sx.tempo,
    });
  }

  if (specs.length === 0 && !(baseSpecs && baseSpecs.length > 0)) {
    throw new Error('No convertible audio buffers found for SX/A export.');
  }

  // Merge: the project wins on its own pads, the card keeps every other one.
  const merged = new Map<string, SxPadSpec>();
  for (const spec of baseSpecs ?? []) merged.set(`${spec.bankIdx}:${spec.padIdx}`, { ...spec });
  const baseKeys = new Set(merged.keys());
  for (const spec of specs) merged.set(`${spec.bankIdx}:${spec.padIdx}`, spec);
  const appKeys = new Set(specs.map((sp) => `${sp.bankIdx}:${sp.padIdx}`));
  let preservedCount = 0;
  for (const key of baseKeys) if (!appKeys.has(key)) preservedCount += 1;
  const finalSpecs = [...merged.values()];

  const padInfo = buildSxaPadInfo(finalSpecs);
  await emit({ path: `${basePath}/PAD_INFO.BIN`, data: padInfo });
  return { entries, sampleCount: specs.length, preservedCount };
}

function sxaExportReadme(setName: string, sampleCount: number): string {
  const device = DEVICE_PROFILES['SP-404_SX_A'];
  return `========================================================================
${device.fullName.toUpperCase()} - SD CARD ARCHIVE (DIRECT READ)
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Target Device: ${device.fullName}
Audio Spec: WAV 16-bit Linear PCM, 44.1 kHz, 512 B Roland header (direct card read)
Storage Media: ${device.mediaType}
Total Exported Samples: ${sampleCount}
Generated: ${new Date().toISOString()}

${getDeviceReadmeInstructions(device, setName)}

Format refs: MatthewCallis/super-pads (MIT), Uttori data-tools SP404PadInfo (MIT).
Validated against a real working PAD_INFO.BIN (offsets, flags, OEM defaults).
Generated with SP Architect.
========================================================================
`;
}

/**
 * Native SX/A export as a ZIP file: ROLAND/ tree + PAD_INFO.BIN + pad mapping.
 * Streams entry by entry when File System Access is available.
 */
export async function exportSXAProjectZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sxBankDefaults?: Record<BankId, SxBankDefaults>
): Promise<HardwareExportResult> {
  const device = DEVICE_PROFILES['SP-404_SX_A'];
  const sanitizedSetName = (setName.trim() || 'SXA_Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${sanitizedSetName}_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.zip`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-404 SX/A SD archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('SX/A ZIP picker unavailable, falling back to memory:', err);
  }

  if (fileHandle) {
    let writable: { write(chunk: Uint8Array): Promise<void>; close(): Promise<void>; abort?(): Promise<void> } | null = null;
    try {
      const writableHandle = await fileHandle.createWritable();
      writable = writableHandle;
      const writer = createStoredZipWriter((chunk) => writableHandle.write(chunk));
      const build = await buildSXAEntries(banks, onProgress, sxBankDefaults, async (entry) => {
        await writer.add(
          entry.path,
          entry.data instanceof Blob
            ? entry.data
            : new Blob([entry.data as BlobPart], { type: 'application/octet-stream' })
        );
      });
      await writer.add(
        `README_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.txt`,
        new Blob([sxaExportReadme(setName, build.sampleCount)], { type: 'text/plain;charset=utf-8' })
      );
      onProgress?.({
        status: 'compressing',
        processedCount: build.sampleCount,
        totalCount: build.sampleCount,
        percent: 95,
      });
      const bytes = await writer.close();
      await writableHandle.close();
      onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
      return {
        filename: fileHandle.name || filename,
        sampleCount: build.sampleCount,
        savedToFile: true,
        bytes,
      };
    } catch (err) {
      try {
        await writable?.abort?.();
      } catch {
        // Ignore abort errors.
      }
      // Surface the real error instead of silently retrying through a second
      // save dialog (which left a 0-byte file behind).
      throw err;
    }
  }

  const build = await buildSXAEntries(banks, onProgress, sxBankDefaults);
  const zip = new JSZip();
  for (const entry of build.entries) zip.file(entry.path, entry.data);
  zip.file(
    `README_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.txt`,
    sxaExportReadme(setName, build.sampleCount)
  );
  onProgress?.({ status: 'compressing', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 75 });
  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.({
        status: 'compressing',
        processedCount: build.sampleCount,
        totalCount: build.sampleCount,
        percent: 75 + Math.floor(metadata.percent * 0.24),
      });
    }
  );
  onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
  return { blob: zipBlob, filename, sampleCount: build.sampleCount };
}

// --- SP-303 native RDAC card export ----------------------------------------

/**
 * Audio length of a pad, in seconds, used only to weight the export progress
 * (encoding cost is roughly proportional to sample count, not pad count).
 */
function padSecondsForProgress(sample: PadSample): number {
  const d = sample.duration;
  if (typeof d === 'number' && d > 0) return d;
  const buf = sample.audioBuffer;
  if (buf && buf.duration > 0) return buf.duration;
  return 1;
}

/**
 * Duration-weighted progress: encoding cost follows sample count, so a 3-minute
 * pad must not look like the same step as a 1-second hit.
 */
function exportPercent(
  doneSeconds: number,
  totalSeconds: number,
  donePads: number,
  totalPads: number
): number {
  const frac =
    totalSeconds > 0
      ? Math.min(1, doneSeconds / totalSeconds)
      : totalPads > 0
      ? donePads / totalPads
      : 0;
  return 5 + Math.floor(frac * 85);
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * A SmartMedia card addresses only banks C/D. C/D pads keep their natural slots;
 * every A/B pad is relocated to the next free C/D slot (A first, then B, pad 1→8).
 * Pure: returns a NEW banks object so callers can commit it to state before export.
 * `dropped` lists pads with no free card slot left.
 */
export interface RemapMove {
  from: string; // "A1"
  to: string; // "C1"
  fromBank: BankId;
  fromPad: number;
  toBank: BankId;
  toPad: number;
}

/** @deprecated kept for the SP-303 remap wording; use `RemapMove`. */
export type Sp303RemapMove = RemapMove;

export function applySP303Remap(banks: ProjectBanks): {
  banks: ProjectBanks;
  moves: RemapMove[];
  dropped: string[];
} {
  const PADS = DEVICE_PROFILES['SP-303'].padCount;
  const slots = new Array<boolean>(PADS * 2).fill(false);
  (['C', 'D'] as const).forEach((bank) => {
    const off = bank === 'C' ? 0 : PADS;
    for (let p = 1; p <= PADS; p++) if (banks[bank]?.[p]) slots[off + p - 1] = true;
  });

  const next: ProjectBanks = {
    ...banks,
    A: { ...banks.A },
    B: { ...banks.B },
    C: { ...banks.C },
    D: { ...banks.D },
  };
  const moves: Sp303RemapMove[] = [];
  const dropped: string[] = [];
  (['A', 'B'] as const).forEach((bank) => {
    for (let p = 1; p <= PADS; p++) {
      const sample = next[bank][p];
      if (!sample) continue;
      const free = slots.indexOf(false);
      if (free < 0) {
        dropped.push(`${bank}${p}`);
        continue;
      }
      slots[free] = true;
      const toBank: 'C' | 'D' = free < PADS ? 'C' : 'D';
      const toPad = (free % PADS) + 1;
      next[toBank] = { ...next[toBank], [toPad]: sample };
      delete next[bank][p];
      moves.push({ from: `${bank}${p}`, to: `${toBank}${toPad}`, fromBank: bank, fromPad: p, toBank, toPad });
    }
  });
  return { banks: next, moves, dropped };
}

/**
 * Build a ready-to-play SP-303 SmartMedia file set:
 *   SMPINFO0.SP0          — slot table (16 slots = bank C pads 1-8, bank D pads 1-8)
 *   PTNINFO0.SP0          — 64-byte pad → slot map the hardware also carries
 *   SMPxxxxL/R.SP0        — RDAC-compressed audio (44.1 kHz STANDARD mode).
 * Banks C/D keep their natural slots. Banks A/B are NOT card-addressable, so
 * their pads are remapped onto the first free C/D slots (safety net; the UI
 * relocates them before export) and reported in `remapped`/`skipped`.
 */
export async function buildSP303Entries(
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>,
  onEntry?: (entry: WavProjectEntry) => Promise<void> | void
): Promise<{ entries: WavProjectEntry[]; sampleCount: number; remapped: string[]; skipped: string[] }> {
  const device = DEVICE_PROFILES['SP-303'];
  const entries: WavProjectEntry[] = [];
  const emit = async (entry: WavProjectEntry) => {
    if (onEntry) await onEntry(entry);
    else entries.push(entry);
  };
  const specs: Sp303SlotSpec[] = [];

  // Safety net: relocate any A/B pad still present onto a free C/D slot.
  const remap = applySP303Remap(banks);
  const effective = remap.banks;
  const remapped = remap.moves.map((m) => `${m.from} -> ${m.to}`);
  const skipped = remap.dropped;

  const jobs: { slot: number; label: string; sample: PadSample; bank: BankId }[] = [];
  (['C', 'D'] as const).forEach((bank) => {
    const bankIdx = bank === 'C' ? 0 : 1;
    const bankPads = effective[bank];
    if (!bankPads) return;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) {
        jobs.push({
          slot: bankIdx * device.padCount + (padNum - 1),
          label: `${bank}${padNum}`,
          sample,
          bank,
        });
      }
    }
  });

  if (jobs.length === 0) {
    throw new Error('No samples in SP-303 banks. Assign at least one pad before exporting.');
  }

  const totalDuration = jobs.reduce((sum, j) => sum + padSecondsForProgress(j.sample), 0);
  let doneDuration = 0;

  for (let i = 0; i < jobs.length; i++) {
    const item = jobs[i];
    const lName = slotFilename(item.slot, 'L');
    const padDur = padSecondsForProgress(item.sample);
    // Bank GATE/LOOP/REV switches act as a force layer: ON wins over the pad.
    const resolved = resolveSp303Params(item.sample.sp303, sp303BankDefaults?.[item.bank]);
    onProgress?.({
      status: 'converting',
      currentFile: `${item.label} -> ${lName}`,
      processedCount: i,
      totalCount: jobs.length,
      percent: exportPercent(doneDuration, totalDuration, i, jobs.length),
      processedDuration: doneDuration,
      totalDuration,
    });
    await yieldToUi();

    try {
      let buffer: AudioBuffer | null = item.sample.audioBuffer ?? null;
      if (!buffer || buffer.sampleRate !== device.sampleRate) {
        const srcBlob =
          item.sample.wavBlob ??
          (item.sample.wavBase64 ? base64ToBlob(item.sample.wavBase64) : null);
        if (!srcBlob) continue;
        const processed = await audioEngine.processAudioFile(srcBlob, device.sampleRate);
        buffer = processed.buffer;
      }
      if (!buffer) continue;

      const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
      // Encoded in a worker so the UI keeps repainting; identical bytes to the
      // in-thread path (same codec functions).
      const srcChannels =
        channels === 2
          ? [buffer.getChannelData(0), buffer.getChannelData(1)]
          : [buffer.getChannelData(0)];
      const [leftFile, rightFile] = await encodeRdacChannels('sp303', srcChannels, (fraction) => {
        const done = doneDuration + padDur * fraction;
        onProgress?.({
          status: 'converting',
          currentFile: `${item.label} -> ${lName}`,
          processedCount: i,
          totalCount: jobs.length,
          percent: exportPercent(done, totalDuration, i, jobs.length),
          processedDuration: done,
          totalDuration,
        });
      });
      await emit({ path: lName, data: leftFile.data });
      let sampleLen = leftFile.sampleLen;
      if (channels === 2 && rightFile) {
        await emit({ path: slotFilename(item.slot, 'R'), data: rightFile.data });
        sampleLen = Math.min(sampleLen, rightFile.sampleLen);
      }
      specs.push({
        index: item.slot,
        sampleLen,
        // LOOP plays from the loop point to the end: use the sample start so a
        // looped pad repeats the whole sample. One-shots keep the end offset,
        // which is what the machine-written cards carry.
        loopStart: resolved.loop ? 0 : sampleLen,
        volume: resolved.volume,
        stereo: channels === 2,
        gate: resolved.gate,
        loop: resolved.loop,
        reverse: resolved.reverse,
      });
    } finally {
      doneDuration += padDur;
      onProgress?.({
        status: 'converting',
        currentFile: `${item.label} -> ${lName}`,
        processedCount: i + 1,
        totalCount: jobs.length,
        percent: exportPercent(doneDuration, totalDuration, i + 1, jobs.length),
        processedDuration: doneDuration,
        totalDuration,
      });
    }
  }

  if (specs.length === 0) {
    throw new Error('No convertible audio buffers found for SP-303 export.');
  }

  // Pad-map file (64 B) — the machine keeps this alongside SMPINFO0.
  await emit({ path: 'PTNINFO0.SP0', data: buildPtnInfo() });
  await emit({ path: 'SMPINFO0.SP0', data: buildSmpInfo(specs) });
  return { entries, sampleCount: specs.length, remapped, skipped };
}

type Sp303ExportBuild = Awaited<ReturnType<typeof buildSP303Entries>>;

function sp303ExportReadme(setName: string, build: Sp303ExportBuild): {
  notes: string[];
  readmeContent: string;
} {
  const device = DEVICE_PROFILES['SP-303'];
  const notes: string[] = [];
  if (build.remapped.length > 0) {
    notes.push(`Banks A/B remapped onto C/D: ${build.remapped.join(', ')}`);
  }
  if (build.skipped.length > 0) {
    notes.push(`Card full — dropped: ${build.skipped.join(', ')}`);
  }
  const remapNote =
    build.remapped.length > 0
      ? `\nREMAPPED TO C/D: a SmartMedia card addresses only banks C and D, so pads\nfrom banks A/B were written onto the free C/D slots listed below. Trigger them\nat their new C/D locations, or COPY them back to A/B on the SP-303:\n  ${build.remapped.join('\n  ')}\n`
      : '';
  const skipNote =
    build.skipped.length > 0
      ? `\nDROPPED (card full): ${build.skipped.join(', ')} — no free C/D slot remained.\n`
      : '';
  const readmeContent = `========================================================================
BOSS SP-303 - SMARTMEDIA CARD (READY TO PLAY)
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Audio Spec: RDAC STANDARD mode, 44.1 kHz, SmartMedia card layout
Storage Media: ${device.mediaType}
Exported Samples: ${build.sampleCount} (slots C1-C8 / D1-D8)
Generated: ${new Date().toISOString()}
${remapNote}${skipNote}
${getDeviceReadmeInstructions(device, setName)}

SMPINFO0.SP0 lists the 16 card slots; PTNINFO0.SP0 is the 64-byte pad map the
machine also carries; SMPxxxxL/R.SP0 hold the audio (xxxx = hex slot index:
C1=0000 ... C8=0007, D1=0008 ... D8=000F).

Pattern data (PTNDATA0.SP0) is NOT generated: this card plays samples, not
patterns. The SP-303 recreates empty patterns on first write.
Generated with SP Architect.
========================================================================
`;
  return { notes, readmeContent };
}

/**
 * Native SP-303 export as a ZIP: RDAC sample files + SMPINFO0.SP0 at card root.
 * Streams entry by entry when File System Access is available.
 */
export async function exportSP303ProjectZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>
): Promise<HardwareExportResult> {
  const device = DEVICE_PROFILES['SP-303'];
  const sanitizedSetName = (setName.trim() || 'SP303_Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${sanitizedSetName}_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.zip`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-303 SmartMedia archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('SP-303 ZIP picker unavailable, falling back to memory:', err);
  }

  if (fileHandle) {
    const writable = await fileHandle.createWritable();
    const writer = createStoredZipWriter((chunk) => writable.write(chunk));
    try {
      const build = await buildSP303Entries(banks, onProgress, sp303BankDefaults, async (entry) => {
        await writer.add(
          entry.path,
          entry.data instanceof Blob
            ? entry.data
            : new Blob([entry.data as BlobPart], { type: 'application/octet-stream' })
        );
      });
      const { notes, readmeContent } = sp303ExportReadme(setName, build);
      await writer.add(
        'README_SP-303.txt',
        new Blob([readmeContent], { type: 'text/plain;charset=utf-8' })
      );
      onProgress?.({
        status: 'compressing',
        processedCount: build.sampleCount,
        totalCount: build.sampleCount,
        percent: 95,
      });
      const bytes = await writer.close();
      await writable.close();
      onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
      return {
        filename: fileHandle.name || filename,
        sampleCount: build.sampleCount,
        notes,
        savedToFile: true,
        bytes,
      };
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
  }

  const build = await buildSP303Entries(banks, onProgress, sp303BankDefaults);
  const zip = new JSZip();
  for (const entry of build.entries) zip.file(entry.path, entry.data);
  const { notes, readmeContent } = sp303ExportReadme(setName, build);
  zip.file('README_SP-303.txt', readmeContent);
  onProgress?.({ status: 'compressing', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 90 });
  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.({
        status: 'compressing',
        processedCount: build.sampleCount,
        totalCount: build.sampleCount,
        percent: 90 + Math.floor(metadata.percent * 0.09),
      });
    }
  );
  onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
  return { blob: zipBlob, filename, sampleCount: build.sampleCount, notes };
}

function applyCardRemap(
  banks: ProjectBanks,
  deviceId: DeviceId
): {
  banks: ProjectBanks;
  moves: RemapMove[];
  dropped: string[];
} {
  const device = DEVICE_PROFILES[deviceId];
  const pads = device.padCount;
  const cardBanks = device.banks;
  const slots = new Array<boolean>(cardBanks.length * pads).fill(false);
  cardBanks.forEach((bank, bankIdx) => {
    const bankPads = banks[bank];
    if (!bankPads) return;
    for (let p = 1; p <= pads; p++) if (bankPads[p]) slots[bankIdx * pads + p - 1] = true;
  });

  const next: ProjectBanks = { ...banks, A: { ...banks.A }, B: { ...banks.B } };
  const moves: RemapMove[] = [];
  const dropped: string[] = [];
  (['A', 'B'] as const).forEach((bank) => {
    if (!next[bank]) return;
    for (let p = 1; p <= pads; p++) {
      const sample = next[bank][p];
      if (!sample) continue;
      const free = slots.indexOf(false);
      if (free < 0) {
        dropped.push(`${bank}${p}`);
        continue;
      }
      slots[free] = true;
      const toBank = cardBanks[Math.floor(free / pads)];
      const toPad = (free % pads) + 1;
      next[toBank] = { ...next[toBank], [toPad]: sample };
      delete next[bank][p];
      moves.push({ from: `${bank}${p}`, to: `${toBank}${toPad}`, fromBank: bank, fromPad: p, toBank, toPad });
    }
  });
  return { banks: next, moves, dropped };
}

export function applyOgRemap(banks: ProjectBanks) {
  return applyCardRemap(banks, 'SP-404_OG');
}

export function applySp555Remap(banks: ProjectBanks) {
  return applyCardRemap(banks, 'SP-555');
}

/**
 * Build a ready-to-play SP-404 OG Compact Flash file set:
 *   ROLAND/SP404/SMP<slot>L|R.SPD — RDAC unit-8 audio (96 slots = banks C-J)
 *   ROLAND/SP404/WVCINFO0.SPD     — 96-slot table (length, occupancy, param)
 *   ROLAND/SP404/PWDCHECK.SPD     — 1-byte guard file the machine expects
 * Banks A/B are not card-addressable, so their pads are relocated onto the first
 * free C-J slots (safety net; the UI relocates them before export) and reported
 * in `remapped`/`skipped`.
 */
export async function buildOgEntries(
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  ogBankDefaults?: Record<BankId, OgBankDefaults>,
  onEntry?: (entry: WavProjectEntry) => Promise<void> | void,
  /**
   * Existing card table to carry over (merge mode). Slots the project does not
   * use keep the card's own length and params, and their audio files are left
   * untouched. Omitted = rebuild the table from the project only.
   */
  baseSpecs?: OgSlotSpec[]
): Promise<{
  entries: WavProjectEntry[];
  sampleCount: number;
  remapped: string[];
  skipped: string[];
  preservedCount: number;
}> {
  const device = DEVICE_PROFILES['SP-404_OG'];
  const entries: WavProjectEntry[] = [];
  const emit = async (entry: WavProjectEntry) => {
    if (onEntry) await onEntry(entry);
    else entries.push(entry);
  };
  const specs: OgSlotSpec[] = baseSpecs
    ? baseSpecs.map((spec) => ({ ...spec, params: spec.params ? { ...spec.params } : undefined }))
    : Array.from({ length: OG_SLOT_COUNT }, () => ({ frames: null }));
  const baseOccupied = specs
    .map((spec, index) => (spec.frames !== null ? index : -1))
    .filter((index) => index >= 0);

  const remap = applyOgRemap(banks);
  const effective = remap.banks;
  const remapped = remap.moves.map((m) => `${m.from} -> ${m.to}`);
  const skipped = remap.dropped;

  const jobs: { slot: number; label: string; sample: PadSample; bank: BankId }[] = [];
  device.banks.forEach((bank, bankIdx) => {
    const bankPads = effective[bank];
    if (!bankPads) return;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) {
        jobs.push({ slot: bankIdx * device.padCount + (padNum - 1), label: `${bank}${padNum}`, sample, bank });
      }
    }
  });

  if (jobs.length === 0) {
    throw new Error('No samples in SP-404 OG banks (C-J). Assign at least one pad before exporting.');
  }

  const totalDuration = jobs.reduce((sum, j) => sum + padSecondsForProgress(j.sample), 0);
  let doneDuration = 0;

  for (let i = 0; i < jobs.length; i++) {
    const item = jobs[i];
    const padDur = padSecondsForProgress(item.sample);
    onProgress?.({
      status: 'converting',
      currentFile: `${item.label} -> ${ogSmpFilename(item.slot, 'L')}`,
      processedCount: i,
      totalCount: jobs.length,
      percent: exportPercent(doneDuration, totalDuration, i, jobs.length),
      processedDuration: doneDuration,
      totalDuration,
    });
    await yieldToUi();

    try {
      let buffer: AudioBuffer | null = item.sample.audioBuffer ?? null;
      if (!buffer || buffer.sampleRate !== device.sampleRate) {
        const srcBlob =
          item.sample.wavBlob ??
          (item.sample.wavBase64 ? base64ToBlob(item.sample.wavBase64) : null);
        if (!srcBlob) continue;
        const processed = await audioEngine.processAudioFile(srcBlob, device.sampleRate);
        buffer = processed.buffer;
      }
      if (!buffer) continue;

      const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
      const srcChannels =
        channels === 2
          ? [buffer.getChannelData(0), buffer.getChannelData(1)]
          : [buffer.getChannelData(0)];
      // Encoded in a worker: the UI stays responsive and the bytes are identical.
      const [leftFile, rightFile] = await encodeRdacChannels('og', srcChannels, (fraction) => {
        const done = doneDuration + padDur * fraction;
        onProgress?.({
          status: 'converting',
          currentFile: `${item.label} -> ${ogSmpFilename(item.slot, 'L')}`,
          processedCount: i,
          totalCount: jobs.length,
          percent: exportPercent(done, totalDuration, i, jobs.length),
          processedDuration: done,
          totalDuration,
        });
      });
      await emit({ path: `ROLAND/SP404/${ogSmpFilename(item.slot, 'L')}`, data: leftFile.data });
      let sampleLen = leftFile.sampleLen;
      if (channels === 2 && rightFile) {
        await emit({ path: `ROLAND/SP404/${ogSmpFilename(item.slot, 'R')}`, data: rightFile.data });
        sampleLen = Math.min(sampleLen, rightFile.sampleLen);
      } else {
        // Every sample the machine itself puts on a card carries BOTH
        // SMP####L.SPD and SMP####R.SPD (all 12 reference slots, whether the
        // source is stereo or not): the loader opens the pair. Store a mono
        // channel in R as well so our card has the exact same file set.
        await emit({ path: `ROLAND/SP404/${ogSmpFilename(item.slot, 'R')}`, data: leftFile.data });
      }
      specs[item.slot] = {
        frames: sampleLen,
        // Bank GATE/LOOP switches act as a force layer: ON wins over the pad.
        params: resolveOgParams(item.sample.og, ogBankDefaults?.[item.bank]),
        // Byte 13: 1 = play Left+Right. A mono source is stored in both files
        // (see above) but flagged mono so the machine plays it as one channel.
        stereo: channels === 2,
      };
    } finally {
      doneDuration += padDur;
      onProgress?.({
        status: 'converting',
        currentFile: `${item.label} -> ${ogSmpFilename(item.slot, 'L')}`,
        processedCount: i + 1,
        totalCount: jobs.length,
        percent: exportPercent(doneDuration, totalDuration, i + 1, jobs.length),
        processedDuration: doneDuration,
        totalDuration,
      });
    }
  }

  const sampleCount = specs.filter((spec) => spec.frames !== null).length;
  if (sampleCount === 0) {
    throw new Error('No convertible audio buffers found for the SP-404 OG card export.');
  }

  const appSlots = new Set(jobs.map((job) => job.slot));
  const preservedCount = baseOccupied.filter((slot) => !appSlots.has(slot)).length;
  await emit({ path: 'ROLAND/SP404/WVCINFO0.SPD', data: buildOgWvcInfo0(specs) });
  await emit({ path: 'ROLAND/SP404/PWDCHECK.SPD', data: buildOgPwdCheck() });
  return { entries, sampleCount, remapped, skipped, preservedCount };
}

type OgExportBuild = Awaited<ReturnType<typeof buildOgEntries>>;

function ogExportReadme(setName: string, build: OgExportBuild): {
  notes: string[];
  readmeContent: string;
} {
  const device = DEVICE_PROFILES['SP-404_OG'];
  const notes: string[] = [];
  if (build.remapped.length > 0) {
    notes.push(`Banks A/B remapped onto C-J: ${build.remapped.join(', ')}`);
  }
  if (build.skipped.length > 0) {
    notes.push(`Card full — dropped: ${build.skipped.join(', ')}`);
  }
  const remapNote =
    build.remapped.length > 0
      ? `\nREMAPPED TO C-J: a SP-404 OG CF card addresses banks C to J only, so pads\nfrom the internal A/B banks were written onto the free C-J slots listed below.\nTrigger them at their new locations, or COPY them back to A/B on the SP-404:\n  ${build.remapped.join('\n  ')}\n`
      : '';
  const skipNote =
    build.skipped.length > 0
      ? `\nDROPPED (card full): ${build.skipped.join(', ')} — no free C-J slot remained.\n`
      : '';
  const readmeContent = `========================================================================
ROLAND SP-404 OG - COMPACT FLASH CARD (READY TO PLAY)
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Audio Spec: RDAC native card format, 44.1 kHz, 16-bit, ~1 byte/sample
Storage Media: ${device.mediaType}
Exported Samples: ${build.sampleCount} (pads 1-12 of banks C-J)
Generated: ${new Date().toISOString()}
${remapNote}${skipNote}
HOW TO USE
------------------------------------------------------------------------
1. Format a Compact Flash card on the SP-404 OG (or use an existing OG card).
2. Copy the ROLAND folder from this archive to the ROOT of the card,
   merging with what is already there (the OG card always has ROLAND/SP404).
3. The machine reads WVCINFO0.SPD for the pad table and SMP####L/R.SPD for the
   audio: the pads are already at their final C-J locations, nothing to import.
4. Backup an existing card first, and test on a spare card before a live show.

Files: SMP0000L.SPD .. SMP005FL.SPD (and R) are the 96 slots; WVCINFO0.SPD is
the slot table; PWDCHECK.SPD is the 1-byte guard file the machine expects.
Every occupied slot carries BOTH an L and an R file, exactly like a card the
SP-404 writes itself (a mono source is stored in both channels but flagged mono).

PAD SETTINGS: WVCINFO0.SPD also carries each pad's GATE, LOOP, REVERSE, VOLUME,
STEREO flag and TEMPO exactly as set in the app (bytes 14/13/12/17/15/18-22).
Defaults are one-shot: GATE off, LOOP off, REVERSE off, volume 127.
A bank GATE/LOOP switch set to ON in the app is written to every pad of that
bank; a bank switch left OFF leaves each pad's own setting untouched.

NOTE: this native card writer is freshly reverse-engineered and now validated on
hardware (pads recognised, audio played). Keep the plain-WAV export
(root C01.wav ... J12.wav) as a fallback — the OG imports those natively.
Generated with SP Architect.
========================================================================
`;
  return { notes, readmeContent };
}

/**
 * Native SP-404 OG export as a ZIP: a ready-to-play CF card (RDAC `.SPD`
 * samples + WVCINFO0 table). Copy the `ROLAND` folder to the card root.
 * Streams entry by entry when File System Access is available.
 */
export async function exportOgProjectZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  ogBankDefaults?: Record<BankId, OgBankDefaults>
): Promise<HardwareExportResult> {
  const sanitizedSetName = (setName.trim() || 'SP404OG_Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${sanitizedSetName}_SP-404OG_carte_native.zip`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-404 OG Compact Flash archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('OG ZIP picker unavailable, falling back to memory:', err);
  }

  if (fileHandle) {
    const writable = await fileHandle.createWritable();
    const writer = createStoredZipWriter((chunk) => writable.write(chunk));
    try {
      const build = await buildOgEntries(
        banks,
        onProgress,
        ogBankDefaults,
        async (entry) => {
          await writer.add(
            entry.path,
            entry.data instanceof Blob
              ? entry.data
              : new Blob([entry.data as BlobPart], { type: 'application/octet-stream' })
          );
        }
      );
      const { notes, readmeContent } = ogExportReadme(setName, build);
      await writer.add(
        'README_SP-404OG_CARTE_NATIVE.txt',
        new Blob([readmeContent], { type: 'text/plain;charset=utf-8' })
      );
      onProgress?.({ status: 'compressing', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 95 });
      const bytes = await writer.close();
      await writable.close();
      onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
      return { filename: fileHandle.name || filename, sampleCount: build.sampleCount, notes, savedToFile: true, bytes };
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
  }

  const build = await buildOgEntries(banks, onProgress, ogBankDefaults);
  const zip = new JSZip();
  for (const entry of build.entries) zip.file(entry.path, entry.data);
  const { notes, readmeContent } = ogExportReadme(setName, build);
  zip.file('README_SP-404OG_CARTE_NATIVE.txt', readmeContent);
  onProgress?.({ status: 'compressing', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 90 });
  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.({
        status: 'compressing',
        processedCount: build.sampleCount,
        totalCount: build.sampleCount,
        percent: 90 + Math.floor(metadata.percent * 0.09),
      });
    }
  );
  onProgress?.({ status: 'complete', processedCount: build.sampleCount, totalCount: build.sampleCount, percent: 100 });
  return { blob: zipBlob, filename, sampleCount: build.sampleCount, notes };
}

export interface Sp555ProjectEntry {
  path: string;
  /** Original `.SPD`/`.SMP` files stay Blobs and are streamed without reading them. */
  data: Uint8Array | Blob;
}

/**
 * Build the native SP-555 CF card tree:
 *   ROLAND/SP555/SMP<slot>L|R.SPD  (RDAC, 128 slots = banks C-J x 16 pads)
 *   ROLAND/SP555/WVCINFO0.SPD      (128 x 23-byte table)
 *   ROLAND/SP555/PWDCHECK.SPD
 *
 * Imported pads keep their original L/R files, so a 500 MB card is copied
 * byte-for-byte without decoding or re-encoding. WAV pads are encoded with
 * the same RDAC unit-8 codec as the OG.
 */
export async function buildSp555Entries(
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>,
  /** Existing card table to carry over (merge mode), same contract as the OG. */
  baseSpecs?: Sp555SlotSpec[]
): Promise<{
  entries: Sp555ProjectEntry[];
  sampleCount: number;
  remapped: string[];
  skipped: string[];
  preservedCount: number;
}> {
  const device = DEVICE_PROFILES['SP-555'];
  const entries: Sp555ProjectEntry[] = [];
  const specs: Sp555SlotSpec[] = baseSpecs
    ? baseSpecs.map((spec) => ({ ...spec, params: spec.params ? { ...spec.params } : undefined }))
    : Array.from({ length: SP555_SLOT_COUNT }, () => ({ frames: null }));
  const baseOccupied = specs
    .map((spec, index) => (spec.frames !== null ? index : -1))
    .filter((index) => index >= 0);

  const remap = applySp555Remap(banks);
  const effective = remap.banks;
  const remapped = remap.moves.map((m) => `${m.from} -> ${m.to}`);
  const skipped = remap.dropped;

  const jobs: { slot: number; label: string; sample: PadSample; bank: BankId }[] = [];
  device.banks.forEach((bank, bankIdx) => {
    const bankPads = effective[bank];
    if (!bankPads) return;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) {
        jobs.push({ slot: bankIdx * device.padCount + (padNum - 1), label: `${bank}${padNum}`, sample, bank });
      }
    }
  });

  if (jobs.length === 0) {
    throw new Error('No samples in SP-555 banks (C-J). Assign at least one pad before exporting.');
  }

  const totalDuration = jobs.reduce((sum, j) => sum + padSecondsForProgress(j.sample), 0);
  let doneDuration = 0;

  for (let i = 0; i < jobs.length; i++) {
    const item = jobs[i];
    const padDur = padSecondsForProgress(item.sample);
    onProgress?.({
      status: 'converting',
      currentFile: `${item.label} -> ${sp555SmpFilename(item.slot, 'L')}`,
      processedCount: i,
      totalCount: jobs.length,
      percent: exportPercent(doneDuration, totalDuration, i, jobs.length),
      processedDuration: doneDuration,
      totalDuration,
    });
    await yieldToUi();

    try {
      const params = resolveSp555Params(item.sample.sp555, sp555BankDefaults?.[item.bank]);
      // A LO-FI flag only makes sense when the original card already carried
      // LO-FI-grade data. A 44.1 kHz WAV must not be marked LO-FI: the hardware
      // would play it as a low-rate sample and produce noise.
      if (item.sample.sourceFormat !== 'sp555-spd') {
        params.lofi = false;
      }

      // Imported native pad: copy the original RDAC bytes untouched.
      if (item.sample.sourceFormat === 'sp555-spd' && item.sample.sourceFiles) {
        const source = item.sample.sourceFiles;
        const sampleLen =
          item.sample.sourceSampleLen ??
          ogCeil16(Math.round(item.sample.duration * 44100));
        if (sampleLen <= 0) continue;
        const stereo = item.sample.channels === 2 && !!source.right;
        entries.push({
          path: `${SP555_CARD_ROOT}/${sp555SmpFilename(item.slot, 'L')}`,
          data: source.left,
        });
        entries.push({
          path: `${SP555_CARD_ROOT}/${sp555SmpFilename(item.slot, 'R')}`,
          data: source.right ?? source.left,
        });
        specs[item.slot] = { frames: sampleLen, params, stereo };
        doneDuration += padDur;
        onProgress?.({
          status: 'converting',
          currentFile: `${item.label} -> ${sp555SmpFilename(item.slot, 'L')}`,
          processedCount: i + 1,
          totalCount: jobs.length,
          percent: exportPercent(doneDuration, totalDuration, i + 1, jobs.length),
          processedDuration: doneDuration,
          totalDuration,
        });
        continue;
      }

      let buffer: AudioBuffer | null = item.sample.audioBuffer ?? null;
      if (!buffer || buffer.sampleRate !== device.sampleRate) {
        const srcBlob =
          item.sample.wavBlob ??
          (item.sample.wavBase64 ? base64ToBlob(item.sample.wavBase64) : null);
        if (!srcBlob) continue;
        const processed = await audioEngine.processAudioFile(srcBlob, device.sampleRate);
        buffer = processed.buffer;
      }
      if (!buffer) continue;

      const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
      const srcChannels =
        channels === 2
          ? [buffer.getChannelData(0), buffer.getChannelData(1)]
          : [buffer.getChannelData(0)];
      const [leftFile, rightFile] = await encodeRdacChannels('og', srcChannels, (fraction) => {
        const done = doneDuration + padDur * fraction;
        onProgress?.({
          status: 'converting',
          currentFile: `${item.label} -> ${sp555SmpFilename(item.slot, 'L')}`,
          processedCount: i,
          totalCount: jobs.length,
          percent: exportPercent(done, totalDuration, i, jobs.length),
          processedDuration: done,
          totalDuration,
        });
      });
      entries.push({
        path: `${SP555_CARD_ROOT}/${sp555SmpFilename(item.slot, 'L')}`,
        data: leftFile.data,
      });
      let sampleLen = leftFile.sampleLen;
      if (channels === 2 && rightFile) {
        entries.push({
          path: `${SP555_CARD_ROOT}/${sp555SmpFilename(item.slot, 'R')}`,
          data: rightFile.data,
        });
        sampleLen = Math.min(sampleLen, rightFile.sampleLen);
      } else {
        entries.push({
          path: `${SP555_CARD_ROOT}/${sp555SmpFilename(item.slot, 'R')}`,
          data: leftFile.data,
        });
      }
      specs[item.slot] = { frames: sampleLen, params, stereo: channels === 2 };
    } finally {
      doneDuration += padDur;
      onProgress?.({
        status: 'converting',
        currentFile: `${item.label} -> ${sp555SmpFilename(item.slot, 'L')}`,
        processedCount: i + 1,
        totalCount: jobs.length,
        percent: exportPercent(doneDuration, totalDuration, i + 1, jobs.length),
        processedDuration: doneDuration,
        totalDuration,
      });
    }
  }

  const appSlots = new Set(jobs.map((job) => job.slot));
  const preservedCount = baseOccupied.filter((slot) => !appSlots.has(slot)).length;
  const sampleCount = specs.filter((spec) => spec.frames !== null).length;
  if (sampleCount === 0) {
    throw new Error('No convertible audio buffers found for the SP-555 CF card export.');
  }

  entries.push({
    path: `${SP555_CARD_ROOT}/WVCINFO0.SPD`,
    data: buildSp555WvcInfo0(specs),
  });
  entries.push({
    path: `${SP555_CARD_ROOT}/PWDCHECK.SPD`,
    data: buildSp555PwdCheck(),
  });
  return { entries, sampleCount, remapped, skipped, preservedCount };
}

/** Stream a native SP-555 CF card ZIP when the File System Access API exists. */
export async function exportSp555ProjectZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>
): Promise<HardwareExportResult> {
  const base = sanitizeFilename(setName.trim() || 'Live_Set');
  const filename = `${base}_SP-555_carte_native.zip`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-555 Compact Flash archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('SP-555 ZIP picker unavailable, falling back to memory:', err);
  }

  const build = await buildSp555Entries(banks, onProgress, sp555BankDefaults);
  const total = build.sampleCount;
  const notes: string[] = [];
  if (build.remapped.length > 0) {
    notes.push(`Banks A/B remapped onto C-J: ${build.remapped.join(', ')}`);
  }
  if (build.skipped.length > 0) notes.push(`Dropped: ${build.skipped.join(', ')}`);

  const readme = `ROLAND SP-555 - NATIVE CF CARD
================================
Set: ${setName.trim() || 'Live_Set'}
Samples: ${total}
Path: ROLAND/SP555/ (SMP####L/R.SPD + WVCINFO0.SPD + PWDCHECK.SPD)
Copy the ROLAND folder to the root of a Compact Flash card (up to 2 GB).
Power the SP-555 off, insert the card, power on. Banks C-J are ready to play.
`;

  if (fileHandle) {
    const zipEntries: { name: string; blob: Blob }[] = build.entries.map((entry) => ({
      name: entry.path,
      blob:
        entry.data instanceof Blob
          ? entry.data
          : new Blob([entry.data as BlobPart], { type: 'application/octet-stream' }),
    }));
    zipEntries.push({
      name: 'README_SP-555_CARTE_NATIVE.txt',
      blob: new Blob([readme], { type: 'text/plain;charset=utf-8' }),
    });

    const writable = await fileHandle.createWritable();
    try {
      const bytes = await writeStoredZipToWritable(
        zipEntries,
        (chunk) => writable.write(chunk),
        (progress) => {
          onProgress?.({
            status: 'compressing',
            currentFile: progress.name,
            processedCount: total,
            totalCount: total,
            percent:
              progress.totalBytes > 0
                ? 75 + Math.floor((progress.bytesWritten / progress.totalBytes) * 24)
                : 75,
          });
        }
      );
      await writable.close();
      onProgress?.({ status: 'complete', processedCount: total, totalCount: total, percent: 100 });
      return { filename: fileHandle.name || filename, sampleCount: total, savedToFile: true, bytes, notes };
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
  }

  // Fallback when the picker is unavailable: in-memory STORED ZIP.
  const zip = new JSZip();
  for (const entry of build.entries) {
    zip.file(entry.path, entry.data);
  }
  zip.file('README_SP-555_CARTE_NATIVE.txt', readme);
  const blob = await zip.generateAsync(
    { type: 'blob', compression: 'STORE' },
    (meta) => {
      onProgress?.({
        status: 'compressing',
        processedCount: total,
        totalCount: total,
        percent: 75 + Math.floor((meta.percent / 100) * 24),
      });
    }
  );
  onProgress?.({ status: 'complete', processedCount: total, totalCount: total, percent: 100 });
  return { blob, filename, sampleCount: total, notes };
}

/**
 * SP-555 legacy WAV export: ROLAND/IMPORT/C01_name.wav ... J16_name.wav.
 * Native `.SPD` sources are decoded lazily, one pad at a time, so a 500 MB
 * card no longer needs a 1.1 GB full-archive array. FSA streams each WAV as
 * soon as it is encoded; the JSZip fallback is kept for small projects.
 */
export async function exportSp555WavZip(
  setName: string,
  banks: ProjectBanks,
  onProgress?: (progress: ExportProgress) => void
): Promise<HardwareExportResult> {
  const device = DEVICE_PROFILES['SP-555'];
  const targetRate = device.sampleRate;
  const sanitizedSetName = (setName.trim() || 'SP555_Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `${sanitizedSetName}_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.zip`;

  const exportItems: { bank: BankId; padNumber: number; sample: PadSample; targetPath: string }[] = [];
  for (const bank of device.banks) {
    const bankPads = banks[bank];
    if (!bankPads) continue;
    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (!sample) continue;
      exportItems.push({
        bank,
        padNumber: padNum,
        sample,
        targetPath: getDeviceExportPath(device, bank, padNum, sample.name),
      });
    }
  }
  if (exportItems.length === 0) {
    throw new Error('No samples assigned in SP-555 banks (C-J). Assign at least one pad before exporting.');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let fileHandle: any = null;
  try {
    fileHandle = await openDesktopSaveFile({
      suggestedName: filename,
      description: 'SP-555 legacy WAV archive',
      mimeType: 'application/zip',
      extension: '.zip',
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { cancelled: true, filename, sampleCount: 0 };
    }
    console.warn('SP-555 legacy ZIP picker unavailable, falling back to memory:', err);
  }

  const readmeFor = (assigned: string[], written: number) => `========================================================================
${device.fullName.toUpperCase()} - LIVE SET ARCHIVE (LEGACY WAV)
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Target Device: ${device.fullName}
Audio Spec: WAV 16-bit Linear PCM, ${targetRate} Hz (${device.description})
Storage Media: ${device.mediaType}
Total Exported Samples: ${written}
Generated: ${new Date().toISOString()}

${getDeviceReadmeInstructions(device, setName)}

EXPORTED SAMPLE MAPPING:
------------------------------------------------------------------------
${assigned.join('\n')}

Generated with SP Architect.
========================================================================
`;

  const processItems = async (add: (path: string, blob: Blob) => Promise<void>) => {
    const assigned: string[] = [];
    let written = 0;
    for (let i = 0; i < exportItems.length; i++) {
      const item = exportItems[i];
      onProgress?.({
        status: 'converting',
        currentFile: item.targetPath.split('/').pop() || item.targetPath,
        processedCount: i + 1,
        totalCount: exportItems.length,
        percent: 5 + Math.floor(((i + 1) / exportItems.length) * 65),
      });
      const { sample, targetPath, bank, padNumber } = item;

      let blob = sample.wavBlob;
      if (!blob && sample.sourceFormat === 'sp555-spd' && sample.sourceFiles) {
        const buffer = await decodeSp555SourceToAudioBuffer(
          sample.sourceFiles,
          sample.sourceSampleLen ?? Math.round(sample.duration * 44100),
          audioEngine.getAudioContext()
        );
        blob = audioBufferToWavBlob(buffer);
      }
      if (!blob && sample.audioBuffer) blob = audioBufferToWavBlob(sample.audioBuffer);
      if (!blob && sample.wavBase64) blob = base64ToBlob(sample.wavBase64);
      if (blob && sample.sampleRate !== targetRate) {
        const processed = await audioEngine.processAudioFile(blob, targetRate);
        blob = processed.wavBlob;
      }
      if (!blob) continue;

      await add(targetPath, blob);
      written++;
      assigned.push(
        `- ${targetPath} (Bank ${bank}, Pad ${padNumber}): "${sample.name}" [${sample.channels === 2 ? 'Stereo' : 'Mono'}, ${sample.duration.toFixed(2)}s, ${targetRate}Hz]`
      );
    }
    return { assigned, written };
  };

  if (fileHandle) {
    const writable = await fileHandle.createWritable();
    const writer = createStoredZipWriter((chunk) => writable.write(chunk));
    try {
      const { assigned, written } = await processItems((path, blob) => writer.add(path, blob));
      await writer.add(
        `README_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.txt`,
        new Blob([readmeFor(assigned, written)], { type: 'text/plain;charset=utf-8' })
      );
      onProgress?.({ status: 'compressing', processedCount: written, totalCount: written, percent: 95 });
      const bytes = await writer.close();
      await writable.close();
      onProgress?.({ status: 'complete', processedCount: written, totalCount: written, percent: 100 });
      return {
        filename: fileHandle.name || filename,
        sampleCount: written,
        savedToFile: true,
        bytes,
      };
    } catch (err) {
      try {
        await writable.abort?.();
      } catch {
        // Ignore abort errors.
      }
      throw err;
    }
  }

  // Fallback: collect WAV ArrayBuffers then JSZip.
  const zip = new JSZip();
  const entries: { path: string; data: ArrayBuffer }[] = [];
  const { assigned, written } = await processItems(async (path, blob) => {
    entries.push({ path, data: await blob.arrayBuffer() });
  });
  for (const entry of entries) zip.file(entry.path, entry.data);
  zip.file(
    `README_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.txt`,
    readmeFor(assigned, written)
  );
  onProgress?.({ status: 'compressing', processedCount: written, totalCount: written, percent: 75 });
  const zipBlob = await zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (metadata) => {
      onProgress?.({
        status: 'compressing',
        processedCount: written,
        totalCount: written,
        percent: 75 + Math.floor(metadata.percent * 0.24),
      });
    }
  );
  onProgress?.({ status: 'complete', processedCount: written, totalCount: written, percent: 100 });
  return { blob: zipBlob, filename, sampleCount: written };
}

export async function exportToSPZip(
  setName: string,
  banks: ProjectBanks,
  deviceId: DeviceId,
  onProgress?: (progress: ExportProgress) => void,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  options?: {
    ogNativeCard?: boolean;
    ogBankDefaults?: Record<BankId, OgBankDefaults>;
    sp555NativeCard?: boolean;
    sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
    sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
    /** MK2: pattern and screen files of the LIVE project copy. */
    mk2Extras?: Mk2ProjectExtras;
  }
): Promise<HardwareExportResult> {
  // MK2 uses the native PROJECT path (IMPORT PROJECT): PADCONF.BIN + SMPL/*.SMP
  if (deviceId === 'SP-404_MK2') {
    return exportMK2ProjectZip(setName, banks, onProgress, mk2BankDefaults, options?.mk2Extras);
  }
  // SX/A uses native SD layout: ROLAND/SP-404SX/SMPL/*.WAV (512 B header) + PAD_INFO.BIN
  if (deviceId === 'SP-404_SX_A') {
    return exportSXAProjectZip(setName, banks, onProgress, sxBankDefaults);
  }
  // SP-555 uses the same RDAC family as the OG, under ROLAND/SP555.
  if (deviceId === 'SP-555' && options?.sp555NativeCard) {
    return exportSp555ProjectZip(setName, banks, onProgress, options.sp555BankDefaults);
  }
  // Legacy ROLAND/IMPORT WAV path for SP-555 (streamed entry by entry).
  if (deviceId === 'SP-555') {
    return exportSp555WavZip(setName, banks, onProgress);
  }
  // SP-303 uses a native RDAC card: SMPINFO0.SP0 + SMPxxxxL/R.SP0 at card root
  if (deviceId === 'SP-303') {
    return exportSP303ProjectZip(setName, banks, onProgress, options?.sp303BankDefaults);
  }
  // SP-404 OG can also be written as a native ready-to-play CF card
  if (deviceId === 'SP-404_OG' && options?.ogNativeCard) {
    return exportOgProjectZip(setName, banks, onProgress, options.ogBankDefaults);
  }
  const device = DEVICE_PROFILES[deviceId];
  const zip = new JSZip();

  // 1. Gather all non-empty pads across the device's valid banks
  const exportItems: { bank: BankId; padNumber: number; sample: PadSample; targetPath: string }[] = [];

  for (const bank of device.banks) {
    const bankPads = banks[bank];
    if (!bankPads) continue;

    for (let padNum = 1; padNum <= device.padCount; padNum++) {
      const sample = bankPads[padNum];
      if (sample) {
        const targetPath = getDeviceExportPath(device, bank, padNum, sample.name);
        exportItems.push({
          bank,
          padNumber: padNum,
          sample,
          targetPath,
        });
      }
    }
  }

  if (exportItems.length === 0) {
    throw new Error(`No samples assigned in ${device.shortLabel} banks (${device.banks.join(', ')}). Assign at least one pad before exporting.`);
  }

  if (onProgress) {
    onProgress({
      status: 'preparing',
      processedCount: 0,
      totalCount: exportItems.length,
      percent: 5,
    });
  }

  // 2. Convert each WAV (collect as entries, zipped below)
  const assignedListForReadme: string[] = [];
  const wavEntries: { path: string; data: ArrayBuffer }[] = [];

  for (let i = 0; i < exportItems.length; i++) {
    const item = exportItems[i];
    const { sample, targetPath, bank, padNumber } = item;

    if (onProgress) {
      onProgress({
        status: 'converting',
        currentFile: targetPath.split('/').pop() || targetPath,
        processedCount: i + 1,
        totalCount: exportItems.length,
        percent: 5 + Math.floor(((i + 1) / exportItems.length) * 65),
      });
    }

    // Ensure sample matches target device sample rate
    let blob = sample.wavBlob;
    if (!blob && sample.sourceFormat === 'sp555-spd' && sample.sourceFiles) {
      const buffer = await decodeSp555SourceToAudioBuffer(
        sample.sourceFiles,
        sample.sourceSampleLen ?? Math.round(sample.duration * 44100),
        audioEngine.getAudioContext()
      );
      blob = audioBufferToWavBlob(buffer);
    }
    if (sample.sampleRate !== device.sampleRate || !blob) {
      if (sample.audioBuffer) {
        const processed = await audioEngine.processAudioFile(
          sample.audioBuffer.getChannelData(0).buffer,
          device.sampleRate
        );
        blob = processed.wavBlob;
      } else if (sample.wavBase64) {
        const rawBlob = base64ToBlob(sample.wavBase64);
        const processed = await audioEngine.processAudioFile(rawBlob, device.sampleRate);
        blob = processed.wavBlob;
      }
    }

    if (blob) {
      const arrayBuffer = await blob.arrayBuffer();
      wavEntries.push({ path: targetPath, data: arrayBuffer });
      assignedListForReadme.push(
        `- ${targetPath} (Bank ${bank}, Pad ${padNumber}): "${sample.name}" [${sample.channels === 2 ? 'Stereo' : 'Mono'}, ${sample.duration.toFixed(2)}s, ${device.sampleRate}Hz]`
      );
    }
  }

  for (const entry of wavEntries) {
    zip.file(entry.path, entry.data);
  }

  // 3. Add instructions README.txt in English
  const sanitizedSetName = (setName.trim() || `${device.name}_Live_Set`).replace(/[^a-zA-Z0-9_-]/g, '_');
  const readmeContent = `========================================================================
${device.fullName.toUpperCase()} - LIVE SET ARCHIVE
========================================================================
Set Name: ${setName.trim() || 'Untitled'}
Target Device: ${device.fullName}
Audio Spec: WAV 16-bit Linear PCM, ${device.sampleRate} Hz (${device.description})
Storage Media: ${device.mediaType}
Total Exported Samples: ${exportItems.length}
Generated: ${new Date().toISOString()}

${getDeviceReadmeInstructions(device, setName)}

EXPORTED SAMPLE MAPPING:
------------------------------------------------------------------------
${assignedListForReadme.join('\n')}

Generated with SP Architect v1.4.
========================================================================
`;
  zip.file(`README_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.txt`, readmeContent);

  // 4. Generate ZIP with progress
  if (onProgress) {
    onProgress({
      status: 'compressing',
      processedCount: exportItems.length,
      totalCount: exportItems.length,
      percent: 75,
    });
  }

  const zipBlob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (metadata) => {
      if (onProgress) {
        onProgress({
          status: 'compressing',
          processedCount: exportItems.length,
          totalCount: exportItems.length,
          percent: 75 + Math.floor(metadata.percent * 0.24),
        });
      }
    }
  );

  const filename = `${sanitizedSetName}_${device.name.replace(/[^a-zA-Z0-9]/g, '_')}.zip`;

  if (onProgress) {
    onProgress({
      status: 'complete',
      processedCount: exportItems.length,
      totalCount: exportItems.length,
      percent: 100,
    });
  }

  return {
    blob: zipBlob,
    filename,
    sampleCount: exportItems.length,
  };
}

/**
 * Trigger immediate browser download of a Blob
 */
export function downloadBlob(blob: Blob, filename: string): void {
  // iPad: WKWebView ignores `a[download]` on a blob URL, so go through the
  // native save sheet (Files, iCloud, AirDrop) and fall back if it fails.
  if (isNativeFileHost()) {
    void saveBlobNative(blob, filename).then((saved) => {
      if (!saved) browserDownload(blob, filename);
    });
    return;
  }
  browserDownload(blob, filename);
}

function browserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Saves project configuration and base64 audio to a .spset file
 */
export async function saveProjectToFile(
  setName: string,
  banks: ProjectBanks,
  targetDevice: DeviceId,
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>,
  sxBankDefaults?: Record<BankId, SxBankDefaults>,
  ogBankDefaults?: Record<BankId, OgBankDefaults>,
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>,
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>
): Promise<void> {
  const projectData: ProjectFileFormat = {
    version: 2,
    appName: 'SP_Architect',
    targetDevice,
    setName: setName || 'Live_Set',
    createdAt: new Date().toISOString(),
    mk2BankDefaults,
    sxBankDefaults,
    ogBankDefaults,
    sp303BankDefaults,
    sp555BankDefaults,
    banks: {
      A: {}, B: {}, C: {}, D: {}, E: {}, F: {}, G: {}, H: {}, I: {}, J: {},
    },
  };

  const allBanks: BankId[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

  for (const bank of allBanks) {
    projectData.banks[bank] = {};
    for (let p = 1; p <= 16; p++) {
      const sample = banks[bank]?.[p];
      if (sample) {
        let base64 = sample.wavBase64;
        if (!base64 && sample.wavBlob) {
          base64 = await blobToBase64(sample.wavBlob);
        }
        projectData.banks[bank][p] = {
          name: sample.name,
          originalFileName: sample.originalFileName,
          duration: sample.duration,
          channels: sample.channels,
          sampleRate: sample.sampleRate,
          waveform: sample.waveform,
          waveformPeaks: sample.waveformPeaks,
          wavBase64: base64 || '',
          mk2: sample.mk2,
          sx: sample.sx,
          og: sample.og,
          sp555: sample.sp555,
          sp303: sample.sp303,
        };
      } else {
        projectData.banks[bank][p] = null;
      }
    }
  }

  const jsonString = JSON.stringify(projectData, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json' });
  const filename = `${(setName.trim() || 'Live_Set').replace(/[^a-zA-Z0-9_-]/g, '_')}_${targetDevice}.spset`;
  downloadBlob(blob, filename);
}

/**
 * Loads project configuration and restores AudioBuffers
 */
export async function loadProjectFromFile(
  file: File
): Promise<{
  setName: string;
  banks: ProjectBanks;
  targetDevice: DeviceId;
  mk2BankDefaults?: Record<BankId, Mk2BankDefaults>;
  sxBankDefaults?: Record<BankId, SxBankDefaults>;
  ogBankDefaults?: Record<BankId, OgBankDefaults>;
  sp303BankDefaults?: Record<BankId, Sp303BankDefaults>;
  sp555BankDefaults?: Record<BankId, Sp555BankDefaults>;
}> {
  const text = await file.text();
  const data = JSON.parse(text) as ProjectFileFormat;

  const targetDevice: DeviceId = data.targetDevice || 'SP-404_OG';
  const device = DEVICE_PROFILES[targetDevice] || DEVICE_PROFILES['SP-404_OG'];

  const restoredBanks: ProjectBanks = {
    A: {}, B: {}, C: {}, D: {}, E: {}, F: {}, G: {}, H: {}, I: {}, J: {},
  };

  const allBanks: BankId[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

  for (const bank of allBanks) {
    restoredBanks[bank] = {};
    for (let p = 1; p <= 16; p++) {
      const raw = data.banks?.[bank]?.[p];
      if (raw && raw.wavBase64) {
        try {
          const blob = base64ToBlob(raw.wavBase64, 'audio/wav');
          const processed = await audioEngine.processAudioFile(blob, raw.sampleRate || device.sampleRate);
          restoredBanks[bank][p] = {
            id: `loaded_${bank}_${p}_${Date.now()}`,
            name: raw.name || `Pad ${p}`,
            originalFileName: raw.originalFileName || `${bank}${p}.wav`,
            duration: processed.duration,
            channels: processed.channels,
            sampleRate: processed.buffer.sampleRate,
            bitDepth: 16,
            sizeBytes: processed.sizeBytes,
            waveform: raw.waveform || processed.waveform,
            waveformPeaks: processed.waveformPeaks || raw.waveformPeaks,
            audioBuffer: processed.buffer,
            wavBlob: processed.wavBlob,
            wavBase64: raw.wavBase64,
            updatedAt: Date.now(),
            mk2: raw.mk2 ? { ...DEFAULT_MK2_PAD_PARAMS, ...raw.mk2 } : undefined,
            sx: raw.sx,
            // Byte 12 is LO-FI (hardware-validated): keep the flag from older
            // projects, and make sure `reverse` (byte 16) exists even in
            // projects saved before it was introduced.
            og: raw.og
              ? {
                  ...DEFAULT_OG_PAD_PARAMS,
                  ...(raw.og as typeof raw.og & { lofi?: boolean }),
                  reverse: raw.og.reverse ?? false,
                }
              : undefined,
            sp555: raw.sp555
              ? { ...DEFAULT_SP555_PAD_PARAMS, ...raw.sp555 }
              : undefined,
            sp303: raw.sp303
              ? { ...DEFAULT_SP303_PAD_PARAMS, ...raw.sp303 }
              : undefined,
          };
        } catch (err) {
          console.error(`Error restoring pad ${bank}${p}:`, err);
          restoredBanks[bank][p] = null;
        }
      } else if (raw && targetDevice === 'SP-404_MK2' && raw.mk2) {
        // Lazily imported MK2 projects save metadata but intentionally omit
        // the (potentially multi-GB) audio. Restore the pad so names, bus and
        // playback params survive; re-import the source folder to play it.
        restoredBanks[bank][p] = {
          id: `loaded_${bank}_${p}_${Date.now()}`,
          name: raw.name || `Pad ${p}`,
          originalFileName: raw.originalFileName || `${bank}${p}.SMP`,
          duration: raw.duration || 0,
          channels: raw.channels || 2,
          sampleRate: raw.sampleRate || 48000,
          bitDepth: 16,
          sizeBytes: 0,
          waveform: raw.waveform?.length ? raw.waveform : new Array(40).fill(0.08),
          waveformPeaks: raw.waveformPeaks?.length ? raw.waveformPeaks : undefined,
          updatedAt: Date.now(),
          mk2: { ...DEFAULT_MK2_PAD_PARAMS, ...raw.mk2 },
        };
      } else {
        restoredBanks[bank][p] = null;
      }
    }
  }

  return {
    setName: data.setName || 'Live_Set',
    banks: restoredBanks,
    targetDevice,
    mk2BankDefaults: data.mk2BankDefaults,
    sxBankDefaults: data.sxBankDefaults,
    ogBankDefaults: data.ogBankDefaults,
    sp303BankDefaults: data.sp303BankDefaults,
    sp555BankDefaults: data.sp555BankDefaults,
  };
}
