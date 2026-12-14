import {
  AudioLines,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getClipDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';

function VolumeIcon({ volume, muted }) {
  if (muted || volume <= 0) {
    return <VolumeX size={13} strokeWidth={1.75} className="text-status-error" />;
  }
  if (volume < 0.5) {
    return <Volume1 size={13} strokeWidth={1.75} className="text-text-secondary" />;
  }
  return <Volume2 size={13} strokeWidth={1.75} className="text-text-secondary" />;
}

export function AudioPanel({
  project,
  selectedClipId,
  isPreviewMuted,
  onTogglePreviewMute,
  onSelectClip,
  onSeek,
  onUpdateClipAudio,
  onResetAllAudio,
}) {
  const clips = Array.isArray(project.clips) ? project.clips : [];

  const hasCustomAudio = clips.some(
    (c) => Boolean(c.muted) || (c.volume != null && Number(c.volume) !== 1)
  );

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Master Monitor Controls */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono uppercase text-text-muted">
            Monitor Output
          </span>
          <span className="text-[10px] font-mono text-text-secondary">
            {clips.length} clip{clips.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant={isPreviewMuted ? 'toggleActive' : 'secondary'}
            size="compact"
            className="flex-1 justify-center"
            onClick={onTogglePreviewMute}
            title="Mute or unmute preview monitor (M)"
          >
            {isPreviewMuted ? (
              <VolumeX size={13} strokeWidth={1.75} />
            ) : (
              <Volume2 size={13} strokeWidth={1.75} />
            )}
            {isPreviewMuted ? 'Monitor Muted' : 'Mute Monitor'}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            disabled={!hasCustomAudio}
            onClick={onResetAllAudio}
            title="Reset all clip volumes to 100%"
          >
            <RotateCcw size={13} strokeWidth={1.75} />
          </Button>
        </div>
      </div>

      {/* Per-Clip Mixer List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
        {clips.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-4 gap-2">
            <div className="h-8 w-8 rounded-[4px] bg-base border border-border-subtle flex items-center justify-center text-text-muted">
              <AudioLines size={16} strokeWidth={1.75} />
            </div>
            <p className="text-[12px] font-medium text-text-primary">
              No timeline audio tracks
            </p>
            <p className="text-[11px] text-text-secondary max-w-[210px]">
              Add clips to V1 to adjust per-clip volume levels and mute segments individually.
            </p>
          </div>
        ) : (
          clips.map((clip, idx) => {
            const asset = project.assets?.[clip.assetId];
            const hasAudio = asset?.hasAudio !== false;
            const volume = clip.volume != null ? Number(clip.volume) : 1;
            const muted = Boolean(clip.muted);
            const pct = Math.round(volume * 100);
            const isSelected = clip.id === selectedClipId;

            return (
              <div
                key={clip.id}
                onClick={() => {
                  onSelectClip(clip.id);
                  onSeek(Number(clip.timelineStart) || 0);
                }}
                className={`rounded-[4px] border p-2.5 flex flex-col gap-2 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-active border-accent'
                    : 'bg-base border-border-subtle hover:border-border-default'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-text-muted shrink-0">
                      #{idx + 1}
                    </span>
                    <span
                      title={clip.title}
                      className="text-[11px] font-medium text-text-primary truncate"
                    >
                      {clip.title}
                    </span>
                  </div>
                  <span className="tabular-timecode text-[10px] text-text-muted shrink-0">
                    {getClipDuration(clip).toFixed(1)}s
                  </span>
                </div>

                {!hasAudio ? (
                  <div className="text-[10px] font-mono text-text-muted">
                    No audio stream in source file
                  </div>
                ) : (
                  <div
                    className="flex items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateClipAudio(clip.id, { muted: !muted })
                      }
                      title={muted ? 'Unmute clip' : 'Mute clip'}
                      className="w-6 h-6 rounded-[3px] bg-elevated border border-border-subtle hover:border-border-strong flex items-center justify-center shrink-0 transition-colors"
                    >
                      <VolumeIcon volume={volume} muted={muted} />
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={muted ? 0 : pct}
                      aria-label={`Volume for ${clip.title}`}
                      onChange={(e) => {
                        const nextVol = Number(e.target.value) / 100;
                        onUpdateClipAudio(clip.id, {
                          volume: nextVol,
                          muted: nextVol === 0,
                        });
                      }}
                      className="flex-1 h-1 accent-accent cursor-pointer"
                    />

                    <span className="tabular-timecode text-[10px] text-text-secondary w-8 text-right shrink-0">
                      {muted ? 'MUTE' : `${pct}%`}
                    </span>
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