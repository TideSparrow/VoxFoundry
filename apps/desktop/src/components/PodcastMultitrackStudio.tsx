import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRightLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  FolderOpen,
  GripVertical,
  Headphones,
  Layers,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Save,
  Scissors,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import type { VoiceInfo } from "../lib/types";
import {
  compileScenarioToMarkdownLocal,
  deleteScenarioProject,
  exportPodcastMasterAudioBridge,
  exportSplitMp3BatchBridge,
  getScenarioProject,
  getScenariosDirBridge,
  listScenarioProjects,
  saveScenarioProject,
  type ScenarioItem,
  type ScenarioProject,
  type ScenarioProjectSummary,
  type ScenarioVoiceCast,
} from "../lib/scenariosBridge";
import {
  openLocalPathBridge,
  revealInFileManagerBridge,
  saveSingleFileWithDialogBridge,
  synthesizeDocumentBridge,
} from "../lib/ttsBridge";
import {
  buildPodcastShownotesHtml,
  createProceduralBgmBuffer,
  createProceduralSfxBuffer,
  decodeBase64ToAudioBuffer,
  encodeAudioBufferToWav,
  extractWaveformPeaks,
  PODCAST_BGM_PRESETS,
  PODCAST_SFX_PRESETS,
  renderPodcastMaster,
  type PodcastBgmPresetId,
  type PodcastSfxClip,
  type PodcastSfxPresetId,
  type PodcastTimelineSegment,
} from "../lib/podcastAudioEngine";
import {
  AZURE_STYLE_OPTIONS,
  FISH_EMOTION_PRESETS,
  isAzureCloudVoice,
  isFishAudioVoice,
  stripEmotionTags,
} from "../lib/cloudTtsBridge";
import { VoicePickerDropdown } from "./VoicePickerDropdown";
import { PodcastTimeline, type TimelineClipMeta } from "./PodcastTimeline";
import type { VoiceAliasMap } from "../lib/voiceAliases";

interface PodcastMultitrackStudioProps {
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
  onToggleFavoriteVoice: (voice: string) => void;
  onOpenRecordMyVoice?: () => void;
  defaultVoice: string;
  defaultRate: string;
  defaultPitch: string;
  defaultExportDir?: string;
  initialProjectId?: string;
  handoffProject?: ScenarioProject | null;
  onBack: () => void;
  onSwitchToChatView?: (project: ScenarioProject) => void;
  onSaveAsDocument: (title: string, markdown: string) => void;
}

interface TurnAudioCache {
  fingerprint: string;
  audioBase64: string;
  audioUrl: string;
  durationSec: number;
  buffer: AudioBuffer;
  peaks: number[];
}

const RATE_PRESETS = [
  { label: "0.85×", value: "-15%" },
  { label: "0.95×", value: "-5%" },
  { label: "1.0×", value: "+0%" },
  { label: "1.1×", value: "+10%" },
  { label: "1.2×", value: "+20%" },
];

const PAUSE_PRESETS = [-500, -250, 0, 200, 350, 500, 800];

const ROLE_COLORS = ["#14b8a6", "#f59e0b", "#6366f1", "#ec4899", "#22c55e"];

function fmtMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function estimateTurnDuration(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 1.5;
  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  const est = cjk > 0 ? cjk / 4.2 + (words - 1) * 0.15 : words / 2.6;
  return Math.max(1.8, Math.min(45, Number(est.toFixed(1))));
}

function getEngineBadge(voiceId: string, isZh: boolean): string {
  if (voiceId.startsWith("local:")) return isZh ? "本地离线" : "Local";
  if (
    voiceId.startsWith("openai:") ||
    voiceId.startsWith("minimax:") ||
    voiceId.startsWith("azure:") ||
    voiceId.startsWith("fish:")
  ) {
    return "BYOK";
  }
  return "Edge";
}

/**
 * Smartly splits pasted long articles or multi-speaker scripts into podcast dialogue turns.
 * - `speaker-prefix`: detects `主播：...` / `Host: ...` / `A：...` prefixes and maps/creates speakers.
 * - `alternate-article`: splits long prose by paragraphs & sentences (~60–120 chars per turn) and alternates cast.
 */
