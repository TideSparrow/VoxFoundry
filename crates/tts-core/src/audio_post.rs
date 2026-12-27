use serde::{Deserialize, Serialize};

use crate::edge::generate_mp3_silence;

const BITRATES_V1_L3: [u32; 16] = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const BITRATES_V2_L3: [u32; 16] = [
    0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const SR_V1: [u32; 4] = [44_100, 48_000, 32_000, 0];
const SR_V2: [u32; 4] = [22_050, 24_000, 16_000, 0];
const SR_V25: [u32; 4] = [11_025, 12_000, 8_000, 0];

/// Metadata for a single parsed MPEG Layer III frame.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mp3FrameInfo {
    pub offset: usize,
    pub len: usize,
    pub start_secs: f64,
    pub duration_secs: f64,
    pub is_silent: bool,
}

/// Time range descriptor for splitting a combined MP3 into per-item / per-page / per-ID tracks.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitAudioRange {
    pub id: String,
    pub file_name: String,
    pub start_secs: f64,
    pub end_secs: f64,
}

/// Result of splitting a combined MP3 by ranges.
#[derive(Debug, Clone)]
pub struct SplitMp3Segment {
    pub id: String,
    pub file_name: String,
    pub start_secs: f64,
    pub end_secs: f64,
    pub duration_secs: f64,
    pub audio_mp3: Vec<u8>,
}

/// Configuration for automatic BGM mixing and speech-triggered ducking.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuckingOptions {
    /// Base BGM gain in dB when nobody is speaking (e.g. `-8.0`).
    pub bgm_gain_db: f32,
    /// Target BGM gain in dB while speech is active (e.g. `-18.0`).
    pub ducked_gain_db: f32,
    /// Speech RMS detection threshold in linear amplitude (default `0.015`).
    pub speech_threshold: f32,
    /// Attack time in milliseconds when ducking down (default `120`).
    pub attack_ms: u32,
    /// Release time in milliseconds when recovering after speech (default `450`).
    pub release_ms: u32,
    /// Fade-in duration for BGM at the start in milliseconds (default `800`).
    pub fade_in_ms: u32,
    /// Fade-out duration for BGM at the end in milliseconds (default `1200`).
    pub fade_out_ms: u32,
}

impl Default for DuckingOptions {
    fn default() -> Self {
        Self {
            bgm_gain_db: -8.0,
            ducked_gain_db: -18.0,
            speech_threshold: 0.015,
            attack_ms: 120,
            release_ms: 450,
            fade_in_ms: 800,
            fade_out_ms: 1200,
        }
    }
}

/// Scans an MP3 byte buffer into frame-level offsets, timestamps, and silence flags.
pub fn scan_mp3_frames(mp3: &[u8]) -> Vec<Mp3FrameInfo> {
    let mut frames = Vec::new();
    let mut i = 0usize;

    // Skip optional ID3v2 tag header.
    if mp3.len() >= 10 && &mp3[0..3] == b"ID3" {
        let size = (((mp3[6] & 0x7F) as usize) << 21)
            | (((mp3[7] & 0x7F) as usize) << 14)
            | (((mp3[8] & 0x7F) as usize) << 7)
            | ((mp3[9] & 0x7F) as usize);
        i = (10 + size).min(mp3.len());
    }

    let mut cursor_secs = 0.0_f64;

    while i + 4 <= mp3.len() {
        if mp3[i] != 0xFF || (mp3[i + 1] & 0xE0) != 0xE0 {
            i += 1;
            continue;
        }

        let version_bits = (mp3[i + 1] >> 3) & 0x03;
        let layer_bits = (mp3[i + 1] >> 1) & 0x03;
        let bitrate_idx = ((mp3[i + 2] >> 4) & 0x0F) as usize;
        let sr_idx = ((mp3[i + 2] >> 2) & 0x03) as usize;
        let padding = ((mp3[i + 2] >> 1) & 0x01) as usize;
        let channel_mode = (mp3[i + 3] >> 6) & 0x03;

        // Only MPEG Layer III (`layer_bits == 1`), valid version (`!= 1`), non-zero bitrate & sample rate.
        if layer_bits != 1 || version_bits == 1 || bitrate_idx == 0 || bitrate_idx == 15 || sr_idx == 3
        {
            i += 1;
            continue;
        }

        let (bitrate_kbps, sample_rate, samples_per_frame, side_info_len) = match version_bits {
            3 => (
                BITRATES_V1_L3[bitrate_idx],
                SR_V1[sr_idx],
                1152usize,
                if channel_mode == 3 { 17usize } else { 32usize },
            ),
            2 => (
                BITRATES_V2_L3[bitrate_idx],
                SR_V2[sr_idx],
                576usize,
                if channel_mode == 3 { 9usize } else { 17usize },
            ),
            0 => (
                BITRATES_V2_L3[bitrate_idx],
                SR_V25[sr_idx],
                576usize,
                if channel_mode == 3 { 9usize } else { 17usize },
            ),
            _ => {
                i += 1;
                continue;
            }
        };

        if bitrate_kbps == 0 || sample_rate == 0 {
            i += 1;
            continue;
        }

        let coeff = if version_bits == 3 { 144_000 } else { 72_000 };
        let frame_len = (coeff * bitrate_kbps as usize) / sample_rate as usize + padding;
        if frame_len < 4 || i + frame_len > mp3.len() {
            break;
        }

        let duration_secs = samples_per_frame as f64 / sample_rate as f64;
        let payload_start = (i + 4 + side_info_len).min(i + frame_len);
        let payload = &mp3[payload_start..i + frame_len];
        let is_silent = payload.iter().all(|&b| b == 0);

        frames.push(Mp3FrameInfo {
            offset: i,
            len: frame_len,
            start_secs: cursor_secs,
            duration_secs,
            is_silent,
        });

        cursor_secs += duration_secs;
        i += frame_len;
    }

    frames
}

