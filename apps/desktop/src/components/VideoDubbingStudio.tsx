import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  FileText,
  Film,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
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

const SAMPLE_CUES_ZH: DubbingCue[] = [
  {
    id: "dub-demo-1",
    startSec: 0.8,
    endSec: 4.3,
    originalText: "Welcome to the future of voice.",
    text: "欢迎来到 AI 语音的未来。",
    actualDurationSec: 3.2,
    status: "idle",
  },
  {
    id: "dub-demo-2",
    startSec: 5.0,
    endSec: 8.6,
    originalText: "Today we introduce real-time neural dubbing.",
    text: "今天我们正式发布实时神经配音技术，支持多语种精准时间码对齐。",
    actualDurationSec: 4.1,
    status: "idle",
  },
  {
    id: "dub-demo-3",
    startSec: 9.4,
    endSec: 13.0,
    originalText: "Every emotion and pause stays intact.",
    text: "每一处情感起伏与停顿都将完美保留。",
    actualDurationSec: 3.3,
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
    actualDurationSec: 3.1,
    status: "idle",
  },
  {
    id: "dub-demo-2",
    startSec: 5.0,
    endSec: 8.6,
    originalText: "今天我们正式发布实时神经配音技术。",
    text: "Today we introduce real-time neural dubbing with precise SRT alignment.",
    actualDurationSec: 4.2,
    status: "idle",
  },
  {
    id: "dub-demo-3",
    startSec: 9.4,
    endSec: 13.0,
    originalText: "每一处情感起伏与停顿都将完美保留。",
    text: "Every emotion and natural pause stays completely intact.",
    actualDurationSec: 3.2,
    status: "idle",
  },
];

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

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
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
  const [playheadSec, setPlayheadSec] = useState(5.4);
  const [selectedCueId, setSelectedCueId] = useState<string | null>("dub-demo-2");
  const [zoom, setZoom] = useState<number>(1.3);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteSrtText, setPasteSrtText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const triggeredCueIdsRef = useRef<Set<string>>(new Set());
  const activeDubAudioRef = useRef<HTMLAudioElement | null>(null);
  const isScrubbingRef = useRef<boolean>(false);

  const totalDurationSec = useMemo(() => {
    const maxCue = cues.reduce((m, c) => Math.max(m, c.endSec + 2), 16);
    return Math.max(videoDurationSec, maxCue);
  }, [cues, videoDurationSec]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = origMuted ? 0 : origVolume;
    }
  }, [origVolume, origMuted]);

  useEffect(() => {
    if (activeDubAudioRef.current) {
      activeDubAudioRef.current.volume = dubMuted ? 0 : dubVolume;
    }
  }, [dubVolume, dubMuted]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      activeDubAudioRef.current?.pause();
    };
  }, [videoUrl]);

  const cueStats = useMemo(() => {
    let overflow = 0;
    let aligned = 0;
    let ready = 0;
    for (const c of cues) {
      const slot = Math.max(0.2, c.endSec - c.startSec);
      const dur = c.actualDurationSec ?? slot;
      if (dur > slot * 1.05) overflow++;
      else aligned++;
      if (c.status === "ready" && c.audioBase64) ready++;
    }
    return { total: cues.length, aligned, overflow, ready };
  }, [cues]);

  const filteredCues = useMemo(() => {
    if (cueFilter === "all") return cues;
    return cues.filter((c) => {
      const slot = Math.max(0.2, c.endSec - c.startSec);
      const isOver = (c.actualDurationSec ?? slot) > slot * 1.05;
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

        // subtle vertical gridline
        ctx.strokeStyle = isDark ? "rgba(30,41,59,0.45)" : "rgba(203,213,225,0.5)";
        ctx.beginPath();
        ctx.moveTo(x, RULER_H);
        ctx.lineTo(x, CANVAS_H);
        ctx.stroke();
      }
    }

    const trackY = (idx: number) => RULER_H + 4 + idx * (TRACK_H + TRACK_GAP);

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
    ctx.fillStyle = origMuted
      ? "rgba(100,116,139,0.22)"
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

    // Track 2: A2 Dubbed Voice Clips (Teal / Indigo / Amber overflow)
    const a2Y = trackY(2) + 3;
    const a2H = TRACK_H - 6;
    const a2Mid = a2Y + a2H / 2;
    for (const cue of cues) {
      const x = cue.startSec * pxPerSec;
      const slotSec = Math.max(0.4, cue.endSec - cue.startSec);
      const durSec = cue.actualDurationSec ?? slotSec;
      const isOverflow = durSec > slotSec * 1.05;
      const w = Math.max(24, slotSec * pxPerSec);
      const isSelected = cue.id === selectedCueId;

      ctx.fillStyle = dubMuted
        ? "rgba(51,65,85,0.4)"
        : isOverflow
          ? "rgba(99,102,241,0.34)"
          : "rgba(20,184,166,0.26)";
      ctx.beginPath();
      ctx.roundRect(x, a2Y, w, a2H, 6);
      ctx.fill();

      ctx.strokeStyle = isSelected
        ? "#2DD4BF"
        : isOverflow
          ? "#818CF8"
          : "#14B8A6";
      ctx.lineWidth = isSelected ? 1.8 : 1;
      ctx.stroke();

      // Mirrored waveform inside clip
      const peaks = cue.peaks?.length ? cue.peaks : syntheticPeaksForSeed(cue.id, 36);
      const barStep = Math.max(3, (w - 8) / peaks.length);
      ctx.fillStyle = isOverflow
        ? "rgba(165,180,252,0.72)"
        : "rgba(94,234,212,0.75)";
      for (let i = 0; i < peaks.length; i++) {
        const bx = x + 4 + i * barStep;
        if (bx > x + w - 4) break;
        const amp = peaks[i] * (a2H * 0.36);
        ctx.fillRect(bx, a2Mid - amp, Math.max(1.5, barStep * 0.55), amp * 2);
      }

      // Clip text label
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 6, a2Y, w - 12, a2H);
      ctx.clip();
      ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
      ctx.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText(cue.text, x + 7, a2Y + 13);
      ctx.restore();
    }

    // Track 3: T1 Subtitle Blocks
    const t1Y = trackY(3) + 7;
    const t1H = TRACK_H - 14;
    for (const cue of cues) {
      const x = cue.startSec * pxPerSec;
      const w = Math.max(24, Math.max(0.4, cue.endSec - cue.startSec) * pxPerSec);
      const isSelected = cue.id === selectedCueId;
      ctx.fillStyle = isSelected
        ? "rgba(20,184,166,0.22)"
        : isDark
          ? "rgba(30,41,59,0.9)"
          : "rgba(226,232,240,0.95)";
      ctx.beginPath();
      ctx.roundRect(x, t1Y, w, t1H, 5);
      ctx.fill();
      ctx.strokeStyle = isSelected ? "#14B8A6" : isDark ? "#334155" : "#CBD5E1";
      ctx.lineWidth = 1;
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
    pxPerSec,
    timelineWidth,
    totalDurationSec,
    videoDurationSec,
    origVolume,
    origMuted,
    dubMuted,
    zoom,
    isDark,
  ]);

  const seekToSec = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(totalDurationSec, sec));
      setPlayheadSec(clamped);
      triggeredCueIdsRef.current.clear();
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      const hit = cues.find((c) => clamped >= c.startSec && clamped <= c.endSec);
      if (hit) setSelectedCueId(hit.id);
    },
    [totalDurationSec, cues]
  );

  const handleCanvasPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    seekToSec(x / pxPerSec);
  };

  const handleVideoFile = (file: File) => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(file));
    setVideoName(file.name);
    triggeredCueIdsRef.current.clear();
  };

  const handleSrtFile = async (file: File) => {
    const parsed = parseSrt(await file.text());
    if (parsed.length > 0) {
      setCues(parsed);
      setSelectedCueId(parsed[0].id);
      setNotice(isZh ? `已导入 ${parsed.length} 条字幕` : `Imported ${parsed.length} cues`);
      window.setTimeout(() => setNotice(null), 2400);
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
          const boostPct = Math.min(40, Math.round(((cue.actualDurationSec / slotSec) - 1) * 100));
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
        try {
          const ctx = new AudioContext({ sampleRate: 24000 });
          const buf = await ctx.decodeAudioData(base64ToArrayBuffer(res.audioBase64).slice(0));
          actualDurationSec = Number(buf.duration.toFixed(2));
          peaks = extractWaveformPeaks(buf.getChannelData(0), 40);
          await ctx.close();
        } catch {
          // fallback to summary duration
        }

        const updated: DubbingCue = {
          ...cue,
          audioBase64: res.audioBase64,
          audioUrl: res.audioUrl || `data:audio/mpeg;base64,${res.audioBase64}`,
          actualDurationSec,
          peaks,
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
        return failed;
      }
    },
    [voice, rate, autoFitSpeed]
  );

  const handleSynthesizeAll = async () => {
    if (cues.length === 0) return;
    setSynthesizingAll(true);
    try {
      for (const cue of cues) {
        if (!cue.text.trim()) continue;
        await synthesizeSingleCue(cue);
      }
      setNotice(isZh ? "全部配音合成完成！" : "All dubbed cues synthesized!");
      window.setTimeout(() => setNotice(null), 2400);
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

  const handlePlayToggle = () => {
    const v = videoRef.current;
    if (v && videoUrl) {
      if (v.paused) {
        triggeredCueIdsRef.current.clear();
        void v.play();
        setIsPlaying(true);
      } else {
        v.pause();
        activeDubAudioRef.current?.pause();
        setIsPlaying(false);
      }
      return;
    }
    // Audio-only timeline playback when no video is loaded
    if (isPlaying) {
      activeDubAudioRef.current?.pause();
      setIsPlaying(false);
    } else {
      triggeredCueIdsRef.current.clear();
      setIsPlaying(true);
    }
  };

  // Drive playhead smoothly in audio-only mode (when no video file is imported)
  useEffect(() => {
    if (!isPlaying || videoUrl) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= totalDurationSec) {
          setIsPlaying(false);
          return 0;
        }
        if (!dubMuted) {
          for (const cue of cues) {
            if (
              cue.audioUrl &&
              next >= cue.startSec &&
              next <= cue.startSec + 0.25 &&
              !triggeredCueIdsRef.current.has(cue.id)
            ) {
              triggeredCueIdsRef.current.add(cue.id);
              activeDubAudioRef.current?.pause();
              const a = new Audio(cue.audioUrl);
              a.volume = dubVolume;
              activeDubAudioRef.current = a;
              void a.play();
              break;
            }
          }
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, videoUrl, totalDurationSec, cues, dubMuted, dubVolume]);

  const handleVideoTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const tNow = v.currentTime;
    setPlayheadSec(tNow);
    const active = cues.find((c) => tNow >= c.startSec && tNow <= c.endSec);
    if (active) setSelectedCueId(active.id);
    if (!v.paused && !dubMuted) {
      for (const cue of cues) {
        if (
          cue.audioUrl &&
          tNow >= cue.startSec &&
          tNow <= cue.startSec + 0.35 &&
          !triggeredCueIdsRef.current.has(cue.id)
        ) {
          triggeredCueIdsRef.current.add(cue.id);
          activeDubAudioRef.current?.pause();
          const a = new Audio(cue.audioUrl);
          a.volume = dubVolume;
          activeDubAudioRef.current = a;
          void a.play();
          break;
        }
      }
    }
  };

  const handleExportAlignedWav = async () => {
    const readyCues = cues.filter((c) => c.audioBase64);
    if (readyCues.length === 0) return;
    setExportingWav(true);
    try {
      const sampleRate = 24000;
      const decodeCtx = new AudioContext({ sampleRate });
      const decoded: Array<{ startSec: number; buf: AudioBuffer }> = [];
      let totalDur = 1;
      for (const cue of readyCues) {
        const buf = await decodeCtx.decodeAudioData(
          base64ToArrayBuffer(cue.audioBase64!).slice(0)
        );
        decoded.push({ startSec: cue.startSec, buf });
        totalDur = Math.max(totalDur, cue.startSec + buf.duration + 0.5);
      }
      await decodeCtx.close();

      const offline = new OfflineAudioContext(1, Math.ceil(totalDur * sampleRate), sampleRate);
      for (const item of decoded) {
        const src = offline.createBufferSource();
        src.buffer = item.buf;
        src.connect(offline.destination);
        src.start(item.startSec);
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
          <span className="hidden truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-ctrl)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)] md:inline-block max-w-[200px]">
            {videoName}
          </span>
          {notice && (
            <span className="rounded-md bg-teal-500/15 px-2 py-0.5 text-[11px] font-medium text-teal-400">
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
                onLoadedMetadata={(e) =>
                  setVideoDurationSec(Math.max(5, e.currentTarget.duration || 20))
                }
                onTimeUpdate={handleVideoTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => {
                  setIsPlaying(false);
                  activeDubAudioRef.current?.pause();
                }}
                onSeeked={() => triggeredCueIdsRef.current.clear()}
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
                  {isZh ? "导入本地视频（MP4 / MOV / WebM）或直接用下方 SRT 时间轴配音" : "Import local video or dub directly from the SRT timeline below"}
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
                  setCues((prev) => [...prev, newCue]);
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
              const durSec = cue.actualDurationSec ?? slotSec;
              const isOverflow = durSec > slotSec * 1.05;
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
                      {/* Duration Fit Badge */}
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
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
                        disabled={!cue.audioUrl}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!cue.audioUrl) return;
                          activeDubAudioRef.current?.pause();
                          const a = new Audio(cue.audioUrl);
                          a.volume = dubVolume;
                          activeDubAudioRef.current = a;
                          void a.play();
                        }}
                        className="rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                        title={isZh ? "试听" : "Play"}
                      >
                        <Play className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCues((prev) => prev.filter((c) => c.id !== cue.id));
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

      {/* Bottom Full-Width OpenFilm-Style 4-Track High-DPI Canvas Timeline */}
      <div
        className="flex shrink-0 flex-col border-t"
        style={{
          backgroundColor: "var(--bg-sidebar)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-h-0">
          {/* Track Headers */}
          <div
            className="w-36 shrink-0 border-r"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div
              className="flex items-center justify-between border-b px-3 text-[10px] font-mono text-[var(--text-muted)]"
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
                  title={isZh ? "静音配音" : "Mute dubbed"}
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
              style={{ width: timelineWidth, height: CANVAS_H }}
              className="block cursor-ew-resize select-none"
              onPointerDown={(e) => {
                isScrubbingRef.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                handleCanvasPointer(e);
              }}
              onPointerMove={(e) => {
                if (isScrubbingRef.current) handleCanvasPointer(e);
              }}
              onPointerUp={(e) => {
                isScrubbingRef.current = false;
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
            />
          </div>
        </div>

        {/* Bottom Zoom Footer */}
        <div
          className="flex items-center justify-between border-t px-3 py-1.5 text-[10px] text-[var(--text-muted)]"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span>
            {isZh
              ? "点击或拖拽时间轴任意位置即可同步定位视频与配音片段"
              : "Click or drag anywhere on the timeline to scrub video & dubbing in sync"}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.8, Number((z - 0.25).toFixed(2))))}
              className="rounded p-1 hover:bg-[var(--bg-hover)]"
              title="Zoom out"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <input
              type="range"
              min={0.8}
              max={3.0}
              step={0.1}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-24 accent-teal-500"
            />
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(3.0, Number((z + 0.25).toFixed(2))))}
              className="rounded p-1 hover:bg-[var(--bg-hover)]"
              title="Zoom in"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>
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
                    setCues(parsed);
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
    </div>
  );
};
