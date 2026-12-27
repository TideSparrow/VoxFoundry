import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FastForward,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  Plus,
  Rewind,
  SkipBack,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { LocaleCode } from "../i18n/locales";
import {
  PODCAST_SFX_PRESETS,
  type PodcastBgmPresetId,
  type PodcastSfxClip,
  type PodcastSfxPresetId,
  type PodcastTimelineSegment,
} from "../lib/podcastAudioEngine";

export interface TimelineClipMeta {
  segment: PodcastTimelineSegment;
  index: number;
  speakerName: string;
  text: string;
  isCached: boolean;
  isSynthesizing: boolean;
  peaks?: number[];
}

export interface SpeakerTrackMeta {
  id: string;
  name: string;
  color: string;
  muted: boolean;
}

interface PodcastTimelineProps {
  locale: LocaleCode;
  isZh: boolean;
  totalDurationSec: number;
  playheadSec: number;
  isPlaying: boolean;
  isPreparingPlay: boolean;
  synthProgress: { done: number; total: number } | null;
  liveLevel: number; // 0..1 from Web Audio AnalyserNode
  speakerTracks: SpeakerTrackMeta[];
  bgmMuted: boolean;
  bgmPreset: PodcastBgmPresetId;
  bgmDuckDb: number;
  bgmPeaks?: number[];
  sfxClips: PodcastSfxClip[];
  sfxMuted: boolean;
  clips: TimelineClipMeta[];
  activeTurnId: string | null;
  cachedCount: number;
  totalTurnCount: number;
  onTogglePlay: () => void;
  onSeek: (sec: number, restartIfPlaying?: boolean) => void;
  onSelectClip: (itemId: string, startSec: number) => void;
  onPlayClip: (itemId: string, startSec: number) => void;
  onToggleSpeakerMute: (roleId: string) => void;
  onToggleBgmMute: () => void;
  onToggleSfxMute: () => void;
  onAddSfxClip: (presetId: PodcastSfxPresetId, atSec: number) => void;
  onMoveSfxClip: (clipId: string, newStartSec: number) => void;
  onDeleteSfxClip: (clipId: string) => void;
  onPreviewSfxPreset?: (presetId: PodcastSfxPresetId) => void;
  onPreviewSfxClip?: (clip: PodcastSfxClip) => void;
  onDropBgmFile?: (file: File) => void;
  onDropSfxFile?: (file: File, atSec: number) => void;
  onSynthesizeAll: () => void;
  onAdjustPause?: (itemId: string, pauseBeforeMs: number) => void;
  onReorderClip?: (fromItemId: string, toItemId: string) => void;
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

/** High-DPI mirrored DAW waveform canvas for a single audio clip. */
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
      const maxAmp = rect.height * 0.44;
      const barCount = Math.max(12, Math.floor(rect.width / 2.5));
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
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full block" />
    </div>
  );
});

