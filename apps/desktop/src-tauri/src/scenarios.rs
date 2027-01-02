use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tts_core::parser::{compute_block_hash, parse_markdown_blocks, BlockKind, DocumentBlock, ParseOptions};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioVoiceCast {
    pub id: String,
    pub name: String,
    pub voice: String,
    #[serde(default)]
    pub rate: Option<String>,
    #[serde(default)]
    pub pitch: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioItem {
    pub id: String,
    #[serde(default)]
    pub role_id: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    pub text: String,
    #[serde(default)]
    pub pause_before_ms: i32,
    #[serde(default)]
    pub voice: Option<String>,
    #[serde(default)]
    pub rate: Option<String>,
    #[serde(default)]
    pub pitch: Option<String>,
    #[serde(default)]
    pub metadata: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioRules {
    #[serde(default)]
    pub silence_trim_ms: Option<u32>,
    #[serde(default)]
    pub shadowing_gap_multiplier: Option<f32>,
    #[serde(default)]
    pub target_lufs: Option<f32>,
    #[serde(default)]
    pub auto_dialogue_voices: bool,
    #[serde(default)]
    pub pronunciation_pack: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioProject {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
    #[serde(default)]
    pub voice_cast: Vec<ScenarioVoiceCast>,
    #[serde(default)]
    pub items: Vec<ScenarioItem>,
    #[serde(default)]
    pub rules: ScenarioRules,
    #[serde(default)]
    pub export_profile: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioProjectSummary {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
    pub item_count: usize,
    pub voice_count: usize,
    pub export_profile: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledScenarioResult {
    pub markdown: String,
    pub blocks: Vec<DocumentBlock>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Sanitizes a path segment (`kind` or `id`) to prevent directory traversal.
pub fn sanitize_segment(raw: &str) -> String {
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

pub fn scenarios_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(desktop)]
    if let Ok(doc_dir) = app.path().document_dir() {
        return Ok(doc_dir.join("VoxFoundry").join("scenarios"));
    }
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    Ok(base.join("scenarios"))
}

fn project_path(root: &Path, kind: &str, id: &str) -> PathBuf {
    let safe_kind = sanitize_segment(kind);
    let safe_id = sanitize_segment(id);
    root.join(safe_kind).join(format!("{safe_id}.json"))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create scenario directory: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).map_err(|e| format!("Failed to write temp scenario file: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("Failed to finalize scenario file: {e}"))
}

pub fn save_project_in_dir(
    root: &Path,
    mut project: ScenarioProject,
) -> Result<ScenarioProject, String> {
    let now = now_ms();
    project.kind = sanitize_segment(&project.kind);
    if project.id.trim().is_empty() {
        project.id = format!("scn-{now}");
    } else {
        project.id = sanitize_segment(&project.id);
    }
    if project.created_at_ms == 0 {
        project.created_at_ms = now;
    }
    project.updated_at_ms = now;

    let path = project_path(root, &project.kind, &project.id);
    let json = serde_json::to_vec_pretty(&project)
        .map_err(|e| format!("Failed to serialize scenario project: {e}"))?;
    write_atomic(&path, &json)?;
    Ok(project)
}

pub fn get_project_in_dir(
    root: &Path,
    kind: &str,
    id: &str,
) -> Result<Option<ScenarioProject>, String> {
    let path = project_path(root, kind, id);
    if !path.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read scenario project: {e}"))?;
    let project: ScenarioProject = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse scenario project: {e}"))?;
    Ok(Some(project))
}

pub fn delete_project_in_dir(root: &Path, kind: &str, id: &str) -> Result<bool, String> {
    let path = project_path(root, kind, id);
    if !path.is_file() {
        return Ok(false);
    }
    std::fs::remove_file(&path).map_err(|e| format!("Failed to delete scenario project: {e}"))?;
    Ok(true)
}

pub fn list_projects_in_dir(
    root: &Path,
    kind_filter: Option<&str>,
) -> Result<Vec<ScenarioProjectSummary>, String> {
    if !root.is_dir() {
        return Ok(Vec::new());
    }

    let mut kind_dirs: Vec<PathBuf> = Vec::new();
    if let Some(kind) = kind_filter.map(str::trim).filter(|s| !s.is_empty()) {
        let dir = root.join(sanitize_segment(kind));
        if dir.is_dir() {
            kind_dirs.push(dir);
        }
    } else if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                kind_dirs.push(p);
            }
        }
    }

    let mut summaries = Vec::new();
    for dir in kind_dirs {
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
            let Ok(project) = serde_json::from_str::<ScenarioProject>(&raw) else {
                continue;
            };
            summaries.push(ScenarioProjectSummary {
                id: project.id,
                kind: project.kind,
                title: project.title,
                created_at_ms: project.created_at_ms,
                updated_at_ms: project.updated_at_ms,
                item_count: project.items.len(),
                voice_count: project.voice_cast.len(),
                export_profile: project.export_profile,
            });
        }
    }

    summaries.sort_by(|a, b| b.updated_at_ms.cmp(&a.updated_at_ms));
    Ok(summaries)
}

fn apply_azure_emotion(voice: &str, metadata: &serde_json::Value) -> String {
    let trimmed = voice.trim();
    if !trimmed.starts_with("azure:") {
        return trimmed.to_string();
    }
    let emotion = metadata
        .get("emotion")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    match emotion {
        Some(style) => {
            let base = trimmed.split_once('@').map(|(b, _)| b).unwrap_or(trimmed);
            format!("{base}@{style}")
        }
        None => trimmed.to_string(),
    }
}

/// Losslessly compiles any `ScenarioProject` into standard Markdown with inline
/// `<!-- voice: ... -->` and `<!-- pause: ...ms -->` directives so it can be synthesized
/// via `tts-core` or saved as a standard Markdown document on demand.
pub fn compile_project_to_markdown(
    project: &ScenarioProject,
    default_voice: &str,
    _default_rate: &str,
    _default_pitch: &str,
) -> String {
    let cast_map: HashMap<&str, &ScenarioVoiceCast> = project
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
            .unwrap_or(default_voice);
        let item_voice = apply_azure_emotion(raw_voice, &item.metadata);

        // Always emit per-block voice directive because `parse_markdown_blocks` consumes `pending_voice` per block.
        out.push_str(&format!("<!-- voice: {} -->\n", item_voice));
        if item.pause_before_ms > 0 {
            out.push_str(&format!("<!-- pause: {}ms -->\n", item.pause_before_ms));
        }

        out.push_str(trimmed);
        out.push_str("\n\n");
    }

    out.trim_end().to_string()
}

/// Compiles a `ScenarioProject` directly into `tts-core` `DocumentBlock[]` (preserving
/// per-item / per-role voice, rate, pitch, and pause overrides with SHA-256 content hashes)
/// plus the equivalent standard Markdown script.
pub fn compile_project(
    project: &ScenarioProject,
    default_voice: &str,
    default_rate: &str,
    default_pitch: &str,
) -> CompiledScenarioResult {
    let markdown = compile_project_to_markdown(project, default_voice, default_rate, default_pitch);
    let cast_map: HashMap<&str, &ScenarioVoiceCast> = project
        .voice_cast
        .iter()
        .map(|c| (c.id.as_str(), c))
        .collect();

    let mut blocks = Vec::new();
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
            .unwrap_or(default_voice);
        let voice = apply_azure_emotion(raw_voice, &item.metadata);
        let rate = item
            .rate
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| role.and_then(|r| r.rate.as_deref()))
            .unwrap_or(default_rate)
            .trim()
            .to_string();
        let pitch = item
            .pitch
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| role.and_then(|r| r.pitch.as_deref()))
            .unwrap_or(default_pitch)
            .trim()
            .to_string();

        // Parse each item through `parse_markdown_blocks` so Markdown cleanup stays 100% consistent.
        let parsed = parse_markdown_blocks(
            trimmed,
            &ParseOptions {
                default_voice: voice.clone(),
                default_rate: rate.clone(),
                default_pitch: pitch.clone(),
            },
        );
        for (sub_idx, mut blk) in parsed.into_iter().enumerate() {
            let idx = blocks.len();
            blk.id = format!("blk-{:03}", idx + 1);
            blk.index = idx;
            blk.kind = BlockKind::Paragraph;
            blk.pause_before_ms = if sub_idx == 0 {
                item.pause_before_ms.max(0) as u32
            } else {
                0
            };
            blk.content_hash = compute_block_hash(&blk.plain_text, &blk.voice, &blk.rate, &blk.pitch);
            blocks.push(blk);
        }
    }

    CompiledScenarioResult { markdown, blocks }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialogueMp4Frame {
    pub png_base64: String,
    pub duration_secs: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDialogueMp4Input {
    pub file_name: String,
    pub frames: Vec<DialogueMp4Frame>,
    pub audio_base64: String,
    #[serde(default)]
    pub default_export_dir: Option<String>,
}

fn find_ffmpeg_bin() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("ffmpeg"),
        PathBuf::from("/opt/homebrew/bin/ffmpeg"),
        PathBuf::from("/usr/local/bin/ffmpeg"),
        PathBuf::from("/usr/bin/ffmpeg"),
    ];
    for cand in candidates {
        if cand.is_absolute() && cand.is_file() {
            return Some(cand);
        }
        if !cand.is_absolute() {
            if let Ok(out) = std::process::Command::new(&cand).arg("-version").output() {
                if out.status.success() {
                    return Some(cand);
                }
            }
        }
    }
    None
}

