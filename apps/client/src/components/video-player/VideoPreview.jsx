import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Film,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  findClipAtTimelineTime,
  getTotalTimelineDuration,
} from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { formatTimecode } from '@/utils/formatters';
import { getActiveCaption } from '@/utils/captions';

export function VideoPreview({
  project,
  fallbackAsset,
  timelineTime,
  isPlaying,
  showCaptions = true,
  isMuted: controlledMuted,
  onToggleMute,
  onTimeChange,
  onPlayStateChange,
}) {
  const videoRef = useRef(null);
  const [internalMuted, setInternalMuted] = useState(false);
  const [playbackError, setPlaybackError] = useState(null);

  const isMuted =
    controlledMuted !== undefined ? Boolean(controlledMuted) : internalMuted;

  const hasClips = project.clips.length > 0;
  const totalDuration = hasClips
    ? getTotalTimelineDuration(project.clips)
    : fallbackAsset?.duration || 0;

  const activeHit = hasClips
    ? findClipAtTimelineTime(project.clips, timelineTime)
    : null;

  const activeAsset = hasClips
    ? activeHit
      ? project.assets[activeHit.clip.assetId]
      : null
    : fallbackAsset;

  const mediaUrl = activeAsset ? resolveMediaUrl(activeAsset.url) : '';
  const fps = activeAsset?.fps || project.settings.fps || 30;
  const targetSourceTime = hasClips
    ? activeHit?.sourceTime ?? 0
    : Math.min(timelineTime, totalDuration);

  const activeCaption = showCaptions
    ? getActiveCaption(project.captions, timelineTime)
    : null;

  const activeClipVolume =
    activeHit?.clip?.volume != null
      ? Math.max(0, Math.min(1, Number(activeHit.clip.volume)))
      : 1;
  const activeClipMuted = Boolean(activeHit?.clip?.muted);
  const effectiveMuted = isMuted || activeClipMuted;

  // Clear playback error when source file changes
  useEffect(() => {
    setPlaybackError(null);
  }, [activeAsset?.assetId]);

  // Apply per-clip volume and monitor mute to <video>
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = activeClipVolume;
    video.muted = effectiveMuted;
  }, [activeClipVolume, effectiveMuted, activeAsset?.assetId]);

  // Keep <video> currentTime synced when scrubbing or switching clips
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeAsset || playbackError) return;

    const drift = Math.abs(video.currentTime - targetSourceTime);
    if (drift > 0.12) {
      try {
        video.currentTime = targetSourceTime;
      } catch {
        // Ignore seek before metadata is loaded; handled in onLoadedMetadata
      }
    }
  }, [targetSourceTime, activeAsset?.assetId, playbackError]);

  // Keep <video> play/pause synced with editor isPlaying state
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeAsset || playbackError) return;

    if (isPlaying && video.paused) {
      video.play().catch(() => {
        onPlayStateChange(false);
      });
    } else if (!isPlaying && !video.paused) {
      video.pause();
    }
  }, [isPlaying, activeAsset?.assetId, playbackError, onPlayStateChange]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = activeClipVolume;
    video.muted = effectiveMuted;
    video.currentTime = targetSourceTime;
    if (isPlaying) {
      video.play().catch(() => onPlayStateChange(false));
    }
  };

  const handleTimeUpdate = (e) => {
    const video = e.currentTarget;
    if (!isPlaying) return;

    if (!hasClips) {
      onTimeChange(video.currentTime);
      return;
    }

    if (!activeHit) {
      onPlayStateChange(false);
      return;
    }

    const { clip, index } = activeHit;
    const epsilon = 0.04;

    if (video.currentTime >= clip.sourceEnd - epsilon) {
      const nextClip = project.clips[index + 1];
      if (nextClip) {
        onTimeChange(nextClip.timelineStart);
        if (nextClip.assetId === clip.assetId) {
          video.currentTime = nextClip.sourceStart;
        }
      } else {
        video.pause();
        onTimeChange(totalDuration);
        onPlayStateChange(false);
      }
      return;
    }

    const nextTimelineTime =
      clip.timelineStart + Math.max(0, video.currentTime - clip.sourceStart);
    onTimeChange(Math.min(totalDuration, nextTimelineTime));
  };

  const togglePlay = () => {
    if (!activeAsset || playbackError) return;
    if (!isPlaying && totalDuration > 0 && timelineTime >= totalDuration - 0.05) {
      onTimeChange(0);
    }
    onPlayStateChange(!isPlaying);
  };

  const handleToggleMute = () => {
    if (onToggleMute) {
      onToggleMute();
    } else {
      setInternalMuted((prev) => !prev);
    }
  };

  return (
    <section className="flex-1 min-w-0 bg-canvas flex flex-col">
      {/* Preview Matte */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 bg-canvas overflow-hidden relative">
        {hasClips && activeHit && (
          <div className="absolute top-2 left-3 z-10 px-2 py-0.5 rounded-[3px] bg-elevated/90 border border-border-subtle text-[10px] font-mono text-text-secondary pointer-events-none flex items-center gap-1.5">
            <span>SEQ &middot; {activeHit.clip.title}</span>
            {activeClipMuted && (
              <span className="text-status-error">MUTED</span>
            )}
          </div>
        )}

        {!activeAsset ? (
          <div className="w-full max-w-2xl aspect-video bg-base border border-border-subtle flex flex-col items-center justify-center gap-1.5 select-none">
            <Film size={20} strokeWidth={1.5} className="text-text-muted" />
            <span className="text-[12px] text-text-secondary">
              No source media loaded
            </span>
            <span className="text-[11px] font-mono text-text-muted">
              Import a video in Media and click Add to Timeline
            </span>
          </div>
        ) : playbackError ? (
          <div className="w-full max-w-2xl aspect-video bg-base border border-status-warning/50 p-6 flex flex-col items-center justify-center text-center gap-2">
            <AlertTriangle
              size={20}
              strokeWidth={1.75}
              className="text-status-warning"
            />
            <p className="text-[12px] font-medium text-text-primary">
              Browser preview unavailable for this codec
            </p>
            <p className="text-[11px] text-text-secondary max-w-md">
              {playbackError} ({activeAsset.videoCodec.toUpperCase()},{' '}
              {activeAsset.width}&times;{activeAsset.height})
            </p>
          </div>
        ) : (
          <video
            key={activeAsset.assetId}
            ref={videoRef}
            src={mediaUrl}
            playsInline
            muted={effectiveMuted}
            preload="auto"
            onClick={togglePlay}
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => {
              if (!hasClips) onPlayStateChange(false);
            }}
            onError={() =>
              setPlaybackError(
                'Your browser cannot natively decode this container or video codec.'
              )
            }
            className="max-h-full max-w-full bg-black border border-border-subtle cursor-pointer"
          />
        )}

        {/* Live Subtitle Overlay (WEB-6) */}
        {activeAsset && !playbackError && activeCaption && (
          <div className="pointer-events-none absolute inset-x-8 bottom-6 flex justify-center z-10">
            <div className="max-w-[85%] rounded-[4px] bg-black/80 px-3.5 py-1.5 text-center text-[15px] font-semibold leading-snug text-white shadow-lg border border-white/10">
              {activeCaption.text}
            </div>
          </div>
        )}
      </div>

      {/* Scrub Bar */}
      <div className="h-3 shrink-0 bg-elevated border-t border-border-subtle px-3 flex items-center">
        <input
          type="range"
          min={0}
          max={totalDuration || 0}
          step={0.01}
          value={Math.min(timelineTime, totalDuration || 0)}
          disabled={!activeAsset || Boolean(playbackError)}
          onChange={(e) => {
            onPlayStateChange(false);
            onTimeChange(Number(e.target.value));
          }}
          aria-label="Preview scrubber"
          className="w-full h-1 accent-accent cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        />
      </div>

      {/* Transport Bar (36px) */}
      <div className="h-9 shrink-0 bg-elevated px-3 flex items-center justify-between gap-2">
        <div className="tabular-timecode text-[12px] text-text-primary">
          {formatTimecode(timelineTime, fps)}
          <span className="text-text-muted">
            {' '}
            / {formatTimecode(totalDuration, fps)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!activeAsset || Boolean(playbackError)}
            onClick={() => {
              onPlayStateChange(false);
              onTimeChange(0);
            }}
            title="Jump to start (Home)"
          >
            <SkipBack size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            disabled={!activeAsset || Boolean(playbackError)}
            onClick={togglePlay}
            title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / K)'}
          >
            {isPlaying ? (
              <Pause size={14} strokeWidth={1.75} />
            ) : (
              <Play size={14} strokeWidth={1.75} />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!activeAsset || Boolean(playbackError)}
            onClick={() => {
              onPlayStateChange(false);
              onTimeChange(totalDuration);
            }}
            title="Jump to end (End)"
          >
            <SkipForward size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!activeAsset || !activeAsset.hasAudio || Boolean(playbackError)}
            onClick={handleToggleMute}
            title={isMuted ? 'Unmute monitor (M)' : 'Mute monitor (M)'}
          >
            {effectiveMuted ? (
              <VolumeX size={14} strokeWidth={1.75} />
            ) : (
              <Volume2 size={14} strokeWidth={1.75} />
            )}
          </Button>
        </div>

        <div className="text-[11px] font-mono text-text-secondary">
          {activeAsset ? `${activeAsset.width}×${activeAsset.height} · FIT` : 'FIT'}
        </div>
      </div>
    </section>
  );
}