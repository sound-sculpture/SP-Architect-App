/**
 * Host-side chop detection for the MK2 Edit Chop feature.
 *
 * The audio is reduced to a small mono envelope (max absolute value per hop).
 * Auto Assign then proposes marker positions:
 *  - time: equal divisions (2-16);
 *  - level: cuts in the quiet gaps between hits (sensitivity 1-10);
 *  - transient: cuts on attacks (Hard/Mid/Soft).
 *
 * The user can always add/remove/move markers afterwards.
 */

export type ChopAutoMode = 'time' | 'level' | 'transient';
export type TransientSensitivity = 'hard' | 'mid' | 'soft';

export function buildMonoEnvelope(
  channels: Float32Array[],
  hopFrames = 256
): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const frames = channels[0].length;
  const hops = Math.max(1, Math.ceil(frames / hopFrames));
  const out = new Float32Array(hops);
  for (let h = 0; h < hops; h++) {
    const from = h * hopFrames;
    const to = Math.min(frames, from + hopFrames);
    let peak = 0;
    for (const data of channels) {
      for (let i = from; i < to; i++) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
    out[h] = peak;
  }
  return out;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normaliseMarkers(markers: number[], duration: number): number[] {
  const clean = markers
    .filter((v) => Number.isFinite(v))
    .map((v) => clamp(v, 0, duration))
    .sort((a, b) => a - b);
  const out: number[] = [];
  const minGap = Math.min(0.02, duration / 1000);
  for (const value of clean) {
    if (out.length === 0 || value - out[out.length - 1] >= minGap) {
      out.push(value);
    }
  }
  if (out.length === 0 || out[0] > minGap) out.unshift(0);
  else out[0] = 0;
  if (out[out.length - 1] < duration - minGap) out.push(duration);
  else out[out.length - 1] = duration;
  return out.length >= 2 ? out : [0, duration];
}

export function detectChopMarkers(
  envelope: Float32Array,
  duration: number,
  mode: ChopAutoMode,
  value: number | TransientSensitivity
): number[] {
  if (!(duration > 0) || envelope.length === 0) return [0, duration];

  if (mode === 'time') {
    const divisions = clamp(Math.round(Number(value) || 4), 2, 16);
    const markers: number[] = [];
    for (let i = 0; i <= divisions; i++) {
      markers.push((i / divisions) * duration);
    }
    return normaliseMarkers(markers, duration);
  }

  const hopSeconds = duration / envelope.length;
  let peak = 0;
  for (let i = 0; i < envelope.length; i++) peak = Math.max(peak, envelope[i]);
  if (peak <= 0) return [0, duration];

  if (mode === 'level') {
    const sensitivity = clamp(Math.round(Number(value) || 5), 1, 10);
    // Higher sensitivity -> lower gate -> more regions/cuts.
    const threshold = peak * (0.045 - (sensitivity - 1) * 0.0035);
    const minGapHops = Math.max(1, Math.round(0.035 / hopSeconds));
    const markers: number[] = [0];
    let below = 0;
    let started = false;
    for (let i = 0; i < envelope.length; i++) {
      const quiet = envelope[i] <= threshold;
      if (quiet && started) {
        below += 1;
        continue;
      }
      if (!quiet && started && below > 0) {
        if (below >= minGapHops) {
          const startHop = i - below;
          markers.push((startHop + below / 2) * hopSeconds);
        }
        below = 0;
        started = true;
      } else if (!quiet) {
        started = true;
        below = 0;
      }
    }
    // A trailing silence is not a useful cut point.
    markers.push(duration);
    return normaliseMarkers(markers, duration);
  }

  // Transient: positive energy jumps, with a refractory period.
  const factor = value === 'hard' ? 0.38 : value === 'mid' ? 0.22 : 0.1;
  const minGapHops = Math.max(1, Math.round(0.06 / hopSeconds));
  let maxDelta = 0;
  for (let i = 1; i < envelope.length; i++) {
    maxDelta = Math.max(maxDelta, envelope[i] - envelope[i - 1]);
  }
  const deltaThreshold = maxDelta * factor;
  const markers: number[] = [0];
  let lastHop = -minGapHops;
  for (let i = 1; i < envelope.length; i++) {
    const delta = envelope[i] - envelope[i - 1];
    if (
      delta >= deltaThreshold &&
      envelope[i] >= peak * 0.03 &&
      i - lastHop >= minGapHops
    ) {
      markers.push(i * hopSeconds);
      lastHop = i;
    }
  }
  markers.push(duration);
  return normaliseMarkers(markers, duration);
}

/** Convert markers (seconds) into slices, dropping empty tails. */
export function markersToSlices(
  markers: number[],
  duration: number
): Array<{ start: number; end: number }> {
  const clean = normaliseMarkers(markers, duration);
  const slices: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < clean.length - 1; i++) {
    const start = clean[i];
    const end = clean[i + 1];
    if (end - start >= 0.01) slices.push({ start, end });
  }
  return slices;
}
