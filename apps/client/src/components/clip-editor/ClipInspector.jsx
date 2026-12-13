import {
  ChevronLeft,
  ChevronRight,
  Scissors,
  Trash2,
} from 'lucide-react';
import { getClipDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import {
  formatAspectRatio,
  formatBitrate,
  formatDuration,
  formatFileSize,
} from '@/utils/formatters';

function MetadataRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1.5 border-b border-border-subtle text-[11px]">
      <span className="text-text-secondary">{label}</span>
      <span className="font-mono text-text-primary text-right truncate max-w-[155px]">
        {value}
      </span>
    </div>
  );
}

export function ClipInspector({
  selectedClip,
  selectedIndex,
  totalClips,
  sourceAsset,
  timelineTime,
  onUpdateTitle,
  onTrimClip,
  onReorderClip,
  onDeleteClip,
}) {
  if (selectedClip) {
    const duration = getClipDuration(selectedClip);
    const clipEndTimeline = selectedClip.timelineStart + duration;
    const playheadInsideClip =
      timelineTime > selectedClip.timelineStart + 0.1 &&
      timelineTime < clipEndTimeline - 0.1;
    const playheadSourceTime =
      selectedClip.sourceStart + (timelineTime - selectedClip.timelineStart);

    return (
      <div className="p-3 flex flex-col gap-4">
        {/* Clip Header & Title */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase text-text-muted">
            <span>Selected Clip</span>
            <span>{selectedClip.origin.toUpperCase()}</span>
          </div>
          <input
            type="text"
            value={selectedClip.title}
            onChange={(e) => onUpdateTitle(selectedClip.id, e.target.value)}
            aria-label="Clip title"
            className="h-7 px-2 rounded-[4px] bg-interactive border border-border-default focus:border-border-strong text-[12px] text-text-primary"
          />
        </div>

        {/* Trim In / Out Points */}
        <div className="flex flex-col gap-2">
          <div className="text-[10px] font-mono uppercase text-text-muted">
            Source In / Out (sec)
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-text-secondary">In Point</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max={Math.max(0, selectedClip.sourceEnd - 0.1)}
                value={selectedClip.sourceStart}
                onChange={(e) =>
                  onTrimClip(selectedClip.id, {
                    sourceStart: Number(e.target.value),
                  })
                }
                className="h-7 px-2 rounded-[4px] bg-interactive border border-border-default tabular-timecode text-[11px] text-text-primary"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] text-text-secondary">Out Point</span>
              <input
                type="number"
                step="0.1"
                min={selectedClip.sourceStart + 0.1}
                max={sourceAsset?.duration || undefined}
                value={selectedClip.sourceEnd}
                onChange={(e) =>
                  onTrimClip(selectedClip.id, {
                    sourceEnd: Number(e.target.value),
                  })
                }
                className="h-7 px-2 rounded-[4px] bg-interactive border border-border-default tabular-timecode text-[11px] text-text-primary"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              size="compact"
              disabled={!playheadInsideClip}
              onClick={() =>
                onTrimClip(selectedClip.id, { sourceStart: playheadSourceTime })
              }
              title="Trim clip start to current playhead"
            >
              <Scissors size={12} strokeWidth={1.75} />
              Set In
            </Button>
            <Button
              variant="secondary"
              size="compact"
              disabled={!playheadInsideClip}
              onClick={() =>
                onTrimClip(selectedClip.id, { sourceEnd: playheadSourceTime })
              }
              title="Trim clip end to current playhead"
            >
              <Scissors size={12} strokeWidth={1.75} />
              Set Out
            </Button>
          </div>
        </div>

        {/* Sequence Placement & Order */}
        <div className="flex flex-col gap-2">
          <div className="text-[10px] font-mono uppercase text-text-muted">
            Sequence Position
          </div>
          <MetadataRow
            label="Timeline Start"
            value={`${selectedClip.timelineStart.toFixed(2)}s`}
          />
          <MetadataRow label="Clip Duration" value={`${duration.toFixed(2)}s`} />
          <MetadataRow
            label="Order"
            value={`${selectedIndex + 1} of ${totalClips}`}
          />

          <div className="flex items-center gap-1.5 pt-1">
            <Button
              variant="secondary"
              size="compact"
              className="flex-1"
              disabled={selectedIndex <= 0}
              onClick={() => onReorderClip(selectedClip.id, selectedIndex - 1)}
            >
              <ChevronLeft size={13} strokeWidth={1.75} />
              Earlier
            </Button>
            <Button
              variant="secondary"
              size="compact"
              className="flex-1"
              disabled={selectedIndex >= totalClips - 1}
              onClick={() => onReorderClip(selectedClip.id, selectedIndex + 1)}
            >
              Later
              <ChevronRight size={13} strokeWidth={1.75} />
            </Button>
          </div>

          <Button
            variant="ghost"
            size="compact"
            className="w-full text-status-error hover:text-status-error"
            onClick={() => onDeleteClip(selectedClip.id)}
          >
            <Trash2 size={13} strokeWidth={1.75} />
            Remove Clip from Timeline
          </Button>
        </div>
      </div>
    );
  }

  if (sourceAsset) {
    return (
      <div className="p-3 flex flex-col gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase text-text-muted mb-1">
            Source Media (FFprobe)
          </div>
          <MetadataRow label="File" value={sourceAsset.name} />
          <MetadataRow
            label="Duration"
            value={`${formatDuration(sourceAsset.duration)} (${sourceAsset.duration}s)`}
          />
          <MetadataRow
            label="Resolution"
            value={`${sourceAsset.width} × ${sourceAsset.height}`}
          />
          <MetadataRow
            label="Aspect"
            value={formatAspectRatio(sourceAsset.width, sourceAsset.height)}
          />
          <MetadataRow
            label="Frame Rate"
            value={sourceAsset.fps ? `${sourceAsset.fps} fps` : '—'}
          />
          <MetadataRow
            label="Video Codec"
            value={sourceAsset.videoCodec.toUpperCase()}
          />
          <MetadataRow
            label="Audio"
            value={
              sourceAsset.hasAudio
                ? (sourceAsset.audioCodec || 'yes').toUpperCase()
                : 'None'
            }
          />
          <MetadataRow label="Bitrate" value={formatBitrate(sourceAsset.bitrate)} />
          <MetadataRow
            label="File Size"
            value={formatFileSize(sourceAsset.sizeBytes)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 h-full flex flex-col items-center justify-center text-center gap-1.5">
      <p className="text-[12px] font-medium text-text-secondary">
        Nothing selected
      </p>
      <p className="text-[11px] text-text-muted max-w-[190px]">
        Import a video or select a clip on the timeline to edit its properties.
      </p>
    </div>
  );
}