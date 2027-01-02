use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Mutex;
use tts_core::{
    aligner::align_block_cues,
    audio_post::{split_mp3_by_ranges, trim_mp3_edge_silence, SplitAudioRange},
    cloud::{
        clone_cloud_voice, cloud_voices_for_config, default_cloud_config_path, design_cloud_voice,
        detect_cloud_provider, is_cloud_voice, is_fish_audio_voice, load_cloud_config,
        load_cloud_config_with_env, save_cloud_config, strip_emotion_tags,
        synthesize_cloud_request, CloudProvider, CloudTtsConfig,
    },
    edge::{EdgeTtsClient, SynthesizeRequest, VoiceInfo},
    export::{to_cues_json, to_srt, to_vtt, CuesManifest},
    mcp_history::{
        append_history_entry, build_text_preview, load_history, new_entry_id, now_epoch_ms,
        McpHistoryEntry,
    },
    parser::{compute_block_hash, parse_markdown_blocks, BlockKind, DocumentBlock, ParseOptions},
    pronunciation::{apply_pronunciation_rules, load_pronunciation_rules},
    synthesize_markdown_document_with_cloud, CachedBlockAudio,
};

const DEFAULT_VOICE: &str = "en-US-AndrewMultilingualNeural";
const DEFAULT_RATE: &str = "+0%";
const DEFAULT_PITCH: &str = "+0Hz";
const DEFAULT_VOLUME: &str = "+0%";

#[derive(Debug)]
pub enum ToolError {
    UnknownTool(String),
    InvalidArgs(String),
    Execution(String),
}

