import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import assetsRouter from './routes/assets.js';
import { checkFfprobeAvailable } from './services/ffprobe.js';

const app = express();
const PORT = Number(process.env.API_PORT || 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
const UPLOADS_DIR = path.resolve(import.meta.dirname, '../uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json());

// Serve uploaded videos with Range support for HTML5 <video> seeking
app.use('/uploads', express.static(UPLOADS_DIR));

app.get('/api/v1/health', async (_req, res) => {
  const ffprobe = await checkFfprobeAvailable();
  res.json({
    status: ffprobe.available ? 'ok' : 'degraded',
    ffprobe,
  });
});

app.use('/api/v1/assets', assetsRouter);

app.listen(PORT, () => {
  console.log(`API server listening on http://localhost:${PORT}`);
});