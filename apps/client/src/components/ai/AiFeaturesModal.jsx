import { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';
import { AiFeaturesPanel } from '@/components/ai/AiFeaturesPanel';

export function AiFeaturesModal({ isOpen, onClose, ...panelProps }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI Studio"
      onClick={() => onClose?.()}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1040px] h-[86vh] rounded-2xl bg-[#111114] border border-white/12 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between gap-3 shrink-0 bg-[#0d0d10]">
          <div className="flex items-center gap-2.5">
            <Sparkles size={16} className="text-amber-300" />
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-text-primary">
              AI Studio
            </h2>
            <span className="h-3.5 w-px bg-border-default" />
            <span className="text-[12px] text-text-muted">
              Auto-Highlights, Viral Clips &amp; Captions
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Studio"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center cursor-pointer"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-hidden bg-base">
          <AiFeaturesPanel {...panelProps} />
        </div>
      </div>
    </div>
  );
}