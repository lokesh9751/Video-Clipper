import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Check,
  Crop,
  Download,
  Film,
  Keyboard,
  Loader2,
  Redo2,
  Save,
  ScanFace,
  Sparkles,
  Type,
  Undo2,
} from 'lucide-react';
import {
  addClipFromAsset,
  canRedo,
  canUndo,
  createHistoryState,
  createProjectDocument,
  getClipDuration,
  pushHistory,
  redoHistory,
  registerAsset,
  trimClip,
  undoHistory,
  updateClipTitle,
} from '@clipper/editor-core';
import { Button } from '@/components/common/Button';
import { Panel } from '@/components/common/Panel';
import { ShortcutsModal } from '@/components/common/ShortcutsModal';
import { MediaBin } from '@/components/media/MediaBin';
import { AiFeaturesModal } from '@/components/ai/AiFeaturesModal';
import { CropModal } from '@/components/crop/CropModal';
import {
  DEFAULT_FACECAM_CONFIG,
  FacecamModal,
  buildFacecamLayoutRects,
} from '@/components/facecam/FacecamModal';
import { ClipReviewModal } from '@/components/ai/ClipReviewModal';
import { TextOverlayPanel } from '@/components/text/TextOverlayPanel';
import { AudioPanel } from '@/components/audio/AudioPanel';
import { VideoPreview } from '@/components/video-player/VideoPreview';
import { Timeline } from '@/components/timeline/Timeline';
import { ExportModal } from '@/components/export/ExportModal';
import {
  ALLOWED_EXTENSIONS,
  deleteAssetFile,
  extractFacecamAsset,
  fetchAssets,
  isAudioOnlyAsset,
} from '@/services/assetsApi';
import {
  createProject,
  getProject,
  saveProject,
} from '@/services/projectsApi';
import {
  resolveCaptionSyncSettings,
  splitCaptionPatchBySync,
} from '@/utils/captionStyles';

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

const AUDIO_ACCEPT = '.mp3,.wav,.m4a,.aac,.ogg,.flac,.webm,audio/*';

const RAIL_ITEMS = [
  { id: 'media', label: 'Media', icon: Film },
  { id: 'ai', label: 'AI Studio', icon: Sparkles },
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'facecam', label: 'Facecam', icon: ScanFace },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'audio', label: 'Audio', icon: AudioLines },
];

const r3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;

async function uploadTrackFile(file, projectId, kind = 'video') {
  const attempts =
    kind === 'audio'
      ? [
          { url: `${API_BASE_URL}/assets/upload-audio`, field: 'audio' },
          { url: `${API_BASE_URL}/assets/upload-audio`, field: 'file' },
          { url: `${API_BASE_URL}/assets/upload`, field: 'file' },
          { url: `${API_BASE_URL}/assets/upload`, field: 'video' },
          { url: `${API_BASE_URL}/assets`, field: 'file' },
        ]
      : [
          { url: `${API_BASE_URL}/assets/upload`, field: 'file' },
          { url: `${API_BASE_URL}/assets/upload`, field: 'video' },
          { url: `${API_BASE_URL}/assets`, field: 'file' },
          { url: `${API_BASE_URL}/assets`, field: 'video' },
        ];

  let lastError = 'Failed to upload file.';
  for (const att of attempts) {
    const fd = new FormData();
    fd.append(att.field, file);
    if (projectId) fd.append('projectId', projectId);

    const res = await fetch(att.url, { method: 'POST', body: fd });
    const data = await res.json().catch(() => null);
    if (res.ok && data) {
      return data.asset || data;
    }
    lastError = data?.error || `Upload failed (${res.status})`;
    if (
      res.status !== 400 &&
      res.status !== 404 &&
      res.status !== 405 &&
      res.status !== 500
    ) {
      break;
    }
  }
  throw new Error(lastError);
}

function isAssetReferencedOnTimeline(doc, assetId) {
  if (!assetId) return false;
  const inClips = (doc.clips || []).some((c) => c.assetId === assetId);
  if (inClips) return true;
  return (doc.audioClips || []).some((a) => a.assetId === assetId);
}

function pruneUnusedHiddenAssets(doc) {
  const assets = doc.assets || {};
  let changed = false;
  const nextAssets = { ...assets };
  for (const [id, asset] of Object.entries(assets)) {
    if (asset?.hiddenInBin && !isAssetReferencedOnTimeline(doc, id)) {
      delete nextAssets[id];
      changed = true;
    }
  }
  return changed ? { ...doc, assets: nextAssets } : doc;
}

function createAudioFromClip(clip, assetsMap) {
  const asset = assetsMap?.[clip.assetId];
  if (asset?.hasAudio === false) return null;
  return {
    id: `aud_${clip.id}`,
    linkedClipId: clip.id,
    assetId: clip.assetId,
    title: clip.title || asset?.name || 'Audio',
    sourceStart: Number(clip.sourceStart ?? 0),
    sourceEnd: Number(clip.sourceEnd ?? asset?.duration ?? 0),
    timelineStart: Number(clip.timelineStart ?? 0),
    trackIndex: Number(clip.audioTrackIndex ?? clip.trackIndex) || 0,
    volume: clip.volume != null ? Number(clip.volume) : 1,
    muted: Boolean(clip.muted),
    speed: 1,
    preservePitch: true,
    fadeIn: 0,
    fadeOut: 0,
  };
}

function hydrateAudioClips(doc) {
  if (Array.isArray(doc.audioClips)) return doc.audioClips;
  return (doc.clips || [])
    .map((clip) => createAudioFromClip(clip, doc.assets))
    .filter(Boolean);
}

function getMaxTimelineDuration(clips = [], audioClips = []) {
  const maxV = clips.reduce(
    (m, c) => Math.max(m, (Number(c.timelineStart) || 0) + getClipDuration(c)),
    0
  );
  const maxA = audioClips.reduce((m, a) => {
    const srcDur = Math.max(
      0,
      (Number(a.sourceEnd) || 0) - (Number(a.sourceStart) || 0)
    );
    const speed = Math.max(0.25, Math.min(3, Number(a.speed) || 1));
    return Math.max(m, (Number(a.timelineStart) || 0) + srcDur / speed);
  }, 0);
  return Math.max(maxV, maxA);
}

