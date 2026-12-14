import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Crop,
  Film,
  Loader2,
  Maximize2,
  PictureInPicture2,
  RotateCcw,
  Rows2,
  ScanFace,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { detectVideoFacecam } from '@/utils/facecamDetector';

export const DEFAULT_CROP = {
  mode: 'fill',
  splitRatio: 0.36,
  facecam: { x: 0.01, y: 0.02, w: 0.27, h: 0.34 },
  gameplay: { x: 0.14, y: 0.0, w: 0.72, h: 1.0 },
  manualBox: { x: 0.1, y: 0.05, w: 0.8, h: 0.9 },
  pipScale: 0.34,
  pipX: 0.04,
  pipY: 0.04,
};

const MODES = [
  { id: 'fill', label: 'Standard', icon: Maximize2 },
  { id: 'split', label: 'Streamer Split', icon: Rows2 },
  { id: 'pip', label: 'Facecam PiP', icon: PictureInPicture2 },
  { id: 'manual', label: 'Manual Crop', icon: Crop },
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function DraggableBox({ box, label, colorClass, containerRef, onChange }) {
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
      className={`absolute border-2 rounded-sm cursor-grab active:cursor-grabbing select-none touch-none ${colorClass}`}
    >
      <span className="absolute -top-4 left-0 px-1 py-0.2 rounded text-[9px] font-semibold bg-black/85 text-white whitespace-nowrap pointer-events-none">
        {label}
      </span>
      <div
        onPointerDown={(e) => startDrag(e, 'nw')}
        className="absolute -top-1.5 -left-1.5 w-3 h-3 rounded-full bg-white border-2 border-black cursor-nwse-resize"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'se')}
        className="absolute -bottom-1.5 -right-1.5 w-3 h-3 rounded-full bg-white border-2 border-black cursor-nwse-resize"
      />
    </div>
  );
}

