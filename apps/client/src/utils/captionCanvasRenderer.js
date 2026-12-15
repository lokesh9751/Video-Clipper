import { getActiveCaption } from '@/utils/captions';
import {
  RATIO_REF_WIDTH,
  getCaptionWords,
  getFontCss,
  hexToRgba,
  resolveEffectiveCaptionTheme,
} from '@/utils/captionStyles';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t) {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

let measureCtx = null;
function getMeasureCtx() {
  if (!measureCtx && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    measureCtx = c.getContext('2d');
  }
  return measureCtx;
}

function buildCanvasFont(cfg, fontSizePx) {
  const weight = cfg.bold ? 800 : 500;
  const style = cfg.italic ? 'italic ' : '';
  return `${style}${weight} ${fontSizePx}px ${getFontCss(cfg.fontFamily)}`;
}

function drawRoundedRectPath(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getOpticalVerticalOffset(ctx, fontSizePx, uppercase) {
  const sample = uppercase ? 'HMW' : 'AgH';
  const m = ctx.measureText(sample);
  if (
    typeof m.actualBoundingBoxAscent === 'number' &&
    typeof m.actualBoundingBoxDescent === 'number' &&
    m.actualBoundingBoxAscent + m.actualBoundingBoxDescent > 0
  ) {
    return (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  }
  return fontSizePx * 0.04;
}

function layoutParagraphs(ctx, paragraphs, { maxTextW, spaceW, uppercase }) {
  const lines = [];

  for (const paraWords of paragraphs) {
    let current = [];
    let currentW = 0;

    for (const item of paraWords) {
      const displayWord = uppercase
        ? String(item.word || '').toUpperCase()
        : String(item.word || '');
      if (!displayWord) continue;
      const wPx = ctx.measureText(displayWord).width;

      if (current.length > 0 && currentW + spaceW + wPx > maxTextW) {
        lines.push({ items: current, widthPx: currentW, spaceW });
        current = [{ ...item, displayWord, widthPx: wPx }];
        currentW = wPx;
      } else {
        currentW = current.length === 0 ? wPx : currentW + spaceW + wPx;
        current.push({ ...item, displayWord, widthPx: wPx });
      }
    }

    if (current.length > 0) {
      lines.push({ items: current, widthPx: currentW, spaceW });
    }
  }

  return lines;
}

function computeClampedBoxCenter(cfg, { width, height, boxW, boxH, defaultY }) {
  const hasCustomPos =
    cfg.x != null &&
    cfg.y != null &&
    Number.isFinite(Number(cfg.x)) &&
    Number.isFinite(Number(cfg.y));

  const rawCx = hasCustomPos ? (Number(cfg.x) / 100) * width : width * 0.5;
  const fallbackY =
    cfg.position === 'top' ? 14 : cfg.position === 'middle' ? 50 : defaultY;
  const rawCy = hasCustomPos
    ? (Number(cfg.y) / 100) * height
    : (fallbackY / 100) * height;

  const padX = Math.max(4, width * 0.02);
  const padY = Math.max(4, height * 0.02);

  const cx = clamp(
    rawCx,
    boxW / 2 + padX,
    Math.max(boxW / 2 + padX, width - boxW / 2 - padX)
  );
  const cy = clamp(
    rawCy,
    boxH / 2 + padY,
    Math.max(boxH / 2 + padY, height - boxH / 2 - padY)
  );

  return { cx, cy };
}

function buildItemLayout(
  ctx,
  { id, kind, text, words, cfg, time, width, height, scale, defaultY, defaultBoxWidth }
) {
  const rawText = String(text || '').trim();
  if (!rawText) return null;

  const fontSizePx = Math.max(4, (Number(cfg.fontSize) || 34) * scale);
  const uppercase = Boolean(cfg.uppercase);
  const boxWidthPct = clamp(Number(cfg.boxWidth ?? defaultBoxWidth), 22, 96);
  const wordSpacing = clamp(Number(cfg.wordSpacing ?? 0.34), 0.14, 1.0);

  const padX = Math.max(3, 14 * scale);
  const padY = Math.max(2, 8 * scale);
  const radius = Math.max(2, 9 * scale);
  const lineHeightPx = fontSizePx * 1.24;
  const maxBoxW = Math.max(40, (boxWidthPct / 100) * width);
  const maxTextW = Math.max(24, maxBoxW - padX * 2);

  ctx.save();
  ctx.font = buildCanvasFont(cfg, fontSizePx);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const baseSpaceW = Math.max(fontSizePx * 0.22, ctx.measureText(' ').width);
  const spaceW = baseSpaceW * (wordSpacing / 0.3);
  const opticalOffsetY = getOpticalVerticalOffset(ctx, fontSizePx, uppercase);

  let paragraphs = [];
  const isWordHighlight = Boolean(kind === 'caption' && cfg.wordHighlight && words?.length > 0);

  if (isWordHighlight) {
    paragraphs = [
      words.map((w, idx) => ({
        word: w.word,
        start: Number(w.start ?? 0),
        end: Number(w.end ?? 0),
        wordIdx: idx,
      })),
    ];
  } else {
    paragraphs = rawText
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => ({ word: w, wordIdx: -1 }))
      )
      .filter((arr) => arr.length > 0);
  }

  const lines = layoutParagraphs(ctx, paragraphs, {
    maxTextW,
    spaceW,
    uppercase,
  });
  ctx.restore();

  if (lines.length === 0) return null;

  const longestLinePx = Math.max(fontSizePx, ...lines.map((l) => l.widthPx));
  const boxW = Math.min(maxBoxW, longestLinePx + padX * 2);
  const boxH = lines.length * lineHeightPx + padY * 2;

  const { cx, cy } = computeClampedBoxCenter(cfg, {
    width,
    height,
    boxW,
    boxH,
    defaultY,
  });

  // Determine active word index + smooth eased scale for each word
  let activeWordIdx = -1;
  if (isWordHighlight) {
    const idx = words.findIndex(
      (w) => time >= w.start - 0.015 && time <= w.end + 0.015
    );
    if (idx >= 0) {
      activeWordIdx = idx;
    } else {
      for (let i = 0; i < words.length; i++) {
        if (time >= words[i].start) activeWordIdx = i;
      }
    }
  }

  const totalTextH = lines.length * lineHeightPx;
  const topTextY = cy - totalTextH / 2;

  const positionedWords = [];
  lines.forEach((lineObj, lineIdx) => {
    const lineY = topTextY + (lineIdx + 0.5) * lineHeightPx;
    let cursorX = cx - lineObj.widthPx / 2;

    lineObj.items.forEach((item) => {
      const wx = cursorX + item.widthPx / 2;
      cursorX += item.widthPx + lineObj.spaceW;

      let wordScale = 1;
      let opacity = 1;
      let fillColor = cfg.color || '#ffffff';
      let isActive = false;

      if (isWordHighlight) {
        const idx = item.wordIdx;
        const wStart = item.start;
        const nextWordStart =
          idx < words.length - 1 ? Number(words[idx + 1].start) : item.end;
        const effEnd = Math.max(wStart + 0.02, Math.min(item.end, nextWordStart));

        if (idx === activeWordIdx) {
          isActive = true;
          fillColor = cfg.highlightColor || '#facc15';
          opacity = 1;
          const popProgress = easeOutCubic((time - wStart) / 0.085);
          wordScale = 1 + 0.11 * popProgress;
        } else if (activeWordIdx >= 0 && idx < activeWordIdx) {
          fillColor = cfg.color || '#ffffff';
          opacity = 0.92;
          const sinceEnd = Math.max(0, time - effEnd);
          if (sinceEnd < 0.075) {
            const settleProgress = easeOutCubic(sinceEnd / 0.075);
            wordScale = 1.11 - 0.11 * settleProgress;
          }
        } else {
          fillColor = cfg.color || '#ffffff';
          opacity = 0.72;
        }
      }

      positionedWords.push({
        text: item.displayWord,
        x: wx,
        y: lineY,
        widthPx: item.widthPx,
        scale: wordScale,
        opacity,
        fillColor,
        isActive,
      });
    });
  });

  return {
    id,
    kind,
    cfg,
    fontSizePx,
    opticalOffsetY,
    radius,
    box: {
      cx,
      cy,
      boxW,
      boxH,
      left: cx - boxW / 2,
      top: cy - boxH / 2,
    },
    words: positionedWords,
  };
}

/**
 * Pure WYSIWYG layout calculator — called by BOTH VideoPreview and ExportModal.
 */
export function computeFrameLayout({
  width,
  height,
  aspectRatio = '16:9',
  time = 0,
  project = {},
  showCaptions = true,
}) {
  const ctx = getMeasureCtx();
  if (!ctx || !width || !height) {
    return { caption: null, overlays: [] };
  }

  const refWidth = RATIO_REF_WIDTH[aspectRatio] || 1280;
  const scale = Math.max(0.12, width / refWidth);

  const overlays = [];
  const activeOverlays = (project.textOverlays || []).filter(
    (item) =>
      String(item?.text || '').trim().length > 0 &&
      time >= Number(item.start ?? 0) &&
      time <= Number(item.end ?? 0)
  );

  for (const ov of activeOverlays) {
    const laid = buildItemLayout(ctx, {
      id: ov.id,
      kind: 'overlay',
      text: ov.text,
      words: null,
      cfg: ov,
      time,
      width,
      height,
      scale,
      defaultY: 20,
      defaultBoxWidth: 84,
    });
    if (laid) overlays.push(laid);
  }

  let caption = null;
  if (showCaptions) {
    const activeCap = getActiveCaption(project.captions, time);
    if (activeCap) {
      const capTheme = resolveEffectiveCaptionTheme(project.settings, activeCap);
      const words = getCaptionWords(activeCap);
      caption = buildItemLayout(ctx, {
        id: activeCap.id,
        kind: 'caption',
        text: activeCap.text,
        words,
        cfg: capTheme,
        time,
        width,
        height,
        scale,
        defaultY: 84,
        defaultBoxWidth: 86,
      });
    }
  }

  return { caption, overlays };
}

function drawLaidOutItem(ctx, item) {
  if (!item) return;
  const { cfg, fontSizePx, opticalOffsetY, radius, box, words } = item;

  ctx.save();

  // 1. Unified rounded background card
  if (cfg.bgEnabled) {
    ctx.fillStyle = hexToRgba(cfg.bgColor || '#000000', cfg.bgOpacity ?? 80);
    drawRoundedRectPath(ctx, box.left, box.top, box.boxW, box.boxH, radius);
    ctx.fill();
  }

  // 2. Draw non-active words first, then active popped word on top
  const orderedWords = [
    ...words.filter((w) => !w.isActive),
    ...words.filter((w) => w.isActive),
  ];

  const needsStroke = Boolean(cfg.outline || !cfg.bgEnabled);
  ctx.font = buildCanvasFont(cfg, fontSizePx);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  for (const w of orderedWords) {
    ctx.save();
    ctx.globalAlpha = clamp(w.opacity, 0, 1);
    ctx.translate(w.x, w.y);
    if (Math.abs(w.scale - 1) > 0.002) {
      ctx.scale(w.scale, w.scale);
    }

    if (needsStroke) {
      ctx.lineWidth = Math.max(1.5, fontSizePx * 0.13);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.94)';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = Math.max(2, fontSizePx * 0.14);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = Math.max(1, fontSizePx * 0.06);
      ctx.strokeText(w.text, 0, opticalOffsetY);
    }

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = w.fillColor;
    ctx.fillText(w.text, 0, opticalOffsetY);

    if (cfg.underline) {
      const lineThick = Math.max(1, fontSizePx * 0.07);
      ctx.fillRect(
        -w.widthPx / 2,
        fontSizePx * 0.43,
        w.widthPx,
        lineThick
      );
    }

    ctx.restore();
  }

  ctx.restore();
}

