use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::edge::{BoundaryEvent, BoundaryKind, RawSynthesisOutput, SynthesizeRequest, VoiceInfo};
use crate::engine::{parse_rate_multiplier, EngineFuture, TtsEngine};
use crate::error::{Result, TtsError};
use crate::mcp_history::APP_IDENTIFIER;

pub const CLOUD_CONFIG_FILE_NAME: &str = "cloud-tts-config.json";
pub const CLOUD_CONFIG_PATH_ENV: &str = "EDGE_TTS_CLOUD_CONFIG_PATH";

pub const OPENAI_VOICE_PREFIX: &str = "openai:";
pub const MINIMAX_VOICE_PREFIX: &str = "minimax:";
pub const AZURE_VOICE_PREFIX: &str = "azure:";
pub const FISH_AUDIO_VOICE_PREFIX: &str = "fish:";
pub const DOUBAO_VOICE_PREFIX: &str = "doubao:";
pub const ELEVENLABS_VOICE_PREFIX: &str = "elevenlabs:";
pub const FAL_VOICE_PREFIX: &str = "fal:";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloudProvider {
    OpenAi,
    MiniMax,
    Azure,
    FishAudio,
    Doubao,
    ElevenLabs,
    Fal,
}

impl CloudProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::MiniMax => "minimax",
            Self::Azure => "azure",
            Self::FishAudio => "fish",
            Self::Doubao => "doubao",
            Self::ElevenLabs => "elevenlabs",
            Self::Fal => "fal",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        match id.trim().to_ascii_lowercase().as_str() {
            "openai" => Some(Self::OpenAi),
            "minimax" => Some(Self::MiniMax),
            "azure" => Some(Self::Azure),
            "fish" | "fishaudio" | "fish_audio" | "fish-audio" => Some(Self::FishAudio),
            "doubao" | "volcengine" | "bytedance" | "seed-tts" => Some(Self::Doubao),
            "elevenlabs" | "eleven_labs" | "eleven-labs" | "11labs" => Some(Self::ElevenLabs),
            "fal" | "fal.ai" | "fal-ai" => Some(Self::Fal),
            _ => None,
        }
    }
}

pub fn detect_cloud_provider(voice: &str) -> Option<(CloudProvider, &str)> {
    let trimmed = voice.trim();
    if let Some(rest) = trimmed.strip_prefix(OPENAI_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::OpenAi, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(MINIMAX_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::MiniMax, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(AZURE_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::Azure, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(FISH_AUDIO_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::FishAudio, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(DOUBAO_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::Doubao, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(ELEVENLABS_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::ElevenLabs, id));
        }
    }
    if let Some(rest) = trimmed.strip_prefix(FAL_VOICE_PREFIX) {
        let id = rest.trim();
        if !id.is_empty() {
            return Some((CloudProvider::Fal, id));
        }
    }
    None
}

pub fn is_cloud_voice(voice: &str) -> bool {
    detect_cloud_provider(voice).is_some()
}

pub fn is_fish_audio_voice(voice: &str) -> bool {
    matches!(detect_cloud_provider(voice), Some((CloudProvider::FishAudio, _)))
}

/// Strip Fish Audio inline emotion/paralinguistic tags such as `[sigh]`, `[whispering]`,
/// `[laughs]`, or `[温柔缓慢]` so non-Fish engines never speak them aloud and exported
/// subtitles stay clean.
pub fn strip_emotion_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '[' {
            // Look ahead for a matching `]` within 28 chars without newline or nested `[`.
            let mut j = i + 1;
            let mut found = None;
            while j < chars.len() && j - i <= 28 {
                if chars[j] == '\n' || chars[j] == '[' {
                    break;
                }
                if chars[j] == ']' {
                    found = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(close_idx) = found {
                let inner_len = close_idx - i - 1;
                if inner_len >= 1 {
                    i = close_idx + 1;
                    // Consume a single trailing space right after the removed tag.
                    if i < chars.len() && chars[i] == ' ' {
                        i += 1;
                    }
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out.trim().to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenAiTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_openai_base_url")]
    pub base_url: String,
    #[serde(default = "default_openai_model")]
    pub model: String,
}

fn default_openai_base_url() -> String {
    "https://api.openai.com/v1".to_string()
}

fn default_openai_model() -> String {
    "gpt-4o-mini-tts".to_string()
}

impl Default for OpenAiTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            base_url: default_openai_base_url(),
            model: default_openai_model(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniMaxTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub group_id: String,
    #[serde(default = "default_minimax_base_url")]
    pub base_url: String,
    #[serde(default = "default_minimax_model")]
    pub model: String,
    #[serde(default)]
    pub custom_voices: Vec<CustomCloudVoiceEntry>,
}

fn default_minimax_base_url() -> String {
    "https://api.minimaxi.com/v1".to_string()
}

fn default_minimax_model() -> String {
    "speech-02-hd".to_string()
}

impl Default for MiniMaxTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            group_id: String::new(),
            base_url: default_minimax_base_url(),
            model: default_minimax_model(),
            custom_voices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AzureTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_azure_region")]
    pub region: String,
    #[serde(default)]
    pub custom_endpoint: String,
    /// Optional SSML `<mstts:express-as style="...">` value (e.g. "gentle", "calm", "cheerful", "sad").
    #[serde(default)]
    pub default_style: String,
    /// Optional SSML `styledegree` (0.01..=2.0, default 1.0).
    #[serde(default = "default_azure_style_degree")]
    pub style_degree: f32,
}

fn default_azure_region() -> String {
    "eastus".to_string()
}

fn default_azure_style_degree() -> f32 {
    1.0
}

impl Default for AzureTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            region: default_azure_region(),
            custom_endpoint: String::new(),
            default_style: String::new(),
            style_degree: default_azure_style_degree(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FishAudioVoiceEntry {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub reference_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FishAudioTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_fish_base_url")]
    pub base_url: String,
    #[serde(default = "default_fish_model")]
    pub model: String,
    #[serde(default)]
    pub custom_voices: Vec<FishAudioVoiceEntry>,
}

fn default_fish_base_url() -> String {
    "https://api.fish.audio".to_string()
}

fn default_fish_model() -> String {
    "s1".to_string()
}

impl Default for FishAudioTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            base_url: default_fish_base_url(),
            model: default_fish_model(),
            custom_voices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomCloudVoiceEntry {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub voice_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoubaoTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    /// `"volcengine"` (direct Volcengine OpenSpeech v3 HTTP) or `"fal"` (fal.ai `bytedance/seed-tts/v3`).
    #[serde(default = "default_doubao_mode")]
    pub mode: String,
    /// Volcengine Access Token / API Key, or fal.ai `FAL_KEY` when `mode == "fal"`.
    #[serde(default)]
    pub api_key: String,
    /// Optional Volcengine App ID (when using AppID + Access Token pair instead of single X-Api-Key).
    #[serde(default)]
    pub app_id: String,
    /// Volcengine `X-Api-Resource-Id` (e.g. `"seed-tts-2.0"`, `"seed-tts-3.0"`, `"seed-tts-1.0"`).
    #[serde(default = "default_doubao_resource_id")]
    pub resource_id: String,
    #[serde(default = "default_doubao_base_url")]
    pub base_url: String,
    /// fal.ai model path when `mode == "fal"` (default `"bytedance/seed-tts/v3"`).
    #[serde(default = "default_doubao_fal_model")]
    pub fal_model: String,
    /// Optional natural-language delivery instruction (supported by Seed TTS 3.0 / fal.ai).
    #[serde(default)]
    pub voice_instruction: String,
    #[serde(default)]
    pub custom_voices: Vec<CustomCloudVoiceEntry>,
}

fn default_doubao_mode() -> String {
    "volcengine".to_string()
}

fn default_doubao_resource_id() -> String {
    "seed-tts-2.0".to_string()
}

fn default_doubao_base_url() -> String {
    "https://openspeech.bytedance.com/api/v3/tts/unidirectional".to_string()
}

fn default_doubao_fal_model() -> String {
    "bytedance/seed-tts/v3".to_string()
}

impl Default for DoubaoTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: default_doubao_mode(),
            api_key: String::new(),
            app_id: String::new(),
            resource_id: default_doubao_resource_id(),
            base_url: default_doubao_base_url(),
            fal_model: default_doubao_fal_model(),
            voice_instruction: String::new(),
            custom_voices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevenLabsTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_elevenlabs_base_url")]
    pub base_url: String,
    #[serde(default = "default_elevenlabs_model")]
    pub model_id: String,
    #[serde(default = "default_elevenlabs_stability")]
    pub stability: f32,
    #[serde(default = "default_elevenlabs_similarity")]
    pub similarity_boost: f32,
    #[serde(default)]
    pub custom_voices: Vec<CustomCloudVoiceEntry>,
}

fn default_elevenlabs_base_url() -> String {
    "https://api.elevenlabs.io".to_string()
}

fn default_elevenlabs_model() -> String {
    "eleven_multilingual_v2".to_string()
}

fn default_elevenlabs_stability() -> f32 {
    0.5
}

fn default_elevenlabs_similarity() -> f32 {
    0.75
}

impl Default for ElevenLabsTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            base_url: default_elevenlabs_base_url(),
            model_id: default_elevenlabs_model(),
            stability: default_elevenlabs_stability(),
            similarity_boost: default_elevenlabs_similarity(),
            custom_voices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FalTtsConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_fal_default_model")]
    pub default_model: String,
    #[serde(default = "default_fal_enabled_models")]
    pub enabled_models: Vec<String>,
    #[serde(default)]
    pub voice_instruction: String,
    #[serde(default)]
    pub custom_voices: Vec<CustomCloudVoiceEntry>,
}

fn default_fal_default_model() -> String {
    "bytedance/seed-tts/v3".to_string()
}

fn default_fal_enabled_models() -> Vec<String> {
    vec![
        "bytedance/seed-tts/v3".to_string(),
        "fal-ai/minimax/speech-02-hd".to_string(),
        "fal-ai/elevenlabs/tts/multilingual-v2".to_string(),
        "fal-ai/elevenlabs/tts/eleven-v3".to_string(),
    ]
}

impl Default for FalTtsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            api_key: String::new(),
            default_model: default_fal_default_model(),
            enabled_models: default_fal_enabled_models(),
            voice_instruction: String::new(),
            custom_voices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudTtsConfig {
    #[serde(default)]
    pub openai: OpenAiTtsConfig,
    #[serde(default)]
    pub minimax: MiniMaxTtsConfig,
    #[serde(default)]
    pub azure: AzureTtsConfig,
    #[serde(default)]
    pub fish: FishAudioTtsConfig,
    #[serde(default)]
    pub doubao: DoubaoTtsConfig,
    #[serde(default)]
    pub elevenlabs: ElevenLabsTtsConfig,
    #[serde(default)]
    pub fal: FalTtsConfig,
}

impl CloudTtsConfig {
    pub fn has_any_enabled(&self) -> bool {
        (self.openai.enabled && !self.openai.api_key.trim().is_empty())
            || (self.minimax.enabled && !self.minimax.api_key.trim().is_empty())
            || (self.azure.enabled && !self.azure.api_key.trim().is_empty())
            || (self.fish.enabled && !self.fish.api_key.trim().is_empty())
            || (self.doubao.enabled && !self.doubao.api_key.trim().is_empty())
            || (self.elevenlabs.enabled && !self.elevenlabs.api_key.trim().is_empty())
            || (self.fal.enabled && !self.fal.api_key.trim().is_empty())
    }

    /// Non-secret fingerprint for cache invalidation when provider settings change.
    pub fn cache_fingerprint(&self, provider: CloudProvider) -> String {
        match provider {
            CloudProvider::OpenAi => format!(
                "openai|{}|{}",
                self.openai.base_url.trim(),
                self.openai.model.trim()
            ),
            CloudProvider::MiniMax => format!(
                "minimax|{}|{}",
                self.minimax.base_url.trim(),
                self.minimax.model.trim()
            ),
            CloudProvider::Azure => format!(
                "azure|{}|{}|{}|{:.2}",
                self.azure.region.trim(),
                self.azure.custom_endpoint.trim(),
                self.azure.default_style.trim(),
                self.azure.style_degree.clamp(0.01, 2.0)
            ),
            CloudProvider::FishAudio => format!(
                "fish|{}|{}",
                self.fish.base_url.trim(),
                self.fish.model.trim()
            ),
            CloudProvider::Doubao => format!(
                "doubao|{}|{}|{}|{}|{}",
                self.doubao.mode.trim(),
                self.doubao.base_url.trim(),
                self.doubao.resource_id.trim(),
                self.doubao.fal_model.trim(),
                self.doubao.voice_instruction.trim()
            ),
            CloudProvider::ElevenLabs => format!(
                "elevenlabs|{}|{}|{:.2}|{:.2}",
                self.elevenlabs.base_url.trim(),
                self.elevenlabs.model_id.trim(),
                self.elevenlabs.stability.clamp(0.0, 1.0),
                self.elevenlabs.similarity_boost.clamp(0.0, 1.0)
            ),
            CloudProvider::Fal => format!(
                "fal|{}|{}",
                self.fal.default_model.trim(),
                self.fal.voice_instruction.trim()
            ),
        }
    }
}

/// Resolve the shared BYOK Cloud TTS config path used by both VoxFoundry Desktop
/// and `edge-tts-mcp` (`com.tidesparrow.edgettsstudio/cloud-tts-config.json`).
pub fn default_cloud_config_path() -> Option<PathBuf> {
    if let Ok(override_path) = std::env::var(CLOUD_CONFIG_PATH_ENV) {
        let trimmed = override_path.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER)
                .join(CLOUD_CONFIG_FILE_NAME)
        })
    }

    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .or_else(|| std::env::var_os("LOCALAPPDATA"))
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(|base| PathBuf::from(base).join(APP_IDENTIFIER).join(CLOUD_CONFIG_FILE_NAME))
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return Some(PathBuf::from(xdg).join(APP_IDENTIFIER).join(CLOUD_CONFIG_FILE_NAME));
        }
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join(APP_IDENTIFIER)
                .join(CLOUD_CONFIG_FILE_NAME)
        })
    }
}

