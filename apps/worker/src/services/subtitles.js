import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';

const TEMP_SUBS_DIR = path.resolve(import.meta.dirname, '../../.tmp-subs');

const DIMENSIONS_MAP = {
  '16:9': {
    '720p': { width: 1280, height: 720, fontSize: 36, marginV: 44, marginLR: 70 },
    '1080p': { width: 1920, height: 1080, fontSize: 52, marginV: 64, marginLR: 100 },
  },
  '9:16': {
    '720p': { width: 720, height: 1280, fontSize: 36, marginV: 120, marginLR: 48 },
    '1080p': { width: 1080, height: 1920, fontSize: 54, marginV: 180, marginLR: 70 },
  },
  '1:1': {
    '720p': { width: 720, height: 720, fontSize: 32, marginV: 48, marginLR: 48 },
    '1080p': { width: 1080, height: 1080, fontSize: 46, marginV: 70, marginLR: 70 },
  },
};

const STYLE_PRESETS = {
  // BorderStyle 3 = opaque box using OutlineColour (&HAABBGGRR)
  box: {
    bold: -1,
    primaryColour: '&H00FFFFFF',
    outlineColour: '&H40000000',
    backColour: '&H80000000',
    borderStyle: 3,
    outline: 10,
    shadow: 0,
  },
  // BorderStyle 1 = bold stroke + drop shadow
  outline: {
    bold: -1,
    primaryColour: '&H00FFFFFF',
    outlineColour: '&H00000000',
    backColour: '&H64000000',
    borderStyle: 1,
    outline: 4,
    shadow: 2,
  },
  // BorderStyle 1 = lightweight subtle text
  minimal: {
    bold: 0,
    primaryColour: '&H00F5F5F5',
    outlineColour: '&H30000000',
    backColour: '&H80000000',
    borderStyle: 1,
    outline: 2,
    shadow: 1,
  },
};

function formatAssTimestamp(seconds) {
  const clamped = Math.max(0, Number(seconds) || 0);
  const totalCs = Math.round(clamped * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  return (
    `${h}:` +
    `${String(m).padStart(2, '0')}:` +
    `${String(s).padStart(2, '0')}.` +
    `${String(cs).padStart(2, '0')}`
  );
}

function escapeAssText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

export function buildAssContent(captions, settings = {}) {
  const aspect = settings.aspectRatio || '16:9';
  const resolution = settings.resolution || '1080p';
  const dims =
    DIMENSIONS_MAP[aspect]?.[resolution] || DIMENSIONS_MAP['16:9']['1080p'];
  const preset = STYLE_PRESETS[settings.captionStyle] || STYLE_PRESETS.box;

  const validCaptions = [...(captions || [])]
    .filter((c) => String(c?.text || '').trim().length > 0 && Number(c.end) > Number(c.start))
    .sort((a, b) => Number(a.start) - Number(b.start));

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${dims.width}`,
    `PlayResY: ${dims.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Arial,${dims.fontSize},${preset.primaryColour},&H000000FF,${preset.outlineColour},${preset.backColour},${preset.bold},0,0,0,100,100,0,0,${preset.borderStyle},${preset.outline},${preset.shadow},2,${dims.marginLR},${dims.marginLR},${dims.marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events = validCaptions.map((cap) => {
    const start = formatAssTimestamp(cap.start);
    const end = formatAssTimestamp(cap.end);
    const text = escapeAssText(cap.text);
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`;
  });

  return [...header, ...events, ''].join('\n');
}

export async function writeTempAssFile(exportId, captions, settings) {
  fs.mkdirSync(TEMP_SUBS_DIR, { recursive: true });
  const filePath = path.join(TEMP_SUBS_DIR, `${exportId}.ass`);
  const content = buildAssContent(captions, settings);
  await fsp.writeFile(filePath, content, 'utf8');
  return filePath;
}

export async function cleanupTempFile(filePath) {
  if (!filePath) return;
  await fsp.unlink(filePath).catch(() => {});
}

function escapeFfmpegFilterPath(filePath) {
  // Prefer path relative to worker cwd (e.g. ".tmp-subs/exp_123.ass") to avoid Windows drive colons/spaces
  const rel = path.relative(process.cwd(), filePath);
  const target =
    rel && !path.isAbsolute(rel) && !rel.startsWith('..')
      ? rel.replace(/\\/g, '/')
      : filePath.replace(/\\/g, '/');

  return target.replace(/([:\\'\[\],;\s])/g, '\\$1');
}

/**
 * Appends an FFmpeg `ass=` filter to an existing FFmpeg args array,
 * supporting both `-filter_complex` multi-clip plans and `-vf` plans.
 */
export function applyAssFilterToFfmpegArgs(args, assFilePath) {
  const nextArgs = [...args];
  const filterExpr = `ass=${escapeFfmpegFilterPath(assFilePath)}`;

  const fcIdx = nextArgs.indexOf('-filter_complex');
  if (fcIdx !== -1 && nextArgs[fcIdx + 1]) {
    // Locate the mapped video stream label (e.g. [vout] or [v])
    let mapValIdx = -1;
    for (let i = 0; i < nextArgs.length - 1; i += 1) {
      if (nextArgs[i] === '-map') {
        const val = nextArgs[i + 1];
        if (/^\[[^\]]*v[^\]]*\]$/i.test(val)) {
          mapValIdx = i + 1;
          break;
        }
        if (mapValIdx === -1 && /^\[[^\]]+\]$/.test(val)) {
          mapValIdx = i + 1;
        }
      }
    }

    if (mapValIdx !== -1) {
      const videoLabel = nextArgs[mapValIdx];
      nextArgs[fcIdx + 1] = `${nextArgs[fcIdx + 1]};${videoLabel}${filterExpr}[vsub]`;
      nextArgs[mapValIdx] = '[vsub]';
      return nextArgs;
    }
  }

  const vfIdx =
    nextArgs.indexOf('-vf') !== -1
      ? nextArgs.indexOf('-vf')
      : nextArgs.indexOf('-filter:v');

  if (vfIdx !== -1 && nextArgs[vfIdx + 1]) {
    nextArgs[vfIdx + 1] = `${nextArgs[vfIdx + 1]},${filterExpr}`;
    return nextArgs;
  }

  // Fallback: insert -vf immediately before the output file path
  nextArgs.splice(Math.max(0, nextArgs.length - 1), 0, '-vf', filterExpr);
  return nextArgs;
}