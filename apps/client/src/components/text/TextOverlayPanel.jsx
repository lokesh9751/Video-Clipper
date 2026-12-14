import {
  Bold,
  Clock,
  Italic,
  Plus,
  Trash2,
  Type,
  Underline,
} from 'lucide-react';
import { getTotalTimelineDuration } from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { COLOR_SWATCHES, STUDIO_FONTS } from '@/utils/captionStyles';
import { formatDuration } from '@/utils/formatters';

const TEXT_PRESETS = [
  {
    id: 'hook',
    label: 'Hook Title',
    defaults: {
      text: 'WAIT UNTIL THE END',
      x: 50,
      y: 18,
      fontFamily: 'Montserrat',
      fontSize: 42,
      color: '#ffffff',
      bgEnabled: true,
      bgColor: '#000000',
      bgOpacity: 85,
      bold: true,
      italic: false,
      underline: false,
      uppercase: true,
      outline: false,
    },
  },
  {
    id: 'lower-third',
    label: 'Lower Third',
    defaults: {
      text: 'Speaker Name · Creator',
      x: 50,
      y: 78,
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 26,
      color: '#ffffff',
      bgEnabled: true,
      bgColor: '#18181b',
      bgOpacity: 88,
      bold: true,
      italic: false,
      underline: false,
      uppercase: false,
      outline: false,
    },
  },
  {
    id: 'watermark',
    label: '@Handle',
    defaults: {
      text: '@yourchannel',
      x: 80,
      y: 10,
      fontFamily: 'JetBrains Mono',
      fontSize: 20,
      color: '#ffffff',
      bgEnabled: false,
      bgColor: '#000000',
      bgOpacity: 0,
      bold: false,
      italic: false,
      underline: false,
      uppercase: false,
      outline: true,
    },
  },
  {
    id: 'plain',
    label: 'Plain Text',
    defaults: {
      text: 'Add your text here',
      x: 50,
      y: 50,
      fontFamily: 'Inter',
      fontSize: 34,
      color: '#ffffff',
      bgEnabled: false,
      bgColor: '#000000',
      bgOpacity: 0,
      bold: true,
      italic: false,
      underline: false,
      uppercase: false,
      outline: true,
    },
  },
];

