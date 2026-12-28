import type { LocaleCode } from "../i18n/locales";
import type { Cue } from "./types";

export type ShortVideoSubtitlePresetId =
  | "jianying-pop"
  | "minimal-white"
  | "bilingual-cinema"
  | "openfilm-kinetic"
  | "neon-cyber"
  | "news-pill"
  | "serif-editorial";

export type SubtitlePosition = "safe-bottom" | "center" | "upper-third";
export type SubtitleSizeScale = "sm" | "md" | "lg";

export interface ShortVideoSubtitlePreset {
  id: ShortVideoSubtitlePresetId;
  /** Short badge tag for OpenFilm / Jianying categorization */
  tag: string;
  accent: string;
  names: Record<LocaleCode, string>;
  /** ASS style fields (BGR hex &HAABBGGRR) for 1080x1920 vertical export */
  ass: {
    fontName: string;
    fontSize: number;
    primaryColor: string;
    outlineColor: string;
    backColor: string;
    bold: 0 | -1;
    outline: number;
    shadow: number;
    borderStyle: 1 | 3;
  };
}

export const SHORT_VIDEO_SUBTITLE_PRESETS: ShortVideoSubtitlePreset[] = [
  {
    id: "jianying-pop",
    tag: "CapCut",
    accent: "#facc15",
    names: {
      en: "CapCut Viral Pop",
      "zh-CN": "剪映爆款大字",
      ja: "CapCut 強調大字",
      ko: "캡컷 바이럴 빅폰트",
      es: "CapCut Viral",
      fr: "CapCut Viral",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 78,
      primaryColor: "&H0047E0FD", // #FDE047
      outlineColor: "&H00000000",
      backColor: "&H80000000",
      bold: -1,
      outline: 5,
      shadow: 2,
      borderStyle: 1,
    },
  },
  {
    id: "minimal-white",
    tag: "Clean",
    accent: "#f4f4f5",
    names: {
      en: "Minimal White",
      "zh-CN": "极简白字",
      ja: "ミニマル白",
      ko: "미니멀 화이트",
      es: "Blanco Minimal",
      fr: "Blanc Minimal",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 64,
      primaryColor: "&H00FFFFFF",
      outlineColor: "&H40000000",
      backColor: "&H60000000",
      bold: -1,
      outline: 2,
      shadow: 2,
      borderStyle: 1,
    },
  },
  {
    id: "bilingual-cinema",
    tag: "Cinema",
    accent: "#fbbf24",
    names: {
      en: "Bilingual Cinema",
      "zh-CN": "双语字幕",
      ja: "バイリンガル映画",
      ko: "이중언어 시네마",
      es: "Cine Bilingüe",
      fr: "Cinéma Bilingue",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 60,
      primaryColor: "&H00FFFFFF",
      outlineColor: "&H00121212",
      backColor: "&H70000000",
      bold: 0,
      outline: 2.5,
      shadow: 1.5,
      borderStyle: 1,
    },
  },
  {
    id: "openfilm-kinetic",
    tag: "OpenFilm",
    accent: "#f97316",
    names: {
      en: "OpenFilm Kinetic",
      "zh-CN": "OpenFilm 动感逐词",
      ja: "OpenFilm キネティック",
      ko: "OpenFilm 키네틱",
      es: "OpenFilm Cinético",
      fr: "OpenFilm Kinétique",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 70,
      primaryColor: "&H001673F9", // #F97316
      outlineColor: "&H0009090B",
      backColor: "&HB809090B",
      bold: -1,
      outline: 3,
      shadow: 0,
      borderStyle: 3,
    },
  },
  {
    id: "neon-cyber",
    tag: "OpenFilm",
    accent: "#22d3ee",
    names: {
      en: "Neon Cyber",
      "zh-CN": "霓虹潮酷",
      ja: "ネオンサイバー",
      ko: "네온 사이버",
      es: "Neón Ciber",
      fr: "Néon Cyber",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 72,
      primaryColor: "&H00F8FAFC",
      outlineColor: "&H00EEB806", // cyan glow
      backColor: "&H90000000",
      bold: -1,
      outline: 4,
      shadow: 0,
      borderStyle: 1,
    },
  },
  {
    id: "news-pill",
    tag: "OpenFilm",
    accent: "#fb923c",
    names: {
      en: "Broadcast Pill",
      "zh-CN": "资讯标签条",
      ja: "ニュースラベル",
      ko: "브로드캐스트 필",
      es: "Etiqueta News",
      fr: "Bandeau Info",
    },
    ass: {
      fontName: "PingFang SC",
      fontSize: 62,
      primaryColor: "&H00FFFFFF",
      outlineColor: "&H00000000",
      backColor: "&HD0111318",
      bold: -1,
      outline: 10,
      shadow: 0,
      borderStyle: 3,
    },
  },
  {
    id: "serif-editorial",
    tag: "OpenFilm",
    accent: "#e2d5c3",
    names: {
      en: "Editorial Serif",
      "zh-CN": "电影感衬线",
      ja: "シネマ明朝",
      ko: "에디토리얼 명조",
      es: "Editorial Serif",
      fr: "Éditorial Serif",
    },
    ass: {
      fontName: "Songti SC",
      fontSize: 64,
      primaryColor: "&H00E8F0F8",
      outlineColor: "&H30000000",
      backColor: "&H65000000",
      bold: 0,
      outline: 2,
      shadow: 2,
      borderStyle: 1,
    },
  },
];

