import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowUpRight,
  AudioLines,
  Download,
  FileText,
  GripVertical,
  ListMusic,
  ListPlus,
  Loader2,
  Mic,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  DEFAULT_QUICK_READ_SETTINGS,
  getQuickReadLatestSelectionBridge,
  getQuickReadSettingsBridge,
  quickReadHideWindowBridge,
  quickReadResizeWindowBridge,
  quickReadSendToMainBridge,
  quickReadSetPlayingStateBridge,
  quickReadSynthesizeBridge,
  resolveVoiceForText,
  shortVoiceLabel,
  updateQuickReadSettingsBridge,
} from "../lib/quickReadBridge";
import { revealInFileManagerBridge } from "../lib/ttsBridge";
import { listLocalVoicesBridge } from "../lib/localVoiceBridge";
import type {
  QuickReadSelectionPayload,
  QuickReadSettings,
} from "../lib/types";

type OrbViewState = "orb" | "menu" | "synthesizing" | "playing" | "error" | "notice";

interface QuickReadQueueItem {
  id: string;
  text: string;
  voice: string;
  lang: "zh" | "ja" | "ko" | "en";
  status: "queued" | "synthesizing" | "playing" | "done" | "error";
}

const SPEEDS = [1, 1.25, 1.5, 2];

function getAlternateVoice(lang: "zh" | "ja" | "ko" | "en", currentVoice: string): string {
  if (lang === "zh") {
    return currentVoice.includes("Xiaoxiao")
      ? "zh-CN-YunxiNeural"
      : "zh-CN-XiaoxiaoNeural";
  }
  if (lang === "ja") {
    return currentVoice.includes("Nanami")
      ? "ja-JP-KeitaNeural"
      : "ja-JP-NanamiNeural";
  }
  if (lang === "ko") {
    return currentVoice.includes("SunHi")
      ? "ko-KR-InJoonNeural"
      : "ko-KR-SunHiNeural";
  }
  return currentVoice.includes("Ava")
    ? "en-US-AndrewMultilingualNeural"
    : "en-US-AvaMultilingualNeural";
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function QuickReadOrbApp() {
  const [settings, setSettings] = useState<QuickReadSettings>(
    DEFAULT_QUICK_READ_SETTINGS
  );
  const [viewState, setViewState] = useState<OrbViewState>("orb");
  const [selectedText, setSelectedText] = useState<string>("");
  const [detectedLang, setDetectedLang] = useState<"zh" | "ja" | "ko" | "en">("zh");
  const [activeVoice, setActiveVoice] = useState<string>("zh-CN-XiaoxiaoNeural");
  const [localVoiceNames, setLocalVoiceNames] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [noticeMsg, setNoticeMsg] = useState<string>("");
  const noticeTimerRef = useRef<number | null>(null);

  const [isPaused, setIsPaused] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(1);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [savingMp3, setSavingMp3] = useState(false);

  const [queue, setQueue] = useState<QuickReadQueueItem[]>([]);
  const [activeQueueIndex, setActiveQueueIndex] = useState<number>(-1);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [queueToast, setQueueToast] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const audioBase64Ref = useRef<string | null>(null);
  const settingsRef = useRef<QuickReadSettings>(DEFAULT_QUICK_READ_SETTINGS);
  const speedIdxRef = useRef(0);
  const synthSeqRef = useRef(0);
  const lastPayloadIdRef = useRef<string | null>(null);
  const viewStateRef = useRef<OrbViewState>("orb");
  const isPausedRef = useRef(false);
  const queueRef = useRef<QuickReadQueueItem[]>([]);
  const activeQueueIndexRef = useRef<number>(-1);
  const queueDrawerOpenRef = useRef(false);
  const queueToastTimerRef = useRef<number | null>(null);

  // Ensure transparent background for the frameless floating window
  useEffect(() => {
    document.documentElement.classList.add("quick-read-window");
    document.body.classList.add("quick-read-window");
    return () => {
      document.documentElement.classList.remove("quick-read-window");
      document.body.classList.remove("quick-read-window");
    };
  }, []);

  const syncSpeedFromSettings = useCallback((s: QuickReadSettings) => {
    const target = s.playbackSpeed || 1;
    const idx = SPEEDS.findIndex((v) => Math.abs(v - target) < 0.05);
    const resolvedIdx = idx >= 0 ? idx : 0;
    speedIdxRef.current = resolvedIdx;
    setSpeedIdx(resolvedIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[resolvedIdx];
    }
  }, []);

  // Apply theme attribute to match main window
  useEffect(() => {
    settingsRef.current = settings;
    document.documentElement.dataset.theme = settings.theme || "monochrome";
    syncSpeedFromSettings(settings);
  }, [settings, syncSpeedFromSettings]);

  useEffect(() => {
    viewStateRef.current = viewState;
  }, [viewState]);

  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    activeQueueIndexRef.current = activeQueueIndex;
  }, [activeQueueIndex]);

  useEffect(() => {
    queueDrawerOpenRef.current = queueDrawerOpen;
  }, [queueDrawerOpen]);

  const flashQueueToast = useCallback((msg: string) => {
    if (queueToastTimerRef.current !== null) {
      window.clearTimeout(queueToastTimerRef.current);
    }
    setQueueToast(msg);
    queueToastTimerRef.current = window.setTimeout(() => {
      queueToastTimerRef.current = null;
      setQueueToast(null);
    }, 2000);
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    audioBase64Ref.current = null;
    setIsPaused(false);
    setCurrentTime(0);
    quickReadSetPlayingStateBridge(false).catch(() => {});
  }, []);

  const resizeForState = useCallback(
    (state: OrbViewState, drawerOpenOverride?: boolean, queueCountOverride?: number) => {
      const drawerOpen = drawerOpenOverride ?? queueDrawerOpenRef.current;
      const qCount = queueCountOverride ?? queueRef.current.length;
      if (state === "orb") {
        quickReadResizeWindowBridge(144, 52).catch(() => {});
      } else if (state === "menu") {
        quickReadResizeWindowBridge(236, qCount > 0 ? 286 : 254).catch(() => {});
      } else if (state === "synthesizing") {
        const w = qCount > 1 ? 300 : 254;
        const h = drawerOpen ? 236 : 54;
        quickReadResizeWindowBridge(w, h).catch(() => {});
      } else if (state === "playing") {
        const w = qCount > 1 ? 432 : 392;
        const h = drawerOpen ? 242 : 56;
        quickReadResizeWindowBridge(w, h).catch(() => {});
      } else if (state === "error") {
        quickReadResizeWindowBridge(284, 56).catch(() => {});
      } else if (state === "notice") {
        quickReadResizeWindowBridge(320, 56).catch(() => {});
      }
    },
    []
  );

  const handleClose = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (queueToastTimerRef.current !== null) {
      window.clearTimeout(queueToastTimerRef.current);
      queueToastTimerRef.current = null;
    }
    synthSeqRef.current += 1;
    stopAudio();
    setQueue([]);
    queueRef.current = [];
    setActiveQueueIndex(-1);
    activeQueueIndexRef.current = -1;
    setQueueDrawerOpen(false);
    queueDrawerOpenRef.current = false;
    setQueueToast(null);
    setViewState("orb");
    quickReadHideWindowBridge().catch(() => {});
  }, [stopAudio]);

  const startSynthesisRef = useRef<
    (
      textToRead: string,
      voiceOverride?: string,
      langOverride?: "zh" | "ja" | "ko" | "en",
      queueIndexOverride?: number
    ) => Promise<void>
  >(async () => {});

  const startSynthesis = useCallback(
    async (
      textToRead: string,
      voiceOverride?: string,
      langOverride?: "zh" | "ja" | "ko" | "en",
      queueIndexOverride?: number
    ) => {
      const cleaned = textToRead.trim();
      if (!cleaned) return;

      const curSettings = settingsRef.current;
      const resolved = resolveVoiceForText(cleaned, curSettings);
      const voice = voiceOverride || resolved.voice;
      const lang = langOverride || resolved.lang;

      let targetIdx = queueIndexOverride;
      if (targetIdx === undefined || targetIdx < 0 || targetIdx >= queueRef.current.length) {
        const singleItem: QuickReadQueueItem = {
          id: `qr-q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text: cleaned,
          voice,
          lang,
          status: "synthesizing",
        };
        const nextQueue = [singleItem];
        queueRef.current = nextQueue;
        setQueue(nextQueue);
        targetIdx = 0;
      } else {
        const nextQueue = queueRef.current.map((item, idx) =>
          idx === targetIdx
            ? { ...item, voice, lang, status: "synthesizing" as const }
            : item
        );
        queueRef.current = nextQueue;
        setQueue(nextQueue);
      }

      activeQueueIndexRef.current = targetIdx;
      setActiveQueueIndex(targetIdx);
      setSelectedText(cleaned);

      const mySeq = ++synthSeqRef.current;
      stopAudio();
      setActiveVoice(voice);
      setDetectedLang(lang);
      setErrorMsg("");
      setViewState("synthesizing");
      resizeForState("synthesizing", undefined, queueRef.current.length);
      quickReadSetPlayingStateBridge(true).catch(() => {});

      try {
        const res = await quickReadSynthesizeBridge(
          cleaned,
          voice,
          curSettings.rate || "+0%"
        );
        if (mySeq !== synthSeqRef.current) return;

        audioBase64Ref.current = res.audioBase64;
        const bytes = base64ToBytes(res.audioBase64);
        const blob = new Blob([bytes], { type: "audio/mpeg" });
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;

        const audio = new Audio(url);
        audio.playbackRate = SPEEDS[speedIdxRef.current] || 1;
        audioRef.current = audio;

        setDuration(Math.max(0.5, res.durationSecs || 1));
        setCurrentTime(0);
        setIsPaused(false);

        const playingIdx = targetIdx;
        queueRef.current = queueRef.current.map((item, idx) =>
          idx === playingIdx ? { ...item, status: "playing" as const } : item
        );
        setQueue(queueRef.current);

        audio.ontimeupdate = () => {
          setCurrentTime(audio.currentTime || 0);
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          }
        };
        audio.onended = () => {
          if (mySeq !== synthSeqRef.current) return;
          const updatedQueue = queueRef.current.map((item, idx) =>
            idx === playingIdx ? { ...item, status: "done" as const } : item
          );
          queueRef.current = updatedQueue;
          setQueue(updatedQueue);

          const nextIdx = playingIdx + 1;
          if (nextIdx < updatedQueue.length) {
            const nextItem = updatedQueue[nextIdx];
            void startSynthesisRef.current(
              nextItem.text,
              nextItem.voice,
              nextItem.lang,
              nextIdx
            );
            return;
          }

          setIsPaused(true);
          setCurrentTime(audio.duration || res.durationSecs || 1);
          quickReadSetPlayingStateBridge(false).catch(() => {});
        };
        audio.onerror = () => {
          queueRef.current = queueRef.current.map((item, idx) =>
            idx === playingIdx ? { ...item, status: "error" as const } : item
          );
          setQueue(queueRef.current);
          setErrorMsg("音频播放失败");
          setViewState("error");
          resizeForState("error", false, queueRef.current.length);
          quickReadSetPlayingStateBridge(false).catch(() => {});
        };

        setViewState("playing");
        resizeForState("playing", undefined, queueRef.current.length);
        await audio.play();

        // Auto-save to the separate "Quick Read / 划词摘录" library in main window
        if (curSettings.autoSaveHistory) {
          quickReadSendToMainBridge({
            text: cleaned,
            voice,
            detectedLang: lang,
            focusMain: false,
            autoSynthesize: false,
          }).catch(() => {});
        }
      } catch (err) {
        if (mySeq !== synthSeqRef.current) return;
        queueRef.current = queueRef.current.map((item, idx) =>
          idx === targetIdx ? { ...item, status: "error" as const } : item
        );
        setQueue(queueRef.current);
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setViewState("error");
        resizeForState("error", false, queueRef.current.length);
        quickReadSetPlayingStateBridge(false).catch(() => {});
      }
    },
    [resizeForState, stopAudio]
  );

  useEffect(() => {
    startSynthesisRef.current = startSynthesis;
  }, [startSynthesis]);

  const enqueueSelection = useCallback(
    (
      text: string,
      voice: string,
      lang: "zh" | "ja" | "ko" | "en",
      autoSave = true
    ) => {
      const cleaned = text.trim();
      if (!cleaned) return false;
      const curQueue = queueRef.current;
      const lastItem = curQueue[curQueue.length - 1];
      const activeItem =
        activeQueueIndexRef.current >= 0
          ? curQueue[activeQueueIndexRef.current]
          : null;
      if (lastItem?.text === cleaned || activeItem?.text === cleaned) {
        flashQueueToast("已在队列中");
        return false;
      }

      const nextItem: QuickReadQueueItem = {
        id: `qr-q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: cleaned,
        voice,
        lang,
        status: "queued",
      };
      const nextQueue = [...curQueue, nextItem];
      queueRef.current = nextQueue;
      setQueue(nextQueue);
      const pendingCount = Math.max(
        0,
        nextQueue.length - 1 - Math.max(0, activeQueueIndexRef.current)
      );
      flashQueueToast(`+1 已排队 (待播 ${pendingCount})`);
      resizeForState(viewStateRef.current, undefined, nextQueue.length);

      if (autoSave && settingsRef.current.autoSaveHistory) {
        quickReadSendToMainBridge({
          text: cleaned,
          voice,
          detectedLang: lang,
          focusMain: false,
          autoSynthesize: false,
        }).catch(() => {});
      }
      return true;
    },
    [flashQueueToast, resizeForState]
  );

  const applySelectionPayload = useCallback(
    (payload: QuickReadSelectionPayload) => {
      if (!payload?.text?.trim()) return;
      if (payload.id && lastPayloadIdRef.current === payload.id) return;
      if (payload.id) {
        lastPayloadIdRef.current = payload.id;
      }

      const curSettings = settingsRef.current;
      const resolved = resolveVoiceForText(payload.text, curSettings);
      const isActivelyBusy =
        viewStateRef.current === "synthesizing" ||
        (viewStateRef.current === "playing" && !isPausedRef.current);

      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }

      // Continuous selection auto-queue: never interrupt active reading when queueMode === "queue"
      if (isActivelyBusy && curSettings.queueMode !== "interrupt") {
        enqueueSelection(payload.text, resolved.voice, resolved.lang, true);
        return;
      }

      synthSeqRef.current += 1;
      stopAudio();
      setSelectedText(payload.text);
      setDetectedLang(resolved.lang);
      setActiveVoice(resolved.voice);
      setErrorMsg("");

      if (payload.autoPlay) {
        void startSynthesis(payload.text, resolved.voice, resolved.lang);
      } else if (payload.trigger === "shortcut") {
        setViewState("menu");
        resizeForState("menu", false, queueRef.current.length);
      } else {
        setViewState("orb");
        resizeForState("orb", false, queueRef.current.length);
      }
    },
    [enqueueSelection, resizeForState, startSynthesis, stopAudio]
  );

  const applySelectionPayloadRef = useRef(applySelectionPayload);
  const handleCloseRef = useRef(handleClose);
  const stopAudioRef = useRef(stopAudio);
  useEffect(() => {
    applySelectionPayloadRef.current = applySelectionPayload;
    handleCloseRef.current = handleClose;
    stopAudioRef.current = stopAudio;
  }, [applySelectionPayload, handleClose, stopAudio]);

  // Load initial settings, local voice display names, hydrate latest selection & subscribe to Tauri events (mount-only)
  useEffect(() => {
    const refreshLocalNames = () => {
      listLocalVoicesBridge()
        .then((profiles) => {
          const map: Record<string, string> = {};
          for (const p of profiles) {
            map[p.id] = p.name;
            map[`local:${p.id}`] = p.name;
          }
          setLocalVoiceNames(map);
        })
        .catch(() => {});
    };
    refreshLocalNames();

    getQuickReadSettingsBridge()
      .then((s) => {
        setSettings(s);
        settingsRef.current = s;
        return getQuickReadLatestSelectionBridge();
      })
      .then((latest) => {
        if (latest) {
          applySelectionPayloadRef.current(latest);
        }
      })
      .catch(() => {});

    let unlistenSel: (() => void) | null = null;
    let unlistenSettings: (() => void) | null = null;
    let unlistenDismiss: (() => void) | null = null;
    let unlistenNotice: (() => void) | null = null;

    listen<QuickReadSelectionPayload>("quick-read:selection", (event) => {
      applySelectionPayloadRef.current(event.payload);
    }).then((fn) => {
      unlistenSel = fn;
    });

    listen<string>("quick-read:notice", (event) => {
      const msg = (event.payload || "").trim();
      if (!msg) return;
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      synthSeqRef.current += 1;
      stopAudioRef.current();
      setNoticeMsg(msg);
      setViewState("notice");
      quickReadResizeWindowBridge(320, 56).catch(() => {});
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        handleCloseRef.current();
      }, 3600);
    }).then((fn) => {
      unlistenNotice = fn;
    });

    listen<QuickReadSettings>("quick-read:settings-updated", (event) => {
      setSettings(event.payload);
      if (
        event.payload.zhVoice?.startsWith("local:") ||
        event.payload.enVoice?.startsWith("local:")
      ) {
        refreshLocalNames();
      }
    }).then((fn) => {
      unlistenSettings = fn;
    });

    listen("quick-read:dismiss", () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      synthSeqRef.current += 1;
      stopAudioRef.current();
      setViewState("orb");
    }).then((fn) => {
      unlistenDismiss = fn;
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      unlistenSel?.();
      unlistenNotice?.();
      unlistenSettings?.();
      unlistenDismiss?.();
      window.removeEventListener("keydown", onKeyDown);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      stopAudioRef.current();
    };
  }, []);

  const handleOrbPrimaryClick = async () => {
    // Always fetch the latest selection from backend first so we never read stale React state
    // if the WebView event arrived slightly late or while backgrounded.
    let text = selectedText.trim();
    const latest = await getQuickReadLatestSelectionBridge().catch(() => null);
    if (latest?.text?.trim()) {
      text = latest.text.trim();
    }
    if (!text) return;

    const resolved = resolveVoiceForText(text, settingsRef.current);
    const voice = resolved.voice;
    const lang = resolved.lang;
    setSelectedText(text);
    setActiveVoice(voice);
    setDetectedLang(lang);

    if (settingsRef.current.clickMode === "menu") {
      setViewState("menu");
      resizeForState("menu");
    } else {
      void startSynthesis(text, voice, lang);
    }
  };

  const handleOpenMenu = async () => {
    const latest = await getQuickReadLatestSelectionBridge().catch(() => null);
    if (latest?.text?.trim()) {
      const freshText = latest.text.trim();
      if (freshText !== selectedText.trim()) {
        const resolved = resolveVoiceForText(freshText, settingsRef.current);
        setSelectedText(freshText);
        setActiveVoice(resolved.voice);
        setDetectedLang(resolved.lang);
      }
    }
    setViewState("menu");
    resizeForState("menu");
  };

  const handleTogglePlayPause = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.ended || currentTime >= duration - 0.05) {
      audio.currentTime = 0;
      setIsPaused(false);
      quickReadSetPlayingStateBridge(true).catch(() => {});
      void audio.play();
      return;
    }
    if (audio.paused) {
      setIsPaused(false);
      quickReadSetPlayingStateBridge(true).catch(() => {});
      void audio.play();
    } else {
      audio.pause();
      setIsPaused(true);
      quickReadSetPlayingStateBridge(false).catch(() => {});
    }
  };

  const handleToggleQueueDrawer = () => {
    const next = !queueDrawerOpenRef.current;
    queueDrawerOpenRef.current = next;
    setQueueDrawerOpen(next);
    resizeForState(viewStateRef.current, next, queueRef.current.length);
  };

  const handleToggleQueueMode = () => {
    const cur = settingsRef.current;
    const nextMode: "queue" | "interrupt" =
      cur.queueMode === "interrupt" ? "queue" : "interrupt";
    const nextSettings: QuickReadSettings = {
      ...cur,
      queueMode: nextMode,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    updateQuickReadSettingsBridge(nextSettings).catch(() => {});
    flashQueueToast(nextMode === "queue" ? "已切换：自动排队" : "已切换：立即打断");
  };

  const handlePlayNextInQueue = () => {
    const nextIdx = activeQueueIndexRef.current + 1;
    if (nextIdx >= 0 && nextIdx < queueRef.current.length) {
      const nextItem = queueRef.current[nextIdx];
      void startSynthesis(nextItem.text, nextItem.voice, nextItem.lang, nextIdx);
    }
  };

  const handleJumpQueueItem = (idx: number) => {
    const item = queueRef.current[idx];
    if (!item) return;
    void startSynthesis(item.text, item.voice, item.lang, idx);
  };

  const handleRemoveQueueItem = (idx: number) => {
    const cur = queueRef.current;
    if (idx < 0 || idx >= cur.length) return;
    const nextQueue = cur.filter((_, i) => i !== idx);
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    if (idx < activeQueueIndexRef.current) {
      const shifted = activeQueueIndexRef.current - 1;
      activeQueueIndexRef.current = shifted;
      setActiveQueueIndex(shifted);
    } else if (idx === activeQueueIndexRef.current) {
      if (nextQueue.length === 0) {
        handleClose();
        return;
      }
      const nextPlayIdx = Math.min(idx, nextQueue.length - 1);
      const nextItem = nextQueue[nextPlayIdx];
      void startSynthesis(nextItem.text, nextItem.voice, nextItem.lang, nextPlayIdx);
    }
    resizeForState(viewStateRef.current, undefined, nextQueue.length);
  };

  const handleClearPendingQueue = () => {
    const activeIdx = activeQueueIndexRef.current;
    if (activeIdx < 0) return;
    const trimmed = queueRef.current.slice(0, activeIdx + 1);
    queueRef.current = trimmed;
    setQueue(trimmed);
    resizeForState(viewStateRef.current, undefined, trimmed.length);
  };

  const handleAddSelectedToQueueFromMenu = () => {
    if (!selectedText.trim()) return;
    const cur = queueRef.current;
    if (cur.length === 0) {
      void startSynthesis(selectedText, activeVoice, detectedLang);
      return;
    }
    enqueueSelection(selectedText, activeVoice, detectedLang, true);
    setViewState("playing");
    resizeForState("playing", true, queueRef.current.length);
    setQueueDrawerOpen(true);
    queueDrawerOpenRef.current = true;
  };

  const handleCycleSpeed = () => {
    const nextIdx = (speedIdxRef.current + 1) % SPEEDS.length;
    const nextSpeed = SPEEDS[nextIdx];
    speedIdxRef.current = nextIdx;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
    const nextSettings: QuickReadSettings = {
      ...settingsRef.current,
      playbackSpeed: nextSpeed,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    updateQuickReadSettingsBridge(nextSettings).catch(() => {});
  };

  const handleSwitchVoiceAndRead = (voice: string, lang: "zh" | "ja" | "ko" | "en") => {
    const cur = settingsRef.current;
    const nextSettings: QuickReadSettings = {
      ...cur,
      zhVoice: lang === "zh" ? voice : cur.zhVoice,
      enVoice: lang === "en" ? voice : cur.enVoice,
      jaVoice: lang === "ja" ? voice : cur.jaVoice,
      koVoice: lang === "ko" ? voice : cur.koVoice,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    updateQuickReadSettingsBridge(nextSettings).catch(() => {});
    void startSynthesis(selectedText, voice, lang);
  };

  const handleSendToMain = async () => {
    await quickReadSendToMainBridge({
      text: selectedText,
      voice: activeVoice,
      detectedLang,
      focusMain: true,
      autoSynthesize: false,
    });
    handleClose();
  };

  const writeExportViaRust = async (
    defaultFileName: string,
    filters: Array<{ name: string; extensions: string[] }>,
    payload: { contentText?: string; contentBase64?: string }
  ): Promise<string | null> => {
    const defaultDir =
      typeof window !== "undefined"
        ? (window.localStorage.getItem("ets-default-export-dir") || "").trim()
        : "";

    let directory = defaultDir;
    let fileName = defaultFileName;

    if (!directory) {
      const target = await saveDialog({
        defaultPath: defaultFileName,
        filters,
      });
      if (!target) return null;
      const lastSep = Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
      if (lastSep > 0) {
        directory = target.slice(0, lastSep);
        fileName = target.slice(lastSep + 1) || defaultFileName;
      } else {
        directory = ".";
        fileName = target;
      }
    }

    const exportedPath = await invoke<string>("export_file", {
      input: {
        directory,
        fileName,
        contentText: payload.contentText,
        contentBase64: payload.contentBase64,
      },
    });
    return exportedPath;
  };

  const handleQuickSaveText = async () => {
    const cleaned = selectedText.trim();
    if (!cleaned) return;
    try {
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
      const exportedPath = await writeExportViaRust(
        `quick-read-${detectedLang}-${stamp}.md`,
        [
          { name: "Markdown", extensions: ["md"] },
          { name: "Text", extensions: ["txt"] },
        ],
        { contentText: cleaned }
      );
      if (exportedPath) {
        void revealInFileManagerBridge(exportedPath);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setViewState("error");
      resizeForState("error");
    }
  };

  const handleQuickSaveMp3 = async () => {
    if (savingMp3) return;
    setSavingMp3(true);
    try {
      let b64 = audioBase64Ref.current;
      if (!b64) {
        const res = await quickReadSynthesizeBridge(
          selectedText,
          activeVoice,
          settings.rate || "+0%"
        );
        b64 = res.audioBase64;
        audioBase64Ref.current = b64;
      }
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
      const exportedPath = await writeExportViaRust(
        `quick-read-${detectedLang}-${stamp}.mp3`,
        [{ name: "MP3 Audio", extensions: ["mp3"] }],
        { contentBase64: b64 }
      );
      if (exportedPath) {
        void revealInFileManagerBridge(exportedPath);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setViewState("error");
      resizeForState("error");
    } finally {
      setSavingMp3(false);
    }
  };

  const handleStartDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
    };
    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4) {
        cleanup();
        getCurrentWindow().startDragging().catch(() => {});
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", cleanup, { once: true });
    window.addEventListener("blur", cleanup, { once: true });
  };

  const handleForceDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    getCurrentWindow().startDragging().catch(() => {});
  };

  const altVoice = getAlternateVoice(detectedLang, activeVoice);
  const progressPct = Math.min(100, (currentTime / Math.max(0.1, duration)) * 100);

  return (
    <div
      className="flex h-full w-full items-start justify-start bg-transparent p-1.5 select-none"
      onContextMenu={(e) => {
        e.preventDefault();
        if (viewState === "orb") void handleOpenMenu();
      }}
    >
      {/* 1. IDLE ORB */}
      {viewState === "orb" && (
        <div
          className="qr-surface flex h-10 items-center gap-1 rounded-full px-1.5 shadow-xl"
          onMouseDown={handleStartDrag}
        >
          <span
            onMouseDown={handleForceDrag}
            title="按住拖动悬浮球位置"
            className="flex h-6 w-4 cursor-grab items-center justify-center text-[var(--text-muted)] opacity-65 transition hover:opacity-100 active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
          <button
            type="button"
            onClick={() => void handleOrbPrimaryClick()}
            title={
              settings.clickMode === "direct"
                ? `点击立即朗读 (${shortVoiceLabel(activeVoice, localVoiceNames)})`
                : "展开快捷选项"
            }
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition hover:scale-105 active:scale-95"
            style={{
              backgroundColor: "var(--play-bg)",
              color: "var(--play-text)",
            }}
          >
            <AudioLines className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleOpenMenu()}
            title="更多选项"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="隐藏悬浮球 (Esc)"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* 2. ACTION MENU */}
      {viewState === "menu" && (
        <div className="qr-surface w-[216px] rounded-2xl p-1.5 text-xs shadow-2xl">
          <div
            onMouseDown={handleStartDrag}
            className="flex cursor-grab items-center justify-between px-2 py-1 text-[11px] text-[var(--text-muted)] active:cursor-grabbing"
            title="按住拖动位置"
          >
            <span className="flex items-center gap-1 truncate">
              <GripVertical className="h-3 w-3 shrink-0 opacity-70" />
              <span className="truncate">
                已选 {selectedText.length} 字 · {detectedLang.toUpperCase()}
              </span>
            </span>
            <button
              type="button"
              onClick={handleClose}
              className="rounded p-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            onClick={() => startSynthesis(selectedText, activeVoice, detectedLang)}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            <span className="flex items-center gap-2">
              <Play className="h-3.5 w-3.5" />
              立即朗读
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {shortVoiceLabel(activeVoice, localVoiceNames)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => handleSwitchVoiceAndRead(altVoice, detectedLang)}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span className="flex items-center gap-2">
              <Mic className="h-3.5 w-3.5" />
              换音色朗读
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {shortVoiceLabel(altVoice)}
            </span>
          </button>
          {queue.length > 0 && (
            <button
              type="button"
              onClick={handleAddSelectedToQueueFromMenu}
              className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                <ListPlus className="h-3.5 w-3.5" />
                加入朗读队列
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                #{queue.length + 1}
              </span>
            </button>
          )}
          <button
            type="button"
            data-allow-app-focus="true"
            onClick={handleSendToMain}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span className="flex items-center gap-2">
              <ArrowUpRight className="h-3.5 w-3.5" />
              发送到主窗口
            </span>
            <span className="text-[10px] text-[var(--text-muted)]">摘录</span>
          </button>
          <div className="my-1 h-px bg-[var(--border-subtle)]" />
          <button
            type="button"
            data-allow-app-focus="true"
            onClick={handleQuickSaveMp3}
            disabled={savingMp3}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <span className="flex items-center gap-2">
              {savingMp3 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              快速保存 MP3
            </span>
          </button>
          <button
            type="button"
            data-allow-app-focus="true"
            onClick={() => void handleQuickSaveText()}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span className="flex items-center gap-2">
              <FileText className="h-3.5 w-3.5" />
              下载文档 (.md)
            </span>
          </button>
        </div>
      )}

      {/* 3. SYNTHESIZING CAPSULE */}
      {viewState === "synthesizing" && (
        <div className="flex flex-col gap-1.5">
          <div
            className="qr-surface flex h-10 items-center gap-2 rounded-full px-2.5 text-xs shadow-xl"
            onMouseDown={handleStartDrag}
          >
            <span
              onMouseDown={handleForceDrag}
              title="按住拖动位置"
              className="flex h-6 w-3.5 cursor-grab items-center justify-center text-[var(--text-muted)] opacity-60 hover:opacity-100 active:cursor-grabbing"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-text)]" />
            <span className="font-medium text-[var(--text-primary)] whitespace-nowrap">
              合成中…
            </span>
            <span className="max-w-[78px] truncate text-[11px] text-[var(--text-muted)]">
              {shortVoiceLabel(activeVoice, localVoiceNames)}
            </span>
            {queue.length > 1 && (
              <button
                type="button"
                onClick={handleToggleQueueDrawer}
                title="查看朗读队列"
                className="flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-ctrl)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ListMusic className="h-3 w-3" />
                <span>
                  {Math.max(1, activeQueueIndex + 1)}/{queue.length}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              title="取消"
              className="ml-0.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {queueDrawerOpen && queue.length > 0 && (
            <div className="qr-surface w-[372px] rounded-2xl p-2 text-[11px] shadow-2xl">
              <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <ListMusic className="h-3.5 w-3.5 text-teal-400" />
                  <span>朗读队列 ({queue.length})</span>
                </span>
                <button
                  type="button"
                  onClick={handleToggleQueueMode}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-ctrl)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <Zap className="h-2.5 w-2.5" />
                  <span>{settings.queueMode === "interrupt" ? "立即打断" : "自动排队"}</span>
                </button>
              </div>
              <div className="max-h-[132px] space-y-1 overflow-y-auto pr-0.5">
                {queue.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 ${
                      idx === activeQueueIndex
                        ? "bg-[var(--nav-active-bg)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="w-4 shrink-0 font-mono text-[10px] opacity-70">
                      {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleJumpQueueItem(idx)}
                      className="min-w-0 flex-1 cursor-pointer truncate text-left"
                      title={item.text}
                    >
                      {item.text.replace(/\s+/g, " ")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveQueueItem(idx)}
                      className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:text-rose-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. PLAYING MINI CAPSULE */}
      {viewState === "playing" && (
        <div className="flex flex-col gap-1.5">
          <div
            className="qr-surface relative flex h-11 items-center gap-1.5 overflow-hidden rounded-full px-2 text-xs shadow-2xl"
            onMouseDown={handleStartDrag}
          >
            <span
              onMouseDown={handleForceDrag}
              title="按住拖动悬浮条位置"
              className="flex h-6 w-3.5 shrink-0 cursor-grab items-center justify-center text-[var(--text-muted)] opacity-60 transition hover:opacity-100 active:cursor-grabbing"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
            <button
              type="button"
              onClick={handleTogglePlayPause}
              title={isPaused ? "继续播放" : "暂停"}
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full transition hover:scale-105 active:scale-95"
              style={{
                backgroundColor: "var(--play-bg)",
                color: "var(--play-text)",
              }}
            >
              {isPaused ? (
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              ) : (
                <Pause className="h-3.5 w-3.5 fill-current" />
              )}
            </button>

            {/* Animated equalizer bars */}
            <div
              className="flex h-3.5 items-end gap-[2px] px-0.5"
              style={{ color: "var(--wave-played)" }}
            >
              {[0, 0.14, 0.28, 0.08, 0.22].map((delay, idx) => (
                <span
                  key={idx}
                  className={`qr-eq-bar w-[2px] h-full rounded-full bg-current ${
                    isPaused ? "paused" : ""
                  }`}
                  style={{ animationDelay: `${delay}s` }}
                />
              ))}
            </div>

            {queueToast ? (
              <span className="max-w-[110px] truncate rounded-full bg-teal-500/15 px-2 py-0.5 text-[10px] font-medium text-teal-400">
                {queueToast}
              </span>
            ) : (
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {formatSec(currentTime)}
              </span>
            )}

            <button
              type="button"
              onClick={handleCycleSpeed}
              title="切换倍速"
              className="cursor-pointer rounded-full border border-[var(--border-ctrl)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {SPEEDS[speedIdx]}x
            </button>

            {/* Queue toggle pill */}
            <button
              type="button"
              onClick={handleToggleQueueDrawer}
              title={
                settings.queueMode === "interrupt"
                  ? "朗读队列（当前：立即打断）"
                  : "朗读队列（当前：连续划词自动排队）"
              }
              className={`flex cursor-pointer items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] tabular-nums transition ${
                queueDrawerOpen || queue.length > 1
                  ? "border-teal-500/50 bg-teal-500/15 text-teal-400"
                  : "border-[var(--border-ctrl)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <ListMusic className="h-3 w-3" />
              <span>
                {Math.max(1, activeQueueIndex + 1)}/{Math.max(1, queue.length)}
              </span>
            </button>

            {activeQueueIndex >= 0 && activeQueueIndex + 1 < queue.length && (
              <button
                type="button"
                onClick={handlePlayNextInQueue}
                title="下一条排队内容"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            )}

            <button
              type="button"
              data-allow-app-focus="true"
              onClick={() => void handleQuickSaveMp3()}
              disabled={savingMp3}
              title="下载音频 (MP3)"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              {savingMp3 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              data-allow-app-focus="true"
              onClick={handleSendToMain}
              title="发送到主窗口（划词摘录）"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handleClose}
              title="停止并关闭"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>

            {/* Subtle bottom progress bar */}
            <div className="pointer-events-none absolute right-3 bottom-0 left-3 h-[2px] overflow-hidden rounded-full bg-[var(--wave-idle)]">
              <div
                className="h-full transition-all duration-150"
                style={{
                  width: `${progressPct}%`,
                  backgroundColor: "var(--wave-played)",
                }}
              />
            </div>
          </div>

          {queueDrawerOpen && (
            <div className="qr-surface w-[396px] rounded-2xl p-2 text-[11px] shadow-2xl">
              <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <ListMusic className="h-3.5 w-3.5 text-teal-400" />
                  <span>
                    连续划词队列 · {Math.max(1, activeQueueIndex + 1)}/{Math.max(1, queue.length)}
                  </span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleToggleQueueMode}
                    title="点击切换连续划词策略"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-ctrl)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Zap className="h-2.5 w-2.5 text-teal-400" />
                    <span>
                      {settings.queueMode === "interrupt" ? "立即打断" : "自动排队"}
                    </span>
                  </button>
                  {activeQueueIndex >= 0 && activeQueueIndex + 1 < queue.length && (
                    <button
                      type="button"
                      onClick={handleClearPendingQueue}
                      title="清空待播项"
                      className="inline-flex cursor-pointer items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-rose-400"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                      <span>清空待播</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="max-h-[132px] space-y-1 overflow-y-auto pr-0.5">
                {queue.map((item, idx) => {
                  const isCurrent = idx === activeQueueIndex;
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 transition ${
                        isCurrent
                          ? "bg-[var(--nav-active-bg)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          item.status === "playing" || item.status === "synthesizing"
                            ? "bg-teal-400"
                            : item.status === "done"
                              ? "bg-slate-500"
                              : item.status === "error"
                                ? "bg-rose-400"
                                : "bg-amber-400"
                        }`}
                      />
                      <span className="w-4 shrink-0 font-mono text-[10px] opacity-65">
                        {idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleJumpQueueItem(idx)}
                        className="min-w-0 flex-1 cursor-pointer truncate text-left"
                        title={item.text}
                      >
                        {item.text.replace(/\s+/g, " ")}
                      </button>
                      <span className="shrink-0 text-[9px] text-[var(--text-muted)]">
                        {shortVoiceLabel(item.voice, localVoiceNames)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueueItem(idx)}
                        title="移出队列"
                        className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 border-t border-[var(--border-subtle)] px-1 pt-1 text-[10px] text-[var(--text-muted)]">
                {settings.queueMode === "interrupt"
                  ? "当前为「立即打断」模式：新划选文字会立刻替换当前朗读。"
                  : "当前为「自动排队」模式：继续划选文字将自动追加到队列末尾无缝续播。"}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. ERROR PILL */}
      {viewState === "error" && (
        <div className="qr-surface flex h-10 items-center gap-2 rounded-full px-3 text-xs shadow-xl">
          <span className="max-w-[160px] truncate text-rose-400" title={errorMsg}>
            合成失败
          </span>
          <button
            type="button"
            onClick={() => startSynthesis(selectedText, activeVoice, detectedLang)}
            title="重试"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="关闭"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 6. NOTICE PILL (e.g. shortcut triggered with no selection / no permission) */}
      {viewState === "notice" && (
        <div
          className="qr-surface flex h-10 max-w-[306px] items-center gap-2 rounded-full px-3 text-[11px] shadow-xl"
          onMouseDown={handleStartDrag}
        >
          <span className="truncate text-[var(--text-primary)]" title={noticeMsg}>
            {noticeMsg}
          </span>
          <button
            type="button"
            onClick={handleClose}
            title="关闭"
            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
