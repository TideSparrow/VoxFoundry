import type { LocaleCode } from "../i18n/locales";

export type PodcastBgmPresetId =
  | "none"
  | "lofi-warm"
  | "ambient-focus"
  | "acoustic-morning"
  | "custom";

export interface PodcastBgmPreset {
  id: Exclude<PodcastBgmPresetId, "custom">;
  names: Record<LocaleCode, string>;
}

export const PODCAST_BGM_PRESETS: PodcastBgmPreset[] = [
  {
    id: "lofi-warm",
    names: {
      en: "Lo-Fi Chill",
      "zh-CN": "Lo-Fi",
      ja: "Lo-Fi チル",
      ko: "Lo-Fi 칠",
      es: "Lo-Fi Suave",
      fr: "Lo-Fi Doux",
    },
  },
  {
    id: "ambient-focus",
    names: {
      en: "Ambient Pad",
      "zh-CN": "极简氛围",
      ja: "アンビエント",
      ko: "앰비언트",
      es: "Ambiente",
      fr: "Ambiant",
    },
  },
  {
    id: "acoustic-morning",
    names: {
      en: "Warm Keys",
      "zh-CN": "温暖琴键",
      ja: "ウォームキー",
      ko: "따뜻한 건반",
      es: "Teclas Cálidas",
      fr: "Touches Douces",
    },
  },
  {
    id: "none",
    names: {
      en: "No BGM",
      "zh-CN": "无背景音乐",
      ja: "BGM なし",
      ko: "BGM 없음",
      es: "Sin música",
      fr: "Sans musique",
    },
  },
];

export interface PodcastTimelineSegment {
  itemId: string;
  roleId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  audioBuffer?: AudioBuffer;
  muted?: boolean;
}

export type PodcastSfxPresetId =
  | "chime"
  | "whoosh"
  | "pop"
  | "ding"
  | "applause"
  | "typing"
  | "riser";

export interface PodcastSfxPreset {
  id: PodcastSfxPresetId;
  durationSec: number;
  names: Record<LocaleCode, string>;
}

export const PODCAST_SFX_PRESETS: PodcastSfxPreset[] = [
  {
    id: "chime",
    durationSec: 1.1,
    names: {
      en: "Intro Chime",
      "zh-CN": "开场提示音",
      ja: "イントロチャイム",
      ko: "인트로 차임",
      es: "Campana Intro",
      fr: "Carillon Intro",
    },
  },
  {
    id: "whoosh",
    durationSec: 0.75,
    names: {
      en: "Transition Whoosh",
      "zh-CN": "转场扫风",
      ja: "トランジション",
      ko: "전환 우쉬",
      es: "Transición",
      fr: "Transition",
    },
  },
  {
    id: "ding",
    durationSec: 0.9,
    names: {
      en: "Key Point Ding",
      "zh-CN": "划重点叮",
      ja: "ポイント音",
      ko: "포인트 딩",
      es: "Énfasis Ding",
      fr: "Point Clé",
    },
  },
  {
    id: "pop",
    durationSec: 0.35,
    names: {
      en: "Bubble Pop",
      "zh-CN": "气泡弹窗",
      ja: "ポップ音",
      ko: "버블 팝",
      es: "Pop",
      fr: "Pop",
    },
  },
  {
    id: "applause",
    durationSec: 1.8,
    names: {
      en: "Light Applause",
      "zh-CN": "轻快掌声",
      ja: "拍手",
      ko: "박수",
      es: "Aplauso",
      fr: "Applaudissements",
    },
  },
  {
    id: "typing",
    durationSec: 1.2,
    names: {
      en: "Keyboard Typing",
      "zh-CN": "键盘敲击",
      ja: "タイピング",
      ko: "타이핑",
      es: "Teclado",
      fr: "Clavier",
    },
  },
  {
    id: "riser",
    durationSec: 1.0,
    names: {
      en: "Suspense Riser",
      "zh-CN": "悬念转折",
      ja: "ライザー",
      ko: "서스펜스",
      es: "Tensión",
      fr: "Montée",
    },
  },
];

export interface PodcastSfxClip {
  id: string;
  presetId: PodcastSfxPresetId | "custom";
  label: string;
  startSec: number;
  durationSec: number;
  gainDb?: number;
}

