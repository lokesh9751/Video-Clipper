# JustClipIt

A local-first, full-stack web video editor built to turn long videos and livestreams into short, vertical, caption-ready clips — all running privately on your own machine.

![React](https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Backend-Express%20%2B%20BullMQ-339933?style=flat-square&logo=node.js&logoColor=white)
![Python](https://img.shields.io/badge/AI%20Service-FastAPI%20%2B%20Whisper-009688?style=flat-square&logo=fastapi&logoColor=white)
![FFmpeg](https://img.shields.io/badge/Rendering-FFmpeg-007808?style=flat-square&logo=ffmpeg&logoColor=white)
![MySQL](https://img.shields.io/badge/Database-MySQL%20%2B%20Redis-4479A1?style=flat-square&logo=mysql&logoColor=white)

---

## What is JustClipIt?

**JustClipIt** is a browser-based video editing studio powered by a local FFmpeg rendering engine and a local Python AI engine. You can upload local videos or import clips from YouTube, Twitch, and Kick links, edit them on a multi-track timeline, generate synced AI captions and facecam layouts, mix audio with a live compressor, and export ready-to-post MP4 files — without cloud upload limits or subscriptions.

---

## Key Features

### Project Workspace & Media Management
- **Multiple Import Options:** Upload local videos (`MP4`, `MOV`, `WebM`, `MKV` up to 500 MB), import directly from YouTube, Twitch, or Kick URLs, or start with a blank timeline.
- **Isolated Project Storage:** Every project keeps its videos, facecam extracts, audio files, and auto-generated thumbnail inside its own folder (`apps/api/uploads/projects/<projectId>/`).
- **Auto Thumbnails & Clean Deletion:** Automatically extracts preview thumbnails for dashboard cards and deletes unused media files from disk when a project or asset is removed.

### Multi-Track Timeline (`V`, `A`, `T`)
- **Stackable Tracks:** Drag and stack clips across multiple **Video (`V`)**, **Audio (`A`)**, and **Text/Caption (`T`)** lanes.
- **Fast Editing Tools:** Select (`V`), Razor (`B`), Split at Playhead (`S`), Split & Trim Left (`Q`), Split & Trim Right (`W`), edge trimming, 0.25s grid snap (`N`), and full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Right-Click Track Menus:** Right-click any track header or lane to directly add video, audio, text, or captions, mute/unmute tracks, reset track effects, clear a track, or reset the whole timeline.
- **Smooth Scale-Aware Scrolling:** Sticky time ruler, playhead-anchored zoom (`Ctrl + Scroll`), and automatic timeline scrolling during 60fps playback.

### AI Studio (Highlights & Captions)
- **AI Highlight Detection:** Analyzes transcript hooks, vocal energy spikes, and pacing to score the best moments in long videos. Supports fresh re-analysis and instant clip review.
- **AI Captions (`faster-whisper`):** Generates word-level timestamps with FFmpeg vocal normalization (`acompressor` + `dynaudnorm`), multi-pass missed-speech recovery, and automatic `[Laughing]` / `[Gibberish]` vocal tags.
- **On-Canvas Styling:** Drag, resize, and edit captions or custom text overlays directly on the video preview with live style templates (including Karaoke word highlighting) and per-caption or global sync controls.

### Crop, Smart Facecam & Audio Mixing
- **Aspect Ratios & Crop:** Switch instantly between `16:9`, `9:16`, and `1:1` with per-clip or global manual cropping.
- **Scene-Aware Facecam:** Automatically scans scenes to detect facecams and extracts them onto a separate video track (`Top Split`, `PiP`, `Side`, or `Full` modes).
- **Audio Editor & Live Compressor:** Import external music/SFX (`MP3`, `WAV`, `M4A`, `OGG`, `AAC`, `FLAC`), adjust volume (0–200%), speed (0.25x–3x with pitch lock/shift), fade-in/out, and apply a real-time Web Audio compressor (`Vocal`, `Podcast`, `Heavy`, or custom sliders).

### 1:1 WYSIWYG MP4 Export
- Background rendering via **BullMQ + FFmpeg** (`H.264` + `AAC`) supporting `720p` and `1080p`, quality presets, stacked facecam layers, per-clip audio compression, and pixel-accurate caption/text overlays.

---

## Project Architecture

```text
JustClipIt/
├── apps/
│   ├── client/          # React + Vite frontend (Port 5173)
│   ├── api/             # Express REST API, MySQL & local media storage (Port 4000)
│   └── worker/          # BullMQ worker for FFmpeg MP4 export & yt-dlp URL imports
├── packages/
│   └── editor-core/     # Shared timeline, clip, history & project document logic
└── services/
    └── ai-service/      # Python FastAPI server for Whisper, Highlights & Facecam AI (Port 8000)
```

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React, Vite, Tailwind CSS, Lucide Icons, HTML5 Canvas, Web Audio API |
| **Backend API** | Node.js, Express, Multer, MySQL (`mysql2`) |
| **Job Queue & Worker** | Redis, BullMQ, FFmpeg / FFprobe, `yt-dlp` |
| **AI Service** | Python, FastAPI, `faster-whisper`, PyAV, NumPy (CUDA GPU or CPU fallback) |

---

## Prerequisites

Make sure you have the following installed on your machine before setting up the project:

1. **Node.js** (v18 or higher) & **npm**
2. **Python** (3.10 or higher)
3. **MySQL** (running locally on port `3306`)
4. **Redis** (running locally on port `6379`)
5. **FFmpeg & FFprobe** (added to your system `PATH`, or configured via `.env`)
6. *(Optional)* **NVIDIA GPU with CUDA** for fast Whisper `large-v3-turbo` transcription (automatically falls back to CPU `small` / `int8` if no GPU is found)

---

## Local Installation

### 1. Clone the Repository

```bash
git clone <your-repo-url>
cd JustClipIt
```

### 2. Install Node.js Dependencies

Run from the root folder to install packages for the client, API, worker, and shared core:

```bash
npm install
```

### 3. Set Up the Python AI Service

Create a virtual environment inside `services/ai-service` and install the Python dependencies:

```bash
cd services/ai-service
python -m venv .venv
```

Activate the virtual environment:

- **Windows (PowerShell):**
  ```powershell
  .\.venv\Scripts\Activate.ps1
  ```
- **macOS / Linux:**
  ```bash
  source .venv/bin/activate
  ```

Install requirements:

```bash
pip install -r requirements.txt
cd ../..
```

### 4. Set Up MySQL & Redis

1. Start your local **MySQL** and **Redis** services.
2. Create the database and user (or update the `.env` file with your own credentials):

```sql
CREATE DATABASE IF NOT EXISTS video_clipper;
CREATE USER IF NOT EXISTS 'clipper'@'localhost' IDENTIFIED BY 'clipper_password';
GRANT ALL PRIVILEGES ON video_clipper.* TO 'clipper'@'localhost';
FLUSH PRIVILEGES;
```

### 5. Configure Environment Variables

Create a `.env` file in the root (and/or inside `apps/api` and `apps/worker` if your setup reads per-app `.env` files) with your local settings:

```env
# Database (MySQL)
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=clipper
DB_PASSWORD=clipper_password
DB_NAME=video_clipper

# Queue (Redis)
REDIS_HOST=127.0.0.1
REDIS_PORT=6379

# Service URLs
AI_SERVICE_URL=[http://127.0.0.1:8000](http://127.0.0.1:8000)
VITE_API_BASE_URL=http://localhost:4000/api/v1

# Optional: Set custom paths if FFmpeg/FFprobe are not in system PATH
# FFMPEG_PATH=ffmpeg
# FFPROBE_PATH=ffprobe

# Optional: Whisper AI overrides
# WHISPER_DEVICE=cuda
# WHISPER_MODEL=large-v3-turbo
```

---

## How to Run Locally

Open **4 separate terminals** from the project root and start each service:

1. **Start the Backend API (Port `4000`):**
   ```bash
   npm run dev:api
   ```

2. **Start the Background Export & Import Worker:**
   ```bash
   npm run dev:worker
   ```

3. **Start the Python AI Service (Port `8000`):**
   ```bash
   npm run dev:ai
   ```

4. **Start the Frontend Web App (Port `5173`):**
   ```bash
   npm run dev:client
   ```
   *(If your root `package.json` uses a different client script name, run `npm run dev` inside `apps/client`.)*

Once all services are running, open your browser and go to:

```text
http://localhost:5173
```

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `Left` / `Right` | Step 0.25s (`Shift` for 1s) |
| `Home` / `End` | Jump to start / end of timeline |
| `V` / `B` | Switch between Select and Razor tools |
| `S` | Split selected clip at playhead |
| `Q` / `W` | Split & delete Left / Right of playhead |
| `N` | Toggle 0.25s grid snap |
| `M` | Mute / Unmute preview monitor |
| `C` | Show / Hide captions |
| `Delete` / `Backspace` | Delete selected item |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo |
| `Ctrl + S` | Save project |
| `Ctrl + Scroll` | Zoom timeline at playhead |
| `?` | Open keyboard shortcuts modal |

---

## Troubleshooting

- **FFmpeg or FFprobe not found:** Install FFmpeg and add its `bin/` folder to your system `PATH`, or set `FFMPEG_PATH` and `FFPROBE_PATH` in `.env`.
- **AI Captions or Facecam Scan fails:** Confirm `npm run dev:ai` is running and visit `http://127.0.0.1:8000/health` to check service and GPU/CPU status.
- **Exports or URL imports stay stuck in queue:** Confirm **Redis** is running on port `6379` and `npm run dev:worker` is active.
