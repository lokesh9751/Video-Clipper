# AI Video Clipper — Project Context & AI Handoff

> **Purpose:** This document is the portable source of truth for the AI Video Clipper project. Give it to any new AI assistant before asking it to continue development. The assistant should read this document first, follow its decisions, and update the progress/status sections as work is completed.
>
> **Last updated:** 2026-12-13  
> **Project name:** Not decided yet  
> **Repository status:** No repository or implementation has been established in this planning conversation.  
> **Overall status:** Planning and architecture decisions only; no implementation phase is complete.

---

## 1. Instructions for the next AI assistant

You are helping build an AI-powered video clipper with two releases: a web application first, then a Windows desktop application.

Before giving implementation advice or changing code:

1. Read this entire context document.
2. Treat decisions listed as **Decided** as settled unless the user explicitly changes them.
3. Treat items listed as **Proposed / Not yet decided** as recommendations, not requirements.
4. Do not ask the user to repeat information already recorded here.
5. Work phase by phase. Do not silently skip ahead or claim a phase is complete merely because a UI mockup exists.
6. Give honest progress reports that distinguish implemented, tested, partially implemented, blocked, and not started.
7. Keep Web and Windows Desktop progress separate, and track shared code separately where useful.
8. Avoid generic AI-generated SaaS UI patterns. The user strongly dislikes “AI slop”; the interface must feel like serious creative/video-editing software.
9. Preserve the product's established color palette and design rules.
10. When significant project decisions or implementation status change, update this document (or provide a clearly marked replacement/update for it) so it remains useful as a cross-AI handoff.

Do not claim to have edited a repository, run tests, or completed a feature unless you actually have access to the code and have done so.

## 2. Product vision

Build a video editing product that combines:

- **Manual video editing**, where the user chooses footage, trims and arranges clips, edits captions, adjusts framing, and exports a finished video.
- **AI-assisted clipping**, where AI analyses long-form video, finds interesting moments, proposes short clips, generates captions/titles, and can later assist with vertical reframing.

The product should feel like a combination of a capable manual video editor and an AI highlight-finding assistant. AI proposes; the user remains in control. AI-generated clips must be editable using the same editor as manually created clips.

### Product principles

- Manual editing must be useful even if AI is unavailable.
- AI suggestions must be editable, not locked outputs.
- Original video files must remain untouched.
- Editing must be non-destructive: save edit instructions/project data and render only on export.
- Use one shared editing model and project format across web and desktop.
- The web version is developed first. The Windows desktop version is developed second, reusing as much web/editor code as practical.
- The UI must be intentionally designed for this product, not generated from a generic SaaS template.

### Product name and business model

Not decided. Do not invent a final brand name, pricing, subscription model, target market, or monetization strategy.

## 3. Release strategy: two versions

### Version 1 — Web application (build first)

A browser-based product. Users upload videos, process them on hosted infrastructure, edit the suggested or manually selected clips in the browser, and export the result.

**Intended stack:**

- Frontend: React + Vite + Tailwind CSS
- Frontend language: JavaScript (the user prefers JavaScript where practical; do not introduce TypeScript without a clear reason and agreement)
- Backend API: Node.js + Express
- AI service: Python + FastAPI
- Video processing: FFmpeg + FFprobe
- Speech transcription: faster-whisper as the initial candidate
- Scene detection: PySceneDetect as the initial candidate
- Image/face processing: OpenCV and/or a suitable face-detection model, later phase
- Database: MySQL
- Background jobs: Redis + BullMQ
- File storage: local disk for development; object/S3-compatible storage for hosted deployment
- Job progress: WebSocket or another suitable live-progress mechanism

**Expected web capabilities:**

- Dashboard and project management
- Video upload and metadata extraction
- Video preview/player
- Manual timeline editing
- Clip trimming, splitting, arranging, merging where supported
- Non-destructive project saving
- FFmpeg export
- AI transcription and word-level timestamps
- AI highlight/clip suggestions
- Editable captions
- Custom prompt-based clip discovery
- Later: face tracking, smart reframing, animated captions, more advanced editing

### Version 2 — Windows desktop application (build after web)

A standalone Windows application. Reuse the React editor and shared project/editor logic. Use Tauri 2 rather than Electron.

**Intended stack:**

