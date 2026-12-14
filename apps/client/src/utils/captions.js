export function formatSrtTime(seconds) {
  const totalMs = Math.max(0, Math.round(Number(seconds || 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${String(hrs).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function resolveTranscriptEntry(source, assetId) {
  if (!source || !assetId) return null;
  if (source instanceof Map) {
    return source.get(assetId) || null;
  }
  return source[assetId] || null;
}

export function mapTranscriptsToTimeline(arg1, arg2, arg3) {
  let clips = [];
  let transcriptsSource = null;

  if (arg3 !== undefined) {
    // 3-arg call: mapTranscriptsToTimeline(clips, project.assets, transcriptsByAssetId)
    clips = Array.isArray(arg1) ? arg1 : arg1?.clips || [];
    transcriptsSource = arg3;
  } else if (Array.isArray(arg1)) {
    clips = arg1;
    transcriptsSource = arg2;
  } else if (Array.isArray(arg2)) {
    clips = arg2;
    transcriptsSource = arg1;
  } else if (arg1 && typeof arg1 === 'object') {
    if (Array.isArray(arg1.clips)) {
      clips = arg1.clips;
      transcriptsSource =
        arg2 ??
        arg1.transcriptsByAssetId ??
        arg1.transcripts ??
        arg1.transcriptMap ??
        null;
    } else if (arg1.project && Array.isArray(arg1.project.clips)) {
      clips = arg1.project.clips;
      transcriptsSource =
        arg1.transcriptsByAssetId ??
        arg1.transcripts ??
        arg1.transcriptMap ??
        arg2 ??
        null;
    }
  }

  const captions = [];
  const seenKeys = new Set();
  let counter = 1;

  for (const clip of clips) {
    const tx = resolveTranscriptEntry(transcriptsSource, clip.assetId);
    const segments = Array.isArray(tx?.segments)
      ? tx.segments
      : Array.isArray(tx?.transcript?.segments)
        ? tx.transcript.segments
        : Array.isArray(tx)
          ? tx
          : [];
    if (segments.length === 0) continue;

    const cStart = Number(clip.sourceStart ?? 0);
    const cEnd = Number(clip.sourceEnd ?? 0);
    const tStart = Number(clip.timelineStart ?? 0);

    for (const seg of segments) {
      const sStart = Number(seg.start ?? 0);
      const sEnd = Number(seg.end ?? 0);
      if (sEnd <= cStart || sStart >= cEnd) continue;

      const overlapStart = Math.max(sStart, cStart);
      const overlapEnd = Math.min(sEnd, cEnd);
      if (overlapEnd - overlapStart < 0.08) continue;

      const text = String(seg.text || '').trim();
      if (!text) continue;

      const start = Math.round((tStart + (overlapStart - cStart)) * 1000) / 1000;
      const end = Math.round((tStart + (overlapEnd - cStart)) * 1000) / 1000;
      const dedupeKey = `${start.toFixed(2)}|${end.toFixed(2)}|${text}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const mappedWords = Array.isArray(seg.words)
        ? seg.words
            .filter(
              (w) =>
                Number(w.end ?? 0) > cStart &&
                Number(w.start ?? 0) < cEnd &&
                String(w.word || '').trim().length > 0
            )
            .map((w) => ({
              word: String(w.word).trim(),
              start:
                Math.round(
                  (tStart + (Math.max(Number(w.start), cStart) - cStart)) * 1000
                ) / 1000,
              end:
                Math.round(
                  (tStart + (Math.min(Number(w.end), cEnd) - cStart)) * 1000
                ) / 1000,
            }))
        : [];

      captions.push({
        id: `cap_${Date.now().toString(36)}_${counter++}`,
        clipId: clip.id,
        assetId: clip.assetId,
        trackIndex: 0,
        start,
        end,
        text,
        words: mappedWords,
      });
    }
  }

  return captions.sort((a, b) => a.start - b.start);
}

export function getActiveCaption(captions, timelineTime) {
  if (!Array.isArray(captions) || captions.length === 0) return null;
  const t = Number(timelineTime || 0);
  return (
    captions.find(
      (cap) =>
        String(cap?.text || '').trim().length > 0 &&
        t >= Number(cap.start ?? 0) &&
        t <= Number(cap.end ?? 0)
    ) || null
  );
}

export function buildSrt(captions = []) {
  return (captions || [])
    .filter(
      (c) => String(c?.text || '').trim().length > 0 && Number(c.end) > Number(c.start)
    )
    .map(
      (c, idx) =>
        `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${String(c.text).trim()}\n`
    )
    .join('\n');
}

export const captionsToSrt = buildSrt;
export const generateSrt = buildSrt;

export function downloadSrt(arg1, arg2 = 'captions.srt') {
  const captions = Array.isArray(arg1) ? arg1 : Array.isArray(arg2) ? arg2 : [];
  const rawName = Array.isArray(arg1) ? arg2 : arg1;
  const baseName = String(rawName || 'captions').trim() || 'captions';
  const filename = baseName.toLowerCase().endsWith('.srt')
    ? baseName
    : `${baseName}.srt`;

  const srt = buildSrt(captions);
  const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const downloadSrtFile = downloadSrt;