impl fmt::Display for ToolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ToolError::UnknownTool(name) => write!(f, "Unknown tool: {name}"),
            ToolError::InvalidArgs(msg) => write!(f, "Invalid arguments: {msg}"),
            ToolError::Execution(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for ToolError {}

pub struct ToolState {
    client: EdgeTtsClient,
    voices_cache: Mutex<Option<Vec<VoiceInfo>>>,
    block_cache: Mutex<HashMap<String, CachedBlockAudio>>,
    cloud_config_override: Option<CloudTtsConfig>,
}

impl Default for ToolState {
    fn default() -> Self {
        Self::new()
    }
}

impl ToolState {
    pub fn new() -> Self {
        Self {
            client: EdgeTtsClient::new(),
            voices_cache: Mutex::new(None),
            block_cache: Mutex::new(HashMap::new()),
            cloud_config_override: None,
        }
    }

    #[cfg(test)]
    pub fn with_cloud_config(cloud_cfg: CloudTtsConfig) -> Self {
        Self {
            client: EdgeTtsClient::new(),
            voices_cache: Mutex::new(None),
            block_cache: Mutex::new(HashMap::new()),
            cloud_config_override: Some(cloud_cfg),
        }
    }

    fn load_effective_cloud_config(&self) -> CloudTtsConfig {
        match &self.cloud_config_override {
            Some(cfg) => cfg.clone(),
            None => load_cloud_config_with_env(),
        }
    }

    pub async fn call_tool(&self, name: &str, arguments: Value) -> Result<Value, ToolError> {
        match name {
            "list_voices" => self.handle_list_voices(arguments).await,
            "get_cloud_tts_status" => self.handle_get_cloud_tts_status().await,
            "design_cloud_voice" => self.handle_design_cloud_voice(arguments).await,
            "clone_cloud_voice" => self.handle_clone_cloud_voice(arguments).await,
            "list_mcp_history" => self.handle_list_mcp_history(arguments).await,
            "synthesize_speech" => self.handle_synthesize_speech(arguments).await,
            "synthesize_markdown" => self.handle_synthesize_markdown(arguments).await,
            "parse_markdown_script" => self.handle_parse_markdown_script(arguments).await,
            "list_scenario_projects" => self.handle_list_scenario_projects(arguments).await,
            "save_scenario_project" => self.handle_save_scenario_project(arguments).await,
            "synthesize_scenario_project" => {
                self.handle_synthesize_scenario_project(arguments).await
            }
            other => Err(ToolError::UnknownTool(other.to_string())),
        }
    }

    async fn handle_list_voices(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: ListVoicesArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let provider_filter = args
            .provider
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s != "all");

        let include_edge = match provider_filter.as_deref() {
            None => true,
            Some("edge") => true,
            _ => false,
        };
        let include_cloud = match provider_filter.as_deref() {
            None => true,
            Some("edge") => false,
            _ => true,
        };

        let mut voices: Vec<VoiceInfo> = Vec::new();
        if include_cloud {
            let cloud_cfg = self.load_effective_cloud_config();
            let mut cloud_voices = cloud_voices_for_config(&cloud_cfg);
            if let Some(ref pf) = provider_filter {
                if pf != "cloud" {
                    let target_provider = CloudProvider::from_id(pf);
                    cloud_voices.retain(|v| match (target_provider, detect_cloud_provider(&v.short_name)) {
                        (Some(want), Some((got, _))) => want == got,
                        _ => v.status.to_ascii_lowercase().contains(pf)
                            || v.short_name.to_ascii_lowercase().starts_with(pf),
                    });
                }
            }
            voices.extend(cloud_voices);
        }

        if include_edge {
            let edge_voices = {
                let mut guard = self.voices_cache.lock().await;
                if args.refresh || guard.is_none() {
                    let fetched = self
                        .client
                        .list_voices()
                        .await
                        .map_err(|e| ToolError::Execution(format!("Failed to list voices: {e}")))?;
                    *guard = Some(fetched);
                }
                guard.as_ref().cloned().unwrap_or_default()
            };
            voices.extend(edge_voices);
        }

        let locale_filter = args.locale.as_deref().map(|s| s.trim().to_ascii_lowercase());
        let gender_filter = args.gender.as_deref().map(|s| s.trim().to_ascii_lowercase());
        let search_filter = args.search.as_deref().map(|s| s.trim().to_ascii_lowercase());

        let filtered: Vec<&VoiceInfo> = voices
            .iter()
            .filter(|v| {
                if let Some(ref loc) = locale_filter {
                    if !loc.is_empty() && !v.locale.to_ascii_lowercase().starts_with(loc) {
                        return false;
                    }
                }
                if let Some(ref gen) = gender_filter {
                    if !gen.is_empty() && v.gender.to_ascii_lowercase() != *gen {
                        return false;
                    }
                }
                if let Some(ref q) = search_filter {
                    if !q.is_empty() {
                        let hay_short = v.short_name.to_ascii_lowercase();
                        let hay_friendly = v.friendly_name.to_ascii_lowercase();
                        let hay_locale = v.locale.to_ascii_lowercase();
                        let hay_status = v.status.to_ascii_lowercase();
                        if !hay_short.contains(q)
                            && !hay_friendly.contains(q)
                            && !hay_locale.contains(q)
                            && !hay_status.contains(q)
                        {
                            return false;
                        }
                    }
                }
                true
            })
            .collect();

        let total_matched = filtered.len();
        let limit = args.limit.unwrap_or(50).clamp(1, 500);
        let returned: Vec<Value> = filtered
            .into_iter()
            .take(limit)
            .map(|v| {
                json!({
                    "shortName": v.short_name,
                    "locale": v.locale,
                    "gender": v.gender,
                    "friendlyName": v.friendly_name,
                    "provider": v.status,
                })
            })
            .collect();

        Ok(json!({
            "totalCatalog": voices.len(),
            "totalMatched": total_matched,
            "returned": returned.len(),
            "voices": returned,
        }))
    }

    async fn handle_get_cloud_tts_status(&self) -> Result<Value, ToolError> {
        let cfg = self.load_effective_cloud_config();
        let cloud_voices = cloud_voices_for_config(&cfg);
        let config_path = default_cloud_config_path()
            .map(|p| p.display().to_string())
            .unwrap_or_default();

        Ok(json!({
            "configPath": config_path,
            "hasAnyEnabled": cfg.has_any_enabled(),
            "availableCloudVoiceCount": cloud_voices.len(),
            "providers": {
                "fal": {
                    "enabled": cfg.fal.enabled,
                    "ready": cfg.fal.enabled && !cfg.fal.api_key.trim().is_empty(),
                    "defaultModel": cfg.fal.default_model,
                    "enabledModels": cfg.fal.enabled_models,
                    "customVoiceCount": cfg.fal.custom_voices.len(),
                    "voicePrefix": "fal:",
                },
                "openai": {
                    "enabled": cfg.openai.enabled,
                    "ready": cfg.openai.enabled && !cfg.openai.api_key.trim().is_empty(),
                    "model": cfg.openai.model,
                    "voicePrefix": "openai:",
                },
                "minimax": {
                    "enabled": cfg.minimax.enabled,
                    "ready": cfg.minimax.enabled && !cfg.minimax.api_key.trim().is_empty(),
                    "model": cfg.minimax.model,
                    "customVoiceCount": cfg.minimax.custom_voices.len(),
                    "voicePrefix": "minimax:",
                },
                "azure": {
                    "enabled": cfg.azure.enabled,
                    "ready": cfg.azure.enabled && !cfg.azure.api_key.trim().is_empty(),
                    "region": cfg.azure.region,
                    "defaultStyle": cfg.azure.default_style,
                    "voicePrefix": "azure:",
                },
                "fish": {
                    "enabled": cfg.fish.enabled,
                    "ready": cfg.fish.enabled && !cfg.fish.api_key.trim().is_empty(),
                    "model": cfg.fish.model,
                    "customVoiceCount": cfg.fish.custom_voices.len(),
                    "voicePrefix": "fish:",
                },
                "doubao": {
                    "enabled": cfg.doubao.enabled,
                    "ready": cfg.doubao.enabled && !cfg.doubao.api_key.trim().is_empty(),
                    "mode": cfg.doubao.mode,
                    "resourceId": cfg.doubao.resource_id,
                    "customVoiceCount": cfg.doubao.custom_voices.len(),
                    "voicePrefix": "doubao:",
                },
                "elevenlabs": {
                    "enabled": cfg.elevenlabs.enabled,
                    "ready": cfg.elevenlabs.enabled && !cfg.elevenlabs.api_key.trim().is_empty(),
                    "modelId": cfg.elevenlabs.model_id,
                    "customVoiceCount": cfg.elevenlabs.custom_voices.len(),
                    "voicePrefix": "elevenlabs:",
                },
            }
        }))
    }

    async fn handle_design_cloud_voice(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: DesignCloudVoiceArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let mut cfg = self.load_effective_cloud_config();
        let preview_text = args.preview_text.as_deref().unwrap_or("");
        let result = design_cloud_voice(&mut cfg, &args.name, &args.prompt, preview_text)
            .await
            .map_err(|e| ToolError::Execution(format!("Voice design failed: {e}")))?;

        // Persist the newly registered custom voice to the shared disk config (without overwriting disk keys with env keys).
        let mut disk_cfg = load_cloud_config();
        if !disk_cfg
            .fal
            .custom_voices
            .iter()
            .any(|v| v.voice_id.trim() == result.voice_id)
        {
            disk_cfg.fal.custom_voices.push(tts_core::cloud::CustomCloudVoiceEntry {
                name: args.name.trim().to_string(),
                voice_id: result.voice_id.clone(),
            });
            let _ = save_cloud_config(&disk_cfg);
        }

        Ok(json!({
            "provider": result.provider,
            "voiceId": result.voice_id,
            "shortName": result.short_name,
            "displayName": result.display_name,
            "previewAudioUrl": result.preview_audio_url,
            "savedToConfig": true,
        }))
    }

    async fn handle_clone_cloud_voice(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: CloneCloudVoiceArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let provider = CloudProvider::from_id(&args.provider).ok_or_else(|| {
            ToolError::InvalidArgs(format!(
                "Unsupported provider `{}` (expected `fal`, `elevenlabs`, `minimax`, or `fish`)",
                args.provider
            ))
        })?;

        let audio_path = resolve_path(&args.audio_path)?;
        let audio_bytes = tokio::fs::read(&audio_path).await.map_err(|e| {
            ToolError::Execution(format!(
                "Failed to read audio sample {}: {e}",
                audio_path.display()
            ))
        })?;
        let ext = audio_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("wav");

        let mut cfg = self.load_effective_cloud_config();
        let result = clone_cloud_voice(&mut cfg, provider, &args.name, &audio_bytes, ext)
            .await
            .map_err(|e| ToolError::Execution(format!("Cloud voice clone failed: {e}")))?;

        // Persist the cloned voice ID to disk config so Desktop and future MCP calls see it.
        let mut disk_cfg = load_cloud_config();
        match provider {
            CloudProvider::Fal => {
                if !disk_cfg.fal.custom_voices.iter().any(|v| v.voice_id == result.voice_id) {
                    disk_cfg.fal.custom_voices.push(tts_core::cloud::CustomCloudVoiceEntry {
                        name: args.name.trim().to_string(),
                        voice_id: result.voice_id.clone(),
                    });
                }
            }
            CloudProvider::ElevenLabs => {
                if !disk_cfg.elevenlabs.custom_voices.iter().any(|v| v.voice_id == result.voice_id) {
                    disk_cfg.elevenlabs.custom_voices.push(tts_core::cloud::CustomCloudVoiceEntry {
                        name: args.name.trim().to_string(),
                        voice_id: result.voice_id.clone(),
                    });
                }
            }
            CloudProvider::MiniMax => {
                if !disk_cfg.minimax.custom_voices.iter().any(|v| v.voice_id == result.voice_id) {
                    disk_cfg.minimax.custom_voices.push(tts_core::cloud::CustomCloudVoiceEntry {
                        name: args.name.trim().to_string(),
                        voice_id: result.voice_id.clone(),
                    });
                }
            }
            CloudProvider::FishAudio => {
                if !disk_cfg.fish.custom_voices.iter().any(|v| v.reference_id == result.voice_id) {
                    disk_cfg.fish.custom_voices.push(tts_core::cloud::FishAudioVoiceEntry {
                        name: args.name.trim().to_string(),
                        reference_id: result.voice_id.clone(),
                    });
                }
            }
            _ => {}
        }
        let _ = save_cloud_config(&disk_cfg);

        Ok(json!({
            "provider": result.provider,
            "voiceId": result.voice_id,
            "shortName": result.short_name,
            "displayName": result.display_name,
            "savedToConfig": true,
        }))
    }

    async fn handle_list_mcp_history(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: ListMcpHistoryArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let mut entries = load_history();
        if let Some(ref tool_filter) = args.tool {
            let trimmed = tool_filter.trim();
            if !trimmed.is_empty() {
                entries.retain(|e| e.tool.eq_ignore_ascii_case(trimmed));
            }
        }
        let total = entries.len();
        let limit = args.limit.unwrap_or(20).clamp(1, 200);
        entries.truncate(limit);

        Ok(json!({
            "total": total,
            "returned": entries.len(),
            "entries": entries,
        }))
    }

    async fn handle_synthesize_speech(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: SynthesizeSpeechArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let text = args.text.trim();
        if text.is_empty() {
            return Err(ToolError::InvalidArgs("`text` must not be empty".to_string()));
        }

        let output_path = resolve_path(&args.output_path)?;
        if let Some(parent) = output_path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await.map_err(|e| {
                    ToolError::Execution(format!(
                        "Failed to create directory {}: {e}",
                        parent.display()
                    ))
                })?;
            }
        }

        let voice = args.voice.unwrap_or_else(|| DEFAULT_VOICE.to_string());
        let rate = args.rate.unwrap_or_else(|| DEFAULT_RATE.to_string());
        let pitch = args.pitch.unwrap_or_else(|| DEFAULT_PITCH.to_string());
        let volume = args.volume.unwrap_or_else(|| DEFAULT_VOLUME.to_string());

        let base_text = if is_fish_audio_voice(&voice) {
            text.to_string()
        } else {
            strip_emotion_tags(text)
        };
        let rules = load_pronunciation_rules();
        let spoken_text = apply_pronunciation_rules(&base_text, &rules);

        let req = SynthesizeRequest {
            text: spoken_text,
            voice: voice.clone(),
            rate: rate.clone(),
            pitch: pitch.clone(),
            volume: volume.clone(),
        };

        let output = if is_cloud_voice(&voice) {
            let cloud_cfg = self.load_effective_cloud_config();
            synthesize_cloud_request(&cloud_cfg, &req)
                .await
                .map_err(|e| ToolError::Execution(format!("Cloud TTS synthesis failed: {e}")))?
        } else {
            self.client
                .synthesize(&req)
                .await
                .map_err(|e| ToolError::Execution(format!("Edge TTS synthesis failed: {e}")))?
        };

        tokio::fs::write(&output_path, &output.audio_mp3)
            .await
            .map_err(|e| {
                ToolError::Execution(format!(
                    "Failed to write MP3 to {}: {e}",
                    output_path.display()
                ))
            })?;

        let cues = align_block_cues(
            "blk-001",
            text,
            &output.boundaries,
            0.0,
            output.duration_secs,
            0,
        );

        let duration_secs = (output.duration_secs * 1000.0).round() / 1000.0;
        let audio_file_name = output_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("audio.mp3")
            .to_string();
        let default_title = output_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("audio")
            .to_string();
        let title = args.title.unwrap_or(default_title);

        let mut written_files = serde_json::Map::new();
        written_files.insert(
            "mp3".to_string(),
            Value::String(output_path.display().to_string()),
        );

        let subtitle_formats = args.subtitle_formats.unwrap_or_default();
        for fmt_name in &subtitle_formats {
            match fmt_name.as_str() {
                "srt" => {
                    let path = sibling_path(&output_path, "srt");
                    tokio::fs::write(&path, to_srt(&cues)).await.map_err(|e| {
                        ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                    })?;
                    written_files.insert("srt".to_string(), Value::String(path.display().to_string()));
                }
                "vtt" => {
                    let path = sibling_path(&output_path, "vtt");
                    tokio::fs::write(&path, to_vtt(&cues)).await.map_err(|e| {
                        ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                    })?;
                    written_files.insert("vtt".to_string(), Value::String(path.display().to_string()));
                }
                "cues_json" => {
                    let block = DocumentBlock {
                        id: "blk-001".to_string(),
                        index: 0,
                        kind: BlockKind::Paragraph,
                        raw_markdown: text.to_string(),
                        plain_text: text.to_string(),
                        voice: voice.clone(),
                        rate: rate.clone(),
                        pitch: pitch.clone(),
                        content_hash: compute_block_hash(text, &voice, &rate, &pitch),
                        pause_before_ms: 0,
                    };
                    let manifest = CuesManifest {
                        version: "1.0".to_string(),
                        title: title.clone(),
                        audio_url: audio_file_name.clone(),
                        duration: duration_secs,
                        blocks: vec![block],
                        cues: cues.clone(),
                    };
                    let json_str = to_cues_json(&manifest)
                        .map_err(|e| ToolError::Execution(format!("Failed to serialize cues.json: {e}")))?;
                    let path = sibling_path(&output_path, "cues.json");
                    tokio::fs::write(&path, json_str).await.map_err(|e| {
                        ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                    })?;
                    written_files.insert(
                        "cuesJson".to_string(),
                        Value::String(path.display().to_string()),
                    );
                }
                other => {
                    return Err(ToolError::InvalidArgs(format!(
                        "Unsupported subtitle format `{other}` (expected `srt`, `vtt`, or `cues_json`)"
                    )));
                }
            }
        }

        let written_file_list: Vec<String> = written_files
            .values()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        let history_entry = McpHistoryEntry {
            id: new_entry_id(),
            tool: "synthesize_speech".to_string(),
            title: title.clone(),
            audio_path: output_path.display().to_string(),
            voice: voice.clone(),
            rate: rate.clone(),
            pitch: pitch.clone(),
            duration_secs,
            bytes: output.audio_mp3.len() as u64,
            cue_count: cues.len(),
            block_count: Some(1),
            text_preview: build_text_preview(text, 160),
            written_files: written_file_list,
            created_at_ms: now_epoch_ms(),
        };
        if let Err(err) = append_history_entry(history_entry) {
            eprintln!("[edge-tts-mcp] warning: failed to record MCP history: {err}");
        }

        Ok(json!({
            "audioPath": output_path.display().to_string(),
            "bytes": output.audio_mp3.len(),
            "durationSecs": duration_secs,
            "voice": voice,
            "rate": rate,
            "pitch": pitch,
            "volume": volume,
            "cueCount": cues.len(),
            "writtenFiles": written_files,
        }))
    }

    async fn handle_synthesize_markdown(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: SynthesizeMarkdownArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let (markdown, inferred_base) =
            load_markdown_source(args.markdown.as_deref(), args.input_path.as_deref()).await?;

        let output_dir = resolve_path(&args.output_dir)?;
        tokio::fs::create_dir_all(&output_dir).await.map_err(|e| {
            ToolError::Execution(format!(
                "Failed to create output directory {}: {e}",
                output_dir.display()
            ))
        })?;

        let base_name = args
            .base_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(sanitize_base_name)
            .or(inferred_base)
            .unwrap_or_else(|| "audio".to_string());

        let title = args
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&base_name)
            .to_string();

        let options = ParseOptions {
            default_voice: args
                .default_voice
                .unwrap_or_else(|| DEFAULT_VOICE.to_string()),
            default_rate: args
                .default_rate
                .unwrap_or_else(|| DEFAULT_RATE.to_string()),
            default_pitch: args
                .default_pitch
                .unwrap_or_else(|| DEFAULT_PITCH.to_string()),
        };

        let cloud_cfg = self.load_effective_cloud_config();
        let rules = load_pronunciation_rules();
        let result = {
            let mut cache_guard = self.block_cache.lock().await;
            synthesize_markdown_document_with_cloud(
                &self.client,
                None,
                Some(&cloud_cfg),
                &rules,
                &title,
                &markdown,
                &options,
                &mut cache_guard,
                None,
                |_| {},
            )
            .await
            .map_err(|e| ToolError::Execution(format!("Markdown synthesis failed: {e}")))?
        };

        let mp3_file_name = format!("{base_name}.mp3");
        let mp3_path = output_dir.join(&mp3_file_name);
        tokio::fs::write(&mp3_path, &result.audio_mp3)
            .await
            .map_err(|e| {
                ToolError::Execution(format!("Failed to write {}: {e}", mp3_path.display()))
            })?;

        let mut written_files = serde_json::Map::new();
        written_files.insert(
            "mp3".to_string(),
            Value::String(mp3_path.display().to_string()),
        );

        let subtitle_formats = args.subtitle_formats.unwrap_or_else(|| {
            vec![
                "srt".to_string(),
                "vtt".to_string(),
                "cues_json".to_string(),
            ]
        });

        for fmt_name in &subtitle_formats {
            match fmt_name.as_str() {
                "srt" => {
                    let path = output_dir.join(format!("{base_name}.srt"));
                    tokio::fs::write(&path, &result.summary.srt)
                        .await
                        .map_err(|e| {
                            ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                        })?;
                    written_files.insert("srt".to_string(), Value::String(path.display().to_string()));
                }
                "vtt" => {
                    let path = output_dir.join(format!("{base_name}.vtt"));
                    tokio::fs::write(&path, &result.summary.vtt)
                        .await
                        .map_err(|e| {
                            ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                        })?;
                    written_files.insert("vtt".to_string(), Value::String(path.display().to_string()));
                }
                "cues_json" => {
                    let manifest = CuesManifest {
                        version: "1.0".to_string(),
                        title: title.clone(),
                        audio_url: mp3_file_name.clone(),
                        duration: result.summary.duration_secs,
                        blocks: result.summary.blocks.clone(),
                        cues: result.summary.cues.clone(),
                    };
                    let cues_json = to_cues_json(&manifest).map_err(|e| {
                        ToolError::Execution(format!("Failed to serialize cues.json: {e}"))
                    })?;
                    let path = output_dir.join(format!("{base_name}.cues.json"));
                    tokio::fs::write(&path, cues_json).await.map_err(|e| {
                        ToolError::Execution(format!("Failed to write {}: {e}", path.display()))
                    })?;
                    written_files.insert(
                        "cuesJson".to_string(),
                        Value::String(path.display().to_string()),
                    );
                }
                other => {
                    return Err(ToolError::InvalidArgs(format!(
                        "Unsupported subtitle format `{other}` (expected `srt`, `vtt`, or `cues_json`)"
                    )));
                }
            }
        }

        let written_file_list: Vec<String> = written_files
            .values()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        let primary_voice = result
            .summary
            .blocks
            .first()
            .map(|b| b.voice.clone())
            .unwrap_or_else(|| options.default_voice.clone());
        let preview_source = result
            .summary
            .blocks
            .iter()
            .map(|b| b.plain_text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let history_entry = McpHistoryEntry {
            id: new_entry_id(),
            tool: "synthesize_markdown".to_string(),
            title: title.clone(),
            audio_path: mp3_path.display().to_string(),
            voice: primary_voice,
            rate: options.default_rate.clone(),
            pitch: options.default_pitch.clone(),
            duration_secs: result.summary.duration_secs,
            bytes: result.audio_mp3.len() as u64,
            cue_count: result.summary.cues.len(),
            block_count: Some(result.summary.blocks.len()),
            text_preview: build_text_preview(
                if preview_source.trim().is_empty() {
                    &markdown
                } else {
                    &preview_source
                },
                160,
            ),
            written_files: written_file_list,
            created_at_ms: now_epoch_ms(),
        };
        if let Err(err) = append_history_entry(history_entry) {
            eprintln!("[edge-tts-mcp] warning: failed to record MCP history: {err}");
        }

        Ok(json!({
            "audioPath": mp3_path.display().to_string(),
            "bytes": result.audio_mp3.len(),
            "durationSecs": result.summary.duration_secs,
            "blockCount": result.summary.blocks.len(),
            "cueCount": result.summary.cues.len(),
            "cacheHits": result.summary.cache_hits,
            "synthesizedCount": result.summary.synthesized_count,
            "writtenFiles": written_files,
        }))
    }

    async fn handle_parse_markdown_script(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: ParseMarkdownArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let (markdown, _) =
            load_markdown_source(args.markdown.as_deref(), args.input_path.as_deref()).await?;

        let options = ParseOptions {
            default_voice: args
                .default_voice
                .unwrap_or_else(|| DEFAULT_VOICE.to_string()),
            default_rate: args
                .default_rate
                .unwrap_or_else(|| DEFAULT_RATE.to_string()),
            default_pitch: args
                .default_pitch
                .unwrap_or_else(|| DEFAULT_PITCH.to_string()),
        };

        let blocks = parse_markdown_blocks(&markdown, &options);
        Ok(json!({
            "blockCount": blocks.len(),
            "blocks": blocks,
        }))
    }
}

