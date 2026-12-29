import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CloudUpload,
  Code2,
  Copy,
  FileCode2,
  FileText,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  BLOG_EMBED_FRAMEWORKS,
  buildBlogEmbedCode,
  compileBlogSegmentsToSynthesisMarkdown,
  getStarterBlogPost,
  parseBlogMarkdown,
  type BlogEmbedFramework,
  type BlogSegment,
} from "../lib/blogAudioCleaner";
import {
  getS3StorageConfigBridge,
  isS3StorageReady,
  uploadWebBundleToS3Bridge,
} from "../lib/s3StorageBridge";
import {
  getScenarioProject,
  listScenarioProjects,
  saveScenarioProject,
  type ScenarioProject,
  type ScenarioProjectSummary,
} from "../lib/scenariosBridge";
import {
  exportWebBundleBridge,
  getBundledPlayerJs,
  pickMarkdownFilesBridge,
  revealInFileManagerBridge,
  slugifyTitle,
  synthesizeDocumentBridge,
} from "../lib/ttsBridge";
import type {
  Cue,
  S3StorageConfig,
  S3UploadBundleResult,
  SynthesisResponse,
  VoiceInfo,
} from "../lib/types";
import type { VoiceAliasMap } from "../lib/voiceAliases";
import { VoicePickerDropdown } from "./VoicePickerDropdown";

export interface BlogAudioStudioProps {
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
  onOpenStorageSettings?: () => void;
  defaultVoice: string;
  defaultRate: string;
  defaultPitch: string;
  defaultExportDir?: string;
  initialProjectId?: string;
  onBack: () => void;
  onSaveAsDocument?: (title: string, markdown: string) => void;
}

const PLAYBACK_SPEEDS = [0.8, 1.0, 1.25, 1.5, 2.0];

function fmtMmSs(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function base64ToBlobUrl(base64: string, mime = "audio/mpeg"): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

/** Deterministic decorative waveform bars before real audio is decoded */
function buildFallbackWaveform(count: number, seed: number): number[] {
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = Math.sin((i + 1) * 0.45 + seed) * 0.5 + 0.5;
    const y = Math.cos((i + 1) * 0.19 + seed * 0.7) * 0.5 + 0.5;
    const env = Math.sin((i / Math.max(1, count - 1)) * Math.PI);
    bars.push(Math.max(0.14, Math.min(0.96, (x * 0.55 + y * 0.45) * (0.45 + 0.55 * env))));
  }
  return bars;
}

async function decodePeaksFromBase64(base64: string, count = 64): Promise<number[]> {
  try {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return buildFallbackWaveform(count, 1);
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
        for (let j = start; j < end; j += Math.max(1, Math.floor(step / 64))) {
          const v = Math.abs(ch[j]);
          if (v > peak) peak = v;
        }
        peaks.push(peak);
        if (peak > maxVal) maxVal = peak;
      }
      return peaks.map((p) => Math.max(0.12, Math.min(1, p / maxVal)));
    } finally {
      void ctx.close();
    }
  } catch {
    return buildFallbackWaveform(count, 3);
  }
}

