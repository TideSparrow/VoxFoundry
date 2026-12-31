import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  FilePlus2,
  FileText,
  FolderDown,
  FolderOpen,
  Loader2,
  Moon,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  buildAudiobookMarkdown,
  buildOfflineAudiobookHtml,
  chaptersToScenarioItems,
  countReadableUnits,
  createStarterAudiobookProject,
  encodeAudiobookExportProfile,
  estimateChapterSeconds,
  formatDurationMmSs,
  formatWordCountCompact,
  parseAudiobookExportProfile,
  rateNumberToPercent,
  scenarioItemsToChapters,
  splitChapterTextToSegments,
  splitTextIntoChapters,
  type AudiobookChapter,
  type AudiobookSegment,
  type AudiobookSegmentRole,
  type AudiobookSettings,
  type OfflineAudiobookChapterPayload,
} from "../lib/audiobookStudio";
import {
  assembleShortVideoAudioBridge,
  exportAudiobookChaptersBridge,
  getScenarioProject,
  listScenarioProjects,
  saveScenarioProject,
  type ScenarioProject,
  type ScenarioProjectSummary,
} from "../lib/scenariosBridge";
import {
  downloadTextFile,
  revealInFileManagerBridge,
  saveSingleFileWithDialogBridge,
  slugifyTitle,
  synthesizeDocumentBridge,
} from "../lib/ttsBridge";
import type { VoiceInfo } from "../lib/types";
import { getVoiceDisplayMeta, type VoiceAliasMap } from "../lib/voiceAliases";
import { VoicePickerDropdown } from "./VoicePickerDropdown";

