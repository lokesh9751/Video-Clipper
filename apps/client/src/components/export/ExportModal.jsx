import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Captions,
  CheckCircle2,
  Download,
  FileVideo,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import { getTotalTimelineDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import {
  cancelExport,
  fetchExportStatus,
  listProjectExports,
  resolveExportDownloadUrl,
  startExport,
} from '@/services/exportsApi';
import { formatDuration, formatFileSize } from '@/utils/formatters';

const ASPECT_OPTIONS = [
  { value: '16:9', label: '16:9 Landscape' },
  { value: '9:16', label: '9:16 Vertical' },
  { value: '1:1', label: '1:1 Square' },
];

const RESOLUTION_OPTIONS = ['720p', '1080p'];
const FPS_OPTIONS = [24, 30, 60];
const QUALITY_OPTIONS = [
  { value: 'draft', label: 'Draft (Fast)' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High (Slow)' },
];

const CAPTION_STYLE_OPTIONS = [
  { value: 'box', label: 'Classic Box' },
  { value: 'outline', label: 'Bold Outline' },
  { value: 'minimal', label: 'Clean Subtle' },
];

const OUTPUT_DIMENSIONS = {
  '16:9': { '720p': '1280 × 720', '1080p': '1920 × 1080' },
  '9:16': { '720p': '720 × 1280', '1080p': '1080 × 1920' },
  '1:1': { '720p': '720 × 720', '1080p': '1080 × 1080' },
};

function SpecCell({ label, value }) {
  return (
    <div className="bg-elevated/70 border border-border-subtle rounded-[3px] px-2 py-1.5 flex flex-col gap-0.5 min-w-0">
      <span className="text-[9px] font-mono uppercase tracking-wider text-text-muted">
        {label}
      </span>
      <span className="tabular-timecode text-[11px] font-medium text-text-primary truncate">
        {value}
      </span>
    </div>
  );
}

export function ExportModal({ project, isOpen, onClose, onEnsureSaved }) {
  const captionCount = Array.isArray(project.captions)
    ? project.captions.filter((c) => String(c?.text || '').trim().length > 0).length
    : 0;

  const [settings, setSettings] = useState({
    aspectRatio: project.settings?.aspectRatio || '16:9',
    resolution: project.settings?.resolution || '1080p',
    fps: project.settings?.fps || 30,
    quality: 'balanced',
    burnCaptions: captionCount > 0,
    captionStyle: 'box',
  });

  const [job, setJob] = useState(null);
  const [recentExports, setRecentExports] = useState([]);
  const [requestError, setRequestError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isActiveJob = job?.status === 'queued' || job?.status === 'processing';
  const isCompleted = job?.status === 'completed';
  const totalDuration = getTotalTimelineDuration(project.clips);
  const targetDimensions =
    OUTPUT_DIMENSIONS[settings.aspectRatio]?.[settings.resolution] ||
    '1920 × 1080';

  // Default burnCaptions to ON when opening modal if captions exist
  useEffect(() => {
    if (!isOpen) return;
    setSettings((prev) => ({
      ...prev,
      burnCaptions: captionCount > 0 ? prev.burnCaptions || true : false,
    }));
  }, [isOpen, captionCount]);

  // Load persisted export jobs for this project when modal opens
  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setRequestError(null);
    setIsSubmitting(false);

    listProjectExports(project.id)
      .then((items) => {
        if (!active) return;
        setRecentExports(items);
        const activeJob = items.find(
          (item) => item.status === 'queued' || item.status === 'processing'
        );
        const latestCompleted = items.find((item) => item.status === 'completed');
        const nextJob = activeJob || latestCompleted || null;
        setJob(nextJob);

        if (activeJob?.settings) {
          setSettings((prev) => ({
            aspectRatio: activeJob.settings.aspectRatio || prev.aspectRatio,
            resolution: activeJob.settings.resolution || prev.resolution,
            fps: activeJob.settings.fps || prev.fps,
            quality: activeJob.settings.quality || prev.quality,
            burnCaptions: Boolean(activeJob.settings.burnCaptions),
            captionStyle: activeJob.settings.captionStyle || prev.captionStyle,
          }));
        }
      })
      .catch((err) => {
        if (active) {
          setRecentExports([]);
          setJob(null);
          setRequestError(err.message || 'Could not load project exports.');
        }
      });

    return () => {
      active = false;
    };
  }, [isOpen, project.id]);

  // Poll export status while queued or processing in BullMQ worker
  useEffect(() => {
    if (!isOpen || !job?.id || !isActiveJob) return undefined;

    let active = true;
    const poll = async () => {
      try {
        const updated = await fetchExportStatus(job.id);
        if (!active) return;
        setJob(updated);
        if (updated.status === 'completed' || updated.status === 'failed') {
          const items = await listProjectExports(project.id).catch(() => []);
          if (active && items.length > 0) setRecentExports(items);
        }
      } catch (err) {
        if (active) {
          setRequestError(err.message || 'Lost connection while polling export.');
        }
      }
    };

    const intervalId = window.setInterval(poll, 600);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [isOpen, job?.id, isActiveJob, project.id]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isActiveJob) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isActiveJob, onClose]);

  if (!isOpen) return null;

  const handleStartExport = async () => {
    setRequestError(null);
    setIsSubmitting(true);
    try {
      const latestProject = onEnsureSaved ? await onEnsureSaved() : project;
      const created = await startExport(latestProject, {
        ...settings,
        burnCaptions: settings.burnCaptions && captionCount > 0,
      });
      setJob(created);
    } catch (err) {
      setRequestError(err.message || 'Could not start export.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!job?.id) return;
    try {
      const updated = await cancelExport(job.id);
      setJob(updated);
    } catch (err) {
      setRequestError(err.message || 'Could not cancel export.');
    }
  };

  const downloadHref = job?.downloadUrl
    ? resolveExportDownloadUrl(job.downloadUrl)
    : '';

  const completedHistory = recentExports
    .filter((item) => item.status === 'completed' && item.id !== job?.id)
    .slice(0, 3);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[460px] rounded-[4px] bg-elevated border border-border-default shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-10 px-4 bg-base border-b border-border-subtle flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2
              id="export-modal-title"
              className="text-[13px] font-semibold tracking-tight text-text-primary shrink-0"
            >
              Export MP4
            </h2>
            <span className="h-3.5 w-px bg-border-default shrink-0" />
            <span className="tabular-timecode text-[11px] text-text-secondary truncate">
              {project.clips.length} clip{project.clips.length === 1 ? '' : 's'} &middot;{' '}
              {formatDuration(totalDuration)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isActiveJob}
            aria-label="Close export dialog"
            className="w-6 h-6 rounded-[3px] flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-interactive disabled:opacity-40 transition-colors"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>

        {/* Body */}
        <div className="p-4 flex flex-col gap-3.5 max-h-[78vh] overflow-y-auto">
          {/* Output Configuration */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                Render Settings
              </span>
              <span className="tabular-timecode text-[10px] text-text-secondary bg-base border border-border-subtle px-1.5 py-0.5 rounded-[3px]">
                {targetDimensions} &middot; {settings.fps} fps
                {settings.burnCaptions && captionCount > 0 ? ' · CC' : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-text-secondary">Aspect Ratio</span>
                <select
                  value={settings.aspectRatio}
                  disabled={isActiveJob}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, aspectRatio: e.target.value }))
                  }
                  className="h-8 px-2.5 rounded-[4px] bg-base border border-border-default hover:border-border-strong focus:border-accent focus:outline-none text-[12px] text-text-primary disabled:opacity-50 transition-colors"
                >
                  {ASPECT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-text-secondary">Resolution</span>
                <select
                  value={settings.resolution}
                  disabled={isActiveJob}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, resolution: e.target.value }))
                  }
                  className="h-8 px-2.5 rounded-[4px] bg-base border border-border-default hover:border-border-strong focus:border-accent focus:outline-none text-[12px] text-text-primary disabled:opacity-50 transition-colors"
                >
                  {RESOLUTION_OPTIONS.map((res) => (
                    <option key={res} value={res}>
                      {res}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-text-secondary">Frame Rate</span>
                <select
                  value={settings.fps}
                  disabled={isActiveJob}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, fps: Number(e.target.value) }))
                  }
                  className="h-8 px-2.5 rounded-[4px] bg-base border border-border-default hover:border-border-strong focus:border-accent focus:outline-none text-[12px] text-text-primary disabled:opacity-50 transition-colors"
                >
                  {FPS_OPTIONS.map((fps) => (
                    <option key={fps} value={fps}>
                      {fps} fps
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-text-secondary">Quality</span>
                <select
                  value={settings.quality}
                  disabled={isActiveJob}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, quality: e.target.value }))
                  }
                  className="h-8 px-2.5 rounded-[4px] bg-base border border-border-default hover:border-border-strong focus:border-accent focus:outline-none text-[12px] text-text-primary disabled:opacity-50 transition-colors"
                >
                  {QUALITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Burn-in Captions Controls (WEB-6) */}
            <div className="rounded-[4px] bg-base border border-border-subtle px-2.5 py-2 flex items-center justify-between gap-3">
              <label
                className={`flex items-center gap-2 text-[12px] select-none ${
                  captionCount === 0 || isActiveJob
                    ? 'opacity-50 cursor-not-allowed'
                    : 'cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  checked={settings.burnCaptions && captionCount > 0}
                  disabled={captionCount === 0 || isActiveJob}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, burnCaptions: e.target.checked }))
                  }
                  className="accent-accent rounded-[3px]"
                />
                <Captions size={14} strokeWidth={1.75} className="text-text-secondary" />
                <span className="text-text-primary">Burn-in Captions</span>
                <span className="text-[10px] font-mono text-text-muted">
                  ({captionCount})
                </span>
              </label>

              {captionCount > 0 && settings.burnCaptions && (
                <select
                  value={settings.captionStyle}
                  disabled={isActiveJob}
                  aria-label="Caption burn-in style"
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, captionStyle: e.target.value }))
                  }
                  className="h-7 px-2 rounded-[3px] bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
                >
                  {CAPTION_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {/* Queued / Processing Progress */}
          {isActiveJob && (
            <div className="rounded-[4px] bg-base border border-border-default p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="flex items-center gap-2 text-text-primary font-medium">
                  <Loader2 size={14} className="animate-spin text-accent shrink-0" />
                  {job.status === 'queued'
                    ? 'Queued in background worker...'
                    : 'Rendering with FFmpeg...'}
                </span>
                <span className="tabular-timecode text-[12px] font-semibold text-text-primary">
                  {job.progress}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-200"
                  style={{ width: `${Math.max(2, job.progress)}%` }}
                />
              </div>
              <div className="text-[10px] font-mono text-text-muted">
                Safe to refresh or close — rendering continues in the background worker.
              </div>
            </div>
          )}

          {/* Completed State */}
          {isCompleted && (
            <div className="rounded-[4px] bg-base border border-status-success/50 p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-text-primary">
                  <CheckCircle2
                    size={14}
                    strokeWidth={2}
                    className="text-status-success shrink-0"
                  />
                  Export verified and ready
                </div>
                <div className="flex items-center gap-1">
                  {job.settings?.burnCaptions && (
                    <span className="text-[10px] font-mono uppercase text-text-secondary bg-elevated border border-border-subtle px-1.5 py-0.5 rounded-[3px]">
                      CC
                    </span>
                  )}
                  <span className="text-[10px] font-mono uppercase text-status-success bg-status-success/10 border border-status-success/30 px-1.5 py-0.5 rounded-[3px]">
                    MP4
                  </span>
                </div>
              </div>

              {/* Output Telemetry Grid */}
              {job.outputMetadata && (
                <div className="grid grid-cols-4 gap-1.5">
                  <SpecCell
                    label="Res"
                    value={`${job.outputMetadata.width}×${job.outputMetadata.height}`}
                  />
                  <SpecCell
                    label="FPS"
                    value={`${job.outputMetadata.fps || settings.fps}`}
                  />
                  <SpecCell
                    label="Length"
                    value={`${Number(job.outputMetadata.duration).toFixed(1)}s`}
                  />
                  <SpecCell
                    label="Size"
                    value={formatFileSize(job.outputMetadata.sizeBytes)}
                  />
                </div>
              )}

              {/* Filename Bar + Clean Single-Line Download CTA */}
              <div className="flex items-center gap-2 pt-0.5">
                <div
                  title={job.outputFilename}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-[4px] bg-elevated border border-border-subtle flex items-center gap-1.5"
                >
                  <FileVideo
                    size={13}
                    strokeWidth={1.75}
                    className="text-text-muted shrink-0"
                  />
                  <span className="font-mono text-[11px] text-text-secondary truncate">
                    {job.outputFilename}
                  </span>
                </div>
                <a
                  href={downloadHref}
                  download={job.outputFilename}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-[4px] bg-accent hover:bg-accent-hover text-text-primary text-[12px] font-medium whitespace-nowrap transition-colors duration-100"
                >
                  <Download size={13} strokeWidth={2} />
                  Download
                </a>
              </div>
            </div>
          )}

          {/* Error or Cancelled State */}
          {(requestError ||
            job?.status === 'failed' ||
            job?.status === 'cancelled') && (
            <div
              role="alert"
              className="rounded-[4px] bg-base border border-status-error/60 p-3 flex items-start gap-2 text-[11px] text-text-primary"
            >
              <AlertCircle
                size={15}
                className="text-status-error shrink-0 mt-0.5"
              />
              <div className="flex-1 break-words leading-snug">
                {requestError || job?.error || 'Export failed.'}
              </div>
            </div>
          )}

          {/* Persisted Export History for this Project */}
          {completedHistory.length > 0 && (
            <div className="flex flex-col gap-1.5 border-t border-border-subtle pt-3">
              <div className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                Previous Exports
              </div>
              {completedHistory.map((item) => (
                <div
                  key={item.id}
                  className="rounded-[4px] bg-base border border-border-subtle hover:border-border-default px-2.5 py-2 flex items-center justify-between gap-2.5 transition-colors"
                >
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div
                      title={item.outputFilename}
                      className="text-[11px] font-mono text-text-primary truncate"
                    >
                      {item.outputFilename}
                    </div>
                    <div className="text-[10px] font-mono text-text-muted flex items-center gap-1.5 whitespace-nowrap">
                      <span>{item.settings?.aspectRatio}</span>
                      <span>&middot;</span>
                      <span>{item.settings?.resolution}</span>
                      {item.settings?.burnCaptions && (
                        <>
                          <span>&middot;</span>
                          <span>CC</span>
                        </>
                      )}
                      <span>&middot;</span>
                      <span>{formatFileSize(item.outputMetadata?.sizeBytes)}</span>
                    </div>
                  </div>
                  <a
                    href={resolveExportDownloadUrl(item.downloadUrl)}
                    download={item.outputFilename}
                    className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-[4px] bg-interactive hover:bg-active border border-border-default text-[11px] font-medium text-text-primary whitespace-nowrap transition-colors"
                  >
                    <Download size={12} strokeWidth={1.75} />
                    MP4
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <footer className="px-4 py-2.5 bg-base border-t border-border-subtle flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-text-muted">
            Center-crop fill &middot; AAC 48kHz
          </span>

          <div className="flex items-center gap-2">
            {isActiveJob ? (
              <Button variant="secondary" size="compact" onClick={handleCancel}>
                Cancel Render
              </Button>
            ) : (
              <>
                <Button variant="ghost" size="compact" onClick={onClose}>
                  Close
                </Button>
                <Button
                  variant={isCompleted ? 'secondary' : 'primary'}
                  size="compact"
                  disabled={isSubmitting || project.clips.length === 0}
                  onClick={handleStartExport}
                >
                  {isCompleted ? (
                    <RotateCcw size={13} strokeWidth={1.75} />
                  ) : (
                    <Download size={13} strokeWidth={1.75} />
                  )}
                  {isCompleted ? 'Render Again' : 'Start Export'}
                </Button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}