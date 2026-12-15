export const AUDIO_COMPRESSOR_PRESETS = [
  {
    id: 'off',
    label: 'Off',
    enabled: false,
    threshold: -24,
    ratio: 4,
    attack: 0.005,
    release: 0.12,
    knee: 12,
    makeupDb: 0,
  },
  {
    id: 'vocal',
    label: 'Vocal',
    enabled: true,
    threshold: -22,
    ratio: 4,
    attack: 0.005,
    release: 0.12,
    knee: 12,
    makeupDb: 4,
  },
  {
    id: 'podcast',
    label: 'Podcast',
    enabled: true,
    threshold: -26,
    ratio: 6,
    attack: 0.004,
    release: 0.1,
    knee: 10,
    makeupDb: 6,
  },
  {
    id: 'heavy',
    label: 'Heavy',
    enabled: true,
    threshold: -32,
    ratio: 10,
    attack: 0.003,
    release: 0.08,
    knee: 8,
    makeupDb: 9,
  },
];

export const DEFAULT_AUDIO_COMPRESSOR = { ...AUDIO_COMPRESSOR_PRESETS[0] };

export function resolveAudioCompressor(raw) {
  if (!raw || typeof raw !== 'object') return DEFAULT_AUDIO_COMPRESSOR;
  const enabled = Boolean(raw.enabled);
  return {
    id: raw.preset || raw.id || (enabled ? 'custom' : 'off'),
    preset: raw.preset || raw.id || (enabled ? 'custom' : 'off'),
    enabled,
    threshold: Math.max(-50, Math.min(0, Number(raw.threshold ?? -24))),
    ratio: Math.max(1, Math.min(20, Number(raw.ratio ?? 4))),
    attack: Math.max(0.001, Math.min(0.1, Number(raw.attack ?? 0.005))),
    release: Math.max(0.02, Math.min(0.5, Number(raw.release ?? 0.12))),
    knee: Math.max(0, Math.min(30, Number(raw.knee ?? 12))),
    makeupDb: Math.max(0, Math.min(18, Number(raw.makeupDb ?? 0))),
  };
}

export function getCompressorPreset(presetId) {
  const found =
    AUDIO_COMPRESSOR_PRESETS.find((p) => p.id === presetId) ||
    AUDIO_COMPRESSOR_PRESETS[0];
  return {
    enabled: found.enabled,
    preset: found.id,
    threshold: found.threshold,
    ratio: found.ratio,
    attack: found.attack,
    release: found.release,
    knee: found.knee,
    makeupDb: found.makeupDb,
  };
}