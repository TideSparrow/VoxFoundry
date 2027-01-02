import { isTauriRuntime } from "./ttsBridge";
import type { DocumentBlock } from "./types";

export type ScenarioCategory = "all" | "creation" | "learning" | "dev" | "family";

export type ScenarioKind =
  | "wechat-dialogue"
  | "podcast"
  | "video-dubbing"
  | "short-video"
  | "blog-audio"
  | "shadowing"
  | "audiobook"
  | "quick-read-queue"
  | "ppt-demo"
  | "game-npc"
  | "family-story"
  | "screenlife"
  | "mcp-recipes";

export interface ScenarioVoiceCast {
  id: string;
  name: string;
  voice: string;
  rate?: string | null;
  pitch?: string | null;
  color?: string | null;
}

export interface ScenarioItem {
  id: string;
  roleId?: string | null;
  label?: string | null;
  text: string;
  pauseBeforeMs: number;
  voice?: string | null;
  rate?: string | null;
  pitch?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ScenarioRules {
  silenceTrimMs?: number | null;
  shadowingGapMultiplier?: number | null;
  targetLufs?: number | null;
  autoDialogueVoices: boolean;
  pronunciationPack?: string | null;
}

export interface ScenarioProject {
  id: string;
  kind: ScenarioKind | string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  voiceCast: ScenarioVoiceCast[];
  items: ScenarioItem[];
  rules: ScenarioRules;
  exportProfile: string;
}

export interface ScenarioProjectSummary {
  id: string;
  kind: ScenarioKind | string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  itemCount: number;
  voiceCount: number;
  exportProfile: string;
}

export interface CompiledScenarioResult {
  markdown: string;
  blocks: DocumentBlock[];
}

const WEB_STORAGE_KEY = "voxfoundry_scenario_projects_v1";

function loadWebProjects(): ScenarioProject[] {
  try {
    const raw = localStorage.getItem(WEB_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveWebProjects(projects: ScenarioProject[]): void {
  try {
    localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // ignore quota errors in web preview
  }
}

export function compileScenarioToMarkdownLocal(
  project: ScenarioProject,
  defaultVoice: string,
  _defaultRate = "+0%",
  _defaultPitch = "+0Hz",
): string {
  const castMap = new Map(project.voiceCast.map((c) => [c.id, c]));
  const lines: string[] = [];

  for (const item of project.items) {
    const trimmed = item.text.trim();
    if (!trimmed) continue;
    const role = item.roleId ? castMap.get(item.roleId) : undefined;
    let itemVoice = ((item.voice && item.voice.trim()) || role?.voice || defaultVoice).trim();
    const emotion =
      typeof item.metadata?.emotion === "string" ? item.metadata.emotion.trim() : "";
    if (emotion && itemVoice.startsWith("azure:")) {
      const base = itemVoice.split("@")[0];
      itemVoice = `${base}@${emotion}`;
    }

    lines.push(`<!-- voice: ${itemVoice} -->`);
    if (item.pauseBeforeMs > 0) {
      lines.push(`<!-- pause: ${item.pauseBeforeMs}ms -->`);
    }
    lines.push(trimmed);
    lines.push("");
  }

  return lines.join("\n").trim();
}

export async function getScenariosDirBridge(
  kind?: string,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("get_scenarios_dir", { kind: kind ?? null });
}

export async function listScenarioProjects(
  kind?: string,
): Promise<ScenarioProjectSummary[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ScenarioProjectSummary[]>("list_scenario_projects", {
      kind: kind ?? null,
    });
  }
  const all = loadWebProjects();
  const filtered = kind ? all.filter((p) => p.kind === kind) : all;
  return filtered
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .map((p) => ({
      id: p.id,
      kind: p.kind,
      title: p.title,
      createdAtMs: p.createdAtMs,
      updatedAtMs: p.updatedAtMs,
      itemCount: p.items.length,
      voiceCount: p.voiceCast.length,
      exportProfile: p.exportProfile,
    }));
}

export async function getScenarioProject(
  kind: string,
  id: string,
): Promise<ScenarioProject | null> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ScenarioProject | null>("get_scenario_project", { kind, id });
  }
  return loadWebProjects().find((p) => p.kind === kind && p.id === id) ?? null;
}

export async function saveScenarioProject(
  project: ScenarioProject,
): Promise<ScenarioProject> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<ScenarioProject>("save_scenario_project", { project });
  }
  const now = Date.now();
  const saved: ScenarioProject = {
    ...project,
    id: project.id || `scn-${now}`,
    createdAtMs: project.createdAtMs || now,
    updatedAtMs: now,
  };
  const all = loadWebProjects().filter(
    (p) => !(p.kind === saved.kind && p.id === saved.id),
  );
  all.unshift(saved);
  saveWebProjects(all);
  return saved;
}