- Desktop shell: Tauri 2
- Desktop integration: Rust commands and secure Tauri APIs
- UI: reuse the React + Vite frontend
- Local rendering: FFmpeg/FFprobe executables
- Local AI: Python AI service packaged or distributed as a sidecar (for example, PyInstaller packaging may be evaluated)
- Local metadata/project storage: SQLite or project files
- Optional cloud account/sync/AI: can use the same hosted web APIs later

**Expected desktop capabilities:**

- Native file picker and local file access
- Local project storage
- Local FFmpeg processing
- Local AI processing where supported by hardware
- Option to use cloud AI/processing if designed and implemented
- Windows installer and update/distribution plan

**Important:** Tauri is chosen for its generally smaller application packaging footprint and native integration. Do not promise that Tauri automatically makes video rendering or AI inference faster than Electron. FFmpeg/AI performance depends mainly on processing implementation and hardware. Tauri uses the system WebView2 runtime on Windows, so real memory/startup behaviour should be measured rather than assumed.

## 4. Shared architecture

Use a monorepo/workspace structure so the web and desktop apps can share the editor, contracts, and media/project logic.

### Architectural separation

Keep these concerns independent:

1. **UI/editor:** React components, editor state, timeline, previews, user controls.
2. **Project document:** Platform-independent representation of source media and edits.
3. **Processing adapter:** Chooses remote/cloud processing for web or local processing for desktop.
4. **Rendering engine:** Turns project instructions into a final video using FFmpeg.
5. **AI pipeline:** Transcription, candidate generation, highlight selection, scene analysis, optional visual analysis.

The React editor should not need to know whether processing is local or remote. It should call a common interface and receive consistent results.

### High-level architecture

**Web path:**

React UI → Express API → job queue (Redis/BullMQ) → worker → Python AI service and/or FFmpeg → MySQL/object storage → progress/result to React.

**Desktop path:**

React UI → Tauri invoke/commands → Rust services → local FFmpeg and/or Python AI sidecar → local project/files → progress/result to React.

Use a shared project schema and shared editor logic so a project can eventually move between web and desktop. Cloud sync/cross-device migration is a later capability and should not be falsely claimed until implemented and tested.

### Suggested monorepo structure

```text
ai-video-clipper/
├── apps/
│   ├── client/                   # Shared React + Vite frontend
│   │   └── src/
│   │       ├── components/
│   │       │   ├── common/
│   │       │   ├── video-player/
│   │       │   ├── timeline/
│   │       │   ├── clip-editor/
│   │       │   ├── captions/
│   │       │   └── export/
│   │       ├── pages/
│   │       ├── features/
│   │       │   ├── upload/
│   │       │   ├── ai-clipping/
│   │       │   ├── manual-editing/
│   │       │   ├── transcription/
│   │       │   └── auto-reframe/
│   │       ├── hooks/
│   │       ├── services/
│   │       ├── adapters/
│   │       ├── store/
│   │       └── utils/
│   ├── desktop/                  # Tauri 2 Windows shell (later)
│   │   └── src-tauri/
│   │       ├── src/
│   │       │   ├── commands/
│   │       │   ├── services/
│   │       │   └── lib.rs
│   │       ├── binaries/         # platform sidecars as appropriate
│   │       ├── capabilities/
│   │       └── tauri.conf.json
│   ├── api/                      # Express hosted API
│   │   └── src/
│   │       ├── routes/
│   │       ├── controllers/
│   │       ├── middleware/
│   │       ├── services/
│   │       ├── models/
│   │       ├── database/
│   │       └── server.js
│   └── worker/                   # Hosted background processing
│       └── src/
│           ├── queues/
│           ├── processors/
│           └── worker.js
├── services/
│   └── ai/                       # Python + FastAPI AI service
│       ├── app/
│       │   ├── transcription/
│       │   ├── highlights/
│       │   ├── scenes/
│       │   ├── face_detection/
│       │   ├── speaker_detection/
│       │   ├── schemas/
│       │   └── main.py
│       ├── models/
│       ├── requirements.txt
│       └── Dockerfile
├── packages/
│   ├── editor-core/              # Shared timeline/project logic
│   ├── contracts/                # Shared schemas and validation
│   ├── media-engine/             # FFmpeg wrappers/planning
│   └── processing-client/        # Remote/local processing adapters
├── infra/
│   ├── docker-compose.yml
│   ├── nginx/
│   └── database/
├── scripts/
├── .env.example
├── package.json
└── README.md
```

This is a target structure, not evidence that these directories already exist. Start simpler if appropriate and introduce folders when needed; do not create empty complexity just to match the diagram.

