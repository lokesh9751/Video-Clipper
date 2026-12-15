import { Router } from 'express';
import crypto from 'node:crypto';
import {
  createProjectDocument,
  getTotalTimelineDuration,
  validateProjectDocument,
} from '@clipper/editor-core';
import { pool } from '../database/db.js';
import { cleanupOrphanAssets } from './assets.js';

const router = Router();

function parseJsonColumn(value) {
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function toAccurateIsoAndMs(nowMs, agoSec) {
  const safeAgo = Math.max(0, Number(agoSec) || 0);
  const ms = Math.round(nowMs - safeAgo * 1000);
  return { ms, iso: new Date(ms).toISOString() };
}

// GET /api/v1/projects — List only non-empty projects with accurate server-synced timestamps
router.get('/', async (_req, res) => {
  try {
    // Auto-prune stale untouched empty drafts older than 15 minutes
    await pool
      .query(
        `DELETE FROM projects
         WHERE clip_count = 0
           AND title = 'Untitled Project'
           AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)
           AND NOT EXISTS (
             SELECT 1 FROM project_assets pa WHERE pa.project_id = projects.id
           )`
      )
      .catch(() => {});

    const [rows] = await pool.query(
      `SELECT
         p.id,
         p.title,
         p.schema_version,
         p.clip_count,
         p.total_duration,
         p.created_at,
         p.updated_at,
         GREATEST(0, TIMESTAMPDIFF(SECOND, p.created_at, NOW())) AS created_ago_sec,
         GREATEST(0, TIMESTAMPDIFF(SECOND, p.updated_at, NOW())) AS updated_ago_sec,
         (SELECT COUNT(*) FROM project_assets pa WHERE pa.project_id = p.id) AS asset_count
       FROM projects p
       WHERE p.clip_count > 0
          OR EXISTS (SELECT 1 FROM project_assets pa WHERE pa.project_id = p.id)
       ORDER BY p.updated_at DESC`
    );

    const nowMs = Date.now();
    const projects = rows.map((row) => {
      const created = toAccurateIsoAndMs(nowMs, row.created_ago_sec);
      const updated = toAccurateIsoAndMs(nowMs, row.updated_ago_sec);
      return {
        id: row.id,
        title: row.title,
        schemaVersion: row.schema_version,
        clipCount: Number(row.clip_count || 0),
        assetCount: Number(row.asset_count || 0),
        totalDuration: Number(row.total_duration || 0),
        createdAt: created.iso,
        updatedAt: updated.iso,
        createdAtMs: created.ms,
        updatedAtMs: updated.ms,
      };
    });

    return res.json({ projects });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to list projects.' });
  }
});

// POST /api/v1/projects — Create a new empty project
router.post('/', async (req, res) => {
  const rawTitle = String(req.body?.title || 'Untitled Project').trim();
  const title = rawTitle.slice(0, 255) || 'Untitled Project';
  const id = `proj_${crypto.randomUUID().slice(0, 12)}`;
  const doc = createProjectDocument({ id, title });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO projects (id, title, schema_version, clip_count, total_duration)
       VALUES (?, ?, ?, 0, 0)`,
      [id, title, doc.schemaVersion]
    );
    await conn.query(
      `INSERT INTO project_documents (project_id, schema_version, document_json)
       VALUES (?, ?, ?)`,
      [id, doc.schemaVersion, JSON.stringify(doc)]
    );
    await conn.commit();

    return res.status(201).json({ project: doc });
  } catch (err) {
    await conn.rollback();
    return res
      .status(500)
      .json({ error: err.message || 'Failed to create project.' });
  } finally {
    conn.release();
  }
});

// GET /api/v1/projects/:id — Load full project document
router.get('/:id', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.title, p.created_at, p.updated_at, d.document_json
       FROM projects p
       JOIN project_documents d ON d.project_id = p.id
       WHERE p.id = ?`,
      [req.params.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const row = rows[0];
    const doc = parseJsonColumn(row.document_json);

    return res.json({
      project: {
        ...doc,
        id: row.id,
        title: row.title,
      },
      meta: {
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to read project.' });
  }
});

// PUT /api/v1/projects/:id — Save/update project document & clean up removed local files
router.put('/:id', async (req, res) => {
  const incoming = req.body?.project;
  const validation = validateProjectDocument(incoming);

  if (!validation.valid) {
    return res.status(400).json({
      error: `Invalid project document: ${validation.errors.join(' ')}`,
    });
  }

  const projectId = req.params.id;
  const title =
    String(incoming.title || 'Untitled Project')
      .trim()
      .slice(0, 255) || 'Untitled Project';
  const normalizedDoc = { ...incoming, id: projectId, title };
  const clipCount = normalizedDoc.clips.length;
  const totalDuration = getTotalTimelineDuration(normalizedDoc.clips);

  const activeAssetSet = new Set([
    ...Object.keys(normalizedDoc.assets || {}),
    ...(normalizedDoc.clips || []).map((c) => c.assetId).filter(Boolean),
    ...(normalizedDoc.audioClips || []).map((a) => a.assetId).filter(Boolean),
  ]);

  let removedAssetIds = [];
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [prevLinkRows] = await conn.query(
      'SELECT asset_id FROM project_assets WHERE project_id = ?',
      [projectId]
    );
    const prevAssetIds = prevLinkRows.map((r) => r.asset_id);
    removedAssetIds = prevAssetIds.filter((id) => !activeAssetSet.has(id));

    const [existing] = await conn.query(
      'SELECT id FROM projects WHERE id = ?',
      [projectId]
    );

    if (existing.length === 0) {
      await conn.query(
        `INSERT INTO projects (id, title, schema_version, clip_count, total_duration)
         VALUES (?, ?, ?, ?, ?)`,
        [projectId, title, normalizedDoc.schemaVersion, clipCount, totalDuration]
      );
      await conn.query(
        `INSERT INTO project_documents (project_id, schema_version, document_json)
         VALUES (?, ?, ?)`,
        [projectId, normalizedDoc.schemaVersion, JSON.stringify(normalizedDoc)]
      );
    } else {
      await conn.query(
        `UPDATE projects
         SET title = ?, schema_version = ?, clip_count = ?, total_duration = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [title, normalizedDoc.schemaVersion, clipCount, totalDuration, projectId]
      );
      await conn.query(
        `UPDATE project_documents
         SET schema_version = ?, document_json = ?
         WHERE project_id = ?`,
        [normalizedDoc.schemaVersion, JSON.stringify(normalizedDoc), projectId]
      );
    }

    for (const assetId of activeAssetSet) {
      await conn.query(
        `INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)`,
        [projectId, assetId]
      );
    }

    for (const removedId of removedAssetIds) {
      await conn.query(
        `DELETE FROM project_assets WHERE project_id = ? AND asset_id = ?`,
        [projectId, removedId]
      );
    }

    await conn.commit();

    if (removedAssetIds.length > 0) {
      await cleanupOrphanAssets(removedAssetIds);
    }

    return res.json({
      project: normalizedDoc,
      savedAt: new Date().toISOString(),
    });
  } catch (err) {
    await conn.rollback();
    return res
      .status(500)
      .json({ error: err.message || 'Failed to save project.' });
  } finally {
    conn.release();
  }
});

// DELETE /api/v1/projects/:id — Delete a project and remove its orphaned local media files
router.delete('/:id', async (req, res) => {
  const projectId = req.params.id;
  try {
    const [linkRows] = await pool.query(
      'SELECT asset_id FROM project_assets WHERE project_id = ?',
      [projectId]
    );
    const [docRows] = await pool.query(
      'SELECT document_json FROM project_documents WHERE project_id = ?',
      [projectId]
    );

    const candidateIds = new Set(linkRows.map((r) => r.asset_id));
    if (docRows.length > 0) {
      try {
        const doc = parseJsonColumn(docRows[0].document_json);
        for (const id of Object.keys(doc?.assets || {})) {
          candidateIds.add(id);
        }
      } catch {
        // ignore malformed json
      }
    }

    await pool.query('DELETE FROM project_assets WHERE project_id = ?', [
      projectId,
    ]);
    const [result] = await pool.query('DELETE FROM projects WHERE id = ?', [
      projectId,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const deletedFiles = await cleanupOrphanAssets(Array.from(candidateIds));
    return res.json({
      deleted: true,
      id: projectId,
      deletedFiles,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ error: err.message || 'Failed to delete project.' });
  }
});

export default router;