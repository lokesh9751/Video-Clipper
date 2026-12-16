import { Router } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  createProjectDocument,
  getTotalTimelineDuration,
  validateProjectDocument,
} from '@clipper/editor-core';
import { pool } from '../database/db.js';
import { cleanupOrphanAssets } from './assets.js';
import {
  UPLOADS_DIR,
  getLegacyThumbPath,
  getProjectThumbPath,
  getProjectUploadDir,
  moveFileIntoProjectFolder,
  resolveUploadFilePath,
  sanitizeProjectId,
  toRelativeUploadFilename,
  toUploadPublicUrl,
} from '../utils/storagePaths.js';

const router = Router();
const execFileAsync = promisify(execFile);

const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const inFlightThumbs = new Map();
const inFlightMigrations = new Map();

function parseJsonColumn(value) {
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function toAccurateIsoAndMs(nowMs, agoSec) {
  const safeAgo = Math.max(0, Number(agoSec) || 0);
  const ms = Math.round(nowMs - safeAgo * 1000);
  return { ms, iso: new Date(ms).toISOString() };
}

function mapAssetDbRow(row) {
  return {
    assetId: row.asset_id,
    name: row.name,
    filename: row.filename,
    mimeType: row.mime_type,
    url: row.url,
    duration: row.duration,
    width: row.width,
    height: row.height,
    fps: row.fps,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    hasAudio: Boolean(row.has_audio),
    bitrate: row.bitrate,
    sizeBytes: row.size_bytes,
    formatName: row.format_name,
    uploadedAt: row.uploaded_at,
  };
}

async function deleteProjectThumbnail(projectId) {
  const projectThumb = getProjectThumbPath(projectId);
  const legacyThumb = getLegacyThumbPath(projectId);
  if (projectThumb) await fs.unlink(projectThumb).catch(() => {});
  if (legacyThumb) await fs.unlink(legacyThumb).catch(() => {});
}

// Auto-heals clips pointing to a deleted UUID if an identical file (same size/name) survives on disk
async function healMissingProjectAssets(projectId, doc) {
  if (!doc || typeof doc !== 'object') return doc;
  const assetsMap =
    doc.assets && typeof doc.assets === 'object' ? { ...doc.assets } : {};

  const referencedIds = new Set([
    ...Object.keys(assetsMap),
    ...(doc.clips || []).map((c) => c.assetId).filter(Boolean),
    ...(doc.audioClips || []).map((a) => a.assetId).filter(Boolean),
  ]);

  const remap = new Map();

  for (const oldId of referencedIds) {
    const meta = assetsMap[oldId];
    if (meta?.filename && resolveUploadFilePath(meta.filename)) {
      continue;
    }

    const sizeBytes = Number(meta?.sizeBytes || 0);
    const origName = meta?.name || null;
    let replacement = null;

    if (sizeBytes > 0) {
      const [candidates] = await pool.query(
        `SELECT * FROM assets
         WHERE size_bytes = ?
         ORDER BY (name = ?) DESC, uploaded_at DESC`,
        [sizeBytes, origName || '']
      );
      for (const row of candidates) {
        if (!row.filename) continue;
        if (resolveUploadFilePath(row.filename)) {
          replacement = mapAssetDbRow(row);
          break;
        }
      }
    }

    if (!replacement && sizeBytes > 0) {
      const safeId = sanitizeProjectId(projectId);
      const searchDirs = [
        {
          dir: getProjectUploadDir(safeId),
          prefix: safeId ? `projects/${safeId}/` : '',
        },
        { dir: UPLOADS_DIR, prefix: '' },
      ];

      for (const { dir, prefix } of searchDirs) {
        if (!dir || !fsSync.existsSync(dir)) continue;
        const entries = await fs
          .readdir(dir, { withFileTypes: true })
          .catch(() => []);
        for (const entry of entries) {
          if (!entry.isFile() || entry.name === 'thumbnail.jpg') continue;
          const fullPath = path.join(dir, entry.name);
          const stat = await fs.stat(fullPath).catch(() => null);
          if (!stat || stat.size !== sizeBytes) continue;

          const relFilename = `${prefix}${entry.name}`;
          const [byFile] = await pool.query(
            'SELECT * FROM assets WHERE filename IN (?, ?) LIMIT 1',
            [relFilename, entry.name]
          );
          if (byFile.length > 0) {
            replacement = mapAssetDbRow(byFile[0]);
          } else {
            const newId = path.parse(entry.name).name;
            replacement = {
              ...meta,
              assetId: newId,
              filename: relFilename,
              url: toUploadPublicUrl(relFilename),
            };
            await pool
              .query(
                `INSERT IGNORE INTO assets (
                  asset_id, name, filename, mime_type, url, duration, width, height, fps,
                  video_codec, audio_codec, has_audio, bitrate, size_bytes, format_name
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  replacement.assetId,
                  replacement.name || entry.name,
                  replacement.filename,
                  replacement.mimeType || 'video/mp4',
                  replacement.url,
                  replacement.duration || 0,
                  replacement.width || 0,
                  replacement.height || 0,
                  replacement.fps || null,
                  replacement.videoCodec || 'h264',
                  replacement.audioCodec || 'aac',
                  replacement.hasAudio ? 1 : 0,
                  replacement.bitrate || null,
                  replacement.sizeBytes || stat.size,
                  replacement.formatName || 'mp4',
                ]
              )
              .catch(() => {});
          }
          break;
        }
        if (replacement) break;
      }
    }

    if (replacement) {
      remap.set(oldId, replacement);
    }
  }

  if (remap.size === 0) return doc;

  const nextAssets = { ...assetsMap };
  for (const [oldId, repl] of remap.entries()) {
    const prevHidden = Boolean(nextAssets[oldId]?.hiddenInBin);
    delete nextAssets[oldId];
    nextAssets[repl.assetId] = prevHidden
      ? { ...repl, hiddenInBin: true }
      : { ...repl };
  }

  const mapId = (id) => (remap.has(id) ? remap.get(id).assetId : id);

  const healedDoc = {
    ...doc,
    assets: nextAssets,
    clips: (doc.clips || []).map((c) => ({ ...c, assetId: mapId(c.assetId) })),
    audioClips: (doc.audioClips || []).map((a) => ({
      ...a,
      assetId: mapId(a.assetId),
    })),
    captions: (doc.captions || []).map((cap) =>
      cap.assetId ? { ...cap, assetId: mapId(cap.assetId) } : cap
    ),
  };

  try {
    await pool.query(
      'UPDATE project_documents SET document_json = ? WHERE project_id = ?',
      [JSON.stringify(healedDoc), projectId]
    );
    for (const [oldId, repl] of remap.entries()) {
      await pool.query(
        'DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?',
        [projectId, oldId]
      );
      await pool.query(
        'INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)',
        [projectId, repl.assetId]
      );
      console.log(
        `[projects] Auto-relinked missing media in ${projectId}: ${oldId} -> ${repl.assetId}`
      );
    }
    await deleteProjectThumbnail(projectId);
  } catch (err) {
    console.warn('[projects] Auto-relink persist warning:', err.message);
  }

  return healedDoc;
}

// Automatically moves existing legacy uploads/*.mp4 and thumbnails/*.jpg into uploads/projects/<projectId>/
async function migrateLegacyProjectAssets(projectId, docInput = null) {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) return docInput;

  if (inFlightMigrations.has(safeId)) {
    await inFlightMigrations.get(safeId);
    if (docInput) {
      const [rows] = await pool.query(
        'SELECT document_json FROM project_documents WHERE project_id = ?',
        [projectId]
      );
      if (rows.length > 0) {
        try {
          return parseJsonColumn(rows[0].document_json);
        } catch {
          return docInput;
        }
      }
    }
    return docInput;
  }

  const job = (async () => {
    let doc = docInput;
    if (!doc) {
      const [docRows] = await pool.query(
        'SELECT document_json FROM project_documents WHERE project_id = ?',
        [projectId]
      );
      if (docRows.length > 0) {
        try {
          doc = parseJsonColumn(docRows[0].document_json);
        } catch {
          doc = null;
        }
      }
    }

    if (doc) {
      doc = await healMissingProjectAssets(projectId, doc);
    }

    // Move legacy uploads/thumbnails/<projectId>.jpg -> uploads/projects/<projectId>/thumbnail.jpg
    const legacyThumb = getLegacyThumbPath(safeId);
    const projectThumb = getProjectThumbPath(safeId);
    if (legacyThumb && projectThumb && fsSync.existsSync(legacyThumb)) {
      if (!fsSync.existsSync(projectThumb)) {
        await fs.mkdir(path.dirname(projectThumb), { recursive: true });
        await fs.rename(legacyThumb, projectThumb).catch(async () => {
          await fs.copyFile(legacyThumb, projectThumb).catch(() => {});
          await fs.unlink(legacyThumb).catch(() => {});
        });
      } else {
        await fs.unlink(legacyThumb).catch(() => {});
      }
    }

    const [linkRows] = await pool.query(
      'SELECT asset_id FROM project_assets WHERE project_id = ?',
      [projectId]
    );

    const candidateIds = new Set([
      ...linkRows.map((r) => r.asset_id),
      ...Object.keys(doc?.assets || {}),
      ...(doc?.clips || []).map((c) => c.assetId).filter(Boolean),
      ...(doc?.audioClips || []).map((a) => a.assetId).filter(Boolean),
    ]);

    const targetPrefix = `projects/${safeId}/`;
    const nextAssets =
      doc?.assets && typeof doc.assets === 'object' ? { ...doc.assets } : {};
    const idRemap = new Map();
    let docChanged = false;

    for (const assetId of candidateIds) {
      const [assetRows] = await pool.query(
        'SELECT * FROM assets WHERE asset_id = ? LIMIT 1',
        [assetId]
      );
      const dbRow = assetRows[0] || null;
      const docMeta = nextAssets[assetId] || null;
      const currentFilename = dbRow?.filename || docMeta?.filename || null;
      if (!currentFilename) continue;

      const normalizedName = String(currentFilename).replace(/\\/g, '/');

      // Already inside this project's folder — just keep document_json synced
      if (normalizedName.startsWith(targetPrefix)) {
        const expectedUrl = toUploadPublicUrl(normalizedName);
        if (
          docMeta &&
          (docMeta.filename !== normalizedName || docMeta.url !== expectedUrl)
        ) {
          nextAssets[assetId] = {
            ...docMeta,
            filename: normalizedName,
            url: expectedUrl,
          };
          docChanged = true;
        }
        continue;
      }

      // Only migrate legacy flat root files (not another project's folder)
      if (normalizedName.startsWith('projects/')) {
        continue;
      }

      const currentAbsPath = resolveUploadFilePath(normalizedName);
      if (!currentAbsPath) continue;

      const [otherLinks] = await pool.query(
        'SELECT COUNT(*) AS cnt FROM project_assets WHERE asset_id = ? AND project_id <> ?',
        [assetId, projectId]
      );
      const [otherDocs] = await pool.query(
        'SELECT COUNT(*) AS cnt FROM project_documents WHERE project_id <> ? AND document_json LIKE ?',
        [projectId, `%${assetId}%`]
      );
      const sharedElsewhere =
        Number(otherLinks?.[0]?.cnt || 0) > 0 ||
        Number(otherDocs?.[0]?.cnt || 0) > 0;

      if (!sharedElsewhere) {
        try {
          const moved = await moveFileIntoProjectFolder(
            currentAbsPath,
            safeId,
            path.basename(currentAbsPath)
          );

          await pool.query(
            'UPDATE assets SET filename = ?, url = ? WHERE asset_id = ?',
            [moved.relFilename, moved.publicUrl, assetId]
          );

          if (docMeta) {
            nextAssets[assetId] = {
              ...docMeta,
              filename: moved.relFilename,
              url: moved.publicUrl,
            };
            docChanged = true;
          } else if (dbRow && doc) {
            nextAssets[assetId] = {
              ...mapAssetDbRow(dbRow),
              filename: moved.relFilename,
              url: moved.publicUrl,
            };
            docChanged = true;
          }

          console.log(
            `[projects] Migrated legacy asset into project folder: ${normalizedName} -> ${moved.relFilename}`
          );
        } catch (err) {
          console.warn(
            `[projects] Skipped moving busy file ${normalizedName}:`,
            err.message
          );
        }
      } else {
        // Shared across multiple legacy projects: clone into this project's isolated folder
        try {
          const ext = path.extname(currentAbsPath).toLowerCase() || '.mp4';
          const newAssetId = crypto.randomUUID();
          const newBasename = `${newAssetId}${ext}`;
          const destDir = getProjectUploadDir(safeId);
          await fs.mkdir(destDir, { recursive: true });
          const destPath = path.join(destDir, newBasename);
          await fs.copyFile(currentAbsPath, destPath);

          const relFilename = toRelativeUploadFilename(safeId, newBasename);
          const publicUrl = toUploadPublicUrl(relFilename);
          const baseAsset = dbRow
            ? mapAssetDbRow(dbRow)
            : { ...(docMeta || {}), assetId };
          const clonedAsset = {
            ...baseAsset,
            assetId: newAssetId,
            filename: relFilename,
            url: publicUrl,
          };

          await pool.query(
            `INSERT IGNORE INTO assets (
              asset_id, name, filename, mime_type, url, duration, width, height, fps,
              video_codec, audio_codec, has_audio, bitrate, size_bytes, format_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              clonedAsset.assetId,
              clonedAsset.name || newBasename,
              clonedAsset.filename,
              clonedAsset.mimeType || 'video/mp4',
              clonedAsset.url,
              clonedAsset.duration || 0,
              clonedAsset.width || 0,
              clonedAsset.height || 0,
              clonedAsset.fps || null,
              clonedAsset.videoCodec || 'h264',
              clonedAsset.audioCodec || null,
              clonedAsset.hasAudio ? 1 : 0,
              clonedAsset.bitrate || null,
              clonedAsset.sizeBytes || null,
              clonedAsset.formatName || 'mp4',
            ]
          );

          await pool.query(
            'DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?',
            [projectId, assetId]
          );
          await pool.query(
            'INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)',
            [projectId, newAssetId]
          );

          await pool
            .query(
              `INSERT IGNORE INTO asset_transcripts (asset_id, language, model_size, segments_json)
               SELECT ?, language, model_size, segments_json FROM asset_transcripts WHERE asset_id = ?`,
              [newAssetId, assetId]
            )
            .catch(() => {});
          await pool
            .query(
              `INSERT IGNORE INTO asset_highlights (asset_id, config_json, audio_analyzed, highlights_json)
               SELECT ?, config_json, audio_analyzed, highlights_json FROM asset_highlights WHERE asset_id = ?`,
              [newAssetId, assetId]
            )
            .catch(() => {});

          idRemap.set(assetId, clonedAsset);
          docChanged = true;
          console.log(
            `[projects] Cloned shared legacy asset into project folder: ${normalizedName} -> ${relFilename}`
          );
        } catch (err) {
          console.warn(
            `[projects] Failed to isolate shared asset ${assetId}:`,
            err.message
          );
        }
      }
    }

    if (doc && docChanged) {
      for (const [oldId, cloned] of idRemap.entries()) {
        const prevHidden = Boolean(nextAssets[oldId]?.hiddenInBin);
        delete nextAssets[oldId];
        nextAssets[cloned.assetId] = prevHidden
          ? { ...cloned, hiddenInBin: true }
          : cloned;
      }

      const mapId = (id) => (idRemap.has(id) ? idRemap.get(id).assetId : id);

      doc = {
        ...doc,
        assets: nextAssets,
        clips: (doc.clips || []).map((c) => ({ ...c, assetId: mapId(c.assetId) })),
        audioClips: (doc.audioClips || []).map((a) => ({
          ...a,
          assetId: mapId(a.assetId),
        })),
        captions: (doc.captions || []).map((cap) =>
          cap.assetId ? { ...cap, assetId: mapId(cap.assetId) } : cap
        ),
      };

      await pool
        .query(
          'UPDATE project_documents SET document_json = ? WHERE project_id = ?',
          [JSON.stringify(doc), projectId]
        )
        .catch(() => {});
    }

    return doc;
  })();

  inFlightMigrations.set(safeId, job);
  try {
    return await job;
  } finally {
    inFlightMigrations.delete(safeId);
  }
}

async function resolveThumbnailSource(projectId, docOverride = null) {
  let doc = docOverride;
  if (!doc) {
    const [docRows] = await pool.query(
      'SELECT document_json FROM project_documents WHERE project_id = ?',
      [projectId]
    );
    if (docRows.length > 0) {
      try {
        doc = parseJsonColumn(docRows[0].document_json);
      } catch {
        doc = null;
      }
    }
  }

  if (doc) {
    doc = await healMissingProjectAssets(projectId, doc);
  }

  const assetsMap =
    doc?.assets && typeof doc.assets === 'object' ? doc.assets : {};
  const clips = Array.isArray(doc?.clips) ? [...doc.clips] : [];

  clips.sort((a, b) => {
    const fcDiff = (a.role === 'facecam' ? 1 : 0) - (b.role === 'facecam' ? 1 : 0);
    if (fcDiff !== 0) return fcDiff;
    const trackDiff = (Number(a.trackIndex) || 0) - (Number(b.trackIndex) || 0);
    if (trackDiff !== 0) return trackDiff;
    return (Number(a.timelineStart) || 0) - (Number(b.timelineStart) || 0);
  });

  const globalCrop = doc?.settings?.cropLayout || null;

  const lookupDiskAsset = async (assetId) => {
    if (!assetId) return null;
    const inDoc = assetsMap[assetId];
    if (
      inDoc?.filename &&
      String(inDoc.videoCodec || '').toLowerCase() !== 'none'
    ) {
      const fullPath = resolveUploadFilePath(inDoc.filename);
      if (fullPath) {
        return { fullPath, duration: Number(inDoc.duration) || 0 };
      }
    }
    const [rows] = await pool.query(
      "SELECT filename, duration, video_codec FROM assets WHERE asset_id = ? AND COALESCE(video_codec, '') <> 'none'",
      [assetId]
    );
    if (rows.length > 0 && rows[0].filename) {
      const fullPath = resolveUploadFilePath(rows[0].filename);
      if (fullPath) {
        return { fullPath, duration: Number(rows[0].duration) || 0 };
      }
    }
    return null;
  };

  for (const clip of clips) {
    const found = await lookupDiskAsset(clip.assetId);
    if (!found) continue;

    const srcStart = Math.max(0, Number(clip.sourceStart) || 0);
    const srcEnd = Number(clip.sourceEnd) || found.duration || srcStart + 2;
    const dur = Math.max(0.1, srcEnd - srcStart);
    const seekSec = Math.max(0, srcStart + Math.min(1.5, dur * 0.25));

    const effectiveCrop =
      clip.crop || (clip.role !== 'facecam' ? globalCrop : null);
    const manualBox =
      effectiveCrop?.mode === 'manual' && effectiveCrop?.manualBox
        ? effectiveCrop.manualBox
        : null;

    return {
      inputPath: found.fullPath,
      seekSec,
      manualBox,
    };
  }

  const [assetRows] = await pool.query(
    `SELECT a.filename, a.duration
     FROM assets a
     JOIN project_assets pa ON pa.asset_id = a.asset_id
     WHERE pa.project_id = ?
       AND COALESCE(a.video_codec, '') <> 'none'
       AND COALESCE(a.width, 0) > 0
     ORDER BY pa.added_at ASC, a.uploaded_at ASC
     LIMIT 3`,
    [projectId]
  );

  for (const row of assetRows) {
    if (!row.filename) continue;
    const fullPath = resolveUploadFilePath(row.filename);
    if (!fullPath) continue;
    const dur = Number(row.duration) || 0;
    const seekSec = dur > 2 ? Math.min(2.0, dur * 0.15) : 0;
    return {
      inputPath: fullPath,
      seekSec,
      manualBox: null,
    };
  }

  return null;
}

async function runFfmpegFrameExtract({ inputPath, seekSec, manualBox, outPath }) {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Number(v) || 0));
  const vfParts = [];

  if (manualBox) {
    const bw = clamp(manualBox.w, 0.1, 1);
    const bh = clamp(manualBox.h, 0.1, 1);
    const bx = clamp(manualBox.x, 0, Math.max(0, 1 - bw));
    const by = clamp(manualBox.y, 0, Math.max(0, 1 - bh));
    vfParts.push(
      `crop=iw*${bw.toFixed(4)}:ih*${bh.toFixed(4)}:iw*${bx.toFixed(4)}:ih*${by.toFixed(4)}`
    );
  }

  vfParts.push("scale='min(640,iw)':-2");
  const vf = vfParts.join(',');

  const tryExtract = async (ss) => {
    const args = ['-y', '-v', 'error'];
    if (ss > 0.01) {
      args.push('-ss', ss.toFixed(3));
    }
    args.push(
      '-i',
      inputPath,
      '-frames:v',
      '1',
      '-vf',
      vf,
      '-q:v',
      '4',
      outPath
    );
    await execFileAsync(FFMPEG_BIN, args, {
      timeout: 20000,
      windowsHide: true,
      maxBuffer: 1024 * 1024 * 4,
    });
    const stat = await fs.stat(outPath).catch(() => null);
    return Boolean(stat && stat.size > 100);
  };

  let ok = await tryExtract(seekSec).catch(() => false);
  if (!ok && seekSec > 0.01) {
    ok = await tryExtract(0).catch(() => false);
  }
  return ok;
}

