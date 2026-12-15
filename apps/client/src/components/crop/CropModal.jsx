import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignCenterHorizontal,
  CheckCircle2,
  Crop,
  Film,
  Layers,
  Loader2,
  Maximize2,
  RotateCcw,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';

export const FULL_FRAME_BOX = { x: 0, y: 0, w: 1, h: 1 };

export const DEFAULT_CROP = {
  mode: 'fill',
  manualBox: { ...FULL_FRAME_BOX },
};

const ASPECT_PRESETS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function r3(n) {
  return Math.round(Number(n || 0) * 1000) / 1000;
}

function isFullFrame(box) {
  if (!box) return true;
  return (
    Number(box.x) <= 0.004 &&
    Number(box.y) <= 0.004 &&
    Number(box.w) >= 0.992 &&
    Number(box.h) >= 0.992
  );
}

function normalizeBox(raw) {
  if (!raw || typeof raw !== 'object') return { ...FULL_FRAME_BOX };
  const w = clamp(Number(raw.w ?? 1), 0.1, 1);
  const h = clamp(Number(raw.h ?? 1), 0.1, 1);
  const x = clamp(Number(raw.x ?? 0), 0, Math.max(0, 1 - w));
  const y = clamp(Number(raw.y ?? 0), 0, Math.max(0, 1 - h));
  return { x: r3(x), y: r3(y), w: r3(w), h: r3(h) };
}

