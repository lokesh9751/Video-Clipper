import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FFPROBE_BIN = process.env.FFPROBE_PATH || 'ffprobe';

function parseFrameRate(rateStr) {
  if (!rateStr || typeof rateStr !== 'string') return null;
  const [numStr, denStr] = rateStr.split('/');
  const num = Number(numStr);
  const den = Number(denStr);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return Math.round((num / den) * 100) / 100;
}

export async function probeMedia(filePath) {
  const { stdout } = await execFileAsync(
    FFPROBE_BIN,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 15000, maxBuffer: 1024 * 1024 * 5 }
  );

  const parsed = JSON.parse(stdout);
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const format = parsed.format || {};
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  if (!videoStream) throw new Error('Rendered file has no video stream.');

  return {
    duration: Math.round(Number(format.duration ?? videoStream.duration ?? 0) * 1000) / 1000,
    width: Number(videoStream.width ?? 0),
    height: Number(videoStream.height ?? 0),
    fps:
      parseFrameRate(videoStream.avg_frame_rate) ||
      parseFrameRate(videoStream.r_frame_rate) ||
      null,
    videoCodec: videoStream.codec_name || 'unknown',
    audioCodec: audioStream?.codec_name || null,
    hasAudio: Boolean(audioStream),
    sizeBytes: format.size ? Number(format.size) : null,
  };
}