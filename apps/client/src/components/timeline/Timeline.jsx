import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Magnet,
  MousePointer2,
  Scissors,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  getClipDuration,
  getTotalTimelineDuration,
  roundTime,
} from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { formatDuration } from '@/utils/formatters';

const TRACKS = [
  {
    id: 'V1',
    label: 'V1',
    height: 'h-12',
    badgeClass: 'text-text-primary bg-track-video border-track-video-border',
  },
  {
    id: 'A1',
    label: 'A1',
    height: 'h-9',
    badgeClass: 'text-text-primary bg-track-audio border-track-audio-border',
  },
  {
    id: 'C1',
    label: 'C1',
    height: 'h-7',
    badgeClass: 'text-text-primary bg-track-caption border-track-caption-border',
  },
];

export function Timeline({
  project,
  timelineTime,
  selectedClipId,
  selectedCaptionId,
  activeTool,
  snapEnabled,
  zoom,
  onSelectTool,
  onToggleSnap,
  onZoomChange,
  onSeek,
  onSelectClip,
  onSelectCaption,
  onSplitAtTime,
  onTrimPreview,
  onTrimCommit,
  onReorderClip,
  onDeleteClip,
}) {
  const lanesRef = useRef(null);
  const [trimState, setTrimState] = useState(null);

  const captions = Array.isArray(project.captions) ? project.captions : [];
  const pxPerSec = (zoom / 100) * 24;
  const totalDuration = getTotalTimelineDuration(project.clips);
  const maxCaptionEnd = captions.reduce(
    (max, cap) => Math.max(max, Number(cap.end) || 0),
    0
  );
  const visibleDuration = Math.max(
    30,
    Math.ceil(Math.max(totalDuration, maxCaptionEnd) + 15)
  );
  const laneWidth = Math.max(800, Math.ceil(visibleDuration * pxPerSec));

  const tickStep = zoom >= 150 ? 2 : zoom >= 100 ? 5 : 10;
  const ticks = [];
  for (let t = 0; t <= visibleDuration; t += tickStep) {
    ticks.push(t);
  }

  const clientXToTime = (clientX) => {
    const el = lanesRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    const rawTime = Math.max(0, x / pxPerSec);
    if (snapEnabled) {
      return roundTime(Math.round(rawTime * 4) / 4); // 0.25s grid snap
    }
    return roundTime(rawTime);
  };

  const handleRulerPointerDown = (e) => {
    e.preventDefault();
    onSeek(clientXToTime(e.clientX));

    const handleMove = (moveEvent) => {
      onSeek(clientXToTime(moveEvent.clientX));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  // Dragging left/right trim handles on a clip
  useEffect(() => {
    if (!trimState) return undefined;

    const handleMove = (e) => {
      const deltaPx = e.clientX - trimState.startX;
      let deltaSec = deltaPx / pxPerSec;
      if (snapEnabled) {
        deltaSec = Math.round(deltaSec * 4) / 4;
      }

      if (trimState.edge === 'left') {
        onTrimPreview(trimState.clipId, {
          sourceStart: trimState.initialSourceStart + deltaSec,
          sourceEnd: trimState.initialSourceEnd,
        });
      } else {
        onTrimPreview(trimState.clipId, {
          sourceStart: trimState.initialSourceStart,
          sourceEnd: trimState.initialSourceEnd + deltaSec,
        });
      }
    };

    const handleUp = () => {
      onTrimCommit();
      setTrimState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [trimState, pxPerSec, snapEnabled, onTrimPreview, onTrimCommit]);

  const startTrim = (e, clip, edge) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);
    setTrimState({
      clipId: clip.id,
      edge,
      startX: e.clientX,
      initialSourceStart: clip.sourceStart,
      initialSourceEnd: clip.sourceEnd,
    });
  };

  const selectedIndex = project.clips.findIndex((c) => c.id === selectedClipId);

  return (
    <section className="h-[34%] min-h-[210px] shrink-0 bg-base flex flex-col">
      {/* Timeline Toolbar (32px) */}
      <div className="h-8 shrink-0 bg-elevated border-b border-border-subtle px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant={activeTool === 'select' ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={() => onSelectTool('select')}
            title="Select Tool (V)"
          >
            <MousePointer2 size={13} strokeWidth={1.75} />
            Select
          </Button>
          <Button
            variant={activeTool === 'split' ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={() => onSelectTool('split')}
            title="Razor / Split Tool (B) — click any clip to split"
          >
            <Scissors size={13} strokeWidth={1.75} />
            Split
          </Button>

          <span className="h-4 w-px bg-border-default mx-1" />

          <Button
            variant="secondary"
            size="compact"
            disabled={project.clips.length === 0}
            onClick={() => onSplitAtTime(timelineTime)}
            title="Split clip at current playhead (S)"
          >
            <Scissors size={13} strokeWidth={1.75} />
            Split at Playhead
          </Button>

          <Button
            variant={snapEnabled ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={onToggleSnap}
            title="Toggle 0.25s snapping (N)"
          >
            <Magnet size={13} strokeWidth={1.75} />
            Snap
          </Button>

          {selectedClipId && (
            <>
              <span className="h-4 w-px bg-border-default mx-1" />
              <Button
                variant="ghost"
                size="icon"
                disabled={selectedIndex <= 0}
                onClick={() => onReorderClip(selectedClipId, selectedIndex - 1)}
                title="Move selected clip earlier"
              >
                <ChevronLeft size={14} strokeWidth={1.75} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={
                  selectedIndex === -1 ||
                  selectedIndex >= project.clips.length - 1
                }
                onClick={() => onReorderClip(selectedClipId, selectedIndex + 1)}
                title="Move selected clip later"
              >
                <ChevronRight size={14} strokeWidth={1.75} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onDeleteClip(selectedClipId)}
                title="Delete selected clip (Delete)"
              >
                <Trash2 size={14} strokeWidth={1.75} className="text-status-error" />
              </Button>
            </>
          )}
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onZoomChange(Math.max(50, zoom - 25))}
            title="Zoom out timeline"
          >
            <ZoomOut size={14} strokeWidth={1.75} />
          </Button>
          <input
            type="range"
            min="50"
            max="200"
            step="25"
            value={zoom}
            onChange={(e) => onZoomChange(Number(e.target.value))}
            aria-label="Timeline zoom"
            className="w-24 accent-accent cursor-pointer"
          />
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onZoomChange(Math.min(200, zoom + 25))}
            title="Zoom in timeline"
          >
            <ZoomIn size={14} strokeWidth={1.75} />
          </Button>
          <span className="tabular-timecode text-[11px] text-text-secondary w-9 text-right">
            {zoom}%
          </span>
        </div>
      </div>

      {/* Timeline Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Track Headers */}
        <div className="w-20 shrink-0 bg-elevated border-r border-border-subtle flex flex-col">
          <div className="h-6 border-b border-border-subtle px-2 flex items-center text-[10px] font-mono text-text-muted">
            TRACKS
          </div>
          {TRACKS.map((track) => (
            <div
              key={track.id}
              className={`${track.height} border-b border-border-subtle px-2 flex items-center justify-between`}
            >
              <span
                className={`text-[11px] font-mono font-medium px-1.5 py-0.5 rounded-[3px] border ${track.badgeClass}`}
              >
                {track.label}
              </span>
            </div>
          ))}
        </div>

        {/* Scrollable Ruler & Lanes */}
        <div
          ref={lanesRef}
          className="flex-1 min-w-0 relative overflow-x-auto bg-base select-none"
        >
          <div className="relative" style={{ width: `${laneWidth}px` }}>
            {/* Playhead Needle (Racing Red) */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 flex flex-col items-center"
              style={{
                left: `${timelineTime * pxPerSec}px`,
                transform: 'translateX(-50%)',
              }}
              aria-hidden="true"
            >
              <div className="w-2.5 h-2.5 bg-accent rounded-b-[2px]" />
              <div className="w-px flex-1 bg-accent" />
            </div>

            {/* Interactive Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              className="h-6 border-b border-border-subtle relative cursor-ew-resize bg-elevated/40"
              title="Click or drag to scrub playhead"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 border-l border-border-subtle pl-1 flex items-end pb-0.5 tabular-timecode text-[10px] text-text-muted"
                >
                  {formatDuration(sec)}
                </div>
              ))}
            </div>

            {/* V1 Video Track */}
            <div
              onClick={() => onSelectClip(null)}
              className="h-12 border-b border-border-subtle relative flex items-center"
            >
              {project.clips.length === 0 ? (
                <span className="text-[11px] text-text-muted px-4">
                  Import a video in Media and click &ldquo;Add to Timeline&rdquo; to start editing
                </span>
              ) : (
                project.clips.map((clip) => {
                  const duration = getClipDuration(clip);
                  const leftPx = clip.timelineStart * pxPerSec;
                  const widthPx = Math.max(18, duration * pxPerSec);
                  const isSelected = clip.id === selectedClipId;

                  return (
                    <div
                      key={clip.id}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (activeTool === 'split') {
                          onSplitAtTime(clientXToTime(e.clientX));
                        } else {
                          onSelectClip(clip.id);
                        }
                      }}
                      className={`absolute top-1 bottom-1 rounded-[4px] bg-track-video border overflow-hidden flex items-center transition-colors duration-75 ${
                        activeTool === 'split'
                          ? 'cursor-crosshair hover:border-accent'
                          : 'cursor-pointer'
                      } ${
                        isSelected
                          ? 'border-accent ring-1 ring-accent z-10'
                          : 'border-track-video-border hover:border-border-strong'
                      }`}
                    >
                      {/* AI Origin Marker (reserved for WEB-7) */}
                      {clip.origin === 'ai' && (
                        <span className="absolute left-0 top-0 bottom-0 w-[3px] bg-origin-ai" />
                      )}

                      {/* Left Trim Handle */}
                      <div
                        onPointerDown={(e) => startTrim(e, clip, 'left')}
                        title="Drag to trim clip In-point"
                        className={`w-2 h-full shrink-0 cursor-ew-resize flex items-center justify-center ${
                          isSelected
                            ? 'bg-accent/80 hover:bg-accent'
                            : 'hover:bg-border-strong/80'
                        }`}
                      />

                      {/* Clip Label */}
                      <div className="flex-1 min-w-0 px-1.5 flex items-center justify-between gap-1 pointer-events-none">
                        <span className="text-[11px] font-medium text-text-primary truncate">
                          {clip.title}
                        </span>
                        {widthPx > 85 && (
                          <span className="tabular-timecode text-[10px] text-text-secondary shrink-0">
                            {duration.toFixed(1)}s
                          </span>
                        )}
                      </div>

                      {/* Right Trim Handle */}
                      <div
                        onPointerDown={(e) => startTrim(e, clip, 'right')}
                        title="Drag to trim clip Out-point"
                        className={`w-2 h-full shrink-0 cursor-ew-resize flex items-center justify-center ${
                          isSelected
                            ? 'bg-accent/80 hover:bg-accent'
                            : 'hover:bg-border-strong/80'
                        }`}
                      />
                    </div>
                  );
                })
              )}
            </div>

            {/* A1 Audio Track (linked preview indicator) */}
            <div className="h-9 border-b border-border-subtle relative flex items-center">
              {project.clips.map((clip) => {
                const asset = project.assets[clip.assetId];
                if (!asset?.hasAudio) return null;
                const leftPx = clip.timelineStart * pxPerSec;
                const widthPx = Math.max(18, getClipDuration(clip) * pxPerSec);
                return (
                  <div
                    key={`audio_${clip.id}`}
                    style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                    className="absolute top-1 bottom-1 rounded-[4px] bg-track-audio border border-track-audio-border px-2 flex items-center overflow-hidden pointer-events-none"
                  >
                    <span className="text-[10px] font-mono text-text-secondary truncate">
  {clip.muted || Number(clip.volume) === 0
    ? 'MUTED'
    : clip.volume != null && Number(clip.volume) !== 1
      ? `${asset.audioCodec?.toUpperCase() || 'AUDIO'} · ${Math.round(Number(clip.volume) * 100)}%`
      : asset.audioCodec?.toUpperCase() || 'AUDIO'}
</span>
                  </div>
                );
              })}
            </div>

            {/* C1 Captions Track (WEB-6) */}
            <div className="h-7 border-b border-border-subtle relative flex items-center">
              {captions.length === 0 ? (
                <span className="px-4 text-[10px] font-mono text-text-muted">
                  Captions track — open Captions panel to transcribe
                </span>
              ) : (
                captions.map((cap) => {
                  const leftPx = cap.start * pxPerSec;
                  const widthPx = Math.max(
                    22,
                    (cap.end - cap.start) * pxPerSec
                  );
                  const isCapSelected = cap.id === selectedCaptionId;

                  return (
                    <button
                      key={cap.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCaption?.(cap.id);
                        onSeek(cap.start);
                      }}
                      title={`${cap.text} (${cap.start}s – ${cap.end}s)`}
                      style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                      className={`absolute top-1 bottom-1 px-1.5 rounded-[3px] border text-left text-[10px] truncate transition-colors duration-75 cursor-pointer ${
                        isCapSelected
                          ? 'bg-track-caption border-accent ring-1 ring-accent text-text-primary z-10'
                          : 'bg-track-caption border-track-caption-border text-text-secondary hover:border-border-strong hover:text-text-primary'
                      }`}
                    >
                      {cap.text}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}