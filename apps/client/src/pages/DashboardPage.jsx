import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/common/Button';
import {
  createProject,
  deleteProject,
  listProjects,
} from '@/services/projectsApi';
import { formatDuration } from '@/utils/formatters';

function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = await listProjects();
      setProjects(items);
    } catch (err) {
      setError(err.message || 'Could not load projects from database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const handleCreateProject = async () => {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const project = await createProject({ title: 'Untitled Project' });
      navigate(`/editor/${project.id}`);
    } catch (err) {
      setError(err.message || 'Could not create project.');
      setCreating(false);
    }
  };

  const handleDelete = async (projectId) => {
    try {
      await deleteProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err.message || 'Could not delete project.');
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      {/* Top Bar (40px) */}
      <header className="h-10 shrink-0 bg-elevated border-b border-border-subtle px-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Scissors size={16} strokeWidth={1.75} className="text-accent" />
          <span className="text-[13px] font-semibold tracking-tight">
            Video Clipper
          </span>
          <span className="text-[11px] font-mono text-text-muted px-1.5 py-0.5 rounded-[4px] bg-base border border-border-subtle">
            WEB-5
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="compact"
            disabled={loading}
            onClick={loadProjects}
            title="Refresh project list"
          >
            <RefreshCw
              size={13}
              strokeWidth={1.75}
              className={loading ? 'animate-spin' : ''}
            />
            Refresh
          </Button>
          <Button
            variant="primary"
            size="compact"
            disabled={creating}
            onClick={handleCreateProject}
          >
            {creating ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plus size={14} strokeWidth={1.75} />
            )}
            New Project
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-8 flex flex-col gap-5">
        <div className="flex items-end justify-between border-b border-border-subtle pb-3">
          <div>
            <h1 className="text-[18px] font-semibold leading-tight text-text-primary">
              Projects
            </h1>
            <p className="text-[12px] text-text-secondary mt-1">
              Persisted in MySQL. Select a project to resume editing or create a new timeline.
            </p>
          </div>
          <span className="text-[11px] font-mono text-text-muted">
            {projects.length} project{projects.length === 1 ? '' : 's'}
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[4px] border border-status-error/60 bg-elevated p-3 flex items-center gap-2 text-[12px] text-text-primary"
          >
            <AlertCircle size={15} className="text-status-error shrink-0" />
            <span className="flex-1">{error}</span>
          </div>
        )}

        {loading ? (
          <div className="border border-border-subtle bg-base rounded-[4px] p-10 flex items-center justify-center gap-2 text-[12px] text-text-secondary">
            <Loader2 size={15} className="animate-spin text-accent" />
            Loading projects...
          </div>
        ) : projects.length === 0 ? (
          <div className="border border-border-default bg-base rounded-[4px] p-8 flex flex-col items-center justify-center text-center gap-3">
            <div className="h-10 w-10 rounded-[4px] bg-elevated border border-border-subtle flex items-center justify-center text-text-secondary">
              <Film size={18} strokeWidth={1.75} />
            </div>
            <div>
              <p className="text-[13px] font-medium text-text-primary">
                No saved projects yet
              </p>
              <p className="text-[12px] text-text-secondary mt-1 max-w-md">
                Create a project to import footage, arrange clips on the timeline, and queue background FFmpeg renders.
              </p>
            </div>
            <Button
              variant="primary"
              size="standard"
              className="mt-1"
              disabled={creating}
              onClick={handleCreateProject}
            >
              <Plus size={14} strokeWidth={1.75} />
              Create First Project
            </Button>
          </div>
        ) : (
          <div className="border border-border-default bg-base rounded-[4px] overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="h-8 bg-elevated border-b border-border-subtle text-[10px] font-mono uppercase text-text-muted">
                  <th className="px-3 font-medium">Project</th>
                  <th className="px-3 font-medium w-24">Clips</th>
                  <th className="px-3 font-medium w-28">Duration</th>
                  <th className="px-3 font-medium w-40">Last Updated</th>
                  <th className="px-3 font-medium w-36 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-[12px]">
                {projects.map((proj) => {
                  const isConfirming = confirmDeleteId === proj.id;
                  return (
                    <tr
                      key={proj.id}
                      onClick={() => navigate(`/editor/${proj.id}`)}
                      className="h-11 hover:bg-interactive/60 cursor-pointer transition-colors duration-75"
                    >
                      <td className="px-3 font-medium text-text-primary">
                        <div className="flex items-center gap-2">
                          <Film
                            size={14}
                            strokeWidth={1.75}
                            className="text-text-secondary shrink-0"
                          />
                          <span className="truncate">{proj.title}</span>
                        </div>
                      </td>
                      <td className="px-3 tabular-timecode text-text-secondary">
                        {proj.clipCount}
                      </td>
                      <td className="px-3 tabular-timecode text-text-secondary">
                        {formatDuration(proj.totalDuration)}
                      </td>
                      <td className="px-3 text-[11px] font-mono text-text-secondary">
                        {formatTimestamp(proj.updatedAt)}
                      </td>
                      <td
                        className="px-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="compact"
                            onClick={() => navigate(`/editor/${proj.id}`)}
                          >
                            Open
                          </Button>
                          {isConfirming ? (
                            <Button
                              variant="primary"
                              size="compact"
                              onClick={() => handleDelete(proj.id)}
                            >
                              Confirm
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setConfirmDeleteId(proj.id)}
                              title="Delete project"
                            >
                              <Trash2
                                size={14}
                                strokeWidth={1.75}
                                className="text-text-secondary hover:text-status-error"
                              />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}