export async function deleteScenarioProject(
  kind: string,
  id: string,
): Promise<boolean> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<boolean>("delete_scenario_project", { kind, id });
  }
  const all = loadWebProjects();
  const next = all.filter((p) => !(p.kind === kind && p.id === id));
  saveWebProjects(next);
  return next.length !== all.length;
}

export async function compileScenarioProject(
  project: ScenarioProject,
  defaultVoice: string,
  defaultRate = "+0%",
  defaultPitch = "+0Hz",
): Promise<CompiledScenarioResult> {
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<CompiledScenarioResult>("compile_scenario_project", {
      project,
      defaultVoice,
      defaultRate,
      defaultPitch,
    });
  }
  const markdown = compileScenarioToMarkdownLocal(
    project,
    defaultVoice,
    defaultRate,
    defaultPitch,
  );
  const blocks: DocumentBlock[] = project.items
    .filter((item) => item.text.trim().length > 0)
    .map((item, idx) => {
      const role = project.voiceCast.find((c) => c.id === item.roleId);
      return {
        id: `blk-${String(idx + 1).padStart(3, "0")}`,
        index: idx,
        kind: { type: "paragraph" },
        rawMarkdown: item.text.trim(),
        plainText: item.text.trim(),
        voice: item.voice || role?.voice || defaultVoice,
        rate: item.rate || role?.rate || defaultRate,
        pitch: item.pitch || role?.pitch || defaultPitch,
        contentHash: `web-${idx}-${item.text.length}`,
        pauseBeforeMs: item.pauseBeforeMs,
      };
    });
  return { markdown, blocks };
}

export interface DialogueMp4Frame {
  pngBase64: string;
  durationSecs: number;
}

export async function exportDialogueMp4Bridge(params: {
  fileName: string;
  frames: DialogueMp4Frame[];
  audioBase64: string;
  defaultExportDir?: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("MP4 export requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("export_dialogue_mp4", {
    input: {
      fileName: params.fileName,
      frames: params.frames,
      audioBase64: params.audioBase64,
      defaultExportDir: params.defaultExportDir ?? null,
    },
  });
}

export interface SplitAudioRange {
  id: string;
  fileName: string;
  startSecs: number;
  endSecs: number;
}

export interface ExportSplitMp3BatchResult {
  folderPath: string;
  files: string[];
  manifestPath: string;
}

export async function exportSplitMp3BatchBridge(params: {
  folderName: string;
  audioBase64: string;
  ranges: SplitAudioRange[];
  outputDir?: string;
}): Promise<ExportSplitMp3BatchResult> {
  if (!isTauriRuntime()) {
    throw new Error("Batch MP3 split export requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportSplitMp3BatchResult>("export_split_mp3_batch", {
    input: {
      folderName: params.folderName,
      audioBase64: params.audioBase64,
      ranges: params.ranges,
      outputDir: params.outputDir ?? null,
    },
  });
}

export interface ExportPodcastMasterResult {
  path: string;
  format: "mp3" | "wav" | string;
  transcodedMp3: boolean;
}

export async function exportPodcastMasterAudioBridge(params: {
  targetPath: string;
  wavBase64: string;
  bitrateKbps?: number;
}): Promise<ExportPodcastMasterResult> {
  if (!isTauriRuntime()) {
    throw new Error("Master audio transcode requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportPodcastMasterResult>("export_podcast_master_audio", {
    input: {
      targetPath: params.targetPath,
      wavBase64: params.wavBase64,
      bitrateKbps: params.bitrateKbps ?? 192,
    },
  });
}

