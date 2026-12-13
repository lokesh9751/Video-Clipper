import { Router } from 'express';
import crypto from 'node:crypto';
import {
  createProjectDocument,
  getTotalTimelineDuration,
  validateProjectDocument,
} from '@clipper/editor-core';
import { pool } from '../database/db.js';

const router = Router();

function parseJsonColumn(value) {
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

// GET /api/v1/projects — List projects ordered by most recently updated
router.get('/', async (_req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, title, schema_version, clip_count, total_duration, created_at, updated_at
       FROM projects
       ORDER BY updated_at DESC`
    );

    const projects = rows.map((row) => ({
      id: row.id,
      title: row.title,
      schemaVersion: row.schema_version,
      clipCount: row.clip_count,
      totalDuration: row.total_duration,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    return res.json({ projects });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to list projects.' });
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
    return res.status(500).json({ error: err.message || 'Failed to create project.' });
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
    return res.status(500).json({ error: err.message || 'Failed to read project.' });
  }
});

// PUT /api/v1/projects/:id — Save/update project document
router.put('/:id', async (req, res) => {
  const incoming = req.body?.project;
  const validation = validateProjectDocument(incoming);

  if (!validation.valid) {
    return res.status(400).json({
      error: `Invalid project document: ${validation.errors.join(' ')}`,
    });
  }

  const projectId = req.params.id;
  const title = String(incoming.title || 'Untitled Project').trim().slice(0, 255) || 'Untitled Project';
  const normalizedDoc = { ...incoming, id: projectId, title };
  const clipCount = normalizedDoc.clips.length;
  const totalDuration = getTotalTimelineDuration(normalizedDoc.clips);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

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
         SET title = ?, schema_version = ?, clip_count = ?, total_duration = ?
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

    await conn.commit();
    const assetIds = Object.keys(normalizedDoc.assets || {});
for (const assetId of assetIds) {
  await pool.query(
    `INSERT IGNORE INTO project_assets (project_id, asset_id) VALUES (?, ?)`,
    [projectId, assetId]
  );
}
    return res.json({
      project: normalizedDoc,
      savedAt: new Date().toISOString(),
    });
  } catch (err) {
    await conn.rollback();
    return res.status(500).json({ error: err.message || 'Failed to save project.' });
  } finally {
    conn.release();
  }
});

// DELETE /api/v1/projects/:id — Delete a project
router.delete('/:id', async (req, res) => {
  try {
    const [result] = await pool.query('DELETE FROM projects WHERE id = ?', [
      req.params.id,
    ]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    return res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Failed to delete project.' });
  }
});

export default router;