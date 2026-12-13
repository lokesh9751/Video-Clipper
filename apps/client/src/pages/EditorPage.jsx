import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  AudioLines,
  Captions,
  Download,
  Film,
  Redo2,
  Save,
  SlidersHorizontal,
  Sparkles,
  Undo2,
} from 'lucide-react';
import {
  addClipFromAsset,
  canRedo,
  canUndo,
  createHistoryState,
  createProjectDocument,
  deleteClip,
  getTotalTimelineDuration,
  pushHistory,
  redoHistory,
  registerAsset,
  reorderClip,
  splitClipAtTimelineTime,
  trimClip,
  undoHistory,
  updateClipTitle,
} from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { Panel } from '@/components/common/Panel';
import { MediaBin } from '@/components/media/MediaBin';
import { VideoPreview } from '@/components/video-player/VideoPreview';
import { Timeline } from '@/components/timeline/Timeline';
import { ClipInspector } from '@/components/clip-editor/ClipInspector';
import { ExportModal } from '@/components/export/ExportModal';
import { fetchAssets } from '@/services/assetsApi';

const RAIL_ITEMS = [
  { id: 'media', label: 'Media', icon: Film, phase: 'WEB-2' },
  { id: 'ai', label: 'AI Clips', icon: Sparkles, phase: 'WEB-7' },
  { id: 'captions', label: 'Captions', icon: Captions, phase: 'WEB-6' },
  { id: 'audio', label: 'Audio', icon: AudioLines, phase: 'WEB-3' },
];

