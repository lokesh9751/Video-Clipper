import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Clock,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import { CreateStudioView } from '@/pages/CreateStudioView';
import { ALLOWED_EXTENSIONS, resolveMediaUrl } from '@/services/assetsApi';
import { createProject } from '@/services/projectsApi';
import { formatDuration } from '@/utils/formatters';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

const PLACEHOLDERS = [
  'Drop a YouTube link',
  'Drop a Twitch VOD or clip link',
  'Drop a Kick link',
  'Drop a video link or upload',
];

function resolveTimestampMs(msVal, dateStr) {
  if (Number.isFinite(Number(msVal)) && Number(msVal) > 0) {
    return Number(msVal);
  }
  if (!dateStr) return null;
  const dt = new Date(dateStr);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

function formatRelativeDate(msVal, dateStr, nowMs) {
  const ts = resolveTimestampMs(msVal, dateStr);
  if (!ts) return 'Recently';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatExactDateTime(msVal, dateStr) {
  const ts = resolveTimestampMs(msVal, dateStr);
  if (!ts) return '';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function ProjectThumbnail({ src, title }) {
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  // Handles cached images & React StrictMode double-effect without resetting loaded to false
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
      setFailed(false);
    }
  }, [src]);

  if (!src || failed) {
    return (
      <div className="h-10 w-10 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-text-muted group-hover:text-text-primary group-hover:scale-105 transition-all">
        <Video size={18} strokeWidth={1.6} />
      </div>
    );
  }

  return (
    <>
      {!loaded && (
        <div className="absolute inset-0 bg-[#14141a] animate-pulse" />
      )}
      <img
        ref={imgRef}
        src={src}
        alt={title || 'Project thumbnail'}
        loading="lazy"
        decoding="async"
        onLoad={() => {
          setLoaded(true);
          setFailed(false);
        }}
        onError={() => setFailed(true)}
        className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-[1.03] ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/30" />
    </>
  );
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [projects, setProjects] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreatingBlank, setIsCreatingBlank] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [urlInput, setUrlInput] = useState('');
  const [placeholderIdx, setPlaceholderIdx] = useState(0);
  const [studioLaunch, setStudioLaunch] = useState(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPlaceholderIdx((i) => (i + 1) % PLACEHOLDERS.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  const loadProjects = async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/projects`);
      if (!res.ok) throw new Error('Failed to fetch projects');
      const data = await res.json();
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.projects)
          ? data.projects
          : [];
      setProjects(list);
      setNowMs(Date.now());
    } catch {
      setProjects([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
  }, []);

  const handleOpenBlankEditor = async () => {
    if (isCreatingBlank) return;
    setIsCreatingBlank(true);
    try {
      const created = await createProject({ title: 'Untitled Project' });
      navigate(`/editor/${created.id}`);
    } finally {
      setIsCreatingBlank(false);
    }
  };

  const handleDeleteProject = async (e, projectId) => {
    e.stopPropagation();
    try {
      await fetch(`${API_BASE_URL}/projects/${encodeURIComponent(projectId)}`, {
        method: 'DELETE',
      });
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
    } catch {
      // ignore
    }
  };

  const handleCommandSubmit = async (e) => {
    e.preventDefault();
    const trimmedUrl = urlInput.trim();
    if (trimmedUrl) {
      setStudioLaunch({
        recipeId: 'long-video',
        url: trimmedUrl,
        file: null,
      });
      return;
    }
    await handleOpenBlankEditor();
  };

  if (studioLaunch) {
    return (
      <CreateStudioView
        initialRecipeId={studioLaunch.recipeId}
        initialUrl={studioLaunch.url}
        initialFile={studioLaunch.file}
        onBack={() => {
          setStudioLaunch(null);
          loadProjects();
        }}
        onComplete={(projectId, opts) => {
          navigate(`/editor/${projectId}`, {
            state: { initialPanel: opts?.initialPanel || 'media' },
          });
        }}
      />
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-text-primary flex">
      {/* Main Scrollable Studio Canvas */}
      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="max-w-[1160px] mx-auto px-8 py-7 flex flex-col gap-10">
          {/* Top Header */}
          <header className="flex items-center justify-between gap-4">
            <span className="font-display text-[15px] font-bold tracking-tight text-text-primary">
              Just Clip It
            </span>
          </header>

          {/* Hero Command Bar */}
          <section className="flex flex-col items-center gap-6 pt-4">
            <div className="text-center flex flex-col gap-1.5">
              <h1 className="font-display text-[26px] sm:text-[30px] font-bold tracking-tight text-text-primary">
                Turn long videos into viral clips
              </h1>
              <p className="text-[13px] text-text-secondary">
                Paste a YouTube, Twitch, or Kick link — or drop a local file to auto-clip, caption, and export.
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_EXTENSIONS.join(',')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setStudioLaunch({
                    recipeId: 'long-video',
                    url: '',
                    file,
                  });
                }
                e.target.value = '';
              }}
              className="hidden"
            />

            <form
              onSubmit={handleCommandSubmit}
              className="w-full max-w-[760px] rounded-2xl bg-[#131317] border border-white/10 focus-within:border-white/25 p-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shadow-[var(--shadow-card)] transition-colors"
            >
              <div className="flex-1 flex items-center gap-2 px-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Upload local video file"
                  className="h-9 w-9 rounded-xl bg-elevated hover:bg-interactive border border-white/8 flex items-center justify-center text-text-secondary hover:text-text-primary shrink-0 transition-colors cursor-pointer"
                >
                  <Plus size={16} strokeWidth={2} />
                </button>
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={PLACEHOLDERS[placeholderIdx]}
                  className="flex-1 min-w-0 bg-transparent text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none py-2"
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={isCreatingBlank}
                className="shrink-0 px-6"
              >
                {isCreatingBlank && (
                  <Loader2 size={14} className="animate-spin" />
                )}
                Create video
              </Button>
            </form>
          </section>

          {/* Recent Projects Grid */}
          <section className="flex flex-col gap-3.5 pb-8">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-[15px] font-semibold text-text-primary">
                  Recent projects
                </h2>
                <span className="text-[11px] font-mono text-text-muted">
                  {projects.length}
                </span>
              </div>
            </div>

            {isLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-48 rounded-2xl bg-base border border-border-subtle animate-pulse"
                  />
                ))}
              </div>
            ) : projects.length === 0 ? (
              <div className="rounded-2xl bg-base border border-dashed border-border-default p-12 flex flex-col items-center text-center gap-3">
                <div className="h-11 w-11 rounded-2xl bg-elevated border border-border-subtle flex items-center justify-center text-text-muted">
                  <FolderOpen size={20} strokeWidth={1.6} />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="font-display text-[14px] font-semibold text-text-primary">
                    No projects yet
                  </p>
                  <p className="text-[12px] text-text-secondary max-w-[320px]">
                    Paste a link above or upload a local video to create your first project.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {projects.map((proj) => {
                  const clipCount = Number(
                    proj.clipCount ?? proj.clip_count ?? 0
                  );
                  const totalDur = Number(
                    proj.totalDuration ?? proj.total_duration ?? 0
                  );
                  const updatedAt = proj.updatedAt ?? proj.updated_at;
                  const createdAt = proj.createdAt ?? proj.created_at;
                  const updatedLabel = formatRelativeDate(
                    proj.updatedAtMs,
                    updatedAt,
                    nowMs
                  );
                  const createdExact = formatExactDateTime(
                    proj.createdAtMs,
                    createdAt
                  );
                  const updatedExact = formatExactDateTime(
                    proj.updatedAtMs,
                    updatedAt
                  );
                  const thumbSrc = proj.thumbnailUrl
                    ? resolveMediaUrl(proj.thumbnailUrl)
                    : null;

                  return (
                    <div
                      key={proj.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/editor/${proj.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/editor/${proj.id}`);
                        }
                      }}
                      className="group rounded-2xl bg-base hover:bg-elevated border border-border-subtle hover:border-border-strong overflow-hidden flex flex-col cursor-pointer transition-all"
                    >
                      <div className="aspect-video bg-[#0d0d11] border-b border-border-subtle relative flex items-center justify-center overflow-hidden">
                        <ProjectThumbnail
                          key={thumbSrc || proj.id}
                          src={thumbSrc}
                          title={proj.title}
                        />

                        <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-mono text-text-secondary">
                          {clipCount} clip{clipCount === 1 ? '' : 's'}
                        </span>

                        <span className="absolute bottom-2.5 right-2.5 z-10 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-mono tabular-timecode text-text-primary">
                          {formatDuration(totalDur)}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => handleDeleteProject(e, proj.id)}
                          title="Delete project & local media"
                          className="opacity-0 group-hover:opacity-100 absolute top-2.5 right-2.5 z-10 h-7 w-7 rounded-lg bg-black/75 backdrop-blur-sm hover:bg-red-500/80 border border-white/10 flex items-center justify-center text-text-secondary hover:text-white transition-all cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>

                      <div className="p-3.5 flex flex-col gap-1">
                        <div
                          title={proj.title}
                          className="text-[13px] font-semibold text-text-primary truncate"
                        >
                          {proj.title || 'Untitled Project'}
                        </div>
                        <div
                          title={
                            createdExact
                              ? `Created ${createdExact} · Updated ${updatedExact}`
                              : undefined
                          }
                          className="flex items-center justify-between gap-2 text-[11px] text-text-muted"
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <Clock size={11} className="shrink-0" />
                            <span>{updatedLabel}</span>
                          </span>
                          {createdExact && (
                            <span className="text-[10px] text-text-muted/80 truncate">
                              {createdExact}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}