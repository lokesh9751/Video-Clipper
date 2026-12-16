import { Worker } from 'bullmq';
import Redis from 'ioredis';
import mysql from 'mysql2/promise';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { probeMedia } from './ffprobe.js';

const IMPORT_QUEUE_NAME = 'media-imports';
const IMPORT_CANCEL_CHANNEL = 'clipper:import:cancel';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');
const UPLOADS_DIR = path.join(REPO_ROOT, 'apps', 'api', 'uploads');
const PROJECTS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'projects');
const VENV_SCRIPTS_DIR = path.join(
  REPO_ROOT,
  'services',
  'ai-service',
  '.venv',
  process.platform === 'win32' ? 'Scripts' : 'bin'
);
const VENV_PYTHON_BIN = path.join(
  VENV_SCRIPTS_DIR,
  process.platform === 'win32' ? 'python.exe' : 'python'
);
const CUSTOM_YTDLP_BIN = process.env.YTDLP_PATH || '';
const FFMPEG_BIN = process.env.FFMPEG_PATH || '';

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function sanitizeProjectId(projectId) {
  return path
    .basename(String(projectId || '').trim())
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

const redisConnection = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: null,
};

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'clipper',
  password: process.env.DB_PASSWORD || 'clipper_password',
  database: process.env.DB_NAME || 'video_clipper',
  waitForConnections: true,
  connectionLimit: 5,
});

const runningProcesses = new Map();
const cancelledIds = new Set();

function killProcessTree(proc) {
  if (!proc || !proc.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
      windowsHide: true,
    });
  } else {
    proc.kill('SIGTERM');
  }
}

const redisSub = new Redis(redisConnection);
redisSub.subscribe(IMPORT_CANCEL_CHANNEL);
redisSub.on('message', (_channel, importId) => {
  cancelledIds.add(importId);
  const proc = runningProcesses.get(importId);
  if (proc) {
    console.log(`[worker] Cancelling URL import ${importId}`);
    killProcessTree(proc);
  }
});

async function isCancelledInDb(importId) {
  if (cancelledIds.has(importId)) return true;
  const [rows] = await pool.query(
    'SELECT status FROM media_imports WHERE id = ?',
    [importId]
  );
  return rows[0]?.status === 'cancelled';
}

function buildFormatSelector(quality) {
  const match = /^(\d+)p$/i.exec(String(quality || ''));
  if (!match) {
    return 'bv*[vcodec^=avc1]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b';
  }
  const h = Number(match[1]);
  return `bv*[height<=${h}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=${h}][ext=mp4]+ba[ext=m4a]/bv*[height<=${h}]+ba/b[height<=${h}]/b`;
}

function runYtDlp({
  importId,
  url,
  outputTemplate,
  options,
  onProgress,
  onStage,
}) {
  return new Promise((resolve, reject) => {
    const ytdlpArgs = [
      '--no-playlist',
      '--newline',
      '-f',
      buildFormatSelector(options?.quality),
      '--merge-output-format',
      'mp4',
      '-o',
      outputTemplate,
    ];

    if (FFMPEG_BIN && (FFMPEG_BIN.includes('/') || FFMPEG_BIN.includes('\\'))) {
      ytdlpArgs.push('--ffmpeg-location', path.dirname(FFMPEG_BIN));
    }

    const hasSection =
      options?.startTime != null &&
      options?.endTime != null &&
      Number(options.endTime) > Number(options.startTime);

    if (hasSection) {
      ytdlpArgs.push(
        '--download-sections',
        `*${Number(options.startTime)}-${Number(options.endTime)}`,
        '--force-keyframes-at-cuts'
      );
    }

    ytdlpArgs.push(url);

    const command = CUSTOM_YTDLP_BIN || VENV_PYTHON_BIN;
    const args = CUSTOM_YTDLP_BIN ? ytdlpArgs : ['-m', 'yt_dlp', ...ytdlpArgs];

    const env = {
      ...process.env,
      PATH: `${VENV_SCRIPTS_DIR}${path.delimiter}${process.env.PATH || ''}`,
    };

    const proc = spawn(command, args, { windowsHide: true, env });
    runningProcesses.set(importId, proc);

    let stdoutBuf = '';
    let stderrBuf = '';
    let lastPct = -1;

    const handleLine = (line) => {
      const pctMatch = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line);
      if (pctMatch) {
        const rawPct = Math.round(Number(pctMatch[1]));
        const clamped = Math.min(92, Math.max(0, rawPct));
        if (clamped !== lastPct) {
          lastPct = clamped;
          onProgress(clamped);
        }
        return;
      }

      if (line.includes('[Merger]') || line.includes('[Fixup')) {
        onStage('processing', 95);
      }
    };

    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      lines.forEach(handleLine);
    });

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderrBuf = (stderrBuf + text).slice(-4000);
      text.split(/\r?\n/).forEach(handleLine);
    });

    proc.on('error', (err) => {
      runningProcesses.delete(importId);
      reject(new Error(`Failed to launch yt-dlp (${command}): ${err.message}`));
    });

    proc.on('close', (code) => {
      runningProcesses.delete(importId);
      if (cancelledIds.has(importId)) {
        resolve({ cancelled: true });
      } else if (code !== 0) {
        reject(
          new Error(stderrBuf.trim() || `yt-dlp exited with code ${code}.`)
        );
      } else {
        resolve({ cancelled: false });
      }
    });
  });
}

