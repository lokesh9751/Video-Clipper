import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { probeMedia } from '../services/ffprobe.js';
import { requestFacecamDetect } from '../services/aiClient.js';
import { pool } from '../database/db.js';
import {
  UPLOADS_DIR,
  getProjectUploadDir,
  moveFileIntoProjectFolder,
  resolveUploadFilePath,
  toRelativeUploadFilename,
  toUploadPublicUrl,
} from '../utils/storagePaths.js';

const router = Router();
const execFileAsync = promisify(execFile);

const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000'
).replace(/\/+$/, '');
const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024;
const MAX_AUDIO_SIZE_BYTES = 120 * 1024 * 1024;

const ALLOWED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'application/octet-stream',
]);

const ALLOWED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.aac',
  '.flac',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fsSync.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const id = crypto.randomUUID();
    cb(null, `${id}${ext}`);
  },
});

const uploadVideo = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (
      !ALLOWED_VIDEO_EXTENSIONS.has(ext) ||
      !ALLOWED_VIDEO_MIMES.has(file.mimetype)
    ) {
      return cb(
        new Error(
          'Unsupported video format. Allowed types: MP4, MOV, WebM, MKV.'
        )
      );
    }
    cb(null, true);
  },
});

const uploadAudio = multer({
  storage,
  limits: { fileSize: MAX_AUDIO_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
      return cb(
        new Error(
          'Unsupported audio format. Allowed types: MP3, WAV, M4A, OGG, AAC, FLAC.'
        )
      );
    }
    cb(null, true);
  },
});

async function probeAudioOnly(filePath) {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    { timeout: 15000, maxBuffer: 1024 * 1024 * 5 }
  );
  const parsed = JSON.parse(stdout);
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const format = parsed.format || {};
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  if (!audioStream) {
    throw new Error('Uploaded file has no readable audio stream.');
  }

  return {
    duration:
      Math.round(Number(format.duration ?? audioStream.duration ?? 0) * 1000) /
      1000,
    width: 0,
    height: 0,
    fps: null,
    videoCodec: 'none',
    audioCodec: audioStream.codec_name || 'audio',
    hasAudio: true,
    bitrate: format.bit_rate ? Number(format.bit_rate) : null,
    sizeBytes: format.size ? Number(format.size) : null,
    formatName: format.format_name || 'audio',
  };
}