pub fn load_cloud_config_from(path: &Path) -> CloudTtsConfig {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return CloudTtsConfig::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

/// Load the shared Desktop/MCP `cloud-tts-config.json` from disk.
pub fn load_cloud_config() -> CloudTtsConfig {
    match default_cloud_config_path() {
        Some(path) => load_cloud_config_from(&path),
        None => CloudTtsConfig::default(),
    }
}

/// Load `cloud-tts-config.json` and apply optional environment variable fallbacks
/// (`FAL_KEY`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `MINIMAX_API_KEY`,
/// `FISH_API_KEY`, `AZURE_SPEECH_KEY`) when a provider has no key saved on disk.
pub fn load_cloud_config_with_env() -> CloudTtsConfig {
    let mut cfg = load_cloud_config();
    if cfg.fal.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("FAL_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.fal.api_key = trimmed.to_string();
                cfg.fal.enabled = true;
            }
        }
    }
    if cfg.openai.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("OPENAI_API_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.openai.api_key = trimmed.to_string();
                cfg.openai.enabled = true;
            }
        }
    }
    if cfg.elevenlabs.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("ELEVENLABS_API_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.elevenlabs.api_key = trimmed.to_string();
                cfg.elevenlabs.enabled = true;
            }
        }
    }
    if cfg.minimax.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("MINIMAX_API_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.minimax.api_key = trimmed.to_string();
                cfg.minimax.enabled = true;
            }
        }
    }
    if cfg.fish.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("FISH_API_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.fish.api_key = trimmed.to_string();
                cfg.fish.enabled = true;
            }
        }
    }
    if cfg.azure.api_key.trim().is_empty() {
        if let Ok(key) = std::env::var("AZURE_SPEECH_KEY") {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                cfg.azure.api_key = trimmed.to_string();
                cfg.azure.enabled = true;
                if let Ok(region) = std::env::var("AZURE_SPEECH_REGION") {
                    let r = region.trim();
                    if !r.is_empty() {
                        cfg.azure.region = r.to_string();
                    }
                }
            }
        }
    }
    cfg
}

pub fn save_cloud_config_to(path: &Path, config: &CloudTtsConfig) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let raw = serde_json::to_string_pretty(config)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(path, raw)
}

pub fn save_cloud_config(config: &CloudTtsConfig) -> std::io::Result<()> {
    let path = default_cloud_config_path().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "Unable to resolve cloud-tts-config.json path",
        )
    })?;
    save_cloud_config_to(&path, config)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProviderTestResult {
    pub ok: bool,
    pub provider: String,
    pub latency_ms: u64,
    pub bytes: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudCloneResult {
    pub provider: String,
    pub voice_id: String,
    pub short_name: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudVoiceDesignResult {
    pub provider: String,
    pub voice_id: String,
    pub short_name: String,
    pub display_name: String,
    pub preview_audio_url: String,
}

/// Design a brand-new synthetic voice from a natural-language persona description
/// via fal.ai (`fal-ai/minimax/voice-design`), register it in `config.fal.custom_voices`,
/// and return the preview MP3 URL + registered `fal:minimax-hd:<custom_voice_id>`.
pub async fn design_cloud_voice(
    config: &mut CloudTtsConfig,
    name: &str,
    prompt: &str,
    preview_text: &str,
) -> Result<CloudVoiceDesignResult> {
    let api_key = config.fal.api_key.trim().to_string();
    if !config.fal.enabled || api_key.is_empty() {
        return Err(TtsError::InvalidRequest(
            "Voice Design requires fal.ai to be enabled with a valid FAL_KEY in Settings -> Cloud TTS."
                .to_string(),
        ));
    }
    let clean_prompt = prompt.trim();
    if clean_prompt.is_empty() {
        return Err(TtsError::InvalidRequest(
            "Please enter a voice persona description.".to_string(),
        ));
    }
    let clean_preview = if preview_text.trim().is_empty() {
        "你好，这是由文字描述生成的专属定制声音，很高兴见到你。"
    } else {
        preview_text.trim()
    };
    let clean_name = if name.trim().is_empty() {
        "Designed Voice"
    } else {
        name.trim()
    };

    let http = build_http_client();
    let resp = http
        .post("https://fal.run/fal-ai/minimax/voice-design")
        .header("Authorization", format!("Key {api_key}"))
        .header("Content-Type", "application/json")
        .json(&json!({
            "prompt": clean_prompt,
            "preview_text": clean_preview
        }))
        .send()
        .await
        .map_err(TtsError::Http)?;

    if !resp.status().is_success() {
        let status = resp.status();
        let detail = resp.text().await.unwrap_or_default();
        return Err(TtsError::InvalidRequest(format!(
            "fal.ai Voice Design failed (HTTP {status}): {detail}"
        )));
    }

    let json_val: serde_json::Value = resp.json().await.map_err(TtsError::Http)?;
    let custom_id = json_val
        .get("custom_voice_id")
        .or_else(|| json_val.get("voice_id"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            TtsError::InvalidRequest(format!(
                "fal.ai Voice Design did not return custom_voice_id: {json_val}"
            ))
        })?
        .to_string();

    let preview_audio_url = json_val
        .get("audio")
        .and_then(|a| a.get("url"))
        .and_then(|u| u.as_str())
        .unwrap_or_default()
        .to_string();

    let fal_voice_spec = format!("minimax-hd:{custom_id}");
    if !config
        .fal
        .custom_voices
        .iter()
        .any(|v| v.voice_id.trim() == fal_voice_spec)
    {
        config.fal.custom_voices.push(CustomCloudVoiceEntry {
            name: clean_name.to_string(),
            voice_id: fal_voice_spec.clone(),
        });
    }

    Ok(CloudVoiceDesignResult {
        provider: "fal".to_string(),
        short_name: format!("fal:{fal_voice_spec}"),
        voice_id: fal_voice_spec,
        display_name: format!("fal · {clean_name}"),
        preview_audio_url,
    })
}

/// Clone a recorded or uploaded voice sample directly to an enabled BYOK cloud provider
/// (ElevenLabs, MiniMax, Fish Audio, or fal.ai MiniMax Voice Clone) and register the
/// resulting voice ID into `config` so it appears immediately in the Voice Picker.
pub async fn clone_cloud_voice(
    config: &mut CloudTtsConfig,
    provider: CloudProvider,
    name: &str,
    audio_bytes: &[u8],
    audio_ext: &str,
) -> Result<CloudCloneResult> {
    if audio_bytes.is_empty() {
        return Err(TtsError::InvalidRequest("Empty reference audio sample.".to_string()));
    }
    let clean_name = if name.trim().is_empty() {
        "My Cloned Voice"
    } else {
        name.trim()
    };
    let ext = match audio_ext.trim().to_ascii_lowercase().as_str() {
        "mp3" => "mp3",
        "m4a" => "m4a",
        _ => "wav",
    };
    let mime = match ext {
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        _ => "audio/wav",
    };
    let filename = format!("sample.{ext}");
    let http = build_http_client();

    match provider {
        CloudProvider::ElevenLabs => {
            let api_key = config.elevenlabs.api_key.trim().to_string();
            if !config.elevenlabs.enabled || api_key.is_empty() {
                return Err(TtsError::InvalidRequest(
                    "ElevenLabs is not enabled or missing API key in Settings -> Cloud TTS.".to_string(),
                ));
            }
            let base = if config.elevenlabs.base_url.trim().is_empty() {
                default_elevenlabs_base_url()
            } else {
                config.elevenlabs.base_url.trim().trim_end_matches('/').to_string()
            };
            let url = format!("{base}/v1/voices/add");
            let file_part = reqwest::multipart::Part::bytes(audio_bytes.to_vec())
                .file_name(filename)
                .mime_str(mime)
                .map_err(|e| TtsError::InvalidRequest(format!("Invalid audio mime: {e}")))?;
            let form = reqwest::multipart::Form::new()
                .text("name", clean_name.to_string())
                .text("remove_background_noise", "true")
                .part("files", file_part);

            let resp = http
                .post(&url)
                .header("xi-api-key", api_key)
                .multipart(form)
                .send()
                .await
                .map_err(TtsError::Http)?;
            if !resp.status().is_success() {
                let status = resp.status();
                let detail = resp.text().await.unwrap_or_default();
                return Err(TtsError::InvalidRequest(format!(
                    "ElevenLabs voice clone failed (HTTP {status}): {detail}"
                )));
            }
            let json_val: serde_json::Value = resp.json().await.map_err(TtsError::Http)?;
            let voice_id = json_val
                .get("voice_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    TtsError::InvalidRequest(format!(
                        "ElevenLabs did not return a voice_id: {json_val}"
                    ))
                })?
                .to_string();

            config.elevenlabs.custom_voices.push(CustomCloudVoiceEntry {
                name: clean_name.to_string(),
                voice_id: voice_id.clone(),
            });
            Ok(CloudCloneResult {
                provider: "elevenlabs".to_string(),
                short_name: format!("elevenlabs:{voice_id}"),
                voice_id,
                display_name: format!("ElevenLabs {clean_name}"),
            })
        }
        CloudProvider::MiniMax => {
            let api_key = config.minimax.api_key.trim().to_string();
            if !config.minimax.enabled || api_key.is_empty() {
                return Err(TtsError::InvalidRequest(
                    "MiniMax is not enabled or missing API key in Settings -> Cloud TTS.".to_string(),
                ));
            }
            let base = if config.minimax.base_url.trim().is_empty() {
                default_minimax_base_url()
            } else {
                config.minimax.base_url.trim().trim_end_matches('/').to_string()
            };
            let group_id = config.minimax.group_id.trim().to_string();
            let upload_url = if group_id.is_empty() {
                format!("{base}/files/upload")
            } else {
                format!("{base}/files/upload?GroupId={group_id}")
            };

            let file_part = reqwest::multipart::Part::bytes(audio_bytes.to_vec())
                .file_name(filename)
                .mime_str(mime)
                .map_err(|e| TtsError::InvalidRequest(format!("Invalid audio mime: {e}")))?;
            let form = reqwest::multipart::Form::new()
                .text("purpose", "voice_clone")
                .part("file", file_part);

            let up_resp = http
                .post(&upload_url)
                .bearer_auth(&api_key)
                .multipart(form)
                .send()
                .await
                .map_err(TtsError::Http)?;
            if !up_resp.status().is_success() {
                let status = up_resp.status();
                let detail = up_resp.text().await.unwrap_or_default();
                return Err(TtsError::InvalidRequest(format!(
                    "MiniMax file upload failed (HTTP {status}): {detail}"
                )));
            }
            let up_json: serde_json::Value = up_resp.json().await.map_err(TtsError::Http)?;
            if let Some(code) = up_json
                .get("base_resp")
                .and_then(|b| b.get("status_code"))
                .and_then(|c| c.as_i64())
            {
                if code != 0 {
                    let msg = up_json
                        .get("base_resp")
                        .and_then(|b| b.get("status_msg"))
                        .and_then(|m| m.as_str())
                        .unwrap_or("MiniMax file upload error");
                    return Err(TtsError::InvalidRequest(format!(
                        "MiniMax file upload error ({code}): {msg}"
                    )));
                }
            }
            let file_id = up_json
                .get("file")
                .and_then(|f| f.get("file_id"))
                .cloned()
                .ok_or_else(|| {
                    TtsError::InvalidRequest(format!(
                        "MiniMax upload did not return file.file_id: {up_json}"
                    ))
                })?;

            let short_hex: String = Uuid::new_v4().simple().to_string().chars().take(12).collect();
            let custom_voice_id = format!("vf_{short_hex}");
            let clone_url = if group_id.is_empty() {
                format!("{base}/voice_clone")
            } else {
                format!("{base}/voice_clone?GroupId={group_id}")
            };
            let clone_resp = http
                .post(&clone_url)
                .bearer_auth(&api_key)
                .json(&json!({
                    "file_id": file_id,
                    "voice_id": custom_voice_id
                }))
                .send()
                .await
                .map_err(TtsError::Http)?;
            if !clone_resp.status().is_success() {
                let status = clone_resp.status();
                let detail = clone_resp.text().await.unwrap_or_default();
                return Err(TtsError::InvalidRequest(format!(
                    "MiniMax voice_clone failed (HTTP {status}): {detail}"
                )));
            }
            let clone_json: serde_json::Value = clone_resp.json().await.map_err(TtsError::Http)?;
            if let Some(code) = clone_json
                .get("base_resp")
                .and_then(|b| b.get("status_code"))
                .and_then(|c| c.as_i64())
            {
                if code != 0 {
                    let msg = clone_json
                        .get("base_resp")
                        .and_then(|b| b.get("status_msg"))
                        .and_then(|m| m.as_str())
                        .unwrap_or("MiniMax voice_clone error");
                    return Err(TtsError::InvalidRequest(format!(
                        "MiniMax voice_clone error ({code}): {msg}"
                    )));
                }
            }

            config.minimax.custom_voices.push(CustomCloudVoiceEntry {
                name: clean_name.to_string(),
                voice_id: custom_voice_id.clone(),
            });
            Ok(CloudCloneResult {
                provider: "minimax".to_string(),
                short_name: format!("minimax:{custom_voice_id}"),
                voice_id: custom_voice_id,
                display_name: format!("MiniMax {clean_name}"),
            })
        }
        CloudProvider::FishAudio => {
            let api_key = config.fish.api_key.trim().to_string();
            if !config.fish.enabled || api_key.is_empty() {
                return Err(TtsError::InvalidRequest(
                    "Fish Audio is not enabled or missing API key in Settings -> Cloud TTS.".to_string(),
                ));
            }
            let base = if config.fish.base_url.trim().is_empty() {
                default_fish_base_url()
            } else {
                config.fish.base_url.trim().trim_end_matches('/').to_string()
            };
            let url = format!("{base}/model");
            let file_part = reqwest::multipart::Part::bytes(audio_bytes.to_vec())
                .file_name(filename)
                .mime_str(mime)
                .map_err(|e| TtsError::InvalidRequest(format!("Invalid audio mime: {e}")))?;
            let form = reqwest::multipart::Form::new()
                .text("type", "tts")
                .text("title", clean_name.to_string())
                .text("train_mode", "fast")
                .text("visibility", "private")
                .part("voices", file_part);

            let resp = http
                .post(&url)
                .bearer_auth(api_key)
                .multipart(form)
                .send()
                .await
                .map_err(TtsError::Http)?;
            if !resp.status().is_success() {
                let status = resp.status();
                let detail = resp.text().await.unwrap_or_default();
                return Err(TtsError::InvalidRequest(format!(
                    "Fish Audio voice clone failed (HTTP {status}): {detail}"
                )));
            }
            let json_val: serde_json::Value = resp.json().await.map_err(TtsError::Http)?;
            let ref_id = json_val
                .get("_id")
                .or_else(|| json_val.get("id"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    TtsError::InvalidRequest(format!(
                        "Fish Audio did not return a model id: {json_val}"
                    ))
                })?
                .to_string();

            config.fish.custom_voices.push(FishAudioVoiceEntry {
                name: clean_name.to_string(),
                reference_id: ref_id.clone(),
            });
            Ok(CloudCloneResult {
                provider: "fish".to_string(),
                short_name: format!("fish:{ref_id}"),
                voice_id: ref_id,
                display_name: format!("Fish {clean_name}"),
            })
        }
        CloudProvider::Fal => {
            let api_key = config.fal.api_key.trim().to_string();
            if !config.fal.enabled || api_key.is_empty() {
                return Err(TtsError::InvalidRequest(
                    "fal.ai is not enabled or missing FAL_KEY in Settings -> Cloud TTS.".to_string(),
                ));
            }
            let data_uri = format!("data:{mime};base64,{}", BASE64.encode(audio_bytes));
            let resp = http
                .post("https://fal.run/fal-ai/minimax/voice-clone")
                .header("Authorization", format!("Key {api_key}"))
                .header("Content-Type", "application/json")
                .json(&json!({
                    "audio_url": data_uri
                }))
                .send()
                .await
                .map_err(TtsError::Http)?;
            if !resp.status().is_success() {
                let status = resp.status();
                let detail = resp.text().await.unwrap_or_default();
                return Err(TtsError::InvalidRequest(format!(
                    "fal.ai voice clone failed (HTTP {status}): {detail}"
                )));
            }
            let json_val: serde_json::Value = resp.json().await.map_err(TtsError::Http)?;
            let custom_id = json_val
                .get("custom_voice_id")
                .or_else(|| json_val.get("voice_id"))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    TtsError::InvalidRequest(format!(
                        "fal.ai voice clone did not return custom_voice_id: {json_val}"
                    ))
                })?
                .to_string();

            let fal_voice_spec = format!("minimax-hd:{custom_id}");
            config.fal.custom_voices.push(CustomCloudVoiceEntry {
                name: clean_name.to_string(),
                voice_id: fal_voice_spec.clone(),
            });
            Ok(CloudCloneResult {
                provider: "fal".to_string(),
                short_name: format!("fal:{fal_voice_spec}"),
                voice_id: fal_voice_spec,
                display_name: format!("fal · {clean_name}"),
            })
        }
        other => Err(TtsError::InvalidRequest(format!(
            "Cloud voice cloning is not supported for provider '{}'. Use ElevenLabs, MiniMax, Fish Audio, or fal.ai.",
            other.as_str()
        ))),
    }
}

