import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const MAX_BUFFER = 10 * 1024 * 1024;

/**
 * Execute a git command safely without shell interpolation.
 */
async function runGit(cwd, args) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: MAX_BUFFER,
      windowsHide: true,
    });
    return { stdout, stderr };
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || 'Git command failed').trim();
    throw new Error(detail);
  }
}

/**
 * Resolve the top-level Git repository root for a given directory path.
 */
export async function resolveRepoRoot(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return null;
  const normalized = path.resolve(targetPath.trim());
  try {
    const info = await stat(normalized);
    if (!info.isDirectory()) return null;
    const { stdout } = await runGit(normalized, ['rev-parse', '--show-toplevel']);
    return path.resolve(stdout.trim());
  } catch {
    return null;
  }
}

/**
 * Map a single porcelain v2 status character to a readable label.
 */
function mapStatusChar(ch) {
  switch (ch) {
    case 'M': return 'M';
    case 'A': return 'A';
    case 'D': return 'D';
    case 'R': return 'R';
    case 'C': return 'C';
    case 'U': return 'U';
    default: return ch || '?';
  }
}

/**
 * Parse `git status --porcelain=v2 --branch` output into structured state.
 */
function parseStatusV2(raw) {
  const lines = raw.split(/\r?\n/);
  const branch = { name: 'HEAD', upstream: null, ahead: 0, behind: 0, oid: '' };
  const staged = [];
  const unstaged = [];
  const untracked = [];
  const conflicted = [];

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('# branch.oid ')) {
      branch.oid = line.slice('# branch.oid '.length).trim();
    } else if (line.startsWith('# branch.head ')) {
      branch.name = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.upstream ')) {
      branch.upstream = line.slice('# branch.upstream '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const match = line.match(/\+(\d+)\s+-(\d+)/);
      if (match) {
        branch.ahead = Number(match[1]);
        branch.behind = Number(match[2]);
      }
    } else if (line.startsWith('? ')) {
      const filePath = line.slice(2);
      untracked.push({ path: filePath, status: '?', group: 'unstaged', untracked: true });
    } else if (line.startsWith('u ')) {
      const parts = line.split(' ');
      const filePath = parts.slice(10).join(' ');
      conflicted.push({ path: filePath, status: 'U', group: 'conflicted' });
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const isRename = line.startsWith('2 ');
      const parts = line.split(' ');
      const xy = parts[1];
      const x = xy[0];
      const y = xy[1];
      const pathStartIdx = isRename ? 9 : 8;
      const rawPath = parts.slice(pathStartIdx).join(' ');
      const filePath = isRename ? rawPath.split('\t')[0] : rawPath;

      if (x && x !== '.') {
        staged.push({ path: filePath, status: mapStatusChar(x), group: 'staged' });
      }
      if (y && y !== '.') {
        unstaged.push({ path: filePath, status: mapStatusChar(y), group: 'unstaged', untracked: false });
      }
    }
  }

  return {
    branch,
    staged,
    changes: [...conflicted, ...unstaged, ...untracked],
  };
}

/**
 * Fetch branches and recent commits alongside working tree status.
 */
export async function getGitSnapshot(repoPath) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) {
    throw new Error(`Not a valid Git repository: ${repoPath}`);
  }

  const [statusRes, branchRes, logRes] = await Promise.all([
    runGit(root, ['status', '--porcelain=v2', '--branch']),
    runGit(root, ['branch', '--format=%(refname:short)|%(HEAD)']),
    runGit(root, ['log', '-n', '20', '--pretty=format:%h%x09%s%x09%an%x09%ar']).catch(() => ({ stdout: '' })),
  ]);

  const parsed = parseStatusV2(statusRes.stdout);
  const branches = branchRes.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [name, head] = line.split('|');
      return { name, current: head === '*' };
    });

  const commits = logRes.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash, subject, author, relativeTime] = line.split('\t');
      return { hash, subject, author, relativeTime };
    });

  return {
    repoPath: root,
    repoName: path.basename(root),
    branch: parsed.branch,
    staged: parsed.staged,
    changes: parsed.changes,
    branches,
    commits,
  };
}

/**
 * Get unified diff for a file (staged, unstaged, or untracked preview).
 */
export async function getFileDiff(repoPath, filePath, { staged = false, untracked = false } = {}) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');

  if (untracked) {
    const fullPath = path.resolve(root, filePath);
    if (!fullPath.startsWith(root)) throw new Error('Invalid file path');
    const content = await readFile(fullPath, 'utf8').catch(() => '[Binary or unreadable file]');
    const lines = content.split(/\r?\n/).slice(0, 300);
    const header = `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@`;
    return `${header}\n${lines.map((l) => `+${l}`).join('\n')}`;
  }

  const args = staged ? ['diff', '--cached', '--', filePath] : ['diff', '--', filePath];
  const { stdout } = await runGit(root, args);
  return stdout || '(No textual diff available)';
}

export async function stageFiles(repoPath, paths) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  const targets = paths && paths.length > 0 ? ['add', '-A', '--', ...paths] : ['add', '-A'];
  await runGit(root, targets);
}

export async function unstageFiles(repoPath, paths) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  const targets = paths && paths.length > 0 ? ['reset', 'HEAD', '--', ...paths] : ['reset', 'HEAD'];
  await runGit(root, targets);
}

export async function discardFiles(repoPath, paths, untrackedPaths = []) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  if (paths.length > 0) {
    await runGit(root, ['checkout', '--', ...paths]);
  }
  if (untrackedPaths.length > 0) {
    await runGit(root, ['clean', '-f', '--', ...untrackedPaths]);
  }
}

export async function commitChanges(repoPath, message, { stageAll = false } = {}) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  const trimmed = (message || '').trim();
  if (!trimmed) throw new Error('Commit message cannot be empty');

  if (stageAll) {
    await runGit(root, ['add', '-A']);
  }
  const { stdout } = await runGit(root, ['commit', '-m', trimmed]);
  return stdout.trim();
}

export async function checkoutBranch(repoPath, branchName, { createNew = false } = {}) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  const name = (branchName || '').trim();
  if (!name) throw new Error('Branch name cannot be empty');
  const args = createNew ? ['checkout', '-b', name] : ['checkout', name];
  const { stdout, stderr } = await runGit(root, args);
  return (stdout || stderr || `Switched to ${name}`).trim();
}

export async function syncRepo(repoPath, action) {
  const root = await resolveRepoRoot(repoPath);
  if (!root) throw new Error('Invalid repository path');
  if (!['pull', 'push', 'fetch'].includes(action)) {
    throw new Error(`Unsupported sync action: ${action}`);
  }
  const { stdout, stderr } = await runGit(root, [action]);
  return (stdout || stderr || `${action} completed`).trim();
}
