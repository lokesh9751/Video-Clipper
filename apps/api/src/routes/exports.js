import { Router } from 'express';
import fs from 'node:fs';
import { validateProjectDocument } from '@clipper/editor-core';
import {
  cancelExportJob,
  getExportJob,
  serializeJob,
  startExportJob,
} from '../services/exportManager.js';

const router = Router();

router.post('/', (req, res) => {
  const { project, settings } = req.body || {};
  const validation = validateProjectDocument(project);

  if (!validation.valid) {
    return res.status(400).json({
      error: `Invalid project document: ${validation.errors.join(' ')}`,
    });
  }

  try {
    const job = startExportJob({ project, exportSettings: settings });
    return res.status(202).json({ export: job });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/:id', (req, res) => {
  const job = getExportJob(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Export job not found.' });
  }
  return res.json({ export: serializeJob(job) });
});

router.post('/:id/cancel', async (req, res) => {
  const job = await cancelExportJob(req.params.id);
  if (!job) {
    return res.status(404).json({ error: 'Export job not found.' });
  }
  return res.json({ export: job });
});

router.get('/:id/download', (req, res) => {
  const job = getExportJob(req.params.id);
  if (!job || job.status !== 'completed' || !fs.existsSync(job.outputPath)) {
    return res.status(404).json({ error: 'Export file is not available.' });
  }
  return res.download(job.outputPath, job.outputFilename);
});

export default router;