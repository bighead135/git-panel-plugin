import { readdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRepoRoot } from './gitService.mjs';

function uriToPath(uri) {
  if (!uri || typeof uri !== 'string') return null;
  try {
    if (uri.startsWith('file://')) {
      return path.resolve(fileURLToPath(uri));
    }
    return path.resolve(uri);
  } catch {
    return null;
  }
}

/**
 * Load all Antigravity projects configured under ~/.gemini/config/projects.
 */
export async function loadAntigravityProjects() {
  const projectsDir = path.join(os.homedir(), '.gemini', 'config', 'projects');
  let entries = [];
  try {
    entries = await readdir(projectsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const projects = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const raw = await readFile(path.join(projectsDir, entry.name), 'utf8');
      const data = JSON.parse(raw);
      const resources = data?.projectResources?.resources || [];
      for (const res of resources) {
        const uri = res?.gitFolder?.folderUri || res?.folder?.folderUri || res?.folderUri;
        const folderPath = uriToPath(uri);
        if (!folderPath) continue;
        const repoRoot = await resolveRepoRoot(folderPath);
        if (repoRoot) {
          projects.push({
            id: data.id || entry.name.replace(/\.json$/, ''),
            name: data.name || path.basename(repoRoot),
            repoPath: repoRoot,
          });
          break;
        }
      }
    } catch {
      // Ignore malformed project JSON
    }
  }

  return projects;
}

/**
 * Ask the Antigravity Language Server (if env vars are present) which project
 * was most recently viewed by the user.
 */
export async function detectActiveProjectId() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !token) return null;

  try {
    const res = await fetch(
      `http://${addr}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': token,
        },
        body: '{}',
        signal: AbortSignal.timeout(1200),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const summaries = Object.values(data?.trajectorySummaries || {});
    let best = null;
    let bestTime = 0;

    for (const item of summaries) {
      const pid = item?.trajectoryMetadata?.projectId;
      if (!pid || pid === 'outside-of-project') continue;
      const tStr = item?.annotations?.lastUserViewTime || item?.lastModifiedTime || '';
      const t = Date.parse(tStr) || 0;
      if (t >= bestTime) {
        bestTime = t;
        best = pid;
      }
    }
    return best;
  } catch {
    return null;
  }
}