/// Trims excessive leading and trailing silent MP3 frames down to `max_edge_silence_ms`.
pub fn trim_mp3_edge_silence(mp3: &[u8], max_edge_silence_ms: u32) -> Vec<u8> {
    let frames = scan_mp3_frames(mp3);
    if frames.is_empty() {
        return mp3.to_vec();
    }

    let max_edge_secs = max_edge_silence_ms as f64 / 1000.0;

    // Find first non-silent frame.
    let first_speech = frames.iter().position(|f| !f.is_silent);
    let Some(first_speech_idx) = first_speech else {
        // Entire buffer is silent — keep at most `max_edge_secs`.
        let mut kept = Vec::new();
        let mut acc = 0.0;
        for f in &frames {
            if acc >= max_edge_secs {
                break;
            }
            kept.extend_from_slice(&mp3[f.offset..f.offset + f.len]);
            acc += f.duration_secs;
        }
        return kept;
    };

    let last_speech_idx = frames
        .iter()
        .rposition(|f| !f.is_silent)
        .unwrap_or(first_speech_idx);

    // Keep up to `max_edge_secs` before `first_speech_idx`.
    let mut start_idx = first_speech_idx;
    let mut lead_secs = 0.0;
    while start_idx > 0 {
        let prev = frames[start_idx - 1];
        if lead_secs + prev.duration_secs > max_edge_secs {
            break;
        }
        lead_secs += prev.duration_secs;
        start_idx -= 1;
    }

    // Keep up to `max_edge_secs` after `last_speech_idx`.
    let mut end_idx = last_speech_idx;
    let mut trail_secs = 0.0;
    while end_idx + 1 < frames.len() {
        let next = frames[end_idx + 1];
        if trail_secs + next.duration_secs > max_edge_secs {
            break;
        }
        trail_secs += next.duration_secs;
        end_idx += 1;
    }

    let mut out = Vec::new();
    for f in &frames[start_idx..=end_idx] {
        out.extend_from_slice(&mp3[f.offset..f.offset + f.len]);
    }
    out
}

/// Concatenates MP3 segments with controllable inter-segment silence (`pause_before_ms`).
/// If `silence_trim_ms` is `Some(cap)`, leading/trailing silence on each segment and pauses
/// between segments are clamped to `cap` ms (ideal for tight short-video pacing).
pub fn concat_mp3_with_pauses(
    segments: &[(&[u8], u32)],
    silence_trim_ms: Option<u32>,
) -> (Vec<u8>, f64) {
    let mut out = Vec::new();
    let mut total_secs = 0.0_f64;

    for (idx, (raw_mp3, pause_before_ms)) in segments.iter().enumerate() {
        let effective_pause = if idx == 0 {
            *pause_before_ms
        } else if let Some(cap) = silence_trim_ms {
            (*pause_before_ms).min(cap)
        } else {
            *pause_before_ms
        };

        if effective_pause > 0 {
            let (silence_bytes, silence_secs) = generate_mp3_silence(effective_pause);
            out.extend_from_slice(&silence_bytes);
            total_secs += silence_secs;
        }

        let processed = if let Some(cap) = silence_trim_ms {
            trim_mp3_edge_silence(raw_mp3, cap / 2)
        } else {
            raw_mp3.to_vec()
        };

        let frames = scan_mp3_frames(&processed);
        if frames.is_empty() {
            out.extend_from_slice(&processed);
        } else {
            for f in &frames {
                out.extend_from_slice(&processed[f.offset..f.offset + f.len]);
                total_secs += f.duration_secs;
            }
        }
    }

    (out, total_secs)
}