/** High-DPI Time Ruler canvas that adapts tick spacing to zoom level. */
const TimeRulerCanvas: React.FC<{
  totalDurationSec: number;
  widthPx: number;
}> = React.memo(({ totalDurationSec, widthPx }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || widthPx <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const height = 26;
    canvas.width = Math.round(widthPx * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, widthPx, height);

    const pxPerSec = widthPx / Math.max(1, totalDurationSec);
    // Choose clean major/minor tick intervals based on pixel density
    let majorSec = 5;
    let minorSec = 1;
    if (pxPerSec >= 65) {
      majorSec = 2;
      minorSec = 0.5;
    } else if (pxPerSec >= 32) {
      majorSec = 5;
      minorSec = 1;
    } else if (pxPerSec >= 12) {
      majorSec = 10;
      minorSec = 2;
    } else {
      majorSec = 30;
      minorSec = 5;
    }

    ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, Monaco, monospace';
    ctx.textBaseline = "top";

    for (let s = 0; s <= totalDurationSec + 0.001; s += minorSec) {
      const x = Math.round(s * pxPerSec) + 0.5;
      const isMajor = Math.abs(s % majorSec) < 0.001 || Math.abs((s % majorSec) - majorSec) < 0.001;
      ctx.strokeStyle = isMajor
        ? "rgba(255,255,255,0.22)"
        : "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? 12 : 18);
      ctx.lineTo(x, height);
      ctx.stroke();

      if (isMajor && x < widthPx - 28) {
        ctx.fillStyle = "rgba(161,161,170,0.85)";
        ctx.fillText(fmtRulerMark(s), x + 4, 3);
      }
    }
  }, [totalDurationSec, widthPx]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${widthPx}px`, height: "26px" }}
      className="block pointer-events-none"
    />
  );
});

export const PodcastTimeline: React.FC<PodcastTimelineProps> = ({
  locale,
  isZh,
  totalDurationSec,
  playheadSec,
  isPlaying,
  isPreparingPlay,
  synthProgress,
  liveLevel,
  speakerTracks,
  bgmMuted,
  bgmPreset,
  bgmDuckDb,
  bgmPeaks,
  sfxClips,
  sfxMuted,
  clips,
  activeTurnId,
  cachedCount,
  totalTurnCount,
  onTogglePlay,
  onSeek,
  onSelectClip,
  onPlayClip,
  onToggleSpeakerMute,
  onToggleBgmMute,
  onToggleSfxMute,
  onAddSfxClip,
  onMoveSfxClip,
  onDeleteSfxClip,
  onPreviewSfxPreset,
  onPreviewSfxClip,
  onDropBgmFile,
  onDropSfxFile,
  onSynthesizeAll,
  onAdjustPause,
  onReorderClip,
}) => {
  const scrollWrapRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(800);
  const [zoom, setZoom] = useState(1); // 1 = fit to viewport, up to 4x
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);

  // Horizontal clip drag state (adjust pauseBeforeMs or drag past another clip to reorder)
  const [draggingClip, setDraggingClip] = useState<{
    itemId: string;
    startClientX: number;
    deltaPx: number;
    moved: boolean;
    targetReorderId: string | null;
    previewPauseMs: number | null;
  } | null>(null);

  // SFX picker popover (anchored to exact clicked button or double-clicked lane position)
  const [sfxMenuPos, setSfxMenuPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [sfxDragOver, setSfxDragOver] = useState(false);
  const [bgmDragOver, setBgmDragOver] = useState(false);
  const [draggingSfx, setDraggingSfx] = useState<{
    clipId: string;
    startClientX: number;
    origStartSec: number;
    deltaPx: number;
    previewStartSec: number;
  } | null>(null);

  const openSfxMenuAt = useCallback((clientX: number, clientY: number) => {
    const menuW = 232;
    const menuH = 290;
    const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, clientX - menuW / 2));
    const y = Math.max(12, clientY - menuH - 10);
    setSfxMenuPos({ x, y });
  }, []);

  useEffect(() => {
    const el = scrollWrapRef.current;
    if (!el) return;
    const update = () => setViewportWidth(Math.max(320, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const timelineWidthPx = useMemo(
    () => Math.max(viewportWidth, Math.round(viewportWidth * zoom)),
    [viewportWidth, zoom],
  );

  const secToX = useCallback(
    (sec: number) =>
      (Math.max(0, Math.min(totalDurationSec, sec)) / Math.max(0.1, totalDurationSec)) *
      timelineWidthPx,
    [totalDurationSec, timelineWidthPx],
  );

  const clientXToSec = useCallback(
    (clientX: number, targetEl: HTMLElement) => {
      const rect = targetEl.getBoundingClientRect();
      const x = Math.max(0, Math.min(timelineWidthPx, clientX - rect.left));
      return (x / Math.max(1, timelineWidthPx)) * totalDurationSec;
    },
    [timelineWidthPx, totalDurationSec],
  );

  const handlePointerDownScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const sec = clientXToSec(e.clientX, e.currentTarget);
    onSeek(sec, false);
  };

  const handlePointerMoveScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(timelineWidthPx, e.clientX - rect.left));
    const sec = (x / Math.max(1, timelineWidthPx)) * totalDurationSec;
    setHoverX(x);
    setHoverSec(sec);
    if (isScrubbing) {
      onSeek(sec, false);
    }
  };

  const handlePointerUpScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setIsScrubbing(false);
    const sec = clientXToSec(e.clientX, e.currentTarget);
    onSeek(sec, isPlaying);
  };

  // Clip horizontal drag handlers: drag slightly to adjust gap/pause, or drag past another clip to reorder
  const handleClipPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClipMeta,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingClip({
      itemId: clip.segment.itemId,
      startClientX: e.clientX,
      deltaPx: 0,
      moved: false,
      targetReorderId: null,
      previewPauseMs: null,
    });
  };

  const handleClipPointerMove = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClipMeta,
  ) => {
    if (!draggingClip || draggingClip.itemId !== clip.segment.itemId) return;
    e.stopPropagation();
    const deltaPx = e.clientX - draggingClip.startClientX;
    const moved = draggingClip.moved || Math.abs(deltaPx) >= 5;
    if (!moved) return;

    const pxPerSec = timelineWidthPx / Math.max(0.1, totalDurationSec);
    const deltaSec = deltaPx / Math.max(1, pxPerSec);
    const draggedCenterSec =
      clip.segment.startSec + clip.segment.durationSec / 2 + deltaSec;

    // Check if dragged past another clip's midpoint to reorder
    let targetReorderId: string | null = null;
    for (const other of clips) {
      if (other.segment.itemId === clip.segment.itemId) continue;
      const otherMid = other.segment.startSec + other.segment.durationSec / 2;
      if (
        (clip.index < other.index && draggedCenterSec > otherMid) ||
        (clip.index > other.index && draggedCenterSec < otherMid)
      ) {
        targetReorderId = other.segment.itemId;
      }
    }

    // Compute adjusted pauseBeforeMs (Turn #1 supports intro delay >= 0; later turns support negative crosstalk/overlap!)
    let previewPauseMs: number | null = null;
    if (!targetReorderId) {
      if (clip.index === 0) {
        const currentIntroMs = Math.round(clip.segment.startSec * 1000);
        previewPauseMs = Math.max(
          0,
          Math.min(5000, Math.round((currentIntroMs + deltaSec * 1000) / 50) * 50),
        );
      } else {
        const prevClip = clips[clip.index - 1];
        const currentGapMs = Math.round(
          (clip.segment.startSec - prevClip.segment.endSec) * 1000,
        );
        // Allow overlapping up to 75% of the previous clip's duration (max -2500ms)
        const minOverlapMs = -Math.min(
          2500,
          Math.round(prevClip.segment.durationSec * 750),
        );
        previewPauseMs = Math.max(
          minOverlapMs,
          Math.min(4000, Math.round((currentGapMs + deltaSec * 1000) / 50) * 50),
        );
      }
    }

    setDraggingClip({
      itemId: clip.segment.itemId,
      startClientX: draggingClip.startClientX,
      deltaPx,
      moved: true,
      targetReorderId,
      previewPauseMs,
    });
  };

  const handleClipPointerUp = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClipMeta,
  ) => {
    if (!draggingClip || draggingClip.itemId !== clip.segment.itemId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (draggingClip.moved) {
      if (draggingClip.targetReorderId && onReorderClip) {
        onReorderClip(clip.segment.itemId, draggingClip.targetReorderId);
      } else if (draggingClip.previewPauseMs !== null && onAdjustPause) {
        onAdjustPause(clip.segment.itemId, draggingClip.previewPauseMs);
      }
    } else {
      onSelectClip(clip.segment.itemId, clip.segment.startSec);
    }
    setDraggingClip(null);
  };

  // Compute SVG polyline points for the continuous BGM Ducking Automation Envelope
  const duckingCurvePath = useMemo(() => {
    if (bgmPreset === "none") return "";
    const h = 34;
    const idleY = 7; // higher = louder (intro / pause / outro)
    // Map duckDb (-28..-6) to lower Y position inside track (16..28)
    const duckNorm = Math.max(0, Math.min(1, (-bgmDuckDb - 6) / 22));
    const duckY = Math.round(14 + duckNorm * 14);

    const activeSpeech = clips
      .filter((c) => !c.segment.muted)
      .map((c) => ({ start: c.segment.startSec, end: c.segment.endSec }))
      .sort((a, b) => a.start - b.start);

    const pts: [number, number][] = [[0, idleY]];
    for (const sp of activeSpeech) {
      const rampInStart = Math.max(0, sp.start - 0.12);
      const rampInEnd = Math.min(totalDurationSec, sp.start + 0.08);
      const rampOutStart = Math.min(totalDurationSec, sp.end + 0.05);
      const rampOutEnd = Math.min(totalDurationSec, sp.end + 0.42);
      pts.push([secToX(rampInStart), idleY]);
      pts.push([secToX(rampInEnd), duckY]);
      pts.push([secToX(rampOutStart), duckY]);
      pts.push([secToX(rampOutEnd), idleY]);
    }
    pts.push([timelineWidthPx, idleY]);

    // Build SVG path
    return pts
      .map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${Math.min(h - 2, y)}`)
      .join(" ");
  }, [bgmPreset, bgmDuckDb, clips, totalDurationSec, secToX, timelineWidthPx]);

  const playheadX = secToX(playheadSec);

  const meterBars = 14;
  const activeBars = Math.round(Math.min(1, liveLevel * 1.65) * meterBars);

  return (
    <div className="flex flex-col border-t border-white/[0.08] bg-[#101216] select-none">
      {/* STUDIO TRANSPORT BAR (OpenFilm / NLE Style) */}
      <div className="flex h-10 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#14171d] px-3">
        {/* Left: Transport Controls + Timecode */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSeek(0, isPlaying)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-100"
            title={isZh ? "回到开头" : "Jump to start"}
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSeek(Math.max(0, playheadSec - 5), isPlaying)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-100"
            title={isZh ? "后退 5 秒" : "Back 5s"}
          >
            <Rewind className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            disabled={isPreparingPlay}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition ${
              isPlaying
                ? "bg-amber-500 text-zinc-950 hover:bg-amber-400"
                : "bg-teal-500 text-zinc-950 hover:bg-teal-400"
            } disabled:cursor-wait disabled:opacity-80`}
            title={isZh ? "播放 / 暂停 (Space)" : "Play / Pause (Space)"}
          >
            {isPreparingPlay ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {synthProgress
                    ? isZh
                      ? `合成中 ${synthProgress.done}/${synthProgress.total}`
                      : `Rendering ${synthProgress.done}/${synthProgress.total}`
                    : isZh
                      ? "准备中…"
                      : "Preparing…"}
                </span>
              </>
            ) : isPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5 fill-current" />
                <span>{isZh ? "暂停" : "Pause"}</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{isZh ? "播放混音" : "Play Mix"}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              onSeek(Math.min(totalDurationSec, playheadSec + 5), isPlaying)
            }
            className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.07] hover:text-zinc-100"
            title={isZh ? "前进 5 秒" : "Forward 5s"}
          >
            <FastForward className="h-3.5 w-3.5" />
          </button>

          {/* Crisp Tabular-Nums Timecode */}
          <div className="ml-2 flex items-center gap-1 rounded-md border border-white/[0.07] bg-[#0c0e12] px-2.5 py-1 font-mono text-[11px] tabular-nums">
            <span className="font-semibold text-zinc-100">
              {fmtTimecode(playheadSec)}
            </span>
            <span className="text-zinc-600">/</span>
            <span className="text-zinc-400">
              {fmtTimecode(totalDurationSec)}
            </span>
          </div>
        </div>

        {/* Center: Live Audio Level Meter (VU) */}
        <div className="hidden items-center gap-2 md:flex">
          <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            OUT
          </span>
          <div className="flex h-3 items-center gap-[2px] rounded bg-[#0b0d10] px-1.5 py-0.5 border border-white/[0.06]">
            {Array.from({ length: meterBars }).map((_, i) => {
              const lit = i < activeBars;
              const segColor =
                i >= meterBars - 2
                  ? "bg-rose-500"
                  : i >= meterBars - 5
                    ? "bg-amber-400"
                    : "bg-emerald-400";
              return (
                <span
                  key={i}
                  className={`h-2 w-1.5 rounded-[1px] transition-opacity duration-75 ${
                    lit ? segColor : "bg-white/[0.07]"
                  }`}
                />
              );
            })}
          </div>
        </div>

        {/* Right: Add SFX + Pre-Render All + Timeline Zoom */}
        <div className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (sfxMenuPos) {
                setSfxMenuPos(null);
              } else {
                const r = e.currentTarget.getBoundingClientRect();
                openSfxMenuAt(r.left + r.width / 2, r.top);
              }
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-fuchsia-500/35 bg-fuchsia-500/12 px-2.5 text-[11px] font-medium text-fuchsia-200 transition hover:bg-fuchsia-500/22"
            title={
              isZh
                ? "在当前播放头位置添加播客音效"
                : "Insert a sound effect at the playhead"
            }
          >
            <Plus className="h-3 w-3" />
            <span>{isZh ? "添加音效" : "Add SFX"}</span>
          </button>

          {cachedCount < totalTurnCount && (
            <button
              type="button"
              onClick={onSynthesizeAll}
              disabled={isPreparingPlay}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-teal-500/35 bg-teal-500/10 px-2.5 text-[11px] font-medium text-teal-300 transition hover:bg-teal-500/20 disabled:opacity-50"
            >
              {isPreparingPlay ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>
                {isZh
                  ? `预合成全部 (${cachedCount}/${totalTurnCount})`
                  : `Render All (${cachedCount}/${totalTurnCount})`}
              </span>
            </button>
          )}

          <div className="flex items-center rounded-md border border-white/[0.08] bg-[#0c0e12] p-0.5">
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

      {/* MULTITRACK TIMELINE BODY */}
      <div className="flex overflow-hidden">
        {/* FIXED LEFT TRACK HEADERS */}
        <div className="w-42 shrink-0 border-r border-white/[0.07] bg-[#13161c]">
          {/* Ruler corner */}
          <div className="flex h-[26px] items-center justify-between border-b border-white/[0.06] px-3 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            <span>{isZh ? "音轨" : "TRACKS"}</span>
            <span className="font-mono text-[9px] text-zinc-600">SPACE</span>
          </div>

          {/* Dynamic Speaker Track Headers (1 per speaker in voiceCast) */}
          {speakerTracks.map((track, tIdx) => {
            const trackClipCount = clips.filter(
              (c) =>
                c.segment.roleId === track.id ||
                (tIdx === 0 &&
                  !speakerTracks.some((st) => st.id === c.segment.roleId)),
            ).length;
            return (
              <div
                key={track.id}
                className="flex h-12 items-center justify-between border-b border-white/[0.05] px-3"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-1 shrink-0 rounded-full"
                    style={{ backgroundColor: track.color }}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium text-zinc-200">
                      {track.name}
                    </div>
                    <div className="font-mono text-[9px] text-zinc-500">
                      A{tIdx + 1} · {trackClipCount} {isZh ? "段" : "clips"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleSpeakerMute(track.id)}
                  className={`rounded p-1 transition ${
                    track.muted
                      ? "bg-rose-500/20 text-rose-400"
                      : "text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"
                  }`}
                  title={track.muted ? "Unmute" : "Mute"}
                >
                  {track.muted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            );
          })}

          {/* Track 3 Header: BGM */}
          <div className="flex h-10 items-center justify-between border-b border-white/[0.05] px-3">
            <div className="flex min-w-0 items-center gap-2">
              <Music className="h-3 w-3 shrink-0 text-indigo-400" />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-zinc-200">
                  {isZh ? "BGM 自动压低" : "BGM Ducking"}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleBgmMute}
              className={`rounded p-1 transition ${
                bgmMuted || bgmPreset === "none"
                  ? "bg-rose-500/20 text-rose-400"
                  : "text-indigo-400 hover:bg-white/[0.07]"
              }`}
              title={bgmMuted ? "Unmute BGM" : "Mute BGM"}
            >
              {bgmMuted || bgmPreset === "none" ? (
                <VolumeX className="h-3.5 w-3.5" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          {/* Track 4 Header: SFX */}
          <div className="flex h-9 items-center justify-between px-3">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-3 w-3 shrink-0 text-fuchsia-400" />
              <div className="min-w-0">
                <div className="truncate text-[11px] font-medium text-zinc-200">
                  {isZh ? `音效轨 (${sfxClips.length})` : `SFX (${sfxClips.length})`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (sfxMenuPos) {
                    setSfxMenuPos(null);
                  } else {
                    const r = e.currentTarget.getBoundingClientRect();
                    openSfxMenuAt(r.left + 80, r.top);
                  }
                }}
                className="rounded p-1 text-fuchsia-300 transition hover:bg-fuchsia-500/20"
                title={isZh ? "在播放头位置添加音效" : "Add SFX at playhead"}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleSfxMute}
                className={`rounded p-1 transition ${
                  sfxMuted
                    ? "bg-rose-500/20 text-rose-400"
                    : "text-fuchsia-400 hover:bg-white/[0.07]"
                }`}
                title={sfxMuted ? "Unmute SFX" : "Mute SFX"}
              >
                {sfxMuted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* SCROLLABLE TIMELINE LANES + SCRUBBABLE RULER */}
        <div
          ref={scrollWrapRef}
          className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[#0d0f13]"
        >
          <div
            style={{ width: `${timelineWidthPx}px` }}
            className="relative cursor-ew-resize"
            onPointerDown={handlePointerDownScrub}
            onPointerMove={handlePointerMoveScrub}
            onPointerUp={handlePointerUpScrub}
            onPointerLeave={() => {
              if (!isScrubbing) setHoverSec(null);
            }}
          >
            {/* Hover Timecode Tooltip */}
            {hoverSec !== null && (
              <div
                className="pointer-events-none absolute top-0.5 z-30 -translate-x-1/2 rounded bg-zinc-900/95 px-1.5 py-0.5 font-mono text-[9px] text-zinc-200 shadow border border-white/15"
                style={{ left: `${Math.max(24, Math.min(timelineWidthPx - 24, hoverX))}px` }}
              >
                {fmtTimecode(hoverSec)}
              </div>
            )}

            {/* Ruler Row */}
            <div className="h-[26px] border-b border-white/[0.06] bg-[#12151b]">
              <TimeRulerCanvas
                totalDurationSec={totalDurationSec}
                widthPx={timelineWidthPx}
              />
            </div>

            {/* Dynamic Speaker Track Lanes (1 per speaker in voiceCast) */}
            {speakerTracks.map((track, tIdx) => {
              const trackClips = clips.filter(
                (c) =>
                  c.segment.roleId === track.id ||
                  (tIdx === 0 &&
                    !speakerTracks.some((st) => st.id === c.segment.roleId)),
              );
              return (
                <div
                  key={track.id}
                  className="relative h-12 border-b border-white/[0.05]"
                >
                  {trackClips.map((clip) => {
                    const left = secToX(clip.segment.startSec);
                    const width = Math.max(
                      28,
                      secToX(clip.segment.endSec) - left,
                    );
                    const selected = activeTurnId === clip.segment.itemId;
                    const isDraggingThis =
                      draggingClip?.itemId === clip.segment.itemId &&
                      draggingClip.moved;
                    const isDropTarget =
                      draggingClip?.targetReorderId === clip.segment.itemId;
                    return (
                      <div
                        key={clip.segment.itemId}
                        onPointerDown={(e) => handleClipPointerDown(e, clip)}
                        onPointerMove={(e) => handleClipPointerMove(e, clip)}
                        onPointerUp={(e) => handleClipPointerUp(e, clip)}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onPlayClip(clip.segment.itemId, clip.segment.startSec);
                        }}
                        style={{
                          left: `${left}px`,
                          width: `${width}px`,
                          transform: isDraggingThis
                            ? `translateX(${draggingClip.deltaPx}px)`
                            : undefined,
                          borderColor: isDropTarget
                            ? "#ffffff"
                            : isDraggingThis || selected
                              ? track.color
                              : `${track.color}66`,
                          backgroundColor: isDraggingThis
                            ? `${track.color}42`
                            : selected
                              ? `${track.color}2b`
                              : `${track.color}1a`,
                        }}
                        className={`absolute top-1 bottom-1 flex flex-col overflow-hidden rounded-[6px] border select-none ${
                          isDraggingThis
                            ? "z-30 cursor-grabbing shadow-lg"
                            : isDropTarget
                              ? "z-20 ring-1 ring-white/70"
                              : selected
                                ? "z-10 cursor-grab"
                                : "cursor-grab hover:brightness-110"
                        } ${track.muted ? "opacity-35" : ""}`}
                        title={`${clip.speakerName}: ${clip.text} (${isZh ? "拖拽调整停顿/重叠或顺序 · 双击试听" : "Drag to move/overlap/reorder · Double-click to play"})`}
                      >
                        {isDraggingThis && (
                          <div
                            className="pointer-events-none absolute right-1 bottom-1 z-30 rounded border bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[9px]"
                            style={{
                              color: track.color,
                              borderColor: `${track.color}66`,
                            }}
                          >
                            {draggingClip.targetReorderId
                              ? isZh
                                ? "松手交换顺序"
                                : "Drop to reorder"
                              : draggingClip.previewPauseMs !== null
                                ? draggingClip.previewPauseMs < 0
                                  ? `${isZh ? "插话重叠" : "Overlap"} ${draggingClip.previewPauseMs}ms`
                                  : `${isZh ? "停顿" : "Gap"} ${draggingClip.previewPauseMs}ms`
                                : ""}
                          </div>
                        )}
                        <div
                          className="flex h-3.5 shrink-0 items-center justify-between gap-1 px-1.5 text-[9px] font-medium text-zinc-100"
                          style={{ backgroundColor: `${track.color}33` }}
                        >
                          <span className="truncate">
                            #{clip.index + 1} {clip.text || clip.speakerName}
                          </span>
                          <span className="shrink-0 font-mono text-[8px] text-zinc-200/80">
                            {clip.segment.durationSec.toFixed(1)}s
                          </span>
                        </div>
                        <div className="relative flex-1 min-h-0 px-1 py-0.5 overflow-hidden">
                          {clip.isSynthesizing ? (
                            <div
                              className="flex h-full items-center justify-center gap-1 text-[9px]"
                              style={{ color: track.color }}
                            >
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              <span>{isZh ? "合成中" : "Rendering"}</span>
                            </div>
                          ) : clip.isCached && clip.peaks ? (
                            <ClipWaveformCanvas
                              peaks={clip.peaks}
                              color={`${track.color}dd`}
                              muted={track.muted}
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center rounded bg-white/[0.03] text-[9px] text-zinc-500 border border-dashed border-white/[0.08]">
                              {isZh ? "双击试听 / 待合成" : "Double-click to render"}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Track 3 Lane: BGM Waveform + Ducking Automation Envelope (Drop audio file here!) */}
            <div
              className={`relative h-10 border-b border-white/[0.05] py-1 transition ${
                bgmDragOver ? "bg-indigo-500/20 ring-1 ring-inset ring-indigo-400" : ""
              }`}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) {
                  e.preventDefault();
                  e.stopPropagation();
                  setBgmDragOver(true);
                }
              }}
              onDragLeave={() => setBgmDragOver(false)}
              onDrop={(e) => {
                if (!e.dataTransfer.files?.length) return;
                e.preventDefault();
                e.stopPropagation();
                setBgmDragOver(false);
                const file = e.dataTransfer.files[0];
                if (file && onDropBgmFile) onDropBgmFile(file);
              }}
            >
              {bgmDragOver ? (
                <div className="pointer-events-none flex h-full items-center justify-center text-[11px] font-medium text-indigo-200">
                  {isZh ? "松手替换为自定义背景音乐" : "Drop audio file as custom BGM"}
                </div>
              ) : bgmPreset !== "none" ? (
                <div
                  className={`relative h-full w-full overflow-hidden rounded-[5px] border border-indigo-500/30 bg-indigo-500/[0.08] ${
                    bgmMuted ? "opacity-30" : ""
                  }`}
                >
                  {bgmPeaks && bgmPeaks.length > 0 && (
                    <div className="absolute inset-0 opacity-60">
                      <ClipWaveformCanvas
                        peaks={bgmPeaks}
                        color="rgba(129,140,248,0.55)"
                        muted={bgmMuted}
                      />
                    </div>
                  )}
                  {/* Continuous Ducking Automation Curve Overlay */}
                  <svg
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    viewBox={`0 0 ${timelineWidthPx} 34`}
                    preserveAspectRatio="none"
                  >
                    <path
                      d={duckingCurvePath}
                      fill="none"
                      stroke="#a5b4fc"
                      strokeWidth="1.5"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  <span className="pointer-events-none absolute left-2 top-1 rounded bg-[#0d0f13]/75 px-1.5 py-0.5 font-mono text-[9px] text-indigo-300">
                    Duck {bgmDuckDb} dB
                  </span>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-[10px] text-zinc-600">
                  {isZh ? "未启用背景音乐" : "BGM disabled"}
                </div>
              )}
            </div>

            {/* Track 4 Lane: Draggable User SFX Clips + 1-Click Quick Insert + File Drop */}
            <div
              className={`relative h-9 py-1 transition ${
                sfxDragOver ? "bg-fuchsia-500/20 ring-1 ring-inset ring-fuchsia-400" : ""
              }`}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) {
                  e.preventDefault();
                  e.stopPropagation();
                  setSfxDragOver(true);
                }
              }}
              onDragLeave={() => setSfxDragOver(false)}
              onDrop={(e) => {
                if (!e.dataTransfer.files?.length) return;
                e.preventDefault();
                e.stopPropagation();
                setSfxDragOver(false);
                const file = e.dataTransfer.files[0];
                if (file && onDropSfxFile) {
                  const sec = clientXToSec(e.clientX, e.currentTarget);
                  onDropSfxFile(file, sec);
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                const sec = clientXToSec(e.clientX, e.currentTarget);
                onSeek(sec, false);
                openSfxMenuAt(e.clientX, e.clientY);
              }}
            >
              {sfxDragOver ? (
                <div className="pointer-events-none flex h-full items-center justify-center text-[11px] font-medium text-fuchsia-200">
                  {isZh ? "松手在此时间点插入自定义音效" : "Drop audio file here as custom SFX"}
                </div>
              ) : sfxClips.length === 0 ? (
                <div
                  className="flex h-full items-center gap-1.5 overflow-x-auto px-2"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <span className="shrink-0 text-[10px] text-zinc-500">
                    {isZh ? "快捷插入：" : "Quick add:"}
                  </span>
                  {PODCAST_SFX_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddSfxClip(preset.id, playheadSec);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-fuchsia-500/25 bg-fuchsia-500/10 px-2 py-0.5 text-[10px] font-medium text-fuchsia-200 transition hover:border-fuchsia-400/60 hover:bg-fuchsia-500/20"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      <span>{preset.names[locale]}</span>
                    </button>
                  ))}
                </div>
              ) : (
                sfxClips.map((sfx) => {
                  const isDrag = draggingSfx?.clipId === sfx.id;
                  const left = secToX(sfx.startSec);
                  const width = Math.max(
                    52,
                    secToX(sfx.startSec + sfx.durationSec) - left,
                  );
                  return (
                    <div
                      key={sfx.id}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDraggingSfx({
                          clipId: sfx.id,
                          startClientX: e.clientX,
                          origStartSec: sfx.startSec,
                          deltaPx: 0,
                          previewStartSec: sfx.startSec,
                        });
                      }}
                      onPointerMove={(e) => {
                        if (!draggingSfx || draggingSfx.clipId !== sfx.id) return;
                        e.stopPropagation();
                        const deltaPx = e.clientX - draggingSfx.startClientX;
                        const pxPerSec =
                          timelineWidthPx / Math.max(0.1, totalDurationSec);
                        const nextSec = Math.max(
                          0,
                          Math.min(
                            totalDurationSec - 0.2,
                            draggingSfx.origStartSec + deltaPx / Math.max(1, pxPerSec),
                          ),
                        );
                        setDraggingSfx({
                          ...draggingSfx,
                          deltaPx,
                          previewStartSec: Number(nextSec.toFixed(2)),
                        });
                      }}
                      onPointerUp={(e) => {
                        if (!draggingSfx || draggingSfx.clipId !== sfx.id) return;
                        e.stopPropagation();
                        try {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        } catch {
                          // ignore
                        }
                        onMoveSfxClip(sfx.id, draggingSfx.previewStartSec);
                        setDraggingSfx(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (onPreviewSfxClip) {
                          onPreviewSfxClip(sfx);
                        } else if (sfx.presetId !== "custom") {
                          onPreviewSfxPreset?.(sfx.presetId);
                        }
                      }}
                      style={{
                        left: `${left}px`,
                        width: `${width}px`,
                        transform: isDrag
                          ? `translateX(${draggingSfx.deltaPx}px)`
                          : undefined,
                      }}
                      className={`group absolute top-1 bottom-1 flex items-center justify-between gap-1 rounded-[5px] border px-1.5 text-[10px] font-medium select-none ${
                        isDrag
                          ? "z-30 cursor-grabbing border-fuchsia-300 bg-fuchsia-500/35 text-white shadow-md"
                          : "z-10 cursor-grab border-fuchsia-400/45 bg-fuchsia-500/18 text-fuchsia-200 hover:border-fuchsia-300"
                      } ${sfxMuted ? "opacity-35" : ""}`}
                      title={
                        isZh
                          ? `${sfx.label} · 拖拽移动位置 · 双击试听`
                          : `${sfx.label} · Drag to move · Double-click to preview`
                      }
                    >
                      <span className="truncate">
                        {isDrag
                          ? fmtTimecode(draggingSfx.previewStartSec)
                          : sfx.label}
                      </span>
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSfxClip(sfx.id);
                        }}
                        className="shrink-0 rounded p-0.5 text-fuchsia-300/70 opacity-0 transition hover:bg-black/30 hover:text-white group-hover:opacity-100"
                        title={isZh ? "删除音效" : "Remove SFX"}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Precision NLE Playhead Needle + Top Handle */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-[1.5px] bg-rose-500"
              style={{ left: `${playheadX}px` }}
            >
              <div className="absolute -left-[5px] top-0 h-3 w-[11px] rounded-t-[2px] bg-rose-500 [clip-path:polygon(0_0,100%_0,100%_60%,50%_100%,0_60%)]" />
            </div>
          </div>
        </div>
      </div>

      {/* Fixed-position SFX Picker Popover anchored directly to whichever trigger was clicked */}
      {sfxMenuPos && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setSfxMenuPos(null)}
          />
          <div
            style={{ left: `${sfxMenuPos.x}px`, top: `${sfxMenuPos.y}px` }}
            className="fixed z-50 w-[232px] rounded-xl border border-white/15 bg-[#171b22] p-1.5 shadow-2xl"
          >
            <div className="flex items-center justify-between px-2 py-1 text-[10px] font-medium text-zinc-400">
              <span>
                {isZh
                  ? `插入至 ${fmtTimecode(playheadSec)}`
                  : `Insert at ${fmtTimecode(playheadSec)}`}
              </span>
              <button
                type="button"
                onClick={() => setSfxMenuPos(null)}
                className="text-zinc-500 hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            <div className="mt-0.5 space-y-0.5">
              {PODCAST_SFX_PRESETS.map((preset) => (
                <div
                  key={preset.id}
                  className="flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-xs text-zinc-200 transition hover:bg-white/[0.08]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onAddSfxClip(preset.id, playheadSec);
                      setSfxMenuPos(null);
                    }}
                    className="flex flex-1 items-center gap-1.5 text-left"
                  >
                    <Sparkles className="h-3 w-3 text-fuchsia-400" />
                    <span>{preset.names[locale]}</span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {preset.durationSec}s
                    </span>
                  </button>
                  {onPreviewSfxPreset && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewSfxPreset(preset.id);
                      }}
                      className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-fuchsia-300"
                      title={isZh ? "试听音效" : "Preview SFX"}
                    >
                      <Play className="h-3 w-3 fill-current" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