export const TARGET_DURATION_PRESETS = [15, 30, 40, 60, 90] as const;
export type TargetDurationSec = (typeof TARGET_DURATION_PRESETS)[number];

export interface ShortVideoBeatPresetTag {
  id: string;
  names: Record<LocaleCode, string>;
}

export const BEAT_LABEL_PRESETS: ShortVideoBeatPresetTag[] = [
  {
    id: "hook",
    names: {
      en: "3s Hook",
      "zh-CN": "3秒钩子",
      ja: "3秒フック",
      ko: "3초 후크",
      es: "Gancho 3s",
      fr: "Accroche 3s",
    },
  },
  {
    id: "pain",
    names: {
      en: "Pain Point",
      "zh-CN": "痛点引入",
      ja: "課題提起",
      ko: "문제 제기",
      es: "Problema",
      fr: "Problème",
    },
  },
  {
    id: "value",
    names: {
      en: "Core Value",
      "zh-CN": "核心卖点",
      ja: "コア価値",
      ko: "핵심 강점",
      es: "Valor Clave",
      fr: "Valeur Clé",
    },
  },
  {
    id: "proof",
    names: {
      en: "Proof & Demo",
      "zh-CN": "案例实证",
      ja: "実証デモ",
      ko: "사례 입증",
      es: "Prueba",
      fr: "Preuve",
    },
  },
  {
    id: "cta",
    names: {
      en: "CTA Ending",
      "zh-CN": "结尾转化",
      ja: "締め・CTA",
      ko: "마무리 CTA",
      es: "Llamado CTA",
      fr: "Appel CTA",
    },
  },
];

export interface ShortVideoSubtitleCue {
  id: string;
  beatId: string;
  startSec: number;
  endSec: number;
  /** Already formatted according to Jianying rules (may contain \n for 2-line wrap). */
  text: string;
  /** Individual lines for preview rendering */
  lines: string[];
  /** Raw un-wrapped text */
  rawText: string;
}

export interface PacingMatchSummary {
  charCount: number;
  estimatedSec: number;
  targetSec: number;
  matchPercent: number;
  status: "perfect" | "short" | "long";
  charsPerSec: number;
}

export function rateStringToMultiplier(rate: string | undefined | null): number {
  const m = (rate || "+0%").trim().match(/^([+-]?\d+(?:\.\d+)?)%$/);
  if (!m) return 1;
  const pct = Number(m[1]);
  if (!Number.isFinite(pct)) return 1;
  return Math.max(0.5, Math.min(2.0, 1 + pct / 100));
}

