import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  Check,
  Italic,
  Mic,
  RotateCcw,
  Underline,
} from 'lucide-react';
import {
  CAPTION_SYNC_OPTIONS,
  CAPTION_TEMPLATES,
  COLOR_SWATCHES,
  DEFAULT_CAPTION_SYNC,
  STUDIO_FONTS,
  buildTextCssStyle,
  resolveEffectiveCaptionTheme,
} from '@/utils/captionStyles';

const POSITION_PRESETS = [
  { id: 'top', label: 'Top', icon: AlignVerticalJustifyStart, y: 14 },
  { id: 'middle', label: 'Middle', icon: AlignVerticalJustifyCenter, y: 50 },
  { id: 'bottom', label: 'Bottom', icon: AlignVerticalJustifyEnd, y: 84 },
];

export function CaptionStyleControls({
  settings,
  targetCaption = null,
  captionSync = DEFAULT_CAPTION_SYNC,
  onChangeCaptionSync,
  onPatchCaptionStyle,
  onResetCaptionStyleOverride,
}) {
  const theme = resolveEffectiveCaptionTheme(settings, targetCaption);
  const allEnabled = CAPTION_SYNC_OPTIONS.every(
    (opt) => captionSync[opt.key] !== false
  );
  const noneEnabled = CAPTION_SYNC_OPTIONS.every(
    (opt) => captionSync[opt.key] === false
  );
  const hasPerCaptionOverride = Boolean(
    targetCaption?.style && Object.keys(targetCaption.style).length > 0
  );

  const toggleAllSync = (checked) => {
    onChangeCaptionSync?.({
      position: checked,
      size: checked,
      font: checked,
      color: checked,
    });
  };

  const toggleSingleSync = (key, checked) => {
    onChangeCaptionSync?.({
      ...captionSync,
      [key]: checked,
    });
  };

  const patchTheme = (patch) => {
    onPatchCaptionStyle?.(patch, targetCaption?.id || null);
  };

  const applyTemplate = (tpl) => {
    const defaultY =
      tpl.style.position === 'top'
        ? 14
        : tpl.style.position === 'middle'
          ? 50
          : 84;
    onPatchCaptionStyle?.(
      {
        templateId: tpl.id,
        ...tpl.style,
        x: 50,
        y: defaultY,
        boxWidth: 86,
      },
      targetCaption?.id || null
    );
  };

  const resetStyle = () => {
    if (noneEnabled && targetCaption && onResetCaptionStyleOverride) {
      onResetCaptionStyleOverride(targetCaption.id);
      return;
    }
    const base =
      CAPTION_TEMPLATES.find((t) => t.id === theme.templateId) ||
      CAPTION_TEMPLATES[0];
    applyTemplate(base);
  };

  const wordSpacingVal = Number(theme.wordSpacing ?? 0.36);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-4">
      {/* Apply to All Captions — Granular Setting Selector */}
      <div className="rounded-xl bg-canvas border border-border-subtle p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-display text-[12px] font-semibold text-text-primary">
            Apply changes to all captions
          </span>
          <button
            type="button"
            onClick={() => toggleAllSync(!allEnabled)}
            className="text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
          >
            {allEnabled ? 'Uncheck all' : 'Select all'}
          </button>
        </div>

        <p className="text-[11px] leading-snug text-text-muted">
          Checked settings sync across all captions. Unchecked settings only change the selected caption.
        </p>

        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          {CAPTION_SYNC_OPTIONS.map((opt) => {
            const isChecked = captionSync[opt.key] !== false;
            return (
              <label
                key={opt.key}
                title={opt.description}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] cursor-pointer select-none transition-colors ${
                  isChecked
                    ? 'bg-elevated border-white/20 text-text-primary'
                    : 'bg-base border-border-subtle text-text-muted hover:text-text-secondary'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={(e) => toggleSingleSync(opt.key, e.target.checked)}
                  className="accent-amber-400 h-3 w-3 cursor-pointer shrink-0"
                />
                <span className="truncate">{opt.label}</span>
              </label>
            );
          })}
        </div>

        {!allEnabled && (
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-border-subtle text-[11px]">
            {targetCaption ? (
              <span className="text-amber-300 truncate">
                Editing: &ldquo;{targetCaption.text}&rdquo;
              </span>
            ) : (
              <span className="text-amber-400">
                Select a caption on the preview or timeline
              </span>
            )}

            {hasPerCaptionOverride && (
              <button
                type="button"
                onClick={() => onResetCaptionStyleOverride?.(targetCaption.id)}
                title="Clear custom overrides on this caption and inherit global style"
                className="shrink-0 text-text-secondary hover:text-white underline underline-offset-2 cursor-pointer"
              >
                Reset to global
              </button>
            )}
          </div>
        )}
      </div>

      {/* 1. Template Picker Grid */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-display text-[12px] font-semibold text-text-secondary tracking-tight">
            Caption templates
          </span>
          <button
            type="button"
            onClick={resetStyle}
            title="Reset caption style and position"
            className="text-[11px] text-text-muted hover:text-text-primary flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw size={10} />
            Reset
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {CAPTION_TEMPLATES.map((tpl) => {
            const isSelected = theme.templateId === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className={`rounded-xl border p-2 flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-elevated border-white ring-1 ring-white/20'
                    : 'bg-canvas border-border-subtle hover:border-border-strong'
                }`}
              >
                <div className="h-12 w-full rounded-lg bg-[#141418] border border-white/[0.05] flex items-center justify-center px-1.5 relative overflow-hidden">
                  {tpl.badge && (
                    <span className="absolute top-1 left-1 px-1.5 py-0.2 rounded bg-amber-400/20 border border-amber-400/40 text-[9px] font-semibold text-amber-300">
                      {tpl.badge}
                    </span>
                  )}
                  {isSelected && (
                    <span className="absolute top-1 right-1 h-3.5 w-3.5 rounded-full bg-white text-[#09090b] flex items-center justify-center">
                      <Check size={9} strokeWidth={3} />
                    </span>
                  )}

                  {tpl.style.wordHighlight ? (
                    <span
                      className="truncate max-w-full"
                      style={buildTextCssStyle(tpl.style, 0.32)}
                    >
                      <span style={{ color: tpl.style.highlightColor }}>
                        ACTIVE
                      </span>{' '}
                      <span>WORD</span>
                    </span>
                  ) : (
                    <span
                      className="truncate max-w-full"
                      style={buildTextCssStyle(tpl.style, 0.34)}
                    >
                      {tpl.sample}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-medium text-text-primary">
                  {tpl.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Real-Time Voice Sync Word Highlight */}
      <div className="flex flex-col gap-2.5 pt-3 border-t border-border-subtle">
        <label className="flex items-center gap-2 text-[12px] font-medium text-text-primary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(theme.wordHighlight)}
            onChange={(e) => patchTheme({ wordHighlight: e.target.checked })}
            className="accent-white rounded"
          />
          <Mic size={12} className="text-amber-400" />
          Real-time word highlight
        </label>

        {theme.wordHighlight && (
          <div className="rounded-xl bg-canvas border border-border-subtle p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-text-secondary">
                Spoken word color
              </span>
              <input
                type="color"
                value={theme.highlightColor || '#facc15'}
                onChange={(e) => patchTheme({ highlightColor: e.target.value })}
                className="h-6 w-8 rounded bg-transparent border border-border-default cursor-pointer"
              />
            </div>

            <div className="flex items-center gap-1.5">
              {['#facc15', '#4ade80', '#38bdf8', '#fb7185', '#f97316', '#ffffff'].map(
                (hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => patchTheme({ highlightColor: hex })}
                    className={`h-5 w-5 rounded-full border cursor-pointer ${
                      (theme.highlightColor || '#facc15').toLowerCase() === hex
                        ? 'border-white scale-110 ring-2 ring-white/30'
                        : 'border-white/20'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. Typography, Size & Word Spacing */}
      <div className="flex flex-col gap-2.5 pt-3 border-t border-border-subtle">
        <span className="font-display text-[12px] font-semibold text-text-secondary tracking-tight">
          Typography
        </span>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-text-secondary">Font</span>
          <select
            value={theme.fontFamily}
            onChange={(e) => patchTheme({ fontFamily: e.target.value })}
            className="h-8 px-2.5 rounded-lg bg-elevated border border-border-default text-[12px] text-text-primary"
          >
            {STUDIO_FONTS.map((font) => (
              <option key={font.id} value={font.id}>
                {font.label}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={() => patchTheme({ bold: !theme.bold })}
            title="Bold"
            className={`h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              theme.bold
                ? 'bg-white text-[#09090b] border-white'
                : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
            }`}
          >
            <Bold size={14} strokeWidth={2.2} />
          </button>

          <button
            type="button"
            onClick={() => patchTheme({ italic: !theme.italic })}
            title="Italic"
            className={`h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              theme.italic
                ? 'bg-white text-[#09090b] border-white'
                : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
            }`}
          >
            <Italic size={14} strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={() => patchTheme({ underline: !theme.underline })}
            title="Underline"
            className={`h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              theme.underline
                ? 'bg-white text-[#09090b] border-white'
                : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
            }`}
          >
            <Underline size={14} strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={() => patchTheme({ uppercase: !theme.uppercase })}
            title="Uppercase"
            className={`h-8 rounded-lg border text-[11px] font-bold flex items-center justify-center transition-colors cursor-pointer ${
              theme.uppercase
                ? 'bg-white text-[#09090b] border-white'
                : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
            }`}
          >
            AA
          </button>
        </div>

        <label className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-text-secondary">
              Size (or drag corners on video)
            </span>
            <span className="tabular-nums font-medium text-text-primary">
              {theme.fontSize}px
            </span>
          </div>
          <input
            type="range"
            min={14}
            max={96}
            step={1}
            value={Number(theme.fontSize) || 34}
            onChange={(e) => patchTheme({ fontSize: Number(e.target.value) })}
          />
        </label>

        {/* Word Spacing Slider */}
        <label className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-text-secondary">Word spacing</span>
            <span className="tabular-nums font-medium text-text-primary">
              {Math.round((wordSpacingVal / 0.36) * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0.18}
            max={0.9}
            step={0.02}
            value={wordSpacingVal}
            onChange={(e) =>
              patchTheme({ wordSpacing: Number(e.target.value) })
            }
          />
        </label>
      </div>

      {/* 4. Text Color & Background Color */}
      <div className="flex flex-col gap-3 pt-3 border-t border-border-subtle">
        <span className="font-display text-[12px] font-semibold text-text-secondary tracking-tight">
          Colors &amp; background
        </span>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-text-secondary">Text color</span>
            <input
              type="color"
              value={theme.color || '#ffffff'}
              onChange={(e) => patchTheme({ color: e.target.value })}
              className="h-6 w-8 rounded bg-transparent border border-border-default cursor-pointer"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {COLOR_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => patchTheme({ color: hex })}
                title={hex}
                className={`h-5 w-5 rounded-full border cursor-pointer transition-transform ${
                  theme.color?.toLowerCase() === hex
                    ? 'border-white scale-110 ring-2 ring-white/30'
                    : 'border-white/20 hover:scale-105'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-[11px] text-text-primary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(theme.bgEnabled)}
                onChange={(e) => patchTheme({ bgEnabled: e.target.checked })}
                className="accent-white rounded"
              />
              Background fill
            </label>

            {theme.bgEnabled && (
              <input
                type="color"
                value={theme.bgColor || '#000000'}
                onChange={(e) => patchTheme({ bgColor: e.target.value })}
                className="h-6 w-8 rounded bg-transparent border border-border-default cursor-pointer"
              />
            )}
          </div>

          {theme.bgEnabled && (
            <label className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[11px] text-text-secondary">
                <span>Background opacity</span>
                <span className="tabular-nums font-medium">
                  {theme.bgOpacity ?? 80}%
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={100}
                step={5}
                value={Number(theme.bgOpacity ?? 80)}
                onChange={(e) =>
                  patchTheme({ bgOpacity: Number(e.target.value) })
                }
              />
            </label>
          )}
        </div>

        <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(theme.outline)}
            onChange={(e) => patchTheme({ outline: e.target.checked })}
            className="accent-white rounded"
          />
          Text outline / stroke
        </label>
      </div>

      {/* 5. Position Presets + Direct Drag Sync */}
      <div className="flex flex-col gap-1.5 pt-3 border-t border-border-subtle">
        <div className="flex items-center justify-between">
          <span className="font-display text-[12px] font-semibold text-text-secondary tracking-tight">
            Position (or drag on preview)
          </span>
          {theme.x != null && theme.y != null && (
            <span className="tabular-nums text-[11px] text-text-muted">
              {Math.round(theme.x)}%, {Math.round(theme.y)}%
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {POSITION_PRESETS.map(({ id, label, icon: Icon, y }) => (
            <button
              key={id}
              type="button"
              onClick={() => patchTheme({ position: id, x: 50, y })}
              className={`h-8 rounded-lg border text-[11px] font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                (theme.position || 'bottom') === id &&
                (theme.x == null || Math.abs(theme.x - 50) < 1)
                  ? 'bg-white text-[#09090b] border-white'
                  : 'bg-elevated text-text-secondary border-border-subtle hover:border-border-strong'
              }`}
            >
              <Icon size={12} />
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}