import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { probeMedia } from '../services/ffprobe.js';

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

// Cache probed metadata by filename so GET /assets stays fast
const assetCache = new Map();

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

router.get('/', async (_req, res) => {
  try {
    const entries = await fs.readdir(UPLOADS_DIR, { withFileTypes: true });
    const videoFiles = entries.filter(
      (entry) =>
        entry.isFile() &&
        ALLOWED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
    );

    const assets = [];
    for (const entry of videoFiles) {
      const filename = entry.name;
      const fullPath = path.join(UPLOADS_DIR, filename);

      if (assetCache.has(filename)) {
        assets.push(assetCache.get(filename));
        continue;
      }

      try {
        const [stat, metadata] = await Promise.all([
          fs.stat(fullPath),
          probeMedia(fullPath),
        ]);
        const asset = {
          assetId: path.parse(filename).name,
          name: filename,
          filename,
          mimeType: 'video/mp4',
          url: `/uploads/${filename}`,
          ...metadata,
          sizeBytes: metadata.sizeBytes ?? stat.size,
          uploadedAt: stat.mtime.toISOString(),
        };
        assetCache.set(filename, asset);
        assets.push(asset);
      } catch {
        // Skip unreadable or partially written files
      }
    }

    assets.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    return res.json({ assets });
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Failed to read uploaded media.',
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

      assetCache.set(asset.filename, asset);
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