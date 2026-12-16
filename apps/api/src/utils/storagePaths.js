import path from 'node:path';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';

export const UPLOADS_DIR = path.resolve(import.meta.dirname, '../../uploads');
export const PROJECTS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'projects');
export const LEGACY_THUMBS_DIR = path.join(UPLOADS_DIR, 'thumbnails');

export function sanitizeProjectId(projectId) {
  return path
    .basename(String(projectId || '').trim())
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

export function getProjectUploadDir(projectId) {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) return UPLOADS_DIR;
  return path.join(PROJECTS_UPLOADS_DIR, safeId);
}

export function getProjectThumbPath(projectId) {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) return null;
  return path.join(PROJECTS_UPLOADS_DIR, safeId, 'thumbnail.jpg');
}

export function getLegacyThumbPath(projectId) {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) return null;
  return path.join(LEGACY_THUMBS_DIR, `${safeId}.jpg`);
}

export function toRelativeUploadFilename(projectId, basename) {
  const safeBase = path.basename(String(basename || '').trim());
  if (!safeBase) return '';
  const safeId = sanitizeProjectId(projectId);
  return safeId ? `projects/${safeId}/${safeBase}` : safeBase;
}

export function toUploadPublicUrl(relFilename) {
  const clean = String(relFilename || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  return `/uploads/${clean}`;
}

/**
 * Safely resolves both per-project paths ("projects/<id>/<file>") and legacy
 * flat root paths ("<file>") strictly inside apps/api/uploads.
 */
export function resolveUploadFilePath(storedFilename) {
  if (!storedFilename) return null;
  const normalized = String(storedFilename)
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!normalized) return null;

  const candidate = path.resolve(UPLOADS_DIR, normalized);
  const rootPrefix = `${UPLOADS_DIR}${path.sep}`;
  if (!candidate.startsWith(rootPrefix)) {
    return null;
  }

  if (fsSync.existsSync(candidate)) {
    return candidate;
  }

  // Backward-compatible fallback for legacy files sitting in uploads/ root
  const baseOnly = path.basename(normalized);
  if (baseOnly && baseOnly !== normalized) {
    const legacyCandidate = path.join(UPLOADS_DIR, baseOnly);
    if (fsSync.existsSync(legacyCandidate)) {
      return legacyCandidate;
    }
  }

  return null;
}

/**
 * Instant (<1ms on same drive) metadata move into apps/api/uploads/projects/<projectId>/
 */
export async function moveFileIntoProjectFolder(
  currentAbsPath,
  projectId,
  targetBasename = null
) {
  const safeBase = path.basename(targetBasename || currentAbsPath);
  const safeId = sanitizeProjectId(projectId);
  const relFilename = toRelativeUploadFilename(safeId, safeBase);
  const destDir = getProjectUploadDir(safeId);
  const destAbsPath = path.join(destDir, safeBase);

  await fs.mkdir(destDir, { recursive: true });

  if (path.resolve(currentAbsPath) !== path.resolve(destAbsPath)) {
    try {
      await fs.rename(currentAbsPath, destAbsPath);
    } catch (err) {
      if (err?.code === 'EXDEV') {
        await fs.copyFile(currentAbsPath, destAbsPath);
        await fs.unlink(currentAbsPath).catch(() => {});
      } else {
        throw err;
      }
    }
  }

  return {
    absPath: destAbsPath,
    relFilename,
    publicUrl: toUploadPublicUrl(relFilename),
  };
}