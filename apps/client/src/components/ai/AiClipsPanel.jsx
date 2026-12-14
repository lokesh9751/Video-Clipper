import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Flame,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import {
  detectAssetHighlights,
  getHighlights,
} from '@/services/highlightsApi';
import { formatDuration } from '@/utils/formatters';

const LENGTH_PRESETS = [
  { value: 'short', label: '15s Short', target: 15, min: 6, max: 25 },
  { value: 'standard', label: '25s Clip', target: 25, min: 10, max: 45 },
  { value: 'long', label: '45s Story', target: 45, min: 20, max: 75 },
];

const MAX_CLIP_OPTIONS = [3, 5, 8];

function getScoreBadgeClasses(score) {
  if (score >= 75) {
    return 'text-status-success bg-status-success/10 border-status-success/40';
  }
  if (score >= 55) {
    return 'text-status-warning bg-status-warning/10 border-status-warning/40';
  }
  return 'text-text-secondary bg-elevated border-border-default';
}

function BreakdownBar({ label, value }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-[9px] font-mono">
        <span className="text-text-muted uppercase">{label}</span>
        <span className="tabular-timecode text-text-secondary">{clamped}</span>
      </div>
      <div className="h-1 w-full bg-elevated rounded-full overflow-hidden">
        <div
          className="h-full bg-accent/80 rounded-full"
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

export function AiClipsPanel({
  assets,
  activeAssetId,
  timelineClips,
  onAddHighlight,
  onAddAllHighlights,
}) {
  const audioAssets = assets.filter((a) => a.hasAudio !== false);
  const [selectedAssetId, setSelectedAssetId] = useState(
    () => activeAssetId || audioAssets[0]?.assetId || assets[0]?.assetId || ''
  );

  const [lengthPreset, setLengthPreset] = useState('standard');
  const [maxHighlights, setMaxHighlights] = useState(5);
  const [syncCaptions, setSyncCaptions] = useState(true);

  const [result, setResult] = useState(null);
  const [isLoadingCache, setIsLoadingCache] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  // Inline audition player state
  const [previewHighlight, setPreviewHighlight] = useState(null);
  const [previewProgress, setPreviewProgress] = useState(0);
  const previewVideoRef = useRef(null);

  // Keep selectedAssetId valid when project assets load or change
  useEffect(() => {
    if (selectedAssetId && assets.some((a) => a.assetId === selectedAssetId)) {
      return;
    }
    const fallback =
      (activeAssetId && assets.find((a) => a.assetId === activeAssetId)?.assetId) ||
      audioAssets[0]?.assetId ||
      assets[0]?.assetId ||
      '';
    setSelectedAssetId(fallback);
  }, [assets, activeAssetId, selectedAssetId, audioAssets]);

  const selectedAsset =
    assets.find((a) => a.assetId === selectedAssetId) || null;

  // Load cached highlights from MySQL whenever the chosen source video changes
  useEffect(() => {
    if (!selectedAssetId) {
      setResult(null);
      setPreviewHighlight(null);
      return undefined;
    }

    let active = true;
    setIsLoadingCache(true);
    setError(null);
    setStatusMessage('');
    setPreviewHighlight(null);

    getHighlights(selectedAssetId)
      .then((cached) => {
        if (active) {
          setResult(cached);
        }
      })
      .catch(() => {
        if (active) setResult(null);
      })
      .finally(() => {
        if (active) setIsLoadingCache(false);
      });

    return () => {
      active = false;
    };
  }, [selectedAssetId]);

  // Seek & play inline audition video when previewHighlight changes
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video || !previewHighlight) return undefined;

    setPreviewProgress(0);
    const startPlayback = () => {
      try {
        video.currentTime = previewHighlight.start;
        video.play().catch(() => {});
      } catch {
        // Handled on loadedmetadata
      }
    };

    if (video.readyState >= 1) {
      startPlayback();
    } else {
      video.addEventListener('loadedmetadata', startPlayback, { once: true });
    }

    return () => {
      video.pause();
    };
  }, [previewHighlight]);

  const handlePreviewTimeUpdate = (e) => {
    if (!previewHighlight) return;
    const video = e.currentTarget;
    const span = Math.max(0.1, previewHighlight.end - previewHighlight.start);
    const elapsed = Math.max(0, video.currentTime - previewHighlight.start);
    setPreviewProgress(Math.min(100, Math.round((elapsed / span) * 100)));

    if (video.currentTime >= previewHighlight.end) {
      video.pause();
      setPreviewHighlight(null);
      setPreviewProgress(0);
    }
  };

  const handleDetect = async ({ force = false } = {}) => {
    if (!selectedAsset) {
      setError('Import a video into the Media panel first.');
      return;
    }
    if (selectedAsset.hasAudio === false) {
      setError('This source video has no audio track to analyze.');
      return;
    }

    const preset =
      LENGTH_PRESETS.find((p) => p.value === lengthPreset) || LENGTH_PRESETS[1];

    setIsAnalyzing(true);
    setError(null);
    setPreviewHighlight(null);
    setStatusMessage('Analyzing transcript & audio energy...');

    try {
      const { result: nextResult, cached } = await detectAssetHighlights(
        selectedAsset.assetId,
        {
          targetDuration: preset.target,
          minDuration: preset.min,
          maxDuration: preset.max,
          maxHighlights,
          force,
        }
      );

      setResult(nextResult);
      const count = nextResult?.highlights?.length || 0;
      setStatusMessage(
        count > 0
          ? `Found ${count} highlight${count === 1 ? '' : 's'}${cached ? ' (cached)' : ''}.`
          : 'No spoken highlight windows detected in this video.'
      );
    } catch (err) {
      setError(
        err.message ||
          'Highlight detection failed. Confirm `npm run dev:ai` is running on port 8000.'
      );
      setStatusMessage('');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const highlights = Array.isArray(result?.highlights) ? result.highlights : [];

  const isAlreadyOnTimeline = (hl) =>
    Boolean(selectedAsset) &&
    (timelineClips || []).some(
      (clip) =>
        clip.assetId === selectedAsset.assetId &&
        Math.abs(Number(clip.sourceStart) - Number(hl.start)) < 0.25 &&
        Math.abs(Number(clip.sourceEnd) - Number(hl.end)) < 0.25
    );

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Top Controls */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2.5 shrink-0">
        {/* Source Asset Selector */}
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-mono uppercase text-text-muted">
            Source Video
          </span>
          <select
            value={selectedAssetId}
            disabled={isAnalyzing || assets.length === 0}
            onChange={(e) => setSelectedAssetId(e.target.value)}
            className="h-7 px-2 rounded-[4px] bg-base border border-border-default text-[11px] text-text-primary disabled:opacity-50 truncate"
          >
            {assets.length === 0 ? (
              <option value="">No source media imported</option>
            ) : (
              assets.map((asset) => (
                <option key={asset.assetId} value={asset.assetId}>
                  {asset.name} ({formatDuration(asset.duration)})
                </option>
              ))
            )}
          </select>
        </label>

        {/* Target Length + Max Count */}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-mono uppercase text-text-muted">
              Target Length
            </span>
            <select
              value={lengthPreset}
              disabled={isAnalyzing}
              onChange={(e) => setLengthPreset(e.target.value)}
              className="h-7 px-2 rounded-[4px] bg-base border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {LENGTH_PRESETS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-mono uppercase text-text-muted">
              Suggestions
            </span>
            <select
              value={maxHighlights}
              disabled={isAnalyzing}
              onChange={(e) => setMaxHighlights(Number(e.target.value))}
              className="h-7 px-2 rounded-[4px] bg-base border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {MAX_CLIP_OPTIONS.map((count) => (
                <option key={count} value={count}>
                  Top {count}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Detect Action Row */}
        <div className="flex items-center gap-1.5">
          <Button
            variant="primary"
            size="compact"
            className="flex-1 justify-center"
            disabled={isAnalyzing || !selectedAsset}
            onClick={() => handleDetect({ force: highlights.length > 0 })}
          >
            {isAnalyzing ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} strokeWidth={1.75} />
            )}
            {isAnalyzing
              ? 'Analyzing...'
              : highlights.length > 0
                ? 'Re-Analyze'
                : 'Detect Highlights'}
          </Button>

          {highlights.length > 0 && (
            <Button
              variant="secondary"
              size="icon"
              disabled={isAnalyzing}
              onClick={() => handleDetect({ force: true })}
              title="Force fresh highlight scoring"
            >
              <RefreshCw size={13} strokeWidth={1.75} />
            </Button>
          )}
        </div>

        {/* Secondary Toolbar */}
        {highlights.length > 0 && selectedAsset && (
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncCaptions}
                onChange={(e) => setSyncCaptions(e.target.checked)}
                className="accent-accent rounded-[2px]"
              />
              Sync captions
            </label>

            <Button
              variant="secondary"
              size="compact"
              onClick={() =>
                onAddAllHighlights(selectedAsset, highlights, { syncCaptions })
              }
              title="Append all suggested highlights to the timeline"
            >
              <Layers size={12} strokeWidth={1.75} />
              Add All ({highlights.length})
            </Button>
          </div>
        )}

        {isAnalyzing && (
          <div className="rounded-[4px] bg-base border border-border-subtle px-2.5 py-2 text-[11px] text-text-secondary flex items-start gap-2">
            <Loader2 size={13} className="animate-spin text-accent shrink-0 mt-0.5" />
            <div className="leading-snug">
              <div className="text-text-primary">{statusMessage}</div>
              <div className="text-[10px] text-text-muted mt-0.5">
                Auto-transcribes first if no cached transcript exists.
              </div>
            </div>
          </div>
        )}

        {!isAnalyzing && statusMessage && !error && (
          <div className="flex items-center justify-between text-[10px] font-mono text-text-muted">
            <span>{statusMessage}</span>
            {result?.audioAnalyzed && <span>Audio + Speech</span>}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[4px] bg-base border border-status-error/60 p-2 text-[11px] text-text-primary flex items-start gap-1.5"
          >
            <AlertCircle size={13} className="text-status-error shrink-0 mt-0.5" />
            <span className="leading-snug break-words">{error}</span>
          </div>
        )}
      </div>

      {/* Inline Audition Video Player */}
      {previewHighlight && selectedAsset && (
        <div className="p-2 border-b border-border-subtle bg-base flex flex-col gap-1.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
            <span className="text-text-primary truncate">
              Audition: {previewHighlight.title}
            </span>
            <button
              type="button"
              onClick={() => setPreviewHighlight(null)}
              className="text-text-secondary hover:text-text-primary shrink-0 flex items-center gap-1"
            >
              <Square size={10} fill="currentColor" />
              Stop
            </button>
          </div>
          <video
            ref={previewVideoRef}
            src={resolveMediaUrl(selectedAsset.url)}
            playsInline
            onTimeUpdate={handlePreviewTimeUpdate}
            className="w-full max-h-36 rounded-[3px] bg-black border border-border-subtle object-contain"
          />
          <div className="h-1 w-full bg-elevated rounded-full overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-100"
              style={{ width: `${previewProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Scored Highlight List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-2">
        {isLoadingCache ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-[11px] text-text-muted">
            <Loader2 size={14} className="animate-spin" />
            Loading saved highlights...
          </div>
        ) : highlights.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-8 w-8 rounded-[4px] bg-base border border-border-subtle flex items-center justify-center text-text-muted">
              <Sparkles size={16} strokeWidth={1.75} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No highlights detected yet
            </p>
            <p className="text-[11px] text-text-secondary max-w-[215px]">
              Pick a source video and click Detect Highlights to score the strongest moments by hook, vocal energy, pacing, and completeness.
            </p>
          </div>
        ) : (
          highlights.map((hl, idx) => {
            const isPreviewing = previewHighlight?.id === hl.id;
            const added = isAlreadyOnTimeline(hl);

            return (
              <div
                key={hl.id}
                className={`rounded-[4px] border p-2.5 flex flex-col gap-2 transition-colors ${
                  isPreviewing
                    ? 'bg-active border-accent'
                    : 'bg-base border-border-subtle hover:border-border-default'
                }`}
              >
                {/* Title + Score Badge */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-mono text-text-muted">
                        #{idx + 1}
                      </span>
                      <span
                        title={hl.title}
                        className="text-[12px] font-medium text-text-primary truncate"
                      >
                        {hl.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-text-secondary tabular-timecode">
                      <Clock size={10} className="text-text-muted shrink-0" />
                      <span>
                        {formatDuration(hl.start)} &rarr; {formatDuration(hl.end)}
                      </span>
                      <span className="text-text-muted">&middot;</span>
                      <span>{Number(hl.duration).toFixed(1)}s</span>
                    </div>
                  </div>

                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] border text-[11px] font-mono font-semibold tabular-timecode ${getScoreBadgeClasses(
                      hl.score
                    )}`}
                    title="Overall editorial highlight score (0-99)"
                  >
                    <Flame size={10} strokeWidth={2} />
                    {hl.score}
                  </span>
                </div>

                {/* Editorial Reason Tags */}
                {Array.isArray(hl.reasons) && hl.reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {hl.reasons.map((reason) => (
                      <span
                        key={reason}
                        className="px-1.5 py-0.5 rounded-[3px] bg-elevated border border-border-subtle text-[9px] font-mono text-text-secondary"
                      >
                        {reason}
                      </span>
                    ))}
                  </div>
                )}

                {/* 4-Signal Score Breakdown */}
                {hl.breakdown && (
                  <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 pt-0.5">
                    <BreakdownBar label="Hook" value={hl.breakdown.hook} />
                    <BreakdownBar label="Energy" value={hl.breakdown.energy} />
                    <BreakdownBar label="Pacing" value={hl.breakdown.pacing} />
                    <BreakdownBar
                      label="Complete"
                      value={hl.breakdown.completeness}
                    />
                  </div>
                )}

                {/* Transcript Snippet */}
                {hl.transcriptSnippet && (
                  <p className="text-[11px] leading-snug text-text-secondary line-clamp-2 bg-elevated/50 border border-border-subtle rounded-[3px] px-2 py-1">
                    &ldquo;{hl.transcriptSnippet}&rdquo;
                  </p>
                )}

                {/* Actions */}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Button
                    variant={isPreviewing ? 'toggleActive' : 'ghost'}
                    size="compact"
                    className="flex-1 justify-center"
                    onClick={() =>
                      setPreviewHighlight((curr) =>
                        curr?.id === hl.id ? null : hl
                      )
                    }
                  >
                    {isPreviewing ? (
                      <>
                        <Square size={11} fill="currentColor" />
                        Stop
                      </>
                    ) : (
                      <>
                        <Play size={11} strokeWidth={2} />
                        Preview
                      </>
                    )}
                  </Button>

                  <Button
                    variant={added ? 'secondary' : 'primary'}
                    size="compact"
                    className="flex-1 justify-center"
                    onClick={() =>
                      selectedAsset &&
                      onAddHighlight(selectedAsset, hl, { syncCaptions })
                    }
                  >
                    {added ? (
                      <>
                        <Check
                          size={12}
                          strokeWidth={2}
                          className="text-status-success"
                        />
                        Add Again
                      </>
                    ) : (
                      <>
                        <Plus size={12} strokeWidth={2} />
                        Add Clip
                      </>
                    )}
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}