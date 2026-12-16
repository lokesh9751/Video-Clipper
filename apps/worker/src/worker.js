import './loadEnv.js';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import mysql from 'mysql2/promise';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { buildCustomExportPlan } from './services/exportBuilder.js';
import { probeMedia } from './services/ffprobe.js';
import {
  applyAssFilterToFfmpegArgs,
  cleanupTempFile,
  writeTempAssFile,
} from './services/subtitles.js';
import './services/mediaImportWorker.js';

const EXPORT_QUEUE_NAME = 'video-exports';
const EXPORT_CANCEL_CHANNEL = 'clipper:export:cancel';
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../api/uploads');
const OVERLAYS_ROOT = path.join(UPLOADS_DIR, 'export-overlays');

function resolveUploadFilePath(storedFilename) {
  if (!storedFilename) return null;
  const normalized = String(storedFilename)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized) return null;

  const candidate = path.resolve(UPLOADS_DIR, normalized);
  const rootPrefix = `${UPLOADS_DIR}${path.sep}`;
  if (!candidate.startsWith(rootPrefix)) {
    return null;
  }

  if (fs.existsSync(candidate)) {
    return candidate;
  }

  const baseOnly = path.basename(normalized);
  if (baseOnly && baseOnly !== normalized) {
    const legacyCandidate = path.join(UPLOADS_DIR, baseOnly);
    if (fs.existsSync(legacyCandidate)) {
      return legacyCandidate;
    }
  }

  return null;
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

const redisSub = new Redis(redisConnection);
redisSub.subscribe(EXPORT_CANCEL_CHANNEL);
redisSub.on('message', (_channel, exportId) => {
  cancelledIds.add(exportId);
  const proc = runningProcesses.get(exportId);
  if (proc) {
    console.log(`[worker] Cancelling export ${exportId}`);
    proc.kill('SIGTERM');
  }
});

async function isCancelledInDb(exportId) {
  if (cancelledIds.has(exportId)) return true;
  const [rows] = await pool.query('SELECT status FROM exports WHERE id = ?', [
    exportId,
  ]);
  return rows[0]?.status === 'cancelled';
}

function runFfmpeg({ exportId, args, totalDuration, onProgress }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, args, { windowsHide: true });
    runningProcesses.set(exportId, proc);

    let stdoutBuf = '';
    let stderrBuf = '';
    let lastReportedPct = -1;

    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString();
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';

      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length));
          if (Number.isFinite(us) && totalDuration > 0) {
            const pct = Math.min(
              99,
              Math.max(0, Math.round((us / 1_000_000 / totalDuration) * 100))
            );
            if (pct !== lastReportedPct) {
              lastReportedPct = pct;
              onProgress(pct);
            }
          }
        }
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderrBuf = (stderrBuf + chunk.toString()).slice(-4000);
    });

    proc.on('error', (err) => {
      runningProcesses.delete(exportId);
      reject(new Error(`Failed to launch FFmpeg: ${err.message}`));
    });

    proc.on('close', (code) => {
      runningProcesses.delete(exportId);
      if (cancelledIds.has(exportId)) {
        resolve({ cancelled: true });
      } else if (code !== 0) {
        reject(new Error(stderrBuf.trim() || `FFmpeg exited with code ${code}.`));
      } else {
        resolve({ cancelled: false });
      }
    });
  });
}

const worker = new Worker(
  EXPORT_QUEUE_NAME,
  async (job) => {
    const { exportId, project, exportSettings, outputPath } = job.data;
    console.log(`[worker] Starting export ${exportId}`);

    if (await isCancelledInDb(exportId)) {
      console.log(`[worker] Skipping already-cancelled export ${exportId}`);
      return;
    }

    await pool.query(
      `UPDATE exports SET status = 'processing', progress = 0 WHERE id = ?`,
      [exportId]
    );

    let tempAssPath = null;
    let overlayDir = null;
    let overlayConcatPath = null;

    if (exportSettings?.overlayId) {
      const safeOverlayId = path.basename(String(exportSettings.overlayId));
      const candidateDir = path.join(OVERLAYS_ROOT, safeOverlayId);
      const candidateConcat = path.join(candidateDir, 'concat.txt');
      if (fs.existsSync(candidateConcat)) {
        overlayDir = candidateDir;
        overlayConcatPath = candidateConcat;
      }
    }

    try {
      const plan = buildCustomExportPlan({
        project,
        exportSettings,
        outputPath,
        overlayConcatPath,
        resolveAssetPath: (asset) => resolveUploadFilePath(asset?.filename || ''),
      });

      let ffmpegArgs = plan.args;

      if (!overlayConcatPath) {
        const validCaptions = (project.captions || []).filter(
          (c) =>
            String(c?.text || '').trim().length > 0 &&
            Number(c.end) > Number(c.start)
        );
        const validOverlays = (project.textOverlays || []).filter(
          (o) =>
            String(o?.text || '').trim().length > 0 &&
            Number(o.end) > Number(o.start)
        );

        if (validCaptions.length > 0 || validOverlays.length > 0) {
          tempAssPath = await writeTempAssFile(
            exportId,
            validCaptions,
            {
              ...plan.settings,
              captionStyle:
                project.settings?.captionTheme?.templateId ||
                project.settings?.captionStyle ||
                exportSettings?.captionStyle ||
                'box',
              captionTheme: project.settings?.captionTheme || null,
            },
            validOverlays
          );
          ffmpegArgs = applyAssFilterToFfmpegArgs(plan.args, tempAssPath);
        }
      }

      const result = await runFfmpeg({
        exportId,
        args: ffmpegArgs,
        totalDuration: plan.totalDuration,
        onProgress: (pct) => {
          job.updateProgress(pct).catch(() => {});
          pool
            .query(
              `UPDATE exports SET progress = ? WHERE id = ? AND status = 'processing'`,
              [pct, exportId]
            )
            .catch(() => {});
        },
      });

      if (result.cancelled || (await isCancelledInDb(exportId))) {
        await fsp.unlink(outputPath).catch(() => {});
        cancelledIds.delete(exportId);
        return;
      }

      const metadata = await probeMedia(outputPath);
      await pool.query(
        `UPDATE exports
         SET status = 'completed',
             progress = 100,
             download_url = ?,
             output_metadata_json = ?,
             completed_at = NOW()
         WHERE id = ?`,
        [
          `/api/v1/exports/${exportId}/download`,
          JSON.stringify(metadata),
          exportId,
        ]
      );
      console.log(`[worker] Completed export ${exportId}`);
    } catch (err) {
      await fsp.unlink(outputPath).catch(() => {});
      await pool.query(
        `UPDATE exports
         SET status = 'failed', error_message = ?
         WHERE id = ? AND status != 'cancelled'`,
        [err.message || 'Render failed.', exportId]
      );
      console.error(`[worker] Failed export ${exportId}:`, err.message);
      throw err;
    } finally {
      await cleanupTempFile(tempAssPath);
      if (overlayDir) {
        await fsp.rm(overlayDir, { recursive: true, force: true }).catch(() => {});
      }
      cancelledIds.delete(exportId);
    }
  },
  {
    connection: redisConnection,
    concurrency: 1,
  }
);

worker.on('ready', () => {
  console.log(`[worker] Listening on queue "${EXPORT_QUEUE_NAME}"`);
});

worker.on('failed', (job, err) => {
  console.error(`[worker] Job ${job?.id} failed:`, err.message);
});