export interface AssembledBeatTiming {
  id: string;
  startSecs: number;
  endSecs: number;
  durationSecs: number;
}

export interface AssembleShortVideoResult {
  audioBase64: string;
  totalDurationSecs: number;
  timings: AssembledBeatTiming[];
}

export async function assembleShortVideoAudioBridge(params: {
  segments: Array<{
    id: string;
    audioBase64: string;
    pauseBeforeMs: number;
  }>;
  silenceTrimMs?: number | null;
}): Promise<AssembleShortVideoResult> {
  if (!isTauriRuntime()) {
    throw new Error("MP3 assembly requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<AssembleShortVideoResult>("assemble_short_video_audio", {
    input: {
      segments: params.segments,
      silenceTrimMs: params.silenceTrimMs ?? null,
    },
  });
}

export interface ExportShortVideoBundleResult {
  folderPath: string;
  mp3Path: string;
  srtPath: string;
  assPath: string | null;
}

export async function exportShortVideoBundleBridge(params: {
  folderName: string;
  baseFileName: string;
  audioBase64: string;
  srtContent: string;
  assContent?: string;
  outputDir?: string;
}): Promise<ExportShortVideoBundleResult> {
  if (!isTauriRuntime()) {
    throw new Error("Bundle export requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportShortVideoBundleResult>("export_short_video_bundle", {
    input: {
      folderName: params.folderName,
      baseFileName: params.baseFileName,
      audioBase64: params.audioBase64,
      srtContent: params.srtContent,
      assContent: params.assContent ?? null,
      outputDir: params.outputDir ?? null,
    },
  });
}

export interface ExportAudiobookChapterItem {
  id: string;
  index: number;
  title: string;
  fileName: string;
  audioBase64: string;
  durationSecs: number;
  wordCount: number;
}

export interface ExportAudiobookChaptersResult {
  folderPath: string;
  files: string[];
  manifestPath: string;
  offlineHtmlPath: string | null;
}

export async function exportAudiobookChaptersBridge(params: {
  folderName: string;
  bookTitle: string;
  author?: string;
  chapters: ExportAudiobookChapterItem[];
  offlinePlayerHtml?: string;
  outputDir?: string;
}): Promise<ExportAudiobookChaptersResult> {
  if (!isTauriRuntime()) {
    throw new Error("Audiobook chapter folder export requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportAudiobookChaptersResult>("export_audiobook_chapters", {
    input: {
      folderName: params.folderName,
      bookTitle: params.bookTitle,
      author: params.author ?? "",
      chapters: params.chapters,
      offlinePlayerHtml: params.offlinePlayerHtml ?? null,
      outputDir: params.outputDir ?? null,
    },
  });
}

export interface ExportPptSlideItem {
  id: string;
  index: number;
  title: string;
  fileName: string;
  audioBase64: string;
  durationSecs: number;
  script?: string;
}

export interface ExportPptSlidesResult {
  folderPath: string;
  files: string[];
  manifestPath: string;
  fullMp3Path: string | null;
  fullSrtPath: string | null;
}

export async function exportPptSlidesBridge(params: {
  folderName: string;
  deckTitle: string;
  slides: ExportPptSlideItem[];
  fullAudioBase64?: string;
  fullSrtContent?: string;
  outputDir?: string;
}): Promise<ExportPptSlidesResult> {
  if (!isTauriRuntime()) {
    throw new Error("Per-slide MP3 export requires the VoxFoundry desktop app.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExportPptSlidesResult>("export_ppt_slides", {
    input: {
      folderName: params.folderName,
      deckTitle: params.deckTitle,
      slides: params.slides.map((s) => ({
        ...s,
        script: s.script ?? "",
      })),
      fullAudioBase64: params.fullAudioBase64 ?? null,
      fullSrtContent: params.fullSrtContent ?? null,
      outputDir: params.outputDir ?? null,
    },
  });
}
