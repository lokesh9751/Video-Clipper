import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  X,
} from 'lucide-react';
import { getClipDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { formatDuration } from '@/utils/formatters';
import { generateOverlayBundle } from '@/utils/captionCanvasRenderer';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

const RESOLUTION_OPTIONS = [
  { id: '720p', label: '720p HD', subtitle: 'Faster export' },
  { id: '1080p', label: '1080p Full HD', subtitle: 'Recommended' },
];

const FPS_OPTIONS = [30, 60];

const QUALITY_OPTIONS = [
  { id: 'fast', label: 'Fast — Smaller file' },
  { id: 'balanced', label: 'Balanced — Best for socials' },
  { id: 'high', label: 'High — Max sharpness' },
];

function getExportDimensions(aspectRatio, resolution) {
  const is1080 = resolution === '1080p';
  if (aspectRatio === '9:16') {
    return is1080 ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  }
  if (aspectRatio === '1:1') {
    return is1080 ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  }
  return is1080 ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
}

function getTotalSequenceDuration(clips = [], audioClips = []) {
  const maxV = clips.reduce(
    (maxEnd, clip) =>
      Math.max(maxEnd, (Number(clip.timelineStart) || 0) + getClipDuration(clip)),
    0
  );
  const maxA = audioClips.reduce((maxEnd, ac) => {
    const srcDur = Math.max(
      0,
      (Number(ac.sourceEnd) || 0) - (Number(ac.sourceStart) || 0)
    );
    const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
    return Math.max(maxEnd, (Number(ac.timelineStart) || 0) + srcDur / speed);
  }, 0);
  return Math.max(maxV, maxA);
}

export function ExportModal({ project, isOpen, onClose, onEnsureSaved }) {
  const [resolution, setResolution] = useState('1080p');
  const [fps, setFps] = useState(30);
  const [quality, setQuality] = useState('balanced');

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusLabel, setStatusLabel] = useState('');
  const [downloadUrl, setDownloadUrl] = useState(null);
  const [error, setError] = useState(null);

  const aspectRatio = project?.settings?.aspectRatio || '16:9';
  const clips = Array.isArray(project?.clips) ? project.clips : [];
  const audioClips = Array.isArray(project?.audioClips)
    ? project.audioClips
    : [];
  const captions = Array.isArray(project?.captions) ? project.captions : [];
  const textOverlays = Array.isArray(project?.textOverlays)
    ? project.textOverlays
    : [];

  const totalDuration = getTotalSequenceDuration(clips, audioClips);
  const dims = getExportDimensions(aspectRatio, resolution);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setDownloadUrl(null);
    setProgress(0);
    setStatusLabel('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isExporting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isExporting, onClose]);

  if (!isOpen) return null;

  const handleStartExport = async () => {
    if (!project?.id || clips.length === 0 || isExporting) return;

    setIsExporting(true);
    setError(null);
    setDownloadUrl(null);
    setProgress(3);
    setStatusLabel('Saving latest timeline edits...');

    try {
      let projectToExport = project;
      if (onEnsureSaved) {
        const saved = await onEnsureSaved();
        if (saved && typeof saved === 'object') {
          projectToExport = saved;
        }
      }

      // 1. Render exact pixel-for-pixel WYSIWYG captions & text overlays using loaded browser fonts
      let overlayId = null;
      const hasVisualText =
        (projectToExport.captions || []).length > 0 ||
        (projectToExport.textOverlays || []).length > 0;

      if (hasVisualText && totalDuration > 0) {
        setStatusLabel('Preparing exact caption graphics...');
        const bundle = await generateOverlayBundle({
          project: projectToExport,
          width: dims.width,
          height: dims.height,
          aspectRatio,
          fps,
          totalDuration,
          onProgress: (ratio) => {
            setProgress(Math.round(5 + ratio * 15));
          },
        });

        if (bundle) {
          setStatusLabel('Uploading caption layers...');
          const form = new FormData();
          form.append('manifest', JSON.stringify(bundle.manifest));
          form.append('bundle', bundle.bundleBlob, 'overlays.bin');

          const upRes = await fetch(`${API_BASE_URL}/exports/overlay-bundle`, {
            method: 'POST',
            body: form,
          });
          const upPayload = await upRes.json().catch(() => null);
          if (!upRes.ok || !upPayload?.overlayId) {
            throw new Error(
              upPayload?.error || 'Could not upload rendered caption layers.'
            );
          }
          overlayId = upPayload.overlayId;
        }
      }

      setProgress(24);
      setStatusLabel('Starting video render...');

      const startRes = await fetch(`${API_BASE_URL}/exports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project: projectToExport,
          settings: {
            resolution,
            width: dims.width,
            height: dims.height,
            aspectRatio,
            fps,
            quality,
            overlayId,
            captionStyle:
              projectToExport.settings?.captionTheme?.templateId ||
              projectToExport.settings?.captionStyle ||
              'box',
          },
        }),
      });

      const startPayload = await startRes.json().catch(() => null);
      if (!startRes.ok) {
        throw new Error(
          startPayload?.error || `Could not start export (${startRes.status}).`
        );
      }

      const job = startPayload?.export || startPayload?.job || startPayload;
      const exportId = job?.id || job?.exportId;
      if (!exportId) {
        throw new Error('Export job ID missing from server response.');
      }

      setStatusLabel('Rendering video...');

      let current = job;
      while (
        current?.status === 'queued' ||
        current?.status === 'processing' ||
        current?.status === 'rendering'
      ) {
        await new Promise((r) => setTimeout(r, 700));
        const pollRes = await fetch(
          `${API_BASE_URL}/exports/${encodeURIComponent(exportId)}`
        );
        const pollPayload = await pollRes.json().catch(() => null);
        if (!pollRes.ok) {
          throw new Error(
            pollPayload?.error || 'Lost connection while checking export status.'
          );
        }
        current = pollPayload?.export || pollPayload?.job || pollPayload;
        const workerPct = Number(current?.progress ?? 0);
        const mappedPct = Math.max(
          25,
          Math.min(99, Math.round(25 + workerPct * 0.74))
        );
        setProgress(mappedPct);
        setStatusLabel(
          current?.status === 'queued'
            ? 'Waiting for render worker...'
            : `Rendering video (${mappedPct}%)...`
        );
      }

      if (current?.status !== 'completed') {
        throw new Error(
          current?.error ||
            current?.errorMessage ||
            current?.error_message ||
            'Video render failed.'
        );
      }

      const rawDownload =
        current.downloadUrl ||
        current.download_url ||
        current.outputUrl ||
        `/api/v1/exports/${encodeURIComponent(exportId)}/download`;

      const apiOrigin = new URL(API_BASE_URL, window.location.origin).origin;
      const resolvedDownload = rawDownload.startsWith('http')
        ? rawDownload
        : `${apiOrigin}${rawDownload.startsWith('/') ? '' : '/'}${rawDownload}`;

      setProgress(100);
      setStatusLabel('Export complete');
      setDownloadUrl(resolvedDownload);
    } catch (err) {
      setError(err.message || 'Export failed.');
      setStatusLabel('');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export video"
      onClick={() => !isExporting && onClose()}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[460px] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        {/* Header */}
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Film size={15} className="text-white shrink-0" />
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-text-primary truncate">
              Export video
            </h2>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export modal"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer"
          >
            <X size={15} />
          </button>
        </header>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4">
          {/* Sequence Summary */}
          <div className="rounded-xl bg-canvas border border-border-subtle px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12px]">
            <span className="font-medium text-text-primary truncate">
              {project?.title || 'Untitled Project'}
            </span>
            <span className="text-text-secondary shrink-0 tabular-nums text-[12px]">
              {aspectRatio} &middot; {dims.width}&times;{dims.height} &middot;{' '}
              {formatDuration(totalDuration)}
            </span>
          </div>

          {/* Resolution */}
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-medium text-text-secondary">
              Resolution
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              {RESOLUTION_OPTIONS.map((opt) => {
                const active = resolution === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setResolution(opt.id)}
                    className={`rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-elevated border-white text-white shadow-xs'
                        : 'bg-canvas border-border-subtle text-text-secondary hover:border-border-strong hover:text-text-primary'
                    }`}
                  >
                    <div className="font-display text-[13px] font-semibold tracking-tight">
                      {opt.label}
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5">
                      {opt.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Frame Rate & Quality */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                Frame rate
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {FPS_OPTIONS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setFps(val)}
                    className={`h-9 rounded-xl border text-[12px] font-medium tabular-nums transition-colors cursor-pointer disabled:opacity-50 ${
                      fps === val
                        ? 'bg-white text-[#09090b] border-white font-semibold'
                        : 'bg-canvas text-text-secondary border-border-subtle hover:border-border-strong hover:text-text-primary'
                    }`}
                  >
                    {val} fps
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium text-text-secondary">
                Quality
              </span>
              <select
                value={quality}
                disabled={isExporting}
                onChange={(e) => setQuality(e.target.value)}
                className="h-9 px-3 rounded-xl bg-elevated border border-border-default text-[12px] font-medium text-text-primary disabled:opacity-50 focus:outline-none focus:border-white/40"
              >
                {QUALITY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Active Layers Info */}
          <div className="text-[12px] text-text-muted flex items-center justify-between pt-1">
            <span>
              Includes {clips.length} clip{clips.length === 1 ? '' : 's'}
              {captions.length > 0 ? `, ${captions.length} captions` : ''}
              {textOverlays.length > 0
                ? `, ${textOverlays.length} text layers`
                : ''}
            </span>
            <span className="text-[11px] font-medium text-text-secondary">
              MP4 (H.264)
            </span>
          </div>

          {/* Progress */}
          {isExporting && (
            <div className="rounded-xl bg-canvas border border-border-subtle p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-text-primary flex items-center gap-1.5">
                  <Loader2 size={13} className="animate-spin" />
                  {statusLabel}
                </span>
                <span className="tabular-nums text-text-secondary font-medium">
                  {Math.round(progress)}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-200"
                  style={{ width: `${Math.max(4, progress)}%` }}
                />
              </div>
            </div>
          )}

          {/* Success */}
          {downloadUrl && !isExporting && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[12px] text-emerald-200">
                <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                <span>Your video is ready to download.</span>
              </div>
              <a
                href={downloadUrl}
                download={`${(project?.title || 'export').replace(/[^a-z0-9_-]/gi, '_')}.mp4`}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white text-[#09090b] text-[12px] font-semibold hover:bg-[#e4e4e7] transition-colors shrink-0"
              >
                <Download size={13} />
                Download
              </a>
            </div>
          )}

          {/* Error */}
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-[12px] text-red-200 flex items-start gap-2"
            >
              <AlertCircle size={14} className="text-red-400 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="px-5 py-3.5 border-t border-border-subtle bg-[#0d0d10] flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="standard"
            disabled={isExporting}
            onClick={onClose}
          >
            {downloadUrl ? 'Done' : 'Cancel'}
          </Button>
          <Button
            variant="primary"
            size="standard"
            disabled={isExporting || clips.length === 0}
            onClick={handleStartExport}
          >
            {isExporting ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                Rendering...
              </>
            ) : (
              <>
                <Download size={14} />
                {downloadUrl ? 'Export again' : 'Export video'}
              </>
            )}
          </Button>
        </footer>
      </div>
    </div>
  );
}