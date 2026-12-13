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
  'application/octet-stream', // fallback for some Windows browsers on .mkv/.mov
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

      return res.status(201).json({
        asset: {
          assetId,
          name: req.file.originalname,
          filename: req.file.filename,
          mimeType: req.file.mimetype,
          url: `/uploads/${req.file.filename}`,
          ...metadata,
          sizeBytes: metadata.sizeBytes ?? req.file.size,
          uploadedAt: new Date().toISOString(),
        },
      });
    } catch (probeErr) {
      // Remove invalid/corrupt file so uploads/ stays clean
      await fs.unlink(req.file.path).catch(() => {});
      return res.status(422).json({
        error: probeErr.message || 'Could not extract video metadata.',
      });
    }
  });
});

export default router;