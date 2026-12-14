import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  Link2,
  Loader2,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { ImportUrlModal } from '@/components/media/ImportUrlModal';
import {
  ALLOWED_EXTENSIONS,
  uploadVideoAsset,
  validateVideoFile,
} from '@/services/assetsApi';
import { formatDuration, formatFileSize } from '@/utils/formatters';

export function MediaBin({
  assets,
  activeAssetId,
  onSelectAsset,
  onAssetAdded,
  onAddToTimeline,
  projectId,
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadState, setUploadState] = useState({
    uploading: false,
    progress: 0,
    fileName: '',
  });
  const [error, setError] = useState(null);
  const [isUrlModalOpen, setIsUrlModalOpen] = useState(false);

  const handleFile = async (file) => {
    if (!file || uploadState.uploading) return;

    const validationError = validateVideoFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    setUploadState({ uploading: true, progress: 0, fileName: file.name });

    try {
      const asset = await uploadVideoAsset(file, {
        projectId,
        onProgress: (percent) => {
          setUploadState((prev) => ({ ...prev, progress: percent }));
        },
      });
      onAssetAdded(asset);
      return asset;
    } catch (err) {
      setError(err.message || 'Video import failed.');
      console.error('Failed to upload video asset:', err);
    } finally {
      setUploadState({ uploading: false, progress: 0, fileName: '' });
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleInputChange = (e) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  return (
    <div className="p-3 flex flex-col gap-3 h-full">
      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED_EXTENSIONS.join(',')}
        onChange={handleInputChange}
        className="hidden"
      />

      {/* Compact Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploadState.uploading) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-[4px] border border-dashed p-3 flex flex-col items-center text-center gap-2 transition-colors duration-100 ${
          isDragging
            ? 'border-accent bg-accent-subtle'
            : 'border-border-default bg-elevated/50 hover:border-border-strong'
        }`}
      >
        <Upload size={16} strokeWidth={1.75} className="text-text-secondary" />
        <div className="text-[11px] text-text-secondary">
          Drop video here, browse, or paste a link
        </div>
        <div className="flex items-center gap-1.5 w-full">
          <Button
            variant="secondary"
            size="compact"
            className="flex-1 justify-center"
            disabled={uploadState.uploading}
            onClick={() => inputRef.current?.click()}
          >
            Import Media
          </Button>
          <Button
            variant="secondary"
            size="compact"
            className="flex-1 justify-center"
            disabled={uploadState.uploading}
            onClick={() => setIsUrlModalOpen(true)}
            title="Import video from YouTube, Twitch, Kick, or URL"
          >
            <Link2 size={13} strokeWidth={1.75} />
            Import URL
          </Button>
        </div>
        <div className="text-[10px] font-mono text-text-muted">
          MP4, MOV, WebM, MKV &middot; max 500 MB
        </div>
      </div>

      {/* Upload & FFprobe Progress */}
      {uploadState.uploading && (
        <div className="rounded-[4px] border border-border-default bg-elevated p-2.5 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-text-primary truncate">
              <Loader2 size={12} className="animate-spin text-accent shrink-0" />
              <span className="truncate">{uploadState.fileName}</span>
            </span>
            <span className="tabular-timecode text-text-secondary shrink-0">
              {uploadState.progress < 100 ? `${uploadState.progress}%` : 'Probing'}
            </span>
          </div>
          <div className="h-1 w-full bg-base rounded-full overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-150"
              style={{ width: `${uploadState.progress}%` }}
            />
          </div>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/60 bg-elevated p-2.5 flex items-start gap-2 text-[11px] text-text-primary"
        >
          <AlertCircle
            size={14}
            strokeWidth={1.75}
            className="text-status-error shrink-0 mt-0.5"
          />
          <span className="flex-1 leading-snug">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-text-muted hover:text-text-primary"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Imported Media List */}
      <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-y-auto">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase text-text-muted px-0.5">
          <span>Source Bin</span>
          <span>{assets.length}</span>
        </div>

        {assets.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center text-[11px] text-text-muted px-2">
            No source footage imported yet.
          </div>
        ) : (
          assets.map((asset) => {
            const isSelected = asset.assetId === activeAssetId;
            return (
              <div
                key={asset.assetId}
                onClick={() => onSelectAsset(asset.assetId)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectAsset(asset.assetId);
                  }
                }}
                className={`w-full text-left rounded-[4px] border p-2 flex flex-col gap-1.5 cursor-pointer transition-colors duration-100 ${
                  isSelected
                    ? 'bg-active border-accent'
                    : 'bg-elevated border-border-subtle hover:border-border-strong'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Film
                      size={13}
                      strokeWidth={1.75}
                      className={
                        isSelected
                          ? 'text-accent shrink-0'
                          : 'text-text-secondary shrink-0'
                      }
                    />
                    <span className="text-[12px] font-medium text-text-primary truncate">
                      {asset.name}
                    </span>
                  </span>
                  <CheckCircle2
                    size={12}
                    strokeWidth={1.75}
                    className="text-status-success shrink-0"
                    title="FFprobe metadata verified"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-text-secondary">
                  <span className="whitespace-nowrap">
                    {asset.width}&times;{asset.height}
                    {asset.fps ? ` · ${Math.round(asset.fps)}fps` : ''}
                  </span>
                  <span className="tabular-timecode whitespace-nowrap text-text-muted">
                    {formatDuration(asset.duration)} · {formatFileSize(asset.sizeBytes)}
                  </span>
                </div>

                <Button
                  variant="secondary"
                  size="compact"
                  className="w-full h-6 text-[11px]"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddToTimeline(asset);
                  }}
                >
                  <Plus size={12} strokeWidth={1.75} />
                  Add to Timeline
                </Button>
              </div>
            );
          })
        )}
      </div>

      {/* URL Media Import Modal */}
      <ImportUrlModal
        projectId={projectId}
        isOpen={isUrlModalOpen}
        onClose={() => setIsUrlModalOpen(false)}
        onAssetImported={(asset, { addToTimeline }) => {
          onAssetAdded?.(asset);
          if (addToTimeline) {
            onAddToTimeline?.(asset);
          }
        }}
      />
    </div>
  );
}