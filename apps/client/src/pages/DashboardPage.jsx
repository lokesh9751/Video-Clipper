import { useNavigate } from 'react-router-dom';
import { Film, FolderOpen, Plus, Scissors } from 'lucide-react';
import { Button } from '@/components/common/Button';

export default function DashboardPage() {
  const navigate = useNavigate();

  const handleCreateDraft = () => {
    navigate('/editor/local-draft');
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
            WEB-1
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="compact"
            disabled
            title="Project import arrives in WEB-5 (Project persistence)"
          >
            <FolderOpen size={14} strokeWidth={1.75} />
            Import Project
          </Button>
          <Button variant="primary" size="compact" onClick={handleCreateDraft}>
            <Plus size={14} strokeWidth={1.75} />
            New Project
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-8 flex flex-col gap-6">
        <div className="flex items-end justify-between border-b border-border-subtle pb-3">
          <div>
            <h1 className="text-[18px] font-semibold leading-tight text-text-primary">
              Projects
            </h1>
            <p className="text-[12px] text-text-secondary mt-1">
              Local workspace shell. Database persistence and project history will be connected in WEB-5.
            </p>
          </div>
        </div>

        {/* Empty State */}
        <div className="border border-border-default bg-base rounded-[4px] p-8 flex flex-col items-center justify-center text-center gap-3">
          <div className="h-10 w-10 rounded-[4px] bg-elevated border border-border-subtle flex items-center justify-center text-text-secondary">
            <Film size={18} strokeWidth={1.75} />
          </div>
          <div>
            <p className="text-[13px] font-medium text-text-primary">
              No saved projects yet
            </p>
            <p className="text-[12px] text-text-secondary mt-1 max-w-md">
              Open a blank workspace to inspect the editor layout. Video import and FFprobe metadata extraction are scheduled for WEB-2.
            </p>
          </div>
          <Button
            variant="primary"
            size="standard"
            className="mt-1"
            onClick={handleCreateDraft}
          >
            <Plus size={14} strokeWidth={1.75} />
            Open Editor Workspace
          </Button>
        </div>
      </main>
    </div>
  );
}