export interface PodcastRenderOptions {
  segments: PodcastTimelineSegment[];
  sfxClips?: PodcastSfxClip[];
  customSfxBuffers?: Record<string, AudioBuffer>;
  sfxMuted?: boolean;
  bgmPreset: PodcastBgmPresetId;
  customBgmBuffer?: AudioBuffer | null;
  bgmDuckDb: number; // e.g. -14 (range -30 to -4)
  bgmMuted?: boolean;
  normalizeLufs: boolean; // -16 LUFS
  targetLufs?: number;
}

export interface PodcastRenderOutput {
  wavBytes: Uint8Array;
  wavBase64: string;
  durationSec: number;
  measuredLufs: number;
  appliedGainDb: number;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** Decodes an MP3/WAV base64 string (or data URI) into a Web Audio `AudioBuffer`. */
export async function decodeBase64ToAudioBuffer(
  ctx: BaseAudioContext,
  base64OrDataUrl: string,
): Promise<AudioBuffer> {
  const clean = base64OrDataUrl.includes(",")
    ? base64OrDataUrl.split(",")[1]
    : base64OrDataUrl;
  const binary = atob(clean.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  );
  return ctx.decodeAudioData(ab);
}

/** Extracts normalized 0..1 waveform bar amplitudes from an `AudioBuffer` with perceptual scaling. */
export function extractWaveformPeaks(
  buffer: AudioBuffer,
  barCount: number,
): number[] {
  const count = Math.max(24, Math.min(480, Math.round(barCount)));
  const ch0 = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(ch0.length / count));
  const raw: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(ch0.length, start + blockSize);
    let sumSq = 0;
    let peak = 0;
    let samples = 0;
    const step = Math.max(1, Math.floor((end - start) / 96));
    for (let j = start; j < end; j += step) {
      const a = Math.abs(ch0[j]);
      if (a > peak) peak = a;
      sumSq += a * a;
      samples++;
    }
    const rms = samples > 0 ? Math.sqrt(sumSq / samples) : 0;
    raw[i] = rms * 0.72 + peak * 0.28;
  }

  // Normalize against the 95th percentile so a single transient click doesn't flatten speech.
  const sorted = [...raw].sort((a, b) => a - b);
  const p95 = Math.max(0.002, sorted[Math.floor(sorted.length * 0.95)] || 0.002);

  return raw.map((p) => {
    const norm = Math.min(1, p / p95);
    return Math.max(0.04, Math.min(1, Math.pow(norm, 0.75)));
  });
}

/**
 * Generates a warm, filtered, zero-dependency procedural stereo BGM loop `AudioBuffer`.
 * Uses a one-pole warm low-pass filter, gentle detuned Rhodes harmonics, muted sub-bass,
 * and subtle stereo room width so it sounds mellow and broadcast-friendly rather than beepy.
 */
