import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  FolderOpen,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Repeat,
  Save,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  buildOfflineShadowingHtml,
  buildShadowingBilingualSrt,
  computeSentenceRhythm,
  createStarterShadowingProject,
  encodeShadowingExportProfile,
  parseBilingualTextToSentences,
  parseShadowingExportProfile,
  rateNumberToPercentString,
  scenarioItemsToSentences,
  sentencesToScenarioItems,
  type OfflineShadowingSentencePayload,
  type ShadowingSentence,
  type ShadowingSettings,
  type ShadowingStage,
  type ShadowingTimingEntry,
} from "../lib/languageShadowing";
import {
  assembleShortVideoAudioBridge,
  exportShortVideoBundleBridge,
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
import type { VoiceAliasMap } from "../lib/voiceAliases";
import { VoicePickerDropdown } from "./VoicePickerDropdown";

export interface LanguageShadowingStudioProps {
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

interface AudioClipCache {
  fingerprint: string;
  audioBase64: string;
  blobUrl: string;
  durationSecs: number;
  peaks: number[];
}

const SLOW_RATE_PRESETS = [0.75, 0.8, 0.85];
const GAP_MULTIPLIERS = [0.8, 1.0, 1.2, 1.5];

function fmtMmSs(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "00:00";
  const s = Math.floor(secs);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function clipFingerprint(text: string, voice: string, rateStr: string, pitchStr: string): string {
  return `${voice}|${rateStr}|${pitchStr}|${text.trim()}`;
}

function base64ToBlobUrl(base64: string, mime = "audio/mpeg"): string {
  const clean = base64.includes(",") ? base64.split(",")[1] : base64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function buildFallbackWaveform(count: number, seed: number): number[] {
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.sin((i + 1) * 0.52 + seed) * 0.5 + 0.5;
    const b = Math.cos((i + 1) * 0.21 + seed * 1.3) * 0.5 + 0.5;
    const env = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
    bars.push(Math.max(0.14, Math.min(0.96, (a * 0.6 + b * 0.4) * (0.4 + 0.6 * env))));
  }
  return bars;
}

async function decodePeaksFromBase64(base64: string, count = 56): Promise<{
  durationSecs: number;
  peaks: number[];
}> {
  try {
    const clean = base64.includes(",") ? base64.split(",")[1] : base64;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return { durationSecs: 0, peaks: buildFallbackWaveform(count, 2) };
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      const ch = decoded.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / count));
      const peaks: number[] = [];
      let maxVal = 0.01;
      for (let i = 0; i < count; i++) {
        let peak = 0;
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        for (let j = start; j < end; j += Math.max(1, Math.floor(step / 48))) {
          const v = Math.abs(ch[j]);
          if (v > peak) peak = v;
        }
        peaks.push(peak);
        if (peak > maxVal) maxVal = peak;
      }
      return {
        durationSecs: decoded.duration,
        peaks: peaks.map((p) => Math.max(0.12, Math.min(1, p / maxVal))),
      };
    } finally {
      void ctx.close();
    }
  } catch {
    return { durationSecs: 0, peaks: buildFallbackWaveform(count, 3) };
  }
}

