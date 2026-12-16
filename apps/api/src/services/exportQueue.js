import { Queue } from 'bullmq';
import Redis from 'ioredis';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import { buildFfmpegExportPlan } from '@clipper/media-engine';
import { pool } from '../database/db.js';
import {
  UPLOADS_DIR,
  getProjectUploadDir,
  resolveUploadFilePath,
  toRelativeUploadFilename,
  toUploadPublicUrl,
} from '../utils/storagePaths.js';

export const EXPORT_QUEUE_NAME = 'video-exports';
export const EXPORT_CANCEL_CHANNEL = 'clipper:export:cancel';

const OVERLAYS_ROOT = path.join(UPLOADS_DIR, 'export-overlays');
const EXPORTS_DIR = path.resolve(import.meta.dirname, '../../exports');
fs.mkdirSync(EXPORTS_DIR, { recursive: true });

export const redisConnection = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: null,
};

export const exportQueue = new Queue(EXPORT_QUEUE_NAME, {
  connection: redisConnection,
});

const redisPub = new Redis(redisConnection);

export async function checkRedisAvailable() {
  try {
    const pong = await redisPub.ping();
    return { available: pong === 'PONG' };
  } catch (err) {
    return { available: false, error: err.message };
  }
}

function parseJsonColumn(value) {
  if (!value) return null;
  if (typeof value === 'string') return JSON.parse(value);
  return value;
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

  // 1. Direct relative path ("projects/<id>/<file>" or legacy "<file>")
  const direct = resolveUploadFilePath(asset.filename);
  if (direct) return direct;

  // 2. Fallback from asset.url ("/uploads/projects/<id>/<file>")
  if (asset.url) {
    const fromUrl = String(asset.url).replace(/^\/?uploads\//i, '');
    const resolvedFromUrl = resolveUploadFilePath(fromUrl);
    if (resolvedFromUrl) return resolvedFromUrl;
  }

  // 3. Fallback inside this project's isolated folder if client held a pre-migration filename
  const baseName = path.basename(asset.filename || '');
  if (baseName && projectId) {
    const inProjectDir = path.join(getProjectUploadDir(projectId), baseName);
    if (fs.existsSync(inProjectDir)) {
      return inProjectDir;
    }
  }

  return null;
}

function normalizeProjectAssetsForWorker(project) {
  if (!project?.assets || typeof project.assets !== 'object') return project;
  const nextAssets = { ...project.assets };

  for (const [id, asset] of Object.entries(nextAssets)) {
    const absPath = resolveProjectAssetPath(asset, project.id);
    if (!absPath) continue;
    const rel = path.relative(UPLOADS_DIR, absPath).replace(/\\/g, '/');
    if (rel && !rel.startsWith('..')) {
      nextAssets[id] = {
        ...asset,
        filename: rel,
        url: toUploadPublicUrl(rel),
      };
    } else if (project.id && asset?.filename) {
      const fallbackRel = toRelativeUploadFilename(project.id, asset.filename);
      nextAssets[id] = {
        ...asset,
        filename: fallbackRel,
        url: toUploadPublicUrl(fallbackRel),
      };
    }
  }

  return { ...project, assets: nextAssets };
}

export function mapExportRow(row, { includeInternalPath = false } = {}) {
  if (!row) return null;
  const mapped = {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    progress: row.progress,
    settings: parseJsonColumn(row.settings_json),
    totalDuration: row.total_duration,
    outputFilename: row.output_filename,
    downloadUrl: row.download_url,
    outputMetadata: parseJsonColumn(row.output_metadata_json),
    error: row.error_message,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
  if (includeInternalPath) {
    mapped.outputPath = row.output_path;
  }
  return mapped;
}

export async function enqueueExportJob({ project, exportSettings }) {
  const exportId = `exp_${crypto.randomUUID().slice(0, 12)}`;
  const safeBase = sanitizeFileName(project.title);
  const outputFilename = `${safeBase}_${exportId}.mp4`;
  const outputPath = path.join(EXPORTS_DIR, outputFilename);

  const normalizedProject = normalizeProjectAssetsForWorker(project);

  // Validate project + source files synchronously before queueing
  const plan = buildFfmpegExportPlan({
    project: normalizedProject,
    exportSettings,
    outputPath,
    resolveAssetPath: (asset) =>
      resolveProjectAssetPath(asset, normalizedProject.id),
  });

  const mergedSettings = {
    ...plan.settings,
    ...(exportSettings && typeof exportSettings === 'object'
      ? exportSettings
      : {}),
    overlayId: exportSettings?.overlayId
      ? path.basename(String(exportSettings.overlayId))
      : null,
    captionStyle: exportSettings?.captionStyle || 'box',
  };

  // Only link project_id if it exists in MySQL projects table
  let dbProjectId = null;
  if (normalizedProject.id) {
    const [rows] = await pool.query('SELECT id FROM projects WHERE id = ?', [
      normalizedProject.id,
    ]);
    if (rows.length > 0) {
      dbProjectId = normalizedProject.id;
    } else {
      const title =
        String(normalizedProject.title || 'Untitled Project')
          .trim()
          .slice(0, 255) || 'Untitled Project';
      await pool.query(
        `INSERT IGNORE INTO projects (id, title, schema_version, clip_count, total_duration)
         VALUES (?, ?, ?, ?, 0)`,
        [
          normalizedProject.id,
          title,
          normalizedProject.schemaVersion || 1,
          normalizedProject.clips?.length || 0,
        ]
      );
      dbProjectId = normalizedProject.id;
    }
  }

  await pool.query(
    `INSERT INTO exports (
      id, project_id, status, progress, settings_json, total_duration,
      output_filename, output_path
    ) VALUES (?, ?, 'queued', 0, ?, ?, ?, ?)`,
    [
      exportId,
      dbProjectId,
      JSON.stringify(mergedSettings),
      plan.totalDuration,
      outputFilename,
      outputPath,
    ]
  );

  await exportQueue.add(
    'render-mp4',
    {
      exportId,
      project: normalizedProject,
      exportSettings: mergedSettings,
      outputFilename,
      outputPath,
    },
    {
      jobId: exportId,
      removeOnComplete: 50,
      removeOnFail: 50,
    }
  );

  return getExportJob(exportId);
}

export async function getExportJob(exportId, options = {}) {
  const [rows] = await pool.query('SELECT * FROM exports WHERE id = ?', [
    exportId,
  ]);
  return rows.length ? mapExportRow(rows[0], options) : null;
}

export async function listProjectExports(projectId) {
  const [rows] = await pool.query(
    `SELECT * FROM exports
     WHERE project_id = ?
     ORDER BY created_at DESC
     LIMIT 10`,
    [projectId]
  );
  return rows.map((row) => mapExportRow(row));
}

export async function cancelExportJob(exportId) {
  const existing = await getExportJob(exportId, { includeInternalPath: true });
  if (!existing) return null;

  if (existing.status === 'queued' || existing.status === 'processing') {
    await pool.query(
      `UPDATE exports
       SET status = 'cancelled', error_message = 'Export cancelled by user.'
       WHERE id = ? AND status IN ('queued', 'processing')`,
      [exportId]
    );

    const bullJob = await exportQueue.getJob(exportId);
    if (bullJob) {
      const state = await bullJob.getState();
      if (state === 'waiting' || state === 'delayed') {
        await bullJob.remove().catch(() => {});
      }
    }

    await redisPub.publish(EXPORT_CANCEL_CHANNEL, exportId);
    await fsp.unlink(existing.outputPath).catch(() => {});

    if (existing.settings?.overlayId) {
      const safeOverlayId = path.basename(String(existing.settings.overlayId));
      await fsp
        .rm(path.join(OVERLAYS_ROOT, safeOverlayId), {
          recursive: true,
          force: true,
        })
        .catch(() => {});
    }
  }

  return getExportJob(exportId);
}