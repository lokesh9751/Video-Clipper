# AI Video Clipper — Design System Specification (v1)

> **Status:** Locked for WEB-1  
> **Reference Feel:** DaVinci Resolve, Premiere Pro, Final Cut Pro (purpose-built creative software, not a generic SaaS template).

---

## 1. Color Tokens

Built strictly around **Obsidian Black (`#111217`)**, **Ice Gray (`#DFE5EB`)**, and selective **Racing Red (`#EF233C`)**. Use layered dark surfaces and `1px` structural borders instead of cards or drop shadows.

### Surfaces & Borders

| Token | Hex / Value | Usage |
|---|---|---|
| `--bg-canvas` | `#0B0C10` | App frame, 2px panel gutters, video preview matte/letterbox |
| `--bg-base` | `#111217` | **Obsidian Black (core)** — primary panel backgrounds, timeline lanes |
| `--bg-elevated` | `#181A22` | Panel headers, top bar, toolbars, dropdowns, modals |
| `--bg-interactive` | `#21242E` | Inputs, secondary buttons, hover surfaces, inactive tabs |
| `--bg-active` | `#2A2E3B` | Pressed buttons, active non-accent toggles |
| `--border-subtle` | `#222530` | Track lane dividers, ruler ticks, internal separators |
| `--border-default` | `#2E3240` | Panel frames, input borders, secondary button borders |
| `--border-strong` | `#414759` | Focused inputs, hovered clip borders, panel resize handles |

### Text & Accent

| Token | Hex / Value | Usage |
|---|---|---|
| `--text-primary` | `#DFE5EB` | **Ice Gray (core)** — primary labels, active tabs, timecodes, headings |
| `--text-secondary` | `#9AA3B2` | Inactive tabs, inspector property labels, secondary metadata |
| `--text-muted` | `#636B7C` | Disabled states, placeholders, minor timeline ticks |
| `--accent-primary` | `#EF233C` | **Racing Red (core)** — playhead needle, primary Export CTA, active trim handle, selected clip outline |
| `--accent-hover` | `#D91E36` | Hover state on primary Racing Red buttons |
| `--accent-subtle` | `rgba(239, 35, 60, 0.14)` | Subtle row/clip selection tint without neon glow |

### Functional Status & Timeline Tracks

| Token | Hex | Usage |
|---|---|---|
| `--status-success` | `#2FA36B` | Completed exports, verified media probes |
| `--status-warning` | `#D99B26` | Unsaved changes, audio clipping, codec warnings |
| `--status-error` | `#E5484D` | Failed jobs, invalid files (always pair with an icon) |
| `--track-video` | `#243447` (border `#3A5472`) | Video clip blocks on timeline |
| `--track-audio` | `#1E3831` (border `#2F5E52`) | Audio track / waveform blocks |
| `--track-caption` | `#332B42` (border `#52446B`) | Caption / subtitle segments |
| `--origin-ai` | `#C98A2E` | Subtle 3px left-edge bar or micro-tag marking AI-origin clips |

---

## 2. Typography

- **UI Sans:** `Inter`, `system-ui`, `-apple-system`, `"Segoe UI"`, `sans-serif`
- **Monospace:** `JetBrains Mono`, `ui-monospace`, `Consolas`, `monospace`
- **Tabular Numerals:** Mandatory `font-variant-numeric: tabular-nums` on all timecodes (`00:04:12:18`), durations, FPS, resolutions, and keyboard shortcuts.

| Role | Size | Weight | Line Height | Usage |
|---|---|---|---|---|
| `micro` | `11px` | `500` | `1.2` | Timeline ruler ticks, shortcut badges, unit suffixes (`px`, `fps`) |
| `control` | `12px` | `500` | `1.3` | Default workspace text: buttons, tabs, inputs, inspector fields, clip labels |
| `body` | `13px` | `400` | `1.45` | Panel section headers, modal copy, transcript/caption editor rows |
| `heading-sm` | `14px` | `600` | `1.3` | Top bar project title, dialog titles |
| `heading-md` | `18px` | `600` | `1.25` | Dashboard view title (hard cap — no oversized SaaS hero headers) |

---

## 3. Geometry, Density & Spacing

- **Border Radius:**
  - Docked panels / workspace panes: `0px` (separated by `2px` `--bg-canvas` gutters / resize handles).
  - Buttons, inputs, tabs, timeline clip blocks: `4px`.
  - Modals, dropdown menus, tooltips: `6px`.
  - Never use `rounded-2xl` cards or pill-shaped primary buttons.
- **Control Heights:**
  - Top App Bar: `40px`
  - Panel Header Bar: `32px`
  - Compact Controls (toolbar / inspector buttons & inputs): `28px`
  - Standard Controls (modals / dashboard actions): `32px`
  - Timeline Tracks: `48px` (video), `36px` (audio), `28px` (captions)
- **Shadows:** None on docked panels. Single subtle shadow (`0 8px 24px rgba(0, 0, 0, 0.55)`) reserved strictly for floating modals, dropdowns, and context menus.

---

## 4. Workspace Architecture

### Editor View (Locked `100vh`, `overflow-hidden`)

```text
+-----------------------------------------------------------------------+
| Top Bar (40px): Projects | Project Name | Undo/Redo | Save | [Export] |
+----+------------------+---------------------------+-------------------+
|    | Left Panel       | Center Viewport           | Right Inspector   |
| R  | (280-320px)      | (flex-1, #0B0C10 matte)   | (260-300px)       |
| a  | Media / AI Clips |                           | Context-sensitive |
| i  | Captions / Audio | [Video Canvas]            | Clip / Transform  |
| l  |                  +---------------------------+ Caption / Audio   |
|    |                  | Transport Bar (36px)      | properties        |
+----+------------------+---------------------------+-------------------+
| Timeline Toolbar (32px): Select | Split | Snap | Zoom Slider          |
| Time Ruler + Multi-track Timeline (Bottom ~35-38% height, resizable)  |
+-----------------------------------------------------------------------+
```

- **Left Icon Rail (`44px`):** Switches the Left Panel between `Media`, `AI Clips`, `Captions`, and `Audio`. Clicking the active icon collapses the Left Panel to maximize preview space.
- **Dashboard View:** Uses the same dark surface hierarchy—compact project list/table or dense thumbnail grid with real metadata only (filename, resolution, duration, last modified, status) and a clean "New Project" action.

---

## 5. Interaction, Iconography & Anti-Slop Guardrails

- **Icons:** `lucide-react` at `1.75` stroke width (`14px` in inspector/inline controls, `16px` in toolbars and icon rail). Zero emojis.
- **Motion:** Functional feedback only (`100ms-150ms ease-out` on hovers, focus rings, and panel collapse). Zero floating animations, gradients, neon glows, or glassmorphism.
- **Accessibility:** Visible keyboard focus rings (`2px solid #DFE5EB` with `1px` offset) on `:focus-visible`.
- **No Dead Controls:** Every interactive control must either work or be explicitly `disabled` with a clear tooltip stating its target phase.