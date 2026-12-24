/**
 * Built-in Synthesizer for SP-404 Demo Kit.
 * Generates 12 authentic lofi/hip-hop drum machine and sample elements
 * encoded in real 44.1kHz 16-bit PCM WAV.
 */

import { audioEngine } from './audioEngine';
import { audioBufferToWavBlob, blobToBase64 } from './wavEncoder';
import { PadSample } from '../types/sp404';

interface DemoSoundSpec {
  name: string;
  generate: (ctx: OfflineAudioContext) => void;
  duration: number;
}

const DEMO_SOUNDS: DemoSoundSpec[] = [
  // 1: Boomy 808 Kick
  {
    name: 'BOOM_KICK_01.wav',
    duration: 0.6,
    generate: (ctx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, 0);
      osc.frequency.exponentialRampToValueAtTime(38, 0.25);

      gain.gain.setValueAtTime(1.0, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.6);
    },
  },
  // 2: Crunchy SP Snare
  {
    name: 'CRUNCH_SNARE_02.wav',
    duration: 0.35,
    generate: (ctx) => {
      // Noise component
      const bufferSize = ctx.sampleRate * 0.35;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }
      const whiteNoise = ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(1000, 0);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.8, 0);
      noiseGain.gain.exponentialRampToValueAtTime(0.01, 0.3);

      whiteNoise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(ctx.destination);
      whiteNoise.start(0);

      // Tonal body
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, 0);
      osc.frequency.exponentialRampToValueAtTime(90, 0.1);
      oscGain.gain.setValueAtTime(0.7, 0);
      oscGain.gain.exponentialRampToValueAtTime(0.01, 0.15);
      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.35);
    },
  },
  // 3: Crisp Rimshot
  {
    name: 'WOOD_RIM_03.wav',
    duration: 0.18,
    generate: (ctx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(640, 0);
      osc.frequency.exponentialRampToValueAtTime(280, 0.05);

      gain.gain.setValueAtTime(0.9, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.15);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.18);
    },
  },
  // 4: Tight Closed Hat
  {
    name: 'TIGHT_HAT_04.wav',
    duration: 0.12,
    generate: (ctx) => {
      const bufferSize = ctx.sampleRate * 0.12;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }
      const whiteNoise = ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(7500, 0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.7, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.09);

      whiteNoise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      whiteNoise.start(0);
    },
  },
  // 5: Sizzling Open Hat
  {
    name: 'SIZZLE_OPENHAT_05.wav',
    duration: 0.5,
    generate: (ctx) => {
      const bufferSize = ctx.sampleRate * 0.5;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = Math.random() * 2 - 1;
      }
      const whiteNoise = ctx.createBufferSource();
      whiteNoise.buffer = noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(6500, 0);
      filter.Q.value = 2.0;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.65, 0);
      gain.gain.exponentialRampToValueAtTime(0.005, 0.45);

      whiteNoise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      whiteNoise.start(0);
    },
  },
  // 6: Analog Hand Clap
  {
    name: 'VINTAGE_CLAP_06.wav',
    duration: 0.35,
    generate: (ctx) => {
      const times = [0, 0.015, 0.03, 0.045];
      times.forEach((t) => {
        const bufferSize = ctx.sampleRate * 0.1;
        const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) output[i] = Math.random() * 2 - 1;
        const noise = ctx.createBufferSource();
        noise.buffer = noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1200, t);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.6, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.08);
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(t);
      });
    },
  },
  // 7: 808 Low Tom
  {
    name: 'LOW_TOM_07.wav',
    duration: 0.45,
    generate: (ctx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, 0);
      osc.frequency.exponentialRampToValueAtTime(65, 0.3);
      gain.gain.setValueAtTime(0.85, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.45);
    },
  },
  // 8: Metallic Cowbell (808 style)
  {
    name: 'DISCO_BELL_08.wav',
    duration: 0.35,
    generate: (ctx) => {
      const f1 = 540;
      const f2 = 800;
      [f1, f2].forEach((freq) => {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, 0);
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(800, 0);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.5, 0);
        gain.gain.exponentialRampToValueAtTime(0.001, 0.32);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        osc.start(0);
        osc.stop(0.35);
      });
    },
  },
  // 9: Lofi Rhodes Chord (Minor 9)
  {
    name: 'RHODES_CHORD_09.wav',
    duration: 0.9,
    generate: (ctx) => {
      // D minor 9 (D3, F3, A3, C4, E4)
      const freqs = [146.83, 174.61, 220.0, 261.63, 329.63];
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, 0);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.18, 0);
        gain.gain.exponentialRampToValueAtTime(0.001, 0.85);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(0);
        osc.stop(0.9);
      });
    },
  },
  // 10: Sub Synth Bass
  {
    name: 'SUB_BASS_10.wav',
    duration: 0.8,
    generate: (ctx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(55, 0); // A1 note
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(280, 0);
      filter.frequency.exponentialRampToValueAtTime(90, 0.7);
      gain.gain.setValueAtTime(0.8, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.75);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.8);
    },
  },
  // 11: Vinyl Scratch & Stab
  {
    name: 'VINYL_STAB_11.wav',
    duration: 0.4,
    generate: (ctx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, 0);
      osc.frequency.linearRampToValueAtTime(520, 0.15);
      osc.frequency.exponentialRampToValueAtTime(120, 0.35);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.7, 0);
      gain.gain.exponentialRampToValueAtTime(0.001, 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(0);
      osc.stop(0.4);
    },
  },
  // 12: SP Lo-Fi FX Sweep
  {
    name: 'LOFI_SWEEP_12.wav',
    duration: 0.7,
    generate: (ctx) => {
      const bufferSize = Math.floor(ctx.sampleRate * 0.7);
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) output[i] = (Math.random() * 2 - 1) * 0.8;
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 5;
      filter.frequency.setValueAtTime(300, 0);
      filter.frequency.exponentialRampToValueAtTime(2500, 0.65);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.7, 0);
      gain.gain.exponentialRampToValueAtTime(0.01, 0.68);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(0);
    },
  },
];