function buildContiguousSceneSegments(scenes, spanStart, spanEnd, fallbackBox) {
  const startB = r3(Math.max(0, Number(spanStart) || 0));
  const endB = r3(Math.max(startB + 0.1, Number(spanEnd) || startB + 0.1));

  const clipped = (scenes || [])
    .map((sc) => {
      const s = r3(Math.max(startB, Number(sc.start ?? startB)));
      const e = r3(Math.min(endB, Number(sc.end ?? endB)));
      if (e - s < 0.08) return null;
      const enabled = sc.enabled !== false;
      const box = sc.facecamBox || (sc.hasFacecam ? fallbackBox : null);
      const needsFacecam = Boolean(sc.hasFacecam && enabled && box);
      return {
        start: s,
        end: e,
        layoutType:
          sc.layoutType || (needsFacecam ? 'overlay_facecam' : 'no_face'),
        needsFacecam,
        facecamBox: needsFacecam ? box : null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);

  if (clipped.length === 0) {
    return [
      {
        start: startB,
        end: endB,
        layoutType: 'no_face',
        needsFacecam: false,
        facecamBox: null,
      },
    ];
  }

  const filled = [];
  let cursor = startB;

  for (const seg of clipped) {
    const segStart = Math.max(cursor, seg.start);
    if (segStart - cursor >= 0.08) {
      filled.push({
        start: r3(cursor),
        end: r3(segStart),
        layoutType: 'no_face',
        needsFacecam: false,
        facecamBox: null,
      });
    } else if (filled.length > 0 && segStart > cursor) {
      filled[filled.length - 1].end = r3(segStart);
    }

    if (seg.end > segStart + 0.08) {
      filled.push({
        ...seg,
        start: r3(segStart),
        end: r3(seg.end),
      });
      cursor = seg.end;
    }
  }

  if (endB - cursor >= 0.08) {
    filled.push({
      start: r3(cursor),
      end: endB,
      layoutType: 'no_face',
      needsFacecam: false,
      facecamBox: null,
    });
  } else if (filled.length > 0 && endB > cursor) {
    filled[filled.length - 1].end = endB;
  }

  const compact = [];
  for (const seg of filled) {
    const prev = compact[compact.length - 1];
    if (prev && !prev.needsFacecam && !seg.needsFacecam) {
      prev.end = seg.end;
    } else {
      compact.push({ ...seg });
    }
  }

  return compact;
}

function restoreV1ForRemovedGroup(clips, groupId) {
  if (!groupId) return clips;

  const groupV1 = clips
    .filter((c) => c.role !== 'facecam' && c.facecamGroupId === groupId)
    .sort(
      (a, b) => (Number(a.timelineStart) || 0) - (Number(b.timelineStart) || 0)
    );

  if (groupV1.length === 0) return clips;

  const first = groupV1[0];
  let canMerge = groupV1.length > 1;
  for (let i = 1; i < groupV1.length && canMerge; i++) {
    const prev = groupV1[i - 1];
    const cur = groupV1[i];
    const prevEnd = (Number(prev.timelineStart) || 0) + getClipDuration(prev);
    const sameAsset = cur.assetId === first.assetId;
    const sameTrack =
      (Number(cur.trackIndex) || 0) === (Number(first.trackIndex) || 0);
    const contiguousTimeline =
      Math.abs((Number(cur.timelineStart) || 0) - prevEnd) < 0.08;
    const contiguousSource =
      Math.abs((Number(cur.sourceStart) || 0) - (Number(prev.sourceEnd) || 0)) <
      0.08;
    if (!sameAsset || !sameTrack || !contiguousTimeline || !contiguousSource) {
      canMerge = false;
    }
  }

  if (!canMerge) {
    return clips.map((c) => {
      if (c.role === 'facecam' || c.facecamGroupId !== groupId) return c;
      const {
        layerRect: _lr,
        facecamGroupId: _fg,
        hasFacecamSegment: _hfs,
        sceneLayoutType: _slt,
        ...rest
      } = c;
      return rest;
    });
  }

  const last = groupV1[groupV1.length - 1];
  const {
    layerRect: _lr,
    facecamGroupId: _fg,
    hasFacecamSegment: _hfs,
    sceneLayoutType: _slt,
    ...cleanFirst
  } = first;
  const mergedV1 = {
    ...cleanFirst,
    sourceStart: Number(first.sourceStart) || 0,
    sourceEnd: Number(last.sourceEnd) || 0,
  };

  let inserted = false;
  const out = [];
  for (const c of clips) {
    if (c.role !== 'facecam' && c.facecamGroupId === groupId) {
      if (!inserted) {
        out.push(mergedV1);
        inserted = true;
      }
    } else {
      out.push(c);
    }
  }
  return out;
}

function splitVideoClipInPlace(doc, clipId, splitTime) {
  const idx = (doc.clips || []).findIndex((c) => c.id === clipId);
  if (idx < 0) return { project: doc, createdId: null };

  const clip = doc.clips[idx];
  const tStart = Number(clip.timelineStart) || 0;
  const dur = getClipDuration(clip);
  const tEnd = tStart + dur;
  const t = Number(splitTime);
  if (t <= tStart + 0.15 || t >= tEnd - 0.15) {
    return { project: doc, createdId: null };
  }

  const offset = t - tStart;
  const splitSrc = r3((Number(clip.sourceStart) || 0) + offset);
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const rightClipId = `clip_${suffix}`;

  const leftClip = { ...clip, sourceEnd: splitSrc };
  const rightClip = {
    ...clip,
    id: rightClipId,
    sourceStart: splitSrc,
    timelineStart: r3(t),
  };

  const nextClips = [...doc.clips];
  nextClips.splice(idx, 1, leftClip, rightClip);

  let nextAudio = Array.isArray(doc.audioClips) ? [...doc.audioClips] : [];
  const linkedIdx = nextAudio.findIndex((a) => a.linkedClipId === clipId);
  if (linkedIdx >= 0) {
    const ac = nextAudio[linkedIdx];
    const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
    const aStart = Number(ac.timelineStart) || 0;
    const aDur =
      Math.max(0, (Number(ac.sourceEnd) || 0) - (Number(ac.sourceStart) || 0)) /
      speed;
    const aEnd = aStart + aDur;
    if (t > aStart + 0.15 && t < aEnd - 0.15) {
      const aSplitSrc = r3((Number(ac.sourceStart) || 0) + (t - aStart) * speed);
      const leftAudio = {
        ...ac,
        linkedClipId: clip.id,
        sourceEnd: aSplitSrc,
      };
      const rightAudio = {
        ...ac,
        id: `aud_${suffix}`,
        linkedClipId: rightClipId,
        sourceStart: aSplitSrc,
        timelineStart: r3(t),
      };
      nextAudio.splice(linkedIdx, 1, leftAudio, rightAudio);
    }
  }

  return {
    project: { ...doc, clips: nextClips, audioClips: nextAudio },
    createdId: rightClipId,
  };
}

function splitAudioClipInPlace(doc, audioClipId, splitTime) {
  const list = Array.isArray(doc.audioClips) ? doc.audioClips : [];
  const idx = list.findIndex((a) => a.id === audioClipId);
  if (idx < 0) return { project: doc, createdId: null };

  const ac = list[idx];
  const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
  const tStart = Number(ac.timelineStart) || 0;
  const dur =
    Math.max(0, (Number(ac.sourceEnd) || 0) - (Number(ac.sourceStart) || 0)) /
    speed;
  const tEnd = tStart + dur;
  const t = Number(splitTime);
  if (t <= tStart + 0.15 || t >= tEnd - 0.15) {
    return { project: doc, createdId: null };
  }

  const splitSrc = r3((Number(ac.sourceStart) || 0) + (t - tStart) * speed);
  const rightId = `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const leftAudio = { ...ac, linkedClipId: null, sourceEnd: splitSrc };
  const rightAudio = {
    ...ac,
    id: rightId,
    linkedClipId: null,
    sourceStart: splitSrc,
    timelineStart: r3(t),
  };

  const nextAudio = [...list];
  nextAudio.splice(idx, 1, leftAudio, rightAudio);

  return {
    project: { ...doc, audioClips: nextAudio },
    createdId: rightId,
  };
}

function trimVideoClipWithLinkedAudio(doc, clipId, range) {
  const target = (doc.clips || []).find((c) => c.id === clipId);
  if (!target) return doc;

  const asset = doc.assets?.[target.assetId];
  const maxDur = Number(asset?.duration || target.sourceEnd || 60);
  const nextStart = r3(
    Math.max(
      0,
      Math.min(maxDur - 0.1, Number(range.sourceStart ?? target.sourceStart))
    )
  );
  const nextEnd = r3(
    Math.max(
      nextStart + 0.1,
      Math.min(maxDur, Number(range.sourceEnd ?? target.sourceEnd))
    )
  );
  const deltaStart = nextStart - (Number(target.sourceStart) || 0);
  const nextTimelineStart = r3(
    Math.max(0, (Number(target.timelineStart) || 0) + deltaStart)
  );

  const nextClips = (doc.clips || []).map((c) =>
    c.id === clipId
      ? {
          ...c,
          sourceStart: nextStart,
          sourceEnd: nextEnd,
          timelineStart: nextTimelineStart,
        }
      : c
  );

  const nextAudio = (doc.audioClips || []).map((ac) =>
    ac.linkedClipId === clipId
      ? {
          ...ac,
          sourceStart: nextStart,
          sourceEnd: nextEnd,
          timelineStart: nextTimelineStart,
        }
      : ac
  );

  return { ...doc, clips: nextClips, audioClips: nextAudio };
}

function splitOverlayInPlace(doc, overlayId, splitTime) {
  const list = Array.isArray(doc.textOverlays) ? doc.textOverlays : [];
  const idx = list.findIndex((o) => o.id === overlayId);
  if (idx < 0) return { project: doc, createdId: null };

  const ov = list[idx];
  const start = Number(ov.start) || 0;
  const end = Number(ov.end) || 0;
  const t = Number(splitTime);
  if (t <= start + 0.15 || t >= end - 0.15) {
    return { project: doc, createdId: null };
  }

  const rightId = `txt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const leftOv = { ...ov, end: r3(t) };
  const rightOv = { ...ov, id: rightId, start: r3(t) };

  const nextList = [...list];
  nextList.splice(idx, 1, leftOv, rightOv);

  return {
    project: { ...doc, textOverlays: nextList },
    createdId: rightId,
  };
}

function splitCaptionInPlace(doc, captionId, splitTime) {
  const list = Array.isArray(doc.captions) ? doc.captions : [];
  const idx = list.findIndex((c) => c.id === captionId);
  if (idx < 0) return { project: doc, createdId: null };

  const cap = list[idx];
  const start = Number(cap.start) || 0;
  const end = Number(cap.end) || 0;
  const t = Number(splitTime);
  if (t <= start + 0.15 || t >= end - 0.15) {
    return { project: doc, createdId: null };
  }

  let leftText = cap.text;
  let rightText = cap.text;
  let leftWords = [];
  let rightWords = [];

  if (Array.isArray(cap.words) && cap.words.length >= 2) {
    const lW = cap.words.filter((w) => Number(w.start) < t);
    const rW = cap.words.filter((w) => Number(w.start) >= t);
    if (lW.length > 0 && rW.length > 0) {
      leftWords = lW;
      rightWords = rW;
      leftText = lW.map((w) => w.word).join(' ');
      rightText = rW.map((w) => w.word).join(' ');
    }
  } else {
    const tokens = String(cap.text || '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      const ratio = (t - start) / Math.max(0.01, end - start);
      const cut = Math.max(
        1,
        Math.min(tokens.length - 1, Math.round(tokens.length * ratio))
      );
      leftText = tokens.slice(0, cut).join(' ');
      rightText = tokens.slice(cut).join(' ');
    }
  }

  const rightId = `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const leftCap = { ...cap, end: r3(t), text: leftText, words: leftWords };
  const rightCap = {
    ...cap,
    id: rightId,
    start: r3(t),
    text: rightText,
    words: rightWords,
  };

  const nextList = [...list];
  nextList.splice(idx, 1, leftCap, rightCap);

  return {
    project: {
      ...doc,
      captions: nextList.sort((a, b) => a.start - b.start),
    },
    createdId: rightId,
  };
}

function trimSideVideoClipInPlace(doc, clipId, splitTime, side) {
  const idx = (doc.clips || []).findIndex((c) => c.id === clipId);
  if (idx < 0) return { project: doc, changed: false };

  const clip = doc.clips[idx];
  const tStart = Number(clip.timelineStart) || 0;
  const dur = getClipDuration(clip);
  const tEnd = tStart + dur;
  const t = Number(splitTime);
  if (t <= tStart + 0.15 || t >= tEnd - 0.15) {
    return { project: doc, changed: false };
  }

  const splitSrc = r3((Number(clip.sourceStart) || 0) + (t - tStart));
  const updatedClip =
    side === 'left'
      ? { ...clip, sourceStart: splitSrc, timelineStart: r3(t) }
      : { ...clip, sourceEnd: splitSrc };

  const nextClips = [...doc.clips];
  nextClips[idx] = updatedClip;

  let nextAudio = Array.isArray(doc.audioClips) ? [...doc.audioClips] : [];
  const linkedIdx = nextAudio.findIndex((a) => a.linkedClipId === clipId);
  if (linkedIdx >= 0) {
    const ac = nextAudio[linkedIdx];
    const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
    const aStart = Number(ac.timelineStart) || 0;
    const aDur =
      Math.max(0, (Number(ac.sourceEnd) || 0) - (Number(ac.sourceStart) || 0)) /
      speed;
    const aEnd = aStart + aDur;
    if (t > aStart + 0.15 && t < aEnd - 0.15) {
      const aSplitSrc = r3((Number(ac.sourceStart) || 0) + (t - aStart) * speed);
      nextAudio[linkedIdx] =
        side === 'left'
          ? { ...ac, sourceStart: aSplitSrc, timelineStart: r3(t) }
          : { ...ac, sourceEnd: aSplitSrc };
    }
  }

  return {
    project: { ...doc, clips: nextClips, audioClips: nextAudio },
    changed: true,
  };
}

function trimSideAudioClipInPlace(doc, audioClipId, splitTime, side) {
  const list = Array.isArray(doc.audioClips) ? doc.audioClips : [];
  const idx = list.findIndex((a) => a.id === audioClipId);
  if (idx < 0) return { project: doc, changed: false };

  const ac = list[idx];
  const speed = Math.max(0.25, Math.min(3, Number(ac.speed) || 1));
  const tStart = Number(ac.timelineStart) || 0;
  const dur =
    Math.max(0, (Number(ac.sourceEnd) || 0) - (Number(ac.sourceStart) || 0)) /
    speed;
  const tEnd = tStart + dur;
  const t = Number(splitTime);
  if (t <= tStart + 0.15 || t >= tEnd - 0.15) {
    return { project: doc, changed: false };
  }

  const splitSrc = r3((Number(ac.sourceStart) || 0) + (t - tStart) * speed);
  const nextAudio = [...list];
  nextAudio[idx] =
    side === 'left'
      ? {
          ...ac,
          linkedClipId: null,
          sourceStart: splitSrc,
          timelineStart: r3(t),
        }
      : { ...ac, linkedClipId: null, sourceEnd: splitSrc };

  return { project: { ...doc, audioClips: nextAudio }, changed: true };
}

function trimSideOverlayInPlace(doc, overlayId, splitTime, side) {
  const list = Array.isArray(doc.textOverlays) ? doc.textOverlays : [];
  const idx = list.findIndex((o) => o.id === overlayId);
  if (idx < 0) return { project: doc, changed: false };

  const ov = list[idx];
  const start = Number(ov.start) || 0;
  const end = Number(ov.end) || 0;
  const t = Number(splitTime);
  if (t <= start + 0.15 || t >= end - 0.15) {
    return { project: doc, changed: false };
  }

  const nextList = [...list];
  nextList[idx] =
    side === 'left' ? { ...ov, start: r3(t) } : { ...ov, end: r3(t) };

  return { project: { ...doc, textOverlays: nextList }, changed: true };
}

function trimSideCaptionInPlace(doc, captionId, splitTime, side) {
  const list = Array.isArray(doc.captions) ? doc.captions : [];
  const idx = list.findIndex((c) => c.id === captionId);
  if (idx < 0) return { project: doc, changed: false };

  const cap = list[idx];
  const start = Number(cap.start) || 0;
  const end = Number(cap.end) || 0;
  const t = Number(splitTime);
  if (t <= start + 0.15 || t >= end - 0.15) {
    return { project: doc, changed: false };
  }

  let nextText = cap.text;
  let nextWords = Array.isArray(cap.words) ? cap.words : [];

  if (nextWords.length >= 2) {
    const kept =
      side === 'left'
        ? nextWords.filter((w) => Number(w.end) > t)
        : nextWords.filter((w) => Number(w.start) < t);
    if (kept.length > 0) {
      nextWords = kept;
      nextText = kept.map((w) => w.word).join(' ');
    }
  } else {
    const tokens = String(cap.text || '').trim().split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      const ratio = (t - start) / Math.max(0.01, end - start);
      const cut = Math.max(
        1,
        Math.min(tokens.length - 1, Math.round(tokens.length * ratio))
      );
      nextText =
        side === 'left'
          ? tokens.slice(cut).join(' ')
          : tokens.slice(0, cut).join(' ');
    }
  }

  const nextList = [...list];
  nextList[idx] =
    side === 'left'
      ? { ...cap, start: r3(t), text: nextText, words: nextWords }
      : { ...cap, end: r3(t), text: nextText, words: nextWords };

  return {
    project: {
      ...doc,
      captions: nextList.sort((a, b) => a.start - b.start),
    },
    changed: true,
  };
}

export default function EditorPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [history, setHistory] = useState(() =>
    createHistoryState({
      ...createProjectDocument({
        id: projectId || 'local-draft',
        title: 'Untitled Project',
      }),
      audioClips: [],
      textOverlays: [],
    })
  );
  const project = history.present;
  const projectRef = useRef(project);
  projectRef.current = project;

  const [isLoadingProject, setIsLoadingProject] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [isUploadingTrackFile, setIsUploadingTrackFile] = useState(false);
  const lastSavedJsonRef = useRef('');

  const trackVideoInputRef = useRef(null);
  const trackAudioInputRef = useRef(null);
  const pendingTrackTargetRef = useRef({ section: 'V', laneIdx: 0 });

  const [trimDraftProject, setTrimDraftProject] = useState(null);
  const activeProject = trimDraftProject || project;
  const trimDraftRef = useRef(null);

  const initialPanelState = location.state?.initialPanel;
  const [activePanel, setActivePanel] = useState(() =>
    initialPanelState === 'captions' || initialPanelState === 'ai'
      ? 'media'
      : initialPanelState || 'media'
  );
  const [aiSubTab, setAiSubTab] = useState(() =>
    initialPanelState === 'captions' ? 'captions' : 'clips'
  );
  const [activeTool, setActiveTool] = useState('select');
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [zoom, setZoom] = useState(100);

  const [activeAssetId, setActiveAssetId] = useState(null);
  const [selectedClipId, setSelectedClipId] = useState(null);
  const [selectedAudioClipId, setSelectedAudioClipId] = useState(null);
  const [selectedCaptionId, setSelectedCaptionId] = useState(null);
  const [selectedOverlayId, setSelectedOverlayId] = useState(null);
  const [showCaptions, setShowCaptions] = useState(true);
  const [isPreviewMuted, setIsPreviewMuted] = useState(false);
  const [timelineTime, setTimelineTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isCropModalOpen, setIsCropModalOpen] = useState(false);
  const [isFacecamModalOpen, setIsFacecamModalOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(
    () => initialPanelState === 'captions' || initialPanelState === 'ai'
  );
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);

  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewSegments, setReviewSegments] = useState([]);

  const aspectRatio = activeProject.settings?.aspectRatio || '16:9';
  const captionStyle =
    activeProject.settings?.captionTheme?.templateId ||
    activeProject.settings?.captionStyle ||
    'box';
  const captionSync = resolveCaptionSyncSettings(activeProject.settings);

  const clearSelections = useCallback(() => {
    setSelectedClipId(null);
    setSelectedAudioClipId(null);
    setSelectedCaptionId(null);
    setSelectedOverlayId(null);
  }, []);

  const selectOnlyClip = useCallback((id) => {
    setSelectedClipId(id);
    setSelectedAudioClipId(null);
    setSelectedCaptionId(null);
    setSelectedOverlayId(null);
  }, []);

  const selectOnlyAudio = useCallback((id) => {
    setSelectedAudioClipId(id);
    setSelectedClipId(null);
    setSelectedCaptionId(null);
    setSelectedOverlayId(null);
  }, []);

  const selectOnlyCaption = useCallback((id) => {
    setSelectedCaptionId(id);
    setSelectedClipId(null);
    setSelectedAudioClipId(null);
    setSelectedOverlayId(null);
  }, []);

  const selectOnlyOverlay = useCallback((id) => {
    setSelectedOverlayId(id);
    setSelectedClipId(null);
    setSelectedAudioClipId(null);
    setSelectedCaptionId(null);
  }, []);

  const isDirty =
    !isLoadingProject &&
    Boolean(lastSavedJsonRef.current) &&
    JSON.stringify(project) !== lastSavedJsonRef.current;

  useEffect(() => {
    if (!isDirty) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      setIsLoadingProject(true);
      setLoadError(null);

      try {
        if (!projectId || projectId === 'local-draft') {
          const created = await createProject({ title: 'Untitled Project' });
          if (active) {
            navigate(`/editor/${created.id}`, { replace: true });
          }
          return;
        }

        const [loadedProject, scopedAssets] = await Promise.all([
          getProject(projectId),
          fetchAssets(projectId).catch(() => []),
        ]);

        if (!active) return;

        const scopedMap = {};
        for (const asset of scopedAssets) {
          const prevFlag = loadedProject.assets?.[asset.assetId]?.hiddenInBin;
          scopedMap[asset.assetId] = prevFlag
            ? { ...asset, hiddenInBin: true }
            : asset;
        }
        for (const clip of loadedProject.clips || []) {
          if (loadedProject.assets?.[clip.assetId] && !scopedMap[clip.assetId]) {
            scopedMap[clip.assetId] = loadedProject.assets[clip.assetId];
          }
        }
        for (const ac of loadedProject.audioClips || []) {
          if (loadedProject.assets?.[ac.assetId] && !scopedMap[ac.assetId]) {
            scopedMap[ac.assetId] = loadedProject.assets[ac.assetId];
          }
        }

        const baseHydrated = {
          ...loadedProject,
          assets: scopedMap,
          captions: Array.isArray(loadedProject.captions)
            ? loadedProject.captions
            : [],
          textOverlays: Array.isArray(loadedProject.textOverlays)
            ? loadedProject.textOverlays
            : [],
        };

        const hydrated = {
          ...baseHydrated,
          audioClips: hydrateAudioClips(baseHydrated),
        };

        lastSavedJsonRef.current = JSON.stringify(hydrated);
        setHistory(createHistoryState(hydrated));
        clearSelections();
        setTimelineTime(0);

        const firstAssetId =
          hydrated.clips[0]?.assetId ||
          Object.values(hydrated.assets).find((a) => !a.hiddenInBin)?.assetId ||
          Object.keys(hydrated.assets)[0] ||
          null;
        setActiveAssetId(firstAssetId);
      } catch (err) {
        if (active) {
          setLoadError(err.message || 'Could not load project.');
        }
      } finally {
        if (active) {
          setIsLoadingProject(false);
        }
      }
    }

    bootstrap();
    return () => {
      active = false;
    };
  }, [projectId, navigate, clearSelections]);

  const handleSave = useCallback(async () => {
    if (!project.id || project.id === 'local-draft' || isSaving) return project;
    setIsSaving(true);
    setSaveError(null);
    try {
      const cleanedToSave = pruneUnusedHiddenAssets(project);
      const res = await saveProject(project.id, cleanedToSave);
      const merged = {
        ...res.project,
        captions: Array.isArray(res.project.captions)
          ? res.project.captions
          : cleanedToSave.captions || [],
        textOverlays: Array.isArray(res.project.textOverlays)
          ? res.project.textOverlays
          : cleanedToSave.textOverlays || [],
        audioClips: Array.isArray(res.project.audioClips)
          ? res.project.audioClips
          : cleanedToSave.audioClips || [],
      };
      lastSavedJsonRef.current = JSON.stringify(merged);
      setHistory((prev) => ({ ...prev, present: merged }));
      return merged;
    } catch (err) {
      setSaveError(err.message || 'Save failed.');
      throw err;
    } finally {
      setIsSaving(false);
    }
  }, [project, isSaving]);

  const assetsList = Object.values(activeProject.assets || {});
  const visibleAssets = assetsList.filter((a) => !a?.hiddenInBin);
  const videoAssets = visibleAssets.filter((a) => !isAudioOnlyAsset(a));
  const externalAudioAssets = visibleAssets.filter((a) => isAudioOnlyAsset(a));
  const activeAsset = activeAssetId ? activeProject.assets[activeAssetId] : null;
  const selectedVideoClip =
    activeProject.clips.find((c) => c.id === selectedClipId) || null;

  const commitProject = useCallback((updater) => {
    setHistory((prev) => {
      const next = pruneUnusedHiddenAssets(updater(prev.present));
      return pushHistory(prev, next);
    });
  }, []);

  const updateProjectSettings = useCallback((patch) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        settings: {
          ...(prev.present.settings || {}),
          ...patch,
        },
      },
    }));
  }, []);

  const handleChangeCaptionSync = useCallback(
    (nextSync) => {
      updateProjectSettings({ captionSync: nextSync });
    },
    [updateProjectSettings]
  );

  const handlePatchCaptionStyle = useCallback(
    (patch, explicitCaptionId = null) => {
      if (!patch || typeof patch !== 'object') return;

      setHistory((prev) => {
        const present = prev.present;
        const syncSettings = resolveCaptionSyncSettings(present.settings);
        const targetId = explicitCaptionId || selectedCaptionId;

        const { globalPatch, localPatch } = splitCaptionPatchBySync(
          patch,
          syncSettings
        );

        const effectiveGlobal = targetId
          ? globalPatch
          : { ...globalPatch, ...localPatch };
        const effectiveLocal = targetId ? localPatch : {};

        const globalKeys = Object.keys(effectiveGlobal);
        const localKeys = Object.keys(effectiveLocal);

        let nextCaptions = present.captions || [];

        if (globalKeys.length > 0) {
          nextCaptions = nextCaptions.map((cap) => {
            if (!cap.style) return cap;
            const nextStyle = { ...cap.style };
            for (const key of globalKeys) {
              delete nextStyle[key];
            }
            if (Object.keys(nextStyle).length === 0) {
              const { style: _removed, ...rest } = cap;
              return rest;
            }
            return { ...cap, style: nextStyle };
          });
        }

        if (localKeys.length > 0 && targetId) {
          nextCaptions = nextCaptions.map((cap) =>
            cap.id === targetId
              ? {
                  ...cap,
                  style: {
                    ...(cap.style || {}),
                    ...effectiveLocal,
                  },
                }
              : cap
          );
        }

        const nextSettings =
          globalKeys.length > 0
            ? {
                ...(present.settings || {}),
                ...(effectiveGlobal.templateId
                  ? { captionStyle: effectiveGlobal.templateId }
                  : {}),
                captionTheme: {
                  ...(present.settings?.captionTheme || {}),
                  ...effectiveGlobal,
                },
              }
            : present.settings;

        return {
          ...prev,
          present: {
            ...present,
            captions: nextCaptions,
            settings: nextSettings,
          },
        };
      });
    },
    [selectedCaptionId]
  );

  const handleResetCaptionStyleOverride = useCallback((captionId) => {
    if (!captionId) return;
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        captions: (prev.present.captions || []).map((cap) => {
          if (cap.id !== captionId || !cap.style) return cap;
          const { style: _removed, ...rest } = cap;
          return rest;
        }),
      },
    }));
  }, []);

  const handleUndo = useCallback(() => {
    setIsPlaying(false);
    setHistory((prev) => undoHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setIsPlaying(false);
    setHistory((prev) => redoHistory(prev));
  }, []);

  const handleAssetAdded = (newAsset) => {
    const visibleAsset = { ...newAsset, hiddenInBin: false };
    setHistory((prev) => ({
      ...prev,
      present: registerAsset(prev.present, visibleAsset),
    }));
    if (!isAudioOnlyAsset(visibleAsset)) {
      setActiveAssetId(visibleAsset.assetId);
    }
  };

  // Safe Delete: if asset is currently on timeline, remove from Media Bin only without wiping timeline or breaking playback.
  // If unused on timeline, delete from local uploads directory immediately.
  const handleDeleteAsset = useCallback(
    (assetId) => {
      if (!assetId) return;
      const current = projectRef.current;
      const usedOnTimeline = isAssetReferencedOnTimeline(current, assetId);

      if (usedOnTimeline) {
        commitProject((prev) => {
          const existing = prev.assets?.[assetId];
          if (!existing) return prev;
          return {
            ...prev,
            assets: {
              ...prev.assets,
              [assetId]: { ...existing, hiddenInBin: true },
            },
          };
        });
      } else {
        setIsPlaying(false);
        deleteAssetFile(assetId, current.id).catch(() => {});

        commitProject((prev) => {
          const nextAssets = { ...(prev.assets || {}) };
          delete nextAssets[assetId];
          return {
            ...prev,
            assets: nextAssets,
          };
        });
      }

      setActiveAssetId((curr) => {
        if (curr !== assetId) return curr;
        const remaining = Object.values(current.assets || {}).filter(
          (a) => a && a.assetId !== assetId && !a.hiddenInBin
        );
        return remaining[0]?.assetId || null;
      });
    },
    [commitProject]
  );

  const handleAddToTimeline = (asset) => {
    commitProject((prev) => {
      const next = addClipFromAsset(prev, asset);
      const addedClip = next.clips[next.clips.length - 1];
      const newAudio = addedClip
        ? createAudioFromClip(addedClip, next.assets)
        : null;
      return {
        ...next,
        audioClips: newAudio
          ? [...(prev.audioClips || []), newAudio]
          : prev.audioClips || [],
      };
    });
    setActiveAssetId(asset.assetId);
  };

  const handleAddExternalAudioToTimeline = useCallback(
    (asset, targetTrackIdx = null) => {
      if (!asset) return;
      let createdId = null;
      commitProject((prev) => {
        const existing = Array.isArray(prev.audioClips) ? prev.audioClips : [];
        const hasA1 = existing.some((a) => (Number(a.trackIndex) || 0) === 0);
        const lane =
          targetTrackIdx != null ? Number(targetTrackIdx) || 0 : hasA1 ? 1 : 0;
        createdId = `aud_ext_${Date.now().toString(36)}`;
        const newAudio = {
          id: createdId,
          linkedClipId: null,
          assetId: asset.assetId,
          title: asset.name || 'External Audio',
          sourceStart: 0,
          sourceEnd: Number(asset.duration) || 10,
          timelineStart: r3(Math.max(0, timelineTime)),
          trackIndex: lane,
          volume: 1,
          muted: false,
          speed: 1,
          preservePitch: true,
          fadeIn: 0,
          fadeOut: 0,
        };
        return {
          ...prev,
          assets: registerAsset(prev, asset).assets,
          audioClips: [...existing, newAudio],
        };
      });
      if (createdId) selectOnlyAudio(createdId);
    },
    [commitProject, timelineTime, selectOnlyAudio]
  );

  // Direct Track Right-Click Add Handlers (V, A, T)
  const handleRequestAddVideoToTrack = useCallback((laneIdx) => {
    setIsPlaying(false);
    pendingTrackTargetRef.current = {
      section: 'V',
      laneIdx: Number(laneIdx) || 0,
    };
    trackVideoInputRef.current?.click();
  }, []);

  const handleRequestAddAudioToTrack = useCallback((laneIdx) => {
    setIsPlaying(false);
    pendingTrackTargetRef.current = {
      section: 'A',
      laneIdx: Number(laneIdx) || 0,
    };
    trackAudioInputRef.current?.click();
  }, []);

  const handleTrackVideoFilePicked = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const targetLane = Number(pendingTrackTargetRef.current?.laneIdx) || 0;
      setIsUploadingTrackFile(true);
      setSaveError(null);
      try {
        const uploaded = await uploadTrackFile(
          file,
          projectRef.current.id,
          'video'
        );
        if (!uploaded?.assetId) {
          throw new Error('Uploaded video returned invalid metadata.');
        }

        const dur = Math.max(0.25, Number(uploaded.duration) || 5);
        const startAt = r3(Math.max(0, timelineTime));
        const clipId = `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

        commitProject((prev) => {
          const withAsset = registerAsset(prev, uploaded);
          const newClip = {
            id: clipId,
            assetId: uploaded.assetId,
            title: uploaded.name || file.name,
            sourceStart: 0,
            sourceEnd: dur,
            timelineStart: startAt,
            trackIndex: targetLane,
            volume: 1,
            muted: false,
          };
          const linkedAudio = createAudioFromClip(newClip, withAsset.assets);
          return {
            ...withAsset,
            clips: [...(withAsset.clips || []), newClip],
            audioClips: linkedAudio
              ? [...(withAsset.audioClips || []), linkedAudio]
              : withAsset.audioClips || [],
          };
        });

        setActiveAssetId(uploaded.assetId);
        selectOnlyClip(clipId);
      } catch (err) {
        setSaveError(err.message || 'Video upload failed.');
      } finally {
        setIsUploadingTrackFile(false);
      }
    },
    [commitProject, timelineTime, selectOnlyClip]
  );

  const handleTrackAudioFilePicked = useCallback(
    async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const targetLane = Number(pendingTrackTargetRef.current?.laneIdx) || 0;
      setIsUploadingTrackFile(true);
      setSaveError(null);
      try {
        const uploaded = await uploadTrackFile(
          file,
          projectRef.current.id,
          'audio'
        );
        if (!uploaded?.assetId) {
          throw new Error('Uploaded audio returned invalid metadata.');
        }
        handleAddExternalAudioToTimeline(uploaded, targetLane);
      } catch (err) {
        setSaveError(err.message || 'Audio upload failed.');
      } finally {
        setIsUploadingTrackFile(false);
      }
    },
    [handleAddExternalAudioToTimeline]
  );

  const handleApplyCrop = useCallback(
    (nextCrop, { applyToAll = false, clipId = null } = {}) => {
      const isReset = !nextCrop || nextCrop.mode === 'fill';

      commitProject((prev) => {
        if (applyToAll || !clipId) {
          return {
            ...prev,
            settings: {
              ...(prev.settings || {}),
              cropLayout: isReset ? null : nextCrop,
            },
            clips: (prev.clips || []).map((c) => {
              if (c.role === 'facecam') return c;
              const { crop: _cleared, ...rest } = c;
              return rest;
            }),
          };
        }

        return {
          ...prev,
          clips: (prev.clips || []).map((c) => {
            if (c.id !== clipId) return c;
            if (isReset) {
              const { crop: _cleared, ...rest } = c;
              return rest;
            }
            return { ...c, crop: nextCrop };
          }),
        };
      });
    },
    [commitProject]
  );

  const handleCreateCroppedAsset = useCallback(
    async ({ asset, clip = null, box }) => {
      if (!asset || !box) return null;

      const createdAsset = await extractFacecamAsset(asset.assetId, {
        box,
        projectId: projectRef.current.id,
        name: `Cropped - ${clip?.title || asset.name}`,
        startTime: clip ? Number(clip.sourceStart ?? 0) : null,
        endTime: clip ? Number(clip.sourceEnd ?? asset.duration) : null,
        includeAudio: asset.hasAudio !== false,
      });

      commitProject((prev) => registerAsset(prev, createdAsset));
      return createdAsset;
    },
    [commitProject]
  );

  const handleUpdateFacecamLayout = useCallback(
    ({
      facecamClipId = null,
      sourceClipId = null,
      facecamGroupId = null,
      facecamConfig,
    }) => {
      if (!facecamConfig) return;
      const { facecamRect, gameplayRect } =
        buildFacecamLayoutRects(facecamConfig);

      setHistory((prev) => {
        const present = prev.present;
        const allClips = present.clips || [];
        const targetFc = facecamClipId
          ? allClips.find((c) => c.id === facecamClipId)
          : null;
        const resolvedGroupId =
          facecamGroupId || targetFc?.facecamGroupId || null;
        const parentId = sourceClipId || targetFc?.sourceClipId || null;

        const nextClips = allClips.map((c) => {
          if (resolvedGroupId && c.facecamGroupId === resolvedGroupId) {
            if (c.role === 'facecam') {
              return {
                ...c,
                facecamConfig,
                layerRect: facecamRect,
              };
            }
            if (c.hasFacecamSegment) {
              if (gameplayRect) {
                return { ...c, layerRect: gameplayRect };
              }
              const { layerRect: _cleared, ...rest } = c;
              return rest;
            }
            if (c.layerRect) {
              const { layerRect: _cleared, ...rest } = c;
              return rest;
            }
            return c;
          }

          if (facecamClipId && c.id === facecamClipId) {
            return {
              ...c,
              role: 'facecam',
              facecamConfig,
              layerRect: facecamRect,
            };
          }
          if (!resolvedGroupId && parentId && c.id === parentId) {
            if (gameplayRect) {
              return { ...c, layerRect: gameplayRect };
            }
            const { layerRect: _cleared, ...rest } = c;
            return rest;
          }
          return c;
        });

        return {
          ...prev,
          present: {
            ...present,
            clips: nextClips,
          },
        };
      });
    },
    []
  );

  const handleRemoveFacecam = useCallback(
    (target) => {
      setIsPlaying(false);
      const isObj = target && typeof target === 'object';
      const targetClipId = isObj ? target.clipId || null : target || null;
      const explicitGroupId = isObj ? target.groupId || null : null;
      const removeAllInGroup = isObj ? target.removeAll !== false : true;

      commitProject((prev) => {
        const allClips = prev.clips || [];
        const removedClip = targetClipId
          ? allClips.find((c) => c.id === targetClipId)
          : null;
        const groupId = explicitGroupId || removedClip?.facecamGroupId || null;

        if (groupId && removeAllInGroup) {
          const withoutGroupV2 = allClips.filter(
            (c) => !(c.role === 'facecam' && c.facecamGroupId === groupId)
          );
          const restoredClips = restoreV1ForRemovedGroup(
            withoutGroupV2,
            groupId
          );
          return { ...prev, clips: restoredClips };
        }

        if (!targetClipId) return prev;
        let remaining = allClips.filter((c) => c.id !== targetClipId);

        if (removedClip?.role === 'facecam') {
          if (groupId) {
            const parentId = removedClip.sourceClipId;
            if (parentId) {
              remaining = remaining.map((c) => {
                if (c.id !== parentId) return c;
                const { layerRect: _lr, ...rest } = c;
                return { ...rest, hasFacecamSegment: false };
              });
            }
            const stillHasGroupFc = remaining.some(
              (c) => c.role === 'facecam' && c.facecamGroupId === groupId
            );
            if (!stillHasGroupFc) {
              remaining = restoreV1ForRemovedGroup(remaining, groupId);
            }
          } else {
            const parentId = removedClip.sourceClipId;
            const stillHasOtherFc = remaining.some(
              (c) =>
                c.role === 'facecam' &&
                (!parentId || c.sourceClipId === parentId)
            );
            if (!stillHasOtherFc) {
              remaining = remaining.map((c) => {
                const isParent = parentId
                  ? c.id === parentId
                  : Boolean(c.layerRect) && c.role !== 'facecam';
                if (!isParent || !c.layerRect) return c;
                const { layerRect: _cleared, ...rest } = c;
                return rest;
              });
            }
          }
        }

        return { ...prev, clips: remaining };
      });

      if (targetClipId) {
        setSelectedClipId((curr) => (curr === targetClipId ? null : curr));
      }
    },
    [commitProject]
  );

  const handleGenerateFacecam = useCallback(
    async ({
      asset,
      sourceClip = null,
      existingFacecamClip = null,
      box = null,
      scenes = null,
      facecamConfig = DEFAULT_FACECAM_CONFIG,
      placeOnTimeline = true,
    }) => {
      if (!asset) return null;

      const { facecamRect, gameplayRect } =
        buildFacecamLayoutRects(facecamConfig);

      // Path A: Universal Multi-Scene Segmented Generation
      if (Array.isArray(scenes) && scenes.length > 0) {
        const currentClips = projectRef.current.clips || [];
        const oldGroupId =
          sourceClip?.facecamGroupId ||
          existingFacecamClip?.facecamGroupId ||
          null;

        const existingGroupV1 = oldGroupId
          ? currentClips
              .filter(
                (c) => c.role !== 'facecam' && c.facecamGroupId === oldGroupId
              )
              .sort(
                (a, b) =>
                  (Number(a.timelineStart) || 0) -
                  (Number(b.timelineStart) || 0)
              )
          : [];

        const anchorV1 = existingGroupV1[0] || sourceClip || null;
        const spanStart =
          existingGroupV1.length > 0
            ? Number(existingGroupV1[0].sourceStart ?? 0)
            : sourceClip
              ? Number(sourceClip.sourceStart ?? 0)
              : 0;
        const spanEnd =
          existingGroupV1.length > 0
            ? Number(
                existingGroupV1[existingGroupV1.length - 1].sourceEnd ??
                  asset.duration ??
                  0
              )
            : sourceClip
              ? Number(sourceClip.sourceEnd ?? asset.duration ?? 0)
              : Number(asset.duration ?? 0);
        const spanTimelineStart = anchorV1
          ? Number(anchorV1.timelineStart ?? 0)
          : r3(timelineTime);
        const baseTrack = anchorV1 ? Number(anchorV1.trackIndex) || 0 : 0;
        const baseTitle = anchorV1?.title || asset.name;

        const segments = buildContiguousSceneSegments(
          scenes,
          spanStart,
          spanEnd,
          box
        );
        const facecamSegs = segments.filter((s) => s.needsFacecam);

        if (facecamSegs.length === 0) {
          if (oldGroupId || existingFacecamClip) {
            handleRemoveFacecam({
              clipId: existingFacecamClip?.id || null,
              groupId: oldGroupId,
              removeAll: true,
            });
          }
          return {
            asset: null,
            createdAssets: [],
            facecamCount: 0,
            skippedCount: segments.length,
          };
        }

        const extractedBySegIdx = new Map();
        const createdAssets = [];
        let fcCounter = 0;

        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i];
          if (!seg.needsFacecam) continue;
          fcCounter += 1;

          const createdAsset = await extractFacecamAsset(asset.assetId, {
            box: seg.facecamBox || box,
            projectId: projectRef.current.id,
            name:
              facecamSegs.length === 1
                ? `Facecam - ${baseTitle}`
                : `Facecam ${fcCounter} - ${baseTitle}`,
            startTime: seg.start,
            endTime: seg.end,
            includeAudio: false,
          });

          extractedBySegIdx.set(i, createdAsset);
          createdAssets.push(createdAsset);
        }

        const newGroupId = `fcgrp_${Date.now().toString(36)}`;
        const replacedV1Ids = new Set(
          existingGroupV1.length > 0
            ? existingGroupV1.map((c) => c.id)
            : sourceClip
              ? [sourceClip.id]
              : []
        );

        let firstNewFacecamId = null;

        commitProject((prev) => {
          let next = prev;
          for (const created of createdAssets) {
            next = registerAsset(next, created);
          }

          if (!placeOnTimeline) {
            return next;
          }

          const preservedClips = (next.clips || []).filter((c) => {
            if (replacedV1Ids.has(c.id)) return false;
            if (oldGroupId && c.facecamGroupId === oldGroupId) return false;
            if (existingFacecamClip && c.id === existingFacecamClip.id) {
              return false;
            }
            if (
              c.role === 'facecam' &&
              c.sourceClipId &&
              replacedV1Ids.has(c.sourceClipId)
            ) {
              return false;
            }
            return true;
          });

          const nextAudioClips = (next.audioClips || []).map((ac) =>
            ac.linkedClipId && replacedV1Ids.has(ac.linkedClipId)
              ? { ...ac, linkedClipId: null }
              : ac
          );

          const generatedClips = [];
          const tsTag = Date.now().toString(36);

          segments.forEach((seg, idx) => {
            const segTimelineStart = r3(
              spanTimelineStart + (seg.start - spanStart)
            );
            const segDur = r3(Math.max(0.1, seg.end - seg.start));
            const v1Id =
              segments.length === 1 && anchorV1
                ? anchorV1.id
                : `clip_sc_${tsTag}_${idx + 1}`;

            if (anchorV1) {
              const v1Clip = {
                id: v1Id,
                assetId: asset.assetId,
                title: baseTitle,
                sourceStart: seg.start,
                sourceEnd: seg.end,
                timelineStart: segTimelineStart,
                trackIndex: baseTrack,
                volume: anchorV1.volume != null ? anchorV1.volume : 1,
                muted: Boolean(anchorV1.muted),
                facecamGroupId: newGroupId,
                hasFacecamSegment: seg.needsFacecam,
                sceneLayoutType: seg.layoutType,
                ...(anchorV1.crop ? { crop: anchorV1.crop } : {}),
                ...(seg.facecamBox ? { facecamBox: seg.facecamBox } : {}),
                ...(seg.needsFacecam && gameplayRect
                  ? { layerRect: gameplayRect }
                  : {}),
              };
              generatedClips.push(v1Clip);
            }

            if (seg.needsFacecam) {
              const fcAsset = extractedBySegIdx.get(idx);
              if (!fcAsset) return;
              const fcClipId = `clip_fc_${tsTag}_${idx + 1}`;
              if (!firstNewFacecamId) firstNewFacecamId = fcClipId;

              const actualDur = Number(fcAsset.duration) || segDur;
              generatedClips.push({
                id: fcClipId,
                role: 'facecam',
                facecamGroupId: newGroupId,
                sourceClipId: anchorV1 ? v1Id : null,
                assetId: fcAsset.assetId,
                title: fcAsset.name,
                sourceStart: 0,
                sourceEnd: r3(Math.min(actualDur, segDur + 0.04)),
                timelineStart: segTimelineStart,
                trackIndex: baseTrack + 1,
                volume: 0,
                muted: true,
                facecamBox: seg.facecamBox || box,
                facecamConfig,
                layerRect: facecamRect,
              });
            }
          });

          const shouldSwitchVertical =
            !oldGroupId &&
            !existingFacecamClip &&
            facecamConfig.mode === 'split' &&
            (next.settings?.aspectRatio || '16:9') === '16:9';

          return {
            ...next,
            clips: [...preservedClips, ...generatedClips],
            audioClips: nextAudioClips,
            settings: shouldSwitchVertical
              ? { ...(next.settings || {}), aspectRatio: '9:16' }
              : next.settings,
          };
        });

        if (firstNewFacecamId) {
          selectOnlyClip(firstNewFacecamId);
        }

        const primary = createdAssets[0] || null;
        return {
          ...(primary || {}),
          asset: primary,
          createdAssets,
          facecamCount: createdAssets.length,
          skippedCount: segments.length - facecamSegs.length,
        };
      }

      // Path B: Manual Single-Box Generation / Re-Crop
      if (!box) return null;

      const createdAsset = await extractFacecamAsset(asset.assetId, {
        box,
        projectId: projectRef.current.id,
        name: `Facecam - ${sourceClip?.title || asset.name}`,
        startTime: sourceClip ? Number(sourceClip.sourceStart ?? 0) : null,
        endTime: sourceClip ? Number(sourceClip.sourceEnd ?? asset.duration) : null,
        includeAudio: false,
      });

      let finalFacecamClipId = existingFacecamClip?.id || null;

      commitProject((prev) => {
        let next = registerAsset(prev, createdAsset);
        let nextClips = [...(next.clips || [])];

        if (sourceClip) {
          nextClips = nextClips.map((c) => {
            if (c.id !== sourceClip.id) return c;
            const updated = { ...c, facecamBox: box };
            if (placeOnTimeline) {
              if (gameplayRect) {
                updated.layerRect = gameplayRect;
              } else {
                delete updated.layerRect;
              }
            }
            return updated;
          });
        }

        if (placeOnTimeline) {
          if (
            existingFacecamClip &&
            nextClips.some((c) => c.id === existingFacecamClip.id)
          ) {
            nextClips = nextClips.map((c) =>
              c.id === existingFacecamClip.id
                ? {
                    ...c,
                    role: 'facecam',
                    sourceClipId: sourceClip?.id || c.sourceClipId || null,
                    assetId: createdAsset.assetId,
                    title: createdAsset.name,
                    sourceStart: 0,
                    sourceEnd: Number(createdAsset.duration) || 1,
                    timelineStart: sourceClip
                      ? Number(sourceClip.timelineStart ?? 0)
                      : c.timelineStart,
                    facecamBox: box,
                    facecamConfig,
                    layerRect: facecamRect,
                  }
                : c
            );
          } else {
            const baseTrack = sourceClip
              ? Number(sourceClip.trackIndex) || 0
              : 0;
            finalFacecamClipId = `clip_fc_${Date.now().toString(36)}`;
            nextClips.push({
              id: finalFacecamClipId,
              role: 'facecam',
              sourceClipId: sourceClip?.id || null,
              assetId: createdAsset.assetId,
              title: createdAsset.name,
              sourceStart: 0,
              sourceEnd: Number(createdAsset.duration) || 1,
              timelineStart: sourceClip
                ? Number(sourceClip.timelineStart ?? 0)
                : r3(timelineTime),
              trackIndex: baseTrack + 1,
              volume: 0,
              muted: true,
              facecamBox: box,
              facecamConfig,
              layerRect: facecamRect,
            });
          }

          const shouldSwitchVertical =
            !existingFacecamClip &&
            facecamConfig.mode === 'split' &&
            (next.settings?.aspectRatio || '16:9') === '16:9';

          next = {
            ...next,
            clips: nextClips,
            settings: shouldSwitchVertical
              ? { ...(next.settings || {}), aspectRatio: '9:16' }
              : next.settings,
          };
        } else {
          next = { ...next, clips: nextClips };
        }

        return next;
      });

      if (finalFacecamClipId) {
        selectOnlyClip(finalFacecamClipId);
      }

      return {
        ...createdAsset,
        asset: createdAsset,
        createdAssets: [createdAsset],
        facecamCount: 1,
        skippedCount: 0,
      };
    },
    [commitProject, timelineTime, selectOnlyClip, handleRemoveFacecam]
  );

  const appendHighlightClips = useCallback(
    async (asset, highlightList) => {
      if (
        !asset ||
        !Array.isArray(highlightList) ||
        highlightList.length === 0
      ) {
        return;
      }

      let next = registerAsset(projectRef.current, asset);
      const appendedAudio = [];
      let firstAddedClip = null;

      for (const hl of highlightList) {
        next = addClipFromAsset(next, asset);
        const rawAdded = next.clips[next.clips.length - 1];
        if (!rawAdded) continue;

        next = trimClip(next, rawAdded.id, {
          sourceStart: Number(hl.start) || 0,
          sourceEnd: Number(hl.end) || asset.duration,
        });
        next = updateClipTitle(next, rawAdded.id, hl.title || asset.name);

        const finalClip = next.clips.find((c) => c.id === rawAdded.id);
        if (!finalClip) continue;
        if (!firstAddedClip) firstAddedClip = finalClip;

        const audioClip = createAudioFromClip(finalClip, next.assets);
        if (audioClip) appendedAudio.push(audioClip);
      }

      next = {
        ...next,
        audioClips: [...(next.audioClips || []), ...appendedAudio],
      };

      setHistory((prev) => pushHistory(prev, next));
      setActiveAssetId(asset.assetId);
      if (firstAddedClip) {
        selectOnlyClip(firstAddedClip.id);
        setIsPlaying(false);
        setTimelineTime(Number(firstAddedClip.timelineStart) || 0);
      }
    },
    [selectOnlyClip]
  );

  const handleReviewHighlight = useCallback((asset, highlight) => {
    setIsPlaying(false);
    setReviewTarget({ asset, highlight });
    setReviewSegments([]);
  }, []);

  const handleAddHighlight = useCallback(
    (asset, highlight) => appendHighlightClips(asset, [highlight]),
    [appendHighlightClips]
  );

  const handleAddAllHighlights = useCallback(
    (asset, highlights) => appendHighlightClips(asset, highlights),
    [appendHighlightClips]
  );

  const handleSplitVideoClip = useCallback(
    (clipId, splitTime) => {
      setIsPlaying(false);
      let newId = null;
      setHistory((prev) => {
        const res = splitVideoClipInPlace(prev.present, clipId, splitTime);
        newId = res.createdId;
        return res.createdId ? pushHistory(prev, res.project) : prev;
      });
      if (newId) selectOnlyClip(newId);
    },
    [selectOnlyClip]
  );

  const handleSplitAudioClip = useCallback(
    (audioClipId, splitTime) => {
      setIsPlaying(false);
      let newId = null;
      setHistory((prev) => {
        const res = splitAudioClipInPlace(prev.present, audioClipId, splitTime);
        newId = res.createdId;
        return res.createdId ? pushHistory(prev, res.project) : prev;
      });
      if (newId) selectOnlyAudio(newId);
    },
    [selectOnlyAudio]
  );

  const handleSplitCaption = useCallback(
    (captionId, splitTime) => {
      setIsPlaying(false);
      let newId = null;
      setHistory((prev) => {
        const res = splitCaptionInPlace(prev.present, captionId, splitTime);
        newId = res.createdId;
        return res.createdId ? pushHistory(prev, res.project) : prev;
      });
      if (newId) selectOnlyCaption(newId);
    },
    [selectOnlyCaption]
  );

  const handleSplitOverlay = useCallback(
    (overlayId, splitTime) => {
      setIsPlaying(false);
      let newId = null;
      setHistory((prev) => {
        const res = splitOverlayInPlace(prev.present, overlayId, splitTime);
        newId = res.createdId;
        return res.createdId ? pushHistory(prev, res.project) : prev;
      });
      if (newId) selectOnlyOverlay(newId);
    },
    [selectOnlyOverlay]
  );

  const handleSplitAtTime = useCallback(
    (time) => {
      setIsPlaying(false);
      const t = Number(time);

      if (selectedAudioClipId) {
        handleSplitAudioClip(selectedAudioClipId, t);
        return;
      }
      if (selectedOverlayId) {
        handleSplitOverlay(selectedOverlayId, t);
        return;
      }
      if (selectedCaptionId) {
        handleSplitCaption(selectedCaptionId, t);
        return;
      }
      if (selectedClipId) {
        handleSplitVideoClip(selectedClipId, t);
        return;
      }

      setHistory((prev) => {
        let next = prev.present;
        let changed = false;

        for (const clip of prev.present.clips || []) {
          const res = splitVideoClipInPlace(next, clip.id, t);
          if (res.createdId) {
            next = res.project;
            changed = true;
          }
        }
        for (const ac of prev.present.audioClips || []) {
          if (ac.linkedClipId) continue;
          const res = splitAudioClipInPlace(next, ac.id, t);
          if (res.createdId) {
            next = res.project;
            changed = true;
          }
        }
        for (const ov of prev.present.textOverlays || []) {
          const res = splitOverlayInPlace(next, ov.id, t);
          if (res.createdId) {
            next = res.project;
            changed = true;
          }
        }
        for (const cap of prev.present.captions || []) {
          const res = splitCaptionInPlace(next, cap.id, t);
          if (res.createdId) {
            next = res.project;
            changed = true;
          }
        }

        return changed ? pushHistory(prev, next) : prev;
      });
    },
    [
      selectedAudioClipId,
      selectedOverlayId,
      selectedCaptionId,
      selectedClipId,
      handleSplitAudioClip,
      handleSplitOverlay,
      handleSplitCaption,
      handleSplitVideoClip,
    ]
  );

  const handleTrimSideAtTime = useCallback(
    (time, side) => {
      setIsPlaying(false);
      const t = Number(time);

      setHistory((prev) => {
        if (selectedAudioClipId) {
          const res = trimSideAudioClipInPlace(
            prev.present,
            selectedAudioClipId,
            t,
            side
          );
          return res.changed ? pushHistory(prev, res.project) : prev;
        }
        if (selectedOverlayId) {
          const res = trimSideOverlayInPlace(
            prev.present,
            selectedOverlayId,
            t,
            side
          );
          return res.changed ? pushHistory(prev, res.project) : prev;
        }
        if (selectedCaptionId) {
          const res = trimSideCaptionInPlace(
            prev.present,
            selectedCaptionId,
            t,
            side
          );
          return res.changed ? pushHistory(prev, res.project) : prev;
        }
        if (selectedClipId) {
          const res = trimSideVideoClipInPlace(
            prev.present,
            selectedClipId,
            t,
            side
          );
          return res.changed ? pushHistory(prev, res.project) : prev;
        }

        let next = prev.present;
        let changed = false;

        for (const clip of prev.present.clips || []) {
          const res = trimSideVideoClipInPlace(next, clip.id, t, side);
          if (res.changed) {
            next = res.project;
            changed = true;
          }
        }
        for (const ac of prev.present.audioClips || []) {
          if (ac.linkedClipId) continue;
          const res = trimSideAudioClipInPlace(next, ac.id, t, side);
          if (res.changed) {
            next = res.project;
            changed = true;
          }
        }
        for (const ov of prev.present.textOverlays || []) {
          const res = trimSideOverlayInPlace(next, ov.id, t, side);
          if (res.changed) {
            next = res.project;
            changed = true;
          }
        }
        for (const cap of prev.present.captions || []) {
          const res = trimSideCaptionInPlace(next, cap.id, t, side);
          if (res.changed) {
            next = res.project;
            changed = true;
          }
        }

        return changed ? pushHistory(prev, next) : prev;
      });
    },
    [selectedAudioClipId, selectedOverlayId, selectedCaptionId, selectedClipId]
  );

  const handleTrimPreview = useCallback(
    (clipId, range) => {
      setIsPlaying(false);
      const next = trimVideoClipWithLinkedAudio(project, clipId, range);
      trimDraftRef.current = next;
      setTrimDraftProject(next);
    },
    [project]
  );

  const handleTrimCommit = useCallback(() => {
    const finalDraft = trimDraftRef.current;
    trimDraftRef.current = null;
    setTrimDraftProject(null);
    if (finalDraft && finalDraft !== project) {
      setHistory((prev) => pushHistory(prev, finalDraft));
    }
  }, [project]);

  const handleMoveClip = useCallback((clipId, patch) => {
    setIsPlaying(false);
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        clips: prev.present.clips.map((clip) =>
          clip.id === clipId ? { ...clip, ...patch } : clip
        ),
        audioClips:
          patch.timelineStart !== undefined
            ? (prev.present.audioClips || []).map((ac) =>
                ac.linkedClipId === clipId
                  ? { ...ac, timelineStart: patch.timelineStart }
                  : ac
              )
            : prev.present.audioClips || [],
      },
    }));
  }, []);

  const handleUpdateAudioClip = useCallback((audioClipId, patch) => {
    setHistory((prev) => {
      const target = (prev.present.audioClips || []).find(
        (a) => a.id === audioClipId
      );
      const isDirectTimingEdit =
        patch.timelineStart !== undefined ||
        patch.sourceStart !== undefined ||
        patch.sourceEnd !== undefined;

      const nextAudioClips = (prev.present.audioClips || []).map((ac) =>
        ac.id === audioClipId
          ? {
              ...ac,
              ...patch,
              ...(isDirectTimingEdit ? { linkedClipId: null } : {}),
            }
          : ac
      );

      let nextClips = prev.present.clips;
      if (
        target?.linkedClipId &&
        (patch.volume !== undefined || patch.muted !== undefined)
      ) {
        nextClips = prev.present.clips.map((c) =>
          c.id === target.linkedClipId
            ? {
                ...c,
                ...(patch.volume !== undefined ? { volume: patch.volume } : {}),
                ...(patch.muted !== undefined ? { muted: patch.muted } : {}),
              }
            : c
        );
      }

      return {
        ...prev,
        present: {
          ...prev.present,
          clips: nextClips,
          audioClips: nextAudioClips,
        },
      };
    });
  }, []);

  const handleDeleteAudioClip = useCallback(
    (audioClipId) => {
      setIsPlaying(false);
      commitProject((prev) => ({
        ...prev,
        audioClips: (prev.audioClips || []).filter((a) => a.id !== audioClipId),
      }));
      setSelectedAudioClipId((curr) => (curr === audioClipId ? null : curr));
    },
    [commitProject]
  );

  const handleDeleteClip = useCallback(
    (clipId) => {
      const target = (projectRef.current.clips || []).find(
        (c) => c.id === clipId
      );
      if (target?.role === 'facecam') {
        handleRemoveFacecam({ clipId, removeAll: false });
        return;
      }

      setIsPlaying(false);
      commitProject((prev) => ({
        ...prev,
        clips: (prev.clips || []).filter((c) => c.id !== clipId),
        audioClips: (prev.audioClips || []).filter(
          (a) => a.linkedClipId !== clipId
        ),
      }));
      setSelectedClipId((curr) => (curr === clipId ? null : curr));
    },
    [commitProject, handleRemoveFacecam]
  );

  const handleReplaceCaptions = useCallback(
    (nextCaptions) => {
      commitProject((prev) => ({ ...prev, captions: nextCaptions }));
      setSelectedCaptionId(nextCaptions[0]?.id || null);
    },
    [commitProject]
  );

  const handleUpdateCaption = useCallback((captionId, patch) => {
    setHistory((prev) => {
      const existing = Array.isArray(prev.present.captions)
        ? prev.present.captions
        : [];
      const updated = existing
        .map((cap) => {
          if (cap.id !== captionId) return cap;
          const nextCap = { ...cap, ...patch };
          if (
            patch.start !== undefined &&
            patch.end !== undefined &&
            Array.isArray(cap.words) &&
            cap.words.length > 0
          ) {
            const oldDur = Math.max(0.01, Number(cap.end) - Number(cap.start));
            const newDur = Math.max(
              0.01,
              Number(patch.end) - Number(patch.start)
            );
            const delta = Number(patch.start) - Number(cap.start);
            if (Math.abs(newDur - oldDur) < 0.05 && Math.abs(delta) > 0.001) {
              nextCap.words = cap.words.map((w) => ({
                ...w,
                start: r3(Number(w.start) + delta),
                end: r3(Number(w.end) + delta),
              }));
            }
          }
          return nextCap;
        })
        .sort((a, b) => a.start - b.start);
      return {
        ...prev,
        present: { ...prev.present, captions: updated },
      };
    });
  }, []);

  const handleAddCaption = useCallback(
    (atTime, trackIndex = 0) => {
      const total = getMaxTimelineDuration(
        activeProject.clips,
        activeProject.audioClips
      );
      const start = r3(Math.max(0, Number(atTime) || 0));
      const end = r3(Math.min(total > start ? total : start + 2.5, start + 2.5));

      const newCap = {
        id: `cap_${Date.now().toString(36)}`,
        trackIndex: Number(trackIndex) || 0,
        start,
        end: Math.max(start + 0.5, end),
        text: 'New caption',
      };

      commitProject((prev) => {
        const list = Array.isArray(prev.captions) ? prev.captions : [];
        return {
          ...prev,
          captions: [...list, newCap].sort((a, b) => a.start - b.start),
        };
      });
      setShowCaptions(true);
      selectOnlyCaption(newCap.id);
    },
    [
      activeProject.clips,
      activeProject.audioClips,
      commitProject,
      selectOnlyCaption,
    ]
  );

  const handleDeleteCaption = useCallback(
    (captionId) => {
      commitProject((prev) => ({
        ...prev,
        captions: (prev.captions || []).filter((c) => c.id !== captionId),
      }));
      setSelectedCaptionId((curr) => (curr === captionId ? null : curr));
    },
    [commitProject]
  );

  const handleAddTextOverlay = useCallback(
    (overlayData) => {
      const hasCaptionsOnT1 = (projectRef.current.captions || []).some(
        (c) => (Number(c.trackIndex) || 0) === 0
      );
      const item = {
        id: `txt_${Date.now().toString(36)}`,
        trackIndex:
          overlayData?.trackIndex != null
            ? Number(overlayData.trackIndex) || 0
            : hasCaptionsOnT1
              ? 1
              : 0,
        ...overlayData,
      };
      commitProject((prev) => ({
        ...prev,
        textOverlays: [...(prev.textOverlays || []), item],
      }));
      selectOnlyOverlay(item.id);
    },
    [commitProject, selectOnlyOverlay]
  );

  const handleAddTextToTrack = useCallback(
    (laneIdx) => {
      setIsPlaying(false);
      const total = getMaxTimelineDuration(
        activeProject.clips,
        activeProject.audioClips
      );
      const start = r3(Math.max(0, Number(timelineTime) || 0));
      const end = r3(
        Math.max(start + 0.5, Math.min(total > start ? total : start + 3, start + 3))
      );
      handleAddTextOverlay({
        trackIndex: Number(laneIdx) || 0,
        text: 'New Text',
        start,
        end,
        x: 50,
        y: 22,
        fontSize: 36,
        color: '#ffffff',
        boxWidth: 84,
      });
      setActivePanel('text');
    },
    [activeProject.clips, activeProject.audioClips, timelineTime, handleAddTextOverlay]
  );

  const handleAddCaptionToTrack = useCallback(
    (laneIdx) => {
      setIsPlaying(false);
      handleAddCaption(timelineTime, laneIdx);
    },
    [timelineTime, handleAddCaption]
  );

  const handleUpdateTextOverlay = useCallback((overlayId, patch) => {
    setHistory((prev) => ({
      ...prev,
      present: {
        ...prev.present,
        textOverlays: (prev.present.textOverlays || []).map((item) =>
          item.id === overlayId ? { ...item, ...patch } : item
        ),
      },
    }));
  }, []);

  const handleDeleteTextOverlay = useCallback(
    (overlayId) => {
      commitProject((prev) => ({
        ...prev,
        textOverlays: (prev.textOverlays || []).filter(
          (item) => item.id !== overlayId
        ),
      }));
      setSelectedOverlayId((curr) => (curr === overlayId ? null : curr));
    },
    [commitProject]
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedClipId) {
      handleDeleteClip(selectedClipId);
    } else if (selectedAudioClipId) {
      handleDeleteAudioClip(selectedAudioClipId);
    } else if (selectedOverlayId) {
      handleDeleteTextOverlay(selectedOverlayId);
    } else if (selectedCaptionId) {
      handleDeleteCaption(selectedCaptionId);
    }
  }, [
    selectedClipId,
    selectedAudioClipId,
    selectedOverlayId,
    selectedCaptionId,
    handleDeleteClip,
    handleDeleteAudioClip,
    handleDeleteTextOverlay,
    handleDeleteCaption,
  ]);

  const handleResetTimeline = useCallback(() => {
    setIsPlaying(false);
    commitProject((prev) => ({
      ...prev,
      clips: [],
      audioClips: [],
      captions: [],
      textOverlays: [],
    }));
    clearSelections();
    setTimelineTime(0);
  }, [commitProject, clearSelections]);

  const handleClearTrack = useCallback(
    (section, laneIdx, kind = 'all') => {
      setIsPlaying(false);
      const targetLane = Number(laneIdx) || 0;

      commitProject((prev) => {
        if (section === 'V') {
          const removedClips = (prev.clips || []).filter(
            (c) => (Number(c.trackIndex) || 0) === targetLane
          );
          const removedIds = new Set(removedClips.map((c) => c.id));
          const removedGroups = new Set(
            removedClips
              .filter((c) => c.role === 'facecam' && c.facecamGroupId)
              .map((c) => c.facecamGroupId)
          );

          let remainingClips = (prev.clips || []).filter(
            (c) => (Number(c.trackIndex) || 0) !== targetLane
          );

          for (const grpId of removedGroups) {
            const stillHasFc = remainingClips.some(
              (c) => c.role === 'facecam' && c.facecamGroupId === grpId
            );
            if (!stillHasFc) {
              remainingClips = restoreV1ForRemovedGroup(remainingClips, grpId);
            }
          }

          if (
            removedClips.some((c) => c.role === 'facecam' && !c.facecamGroupId)
          ) {
            const stillHasAnyFc = remainingClips.some(
              (c) => c.role === 'facecam'
            );
            if (!stillHasAnyFc) {
              remainingClips = remainingClips.map((c) => {
                if (!c.layerRect || c.role === 'facecam') return c;
                const { layerRect: _lr, ...rest } = c;
                return rest;
              });
            }
          }

          const remainingAudio = (prev.audioClips || []).filter(
            (a) => !a.linkedClipId || !removedIds.has(a.linkedClipId)
          );

          return {
            ...prev,
            clips: remainingClips,
            audioClips: remainingAudio,
          };
        }

        if (section === 'A') {
          return {
            ...prev,
            audioClips: (prev.audioClips || []).filter(
              (a) => (Number(a.trackIndex) || 0) !== targetLane
            ),
          };
        }

        if (section === 'T') {
          return {
            ...prev,
            captions:
              kind === 'overlays'
                ? prev.captions || []
                : (prev.captions || []).filter(
                    (c) => (Number(c.trackIndex) || 0) !== targetLane
                  ),
            textOverlays:
              kind === 'captions'
                ? prev.textOverlays || []
                : (prev.textOverlays || []).filter(
                    (o) => (Number(o.trackIndex) || 0) !== targetLane
                  ),
          };
        }

        return prev;
      });

      clearSelections();
    },
    [commitProject, clearSelections]
  );

  const handleToggleMuteTrack = useCallback(
    (section, laneIdx) => {
      const targetLane = Number(laneIdx) || 0;
      commitProject((prev) => {
        if (section === 'A') {
          const laneAudio = (prev.audioClips || []).filter(
            (a) => (Number(a.trackIndex) || 0) === targetLane
          );
          if (laneAudio.length === 0) return prev;
          const nextMuted = !laneAudio.every((a) => Boolean(a.muted));
          const linkedClipIds = new Set(
            laneAudio.map((a) => a.linkedClipId).filter(Boolean)
          );

          return {
            ...prev,
            audioClips: (prev.audioClips || []).map((a) =>
              (Number(a.trackIndex) || 0) === targetLane
                ? { ...a, muted: nextMuted }
                : a
            ),
            clips: (prev.clips || []).map((c) =>
              linkedClipIds.has(c.id) ? { ...c, muted: nextMuted } : c
            ),
          };
        }

        if (section === 'V') {
          const laneClips = (prev.clips || []).filter(
            (c) => (Number(c.trackIndex) || 0) === targetLane
          );
          if (laneClips.length === 0) return prev;
          const laneIds = new Set(laneClips.map((c) => c.id));
          const linkedAudio = (prev.audioClips || []).filter(
            (a) => a.linkedClipId && laneIds.has(a.linkedClipId)
          );
          const nextMuted =
            linkedAudio.length > 0
              ? !linkedAudio.every((a) => Boolean(a.muted))
              : !laneClips.every((c) => Boolean(c.muted));

          return {
            ...prev,
            clips: (prev.clips || []).map((c) =>
              laneIds.has(c.id) ? { ...c, muted: nextMuted } : c
            ),
            audioClips: (prev.audioClips || []).map((a) =>
              a.linkedClipId && laneIds.has(a.linkedClipId)
                ? { ...a, muted: nextMuted }
                : a
            ),
          };
        }

        return prev;
      });
    },
    [commitProject]
  );

  const handleResetTrackEffects = useCallback(
    (section, laneIdx) => {
      const targetLane = Number(laneIdx) || 0;
      commitProject((prev) => {
        if (section === 'A') {
          return {
            ...prev,
            audioClips: (prev.audioClips || []).map((a) =>
              (Number(a.trackIndex) || 0) === targetLane
                ? {
                    ...a,
                    volume: 1,
                    muted: false,
                    speed: 1,
                    preservePitch: true,
                    fadeIn: 0,
                    fadeOut: 0,
                    compressor: { enabled: false, preset: 'off' },
                  }
                : a
            ),
          };
        }

        if (section === 'V') {
          return {
            ...prev,
            clips: (prev.clips || []).map((c) => {
              if ((Number(c.trackIndex) || 0) !== targetLane) return c;
              const { crop: _cleared, ...rest } = c;
              return rest;
            }),
          };
        }

        return prev;
      });
    },
    [commitProject]
  );

  useEffect(() => {
    const total = getMaxTimelineDuration(
      activeProject.clips,
      activeProject.audioClips
    );
    if (total > 0 && timelineTime > total) {
      setTimelineTime(total);
    }
  }, [activeProject.clips, activeProject.audioClips, timelineTime]);

  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName;
      const isTyping =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave().catch(() => {});
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isTyping) return;

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((open) => !open);
        return;
      }

      if (
        isExportOpen ||
        isCropModalOpen ||
        isFacecamModalOpen ||
        isAiModalOpen ||
        isShortcutsOpen ||
        reviewTarget
      ) {
        return;
      }

      const total =
        getMaxTimelineDuration(activeProject.clips, activeProject.audioClips) ||
        activeAsset?.duration ||
        0;

      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (total > 0) {
          if (!isPlaying && timelineTime >= total - 0.08) {
            setTimelineTime(0);
            setIsPlaying(true);
          } else {
            setIsPlaying((p) => !p);
          }
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.25;
        setIsPlaying(false);
        setTimelineTime((t) => Math.max(0, Math.round((t - step) * 100) / 100));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.25;
        setIsPlaying(false);
        setTimelineTime((t) =>
          Math.min(total, Math.round((t + step) * 100) / 100)
        );
      } else if (e.key === 'Home') {
        e.preventDefault();
        setIsPlaying(false);
        setTimelineTime(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setIsPlaying(false);
        setTimelineTime(total);
      } else if (e.key.toLowerCase() === 'm') {
        setIsPreviewMuted((m) => !m);
      } else if (e.key.toLowerCase() === 'c') {
        setShowCaptions((v) => !v);
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'b') {
        setActiveTool('split');
      } else if (e.key.toLowerCase() === 'n') {
        setSnapEnabled((s) => !s);
      } else if (e.key.toLowerCase() === 's') {
        handleSplitAtTime(timelineTime);
      } else if (e.key.toLowerCase() === 'q') {
        handleTrimSideAtTime(timelineTime, 'left');
      } else if (e.key.toLowerCase() === 'w') {
        handleTrimSideAtTime(timelineTime, 'right');
      } else if (e.key === 'Escape') {
        clearSelections();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          selectedClipId ||
          selectedAudioClipId ||
          selectedOverlayId ||
          selectedCaptionId
        ) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeProject.clips,
    activeProject.audioClips,
    activeAsset,
    timelineTime,
    isPlaying,
    selectedClipId,
    selectedAudioClipId,
    selectedOverlayId,
    selectedCaptionId,
    isExportOpen,
    isCropModalOpen,
    isFacecamModalOpen,
    isAiModalOpen,
    isShortcutsOpen,
    reviewTarget,
    handleSave,
    handleUndo,
    handleRedo,
    handleSplitAtTime,
    handleTrimSideAtTime,
    handleDeleteSelected,
    clearSelections,
  ]);

  const handleRailClick = (panelId) => {
    if (panelId === 'ai') {
      setIsPlaying(false);
      setIsCropModalOpen(false);
      setIsFacecamModalOpen(false);
      setIsAiModalOpen(true);
      return;
    }
    if (panelId === 'crop') {
      setIsPlaying(false);
      setIsAiModalOpen(false);
      setIsFacecamModalOpen(false);
      setIsCropModalOpen(true);
      return;
    }
    if (panelId === 'facecam') {
      setIsPlaying(false);
      setIsAiModalOpen(false);
      setIsCropModalOpen(false);
      setIsFacecamModalOpen(true);
      return;
    }
    setActivePanel((current) => (current === panelId ? null : panelId));
  };

  const activeRailItem = RAIL_ITEMS.find(
    (item) =>
      item.id === activePanel &&
      item.id !== 'ai' &&
      item.id !== 'crop' &&
      item.id !== 'facecam'
  );

  if (isLoadingProject) {
    return (
      <div className="h-screen w-screen bg-canvas text-text-primary flex items-center justify-center gap-2.5 text-[13px]">
        <Loader2 size={16} className="animate-spin text-white" />
        Loading studio workspace...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="h-screen w-screen bg-canvas text-text-primary flex flex-col items-center justify-center gap-3 p-4">
        <div className="flex items-center gap-2 text-status-error text-[13px] font-medium">
          <AlertCircle size={16} />
          {loadError}
        </div>
        <Button variant="secondary" size="standard" onClick={() => navigate('/')}>
          <ArrowLeft size={14} />
          Back to Projects
        </Button>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-canvas text-text-primary flex flex-col p-1.5 gap-1.5">
      {/* Hidden File Pickers for Track Right-Click Add Video / Add Audio */}
      <input
        ref={trackVideoInputRef}
        type="file"
        accept={ALLOWED_EXTENSIONS.join(',')}
        onChange={handleTrackVideoFilePicked}
        className="hidden"
      />
      <input
        ref={trackAudioInputRef}
        type="file"
        accept={AUDIO_ACCEPT}
        onChange={handleTrackAudioFilePicked}
        className="hidden"
      />

      {/* 1. Top Studio Bar */}
      <header className="h-11 shrink-0 rounded-xl bg-base border border-border-subtle px-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0">
          <Button
            variant="ghost"
            size="compact"
            onClick={() => navigate('/')}
            title="Back to Home"
          >
            <ArrowLeft size={14} strokeWidth={1.8} />
            Projects
          </Button>
          <span className="h-4 w-px bg-border-default" />
          <input
            type="text"
            value={project.title}
            onChange={(e) =>
              setHistory((prev) => ({
                ...prev,
                present: { ...prev.present, title: e.target.value },
              }))
            }
            aria-label="Project title"
            className="h-7 px-2 rounded-lg bg-transparent hover:bg-interactive focus:bg-interactive border border-transparent focus:border-border-strong font-display text-[13px] font-semibold text-text-primary w-52 truncate focus:outline-none"
          />
          <span
            className={`text-[11px] font-medium px-2 py-0.5 rounded-full border flex items-center gap-1 ${
              isUploadingTrackFile
                ? 'text-sky-300 border-sky-400/35 bg-sky-500/10'
                : saveError
                  ? 'text-status-error border-status-error/40 bg-red-500/10'
                  : isDirty
                    ? 'text-amber-400 border-amber-400/30 bg-amber-400/10'
                    : 'text-text-muted border-border-subtle bg-elevated'
            }`}
            title={saveError || undefined}
          >
            {isUploadingTrackFile && (
              <Loader2 size={10} className="animate-spin" />
            )}
            {isUploadingTrackFile
              ? 'Uploading...'
              : saveError
                ? 'Error'
                : isDirty
                  ? 'Unsaved'
                  : 'Saved'}
          </span>
        </div>

        {/* Center Undo/Redo + Live Aspect Ratio Switcher */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              disabled={!canUndo(history)}
              onClick={handleUndo}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={15} strokeWidth={1.75} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!canRedo(history)}
              onClick={handleRedo}
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={15} strokeWidth={1.75} />
            </Button>
          </div>

          <span className="h-4 w-px bg-border-default" />

          <div className="inline-flex items-center rounded-lg bg-elevated border border-border-subtle p-0.5">
            {['16:9', '9:16', '1:1'].map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => updateProjectSettings({ aspectRatio: ratio })}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${
                  aspectRatio === ratio
                    ? 'bg-white text-[#09090b] font-semibold'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setIsShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
          >
            <Keyboard size={15} strokeWidth={1.75} />
          </Button>
          <Button
            variant="secondary"
            size="compact"
            disabled={isSaving || !isDirty}
            onClick={() => handleSave().catch(() => {})}
            title="Save project (Ctrl+S)"
          >
            {isSaving ? (
              <Loader2 size={13} className="animate-spin" />
            ) : isDirty ? (
              <Save size={13} strokeWidth={1.75} />
            ) : (
              <Check size={13} strokeWidth={2} className="text-status-success" />
            )}
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
          <Button
            variant="primary"
            size="compact"
            disabled={activeProject.clips.length === 0}
            onClick={() => {
              setIsPlaying(false);
              setIsExportOpen(true);
            }}
            title={
              activeProject.clips.length === 0
                ? 'Add at least one clip to export'
                : 'Export MP4'
            }
          >
            <Download size={13} strokeWidth={2} />
            Export
          </Button>
        </div>
      </header>

      {/* 2. Middle Workspace Row */}
      <div className="flex-1 min-h-0 flex gap-1.5">
        <nav
          aria-label="Workspace panels"
          className="w-12 shrink-0 rounded-xl bg-base border border-border-subtle flex flex-col items-center py-2 gap-1.5"
        >
          {RAIL_ITEMS.map(({ id, label, icon: Icon }) => {
            const isModalItem =
              id === 'ai' || id === 'crop' || id === 'facecam';
            const isActive =
              id === 'ai'
                ? isAiModalOpen
                : id === 'crop'
                  ? isCropModalOpen
                  : id === 'facecam'
                    ? isFacecamModalOpen
                    : activePanel === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleRailClick(id)}
                title={`${label}${isModalItem ? ' (open window)' : isActive ? ' (click to collapse)' : ''}`}
                className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-white text-[#09090b]'
                    : 'text-text-secondary hover:text-text-primary hover:bg-white/[0.06]'
                }`}
              >
                <Icon size={16} strokeWidth={1.8} />
              </button>
            );
          })}
        </nav>

        {activeRailItem && (
          <Panel title={activeRailItem.label} className="w-[350px] shrink-0">
            {activeRailItem.id === 'media' ? (
              <MediaBin
                projectId={project.id}
                assets={videoAssets}
                activeAssetId={activeAssetId}
                onSelectAsset={(id) => {
                  setActiveAssetId(id);
                  clearSelections();
                }}
                onAssetAdded={handleAssetAdded}
                onDeleteAsset={handleDeleteAsset}
                onAddToTimeline={handleAddToTimeline}
              />
            ) : activeRailItem.id === 'text' ? (
              <TextOverlayPanel
                project={activeProject}
                timelineTime={timelineTime}
                selectedOverlayId={selectedOverlayId}
                onSelectOverlay={selectOnlyOverlay}
                onSeek={(nextTime) => {
                  setIsPlaying(false);
                  setTimelineTime(nextTime);
                }}
                onAddOverlay={handleAddTextOverlay}
                onUpdateOverlay={handleUpdateTextOverlay}
                onDeleteOverlay={handleDeleteTextOverlay}
              />
            ) : (
              <AudioPanel
                projectId={project.id}
                audioAssets={externalAudioAssets}
                onAudioAssetAdded={handleAssetAdded}
                onAddExternalAudioToTimeline={handleAddExternalAudioToTimeline}
                onDeleteAsset={handleDeleteAsset}
              />
            )}
          </Panel>
        )}

        <VideoPreview
          project={activeProject}
          fallbackAsset={activeAsset}
          timelineTime={timelineTime}
          isPlaying={isPlaying}
          showCaptions={showCaptions}
          isMuted={isPreviewMuted}
          selectedOverlayId={selectedOverlayId}
          selectedCaptionId={selectedCaptionId}
          onSelectOverlay={(id) => {
            selectOnlyOverlay(id);
            setActivePanel('text');
          }}
          onUpdateOverlay={handleUpdateTextOverlay}
          onDeleteOverlay={handleDeleteTextOverlay}
          onSelectCaption={(id) => {
            selectOnlyCaption(id);
            setAiSubTab('captions');
          }}
          onUpdateCaption={handleUpdateCaption}
          captionSync={captionSync}
          onChangeCaptionSync={handleChangeCaptionSync}
          onPatchCaptionStyle={handlePatchCaptionStyle}
          onToggleMute={() => setIsPreviewMuted((m) => !m)}
          onTimeChange={setTimelineTime}
          onPlayStateChange={setIsPlaying}
        />
      </div>

      {/* 3. Bottom Multi-Track Stackable Timeline (V -> A -> T) */}
      <Timeline
        project={activeProject}
        timelineTime={timelineTime}
        isPlaying={isPlaying}
        selectedClipId={selectedClipId}
        selectedAudioClipId={selectedAudioClipId}
        selectedCaptionId={selectedCaptionId}
        selectedOverlayId={selectedOverlayId}
        showCaptions={showCaptions}
        activeTool={activeTool}
        snapEnabled={snapEnabled}
        zoom={zoom}
        onSelectTool={setActiveTool}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        onZoomChange={setZoom}
        onSeek={(nextTime) => {
          setIsPlaying(false);
          setTimelineTime(nextTime);
        }}
        onSelectClip={selectOnlyClip}
        onSelectAudioClip={(id) => {
          selectOnlyAudio(id);
        }}
        onSelectCaption={(id) => {
          selectOnlyCaption(id);
          setAiSubTab('captions');
        }}
        onSelectOverlay={(id) => {
          selectOnlyOverlay(id);
          setActivePanel('text');
        }}
        onMoveClip={handleMoveClip}
        onUpdateAudioClip={handleUpdateAudioClip}
        onUpdateCaption={handleUpdateCaption}
        onUpdateOverlay={handleUpdateTextOverlay}
        onApplyCrop={handleApplyCrop}
        onOpenCropModal={() => {
          setIsPlaying(false);
          setIsAiModalOpen(false);
          setIsFacecamModalOpen(false);
          setIsCropModalOpen(true);
        }}
        onOpenFacecamModal={() => {
          setIsPlaying(false);
          setIsAiModalOpen(false);
          setIsCropModalOpen(false);
          setIsFacecamModalOpen(true);
        }}
        onSelectLinkedAudio={(clipId) => {
          const ac = (activeProject.audioClips || []).find(
            (a) => a.linkedClipId === clipId
          );
          if (ac) selectOnlyAudio(ac.id);
        }}
        onToggleShowCaptions={() => setShowCaptions((v) => !v)}
        onAddVideoToTrack={handleRequestAddVideoToTrack}
        onAddAudioToTrack={handleRequestAddAudioToTrack}
        onAddTextToTrack={handleAddTextToTrack}
        onAddCaptionToTrack={handleAddCaptionToTrack}
        onResetTimeline={handleResetTimeline}
        onClearTrack={handleClearTrack}
        onToggleMuteTrack={handleToggleMuteTrack}
        onResetTrackEffects={handleResetTrackEffects}
        onSplitAtTime={handleSplitAtTime}
        onSplitLeftAtTime={(t) => handleTrimSideAtTime(t, 'left')}
        onSplitRightAtTime={(t) => handleTrimSideAtTime(t, 'right')}
        onSplitVideoClip={handleSplitVideoClip}
        onSplitAudioClip={handleSplitAudioClip}
        onSplitCaption={handleSplitCaption}
        onSplitOverlay={handleSplitOverlay}
        onTrimPreview={handleTrimPreview}
        onTrimCommit={handleTrimCommit}
        onDeleteSelected={handleDeleteSelected}
      />

      <ExportModal
        project={activeProject}
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onEnsureSaved={isDirty ? handleSave : undefined}
      />

      <CropModal
        isOpen={isCropModalOpen}
        project={activeProject}
        selectedClip={selectedVideoClip}
        fallbackAsset={activeAsset}
        onClose={() => setIsCropModalOpen(false)}
        onApplyCrop={handleApplyCrop}
        onCreateCroppedAsset={handleCreateCroppedAsset}
      />

      <FacecamModal
        isOpen={isFacecamModalOpen}
        project={activeProject}
        selectedClip={selectedVideoClip}
        fallbackAsset={activeAsset}
        onClose={() => setIsFacecamModalOpen(false)}
        onGenerateFacecam={handleGenerateFacecam}
        onUpdateFacecamLayout={handleUpdateFacecamLayout}
        onRemoveFacecam={handleRemoveFacecam}
      />

      <AiFeaturesModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        activeSubTab={aiSubTab}
        onChangeSubTab={setAiSubTab}
        assets={videoAssets}
        activeAssetId={activeAssetId}
        timelineClips={activeProject.clips}
        onReviewHighlight={handleReviewHighlight}
        onAddHighlight={handleAddHighlight}
        onAddAllHighlights={handleAddAllHighlights}
        project={activeProject}
        timelineTime={timelineTime}
        selectedCaptionId={selectedCaptionId}
        showCaptions={showCaptions}
        captionSync={captionSync}
        onChangeCaptionSync={handleChangeCaptionSync}
        onToggleShowCaptions={() => setShowCaptions((v) => !v)}
        onSelectCaption={selectOnlyCaption}
        onSeek={(nextTime) => {
          setIsPlaying(false);
          setTimelineTime(nextTime);
        }}
        onReplaceCaptions={handleReplaceCaptions}
        onUpdateCaption={handleUpdateCaption}
        onAddCaption={handleAddCaption}
        onDeleteCaption={handleDeleteCaption}
        onPatchCaptionStyle={handlePatchCaptionStyle}
        onResetCaptionStyleOverride={handleResetCaptionStyleOverride}
      />

      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      <ClipReviewModal
        isOpen={Boolean(reviewTarget)}
        asset={reviewTarget?.asset}
        highlight={reviewTarget?.highlight}
        transcriptSegments={reviewSegments}
        aspectRatio={aspectRatio}
        captionStyle={captionStyle}
        onChangeAspectRatio={(r) => updateProjectSettings({ aspectRatio: r })}
        onChangeCaptionStyle={(s) =>
          handlePatchCaptionStyle({ templateId: s }, null)
        }
        onAddClip={(asset, hl) => handleAddHighlight(asset, hl)}
        onEditInTimeline={(asset, hl) => {
          handleAddHighlight(asset, hl);
          setReviewTarget(null);
          setIsAiModalOpen(false);
        }}
        onExportClip={async (asset, hl) => {
          await handleAddHighlight(asset, hl);
          setReviewTarget(null);
          setIsAiModalOpen(false);
          setIsExportOpen(true);
        }}
        onClose={() => setReviewTarget(null)}
      />
    </div>
  );
}