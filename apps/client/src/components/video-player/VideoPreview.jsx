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
import { Button } from '@/components/common/Button';
import { resolveMediaUrl } from '@/services/assetsApi';
import { formatTimecode } from '@/utils/formatters';

export function VideoPreview({ asset }) {
  const videoRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackError, setPlaybackError] = useState(null);

  const mediaUrl = asset ? resolveMediaUrl(asset.url) : '';
  const duration = asset?.duration || 0;
  const fps = asset?.fps || 30;

  // Reset playback state when switching assets
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setPlaybackError(null);
  }, [asset?.assetId]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video || !asset || playbackError) return;
    if (video.paused) {
      video.play().catch(() => {
        setPlaybackError('Browser could not start playback for this video.');
      });
    } else {
      video.pause();
    }
  };

  // Spacebar toggles play/pause when not typing in an input
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.code !== 'Space') return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      if (!asset) return;
      e.preventDefault();
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [asset]);

  const seekTo = (nextTime) => {
    const video = videoRef.current;
    if (!video || !asset) return;
    const clamped = Math.max(0, Math.min(duration, nextTime));
    video.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  return (
    <section className="flex-1 min-w-0 bg-canvas flex flex-col">
      {/* Preview Matte */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 bg-canvas overflow-hidden">
        {!asset ? (
          <div className="w-full max-w-2xl aspect-video bg-base border border-border-subtle flex flex-col items-center justify-center gap-1.5 select-none">
            <Film size={20} strokeWidth={1.5} className="text-text-muted" />
            <span className="text-[12px] text-text-secondary">
              No source media loaded
            </span>
            <span className="text-[11px] font-mono text-text-muted">
              Import a video in the Media panel to preview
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
              {playbackError} FFprobe still read its metadata ({asset.videoCodec.toUpperCase()}, {asset.width}&times;{asset.height}). For browser preview, use H.264 MP4 or WebM.
            </p>
          </div>
        ) : (
          <video
            key={asset.assetId}
            ref={videoRef}
            src={mediaUrl}
            playsInline
            preload="metadata"
            onClick={togglePlay}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() =>
              setPlaybackError(
                'Your browser cannot natively decode this container or video codec.'
              )
            }
            className="max-h-full max-w-full bg-black border border-border-subtle cursor-pointer"
          />
        )}
      </div>

      {/* Scrub Bar */}
      <div className="h-3 shrink-0 bg-elevated border-t border-border-subtle px-3 flex items-center">
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.01}
          value={Math.min(currentTime, duration || 0)}
          disabled={!asset || Boolean(playbackError)}
          onChange={(e) => seekTo(Number(e.target.value))}
          aria-label="Preview scrubber"
          className="w-full h-1 accent-accent cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        />
      </div>

      {/* Transport Bar (36px) */}
      <div className="h-9 shrink-0 bg-elevated px-3 flex items-center justify-between gap-2">
        <div className="tabular-timecode text-[12px] text-text-primary">
          {formatTimecode(currentTime, fps)}
          <span className="text-text-muted">
            {' '}
            / {formatTimecode(duration, fps)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!asset || Boolean(playbackError)}
            onClick={() => seekTo(0)}
            title="Jump to start"
          >
            <SkipBack size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="secondary"
            size="icon"
            disabled={!asset || Boolean(playbackError)}
            onClick={togglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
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
            disabled={!asset || Boolean(playbackError)}
            onClick={() => seekTo(duration)}
            title="Jump to end"
          >
            <SkipForward size={14} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!asset || !asset.hasAudio || Boolean(playbackError)}
            onClick={toggleMute}
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? (
              <VolumeX size={14} strokeWidth={1.75} />
            ) : (
              <Volume2 size={14} strokeWidth={1.75} />
            )}
          </Button>
        </div>

        <div className="text-[11px] font-mono text-text-secondary">
          {asset ? `${asset.width}×${asset.height} · FIT` : 'FIT'}
        </div>
      </div>
    </section>
  );
}