export const BlogAudioStudio: React.FC<BlogAudioStudioProps> = ({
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
  onOpenStorageSettings,
  defaultVoice,
  defaultRate,
  defaultPitch,
  defaultExportDir,
  initialProjectId,
  onBack,
  onSaveAsDocument,
}) => {
  const starter = useMemo(() => getStarterBlogPost(locale), [locale]);

  const [projectId, setProjectId] = useState<string>(
    initialProjectId || `blog-${Date.now()}`,
  );
  const [createdAtMs, setCreatedAtMs] = useState<number>(() => Date.now());
  const [fileName, setFileName] = useState<string>(starter.fileName);
  const [rawMarkdown, setRawMarkdown] = useState<string>(starter.markdown);
  const [skippedOverrides, setSkippedOverrides] = useState<Record<string, boolean>>({});
  const [voice, setVoice] = useState<string>(defaultVoice);
  const [rate] = useState<string>(defaultRate);
  const [pitch] = useState<string>(defaultPitch);

  const [leftMode, setLeftMode] = useState<"cleaned" | "raw">("cleaned");
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSegText, setEditingSegText] = useState<string>("");

  const [savedProjects, setSavedProjects] = useState<ScenarioProjectSummary[]>([]);
  const [showProjectMenu, setShowProjectMenu] = useState(false);

  // Synthesis & audio playback state
  const [synthesis, setSynthesis] = useState<SynthesisResponse | null>(null);
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState<string | null>(null);
  const [synthFingerprint, setSynthFingerprint] = useState<string>("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [waveformBars, setWaveformBars] = useState<number[]>(() =>
    buildFallbackWaveform(64, 2),
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [volume, setVolume] = useState(0.88);
  const [muted, setMuted] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Embed & R2 publish state
  const [embedFramework, setEmbedFramework] = useState<BlogEmbedFramework>("html");
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [s3Config, setS3Config] = useState<S3StorageConfig | null>(null);
  const [uploadingR2, setUploadingR2] = useState(false);
  const [lastR2Upload, setLastR2Upload] = useState<S3UploadBundleResult | null>(null);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    path?: string;
    tone?: "ok" | "error";
  } | null>(null);

  const showToast = useCallback(
    (message: string, tone: "ok" | "error" = "ok", path?: string) => {
      setToast({ message, tone, path });
      window.setTimeout(() => {
        setToast((cur) => (cur?.message === message ? null : cur));
      }, 3600);
    },
    [],
  );

  const parsed = useMemo(
    () =>
      parseBlogMarkdown(
        rawMarkdown,
        skippedOverrides,
        fileName.replace(/\.mdx?$/i, "") || starter.title,
      ),
    [rawMarkdown, skippedOverrides, fileName, starter.title],
  );

  const compiledMarkdown = useMemo(
    () => compileBlogSegmentsToSynthesisMarkdown(parsed.segments, voice),
    [parsed.segments, voice],
  );

  const currentFingerprint = useMemo(
    () => `${voice}|${rate}|${pitch}|${compiledMarkdown}`,
    [voice, rate, pitch, compiledMarkdown],
  );

  const isStale = Boolean(synthesis && synthFingerprint !== currentFingerprint);

  // Refresh S3 config & saved projects on mount
  useEffect(() => {
    void (async () => {
      try {
        const list = await listScenarioProjects("blog-audio");
        setSavedProjects(list);
      } catch {
        // ignore
      }
      if (inTauri) {
        try {
          const cfg = await getS3StorageConfigBridge();
          setS3Config(cfg);
        } catch {
          // ignore
        }
      }
    })();
  }, [inTauri]);

  // Load initial project if provided
  useEffect(() => {
    if (!initialProjectId) return;
    void (async () => {
      try {
        const proj = await getScenarioProject("blog-audio", initialProjectId);
        if (!proj) return;
        setProjectId(proj.id);
        setCreatedAtMs(proj.createdAtMs || Date.now());
        const meta = proj.items[0]?.metadata ?? {};
        if (typeof meta.rawMarkdown === "string" && meta.rawMarkdown.trim()) {
          setRawMarkdown(meta.rawMarkdown);
        }
        if (typeof meta.fileName === "string" && meta.fileName.trim()) {
          setFileName(meta.fileName);
        }
        if (meta.skippedOverrides && typeof meta.skippedOverrides === "object") {
          setSkippedOverrides(meta.skippedOverrides as Record<string, boolean>);
        }
        if (proj.voiceCast[0]?.voice) {
          setVoice(proj.voiceCast[0].voice);
        }
        if (meta.lastR2Upload && typeof meta.lastR2Upload === "object") {
          setLastR2Upload(meta.lastR2Upload as S3UploadBundleResult);
        }
      } catch {
        // ignore
      }
    })();
  }, [initialProjectId]);

  // Clean up object URL on unmount / change
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // Sync audio playback speed & volume
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackSpeed;
    el.volume = muted ? 0 : volume;
  }, [playbackSpeed, volume, muted, audioUrl]);

  const persistProject = useCallback(
    async (overrideR2?: S3UploadBundleResult | null) => {
      const now = Date.now();
      const proj: ScenarioProject = {
        id: projectId,
        kind: "blog-audio",
        title: parsed.title,
        createdAtMs,
        updatedAtMs: now,
        voiceCast: [
          {
            id: "narrator",
            name: "Narrator",
            voice,
            rate,
            pitch,
            color: "#3b82f6",
          },
        ],
        items: [
          {
            id: "blog-source",
            roleId: "narrator",
            label: fileName,
            text: compiledMarkdown,
            pauseBeforeMs: 0,
            voice,
            rate,
            pitch,
            metadata: {
              rawMarkdown,
              fileName,
              skippedOverrides,
              lastR2Upload: overrideR2 !== undefined ? overrideR2 : lastR2Upload,
            },
          },
        ],
        rules: {
          autoDialogueVoices: false,
        },
        exportProfile: `blog-audio:${embedFramework}`,
      };
      try {
        await saveScenarioProject(proj);
        const list = await listScenarioProjects("blog-audio");
        setSavedProjects(list);
      } catch {
        // ignore save errors
      }
    },
    [
      projectId,
      parsed.title,
      createdAtMs,
      voice,
      rate,
      pitch,
      fileName,
      compiledMarkdown,
      rawMarkdown,
      skippedOverrides,
      lastR2Upload,
      embedFramework,
    ],
  );

  // Auto-save debounced when source changes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void persistProject();
    }, 900);
    return () => window.clearTimeout(timer);
  }, [rawMarkdown, skippedOverrides, voice, fileName, persistProject]);

  const runSynthesize = useCallback(async (): Promise<SynthesisResponse | null> => {
    if (!compiledMarkdown.trim()) {
      setSynthError(t.blogAudioNoSpokenContent);
      return null;
    }
    setSynthesizing(true);
    setSynthError(null);
    try {
      const result = await synthesizeDocumentBridge({
        title: parsed.title,
        markdown: compiledMarkdown,
        defaultVoice: voice,
        defaultRate: rate,
        defaultPitch: pitch,
        docId: `scenario-blog-${projectId}`,
      });
      setSynthesis(result);
      setSynthFingerprint(currentFingerprint);
      setDuration(result.summary.durationSecs || 0);
      setCurrentTime(0);
      setIsPlaying(false);

      if (result.audioBase64) {
        const nextUrl = base64ToBlobUrl(result.audioBase64);
        setAudioUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
        const peaks = await decodePeaksFromBase64(result.audioBase64, 64);
        setWaveformBars(peaks);
      }
      void persistProject();
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSynthError(msg);
      showToast(msg, "error");
      return null;
    } finally {
      setSynthesizing(false);
    }
  }, [
    compiledMarkdown,
    parsed.title,
    voice,
    rate,
    pitch,
    projectId,
    currentFingerprint,
    persistProject,
    showToast,
    t.blogAudioNoSpokenContent,
  ]);

  const cues: Cue[] = synthesis?.summary.cues ?? [];

  const activeCueIndex = useMemo(() => {
    if (cues.length === 0) return -1;
    for (let i = 0; i < cues.length; i++) {
      if (currentTime >= cues[i].start && currentTime < cues[i].end) {
        return i;
      }
    }
    if (currentTime > 0 && currentTime >= cues[cues.length - 1].start) {
      return cues.length - 1;
    }
    return -1;
  }, [cues, currentTime]);

  const handleTogglePlay = async () => {
    if (!synthesis || !audioUrl || isStale) {
      const res = await runSynthesize();
      if (!res) return;
      window.setTimeout(() => {
        const el = audioRef.current;
        if (el) {
          void el.play().then(() => setIsPlaying(true)).catch(() => {});
        }
      }, 120);
      return;
    }
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (timeSec: number) => {
    const el = audioRef.current;
    const clamped = Math.max(0, Math.min(duration || 0, timeSec));
    if (el) {
      el.currentTime = clamped;
    }
    setCurrentTime(clamped);
  };

  const handleJumpCue = (delta: -1 | 1) => {
    if (cues.length === 0) return;
    const base = activeCueIndex >= 0 ? activeCueIndex : 0;
    const nextIdx = Math.max(0, Math.min(cues.length - 1, base + delta));
    handleSeek(cues[nextIdx].start);
  };

  const handleClickCue = (cue: Cue) => {
    handleSeek(cue.start);
    const el = audioRef.current;
    if (el && el.paused) {
      void el.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleImportMarkdown = async () => {
    try {
      const files = await pickMarkdownFilesBridge();
      if (!files || files.length === 0) return;
      const picked = files[0];
      const nextFileName = picked.title
        ? `${picked.title.replace(/\.mdx?$/i, "")}.md`
        : "post.md";
      setFileName(nextFileName);
      setRawMarkdown(picked.content);
      setSkippedOverrides({});
      setSynthesis(null);
      setLastR2Upload(null);
      setLeftMode("cleaned");
      showToast(`${t.blogAudioImported}: ${nextFileName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleToggleSkipSegment = (seg: BlogSegment) => {
    setSkippedOverrides((prev) => ({
      ...prev,
      [seg.id]: !seg.skipped,
    }));
  };

  const handleStartEditSegment = (seg: BlogSegment) => {
    setEditingSegId(seg.id);
    setEditingSegText(seg.raw);
  };

  const handleCommitEditSegment = (seg: BlogSegment) => {
    const lines = rawMarkdown.replace(/\r\n/g, "\n").split("\n");
    const before = lines.slice(0, seg.startLine - 1);
    const after = lines.slice(seg.endLine);
    const nextRaw = [...before, ...editingSegText.replace(/\r\n/g, "\n").split("\n"), ...after].join("\n");
    setRawMarkdown(nextRaw);
    setEditingSegId(null);
    setEditingSegText("");
  };

  const handleLoadProject = async (summary: ScenarioProjectSummary) => {
    setShowProjectMenu(false);
    const proj = await getScenarioProject("blog-audio", summary.id);
    if (!proj) return;
    setProjectId(proj.id);
    setCreatedAtMs(proj.createdAtMs || Date.now());
    const meta = proj.items[0]?.metadata ?? {};
    setRawMarkdown(typeof meta.rawMarkdown === "string" ? meta.rawMarkdown : proj.items[0]?.text ?? "");
    setFileName(typeof meta.fileName === "string" ? meta.fileName : "post.md");
    setSkippedOverrides(
      meta.skippedOverrides && typeof meta.skippedOverrides === "object"
        ? (meta.skippedOverrides as Record<string, boolean>)
        : {},
    );
    if (proj.voiceCast[0]?.voice) setVoice(proj.voiceCast[0].voice);
    setLastR2Upload(
      meta.lastR2Upload && typeof meta.lastR2Upload === "object"
        ? (meta.lastR2Upload as S3UploadBundleResult)
        : null,
    );
    setSynthesis(null);
    setAudioUrl(null);
  };

  const handleNewProject = () => {
    setShowProjectMenu(false);
    const nextId = `blog-${Date.now()}`;
    setProjectId(nextId);
    setCreatedAtMs(Date.now());
    setFileName(starter.fileName);
    setRawMarkdown(starter.markdown);
    setSkippedOverrides({});
    setSynthesis(null);
    setAudioUrl(null);
    setLastR2Upload(null);
  };

  const slug = useMemo(() => slugifyTitle(parsed.title), [parsed.title]);
  const s3Ready = isS3StorageReady(s3Config);

  const embedUrls = useMemo(() => {
    if (lastR2Upload) {
      return {
        mp3Url: lastR2Upload.mp3Url,
        cuesUrl: lastR2Upload.cuesUrl,
        playerJsUrl:
          lastR2Upload.playerJsUrl ||
          `${lastR2Upload.publicDirUrl.replace(/\/+$/, "")}/voxfoundry-player.js`,
      };
    }
    const base =
      s3Config?.publicBaseUrl?.trim().replace(/\/+$/, "") ||
      "https://cdn.r2.dev";
    return {
      mp3Url: `${base}/${slug}.mp3`,
      cuesUrl: `${base}/${slug}.cues.json`,
      playerJsUrl: `${base}/voxfoundry-player.js`,
    };
  }, [lastR2Upload, s3Config?.publicBaseUrl, slug]);

  const embedCode = useMemo(
    () =>
      buildBlogEmbedCode(embedFramework, {
        title: parsed.title,
        mp3Url: embedUrls.mp3Url,
        cuesUrl: embedUrls.cuesUrl,
        playerJsUrl: embedUrls.playerJsUrl,
        theme: isDark ? "dark" : "light",
      }),
    [embedFramework, parsed.title, embedUrls, isDark],
  );

  const handleCopyEmbed = async (customSnippet?: string) => {
    try {
      await navigator.clipboard.writeText(customSnippet ?? embedCode);
      setCopiedEmbed(true);
      showToast(t.blogAudioCopiedEmbed);
      window.setTimeout(() => setCopiedEmbed(false), 2000);
    } catch {
      showToast("Clipboard unavailable", "error");
    }
  };

  const handleExportZeroCdnBundle = async () => {
    let activeSynth = synthesis;
    if (!activeSynth || isStale) {
      activeSynth = await runSynthesize();
    }
    if (!activeSynth) return;
    setExportingBundle(true);
    try {
      const res = await exportWebBundleBridge({
        title: parsed.title,
        audioBase64: activeSynth.audioBase64,
        srt: activeSynth.summary.srt,
        vtt: activeSynth.summary.vtt,
        cuesJson: activeSynth.summary.cuesJson,
        theme: isDark ? "dark" : "light",
        defaultExportDir,
      });
      if (res) {
        showToast(
          `${t.blogAudioBundleExported} (${res.files.length})`,
          "ok",
          res.exportedDir,
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setExportingBundle(false);
    }
  };

  const handlePublishToR2 = async () => {
    if (!inTauri) {
      showToast(t.blogAudioDesktopOnlyR2, "error");
      return;
    }
    // Re-read latest S3 config in case user just configured it in Settings
    const latestCfg = await getS3StorageConfigBridge();
    setS3Config(latestCfg);
    if (!isS3StorageReady(latestCfg)) {
      onOpenStorageSettings?.();
      showToast(t.blogAudioConfigureR2First, "error");
      return;
    }

    let activeSynth = synthesis;
    if (!activeSynth || isStale) {
      activeSynth = await runSynthesize();
    }
    if (!activeSynth) return;

    setUploadingR2(true);
    try {
      const res = await uploadWebBundleToS3Bridge({
        baseName: slug,
        audioBase64: activeSynth.audioBase64,
        cuesJson: activeSynth.summary.cuesJson,
        playerJs: getBundledPlayerJs(),
      });
      setLastR2Upload(res);
      void persistProject(res);
      const snippet = buildBlogEmbedCode(embedFramework, {
        title: parsed.title,
        mp3Url: res.mp3Url,
        cuesUrl: res.cuesUrl,
        playerJsUrl:
          res.playerJsUrl ||
          `${res.publicDirUrl.replace(/\/+$/, "")}/voxfoundry-player.js`,
        theme: isDark ? "dark" : "light",
      });
      await handleCopyEmbed(snippet);
      showToast(t.blogAudioPublishedR2);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setUploadingR2(false);
    }
  };

  const skippedSummaryParts = useMemo(() => {
    const parts: string[] = [];
    if (parsed.stats.hasFrontmatter) parts.push("Frontmatter");
    if (parsed.stats.codeBlockCount > 0) {
      parts.push(
        t.blogAudioSkippedCodeCount.replace(
          "{n}",
          String(parsed.stats.codeBlockCount),
        ),
      );
    }
    if (parsed.stats.imageCount > 0) {
      parts.push(
        t.blogAudioSkippedImageCount.replace(
          "{n}",
          String(parsed.stats.imageCount),
        ),
      );
    }
    if (parsed.stats.otherSkippedCount > 0) {
      parts.push(
        t.blogAudioSkippedOtherCount.replace(
          "{n}",
          String(parsed.stats.otherSkippedCount),
        ),
      );
    }
    return parts;
  }, [parsed.stats, t]);

  const effectiveDuration = duration || parsed.stats.estimatedDurationSec;
  const progressRatio =
    effectiveDuration > 0 ? Math.min(1, currentTime / effectiveDuration) : 0;

  // Map spoken segments to cues for live highlight preview
  const spokenSegments = useMemo(
    () => parsed.segments.filter((s) => !s.skipped && s.spokenText.trim()),
    [parsed.segments],
  );

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: "var(--bg-canvas)",
        color: "var(--text-primary)",
      }}
    >
      {/* Hidden audio element for real playback */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) {
              setDuration(e.currentTarget.duration);
            }
          }}
          onEnded={() => setIsPlaying(false)}
        />
      )}

      {/* Top Header Bar — matches 04-blog-audio.jpg */}
      <header
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left: Back + Title + Project Menu */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.scenarioCenterTitle}</span>
          </button>

          <div className="relative flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-500/15 text-blue-400">
              <FileText className="h-3.5 w-3.5" />
            </span>
            <button
              type="button"
              onClick={() => setShowProjectMenu((v) => !v)}
              className="truncate text-left text-sm font-semibold tracking-tight hover:text-blue-400"
              title={parsed.title}
            >
              {t.blogAudioHeaderPrefix} · {parsed.title}
            </button>

            {showProjectMenu && (
              <div
                className="absolute left-0 top-full z-40 mt-2 w-72 rounded-xl border p-2 shadow-xl"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  borderColor: "var(--border-ctrl)",
                }}
              >
                <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t.scenarioRecentProjects}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleImportMarkdown()}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-blue-400 hover:bg-blue-500/10"
                    >
                      <Upload className="h-3 w-3" />
                      .md
                    </button>
                    <button
                      type="button"
                      onClick={handleNewProject}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-emerald-400 hover:bg-emerald-500/10"
                    >
                      <Plus className="h-3 w-3" />
                      {t.blogAudioNewPost}
                    </button>
                  </div>
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {savedProjects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void handleLoadProject(p)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-white/5"
                      style={{
                        backgroundColor:
                          p.id === projectId ? "var(--bg-ctrl)" : undefined,
                      }}
                    >
                      <span className="truncate font-medium">{p.title}</span>
                      {p.id === projectId && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                      )}
                    </button>
                  ))}
                  {savedProjects.length === 0 && (
                    <div className="px-2.5 py-3 text-center text-xs text-[var(--text-muted)]">
                      {fileName}
                    </div>
                  )}
                </div>
                {onSaveAsDocument && (
                  <div
                    className="mt-2 border-t pt-2"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowProjectMenu(false);
                        onSaveAsDocument(parsed.title, compiledMarkdown);
                      }}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-white/5"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{t.blogAudioSaveAsDoc}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Smart Skip Summary Pill + Voice Picker + Primary R2 CTA */}
        <div className="flex flex-wrap items-center gap-2">
          {skippedSummaryParts.length > 0 && (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-400">
              <Sparkles className="h-3 w-3 shrink-0" />
              <span>
                {t.blogAudioSmartSkippedPrefix} {skippedSummaryParts.join(" · ")}
              </span>
            </div>
          )}

          <div className="w-48">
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

          <button
            type="button"
            onClick={() => void runSynthesize()}
            disabled={synthesizing}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition hover:border-blue-400/50 disabled:opacity-50"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: isStale ? "#f59e0b" : "var(--border-subtle)",
              color: isStale ? "#fbbf24" : "var(--text-primary)",
            }}
            title={t.blogAudioSynthesizeBtn}
          >
            {synthesizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-blue-400" />
            )}
            <span>
              {synthesizing
                ? t.synthesizing
                : synthesis
                  ? isStale
                    ? t.blogAudioResynthesizeDirty
                    : t.blogAudioSynthesizedReady
                  : t.blogAudioSynthesizeBtn}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handlePublishToR2()}
            disabled={uploadingR2 || synthesizing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-400 disabled:opacity-50"
          >
            {uploadingR2 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudUpload className="h-3.5 w-3.5" />
            )}
            <span>{t.blogAudioUploadAndCopyBtn}</span>
          </button>

          {onOpenStorageSettings && (
            <button
              type="button"
              onClick={onOpenStorageSettings}
              className="rounded-lg border p-1.5 text-[var(--text-muted)] transition hover:border-[var(--border-focus)] hover:text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-ctrl)",
                borderColor: "var(--border-subtle)",
              }}
              title={t.blogAudioR2SettingsTip}
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace: Left Cleaned Markdown | Right Live Embed Preview + Embed Code */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-4 lg:grid-cols-2">
        {/* LEFT PANEL: Markdown 原文 · 智能清洗 */}
        <section
          className="flex min-h-0 flex-col overflow-hidden rounded-2xl border"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {/* Left Panel Header */}
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {t.blogAudioLeftTitle}
              </h2>
              <span
                className="rounded-md border px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                {fileName}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleImportMarkdown()}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-[var(--text-secondary)] transition hover:border-[var(--border-focus)]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <FolderOpen className="h-3 w-3" />
                <span>{t.blogAudioImportMd}</span>
              </button>

              <div
                className="inline-flex rounded-lg border p-0.5 text-[11px]"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setLeftMode("cleaned")}
                  className="rounded-md px-2 py-0.5 font-medium transition"
                  style={{
                    backgroundColor:
                      leftMode === "cleaned" ? "var(--bg-panel)" : "transparent",
                    color:
                      leftMode === "cleaned"
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                >
                  {t.blogAudioViewCleaned}
                </button>
                <button
                  type="button"
                  onClick={() => setLeftMode("raw")}
                  className="rounded-md px-2 py-0.5 font-medium transition"
                  style={{
                    backgroundColor:
                      leftMode === "raw" ? "var(--bg-panel)" : "transparent",
                    color:
                      leftMode === "raw"
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                >
                  {t.blogAudioViewRaw}
                </button>
              </div>
            </div>
          </div>

          {/* Left Panel Body */}
          {leftMode === "raw" ? (
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <textarea
                value={rawMarkdown}
                onChange={(e) => setRawMarkdown(e.target.value)}
                spellCheck={false}
                placeholder={t.blogAudioRawPlaceholder}
                className="h-full w-full flex-1 resize-none rounded-xl border p-3.5 font-mono text-xs leading-relaxed outline-none focus:border-blue-500/60"
                style={{
                  backgroundColor: "var(--bg-canvas)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }}
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>
                  {t.blogAudioSpokenSummary
                    .replace("{blocks}", String(parsed.stats.spokenSegmentCount))
                    .replace("{chars}", String(parsed.stats.spokenCharCount))}
                </span>
                <span>{t.blogAudioFilteredHint}</span>
              </div>

              {parsed.segments.map((seg) => {
                const isNonSpokenKind =
                  seg.kind === "frontmatter" ||
                  seg.kind === "code" ||
                  seg.kind === "image" ||
                  seg.kind === "html-skip";

                if (seg.skipped || isNonSpokenKind) {
                  return (
                    <div
                      key={seg.id}
                      className="group relative rounded-xl border border-dashed px-4 py-3 transition"
                      style={{
                        borderColor: seg.skipped
                          ? "var(--border-ctrl)"
                          : "rgba(59,130,246,0.45)",
                        backgroundColor: seg.skipped
                          ? isDark
                            ? "rgba(255,255,255,0.025)"
                            : "rgba(0,0,0,0.025)"
                          : "rgba(59,130,246,0.06)",
                      }}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          {seg.kind === "code" && (
                            <>
                              <Code2 className="h-3 w-3" />
                              <span>{seg.codeLang || "code"}</span>
                            </>
                          )}
                          {seg.kind === "frontmatter" && (
                            <>
                              <FileCode2 className="h-3 w-3" />
                              <span>Frontmatter</span>
                            </>
                          )}
                          {seg.kind === "image" && (
                            <>
                              <ImageIcon className="h-3 w-3" />
                              <span>{seg.imageAlt || "Image"}</span>
                            </>
                          )}
                          {seg.kind === "html-skip" && <span>Markup / HR</span>}
                          {!isNonSpokenKind && <span>{seg.kind}</span>}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleToggleSkipSegment(seg)}
                          className="rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition hover:border-blue-400/50"
                          style={{
                            backgroundColor: seg.skipped
                              ? "var(--bg-ctrl)"
                              : "rgba(59,130,246,0.16)",
                            borderColor: seg.skipped
                              ? "var(--border-subtle)"
                              : "rgba(59,130,246,0.4)",
                            color: seg.skipped
                              ? "var(--text-muted)"
                              : "#60a5fa",
                          }}
                          title={t.blogAudioToggleSkipTip}
                        >
                          {seg.skipped
                            ? t.blogAudioAutoSkippedBadge
                            : t.blogAudioReadAloudBadge}
                        </button>
                      </div>

                      <pre className="max-h-36 overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--text-muted)]">
                        {seg.raw}
                      </pre>
                    </div>
                  );
                }

                // Spoken Heading or Paragraph
                const isEditing = editingSegId === seg.id;
                return (
                  <div
                    key={seg.id}
                    className="group relative rounded-xl border border-transparent px-3 py-2 transition hover:border-[var(--border-subtle)] hover:bg-white/[0.02]"
                  >
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          value={editingSegText}
                          onChange={(e) => setEditingSegText(e.target.value)}
                          rows={Math.max(2, editingSegText.split("\n").length + 1)}
                          className="w-full rounded-lg border p-2.5 text-sm leading-relaxed outline-none focus:border-blue-500"
                          style={{
                            backgroundColor: "var(--bg-canvas)",
                            borderColor: "var(--border-ctrl)",
                            color: "var(--text-primary)",
                          }}
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingSegId(null)}
                            className="rounded-md px-2.5 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            {t.dismiss}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCommitEditSegment(seg)}
                            className="rounded-md bg-blue-500 px-3 py-1 text-xs font-medium text-white hover:bg-blue-400"
                          >
                            {t.voiceAliasSave}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <div
                          onClick={() => handleStartEditSegment(seg)}
                          className={`min-w-0 flex-1 cursor-text ${
                            seg.kind === "heading"
                              ? "text-base font-bold text-[var(--text-primary)]"
                              : "text-sm leading-7 text-[var(--text-secondary)]"
                          }`}
                        >
                          {seg.spokenText}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleSkipSegment(seg)}
                          className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] text-[var(--text-muted)] opacity-0 transition hover:border-amber-400/50 hover:text-amber-300 group-hover:opacity-100"
                          style={{
                            backgroundColor: "var(--bg-ctrl)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          {t.blogAudioSkipBlockBtn}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT PANEL: Top Live Embed Preview + Bottom One-Click Embed Code */}
        <section className="flex min-h-0 flex-col gap-4 overflow-hidden">
          {/* Top Card: 文章实时预览 · Live Embed Preview */}
          <div
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border"
            style={{
              backgroundColor: "var(--bg-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div
              className="flex shrink-0 items-center justify-between border-b px-4 py-3"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {t.blogAudioRightPreviewTitle}
              </h2>
              {synthesis && (
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-400">
                  {t.blogAudioCacheStatus
                    .replace("{hits}", String(synthesis.summary.cacheHits))
                    .replace(
                      "{total}",
                      String(
                        synthesis.summary.cacheHits +
                          synthesis.summary.synthesizedCount,
                      ),
                    )}
                </span>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Blog Article Headline */}
              <h1 className="text-2xl font-bold leading-snug tracking-tight text-[var(--text-primary)]">
                {parsed.title}
              </h1>

              {/* Embedded <voxfoundry-player> Live Preview Bar */}
              <div
                className="flex items-center gap-3.5 rounded-2xl border px-4 py-3 shadow-sm"
                style={{
                  backgroundColor: isDark ? "#1a1f29" : "#f4f6fa",
                  borderColor: "var(--border-ctrl)",
                }}
              >
                <button
                  type="button"
                  onClick={() => void handleTogglePlay()}
                  disabled={synthesizing}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-md shadow-blue-500/25 transition hover:bg-blue-400 disabled:opacity-60"
                  title={t.playPauseHint}
                >
                  {synthesizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  )}
                </button>

                <div className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Headphones className="h-3.5 w-3.5 text-blue-400" />
                  <span>{t.blogAudioListenFull}</span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono text-[var(--text-primary)]">
                    {fmtMmSs(effectiveDuration)}
                  </span>
                  <span className="hidden text-[var(--text-muted)] sm:inline">
                    · {t.blogAudioSentenceSync}
                  </span>
                </div>

                {/* Clickable inline waveform */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Audio progress"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(effectiveDuration)}
                  aria-valuenow={Math.round(currentTime)}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(
                      0,
                      Math.min(1, (e.clientX - rect.left) / rect.width),
                    );
                    handleSeek(ratio * effectiveDuration);
                  }}
                  className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-[2px] px-1"
                >
                  {waveformBars.slice(0, 44).map((amp, idx, arr) => {
                    const barRatio = idx / arr.length;
                    const played = barRatio <= progressRatio;
                    return (
                      <span
                        key={idx}
                        className="flex-1 rounded-full transition-colors"
                        style={{
                          height: `${Math.max(18, Math.round(amp * 100))}%`,
                          backgroundColor: played
                            ? "#3b82f6"
                            : isDark
                              ? "rgba(148,163,184,0.35)"
                              : "rgba(100,116,139,0.35)",
                        }}
                      />
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {muted ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </div>

              {synthError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  {synthError}
                </div>
              )}

              {/* Article Body with Live Sentence-Level Highlighting */}
              <div className="space-y-4 text-[15px] leading-8 text-[var(--text-secondary)]">
                {cues.length > 0 ? (
                  <p className="leading-8">
                    {cues.map((cue, idx) => {
                      const active = idx === activeCueIndex;
                      return (
                        <span
                          key={`${cue.start}-${idx}`}
                          onClick={() => handleClickCue(cue)}
                          className={`cursor-pointer rounded px-1 py-0.5 transition ${
                            active
                              ? "bg-blue-500/25 font-medium text-blue-200 ring-1 ring-blue-400/40"
                              : "hover:bg-white/5"
                          }`}
                        >
                          {cue.text}{" "}
                        </span>
                      );
                    })}
                  </p>
                ) : (
                  spokenSegments.map((seg, idx) =>
                    seg.kind === "heading" ? (
                      <h3
                        key={seg.id}
                        className="pt-1 text-lg font-semibold text-[var(--text-primary)]"
                      >
                        {seg.spokenText}
                      </h3>
                    ) : (
                      <p key={seg.id}>
                        {idx === 0 ? (
                          <>
                            {seg.spokenText.split(/(?<=[。！？.!?])\s*/).map((sent, sIdx) => (
                              <span
                                key={sIdx}
                                className={
                                  sIdx === 1
                                    ? "rounded bg-blue-500/20 px-1 py-0.5 text-blue-200"
                                    : undefined
                                }
                              >
                                {sent}
                              </span>
                            ))}
                          </>
                        ) : (
                          seg.spokenText
                        )}
                      </p>
                    ),
                  )
                )}
              </div>
            </div>
          </div>

          {/* Bottom Card: 一键嵌入代码 (HTML / Astro / Hugo / Next.js / WordPress) */}
          <div
            className="flex shrink-0 flex-col overflow-hidden rounded-2xl border"
            style={{
              backgroundColor: "var(--bg-panel)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <div className="flex items-center gap-4">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  {t.blogAudioEmbedTitle}
                </span>
                <div className="flex items-center gap-1">
                  {BLOG_EMBED_FRAMEWORKS.map((fw) => {
                    const active = embedFramework === fw.id;
                    return (
                      <button
                        key={fw.id}
                        type="button"
                        onClick={() => setEmbedFramework(fw.id)}
                        className="relative px-2.5 py-1 text-xs font-medium transition"
                        style={{
                          color: active
                            ? "#60a5fa"
                            : "var(--text-muted)",
                        }}
                      >
                        {fw.label}
                        {active && (
                          <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-blue-500" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyEmbed()}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition hover:border-blue-400/50"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-subtle)",
                  color: copiedEmbed ? "#34d399" : "var(--text-primary)",
                }}
              >
                {copiedEmbed ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedEmbed ? t.mcpCopied : t.blogAudioCopyCode}</span>
              </button>
            </div>

            <div className="p-3.5">
              <pre
                className="max-h-36 overflow-auto rounded-xl border p-3 font-mono text-xs leading-relaxed text-sky-300"
                style={{
                  backgroundColor: isDark ? "#0d1117" : "#0f172a",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <code>{embedCode}</code>
              </pre>
            </div>
          </div>
        </section>
      </main>

      {/* Bottom Transport & Export Bar — matches 04-blog-audio.jpg */}
      <footer
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Left: Transport + Timecode + Scrubbing Waveform */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleJumpCue(-1)}
            disabled={cues.length === 0}
            className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-white/5 disabled:opacity-35"
            title={t.prevSentence}
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleTogglePlay()}
            disabled={synthesizing}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-500 text-white shadow-sm transition hover:bg-blue-400 disabled:opacity-60"
            title={t.playPauseHint}
          >
            {synthesizing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleJumpCue(1)}
            disabled={cues.length === 0}
            className="rounded-md p-1.5 text-[var(--text-secondary)] transition hover:bg-white/5 disabled:opacity-35"
            title={t.nextSentence}
          >
            <SkipForward className="h-4 w-4" />
          </button>

          <span className="shrink-0 font-mono text-xs text-[var(--text-secondary)]">
            {fmtMmSs(currentTime)} / {fmtMmSs(effectiveDuration)}
          </span>

          {/* Scrubbable waveform bar */}
          <div
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left) / rect.width),
              );
              handleSeek(ratio * effectiveDuration);
            }}
            className="hidden h-7 max-w-xs flex-1 cursor-pointer items-center gap-[2px] sm:flex"
          >
            {waveformBars.slice(0, 48).map((amp, idx, arr) => {
              const played = idx / arr.length <= progressRatio;
              return (
                <span
                  key={idx}
                  className="flex-1 rounded-full"
                  style={{
                    height: `${Math.max(16, Math.round(amp * 100))}%`,
                    backgroundColor: played
                      ? "#3b82f6"
                      : isDark
                        ? "rgba(148,163,184,0.28)"
                        : "rgba(100,116,139,0.28)",
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Right: Speed + Volume + Filename + Export Zero-CDN Bundle + Publish R2 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              const idx = PLAYBACK_SPEEDS.indexOf(playbackSpeed);
              setPlaybackSpeed(
                PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length],
              );
            }}
            className="rounded-md border px-2 py-1 font-mono text-xs text-[var(--text-secondary)] hover:border-[var(--border-focus)]"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            {playbackSpeed.toFixed(1)}x
          </button>

          <div className="hidden items-center gap-1.5 md:flex">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              className="h-1 w-16 accent-blue-500"
            />
          </div>

          <span className="hidden max-w-[180px] truncate font-mono text-[11px] text-[var(--text-muted)] xl:inline">
            {slug}.mp3
          </span>

          <button
            type="button"
            onClick={() => void handleExportZeroCdnBundle()}
            disabled={exportingBundle || synthesizing}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)] disabled:opacity-50"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {exportingBundle ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Package className="h-3.5 w-3.5" />
            )}
            <span>{t.blogAudioExportZeroCdn}</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePublishToR2()}
            disabled={uploadingR2 || synthesizing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-400 disabled:opacity-50"
          >
            {uploadingR2 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CloudUpload className="h-3.5 w-3.5" />
            )}
            <span>
              {s3Ready
                ? t.blogAudioPublishR2Btn
                : t.blogAudioPublishR2Btn}
            </span>
          </button>
        </div>
      </footer>

      {/* Floating Toast Notification */}
      {toast && (
        <div
          className="fixed bottom-16 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-xl"
          style={{
            backgroundColor:
              toast.tone === "error" ? "#450a0a" : "var(--bg-panel)",
            borderColor:
              toast.tone === "error" ? "#ef4444" : "var(--border-focus)",
            color: toast.tone === "error" ? "#fecaca" : "var(--text-primary)",
          }}
        >
          <span>{toast.message}</span>
          {toast.path && inTauri && (
            <button
              type="button"
              onClick={() => void revealInFileManagerBridge(toast.path!)}
              className="rounded bg-blue-500/20 px-2 py-0.5 text-[11px] text-blue-300 hover:bg-blue-500/30"
            >
              {t.revealInFolderBtn}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