export async function generateDemoSound(index: number, targetSampleRate = 44100): Promise<PadSample> {
  const spec = DEMO_SOUNDS[(index - 1) % DEMO_SOUNDS.length];
  const numChannels = 1; // Mono standard
  const length = Math.ceil(spec.duration * targetSampleRate);

  let renderedBuffer: AudioBuffer;
  try {
    const offlineCtx = new OfflineAudioContext(numChannels, length, targetSampleRate);
    spec.generate(offlineCtx);
    renderedBuffer = await offlineCtx.startRendering();
  } catch {
    // Fallback via 44100 then resample
    const offlineCtx = new OfflineAudioContext(numChannels, Math.ceil(spec.duration * 44100), 44100);
    spec.generate(offlineCtx);
    const standardBuf = await offlineCtx.startRendering();
    renderedBuffer = (await audioEngine.processAudioFile(audioBufferToWavBlob(standardBuf), targetSampleRate)).buffer;
  }

  const wavBlob = audioBufferToWavBlob(renderedBuffer);
  const base64 = await blobToBase64(wavBlob);
  const waveform = audioEngine.extractWaveform(renderedBuffer, 40);
  const waveformPeaks = audioEngine.extractWaveformPeaks(renderedBuffer);

  return {
    id: `demo_${Date.now()}_${index}_${Math.random().toString(36).substring(2, 7)}`,
    name: spec.name.replace('.wav', ''),
    originalFileName: spec.name,
    duration: renderedBuffer.duration,
    channels: 1,
    sampleRate: targetSampleRate,
    bitDepth: 16,
    sizeBytes: wavBlob.size,
    waveform,
    waveformPeaks,
    audioBuffer: renderedBuffer,
    wavBlob,
    wavBase64: base64,
    updatedAt: Date.now(),
  };
}

export async function generateFullDemoBank(
  padCount = 12,
  targetSampleRate = 44100
): Promise<Record<number, PadSample>> {
  const result: Record<number, PadSample> = {};
  for (let pad = 1; pad <= padCount; pad++) {
    result[pad] = await generateDemoSound(pad, targetSampleRate);
  }
  return result;
}

