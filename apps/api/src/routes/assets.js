import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { probeMedia } from '../services/ffprobe.js';
import { pool } from '../database/db.js';

const router = Router();

const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../uploads');
const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB dev limit

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
const ALLOWED_MIME_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'application/octet-stream',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const id = crypto.randomUUID();
    cb(null, `${id}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.mimetype)) {
      return cb(
        new Error(
          'Unsupported video format. Allowed types: MP4, MOV, WebM, MKV.'
        )
      );
    }
    cb(null, true);
  },
});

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

router.get('/', async (_req, res) => {
  try {
    // Sync any pre-existing files in uploads/ that predate MySQL
    const entries = await fs.readdir(UPLOADS_DIR, { withFileTypes: true });
    const [existingRows] = await pool.query('SELECT filename FROM assets');
    const knownFilenames = new Set(existingRows.map((r) => r.filename));

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      if (knownFilenames.has(entry.name)) continue;

      const fullPath = path.join(UPLOADS_DIR, entry.name);
      try {
        const [stat, metadata] = await Promise.all([
          fs.stat(fullPath),
          probeMedia(fullPath),
        ]);
        await saveAssetToDb({
          assetId: path.parse(entry.name).name,
          name: entry.name,
          filename: entry.name,
          mimeType: 'video/mp4',
          url: `/uploads/${entry.name}`,
          ...metadata,
          sizeBytes: metadata.sizeBytes ?? stat.size,
        });
      } catch {
        // Skip unreadable files
      }
    }

    const [rows] = await pool.query(
      'SELECT * FROM assets ORDER BY uploaded_at DESC'
    );
    return res.json({ assets: rows.map(mapAssetRow) });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Failed to load media library.',
    });
  }
});

router.post('/upload', (req, res) => {
  upload.single('video')(req, res, async (uploadErr) => {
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

    try {
      const metadata = await probeMedia(req.file.path);
      const assetId = path.parse(req.file.filename).name;

      const asset = {
        assetId,
        name: req.file.originalname,
        filename: req.file.filename,
        mimeType: req.file.mimetype,
        url: `/uploads/${req.file.filename}`,
        ...metadata,
        sizeBytes: metadata.sizeBytes ?? req.file.size,
        uploadedAt: new Date().toISOString(),
      };

      await saveAssetToDb(asset);
      return res.status(201).json({ asset });
    } catch (probeErr) {
      await fs.unlink(req.file.path).catch(() => {});
      return res.status(422).json({
        error: probeErr.message || 'Could not extract video metadata.',
      });
    }
  });
});

export default router;