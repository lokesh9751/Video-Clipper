import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Columns2,
  Film,
  Loader2,
  Maximize2,
  PictureInPicture2,
  RefreshCw,
  Rows2,
  ScanFace,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { detectVideoFacecam } from '@/utils/facecamDetector';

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

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function r4(n) {
  return Math.round(Number(n || 0) * 10000) / 10000;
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

function FacecamRegionBox({ box, containerRef, onChange }) {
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
        Facecam Area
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

  // Resolve the main source clip (V1 gameplay) and any already-generated Facecam clip (V2)
  const { sourceClip, existingFacecamClip } = useMemo(() => {
    if (selectedClip?.role === 'facecam') {
      const parent =
        clips.find((c) => c.id === selectedClip.sourceClipId) ||
        clips.find((c) => c.role !== 'facecam' && (Number(c.trackIndex) || 0) === 0) ||
        null;
      return { sourceClip: parent, existingFacecamClip: selectedClip };
    }

    const baseClip =
      selectedClip ||
      clips.find((c) => c.role !== 'facecam') ||
      clips[0] ||
      null;

    const linkedFc = baseClip
      ? clips.find(
          (c) =>
            c.role === 'facecam' &&
            (c.sourceClipId === baseClip.id ||
              (!c.sourceClipId &&
                Math.abs(
                  (Number(c.timelineStart) || 0) -
                    (Number(baseClip.timelineStart) || 0)
                ) < 0.25))
        ) || null
      : null;

    return { sourceClip: baseClip, existingFacecamClip: linkedFc };
  }, [clips, selectedClip]);

  const targetAsset = sourceClip
    ? project?.assets?.[sourceClip.assetId]
    : fallbackAsset;

  const [faceBox, setFaceBox] = useState(DEFAULT_FACECAM_BOX);
  const [config, setConfig] = useState(DEFAULT_FACECAM_CONFIG);
  const [placeOnTimeline, setPlaceOnTimeline] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const isBusy = isScanning || isGenerating;

  // Hydrate modal controls whenever opened or target clip changes
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setStatusMessage('');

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
  }, [isOpen, existingFacecamClip?.id, sourceClip?.id]);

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

    const sampleTime = sourceClip
      ? Number(sourceClip.sourceStart || 0) + 0.5
      : Math.min(2, Number(targetAsset.duration || 0) * 0.2);

    const seekSample = () => {
      try {
        v.currentTime = sampleTime;
      } catch {
        // ignore
      }
    };

    if (v.readyState >= 1) {
      seekSample();
    } else {
      v.addEventListener('loadedmetadata', seekSample, { once: true });
      return () => v.removeEventListener('loadedmetadata', seekSample);
    }
    return undefined;
  }, [isOpen, targetAsset?.assetId, sourceClip?.id, sourceClip?.sourceStart]);

  if (!isOpen) return null;

  // Updates local config AND immediately updates existing V2 facecam layout on timeline
  const patchConfig = (patch) => {
    const next = { ...config, ...patch };
    setConfig(next);

    if (existingFacecamClip && onUpdateFacecamLayout) {
      onUpdateFacecamLayout({
        facecamClipId: existingFacecamClip.id,
        sourceClipId: sourceClip?.id || existingFacecamClip.sourceClipId || null,
        facecamConfig: next,
      });
    }
  };

  const handleAutoDetectOnly = async () => {
    if (!targetAsset || isBusy) return;
    setIsScanning(true);
    setError(null);
    setStatusMessage('Facecam detect ho raha hai...');

    try {
      const detected = await detectVideoFacecam(targetAsset, {
        sampleStart: sourceClip?.sourceStart ?? 0,
        sampleEnd: sourceClip?.sourceEnd ?? targetAsset.duration,
      });

      if (detected?.facecam) {
        setFaceBox(detected.facecam);
        setStatusMessage(
          detected.detected
            ? `Facecam mil gaya (${Math.round((detected.confidence || 0.75) * 100)}% confidence). Box adjust kar sakte ho ya seedha Generate dabao.`
            : 'Clear webcam corner nahi mila — default top-left box laga diya hai, manually drag karke set kar lo.'
        );
      }
    } catch (err) {
      setError(err.message || 'Facecam detection fail ho gaya.');
      setStatusMessage('');
    } finally {
      setIsScanning(false);
    }
  };

  const handleGenerate = async ({ autoDetectFirst = false } = {}) => {
    if (!targetAsset || isBusy) return;
    setIsGenerating(true);
    setError(null);
    setStatusMessage('');

    try {
      let boxToExtract = faceBox;

      if (autoDetectFirst) {
        setStatusMessage('Facecam detect ho raha hai...');
        const detected = await detectVideoFacecam(targetAsset, {
          sampleStart: sourceClip?.sourceStart ?? 0,
          sampleEnd: sourceClip?.sourceEnd ?? targetAsset.duration,
        });
        if (detected?.facecam) {
          boxToExtract = detected.facecam;
          setFaceBox(detected.facecam);
        }
      }

      setStatusMessage(
        existingFacecamClip
          ? 'Naya facecam asset crop karke V2 update ho raha hai...'
          : 'Facecam crop hoke standalone MP4 asset ban raha hai...'
      );

      const createdAsset = await onGenerateFacecam?.({
        asset: targetAsset,
        sourceClip,
        existingFacecamClip,
        box: boxToExtract,
        facecamConfig: config,
        placeOnTimeline,
      });

      setStatusMessage(
        createdAsset
          ? `Facecam asset "${createdAsset.name}" ready hai${placeOnTimeline ? ' (V2 par set ho gaya — upar se mode kabhi bhi change kar sakte ho).' : ' (Media Bin mein add ho gaya).'}`
          : 'Facecam asset ban gaya.'
      );
    } catch (err) {
      setError(err.message || 'Facecam asset generate nahi ho paya.');
      setStatusMessage('');
    } finally {
      setIsGenerating(false);
    }
  };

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
        className="w-full max-w-[860px] max-h-[90vh] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        {/* Header */}
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ScanFace size={16} className="text-amber-300 shrink-0" />
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-text-primary">
              Facecam
            </h2>
            <span className="h-3.5 w-px bg-border-default" />
            <span className="text-[12px] text-text-muted truncate flex items-center gap-1.5">
              <Film size={12} className="shrink-0" />
              {sourceClip?.title || targetAsset?.name || 'No clip selected'}
            </span>
            {existingFacecamClip && (
              <span className="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-[10px] font-semibold text-amber-200 shrink-0">
                Active on V{(Number(existingFacecamClip.trackIndex) || 1) + 1}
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
        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-5">
          {/* Left: Source Video + Draggable Facecam Region */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                1. Facecam region select ya auto-detect karo
              </span>
              <Button
                variant="secondary"
                size="compact"
                disabled={!targetAsset || isBusy}
                onClick={handleAutoDetectOnly}
              >
                {isScanning ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <ScanFace size={12} />
                )}
                {isScanning ? 'Detecting...' : 'Auto-Detect Box'}
              </Button>
            </div>

            <div className="rounded-xl bg-[#070709] border border-border-subtle p-3 flex items-center justify-center min-h-[260px]">
              {targetAsset ? (
                <div
                  ref={frameBoxRef}
                  style={{
                    aspectRatio: `${targetAsset.width || 16} / ${targetAsset.height || 9}`,
                  }}
                  className="relative w-full max-h-[340px] rounded-lg overflow-hidden bg-black border border-white/15"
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

                  <FacecamRegionBox
                    box={faceBox}
                    containerRef={frameBoxRef}
                    onChange={setFaceBox}
                  />
                </div>
              ) : (
                <div className="text-[12px] text-text-muted">
                  Timeline par pehle ek video clip add karo.
                </div>
              )}
            </div>

            <p className="text-[11px] text-text-muted leading-snug">
              Yellow box ko drag/resize karke exact facecam area set karo. Generate karne par is area ka ek alag standalone MP4 asset Media Bin mein ban jayega.
            </p>
          </div>

          {/* Right: Facecam Mode + Mode Controls + Generate Action */}
          <div className="flex flex-col gap-4">
            {/* Step 2: Facecam Mode Picker */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-text-secondary">
                  2. Facecam mode chuno
                </span>
                {existingFacecamClip && (
                  <span className="text-[10px] font-medium text-emerald-300">
                    Live updates V{(Number(existingFacecamClip.trackIndex) || 1) + 1}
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

            {/* Mode-Specific Controls */}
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

            {/* Step 3: Generate / Re-Generate Facecam Asset */}
            <div className="rounded-xl bg-canvas border border-amber-400/25 p-3.5 flex flex-col gap-2.5 mt-auto">
              {!existingFacecamClip && (
                <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={placeOnTimeline}
                    disabled={isBusy}
                    onChange={(e) => setPlaceOnTimeline(e.target.checked)}
                    className="accent-amber-400 h-3.5 w-3.5 cursor-pointer"
                  />
                  Auto-place facecam asset on V2 track
                </label>
              )}

              {!existingFacecamClip ? (
                <>
                  <Button
                    variant="primary"
                    size="standard"
                    disabled={!targetAsset || isBusy}
                    onClick={() => handleGenerate({ autoDetectFirst: true })}
                    className="w-full justify-center"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Generating Facecam...
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} />
                        Auto-Detect &amp; Generate Facecam
                      </>
                    )}
                  </Button>

                  <Button
                    variant="secondary"
                    size="compact"
                    disabled={!targetAsset || isBusy}
                    onClick={() => handleGenerate({ autoDetectFirst: false })}
                    className="w-full justify-center"
                  >
                    <ScanFace size={12} />
                    Generate from Selected Box
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  size="standard"
                  disabled={!targetAsset || isBusy}
                  onClick={() => handleGenerate({ autoDetectFirst: false })}
                  className="w-full justify-center"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Re-generating Facecam...
                    </>
                  ) : (
                    <>
                      <RefreshCw size={13} />
                      Re-Crop &amp; Update Facecam Asset
                    </>
                  )}
                </Button>
              )}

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
          {existingFacecamClip && onRemoveFacecam ? (
            <Button
              variant="danger"
              size="compact"
              disabled={isBusy}
              onClick={() => {
                onRemoveFacecam(existingFacecamClip.id);
                onClose?.();
              }}
            >
              <Trash2 size={12} />
              Remove Facecam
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