import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  Edit3,
  FilePlus2,
  FileText,
  FolderDown,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Languages,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  buildEffectivePronunciationRules,
  buildFullDeckSrt,
  buildPptMarkdown,
  buildSlideFingerprint,
  countDeckPronunciationHits,
  createStarterPptDemoProject,
  encodePptExportProfile,
  estimateSlideSeconds,
  extractSlidePronunciationHits,
  formatDurationMmSs,
  formatSlideFileName,
  formatSlideNumber,
  getBuiltinTechPronunciationRules,
  parsePptExportProfile,
  parseSlidesFromMarkdown,
  rateNumberToPercent,
  scenarioItemsToSlides,
  slidesToScenarioItems,
  tokenizeScriptWithPronunciation,
  type PptDemoSettings,
  type PptPronunciationRule,
  type PptSlide,
  type PptSlideVisualKind,
} from "../lib/pptDemoStudio";
import {
  assembleShortVideoAudioBridge,
  exportPptSlidesBridge,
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

export interface PptDemoStudioProps {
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

interface SlideAudioClip {
  fingerprint: string;
  audioBase64: string;
  blobUrl: string;
  durationSecs: number;
  peaks: number[];
}

const RATE_PRESETS = [0.85, 0.95, 1.0, 1.1, 1.25];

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

function buildDeterministicPeaks(seed: string, count = 34): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= i * 2654435761;
    h = Math.imul(h, 16777619);
    const norm = ((h >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 0.5) / count) * Math.PI);
    peaks.push(Math.max(0.18, Math.min(1, 0.22 + norm * 0.65 * (0.45 + envelope * 0.55))));
  }
  return peaks;
}

