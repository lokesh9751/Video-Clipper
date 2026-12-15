export const STUDIO_FONTS = [
  { id: 'Plus Jakarta Sans', label: 'Plus Jakarta Sans', css: '"Plus Jakarta Sans", sans-serif' },
  { id: 'Inter', label: 'Inter', css: '"Inter", sans-serif' },
  { id: 'Montserrat', label: 'Montserrat', css: '"Montserrat", sans-serif' },
  { id: 'Oswald', label: 'Oswald Condensed', css: '"Oswald", sans-serif' },
  { id: 'Playfair Display', label: 'Playfair Serif', css: '"Playfair Display", serif' },
  { id: 'JetBrains Mono', label: 'JetBrains Mono', css: '"JetBrains Mono", monospace' },
];

export const COLOR_SWATCHES = [
  '#ffffff',
  '#facc15',
  '#4ade80',
  '#38bdf8',
  '#fb7185',
  '#f97316',
  '#000000',
];

export const DEFAULT_CAPTION_SYNC = {
  position: true,
  size: true,
  font: true,
  color: true,
};

export const CAPTION_SYNC_OPTIONS = [
  {
    key: 'position',
    label: 'Position & Width',
    description: 'Placement on screen and text box width',
  },
  {
    key: 'size',
    label: 'Text Size',
    description: 'Font size scaling',
  },
  {
    key: 'font',
    label: 'Font & Format',
    description: 'Font family, word spacing, bold, italic, underline, case',
  },
  {
    key: 'color',
    label: 'Color & Style',
    description: 'Text color, highlight, background, outline',
  },
];

const SYNC_GROUP_BY_KEY = {
  x: 'position',
  y: 'position',
  position: 'position',
  boxWidth: 'position',
  fontSize: 'size',
  fontFamily: 'font',
  wordSpacing: 'font',
  bold: 'font',
  italic: 'font',
  underline: 'font',
  uppercase: 'font',
  color: 'color',
  highlightColor: 'color',
  highlightBgEnabled: 'color',
  highlightBgColor: 'color',
  wordHighlight: 'color',
  bgEnabled: 'color',
  bgColor: 'color',
  bgOpacity: 'color',
  outline: 'color',
  templateId: 'color',
};

export function resolveCaptionSyncSettings(settings = {}) {
  if (settings?.captionSync && typeof settings.captionSync === 'object') {
    return {
      position: settings.captionSync.position !== false,
      size: settings.captionSync.size !== false,
      font: settings.captionSync.font !== false,
      color: settings.captionSync.color !== false,
    };
  }
  const legacyAll = settings?.applyCaptionStyleToAll !== false;
  return {
    position: legacyAll,
    size: legacyAll,
    font: legacyAll,
    color: legacyAll,
  };
}

export function splitCaptionPatchBySync(
  patch = {},
  syncSettings = DEFAULT_CAPTION_SYNC
) {
  const globalPatch = {};
  const localPatch = {};

  for (const [key, value] of Object.entries(patch || {})) {
    const group = SYNC_GROUP_BY_KEY[key] || 'color';
    if (syncSettings[group] !== false) {
      globalPatch[key] = value;
    } else {
      localPatch[key] = value;
    }
  }

  return { globalPatch, localPatch };
}