export function CropPanel({
  project,
  selectedClip = null,
  fallbackAsset = null,
  onApplyCrop,
  onSetAspectRatio,
}) {
  const frameBoxRef = useRef(null);
  const previewVideoRef = useRef(null);

  // Per-clip by default (like standard video editors); toggleable to apply to all clips
  const [applyToAll, setApplyToAll] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const effectiveClip = selectedClip || project.clips?.[0] || null;
  const targetAsset = effectiveClip
    ? project.assets?.[effectiveClip.assetId]
    : fallbackAsset;

  const currentCrop = {
    ...DEFAULT_CROP,
    ...(project.settings?.cropLayout || {}),
    ...(!applyToAll && effectiveClip?.crop ? effectiveClip.crop : {}),
  };

  const commitCrop = (patch) => {
    const next = { ...currentCrop, ...patch };
    onApplyCrop?.(next, {
      applyToAll: applyToAll || !effectiveClip,
      clipId: effectiveClip?.id || null,
    });
  };

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v || !targetAsset) return;
    const sampleTime = effectiveClip
      ? Number(effectiveClip.sourceStart || 0) + 0.5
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
  }, [targetAsset?.assetId, effectiveClip?.id, effectiveClip?.sourceStart]);

  const handleAutoDetectFacecam = async () => {
    if (!targetAsset || isDetecting) return;
    setIsDetecting(true);
    setError(null);
    setStatusMessage('Scanning video frames for streamer facecam...');

    try {
      const result = await detectVideoFacecam(targetAsset, {
        sampleStart: effectiveClip?.sourceStart ?? 0,
        sampleEnd: effectiveClip?.sourceEnd ?? targetAsset.duration,
      });

      commitCrop({
        mode: 'split',
        splitRatio: result.splitRatio ?? 0.36,
        facecam: result.facecam,
        gameplay: result.gameplay,
      });

      if (project.settings?.aspectRatio !== '9:16') {
        onSetAspectRatio?.('9:16');
      }

      setStatusMessage(
        result.detected
          ? `Facecam detected (${Math.round((result.confidence || 0.72) * 100)}% confidence). Drag boxes below to fine-tune.`
          : 'No clear corner webcam found — placed a default top-left box so you can adjust it manually.'
      );
    } catch (err) {
      setError(err.message || 'Facecam detection failed.');
      setStatusMessage('');
    } finally {
      setIsDetecting(false);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0 overflow-y-auto p-3 gap-4">
      {/* Target Clip Indicator + Apply-to-All Switch */}
      <div className="rounded-xl bg-canvas border border-border-subtle px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Film size={12} className="text-amber-300 shrink-0" />
          <span className="text-[11px] font-medium text-text-primary truncate">
            {applyToAll || !effectiveClip
              ? 'All timeline clips'
              : effectiveClip.title || 'Selected clip'}
          </span>
        </div>

        <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            checked={applyToAll}
            onChange={(e) => setApplyToAll(e.target.checked)}
            className="accent-amber-400 h-3.5 w-3.5 cursor-pointer"
          />
          All clips
        </label>
      </div>

      {/* Auto Streamer Facecam CTA */}
      <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-2">
        <span className="text-[12px] font-semibold text-text-primary">
          Auto Streamer Facecam
        </span>

        <p className="text-[11px] text-text-muted leading-snug">
          Detects the streamer&rsquo;s facecam automatically and stacks it above gameplay for 9:16 shorts.
        </p>

        <Button
          variant="primary"
          size="compact"
          disabled={!targetAsset || isDetecting}
          onClick={handleAutoDetectFacecam}
          className="w-full justify-center"
        >
          {isDetecting ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <ScanFace size={13} />
          )}
          {isDetecting ? 'Detecting Facecam...' : 'Auto-Detect Facecam'}
        </Button>

        {statusMessage && !error && (
          <p className="text-[11px] text-amber-300 leading-snug">
            {statusMessage}
          </p>
        )}
        {error && (
          <div className="rounded-lg bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-200 flex items-start gap-1.5">
            <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Framing Mode Picker */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-text-secondary">
            Framing Mode
          </span>
          <button
            type="button"
            onClick={() => commitCrop(DEFAULT_CROP)}
            className="text-[11px] text-text-muted hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={10} />
            Reset
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {MODES.map(({ id, label, icon: Icon }) => {
            const active = currentCrop.mode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => commitCrop({ mode: id })}
                className={`h-9 px-2.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-[#09090b] border-white font-semibold'
                    : 'bg-canvas text-text-secondary border-border-subtle hover:border-border-strong hover:text-white'
                }`}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Source Frame Cropper */}
      {targetAsset && currentCrop.mode !== 'fill' && (
        <div className="flex flex-col gap-2">
          <span className="text-[11px] font-medium text-text-secondary">
            Drag boxes &amp; corners to adjust crop
          </span>

          <div
            ref={frameBoxRef}
            style={{
              aspectRatio: `${targetAsset.width || 16} / ${targetAsset.height || 9}`,
            }}
            className="relative w-full rounded-xl overflow-hidden bg-black border border-white/15"
          >
            <video
              key={targetAsset.assetId}
              ref={previewVideoRef}
              src={resolveMediaUrl(targetAsset.url)}
              muted
              playsInline
              preload="metadata"
              className="w-full h-full object-cover pointer-events-none opacity-85"
            />

            {(currentCrop.mode === 'split' || currentCrop.mode === 'pip') && (
              <>
                <DraggableBox
                  box={currentCrop.gameplay}
                  label="Gameplay"
                  colorClass="border-sky-400 bg-sky-400/10"
                  containerRef={frameBoxRef}
                  onChange={(gameplay) => commitCrop({ gameplay })}
                />
                <DraggableBox
                  box={currentCrop.facecam}
                  label="Facecam"
                  colorClass="border-amber-400 bg-amber-400/15"
                  containerRef={frameBoxRef}
                  onChange={(facecam) => commitCrop({ facecam })}
                />
              </>
            )}

            {currentCrop.mode === 'manual' && (
              <DraggableBox
                box={currentCrop.manualBox}
                label="Crop Area"
                colorClass="border-white bg-white/10"
                containerRef={frameBoxRef}
                onChange={(manualBox) => commitCrop({ manualBox })}
              />
            )}
          </div>
        </div>
      )}

      {/* Split Ratio Controls */}
      {currentCrop.mode === 'split' && (
        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-text-secondary">Facecam Top Height</span>
            <span className="tabular-nums text-text-primary font-medium">
              {Math.round((currentCrop.splitRatio ?? 0.36) * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={20}
            max={65}
            step={1}
            value={Math.round((currentCrop.splitRatio ?? 0.36) * 100)}
            onChange={(e) =>
              commitCrop({ splitRatio: Number(e.target.value) / 100 })
            }
          />
        </label>
      )}

      {/* PiP Controls */}
      {currentCrop.mode === 'pip' && (
        <div className="flex flex-col gap-2.5">
          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-text-secondary">Facecam PiP Size</span>
              <span className="tabular-nums text-text-primary">
                {Math.round((currentCrop.pipScale ?? 0.34) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={18}
              max={55}
              step={1}
              value={Math.round((currentCrop.pipScale ?? 0.34) * 100)}
              onChange={(e) =>
                commitCrop({ pipScale: Number(e.target.value) / 100 })
              }
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            {[
              { label: 'Top Left', pipX: 0.04, pipY: 0.04 },
              { label: 'Top Right', pipX: 0.96, pipY: 0.04 },
              { label: 'Bottom Left', pipX: 0.04, pipY: 0.92 },
              { label: 'Bottom Right', pipX: 0.96, pipY: 0.92 },
            ].map((pos) => (
              <button
                key={pos.label}
                type="button"
                onClick={() => commitCrop({ pipX: pos.pipX, pipY: pos.pipY })}
                className="h-7.5 rounded-lg bg-canvas border border-border-subtle hover:border-border-strong text-[11px] text-text-secondary hover:text-white cursor-pointer"
              >
                {pos.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}