import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  AudioLines,
  Captions,
  Download,
  Film,
  Magnet,
  MousePointer2,
  Redo2,
  Save,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Panel } from '@/components/common/Panel';
import { MediaBin } from '@/components/media/MediaBin';
import { VideoPreview } from '@/components/video-player/VideoPreview';
import {
  formatAspectRatio,
  formatBitrate,
  formatDuration,
  formatFileSize,
} from '@/utils/formatters';

const RAIL_ITEMS = [
  { id: 'media', label: 'Media', icon: Film, phase: 'WEB-2' },
  { id: 'ai', label: 'AI Clips', icon: Sparkles, phase: 'WEB-7' },
  { id: 'captions', label: 'Captions', icon: Captions, phase: 'WEB-6' },
  { id: 'audio', label: 'Audio', icon: AudioLines, phase: 'WEB-3' },
];

const TRACKS = [
  {
    id: 'V1',
    label: 'V1',
    type: 'video',
    height: 'h-12',
    badgeClass: 'text-text-primary bg-track-video border-track-video-border',
  },
  {
    id: 'A1',
    label: 'A1',
    type: 'audio',
    height: 'h-9',
    badgeClass: 'text-text-primary bg-track-audio border-track-audio-border',
  },
  {
    id: 'C1',
    label: 'C1',
    type: 'caption',
    height: 'h-7',
    badgeClass: 'text-text-primary bg-track-caption border-track-caption-border',
  },
];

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

