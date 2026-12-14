import { useRef, useState } from 'react';
import {
  AlertCircle,
  Film,
  Link2,
  Loader2,
  Plus,
  Trash2,
  Upload,
  VolumeX,
} from 'lucide-react';  
import { Button } from '@/components/common/Button';
import {
  ALLOWED_EXTENSIONS,
  uploadVideoAsset,
  validateVideoFile,
} from '@/services/assetsApi';
import {
  fetchImportStatus,
  resolveVideoUrl,
  startUrlImport,
} from '@/services/importsApi';
import { formatDuration } from '@/utils/formatters';

export function MediaBin({
  projectId,
  assets = [],
  activeAssetId,
  onSelectAsset,
  onAssetAdded,
  onDeleteAsset,
  onAddToTimeline,
}) {
  const fileInputRef = useRef(null);
  const [tab, setTab] = useState('upload');
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState(null);

  const [urlInput, setUrlInput] = useState('');

  const handleFile = async (file) => {
    if (!file || isUploading) return;
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setIsUploading(true);
    setUploadPct(5);
    setStatusText(`Uploading ${file.name}...`);
    setError(null);

    try {
      const asset = await uploadVideoAsset(file, {
        projectId,
        onProgress: (pct) => setUploadPct(pct),
      });
      onAssetAdded?.(asset);
      setStatusText('');
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setIsUploading(false);
      setUploadPct(0);
    }
  };

  const handleImportUrl = async (e) => {
    e.preventDefault();
    const clean = urlInput.trim();
    if (!clean || isUploading) return;

    setIsUploading(true);
    setUploadPct(8);
    setStatusText('Resolving video link...');
    setError(null);

    try {
      const media = await resolveVideoUrl(clean);
      setStatusText('Downloading media...');
      const job = await startUrlImport({
        projectId,
        url: media.url,
        platform: media.platform,
        title: media.title,
        quality: media.qualities?.[0] || '1080p',
      });

      let latest = job;
      while (
        latest.status === 'queued' ||
        latest.status === 'downloading' ||
        latest.status === 'processing'
      ) {
        await new Promise((r) => setTimeout(r, 700));
        latest = await fetchImportStatus(job.id);
        setUploadPct(Math.max(12, Math.min(98, Number(latest.progress || 0))));
        setStatusText(
          latest.status === 'processing'
            ? 'Preparing video file...'
            : `Downloading (${Math.round(latest.progress || 0)}%)...`
        );
      }

      if (latest.status !== 'completed' || !latest.asset) {
        throw new Error(latest.error || 'Could not import video URL.');
      }

      onAssetAdded?.(latest.asset);
      setUrlInput('');
      setStatusText('');
    } catch (err) {
      setError(err.message || 'URL import failed.');
    } finally {
      setIsUploading(false);
      setUploadPct(0);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Top Import Switcher */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2.5 shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-canvas border border-border-subtle">
          <button
            type="button"
            onClick={() => {
              setTab('upload');
              setError(null);
            }}
            className={`h-7 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'upload'
                ? 'bg-white text-[#09090b] font-semibold'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Upload size={12} />
            Upload File
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('url');
              setError(null);
            }}
            className={`h-7 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'url'
                ? 'bg-white text-[#09090b] font-semibold'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Link2 size={12} />
            From URL
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_EXTENSIONS.join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />

        {tab === 'upload' ? (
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
              if (file) handleFile(file);
            }}
            onClick={() => !isUploading && fileInputRef.current?.click()}
            className={`rounded-xl border border-dashed p-3.5 text-center flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
              isDraggingOver
                ? 'bg-white/[0.06] border-white'
                : 'bg-canvas border-border-default hover:border-border-strong'
            }`}
          >
            <Upload size={15} className="text-text-secondary" />
            <span className="text-[12px] font-medium text-text-primary">
              Drop video or click to browse
            </span>
            <span className="text-[10px] font-mono text-text-muted">
              MP4, MOV, WebM, MKV &middot; up to 500 MB
            </span>
          </div>
        ) : (
          <form onSubmit={handleImportUrl} className="flex flex-col gap-2">
            <input
              type="url"
              value={urlInput}
              disabled={isUploading}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Paste YouTube, Twitch, or Kick link"
              className="h-8.5 px-2.5 rounded-xl bg-canvas border border-border-default focus:border-white/40 focus:outline-none text-[12px] text-text-primary placeholder:text-text-muted"
            />
            <Button
              type="submit"
              variant="primary"
              size="compact"
              disabled={isUploading || !urlInput.trim()}
              className="w-full"
            >
              {isUploading ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Link2 size={12} />
              )}
              {isUploading ? 'Importing...' : 'Import Video'}
            </Button>
          </form>
        )}

        {isUploading && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-text-secondary truncate">{statusText}</span>
              <span className="tabular-timecode text-text-primary">
                {Math.round(uploadPct)}%
              </span>
            </div>
            <div className="h-1 w-full bg-elevated rounded-full overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${Math.max(4, uploadPct)}%` }}
              />
            </div>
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

      {/* Imported Assets List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2">
        {assets.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-9 w-9 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-text-muted">
              <Film size={16} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No media imported
            </p>
            <p className="text-[11px] text-text-secondary max-w-[220px]">
              Upload a local video or import a link above to start editing.
            </p>
          </div>
        ) : (
          assets.map((asset) => {
            const isSelected = asset.assetId === activeAssetId;
            return (
              <div
                key={asset.assetId}
                onClick={() => onSelectAsset?.(asset.assetId)}
                className={`rounded-xl border p-2.5 flex flex-col gap-2 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-elevated border-white/45'
                    : 'bg-canvas border-border-subtle hover:border-border-strong'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <span
                      title={asset.name}
                      className="text-[12px] font-medium text-text-primary truncate"
                    >
                      {asset.name}
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono text-text-muted tabular-timecode">
                      <span>{formatDuration(asset.duration)}</span>
                      {asset.width && asset.height && (
                        <>
                          <span>&middot;</span>
                          <span>
                            {asset.width}&times;{asset.height}
                          </span>
                        </>
                      )}
                      {asset.hasAudio === false && (
                        <VolumeX size={10} className="text-red-400" />
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="secondary"
                      size="compact"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddToTimeline?.(asset);
                      }}
                      title="Add clip to timeline"
                    >
                      <Plus size={12} />
                      Add
                    </Button>
                    {onDeleteAsset && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteAsset(asset.assetId);
                        }}
                        title="Remove from media bin"
                        className="text-text-muted hover:text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 size={13} />
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}