/// Extracts a frame-aligned MP3 slice covering `[start_secs, end_secs]`.
pub fn slice_mp3_by_time_range(mp3: &[u8], start_secs: f64, end_secs: f64) -> (Vec<u8>, f64) {
    let frames = scan_mp3_frames(mp3);
    let start = start_secs.max(0.0);
    let end = end_secs.max(start);

    let mut out = Vec::new();
    let mut dur = 0.0_f64;
    for f in &frames {
        let f_end = f.start_secs + f.duration_secs;
        if f_end > start && f.start_secs < end {
            out.extend_from_slice(&mp3[f.offset..f.offset + f.len]);
            dur += f.duration_secs;
        }
    }
    (out, dur)
}

/// Splits a single combined MP3 into multiple per-item / per-page / per-ID MP3 segments.
pub fn split_mp3_by_ranges(mp3: &[u8], ranges: &[SplitAudioRange]) -> Vec<SplitMp3Segment> {
    ranges
        .iter()
        .map(|r| {
            let (audio_mp3, duration_secs) = slice_mp3_by_time_range(mp3, r.start_secs, r.end_secs);
            SplitMp3Segment {
                id: r.id.clone(),
                file_name: r.file_name.clone(),
                start_secs: r.start_secs,
                end_secs: r.end_secs,
                duration_secs,
                audio_mp3,
            }
        })
        .collect()
}

/// Converts decibels to linear amplitude gain.
#[inline]
pub fn db_to_linear(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
}

/// Measures integrated loudness in LUFS (gated RMS approximation aligned with EBU R128 `-0.691` offset).
/// Returns `-70.0` for digital silence.
pub fn measure_lufs(interleaved: &[f32], channels: usize, sample_rate: u32) -> f32 {
    if interleaved.is_empty() || channels == 0 || sample_rate == 0 {
        return -70.0;
    }

    let total_frames = interleaved.len() / channels;
    if total_frames == 0 {
        return -70.0;
    }

    // 400ms overlapping blocks (step 100ms) for EBU R128 style absolute gating (-70 LUFS).
    let block_frames = ((sample_rate as usize) * 4 / 10).max(1);
    let step_frames = ((sample_rate as usize) / 10).max(1);

    let mut block_powers: Vec<f64> = Vec::new();
    let mut start = 0usize;
    while start < total_frames {
        let end = (start + block_frames).min(total_frames);
        let count = (end - start) as f64;
        if count <= 0.0 {
            break;
        }
        let mut sum_sq = 0.0_f64;
        for f in start..end {
            let base = f * channels;
            for ch in 0..channels {
                let s = interleaved[base + ch] as f64;
                sum_sq += s * s;
            }
        }
        let mean_sq = sum_sq / (count * channels as f64);
        let block_lufs = if mean_sq > 1e-12 {
            -0.691 + 10.0 * mean_sq.log10()
        } else {
            -120.0
        };
        if block_lufs > -70.0 {
            block_powers.push(mean_sq);
        }
        if end == total_frames {
            break;
        }
        start += step_frames;
    }

    if block_powers.is_empty() {
        return -70.0;
    }

    // Relative gate: -10 LU below ungated average.
    let avg_power: f64 = block_powers.iter().sum::<f64>() / block_powers.len() as f64;
    let rel_threshold_power = avg_power * 0.1; // -10 dB
    let gated: Vec<f64> = block_powers
        .into_iter()
        .filter(|&p| p >= rel_threshold_power)
        .collect();

    let final_power = if gated.is_empty() {
        avg_power
    } else {
        gated.iter().sum::<f64>() / gated.len() as f64
    };

    if final_power <= 1e-12 {
        -70.0
    } else {
        (-0.691 + 10.0 * final_power.log10()) as f32
    }
}

