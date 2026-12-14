import { Queue } from 'bullmq';
import Redis from 'ioredis';
import crypto from 'node:crypto';
import { pool } from '../database/db.js';
import { redisConnection } from './exportQueue.js';

export const IMPORT_QUEUE_NAME = 'media-imports';
export const IMPORT_CANCEL_CHANNEL = 'clipper:import:cancel';

export const importQueue = new Queue(IMPORT_QUEUE_NAME, {
  connection: redisConnection,
});

const redisPub = new Redis(redisConnection);

function parseJsonColumn(value, fallback = {}) {
  if (!value) return fallback;
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

export async function ensureMediaImportsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS media_imports (
      id VARCHAR(64) PRIMARY KEY,
      project_id VARCHAR(64) NULL,
      source_url TEXT NOT NULL,
      platform VARCHAR(32) NOT NULL DEFAULT 'web',
      title VARCHAR(255) NOT NULL DEFAULT 'Imported Video',
      status VARCHAR(32) NOT NULL DEFAULT 'queued',
      progress INT NOT NULL DEFAULT 0,
      options_json JSON NOT NULL,
      asset_id VARCHAR(64) NULL,
      error_message TEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TIMESTAMP NULL,
      CONSTRAINT fk_media_imports_project
        FOREIGN KEY (project_id) REFERENCES projects(id)
        ON DELETE SET NULL,
      CONSTRAINT fk_media_imports_asset
        FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
        ON DELETE SET NULL
    )
  `);
}

function mapAssetRow(row) {
  if (!row || !row.asset_id) return null;
  return {
    assetId: row.asset_id,
    name: row.name,
    filename: row.filename,
    mimeType: row.mime_type,
    url: row.url,
    duration: Number(row.duration),
    width: Number(row.width),
    height: Number(row.height),
    fps: row.fps != null ? Number(row.fps) : null,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    hasAudio: Boolean(row.has_audio),
    bitrate: row.bitrate != null ? Number(row.bitrate) : null,
    sizeBytes: row.size_bytes != null ? Number(row.size_bytes) : null,
    formatName: row.format_name,
    uploadedAt: row.uploaded_at,
  };
}

function mapImportRow(row, asset = null) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    sourceUrl: row.source_url,
    platform: row.platform,
    title: row.title,
    status: row.status,
    progress: Number(row.progress || 0),
    options: parseJsonColumn(row.options_json, {}),
    assetId: row.asset_id,
    asset,
    error: row.error_message,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export async function enqueueMediaImport({
  projectId = null,
  url,
  platform = 'web',
  title = 'Imported Video',
  quality = '1080p',
  startTime = null,
  endTime = null,
}) {
  await ensureMediaImportsTable();

  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('A valid http:// or https:// URL is required.');
  }

  let parsedStart =
    startTime !== null && startTime !== '' && Number.isFinite(Number(startTime))
      ? Math.max(0, Number(startTime))
      : null;
  let parsedEnd =
    endTime !== null && endTime !== '' && Number.isFinite(Number(endTime))
      ? Math.max(0, Number(endTime))
      : null;

  if (parsedStart !== null && parsedEnd !== null && parsedEnd <= parsedStart) {
    throw new Error('End time must be greater than start time.');
  }
  if (parsedStart === null || parsedEnd === null) {
    parsedStart = null;
    parsedEnd = null;
  }

  let dbProjectId = null;
  if (projectId && projectId !== 'local-draft') {
    const [rows] = await pool.query('SELECT id FROM projects WHERE id = ?', [
      projectId,
    ]);
    if (rows.length > 0) {
      dbProjectId = projectId;
    }
  }

  const importId = `imp_${crypto.randomUUID().slice(0, 12)}`;
  const cleanTitle =
    String(title || 'Imported Video').trim().slice(0, 255) || 'Imported Video';
  const options = {
    quality: String(quality || '1080p'),
    startTime: parsedStart,
    endTime: parsedEnd,
  };

  await pool.query(
    `INSERT INTO media_imports (
      id, project_id, source_url, platform, title, status, progress, options_json
    ) VALUES (?, ?, ?, ?, ?, 'queued', 0, ?)`,
    [
      importId,
      dbProjectId,
      cleanUrl,
      String(platform || 'web').slice(0, 32),
      cleanTitle,
      JSON.stringify(options),
    ]
  );

  await importQueue.add(
    'download-url',
    {
      importId,
      projectId: dbProjectId,
      url: cleanUrl,
      platform: String(platform || 'web'),
      title: cleanTitle,
      options,
    },
    {
      jobId: importId,
      removeOnComplete: 50,
      removeOnFail: 50,
    }
  );

  return getMediaImportJob(importId);
}

export async function getMediaImportJob(importId) {
  await ensureMediaImportsTable();
  const [rows] = await pool.query('SELECT * FROM media_imports WHERE id = ?', [
    importId,
  ]);
  if (rows.length === 0) return null;

  const row = rows[0];
  let asset = null;
  if (row.asset_id) {
    const [assetRows] = await pool.query(
      'SELECT * FROM assets WHERE asset_id = ?',
      [row.asset_id]
    );
    asset = assetRows.length ? mapAssetRow(assetRows[0]) : null;
  }

  return mapImportRow(row, asset);
}

export async function listProjectImports(projectId) {
  await ensureMediaImportsTable();
  const [rows] = await pool.query(
    `SELECT * FROM media_imports
     WHERE project_id = ?
     ORDER BY created_at DESC
     LIMIT 10`,
    [projectId]
  );
  return rows.map((row) => mapImportRow(row));
}

export async function cancelMediaImportJob(importId) {
  const existing = await getMediaImportJob(importId);
  if (!existing) return null;

  if (
    existing.status === 'queued' ||
    existing.status === 'downloading' ||
    existing.status === 'processing'
  ) {
    await pool.query(
      `UPDATE media_imports
       SET status = 'cancelled', error_message = 'Import cancelled by user.'
       WHERE id = ? AND status IN ('queued', 'downloading', 'processing')`,
      [importId]
    );

    const bullJob = await importQueue.getJob(importId);
    if (bullJob) {
      const state = await bullJob.getState();
      if (state === 'waiting' || state === 'delayed') {
        await bullJob.remove().catch(() => {});
      }
    }

    await redisPub.publish(IMPORT_CANCEL_CHANNEL, importId);
  }

  return getMediaImportJob(importId);
}