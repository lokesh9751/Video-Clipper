import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjectDocument,
  validateProjectDocument,
  addClipFromAsset,
  trimClip,
  splitClipAtTimelineTime,
  reorderClip,
  deleteClip,
  getTotalTimelineDuration,
  findClipAtTimelineTime,
  createHistoryState,
  pushHistory,
  undoHistory,
  redoHistory,
} from '../src/index.js';

const sampleAsset = {
  assetId: 'asset_001',
  name: 'podcast.mp4',
  duration: 60,
  width: 1920,
  height: 1080,
  fps: 30,
};

test('add, split, trim, reorder, and delete maintain valid sequential timeline', () => {
  let doc = createProjectDocument({ id: 'p1', title: 'Test Edit' });
  doc = addClipFromAsset(doc, sampleAsset, { sourceStart: 10, sourceEnd: 40 });
  assert.equal(doc.clips.length, 1);
  assert.equal(getTotalTimelineDuration(doc.clips), 30);

  // Split at 10s on timeline -> 10..20 and 20..40
  const splitRes = splitClipAtTimelineTime(doc, 10);
  doc = splitRes.project;
  assert.equal(doc.clips.length, 2);
  assert.equal(doc.clips[0].sourceEnd, 20);
  assert.equal(doc.clips[1].sourceStart, 20);
  assert.equal(doc.clips[1].timelineStart, 10);

  // Trim second clip in-point from 20 -> 25 (duration becomes 15s)
  doc = trimClip(doc, doc.clips[1].id, { sourceStart: 25 });
  assert.equal(getTotalTimelineDuration(doc.clips), 25);

  // Reorder second clip before first
  const secondId = doc.clips[1].id;
  doc = reorderClip(doc, secondId, 0);
  assert.equal(doc.clips[0].id, secondId);
  assert.equal(doc.clips[0].timelineStart, 0);
  assert.equal(doc.clips[1].timelineStart, 15);

  // Lookup time 17s -> 2s into second clip (sourceStart 10 -> sourceTime 12)
  const hit = findClipAtTimelineTime(doc.clips, 17);
  assert.equal(hit.sourceTime, 12);

  // Delete first clip -> remaining clip snaps back to timelineStart 0
  doc = deleteClip(doc, secondId);
  assert.equal(doc.clips.length, 1);
  assert.equal(doc.clips[0].timelineStart, 0);

  assert.equal(validateProjectDocument(doc).valid, true);
});

test('undo and redo restore project snapshots cleanly', () => {
  const initial = createProjectDocument();
  let hist = createHistoryState(initial);

  const afterAdd = addClipFromAsset(hist.present, sampleAsset);
  hist = pushHistory(hist, afterAdd);
  assert.equal(hist.present.clips.length, 1);

  hist = undoHistory(hist);
  assert.equal(hist.present.clips.length, 0);

  hist = redoHistory(hist);
  assert.equal(hist.present.clips.length, 1);
});