import type { LocaleCode } from "../i18n/locales";
import type { ScenarioItem, ScenarioProject } from "./scenariosBridge";

export type AudiobookSegmentRole = "narrator" | "dialogue";

export interface AudiobookSegment {
  id: string;
  role: AudiobookSegmentRole;
  text: string;
  voiceOverride?: string;
}

export interface AudiobookChapter {
  id: string;
  title: string;
  rawText: string;
  sourceTag?: string;
}

export interface AudiobookSettings {
  autoSplitChapters: boolean;
  autoDialogueVoice: boolean;
  narratorRate: number; // e.g. 0.85 - 1.35
  dialogueRate: number; // e.g. 0.85 - 1.35
  paragraphPauseMs: number; // e.g. 400
  sleepTimerDefaultMins: number; // 0 | 15 | 30 | 60
  author: string;
  bookSubtitle: string;
  sourceBadge: string;
}

export const DEFAULT_AUDIOBOOK_SETTINGS: AudiobookSettings = {
  autoSplitChapters: true,
  autoDialogueVoice: true,
  narratorRate: 1.0,
  dialogueRate: 1.0,
  paragraphPauseMs: 420,
  sleepTimerDefaultMins: 30,
  author: "VoxFoundry",
  bookSubtitle: "完结小说",
  sourceBadge: "TXT 导入",
};

