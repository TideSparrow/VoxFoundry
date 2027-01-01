import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Check,
  CheckSquare,
  Download,
  FileAudio,
  FileText,
  Headphones,
  Loader2,
  Pause,
  Play,
  Smartphone,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { LocaleCode, TranslationDict } from "../i18n/locales";
import {
  exportQuickReadCommuteDigestBridge,
  getLocalDateKey,
  isQuickReadDocFromToday,
  resolveVoiceForText,
  shortVoiceLabel,
} from "../lib/quickReadBridge";
import { isTauriRuntime, revealInFileManagerBridge } from "../lib/ttsBridge";
import type {
  QuickReadDigestChapter,
  QuickReadDigestResponse,
  QuickReadSettings,
  StudioDocument,
} from "../lib/types";

interface QuickReadCommuteModalProps {
  open: boolean;
  onClose: () => void;
  quickReadDocs: StudioDocument[];
  quickReadSettings: QuickReadSettings;
  defaultVoice: string;
  locale: LocaleCode;
  t: TranslationDict;
  isDark: boolean;
  onSeedStarterClippings: () => void;
  onSaveDigestAsDoc: (title: string, markdown: string) => void;
}

const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2];

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildOfflineCommuteHtml(
  title: string,
  dateKey: string,
  digest: QuickReadDigestResponse
): string {
  const chaptersJson = JSON.stringify(digest.chapters).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark; --bg:#0b0f17; --card:#131a26; --border:#233046; --text:#f1f5f9; --muted:#94a3b8; --accent:#14b8a6; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); padding:20px 16px 40px; }
  .wrap { max-width:640px; margin:0 auto; }
  .hero { background:var(--card); border:1px solid var(--border); border-radius:20px; padding:18px; margin-bottom:16px; }
  .badge { display:inline-block; font-size:11px; color:var(--accent); background:rgba(20,184,166,.14); padding:3px 9px; border-radius:999px; margin-bottom:8px; }
  h1 { margin:0 0 6px; font-size:19px; line-height:1.35; }
  .meta { font-size:12px; color:var(--muted); margin-bottom:14px; }
  audio { width:100%; height:42px; }
  .controls { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
  .btn { background:#1e293b; color:var(--text); border:1px solid var(--border); border-radius:999px; padding:6px 12px; font-size:12px; cursor:pointer; }
  .btn.active { border-color:var(--accent); color:var(--accent); }
  .list { display:flex; flex-direction:column; gap:10px; }
  .item { background:var(--card); border:1px solid var(--border); border-radius:14px; padding:12px 14px; cursor:pointer; transition:border-color .15s; }
  .item.active { border-color:var(--accent); background:rgba(20,184,166,.08); }
  .row { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px; }
  .idx { font-family:ui-monospace,monospace; font-size:11px; color:var(--accent); }
  .title { font-size:14px; font-weight:600; flex:1; }
  .preview { font-size:12px; color:var(--muted); line-height:1.5; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div class="badge">VoxFoundry Commute Digest · ${escapeHtml(dateKey)}</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">${digest.itemCount} clippings · ${formatClock(digest.durationSecs)} · Zero-CDN Offline Player</div>
    <audio id="player" controls preload="metadata" src="data:audio/mpeg;base64,${digest.audioBase64}"></audio>
    <div class="controls" id="speeds"></div>
  </div>
  <div class="list" id="chapters"></div>
</div>
<script>
const chapters = ${chaptersJson};
const audio = document.getElementById("player");
const listEl = document.getElementById("chapters");
const speedsEl = document.getElementById("speeds");
const storeKey = "voxfoundry-commute-" + ${JSON.stringify(dateKey)};
const speeds = [1, 1.25, 1.5, 2];

function fmt(sec){const m=Math.floor(sec/60),s=Math.floor(sec%60);return String(m).padStart(2,"0")+":"+String(s).padStart(2,"0");}

speeds.forEach((sp) => {
  const b = document.createElement("button");
  b.className = "btn" + (sp === 1 ? " active" : "");
  b.textContent = sp + "x";
  b.onclick = () => {
    audio.playbackRate = sp;
    document.querySelectorAll("#speeds .btn").forEach((el) => el.classList.remove("active"));
    b.classList.add("active");
  };
  speedsEl.appendChild(b);
});

chapters.forEach((ch) => {
  const card = document.createElement("div");
  card.className = "item";
  card.dataset.id = ch.id;
  card.innerHTML = '<div class="row"><span class="idx">#' + String(ch.index).padStart(2,"0") + ' · ' + fmt(ch.startSecs) + '</span><span class="title"></span></div><div class="preview"></div>';
  card.querySelector(".title").textContent = ch.title;
  card.querySelector(".preview").textContent = ch.textPreview;
  card.onclick = () => { audio.currentTime = ch.startSecs; audio.play(); };
  listEl.appendChild(card);
});

try {
  const saved = Number(localStorage.getItem(storeKey) || "0");
  if (saved > 1) audio.currentTime = saved;
} catch {}

audio.ontimeupdate = () => {
  try { localStorage.setItem(storeKey, String(Math.floor(audio.currentTime || 0))); } catch {}
  const t = audio.currentTime || 0;
  let activeId = null;
  for (const ch of chapters) {
    if (t >= ch.startSecs - 0.15 && t <= ch.endSecs + 0.35) activeId = ch.id;
  }
  document.querySelectorAll(".item").forEach((el) => {
    el.classList.toggle("active", el.dataset.id === activeId);
  });
};
</script>
</body>
</html>`;
}

export function QuickReadCommuteModal({
  open,
  onClose,
  quickReadDocs,
  quickReadSettings,
  defaultVoice,
  locale,
  t,
  isDark,
  onSeedStarterClippings,
  onSaveDigestAsDoc,
}: QuickReadCommuteModalProps) {
  const todayKey = useMemo(() => getLocalDateKey(), []);
  const todayDocs = useMemo(
    () => quickReadDocs.filter((d) => isQuickReadDocFromToday(d, todayKey)),
    [quickReadDocs, todayKey]
  );

  const [scope, setScope] = useState<"today" | "all">("today");
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [pauseMs, setPauseMs] = useState<number>(900);
  const [voiceMode, setVoiceMode] = useState<"per-clip" | "unified">("per-clip");
  const [digestTitle, setDigestTitle] = useState<string>("");

  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState<"mp3" | "bundle" | "html" | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [digest, setDigest] = useState<QuickReadDigestResponse | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  // Initialize scope and title when modal opens
  useEffect(() => {
    if (!open) return;
    setScope(todayDocs.length > 0 ? "today" : "all");
    setDigestTitle(
      locale === "zh-CN"
        ? `今日划词摘录通勤合集 ${todayKey}`
        : `${t.commuteDigestDefaultTitle} ${todayKey}`
    );
    setErrorMsg(null);
    setStatusMsg(null);
  }, [open, todayDocs.length, todayKey, locale, t.commuteDigestDefaultTitle]);

  const scopedDocs = useMemo(
    () => (scope === "today" ? todayDocs : quickReadDocs),
    [scope, todayDocs, quickReadDocs]
  );

  // Keep ordered list synced with scoped docs
  useEffect(() => {
    const ids = scopedDocs.map((d) => d.id);
    setOrderedIds((prev) => {
      const kept = prev.filter((id) => ids.includes(id));
      const added = ids.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
    setSelectedIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const id of ids) {
        next[id] = prev[id] ?? true;
      }
      return next;
    });
  }, [scopedDocs]);

  const orderedDocs = useMemo(() => {
    const byId = new Map(scopedDocs.map((d) => [d.id, d]));
    return orderedIds
      .map((id) => byId.get(id))
      .filter((d): d is StudioDocument => Boolean(d));
  }, [orderedIds, scopedDocs]);

  const selectedDocs = useMemo(
    () => orderedDocs.filter((d) => selectedIds[d.id] !== false),
    [orderedDocs, selectedIds]
  );

  const stopPreviewAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setIsPlaying(false);
    setCurrentTime(0);
  };

  useEffect(() => {
    if (!open) {
      stopPreviewAudio();
      setDigest(null);
    }
    return () => {
      stopPreviewAudio();
    };
  }, [open]);

  if (!open) return null;

  const moveItem = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= orderedIds.length) return;
    setOrderedIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !(prev[id] ?? true) }));
  };

  const handleGenerateDigest = async () => {
    if (selectedDocs.length === 0) return;
    if (!isTauriRuntime()) {
      setErrorMsg(t.commuteDigestDesktopOnly);
      return;
    }
    setGenerating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    stopPreviewAudio();

    try {
      const items = selectedDocs.map((doc) => {
        const resolved = resolveVoiceForText(doc.markdown, quickReadSettings);
        const voice =
          voiceMode === "unified"
            ? defaultVoice
            : doc.sourceVoice || resolved.voice || defaultVoice;
        return {
          id: doc.id,
          title: doc.title,
          text: doc.markdown,
          voice,
          rate: quickReadSettings.rate || "+0%",
        };
      });

      const res = await exportQuickReadCommuteDigestBridge({
        title: digestTitle.trim() || `Commute Digest ${todayKey}`,
        items,
        pauseBetweenMs: pauseMs,
      });

      setDigest(res);
      const bytes = base64ToBytes(res.audioBase64);
      const blob = new Blob([bytes], { type: "audio/mpeg" });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audio.playbackRate = PLAYBACK_SPEEDS[speedIdx] || 1;
      audio.ontimeupdate = () => setCurrentTime(audio.currentTime || 0);
      audio.onended = () => setIsPlaying(false);
      audioRef.current = audio;

      setStatusMsg(
        `${t.commuteDigestReady} · ${res.itemCount} ${t.commuteDigestItemsUnit} · ${formatClock(
          res.durationSecs
        )} (SHA-256 ${t.commuteDigestCacheHits}: ${res.cacheHits}/${res.itemCount})`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      setIsPlaying(true);
      void audio.play();
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleJumpChapter = (ch: QuickReadDigestChapter) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = ch.startSecs;
    setCurrentTime(ch.startSecs);
    setIsPlaying(true);
    void audio.play();
  };

  const handleCycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % PLAYBACK_SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_SPEEDS[nextIdx];
    }
  };

  const resolveExportTarget = async (
    defaultFileName: string,
    filters: Array<{ name: string; extensions: string[] }>
  ): Promise<{ directory: string; fileName: string } | null> => {
    const defaultDir =
      typeof window !== "undefined"
        ? (window.localStorage.getItem("ets-default-export-dir") || "").trim()
        : "";
    if (defaultDir) {
      return { directory: defaultDir, fileName: defaultFileName };
    }
    const target = await saveDialog({
      defaultPath: defaultFileName,
      filters,
    });
    if (!target) return null;
    const sep = Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
    if (sep > 0) {
      return {
        directory: target.slice(0, sep),
        fileName: target.slice(sep + 1) || defaultFileName,
      };
    }
    return { directory: ".", fileName: target };
  };

  const handleExportMp3 = async (includeSrt: boolean) => {
    if (!digest) return;
    setExporting(includeSrt ? "bundle" : "mp3");
    setErrorMsg(null);
    try {
      const baseName = `commute-digest-${todayKey}`;
      const target = await resolveExportTarget(`${baseName}.mp3`, [
        { name: "MP3 Audio", extensions: ["mp3"] },
      ]);
      if (!target) return;

      const mp3Path = await invoke<string>("export_file", {
        input: {
          directory: target.directory,
          fileName: target.fileName,
          contentBase64: digest.audioBase64,
        },
      });

      if (includeSrt) {
        const srtName = target.fileName.replace(/\.mp3$/i, "") + ".srt";
        await invoke<string>("export_file", {
          input: {
            directory: target.directory,
            fileName: srtName,
            contentText: digest.srt,
          },
        });
      }

      setStatusMsg(`${t.commuteDigestExported}: ${mp3Path}`);
      void revealInFileManagerBridge(mp3Path);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(null);
    }
  };

  const handleExportOfflineHtml = async () => {
    if (!digest) return;
    setExporting("html");
    setErrorMsg(null);
    try {
      const fileName = `commute-digest-${todayKey}-offline.html`;
      const target = await resolveExportTarget(fileName, [
        { name: "Offline HTML Player", extensions: ["html"] },
      ]);
      if (!target) return;

      const html = buildOfflineCommuteHtml(
        digestTitle.trim() || `Commute Digest ${todayKey}`,
        todayKey,
        digest
      );
      const htmlPath = await invoke<string>("export_file", {
        input: {
          directory: target.directory,
          fileName: target.fileName,
          contentText: html,
        },
      });
      setStatusMsg(`${t.commuteDigestExported}: ${htmlPath}`);
      void revealInFileManagerBridge(htmlPath);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--bg-app)",
          borderColor: "var(--border-subtle)",
          color: "var(--text-primary)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400">
              <Headphones className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">{t.commuteDigestTitle}</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {t.commuteDigestSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Scope & Starter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-lg border p-0.5 text-xs"
              style={{
                borderColor: "var(--border-subtle)",
                backgroundColor: "var(--bg-sidebar)",
              }}
            >
              <button
                type="button"
                onClick={() => setScope("today")}
                className="cursor-pointer rounded-md px-2.5 py-1 font-medium transition"
                style={{
                  backgroundColor:
                    scope === "today" ? "var(--nav-active-bg)" : undefined,
                  color:
                    scope === "today"
                      ? "var(--nav-active-text)"
                      : "var(--text-muted)",
                }}
              >
                {t.commuteDigestTodayTab} ({todayDocs.length})
              </button>
              <button
                type="button"
                onClick={() => setScope("all")}
                className="cursor-pointer rounded-md px-2.5 py-1 font-medium transition"
                style={{
                  backgroundColor:
                    scope === "all" ? "var(--nav-active-bg)" : undefined,
                  color:
                    scope === "all"
                      ? "var(--nav-active-text)"
                      : "var(--text-muted)",
                }}
              >
                {t.commuteDigestAllTab} ({quickReadDocs.length})
              </button>
            </div>

            {todayDocs.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  onSeedStarterClippings();
                  setScope("today");
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium text-teal-400 transition hover:bg-teal-500/10"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t.commuteDigestLoadStarter}</span>
              </button>
            )}
          </div>

          {/* Options Row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-1">
              <span className="block text-[11px] text-[var(--text-muted)]">
                {t.commuteDigestPauseLabel}
              </span>
              <select
                value={pauseMs}
                onChange={(e) => setPauseMs(Number(e.target.value) || 900)}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-ctrl)",
                  color: "var(--text-primary)",
                }}
              >
                <option value={500}>0.5s</option>
                <option value={900}>0.9s (Default)</option>
                <option value={1500}>1.5s</option>
                <option value={2000}>2.0s</option>
              </select>
            </label>

            <label className="space-y-1 sm:col-span-1">
              <span className="block text-[11px] text-[var(--text-muted)]">
                {t.commuteDigestVoiceStrategy}
              </span>
              <select
                value={voiceMode}
                onChange={(e) =>
                  setVoiceMode(e.target.value as "per-clip" | "unified")
                }
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-ctrl)",
                  color: "var(--text-primary)",
                }}
              >
                <option value="per-clip">{t.commuteDigestKeepVoice}</option>
                <option value="unified">
                  {t.commuteDigestUnifiedVoice} ({shortVoiceLabel(defaultVoice)})
                </option>
              </select>
            </label>

            <label className="space-y-1 sm:col-span-1">
              <span className="block text-[11px] text-[var(--text-muted)]">
                {t.commuteDigestTitleLabel}
              </span>
              <input
                type="text"
                value={digestTitle}
                onChange={(e) => setDigestTitle(e.target.value)}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: "var(--bg-ctrl)",
                  borderColor: "var(--border-ctrl)",
                  color: "var(--text-primary)",
                }}
              />
            </label>
          </div>

          {/* Clippings Queue List */}
          <div
            className="rounded-xl border p-2.5"
            style={{
              borderColor: "var(--border-subtle)",
              backgroundColor: "var(--bg-sidebar)",
            }}
          >
            <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-[var(--text-muted)]">
              <span>
                {t.commuteDigestSelectedSummary} ({selectedDocs.length}/
                {orderedDocs.length})
              </span>
              <span>{t.commuteDigestCacheHint}</span>
            </div>

            {orderedDocs.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                {t.commuteDigestEmpty}
              </div>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {orderedDocs.map((doc, idx) => {
                  const checked = selectedIds[doc.id] !== false;
                  const voice =
                    doc.sourceVoice ||
                    resolveVoiceForText(doc.markdown, quickReadSettings).voice;
                  return (
                    <div
                      key={doc.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                        checked ? "opacity-100" : "opacity-50"
                      }`}
                      style={{
                        borderColor: "var(--border-subtle)",
                        backgroundColor: "var(--bg-app)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSelect(doc.id)}
                        className="shrink-0 cursor-pointer text-teal-400"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4" />
                        ) : (
                          <Square className="h-4 w-4 text-[var(--text-muted)]" />
                        )}
                      </button>
                      <span className="w-5 shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{doc.title}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                          <span>{doc.updatedAt}</span>
                          <span>{doc.markdown.length} chars</span>
                          <span className="rounded bg-[var(--badge-bg)] px-1.5 py-0 text-[9px] text-[var(--badge-text)]">
                            {shortVoiceLabel(voice)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveItem(idx, -1)}
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedDocs.length - 1}
                          onClick={() => moveItem(idx, 1)}
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Preview Player & Chapters */}
          {digest && (
            <div
              className="space-y-2.5 rounded-xl border p-3.5"
              style={{
                borderColor: "var(--border-focus)",
                backgroundColor: isDark
                  ? "rgba(20,184,166,0.06)"
                  : "rgba(20,184,166,0.05)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-teal-500 text-white shadow transition hover:bg-teal-400"
                  >
                    {isPlaying ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    )}
                  </button>
                  <div>
                    <div className="text-xs font-semibold">
                      {digestTitle || t.commuteDigestTitle}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">
                      {formatClock(currentTime)} / {formatClock(digest.durationSecs)} ·{" "}
                      {digest.itemCount} {t.commuteDigestItemsUnit}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCycleSpeed}
                  className="cursor-pointer rounded-full border px-2 py-0.5 font-mono text-[11px]"
                  style={{ borderColor: "var(--border-ctrl)" }}
                >
                  {PLAYBACK_SPEEDS[speedIdx]}x
                </button>
              </div>

              <div className="max-h-36 space-y-1 overflow-y-auto">
                {digest.chapters.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => handleJumpChapter(ch)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="font-mono text-teal-400">
                        {formatClock(ch.startSecs)}
                      </span>
                      <span className="truncate font-medium">{ch.title}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                      {ch.fromCache ? "SHA-256" : "NEW"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{statusMsg}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <button
            type="button"
            disabled={generating || selectedDocs.length === 0}
            onClick={() => void handleGenerateDigest()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50"
            style={{
              backgroundColor: "var(--cta-bg)",
              color: "var(--cta-text)",
            }}
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <AudioLines className="h-3.5 w-3.5" />
            )}
            <span>
              {generating ? t.commuteDigestGenerating : t.commuteDigestGenerateBtn}
            </span>
          </button>

          {digest && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExportMp3(false)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)] disabled:opacity-50"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                {exporting === "mp3" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileAudio className="h-3.5 w-3.5 text-teal-400" />
                )}
                <span>{t.commuteDigestExportMp3}</span>
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExportMp3(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)] disabled:opacity-50"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                {exporting === "bundle" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>MP3 + SRT</span>
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => void handleExportOfflineHtml()}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)] disabled:opacity-50"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                {exporting === "html" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 text-indigo-400" />
                )}
                <span>{t.commuteDigestExportHtml}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSaveDigestAsDoc(
                    digestTitle.trim() || `Commute Digest ${todayKey}`,
                    digest.chaptersMarkdown
                  );
                  onClose();
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--border-focus)]"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>{t.commuteDigestSaveAsDoc}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