fn build_http_client() -> Client {
    Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .expect("reqwest client should build")
}

/// Split text into sentence-aligned chunks that stay safely within cloud API character limits.
pub(crate) fn split_cloud_chunks(text: &str, max_chars: usize) -> Vec<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.chars().count() <= max_chars {
        return vec![trimmed.to_string()];
    }

    let mut sentences: Vec<String> = Vec::new();
    let mut cur = String::new();
    for ch in trimmed.chars() {
        cur.push(ch);
        let is_break = matches!(ch, '。' | '！' | '？' | '.' | '!' | '?' | ';' | '；' | '\n');
        if is_break {
            let s = cur.trim();
            if !s.is_empty() {
                sentences.push(s.to_string());
            }
            cur.clear();
        }
    }
    let tail = cur.trim();
    if !tail.is_empty() {
        sentences.push(tail.to_string());
    }

    let mut chunks: Vec<String> = Vec::new();
    let mut buf = String::new();
    for sent in sentences {
        let sent_len = sent.chars().count();
        if sent_len > max_chars {
            if !buf.is_empty() {
                chunks.push(std::mem::take(&mut buf));
            }
            let mut piece = String::new();
            for ch in sent.chars() {
                piece.push(ch);
                if piece.chars().count() >= max_chars {
                    chunks.push(std::mem::take(&mut piece));
                }
            }
            if !piece.is_empty() {
                chunks.push(piece);
            }
            continue;
        }

        let buf_len = buf.chars().count();
        if !buf.is_empty() && buf_len + sent_len + 1 > max_chars {
            chunks.push(std::mem::take(&mut buf));
        }
        if !buf.is_empty() && sent.chars().next().is_some_and(|c| c.is_ascii()) {
            buf.push(' ');
        }
        buf.push_str(&sent);
    }
    if !buf.is_empty() {
        chunks.push(buf);
    }
    chunks
}

/// Estimate MP3 duration in seconds from byte size and approximate bitrate in kbps.
fn estimate_mp3_duration_secs(mp3: &[u8], bitrate_kbps: f64) -> f64 {
    if mp3.is_empty() {
        return 0.0;
    }
    let bytes_per_sec = (bitrate_kbps * 1000.0) / 8.0;
    ((mp3.len() as f64) / bytes_per_sec).max(0.25)
}

/// Convert Edge-style pitch string like `"+4Hz"` or `"-2Hz"` into MiniMax pitch semitones (`-12..=12`).
fn parse_pitch_semitones(pitch: &str) -> i32 {
    let trimmed = pitch
        .trim()
        .trim_end_matches("Hz")
        .trim_end_matches("hz")
        .trim_end_matches("st");
    match trimmed.parse::<f64>() {
        Ok(val) => ((val / 5.0).round() as i32).clamp(-12, 12),
        Err(_) => 0,
    }
}

fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn infer_locale_from_azure_voice(voice_id: &str) -> String {
    let parts: Vec<&str> = voice_id.split('-').collect();
    if parts.len() >= 2 && parts[0].len() == 2 && parts[1].len() == 2 {
        format!("{}-{}", parts[0], parts[1])
    } else {
        "en-US".to_string()
    }
}

// ---------------------------------------------------------------------------
// OpenAI TTS Engine
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct OpenAiTtsEngine {
    http: Client,
    config: OpenAiTtsConfig,
}

impl OpenAiTtsEngine {
    pub fn new(config: OpenAiTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    async fn synthesize_chunk(&self, voice_id: &str, text: &str, rate: &str) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "OpenAI TTS API key is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let base = if self.config.base_url.trim().is_empty() {
            default_openai_base_url()
        } else {
            self.config.base_url.trim().trim_end_matches('/').to_string()
        };
        let url = format!("{base}/audio/speech");
        let model = if self.config.model.trim().is_empty() {
            default_openai_model()
        } else {
            self.config.model.trim().to_string()
        };
        let speed = parse_rate_multiplier(rate).clamp(0.25, 4.0);

        let body = json!({
            "model": model,
            "input": text,
            "voice": voice_id,
            "response_format": "mp3",
            "speed": speed,
        });

        let resp = self
            .http
            .post(&url)
            .bearer_auth(api_key)
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "OpenAI TTS returned HTTP {status}: {detail}"
            )));
        }

        let audio_mp3 = resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }
        // OpenAI MP3 output is typically ~160kbps (24kHz) or ~128kbps
        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::OpenAi, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not an OpenAI voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 3500);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self.synthesize_chunk(voice_id, &chunk, &req.rate).await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for OpenAiTtsEngine {
    fn id(&self) -> &'static str {
        "openai"
    }

    fn display_name(&self) -> &'static str {
        "OpenAI TTS"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::OpenAi, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// MiniMax TTS Engine (t2a_v2)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct MiniMaxBaseResp {
    status_code: i64,
    #[serde(default)]
    status_msg: String,
}

#[derive(Debug, Deserialize)]
struct MiniMaxAudioData {
    #[serde(default)]
    audio: String,
}

