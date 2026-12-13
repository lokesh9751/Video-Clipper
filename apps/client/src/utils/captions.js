function roundTime(value) {
  return Math.round(Math.max(0, Number(value) || 0) * 1000) / 1000;
}

function getClipSourceRange(clip, asset) {
  const start = Number(
    clip.sourceStart ??
      clip.inPoint ??
      clip.trimStart ??
      clip.startTime ??
      clip.start ??
      0
  );
  const fallbackEnd = Number(asset?.duration ?? start);
  const end = Number(
    clip.sourceEnd ??
      clip.outPoint ??
      clip.trimEnd ??
      clip.endTime ??
      clip.end ??
      fallbackEnd
  );
  return {
    sourceStart: Math.max(0, start),
    sourceEnd: Math.max(start, end),
  };
}

/**
 * Projects source-asset transcripts onto the current edited timeline sequence.
 * Trims and shifts segment timestamps to match every clip's in/out points.
 */
export function mapTranscriptsToTimeline(clips, assets, transcriptsByAssetId) {
  const captions = [];
  let timelineCursor = 0;
  let counter = 1;

  for (const clip of clips || []) {
    const asset = assets?.[clip.assetId];
    const { sourceStart, sourceEnd } = getClipSourceRange(clip, asset);
    const clipDuration = Math.max(0, sourceEnd - sourceStart);

    const transcript = transcriptsByAssetId?.[clip.assetId];
    const segments = Array.isArray(transcript?.segments)
      ? transcript.segments
      : [];

    for (const seg of segments) {
      const segStart = Number(seg.start ?? 0);
      const segEnd = Number(seg.end ?? 0);
      if (segEnd <= sourceStart || segStart >= sourceEnd) continue;

      const overlapStart = Math.max(segStart, sourceStart);
      const overlapEnd = Math.min(segEnd, sourceEnd);
      if (overlapEnd - overlapStart < 0.08) continue;

      const text = String(seg.text || '').trim();
      if (!text) continue;

      captions.push({
        id: `cap_${Date.now().toString(36)}_${counter++}`,
        clipId: clip.id,
        assetId: clip.assetId,
        start: roundTime(timelineCursor + (overlapStart - sourceStart)),
        end: roundTime(timelineCursor + (overlapEnd - sourceStart)),
        text,
      });
    }

    timelineCursor += clipDuration;
  }

  return captions.sort((a, b) => a.start - b.start);
}

export function getActiveCaption(captions, timelineTime) {
  if (!Array.isArray(captions) || captions.length === 0) return null;
  const t = Number(timelineTime) || 0;
  return (
    captions.find((cap) => t >= cap.start && t <= cap.end) || null
  );
}

export function formatSrtTimestamp(seconds) {
  const clamped = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  return (
    `${String(h).padStart(2, '0')}:` +
    `${String(m).padStart(2, '0')}:` +
    `${String(s).padStart(2, '0')},` +
    `${String(ms).padStart(3, '0')}`
  );
}

export function buildSrtContent(captions) {
  const ordered = [...(captions || [])]
    .filter((c) => String(c.text || '').trim().length > 0 && c.end > c.start)
    .sort((a, b) => a.start - b.start);

  return ordered
    .map(
      (cap, index) =>
        `${index + 1}\n` +
        `${formatSrtTimestamp(cap.start)} --> ${formatSrtTimestamp(cap.end)}\n` +
        `${String(cap.text).trim()}`
    )
    .join('\n\n');
}

export function downloadSrtFile(captions, projectTitle = 'captions') {
  const srt = buildSrtContent(captions);
  if (!srt) return;

  const safeName =
    String(projectTitle || 'captions')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'captions';

  const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeName}.srt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}