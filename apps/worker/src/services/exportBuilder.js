function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function makeEven(n) {
  const rounded = Math.max(2, Math.round(Number(n) || 2));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

function buildAtempoChain(speed) {
  const filters = [];
  let remaining = clamp(Number(speed) || 1, 0.25, 3.0);
  while (remaining > 2.0 + 1e-4) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 1e-4) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return filters.join(',');
}

function buildCompressorFilter(rawComp) {
  if (!rawComp || typeof rawComp !== 'object' || !rawComp.enabled) {
    return null;
  }
  const thresholdDb = clamp(Number(rawComp.threshold ?? -24), -50, -1);
  const thresholdLin = clamp(Math.pow(10, thresholdDb / 20), 0.001, 1);
  const ratio = clamp(Number(rawComp.ratio ?? 4), 1, 20);
  const attackMs = clamp(Number(rawComp.attack ?? 0.005) * 1000, 0.5, 500);
  const releaseMs = clamp(Number(rawComp.release ?? 0.12) * 1000, 10, 2000);
  const kneeDb = clamp(Number(rawComp.knee ?? 12), 0, 30);
  const kneeFactor = clamp(1 + (kneeDb / 30) * 5, 1, 8);
  const makeupDb = clamp(Number(rawComp.makeupDb ?? 0), 0, 18);
  const makeupLin = clamp(Math.pow(10, makeupDb / 20), 1, 16);

  return `acompressor=threshold=${thresholdLin.toFixed(5)}:ratio=${ratio.toFixed(2)}:attack=${attackMs.toFixed(1)}:release=${releaseMs.toFixed(1)}:knee=${kneeFactor.toFixed(2)}:makeup=${makeupLin.toFixed(3)}`;
}

function getAudioDuration(ac) {
  const srcDur = Math.max(
    0,
    (Number(ac?.sourceEnd) || 0) - (Number(ac?.sourceStart) || 0)
  );
  const speed = clamp(Number(ac?.speed) || 1, 0.25, 3.0);
  return srcDur / speed;
}

function buildRoundedMaskGeq(radius, maxAlpha = 255) {
  return `clip((${radius}+0.5-hypot(max(0,max(${radius}-X,X-(W-1-${radius}))),max(0,max(${radius}-Y,Y-(H-1-${radius})))))*${maxAlpha},0,${maxAlpha})`;
}

