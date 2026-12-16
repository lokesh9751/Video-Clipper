import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Film,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getClipDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { formatTimecode } from '@/utils/formatters';
import { getActiveCaption } from '@/utils/captions';
import {
  CAPTION_SYNC_OPTIONS,
  DEFAULT_CAPTION_SYNC,
  buildTextCssStyle,
  getRatioTextScale,
  resolveEffectiveCaptionTheme,
} from '@/utils/captionStyles';
import {
  computeFrameLayout,
  renderLayoutToCanvas,
} from '@/utils/captionCanvasRenderer';
import { resolveAudioCompressor } from '@/utils/audioCompressor';

const RATIO_MAP = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
};

// Module-level shared AudioContext & WeakMap so route switches / StrictMode remounts
// never close an AudioContext that an <audio> element is bound to.
let sharedAudioCtx = null;
const audioGraphByEl = new WeakMap();

function getSharedAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

function connectAudioGraph(graph) {
  if (!graph || graph.connected || graph.ctx.state === 'closed') return;
  try {
    graph.source.connect(graph.dryGain);
    graph.dryGain.connect(graph.outputGain);

    graph.source.connect(graph.compressor);
    graph.compressor.connect(graph.makeupGain);
    graph.makeupGain.connect(graph.wetGain);
    graph.wetGain.connect(graph.outputGain);

    graph.outputGain.connect(graph.ctx.destination);
    graph.connected = true;
  } catch {
    // ignore connection errors
  }
}

function disconnectAudioGraph(graph) {
  if (!graph || !graph.connected) return;
  try {
    graph.source.disconnect();
    graph.dryGain.disconnect();
    graph.compressor.disconnect();
    graph.makeupGain.disconnect();
    graph.wetGain.disconnect();
    graph.outputGain.disconnect();
  } catch {
    // ignore disconnect errors during teardown
  }
  graph.connected = false;
}

function setAudioParam(param, value, ctx) {
  if (!param || !Number.isFinite(value)) return;
  const now = ctx.currentTime;
  if (ctx.state === 'running') {
    param.setTargetAtTime(value, now, 0.012);
  } else {
    param.cancelScheduledValues(now);
    param.value = value;
  }
}