export function createProceduralBgmBuffer(
  ctx: BaseAudioContext,
  preset: Exclude<PodcastBgmPresetId, "none" | "custom">,
  durationSec = 16,
): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const totalSamples = Math.max(sr, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(2, totalSamples, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const progressions: Record<
    Exclude<PodcastBgmPresetId, "none" | "custom">,
    { bass: number; notes: number[] }[]
  > = {
    "lofi-warm": [
      { bass: 87.31, notes: [174.61, 220.0, 261.63, 329.63] }, // Fmaj7
      { bass: 82.41, notes: [164.81, 196.0, 246.94, 293.66] }, // Em7
      { bass: 73.42, notes: [146.83, 174.61, 220.0, 261.63] }, // Dm7
      { bass: 65.41, notes: [130.81, 164.81, 196.0, 246.94] }, // Cmaj7
    ],
    "ambient-focus": [
      { bass: 65.41, notes: [130.81, 196.0, 246.94, 293.66] }, // Cmaj9
      { bass: 73.42, notes: [146.83, 220.0, 261.63, 329.63] }, // Dm9
      { bass: 82.41, notes: [164.81, 246.94, 293.66, 392.0] }, // Em7
      { bass: 87.31, notes: [174.61, 220.0, 261.63, 329.63] }, // Fmaj7
    ],
    "acoustic-morning": [
      { bass: 98.0, notes: [196.0, 246.94, 293.66, 392.0] }, // G
      { bass: 82.41, notes: [164.81, 196.0, 246.94, 329.63] }, // Em
      { bass: 65.41, notes: [130.81, 164.81, 196.0, 261.63] }, // C
      { bass: 73.42, notes: [146.83, 220.0, 293.66, 369.99] }, // D
    ],
  };

  const chords = progressions[preset];
  const barSec = durationSec / chords.length;
  const beatSec = barSec / 4;

  // Deterministic pseudo-random for ultra-subtle warm vinyl/air texture.
  let seed = 1337;
  const nextNoise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Two-stage low-pass state for warm analog roll-off (~900Hz).
  const lpAlpha = 1 - Math.exp((-2 * Math.PI * 880) / sr);
  let lpL1 = 0,
    lpL2 = 0,
    lpR1 = 0,
    lpR2 = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sr;
    const barIdx = Math.min(chords.length - 1, Math.floor(t / barSec));
    const barTime = t - barIdx * barSec;
    const beatTime = t % beatSec;
    const chord = chords[barIdx];

    // Soft swell envelope per bar (no harsh clicks).
    const attack = Math.min(1, barTime / 0.25);
    const release = Math.min(1, Math.max(0, (barSec - barTime) / 0.45));
    const chordEnv = attack * release;

    // Gentle warm sub-bass
    const bassEnv = Math.min(1, barTime / 0.08) * Math.exp(-barTime * 0.55);
    const bass = Math.sin(2 * Math.PI * chord.bass * t) * bassEnv * 0.22;

    let sampleL = bass;
    let sampleR = bass;

    for (let n = 0; n < chord.notes.length; n++) {
      const freq = chord.notes[n];
      // Subtle stereo chorus detune
      const drift = 1 + 0.0012 * Math.sin(2 * Math.PI * 0.35 * t + n);
      const phaseL = 2 * Math.PI * freq * drift * t;
      const phaseR = 2 * Math.PI * freq * (2 - drift) * t;

      // Soft warm electric piano / felt pad harmonic blend
      const toneL =
        Math.sin(phaseL) * 0.72 +
        Math.sin(phaseL * 2) * 0.14 +
        Math.sin(phaseL * 3) * 0.04;
      const toneR =
        Math.sin(phaseR) * 0.72 +
        Math.sin(phaseR * 2) * 0.14 +
        Math.sin(phaseR * 3) * 0.04;

      if (preset === "acoustic-morning") {
        const arpOffset = n * (beatSec * 0.5);
        const localT = (barTime - arpOffset + barSec) % barSec;
        const pluck = Math.min(1, localT / 0.015) * Math.exp(-localT * 2.4);
        sampleL += toneL * pluck * 0.17;
        sampleR += toneR * pluck * 0.17;
      } else {
        const keyDecay = preset === "lofi-warm" ? Math.exp(-barTime * 0.45) : 1;
        sampleL += toneL * chordEnv * keyDecay * 0.15;
        sampleR += toneR * chordEnv * keyDecay * 0.15;
      }
    }

    // Soft muted lo-fi pulse on beats 1 & 3 + gentle brush on 2 & 4
    if (preset === "lofi-warm") {
      const beatIndex = Math.floor(barTime / beatSec) % 4;
      if ((beatIndex === 0 || beatIndex === 2) && beatTime < 0.16) {
        const kickFreq = 52 + 60 * Math.exp(-beatTime * 36);
        const kickEnv = Math.exp(-beatTime * 20);
        const kick = Math.sin(2 * Math.PI * kickFreq * beatTime) * kickEnv * 0.18;
        sampleL += kick;
        sampleR += kick;
      } else if ((beatIndex === 1 || beatIndex === 3) && beatTime < 0.08) {
        const brush = nextNoise() * Math.exp(-beatTime * 42) * 0.035;
        sampleL += brush;
        sampleR += brush * 0.9;
      }
      // Subtle warm room air
      const air = nextNoise() * 0.004;
      sampleL += air;
      sampleR += air;
    }

    // 2-pole warm low-pass filter
    lpL1 += lpAlpha * (sampleL - lpL1);
    lpL2 += lpAlpha * (lpL1 - lpL2);
    lpR1 += lpAlpha * (sampleR - lpR1);
    lpR2 += lpAlpha * (lpR1 - lpR2);

    const loopFade =
      Math.min(1, t / 0.15) * Math.min(1, Math.max(0, (durationSec - t) / 0.15));
    left[i] = Math.tanh(lpL2 * 1.15) * loopFade;
    right[i] = Math.tanh(lpR2 * 1.15) * loopFade;
  }

  return buffer;
}

