import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clock,
  Film,
  Link2,
  Loader2,
  Scissors,
  Sparkles,
  Subtitles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  addClipFromAsset,
  registerAsset,
  trimClip,
  updateClipTitle,
} from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import {
  ALLOWED_EXTENSIONS,
  uploadVideoAsset,
  validateVideoFile,
} from '@/services/assetsApi';
import {
  cancelUrlImport,
  fetchImportStatus,
  resolveVideoUrl,
  startUrlImport,
} from '@/services/importsApi';
import { detectAssetHighlights } from '@/services/highlightsApi';
import { createProject, saveProject } from '@/services/projectsApi';
import { getTranscript } from '@/services/transcriptsApi';
import { formatDuration } from '@/utils/formatters';

export const STUDIO_RECIPES = [
  {
    id: 'long-video',
    name: 'Clip long video',
    tag: 'Popular',
    subtitle: 'Auto-find hooks & vertical highlights',
    aspectRatio: '9:16',
    clipLength: 'standard',
    enableClipping: true,
    enableCaptions: true,
    captionStyle: 'box',
  },
  {
    id: 'gaming',
    name: 'Clip gaming streams',
    tag: 'VODs',
    subtitle: 'High-energy moments from Twitch & Kick',
    aspectRatio: '9:16',
    clipLength: 'short',
    enableClipping: true,
    enableCaptions: true,
    captionStyle: 'outline',
  },
  {
    id: 'talking',
    name: 'Auto-edit talking videos',
    tag: 'Creator',
    subtitle: 'Clean cuts with tight conversational pacing',
    aspectRatio: '9:16',
    clipLength: 'standard',
    enableClipping: true,
    enableCaptions: true,
    captionStyle: 'minimal',
  },
  {
    id: 'captions',
    name: 'Add captions',
    tag: 'Fast',
    subtitle: 'Keep full video & sync Whisper subtitles',
    aspectRatio: '16:9',
    clipLength: 'long',
    enableClipping: false,
    enableCaptions: true,
    captionStyle: 'box',
  },
];

const LENGTH_PRESETS = [
  { id: 'short', label: '< 25s', target: 15, min: 6, max: 25 },
  { id: 'standard', label: '25s–45s', target: 25, min: 10, max: 45 },
  { id: 'long', label: '45s–75s', target: 45, min: 20, max: 75 },
];

const CAPTION_PRESETS = [
  {
    id: 'box',
    name: 'Classic Box',
    previewClass:
      'bg-black/85 text-white px-2.5 py-1 rounded-md font-extrabold tracking-tight uppercase text-[11px] border border-white/10',
    sample: 'TO GET STARTED',
  },
  {
    id: 'outline',
    name: 'Bold Outline',
    previewClass:
      'text-[#facc15] font-black uppercase tracking-tight text-[12px] [text-shadow:0_2px_0_#000,0_-1px_0_#000,2px_0_0_#000,-2px_0_0_#000]',
    sample: 'TO GET STARTED',
  },
  {
    id: 'minimal',
    name: 'Clean Minimal',
    previewClass:
      'bg-black/55 backdrop-blur-xs text-white/95 px-2.5 py-0.5 rounded-full font-medium text-[11px]',
    sample: 'To get started',
  },
];