export function TextOverlayPanel({
  project,
  timelineTime,
  selectedOverlayId,
  onSelectOverlay,
  onSeek,
  onAddOverlay,
  onUpdateOverlay,
  onDeleteOverlay,
}) {
  const overlays = Array.isArray(project.textOverlays)
    ? project.textOverlays
    : [];
  const totalDuration = getTotalTimelineDuration(project.clips) || 10;
  const selected = overlays.find((o) => o.id === selectedOverlayId) || null;

  const handleQuickAdd = (preset) => {
    const start = Math.round(Math.max(0, Number(timelineTime) || 0) * 100) / 100;
    const defaultSpan = preset.id === 'watermark' ? totalDuration : 4;
    const end =
      Math.round(
        Math.min(
          Math.max(totalDuration, start + 1),
          preset.id === 'watermark' ? totalDuration : start + defaultSpan
        ) * 100
      ) / 100;

    onAddOverlay({
      ...preset.defaults,
      start: preset.id === 'watermark' ? 0 : start,
      end: Math.max(start + 0.5, end),
    });
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Quick Add Presets */}
      <div className="p-3 border-b border-border-subtle flex flex-col gap-2 shrink-0">
        <span className="text-[10px] font-mono uppercase text-text-muted">
          Add Text Layer
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          {TEXT_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              variant="secondary"
              size="compact"
              className="justify-start"
              onClick={() => handleQuickAdd(preset)}
            >
              <Plus size={12} />
              {preset.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Scrollable Layers + Inspector */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-4">
        {/* Layer List */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase text-text-muted">
            <span>Text Layers</span>
            <span>{overlays.length}</span>
          </div>

          {overlays.length === 0 ? (
            <div className="rounded-xl bg-canvas border border-dashed border-border-default p-4 text-center flex flex-col items-center gap-1.5">
              <Type size={16} className="text-text-muted" />
              <p className="text-[12px] font-medium text-text-primary">
                No text overlays yet
              </p>
              <p className="text-[11px] text-text-secondary">
                Add a Hook Title, Lower Third, or @Handle above.
              </p>
            </div>
          ) : (
            overlays.map((item) => {
              const isSelected = item.id === selectedOverlayId;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    onSelectOverlay(item.id);
                    onSeek(Number(item.start) || 0);
                  }}
                  className={`rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-elevated border-white/40'
                      : 'bg-canvas border-border-subtle hover:border-border-strong'
                  }`}
                >
                  <div className="min-w-0 flex flex-col gap-0.5">
                    <span className="text-[12px] font-medium text-text-primary truncate">
                      {item.text || '(Empty text)'}
                    </span>
                    <span className="tabular-timecode text-[10px] text-text-muted flex items-center gap-1">
                      <Clock size={9} />
                      {formatDuration(item.start)} &rarr; {formatDuration(item.end)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteOverlay(item.id);
                    }}
                    title="Delete text layer"
                    className="h-6 w-6 rounded-md text-text-muted hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Selected Text Editor */}
        {selected && (
          <div className="flex flex-col gap-3 pt-3 border-t border-border-subtle">
            <span className="text-[10px] font-mono uppercase text-text-muted">
              Edit Selected Text
            </span>

            {/* Content */}
            <textarea
              rows={2}
              value={selected.text}
              onChange={(e) =>
                onUpdateOverlay(selected.id, { text: e.target.value })
              }
              placeholder="Enter overlay text..."
              className="w-full rounded-lg bg-elevated border border-border-default focus:border-white/40 focus:outline-none p-2 text-[12px] text-text-primary resize-none"
            />

            {/* Timing */}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-mono uppercase text-text-muted">
                  Start (s)
                </span>
                <input
                  type="number"
                  step={0.1}
                  min={0}
                  max={Math.max(0, Number(selected.end) - 0.1)}
                  value={selected.start}
                  onChange={(e) =>
                    onUpdateOverlay(selected.id, {
                      start: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="h-7.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] tabular-timecode text-text-primary"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-mono uppercase text-text-muted">
                  End (s)
                </span>
                <input
                  type="number"
                  step={0.1}
                  min={Number(selected.start) + 0.1}
                  value={selected.end}
                  onChange={(e) =>
                    onUpdateOverlay(selected.id, {
                      end: Math.max(
                        Number(selected.start) + 0.1,
                        Number(e.target.value) || 0
                      ),
                    })
                  }
                  className="h-7.5 px-2 rounded-lg bg-elevated border border-border-default text-[11px] tabular-timecode text-text-primary"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={() =>
                onUpdateOverlay(selected.id, {
                  start: 0,
                  end: Math.round(totalDuration * 100) / 100,
                })
              }
              className="text-[11px] text-text-secondary hover:text-text-primary text-left underline underline-offset-2 cursor-pointer"
            >
              Show across entire video ({formatDuration(totalDuration)})
            </button>

            {/* Font */}
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-text-secondary">Font</span>
              <select
                value={selected.fontFamily || 'Plus Jakarta Sans'}
                onChange={(e) =>
                  onUpdateOverlay(selected.id, { fontFamily: e.target.value })
                }
                className="h-8 px-2 rounded-lg bg-elevated border border-border-default text-[12px] text-text-primary"
              >
                {STUDIO_FONTS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Bold / Italic / Underline / Uppercase */}
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onUpdateOverlay(selected.id, { bold: !selected.bold })
                }
                className={`h-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                  selected.bold
                    ? 'bg-white text-[#09090b] border-white'
                    : 'bg-elevated text-text-secondary border-border-subtle'
                }`}
              >
                <Bold size={13} strokeWidth={2.2} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateOverlay(selected.id, { italic: !selected.italic })
                }
                className={`h-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                  selected.italic
                    ? 'bg-white text-[#09090b] border-white'
                    : 'bg-elevated text-text-secondary border-border-subtle'
                }`}
              >
                <Italic size={13} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateOverlay(selected.id, {
                    underline: !selected.underline,
                  })
                }
                className={`h-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                  selected.underline
                    ? 'bg-white text-[#09090b] border-white'
                    : 'bg-elevated text-text-secondary border-border-subtle'
                }`}
              >
                <Underline size={13} />
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateOverlay(selected.id, {
                    uppercase: !selected.uppercase,
                  })
                }
                className={`h-8 rounded-lg border text-[11px] font-mono font-bold flex items-center justify-center cursor-pointer ${
                  selected.uppercase
                    ? 'bg-white text-[#09090b] border-white'
                    : 'bg-elevated text-text-secondary border-border-subtle'
                }`}
              >
                AA
              </button>
            </div>

            {/* Font Size */}
            <label className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-text-secondary">Size</span>
                <span className="tabular-timecode text-text-primary">
                  {selected.fontSize}px
                </span>
              </div>
              <input
                type="range"
                min={14}
                max={72}
                step={1}
                value={Number(selected.fontSize) || 34}
                onChange={(e) =>
                  onUpdateOverlay(selected.id, {
                    fontSize: Number(e.target.value),
                  })
                }
              />
            </label>

            {/* Text Color */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-text-secondary">
                  Text color
                </span>
                <input
                  type="color"
                  value={selected.color || '#ffffff'}
                  onChange={(e) =>
                    onUpdateOverlay(selected.id, { color: e.target.value })
                  }
                  className="h-6 w-8 rounded bg-transparent border border-border-default cursor-pointer"
                />
              </div>
              <div className="flex items-center gap-1.5">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() =>
                      onUpdateOverlay(selected.id, { color: hex })
                    }
                    className={`h-5 w-5 rounded-full border cursor-pointer ${
                      selected.color?.toLowerCase() === hex
                        ? 'border-white scale-110 ring-2 ring-white/30'
                        : 'border-white/20'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            {/* Background Fill */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-[11px] text-text-primary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(selected.bgEnabled)}
                    onChange={(e) =>
                      onUpdateOverlay(selected.id, {
                        bgEnabled: e.target.checked,
                      })
                    }
                    className="accent-white rounded"
                  />
                  Background fill
                </label>
                {selected.bgEnabled && (
                  <input
                    type="color"
                    value={selected.bgColor || '#000000'}
                    onChange={(e) =>
                      onUpdateOverlay(selected.id, { bgColor: e.target.value })
                    }
                    className="h-6 w-8 rounded bg-transparent border border-border-default cursor-pointer"
                  />
                )}
              </div>

              {selected.bgEnabled && (
                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[10px] text-text-secondary">
                    <span>Opacity</span>
                    <span className="tabular-timecode">
                      {selected.bgOpacity ?? 85}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    step={5}
                    value={Number(selected.bgOpacity ?? 85)}
                    onChange={(e) =>
                      onUpdateOverlay(selected.id, {
                        bgOpacity: Number(e.target.value),
                      })
                    }
                  />
                </label>
              )}
            </div>

            {/* Position X / Y */}
            <div className="flex flex-col gap-2 pt-2 border-t border-border-subtle">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase text-text-muted">
                  Position
                </span>
                <div className="flex items-center gap-1">
                  {[
                    { label: 'Top', x: 50, y: 16 },
                    { label: 'Mid', x: 50, y: 50 },
                    { label: 'Bot', x: 50, y: 82 },
                  ].map((pos) => (
                    <button
                      key={pos.label}
                      type="button"
                      onClick={() =>
                        onUpdateOverlay(selected.id, { x: pos.x, y: pos.y })
                      }
                      className="px-1.5 py-0.5 rounded bg-elevated border border-border-subtle text-[10px] text-text-secondary hover:text-text-primary cursor-pointer"
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-text-secondary">
                    X: {Math.round(selected.x ?? 50)}%
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={1}
                    value={Number(selected.x ?? 50)}
                    onChange={(e) =>
                      onUpdateOverlay(selected.id, {
                        x: Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[10px] text-text-secondary">
                    Y: {Math.round(selected.y ?? 20)}%
                  </span>
                  <input
                    type="range"
                    min={8}
                    max={92}
                    step={1}
                    value={Number(selected.y ?? 20)}
                    onChange={(e) =>
                      onUpdateOverlay(selected.id, {
                        y: Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}