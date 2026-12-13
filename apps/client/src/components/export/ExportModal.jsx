import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import { getTotalTimelineDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import {
  cancelExport,
  fetchExportStatus,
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

export function ExportModal({ project, isOpen, onClose }) {
  const [settings, setSettings] = useState({
    aspectRatio: project.settings?.aspectRatio || '16:9',
    resolution: project.settings?.resolution || '1080p',
    fps: project.settings?.fps || 30,
    quality: 'balanced',
  });

  const [job, setJob] = useState(null);
  const [requestError, setRequestError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isProcessing = job?.status === 'processing';
  const totalDuration = getTotalTimelineDuration(project.clips);

  // Reset modal transient state each time it opens
  useEffect(() => {
    if (!isOpen) return;
    setJob(null);
    setRequestError(null);
    setIsSubmitting(false);
  }, [isOpen]);

  // Poll export status while FFmpeg is running
  useEffect(() => {
    if (!isOpen || !job?.id || job.status !== 'processing') return undefined;

    let active = true;
    const poll = async () => {
      try {
        const updated = await fetchExportStatus(job.id);
        if (active) setJob(updated);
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
  }, [isOpen, job?.id, job?.status]);

  // Escape closes modal when not actively rendering
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isProcessing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isProcessing, onClose]);

  if (!isOpen) return null;

  const handleStartExport = async () => {
    setRequestError(null);
    setIsSubmitting(true);
    try {
      const created = await startExport(project, settings);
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-[6px] bg-elevated border border-border-default shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-10 px-4 bg-base border-b border-border-subtle flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2
              id="export-modal-title"
              className="text-[14px] font-semibold text-text-primary"
            >
              Export MP4
            </h2>
            <span className="tabular-timecode text-[11px] text-text-secondary">
              {project.clips.length} clip{project.clips.length === 1 ? '' : 's'} &middot;{' '}
              {formatDuration(totalDuration)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            aria-label="Close export dialog"
            className="text-text-secondary hover:text-text-primary disabled:opacity-40"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </header>

        {/* Body */}
        <div className="p-4 flex flex-col gap-4">
          {/* Export Settings Form */}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-text-secondary">Aspect Ratio</span>
              <select
                value={settings.aspectRatio}
                disabled={isProcessing}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, aspectRatio: e.target.value }))
                }
                className="h-8 px-2 rounded-[4px] bg-interactive border border-border-default text-[12px] text-text-primary disabled:opacity-50"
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
                disabled={isProcessing}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, resolution: e.target.value }))
                }
                className="h-8 px-2 rounded-[4px] bg-interactive border border-border-default text-[12px] text-text-primary disabled:opacity-50"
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
                disabled={isProcessing}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, fps: Number(e.target.value) }))
                }
                className="h-8 px-2 rounded-[4px] bg-interactive border border-border-default text-[12px] text-text-primary disabled:opacity-50"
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
                disabled={isProcessing}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, quality: e.target.value }))
                }
                className="h-8 px-2 rounded-[4px] bg-interactive border border-border-default text-[12px] text-text-primary disabled:opacity-50"
              >
                {QUALITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="text-[11px] text-text-muted leading-relaxed">
            Renders non-destructively from original source media using H.264 / AAC MP4. Aspect ratio differences use centered fill crop.
          </p>

          {/* Processing Progress */}
          {isProcessing && (
            <div className="rounded-[4px] bg-base border border-border-default p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="flex items-center gap-2 text-text-primary">
                  <Loader2 size={14} className="animate-spin text-accent" />
                  Rendering with FFmpeg...
                </span>
                <span className="tabular-timecode text-text-secondary">
                  {job.progress}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-150"
                  style={{ width: `${job.progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Completed State */}
          {job?.status === 'completed' && (
            <div className="rounded-[4px] bg-base border border-status-success/60 p-3 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-text-primary">
                <CheckCircle2 size={15} className="text-status-success shrink-0" />
                Export verified and ready
              </div>
              {job.outputMetadata && (
                <div className="text-[11px] font-mono text-text-secondary flex flex-wrap gap-x-3 gap-y-1">
                  <span>
                    {job.outputMetadata.width}&times;{job.outputMetadata.height}
                  </span>
                  <span>{job.outputMetadata.fps || settings.fps} fps</span>
                  <span>{job.outputMetadata.duration}s</span>
                  <span>{formatFileSize(job.outputMetadata.sizeBytes)}</span>
                </div>
              )}
              <a
                href={downloadHref}
                download={job.outputFilename}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[4px] bg-accent hover:bg-accent-hover text-text-primary text-[12px] font-medium transition-colors duration-100 mt-1"
              >
                <Download size={14} strokeWidth={1.75} />
                Download {job.outputFilename}
              </a>
            </div>
          )}

          {/* Error or Cancelled State */}
          {(requestError || job?.status === 'failed' || job?.status === 'cancelled') && (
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
        </div>

        {/* Footer Actions */}
        <footer className="px-4 py-3 bg-base border-t border-border-subtle flex items-center justify-end gap-2">
          {isProcessing ? (
            <Button variant="secondary" size="standard" onClick={handleCancel}>
              Cancel Render
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="standard" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="primary"
                size="standard"
                disabled={isSubmitting || project.clips.length === 0}
                onClick={handleStartExport}
              >
                <Download size={14} strokeWidth={1.75} />
                {job?.status === 'completed' ? 'Render Again' : 'Start Export'}
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}