export default function EditorPage() {
  const navigate = useNavigate();
  const [projectTitle, setProjectTitle] = useState('Untitled Project');
  const [activePanel, setActivePanel] = useState('media');
  const [activeTool, setActiveTool] = useState('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [zoom, setZoom] = useState(100);

  // WEB-2: Imported source assets & active preview selection
  const [assets, setAssets] = useState([]);
  const [activeAssetId, setActiveAssetId] = useState(null);

  const activeAsset =
    assets.find((item) => item.assetId === activeAssetId) || null;

  const handleAssetAdded = (newAsset) => {
    setAssets((prev) => [newAsset, ...prev]);
    setActiveAssetId(newAsset.assetId);
  };

  const handleRailClick = (panelId) => {
    setActivePanel((current) => (current === panelId ? null : panelId));
  };

  const activeRailItem = RAIL_ITEMS.find((item) => item.id === activePanel);
  const tickCount = Math.max(8, Math.round((zoom / 100) * 16));

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-text-primary flex flex-col gap-[2px]">
      {/* 1. Top App Bar (40px) */}
      <header className="h-10 shrink-0 bg-elevated px-3 flex items-center justify-between gap-4 border-b border-border-subtle">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            variant="ghost"
            size="compact"
            onClick={() => navigate('/')}
            title="Back to Projects"
          >
            <ArrowLeft size={14} strokeWidth={1.75} />
            Projects
          </Button>
          <span className="h-4 w-px bg-border-default" />
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => setProjectTitle(e.target.value)}
            aria-label="Project title"
            className="h-7 px-2 rounded-[4px] bg-transparent hover:bg-interactive focus:bg-interactive border border-transparent focus:border-border-strong text-[13px] font-semibold text-text-primary w-52 truncate"
          />
        </div>

        {/* Center Undo/Redo */}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled
            title="Undo (Ctrl+Z) — available in WEB-3"
          >
            <Undo2 size={15} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled
            title="Redo (Ctrl+Y) — available in WEB-3"
          >
            <Redo2 size={15} strokeWidth={1.75} />
          </Button>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="compact"
            disabled
            title="Save project — available in WEB-5"
          >
            <Save size={14} strokeWidth={1.75} />
            Save
          </Button>
          <Button
            variant="primary"
            size="compact"
            disabled
            title="FFmpeg MP4 Export — available in WEB-4"
          >
            <Download size={14} strokeWidth={1.75} />
            Export
          </Button>
        </div>
      </header>

      {/* 2. Middle Workspace Row */}
      <div className="flex-1 min-h-0 flex gap-[2px]">
        {/* Left Icon Rail (44px) */}
        <nav
          aria-label="Workspace panels"
          className="w-11 shrink-0 bg-elevated flex flex-col items-center py-2 gap-1"
        >
          {RAIL_ITEMS.map(({ id, label, icon: Icon }) => {
            const isActive = activePanel === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleRailClick(id)}
                title={`${label}${isActive ? ' (click to collapse)' : ''}`}
                className={`relative w-8 h-8 rounded-[4px] flex items-center justify-center transition-colors duration-100 ${
                  isActive
                    ? 'bg-active text-text-primary'
                    : 'text-text-secondary hover:text-text-primary hover:bg-interactive'
                }`}
              >
                {isActive && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-accent rounded-r" />
                )}
                <Icon size={16} strokeWidth={1.75} />
              </button>
            );
          })}
        </nav>

        {/* Collapsible Left Panel (280px) */}
        {activeRailItem && (
          <Panel
            title={activeRailItem.label}
            headerRight={
              <span className="text-[10px] font-mono text-text-muted">
                {activeRailItem.phase}
              </span>
            }
            className="w-70 shrink-0"
          >
            {activeRailItem.id === 'media' ? (
              <MediaBin
                assets={assets}
                activeAssetId={activeAssetId}
                onSelectAsset={setActiveAssetId}
                onAssetAdded={handleAssetAdded}
              />
            ) : (
              <div className="p-4 h-full flex flex-col items-center justify-center text-center gap-2">
                <p className="text-[12px] font-medium text-text-primary">
                  {activeRailItem.label} panel ready
                </p>
                <p className="text-[11px] text-text-secondary max-w-[200px]">
                  {activeRailItem.id === 'ai' &&
                    'AI highlight suggestions with source timestamps and editorial scores arrive in WEB-7.'}
                  {activeRailItem.id === 'captions' &&
                    'faster-whisper transcripts and editable subtitle segments arrive in WEB-6.'}
                  {activeRailItem.id === 'audio' &&
                    'Track levels and audio controls will connect to the timeline in WEB-3.'}
                </p>
              </div>
            )}
          </Panel>
        )}

        {/* Center Video Preview Viewport */}
        <VideoPreview asset={activeAsset} />

        {/* Right Inspector Panel (272px) */}
        <Panel
          title="Inspector"
          headerRight={
            <SlidersHorizontal
              size={13}
              strokeWidth={1.75}
              className="text-text-muted"
            />
          }
          className="w-68 shrink-0"
        >
          {activeAsset ? (
            <div className="p-3 flex flex-col gap-3">
              <div>
                <div className="text-[10px] font-mono uppercase text-text-muted mb-1">
                  Source Media (FFprobe)
                </div>
                <MetadataRow label="File" value={activeAsset.name} />
                <MetadataRow
                  label="Duration"
                  value={`${formatDuration(activeAsset.duration)} (${activeAsset.duration}s)`}
                />
                <MetadataRow
                  label="Resolution"
                  value={`${activeAsset.width} × ${activeAsset.height}`}
                />
                <MetadataRow
                  label="Aspect"
                  value={formatAspectRatio(activeAsset.width, activeAsset.height)}
                />
                <MetadataRow
                  label="Frame Rate"
                  value={activeAsset.fps ? `${activeAsset.fps} fps` : '—'}
                />
                <MetadataRow
                  label="Video Codec"
                  value={activeAsset.videoCodec.toUpperCase()}
                />
                <MetadataRow
                  label="Audio"
                  value={
                    activeAsset.hasAudio
                      ? (activeAsset.audioCodec || 'yes').toUpperCase()
                      : 'None'
                  }
                />
                <MetadataRow
                  label="Bitrate"
                  value={formatBitrate(activeAsset.bitrate)}
                />
                <MetadataRow
                  label="File Size"
                  value={formatFileSize(activeAsset.sizeBytes)}
                />
              </div>
            </div>
          ) : (
            <div className="p-4 h-full flex flex-col items-center justify-center text-center gap-1.5">
              <p className="text-[12px] font-medium text-text-secondary">
                Nothing selected
              </p>
              <p className="text-[11px] text-text-muted max-w-[190px]">
                Import or select a source video to inspect its FFprobe metadata.
              </p>
            </div>
          )}
        </Panel>
      </div>

      {/* 3. Bottom Multi-Track Timeline Frame (~34% height) */}
      <section className="h-[34%] min-h-[210px] shrink-0 bg-base flex flex-col">
        {/* Timeline Toolbar (32px) */}
        <div className="h-8 shrink-0 bg-elevated border-b border-border-subtle px-3 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <Button
              variant={activeTool === 'select' ? 'toggleActive' : 'ghost'}
              size="compact"
              onClick={() => setActiveTool('select')}
              title="Select Tool (V)"
            >
              <MousePointer2 size={13} strokeWidth={1.75} />
              Select
            </Button>
            <Button
              variant={activeTool === 'split' ? 'toggleActive' : 'ghost'}
              size="compact"
              onClick={() => setActiveTool('split')}
              title="Razor / Split Tool (B)"
            >
              <Scissors size={13} strokeWidth={1.75} />
              Split
            </Button>

            <span className="h-4 w-px bg-border-default mx-1" />

            <Button
              variant={snapEnabled ? 'toggleActive' : 'ghost'}
              size="compact"
              onClick={() => setSnapEnabled((s) => !s)}
              title="Toggle timeline snapping (N)"
            >
              <Magnet size={13} strokeWidth={1.75} />
              Snap
            </Button>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setZoom((z) => Math.max(50, z - 25))}
              title="Zoom out timeline"
            >
              <ZoomOut size={14} strokeWidth={1.75} />
            </Button>
            <input
              type="range"
              min="50"
              max="200"
              step="25"
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              aria-label="Timeline zoom"
              className="w-24 accent-accent cursor-pointer"
            />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setZoom((z) => Math.min(200, z + 25))}
              title="Zoom in timeline"
            >
              <ZoomIn size={14} strokeWidth={1.75} />
            </Button>
            <span className="tabular-timecode text-[11px] text-text-secondary w-9 text-right">
              {zoom}%
            </span>
          </div>
        </div>

        {/* Timeline Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <div className="w-20 shrink-0 bg-elevated border-r border-border-subtle flex flex-col">
            <div className="h-6 border-b border-border-subtle px-2 flex items-center text-[10px] font-mono text-text-muted">
              TRACKS
            </div>
            {TRACKS.map((track) => (
              <div
                key={track.id}
                className={`${track.height} border-b border-border-subtle px-2 flex items-center justify-between`}
              >
                <span
                  className={`text-[11px] font-mono font-medium px-1.5 py-0.5 rounded-[3px] border ${track.badgeClass}`}
                >
                  {track.label}
                </span>
              </div>
            ))}
          </div>

          <div className="flex-1 min-w-0 relative overflow-x-auto bg-base">
            <div
              className="pointer-events-none absolute top-0 bottom-0 left-12 z-10 flex flex-col items-center"
              aria-hidden="true"
            >
              <div className="w-2.5 h-2.5 bg-accent rounded-b-[2px]" />
              <div className="w-px flex-1 bg-accent" />
            </div>

            <div className="h-6 border-b border-border-subtle flex items-end select-none">
              {Array.from({ length: tickCount }).map((_, idx) => (
                <div
                  key={idx}
                  className="shrink-0 w-24 border-l border-border-subtle pl-1.5 pb-0.5 tabular-timecode text-[10px] text-text-muted"
                >
                  00:{String(idx * 5).padStart(2, '0')}
                </div>
              ))}
            </div>

            {TRACKS.map((track) => (
              <div
                key={track.id}
                className={`${track.height} border-b border-border-subtle flex items-center px-16`}
              >
                {track.id === 'V1' && (
                  <span className="text-[11px] text-text-muted select-none">
                    Timeline clips will render here in WEB-3
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}