export const PptDemoStudio: React.FC<PptDemoStudioProps> = ({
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
  const [projects, setProjects] = useState<ScenarioProjectSummary[]>([]);
  const [project, setProject] = useState<ScenarioProject>(() =>
    createStarterPptDemoProject(locale, defaultVoice),
  );
  const [slides, setSlides] = useState<PptSlide[]>(() =>
    scenarioItemsToSlides(createStarterPptDemoProject(locale, defaultVoice).items),
  );
  const [settings, setSettings] = useState<PptDemoSettings>(() =>
    parsePptExportProfile(
      createStarterPptDemoProject(locale, defaultVoice).exportProfile,
      defaultVoice,
    ),
  );

  // Default to Slide 02 if starter deck has >= 2 slides so users immediately see the diagram + 3 tech term hits
  const [activeSlideId, setActiveSlideId] = useState<string>("slide-02");
  const [isEditingScript, setIsEditingScript] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [showProjectSwitcher, setShowProjectSwitcher] = useState(false);
  const [showDictModal, setShowDictModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importDraft, setImportDraft] = useState("");

  // Custom term form
  const [newTermPattern, setNewTermPattern] = useState("");
  const [newTermReplacement, setNewTermReplacement] = useState("");
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editingRuleReplacement, setEditingRuleReplacement] = useState("");

  // Audio cache per slide (keyed by slideId)
  const [slideAudioMap, setSlideAudioMap] = useState<Record<string, SlideAudioClip>>({});
  const slideAudioMapRef = useRef<Record<string, SlideAudioClip>>({});
  slideAudioMapRef.current = slideAudioMap;

  // Synthesis & playback states
  const [synthesizingSlideId, setSynthesizingSlideId] = useState<string | null>(null);
  const [synthesizingAll, setSynthesizingAll] = useState(false);
  const [playingSlideId, setPlayingSlideId] = useState<string | null>(null);
  const [playingAllDeck, setPlayingAllDeck] = useState(false);
  const [playbackProgress, setPlaybackProgress] = useState(0);
  const [previewingTermId, setPreviewingTermId] = useState<string | null>(null);
  const [exportingMode, setExportingMode] = useState<"full" | "split" | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "info" | "success" | "error";
    text: string;
    revealPath?: string;
  } | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const termAudioElRef = useRef<HTMLAudioElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const bulkImagesInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const loadedInitialRef = useRef(false);

  const showStatus = useCallback(
    (kind: "info" | "success" | "error", text: string, revealPath?: string) => {
      setStatusBanner({ kind, text, revealPath });
    },
    [],
  );

  // Load saved project list & initial project
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await listScenarioProjects("ppt-demo");
        if (cancelled) return;
        setProjects(list);

        if (!loadedInitialRef.current) {
          loadedInitialRef.current = true;
          const targetId = initialProjectId || list[0]?.id;
          if (targetId) {
            const loaded = await getScenarioProject("ppt-demo", targetId);
            if (!cancelled && loaded) {
              const parsedSlides = scenarioItemsToSlides(loaded.items);
              const parsedSettings = parsePptExportProfile(
                loaded.exportProfile,
                loaded.voiceCast[0]?.voice || defaultVoice,
              );
              setProject(loaded);
              setSlides(parsedSlides);
              setSettings(parsedSettings);
              setActiveSlideId(
                parsedSlides[1]?.id || parsedSlides[0]?.id || "slide-01",
              );
            }
          }
        }
      } catch {
        // fall back to starter project
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialProjectId, defaultVoice]);

  // Cleanup audio object URLs on unmount
  useEffect(() => {
    return () => {
      audioElRef.current?.pause();
      termAudioElRef.current?.pause();
      Object.values(slideAudioMapRef.current).forEach((clip) => {
        URL.revokeObjectURL(clip.blobUrl);
      });
    };
  }, []);

  // Auto-save debounced
  const schedulePersist = useCallback(
    (nextProject: ScenarioProject, nextSlides: PptSlide[], nextSettings: PptDemoSettings) => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        const payload: ScenarioProject = {
          ...nextProject,
          updatedAtMs: Date.now(),
          voiceCast: [
            {
              id: "presenter",
              name: locale === "zh-CN" ? "主讲人" : "Presenter",
              voice: nextSettings.voice || defaultVoice,
              rate: rateNumberToPercent(nextSettings.rate),
              pitch: defaultPitch,
              color: "#3b82f6",
            },
          ],
          items: slidesToScenarioItems(nextSlides),
          rules: {
            ...nextProject.rules,
            pronunciationPack: nextSettings.techPackEnabled ? "tech-programming-v1" : null,
          },
          exportProfile: encodePptExportProfile(nextSettings),
        };
        void saveScenarioProject(payload).then(() => {
          void listScenarioProjects("ppt-demo").then(setProjects).catch(() => {});
        });
      }, 450);
    },
    [locale, defaultVoice, defaultPitch],
  );

  const commitState = useCallback(
    (
      nextSlides: PptSlide[],
      nextSettings: PptDemoSettings = settings,
      nextProject: ScenarioProject = project,
    ) => {
      const normalized = nextSlides.map((s, idx) => ({
        ...s,
        index: idx + 1,
        fileName: formatSlideFileName(idx + 1),
      }));
      setSlides(normalized);
      setSettings(nextSettings);
      setProject(nextProject);
      schedulePersist(nextProject, normalized, nextSettings);
    },
    [settings, project, schedulePersist],
  );

  const activeSlide = useMemo(
    () => slides.find((s) => s.id === activeSlideId) || slides[0] || null,
    [slides, activeSlideId],
  );

  const effectiveRules = useMemo(
    () => buildEffectivePronunciationRules(settings, locale),
    [settings, locale],
  );

  const builtinRules = useMemo(
    () =>
      getBuiltinTechPronunciationRules(
        settings.voice,
        locale,
        settings.disabledBuiltinIds,
      ),
    [settings.voice, locale, settings.disabledBuiltinIds],
  );

  const deckHits = useMemo(
    () => countDeckPronunciationHits(slides, effectiveRules),
    [slides, effectiveRules],
  );

  const activeSlideTokens = useMemo(
    () =>
      activeSlide
        ? tokenizeScriptWithPronunciation(activeSlide.script, effectiveRules)
        : [],
    [activeSlide, effectiveRules],
  );

  const activeSlideHits = useMemo(
    () =>
      activeSlide
        ? extractSlidePronunciationHits(activeSlide.script, effectiveRules)
        : [],
    [activeSlide, effectiveRules],
  );

  const rateStr = useMemo(() => rateNumberToPercent(settings.rate), [settings.rate]);

  const isSlideAudioFresh = useCallback(
    (slide: PptSlide): boolean => {
      const clip = slideAudioMap[slide.id];
      if (!clip) return false;
      const fp = buildSlideFingerprint(
        slide,
        slide.voice || settings.voice || defaultVoice,
        slide.rate || rateStr,
        defaultPitch,
        effectiveRules,
      );
      return clip.fingerprint === fp;
    },
    [slideAudioMap, settings.voice, defaultVoice, rateStr, defaultPitch, effectiveRules],
  );

  // Synthesize one slide (with SHA-256 cache + extraPronunciationRules)
  const synthesizeSlide = useCallback(
    async (slide: PptSlide, forceRefresh = false): Promise<SlideAudioClip> => {
      const voice = slide.voice || settings.voice || defaultVoice;
      const slideRate = slide.rate || rateStr;
      const fp = buildSlideFingerprint(
        slide,
        voice,
        slideRate,
        defaultPitch,
        effectiveRules,
      );
      const existing = slideAudioMapRef.current[slide.id];
      if (!forceRefresh && existing && existing.fingerprint === fp) {
        return existing;
      }

      const trimmed = slide.script.trim();
      if (!trimmed) {
        throw new Error(t.pptEmptyScriptError);
      }

      setSynthesizingSlideId(slide.id);
      try {
        const res = await synthesizeDocumentBridge({
          title: `${project.title} - ${slide.title}`,
          markdown: trimmed,
          defaultVoice: voice,
          defaultRate: slideRate,
          defaultPitch,
          forceRefresh,
          extraPronunciationRules: effectiveRules.map((r) => ({
            id: r.id,
            pattern: r.pattern,
            replacement: r.replacement,
            enabled: r.enabled,
            caseSensitive: r.caseSensitive,
          })),
        });

        const durationSecs =
          res.summary.durationSecs > 0
            ? res.summary.durationSecs
            : estimateSlideSeconds(trimmed, settings.rate);

        const blobUrl = base64ToBlobUrl(res.audioBase64);
        const clip: SlideAudioClip = {
          fingerprint: fp,
          audioBase64: res.audioBase64,
          blobUrl,
          durationSecs,
          peaks: buildDeterministicPeaks(`${slide.id}:${fp}`, 36),
        };

        setSlideAudioMap((prev) => {
          const old = prev[slide.id];
          if (old && old.blobUrl !== blobUrl) {
            URL.revokeObjectURL(old.blobUrl);
          }
          return { ...prev, [slide.id]: clip };
        });

        return clip;
      } finally {
        setSynthesizingSlideId((cur) => (cur === slide.id ? null : cur));
      }
    },
    [
      settings.voice,
      settings.rate,
      defaultVoice,
      rateStr,
      defaultPitch,
      effectiveRules,
      project.title,
      t.pptEmptyScriptError,
    ],
  );

  const stopPlayback = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setPlayingSlideId(null);
    setPlayingAllDeck(false);
    setPlaybackProgress(0);
  }, []);

  const playSlideById = useCallback(
    async (slideId: string, autoAdvance = false) => {
      const target = slides.find((s) => s.id === slideId);
      if (!target) return;
      setActiveSlideId(slideId);

      if (playingSlideId === slideId && !autoAdvance) {
        stopPlayback();
        return;
      }

      try {
        const clip = await synthesizeSlide(target, false);
        if (!audioElRef.current) {
          audioElRef.current = new Audio();
        }
        const audio = audioElRef.current;
        audio.pause();
        audio.src = clip.blobUrl;
        audio.currentTime = 0;
        setPlayingSlideId(slideId);
        setPlayingAllDeck(autoAdvance);
        setPlaybackProgress(0);

        audio.ontimeupdate = () => {
          if (audio.duration && Number.isFinite(audio.duration)) {
            setPlaybackProgress(Math.min(1, audio.currentTime / audio.duration));
          }
        };
        audio.onended = () => {
          setPlaybackProgress(0);
          if (autoAdvance) {
            const curIdx = slides.findIndex((s) => s.id === slideId);
            const nextSlide = slides[curIdx + 1];
            if (nextSlide) {
              void playSlideById(nextSlide.id, true);
              return;
            }
          }
          setPlayingSlideId(null);
          setPlayingAllDeck(false);
        };
        await audio.play();
      } catch (err) {
        setPlayingSlideId(null);
        setPlayingAllDeck(false);
        showStatus("error", err instanceof Error ? err.message : String(err));
      }
    },
    [slides, playingSlideId, stopPlayback, synthesizeSlide, showStatus],
  );

  const handleSynthesizeCurrentSlide = async () => {
    if (!activeSlide) return;
    try {
      const clip = await synthesizeSlide(activeSlide, false);
      showStatus(
        "success",
        `${activeSlide.fileName} · ${formatDurationMmSs(clip.durationSecs)}`,
      );
      await playSlideById(activeSlide.id, false);
    } catch (err) {
      showStatus("error", err instanceof Error ? err.message : String(err));
    }
  };

  const ensureAllSlidesSynthesized = useCallback(async (): Promise<
    Array<{ slide: PptSlide; clip: SlideAudioClip }>
  > => {
    setSynthesizingAll(true);
    try {
      const results: Array<{ slide: PptSlide; clip: SlideAudioClip }> = [];
      for (const slide of slides) {
        if (!slide.script.trim()) continue;
        const clip = await synthesizeSlide(slide, false);
        results.push({ slide, clip });
      }
      return results;
    } finally {
      setSynthesizingAll(false);
    }
  }, [slides, synthesizeSlide]);

  const handleSynthesizeAll = async () => {
    try {
      const list = await ensureAllSlidesSynthesized();
      const totalSecs = list.reduce((acc, item) => acc + item.clip.durationSecs, 0);
      showStatus(
        "success",
        `${t.pptAllSynthesized} (${list.length} · ${formatDurationMmSs(totalSecs)})`,
      );
    } catch (err) {
      showStatus("error", err instanceof Error ? err.message : String(err));
    }
  };

  // Preview a single pronunciation term using the replacement text
  const handlePreviewTerm = async (rule: PptPronunciationRule) => {
    if (previewingTermId === rule.id) {
      termAudioElRef.current?.pause();
      setPreviewingTermId(null);
      return;
    }
    setPreviewingTermId(rule.id);
    try {
      const voice = activeSlide?.voice || settings.voice || defaultVoice;
      const res = await synthesizeDocumentBridge({
        title: `term-${rule.pattern}`,
        markdown: rule.pattern,
        defaultVoice: voice,
        defaultRate: rateStr,
        defaultPitch,
        extraPronunciationRules: [
          {
            id: rule.id,
            pattern: rule.pattern,
            replacement: rule.replacement,
            enabled: true,
            caseSensitive: rule.caseSensitive,
          },
        ],
      });
      const url = base64ToBlobUrl(res.audioBase64);
      if (!termAudioElRef.current) {
        termAudioElRef.current = new Audio();
      }
      const audio = termAudioElRef.current;
      audio.pause();
      audio.src = url;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPreviewingTermId((cur) => (cur === rule.id ? null : cur));
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setPreviewingTermId((cur) => (cur === rule.id ? null : cur));
      };
      await audio.play();
    } catch (err) {
      setPreviewingTermId(null);
      showStatus("error", err instanceof Error ? err.message : String(err));
    }
  };

  // Export handlers
  const handleExportFullMp3AndSrt = async () => {
    setExportingMode("full");
    try {
      const items = await ensureAllSlidesSynthesized();
      if (items.length === 0) {
        throw new Error(t.pptEmptyScriptError);
      }

      let mergedBase64: string;
      let timings: Array<{ slide: PptSlide; startSecs: number; endSecs: number }> = [];

      if (inTauri) {
        const assembled = await assembleShortVideoAudioBridge({
          segments: items.map((item, idx) => ({
            id: item.slide.id,
            audioBase64: item.clip.audioBase64,
            pauseBeforeMs: idx === 0 ? 0 : settings.pauseBetweenSlidesMs,
          })),
        });
        mergedBase64 = assembled.audioBase64;
        timings = items.map((item, idx) => {
          const tEntry = assembled.timings[idx];
          return {
            slide: item.slide,
            startSecs: tEntry?.startSecs ?? 0,
            endSecs: tEntry?.endSecs ?? item.clip.durationSecs,
          };
        });
      } else {
        mergedBase64 = concatBase64Mp3(items.map((i) => i.clip.audioBase64));
        let cursor = 0;
        timings = items.map((item) => {
          const startSecs = cursor;
          cursor += item.clip.durationSecs;
          return { slide: item.slide, startSecs, endSecs: cursor };
        });
      }

      const srtContent = buildFullDeckSrt(timings);
      const baseSlug = slugifyTitle(project.title || "ppt-demo");

      if (inTauri) {
        const mp3Res = await saveSingleFileWithDialogBridge({
          fileName: `${baseSlug}.mp3`,
          filterName: "MP3 Audio",
          extensions: ["mp3"],
          base64: mergedBase64,
          mime: "audio/mpeg",
        });
        const srtRes = await saveSingleFileWithDialogBridge({
          fileName: `${baseSlug}.srt`,
          filterName: "SRT Subtitles",
          extensions: ["srt"],
          text: srtContent,
          mime: "text/plain;charset=utf-8",
        });
        const reveal = mp3Res?.exportedPath || srtRes?.exportedPath;
        if (mp3Res || srtRes) {
          showStatus("success", t.pptExportFullSuccess, reveal);
        }
      } else {
        const mp3Url = base64ToBlobUrl(mergedBase64);
        const a = document.createElement("a");
        a.href = mp3Url;
        a.download = `${baseSlug}.mp3`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(mp3Url), 5000);
        downloadTextFile(`${baseSlug}.srt`, srtContent, "text/plain;charset=utf-8");
        showStatus("success", t.pptExportFullSuccess);
      }
    } catch (err) {
      showStatus("error", err instanceof Error ? err.message : String(err));
    } finally {
      setExportingMode(null);
    }
  };

  const handleExportSplitSlides = async () => {
    if (!settings.splitExportBySlide) {
      await handleExportFullMp3AndSrt();
      return;
    }

    setExportingMode("split");
    try {
      const items = await ensureAllSlidesSynthesized();
      if (items.length === 0) {
        throw new Error(t.pptEmptyScriptError);
      }

      let cursor = 0;
      const timings = items.map((item) => {
        const startSecs = cursor;
        cursor += item.clip.durationSecs;
        return { slide: item.slide, startSecs, endSecs: cursor };
      });
      const srtContent = buildFullDeckSrt(timings);
      const folderName = `${slugifyTitle(project.title || "ppt-slides")}-slides`;

      if (inTauri) {
        const res = await exportPptSlidesBridge({
          folderName,
          deckTitle: project.title,
          slides: items.map((item, idx) => ({
            id: item.slide.id,
            index: idx + 1,
            title: item.slide.title,
            fileName: item.slide.fileName || formatSlideFileName(idx + 1),
            audioBase64: item.clip.audioBase64,
            durationSecs: item.clip.durationSecs,
            script: item.slide.script,
          })),
          fullSrtContent: srtContent,
          outputDir: defaultExportDir,
        });
        showStatus(
          "success",
          `${t.pptExportSplitSuccess} (${res.files.length} MP3 + manifest.json)`,
          res.folderPath,
        );
      } else {
        for (const item of items) {
          const url = base64ToBlobUrl(item.clip.audioBase64);
          const a = document.createElement("a");
          a.href = url;
          a.download = item.slide.fileName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        }
        showStatus("success", `${t.pptExportSplitSuccess} (${items.length} MP3)`);
      }
    } catch (err) {
      showStatus("error", err instanceof Error ? err.message : String(err));
    } finally {
      setExportingMode(null);
    }
  };

  // Slide mutations
  const updateActiveSlide = (patch: Partial<PptSlide>) => {
    if (!activeSlide) return;
    const nextSlides = slides.map((s) =>
      s.id === activeSlide.id ? { ...s, ...patch } : s,
    );
    commitState(nextSlides);
  };

  const handleAddSlide = () => {
    const nextIdx = slides.length + 1;
    const newSlide: PptSlide = {
      id: `slide-${Date.now()}`,
      index: nextIdx,
      title: locale === "zh-CN" ? `第 ${formatSlideNumber(nextIdx)} 页` : `Slide ${formatSlideNumber(nextIdx)}`,
      fileName: formatSlideFileName(nextIdx),
      script:
        locale === "zh-CN"
          ? "在这里输入本页演示的配音讲稿，系统会自动高亮命中的科技与编程术语。"
          : "Write the narration script for this slide. Matched tech terms will be highlighted automatically.",
      visualKind: "bullets",
      bullets: [
        locale === "zh-CN" ? "核心要点 1" : "Key takeaway 1",
        locale === "zh-CN" ? "核心要点 2" : "Key takeaway 2",
      ],
      pauseBeforeMs: 350,
    };
    const nextSlides = [...slides, newSlide];
    commitState(nextSlides);
    setActiveSlideId(newSlide.id);
    setIsEditingScript(true);
  };

  const handleMoveSlide = (slideId: string, dir: -1 | 1, e: React.MouseEvent) => {
    e.stopPropagation();
    const idx = slides.findIndex((s) => s.id === slideId);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= slides.length) return;
    const next = [...slides];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    commitState(next);
  };

  const handleDeleteSlide = (slideId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (slides.length <= 1) return;
    const next = slides.filter((s) => s.id !== slideId);
    commitState(next);
    if (activeSlideId === slideId) {
      setActiveSlideId(next[0].id);
    }
  };

  // Upload single slide image
  const handleSlideImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeSlide) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateActiveSlide({
          visualKind: "image",
          imageDataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  // Bulk import slide images -> each image becomes a slide
  const handleBulkImagesUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
    e.target.value = "";
    if (fileList.length === 0) return;

    Promise.all(
      fileList.map(
        (file) =>
          new Promise<{ name: string; dataUrl: string }>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({ name: file.name, dataUrl: String(reader.result || "") });
            reader.onerror = () => reject(new Error("Read image failed"));
            reader.readAsDataURL(file);
          }),
      ),
    )
      .then((loaded) => {
        const imported: PptSlide[] = loaded.map((img, i) => {
          const idx = slides.length + i + 1;
          const cleanTitle = img.name.replace(/\.[^.]+$/, "");
          return {
            id: `slide-img-${Date.now()}-${i}`,
            index: idx,
            title: cleanTitle || `Slide ${formatSlideNumber(idx)}`,
            fileName: formatSlideFileName(idx),
            script:
              locale === "zh-CN"
                ? `这是「${cleanTitle}」页面的演示配音讲稿。`
                : `Narration script for slide "${cleanTitle}".`,
            visualKind: "image",
            imageDataUrl: img.dataUrl,
            pauseBeforeMs: 350,
          };
        });
        const nextSlides = [...slides, ...imported];
        commitState(nextSlides);
        setActiveSlideId(imported[0].id);
        showStatus("success", `${t.pptImportedSlides}: +${imported.length}`);
      })
      .catch((err) => {
        showStatus("error", err instanceof Error ? err.message : String(err));
      });
  };

  const handleImportMarkdownSlides = () => {
    const parsed = parseSlidesFromMarkdown(importDraft);
    if (parsed.length === 0) return;
    commitState(parsed);
    setActiveSlideId(parsed[0].id);
    setShowImportModal(false);
    setImportDraft("");
    showStatus("success", `${t.pptImportedSlides}: ${parsed.length}`);
  };

  // Pronunciation dictionary mutations
  const handleToggleTechPack = () => {
    const nextSettings: PptDemoSettings = {
      ...settings,
      techPackEnabled: !settings.techPackEnabled,
    };
    commitState(slides, nextSettings);
  };

  const handleToggleBuiltinTerm = (id: string) => {
    const exists = settings.disabledBuiltinIds.includes(id);
    const nextDisabled = exists
      ? settings.disabledBuiltinIds.filter((x) => x !== id)
      : [...settings.disabledBuiltinIds, id];
    commitState(slides, { ...settings, disabledBuiltinIds: nextDisabled });
  };

  const handleAddCustomTerm = (e: React.FormEvent) => {
    e.preventDefault();
    const pattern = newTermPattern.trim();
    const replacement = newTermReplacement.trim();
    if (!pattern || !replacement) return;
    const rule: PptPronunciationRule = {
      id: `custom-${Date.now()}`,
      pattern,
      replacement,
      enabled: true,
      caseSensitive: false,
      isBuiltin: false,
      category: "custom",
    };
    const nextSettings: PptDemoSettings = {
      ...settings,
      customRules: [rule, ...settings.customRules],
    };
    commitState(slides, nextSettings);
    setNewTermPattern("");
    setNewTermReplacement("");
  };

  const handleSaveRuleReplacement = (rule: PptPronunciationRule) => {
    const trimmed = editingRuleReplacement.trim();
    if (!trimmed) {
      setEditingRuleId(null);
      return;
    }
    if (rule.isBuiltin) {
      // Override builtin with a custom rule carrying the same pattern
      const override: PptPronunciationRule = {
        id: `override-${rule.id}-${Date.now()}`,
        pattern: rule.pattern,
        replacement: trimmed,
        enabled: true,
        caseSensitive: rule.caseSensitive,
        isBuiltin: false,
        category: "custom",
      };
      const filteredCustom = settings.customRules.filter(
        (r) => r.pattern.toLowerCase() !== rule.pattern.toLowerCase(),
      );
      commitState(slides, {
        ...settings,
        customRules: [override, ...filteredCustom],
      });
    } else {
      const nextCustom = settings.customRules.map((r) =>
        r.id === rule.id ? { ...r, replacement: trimmed } : r,
      );
      commitState(slides, { ...settings, customRules: nextCustom });
    }
    setEditingRuleId(null);
  };

  const handleDeleteCustomRule = (id: string) => {
    commitState(slides, {
      ...settings,
      customRules: settings.customRules.filter((r) => r.id !== id),
    });
  };

  // Project management
  const handleCreateNewProject = () => {
    stopPlayback();
    const starter = createStarterPptDemoProject(locale, settings.voice || defaultVoice);
    const parsedSlides = scenarioItemsToSlides(starter.items);
    const parsedSettings = parsePptExportProfile(starter.exportProfile, settings.voice || defaultVoice);
    setSlideAudioMap({});
    commitState(parsedSlides, parsedSettings, starter);
    setActiveSlideId(parsedSlides[1]?.id || parsedSlides[0].id);
    setShowProjectSwitcher(false);
  };

  const handleSelectProject = async (summary: ScenarioProjectSummary) => {
    stopPlayback();
    const loaded = await getScenarioProject("ppt-demo", summary.id);
    if (!loaded) return;
    const parsedSlides = scenarioItemsToSlides(loaded.items);
    const parsedSettings = parsePptExportProfile(
      loaded.exportProfile,
      loaded.voiceCast[0]?.voice || defaultVoice,
    );
    setSlideAudioMap({});
    setProject(loaded);
    setSlides(parsedSlides);
    setSettings(parsedSettings);
    setActiveSlideId(parsedSlides[0]?.id || "slide-01");
    setShowProjectSwitcher(false);
  };

  const slideRangeLabel = useMemo(() => {
    const endNum = formatSlideNumber(Math.max(1, slides.length));
    return `slide-01..${endNum}.mp3`;
  }, [slides.length]);

  const totalEstimatedSecs = useMemo(
    () =>
      slides.reduce((acc, s) => {
        const clip = slideAudioMap[s.id];
        return acc + (clip ? clip.durationSecs : estimateSlideSeconds(s.script, settings.rate));
      }, 0),
    [slides, slideAudioMap, settings.rate],
  );

  // Render mini thumbnail preview inside left slide list
  const renderMiniThumb = (slide: PptSlide) => {
    if (slide.visualKind === "image" && slide.imageDataUrl) {
      return (
        <img
          src={slide.imageDataUrl}
          alt={slide.title}
          className="h-11 w-16 shrink-0 rounded-md border border-white/10 object-cover"
        />
      );
    }
    if (slide.visualKind === "diagram") {
      return (
        <div className="flex h-11 w-16 shrink-0 items-center justify-center gap-0.5 rounded-md border border-white/10 bg-[#14171f] px-1">
          <span className="h-2.5 w-3.5 rounded-[2px] border border-blue-400/50 bg-blue-500/20" />
          <span className="h-[1px] w-1.5 bg-blue-400/60" />
          <span className="h-2.5 w-3.5 rounded-[2px] border border-violet-400/50 bg-violet-500/20" />
          <span className="h-[1px] w-1.5 bg-violet-400/60" />
          <span className="h-2.5 w-3.5 rounded-[2px] border border-sky-400/50 bg-sky-500/20" />
        </div>
      );
    }
    if (slide.visualKind === "metrics") {
      return (
        <div className="flex h-11 w-16 shrink-0 items-end justify-center gap-1 rounded-md border border-white/10 bg-[#14171f] p-1.5">
          <span className="h-3 w-2.5 rounded-t-[2px] bg-blue-500/40" />
          <span className="h-6 w-2.5 rounded-t-[2px] bg-blue-400/70" />
          <span className="h-4 w-2.5 rounded-t-[2px] bg-violet-400/60" />
        </div>
      );
    }
    return (
      <div className="flex h-11 w-16 shrink-0 flex-col justify-center gap-1 rounded-md border border-white/10 bg-[#14171f] px-2">
        <span className="h-1 w-8 rounded-full bg-zinc-500/60" />
        <span className="h-1 w-10 rounded-full bg-zinc-600/50" />
        <span className="h-1 w-6 rounded-full bg-zinc-600/40" />
      </div>
    );
  };

  // Render main 16:9 slide stage preview (strictly inspired by 08-ppt-demo.jpg)
  const renderSlideStage = (slide: PptSlide) => {
    if (slide.visualKind === "image" && slide.imageDataUrl) {
      return (
        <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl bg-black/40">
          <img
            src={slide.imageDataUrl}
            alt={slide.title}
            className="max-h-full max-w-full object-contain"
          />
        </div>
      );
    }

    if (slide.visualKind === "diagram") {
      const nodes =
        slide.diagramNodes && slide.diagramNodes.length > 0
          ? slide.diagramNodes
          : ["Tauri 2.0 + Rust Core", "Nginx", "Kubernetes"];
      return (
        <div className="flex flex-1 flex-wrap items-center justify-center gap-3 px-4 py-6">
          {nodes.map((node, i) => (
            <React.Fragment key={`${node}-${i}`}>
              <div
                className="flex min-w-[140px] max-w-[200px] items-center justify-center rounded-xl border px-5 py-4 text-center text-sm font-semibold shadow-md transition"
                style={{
                  backgroundColor: isDark ? "#23262f" : "#ffffff",
                  borderColor: isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.12)",
                  color: "var(--text-primary)",
                }}
              >
                {node}
              </div>
              {i < nodes.length - 1 && (
                <div className="flex items-center">
                  <div
                    className="h-0.5 w-7 rounded-full"
                    style={{
                      background:
                        i % 2 === 0
                          ? "linear-gradient(90deg, #3b82f6, #60a5fa)"
                          : "linear-gradient(90deg, #8b5cf6, #a78bfa)",
                    }}
                  />
                  <ArrowRight
                    className="-ml-1.5 h-4 w-4"
                    style={{ color: i % 2 === 0 ? "#60a5fa" : "#a78bfa" }}
                  />
                </div>
              )}
            </React.Fragment>
          ))}
        </div>
      );
    }

    if (slide.visualKind === "metrics") {
      const metrics =
        slide.metrics && slide.metrics.length > 0
          ? slide.metrics
          : [
              { label: "TTFB", value: "140 ms", delta: "-62%" },
              { label: "Cache Hit", value: "96.4%", delta: "SQLite" },
              { label: "Bundle", value: "5.3 MB", delta: "-91%" },
            ];
      return (
        <div className="grid flex-1 grid-cols-1 items-center gap-3 px-6 py-6 sm:grid-cols-3">
          {metrics.map((m, i) => (
            <div
              key={`${m.label}-${i}`}
              className="rounded-xl border p-4 text-center"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.03)" : "rgba(15,23,42,0.03)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                {m.label}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-bold text-[var(--text-primary)]">
                {m.value}
              </div>
              {m.delta && (
                <div className="mt-1 inline-block rounded-full bg-blue-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-400">
                  {m.delta}
                </div>
              )}
            </div>
          ))}
        </div>
      );
    }

    const bullets =
      slide.bullets && slide.bullets.length > 0 ? slide.bullets : [slide.title];
    return (
      <div className="flex flex-1 flex-col justify-center gap-2.5 px-8 py-6">
        {bullets.map((b, i) => (
          <div key={`${b}-${i}`} className="flex items-start gap-3">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-400" />
            <span className="text-sm font-medium leading-relaxed text-[var(--text-primary)]">
              {b}
            </span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }}
    >
      {/* Hidden file inputs */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleSlideImageUpload}
      />
      <input
        ref={bulkImagesInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={handleBulkImagesUpload}
      />

      {/* Top Header Bar (matches 08-ppt-demo.jpg) */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left: Back + Deck Title + Project Switcher */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              onBack();
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.pptBackToScenarios}</span>
          </button>

          <div className="relative flex min-w-0 items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-blue-400" />
            {isEditingTitle ? (
              <input
                type="text"
                autoFocus
                value={project.title}
                onChange={(e) =>
                  commitState(slides, settings, { ...project, title: e.target.value })
                }
                onBlur={() => setIsEditingTitle(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setIsEditingTitle(false);
                }}
                className="w-64 rounded-md border px-2 py-0.5 text-sm font-semibold outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-focus)",
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setIsEditingTitle(true)}
                className="truncate text-left text-sm font-bold tracking-tight text-[var(--text-primary)] hover:underline"
                title={t.pptRenameDeck}
              >
                {project.title}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowProjectSwitcher((v) => !v)}
              className="rounded-md border px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
              title={t.pptSwitchProject}
            >
              {t.pptProjectsBtn} ({Math.max(1, projects.length)})
            </button>

            {showProjectSwitcher && (
              <div
                className="absolute left-0 top-9 z-40 w-72 rounded-xl border p-2 shadow-2xl"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  borderColor: "var(--border-ctrl)",
                }}
              >
                <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t.pptRecentDecks}
                  </span>
                  <button
                    type="button"
                    onClick={handleCreateNewProject}
                    className="inline-flex items-center gap-1 rounded-md bg-blue-500/15 px-2 py-0.5 text-[11px] font-medium text-blue-400 hover:bg-blue-500/25"
                  >
                    <FilePlus2 className="h-3 w-3" />
                    {t.pptNewDeck}
                  </button>
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void handleSelectProject(p)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/5"
                      style={{
                        backgroundColor:
                          p.id === project.id ? "rgba(59,130,246,0.14)" : undefined,
                      }}
                    >
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {p.title}
                      </span>
                      <span className="ml-2 shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        {p.itemCount}p
                      </span>
                    </button>
                  ))}
                </div>
                {onSaveAsDocument && (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveAsDocument(
                        project.title,
                        buildPptMarkdown(project.title, slides, settings.voice || defaultVoice),
                      );
                      setShowProjectSwitcher(false);
                      showStatus("success", t.pptSavedAsDoc);
                    }}
                    className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    style={{
                      backgroundColor: "var(--bg-ctrl)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {t.pptSaveAsMarkdown}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Tech Dictionary Pill + Voice Picker + Synthesize Current Slide CTA */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Voice Picker (Edge + Local Clone + BYOK Cloud) */}
          <div className="w-48">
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
              selectedVoice={settings.voice || defaultVoice}
              onSelect={(v) => commitState(slides, { ...settings, voice: v })}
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

          {/* Speech Rate Selector */}
          <select
            value={settings.rate}
            onChange={(e) =>
              commitState(slides, { ...settings, rate: Number(e.target.value) || 1.0 })
            }
            className="rounded-lg border px-2 py-1.5 font-mono text-xs text-[var(--text-secondary)] outline-none"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
            title={t.pptSpeechRate}
          >
            {RATE_PRESETS.map((r) => (
              <option key={r} value={r}>
                {r.toFixed(2)}x
              </option>
            ))}
          </select>

          {/* Purple Tech & Programming Dictionary Status Pill */}
          <button
            type="button"
            onClick={() => setShowDictModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition"
            style={{
              backgroundColor: settings.techPackEnabled
                ? "rgba(139, 92, 246, 0.16)"
                : "var(--bg-ctrl)",
              borderColor: settings.techPackEnabled
                ? "rgba(167, 139, 250, 0.45)"
                : "var(--border-subtle)",
              color: settings.techPackEnabled ? "#c4b5fd" : "var(--text-muted)",
            }}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>
              {settings.techPackEnabled
                ? t.pptTechDictEnabled.replace("{count}", String(deckHits.totalOccurrences))
                : t.pptTechDictDisabled}
            </span>
          </button>

          {/* Synthesize Current Slide Primary Blue Button */}
          <button
            type="button"
            disabled={!activeSlide || synthesizingSlideId !== null || synthesizingAll}
            onClick={() => void handleSynthesizeCurrentSlide()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#3b82f6] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2563eb] disabled:opacity-50"
          >
            {synthesizingSlideId === activeSlide?.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{t.pptSynthesizeCurrent}</span>
          </button>
        </div>
      </header>

      {/* Optional Status Banner */}
      {statusBanner && (
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
          style={{
            backgroundColor:
              statusBanner.kind === "error"
                ? "rgba(244,63,94,0.12)"
                : statusBanner.kind === "success"
                  ? "rgba(16,185,129,0.12)"
                  : "rgba(59,130,246,0.12)",
            borderColor: "var(--border-subtle)",
            color:
              statusBanner.kind === "error"
                ? "#fda4af"
                : statusBanner.kind === "success"
                  ? "#6ee7b7"
                  : "#93c5fd",
          }}
        >
          <span className="truncate">{statusBanner.text}</span>
          <div className="flex shrink-0 items-center gap-2">
            {statusBanner.revealPath && inTauri && (
              <button
                type="button"
                onClick={() => void revealInFileManagerBridge(statusBanner.revealPath!)}
                className="inline-flex items-center gap-1 rounded border border-current/30 px-2 py-0.5 text-[11px] font-medium hover:bg-white/10"
              >
                <FolderOpen className="h-3 w-3" />
                {t.pptOpenFolder}
              </button>
            )}
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Column Presenter Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT SIDEBAR: Slide Thumbnails */}
        <aside
          className="flex w-64 shrink-0 flex-col border-r lg:w-72"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3.5 py-2.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {t.pptSlidesHeading} ({slides.length})
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => bulkImagesInputRef.current?.click()}
                className="rounded-md border p-1 text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
                title={t.pptImportImages}
              >
                <ImageIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="rounded-md border p-1 text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
                title={t.pptImportMarkdown}
              >
                <Upload className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleAddSlide}
                className="rounded-md border p-1 text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
                title={t.pptAddSlide}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {slides.map((slide, idx) => {
              const selected = activeSlide?.id === slide.id;
              const fresh = isSlideAudioFresh(slide);
              const clip = slideAudioMap[slide.id];
              const dur = clip
                ? clip.durationSecs
                : estimateSlideSeconds(slide.script, settings.rate);
              const isSynth = synthesizingSlideId === slide.id;

              return (
                <div
                  key={slide.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveSlideId(slide.id);
                    setIsEditingScript(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveSlideId(slide.id);
                    }
                  }}
                  className="group relative flex cursor-pointer items-center gap-2.5 rounded-xl border p-2 transition"
                  style={{
                    backgroundColor: selected
                      ? "rgba(59, 130, 246, 0.12)"
                      : "var(--bg-ctrl)",
                    borderColor: selected ? "#3b82f6" : "var(--border-subtle)",
                  }}
                >
                  {renderMiniThumb(slide)}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {formatSlideNumber(idx + 1)} {slide.title}
                      </span>
                      {isSynth ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
                      ) : fresh ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : null}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                      <span>{slide.fileName}</span>
                      <span>·</span>
                      <span>{formatDurationMmSs(dur)}</span>
                    </div>
                  </div>

                  {/* Hover actions */}
                  <div className="absolute right-1.5 top-1 hidden items-center gap-0.5 rounded-md border bg-[var(--bg-panel)] p-0.5 shadow-sm group-hover:flex" style={{ borderColor: "var(--border-subtle)" }}>
                    <button
                      type="button"
                      onClick={(e) => handleMoveSlide(slide.id, -1, e)}
                      disabled={idx === 0}
                      className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      title="Move up"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => handleMoveSlide(slide.id, 1, e)}
                      disabled={idx === slides.length - 1}
                      className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                      title="Move down"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                    {slides.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSlide(slide.id, e)}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-rose-400"
                        title="Delete"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* CENTER STAGE: Slide Preview (Top) + Narration Script with Purple Chips (Bottom) */}
        <main className="flex min-w-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
          {activeSlide && (
            <>
              {/* Slide Preview Card */}
              <section
                className="flex min-h-[250px] flex-1 flex-col overflow-hidden rounded-2xl border p-4"
                style={{
                  backgroundColor: isDark ? "#13161d" : "var(--bg-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[var(--text-muted)]">
                      {formatSlideNumber(activeSlide.index)} ·
                    </span>
                    <input
                      type="text"
                      value={activeSlide.title}
                      onChange={(e) => updateActiveSlide({ title: e.target.value })}
                      className="bg-transparent text-xs font-semibold text-[var(--text-secondary)] outline-none focus:text-[var(--text-primary)]"
                    />
                  </div>

                  {/* Visual Mode Switcher + Image Upload */}
                  <div className="flex items-center gap-1">
                    {(["diagram", "bullets", "metrics"] as PptSlideVisualKind[]).map(
                      (kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => updateActiveSlide({ visualKind: kind })}
                          className="rounded-md px-2 py-0.5 text-[10px] font-medium transition"
                          style={{
                            backgroundColor:
                              activeSlide.visualKind === kind
                                ? "rgba(59,130,246,0.18)"
                                : "transparent",
                            color:
                              activeSlide.visualKind === kind
                                ? "#60a5fa"
                                : "var(--text-muted)",
                          }}
                        >
                          {kind === "diagram"
                            ? t.pptVisualDiagram
                            : kind === "bullets"
                              ? t.pptVisualBullets
                              : t.pptVisualMetrics}
                        </button>
                      ),
                    )}
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      style={{
                        backgroundColor: "var(--bg-ctrl)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <ImageIcon className="h-3 w-3" />
                      <span>{t.pptUploadSlideImg}</span>
                    </button>
                  </div>
                </div>

                {renderSlideStage(activeSlide)}
              </section>

              {/* Narration Script Card with Purple Inline Pronunciation Chips */}
              <section
                className="flex shrink-0 flex-col rounded-2xl border p-4"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      {t.pptScriptHeading.replace(
                        "{num}",
                        formatSlideNumber(activeSlide.index),
                      )}
                    </h2>
                    {isSlideAudioFresh(activeSlide) ? (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-400">
                        SHA-256 ✓
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                        {t.pptPendingSynth}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void playSlideById(activeSlide.id, false)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
                      style={{
                        backgroundColor: "var(--bg-ctrl)",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      {playingSlideId === activeSlide.id ? (
                        <Pause className="h-3 w-3 text-blue-400" />
                      ) : (
                        <Play className="h-3 w-3 text-blue-400" />
                      )}
                      <span>
                        {playingSlideId === activeSlide.id ? t.pptPause : t.pptAuditionSlide}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsEditingScript((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition"
                      style={{
                        backgroundColor: isEditingScript
                          ? "rgba(59,130,246,0.16)"
                          : "var(--bg-ctrl)",
                        borderColor: isEditingScript
                          ? "rgba(59,130,246,0.45)"
                          : "var(--border-subtle)",
                        color: isEditingScript ? "#60a5fa" : "var(--text-secondary)",
                      }}
                    >
                      {isEditingScript ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>{t.pptDoneEditing}</span>
                        </>
                      ) : (
                        <>
                          <Edit3 className="h-3 w-3" />
                          <span>{t.pptEditScript}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {isEditingScript ? (
                  <textarea
                    autoFocus
                    rows={4}
                    value={activeSlide.script}
                    onChange={(e) => updateActiveSlide({ script: e.target.value })}
                    onBlur={() => setIsEditingScript(false)}
                    placeholder={t.pptScriptPlaceholder}
                    className="w-full resize-none rounded-xl border p-3 text-sm leading-relaxed text-[var(--text-primary)] outline-none"
                    style={{
                      backgroundColor: "var(--bg-ctrl)",
                      borderColor: "var(--border-focus)",
                    }}
                  />
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setIsEditingScript(true)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setIsEditingScript(true);
                    }}
                    className="min-h-[88px] cursor-text rounded-xl border border-transparent px-1 py-1 text-sm leading-7 text-[var(--text-primary)] transition hover:border-[var(--border-subtle)]"
                  >
                    {activeSlideTokens.length === 0 ? (
                      <span className="text-[var(--text-muted)]">
                        {t.pptScriptPlaceholder}
                      </span>
                    ) : (
                      activeSlideTokens.map((tok, idx) =>
                        tok.kind === "term" && tok.rule ? (
                          <button
                            key={`${tok.rule.id}-${idx}`}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handlePreviewTerm(tok.rule!);
                            }}
                            className="mx-0.5 inline-flex items-baseline gap-1 rounded-md border px-1.5 py-0.5 align-baseline text-[13px] font-medium transition hover:brightness-110"
                            style={{
                              backgroundColor: "rgba(139, 92, 246, 0.22)",
                              borderColor: "rgba(167, 139, 250, 0.45)",
                              color: isDark ? "#ddd6fe" : "#5b21b6",
                            }}
                            title={`${tok.text} → ${tok.rule.replacement}`}
                          >
                            <span>{tok.text}</span>
                            <span className="font-mono text-[11px] opacity-85">
                              [{tok.rule.replacement}]
                            </span>
                          </button>
                        ) : (
                          <span key={`txt-${idx}`}>{tok.text}</span>
                        ),
                      )
                    )}
                  </div>
                )}

                <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Info className="h-3.5 w-3.5 shrink-0 opacity-75" />
                  <span>{t.pptPronunciationSubtitleNote}</span>
                </div>
              </section>
            </>
          )}
        </main>

        {/* RIGHT SIDEBAR: Pronunciation Hits for Current Slide + Split Export Toggle */}
        <aside
          className="flex w-72 shrink-0 flex-col border-l"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-4 py-2.5"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {t.pptSlideHitsHeading}
            </span>
            <button
              type="button"
              onClick={() => setShowDictModal(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-violet-400 transition hover:bg-violet-500/15"
            >
              <Plus className="h-3 w-3" />
              <span>{t.pptAddTerm}</span>
            </button>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {activeSlideHits.length === 0 ? (
              <div
                className="rounded-xl border border-dashed p-4 text-center text-xs text-[var(--text-muted)]"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <BookOpen className="mx-auto mb-2 h-5 w-5 opacity-45" />
                <p>{t.pptNoSlideHits}</p>
                <button
                  type="button"
                  onClick={() => setShowDictModal(true)}
                  className="mt-2.5 rounded-lg bg-violet-500/15 px-3 py-1 text-[11px] font-medium text-violet-300 hover:bg-violet-500/25"
                >
                  {t.pptManageDict}
                </button>
              </div>
            ) : (
              activeSlideHits.map(({ rule, count }) => {
                const isPreviewing = previewingTermId === rule.id;
                const isEditing = editingRuleId === rule.id;
                return (
                  <div
                    key={rule.id}
                    className="rounded-xl border p-3 transition"
                    style={{
                      backgroundColor: "var(--bg-ctrl)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                            {rule.pattern}
                          </span>
                          {count > 1 && (
                            <span className="rounded bg-violet-500/15 px-1 font-mono text-[10px] text-violet-300">
                              ×{count}
                            </span>
                          )}
                        </div>
                        {isEditing ? (
                          <div className="mt-1.5 flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={editingRuleReplacement}
                              onChange={(e) => setEditingRuleReplacement(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleSaveRuleReplacement(rule);
                                if (e.key === "Escape") setEditingRuleId(null);
                              }}
                              className="w-full rounded border px-1.5 py-0.5 text-xs outline-none"
                              style={{
                                backgroundColor: "var(--bg-panel)",
                                borderColor: "var(--border-focus)",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveRuleReplacement(rule)}
                              className="rounded bg-blue-500 px-1.5 py-0.5 text-[10px] text-white"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingRuleId(rule.id);
                              setEditingRuleReplacement(rule.replacement);
                            }}
                            className="mt-0.5 flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-violet-300"
                            title={t.pptClickToEditPronunciation}
                          >
                            <span>→</span>
                            <span>{rule.replacement}</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handlePreviewTerm(rule)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition hover:border-violet-400/50 hover:bg-violet-500/15"
                        style={{
                          backgroundColor: "var(--bg-panel)",
                          borderColor: "var(--border-subtle)",
                        }}
                        title={t.pptAuditionTerm}
                      >
                        {isPreviewing ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                        ) : (
                          <Play className="ml-0.5 h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            {/* Quick Synthesize All Button */}
            <div className="pt-2">
              <button
                type="button"
                disabled={synthesizingAll || synthesizingSlideId !== null}
                onClick={() => void handleSynthesizeAll()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)] disabled:opacity-50"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {synthesizingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-blue-400" />
                )}
                <span>
                  {t.pptSynthesizeAll} ({slides.length} · {formatDurationMmSs(totalEstimatedSecs)})
                </span>
              </button>
            </div>
          </div>

          {/* Bottom Split Export Toggle (matches 08-ppt-demo.jpg bottom right) */}
          <div
            className="flex items-center justify-between gap-2 border-t px-4 py-3"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <span className="truncate text-xs text-[var(--text-secondary)]">
              {t.pptSplitExportLabel.replace("{range}", slideRangeLabel)}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.splitExportBySlide}
              onClick={() =>
                commitState(slides, {
                  ...settings,
                  splitExportBySlide: !settings.splitExportBySlide,
                })
              }
              className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition"
              style={{
                backgroundColor: settings.splitExportBySlide
                  ? "#3b82f6"
                  : "rgba(148,163,184,0.3)",
              }}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  settings.splitExportBySlide ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </aside>
      </div>

      {/* BOTTOM TIMELINE & EXPORT BAR (matches 08-ppt-demo.jpg) */}
      <footer
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Slide Timeline Strip */}
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => {
              if (playingAllDeck) {
                stopPlayback();
              } else if (slides[0]) {
                void playSlideById(activeSlide?.id || slides[0].id, true);
              }
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition hover:border-blue-400/50"
            style={{
              backgroundColor: playingAllDeck
                ? "rgba(59,130,246,0.18)"
                : "var(--bg-ctrl)",
              borderColor: playingAllDeck ? "#3b82f6" : "var(--border-subtle)",
            }}
            title={playingAllDeck ? t.pptPause : t.pptPlayDeck}
          >
            {playingAllDeck ? (
              <Pause className="h-4 w-4 text-blue-400" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 text-blue-400" />
            )}
          </button>

          {slides.map((slide, idx) => {
            const selected = activeSlide?.id === slide.id;
            const clip = slideAudioMap[slide.id];
            const dur = clip
              ? clip.durationSecs
              : estimateSlideSeconds(slide.script, settings.rate);
            const peaks = clip?.peaks || buildDeterministicPeaks(slide.id, 28);
            const isPlayingThis = playingSlideId === slide.id;

            return (
              <button
                key={slide.id}
                type="button"
                onClick={() => {
                  setActiveSlideId(slide.id);
                  if (clip) {
                    void playSlideById(slide.id, false);
                  }
                }}
                className="flex h-11 min-w-[136px] shrink-0 flex-col justify-between rounded-xl border px-2.5 py-1.5 text-left transition"
                style={{
                  backgroundColor: selected
                    ? "rgba(59, 130, 246, 0.14)"
                    : "var(--bg-ctrl)",
                  borderColor: selected ? "#3b82f6" : "var(--border-subtle)",
                }}
              >
                <div className="flex w-full items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[var(--text-primary)]">
                    Slide {formatSlideNumber(idx + 1)}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">
                    {formatDurationMmSs(dur)}
                  </span>
                </div>
                <div className="flex h-3.5 w-full items-end gap-[2px] overflow-hidden">
                  {peaks.slice(0, 26).map((p, pIdx) => {
                    const ratio = pIdx / 26;
                    const lit = isPlayingThis && ratio <= playbackProgress;
                    return (
                      <span
                        key={pIdx}
                        className="flex-1 rounded-full transition-colors"
                        style={{
                          height: `${Math.round(p * 100)}%`,
                          backgroundColor: lit
                            ? "#60a5fa"
                            : selected
                              ? "rgba(96,165,250,0.48)"
                              : clip
                                ? "rgba(148,163,184,0.35)"
                                : "rgba(148,163,184,0.16)",
                        }}
                      />
                    );
                  })}
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Export Buttons */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={exportingMode !== null || synthesizingAll}
            onClick={() => void handleExportFullMp3AndSrt()}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-focus)] disabled:opacity-50"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-ctrl)",
            }}
          >
            {exportingMode === "full" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            <span>{t.pptExportFullBtn}</span>
          </button>

          <button
            type="button"
            disabled={exportingMode !== null || synthesizingAll}
            onClick={() => void handleExportSplitSlides()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#3b82f6] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#2563eb] disabled:opacity-50"
          >
            {exportingMode === "split" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderDown className="h-3.5 w-3.5" />
            )}
            <span>
              {settings.splitExportBySlide
                ? t.pptExportSplitBtn.replace("{range}", slideRangeLabel)
                : t.pptExportFullBtn}
            </span>
          </button>
        </div>
      </footer>

      {/* Tech & Programming Pronunciation Dictionary Modal */}
      {showDictModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setShowDictModal(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{
              backgroundColor: "var(--bg-panel)",
              borderColor: "var(--border-ctrl)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                  <Languages className="h-4 w-4 text-violet-400" />
                  {t.pptDictModalTitle}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  {t.pptPronunciationSubtitleNote}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleToggleTechPack}
                  className="rounded-lg border px-2.5 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: settings.techPackEnabled
                      ? "rgba(139,92,246,0.18)"
                      : "var(--bg-ctrl)",
                    borderColor: settings.techPackEnabled
                      ? "rgba(167,139,250,0.45)"
                      : "var(--border-subtle)",
                    color: settings.techPackEnabled ? "#c4b5fd" : "var(--text-muted)",
                  }}
                >
                  {settings.techPackEnabled ? "ON" : "OFF"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDictModal(false)}
                  className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Add custom rule */}
            <form
              onSubmit={handleAddCustomTerm}
              className="flex flex-wrap items-center gap-2 border-b px-5 py-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <input
                type="text"
                value={newTermPattern}
                onChange={(e) => setNewTermPattern(e.target.value)}
                placeholder={t.pptTermPatternPlaceholder}
                className="min-w-[140px] flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              />
              <span className="text-xs text-[var(--text-muted)]">→</span>
              <input
                type="text"
                value={newTermReplacement}
                onChange={(e) => setNewTermReplacement(e.target.value)}
                placeholder={t.pptTermReplacementPlaceholder}
                className="min-w-[140px] flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              />
              <button
                type="submit"
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
              >
                + {t.pptAddTerm}
              </button>
            </form>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {settings.customRules.length > 0 && (
                <div>
                  <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t.pptCustomTermsSection} ({settings.customRules.length})
                  </h4>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {settings.customRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between rounded-xl border px-3 py-2"
                        style={{
                          backgroundColor: "var(--bg-ctrl)",
                          borderColor: "var(--border-subtle)",
                        }}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {rule.pattern}
                          </div>
                          <div className="truncate text-[11px] text-violet-300">
                            → {rule.replacement}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handlePreviewTerm(rule)}
                            className="rounded p-1 text-[var(--text-muted)] hover:text-violet-300"
                          >
                            <Play className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomRule(rule.id)}
                            className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t.pptBuiltinTermsSection} ({builtinRules.length})
                </h4>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {builtinRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between rounded-xl border px-3 py-2 transition"
                      style={{
                        backgroundColor: "var(--bg-ctrl)",
                        borderColor: rule.enabled
                          ? "rgba(139,92,246,0.28)"
                          : "var(--border-subtle)",
                        opacity: rule.enabled && settings.techPackEnabled ? 1 : 0.5,
                      }}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => handleToggleBuiltinTerm(rule.id)}
                          className="accent-violet-500"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {rule.pattern}
                          </div>
                          <div className="truncate text-[11px] text-violet-300">
                            → {rule.replacement}
                          </div>
                        </div>
                      </label>
                      <button
                        type="button"
                        onClick={() => void handlePreviewTerm(rule)}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-violet-300"
                        title={t.pptAuditionTerm}
                      >
                        <Play className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Markdown Bulk Slide Import Modal */}
      {showImportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setShowImportModal(false)}
        >
          <div
            className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{
              backgroundColor: "var(--bg-panel)",
              borderColor: "var(--border-ctrl)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {t.pptImportMarkdown}
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5">
              <p className="text-xs text-[var(--text-muted)]">
                {t.pptImportMarkdownHint}
              </p>
              <textarea
                rows={9}
                value={importDraft}
                onChange={(e) => setImportDraft(e.target.value)}
                placeholder={`## 01 架构概览\n本页介绍 Tauri 2.0 与 Vite 架构...\n---\n## 02 部署更新\n流量经过 Nginx 分发并由 kubectl 滚动发布。`}
                className="w-full rounded-xl border p-3 font-mono text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="rounded-lg border px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
                  style={{
                    backgroundColor: "var(--bg-ctrl)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  {t.pptCancel}
                </button>
                <button
                  type="button"
                  disabled={!importDraft.trim()}
                  onClick={handleImportMarkdownSlides}
                  className="rounded-lg bg-[#3b82f6] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2563eb] disabled:opacity-50"
                >
                  {t.pptConfirmImport}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
