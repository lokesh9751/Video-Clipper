import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Link2,
  Loader2,
  Scissors,
  Search,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import {
  cancelUrlImport,
  fetchImportStatus,
  listProjectImports,
  resolveVideoUrl,
  startUrlImport,
} from '@/services/importsApi';
import { formatDuration } from '@/utils/formatters';

function parseTimeInput(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  if (/^\d+(\.\d+)?$/.test(str)) {
    return Number(str);
  }
  const parts = str.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function formatClock(seconds) {
  const clamped = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ImportUrlModal({
  projectId,
  isOpen,
  onClose,
  onAssetImported,
}) {
  const [urlInput, setUrlInput] = useState('');
  const [resolved, setResolved] = useState(null);
  const [isResolving, setIsResolving] = useState(false);

  const [quality, setQuality] = useState('1080p');
  const [useRange, setUseRange] = useState(false);
  const [startInput, setStartInput] = useState('00:00');
  const [endInput, setEndInput] = useState('00:30');
  const [addToTimeline, setAddToTimeline] = useState(true);

  const [job, setJob] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const directVideoRef = useRef(null);
  const deliveredJobIdRef = useRef(null);

  const isActiveJob =
    job?.status === 'queued' ||
    job?.status === 'downloading' ||
    job?.status === 'processing';

  // Reconnect to any active background import when modal opens
  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setError(null);

    listProjectImports(projectId)
      .then((items) => {
        if (!active) return;
        const activeJob = items.find(
          (item) =>
            item.status === 'queued' ||
            item.status === 'downloading' ||
            item.status === 'processing'
        );
        if (activeJob) {
          setJob(activeJob);
          setUrlInput(activeJob.sourceUrl || '');
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [isOpen, projectId]);

  // Poll BullMQ import job status
  useEffect(() => {
    if (!isOpen || !job?.id || !isActiveJob) return undefined;

    let active = true;
    const poll = async () => {
      try {
        const updated = await fetchImportStatus(job.id);
        if (!active) return;
        setJob(updated);

        if (
          updated.status === 'completed' &&
          updated.asset &&
          deliveredJobIdRef.current !== updated.id
        ) {
          deliveredJobIdRef.current = updated.id;
          onAssetImported?.(updated.asset, { addToTimeline });
        }
      } catch (err) {
        if (active) {
          setError(err.message || 'Lost connection while tracking download.');
        }
      }
    };

    const intervalId = window.setInterval(poll, 700);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [isOpen, job?.id, isActiveJob, addToTimeline, onAssetImported]);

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

  const handleResolve = async (e) => {
    e?.preventDefault();
    const cleaned = urlInput.trim();
    if (!cleaned) {
      setError('Paste a YouTube, Twitch, Kick, or video URL first.');
      return;
    }

    setIsResolving(true);
    setError(null);
    setJob(null);

    try {
      const media = await resolveVideoUrl(cleaned);
      setResolved(media);
      setQuality(media.qualities?.[0] || '1080p');

      // Suggest Clip Section automatically for long VODs (> 10 minutes)
      const isLongVod = Number(media.duration || 0) > 600;
      setUseRange(isLongVod);
      setStartInput('00:00');
      setEndInput(
        formatClock(
          isLongVod ? Math.min(60, media.duration) : media.duration || 30
        )
      );
    } catch (err) {
      setResolved(null);
      setError(err.message || 'Could not resolve video URL.');
    } finally {
      setIsResolving(false);
    }
  };

  const handleStartImport = async () => {
    if (!resolved) return;
    setError(null);

    let startTime = null;
    let endTime = null;

    if (useRange) {
      startTime = parseTimeInput(startInput);
      endTime = parseTimeInput(endInput);
      if (startTime === null || endTime === null) {
        setError('Use valid timestamps like 00:15 or 01:12:30.');
        return;
      }
      if (endTime <= startTime) {
        setError('End time must be after start time.');
        return;
      }
      if (resolved.duration > 0 && startTime >= resolved.duration) {
        setError('Start time exceeds video length.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const created = await startUrlImport({
        projectId,
        url: resolved.url,
        platform: resolved.platform,
        title: resolved.title,
        quality,
        startTime,
        endTime,
      });
      deliveredJobIdRef.current = null;
      setJob(created);
    } catch (err) {
      setError(err.message || 'Could not queue download.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!job?.id) return;
    try {
      const updated = await cancelUrlImport(job.id);
      setJob(updated);
    } catch (err) {
      setError(err.message || 'Could not cancel download.');
    }
  };

  const twitchEmbedSrc =
    resolved?.previewType === 'twitch' && resolved.embedUrl
      ? `${resolved.embedUrl}&parent=${encodeURIComponent(window.location.hostname || 'localhost')}`
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-url-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[600px] rounded-[4px] bg-elevated border border-border-default shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="h-10 px-4 bg-base border-b border-border-subtle flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 size={14} strokeWidth={1.75} className="text-accent shrink-0" />
            <h2
              id="import-url-title"
              className="text-[13px] font-semibold tracking-tight text-text-primary"
            >
              Import from URL
            </h2>
            <span className="text-[10px] font-mono text-text-muted truncate">
              YouTube &middot; Twitch &middot; Kick &middot; X
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isActiveJob}
            aria-label="Close import URL dialog"
            className="w-6 h-6 rounded-[3px] flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-interactive disabled:opacity-40 transition-colors"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>

        {/* Body */}
        <div className="p-4 flex flex-col gap-3.5 max-h-[80vh] overflow-y-auto">
          {/* Link Bar */}
          <form onSubmit={handleResolve} className="flex items-center gap-2">
            <input
              type="url"
              value={urlInput}
              disabled={isResolving || isActiveJob}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Paste YouTube, Twitch VOD/Clip, or Kick link..."
              className="flex-1 h-8 px-2.5 rounded-[4px] bg-base border border-border-default focus:border-accent focus:outline-none text-[12px] text-text-primary placeholder:text-text-muted disabled:opacity-50"
            />
            <Button
              type="submit"
              variant="secondary"
              size="compact"
              disabled={isResolving || isActiveJob || !urlInput.trim()}
            >
              {isResolving ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Search size={13} strokeWidth={1.75} />
              )}
              {isResolving ? 'Loading...' : 'Load Video'}
            </Button>
          </form>

          {/* Resolved Video Preview & Options */}
          {resolved && (
            <div className="flex flex-col gap-3">
              {/* Preview Stage */}
              <div className="w-full aspect-video rounded-[4px] overflow-hidden bg-black border border-border-subtle relative">
                {resolved.previewType === 'youtube' && resolved.embedUrl ? (
                  <iframe
                    src={resolved.embedUrl}
                    title={resolved.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                ) : twitchEmbedSrc ? (
                  <iframe
                    src={twitchEmbedSrc}
                    title={resolved.title}
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                ) : resolved.previewType === 'direct' && resolved.directVideoUrl ? (
                  <video
                    ref={directVideoRef}
                    src={resolved.directVideoUrl}
                    poster={resolved.thumbnail || undefined}
                    controls
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                ) : resolved.thumbnail ? (
                  <img
                    src={resolved.thumbnail}
                    alt={resolved.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-text-muted">
                    <Film size={20} />
                    <span className="text-[11px]">Preview unavailable</span>
                  </div>
                )}
              </div>

              {/* Metadata Summary */}
              <div className="flex items-start justify-between gap-3 bg-base border border-border-subtle rounded-[4px] px-3 py-2">
                <div className="min-w-0 flex flex-col gap-0.5">
                  <div
                    title={resolved.title}
                    className="text-[12px] font-medium text-text-primary truncate"
                  >
                    {resolved.title}
                  </div>
                  <div className="text-[10px] font-mono text-text-secondary flex items-center gap-1.5">
                    {resolved.uploader && (
                      <>
                        <span className="truncate max-w-[200px]">
                          {resolved.uploader}
                        </span>
                        <span>&middot;</span>
                      </>
                    )}
                    <span className="tabular-timecode">
                      {resolved.duration > 0
                        ? formatDuration(resolved.duration)
                        : 'Unknown duration'}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-[3px] bg-elevated border border-border-default text-text-secondary">
                  {resolved.platform}
                </span>
              </div>

              {/* Import Settings: Quality + Optional Section Range */}
              <div className="rounded-[4px] bg-base border border-border-subtle p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-[12px] text-text-primary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={useRange}
                        disabled={isActiveJob}
                        onChange={(e) => setUseRange(e.target.checked)}
                        className="accent-accent rounded-[3px]"
                      />
                      <Scissors size={13} strokeWidth={1.75} className="text-text-secondary" />
                      Import section only
                    </label>

                    <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={addToTimeline}
                        disabled={isActiveJob}
                        onChange={(e) => setAddToTimeline(e.target.checked)}
                        className="accent-accent rounded-[3px]"
                      />
                      Add straight to timeline
                    </label>
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] text-text-secondary">
                    <span>Max Quality</span>
                    <select
                      value={quality}
                      disabled={isActiveJob}
                      onChange={(e) => setQuality(e.target.value)}
                      className="h-7 px-2 rounded-[3px] bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
                    >
                      {(resolved.qualities || ['1080p', '720p', '480p']).map(
                        (q) => (
                          <option key={q} value={q}>
                            {q}
                          </option>
                        )
                      )}
                    </select>
                  </label>
                </div>

                {useRange && (
                  <div className="flex items-end gap-2.5 pt-1 border-t border-border-subtle">
                    <label className="flex flex-col gap-1 flex-1">
                      <span className="text-[10px] font-mono uppercase text-text-muted">
                        Start (MM:SS)
                      </span>
                      <input
                        type="text"
                        value={startInput}
                        disabled={isActiveJob}
                        onChange={(e) => setStartInput(e.target.value)}
                        placeholder="00:00"
                        className="h-7 px-2 rounded-[3px] bg-elevated border border-border-default text-[11px] tabular-timecode text-text-primary"
                      />
                    </label>

                    <label className="flex flex-col gap-1 flex-1">
                      <span className="text-[10px] font-mono uppercase text-text-muted">
                        End (MM:SS)
                      </span>
                      <input
                        type="text"
                        value={endInput}
                        disabled={isActiveJob}
                        onChange={(e) => setEndInput(e.target.value)}
                        placeholder="01:00"
                        className="h-7 px-2 rounded-[3px] bg-elevated border border-border-default text-[11px] tabular-timecode text-text-primary"
                      />
                    </label>

                    {resolved.previewType === 'direct' && (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          disabled={isActiveJob}
                          onClick={() => {
                            const t = directVideoRef.current?.currentTime;
                            if (Number.isFinite(t)) setStartInput(formatClock(t));
                          }}
                          title="Set In from preview playhead"
                        >
                          Set In
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          disabled={isActiveJob}
                          onClick={() => {
                            const t = directVideoRef.current?.currentTime;
                            if (Number.isFinite(t)) setEndInput(formatClock(t));
                          }}
                          title="Set Out from preview playhead"
                        >
                          Set Out
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Active Download Progress */}
          {isActiveJob && (
            <div className="rounded-[4px] bg-base border border-border-default p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="flex items-center gap-2 text-text-primary font-medium">
                  <Loader2 size={14} className="animate-spin text-accent shrink-0" />
                  {job.status === 'queued'
                    ? 'Queued in background worker...'
                    : job.status === 'processing'
                      ? 'Remuxing & probing MP4...'
                      : 'Downloading media stream...'}
                </span>
                <span className="tabular-timecode text-[12px] font-semibold text-text-primary">
                  {job.progress}%
                </span>
              </div>
              <div className="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-200"
                  style={{ width: `${Math.max(3, job.progress)}%` }}
                />
              </div>
            </div>
          )}

          {/* Completed Confirmation */}
          {job?.status === 'completed' && (
            <div className="rounded-[4px] bg-base border border-status-success/50 p-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-medium text-text-primary">
                <CheckCircle2
                  size={15}
                  className="text-status-success shrink-0"
                />
                Imported into Source Bin{addToTimeline ? ' and added to timeline' : ''}.
              </div>
              <Button variant="primary" size="compact" onClick={onClose}>
                Start Clipping
              </Button>
            </div>
          )}

          {/* Error Banner */}
          {(error || job?.status === 'failed' || job?.status === 'cancelled') && (
            <div
              role="alert"
              className="rounded-[4px] bg-base border border-status-error/60 p-3 flex items-start gap-2 text-[11px] text-text-primary"
            >
              <AlertCircle
                size={15}
                className="text-status-error shrink-0 mt-0.5"
              />
              <div className="flex-1 break-words leading-snug">
                {error || job?.error || 'Import failed.'}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="px-4 py-2.5 bg-base border-t border-border-subtle flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-text-muted">
            Saves local MP4 &middot; Full timeline, captions &amp; AI clips supported
          </span>
          <div className="flex items-center gap-2">
            {isActiveJob ? (
              <Button variant="secondary" size="compact" onClick={handleCancel}>
                Cancel Download
              </Button>
            ) : (
              <>
                <Button variant="ghost" size="compact" onClick={onClose}>
                  Close
                </Button>
                <Button
                  variant="primary"
                  size="compact"
                  disabled={!resolved || isSubmitting || job?.status === 'completed'}
                  onClick={handleStartImport}
                >
                  <Download size={13} strokeWidth={1.75} />
                  {useRange ? 'Import Section' : 'Import Video'}
                </Button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}