function mapAssetRow(row) {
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

async function saveAssetToDb(asset) {
  await pool.query(
    `INSERT IGNORE INTO assets (
      asset_id, name, filename, mime_type, url, duration, width, height, fps,
      video_codec, audio_codec, has_audio, bitrate, size_bytes, format_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      asset.assetId,
      asset.name,
      asset.filename,
      asset.mimeType,
      asset.url,
      asset.duration,
      asset.width,
      asset.height,
      asset.fps,
      asset.videoCodec,
      asset.audioCodec,
      asset.hasAudio ? 1 : 0,
      asset.bitrate,
      asset.sizeBytes,
      asset.formatName,
    ]
  );
}

async function linkAssetToProject(projectId, assetId) {
  if (!projectId || !assetId) return;
  const [projRows] = await pool.query('SELECT id FROM projects WHERE id = ?', [
    projectId,
  ]);
  if (projRows.length === 0) return;

  await pool.query(
    `INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)`,
    [projectId, assetId]
  );
}

async function isAssetUsedInAnyTimeline(assetId) {
  const [docRows] = await pool.query(
    'SELECT project_id, document_json FROM project_documents WHERE document_json LIKE ?',
    [`%${assetId}%`]
  );
  for (const row of docRows) {
    try {
      const doc =
        typeof row.document_json === 'string'
          ? JSON.parse(row.document_json)
          : row.document_json;
      const inClips = (doc?.clips || []).some((c) => c.assetId === assetId);
      const inAudio = (doc?.audioClips || []).some(
        (a) => a.assetId === assetId
      );
      if (inClips || inAudio) return true;
    } catch {
      // ignore malformed json
    }
  }
  return false;
}

// GET /api/v1/assets?projectId=...
router.get('/', async (req, res) => {
  const projectId = req.query.projectId ? String(req.query.projectId) : null;

  try {
    if (!projectId) {
      return res.json({ assets: [] });
    }

    const [rows] = await pool.query(
      `SELECT a.*
       FROM assets a
       JOIN project_assets pa ON pa.asset_id = a.asset_id
       WHERE pa.project_id = ?
       ORDER BY pa.added_at DESC, a.uploaded_at DESC`,
      [projectId]
    );

    return res.json({ assets: rows.map(mapAssetRow) });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Failed to load project media library.',
    });
  }
});

// POST /api/v1/assets/upload (Video -> stored inside uploads/projects/<projectId>/)
router.post('/upload', (req, res) => {
  uploadVideo.single('video')(req, res, async (uploadErr) => {
    if (uploadErr) {
      if (uploadErr.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'File exceeds the 500 MB development upload limit.',
        });
      }
      return res.status(400).json({ error: uploadErr.message });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No video file was provided.' });
    }

    let finalPath = req.file.path;
    try {
      const projectId = req.body?.projectId
        ? String(req.body.projectId).trim()
        : null;
      const moved = await moveFileIntoProjectFolder(
        req.file.path,
        projectId,
        req.file.filename
      );
      finalPath = moved.absPath;

      const metadata = await probeMedia(finalPath);
      const assetId = path.parse(req.file.filename).name;

      const asset = {
        assetId,
        name: req.file.originalname,
        filename: moved.relFilename,
        mimeType: req.file.mimetype,
        url: moved.publicUrl,
        ...metadata,
        sizeBytes: metadata.sizeBytes ?? req.file.size,
        uploadedAt: new Date().toISOString(),
      };

      await saveAssetToDb(asset);
      await linkAssetToProject(projectId, assetId);

      return res.status(201).json({ asset });
    } catch (probeErr) {
      await fs.unlink(finalPath).catch(() => {});
      return res.status(422).json({
        error: probeErr.message || 'Could not extract video metadata.',
      });
    }
  });
});

// POST /api/v1/assets/upload-audio (External Audio -> stored inside uploads/projects/<projectId>/)
router.post('/upload-audio', (req, res) => {
  uploadAudio.single('audio')(req, res, async (uploadErr) => {
    if (uploadErr) {
      if (uploadErr.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: 'Audio file exceeds the 120 MB upload limit.',
        });
      }
      return res.status(400).json({ error: uploadErr.message });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No audio file was provided.' });
    }

    let finalPath = req.file.path;
    try {
      const projectId = req.body?.projectId
        ? String(req.body.projectId).trim()
        : null;
      const moved = await moveFileIntoProjectFolder(
        req.file.path,
        projectId,
        req.file.filename
      );
      finalPath = moved.absPath;

      const metadata = await probeAudioOnly(finalPath);
      const assetId = path.parse(req.file.filename).name;
      const ext = path.extname(req.file.filename).toLowerCase();
      const mimeType =
        req.file.mimetype && req.file.mimetype.startsWith('audio/')
          ? req.file.mimetype
          : ext === '.wav'
            ? 'audio/wav'
            : ext === '.ogg'
              ? 'audio/ogg'
              : ext === '.m4a'
                ? 'audio/mp4'
                : 'audio/mpeg';

      const asset = {
        assetId,
        name: req.file.originalname,
        filename: moved.relFilename,
        mimeType,
        url: moved.publicUrl,
        ...metadata,
        sizeBytes: metadata.sizeBytes ?? req.file.size,
        uploadedAt: new Date().toISOString(),
      };

      await saveAssetToDb(asset);
      await linkAssetToProject(projectId, assetId);

      return res.status(201).json({ asset });
    } catch (probeErr) {
      await fs.unlink(finalPath).catch(() => {});
      return res.status(422).json({
        error: probeErr.message || 'Could not extract audio metadata.',
      });
    }
  });
});

// POST /api/v1/assets/:assetId/detect-facecam
router.post('/:assetId/detect-facecam', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT asset_id, filename FROM assets WHERE asset_id = ?',
      [req.params.assetId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Source asset not found.' });
    }

    const fullPath = resolveUploadFilePath(rows[0].filename);
    if (!fullPath) {
      return res.status(404).json({ error: 'Source file is missing on disk.' });
    }

    const detection = await requestFacecamDetect({ filePath: fullPath });
    return res.json({ detection });
  } catch (err) {
    return res.status(502).json({
      error:
        err.message ||
        'Facecam detection failed. Confirm `npm run dev:ai` is running.',
    });
  }
});

// POST /api/v1/assets/:assetId/analyze-facecam-scenes
router.post('/:assetId/analyze-facecam-scenes', async (req, res) => {
  const { startTime = null, endTime = null } = req.body || {};

  try {
    const [rows] = await pool.query(
      'SELECT asset_id, filename FROM assets WHERE asset_id = ?',
      [req.params.assetId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Source asset not found.' });
    }

    const fullPath = resolveUploadFilePath(rows[0].filename);
    if (!fullPath) {
      return res.status(404).json({ error: 'Source file is missing on disk.' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);

    let aiRes;
    try {
      aiRes = await fetch(`${AI_SERVICE_URL}/facecam/analyze-scenes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: fullPath,
          startTime: startTime != null ? Number(startTime) : null,
          endTime: endTime != null ? Number(endTime) : null,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const payload = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      throw new Error(
        payload?.detail ||
          payload?.error ||
          `AI scene analysis failed (${aiRes.status}).`
      );
    }

    return res.json({ analysis: payload });
  } catch (err) {
    return res.status(502).json({
      error:
        err.name === 'AbortError'
          ? 'Scene facecam analysis timed out.'
          : err.message ||
            'Scene facecam analysis failed. Confirm `npm run dev:ai` is running.',
    });
  }
});