async fn load_markdown_source(
    inline_markdown: Option<&str>,
    input_path: Option<&str>,
) -> Result<(String, Option<String>), ToolError> {
    match (inline_markdown, input_path) {
        (Some(_), Some(_)) => Err(ToolError::InvalidArgs(
            "Provide either `markdown` or `input_path`, not both".to_string(),
        )),
        (None, None) => Err(ToolError::InvalidArgs(
            "Either `markdown` or `input_path` is required".to_string(),
        )),
        (Some(md), None) => {
            if md.trim().is_empty() {
                return Err(ToolError::InvalidArgs(
                    "`markdown` must not be empty".to_string(),
                ));
            }
            Ok((md.to_string(), None))
        }
        (None, Some(path_str)) => {
            let path = resolve_path(path_str)?;
            let content = tokio::fs::read_to_string(&path).await.map_err(|e| {
                ToolError::Execution(format!("Failed to read {}: {e}", path.display()))
            })?;
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(sanitize_base_name)
                .filter(|s| !s.is_empty());
            Ok((content, stem))
        }
    }
}

fn resolve_path(raw: &str) -> Result<PathBuf, ToolError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ToolError::InvalidArgs("Path must not be empty".to_string()));
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() {
        Ok(path)
    } else {
        let cwd = std::env::current_dir()
            .map_err(|e| ToolError::Execution(format!("Failed to resolve current directory: {e}")))?;
        Ok(cwd.join(path))
    }
}

