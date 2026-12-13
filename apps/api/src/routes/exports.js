import { Router } from 'express';
import fs from 'node:fs';
import { validateProjectDocument } from '@clipper/editor-core';
import {
  cancelExportJob,
  enqueueExportJob,
  getExportJob,
  listProjectExports,
} from '../services/exportQueue.js';

const router = Router();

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