## 5. UI/UX direction — strict requirement

The user explicitly does not want “AI slop” or generic AI-generated UI practices in either version.

### Official core palette

| Name | Hex | Intended use |
|---|---|---|
| Obsidian Black | `#111217` | Main dark background / foundation |
| Ice Gray | `#DFE5EB` | Primary text and high-contrast elements |
| Racing Red | `#EF233C` | Main accent for meaningful actions and active states |

Use Racing Red selectively. It should communicate action, selection, playhead/active state, or emphasis—not decorate every panel. Additional muted dark surface and border shades may be derived carefully, but the three core colors must remain the brand foundation.

### Design references / feel

The UI should feel like real creative software, drawing inspiration from the usability and purposeful density of products such as DaVinci Resolve, Premiere Pro, and Final Cut Pro. These are references for craft and interaction, not templates to copy.

### Required design principles

- Purpose-built creative-software workspace.
- Strong hierarchy and deliberate typography.
- Dense but legible editing workspace; use screen space efficiently.
- Clear separation between preview, timeline, media, AI suggestions, and properties.
- Consistent icon system (Lucide is acceptable); avoid emoji as UI icons.
- Real interactions and meaningful controls; no fake buttons or fake analytics.
- Restrained animation, only where it improves feedback or comprehension.
- Accessible contrast, readable labels, useful focus/hover/disabled states.
- Responsive web layouts where appropriate, while preserving the desktop editing workspace.
- Shared design language across web and Windows desktop.

### Explicitly avoid

- Generic AI SaaS dashboard templates.
- Oversized hero headings inside a working editor.
- Excessive rounded cards and card grids for every feature.
- Random gradients, purple glow, neon glow, or decorative glassmorphism.
- Overuse of Racing Red.
- Unnecessary animations and floating decorative blobs.
- Emoji used as product icons.
- Placeholder metrics/analytics presented as real data.
- Controls that look interactive but do nothing.
- Excessive whitespace that wastes timeline/editor space.

Create and approve the design system before building the full application UI. Don't make the UI look generic simply to move faster.

## 6. Main product modules and expected behaviour

### A. Dashboard / projects

- Create/open projects.
- Import/upload a video.
- Recent projects and thumbnails.
- Processing history and export history.
- Project status and storage information only where the information is real.

### B. Video editor

Suggested workspace:

- Left: media library, AI suggestions, captions, text, audio.
- Centre: video preview/canvas.
- Right: properties for selected clip/text/audio.
- Bottom: multi-track timeline and waveform.
- Top: project actions, undo/redo, save, export.

Manual editing features, introduced progressively:

- Set source in/out points and trim.
- Split and arrange clips.
- Reorder clips on a timeline.
- Merge/sequence multiple clips for export.
- Timeline zoom and snapping.
- Undo/redo.
- Crop, position, scale, rotation and aspect ratio.
- Caption and text editing.
- Audio volume and later background music.

### C. AI clipping

Initial modes may include:

- Automatic highlights.
- Funny moments.
- Educational moments.
- Motivational moments.
- Strong hooks/opening statements.
- Custom prompt, e.g. “Find the most useful discussion about business mistakes; create clips between 30 and 60 seconds.”

The AI returns proposed clips with source timestamps, title, reason, and an editorial quality score. Scores are estimates, not guarantees of virality, views, or engagement.

### D. Captions / transcription

- Automatic speech-to-text.
- Word-level timestamps where possible.
- Editable text.
- Caption styling presets.
- Highlight active word (later).
- SRT/VTT import/export (planned).
- Multilingual support can be added after the basic pipeline works.

### E. Auto-reframe (later)

- Start with a manually adjustable crop and fixed centre crop.
- Add face detection/tracking later.
- Active speaker framing is advanced and should not be promised for the first version.

### F. Export

Initial target: MP4 export. Potential options:

- Aspect ratio: 9:16, 16:9, 1:1.
- Resolution: 720p, 1080p, later 4K if practical.
- Frame rate: 24, 30, 60 where source/encoder supports it.
- Quality presets.
- Captions on/off.
- Progress, cancellation and clear failure messages.

### G. Project management

Store source media references, metadata, AI results, clip list, timeline arrangement, captions, overlays, audio configuration, and export history. Keep the original video unmodified.

## 7. AI highlight detection pipeline

Do not send the entire long video to an LLM and expect reliable frame-accurate timestamps. Use staged processing.

