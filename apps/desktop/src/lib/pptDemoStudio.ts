import type { LocaleCode } from "../i18n/locales";
import type { ScenarioItem, ScenarioProject } from "./scenariosBridge";

export type PptSlideVisualKind = "diagram" | "bullets" | "metrics" | "image";

export interface PptSlideMetric {
  label: string;
  value: string;
  delta?: string;
}

export interface PptSlide {
  id: string;
  index: number;
  title: string;
  fileName: string;
  script: string;
  visualKind: PptSlideVisualKind;
  diagramNodes?: string[];
  bullets?: string[];
  metrics?: PptSlideMetric[];
  imageDataUrl?: string;
  pauseBeforeMs: number;
  voice?: string;
  rate?: string;
}

export interface PptPronunciationRule {
  id: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
  caseSensitive: boolean;
  isBuiltin?: boolean;
  category?: "infra" | "frontend" | "data" | "ai" | "custom";
}

export interface PptDemoSettings {
  voice: string;
  rate: number;
  pauseBetweenSlidesMs: number;
  techPackEnabled: boolean;
  splitExportBySlide: boolean;
  customRules: PptPronunciationRule[];
  disabledBuiltinIds: string[];
}

export interface ScriptHighlightToken {
  kind: "text" | "term";
  text: string;
  rule?: PptPronunciationRule;
}

export interface SlidePronunciationHit {
  rule: PptPronunciationRule;
  count: number;
  matchedTexts: string[];
}

export interface BuiltinTechTermSpec {
  id: string;
  pattern: string;
  zhReplacement: string;
  enReplacement: string;
  caseSensitive: boolean;
  category: "infra" | "frontend" | "data" | "ai";
}

export const BUILTIN_TECH_TERMS: BuiltinTechTermSpec[] = [
  {
    id: "tech-tauri",
    pattern: "Tauri",
    zhReplacement: "陶瑞",
    enReplacement: "Tow-ree",
    caseSensitive: false,
    category: "frontend",
  },
  {
    id: "tech-nginx",
    pattern: "Nginx",
    zhReplacement: "Engine-X",
    enReplacement: "Engine-X",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-kubectl",
    pattern: "kubectl",
    zhReplacement: "kube-control",
    enReplacement: "kube-control",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-k8s",
    pattern: "K8s",
    zhReplacement: "Kubernetes",
    enReplacement: "Kubernetes",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-vite",
    pattern: "Vite",
    zhReplacement: "Veet",
    enReplacement: "Veet",
    caseSensitive: false,
    category: "frontend",
  },
  {
    id: "tech-sqlite",
    pattern: "SQLite",
    zhReplacement: "S-Q-Lite",
    enReplacement: "S-Q-Lite",
    caseSensitive: false,
    category: "data",
  },
  {
    id: "tech-postgres",
    pattern: "PostgreSQL",
    zhReplacement: "Post-gres-Q-L",
    enReplacement: "Post-gres-Q-L",
    caseSensitive: false,
    category: "data",
  },
  {
    id: "tech-graphql",
    pattern: "GraphQL",
    zhReplacement: "Graph-Q-L",
    enReplacement: "Graph-Q-L",
    caseSensitive: false,
    category: "data",
  },
  {
    id: "tech-grpc",
    pattern: "gRPC",
    zhReplacement: "G-R-P-C",
    enReplacement: "G-R-P-C",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-oauth",
    pattern: "OAuth",
    zhReplacement: "Oh-Auth",
    enReplacement: "Oh-Auth",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-wasm",
    pattern: "Wasm",
    zhReplacement: "Waz-um",
    enReplacement: "Waz-um",
    caseSensitive: false,
    category: "frontend",
  },
  {
    id: "tech-ffmpeg",
    pattern: "FFmpeg",
    zhReplacement: "F-F-M-peg",
    enReplacement: "F-F-M-peg",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-onnx",
    pattern: "ONNX",
    zhReplacement: "On-ix",
    enReplacement: "On-ix",
    caseSensitive: false,
    category: "ai",
  },
  {
    id: "tech-yaml",
    pattern: "YAML",
    zhReplacement: "Yam-ul",
    enReplacement: "Yam-ul",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-cicd",
    pattern: "CI/CD",
    zhReplacement: "C-I C-D",
    enReplacement: "C-I C-D",
    caseSensitive: false,
    category: "infra",
  },
  {
    id: "tech-redis",
    pattern: "Redis",
    zhReplacement: "Red-iss",
    enReplacement: "Red-iss",
    caseSensitive: false,
    category: "data",
  },
  {
    id: "tech-svelte",
    pattern: "Svelte",
    zhReplacement: "Svelt",
    enReplacement: "Svelt",
    caseSensitive: false,
    category: "frontend",
  },
  {
    id: "tech-nextjs",
    pattern: "Next.js",
    zhReplacement: "Next J-S",
    enReplacement: "Next J-S",
    caseSensitive: false,
    category: "frontend",
  },
  {
    id: "tech-pytorch",
    pattern: "PyTorch",
    zhReplacement: "Pie-Torch",
    enReplacement: "Pie-Torch",
    caseSensitive: false,
    category: "ai",
  },
  {
    id: "tech-lora",
    pattern: "LoRA",
    zhReplacement: "Low-Ra",
    enReplacement: "Low-Ra",
    caseSensitive: false,
    category: "ai",
  },
];

