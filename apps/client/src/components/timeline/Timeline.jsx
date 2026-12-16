import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Captions,
  Crop,
  Eye,
  EyeOff,
  Film,
  Magnet,
  MousePointer2,
  Plus,
  RotateCcw,
  ScanFace,
  Scissors,
  SlidersHorizontal,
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
import {
  AUDIO_COMPRESSOR_PRESETS,
  DEFAULT_AUDIO_COMPRESSOR,
  getCompressorPreset,
  resolveAudioCompressor,
} from '@/utils/audioCompressor';

const BASE_PX_PER_SEC = 56;
const SNAP_INCREMENT = 0.25;
const HEADER_W = 74;
const RULER_H = 28;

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

function getRulerTickConfig(pxPerSec) {
  if (pxPerSec >= 110) return { major: 1, minorDivs: 4 };
  if (pxPerSec >= 65) return { major: 2, minorDivs: 4 };
  if (pxPerSec >= 35) return { major: 2, minorDivs: 2 };
  if (pxPerSec >= 18) return { major: 5, minorDivs: 5 };
  return { major: 10, minorDivs: 5 };
}

export function Timeline({
  project,
  timelineTime,
  isPlaying = false,
  selectedClipId,
  selectedAudioClipId = null,
  selectedCaptionId,
  selectedOverlayId = null,
  showCaptions = true,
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
  onToggleShowCaptions,
  onAddVideoToTrack,
  onAddAudioToTrack,
  onAddTextToTrack,
  onAddCaptionToTrack,
  onResetTimeline,
  onClearTrack,
  onToggleMuteTrack,
  onResetTrackEffects,
  onSplitAtTime,
  onSplitLeftAtTime,
  onSplitRightAtTime,
  onSplitVideoClip,
  onSplitAudioClip,
  onSplitCaption,
  onSplitOverlay,
  onTrimPreview,
  onTrimCommit,
  onDeleteSelected,
}) {
  const scrollRef = useRef(null);
  const isScrubbingRulerRef = useRef(false);
  const isAutoScrollingRef = useRef(false);
  const userScrollPauseUntilRef = useRef(0);
  const prevTimeRef = useRef(timelineTime);
  const prevPxPerSecRef = useRef(BASE_PX_PER_SEC * (zoom / 100));

  const [dragSection, setDragSection] = useState(null);
  const [showCompDetails, setShowCompDetails] = useState(false);
  const [trackMenu, setTrackMenu] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!trackMenu) return undefined;
    const close = () => setTrackMenu(null);
    const onKey = (e) => {
      if (e.key === 'Escape') setTrackMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [trackMenu]);

  useEffect(() => {
    if (!confirmReset) return undefined;
    const timer = window.setTimeout(() => setConfirmReset(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmReset]);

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
  const timelineSpan = Math.max(12, maxClipEnd, maxAudioEnd, maxTextEnd) + 6;

  const pxPerSec = BASE_PX_PER_SEC * (zoom / 100);
  const contentWidth = Math.max(760, Math.ceil(timelineSpan * pxPerSec));
  const playheadX = Math.max(0, timelineTime * pxPerSec);

  const setProgrammaticScrollLeft = (el, nextLeft) => {
    const clamped = Math.max(0, nextLeft);
    if (Math.abs(el.scrollLeft - clamped) < 0.5) return;
    isAutoScrollingRef.current = true;
    el.scrollLeft = clamped;
    window.requestAnimationFrame(() => {
      isAutoScrollingRef.current = false;
    });
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const prevPx = prevPxPerSecRef.current;
    prevPxPerSecRef.current = pxPerSec;
    if (!el || Math.abs(prevPx - pxPerSec) < 0.001) return;

    const viewportW = Math.max(120, el.clientWidth - HEADER_W);
    const maxScroll = Math.max(0, contentWidth - viewportW);
    const prevPlayheadX = timelineTime * prevPx;
    const screenOffset = prevPlayheadX - el.scrollLeft;

    const desiredOffset =
      screenOffset >= 0 && screenOffset <= viewportW
        ? screenOffset
        : viewportW * 0.35;

    const nextLeft = Math.max(
      0,
      Math.min(maxScroll, timelineTime * pxPerSec - desiredOffset)
    );
    setProgrammaticScrollLeft(el, nextLeft);
  }, [pxPerSec, contentWidth, timelineTime]);

  useEffect(() => {
    if (isPlaying) {
      userScrollPauseUntilRef.current = 0;
    }
  }, [isPlaying]);

  useEffect(() => {
    const el = scrollRef.current;
    const prevT = prevTimeRef.current;
    prevTimeRef.current = timelineTime;

    if (!el || isScrubbingRulerRef.current) return;

    const viewportW = Math.max(120, el.clientWidth - HEADER_W);
    const maxScroll = Math.max(0, contentWidth - viewportW);
    if (maxScroll <= 0) return;

    const deltaT = timelineTime - prevT;
    const isAdvancing = isPlaying || (deltaT > 0.0005 && deltaT < 0.25);

    if (isAdvancing) {
      if (performance.now() < userScrollPauseUntilRef.current) return;

      const followAnchor = viewportW * 0.45;
      if (playheadX > el.scrollLeft + followAnchor) {
        const target = Math.min(maxScroll, playheadX - followAnchor);
        setProgrammaticScrollLeft(el, target);
      } else if (playheadX < el.scrollLeft + 12) {
        const target = Math.max(0, playheadX - 24);
        setProgrammaticScrollLeft(el, target);
      }
      return;
    }

    if (Math.abs(deltaT) > 0.001) {
      const pad = Math.min(48, viewportW * 0.12);
      if (playheadX < el.scrollLeft + pad) {
        setProgrammaticScrollLeft(el, Math.max(0, playheadX - pad));
      } else if (playheadX > el.scrollLeft + viewportW - pad) {
        setProgrammaticScrollLeft(
          el,
          Math.min(maxScroll, playheadX - viewportW * 0.65)
        );
      }
    }
  }, [timelineTime, playheadX, isPlaying, contentWidth]);

  const snapTime = (t) => {
    if (!snapEnabled) return Math.round(t * 100) / 100;
    return Math.round(t / SNAP_INCREMENT) * SNAP_INCREMENT;
  };

  const clientXToTime = (clientX) => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const xInTrack = clientX - rect.left + el.scrollLeft - HEADER_W;
    return Math.max(0, Math.min(timelineSpan, xInTrack / pxPerSec));
  };

  const handleViewportScroll = () => {
    if (isAutoScrollingRef.current || isScrubbingRulerRef.current) return;
    if (isPlaying) {
      userScrollPauseUntilRef.current = performance.now() + 1800;
    }
  };

  const handleTimelineWheel = (e) => {
    const el = scrollRef.current;
    if (!el) return;

    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const step = e.deltaY < 0 ? 15 : -15;
      onZoomChange(Math.max(40, Math.min(240, zoom + step)));
      return;
    }

    if (e.shiftKey && Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      if (isPlaying) {
        userScrollPauseUntilRef.current = performance.now() + 1800;
      }
      el.scrollLeft += e.deltaY;
    }
  };

  const openTrackContextMenu = (e, section, laneIdx) => {
    e.preventDefault();
    e.stopPropagation();
    setTrackMenu({
      section,
      laneIdx,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const handleRulerPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    isScrubbingRulerRef.current = true;
    userScrollPauseUntilRef.current = 0;

    const seekSmooth = (clientX) => {
      const t = Math.round(clientXToTime(clientX) * 100) / 100;
      onSeek(t);
    };

    seekSmooth(e.clientX);

    const onMove = (moveEvt) => {
      const el = scrollRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const rightEdge = rect.right - 36;
        const leftEdge = rect.left + HEADER_W + 36;
        if (moveEvt.clientX > rightEdge) {
          el.scrollLeft += Math.min(28, (moveEvt.clientX - rightEdge) * 0.45);
        } else if (moveEvt.clientX < leftEdge) {
          el.scrollLeft -= Math.min(28, (leftEdge - moveEvt.clientX) * 0.45);
        }
      }
      seekSmooth(moveEvt.clientX);
    };

    const onUp = () => {
      isScrubbingRulerRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleVideoClipPointerDown = (e, clip) => {
    if (e.button === 2) return;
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
    if (e.button === 2) return;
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
    if (e.button === 2) return;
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
    if (e.button === 2) return;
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

  const { major: majorStep, minorDivs } = getRulerTickConfig(pxPerSec);
  const minorStep = majorStep / minorDivs;
  const rulerMarks = [];
  const totalMinorSteps = Math.ceil(timelineSpan / minorStep);
  for (let i = 0; i <= totalMinorSteps; i++) {
    const sec = Math.round(i * minorStep * 1000) / 1000;
    if (sec > timelineSpan) break;
    rulerMarks.push({
      sec,
      isMajor: i % minorDivs === 0,
    });
  }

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
          (c) =>
            c.role === 'facecam' &&
            (c.sourceClipId === selectedVideoClip.id ||
              (selectedVideoClip.facecamGroupId &&
                c.facecamGroupId === selectedVideoClip.facecamGroupId))
        ) || null
    : null;

  const activeFacecamMode = linkedFacecamClip?.facecamConfig?.mode || null;

  const hasLinkedAudio = Boolean(
    selectedVideoClip &&
      audioClips.some((a) => a.linkedClipId === selectedVideoClip.id)
  );

  const selectedAudioClip =
    audioClips.find((a) => a.id === selectedAudioClipId) || null;
  const activeSelectedComp = selectedAudioClip
    ? resolveAudioCompressor(selectedAudioClip.compressor)
    : DEFAULT_AUDIO_COMPRESSOR;

  const vLanes = Array.from({ length: vLaneCount }, (_, i) => i);
  const aLanes = Array.from({ length: aLaneCount }, (_, i) => i);
  const tLanes = Array.from({ length: tLaneCount }, (_, i) => i);

  const renderTrackContextMenu = () => {
    if (!trackMenu) return null;

    const { section, laneIdx, x, y } = trackMenu;
    const menuWidth = 236;
    const estHeight = 285;
    const openUpward = y + estHeight > window.innerHeight - 12;
    const menuStyle = openUpward
      ? {
          left: `${Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8))}px`,
          bottom: `${Math.max(12, window.innerHeight - y)}px`,
          width: `${menuWidth}px`,
        }
      : {
          left: `${Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8))}px`,
          top: `${Math.max(8, y)}px`,
          width: `${menuWidth}px`,
        };

    const laneVClips =
      section === 'V'
        ? clips.filter((c) => (Number(c.trackIndex) || 0) === laneIdx)
        : [];
    const laneAClips =
      section === 'A'
        ? audioClips.filter((a) => (Number(a.trackIndex) || 0) === laneIdx)
        : [];
    const laneTCaptions =
      section === 'T'
        ? captions.filter((c) => (Number(c.trackIndex) || 0) === laneIdx)
        : [];
    const laneTOverlays =
      section === 'T'
        ? textOverlays.filter((o) => (Number(o.trackIndex) || 0) === laneIdx)
        : [];

    const vHasFacecam = laneVClips.some((c) => c.role === 'facecam');
    const vHasCrop = laneVClips.some((c) => c.crop?.mode === 'manual');
    const vLaneIds = new Set(laneVClips.map((c) => c.id));
    const vLinkedAudio = audioClips.filter(
      (a) => a.linkedClipId && vLaneIds.has(a.linkedClipId)
    );
    const vAllMuted =
      vLinkedAudio.length > 0
        ? vLinkedAudio.every((a) => Boolean(a.muted))
        : laneVClips.length > 0 && laneVClips.every((c) => Boolean(c.muted));

    const aAllMuted =
      laneAClips.length > 0 && laneAClips.every((a) => Boolean(a.muted));

    const trackTitle =
      section === 'V'
        ? vHasFacecam
          ? `Video Track V${laneIdx + 1} (Facecam)`
          : `Video Track V${laneIdx + 1}`
        : section === 'A'
          ? `Audio Track A${laneIdx + 1}`
          : `Text & Captions T${laneIdx + 1}`;

    const itemCount =
      section === 'V'
        ? laneVClips.length
        : section === 'A'
          ? laneAClips.length
          : laneTCaptions.length + laneTOverlays.length;

    const runAction = (fn) => {
      setTrackMenu(null);
      fn?.();
    };

    return (
      <div
        role="menu"
        style={menuStyle}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-50 rounded-xl bg-[#141418]/98 backdrop-blur-md border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.85)] py-1.5 text-[12px] text-text-primary overflow-hidden"
      >
        <div className="px-3 py-1.5 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {section === 'V' ? (
              <Film size={12} className="text-white/80 shrink-0" />
            ) : section === 'A' ? (
              <Volume2 size={12} className="text-emerald-300 shrink-0" />
            ) : (
              <Type size={12} className="text-sky-300 shrink-0" />
            )}
            <span className="font-display text-[11px] font-semibold text-white truncate">
              {trackTitle}
            </span>
          </div>
          <span className="text-[10px] font-mono text-text-muted shrink-0">
            {itemCount} {itemCount === 1 ? 'item' : 'items'}
          </span>
        </div>

        {/* Video Track Actions */}
        {section === 'V' && (
          <div className="py-1 flex flex-col">
            {onAddVideoToTrack && (
              <>
                <button
                  type="button"
                  onClick={() => runAction(() => onAddVideoToTrack(laneIdx))}
                  className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-white font-medium cursor-pointer"
                >
                  <Plus size={13} className="text-white shrink-0" />
                  <span>Add Video to V{laneIdx + 1}...</span>
                </button>
                <div className="my-1 border-t border-white/10" />
              </>
            )}

            {laneVClips.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  runAction(() => onToggleMuteTrack?.('V', laneIdx))
                }
                className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-text-primary cursor-pointer"
              >
                {vAllMuted ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{vAllMuted ? 'Unmute Track Audio' : 'Mute Track Audio'}</span>
              </button>
            )}

            {vHasCrop && (
              <button
                type="button"
                onClick={() =>
                  runAction(() => onResetTrackEffects?.('V', laneIdx))
                }
                className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-text-primary cursor-pointer"
              >
                <Crop size={13} />
                <span>Reset Crop on V{laneIdx + 1}</span>
              </button>
            )}

            <button
              type="button"
              disabled={laneVClips.length === 0}
              onClick={() =>
                runAction(() => onClearTrack?.('V', laneIdx, 'all'))
              }
              className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-300 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 cursor-pointer"
            >
              <Trash2 size={13} />
              <span>Reset / Clear V{laneIdx + 1}</span>
            </button>
          </div>
        )}

        {/* Audio Track Actions */}
        {section === 'A' && (
          <div className="py-1 flex flex-col">
            {onAddAudioToTrack && (
              <>
                <button
                  type="button"
                  onClick={() => runAction(() => onAddAudioToTrack(laneIdx))}
                  className="w-full px-3 py-1.5 text-left hover:bg-emerald-500/15 flex items-center gap-2 text-emerald-200 font-medium cursor-pointer"
                >
                  <Plus size={13} className="text-emerald-300 shrink-0" />
                  <span>Add Audio to A{laneIdx + 1}...</span>
                </button>
                <div className="my-1 border-t border-white/10" />
              </>
            )}

            <button
              type="button"
              disabled={laneAClips.length === 0}
              onClick={() => runAction(() => onToggleMuteTrack?.('A', laneIdx))}
              className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 text-text-primary cursor-pointer"
            >
              {aAllMuted ? (
                <Volume2 size={13} className="text-emerald-300" />
              ) : (
                <VolumeX size={13} className="text-amber-300" />
              )}
              <span>{aAllMuted ? `Unmute A${laneIdx + 1}` : `Mute A${laneIdx + 1}`}</span>
            </button>

            <button
              type="button"
              disabled={laneAClips.length === 0}
              onClick={() =>
                runAction(() => onResetTrackEffects?.('A', laneIdx))
              }
              className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 text-text-primary cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Reset Audio FX on A{laneIdx + 1}</span>
            </button>

            <button
              type="button"
              disabled={laneAClips.length === 0}
              onClick={() =>
                runAction(() => onClearTrack?.('A', laneIdx, 'all'))
              }
              className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-300 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 cursor-pointer"
            >
              <Trash2 size={13} />
              <span>Reset / Clear A{laneIdx + 1}</span>
            </button>
          </div>
        )}

        {/* Text & Captions Track Actions */}
        {section === 'T' && (
          <div className="py-1 flex flex-col">
            {(onAddTextToTrack || onAddCaptionToTrack) && (
              <>
                {onAddTextToTrack && (
                  <button
                    type="button"
                    onClick={() => runAction(() => onAddTextToTrack(laneIdx))}
                    className="w-full px-3 py-1.5 text-left hover:bg-sky-500/15 flex items-center gap-2 text-sky-200 font-medium cursor-pointer"
                  >
                    <Plus size={13} className="text-sky-300 shrink-0" />
                    <span>Add Text to T{laneIdx + 1}</span>
                  </button>
                )}
                {onAddCaptionToTrack && (
                  <button
                    type="button"
                    onClick={() => runAction(() => onAddCaptionToTrack(laneIdx))}
                    className="w-full px-3 py-1.5 text-left hover:bg-amber-400/15 flex items-center gap-2 text-amber-200 font-medium cursor-pointer"
                  >
                    <Captions size={13} className="text-amber-300 shrink-0" />
                    <span>Add Caption to T{laneIdx + 1}</span>
                  </button>
                )}
                <div className="my-1 border-t border-white/10" />
              </>
            )}

            {onToggleShowCaptions && (
              <button
                type="button"
                onClick={() => runAction(() => onToggleShowCaptions?.())}
                className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-text-primary cursor-pointer"
              >
                {showCaptions ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>{showCaptions ? 'Hide Captions' : 'Show Captions'}</span>
              </button>
            )}

            {laneTCaptions.length > 0 && laneTOverlays.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    runAction(() => onClearTrack?.('T', laneIdx, 'captions'))
                  }
                  className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-amber-200 cursor-pointer"
                >
                  <Captions size={13} />
                  <span>Remove Captions ({laneTCaptions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    runAction(() => onClearTrack?.('T', laneIdx, 'overlays'))
                  }
                  className="w-full px-3 py-1.5 text-left hover:bg-white/[0.08] flex items-center gap-2 text-sky-200 cursor-pointer"
                >
                  <Type size={13} />
                  <span>Remove Text Overlays ({laneTOverlays.length})</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={itemCount === 0}
              onClick={() =>
                runAction(() => onClearTrack?.('T', laneIdx, 'all'))
              }
              className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-300 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 cursor-pointer"
            >
              <Trash2 size={13} />
              <span>Remove All Elements on T{laneIdx + 1}</span>
            </button>
          </div>
        )}

        <div className="border-t border-white/10 pt-1 mt-0.5">
          <button
            type="button"
            disabled={!hasAnyItem}
            onClick={() => runAction(() => onResetTimeline?.())}
            className="w-full px-3 py-1.5 text-left hover:bg-red-500/15 text-red-400 disabled:opacity-40 disabled:pointer-events-none flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw size={12} />
            <span>Reset Whole Timeline</span>
          </button>
        </div>
      </div>
    );
  };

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
            onClick={() => onSplitLeftAtTime?.(timelineTime)}
            title="Split & delete left of playhead (Q)"
          >
            <ArrowLeft size={12} />
            Split Left
          </Button>

          <Button
            variant="ghost"
            size="compact"
            disabled={!hasAnyItem}
            onClick={() => onSplitAtTime(timelineTime)}
            title="Split selected video, audio, or text at playhead (S)"
          >
            <Scissors size={11} />
            Split
          </Button>

          <Button
            variant="ghost"
            size="compact"
            disabled={!hasAnyItem}
            onClick={() => onSplitRightAtTime?.(timelineTime)}
            title="Split & delete right of playhead (W)"
          >
            Split Right
            <ArrowRight size={12} />
          </Button>

          <span className="h-4 w-px bg-border-default mx-1" />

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

          {hasAnyItem && onResetTimeline && (
            <Button
              variant={confirmReset ? 'danger' : 'ghost'}
              size="compact"
              onClick={() => {
                if (!confirmReset) {
                  setConfirmReset(true);
                } else {
                  setConfirmReset(false);
                  onResetTimeline();
                }
              }}
              title="Clear all Video, Audio, and Text tracks (Undoable via Ctrl+Z)"
            >
              <RotateCcw size={12} />
              {confirmReset ? 'Confirm Reset?' : 'Reset'}
            </Button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden xl:inline text-[11px] font-medium text-text-muted">
            {activeTool === 'split'
              ? 'Click any V, A, or T clip to split'
              : 'Right-click V/A/T track to add or clear · Q/S/W split'}
          </span>

          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onZoomChange(Math.max(40, zoom - 20))}
              title="Zoom out (Ctrl + Scroll)"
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
              title="Zoom in (Ctrl + Scroll)"
            >
              <ZoomIn size={13} />
            </Button>
            <span className="tabular-nums text-[11px] font-medium text-text-muted w-9 text-right">
              {zoom}%
            </span>
          </div>
        </div>
      </div>

      {/* Inline Video Clip Bar */}
      {selectedVideoClip && (
        <div className="px-3 py-1.5 shrink-0 border-b border-border-subtle bg-[#101016] flex items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 text-white font-medium min-w-0">
            {isSelectedFacecam ? (
              <ScanFace size={12} className="text-text-secondary shrink-0" />
            ) : (
              <Film size={12} className="text-text-secondary shrink-0" />
            )}
            <span className="truncate max-w-[170px]">
              {selectedVideoClip.title || 'Video Clip'}
            </span>
          </div>

          <span className="h-3.5 w-px bg-border-default" />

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

          <button
            type="button"
            onClick={() => onOpenFacecamModal?.()}
            className={`h-6.5 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              linkedFacecamClip
                ? 'bg-white text-[#09090b] border-white font-semibold'
                : 'bg-elevated text-text-primary border-white/20 hover:border-white/50'
            }`}
          >
            <ScanFace size={12} />
            <span>Facecam</span>
            {activeFacecamMode && (
              <span className="px-1.5 py-0.2 rounded bg-black/15 text-[10px] font-semibold">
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

      {/* Inline Per-Clip Audio Editor Bar (Volume, Speed, Fades, Compressor) */}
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

          {/* Per-Clip Audio Compressor */}
          <div className="flex items-center gap-1.5 border-l border-border-default pl-2.5">
            <span className="text-text-muted font-medium">Comp</span>
            <div className="inline-flex items-center rounded-md bg-elevated border border-border-subtle p-0.5 gap-0.5">
              {AUDIO_COMPRESSOR_PRESETS.map((p) => {
                const isActive =
                  (!activeSelectedComp.enabled && p.id === 'off') ||
                  (activeSelectedComp.enabled &&
                    activeSelectedComp.preset === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      onUpdateAudioClip(selectedAudioClip.id, {
                        compressor: getCompressorPreset(p.id),
                      })
                    }
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? p.id === 'off'
                          ? 'bg-white/15 text-white'
                          : 'bg-emerald-500/25 text-emerald-200 font-semibold'
                        : 'text-text-secondary hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {activeSelectedComp.enabled && (
              <button
                type="button"
                onClick={() => setShowCompDetails((v) => !v)}
                title="Fine-tune threshold, ratio, and makeup boost"
                className={`h-6 px-1.5 rounded-md border text-[10px] flex items-center gap-1 cursor-pointer ${
                  showCompDetails
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-elevated border-border-subtle text-text-secondary hover:text-white'
                }`}
              >
                <SlidersHorizontal size={10} />
                Tune
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCompDetails(false);
              onUpdateAudioClip(selectedAudioClip.id, {
                volume: 1,
                muted: false,
                speed: 1,
                preservePitch: true,
                fadeIn: 0,
                fadeOut: 0,
                compressor: DEFAULT_AUDIO_COMPRESSOR,
              });
            }}
            title="Reset audio clip settings"
            className="ml-auto px-2 py-0.5 rounded-md bg-elevated border border-border-subtle text-[10px] text-text-secondary hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={10} />
            Reset
          </button>

          {activeSelectedComp.enabled && showCompDetails && (
            <div className="w-full pt-1.5 mt-1 border-t border-border-subtle flex flex-wrap items-center gap-4 text-[10px]">
              <label className="flex items-center gap-1.5 text-text-secondary">
                <span>Threshold</span>
                <input
                  type="range"
                  min={-45}
                  max={-6}
                  step={1}
                  value={activeSelectedComp.threshold}
                  onChange={(e) =>
                    onUpdateAudioClip(selectedAudioClip.id, {
                      compressor: {
                        ...activeSelectedComp,
                        threshold: Number(e.target.value),
                        enabled: true,
                        preset: 'custom',
                      },
                    })
                  }
                  className="w-20"
                />
                <span className="tabular-nums text-white w-10">
                  {activeSelectedComp.threshold} dB
                </span>
              </label>

              <label className="flex items-center gap-1.5 text-text-secondary">
                <span>Ratio</span>
                <input
                  type="range"
                  min={1.5}
                  max={16}
                  step={0.5}
                  value={activeSelectedComp.ratio}
                  onChange={(e) =>
                    onUpdateAudioClip(selectedAudioClip.id, {
                      compressor: {
                        ...activeSelectedComp,
                        ratio: Number(e.target.value),
                        enabled: true,
                        preset: 'custom',
                      },
                    })
                  }
                  className="w-20"
                />
                <span className="tabular-nums text-white w-9">
                  {activeSelectedComp.ratio}:1
                </span>
              </label>

              <label className="flex items-center gap-1.5 text-text-secondary">
                <span>Boost</span>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={0.5}
                  value={activeSelectedComp.makeupDb}
                  onChange={(e) =>
                    onUpdateAudioClip(selectedAudioClip.id, {
                      compressor: {
                        ...activeSelectedComp,
                        makeupDb: Number(e.target.value),
                        enabled: true,
                        preset: 'custom',
                      },
                    })
                  }
                  className="w-20"
                />
                <span className=" text-emerald-300  min-w-[56px] shrink-0 whitespace-nowrap text-right tabular-nums">
                  +{activeSelectedComp.makeupDb} dB
                </span>
              </label>
            </div>
          )}
        </div>
      )}

      {/* Single Unified Scroll Viewport (Sticky Top Timebar + Sticky Left Track Headers + Always-Visible Scrollbars) */}
      <div
        ref={scrollRef}
        onScroll={handleViewportScroll}
        onWheel={handleTimelineWheel}
        className="flex-1 min-h-0 overflow-auto relative bg-[#09090b]"
      >
        <div
          style={{ width: `${HEADER_W + contentWidth}px`, minWidth: '100%' }}
          className="relative flex flex-col min-h-full"
        >
          {/* 1. Sticky Top Timebar Ruler Row */}
          <div
            style={{ height: `${RULER_H}px` }}
            className="sticky top-0 z-30 flex shrink-0 border-b border-border-subtle bg-[#0e0e12]"
          >
            <div
              style={{ width: `${HEADER_W}px` }}
              className="sticky left-0 z-40 shrink-0 border-r border-border-subtle bg-[#0c0c0f] px-2 flex items-center text-[10px] font-medium text-text-muted"
            >
              Time
            </div>

            <div
              onPointerDown={handleRulerPointerDown}
              className="relative flex-1 cursor-ew-resize overflow-hidden"
            >
              {rulerMarks.map(({ sec, isMajor }) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className={`absolute bottom-0 pointer-events-none ${
                    isMajor
                      ? 'top-0 border-l border-white/15 pl-1 flex items-center'
                      : 'h-2 border-l border-white/10'
                  }`}
                >
                  {isMajor && (
                    <span className="tabular-nums text-[10px] text-text-muted leading-none">
                      {formatDuration(sec)}
                    </span>
                  )}
                </div>
              ))}

              <div
                style={{ left: `${playheadX}px` }}
                className="pointer-events-none absolute top-0 bottom-0 z-35"
              >
                <div
                  style={{
                    clipPath: 'polygon(0 0, 100% 0, 100% 58%, 50% 100%, 0 58%)',
                  }}
                  className="w-3 h-3.5 -ml-[6px] mt-1 bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]"
                />
                <div className="w-[1.5px] -ml-[0.75px] h-3 bg-white" />
              </div>
            </div>
          </div>

          {/* 2. V — Video Stack Rows */}
          {vLanes.map((laneIdx) => {
            const laneClips = clips.filter(
              (c) => (Number(c.trackIndex) || 0) === laneIdx
            );
            const isDropTarget =
              dragSection?.section === 'V' &&
              dragSection.targetTrack === laneIdx;
            const isDropGhost =
              dragSection?.section === 'V' && laneIdx >= baseVCount;
            const isMenuOpen =
              trackMenu?.section === 'V' && trackMenu?.laneIdx === laneIdx;

            return (
              <div
                key={`v_row_${laneIdx}`}
                style={{ height: `${V_ROW_H}px` }}
                className="flex shrink-0"
              >
                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'V', laneIdx)}
                  title={`Video Track V${laneIdx + 1} · Right-click to add video or clear`}
                  style={{ width: `${HEADER_W}px` }}
                  className={`sticky left-0 z-30 shrink-0 border-r border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium cursor-context-menu transition-colors ${
                    isMenuOpen
                      ? 'bg-[#1f1f26] text-white'
                      : isDropGhost
                        ? 'text-white bg-[#141418]'
                        : 'bg-[#0c0c0f] text-text-primary hover:bg-[#131318]'
                  }`}
                >
                  <Film size={11} className="shrink-0" />
                  <span>{isDropGhost ? `+ V${laneIdx + 1}` : `V${laneIdx + 1}`}</span>
                </div>

                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'V', laneIdx)}
                  className={`relative flex-1 border-b border-border-subtle transition-colors ${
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
              </div>
            );
          })}

          {/* 3. A — Independent Audio Stack Rows */}
          {aLanes.map((laneIdx) => {
            const laneAudio = audioClips.filter(
              (a) => (Number(a.trackIndex) || 0) === laneIdx
            );
            const isDropTarget =
              dragSection?.section === 'A' &&
              dragSection.targetTrack === laneIdx;
            const isDropGhost =
              dragSection?.section === 'A' && laneIdx >= baseACount;
            const isMenuOpen =
              trackMenu?.section === 'A' && trackMenu?.laneIdx === laneIdx;
            const allMuted =
              laneAudio.length > 0 && laneAudio.every((a) => Boolean(a.muted));

            return (
              <div
                key={`a_row_${laneIdx}`}
                style={{ height: `${A_ROW_H}px` }}
                className="flex shrink-0"
              >
                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'A', laneIdx)}
                  title={`Audio Track A${laneIdx + 1} · Right-click to add audio, mute or reset`}
                  style={{ width: `${HEADER_W}px` }}
                  className={`sticky left-0 z-30 shrink-0 border-r border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium cursor-context-menu transition-colors ${
                    isMenuOpen
                      ? 'bg-[#12221b] text-emerald-200'
                      : allMuted
                        ? 'text-red-300 bg-[#1a0f11] hover:bg-[#241316]'
                        : isDropGhost
                          ? 'text-emerald-300 bg-[#0f1a15]'
                          : 'bg-[#0c0c0f] text-emerald-300 hover:bg-[#101814]'
                  }`}
                >
                  {allMuted ? (
                    <VolumeX size={11} className="shrink-0" />
                  ) : (
                    <Volume2 size={11} className="shrink-0" />
                  )}
                  <span>{isDropGhost ? `+ A${laneIdx + 1}` : `A${laneIdx + 1}`}</span>
                </div>

                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'A', laneIdx)}
                  className={`relative flex-1 border-b border-border-subtle transition-colors ${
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
                    const compEnabled = Boolean(ac.compressor?.enabled);

                    return (
                      <div
                        key={ac.id}
                        onPointerDown={(e) =>
                          handleAudioPointerDown(e, ac, 'move')
                        }
                        style={{ left: `${left}px`, width: `${width}px` }}
                        title={`${ac.title || 'Audio'} · Volume ${volPct}% · Speed ${speedVal.toFixed(2)}x${compEnabled ? ' · Compressor On' : ''} · Click to edit`}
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
                          {compEnabled && (
                            <span className="px-1 py-0.2 rounded bg-sky-400/20 text-sky-200 text-[9px] font-semibold uppercase">
                              Comp
                            </span>
                          )}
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
              </div>
            );
          })}

          {/* 4. T — Unified Text & Captions Stack Rows */}
          {tLanes.map((laneIdx) => {
            const laneItems = textItems.filter(
              (item) => item.trackIndex === laneIdx
            );
            const isDropTarget =
              dragSection?.section === 'T' &&
              dragSection.targetTrack === laneIdx;
            const isDropGhost =
              dragSection?.section === 'T' && laneIdx >= baseTCount;
            const isMenuOpen =
              trackMenu?.section === 'T' && trackMenu?.laneIdx === laneIdx;

            return (
              <div
                key={`t_row_${laneIdx}`}
                style={{ height: `${T_ROW_H}px` }}
                className="flex shrink-0"
              >
                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'T', laneIdx)}
                  title={`Text & Captions T${laneIdx + 1} · Right-click to add text/caption or clear`}
                  style={{ width: `${HEADER_W}px` }}
                  className={`sticky left-0 z-30 shrink-0 border-r border-b border-border-subtle px-2 flex items-center gap-1.5 text-[11px] font-medium cursor-context-menu transition-colors ${
                    isMenuOpen
                      ? 'bg-[#101c26] text-sky-200'
                      : isDropGhost
                        ? 'text-sky-300 bg-[#0e151c]'
                        : 'bg-[#0c0c0f] text-sky-300 hover:bg-[#10151c]'
                  }`}
                >
                  <Type size={11} className="shrink-0" />
                  <span>{isDropGhost ? `+ T${laneIdx + 1}` : `T${laneIdx + 1}`}</span>
                </div>

                <div
                  onContextMenu={(e) => openTrackContextMenu(e, 'T', laneIdx)}
                  className={`relative flex-1 border-b border-border-subtle transition-colors ${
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
              </div>
            );
          })}

          {/* Continuous Playhead Needle across V, A, and T */}
          <div
            style={{
              left: `${HEADER_W + playheadX}px`,
              top: `${RULER_H}px`,
            }}
            className="pointer-events-none absolute bottom-0 z-25 w-[1.5px] -ml-[0.75px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]"
          />
        </div>
      </div>

      {renderTrackContextMenu()}
    </section>
  );
}