// POST /api/v1/assets/:assetId/extract-facecam
router.post('/:assetId/extract-facecam', async (req, res) => {
  const {
    box = null,
    projectId = null,
    name = null,
    startTime = null,
    endTime = null,
    includeAudio = false,
  } = req.body || {};

  if (!box || typeof box !== 'object') {
    return res.status(400).json({ error: 'Crop box coordinates are required.' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT asset_id, name, filename, duration FROM assets WHERE asset_id = ?',
      [req.params.assetId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Source asset not found.' });
    }

    const srcRow = rows[0];
    const inputPath = resolveUploadFilePath(srcRow.filename);
    if (!inputPath) {
      return res.status(404).json({ error: 'Source file is missing on disk.' });
    }

    const clamp = (v, min, max) => Math.max(min, Math.min(max, Number(v) || 0));
    const bw = clamp(box.w, 0.08, 1);
    const bh = clamp(box.h, 0.08, 1);
    const bx = clamp(box.x, 0, Math.max(0, 1 - bw));
    const by = clamp(box.y, 0, Math.max(0, 1 - bh));

    const newAssetId = crypto.randomUUID();
    const outBasename = `${newAssetId}.mp4`;
    const targetProjectId = projectId ? String(projectId).trim() : null;
    const outDir = getProjectUploadDir(targetProjectId);
    await fs.mkdir(outDir, { recursive: true });
    const outPath = path.join(outDir, outBasename);
    const relFilename = toRelativeUploadFilename(targetProjectId, outBasename);

    const hasRange =
      startTime != null &&
      endTime != null &&
      Number(endTime) > Number(startTime) + 0.05;

    const vf = `crop=iw*${bw.toFixed(4)}:ih*${bh.toFixed(4)}:iw*${bx.toFixed(4)}:ih*${by.toFixed(4)},scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1`;

    const args = ['-y'];
    if (hasRange) {
      const s = Math.max(0, Number(startTime));
      const d = Math.max(0.1, Number(endTime) - s);
      args.push('-ss', s.toFixed(3), '-t', d.toFixed(3));
    }
    args.push(
      '-i',
      inputPath,
      '-vf',
      vf,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '19',
      '-pix_fmt',
      'yuv420p'
    );

    if (includeAudio) {
      args.push('-c:a', 'aac', '-b:a', '128k');
    } else {
      args.push('-an');
    }

    args.push('-movflags', '+faststart', outPath);

    try {
      await execFileAsync(FFMPEG_BIN, args, {
        timeout: 180000,
        maxBuffer: 1024 * 1024 * 10,
      });
    } catch (ffErr) {
      await fs.unlink(outPath).catch(() => {});
      throw new Error(
        ffErr?.stderr?.slice(-400) ||
          ffErr.message ||
          'Facecam extraction failed.'
      );
    }

    const stat = await fs.stat(outPath);
    const metadata = await probeMedia(outPath);
    const baseSrcTitle = path.parse(srcRow.name || 'clip').name;
    const displayName =
      String(name || `Facecam - ${baseSrcTitle}.mp4`)
        .trim()
        .slice(0, 255) || 'Facecam.mp4';

    const asset = {
      assetId: newAssetId,
      name: displayName,
      filename: relFilename,
      mimeType: 'video/mp4',
      url: toUploadPublicUrl(relFilename),
      ...metadata,
      sizeBytes: metadata.sizeBytes ?? stat.size,
      uploadedAt: new Date().toISOString(),
    };

    await saveAssetToDb(asset);
    await linkAssetToProject(targetProjectId, newAssetId);

    return res.status(201).json({ asset });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Could not create facecam asset.',
    });
  }
});