export function isChineseVoiceOrLocale(voice: string, locale: LocaleCode): boolean {
  const lower = voice.toLowerCase();
  if (lower.startsWith("zh-") || lower.includes("zh_cn") || lower.includes("chinese")) {
    return true;
  }
  if (lower.startsWith("en-") || lower.startsWith("ja-") || lower.startsWith("ko-") || lower.startsWith("es-") || lower.startsWith("fr-")) {
    return false;
  }
  return locale === "zh-CN";
}

export function getBuiltinTechPronunciationRules(
  voice: string,
  locale: LocaleCode,
  disabledIds: string[] = [],
): PptPronunciationRule[] {
  const useZh = isChineseVoiceOrLocale(voice, locale);
  const disabledSet = new Set(disabledIds);
  return BUILTIN_TECH_TERMS.map((item) => ({
    id: item.id,
    pattern: item.pattern,
    replacement: useZh ? item.zhReplacement : item.enReplacement,
    enabled: !disabledSet.has(item.id),
    caseSensitive: item.caseSensitive,
    isBuiltin: true,
    category: item.category,
  }));
}

export function buildEffectivePronunciationRules(
  settings: PptDemoSettings,
  locale: LocaleCode,
): PptPronunciationRule[] {
  const customEnabled = settings.customRules.filter(
    (r) => r.enabled && r.pattern.trim().length > 0 && r.replacement.trim().length > 0,
  );
  if (!settings.techPackEnabled) {
    return customEnabled;
  }
  const customPatterns = new Set(
    customEnabled.map((r) => (r.caseSensitive ? r.pattern : r.pattern.toLowerCase())),
  );
  const builtins = getBuiltinTechPronunciationRules(
    settings.voice,
    locale,
    settings.disabledBuiltinIds,
  ).filter((r) => {
    if (!r.enabled) return false;
    const key = r.caseSensitive ? r.pattern : r.pattern.toLowerCase();
    return !customPatterns.has(key);
  });
  return [...customEnabled, ...builtins];
}

function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /^[A-Za-z0-9_]$/.test(ch);
}

/**
 * Splits a slide narration script into plain text and highlighted pronunciation term chips.
 * Matches longer patterns first and enforces ASCII word boundaries when the pattern starts/ends
 * with ASCII word characters so terms like `Wasm` or `K8s` never match inside unrelated words.
 */
export function tokenizeScriptWithPronunciation(
  script: string,
  activeRules: PptPronunciationRule[],
): ScriptHighlightToken[] {
  if (!script) return [];
  const rules = activeRules
    .filter((r) => r.enabled && r.pattern.trim().length > 0)
    .sort((a, b) => b.pattern.length - a.pattern.length);
  if (rules.length === 0) {
    return [{ kind: "text", text: script }];
  }

  const tokens: ScriptHighlightToken[] = [];
  let plainBuf = "";
  let i = 0;

  while (i < script.length) {
    let matchedRule: PptPronunciationRule | null = null;
    let matchedSlice = "";

    for (const rule of rules) {
      const pat = rule.pattern;
      if (i + pat.length > script.length) continue;
      const slice = script.slice(i, i + pat.length);
      const equals = rule.caseSensitive
        ? slice === pat
        : slice.toLowerCase() === pat.toLowerCase();
      if (!equals) continue;

      const startsWord = isAsciiWordChar(pat[0]);
      const endsWord = isAsciiWordChar(pat[pat.length - 1]);
      if (startsWord && isAsciiWordChar(script[i - 1])) continue;
      if (endsWord && isAsciiWordChar(script[i + pat.length])) continue;

      matchedRule = rule;
      matchedSlice = slice;
      break;
    }

    if (matchedRule) {
      if (plainBuf) {
        tokens.push({ kind: "text", text: plainBuf });
        plainBuf = "";
      }
      tokens.push({
        kind: "term",
        text: matchedSlice,
        rule: matchedRule,
      });
      i += matchedSlice.length;
    } else {
      plainBuf += script[i];
      i += 1;
    }
  }

  if (plainBuf) {
    tokens.push({ kind: "text", text: plainBuf });
  }
  return tokens;
}

