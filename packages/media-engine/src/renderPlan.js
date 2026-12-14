const DIMENSIONS = {
  '16:9': {
    '720p': { width: 1280, height: 720 },
    '1080p': { width: 1920, height: 1080 },
  },
  '9:16': {
    '720p': { width: 720, height: 1280 },
    '1080p': { width: 1080, height: 1920 },
  },
  '1:1': {
    '720p': { width: 720, height: 720 },
    '1080p': { width: 1080, height: 1080 },
  },
};

const QUALITY_PRESETS = {
  draft: { crf: '28', preset: 'veryfast', audioBitrate: '128k' },
  balanced: { crf: '22', preset: 'medium', audioBitrate: '192k' },
  high: { crf: '18', preset: 'slow', audioBitrate: '256k' },
};

const ALLOWED_FPS = new Set([24, 30, 60]);

export function resolveClipGain(clip) {
  if (clip?.muted) return 0;
  const raw = clip?.volume;
  if (raw == null || !Number.isFinite(Number(raw))) return 1;
  return Math.round(Math.max(0, Math.min(2, Number(raw))) * 1000) / 1000;
}

export function resolveExportSettings(settings = {}) {
  const aspectRatio = DIMENSIONS[settings.aspectRatio]
    ? settings.aspectRatio
    : '16:9';
  const resolution = DIMENSIONS[aspectRatio][settings.resolution]
    ? settings.resolution
    : '1080p';
  const fps = ALLOWED_FPS.has(Number(settings.fps))
    ? Number(settings.fps)
    : 30;
  const quality = QUALITY_PRESETS[settings.quality]
    ? settings.quality
    : 'balanced';

  const { width, height } = DIMENSIONS[aspectRatio][resolution];
  const presetConfig = QUALITY_PRESETS[quality];

  return {
    aspectRatio,
    resolution,
    width,
    height,
    fps,
    quality,
    ...presetConfig,
  };
}

/**
 * Builds a deterministic FFmpeg argument array from a validated project document.
 * `resolveAssetPath` maps an asset -> verified absolute path on disk.
 */
export function buildFfmpegExportPlan({
  project,
  exportSettings,
  outputPath,
  resolveAssetPath,
}) {
  if (!project || !Array.isArray(project.clips) || project.clips.length === 0) {
    throw new Error('Cannot export a project with no clips on the timeline.');
  }

  const resolved = resolveExportSettings({
    ...project.settings,
    ...exportSettings,
  });

  const inputArgs = [];
  const filterParts = [];
  const concatInputs = [];
  let totalDuration = 0;

  const anyClipHasAudio = project.clips.some(
    (clip) =>
      project.assets?.[clip.assetId]?.hasAudio !== false &&
      resolveClipGain(clip) > 0
  );

  project.clips.forEach((clip, idx) => {
    const asset = project.assets?.[clip.assetId];
    if (!asset) {
      throw new Error(`Missing source asset metadata for clip "${clip.id}".`);
    }

    const filePath = resolveAssetPath(asset);
    if (!filePath) {
      throw new Error(`Source file not found for asset "${asset.name}".`);
    }

    const clipDuration =
      Math.round((clip.sourceEnd - clip.sourceStart) * 1000) / 1000;
    if (!Number.isFinite(clipDuration) || clipDuration <= 0) {
      throw new Error(`Clip "${clip.id}" has an invalid duration.`);
    }

    totalDuration += clipDuration;

    // Fast accurate input seek per clip
    inputArgs.push(
      '-ss',
      String(clip.sourceStart),
      '-t',
      String(clipDuration),
      '-i',
      filePath
    );

    // Normalize resolution, center-crop to target aspect ratio, SAR=1, FPS
    filterParts.push(
      `[${idx}:v]scale=${resolved.width}:${resolved.height}:force_original_aspect_ratio=increase,crop=${resolved.width}:${resolved.height},setsar=1,fps=${resolved.fps},setpts=PTS-STARTPTS[v${idx}]`
    );

    if (anyClipHasAudio) {
      if (asset.hasAudio !== false) {
        const gain = resolveClipGain(clip);
        const volumeStage = gain === 1 ? '' : `,volume=${gain}`;
        filterParts.push(
          `[${idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo${volumeStage},asetpts=PTS-STARTPTS[a${idx}]`
        );
      } else {
        filterParts.push(
          `anullsrc=r=48000:cl=stereo,atrim=duration=${clipDuration},asetpts=PTS-STARTPTS[a${idx}]`
        );
      }
      concatInputs.push(`[v${idx}][a${idx}]`);
    } else {
      concatInputs.push(`[v${idx}]`);
    }
  });

  const n = project.clips.length;
  if (anyClipHasAudio) {
    filterParts.push(
      `${concatInputs.join('')}concat=n=${n}:v=1:a=1[vout][aout]`
    );
  } else {
    filterParts.push(`${concatInputs.join('')}concat=n=${n}:v=1:a=0[vout]`);
  }

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    ...inputArgs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
  ];

  if (anyClipHasAudio) {
    args.push('-map', '[aout]');
  } else {
    args.push('-an');
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    resolved.preset,
    '-crf',
    resolved.crf,
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart'
  );

  if (anyClipHasAudio) {
    args.push('-c:a', 'aac', '-b:a', resolved.audioBitrate);
  }

  args.push(outputPath);

  return {
    args,
    settings: resolved,
    totalDuration: Math.round(totalDuration * 1000) / 1000,
    hasAudio: anyClipHasAudio,
  };
}