export const CAPTION_TEMPLATES = [
  {
    id: 'karaoke',
    name: 'Voice Sync',
    badge: 'LIVE',
    sample: 'ACTIVE WORD',
    style: {
      fontFamily: 'Montserrat',
      fontSize: 36,
      wordSpacing: 0.36,
      color: '#ffffff',
      highlightColor: '#facc15',
      highlightBgEnabled: true,
      highlightBgColor: '#000000',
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
    },
  },
  {
    id: 'box',
    name: 'Classic Box',
    sample: 'LOCK IN NOW',
    style: {
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 34,
      wordSpacing: 0.32,
      color: '#ffffff',
      highlightColor: '#facc15',
      highlightBgEnabled: false,
      highlightBgColor: '#000000',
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
    },
  },
  {
    id: 'outline',
    name: 'Bold Outline',
    sample: 'WATCH THIS',
    style: {
      fontFamily: 'Montserrat',
      fontSize: 38,
      wordSpacing: 0.34,
      color: '#facc15',
      highlightColor: '#4ade80',
      highlightBgEnabled: false,
      highlightBgColor: '#000000',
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
    },
  },
  {
    id: 'minimal',
    name: 'Clean Minimal',
    sample: 'Subtle caption',
    style: {
      fontFamily: 'Inter',
      fontSize: 28,
      wordSpacing: 0.28,
      color: '#ffffff',
      highlightColor: '#38bdf8',
      highlightBgEnabled: false,
      highlightBgColor: '#000000',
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
    },
  },
  {
    id: 'neon',
    name: 'Creator Pop',
    sample: 'BIG MOMENT',
    style: {
      fontFamily: 'Oswald',
      fontSize: 40,
      wordSpacing: 0.34,
      color: '#4ade80',
      highlightColor: '#facc15',
      highlightBgEnabled: false,
      highlightBgColor: '#000000',
      wordHighlight: false,
      bgEnabled: true,
      bgColor: '#09090b',
      bgOpacity: 88,
      bold: true,
      italic: true,
      underline: false,
      uppercase: true,
      outline: true,
      position: 'middle',
    },
  },
  {
    id: 'cinema',
    name: 'Cinema Serif',
    sample: 'A quiet story.',
    style: {
      fontFamily: 'Playfair Display',
      fontSize: 32,
      wordSpacing: 0.28,
      color: '#fafafa',
      highlightColor: '#facc15',
      highlightBgEnabled: false,
      highlightBgColor: '#000000',
      wordHighlight: false,
      bgEnabled: false,
      bgColor: '#000000',
      bgOpacity: 0,
      bold: false,
      italic: true,
      underline: false,
      uppercase: false,
      outline: true,
      position: 'bottom',
    },
  },
];

export const RATIO_REF_WIDTH = {
  '16:9': 1280,
  '1:1': 860,
  '9:16': 608,
};

export function getRatioTextScale(stageWidth, aspectRatio = '16:9') {
  const refWidth = RATIO_REF_WIDTH[aspectRatio] || 1280;
  return Math.max(0.12, (Number(stageWidth) || 640) / refWidth);
}

export function getFontCss(fontId) {
  return (
    STUDIO_FONTS.find((f) => f.id === fontId)?.css ||
    '"Plus Jakarta Sans", sans-serif'
  );
}

export function hexToRgba(hex, opacityPct = 80) {
  const clean = String(hex || '#000000').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, Number(opacityPct) / 100));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function resolveCaptionTheme(settings = {}) {
  const templateId =
    settings?.captionTheme?.templateId || settings?.captionStyle || 'box';
  const base =
    CAPTION_TEMPLATES.find((t) => t.id === templateId) || CAPTION_TEMPLATES[0];

  return {
    templateId: base.id,
    ...base.style,
    ...(settings?.captionTheme || {}),
  };
}

export function resolveEffectiveCaptionTheme(settings = {}, caption = null) {
  const base = resolveCaptionTheme(settings);
  if (!caption?.style || typeof caption.style !== 'object') {
    return base;
  }
  return {
    ...base,
    ...caption.style,
  };
}