export function extractSlidePronunciationHits(
  script: string,
  activeRules: PptPronunciationRule[],
): SlidePronunciationHit[] {
  const tokens = tokenizeScriptWithPronunciation(script, activeRules);
  const byId = new Map<string, SlidePronunciationHit>();

  for (const tok of tokens) {
    if (tok.kind !== "term" || !tok.rule) continue;
    const existing = byId.get(tok.rule.id);
    if (existing) {
      existing.count += 1;
      if (!existing.matchedTexts.includes(tok.text)) {
        existing.matchedTexts.push(tok.text);
      }
    } else {
      byId.set(tok.rule.id, {
        rule: tok.rule,
        count: 1,
        matchedTexts: [tok.text],
      });
    }
  }

  return Array.from(byId.values());
}

export function countDeckPronunciationHits(
  slides: PptSlide[],
  activeRules: PptPronunciationRule[],
): { totalOccurrences: number; uniqueTerms: number } {
  let totalOccurrences = 0;
  const uniqueIds = new Set<string>();
  for (const slide of slides) {
    const hits = extractSlidePronunciationHits(slide.script, activeRules);
    for (const h of hits) {
      totalOccurrences += h.count;
      uniqueIds.add(h.rule.id);
    }
  }
  return { totalOccurrences, uniqueTerms: uniqueIds.size };
}

export function formatSlideFileName(index: number): string {
  return `slide-${String(index).padStart(2, "0")}.mp3`;
}

export function formatSlideNumber(index: number): string {
  return String(index).padStart(2, "0");
}

export function rateNumberToPercent(rate: number): string {
  const pct = Math.round((rate - 1) * 100);
  return `${pct >= 0 ? "+" : ""}${pct}%`;
}