function renderHighlightedForeignText(text: string, focusWord?: string): React.ReactNode {
  const fw = focusWord?.trim();
  if (!fw) return text;
  const escaped = fw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    part.toLowerCase() === fw.toLowerCase() ? (
      <span
        key={idx}
        className="text-indigo-300 underline decoration-indigo-400/80 decoration-2 underline-offset-4"
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export const LanguageShadowingStudio: React.FC<LanguageShadowingStudioProps> = ({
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
  // Choose a natural English voice for the starter shadowing pack when available
  const preferredStarterVoice = useMemo(() => {
    const enMatch = allVoices.find(
      (v) =>
        v.shortName === "en-US-AndrewMultilingualNeural" ||
        v.shortName === "en-US-AvaMultilingualNeural" ||
        v.shortName.startsWith("en-US-"),
    );
    return enMatch?.shortName || defaultVoice || "en-US-AndrewMultilingualNeural";
  }, [allVoices, defaultVoice]);

  const [project, setProject] = useState<ScenarioProject>(() =>
    createStarterShadowingProject(locale, preferredStarterVoice),
  );
  const [sentences, setSentences] = useState<ShadowingSentence[]>(() =>
    scenarioItemsToSentences(
      createStarterShadowingProject(locale, preferredStarterVoice).items,
    ),
  );
  const [settings, setSettings] = useState<ShadowingSettings>(() =>
    parseShadowingExportProfile(
      createStarterShadowingProject(locale, preferredStarterVoice).exportProfile,
      1.0,
    ),
  );
  const [voice, setVoice] = useState<string>(preferredStarterVoice);
  const [savedProjects, setSavedProjects] = useState<ScenarioProjectSummary[]>([]);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  // Active selection, editing, filters
  const [activeSentenceId, setActiveSentenceId] = useState<string>("sent-1");
  const [editingSentenceId, setEditingSentenceId] = useState<string | null>(null);
  const [filterBookmarked, setFilterBookmarked] = useState(false);
  const [blindPreview, setBlindPreview] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importText, setImportText] = useState("");

  // Audio cache: keyed by `${sentenceId}:slow` and `${sentenceId}:normal`
  const [clipCache, setClipCache] = useState<Record<string, AudioClipCache>>({});
  const clipCacheRef = useRef<Record<string, AudioClipCache>>({});
  clipCacheRef.current = clipCache;

  const [synthesizing, setSynthesizing] = useState(false);
  const [synthProgress, setSynthProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [lastCacheStats, setLastCacheStats] = useState<{ hits: number; total: number } | null>(
    null,
  );
  const [exportingMp3, setExportingMp3] = useState(false);
  const [exportingHtml, setExportingHtml] = useState(false);
  const [toast, setToast] = useState<{ text: string; path?: string } | null>(null);

  // Playback state machine (slow -> gap -> normal)
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeStage, setActiveStage] = useState<ShadowingStage>("slow");
  const [stageProgress, setStageProgress] = useState(0); // 0..1 inside active stage
  const [abLoopEnabled, setAbLoopEnabled] = useState(true);
  const [abRange, setAbRange] = useState<[number, number]>([0.15, 0.85]); // A..B handles on waveform
  const [playbackSpeedIdx, setPlaybackSpeedIdx] = useState(2); // 0.75 / 0.85 / 1.0

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const gapTimerRef = useRef<number | null>(null);
  const gapRafRef = useRef<number | null>(null);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const abLoopRef = useRef(abLoopEnabled);
  abLoopRef.current = abLoopEnabled;
  const sentencesRef = useRef(sentences);
  sentencesRef.current = sentences;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const showToast = useCallback((text: string, path?: string) => {
    setToast({ text, path });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Cleanup blob URLs & timers on unmount
  useEffect(() => {
    return () => {
      if (gapTimerRef.current) window.clearTimeout(gapTimerRef.current);
      if (gapRafRef.current) cancelAnimationFrame(gapRafRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
      }
      Object.values(clipCacheRef.current).forEach((c) => {
        try {
          URL.revokeObjectURL(c.blobUrl);
        } catch {
          // ignore
        }
      });
    };
  }, []);

  // Load saved shadowing projects list & initialProjectId if provided
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listScenarioProjects("shadowing");
        if (!cancelled) setSavedProjects(list);
        if (initialProjectId) {
          const loaded = await getScenarioProject("shadowing", initialProjectId);
          if (!cancelled && loaded) {
            setProject(loaded);
            const loadedSentences = scenarioItemsToSentences(loaded.items);
            setSentences(loadedSentences);
            setSettings(
              parseShadowingExportProfile(
                loaded.exportProfile,
                loaded.rules?.shadowingGapMultiplier,
              ),
            );
            setVoice(loaded.voiceCast[0]?.voice || preferredStarterVoice);
            if (loadedSentences[0]) setActiveSentenceId(loadedSentences[0].id);
          }
        }
      } catch {
        // ignore initial load errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialProjectId, preferredStarterVoice]);

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (gapTimerRef.current) {
      window.clearTimeout(gapTimerRef.current);
      gapTimerRef.current = null;
    }
    if (gapRafRef.current) {
      cancelAnimationFrame(gapRafRef.current);
      gapRafRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
    }
  }, []);

  const visibleSentences = useMemo(() => {
    if (!filterBookmarked) return sentences;
    return sentences.filter((s) => s.bookmarked);
  }, [sentences, filterBookmarked]);

  const activeSentence = useMemo(() => {
    return (
      sentences.find((s) => s.id === activeSentenceId) ||
      visibleSentences[0] ||
      sentences[0] ||
      null
    );
  }, [sentences, visibleSentences, activeSentenceId]);

  const bookmarkedCount = useMemo(
    () => sentences.filter((s) => s.bookmarked).length,
    [sentences],
  );

  // Compute rhythm & total duration across all sentences
  const rhythmMap = useMemo(() => {
    const map: Record<
      string,
      { slowSecs: number; gapSecs: number; normalSecs: number; totalSecs: number }
    > = {};
    for (const s of sentences) {
      const slowClip = clipCache[`${s.id}:slow`];
      const normalClip = clipCache[`${s.id}:normal`];
      map[s.id] = computeSentenceRhythm(
        s,
        settings,
        slowClip?.durationSecs,
        normalClip?.durationSecs,
      );
    }
    return map;
  }, [sentences, settings, clipCache]);

  const totalPackSecs = useMemo(() => {
    return sentences.reduce((acc, s) => acc + (rhythmMap[s.id]?.totalSecs ?? 0), 0);
  }, [sentences, rhythmMap]);

  const currentElapsedSecs = useMemo(() => {
    if (!activeSentence) return 0;
    let before = 0;
    for (const s of sentences) {
      if (s.id === activeSentence.id) break;
      before += rhythmMap[s.id]?.totalSecs ?? 0;
    }
    const cur = rhythmMap[activeSentence.id];
    if (!cur) return before;
    if (activeStage === "slow") {
      return before + cur.slowSecs * stageProgress;
    }
    if (activeStage === "gap") {
      return before + cur.slowSecs + cur.gapSecs * stageProgress;
    }
    return before + cur.slowSecs + cur.gapSecs + cur.normalSecs * stageProgress;
  }, [activeSentence, sentences, rhythmMap, activeStage, stageProgress]);

  // Synthesize a single clip (slow or normal) with fingerprint memoization + Rust SHA-256 disk cache
  const ensureClip = useCallback(
    async (
      sentence: ShadowingSentence,
      kind: "slow" | "normal",
      rateOverride?: number,
    ): Promise<{ clip: AudioClipCache; cacheHit: boolean }> => {
      const rateNum =
        rateOverride ?? (kind === "slow" ? settingsRef.current.slowRate : settingsRef.current.normalRate);
      const rateStr = rateNumberToPercentString(rateNum);
      const pitchStr = defaultPitch || "+0Hz";
      const fp = clipFingerprint(sentence.foreignText, voice, rateStr, pitchStr);
      const key = `${sentence.id}:${kind}`;
      const existing = clipCacheRef.current[key];
      if (existing && existing.fingerprint === fp) {
        return { clip: existing, cacheHit: true };
      }

      const md = `<!-- voice: ${voice} -->\n${sentence.foreignText.trim()}`;
      const res = await synthesizeDocumentBridge({
        docId: `shadowing-${project.id}-${sentence.id}-${kind}`,
        title: project.title,
        markdown: md,
        defaultVoice: voice,
        defaultRate: rateStr,
        defaultPitch: pitchStr,
      });

      const decoded = await decodePeaksFromBase64(res.audioBase64, 56);
      const durationSecs = decoded.durationSecs || res.summary.durationSecs || 2.0;
      const blobUrl = base64ToBlobUrl(res.audioBase64, "audio/mpeg");

      if (existing) {
        try {
          URL.revokeObjectURL(existing.blobUrl);
        } catch {
          // ignore
        }
      }

      const clip: AudioClipCache = {
        fingerprint: fp,
        audioBase64: res.audioBase64,
        blobUrl,
        durationSecs,
        peaks: decoded.peaks,
      };

      setClipCache((prev) => ({ ...prev, [key]: clip }));
      clipCacheRef.current = { ...clipCacheRef.current, [key]: clip };
      return {
        clip,
        cacheHit:
          res.summary.cacheHits > 0 &&
          res.summary.cacheHits >= Math.max(1, res.summary.blocks.length),
      };
    },
    [defaultPitch, project.id, project.title, voice],
  );

  // Synthesize full study pack (only dirty/missing clips are synthesized; others hit cache)
  const synthesizeStudyPack = useCallback(async (): Promise<boolean> => {
    const valid = sentencesRef.current.filter((s) => s.foreignText.trim().length > 0);
    if (valid.length === 0) {
      showToast(t.shadowingEmptyToast);
      return false;
    }
    setSynthesizing(true);
    const totalJobs = valid.length * (settingsRef.current.dualPassEnabled ? 2 : 1);
    let done = 0;
    let hits = 0;
    setSynthProgress({ done: 0, total: totalJobs });

    try {
      for (const s of valid) {
        if (settingsRef.current.dualPassEnabled) {
          const rSlow = await ensureClip(s, "slow", settingsRef.current.slowRate);
          if (rSlow.cacheHit) hits += 1;
          done += 1;
          setSynthProgress({ done, total: totalJobs });
        }
        const rNorm = await ensureClip(s, "normal", settingsRef.current.normalRate);
        if (rNorm.cacheHit) hits += 1;
        done += 1;
        setSynthProgress({ done, total: totalJobs });
      }
      setLastCacheStats({ hits, total: totalJobs });
      showToast(
        t.shadowingPackReadyToast
          .replace("{count}", String(valid.length))
          .replace("{hits}", String(hits)),
      );
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSynthesizing(false);
      setSynthProgress(null);
    }
  }, [ensureClip, showToast, t.shadowingEmptyToast, t.shadowingPackReadyToast]);

  // Play a specific sentence & stage (auto-synthesizing just that sentence if needed)
  const playSentenceStage = useCallback(
    async (sentenceId: string, startStage?: ShadowingStage) => {
      const target = sentencesRef.current.find((s) => s.id === sentenceId);
      if (!target || !target.foreignText.trim()) return;

      stopPlayback();
      setActiveSentenceId(sentenceId);

      const curSettings = settingsRef.current;
      const stage: ShadowingStage =
        startStage ?? (curSettings.dualPassEnabled ? "slow" : "normal");

      setActiveStage(stage);
      setStageProgress(0);
      setIsPlaying(true);
      isPlayingRef.current = true;

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;

      const runStage = async (st: ShadowingStage) => {
        if (!isPlayingRef.current) return;
        setActiveStage(st);
        setStageProgress(0);

        if (st === "slow") {
          if (!settingsRef.current.dualPassEnabled) {
            void runStage("normal");
            return;
          }
          try {
            const { clip } = await ensureClip(target, "slow", settingsRef.current.slowRate);
            if (!isPlayingRef.current) return;
            audio.src = clip.blobUrl;
            audio.playbackRate =
              playbackSpeedIdx === 0 ? 0.94 : playbackSpeedIdx === 1 ? 1.0 : 1.0;
            audio.ontimeupdate = () => {
              if (audio.duration > 0) {
                setStageProgress(Math.min(1, audio.currentTime / audio.duration));
              }
            };
            audio.onended = () => {
              setStageProgress(1);
              if (!isPlayingRef.current) return;
              if (settingsRef.current.gapEnabled) {
                void runStage("gap");
              } else {
                void runStage("normal");
              }
            };
            await audio.play();
          } catch (err) {
            stopPlayback();
            showToast(err instanceof Error ? err.message : String(err));
          }
        } else if (st === "gap") {
          const slowClip = clipCacheRef.current[`${target.id}:slow`];
          const normClip = clipCacheRef.current[`${target.id}:normal`];
          const r = computeSentenceRhythm(
            target,
            settingsRef.current,
            slowClip?.durationSecs,
            normClip?.durationSecs,
          );
          const gapMs = Math.max(500, Math.round(r.gapSecs * 1000));
          const startedAt = performance.now();
          const tick = (now: number) => {
            if (!isPlayingRef.current) return;
            const pct = Math.min(1, (now - startedAt) / gapMs);
            setStageProgress(pct);
            if (pct < 1) {
              gapRafRef.current = requestAnimationFrame(tick);
            }
          };
          gapRafRef.current = requestAnimationFrame(tick);
          gapTimerRef.current = window.setTimeout(() => {
            setStageProgress(1);
            if (isPlayingRef.current) {
              void runStage("normal");
            }
          }, gapMs);
        } else {
          try {
            const { clip } = await ensureClip(target, "normal", settingsRef.current.normalRate);
            if (!isPlayingRef.current) return;
            audio.src = clip.blobUrl;
            const userSpeeds = [0.75, 0.85, 1.0];
            audio.playbackRate = userSpeeds[playbackSpeedIdx] ?? 1.0;
            audio.ontimeupdate = () => {
              if (audio.duration > 0) {
                setStageProgress(Math.min(1, audio.currentTime / audio.duration));
              }
            };
            audio.onended = () => {
              setStageProgress(1);
              if (!isPlayingRef.current) return;
              if (abLoopRef.current) {
                void playSentenceStage(
                  target.id,
                  settingsRef.current.dualPassEnabled ? "slow" : "normal",
                );
              } else {
                const list = sentencesRef.current;
                const idx = list.findIndex((s) => s.id === target.id);
                if (idx >= 0 && idx + 1 < list.length) {
                  void playSentenceStage(list[idx + 1].id);
                } else {
                  stopPlayback();
                }
              }
            };
            await audio.play();
          } catch (err) {
            stopPlayback();
            showToast(err instanceof Error ? err.message : String(err));
          }
        }
      };

      void runStage(stage);
    },
    [ensureClip, playbackSpeedIdx, showToast, stopPlayback],
  );

  const togglePlayPause = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const target = activeSentence || sentences[0];
    if (target) {
      void playSentenceStage(target.id);
    }
  }, [activeSentence, isPlaying, playSentenceStage, sentences, stopPlayback]);

  const jumpSentence = useCallback(
    (delta: -1 | 1) => {
      const list = visibleSentences.length > 0 ? visibleSentences : sentences;
      if (list.length === 0) return;
      const idx = list.findIndex((s) => s.id === activeSentence?.id);
      const nextIdx =
        idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      const next = list[nextIdx];
      if (!next) return;
      setActiveSentenceId(next.id);
      if (isPlaying) {
        void playSentenceStage(next.id);
      }
    },
    [activeSentence?.id, isPlaying, playSentenceStage, sentences, visibleSentences],
  );

  // Save project to scenarios/shadowing/<id>.json
  const handleSaveProject = useCallback(async () => {
    const updated: ScenarioProject = {
      ...project,
      kind: "shadowing",
      updatedAtMs: Date.now(),
      voiceCast: [
        {
          id: "tutor",
          name: "Native Tutor",
          voice,
          rate: "+0%",
          pitch: defaultPitch || "+0Hz",
          color: "#6366f1",
        },
      ],
      items: sentencesToScenarioItems(sentences, voice),
      rules: {
        ...project.rules,
        shadowingGapMultiplier: settings.gapMultiplier,
      },
      exportProfile: encodeShadowingExportProfile(settings),
    };
    const saved = await saveScenarioProject(updated);
    setProject(saved);
    const list = await listScenarioProjects("shadowing");
    setSavedProjects(list);
    showToast(t.chatSavedToast);
  }, [defaultPitch, project, sentences, settings, showToast, t.chatSavedToast, voice]);

  const handleLoadProject = useCallback(
    async (summary: ScenarioProjectSummary) => {
      stopPlayback();
      const loaded = await getScenarioProject("shadowing", summary.id);
      if (!loaded) return;
      setProject(loaded);
      const loadedSentences = scenarioItemsToSentences(loaded.items);
      setSentences(loadedSentences);
      setSettings(
        parseShadowingExportProfile(
          loaded.exportProfile,
          loaded.rules?.shadowingGapMultiplier,
        ),
      );
      setVoice(loaded.voiceCast[0]?.voice || preferredStarterVoice);
      if (loadedSentences[0]) setActiveSentenceId(loadedSentences[0].id);
      setProjectMenuOpen(false);
    },
    [preferredStarterVoice, stopPlayback],
  );

  const handleNewProject = useCallback(() => {
    stopPlayback();
    const fresh = createStarterShadowingProject(locale, voice);
    setProject(fresh);
    const freshSentences = scenarioItemsToSentences(fresh.items);
    setSentences(freshSentences);
    setSettings(parseShadowingExportProfile(fresh.exportProfile, 1.0));
    if (freshSentences[0]) setActiveSentenceId(freshSentences[0].id);
    setProjectMenuOpen(false);
    showToast(t.chatNewProjectCreated);
  }, [locale, showToast, stopPlayback, t.chatNewProjectCreated, voice]);

  const handleSaveAsRegularDoc = useCallback(() => {
    if (!onSaveAsDocument) return;
    const mdLines = [
      `# ${project.title}`,
      "",
      `<!-- voice: ${voice} -->`,
      "",
      ...sentences.flatMap((s) => [
        s.foreignText.trim(),
        s.translation.trim() ? `> ${s.translation.trim()}` : "",
        "",
      ]),
    ].filter((l, i, arr) => !(l === "" && arr[i - 1] === ""));
    onSaveAsDocument(project.title, mdLines.join("\n"));
    showToast(t.shadowingSavedAsDocToast);
  }, [onSaveAsDocument, project.title, sentences, showToast, t.shadowingSavedAsDocToast, voice]);

  // Sentence CRUD
  const handleAddSentence = useCallback(() => {
    const id = `sent-${Date.now()}`;
    const newSent: ShadowingSentence = {
      id,
      foreignText:
        locale === "zh-CN"
          ? "Consistent daily practice builds effortless fluency over time."
          : "Consistent daily practice builds effortless fluency over time.",
      translation:
        locale === "zh-CN" ? "每天坚持练习，时间久了就能自然流利地表达。" : "",
      bookmarked: false,
      focusWord: "fluency",
    };
    setSentences((prev) => [...prev, newSent]);
    setActiveSentenceId(id);
    setEditingSentenceId(id);
  }, [locale]);

  const handleUpdateSentence = useCallback(
    (id: string, patch: Partial<ShadowingSentence>) => {
      setSentences((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      );
    },
    [],
  );

  const handleDeleteSentence = useCallback(
    (id: string) => {
      if (sentences.length <= 1) return;
      stopPlayback();
      setSentences((prev) => {
        const next = prev.filter((s) => s.id !== id);
        if (activeSentenceId === id && next[0]) {
          setActiveSentenceId(next[0].id);
        }
        return next;
      });
    },
    [activeSentenceId, sentences.length, stopPlayback],
  );

  const handleApplyImport = useCallback(() => {
    const parsed = parseBilingualTextToSentences(importText);
    if (parsed.length === 0) return;
    stopPlayback();
    setSentences(parsed);
    setActiveSentenceId(parsed[0].id);
    setImportModalOpen(false);
    setImportText("");
    showToast(t.shadowingImportedToast.replace("{count}", String(parsed.length)));
  }, [importText, showToast, stopPlayback, t.shadowingImportedToast]);

  // Export 1: Stitched Shadowing MP3 + Bilingual SRT
  const handleExportMp3AndSrt = useCallback(async () => {
    setExportingMp3(true);
    try {
      const ok = await synthesizeStudyPack();
      if (!ok) return;

      const valid = sentencesRef.current.filter((s) => s.foreignText.trim().length > 0);
      const segments: Array<{
        id: string;
        sentenceId: string;
        stage: "slow" | "normal";
        audioBase64: string;
        pauseBeforeMs: number;
      }> = [];

      for (let i = 0; i < valid.length; i++) {
        const s = valid[i];
        const slowClip = clipCacheRef.current[`${s.id}:slow`];
        const normClip = clipCacheRef.current[`${s.id}:normal`];
        if (!normClip) continue;

        const r = computeSentenceRhythm(
          s,
          settingsRef.current,
          slowClip?.durationSecs,
          normClip.durationSecs,
        );

        if (settingsRef.current.dualPassEnabled && slowClip) {
          segments.push({
            id: `${s.id}:slow`,
            sentenceId: s.id,
            stage: "slow",
            audioBase64: slowClip.audioBase64,
            pauseBeforeMs: i === 0 ? 0 : 900,
          });
          segments.push({
            id: `${s.id}:normal`,
            sentenceId: s.id,
            stage: "normal",
            audioBase64: normClip.audioBase64,
            pauseBeforeMs: settingsRef.current.gapEnabled
              ? Math.round(r.gapSecs * 1000)
              : 450,
          });
        } else {
          segments.push({
            id: `${s.id}:normal`,
            sentenceId: s.id,
            stage: "normal",
            audioBase64: normClip.audioBase64,
            pauseBeforeMs:
              i === 0
                ? 0
                : settingsRef.current.gapEnabled
                  ? Math.round(r.gapSecs * 1000)
                  : 800,
          });
        }
      }

      if (segments.length === 0) return;

      const stem = slugifyTitle(project.title || "language-shadowing");

      if (inTauri) {
        const assembled = await assembleShortVideoAudioBridge({
          segments: segments.map((seg) => ({
            id: seg.id,
            audioBase64: seg.audioBase64,
            pauseBeforeMs: seg.pauseBeforeMs,
          })),
          silenceTrimMs: null,
        });

        // Reconstruct bilingual SRT timings including shadowing pause cues
        const timingEntries: ShadowingTimingEntry[] = [];
        let prevEnd = 0;
        for (let i = 0; i < assembled.timings.length; i++) {
          const tItem = assembled.timings[i];
          const meta = segments[i];
          if (
            meta.stage === "normal" &&
            settingsRef.current.dualPassEnabled &&
            settingsRef.current.gapEnabled &&
            tItem.startSecs - prevEnd >= 0.4
          ) {
            timingEntries.push({
              sentenceId: meta.sentenceId,
              stage: "gap",
              startSecs: prevEnd,
              endSecs: tItem.startSecs,
            });
          }
          timingEntries.push({
            sentenceId: meta.sentenceId,
            stage: meta.stage,
            startSecs: tItem.startSecs,
            endSecs: tItem.endSecs,
          });
          prevEnd = tItem.endSecs;
        }

        const srtContent = buildShadowingBilingualSrt(
          valid,
          timingEntries,
          settingsRef.current,
        );

        const exported = await exportShortVideoBundleBridge({
          folderName: `${stem}-shadowing`,
          baseFileName: stem,
          audioBase64: assembled.audioBase64,
          srtContent,
          outputDir: defaultExportDir || undefined,
        });

        showToast(t.shadowingExportedMp3Toast, exported.folderPath);
      } else {
        // Browser fallback: download bilingual SRT
        let cursor = 0;
        const timingEntries: ShadowingTimingEntry[] = [];
        for (const s of valid) {
          const r = rhythmMap[s.id];
          if (!r) continue;
          if (settingsRef.current.dualPassEnabled) {
            timingEntries.push({
              sentenceId: s.id,
              stage: "slow",
              startSecs: cursor,
              endSecs: cursor + r.slowSecs,
            });
            cursor += r.slowSecs;
          }
          if (settingsRef.current.gapEnabled && r.gapSecs > 0) {
            timingEntries.push({
              sentenceId: s.id,
              stage: "gap",
              startSecs: cursor,
              endSecs: cursor + r.gapSecs,
            });
            cursor += r.gapSecs;
          }
          timingEntries.push({
            sentenceId: s.id,
            stage: "normal",
            startSecs: cursor,
            endSecs: cursor + r.normalSecs,
          });
          cursor += r.normalSecs + 0.9;
        }
        const srt = buildShadowingBilingualSrt(valid, timingEntries, settingsRef.current);
        downloadTextFile(`${stem}.srt`, srt, "text/plain;charset=utf-8");
        showToast(t.shadowingExportedMp3Toast);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setExportingMp3(false);
    }
  }, [
    defaultExportDir,
    inTauri,
    project.title,
    rhythmMap,
    showToast,
    synthesizeStudyPack,
    t.shadowingExportedMp3Toast,
  ]);

  // Export 2: Self-contained Offline Point-to-Read HTML (standalone.html)
  const handleExportOfflineHtml = useCallback(async () => {
    setExportingHtml(true);
    try {
      const ok = await synthesizeStudyPack();
      if (!ok) return;

      const valid = sentencesRef.current.filter((s) => s.foreignText.trim().length > 0);
      const payloads: OfflineShadowingSentencePayload[] = valid
        .map((s) => {
          const slowClip = clipCacheRef.current[`${s.id}:slow`];
          const normClip = clipCacheRef.current[`${s.id}:normal`];
          if (!normClip) return null;
          const r = computeSentenceRhythm(
            s,
            settingsRef.current,
            slowClip?.durationSecs,
            normClip.durationSecs,
          );
          const toUri = (b64: string) =>
            b64.startsWith("data:") ? b64 : `data:audio/mpeg;base64,${b64}`;
          return {
            id: s.id,
            foreignText: s.foreignText,
            translation: s.translation,
            bookmarked: s.bookmarked,
            focusWord: s.focusWord,
            slowAudioDataUri: slowClip ? toUri(slowClip.audioBase64) : undefined,
            normalAudioDataUri: toUri(normClip.audioBase64),
            slowSecs: r.slowSecs,
            gapSecs: r.gapSecs,
            normalSecs: r.normalSecs,
          };
        })
        .filter(Boolean) as OfflineShadowingSentencePayload[];

      if (payloads.length === 0) return;

      const html = buildOfflineShadowingHtml({
        title: project.title,
        levelTag: settingsRef.current.levelTag,
        settings: settingsRef.current,
        sentences: payloads,
        locale,
      });

      const stem = slugifyTitle(project.title || "shadowing-offline");
      const saved = await saveSingleFileWithDialogBridge({
        fileName: `${stem}-standalone.html`,
        text: html,
        mime: "text/html;charset=utf-8",
        filterName: "Offline HTML",
        extensions: ["html"],
      });
      if (saved) {
        showToast(t.shadowingExportedHtmlToast, saved.exportedPath);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setExportingHtml(false);
    }
  }, [locale, project.title, showToast, synthesizeStudyPack, t.shadowingExportedHtmlToast]);

  // Waveform peaks for the active sentence
  const activePeaks = useMemo(() => {
    if (!activeSentence) return buildFallbackWaveform(56, 1);
    const clip =
      clipCache[`${activeSentence.id}:normal`] || clipCache[`${activeSentence.id}:slow`];
    if (clip?.peaks?.length) return clip.peaks;
    return buildFallbackWaveform(56, activeSentence.foreignText.length);
  }, [activeSentence, clipCache]);

  const activeRhythm = activeSentence ? rhythmMap[activeSentence.id] : null;
  const userSpeedLabels = ["0.75x", "0.85x", "1.0x"];

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: isDark ? "#0d0f14" : "var(--bg-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {/* Top Header Bar — matches 05-language-shadowing.jpg */}
      <header
        className="flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5"
        style={{
          backgroundColor: isDark ? "#13161f" : "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              onBack();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-focus)] hover:text-[var(--text-primary)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.chatBackToScenarios}</span>
          </button>

          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400">
              <Headphones className="h-4 w-4" />
            </span>
            <input
              type="text"
              value={project.title}
              onChange={(e) =>
                setProject((prev) => ({ ...prev, title: e.target.value }))
              }
              className="w-56 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold text-[var(--text-primary)] outline-none focus:border-indigo-500/50 focus:bg-[var(--bg-ctrl)] sm:w-72"
            />
            <input
              type="text"
              value={settings.levelTag}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, levelTag: e.target.value }))
              }
              className="w-20 rounded-full border px-2.5 py-0.5 text-center text-[11px] font-medium text-[var(--text-secondary)] outline-none focus:border-indigo-400"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
              title={t.shadowingLevelPlaceholder}
            />
          </div>

          {/* Saved projects dropdown + actions */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
              title={t.chatSavedList}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{savedProjects.length}</span>
            </button>
            {projectMenuOpen && (
              <div
                className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-xl border p-2 shadow-xl"
                style={{
                  backgroundColor: isDark ? "#181c27" : "var(--bg-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t.chatSavedList}
                  </span>
                  <button
                    type="button"
                    onClick={handleNewProject}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/30"
                  >
                    <FilePlus2 className="h-3 w-3" />
                    {t.chatNewBtn}
                  </button>
                </div>
                {savedProjects.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-[var(--text-muted)]">
                    {t.shadowingNoSavedProjects}
                  </p>
                ) : (
                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    {savedProjects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void handleLoadProject(p)}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-white/5"
                      >
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {p.title}
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                          {p.itemCount}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleSaveProject()}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
            title={t.chatSaveProject}
          >
            <Save className="h-3.5 w-3.5" />
          </button>

          {onSaveAsDocument && (
            <button
              type="button"
              onClick={handleSaveAsRegularDoc}
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
              title={t.chatSaveAsDoc}
            >
              <FileText className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Right Controls: Voice Picker + Dual-Pass Pill + Shadowing Gap Pill + Generate CTA */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <VoicePickerDropdown
              voices={allVoices}
              selectedVoice={voice}
              onSelect={(nextVoice) => setVoice(nextVoice)}
              myVoices={myVoices}
              favoriteVoices={favoriteVoices}
              favoriteVoiceIds={favoriteVoiceIds}
              recentVoices={recentVoices}
              recommendedVoices={recommendedVoices}
              otherVoices={otherVoices}
              voiceAliases={voiceAliases}
              loadingPreviewVoice={loadingPreviewVoice}
              playingPreviewVoice={playingPreviewVoice}
              onPreview={onPreviewVoice}
              onToggleFavorite={onToggleFavoriteVoice}
              onOpenRecordMyVoice={onOpenRecordMyVoice}
              onOpenCloudSettings={onOpenCloudSettings}
              favoritesLabel={t.favoriteVoicesGroup}
              favoritesTabLabel={t.favoriteVoicesFilter}
              recentTabLabel={t.voiceTabRecent}
              recommendedTabLabel={t.voiceTabRecommended}
              allTabLabel={t.voiceTabAll}
              emptyFavoritesHint={t.noFavoriteVoicesHint}
              starVoiceLabel={t.starVoice}
              unstarVoiceLabel={t.unstarVoice}
              recentLabel={t.recentVoicesGroup}
              recommendedLabel={t.recommendedGroup}
              allVoicesLabel={t.allVoicesGroup}
              searchPlaceholder={t.voiceSearchPlaceholder}
              locale={locale}
              isDark={isDark}
            />
          </div>

          {/* Dual-pass toggle pill */}
          <button
            type="button"
            onClick={() =>
              setSettings((prev) => ({
                ...prev,
                dualPassEnabled: !prev.dualPassEnabled,
              }))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
            style={{
              backgroundColor: settings.dualPassEnabled
                ? "rgba(99,102,241,0.16)"
                : "var(--bg-ctrl)",
              borderColor: settings.dualPassEnabled
                ? "rgba(129,140,248,0.45)"
                : "var(--border-subtle)",
              color: settings.dualPassEnabled
                ? isDark
                  ? "#e0e7ff"
                  : "#3730a3"
                : "var(--text-muted)",
            }}
          >
            <span>
              {t.shadowingDualPassLabel.replace(
                "{slow}",
                `${settings.slowRate.toFixed(1)}x`,
              )}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                settings.dualPassEnabled
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-zinc-500/20 text-zinc-400"
              }`}
            >
              {settings.dualPassEnabled ? "ON" : "OFF"}
            </span>
          </button>

          {/* Shadowing Gap toggle pill (click badge to toggle, right-side multiplier cycles 0.8x/1.0x/1.2x/1.5x) */}
          <div
            className="inline-flex items-center rounded-lg border text-xs font-medium"
            style={{
              backgroundColor: settings.gapEnabled
                ? "rgba(16,185,129,0.14)"
                : "var(--bg-ctrl)",
              borderColor: settings.gapEnabled
                ? "rgba(52,211,153,0.42)"
                : "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              onClick={() =>
                setSettings((prev) => ({ ...prev, gapEnabled: !prev.gapEnabled }))
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5"
              style={{
                color: settings.gapEnabled
                  ? isDark
                    ? "#d1fae5"
                    : "#065f46"
                  : "var(--text-muted)",
              }}
            >
              <span>
                {t.shadowingGapLabel.replace(
                  "{mult}",
                  `${settings.gapMultiplier.toFixed(1)}x`,
                )}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                  settings.gapEnabled
                    ? "bg-emerald-500/25 text-emerald-300"
                    : "bg-zinc-500/20 text-zinc-400"
                }`}
              >
                {settings.gapEnabled ? "ON" : "OFF"}
              </span>
            </button>
            {settings.gapEnabled && (
              <button
                type="button"
                onClick={() =>
                  setSettings((prev) => {
                    const idx = GAP_MULTIPLIERS.indexOf(prev.gapMultiplier);
                    const next = GAP_MULTIPLIERS[(idx + 1) % GAP_MULTIPLIERS.length];
                    return { ...prev, gapMultiplier: next };
                  })
                }
                className="border-l border-emerald-500/25 px-2 py-1.5 font-mono text-[10px] text-emerald-300 hover:bg-emerald-500/15"
                title={t.shadowingCycleGapTip}
              >
                ×{settings.gapMultiplier.toFixed(1)}
              </button>
            )}
          </div>

          {/* Primary CTA: Generate Study Pack */}
          <button
            type="button"
            disabled={synthesizing}
            onClick={() => void synthesizeStudyPack()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-400 disabled:opacity-60"
          >
            {synthesizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {synthesizing && synthProgress
                ? `${synthProgress.done}/${synthProgress.total}`
                : t.shadowingGeneratePackBtn}
            </span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Center-Left: Bilingual Sentence Cards & Three-Stage Rhythm Bar */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Sub-toolbar: Filter pills + Import + Add Sentence + Cache Badge */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterBookmarked(false)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  !filterBookmarked
                    ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-400/40"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.shadowingFilterAll} ({sentences.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterBookmarked(true)}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition ${
                  filterBookmarked
                    ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Star className="h-3 w-3" />
                <span>
                  {t.shadowingFilterStarred} ({bookmarkedCount})
                </span>
              </button>

              {/* Slow rate quick selector */}
              {settings.dualPassEnabled && (
                <button
                  type="button"
                  onClick={() =>
                    setSettings((prev) => {
                      const idx = SLOW_RATE_PRESETS.indexOf(prev.slowRate);
                      const next = SLOW_RATE_PRESETS[(idx + 1) % SLOW_RATE_PRESETS.length];
                      return { ...prev, slowRate: next };
                    })
                  }
                  className="ml-1 rounded-full border px-2.5 py-1 font-mono text-[11px] text-[var(--text-muted)] transition hover:border-indigo-400/50 hover:text-[var(--text-primary)]"
                  style={{
                    backgroundColor: "var(--bg-ctrl)",
                    borderColor: "var(--border-subtle)",
                  }}
                  title={t.shadowingSlowRateTip}
                >
                  {t.shadowingSlowRateBadge}: {settings.slowRate.toFixed(2)}x
                </button>
              )}

              {lastCacheStats && (
                <span className="hidden rounded-full bg-emerald-500/12 px-2.5 py-1 font-mono text-[10px] text-emerald-300 xl:inline-flex">
                  SHA-256 Cache {lastCacheStats.hits}/{lastCacheStats.total}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:border-indigo-400/50 hover:text-[var(--text-primary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{t.shadowingImportBilingualBtn}</span>
              </button>
              <button
                type="button"
                onClick={handleAddSentence}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 px-2.5 py-1.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/30"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t.shadowingAddSentenceBtn}</span>
              </button>
            </div>
          </div>

          {/* Sentence Cards Scroll Area */}
          <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
            {visibleSentences.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-14 text-center"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <Star className="mb-2 h-6 w-6 text-amber-400/60" />
                <p className="text-xs text-[var(--text-muted)]">
                  {t.shadowingNoStarredHint}
                </p>
              </div>
            ) : (
              visibleSentences.map((sent) => {
                const isActive = activeSentence?.id === sent.id;
                const isEditing = editingSentenceId === sent.id;
                const r = rhythmMap[sent.id] || {
                  slowSecs: 4.0,
                  gapSecs: 4.0,
                  normalSecs: 3.2,
                  totalSecs: 11.2,
                };
                const hasCachedAudio = Boolean(clipCache[`${sent.id}:normal`]);

                if (isActive) {
                  const slowFill =
                    isPlaying && activeStage === "slow"
                      ? stageProgress * 100
                      : isPlaying && (activeStage === "gap" || activeStage === "normal")
                        ? 100
                        : 0;
                  const gapFill =
                    isPlaying && activeStage === "gap"
                      ? stageProgress * 100
                      : isPlaying && activeStage === "normal"
                        ? 100
                        : 0;
                  const normFill =
                    isPlaying && activeStage === "normal" ? stageProgress * 100 : 0;

                  return (
                    <div
                      key={sent.id}
                      className="rounded-2xl border p-5 shadow-lg transition"
                      style={{
                        backgroundColor: isDark ? "#151926" : "var(--bg-panel)",
                        borderColor: "rgba(129, 140, 248, 0.58)",
                        boxShadow: isDark
                          ? "0 0 0 1px rgba(129,140,248,0.22), 0 12px 32px rgba(0,0,0,0.4)"
                          : undefined,
                      }}
                    >
                      {/* Active Card Header: Foreign Text + Right Action Pills */}
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              if (isPlaying && activeSentence?.id === sent.id) {
                                stopPlayback();
                              } else {
                                void playSentenceStage(sent.id);
                              }
                            }}
                            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 transition hover:bg-indigo-500/35"
                            title={isPlaying ? "Pause" : "Play"}
                          >
                            {isPlaying ? (
                              <Pause className="h-4 w-4" />
                            ) : (
                              <Volume2 className="h-4 w-4" />
                            )}
                          </button>

                          {isEditing ? (
                            <div className="flex-1 space-y-2">
                              <textarea
                                value={sent.foreignText}
                                onChange={(e) =>
                                  handleUpdateSentence(sent.id, {
                                    foreignText: e.target.value,
                                  })
                                }
                                rows={2}
                                placeholder={t.shadowingForeignPlaceholder}
                                className="w-full rounded-lg border bg-black/25 px-3 py-2 text-sm font-medium text-[var(--text-primary)] outline-none focus:border-indigo-400"
                                style={{ borderColor: "var(--border-subtle)" }}
                              />
                              <input
                                type="text"
                                value={sent.translation}
                                onChange={(e) =>
                                  handleUpdateSentence(sent.id, {
                                    translation: e.target.value,
                                  })
                                }
                                placeholder={t.shadowingTranslationPlaceholder}
                                className="w-full rounded-lg border bg-black/20 px-3 py-1.5 text-xs text-[var(--text-secondary)] outline-none focus:border-indigo-400"
                                style={{ borderColor: "var(--border-subtle)" }}
                              />
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  value={sent.focusWord || ""}
                                  onChange={(e) =>
                                    handleUpdateSentence(sent.id, {
                                      focusWord: e.target.value,
                                    })
                                  }
                                  placeholder={t.shadowingFocusWordPlaceholder}
                                  className="w-48 rounded-lg border bg-black/20 px-2.5 py-1 text-xs text-indigo-300 outline-none focus:border-indigo-400"
                                  style={{ borderColor: "var(--border-subtle)" }}
                                />
                                <button
                                  type="button"
                                  onClick={() => setEditingSentenceId(null)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-400"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>{t.shadowingDoneEditBtn}</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="min-w-0 flex-1">
                              <p
                                className="cursor-text text-xl font-semibold leading-snug tracking-tight text-[var(--text-primary)]"
                                onDoubleClick={() => setEditingSentenceId(sent.id)}
                              >
                                {renderHighlightedForeignText(
                                  sent.foreignText,
                                  sent.focusWord,
                                )}
                              </p>
                              {sent.translation && (
                                <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                                  {sent.translation}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Right Side Badges matching mockup */}
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                          <button
                            type="button"
                            onClick={() => setAbLoopEnabled((v) => !v)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                              abLoopEnabled
                                ? "bg-indigo-500 text-white shadow-sm"
                                : "border border-[var(--border-subtle)] bg-[var(--bg-ctrl)] text-[var(--text-muted)]"
                            }`}
                          >
                            <Repeat className="h-3.5 w-3.5" />
                            <span>
                              {abLoopEnabled
                                ? t.shadowingAbLoopOn
                                : t.shadowingAbLoopOff}
                            </span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            <span
                              className="rounded-md border px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]"
                              style={{
                                backgroundColor: "var(--bg-ctrl)",
                                borderColor: "var(--border-subtle)",
                              }}
                            >
                              {settings.dualPassEnabled
                                ? `${settings.slowRate.toFixed(1)}x / ${settings.normalRate.toFixed(1)}x`
                                : `${settings.normalRate.toFixed(1)}x`}
                            </span>
                            {hasCachedAudio && (
                              <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                {t.chatCached}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateSentence(sent.id, {
                                  bookmarked: !sent.bookmarked,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                                sent.bookmarked
                                  ? "border-amber-400/45 bg-amber-500/15 text-amber-300"
                                  : "border-[var(--border-subtle)] bg-[var(--bg-ctrl)] text-[var(--text-muted)] hover:text-amber-300"
                              }`}
                            >
                              <Star
                                className={`h-3 w-3 ${
                                  sent.bookmarked ? "fill-amber-400 text-amber-400" : ""
                                }`}
                              />
                              <span>{t.shadowingStarBtn}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setEditingSentenceId(isEditing ? null : sent.id)
                              }
                              className="rounded-lg border p-1.5 text-[var(--text-muted)] transition hover:border-indigo-400/40 hover:text-[var(--text-primary)]"
                              style={{
                                backgroundColor: "var(--bg-ctrl)",
                                borderColor: "var(--border-subtle)",
                              }}
                              title={t.shadowingEditSentenceTip}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>

                            {sentences.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSentence(sent.id)}
                                className="rounded-lg border p-1.5 text-[var(--text-muted)] transition hover:border-rose-400/40 hover:text-rose-400"
                                style={{
                                  backgroundColor: "var(--bg-ctrl)",
                                  borderColor: "var(--border-subtle)",
                                }}
                                title={locale === "zh-CN" ? "删除" : "Delete"}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Three-Stage Shadowing Rhythm Bar — matches 05-language-shadowing.jpg */}
                      <div className="mt-5 grid grid-cols-1 items-center gap-2 md:grid-cols-[1fr_auto_1.15fr_auto_1fr]">
                        {/* Stage 1: Slow */}
                        <button
                          type="button"
                          disabled={!settings.dualPassEnabled}
                          onClick={() => void playSentenceStage(sent.id, "slow")}
                          className={`group text-left transition ${
                            !settings.dualPassEnabled ? "opacity-40" : ""
                          }`}
                        >
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-indigo-500/20">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-400 transition-all duration-100"
                              style={{
                                width: `${
                                  settings.dualPassEnabled
                                    ? isPlaying
                                      ? slowFill
                                      : 100
                                    : 0
                                }%`,
                              }}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                            <span className="h-2 w-2 rounded-full bg-indigo-400" />
                            <span
                              className={
                                isPlaying && activeStage === "slow"
                                  ? "font-semibold text-indigo-300"
                                  : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                              }
                            >
                              {settings.slowRate.toFixed(1)}x {t.shadowingStageSlow}{" "}
                              {r.slowSecs.toFixed(1)}s
                            </span>
                          </div>
                        </button>

                        <ArrowRight className="hidden h-3.5 w-3.5 text-[var(--text-muted)] md:block" />

                        {/* Stage 2: Shadowing Gap */}
                        <button
                          type="button"
                          disabled={!settings.gapEnabled}
                          onClick={() => void playSentenceStage(sent.id, "gap")}
                          className={`group text-left transition ${
                            !settings.gapEnabled ? "opacity-40" : ""
                          }`}
                        >
                          <div className="relative flex h-2.5 w-full items-center overflow-hidden rounded-full bg-emerald-500/20">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-100"
                              style={{
                                width: `${
                                  settings.gapEnabled
                                    ? isPlaying
                                      ? gapFill
                                      : 100
                                    : 0
                                }%`,
                              }}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                            <Mic
                              className={`h-3.5 w-3.5 ${
                                isPlaying && activeStage === "gap"
                                  ? "animate-pulse text-emerald-300"
                                  : "text-emerald-400"
                              }`}
                            />
                            <span
                              className={
                                isPlaying && activeStage === "gap"
                                  ? "font-semibold text-emerald-300"
                                  : "text-emerald-400/90 group-hover:text-emerald-300"
                              }
                            >
                              {t.shadowingStageGap.replace(
                                "{secs}",
                                `${r.gapSecs.toFixed(1)}s`,
                              )}
                            </span>
                          </div>
                        </button>

                        <ArrowRight className="hidden h-3.5 w-3.5 text-[var(--text-muted)] md:block" />

                        {/* Stage 3: Normal */}
                        <button
                          type="button"
                          onClick={() => void playSentenceStage(sent.id, "normal")}
                          className="group text-left transition"
                        >
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-sky-500/20">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-sky-500 to-indigo-400 transition-all duration-100"
                              style={{
                                width: `${isPlaying ? normFill : 100}%`,
                              }}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-xs">
                            <span className="h-2 w-2 rounded-full bg-sky-400" />
                            <span
                              className={
                                isPlaying && activeStage === "normal"
                                  ? "font-semibold text-sky-300"
                                  : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                              }
                            >
                              {settings.normalRate.toFixed(1)}x {t.shadowingStageNormal}{" "}
                              {r.normalSecs.toFixed(1)}s
                            </span>
                          </div>
                        </button>
                      </div>
                    </div>
                  );
                }

                // Compact inactive sentence card
                return (
                  <div
                    key={sent.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setActiveSentenceId(sent.id);
                      void playSentenceStage(sent.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setActiveSentenceId(sent.id);
                        void playSentenceStage(sent.id);
                      }
                    }}
                    className="group flex cursor-pointer items-center justify-between gap-4 rounded-2xl border px-4 py-3.5 transition hover:border-indigo-400/45"
                    style={{
                      backgroundColor: isDark ? "#131620" : "var(--bg-panel)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/8 text-[var(--text-secondary)] transition group-hover:bg-indigo-500/25 group-hover:text-indigo-300">
                        <Play className="ml-0.5 h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[15px] font-medium leading-snug text-[var(--text-primary)]">
                          {sent.foreignText}
                        </p>
                        {sent.translation && (
                          <p className="mt-1 text-xs text-[var(--text-muted)]">
                            {sent.translation}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className="rounded-md border px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]"
                        style={{
                          backgroundColor: "var(--bg-ctrl)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        {r.totalSecs.toFixed(1)}s
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateSentence(sent.id, {
                            bookmarked: !sent.bookmarked,
                          });
                        }}
                        className={`rounded-lg p-1.5 transition ${
                          sent.bookmarked
                            ? "text-amber-400"
                            : "text-[var(--text-muted)] hover:text-amber-300"
                        }`}
                        title={t.shadowingStarBtn}
                      >
                        <Bookmark
                          className={`h-4 w-4 ${sent.bookmarked ? "fill-amber-400" : ""}`}
                        />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Panel: Mobile Offline Point-to-Read Preview (standalone.html) — matches 05-language-shadowing.jpg */}
        <aside
          className="hidden w-80 shrink-0 flex-col border-l px-5 py-4 lg:flex xl:w-[340px]"
          style={{
            backgroundColor: isDark ? "#11141d" : "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Smartphone className="h-4 w-4 text-indigo-400" />
              <span>{t.shadowingMobilePreviewTitle}</span>
            </div>
            <span
              className="rounded-md border px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
            >
              standalone.html
            </span>
          </div>

          {/* Realistic Smartphone Frame */}
          <div className="mx-auto flex w-full max-w-[270px] flex-1 flex-col overflow-hidden rounded-[36px] border-[6px] border-zinc-800 bg-[#0c0e14] p-4 shadow-2xl">
            {/* Dynamic Island */}
            <div className="mx-auto mb-3 h-4 w-20 rounded-full bg-black" />

            {/* Top pills inside phone */}
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {t.shadowingOfflineBadge}
              </span>
              <button
                type="button"
                onClick={() => setBlindPreview((v) => !v)}
                className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                title={t.shadowingBlindToggleTip}
              >
                {blindPreview ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {/* Active sentence on phone screen */}
            <div className="flex flex-1 flex-col justify-center py-4">
              {activeSentence ? (
                <>
                  <p className="text-[17px] font-semibold leading-snug text-white">
                    {renderHighlightedForeignText(
                      activeSentence.foreignText,
                      activeSentence.focusWord,
                    )}
                  </p>
                  {activeSentence.translation && (
                    <p
                      className={`mt-3 text-xs leading-relaxed text-zinc-400 transition ${
                        blindPreview ? "select-none blur-sm" : ""
                      }`}
                    >
                      {activeSentence.translation}
                    </p>
                  )}

                  {/* Mini live stage indicator inside phone */}
                  {activeRhythm && (
                    <div className="mt-4 flex items-center gap-1.5">
                      <span
                        className={`h-1.5 flex-1 rounded-full ${
                          isPlaying && activeStage === "slow"
                            ? "bg-indigo-400"
                            : "bg-indigo-500/25"
                        }`}
                      />
                      <span
                        className={`h-1.5 flex-1 rounded-full ${
                          isPlaying && activeStage === "gap"
                            ? "bg-emerald-400"
                            : "bg-emerald-500/25"
                        }`}
                      />
                      <span
                        className={`h-1.5 flex-1 rounded-full ${
                          isPlaying && activeStage === "normal"
                            ? "bg-sky-400"
                            : "bg-sky-500/25"
                        }`}
                      />
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {/* Phone Bottom Controls */}
            <div className="space-y-3 pb-1">
              <div className="flex items-center justify-center gap-4">
                <button
                  type="button"
                  onClick={() => setAbLoopEnabled((v) => !v)}
                  className={`flex h-10 w-10 items-center justify-center rounded-full border transition ${
                    abLoopEnabled
                      ? "border-indigo-400/60 bg-indigo-500/25 text-indigo-200"
                      : "border-white/10 bg-white/5 text-zinc-400"
                  }`}
                  title={abLoopEnabled ? t.shadowingAbLoopOn : t.shadowingAbLoopOff}
                >
                  <Repeat className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-indigo-400 to-teal-300 text-zinc-950 shadow-lg transition hover:scale-105"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5" />
                  )}
                </button>
              </div>
              <div className="text-center font-mono text-[10px] text-zinc-500">
                VoxFoundry Mobile Player
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Bottom Transport, A-B Waveform & Export Bar — matches 05-language-shadowing.jpg */}
      <footer
        className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5"
        style={{
          backgroundColor: isDark ? "#13161f" : "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left Transport + Time + Speed */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => jumpSentence(-1)}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-white/8 hover:text-[var(--text-primary)]"
          >
            <SkipBack className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={togglePlayPause}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-500 text-white shadow-sm transition hover:bg-indigo-400"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="ml-0.5 h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => jumpSentence(1)}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-white/8 hover:text-[var(--text-primary)]"
          >
            <SkipForward className="h-4 w-4" />
          </button>

          <span className="ml-1 font-mono text-xs text-[var(--text-secondary)]">
            {fmtMmSs(currentElapsedSecs)} / {fmtMmSs(totalPackSecs)}
          </span>

          <button
            type="button"
            onClick={() =>
              setPlaybackSpeedIdx((idx) => (idx + 1) % userSpeedLabels.length)
            }
            className="rounded-lg border px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] transition hover:border-indigo-400/50 hover:text-[var(--text-primary)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
            title={t.shadowingPlaybackSpeedTip}
          >
            {userSpeedLabels.map((lbl, idx) => (
              <span
                key={lbl}
                className={
                  idx === playbackSpeedIdx
                    ? "font-bold text-indigo-300"
                    : "opacity-60"
                }
              >
                {idx > 0 ? " / " : ""}
                {lbl}
              </span>
            ))}
          </button>
        </div>

        {/* Center Interactive A-B Waveform Bar */}
        <div
          className="relative hidden h-10 min-w-[200px] max-w-md flex-1 items-center overflow-hidden rounded-xl border px-2 md:flex"
          style={{
            backgroundColor: isDark ? "#0d1018" : "var(--bg-ctrl)",
            borderColor: "var(--border-subtle)",
          }}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            if (Math.abs(ratio - abRange[0]) < Math.abs(ratio - abRange[1])) {
              setAbRange([Math.min(ratio, abRange[1] - 0.1), abRange[1]]);
            } else {
              setAbRange([abRange[0], Math.max(ratio, abRange[0] + 0.1)]);
            }
          }}
          title={t.shadowingAbWaveformTip}
        >
          {/* A-B Highlight Overlay */}
          {abLoopEnabled && (
            <div
              className="pointer-events-none absolute bottom-0 top-0 border-x border-indigo-400/75 bg-indigo-500/12"
              style={{
                left: `${abRange[0] * 100}%`,
                width: `${(abRange[1] - abRange[0]) * 100}%`,
              }}
            >
              <span className="absolute -left-2 top-0.5 rounded bg-zinc-200 px-1 font-mono text-[9px] font-bold text-zinc-900">
                A
              </span>
              <span className="absolute -right-2 top-0.5 rounded bg-zinc-200 px-1 font-mono text-[9px] font-bold text-zinc-900">
                B
              </span>
            </div>
          )}

          <div className="flex h-full w-full items-center gap-[2px]">
            {activePeaks.map((amp, i) => {
              const pos = i / Math.max(1, activePeaks.length - 1);
              const insideAb = pos >= abRange[0] && pos <= abRange[1];
              const isPast = isPlaying && pos <= stageProgress;
              return (
                <div
                  key={i}
                  className="flex-1 rounded-full transition-colors"
                  style={{
                    height: `${Math.max(16, Math.round(amp * 82))}%`,
                    backgroundColor: isPast
                      ? "#34d399"
                      : insideAb && abLoopEnabled
                        ? "#818cf8"
                        : "rgba(148,163,184,0.35)",
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Right Dual Export CTAs */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={exportingMp3 || synthesizing}
            onClick={() => void handleExportMp3AndSrt()}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-indigo-400/60 disabled:opacity-60"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {exportingMp3 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{t.shadowingExportMp3SrtBtn}</span>
          </button>

          <button
            type="button"
            disabled={exportingHtml || synthesizing}
            onClick={() => void handleExportOfflineHtml()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-400 disabled:opacity-60"
          >
            {exportingHtml ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Smartphone className="h-3.5 w-3.5" />
            )}
            <span>{t.shadowingExportHtmlBtn}</span>
          </button>
        </div>
      </footer>

      {/* Smart Bilingual Text Import Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div
            className="w-full max-w-xl rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: isDark ? "#151924" : "var(--bg-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t.shadowingImportModalTitle}
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-[var(--text-muted)]">
              {t.shadowingImportModalHint}
            </p>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={8}
              placeholder={
                "Great products fit naturally into daily workflows. || 好产品自然融入日常工作流。\nSimplicity removes friction. || 简洁消除阻力。"
              }
              className="w-full rounded-xl border bg-black/25 p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-indigo-400"
              style={{ borderColor: "var(--border-subtle)" }}
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {locale === "zh-CN" ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={!importText.trim()}
                onClick={handleApplyImport}
                className="rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                {t.shadowingImportApplyBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification with Optional Reveal-in-Finder */}
      {toast && (
        <div
          className="fixed bottom-16 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-xl"
          style={{
            backgroundColor: isDark ? "#1b2030" : "var(--bg-panel)",
            borderColor: "rgba(129,140,248,0.45)",
          }}
        >
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>{toast.text}</span>
          {toast.path && inTauri && (
            <button
              type="button"
              onClick={() => void revealInFileManagerBridge(toast.path!)}
              className="ml-1 rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] text-indigo-300 hover:bg-indigo-500/35"
            >
              {locale === "zh-CN" ? "打开位置" : "Reveal"}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
