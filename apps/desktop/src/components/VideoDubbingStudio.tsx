import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileText,
  Film,
  Keyboard,
  Loader2,
  Magnet,
  MousePointer2,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import { synthesizeDocumentBridge } from "../lib/ttsBridge";
import type { VoiceInfo } from "../lib/types";
import type { VoiceAliasMap } from "../lib/voiceAliases";
import { VoicePickerDropdown } from "./VoicePickerDropdown";

export interface DubbingCue {
  id: string;
  startSec: number;
  endSec: number;
  /** Offset into the synthesized audio buffer (used after split or left-trim). */
  trimStartSec?: number;
  /** True when clip boundaries were explicitly split/trimmed on the timeline. */
  trimmed?: boolean;
  originalText?: string;
  text: string;
  audioBase64?: string;
  audioUrl?: string;
  actualDurationSec?: number;
  peaks?: number[];
  status: "idle" | "synthesizing" | "ready" | "error";
  error?: string;
}

interface VideoDubbingStudioProps {
  locale: LocaleCode;
  t: TranslationDict;
  isDark: boolean;
  allVoices: VoiceInfo[];
  myVoices: VoiceInfo[];
  favoriteVoices: VoiceInfo[];
  favoriteVoiceIds: Set<string>;
  recentVoices: VoiceInfo[];
  recommendedVoices: VoiceInfo[];
  otherVoices: VoiceInfo[];
  voiceAliases: VoiceAliasMap;
  loadingPreviewVoice: string | null;
  playingPreviewVoice: string | null;
  onPreviewVoice: (voice: VoiceInfo) => void;
  onToggleFavoriteVoice: (shortName: string) => void;
  onOpenRecordMyVoice?: () => void;
  onOpenCloudSettings?: () => void;
  defaultVoice: string;
  defaultRate: string;
  onBack: () => void;
}

type TimelineTool = "select" | "razor";

type DragState =
  | { mode: "scrub" }
  | {
      mode: "move" | "trim-left" | "trim-right";
      cueId: string;
      originClientX: number;
      origStartSec: number;
      origEndSec: number;
      origTrimStartSec: number;
      snapshotBefore: DubbingCue[];
      didMutate: boolean;
    };

const SAMPLE_CUES_ZH: DubbingCue[] = [
  {
    id: "dub-demo-1",
    startSec: 0.8,
    endSec: 4.3,
    originalText: "Welcome to the future of voice.",
    text: "欢迎来到 AI 语音的未来。",
    status: "idle",
  },
  {
    id: "dub-demo-2",
    startSec: 5.0,
    endSec: 8.6,
    originalText: "Today we introduce real-time neural dubbing.",
    text: "今天我们正式发布实时神经配音技术，支持多语种精准时间码对齐。",
    status: "idle",
  },
  {
    id: "dub-demo-3",
    startSec: 9.4,
    endSec: 13.0,
    originalText: "Every emotion and pause stays intact.",
    text: "每一处情感起伏与停顿都将完美保留。",
    status: "idle",
  },
];

const SAMPLE_CUES_EN: DubbingCue[] = [
  {
    id: "dub-demo-1",
    startSec: 0.8,
    endSec: 4.3,
    originalText: "欢迎来到 AI 语音的未来。",
    text: "Welcome to the future of neural voice.",
    status: "idle",
  },
  {
    id: "dub-demo-2",
    startSec: 5.0,
    endSec: 8.6,
    originalText: "今天我们正式发布实时神经配音技术。",
    text: "Today we introduce real-time neural dubbing with precise SRT alignment.",
    status: "idle",
  },
  {
    id: "dub-demo-3",
    startSec: 9.4,
    endSec: 13.0,
    originalText: "每一处情感起伏与停顿都将完美保留。",
    text: "Every emotion and natural pause stays completely intact.",
    status: "idle",
  },
];

const MIN_CUE_DURATION = 0.3;
const MAX_HISTORY = 50;

function parseSrtTimestamp(ts: string): number {
  const m = ts.trim().match(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/);
  if (!m) return 0;
  return (
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4].padEnd(3, "0")) / 1000
  );
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function formatTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function parseSrt(raw: string): DubbingCue[] {
  const blocks = raw.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  const cues: DubbingCue[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i]
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split("-->");
    const contentLines = lines.slice(timeLineIdx + 1);
    if (contentLines.length === 0) continue;
    const startSec = parseSrtTimestamp(startRaw);
    const endSec = Math.max(startSec + 0.5, parseSrtTimestamp(endRaw));
    cues.push({
      id: `dub-${Date.now()}-${i}`,
      startSec,
      endSec,
      originalText: contentLines.length > 1 ? contentLines[0] : undefined,
      text: contentLines.length > 1 ? contentLines.slice(1).join(" ") : contentLines[0],
      status: "idle",
    });
  }
  return cues;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bytes = base64ToUint8Array(b64);
  return bytes.buffer as ArrayBuffer;
}

function detectAudioMimeFromBytes(bytes: Uint8Array): string {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return "audio/wav";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return "audio/ogg";
  }
  return "audio/mpeg";
}

function audioBufferKey(b64: string): string {
  return `${b64.length}:${b64.slice(0, 48)}:${b64.slice(-24)}`;
}

function extractWaveformPeaks(channel: Float32Array, bins = 48): number[] {
  if (channel.length === 0) return [];
  const step = Math.max(1, Math.floor(channel.length / bins));
  const peaks: number[] = [];
  let maxVal = 0.01;
  for (let i = 0; i < bins; i++) {
    const start = i * step;
    const end = Math.min(channel.length, start + step);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(channel[j]);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  return peaks.map((p) => Math.max(0.12, p / maxVal));
}

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function syntheticPeaksForSeed(seed: string, bins = 40): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < bins; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const raw = ((h >>> 0) % 100) / 100;
    const env = Math.sin((i / bins) * Math.PI);
    out.push(0.15 + raw * 0.75 * (0.4 + 0.6 * env));
  }
  return out;
}

