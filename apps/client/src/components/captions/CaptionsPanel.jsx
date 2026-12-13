import { useState } from 'react';
import {
  AlertCircle,
  Captions,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { transcribeAsset } from '@/services/transcriptsApi';
import {
  downloadSrtFile,
  mapTranscriptsToTimeline,
} from '@/utils/captions';
import { formatDuration } from '@/utils/formatters';

const MODEL_OPTIONS = [
  { value: 'tiny', label: 'Tiny (Fastest)' },
  { value: 'base', label: 'Base (Balanced)' },
  { value: 'small', label: 'Small (Accurate)' },
];

const LANGUAGE_OPTIONS = [
  { value: '', label: 'Auto-detect' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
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
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState(null);

  const captions = Array.isArray(project.captions) ? project.captions : [];
  const clips = Array.isArray(project.clips) ? project.clips : [];

  const handleGenerate = async ({ force = false } = {}) => {
    if (clips.length === 0) {
      setError('Add at least one clip to the timeline before generating captions.');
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
      }

      const mapped = mapTranscriptsToTimeline(
        clips,
        project.assets,
        transcriptsByAssetId
      );

      onReplaceCaptions(mapped);
      setStatusMessage(
        mapped.length > 0
          ? `Generated ${mapped.length} caption segment${mapped.length === 1 ? '' : 's'}.`
          : 'No speech detected in the selected timeline clips.'
      );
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

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Top Controls */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2.5 shrink-0">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-mono uppercase text-text-muted">
              Whisper Model
            </span>
            <select
              value={modelSize}
              disabled={isTranscribing}
              onChange={(e) => setModelSize(e.target.value)}
              className="h-7 px-2 rounded-[4px] bg-base border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {MODEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[10px] font-mono uppercase text-text-muted">
              Language
            </span>
            <select
              value={language}
              disabled={isTranscribing}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-7 px-2 rounded-[4px] bg-base border border-border-default text-[11px] text-text-primary disabled:opacity-50"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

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
              <Sparkles size={13} strokeWidth={1.75} />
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
              title="Force fresh Whisper transcription (ignore cache)"
            >
              <RefreshCw size={13} strokeWidth={1.75} />
            </Button>
          )}
        </div>

        {/* Secondary Toolbar */}
        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="compact"
              onClick={() => onAddCaption(timelineTime)}
              title="Add caption at current playhead"
            >
              <Plus size={12} strokeWidth={2} />
              Add
            </Button>
            <Button
              variant="ghost"
              size="compact"
              onClick={onToggleShowCaptions}
              title={showCaptions ? 'Hide preview subtitles' : 'Show preview subtitles'}
            >
              {showCaptions ? (
                <Eye size={13} strokeWidth={1.75} />
              ) : (
                <EyeOff size={13} strokeWidth={1.75} />
              )}
              {showCaptions ? 'On' : 'Off'}
            </Button>
          </div>

          <Button
            variant="secondary"
            size="compact"
            disabled={captions.length === 0}
            onClick={() => downloadSrtFile(captions, project.title)}
            title="Download timeline captions as .SRT"
          >
            <Download size={12} strokeWidth={1.75} />
            .SRT
          </Button>
        </div>

        {isTranscribing && (
          <div className="rounded-[4px] bg-base border border-border-subtle px-2.5 py-2 text-[11px] text-text-secondary flex items-start gap-2">
            <Loader2 size={13} className="animate-spin text-accent shrink-0 mt-0.5" />
            <div className="leading-snug">
              <div className="text-text-primary">{statusMessage}</div>
              <div className="text-[10px] text-text-muted mt-0.5">
                First run downloads the Whisper model weights once.
              </div>
            </div>
          </div>
        )}

        {!isTranscribing && statusMessage && !error && (
          <div className="text-[10px] font-mono text-text-muted">
            {statusMessage}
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

      {/* Caption Segment List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
        {captions.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-8 w-8 rounded-[4px] bg-base border border-border-subtle flex items-center justify-center text-text-muted">
              <Captions size={16} strokeWidth={1.75} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No captions yet
            </p>
            <p className="text-[11px] text-text-secondary max-w-[210px]">
              Click Auto-Transcribe to generate timestamped captions from your timeline clips with faster-whisper.
            </p>
          </div>
        ) : (
          captions.map((cap) => {
            const isPlayingNow =
              timelineTime >= cap.start && timelineTime <= cap.end;
            const isSelected = selectedCaptionId === cap.id;

            return (
              <div
                key={cap.id}
                onClick={() => {
                  onSelectCaption(cap.id);
                  onSeek(cap.start);
                }}
                className={`rounded-[4px] border p-2 flex flex-col gap-1.5 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-active border-accent'
                    : isPlayingNow
                      ? 'bg-interactive border-border-strong'
                      : 'bg-base border-border-subtle hover:border-border-default'
                }`}
              >
                {/* Timecode Row */}
                <div
                  className="flex items-center justify-between gap-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1 text-[10px] font-mono text-text-secondary">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={cap.start}
                      aria-label="Caption start time in seconds"
                      onChange={(e) => {
                        const nextStart = Math.max(0, Number(e.target.value) || 0);
                        onUpdateCaption(cap.id, {
                          start: Math.min(nextStart, Math.max(0, cap.end - 0.1)),
                        });
                      }}
                      className="w-14 h-5 px-1 rounded-[3px] bg-elevated border border-border-subtle text-[10px] tabular-timecode text-text-primary"
                    />
                    <span className="text-text-muted">&rarr;</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={cap.end}
                      aria-label="Caption end time in seconds"
                      onChange={(e) => {
                        const nextEnd = Math.max(
                          cap.start + 0.1,
                          Number(e.target.value) || cap.start + 0.1
                        );
                        onUpdateCaption(cap.id, { end: nextEnd });
                      }}
                      className="w-14 h-5 px-1 rounded-[3px] bg-elevated border border-border-subtle text-[10px] tabular-timecode text-text-primary"
                    />
                    <span className="text-[9px] text-text-muted ml-0.5">
                      {formatDuration(cap.end - cap.start)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteCaption(cap.id)}
                    title="Delete caption"
                    className="p-0.5 rounded text-text-muted hover:text-status-error transition-colors"
                  >
                    <Trash2 size={12} strokeWidth={1.75} />
                  </button>
                </div>

                {/* Editable Subtitle Text */}
                <textarea
                  rows={2}
                  value={cap.text}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={() => onSelectCaption(cap.id)}
                  onChange={(e) =>
                    onUpdateCaption(cap.id, { text: e.target.value })
                  }
                  placeholder="Subtitle text..."
                  className="w-full resize-none rounded-[3px] bg-elevated border border-border-subtle focus:border-accent focus:outline-none px-2 py-1 text-[11px] leading-snug text-text-primary"
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}