export async function cleanupOrphanAssets(candidateAssetIds = []) {
  const uniqueIds = [
    ...new Set(
      (candidateAssetIds || []).filter(
        (id) => typeof id === 'string' && id.trim()
      )
    ),
  ];
  const deletedFiles = [];

  for (const assetId of uniqueIds) {
    try {
      const [refRows] = await pool.query(
        'SELECT COUNT(*) AS cnt FROM project_assets WHERE asset_id = ?',
        [assetId]
      );
      if (Number(refRows?.[0]?.cnt || 0) > 0) {
        continue;
      }

      if (await isAssetUsedInAnyTimeline(assetId)) {
        continue;
      }

      const [assetRows] = await pool.query(
        'SELECT filename FROM assets WHERE asset_id = ?',
        [assetId]
      );
      const filename = assetRows?.[0]?.filename || null;

      await pool
        .query('DELETE FROM asset_transcripts WHERE asset_id = ?', [assetId])
        .catch(() => {});
      await pool
        .query('DELETE FROM asset_highlights WHERE asset_id = ?', [assetId])
        .catch(() => {});
      await pool.query('DELETE FROM assets WHERE asset_id = ?', [assetId]);

      if (filename) {
        const fullPath = resolveUploadFilePath(filename);
        if (fullPath) {
          await fs.unlink(fullPath).catch(() => {});
          deletedFiles.push(filename);
          console.log(`[assets] Removed orphaned media from disk: ${filename}`);
        }
      }
    } catch (err) {
      console.warn(`[assets] Cleanup warning for ${assetId}:`, err.message);
    }
  }

  return deletedFiles;
}

// DELETE /api/v1/assets/:assetId?projectId=...
router.delete('/:assetId', async (req, res) => {
  const assetId = String(req.params.assetId || '').trim();
  const projectId = req.query.projectId
    ? String(req.query.projectId).trim()
    : req.body?.projectId
      ? String(req.body.projectId).trim()
      : null;

  if (!assetId) {
    return res.status(400).json({ error: 'Asset ID is required.' });
  }

  try {
    if (await isAssetUsedInAnyTimeline(assetId)) {
      return res.json({
        deleted: false,
        protectedByTimeline: true,
        assetId,
        removedFromDisk: false,
        deletedFiles: [],
      });
    }

    if (projectId) {
      await pool.query(
        'DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?',
        [projectId, assetId]
      );
    } else {
      await pool.query('DELETE FROM project_assets WHERE asset_id = ?', [
        assetId,
      ]);
    }

    const deletedFiles = await cleanupOrphanAssets([assetId]);
    return res.json({
      deleted: true,
      assetId,
      removedFromDisk: deletedFiles.length > 0,
      deletedFiles,
    });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Failed to delete asset.',
    });
  }
});

export default router;