import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Columns2,
  Film,
  Layers,
  Loader2,
  Maximize2,
  PictureInPicture2,
  RefreshCw,
  Rows2,
  ScanFace,
  Sparkles,
  Trash2,
  User,
  Users,
  VideoOff,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { analyzeVideoFacecamScenes } from '@/utils/facecamDetector';

export const DEFAULT_FACECAM_BOX = {
  x: 0.01,
  y: 0.02,
  w: 0.27,
  h: 0.34,
};

export const DEFAULT_FACECAM_CONFIG = {
  mode: 'split', // 'split' | 'pip' | 'side' | 'fullscreen'
  splitRatio: 0.36,
  pipScale: 0.34,
  pipCorner: 'tl', // 'tl' | 'tr' | 'bl' | 'br'
  pipRounded: true,
  sideRatio: 0.42,
  sidePosition: 'left', // 'left' | 'right'
};

const FACECAM_MODES = [
  {
    id: 'split',
    label: 'Top Split',
    desc: 'Facecam upar, gameplay neeche',
    icon: Rows2,
  },
  {
    id: 'pip',
    label: 'PiP Floating',
    desc: 'Corner floating webcam',
    icon: PictureInPicture2,
  },
  {
    id: 'side',
    label: 'Side by Side',
    desc: 'Left/Right split screen',
    icon: Columns2,
  },
  {
    id: 'fullscreen',
    label: 'Full Facecam',
    desc: 'Facecam full screen',
    icon: Maximize2,
  },
];

const PIP_CORNERS = [
  { id: 'tl', label: 'Top Left' },
  { id: 'tr', label: 'Top Right' },
  { id: 'bl', label: 'Bottom Left' },
  { id: 'br', label: 'Bottom Right' },
];