export function buildTextCssStyle(theme, scale = 1) {
  const px = Math.max(
    4,
    Number(((Number(theme.fontSize) || 32) * scale).toFixed(2))
  );
  const padX = Math.max(2, Number((14 * scale).toFixed(1)));
  const padY = Math.max(1, Number((6 * scale).toFixed(1)));
  const radius = Math.max(2, Number((8 * scale).toFixed(1)));
  const ws = Number(theme.wordSpacing ?? 0.36);
  const extraWordSpacing = Math.max(-0.08, ws - 0.25);

  return {
    fontFamily: getFontCss(theme.fontFamily),
    fontSize: `${px}px`,
    wordSpacing: `${extraWordSpacing.toFixed(2)}em`,
    color: theme.color || '#ffffff',
    fontWeight: theme.bold ? 800 : 500,
    fontStyle: theme.italic ? 'italic' : 'normal',
    textDecoration: theme.underline ? 'underline' : 'none',
    textTransform: theme.uppercase ? 'uppercase' : 'none',
    lineHeight: 1.24,
    borderRadius: `${radius}px`,
    padding: theme.bgEnabled ? `${padY}px ${padX}px` : `${padY}px 4px`,
    backgroundColor: theme.bgEnabled
      ? hexToRgba(theme.bgColor || '#000000', theme.bgOpacity ?? 80)
      : 'transparent',
    textShadow:
      theme.outline || !theme.bgEnabled
        ? '0 2px 0 rgba(0,0,0,0.95), 0 -1px 0 rgba(0,0,0,0.9), 2px 0 0 rgba(0,0,0,0.95), -2px 0 0 rgba(0,0,0,0.95), 0 4px 14px rgba(0,0,0,0.7)'
        : 'none',
  };
}

