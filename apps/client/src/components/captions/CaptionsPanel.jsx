import { useState } from 'react';
import {
  AlertCircle,
  Captions,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { transcribeAsset } from '@/services/transcriptsApi';
import {
  downloadSrtFile,
  mapTranscriptsToTimeline,
} from '@/utils/captions';
import {
  chunkCaptionsByMaxWords,
  getCaptionWords,
} from '@/utils/captionStyles';
import { formatDuration } from '@/utils/formatters';

const MODEL_OPTIONS = [
  { value: 'tiny', label: 'Tiny (Fast)' },
  { value: 'base', label: 'Base (Balanced)' },
  { value: 'small', label: 'Small (Accurate)' },
];

const LANGUAGE_OPTIONS = [
  { value: '', label: 'Auto' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
];

const CHUNK_OPTIONS = [
  { value: 3, label: '3 words (Fast)' },
  { value: 4, label: '4 words (Shorts)' },
  { value: 6, label: '6 words (Medium)' },
  { value: 0, label: 'Full line' },
];

export function CaptionsPanel({
  project,
  timelineTime,
  selectedCaptionId,
  showCaptions,
  onToggleShowCaptions,
  onSelectCaption,
  onSeek,
  onReplaceCaptions,
  onUpdateCaption,
  onAddCaption,
  onDeleteCaption,
}) {
  const [modelSize, setModelSize] = useState('base');
  const [language, setLanguage] = useState('');
  const [wordsPerCaption, setWordsPerCaption] = useState(4);
  const [showSettings, setShowSettings] = useState(false);
  const [expandedWordsId, setExpandedWordsId] = useState(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const captions = Array.isArray(project.captions) ? project.captions : [];
  const clips = Array.isArray(project.clips) ? project.clips : [];

  const activeLangLabel =
    LANGUAGE_OPTIONS.find((l) => l.value === language)?.label || 'Auto';

  const handleGenerate = async ({ force = false } = {}) => {
    if (clips.length === 0) {
      setError(
        'Add at least one clip to the timeline before generating captions.'
      );
      return;
    }

    const uniqueAssetIds = [
      ...new Set(clips.map((c) => c.assetId).filter(Boolean)),
    ];
    const audioAssetIds = uniqueAssetIds.filter(
      (id) => project.assets?.[id]?.hasAudio !== false
    );

    if (audioAssetIds.length === 0) {
      setError('None of the clips on the timeline have an audio track.');
      return;
    }

    setIsTranscribing(true);
    setError(null);

    try {
      const transcriptsByAssetId = {};
      let totalRawSegments = 0;

      for (let i = 0; i < audioAssetIds.length; i += 1) {
        const assetId = audioAssetIds[i];
        const assetName = project.assets?.[assetId]?.name || assetId;
        setStatusMessage(
          `Transcribing ${i + 1}/${audioAssetIds.length}: ${assetName}...`
        );

        const { transcript } = await transcribeAsset(assetId, {
          language: language || null,
          modelSize,
          force,
        });
        transcriptsByAssetId[assetId] = transcript;
        totalRawSegments += Array.isArray(transcript?.segments)
          ? transcript.segments.length
          : 0;
      }

      const mapped = mapTranscriptsToTimeline(
        clips,
        project.assets,
        transcriptsByAssetId
      );
      const chunked = chunkCaptionsByMaxWords(mapped, wordsPerCaption);

      onReplaceCaptions(chunked);

      if (chunked.length > 0) {
        setStatusMessage(
          `${chunked.length} caption part${chunked.length === 1 ? '' : 's'} ready.`
        );
      } else if (totalRawSegments > 0) {
        setStatusMessage(
          `Transcribed ${totalRawSegments} segments, but none fell inside the trimmed clip range.`
        );
      } else {
        setStatusMessage(
          'No speech detected in this clip. Try setting Language to English or Model to Small.'
        );
      }
    } catch (err) {
      setError(
        err.message ||
          'Transcription failed. Confirm `npm run dev:ai` is running on port 8000.'
      );
      setStatusMessage('');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleSplitExisting = () => {
    if (captions.length === 0 || wordsPerCaption <= 0) return;
    const chunked = chunkCaptionsByMaxWords(captions, wordsPerCaption);
    onReplaceCaptions(chunked);
  };

  const handleEditWord = (cap, wordIdx, patch) => {
    const baseWords = getCaptionWords(cap);
    const nextWords = baseWords.map((w, idx) =>
      idx === wordIdx ? { ...w, ...patch } : w
    );
    const nextText = nextWords
      .map((w) => String(w.word || '').trim())
      .filter(Boolean)
      .join(' ');
    onUpdateCaption(cap.id, {
      words: nextWords,
      text: nextText || cap.text,
    });
  };

  const handleDeleteWord = (cap, wordIdx) => {
    const baseWords = getCaptionWords(cap);
    if (baseWords.length <= 1) return;
    const nextWords = baseWords.filter((_, idx) => idx !== wordIdx);
    onUpdateCaption(cap.id, {
      words: nextWords,
      text: nextWords.map((w) => w.word).join(' '),
    });
  };

  const handleAddWord = (cap) => {
    const baseWords = getCaptionWords(cap);
    const last = baseWords[baseWords.length - 1];
    const wStart = last ? Number(last.end) : Number(cap.start);
    const wEnd = Math.min(
      Number(cap.end),
      Math.round((wStart + 0.3) * 100) / 100
    );
    const nextWords = [
      ...baseWords,
      { word: 'word', start: wStart, end: Math.max(wStart + 0.05, wEnd) },
    ];
    onUpdateCaption(cap.id, {
      words: nextWords,
      text: nextWords.map((w) => w.word).join(' '),
    });
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Compact Top Action Bar */}
      <div className="px-3 py-2.5 border-b border-border-subtle flex flex-col gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <Button
            variant="primary"
            size="compact"
            className="flex-1 justify-center"
            disabled={isTranscribing || clips.length === 0}
            onClick={() => handleGenerate({ force: false })}
          >
            {isTranscribing ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Sparkles size={13} strokeWidth={1.8} />
            )}
            {isTranscribing
              ? 'Transcribing...'
              : captions.length > 0
                ? 'Sync Captions'
                : 'Auto-Transcribe'}
          </Button>

          {captions.length > 0 && (
            <Button
              variant="secondary"
              size="icon"
              disabled={isTranscribing}
              onClick={() => handleGenerate({ force: true })}
              title="Force fresh transcription"
            >
              <RefreshCw size={13} strokeWidth={1.75} />
            </Button>
          )}

          <Button
            variant={showSettings ? 'toggleActive' : 'secondary'}
            size="icon"
            disabled={isTranscribing}
            onClick={() => setShowSettings((v) => !v)}
            title={`Speech Model (${modelSize} · ${activeLangLabel})`}
          >
            <SlidersHorizontal size={13} strokeWidth={1.75} />
          </Button>
        </div>

        {/* Chunk Size Bar (Parts per caption + 1-click Split existing) */}
        <div className="flex items-center gap-1.5">
          <label className="flex-1 flex items-center gap-1.5 text-[11px] text-text-secondary">
            <span className="shrink-0">Parts</span>
            <select
              value={wordsPerCaption}
              disabled={isTranscribing}
              onChange={(e) => setWordsPerCaption(Number(e.target.value))}
              className="flex-1 h-7 px-2 rounded-lg bg-elevated border border-border-default text-[11px] font-medium text-text-primary disabled:opacity-50"
            >
              {CHUNK_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {captions.length > 0 && wordsPerCaption > 0 && (
            <Button
              variant="secondary"
              size="compact"
              disabled={isTranscribing}
              onClick={handleSplitExisting}
              title={`Split existing captions into ${wordsPerCaption}-word parts`}
            >
              <Scissors size={11} />
              Split
            </Button>
          )}
        </div>

        {showSettings && (
          <div className="grid grid-cols-2 gap-2 p-2 rounded-xl bg-canvas border border-border-subtle">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-text-secondary">
                Model
              </span>
              <select
                value={modelSize}
                disabled={isTranscribing}
                onChange={(e) => setModelSize(e.target.value)}
                className="h-7.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-text-secondary">
                Language
              </span>
              <select
                value={language}
                disabled={isTranscribing}
                onChange={(e) => setLanguage(e.target.value)}
                className="h-7.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] text-text-primary disabled:opacity-50"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="compact"
              onClick={() => onAddCaption(timelineTime)}
              title="Add caption at playhead"
            >
              <Plus size={12} strokeWidth={2} />
              Add
            </Button>
            <Button
              variant="ghost"
              size="compact"
              onClick={onToggleShowCaptions}
              title={showCaptions ? 'Hide captions' : 'Show captions'}
            >
              {showCaptions ? (
                <Eye size={12} strokeWidth={1.75} />
              ) : (
                <EyeOff size={12} strokeWidth={1.75} />
              )}
              {showCaptions ? 'On' : 'Off'}
            </Button>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-text-muted tabular-nums">
              {captions.length > 0
                ? `${captions.length} parts`
                : `${modelSize} · ${activeLangLabel}`}
            </span>
            <Button
              variant="secondary"
              size="compact"
              disabled={captions.length === 0}
              onClick={() => downloadSrtFile(captions, project.title)}
              title="Download .SRT"
            >
              <Download size={12} strokeWidth={1.75} />
              .SRT
            </Button>
          </div>
        </div>

        {isTranscribing && (
          <div className="rounded-xl bg-canvas border border-border-subtle px-2.5 py-2 text-[11px] text-text-secondary flex items-center gap-2">
            <Loader2 size={13} className="animate-spin text-white shrink-0" />
            <span className="truncate text-text-primary">{statusMessage}</span>
          </div>
        )}

        {!isTranscribing && statusMessage && !error && (
          <div className="rounded-xl bg-canvas border border-border-subtle px-2.5 py-1.5 text-[11px] text-text-secondary leading-snug">
            {statusMessage}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-200 flex items-start gap-1.5"
          >
            <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
            <span className="leading-snug break-words">{error}</span>
          </div>
        )}
      </div>

      {/* Caption Segment List + Real-Time Word Editor */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2">
        {captions.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-9 w-9 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-text-muted">
              <Captions size={16} strokeWidth={1.75} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No captions yet
            </p>
            <p className="text-[11px] text-text-secondary max-w-[230px]">
              Click Auto-Transcribe to generate short punchy caption parts, then edit lines or individual real-time words.
            </p>
          </div>
        ) : (
          captions.map((cap) => {
            const isPlayingNow =
              timelineTime >= cap.start && timelineTime <= cap.end;
            const isSelected = selectedCaptionId === cap.id;
            const isWordsOpen = expandedWordsId === cap.id;
            const words = isWordsOpen ? getCaptionWords(cap) : [];

            return (
              <div
                key={cap.id}
                onClick={() => {
                  onSelectCaption(cap.id);
                  onSeek(cap.start);
                }}
                className={`rounded-xl border p-2.5 flex flex-col gap-1.5 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-elevated border-white/45'
                    : isPlayingNow
                      ? 'bg-elevated/80 border-amber-400/50'
                      : 'bg-canvas border-border-subtle hover:border-border-strong'
                }`}
              >
                <div
                  className="flex items-center justify-between gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1 text-[11px] text-text-secondary tabular-nums">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={cap.start}
                      aria-label="Caption start time"
                      onChange={(e) => {
                        const nextStart = Math.max(0, Number(e.target.value) || 0);
                        onUpdateCaption(cap.id, {
                          start: Math.min(nextStart, Math.max(0, cap.end - 0.1)),
                        });
                      }}
                      className="w-14 h-6 px-1.5 rounded-md bg-elevated border border-border-subtle text-[11px] tabular-nums text-text-primary"
                    />
                    <span className="text-text-muted">&rarr;</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={cap.end}
                      aria-label="Caption end time"
                      onChange={(e) => {
                        const nextEnd = Math.max(
                          cap.start + 0.1,
                          Number(e.target.value) || cap.start + 0.1
                        );
                        onUpdateCaption(cap.id, { end: nextEnd });
                      }}
                      className="w-14 h-6 px-1.5 rounded-md bg-elevated border border-border-subtle text-[11px] tabular-nums text-text-primary"
                    />
                    <span className="text-[10px] text-text-muted ml-0.5">
                      {formatDuration(cap.end - cap.start)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedWordsId((curr) =>
                          curr === cap.id ? null : cap.id
                        )
                      }
                      title="Edit real-time word text & timestamps"
                      className={`h-6 px-1.5 rounded-md text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                        isWordsOpen
                          ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                          : 'bg-elevated text-text-secondary hover:text-white border border-border-subtle'
                      }`}
                    >
                      <Mic size={10} />
                      Words
                      <ChevronDown
                        size={10}
                        className={`transition-transform ${
                          isWordsOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteCaption(cap.id)}
                      title="Delete caption"
                      className="h-6 w-6 rounded-md text-text-muted hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 size={12} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <textarea
                  rows={2}
                  value={cap.text}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={() => onSelectCaption(cap.id)}
                  onChange={(e) => {
                    const nextText = e.target.value;
                    const tokens = nextText.trim().split(/\s+/).filter(Boolean);
                    const prevWords = Array.isArray(cap.words) ? cap.words : [];
                    if (
                      prevWords.length > 0 &&
                      prevWords.length === tokens.length
                    ) {
                      onUpdateCaption(cap.id, {
                        text: nextText,
                        words: prevWords.map((w, i) => ({
                          ...w,
                          word: tokens[i],
                        })),
                      });
                    } else {
                      onUpdateCaption(cap.id, { text: nextText, words: [] });
                    }
                  }}
                  placeholder="Subtitle text..."
                  className="w-full resize-none rounded-lg bg-elevated border border-border-subtle focus:border-white/40 focus:outline-none px-2.5 py-1.5 text-[12px] leading-snug text-text-primary"
                />

                {isWordsOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="mt-1 pt-2 border-t border-border-subtle flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between text-[10px] text-text-muted">
                      <span>Real-time word timing (click time to seek)</span>
                      <button
                        type="button"
                        onClick={() => handleAddWord(cap)}
                        className="text-amber-300 hover:text-amber-200 flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus size={10} />
                        Add word
                      </button>
                    </div>

                    <div className="flex flex-col gap-1 max-h-44 overflow-y-auto pr-0.5">
                      {words.map((w, idx) => {
                        const isWordActive =
                          timelineTime >= w.start - 0.02 &&
                          timelineTime <= w.end + 0.02;
                        return (
                          <div
                            key={`${cap.id}_w_${idx}`}
                            className={`flex items-center gap-1 p-1 rounded-lg border ${
                              isWordActive
                                ? 'bg-amber-400/15 border-amber-400/40'
                                : 'bg-base border-border-subtle'
                            }`}
                          >
                            <input
                              type="text"
                              value={w.word}
                              onChange={(e) =>
                                handleEditWord(cap, idx, { word: e.target.value })
                              }
                              className="flex-1 min-w-0 h-6 px-1.5 rounded bg-elevated border border-border-subtle text-[11px] text-text-primary focus:outline-none focus:border-white/40"
                            />
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={w.start}
                              onFocus={() => onSeek(Number(w.start) || 0)}
                              onChange={(e) =>
                                handleEditWord(cap, idx, {
                                  start: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              title="Word start (s)"
                              className="w-12 h-6 px-1 rounded bg-elevated border border-border-subtle text-[10px] tabular-nums text-text-secondary"
                            />
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={w.end}
                              onChange={(e) =>
                                handleEditWord(cap, idx, {
                                  end: Math.max(
                                    Number(w.start) + 0.02,
                                    Number(e.target.value) || 0
                                  ),
                                })
                              }
                              title="Word end (s)"
                              className="w-12 h-6 px-1 rounded bg-elevated border border-border-subtle text-[10px] tabular-nums text-text-secondary"
                            />
                            <button
                              type="button"
                              disabled={words.length <= 1}
                              onClick={() => handleDeleteWord(cap, idx)}
                              title="Remove word"
                              className="h-5 w-5 rounded text-text-muted hover:text-red-400 disabled:opacity-25 flex items-center justify-center cursor-pointer"
                            >
                              <X size={10} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}