/** Generates a clean, zero-dependency studio podcast SFX `AudioBuffer`. */
export function createProceduralSfxBuffer(
  ctx: BaseAudioContext,
  preset: PodcastSfxPresetId,
): AudioBuffer {
  const sr = ctx.sampleRate || 44100;
  const spec = PODCAST_SFX_PRESETS.find((p) => p.id === preset);
  const dur = spec?.durationSec ?? 0.9;
  const total = Math.max(1, Math.floor(sr * dur));
  const buffer = ctx.createBuffer(2, total, sr);
  const L = buffer.getChannelData(0);
  const R = buffer.getChannelData(1);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  let lp = 0;
  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const progress = t / dur;
    let sL = 0;
    let sR = 0;

    if (preset === "chime") {
      // Warm broadcast two-note chime (C5 -> G5)
      const n1 =
        (Math.sin(2 * Math.PI * 523.25 * t) * 0.65 +
          Math.sin(2 * Math.PI * 1046.5 * t) * 0.2) *
        Math.min(1, t / 0.012) *
        Math.exp(-t * 4.5);
      const t2 = Math.max(0, t - 0.18);
      const n2 =
        t >= 0.18
          ? (Math.sin(2 * Math.PI * 783.99 * t2) * 0.65 +
              Math.sin(2 * Math.PI * 1567.98 * t2) * 0.18) *
            Math.min(1, t2 / 0.012) *
            Math.exp(-t2 * 3.8)
          : 0;
      sL = (n1 + n2) * 0.55;
      sR = (n1 * 0.92 + n2 * 1.05) * 0.55;
    } else if (preset === "ding") {
      // Crisp bright bell ding (A5 + overtone)
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 5.2);
      const sig =
        (Math.sin(2 * Math.PI * 880 * t) * 0.6 +
          Math.sin(2 * Math.PI * 1760 * t) * 0.25 +
          Math.sin(2 * Math.PI * 2640 * t) * 0.1) *
        env;
      sL = sig * 0.55;
      sR = sig * 0.55;
    } else if (preset === "pop") {
      // Fast pitch-drop bubble pop
      const freq = 620 * Math.exp(-t * 14) + 140;
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 22);
      const sig = Math.sin(2 * Math.PI * freq * t) * env * 0.7;
      sL = sig;
      sR = sig;
    } else if (preset === "whoosh") {
      // Swept band-limited noise transition
      const env = Math.sin(Math.PI * progress) * Math.sin(Math.PI * progress);
      const cutoff = 280 + 1800 * Math.sin(Math.PI * progress);
      const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
      lp += alpha * (rand() - lp);
      sL = lp * env * 0.55;
      sR = lp * env * 0.52;
    } else if (preset === "applause") {
      // Filtered stereo crowd claps
      const env = Math.min(1, t / 0.15) * Math.min(1, (dur - t) / 0.5);
      const burst = Math.sin(2 * Math.PI * 11 * t) * 0.25 + 0.75;
      const alpha = 1 - Math.exp((-2 * Math.PI * 2400) / sr);
      lp += alpha * (rand() - lp);
      const clap = lp * burst * env * 0.45;
      sL = clap;
      sR = clap * (0.85 + 0.15 * rand());
    } else if (preset === "typing") {
      // Crisp mechanical keyboard ticks
      const slot = (t * 9.5) % 1;
      const tick = slot < 0.04 ? Math.exp(-slot * 95) * rand() * 0.75 : 0;
      sL = tick * 0.6;
      sR = tick * 0.55;
    } else if (preset === "riser") {
      // Short dramatic upward pitch & noise sweep
      const freq = 110 * Math.pow(3.5, progress);
      const env = Math.pow(progress, 1.4) * Math.min(1, (dur - t) / 0.06);
      const sig = (Math.sin(2 * Math.PI * freq * t) * 0.45 + rand() * 0.15) * env;
      sL = sig * 0.55;
      sR = sig * 0.55;
    }

    L[i] = Math.max(-0.98, Math.min(0.98, sL));
    R[i] = Math.max(-0.98, Math.min(0.98, sR));
  }
  return buffer;
}