### Initial pipeline

1. **Input/probe:** FFprobe extracts duration, dimensions, frame rate, audio/video streams.
2. **Audio extraction:** FFmpeg extracts audio in a suitable format for transcription (e.g. mono 16 kHz WAV, as appropriate to the chosen model).
3. **Transcription:** faster-whisper produces transcript segments and word-level timestamps where available.
4. **Speech/silence analysis:** VAD/silence detection helps locate speech boundaries and remove dead air candidates.
5. **Scene analysis:** PySceneDetect samples scene changes; visual sampling can be added.
6. **Candidate generation:** form candidate windows from complete sentence/segment boundaries, topic transitions, Q&A, pauses, laughter/energy or other useful signals.
7. **LLM evaluation:** provide transcript segments with IDs and ask the model to rank complete, standalone, interesting candidates against the user's requested topic and duration.
8. **Timestamp resolution:** application derives timestamps from actual transcript/word timing. Do not allow the LLM to invent precise timestamps.
9. **Return suggestions:** title, start/end, reason, hook, score, source/type, and editable clip data.
10. **Editor handoff:** user can preview, adjust boundaries, and add the suggestion to the regular timeline.

### Candidate AI tools (not all final choices)

- Speech recognition: faster-whisper.
- Scene detection: PySceneDetect.
- Visual processing/face detection: OpenCV and a suitable model, later.
- Silence/VAD: faster-whisper VAD or FFmpeg/another suitable VAD.
- Highlight judgement and titles: an LLM API or local LLM. No provider/model has been selected yet.
- Active speaker detection: advanced future work; no implementation chosen.

### AI result example

```json
{
  "id": "clip_001",
  "startTime": 130.0,
  "endTime": 172.0,
  "title": "The biggest business mistake",
  "reason": "Strong standalone advice",
  "score": 91,
  "source": "ai"
}
```

## 8. Editing/project data model

Use a platform-independent project document. This is illustrative and will need validation/versioning.

```js
const project = {
  id: "project_001",
  schemaVersion: 1,
  source: {
    assetId: "asset_001",
    name: "podcast.mp4",
    duration: 3600,
    width: 1920,
    height: 1080
  },
  settings: {
    aspectRatio: "9:16",
    resolution: "1080p",
    fps: 30
  },
  clips: [
    {
      id: "clip_001",
      sourceStart: 130,
      sourceEnd: 172,
      timelineStart: 0,
      title: "Business mistake",
      origin: "ai"
    }
  ],
  captions: [],
  overlays: [],
  audioTracks: []
};
```

Important meanings:

- `sourceStart` / `sourceEnd`: time range in the original media.
- `timelineStart`: where the selected source segment appears in the final edit.
- `origin`: whether a clip came from AI or manual creation (can be expanded).
- The project document must be versioned so its format can evolve safely.

Keep three layers separate:

1. Editor state (live UI changes).
2. Persisted project document (saved edit instructions).
3. Render plan/engine (turns saved instructions into a file).

## 9. Backend and storage outline

### Suggested web API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/projects` | Create project |
| GET | `/api/v1/projects` | List projects |
| GET | `/api/v1/projects/:id` | Read project |
| PUT | `/api/v1/projects/:id` | Save/update project |
| POST | `/api/v1/assets/upload` | Initialize upload |
| POST | `/api/v1/assets/complete` | Finalize upload |
| POST | `/api/v1/analysis` | Start AI analysis |
| GET | `/api/v1/jobs/:id` | Read job status |
| GET | `/api/v1/clips/:projectId` | Get clip suggestions |
| PUT | `/api/v1/clips/:id` | Update clip |
| POST | `/api/v1/exports` | Start export |
| GET | `/api/v1/exports/:id` | Read export status |

These are proposed routes, not implemented APIs.

### Database tables (initial proposal)

- `users`
- `projects`
- `assets`
- `analysis_jobs`
- `transcripts`
- `clips`
- `project_documents`
- `exports`

Use MySQL for hosted data. Use SQLite/local project files for desktop. Do not force desktop users to install MySQL.

### Background jobs

Use a queue for time-consuming operations, not long blocking HTTP requests. Job types may include probe, transcription, scene detection, AI candidate ranking, thumbnail generation and export. Include progress, status, cancellation where feasible, retries where safe, and useful logs.

## 10. Rendering and processing rules

