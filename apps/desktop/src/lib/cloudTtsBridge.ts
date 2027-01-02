import { invoke } from "@tauri-apps/api/core";
import type {
  CloudCloneResult,
  CloudProviderId,
  CloudProviderTestResult,
  CloudTtsConfig,
  CloudVoiceDesignResult,
  VoiceInfo,
} from "./types";

const CLOUD_PREFIXES = [
  "fal:",
  "doubao:",
  "elevenlabs:",
  "openai:",
  "minimax:",
  "azure:",
  "fish:",
];

export function isCloudVoice(shortName: string): boolean {
  const s = shortName.trim();
  return CLOUD_PREFIXES.some((p) => s.startsWith(p));
}

export function getCloudProviderFromVoice(shortName: string): CloudProviderId | null {
  const s = shortName.trim();
  if (s.startsWith("fal:")) return "fal";
  if (s.startsWith("doubao:")) return "doubao";
  if (s.startsWith("elevenlabs:")) return "elevenlabs";
  if (s.startsWith("minimax:")) return "minimax";
  if (s.startsWith("fish:")) return "fish";
  if (s.startsWith("openai:")) return "openai";
  if (s.startsWith("azure:")) return "azure";
  return null;
}

export function getCloudProviderLabel(
  provider: CloudProviderId,
  locale: string
): string {
  const isZh = locale === "zh-CN";
  switch (provider) {
    case "fal":
      return isZh ? "fal.ai 聚合网关" : "fal.ai Gateway";
    case "doubao":
      return isZh ? "豆包语音大模型 (Seed TTS)" : "Doubao Seed TTS";
    case "elevenlabs":
      return "ElevenLabs";
    case "minimax":
      return "MiniMax Speech";
    case "fish":
      return "Fish Audio";
    case "openai":
      return "OpenAI TTS";
    case "azure":
      return "Azure Speech";
  }
}

export function getCloudProviderBadge(
  shortName: string,
  locale: string
): { provider: CloudProviderId; label: string; className: string } | null {
  const provider = getCloudProviderFromVoice(shortName);
  if (!provider) return null;
  const isZh = locale === "zh-CN";
  switch (provider) {
    case "fal":
      return {
        provider,
        label: "fal.ai",
        className: "bg-sky-500/15 text-sky-400 border-sky-500/25",
      };
    case "doubao":
      return {
        provider,
        label: isZh ? "豆包" : "Doubao",
        className: "bg-amber-500/15 text-amber-400 border-amber-500/25",
      };
    case "elevenlabs":
      return {
        provider,
        label: "11Labs",
        className: "bg-violet-500/15 text-violet-400 border-violet-500/25",
      };
    case "minimax":
      return {
        provider,
        label: "MiniMax",
        className: "bg-rose-500/15 text-rose-400 border-rose-500/25",
      };
    case "fish":
      return {
        provider,
        label: "Fish",
        className: "bg-cyan-500/15 text-cyan-400 border-cyan-500/25",
      };
    case "openai":
      return {
        provider,
        label: "OpenAI",
        className: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
      };
    case "azure":
      return {
        provider,
        label: "Azure",
        className: "bg-blue-500/15 text-blue-400 border-blue-500/25",
      };
  }
}

export function isFishAudioVoice(shortName: string): boolean {
  return shortName.trim().startsWith("fish:");
}

export function isAzureCloudVoice(shortName: string): boolean {
  return shortName.trim().startsWith("azure:");
}

/**
 * Strip inline Fish Audio emotion tags like `[sigh]`, `[whispering]`, `[温柔缓慢]`
 * for clean display in preview/subtitles.
 */
export function stripEmotionTags(input: string): string {
  return input.replace(/\[[^\]\n[]{1,28}\]\s?/g, "").trim();
}

export const AZURE_STYLE_OPTIONS: Array<{
  value: string;
  labelZh: string;
  labelEn: string;
}> = [
  { value: "", labelZh: "默认（自然）", labelEn: "Default (Natural)" },
  { value: "gentle", labelZh: "温柔 (gentle)", labelEn: "Gentle" },
  { value: "calm", labelZh: "沉稳 (calm)", labelEn: "Calm" },
  { value: "cheerful", labelZh: "欢快 (cheerful)", labelEn: "Cheerful" },
  { value: "sad", labelZh: "悲伤 (sad)", labelEn: "Sad" },
  { value: "angry", labelZh: "愤怒 (angry)", labelEn: "Angry" },
  { value: "affectionate", labelZh: "亲切 (affectionate)", labelEn: "Affectionate" },
  { value: "narration-relaxed", labelZh: "轻松旁白 (narration)", labelEn: "Narration Relaxed" },
  { value: "serious", labelZh: "严肃 (serious)", labelEn: "Serious" },
  { value: "depressed", labelZh: "低落 (depressed)", labelEn: "Depressed" },
];

