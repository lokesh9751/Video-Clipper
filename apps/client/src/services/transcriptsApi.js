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

export async function getTranscript(assetId) {
  if (!assetId) return null;
  const res = await fetch(
    `${API_BASE_URL}/transcripts/${encodeURIComponent(assetId)}`
  );
  if (res.status === 404) return null;
  const payload = await parseJsonResponse(res, 'Failed to load transcript');
  return payload.transcript || null;
}

export async function transcribeAsset(
  assetId,
  { language = null, modelSize = 'base', force = false } = {}
) {
  const res = await fetch(
    `${API_BASE_URL}/transcripts/${encodeURIComponent(assetId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language, modelSize, force }),
    }
  );
  const payload = await parseJsonResponse(res, 'Transcription failed');
  return {
    transcript: payload.transcript,
    cached: Boolean(payload.cached),
  };
}