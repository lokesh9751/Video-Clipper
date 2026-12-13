import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import assetsRouter from './routes/assets.js';
import exportsRouter from './routes/exports.js';
import { checkFfprobeAvailable } from './services/ffprobe.js';
import { checkFfmpegAvailable } from './services/exportManager.js';

const app = express();
const PORT = Number(process.env.API_PORT || 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json({ limit: '5mb' }));

app.use('/uploads', express.static(UPLOADS_DIR));

app.get('/api/v1/health', async (_req, res) => {
  const [ffprobe, ffmpeg] = await Promise.all([
    checkFfprobeAvailable(),
    checkFfmpegAvailable(),
  ]);
  res.json({
    status: ffprobe.available && ffmpeg.available ? 'ok' : 'degraded',
    ffprobe,
    ffmpeg,
  });
});

app.use('/api/v1/assets', assetsRouter);
app.use('/api/v1/exports', exportsRouter);

app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`);
});