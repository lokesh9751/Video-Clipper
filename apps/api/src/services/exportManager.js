import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { buildFfmpegExportPlan } from '@clipper/media-engine';
import { probeMedia } from './ffprobe.js';
import {
  getProjectUploadDir,
  resolveUploadFilePath,
} from '../utils/storagePaths.js';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const EXPORTS_DIR = path.resolve(import.meta.dirname, '../../exports');

fs.mkdirSync(EXPORTS_DIR, { recursive: true });

// In-memory job store for WEB-4 (replaced by MySQL + Redis/BullMQ in WEB-5)
const jobs = new Map();
const runningProcesses = new Map();

export async function checkFfmpegAvailable() {
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], {
      timeout: 5000,
    });
    return {
      available: true,
      version: stdout.split('\n')[0]?.trim() || 'ffmpeg',
    };
  } catch (err) {
    return { available: false, error: err.message };
  }
}

function sanitizeFileName(name) {
  const cleaned = String(name || 'export')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return cleaned || 'export';
}

function resolveProjectAssetPath(asset, projectId) {
  if (!asset) return null;

  const direct = resolveUploadFilePath(asset.filename);
  if (direct) return direct;

  if (asset.url) {
    const fromUrl = String(asset.url).replace(/^\/?uploads\//i, '');
    const resolvedFromUrl = resolveUploadFilePath(fromUrl);
    if (resolvedFromUrl) return resolvedFromUrl;
  }

  const baseName = path.basename(asset.filename || '');
  if (baseName && projectId) {
    const inProjectDir = path.join(getProjectUploadDir(projectId), baseName);
    if (fs.existsSync(inProjectDir)) {
      return inProjectDir;
    }
  }

  return null;
}

export function getExportJob(exportId) {
  return jobs.get(exportId) || null;
}

export function startExportJob({ project, exportSettings }) {
  const exportId = `exp_${crypto.randomUUID().slice(0, 12)}`;
  const safeBase = sanitizeFileName(project.title);
  const outputFilename = `${safeBase}_${exportId}.mp4`;
  const outputPath = path.join(EXPORTS_DIR, outputFilename);

  const plan = buildFfmpegExportPlan({
    project,
    exportSettings,
    outputPath,
    resolveAssetPath: (asset) => resolveProjectAssetPath(asset, project.id),
  });

  const job = {
    id: exportId,
    status: 'processing',
    progress: 0,
    settings: plan.settings,
    totalDuration: plan.totalDuration,
    outputFilename,
    outputPath,
    downloadUrl: null,
    outputMetadata: null,
    error: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
  };

  jobs.set(exportId, job);

  const proc = spawn(FFMPEG_BIN, plan.args, { windowsHide: true });
  runningProcesses.set(exportId, proc);

  let stderrBuf = '';
  let stdoutBuf = '';

  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString();
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() || '';

    for (const line of lines) {
      if (line.startsWith('out_time_us=')) {
        const us = Number(line.slice('out_time_us='.length));
        if (Number.isFinite(us) && plan.totalDuration > 0) {
          const sec = us / 1_000_000;
          const pct = Math.min(
            99,
            Math.max(0, Math.round((sec / plan.totalDuration) * 100))
          );
          job.progress = pct;
        }
      }
    }
  });

  proc.stderr.on('data', (chunk) => {
    stderrBuf = (stderrBuf + chunk.toString()).slice(-4000);
  });

  proc.on('error', async (err) => {
    runningProcesses.delete(exportId);
    job.status = 'failed';
    job.error = `Failed to launch FFmpeg: ${err.message}`;
    await fsp.unlink(outputPath).catch(() => {});
  });

  proc.on('close', async (code) => {
    runningProcesses.delete(exportId);

    if (job.status === 'cancelled') {
      await fsp.unlink(outputPath).catch(() => {});
      return;
    }

    if (code !== 0) {
      job.status = 'failed';
      job.error = stderrBuf.trim() || `FFmpeg exited with code ${code}.`;
      await fsp.unlink(outputPath).catch(() => {});
      return;
    }

    try {
      const metadata = await probeMedia(outputPath);
      job.outputMetadata = metadata;
      job.progress = 100;
      job.status = 'completed';
      job.downloadUrl = `/api/v1/exports/${exportId}/download`;
      job.completedAt = new Date().toISOString();
    } catch (verifyErr) {
      job.status = 'failed';
      job.error = `Rendered file failed verification: ${verifyErr.message}`;
      await fsp.unlink(outputPath).catch(() => {});
    }
  });

  return serializeJob(job);
}

export async function cancelExportJob(exportId) {
  const job = jobs.get(exportId);
  if (!job) return null;

  if (job.status === 'processing') {
    job.status = 'cancelled';
    job.error = 'Export cancelled by user.';
    const proc = runningProcesses.get(exportId);
    if (proc) {
      proc.kill('SIGTERM');
    }
    await fsp.unlink(job.outputPath).catch(() => {});
  }
  return serializeJob(job);
}

export function serializeJob(job) {
  if (!job) return null;
  const { outputPath: _internalPath, ...publicJob } = job;
  return publicJob;
}