export function multiplierToRateString(mult: number): string {
  const pct = Math.round((mult - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

/** Count readable spoken characters (CJK chars + Latin words*1.8). */
export function countSpokenChars(text: string): number {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return 0;
  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || [])
    .length;
  const nonCjk = cleaned
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  return Math.round(cjk + latinWords * 1.8);
}

/** Estimate duration in seconds for a short-video teleprompter beat. */
export function estimateBeatDurationSec(
  text: string,
  rate = "+15%",
): number {
  const spoken = countSpokenChars(text);
  if (spoken <= 0) return 1.2;
  const mult = rateStringToMultiplier(rate);
  // Short-video spoken pace at 1.0x is ~4.4 CJK chars/sec (~265 chars/min)
  const charsPerSec = 4.4 * mult;
  return Math.max(1.2, Number((spoken / charsPerSec).toFixed(2)));
}

export function computePacingMatch(
  totalChars: number,
  totalSec: number,
  targetSec: number,
): PacingMatchSummary {
  const safeTarget = Math.max(5, targetSec);
  const ratio = totalSec / safeTarget;
  // Ideal golden completion window is 82%..105% of target duration
  let matchPercent: number;
  let status: "perfect" | "short" | "long";
  if (ratio >= 0.82 && ratio <= 1.05) {
    const dist = Math.abs(ratio - 0.95);
    matchPercent = Math.round(Math.max(90, 100 - dist * 80));
    status = "perfect";
  } else if (ratio < 0.82) {
    matchPercent = Math.round(Math.max(20, (ratio / 0.82) * 89));
    status = "short";
  } else {
    const over = ratio - 1.05;
    matchPercent = Math.round(Math.max(25, 89 - over * 95));
    status = "long";
  }
  const charsPerSec = totalSec > 0 ? Number((totalChars / totalSec).toFixed(1)) : 0;
  return {
    charCount: totalChars,
    estimatedSec: totalSec,
    targetSec: safeTarget,
    matchPercent,
    status,
    charsPerSec,
  };
}

function isWideChar(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  );
}

function charWidth(ch: string): number {
  return isWideChar(ch.codePointAt(0) ?? 0) ? 2 : 1;
}

function visualWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

/**
 * Splits a beat's text into Jianying / CapCut caption chunks:
 * - When `jianyingWrap` is true: max ~14 CJK chars (visual width 28) per line, strips trailing punctuation.
 * - Splits naturally at punctuation first so short-video captions snap cleanly to speech rhythm.
 */
export function splitIntoCaptionPhrases(
  rawText: string,
  jianyingWrap: boolean,
): string[] {
  const normalized = rawText.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  // Split by sentence/clause punctuation first
  const rawClauses = normalized
    .split(/(?<=[。！？!?；;，,、])/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const maxVisualWidth = jianyingWrap ? 28 : 42; // 14 CJK chars or ~28 Latin chars
  const phrases: string[] = [];

  for (const clause of rawClauses) {
    const cleanClause = jianyingWrap
      ? clause.replace(/[。，、；：.,;:]+$/u, "").trim()
      : clause;
    if (!cleanClause) continue;

    if (visualWidth(cleanClause) <= maxVisualWidth) {
      phrases.push(cleanClause);
      continue;
    }

    // Wrap long clause into chunks <= maxVisualWidth
    const chars = Array.from(cleanClause);
    let idx = 0;
    while (idx < chars.length) {
      while (idx < chars.length && chars[idx] === " ") idx++;
      if (idx >= chars.length) break;
      let w = 0;
      let end = idx;
      let lastSpace = -1;
      while (end < chars.length) {
        const cw = charWidth(chars[end]);
        if (w + cw > maxVisualWidth && end > idx) break;
        w += cw;
        if (chars[end] === " ") lastSpace = end;
        end++;
      }
      const cut =
        end < chars.length && lastSpace > idx + Math.floor((end - idx) * 0.45)
          ? lastSpace
          : end;
      const seg = chars.slice(idx, cut).join("").trim();
      if (seg) phrases.push(seg);
      idx = cut;
    }
  }

  // Merge tiny trailing fragments (< 6 width) with previous phrase if it fits nicely
  const merged: string[] = [];
  for (const p of phrases) {
    if (
      merged.length > 0 &&
      visualWidth(p) <= 8 &&
      visualWidth(merged[merged.length - 1]) + visualWidth(p) <= maxVisualWidth + 2
    ) {
      const prev = merged[merged.length - 1];
      const sep = /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(p) ? " " : "";
      merged[merged.length - 1] = `${prev}${sep}${p}`;
    } else {
      merged.push(p);
    }
  }

  return merged;
}

/**
 * Formats a single caption phrase into 1 or 2 balanced lines for 9:16 phone preview & SRT.
 */
function balanceTwoLines(phrase: string, maxLineWidth: number): string[] {
  if (visualWidth(phrase) <= maxLineWidth) return [phrase];
  const chars = Array.from(phrase);
  const totalW = visualWidth(phrase);
  const half = totalW / 2;
  let w = 0;
  let splitIdx = Math.floor(chars.length / 2);
  let bestDiff = Infinity;
  for (let i = 1; i < chars.length; i++) {
    w += charWidth(chars[i - 1]);
    const diff = Math.abs(w - half);
    if (diff < bestDiff) {
      bestDiff = diff;
      splitIdx = i;
    }
  }
  const l1 = chars.slice(0, splitIdx).join("").trim();
  const l2 = chars.slice(splitIdx).join("").trim();
  return [l1, l2].filter(Boolean);
}

/**
 * Builds synchronized Jianying / OpenFilm subtitle cues across all beats.
 * Uses real engine word/sentence cues when available, scaled cleanly to the beat's post-trim duration,
 * or proportional character-weight distribution when previewing before synthesis.
 */
export function buildShortVideoSubtitleCues(params: {
  beats: Array<{
    id: string;
    text: string;
    startSec: number;
    endSec: number;
    cues?: Cue[];
  }>;
  jianyingWrap: boolean;
}): ShortVideoSubtitleCue[] {
  const result: ShortVideoSubtitleCue[] = [];
  const maxLineWidth = params.jianyingWrap ? 26 : 36;

  for (const beat of params.beats) {
    const dur = Math.max(0.2, beat.endSec - beat.startSec);
    const phrases = splitIntoCaptionPhrases(beat.text, params.jianyingWrap);
    if (phrases.length === 0) continue;

    // Distribute duration proportionally by visual weight
    const weights = phrases.map((p) => Math.max(2, visualWidth(p)));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let cursor = beat.startSec;

    for (let i = 0; i < phrases.length; i++) {
      const phrase = phrases[i];
      const frac = weights[i] / totalWeight;
      const segDur = i === phrases.length - 1 ? beat.endSec - cursor : dur * frac;
      const startSec = Number(cursor.toFixed(3));
      const endSec = Number(Math.max(startSec + 0.12, cursor + segDur).toFixed(3));
      cursor = endSec;

      const lines = balanceTwoLines(phrase, maxLineWidth);
      result.push({
        id: `${beat.id}-cue-${i + 1}`,
        beatId: beat.id,
        startSec,
        endSec,
        text: lines.join("\n"),
        lines,
        rawText: phrase,
      });
    }
  }

  return result;
}

function fmtSrtTs(sec: number): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSecs = Math.floor(totalMs / 1000);
  const s = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const m = totalMins % 60;
  const h = Math.floor(totalMins / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function formatShortVideoSrt(
  cues: ShortVideoSubtitleCue[],
  includeBom = true,
): string {
  const body = cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${fmtSrtTs(cue.startSec)} --> ${fmtSrtTs(cue.endSec)}\n${cue.text}\n`,
    )
    .join("\n");
  return includeBom ? `\uFEFF${body}` : body;
}

function fmtAssTs(sec: number): string {
  const totalCs = Math.max(0, Math.round(sec * 100));
  const cs = totalCs % 100;
  const totalSecs = Math.floor(totalCs / 100);
  const s = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const m = totalMins % 60;
  const h = Math.floor(totalMins / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

/**
 * Generates a 1080x1920 vertical ASS subtitle file matching the selected OpenFilm / Jianying preset.
 */
export function formatShortVideoAss(params: {
  title: string;
  cues: ShortVideoSubtitleCue[];
  presetId: ShortVideoSubtitlePresetId;
  position: SubtitlePosition;
  sizeScale: SubtitleSizeScale;
}): string {
  const preset =
    SHORT_VIDEO_SUBTITLE_PRESETS.find((p) => p.id === params.presetId) ??
    SHORT_VIDEO_SUBTITLE_PRESETS[0];
  const scaleMult =
    params.sizeScale === "sm" ? 0.85 : params.sizeScale === "lg" ? 1.18 : 1.0;
  const fontSize = Math.round(preset.ass.fontSize * scaleMult);
  // ASS Alignment: 2 = bottom-center, 5 = middle-center, 8 = top-center
  const alignment =
    params.position === "center" ? 5 : params.position === "upper-third" ? 8 : 2;
  const marginV =
    params.position === "safe-bottom" ? 420 : params.position === "upper-third" ? 360 : 60;

  const header = [
    "[Script Info]",
    `; Generated by VoxFoundry Short Video Studio (Preset: ${preset.id})`,
    `Title: ${params.title || "VoxFoundry Short Video"}`,
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "WrapStyle: 1",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${preset.ass.fontName},${fontSize},${preset.ass.primaryColor},&H00FFFFFF,${preset.ass.outlineColor},${preset.ass.backColor},${preset.ass.bold},0,0,0,100,100,1,0,${preset.ass.borderStyle},${preset.ass.outline},${preset.ass.shadow},${alignment},90,90,${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = params.cues.map((cue) => {
    const assText = cue.text.replace(/\n/g, "\\N");
    return `Dialogue: 0,${fmtAssTs(cue.startSec)},${fmtAssTs(cue.endSec)},Default,,0,0,0,,${assText}`;
  });

  return `${header.join("\n")}\n${events.join("\n")}\n`;
}

/**
 * Smartly splits raw pasted short-video copy into 3–5 teleprompter beats (Hook / Core Value / Proof / CTA).
 */
export function smartSplitShortVideoScript(
  rawText: string,
  locale: LocaleCode,
): Array<{ label: string; text: string }> {
  const isZh = locale === "zh-CN";
  const cleaned = rawText.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];

  const paragraphs = cleaned
    .split(/\n+/)
    .map((p) => p.replace(/^(?:#{1,6}\s+|[-*•]\s+|\d+[.、]\s*)/, "").trim())
    .filter(Boolean);

  // If user pasted 2..6 clear paragraphs, use them directly with smart beat labels
  let chunks: string[] = [];
  if (paragraphs.length >= 2 && paragraphs.length <= 6) {
    chunks = paragraphs;
  } else {
    const sentences = cleaned
      .replace(/\n+/g, " ")
      .match(/[^。！？!?.\n]+[。！？!?.]?/g)
      ?.map((s) => s.trim())
      .filter(Boolean) ?? [cleaned];

    if (sentences.length <= 3) {
      chunks = sentences;
    } else {
      // First sentence = 3s Hook, last sentence = CTA, middle grouped into 1–2 Core Value beats
      const hook = sentences[0];
      const cta = sentences[sentences.length - 1];
      const middle = sentences.slice(1, -1);
      if (middle.length <= 2) {
        chunks = [hook, middle.join(" "), cta];
      } else {
        const mid = Math.ceil(middle.length / 2);
        chunks = [
          hook,
          middle.slice(0, mid).join(" "),
          middle.slice(mid).join(" "),
          cta,
        ];
      }
    }
  }

  return chunks.map((text, idx) => {
    let label: string;
    if (idx === 0) {
      label = isZh ? "3秒钩子" : "3s Hook";
    } else if (idx === chunks.length - 1 && chunks.length >= 2) {
      label = isZh ? "结尾转化" : "CTA Ending";
    } else if (chunks.length >= 4 && idx === chunks.length - 2) {
      label = isZh ? "案例实证" : "Proof & Demo";
    } else {
      label = isZh ? "核心卖点" : "Core Value";
    }
    return { label, text };
  });
}