export function buildCustomExportPlan({
  project,
  exportSettings = {},
  outputPath,
  resolveAssetPath,
  overlayConcatPath = null,
}) {
  const aspectRatio =
    exportSettings.aspectRatio || project.settings?.aspectRatio || '16:9';
  const resolution = exportSettings.resolution || '1080p';
  const is1080 = resolution === '1080p';

  const defaultDims =
    aspectRatio === '9:16'
      ? is1080
        ? { width: 1080, height: 1920 }
        : { width: 720, height: 1280 }
      : aspectRatio === '1:1'
        ? is1080
          ? { width: 1080, height: 1080 }
          : { width: 720, height: 720 }
        : is1080
          ? { width: 1920, height: 1080 }
          : { width: 1280, height: 720 };

  const width = makeEven(exportSettings.width || defaultDims.width);
  const height = makeEven(exportSettings.height || defaultDims.height);
  const fps = clamp(
    Number(exportSettings.fps || project.settings?.fps || 30),
    15,
    60
  );
  const quality = exportSettings.quality || 'balanced';
  const crf = quality === 'high' ? '18' : quality === 'fast' ? '26' : '21';
  const preset =
    quality === 'high' ? 'slow' : quality === 'fast' ? 'veryfast' : 'medium';

  const clips = Array.isArray(project.clips) ? project.clips : [];
  const rawAudioClips =
    Array.isArray(project.audioClips) && project.audioClips.length > 0
      ? project.audioClips
      : clips
          .filter((c) => project.assets?.[c.assetId]?.hasAudio !== false)
          .map((c) => ({
            id: `fallback_${c.id}`,
            assetId: c.assetId,
            sourceStart: c.sourceStart,
            sourceEnd: c.sourceEnd,
            timelineStart: c.timelineStart,
            volume: c.volume ?? 1,
            muted: Boolean(c.muted),
            speed: 1,
            preservePitch: true,
            fadeIn: 0,
            fadeOut: 0,
          }));

  const maxV = clips.reduce(
    (m, c) =>
      Math.max(
        m,
        (Number(c.timelineStart) || 0) +
          Math.max(0, (Number(c.sourceEnd) || 0) - (Number(c.sourceStart) || 0))
      ),
    0
  );
  const maxA = rawAudioClips.reduce(
    (m, a) => Math.max(m, (Number(a.timelineStart) || 0) + getAudioDuration(a)),
    0
  );
  const totalDuration = Math.max(0.2, maxV, maxA);

  const inputIndexByAssetId = new Map();
  const inputArgs = [];

  const registerInput = (assetId) => {
    if (inputIndexByAssetId.has(assetId)) return inputIndexByAssetId.get(assetId);
    const asset = project.assets?.[assetId];
    if (!asset) return -1;
    const fullPath = resolveAssetPath(asset);
    if (!fullPath) return -1;
    const idx = inputIndexByAssetId.size;
    inputIndexByAssetId.set(assetId, idx);
    inputArgs.push('-i', fullPath);
    return idx;
  };

  for (const clip of clips) registerInput(clip.assetId);
  for (const ac of rawAudioClips) registerInput(ac.assetId);

  if (inputIndexByAssetId.size === 0) {
    throw new Error('No source media files found on disk for this project.');
  }

  let overlayInputIdx = -1;
  if (overlayConcatPath) {
    overlayInputIdx = inputIndexByAssetId.size;
    inputArgs.push('-f', 'concat', '-safe', '0', '-i', overlayConcatPath);
  }

  const filterParts = [];

  // 1. Video Composition (stacked V1 -> V2 -> V3 + layerRect Facecam Modes + Per-Clip Manual Crop)
  filterParts.push(
    `color=c=black:s=${width}x${height}:r=${fps}:d=${totalDuration.toFixed(3)}[base0]`
  );

  const sortedClips = [...clips].sort((a, b) => {
    const trackDiff = (Number(a.trackIndex) || 0) - (Number(b.trackIndex) || 0);
    if (trackDiff !== 0) return trackDiff;
    return (Number(a.timelineStart) || 0) - (Number(b.timelineStart) || 0);
  });

  let currentBase = 'base0';
  let overlayStep = 0;
  const globalCrop = project.settings?.cropLayout || null;

  sortedClips.forEach((clip, idx) => {
    const inIdx = inputIndexByAssetId.get(clip.assetId);
    if (inIdx == null || inIdx < 0) return;

    const srcStart = Math.max(0, Number(clip.sourceStart) || 0);
    const srcEnd = Math.max(srcStart + 0.05, Number(clip.sourceEnd) || 0);
    const clipDur = Math.max(0.05, srcEnd - srcStart);
    const tStart = Math.max(0, Number(clip.timelineStart) || 0);
    const tEnd = tStart + clipDur;

    const trimLocal = `[${inIdx}:v]trim=start=${srcStart.toFixed(3)}:end=${srcEnd.toFixed(3)},setpts=PTS-STARTPTS,fps=${fps}`;
    const clipLocalLabel = `vclip_local_${idx}`;
    const clipTimedLabel = `vclip_${idx}`;

    const effectiveCrop =
      clip.crop || (clip.role !== 'facecam' ? globalCrop : null);

    // Stacked layer positioning (Top Split, PiP Floating, Side by Side, Full Facecam)
    if (clip.layerRect) {
      const lr = clip.layerRect;
      const lw = makeEven(Math.round(width * clamp(lr.w ?? 1, 0.1, 1)));
      const lh = makeEven(Math.round(height * clamp(lr.h ?? 1, 0.1, 1)));
      const lx = Math.min(
        Math.max(0, width - lw),
        Math.round(clamp(Number(lr.x ?? 0), 0, 0.98) * width)
      );
      const ly = Math.min(
        Math.max(0, height - lh),
        Math.round(clamp(Number(lr.y ?? 0), 0, 0.98) * height)
      );

      const mb =
        effectiveCrop?.mode === 'manual' && effectiveCrop?.manualBox
          ? effectiveCrop.manualBox
          : null;
      const preCrop = mb
        ? `,crop=iw*${clamp(mb.w, 0.1, 1).toFixed(4)}:ih*${clamp(mb.h, 0.1, 1).toFixed(4)}:iw*${clamp(mb.x, 0, 0.9).toFixed(4)}:ih*${clamp(mb.y, 0, 0.9).toFixed(4)}`
        : '';

      if (lr.rounded) {
        const pipR = Math.max(10, Math.round(lw * 0.065));
        const bPad = Math.max(2, Math.round(width * 0.0028));
        const bw = makeEven(lw + bPad * 2);
        const bh = makeEven(lh + bPad * 2);
        const br = pipR + bPad;
        const bx = Math.max(0, lx - bPad);
        const by = Math.max(0, ly - bPad);

        filterParts.push(
          `${trimLocal}${preCrop},scale=${lw}:${lh}:force_original_aspect_ratio=increase,crop=${lw}:${lh},setsar=1,format=yuva420p[lr_raw_${idx}]`
        );
        filterParts.push(
          `color=c=black:s=${lw}x${lh}:r=${fps}:d=0.05,format=gray,geq=lum='${buildRoundedMaskGeq(pipR, 255)}',loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[lr_mask_${idx}]`
        );
        filterParts.push(
          `[lr_raw_${idx}][lr_mask_${idx}]alphamerge,setpts=PTS-STARTPTS+${tStart.toFixed(3)}/TB[${clipTimedLabel}]`
        );

        filterParts.push(
          `color=c=white:s=${bw}x${bh}:r=${fps}:d=0.05,format=yuva420p,loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[lr_bc_${idx}]`
        );
        filterParts.push(
          `color=c=black:s=${bw}x${bh}:r=${fps}:d=0.05,format=gray,geq=lum='${buildRoundedMaskGeq(br, 72)}',loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[lr_bm_${idx}]`
        );
        filterParts.push(
          `[lr_bc_${idx}][lr_bm_${idx}]alphamerge,setpts=PTS-STARTPTS+${tStart.toFixed(3)}/TB[lr_b_${idx}]`
        );

        overlayStep += 1;
        const borderBase = `base${overlayStep}`;
        filterParts.push(
          `[${currentBase}][lr_b_${idx}]overlay=${bx}:${by}:enable='between(t,${tStart.toFixed(3)},${tEnd.toFixed(3)})':eof_action=pass[${borderBase}]`
        );
        currentBase = borderBase;

        overlayStep += 1;
        const nextBase = `base${overlayStep}`;
        filterParts.push(
          `[${currentBase}][${clipTimedLabel}]overlay=${lx}:${ly}:enable='between(t,${tStart.toFixed(3)},${tEnd.toFixed(3)})':eof_action=pass[${nextBase}]`
        );
        currentBase = nextBase;
      } else {
        const isTopSplit =
          lr.dividerEdge === 'bottom' ||
          (Number(lr.y ?? 0) <= 0.01 &&
            Number(lr.h ?? 1) < 0.99 &&
            Number(lr.w ?? 1) >= 0.98);

        let divider = '';
        if (isTopSplit) {
          divider = `,drawbox=x=0:y=${Math.max(0, lh - 2)}:w=${lw}:h=2:color=white@0.22:t=fill`;
        } else if (lr.dividerEdge === 'right') {
          divider = `,drawbox=x=${Math.max(0, lw - 2)}:y=0:w=2:h=${lh}:color=white@0.22:t=fill`;
        } else if (lr.dividerEdge === 'left') {
          divider = `,drawbox=x=0:y=0:w=2:h=${lh}:color=white@0.22:t=fill`;
        }

        filterParts.push(
          `${trimLocal}${preCrop},scale=${lw}:${lh}:force_original_aspect_ratio=increase,crop=${lw}:${lh},setsar=1${divider},setpts=PTS-STARTPTS+${tStart.toFixed(3)}/TB[${clipTimedLabel}]`
        );
        overlayStep += 1;
        const nextBase = `base${overlayStep}`;
        filterParts.push(
          `[${currentBase}][${clipTimedLabel}]overlay=${lx}:${ly}:enable='between(t,${tStart.toFixed(3)},${tEnd.toFixed(3)})':eof_action=pass[${nextBase}]`
        );
        currentBase = nextBase;
      }
      return;
    }

    const crop = effectiveCrop;
    const mode = crop?.mode || 'fill';

    if (mode === 'split') {
      const splitRatio = clamp(Number(crop.splitRatio ?? 0.36), 0.2, 0.65);
      const topH = makeEven(Math.round(height * splitRatio));
      const botH = makeEven(height - topH);
      const fc = crop.facecam || { x: 0.01, y: 0.02, w: 0.27, h: 0.34 };
      const gm = crop.gameplay || { x: 0.14, y: 0.0, w: 0.72, h: 1.0 };

      filterParts.push(`${trimLocal},split=2[vsp_f_${idx}][vsp_g_${idx}]`);
      filterParts.push(
        `[vsp_f_${idx}]crop=iw*${clamp(fc.w, 0.08, 1).toFixed(4)}:ih*${clamp(fc.h, 0.08, 1).toFixed(4)}:iw*${clamp(fc.x, 0, 0.92).toFixed(4)}:ih*${clamp(fc.y, 0, 0.92).toFixed(4)},scale=${width}:${topH}:force_original_aspect_ratio=increase,crop=${width}:${topH},setsar=1[vfc_${idx}]`
      );
      filterParts.push(
        `[vsp_g_${idx}]crop=iw*${clamp(gm.w, 0.1, 1).toFixed(4)}:ih*${clamp(gm.h, 0.1, 1).toFixed(4)}:iw*${clamp(gm.x, 0, 0.9).toFixed(4)}:ih*${clamp(gm.y, 0, 0.9).toFixed(4)},scale=${width}:${botH}:force_original_aspect_ratio=increase,crop=${width}:${botH},setsar=1[vgm_${idx}]`
      );
      filterParts.push(
        `[vfc_${idx}][vgm_${idx}]vstack=inputs=2,drawbox=x=0:y=${Math.max(0, topH - 1)}:w=${width}:h=2:color=white@0.18:t=fill[${clipLocalLabel}]`
      );
    } else if (mode === 'pip') {
      const fc = crop.facecam || { x: 0.01, y: 0.02, w: 0.27, h: 0.34 };
      const gm = crop.gameplay || { x: 0.0, y: 0.0, w: 1.0, h: 1.0 };
      const pipScale = clamp(Number(crop.pipScale ?? 0.34), 0.18, 0.55);
      const pipW = makeEven(Math.round(width * pipScale));
      const pipH = makeEven(Math.round(pipW * 0.75));
      const pipX = Math.round(
        clamp(Number(crop.pipX ?? 0.04), 0, 0.96) * (width - pipW)
      );
      const pipY = Math.round(
        clamp(Number(crop.pipY ?? 0.04), 0, 0.96) * (height - pipH)
      );

      const pipR = Math.max(10, Math.round(pipW * 0.065));
      const bPad = Math.max(2, Math.round(width * 0.0028));
      const bw = makeEven(pipW + bPad * 2);
      const bh = makeEven(pipH + bPad * 2);
      const br = pipR + bPad;
      const bx = Math.max(0, pipX - bPad);
      const by = Math.max(0, pipY - bPad);

      filterParts.push(`${trimLocal},split=2[vpp_f_${idx}][vpp_g_${idx}]`);
      filterParts.push(
        `[vpp_g_${idx}]crop=iw*${clamp(gm.w, 0.1, 1).toFixed(4)}:ih*${clamp(gm.h, 0.1, 1).toFixed(4)}:iw*${clamp(gm.x, 0, 0.9).toFixed(4)}:ih*${clamp(gm.y, 0, 0.9).toFixed(4)},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[vpg_${idx}]`
      );
      filterParts.push(
        `[vpp_f_${idx}]crop=iw*${clamp(fc.w, 0.08, 1).toFixed(4)}:ih*${clamp(fc.h, 0.08, 1).toFixed(4)}:iw*${clamp(fc.x, 0, 0.92).toFixed(4)}:ih*${clamp(fc.y, 0, 0.92).toFixed(4)},scale=${pipW}:${pipH}:force_original_aspect_ratio=increase,crop=${pipW}:${pipH},setsar=1,format=yuva420p[vpf_raw_${idx}]`
      );

      filterParts.push(
        `color=c=black:s=${pipW}x${pipH}:r=${fps}:d=0.05,format=gray,geq=lum='${buildRoundedMaskGeq(pipR, 255)}',loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[pipmask_${idx}]`
      );
      filterParts.push(
        `[vpf_raw_${idx}][pipmask_${idx}]alphamerge[vpf_round_${idx}]`
      );

      filterParts.push(
        `color=c=white:s=${bw}x${bh}:r=${fps}:d=0.05,format=yuva420p,loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[pipb_c_${idx}]`
      );
      filterParts.push(
        `color=c=black:s=${bw}x${bh}:r=${fps}:d=0.05,format=gray,geq=lum='${buildRoundedMaskGeq(br, 72)}',loop=-1:size=1:start=0,trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[pipb_m_${idx}]`
      );
      filterParts.push(
        `[pipb_c_${idx}][pipb_m_${idx}]alphamerge[pipb_${idx}]`
      );
      filterParts.push(
        `[vpg_${idx}][pipb_${idx}]overlay=${bx}:${by}:eof_action=pass[vpg_b_${idx}]`
      );
      filterParts.push(
        `[vpg_b_${idx}][vpf_round_${idx}]overlay=${pipX}:${pipY}:eof_action=pass[${clipLocalLabel}]`
      );
    } else if (mode === 'manual' && crop.manualBox) {
      const mb = crop.manualBox;
      filterParts.push(
        `${trimLocal},crop=iw*${clamp(mb.w, 0.1, 1).toFixed(4)}:ih*${clamp(mb.h, 0.1, 1).toFixed(4)}:iw*${clamp(mb.x, 0, 0.9).toFixed(4)}:ih*${clamp(mb.y, 0, 0.9).toFixed(4)},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[${clipLocalLabel}]`
      );
    } else {
      filterParts.push(
        `${trimLocal},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[${clipLocalLabel}]`
      );
    }

    filterParts.push(
      `[${clipLocalLabel}]setpts=PTS-STARTPTS+${tStart.toFixed(3)}/TB[${clipTimedLabel}]`
    );

    overlayStep += 1;
    const nextBase = `base${overlayStep}`;
    filterParts.push(
      `[${currentBase}][${clipTimedLabel}]overlay=0:0:enable='between(t,${tStart.toFixed(3)},${tEnd.toFixed(3)})':eof_action=pass[${nextBase}]`
    );
    currentBase = nextBase;
  });

  // Composite exact browser-rendered WYSIWYG RGBA caption/text overlay if provided
  if (overlayInputIdx >= 0) {
    filterParts.push(`[${overlayInputIdx}:v]fps=${fps},format=rgba[vovl]`);
    filterParts.push(
      `[${currentBase}][vovl]overlay=0:0:eof_action=pass,format=yuv420p[vout]`
    );
  } else {
    filterParts.push(`[${currentBase}]format=yuv420p[vout]`);
  }

  // 2. Audio Mixing (Independent + External Audio, Speed with/without Pitch, Per-Clip Compressor, Fades, Volume)
  filterParts.push(
    `anullsrc=r=48000:cl=stereo,atrim=0:${totalDuration.toFixed(3)},asetpts=PTS-STARTPTS[asilence]`
  );

  const mixInputs = ['[asilence]'];

  rawAudioClips.forEach((ac, idx) => {
    const asset = project.assets?.[ac.assetId];
    if (!asset || asset.hasAudio === false) return;
    if (ac.muted) return;
    const vol = clamp(ac.volume != null ? Number(ac.volume) : 1, 0, 2);
    if (vol <= 0.001) return;

    const inIdx = inputIndexByAssetId.get(ac.assetId);
    if (inIdx == null || inIdx < 0) return;

    const srcStart = Math.max(0, Number(ac.sourceStart) || 0);
    const srcEnd = Math.max(srcStart + 0.05, Number(ac.sourceEnd) || 0);
    const speed = clamp(Number(ac.speed) || 1, 0.25, 3.0);
    const preservePitch = ac.preservePitch !== false;
    const playDur = (srcEnd - srcStart) / speed;
    const tStartMs = Math.max(
      0,
      Math.round((Number(ac.timelineStart) || 0) * 1000)
    );
    const fadeIn = clamp(Number(ac.fadeIn) || 0, 0, playDur * 0.5);
    const fadeOut = clamp(Number(ac.fadeOut) || 0, 0, playDur * 0.5);
    const compFilter = buildCompressorFilter(ac.compressor);

    const chain = [
      `atrim=start=${srcStart.toFixed(3)}:end=${srcEnd.toFixed(3)}`,
      'asetpts=PTS-STARTPTS',
      'aformat=sample_rates=48000:channel_layouts=stereo',
    ];

    if (Math.abs(speed - 1) > 0.005) {
      if (preservePitch) {
        chain.push(buildAtempoChain(speed));
      } else {
        chain.push(`asetrate=${Math.round(48000 * speed)}`);
        chain.push('aresample=48000');
      }
    }

    // Per-clip dynamic range compressor (pre-fader so fade tails never pump)
    if (compFilter) {
      chain.push(compFilter);
    }

    if (fadeIn > 0.01) {
      chain.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    }
    if (fadeOut > 0.01) {
      const fadeOutStart = Math.max(0, playDur - fadeOut);
      chain.push(
        `afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`
      );
    }

    chain.push(`volume=${vol.toFixed(3)}`);
    if (tStartMs > 0) {
      chain.push(`adelay=${tStartMs}|${tStartMs}`);
    }
    chain.push(`apad=whole_dur=${totalDuration.toFixed(3)}`);
    chain.push(`atrim=0:${totalDuration.toFixed(3)}`);
    chain.push('asetpts=PTS-STARTPTS');

    const label = `aud_${idx}`;
    filterParts.push(`[${inIdx}:a]${chain.join(',')}[${label}]`);
    mixInputs.push(`[${label}]`);
  });

  if (mixInputs.length === 1) {
    filterParts.push('[asilence]anull[aout]');
  } else {
    filterParts.push(
      `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.98[aout]`
    );
  }

  const args = [
    '-y',
    ...inputArgs,
    '-filter_complex',
    filterParts.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    outputPath,
  ];

  return {
    args,
    totalDuration,
    settings: {
      width,
      height,
      aspectRatio,
      fps,
      resolution,
      quality,
    },
  };
}