const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

const API_ORIGIN = API_BASE_URL.replace(/\/api\/v1\/?$/, '');

export const ALLOWED_EXTENSIONS = ['.mp4', '.mov', '.webm', '.mkv'];
export const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB

export function resolveMediaUrl(relativePath) {
  if (!relativePath) return '';
  if (/^https?:\/\//i.test(relativePath)) return relativePath;
  return `${API_ORIGIN}${relativePath}`;
}

export function validateVideoFile(file) {
  if (!file) return 'No file selected.';
  const lowerName = file.name.toLowerCase();
  const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasValidExt) {
    return `Unsupported file type. Allowed formats: ${ALLOWED_EXTENSIONS.join(', ').toUpperCase()}.`;
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return 'File exceeds the 500 MB development upload limit.';
  }
  if (file.size === 0) {
    return 'Selected file is empty.';
  }
  return null;
}

export async function fetchAssets(projectId) {
  if (!projectId) return [];
  const res = await fetch(
    `${API_BASE_URL}/assets?projectId=${encodeURIComponent(projectId)}`
  );
  if (!res.ok) {
    throw new Error(`Failed to load media library (status ${res.status}).`);
  }
  const payload = await res.json();
  return Array.isArray(payload.assets) ? payload.assets : [];
}

export function uploadVideoAsset(file, { projectId, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('video', file);
    if (projectId) {
      formData.append('projectId', projectId);
    }

    xhr.open('POST', `${API_BASE_URL}/assets/upload`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && typeof onProgress === 'function') {
        const percent = Math.round((event.loaded / event.total) * 100);
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      let payload = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && payload?.asset) {
        resolve(payload.asset);
      } else {
        reject(
          new Error(
            payload?.error || `Upload failed with status ${xhr.status}.`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          'Could not reach the API server. Confirm `npm run dev:api` is running on port 4000.'
        )
      );
    };

    xhr.send(formData);
  });
}

export const ALLOWED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.aac',
  '.flac',
];

export function isAudioOnlyAsset(asset) {
  if (!asset) return false;
  if (String(asset.mimeType || '').toLowerCase().startsWith('audio/')) return true;
  if (String(asset.videoCodec || '').toLowerCase() === 'none') return true;
  return (
    Number(asset.width || 0) === 0 &&
    Number(asset.height || 0) === 0 &&
    Boolean(asset.hasAudio)
  );
}

export async function uploadAudioAsset(file, { projectId = null } = {}) {
  const form = new FormData();
  form.append('audio', file);
  if (projectId) form.append('projectId', projectId);

  const res = await fetch(`${API_BASE_URL}/assets/upload-audio`, {
    method: 'POST',
    body: form,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(payload?.error || `Audio upload failed (${res.status}).`);
  }
  return payload.asset;
}

export async function detectAssetFacecam(assetId) {
  const res = await fetch(
    `${API_BASE_URL}/assets/${encodeURIComponent(assetId)}/detect-facecam`,
    { method: 'POST' }
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      payload?.error || `Facecam detection failed (${res.status}).`
    );
  }
  return payload.detection;
}

export async function analyzeAssetFacecamScenes(
  assetId,
  { startTime = null, endTime = null } = {}
) {
  const res = await fetch(
    `${API_BASE_URL}/assets/${encodeURIComponent(assetId)}/analyze-facecam-scenes`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startTime, endTime }),
    }
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      payload?.error || `Scene facecam analysis failed (${res.status}).`
    );
  }
  return payload.analysis;
}

export async function extractFacecamAsset(
  assetId,
  {
    box,
    projectId = null,
    name = null,
    startTime = null,
    endTime = null,
    includeAudio = false,
  }
) {
  const res = await fetch(
    `${API_BASE_URL}/assets/${encodeURIComponent(assetId)}/extract-facecam`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        box,
        projectId,
        name,
        startTime,
        endTime,
        includeAudio,
      }),
    }
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      payload?.error || `Could not extract facecam asset (${res.status}).`
    );
  }
  return payload.asset;
}

export async function deleteAssetFile(assetId, projectId = null) {
  if (!assetId) return null;
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  const res = await fetch(
    `${API_BASE_URL}/assets/${encodeURIComponent(assetId)}${qs}`,
    { method: 'DELETE' }
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(payload?.error || `Failed to delete asset (${res.status}).`);
  }
  return payload;
}