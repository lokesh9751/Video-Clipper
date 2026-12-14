const AI_SERVICE_URL = (
  process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000'
).replace(/\/+$/, '');

export async function checkAiServiceAvailable() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${AI_SERVICE_URL}/health`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      return { available: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return {
      available: data.status === 'ok',
      model: data.defaultModel,
      device: data.device,
    };
  } catch (err) {
    return { available: false, error: err.message };
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestTranscription({ filePath, language, modelSize }) {
  const res = await fetch(`${AI_SERVICE_URL}/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filePath,
      language: language || null,
      modelSize: modelSize || 'base',
    }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.detail || `AI service failed with status ${res.status}.`
    );
  }

  return payload;
}

export async function requestHighlights({
  filePath,
  segments,
  targetDuration = 25,
  minDuration = 10,
  maxDuration = 45,
  maxHighlights = 5,
}) {
  const res = await fetch(`${AI_SERVICE_URL}/highlights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filePath,
      segments,
      targetDuration,
      minDuration,
      maxDuration,
      maxHighlights,
    }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.detail || `Highlight service failed with status ${res.status}.`
    );
  }

  return payload;
}

export async function requestMediaResolve({ url }) {
  const res = await fetch(`${AI_SERVICE_URL}/media/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.detail || `Could not resolve video URL (${res.status}).`
    );
  }

  return payload;
}

export async function requestFacecamDetect({ filePath }) {
  const res = await fetch(`${AI_SERVICE_URL}/facecam/detect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filePath }),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    throw new Error(
      payload?.detail || `Facecam detection failed (${res.status}).`
    );
  }

  return payload;
}