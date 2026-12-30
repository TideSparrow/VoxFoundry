import type { LocaleCode } from "../i18n/locales";
import type { ScenarioItem, ScenarioProject } from "./scenariosBridge";

export type ShadowingStage = "slow" | "gap" | "normal";

export interface ShadowingSentence {
  id: string;
  foreignText: string;
  translation: string;
  bookmarked: boolean;
  focusWord?: string;
}

export interface ShadowingSettings {
  dualPassEnabled: boolean;
  slowRate: number; // e.g. 0.75 | 0.8 | 0.85
  normalRate: number; // e.g. 1.0
  gapEnabled: boolean;
  gapMultiplier: number; // e.g. 0.8 | 1.0 | 1.2 | 1.5
  levelTag: string;
}

export const DEFAULT_SHADOWING_SETTINGS: ShadowingSettings = {
  dualPassEnabled: true,
  slowRate: 0.8,
  normalRate: 1.0,
  gapEnabled: true,
  gapMultiplier: 1.0,
  levelTag: "Level C1",
};

export function rateNumberToPercentString(rate: number): string {
  const pct = Math.round((rate - 1.0) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

export function estimateSpeechSeconds(text: string, rate = 1.0): number {
  const trimmed = text.trim();
  if (!trimmed) return 1.5;
  const cjkChars = (trimmed.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = trimmed
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  // ~2.6 words/sec for English/European languages, ~4.0 chars/sec for CJK
  const baseSecs = latinWords / 2.55 + cjkChars / 3.8;
  const adjusted = baseSecs / Math.max(0.5, rate);
  return Math.max(1.4, Math.round(adjusted * 10) / 10);
}

export function computeSentenceRhythm(
  sentence: ShadowingSentence,
  settings: ShadowingSettings,
  measuredSlowSecs?: number,
  measuredNormalSecs?: number,
): {
  slowSecs: number;
  gapSecs: number;
  normalSecs: number;
  totalSecs: number;
} {
  const slowSecs = settings.dualPassEnabled
    ? Math.max(
        0.8,
        Math.round(
          (measuredSlowSecs ?? estimateSpeechSeconds(sentence.foreignText, settings.slowRate)) * 10,
        ) / 10,
      )
    : 0;
  const normalSecs = Math.max(
    0.8,
    Math.round(
      (measuredNormalSecs ?? estimateSpeechSeconds(sentence.foreignText, settings.normalRate)) * 10,
    ) / 10,
  );
  const gapBase = settings.dualPassEnabled ? slowSecs : normalSecs;
  const gapSecs = settings.gapEnabled
    ? Math.max(0.6, Math.round(gapBase * settings.gapMultiplier * 10) / 10)
    : 0;
  const totalSecs = Math.round((slowSecs + gapSecs + normalSecs) * 10) / 10;
  return { slowSecs, gapSecs, normalSecs, totalSecs };
}

export function parseShadowingExportProfile(
  profile: string | undefined,
  rulesGapMultiplier?: number | null,
): ShadowingSettings {
  if (!profile || !profile.startsWith("shadowing:")) {
    return {
      ...DEFAULT_SHADOWING_SETTINGS,
      gapMultiplier:
        typeof rulesGapMultiplier === "number" && rulesGapMultiplier > 0
          ? rulesGapMultiplier
          : DEFAULT_SHADOWING_SETTINGS.gapMultiplier,
    };
  }
  const parts = profile.split(":");
  const dualPassEnabled = parts[1] !== "single";
  const slowRate = Number(parts[2]) || 0.8;
  const gapEnabled = parts[3] !== "nogap";
  const gapMultiplier =
    Number(parts[4]) ||
    (typeof rulesGapMultiplier === "number" && rulesGapMultiplier > 0
      ? rulesGapMultiplier
      : 1.0);
  const levelTag = decodeURIComponent(parts.slice(5).join(":") || "Level C1");
  return {
    dualPassEnabled,
    slowRate: Math.max(0.6, Math.min(0.95, slowRate)),
    normalRate: 1.0,
    gapEnabled,
    gapMultiplier: Math.max(0.5, Math.min(2.0, gapMultiplier)),
    levelTag: levelTag || "Level C1",
  };
}

export function encodeShadowingExportProfile(settings: ShadowingSettings): string {
  return [
    "shadowing",
    settings.dualPassEnabled ? "dual" : "single",
    settings.slowRate.toFixed(2),
    settings.gapEnabled ? "gap" : "nogap",
    settings.gapMultiplier.toFixed(2),
    encodeURIComponent(settings.levelTag.trim() || "Level C1"),
  ].join(":");
}

export function scenarioItemsToSentences(items: ScenarioItem[]): ShadowingSentence[] {
  return items.map((item, idx) => ({
    id: item.id || `sent-${idx + 1}`,
    foreignText: item.text || "",
    translation:
      typeof item.metadata?.translation === "string"
        ? item.metadata.translation
        : "",
    bookmarked: Boolean(item.metadata?.bookmarked),
    focusWord:
      typeof item.metadata?.focusWord === "string"
        ? item.metadata.focusWord
        : undefined,
  }));
}

export function sentencesToScenarioItems(
  sentences: ShadowingSentence[],
  voice: string,
): ScenarioItem[] {
  return sentences.map((s, idx) => ({
    id: s.id,
    roleId: "tutor",
    label: `S${String(idx + 1).padStart(2, "0")}`,
    text: s.foreignText,
    pauseBeforeMs: idx === 0 ? 0 : 700,
    voice,
    rate: "+0%",
    pitch: "+0Hz",
    metadata: {
      translation: s.translation,
      bookmarked: s.bookmarked,
      ...(s.focusWord ? { focusWord: s.focusWord } : {}),
    },
  }));
}

export function createStarterShadowingProject(
  locale: LocaleCode,
  preferredVoice: string,
): ScenarioProject {
  const now = Date.now();
  const isZh = locale === "zh-CN";
  const isJa = locale === "ja";
  const isKo = locale === "ko";
  const isEs = locale === "es";
  const isFr = locale === "fr";

  const title = isZh
    ? "外语影子跟读 · 科技英语精听 Day 08"
    : isJa
      ? "シャドーイング · テック英語精聴 Day 08"
      : isKo
        ? "쉐도잉 · 테크 영어 정청 Day 08"
        : isEs
          ? "Shadowing · Inglés Tech Day 08"
          : isFr
            ? "Shadowing · Anglais Tech Day 08"
            : "Language Shadowing · Tech English Day 08";

  const sentences: ShadowingSentence[] = [
    {
      id: "sent-1",
      foreignText:
        "Great products don't just add features; they fit naturally into daily workflows.",
      translation: isZh
        ? "好产品不只是堆砌功能，而是自然地融入日常工作流。"
        : isJa
          ? "優れた製品は機能を追加するだけでなく、日々のワークフローに自然に溶け込みます。"
          : isKo
            ? "훌륭한 제품은 단순히 기능을 추가하는 것이 아니라 일상 워크플로에 자연스럽게 녹아듭니다."
            : isEs
              ? "Los grandes productos no solo añaden funciones; encajan de forma natural en el trabajo diario."
              : isFr
                ? "Les grands produits n'ajoutent pas seulement des fonctions ; ils s'intègrent naturellement au quotidien."
                : "Great products do not pile on features; they blend effortlessly into everyday habits.",
      bookmarked: true,
      focusWord: "naturally",
    },
    {
      id: "sent-2",
      foreignText: "Simplicity comes from removing friction, not hiding complexity.",
      translation: isZh
        ? "简洁源于消除阻力，而非隐藏复杂度。"
        : isJa
          ? "シンプルさは複雑さを隠すことではなく、摩擦を取り除くことから生まれます。"
          : isKo
            ? "단순함은 복잡함을 숨기는 것이 아니라 마찰을 제거하는 데서 나옵니다."
            : isEs
              ? "La simplicidad surge de eliminar la fricción, no de ocultar la complejidad."
              : isFr
                ? "La simplicité naît de la suppression des frictions, pas de la dissimulation de la complexité."
                : "True simplicity removes obstacles rather than burying complicated controls.",
      bookmarked: false,
      focusWord: "friction",
    },
    {
      id: "sent-3",
      foreignText: "Every millisecond of latency changes how users feel about the tool.",
      translation: isZh
        ? "每一毫秒的延迟都在改变用户对工具的感受。"
        : isJa
          ? "1ミリ秒の遅延でさえ、ユーザーがツールに対して抱く印象を変えます。"
          : isKo
            ? "1밀리초의 지연 시간도 사용자가 도구에 대해 느끼는 감정을 바꿉니다."
            : isEs
              ? "Cada milisegundo de latencia cambia cómo perciben la herramienta los usuarios."
              : isFr
                ? "Chaque milliseconde de latence modifie la perception qu'ont les utilisateurs de l'outil."
                : "Responsiveness directly shapes how trustworthy and pleasant software feels.",
      bookmarked: false,
      focusWord: "latency",
    },
    {
      id: "sent-4",
      foreignText: "Clear communication turns a good idea into a shared reality.",
      translation: isZh
        ? "清晰的表达能把好点子变成团队的共识与现实。"
        : isJa
          ? "明確なコミュニケーションは、良いアイデアを共有された現実へと変えます。"
          : isKo
            ? "명확한 소통은 좋은 아이디어를 함께 실현하는 현실로 바꿉니다."
            : isEs
              ? "Una comunicación clara convierte una buena idea en una realidad compartida."
              : isFr
                ? "Une communication claire transforme une bonne idée en réalité partagée."
                : "Articulating ideas clearly aligns a team to make them real.",
      bookmarked: false,
      focusWord: "shared reality",
    },
  ];

  return {
    id: `shadowing-starter-${now}`,
    kind: "shadowing",
    title,
    createdAtMs: now,
    updatedAtMs: now,
    voiceCast: [
      {
        id: "tutor",
        name: "Native Tutor",
        voice: preferredVoice,
        rate: "+0%",
        pitch: "+0Hz",
        color: "#6366f1",
      },
    ],
    items: sentencesToScenarioItems(sentences, preferredVoice),
    rules: {
      silenceTrimMs: null,
      shadowingGapMultiplier: DEFAULT_SHADOWING_SETTINGS.gapMultiplier,
      targetLufs: null,
      autoDialogueVoices: false,
      pronunciationPack: null,
    },
    exportProfile: encodeShadowingExportProfile(DEFAULT_SHADOWING_SETTINGS),
  };
}

/**
 * Smart bilingual text parser:
 * Supports:
 * 1) `Foreign sentence || Translation` or `Foreign sentence\tTranslation`
 * 2) Paired lines separated by blank lines (line 1 = foreign, line 2 = translation)
 * 3) Alternating non-CJK / CJK lines
 * 4) Plain single-language lines (1 sentence per line)
 */
export function parseBilingualTextToSentences(raw: string): ShadowingSentence[] {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const now = Date.now();
  const makeId = (i: number) => `sent-${now}-${i + 1}`;

  // Case 1: Explicit delimiter `||` or `\t`
  const rawLines = normalized.split("\n").map((l) => l.trim()).filter(Boolean);
  if (rawLines.some((l) => l.includes("||") || l.includes("\t"))) {
    return rawLines.map((line, i) => {
      const sep = line.includes("||") ? "||" : "\t";
      const [left, ...rest] = line.split(sep);
      return {
        id: makeId(i),
        foreignText: (left || "").trim(),
        translation: rest.join(sep).trim(),
        bookmarked: false,
      };
    }).filter((s) => s.foreignText.length > 0);
  }

  // Case 2: Paragraph blocks separated by blank lines with 2 lines each
  const blocks = normalized
    .split(/\n{2,}/)
    .map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length > 0);

  if (blocks.length >= 2 && blocks.every((b) => b.length === 2)) {
    return blocks.map((b, i) => ({
      id: makeId(i),
      foreignText: b[0],
      translation: b[1],
      bookmarked: false,
    }));
  }

  // Case 3: Alternating foreign (mostly non-CJK) & CJK translation lines
  const hasCjk = (s: string) => /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(s);
  if (
    rawLines.length >= 2 &&
    rawLines.length % 2 === 0 &&
    rawLines.every((line, idx) => (idx % 2 === 0 ? !hasCjk(line) : hasCjk(line)))
  ) {
    const out: ShadowingSentence[] = [];
    for (let i = 0; i < rawLines.length; i += 2) {
      out.push({
        id: makeId(out.length),
        foreignText: rawLines[i],
        translation: rawLines[i + 1],
        bookmarked: false,
      });
    }
    return out;
  }

  // Case 4: Plain line-by-line sentences
  return rawLines.map((line, i) => ({
    id: makeId(i),
    foreignText: line,
    translation: "",
    bookmarked: false,
  }));
}

function fmtSrtTime(secs: number): string {
  const safe = Math.max(0, secs);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const carryS = ms >= 1000 ? 1 : 0;
  const finalMs = ms >= 1000 ? 0 : ms;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(
    s + carryS,
  ).padStart(2, "0")},${String(finalMs).padStart(3, "0")}`;
}

export interface ShadowingTimingEntry {
  sentenceId: string;
  stage: ShadowingStage;
  startSecs: number;
  endSecs: number;
}

export function buildShadowingBilingualSrt(
  sentences: ShadowingSentence[],
  timings: ShadowingTimingEntry[],
  settings: ShadowingSettings,
): string {
  const sentMap = new Map(sentences.map((s) => [s.id, s]));
  const blocks: string[] = [];
  let idx = 1;

  for (const entry of timings) {
    const sent = sentMap.get(entry.sentenceId);
    if (!sent) continue;
    const start = fmtSrtTime(entry.startSecs);
    const end = fmtSrtTime(entry.endSecs);

    if (entry.stage === "gap") {
      blocks.push(
        `${idx}\n${start} --> ${end}\n[Shadowing Pause · ${Math.round((entry.endSecs - entry.startSecs) * 10) / 10}s]\n${sent.foreignText}`,
      );
    } else {
      const rateTag =
        entry.stage === "slow"
          ? `[${settings.slowRate.toFixed(1)}x] `
          : `[${settings.normalRate.toFixed(1)}x] `;
      const lines = [`${rateTag}${sent.foreignText}`];
      if (sent.translation.trim()) {
        lines.push(sent.translation.trim());
      }
      blocks.push(`${idx}\n${start} --> ${end}\n${lines.join("\n")}`);
    }
    idx += 1;
  }

  return blocks.join("\n\n") + "\n";
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface OfflineShadowingSentencePayload {
  id: string;
  foreignText: string;
  translation: string;
  bookmarked: boolean;
  focusWord?: string;
  slowAudioDataUri?: string;
  normalAudioDataUri: string;
  slowSecs: number;
  gapSecs: number;
  normalSecs: number;
}

/**
 * Generates a 100% self-contained, zero-CDN mobile offline point-to-read HTML page
 * (`standalone.html`) matching the smartphone preview in 05-language-shadowing.jpg.
 */
export function buildOfflineShadowingHtml(params: {
  title: string;
  levelTag: string;
  settings: ShadowingSettings;
  sentences: OfflineShadowingSentencePayload[];
  locale: LocaleCode;
}): string {
  const isZh = params.locale === "zh-CN";
  const safeData = JSON.stringify({
    title: params.title,
    levelTag: params.levelTag,
    settings: params.settings,
    sentences: params.sentences,
  }).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="${escapeHtml(params.locale)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${escapeHtml(params.title)} — VoxFoundry</title>
  <style>
    :root {
      --bg: #0c0e14;
      --card: #151924;
      --card-active: #1a2033;
      --border: rgba(255,255,255,0.09);
      --border-active: rgba(129,140,248,0.65);
      --text: #f4f6fb;
      --muted: #9aa3b8;
      --indigo: #818cf8;
      --emerald: #34d399;
      --sky: #38bdf8;
      --amber: #fbbf24;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans", sans-serif;
      background: radial-gradient(circle at 20% 0%, rgba(99,102,241,0.16), transparent 45%), var(--bg);
      color: var(--text);
      min-height: 100dvh;
      padding: env(safe-area-inset-top, 16px) 14px calc(env(safe-area-inset-bottom, 16px) + 92px);
    }
    .wrap { max-width: 560px; margin: 0 auto; }
    .top {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 12px 2px 14px;
    }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 11px; font-weight: 600; color: var(--emerald);
      background: rgba(52,211,153,0.14); border: 1px solid rgba(52,211,153,0.32);
      padding: 4px 10px; border-radius: 999px;
    }
    .level {
      font-size: 11px; color: var(--muted);
      background: rgba(255,255,255,0.06); border: 1px solid var(--border);
      padding: 4px 9px; border-radius: 999px;
    }
    h1 { font-size: 19px; line-height: 1.35; margin: 0 0 12px; letter-spacing: -0.01em; }
    .toolbar {
      display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px;
    }
    .pill {
      appearance: none; border: 1px solid var(--border); background: var(--card);
      color: var(--muted); font-size: 12px; font-weight: 500;
      padding: 7px 12px; border-radius: 999px; cursor: pointer;
    }
    .pill.on { color: #fff; border-color: var(--border-active); background: rgba(99,102,241,0.22); }
    .list { display: flex; flex-direction: column; gap: 10px; }
    .card {
      background: var(--card); border: 1px solid var(--border);
      border-radius: 16px; padding: 15px 16px; cursor: pointer;
      transition: border-color 0.18s, background 0.18s;
    }
    .card.active { background: var(--card-active); border-color: var(--border-active); box-shadow: 0 10px 28px rgba(0,0,0,0.35); }
    .card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
    .en { font-size: 17px; line-height: 1.48; font-weight: 600; color: #fff; }
    .en mark { background: none; color: #a5b4fc; text-decoration: underline; text-underline-offset: 4px; }
    .zh { font-size: 13.5px; line-height: 1.5; color: var(--muted); margin-top: 7px; }
    .zh.hidden { filter: blur(6px); user-select: none; }
    .star {
      background: transparent; border: none; color: var(--muted); font-size: 17px;
      padding: 2px 4px; cursor: pointer; flex-shrink: 0;
    }
    .star.on { color: var(--amber); }
    .rhythm {
      display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; margin-top: 12px;
    }
    .seg {
      background: rgba(255,255,255,0.05); border-radius: 8px; padding: 6px 8px;
      font-size: 11px; color: var(--muted); overflow: hidden; position: relative;
    }
    .seg-bar {
      height: 4px; border-radius: 99px; background: rgba(255,255,255,0.1);
      overflow: hidden; margin-bottom: 5px;
    }
    .seg-fill { height: 100%; width: 0%; border-radius: 99px; transition: width 0.08s linear; }
    .seg.slow .seg-fill { background: var(--indigo); }
    .seg.gap .seg-fill { background: var(--emerald); }
    .seg.normal .seg-fill { background: var(--sky); }
    .seg.now { color: #fff; }
    .dock {
      position: fixed; left: 0; right: 0; bottom: 0;
      background: rgba(15,18,26,0.94); backdrop-filter: blur(14px);
      border-top: 1px solid var(--border);
      padding: 12px 16px calc(env(safe-area-inset-bottom, 12px) + 8px);
    }
    .dock-inner {
      max-width: 560px; margin: 0 auto;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
    }
    .btn {
      appearance: none; border: 1px solid var(--border); background: rgba(255,255,255,0.07);
      color: #fff; border-radius: 999px; height: 42px; min-width: 42px;
      padding: 0 14px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .btn.primary { background: linear-gradient(135deg, #6366f1, #2dd4bf); border: none; color: #091018; padding: 0 22px; }
    .btn.on { border-color: var(--indigo); background: rgba(99,102,241,0.28); }
    .status { font-size: 12px; color: var(--muted); text-align: center; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <span class="badge">● ${isZh ? "离线可点读 · VoxFoundry" : "Offline Point-to-Read · VoxFoundry"}</span>
      <span class="level">${escapeHtml(params.levelTag)}</span>
    </div>
    <h1>${escapeHtml(params.title)}</h1>
    <div class="toolbar">
      <button id="btnAll" class="pill on">${isZh ? "全部句子" : "All"}</button>
      <button id="btnStar" class="pill">★ ${isZh ? "只看难句" : "Bookmarked"}</button>
      <button id="btnBlind" class="pill">${isZh ? "遮罩译文（盲听）" : "Blind Listen"}</button>
    </div>
    <div id="list" class="list"></div>
  </div>

  <div class="dock">
    <div class="dock-inner">
      <button id="btnLoop" class="btn" title="A-B Loop">↻ A-B</button>
      <button id="btnPrev" class="btn">⏮</button>
      <button id="btnPlay" class="btn primary">▶ ${isZh ? "开始跟读" : "Play"}</button>
      <button id="btnNext" class="btn">⏭</button>
      <div id="status" class="status">${isZh ? "点击任意句子点读" : "Tap any sentence"}</div>
    </div>
  </div>

  <script>
    const DATA = ${safeData};
    const isZh = ${JSON.stringify(isZh)};
    let activeIdx = 0;
    let onlyStar = false;
    let blindMode = false;
    let loopOne = true;
    let playing = false;
    let stage = "slow"; // slow | gap | normal
    let gapTimer = null;
    let gapRaf = null;
    const audio = new Audio();

    function esc(s) {
      return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    }
    function highlightWord(text, word) {
      if (!word) return esc(text);
      const re = new RegExp("(" + word.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&") + ")", "i");
      return esc(text).replace(re, "<mark>$1</mark>");
    }

    function stopAll() {
      playing = false;
      audio.pause();
      if (gapTimer) { clearTimeout(gapTimer); gapTimer = null; }
      if (gapRaf) { cancelAnimationFrame(gapRaf); gapRaf = null; }
      updatePlayBtn();
    }

    function updatePlayBtn() {
      const btn = document.getElementById("btnPlay");
      btn.textContent = playing ? (isZh ? "⏸ 暂停" : "⏸ Pause") : (isZh ? "▶ 开始跟读" : "▶ Play");
      document.getElementById("btnLoop").classList.toggle("on", loopOne);
    }

    function setFill(idx, st, pct) {
      const el = document.querySelector(\`[data-fill="\${idx}-\${st}"]\`);
      if (el) el.style.width = Math.max(0, Math.min(100, pct)) + "%";
    }

    function render() {
      const list = document.getElementById("list");
      list.innerHTML = "";
      DATA.sentences.forEach((s, idx) => {
        if (onlyStar && !s.bookmarked) return;
        const card = document.createElement("div");
        card.className = "card" + (idx === activeIdx ? " active" : "");
        card.onclick = () => { activeIdx = idx; startSentence(idx); };
        const rhythmHtml = \`
          <div class="rhythm">
            <div class="seg slow \${idx===activeIdx && stage==='slow' && playing ? 'now' : ''}">
              <div class="seg-bar"><div class="seg-fill" data-fill="\${idx}-slow"></div></div>
              \${DATA.settings.dualPassEnabled ? DATA.settings.slowRate.toFixed(1) + "x " + (isZh ? "慢速" : "Slow") + " " + s.slowSecs + "s" : (isZh ? "单遍模式" : "Single")}
            </div>
            <div class="seg gap \${idx===activeIdx && stage==='gap' && playing ? 'now' : ''}">
              <div class="seg-bar"><div class="seg-fill" data-fill="\${idx}-gap"></div></div>
              \${DATA.settings.gapEnabled ? (isZh ? "跟读留白 " : "Shadow ") + s.gapSecs + "s" : (isZh ? "无留白" : "No gap")}
            </div>
            <div class="seg normal \${idx===activeIdx && stage==='normal' && playing ? 'now' : ''}">
              <div class="seg-bar"><div class="seg-fill" data-fill="\${idx}-normal"></div></div>
              1.0x \${isZh ? "常速" : "Normal"} \${s.normalSecs}s
            </div>
          </div>\`;
        card.innerHTML = \`
          <div class="card-head">
            <div class="en">\${highlightWord(s.foreignText, s.focusWord)}</div>
            <button class="star \${s.bookmarked ? 'on' : ''}" data-star="\${idx}">\${s.bookmarked ? "★" : "☆"}</button>
          </div>
          \${s.translation ? \`<div class="zh \${blindMode ? 'hidden' : ''}">\${esc(s.translation)}</div>\` : ""}
          \${rhythmHtml}
        \`;
        card.querySelector("[data-star]").onclick = (ev) => {
          ev.stopPropagation();
          s.bookmarked = !s.bookmarked;
          render();
        };
        list.appendChild(card);
      });
      updatePlayBtn();
    }

    function playStage(idx, st) {
      const s = DATA.sentences[idx];
      if (!s) return stopAll();
      stage = st;
      playing = true;
      render();
      const status = document.getElementById("status");

      if (st === "slow") {
        if (!DATA.settings.dualPassEnabled || !s.slowAudioDataUri) {
          return playStage(idx, "normal");
        }
        status.textContent = (isZh ? "慢速精听 " : "Slow ") + DATA.settings.slowRate.toFixed(1) + "x";
        audio.src = s.slowAudioDataUri;
        audio.ontimeupdate = () => {
          if (audio.duration) setFill(idx, "slow", (audio.currentTime / audio.duration) * 100);
        };
        audio.onended = () => {
          setFill(idx, "slow", 100);
          if (DATA.settings.gapEnabled && s.gapSecs > 0) playStage(idx, "gap");
          else playStage(idx, "normal");
        };
        audio.play().catch(() => stopAll());
      } else if (st === "gap") {
        const ms = Math.max(400, Math.round(s.gapSecs * 1000));
        const t0 = performance.now();
        status.textContent = isZh ? "🎤 开口跟读中…" : "🎤 Repeat aloud…";
        const tick = (now) => {
          const pct = ((now - t0) / ms) * 100;
          setFill(idx, "gap", pct);
          if (pct < 100 && playing) gapRaf = requestAnimationFrame(tick);
        };
        gapRaf = requestAnimationFrame(tick);
        gapTimer = setTimeout(() => {
          setFill(idx, "gap", 100);
          playStage(idx, "normal");
        }, ms);
      } else {
        status.textContent = isZh ? "常速巩固 1.0x" : "Normal 1.0x";
        audio.src = s.normalAudioDataUri;
        audio.ontimeupdate = () => {
          if (audio.duration) setFill(idx, "normal", (audio.currentTime / audio.duration) * 100);
        };
        audio.onended = () => {
          setFill(idx, "normal", 100);
          if (loopOne) {
            startSentence(idx);
          } else {
            const next = idx + 1;
            if (next < DATA.sentences.length) {
              activeIdx = next;
              startSentence(next);
            } else {
              stopAll();
            }
          }
        };
        audio.play().catch(() => stopAll());
      }
    }

    function startSentence(idx) {
      stopAll();
      activeIdx = idx;
      playStage(idx, DATA.settings.dualPassEnabled ? "slow" : "normal");
    }

    document.getElementById("btnPlay").onclick = () => {
      if (playing) stopAll();
      else startSentence(activeIdx);
    };
    document.getElementById("btnLoop").onclick = () => { loopOne = !loopOne; updatePlayBtn(); };
    document.getElementById("btnPrev").onclick = () => {
      activeIdx = Math.max(0, activeIdx - 1);
      startSentence(activeIdx);
    };
    document.getElementById("btnNext").onclick = () => {
      activeIdx = Math.min(DATA.sentences.length - 1, activeIdx + 1);
      startSentence(activeIdx);
    };
    document.getElementById("btnAll").onclick = () => {
      onlyStar = false;
      document.getElementById("btnAll").classList.add("on");
      document.getElementById("btnStar").classList.remove("on");
      render();
    };
    document.getElementById("btnStar").onclick = () => {
      onlyStar = true;
      document.getElementById("btnStar").classList.add("on");
      document.getElementById("btnAll").classList.remove("on");
      render();
    };
    document.getElementById("btnBlind").onclick = (e) => {
      blindMode = !blindMode;
      e.currentTarget.classList.toggle("on", blindMode);
      render();
    };

    render();
  </script>
</body>
</html>`;
}
