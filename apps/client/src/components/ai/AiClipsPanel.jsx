import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Expand,
  Flame,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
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

const CLEAN_CLIP_OPTIONS = { syncCaptions: false, autoFacecam: false };

function BreakdownBar({ label, value }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-text-muted font-medium">{label}</span>
        <span className="tabular-nums text-text-secondary">{clamped}</span>
      </div>
      <div className="h-1 w-full bg-interactive rounded-full overflow-hidden">
        <div
          className="h-full bg-white/80 rounded-full"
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
  onReviewHighlight,
  onAddHighlight,
  onAddAllHighlights,
}) {
  const audioAssets = assets.filter((a) => a.hasAudio !== false);
  const [selectedAssetId, setSelectedAssetId] = useState(
    () => activeAssetId || audioAssets[0]?.assetId || assets[0]?.assetId || ''
  );

  const [lengthPreset, setLengthPreset] = useState('standard');
  const [maxHighlights, setMaxHighlights] = useState(5);

  const [result, setResult] = useState(null);
  const [isLoadingCache, setIsLoadingCache] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    if (selectedAssetId && assets.some((a) => a.assetId === selectedAssetId)) {
      return;
    }
    const fallback =
      (activeAssetId &&
        assets.find((a) => a.assetId === activeAssetId)?.assetId) ||
      audioAssets[0]?.assetId ||
      assets[0]?.assetId ||
      '';
    setSelectedAssetId(fallback);
  }, [assets, activeAssetId, selectedAssetId, audioAssets]);

  const selectedAsset =
    assets.find((a) => a.assetId === selectedAssetId) || null;

  useEffect(() => {
    if (!selectedAssetId) {
      setResult(null);
      return undefined;
    }

    let active = true;
    setIsLoadingCache(true);
    setError(null);
    setStatusMessage('');

    getHighlights(selectedAssetId)
      .then((cached) => {
        if (active) setResult(cached);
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

  const handleDetect = async ({ force = false } = {}) => {
    if (!selectedAsset) {
      setError('Import a video into Media first.');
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
    setStatusMessage(
      force
        ? 'Finding fresh highlight moments & audio spikes...'
        : 'Analyzing transcript & vocal energy...'
    );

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
          ? `${count} clip${count === 1 ? '' : 's'} scored${cached ? ' (cached)' : ' (fresh)'}`
          : 'No spoken highlight windows detected.'
      );
    } catch (err) {
      setError(
        err.message ||
          'Highlight detection failed. Confirm `npm run dev:ai` is running.'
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
    <div className="h-full flex flex-col lg:flex-row min-h-0">
      {/* Left Controls Column */}
      <div className="p-4 border-b lg:border-b-0 lg:border-r border-border-subtle lg:w-[300px] shrink-0 flex flex-col gap-3 bg-[#0e0e12] overflow-y-auto">
        <label className="flex flex-col gap-1">
          <span className="font-display text-[11px] font-semibold text-text-secondary">
            Source video
          </span>
          <select
            value={selectedAssetId}
            disabled={isAnalyzing || assets.length === 0}
            onChange={(e) => setSelectedAssetId(e.target.value)}
            className="h-8.5 px-2.5 rounded-lg bg-elevated border border-border-default text-[12px] text-text-primary disabled:opacity-50 truncate"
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

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-display text-[11px] font-semibold text-text-secondary">
              Length
            </span>
            <select
              value={lengthPreset}
              disabled={isAnalyzing}
              onChange={(e) => setLengthPreset(e.target.value)}
              className="h-8.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {LENGTH_PRESETS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-display text-[11px] font-semibold text-text-secondary">
              Clips
            </span>
            <select
              value={maxHighlights}
              disabled={isAnalyzing}
              onChange={(e) => setMaxHighlights(Number(e.target.value))}
              className="h-8.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {MAX_CLIP_OPTIONS.map((count) => (
                <option key={count} value={count}>
                  Top {count}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center gap-1.5 pt-1">
          <Button
            variant="primary"
            size="standard"
            className="flex-1 justify-center"
            disabled={isAnalyzing || !selectedAsset}
            onClick={() => handleDetect({ force: highlights.length > 0 })}
          >
            {isAnalyzing ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} strokeWidth={1.8} />
            )}
            {isAnalyzing
              ? 'Scoring...'
              : highlights.length > 0
                ? 'Re-Analyze (Fresh)'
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

        {highlights.length > 0 && selectedAsset && (
          <Button
            variant="secondary"
            size="compact"
            disabled={isAnalyzing}
            className="w-full justify-center"
            onClick={() =>
              onAddAllHighlights?.(selectedAsset, highlights, CLEAN_CLIP_OPTIONS)
            }
          >
            <Layers size={12} />
            Add All ({highlights.length}) to Timeline
          </Button>
        )}

        {!isAnalyzing && statusMessage && !error && (
          <div className="text-[11px] text-text-muted leading-snug">
            {statusMessage}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg bg-red-500/10 border border-red-500/30 p-2.5 text-[11px] text-red-200 flex items-start gap-1.5"
          >
            <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
            <span className="leading-snug break-words">{error}</span>
          </div>
        )}
      </div>

      {/* Right Scored Highlight Cards Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4">
        {isLoadingCache ? (
          <div className="h-full flex items-center justify-center gap-2 text-[12px] text-text-muted">
            <Loader2 size={15} className="animate-spin" />
            Loading highlights...
          </div>
        ) : highlights.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-2.5">
            <div className="h-11 w-11 rounded-2xl bg-elevated border border-border-subtle flex items-center justify-center text-text-muted">
              <Sparkles size={18} />
            </div>
            <p className="text-[13px] font-semibold text-text-primary">
              No AI clips scored yet
            </p>
            <p className="text-[12px] text-text-secondary max-w-[300px]">
              Click Detect Highlights to score the strongest hooks, reactions, and energy spikes.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {highlights.map((hl, idx) => {
              const added = isAlreadyOnTimeline(hl);
              return (
                <div
                  key={hl.id}
                  className="rounded-xl bg-elevated border border-border-subtle hover:border-border-strong p-3.5 flex flex-col gap-3 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-text-muted tabular-nums">
                          #{idx + 1}
                        </span>
                        <span
                          title={hl.title}
                          className="text-[13px] font-semibold text-text-primary truncate"
                        >
                          {hl.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-text-secondary tabular-nums">
                        <Clock size={11} className="text-text-muted shrink-0" />
                        <span>
                          {formatDuration(hl.start)} &rarr; {formatDuration(hl.end)}
                        </span>
                        <span className="text-text-muted">&middot;</span>
                        <span>{Number(hl.duration).toFixed(1)}s</span>
                      </div>
                    </div>

                    <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.08] border border-white/10 text-[11px] font-semibold text-white tabular-nums">
                      <Flame size={11} className="text-amber-400" />
                      {hl.score}
                    </span>
                  </div>

                  {Array.isArray(hl.reasons) && hl.reasons.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {hl.reasons.map((reason, rIdx) => (
                        <span
                          key={`${hl.id}_r_${rIdx}`}
                          className="px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/10 text-[10px] text-text-secondary"
                        >
                          {reason}
                        </span>
                      ))}
                    </div>
                  )}

                  {hl.breakdown && (
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                      <BreakdownBar label="Hook" value={hl.breakdown.hook} />
                      <BreakdownBar label="Energy" value={hl.breakdown.energy} />
                      <BreakdownBar label="Pacing" value={hl.breakdown.pacing} />
                      <BreakdownBar
                        label="Complete"
                        value={hl.breakdown.completeness}
                      />
                    </div>
                  )}

                  {hl.transcriptSnippet && (
                    <p className="text-[11px] leading-relaxed text-text-secondary line-clamp-3">
                      &ldquo;{hl.transcriptSnippet}&rdquo;
                    </p>
                  )}

                  <div className="flex items-center gap-2 pt-1 mt-auto">
                    <Button
                      variant="secondary"
                      size="compact"
                      className="flex-1 justify-center"
                      onClick={() =>
                        selectedAsset &&
                        onReviewHighlight?.(selectedAsset, hl, CLEAN_CLIP_OPTIONS)
                      }
                    >
                      <Expand size={11} />
                      Review
                    </Button>

                    <Button
                      variant={added ? 'secondary' : 'primary'}
                      size="compact"
                      className="flex-1 justify-center"
                      onClick={() =>
                        selectedAsset &&
                        onAddHighlight?.(selectedAsset, hl, CLEAN_CLIP_OPTIONS)
                      }
                    >
                      {added ? (
                        <>
                          <Check size={12} className="text-status-success" />
                          Added
                        </>
                      ) : (
                        <>
                          <Plus size={12} />
                          Add Clip
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}