import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Captions,
  Check,
  Download,
  Film,
  Keyboard,
  Loader2,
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
import { ShortcutsModal } from '@/components/common/ShortcutsModal';
import { MediaBin } from '@/components/media/MediaBin';
import { CaptionsPanel } from '@/components/captions/CaptionsPanel';
import { AiClipsPanel } from '@/components/ai/AiClipsPanel';
import { AudioPanel } from '@/components/audio/AudioPanel';
import { VideoPreview } from '@/components/video-player/VideoPreview';
import { Timeline } from '@/components/timeline/Timeline';
import { ClipInspector } from '@/components/clip-editor/ClipInspector';
import { ExportModal } from '@/components/export/ExportModal';
import { fetchAssets } from '@/services/assetsApi';
import {
  createProject,
  getProject,
  saveProject,
} from '@/services/projectsApi';
import { getTranscript } from '@/services/transcriptsApi';

const RAIL_ITEMS = [
  { id: 'media', label: 'Media', icon: Film, phase: 'WEB-2' },
  { id: 'ai', label: 'AI Clips', icon: Sparkles, phase: 'WEB-7' },
  { id: 'captions', label: 'Captions', icon: Captions, phase: 'WEB-6' },
  { id: 'audio', label: 'Audio', icon: AudioLines, phase: 'WEB-8' },
];

