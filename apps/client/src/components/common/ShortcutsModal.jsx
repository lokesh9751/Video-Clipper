import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { Button } from '@/components/common/Button';

const SHORTCUT_GROUPS = [
  {
    title: 'Playback & Navigation',
    items: [
      { keys: ['Space', 'K'], label: 'Play / Pause preview' },
      { keys: ['←', '→'], label: 'Step playhead 0.25s' },
      { keys: ['Shift', '←/→'], label: 'Jump playhead 1.0s' },
      { keys: ['Home', 'End'], label: 'Jump to sequence start / end' },
      { keys: ['M'], label: 'Mute / Unmute monitor' },
      { keys: ['C'], label: 'Toggle preview captions' },
    ],
  },
  {
    title: 'Timeline Editing',
    items: [
      { keys: ['V'], label: 'Select tool' },
      { keys: ['B'], label: 'Razor / Split tool' },
      { keys: ['S'], label: 'Split clip at playhead' },
      { keys: ['N'], label: 'Toggle 0.25s grid snap' },
      { keys: ['Del'], label: 'Delete selected clip' },
      { keys: ['Esc'], label: 'Clear selection / close modal' },
    ],
  },
  {
    title: 'Project & History',
    items: [
      { keys: ['Ctrl', 'S'], label: 'Save project to MySQL' },
      { keys: ['Ctrl', 'Z'], label: 'Undo' },
      { keys: ['Ctrl', 'Y'], label: 'Redo' },
      { keys: ['?'], label: 'Open / close shortcuts guide' },
    ],
  },
];

export function ShortcutsModal({ isOpen, onClose }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] rounded-[4px] bg-elevated border border-border-default shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden"
      >
        <header className="h-10 px-4 bg-base border-b border-border-subtle flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Keyboard size={14} strokeWidth={1.75} className="text-accent" />
            <h2
              id="shortcuts-modal-title"
              className="text-[13px] font-semibold tracking-tight text-text-primary"
            >
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="w-6 h-6 rounded-[3px] flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-interactive transition-colors"
          >
            <X size={15} strokeWidth={1.75} />
          </button>
        </header>

        <div className="p-4 flex flex-col gap-4 max-h-[75vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-1.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-text-muted">
                {group.title}
              </span>
              <div className="rounded-[4px] bg-base border border-border-subtle divide-y divide-border-subtle">
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="px-3 py-1.5 flex items-center justify-between gap-3 text-[12px]"
                  >
                    <span className="text-text-secondary">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded-[3px] bg-elevated border border-border-default text-[10px] font-mono text-text-primary"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <footer className="px-4 py-2.5 bg-base border-t border-border-subtle flex items-center justify-end">
          <Button variant="secondary" size="compact" onClick={onClose}>
            Done
          </Button>
        </footer>
      </div>
    </div>
  );
}