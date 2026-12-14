const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

async function parseJsonResponse(res, fallbackMessage) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(payload?.error || `${fallbackMessage} (${res.status})`);
  }
  return payload;
}

export async function resolveVideoUrl(url) {
  const res = await fetch(`${API_BASE_URL}/imports/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const payload = await parseJsonResponse(res, 'Could not load video');
  return payload.media;
}

export async function startUrlImport({
  projectId,
  url,
  platform,
  title,
  quality,
  startTime = null,
  endTime = null,
}) {
  const res = await fetch(`${API_BASE_URL}/imports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId,
      url,
      platform,
      title,
      quality,
      startTime,
      endTime,
    }),
  });
  const payload = await parseJsonResponse(res, 'Could not start import');
  return payload.import;
}

export async function fetchImportStatus(importId) {
  const res = await fetch(
    `${API_BASE_URL}/imports/${encodeURIComponent(importId)}`
  );
  const payload = await parseJsonResponse(res, 'Failed to check import status');
  return payload.import;
}

export async function listProjectImports(projectId) {
  if (!projectId || projectId === 'local-draft') return [];
  const res = await fetch(
    `${API_BASE_URL}/imports?projectId=${encodeURIComponent(projectId)}`
  );
  const payload = await parseJsonResponse(res, 'Failed to load imports');
  return payload.imports || [];
}

export async function cancelUrlImport(importId) {
  const res = await fetch(
    `${API_BASE_URL}/imports/${encodeURIComponent(importId)}/cancel`,
    { method: 'POST' }
  );
  const payload = await parseJsonResponse(res, 'Failed to cancel import');
  return payload.import;
}