function splitTextByRatio(text: string, ratio: number): [string, string] {
  const trimmed = text.trim();
  if (trimmed.length <= 1) return [trimmed, trimmed];
  const target = Math.max(1, Math.min(trimmed.length - 1, Math.round(trimmed.length * ratio)));
  // Prefer splitting on nearby punctuation or whitespace
  const windowRadius = Math.min(8, Math.floor(trimmed.length / 3));
  let bestIdx = target;
  for (let offset = 0; offset <= windowRadius; offset++) {
    const right = target + offset;
    const left = target - offset;
    if (right < trimmed.length - 1 && /[，。！？,.!?;；、\s]/.test(trimmed[right])) {
      bestIdx = right + 1;
      break;
    }
    if (left > 1 && /[，。！？,.!?;；、\s]/.test(trimmed[left])) {
      bestIdx = left + 1;
      break;
    }
  }
  const a = trimmed.slice(0, bestIdx).trim() || trimmed.slice(0, target);
  const b = trimmed.slice(bestIdx).trim() || trimmed.slice(target);
  return [a, b];
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

export const VideoDubbingStudio: React.FC<VideoDubbingStudioProps> = ({
  locale,
  t,
  isDark,
  allVoices,
  myVoices,
  favoriteVoices,
  favoriteVoiceIds,
  recentVoices,
  recommendedVoices,
  otherVoices,
  voiceAliases,
  loadingPreviewVoice,
  playingPreviewVoice,
  onPreviewVoice,
  onToggleFavoriteVoice,
  onOpenRecordMyVoice,
  onOpenCloudSettings,
  defaultVoice,
  defaultRate,
  onBack,
}) => {
  const isZh = locale === "zh-CN";
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>(
    isZh ? "AI 产品发布会中文配音.mp4" : "keynote-dubbing.mp4"
  );
  const [videoDurationSec, setVideoDurationSec] = useState<number>(20);
  const [origVolume, setOrigVolume] = useState<number>(0.15);
  const [dubVolume, setDubVolume] = useState<number>(1.0);
  const [origMuted, setOrigMuted] = useState<boolean>(false);
  const [dubMuted, setDubMuted] = useState<boolean>(false);
  const [autoFitSpeed, setAutoFitSpeed] = useState<boolean>(true);
  const [voice, setVoice] = useState<string>(defaultVoice);
  const [rate] = useState<string>(defaultRate || "+0%");
  const [cues, setCues] = useState<DubbingCue[]>(() =>
    isZh ? SAMPLE_CUES_ZH : SAMPLE_CUES_EN
  );
  const [cueFilter, setCueFilter] = useState<"all" | "fit" | "overflow">("all");
  const [synthesizingAll, setSynthesizingAll] = useState(false);
  const [exportingWav, setExportingWav] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [selectedCueId, setSelectedCueId] = useState<string | null>("dub-demo-1");
  const [zoom, setZoom] = useState<number>(1.3);
  const [timelineTool, setTimelineTool] = useState<TimelineTool>("select");
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoverCueId, setHoverCueId] = useState<string | null>(null);
  const [canvasCursor, setCanvasCursor] = useState<string>("default");
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteSrtText, setPasteSrtText] = useState("");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Web Audio playback engine refs (fixes WKWebView autoplay blocks & mid-clip sync)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dubGainRef = useRef<GainNode | null>(null);
  const audioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const decodingKeysRef = useRef<Set<string>>(new Set());
  const blobUrlsRef = useRef<string[]>([]);
  const activeSourceRef = useRef<{
    source: AudioBufferSourceNode;
    cueId: string;
  } | null>(null);
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackCueIdRef = useRef<string | null>(null);

  // Live state mirrors for 60fps rAF loop
  const cuesRef = useRef<DubbingCue[]>(cues);
  const playheadRef = useRef<number>(playheadSec);
  const dubVolumeRef = useRef<number>(dubVolume);
  const dubMutedRef = useRef<boolean>(dubMuted);
  const isPlayingRef = useRef<boolean>(isPlaying);

  // Timeline drag & undo/redo refs
  const dragStateRef = useRef<DragState | null>(null);
  const undoStackRef = useRef<DubbingCue[][]>([]);
  const redoStackRef = useRef<DubbingCue[][]>([]);

  useEffect(() => {
    cuesRef.current = cues;
  }, [cues]);

  useEffect(() => {
    playheadRef.current = playheadSec;
  }, [playheadSec]);

  useEffect(() => {
    dubVolumeRef.current = dubVolume;
    dubMutedRef.current = dubMuted;
    const vol = dubMuted ? 0 : dubVolume;
    if (dubGainRef.current && audioCtxRef.current) {
      dubGainRef.current.gain.setTargetAtTime(vol, audioCtxRef.current.currentTime, 0.01);
    }
    if (fallbackAudioRef.current) {
      fallbackAudioRef.current.volume = vol;
    }
  }, [dubVolume, dubMuted]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const showNotice = useCallback((msg: string, durationMs = 2800) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, durationMs);
  }, []);

  const ensureAudioContext = useCallback((): AudioContext => {
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = dubMutedRef.current ? 0 : dubVolumeRef.current;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      dubGainRef.current = gain;
    }
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }, []);

  const stopActiveDubAudio = useCallback(() => {
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.source.onended = null;
        activeSourceRef.current.source.stop();
        activeSourceRef.current.source.disconnect();
      } catch {
        // already stopped
      }
      activeSourceRef.current = null;
    }
    if (fallbackAudioRef.current) {
      fallbackAudioRef.current.pause();
      fallbackCueIdRef.current = null;
    }
  }, []);

  const decodeCueAudioBuffer = useCallback(
    async (b64: string): Promise<AudioBuffer | null> => {
      const key = audioBufferKey(b64);
      const cached = audioBuffersRef.current.get(key);
      if (cached) return cached;
      if (decodingKeysRef.current.has(key)) return null;
      decodingKeysRef.current.add(key);
      try {
        const ctx = ensureAudioContext();
        const buf = await ctx.decodeAudioData(base64ToArrayBuffer(b64).slice(0));
        audioBuffersRef.current.set(key, buf);
        return buf;
      } catch {
        return null;
      } finally {
        decodingKeysRef.current.delete(key);
      }
    },
    [ensureAudioContext]
  );

  const playCueFromOffset = useCallback(
    (cue: DubbingCue, offsetIntoClipSec: number, maxDurationSec?: number) => {
      if (dubMutedRef.current || dubVolumeRef.current <= 0.001) return;
      const bufOffset = Math.max(0, (cue.trimStartSec ?? 0) + Math.max(0, offsetIntoClipSec));

      // Prefer decoded Web Audio buffer (zero autoplay blocks, sample-accurate offset)
      if (cue.audioBase64) {
        const key = audioBufferKey(cue.audioBase64);
        const buf = audioBuffersRef.current.get(key);
        if (buf) {
          if (bufOffset >= buf.duration - 0.02) return;
          const ctx = ensureAudioContext();
          const gain = dubGainRef.current;
          if (!gain) return;
          stopActiveDubAudio();
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(gain);
          const remainingBuf = buf.duration - bufOffset;
          const dur =
            maxDurationSec !== undefined
              ? Math.max(0.02, Math.min(remainingBuf, maxDurationSec))
              : remainingBuf;
          activeSourceRef.current = { source: src, cueId: cue.id };
          src.onended = () => {
            if (activeSourceRef.current?.source === src) {
              activeSourceRef.current = null;
            }
          };
          try {
            src.start(0, bufOffset, dur);
          } catch {
            activeSourceRef.current = null;
          }
          return;
        }
        // Kick off background decode for next tick
        void decodeCueAudioBuffer(cue.audioBase64);
      }

      // Fallback to reusable HTMLAudioElement
      if (cue.audioUrl) {
        stopActiveDubAudio();
        if (!fallbackAudioRef.current) {
          fallbackAudioRef.current = new Audio();
        }
        const a = fallbackAudioRef.current;
        a.volume = dubMutedRef.current ? 0 : dubVolumeRef.current;
        if (a.src !== cue.audioUrl) {
          a.src = cue.audioUrl;
        }
        try {
          a.currentTime = bufOffset;
        } catch {
          // ignore if metadata not loaded yet
        }
        fallbackCueIdRef.current = cue.id;
        void a.play().catch(() => {});
      }
    },
    [decodeCueAudioBuffer, ensureAudioContext, stopActiveDubAudio]
  );

  const syncDubAudioToTime = useCallback(
    (tNow: number, playing: boolean) => {
      if (!playing || dubMutedRef.current || dubVolumeRef.current <= 0.001) {
        stopActiveDubAudio();
        return;
      }
      const hit = cuesRef.current.find(
        (c) =>
          (c.audioBase64 || c.audioUrl) &&
          tNow >= c.startSec &&
          tNow < c.endSec - 0.02
      );

      if (!hit) {
        // If current playing clip was explicitly trimmed/split and we passed its endSec, stop it
        const activeId = activeSourceRef.current?.cueId ?? fallbackCueIdRef.current;
        if (activeId) {
          const activeCueObj = cuesRef.current.find((c) => c.id === activeId);
          if (!activeCueObj || activeCueObj.trimmed || tNow < activeCueObj.startSec) {
            stopActiveDubAudio();
          }
        }
        return;
      }

      const activeId = activeSourceRef.current?.cueId ?? fallbackCueIdRef.current;
      if (activeId === hit.id) {
        return;
      }

      const offsetInClip = Math.max(0, tNow - hit.startSec);
      const maxDur = hit.trimmed ? Math.max(0.05, hit.endSec - tNow) : undefined;
      playCueFromOffset(hit, offsetInClip, maxDur);
    },
    [playCueFromOffset, stopActiveDubAudio]
  );

  const totalDurationSec = useMemo(() => {
    const maxCue = cues.reduce((m, c) => Math.max(m, c.endSec + 2), 16);
    return Math.max(videoDurationSec, maxCue);
  }, [cues, videoDurationSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = origMuted ? 0 : origVolume;
    }
  }, [origVolume, origMuted, videoUrl]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      for (const u of blobUrlsRef.current) URL.revokeObjectURL(u);
      blobUrlsRef.current = [];
      stopActiveDubAudio();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        void audioCtxRef.current.close().catch(() => {});
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, [videoUrl, stopActiveDubAudio]);

  // Undo / Redo helpers
  const pushUndoSnapshot = useCallback((snapshot: DubbingCue[]) => {
    undoStackRef.current.push(snapshot);
    if (undoStackRef.current.length > MAX_HISTORY) {
      undoStackRef.current.shift();
    }
    redoStackRef.current = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const commitCues = useCallback(
    (updater: (prev: DubbingCue[]) => DubbingCue[]) => {
      setCues((prev) => {
        const next = updater(prev);
        if (next !== prev) {
          pushUndoSnapshot(prev);
        }
        return next;
      });
    },
    [pushUndoSnapshot]
  );

  const handleUndo = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    stopActiveDubAudio();
    redoStackRef.current.push(cuesRef.current);
    setCues(prev);
    setHistoryVersion((v) => v + 1);
    showNotice(isZh ? "已撤销" : "Undone", 1400);
  }, [isZh, showNotice, stopActiveDubAudio]);

  const handleRedo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    stopActiveDubAudio();
    undoStackRef.current.push(cuesRef.current);
    setCues(next);
    setHistoryVersion((v) => v + 1);
    showNotice(isZh ? "已重做" : "Redone", 1400);
  }, [isZh, showNotice, stopActiveDubAudio]);

  const cueStats = useMemo(() => {
    let overflow = 0;
    let aligned = 0;
    let ready = 0;
    for (const c of cues) {
      const slot = Math.max(0.2, c.endSec - c.startSec);
      const dur = c.actualDurationSec ?? slot;
      if (c.status === "ready" && (c.audioBase64 || c.audioUrl)) {
        ready++;
        if (dur > slot * 1.05) overflow++;
        else aligned++;
      } else {
        aligned++;
      }
    }
    return { total: cues.length, aligned, overflow, ready };
  }, [cues]);

  const filteredCues = useMemo(() => {
    if (cueFilter === "all") return cues;
    return cues.filter((c) => {
      const slot = Math.max(0.2, c.endSec - c.startSec);
      const isOver =
        c.status === "ready" && (c.actualDurationSec ?? slot) > slot * 1.05;
      return cueFilter === "overflow" ? isOver : !isOver;
    });
  }, [cues, cueFilter]);

  const activeCue = useMemo(
    () =>
      cues.find((c) => playheadSec >= c.startSec && playheadSec <= c.endSec) ??
      cues.find((c) => c.id === selectedCueId) ??
      null,
    [cues, playheadSec, selectedCueId]
  );

  // OpenFilm-inspired High-DPI 4-Track Canvas Renderer
  const pxPerSec = 52 * zoom;
  const timelineWidth = Math.max(920, Math.ceil(totalDurationSec * pxPerSec) + 80);
  const RULER_H = 24;
  const TRACK_H = 42;
  const TRACK_GAP = 6;
  const CANVAS_H = RULER_H + 4 * (TRACK_H + TRACK_GAP) + 8;

  const trackY = useCallback(
    (idx: number) => RULER_H + 4 + idx * (TRACK_H + TRACK_GAP),
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(timelineWidth * dpr);
    canvas.height = Math.floor(CANVAS_H * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = isDark ? "#0A0F18" : "#F8FAFC";
    ctx.fillRect(0, 0, timelineWidth, CANVAS_H);

    // Ruler strip
    ctx.fillStyle = isDark ? "#0F1623" : "#F1F5F9";
    ctx.fillRect(0, 0, timelineWidth, RULER_H);
    ctx.strokeStyle = isDark ? "#1E293B" : "#E2E8F0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(timelineWidth, RULER_H + 0.5);
    ctx.stroke();

    // Ticks
    const majorStep = zoom >= 1.8 ? 2 : 5;
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let s = 0; s <= Math.ceil(totalDurationSec); s++) {
      const x = Math.round(s * pxPerSec) + 0.5;
      const isMajor = s % majorStep === 0;
      ctx.strokeStyle = isDark
        ? isMajor
          ? "#334155"
          : "#1E293B"
        : isMajor
          ? "#94A3B8"
          : "#CBD5E1";
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? RULER_H - 10 : RULER_H - 5);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();

      if (isMajor) {
        ctx.fillStyle = isDark ? "#64748B" : "#475569";
        const label = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
        ctx.fillText(label, x + 4, 13);

        ctx.strokeStyle = isDark ? "rgba(30,41,59,0.45)" : "rgba(203,213,225,0.5)";
        ctx.beginPath();
        ctx.moveTo(x, RULER_H);
        ctx.lineTo(x, CANVAS_H);
        ctx.stroke();
      }
    }

    // Track lane backgrounds
    for (let i = 0; i < 4; i++) {
      const y = trackY(i);
      ctx.fillStyle = isDark ? "rgba(15,23,42,0.55)" : "rgba(241,245,249,0.85)";
      ctx.fillRect(0, y, timelineWidth, TRACK_H);
      ctx.strokeStyle = isDark ? "rgba(30,41,59,0.65)" : "rgba(226,232,240,0.9)";
      ctx.strokeRect(0, y + 0.5, timelineWidth, TRACK_H - 1);
    }

    // Track 0: V1 Video Filmstrip
    const vY = trackY(0) + 4;
    const vH = TRACK_H - 8;
    const vW = Math.min(timelineWidth - 16, videoDurationSec * pxPerSec);
    ctx.fillStyle = isDark ? "#131C2E" : "#CBD5E1";
    ctx.beginPath();
    ctx.roundRect(0, vY, vW, vH, 6);
    ctx.fill();
    ctx.strokeStyle = isDark ? "#334155" : "#94A3B8";
    ctx.stroke();
    const frameW = 58;
    for (let fx = 4; fx < vW - 10; fx += frameW) {
      const w = Math.min(frameW - 4, vW - fx - 4);
      ctx.fillStyle = isDark ? "#1E293B" : "#94A3B8";
      ctx.fillRect(fx, vY + 3, w, vH - 6);
      ctx.fillStyle = isDark ? "rgba(148,163,184,0.16)" : "rgba(255,255,255,0.4)";
      ctx.fillRect(fx + 4, vY + 7, w - 8, vH - 14);
    }

    // Track 1: A1 Original Audio Waveform (with ducking dips under cues)
    const a1Y = trackY(1) + 4;
    const a1H = TRACK_H - 8;
    const a1Mid = a1Y + a1H / 2;
    const origPeaks = syntheticPeaksForSeed("orig-audio-track", Math.max(80, Math.floor(vW / 4)));
    ctx.fillStyle =
      origMuted || origVolume <= 0.01
        ? "rgba(100,116,139,0.18)"
        : isDark
          ? "rgba(100,116,139,0.52)"
          : "rgba(100,116,139,0.45)";
    for (let i = 0; i < origPeaks.length; i++) {
      const bx = i * 4 + 2;
      if (bx > vW) break;
      const tSec = bx / pxPerSec;
      const underCue = cues.some((c) => tSec >= c.startSec && tSec <= c.endSec);
      const duckScale = underCue ? Math.max(0.22, origVolume) : 0.9;
      const amp = origPeaks[i] * (a1H * 0.44) * duckScale;
      ctx.fillRect(bx, a1Mid - amp, 2, amp * 2);
    }

    // Track 2: A2 Dubbed Voice Clips
    const a2Y = trackY(2) + 3;
    const a2H = TRACK_H - 6;
    const a2Mid = a2Y + a2H / 2;
    for (const cue of cues) {
      const x = cue.startSec * pxPerSec;
      const slotSec = Math.max(MIN_CUE_DURATION, cue.endSec - cue.startSec);
      const isReady = cue.status === "ready" && Boolean(cue.audioBase64 || cue.audioUrl);
      const durSec = cue.actualDurationSec ?? slotSec;
      const isOverflow = isReady && durSec > slotSec * 1.05;
      const w = Math.max(20, slotSec * pxPerSec);
      const isSelected = cue.id === selectedCueId;
      const isHovered = cue.id === hoverCueId;

      ctx.save();
      ctx.fillStyle = !isReady
        ? isDark
          ? "rgba(30,41,59,0.45)"
          : "rgba(226,232,240,0.65)"
        : dubMuted
          ? "rgba(51,65,85,0.4)"
          : isOverflow
            ? "rgba(99,102,241,0.34)"
            : "rgba(20,184,166,0.26)";
      ctx.beginPath();
      ctx.roundRect(x, a2Y, w, a2H, 6);
      ctx.fill();

      if (!isReady) {
        ctx.setLineDash([4, 3]);
      }
      ctx.strokeStyle = isSelected
        ? "#2DD4BF"
        : !isReady
          ? isHovered
            ? "#94A3B8"
            : "#475569"
          : isOverflow
            ? "#818CF8"
            : "#14B8A6";
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
      ctx.setLineDash([]);

      // Mirrored waveform inside clip (muted ghost waveform if not yet synthesized)
      const peaks =
        isReady && cue.peaks?.length
          ? cue.peaks
          : syntheticPeaksForSeed(cue.id, 36);
      const barStep = Math.max(3, (w - 10) / peaks.length);
      ctx.fillStyle = !isReady
        ? "rgba(100,116,139,0.26)"
        : isOverflow
          ? "rgba(165,180,252,0.72)"
          : "rgba(94,234,212,0.78)";
      for (let i = 0; i < peaks.length; i++) {
        const bx = x + 5 + i * barStep;
        if (bx > x + w - 5) break;
        const amp = peaks[i] * (a2H * (isReady ? 0.36 : 0.22));
        ctx.fillRect(bx, a2Mid - amp, Math.max(1.5, barStep * 0.55), amp * 2);
      }

      // Trim handles on selected or hovered clip (Select mode)
      if ((isSelected || isHovered) && timelineTool === "select" && w >= 24) {
        ctx.fillStyle = isSelected ? "#2DD4BF" : "rgba(148,163,184,0.85)";
        ctx.fillRect(x + 1.5, a2Y + 6, 3, a2H - 12);
        ctx.fillRect(x + w - 4.5, a2Y + 6, 3, a2H - 12);
      }

      // Clip text label
      ctx.beginPath();
      ctx.rect(x + 7, a2Y, w - 14, a2H);
      ctx.clip();
      ctx.fillStyle = !isReady
        ? isDark
          ? "#94A3B8"
          : "#475569"
        : isDark
          ? "#F8FAFC"
          : "#0F172A";
      ctx.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      const prefix = !isReady ? (isZh ? "[待合成] " : "[Pending] ") : "";
      ctx.fillText(prefix + cue.text, x + 7, a2Y + 13);
      ctx.restore();
    }

    // Track 3: T1 Subtitle Blocks
    const t1Y = trackY(3) + 7;
    const t1H = TRACK_H - 14;
    for (const cue of cues) {
      const x = cue.startSec * pxPerSec;
      const w = Math.max(20, Math.max(MIN_CUE_DURATION, cue.endSec - cue.startSec) * pxPerSec);
      const isSelected = cue.id === selectedCueId;
      const isHovered = cue.id === hoverCueId;
      ctx.fillStyle = isSelected
        ? "rgba(20,184,166,0.22)"
        : isDark
          ? "rgba(30,41,59,0.9)"
          : "rgba(226,232,240,0.95)";
      ctx.beginPath();
      ctx.roundRect(x, t1Y, w, t1H, 5);
      ctx.fill();
      ctx.strokeStyle = isSelected
        ? "#14B8A6"
        : isHovered
          ? "#64748B"
          : isDark
            ? "#334155"
            : "#CBD5E1";
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.stroke();

      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 6, t1Y, w - 12, t1H);
      ctx.clip();
      ctx.fillStyle = isDark ? "#CBD5E1" : "#334155";
      ctx.font = "10px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(cue.text, x + 7, t1Y + 17);
      ctx.restore();
    }

    // Snap guide line (amber dashed)
    if (snapGuideSec !== null) {
      const sx = Math.round(snapGuideSec * pxPerSec) + 0.5;
      ctx.save();
      ctx.strokeStyle = "#F59E0B";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, RULER_H);
      ctx.lineTo(sx, CANVAS_H);
      ctx.stroke();
      ctx.restore();
    }

    // Razor hover cut line
    if (timelineTool === "razor" && hoverSec !== null) {
      const rx = Math.round(hoverSec * pxPerSec) + 0.5;
      ctx.save();
      ctx.strokeStyle = "#F43F5E";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(rx, trackY(2));
      ctx.lineTo(rx, trackY(3) + TRACK_H);
      ctx.stroke();
      ctx.restore();
    }

    // Glowing Teal Playhead
    const phX = Math.round(playheadSec * pxPerSec) + 0.5;
    ctx.strokeStyle = "#14B8A6";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(phX, 0);
    ctx.lineTo(phX, CANVAS_H);
    ctx.stroke();

    ctx.fillStyle = "#14B8A6";
    ctx.beginPath();
    ctx.moveTo(phX - 5, 0);
    ctx.lineTo(phX + 5, 0);
    ctx.lineTo(phX, 8);
    ctx.closePath();
    ctx.fill();
  }, [
    cues,
    playheadSec,
    selectedCueId,
    hoverCueId,
    hoverSec,
    snapGuideSec,
    timelineTool,
    pxPerSec,
    timelineWidth,
    totalDurationSec,
    videoDurationSec,
    origVolume,
    origMuted,
    dubMuted,
    zoom,
    isDark,
    isZh,
    trackY,
  ]);

  const seekToSec = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(totalDurationSec, sec));
      playheadRef.current = clamped;
      setPlayheadSec(clamped);
      stopActiveDubAudio();
      if (videoRef.current && videoUrl) {
        const videoTarget = Math.min(videoRef.current.duration || videoDurationSec, clamped);
        if (Number.isFinite(videoTarget)) {
          videoRef.current.currentTime = videoTarget;
        }
      }
      const hit = cuesRef.current.find((c) => clamped >= c.startSec && clamped <= c.endSec);
      if (hit) setSelectedCueId(hit.id);
      if (isPlayingRef.current) {
        syncDubAudioToTime(clamped, true);
      }
    },
    [totalDurationSec, videoDurationSec, videoUrl, stopActiveDubAudio, syncDubAudioToTime]
  );

  // Magnetic snapping helper
  const snapTimeSec = useCallback(
    (rawSec: number, excludeCueId?: string): { snapped: number; guide: number | null } => {
      const clamped = Math.max(0, rawSec);
      if (!snapEnabled) return { snapped: clamped, guide: null };
      const thresholdSec = 8 / pxPerSec;
      const targets: number[] = [0, playheadRef.current, Math.round(clamped)];
      for (const c of cuesRef.current) {
        if (c.id === excludeCueId) continue;
        targets.push(c.startSec, c.endSec);
      }
      let best = clamped;
      let bestDist = thresholdSec;
      let guide: number | null = null;
      for (const tVal of targets) {
        const d = Math.abs(clamped - tVal);
        if (d < bestDist) {
          bestDist = d;
          best = tVal;
          guide = tVal;
        }
      }
      return { snapped: Number(best.toFixed(3)), guide };
    },
    [snapEnabled, pxPerSec]
  );

  // Split a cue into two at splitSec (preserving synthesized audio via trimStartSec)
  const splitCueAtTime = useCallback(
    (cueId: string, splitSec: number): boolean => {
      const target = cuesRef.current.find((c) => c.id === cueId);
      if (!target) return false;
      const minSplit = target.startSec + 0.15;
      const maxSplit = target.endSec - 0.15;
      if (splitSec <= minSplit || splitSec >= maxSplit) {
        showNotice(
          isZh ? "剪切位置太靠近片段边缘" : "Split point is too close to clip edge",
          1800
        );
        return false;
      }
      const cutSec = Number(splitSec.toFixed(3));
      const totalSpan = Math.max(0.1, target.endSec - target.startSec);
      const ratio = (cutSec - target.startSec) / totalSpan;
      const [textA, textB] = splitTextByRatio(target.text, ratio);
      const [origA, origB] = target.originalText
        ? splitTextByRatio(target.originalText, ratio)
        : [undefined, undefined];
      const peaksA = target.peaks
        ? target.peaks.slice(0, Math.max(4, Math.round(target.peaks.length * ratio)))
        : undefined;
      const peaksB = target.peaks
        ? target.peaks.slice(Math.max(1, Math.round(target.peaks.length * ratio)))
        : undefined;

      const leftCue: DubbingCue = {
        ...target,
        endSec: cutSec,
        trimmed: true,
        text: textA,
        originalText: origA,
        peaks: peaksA,
      };
      const rightCue: DubbingCue = {
        ...target,
        id: `dub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        startSec: cutSec,
        trimStartSec: Number(((target.trimStartSec ?? 0) + (cutSec - target.startSec)).toFixed(3)),
        trimmed: true,
        text: textB,
        originalText: origB,
        peaks: peaksB,
      };

      stopActiveDubAudio();
      commitCues((prev) => {
        const idx = prev.findIndex((c) => c.id === cueId);
        if (idx === -1) return prev;
        const next = [...prev];
        next.splice(idx, 1, leftCue, rightCue);
        return next;
      });
      setSelectedCueId(rightCue.id);
      showNotice(isZh ? "已在当前位置分割片段" : "Clip split at playhead", 1500);
      return true;
    },
    [commitCues, isZh, showNotice, stopActiveDubAudio]
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const tNow = playheadRef.current;
    const selected = cuesRef.current.find(
      (c) => c.id === selectedCueId && tNow > c.startSec + 0.15 && tNow < c.endSec - 0.15
    );
    const target =
      selected ??
      cuesRef.current.find((c) => tNow > c.startSec + 0.15 && tNow < c.endSec - 0.15);
    if (!target) {
      showNotice(
        isZh
          ? "请先将播放头移到某条台词片段内部再分割"
          : "Move the playhead inside a clip to split it",
        2000
      );
      return;
    }
    splitCueAtTime(target.id, tNow);
  }, [selectedCueId, splitCueAtTime, isZh, showNotice]);

  const handleDeleteSelectedCue = useCallback(() => {
    if (!selectedCueId) return;
    stopActiveDubAudio();
    commitCues((prev) => prev.filter((c) => c.id !== selectedCueId));
    setSelectedCueId(null);
    showNotice(isZh ? "已删除选中片段" : "Deleted selected clip", 1400);
  }, [selectedCueId, commitCues, isZh, showNotice, stopActiveDubAudio]);

  const handleDuplicateSelectedCue = useCallback(() => {
    const src = cuesRef.current.find((c) => c.id === selectedCueId);
    if (!src) return;
    const dur = Math.max(MIN_CUE_DURATION, src.endSec - src.startSec);
    const copy: DubbingCue = {
      ...src,
      id: `dub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startSec: Number((src.endSec + 0.25).toFixed(3)),
      endSec: Number((src.endSec + 0.25 + dur).toFixed(3)),
    };
    commitCues((prev) => [...prev, copy].sort((a, b) => a.startSec - b.startSec));
    setSelectedCueId(copy.id);
    showNotice(isZh ? "已复制片段" : "Clip duplicated", 1400);
  }, [selectedCueId, commitCues, isZh, showNotice]);

  // Canvas hit-testing for A2 / T1 clips & ruler
  const hitTestCanvas = useCallback(
    (x: number, y: number) => {
      if (y <= RULER_H) {
        return { type: "scrub" as const };
      }
      const inA2 = y >= trackY(2) && y <= trackY(2) + TRACK_H;
      const inT1 = y >= trackY(3) && y <= trackY(3) + TRACK_H;
      if (inA2 || inT1) {
        // Iterate from last to first so top-most drawn clip wins
        for (let i = cuesRef.current.length - 1; i >= 0; i--) {
          const cue = cuesRef.current[i];
          const cx = cue.startSec * pxPerSec;
          const cw = Math.max(20, (cue.endSec - cue.startSec) * pxPerSec);
          if (x >= cx - 3 && x <= cx + cw + 3) {
            if (timelineTool === "razor") {
              return { type: "razor" as const, cue };
            }
            const handleZone = Math.min(8, cw * 0.25);
            if (x <= cx + handleZone) {
              return { type: "trim-left" as const, cue };
            }
            if (x >= cx + cw - handleZone) {
              return { type: "trim-right" as const, cue };
            }
            return { type: "move" as const, cue };
          }
        }
      }
      return { type: "scrub" as const };
    },
    [pxPerSec, timelineTool, trackY]
  );

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hit = hitTestCanvas(x, y);

    if (hit.type === "razor") {
      splitCueAtTime(hit.cue.id, x / pxPerSec);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (hit.type === "scrub") {
      dragStateRef.current = { mode: "scrub" };
      seekToSec(x / pxPerSec);
      return;
    }

    setSelectedCueId(hit.cue.id);
    dragStateRef.current = {
      mode: hit.type,
      cueId: hit.cue.id,
      originClientX: e.clientX,
      origStartSec: hit.cue.startSec,
      origEndSec: hit.cue.endSec,
      origTrimStartSec: hit.cue.trimStartSec ?? 0,
      snapshotBefore: cuesRef.current,
      didMutate: false,
    };
    setCanvasCursor(hit.type === "move" ? "grabbing" : "ew-resize");
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const drag = dragStateRef.current;

    if (!drag) {
      const hit = hitTestCanvas(x, y);
      setHoverSec(Math.max(0, x / pxPerSec));
      if (hit.type === "scrub") {
        setHoverCueId(null);
        setCanvasCursor(y <= RULER_H ? "ew-resize" : "default");
      } else if (hit.type === "razor") {
        setHoverCueId(hit.cue.id);
        setCanvasCursor("crosshair");
      } else if (hit.type === "move") {
        setHoverCueId(hit.cue.id);
        setCanvasCursor("grab");
      } else {
        setHoverCueId(hit.cue.id);
        setCanvasCursor("ew-resize");
      }
      return;
    }

    if (drag.mode === "scrub") {
      seekToSec(x / pxPerSec);
      return;
    }

    const deltaSec = (e.clientX - drag.originClientX) / pxPerSec;
    if (Math.abs(deltaSec) > 0.005) {
      drag.didMutate = true;
    }

    if (drag.mode === "move") {
      const span = drag.origEndSec - drag.origStartSec;
      const rawStart = Math.max(0, drag.origStartSec + deltaSec);
      const snapStart = snapTimeSec(rawStart, drag.cueId);
      const snapEnd = snapTimeSec(rawStart + span, drag.cueId);
      let finalStart = rawStart;
      let guide: number | null = null;
      if (snapStart.guide !== null) {
        finalStart = snapStart.snapped;
        guide = snapStart.guide;
      } else if (snapEnd.guide !== null) {
        finalStart = Math.max(0, Number((snapEnd.snapped - span).toFixed(3)));
        guide = snapEnd.guide;
      } else {
        finalStart = Number(rawStart.toFixed(3));
      }
      setSnapGuideSec(guide);
      const finalEnd = Number((finalStart + span).toFixed(3));
      setCues((prev) =>
        prev.map((c) =>
          c.id === drag.cueId ? { ...c, startSec: finalStart, endSec: finalEnd } : c
        )
      );
      return;
    }

    if (drag.mode === "trim-left") {
      const maxStart = drag.origEndSec - MIN_CUE_DURATION;
      const rawStart = Math.max(0, Math.min(maxStart, drag.origStartSec + deltaSec));
      const { snapped, guide } = snapTimeSec(rawStart, drag.cueId);
      const finalStart = Math.max(0, Math.min(maxStart, snapped));
      setSnapGuideSec(guide);
      const trimDelta = finalStart - drag.origStartSec;
      setCues((prev) =>
        prev.map((c) =>
          c.id === drag.cueId
            ? {
                ...c,
                startSec: Number(finalStart.toFixed(3)),
                trimStartSec: Math.max(0, Number((drag.origTrimStartSec + trimDelta).toFixed(3))),
                trimmed: true,
              }
            : c
        )
      );
      return;
    }

    if (drag.mode === "trim-right") {
      const minEnd = drag.origStartSec + MIN_CUE_DURATION;
      const rawEnd = Math.max(minEnd, drag.origEndSec + deltaSec);
      const { snapped, guide } = snapTimeSec(rawEnd, drag.cueId);
      const finalEnd = Math.max(minEnd, snapped);
      setSnapGuideSec(guide);
      setCues((prev) =>
        prev.map((c) =>
          c.id === drag.cueId
            ? { ...c, endSec: Number(finalEnd.toFixed(3)), trimmed: true }
            : c
        )
      );
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    setSnapGuideSec(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag && drag.mode !== "scrub" && drag.didMutate) {
      pushUndoSnapshot(drag.snapshotBefore);
      stopActiveDubAudio();
    }
    setCanvasCursor("default");
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const hit = hitTestCanvas(e.clientX - rect.left, e.clientY - rect.top);
    if (hit.type !== "scrub") {
      setSelectedCueId(hit.cue.id);
      seekToSec(hit.cue.startSec);
    }
  };

  const handleCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom((z) => Math.max(0.5, Math.min(4.0, Number((z + factor).toFixed(2)))));
    }
  };

  const handleVideoFile = (file: File) => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    stopActiveDubAudio();
    setVideoUrl(URL.createObjectURL(file));
    setVideoName(file.name);
    setIsPlaying(false);
    setPlayheadSec(0);
    playheadRef.current = 0;
  };

  const handleSrtFile = async (file: File) => {
    const parsed = parseSrt(await file.text());
    if (parsed.length > 0) {
      commitCues(() => parsed);
      setSelectedCueId(parsed[0].id);
      showNotice(isZh ? `已导入 ${parsed.length} 条字幕` : `Imported ${parsed.length} cues`);
    }
  };

  const synthesizeSingleCue = useCallback(
    async (cue: DubbingCue): Promise<DubbingCue> => {
      setCues((prev) =>
        prev.map((c) =>
          c.id === cue.id ? { ...c, status: "synthesizing", error: undefined } : c
        )
      );
      try {
        const slotSec = Math.max(0.4, cue.endSec - cue.startSec);
        let effRate = rate;
        if (autoFitSpeed && cue.actualDurationSec && cue.actualDurationSec > slotSec * 1.05) {
          const boostPct = Math.min(40, Math.round((cue.actualDurationSec / slotSec - 1) * 100));
          effRate = `+${boostPct}%`;
        }
        const res = await synthesizeDocumentBridge({
          title: `dub-${cue.id}`,
          markdown: cue.text,
          defaultVoice: voice,
          defaultRate: effRate,
          defaultPitch: "+0Hz",
        });

        let actualDurationSec = res.summary.durationSecs || slotSec;
        let peaks: number[] | undefined;
        let audioUrl = res.audioUrl;

        if (res.audioBase64) {
          const bytes = base64ToUint8Array(res.audioBase64);
          const mime = detectAudioMimeFromBytes(bytes);
          const blobUrl = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: mime }));
          blobUrlsRef.current.push(blobUrl);
          audioUrl = blobUrl;

          const decoded = await decodeCueAudioBuffer(res.audioBase64);
          if (decoded) {
            actualDurationSec = Number(decoded.duration.toFixed(2));
            peaks = extractWaveformPeaks(decoded.getChannelData(0), 48);
          }
        } else if (res.isSimulated) {
          // Browser preview fallback: generate audible soft tone cadence so preview playback still works
          const ctx = ensureAudioContext();
          const sr = 24000;
          const dur = Math.max(1.0, actualDurationSec);
          const total = Math.floor(sr * dur);
          const buf = ctx.createBuffer(1, total, sr);
          const ch = buf.getChannelData(0);
          for (let i = 0; i < total; i++) {
            const tSec = i / sr;
            const env =
              (0.5 + 0.5 * Math.sin(2 * Math.PI * 4.2 * tSec)) *
              Math.min(1, tSec / 0.06) *
              Math.min(1, (dur - tSec) / 0.08);
            ch[i] =
              (Math.sin(2 * Math.PI * 220 * tSec) * 0.14 +
                Math.sin(2 * Math.PI * 440 * tSec) * 0.05) *
              env;
          }
          const wavBlob = encodeMonoWav(ch, sr);
          const blobUrl = URL.createObjectURL(wavBlob);
          blobUrlsRef.current.push(blobUrl);
          audioUrl = blobUrl;
          peaks = extractWaveformPeaks(ch, 48);
          actualDurationSec = Number(dur.toFixed(2));
        }

        const updated: DubbingCue = {
          ...cue,
          audioBase64: res.audioBase64 || undefined,
          audioUrl,
          actualDurationSec,
          peaks,
          trimStartSec: 0,
          trimmed: false,
          status: "ready",
          error: undefined,
        };
        setCues((prev) => prev.map((c) => (c.id === cue.id ? updated : c)));
        return updated;
      } catch (err) {
        const failed: DubbingCue = {
          ...cue,
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        };
        setCues((prev) => prev.map((c) => (c.id === cue.id ? failed : c)));
        showNotice(
          `${isZh ? "合成失败" : "Synthesis failed"}: ${failed.error}`,
          3500
        );
        return failed;
      }
    },
    [voice, rate, autoFitSpeed, decodeCueAudioBuffer, ensureAudioContext, isZh, showNotice]
  );

  const handleSynthesizeAll = async () => {
    if (cues.length === 0) return;
    ensureAudioContext();
    setSynthesizingAll(true);
    try {
      let okCount = 0;
      for (const cue of cues) {
        if (!cue.text.trim()) continue;
        const res = await synthesizeSingleCue(cue);
        if (res.status === "ready") okCount++;
      }
      if (okCount > 0) {
        showNotice(
          isZh
            ? `已完成 ${okCount} 条配音合成，按 Space 即可同步试听！`
            : `Synthesized ${okCount} cues — press Space to preview!`
        );
      }
    } finally {
      setSynthesizingAll(false);
    }
  };

  const handleExportSrt = () => {
    const srt = cues
      .map((c, idx) => {
        const body = c.originalText ? `${c.originalText}\n${c.text}` : c.text;
        return `${idx + 1}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${body}\n`;
      })
      .join("\n");
    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${videoName.replace(/\.[^.]+$/, "")}-dubbed.srt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  const handlePlayToggle = useCallback(() => {
    // Unlock Web Audio immediately inside user gesture
    ensureAudioContext();

    const v = videoRef.current;
    const hasAudibleOrig = Boolean(videoUrl) && !origMuted && origVolume > 0.01;
    const hasAudibleDub = cueStats.ready > 0 && !dubMuted && dubVolume > 0.01;

    if (v && videoUrl) {
      if (v.paused || v.ended) {
        if (!hasAudibleOrig && !hasAudibleDub) {
          showNotice(
            cueStats.ready === 0
              ? isZh
                ? "尚无配音音频且原片人声为 0%，请先点击「一键合成配音」或调高原片音量"
                : "No synthesized dubbing and original audio is 0%. Click Synthesize All or raise Orig volume."
              : isZh
                ? "配音与原片均已静音，请取消静音或调高音量"
                : "Both dubbing and original audio are muted.",
            3800
          );
        }
        // If at end of video/timeline, restart from 0
        if (v.ended || v.currentTime >= (v.duration || videoDurationSec) - 0.1) {
          v.currentTime = 0;
          playheadRef.current = 0;
          setPlayheadSec(0);
        }
        v.volume = origMuted ? 0 : origVolume;
        stopActiveDubAudio();
        void v.play().catch(() => {});
        setIsPlaying(true);
        syncDubAudioToTime(v.currentTime, true);
      } else {
        v.pause();
        stopActiveDubAudio();
        setIsPlaying(false);
      }
      return;
    }

    // Audio-only timeline playback when no video is loaded
    if (isPlayingRef.current) {
      stopActiveDubAudio();
      setIsPlaying(false);
    } else {
      if (!hasAudibleDub) {
        showNotice(
          cueStats.ready === 0
            ? isZh
              ? "当前台词尚未合成配音，请先点击右上角「一键合成配音」"
              : "Cues are not synthesized yet. Click Synthesize All first."
            : isZh
              ? "配音主轨当前已静音，请取消静音或调高配音音量"
              : "Dubbed track is muted.",
          3600
        );
      }
      if (playheadRef.current >= totalDurationSec - 0.15) {
        playheadRef.current = 0;
        setPlayheadSec(0);
      }
      stopActiveDubAudio();
      setIsPlaying(true);
      syncDubAudioToTime(playheadRef.current, true);
    }
  }, [
    ensureAudioContext,
    videoUrl,
    origMuted,
    origVolume,
    cueStats.ready,
    dubMuted,
    dubVolume,
    videoDurationSec,
    totalDurationSec,
    isZh,
    showNotice,
    stopActiveDubAudio,
    syncDubAudioToTime,
  ]);

  // Unified 60fps playback & audio sync loop (both video mode and audio-only mode)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const v = videoRef.current;
      if (v && videoUrl) {
        const tNow = v.currentTime;
        playheadRef.current = tNow;
        setPlayheadSec(tNow);
        const active = cuesRef.current.find((c) => tNow >= c.startSec && tNow <= c.endSec);
        if (active) setSelectedCueId(active.id);
        syncDubAudioToTime(tNow, !v.paused && !v.ended);
        if (v.ended) {
          stopActiveDubAudio();
          setIsPlaying(false);
          return;
        }
      } else {
        const next = playheadRef.current + dt;
        if (next >= totalDurationSec) {
          playheadRef.current = 0;
          setPlayheadSec(0);
          stopActiveDubAudio();
          setIsPlaying(false);
          return;
        }
        playheadRef.current = next;
        setPlayheadSec(next);
        const active = cuesRef.current.find((c) => next >= c.startSec && next <= c.endSec);
        if (active) setSelectedCueId(active.id);
        syncDubAudioToTime(next, true);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, videoUrl, totalDurationSec, syncDubAudioToTime, stopActiveDubAudio]);

  // OpenFilm-style keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pasteModalOpen) {
        if (e.key === "Escape") setPasteModalOpen(false);
        return;
      }
      if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      if (isEditableElement(e.target)) return;

      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      // Undo / Redo
      if (mod && lower === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && lower === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      // Split at playhead (Cmd/Ctrl+B or S)
      if ((mod && lower === "b") || (!mod && lower === "s")) {
        e.preventDefault();
        handleSplitAtPlayhead();
        return;
      }
      // Duplicate selected cue (Cmd/Ctrl+D)
      if (mod && lower === "d") {
        e.preventDefault();
        handleDuplicateSelectedCue();
        return;
      }

      if (mod) return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          handlePlayToggle();
          break;
        case "v":
        case "V":
          e.preventDefault();
          setTimelineTool("select");
          break;
        case "c":
        case "C":
          e.preventDefault();
          setTimelineTool("razor");
          break;
        case "n":
        case "N":
          e.preventDefault();
          setSnapEnabled((s) => {
            const next = !s;
            showNotice(
              isZh
                ? `磁性吸附已${next ? "开启" : "关闭"}`
                : `Snapping ${next ? "ON" : "OFF"}`,
              1200
            );
            return next;
          });
          break;
        case "j":
        case "J":
          e.preventDefault();
          seekToSec(playheadRef.current - 1);
          break;
        case "k":
        case "K":
          e.preventDefault();
          if (isPlayingRef.current) handlePlayToggle();
          break;
        case "l":
        case "L":
          e.preventDefault();
          seekToSec(playheadRef.current + 1);
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekToSec(playheadRef.current - (e.shiftKey ? 1 : 0.1));
          break;
        case "ArrowRight":
          e.preventDefault();
          seekToSec(playheadRef.current + (e.shiftKey ? 1 : 0.1));
          break;
        case "Home":
        case "0":
          e.preventDefault();
          seekToSec(0);
          break;
        case "[": {
          e.preventDefault();
          const prevCue = [...cuesRef.current]
            .sort((a, b) => a.startSec - b.startSec)
            .reverse()
            .find((c) => c.startSec < playheadRef.current - 0.15);
          if (prevCue) {
            setSelectedCueId(prevCue.id);
            seekToSec(prevCue.startSec);
          }
          break;
        }
        case "]": {
          e.preventDefault();
          const nextCue = [...cuesRef.current]
            .sort((a, b) => a.startSec - b.startSec)
            .find((c) => c.startSec > playheadRef.current + 0.15);
          if (nextCue) {
            setSelectedCueId(nextCue.id);
            seekToSec(nextCue.startSec);
          }
          break;
        }
        case "Delete":
        case "Backspace":
          e.preventDefault();
          handleDeleteSelectedCue();
          break;
        case "m":
        case "M":
          e.preventDefault();
          setDubMuted((m) => !m);
          break;
        case "=":
        case "+":
          e.preventDefault();
          setZoom((z) => Math.min(4.0, Number((z + 0.25).toFixed(2))));
          break;
        case "-":
          e.preventDefault();
          setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
          break;
        case "?":
          e.preventDefault();
          setShortcutsOpen((o) => !o);
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    pasteModalOpen,
    shortcutsOpen,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDuplicateSelectedCue,
    handlePlayToggle,
    handleDeleteSelectedCue,
    seekToSec,
    isZh,
    showNotice,
  ]);

  const handleExportAlignedWav = async () => {
    const readyCues = cues.filter((c) => c.audioBase64);
    if (readyCues.length === 0) return;
    setExportingWav(true);
    try {
      const sampleRate = 24000;
      const decodeCtx = new AudioContext({ sampleRate });
      const decoded: Array<{
        startSec: number;
        trimStartSec: number;
        durationSec?: number;
        buf: AudioBuffer;
      }> = [];
      let totalDur = 1;
      for (const cue of readyCues) {
        const buf = await decodeCtx.decodeAudioData(
          base64ToArrayBuffer(cue.audioBase64!).slice(0)
        );
        const trimStart = Math.max(0, Math.min(buf.duration, cue.trimStartSec ?? 0));
        const maxDur = cue.trimmed
          ? Math.min(buf.duration - trimStart, Math.max(0.05, cue.endSec - cue.startSec))
          : buf.duration - trimStart;
        decoded.push({
          startSec: cue.startSec,
          trimStartSec: trimStart,
          durationSec: maxDur,
          buf,
        });
        totalDur = Math.max(totalDur, cue.startSec + maxDur + 0.5);
      }
      await decodeCtx.close();

      const offline = new OfflineAudioContext(1, Math.ceil(totalDur * sampleRate), sampleRate);
      for (const item of decoded) {
        if ((item.durationSec ?? 0) <= 0.01) continue;
        const src = offline.createBufferSource();
        src.buffer = item.buf;
        src.connect(offline.destination);
        src.start(item.startSec, item.trimStartSec, item.durationSec);
      }
      const rendered = await offline.startRendering();
      const wavBlob = encodeMonoWav(rendered.getChannelData(0), sampleRate);
      const url = URL.createObjectURL(wavBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${videoName.replace(/\.[^.]+$/, "")}-dubbed-aligned.wav`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setExportingWav(false);
    }
  };

  // Used to trigger re-render of Undo/Redo button disabled states
  void historyVersion;
  const canUndo = undoStackRef.current.length > 0;
  const canRedo = redoStackRef.current.length > 0;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {/* Top Toolbar (48px Pro NLE Bar) */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? "返回场景中心" : "Back"}</span>
          </button>
          <div className="flex items-center gap-1.5">
            <Film className="h-4 w-4 text-teal-400" />
            <span className="text-sm font-semibold">
              {isZh ? "视频翻译配音工作台" : "Video Dubbing Studio"}
            </span>
          </div>
          <span className="hidden max-w-[200px] truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-ctrl)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)] md:inline-block">
            {videoName}
          </span>
          {notice && (
            <span className="rounded-md bg-teal-500/15 px-2.5 py-0.5 text-[11px] font-medium text-teal-300">
              {notice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <VoicePickerDropdown
            voices={allVoices}
            myVoices={myVoices}
            onOpenRecordMyVoice={onOpenRecordMyVoice}
            onOpenCloudSettings={onOpenCloudSettings}
            favoriteVoices={favoriteVoices}
            favoriteVoiceIds={favoriteVoiceIds}
            recentVoices={recentVoices}
            recommendedVoices={recommendedVoices}
            otherVoices={otherVoices}
            voiceAliases={voiceAliases}
            locale={locale}
            selectedVoice={voice}
            onSelect={setVoice}
            onPreview={onPreviewVoice}
            onToggleFavorite={onToggleFavoriteVoice}
            loadingPreviewVoice={loadingPreviewVoice}
            playingPreviewVoice={playingPreviewVoice}
            recentLabel={t.recentVoicesGroup}
            recommendedLabel={t.recommendedGroup}
            allVoicesLabel={t.allVoicesGroup}
            isDark={isDark}
          />

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={autoFitSpeed}
              onChange={(e) => setAutoFitSpeed(e.target.checked)}
              className="h-3.5 w-3.5 accent-teal-500"
            />
            <span>{isZh ? "自动语速对齐" : "Auto-Fit Speed"}</span>
          </label>

          <button
            type="button"
            disabled={synthesizingAll || cues.length === 0}
            onClick={() => void handleSynthesizeAll()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-teal-500 disabled:opacity-50"
          >
            {synthesizingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "一键合成配音" : "Synthesize All"}</span>
          </button>

          <button
            type="button"
            disabled={exportingWav || cueStats.ready === 0}
            onClick={() => void handleExportAlignedWav()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
          >
            {exportingWav ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "导出对齐 WAV" : "Export WAV"}</span>
          </button>
        </div>
      </header>

      {/* Upper Split: Cinema Video Stage (Left) + Cue Inspector (Right) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
        {/* Left: Cinema Video Stage */}
        <div
          className="flex min-h-0 flex-col justify-between gap-2.5 border-b p-3.5 lg:col-span-6 lg:border-b-0 lg:border-r"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {isZh ? "影院预览区 · Cinema Stage" : "Cinema Video Stage"}
            </span>
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
            >
              <Upload className="h-3 w-3" />
              <span>{videoUrl ? (isZh ? "更换视频" : "Replace") : isZh ? "导入视频" : "Import Video"}</span>
            </button>
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleVideoFile(f);
              }}
            />
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-ctrl)] bg-[#06090F]">
            {videoUrl ? (
              <video
                ref={videoRef}
                src={videoUrl}
                onLoadedMetadata={(e) => {
                  e.currentTarget.volume = origMuted ? 0 : origVolume;
                  setVideoDurationSec(Math.max(5, e.currentTarget.duration || 20));
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => {
                  setIsPlaying(false);
                  stopActiveDubAudio();
                }}
                onEnded={() => {
                  setIsPlaying(false);
                  stopActiveDubAudio();
                }}
                onSeeked={() => {
                  stopActiveDubAudio();
                  if (videoRef.current && !videoRef.current.paused) {
                    syncDubAudioToTime(videoRef.current.currentTime, true);
                  }
                }}
                className="h-full max-h-[300px] w-full object-contain"
              />
            ) : (
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="flex h-full min-h-[210px] w-full flex-col items-center justify-center gap-2 px-6 text-center transition hover:bg-white/[0.02]"
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-teal-500/30 bg-teal-500/10">
                  <Film className="h-5 w-5 text-teal-400" />
                </div>
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  {isZh
                    ? "导入本地视频（MP4 / MOV / WebM）或直接用下方 SRT 时间轴配音"
                    : "Import local video or dub directly from the SRT timeline below"}
                </div>
              </button>
            )}

            {/* Floating Bilingual Subtitle Bar */}
            {activeCue && (
              <div className="pointer-events-none absolute inset-x-6 bottom-3 rounded-lg border border-white/10 bg-black/75 px-3.5 py-2 text-center backdrop-blur-md">
                {activeCue.originalText && (
                  <div className="text-[11px] text-slate-300/90">
                    {activeCue.originalText}
                  </div>
                )}
                <div className="text-xs font-semibold text-white">
                  {activeCue.text}
                </div>
              </div>
            )}
          </div>

          {/* Sleek Transport & Dual Volume Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePlayToggle}
                title={isZh ? "播放/暂停 (Space)" : "Play/Pause (Space)"}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-600 text-white hover:bg-teal-500"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              </button>
              <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                {formatTimecode(playheadSec)} / {formatTimecode(totalDurationSec)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">
                  {isZh ? "原片人声" : "Orig"}
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={origVolume}
                  onChange={(e) => setOrigVolume(Number(e.target.value))}
                  className="w-16 accent-slate-400"
                />
                <span className="w-7 font-mono text-[10px] text-[var(--text-secondary)]">
                  {Math.round(origVolume * 100)}%
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--text-muted)]">
                  {isZh ? "配音音量" : "Dub"}
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={dubVolume}
                  onChange={(e) => setDubVolume(Number(e.target.value))}
                  className="w-16 accent-teal-500"
                />
                <span className="w-7 font-mono text-[10px] text-teal-400">
                  {Math.round(dubVolume * 100)}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Timecoded Cue Inspector */}
        <div className="flex min-h-0 flex-col lg:col-span-6">
          <div
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center gap-1.5">
              <span className="mr-1 text-xs font-semibold">
                {isZh ? "时间码台词" : "Dubbing Cues"}
              </span>
              {(
                [
                  { id: "all" as const, label: isZh ? `全部 ${cueStats.total}` : `All ${cueStats.total}` },
                  { id: "fit" as const, label: isZh ? `已对齐 ${cueStats.aligned}` : `Aligned ${cueStats.aligned}` },
                  { id: "overflow" as const, label: isZh ? `语速偏长 ${cueStats.overflow}` : `Overflow ${cueStats.overflow}` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCueFilter(tab.id)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                    cueFilter === tab.id
                      ? tab.id === "overflow"
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-teal-500/20 text-teal-300"
                      : "bg-[var(--bg-ctrl)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => srtInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-1 text-[10px] hover:bg-[var(--bg-hover)]"
              >
                <Upload className="h-3 w-3" />
                <span>SRT</span>
              </button>
              <input
                ref={srtInputRef}
                type="file"
                accept=".srt,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleSrtFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setPasteSrtText("");
                  setPasteModalOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-1 text-[10px] hover:bg-[var(--bg-hover)]"
              >
                <FileText className="h-3 w-3" />
                <span>{isZh ? "粘贴" : "Paste"}</span>
              </button>
              <button
                type="button"
                onClick={handleExportSrt}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-1 text-[10px] hover:bg-[var(--bg-hover)]"
                title={isZh ? "导出双语 SRT 字幕" : "Export SRT"}
              >
                <Download className="h-3 w-3" />
                <span>{isZh ? "导出 SRT" : "SRT"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const lastEnd = cues.length > 0 ? cues[cues.length - 1].endSec + 0.6 : 0.5;
                  const newCue: DubbingCue = {
                    id: `dub-${Date.now()}`,
                    startSec: lastEnd,
                    endSec: lastEnd + 3.2,
                    text: isZh ? "新的配音台词..." : "New dubbed line...",
                    status: "idle",
                  };
                  commitCues((prev) => [...prev, newCue]);
                  setSelectedCueId(newCue.id);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-[10px] text-teal-400 hover:bg-teal-500/20"
              >
                <Plus className="h-3 w-3" />
                <span>{isZh ? "加一条" : "Add"}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
            {filteredCues.map((cue, idx) => {
              const slotSec = Math.max(0.2, cue.endSec - cue.startSec);
              const isReady = cue.status === "ready" && Boolean(cue.audioBase64 || cue.audioUrl);
              const durSec = cue.actualDurationSec ?? slotSec;
              const isOverflow = isReady && durSec > slotSec * 1.05;
              const suggestedSpeed = (durSec / slotSec).toFixed(1);
              const selected = cue.id === selectedCueId;
              return (
                <div
                  key={cue.id}
                  onClick={() => {
                    setSelectedCueId(cue.id);
                    seekToSec(cue.startSec);
                  }}
                  className={`cursor-pointer rounded-xl border p-2.5 transition ${
                    selected
                      ? "border-teal-500/70 bg-teal-500/[0.06]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-panel)] hover:border-[var(--border-ctrl)]"
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--text-muted)]">
                      <span className="rounded bg-[var(--bg-ctrl)] px-1.5 py-0.5 font-semibold text-teal-400">
                        #{String(idx + 1).padStart(2, "0")}
                      </span>
                      <span>
                        {formatTimecode(cue.startSec)} → {formatTimecode(cue.endSec)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {/* Status & Duration Fit Badge */}
                      {cue.status === "synthesizing" ? (
                        <span className="inline-flex items-center gap-1 rounded bg-teal-500/15 px-1.5 py-0.5 font-mono text-[10px] text-teal-300">
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          {isZh ? "合成中" : "Synth..."}
                        </span>
                      ) : cue.status === "error" ? (
                        <span
                          className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-400"
                          title={cue.error}
                        >
                          <AlertTriangle className="h-2.5 w-2.5" />
                          {isZh ? "合成失败" : "Error"}
                        </span>
                      ) : !isReady ? (
                        <span className="inline-flex items-center gap-1 rounded bg-slate-500/15 px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                          {isZh ? `待合成 · ${slotSec.toFixed(1)}s` : `Pending · ${slotSec.toFixed(1)}s`}
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            isOverflow
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-emerald-500/15 text-emerald-400"
                          }`}
                        >
                          {isOverflow ? (
                            <>
                              <AlertTriangle className="h-2.5 w-2.5" />
                              {durSec.toFixed(1)}s / {slotSec.toFixed(1)}s · {suggestedSpeed}x
                            </>
                          ) : (
                            <>
                              <Check className="h-2.5 w-2.5" />
                              {durSec.toFixed(1)}s / {slotSec.toFixed(1)}s
                            </>
                          )}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          ensureAudioContext();
                          void synthesizeSingleCue(cue);
                        }}
                        disabled={cue.status === "synthesizing"}
                        className="rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] p-1 text-teal-400 hover:bg-[var(--bg-hover)] disabled:opacity-45"
                        title={isZh ? "合成此句" : "Synthesize cue"}
                      >
                        {cue.status === "synthesizing" ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={!isReady}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isReady) return;
                          ensureAudioContext();
                          playCueFromOffset(
                            cue,
                            0,
                            cue.trimmed ? Math.max(0.1, cue.endSec - cue.startSec) : undefined
                          );
                        }}
                        className="rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                        title={isZh ? "试听此句" : "Preview cue"}
                      >
                        <Play className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          stopActiveDubAudio();
                          commitCues((prev) => prev.filter((c) => c.id !== cue.id));
                        }}
                        className="rounded-md p-1 text-[var(--text-muted)] hover:bg-rose-500/10 hover:text-rose-400"
                        title={isZh ? "删除" : "Delete"}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {cue.originalText && (
                    <div className="mb-1 truncate text-[10px] text-[var(--text-muted)]">
                      {cue.originalText}
                    </div>
                  )}
                  <input
                    type="text"
                    value={cue.text}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      setCues((prev) =>
                        prev.map((c) =>
                          c.id === cue.id
                            ? { ...c, text: e.target.value, status: "idle" }
                            : c
                        )
                      )
                    }
                    className="w-full rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-teal-500 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Full-Width OpenFilm-Style 4-Track Interactive NLE Timeline */}
      <div
        className="flex shrink-0 flex-col border-t"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* NLE Tool Strip (Select / Razor / Split / Duplicate / Delete / Undo / Redo / Snap / Shortcuts) */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setTimelineTool("select")}
              title={isZh ? "选择与拖拽工具 (V)" : "Select & Drag Tool (V)"}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                timelineTool === "select"
                  ? "bg-teal-500/20 text-teal-300 ring-1 ring-teal-500/40"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <MousePointer2 className="h-3 w-3" />
              <span>{isZh ? "选择" : "Select"}</span>
              <kbd className="rounded bg-black/25 px-1 font-mono text-[9px]">V</kbd>
            </button>

            <button
              type="button"
              onClick={() => setTimelineTool("razor")}
              title={isZh ? "剃刀剪切工具 (C)" : "Razor Cut Tool (C)"}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                timelineTool === "razor"
                  ? "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Scissors className="h-3 w-3" />
              <span>{isZh ? "剃刀" : "Razor"}</span>
              <kbd className="rounded bg-black/25 px-1 font-mono text-[9px]">C</kbd>
            </button>

            <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              title={isZh ? "在播放头处分割片段 (S / ⌘B)" : "Split Clip at Playhead (S / ⌘B)"}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Scissors className="h-3 w-3" />
              <span>{isZh ? "分割" : "Split"}</span>
              <kbd className="rounded bg-black/25 px-1 font-mono text-[9px]">S</kbd>
            </button>

            <button
              type="button"
              disabled={!selectedCueId}
              onClick={handleDuplicateSelectedCue}
              title={isZh ? "复制选中片段 (⌘D)" : "Duplicate Selected (⌘D)"}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <Copy className="h-3 w-3" />
              <span className="hidden sm:inline">{isZh ? "复制" : "Duplicate"}</span>
            </button>

            <button
              type="button"
              disabled={!selectedCueId}
              onClick={handleDeleteSelectedCue}
              title={isZh ? "删除选中片段 (Delete)" : "Delete Selected (Delete)"}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-rose-500/15 hover:text-rose-400 disabled:opacity-35"
            >
              <Trash2 className="h-3 w-3" />
            </button>

            <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              title={isZh ? "撤销 (⌘Z)" : "Undo (⌘Z)"}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              title={isZh ? "重做 (⇧⌘Z)" : "Redo (⇧⌘Z)"}
              className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-30"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>

            <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              title={isZh ? "磁性吸附开关 (N)" : "Toggle Magnetic Snapping (N)"}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                snapEnabled
                  ? "bg-amber-500/15 text-amber-300"
                  : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <Magnet className="h-3 w-3" />
              <span>{isZh ? "吸附" : "Snap"}</span>
              <kbd className="rounded bg-black/25 px-1 font-mono text-[9px]">N</kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              title={isZh ? "查看快捷键 (?)" : "Keyboard Shortcuts (?)"}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-1 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Keyboard className="h-3 w-3" />
              <span>{isZh ? "快捷键" : "Shortcuts"}</span>
              <kbd className="rounded bg-black/25 px-1 font-mono text-[9px]">?</kbd>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                className="rounded p-1 hover:bg-[var(--bg-hover)]"
                title={isZh ? "缩小 (-)" : "Zoom out (-)"}
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <input
                type="range"
                min={0.5}
                max={4.0}
                step={0.1}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-20 accent-teal-500"
              />
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4.0, Number((z + 0.25).toFixed(2))))}
                className="rounded p-1 hover:bg-[var(--bg-hover)]"
                title={isZh ? "放大 (+)" : "Zoom in (+)"}
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex min-h-0">
          {/* Track Headers */}
          <div
            className="w-36 shrink-0 border-r"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div
              className="flex items-center justify-between border-b px-3 font-mono text-[10px] text-[var(--text-muted)]"
              style={{ height: RULER_H, borderColor: "var(--border-subtle)" }}
            >
              <span>TIMELINE</span>
              <span>{Math.round(zoom * 100)}%</span>
            </div>
            <div className="space-y-[6px] py-1">
              <div
                className="flex items-center justify-between px-3 text-[11px] font-medium text-[var(--text-secondary)]"
                style={{ height: TRACK_H }}
              >
                <span>V1 {isZh ? "视频轨" : "Video"}</span>
              </div>
              <div
                className="flex items-center justify-between px-3 text-[11px] font-medium text-[var(--text-secondary)]"
                style={{ height: TRACK_H }}
              >
                <span>A1 {isZh ? "原片音轨" : "Orig"}</span>
                <button
                  type="button"
                  onClick={() => setOrigMuted((m) => !m)}
                  className={`rounded p-1 ${origMuted ? "text-rose-400" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
                  title={isZh ? "静音原片" : "Mute original"}
                >
                  {origMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              </div>
              <div
                className="flex items-center justify-between px-3 text-[11px] font-semibold text-teal-400"
                style={{ height: TRACK_H }}
              >
                <span>A2 {isZh ? "配音主轨" : "Dub"}</span>
                <button
                  type="button"
                  onClick={() => setDubMuted((m) => !m)}
                  className={`rounded p-1 ${dubMuted ? "text-rose-400" : "text-teal-400 hover:bg-teal-500/10"}`}
                  title={isZh ? "静音配音 (M)" : "Mute dubbed (M)"}
                >
                  {dubMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                </button>
              </div>
              <div
                className="flex items-center justify-between px-3 text-[11px] font-medium text-[var(--text-secondary)]"
                style={{ height: TRACK_H }}
              >
                <span>T1 {isZh ? "字幕轨" : "Subs"}</span>
              </div>
            </div>
          </div>

          {/* Scrollable High-DPI Canvas */}
          <div ref={timelineScrollRef} className="flex-1 overflow-x-auto">
            <canvas
              ref={canvasRef}
              style={{ width: timelineWidth, height: CANVAS_H, cursor: canvasCursor }}
              className="block select-none"
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerLeave={() => {
                if (!dragStateRef.current) {
                  setHoverCueId(null);
                  setHoverSec(null);
                }
              }}
              onDoubleClick={handleCanvasDoubleClick}
              onWheel={handleCanvasWheel}
            />
          </div>
        </div>

        {/* Bottom Status Hint Bar */}
        <div
          className="flex items-center justify-between border-t px-3 py-1 text-[10px] text-[var(--text-muted)]"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span>
            {timelineTool === "razor"
              ? isZh
                ? "剃刀模式：点击 A2/T1 片段任意位置即可一刀分割 · 按 V 切回选择工具"
                : "Razor mode: Click any clip on A2/T1 to split · Press V to switch back to Select"
              : isZh
                ? "拖拽片段移动位置 · 拖拽左右边缘裁剪时长 · 按 S 分割 · Space 播放/暂停 · ⌘+滚轮缩放"
                : "Drag clips to move · Drag edges to trim · S to split · Space to play/pause · ⌘+Scroll to zoom"}
          </span>
          <span className="font-mono">
            {isZh
              ? `已合成 ${cueStats.ready}/${cueStats.total}`
              : `Ready ${cueStats.ready}/${cueStats.total}`}
          </span>
        </div>
      </div>

      {/* Paste SRT Modal */}
      {pasteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPasteModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg space-y-3 rounded-2xl border border-[var(--border-ctrl)] bg-[var(--bg-panel)] p-5 shadow-2xl">
            <h3 className="text-sm font-semibold">
              {isZh ? "粘贴 SRT 字幕内容" : "Paste SRT Subtitles"}
            </h3>
            <textarea
              rows={8}
              value={pasteSrtText}
              onChange={(e) => setPasteSrtText(e.target.value)}
              placeholder="1&#10;00:00:00,500 --> 00:00:03,800&#10;Welcome to the future of voice.&#10;欢迎来到 AI 语音的未来。"
              className="w-full rounded-xl border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-teal-500 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="rounded-lg border border-[var(--border-ctrl)] px-3 py-1.5 text-xs"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const parsed = parseSrt(pasteSrtText);
                  if (parsed.length > 0) {
                    commitCues(() => parsed);
                    setSelectedCueId(parsed[0].id);
                    setPasteModalOpen(false);
                  }
                }}
                className="rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-500"
              >
                {isZh ? "解析并载入" : "Parse & Load"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OpenFilm-Style Keyboard Shortcuts Cheat Sheet Modal */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-[var(--border-ctrl)] bg-[var(--bg-panel)] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Keyboard className="h-4 w-4 text-teal-400" />
                <span>{isZh ? "时间轴快捷键（OpenFilm 风格）" : "Timeline Shortcuts"}</span>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-1.5 text-xs">
              {(
                [
                  ["Space", isZh ? "播放 / 暂停" : "Play / Pause"],
                  ["J / K / L", isZh ? "后退 1s / 暂停 / 前进 1s" : "Back 1s / Pause / Forward 1s"],
                  ["← / → (Shift)", isZh ? "微调播放头 ±0.1s（±1s）" : "Nudge playhead ±0.1s (±1s)"],
                  ["Home / 0", isZh ? "回到开头 00:00" : "Jump to start 00:00"],
                  ["[ / ]", isZh ? "跳到上一条 / 下一条片段" : "Previous / Next clip"],
                  ["V / C", isZh ? "选择工具 / 剃刀剪切工具" : "Select / Razor tool"],
                  ["S / ⌘B", isZh ? "在播放头处分割片段" : "Split clip at playhead"],
                  ["⌘D", isZh ? "复制选中片段" : "Duplicate selected clip"],
                  ["Delete / ⌫", isZh ? "删除选中片段" : "Delete selected clip"],
                  ["⌘Z / ⇧⌘Z", isZh ? "撤销 / 重做" : "Undo / Redo"],
                  ["N", isZh ? "开启 / 关闭磁性吸附" : "Toggle magnetic snapping"],
                  ["M", isZh ? "静音 / 取消静音配音轨" : "Mute / Unmute dubbed track"],
                  ["+ / - / ⌘滚轮", isZh ? "放大 / 缩小时间轴" : "Zoom timeline in / out"],
                ] as const
              ).map(([keys, desc]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between rounded-lg bg-[var(--bg-ctrl)] px-3 py-1.5"
                >
                  <span className="text-[var(--text-secondary)]">{desc}</span>
                  <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-teal-400">
                    {keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
