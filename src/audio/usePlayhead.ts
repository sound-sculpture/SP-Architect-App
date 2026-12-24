import { useEffect, useState } from 'react';
import { audioEngine } from './audioEngine';

/**
 * Playhead progress (0..1) for a playing pad.
 *
 * `precise` reads the audio engine's real position, which keeps the waveform
 * bar and Pad Options in sync even when the dialog opens mid-playback. Without
 * it (iPad/desktop), the previous elapsed-time estimate is kept untouched.
 */
export function usePlayhead(
  key: string | null,
  isPlaying: boolean,
  duration: number,
  retrigger: number,
  precise = true
): number {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!isPlaying || !key || duration <= 0) {
      setProgress(0);
      return;
    }
    const startedAt = Date.now();
    const read = () => {
      let position: number | null = null;
      if (precise) {
        try {
          position = audioEngine.getPosition(key);
        } catch {
          position = null;
        }
      }
      const seconds = position ?? (Date.now() - startedAt) / 1000;
      setProgress(Math.min(1, seconds / duration));
    };
    read();
    const id = setInterval(read, 80);
    return () => clearInterval(id);
  }, [key, isPlaying, duration, retrigger, precise]);

  return progress;
}