/// Normalizes interleaved `f32` PCM audio to `target_lufs` (e.g. `-16.0` for podcasts)
/// with a smooth `-1.0 dBTP` (`0.89125`) soft-knee limiter to prevent clipping.
/// Returns the applied gain in dB.
pub fn normalize_pcm_lufs(
    interleaved: &mut [f32],
    channels: usize,
    sample_rate: u32,
    target_lufs: f32,
) -> f32 {
    let current = measure_lufs(interleaved, channels, sample_rate);
    if current <= -69.5 {
        return 0.0;
    }

    let gain_db = (target_lufs - current).clamp(-24.0, 24.0);
    let gain = db_to_linear(gain_db);
    let ceiling = db_to_linear(-1.0); // ~0.89125 (-1.0 dBTP)

    for sample in interleaved.iter_mut() {
        let boosted = *sample * gain;
        let abs = boosted.abs();
        if abs > ceiling {
            // Smooth soft-knee tanh limiting above ceiling.
            let excess = (abs - ceiling) / (1.0 - ceiling).max(0.05);
            let limited = ceiling + (1.0 - ceiling) * excess.tanh();
            *sample = limited.copysign(boosted).clamp(-0.999, 0.999);
        } else {
            *sample = boosted;
        }
    }

    gain_db
}

/// Mixes interleaved speech PCM with a looping BGM buffer using smooth envelope-following ducking.
pub fn mix_pcm_with_ducking(
    voice: &[f32],
    bgm: &[f32],
    channels: usize,
    sample_rate: u32,
    options: &DuckingOptions,
) -> Vec<f32> {
    if voice.is_empty() || channels == 0 || sample_rate == 0 {
        return voice.to_vec();
    }
    if bgm.is_empty() {
        return voice.to_vec();
    }

    let total_frames = voice.len() / channels;
    let bgm_frames = (bgm.len() / channels).max(1);
    let base_gain = db_to_linear(options.bgm_gain_db);
    let duck_gain = db_to_linear(options.ducked_gain_db);

    let attack_samples = ((sample_rate as f32 * options.attack_ms.max(10) as f32) / 1000.0).max(1.0);
    let release_samples =
        ((sample_rate as f32 * options.release_ms.max(20) as f32) / 1000.0).max(1.0);
    let attack_coeff = (-1.0 / attack_samples).exp();
    let release_coeff = (-1.0 / release_samples).exp();

    let fade_in_frames = ((sample_rate as usize) * options.fade_in_ms as usize) / 1000;
    let fade_out_frames = ((sample_rate as usize) * options.fade_out_ms as usize) / 1000;

    let mut out = vec![0.0_f32; voice.len()];
    let mut env = 0.0_f32;
    let mut current_bgm_gain = base_gain;

    for f in 0..total_frames {
        let base = f * channels;
        let mut frame_peak = 0.0_f32;
        for ch in 0..channels {
            frame_peak = frame_peak.max(voice[base + ch].abs());
        }

        // Smooth speech envelope detector.
        let env_coeff = if frame_peak > env { 0.92 } else { 0.9992 };
        env = env_coeff * env + (1.0 - env_coeff) * frame_peak;

        let target_gain = if env >= options.speech_threshold {
            duck_gain
        } else {
            base_gain
        };

        let coeff = if target_gain < current_bgm_gain {
            attack_coeff
        } else {
            release_coeff
        };
        current_bgm_gain = coeff * current_bgm_gain + (1.0 - coeff) * target_gain;

        // Apply intro fade-in and outro fade-out to BGM.
        let mut fade = 1.0_f32;
        if fade_in_frames > 0 && f < fade_in_frames {
            fade *= f as f32 / fade_in_frames as f32;
        }
        if fade_out_frames > 0 && f + fade_out_frames >= total_frames {
            let rem = total_frames.saturating_sub(f);
            fade *= rem as f32 / fade_out_frames as f32;
        }

        let bgm_base = (f % bgm_frames) * channels;
        for ch in 0..channels {
            let mixed = voice[base + ch] + bgm[bgm_base + ch] * current_bgm_gain * fade;
            out[base + ch] = mixed.clamp(-1.0, 1.0);
        }
    }

    out
}

