import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  FileAudio,
  FileCode2,
  FileText,
  FolderOpen,
  Grid,
  Keyboard,
  Loader2,
  Package,
  Play,
  Plus,
  Save,
  Scissors,
  Smartphone,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  assembleShortVideoAudioBridge,
  exportShortVideoBundleBridge,
  getScenarioProject,
  getScenariosDirBridge,
  listScenarioProjects,
  saveScenarioProject,
  type ScenarioItem,
  type ScenarioProject,
  type ScenarioProjectSummary,
} from "../lib/scenariosBridge";
import {
  BEAT_LABEL_PRESETS,
  SHORT_VIDEO_SUBTITLE_PRESETS,
  TARGET_DURATION_PRESETS,
  buildShortVideoSubtitleCues,
  computePacingMatch,
  countSpokenChars,
  estimateBeatDurationSec,
  formatShortVideoAss,
  formatShortVideoSrt,
  rateStringToMultiplier,
  smartSplitShortVideoScript,
  type ShortVideoSubtitleCue,
  type ShortVideoSubtitlePresetId,
  type SubtitlePosition,
  type SubtitleSizeScale,
  type TargetDurationSec,
} from "../lib/shortVideoPresets";
import {
  openLocalPathBridge,
  pickDirectoryBridge,
  revealInFileManagerBridge,
  saveSingleFileWithDialogBridge,
  synthesizeDocumentBridge,
} from "../lib/ttsBridge";
import type { Cue, VoiceInfo } from "../lib/types";
import type { VoiceAliasMap } from "../lib/voiceAliases";
import {
  ShortVideoTimeline,
  type ShortVideoTimelineBeat,
  type ShortVideoTimelineTool,
} from "./ShortVideoTimeline";
import { VoicePickerDropdown } from "./VoicePickerDropdown";

interface ShortVideoStudioProps {
  locale: LocaleCode;
  t: TranslationDict;
  isDark: boolean;
  inTauri: boolean;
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
  defaultPitch: string;
  defaultExportDir?: string;
  initialProjectId?: string;
  onBack: () => void;
  onSaveAsDocument?: (title: string, markdown: string) => void;
}

interface SynthesizedBeatCache {
  fingerprint: string;
  audioBase64: string;
  audioBuffer: AudioBuffer;
  durationSec: number;
  peaks: number[];
  cues: Cue[];
}

const RATE_STEPS = [
  { label: "0.95x", rate: "-5%" },
  { label: "1.0x", rate: "+0%" },
  { label: "1.15x", rate: "+15%" },
  { label: "1.25x", rate: "+25%" },
  { label: "1.35x", rate: "+35%" },
];

function fmtMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const clean = b64.includes(",") ? b64.split(",")[1] : b64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function extractWaveformPeaks(buffer: AudioBuffer, bars = 84): number[] {
  const ch = buffer.getChannelData(0);
  if (ch.length === 0) return [];
  const step = Math.max(1, Math.floor(ch.length / bars));
  const peaks: number[] = [];
  let maxVal = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * step;
    const end = Math.min(ch.length, start + step);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(ch[j]);
      if (a > peak) peak = a;
    }
    peaks.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  return peaks.map((p) => Math.max(0.06, Math.min(1, p / maxVal)));
}

function beatFingerprint(text: string, voice: string, rate: string, pitch: string): string {
  return `${voice}|${rate}|${pitch}|${text.trim()}`;
}

function createDefaultShortVideoProject(
  locale: LocaleCode,
  allVoices: VoiceInfo[],
  myVoices: VoiceInfo[],
  defaultVoice: string,
): ScenarioProject {
  const isZh = locale === "zh-CN";
  const voice =
    myVoices[0]?.shortName ||
    allVoices.find((v) =>
      isZh
        ? v.shortName === "zh-CN-YunxiNeural"
        : v.shortName === "en-US-AndrewMultilingualNeural",
    )?.shortName ||
    defaultVoice;

  const now = Date.now();
  const items: ScenarioItem[] = isZh
    ? [
        {
          id: "beat-hook",
          roleId: "narrator",
          label: "3秒钩子",
          text: "还在每次改两句口播，就得重录一遍音、花十分钟对字幕吗？",
          pauseBeforeMs: 0,
          metadata: {},
        },
        {
          id: "beat-value",
          roleId: "narrator",
          label: "核心卖点",
          text: "用 VoxFoundry 录10秒干声，纯本地离线克隆，不花一分钱 API 费。改哪一段就只重跑哪一段，其余段落秒级命中缓存！",
          pauseBeforeMs: 140,
          metadata: {},
        },
        {
          id: "beat-cta",
          roleId: "narrator",
          label: "结尾转化",
          text: "点右下角一键导出干声和剪映字幕，拖进时间线直接对齐！",
          pauseBeforeMs: 140,
          metadata: {},
        },
      ]
    : [
        {
          id: "beat-hook",
          roleId: "narrator",
          label: "3s Hook",
          text: "Still re-recording your entire voiceover just to tweak two lines and re-sync captions?",
          pauseBeforeMs: 0,
          metadata: {},
        },
        {
          id: "beat-value",
          roleId: "narrator",
          label: "Core Value",
          text: "Record a 10-second dry sample in VoxFoundry for 100% local voice cloning with zero API fees. Edit one beat, and only that beat re-renders while everything else hits instant cache!",
          pauseBeforeMs: 140,
          metadata: {},
        },
        {
          id: "beat-cta",
          roleId: "narrator",
          label: "CTA Ending",
          text: "Hit export in the corner for clean MP3 plus CapCut SRT—drop it on your timeline already aligned!",
          pauseBeforeMs: 140,
          metadata: {},
        },
      ];

  return {
    id: `sv-${now}`,
    kind: "short-video",
    title: isZh
      ? "短视频口播 · 40秒产品种草稿"
      : "Short Video · 40s Product Hook",
    createdAtMs: now,
    updatedAtMs: now,
    voiceCast: [
      {
        id: "narrator",
        name: isZh ? "口播主声" : "Narrator",
        voice,
        rate: "+15%",
        pitch: "+0Hz",
        color: "#38bdf8",
      },
    ],
    items,
    rules: {
      silenceTrimMs: 150,
      autoDialogueVoices: false,
    },
    exportProfile: "short-video:jianying-pop:40:safe-bottom:md:wrap1",
  };
}

function parseExportProfile(profile: string): {
  presetId: ShortVideoSubtitlePresetId;
  targetDurationSec: TargetDurationSec;
  position: SubtitlePosition;
  sizeScale: SubtitleSizeScale;
  jianyingWrap: boolean;
} {
  const parts = (profile || "").split(":");
  const validPresets = new Set<string>(SHORT_VIDEO_SUBTITLE_PRESETS.map((p) => p.id));
  const presetId: ShortVideoSubtitlePresetId = validPresets.has(parts[1])
    ? (parts[1] as ShortVideoSubtitlePresetId)
    : "jianying-pop";
  const parsedTarget = Number(parts[2]);
  const targetDurationSec: TargetDurationSec = (
    TARGET_DURATION_PRESETS as readonly number[]
  ).includes(parsedTarget)
    ? (parsedTarget as TargetDurationSec)
    : 40;
  const position: SubtitlePosition =
    parts[3] === "center" || parts[3] === "upper-third" ? parts[3] : "safe-bottom";
  const sizeScale: SubtitleSizeScale =
    parts[4] === "sm" || parts[4] === "lg" ? parts[4] : "md";
  const jianyingWrap = parts[5] !== "wrap0";
  return { presetId, targetDurationSec, position, sizeScale, jianyingWrap };
}

function buildExportProfile(params: {
  presetId: ShortVideoSubtitlePresetId;
  targetDurationSec: TargetDurationSec;
  position: SubtitlePosition;
  sizeScale: SubtitleSizeScale;
  jianyingWrap: boolean;
}): string {
  return `short-video:${params.presetId}:${params.targetDurationSec}:${params.position}:${params.sizeScale}:${params.jianyingWrap ? "wrap1" : "wrap0"}`;
}