export interface AudiobookStudioProps {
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

interface SegmentAudioClip {
  fingerprint: string;
  audioBase64: string;
  blobUrl: string;
  durationSecs: number;
}

interface ChapterAudioState {
  fingerprint: string;
  audioBase64: string;
  blobUrl: string;
  durationSecs: number;
  peaks: number[];
  segmentTimings: Array<{
    segmentId: string;
    startSecs: number;
    endSecs: number;
  }>;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];
const RATE_PRESETS = [0.85, 1.0, 1.15, 1.25];
const PAUSE_PRESETS = [280, 420, 650];
const SLEEP_PRESETS = [0, 15, 30, 60];

function segmentFingerprint(text: string, voice: string, rateStr: string, pitchStr: string): string {
  return `${voice}|${rateStr}|${pitchStr}|${text.trim()}`;
}

function base64ToBlobUrl(base64: string, mime = "audio/mpeg"): string {
  const clean = base64.includes(",") ? base64.split(",")[1] : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function concatBase64Mp3(chunks: string[]): string {
  const decoded = chunks.map((b64) => {
    const clean = b64.includes(",") ? b64.split(",")[1] : b64;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  });
  const total = decoded.reduce((acc, arr) => acc + arr.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const arr of decoded) {
    merged.set(arr, offset);
    offset += arr.length;
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < merged.length; i += chunkSize) {
    binary += String.fromCharCode(...merged.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function buildFallbackWaveform(count: number, seed: number): number[] {
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.sin((i + 1) * 0.48 + seed) * 0.5 + 0.5;
    const b = Math.cos((i + 1) * 0.23 + seed * 1.4) * 0.5 + 0.5;
    const env = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
    bars.push(Math.max(0.14, Math.min(0.95, (a * 0.58 + b * 0.42) * (0.35 + 0.65 * env))));
  }
  return bars;
}

async function decodePeaksFromBase64(
  base64: string,
  count = 64,
): Promise<{ durationSecs: number; peaks: number[] }> {
  try {
    const clean = base64.includes(",") ? base64.split(",")[1] : base64;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return { durationSecs: 0, peaks: buildFallbackWaveform(count, 3) };
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      const ch = decoded.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / count));
      const peaks: number[] = [];
      let maxVal = 0.01;
      for (let i = 0; i < count; i++) {
        let sum = 0;
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        for (let j = start; j < end; j++) {
          const v = Math.abs(ch[j]);
          if (v > sum) sum = v;
        }
        peaks.push(sum);
        if (sum > maxVal) maxVal = sum;
      }
      return {
        durationSecs: decoded.duration,
        peaks: peaks.map((p) => Math.max(0.12, Math.min(1, p / maxVal))),
      };
    } finally {
      void ctx.close().catch(() => {});
    }
  } catch {
    return { durationSecs: 0, peaks: buildFallbackWaveform(count, 5) };
  }
}

export const AudiobookStudio: React.FC<AudiobookStudioProps> = ({
  locale,
  t,
  isDark,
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
  const starter = useMemo(
    () => createStarterAudiobookProject(locale, defaultVoice),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [project, setProject] = useState<ScenarioProject>(starter);
  const [savedList, setSavedList] = useState<ScenarioProjectSummary[]>([]);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  const [chapters, setChapters] = useState<AudiobookChapter[]>(() =>
    scenarioItemsToChapters(starter.items),
  );
  const [settings, setSettings] = useState<AudiobookSettings>(() =>
    parseAudiobookExportProfile(starter.exportProfile, starter.rules.autoDialogueVoices),
  );
  const [narratorVoice, setNarratorVoice] = useState<string>(
    () => starter.voiceCast.find((c) => c.id === "narrator")?.voice || defaultVoice,
  );
  const [dialogueVoice, setDialogueVoice] = useState<string>(
    () => starter.voiceCast.find((c) => c.id === "dialogue")?.voice || defaultVoice,
  );

  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    () => scenarioItemsToChapters(starter.items)[0]?.id || "",
  );
  const [viewMode, setViewMode] = useState<"cards" | "raw">("cards");
  const [roleOverrides, setRoleOverrides] = useState<Record<string, AudiobookSegmentRole>>({});

  // Synthesis & cache state
  const segmentCacheRef = useRef<Map<string, SegmentAudioClip>>(new Map());
  const [chapterAudioMap, setChapterAudioMap] = useState<Record<string, ChapterAudioState>>({});
  const chapterAudioMapRef = useRef<Record<string, ChapterAudioState>>({});
  useEffect(() => {
    chapterAudioMapRef.current = chapterAudioMap;
  }, [chapterAudioMap]);

  const [synthProgress, setSynthProgress] = useState<Record<string, number>>({});
  const [isSynthesizingAll, setIsSynthesizingAll] = useState(false);
  const [synthesizingChapterId, setSynthesizingChapterId] = useState<string | null>(null);
  const cancelSynthRef = useRef(false);
  const [auditioningSegId, setAuditioningSegId] = useState<string | null>(null);

  // Playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingChapterId, setPlayingChapterId] = useState<string | null>(null);
  const [currentTimeSecs, setCurrentTimeSecs] = useState(0);
  const [durationSecs, setDurationSecs] = useState(0);
  const [playbackSpeedIdx, setPlaybackSpeedIdx] = useState(1);

  // Import modal & Export state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRawText, setImportRawText] = useState("");
  const [importTitleInput, setImportTitleInput] = useState("");
  const [importSourceBadge, setImportSourceBadge] = useState(
    locale === "zh-CN" ? "TXT 导入" : "TXT Import",
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isExportingMp3Dir, setIsExportingMp3Dir] = useState(false);
  const [isExportingOfflineHtml, setIsExportingOfflineHtml] = useState(false);
  const [lastExportFolder, setLastExportFolder] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  // Load saved projects & initialProjectId if provided
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await listScenarioProjects("audiobook");
        if (!active) return;
        setSavedList(list);
        if (initialProjectId) {
          const loaded = await getScenarioProject("audiobook", initialProjectId);
          if (active && loaded) {
            setProject(loaded);
            const loadedChapters = scenarioItemsToChapters(loaded.items);
            setChapters(loadedChapters);
            setSettings(
              parseAudiobookExportProfile(loaded.exportProfile, loaded.rules.autoDialogueVoices),
            );
            const nv = loaded.voiceCast.find((c) => c.id === "narrator")?.voice;
            const dv = loaded.voiceCast.find((c) => c.id === "dialogue")?.voice;
            if (nv) setNarratorVoice(nv);
            if (dv) setDialogueVoice(dv);
            if (loadedChapters[0]) setSelectedChapterId(loadedChapters[0].id);
          }
        }
      } catch {
        // ignore initial load errors
      }
    })();
    return () => {
      active = false;
    };
  }, [initialProjectId]);

  // Cleanup blob URLs on unmount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
      }
      if (auditionAudioRef.current) {
        auditionAudioRef.current.pause();
        auditionAudioRef.current.src = "";
      }
      segmentCacheRef.current.forEach((c) => URL.revokeObjectURL(c.blobUrl));
      Object.values(chapterAudioMapRef.current).forEach((c) => URL.revokeObjectURL(c.blobUrl));
    };
  }, []);

  // Auto-save debounced to scenarios/audiobook/<id>.json
  const saveTimerRef = useRef<number | null>(null);
  const persistProjectNow = useCallback(
    async (
      nextTitle: string,
      nextChapters: AudiobookChapter[],
      nextSettings: AudiobookSettings,
      nextNarrator: string,
      nextDialogue: string,
    ) => {
      const updated: ScenarioProject = {
        ...project,
        kind: "audiobook",
        title: nextTitle.trim() || project.title,
        updatedAtMs: Date.now(),
        voiceCast: [
          {
            id: "narrator",
            name: locale === "zh-CN" ? "旁白" : "Narrator",
            voice: nextNarrator,
            rate: rateNumberToPercent(nextSettings.narratorRate),
            pitch: defaultPitch || "+0Hz",
            color: "#14b8a6",
          },
          {
            id: "dialogue",
            name: locale === "zh-CN" ? "引号对话" : "Dialogue",
            voice: nextDialogue,
            rate: rateNumberToPercent(nextSettings.dialogueRate),
            pitch: defaultPitch || "+0Hz",
            color: "#f59e0b",
          },
        ],
        items: chaptersToScenarioItems(nextChapters, nextNarrator, nextSettings),
        rules: {
          ...project.rules,
          autoDialogueVoices: nextSettings.autoDialogueVoice,
        },
        exportProfile: encodeAudiobookExportProfile(nextSettings),
      };
      setProject(updated);
      try {
        await saveScenarioProject(updated);
        const list = await listScenarioProjects("audiobook");
        setSavedList(list);
      } catch {
        // ignore background persist failures
      }
    },
    [defaultPitch, locale, project],
  );

  useEffect(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistProjectNow(project.title, chapters, settings, narratorVoice, dialogueVoice);
    }, 900);
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.title, chapters, settings, narratorVoice, dialogueVoice]);

  const selectedChapter = useMemo(
    () => chapters.find((c) => c.id === selectedChapterId) || chapters[0] || null,
    [chapters, selectedChapterId],
  );
  const selectedChapterIndex = useMemo(
    () => (selectedChapter ? chapters.findIndex((c) => c.id === selectedChapter.id) : -1),
    [chapters, selectedChapter],
  );

  const getChapterSegments = useCallback(
    (ch: AudiobookChapter): AudiobookSegment[] => {
      const raw = splitChapterTextToSegments(ch.id, ch.rawText, settings.autoDialogueVoice);
      return raw.map((seg) => ({
        ...seg,
        role: roleOverrides[seg.id] ?? seg.role,
      }));
    },
    [roleOverrides, settings.autoDialogueVoice],
  );

  const selectedSegments = useMemo(
    () => (selectedChapter ? getChapterSegments(selectedChapter) : []),
    [getChapterSegments, selectedChapter],
  );

  const totalWordCount = useMemo(
    () => chapters.reduce((acc, ch) => acc + countReadableUnits(ch.rawText), 0),
    [chapters],
  );

  const narratorVoiceMeta = useMemo(() => {
    const info: VoiceInfo =
      allVoices.find((v) => v.shortName === narratorVoice) ||
      myVoices.find((v) => v.shortName === narratorVoice) || {
        name: narratorVoice,
        shortName: narratorVoice,
        friendlyName: narratorVoice,
        locale: locale === "zh-CN" ? "zh-CN" : "en-US",
        gender: "Male",
        suggestedCodec: "audio-24khz-48kbitrate-mono-mp3",
        status: "GA",
      };
    return getVoiceDisplayMeta(info, voiceAliases, locale);
  }, [allVoices, locale, myVoices, narratorVoice, voiceAliases]);

  const dialogueVoiceMeta = useMemo(() => {
    const info: VoiceInfo =
      allVoices.find((v) => v.shortName === dialogueVoice) ||
      myVoices.find((v) => v.shortName === dialogueVoice) || {
        name: dialogueVoice,
        shortName: dialogueVoice,
        friendlyName: dialogueVoice,
        locale: locale === "zh-CN" ? "zh-CN" : "en-US",
        gender: "Female",
        suggestedCodec: "audio-24khz-48kbitrate-mono-mp3",
        status: "GA",
      };
    return getVoiceDisplayMeta(info, voiceAliases, locale);
  }, [allVoices, dialogueVoice, locale, myVoices, voiceAliases]);

  const getVoiceForSegment = useCallback(
    (seg: AudiobookSegment): { voice: string; rateStr: string } => {
      if (seg.role === "dialogue" && settings.autoDialogueVoice) {
        return {
          voice: seg.voiceOverride || dialogueVoice,
          rateStr: rateNumberToPercent(settings.dialogueRate),
        };
      }
      return {
        voice: seg.voiceOverride || narratorVoice,
        rateStr: rateNumberToPercent(settings.narratorRate),
      };
    },
    [dialogueVoice, narratorVoice, settings.autoDialogueVoice, settings.dialogueRate, settings.narratorRate],
  );

  const computeChapterFingerprint = useCallback(
    (ch: AudiobookChapter): string => {
      const segs = getChapterSegments(ch);
      return [
        settings.paragraphPauseMs,
        ...segs.map((seg) => {
          const { voice, rateStr } = getVoiceForSegment(seg);
          return segmentFingerprint(seg.text, voice, rateStr, defaultPitch || "+0Hz");
        }),
      ].join("::");
    },
    [defaultPitch, getChapterSegments, getVoiceForSegment, settings.paragraphPauseMs],
  );

  const synthesizeSegment = useCallback(
    async (seg: AudiobookSegment): Promise<SegmentAudioClip> => {
      const { voice, rateStr } = getVoiceForSegment(seg);
      const pitchStr = defaultPitch || "+0Hz";
      const fp = segmentFingerprint(seg.text, voice, rateStr, pitchStr);
      const cached = segmentCacheRef.current.get(fp);
      if (cached) return cached;

      const res = await synthesizeDocumentBridge({
        title: `${project.title}-${seg.id}`,
        markdown: seg.text,
        defaultVoice: voice,
        defaultRate: rateStr,
        defaultPitch: pitchStr,
      });
      const blobUrl = base64ToBlobUrl(res.audioBase64);
      const dur =
        res.summary?.durationSecs && res.summary.durationSecs > 0
          ? res.summary.durationSecs
          : estimateChapterSeconds(
              seg.text,
              seg.role === "dialogue" ? settings.dialogueRate : settings.narratorRate,
            );
      const clip: SegmentAudioClip = {
        fingerprint: fp,
        audioBase64: res.audioBase64,
        blobUrl,
        durationSecs: dur,
      };
      segmentCacheRef.current.set(fp, clip);
      return clip;
    },
    [defaultPitch, getVoiceForSegment, settings.dialogueRate, settings.narratorRate],
  );

  const synthesizeChapter = useCallback(
    async (ch: AudiobookChapter): Promise<ChapterAudioState | null> => {
      const fp = computeChapterFingerprint(ch);
      const existing = chapterAudioMapRef.current[ch.id];
      if (existing && existing.fingerprint === fp) {
        return existing;
      }

      const segs = getChapterSegments(ch);
      if (segs.length === 0) return null;

      setSynthesizingChapterId(ch.id);
      setSynthProgress((prev) => ({ ...prev, [ch.id]: 4 }));

      try {
        const clips: Array<{ seg: AudiobookSegment; clip: SegmentAudioClip }> = [];
        for (let i = 0; i < segs.length; i++) {
          if (cancelSynthRef.current) return null;
          const clip = await synthesizeSegment(segs[i]);
          clips.push({ seg: segs[i], clip });
          const pct = Math.max(8, Math.round(((i + 1) / segs.length) * 90));
          setSynthProgress((prev) => ({ ...prev, [ch.id]: pct }));
        }

        let audioBase64 = "";
        let totalDuration = 0;
        let segmentTimings: Array<{ segmentId: string; startSecs: number; endSecs: number }> = [];

        if (inTauri && clips.length > 0) {
          const assembled = await assembleShortVideoAudioBridge({
            segments: clips.map((item, idx) => ({
              id: item.seg.id,
              audioBase64: item.clip.audioBase64,
              pauseBeforeMs: idx === 0 ? 0 : settings.paragraphPauseMs,
            })),
            silenceTrimMs: null,
          });
          audioBase64 = assembled.audioBase64;
          totalDuration = assembled.totalDurationSecs;
          segmentTimings = assembled.timings.map((tm) => ({
            segmentId: tm.id,
            startSecs: tm.startSecs,
            endSecs: tm.endSecs,
          }));
        } else {
          audioBase64 = concatBase64Mp3(clips.map((c) => c.clip.audioBase64));
          let cursor = 0;
          segmentTimings = clips.map((c) => {
            const start = cursor;
            const end = cursor + c.clip.durationSecs;
            cursor = end;
            return { segmentId: c.seg.id, startSecs: start, endSecs: end };
          });
          totalDuration = cursor;
        }

        const decoded = await decodePeaksFromBase64(audioBase64, 64);
        const finalDuration =
          decoded.durationSecs > 0 ? decoded.durationSecs : Math.max(totalDuration, 1);
        const blobUrl = base64ToBlobUrl(audioBase64);

        const prevUrl = chapterAudioMapRef.current[ch.id]?.blobUrl;
        if (prevUrl) URL.revokeObjectURL(prevUrl);

        const nextState: ChapterAudioState = {
          fingerprint: fp,
          audioBase64,
          blobUrl,
          durationSecs: finalDuration,
          peaks: decoded.peaks,
          segmentTimings,
        };
        setChapterAudioMap((prev) => ({ ...prev, [ch.id]: nextState }));
        setSynthProgress((prev) => ({ ...prev, [ch.id]: 100 }));
        return nextState;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`${t.audiobookSynthFailed}: ${msg}`);
        return null;
      } finally {
        setSynthesizingChapterId((cur) => (cur === ch.id ? null : cur));
      }
    },
    [
      computeChapterFingerprint,
      getChapterSegments,
      inTauri,
      settings.paragraphPauseMs,
      showToast,
      synthesizeSegment,
      t.audiobookSynthFailed,
    ],
  );

  const synthesizeAllChapters = useCallback(async (): Promise<
    Record<string, ChapterAudioState> | null
  > => {
    if (isSynthesizingAll) {
      cancelSynthRef.current = true;
      return null;
    }
    cancelSynthRef.current = false;
    setIsSynthesizingAll(true);
    const resultMap: Record<string, ChapterAudioState> = { ...chapterAudioMapRef.current };
    try {
      for (const ch of chapters) {
        if (cancelSynthRef.current) {
          showToast(t.audiobookSynthCancelled);
          return null;
        }
        const state = await synthesizeChapter(ch);
        if (!state) return null;
        resultMap[ch.id] = state;
      }
      showToast(t.audiobookSynthAllDone);
      return resultMap;
    } finally {
      setIsSynthesizingAll(false);
    }
  }, [
    chapters,
    isSynthesizingAll,
    showToast,
    synthesizeChapter,
    t.audiobookSynthAllDone,
    t.audiobookSynthCancelled,
  ]);

  // Audition single segment
  const handleAuditionSegment = useCallback(
    async (seg: AudiobookSegment) => {
      if (auditioningSegId === seg.id && auditionAudioRef.current) {
        auditionAudioRef.current.pause();
        setAuditioningSegId(null);
        return;
      }
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setIsPlaying(false);
      }
      setAuditioningSegId(seg.id);
      try {
        const clip = await synthesizeSegment(seg);
        if (!auditionAudioRef.current) {
          auditionAudioRef.current = new Audio();
        }
        const el = auditionAudioRef.current;
        el.pause();
        el.src = clip.blobUrl;
        el.onended = () => setAuditioningSegId(null);
        el.onerror = () => setAuditioningSegId(null);
        await el.play();
      } catch (err) {
        setAuditioningSegId(null);
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [auditioningSegId, showToast, synthesizeSegment],
  );

  // Play / Pause current chapter
  const playChapter = useCallback(
    async (ch: AudiobookChapter, startAtSecs?: number) => {
      setSelectedChapterId(ch.id);
      if (auditionAudioRef.current) {
        auditionAudioRef.current.pause();
        setAuditioningSegId(null);
      }
      let state: ChapterAudioState | null = chapterAudioMapRef.current[ch.id] ?? null;
      const expectedFp = computeChapterFingerprint(ch);
      if (!state || state.fingerprint !== expectedFp) {
        state = await synthesizeChapter(ch);
      }
      if (!state) return;

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const el = audioRef.current;
      const sameSource = playingChapterId === ch.id && el.src === state.blobUrl;
      if (!sameSource) {
        el.src = state.blobUrl;
        setPlayingChapterId(ch.id);
        setDurationSecs(state.durationSecs);
      }
      el.playbackRate = SPEED_OPTIONS[playbackSpeedIdx] ?? 1.0;
      if (typeof startAtSecs === "number") {
        el.currentTime = Math.max(0, Math.min(state.durationSecs, startAtSecs));
      }
      el.ontimeupdate = () => {
        setCurrentTimeSecs(el.currentTime);
        if (el.duration && Number.isFinite(el.duration)) {
          setDurationSecs(el.duration);
        }
      };
      el.onended = () => {
        setIsPlaying(false);
        const curIdx = chapters.findIndex((c) => c.id === ch.id);
        if (curIdx >= 0 && curIdx + 1 < chapters.length) {
          const nextCh = chapters[curIdx + 1];
          if (chapterAudioMapRef.current[nextCh.id]) {
            void playChapter(nextCh, 0);
          }
        }
      };
      await el.play();
      setIsPlaying(true);
    },
    [chapters, computeChapterFingerprint, playbackSpeedIdx, playingChapterId, synthesizeChapter],
  );

  const handleTogglePlay = useCallback(() => {
    if (!selectedChapter) return;
    if (isPlaying && playingChapterId === selectedChapter.id && audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }
    if (
      !isPlaying &&
      playingChapterId === selectedChapter.id &&
      audioRef.current &&
      audioRef.current.src
    ) {
      void audioRef.current.play();
      setIsPlaying(true);
      return;
    }
    void playChapter(selectedChapter);
  }, [isPlaying, playChapter, playingChapterId, selectedChapter]);

  const handleCycleSpeed = useCallback(() => {
    const nextIdx = (playbackSpeedIdx + 1) % SPEED_OPTIONS.length;
    setPlaybackSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEED_OPTIONS[nextIdx];
    }
  }, [playbackSpeedIdx]);

  const handleSeekFraction = useCallback(
    (fraction: number) => {
      if (!audioRef.current || !durationSecs) return;
      const clamped = Math.max(0, Math.min(1, fraction));
      audioRef.current.currentTime = clamped * durationSecs;
      setCurrentTimeSecs(clamped * durationSecs);
    },
    [durationSecs],
  );

  // Active playing segment highlight
  const activePlayingSegmentId = useMemo(() => {
    if (!selectedChapter || playingChapterId !== selectedChapter.id) return null;
    const chAudio = chapterAudioMap[selectedChapter.id];
    if (!chAudio) return null;
    const hit = chAudio.segmentTimings.find(
      (tm) => currentTimeSecs >= tm.startSecs && currentTimeSecs <= tm.endSecs + 0.15,
    );
    return hit?.segmentId ?? null;
  }, [chapterAudioMap, currentTimeSecs, playingChapterId, selectedChapter]);

  // Chapter CRUD
  const handleAddChapter = () => {
    const nextNum = chapters.length + 1;
    const newCh: AudiobookChapter = {
      id: `ch-${Date.now()}`,
      title: locale === "zh-CN" ? `第${nextNum}章 新章节` : `Chapter ${nextNum}`,
      rawText:
        locale === "zh-CN"
          ? "在这里输入本章节的正文内容。\n\n“带引号的对话会自动切换为对话角色音色。”"
          : 'Write your chapter narration here.\n\n"Quoted dialogue lines automatically switch to the dialogue voice."',
    };
    setChapters((prev) => [...prev, newCh]);
    setSelectedChapterId(newCh.id);
  };

  const handleDeleteChapter = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (chapters.length <= 1) return;
    setChapters((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (selectedChapterId === id && next[0]) {
        setSelectedChapterId(next[0].id);
      }
      return next;
    });
  };

  const handleMoveChapter = (idx: number, dir: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const target = idx + dir;
    if (target < 0 || target >= chapters.length) return;
    setChapters((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  };

  const handleUpdateChapterText = (chapterId: string, nextRawText: string) => {
    setChapters((prev) =>
      prev.map((c) => (c.id === chapterId ? { ...c, rawText: nextRawText } : c)),
    );
  };

  const handleUpdateChapterTitle = (chapterId: string, nextTitle: string) => {
    setChapters((prev) =>
      prev.map((c) => (c.id === chapterId ? { ...c, title: nextTitle } : c)),
    );
  };

  const handleToggleSegmentRole = (seg: AudiobookSegment) => {
    setRoleOverrides((prev) => ({
      ...prev,
      [seg.id]: seg.role === "dialogue" ? "narrator" : "dialogue",
    }));
  };

  // Import TXT / MD
  const importPreviewChapters = useMemo(() => {
    if (!importRawText.trim()) return [];
    return splitTextIntoChapters(
      importRawText,
      settings.autoSplitChapters,
      locale === "zh-CN" ? "第一章 正文" : "Chapter 1",
    );
  }, [importRawText, locale, settings.autoSplitChapters]);

  const handlePickImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.toLowerCase().endsWith(".md") ? "MD" : "TXT";
    setImportSourceBadge(locale === "zh-CN" ? `${ext} 导入` : `${ext} Import`);
    const baseTitle = file.name.replace(/\.(txt|md|markdown)$/i, "").trim();
    if (baseTitle) setImportTitleInput(baseTitle);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setImportRawText(text);
    };
    reader.readAsText(file, "utf-8");
    e.target.value = "";
  };

  const handleConfirmImport = () => {
    if (importPreviewChapters.length === 0) return;
    setChapters(importPreviewChapters);
    setSelectedChapterId(importPreviewChapters[0].id);
    setRoleOverrides({});
    setChapterAudioMap({});
    if (importTitleInput.trim()) {
      setProject((prev) => ({ ...prev, title: importTitleInput.trim() }));
    }
    setSettings((prev) => ({
      ...prev,
      sourceBadge: importSourceBadge,
    }));
    setImportModalOpen(false);
    setImportRawText("");
    showToast(
      t.audiobookImportedToast.replace("{count}", String(importPreviewChapters.length)),
    );
  };

  // Export 1: Per-Chapter Numbered MP3 Directory
  const handleExportChapterMp3Dir = async () => {
    if (isExportingMp3Dir) return;
    setIsExportingMp3Dir(true);
    try {
      const readyMap = await synthesizeAllChapters();
      if (!readyMap) return;

      const folderName = `${slugifyTitle(project.title || "audiobook")}-chapters`;
      if (inTauri) {
        const res = await exportAudiobookChaptersBridge({
          folderName,
          bookTitle: project.title,
          author: settings.author,
          outputDir: defaultExportDir,
          chapters: chapters.map((ch, idx) => {
            const st = readyMap[ch.id];
            const num = String(idx + 1).padStart(2, "0");
            return {
              id: ch.id,
              index: idx + 1,
              title: ch.title,
              fileName: `${num}-${ch.title}.mp3`,
              audioBase64: st.audioBase64,
              durationSecs: st.durationSecs,
              wordCount: countReadableUnits(ch.rawText),
            };
          }),
        });
        setLastExportFolder(res.folderPath);
        showToast(
          t.audiobookExportedDirToast.replace("{count}", String(res.files.length)),
        );
        void revealInFileManagerBridge(res.folderPath).catch(() => {});
      } else {
        // Web preview fallback: trigger download for first/selected chapter MP3
        const target = selectedChapter && readyMap[selectedChapter.id] ? selectedChapter : chapters[0];
        if (target && readyMap[target.id]) {
          const a = document.createElement("a");
          a.href = readyMap[target.id].blobUrl;
          a.download = `01-${slugifyTitle(target.title)}.mp3`;
          a.click();
          showToast(t.audiobookExportedDirToast.replace("{count}", "1"));
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExportingMp3Dir(false);
    }
  };

  // Export 2: Offline Mobile Audiobook Player HTML (Android Breakpoint Resume + Sleep Timer)
  const handleExportOfflineAudiobook = async () => {
    if (isExportingOfflineHtml) return;
    setIsExportingOfflineHtml(true);
    try {
      const readyMap = await synthesizeAllChapters();
      if (!readyMap) return;

      const payloadChapters: OfflineAudiobookChapterPayload[] = chapters.map((ch, idx) => {
        const st = readyMap[ch.id];
        return {
          id: ch.id,
          index: idx + 1,
          title: ch.title,
          durationSecs: st.durationSecs,
          wordCount: countReadableUnits(ch.rawText),
          audioBase64: st.audioBase64,
          segments: getChapterSegments(ch).map((seg) => ({
            role: seg.role,
            text: seg.text,
          })),
        };
      });

      const html = buildOfflineAudiobookHtml({
        bookTitle: project.title,
        author: settings.author,
        subtitle: settings.bookSubtitle,
        locale,
        defaultSleepMins: settings.sleepTimerDefaultMins,
        chapters: payloadChapters,
      });

      const fileName = `${slugifyTitle(project.title || "audiobook")}-offline.html`;
      if (inTauri) {
        const saved = await saveSingleFileWithDialogBridge({
          fileName,
          text: html,
          mime: "text/html;charset=utf-8",
          filterName: "Offline Audiobook HTML",
          extensions: ["html"],
        });
        if (saved?.exportedPath) {
          setLastExportFolder(saved.exportedPath);
          showToast(t.audiobookExportedHtmlToast);
          void revealInFileManagerBridge(saved.exportedPath).catch(() => {});
        }
      } else {
        downloadTextFile(fileName, html, "text/html;charset=utf-8");
        showToast(t.audiobookExportedHtmlToast);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExportingOfflineHtml(false);
    }
  };

  const handleOpenSavedProject = async (summary: ScenarioProjectSummary) => {
    setProjectMenuOpen(false);
    const loaded = await getScenarioProject("audiobook", summary.id);
    if (!loaded) return;
    setProject(loaded);
    const loadedChs = scenarioItemsToChapters(loaded.items);
    setChapters(loadedChs);
    setSettings(
      parseAudiobookExportProfile(loaded.exportProfile, loaded.rules.autoDialogueVoices),
    );
    const nv = loaded.voiceCast.find((c) => c.id === "narrator")?.voice;
    const dv = loaded.voiceCast.find((c) => c.id === "dialogue")?.voice;
    if (nv) setNarratorVoice(nv);
    if (dv) setDialogueVoice(dv);
    setChapterAudioMap({});
    setRoleOverrides({});
    if (loadedChs[0]) setSelectedChapterId(loadedChs[0].id);
  };

  const handleCreateNewProject = () => {
    setProjectMenuOpen(false);
    const fresh = createStarterAudiobookProject(locale, defaultVoice);
    setProject(fresh);
    const chs = scenarioItemsToChapters(fresh.items);
    setChapters(chs);
    setSettings(parseAudiobookExportProfile(fresh.exportProfile, fresh.rules.autoDialogueVoices));
    setChapterAudioMap({});
    setRoleOverrides({});
    if (chs[0]) setSelectedChapterId(chs[0].id);
  };

  const currentChapterAudio = selectedChapter ? chapterAudioMap[selectedChapter.id] : undefined;
  const currentWaveformPeaks = useMemo(
    () =>
      currentChapterAudio?.peaks?.length
        ? currentChapterAudio.peaks
        : buildFallbackWaveform(64, Math.max(1, selectedChapterIndex + 1)),
    [currentChapterAudio?.peaks, selectedChapterIndex],
  );
  const playbackProgress =
    durationSecs > 0 && selectedChapter && playingChapterId === selectedChapter.id
      ? Math.max(0, Math.min(1, currentTimeSecs / durationSecs))
      : 0;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {/* Top Studio Header */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.audiobookBackToCenter}</span>
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-teal-400" />
            <span className="hidden text-sm font-semibold text-[var(--text-secondary)] sm:inline">
              {t.audiobookStudioTitle} ·
            </span>
            <input
              type="text"
              value={project.title}
              onChange={(e) => setProject((prev) => ({ ...prev, title: e.target.value }))}
              className="w-40 truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-bold text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)] focus:bg-[var(--bg-ctrl)] sm:w-52"
              aria-label={t.audiobookBookTitleLabel}
            />
          </div>

          <span className="hidden items-center gap-1 rounded-full border border-amber-400/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 lg:inline-flex">
            <Sparkles className="h-3 w-3" />
            {t.audiobookDetectedPill
              .replace("{chapters}", String(chapters.length))
              .replace("{words}", formatWordCountCompact(totalWordCount, locale))}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Saved Projects Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{t.audiobookProjectsBtn}</span>
            </button>
            {projectMenuOpen && (
              <div
                className="absolute right-0 top-full z-40 mt-1.5 w-64 rounded-xl border p-2 shadow-2xl"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  borderColor: "var(--border-ctrl)",
                }}
              >
                <button
                  type="button"
                  onClick={handleCreateNewProject}
                  className="mb-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-teal-400 transition hover:bg-teal-500/10"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  <span>{t.audiobookNewProject}</span>
                </button>
                <div className="max-h-52 space-y-1 overflow-y-auto">
                  {savedList.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleOpenSavedProject(item)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-[var(--bg-ctrl)]"
                    >
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {item.title}
                      </span>
                      <span className="ml-2 shrink-0 text-[10px] text-[var(--text-muted)]">
                        {item.itemCount} ch
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <Upload className="h-3.5 w-3.5 text-teal-400" />
            <span>{t.audiobookImportBtn}</span>
          </button>

          {onSaveAsDocument && (
            <button
              type="button"
              onClick={() => {
                const md = buildAudiobookMarkdown(
                  project.title,
                  chapters,
                  narratorVoice,
                  dialogueVoice,
                  settings,
                );
                onSaveAsDocument(project.title, md);
                showToast(t.audiobookSavedAsDocToast);
              }}
              className="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)] xl:inline-flex"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
              title={t.audiobookSaveAsDoc}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{t.audiobookSaveAsDoc}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void synthesizeAllChapters()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-zinc-950 shadow-sm transition hover:brightness-110"
            style={{
              background: isSynthesizingAll
                ? "linear-gradient(90deg, #f43f5e, #f97316)"
                : "linear-gradient(90deg, #2dd4bf 0%, #34d399 45%, #fbbf24 100%)",
            }}
          >
            {isSynthesizingAll ? (
              <>
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>{t.audiobookCancelBatch}</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{t.audiobookSynthesizeAll}</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main 3-Column Studio Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        {/* Left Column: Book Cover + Chapter Queue */}
        <aside
          className="flex shrink-0 flex-col border-b lg:w-72 lg:border-b-0 lg:border-r"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {/* Book Cover Card */}
          <div className="border-b p-3.5" style={{ borderColor: "var(--border-subtle)" }}>
            <div
              className="flex items-center gap-3 rounded-xl border p-2.5"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div
                className="relative flex h-16 w-12 shrink-0 flex-col items-center justify-between overflow-hidden rounded-lg border border-white/15 p-1.5 text-center shadow-md"
                style={{
                  background:
                    "radial-gradient(circle at 30% 20%, rgba(45,212,191,0.32), transparent 60%), linear-gradient(160deg, #134e4a 0%, #1e293b 58%, #451a03 100%)",
                }}
              >
                <span className="line-clamp-2 text-[9px] font-bold leading-tight text-zinc-100">
                  {project.title}
                </span>
                <Clock className="h-3.5 w-3.5 text-amber-300/90" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-bold text-[var(--text-primary)]">
                  {project.title}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-[var(--text-muted)]">
                  <span className="rounded bg-teal-500/15 px-1.5 py-0.5 font-medium text-teal-400">
                    {settings.sourceBadge}
                  </span>
                  <span>
                    {chapters.length} {t.audiobookChaptersUnit}
                  </span>
                  <span>·</span>
                  <span>{formatWordCountCompact(totalWordCount, locale)}</span>
                </div>
                <div className="mt-1 truncate text-[10px] text-[var(--text-muted)]">
                  {settings.bookSubtitle}
                </div>
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddChapter}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition hover:border-[var(--border-focus)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                <Plus className="h-3 w-3" />
                <span>{t.audiobookAddChapter}</span>
              </button>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition hover:border-[var(--border-focus)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-secondary)",
                }}
              >
                <Upload className="h-3 w-3" />
                <span>{t.audiobookImportShort}</span>
              </button>
            </div>
          </div>

          {/* Chapter Queue List */}
          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {chapters.map((ch, idx) => {
              const active = selectedChapter?.id === ch.id;
              const audioSt = chapterAudioMap[ch.id];
              const isFresh =
                Boolean(audioSt) && audioSt.fingerprint === computeChapterFingerprint(ch);
              const isBusy = synthesizingChapterId === ch.id;
              const pct = synthProgress[ch.id] ?? 0;
              const estSecs = estimateChapterSeconds(ch.rawText, settings.narratorRate);

              return (
                <div
                  key={ch.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedChapterId(ch.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedChapterId(ch.id);
                    }
                  }}
                  className="group relative cursor-pointer rounded-xl border p-2.5 transition"
                  style={{
                    backgroundColor: active
                      ? isDark
                        ? "rgba(20, 184, 166, 0.1)"
                        : "rgba(20, 184, 166, 0.08)"
                      : "var(--bg-ctrl)",
                    borderColor: active ? "#14b8a6" : "var(--border-subtle)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {String(idx + 1).padStart(2, "0")} · {ch.title}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                        {isBusy ? (
                          <span className="inline-flex items-center gap-1 font-medium text-teal-400">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            <span>
                              {pct}% {t.audiobookStatusSynthesizing}
                            </span>
                          </span>
                        ) : isFresh && audioSt ? (
                          <span className="inline-flex items-center gap-1 font-mono text-emerald-400">
                            <span>{formatDurationMmSs(audioSt.durationSecs)}</span>
                            <span>·</span>
                            <CheckCircle2 className="h-3 w-3" />
                            <span>{t.audiobookStatusReady}</span>
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">
                            {t.audiobookStatusQueued} · ~{formatDurationMmSs(estSecs)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => handleMoveChapter(idx, -1, e)}
                        disabled={idx === 0}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        title="Up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleMoveChapter(idx, 1, e)}
                        disabled={idx === chapters.length - 1}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        title="Down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      {chapters.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => handleDeleteChapter(ch.id, e)}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400"
                          title="Delete"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isBusy && (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/25">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-teal-400 to-cyan-300 transition-all duration-300"
                        style={{ width: `${Math.max(8, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center Column: Pure Reading View with Auto Narrator / Dialogue Cards */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {selectedChapter && (
            <>
              {/* Chapter Reading Header */}
              <div
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-5 py-3"
                style={{
                  backgroundColor: "var(--bg-canvas)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={selectedChapter.title}
                    onChange={(e) =>
                      handleUpdateChapterTitle(selectedChapter.id, e.target.value)
                    }
                    className="w-full max-w-md truncate rounded-md border border-transparent bg-transparent px-1 py-0.5 text-base font-bold text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)] focus:bg-[var(--bg-ctrl)]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)]">
                    {formatWordCountCompact(countReadableUnits(selectedChapter.rawText), locale)} ·{" "}
                    {t.audiobookEstDuration}{" "}
                    {formatDurationMmSs(
                      currentChapterAudio?.durationSecs ||
                        estimateChapterSeconds(selectedChapter.rawText, settings.narratorRate),
                    )}
                  </span>

                  <div
                    className="inline-flex rounded-lg border p-0.5"
                    style={{
                      backgroundColor: "var(--bg-ctrl)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setViewMode("cards")}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition"
                      style={{
                        backgroundColor:
                          viewMode === "cards" ? "var(--bg-panel)" : "transparent",
                        color:
                          viewMode === "cards"
                            ? "var(--text-primary)"
                            : "var(--text-muted)",
                      }}
                    >
                      <Eye className="h-3 w-3" />
                      <span>{t.audiobookViewCards}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("raw")}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition"
                      style={{
                        backgroundColor: viewMode === "raw" ? "var(--bg-panel)" : "transparent",
                        color:
                          viewMode === "raw" ? "var(--text-primary)" : "var(--text-muted)",
                      }}
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>{t.audiobookViewEdit}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void synthesizeChapter(selectedChapter)}
                    disabled={synthesizingChapterId === selectedChapter.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-500/35 bg-teal-500/12 px-2.5 py-1 text-[11px] font-semibold text-teal-400 transition hover:bg-teal-500/20 disabled:opacity-50"
                  >
                    {synthesizingChapterId === selectedChapter.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <AudioLines className="h-3 w-3" />
                    )}
                    <span>{t.audiobookSynthChapter}</span>
                  </button>
                </div>
              </div>

              {/* Reading Body */}
              <div className="flex-1 overflow-y-auto px-5 py-4">
                {viewMode === "raw" ? (
                  <div className="mx-auto max-w-3xl space-y-2">
                    <p className="text-xs text-[var(--text-muted)]">
                      {t.audiobookRawEditHint}
                    </p>
                    <textarea
                      value={selectedChapter.rawText}
                      onChange={(e) =>
                        handleUpdateChapterText(selectedChapter.id, e.target.value)
                      }
                      rows={18}
                      className="w-full rounded-xl border p-4 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus:border-teal-400"
                      style={{
                        backgroundColor: "var(--bg-panel)",
                        borderColor: "var(--border-subtle)",
                      }}
                    />
                  </div>
                ) : (
                  <div className="mx-auto max-w-3xl space-y-3">
                    {selectedSegments.map((seg) => {
                      const isDialogue =
                        seg.role === "dialogue" && settings.autoDialogueVoice;
                      const voiceName = isDialogue
                        ? dialogueVoiceMeta.displayName
                        : narratorVoiceMeta.displayName;
                      const isActivePlaying = activePlayingSegmentId === seg.id;
                      const isAuditioning = auditioningSegId === seg.id;

                      return (
                        <div
                          key={seg.id}
                          className="group relative rounded-xl border p-4 transition"
                          style={{
                            backgroundColor: isDialogue
                              ? isDark
                                ? "rgba(245, 158, 11, 0.08)"
                                : "rgba(245, 158, 11, 0.07)"
                              : "var(--bg-panel)",
                            borderColor: isActivePlaying
                              ? isDialogue
                                ? "#f59e0b"
                                : "#14b8a6"
                              : isDialogue
                                ? "rgba(245, 158, 11, 0.25)"
                                : "var(--border-subtle)",
                            borderLeftWidth: "3px",
                            borderLeftColor: isDialogue ? "#f59e0b" : "#14b8a6",
                          }}
                        >
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleSegmentRole(seg)}
                              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition hover:brightness-110"
                              style={{
                                backgroundColor: isDialogue
                                  ? "rgba(245, 158, 11, 0.18)"
                                  : "rgba(20, 184, 166, 0.16)",
                                color: isDialogue ? "#fbbf24" : "#2dd4bf",
                              }}
                              title={t.audiobookToggleRoleTip}
                            >
                              <span>
                                {isDialogue
                                  ? `${t.audiobookTagDialogue} · ${voiceName}`
                                  : `${t.audiobookTagNarrator} · ${voiceName}`}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleAuditionSegment(seg)}
                              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium opacity-75 transition hover:opacity-100 group-hover:opacity-100"
                              style={{
                                backgroundColor: "var(--bg-ctrl)",
                                borderColor: "var(--border-subtle)",
                                color: isAuditioning ? "#2dd4bf" : "var(--text-secondary)",
                              }}
                            >
                              {isAuditioning ? (
                                <Square className="h-3 w-3 fill-current" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                              <span>{t.audiobookAuditionLine}</span>
                            </button>
                          </div>

                          <p className="text-[15px] leading-7 text-[var(--text-primary)]">
                            {seg.text}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </main>

        {/* Right Column: Automation Rules, Voice Mapping & Android Listening Export */}
        <aside
          className="flex shrink-0 flex-col gap-3.5 overflow-y-auto border-t p-3.5 lg:w-80 lg:border-l lg:border-t-0"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {/* Card 1: Automation Rules */}
          <section
            className="space-y-3 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <h3 className="text-xs font-bold tracking-wide text-[var(--text-primary)]">
              {t.audiobookRulesTitle}
            </h3>

            {/* Toggle 1: Auto split by chapter */}
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                {t.audiobookRuleAutoSplit}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoSplitChapters}
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    autoSplitChapters: !prev.autoSplitChapters,
                  }))
                }
                className="relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition"
                style={{
                  backgroundColor: settings.autoSplitChapters ? "#14b8a6" : "#3f3f46",
                }}
              >
                <span
                  className="inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition"
                  style={{
                    transform: settings.autoSplitChapters
                      ? "translateX(22px)"
                      : "translateX(3px)",
                  }}
                />
              </button>
            </label>

            {/* Toggle 2: Auto dialogue voice */}
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">
                {t.audiobookRuleAutoDialogue}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoDialogueVoice}
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    autoDialogueVoice: !prev.autoDialogueVoice,
                  }))
                }
                className="relative inline-flex h-5 w-10 shrink-0 items-center rounded-full transition"
                style={{
                  backgroundColor: settings.autoDialogueVoice ? "#f59e0b" : "#3f3f46",
                }}
              >
                <span
                  className="inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition"
                  style={{
                    transform: settings.autoDialogueVoice
                      ? "translateX(22px)"
                      : "translateX(3px)",
                  }}
                />
              </button>
            </label>

            {/* Rate & Pause Controls */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <div className="mb-1 text-[10px] font-medium text-[var(--text-muted)]">
                  {t.audiobookNarratorRate}
                </div>
                <div className="flex gap-1">
                  {RATE_PRESETS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setSettings((prev) => ({ ...prev, narratorRate: r }))}
                      className="flex-1 rounded border py-0.5 font-mono text-[10px] transition"
                      style={{
                        borderColor:
                          Math.abs(settings.narratorRate - r) < 0.01
                            ? "#14b8a6"
                            : "var(--border-subtle)",
                        color:
                          Math.abs(settings.narratorRate - r) < 0.01
                            ? "#2dd4bf"
                            : "var(--text-muted)",
                      }}
                    >
                      {r}x
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] font-medium text-[var(--text-muted)]">
                  {t.audiobookParagraphPause}
                </div>
                <div className="flex gap-1">
                  {PAUSE_PRESETS.map((ms) => (
                    <button
                      key={ms}
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({ ...prev, paragraphPauseMs: ms }))
                      }
                      className="flex-1 rounded border py-0.5 font-mono text-[10px] transition"
                      style={{
                        borderColor:
                          settings.paragraphPauseMs === ms
                            ? "#14b8a6"
                            : "var(--border-subtle)",
                        color:
                          settings.paragraphPauseMs === ms
                            ? "#2dd4bf"
                            : "var(--text-muted)",
                      }}
                    >
                      {ms}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Card 2: Voice Role Mapping (Edge + Local Cloning + BYOK) */}
          <section
            className="space-y-3 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-[var(--text-primary)]">
                {t.audiobookVoiceCastTitle}
              </h3>
              <span className="text-[10px] text-[var(--text-muted)]">
                Edge / Local / BYOK
              </span>
            </div>

            {/* Narrator Role */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-teal-400">
                  <span className="h-2 w-2 rounded-full bg-teal-400" />
                  {t.audiobookRoleNarrator}
                </span>
              </div>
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
                selectedVoice={narratorVoice}
                onSelect={setNarratorVoice}
                onPreview={onPreviewVoice}
                onToggleFavorite={onToggleFavoriteVoice}
                loadingPreviewVoice={loadingPreviewVoice}
                playingPreviewVoice={playingPreviewVoice}
                recentLabel={t.recentVoicesGroup}
                recommendedLabel={t.recommendedGroup}
                allVoicesLabel={t.allVoicesGroup}
                searchPlaceholder={t.voiceSearchPlaceholder}
                isDark={isDark}
                align="right"
                fullWidth
              />
            </div>

            {/* Quoted Dialogue Role */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-400">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  {t.audiobookRoleDialogue}
                </span>
              </div>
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
                selectedVoice={dialogueVoice}
                onSelect={setDialogueVoice}
                onPreview={onPreviewVoice}
                onToggleFavorite={onToggleFavoriteVoice}
                loadingPreviewVoice={loadingPreviewVoice}
                playingPreviewVoice={playingPreviewVoice}
                recentLabel={t.recentVoicesGroup}
                recommendedLabel={t.recommendedGroup}
                allVoicesLabel={t.allVoicesGroup}
                searchPlaceholder={t.voiceSearchPlaceholder}
                isDark={isDark}
                align="right"
                fullWidth
              />
            </div>
          </section>

          {/* Card 3: Android Offline Listening Export */}
          <section
            className="space-y-3 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 text-teal-400" />
              <h3 className="text-xs font-bold text-[var(--text-primary)]">
                {t.audiobookAndroidExportTitle}
              </h3>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              {t.audiobookAndroidExportDesc}
            </p>

            <div className="flex flex-wrap gap-1.5">
              {[
                t.audiobookChipChapterMp3,
                t.audiobookChipChapterAnchor,
                t.audiobookChipResume,
                t.audiobookChipSleepTimer,
              ].map((chip) => (
                <span
                  key={chip}
                  className="rounded-md border px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                  style={{
                    backgroundColor: "var(--bg-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  {chip}
                </span>
              ))}
            </div>

            {/* Default Sleep Timer Preset */}
            <div>
              <div className="mb-1 flex items-center gap-1 text-[10px] font-medium text-[var(--text-muted)]">
                <Moon className="h-3 w-3 text-amber-400" />
                <span>{t.audiobookDefaultSleepTimer}</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {SLEEP_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() =>
                      setSettings((prev) => ({ ...prev, sleepTimerDefaultMins: mins }))
                    }
                    className="rounded-md border py-1 text-[10px] font-medium transition"
                    style={{
                      backgroundColor:
                        settings.sleepTimerDefaultMins === mins
                          ? "rgba(245, 158, 11, 0.14)"
                          : "var(--bg-panel)",
                      borderColor:
                        settings.sleepTimerDefaultMins === mins
                          ? "#f59e0b"
                          : "var(--border-subtle)",
                      color:
                        settings.sleepTimerDefaultMins === mins
                          ? "#fbbf24"
                          : "var(--text-muted)",
                    }}
                  >
                    {mins === 0 ? t.audiobookSleepOff : `${mins}m`}
                  </button>
                ))}
              </div>
            </div>

            {lastExportFolder && inTauri && (
              <button
                type="button"
                onClick={() => void revealInFileManagerBridge(lastExportFolder)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 py-1.5 text-[11px] font-medium text-emerald-400 transition hover:bg-emerald-500/20"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{t.audiobookOpenExportFolder}</span>
              </button>
            )}
          </section>
        </aside>
      </div>

      {/* Bottom Transport & Export Bar */}
      <footer
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left/Center Player */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={selectedChapterIndex <= 0}
              onClick={() => {
                if (selectedChapterIndex > 0) {
                  void playChapter(chapters[selectedChapterIndex - 1], 0);
                }
              }}
              className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-ctrl)] hover:text-[var(--text-primary)] disabled:opacity-30"
              title="Previous chapter"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handleTogglePlay}
              className="flex h-9 w-9 items-center justify-center rounded-full border transition hover:brightness-110"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-ctrl)",
                color: "var(--text-primary)",
              }}
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {synthesizingChapterId === selectedChapter?.id ? (
                <Loader2 className="h-4 w-4 animate-spin text-teal-400" />
              ) : isPlaying && playingChapterId === selectedChapter?.id ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              )}
            </button>

            <button
              type="button"
              disabled={selectedChapterIndex < 0 || selectedChapterIndex >= chapters.length - 1}
              onClick={() => {
                if (selectedChapterIndex + 1 < chapters.length) {
                  void playChapter(chapters[selectedChapterIndex + 1], 0);
                }
              }}
              className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-ctrl)] hover:text-[var(--text-primary)] disabled:opacity-30"
              title="Next chapter"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Chapter Name + Teal-to-Amber Waveform Scrubber */}
          <div className="min-w-0 flex-1 max-w-xl">
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {selectedChapter
                  ? `${String(selectedChapterIndex + 1).padStart(2, "0")} · ${selectedChapter.title}`
                  : ""}
              </span>
              <span className="shrink-0 font-mono text-[var(--text-muted)]">
                {formatDurationMmSs(
                  selectedChapter && playingChapterId === selectedChapter.id
                    ? currentTimeSecs
                    : 0,
                )}{" "}
                /{" "}
                {formatDurationMmSs(
                  currentChapterAudio?.durationSecs ||
                    (selectedChapter
                      ? estimateChapterSeconds(selectedChapter.rawText, settings.narratorRate)
                      : 0),
                )}
              </span>
            </div>

            <div
              role="slider"
              tabIndex={0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(playbackProgress * 100)}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                handleSeekFraction((e.clientX - rect.left) / Math.max(1, rect.width));
              }}
              className="flex h-6 cursor-pointer items-center gap-[2px]"
            >
              {currentWaveformPeaks.map((p, idx) => {
                const ratio = idx / Math.max(1, currentWaveformPeaks.length - 1);
                const played = ratio <= playbackProgress;
                const barColor = played
                  ? ratio < 0.5
                    ? "#2dd4bf"
                    : "#fbbf24"
                  : isDark
                    ? "rgba(148, 163, 184, 0.28)"
                    : "rgba(100, 116, 139, 0.28)";
                return (
                  <span
                    key={idx}
                    className="flex-1 rounded-full transition-colors"
                    style={{
                      height: `${Math.max(18, Math.round(p * 100))}%`,
                      backgroundColor: barColor,
                    }}
                  />
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleCycleSpeed}
            className="shrink-0 rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold transition hover:border-[var(--border-focus)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            {SPEED_OPTIONS[playbackSpeedIdx].toFixed(2).replace(/\.00$/, ".0")}x
          </button>
        </div>

        {/* Right Export Buttons */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportChapterMp3Dir()}
            disabled={isExportingMp3Dir || isSynthesizingAll}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition hover:border-[var(--border-focus)] disabled:opacity-50"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-ctrl)",
              color: "var(--text-primary)",
            }}
          >
            {isExportingMp3Dir ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-400" />
            ) : (
              <FolderDown className="h-3.5 w-3.5 text-teal-400" />
            )}
            <span>{t.audiobookExportMp3Dir}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportOfflineAudiobook()}
            disabled={isExportingOfflineHtml || isSynthesizingAll}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-zinc-950 shadow-sm transition hover:brightness-110 disabled:opacity-50"
            style={{
              background: "linear-gradient(90deg, #2dd4bf 0%, #34d399 45%, #fbbf24 100%)",
            }}
          >
            {isExportingOfflineHtml ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Smartphone className="h-3.5 w-3.5" />
            )}
            <span>{t.audiobookExportOfflineHtml}</span>
          </button>
        </div>
      </footer>

      {/* Import Novel Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{
              backgroundColor: "var(--bg-panel)",
              borderColor: "var(--border-ctrl)",
            }}
          >
            <div
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-teal-400" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  {t.audiobookImportModalTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.markdown,text/plain,text/markdown"
                  className="hidden"
                  onChange={handlePickImportFile}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-500/12 px-3 py-1.5 text-xs font-semibold text-teal-400 transition hover:bg-teal-500/20"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{t.audiobookImportPickFile}</span>
                </button>
                <input
                  type="text"
                  value={importTitleInput}
                  onChange={(e) => setImportTitleInput(e.target.value)}
                  placeholder={t.audiobookImportTitlePlaceholder}
                  className="flex-1 rounded-lg border px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-teal-400"
                  style={{
                    backgroundColor: "var(--bg-ctrl)",
                    borderColor: "var(--border-subtle)",
                  }}
                />
              </div>

              <textarea
                value={importRawText}
                onChange={(e) => setImportRawText(e.target.value)}
                rows={10}
                placeholder={t.audiobookImportPastePlaceholder}
                className="w-full rounded-xl border p-3 text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-teal-400"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              />

              {importPreviewChapters.length > 0 && (
                <div
                  className="rounded-xl border p-3"
                  style={{
                    backgroundColor: "var(--bg-ctrl)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="mb-1.5 text-xs font-semibold text-teal-400">
                    {t.audiobookImportPreviewTitle.replace(
                      "{count}",
                      String(importPreviewChapters.length),
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {importPreviewChapters.slice(0, 12).map((ch, i) => (
                      <span
                        key={ch.id}
                        className="rounded-md border px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                        style={{
                          backgroundColor: "var(--bg-panel)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {String(i + 1).padStart(2, "0")} · {ch.title}
                      </span>
                    ))}
                    {importPreviewChapters.length > 12 && (
                      <span className="text-[11px] text-[var(--text-muted)]">
                        +{importPreviewChapters.length - 12} ...
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div
              className="flex items-center justify-end gap-2 border-t px-5 py-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {t.audiobookImportCancel}
              </button>
              <button
                type="button"
                disabled={importPreviewChapters.length === 0}
                onClick={handleConfirmImport}
                className="rounded-lg bg-teal-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:brightness-110 disabled:opacity-40"
              >
                {t.audiobookImportConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full border border-teal-400/35 bg-zinc-950/90 px-4 py-2 text-xs font-medium text-teal-200 shadow-xl backdrop-blur-md">
          {toast}
        </div>
      )}
    </div>
  );
};
