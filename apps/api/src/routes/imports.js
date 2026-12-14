import { Router } from 'express';
import { requestMediaResolve } from '../services/aiClient.js';
import {
  cancelMediaImportJob,
  enqueueMediaImport,
  getMediaImportJob,
  listProjectImports,
} from '../services/importQueue.js';

const router = Router();

// POST /api/v1/imports/resolve — Extract video info & preview URL without downloading
router.post('/resolve', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !String(url).trim()) {
    return res.status(400).json({ error: 'Please paste a video URL.' });
  }

  try {
    const media = await requestMediaResolve({ url: String(url).trim() });
    return res.json({ media });
  } catch (err) {
    return res.status(400).json({
      error:
        err.message ||
        'Could not load video details. Confirm `npm run dev:ai` is running on port 8000.',
    });
  }
});

// GET /api/v1/imports?projectId=...
router.get('/', async (req, res) => {
  const { projectId } = req.query;
  if (!projectId) {
    return res
      .status(400)
      .json({ error: 'projectId query parameter is required.' });
  }
  try {
    const imports = await listProjectImports(String(projectId));
    return res.json({ imports });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to load imports.' });
  }
});

// POST /api/v1/imports — Enqueue background yt-dlp download
router.post('/', async (req, res) => {
  const { projectId, url, platform, title, quality, startTime, endTime } =
    req.body || {};

  try {
    const job = await enqueueMediaImport({
      projectId,
      url,
      platform,
      title,
      quality,
      startTime,
      endTime,
    });
    return res.status(202).json({ import: job });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Could not start import.' });
  }
});

// GET /api/v1/imports/:id
router.get('/:id', async (req, res) => {
  try {
    const job = await getMediaImportJob(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Import job not found.' });
    }
    return res.json({ import: job });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to check import status.' });
  }
});

// POST /api/v1/imports/:id/cancel
router.post('/:id/cancel', async (req, res) => {
  try {
    const job = await cancelMediaImportJob(req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Import job not found.' });
    }
    return res.json({ import: job });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to cancel import.' });
  }
});

export default router;