- FFmpeg/FFprobe are the initial video-processing foundation.
- Use argument arrays/process APIs, not unsafe shell string concatenation from user input.
- Validate media paths, export settings, and project data.
- Capture process exit codes and logs.
- Support cancellation and temporary-file cleanup.
- Verify output exists and is valid before reporting export success.
- Use hardware encoding only when supported and tested; provide a reliable fallback.
- Do not modify original media.
- Build rendering as a deterministic operation from a validated project document.

On desktop, the Tauri Rust layer should orchestrate native file access and local process execution. Keep frontend permissions narrow and secure. Use Tauri commands/events and an allowlisted capability model; do not expose unrestricted filesystem or process access to the webview.

## 11. Development roadmap and phase gates

The development approach is phase-by-phase. Each phase has acceptance criteria and a progress report. A phase is complete only when its acceptance criteria pass.

### Version 1 — Web roadmap (8 planned phases)

**WEB-1: Repository foundation and design system**
- Initialize monorepo/workspaces.
- Set up React + Vite + Tailwind.
- Establish design tokens, typography, spacing, panel system and component conventions using the official palette.
- Create initial app shell and routing.
- Set up linting/formatting and environment configuration.
- **Acceptance:** app runs locally, design system is documented, base screens/layouts render consistently.

**WEB-2: Video import, metadata and preview**
- Implement video selection/upload for development.
- Validate file types/sizes and show useful errors.
- Probe media metadata with FFprobe on processing side.
- Show video preview and metadata.
- **Acceptance:** supported video loads and plays; duration/dimensions are correct; failure states are handled.

**WEB-3: Manual editor foundation**
- Implement editing state and project document.
- Timeline with clip blocks and time scale.
- Set in/out points, trim, split, reorder, preview selection.
- Undo/redo baseline.
- **Acceptance:** user can create and edit a multi-clip sequence without altering original footage.

**WEB-4: Rendering and export**
- Build render planner and FFmpeg integration.
- Export concatenated/arranged clip sequence.
- Add basic aspect ratio/resolution/FPS settings.
- Show progress, errors, cancellation where feasible.
- **Acceptance:** export produces a valid MP4 whose content, order and timing match the project.

**WEB-5: Web backend and project persistence**
- Express API, MySQL persistence, asset metadata and project save/load.
- Upload handling and storage approach.
- Redis/BullMQ background jobs for long tasks.
- Progress updates to client.
- **Acceptance:** project and processing job survive page refresh/reconnection; uploads and access are controlled.

**WEB-6: Transcription and captions**
- Python FastAPI AI service.
- Audio extraction and faster-whisper integration.
- Store transcript segments and word times where available.
- Caption editor and subtitle rendering/export.
- **Acceptance:** a video can be transcribed; generated captions can be edited and rendered with sensible timing.

**WEB-7: AI highlight clipping**
- Candidate-window generation.
- LLM ranking against prompt/mode and target duration.
- Clip suggestions with titles, reasons and estimated editorial scores.
- Preview/add suggestions to manual editor.
- **Acceptance:** AI suggestions have defensible source timestamps, are editable, and work with the same manual timeline/export path.

**WEB-8: Web hardening and release**
- Improve errors, loading/progress, performance and accessibility.
- Security review for uploads, storage, auth, processing and resource limits.
- Test multiple codecs, durations and aspect ratios.
- Deploy web app and workers.
- **Acceptance:** release candidate is usable end-to-end and key workflows pass on supported browsers.

### Version 2 — Windows desktop roadmap (2 planned phases)

**DESKTOP-1: Tauri integration and local workflows**
- Wrap the shared React app in Tauri 2.
- Add secure Rust commands, capabilities and local file picker.
- Local project storage/SQLite.
- Local FFmpeg/FFprobe execution and progress events.
- Use the shared editor/project/render contracts.
- **Acceptance:** desktop app opens/imports/edits/renders a project locally without requiring the hosted API for the core manual workflow.

**DESKTOP-2: Local AI, packaging and release**
- Package/distribute Python AI service and model downloads appropriately.
- Add local transcription/highlight pipeline where hardware supports it.
- Add optional cloud processing integration if available.
- Build Windows installer, signing/distribution plan, crash/logging and update strategy.
- Test on clean Windows systems and different hardware configurations.
- **Acceptance:** installable Windows application completes supported local workflows; limitations and hardware requirements are documented.

Desktop phases begin after the web version has a stable shared editor and project format. Some desktop planning can happen earlier, but desktop implementation should not derail the web-first sequence unless the user explicitly changes the order.