/** Measures integrated LUFS (gated RMS approximation matching EBU R128 `-0.691` offset). */
export function measureBufferLufs(buffer: AudioBuffer): number {
  const sr = buffer.sampleRate;
  const chCount = buffer.numberOfChannels;
  const totalFrames = buffer.length;
  if (totalFrames === 0 || chCount === 0) return -70;

  const channels: Float32Array[] = [];
  for (let c = 0; c < chCount; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const blockFrames = Math.max(1, Math.floor(sr * 0.4));
  const stepFrames = Math.max(1, Math.floor(sr * 0.1));
  const blockPowers: number[] = [];

  for (let start = 0; start < totalFrames; start += stepFrames) {
    const end = Math.min(totalFrames, start + blockFrames);
    const count = end - start;
    if (count <= 0) break;
    let sumSq = 0;
    for (let f = start; f < end; f++) {
      for (let c = 0; c < chCount; c++) {
        const s = channels[c][f];
        sumSq += s * s;
      }
    }
    const meanSq = sumSq / (count * chCount);
    const lufs = meanSq > 1e-12 ? -0.691 + 10 * Math.log10(meanSq) : -120;
    if (lufs > -70) {
      blockPowers.push(meanSq);
    }
    if (end >= totalFrames) break;
  }

  if (blockPowers.length === 0) return -70;
  const avg = blockPowers.reduce((a, b) => a + b, 0) / blockPowers.length;
  const relGate = avg * 0.1; // -10 LU
  const gated = blockPowers.filter((p) => p >= relGate);
  const finalPower =
    gated.length > 0
      ? gated.reduce((a, b) => a + b, 0) / gated.length
      : avg;
  return finalPower <= 1e-12 ? -70 : -0.691 + 10 * Math.log10(finalPower);
}

/** Encodes a stereo/mono `AudioBuffer` into 16-bit PCM WAV bytes. */
export function encodeAudioBufferToWav(buffer: AudioBuffer): Uint8Array {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const dataBytes = numFrames * numChannels * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  const chData: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    chData.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let f = 0; f < numFrames; f++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, chData[c][f]));
      view.setInt16(offset, Math.round(s * 32767), true);
      offset += 2;
    }
  }

  return new Uint8Array(out);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(""));
}

/**
 * Renders the full multitrack podcast master via `OfflineAudioContext`:
 * - Places each turn on the exact timeline
 * - Loops procedural or custom BGM with smooth speech-triggered ducking
 * - Normalizes to `-16 LUFS` with a `-1.0 dBTP` soft-knee limiter when enabled
 */