async function findDownloadedFile(targetDir, prefix) {
  const entries = await fsp.readdir(targetDir);
  const candidates = entries.filter(
    (name) =>
      name.startsWith(`${prefix}.`) &&
      !name.endsWith('.part') &&
      !name.endsWith('.ytdl') &&
      !name.endsWith('.temp')
  );
  const mp4 = candidates.find((n) => n.toLowerCase().endsWith('.mp4'));
  return mp4 || candidates[0] || null;
}

async function cleanupPartialFiles(targetDir, prefix) {
  try {
    const entries = await fsp.readdir(targetDir);
    for (const name of entries) {
      if (name.startsWith(`${prefix}.`)) {
        await fsp.unlink(path.join(targetDir, name)).catch(() => {});
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

const mediaImportWorker = new Worker(
  IMPORT_QUEUE_NAME,
  async (job) => {
    const { importId, projectId, url, title, options } = job.data;
    console.log(`[worker] Starting URL import ${importId}: ${url}`);

    if (await isCancelledInDb(importId)) {
      console.log(`[worker] Skipping cancelled URL import ${importId}`);
      return;
    }

    await pool.query(
      `UPDATE media_imports SET status = 'downloading', progress = 2 WHERE id = ?`,
      [importId]
    );

    const safeProjectId = sanitizeProjectId(projectId);
    const targetDir = safeProjectId
      ? path.join(PROJECTS_UPLOADS_DIR, safeProjectId)
      : UPLOADS_DIR;
    await fsp.mkdir(targetDir, { recursive: true });

    const assetId = crypto.randomUUID();
    const outputTemplate = path.join(targetDir, `${assetId}.%(ext)s`);

    try {
      const result = await runYtDlp({
        importId,
        url,
        outputTemplate,
        options,
        onProgress: (pct) => {
          job.updateProgress(pct).catch(() => {});
          pool
            .query(
              `UPDATE media_imports SET progress = ? WHERE id = ? AND status = 'downloading'`,
              [pct, importId]
            )
            .catch(() => {});
        },
        onStage: (stage, pct) => {
          pool
            .query(
              `UPDATE media_imports SET status = ?, progress = ? WHERE id = ? AND status IN ('downloading', 'processing')`,
              [stage, pct, importId]
            )
            .catch(() => {});
        },
      });

      if (result.cancelled || (await isCancelledInDb(importId))) {
        await cleanupPartialFiles(targetDir, assetId);
        return;
      }

      await pool.query(
        `UPDATE media_imports SET status = 'processing', progress = 96 WHERE id = ? AND status != 'cancelled'`,
        [importId]
      );

      const finalBasename = await findDownloadedFile(targetDir, assetId);
      if (!finalBasename) {
        throw new Error(
          'Download completed, but no output media file was found.'
        );
      }

      const fullPath = path.join(targetDir, finalBasename);
      const stat = await fsp.stat(fullPath);
      const meta = await probeMedia(fullPath);

      const ext = path.extname(finalBasename).toLowerCase();
      const mimeType =
        ext === '.webm'
          ? 'video/webm'
          : ext === '.mkv'
            ? 'video/x-matroska'
            : ext === '.mov'
              ? 'video/quicktime'
              : 'video/mp4';

      const displayName =
        String(title || finalBasename).trim().slice(0, 255) || finalBasename;
      const storedFilename = safeProjectId
        ? `projects/${safeProjectId}/${finalBasename}`
        : finalBasename;
      const publicUrl = `/uploads/${storedFilename}`;

      await pool.query(
        `INSERT INTO assets (
          asset_id, name, filename, mime_type, url, duration, width, height,
          fps, video_codec, audio_codec, has_audio, bitrate, size_bytes, format_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          assetId,
          displayName,
          storedFilename,
          mimeType,
          publicUrl,
          Number(meta.duration || 0),
          Number(meta.width || 1920),
          Number(meta.height || 1080),
          meta.fps != null ? Number(meta.fps) : null,
          String(meta.videoCodec || 'h264'),
          meta.audioCodec || null,
          Boolean(meta.hasAudio ?? meta.audioCodec),
          meta.bitrate != null ? Number(meta.bitrate) : null,
          Number(meta.sizeBytes || stat.size),
          meta.formatName || 'mp4',
        ]
      );

      if (projectId) {
        await pool.query(
          `INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)`,
          [projectId, assetId]
        );
      }

      await pool.query(
        `UPDATE media_imports
         SET status = 'completed',
             progress = 100,
             asset_id = ?,
             completed_at = NOW()
         WHERE id = ?`,
        [assetId, importId]
      );

      console.log(
        `[worker] Completed URL import ${importId} -> asset ${assetId} (${storedFilename})`
      );
    } catch (err) {
      await cleanupPartialFiles(targetDir, assetId);
      await pool.query(
        `UPDATE media_imports
         SET status = 'failed', error_message = ?
         WHERE id = ? AND status != 'cancelled'`,
        [err.message || 'URL import failed.', importId]
      );
      console.error(`[worker] Failed URL import ${importId}:`, err.message);
      throw err;
    } finally {
      cancelledIds.delete(importId);
    }
  },
  {
    connection: redisConnection,
    concurrency: 1,
  }
);

mediaImportWorker.on('ready', () => {
  console.log(`[worker] Listening on queue "${IMPORT_QUEUE_NAME}"`);
});

mediaImportWorker.on('failed', (job, err) => {
  console.error(`[worker] Import job ${job?.id} failed:`, err.message);
});

export default mediaImportWorker;