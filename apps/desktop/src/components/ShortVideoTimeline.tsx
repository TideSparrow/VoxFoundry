import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  FastForward,
  Keyboard,
  Loader2,
  Maximize2,
  MousePointer2,
  Pause,
  Play,
  Redo2,
  Rewind,
  Scissors,
  SkipBack,
  Sparkles,
  Subtitles,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ShortVideoSubtitleCue } from "../lib/shortVideoPresets";

export type ShortVideoTimelineTool = "select" | "razor";

export interface ShortVideoTimelineBeat {
  id: string;
  index: number;
  label: string;
  text: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  pauseBeforeMs: number;
  status: "cached" | "dirty" | "synthesizing" | "idle";
  peaks?: number[];
}

interface ShortVideoTimelineProps {
  isZh: boolean;
  voiceLabel: string;
  rateBadge: string;
  totalDurationSec: number;
  playheadSec: number;
  isPlaying: boolean;
  isSynthesizing: boolean;
  synthProgress: { done: number; total: number } | null;
  liveLevel: number; // 0..1 from Web Audio AnalyserNode
  voiceMuted: boolean;
  silenceTrimEnabled: boolean;
  silenceTrimMs: number;
  beats: ShortVideoTimelineBeat[];
  subtitleCues: ShortVideoSubtitleCue[];
  activeBeatId: string | null;
  activeCueId: string | null;
  dirtyCount: number;
  tool: ShortVideoTimelineTool;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  onChangeTool: (tool: ShortVideoTimelineTool) => void;
  onChangeZoom: (zoom: number) => void;
  onTogglePlay: () => void;
  onSeek: (sec: number, restartIfPlaying?: boolean) => void;
  onSelectBeat: (beatId: string, startSec: number) => void;
  onPlayBeat: (beatId: string, startSec: number) => void;
  onToggleVoiceMute: () => void;
  onAdjustBeatPause?: (beatId: string, pauseBeforeMs: number) => void;
  onReorderBeat?: (fromIndex: number, toIndex: number) => void;
  onSplitAtPlayhead?: () => void;
  onSplitBeatAtTime?: (beatId: string, splitSec: number) => void;
  onDuplicateSelected?: () => void;
  onDeleteSelected?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenShortcuts?: () => void;
  onSynthesizeDirty: () => void;
}

function fmtTimecode(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const centis = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

function fmtRulerMark(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

/** Deterministic speech-like placeholder peaks when a beat hasn't been synthesized yet. */
function fallbackPeaks(seedText: string, count = 72): number[] {
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= i * 2654435761;
    h = Math.imul(h, 1597334677);
    const v = ((h >>> 0) % 1000) / 1000;
    const envelope = Math.sin((i / count) * Math.PI);
    const phrasePulse = 0.45 + 0.55 * Math.abs(Math.sin(i * 0.42 + (h & 7)));
    out.push(Math.max(0.08, Math.min(0.95, v * 0.72 * envelope * phrasePulse + 0.12)));
  }
  return out;
}

/** High-DPI mirrored DAW waveform canvas for a single beat clip (OpenFilm NLE style). */
const ClipWaveformCanvas: React.FC<{
  peaks: number[];
  color: string;
  muted?: boolean;
}> = React.memo(({ peaks, color, muted }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const midY = rect.height / 2;
      const maxAmp = rect.height * 0.43;
      const barCount = Math.max(14, Math.floor(rect.width / 2.6));
      const step = rect.width / barCount;

      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(rect.width, midY);
      ctx.stroke();

      ctx.fillStyle = muted ? "rgba(161,161,170,0.35)" : color;
      for (let i = 0; i < barCount; i++) {
        const idx = Math.min(
          peaks.length - 1,
          Math.floor((i / barCount) * peaks.length),
        );
        const amp = Math.max(1.2, peaks[idx] * maxAmp);
        const x = i * step;
        const w = Math.max(1.2, step - 1);
        ctx.fillRect(x, midY - amp, w, amp * 2);
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [peaks, color, muted]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
    </div>
  );
});

/** High-DPI Time Ruler canvas that adapts tick spacing to zoom level. */
const TimeRulerCanvas: React.FC<{
  totalDurationSec: number;
  zoom: number;
}> = React.memo(({ totalDurationSec, zoom }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const dur = Math.max(1, totalDurationSec);
      const pxPerSec = rect.width / dur;

      const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60];
      const majorStep =
        candidates.find((c) => c * pxPerSec >= 68) ??
        candidates[candidates.length - 1];
      const minorDivs = majorStep >= 10 ? 5 : majorStep >= 2 ? 4 : 2;
      const minorStep = majorStep / minorDivs;

      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.fillStyle = "rgba(161,161,170,0.78)";
      ctx.font =
        "500 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.textBaseline = "top";

      const maxSteps = Math.ceil(dur / minorStep);
      for (let i = 0; i <= maxSteps; i++) {
        const t = i * minorStep;
        if (t > dur + 0.001) break;
        const x = Math.round(t * pxPerSec) + 0.5;
        const isMajor = i % minorDivs === 0;
        ctx.beginPath();
        ctx.moveTo(x, isMajor ? rect.height - 10 : rect.height - 5);
        ctx.lineTo(x, rect.height);
        ctx.stroke();

        if (isMajor && x < rect.width - 28) {
          ctx.fillText(fmtRulerMark(t), x + 3, 4);
        }
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [totalDurationSec, zoom]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none block h-full w-full"
    />
  );
});

