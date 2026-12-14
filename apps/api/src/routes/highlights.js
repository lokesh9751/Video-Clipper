import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pool } from '../database/db.js';
import {
  requestHighlights,
  requestTranscription,
} from '../services/aiClient.js';

const router = Router();
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../uploads');

function parseJsonColumn(value, fallback) {
  if (!value) return fallback;
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function mapHighlightsRow(row) {
  return {
    assetId: row.asset_id,
    config: parseJsonColumn(row.config_json, {}),
    audioAnalyzed: Boolean(row.audio_analyzed),
    highlights: parseJsonColumn(row.highlights_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ensureHighlightsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS asset_highlights (
      asset_id VARCHAR(64) PRIMARY KEY,
      config_json JSON NOT NULL,
      audio_analyzed BOOLEAN NOT NULL DEFAULT FALSE,
      highlights_json JSON NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_asset_highlights_asset
        FOREIGN KEY (asset_id) REFERENCES assets(asset_id)
        ON DELETE CASCADE
    )
  `);
}

// GET /api/v1/highlights/:assetId
router.get('/:assetId', async (req, res) => {
  try {
    await ensureHighlightsTable();
    const [rows] = await pool.query(
      'SELECT * FROM asset_highlights WHERE asset_id = ?',
      [req.params.assetId]
    );
    if (rows.length === 0) {
      return res.json({ result: null });
    }
    return res.json({ result: mapHighlightsRow(rows[0]) });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to read highlights.' });
  }
});

// POST /api/v1/highlights/:assetId
router.post('/:assetId', async (req, res) => {
  const { assetId } = req.params;
  const {
    targetDuration = 25,
    minDuration = 10,
    maxDuration = 45,
    maxHighlights = 5,
    modelSize = 'base',
    language = null,
    force = false,
  } = req.body || {};

  const config = {
    targetDuration: Number(targetDuration) || 25,
    minDuration: Number(minDuration) || 10,
    maxDuration: Number(maxDuration) || 45,
    maxHighlights: Number(maxHighlights) || 5,
  };

  try {
    await ensureHighlightsTable();

    if (!force) {
      const [cached] = await pool.query(
        'SELECT * FROM asset_highlights WHERE asset_id = ?',
        [assetId]
      );
      if (cached.length > 0) {
        return res.json({
          result: mapHighlightsRow(cached[0]),
          cached: true,
        });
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
        error: 'This video has no audio track to analyze for highlights.',
      });
    }

    const safeName = path.basename(asset.filename);
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      return res
        .status(404)
        .json({ error: 'Source video file is missing on disk.' });
    }

    // Load cached transcript or auto-transcribe & cache it first
    let segments = [];
    const [txRows] = await pool.query(
      'SELECT segments_json FROM asset_transcripts WHERE asset_id = ?',
      [assetId]
    );

    if (txRows.length > 0) {
      segments = parseJsonColumn(txRows[0].segments_json, []);
    } else {
      const txResult = await requestTranscription({
        filePath: fullPath,
        language,
        modelSize,
      });
      segments = txResult.segments || [];

      await pool.query(
        `INSERT INTO asset_transcripts (asset_id, language, model_size, segments_json)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           language = VALUES(language),
           model_size = VALUES(model_size),
           segments_json = VALUES(segments_json)`,
        [
          assetId,
          txResult.language || null,
          txResult.modelSize || modelSize,
          JSON.stringify(segments),
        ]
      );
    }

    const aiResult = await requestHighlights({
      filePath: fullPath,
      segments,
      ...config,
    });

    await pool.query(
      `INSERT INTO asset_highlights (asset_id, config_json, audio_analyzed, highlights_json)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         config_json = VALUES(config_json),
         audio_analyzed = VALUES(audio_analyzed),
         highlights_json = VALUES(highlights_json)`,
      [
        assetId,
        JSON.stringify(config),
        Boolean(aiResult.audioAnalyzed),
        JSON.stringify(aiResult.highlights || []),
      ]
    );

    const [saved] = await pool.query(
      'SELECT * FROM asset_highlights WHERE asset_id = ?',
      [assetId]
    );

    return res.status(201).json({
      result: mapHighlightsRow(saved[0]),
      cached: false,
    });
  } catch (err) {
    return res.status(502).json({
      error:
        err.message ||
        'Highlight detection failed. Confirm `npm run dev:ai` is running on port 8000.',
    });
  }
});

export default router;