/// Encodes interleaved `f32` PCM (`-1.0..=1.0`) into a standard 16-bit PCM WAV byte buffer.
pub fn encode_wav_pcm16(interleaved: &[f32], channels: u16, sample_rate: u32) -> Vec<u8> {
    let data_bytes = (interleaved.len() * 2) as u32;
    let byte_rate = sample_rate * channels as u32 * 2;
    let block_align = channels * 2;
    let riff_size = 36 + data_bytes;

    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&riff_size.to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&channels.to_le_bytes());
    buf.extend_from_slice(&sample_rate.to_le_bytes());
    buf.extend_from_slice(&byte_rate.to_le_bytes());
    buf.extend_from_slice(&block_align.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in interleaved {
        let clamped = s.clamp(-1.0, 1.0);
        let i16_val = (clamped * 32767.0).round() as i16;
        buf.extend_from_slice(&i16_val.to_le_bytes());
    }
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_non_silent_mp3_frame() -> Vec<u8> {
        let (mut frame, _) = generate_mp3_silence(24);
        // Mark payload bytes non-zero so scanner treats it as speech audio.
        for b in frame.iter_mut().skip(20) {
            *b = 0x5A;
        }
        frame
    }

    #[test]
    fn trims_excess_leading_and_trailing_mp3_silence() {
        let (lead, _) = generate_mp3_silence(480); // 20 frames
        let speech = make_non_silent_mp3_frame();
        let (trail, _) = generate_mp3_silence(480); // 20 frames

        let mut raw = Vec::new();
        raw.extend_from_slice(&lead);
        raw.extend_from_slice(&speech);
        raw.extend_from_slice(&trail);

        let trimmed = trim_mp3_edge_silence(&raw, 72); // keep ~3 frames each side
        let frames = scan_mp3_frames(&trimmed);
        // 3 lead + 1 speech + 3 trail = 7 frames
        assert!(frames.len() <= 8);
        assert!(frames.iter().any(|f| !f.is_silent));
    }

    #[test]
    fn splits_mp3_by_time_ranges() {
        let (seg1, d1) = generate_mp3_silence(240);
        let (seg2, d2) = generate_mp3_silence(240);
        let mut combined = Vec::new();
        combined.extend_from_slice(&seg1);
        combined.extend_from_slice(&seg2);

        let ranges = vec![
            SplitAudioRange {
                id: "item-1".into(),
                file_name: "01-host.mp3".into(),
                start_secs: 0.0,
                end_secs: d1,
            },
            SplitAudioRange {
                id: "item-2".into(),
                file_name: "02-guest.mp3".into(),
                start_secs: d1,
                end_secs: d1 + d2,
            },
        ];

        let split = split_mp3_by_ranges(&combined, &ranges);
        assert_eq!(split.len(), 2);
        assert!(!split[0].audio_mp3.is_empty());
        assert!(!split[1].audio_mp3.is_empty());
        assert!((split[0].duration_secs - d1).abs() < 0.05);
        assert!((split[1].duration_secs - d2).abs() < 0.05);
    }

    #[test]
    fn normalizes_pcm_to_target_lufs() {
        let sr = 24_000u32;
        let len = sr as usize; // 1 second mono sine wave at low amplitude
        let mut pcm: Vec<f32> = (0..len)
            .map(|i| 0.04 * (2.0 * std::f32::consts::PI * 440.0 * i as f32 / sr as f32).sin())
            .collect();

        let before = measure_lufs(&pcm, 1, sr);
        assert!(before < -25.0);

        let gain_db = normalize_pcm_lufs(&mut pcm, 1, sr, -16.0);
        assert!(gain_db > 5.0);

        let after = measure_lufs(&pcm, 1, sr);
        assert!((after - (-16.0)).abs() < 0.8, "expected ~-16 LUFS, got {after}");
    }

    #[test]
    fn mixes_bgm_with_speech_ducking_and_encodes_wav() {
        let sr = 24_000u32;
        let frames = sr as usize; // 1 second stereo
        let mut voice = vec![0.0_f32; frames * 2];
        // Second half has active speech.
        for f in (frames / 2)..frames {
            let v = 0.35 * (2.0 * std::f32::consts::PI * 300.0 * f as f32 / sr as f32).sin();
            voice[f * 2] = v;
            voice[f * 2 + 1] = v;
        }
        let bgm = vec![0.5_f32; frames * 2];

        let mixed = mix_pcm_with_ducking(&voice, &bgm, 2, sr, &DuckingOptions::default());
        assert_eq!(mixed.len(), voice.len());

        let wav = encode_wav_pcm16(&mixed, 2, sr);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + mixed.len() * 2);
    }
}