export function rateNumberToPercent(rate: number): string {
  const pct = Math.round((rate - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

export function countReadableUnits(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = trimmed
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + latinWords;
}

export function estimateChapterSeconds(text: string, rate = 1.0): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = trimmed
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  const base = cjk / 3.9 + latinWords / 2.6;
  return Math.max(2, Math.round((base / Math.max(0.5, rate)) * 10) / 10);
}

export function formatDurationMmSs(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "00:00";
  const total = Math.floor(secs);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatWordCountCompact(count: number, locale: LocaleCode): string {
  if (locale === "zh-CN") {
    if (count >= 10000) {
      return `${(count / 10000).toFixed(1)} 万字`;
    }
    return `${count.toLocaleString()} 字`;
  }
  if (locale === "ja") {
    return `${count.toLocaleString()} 文字`;
  }
  if (locale === "ko") {
    return `${count.toLocaleString()} 자`;
  }
  return `${count.toLocaleString()} words`;
}

const CHAPTER_HEADING_RE =
  /^(?:#{1,3}\s+(.+)|((?:第[零一二三四五六七八九十百千万两0-9]+[章回节卷集部]|序章|楔子|引子|尾声|终章|番外(?:\s*[一二三四五六七八九十0-9]*)?)(?:[\s：:.、—-].*)?)|((?:Chapter|CHAPTER|Part|PART|Prologue|PROLOGUE|Epilogue|EPILOGUE)\b.*))$/;

/**
 * Splits raw novel / long-form text into ordered chapters by `第X章` / `Chapter X` / `# Heading`.
 */
export function splitTextIntoChapters(
  rawText: string,
  autoSplit: boolean,
  fallbackTitle = "Chapter 1",
): AudiobookChapter[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  if (!autoSplit) {
    return [
      {
        id: `ch-${Date.now()}-1`,
        title: fallbackTitle,
        rawText: normalized,
      },
    ];
  }

  const lines = normalized.split("\n");
  const chapters: AudiobookChapter[] = [];
  let currentTitle: string | null = null;
  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (!body && !currentTitle) return;
    if (!body && chapters.length === 0) return;
    const idx = chapters.length + 1;
    chapters.push({
      id: `ch-${Date.now()}-${idx}`,
      title: (currentTitle || `${fallbackTitle} ${idx}`).trim(),
      rawText: body,
    });
    buffer = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const match = trimmed.length > 0 && trimmed.length <= 72 ? trimmed.match(CHAPTER_HEADING_RE) : null;
    if (match) {
      if (buffer.some((l) => l.trim().length > 0)) {
        flush();
      } else if (currentTitle && chapters.length === 0) {
        // Ignore empty preface heading before the real first chapter
      }
      currentTitle = (match[1] || match[2] || match[3] || trimmed).trim();
    } else {
      buffer.push(rawLine);
    }
  }
  flush();

  if (chapters.length === 0) {
    return [
      {
        id: `ch-${Date.now()}-1`,
        title: fallbackTitle,
        rawText: normalized,
      },
    ];
  }

  return chapters;
}

const QUOTE_SPLIT_RE = /(“[^”\n]{2,}”|「[^」\n]{2,}」|『[^』\n]{2,}』|"[^"\n]{2,}")/g;

/**
 * Splits a chapter's raw text into pure-reading cards, separating narrator prose from quoted dialogue.
 */
export function splitChapterTextToSegments(
  chapterId: string,
  rawText: string,
  autoDialogueVoice: boolean,
): AudiobookSegment[] {
  const paragraphs = rawText
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const segments: AudiobookSegment[] = [];
  let seq = 1;

  for (const para of paragraphs) {
    if (!autoDialogueVoice) {
      segments.push({
        id: `${chapterId}-seg-${seq++}`,
        role: "narrator",
        text: para,
      });
      continue;
    }

    // Whole paragraph is a single quoted dialogue line
    const fullQuoteMatch = para.match(
      /^(?:“[^”]+”|「[^」]+」|『[^』]+』|"[^"]+")$/,
    );
    if (fullQuoteMatch) {
      segments.push({
        id: `${chapterId}-seg-${seq++}`,
        role: "dialogue",
        text: para,
      });
      continue;
    }

    // Mixed narration + quoted dialogue inside one paragraph
    QUOTE_SPLIT_RE.lastIndex = 0;
    let lastIndex = 0;
    let matchedAny = false;
    let m: RegExpExecArray | null;
    while ((m = QUOTE_SPLIT_RE.exec(para)) !== null) {
      matchedAny = true;
      const before = para.slice(lastIndex, m.index).trim();
      if (before) {
        segments.push({
          id: `${chapterId}-seg-${seq++}`,
          role: "narrator",
          text: before,
        });
      }
      const quoted = m[0].trim();
      if (quoted) {
        segments.push({
          id: `${chapterId}-seg-${seq++}`,
          role: "dialogue",
          text: quoted,
        });
      }
      lastIndex = m.index + m[0].length;
    }

    if (!matchedAny) {
      segments.push({
        id: `${chapterId}-seg-${seq++}`,
        role: "narrator",
        text: para,
      });
    } else {
      const after = para.slice(lastIndex).trim();
      if (after) {
        segments.push({
          id: `${chapterId}-seg-${seq++}`,
          role: "narrator",
          text: after,
        });
      }
    }
  }

  return segments;
}

export function parseAudiobookExportProfile(
  profile: string | undefined,
  autoDialogueFallback = true,
): AudiobookSettings {
  if (!profile || !profile.startsWith("audiobook:")) {
    return {
      ...DEFAULT_AUDIOBOOK_SETTINGS,
      autoDialogueVoice: autoDialogueFallback,
    };
  }
  const parts = profile.split(":");
  const autoSplitChapters = parts[1] !== "single";
  const autoDialogueVoice = parts[2] !== "narrator";
  const narratorRate = Math.max(0.7, Math.min(1.5, Number(parts[3]) || 1.0));
  const dialogueRate = Math.max(0.7, Math.min(1.5, Number(parts[4]) || 1.0));
  const paragraphPauseMs = Math.max(100, Math.min(1500, Number(parts[5]) || 420));
  const sleepTimerDefaultMins = Number(parts[6]) || 30;
  const author = decodeURIComponent(parts[7] || "VoxFoundry");
  const bookSubtitle = decodeURIComponent(parts[8] || "完结小说");
  const sourceBadge = decodeURIComponent(parts.slice(9).join(":") || "TXT 导入");

  return {
    autoSplitChapters,
    autoDialogueVoice,
    narratorRate,
    dialogueRate,
    paragraphPauseMs,
    sleepTimerDefaultMins,
    author,
    bookSubtitle,
    sourceBadge,
  };
}

export function encodeAudiobookExportProfile(settings: AudiobookSettings): string {
  return [
    "audiobook",
    settings.autoSplitChapters ? "split" : "single",
    settings.autoDialogueVoice ? "dialogue" : "narrator",
    settings.narratorRate.toFixed(2),
    settings.dialogueRate.toFixed(2),
    String(Math.round(settings.paragraphPauseMs)),
    String(Math.round(settings.sleepTimerDefaultMins)),
    encodeURIComponent(settings.author.trim() || "VoxFoundry"),
    encodeURIComponent(settings.bookSubtitle.trim() || "Novel"),
    encodeURIComponent(settings.sourceBadge.trim() || "TXT"),
  ].join(":");
}

export function scenarioItemsToChapters(items: ScenarioItem[]): AudiobookChapter[] {
  return items.map((item, idx) => ({
    id: item.id || `ch-${idx + 1}`,
    title: item.label?.trim() || `Chapter ${idx + 1}`,
    rawText: item.text || "",
    sourceTag:
      typeof item.metadata?.sourceTag === "string" ? item.metadata.sourceTag : undefined,
  }));
}

export function chaptersToScenarioItems(
  chapters: AudiobookChapter[],
  narratorVoice: string,
  settings: AudiobookSettings,
): ScenarioItem[] {
  return chapters.map((ch, idx) => ({
    id: ch.id,
    roleId: "narrator",
    label: ch.title,
    text: ch.rawText,
    pauseBeforeMs: idx === 0 ? 0 : settings.paragraphPauseMs,
    voice: narratorVoice,
    rate: rateNumberToPercent(settings.narratorRate),
    pitch: "+0Hz",
    metadata: {
      chapterIndex: idx + 1,
      ...(ch.sourceTag ? { sourceTag: ch.sourceTag } : {}),
    },
  }));
}

export function buildAudiobookMarkdown(
  title: string,
  chapters: AudiobookChapter[],
  narratorVoice: string,
  dialogueVoice: string,
  settings: AudiobookSettings,
): string {
  const lines: string[] = [`# ${title}`, ""];
  for (const ch of chapters) {
    lines.push(`## ${ch.title}`, "");
    const segments = splitChapterTextToSegments(ch.id, ch.rawText, settings.autoDialogueVoice);
    for (const seg of segments) {
      const voice = seg.voiceOverride || (seg.role === "dialogue" ? dialogueVoice : narratorVoice);
      lines.push(`<!-- voice: ${voice} -->`);
      lines.push(seg.text);
      lines.push("");
    }
  }
  return lines.join("\n").trim();
}

export function pickDefaultAudiobookVoices(
  locale: LocaleCode,
  fallbackVoice: string,
): { narratorVoice: string; dialogueVoice: string } {
  if (locale === "zh-CN") {
    return {
      narratorVoice: "zh-CN-YunjianNeural",
      dialogueVoice: "zh-CN-XiaoyiNeural",
    };
  }
  if (locale === "ja") {
    return {
      narratorVoice: "ja-JP-KeitaNeural",
      dialogueVoice: "ja-JP-NanamiNeural",
    };
  }
  if (locale === "ko") {
    return {
      narratorVoice: "ko-KR-InJoonNeural",
      dialogueVoice: "ko-KR-SunHiNeural",
    };
  }
  if (locale === "es") {
    return {
      narratorVoice: "es-ES-AlvaroNeural",
      dialogueVoice: "es-ES-ElviraNeural",
    };
  }
  if (locale === "fr") {
    return {
      narratorVoice: "fr-FR-HenriNeural",
      dialogueVoice: "fr-FR-DeniseNeural",
    };
  }
  return {
    narratorVoice: fallbackVoice || "en-US-AndrewMultilingualNeural",
    dialogueVoice: "en-US-AvaMultilingualNeural",
  };
}

export function createStarterAudiobookProject(
  locale: LocaleCode,
  fallbackVoice: string,
): ScenarioProject {
  const now = Date.now();
  const isZh = locale === "zh-CN";
  const isJa = locale === "ja";
  const isKo = locale === "ko";
  const isEs = locale === "es";
  const isFr = locale === "fr";
  const { narratorVoice, dialogueVoice } = pickDefaultAudiobookVoices(locale, fallbackVoice);

  const title = isZh
    ? "雾港旧钟表店"
    : isJa
      ? "霧港の古い時計店"
      : isKo
        ? "안개 항구의 오래된 시계방"
        : isEs
          ? "La Vieja Relojería de Puerto Niebla"
          : isFr
            ? "La Vieille Horlogerie de Port-Brume"
            : "The Old Clockshop of Mist Harbor";

  const settings: AudiobookSettings = {
    ...DEFAULT_AUDIOBOOK_SETTINGS,
    author: isZh ? "林雾" : "VoxFoundry Originals",
    bookSubtitle: isZh
      ? "悬疑短篇 · 完结示例"
      : isJa
        ? "短編ミステリー"
        : isKo
          ? "미스터리 단편"
          : isEs
            ? "Novela corta"
            : isFr
              ? "Nouvelle"
              : "Mystery Short Novel",
    sourceBadge: isZh ? "TXT 导入" : "TXT Import",
  };

  const chapters: AudiobookChapter[] = isZh
    ? [
        {
          id: "ch-1",
          title: "第一章 雨夜来客",
          rawText: [
            "深夜的雾气从港口漫上来，穿过青石板路，轻柔地叩击着临街的老店橱窗。店里的挂钟滴答作响，像是一位疲惫的老人在低声自语。",
            "“这么晚了，这里还能修二十年前的怀表吗？”",
            "老人推了推鼻梁上的单片眼镜，缓缓抬起头，浑浊的目光落在青年湿透的衣角上。柜台上，一盏昏黄的煤油灯微微跳动。",
            "“二十年前？那得看它是哪座钟楼走出的指针了。”",
          ].join("\n\n"),
        },
        {
          id: "ch-2",
          title: "第二章 旧钟表店",
          rawText: [
            "青年从风衣内袋取出一只铜壳怀表，表盖内侧刻着一行被海盐侵蚀的细小数字。当他把怀表放到绒布垫上时，屋里所有的座钟似乎同时慢了一拍。",
            "“它每周三凌晨两点零七分都会自己停下，可表芯里明明没有发条。”",
            "老人用镊子轻轻撬开后盖，齿轮缝隙里卡着半张泛黄的船票。煤油灯火苗晃了晃，映出他骤然收紧的眉头。",
            "“这不是普通的表，这是雾港老灯塔的潮汐钥匙。”",
          ].join("\n\n"),
        },
        {
          id: "ch-3",
          title: "第三章 密码本",
          rawText: [
            "钟表店后屋的木梯吱呀作响，老人从最上层的铁盒里捧出一本包着蓝布的旧账簿。纸页间夹着三枚黄铜钥匙，每一枚都标着不同的航道编号。",
            "“二十年前失踪的那艘邮轮，最后一次发回电报的坐标，就藏在这些刻痕里。”",
            "青年接过账簿，指尖触到微凉的墨迹。窗外雾笛声远远传来，像是海面深处传来的回响。",
            "“天亮之前，我们得赶在退潮前去一趟北码头。”",
          ].join("\n\n"),
        },
      ]
    : [
        {
          id: "ch-1",
          title: "Chapter 1 · The Midnight Visitor",
          rawText: [
            "Sea fog rolled up from the harbor across the wet cobblestones, tapping softly against the shopfront glass. Inside, dozens of pendulum clocks ticked in hushed chorus.",
            "\"It's late—can you still repair a pocket watch made twenty years ago?\"",
            "The watchmaker adjusted his monocle and looked up at the soaked coat of the young stranger. On the counter, a warm brass lamp flickered gently.",
            "\"Twenty years ago? That depends on which bell tower forged its hands.\"",
          ].join("\n\n"),
        },
        {
          id: "ch-2",
          title: "Chapter 2 · The Brass Compass",
          rawText: [
            "The visitor placed a salt-worn copper pocket watch onto the velvet mat. The moment the lid clicked open, every wall clock in the room seemed to hesitate for half a beat.",
            "\"It stops at 2:07 every Wednesday morning, even though the mainspring is completely missing.\"",
            "With steady tweezers, the old man lifted the inner plate and revealed half a yellowed ferry ticket wedged beside the balance wheel.",
            "\"This is no ordinary timepiece. It is the tide key to Mist Harbor Lighthouse.\"",
          ].join("\n\n"),
        },
        {
          id: "ch-3",
          title: "Chapter 3 · The Cipher Ledger",
          rawText: [
            "Up the creaking stairs behind the counter, the watchmaker opened a rusted tin box and retrieved a cloth-bound ledger. Three numbered brass keys lay pressed between the faded pages.",
            "\"The coordinates from the vanished mail steamer's final broadcast are hidden in these notch marks.\"",
            "Outside, a distant foghorn echoed across the dark water as rain began to clear.",
            "\"Before dawn breaks, we need to reach the North Pier before low tide.\"",
          ].join("\n\n"),
        },
      ];

  return {
    id: `audiobook-${now}`,
    kind: "audiobook",
    title,
    createdAtMs: now,
    updatedAtMs: now,
    voiceCast: [
      {
        id: "narrator",
        name: isZh ? "旁白" : "Narrator",
        voice: narratorVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#14b8a6",
      },
      {
        id: "dialogue",
        name: isZh ? "引号对话" : "Dialogue",
        voice: dialogueVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#f59e0b",
      },
    ],
    items: chaptersToScenarioItems(chapters, narratorVoice, settings),
    rules: {
      silenceTrimMs: null,
      shadowingGapMultiplier: null,
      targetLufs: -16,
      autoDialogueVoices: true,
      pronunciationPack: null,
    },
    exportProfile: encodeAudiobookExportProfile(settings),
  };
}

export interface OfflineAudiobookChapterPayload {
  id: string;
  index: number;
  title: string;
  durationSecs: number;
  wordCount: number;
  audioBase64: string;
  segments: Array<{
    role: AudiobookSegmentRole;
    text: string;
  }>;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a zero-CDN, single-file offline HTML audiobook player tailored for Android / iOS / Desktop:
 * - Automatic breakpoint resume via localStorage (chapter + timestamp + speed)
 * - Sleep timer (Off / 15m / 30m / 60m / End of Chapter)
 * - Chapter queue with completion checkmarks & readable narrator/dialogue text
 */
export function buildOfflineAudiobookHtml(params: {
  bookTitle: string;
  author: string;
  subtitle: string;
  locale: LocaleCode;
  defaultSleepMins: number;
  chapters: OfflineAudiobookChapterPayload[];
}): string {
  const isZh = params.locale === "zh-CN";
  const storageKey = `voxfoundry_audiobook_resume_${encodeURIComponent(params.bookTitle).slice(0, 48)}`;
  const payloadJson = JSON.stringify({
    bookTitle: params.bookTitle,
    author: params.author,
    subtitle: params.subtitle,
    storageKey,
    defaultSleepMins: params.defaultSleepMins,
    isZh,
    chapters: params.chapters,
  }).replace(/<\//g, "<\\/");

  return `<!DOCTYPE html>
<html lang="${isZh ? "zh-CN" : "en"}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${escapeHtml(params.bookTitle)} · VoxFoundry Audiobook</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0f1217;
      --panel: #171c24;
      --card: #1d232e;
      --border: #2a3241;
      --text: #eef2f7;
      --muted: #93a1b5;
      --teal: #14b8a6;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif;
      background: var(--bg);
      color: var(--text);
      padding-bottom: 136px;
    }
    .wrap { max-width: 760px; margin: 0 auto; padding: 16px; }
    .hero {
      display: flex; gap: 14px; align-items: center;
      background: linear-gradient(135deg, #171e29, #131820);
      border: 1px solid var(--border); border-radius: 18px; padding: 16px;
    }
    .cover {
      width: 68px; height: 88px; border-radius: 12px; flex-shrink: 0;
      background: linear-gradient(160deg, #115e59, #1e293b 65%, #78350f);
      border: 1px solid rgba(255,255,255,0.14);
      display: flex; align-items: center; justify-content: center; text-align: center;
      padding: 6px; font-weight: 700; font-size: 12px; line-height: 1.3; color: #f8fafc;
    }
    .hero h1 { margin: 0; font-size: 18px; }
    .hero p { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
    .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .badge {
      font-size: 11px; padding: 2px 8px; border-radius: 999px;
      border: 1px solid var(--border); background: rgba(255,255,255,0.04); color: var(--muted);
    }
    .resume-banner {
      display: none; margin-top: 12px; padding: 10px 14px; border-radius: 12px;
      background: rgba(20, 184, 166, 0.12); border: 1px solid rgba(20, 184, 166, 0.35);
      align-items: center; justify-content: space-between; gap: 10px; font-size: 13px;
    }
    .resume-banner.show { display: flex; }
    .btn {
      border: 1px solid var(--border); background: var(--card); color: var(--text);
      border-radius: 10px; padding: 7px 12px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .btn-primary {
      background: linear-gradient(90deg, #14b8a6, #f59e0b); color: #0b1015; border: none;
    }
    .toolbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 8px; margin-top: 14px;
    }
    .sleep-pills { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill {
      border: 1px solid var(--border); background: var(--panel); color: var(--muted);
      border-radius: 999px; padding: 5px 10px; font-size: 11px; cursor: pointer;
    }
    .pill.active {
      border-color: var(--teal); color: #5eead4; background: rgba(20,184,166,0.14);
    }
    .section-title {
      margin: 18px 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.04em;
      color: var(--muted); text-transform: uppercase;
    }
    .chapters { display: grid; gap: 8px; }
    .ch-item {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 11px 13px; border-radius: 12px; border: 1px solid var(--border);
      background: var(--panel); cursor: pointer; text-align: left; color: var(--text);
    }
    .ch-item.active {
      border-color: var(--teal); background: rgba(20,184,166,0.1);
    }
    .ch-meta { font-size: 11px; color: var(--muted); margin-top: 2px; }
    .segments { display: grid; gap: 10px; margin-top: 10px; }
    .seg {
      border-radius: 12px; padding: 12px 14px; line-height: 1.75; font-size: 15px;
      border: 1px solid var(--border); background: var(--panel);
      border-left: 3px solid var(--teal);
    }
    .seg.dialogue {
      border-left-color: var(--amber);
      background: linear-gradient(90deg, rgba(245,158,11,0.09), var(--panel) 60%);
    }
    .seg-tag {
      display: inline-block; font-size: 10px; font-weight: 700; padding: 2px 7px;
      border-radius: 999px; margin-bottom: 6px;
      background: rgba(20,184,166,0.15); color: #5eead4;
    }
    .seg.dialogue .seg-tag {
      background: rgba(245,158,11,0.18); color: #fcd34d;
    }
    .player {
      position: fixed; left: 0; right: 0; bottom: 0;
      background: rgba(17, 21, 28, 0.96); backdrop-filter: blur(12px);
      border-top: 1px solid var(--border);
      padding: 10px 14px calc(10px + env(safe-area-inset-bottom));
    }
    .player-inner { max-width: 760px; margin: 0 auto; }
    .player-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; }
    .scrubber { width: 100%; accent-color: var(--teal); margin: 8px 0; }
    .controls { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .controls-center { display: flex; align-items: center; gap: 8px; }
    .sleep-status { font-size: 11px; color: #fcd34d; font-family: ui-monospace, monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div class="cover" id="coverBox"></div>
      <div style="min-width:0;flex:1">
        <h1 id="bookTitle"></h1>
        <p id="bookMeta"></p>
        <div class="badges">
          <span class="badge">${isZh ? "100% 离线播放" : "100% Offline"}</span>
          <span class="badge">${isZh ? "自动断点续播" : "Auto Resume"}</span>
          <span class="badge">${isZh ? "定时停止" : "Sleep Timer"}</span>
        </div>
      </div>
    </div>

    <div class="resume-banner" id="resumeBanner">
      <span id="resumeText"></span>
      <button class="btn btn-primary" id="resumeBtn">${isZh ? "继续收听" : "Resume"}</button>
    </div>

    <div class="toolbar">
      <div class="sleep-pills" id="sleepPills"></div>
      <span class="sleep-status" id="sleepStatus"></span>
    </div>

    <div class="section-title">${isZh ? "章节目录" : "Chapters"}</div>
    <div class="chapters" id="chapterList"></div>

    <div class="section-title" id="readingHeader"></div>
    <div class="segments" id="segmentList"></div>
  </div>

  <div class="player">
    <div class="player-inner">
      <div class="player-top">
        <strong id="nowPlaying" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></strong>
        <span id="timeLabel" style="font-family:ui-monospace,monospace;color:var(--muted);flex-shrink:0;">00:00 / 00:00</span>
      </div>
      <input type="range" min="0" max="100" value="0" step="0.1" class="scrubber" id="scrubber" />
      <div class="controls">
        <button class="btn" id="speedBtn">1.0x</button>
        <div class="controls-center">
          <button class="btn" id="prevChBtn">${isZh ? "上一章" : "Prev"}</button>
          <button class="btn" id="back15Btn">-15s</button>
          <button class="btn btn-primary" id="playBtn">▶</button>
          <button class="btn" id="fwd15Btn">+15s</button>
          <button class="btn" id="nextChBtn">${isZh ? "下一章" : "Next"}</button>
        </div>
        <span style="font-size:11px;color:var(--muted);">VoxFoundry</span>
      </div>
    </div>
  </div>

  <audio id="audioEl" preload="metadata"></audio>
  <script>
    const DATA = ${payloadJson};
    const audio = document.getElementById("audioEl");
    const speeds = [0.75, 1.0, 1.25, 1.5, 2.0];
    let speedIdx = 1;
    let currentIdx = 0;
    let sleepMode = "off"; // "off" | "chapter" | number(seconds left)
    let sleepSecondsLeft = 0;
    let sleepInterval = null;
    let completedSet = new Set();

    function fmt(s) {
      if (!isFinite(s) || s < 0) return "00:00";
      const t = Math.floor(s);
      const m = Math.floor(t / 60);
      const r = t % 60;
      return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
    }

    function saveProgress() {
      try {
        localStorage.setItem(DATA.storageKey, JSON.stringify({
          chapterIdx: currentIdx,
          time: audio.currentTime || 0,
          speedIdx,
          completed: Array.from(completedSet),
          updatedAt: Date.now()
        }));
      } catch (_) {}
    }

    function loadProgress() {
      try {
        const raw = localStorage.getItem(DATA.storageKey);
        return raw ? JSON.parse(raw) : null;
      } catch (_) { return null; }
    }

    function renderSleepPills() {
      const opts = [
        { id: "off", label: DATA.isZh ? "定时：关闭" : "Timer: Off" },
        { id: "15", label: DATA.isZh ? "15 分钟" : "15m" },
        { id: "30", label: DATA.isZh ? "30 分钟" : "30m" },
        { id: "60", label: DATA.isZh ? "60 分钟" : "60m" },
        { id: "chapter", label: DATA.isZh ? "播完本章" : "End of Ch." }
      ];
      const box = document.getElementById("sleepPills");
      box.innerHTML = "";
      opts.forEach((o) => {
        const b = document.createElement("button");
        b.className = "pill" + (String(sleepMode) === o.id ? " active" : "");
        b.textContent = o.label;
        b.onclick = () => setSleepTimer(o.id);
        box.appendChild(b);
      });
    }

    function updateSleepLabel() {
      const el = document.getElementById("sleepStatus");
      if (sleepMode === "off") { el.textContent = ""; return; }
      if (sleepMode === "chapter") {
        el.textContent = DATA.isZh ? "🌙 本章结束后自动停止" : "🌙 Stops after chapter";
        return;
      }
      el.textContent = (DATA.isZh ? "🌙 剩余 " : "🌙 ") + fmt(sleepSecondsLeft);
    }

    function setSleepTimer(mode) {
      if (sleepInterval) { clearInterval(sleepInterval); sleepInterval = null; }
      sleepMode = mode;
      if (mode === "off" || mode === "chapter") {
        sleepSecondsLeft = 0;
      } else {
        sleepSecondsLeft = Number(mode) * 60;
        sleepInterval = setInterval(() => {
          if (!audio.paused) {
            sleepSecondsLeft = Math.max(0, sleepSecondsLeft - 1);
            updateSleepLabel();
            if (sleepSecondsLeft <= 0) {
              audio.pause();
              setSleepTimer("off");
            }
          }
        }, 1000);
      }
      renderSleepPills();
      updateSleepLabel();
    }

    function renderChapters() {
      const list = document.getElementById("chapterList");
      list.innerHTML = "";
      DATA.chapters.forEach((ch, idx) => {
        const btn = document.createElement("button");
        btn.className = "ch-item" + (idx === currentIdx ? " active" : "");
        const doneMark = completedSet.has(idx) ? (DATA.isZh ? " · ✓ 已听完" : " · ✓ Done") : "";
        btn.innerHTML =
          '<div><div style="font-weight:600;font-size:14px;">' +
          String(idx + 1).padStart(2, "0") + " · " + ch.title +
          '</div><div class="ch-meta">' + fmt(ch.durationSecs) + doneMark + '</div></div>' +
          '<span style="font-size:12px;color:var(--teal);">' + (idx === currentIdx ? "●" : "▶") + '</span>';
        btn.onclick = () => selectChapter(idx, true, 0);
        list.appendChild(btn);
      });
    }

    function renderSegments(ch) {
      document.getElementById("readingHeader").textContent =
        (DATA.isZh ? "正文同步阅读 · " : "Reading View · ") + ch.title;
      const list = document.getElementById("segmentList");
      list.innerHTML = "";
      ch.segments.forEach((seg) => {
        const div = document.createElement("div");
        div.className = "seg" + (seg.role === "dialogue" ? " dialogue" : "");
        const tag = document.createElement("div");
        tag.className = "seg-tag";
        tag.textContent = seg.role === "dialogue"
          ? (DATA.isZh ? "引号对话" : "Dialogue")
          : (DATA.isZh ? "旁白" : "Narrator");
        const body = document.createElement("div");
        body.textContent = seg.text;
        div.appendChild(tag);
        div.appendChild(body);
        list.appendChild(div);
      });
    }

    function selectChapter(idx, autoPlay, seekSecs) {
      if (idx < 0 || idx >= DATA.chapters.length) return;
      currentIdx = idx;
      const ch = DATA.chapters[idx];
      audio.src = "data:audio/mpeg;base64," + ch.audioBase64;
      audio.playbackRate = speeds[speedIdx];
      document.getElementById("nowPlaying").textContent =
        String(idx + 1).padStart(2, "0") + " · " + ch.title;
      renderChapters();
      renderSegments(ch);
      audio.onloadedmetadata = () => {
        if (seekSecs && seekSecs > 0 && seekSecs < audio.duration) {
          audio.currentTime = seekSecs;
        }
        if (autoPlay) audio.play().catch(() => {});
      };
      if (autoPlay) audio.play().catch(() => {});
      saveProgress();
    }

    document.getElementById("coverBox").textContent = DATA.bookTitle;
    document.getElementById("bookTitle").textContent = DATA.bookTitle;
    document.getElementById("bookMeta").textContent =
      (DATA.author ? DATA.author + " · " : "") + DATA.chapters.length + (DATA.isZh ? " 章节 · " : " Chapters · ") + DATA.subtitle;

    document.getElementById("playBtn").onclick = () => {
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    };
    document.getElementById("prevChBtn").onclick = () => selectChapter(currentIdx - 1, true, 0);
    document.getElementById("nextChBtn").onclick = () => selectChapter(currentIdx + 1, true, 0);
    document.getElementById("back15Btn").onclick = () => { audio.currentTime = Math.max(0, audio.currentTime - 15); };
    document.getElementById("fwd15Btn").onclick = () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 15); };
    document.getElementById("speedBtn").onclick = () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      audio.playbackRate = speeds[speedIdx];
      document.getElementById("speedBtn").textContent = speeds[speedIdx].toFixed(2).replace(/\\.00$/, ".0") + "x";
      saveProgress();
    };

    const scrubber = document.getElementById("scrubber");
    scrubber.oninput = () => {
      if (audio.duration) audio.currentTime = (Number(scrubber.value) / 100) * audio.duration;
    };

    audio.ontimeupdate = () => {
      const dur = audio.duration || DATA.chapters[currentIdx]?.durationSecs || 0;
      document.getElementById("timeLabel").textContent = fmt(audio.currentTime) + " / " + fmt(dur);
      if (dur > 0) scrubber.value = String((audio.currentTime / dur) * 100);
      if (Math.floor(audio.currentTime) % 3 === 0) saveProgress();
    };
    audio.onplay = () => { document.getElementById("playBtn").textContent = "❚❚"; };
    audio.onpause = () => { document.getElementById("playBtn").textContent = "▶"; saveProgress(); };
    audio.onended = () => {
      completedSet.add(currentIdx);
      renderChapters();
      if (sleepMode === "chapter") {
        setSleepTimer("off");
        saveProgress();
        return;
      }
      if (currentIdx + 1 < DATA.chapters.length) {
        selectChapter(currentIdx + 1, true, 0);
      } else {
        saveProgress();
      }
    };

    renderSleepPills();
    const saved = loadProgress();
    if (saved && Array.isArray(saved.completed)) {
      completedSet = new Set(saved.completed);
    }
    if (saved && typeof saved.speedIdx === "number" && speeds[saved.speedIdx]) {
      speedIdx = saved.speedIdx;
      document.getElementById("speedBtn").textContent = speeds[speedIdx] + "x";
    }
    if (saved && typeof saved.chapterIdx === "number" && DATA.chapters[saved.chapterIdx] && saved.time > 2) {
      const ch = DATA.chapters[saved.chapterIdx];
      document.getElementById("resumeText").textContent =
        (DATA.isZh ? "上次听到：" : "Last position: ") + ch.title + " (" + fmt(saved.time) + ")";
      const banner = document.getElementById("resumeBanner");
      banner.classList.add("show");
      document.getElementById("resumeBtn").onclick = () => {
        banner.classList.remove("show");
        selectChapter(saved.chapterIdx, true, saved.time);
      };
    }
    if (DATA.chapters.length > 0) {
      selectChapter(0, false, 0);
    }
  </script>
</body>
</html>`;
}