function CropSelectionOverlay({
  box,
  lockedRatio,
  srcRatio,
  containerRef,
  onChange,
  onUnlockRatio,
}) {
  const startDrag = (e, handle) => {
    e.stopPropagation();
    e.preventDefault();

    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...box };
    const normRatio = lockedRatio ? lockedRatio / Math.max(0.1, srcRatio) : null;

    if (['n', 's', 'e', 'w'].includes(handle) && lockedRatio) {
      onUnlockRatio?.();
    }

    const onMove = (moveEvt) => {
      const dx = (moveEvt.clientX - startX) / rect.width;
      const dy = (moveEvt.clientY - startY) / rect.height;

      if (handle === 'move') {
        onChange({
          ...orig,
          x: r3(clamp(orig.x + dx, 0, 1 - orig.w)),
          y: r3(clamp(orig.y + dy, 0, 1 - orig.h)),
        });
        return;
      }

      const origRight = orig.x + orig.w;
      const origBottom = orig.y + orig.h;

      // Edge handles (free resize on one axis)
      if (handle === 'e') {
        const w = clamp(orig.w + dx, 0.1, 1 - orig.x);
        onChange({ ...orig, w: r3(w) });
        return;
      }
      if (handle === 'w') {
        const nx = clamp(orig.x + dx, 0, origRight - 0.1);
        onChange({ ...orig, x: r3(nx), w: r3(origRight - nx) });
        return;
      }
      if (handle === 's') {
        const h = clamp(orig.h + dy, 0.1, 1 - orig.y);
        onChange({ ...orig, h: r3(h) });
        return;
      }
      if (handle === 'n') {
        const ny = clamp(orig.y + dy, 0, origBottom - 0.1);
        onChange({ ...orig, y: r3(ny), h: r3(origBottom - ny) });
        return;
      }

      // Corner handles (free or aspect-locked)
      if (!normRatio) {
        let nx = orig.x;
        let ny = orig.y;
        let nw = orig.w;
        let nh = orig.h;

        if (handle.includes('e')) {
          nw = clamp(orig.w + dx, 0.1, 1 - orig.x);
        } else if (handle.includes('w')) {
          nx = clamp(orig.x + dx, 0, origRight - 0.1);
          nw = origRight - nx;
        }

        if (handle.includes('s')) {
          nh = clamp(orig.h + dy, 0.1, 1 - orig.y);
        } else if (handle.includes('n')) {
          ny = clamp(orig.y + dy, 0, origBottom - 0.1);
          nh = origBottom - ny;
        }

        onChange({ x: r3(nx), y: r3(ny), w: r3(nw), h: r3(nh) });
        return;
      }

      // Aspect-ratio-locked corner resize
      const maxW = handle.includes('e') ? 1 - orig.x : origRight;
      const maxH = handle.includes('s') ? 1 - orig.y : origBottom;
      const rawW = handle.includes('e') ? orig.w + dx : orig.w - dx;

      let w = clamp(rawW, 0.1, maxW);
      let h = w / normRatio;

      if (h > maxH) {
        h = maxH;
        w = h * normRatio;
      }
      if (h < 0.1) {
        h = 0.1;
        w = Math.min(maxW, h * normRatio);
      }

      const nx = handle.includes('w') ? origRight - w : orig.x;
      const ny = handle.includes('n') ? origBottom - h : orig.y;

      onChange({
        x: r3(clamp(nx, 0, 1 - w)),
        y: r3(clamp(ny, 0, 1 - h)),
        w: r3(w),
        h: r3(h),
      });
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
        boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
      }}
      className="absolute border-2 border-white rounded-[2px] cursor-grab active:cursor-grabbing select-none touch-none"
    >
      {/* Rule-of-thirds guides */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-y-0 left-1/3 w-px bg-white/20" />
        <div className="absolute inset-y-0 left-2/3 w-px bg-white/20" />
        <div className="absolute inset-x-0 top-1/3 h-px bg-white/20" />
        <div className="absolute inset-x-0 top-2/3 h-px bg-white/20" />
      </div>

      {/* Edge Handles */}
      <div
        onPointerDown={(e) => startDrag(e, 'n')}
        title="Crop top edge"
        className="absolute -top-1 left-1/2 -translate-x-1/2 w-8 h-2 rounded-full bg-white/95 border border-[#09090b] cursor-ns-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 's')}
        title="Crop bottom edge"
        className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-8 h-2 rounded-full bg-white/95 border border-[#09090b] cursor-ns-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'w')}
        title="Crop left edge"
        className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-8 rounded-full bg-white/95 border border-[#09090b] cursor-ew-resize shadow"
      />
      <div
        onPointerDown={(e) => startDrag(e, 'e')}
        title="Crop right edge"
        className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-8 rounded-full bg-white/95 border border-[#09090b] cursor-ew-resize shadow"
      />

      {/* Corner Handles */}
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

export function CropModal({
  isOpen,
  project,
  selectedClip = null,
  fallbackAsset = null,
  onClose,
  onApplyCrop,
  onCreateCroppedAsset,
}) {
  const frameBoxRef = useRef(null);
  const videoRef = useRef(null);

  const [applyToAll, setApplyToAll] = useState(false);
  const [activePresetId, setActivePresetId] = useState('free');
  const [isSavingCopy, setIsSavingCopy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const effectiveClip = selectedClip || project?.clips?.[0] || null;
  const isFacecamClip = effectiveClip?.role === 'facecam';
  const targetAsset = effectiveClip
    ? project?.assets?.[effectiveClip.assetId]
    : fallbackAsset;

  const srcW = Number(targetAsset?.width) || 1920;
  const srcH = Number(targetAsset?.height) || 1080;
  const srcRatio = srcW / Math.max(1, srcH);

  const activeCropObj =
    !applyToAll && effectiveClip?.crop
      ? effectiveClip.crop
      : project?.settings?.cropLayout || null;

  const currentBox =
    activeCropObj?.mode === 'manual' && activeCropObj?.manualBox
      ? normalizeBox(activeCropObj.manualBox)
      : { ...FULL_FRAME_BOX };

  const isCropped = !isFullFrame(currentBox);
  const lockedRatio =
    ASPECT_PRESETS.find((p) => p.id === activePresetId)?.ratio || null;

  const commitBox = (rawBox) => {
    const clean = normalizeBox(rawBox);
    const nextCrop = isFullFrame(clean)
      ? { mode: 'fill', manualBox: { ...FULL_FRAME_BOX } }
      : { mode: 'manual', manualBox: clean };

    onApplyCrop?.(nextCrop, {
      applyToAll: (!isFacecamClip && applyToAll) || !effectiveClip,
      clipId: effectiveClip?.id || null,
    });
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    setError(null);
    setStatusMessage('');
    setActivePresetId('free');
    if (isFacecamClip) setApplyToAll(false);

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isSavingCopy) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isFacecamClip, isSavingCopy, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const v = videoRef.current;
    if (!v || !targetAsset) return undefined;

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
  }, [isOpen, targetAsset?.assetId, effectiveClip?.id, effectiveClip?.sourceStart]);

  if (!isOpen) return null;

  const handleSelectPreset = (preset) => {
    setActivePresetId(preset.id);
    if (!preset.ratio) return;

    const normRatio = preset.ratio / Math.max(0.1, srcRatio);
    let w = 0.88;
    let h = w / normRatio;
    if (h > 0.94) {
      h = 0.94;
      w = h * normRatio;
    }
    w = clamp(w, 0.14, 1);
    h = clamp(h, 0.14, 1);

    commitBox({
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w,
      h,
    });
  };

  const handleCenterBox = () => {
    commitBox({
      ...currentBox,
      x: (1 - currentBox.w) / 2,
      y: (1 - currentBox.h) / 2,
    });
  };

  const handleResetCrop = () => {
    setActivePresetId('free');
    commitBox(FULL_FRAME_BOX);
  };

  const handleSaveCroppedCopy = async () => {
    if (!targetAsset || !onCreateCroppedAsset || isSavingCopy) return;
    setIsSavingCopy(true);
    setError(null);
    setStatusMessage('');

    try {
      const created = await onCreateCroppedAsset({
        asset: targetAsset,
        clip: effectiveClip,
        box: currentBox,
      });
      setStatusMessage(
        created
          ? `Cropped asset "${created.name}" Media Bin mein save ho gaya.`
          : 'Cropped asset Media Bin mein save ho gaya.'
      );
    } catch (err) {
      setError(err.message || 'Cropped asset create nahi ho paya.');
    } finally {
      setIsSavingCopy(false);
    }
  };

  const outPxW = Math.max(2, Math.round(srcW * currentBox.w));
  const outPxH = Math.max(2, Math.round(srcH * currentBox.h));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop Clip"
      onClick={() => !isSavingCopy && onClose?.()}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[820px] max-h-[90vh] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        {/* Header */}
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crop size={15} className="text-white shrink-0" />
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-text-primary">
              Crop
            </h2>
            <span className="h-3.5 w-px bg-border-default" />
            <span className="text-[12px] text-text-muted truncate flex items-center gap-1.5">
              <Film size={12} className="shrink-0" />
              {applyToAll && !isFacecamClip
                ? 'All clips'
                : effectiveClip?.title || targetAsset?.name || 'Selected clip'}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!isFacecamClip && effectiveClip && (
              <label className="flex items-center gap-1.5 text-[12px] text-text-secondary cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={applyToAll}
                  disabled={isSavingCopy}
                  onChange={(e) => setApplyToAll(e.target.checked)}
                  className="accent-white h-3.5 w-3.5 cursor-pointer"
                />
                Apply to all clips
              </label>
            )}

            <button
              type="button"
              disabled={isSavingCopy}
              onClick={onClose}
              aria-label="Close crop dialog"
              className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center cursor-pointer disabled:opacity-40"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-[1.35fr_0.85fr] gap-5">
          {/* Left: Interactive Video Cropper */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                Edges ya corners drag karke exact area crop karo
              </span>
              <span className="text-[11px] font-medium tabular-nums text-text-muted">
                {outPxW} &times; {outPxH} px
              </span>
            </div>

            <div className="rounded-xl bg-[#070709] border border-border-subtle p-3 flex items-center justify-center min-h-[260px]">
              {targetAsset ? (
                <div
                  ref={frameBoxRef}
                  style={{
                    aspectRatio: `${srcW} / ${srcH}`,
                  }}
                  className="relative w-full max-h-[360px] rounded-lg overflow-hidden bg-black border border-white/15"
                >
                  <video
                    key={targetAsset.assetId}
                    ref={videoRef}
                    src={resolveMediaUrl(targetAsset.url)}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover pointer-events-none"
                  />

                  <CropSelectionOverlay
                    box={currentBox}
                    lockedRatio={lockedRatio}
                    srcRatio={srcRatio}
                    containerRef={frameBoxRef}
                    onChange={commitBox}
                    onUnlockRatio={() => setActivePresetId('free')}
                  />
                </div>
              ) : (
                <div className="text-[12px] text-text-muted">
                  Timeline par pehle ek video clip add karo.
                </div>
              )}
            </div>
          </div>

          {/* Right: Pure Cropping Controls */}
          <div className="flex flex-col gap-4">
            {/* Aspect Ratio Presets */}
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                Aspect Ratio
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_PRESETS.map((preset) => {
                  const active = activePresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={!targetAsset || isSavingCopy}
                      onClick={() => handleSelectPreset(preset)}
                      className={`h-8.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? 'bg-white text-[#09090b] border-white font-semibold'
                          : 'bg-canvas text-text-secondary border-border-subtle hover:border-border-strong hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Fine-tune Sliders */}
            <div className="rounded-xl bg-canvas border border-border-subtle p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-text-secondary">
                  Crop Area
                </span>
                <span className="text-[11px] tabular-nums text-text-muted">
                  {Math.round(currentBox.w * 100)}% &times;{' '}
                  {Math.round(currentBox.h * 100)}%
                </span>
              </div>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px] text-text-muted">
                  <span>Width</span>
                  <span className="tabular-nums text-text-primary">
                    {Math.round(currentBox.w * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  disabled={!targetAsset || isSavingCopy}
                  value={Math.round(currentBox.w * 100)}
                  onChange={(e) => {
                    setActivePresetId('free');
                    const w = Number(e.target.value) / 100;
                    const cx = currentBox.x + currentBox.w / 2;
                    commitBox({
                      ...currentBox,
                      w,
                      x: clamp(cx - w / 2, 0, 1 - w),
                    });
                  }}
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-[11px] text-text-muted">
                  <span>Height</span>
                  <span className="tabular-nums text-text-primary">
                    {Math.round(currentBox.h * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={1}
                  disabled={!targetAsset || isSavingCopy}
                  value={Math.round(currentBox.h * 100)}
                  onChange={(e) => {
                    setActivePresetId('free');
                    const h = Number(e.target.value) / 100;
                    const cy = currentBox.y + currentBox.h / 2;
                    commitBox({
                      ...currentBox,
                      h,
                      y: clamp(cy - h / 2, 0, 1 - h),
                    });
                  }}
                />
              </label>

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!targetAsset || !isCropped || isSavingCopy}
                  onClick={handleCenterBox}
                  className="h-8 rounded-lg bg-elevated border border-border-subtle hover:border-border-strong text-[11px] font-medium text-text-secondary hover:text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <AlignCenterHorizontal size={12} />
                  Center
                </button>
                <button
                  type="button"
                  disabled={!targetAsset || !isCropped || isSavingCopy}
                  onClick={handleResetCrop}
                  className="h-8 rounded-lg bg-elevated border border-border-subtle hover:border-border-strong text-[11px] font-medium text-text-secondary hover:text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Maximize2 size={12} />
                  Full Frame
                </button>
              </div>
            </div>

            {/* Optional: Export Cropped Area as Standalone Asset */}
            {onCreateCroppedAsset && (
              <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-2 mt-auto">
                <Button
                  variant="secondary"
                  size="compact"
                  disabled={!targetAsset || !isCropped || isSavingCopy}
                  onClick={handleSaveCroppedCopy}
                  className="w-full justify-center"
                >
                  {isSavingCopy ? (
                    <>
                      <Loader2 size={12} className="animate-spin" />
                      Saving cropped asset...
                    </>
                  ) : (
                    <>
                      <Layers size={12} />
                      Save Cropped Copy to Media Bin
                    </>
                  )}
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
            )}
          </div>
        </div>

        {/* Footer */}
        <footer className="px-5 py-3 border-t border-border-subtle bg-[#0d0d10] flex items-center justify-between gap-2 shrink-0">
          <Button
            variant="ghost"
            size="compact"
            disabled={!isCropped || isSavingCopy}
            onClick={handleResetCrop}
          >
            <RotateCcw size={12} />
            Reset Crop
          </Button>

          <Button
            variant="primary"
            size="standard"
            disabled={isSavingCopy}
            onClick={onClose}
          >
            Done
          </Button>
        </footer>
      </div>
    </div>
  );
}