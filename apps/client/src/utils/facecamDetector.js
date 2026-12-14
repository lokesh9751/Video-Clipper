import { detectAssetFacecam, resolveMediaUrl } from '@/services/assetsApi';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function clampBox(x, y, w, h) {
  const cw = clamp(w, 0.14, 0.72);
  const ch = clamp(h, 0.16, 0.72);
  const cx = clamp(x, 0, 1 - cw);
  const cy = clamp(y, 0, 1 - ch);
  return {
    x: Math.round(cx * 1000) / 1000,
    y: Math.round(cy * 1000) / 1000,
    w: Math.round(cw * 1000) / 1000,
    h: Math.round(ch * 1000) / 1000,
  };
}

function seekVideoOnce(video, timeSec) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish, { once: true });
    setTimeout(finish, 900);
    try {
      video.currentTime = timeSec;
    } catch {
      finish();
    }
  });
}

function loadVideoForScan(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';

    const onLoaded = () => {
      cleanup();
      resolve(v);
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Could not decode video frames in browser.'));
    };
    const cleanup = () => {
      v.removeEventListener('loadeddata', onLoaded);
      v.removeEventListener('error', onErr);
    };

    v.addEventListener('loadeddata', onLoaded);
    v.addEventListener('error', onErr);
    v.src = url;
    v.load();
  });
}