export default function EditorPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();

  const [history, setHistory] = useState(() =>
    createHistoryState(
      createProjectDocument({
        id: projectId || 'local-draft',
        title: 'Untitled Project',
      })
    )
  );
  const project = history.present;
  const projectRef = useRef(project);
  projectRef.current = project;

  const [isLoadingProject, setIsLoadingProject] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const lastSavedJsonRef = useRef('');

  const [trimDraftProject, setTrimDraftProject] = useState(null);
  const activeProject = trimDraftProject || project;
  const trimDraftRef = useRef(null);

  const [activePanel, setActivePanel] = useState('media');
  const [activeTool, setActiveTool] = useState('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [zoom, setZoom] = useState(100);

  const [activeAssetId, setActiveAssetId] = useState(null);
  const [selectedClipId, setSelectedClipId] = useState(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState(null);
  const [showCaptions, setShowCaptions] = useState(true);
  const [isPreviewMuted, setIsPreviewMuted] = useState(false);
  const [timelineTime, setTimelineTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);

  const isDirty =
    !isLoadingProject &&
    Boolean(lastSavedJsonRef.current) &&
    JSON.stringify(project) !== lastSavedJsonRef.current;

  // Warn before closing tab or refreshing with unsaved edits
  useEffect(() => {
    if (!isDirty) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Load project from MySQL & hydrate ONLY this project's scoped Source Bin
  useEffect(() => {
    let active = true;

    async function bootstrap() {
      setIsLoadingProject(true);
      setLoadError(null);

      try {
        if (!projectId || projectId === 'local-draft') {
          const created = await createProject({ title: 'Untitled Project' });
          if (active) {
            navigate(`/editor/${created.id}`, { replace: true });
          }
          return;
        }

        const [loadedProject, scopedAssets] = await Promise.all([
          getProject(projectId),
          fetchAssets(projectId).catch(() => []),
        ]);

        if (!active) return;

        const scopedMap = {};
        for (const asset of scopedAssets) {
          scopedMap[asset.assetId] = asset;
        }
        for (const clip of loadedProject.clips || []) {
          if (loadedProject.assets?.[clip.assetId] && !scopedMap[clip.assetId]) {
            scopedMap[clip.assetId] = loadedProject.assets[clip.assetId];
          }
        }

        const hydrated = {
          ...loadedProject,
          assets: scopedMap,
          captions: Array.isArray(loadedProject.captions)
            ? loadedProject.captions
            : [],
        };

        lastSavedJsonRef.current = JSON.stringify(hydrated);
        setHistory(createHistoryState(hydrated));
        setSelectedClipId(null);
        setSelectedCaptionId(null);
        setTimelineTime(0);

        const firstAssetId =
          hydrated.clips[0]?.assetId || Object.keys(hydrated.assets)[0] || null;
        setActiveAssetId(firstAssetId);
      } catch (err) {
        if (active) {
          setLoadError(err.message || 'Could not load project.');
        }
      } finally {
        if (active) {
          setIsLoadingProject(false);
        }
      }
    }

    bootstrap();
    return () => {
      active = false;
    };
  }, [projectId, navigate]);

  const handleSave = useCallback(async () => {
    if (!project.id || project.id === 'local-draft' || isSaving) return project;
    setIsSaving(true);
    setSaveError(null);
    try {
      const res = await saveProject(project.id, project);
      const savedDoc = {
        ...res.project,
        captions: Array.isArray(res.project.captions)
          ? res.project.captions
          : project.captions || [],
      };
      lastSavedJsonRef.current = JSON.stringify(savedDoc);
      setHistory((prev) => ({ ...prev, present: savedDoc }));
      return savedDoc;
    } catch (err) {
      setSaveError(err.message || 'Save failed.');
      throw err;
    } finally {
      setIsSaving(false);
    }
  }, [project, isSaving]);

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

  const appendHighlightClips = useCallback(
    async (asset, highlightList, { syncCaptions = true } = {}) => {
      if (!asset || !Array.isArray(highlightList) || highlightList.length === 0) {
        return;
      }

      const transcript = syncCaptions
        ? await getTranscript(asset.assetId).catch(() => null)
        : null;
      const segments = Array.isArray(transcript?.segments)
        ? transcript.segments
        : [];

      let next = registerAsset(projectRef.current, asset);
      const appendedCaptions = [];
      let capCounter = 1;
      let firstAddedClip = null;

      for (const hl of highlightList) {
        next = addClipFromAsset(next, asset);
        const rawAdded = next.clips[next.clips.length - 1];
        if (!rawAdded) continue;

        next = trimClip(next, rawAdded.id, {
          sourceStart: Number(hl.start) || 0,
          sourceEnd: Number(hl.end) || asset.duration,
        });
        next = updateClipTitle(next, rawAdded.id, hl.title || asset.name);

        next = {
          ...next,
          clips: next.clips.map((c) =>
            c.id === rawAdded.id ? { ...c, origin: 'ai' } : c
          ),
        };

        const finalClip = next.clips.find((c) => c.id === rawAdded.id);
        if (!finalClip) continue;
        if (!firstAddedClip) firstAddedClip = finalClip;

        if (syncCaptions && segments.length > 0) {
          const cStart = Number(finalClip.sourceStart ?? 0);
          const cEnd = Number(finalClip.sourceEnd ?? asset.duration);
          const tStart = Number(finalClip.timelineStart ?? 0);

          for (const seg of segments) {
            const sStart = Number(seg.start ?? 0);
            const sEnd = Number(seg.end ?? 0);
            if (sEnd <= cStart || sStart >= cEnd) continue;

            const overlapStart = Math.max(sStart, cStart);
            const overlapEnd = Math.min(sEnd, cEnd);
            if (overlapEnd - overlapStart < 0.08) continue;

            const text = String(seg.text || '').trim();
            if (!text) continue;

            appendedCaptions.push({
              id: `cap_${Date.now().toString(36)}_${capCounter++}`,
              clipId: finalClip.id,
              assetId: asset.assetId,
              start: Math.round((tStart + (overlapStart - cStart)) * 1000) / 1000,
              end: Math.round((tStart + (overlapEnd - cStart)) * 1000) / 1000,
              text,
            });
          }
        }
      }

      if (appendedCaptions.length > 0) {
        const existingCaptions = Array.isArray(next.captions)
          ? next.captions
          : [];
        next = {
          ...next,
          captions: [...existingCaptions, ...appendedCaptions].sort(
            (a, b) => a.start - b.start
          ),
        };
      }

      setHistory((prev) => pushHistory(prev, next));
      setActiveAssetId(asset.assetId);
      if (firstAddedClip) {
        setSelectedClipId(firstAddedClip.id);
        setIsPlaying(false);
        setTimelineTime(Number(firstAddedClip.timelineStart) || 0);
      }
    },
    []
  );

  const handleAddHighlight = useCallback(
    (asset, highlight, opts) => appendHighlightClips(asset, [highlight], opts),
    [appendHighlightClips]
  );

  const handleAddAllHighlights = useCallback(
    (asset, highlights, opts) => appendHighlightClips(asset, highlights, opts),
    [appendHighlightClips]
  );

  const handleSplitAtTime = useCallback((time) => {
    setIsPlaying(false);
    let createdId = null;
    setHistory((prev) => {
      const res = splitClipAtTimelineTime(prev.present, time);
      createdId = res.createdClipId;
      return pushHistory(prev, res.project);
    });
    if (createdId) setSelectedClipId(createdId);
  }, []);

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

  const handleUpdateClipTitle = useCallback((clipId, title) => {
    setHistory((prev) => ({
      ...prev,
      present: updateClipTitle(prev.present, clipId, title),
    }));
  }, []);

  // Per-clip audio handlers (WEB-8)
  const handleUpdateClipAudio = useCallback((clipId, patch) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        clips: prev.present.clips.map((clip) =>
          clip.id === clipId ? { ...clip, ...patch } : clip
        ),
      },
    }));
  }, []);

  const handleResetAllAudio = useCallback(() => {
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((clip) => ({
        ...clip,
        volume: 1,
        muted: false,
      })),
    }));
  }, [commitProject]);

  // Caption handlers
  const handleReplaceCaptions = useCallback(
    (nextCaptions) => {
      commitProject((prev) => ({ ...prev, captions: nextCaptions }));
      setSelectedCaptionId(nextCaptions[0]?.id || null);
    },
    [commitProject]
  );

  const handleUpdateCaption = useCallback((captionId, patch) => {
    setHistory((prev) => {
      const existing = Array.isArray(prev.present.captions)
        ? prev.present.captions
        : [];
      const updated = existing
        .map((cap) => (cap.id === captionId ? { ...cap, ...patch } : cap))
        .sort((a, b) => a.start - b.start);
      return {
        ...prev,
        present: { ...prev.present, captions: updated },
      };
    });
  }, []);

  const handleAddCaption = useCallback(
    (atTime) => {
      const total = getTotalTimelineDuration(activeProject.clips);
      const start = Math.round(Math.max(0, Number(atTime) || 0) * 1000) / 1000;
      const end =
        Math.round(
          Math.min(total > start ? total : start + 2.5, start + 2.5) * 1000
        ) / 1000;

      const newCap = {
        id: `cap_${Date.now().toString(36)}`,
        start,
        end: Math.max(start + 0.5, end),
        text: 'New caption',
      };

      commitProject((prev) => {
        const list = Array.isArray(prev.captions) ? prev.captions : [];
        return {
          ...prev,
          captions: [...list, newCap].sort((a, b) => a.start - b.start),
        };
      });
      setSelectedCaptionId(newCap.id);
    },
    [activeProject.clips, commitProject]
  );

  const handleDeleteCaption = useCallback(
    (captionId) => {
      commitProject((prev) => ({
        ...prev,
        captions: (prev.captions || []).filter((c) => c.id !== captionId),
      }));
      setSelectedCaptionId((curr) => (curr === captionId ? null : curr));
    },
    [commitProject]
  );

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
      const isTyping =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave().catch(() => {});
        return;
      }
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

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((open) => !open);
        return;
      }

      if (isExportOpen || isShortcutsOpen) return;

      const total =
        activeProject.clips.length > 0
          ? getTotalTimelineDuration(activeProject.clips)
          : activeAsset?.duration || 0;

      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (activeProject.clips.length > 0 || activeAsset) {
          setIsPlaying((p) => !p);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.25;
        setIsPlaying(false);
        setTimelineTime((t) => Math.max(0, Math.round((t - step) * 100) / 100));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.25;
        setIsPlaying(false);
        setTimelineTime((t) =>
          Math.min(total, Math.round((t + step) * 100) / 100)
        );
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setTimelineTime(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setTimelineTime(total);
      } else if (e.key.toLowerCase() === 'm') {
        setIsPreviewMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'c') {
        setShowCaptions((v) => !v);
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'b') {
        setActiveTool('split');
      } else if (e.key.toLowerCase() === 'n') {
        setSnapEnabled((s) => !s);
      } else if (e.key.toLowerCase() === 's') {
        handleSplitAtTime(timelineTime);
      } else if (e.key === 'Escape') {
        setSelectedClipId(null);
        setSelectedCaptionId(null);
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
    activeProject.clips,
    activeAsset,
    timelineTime,
    selectedClipId,
    isExportOpen,
    isShortcutsOpen,
    handleSave,
    handleUndo,
    handleRedo,
    handleSplitAtTime,
    handleDeleteClip,
  ]);

  const handleRailClick = (panelId) => {
    setActivePanel((current) => (current === panelId ? null : panelId));
  };

  const activeRailItem = RAIL_ITEMS.find((item) => item.id === activePanel);

  if (isLoadingProject) {
    return (
      <div className="h-screen w-screen bg-canvas text-text-primary flex items-center justify-center gap-2 text-[12px]">
        <Loader2 size={16} className="animate-spin text-accent" />
        Loading project workspace...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="h-screen w-screen bg-canvas text-text-primary flex flex-col items-center justify-center gap-3 p-4">
        <div className="flex items-center gap-2 text-status-error text-[13px] font-medium">
          <AlertCircle size={16} />
          {loadError}
        </div>
        <Button variant="secondary" size="standard" onClick={() => navigate('/')}>
          <ArrowLeft size={14} />
          Back to Projects
        </Button>
      </div>
    );
  }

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
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded-[3px] border ${
              saveError
                ? 'text-status-error border-status-error/50 bg-base'
                : isDirty
                  ? 'text-status-warning border-status-warning/40 bg-base'
                  : 'text-text-muted border-border-subtle bg-base'
            }`}
            title={saveError || undefined}
          >
            {saveError ? 'Save Error' : isDirty ? 'Unsaved' : 'Saved'}
          </span>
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
            variant="ghost"
            size="icon"
            onClick={() => setIsShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
          >
            <Keyboard size={15} strokeWidth={1.75} />
          </Button>
          <Button
            variant="secondary"
            size="compact"
            disabled={isSaving || !isDirty}
            onClick={() => handleSave().catch(() => {})}
            title="Save project to MySQL (Ctrl+S)"
          >
            {isSaving ? (
              <Loader2 size={14} className="animate-spin" />
            ) : isDirty ? (
              <Save size={14} strokeWidth={1.75} />
            ) : (
              <Check size={14} strokeWidth={1.75} className="text-status-success" />
            )}
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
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
                projectId={project.id}
                assets={assetsList}
                activeAssetId={activeAssetId}
                onSelectAsset={(id) => {
                  setActiveAssetId(id);
                  setSelectedClipId(null);
                }}
                onAssetAdded={handleAssetAdded}
                onAddToTimeline={handleAddToTimeline}
              />
            ) : activeRailItem.id === 'captions' ? (
              <CaptionsPanel
                project={activeProject}
                timelineTime={timelineTime}
                selectedCaptionId={selectedCaptionId}
                showCaptions={showCaptions}
                onToggleShowCaptions={() => setShowCaptions((v) => !v)}
                onSelectCaption={setSelectedCaptionId}
                onSeek={(nextTime) => {
                  setIsPlaying(false);
                  setTimelineTime(nextTime);
                }}
                onReplaceCaptions={handleReplaceCaptions}
                onUpdateCaption={handleUpdateCaption}
                onAddCaption={handleAddCaption}
                onDeleteCaption={handleDeleteCaption}
              />
            ) : activeRailItem.id === 'ai' ? (
              <AiClipsPanel
                assets={assetsList}
                activeAssetId={activeAssetId}
                timelineClips={activeProject.clips}
                onAddHighlight={handleAddHighlight}
                onAddAllHighlights={handleAddAllHighlights}
              />
            ) : (
              <AudioPanel
                project={activeProject}
                selectedClipId={selectedClipId}
                isPreviewMuted={isPreviewMuted}
                onTogglePreviewMute={() => setIsPreviewMuted((m) => !m)}
                onSelectClip={setSelectedClipId}
                onSeek={(nextTime) => {
                  setIsPlaying(false);
                  setTimelineTime(nextTime);
                }}
                onUpdateClipAudio={handleUpdateClipAudio}
                onResetAllAudio={handleResetAllAudio}
              />
            )}
          </Panel>
        )}

        <VideoPreview
          project={activeProject}
          fallbackAsset={activeAsset}
          timelineTime={timelineTime}
          isPlaying={isPlaying}
          showCaptions={showCaptions}
          isMuted={isPreviewMuted}
          onToggleMute={() => setIsPreviewMuted((m) => !m)}
          onTimeChange={setTimelineTime}
          onPlayStateChange={setIsPlaying}
        />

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
        selectedCaptionId={selectedCaptionId}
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
        onSelectCaption={(id) => {
          setSelectedCaptionId(id);
          setActivePanel('captions');
        }}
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
        onEnsureSaved={isDirty ? handleSave : undefined}
      />

      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />
    </div>
  );
}