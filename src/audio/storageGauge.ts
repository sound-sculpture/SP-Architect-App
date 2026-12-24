/**
 * Storage / Memory Gauge utility for Roland / Boss SP series samplers.
 * Calculates estimated audio footprint based on target device sample rate and 16-bit PCM.
 */

import { DeviceProfile, ProjectBanks } from '../types/sp404';

export interface StorageGaugeInfo {
  totalBytes: number;
  totalMB: number;
  maxMB: number;
  percent: number;
  clampedPercent: number;
  totalDurationSec: number;
  sampleCount: number;
  isWarning: boolean; // >= 80%
  isExceeded: boolean; // > 100%
  displayText: string; // e.g. "Used: 10.5 MB / 1 GB (1.0%)"
  statusColor: 'normal' | 'warning' | 'danger';
}

/**
 * Calculates raw PCM audio size in bytes for a given duration, channels, and sample rate.
 * Standard WAV adds a 44-byte RIFF header per file.
 */
export function calculateSampleSizeBytes(
  durationSec: number,
  channels: number = 2,
  sampleRate: number = 44100,
  bitDepth: number = 16
): number {
  if (durationSec <= 0) return 0;
  const ch = channels > 0 ? channels : 2;
  const bytesPerSample = bitDepth / 8; // 2 bytes for 16-bit
  const dataBytes = Math.round(durationSec * sampleRate * ch * bytesPerSample);
  return dataBytes + 44; // 44 bytes RIFF WAV header
}

/**
 * Calculates total memory usage for loaded samples across all active banks of the target device.
 */
/**
 * Final on-card size of one pad, by module format:
 * - OG / SP-555: RDAC L/R files, 1 byte/sample, silence-padded to 16 KB blocks.
 * - SP-303: RDAC 0.75 byte/sample, framed in 512-byte pages (504 audio bytes).
 * - SP-404MK2: RFWV `.SMP`, big-endian 16-bit PCM + 512-byte header.
 * - SP-404SX/A: WAV 16-bit PCM + 44-byte header.
 */
function estimateCardSampleBytes(
  sample: { duration: number; channels?: number },
  profile: DeviceProfile
): number {
  const frames = Math.max(0, Math.round(sample.duration * profile.sampleRate));
  if (frames <= 0) return 0;
  const channels = Math.max(1, sample.channels || 2);
  if (profile.id === 'SP-404_OG' || profile.id === 'SP-555') {
    // RDAC unit-8: 16 samples -> 16 bytes (1 byte/sample), silence-padded to
    // whole 16 384-sample allocations, per channel.
    const rounded = Math.ceil(frames / 16) * 16;
    const perChannel = Math.ceil(rounded / 16384) * 16384;
    // The OG stores mono samples in both L and R files; the 555 only writes R
    // for stereo. Add 5% for file headers/page overhead: a real 140 MB card
    // measured 133 MB with the raw estimate.
    const files = profile.id === 'SP-404_OG' ? 2 : channels;
    return Math.round(perChannel * files * 1.05);
  }
  if (profile.id === 'SP-303') {
    const encoded = Math.ceil(frames / 16) * 16 * 0.75;
    const framed = Math.ceil(encoded / 504) * 512;
    return Math.round(framed) * channels;
  }
  if (profile.id === 'SP-404_MK2') {
    return frames * channels * 2 + 512;
  }
  return frames * channels * 2 + 44;
}

export function calculateDeviceStorageInfo(
  banks: ProjectBanks,
  profile: DeviceProfile,
  options?: { cardAware?: boolean }
): StorageGaugeInfo {
  let totalBytes = 0;
  let totalDurationSec = 0;
  let sampleCount = 0;

  for (const bankId of profile.banks) {
    const bankPads = banks[bankId];
    if (!bankPads) continue;

    for (let p = 1; p <= profile.padCount; p++) {
      const sample = bankPads[p];
      if (sample && sample.duration > 0) {
        sampleCount++;
        totalDurationSec += sample.duration;
        totalBytes += options?.cardAware
          ? estimateCardSampleBytes(sample, profile)
          : calculateSampleSizeBytes(
              sample.duration,
              sample.channels || 2,
              profile.sampleRate,
              profile.bitDepth || 16
            );
      }
    }
  }

  // 1 MB = 1024 * 1024 bytes (Binary MB matching 1024 MB = 1 GB)
  const totalMB = totalBytes / (1024 * 1024);
  const maxMB = profile.maxStorageMB || 1024;
  // Keep a 3% reserve so an export never fills the card to the last byte.
  const usableMB = maxMB * 0.97;
  const percent = usableMB > 0 ? (totalMB / usableMB) * 100 : 0;
  const clampedPercent = Math.min(100, Math.max(0, percent));

  const isExceeded = percent > 100;
  const isWarning = percent >= 80 && !isExceeded;

  let statusColor: 'normal' | 'warning' | 'danger' = 'normal';
  if (isExceeded) {
    statusColor = 'danger';
  } else if (isWarning) {
    statusColor = 'warning';
  }

  // Format Y: Max capacity
  const maxFormatted = maxMB >= 1024 ? `${maxMB / 1024} GB` : `${maxMB} MB`;

  // Format X: Used capacity
  let usedFormatted = '';
  if (totalMB >= 1024) {
    usedFormatted = `${(totalMB / 1024).toFixed(2)} GB`;
  } else if (totalMB === 0) {
    usedFormatted = '0 MB';
  } else if (totalMB < 0.1) {
    usedFormatted = `${totalMB.toFixed(2)} MB`;
  } else {
    usedFormatted = `${totalMB.toFixed(1)} MB`;
  }

  // Format Z: Percentage
  let percentFormatted = '';
  if (percent === 0) {
    percentFormatted = '0%';
  } else if (percent < 0.1) {
    percentFormatted = '<0.1%';
  } else if (percent < 10) {
    percentFormatted = `${percent.toFixed(1)}%`;
  } else {
    percentFormatted = `${Math.round(percent)}%`;
  }

  // Standard requested format: "Used: X MB / Y GB (Z%)"
  const displayText = `Used: ${usedFormatted} / ${maxFormatted} (${percentFormatted})`;

  return {
    totalBytes,
    totalMB,
    maxMB,
    percent,
    clampedPercent,
    totalDurationSec,
    sampleCount,
    isWarning,
    isExceeded,
    displayText,
    statusColor,
  };
}