async function generateProjectThumbnail(projectId, docOverride = null) {
  const thumbPath = getProjectThumbPath(projectId);
  if (!thumbPath) return null;

  if (inFlightThumbs.has(projectId)) {
    return inFlightThumbs.get(projectId);
  }

  const job = (async () => {
    try {
      const source = await resolveThumbnailSource(projectId, docOverride);
      if (!source) return null;

      await fs.mkdir(path.dirname(thumbPath), { recursive: true });
      const tmpPath = `${thumbPath}.${Date.now()}.tmp.jpg`;
      const ok = await runFfmpegFrameExtract({
        ...source,
        outPath: tmpPath,
      });

      if (!ok) {
        await fs.unlink(tmpPath).catch(() => {});
        return null;
      }

      await fs.rename(tmpPath, thumbPath);
      return thumbPath;
    } catch {
      return null;
    } finally {
      inFlightThumbs.delete(projectId);
    }
  })();

  inFlightThumbs.set(projectId, job);
  return job;
}

// GET /api/v1/projects — List non-empty projects, auto-migrate legacy files, & return direct thumbnail URLs
router.get('/', async (_req, res) => {
  try {
    await pool
      .query(
        `DELETE FROM projects
         WHERE clip_count = 0
           AND title = 'Untitled Project'
           AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)
           AND NOT EXISTS (
             SELECT 1 FROM project_assets pa WHERE pa.project_id = projects.id
           )`
      )
      .catch(() => {});

    const [rows] = await pool.query(
      `SELECT
         p.id,
         p.title,
         p.schema_version,
         p.clip_count,
         p.total_duration,
         p.created_at,
         p.updated_at,
         GREATEST(0, TIMESTAMPDIFF(SECOND, p.created_at, NOW())) AS created_ago_sec,
         GREATEST(0, TIMESTAMPDIFF(SECOND, p.updated_at, NOW())) AS updated_ago_sec,
         (SELECT COUNT(*) FROM project_assets pa WHERE pa.project_id = p.id) AS asset_count,
         (
           SELECT COUNT(*)
           FROM project_assets pa
           JOIN assets a ON a.asset_id = pa.asset_id
           WHERE pa.project_id = p.id
             AND COALESCE(a.video_codec, '') <> 'none'
             AND COALESCE(a.width, 0) > 0
         ) AS video_asset_count
       FROM projects p
       WHERE p.clip_count > 0
          OR EXISTS (SELECT 1 FROM project_assets pa WHERE pa.project_id = p.id)
       ORDER BY p.updated_at DESC`
    );

    // Ensure existing projects' legacy root files & thumbnails move into uploads/projects/<id>/
    for (const row of rows) {
      await migrateLegacyProjectAssets(row.id).catch(() => {});
    }

    const nowMs = Date.now();
    const projects = rows.map((row) => {
      const created = toAccurateIsoAndMs(nowMs, row.created_ago_sec);
      const updated = toAccurateIsoAndMs(nowMs, row.updated_ago_sec);
      const hasVideoSource =
        Number(row.clip_count || 0) > 0 || Number(row.video_asset_count || 0) > 0;

      const safeId = sanitizeProjectId(row.id);
      const thumbPath = getProjectThumbPath(row.id);
      let thumbnailUrl = null;

      if (thumbPath && fsSync.existsSync(thumbPath)) {
        const stat = fsSync.statSync(thumbPath);
        thumbnailUrl = `/uploads/projects/${safeId}/thumbnail.jpg?v=${Math.round(stat.mtimeMs)}`;
      } else if (hasVideoSource) {
        thumbnailUrl = `/api/v1/projects/${encodeURIComponent(row.id)}/thumbnail?v=${updated.ms}`;
      }

      return {
        id: row.id,
        title: row.title,
        schemaVersion: row.schema_version,
        clipCount: Number(row.clip_count || 0),
        assetCount: Number(row.asset_count || 0),
        totalDuration: Number(row.total_duration || 0),
        createdAt: created.iso,
        updatedAt: updated.iso,
        createdAtMs: created.ms,
        updatedAtMs: updated.ms,
        thumbnailUrl,
      };
    });

    return res.json({ projects });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to list projects.' });
  }
});

