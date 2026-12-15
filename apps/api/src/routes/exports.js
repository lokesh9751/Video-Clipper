import { Router } from 'express';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { validateProjectDocument } from '@clipper/editor-core';
import {
  cancelExportJob,
  enqueueExportJob,
  getExportJob,
  listProjectExports,
} from '../services/exportQueue.js';

const router = Router();
const OVERLAYS_ROOT = path.resolve(
  import.meta.dirname,
  '../../uploads/export-overlays'
);

const uploadOverlayBundle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 150 * 1024 * 1024 },
});

// POST /api/v1/exports/overlay-bundle — Unpacks exact client-rendered RGBA caption PNGs for FFmpeg
router.post('/overlay-bundle', (req, res) => {
  uploadOverlayBundle.single('bundle')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res
        .status(400)
        .json({ error: uploadErr.message || 'Overlay upload failed.' });
    }
    if (!req.file?.buffer || !req.body?.manifest) {
      return res
        .status(400)
        .json({ error: 'Overlay manifest and binary bundle are required.' });
    }

    let manifest;
    try {
      manifest = JSON.parse(req.body.manifest);
    } catch {
      return res.status(400).json({ error: 'Invalid overlay manifest JSON.' });
    }

    const intervals = Array.isArray(manifest?.intervals)
      ? manifest.intervals
      : [];
    const expectedFrames = Number(manifest?.frameCount || 0);
    if (intervals.length === 0 || expectedFrames <= 0) {
      return res
        .status(400)
        .json({ error: 'Overlay manifest has no renderable intervals.' });
    }

    const overlayId = `ovl_${crypto.randomUUID().replace(/-/g, '')}`;
    const targetDir = path.join(OVERLAYS_ROOT, overlayId);

    try {
      await fsp.mkdir(targetDir, { recursive: true });

      const buf = req.file.buffer;
      let offset = 0;
      let frameIdx = 0;

      while (offset + 4 <= buf.length && frameIdx < expectedFrames) {
        const len = buf.readUInt32BE(offset);
        offset += 4;
        if (len <= 0 || offset + len > buf.length) {
          throw new Error('Corrupted overlay binary frame length.');
        }
        const slice = buf.subarray(offset, offset + len);
        offset += len;
        const filename = `f_${String(frameIdx).padStart(5, '0')}.png`;
        await fsp.writeFile(path.join(targetDir, filename), slice);
        frameIdx += 1;
      }

      if (frameIdx === 0) {
        throw new Error('No overlay frames decoded from bundle.');
      }

      const lines = ['ffconcat version 1.0'];
      let lastFile = null;

      for (const item of intervals) {
        const idx = Math.max(0, Math.min(frameIdx - 1, Number(item.frameIdx) || 0));
        const dur = Math.max(0.005, Number(item.duration) || 0.033);
        const fname = `f_${String(idx).padStart(5, '0')}.png`;
        lines.push(`file '${fname}'`);
        lines.push(`duration ${dur.toFixed(4)}`);
        lastFile = fname;
      }

      // FFmpeg concat demuxer requires repeating the final file entry to preserve its duration
      if (lastFile) {
        lines.push(`file '${lastFile}'`);
      }

      await fsp.writeFile(
        path.join(targetDir, 'concat.txt'),
        `${lines.join('\n')}\n`,
        'utf8'
      );

      return res.status(201).json({ overlayId, frames: frameIdx });
    } catch (err) {
      await fsp.rm(targetDir, { recursive: true, force: true }).catch(() => {});
      return res
        .status(500)
        .json({ error: err.message || 'Failed to prepare overlay frames.' });
    }
  });
});

// GET /api/v1/exports?projectId=...
router.get('/', async (req, res) => {
  const { projectId } = req.query;
  if (!projectId) {
    return res
      .status(400)
      .json({ error: 'projectId query parameter is required.' });
  }
  try {
    const exports = await listProjectExports(String(projectId));
    return res.json({ exports });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to load exports.' });
  }
});

// POST /api/v1/exports
router.post('/', async (req, res) => {
  const { project, settings } = req.body || {};
  const validation = validateProjectDocument(project);

  if (!validation.valid) {
    return res.status(400).json({
      error: `Invalid project document: ${validation.errors.join(' ')}`,
    });
  }

  try {
    const job = await enqueueExportJob({ project, exportSettings: settings });
    return res.status(202).json({ export: job });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// GET /api/v1/exports/:id
router.get('/:id', async (req, res) => {
  try {
    const job = await getExportJob(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Export job not found.' });
    }
    return res.json({ export: job });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to read export status.' });
  }
});

// POST /api/v1/exports/:id/cancel
router.post('/:id/cancel', async (req, res) => {
  try {
    const job = await cancelExportJob(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Export job not found.' });
    }
    return res.json({ export: job });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to cancel export.' });
  }
});

// GET /api/v1/exports/:id/download
router.get('/:id/download', async (req, res) => {
  try {
    const job = await getExportJob(req.params.id, { includeInternalPath: true });
    if (!job || job.status !== 'completed' || !fs.existsSync(job.outputPath)) {
      return res.status(404).json({ error: 'Export file is not available.' });
    }
    return res.download(job.outputPath, job.outputFilename);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Download failed.' });
  }
});

export default router;