const SCENE_LAYOUT_META = {
  overlay_facecam: {
    label: 'Overlay Facecam',
    icon: ScanFace,
    badgeClass:
      'bg-amber-400/15 border-amber-400/35 text-amber-200',
  },
  single_speaker_full: {
    label: 'Full Speaker',
    icon: User,
    badgeClass: 'bg-sky-400/15 border-sky-400/35 text-sky-200',
  },
  multi_speaker: {
    label: 'Multi-Speaker',
    icon: Users,
    badgeClass: 'bg-purple-400/15 border-purple-400/35 text-purple-200',
  },
  no_face: {
    label: 'No Face',
    icon: VideoOff,
    badgeClass: 'bg-white/8 border-white/15 text-text-muted',
  },
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function r4(n) {
  return Math.round(Number(n || 0) * 10000) / 10000;
}

function formatShortTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Shared layout math for both Live Preview and FFmpeg Export.
 * All coordinates are normalized top-left [0..1] rects so CSS and FFmpeg match 1:1.
 */
export function buildFacecamLayoutRects(rawConfig = {}) {
  const cfg = { ...DEFAULT_FACECAM_CONFIG, ...(rawConfig || {}) };
  const mode = cfg.mode || 'split';

  if (mode === 'pip') {
    const margin = 0.04;
    const w = r4(clamp(Number(cfg.pipScale ?? 0.34), 0.18, 0.55));
    const h = r4(clamp(w * 0.72, 0.14, 0.44));
    const corner = cfg.pipCorner || 'tl';
    const x =
      corner === 'tr' || corner === 'br'
        ? r4(Math.max(0, 1 - w - margin))
        : margin;
    const y =
      corner === 'bl' || corner === 'br'
        ? r4(Math.max(0, 1 - h - margin))
        : margin;

    return {
      mode: 'pip',
      facecamRect: {
        x,
        y,
        w,
        h,
        rounded: cfg.pipRounded !== false,
      },
      gameplayRect: null,
    };
  }

  if (mode === 'side') {
    const ratio = r4(clamp(Number(cfg.sideRatio ?? 0.42), 0.28, 0.6));
    const rem = r4(1 - ratio);
    const onRight = cfg.sidePosition === 'right';

    return {
      mode: 'side',
      facecamRect: {
        x: onRight ? rem : 0,
        y: 0,
        w: ratio,
        h: 1,
        rounded: false,
        dividerEdge: onRight ? 'left' : 'right',
      },
      gameplayRect: {
        x: onRight ? 0 : ratio,
        y: 0,
        w: rem,
        h: 1,
        rounded: false,
      },
    };
  }

  if (mode === 'fullscreen') {
    return {
      mode: 'fullscreen',
      facecamRect: {
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        rounded: false,
      },
      gameplayRect: null,
    };
  }

  // Default: 'split' (Top Split)
  const splitRatio = r4(clamp(Number(cfg.splitRatio ?? 0.36), 0.22, 0.62));
  return {
    mode: 'split',
    facecamRect: {
      x: 0,
      y: 0,
      w: 1,
      h: splitRatio,
      rounded: false,
      dividerEdge: 'bottom',
    },
    gameplayRect: {
      x: 0,
      y: splitRatio,
      w: 1,
      h: r4(1 - splitRatio),
      rounded: false,
    },
  };
}

function FacecamRegionBox({ box, containerRef, onChange, label = 'Facecam Area' }) {
  const startDrag = (e, kind) => {
    e.stopPropagation();
    e.preventDefault();
    const el = containerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };

    const onMove = (moveEvt) => {
      const dx = (moveEvt.clientX - startX) / rect.width;
      const dy = (moveEvt.clientY - startY) / rect.height;

      if (kind === 'move') {
        onChange({
          ...orig,
          x: Math.round(clamp(orig.x + dx, 0, 1 - orig.w) * 1000) / 1000,
          y: Math.round(clamp(orig.y + dy, 0, 1 - orig.h) * 1000) / 1000,
        });
      } else if (kind === 'se') {
        const w = clamp(orig.w + dx, 0.1, 1 - orig.x);
        const h = clamp(orig.h + dy, 0.1, 1 - orig.y);
        onChange({
          ...orig,
          w: Math.round(w * 1000) / 1000,
          h: Math.round(h * 1000) / 1000,
        });
      } else if (kind === 'sw') {
        const right = orig.x + orig.w;
        const nx = clamp(orig.x + dx, 0, right - 0.1);
        const h = clamp(orig.h + dy, 0.1, 1 - orig.y);
        onChange({
          x: Math.round(nx * 1000) / 1000,
          y: orig.y,
          w: Math.round((right - nx) * 1000) / 1000,
          h: Math.round(h * 1000) / 1000,
        });
      } else if (kind === 'ne') {
        const bottom = orig.y + orig.h;
        const ny = clamp(orig.y + dy, 0, bottom - 0.1);
        const w = clamp(orig.w + dx, 0.1, 1 - orig.x);
        onChange({
          x: orig.x,
          y: Math.round(ny * 1000) / 1000,
          w: Math.round(w * 1000) / 1000,
          h: Math.round((bottom - ny) * 1000) / 1000,
        });
      } else if (kind === 'nw') {
        const right = orig.x + orig.w;
        const bottom = orig.y + orig.h;
        const nx = clamp(orig.x + dx, 0, right - 0.1);
        const ny = clamp(orig.y + dy, 0, bottom - 0.1);
        onChange({
          x: Math.round(nx * 1000) / 1000,
          y: Math.round(ny * 1000) / 1000,
          w: Math.round((right - nx) * 1000) / 1000,
          h: Math.round((bottom - ny) * 1000) / 1000,
        });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      onPointerDown={(e) => startDrag(e, 'move')}
      style={{
        left: `${box.x * 100}%`,
        top: `${box.y * 100}%`,
        width: `${box.w * 100}%`,
        height: `${box.h * 100}%`,
      }}
      className="absolute border-2 border-amber-400 bg-amber-400/15 rounded-md cursor-grab active:cursor-grabbing select-none touch-none"
    >
      <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-semibold text-amber-300 whitespace-nowrap pointer-events-none">
        {label}
      </span>
      <div
        onPointerDown={(e) => startDrag(e, 'nw')}
        className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#09090b] cursor-nwse-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'ne')}
        className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#09090b] cursor-nesw-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'sw')}
        className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#09090b] cursor-nesw-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'se')}
        className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#09090b] cursor-nwse-resize shadow"
      />
    </div>
  );
}

export function FacecamModal({
  isOpen,
  project,
  selectedClip = null,
  fallbackAsset = null,
  onClose,
  onGenerateFacecam,
  onUpdateFacecamLayout,
  onRemoveFacecam,
}) {
  const frameBoxRef = useRef(null);
  const videoRef = useRef(null);

  const clips = Array.isArray(project?.clips) ? project.clips : [];

  // Resolve source V1 clip (or multi-scene group span) and linked V2 facecam(s)
  const {
    sourceClip,
    existingFacecamClip,
    activeGroupId,
    groupFacecamCount,
    spanStart,
    spanEnd,
  } = useMemo(() => {
    let baseClip = null;
    let linkedFc = null;
    let groupId = selectedClip?.facecamGroupId || null;

    if (selectedClip?.role === 'facecam') {
      linkedFc = selectedClip;
      baseClip =
        clips.find((c) => c.id === selectedClip.sourceClipId) ||
        (groupId
          ? clips.find((c) => c.role !== 'facecam' && c.facecamGroupId === groupId)
          : null) ||
        clips.find(
          (c) => c.role !== 'facecam' && (Number(c.trackIndex) || 0) === 0
        ) ||
        null;
    } else {
      baseClip =
        selectedClip ||
        clips.find((c) => c.role !== 'facecam') ||
        clips[0] ||
        null;

      if (!groupId && baseClip?.facecamGroupId) {
        groupId = baseClip.facecamGroupId;
      }

      if (groupId) {
        linkedFc =
          clips.find(
            (c) => c.role === 'facecam' && c.facecamGroupId === groupId
          ) || null;
      } else if (baseClip) {
        linkedFc =
          clips.find(
            (c) =>
              c.role === 'facecam' &&
              (c.sourceClipId === baseClip.id ||
                (!c.sourceClipId &&
                  Math.abs(
                    (Number(c.timelineStart) || 0) -
                      (Number(baseClip.timelineStart) || 0)
                  ) < 0.25))
          ) || null;
      }
    }

    const groupV1s = groupId
      ? clips
          .filter((c) => c.role !== 'facecam' && c.facecamGroupId === groupId)
          .sort(
            (a, b) =>
              (Number(a.timelineStart) || 0) - (Number(b.timelineStart) || 0)
          )
      : [];

    const groupFcs = groupId
      ? clips.filter(
          (c) => c.role === 'facecam' && c.facecamGroupId === groupId
        )
      : linkedFc
        ? [linkedFc]
        : [];

    const anchorV1 = groupV1s[0] || baseClip;
    const targetAssetObj = anchorV1
      ? project?.assets?.[anchorV1.assetId]
      : fallbackAsset;

    const sStart =
      groupV1s.length > 0
        ? Number(groupV1s[0].sourceStart ?? 0)
        : anchorV1
          ? Number(anchorV1.sourceStart ?? 0)
          : 0;
    const sEnd =
      groupV1s.length > 0
        ? Number(
            groupV1s[groupV1s.length - 1].sourceEnd ??
              targetAssetObj?.duration ??
              0
          )
        : anchorV1
          ? Number(anchorV1.sourceEnd ?? targetAssetObj?.duration ?? 0)
          : Number(targetAssetObj?.duration ?? 0);

    return {
      sourceClip: anchorV1,
      existingFacecamClip: linkedFc,
      activeGroupId: groupId,
      groupFacecamCount: groupFcs.length,
      spanStart: sStart,
      spanEnd: sEnd,
    };
  }, [clips, selectedClip, project?.assets, fallbackAsset]);

  const targetAsset = sourceClip
    ? project?.assets?.[sourceClip.assetId]
    : fallbackAsset;

  const [faceBox, setFaceBox] = useState(DEFAULT_FACECAM_BOX);
  const [config, setConfig] = useState(DEFAULT_FACECAM_CONFIG);
  const [placeOnTimeline, setPlaceOnTimeline] = useState(true);
  const [analyzedScenes, setAnalyzedScenes] = useState([]);
  const [selectedSceneId, setSelectedSceneId] = useState(null);
  const [detectorSummary, setDetectorSummary] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const isBusy = isScanning || isGenerating;
  const hasExistingFacecam = Boolean(existingFacecamClip || groupFacecamCount > 0);

  const selectedScene = useMemo(
    () => analyzedScenes.find((s) => s.id === selectedSceneId) || null,
    [analyzedScenes, selectedSceneId]
  );

  const enabledSceneCount = useMemo(
    () =>
      analyzedScenes.filter((s) => s.hasFacecam && s.enabled !== false).length,
    [analyzedScenes]
  );

  const seekPreviewVideo = (timeSec) => {
    const v = videoRef.current;
    if (!v) return;
    try {
      v.currentTime = Math.max(0, Number(timeSec) || 0);
    } catch {
      // ignore until metadata loads
    }
  };

  // Hydrate modal controls whenever opened or target clip changes
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setStatusMessage('');
    setAnalyzedScenes([]);
    setSelectedSceneId(null);
    setDetectorSummary('');

    if (existingFacecamClip?.facecamBox) {
      setFaceBox(existingFacecamClip.facecamBox);
    } else if (sourceClip?.facecamBox) {
      setFaceBox(sourceClip.facecamBox);
    } else {
      setFaceBox(DEFAULT_FACECAM_BOX);
    }

    if (existingFacecamClip?.facecamConfig) {
      setConfig({
        ...DEFAULT_FACECAM_CONFIG,
        ...existingFacecamClip.facecamConfig,
      });
    } else {
      setConfig(DEFAULT_FACECAM_CONFIG);
    }
  }, [isOpen, existingFacecamClip?.id, sourceClip?.id, activeGroupId]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isBusy) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isBusy, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const v = videoRef.current;
    if (!v || !targetAsset) return undefined;

    const sampleTime =
      spanEnd > spanStart + 0.5
        ? spanStart + 0.5
        : Math.min(2, Number(targetAsset.duration || 0) * 0.2);

    const seekSample = () => seekPreviewVideo(sampleTime);

    if (v.readyState >= 1) {
      seekSample();
    } else {
      v.addEventListener('loadedmetadata', seekSample, { once: true });
      return () => v.removeEventListener('loadedmetadata', seekSample);
    }
    return undefined;
  }, [isOpen, targetAsset?.assetId, spanStart, spanEnd]);

  if (!isOpen) return null;

  // Live updates existing V2 facecam (or whole multi-scene group) without creating duplicates
  const patchConfig = (patch) => {
    const next = { ...config, ...patch };
    setConfig(next);

    if (hasExistingFacecam && onUpdateFacecamLayout) {
      onUpdateFacecamLayout({
        facecamClipId: existingFacecamClip?.id || null,
        sourceClipId: sourceClip?.id || existingFacecamClip?.sourceClipId || null,
        facecamGroupId: activeGroupId,
        facecamConfig: next,
      });
    }
  };

  const runSceneScan = async () => {
    const analysis = await analyzeVideoFacecamScenes(targetAsset, {
      sampleStart: spanStart,
      sampleEnd: spanEnd > spanStart + 0.1 ? spanEnd : targetAsset.duration,
    });

    const rawScenes = Array.isArray(analysis?.scenes) ? analysis.scenes : [];
    const hydratedScenes = rawScenes.map((sc) => ({
      ...sc,
      enabled: Boolean(sc.hasFacecam),
      facecamBox: sc.facecamBox || null,
    }));

    setAnalyzedScenes(hydratedScenes);
    setDetectorSummary(
      analysis?.sceneDetector && analysis?.detector
        ? `${analysis.sceneDetector} · ${analysis.detector}`
        : ''
    );

    const firstFc = hydratedScenes.find((s) => s.hasFacecam && s.facecamBox);
    if (firstFc) {
      setFaceBox(firstFc.facecamBox);
      setSelectedSceneId(firstFc.id);
      seekPreviewVideo((firstFc.start + firstFc.end) / 2);
    } else if (hydratedScenes.length > 0) {
      setSelectedSceneId(hydratedScenes[0].id);
      seekPreviewVideo((hydratedScenes[0].start + hydratedScenes[0].end) / 2);
    }

    return { analysis, scenes: hydratedScenes };
  };

  const handleSmartScanOnly = async () => {
    if (!targetAsset || isBusy) return;
    setIsScanning(true);
    setError(null);
    setStatusMessage('Scenes & faces analyze ho rahe hain...');

    try {
      const { scenes } = await runSceneScan();
      const fcCount = scenes.filter((s) => s.hasFacecam).length;
      const skipped = scenes.length - fcCount;

      if (fcCount > 0) {
        setStatusMessage(
          `${scenes.length} scenes mile: ${fcCount} Overlay Facecam active, ${skipped} Full/Multi/No-Face skipped. Review karke Generate dabao.`
        );
      } else {
        setStatusMessage(
          `${scenes.length} scenes scan hue — kisi bhi scene mein corner overlay facecam nahi mila (video already full-speaker / multi-speaker hai). Kisi scene par manually checkbox tick kar sakte ho.`
        );
      }
    } catch (err) {
      setError(err.message || 'Scene facecam analysis fail ho gaya.');
      setStatusMessage('');
    } finally {
      setIsScanning(false);
    }
  };

  const handleSelectSceneRow = (sc) => {
    setSelectedSceneId(sc.id);
    if (sc.facecamBox) {
      setFaceBox(sc.facecamBox);
    }
    seekPreviewVideo((sc.start + sc.end) / 2);
  };

  const handleToggleSceneEnabled = (sceneId) => {
    setAnalyzedScenes((prev) =>
      prev.map((sc) => {
        if (sc.id !== sceneId) return sc;
        const nextEnabled = !(sc.hasFacecam && sc.enabled !== false);
        return {
          ...sc,
          hasFacecam: nextEnabled,
          enabled: nextEnabled,
          facecamBox: nextEnabled ? sc.facecamBox || { ...faceBox } : sc.facecamBox,
        };
      })
    );
  };

  const handleBoxChange = (nextBox) => {
    setFaceBox(nextBox);
    if (selectedSceneId) {
      setAnalyzedScenes((prev) =>
        prev.map((sc) =>
          sc.id === selectedSceneId && sc.hasFacecam && sc.enabled !== false
            ? { ...sc, facecamBox: nextBox }
            : sc
        )
      );
    }
  };

  const handleSmartGenerate = async () => {
    if (!targetAsset || isBusy) return;
    setIsGenerating(true);
    setError(null);
    setStatusMessage('');

    try {
      let scenesToUse = analyzedScenes;
      let primaryBox = faceBox;

      if (scenesToUse.length === 0) {
        setStatusMessage('Scenes analyze ho rahe hain (PySceneDetect + YuNet)...');
        const scanned = await runSceneScan();
        scenesToUse = scanned.scenes;
        if (scanned.analysis?.primaryFacecamBox) {
          primaryBox = scanned.analysis.primaryFacecamBox;
        }
      }

      const activeScenes = scenesToUse.filter(
        (s) => s.hasFacecam && s.enabled !== false
      );

      if (activeScenes.length === 0) {
        setStatusMessage(
          'Koi overlay facecam scene selected nahi hai — V2 generate nahi kiya gaya taaki fullscreen/multi-speaker shots clean rahein.'
        );
        return;
      }

      setStatusMessage(
        `${activeScenes.length} facecam ${activeScenes.length === 1 ? 'scene' : 'scenes'} crop hoke standalone MP4 ban rahe hain...`
      );

      const res = await onGenerateFacecam?.({
        asset: targetAsset,
        sourceClip,
        existingFacecamClip,
        box: primaryBox,
        scenes: scenesToUse,
        facecamConfig: config,
        placeOnTimeline,
      });

      const createdCount = Number(res?.facecamCount ?? (res ? 1 : 0));
      const skippedCount = Number(res?.skippedCount ?? 0);

      setStatusMessage(
        `Done! ${createdCount} smart facecam ${createdCount === 1 ? 'segment' : 'segments'} ready (${skippedCount} non-facecam scenes automatically clean rakhe gaye).`
      );
    } catch (err) {
      setError(err.message || 'Smart facecam generate nahi ho paya.');
      setStatusMessage('');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleManualSingleBoxGenerate = async () => {
    if (!targetAsset || isBusy) return;
    setIsGenerating(true);
    setError(null);
    setStatusMessage('Selected box poore clip par crop ho raha hai...');

    try {
      const res = await onGenerateFacecam?.({
        asset: targetAsset,
        sourceClip,
        existingFacecamClip,
        box: faceBox,
        scenes: null,
        facecamConfig: config,
        placeOnTimeline,
      });

      const name = res?.asset?.name || res?.name;
      setStatusMessage(
        name
          ? `Manual facecam asset "${name}" ready hai.`
          : 'Manual facecam asset ready hai.'
      );
    } catch (err) {
      setError(err.message || 'Facecam asset generate nahi ho paya.');
      setStatusMessage('');
    } finally {
      setIsGenerating(false);
    }
  };

  const activeBoxToShow =
    selectedScene && selectedScene.hasFacecam && selectedScene.enabled !== false
      ? selectedScene.facecamBox || faceBox
      : !selectedScene
        ? faceBox
        : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Facecam Studio"
      onClick={() => !isBusy && onClose?.()}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[920px] max-h-[90vh] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        {/* Header */}
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ScanFace size={16} className="text-amber-300 shrink-0" />
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-text-primary">
              Smart Facecam
            </h2>
            <span className="h-3.5 w-px bg-border-default" />
            <span className="text-[12px] text-text-muted truncate flex items-center gap-1.5">
              <Film size={12} className="shrink-0" />
              {sourceClip?.title || targetAsset?.name || 'No clip selected'}
            </span>
            {hasExistingFacecam && (
              <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-[10px] font-semibold text-amber-200 shrink-0">
                {groupFacecamCount > 1
                  ? `${groupFacecamCount} V2 Segments`
                  : `Active on V${(Number(existingFacecamClip?.trackIndex) || 1) + 1}`}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close facecam studio"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X size={15} />
          </button>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-[1.25fr_1fr] gap-5">
          {/* Left: Video Frame + Yellow Box + Scene Breakdown */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                1. Smart Scene Scan ya manual box set karo
              </span>
              <Button
                variant="secondary"
                size="compact"
                disabled={!targetAsset || isBusy}
                onClick={handleSmartScanOnly}
              >
                {isScanning ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Layers size={12} />
                )}
                {isScanning ? 'Scanning Scenes...' : 'Smart Scan Scenes'}
              </Button>
            </div>

            <div className="rounded-xl bg-[#070709] border border-border-subtle p-3 flex items-center justify-center min-h-[240px]">
              {targetAsset ? (
                <div
                  ref={frameBoxRef}
                  style={{
                    aspectRatio: `${targetAsset.width || 16} / ${targetAsset.height || 9}`,
                  }}
                  className="relative w-full max-h-[300px] rounded-lg overflow-hidden bg-black border border-white/15"
                >
                  <video
                    key={targetAsset.assetId}
                    ref={videoRef}
                    src={resolveMediaUrl(targetAsset.url)}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover pointer-events-none opacity-90"
                  />

                  {activeBoxToShow ? (
                    <FacecamRegionBox
                      box={activeBoxToShow}
                      containerRef={frameBoxRef}
                      onChange={handleBoxChange}
                      label={
                        selectedScene
                          ? `${formatShortTime(selectedScene.start)}–${formatShortTime(selectedScene.end)} Facecam`
                          : 'Facecam Area'
                      }
                    />
                  ) : (
                    selectedScene && (
                      <div className="pointer-events-none absolute inset-x-3 bottom-3 px-2.5 py-1.5 rounded-lg bg-black/80 border border-white/15 text-[11px] text-text-secondary text-center">
                        Facecam skipped on this scene ({SCENE_LAYOUT_META[selectedScene.layoutType]?.label || 'Clean'}) — stays full-screen on V1
                      </div>
                    )
                  )}
                </div>
              ) : (
                <div className="text-[12px] text-text-muted">
                  Timeline par pehle ek video clip add karo.
                </div>
              )}
            </div>

            {/* Detected Scenes Interactive List */}
            {analyzedScenes.length > 0 ? (
              <div className="rounded-xl bg-canvas border border-border-subtle p-2.5 flex flex-col gap-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-text-primary">
                    Detected Scenes ({enabledSceneCount}/{analyzedScenes.length} facecam)
                  </span>
                  {detectorSummary && (
                    <span className="text-[10px] text-text-muted">
                      {detectorSummary}
                    </span>
                  )}
                </div>

                <div className="max-h-[168px] overflow-y-auto flex flex-col gap-1 pr-0.5">
                  {analyzedScenes.map((sc) => {
                    const meta =
                      SCENE_LAYOUT_META[sc.layoutType] ||
                      SCENE_LAYOUT_META.no_face;
                    const Icon = meta.icon;
                    const isChecked = Boolean(
                      sc.hasFacecam && sc.enabled !== false
                    );
                    const isSelected = sc.id === selectedSceneId;

                    return (
                      <div
                        key={sc.id}
                        onClick={() => handleSelectSceneRow(sc)}
                        className={`px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-elevated border-white/40 text-white'
                            : 'bg-[#0c0c0f] border-border-subtle text-text-secondary hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={isBusy}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => handleToggleSceneEnabled(sc.id)}
                            title="Include facecam on this scene"
                            className="accent-amber-400 h-3.5 w-3.5 cursor-pointer shrink-0"
                          />
                          <span className="tabular-nums font-medium text-text-primary shrink-0">
                            {formatShortTime(sc.start)}–{formatShortTime(sc.end)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-medium inline-flex items-center gap-1 truncate ${meta.badgeClass}`}
                          >
                            <Icon size={10} className="shrink-0" />
                            {meta.label}
                          </span>
                        </div>

                        <span className="text-[10px] text-text-muted tabular-nums shrink-0">
                          {isChecked ? 'V2 On' : 'Clean V1'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-text-muted leading-snug">
                <strong>Smart Scene-Aware</strong> mode har shot ko analyze karega — sirf corner/edge webcam wale scenes par V2 banega, aur fullscreen speaker, multi-cam calls, ya loading screens automatically clean rahenge.
              </p>
            )}
          </div>

          {/* Right: Facecam Mode + Controls + Generate Actions */}
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-text-secondary">
                  2. Facecam mode chuno
                </span>
                {hasExistingFacecam && (
                  <span className="text-[10px] font-medium text-emerald-300">
                    Live updates V2
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                {FACECAM_MODES.map(({ id, label, desc, icon: Icon }) => {
                  const active = config.mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => patchConfig({ mode: id })}
                      className={`rounded-xl border p-2.5 text-left flex flex-col gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-elevated border-white text-white'
                          : 'bg-canvas border-border-subtle text-text-secondary hover:border-border-strong hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                        <Icon size={13} />
                        <span>{label}</span>
                      </div>
                      <span className="text-[10px] text-text-muted leading-tight">
                        {desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {config.mode === 'split' && (
              <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-text-secondary">Facecam Top Height</span>
                  <span className="tabular-nums font-medium text-text-primary">
                    {Math.round((config.splitRatio ?? 0.36) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={22}
                  max={62}
                  step={1}
                  disabled={isBusy}
                  value={Math.round((config.splitRatio ?? 0.36) * 100)}
                  onChange={(e) =>
                    patchConfig({ splitRatio: Number(e.target.value) / 100 })
                  }
                />
              </div>
            )}

            {config.mode === 'pip' && (
              <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-text-secondary">PiP Size</span>
                    <span className="tabular-nums font-medium text-text-primary">
                      {Math.round((config.pipScale ?? 0.34) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={55}
                    step={1}
                    disabled={isBusy}
                    value={Math.round((config.pipScale ?? 0.34) * 100)}
                    onChange={(e) =>
                      patchConfig({ pipScale: Number(e.target.value) / 100 })
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {PIP_CORNERS.map((c) => {
                    const active = (config.pipCorner || 'tl') === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => patchConfig({ pipCorner: c.id })}
                        className={`h-7 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                          active
                            ? 'bg-white text-[#09090b] border-white font-semibold'
                            : 'bg-elevated border-border-subtle text-text-secondary hover:text-white hover:border-white/40'
                        }`}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.pipRounded !== false}
                    disabled={isBusy}
                    onChange={(e) =>
                      patchConfig({ pipRounded: e.target.checked })
                    }
                    className="accent-amber-400 h-3.5 w-3.5 cursor-pointer"
                  />
                  Rounded corners &amp; subtle border
                </label>
              </div>
            )}

            {config.mode === 'side' && (
              <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-text-secondary">Facecam Width</span>
                    <span className="tabular-nums font-medium text-text-primary">
                      {Math.round((config.sideRatio ?? 0.42) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={28}
                    max={60}
                    step={1}
                    disabled={isBusy}
                    value={Math.round((config.sideRatio ?? 0.42) * 100)}
                    onChange={(e) =>
                      patchConfig({ sideRatio: Number(e.target.value) / 100 })
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'left', label: 'Facecam Left' },
                    { id: 'right', label: 'Facecam Right' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => patchConfig({ sidePosition: opt.id })}
                      className={`h-7 rounded-lg border text-[11px] font-medium cursor-pointer ${
                        (config.sidePosition || 'left') === opt.id
                          ? 'bg-white text-[#09090b] border-white font-semibold'
                          : 'bg-elevated border-border-subtle text-text-secondary hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Step 3: Smart Scene-Aware vs Manual Single-Box Generate */}
            <div className="rounded-xl bg-canvas border border-amber-400/25 p-3.5 flex flex-col gap-2.5 mt-auto">
              {!hasExistingFacecam && (
                <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={placeOnTimeline}
                    disabled={isBusy}
                    onChange={(e) => setPlaceOnTimeline(e.target.checked)}
                    className="accent-amber-400 h-3.5 w-3.5 cursor-pointer"
                  />
                  Auto-place smart facecam segments on V2
                </label>
              )}

              <Button
                variant="primary"
                size="standard"
                disabled={!targetAsset || isBusy}
                onClick={handleSmartGenerate}
                className="w-full justify-center"
              >
                {isGenerating ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Generating Smart Facecam...
                  </>
                ) : analyzedScenes.length > 0 ? (
                  <>
                    <Sparkles size={14} />
                    Generate {enabledSceneCount} Selected Facecam{' '}
                    {enabledSceneCount === 1 ? 'Scene' : 'Scenes'}
                  </>
                ) : hasExistingFacecam ? (
                  <>
                    <RefreshCw size={13} />
                    Re-Scan Scenes &amp; Update Facecam
                  </>
                ) : (
                  <>
                    <Sparkles size={14} />
                    Auto-Scan Scenes &amp; Generate Facecam
                  </>
                )}
              </Button>

              <Button
                variant="secondary"
                size="compact"
                disabled={!targetAsset || isBusy}
                onClick={handleManualSingleBoxGenerate}
                className="w-full justify-center"
              >
                <ScanFace size={12} />
                Apply Manual Box to Whole Clip
              </Button>

              {statusMessage && !error && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-2 text-[11px] text-emerald-200 flex items-start gap-1.5">
                  <CheckCircle2
                    size={13}
                    className="text-emerald-400 shrink-0 mt-0.5"
                  />
                  <span className="leading-snug">{statusMessage}</span>
                </div>
              )}

              {error && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-200 flex items-start gap-1.5">
                  <AlertCircle
                    size={13}
                    className="text-red-400 shrink-0 mt-0.5"
                  />
                  <span className="leading-snug">{error}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="px-5 py-3 border-t border-border-subtle bg-[#0d0d10] flex items-center justify-between gap-2 shrink-0">
          {hasExistingFacecam && onRemoveFacecam ? (
            <Button
              variant="danger"
              size="compact"
              disabled={isBusy}
              onClick={() => {
                onRemoveFacecam({
                  clipId: existingFacecamClip?.id || null,
                  groupId: activeGroupId,
                  removeAll: true,
                });
                onClose?.();
              }}
            >
              <Trash2 size={12} />
              {groupFacecamCount > 1
                ? `Remove All ${groupFacecamCount} Facecams`
                : 'Remove Facecam'}
            </Button>
          ) : (
            <span />
          )}

          <Button
            variant="primary"
            size="standard"
            disabled={isBusy}
            onClick={onClose}
          >
            Done
          </Button>
        </footer>
      </div>
    </div>
  );
}