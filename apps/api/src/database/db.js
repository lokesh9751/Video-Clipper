import mysql from 'mysql2/promise';
import fs from 'node:fs/promises';
import path from 'node:path';

export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'clipper',
  password: process.env.DB_PASSWORD || 'clipper_password',
  database: process.env.DB_NAME || 'video_clipper',
  waitForConnections: true,
  connectionLimit: 10,
  multipleStatements: true,
});

export async function initDatabase() {
  const schemaPath = path.resolve(
    import.meta.dirname,
    '../../../../infra/database/schema.sql'
  );
  const sql = await fs.readFile(schemaPath, 'utf8');
  await pool.query(sql);
}

export async function checkDbAvailable() {
  try {
    await pool.query('SELECT 1');
    return { available: true };
  } catch (err) {
    return { available: false, error: err.message };
  }
}