fn sibling_path(mp3_path: &Path, suffix: &str) -> PathBuf {
    let stem = mp3_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("audio");
    let file_name = format!("{stem}.{suffix}");
    match mp3_path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(file_name),
        _ => PathBuf::from(file_name),
    }
}

fn sanitize_base_name(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '-' || c == '.');
    if trimmed.is_empty() {
        "audio".to_string()
    } else {
        trimmed.to_string()
    }
}

#[derive(Debug, Deserialize)]
struct ListVoicesArgs {
    provider: Option<String>,
    locale: Option<String>,
    gender: Option<String>,
    search: Option<String>,
    limit: Option<usize>,
    #[serde(default)]
    refresh: bool,
}

#[derive(Debug, Deserialize)]
struct DesignCloudVoiceArgs {
    name: String,
    prompt: String,
    preview_text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CloneCloudVoiceArgs {
    provider: String,
    name: String,
    audio_path: String,
}

#[derive(Debug, Deserialize)]
struct ListMcpHistoryArgs {
    limit: Option<usize>,
    tool: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SynthesizeSpeechArgs {
    text: String,
    output_path: String,
    voice: Option<String>,
    rate: Option<String>,
    pitch: Option<String>,
    volume: Option<String>,
    subtitle_formats: Option<Vec<String>>,
    title: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SynthesizeMarkdownArgs {
    markdown: Option<String>,
    input_path: Option<String>,
    output_dir: String,
    base_name: Option<String>,
    title: Option<String>,
    default_voice: Option<String>,
    default_rate: Option<String>,
    default_pitch: Option<String>,
    subtitle_formats: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct ParseMarkdownArgs {
    markdown: Option<String>,
    input_path: Option<String>,
    default_voice: Option<String>,
    default_rate: Option<String>,
    default_pitch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpScenarioVoiceCast {
    id: String,
    name: String,
    voice: String,
    #[serde(default)]
    rate: Option<String>,
    #[serde(default)]
    pitch: Option<String>,
    #[serde(default)]
    color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpScenarioItem {
    #[serde(default)]
    id: String,
    #[serde(default, alias = "role_id")]
    role_id: Option<String>,
    #[serde(default)]
    label: Option<String>,
    text: String,
    #[serde(default, alias = "pause_before_ms")]
    pause_before_ms: i32,
    #[serde(default)]
    voice: Option<String>,
    #[serde(default)]
    rate: Option<String>,
    #[serde(default)]
    pitch: Option<String>,
    #[serde(default)]
    emotion: Option<String>,
    #[serde(default)]
    metadata: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct McpScenarioRules {
    #[serde(default, alias = "silence_trim_ms")]
    silence_trim_ms: Option<u32>,
    #[serde(default, alias = "shadowing_gap_multiplier")]
    shadowing_gap_multiplier: Option<f32>,
    #[serde(default, alias = "target_lufs")]
    target_lufs: Option<f32>,
    #[serde(default, alias = "auto_dialogue_voices")]
    auto_dialogue_voices: bool,
    #[serde(default, alias = "pronunciation_pack")]
    pronunciation_pack: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct McpScenarioProject {
    #[serde(default)]
    id: String,
    kind: String,
    title: String,
    #[serde(default, alias = "created_at_ms")]
    created_at_ms: u64,
    #[serde(default, alias = "updated_at_ms")]
    updated_at_ms: u64,
    #[serde(default, alias = "voice_cast")]
    voice_cast: Vec<McpScenarioVoiceCast>,
    #[serde(default)]
    items: Vec<McpScenarioItem>,
    #[serde(default)]
    rules: McpScenarioRules,
    #[serde(default, alias = "export_profile")]
    export_profile: String,
}

#[derive(Debug, Deserialize)]
struct ListScenarioProjectsArgs {
    kind: Option<String>,
    scenarios_dir: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SaveScenarioProjectArgs {
    id: Option<String>,
    kind: String,
    title: String,
    #[serde(default)]
    voice_cast: Vec<McpScenarioVoiceCast>,
    #[serde(default)]
    items: Vec<McpScenarioItem>,
    #[serde(default)]
    rules: McpScenarioRules,
    export_profile: Option<String>,
    scenarios_dir: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SynthesizeScenarioProjectArgs {
    kind: Option<String>,
    id: Option<String>,
    project: Option<McpScenarioProject>,
    output_dir: String,
    base_name: Option<String>,
    default_voice: Option<String>,
    default_rate: Option<String>,
    default_pitch: Option<String>,
    subtitle_formats: Option<Vec<String>>,
    #[serde(default)]
    split_items: bool,
    scenarios_dir: Option<String>,
}

fn default_scenarios_root(override_dir: Option<&str>) -> Result<PathBuf, ToolError> {
    if let Some(raw) = override_dir.map(str::trim).filter(|s| !s.is_empty()) {
        return resolve_path(raw);
    }
    if let Ok(env_dir) = std::env::var("VOXFOUNDRY_SCENARIOS_DIR") {
        if !env_dir.trim().is_empty() {
            return resolve_path(&env_dir);
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        return Ok(PathBuf::from(home)
            .join("Documents")
            .join("VoxFoundry")
            .join("scenarios"));
    }
    Ok(std::env::temp_dir().join("VoxFoundry").join("scenarios"))
}

fn sanitize_scenario_segment(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "default".to_string()
    } else {
        trimmed.to_string()
    }
}

fn compile_mcp_scenario_to_markdown(
    project: &McpScenarioProject,
    default_voice: &str,
) -> String {
    let cast_map: HashMap<&str, &McpScenarioVoiceCast> = project
        .voice_cast
        .iter()
        .map(|c| (c.id.as_str(), c))
        .collect();
    let mut out = String::new();
    for item in &project.items {
        let trimmed = item.text.trim();
        if trimmed.is_empty() {
            continue;
        }
        let role = item.role_id.as_deref().and_then(|id| cast_map.get(id).copied());
        let raw_voice = item
            .voice
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| role.map(|r| r.voice.as_str()))
            .unwrap_or(default_voice)
            .trim();
        let emotion = item
            .emotion
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                item.metadata
                    .get("emotion")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
            });
        let voice = if let (Some(style), true) = (emotion, raw_voice.starts_with("azure:")) {
            let base = raw_voice.split_once('@').map(|(b, _)| b).unwrap_or(raw_voice);
            format!("{base}@{}", style.trim())
        } else {
            raw_voice.to_string()
        };
        out.push_str(&format!("<!-- voice: {voice} -->\n"));
        if item.pause_before_ms > 0 {
            out.push_str(&format!("<!-- pause: {}ms -->\n", item.pause_before_ms));
        }
        out.push_str(trimmed);
        out.push_str("\n\n");
    }
    out.trim_end().to_string()
}

impl ToolState {
    async fn handle_list_scenario_projects(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: ListScenarioProjectsArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;
        let root = default_scenarios_root(args.scenarios_dir.as_deref())?;
        if !root.is_dir() {
            return Ok(json!({
                "scenariosDir": root.display().to_string(),
                "count": 0,
                "projects": []
            }));
        }

        let mut dirs = Vec::new();
        if let Some(kind) = args.kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let d = root.join(sanitize_scenario_segment(kind));
            if d.is_dir() {
                dirs.push(d);
            }
        } else if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    dirs.push(entry.path());
                }
            }
        }

        let mut projects = Vec::new();
        for dir in dirs {
            let Ok(files) = std::fs::read_dir(&dir) else {
                continue;
            };
            for file in files.flatten() {
                let path = file.path();
                if path.extension().and_then(|e| e.to_str()) != Some("json") {
                    continue;
                }
                let Ok(raw) = std::fs::read_to_string(&path) else {
                    continue;
                };
                let Ok(proj) = serde_json::from_str::<McpScenarioProject>(&raw) else {
                    continue;
                };
                projects.push(json!({
                    "id": proj.id,
                    "kind": proj.kind,
                    "title": proj.title,
                    "itemCount": proj.items.len(),
                    "voiceCount": proj.voice_cast.len(),
                    "exportProfile": proj.export_profile,
                    "updatedAtMs": proj.updated_at_ms,
                    "path": path.display().to_string(),
                }));
            }
        }
        projects.sort_by(|a, b| {
            let au = a.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
            let bu = b.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
            bu.cmp(&au)
        });

        Ok(json!({
            "scenariosDir": root.display().to_string(),
            "count": projects.len(),
            "projects": projects,
        }))
    }

    async fn handle_save_scenario_project(&self, arguments: Value) -> Result<Value, ToolError> {
        let args: SaveScenarioProjectArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;
        let root = default_scenarios_root(args.scenarios_dir.as_deref())?;
        let now = now_epoch_ms();
        let kind = sanitize_scenario_segment(&args.kind);
        let id = args
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(sanitize_scenario_segment)
            .unwrap_or_else(|| format!("{kind}-{now}"));

        let items: Vec<McpScenarioItem> = args
            .items
            .into_iter()
            .enumerate()
            .map(|(i, mut item)| {
                if item.id.trim().is_empty() {
                    item.id = format!("turn-{}", i + 1);
                }
                if let Some(ref em) = item.emotion {
                    if !em.trim().is_empty() {
                        if !item.metadata.is_object() {
                            item.metadata = json!({});
                        }
                        if let Some(obj) = item.metadata.as_object_mut() {
                            obj.insert("emotion".to_string(), json!(em.trim()));
                        }
                    }
                }
                item
            })
            .collect();

        let export_profile = args.export_profile.unwrap_or_else(|| match kind.as_str() {
            "podcast" => "podcast:lofi-warm:-14".to_string(),
            "wechat-dialogue" => "dialogue:wechat-dark".to_string(),
            _ => kind.clone(),
        });

        let project = McpScenarioProject {
            id: id.clone(),
            kind: kind.clone(),
            title: args.title.trim().to_string(),
            created_at_ms: now,
            updated_at_ms: now,
            voice_cast: args.voice_cast,
            items,
            rules: args.rules,
            export_profile,
        };

        let dir = root.join(&kind);
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|e| ToolError::Execution(format!("Failed to create scenario dir: {e}")))?;
        let path = dir.join(format!("{id}.json"));
        let json_bytes = serde_json::to_vec_pretty(&project)
            .map_err(|e| ToolError::Execution(format!("Failed to serialize scenario: {e}")))?;
        tokio::fs::write(&path, json_bytes)
            .await
            .map_err(|e| ToolError::Execution(format!("Failed to write scenario file: {e}")))?;

        Ok(json!({
            "saved": true,
            "id": project.id,
            "kind": project.kind,
            "title": project.title,
            "itemCount": project.items.len(),
            "path": path.display().to_string(),
            "desktopVisible": true
        }))
    }

    async fn handle_synthesize_scenario_project(
        &self,
        arguments: Value,
    ) -> Result<Value, ToolError> {
        let args: SynthesizeScenarioProjectArgs = serde_json::from_value(arguments)
            .map_err(|e| ToolError::InvalidArgs(e.to_string()))?;

        let project = if let Some(inline) = args.project {
            inline
        } else {
            let kind = args.kind.as_deref().ok_or_else(|| {
                ToolError::InvalidArgs("Provide either `project` or both `kind` and `id`.".into())
            })?;
            let id = args.id.as_deref().ok_or_else(|| {
                ToolError::InvalidArgs("Provide either `project` or both `kind` and `id`.".into())
            })?;
            let root = default_scenarios_root(args.scenarios_dir.as_deref())?;
            let path = root
                .join(sanitize_scenario_segment(kind))
                .join(format!("{}.json", sanitize_scenario_segment(id)));
            let raw = tokio::fs::read_to_string(&path).await.map_err(|e| {
                ToolError::Execution(format!(
                    "Failed to read scenario project at {}: {e}",
                    path.display()
                ))
            })?;
            serde_json::from_str::<McpScenarioProject>(&raw)
                .map_err(|e| ToolError::Execution(format!("Invalid scenario project JSON: {e}")))?
        };

        let default_voice = args
            .default_voice
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_VOICE);
        let default_rate = args
            .default_rate
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_RATE);
        let default_pitch = args
            .default_pitch
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(DEFAULT_PITCH);

