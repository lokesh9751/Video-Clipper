import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Flame,
  Pause,
  Play,
  Plus,
  Scissors,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { formatDuration, formatTimecode } from '@/utils/formatters';

const CAPTION_OVERLAY_STYLES = {
  box: 'bg-black/85 text-white px-3 py-1 rounded-md font-extrabold uppercase tracking-tight text-[13px] border border-white/10',
  outline:
    'text-[#facc15] font-black uppercase tracking-tight text-[15px] [text-shadow:0_2px_0_#000,0_-1px_0_#000,2px_0_0_#000,-2px_0_0_#000]',
  minimal:
    'bg-black/55 backdrop-blur-xs text-white px-3 py-1 rounded-full font-medium text-[12px]',
};

function ScorePill({ label, value }) {
  return (
    <div className="rounded-lg bg-base border border-border-subtle px-2.5 py-1.5 flex items-center justify-between gap-2">
      <span className="text-[10px] font-mono uppercase text-text-muted">
        {label}
      </span>
      <span className="tabular-timecode text-[12px] font-semibold text-text-primary">
        {Math.round(Number(value) || 0)}
      </span>
    </div>
  );
}

export function ClipReviewModal({
  isOpen,
  asset,
  highlight,
  transcriptSegments = [],
  aspectRatio = '9:16',
  captionStyle = 'box',
  onChangeAspectRatio,
  onChangeCaptionStyle,
  onAddClip,
  onEditInTimeline,
  onExportClip,
  onClose,
}) {
  const videoRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [addedFeedback, setAddedFeedback] = useState(false);

  const start = Number(highlight?.start || 0);
  const end = Number(highlight?.end || asset?.duration || 0);
  const clipDuration = Math.max(0.1, end - start);

  // Filter transcript segments overlapping this highlight window
  const clipSegments = useMemo(() => {
    if (!highlight) return [];
    const matched = (transcriptSegments || []).filter(
      (s) => Number(s.end) > start && Number(s.start) < end && String(s.text || '').trim()
    );
    if (matched.length > 0) return matched;
    if (highlight.transcriptSnippet) {
      return [{ id: 'snippet', start, end, text: highlight.transcriptSnippet }];
    }
    return [];
  }, [transcriptSegments, highlight, start, end]);

  const activeSegment = useMemo(() => {
    return (
      clipSegments.find(
        (s) => currentTime >= Number(s.start) && currentTime <= Number(s.end)
      ) || null
    );
  }, [clipSegments, currentTime]);

  useEffect(() => {
    if (!isOpen || !highlight) return undefined;
    setCurrentTime(start);
    setIsPlaying(true);
    setAddedFeedback(false);

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, highlight, start, onClose]);

  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen || !video || !highlight) return undefined;

    const begin = () => {
      try {
        video.currentTime = start;
        video.play().catch(() => setIsPlaying(false));
      } catch {
        // handled on loadedmetadata
      }
    };

    if (video.readyState >= 1) begin();
    else video.addEventListener('loadedmetadata', begin, { once: true });

    return () => video.pause();
  }, [isOpen, highlight, start]);

  if (!isOpen || !asset || !highlight) return null;

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (video.currentTime >= end - 0.05) video.currentTime = start;
      video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const seekToSourceTime = (t) => {
    const video = videoRef.current;
    const clamped = Math.max(start, Math.min(end, t));
    setCurrentTime(clamped);
    if (video) video.currentTime = clamped;
  };

  const frameClass =
    aspectRatio === '9:16'
      ? 'w-[280px] aspect-[9/16]'
      : aspectRatio === '1:1'
        ? 'w-[340px] aspect-square'
        : 'w-[420px] aspect-video';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Clip review"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/82 backdrop-blur-sm flex items-center justify-center p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1100px] h-[min(86vh,700px)] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <header className="h-12 px-5 shrink-0 border-b border-border-subtle flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 text-[11px] font-mono font-semibold text-white">
              <Flame size={11} className="text-amber-400" />
              Score {highlight.score}
            </span>
            <h2 className="font-display text-[14px] font-semibold text-text-primary truncate">
              {highlight.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </header>

        {/* 3-Column Body (matches 01:24–01:36) */}
        <div className="flex-1 min-h-0 grid grid-cols-[auto_1fr_220px] divide-x divide-border-subtle">
          {/* Left: Captioned Preview Stage */}
          <div className="p-5 bg-[#0a0a0d] flex flex-col items-center justify-between gap-3">
            <div className="flex-1 flex items-center justify-center">
              <div
                className={`${frameClass} rounded-xl bg-black border border-white/10 overflow-hidden relative shadow-2xl`}
              >
                <video
                  ref={videoRef}
                  src={resolveMediaUrl(asset.url)}
                  muted={isMuted}
                  playsInline
                  onClick={togglePlay}
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime;
                    setCurrentTime(t);
                    if (t >= end) {
                      e.currentTarget.currentTime = start;
                    }
                  }}
                  className="w-full h-full object-cover cursor-pointer"
                />

                {activeSegment && (
                  <div className="pointer-events-none absolute inset-x-3 bottom-6 flex justify-center text-center">
                    <span
                      className={
                        CAPTION_OVERLAY_STYLES[captionStyle] ||
                        CAPTION_OVERLAY_STYLES.box
                      }
                    >
                      {activeSegment.text}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Compact Transport Bar */}
            <div className="w-full flex flex-col gap-1.5">
              <input
                type="range"
                min={start}
                max={end}
                step={0.05}
                value={Math.max(start, Math.min(end, currentTime))}
                onChange={(e) => seekToSourceTime(Number(e.target.value))}
                className="w-full"
              />
              <div className="flex items-center justify-between text-[11px] font-mono text-text-secondary">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="h-6 w-6 rounded-md bg-elevated hover:bg-interactive flex items-center justify-center text-text-primary cursor-pointer"
                  >
                    {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    className="h-6 w-6 rounded-md bg-elevated hover:bg-interactive flex items-center justify-center text-text-primary cursor-pointer"
                  >
                    {isMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  </button>
                </div>
                <span className="tabular-timecode">
                  {formatTimecode(Math.max(0, currentTime - start), 30)} /{' '}
                  {formatTimecode(clipDuration, 30)}
                </span>
              </div>
            </div>
          </div>

          {/* Center: Score Breakdown & Clickable Transcript */}
          <div className="p-5 flex flex-col gap-4 min-h-0 overflow-y-auto">
            {/* Editorial Reasons */}
            {Array.isArray(highlight.reasons) && highlight.reasons.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {highlight.reasons.map((r) => (
                  <span
                    key={r}
                    className="px-2.5 py-1 rounded-full bg-elevated border border-border-subtle text-[11px] text-text-secondary"
                  >
                    {r}
                  </span>
                ))}
              </div>
            )}

            {/* 4-Signal Breakdown */}
            {highlight.breakdown && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <ScorePill label="Hook" value={highlight.breakdown.hook} />
                <ScorePill label="Energy" value={highlight.breakdown.energy} />
                <ScorePill label="Pacing" value={highlight.breakdown.pacing} />
                <ScorePill
                  label="Complete"
                  value={highlight.breakdown.completeness}
                />
              </div>
            )}

            {/* Transcript Lines */}
            <div className="flex flex-col gap-2 pt-2 border-t border-border-subtle">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase text-text-muted">
                  Transcript
                </span>
                <span className="tabular-timecode text-[11px] text-text-muted">
                  {formatDuration(start)} &rarr; {formatDuration(end)}
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                {clipSegments.map((seg, idx) => {
                  const isActive = activeSegment === seg;
                  return (
                    <button
                      key={seg.id || idx}
                      type="button"
                      onClick={() => seekToSourceTime(Number(seg.start))}
                      className={`text-left rounded-xl px-3 py-2 transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-white/[0.08] text-white'
                          : 'hover:bg-white/[0.04] text-text-secondary'
                      }`}
                    >
                      <div className="tabular-timecode text-[10px] text-text-muted mb-0.5">
                        [{formatDuration(seg.start)} &ndash;{' '}
                        {formatDuration(seg.end)}]
                      </div>
                      <p className="text-[13px] leading-relaxed">{seg.text}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Focused Action Stack */}
          <div className="p-4 bg-[#0e0e11] flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                size="standard"
                className="w-full"
                onClick={() => {
                  onEditInTimeline(asset, highlight);
                  onClose();
                }}
              >
                <Scissors size={14} strokeWidth={1.8} />
                Edit clip
              </Button>

              <Button
                variant="secondary"
                size="standard"
                className="w-full"
                onClick={() => {
                  onAddClip(asset, highlight);
                  setAddedFeedback(true);
                }}
              >
                {addedFeedback ? (
                  <>
                    <Check size={14} className="text-status-success" />
                    Added to timeline
                  </>
                ) : (
                  <>
                    <Plus size={14} />
                    Add to timeline
                  </>
                )}
              </Button>

              <Button
                variant="secondary"
                size="standard"
                className="w-full"
                onClick={() => {
                  onExportClip(asset, highlight);
                  onClose();
                }}
              >
                <Download size={14} strokeWidth={1.8} />
                Export MP4
              </Button>

              <div className="h-px bg-border-subtle my-2" />

              {/* Aspect Ratio Selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-mono uppercase text-text-muted">
                  Aspect Ratio
                </span>
                <div className="grid grid-cols-3 gap-1">
                  {['9:16', '16:9', '1:1'].map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => onChangeAspectRatio?.(ratio)}
                      className={`h-8 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                        aspectRatio === ratio
                          ? 'bg-white text-[#09090b] border-white font-semibold'
                          : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>

              {/* Caption Style Selector */}
              <div className="flex flex-col gap-1.5 pt-2">
                <span className="text-[10px] font-mono uppercase text-text-muted">
                  Caption Style
                </span>
                <div className="flex flex-col gap-1">
                  {[
                    { id: 'box', label: 'Classic Box' },
                    { id: 'outline', label: 'Bold Outline' },
                    { id: 'minimal', label: 'Clean Minimal' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCaptionStyle?.(opt.id)}
                      className={`h-8 px-2.5 rounded-lg text-left text-[12px] border transition-colors cursor-pointer ${
                        captionStyle === opt.id
                          ? 'bg-white/12 text-white border-white/30 font-medium'
                          : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="text-[10px] font-mono text-text-muted">
              Duration: {clipDuration.toFixed(1)}s &middot; Local Whisper
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}