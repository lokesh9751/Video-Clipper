import { MIN_CLIP_DURATION, roundTime } from './projectSchema.js';

let clipCounter = 1;

function nextClipId() {
  const id = `clip_${String(clipCounter).padStart(3, '0')}_${Date.now().toString(36).slice(-4)}`;
  clipCounter += 1;
  return id;
}

export function getClipDuration(clip) {
  if (!clip) return 0;
  return roundTime(Math.max(0, clip.sourceEnd - clip.sourceStart));
}

export function recalculateTimelineStarts(clips) {
  let cursor = 0;
  return clips.map((clip) => {
    const updated = {
      ...clip,
      timelineStart: roundTime(cursor),
    };
    cursor += getClipDuration(updated);
    return updated;
  });
}

export function getTotalTimelineDuration(clips) {
  return roundTime(clips.reduce((sum, c) => sum + getClipDuration(c), 0));
}

export function findClipAtTimelineTime(clips, timelineTime) {
  if (!clips.length) return null;
  const clamped = Math.max(0, timelineTime);

  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i];
    const start = clip.timelineStart;
    const end = roundTime(start + getClipDuration(clip));
    const isLast = i === clips.length - 1;

    if (clamped >= start && (clamped < end || (isLast && clamped <= end))) {
      const localOffset = roundTime(clamped - start);
      return {
        clip,
        index: i,
        localOffset,
        sourceTime: roundTime(clip.sourceStart + localOffset),
      };
    }
  }
  return null;
}

export function registerAsset(project, asset) {
  return {
    ...project,
    assets: {
      ...project.assets,
      [asset.assetId]: asset,
    },
  };
}

export function addClipFromAsset(
  project,
  asset,
  { sourceStart = 0, sourceEnd, title, origin = 'manual' } = {}
) {
  const maxDuration = Number(asset.duration) || 0;
  const start = roundTime(Math.max(0, Math.min(sourceStart, maxDuration)));
  const end = roundTime(
    Math.max(start, Math.min(sourceEnd ?? maxDuration, maxDuration))
  );

  if (end - start < MIN_CLIP_DURATION) {
    return project;
  }

  const withAsset = registerAsset(project, asset);
  const newClip = {
    id: nextClipId(),
    assetId: asset.assetId,
    sourceStart: start,
    sourceEnd: end,
    timelineStart: 0,
    title: title || asset.name.replace(/\.[^.]+$/, ''),
    origin,
  };

  return {
    ...withAsset,
    clips: recalculateTimelineStarts([...withAsset.clips, newClip]),
  };
}

export function trimClip(project, clipId, { sourceStart, sourceEnd }) {
  const target = project.clips.find((c) => c.id === clipId);
  if (!target) return project;

  const asset = project.assets[target.assetId];
  const maxDuration = asset?.duration ?? Infinity;

  let nextStart =
    sourceStart !== undefined ? roundTime(sourceStart) : target.sourceStart;
  let nextEnd =
    sourceEnd !== undefined ? roundTime(sourceEnd) : target.sourceEnd;

  nextStart = Math.max(0, Math.min(nextStart, maxDuration - MIN_CLIP_DURATION));
  nextEnd = Math.max(
    nextStart + MIN_CLIP_DURATION,
    Math.min(nextEnd, maxDuration)
  );

  if (nextStart === target.sourceStart && nextEnd === target.sourceEnd) {
    return project;
  }

  const nextClips = project.clips.map((c) =>
    c.id === clipId ? { ...c, sourceStart: nextStart, sourceEnd: nextEnd } : c
  );

  return {
    ...project,
    clips: recalculateTimelineStarts(nextClips),
  };
}

export function splitClipAtTimelineTime(project, timelineTime) {
  const hit = findClipAtTimelineTime(project.clips, timelineTime);
  if (!hit) return { project, createdClipId: null };

  const { clip, index, sourceTime } = hit;
  const leftDuration = roundTime(sourceTime - clip.sourceStart);
  const rightDuration = roundTime(clip.sourceEnd - sourceTime);

  if (leftDuration < MIN_CLIP_DURATION || rightDuration < MIN_CLIP_DURATION) {
    return { project, createdClipId: null };
  }

  const leftClip = {
    ...clip,
    sourceEnd: sourceTime,
  };

  const rightClip = {
    ...clip,
    id: nextClipId(),
    sourceStart: sourceTime,
    sourceEnd: clip.sourceEnd,
  };

  const nextClips = [
    ...project.clips.slice(0, index),
    leftClip,
    rightClip,
    ...project.clips.slice(index + 1),
  ];

  return {
    project: {
      ...project,
      clips: recalculateTimelineStarts(nextClips),
    },
    createdClipId: rightClip.id,
  };
}

export function reorderClip(project, clipId, toIndex) {
  const fromIndex = project.clips.findIndex((c) => c.id === clipId);
  if (fromIndex === -1) return project;

  const clampedTo = Math.max(0, Math.min(toIndex, project.clips.length - 1));
  if (fromIndex === clampedTo) return project;

  const nextClips = [...project.clips];
  const [moved] = nextClips.splice(fromIndex, 1);
  nextClips.splice(clampedTo, 0, moved);

  return {
    ...project,
    clips: recalculateTimelineStarts(nextClips),
  };
}

export function deleteClip(project, clipId) {
  const nextClips = project.clips.filter((c) => c.id !== clipId);
  if (nextClips.length === project.clips.length) return project;

  return {
    ...project,
    clips: recalculateTimelineStarts(nextClips),
  };
}

export function updateClipTitle(project, clipId, title) {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, title } : c)),
  };
}