// POST /api/v1/projects — Create a new empty project
router.post('/', async (req, res) => {
  const rawTitle = String(req.body?.title || 'Untitled Project').trim();
  const title = rawTitle.slice(0, 255) || 'Untitled Project';
  const id = `proj_${crypto.randomUUID().slice(0, 12)}`;
  const doc = createProjectDocument({ id, title });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO projects (id, title, schema_version, clip_count, total_duration)
       VALUES (?, ?, ?, 0, 0)`,
      [id, title, doc.schemaVersion]
    );
    await conn.query(
      `INSERT INTO project_documents (project_id, schema_version, document_json)
       VALUES (?, ?, ?)`,
      [id, doc.schemaVersion, JSON.stringify(doc)]
    );
    await conn.commit();

    return res.status(201).json({ project: doc });
  } catch (err) {
    await conn.rollback();
    return res
      .status(500)
      .json({ error: err.message || 'Failed to create project.' });
  } finally {
    conn.release();
  }
});

// GET /api/v1/projects/:id/thumbnail — Auto-generates & serves uploads/projects/<id>/thumbnail.jpg
router.get('/:id/thumbnail', async (req, res) => {
  const projectId = req.params.id;
  const thumbPath = getProjectThumbPath(projectId);
  if (!thumbPath) {
    return res.status(400).end();
  }

  try {
    const force = req.query.refresh === '1';
    let targetPath = thumbPath;

    if (force || !fsSync.existsSync(targetPath)) {
      targetPath = await generateProjectThumbnail(projectId);
    }

    if (!targetPath || !fsSync.existsSync(targetPath)) {
      return res.status(404).end();
    }

    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(targetPath);
  } catch {
    return res.status(404).end();
  }
});

// GET /api/v1/projects/:id — Load full project document (with auto-relink & legacy folder migration)
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.title, p.created_at, p.updated_at, d.document_json
       FROM projects p
       JOIN project_documents d ON d.project_id = p.id
       WHERE p.id = ?`,
      [req.params.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const row = rows[0];
    const parsedDoc = parseJsonColumn(row.document_json);
    const migratedDoc = await migrateLegacyProjectAssets(row.id, parsedDoc);

    return res.json({
      project: {
        ...migratedDoc,
        id: row.id,
        title: row.title,
      },
      meta: {
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to read project.' });
  }
});

// PUT /api/v1/projects/:id — Save/update project document, refresh per-project thumbnail & clean removed media
router.put('/:id', async (req, res) => {
  const incoming = req.body?.project;
  const validation = validateProjectDocument(incoming);

  if (!validation.valid) {
    return res.status(400).json({
      error: `Invalid project document: ${validation.errors.join(' ')}`,
    });
  }

  const projectId = req.params.id;
  const title =
    String(incoming.title || 'Untitled Project')
      .trim()
      .slice(0, 255) || 'Untitled Project';
  const normalizedDoc = { ...incoming, id: projectId, title };
  const clipCount = normalizedDoc.clips.length;
  const totalDuration = getTotalTimelineDuration(normalizedDoc.clips);

  const activeAssetSet = new Set([
    ...Object.keys(normalizedDoc.assets || {}),
    ...(normalizedDoc.clips || []).map((c) => c.assetId).filter(Boolean),
    ...(normalizedDoc.audioClips || []).map((a) => a.assetId).filter(Boolean),
  ]);

  let removedAssetIds = [];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [prevLinkRows] = await pool.query(
      'SELECT asset_id FROM project_assets WHERE project_id = ?',
      [projectId]
    );
    const prevAssetIds = prevLinkRows.map((r) => r.asset_id);
    removedAssetIds = prevAssetIds.filter((id) => !activeAssetSet.has(id));

    const [existing] = await conn.query(
      'SELECT id FROM projects WHERE id = ?',
      [projectId]
    );

    if (existing.length === 0) {
      await conn.query(
        `INSERT INTO projects (id, title, schema_version, clip_count, total_duration)
         VALUES (?, ?, ?, ?, ?)`,
        [projectId, title, normalizedDoc.schemaVersion, clipCount, totalDuration]
      );
      await conn.query(
        `INSERT INTO project_documents (project_id, schema_version, document_json)
         VALUES (?, ?, ?)`,
        [projectId, normalizedDoc.schemaVersion, JSON.stringify(normalizedDoc)]
      );
    } else {
      await conn.query(
        `UPDATE projects
         SET title = ?, schema_version = ?, clip_count = ?, total_duration = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [title, normalizedDoc.schemaVersion, clipCount, totalDuration, projectId]
      );
      await conn.query(
        `UPDATE project_documents
         SET schema_version = ?, document_json = ?
         WHERE project_id = ?`,
        [normalizedDoc.schemaVersion, JSON.stringify(normalizedDoc), projectId]
      );
    }

    for (const assetId of activeAssetSet) {
      await conn.query(
        `INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)`,
        [projectId, assetId]
      );
    }

    for (const removedId of removedAssetIds) {
      await conn.query(
        `DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?`,
        [projectId, removedId]
      );
    }

    await conn.commit();

    if (removedAssetIds.length > 0) {
      await cleanupOrphanAssets(removedAssetIds);
    }

    await deleteProjectThumbnail(projectId);
    generateProjectThumbnail(projectId, normalizedDoc).catch(() => {});

    return res.json({
      project: normalizedDoc,
      savedAt: new Date().toISOString(),
    });
  } catch (err) {
    await conn.rollback();
    return res
      .status(500)
      .json({ error: err.message || 'Failed to save project.' });
  } finally {
    conn.release();
  }
});

// DELETE /api/v1/projects/:id — Delete project DB records + remove entire uploads/projects/<id>/ folder cleanly
router.delete('/:id', async (req, res) => {
  const projectId = req.params.id;
  try {
    const [linkRows] = await pool.query(
      'SELECT asset_id FROM project_assets WHERE project_id = ?',
      [projectId]
    );
    const [docRows] = await pool.query(
      'SELECT document_json FROM project_documents WHERE project_id = ?',
      [projectId]
    );

    const candidateIds = new Set(linkRows.map((r) => r.asset_id));
    if (docRows.length > 0) {
      try {
        const doc = parseJsonColumn(docRows[0].document_json);
        for (const id of Object.keys(doc?.assets || {})) {
          candidateIds.add(id);
        }
      } catch {
        // ignore malformed json
      }
    }

    await pool.query('DELETE FROM project_assets WHERE project_id = ?', [
      projectId,
    ]);
    const [result] = await pool.query('DELETE FROM projects WHERE id = ?', [
      projectId,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    await deleteProjectThumbnail(projectId);
    const deletedFiles = await cleanupOrphanAssets(Array.from(candidateIds));

    const safeId = sanitizeProjectId(projectId);
    if (safeId) {
      const [sharedRows] = await pool.query(
        `SELECT COUNT(*) AS cnt
         FROM assets a
         JOIN project_assets pa ON pa.asset_id = a.asset_id
         WHERE a.filename LIKE ?`,
        [`projects/${safeId}/%`]
      );
      if (Number(sharedRows?.[0]?.cnt || 0) === 0) {
        const projectDir = getProjectUploadDir(safeId);
        if (fsSync.existsSync(projectDir)) {
          await fs
            .rm(projectDir, { recursive: true, force: true })
            .catch(() => {});
          console.log(
            `[projects] Removed project media folder: projects/${safeId}`
          );
        }
      }
    }

    return res.json({
      deleted: true,
      id: projectId,
      deletedFiles,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to delete project.' });
  }
});

export default router;