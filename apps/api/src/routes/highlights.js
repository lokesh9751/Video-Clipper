import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { pool } from '../database/db.js';
import { requestTranscription } from '../services/aiClient.js';

const router = Router();
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../uploads');
const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000'
).replace(/\/+$/, '');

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
    modelSize = 'auto',
    language = null,
    force = false,
  } = req.body || {};

  try {
    await ensureHighlightsTable();

    const [cached] = await pool.query(
      'SELECT * FROM asset_highlights WHERE asset_id = ?',
      [assetId]
    );

    if (!force && cached.length > 0) {
      return res.json({
        result: mapHighlightsRow(cached[0]),
        cached: true,
      });
    }

    // On Re-Analyze (force: true), pass previous ranges so AI finds fresh moments
    let excludeRanges = [];
    let nextVariation = 0;
    if (force && cached.length > 0) {
      const prevRow = mapHighlightsRow(cached[0]);
      nextVariation = (Number(prevRow.config?.variation) || 0) + 1;
      excludeRanges = (prevRow.highlights || [])
        .map((h) => ({
          start: Number(h.start) || 0,
          end: Number(h.end) || 0,
        }))
        .filter((r) => r.end > r.start + 0.5);
    }

    const config = {
      targetDuration: Number(targetDuration) || 25,
      minDuration: Number(minDuration) || 10,
      maxDuration: Number(maxDuration) || 45,
      maxHighlights: Number(maxHighlights) || 5,
      variation: nextVariation,
    };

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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    let aiRes;
    try {
      aiRes = await fetch(`${AI_SERVICE_URL}/highlights`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: fullPath,
          segments,
          targetDuration: config.targetDuration,
          minDuration: config.minDuration,
          maxDuration: config.maxDuration,
          maxHighlights: config.maxHighlights,
          excludeRanges,
          variation: nextVariation,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    const aiResult = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      throw new Error(
        aiResult?.detail ||
          aiResult?.error ||
          `AI highlight detection failed (${aiRes.status}).`
      );
    }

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