import { isCloudVoice } from "./cloudTtsBridge";
import type { VoiceInfo } from "./types";

/**
 * Local model IDs whose weights are licensed for unrestricted commercial use.
 * - `m5-tts-onnx`: Apache-2.0 (commercial use allowed, no revenue cap)
 * - `voxcpm-2`: Apache-2.0 (commercial use allowed, no revenue cap; heavy 2B GPU/16GB+ Mac model)
 * - `f5-tts-mlx` / `f5-tts`: CC-BY-NC-4.0 weights (non-commercial only)
 */
const COMMERCIAL_LOCAL_MODEL_IDS = new Set<string>(["m5-tts-onnx", "voxcpm-2"]);

export function getCommercialLocalModelLabel(modelId: string): string {
  const id = modelId.trim();
  if (id === "voxcpm-2") return "VoxCPM2 · Apache-2.0";
  if (id === "m5-tts-onnx") return "M5-TTS · Apache-2.0";
  return id;
}

let cachedActiveLocalModelId = "";
const listeners = new Set<(modelId: string) => void>();

export function getActiveLocalModelId(): string {
  return cachedActiveLocalModelId;
}

export function setActiveLocalModelId(modelId: string): void {
  const next = modelId.trim();
  if (next === cachedActiveLocalModelId) return;
  cachedActiveLocalModelId = next;
  for (const fn of listeners) {
    fn(next);
  }
}

export function subscribeActiveLocalModel(
  listener: (modelId: string) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isLocalModelCommercial(modelId: string): boolean {
  return COMMERCIAL_LOCAL_MODEL_IDS.has(modelId.trim());
}

export function isLocalVoiceInfo(voice: VoiceInfo): boolean {
  return voice.status === "Local" || voice.shortName.startsWith("local:");
}

/**
 * Returns true if the voice is suitable for commercial use (e.g. monetized
 * YouTube/Bilibili/TikTok videos, podcasts, paid courses, client projects).
 *
 * - Paid Cloud BYOK providers (fal, doubao, elevenlabs, minimax, fish, openai, azure): true
 * - Local voices: true only when the active local model is commercial-licensed (e.g. M5-TTS Apache-2.0)
 * - Microsoft Edge Read Aloud: false (unofficial endpoint, personal use only)
 */
export function isVoiceCommercial(
  voice: VoiceInfo,
  activeLocalModelId: string = cachedActiveLocalModelId
): boolean {
  if (isCloudVoice(voice.shortName)) {
    return true;
  }
  if (isLocalVoiceInfo(voice)) {
    return isLocalModelCommercial(activeLocalModelId);
  }
  return false;
}
