import React, { useId } from 'react';

interface WaveformProps {
  /** Legacy 40-point preview, all values in 0..1. */
  peaks: number[];
  /** Optional real envelope: 256 interleaved [min,max] pairs in -1..1. */
  peakPairs?: number[];
  isPlaying: boolean;
  progress?: number;
  isLightMode: boolean;
  className?: string;
  gapClassName?: string;
  barClassName?: string;
  playheadClassName?: string;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/**
 * Linear interpolation of the legacy absolute-peak preview. Values are in
 * 0..1; a single point is repeated so the pad never renders blank by mistake.
 */
function resamplePeaks(peaks: number[], minColumns: number): number[] {
  const source = Array.isArray(peaks) ? peaks : [];
  if (source.length === 0) return [];
  if (source.length >= minColumns) return source;
  const out: number[] = [];
  for (let i = 0; i < minColumns; i++) {
    const pos = (i * (source.length - 1)) / (minColumns - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(source.length - 1, lo + 1);
    const t = pos - lo;
    const a = Number(source[lo]) || 0;
    const b = Number(source[hi]) || 0;
    out.push(a + (b - a) * t);
  }
  return out;
}

/**
 * Mirrored waveform used by both the pad cards and the pad detail.
 *
 * When `peakPairs` is available it draws the real min/max envelope as one
 * filled SVG path (256 slices, crisp at any width). Legacy projects only have
 * the 40-point preview, which is interpolated to a smooth silhouette and drawn
 * slightly faded until the background upgrade computes the precise envelope.
 */
export const Waveform: React.FC<WaveformProps> = ({
  peaks,
  peakPairs,
  isPlaying,
  progress = 0,
  isLightMode,
  className = 'h-12',
  playheadClassName = 'w-[2px]',
}) => {
  const gradientId = `wf-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const hasPairs = Array.isArray(peakPairs) && peakPairs.length >= 8;
  /**
   * Legacy projects only carry a 40-point preview. Drawn as-is at pad size it
   * looks like a row of coarse blocks, so the preview is resampled with linear
   * interpolation to at least 96 columns: same silhouette, no visible stepping.
   * The precise envelope replaces it as soon as the background upgrade runs.
   */
  const legacy = hasPairs ? [] : resamplePeaks(peaks, 96);
  const slices = hasPairs ? Math.floor(peakPairs!.length / 2) : Math.max(1, legacy.length);
  const width = slices * 2;
  const parts: string[] = [];

  for (let i = 0; i < slices; i++) {
    let top: number;
    let bottom: number;

    if (hasPairs) {
      let min = Number(peakPairs![i * 2]);
      let max = Number(peakPairs![i * 2 + 1]);
      if (!Number.isFinite(min)) min = 0;
      if (!Number.isFinite(max)) max = 0;
      if (min > max) [min, max] = [max, min];
      min = clamp(min, -1, 1);
      max = clamp(max, -1, 1);
      top = 50 - max * 48;
      bottom = 50 - min * 48;
    } else {
      const amp = clamp(Number(legacy[i]) || 0, 0, 1);
      top = 50 - amp * 48;
      bottom = 50 + amp * 48;
    }

    // Keep silence visible as a hairline instead of a gap.
    if (bottom - top < 1.5) {
      top = 50 - 0.75;
      bottom = 50 + 0.75;
    }

    const x = i * 2;
    parts.push(`M${x} ${top.toFixed(2)}H${x + 2}V${bottom.toFixed(2)}H${x}Z`);
  }

  const idleColor = isLightMode
    ? 'fill-zinc-500/80 group-hover:fill-amber-500/90'
    : 'fill-neutral-400/75 group-hover:fill-amber-500/90';

  return (
    <div className={`relative w-full overflow-hidden ${className}`}>
      <div
        className={`absolute left-0 right-0 top-1/2 h-px pointer-events-none ${
          isLightMode ? 'bg-zinc-400/50' : 'bg-white/10'
        }`}
      />
      <svg
        className="absolute inset-0 w-full h-full"
        viewBox={`0 0 ${width} 100`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {isPlaying && (
          <defs>
            <linearGradient id={gradientId} x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#d97706" />
              <stop offset="50%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#fde68a" />
            </linearGradient>
          </defs>
        )}
        <path
          d={parts.join('')}
          className={
            isPlaying
              ? undefined
              : `${idleColor}${hasPairs ? '' : ' opacity-70'}`
          }
          fill={isPlaying ? `url(#${gradientId})` : undefined}
          style={
            isPlaying
              ? { filter: 'drop-shadow(0 0 3px rgba(245,158,11,0.55))' }
              : undefined
          }
        />
      </svg>
      {isPlaying && (
        <div
          className={`absolute top-0 bottom-0 bg-white shadow-[0_0_4px_#fff] pointer-events-none ${playheadClassName}`}
          style={{ left: `${Math.min(100, Math.max(0, progress * 100))}%` }}
        />
      )}
    </div>
  );
};