#[derive(Debug, Deserialize)]
struct MiniMaxExtraInfo {
    #[serde(default)]
    audio_length: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct MiniMaxT2aResponse {
    #[serde(default)]
    data: Option<MiniMaxAudioData>,
    #[serde(default)]
    extra_info: Option<MiniMaxExtraInfo>,
    #[serde(default)]
    base_resp: Option<MiniMaxBaseResp>,
}

#[derive(Debug, Clone)]
pub struct MiniMaxTtsEngine {
    http: Client,
    config: MiniMaxTtsConfig,
}

impl MiniMaxTtsEngine {
    pub fn new(config: MiniMaxTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    async fn synthesize_chunk(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
        pitch: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "MiniMax TTS API key is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let base = if self.config.base_url.trim().is_empty() {
            default_minimax_base_url()
        } else {
            self.config.base_url.trim().trim_end_matches('/').to_string()
        };
        let group_id = self.config.group_id.trim();
        let url = if group_id.is_empty() {
            format!("{base}/t2a_v2")
        } else {
            format!("{base}/t2a_v2?GroupId={group_id}")
        };
        let model = if self.config.model.trim().is_empty() {
            default_minimax_model()
        } else {
            self.config.model.trim().to_string()
        };
        let speed = parse_rate_multiplier(rate).clamp(0.5, 2.0);
        let pitch_st = parse_pitch_semitones(pitch);

        let body = json!({
            "model": model,
            "text": text,
            "stream": false,
            "voice_setting": {
                "voice_id": voice_id,
                "speed": speed,
                "vol": 1.0,
                "pitch": pitch_st,
            },
            "audio_setting": {
                "sample_rate": 24000,
                "bitrate": 128000,
                "format": "mp3",
                "channel": 1,
            }
        });

        let resp = self
            .http
            .post(&url)
            .bearer_auth(api_key)
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "MiniMax TTS returned HTTP {status}: {detail}"
            )));
        }

        let parsed: MiniMaxT2aResponse = resp.json().await.map_err(TtsError::Http)?;
        if let Some(base_resp) = &parsed.base_resp {
            if base_resp.status_code != 0 {
                return Err(TtsError::InvalidRequest(format!(
                    "MiniMax TTS error ({}): {}",
                    base_resp.status_code, base_resp.status_msg
                )));
            }
        }

        let hex_audio = parsed
            .data
            .map(|d| d.audio)
            .unwrap_or_default();
        if hex_audio.trim().is_empty() {
            return Err(TtsError::NoAudioReceived);
        }

        let audio_mp3 = hex::decode(hex_audio.trim()).map_err(|e| {
            TtsError::InvalidRequest(format!("Invalid hex audio payload from MiniMax TTS: {e}"))
        })?;
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }

        let dur = parsed
            .extra_info
            .and_then(|e| e.audio_length)
            .filter(|ms| *ms > 0)
            .map(|ms| (ms as f64) / 1000.0)
            .unwrap_or_else(|| estimate_mp3_duration_secs(&audio_mp3, 128.0));

        Ok((audio_mp3, dur.max(0.1)))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::MiniMax, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not a MiniMax voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 1500);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self
                .synthesize_chunk(voice_id, &chunk, &req.rate, &req.pitch)
                .await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for MiniMaxTtsEngine {
    fn id(&self) -> &'static str {
        "minimax"
    }

    fn display_name(&self) -> &'static str {
        "MiniMax Speech"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::MiniMax, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// Azure Cognitive Services Speech TTS Engine
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct AzureTtsEngine {
    http: Client,
    config: AzureTtsConfig,
}

impl AzureTtsEngine {
    pub fn new(config: AzureTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    fn endpoint_url(&self) -> Result<String> {
        let custom = self.config.custom_endpoint.trim();
        if !custom.is_empty() {
            return Ok(custom.to_string());
        }
        let region = self.config.region.trim();
        if region.is_empty() {
            return Err(TtsError::InvalidRequest(
                "Azure Speech region is not configured (e.g. eastus, eastasia).".to_string(),
            ));
        }
        Ok(format!(
            "https://{region}.tts.speech.microsoft.com/cognitiveservices/v1"
        ))
    }

    async fn synthesize_chunk(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
        pitch: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "Azure Speech API key is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let url = self.endpoint_url()?;
        let (actual_voice, inline_style) = match voice_id.split_once('@') {
            Some((v, s)) => (v.trim(), s.trim()),
            None => (voice_id.trim(), ""),
        };
        let lang = infer_locale_from_azure_voice(actual_voice);
        let escaped_text = escape_xml(text);
        let safe_rate = escape_xml(if rate.trim().is_empty() { "+0%" } else { rate.trim() });
        let safe_pitch = escape_xml(if pitch.trim().is_empty() { "+0Hz" } else { pitch.trim() });
        let safe_voice = escape_xml(actual_voice);

        let effective_style = if !inline_style.is_empty() {
            inline_style
        } else {
            self.config.default_style.trim()
        };
        let use_style = !effective_style.is_empty()
            && !effective_style.eq_ignore_ascii_case("default")
            && !effective_style.eq_ignore_ascii_case("general");

        let ssml = if use_style {
            let safe_style = escape_xml(effective_style);
            let degree = self.config.style_degree.clamp(0.01, 2.0);
            format!(
                "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='{lang}'><voice name='{safe_voice}'><mstts:express-as style='{safe_style}' styledegree='{degree:.2}'><prosody rate='{safe_rate}' pitch='{safe_pitch}'>{escaped_text}</prosody></mstts:express-as></voice></speak>"
            )
        } else {
            format!(
                "<speak version='1.0' xml:lang='{lang}'><voice name='{safe_voice}'><prosody rate='{safe_rate}' pitch='{safe_pitch}'>{escaped_text}</prosody></voice></speak>"
            )
        };

        let resp = self
            .http
            .post(&url)
            .header("Ocp-Apim-Subscription-Key", api_key)
            .header("Content-Type", "application/ssml+xml")
            .header("X-Microsoft-OutputFormat", "audio-24khz-48kbitrate-mono-mp3")
            .header("User-Agent", "VoxFoundry")
            .body(ssml)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "Azure Speech returned HTTP {status}: {detail}"
            )));
        }

        let audio_mp3 = resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }

        let dur = estimate_mp3_duration_secs(&audio_mp3, 48.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::Azure, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not an Azure voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 2500);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self
                .synthesize_chunk(voice_id, &chunk, &req.rate, &req.pitch)
                .await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for AzureTtsEngine {
    fn id(&self) -> &'static str {
        "azure"
    }

    fn display_name(&self) -> &'static str {
        "Azure Speech"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::Azure, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// Fish Audio TTS Engine (POST /v1/tts with inline emotion tags)
// ---------------------------------------------------------------------------

pub struct FishAudioTtsEngine {
    http: Client,
    config: FishAudioTtsConfig,
}

impl FishAudioTtsEngine {
    pub fn new(config: FishAudioTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    fn endpoint_url(&self) -> String {
        let base = self.config.base_url.trim().trim_end_matches('/');
        let base = if base.is_empty() {
            "https://api.fish.audio"
        } else {
            base
        };
        if base.ends_with("/v1/tts") {
            base.to_string()
        } else if base.ends_with("/v1") {
            format!("{base}/tts")
        } else {
            format!("{base}/v1/tts")
        }
    }

    async fn synthesize_chunk(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "Fish Audio API key is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let model = if self.config.model.trim().is_empty() {
            "s1"
        } else {
            self.config.model.trim()
        };
        let speed = parse_rate_multiplier(rate).clamp(0.5, 2.0);
        let ref_id = voice_id.trim();

        let mut body = serde_json::Map::new();
        body.insert("text".to_string(), json!(text));
        body.insert("format".to_string(), json!("mp3"));
        body.insert("mp3_bitrate".to_string(), json!(128));
        body.insert(
            "prosody".to_string(),
            json!({
                "speed": (speed * 100.0).round() / 100.0
            }),
        );
        if !ref_id.is_empty() && !ref_id.eq_ignore_ascii_case("default") {
            body.insert("reference_id".to_string(), json!(ref_id));
        }

        let resp = self
            .http
            .post(self.endpoint_url())
            .bearer_auth(api_key)
            .header("Content-Type", "application/json")
            .header("model", model)
            .json(&serde_json::Value::Object(body))
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "Fish Audio returned HTTP {status}: {detail}"
            )));
        }

        let audio_mp3 = resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }

        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::FishAudio, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not a Fish Audio voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 1800);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self.synthesize_chunk(voice_id, &chunk, &req.rate).await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: strip_emotion_tags(&chunk),
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for FishAudioTtsEngine {
    fn id(&self) -> &'static str {
        "fish"
    }

    fn display_name(&self) -> &'static str {
        "Fish Audio"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::FishAudio, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// Doubao / Volcengine Seed TTS 2.0 & 3.0 Engine (Official + fal.ai dual mode)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct DoubaoStreamChunk {
    #[serde(default)]
    code: i64,
    #[serde(default)]
    message: String,
    #[serde(default)]
    data: Option<String>,
}

#[derive(Debug, Deserialize)]
struct FalAudioRef {
    url: String,
}

#[derive(Debug, Deserialize)]
struct FalTtsResponse {
    #[serde(default)]
    audio: Option<FalAudioRef>,
    #[serde(default)]
    audio_url: Option<FalAudioRef>,
    #[serde(default)]
    detail: Option<serde_json::Value>,
}

impl FalTtsResponse {
    fn into_audio(self) -> Option<FalAudioRef> {
        self.audio.or(self.audio_url)
    }
}

#[derive(Debug, Clone)]
pub struct DoubaoTtsEngine {
    http: Client,
    config: DoubaoTtsConfig,
}

impl DoubaoTtsEngine {
    pub fn new(config: DoubaoTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    fn is_fal_mode(&self) -> bool {
        self.config.mode.trim().eq_ignore_ascii_case("fal")
    }

    async fn synthesize_chunk_volcengine(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "Doubao TTS API key / Access Token is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let url = if self.config.base_url.trim().is_empty() {
            default_doubao_base_url()
        } else {
            self.config.base_url.trim().to_string()
        };

        let resource_id = if self.config.resource_id.trim().is_empty() {
            default_doubao_resource_id()
        } else {
            self.config.resource_id.trim().to_string()
        };

        // Volcengine speech_rate range: -50..=100 where 0 is 1.0x
        let mult = parse_rate_multiplier(rate);
        let speech_rate = ((mult - 1.0) * 100.0).round().clamp(-50.0, 100.0) as i32;

        let mut req_params = json!({
            "text": text,
            "speaker": voice_id,
            "audio_params": {
                "format": "mp3",
                "sample_rate": 24000,
                "speech_rate": speech_rate
            }
        });

        let instruction = self.config.voice_instruction.trim();
        if !instruction.is_empty() {
            let additions = json!({
                "explicit_language": "zh",
                "context_texts": [instruction]
            })
            .to_string();
            req_params["additions"] = json!(additions);
        }

        let body = json!({
            "user": { "uid": "edge-tts-studio" },
            "req_params": req_params
        });

        let mut req_builder = self
            .http
            .post(&url)
            .header("Content-Type", "application/json")
            .header("X-Api-Resource-Id", resource_id)
            .header("X-Api-Request-Id", Uuid::new_v4().to_string());

        let app_id = self.config.app_id.trim();
        if !app_id.is_empty() {
            req_builder = req_builder
                .header("X-Api-App-Id", app_id)
                .header("X-Api-Access-Key", api_key);
        } else {
            req_builder = req_builder.header("X-Api-Key", api_key);
        }

        let resp = req_builder
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "Doubao TTS returned HTTP {status}: {detail}"
            )));
        }

        let raw_text = resp.text().await.map_err(TtsError::Http)?;
        let mut audio_mp3 = Vec::new();
        for line in raw_text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let json_line = trimmed.strip_prefix("data:").map(str::trim).unwrap_or(trimmed);
            if json_line == "[DONE]" {
                break;
            }
            if let Ok(chunk) = serde_json::from_str::<DoubaoStreamChunk>(json_line) {
                if chunk.code != 0 && chunk.code != 20000000 {
                    return Err(TtsError::InvalidRequest(format!(
                        "Doubao TTS error ({}): {}",
                        chunk.code, chunk.message
                    )));
                }
                if let Some(b64) = chunk.data {
                    if !b64.is_empty() {
                        let decoded = BASE64.decode(b64.trim()).map_err(|e| {
                            TtsError::InvalidRequest(format!(
                                "Doubao TTS returned invalid base64 audio: {e}"
                            ))
                        })?;
                        audio_mp3.extend_from_slice(&decoded);
                    }
                }
            }
        }

        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }
        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    async fn synthesize_chunk_fal(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "fal.ai API key is not configured. Please add your FAL_KEY in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let model_path = if self.config.fal_model.trim().is_empty() {
            default_doubao_fal_model()
        } else {
            self.config.fal_model.trim().trim_start_matches('/').to_string()
        };
        let url = format!("https://fal.run/{model_path}");
        let speed = parse_rate_multiplier(rate).clamp(0.5, 2.0);

        let mut body = json!({
            "text": text,
            "voice": voice_id,
            "output_format": "mp3",
            "sample_rate": 24000,
            "speed": speed
        });
        let instruction = self.config.voice_instruction.trim();
        if !instruction.is_empty() {
            body["voice_instruction"] = json!(instruction);
        }

        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Key {api_key}"))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "fal.ai Seed TTS returned HTTP {status}: {detail}"
            )));
        }

        let parsed: FalTtsResponse = resp.json().await.map_err(TtsError::Http)?;
        let Some(audio_ref) = parsed.audio else {
            return Err(TtsError::InvalidRequest(format!(
                "fal.ai Seed TTS did not return an audio URL: {:?}",
                parsed.detail
            )));
        };

        let audio_resp = self
            .http
            .get(&audio_ref.url)
            .send()
            .await
            .map_err(TtsError::Http)?;
        if !audio_resp.status().is_success() {
            return Err(TtsError::InvalidRequest(format!(
                "Failed to download audio from fal.ai: HTTP {}",
                audio_resp.status()
            )));
        }
        let audio_mp3 = audio_resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }
        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::Doubao, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not a Doubao voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 600);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = if self.is_fal_mode() {
                self.synthesize_chunk_fal(voice_id, &chunk, &req.rate).await?
            } else {
                self.synthesize_chunk_volcengine(voice_id, &chunk, &req.rate)
                    .await?
            };
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for DoubaoTtsEngine {
    fn id(&self) -> &'static str {
        "doubao"
    }

    fn display_name(&self) -> &'static str {
        "Doubao Seed TTS"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::Doubao, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// ElevenLabs TTS Engine
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct ElevenLabsTtsEngine {
    http: Client,
    config: ElevenLabsTtsConfig,
}

