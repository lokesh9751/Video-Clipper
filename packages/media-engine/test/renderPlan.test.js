import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFfmpegExportPlan, resolveExportSettings } from '../src/index.js';

test('resolves 9:16 1080p settings accurately', () => {
  const s = resolveExportSettings({
    aspectRatio: '9:16',
    resolution: '1080p',
    fps: 60,
    quality: 'high',
  });
  assert.equal(s.width, 1080);
  assert.equal(s.height, 1920);
  assert.equal(s.fps, 60);
  assert.equal(s.crf, '18');
});

test('builds deterministic concat filter_complex for multi-clip sequence', () => {
  const project = {
    schemaVersion: 1,
    assets: {
      a1: { assetId: 'a1', name: 'clip.mp4', filename: 'a1.mp4', hasAudio: true },
    },
    settings: { aspectRatio: '9:16', resolution: '720p', fps: 30 },
    clips: [
      { id: 'c1', assetId: 'a1', sourceStart: 5, sourceEnd: 12 },
      { id: 'c2', assetId: 'a1', sourceStart: 20, sourceEnd: 25 },
    ],
  };

  const plan = buildFfmpegExportPlan({
    project,
    exportSettings: { quality: 'draft' },
    outputPath: '/tmp/out.mp4',
    resolveAssetPath: (a) => `/uploads/${a.filename}`,
  });

  assert.equal(plan.totalDuration, 12);
  assert.equal(plan.hasAudio, true);
  assert.ok(plan.args.includes('-filter_complex'));
  assert.ok(plan.args.some((arg) => arg.includes('concat=n=2:v=1:a=1[vout][aout]')));
  assert.equal(plan.args[plan.args.length - 1], '/tmp/out.mp4');
});