export async function renderPodcastMaster(
  options: PodcastRenderOptions,
): Promise<PodcastRenderOutput> {
  const sampleRate = 44100;
  const activeSegments = options.segments.filter(
    (s) => !s.muted && s.audioBuffer,
  );
  const lastSegEnd = options.segments.reduce(
    (max, s) => Math.max(max, s.endSec),
    0,
  );
  const lastSfxEnd =
    !options.sfxMuted && options.sfxClips
      ? options.sfxClips.reduce(
          (max, c) => Math.max(max, c.startSec + c.durationSec),
          0,
        )
      : 0;
  const lastEnd = Math.max(lastSegEnd, lastSfxEnd);
  const hasBgm =
    !options.bgmMuted &&
    options.bgmPreset !== "none" &&
    (options.bgmPreset !== "custom" || Boolean(options.customBgmBuffer));

  const tailSec = hasBgm ? 1.6 : 0.25;
  const totalSec = Math.max(1, lastEnd + tailSec);
  const totalFrames = Math.ceil(totalSec * sampleRate);

  const offline = new OfflineAudioContext(2, totalFrames, sampleRate);

  // Schedule speech tracks.
  for (const seg of activeSegments) {
    if (!seg.audioBuffer) continue;
    const src = offline.createBufferSource();
    src.buffer = seg.audioBuffer;
    src.connect(offline.destination);
    src.start(Math.max(0, seg.startSec));
  }

  // Schedule SFX track clips (built-in procedural or user-dropped custom AudioBuffers).
  if (!options.sfxMuted && options.sfxClips && options.sfxClips.length > 0) {
    for (const clip of options.sfxClips) {
      const sfxBuf =
        clip.presetId === "custom"
          ? options.customSfxBuffers?.[clip.id]
          : createProceduralSfxBuffer(offline, clip.presetId);
      if (!sfxBuf) continue;
      const sfxGain = offline.createGain();
      sfxGain.gain.setValueAtTime(dbToGain(clip.gainDb ?? -5), 0);
      const src = offline.createBufferSource();
      src.buffer = sfxBuf;
      src.connect(sfxGain);
      sfxGain.connect(offline.destination);
      src.start(Math.max(0, clip.startSec));
    }
  }

  // Schedule BGM track with smooth speech-triggered ducking automation.
  if (hasBgm) {
    const bgmBuffer =
      options.bgmPreset === "custom" && options.customBgmBuffer
        ? options.customBgmBuffer
        : createProceduralBgmBuffer(
            offline,
            options.bgmPreset === "custom" || options.bgmPreset === "none"
              ? "lofi-warm"
              : options.bgmPreset,
            16,
          );

    const bgmGain = offline.createGain();
    const duckedGain = dbToGain(Math.max(-32, Math.min(-4, options.bgmDuckDb)));
    // Intro/outro/pause bed swells +6 dB above ducked level (capped at -6 dB).
    const idleGain = Math.min(
      dbToGain(-6),
      dbToGain(Math.min(-6, options.bgmDuckDb + 6)),
    );

    bgmGain.gain.setValueAtTime(0.0001, 0);
    bgmGain.gain.linearRampToValueAtTime(idleGain, Math.min(0.6, totalSec * 0.2));

    // Automate ducking envelope around every speech segment.
    const sorted = [...activeSegments].sort((a, b) => a.startSec - b.startSec);
    for (let i = 0; i < sorted.length; i++) {
      const seg = sorted[i];
      const duckStart = Math.max(0.02, seg.startSec - 0.08);
      const duckInDone = Math.min(totalSec, seg.startSec + 0.06);
      bgmGain.gain.setValueAtTime(
        i === 0 ? idleGain : duckedGain,
        Math.max(0, duckStart - 0.01),
      );
      bgmGain.gain.linearRampToValueAtTime(duckedGain, duckInDone);

      const nextSeg = sorted[i + 1];
      const gapToNext = nextSeg ? nextSeg.startSec - seg.endSec : 99;
      // Only swell back up if there's a meaningful pause (> 0.6s) or at the outro.
      if (gapToNext > 0.6) {
        const swellStart = Math.min(totalSec - 0.1, seg.endSec + 0.05);
        const swellDone = Math.min(totalSec - 0.05, seg.endSec + 0.45);
        bgmGain.gain.setValueAtTime(duckedGain, swellStart);
        bgmGain.gain.linearRampToValueAtTime(idleGain, swellDone);
      }
    }

    // Outro fade-out.
    const fadeOutStart = Math.max(0, totalSec - 1.2);
    bgmGain.gain.setValueAtTime(idleGain, fadeOutStart);
    bgmGain.gain.linearRampToValueAtTime(0.0001, totalSec);

    const bgmSrc = offline.createBufferSource();
    bgmSrc.buffer = bgmBuffer;
    bgmSrc.loop = true;
    bgmSrc.connect(bgmGain);
    bgmGain.connect(offline.destination);
    bgmSrc.start(0);
    bgmSrc.stop(totalSec);
  }

  const rendered = await offline.startRendering();

  let measuredLufs = measureBufferLufs(rendered);
  let appliedGainDb = 0;

  if (options.normalizeLufs && measuredLufs > -69.5) {
    const targetLufs = options.targetLufs ?? -16;
    appliedGainDb = Math.max(-24, Math.min(24, targetLufs - measuredLufs));
    const gain = dbToGain(appliedGainDb);
    const ceiling = dbToGain(-1.0); // -1.0 dBTP

    for (let c = 0; c < rendered.numberOfChannels; c++) {
      const data = rendered.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const boosted = data[i] * gain;
        const abs = Math.abs(boosted);
        if (abs > ceiling) {
          const excess = (abs - ceiling) / Math.max(0.05, 1 - ceiling);
          const limited = ceiling + (1 - ceiling) * Math.tanh(excess);
          data[i] = Math.sign(boosted) * Math.min(0.999, limited);
        } else {
          data[i] = boosted;
        }
      }
    }
    measuredLufs = measureBufferLufs(rendered);
  }

  const wavBytes = encodeAudioBufferToWav(rendered);
  const wavBase64 = uint8ArrayToBase64(wavBytes);

  return {
    wavBytes,
    wavBase64,
    durationSec: rendered.duration,
    measuredLufs,
    appliedGainDb,
  };
}

export interface ShownotesItem {
  id: string;
  speakerName: string;
  speakerColor: string;
  text: string;
  startSec: number;
  endSec: number;
}