const LANGUAGES = [
  { value: '', label: 'Auto' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
];

function formatClock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function Toggle({ checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 ${
        checked
          ? 'bg-white border-white'
          : 'bg-[#1e1e24] border-white/15 hover:border-white/25'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-4.5 bg-[#09090b]' : 'translate-x-0.5 bg-[#a1a1aa]'
        }`}
      />
    </button>
  );
}

export function CreateStudioView({
  initialRecipeId = 'long-video',
  initialUrl = '',
  initialFile = null,
  onBack,
  onComplete,
}) {
  const defaultRecipe =
    STUDIO_RECIPES.find((r) => r.id === initialRecipeId) || STUDIO_RECIPES[0];

  const fileInputRef = useRef(null);
  const [recipeId, setRecipeId] = useState(defaultRecipe.id);
  const [aspectRatio, setAspectRatio] = useState(defaultRecipe.aspectRatio);
  const [enableClipping, setEnableClipping] = useState(
    defaultRecipe.enableClipping
  );
  const [clipLength, setClipLength] = useState(defaultRecipe.clipLength);
  const [maxHighlights, setMaxHighlights] = useState(5);
  const [enableCaptions, setEnableCaptions] = useState(
    defaultRecipe.enableCaptions
  );
  const [captionStyle, setCaptionStyle] = useState(defaultRecipe.captionStyle);
  const [language, setLanguage] = useState('');
  const [quality, setQuality] = useState('1080p');

  // Media source state (either local File or resolved remote URL)
  const [sourceMode, setSourceMode] = useState(initialFile ? 'file' : 'url');
  const [localFile, setLocalFile] = useState(initialFile);
  const [localPreviewUrl, setLocalPreviewUrl] = useState(null);
  const [localDuration, setLocalDuration] = useState(0);

  const [urlInput, setUrlInput] = useState(initialUrl);
  const [resolvedMedia, setResolvedMedia] = useState(null);
  const [isResolving, setIsResolving] = useState(false);

  // Source range trim (in seconds)
  const [rangeStart, setRangeStart] = useState(0);
  const [rangeEnd, setRangeEnd] = useState(0);

  // Processing state
  const [isCreating, setIsCreating] = useState(false);
  const [stageText, setStageText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [activeImportId, setActiveImportId] = useState(null);
  const [error, setError] = useState(null);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);

  // Manage local object URL for preview
  useEffect(() => {
    if (!localFile) {
      setLocalPreviewUrl(null);
      setLocalDuration(0);
      return undefined;
    }
    const objUrl = URL.createObjectURL(localFile);
    setLocalPreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [localFile]);

  // Auto-resolve if opened from Home command bar with a URL
  useEffect(() => {
    if (initialUrl && !initialFile) {
      handleResolveUrl(initialUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalSourceDuration =
    sourceMode === 'file'
      ? localDuration
      : Number(resolvedMedia?.duration || 0);

  useEffect(() => {
    if (totalSourceDuration > 0) {
      setRangeStart(0);
      setRangeEnd(totalSourceDuration);
    }
  }, [totalSourceDuration]);

  const applyRecipe = (nextId) => {
    const rec = STUDIO_RECIPES.find((r) => r.id === nextId);
    setRecipeId(nextId);
    if (!rec) return;
    setAspectRatio(rec.aspectRatio);
    setEnableClipping(rec.enableClipping);
    setClipLength(rec.clipLength);
    setEnableCaptions(rec.enableCaptions);
    setCaptionStyle(rec.captionStyle);
  };

  const handleFilePick = (file) => {
    if (!file) return;
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError(null);
    setResolvedMedia(null);
    setSourceMode('file');
    setLocalFile(file);
  };

  const handleResolveUrl = async (targetUrl = urlInput) => {
    const clean = String(targetUrl || '').trim();
    if (!clean) {
      setError('Paste a YouTube, Twitch, Kick, or video URL first.');
      return;
    }
    setIsResolving(true);
    setError(null);
    try {
      const media = await resolveVideoUrl(clean);
      setLocalFile(null);
      setSourceMode('url');
      setResolvedMedia(media);
      setQuality(media.qualities?.[0] || '1080p');
      if (Number(media.duration || 0) > 600) {
        setRangeStart(0);
        setRangeEnd(Math.min(180, Number(media.duration)));
      }
    } catch (err) {
      setResolvedMedia(null);
      setError(err.message || 'Could not resolve video link.');
    } finally {
      setIsResolving(false);
    }
  };

  const hasSource = Boolean(localFile || resolvedMedia);
  const displayTitle = localFile
    ? localFile.name.replace(/\.[^.]+$/, '')
    : resolvedMedia?.title || 'New Project';

  const rangeDuration = Math.max(0, rangeEnd - rangeStart);
  const isCustomRange =
    totalSourceDuration > 1 &&
    (rangeStart > 0.5 || rangeEnd < totalSourceDuration - 0.5);

  const selectedCaptionPreset = useMemo(
    () =>
      CAPTION_PRESETS.find((p) => p.id === captionStyle) || CAPTION_PRESETS[0],
    [captionStyle]
  );

  const handleRequestBack = () => {
    if (isCreating) {
      setShowLeaveConfirm(true);
    } else {
      onBack();
    }
  };

  const handleConfirmLeave = async () => {
    if (activeImportId) {
      await cancelUrlImport(activeImportId).catch(() => {});
    }
    setShowLeaveConfirm(false);
    onBack();
  };

  const handleCreate = async () => {
    if (!hasSource || isCreating) return;
    setIsCreating(true);
    setError(null);
    setProgressPct(5);
    setStageText('Creating project workspace...');

    try {
      const created = await createProject({
        title: displayTitle.slice(0, 120),
      });

      let asset = null;

      if (sourceMode === 'file' && localFile) {
        setStageText(`Uploading ${localFile.name}...`);
        asset = await uploadVideoAsset(localFile, {
          projectId: created.id,
          onProgress: (pct) => {
            setProgressPct(Math.min(60, Math.max(8, Math.round(pct * 0.6))));
          },
        });
      } else if (resolvedMedia) {
        setStageText('Starting background stream import...');
        const importJob = await startUrlImport({
          projectId: created.id,
          url: resolvedMedia.url,
          platform: resolvedMedia.platform,
          title: resolvedMedia.title,
          quality,
          startTime: isCustomRange ? Math.floor(rangeStart) : null,
          endTime: isCustomRange ? Math.ceil(rangeEnd) : null,
        });
        setActiveImportId(importJob.id);

        // Poll until completed or failed
        let latest = importJob;
        while (
          latest.status === 'queued' ||
          latest.status === 'downloading' ||
          latest.status === 'processing'
        ) {
          await new Promise((r) => setTimeout(r, 700));
          latest = await fetchImportStatus(importJob.id);
          const scaled = Math.min(
            65,
            Math.max(10, Math.round(10 + (latest.progress || 0) * 0.55))
          );
          setProgressPct(scaled);
          setStageText(
            latest.status === 'processing'
              ? 'Remuxing & probing MP4...'
              : `Downloading media (${latest.progress || 0}%)...`
          );
        }

        setActiveImportId(null);
        if (latest.status !== 'completed' || !latest.asset) {
          throw new Error(latest.error || 'Video URL import failed.');
        }
        asset = latest.asset;
      }

      if (!asset) {
        throw new Error('Source media could not be prepared.');
      }

      let doc = registerAsset(
        {
          ...created,
          settings: {
            ...(created.settings || {}),
            aspectRatio,
            captionStyle,
          },
          captions: Array.isArray(created.captions) ? created.captions : [],
        },
        asset
      );

      let initialPanel = 'media';

      if (enableClipping && asset.hasAudio !== false) {
        setStageText('Analyzing transcript & scoring AI highlights...');
        setProgressPct(78);

        const lenPreset =
          LENGTH_PRESETS.find((l) => l.id === clipLength) || LENGTH_PRESETS[1];

        try {
          const { result: hlResult } = await detectAssetHighlights(
            asset.assetId,
            {
              targetDuration: lenPreset.target,
              minDuration: lenPreset.min,
              maxDuration: lenPreset.max,
              maxHighlights,
              force: false,
            }
          );

          const highlights = Array.isArray(hlResult?.highlights)
            ? hlResult.highlights
            : [];

          if (highlights.length > 0) {
            initialPanel = 'ai';
            const top = highlights[0];
            doc = addClipFromAsset(doc, asset);
            const added = doc.clips[doc.clips.length - 1];
            if (added) {
              doc = trimClip(doc, added.id, {
                sourceStart: Number(top.start) || 0,
                sourceEnd: Number(top.end) || asset.duration,
              });
              doc = updateClipTitle(doc, added.id, top.title || asset.name);
              doc = {
                ...doc,
                clips: doc.clips.map((c) =>
                  c.id === added.id ? { ...c, origin: 'ai' } : c
                ),
              };
            }

            if (enableCaptions) {
              const tx = await getTranscript(asset.assetId).catch(() => null);
              const segs = Array.isArray(tx?.segments) ? tx.segments : [];
              const finalClip = doc.clips[0];
              if (finalClip && segs.length > 0) {
                const cStart = Number(finalClip.sourceStart ?? 0);
                const cEnd = Number(finalClip.sourceEnd ?? asset.duration);
                const mapped = [];
                let i = 1;
                for (const seg of segs) {
                  const sStart = Number(seg.start ?? 0);
                  const sEnd = Number(seg.end ?? 0);
                  if (sEnd <= cStart || sStart >= cEnd) continue;
                  const oStart = Math.max(sStart, cStart);
                  const oEnd = Math.min(sEnd, cEnd);
                  if (oEnd - oStart < 0.08) continue;
                  const text = String(seg.text || '').trim();
                  if (!text) continue;
                  mapped.push({
                    id: `cap_${Date.now().toString(36)}_${i++}`,
                    clipId: finalClip.id,
                    assetId: asset.assetId,
                    start: Math.round((oStart - cStart) * 1000) / 1000,
                    end: Math.round((oEnd - cStart) * 1000) / 1000,
                    text,
                  });
                }
                doc = { ...doc, captions: mapped };
              }
            }
          } else {
            doc = addClipFromAsset(doc, asset);
          }
        } catch {
          // If AI service is offline, still open editor with full clip cleanly
          doc = addClipFromAsset(doc, asset);
        }
      } else {
        doc = addClipFromAsset(doc, asset);
        if (sourceMode === 'file' && isCustomRange && doc.clips[0]) {
          doc = trimClip(doc, doc.clips[0].id, {
            sourceStart: rangeStart,
            sourceEnd: rangeEnd,
          });
        }
        if (enableCaptions) initialPanel = 'captions';
      }

      setStageText('Saving project...');
      setProgressPct(95);
      await saveProject(created.id, doc);
      setProgressPct(100);
      onComplete(created.id, { initialPanel });
    } catch (err) {
      setError(err.message || 'Could not create project.');
      setIsCreating(false);
      setStageText('');
      setProgressPct(0);
    }
  };

  const previewFrameClass =
    aspectRatio === '9:16'
      ? 'w-[220px] aspect-[9/16]'
      : aspectRatio === '1:1'
        ? 'w-[300px] aspect-square'
        : 'w-full max-w-[380px] aspect-video';

  const twitchEmbedSrc =
    resolvedMedia?.previewType === 'twitch' && resolvedMedia.embedUrl
      ? `${resolvedMedia.embedUrl}&parent=${encodeURIComponent(window.location.hostname || 'localhost')}`
      : null;

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-text-primary flex flex-col">
      {/* Top Bar */}
      <header className="h-14 px-5 shrink-0 border-b border-border-subtle bg-canvas flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleRequestBack}
            className="h-8 w-8 rounded-lg bg-base border border-border-subtle hover:border-border-strong flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            title="Back to Home"
          >
            <ArrowLeft size={15} strokeWidth={1.75} />
          </button>
          <span className="font-display text-[14px] font-semibold tracking-tight text-text-primary truncate">
            {hasSource ? displayTitle : 'Configure new project'}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-text-muted">
          <span>{aspectRatio}</span>
          <span>&middot;</span>
          <span>{enableClipping ? 'AI Highlights' : 'Full Video'}</span>
          {enableCaptions && (
            <>
              <span>&middot;</span>
              <span>Captions</span>
            </>
          )}
        </div>
      </header>

      {/* Main 2-Column Studio Body */}
      <div className="flex-1 min-h-0 flex justify-center overflow-hidden">
        <div className="w-full max-w-[1160px] flex min-h-0 gap-8 px-6 py-6">
          {/* Left Column: Scrollable Settings Cards */}
          <div className="flex-1 min-w-0 overflow-y-auto pr-2 flex flex-col gap-4 pb-10">
            {/* 1. Source Media & Range Card */}
            <section className="rounded-2xl bg-base border border-border-subtle p-5 flex flex-col gap-4">
              <input
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_EXTENSIONS.join(',')}
                onChange={(e) => handleFilePick(e.target.files?.[0])}
                className="hidden"
              />

              {!hasSource ? (
                <div className="flex flex-col items-center text-center gap-3 py-4">
                  <span className="text-[13px] font-medium text-text-secondary">
                    Drop a video or paste a link
                  </span>

                  <div className="w-full max-w-[440px] flex items-center gap-2 bg-canvas border border-border-default rounded-xl p-1.5 pl-3 focus-within:border-border-strong transition-colors">
                    <Link2 size={14} className="text-text-muted shrink-0" />
                    <input
                      type="url"
                      value={urlInput}
                      disabled={isResolving}
                      onChange={(e) => setUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleResolveUrl();
                        }
                      }}
                      placeholder="Paste a YouTube, Twitch, or Kick link"
                      className="flex-1 bg-transparent text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none"
                    />
                    <Button
                      variant="secondary"
                      size="compact"
                      disabled={isResolving || !urlInput.trim()}
                      onClick={() => handleResolveUrl()}
                    >
                      {isResolving ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        'Load'
                      )}
                    </Button>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="secondary"
                      size="compact"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} strokeWidth={1.75} />
                      Upload file
                    </Button>
                    <span className="text-[11px] font-mono text-text-muted">
                      MP4, MOV, WebM, MKV &middot; up to 500 MB
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  {/* Loaded Source Header */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-elevated border border-border-default flex items-center justify-center shrink-0">
                        <Film size={14} className="text-text-primary" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-text-primary truncate">
                          {displayTitle}
                        </div>
                        <div className="text-[11px] font-mono text-text-muted flex items-center gap-1.5">
                          <span className="uppercase">
                            {sourceMode === 'file'
                              ? 'Local file'
                              : resolvedMedia?.platform}
                          </span>
                          {totalSourceDuration > 0 && (
                            <>
                              <span>&middot;</span>
                              <span className="tabular-timecode">
                                {formatDuration(totalSourceDuration)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCreating}
                      onClick={() => {
                        setLocalFile(null);
                        setResolvedMedia(null);
                        setUrlInput('');
                        setError(null);
                      }}
                      className="text-text-muted hover:text-text-primary p-1.5 rounded-lg hover:bg-interactive transition-colors disabled:opacity-40 cursor-pointer"
                      title="Remove source"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {/* Adjust Range Controls */}
                  {totalSourceDuration > 1 && (
                    <div className="flex flex-col gap-2 pt-3 border-t border-border-subtle">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-text-primary flex items-center gap-1.5">
                          <Scissors size={13} className="text-text-secondary" />
                          Adjust range
                        </span>
                        <span className="tabular-timecode text-[11px] text-text-secondary">
                          {formatClock(rangeStart)} &rarr; {formatClock(rangeEnd)}{' '}
                          <span className="text-text-muted">
                            ({formatClock(rangeDuration)})
                          </span>
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] font-mono uppercase text-text-muted">
                            Start
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(1, totalSourceDuration - 1)}
                            step={1}
                            value={rangeStart}
                            disabled={isCreating}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              setRangeStart(Math.min(next, rangeEnd - 1));
                            }}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[10px] font-mono uppercase text-text-muted">
                            End
                          </span>
                          <input
                            type="range"
                            min={1}
                            max={Math.max(1, totalSourceDuration)}
                            step={1}
                            value={rangeEnd}
                            disabled={isCreating}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              setRangeEnd(Math.max(next, rangeStart + 1));
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Speech Language & Stream Quality Row */}
                  <div className="flex items-center flex-wrap gap-4 pt-2 border-t border-border-subtle text-[12px]">
                    <label className="flex items-center gap-2 text-text-secondary">
                      <span>Speech language:</span>
                      <select
                        value={language}
                        disabled={isCreating}
                        onChange={(e) => setLanguage(e.target.value)}
                        className="bg-elevated border border-border-default rounded-lg px-2 py-1 text-[12px] text-text-primary"
                      >
                        {LANGUAGES.map((l) => (
                          <option key={l.value || 'auto'} value={l.value}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    {sourceMode === 'url' && resolvedMedia?.qualities && (
                      <label className="flex items-center gap-2 text-text-secondary">
                        <span>Quality:</span>
                        <select
                          value={quality}
                          disabled={isCreating}
                          onChange={(e) => setQuality(e.target.value)}
                          className="bg-elevated border border-border-default rounded-lg px-2 py-1 text-[12px] text-text-primary"
                        >
                          {resolvedMedia.qualities.map((q) => (
                            <option key={q} value={q}>
                              {q}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* 2. Recipe Selector Bar */}
            {/*<section className="rounded-2xl bg-base border border-border-subtle px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="text-[12px] text-text-secondary">Recipe</span>
                <select
                  value={recipeId}
                  disabled={isCreating}
                  onChange={(e) => applyRecipe(e.target.value)}
                  className="bg-elevated border border-border-default rounded-xl px-3 py-1.5 text-[13px] font-medium text-text-primary"
                >
                  {STUDIO_RECIPES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <span className="text-[11px] text-text-muted hidden sm:inline">
                {STUDIO_RECIPES.find((r) => r.id === recipeId)?.subtitle}
              </span>
            </section>

            <span className="text-[11px] font-medium text-text-muted px-1 pt-1">
              Recipe settings
            </span>*/}

            {/* 3. Clipping Card */}
            <section className="rounded-2xl bg-base border border-border-subtle p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Sparkles size={15} className="text-text-primary" />
                  <div>
                    <div className="text-[13px] font-semibold text-text-primary">
                      AI Clipping
                    </div>
                    <div className="text-[11px] text-text-muted">
                      Score hooks, vocal energy &amp; pacing locally with Faster-Whisper
                    </div>
                  </div>
                </div>
                <Toggle
                  checked={enableClipping}
                  disabled={isCreating}
                  onChange={setEnableClipping}
                />
              </div>

              {enableClipping && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-border-subtle">
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] text-text-secondary">
                      Clip length
                    </span>
                    <div className="flex items-center gap-1.5">
                      {LENGTH_PRESETS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isCreating}
                          onClick={() => setClipLength(opt.id)}
                          className={`flex-1 h-8 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
                            clipLength === opt.id
                              ? 'bg-white text-[#09090b] border-white'
                              : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] text-text-secondary">
                      Max highlight clips
                    </span>
                    <div className="flex items-center gap-1.5">
                      {[3, 5, 8].map((count) => (
                        <button
                          key={count}
                          type="button"
                          disabled={isCreating}
                          onClick={() => setMaxHighlights(count)}
                          className={`flex-1 h-8 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
                            maxHighlights === count
                              ? 'bg-white text-[#09090b] border-white'
                              : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
                          }`}
                        >
                          Top {count}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* 4. Editing — Visual Caption Presets Card */}
            <section className="rounded-2xl bg-base border border-border-subtle p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Subtitles size={15} className="text-text-primary" />
                  <div>
                    <div className="text-[13px] font-semibold text-text-primary">
                      Captions
                    </div>
                    <div className="text-[11px] text-text-muted">
                      Choose burn-in subtitle style synced to track C1
                    </div>
                  </div>
                </div>
                <Toggle
                  checked={enableCaptions}
                  disabled={isCreating}
                  onChange={setEnableCaptions}
                />
              </div>

              {enableCaptions && (
                <div className="grid grid-cols-3 gap-3 pt-2">
                  {CAPTION_PRESETS.map((preset) => {
                    const selected = captionStyle === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={isCreating}
                        onClick={() => setCaptionStyle(preset.id)}
                        className={`rounded-xl border p-3 flex flex-col items-center gap-2.5 transition-all cursor-pointer ${
                          selected
                            ? 'bg-elevated border-white ring-1 ring-white/20'
                            : 'bg-canvas border-border-subtle hover:border-border-strong'
                        }`}
                      >
                        <div className="h-16 w-full rounded-lg bg-[#141418] border border-white/[0.05] flex items-center justify-center px-2 relative overflow-hidden">
                          {selected && (
                            <span className="absolute top-1.5 right-1.5 h-4 w-4 rounded-full bg-white text-[#09090b] flex items-center justify-center">
                              <Check size={10} strokeWidth={3} />
                            </span>
                          )}
                          <span className={preset.previewClass}>
                            {preset.sample}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-text-primary">
                          {preset.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 5. Audio Info Card */}
            <section className="rounded-2xl bg-base border border-border-subtle px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Volume2 size={15} className="text-text-secondary" />
                <div>
                  <div className="text-[13px] font-medium text-text-primary">
                    Per-clip audio mixer &amp; MP4 export
                  </div>
                  <div className="text-[11px] text-text-muted">
                    Fine-tune clip gain, mute segments, and burn captions inside the editor
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono text-text-secondary px-2 py-0.5 rounded-md bg-elevated border border-border-subtle">
                Included
              </span>
            </section>

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-3 text-[12px] text-red-200 flex items-start gap-2.5"
              >
                <AlertCircle size={15} className="text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Right Column: Sticky Live Preview + Primary Create CTA */}
          <aside className="w-[380px] shrink-0 flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-text-secondary">
                  Preview
                </span>
                <div className="inline-flex items-center rounded-lg bg-base border border-border-subtle p-0.5">
                  {['9:16', '16:9', '1:1'].map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      disabled={isCreating}
                      onClick={() => setAspectRatio(ratio)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer ${
                        aspectRatio === ratio
                          ? 'bg-white text-[#09090b] font-semibold'
                          : 'text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>

              {/* Preview Stage */}
              <div className="rounded-2xl bg-base border border-border-subtle p-5 flex items-center justify-center min-h-[410px]">
                <div
                  className={`${previewFrameClass} rounded-xl bg-[#050507] border border-white/10 overflow-hidden relative flex items-center justify-center shadow-2xl transition-all duration-200`}
                >
                  {sourceMode === 'file' && localPreviewUrl ? (
                    <video
                      src={localPreviewUrl}
                      muted
                      loop
                      autoPlay
                      playsInline
                      onLoadedMetadata={(e) =>
                        setLocalDuration(e.currentTarget.duration || 0)
                      }
                      className="w-full h-full object-cover"
                    />
                  ) : resolvedMedia?.previewType === 'youtube' &&
                    resolvedMedia.embedUrl ? (
                    <iframe
                      src={resolvedMedia.embedUrl}
                      title={resolvedMedia.title}
                      className="w-full h-full border-0"
                    />
                  ) : twitchEmbedSrc ? (
                    <iframe
                      src={twitchEmbedSrc}
                      title={resolvedMedia.title}
                      className="w-full h-full border-0"
                    />
                  ) : resolvedMedia?.previewType === 'direct' &&
                    resolvedMedia.directVideoUrl ? (
                    <video
                      src={resolvedMedia.directVideoUrl}
                      poster={resolvedMedia.thumbnail || undefined}
                      controls
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : resolvedMedia?.thumbnail ? (
                    <img
                      src={resolvedMedia.thumbnail}
                      alt={resolvedMedia.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-center px-6">
                      <Film size={22} className="text-text-muted" />
                      <span className="text-[12px] text-text-secondary">
                        {aspectRatio} frame preview
                      </span>
                      <span className="text-[11px] text-text-muted">
                        Upload a file or load a URL to preview framing &amp; captions
                      </span>
                    </div>
                  )}

                  {/* Live Caption Style Preview */}
                  {enableCaptions && (
                    <div className="pointer-events-none absolute inset-x-3 bottom-6 flex justify-center">
                      <span className={selectedCaptionPreset.previewClass}>
                        {selectedCaptionPreset.sample}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Summary & Primary CTA */}
            <div className="rounded-2xl bg-base border border-border-subtle p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-text-secondary flex items-center gap-1.5">
                  <Clock size={13} className="text-text-muted" />
                  {hasSource && totalSourceDuration > 0
                    ? `Selected: ${formatClock(rangeDuration || totalSourceDuration)}`
                    : 'Ready to configure'}
                </span>
                <span className="text-[11px] font-mono text-text-muted">
                  Studio Engine
                </span>
              </div>

              {isCreating && (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-text-primary flex items-center gap-1.5 truncate">
                      <Loader2 size={12} className="animate-spin shrink-0" />
                      <span className="truncate">{stageText}</span>
                    </span>
                    <span className="tabular-timecode text-text-secondary">
                      {progressPct}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-elevated rounded-full overflow-hidden">
                    <div
                      className="h-full bg-white transition-all duration-200"
                      style={{ width: `${Math.max(4, progressPct)}%` }}
                    />
                  </div>
                </div>
              )}

              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={!hasSource || isCreating}
                onClick={handleCreate}
              >
                {isCreating ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    Processing...
                  </>
                ) : (
                  'Create'
                )}
              </Button>
            </div>
          </aside>
        </div>
      </div>

      {/* Leave Confirmation Modal (matches 01:12 in reference) */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[380px] rounded-2xl bg-elevated border border-border-default p-5 flex flex-col gap-4 shadow-[var(--shadow-overlay)]">
            <div className="flex flex-col gap-1.5 text-center">
              <h3 className="font-display text-[16px] font-semibold text-text-primary">
                Leave this page?
              </h3>
              <p className="text-[13px] text-text-secondary leading-relaxed">
                Your video is still being processed. Leaving now will cancel the active import.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="secondary" onClick={handleConfirmLeave}>
                Leave
              </Button>
              <Button
                variant="primary"
                onClick={() => setShowLeaveConfirm(false)}
              >
                Stay
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}