function smartSplitPodcastScript(params: {
  rawText: string;
  mode: "auto" | "alternate-article" | "single-speaker";
  existingCast: ScenarioVoiceCast[];
  allVoices: VoiceInfo[];
  defaultVoice: string;
  defaultPauseMs: number;
}): {
  voiceCast: ScenarioVoiceCast[];
  items: ScenarioItem[];
  detectedSpeakerLines: number;
} {
  const cleaned = params.rawText.replace(/\r\n/g, "\n").trim();
  if (!cleaned) {
    return { voiceCast: params.existingCast, items: [], detectedSpeakerLines: 0 };
  }

  const nextCast: ScenarioVoiceCast[] = [...params.existingCast];
  const findOrCreateRole = (speakerName: string): string => {
    const norm = speakerName.trim();
    const existing = nextCast.find(
      (c) => c.name.trim().toLowerCase() === norm.toLowerCase(),
    );
    if (existing) return existing.id;
    const usedVoices = new Set(nextCast.map((c) => c.voice));
    const voice =
      params.allVoices.find((v) => !usedVoices.has(v.shortName))?.shortName ||
      params.defaultVoice;
    const id = `speaker-${Date.now()}-${nextCast.length}`;
    nextCast.push({
      id,
      name: norm,
      voice,
      rate: "+0%",
      pitch: "+0Hz",
      color: ROLE_COLORS[nextCast.length % ROLE_COLORS.length],
    });
    return id;
  };

  // Match lines starting with a speaker prefix like `主播：...`, `嘉宾A:...`, `Host: ...`
  const speakerLineRe = /^([^\n:：]{1,16})[:：]\s*(.+)$/;
  const rawLines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const matchedSpeakerCount = rawLines.filter((l) => {
    const m = l.match(speakerLineRe);
    if (!m) return false;
    // Ignore URLs like `https://...` or markdown timestamps `00:12`
    if (/^https?$/i.test(m[1]) || /^\d+$/.test(m[1])) return false;
    return true;
  }).length;

  const now = Date.now();
  const items: ScenarioItem[] = [];

  if (params.mode === "auto" && matchedSpeakerCount >= 2) {
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      const m = line.match(speakerLineRe);
      let roleId: string;
      let text: string;
      if (m && !/^https?$/i.test(m[1]) && !/^\d+$/.test(m[1])) {
        roleId = findOrCreateRole(m[1]);
        text = m[2].trim();
      } else {
        roleId =
          items[items.length - 1]?.roleId ||
          nextCast[i % Math.max(1, nextCast.length)]?.id ||
          "host";
        text = line;
      }
      if (!text) continue;
      items.push({
        id: `turn-${now}-${items.length + 1}`,
        roleId,
        text,
        pauseBeforeMs: items.length === 0 ? 0 : params.defaultPauseMs,
        metadata: {},
      });
    }
    return {
      voiceCast: nextCast,
      items,
      detectedSpeakerLines: matchedSpeakerCount,
    };
  }

  // Otherwise split long paragraphs into crisp, speakable podcast chunks (~90–140 CJK chars or 2–3 sentences)
  const chunks: string[] = [];
  for (const para of rawLines) {
    // Strip leading markdown heading hashes / list bullets cleanly
    const plain = para.replace(/^(?:#{1,6}\s+|[-*•]\s+|\d+\.\s+)/, "").trim();
    if (!plain) continue;
    if (plain.length <= 110) {
      chunks.push(plain);
      continue;
    }
    // Split long paragraph by sentence boundaries
    const sentences =
      plain.match(/[^。！？!?.\n]+[。！？!?.]?/g)?.map((s) => s.trim()).filter(Boolean) ??
      [plain];
    let buf = "";
    for (const s of sentences) {
      if (buf && buf.length + s.length > 105) {
        chunks.push(buf.trim());
        buf = s;
      } else {
        buf = buf ? `${buf} ${s}` : s;
      }
    }
    if (buf.trim()) chunks.push(buf.trim());
  }

  const singleRoleId = nextCast[0]?.id || "host";
  for (let i = 0; i < chunks.length; i++) {
    const roleId =
      params.mode === "single-speaker"
        ? singleRoleId
        : nextCast[i % Math.max(1, nextCast.length)]?.id || singleRoleId;
    items.push({
      id: `turn-${now}-${i + 1}`,
      roleId,
      text: chunks[i],
      pauseBeforeMs: i === 0 ? 0 : params.defaultPauseMs,
      metadata: {},
    });
  }

  return { voiceCast: nextCast, items, detectedSpeakerLines: 0 };
}

function createDefaultPodcastProject(
  locale: LocaleCode,
  allVoices: VoiceInfo[],
  myVoices: VoiceInfo[],
  defaultVoice: string,
): ScenarioProject {
  const isZh = locale === "zh-CN";
  const hostVoice =
    myVoices[0]?.shortName ||
    allVoices.find((v) =>
      isZh
        ? v.shortName === "zh-CN-YunxiNeural"
        : v.shortName === "en-US-AndrewMultilingualNeural",
    )?.shortName ||
    defaultVoice;

  const guestVoice =
    allVoices.find((v) =>
      isZh
        ? v.shortName === "zh-CN-XiaoxiaoNeural"
        : v.shortName === "en-US-AvaMultilingualNeural",
    )?.shortName ||
    allVoices.find((v) => v.shortName !== hostVoice)?.shortName ||
    defaultVoice;

  const now = Date.now();
  return {
    id: `podcast-${now}`,
    kind: "podcast",
    title: isZh
      ? "AI 播客 · 第12期：独立开发与场景化"
      : "AI Podcast Ep. 12: Indie Dev & Purpose-Built Studios",
    createdAtMs: now,
    updatedAtMs: now,
    voiceCast: [
      {
        id: "host",
        name: isZh ? "主播" : "Host",
        voice: hostVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#14b8a6",
      },
      {
        id: "guest",
        name: isZh ? "嘉宾" : "Guest",
        voice: guestVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#f59e0b",
      },
    ],
    items: isZh
      ? [
          {
            id: "turn-1",
            roleId: "host",
            text: "欢迎收听本周独立开发周报！今天聊聊为什么工具一定要场景化。",
            pauseBeforeMs: 0,
            metadata: {},
          },
          {
            id: "turn-2",
            roleId: "guest",
            text: "对，很多软件功能很全，但每种场景都用同一个编辑器，用户根本用不顺手。",
            pauseBeforeMs: 350,
            metadata: {},
          },
          {
            id: "turn-3",
            roleId: "host",
            text: "没错，改成独立播客台词流，改哪句重跑哪句，还能直接混背景音乐。",
            pauseBeforeMs: 350,
            metadata: {},
          },
        ]
      : [
          {
            id: "turn-1",
            roleId: "host",
            text: "Welcome back to Indie Dev Weekly! Today we're talking about why voice tools need purpose-built studios.",
            pauseBeforeMs: 0,
            metadata: {},
          },
          {
            id: "turn-2",
            roleId: "guest",
            text: "Totally. Packing every workflow into one generic editor makes simple tasks feel clunky.",
            pauseBeforeMs: 350,
            metadata: {},
          },
          {
            id: "turn-3",
            roleId: "host",
            text: "Exactly—with a dedicated podcast script stream, you only re-render edited turns and mix BGM automatically.",
            pauseBeforeMs: 350,
            metadata: {},
          },
        ],
    rules: {
      targetLufs: -16,
      autoDialogueVoices: true,
    },
    exportProfile: "podcast:lofi-warm:-14",
  };
}

function parseBgmProfile(profile: string): {
  preset: PodcastBgmPresetId;
  duckDb: number;
} {
  const parts = (profile || "").split(":");
  const rawPreset = parts[1] as PodcastBgmPresetId | undefined;
  const preset: PodcastBgmPresetId =
    rawPreset === "none" ||
    rawPreset === "lofi-warm" ||
    rawPreset === "ambient-focus" ||
    rawPreset === "acoustic-morning" ||
    rawPreset === "custom"
      ? rawPreset
      : "lofi-warm";
  const parsedDb = Number(parts[2]);
  const duckDb = Number.isFinite(parsedDb)
    ? Math.max(-30, Math.min(-4, parsedDb))
    : -14;
  return { preset, duckDb };
}

export const PodcastMultitrackStudio: React.FC<PodcastMultitrackStudioProps> = ({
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
  defaultVoice,
  defaultRate,
  defaultPitch,
  defaultExportDir,
  initialProjectId,
  handoffProject,
  onBack,
  onSwitchToChatView,
  onSaveAsDocument,
}) => {
  const isZh = locale === "zh-CN";

  const [project, setProject] = useState<ScenarioProject>(() => {
    if (handoffProject) {
      return {
        ...handoffProject,
        kind: "podcast",
        rules: {
          ...handoffProject.rules,
          targetLufs: handoffProject.rules.targetLufs ?? -16,
        },
        exportProfile: handoffProject.exportProfile.startsWith("podcast:")
          ? handoffProject.exportProfile
          : "podcast:lofi-warm:-14",
      };
    }
    return createDefaultPodcastProject(locale, allVoices, myVoices, defaultVoice);
  });

  const [savedList, setSavedList] = useState<ScenarioProjectSummary[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeTurnId, setActiveTurnId] = useState<string | null>(
    project.items[1]?.id ?? project.items[0]?.id ?? null,
  );
  const [expandedRoleId, setExpandedRoleId] = useState<string | null>(null);
  const [editingPauseTurnId, setEditingPauseTurnId] = useState<string | null>(null);
  const [draggedTurnId, setDraggedTurnId] = useState<string | null>(null);

  // Audio settings
  const initialBgm = useMemo(
    () => parseBgmProfile(project.exportProfile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [normalizeLufs, setNormalizeLufs] = useState<boolean>(
    (project.rules.targetLufs ?? -16) < 0,
  );
  const [bgmPreset, setBgmPreset] = useState<PodcastBgmPresetId>(initialBgm.preset);
  const [bgmDuckDb, setBgmDuckDb] = useState<number>(initialBgm.duckDb);
  const [customBgmName, setCustomBgmName] = useState<string>("");
  const [customBgmBuffer, setCustomBgmBuffer] = useState<AudioBuffer | null>(null);
  const [mutedTracks, setMutedTracks] = useState<Record<string, boolean>>({});
  const [bgmMuted, setBgmMuted] = useState(false);
  const [sfxMuted, setSfxMuted] = useState(false);
  const [sfxClips, setSfxClips] = useState<PodcastSfxClip[]>([]);
  const customSfxBuffersRef = useRef<Record<string, AudioBuffer>>({});
  const sfxPreviewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Per-turn audio cache (fingerprint = voice|rate|pitch|text)
  const [turnCache, setTurnCache] = useState<Record<string, TurnAudioCache>>({});
  const [synthesizingTurnIds, setSynthesizingTurnIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [exportingMaster, setExportingMaster] = useState(false);
  const [exportingShownotes, setExportingShownotes] = useState(false);
  const [exportingSplit, setExportingSplit] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Smart Article/Script Import & Auto-Split modal + Shownotes Live Preview modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRawText, setImportRawText] = useState("");
  const [importMode, setImportMode] = useState<
    "auto" | "alternate-article" | "single-speaker"
  >("auto");
  const [shownotesPreviewHtml, setShownotesPreviewHtml] = useState<string | null>(
    null,
  );
  const [loadingShownotesPreview, setLoadingShownotesPreview] = useState(false);

  // Playback state (single turn or full multitrack)
  const [isPlayingAll, setIsPlayingAll] = useState(false);
  const [isPreparingPlay, setIsPreparingPlay] = useState(false);
  const [synthProgress, setSynthProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [playingTurnId, setPlayingTurnId] = useState<string | null>(null);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [liveLevel, setLiveLevel] = useState(0);
  const [bgmPeaks, setBgmPeaks] = useState<number[]>([]);

  // Persistent HTMLAudioElement playback (100% reliable on macOS WKWebView / Tauri)
  const masterAudioRef = useRef<HTMLAudioElement | null>(null);
  const turnAudioRef = useRef<HTMLAudioElement | null>(null);
  const masterCacheRef = useRef<{
    fingerprint: string;
    blobUrl: string;
    durationSec: number;
    peaks: number[];
    segments: PodcastTimelineSegment[];
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const playSessionIdRef = useRef<number>(0);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  /** Offline context used strictly for decoding MP3s & generating BGM buffers (never suspended). */
  const createDecodeContext = useCallback(() => {
    return new OfflineAudioContext(2, 1, 44100);
  }, []);

  const stopPlayback = useCallback(() => {
    playSessionIdRef.current += 1;
    if (masterAudioRef.current) {
      masterAudioRef.current.pause();
    }
    if (turnAudioRef.current) {
      turnAudioRef.current.pause();
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlayingAll(false);
    setIsPreparingPlay(false);
    setSynthProgress(null);
    setPlayingTurnId(null);
    setLiveLevel(0);
  }, []);

  // Keep real decoded BGM waveform peaks in sync with active BGM preset / custom file
  useEffect(() => {
    if (bgmPreset === "none") {
      setBgmPeaks([]);
      return;
    }
    if (bgmPreset === "custom") {
      setBgmPeaks(customBgmBuffer ? extractWaveformPeaks(customBgmBuffer, 180) : []);
      return;
    }
    try {
      const ctx = createDecodeContext();
      const buf = createProceduralBgmBuffer(ctx, bgmPreset, 16);
      setBgmPeaks(extractWaveformPeaks(buf, 180));
    } catch {
      setBgmPeaks([]);
    }
  }, [bgmPreset, customBgmBuffer, createDecodeContext]);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (masterCacheRef.current?.blobUrl) {
        URL.revokeObjectURL(masterCacheRef.current.blobUrl);
      }
    };
  }, [stopPlayback]);

  // Load saved podcast projects list & initialProjectId if provided
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = await listScenarioProjects("podcast");
        if (!cancelled) setSavedList(list);
        if (!handoffProject && initialProjectId) {
          const existing = await getScenarioProject("podcast", initialProjectId);
          if (!cancelled && existing) {
            setProject(existing);
            setActiveTurnId(existing.items[0]?.id ?? null);
            setNormalizeLufs((existing.rules.targetLufs ?? -16) < 0);
            const parsed = parseBgmProfile(existing.exportProfile);
            setBgmPreset(parsed.preset);
            setBgmDuckDb(parsed.duckDb);
            setDirty(false);
          }
        }
      } catch {
        // ignore
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialProjectId, handoffProject]);

  // Role lookup helper
  const castMap = useMemo(() => {
    const map = new Map<string, ScenarioVoiceCast>();
    for (const role of project.voiceCast) {
      map.set(role.id, role);
    }
    return map;
  }, [project.voiceCast]);

  const getVoiceLabel = useCallback(
    (voiceId: string) => {
      const alias = voiceAliases[voiceId];
      if (alias) return alias;
      const found =
        myVoices.find((v) => v.shortName === voiceId) ||
        allVoices.find((v) => v.shortName === voiceId);
      if (found) return found.friendlyName || found.shortName;
      return voiceId.replace(/^local:/, "");
    },
    [allVoices, myVoices, voiceAliases],
  );

  const resolveTurnVoice = useCallback(
    (item: ScenarioItem): string => {
      const role = item.roleId ? castMap.get(item.roleId) : project.voiceCast[0];
      const base = ((item.voice && item.voice.trim()) || role?.voice || defaultVoice).trim();
      const emotion =
        typeof item.metadata?.emotion === "string" ? item.metadata.emotion.trim() : "";
      if (emotion && isAzureCloudVoice(base)) {
        return `${base.split("@")[0]}@${emotion}`;
      }
      return base;
    },
    [castMap, project.voiceCast, defaultVoice],
  );

  const getTurnFingerprint = useCallback(
    (item: ScenarioItem): string => {
      const role = item.roleId ? castMap.get(item.roleId) : project.voiceCast[0];
      const voice = resolveTurnVoice(item);
      const rate = (item.rate && item.rate.trim()) || role?.rate || defaultRate;
      const pitch = (item.pitch && item.pitch.trim()) || role?.pitch || defaultPitch;
      return `${voice}|${rate}|${pitch}|${item.text.trim()}`;
    },
    [castMap, project.voiceCast, resolveTurnVoice, defaultRate, defaultPitch],
  );

  // Build timeline segments with exact start/end times
  const timelineSegments = useMemo<PodcastTimelineSegment[]>(() => {
    const segs: PodcastTimelineSegment[] = [];
    let cursor = 0;
    for (let i = 0; i < project.items.length; i++) {
      const item = project.items[i];
      if (i === 0) {
        cursor = Math.max(0, (item.pauseBeforeMs || 0) / 1000);
      } else {
        cursor = Math.max(0, cursor + (item.pauseBeforeMs || 0) / 1000);
      }
      const fp = getTurnFingerprint(item);
      const cached = turnCache[item.id];
      const isHit = Boolean(cached && cached.fingerprint === fp);
      const dur = isHit ? cached.durationSec : estimateTurnDuration(item.text);
      const roleId = item.roleId || project.voiceCast[0]?.id || "host";
      segs.push({
        itemId: item.id,
        roleId,
        startSec: cursor,
        endSec: cursor + dur,
        durationSec: dur,
        audioBuffer: isHit ? cached.buffer : undefined,
        muted: Boolean(mutedTracks[roleId]),
      });
      cursor += dur;
    }
    return segs;
  }, [project.items, project.voiceCast, turnCache, mutedTracks, getTurnFingerprint]);

  const totalDurationSec = useMemo(() => {
    const maxSegEnd = timelineSegments.reduce((m, s) => Math.max(m, s.endSec), 0);
    const maxSfxEnd = sfxClips.reduce(
      (m, c) => Math.max(m, c.startSec + c.durationSec),
      0,
    );
    const end = Math.max(maxSegEnd, maxSfxEnd);
    return Math.max(10, end > 0 ? end + 1.2 : 15);
  }, [timelineSegments, sfxClips]);

  const cachedTurnCount = useMemo(() => {
    return project.items.filter((item) => {
      const cached = turnCache[item.id];
      return Boolean(cached && cached.fingerprint === getTurnFingerprint(item));
    }).length;
  }, [project.items, turnCache, getTurnFingerprint]);

  // Synthesize a single turn (hits SHA-256 backend cache & local AudioBuffer cache)
  const ensureTurnSynthesized = useCallback(
    async (item: ScenarioItem): Promise<TurnAudioCache | null> => {
      const text = item.text.trim();
      if (!text) return null;
      const fp = getTurnFingerprint(item);
      const existing = turnCache[item.id];
      if (existing && existing.fingerprint === fp) {
        return existing;
      }

      const role = item.roleId ? castMap.get(item.roleId) : project.voiceCast[0];
      const voice = resolveTurnVoice(item);
      const rate = (item.rate && item.rate.trim()) || role?.rate || defaultRate;
      const pitch = (item.pitch && item.pitch.trim()) || role?.pitch || defaultPitch;

      setSynthesizingTurnIds((prev) => new Set(prev).add(item.id));
      try {
        const res = await synthesizeDocumentBridge({
          title: `${project.title}-${item.id}`,
          markdown: text,
          defaultVoice: voice,
          defaultRate: rate,
          defaultPitch: pitch,
        });
        const ctx = createDecodeContext();
        let buffer: AudioBuffer;
        let audioUrl = res.audioUrl;
        if (res.isSimulated || !res.audioBase64) {
          // Browser preview fallback: generate a soft speech-cadence preview buffer
          const dur = Math.max(1.2, res.summary.durationSecs || estimateTurnDuration(text));
          const sr = 44100;
          const total = Math.floor(sr * dur);
          buffer = ctx.createBuffer(1, total, sr);
          const ch = buffer.getChannelData(0);
          for (let i = 0; i < total; i++) {
            const t = i / sr;
            const syllEnv = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.8 * t);
            const phraseEnv = Math.min(1, t / 0.08) * Math.min(1, (dur - t) / 0.12);
            ch[i] =
              (Math.sin(2 * Math.PI * 195 * t) * 0.12 +
                Math.sin(2 * Math.PI * 390 * t) * 0.05) *
              syllEnv *
              phraseEnv;
          }
          const wav = encodeAudioBufferToWav(buffer);
          audioUrl = URL.createObjectURL(
            new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }),
          );
        } else {
          buffer = await decodeBase64ToAudioBuffer(ctx, res.audioBase64);
          if (!audioUrl) {
            audioUrl = `data:audio/mpeg;base64,${res.audioBase64}`;
          }
        }
        const peaks = extractWaveformPeaks(buffer, 140);
        const entry: TurnAudioCache = {
          fingerprint: fp,
          audioBase64: res.audioBase64,
          audioUrl,
          durationSec: buffer.duration || res.summary.durationSecs || estimateTurnDuration(text),
          buffer,
          peaks,
        };
        setTurnCache((prev) => ({ ...prev, [item.id]: entry }));
        return entry;
      } catch (err) {
        showToast(
          `${isZh ? "合成失败" : "Synthesis failed"}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      } finally {
        setSynthesizingTurnIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
      }
    },
    [
      turnCache,
      getTurnFingerprint,
      castMap,
      project.voiceCast,
      project.title,
      defaultVoice,
      defaultRate,
      defaultPitch,
      createDecodeContext,
      showToast,
      isZh,
    ],
  );

  // Ensure all non-empty turns are synthesized in parallel (only re-runs cache-missed turns!)
  const ensureAllTurnsSynthesized = useCallback(async (): Promise<
    Record<string, TurnAudioCache>
  > => {
    const resolved: Record<string, TurnAudioCache> = { ...turnCache };
    const missing = project.items.filter((item) => {
      if (!item.text.trim()) return false;
      const fp = getTurnFingerprint(item);
      return !(resolved[item.id] && resolved[item.id].fingerprint === fp);
    });

    if (missing.length === 0) {
      return resolved;
    }

    let done = 0;
    setSynthProgress({ done: 0, total: missing.length });

    // Run up to 3 syntheses concurrently for snappy turnaround
    const queue = [...missing];
    const workerCount = Math.min(3, queue.length);
    await Promise.all(
      Array.from({ length: workerCount }).map(async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          const entry = await ensureTurnSynthesized(item);
          if (entry) {
            resolved[item.id] = entry;
          }
          done += 1;
          setSynthProgress({ done, total: missing.length });
        }
      }),
    );

    setSynthProgress(null);
    return resolved;
  }, [project.items, turnCache, getTurnFingerprint, ensureTurnSynthesized]);

  // Pre-synthesize all uncached turns on demand (without forcing playback)
  const handleSynthesizeAllOnly = useCallback(async () => {
    if (isPreparingPlay) return;
    setIsPreparingPlay(true);
    try {
      await ensureAllTurnsSynthesized();
      showToast(isZh ? "全部段落已合成并缓存波形" : "All turns rendered & cached");
    } finally {
      setIsPreparingPlay(false);
    }
  }, [isPreparingPlay, ensureAllTurnsSynthesized, showToast, isZh]);

  // Play single turn via persistent HTMLAudioElement (rock-solid on macOS WKWebView)
  const handlePlayTurn = useCallback(
    async (item: ScenarioItem) => {
      if (playingTurnId === item.id) {
        stopPlayback();
        return;
      }
      if (synthesizingTurnIds.has(item.id)) return;
      stopPlayback();
      const sessionId = playSessionIdRef.current;
      setActiveTurnId(item.id);
      const entry = await ensureTurnSynthesized(item);
      if (!entry || playSessionIdRef.current !== sessionId) return;

      if (!turnAudioRef.current) {
        turnAudioRef.current = new Audio();
      }
      const audio = turnAudioRef.current;
      audio.src = entry.audioUrl;
      audio.currentTime = 0;

      const seg = timelineSegments.find((s) => s.itemId === item.id);
      const segStart = seg?.startSec ?? 0;

      audio.onended = () => {
        if (playSessionIdRef.current !== sessionId) return;
        setPlayingTurnId((curr) => (curr === item.id ? null : curr));
        setLiveLevel(0);
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };

      try {
        await audio.play();
      } catch (err) {
        showToast(
          `${isZh ? "播放失败" : "Playback failed"}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }

      if (playSessionIdRef.current !== sessionId) {
        audio.pause();
        return;
      }

      setPlayingTurnId(item.id);

      const tick = () => {
        if (playSessionIdRef.current !== sessionId || audio.paused) return;
        const elapsed = audio.currentTime || 0;
        const ratio = Math.min(1, Math.max(0, elapsed / Math.max(0.1, entry.durationSec)));
        const peakIdx = Math.min(
          entry.peaks.length - 1,
          Math.floor(ratio * entry.peaks.length),
        );
        setPlayheadSec(segStart + elapsed);
        setLiveLevel(entry.peaks[peakIdx] ?? 0.25);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      playingTurnId,
      synthesizingTurnIds,
      stopPlayback,
      ensureTurnSynthesized,
      timelineSegments,
      showToast,
      isZh,
    ],
  );

  // Play full multitrack mix (exact -16 LUFS + BGM Ducking master) via persistent HTMLAudioElement
  const handleTogglePlayAll = useCallback(
    async (fromSec?: number) => {
      if (isPreparingPlay) return;
      if (isPlayingAll && fromSec === undefined) {
        stopPlayback();
        return;
      }
      stopPlayback();
      const sessionId = playSessionIdRef.current;
      setIsPreparingPlay(true);

      let resolved: Record<string, TurnAudioCache>;
      try {
        resolved = await ensureAllTurnsSynthesized();
      } catch (err) {
        if (playSessionIdRef.current === sessionId) setIsPreparingPlay(false);
        showToast(
          `${isZh ? "合成失败" : "Synthesis failed"}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }
      if (playSessionIdRef.current !== sessionId) return;

      // Recompute exact timeline with freshly synthesized buffers
      const segs: PodcastTimelineSegment[] = [];
      let cursor = 0;
      for (let i = 0; i < project.items.length; i++) {
        const item = project.items[i];
        if (i === 0) {
          cursor = Math.max(0, (item.pauseBeforeMs || 0) / 1000);
        } else {
          cursor = Math.max(0, cursor + (item.pauseBeforeMs || 0) / 1000);
        }
        const entry = resolved[item.id];
        if (!entry) continue;
        const roleId = item.roleId || project.voiceCast[0]?.id || "host";
        segs.push({
          itemId: item.id,
          roleId,
          startSec: cursor,
          endSec: cursor + entry.durationSec,
          durationSec: entry.durationSec,
          audioBuffer: entry.buffer,
          muted: Boolean(mutedTracks[roleId]),
        });
        cursor += entry.durationSec;
      }

      if (segs.length === 0) {
        setIsPreparingPlay(false);
        return;
      }

      const mixFingerprint = JSON.stringify({
        items: project.items.map((it) => [
          it.id,
          it.roleId,
          it.pauseBeforeMs,
          resolved[it.id]?.fingerprint ?? "",
        ]),
        mutedTracks,
        bgmPreset,
        bgmMuted,
        bgmDuckDb,
        customBgmName,
        sfxClips,
        sfxMuted,
        normalizeLufs,
      });

      let cachedMaster = masterCacheRef.current;
      if (!cachedMaster || cachedMaster.fingerprint !== mixFingerprint) {
        try {
          const rendered = await renderPodcastMaster({
            segments: segs,
            sfxClips,
            customSfxBuffers: customSfxBuffersRef.current,
            sfxMuted,
            bgmPreset,
            customBgmBuffer,
            bgmDuckDb,
            bgmMuted,
            normalizeLufs,
            targetLufs: -16,
          });
          if (playSessionIdRef.current !== sessionId) return;

          if (cachedMaster?.blobUrl) {
            URL.revokeObjectURL(cachedMaster.blobUrl);
          }
          const blob = new Blob([rendered.wavBytes.buffer as ArrayBuffer], {
            type: "audio/wav",
          });
          const blobUrl = URL.createObjectURL(blob);

          // Decode peaks for live VU meter (fast linear scan over PCM)
          const decodeCtx = createDecodeContext();
          const masterBuf = await decodeCtx.decodeAudioData(
            rendered.wavBytes.buffer.slice(
              rendered.wavBytes.byteOffset,
              rendered.wavBytes.byteOffset + rendered.wavBytes.byteLength,
            ) as ArrayBuffer,
          );
          const peaks = extractWaveformPeaks(masterBuf, 240);

          cachedMaster = {
            fingerprint: mixFingerprint,
            blobUrl,
            durationSec: rendered.durationSec,
            peaks,
            segments: segs,
          };
          masterCacheRef.current = cachedMaster;
        } catch (err) {
          if (playSessionIdRef.current === sessionId) setIsPreparingPlay(false);
          showToast(
            `${isZh ? "混音渲染失败" : "Mix render failed"}: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
      }

      if (playSessionIdRef.current !== sessionId) return;
      setIsPreparingPlay(false);

      if (!masterAudioRef.current) {
        masterAudioRef.current = new Audio();
      }
      const audio = masterAudioRef.current;
      if (audio.src !== cachedMaster.blobUrl) {
        audio.src = cachedMaster.blobUrl;
      }

      const totalEnd = cachedMaster.durationSec;
      const startOffset =
        fromSec !== undefined
          ? Math.max(0, Math.min(totalEnd - 0.05, fromSec))
          : playheadSec >= totalEnd - 0.25
            ? 0
            : playheadSec;

      audio.currentTime = startOffset;
      audio.onended = () => {
        if (playSessionIdRef.current !== sessionId) return;
        setPlayheadSec(0);
        stopPlayback();
      };

      try {
        await audio.play();
      } catch (err) {
        showToast(
          `${isZh ? "播放失败" : "Playback failed"}: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      }

      if (playSessionIdRef.current !== sessionId) {
        audio.pause();
        return;
      }

      setIsPlayingAll(true);
      const activeMaster = cachedMaster;

      const tick = () => {
        if (playSessionIdRef.current !== sessionId || audio.paused) return;
        const pos = audio.currentTime || 0;
        setPlayheadSec(pos);
        const ratio = Math.min(
          1,
          Math.max(0, pos / Math.max(0.1, activeMaster.durationSec)),
        );
        const peakIdx = Math.min(
          activeMaster.peaks.length - 1,
          Math.floor(ratio * activeMaster.peaks.length),
        );
        setLiveLevel(activeMaster.peaks[peakIdx] ?? 0.2);

        const currentSeg = activeMaster.segments.find(
          (s) => pos >= s.startSec && pos <= s.endSec,
        );
        if (currentSeg) {
          setActiveTurnId(currentSeg.itemId);
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      isPreparingPlay,
      isPlayingAll,
      stopPlayback,
      ensureAllTurnsSynthesized,
      project.items,
      project.voiceCast,
      mutedTracks,
      bgmPreset,
      bgmMuted,
      bgmDuckDb,
      customBgmName,
      customBgmBuffer,
      sfxClips,
      sfxMuted,
      normalizeLufs,
      createDecodeContext,
      playheadSec,
      showToast,
      isZh,
    ],
  );

  // Live hot-swap mix whenever track mutes, BGM, Ducking, LUFS, or SFX change during active playback
  const mixSettingsKey = useMemo(
    () =>
      JSON.stringify({
        mutedTracks,
        bgmMuted,
        sfxMuted,
        bgmPreset,
        bgmDuckDb,
        normalizeLufs,
        sfxCount: sfxClips.length,
        sfxSig: sfxClips.map((c) => `${c.id}:${c.startSec}`).join(","),
      }),
    [
      mutedTracks,
      bgmMuted,
      sfxMuted,
      bgmPreset,
      bgmDuckDb,
      normalizeLufs,
      sfxClips,
    ],
  );
  const lastAppliedMixKeyRef = useRef<string>(mixSettingsKey);

  useEffect(() => {
    if (lastAppliedMixKeyRef.current === mixSettingsKey) return;
    lastAppliedMixKeyRef.current = mixSettingsKey;
    if (!isPlayingAll) return;

    const currentPos = masterAudioRef.current?.currentTime ?? playheadSec;
    // Immediately silence current audio while hot-swapping the updated mix (~50ms)
    if (masterAudioRef.current) {
      masterAudioRef.current.pause();
    }
    void handleTogglePlayAll(currentPos);
  }, [mixSettingsKey, isPlayingAll, playheadSec, handleTogglePlayAll]);

  // Keyboard shortcuts: Space to Play/Pause, Left/Right to seek ±5s
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        void handleTogglePlayAll();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        const next = Math.max(0, playheadSec - 5);
        setPlayheadSec(next);
        if (isPlayingAll) void handleTogglePlayAll(next);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        const next = Math.min(totalDurationSec, playheadSec + 5);
        setPlayheadSec(next);
        if (isPlayingAll) void handleTogglePlayAll(next);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleTogglePlayAll, isPlayingAll, playheadSec, totalDurationSec]);

  // Project mutations
  const updateProject = useCallback(
    (updater: (prev: ScenarioProject) => ScenarioProject) => {
      setProject((prev) => updater(prev));
      setDirty(true);
    },
    [],
  );

  const handleSaveProject = useCallback(async () => {
    setSaving(true);
    try {
      const toSave: ScenarioProject = {
        ...project,
        kind: "podcast",
        rules: {
          ...project.rules,
          targetLufs: normalizeLufs ? -16 : null,
        },
        exportProfile: `podcast:${bgmPreset}:${bgmDuckDb}`,
      };
      const saved = await saveScenarioProject(toSave);
      setProject(saved);
      setDirty(false);
      const list = await listScenarioProjects("podcast");
      setSavedList(list);
      showToast(isZh ? "播客工程已保存" : "Podcast project saved");
    } catch (err) {
      showToast(
        `${isZh ? "保存失败" : "Save failed"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSaving(false);
    }
  }, [project, normalizeLufs, bgmPreset, bgmDuckDb, showToast, isZh]);

  const handleOpenProject = useCallback(
    async (id: string) => {
      stopPlayback();
      const loaded = await getScenarioProject("podcast", id);
      if (!loaded) return;
      setProject(loaded);
      setActiveTurnId(loaded.items[0]?.id ?? null);
      setNormalizeLufs((loaded.rules.targetLufs ?? -16) < 0);
      const parsed = parseBgmProfile(loaded.exportProfile);
      setBgmPreset(parsed.preset);
      setBgmDuckDb(parsed.duckDb);
      setDirty(false);
    },
    [stopPlayback],
  );

  const handleNewProject = useCallback(() => {
    stopPlayback();
    const fresh = createDefaultPodcastProject(locale, allVoices, myVoices, defaultVoice);
    setProject(fresh);
    setActiveTurnId(fresh.items[0]?.id ?? null);
    setTurnCache({});
    setNormalizeLufs(true);
    setBgmPreset("lofi-warm");
    setBgmDuckDb(-14);
    setDirty(true);
  }, [stopPlayback, locale, allVoices, myVoices, defaultVoice]);

  const handleAddTurn = useCallback(() => {
    const lastRole = project.items[project.items.length - 1]?.roleId;
    const nextRole =
      project.voiceCast.find((c) => c.id !== lastRole)?.id ??
      project.voiceCast[0]?.id ??
      "host";
    const id = `turn-${Date.now()}`;
    updateProject((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id,
          roleId: nextRole,
          text: "",
          pauseBeforeMs: 350,
          metadata: {},
        },
      ],
    }));
    setActiveTurnId(id);
  }, [project.items, project.voiceCast, updateProject]);

  const handleDeleteTurn = useCallback(
    (id: string) => {
      updateProject((prev) => ({
        ...prev,
        items: prev.items.filter((it) => it.id !== id),
      }));
      setTurnCache((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [updateProject],
  );

  const handleCycleTurnRole = useCallback(
    (itemId: string) => {
      if (project.voiceCast.length < 2) return;
      updateProject((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== itemId) return it;
          const idx = prev.voiceCast.findIndex((c) => c.id === it.roleId);
          const next = prev.voiceCast[(idx + 1) % prev.voiceCast.length];
          return { ...it, roleId: next.id };
        }),
      }));
    },
    [project.voiceCast.length, updateProject],
  );

  const handleDropTurn = useCallback(
    (targetId: string) => {
      if (!draggedTurnId || draggedTurnId === targetId) return;
      updateProject((prev) => {
        const items = [...prev.items];
        const fromIdx = items.findIndex((i) => i.id === draggedTurnId);
        const toIdx = items.findIndex((i) => i.id === targetId);
        if (fromIdx < 0 || toIdx < 0) return prev;
        const [moved] = items.splice(fromIdx, 1);
        items.splice(toIdx, 0, moved);
        return { ...prev, items };
      });
      setDraggedTurnId(null);
    },
    [draggedTurnId, updateProject],
  );

  const handleAddRole = useCallback(() => {
    const idx = project.voiceCast.length;
    const id = `speaker-${Date.now()}`;
    const usedVoices = new Set(project.voiceCast.map((c) => c.voice));
    const voice =
      allVoices.find((v) => !usedVoices.has(v.shortName))?.shortName ||
      defaultVoice;
    updateProject((prev) => ({
      ...prev,
      voiceCast: [
        ...prev.voiceCast,
        {
          id,
          name: isZh ? `嘉宾 ${idx}` : `Guest ${idx}`,
          voice,
          rate: "+0%",
          pitch: "+0Hz",
          color: ROLE_COLORS[idx % ROLE_COLORS.length],
        },
      ],
    }));
    setExpandedRoleId(id);
  }, [project.voiceCast, allVoices, defaultVoice, updateProject, isZh]);

  const handleDeleteRole = useCallback(
    (roleId: string) => {
      if (project.voiceCast.length <= 1) {
        showToast(isZh ? "至少保留 1 位说话人" : "Keep at least 1 speaker");
        return;
      }
      const fallbackRole = project.voiceCast.find((c) => c.id !== roleId);
      if (!fallbackRole) return;
      updateProject((prev) => ({
        ...prev,
        voiceCast: prev.voiceCast.filter((c) => c.id !== roleId),
        items: prev.items.map((it) =>
          it.roleId === roleId ? { ...it, roleId: fallbackRole.id } : it,
        ),
      }));
      setMutedTracks((prev) => {
        const next = { ...prev };
        delete next[roleId];
        return next;
      });
      setExpandedRoleId((curr) => (curr === roleId ? null : curr));
      showToast(
        isZh
          ? `已删除角色，相关台词已归属「${fallbackRole.name}」`
          : `Removed speaker; turns reassigned to ${fallbackRole.name}`,
      );
    },
    [project.voiceCast, updateProject, showToast, isZh],
  );

  const handleMoveTurn = useCallback(
    (itemId: string, dir: -1 | 1) => {
      updateProject((prev) => {
        const items = [...prev.items];
        const idx = items.findIndex((i) => i.id === itemId);
        const nextIdx = idx + dir;
        if (idx < 0 || nextIdx < 0 || nextIdx >= items.length) return prev;
        const [moved] = items.splice(idx, 1);
        items.splice(nextIdx, 0, moved);
        return { ...prev, items };
      });
    },
    [updateProject],
  );

  const handleInsertTurnAfter = useCallback(
    (afterItemId: string) => {
      const idx = project.items.findIndex((i) => i.id === afterItemId);
      const curRole = project.items[idx]?.roleId;
      const nextRole =
        project.voiceCast.find((c) => c.id !== curRole)?.id ??
        project.voiceCast[0]?.id ??
        "host";
      const id = `turn-${Date.now()}`;
      updateProject((prev) => {
        const items = [...prev.items];
        const insertAt = idx >= 0 ? idx + 1 : items.length;
        items.splice(insertAt, 0, {
          id,
          roleId: nextRole,
          text: "",
          pauseBeforeMs: 350,
          metadata: {},
        });
        return { ...prev, items };
      });
      setActiveTurnId(id);
    },
    [project.items, project.voiceCast, updateProject],
  );

  const handleDeleteCurrentProject = useCallback(async () => {
    const isSaved = savedList.some((p) => p.id === project.id);
    if (!isSaved) return;
    stopPlayback();
    await deleteScenarioProject("podcast", project.id);
    const list = await listScenarioProjects("podcast");
    setSavedList(list);
    if (list.length > 0) {
      await handleOpenProject(list[0].id);
    } else {
      handleNewProject();
    }
    showToast(isZh ? "已删除该播客工程" : "Deleted podcast project");
  }, [
    savedList,
    project.id,
    stopPlayback,
    handleOpenProject,
    handleNewProject,
    showToast,
    isZh,
  ]);

  const loadCustomBgmFile = useCallback(
    async (file: File) => {
      try {
        const ab = await file.arrayBuffer();
        const ctx = createDecodeContext();
        const decoded = await ctx.decodeAudioData(ab.slice(0));
        setCustomBgmBuffer(decoded);
        setCustomBgmName(file.name);
        setBgmPreset("custom");
        setBgmMuted(false);
        setDirty(true);
        showToast(
          isZh ? `已加载自定义 BGM：${file.name}` : `Loaded custom BGM: ${file.name}`,
        );
      } catch (err) {
        showToast(
          `${isZh ? "无法解析音频文件" : "Failed to decode audio"}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [createDecodeContext, showToast, isZh],
  );

  const handleUploadCustomBgm = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      await loadCustomBgmFile(file);
      e.target.value = "";
    },
    [loadCustomBgmFile],
  );

  // Build mastered podcast WAV via OfflineAudioContext (-16 LUFS + BGM Ducking)
  const buildMasterAudio = useCallback(async () => {
    const resolved = await ensureAllTurnsSynthesized();
    const segs: PodcastTimelineSegment[] = [];
    let cursor = 0;
    for (let i = 0; i < project.items.length; i++) {
      const item = project.items[i];
      if (i > 0) cursor += (item.pauseBeforeMs || 0) / 1000;
      const entry = resolved[item.id];
      if (!entry) continue;
      const roleId = item.roleId || project.voiceCast[0]?.id || "host";
      segs.push({
        itemId: item.id,
        roleId,
        startSec: cursor,
        endSec: cursor + entry.durationSec,
        durationSec: entry.durationSec,
        audioBuffer: entry.buffer,
        muted: Boolean(mutedTracks[roleId]),
      });
      cursor += entry.durationSec;
    }
    if (segs.length === 0) {
      throw new Error(isZh ? "请先添加至少一句台词" : "Add at least one dialogue turn first");
    }

    const rendered = await renderPodcastMaster({
      segments: segs,
      sfxClips,
      customSfxBuffers: customSfxBuffersRef.current,
      sfxMuted,
      bgmPreset,
      customBgmBuffer,
      bgmDuckDb,
      bgmMuted,
      normalizeLufs,
      targetLufs: -16,
    });
    return { rendered, segs };
  }, [
    ensureAllTurnsSynthesized,
    project.items,
    project.voiceCast,
    mutedTracks,
    sfxClips,
    sfxMuted,
    bgmPreset,
    customBgmBuffer,
    bgmDuckDb,
    bgmMuted,
    normalizeLufs,
    isZh,
  ]);

  // Export mastered Podcast MP3 (-16 LUFS)
  const handleExportMasterMp3 = useCallback(async () => {
    setExportingMaster(true);
    try {
      const { rendered } = await buildMasterAudio();
      const safeTitle = (project.title || "podcast").replace(/[\\/:*?"<>|]+/g, "-").trim();

      if (inTauri) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const chosen = await save({
          defaultPath: defaultExportDir
            ? `${defaultExportDir}/${safeTitle}.mp3`
            : `${safeTitle}.mp3`,
          filters: [
            { name: "MP3 Audio", extensions: ["mp3"] },
            { name: "WAV Audio", extensions: ["wav"] },
          ],
        });
        if (!chosen) return;

        const result = await exportPodcastMasterAudioBridge({
          targetPath: chosen,
          wavBase64: rendered.wavBase64,
          bitrateKbps: 192,
        });
        await revealInFileManagerBridge(result.path);
        showToast(
          result.transcodedMp3
            ? isZh
              ? `已导出播客 MP3（${rendered.measuredLufs.toFixed(1)} LUFS）`
              : `Exported Podcast MP3 (${rendered.measuredLufs.toFixed(1)} LUFS)`
            : isZh
              ? `未检测到 FFmpeg，已无损导出 WAV（${rendered.measuredLufs.toFixed(1)} LUFS）`
              : `FFmpeg not found — exported lossless WAV (${rendered.measuredLufs.toFixed(1)} LUFS)`,
        );
      } else {
        const blob = new Blob([rendered.wavBytes.buffer as ArrayBuffer], {
          type: "audio/wav",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${safeTitle}.wav`;
        a.click();
        URL.revokeObjectURL(url);
        showToast(
          isZh
            ? `已下载母带音频（${rendered.measuredLufs.toFixed(1)} LUFS）`
            : `Downloaded mastered audio (${rendered.measuredLufs.toFixed(1)} LUFS)`,
        );
      }
    } catch (err) {
      showToast(
        `${isZh ? "导出失败" : "Export failed"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExportingMaster(false);
    }
  }, [buildMasterAudio, project.title, inTauri, defaultExportDir, showToast, isZh]);

  // Export standalone offline Shownotes HTML page
  const handleExportShownotesHtml = useCallback(async () => {
    setExportingShownotes(true);
    try {
      const { rendered, segs } = await buildMasterAudio();
      const safeTitle = (project.title || "podcast").replace(/[\\/:*?"<>|]+/g, "-").trim();
      const html = buildPodcastShownotesHtml({
        title: project.title,
        audioDataUrl: `data:audio/wav;base64,${rendered.wavBase64}`,
        durationSec: rendered.durationSec,
        lufsLabel: normalizeLufs
          ? `${rendered.measuredLufs.toFixed(1)} LUFS`
          : isZh
            ? "原始响度"
            : "Original Loudness",
        cast: project.voiceCast.map((c) => ({
          name: c.name,
          color: c.color || "#14b8a6",
          voiceLabel: getVoiceLabel(c.voice),
        })),
        items: segs.map((s) => {
          const item = project.items.find((it) => it.id === s.itemId);
          const role = castMap.get(s.roleId);
          return {
            id: s.itemId,
            speakerName: role?.name || "Speaker",
            speakerColor: role?.color || "#14b8a6",
            text: stripEmotionTags(item?.text || ""),
            startSec: s.startSec,
            endSec: s.endSec,
          };
        }),
        locale,
      });

      const saved = await saveSingleFileWithDialogBridge({
        fileName: `${safeTitle}-shownotes.html`,
        text: html,
        mime: "text/html;charset=utf-8",
        filterName: "HTML Webpage",
        extensions: ["html"],
      });
      if (saved) {
        if (inTauri && saved.exportedPath) {
          await revealInFileManagerBridge(saved.exportedPath);
        }
        showToast(isZh ? "已导出独立 Shownotes 网页" : "Exported standalone Shownotes HTML");
      }
    } catch (err) {
      showToast(
        `${isZh ? "导出 Shownotes 失败" : "Shownotes export failed"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExportingShownotes(false);
    }
  }, [
    buildMasterAudio,
    project,
    normalizeLufs,
    getVoiceLabel,
    castMap,
    locale,
    defaultExportDir,
    inTauri,
    showToast,
    isZh,
  ]);

  // Export per-turn split MP3 batch (Day 17 pipeline)
  const handleExportSplitMp3 = useCallback(async () => {
    if (!inTauri) {
      showToast(isZh ? "按段拆分导出需在桌面端使用" : "Split MP3 batch export requires Desktop app");
      return;
    }
    setExportingSplit(true);
    try {
      const md = compileScenarioToMarkdownLocal(
        project,
        defaultVoice,
        defaultRate,
        defaultPitch,
      );
      const res = await synthesizeDocumentBridge({
        title: project.title,
        markdown: md,
        defaultVoice,
        defaultRate,
        defaultPitch,
      });
      // Build ranges from cues grouped by blockId
      const blockBounds = new Map<string, { start: number; end: number }>();
      for (const cue of res.summary.cues) {
        const cur = blockBounds.get(cue.blockId);
        if (!cur) {
          blockBounds.set(cue.blockId, { start: cue.start, end: cue.end });
        } else {
          cur.start = Math.min(cur.start, cue.start);
          cur.end = Math.max(cur.end, cue.end);
        }
      }
      const ranges = res.summary.blocks
        .map((blk, idx) => {
          const b = blockBounds.get(blk.id);
          if (!b) return null;
          const item = project.items[idx];
          const role = item?.roleId ? castMap.get(item.roleId) : undefined;
          return {
            id: item?.id || blk.id,
            fileName: `${String(idx + 1).padStart(2, "0")}-${role?.id || "turn"}.mp3`,
            startSecs: b.start,
            endSecs: b.end,
          };
        })
        .filter((r): r is NonNullable<typeof r> => Boolean(r));

      const result = await exportSplitMp3BatchBridge({
        folderName: `${project.title || "podcast"}-splits`,
        audioBase64: res.audioBase64,
        ranges,
        outputDir: defaultExportDir,
      });
      await openLocalPathBridge(result.folderPath);
      showToast(
        isZh
          ? `已拆分导出 ${result.files.length} 个独立 MP3 + manifest.json`
          : `Exported ${result.files.length} split MP3 files + manifest.json`,
      );
    } catch (err) {
      showToast(
        `${isZh ? "拆分导出失败" : "Split export failed"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExportingSplit(false);
    }
  }, [
    inTauri,
    project,
    defaultVoice,
    defaultRate,
    defaultPitch,
    castMap,
    defaultExportDir,
    showToast,
    isZh,
  ]);

  const playAudioBufferPreview = useCallback((buf: AudioBuffer) => {
    try {
      const wav = encodeAudioBufferToWav(buf);
      const url = URL.createObjectURL(
        new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }),
      );
      if (!sfxPreviewAudioRef.current) {
        sfxPreviewAudioRef.current = new Audio();
      }
      const audio = sfxPreviewAudioRef.current;
      audio.pause();
      audio.src = url;
      audio.currentTime = 0;
      audio.onended = () => URL.revokeObjectURL(url);
      void audio.play();
    } catch {
      // ignore
    }
  }, []);

  const handlePreviewSfxPreset = useCallback(
    (presetId: PodcastSfxPresetId) => {
      try {
        const ctx = createDecodeContext();
        const buf = createProceduralSfxBuffer(ctx, presetId);
        playAudioBufferPreview(buf);
      } catch {
        // ignore
      }
    },
    [createDecodeContext, playAudioBufferPreview],
  );

  const handlePreviewSfxClip = useCallback(
    (clip: PodcastSfxClip) => {
      if (clip.presetId === "custom") {
        const buf = customSfxBuffersRef.current[clip.id];
        if (buf) playAudioBufferPreview(buf);
      } else {
        handlePreviewSfxPreset(clip.presetId);
      }
    },
    [playAudioBufferPreview, handlePreviewSfxPreset],
  );

  const handleDropSfxFile = useCallback(
    async (file: File, atSec: number) => {
      try {
        const ab = await file.arrayBuffer();
        const ctx = createDecodeContext();
        const decoded = await ctx.decodeAudioData(ab.slice(0));
        const id = `sfx-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        customSfxBuffersRef.current[id] = decoded;
        const cleanLabel = file.name.replace(/\.[^.]+$/, "");
        const clip: PodcastSfxClip = {
          id,
          presetId: "custom",
          label: cleanLabel,
          startSec: Number(Math.max(0, atSec).toFixed(2)),
          durationSec: Math.max(0.25, Number(decoded.duration.toFixed(2))),
          gainDb: -4,
        };
        setSfxClips((prev) => [...prev, clip]);
        setDirty(true);
        playAudioBufferPreview(decoded);
        showToast(
          isZh ? `已插入自定义音效：${file.name}` : `Inserted custom SFX: ${file.name}`,
        );
      } catch (err) {
        showToast(
          `${isZh ? "无法解析音效文件" : "Failed to decode SFX file"}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [createDecodeContext, playAudioBufferPreview, showToast, isZh],
  );

  const handleAddSfxClip = useCallback(
    (presetId: PodcastSfxPresetId, atSec: number) => {
      const spec = PODCAST_SFX_PRESETS.find((p) => p.id === presetId);
      const clip: PodcastSfxClip = {
        id: `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        presetId,
        label: spec?.names[locale] || presetId,
        startSec: Number(Math.max(0, atSec).toFixed(2)),
        durationSec: spec?.durationSec ?? 0.9,
        gainDb: -5,
      };
      setSfxClips((prev) => [...prev, clip]);
      setDirty(true);
      handlePreviewSfxPreset(presetId);
    },
    [locale, handlePreviewSfxPreset],
  );

  const handleSplitTurn = useCallback(
    (itemId: string) => {
      const idx = project.items.findIndex((i) => i.id === itemId);
      if (idx < 0) return;
      const item = project.items[idx];
      const splitRes = smartSplitPodcastScript({
        rawText: item.text,
        mode: "alternate-article",
        existingCast: project.voiceCast,
        allVoices,
        defaultVoice,
        defaultPauseMs: 350,
      });
      if (splitRes.items.length <= 1) {
        // Fallback: split in half at punctuation or midpoint
        const text = item.text.trim();
        if (text.length < 16) return;
        const mid = Math.floor(text.length / 2);
        const punctIdx = text.slice(mid - 10, mid + 20).search(/[。！？!?.,，；;]/);
        const cut = punctIdx >= 0 ? mid - 10 + punctIdx + 1 : mid;
        const p1 = text.slice(0, cut).trim();
        const p2 = text.slice(cut).trim();
        if (!p1 || !p2) return;
        const nextRole =
          project.voiceCast.find((c) => c.id !== item.roleId)?.id ??
          item.roleId;
        updateProject((prev) => {
          const items = [...prev.items];
          items.splice(
            idx,
            1,
            { ...item, text: p1 },
            {
              id: `turn-${Date.now()}`,
              roleId: nextRole,
              text: p2,
              pauseBeforeMs: 350,
              metadata: {},
            },
          );
          return { ...prev, items };
        });
        showToast(isZh ? "已拆分为 2 段对话" : "Split into 2 turns");
        return;
      }

      updateProject((prev) => {
        const items = [...prev.items];
        items.splice(idx, 1, ...splitRes.items);
        return { ...prev, voiceCast: splitRes.voiceCast, items };
      });
      showToast(
        isZh
          ? `已智能拆分为 ${splitRes.items.length} 段对话`
          : `Auto-split into ${splitRes.items.length} turns`,
      );
    },
    [project.items, project.voiceCast, allVoices, defaultVoice, updateProject, showToast, isZh],
  );

  const importPreview = useMemo(
    () =>
      smartSplitPodcastScript({
        rawText: importRawText,
        mode: importMode,
        existingCast: project.voiceCast,
        allVoices,
        defaultVoice,
        defaultPauseMs: 350,
      }),
    [importRawText, importMode, project.voiceCast, allVoices, defaultVoice],
  );

  const handleApplySmartImport = useCallback(
    (strategy: "replace" | "append") => {
      if (importPreview.items.length === 0) return;
      stopPlayback();
      updateProject((prev) => ({
        ...prev,
        voiceCast: importPreview.voiceCast,
        items:
          strategy === "replace"
            ? importPreview.items
            : [
                ...prev.items,
                ...importPreview.items.map((it, idx) =>
                  idx === 0 && prev.items.length > 0
                    ? { ...it, pauseBeforeMs: 350 }
                    : it,
                ),
              ],
      }));
      setActiveTurnId(importPreview.items[0]?.id ?? null);
      setImportModalOpen(false);
      setImportRawText("");
      showToast(
        isZh
          ? `已智能拆入 ${importPreview.items.length} 段对话`
          : `Imported ${importPreview.items.length} dialogue turns`,
      );
    },
    [importPreview, stopPlayback, updateProject, showToast, isZh],
  );

  const handleOpenShownotesPreview = useCallback(async () => {
    setLoadingShownotesPreview(true);
    try {
      const { rendered, segs } = await buildMasterAudio();
      const html = buildPodcastShownotesHtml({
        title: project.title,
        audioDataUrl: `data:audio/wav;base64,${rendered.wavBase64}`,
        durationSec: rendered.durationSec,
        lufsLabel: normalizeLufs
          ? `${rendered.measuredLufs.toFixed(1)} LUFS`
          : isZh
            ? "原始响度"
            : "Original Loudness",
        cast: project.voiceCast.map((c) => ({
          name: c.name,
          color: c.color || "#14b8a6",
          voiceLabel: getVoiceLabel(c.voice),
        })),
        items: segs.map((s) => {
          const item = project.items.find((it) => it.id === s.itemId);
          const role = castMap.get(s.roleId);
          return {
            id: s.itemId,
            speakerName: role?.name || "Speaker",
            speakerColor: role?.color || "#14b8a6",
            text: stripEmotionTags(item?.text || ""),
            startSec: s.startSec,
            endSec: s.endSec,
          };
        }),
        locale,
      });
      setShownotesPreviewHtml(html);
    } catch (err) {
      showToast(
        `${isZh ? "生成预览失败" : "Preview failed"}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoadingShownotesPreview(false);
    }
  }, [
    buildMasterAudio,
    project,
    normalizeLufs,
    getVoiceLabel,
    castMap,
    locale,
    showToast,
    isZh,
  ]);

  const totalCharCount = useMemo(
    () => project.items.reduce((sum, it) => sum + it.text.trim().length, 0),
    [project.items],
  );

  const handleOpenScenariosFolder = useCallback(async () => {
    const dir = await getScenariosDirBridge("podcast");
    if (dir) {
      await openLocalPathBridge(dir);
    }
  }, []);

  // Dynamic speaker tracks (1 track per speaker in voiceCast)
  const speakerTracks = useMemo(
    () =>
      project.voiceCast.map((role, idx) => ({
        id: role.id,
        name: role.name || (isZh ? `说话人 ${idx + 1}` : `Speaker ${idx + 1}`),
        color: role.color || ROLE_COLORS[idx % ROLE_COLORS.length],
        muted: Boolean(mutedTracks[role.id]),
      })),
    [project.voiceCast, mutedTracks, isZh],
  );

  const timelineClips = useMemo<TimelineClipMeta[]>(() => {
    return timelineSegments.map((seg, idx) => {
      const item = project.items.find((it) => it.id === seg.itemId);
      const role = castMap.get(seg.roleId);
      const fp = item ? getTurnFingerprint(item) : "";
      const cached = turnCache[seg.itemId];
      const isCached = Boolean(cached && cached.fingerprint === fp);
      return {
        segment: seg,
        index: idx,
        speakerName: role?.name || "Speaker",
        text: item?.text || "",
        isCached,
        isSynthesizing: synthesizingTurnIds.has(seg.itemId),
        peaks: isCached ? cached.peaks : undefined,
      };
    });
  }, [timelineSegments, project.items, castMap, getTurnFingerprint, turnCache, synthesizingTurnIds]);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#111317] text-zinc-100 select-none">
      {/* Floating Glass Toast */}
      {toast && (
        <div className="pointer-events-none fixed left-1/2 top-6 z-[70] -translate-x-1/2 rounded-full border border-white/15 bg-zinc-900/90 px-4 py-2 text-xs font-medium text-zinc-100 shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}

      {/* Hidden file input for custom BGM */}
      <input
        ref={bgmInputRef}
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => void handleUploadCustomBgm(e)}
      />

      {/* TOP HEADER BAR */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#14171c] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              onBack();
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isZh ? "场景中心" : "Scenarios"}</span>
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <Mic className="h-4 w-4 shrink-0 text-teal-400" />
            <input
              type="text"
              value={project.title}
              onChange={(e) =>
                updateProject((prev) => ({ ...prev, title: e.target.value }))
              }
              className="w-64 truncate rounded-md bg-transparent px-1.5 py-1 text-sm font-semibold text-zinc-100 outline-none focus:bg-white/[0.06] sm:w-80 md:w-96"
              aria-label="Episode Title"
            />
          </div>

          {savedList.length > 0 && (
            <div className="hidden items-center gap-1 lg:flex">
              <select
                value={savedList.some((p) => p.id === project.id) ? project.id : ""}
                onChange={(e) => {
                  if (e.target.value) void handleOpenProject(e.target.value);
                }}
                className="max-w-[160px] truncate rounded-lg border border-white/10 bg-[#1a1e25] px-2 py-1 text-[11px] text-zinc-300 outline-none"
                title={isZh ? "切换已保存播客" : "Switch saved podcast"}
              >
                <option value="">
                  {isZh ? `历史播客 (${savedList.length})` : `Saved (${savedList.length})`}
                </option>
                {savedList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              {savedList.some((p) => p.id === project.id) && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrentProject()}
                  className="rounded-lg border border-white/10 bg-white/[0.04] p-1 text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-400"
                  title={isZh ? "删除当前已保存工程" : "Delete saved project"}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Cast Avatar Pills */}
          <div className="hidden items-center -space-x-1.5 sm:flex">
            {project.voiceCast.slice(0, 3).map((role) => (
              <span
                key={role.id}
                title={role.name}
                className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#14171c] text-[10px] font-bold text-zinc-950"
                style={{ backgroundColor: role.color || "#14b8a6" }}
              >
                {role.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          </div>

          <span className="hidden items-center gap-1.5 px-1.5 text-[11px] text-zinc-400 md:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${dirty ? "bg-amber-400" : "bg-emerald-400"}`}
            />
            {dirty
              ? isZh
                ? "未保存"
                : "Unsaved"
              : isZh
                ? "已同步"
                : "Synced"}
          </span>

          {onSwitchToChatView && (
            <button
              type="button"
              onClick={() => {
                stopPlayback();
                onSwitchToChatView(project);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
              title={
                isZh
                  ? "使用相同台词无损切换到聊天对话视图"
                  : "Switch seamlessly to Chat Dialogue view with the same script"
              }
            >
              <ArrowRightLeft className="h-3 w-3 text-teal-400" />
              <span className="hidden sm:inline">
                {isZh ? "聊天视图" : "Chat View"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleNewProject}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
            title={isZh ? "新建播客" : "New Episode"}
          >
            <FilePlus2 className="h-3.5 w-3.5" />
          </button>

          {inTauri && (
            <button
              type="button"
              onClick={() => void handleOpenScenariosFolder()}
              className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-300 transition hover:bg-white/[0.09] hover:text-white"
              title={isZh ? "打开播客工程目录" : "Open Podcast Folder"}
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const md = compileScenarioToMarkdownLocal(
                project,
                defaultVoice,
                defaultRate,
                defaultPitch,
              );
              onSaveAsDocument(project.title, md);
              showToast(isZh ? "已另存为普通 Markdown 文档" : "Saved as Markdown doc");
            }}
            className="hidden items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.09] hover:text-white xl:inline-flex"
          >
            <FileText className="h-3 w-3" />
            <span>{isZh ? "另存为文档" : "Save as Doc"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSaveProject()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-500/15 px-3 py-1.5 text-xs font-semibold text-teal-300 transition hover:bg-teal-500/25 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>{isZh ? "保存" : "Save"}</span>
          </button>
        </div>
      </header>

      {/* MIDDLE WORKSPACE: CENTER DIALOGUE STREAM + RIGHT INSPECTOR */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* CENTER: SCRIPT ACTION TOOLBAR + DRAGGABLE DIALOGUE CARDS */}
        <main className="flex flex-1 flex-col overflow-hidden">
          {/* Compact Studio Script Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#13161c] px-5 py-2 md:px-8">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/35 bg-teal-500/12 px-2.5 py-1 text-xs font-medium text-teal-200 transition hover:bg-teal-500/22"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>{isZh ? "粘贴长文 / 智能拆稿" : "Smart Paste & Split"}</span>
              </button>

              <select
                value=""
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  updateProject((prev) => ({
                    ...prev,
                    items: prev.items.map((it, idx) =>
                      idx === 0 ? it : { ...it, pauseBeforeMs: val },
                    ),
                  }));
                  showToast(
                    val < 0
                      ? isZh
                        ? `已统一设为插话重叠 ${val}ms`
                        : `Set all turns to ${val}ms overlap`
                      : isZh
                        ? `已统一设为句间停顿 ${val}ms`
                        : `Set all pauses to ${val}ms`,
                  );
                }}
                className="rounded-lg border border-white/10 bg-[#181c23] px-2 py-1 text-[11px] text-zinc-300 outline-none hover:border-white/20"
                title={isZh ? "批量设置全部句间停顿或插话重叠" : "Batch set all turn pauses"}
              >
                <option value="">{isZh ? "⏱ 统一停顿…" : "⏱ Batch pause…"}</option>
                <option value="-250">{isZh ? "紧凑插话 (-250ms)" : "Crosstalk (-250ms)"}</option>
                <option value="0">{isZh ? "无缝衔接 (0ms)" : "Tight cut (0ms)"}</option>
                <option value="200">{isZh ? "快节奏 (200ms)" : "Brisk (200ms)"}</option>
                <option value="350">{isZh ? "自然对谈 (350ms)" : "Natural (350ms)"}</option>
                <option value="650">{isZh ? "舒缓节奏 (650ms)" : "Relaxed (650ms)"}</option>
              </select>
            </div>

            <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              <span>
                {project.items.length} {isZh ? "段" : "turns"}
              </span>
              <span>·</span>
              <span>
                {totalCharCount} {isZh ? "字" : "chars"}
              </span>
              <span>·</span>
              <span>~{fmtMmSs(totalDurationSec)}</span>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 md:px-8">
          <div className="mx-auto max-w-3xl space-y-2.5">
            {project.items.map((item, idx) => {
              const role =
                (item.roleId ? castMap.get(item.roleId) : undefined) ??
                project.voiceCast[0];
              const roleColor = role?.color || "#14b8a6";
              const fp = getTurnFingerprint(item);
              const cached = turnCache[item.id];
              const isCached = Boolean(cached && cached.fingerprint === fp);
              const isSynth = synthesizingTurnIds.has(item.id);
              const isPlaying = playingTurnId === item.id;
              const isActive = activeTurnId === item.id;
              const dur = isCached
                ? cached.durationSec
                : estimateTurnDuration(item.text);

              return (
                <React.Fragment key={item.id}>
                  {/* Inter-turn Pause Pill */}
                  {idx > 0 && (
                    <div className="relative flex items-center justify-center py-0.5">
                      <div className="h-px flex-1 bg-white/[0.05]" />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingPauseTurnId((curr) =>
                            curr === item.id ? null : item.id,
                          )
                        }
                        className="mx-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#181c22] px-3 py-1 text-[11px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
                      >
                        <Clock className="h-3 w-3 text-zinc-500" />
                        <span>
                          {item.pauseBeforeMs < 0
                            ? isZh
                              ? "插话重叠"
                              : "Overlap"
                            : isZh
                              ? "换人自然停顿"
                              : "Turn pause"}{" "}
                          <strong
                            className={`font-mono ${
                              item.pauseBeforeMs < 0
                                ? "text-amber-300"
                                : "text-zinc-200"
                            }`}
                          >
                            {item.pauseBeforeMs}ms
                          </strong>
                        </span>
                        <Sliders className="h-2.5 w-2.5 text-zinc-500" />
                      </button>
                      <div className="h-px flex-1 bg-white/[0.05]" />

                      {editingPauseTurnId === item.id && (
                        <div className="absolute top-8 z-20 flex items-center gap-1 rounded-xl border border-white/15 bg-[#1b2028] p-1.5 shadow-xl">
                          {PAUSE_PRESETS.map((ms) => (
                            <button
                              key={ms}
                              type="button"
                              onClick={() => {
                                updateProject((prev) => ({
                                  ...prev,
                                  items: prev.items.map((it) =>
                                    it.id === item.id
                                      ? { ...it, pauseBeforeMs: ms }
                                      : it,
                                  ),
                                }));
                                setEditingPauseTurnId(null);
                              }}
                              className={`rounded-lg px-2 py-1 font-mono text-[11px] transition ${
                                item.pauseBeforeMs === ms
                                  ? "bg-teal-500 text-zinc-950 font-semibold"
                                  : "text-zinc-300 hover:bg-white/10"
                              }`}
                            >
                              {ms}ms
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Dialogue Turn Card */}
                  <div
                    ref={(el) => {
                      cardRefs.current[item.id] = el;
                    }}
                    draggable
                    onDragStart={() => setDraggedTurnId(item.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropTurn(item.id)}
                    onClick={() => {
                      setActiveTurnId(item.id);
                      const seg = timelineSegments.find((s) => s.itemId === item.id);
                      if (seg && !isPlayingAll) setPlayheadSec(seg.startSec);
                    }}
                    className={`group relative flex items-center gap-3 rounded-xl border px-4 py-3 transition ${
                      isActive
                        ? "bg-[#191d24] border-white/20"
                        : "border-white/[0.07] bg-[#14171d] hover:border-white/14"
                    }`}
                    style={
                      isActive
                        ? {
                            borderLeftWidth: "3px",
                            borderLeftColor: roleColor,
                          }
                        : undefined
                    }
                  >
                    {/* Drag Grip */}
                    <div
                      className="cursor-grab text-zinc-600 transition hover:text-zinc-300 active:cursor-grabbing"
                      title={isZh ? "拖拽调整顺序" : "Drag to reorder"}
                    >
                      <GripVertical className="h-4 w-4" />
                    </div>

                    {/* Speaker Badge + Editable Text */}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCycleTurnRole(item.id);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-medium transition hover:brightness-110"
                            style={{
                              color: roleColor,
                              backgroundColor: `${roleColor}18`,
                              borderColor: `${roleColor}40`,
                            }}
                            title={isZh ? "点击切换说话人" : "Click to switch speaker"}
                          >
                            <span>
                              {role?.name || "Speaker"} ·{" "}
                              {getVoiceLabel(role?.voice || defaultVoice)} (
                              {getEngineBadge(role?.voice || defaultVoice, isZh)})
                            </span>
                          </button>

                          {/* Per-turn Azure Speech Emotion Style Selector */}
                          {isAzureCloudVoice(role?.voice || defaultVoice) && (
                            <select
                              value={
                                typeof item.metadata?.emotion === "string"
                                  ? item.metadata.emotion
                                  : ""
                              }
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const emotion = e.target.value;
                                updateProject((prev) => ({
                                  ...prev,
                                  items: prev.items.map((it) =>
                                    it.id === item.id
                                      ? {
                                          ...it,
                                          metadata: {
                                            ...(it.metadata || {}),
                                            emotion: emotion || undefined,
                                          },
                                        }
                                      : it,
                                  ),
                                }));
                              }}
                              className="rounded-md border border-indigo-400/35 bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-200 outline-none hover:border-indigo-400/60"
                              title={isZh ? "Azure 情绪风格" : "Azure Emotion Style"}
                            >
                              {AZURE_STYLE_OPTIONS.map((opt) => (
                                <option
                                  key={opt.value || "default"}
                                  value={opt.value}
                                  className="bg-[#181c22] text-zinc-100"
                                >
                                  {isZh ? `情绪: ${opt.labelZh}` : `Emotion: ${opt.labelEn}`}
                                </option>
                              ))}
                            </select>
                          )}

                          {/* Per-turn Fish Audio Inline Emotion Tag Pills */}
                          {isFishAudioVoice(role?.voice || defaultVoice) && (
                            <div
                              className="flex flex-wrap items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {FISH_EMOTION_PRESETS.map((preset) => (
                                <button
                                  key={preset.tag}
                                  type="button"
                                  onClick={() => {
                                    updateProject((prev) => ({
                                      ...prev,
                                      items: prev.items.map((it) =>
                                        it.id === item.id
                                          ? {
                                              ...it,
                                              text: `${preset.tag} ${it.text}`.trim(),
                                            }
                                          : it,
                                      ),
                                    }));
                                  }}
                                  className="rounded border border-fuchsia-400/35 bg-fuchsia-500/12 px-1.5 py-0.5 text-[10px] text-fuchsia-200 transition hover:bg-fuchsia-500/25"
                                  title={
                                    isZh
                                      ? `插入 Fish Audio 情绪标签 ${preset.tag}`
                                      : `Insert Fish Audio emotion tag ${preset.tag}`
                                  }
                                >
                                  {isZh ? preset.labelZh : preset.labelEn}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveTurn(item.id, -1)}
                            className="rounded p-1 text-zinc-500 transition hover:bg-white/10 hover:text-zinc-200 disabled:opacity-25"
                            title={isZh ? "上移一段" : "Move up"}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === project.items.length - 1}
                            onClick={() => handleMoveTurn(item.id, 1)}
                            className="rounded p-1 text-zinc-500 transition hover:bg-white/10 hover:text-zinc-200 disabled:opacity-25"
                            title={isZh ? "下移一段" : "Move down"}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSplitTurn(item.id)}
                            disabled={item.text.trim().length < 16}
                            className="rounded p-1 text-zinc-500 transition hover:bg-indigo-500/15 hover:text-indigo-300 disabled:opacity-25"
                            title={isZh ? "智能拆分此段为多句对话" : "Split turn into multiple turns"}
                          >
                            <Scissors className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInsertTurnAfter(item.id)}
                            className="rounded p-1 text-zinc-500 transition hover:bg-teal-500/15 hover:text-teal-300"
                            title={isZh ? "在下方插入一段" : "Insert turn below"}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                          {project.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteTurn(item.id)}
                              className="rounded p-1 text-zinc-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                              title={isZh ? "删除此段" : "Delete turn"}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <textarea
                        value={item.text}
                        rows={Math.max(
                          1,
                          Math.min(
                            6,
                            Math.max(
                              item.text.split("\n").length,
                              Math.ceil(item.text.length / 44),
                            ),
                          ),
                        )}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateProject((prev) => ({
                            ...prev,
                            items: prev.items.map((it) =>
                              it.id === item.id ? { ...it, text: val } : it,
                            ),
                          }));
                        }}
                        placeholder={
                          isZh
                            ? "输入这一轮的播客台词，改哪句只重跑哪句…"
                            : "Enter dialogue turn… only edited turns re-synthesize"
                        }
                        className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-zinc-100 placeholder:text-zinc-600 outline-none select-text"
                      />

                      {/* Inline 1-click Auto-Split hint whenever a single card gets long or multi-line */}
                      {(item.text.includes("\n") || item.text.trim().length > 130) && (
                        <div
                          className="flex items-center justify-between rounded-lg border border-teal-500/25 bg-teal-500/[0.07] px-2.5 py-1 text-[11px] text-teal-200"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="flex items-center gap-1.5">
                            <Sparkles className="h-3 w-3 text-teal-400" />
                            {isZh
                              ? "检测到较长或多行文本，建议拆分为多段对谈"
                              : "Long or multi-line text detected — split into turns?"}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSplitTurn(item.id)}
                            className="rounded-md bg-teal-500/20 px-2 py-0.5 font-medium text-teal-200 transition hover:bg-teal-500/35"
                          >
                            {isZh ? "一键智能拆分" : "Auto-Split"}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Right Duration, Cache Indicator & Play Button */}
                    <div className="flex shrink-0 items-center gap-3 pl-2">
                      <div className="flex flex-col items-end">
                        <span className="font-mono text-xs font-medium text-zinc-300">
                          {fmtMmSs(dur)}
                        </span>
                        {isPlaying ? (
                          <div className="mt-1 flex h-3 items-center gap-[2px]">
                            {[0.4, 0.9, 0.6, 1, 0.5, 0.8, 0.3].map((h, i) => (
                              <span
                                key={i}
                                className="w-[2px] animate-pulse rounded-full"
                                style={{
                                  height: `${Math.round(h * 12)}px`,
                                  backgroundColor: roleColor,
                                }}
                              />
                            ))}
                          </div>
                        ) : (
                          <span className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-400">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isCached ? "bg-emerald-400" : "bg-zinc-600"
                              }`}
                            />
                            {isCached
                              ? isZh
                                ? "已缓存"
                                : "Cached"
                              : isZh
                                ? "待合成"
                                : "Pending"}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePlayTurn(item);
                        }}
                        disabled={isSynth || !item.text.trim()}
                        className="flex h-9 w-9 items-center justify-center rounded-full border transition disabled:opacity-40"
                        style={
                          isActive || isPlaying
                            ? {
                                backgroundColor: `${roleColor}26`,
                                borderColor: `${roleColor}80`,
                                color: roleColor,
                              }
                            : {
                                backgroundColor: "rgba(255,255,255,0.04)",
                                borderColor: "rgba(255,255,255,0.1)",
                                color: "#d4d4d8",
                              }
                        }
                        title={isZh ? "试听此段" : "Audition turn"}
                      >
                        {isSynth ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : isPlaying ? (
                          <Pause className="h-4 w-4 fill-current" />
                        ) : (
                          <Play className="ml-0.5 h-4 w-4 fill-current" />
                        )}
                      </button>
                    </div>
                  </div>
                </React.Fragment>
              );
            })}

            {/* Add Dialogue Turn Button */}
            <button
              type="button"
              onClick={handleAddTurn}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] py-3.5 text-xs font-medium text-zinc-400 transition hover:border-teal-500/40 hover:bg-teal-500/[0.04] hover:text-teal-300"
            >
              <Plus className="h-4 w-4" />
              <span>{isZh ? "添加一段对话" : "Add dialogue turn"}</span>
            </button>
          </div>
          </div>
        </main>

        {/* RIGHT INSPECTOR: CAST, AUDIO MASTERING & SHOWNOTES PREVIEW */}
        <aside className="w-72 shrink-0 overflow-y-auto border-l border-white/[0.07] bg-[#14171c] p-4 space-y-5 lg:w-80">
          {/* 1. Role & Mix Settings */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-zinc-300">
                {isZh ? "角色与混音设置" : "Cast & Voices"}
              </h2>
              <button
                type="button"
                onClick={handleAddRole}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-teal-400 transition hover:bg-teal-500/10"
              >
                <UserPlus className="h-3 w-3" />
                <span>{isZh ? "添加" : "Add"}</span>
              </button>
            </div>

            <div className="space-y-2">
              {project.voiceCast.map((role) => {
                const isExpanded = expandedRoleId === role.id;
                const roleColor = role.color || "#14b8a6";
                return (
                  <div
                    key={role.id}
                    className="rounded-xl border border-white/[0.08] bg-[#1a1e25] p-3 transition hover:border-white/15"
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        setExpandedRoleId(isExpanded ? null : role.id)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedRoleId(isExpanded ? null : role.id);
                        }
                      }}
                      className="flex cursor-pointer items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: roleColor }}
                          />
                          <span className="truncate text-xs font-semibold text-zinc-100">
                            {role.name}：{getVoiceLabel(role.voice)}
                          </span>
                        </div>
                        <div className="mt-0.5 pl-3.5 text-[11px] text-zinc-400">
                          {getEngineBadge(role.voice, isZh)} ·{" "}
                          {role.rate || "+0%"}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {project.voiceCast.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteRole(role.id);
                            }}
                            className="rounded p-1 text-zinc-500 transition hover:bg-rose-500/15 hover:text-rose-400"
                            title={isZh ? "删除此角色" : "Delete speaker"}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-zinc-500" />
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 space-y-2.5 border-t border-white/[0.07] pt-3">
                        <input
                          type="text"
                          value={role.name}
                          onChange={(e) => {
                            const name = e.target.value;
                            updateProject((prev) => ({
                              ...prev,
                              voiceCast: prev.voiceCast.map((c) =>
                                c.id === role.id ? { ...c, name } : c,
                              ),
                            }));
                          }}
                          className="w-full rounded-lg border border-white/10 bg-[#12151a] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-500/50"
                          placeholder={isZh ? "角色名称" : "Speaker name"}
                        />

                        <VoicePickerDropdown
                          voices={allVoices}
                          myVoices={myVoices}
                          favoriteVoices={favoriteVoices}
                          favoriteVoiceIds={favoriteVoiceIds}
                          recentVoices={recentVoices}
                          recommendedVoices={recommendedVoices}
                          otherVoices={otherVoices}
                          voiceAliases={voiceAliases}
                          locale={locale}
                          selectedVoice={role.voice}
                          onSelect={(voice) =>
                            updateProject((prev) => ({
                              ...prev,
                              voiceCast: prev.voiceCast.map((c) =>
                                c.id === role.id ? { ...c, voice } : c,
                              ),
                            }))
                          }
                          onPreview={onPreviewVoice}
                          onToggleFavorite={onToggleFavoriteVoice}
                          onOpenRecordMyVoice={onOpenRecordMyVoice}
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

                        {/* 5-step Rate Pills */}
                        <div className="flex items-center gap-1">
                          {RATE_PRESETS.map((rp) => {
                            const active = (role.rate || "+0%") === rp.value;
                            return (
                              <button
                                key={rp.value}
                                type="button"
                                onClick={() =>
                                  updateProject((prev) => ({
                                    ...prev,
                                    voiceCast: prev.voiceCast.map((c) =>
                                      c.id === role.id
                                        ? { ...c, rate: rp.value }
                                        : c,
                                    ),
                                  }))
                                }
                                className={`flex-1 rounded-md py-1 font-mono text-[10px] transition ${
                                  active
                                    ? "bg-teal-500 font-semibold text-zinc-950"
                                    : "bg-white/[0.05] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                                }`}
                              >
                                {rp.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 2. Audio Mastering: -16 LUFS & BGM Ducking */}
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold text-zinc-300">
              {isZh ? "音频特性" : "Audio Mastering"}
            </h2>

            {/* -16 LUFS Toggle */}
            <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#1a1e25] p-3">
              <div>
                <div className="text-xs font-semibold text-zinc-100">
                  {isZh ? "播客响度标准" : "Podcast Loudness"}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                  -16 LUFS · -1.0 dBTP
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={normalizeLufs}
                onClick={() => {
                  setNormalizeLufs((v) => !v);
                  setDirty(true);
                }}
                className={`relative h-6 w-11 rounded-full transition ${
                  normalizeLufs ? "bg-emerald-500" : "bg-zinc-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${
                    normalizeLufs ? "left-[22px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>

            {/* BGM & Auto-Ducking Card */}
            <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1a1e25] p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-zinc-100">
                    {isZh ? "背景音乐" : "Background Music"} ·{" "}
                    {bgmPreset === "custom"
                      ? customBgmName || (isZh ? "自定义" : "Custom")
                      : PODCAST_BGM_PRESETS.find((p) => p.id === bgmPreset)
                          ?.names[locale]}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-400">
                    {isZh ? "片头 · 说话自动压低" : "Intro · Auto-duck on speech"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => bgmInputRef.current?.click()}
                  className="rounded-lg border border-white/10 bg-white/[0.05] p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
                  title={isZh ? "导入本地 BGM 音频" : "Import custom BGM audio"}
                >
                  <Upload className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* BGM Preset Pills */}
              <div className="grid grid-cols-2 gap-1.5">
                {PODCAST_BGM_PRESETS.map((preset) => {
                  const active = bgmPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setBgmPreset(preset.id);
                        setDirty(true);
                      }}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                        active
                          ? "border-indigo-400/60 bg-indigo-500/20 text-indigo-200"
                          : "border-white/[0.06] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-200"
                      }`}
                    >
                      {preset.names[locale]}
                    </button>
                  );
                })}
              </div>

              {/* Ducking dB Slider */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setBgmMuted((m) => !m)}
                  className="text-zinc-400 transition hover:text-zinc-200"
                  title={bgmMuted ? "Unmute BGM" : "Mute BGM"}
                >
                  {bgmMuted || bgmPreset === "none" ? (
                    <VolumeX className="h-4 w-4 text-zinc-500" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-indigo-400" />
                  )}
                </button>
                <input
                  type="range"
                  min={-28}
                  max={-6}
                  step={1}
                  disabled={bgmPreset === "none" || bgmMuted}
                  value={bgmDuckDb}
                  onChange={(e) => {
                    setBgmDuckDb(Number(e.target.value));
                    setDirty(true);
                  }}
                  className="h-1.5 flex-1 cursor-pointer accent-indigo-400 disabled:opacity-40"
                />
                <span className="w-11 text-right font-mono text-[11px] text-zinc-300">
                  {bgmDuckDb} dB
                </span>
              </div>
            </div>
          </section>

          {/* 3. Shownotes Webpage Card Preview */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-zinc-300">
                {isZh ? "Shownotes 网页卡片预览" : "Shownotes Card Preview"}
              </h2>
              <span className="inline-flex items-center gap-1 text-[10px] text-teal-400">
                <Eye className="h-3 w-3" />
                {isZh ? "点击预览" : "Click to preview"}
              </span>
            </div>
            <div
              role="button"
              tabIndex={0}
              onClick={() => void handleOpenShownotesPreview()}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleOpenShownotesPreview();
              }}
              className="group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#1a1e25] p-3 transition hover:border-teal-500/40"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="line-clamp-2 text-xs font-semibold leading-snug text-zinc-100">
                  {project.title}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                  {loadingShownotesPreview ? (
                    <Loader2 className="h-3 w-3 animate-spin text-teal-400" />
                  ) : (
                    <Headphones className="h-3 w-3 text-teal-400" />
                  )}
                  <span>
                    {loadingShownotesPreview
                      ? isZh
                        ? "正在生成预览…"
                        : "Rendering preview…"
                      : `${cachedTurnCount}/${project.items.length} ${isZh ? "已缓存" : "cached"}`}
                  </span>
                </div>
              </div>
              <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-teal-500/30 bg-gradient-to-br from-teal-500/25 via-indigo-500/20 to-amber-500/20 text-teal-300">
                <Mic className="h-5 w-5" />
                <span className="mt-0.5 font-mono text-[9px]">
                  {fmtMmSs(totalDurationSec)}
                </span>
              </div>
            </div>
          </section>
        </aside>
      </div>

      {/* BOTTOM OPENFILM-STYLE NLE 4-TRACK TIMELINE */}
      <section className="shrink-0">
        <PodcastTimeline
          locale={locale}
          isZh={isZh}
          totalDurationSec={totalDurationSec}
          playheadSec={playheadSec}
          isPlaying={isPlayingAll}
          isPreparingPlay={isPreparingPlay}
          synthProgress={synthProgress}
          liveLevel={liveLevel}
          speakerTracks={speakerTracks}
          bgmMuted={bgmMuted}
          bgmPreset={bgmPreset}
          bgmDuckDb={bgmDuckDb}
          bgmPeaks={bgmPeaks}
          sfxClips={sfxClips}
          sfxMuted={sfxMuted}
          clips={timelineClips}
          activeTurnId={activeTurnId}
          cachedCount={cachedTurnCount}
          totalTurnCount={project.items.length}
          onTogglePlay={() => void handleTogglePlayAll()}
          onSeek={(sec, restartIfPlaying) => {
            setPlayheadSec(sec);
            if (masterAudioRef.current && isPlayingAll) {
              masterAudioRef.current.currentTime = Math.max(
                0,
                Math.min(masterAudioRef.current.duration || totalDurationSec, sec),
              );
            } else if (restartIfPlaying) {
              void handleTogglePlayAll(sec);
            }
          }}
          onSelectClip={(itemId, startSec) => {
            setActiveTurnId(itemId);
            setPlayheadSec(startSec);
            cardRefs.current[itemId]?.scrollIntoView({
              behavior: "smooth",
              block: "nearest",
            });
          }}
          onPlayClip={(itemId, startSec) => {
            setActiveTurnId(itemId);
            setPlayheadSec(startSec);
            const item = project.items.find((it) => it.id === itemId);
            if (item) void handlePlayTurn(item);
          }}
          onToggleSpeakerMute={(roleId) => {
            const willMute = !mutedTracks[roleId];
            setMutedTracks((prev) => ({
              ...prev,
              [roleId]: willMute,
            }));
            if (willMute && playingTurnId) {
              const playingItem = project.items.find((it) => it.id === playingTurnId);
              if ((playingItem?.roleId || project.voiceCast[0]?.id) === roleId) {
                stopPlayback();
              }
            }
          }}
          onToggleBgmMute={() => setBgmMuted((m) => !m)}
          onToggleSfxMute={() => setSfxMuted((m) => !m)}
          onAddSfxClip={handleAddSfxClip}
          onMoveSfxClip={(clipId, newStartSec) => {
            setSfxClips((prev) =>
              prev.map((c) =>
                c.id === clipId ? { ...c, startSec: newStartSec } : c,
              ),
            );
            setDirty(true);
          }}
          onDeleteSfxClip={(clipId) => {
            delete customSfxBuffersRef.current[clipId];
            setSfxClips((prev) => prev.filter((c) => c.id !== clipId));
            setDirty(true);
          }}
          onPreviewSfxPreset={handlePreviewSfxPreset}
          onPreviewSfxClip={handlePreviewSfxClip}
          onDropBgmFile={(file) => void loadCustomBgmFile(file)}
          onDropSfxFile={(file, atSec) => void handleDropSfxFile(file, atSec)}
          onSynthesizeAll={() => void handleSynthesizeAllOnly()}
          onAdjustPause={(itemId, pauseBeforeMs) => {
            updateProject((prev) => ({
              ...prev,
              items: prev.items.map((it) =>
                it.id === itemId ? { ...it, pauseBeforeMs } : it,
              ),
            }));
          }}
          onReorderClip={(fromItemId, toItemId) => {
            if (fromItemId === toItemId) return;
            updateProject((prev) => {
              const items = [...prev.items];
              const fromIdx = items.findIndex((i) => i.id === fromItemId);
              const toIdx = items.findIndex((i) => i.id === toItemId);
              if (fromIdx < 0 || toIdx < 0) return prev;
              const [moved] = items.splice(fromIdx, 1);
              items.splice(toIdx, 0, moved);
              return { ...prev, items };
            });
          }}
        />

        {/* BOTTOM ACTION BAR */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] bg-[#14171c] px-4 py-2.5">
          <div className="flex items-center gap-3 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              {cachedTurnCount}/{project.items.length}{" "}
              {isZh ? "句命中缓存" : "turns cached"}
            </span>
            <span>·</span>
            <span className="font-mono">
              {normalizeLufs ? "-16 LUFS" : "Raw"} ·{" "}
              {bgmPreset === "none" ? "No BGM" : `Duck ${bgmDuckDb} dB`}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {inTauri && (
              <button
                type="button"
                onClick={() => void handleExportSplitMp3()}
                disabled={exportingSplit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.09] disabled:opacity-50"
                title={
                  isZh
                    ? "按每段对话拆分为独立 MP3 文件 + manifest.json"
                    : "Split into per-turn MP3 files + manifest.json"
                }
              >
                {exportingSplit ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Layers className="h-3.5 w-3.5 text-zinc-400" />
                )}
                <span>{isZh ? "按段拆分 MP3" : "Split MP3s"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleExportMasterMp3()}
              disabled={exportingMaster}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-4 py-2 text-xs font-semibold text-zinc-950 shadow-sm transition hover:bg-teal-400 disabled:opacity-50"
            >
              {exportingMaster ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>
                {isZh
                  ? `导出播客 MP3${normalizeLufs ? " (-16 LUFS)" : ""}`
                  : `Export Podcast MP3${normalizeLufs ? " (-16 LUFS)" : ""}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportShownotesHtml()}
              disabled={exportingShownotes}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/[0.1] disabled:opacity-50"
            >
              {exportingShownotes ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5 text-zinc-300" />
              )}
              <span>{isZh ? "导出 Shownotes 网页" : "Export Shownotes HTML"}</span>
            </button>
          </div>
        </footer>
      </section>
      {/* SMART ARTICLE / SCRIPT AUTO-SPLIT MODAL */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImportModalOpen(false);
          }}
        >
          <div className="flex w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#151921] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <ClipboardPaste className="h-4 w-4 text-teal-400" />
                <h3 className="text-sm font-semibold text-zinc-100">
                  {isZh ? "粘贴大段文章 / 剧本智能拆稿" : "Smart Paste & Auto-Split Script"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  {
                    id: "auto" as const,
                    label: isZh
                      ? "智能识别（自动识别 主播：/嘉宾：或按句拆分）"
                      : "Auto-detect speakers or split sentences",
                  },
                  {
                    id: "alternate-article" as const,
                    label: isZh ? "大段文章 → 多人轮流对谈" : "Article → Alternate speakers",
                  },
                  {
                    id: "single-speaker" as const,
                    label: isZh ? "大段文章 → 单人分段" : "Article → Single speaker",
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setImportMode(opt.id)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      importMode === opt.id
                        ? "border-teal-400/60 bg-teal-500/20 text-teal-200"
                        : "border-white/10 bg-white/[0.03] text-zinc-400 hover:bg-white/[0.07]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <textarea
                value={importRawText}
                onChange={(e) => setImportRawText(e.target.value)}
                rows={9}
                autoFocus
                placeholder={
                  isZh
                    ? "直接粘贴整篇公众号文章、博客长文，或带角色前缀的对话稿：\n\n主播：欢迎来到本期节目，今天聊聊 AI 音频工具。\n嘉宾：没错，我觉得最重要的是把复杂操作藏起来，三步就能出成品。\n嘉宾2：同意！还能直接拖音效和自动压低 BGM。"
                    : "Paste a full article, blog post, or speaker-prefixed script:\n\nHost: Welcome back! Today we're talking about AI audio studios.\nGuest: Right—the best tools make multitrack editing feel effortless."
                }
                className="w-full resize-none rounded-xl border border-white/10 bg-[#0e1116] p-3.5 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-teal-500/50 select-text"
              />

              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>
                  {importPreview.items.length > 0
                    ? isZh
                      ? `预计拆分为 ${importPreview.items.length} 段对话 · 涉及 ${importPreview.voiceCast.length} 位角色${
                          importPreview.detectedSpeakerLines >= 2
                            ? "（已自动识别角色前缀）"
                            : ""
                        }`
                      : `Will split into ${importPreview.items.length} turns · ${importPreview.voiceCast.length} speakers`
                    : isZh
                      ? "粘贴任意文本即可实时预览拆分结果"
                      : "Paste text above to preview auto-split count"}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] bg-[#12151b] px-5 py-3">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={importPreview.items.length === 0}
                onClick={() => handleApplySmartImport("append")}
                className="rounded-lg border border-teal-500/40 bg-teal-500/15 px-3.5 py-1.5 text-xs font-medium text-teal-200 transition hover:bg-teal-500/25 disabled:opacity-40"
              >
                {isZh ? "追加到末尾" : "Append Turns"}
              </button>
              <button
                type="button"
                disabled={importPreview.items.length === 0}
                onClick={() => handleApplySmartImport("replace")}
                className="rounded-lg bg-teal-500 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-teal-400 disabled:opacity-40"
              >
                {isZh ? "替换当前稿件" : "Replace Script"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP SHOWNOTES LIVE PREVIEW MODAL */}
      {shownotesPreviewHtml && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShownotesPreviewHtml(null);
          }}
        >
          <div className="flex h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#11141a] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <Eye className="h-4 w-4 text-teal-400" />
                <span>{isZh ? "Shownotes 独立网页实时预览" : "Shownotes Live Preview"}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportShownotesHtml()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-teal-400"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{isZh ? "导出 HTML 文件" : "Export HTML"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShownotesPreviewHtml(null)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe
              title="Shownotes Preview"
              srcDoc={shownotesPreviewHtml}
              className="h-full w-full flex-1 border-0 bg-[#0d1014]"
            />
          </div>
        </div>
      )}
    </div>
  );
};