export const FISH_EMOTION_PRESETS: Array<{
  tag: string;
  labelZh: string;
  labelEn: string;
}> = [
  { tag: "[温柔缓慢]", labelZh: "温柔缓慢", labelEn: "Gentle & Slow" },
  { tag: "[sigh]", labelZh: "叹气", labelEn: "Sigh" },
  { tag: "[whispering]", labelZh: "耳语", labelEn: "Whisper" },
  { tag: "[laughs]", labelZh: "轻笑", labelEn: "Laugh" },
  { tag: "[excited]", labelZh: "激动", labelEn: "Excited" },
  { tag: "[sad]", labelZh: "悲伤", labelEn: "Sad" },
];

export function defaultCloudTtsConfig(): CloudTtsConfig {
  return {
    openai: {
      enabled: false,
      apiKey: "",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini-tts",
    },
    minimax: {
      enabled: false,
      apiKey: "",
      groupId: "",
      baseUrl: "https://api.minimaxi.com/v1",
      model: "speech-02-hd",
    },
    azure: {
      enabled: false,
      apiKey: "",
      region: "eastus",
      customEndpoint: "",
      defaultStyle: "",
      styleDegree: 1.0,
    },
    fish: {
      enabled: false,
      apiKey: "",
      baseUrl: "https://api.fish.audio",
      model: "s1",
      customVoices: [],
    },
    doubao: {
      enabled: false,
      mode: "volcengine",
      apiKey: "",
      appId: "",
      resourceId: "seed-tts-2.0",
      baseUrl: "https://openspeech.bytedance.com/api/v3/tts/unidirectional",
      falModel: "bytedance/seed-tts/v3",
      voiceInstruction: "",
      customVoices: [],
    },
    elevenlabs: {
      enabled: false,
      apiKey: "",
      baseUrl: "https://api.elevenlabs.io",
      modelId: "eleven_multilingual_v2",
      stability: 0.5,
      similarityBoost: 0.75,
      customVoices: [],
    },
    fal: {
      enabled: false,
      apiKey: "",
      defaultModel: "bytedance/seed-tts/v3",
      enabledModels: [
        "bytedance/seed-tts/v3",
        "fal-ai/minimax/speech-02-hd",
        "fal-ai/elevenlabs/tts/multilingual-v2",
        "fal-ai/elevenlabs/tts/eleven-v3",
      ],
      voiceInstruction: "",
      customVoices: [],
    },
  };
}

export async function getCloudTtsConfigBridge(): Promise<CloudTtsConfig> {
  try {
    return await invoke<CloudTtsConfig>("get_cloud_tts_config");
  } catch {
    return defaultCloudTtsConfig();
  }
}

export async function saveCloudTtsConfigBridge(
  config: CloudTtsConfig
): Promise<CloudTtsConfig> {
  return await invoke<CloudTtsConfig>("save_cloud_tts_config", { config });
}

export async function listCloudVoicesBridge(): Promise<VoiceInfo[]> {
  try {
    return await invoke<VoiceInfo[]>("list_cloud_voices");
  } catch {
    return [];
  }
}

export async function testCloudTtsProviderBridge(
  provider: CloudProviderId,
  config: CloudTtsConfig
): Promise<CloudProviderTestResult> {
  return await invoke<CloudProviderTestResult>("test_cloud_tts_provider", {
    provider,
    config,
  });
}

export async function cloneCloudVoiceBridge(input: {
  provider: CloudProviderId;
  name: string;
  audioBase64: string;
  audioExt?: string;
}): Promise<CloudCloneResult> {
  return await invoke<CloudCloneResult>("clone_cloud_voice_cmd", {
    provider: input.provider,
    name: input.name,
    audioBase64: input.audioBase64,
    audioExt: input.audioExt ?? "wav",
  });
}

export async function designCloudVoiceBridge(input: {
  name: string;
  prompt: string;
  previewText: string;
}): Promise<CloudVoiceDesignResult> {
  return await invoke<CloudVoiceDesignResult>("design_cloud_voice_cmd", {
    name: input.name,
    prompt: input.prompt,
    previewText: input.previewText,
  });
}