        let markdown = compile_mcp_scenario_to_markdown(&project, default_voice);
        if markdown.is_empty() {
            return Err(ToolError::InvalidArgs(
                "Scenario project has no non-empty items to synthesize.".into(),
            ));
        }

        let output_dir = resolve_path(&args.output_dir)?;
        tokio::fs::create_dir_all(&output_dir)
            .await
            .map_err(|e| ToolError::Execution(format!("Failed to create output dir: {e}")))?;

        let base_name = sanitize_base_name(
            args.base_name
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&project.id),
        );
        let parse_options = ParseOptions {
            default_voice: default_voice.to_string(),
            default_rate: default_rate.to_string(),
            default_pitch: default_pitch.to_string(),
        };

        let cloud_cfg = self.load_effective_cloud_config();
        let rules = load_pronunciation_rules();
        let mut result = {
            let mut cache = self.block_cache.lock().await;
            synthesize_markdown_document_with_cloud(
                &self.client,
                None,
                Some(&cloud_cfg),
                &rules,
                &project.title,
                &markdown,
                &parse_options,
                &mut cache,
                None,
                |_| {},
            )
            .await
            .map_err(|e| ToolError::Execution(format!("Scenario synthesis failed: {e}")))?
        };

        if let Some(trim_ms) = project.rules.silence_trim_ms {
            if trim_ms > 0 {
                result.audio_mp3 = trim_mp3_edge_silence(&result.audio_mp3, trim_ms);
            }
        }

        let mp3_path = output_dir.join(format!("{base_name}.mp3"));
        tokio::fs::write(&mp3_path, &result.audio_mp3)
            .await
            .map_err(|e| ToolError::Execution(format!("Failed to write MP3: {e}")))?;

