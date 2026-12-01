import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_RECENT_REPOS = 8;

/**
 * Persist and retrieve recently opened Git repository paths.
 */
export class StateStore {
  constructor(dataDir) {
    this.filePath = path.join(dataDir, 'git-panel-state.json');
  }

  async load() {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        lastRepoPath: typeof parsed.lastRepoPath === 'string' ? parsed.lastRepoPath : null,
        recentRepos: Array.isArray(parsed.recentRepos) ? parsed.recentRepos : [],
      };
    } catch {
      return { lastRepoPath: null, recentRepos: [] };
    }
  }

  async recordRepo(repoPath) {
    const state = await this.load();
    const recent = [repoPath, ...state.recentRepos.filter((p) => p !== repoPath)].slice(0, MAX_RECENT_REPOS);
    const next = { lastRepoPath: repoPath, recentRepos: recent };
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }
}