export const ShortVideoTimeline: React.FC<ShortVideoTimelineProps> = ({
  isZh,
  voiceLabel,
  rateBadge,
  totalDurationSec,
  playheadSec,
  isPlaying,
  isSynthesizing,
  synthProgress,
  liveLevel,
  voiceMuted,
  silenceTrimEnabled,
  silenceTrimMs,
  beats,
  subtitleCues,
  activeBeatId,
  activeCueId,
  dirtyCount,
  tool,
  zoom,
  canUndo,
  canRedo,
  onChangeTool,
  onChangeZoom,
  onTogglePlay,
  onSeek,
  onSelectBeat,
  onPlayBeat,
  onToggleVoiceMute,
  onAdjustBeatPause,
  onReorderBeat,
  onSplitAtPlayhead,
  onSplitBeatAtTime,
  onDuplicateSelected,
  onDeleteSelected,
  onUndo,
  onRedo,
  onOpenShortcuts,
  onSynthesizeDirty,
}) => {
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  // Beat drag interaction: either "reorder" (drag body) or "pause-trim" (drag left handle)
  const [dragOp, setDragOp] = useState<
    | {
        mode: "pause-trim";
        beatId: string;
        startClientX: number;
        origPauseMs: number;
        previewPauseMs: number;
        offsetPx: number;
        moved: boolean;
      }
    | {
        mode: "reorder";
        beatId: string;
        fromIndex: number;
        startClientX: number;
        offsetPx: number;
        targetIndex: number;
        moved: boolean;
      }
    | null
  >(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackAreaRef = useRef<HTMLDivElement | null>(null);

  const safeDur = Math.max(1, totalDurationSec);
  const playheadPct = Math.min(100, Math.max(0, (playheadSec / safeDur) * 100));

  const clientXToSec = useCallback(
    (clientX: number): number => {
      const area = trackAreaRef.current;
      if (!area) return 0;
      const rect = area.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return Number((ratio * safeDur).toFixed(3));
    },
    [safeDur],
  );

  // Auto-scroll timeline to follow playhead when zoomed in
  useEffect(() => {
    if (!isPlaying || zoom <= 1) return;
    const scroller = scrollRef.current;
    const area = trackAreaRef.current;
    if (!scroller || !area) return;
    const playheadX = (playheadSec / safeDur) * area.offsetWidth;
    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth;
    if (playheadX > viewRight - 48 || playheadX < viewLeft + 24) {
      scroller.scrollLeft = Math.max(0, playheadX - scroller.clientWidth * 0.25);
    }
  }, [isPlaying, playheadSec, safeDur, zoom]);

  const handleScrubStart = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const sec = clientXToSec(e.clientX);
    onSeek(sec, false);
  };

  const handleScrubMove = (e: React.PointerEvent<HTMLElement>) => {
    const sec = clientXToSec(e.clientX);
    setHoverSec(sec);
    if (isScrubbing) {
      onSeek(sec, false);
    }
  };

  const handleScrubEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (isScrubbing) {
      const sec = clientXToSec(e.clientX);
      setIsScrubbing(false);
      onSeek(sec, isPlaying);
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Start dragging the left pause-trim handle (0ms..3000ms)
  const handlePauseTrimStart = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    if (tool === "razor" || beat.index === 0 || !onAdjustBeatPause) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragOp({
      mode: "pause-trim",
      beatId: beat.id,
      startClientX: e.clientX,
      origPauseMs: beat.pauseBeforeMs,
      previewPauseMs: beat.pauseBeforeMs,
      offsetPx: 0,
      moved: false,
    });
  };

  const handlePauseTrimMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOp || dragOp.mode !== "pause-trim" || !trackAreaRef.current) return;
    const dx = e.clientX - dragOp.startClientX;
    if (!dragOp.moved && Math.abs(dx) < 3) return;
    const areaW = Math.max(1, trackAreaRef.current.getBoundingClientRect().width);
    const deltaMs = Math.round((dx / areaW) * safeDur * 1000);
    // Allow generous 0..3000ms pause adjustment regardless of auto-trim cap
    const nextPause = Math.max(0, Math.min(3000, dragOp.origPauseMs + deltaMs));
    const effectiveDx = ((nextPause - dragOp.origPauseMs) / 1000 / safeDur) * areaW;
    setDragOp({
      ...dragOp,
      previewPauseMs: nextPause,
      offsetPx: effectiveDx,
      moved: true,
    });
  };

  const handlePauseTrimEnd = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    if (!dragOp || dragOp.mode !== "pause-trim") return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragOp.moved && onAdjustBeatPause) {
      onAdjustBeatPause(beat.id, dragOp.previewPauseMs);
    }
    setDragOp(null);
  };

  // Start dragging beat body to reorder beats (or razor-cut when in razor mode)
  const handleBeatPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    e.stopPropagation();
    if (tool === "razor") {
      const cutSec = clientXToSec(e.clientX);
      onSplitBeatAtTime?.(beat.id, cutSec);
      return;
    }
    if (!onReorderBeat || beats.length <= 1) {
      onSelectBeat(beat.id, beat.startSec);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragOp({
      mode: "reorder",
      beatId: beat.id,
      fromIndex: beat.index,
      startClientX: e.clientX,
      offsetPx: 0,
      targetIndex: beat.index,
      moved: false,
    });
  };

  const handleBeatPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setHoverSec(clientXToSec(e.clientX));
    if (!dragOp || dragOp.mode !== "reorder") return;
    const dx = e.clientX - dragOp.startClientX;
    if (!dragOp.moved && Math.abs(dx) < 6) return;
    const sec = clientXToSec(e.clientX);
    // Determine target insertion index by comparing cursor sec against beat midpoints
    let targetIdx = beats.length - 1;
    for (let i = 0; i < beats.length; i++) {
      const mid = (beats[i].startSec + beats[i].endSec) / 2;
      if (sec < mid) {
        targetIdx = i;
        break;
      }
    }
    setDragOp({
      ...dragOp,
      offsetPx: dx,
      targetIndex: targetIdx,
      moved: true,
    });
  };

  const handleBeatPointerUp = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    if (!dragOp || dragOp.mode !== "reorder") return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragOp.moved && onReorderBeat && dragOp.targetIndex !== dragOp.fromIndex) {
      onReorderBeat(dragOp.fromIndex, dragOp.targetIndex);
    } else if (!dragOp.moved) {
      onSelectBeat(beat.id, beat.startSec);
    }
    setDragOp(null);
  };

  const handleTimelineWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      e.preventDefault();
      const next = Math.max(
        1,
        Math.min(4, Number((zoom + (e.deltaY < 0 ? 0.25 : -0.25)).toFixed(2))),
      );
      onChangeZoom(next);
    }
  };

  // Precompute silence / transition gaps between consecutive beats
  const silenceZones = useMemo(() => {
    const zones: Array<{
      id: string;
      startSec: number;
      endSec: number;
      durationMs: number;
      trimmed: boolean;
    }> = [];
    for (let i = 1; i < beats.length; i++) {
      const prev = beats[i - 1];
      const cur = beats[i];
      if (cur.startSec > prev.endSec + 0.01) {
        zones.push({
          id: `gap-${prev.id}-${cur.id}`,
          startSec: prev.endSec,
          endSec: cur.startSec,
          durationMs: Math.round((cur.startSec - prev.endSec) * 1000),
          trimmed: silenceTrimEnabled,
        });
      }
    }
    return zones;
  }, [beats, silenceTrimEnabled]);

  // Compute orange drop indicator position when reordering
  const reorderIndicatorPct = useMemo(() => {
    if (!dragOp || dragOp.mode !== "reorder" || !dragOp.moved) return null;
    if (dragOp.targetIndex === dragOp.fromIndex) return null;
    const targetBeat = beats[dragOp.targetIndex];
    if (!targetBeat) return null;
    const edgeSec =
      dragOp.targetIndex > dragOp.fromIndex ? targetBeat.endSec : targetBeat.startSec;
    return Math.min(99.5, Math.max(0.2, (edgeSec / safeDur) * 100));
  }, [dragOp, beats, safeDur]);

  const vuBars = 10;
  const activeVuBars = Math.round(Math.min(1, Math.max(0, liveLevel)) * vuBars);

  return (
    <div className="shrink-0 select-none border-t border-white/[0.08] bg-[#0e1014] text-zinc-200">
      {/* OPENFILM TRANSPORT + NLE TOOL BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#13161c] px-3.5 py-1.5">
        {/* Left: Transport Controls + Timecode + NLE Editing Tools */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0b0d11] p-0.5">
            <button
              type="button"
              onClick={() => onSeek(0, isPlaying)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={isZh ? "回到开头 (Home / 0)" : "Back to start (Home / 0)"}
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, playheadSec - 5), isPlaying)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={isZh ? "后退 5 秒" : "Rewind 5s"}
            >
              <Rewind className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={isSynthesizing}
              className="flex h-7 w-8 items-center justify-center rounded-md bg-orange-500 text-white shadow-sm transition hover:bg-orange-400 disabled:opacity-50"
              title={isZh ? "播放 / 暂停 (Space)" : "Play / Pause (Space)"}
            >
              {isSynthesizing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSeek(Math.min(safeDur, playheadSec + 5), isPlaying)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={isZh ? "快进 5 秒" : "Forward 5s"}
            >
              <FastForward className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Timecode readout */}
          <div className="flex items-center gap-1.5 rounded-md border border-white/[0.06] bg-[#0b0d11] px-2.5 py-1 font-mono text-[11px]">
            <span className="font-semibold text-orange-400">
              {fmtTimecode(playheadSec)}
            </span>
            <span className="text-zinc-600">/</span>
            <span className="text-zinc-400">{fmtTimecode(safeDur)}</span>
          </div>

          {/* OpenFilm NLE Edit Tools: Select / Razor / Split / Duplicate / Delete / Undo / Redo */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[#0b0d11] p-0.5">
            <button
              type="button"
              onClick={() => onChangeTool("select")}
              title={isZh ? "选择 / 拖拽排序与调停顿 (V)" : "Select / Drag & Trim (V)"}
              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[10px] font-medium transition ${
                tool === "select"
                  ? "bg-orange-500/20 text-orange-300 ring-1 ring-orange-500/40"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
            >
              <MousePointer2 className="h-3 w-3" />
              <span className="hidden md:inline">{isZh ? "选择" : "Select"}</span>
              <kbd className="rounded bg-black/30 px-1 font-mono text-[9px]">V</kbd>
            </button>
            <button
              type="button"
              onClick={() => onChangeTool("razor")}
              title={isZh ? "剃刀剪切工具：点击片段一刀切分 (C)" : "Razor Cut Tool (C)"}
              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[10px] font-medium transition ${
                tool === "razor"
                  ? "bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/40"
                  : "text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              }`}
            >
              <Scissors className="h-3 w-3" />
              <span className="hidden md:inline">{isZh ? "剃刀" : "Razor"}</span>
              <kbd className="rounded bg-black/30 px-1 font-mono text-[9px]">C</kbd>
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => onSplitAtPlayhead?.()}
              title={isZh ? "在播放头处分割分镜 (S / ⌘B)" : "Split Beat at Playhead (S / ⌘B)"}
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
            >
              <Scissors className="h-3 w-3 text-amber-400" />
              <span className="hidden lg:inline">{isZh ? "分割" : "Split"}</span>
              <kbd className="rounded bg-black/30 px-1 font-mono text-[9px]">S</kbd>
            </button>
            <button
              type="button"
              disabled={!activeBeatId}
              onClick={() => onDuplicateSelected?.()}
              title={isZh ? "复制选中分镜 (⌘D)" : "Duplicate Selected (⌘D)"}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
            >
              <Copy className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!activeBeatId || beats.length <= 1}
              onClick={() => onDeleteSelected?.()}
              title={isZh ? "删除选中分镜 (Delete)" : "Delete Selected (Delete)"}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-30"
            >
              <Trash2 className="h-3 w-3" />
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-white/10" />
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => onUndo?.()}
              title={isZh ? "撤销 (⌘Z)" : "Undo (⌘Z)"}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
            >
              <Undo2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={() => onRedo?.()}
              title={isZh ? "重做 (⇧⌘Z)" : "Redo (⇧⌘Z)"}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
            >
              <Redo2 className="h-3 w-3" />
            </button>
          </div>

          {/* Live OUT Peak VU Meter */}
          <div
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.06] bg-[#0b0d11] px-2 py-1 xl:flex"
            title={isZh ? "实时电平表 (OUT)" : "Live Output Level (OUT)"}
          >
            <span className="font-mono text-[9px] font-semibold tracking-wider text-zinc-500">
              OUT
            </span>
            <div className="flex items-end gap-[2px]">
              {Array.from({ length: vuBars }).map((_, idx) => {
                const lit = idx < activeVuBars;
                const colorClass =
                  idx >= 8
                    ? "bg-rose-500"
                    : idx >= 6
                      ? "bg-amber-400"
                      : "bg-emerald-400";
                return (
                  <span
                    key={idx}
                    className={`h-2.5 w-1 rounded-[1px] transition-opacity duration-75 ${
                      lit ? `${colorClass} opacity-100` : "bg-zinc-800 opacity-60"
                    }`}
                  />
                );
              })}
            </div>
          </div>

          {silenceTrimEnabled && (
            <span className="hidden items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300 2xl:inline-flex">
              <Scissors className="h-2.5 w-2.5" />
              {isZh ? `气口 ≤${silenceTrimMs}ms` : `Trim ≤${silenceTrimMs}ms`}
            </span>
          )}
        </div>

        {/* Right: Synth Progress / Dirty Action / Shortcuts / Zoom */}
        <div className="flex items-center gap-2">
          {synthProgress && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-orange-500/30 bg-orange-500/10 px-2 py-1 font-mono text-[10px] text-orange-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              {synthProgress.done}/{synthProgress.total}
            </span>
          )}

          {dirtyCount > 0 && !isSynthesizing && (
            <button
              type="button"
              onClick={onSynthesizeDirty}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-orange-500/40 bg-orange-500/15 px-2.5 text-[11px] font-medium text-orange-300 transition hover:bg-orange-500/25"
            >
              <Sparkles className="h-3 w-3" />
              <span>
                {isZh
                  ? `重合成改动段 (${dirtyCount})`
                  : `Render Modified (${dirtyCount})`}
              </span>
            </button>
          )}

          {onOpenShortcuts && (
            <button
              type="button"
              onClick={onOpenShortcuts}
              title={isZh ? "查看快捷键 (?)" : "Keyboard Shortcuts (?)"}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#0b0d11] px-2 text-[10px] text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
            >
              <Keyboard className="h-3 w-3" />
              <span className="hidden sm:inline">{isZh ? "快捷键" : "Keys"}</span>
              <kbd className="rounded bg-white/10 px-1 font-mono text-[9px]">?</kbd>
            </button>
          )}

          <div className="flex items-center rounded-md border border-white/[0.08] bg-[#0b0d11] p-0.5">
            <button
              type="button"
              onClick={() => onChangeZoom(Math.max(1, Number((zoom - 0.5).toFixed(1))))}
              disabled={zoom <= 1}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
              title={isZh ? "缩小时间轴 (-)" : "Zoom out (-)"}
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <span className="w-10 text-center font-mono text-[10px] text-zinc-400">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => onChangeZoom(Math.min(4, Number((zoom + 0.5).toFixed(1))))}
              disabled={zoom >= 4}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
              title={isZh ? "放大时间轴 (+)" : "Zoom in (+)"}
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => onChangeZoom(1)}
                className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
                title={isZh ? "适配全长" : "Fit timeline"}
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* MULTITRACK TIMELINE BODY (A1 Voiceover + T1 Smart Subtitles) */}
      <div className="flex overflow-hidden">
        {/* FIXED LEFT TRACK HEADERS */}
        <div className="w-48 shrink-0 border-r border-white/[0.07] bg-[#13161c]">
          {/* Ruler corner */}
          <div className="flex h-[24px] items-center justify-between border-b border-white/[0.06] px-3 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            <span>{isZh ? "时间轴轨道" : "TRACKS"}</span>
            <span className="font-mono text-[9px] text-zinc-600">OPENFILM</span>
          </div>

          {/* A1 Voiceover Track Header */}
          <div className="flex h-14 items-center justify-between border-b border-white/[0.05] px-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-3 w-1 shrink-0 rounded-full bg-sky-400" />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-semibold text-zinc-100">
                  {isZh ? "A1 口播干声" : "A1 Voiceover"}
                </div>
                <div className="truncate font-mono text-[9px] text-zinc-500">
                  {rateBadge} · {voiceLabel}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleVoiceMute}
              className={`rounded p-1 transition ${
                voiceMuted
                  ? "bg-rose-500/20 text-rose-400"
                  : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
              }`}
              title={voiceMuted ? "Unmute (M)" : "Mute (M)"}
            >
              {voiceMuted ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {/* T1 Smart Subtitles Track Header */}
          <div className="flex h-10 items-center justify-between px-3">
            <div className="flex min-w-0 items-center gap-2">
              <Subtitles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-zinc-200">
                  {isZh ? "T1 智能字幕 (剪映联动)" : "T1 Smart Captions"}
                </div>
              </div>
            </div>
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] text-zinc-400">
              {subtitleCues.length}
            </span>
          </div>
        </div>

        {/* SCROLLABLE TIMELINE LANES */}
        <div
          ref={scrollRef}
          onWheel={handleTimelineWheel}
          className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[#0c0e12]"
        >
          <div
            ref={trackAreaRef}
            onPointerLeave={() => {
              if (!isScrubbing && !dragOp) setHoverSec(null);
            }}
            className="relative min-w-full"
            style={{ width: `${zoom * 100}%` }}
          >
            {/* TIME RULER */}
            <div
              onPointerDown={handleScrubStart}
              onPointerMove={handleScrubMove}
              onPointerUp={handleScrubEnd}
              className="relative h-[24px] cursor-ew-resize border-b border-white/[0.06] bg-[#11141a]"
            >
              <TimeRulerCanvas totalDurationSec={safeDur} zoom={zoom} />
              {hoverSec !== null && (
                <div
                  className="pointer-events-none absolute top-0.5 z-20 -translate-x-1/2 rounded bg-zinc-900/95 px-1.5 py-0.5 font-mono text-[9px] text-orange-300 shadow ring-1 ring-white/10"
                  style={{ left: `${(hoverSec / safeDur) * 100}%` }}
                >
                  {fmtTimecode(hoverSec)}
                </div>
              )}
            </div>

            {/* TRACK A1: VOICEOVER BEATS + SILENCE TRIM ZONES */}
            <div
              onPointerDown={handleScrubStart}
              onPointerMove={handleScrubMove}
              onPointerUp={handleScrubEnd}
              className={`relative h-14 border-b border-white/[0.05] bg-[linear-gradient(to_bottom,rgba(255,255,255,0.015),transparent)] ${
                tool === "razor" ? "cursor-crosshair" : "cursor-default"
              }`}
            >
              {/* Silence / Transition Gap Overlays */}
              {silenceZones.map((zone) => {
                const leftPct = (zone.startSec / safeDur) * 100;
                const widthPct = Math.max(
                  0.6,
                  ((zone.endSec - zone.startSec) / safeDur) * 100,
                );
                return (
                  <div
                    key={zone.id}
                    className={`pointer-events-none absolute bottom-1 top-1 flex flex-col items-center justify-start overflow-hidden rounded border-x px-0.5 pt-0.5 ${
                      zone.trimmed
                        ? "border-amber-500/40 bg-amber-500/12 text-amber-300"
                        : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  >
                    <span className="truncate font-mono text-[8px] leading-none">
                      {`${zone.durationMs}ms`}
                    </span>
                  </div>
                );
              })}

              {/* Beat Audio Clips */}
              {beats.map((beat) => {
                const leftPct = (beat.startSec / safeDur) * 100;
                const widthPct = Math.max(
                  2,
                  ((beat.endSec - beat.startSec) / safeDur) * 100,
                );
                const isDirty = beat.status === "dirty";
                const isSynth = beat.status === "synthesizing";
                const isSelected = activeBeatId === beat.id;
                const isReorderingThis =
                  dragOp?.mode === "reorder" && dragOp.beatId === beat.id && dragOp.moved;
                const isTrimmingThis =
                  dragOp?.mode === "pause-trim" && dragOp.beatId === beat.id && dragOp.moved;

                const peaks =
                  beat.peaks && beat.peaks.length > 0
                    ? beat.peaks
                    : fallbackPeaks(beat.text || beat.id);

                const waveColor = isDirty
                  ? "#fb923c"
                  : isSynth
                    ? "#facc15"
                    : "#38bdf8";

                const translateX = isReorderingThis
                  ? dragOp.offsetPx
                  : isTrimmingThis
                    ? dragOp.offsetPx
                    : 0;

                return (
                  <div
                    key={beat.id}
                    onPointerDown={(e) => handleBeatPointerDown(e, beat)}
                    onPointerMove={handleBeatPointerMove}
                    onPointerUp={(e) => handleBeatPointerUp(e, beat)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (tool === "select") {
                        onPlayBeat(beat.id, beat.startSec);
                      }
                    }}
                    className={`group absolute bottom-1 top-1 flex flex-col overflow-hidden rounded-md border ${
                      tool === "razor"
                        ? "cursor-crosshair"
                        : beats.length > 1
                          ? "cursor-grab active:cursor-grabbing"
                          : "cursor-pointer"
                    } ${
                      isReorderingThis
                        ? "z-30 opacity-80 shadow-xl ring-2 ring-orange-400"
                        : isTrimmingThis
                          ? "z-20 ring-2 ring-amber-400"
                          : isDirty
                            ? "border-orange-500/80 bg-orange-500/14 shadow-[0_0_12px_rgba(249,115,22,0.18)]"
                            : isSelected
                              ? "border-sky-400/90 bg-sky-500/16 ring-1 ring-sky-400/40"
                              : "border-sky-500/40 bg-sky-500/10 hover:border-sky-400/70"
                    }`}
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      transform: translateX ? `translateX(${translateX}px)` : undefined,
                    }}
                    title={
                      tool === "razor"
                        ? isZh
                          ? "点击此处一刀分割分镜"
                          : "Click to split beat here"
                        : isZh
                          ? `Beat ${beat.index + 1} · ${beat.label}（拖拽主体调整顺序，拖拽左侧把手调整停顿，双击播放）`
                          : `Beat ${beat.index + 1} · ${beat.label} (Drag body to reorder, drag left edge to adjust pause, double-click to play)`
                    }
                  >
                    {/* Left Edge Pause-Trim Handle (for non-first beats in Select mode) */}
                    {tool === "select" && beat.index > 0 && onAdjustBeatPause && (
                      <div
                        onPointerDown={(e) => handlePauseTrimStart(e, beat)}
                        onPointerMove={handlePauseTrimMove}
                        onPointerUp={(e) => handlePauseTrimEnd(e, beat)}
                        className="absolute bottom-0 left-0 top-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-center bg-transparent transition hover:bg-amber-400/30"
                        title={
                          isZh
                            ? "左右拖拽调整段前气口停顿 (0~3000ms)"
                            : "Drag to adjust pause before beat (0-3000ms)"
                        }
                      >
                        <span className="h-5 w-[2px] rounded-full bg-white/30 transition group-hover:bg-amber-300" />
                      </div>
                    )}

                    {/* Clip Top Label Bar */}
                    <div
                      className={`flex h-4 shrink-0 items-center justify-between gap-1 px-2 text-[9px] font-semibold ${
                        isDirty
                          ? "bg-orange-500/25 text-orange-200"
                          : "bg-sky-500/20 text-sky-200"
                      }`}
                    >
                      <span className="truncate">
                        Beat {beat.index + 1}
                        {beat.label ? ` · ${beat.label}` : ""}
                      </span>
                      {isTrimmingThis ? (
                        <span className="shrink-0 rounded bg-amber-500/30 px-1 font-mono text-amber-200">
                          停顿 {dragOp.previewPauseMs}ms
                        </span>
                      ) : isSynth ? (
                        <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
                      ) : isDirty ? (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-400" />
                      ) : null}
                    </div>

                    {/* Mirrored Waveform Canvas */}
                    <div className="relative flex-1 px-1 py-0.5">
                      <ClipWaveformCanvas
                        peaks={peaks}
                        color={waveColor}
                        muted={voiceMuted}
                      />
                    </div>
                  </div>
                );
              })}

              {/* Orange Drop Insertion Indicator when dragging to reorder */}
              {reorderIndicatorPct !== null && (
                <div
                  className="pointer-events-none absolute bottom-0 top-0 z-40 w-[3px] -translate-x-1/2 rounded-full bg-orange-400 shadow-[0_0_10px_rgba(251,146,60,0.9)]"
                  style={{ left: `${reorderIndicatorPct}%` }}
                />
              )}
            </div>

            {/* TRACK T1: JIANYING / OPENFILM SMART SUBTITLE CUES */}
            <div
              onPointerDown={handleScrubStart}
              onPointerMove={handleScrubMove}
              onPointerUp={handleScrubEnd}
              className={`relative h-10 bg-[#0b0d11] ${
                tool === "razor" ? "cursor-crosshair" : ""
              }`}
            >
              {subtitleCues.map((cue) => {
                const leftPct = (cue.startSec / safeDur) * 100;
                const widthPct = Math.max(
                  1.5,
                  ((cue.endSec - cue.startSec) / safeDur) * 100,
                );
                const isActive = activeCueId === cue.id;
                return (
                  <button
                    key={cue.id}
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      if (tool === "razor") {
                        onSplitBeatAtTime?.(cue.beatId, clientXToSec(e.clientX));
                        return;
                      }
                      onSeek(cue.startSec, isPlaying);
                    }}
                    className={`absolute bottom-1.5 top-1.5 flex items-center overflow-hidden rounded border px-1.5 text-left text-[10px] transition ${
                      tool === "razor" ? "cursor-crosshair" : "cursor-pointer"
                    } ${
                      isActive
                        ? "border-amber-400 bg-amber-500/25 font-medium text-amber-100 shadow-[0_0_8px_rgba(251,191,36,0.2)]"
                        : "border-white/[0.1] bg-white/[0.04] text-zinc-300 hover:border-amber-400/50 hover:bg-white/[0.08]"
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${fmtTimecode(cue.startSec)} – ${fmtTimecode(cue.endSec)}\n${cue.text}`}
                  >
                    <span className="truncate">{cue.rawText}</span>
                  </button>
                );
              })}
            </div>

            {/* RAZOR HOVER GUIDE LINE */}
            {tool === "razor" && hoverSec !== null && (
              <div
                className="pointer-events-none absolute bottom-0 top-[24px] z-30 w-[1.5px] -translate-x-1/2 bg-rose-500/90 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                style={{ left: `${(hoverSec / safeDur) * 100}%` }}
              />
            )}

            {/* FULL-HEIGHT DRAGGABLE PLAYHEAD NEEDLE */}
            <div
              className="pointer-events-none absolute bottom-0 top-0 z-30"
              style={{ left: `${playheadPct}%` }}
            >
              {/* Draggable Top Cap */}
              <div
                onPointerDown={handleScrubStart}
                onPointerMove={handleScrubMove}
                onPointerUp={handleScrubEnd}
                className="pointer-events-auto absolute -left-[6px] top-0 h-3 w-[13px] cursor-ew-resize rounded-b-sm bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)] transition hover:bg-orange-300"
                title={isZh ? "拖拽定位播放头" : "Drag playhead"}
              />
              {/* Vertical Line */}
              <div className="h-full w-[1.5px] -translate-x-[0.75px] bg-white shadow-[0_0_6px_rgba(249,115,22,0.5)]" />
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM INTERACTION HINT BAR */}
      <div className="flex items-center justify-between border-t border-white/[0.05] bg-[#101318] px-3.5 py-1 text-[10px] text-zinc-500">
        <span>
          {tool === "razor"
            ? isZh
              ? "剃刀模式：点击 A1/T1 任意位置一刀拆分分镜 · 按 V 切回选择工具"
              : "Razor mode: Click anywhere on A1/T1 to split beat · Press V for Select tool"
            : isZh
              ? "拖拽片段主体调整顺序 · 拖拽左边缘把手调气口停顿 · 按 S 分割 · ⌘D 复制 · Space 播放 · ⌘+滚轮缩放"
              : "Drag clip body to reorder · Drag left edge for pause · S to split · ⌘D duplicate · Space play · ⌘+Scroll zoom"}
        </span>
        <span className="font-mono text-zinc-600">
          {tool === "razor" ? "RAZOR (C)" : "SELECT (V)"}
        </span>
      </div>
    </div>
  );
};