        let formats = args
            .subtitle_formats
            .unwrap_or_else(|| vec!["srt".into(), "cues".into()]);
        let mut written_files = json!({
            "audio": mp3_path.display().to_string(),
        });
        for fmt in &formats {
            match fmt.trim().to_ascii_lowercase().as_str() {
                "srt" => {
                    let p = output_dir.join(format!("{base_name}.srt"));
                    tokio::fs::write(&p, &result.summary.srt)
                        .await
                        .map_err(|e| ToolError::Execution(e.to_string()))?;
                    written_files["srt"] = json!(p.display().to_string());
                }
                "vtt" => {
                    let p = output_dir.join(format!("{base_name}.vtt"));
                    tokio::fs::write(&p, &result.summary.vtt)
                        .await
                        .map_err(|e| ToolError::Execution(e.to_string()))?;
                    written_files["vtt"] = json!(p.display().to_string());
                }
                "cues" | "cues.json" => {
                    let p = output_dir.join(format!("{base_name}.cues.json"));
                    tokio::fs::write(&p, &result.summary.cues_json)
                        .await
                        .map_err(|e| ToolError::Execution(e.to_string()))?;
                    written_files["cuesJson"] = json!(p.display().to_string());
                }
                _ => {}
            }
        }

        // Optional per-item split MP3 batch export using `tts_core::audio_post`
        let mut split_files: Vec<String> = Vec::new();
        if args.split_items {
            let mut bounds: HashMap<&str, (f64, f64)> = HashMap::new();
            for cue in &result.summary.cues {
                bounds
                    .entry(cue.block_id.as_str())
                    .and_modify(|(s, e)| {
                        *s = s.min(cue.start);
                        *e = e.max(cue.end);
                    })
                    .or_insert((cue.start, cue.end));
            }
            let ranges: Vec<SplitAudioRange> = result
                .summary
                .blocks
                .iter()
                .enumerate()
                .filter_map(|(idx, blk)| {
                    let (start_secs, end_secs) = bounds.get(blk.id.as_str()).copied()?;
                    let item = project.items.get(idx);
                    let role = item.and_then(|it| it.role_id.as_deref()).unwrap_or("turn");
                    Some(SplitAudioRange {
                        id: item.map(|it| it.id.clone()).unwrap_or_else(|| blk.id.clone()),
                        file_name: format!(
                            "{:02}-{}.mp3",
                            idx + 1,
                            sanitize_scenario_segment(role)
                        ),
                        start_secs,
                        end_secs,
                    })
                })
                .collect();

            if !ranges.is_empty() {
                let split_dir = output_dir.join(format!("{base_name}-splits"));
                tokio::fs::create_dir_all(&split_dir)
                    .await
                    .map_err(|e| ToolError::Execution(e.to_string()))?;
                let segments = split_mp3_by_ranges(&result.audio_mp3, &ranges);
                for seg in segments {
                    let p = split_dir.join(&seg.file_name);
                    tokio::fs::write(&p, &seg.audio_mp3)
                        .await
                        .map_err(|e| ToolError::Execution(e.to_string()))?;
                    split_files.push(p.display().to_string());
                }
                written_files["splitDir"] = json!(split_dir.display().to_string());
            }
        }

