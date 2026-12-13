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

export async function checkFfprobeAvailable() {
  try {
    const { stdout } = await execFileAsync(FFPROBE_BIN, ['-version'], {
      timeout: 5000,
    });
    return {
      available: true,
      version: stdout.split('\n')[0]?.trim() || 'ffprobe',
    };
  } catch (err) {
    return {
      available: false,
      error: err.message,
    };
  }
}

export async function probeMedia(filePath) {
  const args = [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ];

  let stdout;
  try {
    const result = await execFileAsync(FFPROBE_BIN, args, {
      timeout: 15000,
      maxBuffer: 1024 * 1024 * 5,
    });
    stdout = result.stdout;
  } catch (err) {
    const detail = err.stderr?.trim() || err.message;
    throw new Error(`FFprobe failed to read media file: ${detail}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('FFprobe returned unreadable metadata output.');
  }

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const format = parsed.format || {};

  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  if (!videoStream) {
    throw new Error('File does not contain a valid video stream.');
  }

  const duration = Number(format.duration ?? videoStream.duration ?? 0);
  const width = Number(videoStream.width ?? 0);
  const height = Number(videoStream.height ?? 0);
  const fps =
    parseFrameRate(videoStream.avg_frame_rate) ||
    parseFrameRate(videoStream.r_frame_rate) ||
    null;

  if (!Number.isFinite(duration) || duration <= 0 || width <= 0 || height <= 0) {
    throw new Error('Video metadata is incomplete or corrupted.');
  }

  return {
    duration: Math.round(duration * 1000) / 1000,
    width,
    height,
    fps,
    videoCodec: videoStream.codec_name || 'unknown',
    audioCodec: audioStream?.codec_name || null,
    hasAudio: Boolean(audioStream),
    bitrate: format.bit_rate ? Number(format.bit_rate) : null,
    sizeBytes: format.size ? Number(format.size) : null,
    formatName: format.format_name || null,
  };
}