async function detectFacecamInBrowser(asset, { sampleStart = 0, sampleEnd = null } = {}) {
  const url = resolveMediaUrl(asset.url);
  const video = await loadVideoForScan(url);

  const srcW = video.videoWidth || asset.width || 1280;
  const srcH = video.videoHeight || asset.height || 720;
  const dur = video.duration || asset.duration || 5;

  const start = clamp(Number(sampleStart) || 0, 0, Math.max(0, dur - 0.2));
  const end =
    sampleEnd != null && Number(sampleEnd) > start + 0.2
      ? Math.min(dur, Number(sampleEnd))
      : dur;

  const span = Math.max(0.1, end - start);
  const sampleTimes = [0.12, 0.32, 0.52, 0.72, 0.88].map(
    (p) => start + span * p
  );

  const cw = 320;
  const ch = Math.max(120, Math.round((srcH / Math.max(1, srcW)) * cw));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const nativeDetector =
    typeof window !== 'undefined' && 'FaceDetector' in window
      ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 })
      : null;

  const nativeFaces = [];
  const framePixels = [];

  try {
    for (const t of sampleTimes) {
      await seekVideoOnce(video, t);
      if (!ctx) continue;
      ctx.drawImage(video, 0, 0, cw, ch);

      if (nativeDetector) {
        try {
          const found = await nativeDetector.detect(canvas);
          for (const f of found) {
            const b = f.boundingBox;
            nativeFaces.push({
              x: b.x / cw,
              y: b.y / ch,
              w: b.width / cw,
              h: b.height / ch,
            });
          }
        } catch {
          // ignore if FaceDetector unsupported on this platform
        }
      }

      try {
        const img = ctx.getImageData(0, 0, cw, ch);
        framePixels.push(img.data);
      } catch {
        // CORS taint fallback
      }
    }
  } finally {
    video.src = '';
    video.load();
  }

  // 1. Prefer hardware-accelerated FaceDetector detections if available
  if (nativeFaces.length > 0) {
    let bestCluster = [];
    for (const cand of nativeFaces) {
      const cx = cand.x + cand.w / 2;
      const cy = cand.y + cand.h / 2;
      const cluster = nativeFaces.filter(
        (d) =>
          Math.abs(d.x + d.w / 2 - cx) < 0.14 &&
          Math.abs(d.y + d.h / 2 - cy) < 0.14
      );
      if (cluster.length > bestCluster.length) bestCluster = cluster;
    }

    const avg = bestCluster.reduce(
      (acc, f) => ({
        x: acc.x + f.x / bestCluster.length,
        y: acc.y + f.y / bestCluster.length,
        w: acc.w + f.w / bestCluster.length,
        h: acc.h + f.h / bestCluster.length,
      }),
      { x: 0, y: 0, w: 0, h: 0 }
    );

    const boxW = Math.max(0.24, avg.w * 2.6);
    const boxH = Math.max(0.30, avg.h * 2.4);
    const box = clampBox(
      avg.x + avg.w / 2 - boxW / 2,
      avg.y + avg.h * 0.42 - boxH * 0.44,
      boxW,
      boxH
    );

    return {
      detected: true,
      confidence: Math.min(0.96, 0.65 + bestCluster.length * 0.08),
      method: 'browser-face-detector',
      mode: 'split',
      splitRatio: 0.36,
      facecam: box,
      gameplay: { x: 0.14, y: 0.0, w: 0.72, h: 1.0 },
    };
  }

  // 2. Multi-frame YCbCr skin + static-webcam-zone heuristic
  if (framePixels.length > 0) {
    const pixelCount = cw * ch;
    const skinMap = new Float32Array(pixelCount);
    const diffMap = new Float32Array(pixelCount);

    for (let f = 0; f < framePixels.length; f++) {
      const data = framePixels[f];
      const prev = f > 0 ? framePixels[f - 1] : null;
      for (let i = 0; i < pixelCount; i++) {
        const p = i * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];

        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
          skinMap[i] += 1 / framePixels.length;
        }
        if (prev) {
          const d =
            (Math.abs(r - prev[p]) +
              Math.abs(g - prev[p + 1]) +
              Math.abs(b - prev[p + 2])) /
            3;
          diffMap[i] += d / (framePixels.length - 1);
        }
      }
    }

    const zones = [
      { x: 0.0, y: 0.0, w: 0.28, h: 0.36 },   // Top-left
      { x: 0.0, y: 0.62, w: 0.28, h: 0.38 },  // Bottom-left
      { x: 0.72, y: 0.0, w: 0.28, h: 0.36 },  // Top-right
      { x: 0.72, y: 0.62, w: 0.28, h: 0.38 }, // Bottom-right
      { x: 0.0, y: 0.28, w: 0.28, h: 0.38 },  // Mid-left
      { x: 0.72, y: 0.28, w: 0.28, h: 0.38 }, // Mid-right
    ];

    let bestScore = -1;
    let bestZone = null;

    for (const z of zones) {
      const x0 = Math.floor(z.x * cw);
      const x1 = Math.min(cw, Math.ceil((z.x + z.w) * cw));
      const y0 = Math.floor(z.y * ch);
      const y1 = Math.min(ch, Math.ceil((z.y + z.h) * ch));

      let skinSum = 0;
      let stabSum = 0;
      let n = 0;
      let skinWeightedX = 0;
      let skinWeightedY = 0;
      let skinCount = 0;

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = y * cw + x;
          const s = skinMap[idx];
          const stab = clamp(1 - diffMap[idx] / 42, 0, 1);
          skinSum += s;
          stabSum += stab;
          n++;
          if (s > 0.35) {
            skinWeightedX += x;
            skinWeightedY += y;
            skinCount++;
          }
        }
      }

      if (n === 0) continue;
      const skinRatio = skinSum / n;
      const stabRatio = stabSum / n;
      const score =
        skinRatio >= 0.015 && skinRatio <= 0.65
          ? Math.min(skinRatio, 0.24) * 3.4 + stabRatio * 0.38
          : skinRatio * 0.15;

      if (score > bestScore) {
        bestScore = score;
        bestZone = {
          zone: z,
          cx: skinCount > 12 ? skinWeightedX / skinCount / cw : z.x + z.w / 2,
          cy: skinCount > 12 ? skinWeightedY / skinCount / ch : z.y + z.h / 2,
        };
      }
    }

    if (bestZone && bestScore >= 0.24) {
      const z = bestZone.zone;
      const refined = clampBox(bestZone.cx - z.w / 2, bestZone.cy - z.h / 2, z.w, z.h);
      return {
        detected: true,
        confidence: Math.round(clamp(bestScore, 0.42, 0.85) * 100) / 100,
        method: 'browser-canvas-scan',
        mode: 'split',
        splitRatio: 0.36,
        facecam: refined,
        gameplay: { x: 0.14, y: 0.0, w: 0.72, h: 1.0 },
      };
    }
  }

  return {
    detected: false,
    confidence: 0,
    method: 'default-fallback',
    mode: 'split',
    splitRatio: 0.36,
    facecam: { x: 0.01, y: 0.02, w: 0.27, h: 0.34 },
    gameplay: { x: 0.14, y: 0.0, w: 0.72, h: 1.0 },
  };
}

/**
 * Hybrid Auto-Facecam detector:
 * 1. Tries backend AI endpoint first (when dev:ai + dev:api are updated)
 * 2. Automatically falls back to instant in-browser multi-frame canvas analysis
 */
export async function detectVideoFacecam(asset, opts = {}) {
  if (!asset) {
    throw new Error('Select a video clip first.');
  }

  try {
    const backend = await detectAssetFacecam(asset.assetId);
    if (backend?.facecam && backend.detected) {
      return backend;
    }
  } catch {
    // Seamlessly fall back to in-browser frame scanner (never throws 404 Not Found)
  }

  return detectFacecamInBrowser(asset, opts);
}