import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FastForward,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Rewind,
  Scissors,
  SkipBack,
  Sparkles,
  Subtitles,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ShortVideoSubtitleCue } from "../lib/shortVideoPresets";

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
  onTogglePlay: () => void;
  onSeek: (sec: number, restartIfPlaying?: boolean) => void;
  onSelectBeat: (beatId: string, startSec: number) => void;
  onPlayBeat: (beatId: string, startSec: number) => void;
  onToggleVoiceMute: () => void;
  onAdjustBeatPause?: (beatId: string, pauseBeforeMs: number) => void;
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

      // Subtle center zero-line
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
  onTogglePlay,
  onSeek,
  onSelectBeat,
  onPlayBeat,
  onToggleVoiceMute,
  onAdjustBeatPause,
  onSynthesizeDirty,
}) => {
  const [zoom, setZoom] = useState(1);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  // Horizontal clip drag state to adjust inter-beat pause
  const [draggingBeat, setDraggingBeat] = useState<{
    beatId: string;
    startClientX: number;
    origPauseMs: number;
    previewPauseMs: number;
    moved: boolean;
  } | null>(null);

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

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const sec = clientXToSec(e.clientX);
    onSeek(sec, false);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sec = clientXToSec(e.clientX);
    setHoverSec(sec);
    if (isScrubbing) {
      onSeek(sec, false);
    }
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isScrubbing) {
      const sec = clientXToSec(e.clientX);
      setIsScrubbing(false);
      onSeek(sec, isPlaying);
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleBeatDragStart = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    if (beat.index === 0 || !onAdjustBeatPause) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingBeat({
      beatId: beat.id,
      startClientX: e.clientX,
      origPauseMs: beat.pauseBeforeMs,
      previewPauseMs: beat.pauseBeforeMs,
      moved: false,
    });
  };

  const handleBeatDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingBeat || !trackAreaRef.current) return;
    const dx = e.clientX - draggingBeat.startClientX;
    if (!draggingBeat.moved && Math.abs(dx) < 4) return;
    const areaW = Math.max(1, trackAreaRef.current.getBoundingClientRect().width);
    const deltaMs = Math.round(((dx / areaW) * safeDur) * 1000);
    const maxPause = silenceTrimEnabled ? silenceTrimMs : 1500;
    const nextPause = Math.max(0, Math.min(maxPause, draggingBeat.origPauseMs + deltaMs));
    setDraggingBeat((prev) =>
      prev ? { ...prev, previewPauseMs: nextPause, moved: true } : null,
    );
  };

  const handleBeatDragEnd = (
    e: React.PointerEvent<HTMLDivElement>,
    beat: ShortVideoTimelineBeat,
  ) => {
    if (!draggingBeat) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (draggingBeat.moved && onAdjustBeatPause) {
      onAdjustBeatPause(beat.id, draggingBeat.previewPauseMs);
    } else {
      onSelectBeat(beat.id, beat.startSec);
    }
    setDraggingBeat(null);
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

  const vuBars = 10;
  const activeVuBars = Math.round(Math.min(1, Math.max(0, liveLevel)) * vuBars);

  return (
    <div className="shrink-0 select-none border-t border-white/[0.08] bg-[#0e1014] text-zinc-200">
      {/* OPENFILM TRANSPORT BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#13161c] px-3.5 py-1.5">
        {/* Left: Transport Controls + Timecode + VU Meter */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0b0d11] p-0.5">
            <button
              type="button"
              onClick={() => onSeek(0, isPlaying)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100"
              title={isZh ? "回到开头" : "Back to start"}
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

          {/* Live OUT Peak VU Meter */}
          <div
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.06] bg-[#0b0d11] px-2 py-1 sm:flex"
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

          {/* Rate & Silence Trim Pills */}
          <span className="hidden rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-zinc-300 md:inline-flex">
            {rateBadge}
          </span>
          {silenceTrimEnabled && (
            <span className="hidden items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300 lg:inline-flex">
              <Scissors className="h-2.5 w-2.5" />
              {isZh ? `气口 ≤${silenceTrimMs}ms` : `Trim ≤${silenceTrimMs}ms`}
            </span>
          )}
        </div>

        {/* Right: Synth Progress / Dirty Action / Zoom */}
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

          <div className="flex items-center rounded-md border border-white/[0.08] bg-[#0b0d11] p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
              disabled={zoom <= 1}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
              title={isZh ? "缩小时间轴" : "Zoom out"}
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <span className="w-10 text-center font-mono text-[10px] text-zinc-400">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
              disabled={zoom >= 4}
              className="flex h-6 w-6 items-center justify-center rounded text-zinc-400 transition hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30"
              title={isZh ? "放大时间轴" : "Zoom in"}
            >
              <ZoomIn className="h-3 w-3" />
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => setZoom(1)}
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
              title={voiceMuted ? "Unmute" : "Mute"}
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
          className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[#0c0e12]"
        >
          <div
            ref={trackAreaRef}
            className="relative min-w-full"
            style={{ width: `${zoom * 100}%` }}
          >
            {/* TIME RULER */}
            <div
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerLeave={() => {
                if (!isScrubbing) setHoverSec(null);
              }}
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
              onClick={(e) => {
                const sec = clientXToSec(e.clientX);
                onSeek(sec, isPlaying);
              }}
              className="relative h-14 border-b border-white/[0.05] bg-[linear-gradient(to_bottom,rgba(255,255,255,0.015),transparent)]"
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
                    title={
                      zone.trimmed
                        ? isZh
                          ? `紧缩静音 (${zone.durationMs}ms)`
                          : `Trimmed Silence (${zone.durationMs}ms)`
                        : isZh
                          ? `自然停顿 (${zone.durationMs}ms)`
                          : `Natural Pause (${zone.durationMs}ms)`
                    }
                  >
                    <span className="truncate font-mono text-[8px] leading-none">
                      {zone.trimmed
                        ? isZh
                          ? "紧缩静音"
                          : "Trim"
                        : `${zone.durationMs}ms`}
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
                const peaks =
                  beat.peaks && beat.peaks.length > 0
                    ? beat.peaks
                    : fallbackPeaks(beat.text || beat.id);

                const waveColor = isDirty
                  ? "#fb923c"
                  : isSynth
                    ? "#facc15"
                    : "#38bdf8";

                return (
                  <div
                    key={beat.id}
                    onPointerDown={(e) => handleBeatDragStart(e, beat)}
                    onPointerMove={handleBeatDragMove}
                    onPointerUp={(e) => handleBeatDragEnd(e, beat)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectBeat(beat.id, beat.startSec);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onPlayBeat(beat.id, beat.startSec);
                    }}
                    className={`group absolute bottom-1 top-1 flex flex-col overflow-hidden rounded-md border transition ${
                      beat.index > 0 && onAdjustBeatPause
                        ? "cursor-grab active:cursor-grabbing"
                        : "cursor-pointer"
                    } ${
                      isDirty
                        ? "border-orange-500/80 bg-orange-500/14 shadow-[0_0_12px_rgba(249,115,22,0.18)]"
                        : isSelected
                          ? "border-sky-400/90 bg-sky-500/16 ring-1 ring-sky-400/40"
                          : "border-sky-500/40 bg-sky-500/10 hover:border-sky-400/70"
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={
                      isZh
                        ? `Beat ${beat.index + 1} · ${beat.label}（双击播放，拖拽微调段前静音）`
                        : `Beat ${beat.index + 1} · ${beat.label} (Double-click to play, drag to adjust pause)`
                    }
                  >
                    {/* Clip Top Label Bar */}
                    <div
                      className={`flex h-4 shrink-0 items-center justify-between gap-1 px-1.5 text-[9px] font-semibold ${
                        isDirty
                          ? "bg-orange-500/25 text-orange-200"
                          : "bg-sky-500/20 text-sky-200"
                      }`}
                    >
                      <span className="truncate">
                        Beat {beat.index + 1}
                        {beat.label ? ` · ${beat.label}` : ""}
                      </span>
                      {draggingBeat?.beatId === beat.id && draggingBeat.moved ? (
                        <span className="shrink-0 font-mono text-amber-200">
                          +{draggingBeat.previewPauseMs}ms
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
            </div>

            {/* TRACK T1: JIANYING / OPENFILM SMART SUBTITLE CUES */}
            <div
              onClick={(e) => {
                const sec = clientXToSec(e.clientX);
                onSeek(sec, isPlaying);
              }}
              className="relative h-10 bg-[#0b0d11]"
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
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(cue.startSec, isPlaying);
                    }}
                    className={`absolute bottom-1.5 top-1.5 flex items-center overflow-hidden rounded border px-1.5 text-left text-[10px] transition ${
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

            {/* FULL-HEIGHT PLAYHEAD NEEDLE */}
            <div
              className="pointer-events-none absolute bottom-0 top-0 z-30"
              style={{ left: `${playheadPct}%` }}
            >
              {/* Top Cap */}
              <div className="absolute -left-[5px] top-0 h-2.5 w-[11px] rounded-b-sm bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]" />
              {/* Vertical Line */}
              <div className="h-full w-[1.5px] -translate-x-[0.75px] bg-white shadow-[0_0_6px_rgba(249,115,22,0.5)]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
