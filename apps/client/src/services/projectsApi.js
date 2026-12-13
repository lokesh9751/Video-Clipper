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

export async function listProjects() {
  const res = await fetch(`${API_BASE_URL}/projects`);
  const payload = await parseJsonResponse(res, 'Failed to load projects');
  return Array.isArray(payload.projects) ? payload.projects : [];
}

export async function createProject({ title = 'Untitled Project' } = {}) {
  const res = await fetch(`${API_BASE_URL}/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const payload = await parseJsonResponse(res, 'Failed to create project');
  return payload.project;
}

export async function getProject(projectId) {
  const res = await fetch(`${API_BASE_URL}/projects/${projectId}`);
  const payload = await parseJsonResponse(res, 'Failed to load project');
  return payload.project;
}

export async function saveProject(projectId, project) {
  const res = await fetch(`${API_BASE_URL}/projects/${projectId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
  });
  return parseJsonResponse(res, 'Failed to save project');
}

export async function deleteProject(projectId) {
  const res = await fetch(`${API_BASE_URL}/projects/${projectId}`, {
    method: 'DELETE',
  });
  return parseJsonResponse(res, 'Failed to delete project');
}