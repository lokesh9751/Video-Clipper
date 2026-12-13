export const SCHEMA_VERSION = 1;
export const MIN_CLIP_DURATION = 0.1; // seconds

export function roundTime(seconds) {
  return Math.round(seconds * 1000) / 1000;
}

export function createProjectDocument({
  id = 'project_local',
  title = 'Untitled Project',
  settings = {},
} = {}) {
  return {
    id,
    schemaVersion: SCHEMA_VERSION,
    title,
    assets: {}, // keyed by assetId so multi-source projects stay normalized
    settings: {
      aspectRatio: settings.aspectRatio || '16:9',
      resolution: settings.resolution || '1080p',
      fps: settings.fps || 30,
    },
    clips: [],
    captions: [],
    overlays: [],
    audioTracks: [],
  };
}

export function validateProjectDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object') {
    return { valid: false, errors: ['Project document must be an object.'] };
  }
  if (doc.schemaVersion !== SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion: ${doc.schemaVersion}`);
  }
  if (!Array.isArray(doc.clips)) {
    errors.push('clips must be an array.');
  } else {
    doc.clips.forEach((clip, idx) => {
      if (!clip.id || !clip.assetId) {
        errors.push(`Clip at index ${idx} is missing id or assetId.`);
      }
      if (
        !Number.isFinite(clip.sourceStart) ||
        !Number.isFinite(clip.sourceEnd) ||
        clip.sourceStart < 0 ||
        clip.sourceEnd <= clip.sourceStart
      ) {
        errors.push(`Clip ${clip.id || idx} has invalid sourceStart/sourceEnd.`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}