/// Exports a 9:16 H.264 + AAC MP4 video from rendered chat keyframe PNGs and MP3 audio via local `ffmpeg`.
pub fn export_dialogue_mp4_to_path(
    output_path: &Path,
    frames: &[DialogueMp4Frame],
    audio_base64: &str,
) -> Result<String, String> {
    if frames.is_empty() {
        return Err("No frames provided for MP4 export.".to_string());
    }
    let ffmpeg = find_ffmpeg_bin().ok_or_else(|| {
        "FFmpeg not found. Install it first (macOS: `brew install ffmpeg`, Windows: `winget install Gyan.FFmpeg`).".to_string()
    })?;

    let tmp_dir = std::env::temp_dir().join(format!(
        "voxfoundry-mp4-{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Failed to create temp directory: {e}"))?;

    let result = (|| -> Result<String, String> {
        let clean_audio = audio_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(audio_base64);
        let audio_bytes = BASE64
            .decode(clean_audio.trim())
            .map_err(|e| format!("Invalid MP3 base64: {e}"))?;
        let audio_path = tmp_dir.join("audio.mp3");
        std::fs::write(&audio_path, &audio_bytes)
            .map_err(|e| format!("Failed to write temp MP3: {e}"))?;

        let mut concat_script = String::new();
        let mut last_frame_name = String::new();
        for (i, frame) in frames.iter().enumerate() {
            let clean_png = frame
                .png_base64
                .split_once(',')
                .map(|(_, b)| b)
                .unwrap_or(&frame.png_base64);
            let png_bytes = BASE64
                .decode(clean_png.trim())
                .map_err(|e| format!("Invalid PNG frame {i}: {e}"))?;
            let fname = format!("frame_{i:04}.png");
            std::fs::write(tmp_dir.join(&fname), &png_bytes)
                .map_err(|e| format!("Failed to write frame {i}: {e}"))?;
            let dur = frame.duration_secs.max(0.1);
            concat_script.push_str(&format!("file '{fname}'\nduration {dur:.3}\n"));
            last_frame_name = fname;
        }
        // FFmpeg concat demuxer requires repeating the final file entry so its duration is respected.
        if !last_frame_name.is_empty() {
            concat_script.push_str(&format!("file '{last_frame_name}'\n"));
        }

        let list_path = tmp_dir.join("frames.txt");
        std::fs::write(&list_path, &concat_script)
            .map_err(|e| format!("Failed to write FFmpeg concat list: {e}"))?;

        if let Some(parent) = output_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create export directory: {e}"))?;
        }

        let output = std::process::Command::new(&ffmpeg)
            .args([
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                list_path.to_str().unwrap_or("frames.txt"),
                "-i",
                audio_path.to_str().unwrap_or("audio.mp3"),
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-r",
                "30",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                output_path.to_str().unwrap_or("output.mp4"),
            ])
            .output()
            .map_err(|e| format!("Failed to launch FFmpeg: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let tail: String = stderr.chars().rev().take(400).collect::<String>().chars().rev().collect();
            return Err(format!("FFmpeg failed: {tail}"));
        }

        Ok(output_path.display().to_string())
    })();

    let _ = std::fs::remove_dir_all(&tmp_dir);
    result
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSplitMp3BatchInput {
    pub folder_name: String,
    pub audio_base64: String,
    pub ranges: Vec<tts_core::audio_post::SplitAudioRange>,
    #[serde(default)]
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSplitMp3BatchResult {
    pub folder_path: String,
    pub files: Vec<String>,
    pub manifest_path: String,
}

/// Splits a combined MP3 into per-item / per-page / per-ID MP3 files plus `manifest.json`.
pub fn export_split_mp3_batch_to_dir(
    target_dir: &Path,
    audio_base64: &str,
    ranges: &[tts_core::audio_post::SplitAudioRange],
) -> Result<ExportSplitMp3BatchResult, String> {
    if ranges.is_empty() {
        return Err("No split ranges provided.".to_string());
    }
    let clean_audio = audio_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(audio_base64);
    let mp3_bytes = BASE64
        .decode(clean_audio.trim())
        .map_err(|e| format!("Invalid MP3 base64: {e}"))?;

    std::fs::create_dir_all(target_dir)
        .map_err(|e| format!("Failed to create split export folder: {e}"))?;

    let segments = tts_core::audio_post::split_mp3_by_ranges(&mp3_bytes, ranges);
    let mut written_files = Vec::with_capacity(segments.len());
    let mut manifest_entries = Vec::with_capacity(segments.len());

    for (idx, seg) in segments.iter().enumerate() {
        let base_name = sanitize_segment(
            seg.file_name
                .strip_suffix(".mp3")
                .unwrap_or(&seg.file_name),
        );
        let file_name = if base_name.is_empty() {
            format!("item-{:02}.mp3", idx + 1)
        } else {
            format!("{base_name}.mp3")
        };
        let file_path = target_dir.join(&file_name);
        std::fs::write(&file_path, &seg.audio_mp3)
            .map_err(|e| format!("Failed to write split MP3 {file_name}: {e}"))?;
        written_files.push(file_path.display().to_string());
        manifest_entries.push(serde_json::json!({
            "id": seg.id,
            "file": file_name,
            "startSecs": (seg.start_secs * 1000.0).round() / 1000.0,
            "endSecs": (seg.end_secs * 1000.0).round() / 1000.0,
            "durationSecs": (seg.duration_secs * 1000.0).round() / 1000.0,
            "bytes": seg.audio_mp3.len(),
        }));
    }

    let manifest_path = target_dir.join("manifest.json");
    let manifest_json = serde_json::to_vec_pretty(&serde_json::json!({
        "generator": "VoxFoundry",
        "count": manifest_entries.len(),
        "items": manifest_entries,
    }))
    .map_err(|e| format!("Failed to serialize manifest: {e}"))?;
    std::fs::write(&manifest_path, manifest_json)
        .map_err(|e| format!("Failed to write manifest.json: {e}"))?;

    Ok(ExportSplitMp3BatchResult {
        folder_path: target_dir.display().to_string(),
        files: written_files,
        manifest_path: manifest_path.display().to_string(),
    })
}

/// Sanitizes a user-visible filename while preserving Unicode letters/digits (e.g. CJK chapter titles).
pub fn sanitize_unicode_filename(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let collapsed = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
        .trim_matches(|c| c == '-' || c == '.')
        .to_string();
    if collapsed.is_empty() {
        fallback.to_string()
    } else {
        collapsed.chars().take(80).collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudiobookChapterItem {
    pub id: String,
    pub index: usize,
    pub title: String,
    pub file_name: String,
    pub audio_base64: String,
    pub duration_secs: f64,
    #[serde(default)]
    pub word_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudiobookChaptersInput {
    pub folder_name: String,
    pub book_title: String,
    #[serde(default)]
    pub author: String,
    pub chapters: Vec<ExportAudiobookChapterItem>,
    #[serde(default)]
    pub offline_player_html: Option<String>,
    #[serde(default)]
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAudiobookChaptersResult {
    pub folder_path: String,
    pub files: Vec<String>,
    pub manifest_path: String,
    pub offline_html_path: Option<String>,
}

/// Exports per-chapter numbered MP3 files, a `manifest.json` with chapter metadata & timestamps,
/// and an optional zero-CDN offline HTML audiobook player into `target_dir`.
pub fn export_audiobook_chapters_to_dir(
    target_dir: &Path,
    input: &ExportAudiobookChaptersInput,
) -> Result<ExportAudiobookChaptersResult, String> {
    if input.chapters.is_empty() {
        return Err("No synthesized audiobook chapters provided.".to_string());
    }
    std::fs::create_dir_all(target_dir)
        .map_err(|e| format!("Failed to create audiobook export folder: {e}"))?;

    let mut written_files = Vec::with_capacity(input.chapters.len());
    let mut manifest_chapters = Vec::with_capacity(input.chapters.len());
    let mut cursor_secs = 0.0_f64;

    for (idx, chapter) in input.chapters.iter().enumerate() {
        let clean_audio = chapter
            .audio_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(&chapter.audio_base64);
        let mp3_bytes = BASE64
            .decode(clean_audio.trim())
            .map_err(|e| format!("Invalid MP3 base64 for chapter {}: {e}", idx + 1))?;

        let stem_raw = chapter
            .file_name
            .strip_suffix(".mp3")
            .unwrap_or(&chapter.file_name);
        let safe_stem = sanitize_unicode_filename(stem_raw, &format!("{:02}-chapter", idx + 1));
        let file_name = format!("{safe_stem}.mp3");
        let file_path = target_dir.join(&file_name);
        std::fs::write(&file_path, &mp3_bytes)
            .map_err(|e| format!("Failed to write chapter MP3 {file_name}: {e}"))?;

        let dur = if chapter.duration_secs.is_finite() && chapter.duration_secs > 0.0 {
            (chapter.duration_secs * 1000.0).round() / 1000.0
        } else {
            0.0
        };
        let start_secs = (cursor_secs * 1000.0).round() / 1000.0;
        cursor_secs += dur;

        written_files.push(file_path.display().to_string());
        manifest_chapters.push(serde_json::json!({
            "id": chapter.id,
            "index": chapter.index,
            "title": chapter.title,
            "file": file_name,
            "startSecs": start_secs,
            "durationSecs": dur,
            "wordCount": chapter.word_count,
            "bytes": mp3_bytes.len(),
        }));
    }

    let manifest_path = target_dir.join("manifest.json");
    let manifest_json = serde_json::to_vec_pretty(&serde_json::json!({
        "generator": "VoxFoundry Audiobook Studio",
        "bookTitle": input.book_title,
        "author": input.author,
        "chapterCount": manifest_chapters.len(),
        "totalDurationSecs": (cursor_secs * 1000.0).round() / 1000.0,
        "chapters": manifest_chapters,
    }))
    .map_err(|e| format!("Failed to serialize audiobook manifest: {e}"))?;
    std::fs::write(&manifest_path, manifest_json)
        .map_err(|e| format!("Failed to write manifest.json: {e}"))?;

    let offline_html_path = if let Some(html) = input
        .offline_player_html
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let p = target_dir.join("audiobook-player.html");
        std::fs::write(&p, html.as_bytes())
            .map_err(|e| format!("Failed to write audiobook-player.html: {e}"))?;
        Some(p.display().to_string())
    } else {
        None
    };

    Ok(ExportAudiobookChaptersResult {
        folder_path: target_dir.display().to_string(),
        files: written_files,
        manifest_path: manifest_path.display().to_string(),
        offline_html_path,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPptSlideItem {
    pub id: String,
    pub index: usize,
    pub title: String,
    pub file_name: String,
    pub audio_base64: String,
    pub duration_secs: f64,
    #[serde(default)]
    pub script: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPptSlidesInput {
    pub folder_name: String,
    pub deck_title: String,
    pub slides: Vec<ExportPptSlideItem>,
    #[serde(default)]
    pub full_audio_base64: Option<String>,
    #[serde(default)]
    pub full_srt_content: Option<String>,
    #[serde(default)]
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPptSlidesResult {
    pub folder_path: String,
    pub files: Vec<String>,
    pub manifest_path: String,
    pub full_mp3_path: Option<String>,
    pub full_srt_path: Option<String>,
}

/// Exports per-slide MP3 files (`slide-01.mp3` .. `slide-NN.mp3`), a `manifest.json` with
/// slide timings & scripts, and optional full-deck MP3 + SRT files into `target_dir`.
pub fn export_ppt_slides_to_dir(
    target_dir: &Path,
    input: &ExportPptSlidesInput,
) -> Result<ExportPptSlidesResult, String> {
    if input.slides.is_empty() {
        return Err("No synthesized slides provided.".to_string());
    }
    std::fs::create_dir_all(target_dir)
        .map_err(|e| format!("Failed to create PPT export folder: {e}"))?;

    let mut written_files = Vec::with_capacity(input.slides.len());
    let mut manifest_slides = Vec::with_capacity(input.slides.len());
    let mut cursor_secs = 0.0_f64;

    for (idx, slide) in input.slides.iter().enumerate() {
        let clean_audio = slide
            .audio_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(&slide.audio_base64);
        let mp3_bytes = BASE64
            .decode(clean_audio.trim())
            .map_err(|e| format!("Invalid MP3 base64 for slide {}: {e}", idx + 1))?;

        let stem_raw = slide
            .file_name
            .strip_suffix(".mp3")
            .unwrap_or(&slide.file_name);
        let safe_stem = sanitize_unicode_filename(stem_raw, &format!("slide-{:02}", idx + 1));
        let file_name = format!("{safe_stem}.mp3");
        let file_path = target_dir.join(&file_name);
        std::fs::write(&file_path, &mp3_bytes)
            .map_err(|e| format!("Failed to write slide MP3 {file_name}: {e}"))?;

        let dur = if slide.duration_secs.is_finite() && slide.duration_secs > 0.0 {
            (slide.duration_secs * 1000.0).round() / 1000.0
        } else {
            0.0
        };
        let start_secs = (cursor_secs * 1000.0).round() / 1000.0;
        cursor_secs += dur;

        written_files.push(file_path.display().to_string());
        manifest_slides.push(serde_json::json!({
            "id": slide.id,
            "index": slide.index,
            "title": slide.title,
            "file": file_name,
            "startSecs": start_secs,
            "durationSecs": dur,
            "script": slide.script,
            "bytes": mp3_bytes.len(),
        }));
    }

    let full_mp3_path = if let Some(raw_full) = input
        .full_audio_base64
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let clean = raw_full.split_once(',').map(|(_, b)| b).unwrap_or(raw_full);
        let bytes = BASE64
            .decode(clean.trim())
            .map_err(|e| format!("Invalid full presentation MP3 base64: {e}"))?;
        let p = target_dir.join("full-presentation.mp3");
        std::fs::write(&p, bytes)
            .map_err(|e| format!("Failed to write full-presentation.mp3: {e}"))?;
        Some(p.display().to_string())
    } else {
        None
    };

    let full_srt_path = if let Some(srt) = input
        .full_srt_content
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let p = target_dir.join("full-presentation.srt");
        std::fs::write(&p, srt.as_bytes())
            .map_err(|e| format!("Failed to write full-presentation.srt: {e}"))?;
        Some(p.display().to_string())
    } else {
        None
    };

    let manifest_path = target_dir.join("manifest.json");
    let manifest_json = serde_json::to_vec_pretty(&serde_json::json!({
        "generator": "VoxFoundry PPT & Demo Studio",
        "deckTitle": input.deck_title,
        "slideCount": manifest_slides.len(),
        "totalDurationSecs": (cursor_secs * 1000.0).round() / 1000.0,
        "fullMp3": full_mp3_path.as_ref().map(|_| "full-presentation.mp3"),
        "fullSrt": full_srt_path.as_ref().map(|_| "full-presentation.srt"),
        "slides": manifest_slides,
    }))
    .map_err(|e| format!("Failed to serialize PPT manifest: {e}"))?;
    std::fs::write(&manifest_path, manifest_json)
        .map_err(|e| format!("Failed to write manifest.json: {e}"))?;

    Ok(ExportPptSlidesResult {
        folder_path: target_dir.display().to_string(),
        files: written_files,
        manifest_path: manifest_path.display().to_string(),
        full_mp3_path,
        full_srt_path,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPodcastMasterInput {
    pub target_path: String,
    pub wav_base64: String,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPodcastMasterResult {
    pub path: String,
    pub format: String,
    pub transcoded_mp3: bool,
}

/// Saves a mastered podcast WAV (already normalized to -16 LUFS & ducked with BGM) as 192kbps MP3
/// via local `ffmpeg` when available, or gracefully saves lossless `.wav` if `ffmpeg` is not installed.
pub fn export_podcast_master_to_path(
    target_path: &Path,
    wav_base64: &str,
    bitrate_kbps: u32,
) -> Result<ExportPodcastMasterResult, String> {
    let clean_wav = wav_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(wav_base64);
    let wav_bytes = BASE64
        .decode(clean_wav.trim())
        .map_err(|e| format!("Invalid WAV base64: {e}"))?;

    if let Some(parent) = target_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create export folder: {e}"))?;
    }

    let wants_mp3 = target_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("mp3"))
        .unwrap_or(true);

    if wants_mp3 {
        if let Some(ffmpeg) = find_ffmpeg_bin() {
            let tmp_wav = std::env::temp_dir().join(format!(
                "voxfoundry-podcast-{}.wav",
                uuid::Uuid::new_v4().simple()
            ));
            std::fs::write(&tmp_wav, &wav_bytes)
                .map_err(|e| format!("Failed to write temp WAV: {e}"))?;

            let br = format!("{}k", bitrate_kbps.clamp(96, 320));
            let out = std::process::Command::new(&ffmpeg)
                .args([
                    "-y",
                    "-i",
                    tmp_wav.to_str().unwrap_or("master.wav"),
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    &br,
                    target_path.to_str().unwrap_or("podcast.mp3"),
                ])
                .output();
            let _ = std::fs::remove_file(&tmp_wav);

            if let Ok(output) = out {
                if output.status.success() {
                    return Ok(ExportPodcastMasterResult {
                        path: target_path.display().to_string(),
                        format: "mp3".to_string(),
                        transcoded_mp3: true,
                    });
                }
            }
        }
    }

    // Fallback: write lossless WAV cleanly.
    let wav_path = if wants_mp3 {
        target_path.with_extension("wav")
    } else {
        target_path.to_path_buf()
    };
    std::fs::write(&wav_path, &wav_bytes)
        .map_err(|e| format!("Failed to write WAV file: {e}"))?;
    Ok(ExportPodcastMasterResult {
        path: wav_path.display().to_string(),
        format: "wav".to_string(),
        transcoded_mp3: false,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortVideoBeatAudioInput {
    pub id: String,
    pub audio_base64: String,
    #[serde(default)]
    pub pause_before_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssembleShortVideoInput {
    pub segments: Vec<ShortVideoBeatAudioInput>,
    #[serde(default)]
    pub silence_trim_ms: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssembledBeatTiming {
    pub id: String,
    pub start_secs: f64,
    pub end_secs: f64,
    pub duration_secs: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssembleShortVideoResult {
    pub audio_base64: String,
    pub total_duration_secs: f64,
    pub timings: Vec<AssembledBeatTiming>,
}

/// Pure-Rust frame-level MP3 silence trimming and pause-aware concatenation for Short Video beats.
pub fn assemble_short_video_mp3(
    input: &AssembleShortVideoInput,
) -> Result<AssembleShortVideoResult, String> {
    if input.segments.is_empty() {
        return Err("No beat audio segments provided.".to_string());
    }

    let mut trimmed_buffers: Vec<(String, Vec<u8>, u32, f64)> =
        Vec::with_capacity(input.segments.len());

    for seg in &input.segments {
        let clean = seg
            .audio_base64
            .split_once(',')
            .map(|(_, b)| b)
            .unwrap_or(&seg.audio_base64);
        let raw_bytes = BASE64
            .decode(clean.trim())
            .map_err(|e| format!("Invalid MP3 base64 for beat {}: {e}", seg.id))?;
        let processed = match input.silence_trim_ms {
            Some(max_ms) => tts_core::audio_post::trim_mp3_edge_silence(&raw_bytes, max_ms),
            None => raw_bytes,
        };
        let frames = tts_core::audio_post::scan_mp3_frames(&processed);
        let dur_secs: f64 = frames.iter().map(|f| f.duration_secs).sum();
        let pause_ms = match input.silence_trim_ms {
            Some(max_ms) => seg.pause_before_ms.min(max_ms),
            None => seg.pause_before_ms,
        };
        trimmed_buffers.push((seg.id.clone(), processed, pause_ms, dur_secs));
    }

    let refs: Vec<(&[u8], u32)> = trimmed_buffers
        .iter()
        .enumerate()
        .map(|(idx, (_, buf, pause_ms, _))| {
            let applied_pause = if idx == 0 { 0 } else { *pause_ms };
            (buf.as_slice(), applied_pause)
        })
        .collect();

    let (combined, _concat_secs) = tts_core::audio_post::concat_mp3_with_pauses(&refs, None);

    let mut cursor = 0.0_f64;
    let mut timings = Vec::with_capacity(trimmed_buffers.len());
    for (idx, (id, _, pause_ms, dur_secs)) in trimmed_buffers.iter().enumerate() {
        if idx > 0 && *pause_ms > 0 {
            cursor += (*pause_ms as f64) / 1000.0;
        }
        let start = cursor;
        let end = start + *dur_secs;
        timings.push(AssembledBeatTiming {
            id: id.clone(),
            start_secs: (start * 1000.0).round() / 1000.0,
            end_secs: (end * 1000.0).round() / 1000.0,
            duration_secs: (*dur_secs * 1000.0).round() / 1000.0,
        });
        cursor = end;
    }

    Ok(AssembleShortVideoResult {
        audio_base64: BASE64.encode(&combined),
        total_duration_secs: (cursor * 1000.0).round() / 1000.0,
        timings,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportShortVideoBundleInput {
    pub folder_name: String,
    pub base_file_name: String,
    pub audio_base64: String,
    pub srt_content: String,
    #[serde(default)]
    pub ass_content: Option<String>,
    #[serde(default)]
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportShortVideoBundleResult {
    pub folder_path: String,
    pub mp3_path: String,
    pub srt_path: String,
    pub ass_path: Option<String>,
}

/// Writes a one-click Short Video creator pack (`<name>.mp3` + `<name>.srt` + optional `<name>.ass`).
pub fn export_short_video_bundle_to_dir(
    target_dir: &Path,
    input: &ExportShortVideoBundleInput,
) -> Result<ExportShortVideoBundleResult, String> {
    let clean_audio = input
        .audio_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&input.audio_base64);
    let mp3_bytes = BASE64
        .decode(clean_audio.trim())
        .map_err(|e| format!("Invalid MP3 base64: {e}"))?;

    std::fs::create_dir_all(target_dir)
        .map_err(|e| format!("Failed to create bundle export folder: {e}"))?;

    let stem = {
        let s = sanitize_segment(&input.base_file_name);
        if s.is_empty() {
            "short-video".to_string()
        } else {
            s
        }
    };

    let mp3_path = target_dir.join(format!("{stem}.mp3"));
    std::fs::write(&mp3_path, &mp3_bytes)
        .map_err(|e| format!("Failed to write MP3: {e}"))?;

    let srt_path = target_dir.join(format!("{stem}.srt"));
    std::fs::write(&srt_path, input.srt_content.as_bytes())
        .map_err(|e| format!("Failed to write SRT: {e}"))?;

    let ass_path = if let Some(ass) = input.ass_content.as_ref().filter(|s| !s.trim().is_empty()) {
        let p = target_dir.join(format!("{stem}.ass"));
        std::fs::write(&p, ass.as_bytes())
            .map_err(|e| format!("Failed to write ASS: {e}"))?;
        Some(p.display().to_string())
    } else {
        None
    };

    Ok(ExportShortVideoBundleResult {
        folder_path: target_dir.display().to_string(),
        mp3_path: mp3_path.display().to_string(),
        srt_path: srt_path.display().to_string(),
        ass_path,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_scenarios_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "voxfoundry-scenarios-test-{label}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_project(kind: &str, id: &str, title: &str) -> ScenarioProject {
        ScenarioProject {
            id: id.to_string(),
            kind: kind.to_string(),
            title: title.to_string(),
            created_at_ms: 0,
            updated_at_ms: 0,
            voice_cast: vec![
                ScenarioVoiceCast {
                    id: "host".into(),
                    name: "Host".into(),
                    voice: "zh-CN-YunxiNeural".into(),
                    rate: Some("+5%".into()),
                    pitch: None,
                    color: Some("#3b82f6".into()),
                },
                ScenarioVoiceCast {
                    id: "guest".into(),
                    name: "Guest".into(),
                    voice: "zh-CN-XiaoxiaoNeural".into(),
                    rate: None,
                    pitch: None,
                    color: Some("#10b981".into()),
                },
            ],
            items: vec![
                ScenarioItem {
                    id: "item-1".into(),
                    role_id: Some("host".into()),
                    label: Some("Opening".into()),
                    text: "欢迎来到本期播客！".into(),
                    pause_before_ms: 0,
                    voice: None,
                    rate: None,
                    pitch: None,
                    metadata: serde_json::json!({}),
                },
                ScenarioItem {
                    id: "item-2".into(),
                    role_id: Some("guest".into()),
                    label: Some("Reply".into()),
                    text: "大家好，很高兴来做客。".into(),
                    pause_before_ms: 350,
                    voice: None,
                    rate: None,
                    pitch: None,
                    metadata: serde_json::json!({}),
                },
            ],
            rules: ScenarioRules {
                target_lufs: Some(-16.0),
                ..Default::default()
            },
            export_profile: "podcast-multitrack".into(),
        }
    }

    #[test]
    fn sanitizes_path_traversal_segments() {
        assert_eq!(sanitize_segment("../etc/passwd"), "etc-passwd");
        assert_eq!(sanitize_segment("  wechat-dialogue  "), "wechat-dialogue");
        assert_eq!(sanitize_segment("///"), "default");
    }

    #[test]
    fn save_list_get_delete_roundtrip() {
        let root = temp_scenarios_dir("crud");
        let p1 = save_project_in_dir(&root, sample_project("podcast", "ep-1", "Episode 1")).unwrap();
        let p2 = save_project_in_dir(&root, sample_project("short-video", "sv-1", "Hook 1")).unwrap();

        let all = list_projects_in_dir(&root, None).unwrap();
        assert_eq!(all.len(), 2);

        let podcasts = list_projects_in_dir(&root, Some("podcast")).unwrap();
        assert_eq!(podcasts.len(), 1);
        assert_eq!(podcasts[0].id, p1.id);
        assert_eq!(podcasts[0].item_count, 2);

        let loaded = get_project_in_dir(&root, "short-video", &p2.id)
            .unwrap()
            .expect("should load saved project");
        assert_eq!(loaded.title, "Hook 1");

        assert!(delete_project_in_dir(&root, "podcast", &p1.id).unwrap());
        assert!(get_project_in_dir(&root, "podcast", &p1.id).unwrap().is_none());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn compiles_scenario_project_into_synthesis_blocks_with_voices_and_pauses() {
        let proj = sample_project("podcast", "ep-1", "Episode 1");
        let compiled = compile_project(&proj, "en-US-AndrewMultilingualNeural", "+0%", "+0Hz");

        assert_eq!(compiled.blocks.len(), 2);
        assert_eq!(compiled.blocks[0].voice, "zh-CN-YunxiNeural");
        assert_eq!(compiled.blocks[0].rate, "+5%");
        assert_eq!(compiled.blocks[0].pause_before_ms, 0);

        assert_eq!(compiled.blocks[1].voice, "zh-CN-XiaoxiaoNeural");
        assert_eq!(compiled.blocks[1].rate, "+0%");
        assert_eq!(compiled.blocks[1].pause_before_ms, 350);
        assert!(!compiled.blocks[0].content_hash.is_empty());
        assert_ne!(compiled.blocks[0].content_hash, compiled.blocks[1].content_hash);
    }

    #[test]
    fn export_short_video_bundle_writes_mp3_srt_and_ass() {
        let root = temp_scenarios_dir("sv-bundle");
        let res = export_short_video_bundle_to_dir(
            &root,
            &ExportShortVideoBundleInput {
                folder_name: "sv-demo".into(),
                base_file_name: "40s-hook".into(),
                audio_base64: BASE64.encode(b"FAKE_MP3_PAYLOAD"),
                srt_content: "1\n00:00:00,000 --> 00:00:02,000\nHello\n".into(),
                ass_content: Some("[Script Info]\nTitle: Demo\n".into()),
                output_dir: None,
            },
        )
        .unwrap();

        assert!(Path::new(&res.mp3_path).exists());
        assert!(Path::new(&res.srt_path).exists());
        assert!(Path::new(res.ass_path.as_ref().unwrap()).exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn export_audiobook_chapters_writes_numbered_mp3_and_manifest() {
        let root = temp_scenarios_dir("audiobook-chapters");
        let res = export_audiobook_chapters_to_dir(
            &root,
            &ExportAudiobookChaptersInput {
                folder_name: "mist-harbor".into(),
                book_title: "雾港旧钟表店".into(),
                author: "VoxFoundry".into(),
                chapters: vec![
                    ExportAudiobookChapterItem {
                        id: "ch-1".into(),
                        index: 1,
                        title: "第一章 雨夜来客".into(),
                        file_name: "01-第一章-雨夜来客.mp3".into(),
                        audio_base64: BASE64.encode(b"CH1_MP3"),
                        duration_secs: 42.5,
                        word_count: 180,
                    },
                    ExportAudiobookChapterItem {
                        id: "ch-2".into(),
                        index: 2,
                        title: "第二章 旧钟表店".into(),
                        file_name: "02-第二章-旧钟表店.mp3".into(),
                        audio_base64: BASE64.encode(b"CH2_MP3"),
                        duration_secs: 55.0,
                        word_count: 230,
                    },
                ],
                offline_player_html: Some("<!doctype html><html><body>OK</body></html>".into()),
                output_dir: None,
            },
        )
        .unwrap();

        assert_eq!(res.files.len(), 2);
        assert!(Path::new(&res.files[0]).exists());
        assert!(res.files[0].ends_with("01-第一章-雨夜来客.mp3"));
        assert!(Path::new(&res.manifest_path).exists());
        assert!(Path::new(res.offline_html_path.as_ref().unwrap()).exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn export_ppt_slides_writes_per_slide_mp3_and_manifest() {
        let root = temp_scenarios_dir("ppt-slides");
        let res = export_ppt_slides_to_dir(
            &root,
            &ExportPptSlidesInput {
                folder_name: "architecture-deck".into(),
                deck_title: "产品架构发布课件".into(),
                slides: vec![
                    ExportPptSlideItem {
                        id: "slide-1".into(),
                        index: 1,
                        title: "架构概览".into(),
                        file_name: "slide-01.mp3".into(),
                        audio_base64: BASE64.encode(b"SLIDE1_MP3"),
                        duration_secs: 24.0,
                        script: "Welcome to our Tauri architecture.".into(),
                    },
                    ExportPptSlideItem {
                        id: "slide-2".into(),
                        index: 2,
                        title: "部署与集群更新".into(),
                        file_name: "slide-02.mp3".into(),
                        audio_base64: BASE64.encode(b"SLIDE2_MP3"),
                        duration_secs: 18.0,
                        script: "Nginx routes traffic into Kubernetes via kubectl.".into(),
                    },
                ],
                full_audio_base64: Some(BASE64.encode(b"FULL_DECK_MP3")),
                full_srt_content: Some("1\n00:00:00,000 --> 00:00:24,000\nWelcome\n".into()),
                output_dir: None,
            },
        )
        .unwrap();

        assert_eq!(res.files.len(), 2);
        assert!(res.files[0].ends_with("slide-01.mp3"));
        assert!(res.files[1].ends_with("slide-02.mp3"));
        assert!(Path::new(&res.manifest_path).exists());
        assert!(Path::new(res.full_mp3_path.as_ref().unwrap()).exists());
        assert!(Path::new(res.full_srt_path.as_ref().unwrap()).exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