function normalizeWordsForCompare(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function round3(n) {
  return Math.round(Number(n || 0) * 1000) / 1000;
}

function extractRealWordTimestamps(caption) {
  if (!caption || !Array.isArray(caption.words) || caption.words.length === 0) {
    return null;
  }

  const fallbackStart = Math.max(0, Number(caption.start ?? 0));
  const cleanWords = caption.words
    .map((w) => {
      const word = String(w?.word || '').trim();
      if (!word) return null;
      const ws = Math.max(0, Number(w.start ?? fallbackStart));
      let we = Math.max(ws + 0.03, Number(w.end ?? ws + 0.18));
      // Guard against abnormally stretched single-word timestamps (> 2.2s)
      if (we - ws > 2.2) {
        we = ws + 0.65;
      }
      return {
        word,
        start: round3(ws),
        end: round3(we),
      };
    })
    .filter(Boolean);

  if (cleanWords.length === 0) return null;

  const joined = normalizeWordsForCompare(
    cleanWords.map((w) => w.word).join(' ')
  );
  if (joined !== normalizeWordsForCompare(caption.text)) {
    return null;
  }

  return cleanWords;
}

export function getCaptionWords(caption) {
  if (!caption || !String(caption.text || '').trim()) return [];
  const start = Math.max(0, Number(caption.start ?? 0));
  const end = Math.max(start + 0.05, Number(caption.end ?? start + 0.5));

  const realWords = extractRealWordTimestamps(caption);
  if (realWords) return realWords;

  const tokens = String(caption.text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  const totalChars = tokens.reduce((acc, t) => acc + Math.max(1, t.length), 0);
  const span = end - start;
  let cursor = start;

  return tokens.map((token, idx) => {
    const weight = Math.max(1, token.length) / totalChars;
    const wStart = cursor;
    const wEnd = idx === tokens.length - 1 ? end : cursor + span * weight;
    cursor = wEnd;
    return {
      word: token,
      start: round3(wStart),
      end: round3(wEnd),
    };
  });
}

/**
 * Splits captions into clean chunks (e.g. 3-6 words) and clamps every chunk's
 * end time tightly to its actual spoken words so captions never freeze across
 * silences, scene cuts, or speaker changes.
 */
export function chunkCaptionsByMaxWords(captions = [], maxWords = 4) {
  if (!Array.isArray(captions) || captions.length === 0) {
    return captions;
  }

  const limit = Number(maxWords) || 0;
  const out = [];
  let seq = 1;

  for (const cap of captions) {
    const rawText = String(cap?.text || '').trim();
    if (!rawText) continue;

    const capStart = Math.max(0, Number(cap.start ?? 0));
    const capEnd = Math.max(capStart + 0.08, Number(cap.end ?? capStart + 0.5));

    const realWords = extractRealWordTimestamps(cap);
    const hasRealWords = Boolean(realWords);
    const words = realWords || getCaptionWords(cap);
    if (words.length === 0) continue;

    const pauseThreshold = limit > 0 ? 0.75 : 1.1;
    const groups = [];
    let current = [];

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      current.push(w);

      const nextW = i < words.length - 1 ? words[i + 1] : null;
      const pauseAfter =
        hasRealWords && nextW ? Number(nextW.start) - Number(w.end) : 0;
      const hitPause = pauseAfter >= pauseThreshold;

      if (limit <= 0) {
        if (hitPause) {
          groups.push(current);
          current = [];
        }
        continue;
      }

      const endsSentence = /[.!?]$/.test(w.word);
      const endsClause = /[,;:]$/.test(w.word);
      const remaining = words.length - 1 - i;

      const hitLimit = current.length >= limit;
      const naturalBreak =
        (endsSentence && current.length >= 2) ||
        (endsClause && current.length >= Math.max(2, limit - 1));

      if (
        hitPause ||
        ((hitLimit || naturalBreak) &&
          !(remaining === 1 && current.length <= limit))
      ) {
        groups.push(current);
        current = [];
      }
    }

    if (current.length > 0) {
      groups.push(current);
    }

    // Guard against runaway synthetic durations (when no word timestamps exist)
    const maxSyntheticDur = Math.max(2.6, words.length * 1.2);
    const effectiveCapEnd =
      !hasRealWords && capEnd - capStart > maxSyntheticDur + 2.5
        ? round3(capStart + maxSyntheticDur)
        : capEnd;

    groups.forEach((grp, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === groups.length - 1;
      const nextGrp = !isLast ? groups[idx + 1] : null;

      const grpStart = Number(grp[0].start ?? capStart);
      const grpEnd = Number(grp[grp.length - 1].end ?? grpStart + 0.2);

      // With real word timestamps, hug the actual spoken word span tightly
      const partStart = hasRealWords
        ? Math.max(capStart, grpStart)
        : isFirst
          ? capStart
          : grpStart;

      let partEnd = hasRealWords
        ? Math.min(capEnd, grpEnd + 0.16)
        : isLast
          ? effectiveCapEnd
          : grpEnd;

      // Bridge tiny gaps (< 0.16s) between adjacent chunks of the same sentence
      if (nextGrp) {
        const nextStart = Number(nextGrp[0].start ?? partEnd);
        if (nextStart >= partEnd && nextStart - partEnd < 0.16) {
          partEnd = nextStart;
        } else if (partEnd > nextStart) {
          partEnd = nextStart;
        }
      }

      const safeStart = round3(Math.max(0, partStart));
      const safeEnd = round3(Math.max(safeStart + 0.08, partEnd));

      out.push({
        ...cap,
        id: groups.length === 1 ? cap.id : `${cap.id}_p${seq++}`,
        start: safeStart,
        end: safeEnd,
        text: grp.map((w) => w.word).join(' '),
        words: grp.map((w) => ({
          word: w.word,
          start: round3(Math.max(safeStart, Math.min(safeEnd, w.start))),
          end: round3(Math.max(safeStart, Math.min(safeEnd, w.end))),
        })),
      });
    });
  }

  out.sort((a, b) => Number(a.start) - Number(b.start));  

  // Final chronological non-overlap safety pass across all captions
  for (let i = 0; i < out.length - 1; i++) {
    const nxtStart = Number(out[i + 1].start);
    if (Number(out[i].end) > nxtStart) {
      out[i].end = round3(Math.max(Number(out[i].start) + 0.08, nxtStart));
    }
  }

  return out;
}