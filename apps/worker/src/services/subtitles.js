import path from 'node:path';
import fsp from 'node:fs/promises';

const TMP_SUBS_DIR = path.resolve(import.meta.dirname, '../../.tmp-subs');

const RATIO_REF_WIDTH = {
  '16:9': 1280,
  '1:1': 860,
  '9:16': 608,
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function formatAssTime(seconds) {
  const totalCs = Math.max(0, Math.round(Number(seconds || 0) * 100));
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${hrs}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function quantizeCs(seconds) {
  return Math.max(0, Math.round(Number(seconds || 0) * 100)) / 100;
}

function hexToRgbParts(hex, fallback = '#ffffff') {
  const clean = String(hex || fallback).replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  return {
    r: full.slice(0, 2).toUpperCase(),
    g: full.slice(2, 4).toUpperCase(),
    b: full.slice(4, 6).toUpperCase(),
  };
}

function opacityToAlphaHex(opacityPct = 100) {
  const alphaByte = Math.round(
    (1 - clamp(Number(opacityPct), 0, 100) / 100) * 255
  );
  return alphaByte.toString(16).padStart(2, '0').toUpperCase();
}

function hexToAssColor(hex, opacityPct = 100) {
  const { r, g, b } = hexToRgbParts(hex, '#ffffff');
  const aa = opacityToAlphaHex(opacityPct);
  return `&H${aa}${b}${g}${r}`;
}

function hexToAssInlineColor(hex) {
  const { r, g, b } = hexToRgbParts(hex, '#facc15');
  return `&H${b}${g}${r}&`;
}

function escapeAssText(raw, uppercase = false) {
  let text = String(raw || '').trim();
  if (uppercase) text = text.toUpperCase();
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N');
}

// Map browser Google Fonts to crisp pre-installed Windows fonts with exact CSS cap-height calibration
function resolveSystemFontMetrics(fontFamily, bold) {
  const id = String(fontFamily || 'Montserrat');
  if (id === 'Oswald') {
    return { assFont: 'Impact', assBold: 0, sizeMult: 1.18, widthScale: 0.78 };
  }
  if (id === 'Playfair Display') {
    return {
      assFont: 'Georgia',
      assBold: bold ? -1 : 0,
      sizeMult: 1.16,
      widthScale: 0.90,
    };
  }
  if (id === 'JetBrains Mono') {
    return {
      assFont: 'Consolas',
      assBold: bold ? -1 : 0,
      sizeMult: 1.14,
      widthScale: 0.92,
    };
  }
  if (bold) {
    // Arial Black (native 900 weight) matches Montserrat / Plus Jakarta Sans 800 ExtraBold
    return {
      assFont: 'Arial Black',
      assBold: 0,
      sizeMult: 1.34,
      widthScale: 1.0,
    };
  }
  return {
    assFont: 'Segoe UI',
    assBold: 0,
    sizeMult: 1.18,
    widthScale: 0.86,
  };
}

function estimateCharFactor(ch, isUpper) {
  if (ch === ' ') return 0.25;
  if ('Iil1.,!|:;\'`'.includes(ch)) return 0.27;
  if ('JLFTtrfj()-[]"/'.includes(ch)) return 0.44;
  if ('MWmw@%'.includes(ch)) return 0.70;
  if (isUpper || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) {
    return 0.525;
  }
  return 0.45;
}

function measureWordWidthPx(str, assFontSize, widthScale = 1.0, uppercase = false) {
  const s = uppercase ? String(str || '').toUpperCase() : String(str || '');
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    sum += estimateCharFactor(s[i], uppercase);
  }
  return sum * assFontSize * widthScale;
}

function wrapWordsIntoLines(words, maxTextWidthPx, assFontSize, widthScale, uppercase) {
  const lines = [];
  let current = [];
  let currentWidth = 0;
  const spaceW = assFontSize * 0.27 * widthScale;

  words.forEach((item, idx) => {
    const wordText = String(item.word || '').trim();
    if (!wordText) return;
    const wPx = measureWordWidthPx(wordText, assFontSize, widthScale, uppercase);

    if (current.length > 0 && currentWidth + spaceW + wPx > maxTextWidthPx) {
      lines.push({ items: current, widthPx: currentWidth, spaceW });
      current = [{ ...item, origIndex: idx, widthPx: wPx }];
      currentWidth = wPx;
    } else {
      currentWidth = current.length === 0 ? wPx : currentWidth + spaceW + wPx;
      current.push({ ...item, origIndex: idx, widthPx: wPx });
    }
  });

  if (current.length > 0) {
    lines.push({ items: current, widthPx: currentWidth, spaceW });
  }

  return lines;
}

function wrapPlainTextToLines(rawText, maxTextWidthPx, assFontSize, widthScale, uppercase) {
  const paragraphs = String(rawText || '')
    .trim()
    .split(/\r?\n/);
  const result = [];

  for (const para of paragraphs) {
    const tokens = para.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const wrapped = wrapWordsIntoLines(
      tokens.map((word) => ({ word })),
      maxTextWidthPx,
      assFontSize,
      widthScale,
      uppercase
    );
    for (const line of wrapped) {
      result.push({
        text: line.items.map((x) => x.word).join(' '),
        widthPx: line.widthPx,
      });
    }
  }

  return result;
}

function buildRoundedRectAssPath(w, h, radius) {
  const W = Math.max(4, Math.round(w));
  const H = Math.max(4, Math.round(h));
  const R = Math.max(
    0,
    Math.min(Math.round(radius), Math.floor(W / 3), Math.floor(H / 3))
  );

  if (R <= 1) {
    return `m 0 0 l ${W} 0 ${W} ${H} 0 ${H}`;
  }

  const k = Math.round(R * 0.5523);
  return [
    `m ${R} 0`,
    `l ${W - R} 0`,
    `b ${W - R + k} 0 ${W} ${R - k} ${W} ${R}`,
    `l ${W} ${H - R}`,
    `b ${W} ${H - R + k} ${W - R + k} ${H} ${W - R} ${H}`,
    `l ${R} ${H}`,
    `b ${R - k} ${H} 0 ${H - R + k} 0 ${H - R}`,
    `l 0 ${R}`,
    `b 0 ${R - k} ${R - k} 0 ${R} 0`,
  ].join(' ');
}

function resolveBaseCaptionStyle(captionStyle = 'box', theme = null) {
  const presets = {
    karaoke: {
      fontFamily: 'Montserrat',
      fontSize: 36,
      color: '#ffffff',
      highlightColor: '#facc15',
      wordHighlight: true,
      bgEnabled: true,
      bgColor: '#000000',
      bgOpacity: 72,
      bold: true,
      italic: false,
      underline: false,
      uppercase: true,
      outline: true,
      position: 'bottom',
      boxWidth: 86,
    },
    box: {
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 34,
      color: '#ffffff',
      highlightColor: '#facc15',
      wordHighlight: false,
      bgEnabled: true,
      bgColor: '#000000',
      bgOpacity: 82,
      bold: true,
      italic: false,
      underline: false,
      uppercase: true,
      outline: false,
      position: 'bottom',
      boxWidth: 86,
    },
    outline: {
      fontFamily: 'Montserrat',
      fontSize: 38,
      color: '#facc15',
      highlightColor: '#4ade80',
      wordHighlight: false,
      bgEnabled: false,
      bgColor: '#000000',
      bgOpacity: 0,
      bold: true,
      italic: false,
      underline: false,
      uppercase: true,
      outline: true,
      position: 'bottom',
      boxWidth: 86,
    },
    minimal: {
      fontFamily: 'Inter',
      fontSize: 28,
      color: '#ffffff',
      highlightColor: '#38bdf8',
      wordHighlight: false,
      bgEnabled: true,
      bgColor: '#09090b',
      bgOpacity: 55,
      bold: false,
      italic: false,
      underline: false,
      uppercase: false,
      outline: false,
      position: 'bottom',
      boxWidth: 86,
    },
  };
  return {
    ...(presets[captionStyle] || presets.box),
    ...(theme || {}),
  };
}

function getCaptionWordsForExport(cap) {
  const start = Number(cap?.start ?? 0);
  const end = Math.max(start + 0.05, Number(cap?.end ?? start + 0.5));
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  if (Array.isArray(cap?.words) && cap.words.length > 0) {
    const clean = cap.words
      .map((w) => ({
        word: String(w.word || '').trim(),
        start: Number(w.start ?? start),
        end: Number(w.end ?? end),
      }))
      .filter((w) => w.word.length > 0);
    if (
      clean.length > 0 &&
      norm(clean.map((w) => w.word).join(' ')) === norm(cap.text)
    ) {
      return clean;
    }
  }

  const tokens = String(cap?.text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);
  const span = end - start;
  let cursor = start;

  return tokens.map((token, idx) => {
    const wStart = cursor;
    const wEnd =
      idx === tokens.length - 1
        ? end
        : cursor + span * (Math.max(1, token.length) / totalChars);
    cursor = wEnd;
    return { word: token, start: wStart, end: wEnd };
  });
}

function buildAssTextStyleLine(name, cfg, { scale }) {
  const metrics = resolveSystemFontMetrics(cfg.fontFamily, Boolean(cfg.bold));
  const cssPx = Math.max(12, (Number(cfg.fontSize) || 34) * scale);
  const assFontSize = Math.max(18, Math.round(cssPx * metrics.sizeMult));
  const primary = hexToAssColor(cfg.color || '#ffffff', 100);
  const outlineColor = hexToAssColor('#000000', 94);
  const backColor = hexToAssColor('#000000', 55);
  const needsStroke = cfg.outline || !cfg.bgEnabled;
  const outlineWidth = needsStroke
    ? Math.max(2, Number((2.6 * scale).toFixed(1)))
    : 0;
  const shadow = needsStroke
    ? Math.max(1, Number((1.6 * scale).toFixed(1)))
    : 0;

  return {
    cssPx,
    assFontSize,
    widthScale: metrics.widthScale,
    line: [
      `Style: ${name}`,
      metrics.assFont,
      assFontSize,
      primary,
      primary,
      outlineColor,
      backColor,
      metrics.assBold,
      cfg.italic ? -1 : 0,
      cfg.underline ? -1 : 0,
      0,
      100,
      100,
      0,
      0,
      1,
      outlineWidth,
      shadow,
      5,
      0,
      0,
      0,
      1,
    ].join(','),
  };
}

function buildBoxHelperStyleLine() {
  return 'Style: BoxDraw,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1';
}

function computeClampedCenter(cfg, { width, height, boxW, boxH, defaultY = 84 }) {
  const hasCustomPos =
    cfg.x != null &&
    cfg.y != null &&
    Number.isFinite(Number(cfg.x)) &&
    Number.isFinite(Number(cfg.y));

  const rawCx = hasCustomPos ? (Number(cfg.x) / 100) * width : width * 0.5;
  const fallbackY =
    cfg.position === 'top'
      ? 14
      : cfg.position === 'middle'
        ? 50
        : defaultY;
  const rawCy = hasCustomPos
    ? (Number(cfg.y) / 100) * height
    : (fallbackY / 100) * height;

  const padX = Math.round(width * 0.025);
  const padY = Math.round(height * 0.025);

  const cx = Math.round(
    clamp(rawCx, boxW / 2 + padX, Math.max(boxW / 2 + padX, width - boxW / 2 - padX))
  );
  const cy = Math.round(
    clamp(rawCy, boxH / 2 + padY, Math.max(boxH / 2 + padY, height - boxH / 2 - padY))
  );
  return { cx, cy };
}

function pushUnifiedBoxEvent(
  eventLines,
  { layer, start, end, cx, cy, boxW, boxH, scale, bgColor, bgOpacity }
) {
  const radius = Math.max(6, Math.round(10 * scale));
  const bx = Math.round(cx - boxW / 2);
  const by = Math.round(cy - boxH / 2);
  const bgInline = hexToAssInlineColor(bgColor || '#000000');
  const alphaHex = opacityToAlphaHex(bgOpacity ?? 78);
  const pathStr = buildRoundedRectAssPath(boxW, boxH, radius);

  eventLines.push(
    `Dialogue: ${layer},${formatAssTime(start)},${formatAssTime(end)},BoxDraw,,0,0,0,,{\\an7\\pos(${bx},${by})\\bord0\\shad0\\1c${bgInline}\\1a&H${alphaHex}&\\p1}${pathStr}{\\p0}`
  );
}

export async function writeTempAssFile(
  exportId,
  captions = [],
  options = {},
  textOverlays = []
) {
  await fsp.mkdir(TMP_SUBS_DIR, { recursive: true });

  const width = Number(options.width || 1920);
  const height = Number(options.height || 1080);
  const aspectRatio =
    options.aspectRatio ||
    (height > width ? '9:16' : height === width ? '1:1' : '16:9');
  const scale = width / (RATIO_REF_WIDTH[aspectRatio] || 1280);

  const capCfg = resolveBaseCaptionStyle(
    options.captionStyle || options.captionTheme?.templateId || 'box',
    options.captionTheme || null
  );

  const defaultStyleInfo = buildAssTextStyleLine('CaptionDefault', capCfg, {
    scale,
  });
  const styleLines = [buildBoxHelperStyleLine(), defaultStyleInfo.line];
  const eventLines = [];

  captions.forEach((cap, capIdx) => {
    const start = quantizeCs(cap?.start ?? 0);
    const end = quantizeCs(cap?.end ?? 0);
    if (!String(cap?.text || '').trim() || end <= start) return;

    const hasOverride =
      cap?.style &&
      typeof cap.style === 'object' &&
      Object.keys(cap.style).length > 0;
    const effCfg = hasOverride ? { ...capCfg, ...cap.style } : capCfg;

    let styleName = 'CaptionDefault';
    let styleInfo = defaultStyleInfo;

    if (hasOverride) {
      styleName = `Caption_${capIdx}`;
      styleInfo = buildAssTextStyleLine(styleName, effCfg, { scale });
      styleLines.push(styleInfo.line);
    }

    const { cssPx, assFontSize, widthScale } = styleInfo;
    const boxWidthPct = clamp(Number(effCfg.boxWidth ?? 86), 24, 94);
    const padX = Math.max(12, Math.round(16 * scale));
    const padY = Math.max(8, Math.round(10 * scale));
    const maxBoxW = Math.round((boxWidthPct / 100) * width);
    const maxTextW = Math.max(100, maxBoxW - padX * 2);

    const effBaseInline = hexToAssInlineColor(effCfg.color || '#ffffff');
    const effHlInline = hexToAssInlineColor(effCfg.highlightColor || '#facc15');
    const lineHeightPx = Math.round(cssPx * 1.24);

    if (effCfg.wordHighlight) {
      const words = getCaptionWordsForExport(cap);
      if (words.length > 0) {
        const wrappedLines = wrapWordsIntoLines(
          words,
          maxTextW,
          assFontSize,
          widthScale,
          Boolean(effCfg.uppercase)
        );
        const longestLinePx = Math.max(
          assFontSize * 2,
          ...wrappedLines.map((l) => l.widthPx)
        );
        const boxW = Math.min(maxBoxW, Math.round(longestLinePx + padX * 2));
        const boxH = Math.round(wrappedLines.length * lineHeightPx + padY * 2);

        const { cx, cy } = computeClampedCenter(effCfg, {
          width,
          height,
          boxW,
          boxH,
          defaultY: 84,
        });

        // Layer 0: ONE uniform rounded dark card underneath the whole caption
        if (effCfg.bgEnabled) {
          pushUnifiedBoxEvent(eventLines, {
            layer: 0,
            start,
            end,
            cx,
            cy,
            boxW,
            boxH,
            scale,
            bgColor: effCfg.bgColor,
            bgOpacity: effCfg.bgOpacity,
          });
        }

        // Compute non-overlapping spoken window [wStart, wEnd] per word
        const windows = [];
        let cursorStart = start;
        for (let i = 0; i < words.length; i++) {
          const isLast = i === words.length - 1;
          const nextStart = !isLast ? quantizeCs(words[i + 1].start) : end;
          const wStart = cursorStart;
          const wEnd = isLast
            ? end
            : quantizeCs(clamp(nextStart, wStart + 0.02, end));
          windows.push({ wStart, wEnd: Math.max(wStart, wEnd) });
          cursorStart = Math.max(wStart, wEnd);
        }

        // Emit EVERY word at its locked (wx, wy) center:
        // Active word smoothly pops 100% -> 112% on Layer 2 without moving any neighbor word!
        const totalTextH = wrappedLines.length * lineHeightPx;
        const topTextY = cy - totalTextH / 2;

        wrappedLines.forEach((lineObj, lineIdx) => {
          const lineY = Math.round(topTextY + (lineIdx + 0.5) * lineHeightPx);
          let cursorX = cx - lineObj.widthPx / 2;

          lineObj.items.forEach((item) => {
            const wx = Math.round(cursorX + item.widthPx / 2);
            cursorX += item.widthPx + lineObj.spaceW;

            const escaped = escapeAssText(item.word, Boolean(effCfg.uppercase));
            const win = windows[item.origIndex];
            if (!win) return;

            const { wStart, wEnd } = win;

            // Phase 1: Before spoken (dimmed 72% white, 100% scale)
            if (wStart > start) {
              eventLines.push(
                `Dialogue: 1,${formatAssTime(start)},${formatAssTime(wStart)},${styleName},,0,0,0,,{\\an5\\pos(${wx},${lineY})\\1c${effBaseInline}\\1a&H47&}${escaped}`
              );
            }

            // Phase 2: Spoken (Layer 2, bright yellow + smooth 85ms pop 100% -> 112%)
            if (wEnd > wStart) {
              const popMs = Math.min(85, Math.max(25, Math.round((wEnd - wStart) * 550)));
              eventLines.push(
                `Dialogue: 2,${formatAssTime(wStart)},${formatAssTime(wEnd)},${styleName},,0,0,0,,{\\an5\\pos(${wx},${lineY})\\1c${effHlInline}\\1a&H00&\\fscx100\\fscy100\\t(0,${popMs},\\fscx112\\fscy112)}${escaped}`
              );
            }

            // Phase 3: After spoken (crisp 92% white + smooth 75ms ease-back 112% -> 100%)
            if (end > wEnd) {
              const settleMs = Math.min(75, Math.max(25, Math.round((end - wEnd) * 500)));
              eventLines.push(
                `Dialogue: 1,${formatAssTime(wEnd)},${formatAssTime(end)},${styleName},,0,0,0,,{\\an5\\pos(${wx},${lineY})\\1c${effBaseInline}\\1a&H14&\\fscx112\\fscy112\\t(0,${settleMs},\\fscx100\\fscy100)}${escaped}`
              );
            }
          });
        });

        return;
      }
    }

    // Standard (non-Voice-Sync) caption
    const wrappedPlain = wrapPlainTextToLines(
      cap?.text,
      maxTextW,
      assFontSize,
      widthScale,
      Boolean(effCfg.uppercase)
    );
    if (wrappedPlain.length === 0) return;

    const longestLinePx = Math.max(
      assFontSize * 2,
      ...wrappedPlain.map((l) => l.widthPx)
    );
    const boxW = Math.min(maxBoxW, Math.round(longestLinePx + padX * 2));
    const boxH = Math.round(wrappedPlain.length * lineHeightPx + padY * 2);
    const { cx, cy } = computeClampedCenter(effCfg, {
      width,
      height,
      boxW,
      boxH,
      defaultY: 84,
    });

    if (effCfg.bgEnabled) {
      pushUnifiedBoxEvent(eventLines, {
        layer: 0,
        start,
        end,
        cx,
        cy,
        boxW,
        boxH,
        scale,
        bgColor: effCfg.bgColor,
        bgOpacity: effCfg.bgOpacity,
      });
    }

    const joinedText = wrappedPlain
      .map((l) => escapeAssText(l.text, Boolean(effCfg.uppercase)))
      .join('\\N');

    eventLines.push(
      `Dialogue: 1,${formatAssTime(start)},${formatAssTime(end)},${styleName},,0,0,0,,{\\an5\\pos(${cx},${cy})}${joinedText}`
    );
  });

  // Custom Text Overlays (Layer 3 = rounded box, Layer 4 = crisp text)
  (textOverlays || []).forEach((ov, idx) => {
    const start = quantizeCs(ov?.start ?? 0);
    const end = quantizeCs(ov?.end ?? 0);
    if (!String(ov?.text || '').trim() || end <= start) return;

    const styleName = `Overlay_${idx}`;
    const info = buildAssTextStyleLine(styleName, ov, { scale });
    styleLines.push(info.line);
    const { cssPx, assFontSize, widthScale } = info;

    const boxWidthPct = clamp(Number(ov.boxWidth ?? 84), 22, 94);
    const padX = Math.max(10, Math.round(14 * scale));
    const padY = Math.max(6, Math.round(8 * scale));
    const maxBoxW = Math.round((boxWidthPct / 100) * width);
    const maxTextW = Math.max(80, maxBoxW - padX * 2);
    const lineHeightPx = Math.round(cssPx * 1.24);

    const wrappedPlain = wrapPlainTextToLines(
      ov.text,
      maxTextW,
      assFontSize,
      widthScale,
      Boolean(ov.uppercase)
    );
    if (wrappedPlain.length === 0) return;

    const longestLinePx = Math.max(
      assFontSize * 2,
      ...wrappedPlain.map((l) => l.widthPx)
    );
    const boxW = Math.min(maxBoxW, Math.round(longestLinePx + padX * 2));
    const boxH = Math.round(wrappedPlain.length * lineHeightPx + padY * 2);

    const { cx, cy } = computeClampedCenter(ov, {
      width,
      height,
      boxW,
      boxH,
      defaultY: 20,
    });

    if (ov.bgEnabled) {
      pushUnifiedBoxEvent(eventLines, {
        layer: 3,
        start,
        end,
        cx,
        cy,
        boxW,
        boxH,
        scale,
        bgColor: ov.bgColor,
        bgOpacity: ov.bgOpacity,
      });
    }

    const joinedText = wrappedPlain
      .map((l) => escapeAssText(l.text, Boolean(ov.uppercase)))
      .join('\\N');

    eventLines.push(
      `Dialogue: 4,${formatAssTime(start)},${formatAssTime(end)},${styleName},,0,0,0,,{\\an5\\pos(${cx},${cy})}${joinedText}`
    );
  });

  const assContent = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styleLines,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...eventLines,
    '',
  ].join('\n');

  const safeId = String(exportId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, '');
  const outPath = path.join(TMP_SUBS_DIR, `${safeId}.ass`);
  await fsp.writeFile(outPath, assContent, 'utf8');
  return outPath;
}

export function applyAssFilterToFfmpegArgs(args, assAbsolutePath) {
  const relPosix = path
    .relative(process.cwd(), assAbsolutePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");

  const nextArgs = [...args];
  const fcIdx = nextArgs.indexOf('-filter_complex');
  if (fcIdx >= 0 && nextArgs[fcIdx + 1]) {
    nextArgs[fcIdx + 1] = `${nextArgs[fcIdx + 1]};[vout]ass='${relPosix}'[vsub]`;
    for (let i = 0; i < nextArgs.length - 1; i++) {
      if (nextArgs[i] === '-map' && nextArgs[i + 1] === '[vout]') {
        nextArgs[i + 1] = '[vsub]';
      }
    }
  }
  return nextArgs;
}

export async function cleanupTempFile(filePath) {
  if (!filePath) return;
  await fsp.unlink(filePath).catch(() => {});
}