impl ElevenLabsTtsEngine {
    pub fn new(config: ElevenLabsTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    async fn synthesize_chunk(
        &self,
        voice_id: &str,
        text: &str,
        rate: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "ElevenLabs API key is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let base = if self.config.base_url.trim().is_empty() {
            default_elevenlabs_base_url()
        } else {
            self.config.base_url.trim().trim_end_matches('/').to_string()
        };
        let model_id = if self.config.model_id.trim().is_empty() {
            default_elevenlabs_model()
        } else {
            self.config.model_id.trim().to_string()
        };

        let url = format!("{base}/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128");
        let speed = parse_rate_multiplier(rate).clamp(0.7, 1.2);
        let body = json!({
            "text": text,
            "model_id": model_id,
            "voice_settings": {
                "stability": self.config.stability.clamp(0.0, 1.0),
                "similarity_boost": self.config.similarity_boost.clamp(0.0, 1.0),
                "speed": speed
            }
        });

        let resp = self
            .http
            .post(&url)
            .header("xi-api-key", api_key)
            .header("Accept", "audio/mpeg")
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "ElevenLabs TTS returned HTTP {status}: {detail}"
            )));
        }

        let audio_mp3 = resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }
        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::ElevenLabs, voice_id)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not an ElevenLabs voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 2500);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self.synthesize_chunk(voice_id, &chunk, &req.rate).await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for ElevenLabsTtsEngine {
    fn id(&self) -> &'static str {
        "elevenlabs"
    }

    fn display_name(&self) -> &'static str {
        "ElevenLabs"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::ElevenLabs, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// fal.ai Unified TTS Gateway (Seed TTS 3.0, MiniMax Speech 02, ElevenLabs, etc.)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
pub struct FalTtsEngine {
    http: Client,
    config: FalTtsConfig,
}

impl FalTtsEngine {
    pub fn new(config: FalTtsConfig) -> Self {
        Self {
            http: build_http_client(),
            config,
        }
    }

    /// Resolve `(model_path, voice_id)` from `fal:<model_key>:<voice_id>` or `fal:<voice_id>`.
    fn resolve_model_and_voice(&self, raw: &str) -> (String, String) {
        let cleaned = raw.trim().strip_prefix("fal:").unwrap_or(raw.trim()).trim();
        if let Some((prefix, voice)) = cleaned.split_once(':') {
            let model_path = match prefix.trim() {
                "seed-tts-v3" => "bytedance/seed-tts/v3".to_string(),
                "minimax-hd" => "fal-ai/minimax/speech-02-hd".to_string(),
                "minimax-turbo" => "fal-ai/minimax/speech-02-turbo".to_string(),
                "minimax-2.6-hd" => "fal-ai/minimax/speech-2.6-hd".to_string(),
                "minimax-2.6-turbo" => "fal-ai/minimax/speech-2.6-turbo".to_string(),
                "elevenlabs-v3" | "eleven-v3" => "fal-ai/elevenlabs/tts/eleven-v3".to_string(),
                "elevenlabs-v2" => "fal-ai/elevenlabs/tts/multilingual-v2".to_string(),
                "elevenlabs-turbo" => "fal-ai/elevenlabs/tts/turbo-v2.5".to_string(),
                other => other.trim_start_matches('/').to_string(),
            };
            return (model_path, voice.trim().to_string());
        }
        let default_model = if self.config.default_model.trim().is_empty() {
            default_fal_default_model()
        } else {
            self.config.default_model.trim().trim_start_matches('/').to_string()
        };
        (default_model, cleaned.to_string())
    }

    async fn synthesize_chunk(
        &self,
        raw_voice: &str,
        text: &str,
        rate: &str,
        pitch: &str,
    ) -> Result<(Vec<u8>, f64)> {
        let api_key = self.config.api_key.trim();
        if api_key.is_empty() {
            return Err(TtsError::InvalidRequest(
                "fal.ai API key (FAL_KEY) is not configured. Please add it in Settings -> Cloud TTS."
                    .to_string(),
            ));
        }

        let (model_path, voice_id) = self.resolve_model_and_voice(raw_voice);
        let url = format!("https://fal.run/{model_path}");
        let speed = parse_rate_multiplier(rate);

        let body = if model_path.contains("minimax") {
            json!({
                "text": text,
                "voice_setting": {
                    "voice_id": voice_id,
                    "speed": speed.clamp(0.5, 2.0),
                    "pitch": parse_pitch_semitones(pitch)
                }
            })
        } else if model_path.contains("elevenlabs") && model_path.contains("eleven-v3") {
            json!({
                "text": text,
                "voice": voice_id,
                "stability": 0.5
            })
        } else if model_path.contains("elevenlabs") {
            json!({
                "text": text,
                "voice": voice_id,
                "stability": 0.5,
                "similarity_boost": 0.75,
                "speed": speed.clamp(0.7, 1.2)
            })
        } else {
            let mut payload = json!({
                "text": text,
                "voice": voice_id,
                "output_format": "mp3",
                "sample_rate": 24000,
                "speed": speed.clamp(0.5, 2.0)
            });
            let instruction = self.config.voice_instruction.trim();
            if !instruction.is_empty() {
                payload["voice_instruction"] = json!(instruction);
            }
            payload
        };

        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Key {api_key}"))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(TtsError::Http)?;

        if !resp.status().is_success() {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            return Err(TtsError::InvalidRequest(format!(
                "fal.ai ({model_path}) returned HTTP {status}: {detail}"
            )));
        }

        let parsed: FalTtsResponse = resp.json().await.map_err(TtsError::Http)?;
        let detail_fallback = parsed.detail.clone();
        let Some(audio_ref) = parsed.into_audio() else {
            return Err(TtsError::InvalidRequest(format!(
                "fal.ai ({model_path}) did not return an audio URL: {:?}",
                detail_fallback
            )));
        };

        let audio_resp = self
            .http
            .get(&audio_ref.url)
            .send()
            .await
            .map_err(TtsError::Http)?;
        if !audio_resp.status().is_success() {
            return Err(TtsError::InvalidRequest(format!(
                "Failed to download audio from fal.ai: HTTP {}",
                audio_resp.status()
            )));
        }
        let audio_mp3 = audio_resp.bytes().await.map_err(TtsError::Http)?.to_vec();
        if audio_mp3.is_empty() {
            return Err(TtsError::NoAudioReceived);
        }
        let dur = estimate_mp3_duration_secs(&audio_mp3, 128.0);
        Ok((audio_mp3, dur))
    }

    pub async fn synthesize_request(&self, req: &SynthesizeRequest) -> Result<RawSynthesisOutput> {
        let Some((CloudProvider::Fal, raw_voice)) = detect_cloud_provider(&req.voice) else {
            return Err(TtsError::InvalidRequest(format!(
                "Not a fal.ai voice identifier: {}",
                req.voice
            )));
        };

        let chunks = split_cloud_chunks(&req.text, 1000);
        if chunks.is_empty() {
            return Err(TtsError::EmptyText);
        }

        let mut combined_mp3 = Vec::new();
        let mut boundaries = Vec::new();
        let mut cursor_secs = 0.0_f64;

        for chunk in chunks {
            let (chunk_mp3, chunk_dur) = self
                .synthesize_chunk(raw_voice, &chunk, &req.rate, &req.pitch)
                .await?;
            combined_mp3.extend_from_slice(&chunk_mp3);
            boundaries.push(BoundaryEvent {
                kind: BoundaryKind::Sentence,
                offset_secs: cursor_secs,
                duration_secs: chunk_dur,
                text: chunk,
            });
            cursor_secs += chunk_dur;
        }

        Ok(RawSynthesisOutput {
            audio_mp3: combined_mp3,
            boundaries,
            duration_secs: cursor_secs.max(0.1),
        })
    }
}

impl TtsEngine for FalTtsEngine {
    fn id(&self) -> &'static str {
        "fal"
    }

    fn display_name(&self) -> &'static str {
        "fal.ai Gateway"
    }

    fn supports_voice(&self, voice: &str) -> bool {
        matches!(detect_cloud_provider(voice), Some((CloudProvider::Fal, _)))
    }

    fn synthesize<'a>(&'a self, req: &'a SynthesizeRequest) -> EngineFuture<'a, RawSynthesisOutput> {
        Box::pin(self.synthesize_request(req))
    }
}

// ---------------------------------------------------------------------------
// Unified Cloud Synthesis Helper, Built-in Voice Catalog & Connection Test
// ---------------------------------------------------------------------------

