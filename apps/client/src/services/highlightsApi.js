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

export async function getHighlights(assetId) {
  if (!assetId) return null;
  const res = await fetch(
    `${API_BASE_URL}/highlights/${encodeURIComponent(assetId)}`
  );
  if (res.status === 404) return null;
  const payload = await parseJsonResponse(res, 'Failed to load highlights');
  return payload.result || null;
}

export async function detectAssetHighlights(
  assetId,
  {
    targetDuration = 25,
    minDuration = 10,
    maxDuration = 45,
    maxHighlights = 5,
    force = false,
  } = {}
) {
  const res = await fetch(
    `${API_BASE_URL}/highlights/${encodeURIComponent(assetId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetDuration,
        minDuration,
        maxDuration,
        maxHighlights,
        force,
      }),
    }
  );
  const payload = await parseJsonResponse(res, 'Highlight detection failed');
  return {
    result: payload.result,
    cached: Boolean(payload.cached),
  };
}