export function estimateSlideSeconds(script: string, rate = 1.0): number {
  const trimmed = script.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = (trimmed.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ").match(/[A-Za-z0-9][A-Za-z0-9._/-]*/g) || []).length;
  const baseSecs = cjk / 4.2 + latinWords / 2.5;
  return Math.max(2, Math.round(baseSecs / Math.max(0.5, rate)));
}

export function formatDurationMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function buildSlideFingerprint(
  slide: PptSlide,
  voice: string,
  rateStr: string,
  pitchStr: string,
  activeRules: PptPronunciationRule[],
): string {
  const hits = extractSlidePronunciationHits(slide.script, activeRules);
  const ruleKey = hits
    .map((h) => `${h.rule.pattern}=${h.rule.replacement}`)
    .sort()
    .join(";");
  return `${voice}|${rateStr}|${pitchStr}|${ruleKey}|${slide.script.trim()}`;
}

function formatSrtTimestamp(secs: number): string {
  const clamped = Math.max(0, secs);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function splitIntoSubtitleSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  const raw = normalized
    .split(/(?<=[。！？!?\.])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return raw.length > 0 ? raw : [normalized];
}

/**
 * Generates standard SRT subtitles using the ORIGINAL slide script text (never pronunciation replacements).
 */
export function buildFullDeckSrt(
  slides: Array<{
    slide: PptSlide;
    startSecs: number;
    endSecs: number;
  }>,
): string {
  const lines: string[] = [];
  let cueIndex = 1;

  for (const entry of slides) {
    const sentences = splitIntoSubtitleSentences(entry.slide.script);
    if (sentences.length === 0) continue;
    const span = Math.max(0.5, entry.endSecs - entry.startSecs);
    const weights = sentences.map((s) => Math.max(1, s.length));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let cursor = entry.startSecs;

    sentences.forEach((sentence, idx) => {
      const dur =
        idx === sentences.length - 1
          ? Math.max(0.25, entry.endSecs - cursor)
          : Math.max(0.25, (span * weights[idx]) / totalWeight);
      const end = Math.min(entry.endSecs, cursor + dur);
      lines.push(String(cueIndex));
      lines.push(`${formatSrtTimestamp(cursor)} --> ${formatSrtTimestamp(end)}`);
      lines.push(sentence.replace(/-->/g, "→"));
      lines.push("");
      cueIndex += 1;
      cursor = end;
    });
  }

  return lines.join("\n").trim() + "\n";
}

export function parseSlidesFromMarkdown(raw: string): PptSlide[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const chunks = normalized.includes("\n---\n")
    ? normalized.split(/\n---+\n/).map((c) => c.trim()).filter(Boolean)
    : normalized
        .split(/(?=^#{1,3}\s+)/m)
        .map((c) => c.trim())
        .filter(Boolean);

  return chunks.map((chunk, idx) => {
    const lines = chunk.split("\n");
    let title = `Slide ${formatSlideNumber(idx + 1)}`;
    let bodyLines = lines;
    const headingMatch = lines[0]?.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      title = headingMatch[1].trim();
      bodyLines = lines.slice(1);
    }
    const bulletLines = bodyLines
      .filter((l) => /^\s*[-*•]\s+/.test(l))
      .map((l) => l.replace(/^\s*[-*•]\s+/, "").trim());
    const script = bodyLines
      .map((l) => l.replace(/^\s*[-*•]\s+/, "").trim())
      .filter(Boolean)
      .join(" ");

    return {
      id: `slide-${Date.now()}-${idx + 1}`,
      index: idx + 1,
      title,
      fileName: formatSlideFileName(idx + 1),
      script: script || title,
      visualKind: bulletLines.length >= 2 ? "bullets" : "bullets",
      bullets: bulletLines.length > 0 ? bulletLines.slice(0, 4) : [title],
      pauseBeforeMs: idx === 0 ? 0 : 350,
    };
  });
}

export function encodePptExportProfile(settings: PptDemoSettings): string {
  const payload = {
    rate: settings.rate,
    pause: settings.pauseBetweenSlidesMs,
    techPack: settings.techPackEnabled,
    split: settings.splitExportBySlide,
    disabledBuiltinIds: settings.disabledBuiltinIds,
    customRules: settings.customRules,
  };
  return `ppt-demo:v1:${encodeURIComponent(JSON.stringify(payload))}`;
}

export function parsePptExportProfile(
  profile: string | undefined,
  fallbackVoice: string,
): PptDemoSettings {
  const defaults: PptDemoSettings = {
    voice: fallbackVoice,
    rate: 1.0,
    pauseBetweenSlidesMs: 350,
    techPackEnabled: true,
    splitExportBySlide: true,
    customRules: [],
    disabledBuiltinIds: [],
  };
  if (!profile || !profile.startsWith("ppt-demo:v1:")) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(decodeURIComponent(profile.slice("ppt-demo:v1:".length)));
    return {
      voice: fallbackVoice,
      rate: typeof parsed.rate === "number" ? parsed.rate : 1.0,
      pauseBetweenSlidesMs: typeof parsed.pause === "number" ? parsed.pause : 350,
      techPackEnabled: typeof parsed.techPack === "boolean" ? parsed.techPack : true,
      splitExportBySlide: typeof parsed.split === "boolean" ? parsed.split : true,
      customRules: Array.isArray(parsed.customRules) ? parsed.customRules : [],
      disabledBuiltinIds: Array.isArray(parsed.disabledBuiltinIds)
        ? parsed.disabledBuiltinIds
        : [],
    };
  } catch {
    return defaults;
  }
}

export function slidesToScenarioItems(slides: PptSlide[]): ScenarioItem[] {
  return slides.map((slide, idx) => ({
    id: slide.id,
    roleId: "presenter",
    label: slide.title,
    text: slide.script,
    pauseBeforeMs: slide.pauseBeforeMs,
    voice: slide.voice ?? null,
    rate: slide.rate ?? null,
    metadata: {
      index: idx + 1,
      fileName: slide.fileName || formatSlideFileName(idx + 1),
      visualKind: slide.visualKind,
      diagramNodes: slide.diagramNodes ?? [],
      bullets: slide.bullets ?? [],
      metrics: slide.metrics ?? [],
      imageDataUrl: slide.imageDataUrl ?? "",
    },
  }));
}

export function scenarioItemsToSlides(items: ScenarioItem[]): PptSlide[] {
  return items.map((item, idx) => {
    const meta = item.metadata ?? {};
    const visualKindRaw = meta.visualKind;
    const visualKind: PptSlideVisualKind =
      visualKindRaw === "diagram" ||
      visualKindRaw === "bullets" ||
      visualKindRaw === "metrics" ||
      visualKindRaw === "image"
        ? visualKindRaw
        : "bullets";
    return {
      id: item.id || `slide-${idx + 1}`,
      index: idx + 1,
      title: item.label?.trim() || `Slide ${formatSlideNumber(idx + 1)}`,
      fileName:
        typeof meta.fileName === "string" && meta.fileName.trim()
          ? meta.fileName
          : formatSlideFileName(idx + 1),
      script: item.text ?? "",
      visualKind,
      diagramNodes: Array.isArray(meta.diagramNodes)
        ? (meta.diagramNodes as string[])
        : undefined,
      bullets: Array.isArray(meta.bullets) ? (meta.bullets as string[]) : undefined,
      metrics: Array.isArray(meta.metrics) ? (meta.metrics as PptSlideMetric[]) : undefined,
      imageDataUrl:
        typeof meta.imageDataUrl === "string" && meta.imageDataUrl
          ? meta.imageDataUrl
          : undefined,
      pauseBeforeMs: item.pauseBeforeMs ?? (idx === 0 ? 0 : 350),
      voice: item.voice ?? undefined,
      rate: item.rate ?? undefined,
    };
  });
}

export function buildPptMarkdown(
  title: string,
  slides: PptSlide[],
  defaultVoice: string,
): string {
  const lines: string[] = [`# ${title}`, "", `<!-- voice: ${defaultVoice} -->`, ""];
  slides.forEach((slide, idx) => {
    lines.push(`## ${formatSlideNumber(idx + 1)} · ${slide.title}`);
    if (slide.voice && slide.voice !== defaultVoice) {
      lines.push(`<!-- voice: ${slide.voice} -->`);
    }
    if (slide.pauseBeforeMs > 0 && idx > 0) {
      lines.push(`<!-- pause: ${slide.pauseBeforeMs}ms -->`);
    }
    lines.push(slide.script.trim());
    lines.push("");
  });
  return lines.join("\n").trim() + "\n";
}

export function createStarterPptDemoProject(
  locale: LocaleCode,
  defaultVoice: string,
): ScenarioProject {
  const now = Date.now();
  const isZh = locale === "zh-CN";
  const presenterVoice =
    defaultVoice || (isZh ? "zh-CN-YunxiNeural" : "en-US-AndrewMultilingualNeural");

  const slides: PptSlide[] = isZh
    ? [
        {
          id: "slide-01",
          index: 1,
          title: "架构概览",
          fileName: "slide-01.mp3",
          script:
            "大家好，今天我们来快速预览新一代跨平台桌面客户端的核心架构。前端基于 Vite 与 React 构建，底层由 Tauri 驱动，安装包体积不到六兆。",
          visualKind: "bullets",
          bullets: [
            "Vite + React 极速交互层，冷启动 < 400ms",
            "Tauri 2.0 + Rust 零膨胀原生内核",
            "本地 SQLite 缓存与增量块级合成",
          ],
          pauseBeforeMs: 0,
        },
        {
          id: "slide-02",
          index: 2,
          title: "部署与集群更新",
          fileName: "slide-02.mp3",
          script:
            "在本页演示中，客户端基于 Tauri 2.0 与 Rust 核心构建，请求经由 Nginx 网关分发后，通过 kubectl 完成集群滚动部署。",
          visualKind: "diagram",
          diagramNodes: ["Tauri 2.0 + Rust Core", "Nginx", "Kubernetes"],
          pauseBeforeMs: 350,
        },
        {
          id: "slide-03",
          index: 3,
          title: "性能基准对比",
          fileName: "slide-03.mp3",
          script:
            "在压测环境中，我们将本地 SQLite 缓存与 Redis 热点层结合，并通过 gRPC 内部通道传输音频分片，首字延迟降低了百分之六十二。",
          visualKind: "metrics",
          metrics: [
            { label: "首字延迟 (TTFB)", value: "140 ms", delta: "-62%" },
            { label: "缓存命中率", value: "96.4%", delta: "SQLite + Redis" },
            { label: "安装包体积", value: "5.3 MB", delta: "-91% vs Electron" },
          ],
          pauseBeforeMs: 350,
        },
        {
          id: "slide-04",
          index: 4,
          title: "总结与路线图",
          fileName: "slide-04.mp3",
          script:
            "下一阶段我们将接入全自动 CI/CD 发布流水线，并开放 Wasm 浏览器离线预览能力。欢迎下载体验，感谢观看。",
          visualKind: "bullets",
          bullets: [
            "Q1：全平台 CI/CD 签名发布与自动更新",
            "Q2：Wasm 浏览器端零安装试听预览",
            "Q3：开放插件生态与多引擎术语词典同步",
          ],
          pauseBeforeMs: 350,
        },
      ]
    : [
        {
          id: "slide-01",
          index: 1,
          title: "Architecture Overview",
          fileName: "slide-01.mp3",
          script:
            "Welcome everyone. Today we will walk through our cross-platform desktop architecture powered by Vite on the frontend and Tauri with Rust underneath, keeping the binary under six megabytes.",
          visualKind: "bullets",
          bullets: [
            "Vite + React UI with sub-400ms cold start",
            "Tauri 2.0 + Rust zero-bloat native runtime",
            "Local SQLite cache with incremental synthesis",
          ],
          pauseBeforeMs: 0,
        },
        {
          id: "slide-02",
          index: 2,
          title: "Deployment & Cluster Rollout",
          fileName: "slide-02.mp3",
          script:
            "In this walkthrough, the desktop client is built on Tauri 2.0 and Rust Core. Traffic routes through an Nginx gateway before kubectl orchestrates zero-downtime rolling updates.",
          visualKind: "diagram",
          diagramNodes: ["Tauri 2.0 + Rust Core", "Nginx", "Kubernetes"],
          pauseBeforeMs: 350,
        },
        {
          id: "slide-03",
          index: 3,
          title: "Performance Benchmarks",
          fileName: "slide-03.mp3",
          script:
            "Under production load, pairing local SQLite caching with a Redis edge tier and gRPC streaming reduced time-to-first-audio by sixty-two percent.",
          visualKind: "metrics",
          metrics: [
            { label: "Time to First Audio", value: "140 ms", delta: "-62%" },
            { label: "Cache Hit Ratio", value: "96.4%", delta: "SQLite + Redis" },
            { label: "Installer Size", value: "5.3 MB", delta: "-91% vs Electron" },
          ],
          pauseBeforeMs: 350,
        },
        {
          id: "slide-04",
          index: 4,
          title: "Summary & Roadmap",
          fileName: "slide-04.mp3",
          script:
            "Next quarter we are shipping automated CI/CD release pipelines alongside Wasm browser previews. Thanks for watching, and try the live demo today.",
          visualKind: "bullets",
          bullets: [
            "Q1: Automated CI/CD signed builds & updater",
            "Q2: Wasm browser preview with zero install",
            "Q3: Shared pronunciation packs across teams",
          ],
          pauseBeforeMs: 350,
        },
      ];

  const settings: PptDemoSettings = {
    voice: presenterVoice,
    rate: 1.0,
    pauseBetweenSlidesMs: 350,
    techPackEnabled: true,
    splitExportBySlide: true,
    customRules: [],
    disabledBuiltinIds: [],
  };

  return {
    id: `ppt-demo-${now}`,
    kind: "ppt-demo",
    title: isZh ? "PPT 与 Demo 配音 · 产品架构发布课件" : "PPT & Demo Voiceover · Architecture Deck",
    createdAtMs: now,
    updatedAtMs: now,
    voiceCast: [
      {
        id: "presenter",
        name: isZh ? "主讲人" : "Presenter",
        voice: presenterVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#3b82f6",
      },
    ],
    items: slidesToScenarioItems(slides),
    rules: {
      autoDialogueVoices: false,
      pronunciationPack: "tech-programming-v1",
    },
    exportProfile: encodePptExportProfile(settings),
  };
}