        // Log to shared `mcp-history.json` so Desktop MCP History Drawer shows it immediately.
        let mut history_files: Vec<String> = written_files
            .as_object()
            .map(|m| {
                m.values()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        history_files.extend(split_files.iter().cloned());

        let _ = append_history_entry(McpHistoryEntry {
            id: new_entry_id(),
            created_at_ms: now_epoch_ms(),
            tool: "synthesize_scenario_project".to_string(),
            title: project.title.clone(),
            text_preview: build_text_preview(&markdown, 180),
            voice: default_voice.to_string(),
            rate: default_rate.to_string(),
            pitch: default_pitch.to_string(),
            duration_secs: result.summary.duration_secs,
            bytes: result.audio_mp3.len() as u64,
            audio_path: mp3_path.display().to_string(),
            written_files: history_files,
            cue_count: result.summary.cues.len(),
            block_count: Some(result.summary.blocks.len()),
        });

        Ok(json!({
            "kind": project.kind,
            "id": project.id,
            "title": project.title,
            "durationSecs": (result.summary.duration_secs * 1000.0).round() / 1000.0,
            "blocks": result.summary.blocks.len(),
            "cues": result.summary.cues.len(),
            "cacheHits": result.summary.cache_hits,
            "synthesizedCount": result.summary.synthesized_count,
            "files": written_files,
            "splitFiles": split_files,
        }))
    }
}

pub fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "list_voices",
            "description": "List available Microsoft Edge Neural TTS voices (300+ free voices) AND enabled BYOK Cloud TTS voices (fal.ai, OpenAI, MiniMax, Azure, Fish Audio, Doubao, ElevenLabs). Supports filtering by provider, locale prefix, gender, or keyword search.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "provider": {
                        "type": "string",
                        "enum": ["all", "edge", "cloud", "fal", "openai", "minimax", "azure", "fish", "doubao", "elevenlabs"],
                        "default": "all",
                        "description": "Optional engine filter. Use 'cloud' or a specific provider like 'fal' to list only BYOK cloud voices without fetching Edge catalog; use 'edge' for free Edge voices only."
                    },
                    "locale": {
                        "type": "string",
                        "description": "Case-insensitive locale prefix filter, e.g. 'zh-CN', 'zh', 'en-US', 'ja-JP'."
                    },
                    "gender": {
                        "type": "string",
                        "enum": ["Male", "Female"],
                        "description": "Filter voices by gender."
                    },
                    "search": {
                        "type": "string",
                        "description": "Case-insensitive substring match against voice shortName, friendlyName, locale, or provider."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 500,
                        "default": 50,
                        "description": "Maximum number of voices to return (default 50)."
                    },
                    "refresh": {
                        "type": "boolean",
                        "default": false,
                        "description": "Bypass in-memory Edge voice catalog cache and re-fetch from Edge."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": true,
                "idempotentHint": true,
                "openWorldHint": true
            }
        }),
        json!({
            "name": "get_cloud_tts_status",
            "description": "Inspect configured BYOK Cloud TTS providers (fal.ai, OpenAI, MiniMax, Azure, Fish Audio, Doubao, ElevenLabs) loaded from VoxFoundry Desktop settings or environment variables, without exposing API keys.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            },
            "annotations": {
                "readOnlyHint": true,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }),
        json!({
            "name": "design_cloud_voice",
            "description": "Design a brand-new synthetic voice from a natural-language persona description via fal.ai (`fal-ai/minimax/voice-design`), automatically register it into VoxFoundry Desktop/MCP config, and return the ready-to-use `fal:minimax-hd:<custom_voice_id>` and preview MP3 URL.",
            "inputSchema": {
                "type": "object",
                "required": ["name", "prompt"],
                "properties": {
                    "name": {
                        "type": "string",
                        "description": "Display name for the designed voice."
                    },
                    "prompt": {
                        "type": "string",
                        "description": "Natural-language description of the target voice persona (age, gender, tone, pacing, accent, vibe)."
                    },
                    "preview_text": {
                        "type": "string",
                        "description": "Optional sample sentence to synthesize for the voice preview."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": true
            }
        }),
        json!({
            "name": "clone_cloud_voice",
            "description": "Clone a voice from a local audio sample (wav/mp3/m4a) using an enabled BYOK cloud provider (`fal`, `elevenlabs`, `minimax`, or `fish`), register the cloned voice into VoxFoundry Desktop/MCP config, and return the ready-to-use voice ID.",
            "inputSchema": {
                "type": "object",
                "required": ["provider", "name", "audio_path"],
                "properties": {
                    "provider": {
                        "type": "string",
                        "enum": ["fal", "elevenlabs", "minimax", "fish"],
                        "description": "Target BYOK cloud provider for voice cloning."
                    },
                    "name": {
                        "type": "string",
                        "description": "Display name for the cloned voice."
                    },
                    "audio_path": {
                        "type": "string",
                        "description": "Local path to a reference audio file (.wav, .mp3, or .m4a)."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": true
            }
        }),
        json!({
            "name": "list_mcp_history",
            "description": "List recent audio generations recorded in the shared VoxFoundry Desktop / MCP history log (audio paths, voices, durations, written subtitle files).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 200,
                        "default": 20,
                        "description": "Maximum number of history entries to return (newest first)."
                    },
                    "tool": {
                        "type": "string",
                        "description": "Optional filter by MCP tool name (e.g. 'synthesize_speech', 'synthesize_markdown', 'synthesize_scenario_project')."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": true,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }),
        json!({
            "name": "synthesize_speech",
            "description": "Synthesize plain text into an MP3 audio file using free Microsoft Edge Neural TTS OR any configured BYOK Cloud TTS engine (`fal:`, `openai:`, `minimax:`, `azure:`, `fish:`, `doubao:`, `elevenlabs:`), with automatic pronunciation dictionary rules and optional sentence-aligned SRT, VTT, and cues.json subtitle files.",
            "inputSchema": {
                "type": "object",
                "required": ["text", "output_path"],
                "properties": {
                    "text": {
                        "type": "string",
                        "description": "Plain text to synthesize into speech."
                    },
                    "output_path": {
                        "type": "string",
                        "description": "Destination file path for the generated MP3 audio (parent directories are created automatically)."
                    },
                    "voice": {
                        "type": "string",
                        "default": "en-US-AndrewMultilingualNeural",
                        "description": "Edge Neural voice shortName (e.g. 'zh-CN-XiaoxiaoNeural', 'en-US-AndrewMultilingualNeural') OR a BYOK cloud voice ID (e.g. 'fal:elevenlabs-v3:Rachel', 'fal:seed-tts-v3:tuanzi_zh', 'fal:minimax-hd:Wise_Woman', 'fal:<any-fal-model-path>:<voice>', 'openai:alloy', 'elevenlabs:<voice_id>', 'azure:zh-CN-XiaoxiaoNeural@cheerful'). Call `list_voices` or `get_cloud_tts_status` to inspect available voices."
                    },
                    "rate": {
                        "type": "string",
                        "default": "+0%",
                        "description": "Speaking rate adjustment, e.g. '+0%', '+15%', '-10%'."
                    },
                    "pitch": {
                        "type": "string",
                        "default": "+0Hz",
                        "description": "Voice pitch adjustment, e.g. '+0Hz', '+5Hz', '-5Hz'."
                    },
                    "volume": {
                        "type": "string",
                        "default": "+0%",
                        "description": "Volume adjustment, e.g. '+0%', '+10%', '-10%'."
                    },
                    "subtitle_formats": {
                        "type": "array",
                        "items": {
                            "type": "string",
                            "enum": ["srt", "vtt", "cues_json"]
                        },
                        "description": "Optional subtitle/alignment formats to write alongside the MP3 file."
                    },
                    "title": {
                        "type": "string",
                        "description": "Optional title stored in cues.json manifest (defaults to output_path file stem)."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": true
            }
        }),
        json!({
            "name": "synthesize_markdown",
            "description": "Batch-synthesize a Markdown document or multi-speaker script into a combined MP3 plus SRT, VTT, and cues.json files. Supports per-block voice switching (`<!-- voice: zh-CN-YunxiNeural -->` or `[voice: en-US-AvaMultilingualNeural]`), silence insertion (`<!-- pause: 600ms -->` or `[pause: 1.5s]`), automatic long-text chunking, and incremental SHA-256 block caching.",
            "inputSchema": {
                "type": "object",
                "required": ["output_dir"],
                "properties": {
                    "markdown": {
                        "type": "string",
                        "description": "Inline Markdown/script content. Provide either `markdown` or `input_path`."
                    },
                    "input_path": {
                        "type": "string",
                        "description": "Path to a local Markdown or text file. Provide either `markdown` or `input_path`."
                    },
                    "output_dir": {
                        "type": "string",
                        "description": "Directory where the MP3 and subtitle files will be written (created if missing)."
                    },
                    "base_name": {
                        "type": "string",
                        "description": "Output filename stem without extension (defaults to input_path stem or 'audio')."
                    },
                    "title": {
                        "type": "string",
                        "description": "Document title stored in cues.json (defaults to base_name)."
                    },
                    "default_voice": {
                        "type": "string",
                        "default": "en-US-AndrewMultilingualNeural",
                        "description": "Default Edge Neural voice for blocks without an inline voice directive."
                    },
                    "default_rate": {
                        "type": "string",
                        "default": "+0%",
                        "description": "Default speaking rate, e.g. '+0%', '+10%', '-10%'."
                    },
                    "default_pitch": {
                        "type": "string",
                        "default": "+0Hz",
                        "description": "Default voice pitch, e.g. '+0Hz', '+5Hz', '-5Hz'."
                    },
                    "subtitle_formats": {
                        "type": "array",
                        "items": {
                            "type": "string",
                            "enum": ["srt", "vtt", "cues_json"]
                        },
                        "default": ["srt", "vtt", "cues_json"],
                        "description": "Subtitle/alignment files to generate alongside the MP3 (defaults to all three)."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": true
            }
        }),
        json!({
            "name": "parse_markdown_script",
            "description": "Dry-run parser that splits Markdown (inline or file) into speech blocks with resolved voices and SHA-256 content hashes, without making any network calls.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "markdown": {
                        "type": "string",
                        "description": "Inline Markdown/script content. Provide either `markdown` or `input_path`."
                    },
                    "input_path": {
                        "type": "string",
                        "description": "Path to a local Markdown or text file. Provide either `markdown` or `input_path`."
                    },
                    "default_voice": {
                        "type": "string",
                        "default": "en-US-AndrewMultilingualNeural",
                        "description": "Default voice applied to blocks without an inline voice directive."
                    },
                    "default_rate": {
                        "type": "string",
                        "default": "+0%",
                        "description": "Default speaking rate."
                    },
                    "default_pitch": {
                        "type": "string",
                        "default": "+0Hz",
                        "description": "Default pitch."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": true,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }),
        json!({
            "name": "list_scenario_projects",
            "description": "List saved VoxFoundry Scenario Studio projects (e.g. 'podcast', 'wechat-dialogue') stored in the shared Documents/VoxFoundry/scenarios/ directory.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "description": "Optional scenario kind filter (e.g. 'podcast', 'wechat-dialogue')."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": true,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }),
        json!({
            "name": "save_scenario_project",
            "description": "Create or update a VoxFoundry Scenario Studio project (such as an AI Podcast or Multi-Skin Chat Dialogue) directly in Documents/VoxFoundry/scenarios/ so it appears immediately in VoxFoundry Desktop. Supports per-turn pauses, multi-speaker voice_cast, Azure emotion styles (`emotion`), and Fish Audio inline tags.",
            "inputSchema": {
                "type": "object",
                "required": ["kind", "title", "items"],
                "properties": {
                    "id": { "type": "string", "description": "Optional project ID (auto-generated if omitted)." },
                    "kind": { "type": "string", "description": "Scenario kind: 'podcast' or 'wechat-dialogue'." },
                    "title": { "type": "string", "description": "Project / episode title." },
                    "export_profile": { "type": "string", "description": "Optional profile, e.g. 'podcast:lofi-warm:-14' or 'dialogue:wechat-dark'." },
                    "voice_cast": {
                        "type": "array",
                        "description": "List of speakers ({ id, name, voice, rate, pitch, color }).",
                        "items": { "type": "object" }
                    },
                    "items": {
                        "type": "array",
                        "description": "Ordered dialogue turns ({ id, roleId, text, pauseBeforeMs, emotion }).",
                        "items": { "type": "object" }
                    },
                    "rules": {
                        "type": "object",
                        "description": "Optional audio rules ({ targetLufs: -16, silenceTrimMs: 150 })."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": false
            }
        }),
        json!({
            "name": "synthesize_scenario_project",
            "description": "Compile and synthesize a saved VoxFoundry scenario project (by `kind` + `id`) or inline `project` JSON into MP3 + SRT/VTT/cues.json, with optional per-turn MP3 splitting (`split_items: true`), per-turn emotion support, and automatic logging to VoxFoundry Desktop MCP History.",
            "inputSchema": {
                "type": "object",
                "required": ["output_dir"],
                "properties": {
                    "kind": { "type": "string", "description": "Saved scenario kind (e.g. 'podcast')." },
                    "id": { "type": "string", "description": "Saved scenario project ID." },
                    "project": { "type": "object", "description": "Optional inline ScenarioProject JSON instead of loading from disk." },
                    "output_dir": { "type": "string", "description": "Output directory for MP3, subtitles, and optional split files." },
                    "base_name": { "type": "string", "description": "Optional base filename." },
                    "default_voice": { "type": "string" },
                    "subtitle_formats": {
                        "type": "array",
                        "items": { "type": "string", "enum": ["srt", "vtt", "cues"] }
                    },
                    "split_items": {
                        "type": "boolean",
                        "default": false,
                        "description": "When true, also splits the output into per-turn MP3 files inside `<base_name>-splits/`."
                    }
                }
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "openWorldHint": true
            }
        }),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_sibling_subtitle_paths() {
        let mp3 = Path::new("/tmp/out/episode-01.mp3");
        assert_eq!(sibling_path(mp3, "srt"), PathBuf::from("/tmp/out/episode-01.srt"));
        assert_eq!(sibling_path(mp3, "vtt"), PathBuf::from("/tmp/out/episode-01.vtt"));
        assert_eq!(
            sibling_path(mp3, "cues.json"),
            PathBuf::from("/tmp/out/episode-01.cues.json")
        );
    }

    #[test]
    fn sanitizes_base_name() {
        assert_eq!(sanitize_base_name("my episode / 01"), "my-episode---01");
        assert_eq!(sanitize_base_name("..."), "audio");
        assert_eq!(sanitize_base_name("demo_v2"), "demo_v2");
    }

    #[tokio::test]
    async fn rejects_conflicting_markdown_sources() {
        let state = ToolState::new();
        let err = state
            .call_tool(
                "parse_markdown_script",
                json!({ "markdown": "hi", "input_path": "/tmp/a.md" }),
            )
            .await
            .unwrap_err();
        assert!(matches!(err, ToolError::InvalidArgs(_)));

        let err2 = state
            .call_tool("parse_markdown_script", json!({}))
            .await
            .unwrap_err();
        assert!(matches!(err2, ToolError::InvalidArgs(_)));
    }

    #[tokio::test]
    async fn list_voices_filters_by_locale_gender_search_and_limit() {
        let state = ToolState::with_cloud_config(CloudTtsConfig::default());
        {
            let mut guard = state.voices_cache.lock().await;
            *guard = Some(vec![
                VoiceInfo {
                    name: "Microsoft Server Speech Text to Speech Voice (en-US, AndrewMultilingualNeural)".into(),
                    short_name: "en-US-AndrewMultilingualNeural".into(),
                    gender: "Male".into(),
                    locale: "en-US".into(),
                    friendly_name: "Microsoft AndrewMultilingual Online".into(),
                    suggested_codec: "audio-24khz-48kbitrate-mono-mp3".into(),
                    status: "GA".into(),
                },
                VoiceInfo {
                    name: "Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)".into(),
                    short_name: "zh-CN-XiaoxiaoNeural".into(),
                    gender: "Female".into(),
                    locale: "zh-CN".into(),
                    friendly_name: "Microsoft Xiaoxiao Online".into(),
                    suggested_codec: "audio-24khz-48kbitrate-mono-mp3".into(),
                    status: "GA".into(),
                },
                VoiceInfo {
                    name: "Microsoft Server Speech Text to Speech Voice (zh-CN, YunxiNeural)".into(),
                    short_name: "zh-CN-YunxiNeural".into(),
                    gender: "Male".into(),
                    locale: "zh-CN".into(),
                    friendly_name: "Microsoft Yunxi Online".into(),
                    suggested_codec: "audio-24khz-48kbitrate-mono-mp3".into(),
                    status: "GA".into(),
                },
            ]);
        }

        let res = state
            .call_tool(
                "list_voices",
                json!({ "locale": "zh", "gender": "Female", "search": "xiao", "limit": 5 }),
            )
            .await
            .expect("list_voices should succeed from cache");
        assert_eq!(res["totalCatalog"], 3);
        assert_eq!(res["totalMatched"], 1);
        assert_eq!(res["voices"][0]["shortName"], "zh-CN-XiaoxiaoNeural");
    }

    #[tokio::test]
    async fn list_voices_and_status_expose_enabled_fal_cloud_voices_including_eleven_v3() {
        let mut cfg = CloudTtsConfig::default();
        cfg.fal.enabled = true;
        cfg.fal.api_key = "test-key:test-secret".to_string();
        let state = ToolState::with_cloud_config(cfg);

        let status = state
            .call_tool("get_cloud_tts_status", json!({}))
            .await
            .expect("get_cloud_tts_status should succeed");
        assert_eq!(status["hasAnyEnabled"], true);
        assert_eq!(status["providers"]["fal"]["ready"], true);

        let res = state
            .call_tool(
                "list_voices",
                json!({ "provider": "fal", "search": "elevenlabs-v3" }),
            )
            .await
            .expect("list_voices with provider=fal should succeed without network");
        assert!(res["totalMatched"].as_u64().unwrap_or(0) >= 1);
        let first_voice = res["voices"][0]["shortName"].as_str().unwrap_or("");
        assert!(first_voice.starts_with("fal:elevenlabs-v3:"));
    }

    #[tokio::test]
    async fn synthesize_speech_rejects_empty_text() {
        let state = ToolState::new();
        let err = state
            .call_tool(
                "synthesize_speech",
                json!({ "text": "   ", "output_path": "/tmp/empty.mp3" }),
            )
            .await
            .unwrap_err();
        assert!(matches!(err, ToolError::InvalidArgs(_)));
    }

    #[tokio::test]
    async fn synthesize_markdown_uses_block_cache_and_writes_all_outputs() {
        let state = ToolState::new();
        let md = "Cached MCP paragraph.";
        let options = ParseOptions {
            default_voice: DEFAULT_VOICE.to_string(),
            default_rate: DEFAULT_RATE.to_string(),
            default_pitch: DEFAULT_PITCH.to_string(),
        };
        let blocks = parse_markdown_blocks(md, &options);
        assert_eq!(blocks.len(), 1);

        {
            let mut guard = state.block_cache.lock().await;
            guard.insert(
                blocks[0].content_hash.clone(),
                CachedBlockAudio {
                    audio_mp3: vec![0xFF, 0xF3, 0x64, 0xC4],
                    boundaries: Vec::new(),
                    duration_secs: 1.25,
                },
            );
        }

        let out_dir = std::env::temp_dir().join(format!(
            "voxfoundry-mcp-test-{}",
            new_entry_id()
        ));
        let res = state
            .call_tool(
                "synthesize_markdown",
                json!({
                    "markdown": md,
                    "output_dir": out_dir.display().to_string(),
                    "base_name": "cached_ep",
                    "subtitle_formats": ["srt", "vtt", "cues_json"]
                }),
            )
            .await
            .expect("cached synthesize_markdown should succeed offline");

        assert_eq!(res["cacheHits"], 1);
        assert_eq!(res["synthesizedCount"], 0);
        assert!(out_dir.join("cached_ep.mp3").is_file());
        assert!(out_dir.join("cached_ep.srt").is_file());
        assert!(out_dir.join("cached_ep.vtt").is_file());
        assert!(out_dir.join("cached_ep.cues.json").is_file());

        let _ = std::fs::remove_dir_all(&out_dir);
    }

    #[tokio::test]
    async fn scenario_mcp_tools_save_list_and_compile_with_emotions() {
        let state = ToolState::new();
        let tmp_dir = std::env::temp_dir().join(format!(
            "voxfoundry-mcp-scenario-{}",
            now_epoch_ms()
        ));

        let saved = state
            .call_tool(
                "save_scenario_project",
                json!({
                    "id": "ep-mcp-test",
                    "kind": "podcast",
                    "title": "MCP Automated Podcast",
                    "scenarios_dir": tmp_dir.display().to_string(),
                    "voice_cast": [
                        { "id": "host", "name": "Host", "voice": "azure:zh-CN-XiaoxiaoNeural" },
                        { "id": "guest", "name": "Guest", "voice": "zh-CN-YunxiNeural" }
                    ],
                    "items": [
                        { "roleId": "host", "text": "欢迎收听！", "pauseBeforeMs": 0, "emotion": "cheerful" },
                        { "roleId": "guest", "text": "谢谢邀请！", "pauseBeforeMs": 350 }
                    ]
                }),
            )
            .await
            .expect("save_scenario_project should succeed");
        assert_eq!(saved["saved"], true);
        assert_eq!(saved["kind"], "podcast");

        let listed = state
            .call_tool(
                "list_scenario_projects",
                json!({
                    "kind": "podcast",
                    "scenarios_dir": tmp_dir.display().to_string()
                }),
            )
            .await
            .expect("list_scenario_projects should succeed");
        assert_eq!(listed["count"], 1);
        assert_eq!(listed["projects"][0]["id"], "ep-mcp-test");

        let raw = std::fs::read_to_string(tmp_dir.join("podcast").join("ep-mcp-test.json")).unwrap();
        let proj: McpScenarioProject = serde_json::from_str(&raw).unwrap();
        let md = compile_mcp_scenario_to_markdown(&proj, DEFAULT_VOICE);
        assert!(md.contains("<!-- voice: azure:zh-CN-XiaoxiaoNeural@cheerful -->"));
        assert!(md.contains("<!-- pause: 350ms -->"));
        assert!(md.contains("<!-- voice: zh-CN-YunxiNeural -->"));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