## 12. Progress reporting requirements

The user explicitly wants progress reports throughout development and separate tracking for each version.

At the beginning of a work session, briefly state the current phase and what that session will accomplish when useful.

At the end of a phase or meaningful implementation session, report:

- **Completed:** only work actually implemented.
- **Tested:** what was run and its actual result.
- **In progress:** work started but not finished.
- **Pending:** what remains.
- **Blocked / risks:** issues and dependencies.
- **Next milestone:** the next concrete goal.

Maintain a progress tracker similar to:

| Track | Phase | Status | Evidence / notes |
|---|---|---|---|
| Shared | Shared project schema | Not started | |
| Web | WEB-1 | Not started | |
| Web | WEB-2 | Not started | |
| Web | WEB-3 | Not started | |
| Web | WEB-4 | Not started | |
| Web | WEB-5 | Not started | |
| Web | WEB-6 | Not started | |
| Web | WEB-7 | Not started | |
| Web | WEB-8 | Not started | |
| Desktop | DESKTOP-1 | Not started | Planned after web stabilization |
| Desktop | DESKTOP-2 | Not started | Planned after DESKTOP-1 |

Allowed statuses: `Not started`, `In progress`, `Implemented — not tested`, `Testing`, `Blocked`, `Complete`.

Do not use vague percentages unless there is a defined measurable basis. Mark a phase Complete only when its acceptance criteria are met.

## 13. Current decisions vs. open decisions

### Decided

- Product is an AI video clipper with both manual editing and AI-assisted clipping.
- There will be two releases: web first, Windows desktop second.
- Web frontend uses React + Vite + Tailwind CSS.
- Prefer JavaScript where practical; ask before introducing TypeScript as a major choice.
- Web backend direction: Node.js + Express.
- AI processing direction: Python + FastAPI.
- FFmpeg/FFprobe are the video processing foundation.
- Initial speech transcription candidate: faster-whisper.
- Initial scene detection candidate: PySceneDetect.
- Hosted database direction: MySQL.
- Hosted background processing direction: Redis + BullMQ.
- Desktop shell: Tauri 2, not Electron.
- Desktop integration: Rust commands; local FFmpeg; Python AI sidecar/local service.
- Desktop data: SQLite or local project files, not a local MySQL requirement.
- Reuse React/editor logic across versions where practical.
- UI must avoid generic AI-slop design and feel like serious creative software.
- Official core palette: Obsidian Black `#111217`, Ice Gray `#DFE5EB`, Racing Red `#EF233C`.
- Work in phases and provide progress reports separately for each version.
- Maintain a portable context/status document so a different AI can continue the project.

### Proposed / not yet decided

- Product/brand name and logo.
- Final typography and detailed design tokens beyond the core palette.
- Exact upload size/duration limits and supported codecs.
- Exact cloud provider and object storage service.
- Authentication approach/provider.
- LLM provider/model for highlight ranking and prompt understanding.
- Whether cloud AI is paid/usage-metered and whether any model must run locally.
- Local AI model and minimum/recommended Windows hardware.
- Exact project file extension and export preset defaults.
- Whether to use WebSocket or SSE for job progress.
- Whether to add cloud project synchronization at first desktop release or later.
- Final timeline implementation library versus custom timeline.
- Detailed user roles, team collaboration, billing and monetization.

Do not make all open decisions at once. Decide each when the relevant phase requires it, explaining trade-offs briefly.

## 14. Immediate next step

Start with **WEB-1: Repository foundation and design system**.

Before writing substantial application code:

1. Confirm the actual development environment and repository location (do not assume a folder exists).
2. Establish the monorepo/workspace layout at an appropriate level of complexity.
3. Set up the React + Vite + Tailwind web app.
4. Create the initial design system using the official palette and the anti-AI-slop UI rules.
5. Build a small set of real base components and the first application shell.
6. Verify the app runs and record the exact commands/tests performed.
7. Update this context document's progress tracker and last-updated date.

Do not start AI clipping or desktop packaging before the manual web foundation is working, unless the user explicitly changes the priority.

---

## 15. Update log

| Date | Update |
|---|---|
| 2026-12-13 | Initial project context created from planning conversation. No code implementation reported. Confirmed two-release strategy (web first, Windows desktop second), Tauri 2 for desktop, core technology directions, official color palette, anti-AI-slop UI requirement, phase-based workflow, and cross-AI handoff requirement. |
