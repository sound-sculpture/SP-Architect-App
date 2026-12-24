/**
 * Web Audio Engine for Roland SP-404 OG.
 * Provides guaranteed resilient playback across Chrome, Safari, iOS & Android.
 * Automatically handles sample-rate translation, user-gesture unlock, and playback stopping.
 */

import { decodeAiff, isAiff } from './aiff';
import { audioBufferToWavBlob, base64ToBlob } from './wavEncoder';
import { isIOSHost, isIOSPhoneHost } from './platform';
import { blobToBase64, nativeAudio } from './nativeAudio';

export type PlayableAudio =
  | AudioBuffer
  | Blob
  | { audioBuffer?: AudioBuffer; wavBlob?: Blob; wavBase64?: string };

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private activeSources: Map<string, AudioBufferSourceNode> = new Map();
  /** WebAudio voice clocks, used to read the real playhead position. */
  private voiceClocks: Map<
    string,
    { startedAt: number; offset: number; rate: number; duration: number; loop: boolean; loopStart: number }
  > = new Map();
  // One gain per Web Audio voice, used for a short release on stop: cutting a
  // source dead in the middle of a sample clicks (audible when a pad is
  // retriggered quickly, as in a dense pattern).
  private voiceGains: Map<string, GainNode> = new Map();
  private voicePanners: Map<string, StereoPannerNode> = new Map();
  private activeAudios: Map<string, HTMLAudioElement> = new Map();
  /** iPhone: surfaces silent playback failures to the UI. */
  private errorReporter: ((message: string) => void) | null = null;
  /** Native bridge calls are async: keep stop/play strictly ordered. */
  private nativeQueue: Promise<void> = Promise.resolve();
  private activeUrls: Map<string, string> = new Map();
  private volume: number = 0.85;
  /** iOS-native playback: staged file per pad key (populated by the app). */
  private nativePaths: Map<string, { size: number; path: string; duration: number }> = new Map();
  /** iOS: HTMLAudio needs a Blob; keep one per decoded buffer (WeakMap = GC). */
  private wavBlobCache = new WeakMap<AudioBuffer, Blob>();
  private nativeTimers: Map<string, number> = new Map();
  /** `''` = OS default. Applied to the AudioContext and every HTMLAudioElement. */
  private outputDeviceId: string = '';

  /**
   * Route playback to one OS output device (Chromium `setSinkId`). Windows
   * switches its default output to the MK2 as soon as it is plugged in; this
   * keeps the app on the speakers the user picked.
   */
  public async setOutputDevice(deviceId: string): Promise<boolean> {
    this.outputDeviceId = deviceId || '';
    let ok = true;
    const ctx = this.getAudioContext() as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (typeof ctx.setSinkId === 'function') {
      try {
        await ctx.setSinkId(this.outputDeviceId);
      } catch {
        ok = false;
      }
    } else {
      ok = false;
    }
    this.activeAudios.forEach((audio) => this.applySink(audio));
    return ok;
  }

  /** True when the iPad native engine is in charge (Capacitor build). */
  public usesNativeAudio(): boolean {
    return nativeAudio() !== null;
  }

  public getOutputDevice(): string {
    return this.outputDeviceId;
  }

  private applySink(audio: HTMLAudioElement): void {
    const element = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (!this.outputDeviceId || typeof element.setSinkId !== 'function') return;
    void element.setSinkId(this.outputDeviceId).catch(() => {
      /* device gone: keep playing on the default output */
    });
  }

  public setErrorReporter(reporter: ((message: string) => void) | null): void {
    this.errorReporter = reporter;
  }

  /** Debug hook (iOS): surface a stop that happens right after a play. */
  public reportStopEarly(message: string): void {
    this.report(message);
  }

  private enqueueNative(task: () => Promise<unknown>): void {
    this.nativeQueue = this.nativeQueue
      .then(() => task())
      .then(() => undefined)
      .catch(() => undefined);
  }

  private report(message: string): void {
    try {
      this.errorReporter?.(message);
    } catch {
      /* ignore */
    }
  }

  public getAudioContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      // iOS/iPadOS mutes Web Audio when the side switch is on "silent".
      // Safari exposes an audio session category; 'playback' makes the app
      // behave like a music player (sound even with the switch silenced).
      // Ignored on every other platform.
      const nav = navigator as Navigator & { audioSession?: { type?: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        try {
          nav.audioSession.type = 'playback';
        } catch {
          /* older Safari: keep the default session */
        }
      }
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      // Soft limiter between the master gain and the speakers: a full pattern
      // can start a dozen pads on the same tick and used to clip, which is
      // heard as crackle.
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.setValueAtTime(-6, this.ctx.currentTime);
      this.limiter.knee.setValueAtTime(0, this.ctx.currentTime);
      this.limiter.ratio.setValueAtTime(20, this.ctx.currentTime);
      this.limiter.attack.setValueAtTime(0.003, this.ctx.currentTime);
      this.limiter.release.setValueAtTime(0.25, this.ctx.currentTime);
      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    return this.ctx;
  }

  /**
   * Unlock audio engine on user gesture
   */
  public async unlock(): Promise<void> {
    const ctx = this.getAudioContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Ignore
      }
    }
  }

  public setVolume(val: number): void {
    this.volume = Math.max(0, Math.min(1, val));

    // Update Web Audio Gain Node
    if (this.ctx && this.masterGain) {
      try {
        this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
        this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      } catch {
        this.masterGain.gain.value = this.volume;
      }
    }

    // Update all active HTMLAudio instances
    this.activeAudios.forEach((audio) => {
      try {
        audio.volume = this.volume;
      } catch {
        // Ignore
      }
    });
  }

  public getVolume(): number {
    return this.volume;
  }

  /**
   * Resamples and converts any input audio to 16-bit linear PCM at target sample rate
   */
  public async processAudioFile(
    data: File | Blob | ArrayBuffer,
    targetSampleRate: number = 44100
  ): Promise<{
    buffer: AudioBuffer;
    wavBlob: Blob;
    duration: number;
    channels: 1 | 2;
    waveform: number[];
    /** Interleaved [min,max] pairs, 256 slices, used by the detailed waveform. */
    waveformPeaks: number[];
    sizeBytes: number;
  }> {
    await this.unlock();
    const ctx = this.getAudioContext();

    let arrayBuffer: ArrayBuffer;
    if (data instanceof ArrayBuffer) {
      arrayBuffer = data;
    } else {
      arrayBuffer = await data.arrayBuffer();
    }

    // decodeAudioData consumes arrayBuffer, so we clone it
    const bufferCopy = arrayBuffer.slice(0);
    let decodedBuffer: AudioBuffer;
    try {
      decodedBuffer = await ctx.decodeAudioData(bufferCopy);
    } catch (err) {
      // Chromium cannot decode AIFF, but the pickers advertise it. Decode the
      // container ourselves rather than failing on a format we claim to accept.
      if (!isAiff(new Uint8Array(arrayBuffer))) throw err;
      const aiff = decodeAiff(new Uint8Array(arrayBuffer));
      const frames = Math.max(1, aiff.frames);
      decodedBuffer = ctx.createBuffer(aiff.channels, frames, aiff.sampleRate);
      for (let c = 0; c < aiff.channels; c++) {
        decodedBuffer.getChannelData(c).set(aiff.channelData[c]);
      }
    }

    const channels = Math.min(2, Math.max(1, decodedBuffer.numberOfChannels)) as 1 | 2;

    let resampledBuffer: AudioBuffer;

    if (decodedBuffer.sampleRate === targetSampleRate) {
      resampledBuffer = decodedBuffer;
    } else {
      try {
        // High quality resampling via OfflineAudioContext
        const targetLength = Math.ceil(decodedBuffer.duration * targetSampleRate);
        const offlineCtx = new OfflineAudioContext(channels, targetLength, targetSampleRate);

        const source = offlineCtx.createBufferSource();
        source.buffer = decodedBuffer;
        source.connect(offlineCtx.destination);
        source.start(0);

        resampledBuffer = await offlineCtx.startRendering();
      } catch (err) {
        console.warn(`OfflineAudioContext resampling to ${targetSampleRate}Hz failed, using interpolation:`, err);
        resampledBuffer = this.resampleBufferLinear(decodedBuffer, targetSampleRate);
      }
    }

    // Legacy 40-point preview (kept so older projects and compact views work)
    const waveform = this.extractWaveform(resampledBuffer, 40);
    // Real min/max envelope for the pad and the detail view.
    const waveformPeaks = this.extractWaveformPeaks(resampledBuffer);

    // Convert to standard 16-bit PCM WAV Blob
    const wavBlob = audioBufferToWavBlob(resampledBuffer);

    return {
      buffer: resampledBuffer,
      wavBlob,
      duration: resampledBuffer.duration,
      channels,
      waveform,
      waveformPeaks,
      sizeBytes: wavBlob.size,
    };
  }

  private resampleBufferLinear(buffer: AudioBuffer, targetRate: number): AudioBuffer {
    const numChannels = buffer.numberOfChannels;
    const oldRate = buffer.sampleRate;
    const oldLength = buffer.length;
    const newLength = Math.ceil((oldLength * targetRate) / oldRate);

    const ctx = this.getAudioContext();
    const newBuffer = ctx.createBuffer(numChannels, newLength, targetRate);

    for (let c = 0; c < numChannels; c++) {
      const srcData = buffer.getChannelData(c);
      const dstData = newBuffer.getChannelData(c);
      const ratio = (oldLength - 1) / (newLength - 1 || 1);

      for (let i = 0; i < newLength; i++) {
        const srcPos = i * ratio;
        const index = Math.floor(srcPos);
        const frac = srcPos - index;
        const s0 = srcData[index] || 0;
        const s1 = srcData[Math.min(index + 1, oldLength - 1)] || 0;
        dstData[i] = s0 + frac * (s1 - s0);
      }
    }

    return newBuffer;
  }


  /**
   * Generates peak levels for waveform display
   */
  public extractWaveform(buffer: AudioBuffer, numPoints = 40): number[] {
    const rawLeft = buffer.getChannelData(0);
    const hasRight = buffer.numberOfChannels > 1;
    const rawRight = hasRight ? buffer.getChannelData(1) : null;
    const totalSamples = buffer.length;
    const blockSize = Math.floor(totalSamples / numPoints);
    const peaks: number[] = [];

    if (blockSize <= 0) {
      return new Array(numPoints).fill(0.1);
    }

    let globalMax = 0;
    for (let i = 0; i < numPoints; i++) {
      const start = i * blockSize;
      const end = Math.min(start + blockSize, totalSamples);
      let peak = 0;

      for (let j = start; j < end; j += Math.max(1, Math.floor(blockSize / 20))) {
        const valL = Math.abs(rawLeft[j]);
        const val = rawRight ? Math.max(valL, Math.abs(rawRight[j])) : valL;
        if (val > peak) peak = val;
      }
      peaks.push(peak);
      if (peak > globalMax) globalMax = peak;
    }

    const normFactor = globalMax > 0.001 ? 0.9 / globalMax : 1;
    return peaks.map((p) => Math.max(0.08, Math.min(1, p * normFactor)));
  }

  /**
   * Real min/max envelope: 256 slices, each stored as a [min,max] pair
   * (512 values, normalised to -0.95..0.95). The whole file is scanned with a
   * bounded stride so a 20-minute import stays fast while transients survive.
   */
  public extractWaveformPeaks(buffer: AudioBuffer, slices = 1024): number[] {
    const left = buffer.getChannelData(0);
    const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const totalSamples = buffer.length;
    const count = Math.max(1, Math.floor(slices));
    const out = new Array<number>(count * 2);
    if (totalSamples <= 0) {
      out.fill(0);
      return out;
    }

    // Cap the work per channel at ~4 million samples regardless of duration.
    const stride = Math.max(1, Math.floor(totalSamples / 4_000_000));
    let globalMax = 0;
    const mins = new Float32Array(count);
    const maxs = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * totalSamples) / count);
      const end = Math.min(
        totalSamples,
        Math.max(start + 1, Math.floor(((i + 1) * totalSamples) / count))
      );
      let min = 1;
      let max = -1;
      for (let j = start; j < end; j += stride) {
        const l = left[j];
        const v = right ? (Math.abs(l) >= Math.abs(right[j]) ? l : right[j]) : l;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (min > max) {
        min = 0;
        max = 0;
      }
      mins[i] = min;
      maxs[i] = max;
      const amp = Math.max(Math.abs(min), Math.abs(max));
      if (amp > globalMax) globalMax = amp;
    }

    const scale = globalMax > 0.001 ? 0.95 / globalMax : 0;
    for (let i = 0; i < count; i++) {
      out[i * 2] = mins[i] * scale;
      out[i * 2 + 1] = maxs[i] * scale;
    }
    return out;
  }

  /**
   * Play any audio sample (Buffer, Blob, or Sample Object) with 100% reliability.
   * volumeScale multiplies the master volume for this playback only (e.g. MIDI velocity).
   */
  /**
   * Copy one WAV payload to the app sandbox for the native engine. Called by
   * the background pre-decode: the file is then streamed, not decoded again.
   * No-op outside the iPad app.
   */
  /** Same as stageNative, from a decoded buffer (MK2 .SMP, SP-555 .SPD). */
  private wavBlobFor(buffer: AudioBuffer): Blob {
    let blob = this.wavBlobCache.get(buffer);
    if (!blob) {
      blob = audioBufferToWavBlob(buffer);
      this.wavBlobCache.set(buffer, blob);
    }
    return blob;
  }

  public async stageNativeBuffer(id: string, buffer: AudioBuffer): Promise<boolean> {
    if (!nativeAudio()) return false;
    // Beyond ~32 MB of WAV the base64 transfer costs more than it saves.
    const bytes = buffer.length * buffer.numberOfChannels * 2;
    if (bytes > 32 * 1024 * 1024) return false;
    const wav = audioBufferToWavBlob(buffer);
    return this.stageNative(id, wav, buffer.duration);
  }

  /** True when the staged file matches the audio the engine is about to play. */
  /** Drop the staged file for a slot (reversed/ping-pong previews). */
  public dropNativeStage(id: string): void {
    this.nativePaths.delete(id);
  }

  public hasNativeStage(id: string, sourceData: unknown): boolean {
    const staged = this.nativePaths.get(id);
    return !!staged && staged.size === blobSizeOf(sourceData);
  }

  /**
   * iPhone/iPad: make sure the native player has this pad, using the exact
   * same source play() will use. Returns false when the pad is too large or
   * the plugin is absent (the WebView path then stays in charge).
   */
  public async ensureNativeStage(
    id: string,
    sourceData: { wavBlob?: Blob; wavBase64?: string; audioBuffer?: AudioBuffer },
    duration: number
  ): Promise<boolean> {
    if (!nativeAudio()) return false;
    if (this.hasNativeStage(id, sourceData)) return true;
    try {
      if (sourceData.wavBlob) return await this.stageNative(id, sourceData.wavBlob, duration);
      if (sourceData.audioBuffer) return await this.stageNativeBuffer(id, sourceData.audioBuffer);
      if (sourceData.wavBase64) {
        const blob = base64ToBlob(sourceData.wavBase64);
        return await this.stageNative(id, blob, duration);
      }
    } catch {
      return false;
    }
    return false;
  }

  public async stageNative(id: string, blob: Blob, duration: number): Promise<boolean> {
    const native = nativeAudio();
    if (!native) return false;
    try {
      const base64 = await blobToBase64(blob);
      const res = await native.stage({ id: `${id}-${blob.size}`, base64 });
      if (!res?.path) return false;
      this.nativePaths.set(id, { size: blob.size, path: res.path, duration });
      return true;
    } catch {
      return false;
    }
  }

  public play(
    id: string,
    sourceData: PlayableAudio,
    loop = false,
    onEnded?: () => void,
    volumeScale = 1,
    preferWebAudio = false,
    playbackRate = 1,
    pan = 0,
    offsetSeconds = 0,
    loopStartSeconds = 0
  ): () => void {
    // Stop any existing playback on this slot
    this.stop(id);

    // iPad: stream the staged file when the pre-decode prepared one. The
    // Web Audio path below stays in charge everywhere else.
    const native = nativeAudio();
    if (native && !preferWebAudio) {
      const staged = this.nativePaths.get(id);
      if (staged && staged.size === blobSizeOf(sourceData)) {
        this.enqueueNative(() =>
          native
            .play({
              id,
              path: staged.path,
              gain: volumeScale,
              rate: playbackRate,
              pan,
              loop,
              start: offsetSeconds,
            })
            .catch(() => {
              // The native engine can refuse right after iOS resumes the app:
              // replay through the media element so the pad is never silent.
              if (isIOSHost()) {
                this.report('Native play refused — falling back');
                void Promise.resolve().then(() =>
                  this.play(id, sourceData, loop, onEnded, volumeScale, false, playbackRate, pan, offsetSeconds, loopStartSeconds)
                );
              }
            })
        );
        if (!loop && onEnded) {
          const remaining = Math.max(0, staged.duration - offsetSeconds);
          const ms = Math.max(80, (remaining / Math.max(0.25, playbackRate)) * 1000);
          const timer = window.setTimeout(() => {
            this.nativeTimers.delete(id);
            onEnded();
          }, ms);
          this.nativeTimers.set(id, timer);
        }
        return () => this.stop(id);
      }
    }

    // Low-latency path: start an AudioBufferSourceNode directly. MIDI chords
    // and linked pads then start on the same audio clock instead of waiting
    // for several HTMLAudio elements to initialise independently.
    if (preferWebAudio) {
      const buffer =
        sourceData instanceof AudioBuffer
          ? sourceData
          : !(sourceData instanceof Blob) && typeof sourceData === 'object' && sourceData !== null
          ? sourceData.audioBuffer ?? null
          : null;
      if (buffer) {
        return this.playViaWebAudio(id, buffer, loop, onEnded, volumeScale, playbackRate, pan, offsetSeconds, loopStartSeconds);
      }
    }

    // 1. Resolve WAV Blob
    let blob: Blob | null = null;

    // iOS: Web Audio goes silent after a screen lock (the context survives but
    // stops rendering), while the media element keeps working. Pads that only
    // have a decoded buffer are therefore played through HTMLAudio, from a
    // cached WAV blob.
    if (isIOSHost() && !preferWebAudio) {
      const buffer =
        sourceData instanceof AudioBuffer
          ? sourceData
          : typeof sourceData === 'object' && sourceData !== null
          ? (sourceData as { audioBuffer?: AudioBuffer }).audioBuffer ?? null
          : null;
      const hasBlobSource =
        sourceData instanceof Blob ||
        (typeof sourceData === 'object' &&
          sourceData !== null &&
          (!!(sourceData as { wavBlob?: Blob }).wavBlob ||
            !!(sourceData as { wavBase64?: string }).wavBase64));
      if (buffer && !hasBlobSource) {
        blob = this.wavBlobFor(buffer);
      }
    }

    if (!blob) {
      if (sourceData instanceof Blob) {
        blob = sourceData;
      } else if (sourceData instanceof AudioBuffer) {
        blob = audioBufferToWavBlob(sourceData);
      } else if (typeof sourceData === 'object' && sourceData !== null) {
        if (sourceData.wavBlob) {
          blob = sourceData.wavBlob;
        } else if (sourceData.wavBase64) {
          blob = base64ToBlob(sourceData.wavBase64);
        } else if (sourceData.audioBuffer) {
          blob = audioBufferToWavBlob(sourceData.audioBuffer);
        }
      }
    }

    // 2. Play via HTML5 Audio (native OS audio pipeline, immune to hardware sample-rate mismatch)
    if (blob) {
      // A Blob sliced out of a .spa/.zip keeps the archive MIME type, and
      // WebKit then refuses it with MEDIA_ERR_SRC_NOT_SUPPORTED (4). Normalise
      // the type: the audio itself is WAV in every iOS path.
      if (!blob.type || !blob.type.startsWith('audio/')) {
        blob = new Blob([blob], { type: 'audio/wav' });
      }
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      this.applySink(audio);
      audio.volume = Math.max(0, Math.min(1, this.volume * volumeScale));
      audio.playbackRate = Math.max(0.25, Math.min(4, playbackRate));
      audio.loop = loop;
      if (offsetSeconds > 0) {
        try { audio.currentTime = offsetSeconds; } catch { /* ignore */ }
      }

      audio.onended = () => {
        if (isIOSHost() && audio.currentTime < 0.15) {
          const d = audio.duration;
          if (!Number.isFinite(d) || d <= 0 || d > 0.5) {
            // Self-heal: rebuild the native engine (and re-activate the audio
            // session) so the next tap is not silent.
            void nativeAudio()?.wake?.({ force: true }).catch(() => {});
          }
        }
        this.activeAudios.delete(id);
        URL.revokeObjectURL(url);
        this.activeUrls.delete(id);
        if (onEnded) onEnded();
      };

      audio.onerror = () => {
        const code = audio.error?.code ?? null;
        const sourceBlob: Blob | null = blob;
        this.activeAudios.delete(id);
        URL.revokeObjectURL(url);
        this.activeUrls.delete(id);
        // Last resort when the media element refuses the file: play the decoded
        // buffer through Web Audio. The pad must never stay silent because the
        // element does not like a WAV variant (24-bit, float, odd header).
        const fallbackBuffer =
          sourceData instanceof AudioBuffer
            ? sourceData
            : typeof sourceData === 'object' && sourceData !== null
            ? (sourceData as { audioBuffer?: AudioBuffer }).audioBuffer ?? null
            : null;
        if (code === 4) {
          void (async () => {
            let buffer = fallbackBuffer;
            if (!buffer && sourceBlob) {
              try {
                const bytes = await sourceBlob.arrayBuffer();
                const ctx = this.getAudioContext();
                buffer = await ctx.decodeAudioData(bytes);
              } catch (err) {
                console.warn('HTMLAudio fallback decode failed:', err);
              }
            }
            if (buffer) {
              this.playViaWebAudio(
                id,
                buffer,
                loop,
                onEnded,
                volumeScale,
                playbackRate,
                pan,
                offsetSeconds,
                loopStartSeconds
              );
              return;
            }
            if (isIOSHost() && sourceBlob) {
              let head = '?';
              try {
                const bytes = new Uint8Array(await sourceBlob.slice(0, 4).arrayBuffer());
                head = Array.from(bytes)
                  .map((b) => b.toString(16).padStart(2, '0'))
                  .join(' ');
              } catch {
                /* ignore */
              }
              this.report(
                `Audio element error (4) · ${(sourceBlob.size / 1048576).toFixed(1)} MB · head ${head} · decode failed`
              );
            } else if (isIOSHost()) {
              this.report('Audio element error (4) · no audio data');
            }
            if (onEnded) onEnded();
          })();
          return;
        }
        if (isIOSHost()) {
          this.report(`Audio element error (${code ?? '?'})`);
        }
        if (onEnded) onEnded();
      };

      this.activeAudios.set(id, audio);
      this.activeUrls.set(id, url);

      const playPromise = audio.play();
      if (playPromise) {
        playPromise.catch((err) => {
          console.warn('HTMLAudio play error:', err);
          if (isIOSPhoneHost()) {
            // The context can still be suspended on the first tap after wake:
            // resume it and try once more before giving up.
            this.report(`Audio play failed (${err?.name ?? 'unknown'}) — retrying`);
            void this.getAudioContext()
              .resume()
              .catch(() => {})
              .then(() => {
                const retry = audio.play();
                if (retry) {
                  retry.catch((again) => {
                    // First tap after restoring a project can still be refused
                    // while the session warms up: one last attempt, then report.
                    window.setTimeout(() => {
                      const last = audio.play();
                      if (last) {
                        last.catch(() =>
                          this.report(`Audio play failed (${again?.name ?? 'unknown'})`)
                        );
                      }
                    }, 300);
                  });
                }
              });
          }
          const possibleBuf =
            sourceData instanceof AudioBuffer
              ? sourceData
              : !(sourceData instanceof Blob) && typeof sourceData === 'object' && sourceData.audioBuffer
              ? sourceData.audioBuffer
              : null;
          if (possibleBuf) {
            this.playViaWebAudio(id, possibleBuf, loop, onEnded, volumeScale, playbackRate, pan);
          }
        });
      }

      return () => this.stop(id);
    }

    // 3. Fallback: if only AudioBuffer available, play via WebAudio
    const directBuf =
      sourceData instanceof AudioBuffer
        ? sourceData
        : !(sourceData instanceof Blob) && typeof sourceData === 'object' && sourceData.audioBuffer
        ? sourceData.audioBuffer
        : null;

    if (directBuf) {
      return this.playViaWebAudio(id, directBuf, loop, onEnded, volumeScale, playbackRate, pan, offsetSeconds, loopStartSeconds);
    }

    if (onEnded) onEnded();
    return () => {};
  }

  private playViaWebAudio(
    id: string,
    buffer: AudioBuffer,
    loop = false,
    onEnded?: () => void,
    volumeScale = 1,
    playbackRate = 1,
    pan = 0,
    offsetSeconds = 0,
    loopStartSeconds = 0
  ): () => void {
    const ctx = this.getAudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    if (loop && loopStartSeconds > 0) {
      // The machine loops from LOOP START, not from the beginning of the file.
      // Without this, a looped pad restarted 512 frames early on every pass.
      source.loopStart = Math.max(0, Math.min(loopStartSeconds, buffer.duration));
      source.loopEnd = buffer.duration;
    }
    const rate = Math.max(0.25, Math.min(4, playbackRate));
    if (rate !== 1) source.playbackRate.setValueAtTime(rate, ctx.currentTime);

    // One panner per voice, even when centred: the follow loop can then move a
    // playing pad's pan without restarting it.
    let output: AudioNode = source;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), ctx.currentTime);
      source.connect(panner);
      output = panner;
      this.voicePanners.set(id, panner);
    }

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(Math.max(0, Math.min(1, volumeScale)), ctx.currentTime);
    output.connect(voiceGain);
    if (this.masterGain) {
      this.masterGain.gain.setValueAtTime(this.volume, ctx.currentTime);
      voiceGain.connect(this.masterGain);
    } else {
      voiceGain.connect(ctx.destination);
    }
    this.voiceGains.set(id, voiceGain);

    source.onended = () => {
      this.activeSources.delete(id);
      this.voiceClocks.delete(id);
      const gain = this.voiceGains.get(id);
      if (gain) {
        try { gain.disconnect(); } catch { /* ignore */ }
        this.voiceGains.delete(id);
      }
      const panner = this.voicePanners.get(id);
      if (panner) {
        try { panner.disconnect(); } catch { /* ignore */ }
        this.voicePanners.delete(id);
      }
      if (onEnded) onEnded();
    };

    this.activeSources.set(id, source);
    try {
      const offset = Math.max(0, Math.min(offsetSeconds, Math.max(0, buffer.duration - 0.001)));
      this.voiceClocks.set(id, {
        startedAt: ctx.currentTime,
        offset,
        rate,
        duration: buffer.duration,
        loop,
        loopStart: loop && loopStartSeconds > 0 ? Math.max(0, Math.min(loopStartSeconds, buffer.duration)) : 0,
      });
      source.start(0, offset);
    } catch {
      // Ignore
    }

    return () => this.stop(id);
  }

  public stop(id: string): void {
    const nativeTimer = this.nativeTimers.get(id);
    if (nativeTimer !== undefined) {
      window.clearTimeout(nativeTimer);
      this.nativeTimers.delete(id);
    }
    const native = nativeAudio();
    if (native) {
      this.enqueueNative(() => native.stop({ id }));
    }

    // Stop HTML Audio
    const audio = this.activeAudios.get(id);
    if (audio) {
      // Manual stop: suppress the old onEnded callback so a retrigger of the
      // same pad cannot mark the new playback as stopped.
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // Ignore
      }
      this.activeAudios.delete(id);
      const url = this.activeUrls.get(id);
      if (url) {
        URL.revokeObjectURL(url);
        this.activeUrls.delete(id);
      }
    }

    // Stop Web Audio: a 6 ms fade avoids the click of cutting a sample mid-air.
    const source = this.activeSources.get(id);
    if (source) {
      source.onended = null;
      const gain = this.voiceGains.get(id);
      const now = this.ctx ? this.ctx.currentTime : 0;
      try {
        if (gain) {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 0.006);
        }
        source.stop(now + 0.008);
      } catch {
        try { source.stop(); } catch { /* ignore */ }
      }
      window.setTimeout(() => {
        try { source.disconnect(); } catch { /* ignore */ }
        if (gain) {
          try { gain.disconnect(); } catch { /* ignore */ }
        }
      }, 40);
      this.activeSources.delete(id);
      this.voiceClocks.delete(id);
      this.voiceGains.delete(id);
      const panner = this.voicePanners.get(id);
      if (panner) {
        try { panner.disconnect(); } catch { /* ignore */ }
        this.voicePanners.delete(id);
      }
    }
  }

  /**
   * Current playback position (seconds) of a voice, or null when nothing is
   * playing under that id. Keeps every playhead (waveform bar, Pad Options,
   * pad cards) on the same clock.
   */
  public getPosition(id: string): number | null {
    const audio = this.activeAudios.get(id);
    if (audio) {
      const current = audio.currentTime;
      return Number.isFinite(current) ? current : null;
    }
    const clock = this.voiceClocks.get(id);
    const ctx = this.ctx;
    if (!clock || !ctx) return null;
    let position = clock.offset + (ctx.currentTime - clock.startedAt) * clock.rate;
    if (clock.loop) {
      const start = clock.loopStart;
      const length = Math.max(0.001, clock.duration - start);
      if (position > start) position = start + ((position - start) % length);
    }
    return Math.max(0, Math.min(position, clock.duration));
  }

  /** Move a playing voice's pan (live follow). */
  public setVoicePan(id: string, pan: number): void {
    const panner = this.voicePanners.get(id);
    if (!panner || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      panner.pan.cancelScheduledValues(now);
      panner.pan.setValueAtTime(panner.pan.value, now);
      panner.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, pan)), now + 0.02);
    } catch {
      /* ignore */
    }
  }

  /** Change a playing voice's speed (live pitch follow). */
  public setVoiceRate(id: string, rate: number): void {
    const source = this.activeSources.get(id);
    if (!source || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const value = Math.max(0.25, Math.min(4, rate));
      source.playbackRate.cancelScheduledValues(now);
      source.playbackRate.setValueAtTime(source.playbackRate.value, now);
      source.playbackRate.linearRampToValueAtTime(value, now + 0.02);
    } catch {
      /* ignore */
    }
  }

  /** Change the gain of a voice that is already playing (live volume follow). */
  public setVoiceGain(id: string, volumeScale: number): void {
    const gain = this.voiceGains.get(id);
    if (!gain || !this.ctx) return;
    const target = Math.max(0, Math.min(1, volumeScale));
    try {
      const now = this.ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(target, now + 0.02);
    } catch {
      /* ignore */
    }
  }

  public isPlaying(id: string): boolean {
    return this.activeAudios.has(id) || this.activeSources.has(id);
  }

  public stopAll(): void {
    // Stop native voices too: previews often use them, and a missing stop
    // here is what made pads overlap in mono mode.
    const native = nativeAudio();
    if (native) this.enqueueNative(() => native.stopAll());
    this.nativeTimers.forEach((timer) => window.clearTimeout(timer));
    this.nativeTimers.clear();

    // Stop all HTML Audio
    this.activeAudios.forEach((audio, id) => {
      audio.onended = null;
      audio.onerror = null;
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // Ignore
      }
      const url = this.activeUrls.get(id);
      if (url) {
        URL.revokeObjectURL(url);
      }
    });
    this.activeAudios.clear();
    this.activeUrls.clear();

    // Stop all Web Audio, with the same short release as stop().
    const now = this.ctx ? this.ctx.currentTime : 0;
    this.activeSources.forEach((source, id) => {
      source.onended = null;
      const gain = this.voiceGains.get(id);
      try {
        if (gain) {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 0.006);
        }
        source.stop(now + 0.008);
      } catch {
        try { source.stop(); } catch { /* ignore */ }
      }
      window.setTimeout(() => {
        try { source.disconnect(); } catch { /* ignore */ }
        if (gain) {
          try { gain.disconnect(); } catch { /* ignore */ }
        }
      }, 40);
    });
    this.activeSources.clear();
    this.voiceGains.clear();
  }
}

export const audioEngine = new AudioEngine();


/** Size of the payload a PlayableAudio would produce, to match a staged file. */
function blobSizeOf(sourceData: unknown): number {
  if (sourceData instanceof Blob) return sourceData.size;
  if (typeof sourceData === 'object' && sourceData !== null) {
    const sample = sourceData as {
      wavBlob?: Blob;
      wavBase64?: string;
      audioBuffer?: AudioBuffer;
    };
    if (sample.wavBlob) return sample.wavBlob.size;
    if (sample.wavBase64) {
      const b64 = sample.wavBase64;
      const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
      return Math.floor((b64.length * 3) / 4) - padding;
    }
    // MK2/555 pads are staged from the decoded buffer: 16-bit WAV + header.
    if (sample.audioBuffer) {
      return sample.audioBuffer.length * sample.audioBuffer.numberOfChannels * 2 + 44;
    }
  }
  return -1;
}
