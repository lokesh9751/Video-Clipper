const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api/v1';

const API_ORIGIN = API_BASE_URL.replace(/\/api\/v1\/?$/, '');

export function resolveExportDownloadUrl(downloadPath) {
  if (!downloadPath) return '';
  if (/^https?:\/\//i.test(downloadPath)) return downloadPath;
  return `${API_ORIGIN}${downloadPath}`;
}

async function parseJsonResponse(res) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.error || `Export request failed with status ${res.status}.`
    );
  }
  return payload;
}

export async function listProjectExports(projectId) {
  if (!projectId) return [];
  const res = await fetch(
    `${API_BASE_URL}/exports?projectId=${encodeURIComponent(projectId)}`
  );
  const payload = await parseJsonResponse(res);
  return Array.isArray(payload.exports) ? payload.exports : [];
}

export async function startExport(project, settings) {
  const res = await fetch(`${API_BASE_URL}/exports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, settings }),
  });
  const payload = await parseJsonResponse(res);
  return payload.export;
}

export async function fetchExportStatus(exportId) {
  const res = await fetch(`${API_BASE_URL}/exports/${exportId}`);
  const payload = await parseJsonResponse(res);
  return payload.export;
}

export async function cancelExport(exportId) {
  const res = await fetch(`${API_BASE_URL}/exports/${exportId}/cancel`, {
    method: 'POST',
  });
  const payload = await parseJsonResponse(res);
  return payload.export;
}