pub async fn synthesize_cloud_request(
    config: &CloudTtsConfig,
    req: &SynthesizeRequest,
) -> Result<RawSynthesisOutput> {
    let Some((provider, _)) = detect_cloud_provider(&req.voice) else {
        return Err(TtsError::InvalidRequest(format!(
            "Not a cloud voice identifier: {}",
            req.voice
        )));
    };
    match provider {
        CloudProvider::OpenAi => {
            if !config.openai.enabled {
                return Err(TtsError::InvalidRequest(
                    "OpenAI TTS is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            OpenAiTtsEngine::new(config.openai.clone()).synthesize(req).await
        }
        CloudProvider::MiniMax => {
            if !config.minimax.enabled {
                return Err(TtsError::InvalidRequest(
                    "MiniMax Speech is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            MiniMaxTtsEngine::new(config.minimax.clone()).synthesize(req).await
        }
        CloudProvider::Azure => {
            if !config.azure.enabled {
                return Err(TtsError::InvalidRequest(
                    "Azure Speech is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            AzureTtsEngine::new(config.azure.clone()).synthesize(req).await
        }
        CloudProvider::FishAudio => {
            if !config.fish.enabled {
                return Err(TtsError::InvalidRequest(
                    "Fish Audio is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            FishAudioTtsEngine::new(config.fish.clone()).synthesize(req).await
        }
        CloudProvider::Doubao => {
            if !config.doubao.enabled {
                return Err(TtsError::InvalidRequest(
                    "Doubao Seed TTS is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            DoubaoTtsEngine::new(config.doubao.clone()).synthesize(req).await
        }
        CloudProvider::ElevenLabs => {
            if !config.elevenlabs.enabled {
                return Err(TtsError::InvalidRequest(
                    "ElevenLabs TTS is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            ElevenLabsTtsEngine::new(config.elevenlabs.clone())
                .synthesize(req)
                .await
        }
        CloudProvider::Fal => {
            if !config.fal.enabled {
                return Err(TtsError::InvalidRequest(
                    "fal.ai Gateway is disabled. Enable it in Settings -> Cloud TTS.".to_string(),
                ));
            }
            FalTtsEngine::new(config.fal.clone()).synthesize(req).await
        }
    }
}

pub async fn test_cloud_provider(
    config: &CloudTtsConfig,
    provider: CloudProvider,
) -> CloudProviderTestResult {
    let start = Instant::now();
    let sample_req = match provider {
        CloudProvider::OpenAi => SynthesizeRequest {
            text: "Hello from VoxFoundry.".to_string(),
            voice: "openai:alloy".to_string(),
            rate: "+0%".to_string(),
            pitch: "+0Hz".to_string(),
            volume: "+0%".to_string(),
        },
        CloudProvider::MiniMax => SynthesizeRequest {
            text: "你好，这是 VoxFoundry 连接测试。".to_string(),
            voice: "minimax:female-shaonv".to_string(),
            rate: "+0%".to_string(),
            pitch: "+0Hz".to_string(),
            volume: "+0%".to_string(),
        },
        CloudProvider::Azure => SynthesizeRequest {
            text: "Hello from VoxFoundry.".to_string(),
            voice: "azure:en-US-JennyNeural".to_string(),
            rate: "+0%".to_string(),
            pitch: "+0Hz".to_string(),
            volume: "+0%".to_string(),
        },
        CloudProvider::FishAudio => {
            let first_ref = config
                .fish
                .custom_voices
                .iter()
                .find(|v| !v.reference_id.trim().is_empty())
                .map(|v| v.reference_id.trim().to_string())
                .unwrap_or_else(|| "default".to_string());
            SynthesizeRequest {
                text: "你好，这是 VoxFoundry Fish Audio 连接测试。".to_string(),
                voice: format!("fish:{first_ref}"),
                rate: "+0%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            }
        }
        CloudProvider::Doubao => {
            let is_fal = config.doubao.mode.trim().eq_ignore_ascii_case("fal");
            let first_voice = config
                .doubao
                .custom_voices
                .iter()
                .find(|v| !v.voice_id.trim().is_empty())
                .map(|v| v.voice_id.trim().to_string())
                .unwrap_or_else(|| {
                    if is_fal {
                        "tuanzi_zh".to_string()
                    } else {
                        "zh_female_wenrouxiaoya_uranus_bigtts".to_string()
                    }
                });
            SynthesizeRequest {
                text: "你好，这是豆包语音大模型连接测试。".to_string(),
                voice: format!("doubao:{first_voice}"),
                rate: "+0%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            }
        }
        CloudProvider::ElevenLabs => {
            let first_voice = config
                .elevenlabs
                .custom_voices
                .iter()
                .find(|v| !v.voice_id.trim().is_empty())
                .map(|v| v.voice_id.trim().to_string())
                .unwrap_or_else(|| "EXAVITQu4vr4xnSDxMaL".to_string());
            SynthesizeRequest {
                text: "Hello from VoxFoundry ElevenLabs connection test.".to_string(),
                voice: format!("elevenlabs:{first_voice}"),
                rate: "+0%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            }
        }
        CloudProvider::Fal => {
            let test_voice = if config
                .fal
                .enabled_models
                .iter()
                .any(|m| m.contains("seed-tts"))
            {
                "fal:seed-tts-v3:tuanzi_zh".to_string()
            } else if config
                .fal
                .enabled_models
                .iter()
                .any(|m| m.contains("minimax"))
            {
                "fal:minimax-hd:Wise_Woman".to_string()
            } else {
                "fal:elevenlabs-v2:Rachel".to_string()
            };
            SynthesizeRequest {
                text: "Hello from VoxFoundry fal.ai gateway test.".to_string(),
                voice: test_voice,
                rate: "+0%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            }
        }
    };

    let res = match provider {
        CloudProvider::OpenAi => OpenAiTtsEngine::new(config.openai.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::MiniMax => MiniMaxTtsEngine::new(config.minimax.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::Azure => AzureTtsEngine::new(config.azure.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::FishAudio => FishAudioTtsEngine::new(config.fish.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::Doubao => DoubaoTtsEngine::new(config.doubao.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::ElevenLabs => ElevenLabsTtsEngine::new(config.elevenlabs.clone())
            .synthesize(&sample_req)
            .await,
        CloudProvider::Fal => FalTtsEngine::new(config.fal.clone())
            .synthesize(&sample_req)
            .await,
    };

    let latency_ms = start.elapsed().as_millis() as u64;
    match res {
        Ok(out) => CloudProviderTestResult {
            ok: true,
            provider: provider.as_str().to_string(),
            latency_ms,
            bytes: out.audio_mp3.len(),
            error: None,
        },
        Err(err) => CloudProviderTestResult {
            ok: false,
            provider: provider.as_str().to_string(),
            latency_ms,
            bytes: 0,
            error: Some(err.to_string()),
        },
    }
}

fn make_cloud_voice(
    short_name: &str,
    friendly_name: &str,
    gender: &str,
    locale: &str,
    provider_tag: &str,
) -> VoiceInfo {
    VoiceInfo {
        name: short_name.to_string(),
        short_name: short_name.to_string(),
        gender: gender.to_string(),
        locale: locale.to_string(),
        friendly_name: friendly_name.to_string(),
        suggested_codec: "audio-24khz-128kbitrate-mono-mp3".to_string(),
        status: provider_tag.to_string(),
    }
}

/// Curated built-in voice catalog for enabled BYOK cloud providers.
pub fn cloud_voices_for_config(config: &CloudTtsConfig) -> Vec<VoiceInfo> {
    let mut out = Vec::new();

    if config.fal.enabled && !config.fal.api_key.trim().is_empty() {
        let models = if config.fal.enabled_models.is_empty() {
            default_fal_enabled_models()
        } else {
            config.fal.enabled_models.clone()
        };

        if models.iter().any(|m| m.contains("seed-tts")) {
            let seed_voices = [
                ("fal:seed-tts-v3:tuanzi_zh", "fal · 豆包 团子 3.0 (中文)", "Female", "zh-CN"),
                ("fal:seed-tts-v3:stokie_en", "fal · Seed TTS Stokie (EN)", "Female", "en-US"),
                ("fal:seed-tts-v3:owen_en", "fal · Seed TTS Owen (EN)", "Male", "en-US"),
                ("fal:seed-tts-v3:mason_en", "fal · Seed TTS Mason (EN)", "Male", "en-US"),
                ("fal:seed-tts-v3:zendaya_en", "fal · Seed TTS Zendaya (EN)", "Female", "en-US"),
            ];
            for (short_name, friendly, gender, locale) in seed_voices {
                out.push(make_cloud_voice(short_name, friendly, gender, locale, "Cloud:fal.ai"));
            }
        }

        if models.iter().any(|m| m.contains("minimax")) {
            let mm_voices = [
                ("fal:minimax-hd:Wise_Woman", "fal · MiniMax Wise Woman (HD)", "Female", "multilingual"),
                ("fal:minimax-hd:Friendly_Person", "fal · MiniMax Friendly Person (HD)", "Neutral", "multilingual"),
                ("fal:minimax-hd:Deep_Voice_Man", "fal · MiniMax Deep Voice Man (HD)", "Male", "multilingual"),
                ("fal:minimax-hd:Calm_Woman", "fal · MiniMax Calm Woman (HD)", "Female", "multilingual"),
                ("fal:minimax-hd:Lively_Girl", "fal · MiniMax Lively Girl (HD)", "Female", "multilingual"),
            ];
            for (short_name, friendly, gender, locale) in mm_voices {
                out.push(make_cloud_voice(short_name, friendly, gender, locale, "Cloud:fal.ai"));
            }
        }

        if models
            .iter()
            .any(|m| m.contains("elevenlabs") && !m.contains("eleven-v3"))
        {
            let el_voices = [
                ("fal:elevenlabs-v2:Rachel", "fal · ElevenLabs Rachel (v2)", "Female", "multilingual"),
                ("fal:elevenlabs-v2:Aria", "fal · ElevenLabs Aria (v2)", "Female", "multilingual"),
                ("fal:elevenlabs-v2:Sarah", "fal · ElevenLabs Sarah (v2)", "Female", "multilingual"),
                ("fal:elevenlabs-v2:George", "fal · ElevenLabs George (v2)", "Male", "multilingual"),
                ("fal:elevenlabs-v2:Charlie", "fal · ElevenLabs Charlie (v2)", "Male", "multilingual"),
            ];
            for (short_name, friendly, gender, locale) in el_voices {
                out.push(make_cloud_voice(short_name, friendly, gender, locale, "Cloud:fal.ai"));
            }
        }

        if models.iter().any(|m| m.contains("eleven-v3")) {
            let el_v3_voices = [
                ("fal:elevenlabs-v3:Rachel", "fal · ElevenLabs Rachel (v3)", "Female", "multilingual"),
                ("fal:elevenlabs-v3:Aria", "fal · ElevenLabs Aria (v3)", "Female", "multilingual"),
                ("fal:elevenlabs-v3:Sarah", "fal · ElevenLabs Sarah (v3)", "Female", "multilingual"),
                ("fal:elevenlabs-v3:George", "fal · ElevenLabs George (v3)", "Male", "multilingual"),
                ("fal:elevenlabs-v3:Charlie", "fal · ElevenLabs Charlie (v3)", "Male", "multilingual"),
            ];
            for (short_name, friendly, gender, locale) in el_v3_voices {
                out.push(make_cloud_voice(short_name, friendly, gender, locale, "Cloud:fal.ai"));
            }
        }

        for entry in &config.fal.custom_voices {
            let vid = entry
                .voice_id
                .trim()
                .strip_prefix("fal:")
                .unwrap_or(entry.voice_id.trim())
                .trim();
            if vid.is_empty() {
                continue;
            }
            let display = if entry.name.trim().is_empty() {
                format!("fal · {vid}")
            } else {
                format!("fal · {}", entry.name.trim())
            };
            out.push(make_cloud_voice(
                &format!("fal:{vid}"),
                &display,
                "Neutral",
                "multilingual",
                "Cloud:fal.ai",
            ));
        }
    }

    if config.doubao.enabled && !config.doubao.api_key.trim().is_empty() {
        let is_fal = config.doubao.mode.trim().eq_ignore_ascii_case("fal");
        if is_fal {
            let fal_voices = [
                ("doubao:tuanzi_zh", "豆包 团子 3.0 (fal.ai 中文)", "Female", "zh-CN"),
                ("doubao:stokie_en", "Seed TTS Stokie (fal.ai EN)", "Female", "en-US"),
                ("doubao:owen_en", "Seed TTS Owen (fal.ai EN)", "Male", "en-US"),
                ("doubao:mason_en", "Seed TTS Mason (fal.ai EN)", "Male", "en-US"),
                ("doubao:zendaya_en", "Seed TTS Zendaya (fal.ai EN)", "Female", "en-US"),
            ];
            for (short_name, friendly, gender, locale) in fal_voices {
                out.push(make_cloud_voice(
                    short_name,
                    friendly,
                    gender,
                    locale,
                    "Cloud:Doubao",
                ));
            }
        } else {
            let doubao_voices = [
                ("doubao:zh_female_wenrouxiaoya_uranus_bigtts", "豆包 温柔小雅 (自然治愈)", "Female", "zh-CN"),
                ("doubao:zh_female_vv_uranus_bigtts", "豆包 Vivi (元气自然)", "Female", "zh-CN"),
                ("doubao:zh_male_taocheng_uranus_bigtts", "豆包 小天 (沉稳清亮)", "Male", "zh-CN"),
                ("doubao:zh_male_m191_uranus_bigtts", "豆包 云舟 (低沉磁性)", "Male", "zh-CN"),
                ("doubao:zh_male_youyoujunzi_uranus_bigtts", "豆包 悠悠君子 (儒雅温润)", "Male", "zh-CN"),
                ("doubao:zh_female_wenroushunv_uranus_bigtts", "豆包 温柔淑女 (知性优雅)", "Female", "zh-CN"),
                ("doubao:zh_female_zhixingnvsheng_uranus_bigtts", "豆包 知性女声 (播客科普)", "Female", "zh-CN"),
                ("doubao:zh_female_xinlingjitang_uranus_bigtts", "豆包 心灵鸡汤 (深夜电台)", "Female", "zh-CN"),
                ("doubao:multi_female_tuanzi_v3_uranus_bigtts", "豆包 团子 3.0 (俏皮甜美)", "Female", "zh-CN"),
                ("doubao:multi_male_m191_v3_uranus_bigtts", "豆包 云舟 3.0 (磁性旁白)", "Male", "zh-CN"),
                ("doubao:zh_female_shuangkuaisisi_uranus_bigtts", "豆包 爽快思思 (自然对话)", "Female", "zh-CN"),
                ("doubao:zh_female_tianmeixiaoyuan_uranus_bigtts", "豆包 甜美小源 (活泼亲切)", "Female", "zh-CN"),
                ("doubao:zh_female_tianmeitaozi_uranus_bigtts", "豆包 甜美桃子 (轻快少女)", "Female", "zh-CN"),
                ("doubao:zh_female_sajiaoxuemei_uranus_bigtts", "豆包 撒娇学妹 (灵动可爱)", "Female", "zh-CN"),
                ("doubao:zh_female_qingxinnvsheng_uranus_bigtts", "豆包 清新女声 (干净通透)", "Female", "zh-CN"),
                ("doubao:zh_female_wenroumama_uranus_bigtts", "豆包 温柔妈妈 (亲切暖心)", "Female", "zh-CN"),
                ("doubao:zh_female_cancan_mars_bigtts", "豆包 灿灿 (通用热门)", "Female", "zh-CN"),
                ("doubao:zh_male_wennuanahu_moon_bigtts", "豆包 温暖阿虎 (暖男解说)", "Male", "zh-CN"),
                ("doubao:zh_male_shaonianzixin_moon_bigtts", "豆包 少年梓辛 (阳光少年)", "Male", "zh-CN"),
                ("doubao:zh_male_yangguangqingnian_moon_bigtts", "豆包 阳光青年 (清朗男声)", "Male", "zh-CN"),
                ("doubao:zh_male_jieshuoxiaoming_moon_bigtts", "豆包 解说小明 (影视解说)", "Male", "zh-CN"),
                ("doubao:zh_female_daimengchuanmei_moon_bigtts", "豆包 呆萌川妹 (四川方言)", "Female", "zh-CN"),
                ("doubao:zh_female_wanwanxiaohe_moon_bigtts", "豆包 湾湾小何 (台湾腔)", "Female", "zh-TW"),
                ("doubao:zh_male_guozhoudege_moon_bigtts", "豆包 广州德哥 (粤语男声)", "Male", "zh-HK"),
            ];
            for (short_name, friendly, gender, locale) in doubao_voices {
                out.push(make_cloud_voice(
                    short_name,
                    friendly,
                    gender,
                    locale,
                    "Cloud:Doubao",
                ));
            }
        }
        for entry in &config.doubao.custom_voices {
            let vid = entry.voice_id.trim();
            if vid.is_empty() {
                continue;
            }
            let display = if entry.name.trim().is_empty() {
                format!("豆包 {vid}")
            } else {
                format!("豆包 {}", entry.name.trim())
            };
            out.push(make_cloud_voice(
                &format!("doubao:{vid}"),
                &display,
                "Neutral",
                "multilingual",
                "Cloud:Doubao",
            ));
        }
    }

    if config.elevenlabs.enabled && !config.elevenlabs.api_key.trim().is_empty() {
        let eleven_voices = [
            ("elevenlabs:EXAVITQu4vr4xnSDxMaL", "ElevenLabs Sarah (Warm Confident)", "Female", "multilingual"),
            ("elevenlabs:JBFqnCBsd6RMkjVDRZzb", "ElevenLabs George (British Storyteller)", "Male", "multilingual"),
            ("elevenlabs:CwhRBWXzGAHq8TQ4Fs17", "ElevenLabs Roger (Deep Casual)", "Male", "multilingual"),
            ("elevenlabs:FGY2WhTYpPnrIDTdsKH5", "ElevenLabs Laura (Upbeat Clear)", "Female", "multilingual"),
            ("elevenlabs:IKne3meq5aSn9XLyUdCD", "ElevenLabs Charlie (Natural Conversational)", "Male", "multilingual"),
            ("elevenlabs:Xb7hH8MSUJpSbSDYk0k2", "ElevenLabs Alice (Clear News)", "Female", "multilingual"),
            ("elevenlabs:TX3LPaxmHKxFdv7VOQHJ", "ElevenLabs Liam (Articulate Young)", "Male", "multilingual"),
            ("elevenlabs:XrExE9yKIg1WjnnlVkGX", "ElevenLabs Matilda (Warm Narrator)", "Female", "multilingual"),
            ("elevenlabs:N2lVS1w4EtoT3dr4eOWO", "ElevenLabs Callum (Intense Dramatic)", "Male", "multilingual"),
            ("elevenlabs:SAz9YHcvj6GT2YYXdXww", "ElevenLabs River (Calm Neutral)", "Neutral", "multilingual"),
            ("elevenlabs:bIHbv24MWmeRgasZH58o", "ElevenLabs Will (Friendly Podcast)", "Male", "multilingual"),
            ("elevenlabs:SOYHLrjzK2X1ezoPC6cr", "ElevenLabs Harry (Expressive Character)", "Male", "multilingual"),
        ];
        for (short_name, friendly, gender, locale) in eleven_voices {
            out.push(make_cloud_voice(
                short_name,
                friendly,
                gender,
                locale,
                "Cloud:ElevenLabs",
            ));
        }
        for entry in &config.elevenlabs.custom_voices {
            let vid = entry.voice_id.trim();
            if vid.is_empty() {
                continue;
            }
            let display = if entry.name.trim().is_empty() {
                let short_id: String = vid.chars().take(10).collect();
                format!("ElevenLabs {short_id}")
            } else {
                format!("ElevenLabs {}", entry.name.trim())
            };
            out.push(make_cloud_voice(
                &format!("elevenlabs:{vid}"),
                &display,
                "Neutral",
                "multilingual",
                "Cloud:ElevenLabs",
            ));
        }
    }

    if config.openai.enabled && !config.openai.api_key.trim().is_empty() {
        let openai_voices = [
            ("openai:alloy", "OpenAI Alloy (Balanced)", "Neutral", "multilingual"),
            ("openai:ash", "OpenAI Ash (Warm Male)", "Male", "multilingual"),
            ("openai:ballad", "OpenAI Ballad (Storyteller)", "Male", "multilingual"),
            ("openai:coral", "OpenAI Coral (Clear Female)", "Female", "multilingual"),
            ("openai:echo", "OpenAI Echo (Crisp Male)", "Male", "multilingual"),
            ("openai:fable", "OpenAI Fable (Expressive)", "Neutral", "multilingual"),
            ("openai:nova", "OpenAI Nova (Bright Female)", "Female", "multilingual"),
            ("openai:onyx", "OpenAI Onyx (Deep Male)", "Male", "multilingual"),
            ("openai:sage", "OpenAI Sage (Calm Female)", "Female", "multilingual"),
            ("openai:shimmer", "OpenAI Shimmer (Soft Female)", "Female", "multilingual"),
            ("openai:verse", "OpenAI Verse (Dynamic Male)", "Male", "multilingual"),
        ];
        for (short_name, friendly, gender, locale) in openai_voices {
            out.push(make_cloud_voice(
                short_name,
                friendly,
                gender,
                locale,
                "Cloud:OpenAI",
            ));
        }
    }

    if config.minimax.enabled && !config.minimax.api_key.trim().is_empty() {
        let minimax_voices = [
            ("minimax:female-shaonv", "MiniMax 少女音色 (Shaonv)", "Female", "zh-CN"),
            ("minimax:female-yujie", "MiniMax 御姐音色 (Yujie)", "Female", "zh-CN"),
            ("minimax:male-qn-qingse", "MiniMax 青涩青年 (Qingse)", "Male", "zh-CN"),
            ("minimax:male-qn-jingying", "MiniMax 精英青年 (Jingying)", "Male", "zh-CN"),
            ("minimax:presenter_male", "MiniMax 男性主持人 (Presenter)", "Male", "zh-CN"),
            ("minimax:presenter_female", "MiniMax 女性主持人 (Presenter)", "Female", "zh-CN"),
            ("minimax:audiobook_male_1", "MiniMax 男性有声书 (Audiobook)", "Male", "zh-CN"),
            ("minimax:audiobook_female_1", "MiniMax 女性有声书 (Audiobook)", "Female", "zh-CN"),
            ("minimax:female-tianmei", "MiniMax 甜美女性 (Tianmei)", "Female", "zh-CN"),
            ("minimax:female-chengshu", "MiniMax 成熟女性 (Chengshu)", "Female", "zh-CN"),
            ("minimax:male-qn-badao", "MiniMax 霸道青年 (Badao)", "Male", "zh-CN"),
            ("minimax:male-qn-daxuesheng", "MiniMax 大学生青年 (Daxuesheng)", "Male", "zh-CN"),
            ("minimax:English_expressive_narrator", "MiniMax Expressive Narrator", "Male", "en-US"),
            ("minimax:English_CalmWoman", "MiniMax Calm Woman", "Female", "en-US"),
            ("minimax:English_Trustworth_Man", "MiniMax Trustworthy Man", "Male", "en-US"),
        ];
        for (short_name, friendly, gender, locale) in minimax_voices {
            out.push(make_cloud_voice(
                short_name,
                friendly,
                gender,
                locale,
                "Cloud:MiniMax",
            ));
        }
        for entry in &config.minimax.custom_voices {
            let vid = entry.voice_id.trim();
            if vid.is_empty() {
                continue;
            }
            let display = if entry.name.trim().is_empty() {
                format!("MiniMax {vid}")
            } else {
                format!("MiniMax {}", entry.name.trim())
            };
            out.push(make_cloud_voice(
                &format!("minimax:{vid}"),
                &display,
                "Neutral",
                "multilingual",
                "Cloud:MiniMax",
            ));
        }
    }

    if config.azure.enabled && !config.azure.api_key.trim().is_empty() {
        let azure_voices = [
            ("azure:zh-CN-XiaoxiaoNeural", "Azure Xiaoxiao (晓晓)", "Female", "zh-CN"),
            ("azure:zh-CN-YunxiNeural", "Azure Yunxi (云希)", "Male", "zh-CN"),
            ("azure:zh-CN-XiaochenMultilingualNeural", "Azure Xiaochen Multilingual", "Female", "zh-CN"),
            ("azure:zh-CN-YunjianNeural", "Azure Yunjian (云健)", "Male", "zh-CN"),
            ("azure:en-US-AvaMultilingualNeural", "Azure Ava Multilingual", "Female", "en-US"),
            ("azure:en-US-AndrewMultilingualNeural", "Azure Andrew Multilingual", "Male", "en-US"),
            ("azure:en-US-JennyNeural", "Azure Jenny", "Female", "en-US"),
            ("azure:en-US-GuyNeural", "Azure Guy", "Male", "en-US"),
            ("azure:ja-JP-NanamiNeural", "Azure Nanami (日本語)", "Female", "ja-JP"),
            ("azure:ko-KR-SunHiNeural", "Azure SunHi (한국어)", "Female", "ko-KR"),
        ];
        for (short_name, friendly, gender, locale) in azure_voices {
            out.push(make_cloud_voice(
                short_name,
                friendly,
                gender,
                locale,
                "Cloud:Azure",
            ));
        }
    }

    if config.fish.enabled && !config.fish.api_key.trim().is_empty() {
        let mut added = false;
        for entry in &config.fish.custom_voices {
            let ref_id = entry.reference_id.trim();
            if ref_id.is_empty() {
                continue;
            }
            let display = if entry.name.trim().is_empty() {
                let short_id: String = ref_id.chars().take(10).collect();
                format!("Fish {short_id}")
            } else {
                entry.name.trim().to_string()
            };
            out.push(make_cloud_voice(
                &format!("fish:{ref_id}"),
                &display,
                "Neutral",
                "multilingual",
                "Cloud:FishAudio",
            ));
            added = true;
        }
        if !added {
            out.push(make_cloud_voice(
                "fish:default",
                "Fish Audio Default",
                "Neutral",
                "multilingual",
                "Cloud:FishAudio",
            ));
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_cloud_voice_prefixes() {
        assert_eq!(
            detect_cloud_provider("openai:alloy"),
            Some((CloudProvider::OpenAi, "alloy"))
        );
        assert_eq!(
            detect_cloud_provider("minimax:female-shaonv"),
            Some((CloudProvider::MiniMax, "female-shaonv"))
        );
        assert_eq!(
            detect_cloud_provider("azure:zh-CN-XiaoxiaoNeural"),
            Some((CloudProvider::Azure, "zh-CN-XiaoxiaoNeural"))
        );
        assert_eq!(
            detect_cloud_provider("fish:7f92f8afb8ec43bf81429cc1c9199cb1"),
            Some((CloudProvider::FishAudio, "7f92f8afb8ec43bf81429cc1c9199cb1"))
        );
        assert_eq!(
            detect_cloud_provider("doubao:zh_female_wenrouxiaoya_uranus_bigtts"),
            Some((CloudProvider::Doubao, "zh_female_wenrouxiaoya_uranus_bigtts"))
        );
        assert_eq!(
            detect_cloud_provider("elevenlabs:EXAVITQu4vr4xnSDxMaL"),
            Some((CloudProvider::ElevenLabs, "EXAVITQu4vr4xnSDxMaL"))
        );
        assert_eq!(
            detect_cloud_provider("fal:seed-tts-v3:tuanzi_zh"),
            Some((CloudProvider::Fal, "seed-tts-v3:tuanzi_zh"))
        );
        assert!(is_fish_audio_voice("fish:default"));
        assert!(!is_fish_audio_voice("azure:zh-CN-XiaoxiaoNeural"));
        assert_eq!(detect_cloud_provider("zh-CN-XiaoxiaoNeural"), None);
        assert_eq!(detect_cloud_provider("local:my-voice"), None);
        assert_eq!(detect_cloud_provider("openai:   "), None);
    }

    #[test]
    fn strips_inline_emotion_tags_cleanly() {
        assert_eq!(
            strip_emotion_tags("[温柔缓慢] 我始终认为，[sigh] 任何时候都不晚。"),
            "我始终认为，任何时候都不晚。"
        );
        assert_eq!(
            strip_emotion_tags("[whispering] Hello [laughs] world!"),
            "Hello world!"
        );
        assert_eq!(
            strip_emotion_tags("Normal sentence without tags."),
            "Normal sentence without tags."
        );
    }

    #[test]
    fn lists_voices_only_for_enabled_providers_with_api_key() {
        let mut cfg = CloudTtsConfig::default();
        assert!(cloud_voices_for_config(&cfg).is_empty());

        cfg.openai.enabled = true;
        assert!(cloud_voices_for_config(&cfg).is_empty());

        cfg.openai.api_key = "sk-test".to_string();
        let voices = cloud_voices_for_config(&cfg);
        assert!(voices.iter().any(|v| v.short_name == "openai:alloy"));
        assert!(!voices.iter().any(|v| v.short_name.starts_with("minimax:")));

        cfg.minimax.enabled = true;
        cfg.minimax.api_key = "mm-test".to_string();
        cfg.azure.enabled = true;
        cfg.azure.api_key = "az-test".to_string();
        let all = cloud_voices_for_config(&cfg);
        assert!(all.iter().any(|v| v.short_name.starts_with("openai:")));
        assert!(all.iter().any(|v| v.short_name.starts_with("minimax:")));
        assert!(all.iter().any(|v| v.short_name.starts_with("azure:")));
    }

    #[test]
    fn escapes_xml_and_infers_azure_locale() {
        assert_eq!(escape_xml("A & B < C > \"D\" 'E'"), "A &amp; B &lt; C &gt; &quot;D&quot; &apos;E&apos;");
        assert_eq!(infer_locale_from_azure_voice("zh-CN-XiaoxiaoNeural"), "zh-CN");
        assert_eq!(infer_locale_from_azure_voice("ja-JP-NanamiNeural"), "ja-JP");
        assert_eq!(infer_locale_from_azure_voice("custom"), "en-US");
    }

    #[test]
    fn parses_pitch_semitones_safely() {
        assert_eq!(parse_pitch_semitones("+0Hz"), 0);
        assert_eq!(parse_pitch_semitones("+10Hz"), 2);
        assert_eq!(parse_pitch_semitones("-15Hz"), -3);
        assert_eq!(parse_pitch_semitones("+999Hz"), 12);
    }

    /// Spawn a tiny real HTTP/1.1 mock server on 127.0.0.1 that captures the raw request
    /// and replies with a caller-supplied status + headers + body.
    async fn spawn_mock_http(
        responses: Vec<(&'static str, &'static str, Vec<u8>)>,
    ) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let mut captured = Vec::new();
            for (status, content_type, body) in responses {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 65536];
                let mut total = 0usize;
                loop {
                    let n = sock.read(&mut buf[total..]).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    total += n;
                    let text = String::from_utf8_lossy(&buf[..total]);
                    if let Some(hdr_end) = text.find("\r\n\r\n") {
                        let cl = text[..hdr_end]
                            .lines()
                            .find_map(|l| {
                                let (k, v) = l.split_once(':')?;
                                if k.eq_ignore_ascii_case("content-length") {
                                    v.trim().parse::<usize>().ok()
                                } else {
                                    None
                                }
                            })
                            .unwrap_or(0);
                        if total >= hdr_end + 4 + cl {
                            break;
                        }
                    }
                }
                captured.push(String::from_utf8_lossy(&buf[..total]).to_string());
                let header = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                sock.write_all(header.as_bytes()).await.unwrap();
                sock.write_all(&body).await.unwrap();
                let _ = sock.shutdown().await;
            }
            captured
        });
        (format!("http://{addr}"), handle)
    }

    #[tokio::test]
    async fn doubao_volcengine_ndjson_wire_protocol_and_headers() {
        let fake_mp3_1 = b"ID3\x03\x00\x00\x00\x00\x00\x00chunk1";
        let fake_mp3_2 = b"chunk2_audio_bytes";
        let ndjson = format!(
            "{}\n{}\n{}\n",
            serde_json::json!({ "code": 0, "message": "", "data": BASE64.encode(fake_mp3_1) }),
            serde_json::json!({ "code": 0, "message": "", "data": BASE64.encode(fake_mp3_2) }),
            serde_json::json!({ "code": 20000000, "message": "ok" }),
        );
        let (base_url, handle) =
            spawn_mock_http(vec![("200 OK", "application/json", ndjson.into_bytes())]).await;

        let engine = DoubaoTtsEngine::new(DoubaoTtsConfig {
            enabled: true,
            mode: "volcengine".to_string(),
            api_key: "secret-access-token".to_string(),
            app_id: "app-998877".to_string(),
            resource_id: "seed-tts-3.0".to_string(),
            base_url: format!("{base_url}/api/v3/tts/unidirectional"),
            ..Default::default()
        });

        let out = engine
            .synthesize(&SynthesizeRequest {
                text: "你好世界".to_string(),
                voice: "doubao:zh_female_wenrouxiaoya_uranus_bigtts".to_string(),
                rate: "+10%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            })
            .await
            .expect("doubao synthesis should succeed");

        let mut expected = Vec::new();
        expected.extend_from_slice(fake_mp3_1);
        expected.extend_from_slice(fake_mp3_2);
        assert_eq!(out.audio_mp3, expected);

        let reqs = handle.await.unwrap();
        assert_eq!(reqs.len(), 1);
        let raw = &reqs[0].to_ascii_lowercase();
        assert!(raw.contains("x-api-app-id: app-998877"), "missing app id header: {}", reqs[0]);
        assert!(raw.contains("x-api-access-key: secret-access-token"));
        assert!(raw.contains("x-api-resource-id: seed-tts-3.0"));
        assert!(reqs[0].contains("zh_female_wenrouxiaoya_uranus_bigtts"));
    }

    #[tokio::test]
    async fn elevenlabs_direct_and_multipart_clone_wire_protocol() {
        let fake_mp3 = b"ID3\x03\x00\x00\x00\x00\x00\x00elevenlabs_mp3_payload".to_vec();
        let clone_resp = serde_json::json!({ "voice_id": "el_cloned_abc123" })
            .to_string()
            .into_bytes();
        let (base_url, handle) = spawn_mock_http(vec![
            ("200 OK", "application/json", clone_resp),
            ("200 OK", "audio/mpeg", fake_mp3.clone()),
        ])
        .await;

        let mut cfg = CloudTtsConfig::default();
        cfg.elevenlabs.enabled = true;
        cfg.elevenlabs.api_key = "sk_el_test".to_string();
        cfg.elevenlabs.base_url = base_url;

        let cloned = clone_cloud_voice(
            &mut cfg,
            CloudProvider::ElevenLabs,
            "My Podcast Voice",
            b"RIFF....WAVEfmt ",
            "wav",
        )
        .await
        .expect("elevenlabs clone should succeed");

        assert_eq!(cloned.voice_id, "el_cloned_abc123");
        assert_eq!(cloned.short_name, "elevenlabs:el_cloned_abc123");
        assert!(cloud_voices_for_config(&cfg)
            .iter()
            .any(|v| v.short_name == "elevenlabs:el_cloned_abc123"));

        let out = synthesize_cloud_request(
            &cfg,
            &SynthesizeRequest {
                text: "Hello cloned voice!".to_string(),
                voice: cloned.short_name,
                rate: "+0%".to_string(),
                pitch: "+0Hz".to_string(),
                volume: "+0%".to_string(),
            },
        )
        .await
        .expect("elevenlabs synth should succeed");
        assert_eq!(out.audio_mp3, fake_mp3);

        let reqs = handle.await.unwrap();
        assert_eq!(reqs.len(), 2);
        assert!(reqs[0].starts_with("POST /v1/voices/add "));
        assert!(reqs[0].to_ascii_lowercase().contains("xi-api-key: sk_el_test"));
        assert!(reqs[0].contains("My Podcast Voice"));
        assert!(reqs[1].starts_with("POST /v1/text-to-speech/el_cloned_abc123?output_format=mp3_44100_128 "));
    }

    #[tokio::test]
    async fn minimax_two_step_clone_and_fish_clone_wire_protocol() {
        let mm_upload_resp = serde_json::json!({
            "file": { "file_id": 987654321 },
            "base_resp": { "status_code": 0, "status_msg": "success" }
        })
        .to_string()
        .into_bytes();
        let mm_clone_resp = serde_json::json!({
            "base_resp": { "status_code": 0, "status_msg": "success" }
        })
        .to_string()
        .into_bytes();
        let fish_clone_resp = serde_json::json!({
            "_id": "fish_ref_999"
        })
        .to_string()
        .into_bytes();

        let (base_url, handle) = spawn_mock_http(vec![
            ("200 OK", "application/json", mm_upload_resp),
            ("200 OK", "application/json", mm_clone_resp),
            ("200 OK", "application/json", fish_clone_resp),
        ])
        .await;

        let mut cfg = CloudTtsConfig::default();
        cfg.minimax.enabled = true;
        cfg.minimax.api_key = "mm_key".to_string();
        cfg.minimax.base_url = format!("{base_url}/v1");
        cfg.fish.enabled = true;
        cfg.fish.api_key = "fish_key".to_string();
        cfg.fish.base_url = base_url;

        let mm_res = clone_cloud_voice(&mut cfg, CloudProvider::MiniMax, "小王克隆", b"RIFFdata", "wav")
            .await
            .expect("minimax 2-step clone should succeed");
        assert!(mm_res.short_name.starts_with("minimax:vf_"));
        assert!(cloud_voices_for_config(&cfg)
            .iter()
            .any(|v| v.short_name == mm_res.short_name));

        let fish_res = clone_cloud_voice(&mut cfg, CloudProvider::FishAudio, "电台克隆", b"RIFFdata", "wav")
            .await
            .expect("fish clone should succeed");
        assert_eq!(fish_res.short_name, "fish:fish_ref_999");
        assert!(cloud_voices_for_config(&cfg)
            .iter()
            .any(|v| v.short_name == "fish:fish_ref_999"));

        let reqs = handle.await.unwrap();
        assert_eq!(reqs.len(), 3);
        assert!(reqs[0].starts_with("POST /v1/files/upload "));
        assert!(reqs[0].contains("voice_clone"));
        assert!(reqs[1].starts_with("POST /v1/voice_clone "));
        assert!(reqs[1].contains("987654321"));
        assert!(reqs[2].starts_with("POST /model "));
        assert!(reqs[2].contains("train_mode"));
    }
}