function withAudioStreamParam(url) {
  if (!url) return '';
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}stream=audio`;
}

function getItemDuration(item) {
  const srcDur = Math.max(
    0,
    (Number(item?.sourceEnd) || 0) - (Number(item?.sourceStart) || 0)
  );
  const speed = Math.max(0.25, Math.min(3, Number(item?.speed) || 1));
  return srcDur / speed;
}

function getStackedSequenceDuration(clips = [], audioClips = []) {
  const maxV = clips.reduce(
    (maxEnd, clip) =>
      Math.max(maxEnd, (Number(clip.timelineStart) || 0) + getClipDuration(clip)),
    0
  );
  const maxA = audioClips.reduce(
    (maxEnd, ac) =>
      Math.max(maxEnd, (Number(ac.timelineStart) || 0) + getItemDuration(ac)),
    0
  );
  return Math.max(maxV, maxA);
}

function findActiveClipsAt(clips = [], time = 0) {
  const t = Math.max(0, Number(time) || 0);
  const hits = [];

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const start = Number(clip.timelineStart) || 0;
    const end = start + getClipDuration(clip);
    if (t >= start && t < end - 0.0001) {
      hits.push({
        clip,
        index: i,
        track: Number(clip.trackIndex) || 0,
        sourceTime: (Number(clip.sourceStart) || 0) + (t - start),
      });
    }
  }

  if (hits.length === 0 && clips.length > 0) {
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const end = (Number(clip.timelineStart) || 0) + getClipDuration(clip);
      if (Math.abs(t - end) < 0.05) {
        hits.push({
          clip,
          index: i,
          track: Number(clip.trackIndex) || 0,
          sourceTime: Number(clip.sourceEnd) || 0,
        });
      }
    }
  }

  hits.sort((a, b) => a.track - b.track);
  return hits;
}

function findActiveAudioOnChannel(audioClips, trackIndex, assetId, time) {
  const t = Math.max(0, Number(time) || 0);
  let active = null;
  for (let i = 0; i < audioClips.length; i++) {
    const ac = audioClips[i];
    if ((Number(ac.trackIndex) || 0) !== trackIndex || ac.assetId !== assetId) {
      continue;
    }
    const start = Number(ac.timelineStart) || 0;
    const end = start + getItemDuration(ac);
    if (t >= start && t < end) {
      active = ac;
    }
  }
  return active;
}

function findNextUpcomingAudio(audioClips, trackIndex, assetId, time) {
  let next = null;
  for (let i = 0; i < audioClips.length; i++) {
    const ac = audioClips[i];
    if ((Number(ac.trackIndex) || 0) !== trackIndex || ac.assetId !== assetId) {
      continue;
    }
    const start = Number(ac.timelineStart) || 0;
    if (start > time && start - time <= 2.5) {
      if (!next || start < Number(next.timelineStart)) {
        next = ac;
      }
    }
  }
  return next;
}

function findNextUpcomingVideo(clips, assetId, time) {
  let next = null;
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    if (clip.assetId !== assetId) continue;
    const start = Number(clip.timelineStart) || 0;
    if (start > time && start - time <= 2.5) {
      if (!next || start < Number(next.timelineStart)) {
        next = clip;
      }
    }
  }
  return next;
}

function getCroppedVideoStyle(asset, box, containerW, containerH) {
  if (!box || !asset?.width || !asset?.height) return undefined;
  const natW = Number(asset.width);
  const natH = Number(asset.height);
  const cropW = Math.max(1, natW * Number(box.w || 1));
  const cropH = Math.max(1, natH * Number(box.h || 1));
  const s = Math.max(containerW / cropW, containerH / cropH);
  const dispW = natW * s;
  const dispH = natH * s;
  const cx = (Number(box.x || 0) + Number(box.w || 1) / 2) * dispW;
  const cy = (Number(box.y || 0) + Number(box.h || 1) / 2) * dispH;
  return {
    width: `${dispW}px`,
    height: `${dispH}px`,
    maxWidth: 'none',
    left: `${containerW / 2 - cx}px`,
    top: `${containerH / 2 - cy}px`,
  };
}

export function VideoPreview({
  project,
  fallbackAsset,
  timelineTime,
  isPlaying,
  showCaptions = true,
  isMuted: controlledMuted,
  selectedOverlayId = null,
  selectedCaptionId = null,
  onSelectOverlay,
  onUpdateOverlay,
  onDeleteOverlay,
  onSelectCaption,
  onUpdateCaption,
  captionSync = DEFAULT_CAPTION_SYNC,
  onChangeCaptionSync,
  onPatchCaptionStyle,
  onToggleMute,
  onTimeChange,
  onPlayStateChange,
}) {
  const videoRefs = useRef(new Map());
  const audioRefs = useRef(new Map());
  const audioGraphRefs = useRef(new Map());
  const matteRef = useRef(null);
  const stageRef = useRef(null);
  const facecamCanvasRef = useRef(null);
  const captionCanvasRef = useRef(null);

  const [matteSize, setMatteSize] = useState({ width: 640, height: 360 });
  const [internalMuted, setInternalMuted] = useState(false);
  const [failedAssets, setFailedAssets] = useState({});
  const [retryCounts, setRetryCounts] = useState({});
  const [smoothTime, setSmoothTime] = useState(timelineTime);
  const [fontsVersion, setFontsVersion] = useState(0);

  const [draggingInfo, setDraggingInfo] = useState(null);
  const [resizingInfo, setResizingInfo] = useState(null);
  const [editingOverlayId, setEditingOverlayId] = useState(null);
  const [editingCaptionId, setEditingCaptionId] = useState(null);
  const [showSyncMenu, setShowSyncMenu] = useState(false);

  const isMuted =
    controlledMuted !== undefined ? Boolean(controlledMuted) : internalMuted;

  const aspectRatio = project.settings?.aspectRatio || '16:9';
  const targetRatio = RATIO_MAP[aspectRatio] || 16 / 9;

  // Resume shared AudioContext on any user interaction
  useEffect(() => {
    const unlockAudioContext = () => {
      if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', unlockAudioContext, { passive: true });
    window.addEventListener('keydown', unlockAudioContext, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudioContext);
      window.removeEventListener('keydown', unlockAudioContext);
    };
  }, []);

  // Disconnect (never close!) Web Audio nodes when VideoPreview unmounts
  useEffect(() => {
    return () => {
      for (const graph of audioGraphRefs.current.values()) {
        disconnectAudioGraph(graph);
      }
      audioGraphRefs.current.clear();
    };
  }, []);

  const ensureAudioGraph = (channelKey, el) => {
    if (!el) return null;

    // Reuse existing 1-to-1 graph bound to this <audio> DOM element and reconnect if needed
    const existingByEl = audioGraphByEl.get(el);
    if (existingByEl && existingByEl.ctx.state !== 'closed') {
      if (!existingByEl.connected) {
        connectAudioGraph(existingByEl);
      }
      audioGraphRefs.current.set(channelKey, existingByEl);
      return existingByEl;
    }

    try {
      const ctx = getSharedAudioContext();
      if (!ctx) return null;

      const source = ctx.createMediaElementSource(el);
      const dryGain = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      const makeupGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const outputGain = ctx.createGain();

      dryGain.gain.value = 1;
      wetGain.gain.value = 0;
      makeupGain.gain.value = 1;
      outputGain.gain.value = 1;

      const node = {
        el,
        ctx,
        source,
        dryGain,
        compressor,
        makeupGain,
        wetGain,
        outputGain,
        connected: false,
      };

      connectAudioGraph(node);
      audioGraphByEl.set(el, node);
      audioGraphRefs.current.set(channelKey, node);
      return node;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts?.ready) return;
    let active = true;
    document.fonts.ready.then(() => {
      if (active) setFontsVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const el = matteRef.current;
    if (!el) return undefined;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const pad = 28;
      setMatteSize({
        width: Math.max(120, rect.width - pad),
        height: Math.max(120, rect.height - pad),
      });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  let stageWidth = matteSize.width;
  let stageHeight = stageWidth / targetRatio;
  if (stageHeight > matteSize.height) {
    stageHeight = matteSize.height;
    stageWidth = stageHeight * targetRatio;
  }
  stageWidth = Math.round(stageWidth);
  stageHeight = Math.round(stageHeight);

  const sideMatteSpace = Math.max(0, (matteSize.width - stageWidth) / 2);
  const dockSyncOutsideStage = sideMatteSpace >= 224;
  const textScale = getRatioTextScale(stageWidth, aspectRatio);

  const clips = Array.isArray(project.clips) ? project.clips : [];
  const audioClips = Array.isArray(project.audioClips)
    ? project.audioClips
    : [];
  const hasIndependentAudio = audioClips.length > 0;
  const hasClips = clips.length > 0;
  const hasAnyTimeline = hasClips || hasIndependentAudio;

  const totalDuration = hasAnyTimeline
    ? getStackedSequenceDuration(clips, audioClips)
    : fallbackAsset?.duration || 0;

  const videoPool = useMemo(() => {
    const seen = new Map();
    for (const clip of clips) {
      const asset = project.assets?.[clip.assetId];
      if (asset?.url && !seen.has(asset.assetId)) {
        seen.set(asset.assetId, asset);
      }
    }
    if (!hasClips && fallbackAsset?.url && !seen.has(fallbackAsset.assetId)) {
      seen.set(fallbackAsset.assetId, fallbackAsset);
    }
    return Array.from(seen.values());
  }, [clips, project.assets, hasClips, fallbackAsset]);

  // Clear stale error records for assets no longer in the pool
  useEffect(() => {
    const validIds = new Set(videoPool.map((a) => a.assetId));
    setFailedAssets((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((k) => validIds.has(k))) return prev;
      const next = {};
      for (const k of keys) {
        if (validIds.has(k)) next[k] = prev[k];
      }
      return next;
    });
  }, [videoPool]);

  const audioChannels = useMemo(() => {
    const seen = new Map();
    for (const ac of audioClips) {
      const asset = project.assets?.[ac.assetId];
      if (!asset?.url) continue;
      const trackIndex = Number(ac.trackIndex) || 0;
      const key = `${trackIndex}::${ac.assetId}`;
      if (!seen.has(key)) {
        seen.set(key, {
          key,
          trackIndex,
          assetId: ac.assetId,
          url: withAudioStreamParam(resolveMediaUrl(asset.url)),
        });
      }
    }
    return Array.from(seen.values());
  }, [audioClips, project.assets]);

  // Disconnect graphs ONLY when an audio channel is removed from the timeline
  useEffect(() => {
    const activeKeys = new Set(audioChannels.map((ch) => ch.key));
    for (const [key, graph] of audioGraphRefs.current.entries()) {
      if (!activeKeys.has(key)) {
        disconnectAudioGraph(graph);
        audioGraphRefs.current.delete(key);
      }
    }
  }, [audioChannels]);

  const liveTimeRef = useRef(timelineTime);
  const timelineTimeRef = useRef(timelineTime);
  timelineTimeRef.current = timelineTime;

  const clipsRef = useRef(clips);
  clipsRef.current = clips;

  const audioClipsRef = useRef(audioClips);
  audioClipsRef.current = audioClips;

  const audioChannelsRef = useRef(audioChannels);
  audioChannelsRef.current = audioChannels;

  const videoPoolRef = useRef(videoPool);
  videoPoolRef.current = videoPool;

  const fallbackAssetRef = useRef(fallbackAsset);
  fallbackAssetRef.current = fallbackAsset;

  const totalDurationRef = useRef(totalDuration);
  totalDurationRef.current = totalDuration;

  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const hasIndependentAudioRef = useRef(hasIndependentAudio);
  hasIndependentAudioRef.current = hasIndependentAudio;

  const failedAssetsRef = useRef(failedAssets);
  failedAssetsRef.current = failedAssets;

  const onTimeChangeRef = useRef(onTimeChange);
  onTimeChangeRef.current = onTimeChange;

  const onPlayStateChangeRef = useRef(onPlayStateChange);
  onPlayStateChangeRef.current = onPlayStateChange;

  useEffect(() => {
    if (editingOverlayId && editingOverlayId !== selectedOverlayId) {
      setEditingOverlayId(null);
    }
  }, [selectedOverlayId, editingOverlayId]);

  useEffect(() => {
    if (editingCaptionId && editingCaptionId !== selectedCaptionId) {
      setEditingCaptionId(null);
    }
    if (!selectedCaptionId) {
      setShowSyncMenu(false);
    }
  }, [selectedCaptionId, editingCaptionId]);

  const clearAssetError = (assetId) => {
    setFailedAssets((prev) => {
      if (!prev[assetId]) return prev;
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  };

  const handleVideoElementError = (asset, mediaErr) => {
    const assetId = asset.assetId;
    const url = resolveMediaUrl(asset.url);

    let initial = {
      kind: 'codec',
      title: 'Browser preview unavailable for this codec',
      detail: 'Your browser cannot natively decode this container or video codec.',
    };

    if (mediaErr?.code === 2) {
      initial = {
        kind: 'network',
        title: 'Media stream interrupted',
        detail:
          'Could not read video stream from the local server. Confirm `npm run dev:api` is running.',
      };
    }

    setFailedAssets((prev) => ({ ...prev, [assetId]: initial }));

    fetch(url, { method: 'HEAD' })
      .then((res) => {
        if (res.status === 404) {
          setFailedAssets((prev) => ({
            ...prev,
            [assetId]: {
              kind: 'missing',
              title: 'Media file missing on disk',
              detail:
                'The source video file is no longer in local uploads. Re-import the video or remove this clip from the timeline.',
            },
          }));
        } else if (!res.ok) {
          setFailedAssets((prev) => ({
            ...prev,
            [assetId]: {
              kind: 'network',
              title: `Media server error (${res.status})`,
              detail:
                'The local API server returned an error while serving this video.',
            },
          }));
        }
      })
      .catch(() => {
        setFailedAssets((prev) => ({
          ...prev,
          [assetId]: {
            kind: 'network',
            title: 'Cannot reach local media server',
            detail:
              'Confirm `npm run dev:api` is running on port 4000, then click Retry.',
          },
        }));
      });
  };

  const handleRetryAsset = (assetId) => {
    if (!assetId) return;
    clearAssetError(assetId);
    setRetryCounts((prev) => ({
      ...prev,
      [assetId]: (prev[assetId] || 0) + 1,
    }));
  };

  const syncAudioChannelsAt = (t, playing) => {
    const channels = audioChannelsRef.current;
    const allAudio = audioClipsRef.current;
    const monitorMuted = isMutedRef.current;

    for (let i = 0; i < channels.length; i++) {
      const ch = channels[i];
      const el = audioRefs.current.get(ch.key);
      if (!el) continue;

      const activeAc = findActiveAudioOnChannel(
        allAudio,
        ch.trackIndex,
        ch.assetId,
        t
      );

      if (activeAc) {
        const start = Number(activeAc.timelineStart) || 0;
        const srcStart = Number(activeAc.sourceStart) || 0;
        const speed = Math.max(0.25, Math.min(3, Number(activeAc.speed) || 1));
        const preservePitch = activeAc.preservePitch !== false;
        const playDur = getItemDuration(activeAc);

        if (Math.abs(el.playbackRate - speed) > 0.01) {
          el.playbackRate = speed;
        }
        if ('preservesPitch' in el) el.preservesPitch = preservePitch;
        if ('webkitPreservesPitch' in el) {
          el.webkitPreservesPitch = preservePitch;
        }

        const elapsed = Math.max(0, t - start);
        const remaining = Math.max(0, playDur - elapsed);
        const fadeIn = Math.max(0, Number(activeAc.fadeIn) || 0);
        const fadeOut = Math.max(0, Number(activeAc.fadeOut) || 0);
        let fadeMult = 1;
        if (fadeIn > 0.01 && elapsed < fadeIn) fadeMult *= elapsed / fadeIn;
        if (fadeOut > 0.01 && remaining < fadeOut) {
          fadeMult *= remaining / fadeOut;
        }

        const baseVol =
          activeAc.volume != null ? Math.max(0, Number(activeAc.volume)) : 1;
        const targetGain = Math.max(0, baseVol * fadeMult);
        el.muted = monitorMuted || Boolean(activeAc.muted);

        // Per-Clip Live Web Audio Compressor with True Dry/Wet Bypass & Pre-Fader Gain
        const comp = resolveAudioCompressor(activeAc.compressor);
        const existingGraph =
          audioGraphByEl.get(el) || audioGraphRefs.current.get(ch.key);
        const graph =
          comp.enabled || targetGain > 1
            ? ensureAudioGraph(ch.key, el)
            : existingGraph
              ? ensureAudioGraph(ch.key, el)
              : null;

        if (graph) {
          el.volume = 1;
          const { ctx, dryGain, compressor, makeupGain, wetGain, outputGain } =
            graph;
          if (playing && ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
          }

          setAudioParam(outputGain.gain, targetGain, ctx);

          if (comp.enabled) {
            setAudioParam(compressor.threshold, comp.threshold, ctx);
            setAudioParam(compressor.knee, comp.knee, ctx);
            setAudioParam(compressor.ratio, comp.ratio, ctx);
            setAudioParam(compressor.attack, comp.attack, ctx);
            setAudioParam(compressor.release, comp.release, ctx);
            const linearMakeup = Math.pow(10, comp.makeupDb / 20);
            setAudioParam(makeupGain.gain, linearMakeup, ctx);
            setAudioParam(dryGain.gain, 0, ctx);
            setAudioParam(wetGain.gain, 1, ctx);
          } else {
            setAudioParam(dryGain.gain, 1, ctx);
            setAudioParam(wetGain.gain, 0, ctx);
          }
        } else {
          el.volume = Math.max(0, Math.min(1, targetGain));
        }

        const targetSrc = srcStart + elapsed * speed;
        const drift = Math.abs(el.currentTime - targetSrc);
        const maxDrift = playing ? 0.24 * speed : 0.04;

        if (!el.seeking && drift > maxDrift) {
          try {
            el.currentTime = targetSrc;
          } catch {
            // wait for metadata
          }
        }

        if (playing) {
          if (el.paused) el.play().catch(() => {});
        } else if (!el.paused) {
          el.pause();
        }
      } else {
        if (!el.paused) el.pause();
        const upcoming = findNextUpcomingAudio(
          allAudio,
          ch.trackIndex,
          ch.assetId,
          t
        );
        if (upcoming && !el.seeking) {
          const upSrc = Number(upcoming.sourceStart) || 0;
          if (Math.abs(el.currentTime - upSrc) > 0.08) {
            try {
              el.currentTime = upSrc;
            } catch {
              // wait for metadata
            }
          }
        }
      }
    }
  };

  // Paused / Scrub sync: keep ALL stacked active video layers (V1 + V2 Facecam) & audio locked to timelineTime
  useEffect(() => {
    if (isPlaying) return;

    liveTimeRef.current = timelineTime;
    setSmoothTime(timelineTime);

    const currClips = clipsRef.current;
    const activeHits =
      currClips.length > 0 ? findActiveClipsAt(currClips, timelineTime) : [];

    const hitByAssetId = new Map();
    if (currClips.length > 0) {
      for (const h of activeHits) {
        hitByAssetId.set(h.clip.assetId, h);
      }
    } else if (fallbackAssetRef.current?.assetId) {
      hitByAssetId.set(fallbackAssetRef.current.assetId, {
        clip: null,
        sourceTime: Math.min(timelineTime, totalDurationRef.current),
      });
    }

    for (const [assetId, v] of videoRefs.current.entries()) {
      if (!v) continue;
      if (!v.paused) v.pause();

      const h = hitByAssetId.get(assetId);
      if (h && !failedAssetsRef.current[assetId]) {
        const clipVol =
          h.clip?.volume != null
            ? Math.max(0, Math.min(1, Number(h.clip.volume)))
            : 1;
        v.volume = clipVol;
        v.muted = hasIndependentAudioRef.current
          ? true
          : isMutedRef.current || Boolean(h.clip?.muted);

        if (Math.abs(v.currentTime - h.sourceTime) > 0.04) {
          try {
            v.currentTime = h.sourceTime;
          } catch {
            // handled on loadedmetadata
          }
        }
      }
    }

    if (hasIndependentAudioRef.current) {
      syncAudioChannelsAt(timelineTime, false);
    }
  }, [
    isPlaying,
    timelineTime,
    clips,
    audioClips,
    fallbackAsset?.assetId,
    isMuted,
    hasIndependentAudio,
    videoPool.length,
    audioChannels.length,
  ]);

  // Master Monotonic 60fps Playback Engine — zero backwards playhead jumps across V1/V2/Facecam cuts
  useEffect(() => {
    if (!isPlaying) return undefined;

    setShowSyncMenu(false);

    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }

    let startT = timelineTimeRef.current;
    if (totalDurationRef.current > 0 && startT >= totalDurationRef.current - 0.08) {
      startT = 0;
    }
    liveTimeRef.current = startT;
    setSmoothTime(startT);

    const pauseVideosOutside = (keepAssetIds) => {
      for (const [assetId, v] of videoRefs.current.entries()) {
        if (v && !keepAssetIds.has(assetId) && !v.paused) {
          v.pause();
        }
      }
    };

    const pauseAllMedia = () => {
      for (const v of videoRefs.current.values()) {
        if (v && !v.paused) v.pause();
      }
      for (const a of audioRefs.current.values()) {
        if (a && !a.paused) a.pause();
      }
    };

    let prevActiveClipIds = new Set();

    const syncStackedVideosAt = (activeHits, forceTightSync) => {
      const keepAssetIds = new Set(activeHits.map((h) => h.clip.assetId));
      pauseVideosOutside(keepAssetIds);

      const primaryHit =
        activeHits.find((h) => h.clip.role !== 'facecam') ||
        activeHits[activeHits.length - 1] ||
        null;

      for (let i = 0; i < activeHits.length; i++) {
        const { clip, sourceTime } = activeHits[i];
        const v = videoRefs.current.get(clip.assetId);
        if (!v || failedAssetsRef.current[clip.assetId]) continue;

        const isPrimaryAudioHolder =
          Boolean(primaryHit) && clip.id === primaryHit.clip.id;
        v.volume =
          clip.volume != null
            ? Math.max(0, Math.min(1, Number(clip.volume)))
            : 1;
        v.muted =
          hasIndependentAudioRef.current ||
          !isPrimaryAudioHolder ||
          isMutedRef.current ||
          Boolean(clip.muted);

        const isNewlyEntered = !prevActiveClipIds.has(clip.id);
        const drift = Math.abs(v.currentTime - sourceTime);
        const maxDrift = forceTightSync || isNewlyEntered ? 0.08 : 0.24;

        if (!v.seeking && drift > maxDrift) {
          try {
            v.currentTime = sourceTime;
          } catch {
            // wait for metadata
          }
        }

        if (v.paused && !v.seeking && (v.readyState >= 2 || forceTightSync)) {
          v.play().catch(() => {});
        }
      }

      prevActiveClipIds = new Set(activeHits.map((h) => h.clip.id));
    };

    const initClips = clipsRef.current;
    if (initClips.length > 0) {
      const initHits = findActiveClipsAt(initClips, startT);
      syncStackedVideosAt(initHits, true);
    } else if (fallbackAssetRef.current) {
      const fb = fallbackAssetRef.current;
      const v = videoRefs.current.get(fb.assetId);
      if (v && !failedAssetsRef.current[fb.assetId]) {
        v.volume = 1;
        v.muted = isMutedRef.current;
        if (Math.abs(v.currentTime - startT) > 0.06) {
          try {
            v.currentTime = startT;
          } catch {
            // ignore
          }
        }
        v.play().catch(() => {});
      }
    }

    if (hasIndependentAudioRef.current) {
      syncAudioChannelsAt(startT, true);
    }

    let rafId = 0;
    let lastPerf = performance.now();
    let lastParentSync = lastPerf;

    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastPerf) / 1000));
      lastPerf = now;

      const currClips = clipsRef.current;
      const currTotal = totalDurationRef.current;

      if (currClips.length === 0) {
        const fb = fallbackAssetRef.current;
        const v = fb ? videoRefs.current.get(fb.assetId) : null;
        if (v && !failedAssetsRef.current[fb.assetId]) {
          v.muted = isMutedRef.current;
          if (!v.paused && !v.seeking) {
            liveTimeRef.current = Math.max(liveTimeRef.current, v.currentTime);
          } else {
            liveTimeRef.current = Math.min(currTotal, liveTimeRef.current + dt);
          }
          if (
            v.ended ||
            (currTotal > 0 && liveTimeRef.current >= currTotal - 0.02)
          ) {
            pauseAllMedia();
            liveTimeRef.current = currTotal;
            setSmoothTime(currTotal);
            onTimeChangeRef.current(currTotal);
            onPlayStateChangeRef.current(false);
            return;
          }
        } else {
          liveTimeRef.current = Math.min(currTotal, liveTimeRef.current + dt);
        }
      } else {
        const nextT = liveTimeRef.current + dt;
        if (currTotal > 0 && nextT >= currTotal) {
          pauseAllMedia();
          liveTimeRef.current = currTotal;
          setSmoothTime(currTotal);
          onTimeChangeRef.current(currTotal);
          onPlayStateChangeRef.current(false);
          return;
        }
        liveTimeRef.current = nextT;

        const activeHits = findActiveClipsAt(currClips, nextT);
        syncStackedVideosAt(activeHits, false);

        const activeAssetSet = new Set(activeHits.map((h) => h.clip.assetId));
        for (const asset of videoPoolRef.current) {
          if (activeAssetSet.has(asset.assetId)) continue;
          const v = videoRefs.current.get(asset.assetId);
          if (!v || !v.paused || v.seeking) continue;
          const upcoming = findNextUpcomingVideo(
            currClips,
            asset.assetId,
            nextT
          );
          if (upcoming) {
            const upSrc = Number(upcoming.sourceStart) || 0;
            if (Math.abs(v.currentTime - upSrc) > 0.08) {
              try {
                v.currentTime = upSrc;
              } catch {
                // ignore
              }
            }
          }
        }
      }

      if (hasIndependentAudioRef.current) {
        syncAudioChannelsAt(liveTimeRef.current, true);
      }

      setSmoothTime(liveTimeRef.current);

      if (now - lastParentSync >= 16) {
        lastParentSync = now;
        onTimeChangeRef.current(liveTimeRef.current);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      pauseAllMedia();
      onTimeChangeRef.current(liveTimeRef.current);
    };
  }, [isPlaying]);

  const liveTime = isPlaying ? smoothTime : timelineTime;

  const activeStack = hasClips ? findActiveClipsAt(clips, liveTime) : [];
  const activeHit =
    activeStack.length > 0 ? activeStack[activeStack.length - 1] : null;

  const activeAsset = hasClips
    ? activeHit
      ? project.assets[activeHit.clip.assetId]
      : null
    : fallbackAsset;
  const activeAssetId = activeAsset?.assetId || null;
  const activePlaybackError = activeAssetId ? failedAssets[activeAssetId] : null;
  const fps = activeAsset?.fps || project.settings?.fps || 30;

  // Legacy single-clip split/pip support when no stacked layerRect clips exist
  const hasLayerRectStack = activeStack.some((h) => Boolean(h.clip?.layerRect));
  const legacyCrop = hasLayerRectStack
    ? null
    : activeHit?.clip?.crop || project.settings?.cropLayout || null;
  const legacyCropMode =
    legacyCrop?.mode === 'split' || legacyCrop?.mode === 'pip'
      ? legacyCrop.mode
      : 'fill';
  const splitRatio = Math.max(
    0.2,
    Math.min(0.65, Number(legacyCrop?.splitRatio ?? 0.36))
  );
  const splitTopH = Math.round(stageHeight * splitRatio);
  const splitBotH = stageHeight - splitTopH;

  useEffect(() => {
    if (legacyCropMode !== 'split' && legacyCropMode !== 'pip') return undefined;
    let rafId = 0;

    const drawFacecam = () => {
      const canvas = facecamCanvasRef.current;
      const v = activeAssetId ? videoRefs.current.get(activeAssetId) : null;
      if (
        canvas &&
        v &&
        v.readyState >= 2 &&
        v.videoWidth > 0 &&
        v.videoHeight > 0
      ) {
        const fc = legacyCrop?.facecam || {
          x: 0.01,
          y: 0.02,
          w: 0.27,
          h: 0.34,
        };
        const sx = fc.x * v.videoWidth;
        const sy = fc.y * v.videoHeight;
        const sw = Math.max(1, fc.w * v.videoWidth);
        const sh = Math.max(1, fc.h * v.videoHeight);

        const dw = canvas.width;
        const dh = canvas.height;
        const scale = Math.max(dw / sw, dh / sh);
        const rw = sw * scale;
        const rh = sh * scale;
        const dx = (dw - rw) / 2;
        const dy = (dh - rh) / 2;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, dw, dh);
          ctx.drawImage(v, sx, sy, sw, sh, dx, dy, rw, rh);
        }
      }
      if (isPlaying) {
        rafId = window.requestAnimationFrame(drawFacecam);
      }
    };

    drawFacecam();
    const v = activeAssetId ? videoRefs.current.get(activeAssetId) : null;
    if (v && !isPlaying) {
      v.addEventListener('seeked', drawFacecam);
      v.addEventListener('loadeddata', drawFacecam);
      return () => {
        v.removeEventListener('seeked', drawFacecam);
        v.removeEventListener('loadeddata', drawFacecam);
      };
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    legacyCropMode,
    activeAssetId,
    legacyCrop,
    isPlaying,
    liveTime,
    stageWidth,
    stageHeight,
  ]);

  // Shared 1:1 WYSIWYG Canvas layout for both Captions & Text Overlays
  const frameLayout = useMemo(
    () =>
      computeFrameLayout({
        width: stageWidth,
        height: stageHeight,
        aspectRatio,
        time: liveTime,
        project,
        showCaptions: Boolean(showCaptions && activeAsset && !activePlaybackError),
      }),
    [
      stageWidth,
      stageHeight,
      aspectRatio,
      liveTime,
      project,
      showCaptions,
      activeAsset,
      activePlaybackError,
      fontsVersion,
    ]
  );

  useEffect(() => {
    const canvas = captionCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(2, Math.round(stageWidth * dpr));
    const targetH = Math.max(2, Math.round(stageHeight * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageWidth, stageHeight);
    renderLayoutToCanvas(ctx, frameLayout, {
      excludeCaptionId: editingCaptionId,
      excludeOverlayId: editingOverlayId,
    });
  }, [frameLayout, stageWidth, stageHeight, editingCaptionId, editingOverlayId]);

  const activeCaption =
    showCaptions && activeAsset && !activePlaybackError
      ? getActiveCaption(project.captions, liveTime)
      : null;

  const captionTheme = resolveEffectiveCaptionTheme(
    project.settings,
    activeCaption
  );
  const captionX = captionTheme.x != null ? Number(captionTheme.x) : 50;
  const captionY =
    captionTheme.y != null
      ? Number(captionTheme.y)
      : captionTheme.position === 'top'
        ? 14
        : captionTheme.position === 'middle'
          ? 50
          : 84;
  const captionBoxWidthPct =
    captionTheme.boxWidth != null ? Number(captionTheme.boxWidth) : 86;
  const captionMaxWidthPx = Math.max(
    80,
    Math.round((captionBoxWidthPct / 100) * stageWidth)
  );

  const activeOverlays = (project.textOverlays || []).filter(
    (item) =>
      liveTime >= Number(item.start ?? 0) &&
      liveTime <= Number(item.end ?? 0)
  );

  const overlayBoxById = useMemo(() => {
    const map = new Map();
    for (const ov of frameLayout.overlays || []) {
      map.set(ov.id, ov.box);
    }
    return map;
  }, [frameLayout.overlays]);

  const captionBox = frameLayout.caption?.box || null;

  const startStageDrag = (e, { id, initialX, initialY, onCommit }) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    setShowSyncMenu(false);
    const rect = stageEl.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let moved = false;

    const onMove = (moveEvt) => {
      const dx = moveEvt.clientX - startClientX;
      const dy = moveEvt.clientY - startClientY;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      moved = true;

      let nextX = Math.max(6, Math.min(94, initialX + (dx / rect.width) * 100));
      let nextY = Math.max(6, Math.min(94, initialY + (dy / rect.height) * 100));

      const snappedCenterX = Math.abs(nextX - 50) < 1.8;
      const snappedCenterY = Math.abs(nextY - 50) < 1.8;
      if (snappedCenterX) nextX = 50;
      if (snappedCenterY) nextY = 50;

      nextX = Math.round(nextX * 10) / 10;
      nextY = Math.round(nextY * 10) / 10;

      setDraggingInfo({
        id,
        x: nextX,
        y: nextY,
        snappedCenterX,
        snappedCenterY,
      });

      onCommit(nextX, nextY);
    };

    const onUp = () => {
      setDraggingInfo(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startCornerResize = (e, { id, origSize, sx, sy, onCommit }) => {
    e.stopPropagation();
    e.preventDefault();
    setShowSyncMenu(false);

    const startX = e.clientX;
    const startY = e.clientY;
    setResizingInfo({ id, label: `Size ${origSize}px` });

    const onMove = (moveEvt) => {
      const dx = (moveEvt.clientX - startX) * sx;
      const dy = (moveEvt.clientY - startY) * sy;
      const deltaPx = ((dx + dy) * 0.45) / Math.max(0.35, textScale);
      const nextSize = Math.round(
        Math.max(12, Math.min(120, origSize + deltaPx))
      );

      setResizingInfo({ id, label: `Size ${nextSize}px` });
      onCommit(nextSize);
    };

    const onUp = () => {
      setResizingInfo(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startEdgeWidthResize = (e, { id, fallbackPct, dir, onCommit }) => {
    e.stopPropagation();
    e.preventDefault();
    setShowSyncMenu(false);

    const stageEl = stageRef.current;
    if (!stageEl) return;

    const stageRect = stageEl.getBoundingClientRect();
    const boxEl = e.currentTarget.parentElement;
    const measuredPct = boxEl
      ? (boxEl.getBoundingClientRect().width / stageRect.width) * 100
      : fallbackPct;
    const origWidthPct = Math.max(22, Math.min(96, Math.round(measuredPct)));
    const startX = e.clientX;

    setResizingInfo({ id, label: `Width ${origWidthPct}%` });

    const onMove = (moveEvt) => {
      const dx = moveEvt.clientX - startX;
      const deltaPct = ((dx * dir * 2) / stageRect.width) * 100;
      const nextWidthPct = Math.round(
        Math.max(22, Math.min(96, origWidthPct + deltaPct))
      );

      setResizingInfo({ id, label: `Width ${nextWidthPct}%` });
      onCommit(nextWidthPct);
    };

    const onUp = () => {
      setResizingInfo(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleOverlayPointerDown = (e, overlay) => {
    if (editingOverlayId === overlay.id) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectOverlay?.(overlay.id);
    if (!onUpdateOverlay) return;

    startStageDrag(e, {
      id: overlay.id,
      initialX: Number(overlay.x ?? 50),
      initialY: Number(overlay.y ?? 20),
      onCommit: (x, y) => onUpdateOverlay(overlay.id, { x, y }),
    });
  };

  const handleCaptionPointerDown = (e, caption) => {
    if (editingCaptionId === caption.id) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectCaption?.(caption.id);
    if (!onPatchCaptionStyle) return;

    startStageDrag(e, {
      id: `cap_${caption.id}`,
      initialX: captionX,
      initialY: captionY,
      onCommit: (x, y) =>
        onPatchCaptionStyle(
          {
            x,
            y,
            position: y < 33 ? 'top' : y > 67 ? 'bottom' : 'middle',
          },
          caption.id
        ),
    });
  };

  const togglePlay = () => {
    if (!hasAnyTimeline && !fallbackAsset) return;
    if (sharedAudioCtx && sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    if (!isPlaying && totalDuration > 0 && liveTime >= totalDuration - 0.08) {
      liveTimeRef.current = 0;
      setSmoothTime(0);
      onTimeChange(0);
      onPlayStateChange(true);
      return;
    }
    onPlayStateChange(!isPlaying);
  };

  const handleToggleMute = () => {
    if (onToggleMute) {
      onToggleMute();
    } else {
      setInternalMuted((prev) => !prev);
    }
  };

  const isCaptionSelected = Boolean(
    activeCaption && activeCaption.id === selectedCaptionId
  );
  const isCaptionEditing = Boolean(
    activeCaption && activeCaption.id === editingCaptionId
  );
  const isCaptionDragging = Boolean(
    activeCaption && draggingInfo?.id === `cap_${activeCaption.id}`
  );
  const captionCssStyle = buildTextCssStyle(captionTheme, textScale);

  const syncedCount = CAPTION_SYNC_OPTIONS.filter(
    (opt) => captionSync[opt.key] !== false
  ).length;
  const allSynced = syncedCount === CAPTION_SYNC_OPTIONS.length;
  const syncButtonLabel =
    syncedCount === 0
      ? 'This only'
      : allSynced
        ? 'Sync all'
        : `Sync ${syncedCount}/${CAPTION_SYNC_OPTIONS.length}`;

  const toolbarBelow = captionBox ? captionBox.top < 36 : captionY < 20;

  const isSyncMenuVisible =
    showSyncMenu &&
    Boolean(activeCaption) &&
    isCaptionSelected &&
    !isCaptionEditing &&
    !isCaptionDragging &&
    !resizingInfo;

  const syncMenuCard = isSyncMenuVisible ? (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`z-50 w-[212px] whitespace-normal text-left rounded-xl bg-[#141418]/98 backdrop-blur-md border border-white/14 p-2.5 shadow-[0_16px_48px_rgba(0,0,0,0.8)] flex flex-col gap-2 ${
        dockSyncOutsideStage
          ? 'absolute left-full ml-3 bottom-3'
          : 'absolute top-2.5 right-3'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[11px] font-semibold text-white">
          Apply to all captions
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onChangeCaptionSync?.({
                position: !allSynced,
                size: !allSynced,
                font: !allSynced,
                color: !allSynced,
              })
            }
            className="text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
          >
            {allSynced ? 'None' : 'All'}
          </button>
          <button
            type="button"
            onClick={() => setShowSyncMenu(false)}
            aria-label="Close sync settings"
            className="h-4.5 w-4.5 rounded text-text-muted hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X size={11} />
          </button>
        </div>
      </div>

      <p className="text-[10px] leading-snug text-text-muted">
        Checked settings apply to all captions. Unchecked ones only edit this caption.
      </p>

      <div className="flex flex-col gap-0.5">
        {CAPTION_SYNC_OPTIONS.map((opt) => {
          const checked = captionSync[opt.key] !== false;
          return (
            <label
              key={opt.key}
              className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-white/[0.06] text-[11px] text-text-primary cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) =>
                  onChangeCaptionSync?.({
                    ...captionSync,
                    [opt.key]: e.target.checked,
                  })
                }
                className="accent-amber-400 h-3.5 w-3.5 cursor-pointer shrink-0"
              />
              <span>{opt.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <section className="flex-1 min-w-0 rounded-xl bg-base border border-border-subtle flex flex-col overflow-hidden">
      {hasIndependentAudio && (
        <div className="hidden" aria-hidden="true">
          {audioChannels.map((ch) => (
            <audio
              key={ch.key}
              crossOrigin="anonymous"
              ref={(node) => {
                if (node) {
                  audioRefs.current.set(ch.key, node);
                } else {
                  audioRefs.current.delete(ch.key);
                }
              }}
              src={ch.url}
              preload="auto"
            />
          ))}
        </div>
      )}

      {/* Preview Matte */}
      <div
        ref={matteRef}
        onClick={() => {
          setEditingOverlayId(null);
          setEditingCaptionId(null);
          setShowSyncMenu(false);
        }}
        className="flex-1 min-h-0 flex items-center justify-center bg-[#070709] overflow-hidden relative"
      >
        {draggingInfo && (
          <div className="absolute top-2.5 right-3 z-20 px-2 py-0.5 rounded-md bg-white text-[#09090b] text-[11px] font-semibold tabular-nums pointer-events-none">
            X {Math.round(draggingInfo.x)}% &middot; Y {Math.round(draggingInfo.y)}%
          </div>
        )}
        {resizingInfo && (
          <div className="absolute top-2.5 right-3 z-20 px-2 py-0.5 rounded-md bg-white text-[#09090b] text-[11px] font-semibold tabular-nums pointer-events-none">
            {resizingInfo.label}
          </div>
        )}

        {!dockSyncOutsideStage && syncMenuCard}

        {/* Aspect-Ratio-Locked Stage Wrapper */}
        <div
          ref={stageRef}
          style={{ width: `${stageWidth}px`, height: `${stageHeight}px` }}
          className="relative overflow-visible transition-[width,height] duration-150"
        >
          {/* Clipped Media Frame */}
          <div className="absolute inset-0 bg-black rounded-lg border border-white/10 overflow-hidden shadow-2xl flex items-center justify-center">
            <div
              style={
                !hasLayerRectStack && legacyCropMode === 'split'
                  ? {
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: `${splitTopH}px`,
                      height: `${splitBotH}px`,
                      overflow: 'hidden',
                    }
                  : { position: 'absolute', inset: 0, overflow: 'hidden' }
              }
            >
              {videoPool.map((asset) => {
                const layerHit = hasClips
                  ? activeStack.find((h) => h.clip.assetId === asset.assetId)
                  : asset.assetId === activeAssetId
                    ? { clip: null, track: 0 }
                    : null;

                const isVisible =
                  Boolean(layerHit) && !failedAssets[asset.assetId];
                const clipObj = layerHit?.clip || null;
                const lr = clipObj?.layerRect || null;

                const effectiveCrop =
                  clipObj?.crop ||
                  (clipObj?.role !== 'facecam'
                    ? project.settings?.cropLayout
                    : null);
                const manualBox =
                  effectiveCrop?.mode === 'manual' && effectiveCrop?.manualBox
                    ? effectiveCrop.manualBox
                    : !hasLayerRectStack &&
                        (legacyCropMode === 'split' || legacyCropMode === 'pip')
                      ? legacyCrop?.gameplay
                      : null;

                const layerW = lr
                  ? Math.max(2, Math.round(Number(lr.w ?? 1) * stageWidth))
                  : stageWidth;
                const layerH = lr
                  ? Math.max(2, Math.round(Number(lr.h ?? 1) * stageHeight))
                  : !hasLayerRectStack && legacyCropMode === 'split'
                    ? splitBotH
                    : stageHeight;

                const innerCropStyle = manualBox
                  ? getCroppedVideoStyle(asset, manualBox, layerW, layerH)
                  : undefined;

                const isTopSplit =
                  lr &&
                  !lr.rounded &&
                  (lr.dividerEdge === 'bottom' ||
                    (Number(lr.y || 0) <= 0.01 &&
                      Number(lr.h || 1) < 0.99 &&
                      Number(lr.w || 1) >= 0.98));

                const wrapperStyle = lr
                  ? {
                      left: `${Number(lr.x || 0) * 100}%`,
                      top: `${Number(lr.y || 0) * 100}%`,
                      width: `${Number(lr.w || 1) * 100}%`,
                      height: `${Number(lr.h || 1) * 100}%`,
                      borderRadius: lr.rounded ? '8px' : undefined,
                      border: lr.rounded
                        ? '1px solid rgba(255,255,255,0.25)'
                        : undefined,
                      borderBottom: isTopSplit
                        ? '1px solid rgba(255,255,255,0.22)'
                        : undefined,
                      borderRight:
                        lr.dividerEdge === 'right'
                          ? '1px solid rgba(255,255,255,0.22)'
                          : undefined,
                      borderLeft:
                        lr.dividerEdge === 'left'
                          ? '1px solid rgba(255,255,255,0.22)'
                          : undefined,
                      boxShadow: lr.rounded
                        ? '0 10px 28px rgba(0,0,0,0.65)'
                        : undefined,
                      zIndex: 10 + (layerHit?.track || 0),
                    }
                  : {
                      inset: 0,
                      zIndex: 10 + (layerHit?.track || 0),
                    };

                const retryCount = retryCounts[asset.assetId] || 0;

                return (
                  <div
                    key={asset.assetId}
                    style={wrapperStyle}
                    className={`absolute overflow-hidden ${
                      isVisible
                        ? 'opacity-100'
                        : 'opacity-0 z-0 pointer-events-none'
                    }`}
                  >
                    <video
                      key={`${asset.assetId}_${retryCount}`}
                      crossOrigin="anonymous"
                      ref={(node) => {
                        if (node) videoRefs.current.set(asset.assetId, node);
                        else videoRefs.current.delete(asset.assetId);
                      }}
                      src={resolveMediaUrl(asset.url)}
                      playsInline
                      muted={hasIndependentAudio || isMuted}
                      preload="auto"
                      style={innerCropStyle}
                      onClick={() => {
                        setEditingOverlayId(null);
                        setEditingCaptionId(null);
                        setShowSyncMenu(false);
                        togglePlay();
                      }}
                      onLoadedMetadata={(e) => {
                        clearAssetError(asset.assetId);
                        const v = e.currentTarget;
                        if (!isPlaying) {
                          const hitsNow = hasClips
                            ? findActiveClipsAt(
                                clipsRef.current,
                                liveTimeRef.current
                              )
                            : [];
                          const match = hitsNow.find(
                            (h) => h.clip.assetId === asset.assetId
                          );
                          if (
                            match ||
                            (!hasClips && asset.assetId === activeAssetId)
                          ) {
                            const srcT = match
                              ? match.sourceTime
                              : liveTimeRef.current;
                            try {
                              v.currentTime = srcT;
                            } catch {
                              // ignore
                            }
                          }
                        }
                      }}
                      onLoadedData={() => clearAssetError(asset.assetId)}
                      onError={(e) =>
                        handleVideoElementError(asset, e.currentTarget.error)
                      }
                      className={`absolute ${
                        innerCropStyle ? '' : 'inset-0 w-full h-full object-cover'
                      } cursor-pointer`}
                    />
                  </div>
                );
              })}
            </div>

            {!hasLayerRectStack &&
              activeAsset &&
              !activePlaybackError &&
              legacyCropMode === 'split' && (
                <canvas
                  ref={facecamCanvasRef}
                  width={Math.max(2, stageWidth)}
                  height={Math.max(2, splitTopH)}
                  onClick={togglePlay}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: `${stageWidth}px`,
                    height: `${splitTopH}px`,
                  }}
                  className="z-12 border-b border-white/15 cursor-pointer bg-black"
                />
              )}

            {!hasLayerRectStack &&
              activeAsset &&
              !activePlaybackError &&
              legacyCropMode === 'pip' &&
              (() => {
                const pipScale = Math.max(
                  0.18,
                  Math.min(0.55, Number(legacyCrop?.pipScale ?? 0.34))
                );
                const pipW = Math.round(stageWidth * pipScale);
                const pipH = Math.round(pipW * 0.75);
                const pipX = Math.round(
                  Math.max(
                    0,
                    Math.min(0.96, Number(legacyCrop?.pipX ?? 0.04))
                  ) *
                    (stageWidth - pipW)
                );
                const pipY = Math.round(
                  Math.max(
                    0,
                    Math.min(0.96, Number(legacyCrop?.pipY ?? 0.04))
                  ) *
                    (stageHeight - pipH)
                );
                return (
                  <canvas
                    ref={facecamCanvasRef}
                    width={Math.max(2, pipW)}
                    height={Math.max(2, pipH)}
                    onClick={togglePlay}
                    style={{
                      position: 'absolute',
                      left: `${pipX}px`,
                      top: `${pipY}px`,
                      width: `${pipW}px`,
                      height: `${pipH}px`,
                    }}
                    className="z-12 rounded-lg border border-white/25 shadow-xl cursor-pointer bg-black"
                  />
                );
              })()}

            {/* Exact 1:1 WYSIWYG Caption & Text Overlay Canvas (identical to MP4 export) */}
            <canvas
              ref={captionCanvasRef}
              style={{
                position: 'absolute',
                inset: 0,
                width: `${stageWidth}px`,
                height: `${stageHeight}px`,
              }}
              className="z-14 pointer-events-none"
            />

            {!activeAsset ? (
              <div className="relative z-10 w-full h-full flex flex-col items-center justify-center gap-1.5 select-none px-4 text-center">
                <Film size={20} strokeWidth={1.5} className="text-text-muted" />
                <span className="text-[12px] text-text-secondary">
                  {hasAnyTimeline
                    ? 'No video clip at playhead'
                    : `${aspectRatio} preview canvas`}
                </span>
                {!hasAnyTimeline && (
                  <span className="text-[11px] text-text-muted">
                    Import a video in Media and add it to the timeline
                  </span>
                )}
              </div>
            ) : activePlaybackError ? (
              <div className="relative z-20 w-full h-full p-6 flex flex-col items-center justify-center text-center gap-2.5 bg-black">
                <AlertTriangle
                  size={20}
                  strokeWidth={1.75}
                  className={
                    activePlaybackError.kind === 'missing'
                      ? 'text-red-400'
                      : 'text-status-warning'
                  }
                />
                <p className="text-[12px] font-medium text-text-primary">
                  {activePlaybackError.title}
                </p>
                <p className="text-[11px] text-text-secondary max-w-md leading-relaxed">
                  {activePlaybackError.detail}
                  {activePlaybackError.kind === 'codec' &&
                  activeAsset.videoCodec
                    ? ` (${activeAsset.videoCodec.toUpperCase()}, ${activeAsset.width}×${activeAsset.height})`
                    : ''}
                </p>
                <Button
                  variant="secondary"
                  size="compact"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRetryAsset(activeAssetId);
                  }}
                >
                  <RefreshCw size={12} />
                  Retry
                </Button>
              </div>
            ) : null}

            {draggingInfo?.snappedCenterX && (
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-amber-400/80 z-20" />
            )}
            {draggingInfo?.snappedCenterY && (
              <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-amber-400/80 z-20" />
            )}
          </div>

          {dockSyncOutsideStage && syncMenuCard}

          {/* 1. Interactive Hit-Boxes & Handles for Custom Text Overlays */}
          {activeOverlays.map((overlay) => {
            const isSelected = overlay.id === selectedOverlayId;
            const isEditing = overlay.id === editingOverlayId;
            const isDragging = draggingInfo?.id === overlay.id;
            const textStyle = buildTextCssStyle(overlay, textScale);
            const ovBoxWidthPct =
              overlay.boxWidth != null ? Number(overlay.boxWidth) : 84;
            const ovMaxWidthPx = Math.max(
              72,
              Math.round((ovBoxWidthPct / 100) * stageWidth)
            );
            const ovBox = overlayBoxById.get(overlay.id);

            return (
              <div
                key={overlay.id}
                onPointerDown={(e) => handleOverlayPointerDown(e, overlay)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onPlayStateChange(false);
                  onSelectOverlay?.(overlay.id);
                  setEditingOverlayId(overlay.id);
                }}
                style={
                  ovBox && !isEditing
                    ? {
                        left: `${ovBox.left}px`,
                        top: `${ovBox.top}px`,
                        width: `${ovBox.boxW}px`,
                        height: `${ovBox.boxH}px`,
                      }
                    : {
                        left: `${overlay.x ?? 50}%`,
                        top: `${overlay.y ?? 20}%`,
                        width: `${ovMaxWidthPx}px`,
                        transform: 'translate(-50%, -50%)',
                      }
                }
                title={
                  isEditing
                    ? undefined
                    : 'Drag to move · Side edges for width · Corners for font size · Double-click to edit'
                }
                className={`absolute z-15 select-none touch-none ${
                  isEditing
                    ? 'cursor-text ring-2 ring-sky-400 rounded-lg'
                    : isDragging
                      ? 'cursor-grabbing ring-1 ring-amber-400 rounded-lg'
                      : isSelected
                        ? 'cursor-grab ring-1 ring-white/90 rounded-lg'
                        : 'cursor-grab hover:ring-1 hover:ring-white/45 rounded-lg'
                }`}
              >
                {isSelected && !isEditing && !isDragging && !resizingInfo && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute -top-7 left-1/2 -translate-x-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#111114]/95 border border-white/15 shadow-lg whitespace-nowrap z-30"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayStateChange(false);
                        setEditingOverlayId(overlay.id);
                      }}
                      className="text-[10px] text-white/90 hover:text-white flex items-center gap-1 px-1 py-0.5 rounded hover:bg-white/10 cursor-pointer"
                    >
                      <Pencil size={10} />
                      Edit
                    </button>
                    {onDeleteOverlay && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteOverlay(overlay.id);
                        }}
                        className="text-red-400 hover:text-red-300 p-0.5 rounded hover:bg-red-500/15 cursor-pointer"
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                )}

                {isEditing && (
                  <textarea
                    autoFocus
                    rows={Math.max(
                      1,
                      String(overlay.text || '').split('\n').length
                    )}
                    value={overlay.text}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      onUpdateOverlay?.(overlay.id, { text: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setEditingOverlayId(null);
                      }
                    }}
                    onBlur={() => setEditingOverlayId(null)}
                    style={{
                      ...textStyle,
                      width: `${ovMaxWidthPx}px`,
                      outline: 'none',
                      resize: 'none',
                    }}
                    className="text-center overflow-hidden select-text block"
                  />
                )}

                {isSelected && !isEditing && (
                  <>
                    <div
                      onPointerDown={(e) =>
                        startEdgeWidthResize(e, {
                          id: overlay.id,
                          fallbackPct: ovBoxWidthPct,
                          dir: -1,
                          onCommit: (boxWidth) =>
                            onUpdateOverlay?.(overlay.id, { boxWidth }),
                        })
                      }
                      title="Drag edge to adjust text width"
                      className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white border border-[#09090b] cursor-ew-resize shadow z-20"
                    />
                    <div
                      onPointerDown={(e) =>
                        startEdgeWidthResize(e, {
                          id: overlay.id,
                          fallbackPct: ovBoxWidthPct,
                          dir: 1,
                          onCommit: (boxWidth) =>
                            onUpdateOverlay?.(overlay.id, { boxWidth }),
                        })
                      }
                      title="Drag edge to adjust text width"
                      className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white border border-[#09090b] cursor-ew-resize shadow z-20"
                    />

                    {[
                      [-1, -1, '-top-1.5 -left-1.5 cursor-nwse-resize'],
                      [1, -1, '-top-1.5 -right-1.5 cursor-nesw-resize'],
                      [-1, 1, '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                      [1, 1, '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                    ].map(([sx, sy, cls]) => (
                      <div
                        key={`${sx}_${sy}`}
                        onPointerDown={(e) =>
                          startCornerResize(e, {
                            id: overlay.id,
                            origSize: Number(overlay.fontSize) || 34,
                            sx,
                            sy,
                            onCommit: (fontSize) =>
                              onUpdateOverlay?.(overlay.id, { fontSize }),
                          })
                        }
                        title="Drag corner to resize font size"
                        className={`absolute ${cls} w-3 h-3 rounded-full bg-white border-2 border-[#09090b] shadow z-20`}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          })}

          {/* 2. Interactive Hit-Box & Handles for Active Caption */}
          {activeAsset && !activePlaybackError && activeCaption && (
            <div
              onPointerDown={(e) => handleCaptionPointerDown(e, activeCaption)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onPlayStateChange(false);
                onSelectCaption?.(activeCaption.id);
                setShowSyncMenu(false);
                setEditingCaptionId(activeCaption.id);
              }}
              style={
                captionBox && !isCaptionEditing
                  ? {
                      left: `${captionBox.left}px`,
                      top: `${captionBox.top}px`,
                      width: `${captionBox.boxW}px`,
                      height: `${captionBox.boxH}px`,
                    }
                  : {
                      left: `${captionX}%`,
                      top: `${captionY}%`,
                      width: `${captionMaxWidthPx}px`,
                      transform: 'translate(-50%, -50%)',
                    }
              }
              title={
                isCaptionEditing
                  ? undefined
                  : 'Drag to move · Side edges for width · Corners for font size · Double-click to edit'
              }
              className={`absolute z-15 select-none touch-none ${
                isCaptionEditing
                  ? 'cursor-text ring-2 ring-amber-400 rounded-lg'
                  : isCaptionDragging
                    ? 'cursor-grabbing ring-1 ring-amber-400 rounded-lg'
                    : isCaptionSelected
                      ? 'cursor-grab ring-1 ring-white/90 rounded-lg'
                      : 'cursor-grab hover:ring-1 hover:ring-white/45 rounded-lg'
              }`}
            >
              {isCaptionSelected &&
                !isCaptionEditing &&
                !isCaptionDragging &&
                !resizingInfo && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute ${
                      toolbarBelow ? 'top-full mt-2' : '-top-8'
                    } left-1/2 -translate-x-1/2 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#111114]/95 border border-white/15 shadow-lg whitespace-nowrap z-30`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onPlayStateChange(false);
                        setShowSyncMenu(false);
                        setEditingCaptionId(activeCaption.id);
                      }}
                      className="text-[10px] text-white/90 hover:text-white flex items-center gap-1 px-1 py-0.5 rounded hover:bg-white/10 cursor-pointer"
                    >
                      <Pencil size={10} />
                      Edit
                    </button>

                    <span className="h-3 w-px bg-white/15" />

                    <button
                      type="button"
                      onClick={() => setShowSyncMenu((open) => !open)}
                      title="Choose which settings apply to all captions"
                      className={`text-[10px] flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
                        showSyncMenu
                          ? 'bg-white text-[#09090b] font-semibold'
                          : syncedCount === 0
                            ? 'text-amber-300 hover:bg-white/10'
                            : 'text-white/90 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <span>{syncButtonLabel}</span>
                      <ChevronDown
                        size={10}
                        className={`transition-transform ${
                          showSyncMenu ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onPatchCaptionStyle?.(
                          {
                            x: 50,
                            y: 84,
                            boxWidth: 86,
                            position: 'bottom',
                          },
                          activeCaption.id
                        );
                      }}
                      title="Reset position & width"
                      className="text-text-secondary hover:text-white p-0.5 rounded hover:bg-white/10 cursor-pointer"
                    >
                      <RotateCcw size={10} />
                    </button>
                  </div>
                )}

              {isCaptionEditing && (
                <textarea
                  autoFocus
                  rows={2}
                  value={activeCaption.text}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    onUpdateCaption?.(activeCaption.id, {
                      text: e.target.value,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      setEditingCaptionId(null);
                    }
                  }}
                  onBlur={() => setEditingCaptionId(null)}
                  style={{
                    ...captionCssStyle,
                    width: `${captionMaxWidthPx}px`,
                    outline: 'none',
                    resize: 'none',
                  }}
                  className="text-center overflow-hidden select-text block"
                />
              )}

              {isCaptionSelected && !isCaptionEditing && (
                <>
                  <div
                    onPointerDown={(e) =>
                      startEdgeWidthResize(e, {
                        id: `cap_${activeCaption.id}`,
                        fallbackPct: captionBoxWidthPct,
                        dir: -1,
                        onCommit: (boxWidth) =>
                          onPatchCaptionStyle?.({ boxWidth }, activeCaption.id),
                      })
                    }
                    title="Drag edge to adjust caption width"
                    className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-1.5 h-5 rounded-full bg-amber-300 border border-[#09090b] cursor-ew-resize shadow z-20"
                  />
                  <div
                    onPointerDown={(e) =>
                      startEdgeWidthResize(e, {
                        id: `cap_${activeCaption.id}`,
                        fallbackPct: captionBoxWidthPct,
                        dir: 1,
                        onCommit: (boxWidth) =>
                          onPatchCaptionStyle?.({ boxWidth }, activeCaption.id),
                      })
                    }
                    title="Drag edge to adjust caption width"
                    className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-1.5 h-5 rounded-full bg-amber-300 border border-[#09090b] cursor-ew-resize shadow z-20"
                  />

                  {[
                    [-1, -1, '-top-1.5 -left-1.5 cursor-nwse-resize'],
                    [1, -1, '-top-1.5 -right-1.5 cursor-nesw-resize'],
                    [-1, 1, '-bottom-1.5 -left-1.5 cursor-nesw-resize'],
                    [1, 1, '-bottom-1.5 -right-1.5 cursor-nwse-resize'],
                  ].map(([sx, sy, cls]) => (
                    <div
                      key={`cap_${sx}_${sy}`}
                      onPointerDown={(e) =>
                        startCornerResize(e, {
                          id: `cap_${activeCaption.id}`,
                          origSize: Number(captionTheme.fontSize) || 34,
                          sx,
                          sy,
                          onCommit: (fontSize) =>
                            onPatchCaptionStyle?.(
                              { fontSize },
                              activeCaption.id
                            ),
                        })
                      }
                      title="Drag corner to resize caption font size"
                      className={`absolute ${cls} w-3 h-3 rounded-full bg-amber-300 border-2 border-[#09090b] shadow z-20`}
                    />
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Scrub Bar */}
      <div className="h-3.5 shrink-0 bg-base border-t border-border-subtle px-3 flex items-center">
        <input
          type="range"
          min={0}
          max={totalDuration || 0}
          step={0.01}
          value={Math.min(liveTime, totalDuration || 0)}
          disabled={!hasAnyTimeline && !fallbackAsset}
          onChange={(e) => {
            onPlayStateChange(false);
            onTimeChange(Number(e.target.value));
          }}
          aria-label="Preview scrubber"
          className="w-full h-1 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        />
      </div>

      {/* Transport Bar */}
      <div className="h-10 shrink-0 bg-base px-3 flex items-center justify-between gap-2">
        <div className="tabular-nums text-[12px] font-medium text-text-primary">
          {formatTimecode(liveTime, fps)}
          <span className="text-text-muted">
            {' '}
            / {formatTimecode(totalDuration, fps)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasAnyTimeline && !fallbackAsset}
            onClick={() => {
              onPlayStateChange(false);
              onTimeChange(0);
            }}
            title="Jump to start (Home)"
          >
            <SkipBack size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            disabled={!hasAnyTimeline && !fallbackAsset}
            onClick={togglePlay}
            title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
          >
            {isPlaying ? (
              <Pause size={14} strokeWidth={1.75} />
            ) : (
              <Play size={14} strokeWidth={1.75} />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasAnyTimeline && !fallbackAsset}
            onClick={() => {
              onPlayStateChange(false);
              onTimeChange(totalDuration);
            }}
            title="Jump to end (End)"
          >
            <SkipForward size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!hasAnyTimeline && !fallbackAsset}
            onClick={handleToggleMute}
            title={isMuted ? 'Unmute monitor (M)' : 'Mute monitor (M)'}
          >
            {isMuted ? (
              <VolumeX size={14} strokeWidth={1.75} />
            ) : (
              <Volume2 size={14} strokeWidth={1.75} />
            )}
          </Button>
        </div>

        <div className="text-[11px] font-medium tabular-nums text-text-secondary">
          {aspectRatio}
          {activeAsset ? ` · ${activeAsset.width}×${activeAsset.height}` : ''}
        </div>
      </div>
    </section>
  );
}