/** Builds a self-contained, offline-playable Podcast Shownotes HTML page with clickable timestamps. */
export function buildPodcastShownotesHtml(params: {
  title: string;
  subtitle?: string;
  audioDataUrl: string;
  durationSec: number;
  lufsLabel: string;
  cast: { name: string; color: string; voiceLabel: string }[];
  items: ShownotesItem[];
  locale: LocaleCode;
}): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const fmtTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  };

  const isZh = params.locale === "zh-CN";
  const itemsJson = JSON.stringify(
    params.items.map((it) => ({
      id: it.id,
      start: Number(it.startSec.toFixed(2)),
      end: Number(it.endSec.toFixed(2)),
    })),
  );

  const castHtml = params.cast
    .map(
      (c) =>
        `<span class="cast-pill"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)} <small>${esc(c.voiceLabel)}</small></span>`,
    )
    .join("");

  const rowsHtml = params.items
    .map(
      (it) => `
      <div class="turn" data-id="${esc(it.id)}" data-start="${it.startSec.toFixed(2)}" onclick="seekTo(${it.startSec.toFixed(2)})">
        <div class="turn-head">
          <span class="speaker" style="color:${esc(it.speakerColor)}">${esc(it.speakerName)}</span>
          <span class="time">${fmtTime(it.startSec)}</span>
        </div>
        <p class="turn-text">${esc(it.text)}</p>
      </div>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="${esc(params.locale)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(params.title)} · VoxFoundry Podcast Shownotes</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
      background: #0d1014;
      color: #e5e7eb;
      line-height: 1.65;
      padding: 32px 16px 64px;
    }
    .wrap { max-width: 780px; margin: 0 auto; }
    .hero {
      background: linear-gradient(145deg, #141920 0%, #10141a 100%);
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 20px;
      padding: 24px;
      margin-bottom: 20px;
    }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12px; color: #2dd4bf; background: rgba(45,212,191,0.12);
      border: 1px solid rgba(45,212,191,0.25); padding: 3px 10px; border-radius: 999px;
      margin-bottom: 12px;
    }
    h1 { margin: 0 0 10px; font-size: 24px; color: #fff; line-height: 1.3; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
    .cast-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12px; background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.08); border-radius: 999px; padding: 4px 10px;
    }
    .cast-pill small { color: #9ca3af; }
    .dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
    audio { width: 100%; height: 44px; outline: none; }
    .section-title {
      font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em;
      color: #9ca3af; margin: 24px 4px 12px;
    }
    .turn {
      background: #141920; border: 1px solid rgba(255,255,255,0.07);
      border-radius: 14px; padding: 14px 16px; margin-bottom: 10px;
      cursor: pointer; transition: border-color 0.15s, background 0.15s;
    }
    .turn:hover { border-color: rgba(45,212,191,0.4); }
    .turn.active {
      border-color: #f59e0b;
      background: rgba(245,158,11,0.08);
    }
    .turn-head {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 6px; font-size: 13px; font-weight: 600;
    }
    .time { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #9ca3af; }
    .turn-text { margin: 0; font-size: 15px; color: #e5e7eb; }
    footer { text-align: center; margin-top: 32px; font-size: 12px; color: #6b7280; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <div class="badge">VoxFoundry Podcast · ${fmtTime(params.durationSec)} · ${esc(params.lufsLabel)}</div>
      <h1>${esc(params.title)}</h1>
      <div class="meta">${castHtml}</div>
      <audio id="player" controls preload="auto" src="${params.audioDataUrl}"></audio>
    </header>
    <div class="section-title">${isZh ? "时间轴与文字实录（点击任意段落跳转）" : "Interactive Transcript (Click any turn to jump)"}</div>
    <main id="transcript">
      ${rowsHtml}
    </main>
    <footer>Generated by VoxFoundry · Offline Shownotes Package</footer>
  </div>
  <script>
    const cues = ${itemsJson};
    const player = document.getElementById("player");
    function seekTo(sec) {
      player.currentTime = Math.max(0, sec);
      player.play().catch(() => {});
    }
    player.addEventListener("timeupdate", () => {
      const t = player.currentTime;
      let activeId = null;
      for (const c of cues) {
        if (t >= c.start && t < c.end + 0.05) { activeId = c.id; break; }
      }
      document.querySelectorAll(".turn").forEach((el) => {
        el.classList.toggle("active", el.getAttribute("data-id") === activeId);
      });
    });
  </script>
</body>
</html>`;
}