export const ShortVideoStudio: React.FC<ShortVideoStudioProps> = ({
  locale,
  t,
  inTauri,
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
  defaultPitch,
  defaultExportDir,
  initialProjectId,
  onBack,
  onSaveAsDocument,
}) => {
  const isZh = locale === "zh-CN";

  const [savedList, setSavedList] = useState<ScenarioProjectSummary[]>([]);
  const [project, setProject] = useState<ScenarioProject>(() =>
    createDefaultShortVideoProject(locale, allVoices, myVoices, defaultVoice),
  );
  const [activeBeatId, setActiveBeatId] = useState<string | null>("beat-value");

  // Studio rules & OpenFilm subtitle settings
  const initialProfile = useMemo(
    () => parseExportProfile(project.exportProfile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [subtitlePresetId, setSubtitlePresetId] = useState<ShortVideoSubtitlePresetId>(
    initialProfile.presetId,
  );
  const [targetDurationSec, setTargetDurationSec] = useState<TargetDurationSec>(
    initialProfile.targetDurationSec,
  );
  const [subtitlePosition, setSubtitlePosition] = useState<SubtitlePosition>(
    initialProfile.position,
  );
  const [subtitleSize, setSubtitleSize] = useState<SubtitleSizeScale>(
    initialProfile.sizeScale,
  );
  const [jianyingWrap, setJianyingWrap] = useState<boolean>(initialProfile.jianyingWrap);
  const [silenceTrimEnabled, setSilenceTrimEnabled] = useState<boolean>(
    project.rules.silenceTrimMs !== null && project.rules.silenceTrimMs !== undefined,
  );
  const [silenceTrimMs, setSilenceTrimMs] = useState<number>(
    project.rules.silenceTrimMs ?? 150,
  );
  const [showSafeZone, setShowSafeZone] = useState<boolean>(true);

  // Smart paste modal
  const [smartPasteOpen, setSmartPasteOpen] = useState(false);
  const [smartPasteText, setSmartPasteText] = useState("");

  // Per-beat audio cache keyed by beat.id
  const [beatCache, setBeatCache] = useState<Record<string, SynthesizedBeatCache>>({});
  const [synthesizingBeatIds, setSynthesizingBeatIds] = useState<Set<string>>(new Set());
  const [synthProgress, setSynthProgress] = useState<{ done: number; total: number } | null>(
    null,
  );

  // Playback & OpenFilm Timeline state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [liveLevel, setLiveLevel] = useState(0);
  const [auditioningBeatId, setAuditioningBeatId] = useState<string | null>(null);
  const [timelineTool, setTimelineTool] = useState<ShortVideoTimelineTool>("select");
  const [timelineZoom, setTimelineZoom] = useState<number>(1);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  // Undo / Redo stacks for timeline edits
  const undoStackRef = useRef<ScenarioItem[][]>([]);
  const redoStackRef = useRef<ScenarioItem[][]>([]);

  // Save / export toast
  const [toast, setToast] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(
    null,
  );
  const [isExporting, setIsExporting] = useState<string | null>(null);

  // Web Audio playback refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetSecRef = useRef<number>(0);
  const isPlayingRef = useRef(false);

  const showToast = useCallback((text: string, kind: "ok" | "err" | "info" = "ok") => {
    setToast({ text, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  const getAudioContext = useCallback((): AudioContext => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      masterGainRef.current = gain;
      analyserRef.current = analyser;
    }
    if (audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  // Sync mute state live to Web Audio gain
  useEffect(() => {
    if (masterGainRef.current) {
      masterGainRef.current.gain.value = voiceMuted ? 0 : 1;
    }
  }, [voiceMuted]);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current = [];
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    isPlayingRef.current = false;
    setIsPlaying(false);
    setAuditioningBeatId(null);
    setLiveLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close();
        audioCtxRef.current = null;
      }
    };
  }, [stopPlayback]);

  // Load saved project list & optional initialProjectId
  const refreshSavedList = useCallback(async () => {
    try {
      const list = await listScenarioProjects("short-video");
      setSavedList(list);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshSavedList();
  }, [refreshSavedList]);

  useEffect(() => {
    if (!initialProjectId) return;
    void (async () => {
      const loaded = await getScenarioProject("short-video", initialProjectId);
      if (loaded) {
        setProject(loaded);
        const p = parseExportProfile(loaded.exportProfile);
        setSubtitlePresetId(p.presetId);
        setTargetDurationSec(p.targetDurationSec);
        setSubtitlePosition(p.position);
        setSubtitleSize(p.sizeScale);
        setJianyingWrap(p.jianyingWrap);
        setSilenceTrimEnabled(
          loaded.rules.silenceTrimMs !== null && loaded.rules.silenceTrimMs !== undefined,
        );
        if (loaded.rules.silenceTrimMs) setSilenceTrimMs(loaded.rules.silenceTrimMs);
        setActiveBeatId(loaded.items[0]?.id ?? null);
      }
    })();
  }, [initialProjectId]);

  // Active narrator voice & rate
  const narrator = project.voiceCast[0] ?? {
    id: "narrator",
    name: isZh ? "口播主声" : "Narrator",
    voice: defaultVoice,
    rate: "+15%",
    pitch: defaultPitch || "+0Hz",
  };
  const currentVoice = narrator.voice || defaultVoice;
  const currentRate = narrator.rate || "+15%";
  const currentPitch = narrator.pitch || defaultPitch || "+0Hz";
  const rateMultiplier = rateStringToMultiplier(currentRate);
  const rateBadge = `${rateMultiplier.toFixed(2).replace(/\.00$/, ".0")}x`;

  const voiceDisplayName = useMemo(() => {
    if (voiceAliases[currentVoice]) return voiceAliases[currentVoice];
    const v =
      myVoices.find((x) => x.shortName === currentVoice) ||
      allVoices.find((x) => x.shortName === currentVoice);
    return v?.friendlyName || currentVoice;
  }, [allVoices, myVoices, voiceAliases, currentVoice]);

  const updateNarrator = (patch: Partial<ScenarioProject["voiceCast"][0]>) => {
    setProject((prev) => {
      const cast = prev.voiceCast.length
        ? prev.voiceCast.map((c, idx) => (idx === 0 ? { ...c, ...patch } : c))
        : [{ ...narrator, ...patch }];
      return { ...prev, voiceCast: cast, updatedAtMs: Date.now() };
    });
  };

  // Compute timeline beats (with real synthesized durations where cached, or estimated durations)
  const timelineBeats = useMemo<ShortVideoTimelineBeat[]>(() => {
    let cursor = 0;
    return project.items.map((item, idx) => {
      const itemVoice = item.voice || currentVoice;
      const itemRate = item.rate || currentRate;
      const itemPitch = item.pitch || currentPitch;
      const fp = beatFingerprint(item.text, itemVoice, itemRate, itemPitch);
      const cached = beatCache[item.id];
      const isSynth = synthesizingBeatIds.has(item.id);

      let status: ShortVideoTimelineBeat["status"];
      if (isSynth) {
        status = "synthesizing";
      } else if (cached && cached.fingerprint === fp) {
        status = "cached";
      } else if (cached) {
        status = "dirty";
      } else {
        status = "idle";
      }

      const rawPauseMs = idx === 0 ? 0 : Math.max(0, item.pauseBeforeMs || 0);
      const effectivePauseMs = silenceTrimEnabled
        ? Math.min(rawPauseMs, silenceTrimMs)
        : rawPauseMs;
      if (idx > 0 && effectivePauseMs > 0) {
        cursor += effectivePauseMs / 1000;
      }

      const startSec = Number(cursor.toFixed(3));
      const dur =
        cached && cached.durationSec > 0 && status !== "dirty"
          ? cached.durationSec
          : estimateBeatDurationSec(item.text, itemRate);
      const endSec = Number((startSec + dur).toFixed(3));
      cursor = endSec;

      return {
        id: item.id,
        index: idx,
        label: item.label || (isZh ? `分镜 ${idx + 1}` : `Beat ${idx + 1}`),
        text: item.text,
        startSec,
        endSec,
        durationSec: dur,
        pauseBeforeMs: effectivePauseMs,
        status,
        peaks: cached?.peaks,
      };
    });
  }, [
    project.items,
    currentVoice,
    currentRate,
    currentPitch,
    beatCache,
    synthesizingBeatIds,
    silenceTrimEnabled,
    silenceTrimMs,
    isZh,
  ]);

  const totalDurationSec = useMemo(() => {
    const last = timelineBeats[timelineBeats.length - 1];
    return last ? Math.max(1, last.endSec) : 1;
  }, [timelineBeats]);

  const totalSpokenChars = useMemo(
    () => project.items.reduce((sum, item) => sum + countSpokenChars(item.text), 0),
    [project.items],
  );

  const pacing = useMemo(
    () => computePacingMatch(totalSpokenChars, totalDurationSec, targetDurationSec),
    [totalSpokenChars, totalDurationSec, targetDurationSec],
  );

  // Build synchronized Jianying / OpenFilm subtitle cues for Track T1 & 9:16 Phone Preview
  const subtitleCues = useMemo<ShortVideoSubtitleCue[]>(() => {
    return buildShortVideoSubtitleCues({
      beats: timelineBeats.map((b) => ({
        id: b.id,
        text: b.text,
        startSec: b.startSec,
        endSec: b.endSec,
        cues: beatCache[b.id]?.cues,
      })),
      jianyingWrap,
    });
  }, [timelineBeats, beatCache, jianyingWrap]);

  // Active cue under playhead (or fallback to first cue of selected beat)
  const activeCue = useMemo(() => {
    const byTime = subtitleCues.find(
      (c) => playheadSec >= c.startSec && playheadSec <= c.endSec + 0.08,
    );
    if (byTime) return byTime;
    if (activeBeatId) {
      const byBeat = subtitleCues.find((c) => c.beatId === activeBeatId);
      if (byBeat) return byBeat;
    }
    return subtitleCues[0] ?? null;
  }, [subtitleCues, playheadSec, activeBeatId]);

  const dirtyBeats = useMemo(
    () => timelineBeats.filter((b) => b.status === "dirty" || b.status === "idle"),
    [timelineBeats],
  );

  const cachedCount = useMemo(
    () => timelineBeats.filter((b) => b.status === "cached").length,
    [timelineBeats],
  );

  // Synthesize a single beat (with SHA-256 fingerprint cache check)
  const synthesizeBeat = useCallback(
    async (
      item: ScenarioItem,
      cacheSnapshot?: Record<string, SynthesizedBeatCache>,
    ): Promise<SynthesizedBeatCache | null> => {
      const text = item.text.trim();
      if (!text) return null;
      const itemVoice = item.voice || currentVoice;
      const itemRate = item.rate || currentRate;
      const itemPitch = item.pitch || currentPitch;
      const fp = beatFingerprint(text, itemVoice, itemRate, itemPitch);

      const existing = (cacheSnapshot ?? beatCache)[item.id];
      if (existing && existing.fingerprint === fp) {
        return existing;
      }

      setSynthesizingBeatIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });

      try {
        const md = `<!-- voice: ${itemVoice} -->\n${text}`;
        const result = await synthesizeDocumentBridge({
          docId: `short-video-${project.id}-${item.id}`,
          title: item.label || project.title,
          markdown: md,
          defaultVoice: itemVoice,
          defaultRate: itemRate,
          defaultPitch: itemPitch,
        });

        const ctx = getAudioContext();
        const arrayBuf = base64ToArrayBuffer(result.audioBase64);
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const peaks = extractWaveformPeaks(decoded, 88);

        const entry: SynthesizedBeatCache = {
          fingerprint: fp,
          audioBase64: result.audioBase64,
          audioBuffer: decoded,
          durationSec: decoded.duration || result.summary.durationSecs,
          peaks,
          cues: result.summary.cues,
        };

        setBeatCache((prev) => ({ ...prev, [item.id]: entry }));
        return entry;
      } finally {
        setSynthesizingBeatIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    },
    [beatCache, currentPitch, currentRate, currentVoice, getAudioContext, project.id],
  );

  // Synthesize only dirty/unrendered beats (incremental local re-synthesis!)
  const synthesizeMissingBeats = useCallback(async (): Promise<
    Record<string, SynthesizedBeatCache>
  > => {
    const nextCache: Record<string, SynthesizedBeatCache> = { ...beatCache };
    const toSynth = project.items.filter((item) => {
      if (!item.text.trim()) return false;
      const fp = beatFingerprint(
        item.text,
        item.voice || currentVoice,
        item.rate || currentRate,
        item.pitch || currentPitch,
      );
      return !nextCache[item.id] || nextCache[item.id].fingerprint !== fp;
    });

    if (toSynth.length === 0) return nextCache;

    setSynthProgress({ done: 0, total: toSynth.length });
    let done = 0;
    try {
      for (const item of toSynth) {
        const entry = await synthesizeBeat(item, nextCache);
        if (entry) nextCache[item.id] = entry;
        done += 1;
        setSynthProgress({ done, total: toSynth.length });
      }
      showToast(
        isZh
          ? `局部合成完成（重跑 ${toSynth.length} 段，其余命中缓存）`
          : `Rendered ${toSynth.length} beat(s); unchanged beats hit cache`,
      );
    } catch (err) {
      showToast(
        `${isZh ? "合成失败：" : "Synthesis failed: "}${err instanceof Error ? err.message : String(err)}`,
        "err",
      );
      throw err;
    } finally {
      setSynthProgress(null);
    }
    return nextCache;
  }, [
    beatCache,
    currentPitch,
    currentRate,
    currentVoice,
    isZh,
    project.items,
    showToast,
    synthesizeBeat,
  ]);

  // Start Web Audio timeline playback from `fromSec`
  const startPlaybackFrom = useCallback(
    async (fromSec: number) => {
      stopPlayback();
      let cacheMap: Record<string, SynthesizedBeatCache>;
      try {
        cacheMap = await synthesizeMissingBeats();
      } catch {
        return;
      }

      const ctx = getAudioContext();
      const gain = masterGainRef.current!;
      const analyser = analyserRef.current!;

      // Recompute exact beat start/end from fresh cacheMap
      let cursor = 0;
      const scheduled: Array<{
        id: string;
        startSec: number;
        endSec: number;
        buffer: AudioBuffer;
      }> = [];

      for (let i = 0; i < project.items.length; i++) {
        const item = project.items[i];
        const cached = cacheMap[item.id];
        if (!cached) continue;
        const rawPause = i === 0 ? 0 : Math.max(0, item.pauseBeforeMs || 0);
        const effPause = silenceTrimEnabled ? Math.min(rawPause, silenceTrimMs) : rawPause;
        if (i > 0 && effPause > 0) cursor += effPause / 1000;
        const startSec = cursor;
        const endSec = startSec + cached.durationSec;
        scheduled.push({ id: item.id, startSec, endSec, buffer: cached.audioBuffer });
        cursor = endSec;
      }

      const totalDur = Math.max(0.5, cursor);
      const startOffset = fromSec >= totalDur - 0.05 ? 0 : Math.max(0, fromSec);
      const now = ctx.currentTime + 0.03;

      const sources: AudioBufferSourceNode[] = [];
      for (const seg of scheduled) {
        if (seg.endSec <= startOffset) continue;
        const src = ctx.createBufferSource();
        src.buffer = seg.buffer;
        src.connect(gain);
        if (seg.startSec >= startOffset) {
          src.start(now + (seg.startSec - startOffset));
        } else {
          const offsetInBuf = startOffset - seg.startSec;
          src.start(now, offsetInBuf);
        }
        sources.push(src);
      }

      activeSourcesRef.current = sources;
      playStartCtxTimeRef.current = now;
      playStartOffsetSecRef.current = startOffset;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setPlayheadSec(startOffset);

      const levelBins = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!isPlayingRef.current) return;
        const elapsed = Math.max(0, ctx.currentTime - playStartCtxTimeRef.current);
        const current = playStartOffsetSecRef.current + elapsed;

        analyser.getByteTimeDomainData(levelBins);
        let peak = 0;
        for (let i = 0; i < levelBins.length; i++) {
          const v = Math.abs((levelBins[i] - 128) / 128);
          if (v > peak) peak = v;
        }
        setLiveLevel(Math.min(1, peak * 1.9));

        if (current >= totalDur) {
          setPlayheadSec(totalDur);
          stopPlayback();
          return;
        }

        setPlayheadSec(current);
        const playingBeat = scheduled.find((s) => current >= s.startSec && current <= s.endSec);
        if (playingBeat) {
          setActiveBeatId((prev) => (prev === playingBeat.id ? prev : playingBeat.id));
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      getAudioContext,
      project.items,
      silenceTrimEnabled,
      silenceTrimMs,
      stopPlayback,
      synthesizeMissingBeats,
    ],
  );

  const handleTogglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
    } else {
      void startPlaybackFrom(playheadSec);
    }
  }, [isPlaying, playheadSec, startPlaybackFrom, stopPlayback]);

  // Audition a single beat immediately
  const handleAuditionBeat = useCallback(
    async (item: ScenarioItem) => {
      if (auditioningBeatId === item.id) {
        stopPlayback();
        return;
      }
      stopPlayback();
      setActiveBeatId(item.id);
      let entry: SynthesizedBeatCache | null;
      try {
        entry = await synthesizeBeat(item);
      } catch (err) {
        showToast(
          `${isZh ? "试听合成失败：" : "Audition failed: "}${err instanceof Error ? err.message : String(err)}`,
          "err",
        );
        return;
      }
      if (!entry) return;

      const ctx = getAudioContext();
      const src = ctx.createBufferSource();
      src.buffer = entry.audioBuffer;
      src.connect(masterGainRef.current!);
      activeSourcesRef.current = [src];
      setAuditioningBeatId(item.id);
      src.onended = () => {
        setAuditioningBeatId((prev) => (prev === item.id ? null : prev));
      };
      src.start();
    },
    [auditioningBeatId, getAudioContext, isZh, showToast, stopPlayback, synthesizeBeat],
  );

  // NLE timeline undo / redo & editing handlers
  const commitItems = useCallback((updater: (prev: ScenarioItem[]) => ScenarioItem[]) => {
    setProject((prev) => {
      const nextItems = updater(prev.items);
      if (nextItems === prev.items) return prev;
      undoStackRef.current.push(prev.items);
      if (undoStackRef.current.length > 50) undoStackRef.current.shift();
      redoStackRef.current = [];
      setHistoryVersion((v) => v + 1);
      return { ...prev, items: nextItems, updatedAtMs: Date.now() };
    });
  }, []);

  const handleUndoTimeline = useCallback(() => {
    const prevItems = undoStackRef.current.pop();
    if (!prevItems) return;
    stopPlayback();
    setProject((cur) => {
      redoStackRef.current.push(cur.items);
      return { ...cur, items: prevItems, updatedAtMs: Date.now() };
    });
    setHistoryVersion((v) => v + 1);
    showToast(isZh ? "已撤销" : "Undone", "info");
  }, [isZh, showToast, stopPlayback]);

  const handleRedoTimeline = useCallback(() => {
    const nextItems = redoStackRef.current.pop();
    if (!nextItems) return;
    stopPlayback();
    setProject((cur) => {
      undoStackRef.current.push(cur.items);
      return { ...cur, items: nextItems, updatedAtMs: Date.now() };
    });
    setHistoryVersion((v) => v + 1);
    showToast(isZh ? "已重做" : "Redone", "info");
  }, [isZh, showToast, stopPlayback]);

  const handleReorderBeat = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      stopPlayback();
      commitItems((prev) => {
        if (
          fromIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex < 0 ||
          toIndex >= prev.length
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next.map((item, idx) => ({
          ...item,
          pauseBeforeMs: idx === 0 ? 0 : Math.max(80, item.pauseBeforeMs || 140),
        }));
      });
      showToast(isZh ? "已调整分镜顺序" : "Reordered beat", "info");
    },
    [commitItems, isZh, showToast, stopPlayback],
  );

  const handleAdjustBeatPauseTimeline = useCallback(
    (beatId: string, pauseMs: number) => {
      const clamped = Math.max(0, Math.min(3000, Math.round(pauseMs)));
      if (silenceTrimEnabled && clamped > silenceTrimMs) {
        setSilenceTrimEnabled(false);
        showToast(
          isZh
            ? `已设为 ${clamped}ms 停顿（自动关闭气口紧缩上限）`
            : `Set pause to ${clamped}ms (auto-trim cap disabled)`,
          "info",
        );
      }
      commitItems((prev) =>
        prev.map((item) =>
          item.id === beatId ? { ...item, pauseBeforeMs: clamped } : item,
        ),
      );
    },
    [commitItems, isZh, showToast, silenceTrimEnabled, silenceTrimMs],
  );

  const handleSplitBeatAtTime = useCallback(
    (beatId: string, splitSec: number) => {
      const tb = timelineBeats.find((b) => b.id === beatId);
      if (!tb) return;
      if (splitSec <= tb.startSec + 0.15 || splitSec >= tb.endSec - 0.15) {
        showToast(
          isZh ? "剪切位置太靠近分镜边缘" : "Split point is too close to clip edge",
          "info",
        );
        return;
      }
      const ratio = (splitSec - tb.startSec) / Math.max(0.1, tb.endSec - tb.startSec);
      const raw = tb.text.trim();
      if (raw.length < 2) {
        showToast(isZh ? "分镜台词过短，无法分割" : "Beat text is too short to split", "info");
        return;
      }
      const target = Math.max(1, Math.min(raw.length - 1, Math.round(raw.length * ratio)));
      const radius = Math.min(10, Math.floor(raw.length / 3));
      let bestIdx = target;
      for (let off = 0; off <= radius; off++) {
        if (target + off < raw.length - 1 && /[，。！？,.!?;；、\s]/.test(raw[target + off])) {
          bestIdx = target + off + 1;
          break;
        }
        if (target - off > 1 && /[，。！？,.!?;；、\s]/.test(raw[target - off])) {
          bestIdx = target - off + 1;
          break;
        }
      }
      const textA = raw.slice(0, bestIdx).trim() || raw.slice(0, target);
      const textB = raw.slice(bestIdx).trim() || raw.slice(target);
      const newId = `beat-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

      stopPlayback();
      commitItems((prev) => {
        const idx = prev.findIndex((i) => i.id === beatId);
        if (idx === -1) return prev;
        const orig = prev[idx];
        const baseLabel = (orig.label || (isZh ? `分镜 ${idx + 1}` : `Beat ${idx + 1}`)).replace(
          /\s*\([12]\)$/,
          "",
        );
        const left: ScenarioItem = {
          ...orig,
          label: `${baseLabel} (1)`,
          text: textA,
        };
        const right: ScenarioItem = {
          ...orig,
          id: newId,
          label: `${baseLabel} (2)`,
          text: textB,
          pauseBeforeMs: 120,
        };
        const next = [...prev];
        next.splice(idx, 1, left, right);
        return next;
      });
      setActiveBeatId(newId);
      showToast(isZh ? "已分割分镜，改动段可一键重合成" : "Beat split — render modified clips when ready", "ok");
    },
    [commitItems, isZh, showToast, stopPlayback, timelineBeats],
  );

  const handleSplitAtPlayhead = useCallback(() => {
    const selected = timelineBeats.find(
      (b) => b.id === activeBeatId && playheadSec > b.startSec + 0.15 && playheadSec < b.endSec - 0.15,
    );
    const target =
      selected ??
      timelineBeats.find((b) => playheadSec > b.startSec + 0.15 && playheadSec < b.endSec - 0.15);
    if (!target) {
      showToast(
        isZh ? "请先将播放头移到某段分镜内部再分割" : "Move the playhead inside a beat to split",
        "info",
      );
      return;
    }
    handleSplitBeatAtTime(target.id, playheadSec);
  }, [activeBeatId, handleSplitBeatAtTime, isZh, playheadSec, showToast, timelineBeats]);

  const handleDuplicateSelectedBeat = useCallback(() => {
    if (!activeBeatId) return;
    const newId = `beat-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    commitItems((prev) => {
      const idx = prev.findIndex((i) => i.id === activeBeatId);
      if (idx === -1) return prev;
      const orig = prev[idx];
      const copy: ScenarioItem = {
        ...orig,
        id: newId,
        label: `${orig.label || (isZh ? "分镜" : "Beat")} Copy`,
        pauseBeforeMs: Math.max(120, orig.pauseBeforeMs || 140),
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setActiveBeatId(newId);
    showToast(isZh ? "已复制选中分镜" : "Duplicated beat", "info");
  }, [activeBeatId, commitItems, isZh, showToast]);

  const handleDeleteSelectedBeat = useCallback(() => {
    if (!activeBeatId || project.items.length <= 1) return;
    stopPlayback();
    commitItems((prev) => {
      const next = prev.filter((i) => i.id !== activeBeatId);
      return next.map((item, idx) =>
        idx === 0 ? { ...item, pauseBeforeMs: 0 } : item,
      );
    });
    setActiveBeatId(null);
    showToast(isZh ? "已删除选中分镜" : "Deleted beat", "info");
  }, [activeBeatId, commitItems, isZh, project.items.length, showToast, stopPlayback]);

  // OpenFilm-style keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (smartPasteOpen) {
        if (e.key === "Escape") setSmartPasteOpen(false);
        return;
      }
      if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const lower = e.key.toLowerCase();

      if (mod && lower === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedoTimeline();
        else handleUndoTimeline();
        return;
      }
      if (mod && lower === "y") {
        e.preventDefault();
        handleRedoTimeline();
        return;
      }
      if ((mod && lower === "b") || (!mod && lower === "s")) {
        e.preventDefault();
        handleSplitAtPlayhead();
        return;
      }
      if (mod && lower === "d") {
        e.preventDefault();
        handleDuplicateSelectedBeat();
        return;
      }
      if (mod) return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          handleTogglePlay();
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
        case "j":
        case "J": {
          e.preventDefault();
          const sec = Math.max(0, playheadSec - 1);
          setPlayheadSec(sec);
          if (isPlaying) void startPlaybackFrom(sec);
          break;
        }
        case "k":
        case "K":
          e.preventDefault();
          if (isPlaying) stopPlayback();
          break;
        case "l":
        case "L": {
          e.preventDefault();
          const sec = Math.min(totalDurationSec, playheadSec + 1);
          setPlayheadSec(sec);
          if (isPlaying) void startPlaybackFrom(sec);
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          const sec = Math.max(0, playheadSec - (e.shiftKey ? 1 : 0.1));
          setPlayheadSec(sec);
          if (isPlaying) void startPlaybackFrom(sec);
          break;
        }
        case "ArrowRight": {
          e.preventDefault();
          const sec = Math.min(totalDurationSec, playheadSec + (e.shiftKey ? 1 : 0.1));
          setPlayheadSec(sec);
          if (isPlaying) void startPlaybackFrom(sec);
          break;
        }
        case "Home":
        case "0":
          e.preventDefault();
          setPlayheadSec(0);
          if (isPlaying) void startPlaybackFrom(0);
          break;
        case "[": {
          e.preventDefault();
          const prevBeat = [...timelineBeats]
            .reverse()
            .find((b) => b.startSec < playheadSec - 0.15);
          if (prevBeat) {
            setActiveBeatId(prevBeat.id);
            setPlayheadSec(prevBeat.startSec);
            if (isPlaying) void startPlaybackFrom(prevBeat.startSec);
          }
          break;
        }
        case "]": {
          e.preventDefault();
          const nextBeat = timelineBeats.find((b) => b.startSec > playheadSec + 0.15);
          if (nextBeat) {
            setActiveBeatId(nextBeat.id);
            setPlayheadSec(nextBeat.startSec);
            if (isPlaying) void startPlaybackFrom(nextBeat.startSec);
          }
          break;
        }
        case "Delete":
        case "Backspace":
          e.preventDefault();
          handleDeleteSelectedBeat();
          break;
        case "m":
        case "M":
          e.preventDefault();
          setVoiceMuted((v) => !v);
          break;
        case "=":
        case "+":
          e.preventDefault();
          setTimelineZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))));
          break;
        case "-":
          e.preventDefault();
          setTimelineZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))));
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
    smartPasteOpen,
    shortcutsOpen,
    handleUndoTimeline,
    handleRedoTimeline,
    handleSplitAtPlayhead,
    handleDuplicateSelectedBeat,
    handleDeleteSelectedBeat,
    handleTogglePlay,
    isPlaying,
    playheadSec,
    totalDurationSec,
    timelineBeats,
    startPlaybackFrom,
    stopPlayback,
  ]);

  // Persist project
  const handleSaveProject = useCallback(async () => {
    const updated: ScenarioProject = {
      ...project,
      updatedAtMs: Date.now(),
      rules: {
        ...project.rules,
        silenceTrimMs: silenceTrimEnabled ? silenceTrimMs : null,
      },
      exportProfile: buildExportProfile({
        presetId: subtitlePresetId,
        targetDurationSec,
        position: subtitlePosition,
        sizeScale: subtitleSize,
        jianyingWrap,
      }),
    };
    try {
      const saved = await saveScenarioProject(updated);
      setProject(saved);
      void refreshSavedList();
      showToast(isZh ? "短视频工程已保存" : "Short video project saved");
    } catch (err) {
      showToast(String(err), "err");
    }
  }, [
    isZh,
    jianyingWrap,
    project,
    refreshSavedList,
    showToast,
    silenceTrimEnabled,
    silenceTrimMs,
    subtitlePosition,
    subtitlePresetId,
    subtitleSize,
    targetDurationSec,
  ]);

  // Assemble dry voice MP3 via Rust audio_post (frame-level silence trim + pause concat)
  const buildAssembledOutput = useCallback(async () => {
    const cacheMap = await synthesizeMissingBeats();
    const segments = project.items
      .filter((item) => cacheMap[item.id])
      .map((item, idx) => ({
        id: item.id,
        audioBase64: cacheMap[item.id].audioBase64,
        pauseBeforeMs: idx === 0 ? 0 : Math.max(0, item.pauseBeforeMs || 0),
      }));

    if (segments.length === 0) {
      throw new Error(isZh ? "没有可导出的口播段落" : "No beats to export");
    }

    if (inTauri) {
      const assembled = await assembleShortVideoAudioBridge({
        segments,
        silenceTrimMs: silenceTrimEnabled ? silenceTrimMs : null,
      });
      const timedBeats = assembled.timings.map((tm) => {
        const item = project.items.find((i) => i.id === tm.id);
        return {
          id: tm.id,
          text: item?.text ?? "",
          startSec: tm.startSecs,
          endSec: tm.endSecs,
          cues: cacheMap[tm.id]?.cues,
        };
      });
      const cues = buildShortVideoSubtitleCues({ beats: timedBeats, jianyingWrap });
      return {
        audioBase64: assembled.audioBase64,
        srt: formatShortVideoSrt(cues, true),
        ass: formatShortVideoAss({
          title: project.title,
          cues,
          presetId: subtitlePresetId,
          position: subtitlePosition,
          sizeScale: subtitleSize,
        }),
      };
    }

    // Web preview fallback: use first segment or timeline cues
    return {
      audioBase64: segments[0].audioBase64,
      srt: formatShortVideoSrt(subtitleCues, true),
      ass: formatShortVideoAss({
        title: project.title,
        cues: subtitleCues,
        presetId: subtitlePresetId,
        position: subtitlePosition,
        sizeScale: subtitleSize,
      }),
    };
  }, [
    inTauri,
    isZh,
    jianyingWrap,
    project.items,
    project.title,
    silenceTrimEnabled,
    silenceTrimMs,
    subtitleCues,
    subtitlePosition,
    subtitlePresetId,
    subtitleSize,
    synthesizeMissingBeats,
  ]);

  const safeFileStem = useMemo(() => {
    const cleaned = project.title
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, "-");
    return cleaned || "short-video-voiceover";
  }, [project.title]);

  const handleExportMp3 = async () => {
    setIsExporting("mp3");
    try {
      const { audioBase64 } = await buildAssembledOutput();
      const saved = await saveSingleFileWithDialogBridge({
        fileName: `${safeFileStem}.mp3`,
        base64: audioBase64,
        mime: "audio/mpeg",
        filterName: "MP3 Audio",
        extensions: ["mp3"],
      });
      if (saved) {
        if (inTauri && saved.exportedPath) {
          void revealInFileManagerBridge(saved.exportedPath);
        }
        showToast(isZh ? "干声 MP3 导出成功" : "Dry Voice MP3 exported");
      }
    } catch (err) {
      showToast(String(err), "err");
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportSrt = async () => {
    setIsExporting("srt");
    try {
      const { srt } = await buildAssembledOutput();
      const saved = await saveSingleFileWithDialogBridge({
        fileName: `${safeFileStem}.srt`,
        text: srt,
        mime: "text/plain;charset=utf-8",
        filterName: "SRT Subtitles",
        extensions: ["srt"],
      });
      if (saved) {
        if (inTauri && saved.exportedPath) {
          void revealInFileManagerBridge(saved.exportedPath);
        }
        showToast(isZh ? "剪映 SRT 字幕导出成功" : "CapCut SRT exported");
      }
    } catch (err) {
      showToast(String(err), "err");
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportAss = async () => {
    setIsExporting("ass");
    try {
      const { ass } = await buildAssembledOutput();
      const saved = await saveSingleFileWithDialogBridge({
        fileName: `${safeFileStem}.ass`,
        text: ass,
        mime: "text/plain;charset=utf-8",
        filterName: "ASS Subtitles",
        extensions: ["ass"],
      });
      if (saved) {
        if (inTauri && saved.exportedPath) {
          void revealInFileManagerBridge(saved.exportedPath);
        }
        showToast(isZh ? "OpenFilm 样式字幕 (.ass) 导出成功" : "Styled ASS exported");
      }
    } catch (err) {
      showToast(String(err), "err");
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportBundle = async () => {
    setIsExporting("bundle");
    try {
      const { audioBase64, srt, ass } = await buildAssembledOutput();
      if (inTauri) {
        const pickedDir =
          (await pickDirectoryBridge(
            isZh ? "选择短视频成品导出目录" : "Choose Short Video Export Folder",
            defaultExportDir,
          )) || defaultExportDir;
        const res = await exportShortVideoBundleBridge({
          folderName: safeFileStem,
          baseFileName: safeFileStem,
          audioBase64,
          srtContent: srt,
          assContent: ass,
          outputDir: pickedDir || undefined,
        });
        void revealInFileManagerBridge(res.mp3Path);
        showToast(
          isZh
            ? "已一键打包 MP3 + 剪映 SRT + OpenFilm ASS"
            : "Exported MP3 + CapCut SRT + Styled ASS bundle",
        );
      } else {
        await saveSingleFileWithDialogBridge({
          fileName: `${safeFileStem}.srt`,
          text: srt,
          mime: "text/plain;charset=utf-8",
          filterName: "SRT Subtitles",
          extensions: ["srt"],
        });
        showToast(isZh ? "已导出剪映 SRT" : "Exported SRT");
      }
    } catch (err) {
      showToast(String(err), "err");
    } finally {
      setIsExporting(null);
    }
  };

  // Beat CRUD
  const handleAddBeat = () => {
    const newId = `beat-${Date.now()}`;
    const nextIdx = project.items.length;
    const defaultLabel =
      BEAT_LABEL_PRESETS[Math.min(nextIdx, BEAT_LABEL_PRESETS.length - 1)]?.names[locale] ||
      (isZh ? `分镜 ${nextIdx + 1}` : `Beat ${nextIdx + 1}`);
    setProject((prev) => ({
      ...prev,
      updatedAtMs: Date.now(),
      items: [
        ...prev.items,
        {
          id: newId,
          roleId: "narrator",
          label: defaultLabel,
          text: "",
          pauseBeforeMs: prev.items.length === 0 ? 0 : 140,
          metadata: {},
        },
      ],
    }));
    setActiveBeatId(newId);
  };

  const handleUpdateBeat = (id: string, patch: Partial<ScenarioItem>) => {
    setProject((prev) => ({
      ...prev,
      updatedAtMs: Date.now(),
      items: prev.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const handleDeleteBeat = (id: string) => {
    if (project.items.length <= 1) return;
    setProject((prev) => ({
      ...prev,
      updatedAtMs: Date.now(),
      items: prev.items.filter((item) => item.id !== id),
    }));
  };

  const handleMoveBeat = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= project.items.length) return;
    setProject((prev) => {
      const next = [...prev.items];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, items: next, updatedAtMs: Date.now() };
    });
  };

  const handleApplySmartPaste = () => {
    const split = smartSplitShortVideoScript(smartPasteText, locale);
    if (split.length === 0) return;
    const now = Date.now();
    const newItems: ScenarioItem[] = split.map((s, idx) => ({
      id: `beat-${now}-${idx + 1}`,
      roleId: "narrator",
      label: s.label,
      text: s.text,
      pauseBeforeMs: idx === 0 ? 0 : 140,
      metadata: {},
    }));
    setProject((prev) => ({
      ...prev,
      items: newItems,
      updatedAtMs: now,
    }));
    setActiveBeatId(newItems[0]?.id ?? null);
    setSmartPasteOpen(false);
    setSmartPasteText("");
    showToast(
      isZh
        ? `已智能拆分为 ${newItems.length} 个口播分镜`
        : `Split script into ${newItems.length} beats`,
    );
  };

  // Compute kinetic highlight progress (0..1) within activeCue for OpenFilm Kinetic preset
  const activeCueProgress = useMemo(() => {
    if (!activeCue) return 0;
    const dur = Math.max(0.1, activeCue.endSec - activeCue.startSec);
    if (playheadSec < activeCue.startSec) return 0.35;
    if (playheadSec > activeCue.endSec) return 1;
    return Math.min(1, Math.max(0, (playheadSec - activeCue.startSec) / dur));
  }, [activeCue, playheadSec]);

  // Render live subtitle inside the 9:16 Phone Preview according to OpenFilm preset
  const renderPhoneSubtitle = () => {
    if (!activeCue) return null;
    const sizeClass =
      subtitleSize === "sm"
        ? "text-[12px]"
        : subtitleSize === "lg"
          ? "text-[16px]"
          : "text-[14px]";

    if (subtitlePresetId === "jianying-pop") {
      return (
        <div
          className={`text-center font-black leading-snug tracking-tight text-[#FDE047] ${sizeClass}`}
          style={{
            textShadow:
              "0 2px 0 #000, 0 -1.5px 0 #000, 1.5px 0 0 #000, -1.5px 0 0 #000, 1.5px 1.5px 0 #000, -1.5px 1.5px 0 #000, 0 4px 12px rgba(0,0,0,0.85)",
          }}
        >
          {activeCue.lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      );
    }

    if (subtitlePresetId === "minimal-white") {
      return (
        <div
          className={`text-center font-semibold leading-snug tracking-wide text-white ${sizeClass}`}
          style={{ textShadow: "0 2px 8px rgba(0,0,0,0.9)" }}
        >
          {activeCue.lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      );
    }

    if (subtitlePresetId === "bilingual-cinema") {
      return (
        <div className="space-y-0.5 text-center">
          <div
            className={`font-medium leading-snug text-white ${sizeClass}`}
            style={{ textShadow: "0 1px 6px rgba(0,0,0,0.95)" }}
          >
            {activeCue.lines.join(" ")}
          </div>
          <div
            className="text-[10px] font-normal tracking-wide text-amber-300/90"
            style={{ textShadow: "0 1px 4px rgba(0,0,0,0.9)" }}
          >
            {isZh ? "VoxFoundry · AI Voiceover Studio" : "VoxFoundry · 智能口播字幕"}
          </div>
        </div>
      );
    }

    if (subtitlePresetId === "openfilm-kinetic") {
      const fullChars = Array.from(activeCue.rawText);
      const highlightIdx = Math.max(1, Math.ceil(fullChars.length * activeCueProgress));
      return (
        <div className="inline-block max-w-full rounded-xl border border-white/15 bg-black/75 px-3 py-1.5 text-center shadow-lg backdrop-blur-md">
          <div className={`font-bold leading-snug ${sizeClass}`}>
            {fullChars.map((ch, idx) => (
              <span
                key={idx}
                className={
                  idx < highlightIdx
                    ? "text-orange-400 drop-shadow-[0_0_8px_rgba(249,115,22,0.7)]"
                    : "text-zinc-200/85"
                }
              >
                {ch}
              </span>
            ))}
          </div>
        </div>
      );
    }

    if (subtitlePresetId === "neon-cyber") {
      return (
        <div
          className={`text-center font-extrabold leading-snug tracking-wide text-white ${sizeClass}`}
          style={{
            textShadow:
              "0 0 8px rgba(34,211,238,0.95), 0 0 18px rgba(56,189,248,0.7), 0 2px 4px rgba(0,0,0,0.9)",
          }}
        >
          {activeCue.lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      );
    }

    if (subtitlePresetId === "news-pill") {
      return (
        <div className="inline-flex items-stretch overflow-hidden rounded-lg bg-zinc-950/88 shadow-xl ring-1 ring-white/15 backdrop-blur-sm">
          <span className="w-1 shrink-0 bg-orange-500" />
          <div className={`px-2.5 py-1.5 text-left font-bold leading-snug text-white ${sizeClass}`}>
            {activeCue.lines.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        </div>
      );
    }

    // serif-editorial
    return (
      <div
        className={`text-center font-serif leading-relaxed tracking-widest text-stone-100 ${sizeClass}`}
        style={{ textShadow: "0 2px 10px rgba(0,0,0,0.92)" }}
      >
        {activeCue.lines.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
    );
  };

  const pacingBarPct = Math.min(100, Math.round((totalDurationSec / targetDurationSec) * 100));
  const pacingColor =
    pacing.status === "perfect"
      ? "bg-emerald-500"
      : pacing.status === "short"
        ? "bg-amber-400"
        : "bg-rose-500";

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#121418] text-zinc-100"
      style={{ colorScheme: "dark" }}
    >
      {/* Floating Glass Toast */}
      {toast && (
        <div
          className={`pointer-events-none fixed left-1/2 top-6 z-[80] flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-xl backdrop-blur-md ${
            toast.kind === "err"
              ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
              : "border-emerald-500/35 bg-zinc-900/90 text-emerald-200"
          }`}
        >
          {toast.kind === "ok" && <Check className="h-3.5 w-3.5 text-emerald-400" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* TOP STUDIO HEADER BAR */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#161920] px-4 py-2.5">
        {/* Left: Back + Editable Title + Project Quick Actions */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              onBack();
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.1] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? "场景中心" : "Scenarios"}</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={project.title}
                onChange={(e) =>
                  setProject((prev) => ({
                    ...prev,
                    title: e.target.value,
                    updatedAtMs: Date.now(),
                  }))
                }
                className="w-56 truncate rounded bg-transparent text-sm font-bold text-white outline-none focus:bg-white/[0.06] focus:px-1.5 sm:w-64"
              />
              {savedList.length > 0 && (
                <select
                  value={project.id}
                  onChange={async (e) => {
                    const loaded = await getScenarioProject("short-video", e.target.value);
                    if (loaded) {
                      stopPlayback();
                      setProject(loaded);
                      setActiveBeatId(loaded.items[0]?.id ?? null);
                    }
                  }}
                  className="hidden max-w-[130px] rounded-md border border-white/[0.08] bg-[#0e1014] px-2 py-1 text-[11px] text-zinc-300 outline-none xl:block"
                  title={isZh ? "切换已保存工程" : "Switch saved project"}
                >
                  {!savedList.some((s) => s.id === project.id) && (
                    <option value={project.id}>
                      {isZh ? "当前草稿" : "Current Draft"}
                    </option>
                  )}
                  {savedList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        {/* Center: Word Count <-> Duration Golden Completion Progress Bar */}
        <div className="flex min-w-[280px] flex-1 max-w-md flex-col gap-1.5 rounded-xl border border-white/[0.08] bg-[#101217] px-3.5 py-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 truncate text-zinc-200">
              <span className="font-mono font-semibold text-white">
                {totalSpokenChars} {isZh ? "字" : "ch"}
              </span>
              <span className="text-zinc-500">≈</span>
              <span className="font-mono font-semibold text-white">
                {fmtMmSs(totalDurationSec)}
              </span>
              <span className="text-zinc-500">·</span>
              <span className="truncate text-zinc-300">
                {pacing.status === "perfect"
                  ? isZh
                    ? `完美适配 ${targetDurationSec}s 黄金完播`
                    : `Ideal for ${targetDurationSec}s retention`
                  : pacing.status === "short"
                    ? isZh
                      ? `略短于 ${targetDurationSec}s 目标`
                      : `Shorter than ${targetDurationSec}s target`
                    : isZh
                      ? `超出 ${targetDurationSec}s 黄金时长`
                      : `Over ${targetDurationSec}s target`}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  pacing.status === "perfect"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : pacing.status === "short"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {pacing.matchPercent}% {isZh ? "完播匹配" : "Match"}
              </span>
              <select
                value={targetDurationSec}
                onChange={(e) =>
                  setTargetDurationSec(Number(e.target.value) as TargetDurationSec)
                }
                className="rounded border border-white/[0.1] bg-[#1a1e26] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 outline-none"
                title={isZh ? "切换目标完播时长" : "Target duration"}
              >
                {TARGET_DURATION_PRESETS.map((s) => (
                  <option key={s} value={s}>
                    {s}s
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className={`h-full rounded-full transition-all duration-300 ${pacingColor}`}
              style={{ width: `${pacingBarPct}%` }}
            />
          </div>
        </div>

        {/* Right: Voice Picker + Rate + Primary Local Re-Synth CTA */}
        <div className="flex items-center gap-2">
          <div className="w-48 sm:w-56">
            <VoicePickerDropdown
              locale={locale}
              isDark={true}
              selectedVoice={currentVoice}
              voices={allVoices}
              myVoices={myVoices}
              favoriteVoices={favoriteVoices}
              favoriteVoiceIds={favoriteVoiceIds}
              recentVoices={recentVoices}
              recommendedVoices={recommendedVoices}
              otherVoices={otherVoices}
              voiceAliases={voiceAliases}
              loadingPreviewVoice={loadingPreviewVoice}
              playingPreviewVoice={playingPreviewVoice}
              onSelect={(v) => updateNarrator({ voice: v })}
              onPreview={onPreviewVoice}
              onToggleFavorite={onToggleFavoriteVoice}
              onOpenRecordMyVoice={onOpenRecordMyVoice}
              onOpenCloudSettings={onOpenCloudSettings}
              recentLabel={t.recentVoicesGroup}
              recommendedLabel={t.recommendedGroup}
              allVoicesLabel={t.allVoicesGroup}
              searchPlaceholder={t.voiceSearchPlaceholder}
              fullWidth
            />
          </div>

          {/* Speech rate quick selector */}
          <select
            value={currentRate}
            onChange={(e) => updateNarrator({ rate: e.target.value })}
            className="h-9 rounded-lg border border-white/[0.1] bg-[#101217] px-2 font-mono text-xs text-zinc-200 outline-none hover:border-white/20"
            title={isZh ? "口播语速" : "Speech rate"}
          >
            {RATE_STEPS.map((st) => (
              <option key={st.rate} value={st.rate}>
                {st.label}
              </option>
            ))}
            {!RATE_STEPS.some((s) => s.rate === currentRate) && (
              <option value={currentRate}>{rateBadge}</option>
            )}
          </select>

          {/* Primary Orange CTA: Local Re-synthesize */}
          <button
            type="button"
            onClick={() => void synthesizeMissingBeats()}
            disabled={Boolean(synthProgress)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 px-3.5 text-xs font-semibold text-white shadow-md shadow-orange-500/20 transition hover:brightness-110 disabled:opacity-60"
          >
            {synthProgress ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {synthProgress
                ? isZh
                  ? `合成中 ${synthProgress.done}/${synthProgress.total}`
                  : `Rendering ${synthProgress.done}/${synthProgress.total}`
                : dirtyBeats.length > 0 && cachedCount > 0
                  ? isZh
                    ? `局部重合成 (仅${dirtyBeats.length}段)`
                    : `Re-render (${dirtyBeats.length} beat${dirtyBeats.length > 1 ? "s" : ""})`
                  : dirtyBeats.length > 0
                    ? isZh
                      ? `一键合成 (${dirtyBeats.length}段)`
                      : `Render All (${dirtyBeats.length})`
                    : isZh
                      ? "全部已缓存"
                      : "All Cached"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleSaveProject()}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-300 transition hover:bg-white/[0.1] hover:text-white"
            title={isZh ? "保存工程" : "Save Project"}
          >
            <Save className="h-4 w-4" />
          </button>

          {inTauri && (
            <button
              type="button"
              onClick={async () => {
                const dir = await getScenariosDirBridge("short-video");
                if (dir) void openLocalPathBridge(dir);
              }}
              className="hidden h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-300 transition hover:bg-white/[0.1] hover:text-white sm:flex"
              title={isZh ? "打开工程目录" : "Open Scenarios Folder"}
            >
              <FolderOpen className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {/* MAIN SPLIT WORKSPACE: LEFT TELEPROMPTER BEATS + RIGHT 9:16 PHONE PREVIEW */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* LEFT PANE: TELEPROMPTER BEATS */}
        <section className="flex min-h-0 flex-1 flex-col border-b border-white/[0.07] lg:border-b-0 lg:border-r">
          {/* Sub-header */}
          <div className="flex items-center justify-between gap-2 px-5 pb-2 pt-3.5">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isZh
                  ? `分镜脚本与口播分段 (${project.items.length}段) · Teleprompter Beats`
                  : `Teleprompter Beats (${project.items.length})`}
              </h2>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                {isZh
                  ? "智能断句与语速控制 · 修改单段仅局部重合成，其余段落秒级命中 SHA-256 缓存"
                  : "Smart phrasing & pacing · Edit one beat to re-render only that segment"}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSmartPasteOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-white/[0.1]"
              >
                <Wand2 className="h-3.5 w-3.5 text-amber-400" />
                <span>{isZh ? "智能拆稿" : "Smart Split"}</span>
              </button>
              <button
                type="button"
                onClick={handleAddBeat}
                className="inline-flex items-center gap-1 rounded-lg border border-orange-500/35 bg-orange-500/12 px-2.5 py-1.5 text-[11px] font-medium text-orange-200 transition hover:bg-orange-500/22"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{isZh ? "添加分镜" : "Add Beat"}</span>
              </button>
            </div>
          </div>

          {/* Beats Card List */}
          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-2">
            {project.items.map((item, idx) => {
              const tb = timelineBeats[idx];
              const isDirty = tb?.status === "dirty";
              const isCached = tb?.status === "cached";
              const isSynth = tb?.status === "synthesizing";
              const isSelected = activeBeatId === item.id;
              const charCount = countSpokenChars(item.text);
              const cps =
                tb && tb.durationSec > 0
                  ? (charCount / tb.durationSec).toFixed(1)
                  : (4.4 * rateMultiplier).toFixed(1);

              return (
                <div
                  key={item.id}
                  onClick={() => {
                    setActiveBeatId(item.id);
                    if (tb) setPlayheadSec(tb.startSec);
                  }}
                  className={`group rounded-xl border p-3.5 transition ${
                    isDirty
                      ? "border-orange-500/85 bg-orange-500/[0.07] shadow-[0_0_20px_rgba(249,115,22,0.12)]"
                      : isSelected
                        ? "border-white/25 bg-[#1b1f27]"
                        : "border-white/[0.08] bg-[#171a21] hover:border-white/[0.16]"
                  }`}
                >
                  {/* Card Header: Timecode + Label + Status Pill + Actions */}
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-200">
                        {fmtMmSs(tb?.startSec ?? 0)}–{fmtMmSs(tb?.endSec ?? 0)}
                      </span>
                      <span className="text-zinc-600">·</span>
                      <input
                        type="text"
                        value={item.label || ""}
                        onChange={(e) =>
                          handleUpdateBeat(item.id, { label: e.target.value })
                        }
                        placeholder={isZh ? "分镜标签" : "Beat Label"}
                        className="w-28 rounded bg-transparent text-xs font-semibold text-white outline-none focus:bg-white/[0.07] focus:px-1.5"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      {/* Status Badge */}
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                          isSynth
                            ? "bg-amber-500/20 text-amber-300"
                            : isCached
                              ? "bg-emerald-500/18 text-emerald-300"
                              : isDirty
                                ? "bg-orange-500/20 text-orange-300"
                                : "bg-white/[0.07] text-zinc-400"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isSynth
                              ? "animate-pulse bg-amber-400"
                              : isCached
                                ? "bg-emerald-400"
                                : isDirty
                                  ? "bg-orange-400"
                                  : "bg-zinc-500"
                          }`}
                        />
                        {isSynth
                          ? isZh
                            ? "合成中…"
                            : "Rendering…"
                          : isCached
                            ? isZh
                              ? "命中缓存"
                              : "Cached"
                            : isDirty
                              ? isZh
                                ? "已修改，待重跑"
                                : "Modified"
                              : isZh
                                ? "待合成"
                                : "Pending"}
                      </span>

                      {/* Audition Single Beat */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleAuditionBeat(item);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] text-zinc-300 transition hover:bg-orange-500 hover:text-white"
                        title={isZh ? "试听本段" : "Audition beat"}
                      >
                        {auditioningBeatId === item.id ? (
                          <Square className="h-2.5 w-2.5 fill-current" />
                        ) : (
                          <Play className="h-2.5 w-2.5 fill-current" />
                        )}
                      </button>

                      {/* Reorder & Delete */}
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMoveBeat(idx, -1);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200 disabled:opacity-25"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === project.items.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMoveBeat(idx, 1);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200 disabled:opacity-25"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={project.items.length <= 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteBeat(item.id);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 transition hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-25"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* Beat Script Textarea */}
                  <textarea
                    value={item.text}
                    onChange={(e) =>
                      handleUpdateBeat(item.id, { text: e.target.value })
                    }
                    rows={2}
                    placeholder={
                      isZh
                        ? "输入这段口播文案（支持中英文混排）..."
                        : "Write your spoken beat script..."
                    }
                    className="w-full resize-none rounded-lg border border-transparent bg-black/20 px-2.5 py-2 text-[13px] leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none transition focus:border-white/15 focus:bg-black/35"
                  />

                  {/* Card Footer Metrics */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <div className="flex items-center gap-2 font-mono">
                      <span>
                        {charCount}
                        {isZh ? "字" : " ch"}
                      </span>
                      <span>·</span>
                      <span>
                        {isZh ? `语速 ${cps}字/s` : `${cps} ch/s`}
                      </span>
                      <span>·</span>
                      <span className={isDirty ? "text-orange-300" : "text-zinc-400"}>
                        {isCached
                          ? isZh
                            ? "音频已生成"
                            : "Audio ready"
                          : isDirty
                            ? isZh
                              ? "待局部重生成 (约2秒)"
                              : "Ready for local re-render (~2s)"
                            : isZh
                              ? `预估 ${(tb?.durationSec ?? 0).toFixed(1)}s`
                              : `Est. ${(tb?.durationSec ?? 0).toFixed(1)}s`}
                      </span>
                    </div>

                    {idx > 0 && (
                      <label
                        className="flex items-center gap-1.5 text-[10px] text-zinc-500"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span>{isZh ? "段前停顿" : "Pause"}</span>
                        <input
                          type="number"
                          min={0}
                          max={1500}
                          step={50}
                          value={item.pauseBeforeMs}
                          onChange={(e) =>
                            handleUpdateBeat(item.id, {
                              pauseBeforeMs: Math.max(
                                0,
                                Math.min(1500, Number(e.target.value) || 0),
                              ),
                            })
                          }
                          className="w-14 rounded border border-white/[0.08] bg-black/30 px-1.5 py-0.5 text-right font-mono text-[10px] text-zinc-300 outline-none"
                        />
                        <span>ms</span>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Switches Bar (matching mockup: Silence Trim + Jianying Wrap) */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] bg-[#14171d] px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-5">
              {/* Toggle 1: Auto Silence Trim */}
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <button
                  type="button"
                  role="switch"
                  aria-checked={silenceTrimEnabled}
                  onClick={() => setSilenceTrimEnabled((v) => !v)}
                  className={`relative h-5 w-9 rounded-full transition ${
                    silenceTrimEnabled ? "bg-sky-500" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
                      silenceTrimEnabled ? "left-[18px]" : "left-0.5"
                    }`}
                  />
                </button>
                <Scissors className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  {isZh
                    ? `自动紧缩气口静音 (≤${silenceTrimMs}ms)`
                    : `Auto-trim breath silence (≤${silenceTrimMs}ms)`}
                </span>
              </label>

              {/* Toggle 2: Jianying Line Wrap */}
              <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-200">
                <button
                  type="button"
                  role="switch"
                  aria-checked={jianyingWrap}
                  onClick={() => setJianyingWrap((v) => !v)}
                  className={`relative h-5 w-9 rounded-full transition ${
                    jianyingWrap ? "bg-sky-500" : "bg-zinc-700"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${
                      jianyingWrap ? "left-[18px]" : "left-0.5"
                    }`}
                  />
                </button>
                <Subtitles className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  {isZh
                    ? "剪映断行 (≤14字/去末尾标点)"
                    : "CapCut wrap (≤14 CJK / strip punct)"}
                </span>
              </label>
            </div>

            {onSaveAsDocument && (
              <button
                type="button"
                onClick={() => {
                  const md = project.items
                    .map((b) => `## ${b.label || "Beat"}\n\n${b.text}`)
                    .join("\n\n");
                  onSaveAsDocument(project.title, md);
                  showToast(isZh ? "已另存为普通 Markdown 文档" : "Saved as Markdown doc");
                }}
                className="text-[11px] text-zinc-400 underline-offset-2 transition hover:text-zinc-200 hover:underline"
              >
                {isZh ? "另存为普通文档" : "Save as Markdown"}
              </button>
            )}
          </div>
        </section>

        {/* RIGHT PANE: 9:16 PHONE SAFE-ZONE PREVIEW + OPENFILM SUBTITLE PRESETS */}
        <aside className="flex w-full shrink-0 flex-col items-center justify-between overflow-y-auto bg-[#101217] px-4 py-3.5 lg:w-[410px] xl:w-[440px]">
          {/* Preview Header + Safe Zone / Position / Size Controls */}
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Smartphone className="h-3.5 w-3.5 text-zinc-400" />
              <span>
                {isZh ? "手机 9:16 预览 (字幕安全区)" : "9:16 Safe Zone Preview"}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowSafeZone((v) => !v)}
                className={`rounded-md border px-1.5 py-0.5 text-[10px] transition ${
                  showSafeZone
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                    : "border-white/[0.08] bg-white/[0.03] text-zinc-400"
                }`}
                title={isZh ? "显示/隐藏安全区参考线" : "Toggle Safe Zone Grid"}
              >
                <Grid className="h-3 w-3" />
              </button>

              <select
                value={subtitlePosition}
                onChange={(e) => setSubtitlePosition(e.target.value as SubtitlePosition)}
                className="rounded-md border border-white/[0.08] bg-[#171a21] px-1.5 py-0.5 text-[10px] text-zinc-300 outline-none"
                title={isZh ? "字幕位置" : "Subtitle Position"}
              >
                <option value="safe-bottom">{isZh ? "黄金下区" : "Safe Bottom"}</option>
                <option value="center">{isZh ? "居中强调" : "Center"}</option>
                <option value="upper-third">{isZh ? "上三分区" : "Upper Third"}</option>
              </select>

              <div className="flex overflow-hidden rounded-md border border-white/[0.08] bg-[#171a21] text-[10px]">
                {(["sm", "md", "lg"] as SubtitleSizeScale[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setSubtitleSize(sz)}
                    className={`px-1.5 py-0.5 uppercase transition ${
                      subtitleSize === sz
                        ? "bg-orange-500 font-semibold text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 9:16 SMARTPHONE DEVICE MOCKUP */}
          <div className="my-2.5 flex flex-1 items-center justify-center">
            <div className="relative flex aspect-[9/19] h-[330px] flex-col overflow-hidden rounded-[32px] border-[4px] border-zinc-700/80 bg-gradient-to-b from-[#1e2430] via-[#131720] to-[#0b0d12] shadow-2xl xl:h-[360px]">
              {/* Dynamic Island */}
              <div className="mx-auto mt-2.5 h-4 w-16 rounded-full bg-black" />

              {/* Safe Zone Overlay Grid (Douyin / TikTok / Reels Safe Area) */}
              {showSafeZone && (
                <div className="pointer-events-none absolute inset-0">
                  {/* Top & Bottom danger zones */}
                  <div className="absolute inset-x-0 top-0 h-[14%] border-b border-dashed border-white/15 bg-black/20" />
                  <div className="absolute inset-x-0 bottom-0 h-[18%] border-t border-dashed border-white/15 bg-black/25" />
                  {/* Left & Right safe rails */}
                  <div className="absolute bottom-[18%] left-[12%] top-[14%] border-l border-dashed border-white/15" />
                  <div className="absolute bottom-[18%] right-[20%] top-[14%] border-r border-dashed border-white/15" />
                  {/* Safe Zone label */}
                  <div className="absolute inset-x-0 top-[44%] text-center text-[10px] font-medium text-white/30">
                    <div>{isZh ? "字幕安全区" : "Safe Zone"}</div>
                    <div className="font-mono text-[9px]">(9:16 Safe Area)</div>
                  </div>
                </div>
              )}

              {/* Simulated Right-Side Douyin/TikTok Social Stack */}
              <div className="pointer-events-none absolute bottom-16 right-2.5 flex flex-col items-center gap-2.5 opacity-40">
                <div className="h-6 w-6 rounded-full border border-white/40 bg-zinc-700" />
                <div className="h-4 w-4 rounded-full bg-rose-400/70" />
                <div className="h-4 w-4 rounded-full bg-zinc-400/70" />
                <div className="h-4 w-4 rounded-full bg-zinc-400/70" />
              </div>

              {/* LIVE SYNCED SUBTITLE STAGE */}
              <div
                className={`relative z-10 flex flex-1 flex-col px-4 pr-8 ${
                  subtitlePosition === "center"
                    ? "justify-center"
                    : subtitlePosition === "upper-third"
                      ? "justify-start pt-12"
                      : "justify-end pb-14"
                }`}
              >
                {renderPhoneSubtitle()}
              </div>

              {/* Simulated Bottom App Caption + Nav Bar */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-1.5 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2.5 pt-4">
                <div className="h-1.5 w-20 rounded-full bg-white/25" />
                <div className="h-1.5 w-32 rounded-full bg-white/15" />
                <div className="flex items-center justify-between pt-1 text-[9px] text-white/35">
                  <span>⌂</span>
                  <span>⌕</span>
                  <span className="rounded bg-white/25 px-1.5 text-white">+</span>
                  <span>✉</span>
                  <span>◯</span>
                </div>
              </div>
            </div>
          </div>

          {/* OPENFILM & JIANYING SUBTITLE PRESETS STRIP */}
          <div className="w-full space-y-1.5">
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span className="font-medium uppercase tracking-wider">
                {isZh ? "字幕视觉预设 · OpenFilm & 剪映" : "Subtitle Presets · OpenFilm"}
              </span>
              <span className="font-mono text-zinc-500">
                {SHORT_VIDEO_SUBTITLE_PRESETS.length} {isZh ? "款" : "styles"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SHORT_VIDEO_SUBTITLE_PRESETS.map((preset) => {
                const active = subtitlePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSubtitlePresetId(preset.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? "border-orange-500 bg-orange-500/20 text-orange-100 shadow-sm"
                        : "border-white/[0.09] bg-[#171a21] text-zinc-300 hover:border-white/20 hover:text-white"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: preset.accent }}
                    />
                    <span>{preset.names[locale]}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* BOTTOM OPENFILM-STYLE MULTITRACK TIMELINE (A1 Voiceover + T1 Smart Subtitles) */}
      <ShortVideoTimeline
        isZh={isZh}
        voiceLabel={voiceDisplayName}
        rateBadge={rateBadge}
        totalDurationSec={totalDurationSec}
        playheadSec={playheadSec}
        isPlaying={isPlaying}
        isSynthesizing={Boolean(synthProgress)}
        synthProgress={synthProgress}
        liveLevel={liveLevel}
        voiceMuted={voiceMuted}
        silenceTrimEnabled={silenceTrimEnabled}
        silenceTrimMs={silenceTrimMs}
        beats={timelineBeats}
        subtitleCues={subtitleCues}
        activeBeatId={activeBeatId}
        activeCueId={activeCue?.id ?? null}
        dirtyCount={dirtyBeats.length}
        tool={timelineTool}
        zoom={timelineZoom}
        canUndo={historyVersion >= 0 && undoStackRef.current.length > 0}
        canRedo={historyVersion >= 0 && redoStackRef.current.length > 0}
        onChangeTool={setTimelineTool}
        onChangeZoom={setTimelineZoom}
        onTogglePlay={handleTogglePlay}
        onSeek={(sec, restart) => {
          setPlayheadSec(sec);
          if (restart) {
            void startPlaybackFrom(sec);
          }
        }}
        onSelectBeat={(beatId, startSec) => {
          setActiveBeatId(beatId);
          setPlayheadSec(startSec);
        }}
        onPlayBeat={(beatId, startSec) => {
          setActiveBeatId(beatId);
          void startPlaybackFrom(startSec);
        }}
        onToggleVoiceMute={() => setVoiceMuted((v) => !v)}
        onAdjustBeatPause={handleAdjustBeatPauseTimeline}
        onReorderBeat={handleReorderBeat}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onSplitBeatAtTime={handleSplitBeatAtTime}
        onDuplicateSelected={handleDuplicateSelectedBeat}
        onDeleteSelected={handleDeleteSelectedBeat}
        onUndo={handleUndoTimeline}
        onRedo={handleRedoTimeline}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onSynthesizeDirty={() => void synthesizeMissingBeats()}
      />

      {/* BOTTOM EXPORT ACTION FOOTER (matching mockup) */}
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#13161c] px-4 py-2">
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          <span className="font-mono text-zinc-300">
            {fmtMmSs(playheadSec)} / {fmtMmSs(totalDurationSec)}
          </span>
          <span className="text-zinc-600">·</span>
          <span>
            {isZh
              ? `已缓存 ${cachedCount}/${project.items.length} 段 · ${subtitleCues.length} 条字幕`
              : `${cachedCount}/${project.items.length} cached · ${subtitleCues.length} captions`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(isExporting)}
            onClick={() => void handleExportMp3()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-50"
          >
            {isExporting === "mp3" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileAudio className="h-3.5 w-3.5 text-sky-400" />
            )}
            <span>{isZh ? "导出干声 MP3" : "Export MP3"}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(isExporting)}
            onClick={() => void handleExportSrt()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-50"
          >
            {isExporting === "srt" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span>{isZh ? "导出剪映 SRT" : "Export CapCut SRT"}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(isExporting)}
            onClick={() => void handleExportAss()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.1] disabled:opacity-50"
            title={
              isZh
                ? "导出带 OpenFilm 样式的 1080×1920 竖屏 ASS 字幕"
                : "Export 1080x1920 styled ASS subtitles"
            }
          >
            {isExporting === "ass" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileCode2 className="h-3.5 w-3.5 text-orange-400" />
            )}
            <span>{isZh ? "导出样式 ASS" : "Export ASS"}</span>
          </button>

          <button
            type="button"
            disabled={Boolean(isExporting)}
            onClick={() => void handleExportBundle()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 px-3.5 text-xs font-semibold text-white shadow-md shadow-orange-500/20 transition hover:brightness-110 disabled:opacity-50"
          >
            {isExporting === "bundle" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Package className="h-3.5 w-3.5" />
            )}
            <span>
              {isZh ? "一键打包 MP3 + 剪映 SRT" : "Export MP3 + CapCut SRT Pack"}
            </span>
          </button>
        </div>
      </footer>

      {/* SMART SPLIT PASTE MODAL */}
      {smartPasteOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#161920] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Wand2 className="h-4 w-4 text-amber-400" />
                <span>
                  {isZh ? "粘贴口播稿 · 智能拆分为黄金分镜" : "Smart Split Short Video Script"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSmartPasteOpen(false)}
                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              {isZh
                ? "直接粘贴整段抖音/小红书/YouTube Shorts 口播文案，将自动按「3秒钩子 / 核心卖点 / 案例实证 / 结尾转化」拆分为独立分镜卡片。"
                : "Paste your raw script to automatically split it into 3s Hook, Core Value, Proof, and CTA beats."}
            </p>
            <textarea
              value={smartPasteText}
              onChange={(e) => setSmartPasteText(e.target.value)}
              rows={7}
              placeholder={
                isZh
                  ? "在这里粘贴你的短视频口播全文..."
                  : "Paste your short-video script here..."
              }
              className="mt-3 w-full rounded-xl border border-white/[0.1] bg-[#0e1014] p-3 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-orange-500/60"
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSmartPasteOpen(false)}
                className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={!smartPasteText.trim()}
                onClick={handleApplySmartPaste}
                className="inline-flex items-center gap-1.5 rounded-lg bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-orange-400 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isZh ? "拆分为分镜" : "Split into Beats"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OPENFILM KEYBOARD SHORTCUTS CHEAT SHEET MODAL */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-white/[0.1] bg-[#161920] p-5 text-zinc-100 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Keyboard className="h-4 w-4 text-orange-400" />
                <span>{isZh ? "时间轴快捷键（OpenFilm 风格）" : "Timeline Shortcuts"}</span>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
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
                  ["[ / ]", isZh ? "跳到上一条 / 下一条分镜" : "Previous / Next beat"],
                  ["V / C", isZh ? "选择工具 / 剃刀剪切工具" : "Select / Razor tool"],
                  ["S / ⌘B", isZh ? "在播放头处分割分镜" : "Split beat at playhead"],
                  ["⌘D", isZh ? "复制选中分镜" : "Duplicate selected beat"],
                  ["Delete / ⌫", isZh ? "删除选中分镜" : "Delete selected beat"],
                  ["⌘Z / ⇧⌘Z", isZh ? "撤销 / 重做" : "Undo / Redo"],
                  ["M", isZh ? "静音 / 取消静音口播轨" : "Mute / Unmute voiceover"],
                  ["+ / - / ⌘滚轮", isZh ? "放大 / 缩小时间轴" : "Zoom timeline in / out"],
                ] as const
              ).map(([keys, desc]) => (
                <div
                  key={keys}
                  className="flex items-center justify-between rounded-lg bg-[#0e1014] px-3 py-1.5"
                >
                  <span className="text-zinc-300">{desc}</span>
                  <kbd className="rounded border border-white/10 bg-[#181b22] px-1.5 py-0.5 font-mono text-[10px] text-orange-400">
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
