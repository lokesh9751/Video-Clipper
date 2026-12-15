import { useRef, useState } from 'react';
import {
  Captions,
  Crop,
  Film,
  Magnet,
  MousePointer2,
  RotateCcw,
  ScanFace,
  Scissors,
  Trash2,
  Type,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getClipDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { DEFAULT_CROP } from '@/components/crop/CropModal';
import { formatDuration } from '@/utils/formatters';

const BASE_PX_PER_SEC = 56;
const SNAP_INCREMENT = 0.25;

const V_ROW_H = 44;
const A_ROW_H = 38;
const T_ROW_H = 36;

const FACECAM_MODE_LABELS = {
  split: 'Top Split',
  pip: 'PiP',
  side: 'Side',
  fullscreen: 'Full',
};

function getAudioDuration(ac) {
  const srcDur = Math.max(
    0.1,
    (Number(ac?.sourceEnd) || 0) - (Number(ac?.sourceStart) || 0)
  );
  const speed = Math.max(0.25, Math.min(3, Number(ac?.speed) || 1));
  return srcDur / speed;
}

export function Timeline({
  project,
  timelineTime,
  selectedClipId,
  selectedAudioClipId = null,
  selectedCaptionId,
  selectedOverlayId = null,
  activeTool,
  snapEnabled,
  zoom,
  onSelectTool,
  onToggleSnap,
  onZoomChange,
  onSeek,
  onSelectClip,
  onSelectAudioClip,
  onSelectCaption,
  onSelectOverlay,
  onMoveClip,
  onUpdateAudioClip,
  onUpdateCaption,
  onUpdateOverlay,
  onApplyCrop,
  onOpenCropModal,
  onOpenFacecamModal,
  onSelectLinkedAudio,
  onSplitAtTime,
  onSplitVideoClip,
  onSplitAudioClip,
  onSplitCaption,
  onSplitOverlay,
  onTrimPreview,
  onTrimCommit,
  onDeleteSelected,
}) {
  const trackAreaRef = useRef(null);
  const [dragSection, setDragSection] = useState(null);

  const clips = Array.isArray(project.clips) ? project.clips : [];
  const audioClips = Array.isArray(project.audioClips)
    ? project.audioClips
    : [];
  const captions = Array.isArray(project.captions) ? project.captions : [];
  const textOverlays = Array.isArray(project.textOverlays)
    ? project.textOverlays
    : [];

  const textItems = [
    ...captions.map((c) => ({
      ...c,
      kind: 'caption',
      trackIndex: Number(c.trackIndex) || 0,
    })),
    ...textOverlays.map((o) => ({
      ...o,
      kind: 'overlay',
      trackIndex: Number(o.trackIndex) || 0,
    })),
  ];

  const baseVCount = Math.max(
    1,
    ...clips.map((c) => (Number(c.trackIndex) || 0) + 1)
  );
  const baseACount = Math.max(
    1,
    ...audioClips.map((a) => (Number(a.trackIndex) || 0) + 1)
  );
  const baseTCount = Math.max(
    1,
    ...textItems.map((item) => (Number(item.trackIndex) || 0) + 1)
  );

  const vLaneCount =
    dragSection?.section === 'V'
      ? Math.max(baseVCount, dragSection.maxTrack + 1)
      : baseVCount;
  const aLaneCount =
    dragSection?.section === 'A'
      ? Math.max(baseACount, dragSection.maxTrack + 1)
      : baseACount;
  const tLaneCount =
    dragSection?.section === 'T'
      ? Math.max(baseTCount, dragSection.maxTrack + 1)
      : baseTCount;

  const maxClipEnd = clips.reduce(
    (m, c) =>
      Math.max(m, (Number(c.timelineStart) || 0) + getClipDuration(c)),
    0
  );
  const maxAudioEnd = audioClips.reduce(
    (m, a) =>
      Math.max(m, (Number(a.timelineStart) || 0) + getAudioDuration(a)),
    0
  );
  const maxTextEnd = textItems.reduce(
    (m, item) => Math.max(m, Number(item.end || 0)),
    0
  );
  const timelineSpan = Math.max(12, maxClipEnd, maxAudioEnd, maxTextEnd) + 4;

  const pxPerSec = BASE_PX_PER_SEC * (zoom / 100);
  const contentWidth = Math.max(760, Math.ceil(timelineSpan * pxPerSec));

  const snapTime = (t) => {
    if (!snapEnabled) return Math.round(t * 100) / 100;
    return Math.round(t / SNAP_INCREMENT) * SNAP_INCREMENT;
  };

  const clientXToTime = (clientX) => {
    const el = trackAreaRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, Math.min(timelineSpan, x / pxPerSec));
  };

  const handleRulerPointerDown = (e) => {
    e.preventDefault();
    onSeek(snapTime(clientXToTime(e.clientX)));

    const onMove = (moveEvt) => {
      onSeek(snapTime(clientXToTime(moveEvt.clientX)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleVideoClipPointerDown = (e, clip) => {
    e.stopPropagation();

    if (activeTool === 'split') {
      onSplitVideoClip?.(clip.id, snapTime(clientXToTime(e.clientX)));
      return;
    }

    onSelectClip(clip.id);
    if (!onMoveClip) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = Number(clip.timelineStart ?? 0);
    const origTrack = Number(clip.trackIndex) || 0;
    const maxTrack = baseVCount;
    let moved = false;

    const onMove = (moveEvt) => {
      const dx = moveEvt.clientX - startX;
      const dy = moveEvt.clientY - startY;
      if (!moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      moved = true;

      const nextStart = Math.max(0, snapTime(origStart + dx / pxPerSec));
      const trackDelta = Math.round(dy / V_ROW_H);
      const nextTrack = Math.max(0, Math.min(maxTrack, origTrack + trackDelta));

      setDragSection({ section: 'V', targetTrack: nextTrack, maxTrack });
      onMoveClip(clip.id, {
        timelineStart: nextStart,
        trackIndex: nextTrack,
      });
    };

    const onUp = () => {
      setDragSection(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleClipTrimPointerDown = (e, clip, edge) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);

    const asset = project.assets?.[clip.assetId];
    const maxAssetDur = Number(asset?.duration || clip.sourceEnd || 60);
    const startX = e.clientX;
    const origStart = Number(clip.sourceStart ?? 0);
    const origEnd = Number(clip.sourceEnd ?? maxAssetDur);

    const onMove = (moveEvt) => {
      const deltaSec = (moveEvt.clientX - startX) / pxPerSec;
      if (edge === 'left') {
        const clamped = Math.max(
          0,
          Math.min(origEnd - 0.25, snapTime(origStart + deltaSec))
        );
        onTrimPreview(clip.id, { sourceStart: clamped, sourceEnd: origEnd });
      } else {
        const clamped = Math.max(
          origStart + 0.25,
          Math.min(maxAssetDur, snapTime(origEnd + deltaSec))
        );
        onTrimPreview(clip.id, { sourceStart: origStart, sourceEnd: clamped });
      }
    };

    const onUp = () => {
      onTrimCommit();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleAudioPointerDown = (e, ac, mode = 'move') => {
    e.stopPropagation();
    e.preventDefault();

    if (activeTool === 'split' && mode === 'move') {
      onSplitAudioClip?.(ac.id, snapTime(clientXToTime(e.clientX)));
      return;
    }

    onSelectAudioClip?.(ac.id);
    if (!onUpdateAudioClip) return;

    const asset = project.assets?.[ac.assetId];
    const maxAssetDur = Number(asset?.duration || ac.sourceEnd || 60);
    const startX = e.clientX;
    const startY = e.clientY;
    const origTimelineStart = Number(ac.timelineStart ?? 0);
    const origSourceStart = Number(ac.sourceStart ?? 0);
    const origSourceEnd = Number(ac.sourceEnd ?? maxAssetDur);
    const origTrack = Number(ac.trackIndex) || 0;
    const maxTrack = baseACount;
    const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
    let moved = false;

    const onMove = (moveEvt) => {
      const dx = moveEvt.clientX - startX;
      const dy = moveEvt.clientY - startY;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      moved = true;

      const deltaSec = dx / pxPerSec;

      if (mode === 'move') {
        const nextTimelineStart = Math.max(
          0,
          snapTime(origTimelineStart + deltaSec)
        );
        const trackDelta = Math.round(dy / A_ROW_H);
        const nextTrack = Math.max(
          0,
          Math.min(maxTrack, origTrack + trackDelta)
        );

        setDragSection({ section: 'A', targetTrack: nextTrack, maxTrack });
        onUpdateAudioClip(ac.id, {
          timelineStart: nextTimelineStart,
          trackIndex: nextTrack,
        });
      } else if (mode === 'left') {
        const srcDelta = deltaSec * speed;
        const clampedSrcStart = Math.max(
          0,
          Math.min(origSourceEnd - 0.25, snapTime(origSourceStart + srcDelta))
        );
        const appliedTimelineDelta = (clampedSrcStart - origSourceStart) / speed;
        onUpdateAudioClip(ac.id, {
          sourceStart: clampedSrcStart,
          timelineStart: Math.max(
            0,
            Math.round((origTimelineStart + appliedTimelineDelta) * 100) / 100
          ),
        });
      } else if (mode === 'right') {
        const srcDelta = deltaSec * speed;
        const clampedSrcEnd = Math.max(
          origSourceStart + 0.25,
          Math.min(maxAssetDur, snapTime(origSourceEnd + srcDelta))
        );
        onUpdateAudioClip(ac.id, { sourceEnd: clampedSrcEnd });
      }
    };

    const onUp = () => {
      setDragSection(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleTextItemPointerDown = (e, item, mode) => {
    e.stopPropagation();
    e.preventDefault();

    if (activeTool === 'split' && mode === 'move') {
      const splitTime = snapTime(clientXToTime(e.clientX));
      if (item.kind === 'caption') {
        onSplitCaption?.(item.id, splitTime);
      } else {
        onSplitOverlay?.(item.id, splitTime);
      }
      return;
    }

    if (item.kind === 'caption') {
      onSelectCaption?.(item.id);
    } else {
      onSelectOverlay?.(item.id);
    }

    const updater =
      item.kind === 'caption' ? onUpdateCaption : onUpdateOverlay;
    if (!updater) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = Number(item.start ?? 0);
    const origEnd = Number(item.end ?? origStart + 2);
    const dur = Math.max(0.25, origEnd - origStart);
    const origTrack = Number(item.trackIndex) || 0;
    const maxTrack = baseTCount;
    let moved = false;

    const onMove = (moveEvt) => {
      const dx = moveEvt.clientX - startX;
      const dy = moveEvt.clientY - startY;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      moved = true;

      const deltaSec = dx / pxPerSec;

      if (mode === 'move') {
        const nextStart = Math.max(0, snapTime(origStart + deltaSec));
        const nextEnd = Math.round((nextStart + dur) * 100) / 100;
        const trackDelta = Math.round(dy / T_ROW_H);
        const nextTrack = Math.max(
          0,
          Math.min(maxTrack, origTrack + trackDelta)
        );

        setDragSection({ section: 'T', targetTrack: nextTrack, maxTrack });
        updater(item.id, {
          start: nextStart,
          end: nextEnd,
          trackIndex: nextTrack,
        });
      } else if (mode === 'left') {
        const nextStart = Math.max(
          0,
          Math.min(origEnd - 0.25, snapTime(origStart + deltaSec))
        );
        updater(item.id, { start: nextStart });
      } else if (mode === 'right') {
        const nextEnd = Math.max(origStart + 0.25, snapTime(origEnd + deltaSec));
        updater(item.id, { end: nextEnd });
      }
    };

    const onUp = () => {
      if (!moved && mode === 'move') {
        onSeek(origStart);
      }
      setDragSection(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const tickStep = pxPerSec >= 80 ? 1 : pxPerSec >= 40 ? 2 : 5;
  const ticks = [];
  for (let sec = 0; sec <= timelineSpan; sec += tickStep) {
    ticks.push(sec);
  }

  const playheadX = Math.max(0, timelineTime * pxPerSec);
  const hasSelection = Boolean(
    selectedClipId || selectedAudioClipId || selectedOverlayId || selectedCaptionId
  );
  const hasAnyItem =
    clips.length > 0 || audioClips.length > 0 || textItems.length > 0;

  const selectedVideoClip =
    clips.find((c) => c.id === selectedClipId) || null;
  const isSelectedFacecam = selectedVideoClip?.role === 'facecam';

  const hasManualCrop = Boolean(
    selectedVideoClip &&
      (selectedVideoClip.crop?.mode === 'manual' ||
        (!isSelectedFacecam &&
          !selectedVideoClip.crop &&
          project.settings?.cropLayout?.mode === 'manual'))
  );

  const linkedFacecamClip = selectedVideoClip
    ? isSelectedFacecam
      ? selectedVideoClip
      : clips.find(
          (c) => c.role === 'facecam' && c.sourceClipId === selectedVideoClip.id
        ) || null
    : null;

  const activeFacecamMode = linkedFacecamClip?.facecamConfig?.mode || null;

  const hasLinkedAudio = Boolean(
    selectedVideoClip &&
      audioClips.some((a) => a.linkedClipId === selectedVideoClip.id)
  );

  const selectedAudioClip =
    audioClips.find((a) => a.id === selectedAudioClipId) || null;

  const vLanes = Array.from({ length: vLaneCount }, (_, i) => i);
  const aLanes = Array.from({ length: aLaneCount }, (_, i) => i);
  const tLanes = Array.from({ length: tLaneCount }, (_, i) => i);

  return (
    <section className="h-[272px] shrink-0 rounded-xl bg-base border border-border-subtle flex flex-col overflow-hidden select-none">
      {/* Timeline Toolbar */}
      <div className="h-9 px-3 shrink-0 border-b border-border-subtle flex items-center justify-between gap-2 bg-base">
        <div className="flex items-center gap-1">
          <Button
            variant={activeTool === 'select' ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={() => onSelectTool('select')}
            title="Select & drag-to-stack tool (V)"
          >
            <MousePointer2 size={12} />
            Select
          </Button>
          <Button
            variant={activeTool === 'split' ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={() => onSelectTool('split')}
            title="Razor / Split tool — works on V, A, and T (B)"
          >
            <Scissors size={12} />
            Razor
          </Button>

          <span className="h-4 w-px bg-border-default mx-1" />

          <Button
            variant="ghost"
            size="compact"
            disabled={!hasAnyItem}
            onClick={() => onSplitAtTime(timelineTime)}
            title="Split selected video, audio, or text at playhead (S)"
          >
            Split at Playhead
          </Button>

          <Button
            variant={snapEnabled ? 'toggleActive' : 'ghost'}
            size="compact"
            onClick={onToggleSnap}
            title="Toggle 0.25s grid snap (N)"
          >
            <Magnet size={12} />
            Snap
          </Button>

          {hasSelection && (
            <Button
              variant="danger"
              size="compact"
              onClick={onDeleteSelected}
              title="Delete selected item (Del)"
            >
              <Trash2 size={12} />
              Delete
            </Button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden lg:inline text-[11px] font-medium text-text-muted">
            {activeTool === 'split'
              ? 'Click any V, A, or T clip to split'
              : 'Click any clip for Crop, Facecam, or Audio controls'}
          </span>

          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onZoomChange(Math.max(40, zoom - 20))}
              title="Zoom out"
            >
              <ZoomOut size={13} />
            </Button>
            <input
              type="range"
              min={40}
              max={240}
              step={10}
              value={zoom}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              aria-label="Timeline zoom"
              className="w-24"
            />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onZoomChange(Math.min(240, zoom + 20))}
              title="Zoom in"
            >
              <ZoomIn size={13} />
            </Button>
            <span className="tabular-nums text-[11px] font-medium text-text-muted w-9 text-right">
              {zoom}%
            </span>
          </div>
        </div>
      </div>

      {/* Inline Video Clip Bar — Cleanly Separated "Crop" & "Facecam" Controls */}
      {selectedVideoClip && (
        <div className="px-3 py-1.5 shrink-0 border-b border-border-subtle bg-[#101016] flex items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 text-white font-medium min-w-0">
            {isSelectedFacecam ? (
              <ScanFace size={12} className="text-amber-300 shrink-0" />
            ) : (
              <Film size={12} className="text-text-secondary shrink-0" />
            )}
            <span className="truncate max-w-[170px]">
              {selectedVideoClip.title || 'Video Clip'}
            </span>
          </div>

          <span className="h-3.5 w-px bg-border-default" />

          {/* 1. Pure Crop Tool */}
          <button
            type="button"
            onClick={() => onOpenCropModal?.()}
            className={`h-6.5 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              hasManualCrop
                ? 'bg-white text-[#09090b] border-white font-semibold'
                : 'bg-elevated text-text-primary border-white/20 hover:border-white/50'
            }`}
          >
            <Crop size={12} />
            <span>Crop</span>
            {hasManualCrop && (
              <span className="px-1.5 py-0.2 rounded bg-black/15 text-[10px] font-semibold">
                Active
              </span>
            )}
          </button>

          {/* 2. Dedicated Facecam Tool */}
          <button
            type="button"
            onClick={() => onOpenFacecamModal?.()}
            className={`h-6.5 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              linkedFacecamClip
                ? 'bg-amber-400/20 text-amber-200 border-amber-400/50 hover:bg-amber-400/30 font-semibold'
                : 'bg-elevated text-text-primary border-white/20 hover:border-amber-400/50 hover:text-amber-200'
            }`}
          >
            <ScanFace size={12} />
            <span>Facecam</span>
            {activeFacecamMode && (
              <span className="px-1.5 py-0.2 rounded bg-black/35 text-[10px] font-semibold text-amber-200">
                {FACECAM_MODE_LABELS[activeFacecamMode] || activeFacecamMode}
              </span>
            )}
          </button>

          {hasLinkedAudio && (
            <button
              type="button"
              onClick={() => onSelectLinkedAudio?.(selectedVideoClip.id)}
              className="h-6.5 px-2.5 rounded-lg bg-emerald-500/12 border border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/20 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Volume2 size={12} />
              Edit Audio
            </button>
          )}

          {hasManualCrop && onApplyCrop && (
            <button
              type="button"
              onClick={() =>
                onApplyCrop(DEFAULT_CROP, {
                  applyToAll: false,
                  clipId: selectedVideoClip.id,
                })
              }
              title="Reset manual crop for this clip"
              className="ml-auto h-6.5 px-2 rounded-lg bg-elevated border border-border-subtle text-[11px] text-text-secondary hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={10} />
              Reset Crop
            </button>
          )}
        </div>
      )}

      {/* Inline Per-Clip Audio Editor Bar */}
      {selectedAudioClip && onUpdateAudioClip && (
        <div className="px-3 py-1.5 shrink-0 border-b border-border-subtle bg-[#0e1110] flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px]">
          <div className="flex items-center gap-1.5 text-emerald-300 font-medium min-w-0">
            <Volume2 size={12} className="shrink-0" />
            <span className="truncate max-w-[130px]">
              {selectedAudioClip.title || 'Audio Clip'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdateAudioClip(selectedAudioClip.id, {
                  muted: !selectedAudioClip.muted,
                })
              }
              className={`px-1.5 py-0.5 rounded border text-[10px] font-medium cursor-pointer ${
                selectedAudioClip.muted
                  ? 'bg-red-500/20 border-red-400/50 text-red-200'
                  : 'bg-elevated border-border-subtle text-text-secondary hover:text-white'
              }`}
            >
              {selectedAudioClip.muted ? 'Muted' : 'Vol'}
            </button>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              value={
                selectedAudioClip.muted
                  ? 0
                  : Math.round((selectedAudioClip.volume ?? 1) * 100)
              }
              onChange={(e) => {
                const v = Number(e.target.value) / 100;
                onUpdateAudioClip(selectedAudioClip.id, {
                  volume: v,
                  muted: v === 0,
                });
              }}
              className="w-18"
            />
            <span className="tabular-nums text-text-secondary w-9">
              {selectedAudioClip.muted
                ? '0%'
                : `${Math.round((selectedAudioClip.volume ?? 1) * 100)}%`}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-text-muted">Speed</span>
            <input
              type="range"
              min={0.25}
              max={3}
              step={0.05}
              value={Number(selectedAudioClip.speed) || 1}
              onChange={(e) =>
                onUpdateAudioClip(selectedAudioClip.id, {
                  speed: Number(e.target.value),
                })
              }
              className="w-18"
            />
            <span className="tabular-nums text-text-primary w-9 font-medium">
              {(Number(selectedAudioClip.speed) || 1).toFixed(2)}x
            </span>

            <button
              type="button"
              onClick={() =>
                onUpdateAudioClip(selectedAudioClip.id, {
                  preservePitch:
                    selectedAudioClip.preservePitch === false ? true : false,
                })
              }
              title="Toggle whether speed change keeps original pitch or shifts pitch"
              className={`px-2 py-0.5 rounded-md border text-[10px] font-medium transition-colors cursor-pointer ${
                selectedAudioClip.preservePitch !== false
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                  : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
              }`}
            >
              {selectedAudioClip.preservePitch !== false
                ? 'Keep Pitch'
                : 'Shift Pitch'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-text-muted">
              <span>Fade In</span>
              <input
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={Number(selectedAudioClip.fadeIn) || 0}
                onChange={(e) =>
                  onUpdateAudioClip(selectedAudioClip.id, {
                    fadeIn: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-11 h-6 px-1.5 rounded bg-elevated border border-border-subtle text-[11px] tabular-nums text-text-primary"
              />
              <span>s</span>
            </label>

            <label className="flex items-center gap-1 text-text-muted">
              <span>Fade Out</span>
              <input
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={Number(selectedAudioClip.fadeOut) || 0}
                onChange={(e) =>
                  onUpdateAudioClip(selectedAudioClip.id, {
                    fadeOut: Math.max(0, Number(e.target.value) || 0),
                  })
                }
                className="w-11 h-6 px-1.5 rounded bg-elevated border border-border-subtle text-[11px] tabular-nums text-text-primary"
              />
              <span>s</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateAudioClip(selectedAudioClip.id, {
                volume: 1,
                muted: false,
                speed: 1,
                preservePitch: true,
                fadeIn: 0,
                fadeOut: 0,
              })
            }
            title="Reset audio clip settings"
            className="ml-auto px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-[10px] text-text-secondary hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={10} />
            Reset
          </button>
        </div>
      )}

      {/* Multi-Track Body (V -> A -> T) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex items-start bg-[#09090b]">
        {/* Left Track Headers */}
        <div className="w-[74px] shrink-0 border-r border-border-subtle bg-[#0c0c0f] flex flex-col">
          <div className="h-6 border-b border-border-subtle px-2 flex items-center text-[10px] font-medium text-text-muted sticky top-0 z-20 bg-[#0c0c0f]">
            Time
          </div>

          {vLanes.map((laneIdx) => {
            const isDropGhost =
              dragSection?.section === 'V' && laneIdx >= baseVCount;
            return (
              <div
                key={`vh_${laneIdx}`}
                style={{ height: `${V_ROW_H}px` }}
                className={`border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium ${
                  isDropGhost
                    ? 'text-white bg-white/[0.06]'
                    : 'text-text-primary'
                }`}
              >
                <Film size={11} className="shrink-0" />
                <span>{isDropGhost ? `+ V${laneIdx + 1}` : `V${laneIdx + 1}`}</span>
              </div>
            );
          })}

          {aLanes.map((laneIdx) => {
            const isDropGhost =
              dragSection?.section === 'A' && laneIdx >= baseACount;
            return (
              <div
                key={`ah_${laneIdx}`}
                style={{ height: `${A_ROW_H}px` }}
                className={`border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium ${
                  isDropGhost
                    ? 'text-emerald-300 bg-emerald-500/10'
                    : 'text-emerald-300'
                }`}
              >
                <Volume2 size={11} className="shrink-0" />
                <span>{isDropGhost ? `+ A${laneIdx + 1}` : `A${laneIdx + 1}`}</span>
              </div>
            );
          })}

          {tLanes.map((laneIdx) => {
            const isDropGhost =
              dragSection?.section === 'T' && laneIdx >= baseTCount;
            return (
              <div
                key={`th_${laneIdx}`}
                style={{ height: `${T_ROW_H}px` }}
                className={`border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium ${
                  isDropGhost
                    ? 'text-sky-300 bg-sky-500/10'
                    : 'text-sky-300'
                }`}
              >
                <Type size={11} className="shrink-0" />
                <span>{isDropGhost ? `+ T${laneIdx + 1}` : `T${laneIdx + 1}`}</span>
              </div>
            );
          })}
        </div>

        {/* Scrollable Track Lanes */}
        <div
          ref={trackAreaRef}
          className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden relative bg-[#09090b]"
        >
          <div
            style={{ width: `${contentWidth}px` }}
            className="relative flex flex-col"
          >
            {/* 1. Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              className="h-6 border-b border-border-subtle bg-[#0e0e12] relative cursor-ew-resize shrink-0"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 border-l border-white/10 pl-1 flex items-center pointer-events-none"
                >
                  <span className="tabular-nums text-[10px] text-text-muted">
                    {formatDuration(sec)}
                  </span>
                </div>
              ))}
            </div>

            {/* 2. V — Video Stack Section */}
            {vLanes.map((laneIdx) => {
              const laneClips = clips.filter(
                (c) => (Number(c.trackIndex) || 0) === laneIdx
              );
              const isDropTarget =
                dragSection?.section === 'V' &&
                dragSection.targetTrack === laneIdx;
              const isDropGhost =
                dragSection?.section === 'V' && laneIdx >= baseVCount;

              return (
                <div
                  key={`v_${laneIdx}`}
                  style={{ height: `${V_ROW_H}px` }}
                  className={`border-b border-border-subtle relative shrink-0 transition-colors ${
                    isDropTarget
                      ? 'bg-white/[0.06]'
                      : isDropGhost
                        ? 'bg-white/[0.02] border-dashed'
                        : 'bg-[#0b0b0e]'
                  }`}
                >
                  {isDropGhost && (
                    <div className="pointer-events-none absolute inset-0 flex items-center pl-3 text-[11px] text-text-muted">
                      Drop clip here to stack on V{laneIdx + 1}
                    </div>
                  )}

                  {laneClips.map((clip) => {
                    const dur = getClipDuration(clip);
                    const left = Number(clip.timelineStart ?? 0) * pxPerSec;
                    const width = Math.max(24, dur * pxPerSec);
                    const isSelected = clip.id === selectedClipId;
                    const isFacecamClip = clip.role === 'facecam';
                    const isClipCropped = clip.crop?.mode === 'manual';
                    const fcModeLabel =
                      FACECAM_MODE_LABELS[clip.facecamConfig?.mode] || 'Facecam';

                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) =>
                          handleVideoClipPointerDown(e, clip)
                        }
                        style={{ left: `${left}px`, width: `${width}px` }}
                        className={`absolute top-1 bottom-1 rounded-lg border px-2.5 flex items-center justify-between gap-2 overflow-hidden transition-colors ${
                          activeTool === 'split'
                            ? 'cursor-crosshair'
                            : 'cursor-grab active:cursor-grabbing'
                        } ${
                          isSelected
                            ? 'bg-[#262630] border-white text-white z-10'
                            : isFacecamClip
                              ? 'bg-amber-400/12 border-amber-400/35 text-amber-100 hover:border-amber-300/70'
                              : 'bg-[#17171d] border-white/12 text-text-primary hover:border-white/30'
                        }`}
                      >
                        <div
                          onPointerDown={(e) =>
                            handleClipTrimPointerDown(e, clip, 'left')
                          }
                          title="Drag to trim clip start"
                          className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/30"
                        />

                        <div className="flex flex-col justify-center min-w-0">
                          <span className="text-[11px] font-medium truncate">
                            {clip.title}
                          </span>
                          <span className="tabular-nums text-[10px] text-text-muted">
                            {dur.toFixed(1)}s
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isClipCropped && (
                            <span className="px-1.5 py-0.2 rounded bg-white/15 border border-white/25 text-[9px] font-semibold text-white uppercase">
                              Crop
                            </span>
                          )}
                          {isFacecamClip && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-400/20 border border-amber-400/35 text-[9px] font-semibold text-amber-200 uppercase">
                              {fcModeLabel}
                            </span>
                          )}
                        </div>

                        <div
                          onPointerDown={(e) =>
                            handleClipTrimPointerDown(e, clip, 'right')
                          }
                          title="Drag to trim clip end"
                          className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-white/30"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* 3. A — Independent Audio Stack Section */}
            {aLanes.map((laneIdx) => {
              const laneAudio = audioClips.filter(
                (a) => (Number(a.trackIndex) || 0) === laneIdx
              );
              const isDropTarget =
                dragSection?.section === 'A' &&
                dragSection.targetTrack === laneIdx;
              const isDropGhost =
                dragSection?.section === 'A' && laneIdx >= baseACount;

              return (
                <div
                  key={`a_${laneIdx}`}
                  style={{ height: `${A_ROW_H}px` }}
                  className={`border-b border-border-subtle relative shrink-0 transition-colors ${
                    isDropTarget
                      ? 'bg-emerald-500/10'
                      : isDropGhost
                        ? 'bg-emerald-500/[0.03] border-dashed'
                        : 'bg-[#0a0c0b]'
                  }`}
                >
                  {isDropGhost && (
                    <div className="pointer-events-none absolute inset-0 flex items-center pl-3 text-[11px] text-emerald-300/70">
                      Drop audio here to stack on A{laneIdx + 1}
                    </div>
                  )}

                  {laneAudio.map((ac) => {
                    const asset = project.assets?.[ac.assetId];
                    const dur = getAudioDuration(ac);
                    const left = Number(ac.timelineStart ?? 0) * pxPerSec;
                    const width = Math.max(24, dur * pxPerSec);
                    const isSelected = ac.id === selectedAudioClipId;
                    const isMuted =
                      Boolean(ac.muted) || Number(ac.volume) === 0;
                    const volPct = isMuted
                      ? 0
                      : ac.volume != null
                        ? Math.round(Number(ac.volume) * 100)
                        : 100;
                    const speedVal = Number(ac.speed) || 1;

                    return (
                      <div
                        key={ac.id}
                        onPointerDown={(e) =>
                          handleAudioPointerDown(e, ac, 'move')
                        }
                        style={{ left: `${left}px`, width: `${width}px` }}
                        title={`${ac.title || 'Audio'} · Volume ${volPct}% · Speed ${speedVal.toFixed(2)}x · Click to edit`}
                        className={`absolute top-1 bottom-1 rounded-md border px-2 flex items-center justify-between gap-1.5 overflow-hidden transition-colors ${
                          activeTool === 'split'
                            ? 'cursor-crosshair'
                            : 'cursor-grab active:cursor-grabbing'
                        } ${
                          isMuted
                            ? isSelected
                              ? 'bg-red-500/25 border-white text-red-200 z-10'
                              : 'bg-red-500/10 border-red-500/35 text-red-300'
                            : isSelected
                              ? 'bg-emerald-500/25 border-white text-white z-10'
                              : 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200 hover:border-emerald-400/70'
                        }`}
                      >
                        <div
                          onPointerDown={(e) =>
                            handleAudioPointerDown(e, ac, 'left')
                          }
                          title="Drag to trim audio start"
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />

                        <div className="flex items-center gap-1.5 min-w-0">
                          {isMuted ? (
                            <VolumeX size={10} className="shrink-0" />
                          ) : (
                            <Volume2 size={10} className="shrink-0" />
                          )}
                          <span className="text-[10px] font-medium tabular-nums truncate">
                            {(asset?.audioCodec || 'Audio').toUpperCase()} &middot;{' '}
                            {dur.toFixed(1)}s
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {Math.abs(speedVal - 1) > 0.01 && (
                            <span className="px-1 py-0.2 rounded bg-amber-400/20 text-amber-200 text-[9px] font-semibold tabular-nums">
                              {speedVal.toFixed(1)}x
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.2 rounded text-[9px] font-semibold tabular-nums ${
                              isMuted
                                ? 'bg-red-500/25 text-red-200'
                                : 'bg-black/45 text-emerald-200 border border-emerald-400/25'
                            }`}
                          >
                            {isMuted ? 'Mute 0%' : `${volPct}%`}
                          </span>
                        </div>

                        <div
                          onPointerDown={(e) =>
                            handleAudioPointerDown(e, ac, 'right')
                          }
                          title="Drag to trim audio end"
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* 4. T — Unified Text & Captions Stack Section */}
            {tLanes.map((laneIdx) => {
              const laneItems = textItems.filter(
                (item) => item.trackIndex === laneIdx
              );
              const isDropTarget =
                dragSection?.section === 'T' &&
                dragSection.targetTrack === laneIdx;
              const isDropGhost =
                dragSection?.section === 'T' && laneIdx >= baseTCount;

              return (
                <div
                  key={`t_${laneIdx}`}
                  style={{ height: `${T_ROW_H}px` }}
                  className={`border-b border-border-subtle relative shrink-0 transition-colors ${
                    isDropTarget
                      ? 'bg-sky-500/10'
                      : isDropGhost
                        ? 'bg-sky-500/[0.03] border-dashed'
                        : 'bg-[#0c0d11]'
                  }`}
                >
                  {isDropGhost && (
                    <div className="pointer-events-none absolute inset-0 flex items-center pl-3 text-[11px] text-sky-300/70">
                      Drop text or caption here to stack on T{laneIdx + 1}
                    </div>
                  )}

                  {laneItems.map((item) => {
                    const left = Number(item.start ?? 0) * pxPerSec;
                    const width = Math.max(
                      24,
                      Math.max(
                        0.2,
                        Number(item.end ?? 0) - Number(item.start ?? 0)
                      ) * pxPerSec
                    );
                    const isCaption = item.kind === 'caption';
                    const isSelected = isCaption
                      ? item.id === selectedCaptionId
                      : item.id === selectedOverlayId;

                    return (
                      <div
                        key={`${item.kind}_${item.id}`}
                        onPointerDown={(e) =>
                          handleTextItemPointerDown(e, item, 'move')
                        }
                        style={{ left: `${left}px`, width: `${width}px` }}
                        title={`${isCaption ? 'Caption' : 'Text'}: ${item.text} · Razor (B) to split`}
                        className={`absolute top-1 bottom-1 rounded-md border px-2 flex items-center gap-1 overflow-hidden transition-colors ${
                          activeTool === 'split'
                            ? 'cursor-crosshair'
                            : 'cursor-grab active:cursor-grabbing'
                        } ${
                          isCaption
                            ? isSelected
                              ? 'bg-amber-400/30 border-white text-white z-10'
                              : 'bg-amber-400/14 border-amber-400/35 text-amber-100 hover:border-amber-300/70'
                            : isSelected
                              ? 'bg-sky-500/30 border-white text-white z-10'
                              : 'bg-sky-500/15 border-sky-500/35 text-sky-100 hover:border-sky-400/70'
                        }`}
                      >
                        <div
                          onPointerDown={(e) =>
                            handleTextItemPointerDown(e, item, 'left')
                          }
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />
                        {isCaption ? (
                          <Captions size={10} className="shrink-0 opacity-85" />
                        ) : (
                          <Type size={10} className="shrink-0 opacity-85" />
                        )}
                        <span className="text-[10px] font-medium truncate">
                          {item.text}
                        </span>
                        <div
                          onPointerDown={(e) =>
                            handleTextItemPointerDown(e, item, 'right')
                          }
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Playhead Needle across V, A, and T */}
            <div
              style={{ left: `${playheadX}px` }}
              className="pointer-events-none absolute top-0 bottom-0 z-30"
            >
              <div className="w-2.5 h-2.5 -ml-[5px] bg-white rotate-45 -mt-1 rounded-[1px]" />
              <div className="w-[1.5px] -ml-[0.75px] h-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}