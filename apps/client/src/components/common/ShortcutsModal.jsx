import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

const SHORTCUT_GROUPS = [
  {
    title: 'Playback',
    items: [
      { keys: ['Space', 'K'], label: 'Play / Pause (restarts at end)' },
      { keys: ['←', '→'], label: 'Nudge playhead 0.25s' },
      { keys: ['Shift', '← / →'], label: 'Jump 1 second' },
      { keys: ['Home', 'End'], label: 'Jump to start / end' },
      { keys: ['M'], label: 'Mute / Unmute monitor' },
    ],
  },
  {
    title: 'Timeline Editing',
    items: [
      { keys: ['V'], label: 'Select & move tool' },
      { keys: ['B'], label: 'Razor / Split tool (V, A, T)' },
      { keys: ['S'], label: 'Split at playhead' },
      { keys: ['N'], label: 'Toggle 0.25s grid snap' },
      { keys: ['Del'], label: 'Delete selected item' },
    ],
  },
  {
    title: 'Workspace',
    items: [
      { keys: ['C'], label: 'Toggle preview captions' },
      { keys: ['Ctrl', 'Z'], label: 'Undo' },
      { keys: ['Ctrl', 'Y'], label: 'Redo' },
      { keys: ['Ctrl', 'S'], label: 'Save project' },
      { keys: ['?'], label: 'Toggle this shortcuts panel' },
    ],
  },
];

export function ShortcutsModal({ isOpen, onClose }) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[520px] rounded-2xl bg-[#111114] border border-white/10 shadow-[var(--shadow-overlay)] overflow-hidden flex flex-col"
      >
        <header className="h-12 px-5 border-b border-border-subtle flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard size={15} className="text-white" />
            <h2 className="font-display text-[14px] font-semibold text-text-primary">
              Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="h-7 w-7 rounded-lg text-text-secondary hover:text-text-primary hover:bg-interactive flex items-center justify-center cursor-pointer"
          >
            <X size={15} />
          </button>
        </header>

        <div className="p-5 flex flex-col gap-5 max-h-[75vh] overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-2">
              <span className="text-[10px] font-mono uppercase text-text-muted">
                {group.title}
              </span>
              <div className="flex flex-col gap-1.5">
                {group.items.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-3 py-1 px-2.5 rounded-lg bg-canvas border border-border-subtle"
                  >
                    <span className="text-[12px] text-text-secondary">
                      {row.label}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {row.keys.map((k) => (
                        <kbd
                          key={k}
                          className="px-1.5 py-0.5 rounded-md bg-elevated border border-white/12 text-[10px] font-mono text-text-primary"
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
      </div>
    </div>
  );
}