export default function EditorPage() {
  const navigate = useNavigate();

  // Shared project document wrapped in undo/redo history
  const [history, setHistory] = useState(() =>
    createHistoryState(createProjectDocument({ title: 'Untitled Project' }))
  );
  const project = history.present;

  // Draft state while actively dragging trim handles (committed on pointerup)
  const [trimDraftProject, setTrimDraftProject] = useState(null);
  const activeProject = trimDraftProject || project;
  const trimDraftRef = useRef(null);

  const [activePanel, setActivePanel] = useState('media');
  const [activeTool, setActiveTool] = useState('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [zoom, setZoom] = useState(100);

  const [activeAssetId, setActiveAssetId] = useState(null);
  const [selectedClipId, setSelectedClipId] = useState(null);
  const [timelineTime, setTimelineTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);  

  const assetsList = Object.values(activeProject.assets);
  const activeAsset = activeAssetId ? activeProject.assets[activeAssetId] : null;
  const selectedIndex = activeProject.clips.findIndex(
    (c) => c.id === selectedClipId
  );
  const selectedClip =
    selectedIndex >= 0 ? activeProject.clips[selectedIndex] : null;

  const commitProject = useCallback((updater) => {
    setHistory((prev) => {
      const next = updater(prev.present);
      return pushHistory(prev, next);
    });
  }, []);

  const handleUndo = useCallback(() => {
    setIsPlaying(false);
    setHistory((prev) => undoHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setIsPlaying(false);
    setHistory((prev) => redoHistory(prev));
  }, []);

  const handleAssetAdded = (newAsset) => {
    setHistory((prev) => ({
      ...prev,
      present: registerAsset(prev.present, newAsset),
    }));
    setActiveAssetId(newAsset.assetId);
  };

  const handleAddToTimeline = (asset) => {
    commitProject((prev) => addClipFromAsset(prev, asset));
    setActiveAssetId(asset.assetId);
  };

  const handleSplitAtTime = useCallback(
    (time) => {
      setIsPlaying(false);
      let createdId = null;
      setHistory((prev) => {
        const res = splitClipAtTimelineTime(prev.present, time);
        createdId = res.createdClipId;
        return pushHistory(prev, res.project);
      });
      if (createdId) setSelectedClipId(createdId);
    },
    []
  );

  const handleTrimClip = useCallback(
    (clipId, range) => {
      setIsPlaying(false);
      commitProject((prev) => trimClip(prev, clipId, range));
    },
    [commitProject]
  );

  const handleTrimPreview = useCallback(
    (clipId, range) => {
      setIsPlaying(false);
      const next = trimClip(project, clipId, range);
      trimDraftRef.current = next;
      setTrimDraftProject(next);
    },
    [project]
  );

  const handleTrimCommit = useCallback(() => {
    const finalDraft = trimDraftRef.current;
    trimDraftRef.current = null;
    setTrimDraftProject(null);
    if (finalDraft && finalDraft !== project) {
      setHistory((prev) => pushHistory(prev, finalDraft));
    }
  }, [project]);

  const handleReorderClip = useCallback(
    (clipId, toIndex) => {
      setIsPlaying(false);
      commitProject((prev) => reorderClip(prev, clipId, toIndex));
    },
    [commitProject]
  );

  const handleDeleteClip = useCallback(
    (clipId) => {
      setIsPlaying(false);
      commitProject((prev) => deleteClip(prev, clipId));
      setSelectedClipId((curr) => (curr === clipId ? null : curr));
    },
    [commitProject]
  );

  const handleUpdateClipTitle = useCallback(
    (clipId, title) => {
      setHistory((prev) => ({
        ...prev,
        present: updateClipTitle(prev.present, clipId, title),
      }));
    },
    []
  );

  // Hydrate Source Bin with previously uploaded media from the API
useEffect(() => {
  let active = true;
  fetchAssets()
    .then((serverAssets) => {
      if (!active || serverAssets.length === 0) return;
      setHistory((prev) => {
        let nextProject = prev.present;
        for (const asset of serverAssets) {
          if (!nextProject.assets[asset.assetId]) {
            nextProject = registerAsset(nextProject, asset);
          }
        }
        return { ...prev, present: nextProject };
      });
    })
    .catch(() => {
      // Non-fatal if API is offline on initial load
    });
  return () => {
    active = false;
  };
}, []);

  // Clamp playhead if sequence shrinks after trim/delete/undo
  useEffect(() => {
    const total = getTotalTimelineDuration(activeProject.clips);
    if (activeProject.clips.length > 0 && timelineTime > total) {
      setTimelineTime(total);
    }
  }, [activeProject.clips, timelineTime]);

  // Global NLE keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isTyping) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (activeProject.clips.length > 0 || activeAsset) {
          setIsPlaying((p) => !p);
        }
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'b') {
        setActiveTool('split');
      } else if (e.key.toLowerCase() === 'n') {
        setSnapEnabled((s) => !s);
      } else if (e.key.toLowerCase() === 's') {
        handleSplitAtTime(timelineTime);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedClipId
      ) {
        e.preventDefault();
        handleDeleteClip(selectedClipId);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeProject.clips.length,
    activeAsset,
    timelineTime,
    selectedClipId,
    handleUndo,
    handleRedo,
    handleSplitAtTime,
    handleDeleteClip,
  ]);

  const handleRailClick = (panelId) => {
    setActivePanel((current) => (current === panelId ? null : panelId));
  };

  const activeRailItem = RAIL_ITEMS.find((item) => item.id === activePanel);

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
            value={project.title}
            onChange={(e) =>
              setHistory((prev) => ({
                ...prev,
                present: { ...prev.present, title: e.target.value },
              }))
            }
            aria-label="Project title"
            className="h-7 px-2 rounded-[4px] bg-transparent hover:bg-interactive focus:bg-interactive border border-transparent focus:border-border-strong text-[13px] font-semibold text-text-primary w-52 truncate"
          />
        </div>

        {/* Center Undo/Redo */}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            disabled={!canUndo(history)}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={15} strokeWidth={1.75} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={!canRedo(history)}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={15} strokeWidth={1.75} />
          </Button>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <Button
  variant="primary"
  size="compact"
  disabled={activeProject.clips.length === 0}
  onClick={() => {
    setIsPlaying(false);
    setIsExportOpen(true);
  }}
  title={
    activeProject.clips.length === 0
      ? 'Add at least one clip to the timeline to export'
      : 'Export sequence as MP4'
  }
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
                assets={assetsList}
                activeAssetId={activeAssetId}
                onSelectAsset={(id) => {
                  setActiveAssetId(id);
                  setSelectedClipId(null);
                }}
                onAssetAdded={handleAssetAdded}
                onAddToTimeline={handleAddToTimeline}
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
                    'Linked source audio appears on A1. Volume & mixing controls expand in later phases.'}
                </p>
              </div>
            )}
          </Panel>
        )}

        {/* Center Video Preview Viewport */}
        <VideoPreview
          project={activeProject}
          fallbackAsset={activeAsset}
          timelineTime={timelineTime}
          isPlaying={isPlaying}
          onTimeChange={setTimelineTime}
          onPlayStateChange={setIsPlaying}
        />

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
          <ClipInspector
            selectedClip={selectedClip}
            selectedIndex={selectedIndex}
            totalClips={activeProject.clips.length}
            sourceAsset={
              selectedClip
                ? activeProject.assets[selectedClip.assetId]
                : activeAsset
            }
            timelineTime={timelineTime}
            onUpdateTitle={handleUpdateClipTitle}
            onTrimClip={handleTrimClip}
            onReorderClip={handleReorderClip}
            onDeleteClip={handleDeleteClip}
          />
        </Panel>
      </div>

      {/* 3. Bottom Interactive Multi-Track Timeline */}
      <Timeline
        project={activeProject}
        timelineTime={timelineTime}
        selectedClipId={selectedClipId}
        activeTool={activeTool}
        snapEnabled={snapEnabled}
        zoom={zoom}
        onSelectTool={setActiveTool}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        onZoomChange={setZoom}
        onSeek={(nextTime) => {
          setIsPlaying(false);
          setTimelineTime(nextTime);
        }}
        onSelectClip={setSelectedClipId}
        onSplitAtTime={handleSplitAtTime}
        onTrimPreview={handleTrimPreview}
        onTrimCommit={handleTrimCommit}
        onReorderClip={handleReorderClip}
        onDeleteClip={handleDeleteClip}
      />
      <ExportModal
  project={activeProject}
  isOpen={isExportOpen}
  onClose={() => setIsExportOpen(false)}
/>
    </div>
  );
}