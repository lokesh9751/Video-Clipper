import './loadEnv.js';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';

import assetsRouter from './routes/assets.js';
import exportsRouter from './routes/exports.js';
import projectsRouter from './routes/projects.js';
import { checkDbAvailable, initDatabase } from './database/db.js';
import { checkFfprobeAvailable } from './services/ffprobe.js';
import { checkFfmpegAvailable } from './services/exportManager.js';
import { checkRedisAvailable } from './services/exportQueue.js';
import transcriptsRouter from './routes/transcripts.js';
import { checkAiServiceAvailable } from './services/aiClient.js';
import highlightsRouter from './routes/highlights.js';
import importsRouter from './routes/imports.js';

const app = express();
const PORT = Number(process.env.API_PORT || 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json({ limit: '5mb' }));

// Explicit CORS + Range headers on /uploads so Web Audio API (MediaElementAudioSource) never outputs silence
app.use(
  '/uploads',
  express.static(UPLOADS_DIR, {
    setHeaders: (res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Length, Content-Range, Accept-Ranges'
      );
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Vary', 'Origin');
    },
  })
);

app.get('/api/v1/health', async (_req, res) => {
  const [ffprobe, ffmpeg, database, redis, aiService] = await Promise.all([
    checkFfprobeAvailable(),
    checkFfmpegAvailable(),
    checkDbAvailable(),
    checkRedisAvailable(),
    checkAiServiceAvailable(),
  ]);

  const allOk =
    ffprobe.available && ffmpeg.available && database.available && redis.available;

  res.json({
    status: allOk ? 'ok' : 'degraded',
    database,
    redis,
    ffprobe,
    ffmpeg,
    aiService,
  });
});

app.use('/api/v1/projects', projectsRouter);
app.use('/api/v1/assets', assetsRouter);
app.use('/api/v1/exports', exportsRouter);
app.use('/api/v1/transcripts', transcriptsRouter);
app.use('/api/v1/highlights', highlightsRouter);
app.use('/api/v1/imports', importsRouter);

async function start() {
  try {
    await initDatabase();
    console.log('MySQL schema verified.');
  } catch (err) {
    console.error('MySQL initialization failed:', err.message);
  }

  app.listen(PORT, () => {
    console.log(`API server listening on http://localhost:${PORT}`);
  });
}

start();