/**
 * Draws the exact WYSIWYG layout onto a Canvas 2D context.
 */
export function renderLayoutToCanvas(
  ctx,
  layout,
  { excludeCaptionId = null, excludeOverlayId = null } = {}
) {
  if (!ctx || !layout) return;

  for (const ov of layout.overlays || []) {
    if (excludeOverlayId && ov.id === excludeOverlayId) continue;
    drawLaidOutItem(ctx, ov);
  }

  if (layout.caption && layout.caption.id !== excludeCaptionId) {
    drawLaidOutItem(ctx, layout.caption);
  }
}

function collectSampleTimestamps(project, totalDuration, fps) {
  const frameStep = 1 / Math.max(15, Math.min(60, fps));
  const snap = (t) =>
    clamp(Math.round(Number(t || 0) * fps) / fps, 0, totalDuration);

  const rawPoints = new Set([0, snap(totalDuration)]);
  const captions = (project.captions || []).filter(
    (c) => String(c?.text || '').trim().length > 0 && Number(c.end) > Number(c.start)
  );
  const overlays = (project.textOverlays || []).filter(
    (o) => String(o?.text || '').trim().length > 0 && Number(o.end) > Number(o.start)
  );

  // Estimate word count to adapt pop-animation sampling cleanly for long videos
  let totalHighlightWords = 0;
  for (const cap of captions) {
    const theme = resolveEffectiveCaptionTheme(project.settings, cap);
    if (theme.wordHighlight) {
      totalHighlightWords += getCaptionWords(cap).length;
    }
  }

  // 30fps smooth pop for shorts (<= 220 words), 2-step for medium, instant for very long videos
  const popOffsets =
    totalHighlightWords <= 220
      ? [0, frameStep, frameStep * 2, 0.09]
      : totalHighlightWords <= 450
        ? [0, 0.045, 0.09]
        : [0];
  const settleOffsets =
    totalHighlightWords <= 220 ? [frameStep, 0.08] : totalHighlightWords <= 450 ? [0.08] : [];

  for (const ov of overlays) {
    rawPoints.add(snap(ov.start));
    rawPoints.add(snap(ov.end));
  }

  for (const cap of captions) {
    const cStart = Number(cap.start);
    const cEnd = Number(cap.end);
    rawPoints.add(snap(cStart));
    rawPoints.add(snap(cEnd));

    const theme = resolveEffectiveCaptionTheme(project.settings, cap);
    if (theme.wordHighlight) {
      const words = getCaptionWords(cap);
      words.forEach((w, idx) => {
        const ws = Math.max(cStart, Number(w.start));
        const nextWs =
          idx < words.length - 1 ? Number(words[idx + 1].start) : cEnd;
        const we = Math.min(cEnd, Math.max(ws + frameStep, Math.min(Number(w.end), nextWs)));

        for (const off of popOffsets) {
          const t = ws + off;
          if (t < we) rawPoints.add(snap(t));
        }
        for (const off of settleOffsets) {
          const t = we + off;
          if (t < cEnd) rawPoints.add(snap(t));
        }
      });
    }
  }

  const sorted = Array.from(rawPoints)
    .filter((t) => Number.isFinite(t) && t >= 0 && t <= totalDuration + 0.001)
    .sort((a, b) => a - b);

  const deduped = [];
  for (const t of sorted) {
    if (deduped.length === 0 || t - deduped[deduped.length - 1] >= frameStep * 0.5) {
      deduped.push(t);
    }
  }
  if (deduped[deduped.length - 1] < totalDuration - 0.005) {
    deduped.push(totalDuration);
  }
  return deduped;
}

function canvasToPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode overlay frame.'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/png'
    );
  });
}

/**
 * Renders the exact browser canvas captions & overlays into a single compact binary
 * PNG bundle ready to upload to /api/v1/exports/overlay-bundle.
 */
export async function generateOverlayBundle({
  project,
  width,
  height,
  aspectRatio,
  fps = 30,
  totalDuration,
  onProgress,
}) {
  const hasCaptions = (project.captions || []).some(
    (c) => String(c?.text || '').trim().length > 0 && Number(c.end) > Number(c.start)
  );
  const hasOverlays = (project.textOverlays || []).some(
    (o) => String(o?.text || '').trim().length > 0 && Number(o.end) > Number(o.start)
  );
  if (!hasCaptions && !hasOverlays) {
    return null;
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const timestamps = collectSampleTimestamps(project, totalDuration, fps);
  if (timestamps.length < 2) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Frame 0 is always a single reusable fully transparent frame
  ctx.clearRect(0, 0, width, height);
  const emptyPng = await canvasToPngBytes(canvas);
  const frames = [emptyPng];
  const intervals = [];

  const totalIntervals = timestamps.length - 1;

  for (let i = 0; i < totalIntervals; i++) {
    const tStart = timestamps[i];
    const tEnd = timestamps[i + 1];
    const dur = Math.round((tEnd - tStart) * 1000) / 1000;
    if (dur < 0.005) continue;

    // Sample slightly past tStart so word-start boundaries always resolve to the incoming state
    const sampleT = Math.min(tEnd - 0.001, tStart + 0.004);
    const layout = computeFrameLayout({
      width,
      height,
      aspectRatio,
      time: sampleT,
      project,
      showCaptions: true,
    });

    const isEmpty = !layout.caption && layout.overlays.length === 0;
    let frameIdx = 0;

    if (!isEmpty) {
      ctx.clearRect(0, 0, width, height);
      renderLayoutToCanvas(ctx, layout);
      const pngBytes = await canvasToPngBytes(canvas);
      frameIdx = frames.length;
      frames.push(pngBytes);
    }

    // Merge consecutive transparent intervals into a single duration entry
    const prev = intervals[intervals.length - 1];
    if (prev && prev.frameIdx === 0 && frameIdx === 0) {
      prev.duration = Math.round((prev.duration + dur) * 1000) / 1000;
    } else {
      intervals.push({ frameIdx, duration: dur });
    }

    if (onProgress && (i % 6 === 0 || i === totalIntervals - 1)) {
      onProgress((i + 1) / totalIntervals);
    }
  }

  if (intervals.length === 0 || frames.length <= 1) {
    return null;
  }

  // Pack all PNGs into a single binary buffer: [uint32BE len][png bytes]...
  let totalBytes = 0;
  for (const f of frames) {
    totalBytes += 4 + f.byteLength;
  }

  const packed = new Uint8Array(totalBytes);
  const view = new DataView(packed.buffer);
  let offset = 0;

  for (const f of frames) {
    view.setUint32(offset, f.byteLength, false);
    offset += 4;
    packed.set(f, offset);
    offset += f.byteLength;
  }

  return {
    manifest: {
      width,
      height,
      fps,
      frameCount: frames.length,
      intervals,
    },
    bundleBlob: new Blob([packed], { type: 'application/octet-stream' }),
  };
}