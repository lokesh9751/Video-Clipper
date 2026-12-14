import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pool } from '../database/db.js';
import { requestTranscription } from '../services/aiClient.js';

const router = Router();
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../uploads');

function parseJsonColumn(value) {
  if (!value) return [];
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function mapTranscriptRow(row) {
  return {
    assetId: row.asset_id,
    language: row.language,
    modelSize: row.model_size,
    segments: parseJsonColumn(row.segments_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// GET /api/v1/transcripts/:assetId — Read cached transcript from MySQL
router.get('/:assetId', async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT * FROM asset_transcripts WHERE asset_id = ?',
      [req.params.assetId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Transcript not found for this asset.' });
    }
    return res.json({ transcript: mapTranscriptRow(rows[0]) });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to read transcript.' });
  }
});

// POST /api/v1/transcripts/:assetId — Transcribe via FastAPI faster-whisper & cache
router.post('/:assetId', async (req, res) => {
  const { assetId } = req.params;
  const { language = null, modelSize = 'base', force = false } = req.body || {};

  try {
    // Return cached transcript only if non-empty and matching requested model/language
    if (!force) {
      const [cached] = await pool.query(
        'SELECT * FROM asset_transcripts WHERE asset_id = ?',
        [assetId]
      );
      if (cached.length > 0) {
        const mapped = mapTranscriptRow(cached[0]);
        const sameModel = !modelSize || mapped.modelSize === modelSize;
        const sameLanguage = !language || mapped.language === language;

        if (mapped.segments.length > 0 && sameModel && sameLanguage) {
          return res.json({
            transcript: mapped,
            cached: true,
          });
        }
      }
    }

    const [assetRows] = await pool.query(
      'SELECT asset_id, filename, has_audio FROM assets WHERE asset_id = ?',
      [assetId]
    );
    if (assetRows.length === 0) {
      return res.status(404).json({ error: 'Source asset not found.' });
    }

    const asset = assetRows[0];
    if (!asset.has_audio) {
      return res.status(422).json({
        error: 'This video has no audio track to transcribe.',
      });
    }

    const safeName = path.basename(asset.filename);
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Source video file is missing on disk.' });
    }

    const result = await requestTranscription({
      filePath: fullPath,
      language,
      modelSize,
    });

    const segments = Array.isArray(result.segments) ? result.segments : [];

    // Do not cache empty results so retries/settings changes run fresh
    if (segments.length === 0) {
      return res.status(200).json({
        transcript: {
          assetId,
          language: result.language || language || null,
          modelSize: result.modelSize || modelSize,
          segments: [],
        },
        cached: false,
      });
    }

    await pool.query(
      `INSERT INTO asset_transcripts (asset_id, language, model_size, segments_json)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         language = VALUES(language),
         model_size = VALUES(model_size),
         segments_json = VALUES(segments_json)`,
      [
        assetId,
        result.language || null,
        result.modelSize || modelSize,
        JSON.stringify(segments),
      ]
    );

    const [saved] = await pool.query(
      'SELECT * FROM asset_transcripts WHERE asset_id = ?',
      [assetId]
    );

    return res.status(201).json({
      transcript: mapTranscriptRow(saved[0]),
      cached: false,
    });
  } catch (err) {
    return res.status(502).json({
      error: err.message || 'Transcription failed. Confirm the AI service is running on port 8000.',
    });
  }
});

export default router;