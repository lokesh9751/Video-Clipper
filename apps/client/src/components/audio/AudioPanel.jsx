import { useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  resolveMediaUrl,
  uploadAudioAsset,
} from '@/services/assetsApi';
import { formatDuration } from '@/utils/formatters';

export function AudioPanel({
  projectId,
  audioAssets = [],
  onAudioAssetAdded,
  onAddExternalAudioToTimeline,
  onDeleteAsset,
}) {
  const fileInputRef = useRef(null);
  const previewAudioRef = useRef(null);

  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState(null);
  const [playingAssetId, setPlayingAssetId] = useState(null);

  const handleUploadFile = async (file) => {
    if (!file || isUploading) return;
    setIsUploading(true);
    setError(null);
    try {
      const asset = await uploadAudioAsset(file, { projectId });
      onAudioAssetAdded?.(asset);
    } catch (err) {
      setError(err.message || 'Could not upload audio file.');
    } finally {
      setIsUploading(false);
    }
  };

  const toggleAudition = (asset) => {
    const el = previewAudioRef.current;
    if (!el) return;

    if (playingAssetId === asset.assetId) {
      el.pause();
      setPlayingAssetId(null);
      return;
    }

    el.src = resolveMediaUrl(asset.url);
    el.currentTime = 0;
    el.play()
      .then(() => setPlayingAssetId(asset.assetId))
      .catch(() => setPlayingAssetId(null));
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      <audio
        ref={previewAudioRef}
        onEnded={() => setPlayingAssetId(null)}
        className="hidden"
      />

      {/* Upload External Audio Dropzone */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2.5 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_AUDIO_EXTENSIONS.join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleUploadFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOver(true);
          }}
          onDragLeave={() => setIsDraggingOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleUploadFile(file);
          }}
          onClick={() => !isUploading && fileInputRef.current?.click()}
          className={`rounded-xl border border-dashed p-3.5 text-center flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
            isDraggingOver
              ? 'bg-emerald-500/10 border-emerald-400'
              : 'bg-canvas border-border-default hover:border-border-strong'
          }`}
        >
          {isUploading ? (
            <Loader2 size={16} className="animate-spin text-white" />
          ) : (
            <Upload size={15} className="text-emerald-300" />
          )}
          <span className="text-[12px] font-medium text-text-primary">
            {isUploading ? 'Uploading audio...' : 'Import external audio / music'}
          </span>
          <span className="text-[11px] text-text-muted">
            MP3, WAV, M4A, OGG, AAC, FLAC
          </span>
        </div>

        <p className="text-[11px] text-text-muted leading-snug">
          Click any audio clip directly on the timeline to adjust speed, pitch, fade in/out, and volume.
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-500/10 border border-red-500/30 p-2 text-[11px] text-red-200 flex items-start gap-1.5"
          >
            <AlertCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* External Audio Library List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2">
        {audioAssets.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-9 w-9 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-text-muted">
              <Music size={16} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No external audio added
            </p>
            <p className="text-[11px] text-text-secondary max-w-[220px]">
              Import background music, voiceovers, or sound effects and drop them onto your timeline.
            </p>
          </div>
        ) : (
          audioAssets.map((asset) => {
            const isAuditioning = playingAssetId === asset.assetId;
            return (
              <div
                key={asset.assetId}
                className="rounded-xl border border-border-subtle hover:border-border-strong bg-canvas p-2.5 flex items-center justify-between gap-2 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleAudition(asset)}
                    title={isAuditioning ? 'Stop preview' : 'Preview audio'}
                    className={`h-8 w-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                      isAuditioning
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                        : 'bg-elevated border-border-subtle text-text-secondary hover:text-white'
                    }`}
                  >
                    {isAuditioning ? <Pause size={13} /> : <Play size={13} />}
                  </button>

                  <div className="min-w-0 flex flex-col gap-0.5">
                    <span
                      title={asset.name}
                      className="text-[12px] font-medium text-text-primary truncate"
                    >
                      {asset.name}
                    </span>
                    <span className="text-[11px] text-text-muted tabular-nums flex items-center gap-1.5">
                      <AudioLines size={10} className="text-emerald-400" />
                      {formatDuration(asset.duration)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="secondary"
                    size="compact"
                    onClick={() => onAddExternalAudioToTimeline?.(asset)}
                    title="Add audio to timeline at playhead"
                  >
                    <Plus size={12} />
                    Add
                  </Button>
                  {onDeleteAsset && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        if (isAuditioning) {
                          previewAudioRef.current?.pause();
                          setPlayingAssetId(null);
                        }
                        onDeleteAsset(asset.assetId);
                      }}
                      title="Delete audio file"
                      className="text-text-muted hover:text-red-400 hover:bg-red-500/10"
                    >
                      <Trash2 size={13} />
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}